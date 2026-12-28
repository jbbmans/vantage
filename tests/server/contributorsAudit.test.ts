// The entries behind a figure are records, by title, date and amount: opening the list of them is a read of whoever they
// belong to, and the trail says so, whichever figure it was opened from (ADR-0050 section 4).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { enroll, startApp } from './helpers.ts';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

let app: Awaited<ReturnType<typeof startApp>>;
let op: { id: string; token: string };
let chief: { id: string; token: string };
let alvarez: { id: string; token: string };
let brooks: { id: string; token: string };

const get = (token: string, path: string) => app.call('GET', path, { token });
const lastSeq = () => (app.ctx.db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log').get() as { n: number }).n;
/** What a reader's lists wrote to the trail since then: the kind of record, whose, and in which unit. */
const listedSince = (seq: number, actorId: string) => (app.ctx.db.prepare("SELECT entity, subject_id, unit_id FROM audit_log WHERE action = 'list_records' AND seq > ? AND actor_id = ? ORDER BY subject_id")
  .all(seq, actorId) as Array<{ entity: string; subject_id: string; unit_id: string | null }>).map((r) => [r.entity, r.subject_id, r.unit_id]);
const inOrder = (rows: Array<[string, string, string]>) => [...rows].sort((a, b) => (a[1] < b[1] ? -1 : 1));

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  const marine = async (username: string, role?: string) => {
    const account = await app.register(username);
    await enroll(app, op.token, 'G8', account.id, role);
    return { id: account.id, token: (await app.login(username)).body.token as string };
  };
  chief = await marine('chief', 'sncoic');
  alvarez = await marine('alvarez');
  brooks = await marine('brooks');
  for (const [who, title] of [[alvarez, 'Obligated the travel order'], [brooks, 'Obligated the supply order'], [op, 'Obligated the lease']] as const) {
    const made = await app.call('POST', '/api/records/activities', { token: who.token, body: { title, date: day(-3), dollar_amount: 1000, dollar_type: 'obligated', visibility: 'unit', unit_id: 'G8' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
});
after(() => app.close());

test('opening the entries behind a unit’s figure is logged for each Marine whose entries it lists', async () => {
  const path = '/api/metrics/contributors?unit_id=G8&period=last30&metric_id=money:obligated';
  const from = lastSeq();
  const list = await get(chief.token, path);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.records.length, 3, 'the list names three entries');
  assert.deepEqual(listedSince(from, chief.id), inOrder([['activities', alvarez.id, 'G8'], ['activities', brooks.id, 'G8'], ['activities', op.id, 'G8']]));
  const again = lastSeq();
  assert.equal((await get(chief.token, path)).status, 200);
  assert.deepEqual(listedSince(again, chief.id), [], 'opened again within five minutes, it writes nothing more, as any list');

  // The figures alone name no record, and one's own entries are no read of anybody else's.
  const figures = lastSeq();
  assert.equal((await get(op.token, '/api/metrics?unit_id=G8&period=last30')).status, 200);
  assert.equal((await get(alvarez.token, '/api/metrics/contributors?scope=me&period=last30&metric_id=money:obligated')).status, 200);
  assert.deepEqual([listedSince(figures, op.id), listedSince(figures, alvarez.id)], [[], []]);
});

test('opening the entries behind a goal is logged for each Marine whose entries it lists, and not for one’s own', async () => {
  const set = async (body: Record<string, unknown>) => {
    const made = await app.call('POST', '/api/records/goals', { token: op.token, body: { title: 'Obligate this quarter', status: 'active', visibility: 'unit', unit_id: 'G8', metric_id: 'money:obligated', direction: 'increase', target_value: 10_000, period_start: day(-30), period_end: day(30), ...body } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return `/api/records/goals/${made.body.id}/contributors`;
  };
  const whole = await set({ measure_scope: 'unit' });
  const from = lastSeq();
  const list = await get(op.token, whole);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.length, 3);
  assert.deepEqual(Object.keys(list.body[0]).sort(), ['date', 'id', 'own', 'table', 'title', 'unit', 'value'], 'a row says nothing about whose it is but whether it is the reader’s own');
  assert.equal(list.body.filter((r: { own: boolean }) => r.own).length, 1, 'only the leader’s own entry is marked as theirs');
  assert.deepEqual(listedSince(from, op.id), inOrder([['activities', alvarez.id, 'G8'], ['activities', brooks.id, 'G8']]), 'the leader’s own entry is not a read of anybody else’s');

  // A goal set for one Marine: they open their own, which is no read of another's; a Marine who may not is shown none.
  const theirs = await set({ assignee_id: alvarez.id });
  const own = lastSeq();
  assert.deepEqual((await get(alvarez.token, theirs)).body.map((r: { own: boolean }) => r.own), [true]);
  assert.deepEqual((await get(brooks.token, theirs)).body, []);
  assert.deepEqual([listedSince(own, alvarez.id), listedSince(own, brooks.id)], [[], []]);
});
