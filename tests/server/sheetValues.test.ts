import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDayFirstDate, isTotalsLabel, readSheetAmount, readSheetDate, readSheetQuantity } from '../../shared/sheetValues.ts';
import { normalizeRows } from '../../server/services/intake.ts';
import { parseQuickLog, primaryQuantity } from '../../shared/quickLog.ts';
import { suggestCategory } from '../../shared/constants.ts';

/**
 * What a sheet's cells say, read exactly or not at all (shared/sheetValues.ts), and the two sentences Log activity read
 * wrong. A date or a figure is written a dozen ways by the systems a sheet comes from; each way that means one thing is
 * read, and each that would have to be guessed is left blank with the reason beside the row.
 */

test('a due date is read however a report writes it, as long as it can mean one day only', () => {
  const day = '2026-12-30';
  for (const written of [
    '2026-12-30', '12/30/2026', '12-30-2026', '12/30/26', '2026/12/30', '2026.12.30', '20261230',
    '30-DEC-2026', '30-Dec-26', '30 Dec 2026', '30 December 2026', '30DEC2026', '30DEC26', '30 Dec. 2026', '30-Dec-2026',
    'December 30, 2026', 'Dec 30, 2026', 'Dec 30 2026', 'December 30th, 2026', 'Dec. 30, 2026',
    '2026-12-30T00:00:00Z', '2026-12-30T00:00:00.000Z', '2026-12-30 00:00:00', '12/30/2026 0:00', '12/30/2026 12:00:00 AM', '30-Dec-2026 14:30',
    '46386', '46386.0', '  2026-12-30  ',
  ]) assert.equal(readSheetDate(written), day, written);
  assert.equal(readSheetDate('1/2/26'), '2026-01-02', 'a date of numbers reads month first');
  assert.equal(readSheetDate('2026-1-5'), '2026-01-05');
  assert.equal(readSheetDate('1 Jan 2000'), '2000-01-01');
});

test('a date that would have to be guessed, or is no day at all, is not read', () => {
  for (const written of [
    '13/01/2026', '30/12/2026', '31-12-26',                 // day first: the rows beside it would then be wrong
    '2026-02-30', '31 Feb 2026', '02/30/2026', '20261330',  // no such day
    '12302026', '2026', 'Dec 2026', '30 Decembruary 2026', 'soon', '', '10:30', '12/30',
    '123', '36525', '73051', '99999',                       // a day count outside this century
    '1899-12-31', '2101-01-01',
  ]) assert.equal(readSheetDate(written), null, written);
  // The one case said by name beside its row.
  assert.equal(isDayFirstDate('13/01/2026'), true);
  assert.equal(isDayFirstDate('30/12/2026 0:00'), true);
  assert.equal(isDayFirstDate('12/30/2026'), false);
  assert.equal(isDayFirstDate('31/02/2026'), false, 'not a day either way round');
  assert.equal(isDayFirstDate('soon'), false);
});

test('an amount is read with its sign wherever a ledger puts it, and never rounded', () => {
  const read = (written: string) => { const r = readSheetAmount(written); return r.ok ? r.amount : r.why; };
  for (const [written, amount] of [
    ['1118.38', 1118.38], ['$1,234.56', 1234.56], ['$ 1,234.56', 1234.56], ['USD 1,234.56', 1234.56], ['US$1,234.56', 1234.56],
    ['(1,234.56)', -1234.56], ['-$45.10', -45.1], ['$-45.10', -45.1], ['−45.10', -45.1], ['($45.10)', -45.1],
    ['1234.56-', -1234.56], ['1,234.56-', -1234.56], ['45.00 CR', -45], ['45.00CR', -45], ['45.00 cr', -45], ['45.00 DR', 45],
    ['.5', 0.5], ['5.', 5], ['0', 0], ['-0.00', 0], ['+12', 12], ['1,000,000', 1_000_000], ['999,999,999,999.99', 999_999_999_999.99],
    ['1234.5600000001', 1234.56], ['0.2999999999', 0.3], ['10.500', 10.5],
    // A spreadsheet's accounting format puts its currency sign outside the parentheses.
    ['$(1,234.56)', -1234.56], [' $ (1,234.56)', -1234.56], ['US$(45.10)', -45.1],
  ] as const) assert.equal(read(written), amount, written);

  // Commas anywhere but between thousands: another country's figure or a slip, and either way not guessed.
  for (const written of ['1.234,56', '1,23', '12,34', '1,2345', ',123', '1,234,56']) assert.equal(read(written), 'commas', written);
  // A third decimal that is a real digit is not rounded away.
  for (const written of ['10.005', '1,234.567', '0.125']) assert.equal(read(written), 'decimals', written);
  // Too large to keep to the cent.
  for (const written of ['99999999999999.99', '1,000,000,000,000.00']) assert.equal(read(written), 'large', written);
  for (const written of ['1 234,56', '1 234.56', '1.2E+05', 'abc', '', '-', '$', '(1,234.56)-', '-$(5.00)', '($(5.00))', '$(5.00) CR', '$ -', '-5-', '--5', '12.3.4', 'twelve', '5 apples', 'CR'])
    assert.equal(read(written), 'unreadable', written);
});

