import PDFDocument from 'pdfkit';
import { pdfText } from './winAnsi.ts';

/**
 * What the four PDF builders share (ADR-0020): the document and its properties, its structure for a screen reader, its
 * bytes and the page furniture. The look the three reports share (palette, type, frame, tables, charts) is in
 * pdfDesign.ts, pdfTable.ts and pdfCharts.ts (ADR-0070); the counseling worksheet keeps the form's own.
 * Every font, colour and line width call writes an operator into the page, so a helper here makes no call its caller
 * does not need; tests/server/pdfParity.test.ts holds every PDF to its digest.
 */

interface PdfSetup {
  margins: { top: number; bottom: number; left: number; right: number };
  layout?: 'portrait' | 'landscape';
  /** Every page kept until the end, so a footer can say which page of how many it is on. */
  bufferPages?: boolean;
  title: string;
  subject: string;
  keywords?: string;
  /** A fixed creation date, so one record draws the same bytes each time. Without it PDFKit writes the time it draws. */
  created?: Date;
}

/**
 * The document's structure for a screen reader (a tagged PDF). `root` is the Document; `open` the parts being drawn
 * that hold other parts (a table, a row); `leaf` the part being drawn that holds text (a heading, a cell); `quiet` is
 * above zero while what is drawn is already inside a marked sequence, so nothing opens another inside it.
 */
interface Tags { root: PDFKit.PDFStructureElement; open: PDFKit.PDFStructureElement[]; leaf: PDFKit.PDFStructureElement | null; quiet: number }
const TAGS = new WeakMap<PDFKit.PDFDocument, Tags>();
const parentOf = (t: Tags) => t.open[t.open.length - 1] ?? t.root;

/**
 * A part of the document that holds other parts: a table, a row. What `draw` draws goes under it, in the order drawn,
 * which is the order a screen reader reads. A draw that returns a promise keeps the part open until it settles.
 */
export function part<T>(doc: PDFKit.PDFDocument, type: 'Table' | 'TR' | 'Sect' | 'L' | 'LI', draw: () => T): T {
  const t = TAGS.get(doc);
  if (!t || t.quiet) return draw();
  const el = doc.struct(type);
  parentOf(t).add(el);
  const leaf = t.leaf; t.leaf = null; t.open.push(el);
  const close = () => { t.open.splice(t.open.lastIndexOf(el), 1); t.leaf = leaf; el.end(); };
  let out: T;
  try { out = draw(); } catch (err) { close(); throw err; }
  if (out instanceof Promise) return out.finally(close) as T;
  close();
  return out;
}

/**
 * A part that holds text: a heading, a cell of a table. Every text `draw` draws is its content. Text drawn outside any
 * such part is a paragraph of its own. A header cell names the column under it (`scope`).
 */
export function block<T>(doc: PDFKit.PDFDocument, type: 'H1' | 'H2' | 'H3' | 'H4' | 'P' | 'TH' | 'TD' | 'LBody' | 'Caption', draw: () => T): T {
  const t = TAGS.get(doc);
  if (!t || t.quiet) return draw();
  const el = doc.struct(type);
  if (type === 'TH') (el as unknown as { dictionary: { data: Record<string, unknown> } }).dictionary.data.A = { O: 'Table', Scope: 'Column' };
  parentOf(t).add(el);
  const leaf = t.leaf; t.leaf = el;
  try { return draw(); } finally { t.leaf = leaf; el.end(); }
}

/** Several pieces of text drawn together as one line: one paragraph, and one marked sequence, for all of them. */
function line(doc: PDFKit.PDFDocument, draw: () => void) {
  const t = TAGS.get(doc);
  if (!t || t.quiet) { draw(); return; }
  parentOf(t).add(doc.struct('P', {}, () => { t.quiet++; try { draw(); } finally { t.quiet--; } }));
}

/** A table of more rows than this is given to a screen reader a line a row (`tableParts`). */
export const TAGGED_TABLE_ROWS = 500;

/**
 * How a table is given to a screen reader. Up to TAGGED_TABLE_ROWS rows it is a table: a row of header cells, each
 * naming its column, then a row a record and a cell a value. Every cell is then a part of the file, and a report of
 * 5,000 rows and eleven columns grew from under 1 MB to over 7. So a longer table is read a line a row, its cells in
 * their order, after a line of its headers; the CSV and the workbook hold the same rows as a table.
 */
