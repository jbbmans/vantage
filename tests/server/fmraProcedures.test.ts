import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { PROCEDURES, PROCEDURE_VERSIONS, UMT_2WAY, UMT_2WAY_V010, progress, suggestProcedure, procedureFor, FORMULAS, resolutionChecks, closeoutExcess, type CaseEvent } from '../../shared/procedures.ts';
import { OBLIGATION_PROCEDURES } from '../../shared/obligationProcedures.ts';
import { caseIntegrity } from '../../server/services/caseSeal.ts';
import { methodFromText } from '../../shared/fmra/methods.ts';
import { diagnose } from '../../shared/fmra/diagnose.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let avery: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  avery = await app.register('avery');
  await enroll(app, op.token, 'G8', avery.id);
  avery = { ...avery, token: (await app.login('avery')).body.token };
});
after(async () => { await app.close(); });

const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const detail = async (token: string, id: string) => (await app.call('GET', `/api/work/items/${id}`, { token })).body;
const entry = (token: string, id: string, body: Record<string, unknown>) => post(token, `/api/work/items/${id}/entries`, body);

async function caseUnder(key: string, title = 'Open balance', reference = `SYN-${Math.floor(Math.random() * 90000 + 10000)}`) {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title, reference });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const applied = await post(op.token, `/api/work/items/${made.body.id}/procedure`, { key });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.equal((await post(avery.token, `/api/work/items/${made.body.id}/claim`)).status, 200);
  return made.body.id as string;
}

const balances = async (id: string, figures: Record<string, string | null>, method?: string) => {
  if (method) assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'purchase_method', value_text: method, step: 'observe_balances' })).status, 201);
  for (const [field, amount] of Object.entries(figures)) {
    const r = await entry(avery.token, id, amount == null ? { kind: 'observation', field, not_shown: true, step: 'observe_balances' } : { kind: 'observation', field, amount, step: 'observe_balances' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
};

test('every version stays published, and a pinned version is run exactly or not at all', () => {
  assert.equal(PROCEDURES.umt_2way_po_qty.version, '0.3.0');
  assert.ok(PROCEDURE_VERSIONS.umt_2way_po_qty['0.1.0'], 'the first version is still there');
  assert.ok(PROCEDURE_VERSIONS.umt_2way_po_qty['0.2.0'], 'and the one the validated workflow replaced');
  assert.equal(procedureFor('umt_2way_po_qty', '0.2.0')!.authority, 'sme_walkthrough', 'an older version keeps the authority it was published with');
  assert.equal(procedureFor('umt_2way_po_qty', '0.2.0')!.steps.find((s) => s.key === 'submit_modification')!.gate, 'funds_check', 'and its own controls');
  assert.equal(procedureFor('umt_2way_po_qty', '0.1.0'), UMT_2WAY_V010);
  assert.equal(procedureFor('umt_2way_po_qty', '9.9.9'), null, 'an unknown version is never silently swapped for another');
  assert.ok(!UMT_2WAY_V010.steps.some((s) => s.key === 'non1081_match'));
  assert.ok(UMT_2WAY.steps.some((s) => s.key === 'non1081_match'));
  for (const key of ['umt_four_stage', 'ocmt_research', 'udou_research', 'dou_research', 'oto_research', 'invoice_hold', 'feeder_reject', 'interface_error']) {
    const p = PROCEDURES[key];
    assert.ok(p, key);
    assert.equal(p.authority, 'training_reference', `${key} says where it comes from`);
    assert.ok(p.steps.every((s) => s.help.path === null), `${key} publishes no guessed screen path`);
    assert.ok(p.steps.some((s) => s.kind === 'verification' && s.check === 'condition_cleared') || p.resolvesOn?.length, `${key} resolves on a verification`);
  }
});

test('a case pinned to an older version runs it, and moving to the current one is an attributed migration', async () => {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: '2-Way UMT', reference: 'SYN-PIN-1' });
  const id = made.body.id;
  // A case started before 0.2.0 existed.
  app.ctx.db.prepare("UPDATE work_items SET procedure_key = 'umt_2way_po_qty', procedure_version = '0.1.0' WHERE id = ?").run(id);
  let d = await detail(op.token, id);
  assert.equal(d.case.procedure.pinned_version, '0.1.0');
  assert.equal(d.case.procedure.newer_version, '0.3.0');
  assert.ok(!d.case.procedure.steps.some((s: any) => s.key === 'non1081_match'), 'it runs exactly the version it began under');

  const moved = await post(op.token, `/api/work/items/${id}/procedure`, { key: 'umt_2way_po_qty' });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  d = await detail(op.token, id);
  assert.equal(d.case.procedure.pinned_version, '0.3.0');
  const applied = d.case.events.filter((e: any) => e.kind === 'procedure_applied').at(-1);
  assert.equal(applied.body.from_version, '0.1.0');
  assert.equal(applied.actor_id, op.id);
  assert.equal((await post(op.token, `/api/work/items/${id}/procedure`, { key: 'umt_2way_po_qty' })).status, 400, 'already current');
});

test('a case pinned to a version this build lacks refuses procedure writes but still refuses unverified resolution', async () => {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'From the future', reference: 'SYN-FUT-1' });
  const id = made.body.id;
  app.ctx.db.prepare("UPDATE work_items SET procedure_key = 'umt_2way_po_qty', procedure_version = '7.0.0' WHERE id = ?").run(id);
  const d = await detail(op.token, id);
  assert.ok(d.case.procedure_unavailable);
  assert.equal((await entry(op.token, id, { kind: 'observation', field: 'umt_amount', amount: '5' })).status, 409);
  assert.equal((await entry(op.token, id, { kind: 'note', text: 'Reading only.' })).status, 201, 'a note needs no procedure rule');
  const r = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved' });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'verification_required');
});

test('the older PATCH path cannot resolve procedure work without its verification', async () => {
  const id = await caseUnder('umt_2way_po_qty', '2-Way UMT', 'SYN-PATCH-1');
  const patched = await app.call('PATCH', `/api/work/items/${id}`, { token: op.token, body: { state: 'resolved' } });
  assert.equal(patched.status, 409, JSON.stringify(patched.body));
  assert.equal(patched.body.code, 'verification_required');
  const na = await app.call('PATCH', `/api/work/items/${id}`, { token: op.token, body: { state: 'not_applicable' } });
  assert.equal(na.status, 409, 'not applicable needs a reason, which PATCH cannot carry');
  assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage: 'not_applicable' })).status, 400, 'the stage path asks for the reason');
  assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage: 'not_applicable', reason: 'Duplicate of SYN-PATCH-2.' })).status, 200);
});

