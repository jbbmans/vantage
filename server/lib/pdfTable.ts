import { artifact, columnFloors, columnWidths, ensureRoom, pageBottom, tableParts, textWidth } from './pdfDocument.ts';
import { FONT, INK, MUTED, hairline, paragraph, subhead, write } from './pdfDesign.ts';

/**
 * A report table set as a printed financial table is (ADR-0070): a heavy rule over the header, a light one under it,
 * hairlines between rows, a bold total under a light rule, and a heavy rule to close it. No fills, and every rule in the
 * ink, so it prints the same in black and white. Figures are
 * right-aligned in Helvetica's equal-width figures, so they line up. Every cell is printed whole, wrapped in its
 * column, and no column is narrower than its header's words, its dates and figures and its longest ordinary word
 * (columnFloors). The header is drawn again on every page the table reaches. One table to a screen reader however
 * many pages it runs (tableParts), its total row a row like any other.
 */

export interface Column {
  key: string;
  label: string;
  align?: 'left' | 'right';
  /** A relative width. */
  width?: number;
  /** A date, an amount or a number: kept on one line. */
  whole?: boolean;
}

export interface TableSpec {
  /** The table's title, its third-level heading. */
  title?: string;
  /** A line under the title: what the rows are. */
  note?: string;
  columns: Column[];
  /** Each cell as printed: the builder formats it. */
  rows: Array<Record<string, string>>;
  /** A last row in bold under a rule: the column totals. */
  total?: Record<string, string>;
  /** Printed in place of the table when there are no rows. */
  empty: string;
  /** The body size; the header is set a little smaller. */
  size?: number;
  /** Lines under the table: how much of it is shown, where its figures come from. */
  after?: string[];
}

const PAD_X = 4;
const PAD_Y = 3.3;
/** A cell longer than this, or taller than half a page, is shortened in print so a row always fits a page. */
export const MAX_CELL = 600;
/**
 * A long table is drawn this many rows at a time, with the event loop let go between, so other requests are answered
 * while a 5,000-row report prints. The pages drawn are the same either way.
 */
export const PDF_ROWS_PER_TURN = 250;
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Draws the table; says whether any cell had to be shortened, so the report can say so in its notes. */
export async function table(doc: PDFKit.PDFDocument, spec: TableSpec): Promise<{ shortened: boolean }> {
  const left = doc.page.margins.left; const width = textWidth(doc);
  let shortened = false;
  if (!spec.rows.length) {
    if (spec.title) subhead(doc, spec.title, { note: spec.note, keep: 20 });
    paragraph(doc, spec.empty, { color: MUTED, size: 8.4 }); doc.moveDown(0.4);
    return { shortened };
  }

  const size = spec.size ?? 8; const head = Math.max(6.6, size - 0.4);
  const cut = (v: string) => { if (v.length <= MAX_CELL) return v; shortened = true; return `${v.slice(0, MAX_CELL - 1).trimEnd()}…`; };
  const all = spec.total ? [...spec.rows, spec.total] : spec.rows;
  const cellsOf = function* (key: string) { for (const r of all) yield r[key] ?? ''; };
  const floors = columnFloors(doc, spec.columns.map((c) => ({ label: c.label, whole: Boolean(c.whole), cells: cellsOf(c.key) })), { head: { font: FONT.bold, size: head }, body: { font: FONT.regular, size }, pad: PAD_X });
  const widths = columnWidths(spec.columns, width, 10, floors);
  const cols = spec.columns.map((c, i) => ({ ...c, w: widths[i] }));
  const cellHeight = (v: string, w: number, bold: boolean, at = size) => doc.font(bold ? FONT.bold : FONT.regular).fontSize(at).heightOfString(v, { width: w - PAD_X * 2, lineGap: 0.8 });
  // A row is drawn in one piece, so no cell may be taller than half a page: the longest start of it that fits is kept.
  const tallest = (doc.page.height - doc.page.margins.top - doc.page.margins.bottom) / 2;
  const fit = (v: string, w: number, bold: boolean) => {
    if (cellHeight(v, w, bold) <= tallest) return v;
    shortened = true;
    let lo = 0; let hi = v.length;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (cellHeight(`${v.slice(0, mid).trimEnd()}…`, w, bold) <= tallest) lo = mid; else hi = mid - 1; }
    return `${v.slice(0, lo).trimEnd()}…`;
  };
  const rule = (y: number, weight: number) => artifact(doc, () => doc.strokeColor(INK).lineWidth(weight).moveTo(left, y).lineTo(left + width, y).stroke());
  const headH = Math.max(...cols.map((c) => cellHeight(c.label, c.w, true, head))) + PAD_Y * 2;
  // The header and its first rows are kept together (three, or all of a shorter table, and never more than a third of a
  // page), and the title with them, so neither ends a page with a row or two under it.
  const firstRows = all.slice(0, 3).reduce((h, row) => h + Math.max(...cols.map((c) => cellHeight(row[c.key] ?? '', c.w, false))) + PAD_Y * 2, 0);
  const start = headH + Math.min(firstRows, (doc.page.height - doc.page.margins.top - doc.page.margins.bottom) / 3);
  if (spec.title) subhead(doc, spec.title, { note: spec.note, keep: start });
  const tags = tableParts(doc, all.length);

  // The header, and again at the top of each later page the table reaches, under a line that says it goes on.
  const header = (again: boolean) => {
    if (again) { write(doc, `${spec.title ?? 'Table'} (continued)`, FONT.italic, 7.2, MUTED); doc.moveDown(0.2); }
    const y = doc.y;
    rule(y, 0.9);
    tags.row(() => {
      let x = left;
      cols.forEach((c) => {
        tags.header(() => doc.font(FONT.bold).fontSize(head).fillColor(INK).text(c.label, x + PAD_X, y + PAD_Y + 0.4, { width: c.w - PAD_X * 2, align: c.align ?? 'left', lineGap: 0.8 }));
        x += c.w;
      });
    });
    rule(y + headH, 0.5);
    doc.x = left; doc.y = y + headH;
  };

  ensureRoom(doc, start);
  await tags.table(async () => {
    header(false);
    for (let n = 0; n < all.length; n++) {
      if (n && n % PDF_ROWS_PER_TURN === 0) await nextTurn();
      const isTotal = Boolean(spec.total) && n === all.length - 1;
      const cells = cols.map((c) => fit(cut(all[n][c.key] ?? ''), c.w, isTotal));
      const h = Math.max(...cols.map((c, i) => cellHeight(cells[i], c.w, isTotal))) + PAD_Y * 2;
      if (doc.y + h > pageBottom(doc)) { doc.addPage(); artifact(doc, () => header(true), 'Pagination'); }
      const y = doc.y;
      if (isTotal) rule(y, 0.5);
      tags.row(() => {
        let x = left;
        cols.forEach((c, i) => {
          tags.cell(() => doc.font(isTotal ? FONT.bold : FONT.regular).fontSize(size).fillColor(INK).text(cells[i], x + PAD_X, y + PAD_Y + 0.4, { width: c.w - PAD_X * 2, align: c.align ?? 'left', lineGap: 0.8 }));
          x += c.w;
        });
      });
      if (n === all.length - 1) rule(y + h, 0.9);
      else if (!(spec.total && n === all.length - 2)) hairline(doc, left, y + h, width);
      doc.x = left; doc.y = y + h;
    }
  });
  if (spec.after?.length) { doc.moveDown(0.35); for (const line of spec.after) write(doc, line, FONT.regular, 7, MUTED, { lineGap: 1 }); }
  doc.moveDown(0.7);
  return { shortened };
}
