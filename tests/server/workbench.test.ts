import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp, today } from './helpers.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let alex: { token: string; id: string };
let bree: { token: string; id: string };
let outsider: { token: string; id: string };

const CSV = [
  'Document,Description,Due,Amount,Type',
  'ULO-1,Clear the first obligation,2026-06-30,1000,deobligated',
  'ULO-2,Clear the second obligation,2026-07-30,2000,deobligated',
].join('\n');

const PLAN = {
  sheet_name: 'work.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit' as const,
  mapping: { Document: 'reference', Description: 'title', Due: 'due_date', Amount: 'amount', Type: 'amount_type' } as Record<string, string>,
};

async function seedWork(token: string) {
  const source = await app.call('POST', '/api/work/sources', {
    token, raw: Buffer.from(CSV),
    headers: { 'content-type': 'text/csv', 'x-filename': 'work.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' },
  });
  assert.equal(source.status, 201, JSON.stringify(source.body));
  const job = await app.call('POST', '/api/work/imports', { token, body: { ...PLAN, source_file_id: source.body.id } });
  assert.equal(job.status, 201, JSON.stringify(job.body));
}

const items = async (token: string) => (await app.call('GET', '/api/work/items?unit_id=G8', { token })).body.items as Array<Record<string, any>>;
const byKey = async (token: string, key: string) => (await items(token)).find((i) => i.natural_key === key)!;

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  alex = await app.register('alex');
  bree = await app.register('bree');
  await enroll(app, op.token, 'G8', alex.id);
  await enroll(app, op.token, 'G8', bree.id);
  alex = { ...alex, token: (await app.login('alex')).body.token };
  bree = { ...bree, token: (await app.login('bree')).body.token };
  outsider = await app.register('outsider');
  await seedWork(op.token);
});
after(async () => { await app.close(); });

let ulo1: Record<string, any>;
beforeEach(async () => { ulo1 = await byKey(op.token, 'ULO-1'); });

test('claiming is decided by the server: the second person to reach a row is told who has it', async () => {
  const first = await app.call('POST', `/api/work/items/${ulo1.id}/claim`, { token: alex.token, body: { version: ulo1.version } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.claimed_by, alex.id);
  assert.equal(first.body.state, 'in_progress', 'picking work up moves it out of the open pile');

  const second = await app.call('POST', `/api/work/items/${ulo1.id}/claim`, { token: bree.token, body: { version: first.body.version } });
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.match(second.body.error, /Alex/i, 'the message names who has it, so the second person knows who to ask');

  await app.call('POST', `/api/work/items/${ulo1.id}/release`, { token: alex.token, body: {} });
});

test('two people who read the same row and both pick it up: the second is told who has it, or that it is closed', async () => {
  // Both read this version; only the first claim still matches it.
  const claimed = await app.call('POST', `/api/work/items/${ulo1.id}/claim`, { token: alex.token, body: { version: ulo1.version } });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  const second = await app.call('POST', `/api/work/items/${ulo1.id}/claim`, { token: bree.token, body: { version: ulo1.version } });
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.match(second.body.error, /^Alex .*already picked this up\.$/i);
  // Somebody who cannot open the row learns nothing about who holds it.
  const outside = await app.call('POST', `/api/work/items/${ulo1.id}/claim`, { token: outsider.token, body: { version: ulo1.version } });
  assert.equal(outside.status, 403, JSON.stringify(outside.body));
  assert.doesNotMatch(outside.body.error, /Alex/i);

  // Let go again, the row is free but has changed since: a claim on the old version is still refused.
  await app.call('POST', `/api/work/items/${ulo1.id}/release`, { token: alex.token, body: {} });
  const stale = await app.call('POST', `/api/work/items/${ulo1.id}/claim`, { token: bree.token, body: { version: ulo1.version } });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.match(stale.body.error, /changed while you were looking at it/i);

  const made = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title: 'Synthetic row closed before a claim' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const closed = await app.call('PATCH', `/api/work/items/${made.body.id}`, { token: op.token, body: { state: 'not_applicable', version: made.body.version } });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  const late = await app.call('POST', `/api/work/items/${made.body.id}/claim`, { token: bree.token, body: { version: made.body.version } });
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.equal(late.body.error, 'This work is already closed.');
  // The tests below count the seeded rows alone.
  await app.call('POST', '/api/work/items/delete', { token: op.token, body: { ids: [made.body.id] } });
});

test('a stale version is refused rather than overwriting what changed', async () => {
  const before = await byKey(op.token, 'ULO-2');
  const claimed = await app.call('POST', `/api/work/items/${before.id}/claim`, { token: alex.token, body: { version: before.version } });
  assert.equal(claimed.status, 200);

  // Someone acting on the old version has not seen the claim.
  const stale = await app.call('PATCH', `/api/work/items/${before.id}`, { token: alex.token, body: { state: 'waiting', version: before.version } });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed while you were looking at it/i);

  const fresh = await app.call('PATCH', `/api/work/items/${before.id}`, { token: alex.token, body: { state: 'waiting', version: claimed.body.version } });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.state, 'waiting');
  await app.call('POST', `/api/work/items/${before.id}/release`, { token: alex.token, body: {} });
});

