import { newPdf, pdfBytes } from './pdfDocument.ts';
import { pdfText } from './winAnsi.ts';
import { MARGINS, facts, frame, label, notes, paragraph, points, section, tiles, titleBlock, type Tile } from './pdfDesign.ts';
import { table, type Column } from './pdfTable.ts';
import { barChart, chartHeight, columnChart } from './pdfCharts.ts';
import { formatDollars, formatNumber } from '../../shared/metrics.ts';
import { LANDSCAPE_COLUMNS, REPORT_SPECS, chartBars, formatCell, isRightAligned, labelledColumn, printsWide, type ReportChart, type ReportDocument, type ReportFigure, type ReportTable } from '../../shared/reportCatalog.ts';

export { PDF_ROWS_PER_TURN } from './pdfTable.ts';

/**
 * A report document as a printed PDF (ADR-0020), in the design every report shares (ADR-0070): the title block with
 * what it is, whom it is about, the unit, the period and when and by whom it was made; the scope, every filter that
 * shaped it; the deployment's Privacy Act statement where it carries one; the key figures; then its sections, each
 * with its chart and its tables, the tables' headers repeated after a page break and every cell wrapped rather than
 * cut; and its notes. The handling line is at the top and foot of every page with the page number. Drawn from the
 * document itself, never from the screen.
 */

/** A filter's value longer than this is shortened in the scope; the report's data file holds it whole. */
const MAX_FILTER = 240;

export async function renderReportDocumentPdf(report: ReportDocument): Promise<Buffer> {
  const wide = printsWide(report);
  const doc = newPdf({
    layout: wide ? 'landscape' : 'portrait', margins: wide ? MARGINS.landscape : MARGINS.portrait, bufferPages: true,
    title: pdfText(`${report.title} · ${report.about}`), subject: pdfText(report.about), keywords: report.type,
  });
  return pdfBytes(doc, () => draw(doc, report, wide));
}

const columnOf = (c: ReportTable['columns'][number]): Column => ({ key: c.key, label: c.label, width: c.width, align: isRightAligned(c.kind) ? 'right' : 'left', whole: c.kind !== undefined && c.kind !== 'text' });

/** A figure as a chart prints it: short, since the table under it has it in full. */
const chartFigure = (kind: ReportChart['kind'], currency: string) => (v: number) => (kind === 'money' ? formatDollars(v, currency) : kind === 'hours' ? `${formatNumber(v)} h` : kind === 'percent' ? `${formatNumber(v)}%` : formatNumber(v));

async function draw(doc: PDFKit.PDFDocument, report: ReportDocument, wide: boolean) {
  let shortened = false;
  const fmt = (f: ReportFigure) => formatCell(f.value, f.kind, report.currency);
  const tile = (f: ReportFigure): Tile => ({ label: f.label, value: fmt(f), ...(f.hint ? { note: f.hint } : {}) });
  const period = report.period ? `${report.period.label}${report.period.from && report.period.to ? ` (${report.period.from} to ${report.period.to})` : ''}` : null;

  titleBlock(doc, {
    title: report.title,
    subtitle: report.about,
    meta: [
      [report.unit, period].filter(Boolean).join('  ·  '),
      `Prepared ${report.generated.on} by ${report.generated.by}`,
      REPORT_SPECS[report.type]?.question ?? '',
    ].filter(Boolean),
  });

  if (report.filters.length) {
    label(doc, 'Scope', 30);
    facts(doc, report.filters.map((f) => [f.label, f.value.length <= MAX_FILTER ? f.value : (shortened = true, `${f.value.slice(0, MAX_FILTER - 1).trimEnd()}…`)]), { columns: 2, rule: true });
  }
  // The deployment's Privacy Act statement, where the report carries one, under the title and before any figure (ADR-0051).
  if (report.privacy) {
    label(doc, 'Privacy Act statement', 30);
    for (const p of report.privacy.split('\n')) if (p.trim()) paragraph(doc, p, { size: 8, gap: 2 });
  }
  if (report.summary.length) {
    label(doc, 'Summary', 60);
    tiles(doc, report.summary.map(tile), { columns: wide ? 5 : 4 });
  }

  const drawn = (c: ReportChart) => { const { bars } = chartBars(c); return bars.length >= 2 && bars.some((b) => b.value); };
  /** A chart as it prints: its bars, and the line that names the table and column it draws. */
  const specOf = (c: ReportChart, source: ReportTable | undefined) => {
    const { bars, left: cut } = chartBars(c);
    const column = source?.columns.find((x) => x.key === c.column)?.label;
    const more = cut ? ` ${c.shape === 'columns' ? `The latest ${bars.length}` : `The first ${bars.length}`} of ${c.bars.length} are drawn; the table holds them all.` : '';
    return { title: c.title, bars, format: chartFigure(c.kind, report.currency), source: source ? `From the table ${source.title}${column ? `, column ${column}` : ''}.${more}` : undefined };
  };
  // A page's text height: a heading keeps with it no more than fits on a page of its own.
  const page = doc.page.height - doc.page.margins.top - doc.page.margins.bottom;

  for (const s of report.sections) {
    const source = s.chart ? s.tables.find((t) => t.id === s.chart!.table) : undefined;
    // The heading, its lede and the chart under it start on one page wherever they fit on one.
    const keep = s.chart && drawn(s.chart) && !s.figures?.length ? chartHeight(doc, specOf(s.chart, source), s.chart.shape === 'columns' ? 'columns' : 'bars') : 80;
    section(doc, { heading: s.heading, headline: s.headline, lede: s.lede, keep: Math.min(keep, page - 90) });
    if (s.figures?.length) tiles(doc, s.figures.map(tile), { columns: wide ? 5 : 4 });
    if (s.chart && drawn(s.chart)) {
      const spec = specOf(s.chart, source);
      if (s.chart.shape === 'columns') columnChart(doc, { ...spec, labelled: labelledColumn });
      else barChart(doc, spec);
    }
    for (const t of s.tables) {
      const result = await table(doc, {
        title: t.title, note: t.note, columns: t.columns.map(columnOf), empty: t.empty, size: t.columns.length > LANDSCAPE_COLUMNS ? 7 : 8,
        rows: t.rows.map((row) => Object.fromEntries(t.columns.map((c) => [c.key, formatCell(row[c.key], c.kind, report.currency)]))),
        after: t.total > t.rows.length ? [`The first ${t.rows.length} of ${t.total} rows. Narrow the filters for the rest.`] : [],
      });
      shortened ||= result.shortened;
    }
    if (s.notes?.length) points(doc, s.notes);
  }

  const all = [...report.notes, ...(shortened ? [`A cell longer than 600 characters, or taller than half a page, is shortened here, and so is a filter longer than ${MAX_FILTER}; the CSV and the workbook hold each whole.`] : [])];
  if (all.length) {
    label(doc, 'Notes', 40);
    notes(doc, all);
  }

  frame(doc, {
    marking: report.marking,
    title: report.title,
    context: [report.about, report.period?.label].filter(Boolean).join('  ·  '),
    source: `Prepared ${report.generated.on} by ${report.generated.by} in Vantage. Every figure is drawn from the records it names.`,
  });
}
