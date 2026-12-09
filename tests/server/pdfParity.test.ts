import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { renderReportPdf } from '../../server/services/pdf.ts';
import { renderAnalysisPdf } from '../../server/services/analyticsPdf.ts';
import { renderReportDocumentPdf } from '../../server/lib/pdfReport.ts';
import { renderCounselingPdf } from '../../server/lib/pdfCounseling.ts';
import { LANDSCAPE_COLUMNS, REPORT_FORMAT, type ReportDocument } from '../../shared/reportCatalog.ts';
import type { CounselingDocument } from '../../shared/counseling.ts';

/**
 * Every PDF Vantage draws holds to a digest stored in tests/fixtures/pdf/digests.json, so a change to how a PDF is built
 * shows whether any page changed. Each input is frozen (tests/fixtures/pdf/*.json, or a literal here), dates included.
 *
 * The digest is of the file as text: each object in order with its stream inflated and its /Length taken out, then the
 * trailer, with no cross-reference table. Deflate output can differ between zlib builds; what it inflates to does not.
 * The values PDFKit takes from the clock are set to fixed ones: the creation date, which it writes in the Info dictionary
 * and again in the file's XMP metadata (a tagged file is past PDF 1.3 and carries it), and the trailer's file ID, which
 * is a hash of it.
 *
 * A page meant to change: VANTAGE_PDF_DIGESTS=write node --test tests/server/pdfParity.test.ts, then commit digests.json.
 */

type InputPdf = Parameters<typeof renderReportPdf>[0];
type AnalysisPdf = Parameters<typeof renderAnalysisPdf>[0];

