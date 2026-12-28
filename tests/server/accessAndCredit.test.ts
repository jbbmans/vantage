import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, today, verifyUmtPrerequisites, type TestApp } from './helpers.ts';
import { UMT_2WAY } from '../../shared/procedures.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let avery: { token: string; id: string };
let chen: { token: string; id: string };
let ftl: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  avery = await app.register('avery');
  chen = await app.register('chen');
  ftl = await app.register('ftl');
  await enroll(app, op.token, 'G8', avery.id);
  await enroll(app, op.token, 'G8', chen.id);
  await enroll(app, op.token, 'G8', ftl.id, 'fire-team-leader');
  avery.token = (await app.login('avery')).body.token;
  chen.token = (await app.login('chen')).body.token;
  ftl.token = (await app.login('ftl')).body.token;
});
after(async () => { await app.close(); });

const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const get = (token: string, path: string) => app.call('GET', path, { token });

async function umt(reference: string, extra: Record<string, unknown> = {}, token = op.token) {
  const made = await post(token, '/api/work/items', { unit_id: 'G8', title: '2-Way UMT', reference, ...extra });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  app.ctx.db.prepare('UPDATE work_items SET amount = 1527.81 WHERE id = ?').run(made.body.id);
  await post(token, `/api/work/items/${made.body.id}/procedure`, { key: UMT_2WAY.key });
  return made.body.id as string;
}

test('F05: a claim, or a stage moved, is not enough to draft a record entry', async () => {
  const id = await umt('SYN-AC-1');
  await post(avery.token, `/api/work/items/${id}/claim`);
  const onlyClaim = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  assert.equal(onlyClaim.status, 409, JSON.stringify(onlyClaim.body));
  assert.equal(onlyClaim.body.code, 'nothing_to_draft');

  await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'waiting', waiting_category: 'approval' });
  await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'researching' });
  assert.equal((await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id })).status, 409, 'moving stages is bookkeeping');

  const detail = await get(avery.token, `/api/work/items/${id}`);
  assert.ok(!detail.body.case.contributors.some((c: any) => c.user_id === avery.id), 'she is not listed as having worked it');

  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'The PO line is short by one unit.' });
  const draft = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  assert.equal(draft.status, 201, 'a finding is substantive');
  assert.deepEqual(draft.body.facts.map((f: any) => f.source.kind), ['finding']);
});

test('F05: a legacy draft with no facts cannot be saved as a completed entry', async () => {
  const at = new Date().toISOString();
  app.ctx.db.prepare(`INSERT INTO record_drafts (id, user_id, work_item_id, title, facts, wording, wording_source, version, created_at, updated_at) VALUES ('legacy-empty', ?, NULL, 'Old', '[]', 'contributed to the work', 'template', 1, ?, ?)`).run(avery.id, at, at);
  const saved = await post(avery.token, '/api/record/drafts/legacy-empty/save');
  assert.equal(saved.status, 409);
  assert.equal(saved.body.code, 'nothing_to_draft');
});