test('a small figure a workbook stores with an exponent is the figure its cell shows', () => {
  const read = (written: string) => { const r = readSheetAmount(written); return r.ok ? r.amount : r.why; };
  for (const [written, amount] of [
    ['5.0000000000000003E-2', 0.05], ['-5.0000000000000003E-2', -0.05], ['5E-2', 0.05], ['5.0E-01', 0.5], ['(5E-2)', -0.05],
    // What a formula that nets to nothing leaves.
    ['1.4551915228366852E-11', 0], ['-1.4551915228366852E-11', 0], ['1e-7', 0],
  ] as const) assert.equal(read(written), amount, written);
  // A real third decimal is refused however it is written, and so is a large figure, whose digits an exponent may have cost it.
  for (const written of ['1.25E-1', '5E-3']) assert.equal(read(written), 'decimals', written);
  for (const written of ['1.2E+05', '1.2E5', '12E-1', '5E-', 'E-2', '5E-2E-2']) assert.equal(read(written), 'unreadable', written);
  assert.equal(readSheetQuantity('1.25E-1'), 0.125);

  const sheet = [['Document', 'Amount', 'Paid'], ['DOC-1', '5.0000000000000003E-2', '1.4551915228366852E-11'], ['1.2E-3', '1.00', '1.00']];
  const imported = normalizeRows(sheet, plan({ Document: 'reference', Amount: 'amount', Paid: 'paid' }));
  assert.deepEqual(imported.rows.map((r) => [r.natural_key, r.amount]), [['DOC-1', 0.05]]);
  assert.deepEqual(imported.rejections.map((r) => r.source_row), [3], 'an identifier written that way is still not guessed');
});

test('a quantity is read by the same rules, with as many decimals as it has', () => {
  assert.equal(readSheetQuantity('1,250'), 1250);
  assert.equal(readSheetQuantity('2.375'), 2.375);
  assert.equal(readSheetQuantity('(3)'), -3);
  assert.equal(readSheetQuantity('1,23'), null);
  assert.equal(readSheetQuantity('a few'), null);
});

test('a sheet’s total row is named for what it is', () => {
  for (const label of ['Total', 'TOTAL', 'Totals', 'Grand Total', 'grand total:', 'Subtotal', 'Sub-total', 'Sub total', 'Report Total', ' Total: ']) assert.equal(isTotalsLabel(label), true, label);
  for (const label of ['Total Wine Co', 'TOTAL-123', 'M9545026TOTAL', 'Totally', '', 'N0001426P0001']) assert.equal(isTotalsLabel(label), false, label);
});

const plan = (mapping: Record<string, string>) => ({ source_id: 's', sheet_name: 'Sheet1', header_row: 1, key_columns: ['Document'], mapping, unit_id: null, visibility: 'private' } as unknown as Parameters<typeof normalizeRows>[1]);

test('an import reads each row’s date and amount, says why beside a row it could not, and leaves the total out', () => {
  const sheet = [
    ['Document', 'Due', 'Amount', 'Qty'],
    ['DOC-1', '30-DEC-2026', '1,234.56-', '3'],
    ['DOC-2', '20261230', '45.00 CR', '1,250'],
    ['DOC-3', '13/01/2026', '1.234,56', '1,23'],
    ['DOC-4', 'soon', '10.005', 'x'],
    ['DOC-5', '', '', ''],
    ['Total', '', '2,538.12', ''],
  ];
  const read = normalizeRows(sheet, plan({ Document: 'reference', Due: 'due_date', Amount: 'amount', Qty: 'quantity' }));
  assert.deepEqual(read.rows.map((r) => [r.natural_key, r.due_date, r.amount, r.quantity]), [
    ['DOC-1', '2026-12-30', -1234.56, 3],
    ['DOC-2', '2026-12-30', -45, 1250],
    ['DOC-3', null, null, null],
    ['DOC-4', null, null, null],
    ['DOC-5', null, null, null],
  ]);
  const said = (row: number) => read.rejections.filter((r) => r.source_row === row).map((r) => r.reason);
  assert.deepEqual(said(4), [
    'The commas in this amount are not thousands separators (as in 1,234.56), so it was not guessed. The amount field will be blank.',
    'Unreadable quantity. The quantity field will be blank.',
    'This date reads day first. Vantage reads a date of numbers month first (12/30/2026) and does not turn one round. The due date field will be blank.',
  ]);
  assert.deepEqual(said(5), [
    'This amount has more than two decimal places, and a dollar figure is never rounded on the way in. The amount field will be blank.',
    'Unreadable quantity. The quantity field will be blank.',
    'Unreadable due date. The due date field will be blank.',
  ]);
  assert.deepEqual(said(6), [], 'an empty cell is no warning');
  assert.deepEqual(read.rejections.filter((r) => r.source_row === 7).map((r) => [r.field_warning ?? false, r.reason]), [[false, 'This row is the sheet’s total, not one of its lines, so it is not imported.']]);
  assert.deepEqual(read.column_warnings, [], 'some of each column was read');
});