test('picking up work is not an accomplishment: a claim produces no measured outcome', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(CSV), headers: { 'content-type': 'text/csv', 'x-filename': 'work.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...PLAN, source_file_id: source.body.id } });
    const list = await fresh.call('GET', '/api/work/items?unit_id=G8', { token: owner.token });
    const target = list.body.items[0];

    const before = await fresh.call('GET', '/api/metrics?period=all', { token: owner.token });
    await fresh.call('POST', `/api/work/items/${target.id}/claim`, { token: owner.token, body: { version: target.version } });
    await fresh.call('PATCH', `/api/work/items/${target.id}`, { token: owner.token, body: { state: 'waiting' } });
    const after = await fresh.call('GET', '/api/metrics?period=all', { token: owner.token });

    assert.deepEqual(after.body.headline, before.body.headline, 'claiming and re-stating work changed no figure');
    assert.deepEqual(after.body.headline, [], 'and there is nothing to show yet, because nothing was delivered');
  } finally { await fresh.close(); }
});

test('a recorded action can draft the personal record of the work, once', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(CSV), headers: { 'content-type': 'text/csv', 'x-filename': 'work.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...PLAN, source_file_id: source.body.id } });
    const target = (await fresh.call('GET', '/api/work/items?unit_id=G8', { token: owner.token })).body.items[0];
    await fresh.call('POST', `/api/work/items/${target.id}/claim`, { token: owner.token, body: { version: target.version } });

    const day = today();
    const body = { kind: 'reconciled', note: 'Confirmed the supporting document and released the balance.', occurred_at: day, dollar_amount: 1000, dollar_type: 'saved', quantity: 1, unit_label: 'ULOs', draft_record: true, resolve: true };
    const key = { 'idempotency-key': 'action-once' };
    const first = await fresh.call('POST', `/api/work/items/${target.id}/actions`, { token: owner.token, body, headers: key });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.ok(first.body.activity_id, 'the work produced a record without anyone retyping it');
    assert.equal(first.body.item.state, 'resolved');

    // The same request again is the same action, not a second one.
    const retry = await fresh.call('POST', `/api/work/items/${target.id}/actions`, { token: owner.token, body, headers: key });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.replayed, true);
    assert.equal(retry.body.activity_id, first.body.activity_id);

    const metrics = await fresh.call('GET', '/api/metrics?period=all', { token: owner.token });
    const money = metrics.body.headline.find((t: any) => t.metricId === 'money:saved');
    assert.equal(money.value, 1000, 'the outcome is counted once, not twice');
    assert.equal(money.outcomes, 1);

    const records = await fresh.call('GET', '/api/records/activities', { token: owner.token });
    assert.equal(records.body.length, 1);
    assert.equal(records.body[0].result, body.note);
  } finally { await fresh.close(); }
});