const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/pdf/${name}.json`, import.meta.url), 'utf8')) as T;
const DIGESTS = new URL('../fixtures/pdf/digests.json', import.meta.url);
const writing = process.env.VANTAGE_PDF_DIGESTS === 'write';

/** PDFKit writes each Info value as an object of its own, which the Info dictionary names: the date is found there. */
const dateObject = (text: string) => {
  const ref = /\/CreationDate (\d+) 0 R\n/.exec(text);
  assert.ok(ref, 'the Info dictionary names its creation date');
  return new RegExp(`((?:^|\\n)${ref[1]} 0 obj\\n)\\((D:\\d{14}Z)\\)(?=\\n)`);
};
const creationDate = (pdf: Buffer) => dateObject(pdf.toString('latin1')).exec(pdf.toString('latin1'))?.[2];
/** The same moment in the file's XMP metadata, to the second. */
const XMP_DATE = /<xmp:CreateDate>(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)<\/xmp:CreateDate>/;
const metadataDate = (pdf: Buffer) => XMP_DATE.exec(pdf.toString('latin1'))?.[1];
/** The creation date set to 2000-01-01 and the trailer's file ID to zeros; the widths stay, so no offset moves. */
function fixClock(text: string): string {
  const date = dateObject(text);
  assert.match(text, date, 'the creation date is an object of its own');
  assert.match(text, XMP_DATE, 'the metadata names the creation date too');
  const fixed = text.replace(date, '$1(D:20000101000000Z)').replace(XMP_DATE, '<xmp:CreateDate>2000-01-01T00:00:00Z</xmp:CreateDate>');
  const trailer = fixed.lastIndexOf('\ntrailer\n');
  const id = /\/ID \[<[0-9a-f]{32}> <[0-9a-f]{32}>\]/;
  assert.ok(trailer !== -1 && id.test(fixed.slice(trailer)), 'the trailer has a file ID');
  return fixed.slice(0, trailer) + fixed.slice(trailer).replace(id, `/ID [<${'0'.repeat(32)}> <${'0'.repeat(32)}>]`);
}

interface PdfObject { head: string; dict: string; stream: Buffer | null }
/** The objects of a file PDFKit wrote, in order, each stream read by its stated length; and where the objects start and end. */
function objectsOf(pdf: Buffer): { objects: PdfObject[]; first: number; end: number } {
  const raw = pdf.toString('latin1');
  const first = /(?:^|\n)\d+ \d+ obj\n/.exec(raw);
  assert.ok(first, 'the file has objects');
  const objects: PdfObject[] = [];
  let at = first.index + (first[0].startsWith('\n') ? 1 : 0);
  const start = at;
  for (const obj = /\d+ \d+ obj\n/y; ; ) {
    obj.lastIndex = at;
    const m = obj.exec(raw);
    if (!m) break;
    const from = at + m[0].length;
    const endobj = raw.indexOf('\nendobj\n', from);
    const stream = raw.indexOf('\nstream\n', from);
    assert.ok(endobj !== -1, `${m[0].trim()} ends`);
    if (stream === -1 || stream > endobj) {
      objects.push({ head: m[0], dict: raw.slice(from, endobj), stream: null });
      at = endobj + '\nendobj\n'.length;
      continue;
    }
    // Read by its length, so a run of bytes inside a stream that looks like a keyword is never taken for one.
    const dict = raw.slice(from, stream);
    const length = Number(/\/Length (\d+)/.exec(dict)?.[1]);
    const data = stream + '\nstream\n'.length;
    assert.equal(raw.slice(data + length, data + length + '\nendstream\nendobj\n'.length), '\nendstream\nendobj\n', `${m[0].trim()}: its stream ends at its length`);
    objects.push({ head: m[0], dict, stream: pdf.subarray(data, data + length) });
    at = data + length + '\nendstream\nendobj\n'.length;
  }
  assert.ok(raw.startsWith('xref\n', at), 'every object is read, up to the cross-reference table');
  return { objects, first: start, end: at };
}
const inflated = (o: PdfObject) => (o.stream && /\/Filter \/FlateDecode\b/.test(o.dict) ? inflateSync(o.stream) : o.stream);

function canonical(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const { objects, end } = objectsOf(pdf);
  const trailer = /\ntrailer\n([\s\S]*?)\nstartxref\n/.exec(raw.slice(end));
  assert.ok(trailer, 'the file has a trailer');
  return fixClock([
    raw.slice(0, raw.indexOf('\n')),
    ...objects.map((o) => (o.stream ? `${o.head}${o.dict.replace(/\n\/Length \d+/, '')}\nstream\n${inflated(o)!.toString('latin1')}\nendstream` : `${o.head}${o.dict}`)),
    `trailer\n${trailer[1]}`,
  ].join('\n'));
}
/** The same file with every stream deflated again at another level, as another zlib build might: offsets left stale. */
function deflatedAgain(pdf: Buffer): Buffer {
  const { objects, first, end } = objectsOf(pdf);
  return Buffer.concat([pdf.subarray(0, first), ...objects.flatMap((o) => {
    if (!o.stream || !/\/Filter \/FlateDecode\b/.test(o.dict)) return [Buffer.from(`${o.head}${o.dict}`, 'latin1'), ...(o.stream ? [Buffer.from('\nstream\n'), o.stream, Buffer.from('\nendstream')] : []), Buffer.from('\nendobj\n')];
    const bytes = deflateSync(inflateSync(o.stream), { level: 1 });
    return [Buffer.from(`${o.head}${o.dict.replace(/\/Length \d+/, `/Length ${bytes.length}`)}\nstream\n`, 'latin1'), bytes, Buffer.from('\nendstream\nendobj\n')];
  }), pdf.subarray(end)]);
}
const sha256 = (text: string) => createHash('sha256').update(text, 'latin1').digest('hex');

const input = fixture<InputPdf>('input');
const analysis = fixture<AnalysisPdf>('analysis');
const counseling = fixture<CounselingDocument>('counseling');

const template = input.pkg.find((g) => g.bullets.length)!.bullets[0];
/** Forty bullets in every area, a rollup and a count left unsaid in one, entries held back in another. */
const longPackage: InputPdf['pkg'] = input.pkg.map((g, n) => ({
  ...g,
  count: (g.count || 1) + 40,
  bullets: Array.from({ length: 40 }, (_, i) => ({ ...template, key: `${g.area}:${i}`, text: `Bullet ${i + 1} for ${g.area}: reconciled 30 ULOs in DAI and cleared the backlog ahead of the close.` })),
  ...(n === 1 ? { rollup: 'Plus 12 more reconciliations worth $40,000 in all.', withheld: 12, unlisted: 3 } : {}),
  ...(n === 2 ? { held: [{ key: 'held:1', text: 'Completed annual cyber awareness training', reason: 'required annual training' }, { key: 'held:2', text: 'Processed 12 MIPRs', reason: 'logged twice' }] } : {}),
}));

const rows = Array.from({ length: 160 }, (_, i) => ({ date: '2026-10-01', title: `Entry ${i + 1} ${'with a long outcome that wraps '.repeat((i % 3) + 1)}`, value: i * 10 }));
const report: ReportDocument = {
  format: REPORT_FORMAT, type: 'activity', title: 'Activity', about: 'Cpl Ana Diaz', unit: 'G-8 Comptroller',
  period: { from: '2026-07-01', to: '2026-09-30', label: '01 JUL 26 to 30 SEP 26' }, generated: { at: '2026-10-01T13:00:00.000Z', on: '2026-10-01', by: 'Cpl Ana Diaz' },
  filters: [{ label: 'Period', value: '01 JUL 26 to 30 SEP 26' }, { label: 'Area', value: 'Every area' }, { label: 'Category', value: 'Fiscal & Financial' }],
  marking: 'CUI//PRVCY', currency: '$',
  summary: [{ label: 'Entries', value: 160, kind: 'number' }, { label: 'Dollars', value: 127200, kind: 'money' }, { label: 'Hours', value: 12.5, kind: 'hours' }, { label: 'With outcome', value: 64, kind: 'percent' }],
  sections: [{
    id: 'all', heading: 'Every activity', lede: 'Each completed entry in the period, newest first.',
    chart: { title: 'Entries by month', kind: 'number', bars: [{ label: 'Jul', value: 3 }, { label: 'Aug', value: 5 }, { label: 'Sep', value: 2 }], table: 'all', column: 'value', shape: 'columns' },
    tables: [{ id: 'all', title: 'Activities', columns: [{ key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'title', label: 'Activity', width: 40 }, { key: 'value', label: 'Dollars', kind: 'money', width: 10 }], rows, total: 160, empty: 'None.' }],
    notes: ['A planned entry counts once it is done.'],
  }],
  notes: ['Drawn from your own records.'], primary: 'all', privacy: 'AUTHORITY: The statement this deployment sets.\nPURPOSE: To show each Marine their own record.',
};

const wideColumns = Array.from({ length: LANDSCAPE_COLUMNS + 2 }, (_, i) => ({ key: `c${i}`, label: `Column ${i}`, width: 8 }));
const wide: ReportDocument = {
  ...report,
  sections: [{ id: 'w', heading: 'Wide', tables: [{ id: 'w', title: 'Wide table', columns: wideColumns, rows: Array.from({ length: 80 }, (_, r) => Object.fromEntries(wideColumns.map((c, i) => [c.key, `r${r} c${i} ${'x'.repeat(i)}`]))), total: 90, empty: 'None.' }] }],
};

const barsOnly: ReportDocument = { ...report, filters: [], privacy: undefined, sections: [{ ...report.sections[0], chart: { ...report.sections[0].chart!, shape: 'bars' } }] };

/** No unit or period; a section of figures; an empty table; columns with no width; cells too long and too tall to print whole. */
const oddCells: ReportDocument = {
  ...report, unit: null, period: null, summary: [],
  sections: [{
    id: 'f', heading: 'Figures and odd cells', lede: 'Every figure, then what a table does with cells it cannot print whole.',
    figures: [{ label: 'Entries', value: 4, kind: 'number' }, { label: 'Dollars', value: 5241118.38, kind: 'money' }, { label: 'Hours', value: 4, kind: 'hours' }, { label: 'Share', value: 75, kind: 'percent' }],
    chart: { title: 'Dollars by area', kind: 'money', bars: [{ label: 'MOS / Mission Accomplishment', value: 5241118.38 }, { label: 'Leadership', value: 0 }, { label: 'Individual Character', value: 1200 }], table: 'cut', column: 'value', shape: 'bars' },
    tables: [
      { id: 'empty', title: 'Nothing here', note: 'A note under the title.', columns: [{ key: 'a', label: 'A' }], rows: [], total: 0, empty: 'No rows in this period.' },
      { id: 'cut', title: 'Long cells', columns: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'text', label: 'Text' }, { key: 'value', label: 'Value', kind: 'money' }, { key: 'flag', label: 'Flag', kind: 'flag' }], rows: [
        { date: '2026-08-01', text: 'word '.repeat(200), value: 5241118.38, flag: 1 },
        { date: '2026-08-02', text: Array(120).fill('a line').join('\n'), value: 0, flag: 0 },
        { date: null, text: 'Cpl Zoë Nguyễn ≠ ✓', value: null, flag: null },
      ], total: 3, empty: 'None.' },
    ],
  }],
};

const long = (n: number) => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of the counseling, every one of them kept.`).join(' ');
const longCounseling: CounselingDocument = {
  ...counseling,
  worksheet: { ...counseling.worksheet, sections: counseling.worksheet.sections.map((s, i) => (i === 1 ? { ...s, parts: [{ label: null, text: long(400) }] } : s)) },
};
const draftCounseling: CounselingDocument = { ...counseling, stage: 'draft', finalized: { at: null, by: null } };

