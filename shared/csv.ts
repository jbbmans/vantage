import { readSheetDate, readSheetQuantity, showsNoFigure } from './sheetValues.ts';
import { timeframeProblems } from './timeframe.ts';

export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_COLUMNS = 100;

export const unprotectCell = (text: string) => (/^'\s*[=+\-@]/u.test(text) ? text.slice(1) : text);

export function safeCell(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const text = String(value ?? '');
  return /^\s*[=+\-@]/u.test(text) ? `'${text}` : text;
}

function csvCell(value: unknown): string {
  return `"${safeCell(value).replace(/"/g, '""')}"`;
}

export function rowsToCsv(rows: Array<Record<string, unknown>>, headers?: string[]): string {
  const cols = headers ? [...headers] : [];
  if (!headers) for (const row of rows) for (const key of Object.keys(row)) if (!cols.includes(key)) cols.push(key);
  return [cols.map(csvCell).join(','), ...rows.map((row) => cols.map((key) => csvCell(row[key])).join(','))].join('\r\n');
}

export function parseDelimited(text: string, delimiter: ',' | '\t', { maxRows = MAX_IMPORT_ROWS } = {}): string[][] {
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closedQuote = false;
  const finishRow = () => {
    row.push(cell);
    matrix.push(row);
    if (matrix.length > maxRows + 1) throw new Error(`Imports are limited to ${maxRows} data rows.`);
    row = [];
    cell = '';
    closedQuote = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') { quoted = false; closedQuote = true; }
      else cell += ch;
      continue;
    }
    if (closedQuote && ch !== delimiter && ch !== '\n' && ch !== '\r') throw new Error('Unexpected text after a closing quote. Check the CSV formatting.');
    if (ch === '"') {
      if (cell !== '') throw new Error('A quote inside an unquoted cell must be doubled.');
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell); cell = ''; closedQuote = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      finishRow();
    } else cell += ch;
  }
  if (quoted) throw new Error('The file ends inside a quoted cell. Check the CSV formatting.');
  if (cell !== '' || row.length || closedQuote) finishRow();
  return matrix;
}

export const ACTIVITY_CSV_COLUMNS: Array<{ key: string; header: string; aliases?: string[] }> = [
  { key: 'id', header: 'Vantage ID' },
  { key: 'date', header: 'Date', aliases: ['Start Date'] },
  // When it ran longer than a day or at a time of day (ADR-0018). "Present" in End Date, or Yes in Ongoing, is still going.
  { key: 'end_date', header: 'End Date', aliases: ['Through', 'Until'] },
  { key: 'start_time', header: 'Start Time' },
  { key: 'end_time', header: 'End Time' },
  { key: 'ongoing', header: 'Ongoing', aliases: ['Present'] },
  { key: 'title', header: 'Title' },
  { key: 'category', header: 'Category' },
  { key: 'eval_area', header: 'Evaluation Area', aliases: ['JEPES Area', 'Area'] },
  { key: 'quantity', header: 'Action Amount', aliases: ['Quantity', 'Action Quantity'] },
  { key: 'unit_label', header: 'Action Unit', aliases: ['Unit', 'Units'] },
  { key: 'dollar_amount', header: 'Transaction Value', aliases: ['Dollar Amount', 'Dollars', 'Transaction Amount'] },
  { key: 'dollar_type', header: 'Dollar Type', aliases: ['Transaction Dollar Type'] },
  { key: 'result', header: 'Result', aliases: ['Outcome'] },
  { key: 'organization', header: 'Organization', aliases: ['Org'] },
  { key: 'system', header: 'System' },
  { key: 'status', header: 'Status' },
  { key: 'visibility', header: 'Visibility' },
  { key: 'notes', header: 'Notes' },
  { key: 'evidence_links', header: 'Evidence Links', aliases: ['Evidence', 'Links'] },
];

const norm = (s: string) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

