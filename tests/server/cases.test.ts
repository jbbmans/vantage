import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, verifyUmtPrerequisites, type TestApp } from './helpers.ts';
import { parseMoney, formatCents, sumCents } from '../../shared/money.ts';
import { UMT_2WAY, UMT_2WAY_V020, fundingTest, progress, selfResolved, type CaseEvent } from '../../shared/procedures.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let avery: { token: string; id: string };
let chen: { token: string; id: string };
let outsider: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  avery = await app.register('avery');
  chen = await app.register('chen');
  await enroll(app, op.token, 'G8', avery.id);
  await enroll(app, op.token, 'G8', chen.id);
  avery = { ...avery, token: (await app.login('avery')).body.token };
  chen = { ...chen, token: (await app.login('chen')).body.token };
  outsider = await app.register('outsider');
});
after(async () => { await app.close(); });

const post = (token: string, path: string, body: unknown = {}, headers: Record<string, string> = {}) => app.call('POST', path, { token, body, headers });
const detail = async (token: string, id: string) => (await app.call('GET', `/api/work/items/${id}`, { token })).body;

/** A 2-Way UMT case under the current procedure, or begun under an older version and still pinned to it. */
async function umtCase(reference = `SYN-26-P-${Math.floor(Math.random() * 9000 + 1000)}`, pinned?: string) {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: '2-Way UMT: PO open qty below DCAS qty', reference });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const applied = await post(op.token, `/api/work/items/${made.body.id}/procedure`, { key: UMT_2WAY.key });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  if (pinned) app.ctx.db.prepare('UPDATE work_items SET procedure_version = ? WHERE id = ?').run(pinned, made.body.id);
  return made.body.id as string;
}

const entry = (token: string, id: string, body: Record<string, unknown>, key?: string) =>
  post(token, `/api/work/items/${id}/entries`, body, key ? { 'idempotency-key': key } : {});

async function researchReferenceValues(token: string, id: string) {
  for (const body of [
    { kind: 'observation', field: 'umt_amount', amount: '$4,300.00', system: 'DAI', step: 'identify' },
    { kind: 'observation', field: 'current_award', amount: '91,250', system: 'DAI', step: 'research_award' },
    { kind: 'observation', field: 'invoice_amount', amount: '45000.00', system: 'DAI', reference: 'INV-A', step: 'research_award' },
    { kind: 'observation', field: 'invoice_amount', amount: 44725, system: 'DAI', reference: 'INV-B', step: 'research_award' },
  ]) {
    const r = await entry(token, id, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
}

/** The reference figures (an increase of $2,775.00), calculated, with the requisition's unobligated balance read. */
async function readyToDecide(token: string, id: string, balance: string) {
  await researchReferenceValues(token, id);
  assert.equal((await post(token, `/api/work/items/${id}/calculate`)).status, 201);
  assert.equal((await entry(token, id, { kind: 'observation', field: 'requisition_funding', amount: balance, system: 'DAI', step: 'record_funding' })).status, 201);
}

test('money is parsed to exact cents from text, never through a float', () => {
  assert.deepEqual(parseMoney('$91,250.00'), { ok: true, cents: 9_125_000 });
  assert.deepEqual(parseMoney('0.1'), { ok: true, cents: 10 });
  assert.deepEqual(parseMoney(1118.38), { ok: true, cents: 111_838 });
  assert.deepEqual(parseMoney('(1,000.00)'), { ok: true, cents: -100_000 });
  assert.deepEqual(parseMoney('-0.00'), { ok: true, cents: 0 });
  assert.equal(parseMoney('12.345').ok, false, 'a third decimal place is refused, not rounded');
  assert.equal(parseMoney('1e5').ok, false);
  assert.equal(parseMoney('abc').ok, false);
  assert.equal(sumCents([10, 20]), 30);
  assert.throws(() => sumCents([0.5]));
  assert.equal(formatCents(277_500, { signed: true }), '+$2,775.00');
  assert.equal(formatCents(-100), '−$1.00');
});

test('claiming puts the work on the Marine’s list at once and records who claimed it, but credits nothing', async () => {
  const id = await umtCase();
  const claimed = await post(avery.token, `/api/work/items/${id}/claim`, {});
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  assert.equal(claimed.body.stage, 'researching');
  const d = await detail(avery.token, id);
  const kinds = d.case.events.map((e: any) => e.kind);
  assert.ok(kinds.includes('claimed'));
  assert.equal(d.case.events.find((e: any) => e.kind === 'claimed').actor_id, avery.id);
  assert.equal(d.case.contributors.length, 0, 'a claim alone is not a contribution');
});

test('the candidate calculation reproduces the reference arithmetic in exact cents, citing every input', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  await researchReferenceValues(avery.token, id);
  const calc = await post(avery.token, `/api/work/items/${id}/calculate`);
  assert.equal(calc.status, 201, JSON.stringify(calc.body));
  const body = JSON.parse(calc.body.body);
  assert.equal(body.invoice_total_cents, 8_972_500, 'invoices $45,000.00 + $44,725.00');
  assert.equal(body.target_award_cents, 9_402_500, 'target = invoices + UMT');
  assert.equal(body.adjustment_cents, 277_500, 'adjustment = target − current award');
  assert.equal(body.direction, 'upward');
  assert.equal(body.requires_review, false);
  assert.match(body.applicability, /Candidate only/);
  assert.equal(body.inputs.length, 4);
  const d = await detail(avery.token, id);
  const observationIds = new Set(d.case.events.filter((e: any) => e.kind === 'observation').map((e: any) => e.id));
  for (const input of body.inputs) assert.ok(observationIds.has(input.event_id), 'every input names the observation it came from');
  assert.ok(body.inputs.every((i: any) => i.source === 'manual_observation'), 'values read off DAI are labelled manual observations');
});

test('a calculation with missing inputs is refused and names what is missing', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const calc = await post(avery.token, `/api/work/items/${id}/calculate`);
  assert.equal(calc.status, 400);
  assert.ok(calc.body.missing.includes('current award amount'));
});

