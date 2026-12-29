import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp } from './helpers.ts';
import * as C from '../../shared/csv.ts';

/**
 * An entry's evidence links share one cell of a spreadsheet, as "label: address" with " | " between them. A label is
 * free text, so it may hold either mark: the link still comes back as it left, through Import activities (shared/csv.ts)
 * and through Import records, and what a person typed in that cell by hand reads as it always has.
 */

let app: TestApp;
let marine: { token: string; id: string };

const HEADERS = C.ACTIVITY_CSV_COLUMNS.map((c) => c.header);
const read = (csv: string) => {
  const parsed = C.parseCsvText(csv);
  return C.applyMapping(parsed.rows, C.guessMapping(parsed.columns));
};
const cell = (text: string) => read(C.rowsToCsv([{ Title: 'Audit of 40 files', Date: '2026-08-03', 'Evidence Links': text }], ['Title', 'Date', 'Evidence Links'])).records[0].evidence_links;
/** A link as a reader sees it: a label left empty is no label. */
const plain = (links: Array<{ label?: string | null; url?: string | null }> | undefined) => (links ?? []).map((l) => [l.label || null, l.url || null]);

const LINKS: Array<{ label?: string; url: string }> = [
  { label: 'Ticket: 4471', url: 'https://example.test/a' },
  { label: 'Memo: July', url: 'https://example.test/b' },
  { label: 'Ledger | May', url: 'https://example.test/c' },
  { label: 'Ledger \\| May \\', url: 'https://example.test/d' },
  { label: 'Share \\\\files\\ledger', url: 'https://example.test/e' },
  { label: 'Two columns', url: 'https://example.test/f?columns=day|amount' },
  { label: 'Shop: Mail', url: 'mailto:shop@example.test' },
  { label: '', url: 'https://example.test/g' },
  { url: 'https://example.test/h' },
];

before(async () => {
  app = await startApp();
  await app.setupOperator();
  marine = await app.register('mercer');
  marine.token = (await app.login('mercer')).body.token as string;
});
after(async () => { await app.close(); });

test('an evidence link comes back from an exported file with the label and the address it left with', () => {
  for (const links of [...LINKS.map((l) => [l]), LINKS]) {
    const { records, problems } = read(C.rowsToCsv([C.activityToCsvRow({ id: 'abc', title: 'Audit of 40 files', date: '2026-08-03', status: 'completed', evidence_links: links })], HEADERS));
    assert.deepEqual(problems, []);
    assert.deepEqual(plain(records[0].evidence_links), plain(links));
  }
});

test('a cell of links typed by hand, or exported before, reads as it did', () => {
  assert.deepEqual(plain(cell('Memo: https://example.test/a')), [['Memo', 'https://example.test/a']]);
  assert.deepEqual(plain(cell('https://example.test/a')), [[null, 'https://example.test/a']]);
  assert.deepEqual(plain(cell('Memo: https://example.test/a|https://example.test/b')), [['Memo', 'https://example.test/a'], [null, 'https://example.test/b']]);
  assert.deepEqual(plain(cell('Memo: example.test/a')), [['Memo', 'example.test/a']]);
  assert.deepEqual(plain(cell('Share: \\\\files\\ledger | Memo: example.test/a')), [['Share', '\\\\files\\ledger'], ['Memo', 'example.test/a']]);
});

test('Import records finds nothing to change in an entry whose links it wrote', async () => {
  const made = await app.call('POST', '/api/records/activities', { token: marine.token, body: { title: 'Audit of 40 files', date: '2026-08-03', visibility: 'private', evidence_links: LINKS } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const sheet = await app.call('GET', '/api/me/export?format=csv&sections=activities', { token: marine.token });
  assert.equal(sheet.status, 200);
  const review = await app.call('POST', '/api/me/imports', { token: marine.token, raw: Buffer.from(sheet.text), headers: { 'content-type': 'text/csv', 'x-filename': 'activities.csv' } });
  assert.deepEqual(review.body.rows.map((r: { outcome: string; reason: string | null }) => r.outcome), ['unchanged'], JSON.stringify(review.body.rows));
});