export function guessMapping(columns: string[] = []): Record<string, string> {
  const map: Record<string, string> = {};
  for (const field of ACTIVITY_CSV_COLUMNS) {
    const targets = [field.header, ...(field.aliases || []), field.key].map(norm);
    // Failing its name exactly, a header and a field's name with one inside the other. A header of a few letters ("#",
    // "No.", "Age") sits inside names it has nothing to do with, so only a longer one counts that way round.
    const hit = columns.find((c) => targets.includes(norm(c)))
      || columns.find((c) => targets.some((t) => t.length > 3 && (norm(c).includes(t) || (norm(c).length > 3 && t.includes(norm(c))))));
    if (hit && !Object.values(map).includes(hit)) map[field.key] = hit;
  }
  return map;
}

export function parseCsvText(text: string, delimiter: ',' | '\t' = ','): { columns: string[]; rows: Array<Record<string, string>> } {
  const clean = text.replace(/^\uFEFF/, '');
  if (clean.includes('\0')) throw new Error('That file contains binary data and is not a valid CSV file.');
  const matrix = parseDelimited(clean, delimiter).filter((cells) => cells.some((v) => String(v).trim() !== ''));
  if (!matrix.length) return { columns: [], rows: [] };
  const columns = matrix.shift()!.map((v) => String(v).trim());
  if (columns.length > MAX_IMPORT_COLUMNS) throw new Error(`Imports are limited to ${MAX_IMPORT_COLUMNS} columns.`);
  if (columns.some((c) => !c)) throw new Error('Every imported column needs a header.');
  if (new Set(columns.map((c) => c.toLowerCase())).size !== columns.length) throw new Error('Column headers must be unique.');
  const rows = matrix.map((cells) => Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? ''])));
  return { columns, rows };
}

/**
 * A figure from an imported cell, read as a sheet writes one (readSheetQuantity): its minus in front or behind it, in
 * parentheses or as CR, with $ and commas between thousands. A cell that is not one figure ("12abc", "1.234,56") is
 * null, never the digits it starts with. A percent sign after it is left off, as a Percent Complete column writes it.
 */
export const toNumber = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const text = String(v).trim().replace(/\s*%$/, '');
  return text ? readSheetQuantity(text) : null;
};