test('an open commitment: not-shown is its own fact, the residual is calculated, and conditional steps wait on the decision', async () => {
  const id = await caseUnder('ocmt_research');
  await balances(id, { commitment_amount: '100.00', obligation_amount: null, delivered_amount: null, paid_amount: null }, 'gpc');
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'commitment_amount', not_shown: true, amount: '5' })).status, 400, 'an amount or not shown, not both');
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'purchase_method', value_text: 'barter' })).status, 400, 'a method must be one the reference teaches');

  const calc = await post(avery.token, `/api/work/items/${id}/calculate`);
  assert.equal(calc.status, 201, JSON.stringify(calc.body));
  const body = JSON.parse(calc.body.body);
  assert.equal(body.formula, 'lifecycle_residual');
  assert.equal(body.findings[0].condition, 'ocmt');
  assert.equal(body.findings[0].residual_cents, 10_000);
  assert.equal(body.findings[0].pattern, 'full');
  assert.ok(body.inputs.some((i: any) => i.not_shown), 'a not-shown figure is cited as not shown');

  let d = await detail(avery.token, id);
  const statusOf = (key: string) => d.case.progress.steps.find((s: any) => s.key === key).status;
  assert.equal(statusOf('recoup_commitment'), 'conditional', 'a branch waits on its decision rather than posing as the next step');
  assert.equal(d.case.progress.next, 'research');

  await entry(avery.token, id, { kind: 'observation', field: 'ksd_request', value_text: 'Approved UPR in iProcurement', step: 'research' });
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'ocmt_cause', choice: 'requirement_invalid', rationale: 'CRO confirms the requirement was cancelled.' })).status, 201);
  d = await detail(avery.token, id);
  assert.equal(statusOf('amend_requisition'), 'skipped');
  assert.equal(d.case.progress.next, 'confirm_invalid');

  const early = await entry(avery.token, id, { kind: 'action_submitted', step: 'recoup_commitment', reference: 'REQ-AMD-1' });
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'evidence_required', 'no recoup until invalidity is confirmed');
  const wrongBranch = await entry(avery.token, id, { kind: 'action_submitted', step: 'amend_requisition', reference: 'X' });
  assert.equal(wrongBranch.body.code, 'step_not_applicable');

  await entry(avery.token, id, { kind: 'verification', check: 'requirement_invalidity_confirmed', result: 'verified', reference: 'CRO email 2026-09-20' });
  const recoup = await entry(avery.token, id, { kind: 'action_submitted', step: 'recoup_commitment', reference: 'REQ-AMD-1' });
  assert.equal(recoup.status, 201, JSON.stringify(recoup.body));
  assert.ok(JSON.parse(recoup.body.event.body).relied_on.event_id, 'the submission names the verification it relied on');

  assert.equal((await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'resolved' })).body.code, 'verification_required');
  await entry(avery.token, id, { kind: 'external_event', step: 'recoup_commitment', event: 'posted', system: 'DAI' });
  await entry(avery.token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'OAS OCMT report 2026-09-24' });
  const done = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Recouped and verified.' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
});

test('a valid open balance resolves on its validation, not on a clearing that will never come', async () => {
  const id = await caseUnder('udou_research');
  await balances(id, { commitment_amount: '100', obligation_amount: '100', delivered_amount: '50', paid_amount: '50' }, 'gcss');
  await entry(avery.token, id, { kind: 'decision', decision: 'udou_cause', choice: 'valid_back_order', rationale: 'GCSS-MC shows the remaining items on back-order, ETA 15 Oct.' });
  await entry(avery.token, id, { kind: 'verification', check: 'balance_validated', result: 'verified', reference: 'GCSS-MC back-order status 2026-09-24' });
  const d = await detail(avery.token, id);
  assert.equal(d.case.resolution.met.check, 'balance_validated');
  assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Valid back-order.' })).status, 200);
});

test('no receipt is recorded to clear a UDOU until delivery is evidenced', async () => {
  const id = await caseUnder('udou_research');
  await entry(avery.token, id, { kind: 'decision', decision: 'udou_cause', choice: 'missing_receipt', rationale: 'Warehouse says it arrived.' });
  const r = await entry(avery.token, id, { kind: 'action_submitted', step: 'record_receipt', reference: 'RCPT-1' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /merely to remove an open balance/);
});

test('a DOU cause cannot be chosen before the payment evidence is reviewed', async () => {
  const id = await caseUnder('dou_research');
  const early = await entry(avery.token, id, { kind: 'decision', decision: 'dou_cause', choice: 'payment_pending', rationale: 'Probably DFAS.' });
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'evidence_required');
  await entry(avery.token, id, { kind: 'verification', check: 'payment_evidence_reviewed', result: 'verified', reference: 'Hold and UMT reports 2026-09-24: not listed' });
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'dou_cause', choice: 'payment_pending', rationale: 'Internal checks clean; payment scheduled.' })).status, 201);
});

test('a quantity is a count: an amount is refused on it, alone or beside the count', async () => {
  const id = await caseUnder('invoice_hold');
  for (const body of [{ amount: '30' }, { amount: '30', value_text: '30' }]) {
    const r = await entry(avery.token, id, { kind: 'observation', field: 'quantity_billed', ...body });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error, 'Quantity billed is a count, not an amount.');
  }
  const counted = await entry(avery.token, id, { kind: 'observation', field: 'quantity_billed', value_text: '30', text: 'Line 0003 of the invoice.' });
  assert.equal(counted.status, 201, JSON.stringify(counted.body));
  assert.equal(JSON.parse(counted.body.event.body).display, '30');
});

test('a UMT billed above its PO line: shortfall calculated, award change gated on a validated bill, NON-1081 before clearing', async () => {
  const id = await caseUnder('umt_four_stage', 'UMT: Billed AMT is greater than PO line AMT');
  await entry(avery.token, id, { kind: 'observation', field: 'error_text', value_text: 'Billed AMT is greater than PO line AMT', step: 'identify' });
  await entry(avery.token, id, { kind: 'observation', field: 'umt_amount', amount: '1,120.00', step: 'identify' });
  await entry(avery.token, id, { kind: 'observation', field: 'po_line_amount', amount: '10,000.00', step: 'research' });
  await entry(avery.token, id, { kind: 'observation', field: 'billed_amount', amount: '11,120.00', step: 'research' });
  await entry(avery.token, id, { kind: 'decision', decision: 'umt_cause', choice: 'billed_exceeds_po_line', rationale: 'Invoice matches a valid price change.' });

  let d = await detail(avery.token, id);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'submit_1081').status, 'skipped', 'the 1081 route is not this cause’s route');
  const calc = await post(avery.token, `/api/work/items/${id}/calculate`);
  assert.equal(calc.status, 201, JSON.stringify(calc.body));
  assert.equal(JSON.parse(calc.body.body).shortfall_cents, 112_000);

  assert.equal((await entry(avery.token, id, { kind: 'action_submitted', step: 'modify_award', reference: 'MOD-1' })).body.code, 'evidence_required');
  await entry(avery.token, id, { kind: 'verification', check: 'billed_amount_validated', result: 'verified', reference: 'Contract mod P00003 price' });
  assert.equal((await entry(avery.token, id, { kind: 'action_submitted', step: 'modify_award', reference: 'MOD-1' })).status, 201);
  await entry(avery.token, id, { kind: 'external_event', step: 'modify_award', event: 'posted', system: 'DAI' });
  d = await detail(avery.token, id);
  assert.equal(d.case.progress.next, 'non1081', 'fixing the cause is not done while the payment is unmatched');
});