test('a downward or zero result is only a candidate direction and always needs review', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  await entry(avery.token, id, { kind: 'observation', field: 'umt_amount', amount: '100' });
  await entry(avery.token, id, { kind: 'observation', field: 'current_award', amount: '1000' });
  await entry(avery.token, id, { kind: 'observation', field: 'invoice_amount', amount: '800' });
  const calc = await post(avery.token, `/api/work/items/${id}/calculate`);
  const body = JSON.parse(calc.body.body);
  assert.equal(body.adjustment_cents, -10_000);
  assert.equal(body.direction, 'downward');
  assert.equal(body.requires_review, true);
});

test('a correction supersedes an entry without erasing it, and calculations use the corrected value', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  await researchReferenceValues(avery.token, id);
  let d = await detail(avery.token, id);
  const wrong = d.case.events.find((e: any) => e.kind === 'observation' && e.body.field === 'current_award');
  const fix = await entry(avery.token, id, { kind: 'observation', field: 'current_award', amount: '91,000.00', supersedes: wrong.id });
  assert.equal(fix.status, 201, JSON.stringify(fix.body));
  const again = await entry(avery.token, id, { kind: 'observation', field: 'current_award', amount: '1', supersedes: wrong.id });
  assert.equal(again.status, 409, 'an entry is corrected once; later corrections chain from the newer entry');
  const calc = JSON.parse((await post(avery.token, `/api/work/items/${id}/calculate`)).body.body);
  assert.equal(calc.current_award_cents, 9_100_000);
  d = await detail(avery.token, id);
  const original = d.case.events.find((e: any) => e.id === wrong.id);
  assert.ok(original, 'the original entry is still in the history');
  assert.equal(original.superseded, true);
});

test('the words typed beside a figure stay with it in the history, and in a draft where they are what names it', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const award = await entry(avery.token, id, { kind: 'observation', field: 'current_award', amount: '1,200.00', text: 'Read on mod P00002, line 0003.', system: 'DAI' });
  assert.equal(JSON.parse(award.body.event.body).text, 'Read on mod P00002, line 0003.');
  await entry(avery.token, id, { kind: 'observation', field: 'other', label: 'Observation', amount: '75.00', text: 'Restocking charge on the vendor letter.', system: 'DAI' });
  const draft = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  assert.deepEqual(draft.body.facts.map((f: any) => f.text), [
    'Recorded current award amount: $1,200.00 (DAI)',
    'Recorded observation: $75.00 (DAI), Restocking charge on the vendor letter.',
  ]);
  // The person's own list of what they did names it by the same words, and a value that has a name by its name.
  const mine = JSON.stringify((await app.call('GET', '/api/record/contributions', { token: avery.token })).body);
  assert.ok(mine.includes('"Observation: $75.00 (DAI), Restocking charge on the vendor letter."'), mine);
  assert.ok(mine.includes('"Current award amount: $1,200.00 (DAI)"'), mine);
});

test('the history is append-only at the database', async () => {
  const id = await umtCase();
  const { db } = app.ctx;
  const one = db.prepare('SELECT id FROM work_events WHERE work_item_id = ? LIMIT 1').get(id) as { id: string };
  assert.throws(() => db.prepare("UPDATE work_events SET kind = 'note' WHERE id = ?").run(one.id), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM work_events WHERE id = ?').run(one.id), /append-only/);
});

test('only a PASSED funds check permits submission: a failed, missing, inconclusive or warning result stops it', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const submit = (extra: Record<string, unknown> = {}) => entry(avery.token, id, { kind: 'action_submitted', step: 'submit_modification', reference: 'P00001', ...extra });

  let r = await submit();
  assert.equal(r.status, 409); assert.equal(r.body.code, 'control_not_passed', 'no funds check at all');
  for (const result of ['FAILED', 'NOT_RUN', 'UNKNOWN', 'WARNING']) {
    await entry(avery.token, id, { kind: 'funds_check', result, system: 'DAI' });
    r = await submit();
    assert.equal(r.status, 409, `${result} blocks submission`);
    assert.equal(r.body.code, 'control_not_passed');
  }
  r = await submit({ control_acknowledgement: 'Warning concerned a closed line; confirmed with the budget officer.' });
  assert.equal(r.status, 409, 'a warning cannot be acknowledged past the gate by anyone');
  assert.equal(r.body.code, 'control_not_passed');
  assert.match(r.body.error, /Only a PASSED check permits submission/);
  await entry(avery.token, id, { kind: 'funds_check', result: 'PASSED', system: 'DAI' });
  r = await submit();
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(JSON.parse(r.body.event.body).funds_check_result, 'PASSED', 'the submission records which check it relied on');
});