test('F04: a verification corrected away, or overtaken by a later check, stops counting as verified', async () => {
  const before = (await get(avery.token, '/api/record/summary')).body.contributions;
  const id = await umt('SYN-AC-2');
  await post(avery.token, `/api/work/items/${id}/claim`);
  const v = await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 09-20' });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  let now = (await get(avery.token, '/api/record/summary')).body.contributions;
  assert.equal(now.verified_outcomes, before.verified_outcomes + 1);

  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'not_verified', reference: 'Read the wrong line', supersedes: v.body.event.id });
  now = (await get(avery.token, '/api/record/summary')).body.contributions;
  assert.equal(now.verified_outcomes, before.verified_outcomes, 'the corrected verification is no longer a verified outcome');
  assert.equal(now.verification_actions, before.verification_actions + 2, 'both entries remain in what she did');
  const row = (await get(avery.token, '/api/record/contributions')).body.rows.find((h: any) => h.item.id === id);
  assert.equal(row.verified, 0);

  const id2 = await umt('SYN-AC-3');
  await post(avery.token, `/api/work/items/${id2}/claim`);
  await post(avery.token, `/api/work/items/${id2}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 09-21' });
  const mid = (await get(avery.token, '/api/record/summary')).body.contributions.verified_outcomes;
  await post(avery.token, `/api/work/items/${id2}/handoff`, { to_user_id: chen.id, note: 'Please re-check tomorrow’s report.' });
  await post(chen.token, `/api/work/items/${id2}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'not_verified', reference: 'UMT report 09-22 shows it again' });
  const after = (await get(avery.token, '/api/record/summary')).body.contributions.verified_outcomes;
  assert.equal(after, mid - 1, 'a later check that failed overtakes the earlier pass');
  const inRecord = async (token: string) => (await get(token, '/api/record/contributions')).body.rows.find((h: any) => h.item.id === id2);
  const onCase = async (who: { id: string }) => (await get(chen.token, `/api/work/items/${id2}`)).body.case.contributors.find((c: any) => c.user_id === who.id);
  assert.equal((await inRecord(avery.token)).verified, 0, 'the document in her record agrees with the total above it');
  assert.equal((await onCase(avery)).verified, 0, 'and so does the document’s list of who worked it');
  assert.ok((await onCase(avery)).actions > 0, 'which still holds what she did');
  // Read again and cleared, then confirmed once more: one check verified, not two.
  for (const reference of ['UMT report 09-23', 'UMT report 09-24']) await post(chen.token, `/api/work/items/${id2}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference });
  assert.equal((await inRecord(chen.token)).verified, 1);
  assert.equal((await onCase(chen)).verified, 1);

  const workload = (await get(ftl.token, '/api/work/workload?unit_id=G8')).body;
  const averyRow = workload.members.find((m: any) => m.id === avery.id);
  assert.equal(averyRow.verified_outcomes, after, 'the team view uses the same definition');
});

test('F03: private work carrying a unit id stays out of the unit’s totals', async () => {
  const base = (await get(ftl.token, '/api/work/workload?unit_id=G8')).body;
  const privateId = await umt('SYN-AC-4', { visibility: 'private' }, avery.token);
  const row = app.ctx.db.prepare('SELECT visibility, unit_id FROM work_items WHERE id = ?').get(privateId) as { visibility: string; unit_id: string };
  assert.equal(row.visibility, 'private');
  assert.equal(row.unit_id, 'G8');
  await post(avery.token, `/api/work/items/${privateId}/entries`, { kind: 'finding', text: 'Private research.' });
  await post(avery.token, `/api/work/items/${privateId}/entries`, { kind: 'action_submitted', step: 'submit_modification', reference: 'P0001' });

  const afterPrivate = (await get(ftl.token, '/api/work/workload?unit_id=G8')).body;
  assert.equal(afterPrivate.section.documents_researched, base.section.documents_researched, 'section research unchanged');
  assert.equal(afterPrivate.section.submitted, base.section.submitted, 'section submissions unchanged');
  const was = base.members.find((m: any) => m.id === avery.id);
  const is = afterPrivate.members.find((m: any) => m.id === avery.id);
  assert.equal(is.documents_researched, was.documents_researched, 'her unit breakdown excludes private work');
  assert.equal(is.submitted_actions, was.submitted_actions);

  const own = (await get(avery.token, '/api/record/summary')).body.contributions;
  assert.ok(own.documents_researched >= 1, 'her own Record still counts it');
  assert.equal((await get(ftl.token, `/api/work/items/${privateId}`)).status, 403, 'and the leader cannot open it');
});

test('F09: a saved draft links its case, counts once, and credits money only for a verified, resolved outcome', async () => {
  const id = await umt('SYN-AC-5');
  await post(avery.token, `/api/work/items/${id}/claim`);
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'observation', field: 'current_award', amount: '99156.50', system: 'DAI' });
  const first = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  const saved = await post(avery.token, `/api/record/drafts/${first.body.id}/save`);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const act = app.ctx.db.prepare('SELECT quantity, unit_label, dollar_amount, dollar_type, evidence_links, notes, fingerprint FROM activities WHERE id = ?').get(saved.body.activity_id) as any;
  assert.equal(act.quantity, 1);
  assert.equal(act.unit_label, 'UMTs');
  assert.equal(act.dollar_amount, null, 'no money credited for an unresolved document');
  assert.match(act.notes, /not resolved/);
  assert.deepEqual(JSON.parse(act.evidence_links), [{ label: 'Vantage document SYN-AC-5', url: `/work/items/${id}` }]);
  assert.equal(act.fingerprint, `case:${id}`);
  assert.match(act.notes, /\[observation [0-9a-f-]+\]/, 'each fact cites its event');

  const second = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  const again = await post(avery.token, `/api/record/drafts/${second.body.id}/save`);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'already_recorded');
  assert.equal(again.body.activity_id, saved.body.activity_id);

  const id2 = await umt('SYN-AC-6');
  await post(avery.token, `/api/work/items/${id2}/claim`);
  await verifyUmtPrerequisites(app, avery.token, id2);
  await post(avery.token, `/api/work/items/${id2}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 09-23' });
  const resolved = await post(op.token, `/api/work/items/${id2}/stage`, { stage: 'resolved', reason: 'Cleared on the report.' });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  const d2 = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id2 });
  const s2 = await post(avery.token, `/api/record/drafts/${d2.body.id}/save`);
  const act2 = app.ctx.db.prepare('SELECT dollar_amount, dollar_type FROM activities WHERE id = ?').get(s2.body.activity_id) as any;
  assert.equal(act2.dollar_amount, 1527.81);
  assert.equal(act2.dollar_type, 'reconciled');
});