test('a calculation goes stale when an input is corrected or a newer reading arrives, until it is run again', async () => {
  const id = await caseUnder('umt_2way_po_qty', '2-Way UMT', 'SYN-STALE-1');
  for (const body of [
    { kind: 'observation', field: 'umt_amount', amount: '4300', step: 'identify' },
    { kind: 'observation', field: 'current_award', amount: '91250', step: 'research_award' },
    { kind: 'observation', field: 'invoice_amount', amount: '45000', reference: 'INV-A', step: 'research_award' },
  ]) assert.equal((await entry(avery.token, id, body)).status, 201);
  await post(avery.token, `/api/work/items/${id}/calculate`);
  let d = await detail(avery.token, id);
  assert.equal(d.case.latest_calculation.stale, false);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'calculate').status, 'done');

  const award = d.case.events.find((e: any) => e.kind === 'observation' && e.body.field === 'current_award');
  await entry(avery.token, id, { kind: 'observation', field: 'current_award', amount: '91000', supersedes: award.id });
  d = await detail(avery.token, id);
  assert.equal(d.case.latest_calculation.stale, true);
  assert.match(d.case.latest_calculation.reasons[0], /Current award was corrected/);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'calculate').status, 'attention');

  await post(avery.token, `/api/work/items/${id}/calculate`);
  d = await detail(avery.token, id);
  assert.equal(d.case.latest_calculation.stale, false);
  assert.equal(d.case.calculations.length, 2, 'the earlier result stays in the history, marked stale');
  assert.equal(d.case.calculations[0].stale, true);
});

test('a case history is sealed, and a changed, removed or inserted entry breaks the seal', async () => {
  const id = await caseUnder('ocmt_research');
  await balances(id, { commitment_amount: '10', obligation_amount: null, delivered_amount: null, paid_amount: null });
  const d = await detail(avery.token, id);
  assert.equal(d.case.integrity.status, 'verified');
  const { db } = app.ctx;
  const target = db.prepare("SELECT id FROM work_events WHERE work_item_id = ? AND kind = 'observation' LIMIT 1").get(id) as { id: string };
  db.exec('DROP TRIGGER work_events_append_only_update');
  try {
    db.prepare(`UPDATE work_events SET body = json_set(body, '$.amount_cents', 999999) WHERE id = ?`).run(target.id);
    const broken = caseIntegrity(app.ctx, id);
    assert.equal(broken.status, 'broken');
    assert.match(broken.reason!, /changed after it was recorded/);
  } finally {
    db.exec(`CREATE TRIGGER work_events_append_only_update BEFORE UPDATE ON work_events BEGIN SELECT RAISE(ABORT, 'work_events is append-only; record a correction instead'); END;`);
  }
  const other = await caseUnder('ocmt_research');
  db.prepare(`INSERT INTO work_events (id, work_item_id, unit_id, actor_id, kind, body, occurred_at, created_at) VALUES ('forged-1', ?, 'G8', ?, 'note', '{"text":"forged"}', ?, ?)`)
    .run(other, avery.id, new Date().toISOString(), new Date().toISOString());
  assert.equal(caseIntegrity(app.ctx, other).status, 'broken', 'an entry written around Vantage is not in the chain');
  const audit = await app.call('GET', '/api/platform/integrity', { token: op.token });
  assert.equal(audit.status, 200, JSON.stringify(audit.body));
  assert.equal(audit.body.cases.ok, false);
  assert.ok(audit.body.cases.broken.length >= 2);
});

test('removing a history’s seals, or every entry under a head, is reported as broken rather than unsealed', async () => {
  const stripped = await caseUnder('ocmt_research');
  await balances(stripped, { commitment_amount: '25', obligation_amount: null, delivered_amount: null, paid_amount: null });
  const emptied = await caseUnder('ocmt_research');
  const { db } = app.ctx;
  assert.equal(caseIntegrity(app.ctx, stripped).status, 'verified');
  // Somebody with the database file and not the secret: the append-only triggers are the first thing they remove.
  db.exec('DROP TRIGGER work_events_append_only_delete; DROP TRIGGER work_event_seals_append_only_delete;');
  try {
    db.prepare('DELETE FROM work_event_seals WHERE work_item_id = ?').run(stripped);
    db.prepare('DELETE FROM work_event_heads WHERE work_item_id = ?').run(stripped);
    const result = caseIntegrity(app.ctx, stripped);
    assert.equal(result.status, 'broken', 'a sealed instance never holds an unsealed history');
    assert.match(result.reason!, /no seals/);

    db.prepare('DELETE FROM work_event_seals WHERE work_item_id = ?').run(emptied);
    db.prepare('DELETE FROM work_events WHERE work_item_id = ?').run(emptied);
    assert.equal(caseIntegrity(app.ctx, emptied).status, 'broken', 'a head with nothing under it is a removed history');
  } finally {
    db.exec(`CREATE TRIGGER work_events_append_only_delete BEFORE DELETE ON work_events FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1' BEGIN SELECT RAISE(ABORT, 'work_events is append-only; record a correction instead'); END;
      CREATE TRIGGER work_event_seals_append_only_delete BEFORE DELETE ON work_event_seals FOR EACH ROW WHEN COALESCE((SELECT value FROM meta WHERE key = 'demo_database'), '0') <> '1' BEGIN SELECT RAISE(ABORT, 'work_event_seals is append-only'); END;`);
  }

  const all = await app.call('GET', '/api/platform/integrity', { token: op.token });
  const ids = all.body.cases.broken.map((b: { work_item_id: string }) => b.work_item_id);
  assert.ok(ids.includes(stripped) && ids.includes(emptied), JSON.stringify(all.body.cases));
});

