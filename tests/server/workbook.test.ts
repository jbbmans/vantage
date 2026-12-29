import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWorkbook, readDelimited, sniffDelimiter, columnIndex, WorkbookError } from '../../server/lib/workbook.ts';
import { buildZip, readZip, ZipError } from '../../server/lib/zip.ts';

function xlsx(options: {
  sheets: Array<{ name: string; xml: string; hidden?: boolean }>;
  shared?: string[];
  styles?: string;
  /** The workbook's own properties, as attributes: date1904="1" counts its days from 1904. */
  properties?: string;
  /** The prefix its writer puts on the workbook's own tags: "x:" for <x:workbookPr>. */
  prefix?: string;
  extraParts?: Record<string, string>;
} ): Buffer {
  const { sheets, shared = [], styles, properties, prefix = '', extraParts = {} } = options;
  const sheetTags = sheets.map((s, i) => `<${prefix}sheet name="${s.name}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('');
  const rels = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('');
  const entries = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types/>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0"?><${prefix}workbook xmlns:r="r">${properties ? `<${prefix}workbookPr ${properties}/>` : ''}<${prefix}sheets>${sheetTags}</${prefix}sheets></${prefix}workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships>${rels}</Relationships>` },
    { name: 'xl/sharedStrings.xml', data: `<?xml version="1.0"?><sst count="${shared.length}">${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>` },
    ...(styles ? [{ name: 'xl/styles.xml', data: styles }] : []),
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
    ...Object.entries(extraParts).map(([name, data]) => ({ name, data })),
  ];
  return buildZip(entries);
}

const sheet = (rows: string) => `<?xml version="1.0"?><worksheet><sheetData>${rows}</sheetData></worksheet>`;

test('reads text, numbers, shared strings and inline strings out of a sheet', () => {
  const wb = readWorkbook(xlsx({
    shared: ['Document', 'Amount', 'ULO-0264'],
    sheets: [{
      name: 'Open items',
      xml: sheet(`
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1118.38</v></c></row>
        <row r="3"><c r="A3" t="inlineStr"><is><t>MIPR-9001</t></is></c><c r="B3"><v>250</v></c></row>
      `),
    }],
  }));
  assert.equal(wb.sheets.length, 1);
  assert.equal(wb.sheets[0].name, 'Open items');
  assert.deepEqual(wb.sheets[0].rows, [
    ['Document', 'Amount'],
    ['ULO-0264', '1118.38'],
    ['MIPR-9001', '250'],
  ]);
});

test('a formula cell yields its saved result, and the formula itself is never read', () => {
  const wb = readWorkbook(xlsx({
    sheets: [{ name: 'Totals', xml: sheet('<row r="1"><c r="A1"><f>SUM(B1:B9)</f><v>4200</v></c></row>') }],
  }));
  assert.deepEqual(wb.sheets[0].rows, [['4200']]);
  assert.ok(!JSON.stringify(wb).includes('SUM('), 'the formula text must not travel with the data');
});

