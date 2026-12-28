import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';

// Deleting work: a case leaves the queue and its page at once, can be restored for 30 days, and only whoever brought it in, or
// may reassign work in its unit, can delete it: every Marine may close work, so closing is not enough. Clearing the queue
// deletes every case the reader may delete.

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let avery: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  avery = await app.register('avery');
  await enroll(app, op.token, 'G8', avery.id);
  avery.token = (await app.login('avery')).body.token;
});
after(async () => { await app.close(); });

const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const get = (token: string, path: string) => app.call('GET', path, { token });
const listed = async (token: string) => ((await get(token, '/api/work/items?unit_id=G8')).body.items as Array<{ id: string }>).map((i) => i.id);

async function makeCase(reference: string) {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: `Synthetic delete check ${reference}`, reference });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id as string;
}

test('a deleted case leaves the queue and its page, is listed as deleted, and comes back on restore', async () => {
  const id = await makeCase('DEL-1');
  const gone = await post(op.token, '/api/work/items/delete', { ids: [id] });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.deepEqual(gone.body, { deleted: [id], refused: [] });
  assert.equal((await get(op.token, `/api/work/items/${id}`)).status, 404);
  assert.ok(!(await listed(op.token)).includes(id));
  const deleted = (await get(op.token, '/api/work/deleted')).body.items as Array<{ id: string; restorable_until: string }>;
  assert.ok(deleted.some((d) => d.id === id && Date.parse(d.restorable_until) > Date.now()));

  const back = await post(op.token, `/api/work/items/${id}/restore`);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal((await get(op.token, `/api/work/items/${id}`)).status, 200);
  assert.ok((await listed(op.token)).includes(id));
  const trail = app.ctx.db.prepare("SELECT action FROM audit_log WHERE entity_id = ? AND action IN ('work_deleted', 'work_restored') ORDER BY seq").all(id) as Array<{ action: string }>;
  assert.deepEqual(trail.map((t) => t.action), ['work_deleted', 'work_restored']);
});

test('a Marine who may close work, but did not bring this case in, cannot delete it, and is told why', async () => {
  const id = await makeCase('DEL-2');
  const refused = await post(avery.token, '/api/work/items/delete', { ids: [id] });
  assert.equal(refused.status, 200, JSON.stringify(refused.body));
  assert.deepEqual(refused.body.deleted, []);
  assert.equal(refused.body.refused[0].reason, 'Deleting it is not yours to do.');
  assert.equal((await get(op.token, `/api/work/items/${id}`)).status, 200, 'the case is untouched');
  // A case they brought in themselves (their own, not the unit's) is theirs to delete.
  const own = await post(avery.token, '/api/work/items', { unit_id: 'G8', visibility: 'private', title: 'Synthetic delete check DEL-2b', reference: 'DEL-2b' });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  assert.deepEqual((await post(avery.token, '/api/work/items/delete', { ids: [own.body.id] })).body.deleted, [own.body.id]);
});

test('a case deleted more than 30 days ago cannot be restored', async () => {
  const id = await makeCase('DEL-3');
  await post(op.token, '/api/work/items/delete', { ids: [id] });
  app.ctx.db.prepare('UPDATE work_items SET deleted_at = ? WHERE id = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString(), id);
  const late = await post(op.token, `/api/work/items/${id}/restore`);
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.ok(!((await get(op.token, '/api/work/deleted')).body.items as Array<{ id: string }>).some((d) => d.id === id), 'past the undo, it is not offered');
});

/** Imports a one-row sheet as the signed-in operator and returns the live case it made for DOC-1. */
async function importDoc(visibility: 'private' | 'unit') {
  const source = await app.call('POST', '/api/work/sources', {
    token: op.token, raw: Buffer.from('Document,Description\nDOC-1,Synthetic sheet row\n'),
    headers: { 'content-type': 'text/csv', 'x-filename': 'work.csv', 'x-unit-id': 'G8', 'x-visibility': visibility },
  });
  assert.equal(source.status, 201, JSON.stringify(source.body));
  const job = await post(op.token, '/api/work/imports', {
    source_file_id: source.body.id, sheet_name: 'work.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility,
    mapping: { Document: 'reference', Description: 'title' },
  });
  assert.equal(job.status, 201, JSON.stringify(job.body));
  const live = liveDocs(visibility);
  assert.equal(live.length, 1, 'the sheet row is one live case');
  return live[0];
}
const liveDocs = (visibility: 'private' | 'unit') =>
  (app.ctx.db.prepare("SELECT id FROM work_items WHERE owner_id = ? AND visibility = ? AND natural_key = 'DOC-1' AND deleted_at IS NULL").all(op.id, visibility) as Array<{ id: string }>).map((r) => r.id);

for (const visibility of ['unit', 'private'] as const) {
  test(`a deleted ${visibility} sheet row is not restored beside the case its sheet made again`, async () => {
    const first = await importDoc(visibility);
    assert.deepEqual((await post(op.token, '/api/work/items/delete', { ids: [first] })).body.deleted, [first]);
    const second = await importDoc(visibility);
    assert.notEqual(second, first);

    const refused = await post(op.token, `/api/work/items/${first}/restore`);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.code, 'duplicate');
    const several = await post(op.token, '/api/work/items/restore', { ids: [first] });
    assert.deepEqual(several.body.restored, [], JSON.stringify(several.body));
    assert.match(several.body.refused[0].reason, /in the queue again as another document/);
    assert.deepEqual(liveDocs(visibility), [second], 'one sheet row stays one live case');

    // With the newer one deleted, the first comes back, as the refusal says.
    await post(op.token, '/api/work/items/delete', { ids: [second] });
    assert.equal((await post(op.token, `/api/work/items/${first}/restore`)).status, 200);
    assert.deepEqual(liveDocs(visibility), [first]);
  });
}