test('an import can apply procedures by condition, seed the figures, and a revised sheet supersedes only the source’s own values', async () => {
  const csv = [
    'Document,Condition,Method,Commitment,Obligation,Delivered,Paid,Due',
    'OB-1,Open commitment,GPC,100.00,-,-,-,2026-10-01',
    'OB-2,Undelivered order,GCSS-MC,100.00,100.00,50.00,50.00,2026-10-02',
    'OB-3,Travel order,TDY,-,100.00,-,-,2026-10-03',
    'OB-4,Payment with no home,,-,-,-,25.00,2026-10-04',
  ].join('\n');
  const upload = (text: string) => app.call('POST', '/api/work/sources', { token: op.token, raw: Buffer.from(text), headers: { 'content-type': 'text/csv', 'x-filename': 'balances.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
  const plan = (sourceId: string) => ({
    source_file_id: sourceId, sheet_name: 'balances.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', procedure: 'auto',
    mapping: { Document: 'reference', Condition: 'title', Method: 'purchase_method', Commitment: 'commitment', Obligation: 'obligation', Delivered: 'delivered', Paid: 'paid', Due: 'due_date' },
  });
  const src = await upload(csv);
  assert.equal(src.status, 201, JSON.stringify(src.body));
  const preview = await post(op.token, '/api/work/imports/preview', plan(src.body.id));
  assert.deepEqual(preview.body.procedures, { ocmt_research: 1, udou_research: 1, oto_research: 1, umt_four_stage: 1 });
  const job = await post(op.token, '/api/work/imports', plan(src.body.id));
  assert.equal(job.status, 201, JSON.stringify(job.body));
  assert.equal(job.body.procedures_applied, 4);

  const list = (await app.call('GET', '/api/work/items?q=OB-', { token: op.token })).body.items;
  const byRef = Object.fromEntries(list.map((i: any) => [i.reference, i]));
  assert.equal(byRef['OB-3'].procedure_key, 'oto_research');
  let d = await detail(op.token, byRef['OB-2'].id);
  const seeded = d.case.events.filter((e: any) => e.kind === 'observation');
  assert.ok(seeded.every((e: any) => e.body.source === 'source_file' && e.actor_id === null), 'seeded values are the source’s, labelled so');
  assert.equal(seeded.find((e: any) => e.body.field === 'purchase_method').body.value_text, 'gcss');
  d = await detail(op.token, byRef['OB-1'].id);
  assert.equal(d.case.events.find((e: any) => e.body.field === 'obligation_amount').body.not_shown, true, 'a dash is recorded as not shown');

  const ob2 = byRef['OB-2'].id;
  await post(avery.token, `/api/work/items/${ob2}/claim`);
  await entry(avery.token, ob2, { kind: 'observation', field: 'ksd_receipt', value_text: 'DD 1348-1A for half the items', step: 'research' });
  await post(avery.token, `/api/work/items/${ob2}/calculate`);
  const src2 = await upload(csv.replace('100.00,100.00,50.00,50.00', '100.00,100.00,80.00,50.00'));
  const again = await post(op.token, '/api/work/imports', plan(src2.body.id));
  assert.equal(again.status, 201, JSON.stringify(again.body));
  d = await detail(avery.token, ob2);
  const revised = d.case.events.find((e: any) => e.kind === 'source_revised');
  assert.ok(revised, 'the source change is its own event in the history');
  assert.ok(revised.body.changes.some((c: any) => c.field === 'Delivered' && c.from === '50.00' && c.to === '80.00'));
  const delivered = d.case.events.filter((e: any) => e.kind === 'observation' && e.body.field === 'delivered_amount');
  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].superseded, true, 'the old sheet value is superseded, not erased');
  assert.equal(delivered[1].body.amount_cents, 8_000);
  assert.ok(d.case.events.some((e: any) => e.body.field === 'ksd_receipt' && !e.superseded), 'research a person recorded is untouched');
  assert.equal(d.case.latest_calculation.stale, true, 'the calculation built on the old figure is stale');
  assert.ok(d.item.source_changed_at, 'the holder is told the source changed');
});

test('the figure columns of a sheet are read as its Amount column is, and a figure that cannot be read is said beside its row', async () => {
  const sheet = (...rows: string[]) => ['Document,Condition,Commitment,Obligation,Delivered,Paid', ...rows].join('\n');
  const upload = async (text: string) => {
    const made = await app.call('POST', '/api/work/sources', { token: op.token, raw: Buffer.from(text), headers: { 'content-type': 'text/csv', 'x-filename': 'figures.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id as string;
  };
  const plan = (sourceId: string, procedure: string | null) => ({
    source_file_id: sourceId, sheet_name: 'figures.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', procedure,
    mapping: { Document: 'reference', Condition: 'title', Commitment: 'commitment', Obligation: 'obligation', Delivered: 'delivered', Paid: 'paid' },
  });
  const warned = (rejections: Array<{ source_row: number; value?: string; field_warning?: boolean; reason: string }>) => rejections.map((r) => [r.source_row, r.value, r.field_warning]);

  // The procedure is chosen here, not read from the figures: a negative obligation is one the balance reader refuses.
  const line = 'FIG-1,Balance to research,"12,34","1,234.56-",1118.3800000000001,-';
  const job = await post(op.token, '/api/work/imports', plan(await upload(sheet(line)), 'udou_research'));
  assert.equal(job.status, 201, JSON.stringify(job.body));
  const item = (await app.call('GET', '/api/work/items?q=FIG-1', { token: op.token })).body.items[0];
  const figures = async (field: string) => (await detail(op.token, item.id)).case.events.filter((e: any) => e.kind === 'observation' && e.body.field === field);
  assert.deepEqual((await figures('commitment_amount')).map((e: any) => e.body.amount_cents), [], '12,34 is not guessed to be $1,234.00');
  assert.deepEqual((await figures('obligation_amount')).map((e: any) => e.body.amount_cents), [-123_456], 'a minus may follow the figure');
  assert.deepEqual((await figures('delivered_amount')).map((e: any) => e.body.amount_cents), [111_838], 'the noise of a formula is the cent it stands for');
  assert.deepEqual((await figures('paid_amount')).map((e: any) => e.body.not_shown), [true]);
  const said = JSON.parse(job.body.rejections);
  assert.deepEqual(warned(said), [[2, '12,34', true]], 'the row says so once, and a dash is a figure not shown, not one unread');
  assert.match(said[0].reason, /commas in this figure are not thousands separators.*Commitment column/);

  // Corrected to something that cannot be read, the cell takes nothing off the case, and the person importing is told so.
  const again = await post(op.token, '/api/work/imports', plan(await upload(sheet(line.replace('1118.3800000000001', '1118.385'))), 'udou_research'));
  assert.equal(again.body.updated_rows, 1, JSON.stringify(again.body));
  const reread = JSON.parse(again.body.rejections);
  assert.deepEqual(warned(reread), [[2, '12,34', true], [2, '1118.385', true]]);
  assert.match(reread[1].reason, /more than two decimal places.*Delivered column, and one already recorded in the document’s history stays\.$/);
  assert.deepEqual((await figures('delivered_amount')).map((e: any) => [e.body.amount_cents, e.superseded]), [[111_838, false]]);

  // With no procedure nothing is recorded in the history: the document is read from its row, which the reimport replaces.
  const bare = 'FIG-3,Balance to research,100.00,-,40.00,-';
  assert.equal((await post(op.token, '/api/work/imports', plan(await upload(sheet(bare)), null))).status, 201);
  const loose = (await app.call('GET', '/api/work/items?q=FIG-3', { token: op.token })).body.items[0];
  const says = async () => (await detail(op.token, loose.id)).case.diagnosis.sections.flatMap((s: any) => s.statements.map((x: any) => x.text)) as string[];
  assert.ok((await says()).includes('Delivered: $40.00.'));
  assert.equal((await post(op.token, '/api/work/imports', plan(await upload(sheet(bare.replace('40.00', '"4,0"'))), null))).body.updated_rows, 1);
  const after = await says();
  assert.ok(!after.some((t) => /^Delivered: \$/.test(t)), 'the figure of the earlier row is gone, and none is guessed');
  assert.ok(after.some((t) => /^Delivered.*: could not be read from the sheet\.$/.test(t)), after.join('\n'));
  assert.ok(after.some((t) => /^Paid.*: not shown on the report\.$/.test(t)), 'a dash is still a figure not shown');

  // What the preview reads in a row is what the import reads.
  const preview = await post(op.token, '/api/work/imports/preview', plan(await upload(sheet('FIG-2,Line seven,1118.3800000000001,1118.3800000000001,-,-')), 'auto'));
  assert.deepEqual(preview.body.procedures, { udou_research: 1 });
  assert.deepEqual(preview.body.readings.map((r: any) => [r.issue, r.how]), [['udou', 'figures']]);
});

test('a sheet’s method cell is read only where it names one method, and "non-travel" is not travel', () => {
  const read = (cell: string) => methodFromText(cell);
  for (const cell of ['tdy', 'TDY', 'TDY / DTS', 'DTS', 'Defense Travel', 'Travel', 'TAD', 'TAD/TDY', 'Temporary additional duty']) assert.equal(read(cell), 'tdy', cell);
  for (const cell of ['Non-travel', 'Non travel', 'NON-TRAVEL', 'Not travel', 'No travel', 'Nontravel']) assert.equal(read(cell), null, cell);
  // The same said with a space beside the hyphen, with the dash a spreadsheet puts in its place, or with "not" joined on.
  for (const cell of ['Non - travel', 'Non- travel', 'Non -travel', 'NON  -  TRAVEL', 'Non\u2013travel', 'Non \u2013 travel', 'Non\u2014travel', 'Non\u2011travel', 'Non: travel', 'Not-travel', 'Not - travel', 'No-travel', 'No \u2013 travel']) assert.equal(read(cell), null, JSON.stringify(cell));
  // A number after "No." is a document's number and negates nothing.
  for (const cell of ['Contract No. 12345', 'GPC no. 77']) assert.notEqual(read(cell), null, cell);
  for (const cell of ['GPC', 'Government Purchase Card', 'Government Purchase Card (GPC)', 'Purchase card']) assert.equal(read(cell), 'gpc', cell);
  for (const cell of ['Contract', 'Contracts', 'Contracting', 'RCO contract']) assert.equal(read(cell), 'contract', cell);
  for (const [cell, key] of [['MIPR', 'mipr'], ['Fuel', 'fuel'], ['Fuel farm', 'fuel'], ['ServMart', 'servmart'], ['Serv Mart', 'servmart'], ['Serv-Mart order', 'servmart'], ['GCSS-MC', 'gcss'], ['GCSSMC', 'gcss'], ['GCSS MC requisition', 'gcss']] as const) assert.equal(read(cell), key, cell);
  for (const cell of ['GPC or contract', 'ServMart / GCSS-MC', 'MIPR / RWO', 'Other', 'N/A', '', 'Products', 'Adjustments']) assert.equal(read(cell), null, cell);
  // What the wrong reading cost: a commitment with no obligation on a non-travel document read as travel, where nothing is open.
  const figures = { commitment: 50_000, obligation: 0, delivered: 0, paid: 0 };
  const asTravel = diagnose({ method: 'tdy', ...figures });
  const asRead = diagnose({ method: read('Non-travel'), ...figures });
  assert.equal(asRead.ok && asRead.procedure, 'ocmt_research');
  assert.notEqual(asTravel.ok && asTravel.procedure, 'ocmt_research');
});

test('a procedure is suggested from the work’s own words', async () => {
  assert.equal(suggestProcedure('2WAY PO MATCH PO open Qty 8 is less than the DCAS qty 9')?.key, 'umt_2way_po_qty');
  assert.equal(suggestProcedure('Data elements do not match')?.key, 'umt_four_stage');
  assert.equal(suggestProcedure('Invoices on Hold: quantity billed exceeds quantity received')?.key, 'invoice_hold');
  assert.equal(suggestProcedure('Outstanding travel order for TAD to Quantico')?.key, 'oto_research');
  assert.equal(suggestProcedure('Staff a birthday card'), null);
  // The words of a trigger stand in order on one line, with anything between them; a line that only repeats its
  // first words is read in one pass, however long a cell an import carries.
  assert.equal(suggestProcedure('2-Way PO Match failed: the line’s open qty (8) is less than the DCAS qty (9)')?.key, 'umt_2way_po_qty');
  assert.equal(suggestProcedure('2 WAY PO MATCH open qty', 'less than DCAS qty'), null, 'a trigger is not put together from two cells');
  assert.equal(suggestProcedure('Budget office placed a hold on this invoice')?.key, 'invoice_hold');
  assert.equal(suggestProcedure('The LOA on the order shows a mismatch')?.key, 'feeder_reject');
  const started = performance.now();
  assert.equal(suggestProcedure('2 WAY PO MATCH open qty less than '.repeat(320)), null);
  assert.equal(suggestProcedure(`${'hold '.repeat(8000)}${'LOA '.repeat(8000)}`), null);
  // A "2" before a long run of spaces took the square of its length: 40,000 spaces held the server two seconds.
  assert.equal(suggestProcedure(`2${' '.repeat(200_000)}x`), null);
  assert.equal(suggestProcedure(`2${' '.repeat(100_000)}-${' '.repeat(100_000)}x`), null);
  assert.equal(suggestProcedure(`${' \n'.repeat(100_000)}2 way`), null);
  assert.ok(performance.now() - started < 2000, `reading the long cells took ${Math.round(performance.now() - started)} ms`);
  // The hyphen stands wherever it did, and a line break inside one cell reads as a space, as a sheet wraps its text.
  for (const start of ['2WAY', '2-WAY', '2 - WAY', '2- way', '2 -Way', '2   WAY']) assert.equal(suggestProcedure(`${start} PO MATCH open qty 8 is less than the DCAS qty 9`)?.key, 'umt_2way_po_qty', start);
  assert.equal(suggestProcedure('2WAY PO MATCH PO open Qty 8 is less\nthan the DCAS qty 9')?.key, 'umt_2way_po_qty');
  assert.equal(suggestProcedure('2WAY PO MATCH PO open Qty 8 is less\r\nthan the DCAS\nqty 9')?.key, 'umt_2way_po_qty');
  assert.equal(suggestProcedure('Budget office placed a hold\non this invoice')?.key, 'invoice_hold');
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: 'OCMT on a MIPR', reference: 'SYN-SUG-1' });
  const s = await app.call('GET', `/api/work/items/${made.body.id}/suggestion`, { token: op.token });
  assert.equal(s.body.key, 'ocmt_research');
});

test('procedure progress never infers a decision', () => {
  const p = progress(PROCEDURES.ocmt_research, [], { reference: 'X', stage: 'researching' });
  assert.equal(p.next, 'observe_balances');
  assert.ok(p.steps.filter((s) => s.status === 'conditional').length >= 6);
});

test('a procedure key is looked up as a name, never as a property of Object', async () => {
  for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(procedureFor(key), null, key);
    assert.equal(PROCEDURES[key], undefined, key);
    assert.equal(PROCEDURE_VERSIONS[key], undefined, key);
  }
  const made = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title: 'Prototype probe' } });
  const applied = await app.call('POST', `/api/work/items/${made.body.id}/procedure`, { token: op.token, body: { key: 'constructor' } });
  assert.ok([400, 404].includes(applied.status), `applying "constructor" is refused (${applied.status})`);
  const detail = await app.call('GET', '/api/work/procedures/constructor', { token: op.token });
  assert.ok([400, 404].includes(detail.status), `and it is not described (${detail.status})`);
});

