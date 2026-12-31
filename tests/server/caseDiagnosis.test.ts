import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, today, type TestApp } from './helpers.ts';
import { guidanceForCase } from '../../server/services/caseGuidance.ts';
import type { SessionUser } from '../../server/context.ts';
import type { Scope } from '../../server/authz/scope.ts';
import type { WorkItemRow } from '../../server/services/work.ts';
import { basisSource, diagnosisForBrief, type CaseDiagnosis, type Statement } from '../../shared/caseDiagnosis.ts';
import { instanceBoundaryViolations } from '../../server/db/boundary.ts';

/**
 * The automatic financial case diagnoser on the server (ADR-0022): every case a reader opens is diagnosed from what
 * that reader may see; guidance is put on file by the people who answer for it, never edited or removed, every change
 * audited; a past case is an example only at the hands of a leader who did not resolve it, offered only to its readers;
 * and nothing crosses a Unit Instance.
 */

type Who = { token: string; id: string };
let app: TestApp;
let op: Who & { unitId: string };
/** G8: an NCO works and resolves cases; an SNCO also reassigns; a Marine of G8 cannot read the unit's records. */
let nco: Who;
let snco: Who;
let plain: Who;
/** A Marine of G8 Fiscal only, and the Lead Unit Manager of another Unit Instance. */
let fiscal: Who;
let g1lead: Who;
const ids: Record<string, string> = {};