test('clearing the queue deletes every case the reader may delete', async () => {
  const ids = [await makeCase('DEL-4'), await makeCase('DEL-5'), await makeCase('DEL-6')];
  const cleared = await post(op.token, '/api/work/items/delete', { all: true });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  for (const id of ids) assert.ok(cleared.body.deleted.includes(id));
  assert.deepEqual(await listed(op.token), []);
});

test('a delete names its cases or asks for all, never neither', async () => {
  assert.equal((await post(op.token, '/api/work/items/delete', {})).status, 400);
  assert.equal((await post(op.token, '/api/work/items/delete', { ids: [] })).status, 400);
});

test('with VANTAGE_CLOSE_WITHOUT_PROOF, procedure work closes without its outcome verified; without it, it does not', async () => {
  const { UMT_2WAY } = await import('../../shared/procedures.ts');
  const make = async (on: TestApp, token: string, reference: string) => {
    const made = await on.call('POST', '/api/work/items', { token, body: { unit_id: 'G8', title: '2-Way UMT', reference } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    await on.call('POST', `/api/work/items/${made.body.id}/procedure`, { token, body: { key: UMT_2WAY.key } });
    await on.call('POST', `/api/work/items/${made.body.id}/claim`, { token, body: {} });
    return made.body.id as string;
  };
  const strict = await make(app, op.token, 'PROOF-1');
  const refused = await app.call('POST', `/api/work/items/${strict}/stage`, { token: op.token, body: { stage: 'resolved' } });
  assert.equal(refused.status, 409, 'by default the outcome is verified first');

  const easy = await startApp({ VANTAGE_CLOSE_WITHOUT_PROOF: 'true' });
  try {
    const owner = await easy.setupOperator();
    const id = await make(easy, owner.token, 'PROOF-2');
    const view = await easy.call('GET', `/api/work/items/${id}`, { token: owner.token });
    assert.equal(view.body.case.resolution.proof_required, false);
    const closed = await easy.call('POST', `/api/work/items/${id}/stage`, { token: owner.token, body: { stage: 'resolved' } });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.stage, 'resolved');
  } finally { await easy.close(); }
});

test('deleted work a person can restore is listed however much others have deleted since', async () => {
  const other = await app.register('outsider');
  const others = (await app.login('outsider')).body.token as string;
  const deletedFor = async (token: string) => {
    const res = await get(token, '/api/work/deleted');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body as { items: Array<{ id: string }>; total: number };
  };
  const listedDeleted = async (token: string) => (await deletedFor(token)).items.map((d) => d.id);
  const theirs = await makeCase('DEL-7');
  // The Marine brought it in, so the leader may restore it as work of the unit, not as its owner.
  app.ctx.db.prepare('UPDATE work_items SET owner_id = ? WHERE id = ?').run(avery.id, theirs);
  const own = (await post(avery.token, '/api/work/items', { unit_id: 'G8', visibility: 'private', title: 'Synthetic delete check DEL-8', reference: 'DEL-8' })).body.id as string;
  assert.deepEqual((await post(op.token, '/api/work/items/delete', { ids: [theirs] })).body.deleted, [theirs]);
  assert.deepEqual((await post(avery.token, '/api/work/items/delete', { ids: [own] })).body.deleted, [own]);

  // A queue of 1,000 cleared a minute later: one person's private work first, then a unit's shared work.
  const later = new Date(Date.now() + 60_000).toISOString();
  const cleared = (prefix: string, ownerId: string, visibility: string, unitId: string | null) => {
    const add = app.ctx.db.prepare(`INSERT INTO work_items (id, unit_id, owner_id, visibility, natural_key, row_hash, title, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'x', 'Synthetic cleared row', ?, ?, ?)`);
    app.ctx.db.transaction(() => { for (let i = 0; i < 1000; i++) add.run(`${prefix}-${i}`, unitId, ownerId, visibility, `${prefix}-${i}`, later, later, later); })();
  };
  cleared('elsewhere', other.id, 'private', null);
  const leader = await listedDeleted(op.token);
  assert.ok(leader.includes(theirs), 'another person clearing a queue does not hide the document the leader deleted');
  assert.ok(!leader.some((id) => id.startsWith('elsewhere-')), 'and none of theirs is shown');
  // Someone in no unit still gets their own list, up to its cap.
  const capped = await deletedFor(others);
  assert.equal(capped.items.length, 500);
  assert.equal(capped.total, 1000, 'and is told how many there are in all');

  // The unit's own shared work, which this Marine may not restore, does not hide theirs either.
  cleared('shared', op.id, 'unit', 'G8');
  const marine = await deletedFor(avery.token);
  assert.deepEqual(marine.items.map((d) => d.id).filter((id) => id === own || id.startsWith('shared-')), [own]);
  assert.equal(marine.total, marine.items.length, 'and none of it is counted');
});
