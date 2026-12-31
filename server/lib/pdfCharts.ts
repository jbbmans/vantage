import { artifact, block, ensureRoom, figure, pageBottom, textWidth } from './pdfDocument.ts';
import { shareOf } from '../../shared/share.ts';
import { BLUE, FONT, HAIR, INK, INK2, LINE, MUTED, RAMP, TYPE, hatch, heightOf, subhead, write } from './pdfDesign.ts';

/**
 * The charts a report draws (ADR-0070), in the manner of a printed financial report: bars in the one blue, a figure on
 * each bar instead of gridlines, a baseline and nothing else. Each reads in black and white: a single series is one grey,
 * the parts of a whole are four distinct greys and a hatch with their shares printed over them, and a meter's track is
 * an outline, not a tint a printer drops. Each is one figure to a screen reader, read by its alternative text; the
 * table the chart is drawn from holds the same figures in full, and the line under the chart says where they come from.
 */

export interface Bar { label: string; value: number }
export interface ChartSpec {
  title: string;
  /** A line under the title: the unit, what is counted. */
  note?: string;
  bars: Bar[];
  /** A figure as the chart prints it: short ($241.1K), since the table has it in full. */
  format: (v: number) => string;
  /** The line under the chart: where its figures come from. */
  source?: string;
}

const AT_MOST_READ = 30;
/** What a screen reader is told of a chart: its kind, its title and every figure in it, up to thirty. */
const altOf = (kind: string, title: string, bars: Bar[], format: (v: number) => string) => {
  const read = bars.slice(0, AT_MOST_READ).map((b) => `${b.label} ${format(b.value)}`).join('; ');
  return `${kind}, ${title}: ${read}${bars.length > AT_MOST_READ ? `; and ${bars.length - AT_MOST_READ} more` : ''}.`;
};
const sourceHeight = (doc: PDFKit.PDFDocument, source?: string) => (source ? heightOf(doc, source, FONT.regular, TYPE.tiny, textWidth(doc), 1) + 6 : 0);
const sourceLine = (doc: PDFKit.PDFDocument, source?: string) => { if (source) write(doc, source, FONT.regular, TYPE.tiny, MUTED, { lineGap: 1 }); };

/**
 * Columns up, for a figure over time: months, weeks, reports. Its figure over each column while there are few enough
 * to read; a label under each column `labelled` says (all of them by default). A value under zero hangs below the
 * baseline.
 */
export function columnChart(doc: PDFKit.PDFDocument, c: ChartSpec & { labelled?: (i: number, n: number) => boolean; height?: number }) {
  const n = c.bars.length;
  if (!n) return;
  const left = doc.page.margins.left; const width = textWidth(doc);
  const plotH = c.height ?? 92; const above = 12; const below = 15;
  subhead(doc, c.title, { note: c.note, keep: above + plotH + below + sourceHeight(doc, c.source) });
  const max = Math.max(0, ...c.bars.map((b) => b.value)); const min = Math.min(0, ...c.bars.map((b) => b.value));
  const span = max - min || 1;
  const top = doc.y + above; const base = top + (max / span) * plotH; const bottom = top + plotH;
  const slot = width / n; const bw = Math.min(54, Math.max(1.5, slot * 0.62));
  const labelled = c.labelled ?? (() => true);
  const figures = n <= 16;
  figure(doc, altOf('Column chart', c.title, c.bars, c.format), () => {
    c.bars.forEach((b, i) => {
      const cx = left + slot * (i + 0.5);
      const h = b.value ? Math.max(0.8, (Math.abs(b.value) / span) * plotH) : 0;
      const y = b.value >= 0 ? base - h : base;
      if (h) doc.rect(cx - bw / 2, y, bw, h).fill(BLUE);
      if (figures && b.value) doc.font(FONT.regular).fontSize(6.8).fillColor(INK2).text(c.format(b.value), cx - slot / 2 - 4, b.value >= 0 ? y - 9 : y + h + 2, { width: slot + 8, align: 'center', lineBreak: false });
      if (labelled(i, n)) { const w = Math.max(slot, 44); doc.font(FONT.regular).fontSize(6.8).fillColor(MUTED).text(b.label, cx - w / 2, bottom + 4, { width: w, align: 'center', lineBreak: false }); }
    });
    doc.strokeColor(INK).lineWidth(0.6).moveTo(left, base).lineTo(left + width, base).stroke();
  });
  doc.x = left; doc.y = bottom + below;
  sourceLine(doc, c.source);
  doc.moveDown(0.7);
}