export function tableParts(doc: PDFKit.PDFDocument, rows: number) {
  const whole = rows <= TAGGED_TABLE_ROWS;
  return {
    table: <T>(draw: () => T): T => part(doc, whole ? 'Table' : 'Sect', draw),
    row: (draw: () => void) => { if (whole) part(doc, 'TR', draw); else line(doc, draw); },
    header: (draw: () => void) => { block(doc, 'TH', draw); },
    cell: (draw: () => void) => { block(doc, 'TD', draw); },
  };
}

/**
 * A part that holds text and is drawn in pieces, with other drawing between them: a box of a form whose label is drawn
 * with its row's labels and whose value with its row's values. It keeps the place in the reading order it was opened
 * at, and each `draw` adds to it, so a screen reader reads a label and then its value.
 */
export function openBlock(doc: PDFKit.PDFDocument, type: 'P'): { draw: <T>(fn: () => T) => T; end: () => void } {
  const t = TAGS.get(doc);
  if (!t || t.quiet) return { draw: (fn) => fn(), end: () => undefined };
  const el = doc.struct(type);
  parentOf(t).add(el);
  return {
    draw: (fn) => { const leaf = t.leaf; t.leaf = el; try { return fn(); } finally { t.leaf = leaf; } },
    end: () => el.end(),
  };
}

/**
 * A form field's place in the reading order: in the block being drawn, or after what was drawn last. `draw` makes the
 * field and names `parent` as its annotation's parent in the structure, so a screen reader comes to the field where it
 * stands on the form. The field's tooltip is what it is called.
 */
export function formField(doc: PDFKit.PDFDocument, draw: (parent: PDFKit.PDFStructureElement | undefined) => void) {
  const t = TAGS.get(doc);
  if (!t || t.quiet) { draw(undefined); return; }
  const el = doc.struct('Form');
  (t.leaf ?? parentOf(t)).add(el);
  try { draw(el); } finally { el.end(); }
}

/**
 * A chart: one figure to a screen reader, read by its alternative text, with every bar, label and figure drawn inside it
 * passed over. The table the chart is drawn from holds the same figures in full.
 */
export function figure<T>(doc: PDFKit.PDFDocument, alt: string, draw: () => T): T {
  const t = TAGS.get(doc);
  if (!t || t.quiet) return draw();
  let out!: T;
  parentOf(t).add(doc.struct('Figure', { alt }, () => { t.quiet++; try { out = draw(); } finally { t.quiet--; } }));
  return out;
}

/**
 * A part drawn after the pages that follow it: the contents on a cover, whose page numbers are known only once every
 * section is laid out. It takes its place in the reading order where it is opened. `fill` is called once, with the page
 * it belongs on current; each `item` it draws is one entry of the contents.
 */
export function laterPart(doc: PDFKit.PDFDocument): { fill: (draw: (item: (d: () => void) => void) => void) => void } {
  const t = TAGS.get(doc);
  if (!t || t.quiet) return { fill: (draw) => draw((d) => d()) };
  const el = doc.struct('TOC');
  parentOf(t).add(el);
  return {
    // Text drawn outside an item (the contents' own label) is the contents' own.
    fill: (draw) => {
      const leaf = t.leaf; t.leaf = el;
      const item = (d: () => void) => {
        const entry = doc.struct('TOCI');
        el.add(entry);
        const was = t.leaf; t.leaf = entry;
        try { d(); } finally { t.leaf = was; entry.end(); }
      };
      try { draw(item); } finally { t.leaf = leaf; el.end(); }
    },
  };
}

/**
 * Drawing that is not the document's content, and that a screen reader passes over: a rule, a band behind a row, the
 * mark (`Layout`); and what repeats on every page, the handling line, the page's number and a table's header drawn
 * again after a page break (`Pagination`).
 */
export function artifact<T>(doc: PDFKit.PDFDocument, draw: () => T, type: 'Layout' | 'Pagination' = 'Layout'): T {
  const t = TAGS.get(doc);
  if (!t || t.quiet) return draw();
  doc.markContent('Artifact', { type });
  t.quiet++;
  try { return draw(); } finally { t.quiet--; doc.endMarkedContent(); }
}

/**
 * A Letter document by Vantage. Its Info keys go in one order, and one not given is left out: the order is part of the
 * file and of its ID, and PDFKit cannot write an undefined value. It is a tagged PDF in English whose title a reader
 * shows in place of the file's name.
 */
