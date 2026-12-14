import { BRAND, MARK_FILLS, MARK_PATHS, WORDMARK } from '../../shared/brand.ts';
import { artifact, block, eachPage, ensureRoom, handlingLine, laterPart, pageBottom, pageOf, part, textWidth } from './pdfDocument.ts';

/**
 * The design every report PDF shares (ADR-0070): the analysis, the report center's reports and the JEPES and FITREP
 * input. One palette, taken from the app's own (warm ink, one blue, hairlines); one type scale in the standard
 * Helvetica, whose figures are all one width, so a column of numbers lines up; one page frame; and the parts a report
 * is built from: a cover with its contents, a title block, section heads, key figures, takeaways, notes. Tables are in
 * pdfTable.ts and charts in pdfCharts.ts. The counseling worksheet is a form and keeps its own look (pdfCounseling.ts).
 */

/**
 * Every colour is chosen to print in black and white as well as it shows on screen: text dark enough that a laser does
 * not break it into dots, rules drawn in the ink (thin, they look light on screen and print solid, where a light grey
 * line prints as a dotted one), and each part of a chart its own grey (tests/server/pdfPrint.test.ts holds these).
 */
export const INK = BRAND.ink;
export const INK2 = '#55534E';
/** Labels, sources and notes: 6.8 to 1 on white, and dark enough to print solid at seven points. */
export const MUTED = '#5C5B56';
/** The one accent: section labels, the rule under a title, the bars of a chart. A mid-dark grey in black and white. */
export const BLUE = BRAND.blue;
/** A rule between rows, under the running header, over the footer: the ink, a quarter of a point wide (HAIR). */
export const LINE = INK;
export const HAIR = 0.25;
/**
 * The parts of a chart in order: four steps of the blue, each its own grey in black and white (about 100, 140, 190 and
 * 227 of 255), then hatching (`hatch`). A chart names at most five parts.
 */
export const RAMP = ['#1F6FC5', '#5F93D3', '#A2C2E8', '#D7E5F5'] as const;

export const FONT = { regular: 'Helvetica', bold: 'Helvetica-Bold', italic: 'Helvetica-Oblique' } as const;
/** Sizes in points. */
export const TYPE = { display: 30, title: 15.5, heading: 13, h3: 9.5, body: 9, small: 7.6, tiny: 6.8, kicker: 7.5 } as const;

/** The text's margins. The frame sits between them and the page's edge, and nothing comes nearer the edge than 24 points. */
export const MARGINS = {
  portrait: { top: 76, bottom: 72, left: 54, right: 54 },
  landscape: { top: 72, bottom: 68, left: 42, right: 42 },
} as const;

type TextOptions = PDFKit.Mixins.TextOptions & { x?: number };

/** Text from the left margin (or `x`) at the current line, the width of the text unless given. */
export function write(doc: PDFKit.PDFDocument, text: string, font: string, size: number, color: string, opts: TextOptions = {}) {
  const { x, ...rest } = opts;
  doc.font(font).fontSize(size).fillColor(color).text(text, x ?? doc.page.margins.left, doc.y, { width: textWidth(doc), ...rest });
}

/** How tall a text sets in a width, letter-spaced as it will be drawn. */
export function heightOf(doc: PDFKit.PDFDocument, text: string, font: string, size: number, width: number, lineGap = 0, characterSpacing = 0) {
  return doc.font(font).fontSize(size).heightOfString(text, { width, lineGap, ...(characterSpacing ? { characterSpacing } : {}) });
}

/** The largest size, from `size` down to `min` by half points, at which a text fits a width on one line. */
export function fitSize(doc: PDFKit.PDFDocument, text: string, font: string, size: number, width: number, min: number) {
  doc.font(font);
  let s = size;
  while (s > min && doc.fontSize(s).widthOfString(text) > width) s -= 0.5;
  return s;
}

/** A small label in capitals, tracked: a section's name, a key figure's. */
export function kicker(doc: PDFKit.PDFDocument, text: string, color: string = BLUE, opts: TextOptions = {}) {
  write(doc, text.toUpperCase(), FONT.bold, TYPE.kicker, color, { characterSpacing: 1.3, ...opts });
}

/** A rule across a width, the hairline unless told otherwise. Drawing, not content. */
export function hairline(doc: PDFKit.PDFDocument, x: number, y: number, width: number, color: string = LINE, weight = HAIR) {
  artifact(doc, () => doc.strokeColor(color).lineWidth(weight).moveTo(x, y).lineTo(x + width, y).stroke());
}

