import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';

/**
 * What a delete or a close ends comes back when it is taken back. Restoring a deleted record or case opens again the
 * requests its deletion closed, and the Undo of a close does the same for that close. Whoever held open work that was
 * deleted is told, once however many cases went, and is not left with that news once all of it is back. Clear queue says
 * what it would take before it takes it.
 */

type Who = { token: string; id: string };
let app: TestApp;
/** Leads G-8. */
let op: Who;
/** An SNCO of G-8: asks the questions here. */
let sato: Who;
/** A Marine of G-8 with no role: holds the work. */
let mills: Who;

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  sato = await app.register('sato', { first_name: 'Kei', last_name: 'Sato', rank_id: 'SSgt' });
  mills = await app.register('mills', { first_name: 'Ada', last_name: 'Mills', rank_id: 'LCpl' });
  await enroll(app, op.token, 'G8', sato.id, 'snco');
  await enroll(app, op.token, 'G8', mills.id);
  sato.token = (await app.login('sato')).body.token;
  mills.token = (await app.login('mills')).body.token;
});
after(async () => { await app.close(); });

const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const ok = <T extends { status: number; body: any }>(res: T, status = 200) => { assert.equal(res.status, status, JSON.stringify(res.body)); return res.body; };
const request = (id: string) => app.ctx.db.prepare('SELECT state, closed_at, closed_by FROM comments WHERE id = ?').get(id) as { state: string; closed_at: string | null; closed_by: string | null };
const item = (id: string) => app.ctx.db.prepare('SELECT * FROM work_items WHERE id = ?').get(id) as Record<string, any>;
const notices = (userId: string) => app.ctx.db.prepare('SELECT id, kind, title, dedupe_key, read_at, entity_id FROM notifications WHERE user_id = ? ORDER BY created_at, id').all(userId) as Array<{ id: string; kind: string; title: string; dedupe_key: string | null; read_at: string | null; entity_id: string | null }>;
const told = (userId: string, title: RegExp) => notices(userId).filter((n) => title.test(n.title));
const asks = (userId: string, requestId: string) => notices(userId).filter((n) => n.dedupe_key === `request:${requestId}`);
const audited = (entityId: string, action: string) => app.ctx.db.prepare('SELECT detail FROM audit_log WHERE entity_id = ? AND action = ? ORDER BY seq').all(entityId, action) as Array<{ detail: string | null }>;

let made = 0;
async function unitCase(holder?: Who) {
  made += 1;
  const c = ok(await post(op.token, '/api/work/items', { unit_id: 'G8', title: `Synthetic take-back check ${made}`, reference: `TB-${made}`, visibility: 'unit' }), 201) as { id: string };
  if (holder) ok(await post(holder.token, `/api/work/items/${c.id}/claim`, {}));
  return c.id;
}
const stage = (token: string, id: string, body: Record<string, unknown>) => post(token, `/api/work/items/${id}/stage`, { version: item(id).version, ...body });

test('restoring a deleted record opens again the question its deletion closed, and leaves an answered one answered', async () => {
  const task = ok(await post(sato.token, '/api/records/tasks', { title: 'Reconcile batch 1', visibility: 'unit', unit_id: 'G8' }), 201) as { id: string };
  const base = `/api/records/tasks/${task.id}`;
  const question = ok(await post(sato.token, `${base}/requests`, { kind: 'clarification_request', addressee_id: op.id, body: 'Is this one still needed?' }), 201) as { id: string };
  const review = ok(await post(sato.token, `${base}/requests`, { kind: 'review_request', addressee_id: op.id, body: 'Check the total, please.' }), 201) as { id: string };
  ok(await post(op.token, `${base}/requests/${review.id}/answer`, { outcome: 'looks_right' }));
  assert.equal(asks(op.id, question.id).length, 1);

  ok(await app.call('DELETE', base, { token: sato.token }));
  assert.equal(request(question.id).state, 'closed');
  assert.equal(asks(op.id, question.id).length, 0, 'the unread notice of it is taken back');

  ok(await post(sato.token, `${base}/restore`));
  assert.deepEqual(request(question.id), { state: 'open', closed_at: null, closed_by: null });
  assert.equal(asks(op.id, question.id).length, 1, 'the person asked is asked again');
  assert.equal(request(review.id).state, 'looks_right', 'what was answered stays answered');
  assert.match(String(audited(task.id, 'request_reopened')[0]?.detail), new RegExp(`^1 reopened with its workflow: comment ${question.id}$`));
  // It can be answered again.
  ok(await post(op.token, `${base}/requests/${question.id}/answer`, { body: 'Yes, keep it.' }));
  assert.equal(request(question.id).state, 'answered');
});