export function newPdf(setup: PdfSetup): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    size: 'LETTER', layout: setup.layout ?? 'portrait', margins: setup.margins, bufferPages: setup.bufferPages ?? false,
    pdfVersion: '1.7', tagged: true, lang: 'en-US', displayTitle: true,
    info: {
      Title: setup.title, Author: 'Vantage', Subject: setup.subject,
      ...(setup.keywords === undefined ? {} : { Keywords: setup.keywords }),
      ...(setup.created === undefined ? {} : { CreationDate: setup.created }),
    },
  });
  // Whatever a builder draws or measures is first put as the standard fonts print it (winAnsi.ts), here, so that no
  // builder can leave it out: two of the four did, and a name outside WinAnsi printed in them as PDFKit happened to
  // encode it. pdfText leaves its own output alone, so a builder that already calls it draws what it drew.
  const plain = <A extends unknown[], R>(method: (text: string, ...rest: A) => R) => (text: string, ...rest: A): R => method(typeof text === 'string' ? pdfText(text) : text, ...rest);
  const d = doc as unknown as Record<'text' | 'widthOfString' | 'heightOfString', (text: string, ...rest: unknown[]) => unknown>;
  // A builder that gives a width and says `lineBreak: false` means one line in that width. PDFKit wraps all the same,
  // unless it is also given a height: the lines after the first then land on whatever is drawn under them. The height
  // of one line is given here, so such text is one line, cut with an ellipsis where it is longer.
  const text = d.text.bind(doc);
  const oneLine = (rest: unknown[]) => {
    const last = rest[rest.length - 1];
    if (!last || typeof last !== 'object') return rest;
    const options = last as PDFKit.Mixins.TextOptions;
    if (options.lineBreak !== false || options.width == null || options.height != null) return rest;
    return [...rest.slice(0, -1), { ...options, height: doc.currentLineHeight(true), ellipsis: options.ellipsis ?? true }];
  };
  // Every text is part of the document's structure: the content of the heading or cell being drawn (`block`), or a
  // paragraph of its own. Inside an artifact, or inside a text already being drawn, it is drawn as it is.
  const root = doc.struct('Document');
  doc.addStructure(root);
  const tags: Tags = { root, open: [], leaf: null, quiet: 0 };
  TAGS.set(doc, tags);
  d.text = plain((value: string, ...rest: unknown[]) => {
    const args = oneLine(rest);
    if (tags.quiet) return text(value, ...args);
    const marked = () => { tags.quiet++; try { text(value, ...args); } finally { tags.quiet--; } };
    if (tags.leaf) tags.leaf.add(marked); else parentOf(tags).add(doc.struct('P', {}, marked));
    return doc;
  });
  d.widthOfString = plain(d.widthOfString.bind(doc));
  d.heightOfString = plain(d.heightOfString.bind(doc));
  return doc;
}

/**
 * Draws the document, ends it and resolves with its bytes once it has ended. It ends through doc.end(), so a test that
 * holds that call holds the file. A draw that throws rejects with its own error.
 */
export async function pdfBytes(doc: PDFKit.PDFDocument, draw: () => void | Promise<void>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });
  try {
    await draw();
  } catch (err) {
    // The drawing failed, so the file's own failure, if any, has nobody to hear it.
    done.catch(() => undefined);
    throw err;
  }
  doc.end();
  return done;
}

export const textWidth = (doc: PDFKit.PDFDocument) => doc.page.width - doc.page.margins.left - doc.page.margins.right;
export const pageBottom = (doc: PDFKit.PDFDocument) => doc.page.height - doc.page.margins.bottom;
export const ensureRoom = (doc: PDFKit.PDFDocument, height: number) => { if (doc.y + height > pageBottom(doc)) doc.addPage(); };

/**
 * Columns across a width in proportion to their weights; a column with none weighs `fallback`. With `floors`, no column
 * is narrower than its floor: one whose share falls under it takes the floor, and the others share what is left by
 * weight. A table whose columns already clear their floors is laid out by weight alone, as before. Where the floors do
 * not fit across the width together, the width is shared by floor and something has to break.
 */
