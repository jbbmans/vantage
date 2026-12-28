import { readZip, buildZip, ZipError, type ZipEntry } from './zip.ts';

export { ZipError };

export class WorkbookError extends Error {
  constructor(message: string) { super(message); this.name = 'WorkbookError'; }
}

export interface Sheet {
  name: string;
  rows: string[][];
  /** Whether the sheet was cut: a value lies past the rows read, or it holds more cells than are read. */
  truncated: boolean;
  /** Whether what lies past the limits holds a value. Formatted, empty rows there set neither this nor `truncated`. */
  valuesLeftOut: boolean;
}
export interface Workbook {
  sheets: Sheet[];
  notes: string[];
}

export interface WorkbookLimits { maxRows?: number; maxColumns?: number; maxCells?: number }

const XML_DECL_ENTITY = /<!(DOCTYPE|ENTITY)\b/i;

function assertNoEntities(xml: string, part: string) {
  if (XML_DECL_ENTITY.test(xml)) throw new WorkbookError(`The part "${part}" declares an XML entity. Vantage does not open workbooks that do.`);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, body) ? ENTITIES[body] : whole;
  });
}

/**
 * Each <tag …>body</tag> or <tag …/> in order, found by scanning forward once. A global lazy pattern rescans to the end
 * of the part from every unterminated opening tag, so a workbook of a few hundred bytes ('<row>' repeated) holds the
 * server for seconds. A missing close ends the scan: no later element can have one either.
 */
function* elements(xml: string, tag: string): Generator<{ attrs: string; body: string }> {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let at = 0;
  for (;;) {
    const start = xml.indexOf(open, at);
    if (start < 0) return;
    const next = xml.charCodeAt(start + open.length);
    // The name must end here (<c, not <col): whitespace, '>' or '/'.
    if (!(next === 32 || next === 9 || next === 10 || next === 13 || next === 62 || next === 47)) { at = start + open.length; continue; }
    const gt = xml.indexOf('>', start + open.length);
    if (gt < 0) return;
    if (xml.charCodeAt(gt - 1) === 47) { yield { attrs: xml.slice(start + open.length, gt - 1), body: '' }; at = gt + 1; continue; }
    const end = xml.indexOf(close, gt + 1);
    if (end < 0) return;
    yield { attrs: xml.slice(start + open.length, gt), body: xml.slice(gt + 1, end) };
    at = end + close.length;
  }
}

const ATTRS = new Map<string, RegExp>();
const attr = (attrs: string, name: string) => {
  let re = ATTRS.get(name);
  if (!re) ATTRS.set(name, re = new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return re.exec(attrs)?.[1];
};
const textOf = (body: string) => { let text = ''; for (const t of elements(body, 't')) text += decode(t.body); return text; };

/** Column letters to a zero-based index: A is 0, Z is 25, AA is 26. */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) break;
    n = n * 26 + (code - 64);
  }
  return n - 1;
}

function sharedStrings(xml: string): string[] {
  assertNoEntities(xml, 'sharedStrings.xml');
  const out: string[] = [];
  for (const si of xml.split('<si>').slice(1)) {
    const body = si.split('</si>')[0];
    out.push(textOf(body));
  }
  return out;
}

function serialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial <= 0 || serial > 2_958_465) return null;
  const days = Math.floor(serial) - (serial >= 61 ? 1 : 0);
  const ms = Date.UTC(1900, 0, 1) + (days - 1) * 86_400_000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** The day a workbook that counts from 1904 numbers 0 is the day one that counts from 1900 numbers 1,462. */
const DAYS_TO_1904 = 1462;

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/**
 * The parts of a number format that hold letters without asking for a date: words in quotes, a character after a
 * backslash, the character an underscore or an asterisk pads with, and a colour, currency, locale or condition in
 * brackets, as in [Red] or [$USD]. A bracket holding only h, m or s counts elapsed time, so it is left in. An opening
 * quote or bracket that never closes takes the rest, which keeps this to one pass over a long format.
 */
const FORMAT_LITERALS = /"[^"]*"?|\\.|[_*].|\[(?!(?:h+|m+|s+)\])[^\]]*\]?/gi;