test('history sentences read naturally from imperative step titles', async () => {
  const { stepObject, actedOn } = await import('../../shared/procedures.ts');
  assert.equal(actedOn('submitted', 'Submit the modification'), 'submitted the modification');
  assert.equal(actedOn('prepared', 'Prepare the award modification'), 'prepared the award modification');
  assert.equal(actedOn('submitted', 'Match the payment to the award (NON-1081)'), 'submitted: match the payment to the award (NON-1081)');
  assert.equal(stepObject('Submit the modification'), 'the modification');
  assert.equal(stepObject('Amendment approved and effective'), 'Amendment approved and effective');
});

// ---------------------------------------------------------------------------------------------------------------------
// Every procedure, every version, wired whole.

test('every procedure is wired whole: conditions name real decisions and choices, and prerequisites and resolutions name checks a step verifies', () => {
  let n = 0;
  for (const [key, versions] of Object.entries(PROCEDURE_VERSIONS)) for (const p of Object.values(versions)) {
    n++;
    const where = `${key}@${p.version}`;
    const keys = p.steps.map((s) => s.key);
    assert.equal(new Set(keys).size, keys.length, `${where}: step keys are unique`);
    const decisions = new Map(p.steps.filter((s) => s.kind === 'decision' && s.decision).map((s) => [s.decision!.key, new Set(s.decision!.choices.map((c) => c.key))]));
    const checks = new Set(p.steps.filter((s) => s.kind === 'verification' && s.check).map((s) => s.check!));
    for (const s of p.steps) {
      if (s.onlyWhen) {
        const choices = decisions.get(s.onlyWhen.decision);
        assert.ok(choices, `${where}/${s.key}: waits on a decision the procedure makes`);
        for (const c of s.onlyWhen.choices) assert.ok(choices!.has(c), `${where}/${s.key}: ${c} is a choice of ${s.onlyWhen.decision}`);
      }
      if (s.requires) assert.ok(checks.has(s.requires.check), `${where}/${s.key}: ${s.requires.check} is verified by a step`);
      for (const k of [...(s.observes?.steps ?? []), ...(s.observes?.step ? [s.observes.step] : [])]) assert.ok(keys.includes(k), `${where}/${s.key}: observes ${k}`);
      if (s.kind === 'calculation') assert.ok(s.formula && FORMULAS[s.formula], `${where}/${s.key}: its formula exists`);
    }
    for (const r of [...resolutionChecks(p), ...(p.resolveNeeds ?? [])]) assert.ok(checks.has(r.check), `${where}: resolves on ${r.check}, which a step verifies`);
    if (p.authority === 'validated_sme_workflow') {
      assert.equal(p.validated_by, 'The product owner, a serving Financial Management Resource Analyst (3451)', `${where}: validated by a role, never a name`);
      assert.equal(p.reviewed, '2026-12-09');
      assert.equal(p.screenPaths, 'left_out');
    }
  }
  assert.ok(n >= 14, `${n} procedure versions checked`);
});

