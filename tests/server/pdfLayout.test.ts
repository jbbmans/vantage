import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { pdfLayout, pdfStructure, type PdfPage, type PdfPart, type PdfRun } from './helpers.ts';
import { renderReportDocumentPdf } from '../../server/lib/pdfReport.ts';
import { renderAnalysisPdf } from '../../server/services/analyticsPdf.ts';
import { renderReportPdf } from '../../server/services/pdf.ts';
import { renderCounselingPdf } from '../../server/lib/pdfCounseling.ts';
import type { CounselingDocument } from '../../shared/counseling.ts';
import { pdfText } from '../../server/lib/winAnsi.ts';
import { takeawaysOf } from '../../shared/analysisStory.ts';
import { TAGGED_TABLE_ROWS } from '../../server/lib/pdfDocument.ts';
import { LANDSCAPE_COLUMNS, REPORT_FORMAT, type ReportDocument } from '../../shared/reportCatalog.ts';

/**
 * Where a PDF's text lands (ADR-0020). pdfParity.test.ts holds every PDF to a digest, which says that a page changed and
 * not whether it reads right; these read the page itself through pdfLayout: what was printed, where, and inside what.
 * Each input is a literal here or one of the frozen fixtures the digests use.
 */

type AnalysisPdf = Parameters<typeof renderAnalysisPdf>[0];
type InputPdf = Parameters<typeof renderReportPdf>[0];
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/pdf/${name}.json`, import.meta.url), 'utf8')) as T;

/** The width a run takes, measured as PDFKit measures it. The report builders use Helvetica (F1) and its bold (F2). */
const ruler = new PDFDocument();
const FONTS: Record<string, string> = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Helvetica-Oblique' };
const widthOf = (r: PdfRun) => ruler.font(FONTS[r.font] ?? 'Helvetica').fontSize(r.size).widthOfString(r.text.trimEnd());
const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Runs that start at one x, top to bottom: a column of wrapped lines. */
const columnAt = (runs: PdfRun[], x: number) => runs.filter((r) => Math.abs(r.x - x) < 0.6).sort((a, b) => a.top - b.top);
const allRuns = (pages: PdfPage[]) => pages.flatMap((p) => p.runs);

const report: ReportDocument = {
  format: REPORT_FORMAT, type: 'activity', title: 'Activity', about: 'Cpl Ana Diaz', unit: 'G-8 Comptroller',
  period: { from: '2026-07-01', to: '2026-09-30', label: '01 JUL 26 to 30 SEP 26' }, generated: { at: '2026-10-01T13:00:00.000Z', on: '2026-10-01', by: 'Cpl Ana Diaz' },
  filters: [], marking: 'CUI//PRVCY', currency: '$', summary: [], sections: [], notes: [], primary: 'all',
};

test('a long filter value wraps in its own column of the scope: every line printed, and nothing printed over', async () => {
  // register: report-filters-overflow. A row of the box was one line tall whatever it held, so a value that wrapped ran
  // under the next filter and out through the bottom of the box. In the scope (ADR-0070) a row is as tall as its
  // tallest pair, and each pair keeps to its half of the page.
  const filters = [
    { label: 'Units', value: 'G-8 Comptroller, Fiscal Section, Budget Section, Accounting Section, Resource Evaluation and Analysis, Travel, Disbursing' },
    { label: 'Area', value: 'Every area' },
    { label: 'Category', value: 'Fiscal & Financial' },
    { label: 'Recorded by anyone in the section or attached to it', value: 'Yes' },
    { label: 'Tags', value: 'ulo, umt, tri-annual review, year-end close, dormant account review, obligation validation, unmatched disbursements' },
  ];
  const page = pdfLayout(await renderReportDocumentPdf({ ...report, filters }))[0];
  const heading = page.runs.find((r) => r.text === 'SCOPE')!;
  assert.ok(heading, 'the scope has its heading');
  // Its labels are set at 7.8 points and its values at 8.2.
  const printed = page.runs.filter((r) => (r.size === 7.8 || r.size === 8.2) && r.top > heading.top && r.top < 700);
  assert.ok(printed.length >= 10, `the filters were printed (${printed.length} lines)`);

  // Every line ends inside the text, and the left pair never runs into the right pair.
  const left = 54; const width = page.width - 108; const middle = left + (width - 18) / 2;
  for (const r of printed) assert.ok(r.x + widthOf(r) <= left + width + 0.5, `"${r.text}" ends inside the text`);
  for (const r of printed.filter((p) => p.x < middle)) assert.ok(r.x + widthOf(r) <= middle, `"${r.text}" stays in the left half`);

  // Every value is printed whole, in order, in its own column.
  const xs = [...new Set(printed.map((r) => Math.round(r.x * 10) / 10))].sort((a, b) => a - b);
  assert.equal(xs.length, 4, `a label and a value column on each side (${xs.join(', ')})`);
  const text = (x: number) => squeeze(columnAt(printed, x).map((r) => r.text).join(' '));
  assert.equal(text(xs[0]), 'Units Category Tags');
  assert.equal(text(xs[1]), squeeze([filters[0].value, filters[2].value, filters[4].value].join(' ')));
  assert.equal(text(xs[2]), squeeze(['Area', 'Recorded by anyone in the section or attached to it'].join(' ')));
  assert.equal(text(xs[3]), 'Every area Yes');

  // No line is printed over another: lines of one column are a line apart, and a row starts under the whole row above.
  for (const x of xs) {
    const col = columnAt(printed, x);
    for (let i = 1; i < col.length; i += 1) assert.ok(col[i].top - col[i - 1].top >= 9, `"${col[i].text}" is a line under "${col[i - 1].text}"`);
  }
  const startOf = (label: string) => printed.find((r) => r.text.startsWith(label))!.top;
  const lastLineOfRow1 = Math.max(...printed.filter((r) => r.top < startOf('Category') - 1).map((r) => r.top));
  assert.ok(startOf('Category') - lastLineOfRow1 >= 9, 'the second row starts under the last line of the first');
  assert.equal(startOf('Category'), startOf('Recorded by anyone'), 'and its two filters start level');

  // Filters that fit on a line each are a row of one line apiece, the rows evenly spaced.
  const short = pdfLayout(await renderReportDocumentPdf({ ...report, filters: [{ label: 'Period', value: '01 JUL 26 to 30 SEP 26' }, { label: 'Area', value: 'Every area' }, { label: 'Category', value: 'Fiscal & Financial' }] }))[0];
  const labels = short.runs.filter((r) => r.size === 7.8 && r.top > short.runs.find((x) => x.text === 'SCOPE')!.top && r.top < 700);
  const tops = [...new Set(labels.map((r) => Math.round(r.top * 10) / 10))];
  assert.equal(tops.length, 2, 'two rows');
  assert.ok(tops[1] - tops[0] >= 14 && tops[1] - tops[0] <= 22, `a line and its padding apart (${tops.join(', ')})`);
});

test('a wide table never breaks a date, a number or a header word across lines', async () => {
  // register: landscape-mid-token-breaks. Columns shared the width by weight alone, so in a wide table a date or a
  // header word was broken wherever its column ran out.
  const columns: ReportDocument['sections'][number]['tables'][number]['columns'] = [
    { key: 'opened', label: 'Opened', kind: 'date', width: 6 }, { key: 'doc', label: 'Document', width: 8 }, { key: 'desc', label: 'Description', width: 30 },
    { key: 'obligated', label: 'Obligated', kind: 'money', width: 6 }, { key: 'liquidated', label: 'Liquidated', kind: 'money', width: 6 }, { key: 'open', label: 'Unliquidated', kind: 'money', width: 6 },
    { key: 'status', label: 'Status', width: 6 }, { key: 'owner', label: 'Responsible', width: 6 }, { key: 'updated', label: 'Updated', kind: 'date', width: 6 },
    { key: 'age', label: 'Age', kind: 'number', width: 4 }, { key: 'dormant', label: 'Dormant', kind: 'flag', width: 4 }, { key: 'reviewed', label: 'Reviewed', kind: 'date', width: 6 },
  ];
  assert.ok(columns.length > LANDSCAPE_COLUMNS, 'wide enough to print landscape, at the smaller size');
  const rows = Array.from({ length: 30 }, (_, i) => ({
    opened: `2026-0${(i % 9) + 1}-1${i % 9}`, doc: `M9545026RC${String(10000 + i)}`, desc: `Parts on back order from the vendor, line ${i + 1}; the receiving report is not yet in and the requisition stays open until it is`,
    obligated: 1234567.89 + i, liquidated: 234567.5 + i, open: 1000000.39, status: i % 2 ? 'Open' : 'In review', owner: 'Cpl Diaz', updated: '2026-10-01', age: 90 + i, dormant: i % 2, reviewed: '2026-09-30',
  }));
  const pages = pdfLayout(await renderReportDocumentPdf({ ...report, sections: [{ id: 'w', heading: 'Wide', tables: [{ id: 'w', title: 'Open obligations', columns, rows, total: rows.length, empty: 'None.' }] }] }));
  assert.equal(pages[0].width, 792, 'landscape');
  const runs = allRuns(pages);
  const whole = (s: string) => runs.filter((r) => r.text.trim() === s).length;

  // Every header is printed as whole words: no run is part of one. A wide table's header is bold at 6.6 points.
  const headerRuns = runs.filter((r) => r.font === 'F2' && r.size === 6.6);
  const headerWords = headerRuns.flatMap((r) => r.text.trim().split(/\s+/));
  for (const c of columns) for (const word of c.label.split(' ')) assert.ok(headerWords.includes(word), `the header word ${word} is printed whole (${[...new Set(headerWords)].join(' ')})`);
  assert.ok(headerWords.every((w) => columns.some((c) => c.label.split(' ').includes(w))), `no header run is a piece of a word: ${[...new Set(headerWords)].join(' ')}`);

  // Every date, amount and number is one run.
  assert.equal(whole('2026-10-01'), rows.length, 'each Updated date is whole');
  assert.equal(whole('2026-09-30'), rows.length, 'each Reviewed date is whole');
  assert.equal(whole('$1,000,000.39'), rows.length, 'each amount is whole');
  assert.equal(runs.filter((r) => /^\$1,234,5\d\d\.89$/.test(r.text.trim())).length, rows.length);
  assert.equal(runs.filter((r) => /^M9545026RC\d{5}$/.test(r.text.trim())).length, rows.length, 'a document number is not broken');
  assert.ok(!runs.some((r) => /^\d{4}-\d{2}-?$|^-\d{2}(-\d{2})?$|^\$[\d,]+\.?$|^,\d{3}/.test(r.text.trim())), 'no run is a piece of a date or an amount');
  // The long text still wraps, at its spaces, in the room that is left.
  const descX = runs.find((r) => r.text.startsWith('Parts on back order'))!.x;
  assert.ok(columnAt(pages[0].runs, descX).length > rows.length / pages.length, 'the description wraps to several lines');

  // A table that already had room is laid out as it was: by its weights.
  const narrow = pdfLayout(await renderReportDocumentPdf({ ...report, sections: [{ id: 'n', heading: 'Narrow', tables: [{ id: 'n', title: 'Three columns', columns: [{ key: 'a', label: 'Date', kind: 'date', width: 10 }, { key: 'b', label: 'Activity', width: 40 }, { key: 'c', label: 'Dollars', kind: 'money', width: 10 }], rows: [{ a: '2026-10-01', b: 'Reconciled the ledger', c: 12 }], total: 1, empty: 'None.' }] }] }))[0];
  const at = (s: string) => narrow.runs.find((r) => r.text.trim() === s)!.x;
  const tableWidth = narrow.width - 108;
  assert.ok(Math.abs(at('Reconciled the ledger') - at('2026-10-01') - tableWidth * (10 / 60)) < 0.05, 'the second column starts a sixth of the way across');
});

test('the analysis PDF prints an entry’s title and text whole, wrapped in its cell', async () => {
  // register: analysis-pdf-truncates-text. Every cell was one line, cut with an ellipsis where it did not fit.
  const analysis = fixture<AnalysisPdf>('analysis');
  const title = 'Reconciled 140 unliquidated obligations across three lines of accounting ahead of the fiscal year close, and cleared the oldest unmatched transaction in the section';
  const appendix = analysis.report.appendix.map((e, i) => (i === 0 ? { ...e, title } : e));
  const pages = pdfLayout(await renderAnalysisPdf({ report: { ...analysis.report, appendix } }));
  const runs = allRuns(pages);
  const first = runs.find((r) => r.text.startsWith('Reconciled 140 unliquidated'))!;
  assert.ok(first, 'the entry is printed');
  const page = pages.find((p) => p.runs.includes(first))!;
  const cell = columnAt(page.runs, first.x).filter((r) => r.top >= first.top);
  // Its lines, until the next row starts: the lines of one cell are closer together than two rows are.
  const lines = [cell[0]];
  for (let i = 1; i < cell.length && cell[i].top - cell[i - 1].top < cell[0].size + 4; i += 1) lines.push(cell[i]);
  assert.ok(lines.length >= 3, `it wraps to several lines (${lines.length})`);
  assert.equal(squeeze(lines.map((r) => r.text).join(' ')), title, 'and every word of it is there');
  assert.ok(!runs.some((r) => r.text.includes('…')), 'nothing in the report is cut with an ellipsis');
  // The row under it starts below its last line, and the other cells of its row start level with its first.
  const next = page.runs.filter((r) => Math.abs(r.x - first.x) < 0.6 && r.top > lines.at(-1)!.top)[0];
  if (next) assert.ok(next.top - lines.at(-1)!.top >= first.size, 'the next row is under the whole cell');
  assert.ok(page.runs.some((r) => r !== first && Math.abs(r.top - first.top) < 0.05 && r.x !== first.x), 'the row’s other cells start on its first line');
});

test('text pasted from a slide, a web page or a list prints as it reads, with no question mark where nothing is missing', () => {
  // A mark that sets the direction of a pasted number takes no room, and neither does a hyphen that shows only where a
  // line ends: the fonts drew that one as a hyphen in the middle of the word.
  assert.equal(pdfText('Ref \u200e3451-26\u200e and \u202a12,500\u202c, recon\u00adciled'), 'Ref 3451-26 and 12,500, reconciled');
  // A line break as a slide writes it is a space.
  assert.equal(pdfText('Line one\u2028Line two\u2029Line three'), 'Line one Line two Line three');
  // A list's bullet is a bullet, whichever one the other program drew.
  assert.equal(pdfText('\uf0b7 Prepared 12 UMTs\n\u25cf Trained 3\n\u25aa Briefed 2\n\u2023 Filed 1'), '\u2022 Prepared 12 UMTs\n\u2022 Trained 3\n\u2022 Briefed 2\n\u2022 Filed 1');
  // A character written another way reads as its plain one: wide digits, a fraction, a numero sign, a raised letter.
  assert.equal(pdfText('\uff13\uff14\uff15\uff11, \u2153 of lines, \u2116 7, 5\u20447, 1\u02e2\u1d57 Sgt, H\u2082O'), '3451, 1/3 of lines, No 7, 5/7, 1st Sgt, H2O');
  // A figure never joins the one beside it: a fraction after a whole number is set off, and a raised figure is marked.
  assert.equal(pdfText('1\u2153 hours, 10\u2074 rounds, x\u00b2'), '1 1/3 hours, 10^4 rounds, x\u00b2');
  // Raised figures after a figure are marked as a whole where the fonts cannot draw all of them raised, and a raised
  // minus stays the sign of what is raised after it: "10\u00b9\u2074" printed "10\u00b94", and "10\u207b\u2074" printed "10-4".
  assert.equal(pdfText('10\u00b9\u2074, 10\u00b2\u2074, 10\u207b\u2074, 10\u207b\u00b9, m s\u207b\u00b9'), '10^14, 10^24, 10^-4, 10^-1, m s^-1');
  // What the fonts draw raised stays as it is.
  assert.equal(pdfText('10\u00b2, 6.02x10\u00b2\u00b3, Ca\u00b2\u207a'), '10\u00b2, 6.02x10\u00b2\u00b3, Ca\u00b2+');
  // After a letter a raised figure is written on the line as before, the whole of it: "x\u00b9\u2074" printed "x\u00b94".
  assert.equal(pdfText('x\u2074, x\u00b9\u2074, m\u00b2'), 'x4, x14, m\u00b2');
  // A figure written below the line after a figure is set off from it: "1010\u2082" printed "10102".
  assert.equal(pdfText('1010\u2082, H\u2082O'), '1010_2, H2O');
  // What has no plain form still prints as '?', one for each character.
  assert.equal(pdfText('\u2713 done, \u0394 $500'), '? done, ? $500');
  // A sign struck through says the opposite of the sign, so it never prints as the sign: "\u226e" printed "<" and
  // "\u2270" printed "<=". Only one the table knows has a plain form ("\u2260" is "!="), typed as one character or two.
  assert.equal(pdfText('a \u226e b \u226f c \u2270 d \u2271 e, 3 \u219a 22 \u219b 4'), 'a ? b ? c ? d ? e, 3 ? 22 ? 4');
  assert.equal(pdfText('a <\u0338 b, c \u2264\u0338 d, e =\u0338 f \u2260 g, h +\u0338 i'), 'a ? b, c ? d, e != f != g, h ? i');
  // A letter or a figure struck through is still that letter or figure: a zero is often written with a slash.
  assert.equal(pdfText('a\u0338 o\u0338, 10\u03380 rounds'), 'a o, 100 rounds');
});

test('a name with letters outside WinAnsi prints with their base letters, never as question marks', async () => {
  // register: non-latin1-names-question-marks. The standard PDF fonts hold Latin-1 and a little more. A letter outside
  // it printed as '?', so "Kovač" read "Kova?".
  assert.equal(pdfText('Kovač Ćosić Łukasz Dvořák Nguyễn Şahin Őri Ţepeş Ħal İnan Đorđe'), 'Kovac Cosic Lukasz Dvorák Nguyen Sahin Ori Tepes Hal Inan Dorde', 'a letter the fonts hold, such as á, stays as it is');
  // What the fonts do hold is left as it is, accents included.
  assert.equal(pdfText('Zoë Ångström Müller Peña Šimek Žák Œuvre façade “quoted” – \u2014 … € £'), 'Zoë Ångström Müller Peña Šimek Žák Œuvre façade “quoted” – \u2014 … € £');
  // Punctuation and signs that have a plain form take it; a tab is a space; a line break stays.
  assert.equal(pdfText('OʼBrien‐Smith a b ≤ 5 ≥ 3 ≠ 4 → x\tline\none'), 'O\'Brien-Smith a b <= 5 >= 3 != 4 -> x line\none');
  // Another script has no base letter in this set: it still prints as '?', one for each character.
  assert.equal(pdfText('Иван 李'), '???? ?');

  const analysis = fixture<AnalysisPdf>('analysis');
  const runs = allRuns(pdfLayout(await renderAnalysisPdf({ report: { ...analysis.report, subject: 'Cpl Kovač, Łukasz' } })));
  assert.ok(runs.some((r) => r.text.includes('Cpl Kovac, Lukasz')), 'the subject is printed by its base letters');
  assert.ok(!runs.some((r) => /Kova\?|\?ukasz/.test(r.text)));
  const named = allRuns(pdfLayout(await renderReportDocumentPdf({ ...report, about: 'Cpl Nguyễn, Dvořák', generated: { ...report.generated, by: 'Cpl Nguyễn, Dvořák' } })));
  assert.ok(named.some((r) => r.text === 'Cpl Nguyen, Dvorák'));
  assert.ok(!named.some((r) => r.text.includes('?')), 'and a report prints no question mark for a name');
});

test('the JEPES and FITREP input carries its handling line and its page number on every page', async () => {
  // register: input-pdf-no-marking. Every other PDF Vantage draws is marked at the top and foot of each page and says
  // which page of how many it is. The input had neither.
  const input = fixture<InputPdf>('input');
  const template = input.pkg.find((g) => g.bullets.length)!.bullets[0];
  const pkg = input.pkg.map((g) => ({ ...g, count: 40, bullets: Array.from({ length: 40 }, (_, i) => ({ ...template, key: `${g.area}:${i}`, text: `Bullet ${i + 1} for ${g.area}: reconciled 30 ULOs in DAI and cleared the backlog ahead of the close.` })) }));
  const pages = pdfLayout(await renderReportPdf({ ...input, pkg, classification: 'CUI//PRVCY' }));
  assert.ok(pages.length >= 3, `an input of several pages (${pages.length})`);
  pages.forEach((page, i) => {
    const marks = page.runs.filter((r) => r.text === 'CUI//PRVCY');
    assert.equal(marks.length, 2, `page ${i + 1} is marked at its top and its foot`);
    assert.ok(Math.min(...marks.map((m) => m.top)) < 54 && Math.max(...marks.map((m) => m.top)) > page.height - 54, `page ${i + 1}: in the margins, clear of the text`);
    assert.ok(page.runs.some((r) => r.text === `Page ${i + 1} of ${pages.length}`), `page ${i + 1} says which page it is`);
    // The marking is centered on the page.
    for (const m of marks) assert.ok(Math.abs(m.x + widthOf(m) / 2 - page.width / 2) < 1, 'centered');
    // Nothing of the body is printed over the furniture.
    const body = page.runs.filter((r) => !marks.includes(r) && !/^Page \d+ of \d+$/.test(r.text) && r.size > 7.5);
    assert.ok(body.every((r) => r.top > 40 && r.top < page.height - 54 + 12), `page ${i + 1}: the text keeps to its margins`);
  });
  // With no handling line set, it is marked a working paper, as the analysis is.
  const plain = pdfLayout(await renderReportPdf(input));
  assert.equal(plain[0].runs.filter((r) => r.text === 'Working paper').length, 2);
  assert.ok(plain[0].runs.some((r) => r.text === `Page 1 of ${plain.length}`));
});

test('a counseling worksheet keeps every administrative value inside its box, whole', async () => {
  // register: counseling-admin-clipping. A value longer than its box wrapped at the form's size and ran on down the
  // page: a counselor's billet of three lines went through the bottom of its box and under the next section's bar.
  const counseling = fixture<CounselingDocument>('counseling');
  const billet = 'ASSISTANT COMPTROLLER AND FISCAL CHIEF, G-8 COMPTROLLER DIVISION';
  const title = 'FISCAL CLERK: RECONCILES UNLIQUIDATED OBLIGATIONS AND UNMATCHED TRANSACTIONS IN DAI, CERTIFIES FUNDS FOR THE SECTION, AND TRAINS TWO JUNIOR ANALYSTS ON THE DAILY TRANSACTION REPORT';
  const rows = counseling.worksheet.admin.rows.map((row) => row.map((b) => (b.key === 'senior_billet' ? { ...b, value: billet, fill: undefined } : b.key === 'occasion' ? { ...b, value: 'EVENT RELATED: RETURN FROM A SIX MONTH DEPLOYMENT WITH THE COMMAND ELEMENT' } : b)));
  const doc: CounselingDocument = { ...counseling, worksheet: { ...counseling.worksheet, admin: { ...counseling.worksheet.admin, rows }, billet: { ...counseling.worksheet.billet, box: { ...counseling.worksheet.billet.box, value: title } } } };
  const page = pdfLayout(await renderCounselingPdf(doc))[0];
  // The worksheet types its values in Courier, the second font it uses (F2); its labels are Helvetica and its bars bold.
  const courier = page.runs.filter((r) => r.font === 'F2');
  // The black bars of the form, top to bottom: A, B, C and so on.
  const bars = page.rects.filter((r) => r.w > 500 && r.h > 8 && r.h < 16).sort((a, b) => a.top - b.top);
  assert.ok(bars.length >= 6, `the form's section bars (${bars.length})`);
  const [barA, barB, barC] = bars;

  // The counselor's billet: every word, on lines of its own box, above the bar of section B.
  const words = (prefix: string) => { const first = courier.find((r) => r.text.startsWith(prefix))!; assert.ok(first, `${prefix} is printed`); return columnAt(courier, first.x).filter((r) => r.top >= first.top - 0.01 && r.size === first.size); };
  const billetLines = words('ASSISTANT COMPTROLLER').filter((r) => r.top < barB.top);
  assert.equal(squeeze(billetLines.map((r) => r.text).join(' ')), billet, 'the whole billet is printed in its box');
  assert.ok(billetLines.length >= 2, 'on more than one line');
  assert.ok(billetLines.every((r) => r.top > barA.top + barA.h && r.top <= barB.top - 1.5), `every line of it is above the next bar (${billetLines.map((r) => r.top.toFixed(1)).join(', ')} against ${barB.top.toFixed(1)})`);
  assert.ok(billetLines[0].size < 10 && billetLines[0].size >= 7, `set smaller to fit, and still legible (${billetLines[0].size})`);
  // No line runs past the right edge of the form.
  const right = 612 - 36;
  for (const r of courier.filter((x) => x.top < barC.top)) assert.ok(r.x + r.text.trimEnd().length * r.size * 0.6 <= right + 0.5, `"${r.text}" ends inside the form`);
  // The occasion, in a shorter box, the same way.
  const occasion = words('EVENT RELATED').filter((r) => r.top < barB.top);
  assert.equal(squeeze(occasion.map((r) => r.text).join(' ')), 'EVENT RELATED: RETURN FROM A SIX MONTH DEPLOYMENT WITH THE COMMAND ELEMENT');

  // The billet title with its description: its box grows to hold it, and section C starts under all of it.
  const titleLines = words('FISCAL CLERK: RECONCILES').filter((r) => r.top > barB.top && r.top < barC.top);
  assert.equal(squeeze(titleLines.map((r) => r.text).join(' ')), title, 'the whole title is printed between its bar and the next');
  assert.ok(titleLines.length >= 2 && titleLines.every((r) => r.size === 10), 'at the form’s size, on as many lines as it needs');
  assert.ok(barC.top - Math.max(...titleLines.map((r) => r.top)) >= 2, 'and the next bar is under its last line');

  // A worksheet whose values fit is typed as the form has it: one line each, at 10 point.
  const usual = pdfLayout(await renderCounselingPdf(counseling))[0];
  const typed = usual.runs.filter((r) => ['DIAZ', 'ANA', 'QUARTERLY', 'LOPEZ', 'FISCAL CLERK'].includes(r.text));
  assert.equal(typed.length, 5);
  assert.ok(typed.every((r) => r.size === 10));
});