/**
 * Diagonal lines in the ink across a box: a part of a chart past the four greys, told from them in black and white by
 * its texture rather than its shade. Drawn by the caller inside its figure or artifact.
 */
export function hatch(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number) {
  if (w <= 0 || h <= 0) return;
  doc.save();
  doc.rect(x, y, w, h).clip();
  doc.lineWidth(0.45).strokeColor(INK);
  for (let d = -h; d < w; d += 2.6) doc.moveTo(x + d, y + h).lineTo(x + d + h, y).stroke();
  doc.restore();
}

/**
 * The mark and the name "Vantage", `height` points tall, its top left at x, y: drawn from the outlines in
 * shared/brand.ts, so no font is needed. It is about 5.1 times as wide as it is tall.
 */
export function lockup(doc: PDFKit.PDFDocument, x: number, y: number, height: number) {
  const s = height / 92.7;
  artifact(doc, () => {
    doc.save();
    doc.translate(x - 8 * s, y - 18 * s).scale(s);
    doc.path(MARK_PATHS.v).fill(MARK_FILLS.primary.v);
    doc.path(MARK_PATHS.sight).fill(MARK_FILLS.primary.sight);
    doc.path(WORDMARK).fill(MARK_FILLS.primary.v);
    doc.restore();
  });
}
export const lockupWidth = (height: number) => (473.1 / 92.7) * height;

/** What every page carries, once the content is laid out. */
export interface Frame {
  /** The handling line, at the top and the foot of every page. */
  marking: string;
  /** What the running header names: "Performance analysis". */
  title: string;
  /** Whom and when: "Cpl Ana Diaz · 01 JUL 26 to 30 SEP 26". */
  context: string;
  /** The footer's line: when it was prepared, and where its figures come from. */
  source: string;
  /** The first page is a cover, with no running header. */
  cover?: boolean;
}

/**
 * The page frame: the handling line centred at the top and the foot of every page, each a third of an inch or more from
 * the edge, inside what an office printer prints; under the top one, the lockup, the report's name and whom it is about,
 * over a hairline; above the foot, a hairline, the source line and which page of how many. All of it is furniture a
 * screen reader passes over.
 */
export function frame(doc: PDFKit.PDFDocument, f: Frame) {
  eachPage(doc, (n, count) => {
    const left = doc.page.margins.left; const width = textWidth(doc); const height = doc.page.height;
    handlingLine(doc, f.marking, { x: left, y: 26, width, size: 7.5, color: INK });
    if (!(f.cover && n === 1)) {
      const brand = lockupWidth(9);
      lockup(doc, left, 42.5, 9);
      artifact(doc, () => doc.strokeColor(LINE).lineWidth(HAIR).moveTo(left + brand + 9, 42).lineTo(left + brand + 9, 52).stroke());
      const room = width - brand - 18;
      doc.font(FONT.bold).fontSize(7.5).fillColor(INK2).text(f.title, left + brand + 18, 43.6, { width: room * 0.42, lineBreak: false });
      doc.font(FONT.regular).fontSize(7.5).fillColor(MUTED).text(f.context, left + brand + 18 + room * 0.42, 43.6, { width: room * 0.58, align: 'right', lineBreak: false });
      hairline(doc, left, 58, width);
    }
    const foot = height - 60;
    hairline(doc, left, foot, width);
    doc.font(FONT.regular).fontSize(6.8).fillColor(MUTED).text(f.source, left, foot + 6.5, { width: width * 0.8, lineBreak: false });
    doc.font(FONT.regular).fontSize(7).fillColor(INK2).text(pageOf(n, count), left + width * 0.8, foot + 6.3, { width: width * 0.2, align: 'right', lineBreak: false });
    handlingLine(doc, f.marking, { x: left, y: height - 36, width, size: 7.5, color: INK });
  });
}

/**
 * Labels and their values, `columns` pairs to a row. Stacked, each label stands over its value (a cover's details);
 * otherwise beside it. Every value wraps in its own column and a row is as tall as its tallest pair, so a long value is
 * under nothing. Each pair is one paragraph to a screen reader, its label first.
 */
