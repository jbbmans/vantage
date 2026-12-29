import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMapping, guessMapping, parseCsvText, toISODate, toNumber } from '../../shared/csv.ts';
import { readCell, readRow, RECORD_COLUMNS } from '../../shared/recordTransfer.ts';

/**
 * What the record imports read from a cell (shared/csv.ts): the activity CSV import and every record type's spreadsheet
 * import. A figure keeps the sign its sheet gave it, a date is the day its cell says, and a cell that would have to be
 * guessed is refused beside its row, the way the work import reads a sheet (shared/sheetValues.ts). Before, a figure
 * with its minus after it came in positive, one in parentheses came in blank, and a bare 5 became a day in 2001.
 */

/** Runs fn with the process in another timezone, the way a browser or a host in that zone would be. */
function inZone<T>(tz: string, fn: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

test('an imported figure keeps its sign wherever the sheet puts it', () => {
  for (const [written, value] of [
    ['1,234.56', 1234.56], ['$1,118.38', 1118.38], ['-1,234.56', -1234.56], ['(1,234.56)', -1234.56], ['1,234.56-', -1234.56],
    ['\u22121,234.56', -1234.56], ['($45.10)', -45.1], ['45.10 CR', -45.1], ['45.10 DR', 45.1], ['22', 22], ['0', 0], ['.5', 0.5], ['-0', 0],
    ['50%', 50], [' 30 ', 30],
  ] as const) assert.equal(toNumber(written), value, written);
  assert.equal(toNumber(22), 22, 'a number is itself');
  for (const nothing of ['', ' ', null, undefined]) assert.equal(toNumber(nothing), null, JSON.stringify(nothing));
});

test('a figure that would have to be guessed is not read as a smaller or a different one', () => {
  for (const written of ['12abc', '4x', '1.234,56', '1,23', '1e3', '(1,234.56)-', '--5', 'twelve', '30 ULOs']) assert.equal(toNumber(written), null, written);
});

test('a small figure a workbook stores with an exponent is read, and its activity is not refused for it', () => {
  assert.equal(toNumber('7.0000000000000007E-2'), 0.07);
  assert.equal(toNumber('-7.0000000000000007E-2'), -0.07);
  const mapping = { title: 'Title', date: 'Date', dollar_amount: 'Transaction Value', quantity: 'Action Amount' };
  const read = readRow('activities', { Title: 'Interest posted', Date: '12/30/2026', 'Transaction Value': '7.0000000000000007E-2', 'Action Amount': '1' }, mapping);
  assert.equal(read.problem, null);
  assert.equal(read.record.dollar_amount, 0.07);
});

test('an activity whose amount cannot be read is refused beside its row, not imported without it', () => {
  const parsed = parseCsvText([
    'Title,Date,Transaction Value,Action Amount',
    'Refund posted,12/30/2026,"1,234.56-",3',
    'Junk value,12/30/2026,12abc,3',
    'Junk count,12/30/2026,10,4x',
    'Fine,12/30/2026,"$1,118.38",30',
    'No figures,12/30/2026,,',
  ].join('\n'));
  const { records, problems } = applyMapping(parsed.rows, guessMapping(parsed.columns));
  assert.deepEqual(records.map((r) => [r.title, r.dollar_amount, r.quantity]), [['Refund posted', -1234.56, 3], ['Fine', 1118.38, 30], ['No figures', null, null]]);
  assert.deepEqual(problems, [
    { row: 3, issue: 'unreadable transaction value', field: 'dollar_amount' },
    { row: 4, issue: 'unreadable action amount', field: 'quantity' },
  ]);
});

test('a lone dash in a figure, date or time column is an empty cell, as a spreadsheet draws a value of none', () => {
  const parsed = parseCsvText([
    'Title,Date,End Date,Start,End,Transaction Value,Action Amount',
    'Accounting format,12/30/2026,-,-,-,$ -,-',
    'Long dash,12/30/2026,\u2013,\u2014,\u2013,\u2014,\u2013',
    'No day given,-,-,-,-,$ -,-',
  ].join('\n'));
  const mapping = { title: 'Title', date: 'Date', end_date: 'End Date', start_time: 'Start', end_time: 'End', dollar_amount: 'Transaction Value', quantity: 'Action Amount' };
  const read = applyMapping(parsed.rows, mapping, { undated: true });
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.records.map((r) => [r.title, r.date, r.end_date, r.start_time, r.end_time, r.dollar_amount, r.quantity]), [
    ['Accounting format', '2026-12-30', null, null, null, null, null],
    ['Long dash', '2026-12-30', null, null, null, null, null],
    ['No day given', '', null, null, null, null, null],
  ]);
  // Where an entry needs its date, a dash there is still an entry with no date.
  assert.deepEqual(applyMapping(parsed.rows, mapping).problems, [{ row: 4, issue: 'unreadable date' }]);
  const [hours, day] = ['hours', 'date'].map((key) => RECORD_COLUMNS.trainings.find((c) => c.key === key)!);
  assert.deepEqual([readCell(hours, '-'), readCell(day, '-'), readCell(RECORD_COLUMNS.duties.find((c) => c.kind === 'time')!, '-')], [{ value: null }, { value: null }, { value: null }]);
  // A row refused for another reason is corrected on the review with the dash read the same way.
  assert.deepEqual(readRow('activities', { Title: '', Date: '12/30/2026', 'Transaction Value': '$ -', 'Action Amount': '-' }, { title: 'Title', date: 'Date', dollar_amount: 'Transaction Value', quantity: 'Action Amount' }),
    { record: { id: undefined, title: '', date: '2026-12-30', dollar_amount: null, quantity: null }, problem: 'Missing title', fieldErrors: { title: 'Required.' } });
  // In a column of words a dash is what was typed.
  assert.deepEqual(readCell(RECORD_COLUMNS.trainings.find((c) => c.key === 'title')!, '-'), { value: '-' });
});