// ---------------------------------------------------------------------------------------------------------------------
// What is left of an obligation (docs/domain/FINANCIAL_LIFECYCLE.md): validated SME workflows of 2026-12-09.

test('the obligation procedures are published as validated workflows with their sources, and suggested from a case’s words', () => {
  assert.deepEqual(OBLIGATION_PROCEDURES.map((p) => p.key), ['ulo_deobligation', 'partial_liquidation', 'award_closeout']);
  for (const p of OBLIGATION_PROCEDURES) {
    assert.equal(PROCEDURES[p.key], p, `${p.key} is current`);
    assert.equal(p.authority, 'validated_sme_workflow');
    assert.equal(p.family, 'obligation_lifecycle');
  }
  assert.match(PROCEDURES.ulo_deobligation.source, /^DoD FMR Volume 3, Chapter 8 \(August 2023\), section 16\.8/);
  assert.ok(PROCEDURES.ulo_deobligation.references!.some((r) => /^MARADMIN 359\/25/.test(r)));
  assert.ok(PROCEDURES.award_closeout.references!.some((r) => /FAR 4\.804-1 and 4\.804-5/.test(r)));
  assert.equal(suggestProcedure('Close out PO N0018926P0042: everything delivered')!.key, 'award_closeout');
  assert.equal(suggestProcedure('UDOU over 120 days, de-obligate the excess')!.key, 'ulo_deobligation', 'what is to be done wins over the condition it was found in');
  assert.equal(suggestProcedure('Obligation partially liquidated, $1,200 left')!.key, 'partial_liquidation');
  assert.equal(suggestProcedure('UDOU over 120 days')!.key, 'udou_research', 'a condition alone is still researched as one');
});