function dateStyles(stylesXml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  assertNoEntities(stylesXml, 'styles.xml');
  const customDateFormats = new Set<number>();
  for (const { attrs } of elements(stylesXml, 'numFmt')) {
    const id = attr(attrs, 'numFmtId');
    const code = decode(attr(attrs, 'formatCode') ?? '');
    if (id && /^\d+$/.test(id) && /[dmyhs]/i.test(code.replace(FORMAT_LITERALS, '')) && !/^[#0.,%\s]+$/.test(code)) customDateFormats.add(Number(id));
  }
  const cellXfs = stylesXml.split('<cellXfs')[1]?.split('</cellXfs>')[0] || '';
  let index = 0;
  for (const { attrs } of elements(cellXfs, 'xf')) {
    const id = Number(attr(attrs, 'numFmtId') ?? 0);
    if (BUILTIN_DATE_FORMATS.has(id) || customDateFormats.has(id)) out.add(index);
    index += 1;
  }
  return out;
}

function parseSheet(xml: string, strings: string[], dateStyleIndexes: Set<number>, from1904: boolean, limits: Required<WorkbookLimits>, name: string): Sheet {
  assertNoEntities(xml, name);
  const rows: string[][] = [];
  let cells = 0;
  let truncated = false;
  let valuesLeftOut = false;

  const valueOf = (attrs: string, body: string): string => {
    const type = /\bt="([^"]+)"/.exec(attrs)?.[1] || 'n';
    if (type === 'inlineStr') return textOf(body);
    const v = elements(body, 'v').next().value?.body;
    if (v == null) return '';
    if (type === 's') return strings[Number(v)] ?? '';
    if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
    if (type === 'e' || type === 'str') return decode(v);
    const style = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1);
    const num = Number(v);
    const asDate = dateStyleIndexes.has(style) && num > 0 ? serialToIso(from1904 ? num + DAYS_TO_1904 : num) : null;
    return asDate ?? decode(v);
  };
  const holdsValue = (rowBody: string) => {
    for (const { attrs, body } of elements(rowBody, 'c')) if (body && valueOf(attrs, body).trim()) return true;
    return false;
  };

  for (const rowMatch of elements(xml, 'row')) {
    const declared = Number(/\br="(\d+)"/.exec(rowMatch.attrs)?.[1] ?? 0);
    // A row past the limit is left out whole: added after the last one read, it would be taken for the row there. One
    // that is only formatted leaves nothing out, so it does not mark the sheet as cut.
    if (truncated || rows.length >= limits.maxRows || declared > limits.maxRows) {
      if (!holdsValue(rowMatch.body)) continue;
      truncated = true;
      valuesLeftOut = true;
      break;
    }
    while (declared > 0 && rows.length < declared - 1) rows.push([]);
    const row: string[] = [];
    for (const { attrs, body } of elements(rowMatch.body, 'c')) {
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : row.length;
      if (col < 0 || col >= limits.maxColumns) continue;
      cells += 1;
      if (cells > limits.maxCells) { truncated = true; valuesLeftOut = holdsValue(rowMatch.body); break; }
      while (row.length < col) row.push('');
      row[col] = valueOf(attrs, body);
    }
    rows.push(row);
  }

  // Trailing entirely-empty rows are formatting, not data.
  while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop();
  return { name, rows, truncated, valuesLeftOut };
}

/**
 * Workbooks written by the OpenXML SDK (SharePoint, Power Automate, many .NET exports) prefix every element,
 * as in <x:row>. Element names are all this reader matches on, so the prefix is dropped.
 */
const unprefixed = (xml: string) => xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1');