export function facts(doc: PDFKit.PDFDocument, rows: Array<[string, string]>, opts: { columns?: number; stacked?: boolean; rule?: boolean; terms?: boolean } = {}) {
  if (!rows.length) return;
  const left = doc.page.margins.left; const width = textWidth(doc);
  const cols = opts.columns ?? 2; const gap = 18; const colW = (width - gap * (cols - 1)) / cols;
  const labelW = opts.stacked ? colW : Math.min(colW * 0.38, 120); const valueW = opts.stacked ? colW : colW - labelW - 8;
  const size = opts.stacked ? 9.5 : 8.2;
  // Terms: the term in bold, what it means in the body's weight (a glossary). Otherwise the label is quiet and the value bold.
  const labelFont = opts.terms ? FONT.bold : FONT.regular; const valueFont = opts.terms ? FONT.regular : FONT.bold;
  if (opts.rule) hairline(doc, left, doc.y, width);
  for (let i = 0; i < rows.length; i += cols) {
    const row = rows.slice(i, i + cols);
    const heights = row.map(([label, value]) => (opts.stacked
      ? heightOf(doc, label.toUpperCase(), FONT.bold, 6.8, labelW, 0, 0.5) + 3 + heightOf(doc, value, FONT.regular, size, valueW, 1)
      : Math.max(heightOf(doc, label, labelFont, 7.8, labelW, 1), heightOf(doc, value, valueFont, size, valueW, 1))));
    const h = Math.max(...heights) + (opts.stacked ? 12 : 9);
    ensureRoom(doc, h);
    const y = doc.y;
    row.forEach(([label, value], j) => {
      const x = left + j * (colW + gap);
      block(doc, 'P', () => {
        if (opts.stacked) {
          doc.font(FONT.bold).fontSize(6.8).fillColor(MUTED).text(label.toUpperCase(), x, y + 5, { width: labelW, characterSpacing: 0.5 });
          doc.font(FONT.regular).fontSize(size).fillColor(INK).text(value, x, doc.y + 3, { width: valueW, lineGap: 1 });
        } else {
          // The label set lower by the difference in the fonts' ascent, so the two first lines share a baseline.
          doc.font(labelFont).fontSize(7.8).fillColor(opts.terms ? INK : MUTED).text(label, x, y + 4 + (size - 7.8) * 0.718, { width: labelW, lineGap: 1 });
          doc.font(valueFont).fontSize(size).fillColor(opts.terms ? INK2 : INK).text(value, x + labelW + 8, y + 4, { width: valueW, lineGap: 1 });
        }
      });
    });
    doc.x = left; doc.y = y + h;
    if (opts.rule) hairline(doc, left, doc.y, width);
  }
}

/** An entry of the contents: a section's number, its name and the page it starts on. */
export interface NavEntry { number: string; label: string; page: number }

/** What a cover is told: what the report is, whom it is about, and the facts that frame it. */
export interface CoverSpec { kicker: string; title: string; subtitle: string; details: Array<[string, string]>; about: string }

/**
 * Page one: the lockup, what the report is, whom it is about (the document's first heading), the facts that frame it,
 * the contents and a statement at its foot. The contents are drawn last, once every section's page is known: call
 * what this returns after the last section, with the entries `chapter` gathered.
 */
export function cover(doc: PDFKit.PDFDocument, c: CoverSpec): (entries: NavEntry[]) => void {
  const left = doc.page.margins.left; const width = textWidth(doc);
  lockup(doc, left, 86, 22);
  doc.y = 206;
  kicker(doc, c.kicker);
  doc.moveDown(0.6);
  block(doc, 'H1', () => write(doc, c.title, FONT.bold, TYPE.display, INK, { width: width * 0.86, lineGap: -1 }));
  doc.moveDown(0.3);
  write(doc, c.subtitle, FONT.regular, 12, INK2, { width: width * 0.86, lineGap: 1.5 });
  const accent = doc.y + 16;
  artifact(doc, () => doc.rect(left, accent, 36, 2.2).fill(BLUE));
  doc.y = accent + 22;
  facts(doc, c.details, { columns: 2, stacked: true });
  const top = Math.max(doc.y + 24, 430);
  const contents = laterPart(doc);
  // The statement at the foot of the cover, over the footer.
  const aboutH = heightOf(doc, c.about, FONT.regular, TYPE.small, width * 0.8, 1.5);
  doc.y = pageBottom(doc) - aboutH;
  hairline(doc, left, doc.y - 10, width * 0.8);
  write(doc, c.about, FONT.regular, TYPE.small, MUTED, { width: width * 0.8, lineGap: 1.5 });
  return (entries) => {
    doc.switchToPage(doc.bufferedPageRange().start);
    contents.fill((item) => {
      doc.y = top;
      kicker(doc, 'Contents', MUTED);
      doc.y = top + 16;
      hairline(doc, left, doc.y, width, INK, 0.8);
      for (const e of entries) {
        const y = doc.y;
        item(() => {
          doc.font(FONT.bold).fontSize(8).fillColor(BLUE).text(e.number, left, y + 6.5, { width: 30, lineBreak: false });
          doc.font(FONT.regular).fontSize(9.5).fillColor(INK).text(e.label, left + 32, y + 5.5, { width: width - 90, lineBreak: false });
          doc.font(FONT.regular).fontSize(9).fillColor(INK2).text(String(e.page), left + width - 50, y + 6, { width: 50, align: 'right', lineBreak: false });
        });
        hairline(doc, left, y + 20, width);
        doc.y = y + 20;
      }
    });
  };
}