const CASES: Array<[string, () => Promise<Buffer>]> = [
  ['input', () => renderReportPdf(input)],
  ['input, many pages', () => renderReportPdf({ ...input, pkg: longPackage })],
  ['input, FITREP with the worksheet', () => renderReportPdf({ ...input, track: 'fitrep', worksheet: { pme: ['Corporals Course', 'MCI 0036'], other: ['Certificate of Commendation'] }, pkg: longPackage })],
  ['analysis', () => renderAnalysisPdf(analysis)],
  ['analysis, no narrative, a subject outside WinAnsi', () => renderAnalysisPdf({ report: { ...analysis.report, subject: 'Cpl Zoë Nguyễn\t≠ ✓' } })],
  ['report center', () => renderReportDocumentPdf(report)],
  ['report center, landscape', () => renderReportDocumentPdf(wide)],
  ['report center, a bars chart without filters or privacy', () => renderReportDocumentPdf(barsOnly)],
  ['report center, figures, an empty table and cells cut short', () => renderReportDocumentPdf(oddCells)],
  ['counseling', () => renderCounselingPdf(counseling)],
  ['counseling, long and continued', () => renderCounselingPdf(longCounseling)],
  ['counseling, a draft', () => renderCounselingPdf(draftCounseling)],
];

const stored: Record<string, string> = writing ? {} : JSON.parse(readFileSync(DIGESTS, 'utf8'));
const drawn = new Map<string, string>();