test('a case begun under 0.2.0 keeps that version’s gate: a warning with a stated reason still submits there', async () => {
  const id = await umtCase(undefined, '0.2.0');
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const submit = (extra: Record<string, unknown> = {}) => entry(avery.token, id, { kind: 'action_submitted', step: 'submit_modification', reference: 'P00001', ...extra });
  await entry(avery.token, id, { kind: 'funds_check', result: 'WARNING', system: 'DAI' });
  let r = await submit();
  assert.equal(r.status, 409); assert.equal(r.body.code, 'control_warning');
  r = await submit({ control_acknowledgement: 'Warning concerned a closed line; confirmed with the budget officer.' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(JSON.parse(r.body.event.body).funds_check_result, 'WARNING', 'the submission records which check it relied on');
  // And it decides on the analyst’s own comparison, as it did: no figures are needed for the choice.
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice: 'funding_sufficient', rationale: 'Requisition shows $5,000 available.' })).status, 201);
});

test('approved is not posted, and following the steps is not verifying the condition cleared', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  await entry(avery.token, id, { kind: 'funds_check', result: 'PASSED', system: 'DAI' });
  await entry(avery.token, id, { kind: 'action_submitted', step: 'submit_modification', reference: 'P00001', then_wait: 'approval' });
  let d = await detail(avery.token, id);
  assert.equal(d.case.stage, 'waiting');
  assert.equal(d.case.waiting.category, 'approval');
  await entry(avery.token, id, { kind: 'external_event', step: 'submit_modification', event: 'approved', system: 'DAI' });
  d = await detail(avery.token, id);
  const posted = d.case.progress.steps.find((s: any) => s.key === 'modification_posted');
  assert.notEqual(posted.status, 'done', 'approval alone does not complete the posting step');
  assert.match(posted.note, /Approved, not yet posted/);

  const verifyNoRef = await entry(avery.token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified' });
  assert.equal(verifyNoRef.status, 400, 'a verified result needs a reference');

  const early = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'resolved' });
  assert.equal(early.status, 409); assert.equal(early.body.code, 'verification_required');

  const viaAction = await post(avery.token, `/api/work/items/${id}/actions`, { kind: 'resolved', note: 'done' });
  assert.equal(viaAction.status, 409, 'the older action path cannot skip the verification either');

  await entry(avery.token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 2026-09-20, line cleared' });
  // The line gone from the report is half of cleared: the invoice posted and the payment matched are needed too.
  const half = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Verified cleared.' });
  assert.equal(half.status, 409, JSON.stringify(half.body)); assert.equal(half.body.code, 'verification_required');
  assert.match(half.body.error, /^Verify the outcome before resolving this: the invoice is verified posted; and the payment shows matched in DAI\.$/);
  d = await detail(avery.token, id);
  assert.equal(d.case.resolution.met.ok, false);
  assert.equal(d.case.resolution.met.check, 'condition_cleared');
  assert.deepEqual(d.case.resolution.met.missing.map((m: any) => m.check), ['invoice_posted', 'payment_matched']);
  await entry(avery.token, id, { kind: 'verification', check: 'invoice_posted', result: 'verified', reference: 'DAI invoice status, INV-A', step: 'verify_invoice' });
  await entry(avery.token, id, { kind: 'verification', check: 'payment_matched', result: 'verified', reference: 'DAI payment status: matched', step: 'verify_matched' });
  // Avery verified the outcome, so by default somebody else resolves it.
  const resolved = await post(chen.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Checked the evidence: verified cleared.' });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.state, 'resolved');
  d = await detail(avery.token, id);
  const kinds = d.case.events.map((e: any) => e.kind);
  assert.ok(kinds.includes('waiting_ended'), 'leaving the wait closes the interval');
  assert.ok(kinds.includes('resolved'));
});

test('a decision needs a reason and one of the procedure’s choices; amendment steps drop out when not needed', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  await readyToDecide(avery.token, id, '5,000.00');
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice: 'amend_requisition' })).status, 400, 'rationale required');
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice: 'guess', rationale: 'x' })).status, 400);
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice: 'funding_sufficient', rationale: 'Requisition shows $5,000 available.' })).status, 201);
  const d = await detail(avery.token, id);
  const amend = d.case.progress.steps.find((s: any) => s.key === 'amend_requisition');
  assert.equal(amend.status, 'skipped');
});

test('waiting needs a category, blocked needs a reason, and each maps to the queue state people already filter on', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  assert.equal((await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'waiting' })).status, 400);
  assert.equal((await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'blocked' })).status, 400);
  const waiting = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'waiting', waiting_category: 'documentation' });
  assert.equal(waiting.body.state, 'waiting');
  assert.equal(waiting.body.waiting_category, 'documentation');
  const blocked = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'blocked', reason: 'Vendor has not sent the invoice copy.' });
  assert.equal(blocked.body.stage, 'blocked');
  assert.equal(blocked.body.waiting_category, null);
  const d = await detail(avery.token, id);
  const ended = d.case.events.find((e: any) => e.kind === 'waiting_ended');
  assert.equal(ended.body.category, 'documentation');
  assert.equal(typeof ended.body.elapsed_hours, 'number');
});