test('restoring a deleted case opens again the question its deletion closed', async () => {
  const id = await unitCase();
  const question = ok(await post(sato.token, `/api/work/items/${id}/requests`, { kind: 'clarification_request', addressee_id: op.id, body: 'Which mod is the total from?' }), 201) as { id: string };
  // A notice already read stays where it is: the question comes back without a second one.
  app.ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND dedupe_key = ?').run(new Date().toISOString(), op.id, `request:${question.id}`);

  ok(await post(sato.token, '/api/work/items/delete', { ids: [id] }));
  assert.equal(request(question.id).state, 'closed');
  ok(await post(sato.token, '/api/work/items/restore', { ids: [id] }));
  assert.equal(request(question.id).state, 'open');
  assert.equal(asks(op.id, question.id).length, 1);
  const mine = ok(await get(op.token, '/api/me/requests')) as { asked_of_you: Array<{ id: string }> };
  assert.ok(mine.asked_of_you.some((r) => r.id === question.id), 'it is asked of them again');
});

test('whoever held open work that was deleted is told once, and not left with the news once all of it is back', async () => {
  const ids = [await unitCase(mills), await unitCase(mills), await unitCase(mills)];
  const before = told(mills.id, /deleted/).length;
  ok(await post(op.token, '/api/work/items/delete', { ids }));
  const news = told(mills.id, /deleted/).slice(before);
  assert.deepEqual(news.map((n) => n.title), ['Evan Bolger deleted 3 documents you held']);
  assert.equal(news[0].kind, 'work_moved');
  assert.equal(news[0].entity_id, null, 'it names no case: a deleted document cannot be opened');

  // Two of the three come back: the news still stands for the third.
  ok(await post(op.token, '/api/work/items/restore', { ids: ids.slice(0, 2) }));
  assert.equal(told(mills.id, /deleted 3 documents/).length, 1);
  // The last one back, and the news they had not read is gone.
  ok(await post(op.token, '/api/work/items/restore', { ids: ids.slice(2) }));
  assert.equal(told(mills.id, /deleted 3 documents/).length, 0);
  assert.equal(told(mills.id, /restored/).length, 0, 'nobody is told about what they never heard went');
  for (const id of ids) assert.equal(item(id).claimed_by, mills.id, 'each is back in the same hands');
});

test('a holder who had read that their work was deleted is told when it is back', async () => {
  const id = await unitCase(mills);
  ok(await post(op.token, '/api/work/items/delete', { ids: [id] }));
  const news = told(mills.id, /deleted a document you held/);
  assert.equal(news.length, 1);
  app.ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(new Date().toISOString(), news[0].id);
  ok(await post(op.token, `/api/work/items/${id}/restore`));
  assert.deepEqual(told(mills.id, /restored/).map((n) => n.title), ['Evan Bolger restored the work you held']);
});

test('nobody is told about their own deletion, or about closed work that went', async () => {
  const own = await unitCase(mills);
  const closed = await unitCase(mills);
  ok(await stage(mills.token, closed, { stage: 'resolved' }));
  const before = notices(mills.id).length;
  // Mills brought neither case in, so cannot delete them; the leader deletes the closed one.
  ok(await post(op.token, '/api/work/items/delete', { ids: [closed] }));
  assert.equal(notices(mills.id).length, before, 'closed work is nobody’s open work');
  // A case the leader holds, deleted by the leader.
  const mine = await unitCase(op);
  const leaderBefore = notices(op.id).length;
  ok(await post(op.token, '/api/work/items/delete', { ids: [mine, own] }));
  assert.equal(notices(op.id).length, leaderBefore);
  assert.equal(told(mills.id, /deleted a document you held/).length >= 1, true);
});