for (const [name, render] of CASES) {
  test(`${name}: the PDF draws to the digest stored for it`, async () => {
    const text = canonical(await render());
    const digest = sha256(text);
    drawn.set(name, digest);
    if (writing || digest === stored[name]) return;
    const file = join(tmpdir(), `vantage-pdf-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.txt`);
    writeFileSync(file, text, 'latin1');
    assert.fail(`${name}: drew ${digest}, stored ${stored[name] ?? 'nothing'}. The new drawing, as text, is at ${file}`);
  });
}

test('the stored digests are for these cases and no others', () => {
  if (writing) return;
  assert.deepEqual(Object.keys(stored), CASES.map(([name]) => name));
});

test('a digest reads through the compression: the same file deflated another way has the same one', async () => {
  for (const pdf of [await renderReportDocumentPdf(report), await renderCounselingPdf(counseling)]) {
    const again = deflatedAgain(pdf);
    assert.notEqual(again.length, pdf.length, 'the bytes differ');
    assert.equal(sha256(canonical(again)), sha256(canonical(pdf)));
  }
});

after(() => {
  if (!writing) return;
  writeFileSync(DIGESTS, `${JSON.stringify(Object.fromEntries(CASES.map(([name]) => [name, drawn.get(name)])), null, 2)}\n`);
});

test('two drawings of one input differ only in the creation date and the file ID; a counseling worksheet not even there', async () => {
  const first = Date.parse('2026-01-15T03:00:00.000Z');
  const second = Date.parse('2031-07-15T21:30:45.123Z');
  const once = (pdf: Buffer) => Buffer.from(fixClock(pdf.toString('latin1')), 'latin1');
  mock.timers.enable({ apis: ['Date'], now: first });
  try {
    for (const [name, render] of CASES.filter(([n]) => !n.includes(','))) {
      mock.timers.setTime(first);
      const one = await render();
      mock.timers.setTime(second);
      const two = await render();
      if (name === 'counseling') {
        assert.ok(one.equals(two), 'counseling: its creation date is its finalization, so the clock changes nothing');
        assert.equal(creationDate(one), 'D:20261101150000Z');
        continue;
      }
      assert.equal(creationDate(one), 'D:20260115030000Z', name);
      assert.equal(creationDate(two), 'D:20310715213045Z', name);
      assert.deepEqual([metadataDate(one), metadataDate(two)], ['2026-01-15T03:00:00Z', '2031-07-15T21:30:45Z'], `${name}: the metadata's date is the same moment`);
      assert.notEqual(one.toString('latin1').match(/\/ID \[<([0-9a-f]{32})>/)?.[1], two.toString('latin1').match(/\/ID \[<([0-9a-f]{32})>/)?.[1], `${name}: the file ID follows the clock`);
      assert.equal(one.length, two.length, name);
      assert.ok(once(one).equals(once(two)), `${name}: every other byte is the same`);
    }
  } finally {
    mock.timers.reset();
  }
});