test('F09: a verification a later check overtook earns no amount; the person whose result stands is credited', async () => {
  const id = await umt('SYN-AC-9');
  await post(avery.token, `/api/work/items/${id}/claim`);
  const passed = await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 09-24' });
  assert.equal(passed.status, 201, JSON.stringify(passed.body));
  await post(avery.token, `/api/work/items/${id}/handoff`, { to_user_id: chen.id, note: 'Please check it against the next report.' });
  // The same check, read again later by somebody else: it fails, then passes. The result that stands is Chen's.
  const failed = await post(chen.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'not_verified', reference: 'UMT report 09-25 shows it again' });
  assert.equal(failed.status, 201, JSON.stringify(failed.body));
  await verifyUmtPrerequisites(app, chen.token, id);
  const cleared = await post(chen.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 09-26' });
  assert.equal(cleared.status, 201, JSON.stringify(cleared.body));
  const resolved = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Cleared on the report.' });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));

  const savedFrom = async (token: string) => {
    const draft = await post(token, '/api/record/drafts/from-work', { work_item_id: id });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const saved = await post(token, `/api/record/drafts/${draft.body.id}/save`);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    return app.ctx.db.prepare('SELECT dollar_amount, dollar_type, notes FROM activities WHERE id = ?').get(saved.body.activity_id) as any;
  };
  const overtaken = await savedFrom(avery.token);
  assert.match(overtaken.notes, /Verified .*UMT report 09-24/, 'the entry still says what was checked');
  assert.equal(overtaken.dollar_amount, null, 'a pass that a later check overtook earns no amount');
  assert.equal(overtaken.dollar_type, null);
  assert.match(overtaken.notes, /Amount not credited: the verified outcome on this document was recorded by somebody else/);
  assert.doesNotMatch(overtaken.notes, /you recorded its verified outcome/);

  const stands = await savedFrom(chen.token);
  assert.equal(stands.dollar_amount, 1527.81, 'the amount goes with the result that stands');
  assert.equal(stands.dollar_type, 'reconciled');
  assert.match(stands.notes, /you recorded its verified outcome/);
});

test('F09: a draft from a resolved document nobody verified does not say that somebody else did', async () => {
  // Work that follows no procedure asks for no verification before it closes.
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'Reconcile the travel card statement', reference: 'SYN-AC-10' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id;
  app.ctx.db.prepare('UPDATE work_items SET amount = 212.4 WHERE id = ?').run(id);
  assert.equal((await post(avery.token, `/api/work/items/${id}/claim`)).status, 200);
  assert.equal((await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'Every line matches the receipts.' })).status, 201);
  const resolved = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Matched to the receipts.' });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  const draft = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const saved = await post(avery.token, `/api/record/drafts/${draft.body.id}/save`);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const { dollar_amount, notes } = app.ctx.db.prepare('SELECT dollar_amount, notes FROM activities WHERE id = ?').get(saved.body.activity_id) as { dollar_amount: number | null; notes: string };
  assert.equal(dollar_amount, null);
  assert.match(notes, /Amount not credited: no verified outcome stands on this document\./);
  assert.doesNotMatch(notes, /somebody else/);
});