test('a column that could not be read anywhere is said once, with what it holds and what would be read', () => {
  const sheet = [['Document', 'Due', 'Amount'], ['DOC-1', '13/01/2026', '1.234,56'], ['DOC-2', '14/01/2026', '2.000,00'], ['DOC-3', '15/01/2026', '1,5']];
  const read = normalizeRows(sheet, plan({ Document: 'reference', Due: 'due_date', Amount: 'amount' }));
  assert.equal(read.rows.length, 3, 'the rows are still imported');
  assert.equal(read.column_warnings.length, 2);
  assert.match(read.column_warnings[0], /^None of the 3 due dates in this sheet could be read \(the first is “13\/01\/2026”\)/);
  assert.match(read.column_warnings[1], /^None of the 3 amounts in this sheet could be read \(the first is “1\.234,56”\)/);
  // One row that reads is enough for the column to be a column of dates.
  const mixed = normalizeRows([...sheet, ['DOC-4', '12/30/2026', '5']], plan({ Document: 'reference', Due: 'due_date', Amount: 'amount' }));
  assert.deepEqual(mixed.column_warnings, []);
  // And one unread value alone is a row's problem, not a column's.
  const single = normalizeRows(sheet.slice(0, 2), plan({ Document: 'reference', Due: 'due_date', Amount: 'amount' }));
  assert.deepEqual(single.column_warnings, []);
});

test('an amount column in a spreadsheet’s accounting format keeps its credits, and its dash is no figure', () => {
  const columns = { Document: 'reference', Amount: 'amount', Paid: 'paid' };
  const read = normalizeRows([
    ['Document', 'Amount', 'Paid'],
    ['DOC-1', ' $1,234.56 ', ' $ -   '], ['DOC-2', ' $(1,234.56)', '$(5.00)'], ['DOC-3', ' $ -   ', '-'], ['DOC-4', '-', '1.00'],
  ], plan(columns));
  assert.deepEqual(read.rows.map((r) => [r.natural_key, r.amount]), [['DOC-1', 1234.56], ['DOC-2', -1234.56], ['DOC-3', null], ['DOC-4', null]], 'a dash is no figure, never a zero');
  assert.deepEqual(read.rejections, [], 'and nothing beside it says it could not be read');
  // A column of dashes is a column with no figures, not one nobody could read.
  assert.deepEqual(normalizeRows([['Document', 'Amount'], ['DOC-1', '$ -'], ['DOC-2', '-']], plan({ Document: 'reference', Amount: 'amount' })).column_warnings, []);
});

test('a dash in a quantity or due date column is an empty cell too, and not one that could not be read', () => {
  const read = normalizeRows([['Document', 'Qty', 'Due'], ['DOC-1', '-', '-'], ['DOC-2', '\u2014', '\u2013'], ['DOC-3', '-', '-']], plan({ Document: 'reference', Qty: 'quantity', Due: 'due_date' }));
  assert.deepEqual(read.rows.map((r) => [r.natural_key, r.quantity, r.due_date]), [['DOC-1', null, null], ['DOC-2', null, null], ['DOC-3', null, null]]);
  assert.deepEqual([read.rejections, read.column_warnings], [[], []]);
});

test('a figure column that could not be read anywhere is said once too, and a dash in it counts neither way', () => {
  const sheet = [['Document', 'Delivered', 'Paid'], ['DOC-1', '1.234,56', '-'], ['DOC-2', '-', '1,5'], ['DOC-3', '2.000,00', '5.00']];
  const read = normalizeRows(sheet, plan({ Document: 'reference', Delivered: 'delivered', Paid: 'paid' }));
  assert.equal(read.column_warnings.length, 1, 'one paid figure was read');
  assert.match(read.column_warnings[0], /^None of the 2 delivered figures in this sheet could be read \(the first is “1\.234,56”\), so none would be recorded\./);
});

const NOW = new Date(2026, 11, 18, 9, 0, 0);