test('a de-obligation comes off only once substantiated, through the document its kind needs, and resolves when the obligation shows reduced', async () => {
  const id = await caseUnder('ulo_deobligation', 'Excess on a closed order');
  await balances(id, { commitment_amount: '10,000.00', obligation_amount: '10,000.00', delivered_amount: '8,750.00', paid_amount: '8,750.00' });
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'deobligation_amount', amount: '1,250.00', step: 'amount' })).status, 201);
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'identified_on', value_text: '2026-12-01', step: 'amount' })).status, 201);
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'deobligation_route', choice: 'contract', rationale: 'A firm-fixed-price order; contracting removes the excess.', step: 'route' })).status, 201);
  let d = await detail(avery.token, id);
  const status = (key: string) => d.case.progress.steps.find((s: any) => s.key === key).status;
  assert.equal(status('obtain_amended_acceptance'), 'skipped');
  assert.equal(status('clear_travel'), 'skipped');

  const early = await entry(avery.token, id, { kind: 'action_submitted', step: 'request_modification', reference: 'P00003' });
  assert.equal(early.status, 409); assert.equal(early.body.code, 'evidence_required');
  assert.equal(early.body.error, 'Substantiate the amount before asking for the modification.');
  assert.equal((await entry(avery.token, id, { kind: 'action_submitted', step: 'clear_travel', reference: 'X' })).body.code, 'step_not_applicable');

  assert.equal((await entry(avery.token, id, { kind: 'verification', check: 'deobligation_substantiated', result: 'verified', reference: 'Final invoice paid 2026-11-20; vendor letter: no further deliveries', step: 'substantiate' })).status, 201);
  assert.equal((await entry(avery.token, id, { kind: 'action_submitted', step: 'request_modification', reference: 'P00003' })).status, 201);
  await entry(avery.token, id, { kind: 'external_event', step: 'request_modification', event: 'approved', system: 'DAI' });
  d = await detail(avery.token, id);
  const posting = d.case.progress.steps.find((s: any) => s.key === 'correction_posted');
  assert.notEqual(posting.status, 'done', 'approved is not posted');
  assert.equal(posting.note, 'Approved, not yet posted.');
  await entry(avery.token, id, { kind: 'external_event', step: 'request_modification', event: 'posted', system: 'DAI' });
  assert.equal((await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved' })).body.code, 'verification_required');
  await entry(avery.token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'Award shows $8,750.00 obligated after P00003', step: 'verify_cleared' });
  assert.equal((await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'resolved' })).body.code, 'second_person_required');
  const done = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'De-obligated and verified.' });
  assert.equal(done.status, 200, JSON.stringify(done.body));

  // A travel obligation comes off only after the attempts to reach the traveler, or written consent, are documented.
  const trip = await caseUnder('ulo_deobligation', 'Travel order, voucher never filed');
  assert.equal((await entry(avery.token, trip, { kind: 'decision', decision: 'deobligation_route', choice: 'travel', rationale: 'A DTS order; the trip did not occur.', step: 'route' })).status, 201);
  assert.equal((await entry(avery.token, trip, { kind: 'action_submitted', step: 'clear_travel', reference: 'DTS zero-dollar voucher' })).body.code, 'evidence_required');
  await entry(avery.token, trip, { kind: 'verification', check: 'travel_deobligation_authorized', result: 'verified', reference: 'Three emails to the traveler, 2026-11-02 to 11-16; AO consent 11-20', step: 'travel_authorized' });
  assert.equal((await entry(avery.token, trip, { kind: 'action_submitted', step: 'clear_travel', reference: 'DTS zero-dollar voucher' })).status, 201);
  // And it does not resolve on the reduction alone: the amount must be substantiated as well.
  await entry(avery.token, trip, { kind: 'external_event', step: 'clear_travel', event: 'posted', system: 'DAI' });
  await entry(avery.token, trip, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'OTO report 2026-12-01: order gone', step: 'verify_cleared' });
  const half = await post(op.token, `/api/work/items/${trip}/stage`, { stage: 'resolved' });
  assert.equal(half.body.code, 'verification_required');
  assert.match(half.body.error, /the amount de-obligated is substantiated\.$/);
});

test('a partly liquidated obligation is still owed, excess, or misposted: the excess comes off only once nothing more will be billed', async () => {
  const id = await caseUnder('partial_liquidation', 'Paid $8,750 of $10,000');
  await balances(id, { commitment_amount: '10,000.00', obligation_amount: '10,000.00', delivered_amount: '10,000.00', paid_amount: '8,750.00' });
  assert.equal((await entry(avery.token, id, { kind: 'observation', field: 'final_invoice', value_text: 'yes', step: 'research' })).status, 201);
  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'remaining_balance', choice: 'excess', rationale: 'Final invoice paid; vendor confirms nothing more.', step: 'balance' })).status, 201);
  const early = await entry(avery.token, id, { kind: 'action_submitted', step: 'start_deobligation', reference: 'Case SYN-DEOB-1' });
  assert.equal(early.body.code, 'evidence_required');
  assert.equal(early.body.error, 'Confirm nothing more will be billed before de-obligating the excess.');
  await entry(avery.token, id, { kind: 'verification', check: 'final_payment_confirmed', result: 'verified', reference: 'Vendor final invoice INV-9, paid 2026-11-20', step: 'confirm_final' });
  assert.equal((await entry(avery.token, id, { kind: 'action_submitted', step: 'start_deobligation', reference: 'Case SYN-DEOB-1' })).status, 201);

  // Still owed: it resolves on the balance validated, and nothing is taken off.
  const owed = await caseUnder('partial_liquidation', 'Paid $4,000 of $10,000');
  assert.equal((await entry(avery.token, owed, { kind: 'decision', decision: 'remaining_balance', choice: 'more_expected', rationale: 'Two deliveries are still scheduled.', step: 'balance' })).status, 201);
  const d = await detail(avery.token, owed);
  assert.equal(d.case.progress.steps.find((s: any) => s.key === 'start_deobligation').status, 'skipped');
  await entry(avery.token, owed, { kind: 'verification', check: 'balance_validated', result: 'verified', reference: 'Delivery schedule: 2 of 4 lots due January', step: 'verify_valid' });
  assert.equal((await post(op.token, `/api/work/items/${owed}/stage`, { stage: 'resolved', reason: 'Validated as still owed.' })).status, 200);
});