test('Clear queue says what it would take before it takes it: how many, how many closed, and whose open work', async () => {
  // Start from an empty queue, so the counts are this test's own.
  ok(await post(op.token, '/api/work/items/delete', { all: true }));
  const held = [await unitCase(mills), await unitCase(mills)];
  const satos = await unitCase(sato);
  const unheld = await unitCase();
  const done = await unitCase(mills);
  ok(await stage(mills.token, done, { stage: 'resolved' }));
  const privateToMills = ok(await post(mills.token, '/api/work/items', { title: 'Synthetic take-back check, private', reference: 'TB-PRIVATE', visibility: 'private' }), 201) as { id: string };

  const leader = ok(await get(op.token, '/api/work/clearable'));
  assert.deepEqual(leader, {
    count: 5, closed: 1, kept: 0,
    held_by_others: [{ user_id: mills.id, name: 'LCpl Ada Mills', count: 2 }, { user_id: sato.id, name: 'SSgt Kei Sato', count: 1 }],
  });
  // A Marine with no role sees the unit's cases and may delete only what she brought in herself.
  const marine = ok(await get(mills.token, '/api/work/clearable'));
  assert.deepEqual(marine, { count: 1, closed: 0, kept: 5, held_by_others: [] });
  // Asking changes nothing.
  for (const id of [...held, satos, unheld, done, privateToMills.id]) assert.equal(item(id).deleted_at, null);

  // And it is what clearing then takes.
  const cleared = ok(await post(op.token, '/api/work/items/delete', { all: true })) as { deleted: string[] };
  assert.deepEqual([...cleared.deleted].sort(), [...held, satos, unheld, done].sort());
  assert.equal(told(mills.id, /deleted 2 documents you held/).length, 1);
  assert.equal(told(sato.id, /deleted a document you held/).length, 1);
  assert.equal((await get(sato.token, '/api/work/clearable')).status, 200);
});

test('the Undo of a close takes it back whole: its question is open again and its holder is not told', async () => {
  const id = await unitCase(mills);
  const question = ok(await post(sato.token, `/api/work/items/${id}/requests`, { kind: 'clarification_request', addressee_id: mills.id, body: 'Is the amount the award total?' }), 201) as { id: string };
  const from = item(id).stage as string;
  ok(await stage(op.token, id, { stage: 'resolved' }));
  assert.equal(request(question.id).state, 'closed');
  assert.equal(told(mills.id, /marked work you held resolved/).length, 1);
  assert.equal(asks(mills.id, question.id).length, 0);

  const undone = ok(await stage(op.token, id, { stage: from, undo: true }));
  assert.equal(undone.stage, from);
  assert.equal(request(question.id).state, 'open');
  assert.equal(asks(mills.id, question.id).length, 1, 'the person asked is asked again');
  assert.equal(told(mills.id, /marked work you held resolved/).length, 0, 'the news they had not read is gone');
  assert.equal(audited(id, 'work_reopened').at(-1)?.detail, `${from}; close undone`);
  assert.equal(item(id).claimed_by, mills.id);
});

test('the Undo of a close takes back its credit too, and only that close’s', async () => {
  const id = await unitCase(op);
  const from = item(id).stage as string;
  const credit = async () => {
    const [mine, unit, page] = [ok(await get(op.token, '/api/record/summary')), ok(await get(op.token, '/api/work/workload?unit_id=G8')), ok(await get(op.token, `/api/work/items/${id}`))];
    return {
      mine: mine.contributions.resolved_work, unit: unit.section.resolved, member: unit.members.find((m: any) => m.id === op.id).resolved_work,
      listed: ok(await get(op.token, '/api/record/contributions')).rows.some((c: any) => c.item.id === id),
      onDocument: page.case.contributors.find((c: any) => c.user_id === op.id)?.resolved ?? 0,
    };
  };
  const before = await credit();
  ok(await stage(op.token, id, { stage: 'resolved' }));
  assert.deepEqual(await credit(), { mine: before.mine + 1, unit: before.unit + 1, member: before.member + 1, listed: true, onDocument: 1 });
  ok(await stage(op.token, id, { stage: from, undo: true }));
  assert.deepEqual(await credit(), before, 'as it was before the slip');

  // Resolved and reopened by hand, then closed as Not applicable and that close undone: the resolution was not undone.
  ok(await stage(op.token, id, { stage: 'resolved' }));
  ok(await stage(op.token, id, { stage: from }));
  const kept = await credit();
  assert.equal(kept.mine, before.mine + 1, 'a reopening by hand leaves the credit alone');
  ok(await stage(op.token, id, { stage: 'not_applicable' }));
  ok(await stage(op.token, id, { stage: from, undo: true }));
  assert.deepEqual(await credit(), kept);
  assert.equal(audited(id, 'work_reopened').at(-1)?.detail, `${from}; close undone`);
});