test('F02: leaving the unit releases held work and ends access, but keeps the person’s own history', async () => {
  const leaver = await app.register('leaver');
  await enroll(app, op.token, 'G8', leaver.id);
  leaver.token = (await app.login('leaver')).body.token;
  const id = await umt('SYN-AC-7');
  const claimed = await post(leaver.token, `/api/work/items/${id}/claim`);
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  await post(leaver.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'Award needs one more unit.' });
  const own = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'Typed-in document', reference: 'SYN-AC-8' });
  app.ctx.db.prepare('UPDATE work_items SET owner_id = ? WHERE id = ?').run(leaver.id, own.body.id);

  const removed = await app.call('DELETE', `/api/org/units/G8/members/${leaver.id}`, { token: op.token });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.claimsReleased, 1);

  const row = app.ctx.db.prepare('SELECT claimed_by FROM work_items WHERE id = ?').get(id) as { claimed_by: string | null };
  assert.equal(row.claimed_by, null, 'the work is back in the queue');
  const ev = app.ctx.db.prepare("SELECT body, subject_id, actor_id FROM work_events WHERE work_item_id = ? AND kind = 'claim_expired'").get(id) as any;
  assert.equal(JSON.parse(ev.body).reason, 'left_unit');
  assert.equal(ev.subject_id, leaver.id);
  assert.equal(ev.actor_id, op.id);

  // A stale claim written behind the service's back still grants nothing.
  app.ctx.db.prepare('UPDATE work_items SET claimed_by = ? WHERE id = ?').run(leaver.id, id);
  const token = (await app.login('leaver')).body.token;
  assert.equal((await get(token, `/api/work/items/${id}`)).status, 403, 'a leftover claim is not a way back in');
  assert.equal((await get(token, `/api/work/items/${own.body.id}`)).status, 403, 'nor is having typed the document in');
  assert.equal((await post(token, `/api/work/items/${id}/entries`, { kind: 'note', text: 'still here?' })).status, 403);
  const list = (await get(token, '/api/work/items')).body;
  assert.ok(!list.items.some((i: any) => i.id === id || i.id === own.body.id), 'the queue does not list them');
  const assigned = (await get(token, '/api/record/assigned')).body;
  assert.ok(!assigned.some((a: any) => a.id === id), 'nor does the assigned list');
  const history = (await get(token, '/api/record/contributions')).body.rows.find((h: any) => h.item.id === id);
  assert.ok(history, 'the contribution stays in their own history');
  assert.equal(history.item.open, false);
  app.ctx.db.prepare('UPDATE work_items SET claimed_by = NULL WHERE id = ?').run(id);
});