test('a note longer than an entry takes is refused while it is to go into the record too, and kept whole without it', async () => {
  const made = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title: 'Synthetic row with a long note' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const path = `/api/work/items/${made.body.id}`;
  await app.call('POST', `${path}/claim`, { token: alex.token, body: {} });
  const act = (note: string, draft_record: boolean, key: string) =>
    app.call('POST', `${path}/actions`, { token: alex.token, body: { kind: 'worked', note, draft_record }, headers: { 'idempotency-key': key } });
  const recorded = async () => app.ctx.db.prepare('SELECT a.note, r.result FROM work_actions a LEFT JOIN activities r ON r.id = a.activity_id WHERE a.work_item_id = ? ORDER BY a.rowid').all(made.body.id);

  const long = `${'Called the vendor again. '.repeat(95)}Balance released.`;
  assert.ok(long.length > 2000 && long.length < 5000);
  const refused = await act(long, true, 'long-note');
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.equal(refused.body.fieldErrors.note, 'Your own record takes 2,000 characters at most. Shorten what happened, or untick “Also add this to my own record” to keep all of it on the document.');
  assert.deepEqual(await recorded(), [], 'nothing was recorded, on the document or in the record');

  // The same request with the box unticked goes through, whole; so does a note exactly as long as the entry takes.
  assert.equal((await act(long, false, 'long-note')).status, 201);
  // Sent again with the box ticked, it is told first that the action is already saved, and not to shorten a note that is.
  assert.equal((await act(long, true, 'long-note')).body.code, 'idempotency_conflict');
  const full = 'n'.repeat(2000);
  assert.equal((await act(full, true, 'full-note')).status, 201);
  assert.deepEqual(await recorded(), [{ note: long, result: null }, { note: full, result: full }]);
  // The tests below count the seeded rows alone.
  await app.call('POST', '/api/work/items/delete', { token: op.token, body: { ids: [made.body.id] } });
});

test('what is typed past its limit is refused in plain words, naming the limit', async () => {
  const past = (max: number) => 'x'.repeat(max + 1);
  const tooLong = (max: number) => `Too long (limit ${max} characters).`;
  for (const [path, body, errors] of [
    [`/api/work/items/${ulo1.id}/actions`, { kind: 'worked', unit_label: past(60), note: past(5000) }, { unit_label: tooLong(60), note: tooLong(5000) }],
    ['/api/work/items', { unit_id: 'G8', title: past(300), reference: past(200) }, { title: tooLong(300), reference: tooLong(200) }],
    ['/api/work/views', { name: past(80) }, { name: tooLong(80) }],
    ['/api/org/units/G8/invites', { first_name: past(80), last_name: past(80), billet: past(80) }, { first_name: tooLong(80), last_name: tooLong(80), billet: tooLong(80) }],
    ['/api/org/roles', { unit_id: 'G8', name: past(60), description: past(300), position: 1, permissions: 0 }, { name: tooLong(60), description: tooLong(300) }],
    ['/api/support/tickets', { subject: past(200), body: past(8000) }, { subject: tooLong(200), body: tooLong(8000) }],
    // Trimmed as it is read, so it is counted without the spaces around it.
    ['/api/org/units/G8/message', { subject: past(120), body: 'Synthetic message.' }, { subject: 'Keep it under 120 characters.' }],
  ] as const) {
    const refused = await app.call('POST', path, { token: op.token, body });
    assert.deepEqual([refused.status, refused.body.fieldErrors], [400, errors], `${path} ${JSON.stringify(refused.body)}`);
  }
});

test('an unlabelled value is refused, because an amount with no type cannot be counted', async () => {
  const target = await byKey(op.token, 'ULO-1');
  await app.call('POST', `/api/work/items/${target.id}/claim`, { token: alex.token, body: {} });
  const res = await app.call('POST', `/api/work/items/${target.id}/actions`, { token: alex.token, body: { kind: 'worked', dollar_amount: 500 } });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /what kind of value/i);

  const unknownType = await app.call('POST', `/api/work/items/${target.id}/actions`, { token: alex.token, body: { kind: 'worked', dollar_amount: 500, dollar_type: 'invented' } });
  assert.equal(unknownType.status, 400);
  assert.match(unknownType.body.error, /not a value type this instance tracks/i);
  await app.call('POST', `/api/work/items/${target.id}/release`, { token: alex.token, body: {} });
});

test('a person cannot record work on a row they have not picked up', async () => {
  const target = await byKey(op.token, 'ULO-2');
  const claimed = await app.call('POST', `/api/work/items/${target.id}/claim`, { token: alex.token, body: {} });
  assert.equal(claimed.status, 200);
  const res = await app.call('POST', `/api/work/items/${target.id}/actions`, { token: bree.token, body: { kind: 'worked', note: 'not mine' } });
  assert.equal(res.status, 403);
  assert.match(res.body.error, /pick this work up/i);
  await app.call('POST', `/api/work/items/${target.id}/release`, { token: alex.token, body: {} });
});

