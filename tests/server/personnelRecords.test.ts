import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { instanceBoundaryViolations } from '../../server/db/index.ts';
import { claimUnit } from '../../server/services/org.ts';
import { listZip } from '../../server/lib/zip.ts';

/**
 * Personnel records (ADR-0017): one structured record per Marine, built from their account, their memberships
 * and a record per Unit Instance; its history written by the database whoever changes it; changed one Marine at a time
 * or in bulk, all or nothing, by those who manage members, never by the Marine for themselves; read by whoever sees the
 * Marine on a roster, with account status, history and record counts only for those entitled to them.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person & { unitId: string };
let alpha: Person; let bravo: Person; let charlie: Person; let delta: Person; let manager: Person;
let g1lead: Person; let g1member: Person;
let billetId: string; let g1BilletId: string;
const call = (method: string, token: string, path: string, body?: unknown) => app.call(method, path, { token, body });
const get = (token: string, path: string) => call('GET', token, path);
const post = (token: string, path: string, body: unknown = {}) => call('POST', token, path, body);
const put = (token: string, path: string, body: unknown = {}) => call('PUT', token, path, body);
const login = async (username: string) => (await app.login(username)).body.token as string;
const db = () => app.ctx.db;
const events = (userId: string, field?: string) => db().prepare(`SELECT * FROM personnel_events WHERE user_id = ? ${field ? 'AND field = ?' : ''} ORDER BY id`).all(...[userId, ...(field ? [field] : [])]) as Array<Record<string, any>>;
const member = (userId: string, unitId: string) => db().prepare('SELECT * FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, unitId) as Record<string, any> | undefined;
const record = (userId: string, orgId = 'G8') => db().prepare('SELECT * FROM personnel_records WHERE user_id = ? AND org_id = ?').get(userId, orgId) as Record<string, any> | undefined;
const audits = (action: string) => db().prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY seq').all(action) as Array<Record<string, any>>;

async function person(username: string, unitId?: string, roleKey?: string): Promise<Person> {
  const p = await app.register(username);
  if (unitId) await enroll(app, op.token, unitId, p.id, roleKey);
  return { id: p.id, token: await login(username) };
}

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  for (const [name, short] of [['Budget Section', 'BUD'], ['Disbursing Section', 'DSB']]) {
    const made = await post(op.token, '/api/org/units', { name, short_name: short, echelon: 'section', parent_id: 'G8' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  const units = db().prepare("SELECT id, short_name FROM units WHERE short_name IN ('BUD', 'DSB')").all() as Array<{ id: string; short_name: string }>;
  const bud = units.find((u) => u.short_name === 'BUD')!.id;
  alpha = await person('alpha', 'G8');
  bravo = await person('bravo', bud);
  charlie = await person('charlie', 'G8', 'nco');
  delta = await person('delta', 'G8');
  manager = await person('umanager', 'G8');
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: manager.id, role: 'admin' })).status, 201);
  manager.token = await login('umanager');
  g1lead = await person('gonelead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('gonelead');
  g1member = await person('gonemember');
  await enroll(app, g1lead.token, 'G1', g1member.id);
  const billet = await post(op.token, '/api/orgs/G8/billets', { title: 'Disbursing Clerk', code: '3432' });
  assert.equal(billet.status, 201, JSON.stringify(billet.body));
  billetId = billet.body.id;
  const g1Billet = await post(g1lead.token, '/api/orgs/G1/billets', { title: 'Admin Clerk' });
  assert.equal(g1Billet.status, 201, JSON.stringify(g1Billet.body));
  g1BilletId = g1Billet.body.id;
});
after(async () => { await app.close(); });

test('a leader fills a billet from the list, dates the assignment, names a supervisor and a check-in, and the history says who, how and why', async () => {
  const res = await put(op.token, `/api/org/units/G8/members/${alpha.id}`, { billet_id: billetId, assignment_start: '2026-10-01', assignment_end: '2027-09-30', supervisor_id: charlie.id, checked_in_on: '2026-09-28', reason: 'PCS orders' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([...res.body.changed].sort(), ['assignment_end', 'assignment_start', 'billet', 'billet_id', 'checked_in', 'supervisor']);
  const m = member(alpha.id, 'G8')!;
  assert.equal(m.billet_id, billetId);
  assert.equal(m.billet, 'Disbursing Clerk', 'a billet from the list sets its title too');
  assert.equal(m.assignment_start, '2026-10-01');
  assert.equal(record(alpha.id)!.supervisor_id, charlie.id);

  const written = events(alpha.id).filter((e) => ['supervisor', 'checked_in', 'assignment_start', 'assignment_end'].includes(e.field));
  assert.equal(written.length, 4);
  for (const e of written) {
    assert.equal(e.actor_id, op.id); assert.equal(e.source, 'leader'); assert.equal(e.reason, 'PCS orders');
    assert.equal(e.org_id, 'G8');
  }
  assert.equal(written.find((e) => e.field === 'supervisor')!.to_value, charlie.id);
  const entry = audits('edit_membership').at(-1)!;
  assert.equal(entry.subject_id, alpha.id);
  assert.match(entry.detail, /billet/); assert.match(entry.detail, /PCS orders/);

  const before = events(alpha.id).length;
  const again = await put(op.token, `/api/org/units/G8/members/${alpha.id}`, { billet_id: billetId, supervisor_id: charlie.id });
  assert.deepEqual(again.body.changed, []);
  assert.equal(events(alpha.id).length, before);

  // A title typed in instead leaves the list.
  await put(op.token, `/api/org/units/G8/members/${delta.id}`, { billet_id: billetId });
  const typed = await put(op.token, `/api/org/units/G8/members/${delta.id}`, { billet: 'Acting Clerk' });
  assert.equal(typed.status, 200);
  assert.equal(member(delta.id, 'G8')!.billet_id, null);
  assert.equal(member(delta.id, 'G8')!.billet, 'Acting Clerk');
});

test('the record reads as one: assignments, team, supervisor, the chain above them, roles, account and history', async () => {
  const res = await get(op.token, `/api/org/team/${alpha.id}/personnel`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const body = res.body;
  assert.equal(body.person.id, alpha.id);
  assert.equal(body.instances.length, 1);
  const inst = body.instances[0];
  assert.equal(inst.org_id, 'G8');
  assert.equal(inst.supervisor.id, charlie.id);
  assert.equal(inst.checked_in_on, '2026-09-28');
  assert.equal(inst.assignments[0].billet_id, billetId);
  assert.equal(inst.assignments[0].canManage, true);
  assert.deepEqual(inst.chain.map((p: any) => [p.id, p.relation]), [[charlie.id, 'supervisor'], [op.id, 'leader']], 'their supervisor, then the leader of their unit');
  assert.ok(inst.billets.some((b: any) => b.id === billetId), 'the list to choose a billet from, for one who may set it');
  assert.equal(body.account.status, 'active');
  assert.ok(body.history.events.some((e: any) => e.field === 'supervisor' && e.actor?.id === op.id && e.to_label?.includes('Charlie')));
  assert.ok(body.history.periods.length >= 1);
  assert.ok(body.records, 'the unit leader opens their records, so sees the counts');
  assert.equal(body.canOpenRecords, true);
  const theirs = await get(op.token, `/api/org/team/${charlie.id}/personnel`);
  assert.deepEqual(theirs.body.instances[0].supervises.map((p: any) => p.id), [alpha.id]);
  assert.ok(audits('view_personnel').some((a) => a.subject_id === alpha.id && a.actor_id === op.id));
  const own = await get(alpha.token, `/api/org/team/${alpha.id}/personnel`);
  assert.equal(own.status, 200);
  assert.equal(own.body.self, true);
  assert.ok(own.body.account && own.body.history && own.body.records);
  assert.equal(own.body.instances[0].canManage, false, 'nobody manages their own record');
  assert.ok(!audits('view_personnel').some((a) => a.actor_id === alpha.id));
});

test('who may read what: a roster reader sees the record without account, history or counts; a Unit Manager manages it without the records', async () => {
  // Charlie (NCO: Read records, no member detail) sees Alpha on a roster.
  const nco = await get(charlie.token, `/api/org/team/${alpha.id}/personnel`);
  assert.equal(nco.status, 200, JSON.stringify(nco.body));
  assert.equal(nco.body.account, null);
  assert.equal(nco.body.history, null);
  assert.equal(nco.body.records, null);
  assert.equal(nco.body.canOpenRecords, false);
  assert.equal(nco.body.instances[0].canManage, false);
  assert.deepEqual(nco.body.instances[0].billets, [], 'no list to choose from for one who cannot set it');
  assert.equal((await put(charlie.token, `/api/org/units/G8/members/${alpha.id}`, { checked_in_on: '2026-01-01' })).status, 403);

  // A Unit Manager manages members without reading records (ADR-0010): account and history, no counts.
  const um = await get(manager.token, `/api/org/team/${alpha.id}/personnel`);
  assert.equal(um.status, 200, JSON.stringify(um.body));
  assert.ok(um.body.account);
  assert.ok(um.body.history);
  assert.equal(um.body.records, null);
  assert.equal(um.body.canOpenRecords, false);
  assert.equal(um.body.instances[0].canManage, true);
  assert.equal((await get(manager.token, `/api/org/team/${alpha.id}`)).status, 403, 'and their records stay closed to them');
  const set = await put(manager.token, `/api/org/units/G8/members/${alpha.id}`, { assignment_end: '2027-10-31' });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  // Correcting a rank takes managing the Marine rather than reading their records.
  const rank = await put(manager.token, `/api/org/team/${alpha.id}/profile`, { rank_id: 'Cpl' });
  assert.equal(rank.status, 200, JSON.stringify(rank.body));
  const changed = events(alpha.id, 'rank').at(-1)!;
  assert.equal(changed.to_value, 'Cpl'); assert.equal(changed.source, 'leader'); assert.equal(changed.actor_id, manager.id);
  assert.equal(changed.org_id, null, 'a rank is the person’s wherever they serve');

  assert.equal((await get(delta.token, `/api/org/team/${alpha.id}/personnel`)).status, 403);
  assert.equal((await get(g1lead.token, `/api/org/team/${alpha.id}/personnel`)).status, 403);
  assert.equal((await put(g1lead.token, `/api/org/units/G8/members/${alpha.id}`, { checked_in_on: '2026-01-01' })).status, 403);
  assert.equal((await get(op.token, '/api/org/team/no-such-person/personnel')).status, 404);
});

test('nobody changes their own assignment, nor that of someone at or above them', async () => {
  const own = await put(alpha.token, `/api/org/units/G8/members/${alpha.id}`, { supervisor_id: delta.id });
  assert.equal(own.status, 403);
  const mine = await put(manager.token, `/api/org/units/G8/members/${manager.id}`, { checked_in_on: '2026-10-01' });
  assert.equal(mine.status, 403); assert.equal(mine.body.code, 'self_membership_change');
  // A Unit Manager sits at the unit leader's position, not above it.
  const up = await put(manager.token, `/api/org/units/G8/members/${op.id}`, { checked_in_on: '2026-10-01' });
  assert.equal(up.status, 403); assert.equal(up.body.code, 'hierarchy');
  // A Marine may type their own billet; it carries no list link.
  const sncoic = await person('sncoic', 'G8', 'sncoic');
  const typed = await put(sncoic.token, `/api/org/units/G8/members/${sncoic.id}`, { billet: 'Admin Chief' });
  assert.equal(typed.status, 200, JSON.stringify(typed.body));
  assert.equal(events(sncoic.id).length, 0, 'a billet title is membership history, not a personnel event');
});

test('a supervisor is someone else in the same Unit Instance, and supervision never loops', async () => {
  const self = await put(op.token, `/api/org/units/G8/members/${delta.id}`, { supervisor_id: delta.id });
  assert.equal(self.status, 400); assert.equal(self.body.code, 'supervisor_self');
  const outside = await put(op.token, `/api/org/units/G8/members/${delta.id}`, { supervisor_id: g1member.id });
  assert.equal(outside.status, 400); assert.equal(outside.body.code, 'supervisor_outside');
  // Alpha answers to Charlie; Charlie cannot answer to Alpha, nor to anyone who answers to Alpha.
  assert.equal((await put(op.token, `/api/org/units/G8/members/${delta.id}`, { supervisor_id: alpha.id })).status, 200);
  const loop = await put(op.token, `/api/org/units/G8/members/${charlie.id}`, { supervisor_id: delta.id });
  assert.equal(loop.status, 400); assert.equal(loop.body.code, 'supervisor_cycle');
  const dates = await put(op.token, `/api/org/units/G8/members/${delta.id}`, { assignment_start: '2026-10-01', assignment_end: '2026-09-01' });
  assert.equal(dates.status, 400); assert.ok(dates.body.fieldErrors.assignment_end);
  const notDay = await put(op.token, `/api/org/units/G8/members/${delta.id}`, { checked_in_on: '2026-02-30' });
  assert.equal(notDay.status, 400);
  const otherBillet = await put(op.token, `/api/org/units/G8/members/${delta.id}`, { billet_id: g1BilletId });
  assert.equal(otherBillet.status, 400); assert.ok(otherBillet.body.fieldErrors.billet_id, 'a billet of another Unit Instance is not on this unit’s list');
  // However far up the loop would close: a chain of eleven supervisors above the one named.
  const chain: Person[] = [];
  for (let i = 0; i < 12; i++) chain.push(await person(`chain${i}`, 'G8'));
  const link = db().prepare("INSERT INTO personnel_records (org_id, user_id, supervisor_id, updated_at) VALUES ('G8', ?, ?, '2026-10-22T00:00:00Z')");
  for (let i = 1; i < chain.length; i++) link.run(chain[i].id, chain[i - 1].id);
  const far = await put(op.token, `/api/org/units/G8/members/${chain[0].id}`, { supervisor_id: chain[11].id });
  assert.equal(far.status, 400, JSON.stringify(far.body)); assert.equal(far.body.code, 'supervisor_cycle');
  // Candidates are members of this Unit Instance the reader can see, never the Marine themselves.
  const found = await get(op.token, `/api/org/units/G8/supervisor-candidates?q=char&except=${delta.id}`);
  assert.equal(found.status, 200);
  assert.ok(found.body.results.some((p: any) => p.id === charlie.id));
  // Thirteen match "ch" (Charlie and the chain): ten are offered, and the answer says more match.
  const many = await get(op.token, `/api/org/units/G8/supervisor-candidates?q=ch&except=${delta.id}`);
  assert.deepEqual([many.body.results.length, many.body.more], [10, true]);
  assert.ok(!(await get(op.token, '/api/org/units/G8/supervisor-candidates?q=gone')).body.results.length, 'nobody from another Unit Instance');
  assert.equal((await get(charlie.token, '/api/org/units/G8/supervisor-candidates?q=al')).status, 403);
});

test('responsibilities are added and ended by those who manage the Marine, never deleted, and grant nothing', async () => {
  const add = await post(op.token, `/api/org/units/G8/members/${delta.id}/responsibilities`, { title: 'Safety NCO', starts_on: '2026-10-01', reason: 'Appointment letter' });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  const twice = await post(op.token, `/api/org/units/G8/members/${delta.id}/responsibilities`, { title: 'safety nco' });
  assert.equal(twice.status, 409); assert.equal(twice.body.code, 'duplicate_responsibility');
  assert.equal((await post(delta.token, `/api/org/units/G8/members/${delta.id}/responsibilities`, { title: 'Voting Officer' })).status, 403);
  assert.equal((await post(charlie.token, `/api/org/units/G8/members/${delta.id}/responsibilities`, { title: 'Voting Officer' })).status, 403);
  const permissionsBefore = (await get(delta.token, '/api/me')).body.permissions;
  const read = await get(delta.token, `/api/org/team/${delta.id}/personnel`);
  assert.deepEqual(read.body.instances[0].responsibilities.map((r: any) => r.title), ['Safety NCO']);
  assert.deepEqual((await get(delta.token, '/api/me')).body.permissions, permissionsBefore);
  assert.ok(audits('add_responsibility').some((a) => a.subject_id === delta.id));

  assert.equal((await post(charlie.token, `/api/org/responsibilities/${add.body.id}/end`, {})).status, 403);
  assert.equal((await post(g1lead.token, `/api/org/responsibilities/${add.body.id}/end`, {})).status, 404, 'another Unit Instance does not learn it exists');
  const ended = await post(op.token, `/api/org/responsibilities/${add.body.id}/end`, { reason: 'Rotated' });
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
  assert.equal((await post(op.token, `/api/org/responsibilities/${add.body.id}/end`, {})).status, 409);
  const row = db().prepare('SELECT * FROM personnel_responsibilities WHERE id = ?').get(add.body.id) as Record<string, any>;
  assert.ok(row.ended_at); assert.equal(row.ended_by, op.id);
  assert.ok(audits('end_responsibility').some((a) => a.entity_id === add.body.id));
  // An ended one stays in the history of those who may see it, and drops off the roster.
  assert.ok((await get(op.token, `/api/org/team/${delta.id}/personnel`)).body.instances[0].responsibilities.some((r: any) => r.ended_at));
  assert.ok(!(await get(charlie.token, `/api/org/team/${delta.id}/personnel`)).body.instances[0].responsibilities.length);
});

test('the personnel roster puts each Marine on their own team once, with status only for those the reader manages', async () => {
  const res = await get(op.token, '/api/org/units/G8/personnel');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = res.body.rows as Array<Record<string, any>>;
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'each Marine once');
  const b = rows.find((r) => r.id === bravo.id)!;
  assert.equal(b.team_label, 'BUD', 'on their own team beneath the unit');
  assert.equal(b.status, 'active');
  assert.equal(rows.find((r) => r.id === alpha.id)!.supervisor.id, charlie.id);
  assert.equal(res.body.canManage, true);
  assert.ok(audits('view_roster').some((a) => a.actor_id === op.id && /personnel/.test(a.detail)));

  const nco = await get(charlie.token, '/api/org/units/G8/personnel');
  assert.equal(nco.status, 200);
  assert.equal(nco.body.canManage, false);
  assert.ok(nco.body.rows.filter((r: any) => !r.self).every((r: any) => r.status === undefined), 'no account status for those they do not manage');
  assert.deepEqual(nco.body.billets, []);
  assert.equal((await get(manager.token, '/api/org/units/G8/personnel')).status, 200, 'a Unit Manager has the roster');
  assert.equal((await get(delta.token, '/api/org/units/G8/personnel')).status, 403);
  assert.equal((await get(g1lead.token, '/api/org/units/G8/personnel')).status, 403);
});

test('a bulk change is previewed, applied all or nothing, audited as one batch and row by row', async () => {
  const bud = db().prepare("SELECT id FROM units WHERE short_name = 'BUD'").pluck().get() as string;
  const items = [{ user_id: alpha.id, unit_id: 'G8' }, { user_id: bravo.id, unit_id: bud }];
  const preview = await post(op.token, '/api/org/units/G8/personnel/bulk', { items, action: 'checked_in', value: '2026-10-15', dry_run: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.applied, false); assert.equal(preview.body.refused, 0);
  assert.ok(preview.body.results.every((r: any) => r.ok && r.changed.includes('checked_in')));
  assert.equal(record(alpha.id)!.checked_in_on, '2026-09-28', 'a preview changes nothing');
  assert.equal(record(bravo.id), undefined);

  const applied = await post(op.token, '/api/org/units/G8/personnel/bulk', { items, action: 'checked_in', value: '2026-10-15', reason: 'Reorganization' });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.equal(applied.body.applied, true);
  const batch = applied.body.batch_id;
  assert.ok(batch);
  assert.equal(record(alpha.id)!.checked_in_on, '2026-10-15');
  assert.equal(record(bravo.id)!.checked_in_on, '2026-10-15');
  for (const id of [alpha.id, bravo.id]) {
    const e = events(id, 'checked_in').at(-1)!;
    assert.equal(e.batch_id, batch); assert.equal(e.reason, 'Reorganization'); assert.equal(e.actor_id, op.id);
  }
  assert.ok(audits('personnel_bulk').some((a) => a.detail.includes(batch)));
  assert.equal(audits('edit_membership').filter((a) => a.detail.includes(`bulk ${batch}`)).length, 2, 'each Marine as their single change');

  // One refused row and nothing is applied: here, the actor among the Marines they change.
  const mixed = await post(op.token, '/api/org/units/G8/personnel/bulk', { items: [{ user_id: delta.id, unit_id: 'G8' }, { user_id: op.id, unit_id: 'G8' }], action: 'assignment_end', value: '2027-12-31' });
  assert.equal(mixed.status, 409); assert.equal(mixed.body.code, 'bulk_refused'); assert.equal(mixed.body.refused, 1);
  assert.equal(mixed.body.results.find((r: any) => r.user_id === op.id).code, 'self_membership_change');
  assert.notEqual(member(delta.id, 'G8')!.assignment_end, '2027-12-31', 'the row that passed was rolled back with the one that did not');

  const twice = await post(op.token, '/api/org/units/G8/personnel/bulk', { items: [items[0], items[0]], action: 'checked_in', value: null });
  assert.equal(twice.status, 400); assert.equal(twice.body.code, 'duplicate_row');
  assert.equal((await post(op.token, '/api/org/units/G8/personnel/bulk', { items, action: 'checked_in', value: '15 Oct' })).status, 400);
  assert.equal((await post(charlie.token, '/api/org/units/G8/personnel/bulk', { items, action: 'checked_in', value: null })).status, 403);
  // The view bounds who is changed: Alpha is not in the Budget Section.
  const outside = await post(op.token, `/api/org/units/${bud}/personnel/bulk`, { items: [items[0]], action: 'checked_in', value: null });
  assert.equal(outside.status, 409); assert.equal(outside.body.results[0].code, 'outside_view');

  const billet = await post(op.token, '/api/org/units/G8/personnel/bulk', { items: [items[0]], action: 'billet', value: billetId });
  assert.equal(billet.status, 200, JSON.stringify(billet.body));
  const resp = await post(op.token, '/api/org/units/G8/personnel/bulk', { items, action: 'responsibility', value: 'Voting Assistance Officer' });
  assert.equal(resp.status, 200, JSON.stringify(resp.body));
  assert.equal((db().prepare("SELECT COUNT(*) FROM personnel_responsibilities WHERE title = 'Voting Assistance Officer' AND ended_at IS NULL").pluck().get() as number), 2);
  const dsb = db().prepare("SELECT id FROM units WHERE short_name = 'DSB'").pluck().get() as string;
  const moved = await post(op.token, '/api/org/units/G8/personnel/bulk', { items: [items[1]], action: 'move', value: dsb });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.ok(member(bravo.id, dsb)); assert.equal(member(bravo.id, bud), undefined);
  assert.equal(record(bravo.id)!.checked_in_on, '2026-10-15', 'a move between teams keeps the record of the Unit Instance');
  assert.ok(audits('move_member').some((a) => a.subject_id === bravo.id && a.detail.includes('bulk')));
});

test('leaving the Unit Instance ends the record there: supervisor, check-in, responsibilities, and those they supervised', async () => {
  const echo = await person('echo', 'G8');
  const foxtrot = await person('foxtrot', 'G8');
  assert.equal((await put(op.token, `/api/org/units/G8/members/${echo.id}`, { supervisor_id: charlie.id, checked_in_on: '2026-08-01' })).status, 200);
  assert.equal((await put(op.token, `/api/org/units/G8/members/${foxtrot.id}`, { supervisor_id: echo.id })).status, 200);
  assert.equal((await post(op.token, `/api/org/units/G8/members/${echo.id}/responsibilities`, { title: 'Key Control Custodian' })).status, 201);
  const removed = await call('DELETE', op.token, `/api/org/units/G8/members/${echo.id}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.responsibilitiesEnded, 1);
  assert.equal(removed.body.supervisionsEnded, 1);
  assert.equal(record(echo.id)!.supervisor_id, null); assert.equal(record(echo.id)!.checked_in_on, null);
  assert.equal(record(foxtrot.id)!.supervisor_id, null);
  const left = db().prepare('SELECT * FROM personnel_responsibilities WHERE user_id = ?').get(echo.id) as Record<string, any>;
  assert.ok(left.ended_at); assert.equal(left.end_reason, 'left');
  assert.ok(events(echo.id, 'supervisor').some((e) => e.source === 'departure' && e.to_value === null));
  assert.ok(events(foxtrot.id, 'supervisor').some((e) => e.source === 'departure' && e.reason === 'Their supervisor left the Unit Instance'));
});

test('the history names every path that changes a personnel fact: the Marine, Vantage support, and a script', async () => {
  assert.equal((await put(delta.token, '/api/me/profile', { mos: '3451' })).status, 200);
  const mos = events(delta.id, 'mos').at(-1)!;
  assert.equal(mos.source, 'self'); assert.equal(mos.actor_id, delta.id);
  const golf = await person('golf', 'G8');
  const off = await post(op.token, `/api/platform/accounts/${golf.id}/deactivate`, { reason: 'Separated, awaiting the roster' });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((await post(op.token, `/api/platform/accounts/${golf.id}/reactivate`)).status, 200);
  assert.deepEqual(events(golf.id, 'account').map((e) => [e.to_value, e.source, e.actor_id, e.reason]), [['deactivated', 'support', op.id, 'Separated, awaiting the roster'], ['active', 'support', op.id, null]]);
  // A change nobody names, made outside the service, is still in the history, without an actor.
  db().prepare("UPDATE users SET eas = '2030-01-01' WHERE id = ?").run(delta.id);
  const eas = events(delta.id, 'eas').at(-1)!;
  assert.equal(eas.to_value, '2030-01-01'); assert.equal(eas.actor_id, null); assert.equal(eas.source, null);
  // A leader reads the person's changes since they joined the leader's command, without the name of who made one.
  const seen = await get(op.token, `/api/org/team/${delta.id}/personnel`);
  const shown = seen.body.history.events.find((e: any) => e.field === 'mos');
  assert.ok(shown); assert.equal(shown.actor, null);
});

test('the database keeps a billet, a responsibility and a supervisor inside their Unit Instance', () => {
  assert.throws(() => db().prepare('UPDATE unit_members SET billet_id = ? WHERE user_id = ? AND unit_id = ?').run(g1BilletId, alpha.id, 'G8'), /cross_instance/);
  assert.throws(() => db().prepare("INSERT INTO personnel_records (org_id, user_id, supervisor_id, updated_at) VALUES ('G8', ?, ?, '2026-10-22T00:00:00Z')").run(delta.id, g1member.id), /cross_instance/);
  assert.throws(() => db().prepare("UPDATE personnel_records SET supervisor_id = ? WHERE user_id = ? AND org_id = 'G8'").run(g1member.id, alpha.id), /cross_instance/);
  assert.throws(() => db().prepare("INSERT INTO personnel_responsibilities (id, org_id, user_id, unit_id, title, created_at) VALUES ('r-x', 'G8', ?, 'G1', 'Across', '2026-10-22T00:00:00Z')").run(alpha.id), /cross_instance/);
  assert.throws(() => db().prepare('UPDATE unit_billets SET org_id = ? WHERE id = ?').run('G1', billetId), /cross_instance/, 'nor does a billet move instances under its holders');
  assert.deepEqual(Object.fromEntries(Object.entries(instanceBoundaryViolations(db())).filter(([, n]) => n)), {});
});

test('what the personnel feed sets, a leader cannot change either, and the feed’s changes are in the history', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const marine = await fresh.register('feedmarine');
    await enroll(fresh, owner.token, 'G8', marine.id);
    fresh.ctx.db.prepare("UPDATE users SET edipi = '9876543210', rank_id = 'PFC' WHERE id = ?").run(marine.id);
    const roster = 'DoD ID,Last,First,MI,Grade,PMOS,EAS,RUC,Status\n9876543210,Marine,Feedmarine,,LCpl,0311,2026-11-01,G8,Active';
    const synced = await fresh.call('POST', '/api/orgs/G8/personnel/sync?source=MCTFS&apply=1', { token: owner.token, raw: Buffer.from(roster), headers: { 'content-type': 'text/plain' } });
    assert.equal(synced.status, 200, JSON.stringify(synced.body));
    const rank = fresh.ctx.db.prepare("SELECT * FROM personnel_events WHERE user_id = ? AND field = 'rank' ORDER BY id DESC").get(marine.id) as Record<string, any>;
    assert.equal(rank.to_value, 'LCpl'); assert.equal(rank.source, 'feed'); assert.match(rank.reason, /MCTFS/);
    const refused = await fresh.call('PUT', `/api/org/team/${marine.id}/profile`, { token: owner.token, body: { rank_id: 'Cpl' } });
    assert.equal(refused.status, 400); assert.equal(refused.body.code, 'field_is_sourced');
    const record = await fresh.call('GET', `/api/org/team/${marine.id}/personnel`, { token: owner.token });
    assert.ok(record.body.sourced.includes('rank_id'));
    // The same value is not a change, so a form that sends every field back is not refused for it.
    assert.equal((await fresh.call('PUT', `/api/org/team/${marine.id}/profile`, { token: owner.token, body: { rank_id: 'LCpl', middle_initial: 'Q' } })).status, 200);

    // A separation the feed makes and a later extract undoes gives back what leadership had entered: the billet from the
    // list, the assignment dates, the supervisor and the check-in.
    const billet = await fresh.call('POST', '/api/orgs/G8/billets', { token: owner.token, body: { title: 'Rifleman' } });
    assert.equal(billet.status, 201, JSON.stringify(billet.body));
    const set = await fresh.call('PUT', `/api/org/units/G8/members/${marine.id}`, { token: owner.token, body: { billet_id: billet.body.id, assignment_start: '2026-06-01', assignment_end: '2028-05-31', supervisor_id: owner.id, checked_in_on: '2026-05-28' } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const extract = (status: string) => fresh.call('POST', '/api/orgs/G8/personnel/sync?source=MCTFS&apply=1&confirm_separations=1', {
      token: owner.token, raw: Buffer.from(`DoD ID,Last,First,MI,Grade,PMOS,EAS,RUC,Status\n9876543210,Marine,Feedmarine,Q,LCpl,0311,2026-11-01,G8,${status}`), headers: { 'content-type': 'text/plain' },
    });
    assert.equal((await extract('Separated')).status, 200);
    const membership = () => fresh.ctx.db.prepare("SELECT * FROM unit_members WHERE user_id = ? AND unit_id = 'G8'").get(marine.id) as Record<string, any> | undefined;
    const kept = () => fresh.ctx.db.prepare("SELECT * FROM personnel_records WHERE org_id = 'G8' AND user_id = ?").get(marine.id) as Record<string, any>;
    assert.equal(membership(), undefined);
    assert.equal(kept().supervisor_id, null);
    assert.equal((await extract('Active')).status, 200);
    const back = membership()!;
    assert.ok(back, 'back in the unit');
    assert.deepEqual([back.billet, back.billet_id, back.assignment_start, back.assignment_end], ['Rifleman', billet.body.id, '2026-06-01', '2028-05-31']);
    assert.deepEqual([kept().supervisor_id, kept().checked_in_on], [owner.id, '2026-05-28']);
    const restored = fresh.ctx.db.prepare("SELECT * FROM personnel_events WHERE user_id = ? AND field = 'supervisor' ORDER BY id DESC").get(marine.id) as Record<string, any>;
    assert.equal(restored.to_value, owner.id); assert.equal(restored.source, 'feed');

    // A separation kept before 026 with dates out of order (ADR-0018): the extract still restores the membership, undated,
    // rather than being refused whole.
    assert.equal((await extract('Separated')).status, 200);
    const keptRow = "SELECT removed_units FROM personnel_roster WHERE org_id = 'G8' AND edipi = '9876543210'";
    const removed = JSON.parse((fresh.ctx.db.prepare(keptRow).get() as { removed_units: string }).removed_units) as Array<Record<string, unknown>>;
    removed[0].assignment_end = '2026-01-01';
    fresh.ctx.db.prepare("UPDATE personnel_roster SET removed_units = ? WHERE org_id = 'G8' AND edipi = '9876543210'").run(JSON.stringify(removed));
    const again = await extract('Active');
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual([membership()?.billet_id, membership()?.assignment_start, membership()?.assignment_end], [billet.body.id, null, null]);
  } finally { await fresh.close(); }
});

test('a responsibility from a team the Marine has since left is ended by whoever manages them now', async () => {
  // Bravo was given Voting Assistance Officer in the Budget Section, then moved to Disbursing (the bulk test above).
  const read = await get(op.token, `/api/org/team/${bravo.id}/personnel`);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const vao = read.body.instances[0].responsibilities.find((r: any) => r.title === 'Voting Assistance Officer');
  const bud = db().prepare("SELECT id FROM units WHERE short_name = 'BUD'").pluck().get() as string;
  assert.equal(vao.unit_id, bud);
  assert.ok(!member(bravo.id, bud), 'no longer in the unit the responsibility names');
  assert.equal(vao.canEnd, true, 'the End control is offered');
  // The move signed Bravo out, as a change of unit does.
  const own = await get(await login('bravo'), `/api/org/team/${bravo.id}/personnel`);
  assert.equal(own.body.instances[0].responsibilities.find((r: any) => r.id === vao.id).canEnd, false, 'not to the Marine');
  const ended = await post(op.token, `/api/org/responsibilities/${vao.id}/end`, {});
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
});

test('a deactivated account stays on the roster and record of those who manage it, marked so; a passkey counts as a second factor', async () => {
  const hotel = await person('hotel', 'G8');
  assert.equal((await post(op.token, `/api/platform/accounts/${hotel.id}/deactivate`, { reason: 'Awaiting separation orders' })).status, 200);
  const read = await get(op.token, `/api/org/team/${hotel.id}/personnel`);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.account.status, 'deactivated');
  assert.equal(read.body.canOpenRecords, false, 'the records route serves active accounts only');
  assert.equal(read.body.records, null);
  const row = (await get(op.token, '/api/org/units/G8/personnel')).body.rows.find((r: any) => r.id === hotel.id);
  assert.equal(row?.status, 'deactivated');
  assert.equal(row.canOpenRecords, false);
  // To a reader who does not manage them, the account is gone, as everywhere else.
  assert.equal((await get(charlie.token, `/api/org/team/${hotel.id}/personnel`)).status, 404);
  assert.ok(!(await get(charlie.token, '/api/org/units/G8/personnel')).body.rows.some((r: any) => r.id === hotel.id));
  assert.equal((await put(op.token, `/api/org/units/G8/members/${hotel.id}`, { assignment_end: '2026-12-31' })).status, 200);

  assert.equal((await get(op.token, `/api/org/team/${delta.id}/personnel`)).body.account.mfa, false);
  db().prepare("INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('pk-delta', ?, x'00', 'YubiKey', '2026-10-22T00:00:00Z')").run(delta.id);
  assert.equal((await get(op.token, `/api/org/team/${delta.id}/personnel`)).body.account.mfa, true);
});

test('the personal export carries the personnel record, its responsibilities and its history', async () => {
  const json = await get(alpha.token, '/api/me/export?format=json');
  assert.equal(json.status, 200, JSON.stringify(json.body).slice(0, 300));
  const archive = json.body;
  const g8 = archive.memberships.find((m: any) => m.unit_id === 'G8');
  assert.equal(g8.billet_id, billetId); assert.equal(g8.assignment_start, '2026-10-01');
  assert.deepEqual(archive.personnel.records.map((r: any) => [r.org_id, r.supervisor, r.checked_in_on]), [['G8', 'charlie', '2026-10-15']]);
  assert.ok(archive.personnel.responsibilities.some((r: any) => r.title === 'Voting Assistance Officer' && r.assigned_by === 'bolger'));
  assert.ok(archive.personnel.history.some((e: any) => e.field === 'supervisor' && e.actor === 'bolger' && e.reason === 'PCS orders'));
  assert.equal(archive.counts.personnel_history, archive.personnel.history.length);
  const zip = await app.call('GET', '/api/me/export?format=zip', { token: alpha.token, binary: true });
  assert.equal(zip.status, 200);
  const names = listZip(zip.buffer as Buffer);
  for (const name of ['personnel-records.csv', 'responsibilities.csv', 'personnel-history.csv']) assert.ok(names.includes(name), name);
});

test('Edit profile is offered exactly where saving it is allowed', async () => {
  const offered = async (token: string, id: string) => (await get(token, `/api/org/team/${id}/personnel`)).body.canEditProfile;
  assert.equal(await offered(op.token, alpha.id), true);
  assert.equal(await offered(manager.token, alpha.id), true, 'a Unit Manager corrects a rank');
  assert.equal(await offered(charlie.token, alpha.id), false, 'reading the roster is not managing them');
  assert.equal(await offered(alpha.token, alpha.id), false, 'their own profile is edited in Settings');
  // A deactivated account is not edited from here: the save refuses it.
  const hotel = db().prepare("SELECT id FROM users WHERE username = 'hotel'").pluck().get() as string;
  assert.equal(await offered(op.token, hotel), false);
  assert.equal((await put(op.token, `/api/org/team/${hotel}/profile`, { mos: '3451' })).status, 404);
  // A Marine whose primary unit is in G-1 also serves in G-8: G-1 keeps their profile, so G-8 is not offered it.
  await enroll(app, op.token, 'G8', g1member.id);
  assert.equal(await offered(op.token, g1member.id), false);
  assert.equal((await put(op.token, `/api/org/team/${g1member.id}/profile`, { mos: '3451' })).status, 403);
  assert.equal(await offered(g1lead.token, g1member.id), true);
  assert.equal((await put(g1lead.token, `/api/org/team/${g1member.id}/profile`, { mos: '3451' })).status, 200);
});

test('rows from teams the reader cannot see never crowd the reader’s own out of the history', async () => {
  const [bud, dsb] = ['BUD', 'DSB'].map((s) => db().prepare('SELECT id FROM units WHERE short_name = ?').pluck().get(s) as string);
  const juliet = await person('juliet', 'G8');
  // Juliet takes over Disbursing, which signs out its former leader.
  claimUnit(app.ctx, dsb, juliet.id);
  juliet.token = await login('juliet');
  op.token = await login('bolger');
  const kilo = await person('kilo', bud);
  await enroll(app, op.token, dsb, kilo.id);
  // One change in Disbursing, then more in Budget than a history shows, all of them newer.
  const event = db().prepare("INSERT INTO personnel_events (user_id, org_id, unit_id, field, from_value, to_value, at) VALUES (?, 'G8', ?, 'assignment_end', NULL, ?, ?)");
  const period = db().prepare('INSERT INTO unit_membership_periods (user_id, unit_id, billet, is_primary, started_at, ended_at) VALUES (?, ?, NULL, 0, ?, ?)');
  event.run(kilo.id, dsb, '2031-01-31', '2030-01-01T00:00:00.000Z');
  for (let i = 0; i < 320; i += 1) {
    const at = new Date(Date.UTC(2030, 1, 1) + i * 60_000).toISOString();
    event.run(kilo.id, bud, '2031-01-31', at);
    period.run(kilo.id, bud, at, at);
  }
  const read = await get(juliet.token, `/api/org/team/${kilo.id}/personnel`);
  assert.equal(read.status, 200, JSON.stringify(read.body).slice(0, 300));
  assert.ok(read.body.history.events.some((e: any) => e.unit_id === dsb), 'the change in their own team is shown');
  assert.ok(read.body.history.events.every((e: any) => e.unit_id !== bud), 'and nothing from a team they cannot see');
  assert.ok(read.body.history.periods.some((p: any) => p.unit_id === dsb));
  assert.ok(read.body.history.periods.every((p: any) => p.unit_id !== bud));
  const page = await get(juliet.token, `/api/org/team/${kilo.id}`);
  if (page.status === 200) assert.ok(page.body.history.some((p: any) => p.unit_id === dsb));
});

test('a deactivated account supervises nobody: those it supervised are left without one, in their history', async () => {
  const lima = await person('lima', 'G8');
  const mike = await person('mike', 'G8');
  assert.equal((await put(op.token, `/api/org/units/G8/members/${lima.id}`, { supervisor_id: mike.id })).status, 200);
  assert.equal((await post(op.token, `/api/platform/accounts/${mike.id}/deactivate`, { reason: 'Separated' })).status, 200);
  assert.equal(record(lima.id)!.supervisor_id, null);
  const cleared = events(lima.id, 'supervisor').at(-1)!;
  assert.deepEqual([cleared.from_value, cleared.to_value, cleared.source, cleared.actor_id, cleared.reason], [mike.id, null, 'support', op.id, 'Their supervisor’s account was deactivated']);
  assert.match(audits('deactivate_account').at(-1)!.detail, /supervisions ended: 1/);
  assert.equal((await get(op.token, `/api/org/team/${lima.id}/personnel`)).body.instances[0].supervisor, null);
});

test('a billet is not narrowed to one unit while a Marine in another holds it', async () => {
  const bud = db().prepare("SELECT id FROM units WHERE short_name = 'BUD'").pluck().get() as string;
  // Alpha holds the Disbursing Clerk billet, which every unit of G-8 has, in G-8 itself.
  assert.equal(member(alpha.id, 'G8')!.billet_id, billetId);
  const narrowed = await call('PATCH', op.token, `/api/orgs/G8/billets/${billetId}`, { unit_id: bud });
  assert.equal(narrowed.status, 409, JSON.stringify(narrowed.body));
  assert.equal(narrowed.body.code, 'billet_held');
  assert.equal(db().prepare('SELECT unit_id FROM unit_billets WHERE id = ?').pluck().get(billetId), null, 'unchanged');
  // Narrowed to the unit its holder serves in, it still fits; and it can be widened again.
  assert.equal((await call('PATCH', op.token, `/api/orgs/G8/billets/${billetId}`, { unit_id: 'G8' })).status, 200);
  assert.equal((await call('PATCH', op.token, `/api/orgs/G8/billets/${billetId}`, { unit_id: null })).status, 200);
});

test('a Marine moved to another billet of the catalogue under the same title leaves that in their history', async () => {
  // register: billet-id-change-no-history. The database closes a membership period when a billet's title changes. Two
  // billets of the catalogue can carry one title (the command's own and one unit's, each with its code), and moving a
  // Marine from one to the other changed no title: which billet they hold changed, and nothing recorded it.
  const fresh = await person('billetmove', 'G8');
  const units = await post(op.token, '/api/orgs/G8/billets', { title: 'Disbursing Clerk', code: '3432-G8', unit_id: 'G8' });
  assert.equal(units.status, 201, JSON.stringify(units.body));
  assert.equal((await put(op.token, `/api/org/units/G8/members/${fresh.id}`, { billet_id: billetId, reason: 'Checked in' })).status, 200);
  const periods = () => db().prepare('SELECT billet, start_reason, ended_at FROM unit_membership_periods WHERE user_id = ? AND unit_id = ? ORDER BY id').all(fresh.id, 'G8') as Array<Record<string, any>>;
  const periodsBefore = periods().length;
  assert.deepEqual(events(fresh.id, 'billet'), [], 'a new title is a new period, which says it; no second line');

  const moved = await put(op.token, `/api/org/units/G8/members/${fresh.id}`, { billet_id: units.body.id, reason: 'Realigned to the section T/O' });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual(moved.body.changed, ['billet_id'], 'the title is the same; the billet is not');
  assert.equal(member(fresh.id, 'G8')!.billet_id, units.body.id);
  assert.equal(periods().length, periodsBefore, 'no title changed, so no period closed');
  const written = events(fresh.id, 'billet');
  assert.equal(written.length, 1, 'and the history has the change');
  assert.deepEqual([written[0].from_value, written[0].to_value, written[0].org_id, written[0].unit_id], [billetId, units.body.id, 'G8', 'G8']);
  assert.deepEqual([written[0].actor_id, written[0].source, written[0].reason], [op.id, 'leader', 'Realigned to the section T/O'], 'with who, how and why, as every other line of it');

  // Whoever reads the history is told which billet, by what tells the two apart.
  const read = await get(op.token, `/api/org/team/${fresh.id}/personnel`);
  const line = read.body.history.events.find((e: any) => e.field === 'billet');
  assert.deepEqual([line.from_label, line.to_label], ['Disbursing Clerk (3432)', 'Disbursing Clerk (3432-G8)']);
  assert.equal(line.actor.id, op.id);
  const own = (await get(fresh.token, '/api/me/export?format=json')).body.personnel.history.find((e: any) => e.field === 'billet');
  assert.deepEqual([own.from_value, own.to_value, own.reason], ['Disbursing Clerk (3432)', 'Disbursing Clerk (3432-G8)', 'Realigned to the section T/O'], 'their own export names the billets, never this instance’s ids for them');

  // The same choice again changes nothing and writes nothing.
  assert.deepEqual((await put(op.token, `/api/org/units/G8/members/${fresh.id}`, { billet_id: units.body.id })).body.changed, []);
  assert.equal(events(fresh.id, 'billet').length, 1);
  // A title typed in, the same words, takes the Marine out of the catalogue: that is a change too.
  const typed = await put(op.token, `/api/org/units/G8/members/${fresh.id}`, { billet: 'Disbursing Clerk' });
  assert.deepEqual(typed.body.changed, ['billet_id']);
  const out = events(fresh.id, 'billet').at(-1)!;
  assert.deepEqual([out.from_value, out.to_value], [units.body.id, null]);
  const after = (await get(op.token, `/api/org/team/${fresh.id}/personnel`)).body.history.events.filter((e: any) => e.field === 'billet');
  assert.deepEqual([after[0].from_label, after[0].to_label], ['Disbursing Clerk (3432-G8)', 'the same title, typed in'], 'newest first');
  // Two billets with one title and no code between them are told apart by whose they are.
  const plain = await post(op.token, '/api/orgs/G8/billets', { title: 'Budget Analyst' });
  const plainUnit = await post(op.token, '/api/orgs/G8/billets', { title: 'Budget Analyst', unit_id: 'G8' });
  assert.equal(plain.status, 201); assert.equal(plainUnit.status, 201, JSON.stringify(plainUnit.body));
  await put(op.token, `/api/org/units/G8/members/${fresh.id}`, { billet_id: plain.body.id });
  await put(op.token, `/api/org/units/G8/members/${fresh.id}`, { billet_id: plainUnit.body.id });
  const told = (await get(op.token, `/api/org/team/${fresh.id}/personnel`)).body.history.events.find((e: any) => e.field === 'billet');
  assert.deepEqual([told.from_label, told.to_label], ['Budget Analyst, a billet of every unit', 'Budget Analyst, a billet of this unit']);
});

test('a Marine a leader seated again keeps what that leader set when the feed’s separation is undone', async () => {
  // register: feed-restore-overwrites-rejoin. The feed keeps what a separation took and gives it back when a later
  // extract lists the Marine as active. Between the two a leader had seated the Marine again, with another billet, other
  // dates and another supervisor, and no NCO role: the restore wrote the old billet, dates, supervisor, primary unit and
  // roles over all of it.
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const sql = fresh.ctx.db;
    const post = (path: string, body: unknown) => fresh.call('POST', path, { token: owner.token, body });
    const marine = await fresh.register('rejoiner');
    const other = await fresh.register('othersup');
    await enroll(fresh, owner.token, 'G8', marine.id, 'nco');
    await enroll(fresh, owner.token, 'G8', other.id, 'snco');
    const section = await post('/api/org/units', { name: 'Budget Section', short_name: 'BUD', echelon: 'section', parent_id: 'G8' });
    assert.equal(section.status, 201, JSON.stringify(section.body));
    await enroll(fresh, owner.token, section.body.id, marine.id);
    assert.equal((await post('/api/orgs/G8/roles', { user_id: marine.id, role: 'admin' })).status, 201);
    sql.prepare("UPDATE users SET edipi = '9876500001' WHERE id = ?").run(marine.id);
    const rifleman = (await post('/api/orgs/G8/billets', { title: 'Rifleman' })).body.id as string;
    const squad = (await post('/api/orgs/G8/billets', { title: 'Squad Leader' })).body.id as string;
    const assign = (unit: string, body: unknown) => fresh.call('PUT', `/api/org/units/${unit}/members/${marine.id}`, { token: owner.token, body });
    assert.equal((await assign('G8', { billet_id: rifleman, primary: true, assignment_start: '2026-06-01', assignment_end: '2028-05-31', supervisor_id: owner.id, checked_in_on: '2026-05-28' })).status, 200);
    // Something of theirs shared with the unit, which a separation freezes.
    const marineToken = (await fresh.login('rejoiner')).body.token as string;
    const entry = await fresh.call('POST', '/api/records/activities', { token: marineToken, body: { title: 'Reconciled 30 ULOs', date: '2026-07-01', visibility: 'unit', unit_id: 'G8' } });
    assert.equal(entry.status, 201, JSON.stringify(entry.body));

    const extract = (status: string) => fresh.call('POST', '/api/orgs/G8/personnel/sync?source=MCTFS&apply=1&confirm_separations=1', {
      token: owner.token, raw: Buffer.from(`DoD ID,Last,First,MI,Grade,PMOS,EAS,RUC,Status\n9876500001,Marine,Rejoiner,,LCpl,0311,2027-11-01,G8,${status}`), headers: { 'content-type': 'text/plain' },
    });
    const seat = (unit: string) => sql.prepare('SELECT billet, billet_id, is_primary, assignment_start, assignment_end FROM unit_members WHERE user_id = ? AND unit_id = ?').get(marine.id, unit) as Record<string, any> | undefined;
    const roles = (unit: string) => (sql.prepare('SELECT r.key FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND mr.unit_id = ? ORDER BY r.key').all(marine.id, unit) as Array<{ key: string }>).map((r) => r.key);
    const kept = () => sql.prepare("SELECT supervisor_id, checked_in_on FROM personnel_records WHERE org_id = 'G8' AND user_id = ?").get(marine.id) as Record<string, any>;
    const instanceRoles = () => (sql.prepare("SELECT role FROM org_roles WHERE org_id = 'G8' AND user_id = ?").all(marine.id) as Array<{ role: string }>).map((r) => r.role);
    const frozen = () => (sql.prepare('SELECT frozen_at FROM activities WHERE id = ?').get(entry.body.id) as { frozen_at: string | null }).frozen_at;
    assert.deepEqual(roles('G8'), ['marine', 'nco']);

    assert.equal((await extract('Separated')).status, 200);
    assert.equal(seat('G8'), undefined); assert.equal(seat(section.body.id), undefined);
    assert.ok(frozen(), 'what they shared is frozen as they leave');
    assert.deepEqual(instanceRoles(), []);

    // Their account, which the separation deactivated, is reactivated, and a leader seats them in G8 again: as a Squad
    // Leader under another supervisor, with no NCO role and no Unit Manager role.
    const reactivated = await fresh.call('POST', `/api/platform/accounts/${marine.id}/reactivate`, { token: owner.token });
    assert.equal(reactivated.status, 200, JSON.stringify(reactivated.body));
    await enroll(fresh, owner.token, 'G8', marine.id);
    assert.equal((await assign('G8', { billet_id: squad, assignment_start: '2026-12-01', assignment_end: '2029-11-30', supervisor_id: other.id, checked_in_on: '2026-12-02' })).status, 200);
    const set = { ...seat('G8')! };
    assert.deepEqual(roles('G8'), ['marine']);

    const seq = (sql.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log').get() as { n: number }).n;
    assert.equal((await extract('Active')).status, 200);
    assert.deepEqual(seat('G8'), set, 'the seat a leader gave them since is left exactly as set: billet, dates, primary');
    assert.deepEqual([set.billet, set.billet_id, set.assignment_start, set.assignment_end], ['Squad Leader', squad, '2026-12-01', '2029-11-30']);
    assert.deepEqual([kept().supervisor_id, kept().checked_in_on], [other.id, '2026-12-02'], 'and so are the supervisor and check-in named since');
    assert.deepEqual(roles('G8'), ['marine'], 'a role nobody gave them again does not come back by itself');
    assert.deepEqual(instanceRoles(), [], 'nor does a Unit Instance role');
    // What nobody has decided since comes back as it was: the other unit they served in, and their frozen record thaws.
    assert.ok(seat(section.body.id), 'the unit they have not been seated in again comes back');
    assert.equal(seat(section.body.id)!.is_primary, 0, 'without taking the primary unit from where a leader put it');
    assert.equal(seat('G8')!.is_primary, set.is_primary);
    assert.equal(frozen(), null, 'what the separation froze is theirs to edit again');
    const told = sql.prepare("SELECT detail FROM audit_log WHERE seq > ? AND action = 'personnel_restored'").get(seq) as { detail: string };
    assert.match(told.detail, /1 membership restored; 1 held again and left as set/);
    assert.equal(sql.prepare("SELECT removed_units FROM personnel_roster WHERE org_id = 'G8' AND edipi = '9876500001'").pluck().get(), null, 'and it is done once');

    // With nobody having seated them since, everything the separation took comes back, as before.
    assert.equal((await extract('Separated')).status, 200);
    assert.ok(frozen());
    assert.equal((await extract('Active')).status, 200);
    assert.deepEqual([seat('G8')!.billet_id, seat('G8')!.assignment_start, kept().supervisor_id], [squad, '2026-12-01', other.id]);
    assert.deepEqual(roles('G8'), ['marine']);
    assert.equal(frozen(), null, 'and what it froze thaws, whenever in the run each unit was left');
  } finally { await fresh.close(); }
});

test('a Marine’s timezone is their own setting: a leader who keeps their profile cannot set it', async () => {
  // register: leader-sets-timezone. The leader's profile route took the Marine's own profile fields less the email
  // address, and their timezone is one of those: how their own dates and times are shown to them. Whoever manages the
  // Marine's membership could change it.
  const zone = () => db().prepare('SELECT timezone, mos FROM users WHERE id = ?').get(delta.id) as { timezone: string | null; mos: string | null };
  assert.equal((await put(delta.token, '/api/me/profile', { timezone: 'Pacific/Honolulu' })).status, 200, 'theirs to set');
  const before = zone();
  assert.equal(before.timezone, 'Pacific/Honolulu');
  const edits = audits('edit_member_profile').length;
  for (const [who, name] of [[op, 'the unit’s leader'], [manager, 'a Unit Manager']] as const) {
    for (const body of [{ timezone: 'America/Chicago' }, { timezone: null }, { mos: '0111', timezone: 'America/Chicago' }]) {
      const res = await put(who.token, `/api/org/team/${delta.id}/profile`, body);
      assert.equal(res.status, 403, `${name}: ${JSON.stringify(body)} -> ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, 'own_setting');
    }
  }
  assert.deepEqual(zone(), before, 'nothing changed, not even the field sent beside it');
  assert.equal(audits('edit_member_profile').length, edits, 'and nothing was recorded as edited');
  // What a leader does keep is unchanged: the same save without the timezone goes through.
  const kept = await put(op.token, `/api/org/team/${delta.id}/profile`, { mos: '0111' });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.deepEqual(kept.body.changed, ['mos']);
  assert.deepEqual(zone(), { timezone: 'Pacific/Honolulu', mos: '0111' });
  // And the Marine still clears their own.
  assert.equal((await put(delta.token, '/api/me/profile', { timezone: null })).status, 200);
  assert.equal(zone().timezone, null);
});


test('a change made from a form opened before someone else changed the same field is refused, and names what the record says now', async () => {
  // The unit's leader and a Unit Manager both opened Delta's assignment: no supervisor, billet typed in.
  const path = `/api/org/units/G8/members/${delta.id}`;
  await put(op.token, path, { supervisor_id: null, billet: 'Acting Clerk', checked_in_on: null });
  const edits = () => audits('edit_membership').length;
  assert.deepEqual((await put(op.token, path, { supervisor_id: charlie.id, was: { supervisor_id: null } })).body.changed, ['supervisor']);
  const before = edits();
  const late = await put(manager.token, path, { supervisor_id: bravo.id, was: { supervisor_id: null } });
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.equal(late.body.code, 'assignment_changed');
  assert.deepEqual(Object.keys(late.body.current), ['supervisor'], 'only what differs');
  assert.equal(late.body.current.supervisor.id, charlie.id);
  assert.equal(record(delta.id)!.supervisor_id, charlie.id, 'the first change stands');
  assert.equal(edits(), before, 'and nothing was recorded as edited');
  // Another field merges; the same choice, or the same request sent again after a lost answer, is no conflict; and one
  // who has seen what the record says now may replace it.
  assert.deepEqual((await put(manager.token, path, { checked_in_on: '2026-10-05', was: { checked_in_on: null } })).body.changed, ['checked_in']);
  assert.deepEqual((await put(manager.token, path, { supervisor_id: charlie.id, was: { supervisor_id: null } })).body.changed, []);
  assert.deepEqual((await put(manager.token, path, { supervisor_id: bravo.id, was: { supervisor_id: charlie.id } })).body.changed, ['supervisor']);

  // A billet is its title and its place on the list together: the same title from the list is another billet.
  const typed = { billet: 'Acting Clerk', billet_id: null };
  assert.equal((await put(op.token, path, { billet_id: billetId, was: typed })).status, 200);
  const retitled = await put(manager.token, path, { billet: 'Disbursing Clerk', assignment_end: '2027-12-31', was: { ...typed, assignment_end: null } });
  assert.equal(retitled.status, 409, JSON.stringify(retitled.body));
  assert.deepEqual(retitled.body.current, { billet: 'Disbursing Clerk', billet_id: billetId });
  assert.deepEqual([member(delta.id, 'G8')!.billet_id, member(delta.id, 'G8')!.assignment_end], [billetId, null], 'refused whole');
  assert.deepEqual((await put(manager.token, path, { billet_id: billetId, was: typed })).body.changed, []);
});

test('two Marines of one name and rank are told apart in the supervisor search by their unit', async () => {
  const [bud, dsb] = ['BUD', 'DSB'].map((s) => db().prepare('SELECT id FROM units WHERE short_name = ?').pluck().get(s) as string);
  const one = await app.register('twinone', { first_name: 'Alex', last_name: 'Twinning', rank_id: 'Sgt' });
  const two = await app.register('twintwo', { first_name: 'Alex', last_name: 'Twinning', rank_id: 'Sgt' });
  await enroll(app, op.token, bud, one.id);
  await enroll(app, op.token, dsb, two.id);
  const found = await get(op.token, '/api/org/units/G8/supervisor-candidates?q=twinn');
  assert.equal(found.status, 200, JSON.stringify(found.body));
  // Both read "Sgt Alex Twinning" and nothing more, so whichever was chosen was a guess.
  const rows = found.body.results.map((p: any) => [p.id, p.rank_abbr, p.first_name, p.last_name, p.unit]);
  assert.deepEqual(rows.sort(), [[one.id, 'Sgt', 'Alex', 'Twinning', 'BUD'], [two.id, 'Sgt', 'Alex', 'Twinning', 'DSB']].sort());
  // Someone in two sections side by side is named by their own (primary) one, whichever comes first by name: twin two's
  // own section is Disbursing, and Budget, which they are added to, sorts before it.
  await enroll(app, op.token, dsb, one.id);
  await enroll(app, op.token, bud, two.id);
  const again = await get(op.token, '/api/org/units/G8/supervisor-candidates?q=twinn');
  const unitOf = (body: any, id: string) => body.results.find((p: any) => p.id === id).unit;
  assert.deepEqual([unitOf(again.body, one.id), unitOf(again.body, two.id)], ['BUD', 'DSB']);
});

test('two Marines of one name who joined the command first and a section later are told apart by their section, as the roster names them', async () => {
  const [bud, dsb] = ['BUD', 'DSB'].map((s) => db().prepare('SELECT id FROM units WHERE short_name = ?').pluck().get(s) as string);
  const one = await app.register('pairone', { first_name: 'Jo', last_name: 'Pairing', rank_id: 'Sgt' });
  const two = await app.register('pairtwo', { first_name: 'Jo', last_name: 'Pairing', rank_id: 'Sgt' });
  // G8 is each one's first and so primary unit; the sections came later.
  for (const p of [one, two]) await enroll(app, op.token, 'G8', p.id);
  await enroll(app, op.token, bud, one.id);
  await enroll(app, op.token, dsb, two.id);
  assert.deepEqual([member(one.id, 'G8')!.is_primary, member(one.id, bud)!.is_primary, member(two.id, 'G8')!.is_primary, member(two.id, dsb)!.is_primary], [1, 0, 1, 0]);
  const found = await get(op.token, '/api/org/units/G8/supervisor-candidates?q=pairi');
  assert.equal(found.status, 200, JSON.stringify(found.body));
  const rows = found.body.results.map((p: any) => [p.id, p.unit]);
  assert.deepEqual(rows.sort(), [[one.id, 'BUD'], [two.id, 'DSB']].sort(), 'each by the deepest unit they are in, not the command both joined first');
  // The roster names them the same way.
  const roster = await get(op.token, '/api/org/units/G8/personnel');
  assert.equal(roster.status, 200, JSON.stringify(roster.body));
  const team = (id: string) => roster.body.rows.find((r: any) => r.id === id).team_label;
  assert.deepEqual([team(one.id), team(two.id)], ['BUD', 'DSB']);
});