test('a macro-enabled workbook is read as data, and the macro is left alone', () => {
  const wb = readWorkbook(xlsx({
    sheets: [{ name: 'Data', xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>fine</t></is></c></row>') }],
    extraParts: { 'xl/vbaProject.bin': 'not actually executable in this test, and never executed anywhere' },
  }));
  assert.deepEqual(wb.sheets[0].rows, [['fine']]);
  assert.ok(wb.notes.some((n) => /macro/i.test(n)), 'the person importing is told a macro is present');
  assert.ok(!JSON.stringify(wb.sheets).includes('never executed anywhere'), 'macro bytes never reach the parsed data');
});

test('an external link is reported and never followed', () => {
  const wb = readWorkbook(xlsx({
    sheets: [{ name: 'Data', xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>ok</t></is></c></row>') }],
    extraParts: { 'xl/externalLinks/externalLink1.xml': '<externalLink><externalBook r:id="rId1"/></externalLink>' },
  }));
  assert.ok(wb.notes.some((n) => /link/i.test(n)));
});

test('a workbook declaring an XML entity is refused rather than expanded', () => {
  const evil = sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>&boom;</t></is></c></row>')
    .replace('<?xml version="1.0"?>', '<?xml version="1.0"?><!DOCTYPE worksheet [<!ENTITY boom "aaaaaaaa">]>');
  assert.throws(
    () => readWorkbook(xlsx({ sheets: [{ name: 'Data', xml: evil }] })),
    (e: Error) => e instanceof WorkbookError && /entity/i.test(e.message),
  );
});

test('a hidden sheet is not offered for import', () => {
  const wb = readWorkbook(xlsx({
    sheets: [
      { name: 'Visible', xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c></row>') },
      { name: 'Scratch', hidden: true, xml: sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>b</t></is></c></row>') },
    ],
  }));
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Visible']);
  assert.ok(wb.notes.some((n) => n.includes('Scratch')));
});

test('a date cell comes back as a date, not as a serial number', () => {
  const styles = `<?xml version="1.0"?><styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
  const wb = readWorkbook(xlsx({
    styles,
    sheets: [{ name: 'Dates', xml: sheet('<row r="1"><c r="A1" s="1"><v>45000</v></c><c r="B1" s="0"><v>45000</v></c></row>') }],
  }));
  assert.equal(wb.sheets[0].rows[0][0], '2023-03-15');
  assert.equal(wb.sheets[0].rows[0][1], '45000', 'a plain number stays a number');
});

test('a workbook that counts its days from 1904 reads each date as the day it shows', () => {
  const read = (properties: string | undefined, value: string, prefix = '') => readWorkbook(xlsx({
    prefix,
    styles: '<?xml version="1.0"?><styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    properties,
    sheets: [{ name: 'Dates', xml: sheet(`<row r="1"><c r="A1" s="1"><v>${value}</v></c><c r="B1"><v>${value}</v></c></row>`) }],
  })).sheets[0].rows[0];

  for (const properties of ['date1904="1"', 'date1904="true"', 'filterPrivacy="1" date1904="1" defaultThemeVersion="124226"']) {
    assert.deepEqual(read(properties, '44834'), ['2026-10-01', '44834'], `${properties}: the date moves and the plain number does not`);
    assert.equal(read(properties, '1')[0], '1904-01-02', `${properties}: the first days of the count, before the leap day the 1900 count invents`);
  }
  for (const properties of [undefined, 'date1904="0"', 'date1904="false"', 'defaultThemeVersion="124226"']) {
    assert.deepEqual(read(properties, '44834'), ['2022-09-30', '44834'], `${properties}: counted from 1900`);
  }
  assert.deepEqual(read('date1904="1"', '44834', 'x:'), ['2026-10-01', '44834'], 'whatever prefix its writer puts on the tags');
  // Zero and below is not a day in either count, and stays the number that was saved.
  assert.equal(read('date1904="1"', '0')[0], '0');
  assert.equal(read('date1904="1"', '-5')[0], '-5');
});

/** A styles part whose second cell style (s="1") shows numbers in this custom format. The first is General. */
const stylesFor = (formatCode: string) => `<?xml version="1.0"?><styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="${formatCode.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>`;
/** What a cell holding this number reads as when it is shown in that format. */
const readUnder = (formatCode: string, value: number) => readWorkbook(xlsx({
  styles: stylesFor(formatCode),
  sheets: [{ name: 'Formats', xml: sheet(`<row r="1"><c r="A1" s="1"><v>${value}</v></c></row>`) }],
})).sheets[0].rows[0][0];

test('an amount shown with a colour, a currency or a unit in its format is read as the amount, not as a date', () => {
  for (const code of [
    '"$"#,##0.00;[Red]"$"#,##0.00',
    '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
    '#,##0.00;[Magenta]-#,##0.00',
    '[$USD] #,##0.00',
    '#,##0.00\\ [$kr-41D]',
    '[>=1000]#,##0;[Yellow]0.0',
    '0.0\\ \\h\\r\\s',
    '#,##0_m',
    '*s#,##0',
  ]) assert.equal(readUnder(code, 4300), '4300', code);

  // The currency format Excel itself offers, negatives in red, beside a date column: a row of a sheet of open work.
  const styles = '<?xml version="1.0"?><styleSheet><numFmts count="1"><numFmt numFmtId="8" formatCode="&quot;$&quot;#,##0.00_);[Red]\\(&quot;$&quot;#,##0.00\\)"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="8"/></cellXfs></styleSheet>';
  const wb = readWorkbook(xlsx({
    styles,
    shared: ['Document', 'Due', 'Amount', 'ULO-0264', 'MIPR-9001'],
    sheets: [{
      name: 'Open items',
      xml: sheet(`
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
        <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="1"><v>45000</v></c><c r="C2" s="2"><v>4300</v></c></row>
        <row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" s="1"><v>45000</v></c><c r="C3" s="2"><v>-250.5</v></c></row>
      `),
    }],
  }));
  assert.deepEqual(wb.sheets[0].rows, [
    ['Document', 'Due', 'Amount'],
    ['ULO-0264', '2023-03-15', '4300'],
    ['MIPR-9001', '2023-03-15', '-250.5'],
  ]);
});

test('a date format is still a date with a locale in brackets, escaped separators or a time beside it', () => {
  for (const code of [
    'yyyy-mm-dd',
    '[$-F800]dddd, mmmm dd, yyyy',
    'd\\-mmm\\-yy',
    '[$-409]m/d/yy h:mm AM/PM;@',
    '[Red]mm/dd/yyyy',
    '"Due "mm/dd/yyyy',
  ]) assert.equal(readUnder(code, 45000), '2023-03-15', code);
});

test('a count of elapsed hours, minutes or seconds in brackets is read as any other time is', () => {
  const asTime = readUnder('h:mm:ss', 1.5);
  assert.notEqual(asTime, '1.5', 'a time format is not read as a plain number');
  for (const code of ['[h]:mm:ss', '[hh]:mm', '[mm]:ss', '[h]', '[m]', '[ss]']) assert.equal(readUnder(code, 1.5), asTime, code);
});

test('a format code that never closes a bracket or a quote is read in one pass', () => {
  for (const code of ['['.repeat(200_000), `${'[Red'.repeat(50_000)}`, '"'.repeat(200_001), `${'\\['.repeat(100_000)}yyyy`, `0${'_['.repeat(100_000)}`]) {
    const started = performance.now();
    readUnder(code, 4300);
    // One pass is a few ms. A pattern that looked for each bracket's close from every opening one took seconds.
    assert.ok(performance.now() - started < 1000, `${code.slice(0, 8)} took ${Math.round(performance.now() - started)} ms`);
  }
});

test('sparse rows and columns keep their positions', () => {
  const wb = readWorkbook(xlsx({
    sheets: [{ name: 'Sparse', xml: sheet('<row r="1"><c r="C1" t="inlineStr"><is><t>third column</t></is></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>fourth row</t></is></c></row>') }],
  }));
  assert.deepEqual(wb.sheets[0].rows, [['', '', 'third column'], [], [], ['fourth row']]);
});

test('column letters map to positions past Z', () => {
  assert.equal(columnIndex('A'), 0);
  assert.equal(columnIndex('Z'), 25);
  assert.equal(columnIndex('AA'), 26);
  assert.equal(columnIndex('BC'), 54);
});

test('an encrypted archive is refused with a message a person can act on', () => {
  const buf = buildZip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]);
  const endIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const central = buf.readUInt32LE(endIdx + 16);
  buf.writeUInt16LE(0x0801, central + 8);
  assert.throws(() => readZip(buf), (e: Error) => e instanceof ZipError && /password/i.test(e.message));
});

test('an archive part that escapes its directory is refused', () => {
  const buf = buildZip([{ name: '../../etc/passwd', data: 'no' }]);
  assert.throws(() => readZip(buf), (e: Error) => e instanceof ZipError && /unsafe/i.test(e.message));
});

/** An archive whose directory claims every part is ten bytes, whatever it really expands to. */
function understatedZip(parts: number, realBytes: number): Buffer {
  const buf = buildZip(Array.from({ length: parts }, (_, i) => ({ name: `xl/part${i}.xml`, data: Buffer.alloc(realBytes) })));
  const endIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(endIdx + 16);
  for (let i = 0; i < parts; i += 1) {
    buf.writeUInt32LE(10, p + 24);
    buf.writeUInt32LE(10, buf.readUInt32LE(p + 42) + 22);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return buf;
}

test('an archive that understates its sizes cannot expand past the limit', () => {
  const buf = understatedZip(4, 2 * 1024 * 1024);
  assert.ok(buf.length < 64 * 1024, 'the archive itself is small');
  assert.throws(() => readZip(buf, { maxTotalBytes: 5 * 1024 * 1024 }), (e: Error) => e instanceof ZipError && /size limit/i.test(e.message));
  assert.throws(() => readZip(buf, { maxEntryBytes: 1024 * 1024 }), (e: Error) => e instanceof ZipError && /size limit/i.test(e.message));
  assert.equal(readZip(buf, { maxTotalBytes: 9 * 1024 * 1024 }).size, 4, 'an honest budget still reads it');
});

test('a part that runs past the end of the file is refused as damaged', () => {
  const buf = buildZip([{ name: 'xl/workbook.xml', data: '<workbook>'.repeat(50) }]);
  const endIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  buf.writeUInt32LE(buf.length * 2, buf.readUInt32LE(endIdx + 16) + 20);
  assert.throws(() => readZip(buf), (e: Error) => e instanceof ZipError && /damaged/i.test(e.message));
});

test('a file that is not a workbook fails as a value, not a crash', () => {
  assert.throws(() => readWorkbook(Buffer.from('this is a plain text file, not a workbook')), (e: Error) => e instanceof ZipError || e instanceof WorkbookError);
  assert.throws(() => readWorkbook(buildZip([{ name: 'readme.txt', data: 'hello' }])), (e: Error) => e instanceof WorkbookError && /not an Excel workbook/i.test(e.message));
});

test('too many rows truncates rather than growing without bound', () => {
  const rows = Array.from({ length: 40 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>r${i}</t></is></c></row>`).join('');
  const wb = readWorkbook(xlsx({ sheets: [{ name: 'Long', xml: sheet(rows) }] }), { maxRows: 10 });
  assert.equal(wb.sheets[0].rows.length, 10);
  assert.equal(wb.sheets[0].truncated, true);
});

test('a value far below the table is left out and said so, and never read under another row\u2019s number', () => {
  const row = (n: number, value: string) => `<row r="${n}"><c r="A${n}" t="inlineStr"><is><t>${value}</t></is></c></row>`;
  const table = row(1, 'Document') + row(2, 'ULO-1') + row(3, 'ULO-2');
  const read = (last: string, maxRows?: number) => readWorkbook(xlsx({ sheets: [{ name: 'Open items', xml: sheet(table + last) }] }), { maxRows }).sheets[0];

  const far = read(row(60_000, 'ULO-3'));
  assert.equal(far.rows.length, 3, 'only the rows inside the limit');
  assert.deepEqual([far.truncated, far.valuesLeftOut], [true, true]);

  const formatted = read('<row r="60000" ht="15"><c r="A60000" s="1"/></row>');
  assert.equal(formatted.rows.length, 3);
  assert.deepEqual([formatted.truncated, formatted.valuesLeftOut], [false, false], 'formatting alone leaves nothing out');
  assert.equal(read('<row r="4"><c r="A4" s="1"/></row>', 3).truncated, false, 'nor does it right under the last row read');

  const last = read(row(10, 'ULO-3'), 10);
  assert.deepEqual([last.rows.length, last.rows[9], last.truncated], [10, ['ULO-3'], false], 'the last row inside the limit keeps its own number');
});

test('delimited text handles quotes, embedded separators and newlines', () => {
  const rows = readDelimited('Doc,Note\r\n"ULO-1","Says ""hold"", then, waits"\r\n"MIPR-2","line one\nline two"\r\n');
  assert.deepEqual(rows, [
    ['Doc', 'Note'],
    ['ULO-1', 'Says "hold", then, waits'],
    ['MIPR-2', 'line one\nline two'],
  ]);
});

test('a byte-order mark does not become part of the first heading', () => {
  const rows = readDelimited('\uFEFFDocument,Amount\nULO-1,5\n');
  assert.equal(rows[0][0], 'Document');
});

test('the delimiter is sniffed from the heading row', () => {
  assert.equal(sniffDelimiter('a\tb\tc\n1\t2\t3'), '\t');
  assert.equal(sniffDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(sniffDelimiter('a,b,c'), ',');
  assert.equal(sniffDelimiter('single'), ',');
});

test('reads a workbook written with prefixed elements and absolute part paths, as SharePoint and .NET exports are', () => {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const wb = readWorkbook(buildZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types/>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="utf-8"?><x:workbook xmlns:x="${ns}"><x:sheets><x:sheet name="Roster" sheetId="1" r:id="R1" xmlns:r="rel" /></x:sheets></x:workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '\uFEFF<?xml version="1.0"?><Relationships><Relationship Type="worksheet" Target="/xl/worksheets/sheet1.xml" Id="R1" /></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: `<?xml version="1.0"?><x:sst xmlns:x="${ns}"><x:si><x:t>Username</x:t></x:si><x:si><x:t>jane.doe</x:t></x:si></x:sst>` },
    { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><x:worksheet xmlns:x="${ns}"><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>Rank</x:t></x:is></x:c></x:row><x:row r="2"><x:c r="A2" t="s"><x:v>1</x:v></x:c><x:c r="B2" t="inlineStr"><x:is><x:t>Cpl</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>` },
  ]));
  assert.deepEqual(wb.sheets[0].rows, [['Username', 'Rank'], ['jane.doe', 'Cpl']]);
});