test('every PDF is tagged: a screen reader is given its headings, tables and reading order, and passes over the page furniture', async () => {
  // register: pdfs-untagged. No PDF had a structure: a screen reader was given the page as loose runs of text in the
  // order they were drawn, with the handling line and the page number read out among them, and a table as one run a cell.
  const columns = [{ key: 'date', label: 'Date', kind: 'date' as const }, { key: 'title', label: 'Entry' }, { key: 'amount', label: 'Amount', kind: 'money' as const }];
  const rows = Array.from({ length: 120 }, (_, i) => ({ date: `2026-07-${String((i % 28) + 1).padStart(2, '0')}`, title: `Reconciled batch ${i + 1} of ULOs in DAI`, amount: 1000 + i }));
  const centre: ReportDocument = {
    ...report, filters: [{ label: 'Area', value: 'Every area' }], summary: [{ label: 'Entries', value: 120, kind: 'number' }],
    sections: [{ id: 's', heading: 'What was logged', lede: 'Every entry of the period.', tables: [{ id: 't', title: 'Entries', columns, rows, total: rows.length, empty: 'Nothing.' }], chart: { title: 'Entries by month', kind: 'number', bars: [{ label: 'July', value: 80 }, { label: 'August', value: 40 }], table: 't', column: 'amount' } }],
    notes: ['Planned entries are left out.'],
  };
  const analysis = fixture<AnalysisPdf>('analysis');
  const input = fixture<InputPdf>('input');
  const counseling = fixture<CounselingDocument>('counseling');
  const files = {
    report: await renderReportDocumentPdf(centre),
    analysis: await renderAnalysisPdf({ ...analysis, classification: 'CUI//PRVCY' }),
    input: await renderReportPdf({ ...input, classification: 'CUI//PRVCY' }),
    counseling: await renderCounselingPdf(counseling),
  };

  const of = (s: { parts: PdfPart[] }, type: string) => s.parts.filter((p) => p.type === type);
  for (const [name, file] of Object.entries(files)) {
    const s = pdfStructure(file);
    assert.equal(s.marked, true, `${name}: the file says it is tagged`);
    assert.equal(s.lang, 'en-US', `${name}: and what language it is in`);
    assert.equal(s.displayTitle, true, `${name}: a reader shows its title, not its file name`);
    assert.equal(s.root?.type, 'Document', `${name}: its structure is one document`);
    const pages = pdfLayout(file);
    // Everything on the page is either part of the structure or marked as something to pass over.
    assert.deepEqual(allRuns(pages).filter((r) => r.tag === null).map((r) => r.text), [], `${name}: no text is outside the structure`);
    assert.equal(pages.reduce((n, p) => n + p.paths.unmarked, 0), 0, `${name}: no rule, band or bar is left as content`);
    assert.ok(pages.reduce((n, p) => n + p.paths.artifact, 0) > 0, `${name}: its drawing is marked as drawing`);
    // The page furniture is passed over: it is on every page, and in no part of the structure.
    const read = s.parts.map((p) => p.text).join('\n');
    for (const page of pages) {
      const furniture = page.runs.filter((r) => r.tag === 'Artifact').map((r) => r.text);
      assert.ok(furniture.some((t) => /^Page \d+ of \d+$/.test(t)), `${name}: the page number is furniture`);
      assert.ok(furniture.some((t) => t.includes(name === 'counseling' ? counseling.marking : 'CUI//PRVCY')), `${name}: the handling line is furniture`);
    }
    assert.ok(!/Page \d+ of \d+/.test(read) && !read.includes('CUI//PRVCY'), `${name}: neither is read out as content`);
    // One first heading, and it comes before every other heading.
    assert.equal(of(s, 'H1').length, 1, `${name}: one first heading`);
    const headings = s.parts.filter((p) => /^H\d$/.test(p.type));
    assert.equal(headings[0].type, 'H1', `${name}: it is the first heading`);
    assert.ok(of(s, 'H2').length >= 2, `${name}: its sections are headings`);
    // What is read is what is printed: every run that is not furniture is the content of exactly one part.
    const body = allRuns(pages).filter((r) => r.tag !== 'Artifact');
    assert.equal(squeeze(body.map((r) => r.text).join(' ')).length, squeeze(s.parts.map((p) => p.text).join(' ')).length, `${name}: all of the page's text is in the structure, once`);
  }

  // The report: its headings by level, and one table however many pages it runs.
  const r = pdfStructure(files.report);
  assert.equal(of(r, 'H1')[0].text, 'Activity');
  assert.deepEqual(of(r, 'H2').map((p) => p.text), ['SCOPE', 'SUMMARY', 'What was logged', 'NOTES']);
  assert.deepEqual(of(r, 'H3').map((p) => p.text), ['Entries by month', 'Entries']);
  assert.ok(pdfLayout(files.report).length >= 3, 'the table runs over several pages');
  const tables = of(r, 'Table');
  assert.equal(tables.length, 1, 'one table, not one a page');
  const [head, ...data] = tables[0].kids;
  assert.deepEqual(tables[0].kids.map((k) => k.type), Array(rows.length + 1).fill('TR'), 'a row a record, under one header row');
  assert.deepEqual(head.kids.map((k) => [k.type, k.scope, k.text]), [['TH', 'Column', 'Date'], ['TH', 'Column', 'Entry'], ['TH', 'Column', 'Amount']], 'header cells, each naming its column');
  assert.deepEqual(data[0].kids.map((k) => [k.type, k.text]), [['TD', '2026-07-01'], ['TD', 'Reconciled batch 1 of ULOs in DAI'], ['TD', '$1,000.00']]);
  assert.deepEqual(data[119].kids.map((k) => k.text), ['2026-07-08', 'Reconciled batch 120 of ULOs in DAI', '$1,119.00']);
  assert.equal(of(r, 'TH').length, columns.length, 'the header drawn again on each later page is furniture, read once');
  assert.ok(pdfLayout(files.report).slice(1).every((p) => p.runs.some((x) => x.tag === 'Artifact' && x.text === 'Entry')), 'and it is still printed on each');
  // The order read is the order on the page: top to bottom, and across a row.
  const firstPage = pdfLayout(files.report)[0];
  const printed = firstPage.runs.filter((x) => x.tag !== 'Artifact');
  assert.deepEqual(printed.map((x) => x.text), [...printed].sort((a, b) => (Math.abs(a.top - b.top) > 3 ? a.top - b.top : a.x - b.x)).map((x) => x.text), 'the first page is written in reading order');

  // A table longer than TAGGED_TABLE_ROWS is read a line a row, under a line of its headers: a part of the file for
  // every cell made a 5,000-row report eight times its size.
  const many = Array.from({ length: TAGGED_TABLE_ROWS + 1 }, (_, n) => rows[n % rows.length]);
  const longTable = await renderReportDocumentPdf({ ...centre, sections: [{ id: 's', heading: 'What was logged', tables: [{ id: 't', title: 'Entries', columns, rows: many, total: many.length, empty: 'Nothing.' }] }] });
  const lt = pdfStructure(longTable);
  assert.equal(of(lt, 'Table').length + of(lt, 'TR').length + of(lt, 'TD').length, 0, 'no part a cell');
  const lines = of(lt, 'Sect')[0].kids;
  assert.deepEqual([lines.length, ...new Set(lines.map((k) => k.type))], [many.length + 1, 'P'], 'a line a row, after the line of headers');
  assert.equal(lines[0].text, 'Date Entry Amount');
  assert.equal(lines[1].text, '2026-07-01 Reconciled batch 1 of ULOs in DAI $1,000.00');
  assert.equal(lines[many.length].text, '2026-07-21 Reconciled batch 21 of ULOs in DAI $1,020.00', 'down to the last row');
  assert.deepEqual(allRuns(pdfLayout(longTable)).filter((x) => x.tag === null), [], 'and still nothing outside the structure');
  assert.ok(longTable.length < 420_000, `and the file stays small (${longTable.length} bytes for ${many.length} rows)`);

  // The analysis: a numbered section reads as one heading, and each table has its header row.
  const a = pdfStructure(files.analysis);
  assert.equal(of(a, 'H1')[0].text, analysis.report.subject);
  assert.equal(of(a, 'H2')[0].text, '01 EXECUTIVE SUMMARY');
  assert.ok(of(a, 'H3').length >= 3);
  // Each key figure is one paragraph: what it counts, the figure, and how it moved.
  const entries = of(a, 'P').find((p) => p.text.startsWith('ENTRIES LOGGED '));
  assert.ok(entries, 'the key figures are read a figure at a time');
  assert.match(entries!.text, new RegExp(`^ENTRIES LOGGED ${analysis.report.kpis[0].value} .*vs prior`));
  // The takeaways are one list, an item each, read as the page prints them.
  const said = takeawaysOf(analysis.report, analysis.report.metricsConfig);
  assert.deepEqual(of(a, 'L')[0].kids.map((k) => [k.type, k.kids[0]?.text]), said.map((t) => ['LI', `${t.lead} ${t.text}`]));
  const months = of(a, 'Table')[0];
  assert.deepEqual(months.kids[0].kids.map((k) => [k.type, k.text]), [['TH', 'Month'], ['TH', 'Entries'], ['TH', 'Headline dollars'], ['TH', 'Actions'], ['TH', 'With an outcome']]);
  assert.equal(months.kids.length, analysis.report.monthly.length + 2, 'a row a month, under its header, and the total');
  for (const t of of(a, 'Table')) for (const row of t.kids) assert.equal(row.kids.length, t.kids[0].kids.length, 'every row has a cell for every column');
  // The contents on the cover are read where they stand, before the first section: an entry a section with its page.
  const toc = of(a, 'TOC');
  assert.equal(toc.length, 1);
  assert.ok(a.parts.indexOf(toc[0]) < a.parts.findIndex((p) => p.type === 'H2'), 'the contents come before the first section');
  assert.equal(toc[0].kids[0].text, '01 Executive summary 2');
  assert.ok(toc[0].kids.every((k) => k.type === 'TOCI' && /^\S+ .+ \d+$/.test(k.text)), toc[0].kids.map((k) => k.text).join(' | '));
  // Each chart is one figure.
  assert.ok(of(a, 'Figure').length >= 3, `the charts are figures (${of(a, 'Figure').length})`);

  // The input: the title, its sections, and each area under them.
  const i = pdfStructure(files.input);
  assert.equal(of(i, 'H1')[0].text, input.title);
  assert.deepEqual(of(i, 'H2').map((p) => p.text).slice(0, 2), ['SUMMARY', 'Billet accomplishments (MCO 1616.1, Appendix E)']);
  assert.ok(of(i, 'H3').some((p) => p.text.startsWith('MOS / Mission Accomplishment')));

  // The worksheet: each box is read as its label and then its value, and a blank box as its label and then its field.
  const c = pdfStructure(files.counseling);
  assert.equal(of(c, 'H1')[0].text, 'COUNSELING WORKSHEET');
  assert.deepEqual(of(c, 'H2').map((p) => p.text).slice(0, 3), ['A. ADMINISTRATIVE INFORMATION', 'B. BILLET TITLE', 'C. MAJOR ACCOMPLISHMENTS/SIGNIFICANT EVENTS']);
  const boxes = of(c, 'P').map((p) => p.text);
  for (const box of ['Marine Reported On: Last Name DIAZ', 'First Name ANA', 'Rank CPL', 'Occasion: (Initial, scheduled, event related, etc.) QUARTERLY']) assert.ok(boxes.includes(box), `"${box}" is read as one box (${boxes.slice(0, 12).join(' | ')})`);
  const dor = of(c, 'P').find((p) => p.text === 'DOR')!;
  assert.deepEqual(dor.kids.map((k) => [k.type, k.fields]), [['Form', ['reported_dor']]], 'a blank box is its label, then its field');
  const onPage = pdfLayout(files.counseling).flatMap((p) => p.fields);
  assert.ok(onPage.length >= 8, `the worksheet has its fields (${onPage.length})`);
  assert.deepEqual(of(c, 'Form').flatMap((p) => p.fields).sort(), onPage.map((f) => f.name).sort(), 'every field has its place in the reading order');
  assert.ok(onPage.every((f) => f.tooltip && f.structParent !== null), 'and each is named by its tooltip');
  // A signature is read with its own label, before the date beside it.
  const certification = c.parts.slice(c.parts.findIndex((p) => p.text === 'G. CERTIFICATION') + 1);
  const order = certification.flatMap((p) => (p.type === 'Form' ? p.fields : p.type === 'P' && /^(Signature of|Date$)/.test(p.text) ? [p.text] : []));
  assert.deepEqual(order.slice(0, 4), ['Signature of Marine Performing Counseling (Reporting Senior)', 'senior_signature', 'Date', 'senior_signed']);

  // A section that runs on to a second page is one run of text under one heading; its bar on the next page is furniture.
  const long = { ...counseling, worksheet: { ...counseling.worksheet, sections: counseling.worksheet.sections.map((sec) => (sec.key === 'accomplishments' ? { ...sec, parts: [{ label: '', text: Array.from({ length: 140 }, (_, n) => `Line ${n + 1} of what was done this period, in full.`).join(' ') }] } : sec)) } };
  const longFile = await renderCounselingPdf(long);
  const l = pdfStructure(longFile);
  const continued = pdfLayout(longFile).flatMap((p) => p.runs).filter((x) => x.text.includes('(CONTINUED)'));
  assert.ok(continued.length >= 1 && continued.every((x) => x.tag === 'Artifact'), 'the bar of a section run on is furniture');
  assert.equal(of(l, 'H2').filter((p) => p.text.startsWith('C. MAJOR ACCOMPLISHMENTS')).length, 1, 'so the section has one heading');
  const run = l.parts[l.parts.findIndex((p) => p.text.startsWith('C. MAJOR ACCOMPLISHMENTS')) + 1];
  assert.ok(run.type === 'P' && run.text.startsWith('Line 1 of what was done') && run.text.includes('Line 140 of what was done'), 'and one run of text, across the page break');
});