test('every contributor is credited with their own work and never with each other’s', async () => {
  const target = await byKey(op.token, 'ULO-1');
  await app.call('POST', `/api/work/items/${target.id}/claim`, { token: alex.token, body: {} });
  await app.call('POST', `/api/work/items/${target.id}/actions`, { token: alex.token, body: { kind: 'contacted', note: 'Asked the vendor for the document.' } });
  await app.call('POST', `/api/work/items/${target.id}/release`, { token: alex.token, body: {} });
  await app.call('POST', `/api/work/items/${target.id}/claim`, { token: bree.token, body: {} });
  await app.call('POST', `/api/work/items/${target.id}/actions`, { token: bree.token, body: { kind: 'validated', note: 'Checked it against the contract.' } });
  await app.call('POST', `/api/work/items/${target.id}/actions`, { token: bree.token, body: { kind: 'resolved', note: 'Closed it out.' } });

  const detail = await app.call('GET', `/api/work/items/${target.id}`, { token: op.token });
  const contributors = detail.body.contributors as Array<Record<string, any>>;
  assert.equal(contributors.length, 2);
  const alexRow = contributors.find((c) => c.user_id === alex.id)!;
  const breeRow = contributors.find((c) => c.user_id === bree.id)!;
  assert.equal(alexRow.actions, 1);
  assert.equal(breeRow.actions, 2);
  assert.equal(detail.body.item.state, 'resolved');
});

test('a work item never reaches someone outside its unit', async () => {
  const list = await app.call('GET', '/api/work/items', { token: outsider.token });
  assert.equal(list.status, 200);
  assert.equal(list.body.total, 0);
  const target = await byKey(op.token, 'ULO-1');
  const peek = await app.call('GET', `/api/work/items/${target.id}`, { token: outsider.token });
  assert.equal(peek.status, 403);
  const grab = await app.call('POST', `/api/work/items/${target.id}/claim`, { token: outsider.token, body: {} });
  assert.equal(grab.status, 403);
});

test('the workbench sorts and filters on the server, with rows without a date last', async () => {
  const byDue = await app.call('GET', '/api/work/items?unit_id=G8&sort=due_date&direction=asc', { token: op.token });
  const dates = byDue.body.items.map((i: any) => i.due_date);
  assert.deepEqual(dates, [...dates].sort((a, b) => (a === null ? 1 : b === null ? -1 : String(a).localeCompare(String(b)))));

  const search = await app.call('GET', '/api/work/items?unit_id=G8&q=second', { token: op.token });
  assert.equal(search.body.total, 1);
  assert.equal(search.body.items[0].natural_key, 'ULO-2');

  const resolved = await app.call('GET', '/api/work/items?unit_id=G8&state=resolved', { token: op.token });
  assert.ok(resolved.body.items.every((i: any) => i.state === 'resolved'));

  const paged = await app.call('GET', '/api/work/items?unit_id=G8&limit=1&offset=1', { token: op.token });
  assert.equal(paged.body.items.length, 1);
  assert.equal(paged.body.total, 2, 'the total describes the whole result, not the page');
});