test('leaving the unit releases open work only, and a case closed before then goes back to the queue when it is reopened', async () => {
  const leaver = await app.register('leaver-closed');
  await enroll(app, op.token, 'G8', leaver.id);
  leaver.token = (await app.login('leaver-closed')).body.token;
  const held = async (reference: string) => {
    const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'Typed-in document', reference });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await post(leaver.token, `/api/work/items/${made.body.id}/claim`)).status, 200);
    return made.body.id as string;
  };
  const row = (id: string) => app.ctx.db.prepare('SELECT claimed_by, claimed_at, state, stage, version, updated_at FROM work_items WHERE id = ?').get(id) as Record<string, unknown>;
  const lapses = (id: string) => app.ctx.db.prepare("SELECT body FROM work_events WHERE work_item_id = ? AND kind = 'claim_expired'").all(id) as Array<{ body: string }>;
  const open = await held('SYN-AC-11');
  const closed = [await held('SYN-AC-12'), await held('SYN-AC-13')];
  const [byStage, byEdit] = closed;
  assert.equal((await post(op.token, `/api/work/items/${byStage}/stage`, { stage: 'resolved' })).status, 200);
  assert.equal((await post(op.token, `/api/work/items/${byEdit}/stage`, { stage: 'not_applicable', reason: 'Entered twice.' })).status, 200);
  const before = closed.map(row);

  const removed = await app.call('DELETE', `/api/org/units/G8/members/${leaver.id}`, { token: op.token });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.claimsReleased, 1, 'only the open one is back in the queue');
  assert.equal(row(open).claimed_by, null);
  assert.deepEqual(closed.map(row), before, 'a closed case keeps who held it, as it was');
  assert.deepEqual(closed.map((id) => lapses(id).length), [0, 0]);

  // Reopened, it cannot go back to somebody who left, whichever way it is reopened.
  const reopened = await post(op.token, `/api/work/items/${byStage}/stage`, { stage: 'researching' });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
  const edited = await app.call('PATCH', `/api/work/items/${byEdit}`, { token: op.token, body: { state: 'in_progress' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  for (const [id, answer] of [[byStage, reopened.body], [byEdit, edited.body]] as const) {
    assert.equal(answer.claimed_by, null, 'the answer already says it is free');
    assert.equal(answer.version, row(id).version);
    assert.equal(row(id).claimed_by, null);
    assert.equal(row(id).stage, 'not_started');
    assert.deepEqual(lapses(id).map((e) => JSON.parse(e.body)), [{ reason: 'left_unit' }]);
    assert.equal((await post(avery.token, `/api/work/items/${id}/claim`)).status, 200, 'and somebody else can pick it up');
  }
});

test('a draft opened again has what its author recorded since, and never touches words they wrote', async () => {
  const id = await umt('SYN-AC-20');
  await post(avery.token, `/api/work/items/${id}/claim`);
  const read = await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'observation', field: 'current_award', amount: '99156.50', system: 'DAI', observed_on: '2026-10-05' });
  assert.equal(read.status, 201, JSON.stringify(read.body));
  const ask = async () => (await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id })).body;
  const kinds = (d: any) => d.facts.map((f: any) => f.source.kind);
  const first = await ask();
  assert.deepEqual([kinds(first), first.version], [['observation'], 1]);
  assert.deepEqual([(await ask()).version, (await ask()).updated], [1, undefined], 'asked again with nothing new, it has not changed');

  await verifyUmtPrerequisites(app, avery.token, id);
  // Opened from the Drafts page: read as it now stands, and only read.
  const opened = (await get(avery.token, '/api/record/drafts')).body.find((d: any) => d.id === first.id);
  assert.deepEqual([kinds(opened), opened.version], [['observation', 'verification', 'verification'], 1]);
  assert.match(opened.wording, /verified the outcome/, 'the suggested wording follows the facts');
  const again = await ask();
  assert.deepEqual([again.id, kinds(again), again.version, again.updated], [first.id, kinds(opened), 2, true]);

  const mine = { title: 'My UMT', wording: 'Cleared a 2-Way UMT and proved it.' };
  const edited = await app.call('PUT', `/api/record/drafts/${first.id}`, { token: avery.token, body: { ...mine, version: 2 } });
  assert.deepEqual([edited.status, edited.body.wording_source], [200, 'person']);
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 10-28' });
  assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Cleared on the report.' })).status, 200);

  // Kept from the Drafts page without asking for it again: the entry has the verification its amount rests on, and its day.
  const saved = await post(avery.token, `/api/record/drafts/${first.id}/save`);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(kinds(saved.body.draft).length, 4);
  const entry = app.ctx.db.prepare('SELECT date, title, result, notes, dollar_amount FROM activities WHERE id = ?').get(saved.body.activity_id) as any;
  assert.deepEqual([entry.date, entry.title, entry.result, entry.dollar_amount], [today(), mine.title, mine.wording, 1527.81]);
  assert.match(entry.notes, /UMT report 10-28/);
});

test('a draft of a long history holds how the work ended, not only how it began', async () => {
  const id = await umt('SYN-AC-22');
  await post(avery.token, `/api/work/items/${id}/claim`);
  for (let n = 1; n <= 41; n += 1) await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: `Line ${n} read.` });
  const { facts } = (await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id })).body;
  assert.deepEqual([facts.length, facts.at(0).text, facts.at(-1).text], [40, 'Finding: Line 2 read.', 'Finding: Line 41 read.']);
});

test('a draft from a document its author can no longer open keeps the facts it had', async () => {
  const leaver = await app.register('passingthrough');
  await enroll(app, op.token, 'G8', leaver.id);
  leaver.token = (await app.login('passingthrough')).body.token;
  const id = await umt('SYN-AC-21');
  await post(leaver.token, `/api/work/items/${id}/claim`);
  await post(leaver.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'The PO line is short.' });
  const draft = (await post(leaver.token, '/api/record/drafts/from-work', { work_item_id: id })).body;
  await post(leaver.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'And so is the invoice.' });
  assert.equal((await app.call('DELETE', `/api/org/units/G8/members/${leaver.id}`, { token: op.token })).status, 200);
  leaver.token = (await app.login('passingthrough')).body.token;
  const listed = (await get(leaver.token, '/api/record/drafts')).body.find((d: any) => d.id === draft.id);
  assert.deepEqual([listed.facts, listed.wording], [draft.facts, draft.wording]);
});