test('what a worksheet says after its form stays between the handling lines, however long the amendments run', async () => {
  // The page after the form looked only at where a paragraph started, so one that started near the foot was printed
  // through the handling line and the record line, and could run on over the top of the next page.
  const counseling = fixture<CounselingDocument>('counseling');
  const words = (n: number, chars: number) => `Reason ${n}: ${'the date and the names were corrected from the signed copy. '.repeat(20)}`.slice(0, chars).trim();
  const amended = (reasons: string[]): CounselingDocument => ({ ...counseling, amendments_total: reasons.length, amendments: reasons.map((reason, i) => ({ ...counseling.amendments[0], revision: reasons.length + 1 - i, reason })) });
  const cases: Record<string, string[]> = {
    // Reasons of three lengths, so that lines, reasons and the notes after them each come to the foot of a page.
    ...Object.fromEntries([300, 640, 1000].map((chars) => [`12 of ${chars} characters`, Array.from({ length: 12 }, (_, n) => words(n + 1, chars))])),
    // Taller than a page: 180 lines of its own.
    'a list for a reason': [words(1, 300), Array.from({ length: 180 }, (_, n) => `L${n + 1}`).join('\n'), words(3, 300)],
  };
  for (const [name, reasons] of Object.entries(cases)) {
    const file = await renderCounselingPdf(amended(reasons));
    const pages = pdfLayout(file);
    pages.forEach((page, i) => {
      const said = page.runs.filter((r) => r.tag !== 'Artifact').sort((a, b) => a.top - b.top);
      for (const r of said) assert.ok(r.top - r.size > 22 && r.top + r.size * 0.25 <= 750, `${name}, page ${i + 1}: "${r.text}" is printed at ${Math.round(r.top)}, over a handling line`);
      assert.ok(!said.at(-1)!.text.startsWith('Revision '), `${name}, page ${i + 1}: ends on "${said.at(-1)!.text}", with its reason on the next`);
    });
    // Every reason is there whole, and is one paragraph to a screen reader, across a page break too.
    const read = pdfStructure(file).parts.filter((p) => p.type === 'P' && p.text.startsWith('Why: ')).map((p) => p.text);
    assert.deepEqual(read, reasons.map((r) => `Why: ${squeeze(r)}`), name);
  }
});

