import { notShown, type PackageGroup } from '../../shared/bullets.ts';
import type { Narrative } from '../../shared/narrative.ts';
import type { Metrics } from '../../shared/metrics.ts';
import { formatDollars, formatNumber } from '../../shared/metrics.ts';
import { shareOf } from '../../shared/share.ts';
import { newPdf, pdfBytes, textWidth } from '../lib/pdfDocument.ts';
import { INK, MARGINS, MUTED, frame, hairline, label, paragraph, points, section, subhead, tiles, titleBlock } from '../lib/pdfDesign.ts';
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

/**
 * The JEPES or FITREP input, in the design every report shares (ADR-0070): what it is and whom it is about, the key
 * figures of the period, the narrative between rules with how many characters it takes, the worksheet's own blocks for
 * a FITREP, the accomplishments by area with what was held back and why, and the career record.
 */
export function renderReportPdf(input: ReportPdfInput): Promise<Buffer> {
  const doc = newPdf({ margins: MARGINS.portrait, bufferPages: true, title: input.title, subject: input.subject });
  return pdfBytes(doc, () => {
    const left = doc.page.margins.left; const width = textWidth(doc);
    const fitrep = input.track === 'fitrep';
    const m = input.metrics;

    titleBlock(doc, {
      title: input.title,
      subtitle: `${input.subject}${input.unitLine ? `  ·  ${input.unitLine}` : ''}`,
      meta: [`${input.period}  ·  Prepared ${input.generatedAt}`],
    });

    label(doc, 'Summary', 60);
    // What the work produced first; the count of activities after it.
    tiles(doc, [
      { label: 'Headline dollar impact', value: formatDollars(m.totalDollars) },
      { label: 'Units processed', value: formatNumber(m.totalQuantity) },
      { label: 'Entries with outcome', value: `${shareOf(m.withOutcome, input.counts.activities, 0)}%` },
      { label: 'Activities', value: formatNumber(input.counts.activities) },
      { label: 'Awards in period', value: formatNumber(input.counts.awards) },
      { label: 'Training hours', value: formatNumber(input.counts.trainingHours) },
      { label: 'Reviewed (excluded)', value: formatDollars(m.reviewedDollars), note: 'Tracked apart from the headline' },
    ], { columns: 4 });

    section(doc, { heading: fitrep ? 'Section C draft: billet accomplishments' : 'Billet accomplishments (MCO 1616.1, Appendix E)', keep: 90 });
    if (input.narrative.text) {
      hairline(doc, left, doc.y, width, INK, 0.8);
      doc.moveDown(0.6);
      paragraph(doc, input.narrative.text, { color: INK, size: 9.6 });
      hairline(doc, left, doc.y + 2, width, INK, 0.8);
      doc.moveDown(0.6);
      paragraph(doc, `${input.narrative.length} of ${input.narrative.limit} characters${input.narrative.omitted ? ` · ${input.narrative.omitted} supporting facts withheld for length` : ''}`, { color: MUTED, size: 8 });
    } else paragraph(doc, 'No activities were logged in this period.');

    if (input.worksheet) {
      // The worksheet's own blocks, in its order, after Section C.
      for (const [heading, lines] of [['PME and self-education', input.worksheet.pme], ['Other: awards, commendatory correspondence, community involvement', input.worksheet.other]] as const) {
        if (!lines.length) continue;
        section(doc, { heading, keep: 40 });
        for (const line of lines) paragraph(doc, `-${line}`, { color: INK, gap: 2 });
      }
    }

    section(doc, { heading: fitrep ? 'Accomplishments by section' : 'Accomplishments by command input line', keep: 60 });
    for (const group of input.pkg) {
      if (!group.count) continue;
      const part = fitrep ? FITREP_SECTIONS.find((x) => x.key === group.area)?.section : undefined;
      subhead(doc, `${part ? `Section ${part}: ` : ''}${group.area} (${group.count})`, { keep: 30 });
      points(doc, group.bullets.map((b) => b.text), { color: INK, size: 9 });
      // What the limit leaves out, said once after the bullets; a count when it adds up to nothing to say.
      if (group.rollup) paragraph(doc, group.rollup, { size: 8.8 });
      const unsaid = notShown(group);
      if (unsaid) paragraph(doc, unsaid, { color: MUTED, size: 8 });
      // What the writer holds back (required training, work logged twice, a worksheet block's), with the reason, so the
      // area's count adds up.
      if (group.held?.length) {
        paragraph(doc, 'Held back from the input:', { color: MUTED, size: 8, gap: 1 });
        points(doc, group.held.map((h) => `${h.text} (${h.reason})`), { size: 8, color: MUTED });
      }
    }

    if (!input.worksheet && (input.awards?.length || input.trainings?.length)) {
      section(doc, { heading: 'Career record in period', keep: 40 });
      // Each with the days it covers (ADR-0018): an award its period, a course its days and times.
      const days = (table: 'awards' | 'trainings', row: object) => formatTimeframe(table, row, { pattern: 'yyyy-MM-dd' });
      points(doc, [
        ...(input.awards || []).map((a) => `${a.name} (${a.status.replace('_', ' ')}${a.date ? `, ${days('awards', a)}` : ''})`),
        ...(input.trainings || []).map((t) => `${t.title}${t.hours ? `, ${formatNumber(t.hours)} h` : ''}${t.date ? `, ${days('trainings', t)}` : ''}`),
      ], { color: INK, size: 9 });
    }

    doc.moveDown(1.2);
    hairline(doc, left, doc.y, width * 0.8);
    doc.moveDown(0.6);
    paragraph(doc, 'Source-backed input prepared in Vantage. Every figure traces to a logged record. Official evaluations are written and recorded by the chain of command on MOL.', { color: MUTED, size: 7.6 });

    // The handling line at the top and foot of every page, as on every other Vantage PDF, and which page of how many it is.
    frame(doc, {
      marking: input.classification || 'Working paper',
      title: input.title,
      context: `${input.subject}  ·  ${input.period}`,
      source: `Prepared ${input.generatedAt} in Vantage. Every figure traces to a logged record.`,
    });
  });
}