test('the record import says which field of an activity could not be read', () => {
  const mapping = { title: 'Title', date: 'Date', dollar_amount: 'Transaction Value', quantity: 'Action Amount' };
  const value = readRow('activities', { Title: 'Junk value', Date: '12/30/2026', 'Transaction Value': '12abc', 'Action Amount': '3' }, mapping);
  assert.equal(value.problem, 'Unreadable transaction value');
  assert.deepEqual(value.fieldErrors, { dollar_amount: 'Not a number.' });
  const count = readRow('activities', { Title: 'Junk count', Date: '12/30/2026', 'Transaction Value': '10', 'Action Amount': '4x' }, mapping);
  assert.deepEqual(count.fieldErrors, { quantity: 'Not a number.' });
  // A row refused for its title or its date says so as before.
  assert.deepEqual(readRow('activities', { Title: '', Date: '12/30/2026', 'Transaction Value': '', 'Action Amount': '' }, mapping).fieldErrors, { title: 'Required.' });
  assert.deepEqual(readRow('activities', { Title: 'When', Date: 'soon', 'Transaction Value': '', 'Action Amount': '' }, mapping).fieldErrors, { date: 'unreadable date' });
});

test('an imported date is the day its cell says, in whatever zone it is read', () => {
  for (const [written, day] of [
    ['2026-12-30', '2026-12-30'], ['12/30/2026', '2026-12-30'], ['1/2/26', '2026-01-02'], ['Sep 29, 2026', '2026-09-29'], ['September 29, 2026', '2026-09-29'],
    ['30 Dec 2026', '2026-12-30'], ['30-DEC-2026', '2026-12-30'], ['Tuesday, September 29, 2026', '2026-09-29'], ['Tue, Sep 29, 2026', '2026-09-29'],
    ['20261230', '2026-12-30'], ['2026/12/30', '2026-12-30'], ['46386', '2026-12-30'], ['12/30/2026 0:00', '2026-12-30'], ['2026-12-30 00:00:00', '2026-12-30'],
    ['2026-12-30T23:30:00-05:00', '2026-12-30'], ['2026-12-30T00:00:00Z', '2026-12-30'],
  ] as const) {
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) assert.equal(inZone(zone, () => toISODate(written)), day, `${written} read in ${zone}`);
  }
});

test('a date that would have to be guessed is refused, not placed in another year', () => {
  for (const written of ['5', '0', '1.5', '12/30', '10 Oct', '2026', 'March 2026', '30/12/2026', '02/30/2026', '31 Feb 2026', 'n/a', 'soon', '']) assert.equal(toISODate(written), null, written);
  const parsed = parseCsvText('Date,Title\n5,Bare number\n12/30,No year\n46386,A day count\n');
  const { records, problems } = applyMapping(parsed.rows, guessMapping(parsed.columns));
  assert.deepEqual(records.map((r) => [r.title, r.date]), [['A day count', '2026-12-30']]);
  assert.deepEqual(problems.map((p) => [p.row, p.issue]), [[2, 'unreadable date'], [3, 'unreadable date']]);
});

test('every record type reads a number and a date cell the same way', () => {
  const hours = RECORD_COLUMNS.trainings.find((c) => c.key === 'hours')!;
  assert.deepEqual(readCell(hours, '1,250'), { value: 1250 });
  assert.deepEqual(readCell(hours, '8-'), { value: -8 });
  assert.deepEqual(readCell(hours, '12abc'), { value: null, error: 'Not a number.' });
  const awarded = RECORD_COLUMNS.awards.find((c) => c.key === 'date')!;
  assert.deepEqual(readCell(awarded, '46386'), { value: '2026-12-30' });
  assert.equal(readCell(awarded, '5').value, null);
  assert.match(String(readCell(awarded, '12/30').error), /Not a date/);
});

test('a column is not guessed for a field its header only shares a few letters with', () => {
  assert.deepEqual(guessMapping(['#', 'Date', 'Title']), { date: 'Date', title: 'Title' });
  assert.deepEqual(guessMapping(['No.', 'Age', 'Date', 'Title']), { date: 'Date', title: 'Title' });
  // A header that names the field, in full or in part, is still found.
  assert.equal(guessMapping(['Quantity', 'Dollar Amount', 'JEPES Area']).quantity, 'Quantity');
  assert.equal(guessMapping(['Date Completed', 'Description', 'Dollars Obligated']).dollar_amount, 'Dollars Obligated');
  assert.equal(guessMapping(['Title', 'Date', 'Unit']).unit_label, 'Unit');
});