test('the Stage column sorts in the order a case lives, and what the reader holds is counted across every page', async () => {
  // Its own instance, so both cases start open whatever the tests above did to theirs.
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    let casey = await fresh.register('casey');
    await enroll(fresh, owner.token, 'G8', casey.id);
    casey = { ...casey, token: (await fresh.login('casey')).body.token };
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(CSV), headers: { 'content-type': 'text/csv', 'x-filename': 'work.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...PLAN, source_file_id: source.body.id } });
    const keys = async (query: string, token = owner.token) => {
      const res = await fresh.call('GET', `/api/work/items?unit_id=G8&${query}`, { token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body as { total: number; held_by_me: number; items: Array<{ id: string; version: number; natural_key: string }> };
    };
    const ulo2 = (await keys('')).items.find((i) => i.natural_key === 'ULO-2')!;
    const claimed = await fresh.call('POST', `/api/work/items/${ulo2.id}/claim`, { token: owner.token, body: { version: ulo2.version } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));

    // By the alphabet "in_progress" comes before "open"; by the lifecycle a case not started comes before one being researched.
    assert.deepEqual((await keys('sort=state&direction=asc')).items.map((i) => i.natural_key), ['ULO-1', 'ULO-2']);
    assert.deepEqual((await keys('sort=state&direction=desc')).items.map((i) => i.natural_key), ['ULO-2', 'ULO-1']);
    assert.deepEqual((await keys('sort=stage&direction=asc')).items.map((i) => i.natural_key), ['ULO-1', 'ULO-2'], 'stage is the same order by its own name');

    const first = await keys('sort=state&direction=asc&limit=1');
    assert.deepEqual(first.items.map((i) => i.natural_key), ['ULO-1'], 'the page on screen holds none of the reader’s cases');
    assert.equal(first.total, 2);
    assert.equal(first.held_by_me, 1, 'the count reaches the case on the next page');
    assert.equal((await keys('limit=1', casey.token)).held_by_me, 0, 'somebody else holds none of them');
    assert.equal((await keys('q=first')).held_by_me, 0, 'the count follows the filters');
  } finally { await fresh.close(); }
});

test('a saved view is personal unless the author has the authority to share it', async () => {
  const mine = await app.call('POST', '/api/work/views', { token: alex.token, body: { name: 'My open cases', config: { state: 'open' } } });
  assert.equal(mine.status, 201, JSON.stringify(mine.body));

  const shareAttempt = await app.call('POST', '/api/work/views', { token: alex.token, body: { name: 'Team queue', unit_id: 'G8', shared: true, config: {} } });
  assert.equal(shareAttempt.status, 403);

  const asOwner = await app.call('POST', '/api/work/views', { token: op.token, body: { name: 'Team queue', unit_id: 'G8', shared: true, config: {} } });
  assert.equal(asOwner.status, 201);

  const seenByAlex = await app.call('GET', '/api/work/views', { token: alex.token });
  const names = seenByAlex.body.map((v: any) => v.name);
  assert.ok(names.includes('My open cases'));
  assert.ok(names.includes('Team queue'), 'a shared view reaches the unit');

  const seenByOutsider = await app.call('GET', '/api/work/views', { token: outsider.token });
  assert.deepEqual(seenByOutsider.body, []);
});

test('a leader can take back work someone else is holding, and a peer cannot', async () => {
  const target = await byKey(op.token, 'ULO-2');
  await app.call('POST', `/api/work/items/${target.id}/claim`, { token: alex.token, body: {} });
  const peer = await app.call('POST', `/api/work/items/${target.id}/release`, { token: bree.token, body: {} });
  assert.equal(peer.status, 403);
  const leader = await app.call('POST', `/api/work/items/${target.id}/release`, { token: op.token, body: {} });
  assert.equal(leader.status, 200, JSON.stringify(leader.body));
  assert.equal(leader.body.claimed_by, null);
});

let seq = 0;
async function freshRow(token: string, title = 'Clear a fresh obligation') {
  const key = `FRESH-${Date.now()}-${seq++}`;
  const csv = ['Document,Description,Due,Amount,Type', `${key},${title},2026-08-30,1500,deobligated`].join('\n');
  const source = await app.call('POST', '/api/work/sources', {
    token, raw: Buffer.from(csv),
    headers: { 'content-type': 'text/csv', 'x-filename': `${key}.csv`, 'x-unit-id': 'G8', 'x-visibility': 'unit' },
  });
  assert.equal(source.status, 201, JSON.stringify(source.body));
  const job = await app.call('POST', '/api/work/imports', { token, body: { ...PLAN, sheet_name: `${key}.csv`, source_file_id: source.body.id } });
  assert.equal(job.status, 201, JSON.stringify(job.body));
  return byKey(token, key);
}

test('a unit can let somebody work cases without letting them close one', async () => {
  const stripped = await app.call('PUT', '/api/org/roles/G8:marine', {
    token: op.token, body: { permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.CLAIM_WORK },
  });
  assert.equal(stripped.status, 200, JSON.stringify(stripped.body));
  const worker = (await app.login('alex')).body.token;
  const leader = (await app.login('bolger')).body.token;

  try {
    const row = await freshRow(leader, 'Clear the obligation nobody has touched');
    const claim = await app.call('POST', `/api/work/items/${row.id}/claim`, { token: worker, body: { version: row.version } });
    assert.equal(claim.status, 200, `claiming stays theirs: ${JSON.stringify(claim.body)}`);

    // Moving it along is execution, and stays with whoever holds it.
    const progress = await app.call('PATCH', `/api/work/items/${row.id}`, { token: worker, body: { state: 'waiting', version: claim.body.version } });
    assert.equal(progress.status, 200, JSON.stringify(progress.body));

    const close = await app.call('PATCH', `/api/work/items/${row.id}`, { token: worker, body: { state: 'resolved', version: progress.body.version } });
    assert.equal(close.status, 403, 'holding a case is not authority to close it');
    assert.match(close.body.error, /closing one out is not yours/i);

    const viaAction = await app.call('POST', `/api/work/items/${row.id}/actions`, {
      token: worker, body: { kind: 'resolved', note: 'Closing it out the back way.' },
    });
    assert.equal(viaAction.status, 403, 'recording a resolving action is not a way around RESOLVE_WORK');
    const after = await byKey(leader, row.natural_key);
    assert.notEqual(after.state, 'resolved', 'and the item did not move');

    // Somebody who holds RESOLVE_WORK can.
    const byLeader = await app.call('PATCH', `/api/work/items/${row.id}`, { token: leader, body: { state: 'resolved', version: progress.body.version } });
    assert.equal(byLeader.status, 200, JSON.stringify(byLeader.body));
    assert.equal(byLeader.body.state, 'resolved');
  } finally {
    await app.call('PUT', '/api/org/roles/G8:marine', {
      token: (await app.login('bolger')).body.token,
      body: { permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.CLAIM_WORK | PERMISSIONS.RESOLVE_WORK },
    });
    op.token = (await app.login('bolger')).body.token;
    alex.token = (await app.login('alex')).body.token;
    bree.token = (await app.login('bree')).body.token;
  }
});

test('work can be handed to somebody, and only to somebody who can already see it', async () => {
  const current = await freshRow(op.token, 'Chase the second endorsement');

  // Nobody holds it yet: a leader assigns it through the same hand-off a holder uses, note and all.
  const handed = await app.call('POST', `/api/work/items/${current.id}/handoff`, { token: op.token, body: { to_user_id: bree.id, note: 'Yours from here.', version: current.version } });
  assert.equal(handed.status, 200, JSON.stringify(handed.body));
  assert.equal(handed.body.claimed_by, bree.id, 'the case is now held by the person it was given to');

  const inbox = await app.call('GET', '/api/me/notifications', { token: bree.token });
  assert.ok((inbox.body.rows as Array<{ kind: string }>).some((n) => n.kind === 'work_assigned'), 'the recipient hears about it');

  const toStranger = await app.call('POST', `/api/work/items/${current.id}/handoff`, { token: op.token, body: { to_user_id: outsider.id, note: 'Over to you.', version: handed.body.version } });
  assert.equal(toStranger.status, 400);
  assert.match(toStranger.body.error, /cannot pick this work up/i);

  // And a plain member cannot hand work around at all.
  const byMember = await app.call('POST', `/api/work/items/${current.id}/handoff`, { token: alex.token, body: { to_user_id: alex.id, note: 'Taking this.', version: handed.body.version } });
  assert.equal(byMember.status, 403);
});

test('a value that came off an imported sheet is read-only, at every level', async () => {
  const row = await freshRow(op.token, 'Reconcile the imported figure');
  for (const [field, value] of [['title', 'Rewritten title'], ['reference', 'ULO-999'], ['due_date', '2027-01-01']] as const) {
    const res = await app.call('PATCH', `/api/work/items/${row.id}`, { token: op.token, body: { [field]: value, version: row.version } });
    assert.equal(res.status, 403, `${field} should be refused on an imported row`);
    assert.match(res.body.error, /imported sheet/i);
  }
  const after = await byKey(op.token, row.natural_key);
  assert.equal(after.reference, row.reference);
  assert.equal(after.title, row.title);
});

test('a row somebody typed in is theirs to correct, unlike one off a sheet', async () => {
  const made = await app.call('POST', '/api/work/items', {
    token: op.token,
    body: { unit_id: 'G8', title: 'Chase the missing signature', visibility: 'unit' },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.source_file_id, null, 'a typed row has no sheet behind it');

  const fixed = await app.call('PATCH', `/api/work/items/${made.body.id}`, {
    token: op.token, body: { title: 'Chase the missing signature (2nd endorsement)', version: made.body.version },
  });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.match(fixed.body.title, /2nd endorsement/);

  const byMember = await app.call('PATCH', `/api/work/items/${made.body.id}`, {
    token: alex.token, body: { title: 'Something else entirely', version: fixed.body.version },
  });
  assert.equal(byMember.status, 403);
});

test('a project holds typed work and imported work in one list', async () => {
  const project = await app.call('POST', '/api/records/projects', {
    token: op.token, body: { name: 'October reconciliation', visibility: 'unit' },
  });
  assert.equal(project.status, 201, JSON.stringify(project.body));

  const typed = await app.call('POST', '/api/work/items', {
    token: op.token,
    body: { unit_id: 'G8', title: 'Ring the comptroller about the mismatch', project_id: project.body.id, visibility: 'unit' },
  });
  assert.equal(typed.status, 201, JSON.stringify(typed.body));
  assert.equal(typed.body.project_id, project.body.id);

  const imported = await freshRow(op.token, 'Clear the obligation from the sheet');
  const filed = await app.call('PATCH', `/api/work/items/${imported.id}`, {
    token: op.token, body: { project_id: project.body.id, version: imported.version },
  });
  assert.equal(filed.status, 200, JSON.stringify(filed.body));

  const listed = await app.call('GET', `/api/work/items?unit_id=G8&project_id=${project.body.id}`, { token: op.token });
  assert.equal(listed.status, 200);
  const titles = (listed.body.items as Array<{ title: string }>).map((i) => i.title).sort();
  assert.equal(titles.length, 2, 'both kinds of work are in the project’s list');
  assert.ok(titles.some((t) => /comptroller/.test(t)), 'the typed one');
  assert.ok(titles.some((t) => /from the sheet/.test(t)), 'the imported one');
});

test('work cannot be filed under a project the caller cannot reach', async () => {
  const secret = await app.call('POST', '/api/records/projects', { token: alex.token, body: { name: 'Alex private project', visibility: 'private' } });
  assert.equal(secret.status, 201, JSON.stringify(secret.body));
  const attempt = await app.call('POST', '/api/work/items', {
    token: bree.token, body: { unit_id: 'G8', title: 'Sneak into their project', project_id: secret.body.id, visibility: 'unit' },
  });
  assert.ok(attempt.status === 403 || attempt.status === 400, `expected refusal, got ${attempt.status}`);
});

test('a claim nobody touches goes back on the queue by itself', async () => {
  const { releaseStaleClaims } = await import('../../server/services/work.ts');
  const free = await freshRow(op.token, 'Sit on this one over the weekend');
  const held = await app.call('POST', `/api/work/items/${free.id}/claim`, { token: alex.token, body: { version: free.version } });
  assert.equal(held.status, 200, JSON.stringify(held.body));

  assert.equal(releaseStaleClaims(app.ctx, 72), 0, 'a fresh claim is not stale');

  const old = new Date(Date.now() - 100 * 3_600_000).toISOString();
  app.ctx.db.prepare('UPDATE work_items SET claimed_at = ?, updated_at = ? WHERE id = ?').run(old, old, free.id);

  assert.equal(releaseStaleClaims(app.ctx, 72), 1, 'a claim older than the window is given up');
  const after = await byKey(op.token, free.natural_key);
  assert.equal(after.claimed_by, null, 'the row is back on the queue');
  assert.equal(after.state, 'open');
});

test('purging a project detaches the work filed under it instead of failing forever', async () => {
  const { purgeDeleted } = await import('../../server/services/records.ts');
  const project = await app.call('POST', '/api/records/projects', { token: op.token, body: { name: 'Doomed project', visibility: 'unit' } });
  assert.equal(project.status, 201, JSON.stringify(project.body));

  const item = await app.call('POST', '/api/work/items', {
    token: op.token, body: { unit_id: 'G8', title: 'Filed under a project about to go', project_id: project.body.id, visibility: 'unit' },
  });
  assert.equal(item.status, 201, JSON.stringify(item.body));

  // Delete it and backdate the deletion past the retention cutoff.
  assert.equal((await app.call('DELETE', `/api/records/projects/${project.body.id}`, { token: op.token })).status, 200);
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
  app.ctx.db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').run(old, project.body.id);

  const result = purgeDeleted(app.ctx, 30);
  assert.ok(result.records >= 1, 'the project was actually purged');
  assert.equal(app.ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(project.body.id), undefined);

  const survivor = app.ctx.db.prepare('SELECT project_id FROM work_items WHERE id = ?').get(item.body.id) as { project_id: string | null } | undefined;
  assert.ok(survivor, 'the work item is still there');
  assert.equal(survivor!.project_id, null, 'and no longer points at a project that is gone');
});