/**
 * Bars across, largest first, for a figure by name: an area, a unit, a Marine. Each name in a column of its own (on two
 * lines if it needs them), its bar, and its figure at the end. Kept on one page: rows are set closer when a chart would
 * not otherwise fit what is left of a page.
 */
/** A bar chart's rows: each as tall as its name needs, set closer while the chart would not fit a page. */
function barRows(doc: PDFKit.PDFDocument, c: ChartSpec) {
  const width = textWidth(doc);
  const labelW = width * 0.3;
  const rowH = (b: Bar, base: number) => Math.max(base, heightOf(doc, b.label, FONT.regular, 7.6, labelW - 8, 0.5) + 5.5);
  const full = doc.page.height - doc.page.margins.top - doc.page.margins.bottom - 60;
  let base = 15;
  while (base > 10 && c.bars.reduce((h, b) => h + rowH(b, base), 0) > full) base -= 1;
  const heights = c.bars.map((b) => rowH(b, base));
  return { labelW, heights, plotH: heights.reduce((h, x) => h + x, 0) };
}

/** The room a chart takes, its title, note and source line included: what a heading above it keeps with it. */
export function chartHeight(doc: PDFKit.PDFDocument, c: ChartSpec, shape: 'columns' | 'bars', plot = 92) {
  if (!c.bars.length) return 0;
  const note = c.note ? heightOf(doc, c.note, FONT.regular, TYPE.small, textWidth(doc), 1) + 2 : 0;
  const body = shape === 'columns' ? 12 + plot + 15 : barRows(doc, c).plotH + 6;
  return 30 + note + body + sourceHeight(doc, c.source) + 8;
}

export function barChart(doc: PDFKit.PDFDocument, c: ChartSpec) {
  const n = c.bars.length;
  if (!n) return;
  const left = doc.page.margins.left; const width = textWidth(doc);
  const { labelW, heights, plotH } = barRows(doc, c);
  const valueW = width * 0.15; const barW = width - labelW - valueW - 16;
  subhead(doc, c.title, { note: c.note, keep: plotH + sourceHeight(doc, c.source) });
  const max = Math.max(...c.bars.map((b) => Math.abs(b.value)), 1);
  const top = doc.y;
  figure(doc, altOf('Bar chart', c.title, c.bars, c.format), () => {
    let y = top;
    c.bars.forEach((b, i) => {
      const h = heights[i]; const mid = y + h / 2;
      doc.font(FONT.regular).fontSize(7.6).fillColor(INK2).text(b.label, left, mid - heightOf(doc, b.label, FONT.regular, 7.6, labelW - 8, 0.5) / 2 + 0.6, { width: labelW - 8, lineGap: 0.5 });
      const w = b.value ? Math.max(0.8, (Math.abs(b.value) / max) * barW) : 0;
      if (w) doc.rect(left + labelW, mid - 3.6, w, 7.2).fill(BLUE);
      doc.font(FONT.regular).fontSize(7.6).fillColor(INK).text(c.format(b.value), left + labelW + barW + 8, mid - 3.4, { width: valueW + 8, align: 'right', lineBreak: false });
      if (i < n - 1) doc.strokeColor(LINE).lineWidth(HAIR).moveTo(left, y + h).lineTo(left + width, y + h).stroke();
      y += h;
    });
  });
  doc.x = left; doc.y = top + plotH + 6;
  sourceLine(doc, c.source);
  doc.moveDown(0.7);
}

/** A part's fill: its grey of the four, or the hatch past them. */
const fillPart = (doc: PDFKit.PDFDocument, i: number, x: number, y: number, w: number, h: number) => {
  if (i < RAMP.length) doc.rect(x, y, w, h).fill(RAMP[i]);
  else hatch(doc, x, y, w, h);
};

/**
 * Shares of a whole, as one bar split in the order given, its share printed over each part wide enough to hold it, and
 * under it a key of each part with its figure and share. Four greys and a hatch tell five parts apart in black and white,
 * and the bar's outline gives the lightest its edge; any more parts are summed as the fifth, "Other". A part too small to
 * see still has its line in the key.
 */