const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const lastSeq = () => (app.ctx.db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log').get() as { n: number }).n;
const auditSince = (seq: number) => app.ctx.db.prepare('SELECT action, actor_id, org_id, unit_id, category, detail FROM audit_log WHERE seq > ? ORDER BY seq').all(seq) as Array<{ action: string; actor_id: string | null; org_id: string | null; unit_id: string | null; category: string | null; detail: string }>;
const diagnosis = async (token: string, id: string) => {
  const res = await get(token, `/api/work/items/${id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.case as { diagnosis: CaseDiagnosis; example: { current: any; may_validate: boolean; reason: string | null; may_withdraw: boolean } };
};
const statements = (d: CaseDiagnosis) => d.sections.flatMap((s) => s.statements);
const has = (d: CaseDiagnosis, text: string) => statements(d).some((s) => s.text.includes(text));
const upload = (token: string, filename: string, csv: string, unit = 'G8') =>
  app.call('POST', '/api/work/sources', { token, raw: Buffer.from(csv), headers: { 'content-type': 'text/csv', 'x-filename': filename, 'x-unit-id': unit, 'x-visibility': 'unit' } });

const CSV = [
  'Document,Condition,Method,Commitment,Obligation,Delivered,Paid,Error',
  'OB-1,Open commitment,GPC,100.00,-,-,-,',
  'OB-2,Undelivered order,GCSS-MC,100.00,100.00,50.00,50.00,',
  'OB-5,Row five,,,,,,Invoice on hold: quantity billed exceeds quantity received',
  'OB-6,Staff a birthday card,,,,,,',
].join('\n');
const MAPPING = { Document: 'reference', Condition: 'title', Method: 'purchase_method', Commitment: 'commitment', Obligation: 'obligation', Delivered: 'delivered', Paid: 'paid', Error: 'error_text' };
const SOP = { authority: 'approved_local_sop', issue: 'udou', section: 'research', text: 'Ask the supply chief for the back-order report before touching the obligation.', citation: 'G-8 SOP 7300.2 para 4.b', approved_by: 'Comptroller, G-8' };

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  assert.equal((await post(op.token, '/api/org/units', { name: 'G8 Fiscal', short_name: 'FISCAL', code: 'fiscal', parent_id: 'G8' })).status, 201);
  nco = await app.register('nco'); await enroll(app, op.token, 'G8', nco.id, 'nco'); nco.token = await login('nco');
  snco = await app.register('snco'); await enroll(app, op.token, 'G8', snco.id, 'snco'); snco.token = await login('snco');
  plain = await app.register('plain'); await enroll(app, op.token, 'G8', plain.id); plain.token = await login('plain');
  fiscal = await app.register('fiscal'); await enroll(app, op.token, 'FISCAL', fiscal.id, 'nco'); fiscal.token = await login('fiscal');
  g1lead = await app.register('g1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('g1lead');
});
after(async () => { await app.close(); });

test('an import is read before it is brought in, each case opens with its diagnosis, and the queue carries a line of it', async () => {
  const src = await upload(op.token, 'balances.csv', CSV);
  assert.equal(src.status, 201, JSON.stringify(src.body));
  const plan = { source_file_id: src.body.id, sheet_name: 'balances.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: MAPPING };
  const preview = await post(op.token, '/api/work/imports/preview', plan);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const readings = Object.fromEntries((preview.body.readings as Array<{ issue: string | null; how: string | null; rows: number }>).map((r) => [`${r.issue}/${r.how}`, r.rows]));
  assert.deepEqual(readings, { 'ocmt/figures': 1, 'udou/figures': 1, 'invoice_hold/error_label': 1, 'null/null': 1 });
  assert.equal((await post(op.token, '/api/work/imports', plan)).status, 201);

  const list = await get(nco.token, '/api/work/items?q=OB-');
  assert.equal(list.status, 200);
  for (const row of list.body.items) ids[row.reference] = row.id;
  const line = Object.fromEntries(list.body.items.map((r: any) => [r.reference, r.diagnosis]));
  assert.equal(line['OB-2'].issue, 'UDOU');
  assert.match(line['OB-2'].headline, /^Undelivered order, unpaid \(UDOU\)\./);
  assert.equal(line['OB-6'].issue, null);
  assert.ok(line['OB-1'].unknown > 0 && line['OB-1'].decisions > 0);

  const { diagnosis: d } = await diagnosis(nco.token, ids['OB-2']);
  assert.equal(d.issue.key, 'udou');
  assert.equal(d.issue.how, 'figures');
  assert.equal(d.issue.applied, false);
  assert.equal(d.ai, false);
  const commitment = statements(d).find((s) => s.text === 'Commitment: $100.00.')!;
  assert.equal(commitment.label, 'known_fact');
  assert.equal(commitment.from, 'Imported from balances.csv, row 3, column “Commitment”', 'a fact names the file, row and column it came from');
  assert.ok(statements(d).every((s) => s.label !== 'recommendation' || s.basis), 'every recommendation names its source');
});

test('the diagnosis dates an entry on the calendar of the person reading it', async () => {
  const made = await post(op.token, '/api/work/items', { title: 'Dated on the reader’s calendar', unit_id: 'G8', visibility: 'unit' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const applied = await post(op.token, `/api/work/items/${made.body.id}/procedure`, { key: 'udou_research' });
  assert.ok(applied.status < 300, JSON.stringify(applied.body));
  const dayIn = (zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  // The two zones are never on one day, so the day of the stamp itself is wrong for at least one of them.
  for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    const res = await app.call('GET', `/api/work/items/${made.body.id}`, { token: op.token, headers: { 'x-vantage-zone': zone } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const from = statements(res.body.case.diagnosis as CaseDiagnosis).find((s) => s.from?.startsWith('Applied by'))?.from;
    assert.match(String(from), new RegExp(` on ${dayIn(zone)}$`), `${zone}: ${from}`);
    assert.ok(has(res.body.case.diagnosis, 'Open 0 days in Vantage.'), `${zone}: made today on that calendar`);
  }
});

test('after a reimport that no longer maps a column, the figure that stands from it is not credited to the newest file', async () => {
  const head = 'Document,Condition,Method,Commitment,Obligation,Delivered,Paid,Error';
  const bring = async (filename: string, mapping: Record<string, string>, ...lines: string[]) => {
    const src = await upload(op.token, filename, [head, ...lines].join('\n'));
    assert.equal(src.status, 201, JSON.stringify(src.body));
    const job = await post(op.token, '/api/work/imports', { source_file_id: src.body.id, sheet_name: filename, header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', procedure: 'auto', mapping });
    assert.equal(job.status, 201, JSON.stringify(job.body));
  };
  await bring('first.csv', MAPPING, 'RE-2,Undelivered order,GCSS-MC,100.00,100.00,50.00,40.00,');
  await bring('later.csv', { ...MAPPING, Delivered: 'keep' }, 'RE-1,Open commitment,GPC,100.00,-,-,-,', 'RE-2,Undelivered order,GCSS-MC,100.00,100.00,80.00,45.00,');

  const id = (await get(op.token, '/api/work/items?q=RE-2')).body.items[0].id;
  const { diagnosis: d } = await diagnosis(op.token, id);
  const from = (text: string) => statements(d).find((s) => s.text === text)?.from;
  assert.equal(from('Delivered: $50.00.'), 'Imported from an earlier sheet', 'row 3 of the later file says 80.00');
  assert.equal(from('Paid: $45.00.'), 'Imported from later.csv, row 3');
  assert.equal(from('Commitment: $100.00.'), 'Imported from later.csv, row 3', 'both files say it');
});

test('a Unit Manager puts the command’s SOPs on file; nobody else does, and nothing on file is ever edited or removed', async () => {
  const seq = lastSeq();
  assert.equal((await post(nco.token, '/api/orgs/G8/case-guidance', SOP)).status, 404, 'a member with no Unit Instance role is not told the console exists');
  assert.equal((await get(g1lead.token, '/api/orgs/G8/case-guidance')).status, 404, 'another Unit Instance’s manager reads nothing here');
  const asPolicy = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, authority: 'official_policy' });
  assert.equal(asPolicy.status, 400, 'a command does not put official policy on file for itself');
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, approved_by: '' })).status, 400, 'an SOP names who approved it');
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, citation: '' })).status, 400, 'and is cited');

  const added = await post(op.token, '/api/orgs/G8/case-guidance', SOP);
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const first = added.body.id as string;
  const entry = auditSince(seq).find((e) => e.action === 'case_guidance_added')!;
  assert.equal(entry.org_id, 'G8');
  assert.equal(entry.category, 'unit');
  assert.match(entry.detail, /approved_local_sop · udou · research: G-8 SOP 7300.2 para 4\.b/);

  let { diagnosis: d } = await diagnosis(nco.token, ids['OB-2']);
  const given = statements(d).find((s) => s.text === SOP.text)!;
  assert.equal(given.label, 'recommendation');
  assert.equal(given.basis!.authority, 'approved_local_sop');
  assert.equal(given.basis!.rank, 3);
  assert.equal(given.basis!.citation, SOP.citation);
  assert.equal(d.sources.find((s) => s.authority === 'approved_local_sop')!.on_file, 1);
  assert.ok(!has((await diagnosis(nco.token, ids['OB-1'])).diagnosis, SOP.text), 'a UDOU SOP is not given to an OCMT document');

  const reworded = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'Ask the supply chief for the back-order report first.', supersedes_id: first });
  assert.equal(reworded.status, 201, JSON.stringify(reworded.body));
  const old = app.ctx.db.prepare('SELECT text, retired_at, retired_reason FROM case_guidance WHERE id = ?').get(first) as { text: string; retired_at: string | null; retired_reason: string };
  assert.equal(old.text, SOP.text);
  assert.ok(old.retired_at);
  assert.equal(old.retired_reason, 'Replaced by a new wording.');
  d = (await diagnosis(nco.token, ids['OB-2'])).diagnosis;
  assert.ok(!has(d, SOP.text) && has(d, 'Ask the supply chief for the back-order report first.'));
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, supersedes_id: first })).status, 409, 'a retired entry is not replaced twice');

  const db = app.ctx.db;
  assert.throws(() => db.prepare("UPDATE case_guidance SET text = 'Edited' WHERE id = ?").run(reworded.body.id), /never changed/);
  assert.throws(() => db.prepare("UPDATE case_guidance SET retired_reason = 'Rewritten' WHERE id = ?").run(first), /stays retired/);
  assert.throws(() => db.prepare('DELETE FROM case_guidance WHERE id = ?').run(first), /never removed/);

  assert.equal((await post(nco.token, `/api/orgs/G8/case-guidance/${reworded.body.id}/retire`, { reason: 'No.' })).status, 404);
  assert.equal((await post(op.token, `/api/orgs/G8/case-guidance/${reworded.body.id}/retire`, { reason: '' })).status, 400, 'a retirement says why');
  const retired = await post(op.token, `/api/orgs/G8/case-guidance/${reworded.body.id}/retire`, { reason: 'Superseded by the 2027 SOP.' });
  assert.equal(retired.status, 200, JSON.stringify(retired.body));
  assert.equal(retired.body.retired_reason, 'Superseded by the 2027 SOP.');
  assert.ok(auditSince(seq).some((e) => e.action === 'case_guidance_retired' && e.org_id === 'G8' && /Superseded by the 2027 SOP/.test(e.detail)));
  assert.ok(!has((await diagnosis(nco.token, ids['OB-2'])).diagnosis, 'back-order report first'));
  const listed = await get(op.token, '/api/orgs/G8/case-guidance');
  assert.equal(listed.status, 200);
  assert.equal(listed.body.entries.length, 2, 'both wordings are kept, retired');
  assert.ok(listed.body.entries.every((g: any) => g.retired_at));

  const live = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'A live G-8 SOP step.' });
  assert.equal(live.status, 201);
  const other = guidanceForCase(app.ctx, { id: g1lead.id } as SessionUser, { unitIds: [], permissions: {}, orgs: {} } as unknown as Scope, { id: 'elsewhere', unit_id: 'G1' } as WorkItemRow);
  assert.ok(!other.some((g) => g.text === 'A live G-8 SOP step.'), 'never given to a document in another Unit Instance');
});

test('a Vantage Administrator puts official guidance on file for every Unit Instance, and only official guidance', async () => {
  const seq = lastSeq();
  const body = { authority: 'official_system_guidance', issue: 'any', section: 'verification', text: 'Confirm the correction posted in DAI before closing.', citation: 'DAI Desk Guide 4.1, sec. 7' };
  assert.equal((await post(nco.token, '/api/platform/case-guidance', body)).status, 403);
  assert.equal((await post(op.token, '/api/platform/case-guidance', { ...body, authority: 'approved_local_sop', approved_by: 'Someone' })).status, 400, 'a command’s SOP is not the service’s');
  const added = await post(op.token, '/api/platform/case-guidance', body);
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.enterprise, true);
  const entry = auditSince(seq).find((e) => e.action === 'official_guidance_added')!;
  assert.equal(entry.category, 'enterprise');
  assert.equal(entry.org_id, null);

  const given = statements((await diagnosis(nco.token, ids['OB-6'])).diagnosis).find((s) => s.text === body.text)!;
  assert.equal(given.basis!.authority, 'official_system_guidance');
  assert.equal(given.basis!.rank, 2);
  const elsewhere = guidanceForCase(app.ctx, { id: g1lead.id } as SessionUser, { unitIds: [], permissions: {}, orgs: {} } as unknown as Scope, { id: 'elsewhere', unit_id: 'G1' } as WorkItemRow);
  assert.ok(elsewhere.some((g) => g.text === body.text), 'given in every Unit Instance');
  assert.ok((await get(op.token, '/api/orgs/G8/case-guidance')).body.enterprise.some((g: any) => g.id === added.body.id), 'and shown, read-only, in each console');

  const retired = await post(op.token, `/api/platform/case-guidance/${added.body.id}/retire`, { reason: 'Desk guide reissued.' });
  assert.equal(retired.status, 200);
  assert.ok(auditSince(seq).some((e) => e.action === 'official_guidance_retired' && e.category === 'enterprise'));
  assert.ok(!has((await diagnosis(nco.token, ids['OB-6'])).diagnosis, body.text));
});

test('a resolved, verified case becomes an example only at the hands of another leader, and is offered only to its readers', async () => {
  const id = ids['OB-2'];
  assert.equal((await post(op.token, `/api/work/items/${id}/procedure`, { key: 'udou_research' })).status, 200);
  // An analyst works it and verifies the outcome; a second person, here the SNCO, checks that and closes it.
  assert.equal((await post(nco.token, `/api/work/items/${id}/claim`)).status, 200);
  const entry = (body: Record<string, unknown>) => post(nco.token, `/api/work/items/${id}/entries`, body);
  assert.equal((await entry({ kind: 'decision', decision: 'udou_cause', choice: 'valid_back_order', rationale: 'Vendor confirms the balance ships in December.', step: 'cause' })).status, 201);
  assert.equal((await entry({ kind: 'verification', check: 'balance_validated', result: 'verified', reference: 'Vendor email 2026-11-01', step: 'verify_valid' })).status, 201);
  const resolved = await post(snco.token, `/api/work/items/${id}/stage`, { stage: 'resolved', reason: 'Validated as a back-order.' });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));

  const mine = (await diagnosis(snco.token, id)).example;
  assert.equal(mine.may_validate, false);
  assert.match(mine.reason!, /You resolved this document/);
  const refused = await post(snco.token, `/api/work/items/${id}/example`, { text: 'Back-orders look like this.' });
  assert.equal(refused.status, 403, 'the person who closed a document does not also hold it up as the way to close the next');
  assert.equal(refused.body.code, 'example_refused');
  assert.equal((await post(nco.token, `/api/work/items/${id}/example`, { text: 'x' })).status, 403, 'only a leader who reassigns the unit’s work validates one');
  assert.equal((await diagnosis(op.token, id)).example.may_validate, true);

  const seq = lastSeq();
  assert.equal((await post(op.token, `/api/work/items/${id}/example`, { text: '' })).status, 400);
  const validated = await post(op.token, `/api/work/items/${id}/example`, { text: 'A vendor’s ship date in writing is what made the balance valid.', section: 'probable_cause' });
  assert.equal(validated.status, 201, JSON.stringify(validated.body));
  assert.equal(validated.body.authority, 'historical_case');
  assert.equal(validated.body.cause, 'valid_back_order');
  assert.match(validated.body.citation, /^Document OB-2, resolved \d{4}-\d{2}-\d{2}$/);
  const audited = auditSince(seq).find((e) => e.action === 'case_example_validated')!;
  assert.equal(audited.unit_id, 'G8');
  assert.equal(audited.category, 'unit');
  assert.equal((await post(op.token, `/api/work/items/${id}/example`, { text: 'Again.' })).status, 409);
  assert.ok((await diagnosis(op.token, id)).diagnosis.sections.every((s) => !s.statements.some((x) => x.basis?.case_id === id)), 'a document is not its own example');

  // Another UDOU case, in G8 Fiscal: its readers who may open OB-2 are offered the example, linked; others are not.
  const made = await post(op.token, '/api/work/items', { unit_id: 'FISCAL', title: 'Undelivered order on a GCSS-MC buy', reference: 'FX-1' });
  assert.equal(made.status, 201);
  assert.equal((await post(op.token, `/api/work/items/${made.body.id}/procedure`, { key: 'udou_research' })).status, 200);
  const offered = statements((await diagnosis(op.token, made.body.id)).diagnosis).find((s: Statement) => s.basis?.authority === 'historical_case')!;
  assert.ok(offered, 'offered to a reader who may open the example');
  assert.equal(offered.basis!.case_id, id);
  assert.equal(offered.basis!.rank, 6);
  assert.ok(!statements((await diagnosis(fiscal.token, made.body.id)).diagnosis).some((s) => s.basis?.authority === 'historical_case'), 'never to a reader who may not open it');

  // A Unit Instance role that reads no unit's work sees the lesson, not which case it was.
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: fiscal.id, role: 'auditor' })).status, 201);
  fiscal.token = await login('fiscal');
  const consoleView = await get(fiscal.token, '/api/orgs/G8/case-guidance');
  assert.equal(consoleView.status, 200, JSON.stringify(consoleView.body));
  assert.equal(consoleView.body.examples[0].case, null);
  assert.equal(consoleView.body.examples[0].citation, 'A resolved document of the unit');
  assert.equal((await post(fiscal.token, `/api/orgs/G8/case-guidance/${validated.body.id}/retire`, { reason: 'x' })).status, 403, 'an auditor changes nothing');

  assert.equal((await post(nco.token, `/api/work/items/${id}/example/withdraw`, { reason: 'No.' })).status, 403);
  const withdrawn = await post(op.token, `/api/work/items/${id}/example/withdraw`, { reason: 'The vendor later cancelled; not a clean example.' });
  assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
  assert.ok(auditSince(seq).some((e) => e.action === 'case_example_withdrawn' && e.unit_id === 'G8'));
  assert.ok(!statements((await diagnosis(op.token, made.body.id)).diagnosis).some((s) => s.basis?.authority === 'historical_case'));
  const after = (await diagnosis(op.token, id)).example;
  assert.equal(after.current, null);
  assert.equal(after.may_validate, true, 'it may be validated again, as a new entry');

  // A validated example cites a case of its own Unit Instance, and that case does not move out of it.
  assert.throws(() => app.ctx.db.prepare(
    `INSERT INTO case_guidance (id, org_id, authority, issue, section, text, citation, work_item_id, unit_id, cause, recorded_by, recorded_at)
     VALUES ('smuggled', 'G1', 'historical_case', 'udou', 'probable_cause', 'x', 'x', ?, 'G8', 'valid_back_order', ?, ?)`
  ).run(id, op.id, new Date().toISOString()), /cross_instance|one Unit Instance/);
});

test('what the unit’s error reports say about a case is given to readers of its error reports, and to nobody else', async () => {
  const overview = await get(op.token, '/api/error-reports?unit_id=G8');
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  const ulo = overview.body.types.find((t: any) => t.code === 'ULO').id as string;
  const report = [
    'Document,Condition,Method,Commitment,Obligation,Delivered,Paid,Error,Status',
    'OB-1,Open commitment,GPC,100.00,-,-,-,,Open',
  ].join('\n');
  const src = await upload(op.token, 'ulo.csv', report);
  assert.equal(src.status, 201, JSON.stringify(src.body));
  const filed = await post(op.token, '/api/error-reports/snapshots', {
    unit_id: 'G8', type_id: ulo, as_of: today(), source_file_id: src.body.id, sheet_name: 'ulo.csv', header_row: 1, key_columns: ['Document'],
    columns: { Document: 'reference', Condition: 'description', Method: 'keep', Commitment: 'keep', Obligation: 'amount', Delivered: 'keep', Paid: 'keep', Error: 'category', Status: 'status' },
    closed_statuses: ['closed'],
  });
  assert.equal(filed.status, 201, JSON.stringify(filed.body));

  const read = (await diagnosis(nco.token, ids['OB-1'])).diagnosis;
  const listed = statements(read).find((s) => s.text.startsWith('Listed on the Unliquidated obligations report'))!;
  assert.equal(listed.label, 'known_fact');
  assert.ok(statements(read).some((s) => s.label === 'derived_value' && s.text.startsWith('Still open on the latest Unliquidated obligations report')));
  const unread = (await diagnosis(plain.token, ids['OB-1'])).diagnosis;
  assert.ok(!statements(unread).some((s) => /Unliquidated obligations report/.test(s.text)), 'a member who may not read the unit’s records is not told what its reports say');
});

test('an import’s pick from the words alone waits for a person to confirm it; a row imported closed is not asked to be resolved', async () => {
  const csv = [
    'Document,Condition,Method,Commitment,Obligation,Delivered,Paid,Error,Status',
    'TO-1,Outstanding travel order,,,,,,,Open',
    'TO-2,Undelivered order,GCSS-MC,100.00,100.00,50.00,50.00,,Open',
    'TO-3,Staff a birthday card,,,,,,,Closed',
    'TO-4,Undelivered order,GCSS-MC,100.00,100.00,50.00,50.00,,Closed',
  ].join('\n');
  const src = await upload(op.token, 'travel.csv', csv);
  assert.equal(src.status, 201, JSON.stringify(src.body));
  const plan = { source_file_id: src.body.id, sheet_name: 'travel.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', procedure: 'auto', mapping: { ...MAPPING, Status: 'state' } };
  const job = await post(op.token, '/api/work/imports', plan);
  assert.equal(job.status, 201, JSON.stringify(job.body));
  const list = (await get(nco.token, '/api/work/items?q=TO-')).body.items as Array<{ id: string; reference: string }>;
  const id = (ref: string) => list.find((r) => r.reference === ref)!.id;
  const pickOf = (itemId: string) => (app.ctx.db.prepare(`SELECT body FROM work_events WHERE work_item_id = ? AND kind = 'procedure_applied' ORDER BY rowid DESC LIMIT 1`).get(itemId) as { body: string } | undefined);

  // TO-1: chosen from the words. The import says so, and the diagnosis treats it as a lead.
  assert.equal(JSON.parse(pickOf(id('TO-1'))!.body).picked, 'words');
  const lead = await diagnosis(nco.token, id('TO-1'));
  assert.equal(lead.diagnosis.issue.applied, true);
  assert.equal(lead.diagnosis.issue.confirmed, false);
  assert.equal(lead.diagnosis.issue.how, 'words');
  assert.ok(has(lead.diagnosis, 'Confirm the issue type.'));

  // A person who may act on it confirms it by applying the same procedure again: one entry, audited, nothing reseeded.
  assert.equal((await post(nco.token, `/api/work/items/${id('TO-1')}/procedure`, { key: 'oto_research' })).status, 403, 'not before they hold it');
  assert.equal((await post(nco.token, `/api/work/items/${id('TO-1')}/claim`)).status, 200);
  const before = (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM work_events WHERE work_item_id = ?').get(id('TO-1')) as { n: number }).n;
  assert.equal((await post(plain.token, `/api/work/items/${id('TO-1')}/procedure`, { key: 'oto_research' })).status, 403, 'a member who may not act on the unit’s work confirms nothing');
  const seq = lastSeq();
  const confirmed = await post(nco.token, `/api/work/items/${id('TO-1')}/procedure`, { key: 'oto_research' });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM work_events WHERE work_item_id = ?').get(id('TO-1')) as { n: number }).n, before + 1);
  const entry = JSON.parse(pickOf(id('TO-1'))!.body);
  assert.equal(entry.confirms, true);
  assert.equal(entry.picked, undefined);
  assert.ok(auditSince(seq).some((a) => a.action === 'procedure_applied' && a.actor_id === nco.id && /confirmed/.test(a.detail)));
  const now = await diagnosis(nco.token, id('TO-1'));
  assert.equal(now.diagnosis.issue.confirmed, true);
  assert.equal(now.diagnosis.issue.how, 'procedure');
  assert.ok(!has(now.diagnosis, 'Confirm the issue type.'));
  assert.equal((await post(nco.token, `/api/work/items/${id('TO-1')}/procedure`, { key: 'oto_research' })).status, 400, 'confirmed once, it is not confirmed again');

  // TO-2: chosen from the figures, which is a reading, not a lead. Applying it again is refused.
  assert.equal(JSON.parse(pickOf(id('TO-2'))!.body).picked, 'figures');
  assert.equal((await diagnosis(nco.token, id('TO-2'))).diagnosis.issue.confirmed, true);
  assert.equal((await post(nco.token, `/api/work/items/${id('TO-2')}/claim`)).status, 200);
  assert.equal((await post(nco.token, `/api/work/items/${id('TO-2')}/procedure`, { key: 'udou_research' })).status, 400);

  // TO-3: came in closed with no procedure. It is marked resolved; nothing says it was verified, and nothing asks to resolve it.
  const closed = await diagnosis(nco.token, id('TO-3'));
  assert.ok(has(closed.diagnosis, 'The document is marked resolved.'));
  assert.ok(has(closed.diagnosis, 'Whether its resolution was verified.'));
  assert.ok(!has(closed.diagnosis, 'Resolve the document.'));
  assert.equal(closed.diagnosis.counts.decision_required, 0, 'a closed document with nothing to decide counts no decisions');
  // TO-4: came in closed with figures that would pick a procedure. It takes none (it would have to be reopened first), and
  // the import is not refused for it.
  assert.equal(pickOf(id('TO-4')), undefined);
  assert.equal(job.body.procedures_applied, 2);
});

test('a new wording takes effect no later than the one it replaces would, so no day goes without either', async () => {
  const shift = (days: number) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
  const current = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'The current SOP step.' });
  assert.equal(current.status, 201, JSON.stringify(current.body));
  const later = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'Next month’s SOP step.', supersedes_id: current.body.id, effective_on: shift(30) });
  assert.equal(later.status, 400, 'a replacement dated later would leave the current SOP retired and the new one not yet in effect');
  assert.match(later.body.error?.message || JSON.stringify(later.body), /take effect by today/);
  assert.equal((app.ctx.db.prepare('SELECT retired_at FROM case_guidance WHERE id = ?').get(current.body.id) as { retired_at: string | null }).retired_at, null, 'and the refusal leaves the current one standing');
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'Reworded today.', supersedes_id: current.body.id, effective_on: today() })).status, 201);

  // An entry not yet in effect may be reworded up to its own day, not past it.
  const scheduled = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'The 2027 SOP step.', effective_on: shift(10) });
  assert.equal(scheduled.status, 201);
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'The 2027 SOP step, reworded.', supersedes_id: scheduled.body.id, effective_on: shift(11) })).status, 400);
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'The 2027 SOP step, reworded.', supersedes_id: scheduled.body.id, effective_on: shift(10) })).status, 201);

  const body = { authority: 'official_policy', issue: 'udou', section: 'research', text: 'Review each obligation.', citation: 'DoD 7000.14-R Vol 3 Ch 8' };
  const policy = await post(op.token, '/api/platform/case-guidance', body);
  assert.equal(policy.status, 201, JSON.stringify(policy.body));
  assert.equal((await post(op.token, '/api/platform/case-guidance', { ...body, text: 'Reissued.', supersedes_id: policy.body.id, effective_on: shift(5) })).status, 400);
  for (const id of [policy.body.id]) await post(op.token, `/api/platform/case-guidance/${id}/retire`, { reason: 'Test cleanup.' });
});

test('the diagnosis says who approved an SOP and who validated an SME workflow, wherever it names that source', async () => {
  // register: diagnosis-omits-approver. Guidance is put on file with who approved or validated it, and the diagnosis
  // gave its text and citation but not that name: a reader could not tell whose authority a step rested on.
  const src = await upload(op.token, 'approvers.csv', ['Document,Condition,Commitment,Obligation,Delivered,Paid', 'AP-1,Parts on back order,100.00,100.00,0.00,0.00'].join('\n'));
  assert.equal(src.status, 201, JSON.stringify(src.body));
  assert.equal((await post(op.token, '/api/work/imports', { source_file_id: src.body.id, sheet_name: 'approvers.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: MAPPING })).status, 201);
  const id = (await get(nco.token, '/api/work/items?q=AP-1')).body.items[0].id as string;

  const sop = await post(op.token, '/api/orgs/G8/case-guidance', { ...SOP, text: 'Check the back-order report with the supply chief.', approved_by: 'Comptroller, G-8' });
  assert.equal(sop.status, 201, JSON.stringify(sop.body));
  const sme = await post(op.token, '/api/orgs/G8/case-guidance', { authority: 'validated_sme_workflow', issue: 'udou', section: 'research', text: 'Confirm the delivery date with the vendor before any deobligation.', citation: 'G-8 UDOU walkthrough, validated', approved_by: 'Fiscal Chief, G-8' });
  assert.equal(sme.status, 201, JSON.stringify(sme.body));

  const { diagnosis: d } = await diagnosis(nco.token, id);
  assert.equal(d.issue.key, 'udou');
  const from = (guidanceId: string) => statements(d).find((s) => s.basis?.guidance_id === guidanceId)!;
  assert.equal(from(sop.body.id).basis!.approved_by, 'Comptroller, G-8');
  assert.equal(from(sme.body.id).basis!.approved_by, 'Fiscal Chief, G-8');
  // One wording for every place a source is written out: the page, the print and the AI brief.
  assert.equal(basisSource(from(sop.body.id).basis!), 'Approved command SOP (rank 3): G-8 SOP 7300.2 para 4.b; approved by Comptroller, G-8');
  assert.equal(basisSource(from(sme.body.id).basis!), 'Validated SME workflow (rank 4): G-8 UDOU walkthrough, validated; validated by Fiscal Chief, G-8');
  const brief = JSON.stringify(diagnosisForBrief(d));
  assert.ok(brief.includes('approved by Comptroller, G-8') && brief.includes('validated by Fiscal Chief, G-8'), 'the AI brief is given the same source line');
  // A source with nobody to name says nothing of it.
  const fmrac = statements(d).find((s) => s.basis?.authority === 'training_reference');
  if (fmrac) assert.doesNotMatch(basisSource(fmrac.basis!), /approved by|validated by/);
});

test('feedback on a recommendation is given by those who work the case, reaches the next case of its kind as a lead, and a Unit Manager puts it on file', async () => {
  const caseOf = async (token: string, id: string) => (await get(token, `/api/work/items/${id}`)).body.case as { diagnosis: CaseDiagnosis; feedback: { may_give: boolean; mine: Record<string, { verdict: string; note: string | null }> } };
  const first = await caseOf(nco.token, ids['OB-2']);
  assert.equal(first.feedback.may_give, true, 'an NCO who works the unit’s documents gives feedback');
  const target = statements(first.diagnosis).find((s) => s.label === 'recommendation' && s.basis?.authority === 'training_reference' && s.key && first.diagnosis.sections.find((x) => x.key === 'research')!.statements.includes(s))!;
  assert.ok(target, 'a research recommendation to answer');
  const give = (token: string, body: Record<string, unknown>, id = ids['OB-2']) => post(token, `/api/work/items/${id}/diagnosis-feedback`, body);

  // A reader who does not work the case is told why; another Unit Instance is not told the case exists.
  const reader = await give(plain.token, { key: target.key, verdict: 'accepted' });
  assert.equal(reader.status, 403, 'a Marine who reads the unit’s documents but does not work them');
  assert.equal((await caseOf(plain.token, ids['OB-2'])).feedback.may_give, false);
  assert.equal((await give(g1lead.token, { key: target.key, verdict: 'accepted' })).status, 404, 'another Unit Instance’s manager');
  assert.equal((await give(nco.token, { key: 'research:nothing', verdict: 'accepted' })).status, 409, 'a recommendation the diagnosis does not have now');
  assert.equal((await give(nco.token, { key: target.key, verdict: 'corrected' })).status, 400, 'a correction says what it should have been');
  assert.equal((await give(nco.token, { key: target.key, verdict: 'maybe' })).status, 400);

  const seq = lastSeq();
  const correction = 'Ask the supply chief for the back-order report before touching the obligation.';
  const given = await give(nco.token, { key: target.key, verdict: 'corrected', note: correction });
  assert.equal(given.status, 201, JSON.stringify(given.body));
  assert.equal(given.body.feedback.mine[target.key!].verdict, 'corrected');
  const entry = auditSince(seq).find((e) => e.action === 'diagnosis_feedback')!;
  assert.equal(entry.actor_id, nco.id);
  assert.equal(entry.unit_id, 'G8');
  assert.match(entry.detail, /^corrected: a recommendation under “Research needed” \(Training reference \(FMRAC\)\)$/);
  assert.doesNotMatch(entry.detail, /supply chief/, 'the words stay on the record, not in the trail');
  assert.equal((await caseOf(nco.token, ids['OB-2'])).feedback.mine[target.key!].note, correction);

  // A person's next word on the same recommendation is recorded after their last, however close the two come, so the
  // latest is always one row: here the last one stands a minute ahead of the clock.
  const given1 = app.ctx.db.prepare('SELECT * FROM diagnosis_feedback WHERE work_item_id = ? AND recorded_by = ? AND rec_key = ?').get(ids['OB-2'], nco.id, target.key) as Record<string, string>;
  const ahead = new Date(Date.now() + 60_000).toISOString();
  app.ctx.db.prepare(`INSERT INTO diagnosis_feedback (id, org_id, unit_id, work_item_id, issue, section, rec_key, rec_text, authority, verdict, note, engine_version, recorded_by, recorded_at)
    VALUES ('fb-ahead', ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', NULL, ?, ?, ?)`).run(given1.org_id, given1.unit_id, given1.work_item_id, given1.issue, given1.section, given1.rec_key, given1.rec_text, given1.authority, given1.engine_version, given1.recorded_by, ahead);
  const again = await give(nco.token, { key: target.key, verdict: 'corrected', note: correction });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.ok(again.body.given.at > ahead, 'recorded after the last word, not beside it');
  assert.equal(again.body.feedback.mine[target.key!].verdict, 'corrected', 'and it is the one that stands');

  // The next case of the same kind is offered the correction as feedback, below every better source.
  const csv = ['Document,Condition,Method,Commitment,Obligation,Delivered,Paid,Error', 'OB-7,Undelivered order,GCSS-MC,100.00,100.00,50.00,50.00,'].join('\n');
  const src = await upload(op.token, 'more.csv', csv);
  assert.equal((await post(op.token, '/api/work/imports', { source_file_id: src.body.id, sheet_name: 'more.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: MAPPING })).status, 201);
  ids['OB-7'] = (await get(snco.token, '/api/work/items?q=OB-7')).body.items[0].id;
  const next = (await caseOf(snco.token, ids['OB-7'])).diagnosis;
  const same = statements(next).find((s) => s.key === target.key)!;
  assert.deepEqual(same.feedback, { accepted: 0, rejected: 0, corrected: 1 });
  assert.equal(same.basis!.rank, target.basis!.rank, 'its own rank is unchanged');
  const lead = statements(next).find((s) => s.basis?.authority === 'case_feedback')!;
  assert.equal(lead.text, `On an earlier document like this one, a person corrected it to: “${correction}”`);
  assert.equal(lead.basis!.case_id, ids['OB-2']);
  assert.match(lead.basis!.citation!, /^Feedback on document OB-2, \d{4}-\d{2}-\d{2}$/);
  assert.equal(lead.basis!.rank, 8, 'just above inference');
  assert.ok(!statements((await caseOf(nco.token, ids['OB-2'])).diagnosis).some((s) => s.basis?.authority === 'case_feedback'), 'a document is not offered its own feedback');

  // The Unit Manager sees what people said, and puts the correction on file as the command's own guidance.
  const consoleView = await get(op.token, '/api/orgs/G8/case-guidance');
  assert.equal(consoleView.status, 200);
  const summary = (consoleView.body.feedback as Array<{ key: string; corrected: number; notes: Array<{ id: string; note: string; on_file: string | null; case: { id: string } | null }> }>).find((f) => f.key === target.key)!;
  assert.equal(summary.corrected, 1);
  assert.equal(summary.notes[0].note, correction);
  assert.equal(summary.notes[0].on_file, null);
  const noteId = summary.notes[0].id;

  const sop = { authority: 'approved_local_sop', issue: 'udou', section: 'research', text: correction, citation: 'G-8 SOP 7300.2 para 4', approved_by: 'G-8 Comptroller', from_feedback: noteId };
  assert.equal((await post(g1lead.token, '/api/orgs/G1/case-guidance', sop)).status, 400, 'another Unit Instance cannot put this one’s feedback on file');
  const filed = await post(op.token, '/api/orgs/G8/case-guidance', sop);
  assert.equal(filed.status, 201, JSON.stringify(filed.body));
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', sop)).status, 409, 'a correction goes on file once');
  const after = (await caseOf(snco.token, ids['OB-7'])).diagnosis;
  assert.ok(!statements(after).some((s) => s.basis?.authority === 'case_feedback'), 'once on file, the guidance speaks instead');
  assert.ok(statements(after).some((s) => s.basis?.authority === 'approved_local_sop' && s.text === correction), 'at the SOP’s own rank');
  const linked = ((await get(op.token, '/api/orgs/G8/case-guidance')).body.feedback as typeof summary[]).find((f) => f.key === target.key)!;
  assert.equal(linked.notes[0].on_file, filed.body.id);

  // Kept as given: nothing but the link is ever set, nothing is removed, and nothing crosses a Unit Instance.
  assert.throws(() => app.ctx.db.prepare("UPDATE diagnosis_feedback SET note = 'changed' WHERE id = ?").run(noteId), /kept as it was given/);
  assert.throws(() => app.ctx.db.prepare('UPDATE diagnosis_feedback SET guidance_id = NULL WHERE id = ?').run(noteId), /stays linked/);
  assert.throws(() => app.ctx.db.prepare('DELETE FROM diagnosis_feedback WHERE id = ?').run(noteId), /never removed/);
  assert.equal(instanceBoundaryViolations(app.ctx.db).diagnosis_feedback, undefined);
});

test('a private document takes no feedback though it carries a unit, and what was said on one reaches no console and no guidance', async () => {
  type Said = { may_give: boolean; reason: string | null };
  const caseOf = async (id: string) => (await get(nco.token, `/api/work/items/${id}`)).body.case as { diagnosis: CaseDiagnosis; feedback: Said };
  const made = async (visibility: 'private' | 'unit', reference: string) => {
    const item = await post(nco.token, '/api/work/items', { unit_id: 'G8', visibility, title: 'Undelivered order on a GCSS-MC buy', reference });
    assert.equal(item.status, 201, JSON.stringify(item.body));
    assert.equal((await post(nco.token, `/api/work/items/${item.body.id}/procedure`, { key: 'udou_research' })).status, 200);
    const { diagnosis: d, feedback } = await caseOf(item.body.id);
    const key = d.sections.find((s) => s.key === 'research')!.statements.find((s) => s.label === 'recommendation' && s.key)!.key!;
    return { id: item.body.id as string, key, feedback };
  };
  const consoleText = async () => JSON.stringify((await get(op.token, '/api/orgs/G8/case-guidance')).body.feedback);
  const correct = (item: { id: string; key: string }, note: string) => post(nco.token, `/api/work/items/${item.id}/diagnosis-feedback`, { key: item.key, verdict: 'corrected', note });

  const own = await made('private', 'PV-1');
  const refused = await correct(own, 'Words on my own list.');
  assert.deepEqual([refused.status, refused.body.code], [403, 'feedback_refused'], JSON.stringify(refused.body));
  assert.deepEqual([own.feedback.may_give, own.feedback.reason], [false, 'Feedback on a diagnosis is kept for a unit’s documents.'], 'and its page says so before anybody writes');
  assert.doesNotMatch(await consoleText(), /Words on my own list/);

  // What was given before the document was private, or before this was refused, stays on the document and goes no further.
  const shared = await made('unit', 'PV-2');
  assert.equal((await correct(shared, 'Words given while it was shared.')).status, 201);
  assert.match(await consoleText(), /Words given while it was shared/);
  const given = (app.ctx.db.prepare('SELECT id FROM diagnosis_feedback WHERE work_item_id = ?').get(shared.id) as { id: string }).id;
  app.ctx.db.prepare("UPDATE work_items SET visibility = 'private' WHERE id = ?").run(shared.id);
  assert.doesNotMatch(await consoleText(), /Words given while it was shared/);
  const sop = { authority: 'approved_local_sop', issue: 'udou', section: 'research', text: 'Words given while it was shared.', citation: 'G-8 SOP 7300.2 para 4', approved_by: 'G-8 Comptroller', from_feedback: given };
  assert.equal((await post(op.token, '/api/orgs/G8/case-guidance', sop)).status, 400, 'nor is it put on file');

  // One cleared from the queue was shared when it was answered, and its correction still waits for a Unit Manager.
  app.ctx.db.prepare("UPDATE work_items SET visibility = 'unit', deleted_at = ? WHERE id = ?").run(new Date().toISOString(), shared.id);
  assert.match(await consoleText(), /Words given while it was shared/);
});