test('a handoff keeps each person’s own contribution, and says who passed it, to whom, and why', async () => {
  // Begun under 0.2.0, where the funding call is the analyst’s own: this is about who is credited with what.
  const id = await umtCase(undefined, '0.2.0');
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  await researchReferenceValues(avery.token, id);
  const handed = await post(avery.token, `/api/work/items/${id}/handoff`, { to_user_id: chen.id, note: 'Award and invoices recorded; funding decision next.' });
  assert.equal(handed.status, 200, JSON.stringify(handed.body));
  assert.equal(handed.body.claimed_by, chen.id);
  const blocked = await entry(avery.token, id, { kind: 'note', text: 'one more thing' });
  assert.equal(blocked.status, 403, 'after handing off, Avery is no longer working it');
  await entry(chen.token, id, { kind: 'decision', decision: 'funding_decision', choice: 'amend_requisition', rationale: 'Requisition short by $1,200.' });

  const d = await detail(chen.token, id);
  const by = Object.fromEntries(d.case.contributors.map((c: any) => [c.user_id, c]));
  assert.equal(by[avery.id].research, 4, 'Avery keeps the four observations');
  assert.equal(by[avery.id].handoffs, 1);
  assert.equal(by[chen.id].research, 1, 'Chen is credited only with the decision');
  const handoff = d.case.events.find((e: any) => e.kind === 'handed_off');
  assert.equal(handoff.actor_id, avery.id);
  assert.equal(handoff.subject_id, chen.id);
  assert.match(handoff.body.note, /funding decision next/);
});

test('work cannot be handed to someone who could not pick it up, nor by someone not holding it', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const toOutsider = await post(avery.token, `/api/work/items/${id}/handoff`, { to_user_id: outsider.id, note: 'take it' });
  assert.equal(toOutsider.status, 400);
  const byChen = await post(chen.token, `/api/work/items/${id}/handoff`, { to_user_id: chen.id, note: 'mine now' });
  assert.equal(byChen.status, 403);
  // A note is worth writing and never required: the hand-off goes through without one, and the history holds none.
  const noNote = await post(avery.token, `/api/work/items/${id}/handoff`, { to_user_id: chen.id, note: '' });
  assert.equal(noNote.status, 200, 'a handoff does not wait for a note');
  assert.equal(noNote.body.claimed_by, chen.id);
});

test('an outsider can neither open the case nor write to it, whatever id they send', async () => {
  const id = await umtCase();
  assert.equal((await app.call('GET', `/api/work/items/${id}`, { token: outsider.token })).status, 403);
  assert.equal((await entry(outsider.token, id, { kind: 'note', text: 'hi' })).status, 403);
  assert.equal((await post(outsider.token, `/api/work/items/${id}/stage`, { stage: 'waiting', waiting_category: 'approval' })).status, 403);
  assert.equal((await post(outsider.token, `/api/work/items/${id}/calculate`)).status, 403);
  const member = await entry(chen.token, id, { kind: 'note', text: 'not holding it' });
  assert.equal(member.status, 403, 'a unit member who has not picked the work up cannot write to it');
});

test('a retried entry with the same idempotency key is recorded once', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const a = await entry(avery.token, id, { kind: 'finding', text: 'Invoice B posted to the wrong line.' }, 'k-1');
  const b = await entry(avery.token, id, { kind: 'finding', text: 'Invoice B posted to the wrong line.' }, 'k-1');
  assert.equal(a.status, 201); assert.equal(b.status, 200);
  assert.equal(b.body.replayed, true);
  const changed = await entry(avery.token, id, { kind: 'finding', text: 'A different finding must use a new request.' }, 'k-1');
  assert.equal(changed.status, 409); assert.equal(changed.body.code, 'idempotency_conflict');
  const d = await detail(avery.token, id);
  assert.equal(d.case.events.filter((e: any) => e.kind === 'finding').length, 1);
});

test('a stale version is refused with a conflict rather than overwriting somebody else’s change', async () => {
  const id = await umtCase();
  const claimed = await post(avery.token, `/api/work/items/${id}/claim`, {});
  await entry(avery.token, id, { kind: 'note', text: 'bumps the version' });
  const stale = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'ready_for_action', version: claimed.body.version });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'version_conflict');
});

test('procedure progress is read from events and never infers a decision', () => {
  const p = progress(UMT_2WAY, [], { reference: 'SYN-1', stage: 'researching' });
  assert.equal(p.next, 'identify');
  assert.equal(p.steps.find((s) => s.key === 'identify')!.status, 'current', 'a reference alone does not supply the UMT amount');
  assert.equal(p.steps.find((s) => s.key === 'funding_decision')!.status, 'upcoming');
  assert.ok(UMT_2WAY.steps.every((s) => s.help.path === null), 'no system path is published');
  assert.equal(UMT_2WAY.screenPaths, 'left_out', 'and the current version says that is on purpose');
  assert.equal(UMT_2WAY.authority, 'validated_sme_workflow');
  assert.match(UMT_2WAY.validated_by!, /serving Financial Management Resource Analyst \(3451\)/, 'validated by a role, never a name');
  assert.equal(UMT_2WAY_V020.authority, 'sme_walkthrough', 'the walkthrough it grew from says what it was');
});

test('the same invoice recorded twice counts once; unreferenced invoices each count', async () => {
  const { candidateAdjustment } = await import('../../shared/procedures.ts');
  const e = (id: string, field: string, cents: number, at: string, reference?: string) => ({ id, kind: 'observation', actor_id: 'u', occurred_at: at, body: { field, amount_cents: cents, reference } });
  const result = candidateAdjustment([
    e('a', 'current_award', 9_125_000, '2026-09-01'),
    e('u', 'umt_amount', 430_000, '2026-09-01'),
    e('i1', 'invoice_amount', 4_500_000, '2026-09-02', 'INV-1'),
    e('i1b', 'invoice_amount', 4_500_000, '2026-09-05', 'inv-1'),
    e('i2', 'invoice_amount', 4_472_500, '2026-09-02', 'INV-2'),
  ]);
  assert.ok(result.ok);
  if (result.ok) {
    assert.equal(result.invoice_total_cents, 8_972_500, 'INV-1 read twice is still one invoice');
    assert.ok(result.inputs.some((i) => i.event_id === 'i1b') && !result.inputs.some((i) => i.event_id === 'i1'), 'the later reading is the one used');
  }
  const unreferenced = candidateAdjustment([
    e('a', 'current_award', 100, '2026-09-01'), e('u', 'umt_amount', 10, '2026-09-01'),
    e('x', 'invoice_amount', 50, '2026-09-02'), e('y', 'invoice_amount', 50, '2026-09-02'),
  ]);
  assert.ok(unreferenced.ok && unreferenced.invoice_total_cents === 100, 'without a reference there is nothing to say they are the same invoice');
});