export function shareBar(doc: PDFKit.PDFDocument, c: { title: string; note?: string; parts: Bar[]; format: (v: number) => string; source?: string }) {
  const named = c.parts.filter((p) => p.value > 0);
  if (!named.length) return;
  const most = RAMP.length + 1;
  const parts = named.length <= most ? named : [...named.slice(0, most - 1), { label: 'Other', value: named.slice(most - 1).reduce((s, p) => s + p.value, 0) }];
  const left = doc.page.margins.left; const width = textWidth(doc);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const share = (v: number) => shareOf(v, total, 0);
  const keyRows = Math.ceil(parts.length / 2);
  const over = 11; const barH = 12;
  subhead(doc, c.title, { note: c.note, keep: over + barH + 10 + keyRows * 13 + sourceHeight(doc, c.source) });
  const top = doc.y + over;
  figure(doc, altOf('Share bar', c.title, parts, (v) => `${c.format(v)}, ${share(v)}%`), () => {
    let x = left;
    parts.forEach((p, i) => {
      const w = (p.value / total) * width; const drawn = Math.max(0, w - (i < parts.length - 1 ? 1.2 : 0));
      fillPart(doc, i, x, top, drawn, barH);
      if (drawn >= 26) doc.font(FONT.bold).fontSize(7).fillColor(INK).text(`${share(p.value)}%`, x, top - 9.5, { width: drawn, align: 'center', lineBreak: false });
      x += w;
    });
    doc.rect(left, top, width, barH).lineWidth(0.5).strokeColor(INK).stroke();
    const colW = width / 2;
    parts.forEach((p, i) => {
      const kx = left + (i % 2) * colW; const ky = top + barH + 10 + Math.floor(i / 2) * 13;
      fillPart(doc, i, kx, ky + 0.8, 7, 7);
      doc.rect(kx, ky + 0.8, 7, 7).lineWidth(0.4).strokeColor(INK).stroke();
      doc.font(FONT.regular).fontSize(7.6).fillColor(INK2).text(p.label, kx + 11, ky, { width: colW - 70, lineBreak: false });
      doc.font(FONT.bold).fontSize(7.6).fillColor(INK).text(`${c.format(p.value)}  ·  ${share(p.value)}%`, kx + colW - 64, ky, { width: 56, align: 'right', lineBreak: false });
    });
  });
  doc.x = left; doc.y = top + barH + 10 + keyRows * 13 + 4;
  sourceLine(doc, c.source);
  doc.moveDown(0.7);
}

/**
 * How full something is, a row each: a name, a track filled to its share, and the figure. The track is outlined in the
 * ink, so its whole length shows in black and white. The name and the figure are read as one paragraph a row; the track
 * is drawing.
 */
export function meters(doc: PDFKit.PDFDocument, rows: Array<{ label: string; pct: number; value: string }>) {
  const left = doc.page.margins.left; const width = textWidth(doc);
  const labelW = width * 0.4; const trackW = width * 0.38; const valueW = width - labelW - trackW - 16;
  for (const r of rows) {
    const h = Math.max(15, heightOf(doc, r.label, FONT.regular, 8, labelW - 8, 0.5) + 6);
    ensureRoom(doc, h);
    const y = doc.y; const mid = y + h / 2;
    block(doc, 'P', () => {
      doc.font(FONT.regular).fontSize(8).fillColor(INK).text(r.label, left, mid - heightOf(doc, r.label, FONT.regular, 8, labelW - 8, 0.5) / 2 + 0.5, { width: labelW - 8, lineGap: 0.5 });
      doc.font(FONT.regular).fontSize(8).fillColor(INK2).text(r.value, left + labelW + trackW + 16, mid - 3.6, { width: valueW, align: 'right', lineBreak: false });
    });
    artifact(doc, () => {
      const fill = Math.max(0, Math.min(1, r.pct / 100)) * trackW;
      if (fill) doc.rect(left + labelW, mid - 2.5, fill, 5).fill(BLUE);
      doc.rect(left + labelW, mid - 2.5, trackW, 5).lineWidth(0.4).strokeColor(INK).stroke();
      doc.strokeColor(LINE).lineWidth(HAIR).moveTo(left, y + h).lineTo(left + width, y + h).stroke();
    });
    doc.x = left; doc.y = y + h;
  }
  doc.moveDown(0.6);
}

/** Whether a chart of this many rows fits under what is already on the page. */
export const fitsBelow = (doc: PDFKit.PDFDocument, height: number) => doc.y + height <= pageBottom(doc);