export const toISODate = (v: unknown): string | null => {
  if (!v) return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const month = Number(m[1]); const day = Number(m[2]);
    const d = new Date(Date.UTC(y, month - 1, day));
    if (Number.isNaN(d.getTime()) || d.getUTCFullYear() !== y || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
    return d.toISOString().slice(0, 10);
  }
  // Any other way a sheet writes one day (readSheetDate): a month by name, the year first, a day count, a time after
  // it. Never the machine's own reading of loose text, which made a bare 5 the first of May 2001 and moved a day with
  // the zone it ran in. A weekday before the date ("Tuesday, September 29, 2026") says nothing the date does not.
  return readSheetDate(s.replace(/^(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+/i, ''));
};

/** A time of day as a spreadsheet may hold it ("0800", "800", "08:00", "8:00:00 AM"), as HH:MM; null when it is none. */
export const toTime = (v: unknown): string | null => {
  const s = String(v ?? '').trim().toUpperCase();
  const m = s.match(/^(\d{1,2}):?(\d{2})(?::\d{2})?\s*(AM|PM)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  if (m[3]) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (m[3] === 'PM' ? 12 : 0); }
  if (hour > 23 || Number(m[2]) > 59) return null;
  return `${String(hour).padStart(2, '0')}:${m[2]}`;
};
export const STILL_GOING = /^(present|ongoing|current|now)$/i;
export const YES = /^(y|yes|true|1|x|ongoing|present)$/i;

export interface ImportedActivity {
  id?: string; title: string; date: string;
  /** Left out when the file has no such column, so an update leaves what the entry holds. */
  end_date?: string | null; start_time?: string | null; end_time?: string | null; ongoing?: boolean;
  category?: string | null; eval_area?: string | null; quantity: number | null;
  unit_label?: string | null; dollar_amount: number | null; dollar_type?: string | null; result?: string | null;
  organization?: string | null; system?: string | null; status: string; visibility?: string | null; notes?: string | null;
  evidence_links?: Array<{ label?: string; url?: string }>;
}

/**
 * An entry's links share one cell: "label: address", with " | " between them. A "|" inside a label or an address is
 * written "\|", and a backslash just before one is doubled. A backslash anywhere else is only itself, so a cell written
 * before this, a file share's path among them, reads as it did.
 */
const linkPiece = (text: string) => text.replace(/\\*\|/g, (marks) => `${'\\'.repeat(marks.length * 2 - 1)}|`);
function linkPieces(cell: string): string[] {
  const pieces = [''];
  const parts = cell.split('|');
  parts.forEach((part, i) => {
    let end = part.length;
    if (i < parts.length - 1) while (end > 0 && part[end - 1] === '\\') end -= 1;
    const marks = part.length - end;
    pieces[pieces.length - 1] += part.slice(0, end) + '\\'.repeat(Math.floor(marks / 2));
    if (marks % 2) pieces[pieces.length - 1] += '|';
    else if (i < parts.length - 1) pieces.push('');
  });
  return pieces;
}
/** A label may hold ": " too ("Ticket: 4471"), so a web or mail address is what follows the last one. Any other address is what follows the first. */
function readLink(piece: string): { label?: string; url?: string } {
  const last = piece.lastIndexOf(': ');
  const at = last >= 0 && /^(?:https?:\/\/|mailto:)/i.test(piece.slice(last + 2)) ? last : piece.indexOf(': ');
  return at < 0 ? { label: undefined, url: piece } : { label: piece.slice(0, at) || undefined, url: piece.slice(at + 2) || undefined };
}

/** The columns of an activity where a lone dash is an empty cell, not something that could not be read. */
const NONE_AS_DASH = new Set(['date', 'end_date', 'start_time', 'end_time', 'quantity', 'dollar_amount']);
const activityCell = (field: string, raw: string): string => (NONE_AS_DASH.has(field) && showsNoFigure(raw) ? '' : raw);

/**
 * `undated`: an empty Date cell is an undated entry, as the record allows (the import, ADR-0019); one that says something unreadable is still refused.
 * `checkUndated`: refuse here a time or an end date whose row has no date. Without it such a row is read in full and the save
 * refuses it, so a caller that lets the row be corrected has what it says to correct.
 * `refused` holds each refused row beside its problem, for that same caller: what was read of it, the text of the cells that
 * could not be, and what is wrong by field. A row is refused for the first of these, and all of them are to be corrected.
 */
export function applyMapping(rows: Array<Record<string, string>>, mapping: Record<string, string>, opts: { undated?: boolean; checkUndated?: boolean } = {}) {
  const records: ImportedActivity[] = [];
  /** `field`: the one the row is refused for, where the issue is about a figure. */
  const problems: Array<{ row: number; issue: string; field?: 'quantity' | 'dollar_amount' }> = [];
  const refused: Array<{ read: ImportedActivity; unread: Record<string, string>; fieldErrors: Record<string, string> }> = [];
  rows.forEach((row, i) => {
    const rec: Record<string, unknown> = {};
    for (const [field, column] of Object.entries(mapping)) {
      if (!column) continue;
      const raw = row[column];
      rec[field] = raw == null ? '' : activityCell(field, unprotectCell(String(raw).trim()));
    }
    const out: ImportedActivity = {
      id: rec.id ? String(rec.id) : undefined,
      title: String(rec.title || '').trim(),
      date: toISODate(rec.date) || '',
      category: rec.category ? String(rec.category) : null,
      eval_area: rec.eval_area ? String(rec.eval_area) : null,
      quantity: toNumber(rec.quantity),
      unit_label: rec.unit_label ? String(rec.unit_label) : null,
      dollar_amount: toNumber(rec.dollar_amount),
      dollar_type: rec.dollar_type ? String(rec.dollar_type).toLowerCase() : null,
      result: rec.result ? String(rec.result) : null,
      organization: rec.organization ? String(rec.organization) : null,
      system: rec.system ? String(rec.system) : null,
      status: rec.status === 'planned' ? 'planned' : 'completed',
      visibility: rec.visibility === 'unit' || rec.visibility === 'private' ? String(rec.visibility) : null,
      notes: rec.notes ? String(rec.notes) : null,
      evidence_links: rec.evidence_links
        ? linkPieces(String(rec.evidence_links)).map((s) => s.trim()).filter(Boolean).map(readLink)
        : [],
    };
    // The timeframe, from the columns the file has.
    const mapped = (field: string) => Boolean(mapping[field]);
    const said = (field: string) => String(rec[field] ?? '');
    const unread: Record<string, string> = {};
    /** What stops the row, in the order it is said. */
    const wrong: Array<{ issue: string; fieldErrors: Record<string, string>; field?: 'quantity' | 'dollar_amount' }> = [];
    const unreadable = (field: string, name: string) => { if (said(field)) unread[field] = said(field); wrong.push({ issue: `unreadable ${name}`, fieldErrors: { [field]: `unreadable ${name}` } }); };
    if (!out.title) wrong.push({ issue: 'missing title', fieldErrors: { title: 'Required.' } });
    if (!out.date && !(opts.undated && mapped('date') && !said('date'))) unreadable('date', 'date');
    if (mapped('end_date')) {
      if (STILL_GOING.test(said('end_date'))) { out.end_date = null; out.ongoing = true; }
      else { out.end_date = said('end_date') ? toISODate(said('end_date')) : null; if (said('end_date') && !out.end_date) unreadable('end_date', 'end date'); }
    }
    for (const field of ['start_time', 'end_time'] as const) {
      if (!mapped(field)) continue;
      out[field] = said(field) ? toTime(said(field)) : null;
      if (said(field) && !out[field]) unreadable(field, field.replace('_', ' '));
    }
    if (mapped('ongoing')) out.ongoing = Boolean(out.ongoing) || YES.test(said('ongoing'));
    // An end date given, in a file that does not say otherwise, is the day it ended.
    else if (out.end_date) out.ongoing = false;
    // A figure the file gives and this cannot read is said beside its row: the entry is not brought in without it.
    for (const [field, name] of [['dollar_amount', 'transaction value'], ['quantity', 'action amount']] as const) {
      if (!said(field) || out[field] != null) continue;
      unread[field] = said(field);
      wrong.push({ issue: `unreadable ${name}`, field, fieldErrors: { [field]: 'Not a number.' } });
    }
    const timeframe = out.date || opts.checkUndated ? timeframeProblems('activities', out) : null;
    if (timeframe) wrong.push({ issue: timeframe.message, fieldErrors: timeframe.fieldErrors });
    if (!wrong.length) { records.push(out); return; }
    const [{ issue, field }] = wrong;
    problems.push({ row: i + 2, issue, ...(field ? { field } : {}) });
    refused.push({ read: out, unread, fieldErrors: Object.assign({}, ...wrong.map((w) => w.fieldErrors)) });
  });
  return { records, problems, refused };
}

export function activityToCsvRow(a: Record<string, unknown>): Record<string, unknown> {
  const links = Array.isArray(a.evidence_links)
    ? (a.evidence_links as Array<{ label?: string | null; url?: string | null }>).map((l) => linkPiece([l.label, l.url].filter(Boolean).join(': '))).join(' | ')
    : '';
  const ongoing = a.ongoing === 1 || a.ongoing === true;
  const row: Record<string, unknown> = {};
  for (const col of ACTIVITY_CSV_COLUMNS) row[col.header] = col.key === 'evidence_links' ? links : a[col.key] ?? '';
  // Still going: "Present" in End Date and Yes in Ongoing, either of which reads back as ongoing.
  row['End Date'] = ongoing ? 'Present' : a.end_date ?? '';
  row.Ongoing = ongoing ? 'Yes' : '';
  return row;
}