const caseRow = (id: string) => app.ctx.db.prepare('SELECT * FROM work_items WHERE id = ?').get(id) as Record<string, any>;
const noticesTo = (userId: string, kind: string, id: string) =>
  app.ctx.db.prepare('SELECT * FROM notifications WHERE user_id = ? AND kind = ? AND entity_id = ?').all(userId, kind, id) as Array<Record<string, any>>;

test('a return for correction, by any route, tells whoever asked for verification and closes the review request', async () => {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'Synthetic case sent back', reference: `SYN-${crypto.randomUUID()}` });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id as string;
  assert.equal((await post(avery.token, `/api/work/items/${id}/claim`, {})).status, 200);
  const routes: Array<[string, () => ReturnType<typeof post>]> = [
    ['a leader returning it from its stage', () => post(op.token, `/api/work/items/${id}/stage`, { stage: 'researching', reason: 'The award total is from the wrong mod.', version: caseRow(id).version })],
    ['its holder taking it back from its stage', () => post(avery.token, `/api/work/items/${id}/stage`, { stage: 'researching', version: caseRow(id).version })],
    ['its holder editing its state', () => app.call('PATCH', `/api/work/items/${id}`, { token: avery.token, body: { state: 'in_progress', version: caseRow(id).version } })],
    ['its holder recording an action', () => entry(avery.token, id, { kind: 'action_submitted', step: 'submit', text: 'Submitted again.' })],
  ];
  for (const [n, [how, send]] of routes.entries()) {
    const toVerify = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'verification_required', version: caseRow(id).version });
    assert.equal(toVerify.status, 200, `${how}: ${JSON.stringify(toVerify.body)}`);
    // Chen asks the same person every time: an earlier return left no request open in the way.
    const asked = await post(chen.token, `/api/work/items/${id}/requests`, { kind: 'review_request', addressee_id: op.id, body: 'Verify the correction, please.' });
    assert.equal(asked.status, 201, `${how}: ${JSON.stringify(asked.body)}`);
    const returned = await send();
    assert.ok(returned.status === 200 || returned.status === 201, `${how}: ${JSON.stringify(returned.body)}`);
    assert.notEqual(caseRow(id).stage, 'verification_required', how);
    assert.equal(noticesTo(chen.id, 'work_returned', id).length, n + 1, `${how}: whoever asked for verification is told`);
    const request = app.ctx.db.prepare('SELECT state FROM comments WHERE id = ?').get(asked.body.id) as { state: string };
    assert.equal(request.state, 'closed', `${how}: the review request is closed with it`);
    assert.equal(app.ctx.db.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?').get(op.id, `request:${asked.body.id}`), undefined, `${how}: its notice is taken back`);
  }
});

test('setting a closed case’s state again by an edit tells its holder nothing more', async () => {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'Synthetic case closed twice', reference: `SYN-${crypto.randomUUID()}` });
  const id = made.body.id as string;
  assert.equal((await post(avery.token, `/api/work/items/${id}/claim`, {})).status, 200);
  const first = await app.call('PATCH', `/api/work/items/${id}`, { token: op.token, body: { state: 'resolved' } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const resolvedAt = caseRow(id).resolved_at;
  assert.ok(resolvedAt);
  assert.equal(noticesTo(avery.id, 'work_moved', id).length, 1, 'its holder is told it was closed');
  const again = await app.call('PATCH', `/api/work/items/${id}`, { token: op.token, body: { state: 'resolved', title: 'Synthetic case closed twice, renamed' } });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(caseRow(id).title, 'Synthetic case closed twice, renamed');
  assert.equal(noticesTo(avery.id, 'work_moved', id).length, 1, 'once, however often the edit is sent');
  assert.equal(caseRow(id).resolved_at, resolvedAt, 'when it was resolved does not move');
});

test('an action that closes a case already resolved is recorded, and does not move when it was resolved', async () => {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'Synthetic case resolved from another page', reference: `SYN-${crypto.randomUUID()}` });
  const id = made.body.id as string;
  assert.equal((await post(avery.token, `/api/work/items/${id}/claim`, {})).status, 200);
  assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', version: caseRow(id).version })).status, 200);
  const lastMonth = '2026-06-30T15:00:00.000Z';
  app.ctx.db.prepare('UPDATE work_items SET resolved_at = ? WHERE id = ?').run(lastMonth, id);
  // Avery's page still shows it open.
  const act = () => post(avery.token, `/api/work/items/${id}/actions`, { note: 'Matched the synthetic invoice.', resolve: true });
  const late = await act();
  assert.equal(late.status, 201, JSON.stringify(late.body));
  assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM work_actions WHERE work_item_id = ?').get(id) as { n: number }).n, 1, 'what was done is recorded');
  assert.equal(caseRow(id).resolved_at, lastMonth, 'its dollars stay in the month it was resolved');

  // One reopened, or marked not applicable, is resolved when the action resolves it.
  for (const stage of ['researching', 'not_applicable']) {
    assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage, reason: 'Checked again.', version: caseRow(id).version })).status, 200);
    assert.equal((await act()).status, 201);
    assert.ok(caseRow(id).resolved_at > lastMonth, stage);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The 2-Way UMT as validated (0.3.0): the answers to docs/domain/SME_QUESTIONS.md, enforced where they are rules.