test('a reopening that is not an undo, or is somebody else’s, or goes to another stage, leaves the closed question closed', async () => {
  const plain = await unitCase(mills);
  const q1 = ok(await post(sato.token, `/api/work/items/${plain}/requests`, { kind: 'clarification_request', addressee_id: mills.id, body: 'Still open?' }), 201) as { id: string };
  const from = item(plain).stage as string;
  ok(await stage(op.token, plain, { stage: 'resolved' }));
  ok(await stage(op.token, plain, { stage: from }));
  assert.equal(request(q1.id).state, 'closed', 'a plain reopening is a new decision');

  const others = await unitCase(mills);
  const q2 = ok(await post(sato.token, `/api/work/items/${others}/requests`, { kind: 'clarification_request', addressee_id: mills.id, body: 'Still open?' }), 201) as { id: string };
  ok(await stage(op.token, others, { stage: 'resolved' }));
  ok(await stage(sato.token, others, { stage: from, undo: true }));
  assert.equal(request(q2.id).state, 'closed', 'only whoever closed it undoes the close');

  const elsewhere = await unitCase(mills);
  const q3 = ok(await post(sato.token, `/api/work/items/${elsewhere}/requests`, { kind: 'clarification_request', addressee_id: mills.id, body: 'Still open?' }), 201) as { id: string };
  ok(await stage(op.token, elsewhere, { stage: 'resolved' }));
  const other = from === 'researching' ? 'ready_for_action' : 'researching';
  ok(await stage(op.token, elsewhere, { stage: other, undo: true }));
  assert.equal(request(q3.id).state, 'closed', 'an undo goes back to where the document was');
});

test('the Undo of a close is for moments after it: later, the reopening is a plain one', async (t) => {
  const id = await unitCase(mills);
  const question = ok(await post(sato.token, `/api/work/items/${id}/requests`, { kind: 'clarification_request', addressee_id: mills.id, body: 'Still open?' }), 201) as { id: string };
  const from = item(id).stage as string;
  ok(await stage(op.token, id, { stage: 'resolved' }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 60_000 });
  try {
    ok(await stage(op.token, id, { stage: from, undo: true }));
  } finally { t.mock.timers.reset(); }
  assert.equal(item(id).stage, from, 'the document is reopened all the same');
  assert.equal(request(question.id).state, 'closed');
});

test('a case that was waiting when it was closed has waited since when it did, once the close is undone', async () => {
  const id = await unitCase(mills);
  ok(await stage(mills.token, id, { stage: 'waiting', waiting_category: 'approval' }));
  const since = '2026-12-01T15:00:00.000Z';
  app.ctx.db.prepare('UPDATE work_items SET waiting_since = ? WHERE id = ?').run(since, id);
  ok(await stage(op.token, id, { stage: 'resolved' }));
  assert.equal(item(id).waiting_since, null);
  const undone = ok(await stage(op.token, id, { stage: 'waiting', waiting_category: 'approval', undo: true }));
  assert.equal(undone.stage, 'waiting');
  assert.equal(item(id).waiting_category, 'approval');
  assert.equal(item(id).waiting_since, since);
});

