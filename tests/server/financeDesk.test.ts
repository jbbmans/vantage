import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';
import { EXCEPTION_SHEET } from '../../shared/evaluationSamples.ts';
import { compareRows, summarize, type SnapshotRow, inDrill } from '../../shared/errorReports.ts';

test('disappearance and source closure reconcile without implying case verification', () => {
  const before: SnapshotRow[] = Array.from({ length: 100 }, (_, i) => ({
    key: String(i), reference: null, source_row: i + 2, amount_cents: 100_000, closed: false, status: 'open',
    category: null, description: null, owner: null, owner_user_id: null, unit: null, opened_on: null, age_days: null,
  }));
  const facts = { firstOpenOn: new Map<string, string>(), recurring: new Set<string>(), persistent: new Set<string>(), persistentKnown: true };
  for (const n of [0, 3]) {
    const after = before.slice(0, 95).map((r, i) => i < n ? { ...r, status: 'closed', closed: true } : r);
    const rows = compareRows(before, after, new Set(before.map((r) => r.key)));
    const { figures, counts } = summarize(rows, { before: '2026-10-01', after: '2026-10-08' }, facts);
    assert.equal(counts.missing, 5);
    assert.equal(counts.source_closed, n);
    assert.equal(counts.resolved, n + 5);
    assert.equal(figures.find((f) => f.id === 'missing')?.cents, 500_000);
    assert.equal(figures.some((f) => /resolved|resolution rate/i.test(f.label)), false);
    assert.ok(rows.filter((r) => inDrill(r, 'missing', facts)).every((r) => !r.after));
  }
});

test('intake reconciles held rows, keeps every issue, checks versions and gives a stable receipt', async () => {
  const app = await startApp();
  try {
    const { token } = await app.setupOperator();
    const plan = async (csv: string) => {
      const src = await app.call('POST', '/api/work/sources', { token, raw: Buffer.from(csv), headers: {
        'content-type': 'text/csv', 'x-unit-id': 'G8', 'x-visibility': 'unit', 'x-filename': 'example.csv',
      } });
      assert.equal(src.status, 201);
      return { source_file_id: src.body.id, sheet_name: 'example.csv', header_row: 1, unit_id: 'G8', visibility: 'unit',
        key_columns: ['Document Number'], mapping: { 'Document Number': 'reference', Amount: 'amount', 'Due Date': 'due_date', Status: 'state', Description: 'title' } };
    };
    const submit = (body: object, key = '') => app.call('POST', '/api/work/imports', { token, body, headers: key ? { 'idempotency-key': key } : {} });
    const preview = (body: object) => app.call('POST', '/api/work/imports/preview', { token, body });
    const body = await plan(EXCEPTION_SHEET);
    const p = (await preview(body)).body;
    assert.equal(p.total_rows, 5);
    assert.deepEqual(p.will_insert.map((r: { amount: number }) => r.amount), [12.34, 0]);
    assert.equal(p.rejections.length, 3);
    assert.match(p.rejections[0].reason, /Amount.*Due date/);
    assert.match(p.rejections[1].reason, /decimal/);
    const input = { ...body, preview_token: p.preview_token };
    const a = await submit(input, 'confirmed-1');
    assert.equal(a.status, 201);
    assert.equal(a.body.processed_rows, a.body.rejected_rows + a.body.inserted_rows + a.body.updated_rows + a.body.unchanged_rows);
    assert.equal((await submit(input, 'confirmed-1')).body.id, a.body.id);
    assert.equal((await submit(input, 'different')).status, 409);
    const changed = await plan(EXCEPTION_SHEET.replace('12.34,', '18.20,'));
    const revised = (await preview(changed)).body;
    assert.equal(revised.will_update.length, 1);
    app.ctx.db.prepare("UPDATE work_items SET version = version + 1 WHERE reference = 'SYN-CHECK-03'").run();
    assert.equal((await submit({ ...changed, preview_token: revised.preview_token }, 'confirmed-2')).status, 409);
    assert.equal((app.ctx.db.prepare("SELECT amount FROM work_items WHERE reference = 'SYN-CHECK-03'").get() as { amount: number }).amount, 12.34);
    const many = await plan([EXCEPTION_SHEET.split('\n')[0], ...Array.from({ length: 501 }, (_, i) => 'BAD-' + i + ',Example,1.005,,Open')].join('\n'));
    const large = (await preview(many)).body;
    const receipt = (await submit({ ...many, preview_token: large.preview_token }, 'many')).body;
    assert.equal(receipt.rejected_rows, 501);
    assert.equal(JSON.parse(receipt.rejections)[500].source_row, 502);
  } finally { await app.close(); }
});