test('the funding decision is made on the figures: sufficient only when the unobligated requisition balance covers the increase', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const decide = (choice: string) => entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice, rationale: 'Read on the requisition in DAI.', step: 'funding_decision' });

  // No figures yet: the comparison cannot be made, and only referring it for review is open.
  let r = await decide('funding_sufficient');
  assert.equal(r.status, 409); assert.equal(r.body.code, 'evidence_required');
  assert.deepEqual(r.body.missing, ['the candidate adjustment', 'the unobligated requisition balance']);

  // An increase of $2,775.00 against a balance of $1,500.00: short by $1,275.00, so the requisition is amended first.
  await readyToDecide(avery.token, id, '1,500.00');
  r = await decide('funding_sufficient');
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'decision_not_supported');
  assert.match(r.body.error, /\$1,500\.00\) is \$1,275\.00 short of the increase \(\$2,775\.00\): amend the requisition first/);
  assert.deepEqual(r.body.allowed, ['amend_requisition', 'refer_for_review']);
  r = await decide('amend_requisition');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const rested = JSON.parse(r.body.event.body).rested_on;
  assert.deepEqual({ adjustment: rested.adjustment_cents, balance: rested.unobligated_cents, covers: rested.covers, short: rested.shortfall_cents }, { adjustment: 277_500, balance: 150_000, covers: false, short: 127_500 }, 'the decision carries the figures it rested on');
  let d = await detail(avery.token, id);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'amend_requisition').status, 'current', 'the amendment is now a step of this case');

  // A balance that covers it to the cent is sufficient, and no amendment is needed.
  const exact = await umtCase();
  await post(avery.token, `/api/work/items/${exact}/claim`, {});
  await readyToDecide(avery.token, exact, '2,775.00');
  r = await entry(avery.token, exact, { kind: 'decision', decision: 'funding_decision', choice: 'funding_sufficient', rationale: 'The balance covers the increase.', step: 'funding_decision' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(JSON.parse(r.body.event.body).rested_on.covers, true);
  d = await detail(avery.token, exact);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'funding_decision').status, 'done');
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'amend_requisition').status, 'skipped');

  // The figures move after the decision: a later reading of the balance no longer covers it, and the decision says so.
  await entry(avery.token, exact, { kind: 'observation', field: 'requisition_funding', amount: '2,000.00', system: 'DAI', step: 'record_funding' });
  d = await detail(avery.token, exact);
  const stale = d.case.progress.steps.find((s: any) => s.key === 'funding_decision');
  assert.equal(stale.status, 'attention');
  assert.match(stale.note, /The figures no longer support this decision\..*\$775\.00 short.*Decide again\./);
});