test('a person who may not open a case is refused before the body is read, so the answer names none of its fields', async () => {
  const outsider = await app.register('outsider', { first_name: 'Lee', last_name: 'Ortiz', rank_id: 'Cpl' });
  const id = await unitCase();
  for (const path of ['stage', 'handoff', 'entries']) {
    // An empty body would have been answered with the fields it lacks; now the case is unavailable first.
    const res = await post(outsider.token, `/api/work/items/${id}/${path}`, {});
    assert.equal(res.status, 403, `${path}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.fieldErrors, undefined, path);
    assert.doesNotMatch(JSON.stringify(res.body), /stage|version|to_user_id|kind/, path);
  }
  // Someone who may open it still hears what is wrong with the body.
  const own = await post(op.token, `/api/work/items/${id}/stage`, {});
  assert.equal(own.status, 400, JSON.stringify(own.body));
});

/** A Marine of G-8 for one test, who leaves it part way through. */
async function passingThrough(username: string): Promise<Who> {
  const who = await app.register(username, { first_name: 'Lee', last_name: 'Ortiz', rank_id: 'Cpl' }) as Who;
  await enroll(app, op.token, 'G8', who.id);
  who.token = (await app.login(username)).body.token;
  return who;
}
const leave = async (who: Who) => ok(await app.call('DELETE', `/api/org/units/G8/members/${who.id}`, { token: op.token }));
const lapses = (id: string) => (app.ctx.db.prepare("SELECT actor_id, subject_id, body FROM work_events WHERE work_item_id = ? AND kind = 'claim_expired' ORDER BY created_at, id").all(id) as Array<{ actor_id: string | null; subject_id: string | null; body: string }>)
  .map((e) => ({ ...e, body: JSON.parse(e.body) as Record<string, unknown> }));

test('a case restored after its holder left the unit comes back open to claim', async () => {
  const leaver = await passingThrough('leaver-case');
  const [unread, read, waiting] = [await unitCase(leaver), await unitCase(leaver), await unitCase(leaver)];
  ok(await stage(leaver.token, waiting, { stage: 'waiting', waiting_category: 'approval' }));
  ok(await post(op.token, '/api/work/items/delete', { ids: [unread, waiting] }));
  ok(await post(op.token, '/api/work/items/delete', { ids: [read] }));
  const news = told(leaver.id, /deleted a document you held/);
  assert.equal(news.length, 1);
  app.ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(new Date().toISOString(), news[0].id);
  await leave(leaver);
  ok(await post(op.token, '/api/work/items/restore', { ids: [unread, waiting, read] }));

  for (const id of [unread, read]) {
    assert.equal(item(id).claimed_by, null, 'nobody who left holds it');
    assert.equal(item(id).claimed_at, null);
    assert.equal(item(id).state, 'open');
    assert.equal(item(id).stage, 'not_started');
    assert.deepEqual(lapses(id), [{ actor_id: op.id, subject_id: leaver.id, body: { reason: 'left_unit' } }]);
    assert.equal(audited(id, 'work_claim_released_on_departure').length, 1);
  }
  assert.equal(item(waiting).claimed_by, null);
  assert.equal(item(waiting).stage, 'waiting', 'what it waits on has not changed');
  assert.equal(told(leaver.id, /deleted 2 documents/).length, 0, 'the unread news is taken back');
  assert.equal(told(leaver.id, /restored/).length, 0, 'and they are not told that work they cannot open is back');
  ok(await post(mills.token, `/api/work/items/${unread}/claim`, {}));
  assert.equal(item(unread).claimed_by, mills.id);
});

test('a restored case stays with a holder who left and came back, and a closed one keeps who held it', async () => {
  const returned = await passingThrough('leaver-back');
  const id = await unitCase(returned);
  const closed = await unitCase(returned);
  ok(await stage(returned.token, closed, { stage: 'resolved' }));
  ok(await post(op.token, '/api/work/items/delete', { ids: [id, closed] }));
  await leave(returned);
  ok(await post(op.token, '/api/work/items/restore', { ids: [closed] }));
  assert.equal(item(closed).claimed_by, returned.id, 'nothing is waiting on a closed case');
  await enroll(app, op.token, 'G8', returned.id);
  ok(await post(op.token, '/api/work/items/restore', { ids: [id] }));
  assert.equal(item(id).claimed_by, returned.id);
  assert.deepEqual(lapses(id), []);
});

test('a task or goal restored after its assignee left the unit is assigned to nobody', async () => {
  const leaver = await passingThrough('leaver-task');
  const due = { period_start: '2026-10-01', period_end: '2026-12-31' };
  const task = ok(await post(sato.token, '/api/records/tasks', { title: 'Reconcile batch 2', visibility: 'unit', unit_id: 'G8', assignee_id: leaver.id }), 201) as { id: string };
  const goal = ok(await post(sato.token, '/api/records/goals', { title: 'Close the October batches', visibility: 'unit', unit_id: 'G8', target_value: 4, assignee_id: leaver.id, ...due }), 201) as { id: string };
  const kept = ok(await post(sato.token, '/api/records/tasks', { title: 'Reconcile batch 3', visibility: 'unit', unit_id: 'G8', assignee_id: mills.id }), 201) as { id: string };
  const paths = [`/api/records/tasks/${task.id}`, `/api/records/goals/${goal.id}`, `/api/records/tasks/${kept.id}`];
  for (const path of paths) ok(await app.call('DELETE', path, { token: sato.token }));
  await leave(leaver);
  const back = [];
  for (const path of paths) back.push(ok(await post(sato.token, `${path}/restore`)) as { assignee_id: string | null });
  assert.deepEqual(back.map((r) => r.assignee_id), [null, null, mills.id]);
  leaver.token = (await app.login('leaver-task')).body.token;
  for (const path of paths.slice(0, 2)) assert.equal((await get(leaver.token, path)).status, 403, 'it is no way back in');
});

test('a comment removed, or edited to name somebody no longer, takes back the unread notice that it named them', async () => {
  const task = ok(await post(sato.token, '/api/records/tasks', { title: 'Reconcile batch 4', visibility: 'unit', unit_id: 'G8', assignee_id: mills.id }), 201) as { id: string };
  const comments = `/api/records/tasks/${task.id}/comments`;
  const named = (commentId: string) => notices(mills.id).filter((n) => n.dedupe_key === `comment-mention:${commentId}:${mills.id}`);
  const say = async () => {
    const c = ok(await post(sato.token, comments, { body: '@mills please check the total.' }), 201) as { id: string };
    assert.equal(named(c.id).length, 1);
    return c.id;
  };

  const own = await say();
  ok(await app.call('DELETE', `${comments}/${own}`, { token: sato.token }));
  assert.equal(named(own).length, 0, 'its author removed it');

  const moderated = await say();
  ok(await app.call('DELETE', `${comments}/${moderated}`, { token: op.token }));
  assert.equal(named(moderated).length, 0, 'a leader removed it');

  const read = await say();
  app.ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(new Date().toISOString(), named(read)[0].id);
  ok(await app.call('DELETE', `${comments}/${read}`, { token: sato.token }));
  assert.equal(named(read).length, 1, 'one already read stays');

  const edited = await say();
  const reword = (body: string) => app.call('PUT', `${comments}/${edited}`, { token: sato.token, body: { body } });
  ok(await reword('@mills please check the total and the date.'));
  assert.equal(named(edited).length, 1, 'still named, still told once');
  ok(await reword('Please check the total.'));
  assert.equal(named(edited).length, 0);
  ok(await reword('@mills please check the total.'));
  assert.equal(named(edited).length, 1, 'named again, told again');
});

/** Runs `work` with every statement it prepares shown to `see` first. */
async function watching(see: (sql: string) => void, work: () => Promise<unknown>) {
  const { db } = app.ctx;
  const prepare = db.prepare;
  db.prepare = ((sql: string) => { see(sql); return prepare.call(db, sql); }) as typeof db.prepare;
  try { await work(); } finally { db.prepare = prepare; }
}

test('restoring many cases asks once what their holder still has deleted, not once for each case', async () => {
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) ids.push(await unitCase(mills));
  ok(await post(op.token, '/api/work/items/delete', { ids }));
  const readsFor = async (some: string[]) => {
    let reads = 0;
    await watching((sql) => { if (/^SELECT .*FROM work_items WHERE deleted_at = \? AND claimed_by = \?/.test(sql)) reads += 1; }, async () => {
      assert.deepEqual(ok(await post(op.token, '/api/work/items/restore', { ids: some })), { restored: some, refused: [] });
    });
    return reads;
  };
  assert.equal(await readsFor(ids.slice(0, 6)), 1);
  const news = told(mills.id, /deleted 12 documents/);
  assert.equal(news.length, 1, 'the news stands while six are still deleted');
  app.ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(new Date().toISOString(), news[0].id);
  const before = told(mills.id, /restored/).length;
  assert.equal(await readsFor(ids.slice(6)), 1);
  assert.equal(told(mills.id, /restored/).length, before + 1, 'and one who read it is told once that all of it is back');
});

test('cases that came back are reported restored even when telling their holder fails', async (t) => {
  const ids = [await unitCase(mills), await unitCase(mills)];
  ok(await post(op.token, '/api/work/items/delete', { ids }));
  const logged = t.mock.method(console, 'error', () => {});
  await watching((sql) => { if (sql.startsWith('DELETE FROM notifications')) throw new Error('synthetic failure'); }, async () => {
    assert.deepEqual(ok(await post(op.token, '/api/work/items/restore', { ids })), { restored: ids, refused: [] });
  });
  assert.equal(logged.mock.callCount(), 1);
  for (const id of ids) assert.equal(item(id).deleted_at, null);
});