test('award closeout: obligated minus paid is the excess, and the award closes only when nothing is left open', async () => {
  const id = await caseUnder('award_closeout', 'Close out N0018926P0042');
  await balances(id, { commitment_amount: '10,500.00', obligation_amount: '10,000.00', delivered_amount: '8,750.00', paid_amount: null });
  let r = await post(avery.token, `/api/work/items/${id}/calculate`);
  assert.equal(r.status, 400, 'a dash is not zero');
  assert.equal(r.body.error, 'Record the amount paid as an amount (it is recorded as not shown) first.');
  await entry(avery.token, id, { kind: 'observation', field: 'paid_amount', amount: '8,750.00', step: 'observe_balances' });
  r = await post(avery.token, `/api/work/items/${id}/calculate`);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const calc = JSON.parse(r.body.body);
  assert.deepEqual([calc.formula, calc.excess_cents, calc.requisition_left_cents, calc.requires_review], ['closeout_excess', 125_000, 50_000, false]);
  assert.equal(calc.display, '$1,250.00 excess to de-obligate; $500.00 left on the requisition');
  assert.deepEqual(calc.inputs.map((i: any) => i.field), ['commitment_amount', 'obligation_amount', 'paid_amount']);

  assert.equal((await entry(avery.token, id, { kind: 'decision', decision: 'closeout_route', choice: 'contract', rationale: 'A purchase order; contracting closes it.', step: 'route' })).status, 201);
  const early = await entry(avery.token, id, { kind: 'action_submitted', step: 'request_closeout', reference: 'Closeout request 12-09' });
  assert.equal(early.body.code, 'evidence_required');
  assert.equal(early.body.error, 'Clear any UMTs, invoice holds or claims before asking for closeout.');
  await entry(avery.token, id, { kind: 'verification', check: 'no_open_exceptions', result: 'verified', reference: 'UMT and invoice-hold reports 2026-12-08: none for the award', step: 'clear_exceptions' });
  assert.equal((await entry(avery.token, id, { kind: 'action_submitted', step: 'request_closeout', reference: 'Closeout request 12-09' })).status, 201);
  await entry(avery.token, id, { kind: 'external_event', step: 'request_closeout', event: 'posted', system: 'DAI', reference: 'P00004' });

  // Nothing open is not enough on its own: delivery and payment, and the requisition released, are each verified.
  await entry(avery.token, id, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'ULO, OCMT, UMT and hold reports 2026-12-15: nothing for the award', step: 'verify_cleared' });
  let half = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved' });
  assert.equal(half.body.code, 'verification_required');
  assert.equal(half.body.error, 'Verify the outcome before resolving this: everything is delivered, accepted and paid; and what was left on the requisition is released.');
  await entry(avery.token, id, { kind: 'verification', check: 'delivery_and_final_payment', result: 'verified', reference: 'Receipts 8,750.00 accepted; final invoice INV-9 paid', step: 'confirm_complete' });
  half = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved' });
  assert.match(half.body.error, /: what was left on the requisition is released\.$/);
  await entry(avery.token, id, { kind: 'verification', check: 'requisition_released', result: 'verified', reference: 'Requisition amendment 2, effective 2026-12-12', step: 'release_requisition' });
  const done = await post(op.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Closed out.' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
});

test('the closeout arithmetic stops for review when more was paid than obligated, or more obligated than committed', () => {
  const at = (seq: number, field: string, amount_cents: number | null): CaseEvent => ({ id: `c${seq}`, kind: 'observation', actor_id: 'a', occurred_at: `2026-12-0${seq}T12:00:00.000Z`, supersedes_id: null, seq, body: amount_cents == null ? { field, not_shown: true } : { field, amount_cents } });
  const over = closeoutExcess([at(1, 'obligation_amount', 1_000_000), at(2, 'paid_amount', 1_050_000)]);
  assert.ok(over.ok);
  assert.equal(over.excess_cents, -50_000);
  assert.equal(over.requires_review, true);
  assert.equal(over.display, 'Paid exceeds the obligation by $500.00');
  assert.match(over.review!, /^More was paid \(\$10,500\.00\) than obligated \(\$10,000\.00\).*Stop and refer it for review\.$/);
  const short = closeoutExcess([at(1, 'commitment_amount', 900_000), at(2, 'obligation_amount', 1_000_000), at(3, 'paid_amount', 1_000_000)]);
  assert.ok(short.ok);
  assert.equal(short.requires_review, true);
  assert.match(short.review!, /^More is obligated \(\$10,000\.00\) than committed \(\$9,000\.00\)/);
  const unread = closeoutExcess([at(1, 'commitment_amount', null), at(2, 'obligation_amount', 1_000_000), at(3, 'paid_amount', 1_000_000)]);
  assert.ok(unread.ok);
  assert.deepEqual([unread.excess_cents, unread.requisition_left_cents, unread.requires_review, unread.display], [0, null, false, '$0.00 excess to de-obligate']);
  assert.equal(unread.inputs[0].not_shown, true, 'a commitment not shown is named as such');
  const nothing = closeoutExcess([]);
  assert.deepEqual(nothing, { ok: false, missing: ['obligation', 'amount paid'] });
});

test('where the public page calls the 2-Way UMT validated, it says by whom and what that is not', () => {
  const tour = readFileSync(new URL('../../src/pages/public/ScreensTour.tsx', import.meta.url), 'utf8');
  const said = [...tour.matchAll(/"([^"]*\bvalidated\b[^"]*)"/g)].map((m) => m[1]);
  assert.equal(said.length, 1);
  assert.match(said[0], /product owner/);
  assert.match(said[0], /not an approved command SOP/);
  // Nor is the word used without that in the rest of what the public page and llms.txt say.
  for (const path of ['src/pages/public/landingCopy.ts', 'public/llms.txt']) {
    for (const line of readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').split('\n').filter((l) => /\bvalidated\b/i.test(l))) {
      assert.match(line, /product owner.*not an approved command SOP/, path);
    }
  }
});

test('the README and the product decision give the 2-Way UMT its version and standing, and the README counts the procedures', () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const readme = read('README.md').split('\n').find((l) => l.startsWith('- **FMRA procedures**'));
  const decision = read('docs/product/PRODUCT_DECISIONS.md').split(/^## /m).find((d) => d.startsWith('PD-007'))?.replace(/\s+/g, ' ');
  assert.ok(readme && decision);
  assert.equal(UMT_2WAY.authority, 'validated_sme_workflow');
  for (const [where, text] of [['README.md', readme], ['PD-007', decision]]) {
    assert.ok(text.includes(`v${UMT_2WAY.version}`), `${where} names version ${UMT_2WAY.version}: ${text}`);
    assert.match(text, /validated SME workflow/, where);
    assert.match(text, /one serving Financial Management Resource Analyst/, `${where} says who validated it`);
    assert.match(text, /not an approved command SOP/, `${where} keeps the procedure's limitation`);
  }
  const count = (list: unknown[]) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen'][list.length];
  const every = Object.values(PROCEDURES);
  assert.ok(readme.includes(`${count(every)} guided procedures`), readme);
  assert.ok(readme.includes(`${count(every.filter((p) => p.authority === 'training_reference'))} from the FMRAC training reference`), readme);
  assert.ok(readme.includes(`${count(OBLIGATION_PROCEDURES)} for what is left of an obligation`), readme);
});