export function columnWidths(cols: ReadonlyArray<{ width?: number }>, width: number, fallback = 10, floors?: readonly number[]): number[] {
  const weight = (c: { width?: number }) => c.width || fallback;
  const total = cols.reduce((n, c) => n + weight(c), 0);
  const shares = cols.map((c) => (weight(c) / total) * width);
  if (!floors || shares.every((w, i) => w >= floors[i])) return shares;
  const need = floors.reduce((n, f) => n + f, 0);
  if (need >= width) return floors.map((f) => (f / need) * width);
  const pinned = new Set<number>();
  for (;;) {
    const free = width - [...pinned].reduce((n, i) => n + floors[i], 0);
    const open = cols.reduce((n, c, i) => (pinned.has(i) ? n : n + weight(c)), 0);
    const widths = cols.map((c, i) => (pinned.has(i) ? floors[i] : (weight(c) / open) * free));
    const under = widths.map((w, i) => (!pinned.has(i) && w < floors[i] ? i : -1)).filter((i) => i !== -1);
    if (!under.length) return widths;
    for (const i of under) pinned.add(i);
  }
}

/** A word no longer than this stays on one line in its column; a longer one (a link, a hash) may break. */
const UNBROKEN_WORD = 20;
/** A date, an amount or a number no longer than this stays on one line. */
const WHOLE_CELL = 28;
/**
 * The least each column of a table can be without breaking what should stay on one line in it: each word of its
 * header; a cell that is a date, an amount or a number, whole; and in a text column its longest word, up to the length
 * of a document number. Without a floor, a table of many columns broke a date or a header word wherever its column
 * ran out. The few longest by length are measured, not every cell, since each measure is a call into the font.
 */
export function columnFloors(
  doc: PDFKit.PDFDocument,
  cols: ReadonlyArray<{ label: string; whole: boolean; cells: Iterable<string> }>,
  set: { head: { font: string; size: number; spacing?: number }; body: { font: string; size: number }; pad: number },
): number[] {
  return cols.map((c) => {
    const keep: string[] = [];
    const offer = (s: string) => { if (!s || keep.includes(s)) return; keep.push(s); keep.sort((a, b) => b.length - a.length); if (keep.length > 4) keep.length = 4; };
    for (const v of c.cells) {
      if (c.whole) { if (v.length <= WHOLE_CELL) offer(v); } else for (const w of v.split(/\s+/)) if (w.length <= UNBROKEN_WORD) offer(w);
    }
    doc.font(set.head.font).fontSize(set.head.size);
    const label = Math.max(0, ...c.label.split(/\s+/).filter(Boolean).map((w) => doc.widthOfString(w, set.head.spacing ? { characterSpacing: set.head.spacing } : {})));
    doc.font(set.body.font).fontSize(set.body.size);
    const cell = Math.max(0, ...keep.map((s) => doc.widthOfString(s)));
    return Math.max(label, cell) + set.pad * 2 + 0.5;
  });
}

/**
 * Draws on every page kept, once the content is laid out, with the page's number and the count. The top and bottom
 * margins are 0 meanwhile, so a line drawn in a margin never starts a page of its own.
 */
export function eachPage(doc: PDFKit.PDFDocument, draw: (n: number, count: number) => void) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const { top, bottom } = doc.page.margins;
    doc.page.margins.top = 0; doc.page.margins.bottom = 0;
    artifact(doc, () => draw(i - range.start + 1, range.count), 'Pagination');
    doc.page.margins.top = top; doc.page.margins.bottom = bottom;
  }
}
export const pageOf = (n: number, count: number) => `Page ${n} of ${count}`;

export function handlingLine(doc: PDFKit.PDFDocument, marking: string, at: { x: number; y: number; width: number; size: number; color: string }) {
  doc.font('Helvetica-Bold').fontSize(at.size).fillColor(at.color).text(pdfText(marking), at.x, at.y, { width: at.width, align: 'center', lineBreak: false, ellipsis: true });
}

/**
 * Text cut to fit a width, with an ellipsis: the longest start of it that fits with the ellipsis after it, and never less
 * than its first character. Found by halving rather than by dropping one character at a time, since every measure is a
 * call into the font and a long ledger measures thousands of cells; the width of a start only grows as it lengthens, so
 * the answer is the one the one-at-a-time cut gives.
 */
export function fitText(text: string, w: number, width: (s: string) => number): string {
  if (width(text) <= w) return text;
  let lo = 1; let hi = text.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (width(`${text.slice(0, mid)}…`) <= w) lo = mid; else hi = mid - 1;
  }
  return `${text.slice(0, Math.max(1, lo)).trimEnd()}…`;
}