export function readWorkbook(buf: Buffer, limits: WorkbookLimits = {}): Workbook {
  const bounds: Required<WorkbookLimits> = {
    maxRows: limits.maxRows ?? 50_000,
    maxColumns: limits.maxColumns ?? 256,
    maxCells: limits.maxCells ?? 1_000_000,
  };
  const parts = readZip(buf);
  const text = (name: string) => { const b = parts.get(name); return b ? unprefixed(b.toString('utf8')) : undefined; };

  const notes: string[] = [];
  if ([...parts.keys()].some((n) => /vbaProject\.bin$/i.test(n))) notes.push('This workbook contains macros. Vantage read its cell values and did not open the macro code.');
  if (parts.has('xl/externalLinks/externalLink1.xml') || [...parts.keys()].some((n) => n.startsWith('xl/externalLinks/'))) notes.push('This workbook links to other files. Vantage read only the values saved inside it and followed no link.');
  if ([...parts.keys()].some((n) => /queryTable/i.test(n) || /connections\.xml$/i.test(n))) notes.push('This workbook holds a saved data connection. Vantage did not run it.');

  const workbookXml = text('xl/workbook.xml');
  if (!workbookXml) throw new WorkbookError('This file is not an Excel workbook.');
  assertNoEntities(workbookXml, 'workbook.xml');

  const relsXml = text('xl/_rels/workbook.xml.rels') || '';
  assertNoEntities(relsXml, 'workbook.xml.rels');
  const targets = new Map<string, string>();
  for (const { attrs } of elements(relsXml, 'Relationship')) {
    const id = attr(attrs, 'Id');
    const target = attr(attrs, 'Target');
    if (id && target) targets.set(id, decode(target));
  }

  const strings = sharedStrings(text('xl/sharedStrings.xml') || '');
  const styleIndexes = dateStyles(text('xl/styles.xml'));
  // Excel for Mac long saved workbooks that count their days from 1904, and Excel still offers it.
  const from1904 = /^(?:1|true)$/.test(attr(elements(workbookXml, 'workbookPr').next().value?.attrs ?? '', 'date1904') ?? '');

  const sheets: Sheet[] = [];
  const sheetsXml = workbookXml.split('<sheets')[1]?.split('</sheets>')[0] ?? workbookXml;
  for (const { attrs } of elements(sheetsXml, 'sheet')) {
    const name = decode(/\bname="([^"]*)"/.exec(attrs)?.[1] || `Sheet ${sheets.length + 1}`);
    const state = /\bstate="([^"]*)"/.exec(attrs)?.[1];
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1];
    if (state === 'hidden' || state === 'veryHidden') { notes.push(`The sheet "${name}" is hidden in this workbook, so it was not offered for import.`); continue; }
    const target = rid ? targets.get(rid) : undefined;
    const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`) : `xl/worksheets/sheet${sheets.length + 1}.xml`;
    const sheetXml = text(path);
    if (!sheetXml) { notes.push(`The sheet "${name}" could not be read from this workbook.`); continue; }
    sheets.push(parseSheet(sheetXml, strings, styleIndexes, from1904, bounds, name));
  }
  if (!sheets.length) throw new WorkbookError('This workbook has no readable sheet.');
  return { sheets, notes };
}

export function readDelimited(text: string, delimiter = ','): string[][] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === delimiter) { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop();
  return rows;
}

export function sniffDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const counts = [',', '\t', ';', '|'].map((d) => [d, firstLine.split(d).length - 1] as const);
  const best = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return best[1] > 0 ? best[0] : ',';
}

// Writing

export interface SheetOut { name: string; rows: Array<Array<string | number | null | undefined>> }

/** Characters XML 1.0 cannot carry at all: control characters other than tab, newline and carriage return. */
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const escapeXml = (s: string) => s.replace(XML_INVALID, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A zero-based column index as its letters: 0 is A, 26 is AA. */
export function columnLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
}

/** A sheet name Excel accepts: at most 31 characters, none of []:*?/\, and not repeated in the workbook. */
function sheetName(name: string, taken: Set<string>): string {
  const base = (name.replace(/[[\]:*?/\\]/g, ' ').trim() || 'Sheet').slice(0, 31);
  let candidate = base;
  for (let i = 2; taken.has(candidate.toLowerCase()); i += 1) candidate = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * A plain .xlsx workbook: one sheet per entry, every value as written. Text goes in as inline strings, so a cell that
 * starts with "=" is text in Excel and is never run as a formula; numbers go in as numbers. No styles, macros, links or
 * shared strings: readWorkbook reads it back cell for cell.
 */
export function writeWorkbook(sheets: SheetOut[]): Buffer {
  const taken = new Set<string>();
  const named = (sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }]).map((s) => ({ ...s, name: sheetName(s.name, taken) }));
  const sheetXml = (rows: SheetOut['rows']) => {
    const body = rows.map((cells, r) => {
      const xml = cells.map((value, c) => {
        if (value == null || value === '') return '';
        const ref = `${columnLetters(c)}${r + 1}`;
        if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
      }).join('');
      return `<row r="${r + 1}">${xml}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
  };
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${named.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${named.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${named.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${named.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>' },
    ...named.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows) })),
  ];
  return buildZip(entries);
}