/**
 * The top of a report's first page when it has no cover: what it is (the document's first heading), whom it is about,
 * the facts on one line under it, and the accent rule.
 */
export function titleBlock(doc: PDFKit.PDFDocument, t: { kicker?: string; title: string; subtitle: string; meta: string[] }) {
  const width = textWidth(doc);
  if (t.kicker) { kicker(doc, t.kicker); doc.moveDown(0.45); }
  block(doc, 'H1', () => write(doc, t.title, FONT.bold, 24, INK, { width: width * 0.9, lineGap: -0.5 }));
  doc.moveDown(0.2);
  write(doc, t.subtitle, FONT.regular, 11.5, INK2, { width: width * 0.9, lineGap: 1 });
  doc.moveDown(0.25);
  for (const line of t.meta) write(doc, line, FONT.regular, 8, MUTED, { width: width * 0.9, lineGap: 1 });
  const accent = doc.y + 10;
  artifact(doc, () => doc.rect(doc.page.margins.left, accent, 36, 2.2).fill(BLUE));
  doc.y = accent + 18;
}

/** The page a section starts on: the last page laid out so far, counted from one. */
const currentPage = (doc: PDFKit.PDFDocument) => doc.bufferedPageRange().count;

/** Below a part, unless at the top of a page. */
const spaceAbove = (doc: PDFKit.PDFDocument, lines: number) => { if (doc.y > doc.page.margins.top + 0.5) doc.moveDown(lines); };

/**
 * A numbered section of a report with a cover: its number and name in small capitals (its heading), then the sentence
 * that says what its figures show, in large type, and an optional line under it. It starts a page of its own when
 * asked, and is kept on a page with `keep` points of what follows. It is bookmarked and entered in the contents.
 */
export function chapter(doc: PDFKit.PDFDocument, s: { number: string; label: string; title?: string; sub?: string; newPage?: boolean; keep?: number }, nav: NavEntry[]) {
  const width = textWidth(doc);
  if (s.newPage && doc.y > doc.page.margins.top + 0.5) doc.addPage();
  const titleH = s.title ? heightOf(doc, s.title, FONT.bold, TYPE.title, width, 0.5) : 0;
  const subH = s.sub ? heightOf(doc, s.sub, FONT.regular, TYPE.body, width, 2) : 0;
  spaceAbove(doc, 1.6);
  ensureRoom(doc, 34 + titleH + subH + (s.keep ?? 80));
  nav.push({ number: s.number, label: s.label, page: currentPage(doc) });
  doc.outline.addItem(`${s.number}  ${s.label}`);
  block(doc, 'H2', () => kicker(doc, `${s.number}    ${s.label}`));
  if (s.title) { doc.moveDown(0.45); write(doc, s.title, FONT.bold, TYPE.title, INK, { lineGap: 0.5 }); }
  if (s.sub) { doc.moveDown(0.35); write(doc, s.sub, FONT.regular, TYPE.body, INK2, { lineGap: 2 }); }
  doc.moveDown(1.1);
}

/**
 * A section of a report without a cover: its name as its heading, in the section size, and the line that explains it.
 * With a headline, the sentence its figures support, the name stands over it in small capitals, as an Analysis
 * chapter's does, and the headline reads as its title.
 */
