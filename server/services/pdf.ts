import { notShown, type PackageGroup } from '../../shared/bullets.ts';
import type { Narrative } from '../../shared/narrative.ts';
import type { Metrics } from '../../shared/metrics.ts';
import { formatDollarsExact, formatNumber } from '../../shared/metrics.ts';
import { INK, MUTED, block, drawMark, eachPage, handlingLine, hrule, newPdf, pageOf, pdfBytes, textWidth } from '../lib/pdfDocument.ts';
import { FITREP_SECTIONS } from '../../shared/evaluationTracks.ts';
import type { WorksheetBlocks } from '../../shared/writer/worksheet.ts';
import { formatTimeframe } from '../../shared/timeframe.ts';

interface ReportPdfInput {
  title: string; subject: string; unitLine: string; period: string; track: string; generatedAt: string;
  narrative: Narrative; pkg: PackageGroup[]; metrics: Metrics; counts: { activities: number; awards: number; trainingHours: number };
  awards?: Array<{ name: string; period_start?: string | null; date: string | null; status: string }>;
  /** FITREP: the MRO worksheet's PME and Other blocks. */
  worksheet?: WorksheetBlocks | null;
  trainings?: Array<{ title: string; date: string | null; end_date?: string | null; start_time?: string | null; end_time?: string | null; ongoing?: number; hours: number | null }>;
  /** The deployment's handling line for a report (ADR-0020). Without one the input is marked a working paper, as the analysis is. */
  classification?: string;
}