test('no page ends on a heading, and the cover’s contents name the page each section starts on', async () => {
  // ADR-0070: a heading is kept on a page with what it heads. Each report here runs to several pages.
  const analysis = fixture<AnalysisPdf>('analysis');
  const input = fixture<InputPdf>('input');
  const template = input.pkg.find((g) => g.bullets.length)!.bullets[0];
  const pkg = input.pkg.map((g) => ({ ...g, count: 30, bullets: Array.from({ length: 30 }, (_, i) => ({ ...template, key: `${g.area}:${i}`, text: `Bullet ${i + 1} for ${g.area}.` })) }));
  const appendix = Array.from({ length: 90 }, (_, i) => ({ ...analysis.report.appendix[i % analysis.report.appendix.length], title: `Entry ${i + 1}` }));
  const sections = Array.from({ length: 6 }, (_, s) => ({
    id: `s${s}`, heading: `Section ${s + 1}`, lede: 'A section of the report.',
    tables: [{ id: `t${s}`, title: `Table ${s + 1}`, columns: [{ key: 'a', label: 'Entry' }], rows: Array.from({ length: 7 + s * 5 }, (_, i) => ({ a: `Row ${i + 1}` })), total: 7 + s * 5, empty: 'None.' }],
  }));
  const files = {
    analysis: await renderAnalysisPdf({ ...analysis, report: { ...analysis.report, appendix } }),
    input: await renderReportPdf({ ...input, pkg }),
    report: await renderReportDocumentPdf({ ...report, filters: [{ label: 'Area', value: 'Every area' }], summary: [{ label: 'Entries', value: 3, kind: 'number' }], sections }),
  };
  for (const [name, file] of Object.entries(files)) {
    const pages = pdfLayout(file);
    assert.ok(pages.length >= 3, `${name} runs to several pages (${pages.length})`);
    pages.forEach((page, i) => {
      const last = page.runs.filter((r) => r.tag !== 'Artifact').sort((a, b) => a.top - b.top).at(-1);
      if (last) assert.ok(!/^H\d$/.test(last.tag ?? ''), `${name}, page ${i + 1}: ends on the heading "${last.text}"`);
    });
  }
  // Each entry of the contents names the page its section's heading is printed on.
  const pages = pdfLayout(files.analysis);
  const toc = pdfStructure(files.analysis).parts.filter((p) => p.type === 'TOCI').map((p) => p.text);
  assert.ok(toc.length >= 9, toc.join(' | '));
  for (const entry of toc) {
    const [, number, name, page] = /^(\S+) (.+) (\d+)$/.exec(entry)!;
    const at = pages.findIndex((p) => p.runs.some((r) => r.tag === 'H2' && squeeze(r.text) === `${number} ${name.toUpperCase()}`));
    assert.equal(at + 1, Number(page), `"${name}" is on page ${page}`);
  }
});