export function section(doc: PDFKit.PDFDocument, s: { heading: string; headline?: string; lede?: string; keep?: number }) {
  const width = textWidth(doc);
  const ledeH = s.lede ? heightOf(doc, s.lede, FONT.regular, TYPE.body, width, 2) : 0;
  const headlineH = s.headline ? 14 + heightOf(doc, s.headline, FONT.bold, TYPE.heading, width, 0.5) : 0;
  spaceAbove(doc, 1.4);
  ensureRoom(doc, 30 + headlineH + ledeH + (s.keep ?? 80));
  doc.outline.addItem(s.heading);
  if (s.headline) {
    block(doc, 'H2', () => kicker(doc, s.heading, MUTED));
    doc.moveDown(0.45);
    write(doc, s.headline, FONT.bold, TYPE.heading, INK, { lineGap: 0.5 });
  } else block(doc, 'H2', () => write(doc, s.heading, FONT.bold, TYPE.heading, INK));
  if (s.lede) { doc.moveDown(0.25); write(doc, s.lede, FONT.regular, TYPE.body, INK2, { lineGap: 2 }); }
  doc.moveDown(0.8);
}

/** A small heading in capitals over a part with no title of its own: the scope, the summary, the notes. */
export function label(doc: PDFKit.PDFDocument, text: string, keep = 60) {
  spaceAbove(doc, 1.1);
  ensureRoom(doc, 16 + keep);
  block(doc, 'H2', () => kicker(doc, text, MUTED));
  doc.moveDown(0.5);
}

/** The title of a table, a chart or a group under a section, with a note under it, kept with `keep` points of it. */
export function subhead(doc: PDFKit.PDFDocument, text: string, opts: { note?: string; keep?: number } = {}) {
  const width = textWidth(doc);
  const noteH = opts.note ? heightOf(doc, opts.note, FONT.regular, TYPE.small, width, 1) : 0;
  spaceAbove(doc, 0.9);
  ensureRoom(doc, 20 + noteH + (opts.keep ?? 40));
  block(doc, 'H3', () => write(doc, text, FONT.bold, TYPE.h3, INK));
  if (opts.note) { doc.moveDown(0.1); write(doc, opts.note, FONT.regular, TYPE.small, MUTED, { lineGap: 1 }); }
  doc.moveDown(0.45);
}

export function paragraph(doc: PDFKit.PDFDocument, text: string, opts: { color?: string; size?: number; gap?: number } = {}) {
  write(doc, text, FONT.regular, opts.size ?? TYPE.body, opts.color ?? INK2, { lineGap: 2.2, paragraphGap: opts.gap ?? 4 });
}

/** A key figure: what it counts, the figure, how it moved against the period before, and a note. */
export interface Tile { label: string; value: string; change?: string; direction?: 'up' | 'down' | null; note?: string }

/**
 * Key figures in a row of `columns`, each under a rule: its label in small capitals, the figure large (set smaller if it
 * would not fit), and under it how it moved, with a small triangle pointing the way it went. Neither colour nor triangle
 * says whether the move is good; the figures do. Each figure is one paragraph to a screen reader.
 */
export function tiles(doc: PDFKit.PDFDocument, list: Tile[], opts: { columns?: number } = {}) {
  if (!list.length) return;
  const left = doc.page.margins.left; const width = textWidth(doc);
  const cols = opts.columns ?? 4; const gap = 14; const w = (width - gap * (cols - 1)) / cols;
  for (let i = 0; i < list.length; i += cols) {
    const row = list.slice(i, i + cols);
    const labelH = Math.max(...row.map((t) => heightOf(doc, t.label.toUpperCase(), FONT.bold, 6.6, w, 0, 0.45)));
    const valueTop = 7 + labelH + 3.5;
    const changeTop = valueTop + 21;
    const changeH = Math.max(0, ...row.map((t) => (t.change ? heightOf(doc, t.change, FONT.regular, 7.2, w - 9, 0.5) : 0)));
    const noteH = Math.max(0, ...row.map((t) => (t.note ? heightOf(doc, t.note, FONT.regular, 6.6, w, 0.5) + 2 : 0)));
    const h = changeTop + changeH + noteH + 12;
    ensureRoom(doc, h);
    const y = doc.y;
    row.forEach((t, j) => {
      const x = left + j * (w + gap);
      artifact(doc, () => doc.rect(x, y, w, 0.9).fill(INK));
      block(doc, 'P', () => {
        doc.font(FONT.bold).fontSize(6.6).fillColor(MUTED).text(t.label.toUpperCase(), x, y + 7, { width: w, characterSpacing: 0.45 });
        const size = fitSize(doc, t.value, FONT.bold, 17, w, 10);
        doc.font(FONT.bold).fontSize(size).fillColor(INK).text(t.value, x, y + valueTop + (17 - size) * 0.7, { width: w, lineBreak: false });
        if (t.change) {
          const turn = t.direction ?? null;
          if (turn) artifact(doc, () => {
            const cx = x + 3; const cy = y + changeTop + 3.6;
            if (turn === 'up') doc.polygon([cx - 2.8, cy + 2], [cx + 2.8, cy + 2], [cx, cy - 2.6]).fill(INK2);
            else doc.polygon([cx - 2.8, cy - 2], [cx + 2.8, cy - 2], [cx, cy + 2.6]).fill(INK2);
          });
          doc.font(FONT.regular).fontSize(7.2).fillColor(INK2).text(t.change, x + (turn ? 9 : 0), y + changeTop, { width: w - 9, lineGap: 0.5 });
        }
        if (t.note) doc.font(FONT.regular).fontSize(6.6).fillColor(MUTED).text(t.note, x, y + changeTop + changeH + 2, { width: w, lineGap: 0.5 });
      });
    });
    doc.x = left; doc.y = y + h;
  }
}