test('Log activity reads "3 of 5" as three done, and a section’s own words as its own category', () => {
  const some = parseQuickLog('Closed 3 of 5 NULOs yesterday', NOW);
  assert.deepEqual(primaryQuantity(some.quantities), { quantity: 3, unit: 'NULOs' });
  assert.equal(some.category, 'Fiscal & Financial');
  assert.deepEqual(primaryQuantity(parseQuickLog('Cleared 2 out of the 9 travel claims', NOW).quantities), { quantity: 2, unit: 'travel claims' });
  assert.deepEqual(primaryQuantity(parseQuickLog('Reviewed 1,200 of 4,500 lines in DAI', NOW).quantities), { quantity: 1200, unit: 'lines' });
  // A plain count is still a plain count, and a fraction is still not a date.
  assert.deepEqual(primaryQuantity(parseQuickLog('Closed 5 NULOs', NOW).quantities), { quantity: 5, unit: 'NULOs' });
  for (const said of ['Cleared 12 UDOs', 'Worked 4 ULOs', 'Routed 2 MIPRs', 'Reviewed the UMT list']) assert.equal(suggestCategory(said), 'Fiscal & Financial', said);
  assert.equal(suggestCategory('Ran the color guard'), 'Volunteer Service');
});

test('Log activity reads "30 Nov 26" as a date with its year, and leaves a count after a date a count', () => {
  const dated = parseQuickLog('Recovered $3.5k from 2 ULOs dated 30 Nov 26', NOW);
  assert.equal(dated.title, 'Recovered $3.5k from 2 ULOs');
  assert.equal(dated.date.getFullYear(), 2026);
  assert.equal(dated.date.getMonth(), 10);
  assert.equal(dated.date.getDate(), 30);
  assert.equal(dated.dollar_amount, 3500);
  assert.deepEqual(primaryQuantity(dated.quantities), { quantity: 2, unit: 'ULOs' });
  const closing = parseQuickLog('Briefed the colonel on 3 Dec 25.', NOW);
  assert.equal(closing.date.getFullYear(), 2025);
  assert.equal(closing.title, 'Briefed the colonel.');

  // Before a word the number is a count: fourteen UDOs closed on 30 September.
  const counted = parseQuickLog('On 30 Sep 14 UDOs closed', NOW);
  assert.deepEqual(primaryQuantity(counted.quantities), { quantity: 14, unit: 'UDOs' });
  assert.equal(counted.date.getFullYear(), 2026);
  // A number that is no recent year stays in the sentence.
  const old = parseQuickLog('Filed the report on 30 Sep 14', NOW);
  assert.equal(old.date.getFullYear(), 2026);
  assert.match(old.title, /14$/);
  const ahead = parseQuickLog('Filed the report on 30 Sep 27', NOW);
  assert.equal(ahead.date.getFullYear(), 2026);
});

test('a last row that begins with Total and holds the sum of the rows above it is left out as the sheet’s total', () => {
  const lines = [['Document', 'Amount'], ['DOC-1', '1118.38'], ['DOC-2', '250.00'], ['DOC-3', '2236.76']];
  const read = (...more: string[][]) => normalizeRows([...lines, ...more], plan({ Document: 'reference', Amount: 'amount' }));
  const without = read();
  for (const label of ['Total UMT', 'GRAND TOTAL UMT', 'Subtotal: UMT']) {
    const left = read([label, '$3,605.14'], ['', '']);
    assert.deepEqual(left.rows, without.rows, 'the lines above it read, and are recognized again, as they were');
    assert.deepEqual(left.rejections, [{ source_row: 5, value: label, reason: 'This row is the sheet’s total, not one of its lines, so it is not imported.' }]);
  }
  // A line above it that is not brought in was still added up by the sheet.
  assert.equal(read(['DOC-1', '10.00'], ['Total UMT', '3615.14']).rows.length, 3);
  const kept = (...more: string[][]) => assert.equal(read(...more).rows.at(-1)?.natural_key, more.at(-1)![0], JSON.stringify(more));
  kept(['Total UMT', '3605.15']);
  kept(['Total UMT', '']);
  kept(['Total Wine Co', '412.00']);
  kept(['DOC-4', '3605.14']);
  kept(['TOTAL-123', '3605.14']);
  kept(['Total UMT', '3605.14'], ['DOC-4', '1.00']);
  const few = (...more: string[][]) => normalizeRows([lines[0], ...more], plan({ Document: 'reference', Amount: 'amount' })).rows.length;
  assert.equal(few(['DOC-1', '100.00'], ['Total Wine Co', '100.00']), 2, 'one amount above it is no sum');
  assert.equal(few(['DOC-1', '100.00'], ['DOC-2', '0.00'], ['Total Wine Co', '100.00']), 3, 'and a zero beside it adds nothing to make one');
  assert.equal(few(['DOC-1', '100.00'], ['DOC-2', '-100.00'], ['Total UMT', '0.00']), 3, 'nor is nothing');
});