test('a zero or downward adjustment stops the case: it is referred for review, never funded or amended', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  for (const body of [
    { kind: 'observation', field: 'umt_amount', amount: '300.00', system: 'DAI', step: 'identify' },
    { kind: 'observation', field: 'current_award', amount: '10,000.00', system: 'DAI', step: 'research_award' },
    { kind: 'observation', field: 'invoice_amount', amount: '9,700.00', system: 'DAI', reference: 'INV-Z', step: 'research_award' },
    { kind: 'observation', field: 'requisition_funding', amount: '50,000.00', system: 'DAI', step: 'record_funding' },
  ]) assert.equal((await entry(avery.token, id, body)).status, 201);
  assert.equal((await post(avery.token, `/api/work/items/${id}/calculate`)).status, 201);
  for (const choice of ['funding_sufficient', 'amend_requisition']) {
    const r = await entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice, rationale: 'The balance is ample.' });
    assert.equal(r.status, 409, `${choice}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, 'decision_not_supported');
    assert.match(r.body.error, /The candidate adjustment is zero, which is not an increase to fund\. Stop and refer it for review\./);
    assert.deepEqual(r.body.allowed, ['refer_for_review']);
  }
  const referred = await entry(avery.token, id, { kind: 'decision', decision: 'funding_decision', choice: 'refer_for_review', rationale: 'Invoices and the UMT amount equal the award; nothing to increase.' });
  assert.equal(referred.status, 201, JSON.stringify(referred.body));
  const d = await detail(avery.token, id);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'funding_decision').note, 'Referred for review.');

  const at = (seq: number, kind: string, body: Record<string, unknown>): CaseEvent => ({ id: `e${seq}`, kind, actor_id: 'a', occurred_at: `2026-12-0${seq}T12:00:00.000Z`, supersedes_id: null, seq, body });
  const downward = fundingTest([
    at(1, 'observation', { field: 'requisition_funding', amount_cents: 9_999_999 }),
    at(2, 'calculation', { formula: 'umt2way_award_adjustment', adjustment_cents: -1, inputs: [] }),
  ]);
  assert.ok(downward.ok);
  assert.deepEqual(downward.allowed, ['refer_for_review'], 'however large the balance');
});

test('every invoice billed counts, one not yet posted is flagged pending, and the same invoice read again counts once', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  for (const body of [
    { kind: 'observation', field: 'umt_amount', amount: '$4,300.00', system: 'DAI', step: 'identify' },
    { kind: 'observation', field: 'current_award', amount: '91,250', system: 'DAI', step: 'research_award' },
    { kind: 'observation', field: 'pending_invoice_amount', amount: '44,725.00', system: 'WAWF', reference: 'INV-B', step: 'research_award' },
  ]) assert.equal((await entry(avery.token, id, body)).status, 201);
  let d = await detail(avery.token, id);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'research_award').status, 'done', 'an invoice that has only been billed is still an invoice on the line');
  let calc = JSON.parse((await post(avery.token, `/api/work/items/${id}/calculate`)).body.body);
  assert.equal(calc.invoice_total_cents, 4_472_500);
  assert.equal(calc.pending_invoice_cents, 4_472_500);
  assert.equal(calc.pending_invoices, 1);

  await entry(avery.token, id, { kind: 'observation', field: 'invoice_amount', amount: '45,000.00', system: 'DAI', reference: 'INV-A', step: 'research_award' });
  calc = JSON.parse((await post(avery.token, `/api/work/items/${id}/calculate`)).body.body);
  assert.equal(calc.invoice_total_cents, 8_972_500, 'posted and pending both count');
  assert.equal(calc.adjustment_cents, 277_500);
  assert.deepEqual({ cents: calc.pending_invoice_cents, n: calc.pending_invoices }, { cents: 4_472_500, n: 1 });
  assert.ok(calc.inputs.some((i: any) => /\(INV-B\), not yet posted$/.test(i.label)), 'the pending one is named as pending among the inputs');
  d = await detail(avery.token, id);
  assert.equal(d.case.latest_calculation.pending_invoices, 1, 'and the case page is told');

  // It posts: read again under the same number, on this one award, it is the same invoice, now posted.
  await entry(avery.token, id, { kind: 'observation', field: 'invoice_amount', amount: '44,725.00', system: 'DAI', reference: 'inv-b', step: 'research_award' });
  d = await detail(avery.token, id);
  assert.equal(d.case.latest_calculation.stale, true, 'the earlier figure no longer describes the case');
  calc = JSON.parse((await post(avery.token, `/api/work/items/${id}/calculate`)).body.body);
  assert.equal(calc.invoice_total_cents, 8_972_500, 'counted once');
  assert.equal(calc.pending_invoices, undefined);
  assert.equal(calc.pending_invoice_cents, undefined);

  // A case begun before 0.3.0 has no such field, so nothing is recorded as pending there.
  const old = await umtCase(undefined, '0.2.0');
  await post(avery.token, `/api/work/items/${old}/claim`, {});
  assert.equal((await detail(avery.token, old)).case.procedure.steps.find((s: any) => s.key === 'research_award').fields.some((f: any) => f.key === 'pending_invoice_amount'), false);
});

test('the case page is told what a 2-Way UMT resolves on, and which line and kind of line it is', async () => {
  const id = await umtCase();
  await post(avery.token, `/api/work/items/${id}/claim`, {});
  const d = await detail(avery.token, id);
  assert.deepEqual(d.case.resolution.checks.map((c: any) => c.check), ['condition_cleared']);
  assert.equal(d.case.resolution.checks[0].label, 'The line is gone from the next UMT report');
  assert.deepEqual(d.case.resolution.needs.map((c: any) => c.check), ['invoice_posted', 'payment_matched']);
  const keys = d.case.procedure.steps.map((s: any) => s.key);
  assert.ok(keys.indexOf('verify_invoice') < keys.indexOf('verify_matched') && keys.indexOf('verify_matched') < keys.indexOf('verify_cleared'));
  assert.equal(d.case.procedure.steps.find((s: any) => s.key === 'submit_modification').gate, 'funds_check_passed');

  // A supply line counts units, a service line dollars: which one this is is recorded, never guessed.
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'line_type', value_text: 'both', step: 'identify' })).status, 400);
  const line = await entry(avery.token, id, { kind: 'observation', field: 'line_type', value_text: 'service', step: 'identify' });
  assert.equal(line.status, 201, JSON.stringify(line.body));
  assert.equal(JSON.parse(line.body.event.body).display, 'Service line (quantities are dollars)');
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'po_line', value_text: '0002', step: 'identify' })).status, 201);
});

// ---------------------------------------------------------------------------------------------------------------------
// Who resolves a verified case (ADR-0062).

/** A case with all three results verified by whoever holds it. */
async function verifiedCase(token: string) {
  const id = await umtCase();
  await post(token, `/api/work/items/${id}/claim`, {});
  await verifyUmtPrerequisites(app, token, id);
  const v = await entry(token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 2026-12-01: line no longer listed', step: 'verify_cleared' });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  return id;
}
const settings = (work: Record<string, unknown>) => app.call('PATCH', '/api/orgs/G8/configuration/settings', { token: op.token, body: { work } });
const closing = (id: string) => (app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'work_closed' AND entity_id = ? ORDER BY seq DESC LIMIT 1").get(id) as { detail: string }).detail;

test('whoever verified a case’s outcome does not also resolve it: a second person does', async () => {
  const id = await verifiedCase(avery.token);
  let d = await detail(avery.token, id);
  assert.equal(d.case.resolution.met.ok, true);
  assert.equal(d.case.resolution.verified_by, avery.id);
  assert.deepEqual(d.case.resolution.second_person, { required: true, you_verified: true });

  const own = await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Verified cleared.' });
  assert.equal(own.status, 403, JSON.stringify(own.body)); assert.equal(own.body.code, 'second_person_required');
  const byEdit = await app.call('PATCH', `/api/work/items/${id}`, { token: avery.token, body: { state: 'resolved' } });
  assert.equal(byEdit.status, 403, 'the generic edit is no way round it'); assert.equal(byEdit.body.code, 'second_person_required');
  assert.notEqual((await detail(avery.token, id)).case.stage, 'resolved');

  assert.deepEqual((await detail(chen.token, id)).case.resolution.second_person, { required: true, you_verified: false });
  const closed = await post(chen.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Checked the report and the match: cleared.' });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  d = await detail(avery.token, id);
  assert.equal(d.case.resolution.self_resolved, false);
  const resolved = d.case.events.find((e: any) => e.kind === 'resolved');
  assert.equal(resolved.actor_id, chen.id);
  assert.equal(resolved.body.self_resolved, undefined);
  assert.equal(closing(id), 'resolved');

  // The result that stands is the one that counts: checked again by a second person, the first may close it.
  const again = await verifiedCase(avery.token);
  assert.equal((await post(avery.token, `/api/work/items/${again}/handoff`, { to_user_id: chen.id, note: 'Please check the next report yourself.' })).status, 200);
  assert.equal((await entry(chen.token, again, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 2026-12-02: still not listed', step: 'verify_cleared' })).status, 201);
  assert.equal((await post(chen.token, `/api/work/items/${again}/stage`, { stage: 'resolved' })).body.code, 'second_person_required', 'now Chen is the one who verified it');
  assert.equal((await post(avery.token, `/api/work/items/${again}/stage`, { stage: 'resolved', reason: 'Chen re-checked it.' })).status, 200);
});

test('a Unit Instance may let the same person resolve, and the case then says so for good', async () => {
  const before = await verifiedCase(avery.token);
  const off = await settings({ resolveBySecondPerson: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.work.resolveBySecondPerson, false);
  const said = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'unit_settings_updated' ORDER BY seq DESC LIMIT 1").get() as { detail: string };
  assert.match(said.detail, /who resolves a verified case: a second person → the same person may/);
  let viaStage: string;
  let viaEdit: string;
  try {
    assert.deepEqual((await detail(avery.token, before)).case.resolution.second_person, { required: false, you_verified: true });
    viaStage = before;
    const own = await post(avery.token, `/api/work/items/${viaStage}/stage`, { stage: 'resolved', reason: 'Verified cleared.' });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    viaEdit = await verifiedCase(avery.token);
    assert.equal((await app.call('PATCH', `/api/work/items/${viaEdit}`, { token: avery.token, body: { state: 'resolved' } })).status, 200);
    for (const id of [viaStage, viaEdit]) {
      const d = await detail(chen.token, id);
      assert.equal(d.case.resolution.self_resolved, true, 'anyone who opens it is told');
      assert.equal(d.case.events.find((e: any) => e.kind === 'resolved').body.self_resolved, true, 'it is on the sealed history');
      assert.equal(d.case.integrity.status, 'verified');
      assert.match(closing(id), /^resolved; resolved by the person who verified its outcome$/, 'and in the audit trail');
    }
  } finally {
    assert.equal((await settings({ resolveBySecondPerson: true })).status, 200);
  }
  // Turning the rule back on does not unsay it.
  assert.equal((await detail(chen.token, viaStage)).case.resolution.self_resolved, true);
  // Reopened and closed by somebody else, it stands on a second person's word, and says that.
  assert.equal((await post(chen.token, `/api/work/items/${viaStage}/stage`, { stage: 'researching', reason: 'Looking at it again.' })).status, 200);
  assert.equal((await detail(chen.token, viaStage)).case.resolution.self_resolved, false, 'not resolved, so not self-resolved');
  assert.equal((await post(avery.token, `/api/work/items/${viaStage}/stage`, { stage: 'resolved' })).body.code, 'second_person_required');
  assert.equal((await post(chen.token, `/api/work/items/${viaStage}/stage`, { stage: 'resolved', reason: 'Confirmed.' })).status, 200);
  assert.equal((await detail(chen.token, viaStage)).case.resolution.self_resolved, false);

  // A case resolved before the rule existed says so as well: it is read from the history, not from a flag.
  const at = (seq: number, kind: string, actor: string, body: Record<string, unknown> = {}): CaseEvent => ({ id: `h${seq}`, kind, actor_id: actor, occurred_at: `2026-0${seq}-01T12:00:00.000Z`, supersedes_id: null, seq, body });
  const old = [at(1, 'verification', 'a', { check: 'condition_cleared', result: 'verified' }), at(2, 'resolved', 'a')];
  assert.deepEqual(selfResolved(UMT_2WAY_V020, old), { resolver: 'a', verifier: 'a', self: true });
  assert.equal(selfResolved(UMT_2WAY_V020, [old[0], at(2, 'resolved', 'b')])!.self, false);
  assert.equal(selfResolved(UMT_2WAY_V020, [...old, at(3, 'reopened', 'b')]), null);
});

test('work on one person’s own list has no second person to ask: its owner resolves it, and it says so', async () => {
  const made = await post(avery.token, '/api/work/items', { title: 'Own 2-Way UMT practice case', reference: 'SYN-OWN-1', visibility: 'private' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id as string;
  assert.equal((await post(avery.token, `/api/work/items/${id}/procedure`, { key: UMT_2WAY.key })).status, 200);
  await verifyUmtPrerequisites(app, avery.token, id);
  assert.equal((await entry(avery.token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report 2026-12-01', step: 'verify_cleared' })).status, 201);
  assert.deepEqual((await detail(avery.token, id)).case.resolution.second_person, { required: false, you_verified: true });
  assert.equal((await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Cleared.' })).status, 200);
  assert.equal((await detail(avery.token, id)).case.resolution.self_resolved, true);
});