/**
 * Takeaways, numbered: each a short statement in bold that runs on into the sentence that supports it. One list to a
 * screen reader, an item each; the numbers are its order, drawn.
 */
export function takeaways(doc: PDFKit.PDFDocument, items: Array<{ lead: string; text: string }>) {
  if (!items.length) return;
  const left = doc.page.margins.left; const width = textWidth(doc); const indent = 22;
  part(doc, 'L', () => items.forEach((it, i) => {
    const h = heightOf(doc, `${it.lead} ${it.text}`, FONT.bold, 9.5, width - indent, 2.2);
    ensureRoom(doc, h + 14);
    const y = doc.y + 6;
    part(doc, 'LI', () => {
      artifact(doc, () => doc.font(FONT.bold).fontSize(9.5).fillColor(BLUE).text(String(i + 1), left, y, { width: 16, lineBreak: false }));
      block(doc, 'LBody', () => {
        doc.font(FONT.bold).fontSize(9.5).fillColor(INK).text(`${it.lead} `, left + indent, y, { width: width - indent, lineGap: 2.2, continued: true });
        doc.font(FONT.regular).fillColor(INK2).text(it.text, { lineGap: 2.2 });
      });
    });
    doc.x = left;
    doc.y += 6;
    if (i < items.length - 1) hairline(doc, left + indent, doc.y, width - indent);
  }));
  doc.moveDown(0.4);
}

/** Notes, numbered, in the small size: what a report says about its own figures. */
export function notes(doc: PDFKit.PDFDocument, list: string[]) {
  const left = doc.page.margins.left; const width = textWidth(doc);
  list.forEach((n, i) => {
    ensureRoom(doc, heightOf(doc, n, FONT.regular, TYPE.small, width - 16, 1.4) + 4);
    const y = doc.y;
    artifact(doc, () => doc.font(FONT.bold).fontSize(TYPE.small).fillColor(MUTED).text(`${i + 1}.`, left, y, { width: 14, lineBreak: false }));
    doc.font(FONT.regular).fontSize(TYPE.small).fillColor(INK2).text(n, left + 16, y, { width: width - 16, lineGap: 1.4, paragraphGap: 3 });
    doc.x = left;
  });
}

/** Points with a dot before each, in the body size: what a section says about itself, held back entries, open issues. */
export function points(doc: PDFKit.PDFDocument, list: string[], opts: { size?: number; color?: string } = {}) {
  const left = doc.page.margins.left; const width = textWidth(doc); const size = opts.size ?? 8.4;
  for (const p of list) {
    ensureRoom(doc, heightOf(doc, p, FONT.regular, size, width - 12, 1.6) + 3);
    const y = doc.y;
    artifact(doc, () => doc.circle(left + 2.5, y + size * 0.45, 1.3).fill(MUTED));
    doc.font(FONT.regular).fontSize(size).fillColor(opts.color ?? INK2).text(p, left + 12, y, { width: width - 12, lineGap: 1.6, paragraphGap: 2.5 });
    doc.x = left;
  }
}