export function renderReportPdf(input: ReportPdfInput): Promise<Buffer> {
  const doc = newPdf({ margins: { top: 54, bottom: 54, left: 54, right: 54 }, bufferPages: true, title: input.title, subject: input.subject });
  return pdfBytes(doc, () => {
    const width = textWidth(doc);
    const rule = () => hrule(doc, doc.x, width, { before: 0.4, after: 0.6 });
    // For a screen reader: the title is the first heading, a section's the second, an area's the third.
    const h2 = (t: string) => { doc.moveDown(0.6); block(doc, 'H2', () => doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(t.toUpperCase(), { characterSpacing: 0.8 })); doc.moveDown(0.25); };
    const body = (t: string, opts: PDFKit.Mixins.TextOptions = {}) => doc.font('Helvetica').fontSize(10).fillColor(INK).text(t, { lineGap: 2.2, ...opts });
    const meta = (t: string) => doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(t);

    drawMark(doc, doc.page.margins.left + width - 36, doc.y - 4, 36);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text('VANTAGE', doc.page.margins.left, doc.y, { characterSpacing: 2, width: width - 48 });
    doc.moveDown(0.2);
    block(doc, 'H1', () => doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text(input.title));
    doc.moveDown(0.15);
    body(`${input.subject}${input.unitLine ? `  ·  ${input.unitLine}` : ''}`);
    meta(`${input.period}  ·  ${input.track.toUpperCase()} track  ·  Generated ${input.generatedAt}`);
    rule();

    h2('Summary');
    const m = input.metrics;
    const stats: Array<[string, string]> = [
      ['Activities', formatNumber(input.counts.activities)],
      ['Headline dollar impact', formatDollarsExact(m.totalDollars)],
      ['Reviewed (excluded)', formatDollarsExact(m.reviewedDollars)],
      ['Units processed', formatNumber(m.totalQuantity)],
      ['Entries with outcome', `${input.counts.activities ? Math.round((m.withOutcome / input.counts.activities) * 100) : 0}%`],
      ['Awards in period', formatNumber(input.counts.awards)],
      ['Training hours', formatNumber(input.counts.trainingHours)],
    ];
    const colW = width / 2;
    const startY = doc.y;
    stats.forEach(([label, value], i) => {
      const col = i % 2; const row = Math.floor(i / 2);
      const x = doc.page.margins.left + col * colW; const y = startY + row * 16;
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(label, x, y, { width: colW * 0.6, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(value, x + colW * 0.6, y, { width: colW * 0.4 - 8, align: 'right', lineBreak: false });
    });
    doc.x = doc.page.margins.left;
    doc.y = startY + Math.ceil(stats.length / 2) * 16 + 4;

    h2(input.track === 'fitrep' ? 'Section C draft: billet accomplishments' : 'Billet accomplishments (MCO 1616.1, Appendix E)');
    if (input.narrative.text) {
      body(input.narrative.text, { align: 'left' });
      doc.moveDown(0.2);
      meta(`${input.narrative.length} of ${input.narrative.limit} characters${input.narrative.omitted ? ` · ${input.narrative.omitted} supporting facts withheld for length` : ''}`);
    } else body('No activities were logged in this period.');

    if (input.worksheet) {
      // The worksheet's own blocks, in its order, after Section C.
      for (const [heading, lines] of [['PME and self-education', input.worksheet.pme], ['Other: awards, commendatory correspondence, community involvement', input.worksheet.other]] as const) {
        if (!lines.length) continue;
        h2(heading);
        for (const line of lines) body(`-${line}`, { paragraphGap: 2 });
      }
    }

    h2(input.track === 'fitrep' ? 'Accomplishments by section' : 'Accomplishments by command input line');
    for (const group of input.pkg) {
      if (!group.count) continue;
      doc.moveDown(0.3);
      const section = input.track === 'fitrep' ? FITREP_SECTIONS.find((x) => x.key === group.area)?.section : undefined;
      block(doc, 'H3', () => doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(`${section ? `Section ${section}: ` : ''}${group.area}  (${group.count})`));
      for (const b of group.bullets) body(`•  ${b.text}`, { indent: 0, paragraphGap: 2 });
      // What the limit leaves out, said once after the bullets; a count when it adds up to nothing to say.
      if (group.rollup) { doc.moveDown(0.15); doc.font('Helvetica-Oblique').fontSize(9.5).fillColor(MUTED).text(group.rollup, { lineGap: 1.5 }); }
      const unsaid = notShown(group);
      if (unsaid) meta(unsaid);
      // What the writer holds back (required training, work logged twice, a worksheet block's), with the reason, so the
      // area's count adds up.
      if (group.held?.length) {
        meta('Held back from the input:');
        for (const h of group.held) meta(`${h.text} (${h.reason})`);
      }
    }

    if (!input.worksheet && (input.awards?.length || input.trainings?.length)) {
      h2('Career record in period');
      // Each with the days it covers (ADR-0018): an award its period, a course its days and times.
      const days = (table: 'awards' | 'trainings', row: object) => formatTimeframe(table, row, { pattern: 'yyyy-MM-dd' });
      for (const a of input.awards || []) body(`•  ${a.name} (${a.status.replace('_', ' ')}${a.date ? `, ${days('awards', a)}` : ''})`);
      for (const t of input.trainings || []) body(`•  ${t.title}${t.hours ? `, ${formatNumber(t.hours)} h` : ''}${t.date ? `, ${days('trainings', t)}` : ''}`);
    }

    doc.moveDown(1);
    rule();
    meta('Source-backed input prepared in Vantage. Every figure traces to a logged record. Official evaluations are written and recorded by the chain of command on MOL.');

    // The handling line at the top and foot of every page, as on every other Vantage PDF, and which page of how many
    // it is: an input of several pages was a stack of loose sheets with nothing to say how it is to be handled.
    const left = doc.page.margins.left; const marking = input.classification || 'Working paper';
    eachPage(doc, (n, count) => {
      handlingLine(doc, marking, { x: left, y: 26, width, size: 8, color: INK });
      const y = doc.page.height - 40;
      handlingLine(doc, marking, { x: left, y, width, size: 8, color: INK });
      doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
      doc.text(`${input.title}  ·  ${input.subject}  ·  ${input.period}`, left, y + 11, { width: width * 0.75, lineBreak: false });
      doc.text(pageOf(n, count), left + width * 0.75, y + 11, { width: width * 0.25, align: 'right', lineBreak: false });
    });
  });
}
