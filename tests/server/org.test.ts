import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, PASSWORD, type TestApp, today } from './helpers.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';
import { auditAppendOnlyTriggers } from '../../server/db/index.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let sncoic: { token: string; id: string };
let nco: { token: string; id: string };
let marine: { token: string; id: string };
let other: { token: string; id: string };
before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  sncoic = await app.register('sncoic', { rank_id: 'GySgt' });
  nco = await app.register('nco', { rank_id: 'Cpl' });
  marine = await app.register('marine');
  other = await app.register('other');
  await enroll(app, op.token, 'G8', sncoic.id, 'sncoic');
  await enroll(app, op.token, 'G8', nco.id, 'nco');
  await enroll(app, op.token, 'G8', marine.id);
  sncoic.token = (await app.login('sncoic')).body.token;
  nco.token = (await app.login('nco')).body.token;
  marine.token = (await app.login('marine')).body.token;
});
after(async () => { await app.close(); });

test('a sub-unit needs authority over its parent; a unit of your own does not', async () => {
  const denied = await app.call('POST', '/api/org/units', { token: nco.token, body: { name: 'Sneaky', parent_id: 'G8' } });
  assert.equal(denied.status, 403);

  const top = await app.call('POST', '/api/org/units', { token: sncoic.token, body: { name: 'Top level' } });
  assert.equal(top.status, 201, JSON.stringify(top.body));
  assert.equal(top.body.owner_user_id, sncoic.id, 'the person who made it owns it');
  assert.equal(top.body.parent_id, null, 'and it hangs off nothing');

  // Owning a new unit confers nothing anywhere else.
  const after = await app.call('GET', '/api/me', { token: (await app.login('sncoic')).body.token });
  assert.ok((after.body.permissions[top.body.id] || 0) > 0, 'authority inside their own unit');
  assert.equal(after.body.permissions['G8'], (await app.call('GET', '/api/me', { token: sncoic.token })).body.permissions['G8'],
    'and no change to what they hold in G8');
  const ok = await app.call('POST', '/api/org/units', { token: sncoic.token, body: { name: 'Accounting Section', short_name: 'ACCT', parent_id: 'G8' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.id, 'ACCT');
  assert.equal(ok.body.owner_user_id, sncoic.id);
  assert.equal((await app.call('POST', '/api/org/units', { token: sncoic.token, body: { name: 'Accounting Section', short_name: 'ACCT', parent_id: 'G8' } })).status, 409);
  const cycle = await app.call('PUT', '/api/org/units/G8', { token: op.token, body: { parent_id: 'ACCT' } });
  assert.equal(cycle.status, 400);
  const rename = await app.call('PUT', '/api/org/units/ACCT', { token: sncoic.token, body: { name: 'Accounting Branch' } });
  assert.equal(rename.status, 200);
  assert.equal(rename.body.name, 'Accounting Branch');
});

test('authority in a unit reaches the units beneath it, never the ones above', async () => {
  // op owns G8 but was never enrolled in ACCT, which sits under G8; sncoic owns ACCT.
  const me = await app.call('GET', '/api/me', { token: op.token });
  assert.ok(me.body.permissions.ACCT & PERMISSIONS.VIEW_RECORDS, 'G8 authority reaches ACCT');
  assert.ok(me.body.positions.ACCT > 100, 'and outranks ACCT’s own leader there');
  const rec = await app.call('POST', '/api/records/activities', { token: (await app.login('sncoic')).body.token, body: { title: 'ACCT only', visibility: 'unit', unit_id: 'ACCT' } });
  assert.equal(rec.status, 201);
  assert.equal((await app.call('GET', `/api/records/activities/${rec.body.id}`, { token: op.token })).status, 200);
  assert.equal((await app.call('GET', '/api/org/units/ACCT/dashboard', { token: op.token })).status, 200);

  const lone = await app.register('acctonly');
  await enroll(app, op.token, 'ACCT', lone.id, 'sncoic');
  const token = (await app.login('acctonly')).body.token;
  const theirs = await app.call('GET', '/api/me', { token });
  assert.equal(theirs.body.permissions.G8, undefined, 'a role in ACCT confers nothing in G8');
  assert.ok(theirs.body.viewableUnitIds.includes('G8'), 'though they can open G8 as the command above them');
  const g8 = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'G8 only', visibility: 'unit', unit_id: 'G8' } });
  assert.equal((await app.call('GET', `/api/records/activities/${g8.body.id}`, { token })).status, 403);
  assert.equal((await app.call('GET', '/api/org/units/G8/dashboard', { token })).status, 403);
});

test('a leader is listed the roles of a unit beneath theirs that they never joined, and a plain member is not', async () => {
  // op leads G8 and belongs to G8 alone; ACCT sits under it, and its own leader made it.
  const mine = await app.call('GET', '/api/org/roles', { token: op.token });
  const nco = mine.body.roles.find((r: any) => r.id === 'ACCT:nco');
  assert.ok(nco, 'the roles they may give in ACCT are offered');
  assert.equal(nco.editable, true);
  assert.equal(new Set(mine.body.roles.map((r: any) => r.id)).size, mine.body.roles.length, 'each role once, though G8 is theirs both ways');
  const theirs = await app.call('GET', '/api/org/roles', { token: marine.token });
  assert.deepEqual([...new Set(theirs.body.roles.map((r: any) => r.unit_id))], ['G8'], 'a Marine in G8 reads the roles of G8 alone');
});

test('role hierarchy: cannot create, grant, or edit at or above own position, nor delegate unheld bits', async () => {
  const sn = (await app.login('sncoic')).body.token;
  const tooHigh = await app.call('POST', '/api/org/roles', { token: sn, body: { unit_id: 'G8', name: 'Shadow', position: 60, permissions: 1 } });
  assert.equal(tooHigh.status, 403);
  const admin = await app.call('POST', '/api/org/roles', { token: sn, body: { unit_id: 'G8', name: 'Admin-ish', position: 10, permissions: PERMISSIONS.ADMINISTRATOR } });
  assert.equal(admin.status, 403);
  assert.equal(admin.body.code, 'delegation');
  const ok = await app.call('POST', '/api/org/roles', { token: sn, body: { unit_id: 'G8', name: 'Reader', position: 10, permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS } });
  assert.equal(ok.status, 201);
  const grant = await app.call('POST', `/api/org/team/${marine.id}/roles`, { token: sn, body: { role_id: ok.body.id, unit_id: 'G8' } });
  assert.equal(grant.status, 200);
  const grantUp = await app.call('POST', `/api/org/team/${marine.id}/roles`, { token: sn, body: { role_id: 'G8:sncoic', unit_id: 'G8' } });
  assert.equal(grantUp.status, 403);
  const ncoGrant = await app.call('POST', `/api/org/team/${marine.id}/roles`, { token: (await app.login('nco')).body.token, body: { role_id: ok.body.id, unit_id: 'G8' } });
  assert.equal(ncoGrant.status, 403);
  const roles = await app.call('GET', '/api/org/roles', { token: sn });
  assert.ok(roles.body.roles.find((r: any) => r.id === ok.body.id).editable);
  assert.ok(!roles.body.roles.find((r: any) => r.id === 'G8:unit-leader').editable);
  const outsiderGrant = await app.call('POST', `/api/org/team/${other.id}/roles`, { token: sn, body: { role_id: ok.body.id, unit_id: 'G8' } });
  assert.equal(outsiderGrant.status, 400);
  assert.equal((await app.call('DELETE', `/api/org/team/${marine.id}/roles/${ok.body.id}`, { token: sn })).status, 200);
  assert.equal((await app.call('DELETE', `/api/org/roles/${ok.body.id}`, { token: sn })).status, 200);
  assert.equal((await app.call('DELETE', '/api/org/roles/G8:marine', { token: op.token })).status, 400);
});

test('editing a role revokes holders sessions so authority is re-read', async () => {
  const sn = (await app.login('sncoic')).body.token;
  const ncoToken = (await app.login('nco')).body.token;
  const edit = await app.call('PUT', '/api/org/roles/G8:nco', { token: sn, body: { permissions: PERMISSIONS.VIEW_UNIT } });
  assert.equal(edit.status, 200);
  assert.ok(edit.body.sessionsRevoked >= 1);
  assert.equal((await app.call('GET', '/api/me', { token: ncoToken })).status, 401);
  await app.call('PUT', '/api/org/roles/G8:nco', { token: sn, body: { permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.CREATE_SHARED_WORK | PERMISSIONS.CREATE_SHARED_GOALS } });
});

test('roster visibility and member detail gates', async () => {
  const roster = await app.call('GET', '/api/org/team', { token: (await app.login('nco')).body.token });
  assert.ok(roster.body.roster.length >= 4);
  assert.ok(!roster.body.roster.some((p: any) => p.id === other.id));
  const asMarine = await app.call('GET', '/api/org/team', { token: (await app.login('marine')).body.token });
  assert.equal(asMarine.body.roster.length, 1);
  const detail = await app.call('GET', `/api/org/team/${marine.id}`, { token: (await app.login('sncoic')).body.token });
  assert.equal(detail.status, 200);
  assert.ok(!('email' in detail.body.person));
  assert.equal((await app.call('GET', `/api/org/team/${marine.id}`, { token: (await app.login('nco')).body.token })).status, 403);
  assert.equal((await app.call('GET', `/api/org/team/${sncoic.id}`, { token: (await app.login('marine')).body.token })).status, 403);
  const selfDetail = await app.call('GET', `/api/org/team/${marine.id}`, { token: (await app.login('marine')).body.token });
  assert.equal(selfDetail.status, 200);
});

test('membership management respects hierarchy and freezes records on removal', async () => {
  const sn = (await app.login('sncoic')).body.token;
  const m = (await app.login('marine')).body.token;
  const rec = await app.call('POST', '/api/records/activities', { token: m, body: { title: 'Frozen later', visibility: 'unit' } });
  assert.equal((await app.call('DELETE', `/api/org/units/G8/members/${sncoic.id}`, { token: (await app.login('nco')).body.token })).status, 403);
  assert.equal((await app.call('DELETE', `/api/org/units/G8/members/${op.id}`, { token: sn })).status, 400);
  const dir = await app.call('GET', '/api/org/directory?unit_id=G8&q=oth', { token: sn });
  assert.equal(dir.status, 200);
  assert.ok(!dir.body.results.some((r: any) => r.id === other.id), 'an account the SNCOIC does not lead joins by invitation');
  const opDir = await app.call('GET', '/api/org/directory?unit_id=G8&q=oth', { token: (await app.login('bolger')).body.token });
  assert.ok(!opDir.body.results.some((r: any) => r.id === other.id), 'nobody, an organization owner included, pulls in an account they do not lead: it joins by invitation');
  assert.equal((await app.call('GET', '/api/org/directory?unit_id=G8&q=oth', { token: m })).status, 403);
  const billet = await app.call('PUT', `/api/org/units/G8/members/${marine.id}`, { token: sn, body: { billet: 'Fiscal Clerk' } });
  assert.equal(billet.status, 200);
  const removed = await app.call('DELETE', `/api/org/units/G8/members/${marine.id}`, { token: sn });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.recordsFrozen, 1);
  const marineAgain = (await app.login('marine')).body.token;
  const frozen = await app.call('PUT', `/api/records/activities/${rec.body.id}`, { token: marineAgain, body: { title: 'Edit frozen' } });
  assert.equal(frozen.status, 403);
  assert.equal((await app.call('GET', '/api/me', { token: marineAgain })).body.unitIds.length, 0);
  await enroll(app, op.token, 'G8', marine.id);
});

/** What someone was told about no longer leading a unit. */
const ledNoMore = (userId: string) => app.ctx.db.prepare("SELECT title, message FROM notifications WHERE user_id = ? AND kind = 'unit' AND title LIKE 'You no longer lead %' ORDER BY rowid").all(userId) as Array<{ title: string; message: string }>;

test('ownership transfer moves the Unit Leader role and strips the former owner', async () => {
  const transfer = await app.call('POST', '/api/org/units/ACCT/owner', { token: (await app.login('sncoic')).body.token, body: { user_id: nco.id } });
  assert.equal(transfer.status, 400);
  await app.call('POST', '/api/org/units/ACCT/members', { token: (await app.login('sncoic')).body.token, body: { user_id: nco.id } });
  const ok = await app.call('POST', '/api/org/units/ACCT/owner', { token: (await app.login('sncoic')).body.token, body: { user_id: nco.id } });
  assert.equal(ok.status, 200);
  const ncoMe = await app.call('GET', '/api/me', { token: (await app.login('nco')).body.token });
  assert.ok(ncoMe.body.ownedUnitIds.includes('ACCT'));
  const snMe = await app.call('GET', '/api/me', { token: (await app.login('sncoic')).body.token });
  assert.ok(!snMe.body.ownedUnitIds.includes('ACCT'));
  assert.equal(ledNoMore(sncoic.id).length, 0, 'who hands it over themselves is told nothing about it');
  assert.equal((await app.call('DELETE', '/api/org/units/ACCT', { token: (await app.login('nco')).body.token })).status, 400);
});

test('unit dashboard aggregates shared work and gates member rows', async () => {
  const sn = (await app.login('sncoic')).body.token;
  await app.call('POST', '/api/records/activities', { token: sn, body: { title: 'Obligated 4 MIPRs', visibility: 'unit', dollar_amount: 12000, dollar_type: 'obligated', quantity: 4, unit_label: 'MIPRs', result: 'zero returns', date: today() } });
  const dash = await app.call('GET', '/api/org/units/G8/dashboard', { token: sn });
  assert.equal(dash.status, 200);
  assert.ok(dash.body.totals.entries >= 1);
  assert.ok(dash.body.totals.dollars >= 12000);
  assert.ok(dash.body.members.length >= 3);
  assert.ok(dash.body.weekly.length >= 1);
  const ncoDash = await app.call('GET', '/api/org/units/G8/dashboard', { token: (await app.login('nco')).body.token });
  assert.equal(ncoDash.status, 200);
  // A Marine is listed only from a unit where the reader opens member records: none from G8 itself, only those of the
  // section this NCO now leads.
  assert.ok(ncoDash.body.members.length > 0);
  assert.ok(ncoDash.body.members.every((m: { team: string | null }) => m.team === 'ACCT'), JSON.stringify(ncoDash.body.members));
  assert.equal((await app.call('GET', '/api/org/units/G8/dashboard', { token: (await app.login('marine')).body.token })).status, 403);
  assert.equal((await app.call('GET', '/api/org/units/G8/dashboard?from=2026-13-01', { token: sn })).status, 400);
  // A day that passes the pattern but is not on the calendar is refused too, and a far end fills no week not yet begun.
  for (const q of ['from=2026-01-01&to=2026-02-30', 'from=2026-12-99&to=2026-12-31', 'from=2026-01-01&to=9999-12-31']) assert.equal((await app.call('GET', `/api/org/units/G8/dashboard?${q}`, { token: sn })).status, 400, q);
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const far = await app.call('GET', `/api/org/units/G8/dashboard?from=${ahead(-30)}&to=${ahead(700)}`, { token: sn });
  assert.equal(far.status, 200);
  assert.ok(far.body.weekly.length >= 1 && far.body.weekly.every((w: { week: string }) => Date.parse(`${w.week}T00:00:00Z`) <= Date.now() + 86_400_000), 'the weeks stop at this one');
});

test('audit log and export are permission-gated and chain-verified', async () => {
  const sn = (await app.login('sncoic')).body.token;
  const log = await app.call('GET', '/api/org/units/G8/audit', { token: sn });
  assert.equal(log.status, 200);
  assert.ok(log.body.rows.length > 5);
  assert.equal((await app.call('GET', '/api/org/units/G8/audit', { token: (await app.login('nco')).body.token })).status, 403);
  const exp = await app.call('GET', '/api/org/units/G8/export', { token: sn });
  assert.equal(exp.status, 200);
  assert.ok(Array.isArray(exp.body.activities));
  assert.ok(exp.body.activities.every((a: any) => a.visibility === 'unit'));
  const { verifyAuditChain } = await import('../../server/services/audit.ts');
  assert.equal(verifyAuditChain(app.ctx).ok, true);
  // The log is append-only (ADR-0013): the database refuses the edit. Somebody who drops its triggers can still rewrite
  // an entry, and the chain is what shows it.
  assert.throws(() => app.ctx.db.prepare("UPDATE audit_log SET detail = 'tampered' WHERE seq = 3").run(), /audit_append_only/);
  assert.equal(verifyAuditChain(app.ctx).ok, true);
  const original = (app.ctx.db.prepare('SELECT detail FROM audit_log WHERE seq = 3').get() as { detail: string | null }).detail;
  app.ctx.db.exec('DROP TRIGGER audit_log_no_update');
  try {
    app.ctx.db.prepare("UPDATE audit_log SET detail = 'tampered' WHERE seq = 3").run();
    assert.equal(verifyAuditChain(app.ctx).ok, false);
  } finally {
    // Put back as it was, so the trail the later tests export still verifies (an archive whose trail does not is refused).
    app.ctx.db.prepare('UPDATE audit_log SET detail = ? WHERE seq = 3').run(original);
    auditAppendOnlyTriggers(app.ctx.db);
  }
  assert.equal(verifyAuditChain(app.ctx).ok, true);
});

test('operator console: runtime settings, users, lifecycle, export/import, backup', async () => {
  const opToken = (await app.login('bolger')).body.token;
  assert.equal((await app.call('GET', '/api/platform/overview', { token: (await app.login('sncoic')).body.token })).status, 403);
  const overview = await app.call('GET', '/api/platform/overview', { token: opToken });
  assert.equal(overview.status, 200);
  assert.ok(overview.body.users >= 5);
  const rt = await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { aiModels: ['model-fast', 'model-large'], aiDefaultModel: 'model-large' } });
  assert.equal(rt.status, 200);
  assert.equal(rt.body.aiDefaultModel, 'model-large');
  const posted = await app.call('POST', '/api/platform/announcements', { token: opToken, body: { message: 'Drill weekend' } });
  assert.equal(posted.status, 201);
  assert.deepEqual((await app.call('GET', '/api/auth/setup')).body.announcements.notices.map((n: { message: string }) => n.message), ['Drill weekend'], 'the sign-in page shows the service’s announcement');
  assert.equal((await app.call('POST', `/api/platform/announcements/${posted.body.announcement.id}/withdraw`, { token: opToken })).status, 200);
  assert.equal((await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { aiModels: ['bad model!'] } })).status, 400);
  const users = await app.call('GET', '/api/platform/accounts', { token: opToken });
  assert.ok(users.body.accounts.some((u: any) => u.username === 'other'));
  const temp = await app.call('POST', `/api/platform/accounts/${other.id}/temporary-password`, { token: opToken });
  assert.equal(temp.status, 200);
  const otherLogin = await app.login('other', temp.body.password);
  assert.equal(otherLogin.body.mustChangePassword, true);
  assert.equal((await app.call('GET', '/api/records/activities', { token: otherLogin.body.token })).status, 403);
  assert.equal((await app.call('POST', '/api/me/password', { token: otherLogin.body.token, body: { current_password: temp.body.password, new_password: PASSWORD } })).status, 200);
  assert.equal((await app.call('POST', `/api/platform/accounts/${other.id}/deactivate`, { token: opToken })).status, 200);
  assert.equal((await app.login('other')).status, 401);
  assert.equal((await app.call('POST', `/api/platform/accounts/${other.id}/reactivate`, { token: opToken })).status, 200);
  assert.equal((await app.call('POST', `/api/platform/accounts/${op.id}/deactivate`, { token: opToken })).status, 400);
  // Vantage staff sign in with a second factor; a platform owner names them, never themselves.
  assert.equal((await app.call('POST', '/api/platform/staff', { token: opToken, body: { user_id: sncoic.id, role: 'support' } })).body.code, 'mfa_required');
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(sncoic.id);
  assert.equal((await app.call('POST', '/api/platform/staff', { token: opToken, body: { user_id: op.id, role: 'support' } })).status, 403);
  const grant = await app.call('POST', '/api/platform/staff', { token: opToken, body: { user_id: sncoic.id, role: 'support' } });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 0 WHERE id = ?').run(sncoic.id);
  assert.deepEqual((await app.call('GET', '/api/me', { token: (await app.login('sncoic')).body.token })).body.platform.roles, ['support']);
  assert.equal((await app.call('DELETE', `/api/platform/staff/${sncoic.id}/support`, { token: opToken })).status, 200);
  assert.equal((await app.call('DELETE', `/api/platform/staff/${op.id}/owner`, { token: opToken })).body.code, 'last_owner');
  const exp = await app.call('GET', '/api/platform/export', { token: opToken });
  assert.equal(exp.status, 200);
  assert.equal(exp.body.format, 'vantage-instance/1');
  assert.ok(exp.body.tables.users.length >= 5);
  assert.equal(exp.body.tables.sessions, undefined);
  const notFresh = await app.call('POST', '/api/platform/import', { token: opToken, body: exp.body });
  assert.equal(notFresh.status, 400);
  const audit = await app.call('GET', '/api/platform/audit?limit=20', { token: opToken });
  assert.equal(audit.body.rows.length, 20);
  assert.equal((await app.call('GET', '/api/platform/backup', { token: opToken })).status, 400);
  const maint = await app.call('POST', '/api/platform/maintenance', { token: opToken, body: { enabled: true, reason: 'Platform console maintenance check.' } });
  assert.equal(maint.body.maintenance, true);
  assert.equal((await app.call('GET', '/api/records/activities', { token: opToken })).status, 200);
  assert.equal((await app.call('GET', '/api/records/activities', { token: (await app.login('marine')).body.token })).status, 503);
  await app.call('POST', '/api/platform/maintenance', { token: opToken, body: { enabled: false } });
  app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL').run();
  assert.equal((await app.call('GET', '/api/platform/overview', { token: opToken })).status, 403);
});

test('instance import restores an archive into a fresh instance', async () => {
  const opToken = (await app.login('bolger')).body.token;
  const archive = (await app.call('GET', '/api/platform/export', { token: opToken })).body;
  const fresh = await startApp();
  try {
    const freshOp = await fresh.setupOperator();
    const res = await fresh.call('POST', '/api/platform/import', { token: freshOp.token, body: archive });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.counts.users, archive.tables.users.length);
    const login = await fresh.login('sncoic');
    assert.equal(login.status, 200);
    const list = await fresh.call('GET', '/api/records/activities', { token: login.body.token });
    assert.ok(list.body.length >= 1);
  } finally { await fresh.close(); }
});

test('private counselings never reach the unit dashboard', async () => {
  const marineToken = (await app.login('marine')).body.token;
  const res = await app.call('POST', '/api/records/counselings', { token: marineToken, body: { summary: 'Personal reflection', date: '2026-08-30', visibility: 'private', unit_id: op.unitId } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const dash = await app.call('GET', `/api/org/units/${op.unitId}/dashboard?from=2026-01-01&to=2026-12-31`, { token: op.token });
  assert.equal(dash.status, 200);
  const row = dash.body.members.find((m: any) => m.id === marine.id);
  assert.ok(row);
  assert.notEqual(row.last_counseling, '2026-08-30');
});

test('operator lifecycle actions require a fresh password confirmation', async () => {
  const opToken = (await app.login('bolger')).body.token;
  app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL').run();
  const stale = await app.call('POST', `/api/platform/accounts/${other.id}/logout`, { token: opToken });
  assert.equal(stale.status, 403);
  assert.equal(stale.body.code, 'sudo_required');
  assert.equal((await app.call('POST', `/api/platform/accounts/${other.id}/reset-mfa`, { token: opToken })).status, 403);
  await app.call('POST', '/api/auth/sudo', { token: opToken, body: { password: PASSWORD } });
  assert.equal((await app.call('POST', `/api/platform/accounts/${other.id}/logout`, { token: opToken })).status, 200);
});

test('reassigning a unit leader from the owner console strips the former leader', async () => {
  const opToken = (await app.login('bolger')).body.token;
  const unit = await app.call('POST', '/api/org/units', { token: opToken, body: { name: 'Disbursing', short_name: 'DISB', parent_id: op.unitId } });
  assert.equal(unit.status, 201, JSON.stringify(unit.body));
  const unitId = unit.body.id;
  await app.call('POST', `/api/org/units/${unitId}/members`, { token: opToken, body: { user_id: sncoic.id } });
  await app.call('POST', `/api/org/units/${unitId}/members`, { token: opToken, body: { user_id: nco.id } });
  await app.call('POST', '/api/auth/sudo', { token: opToken, body: { password: PASSWORD } });
  assert.equal((await app.call('POST', `/api/orgs/G8/units/${unitId}/leader`, { token: opToken, body: { user_id: sncoic.id } })).status, 200);
  const sncoicToken = (await app.login('sncoic')).body.token;
  assert.ok((await app.call('GET', '/api/me', { token: sncoicToken })).body.ownedUnitIds.includes(unitId));
  const opAgain = (await app.login('bolger')).body.token;
  await app.call('POST', '/api/auth/sudo', { token: opAgain, body: { password: PASSWORD } });
  assert.equal((await app.call('POST', `/api/orgs/G8/units/${unitId}/leader`, { token: opAgain, body: { user_id: nco.id } })).status, 200);
  const sncoicAfter = (await app.login('sncoic')).body.token;
  const me = await app.call('GET', '/api/me', { token: sncoicAfter });
  assert.ok(!me.body.ownedUnitIds.includes(unitId));
  assert.ok(!me.body.roles.some((r: any) => r.unit_id === unitId && r.key === 'unit-leader'));
  const ncoMe = await app.call('GET', '/api/me', { token: (await app.login('nco')).body.token });
  assert.ok(ncoMe.body.ownedUnitIds.includes(unitId));
  const told = { title: 'You no longer lead Disbursing', message: 'Somebody else was named its leader, and what you recorded stays.' };
  assert.deepEqual(ledNoMore(sncoic.id), [told], 'who led it before is told once');
  assert.equal(ledNoMore(op.id).length, 0, 'and not who named another in their own place');
  // Named again, they lead it as before; a leadership moved from the unit's own page tells them the same.
  const opLast = (await app.login('bolger')).body.token;
  await app.call('POST', '/api/auth/sudo', { token: opLast, body: { password: PASSWORD } });
  assert.equal((await app.call('POST', `/api/orgs/G8/units/${unitId}/leader`, { token: opLast, body: { user_id: nco.id } })).status, 200);
  assert.equal(ledNoMore(nco.id).length, 0);
  assert.equal((await app.call('POST', `/api/org/units/${unitId}/owner`, { token: opLast, body: { user_id: sncoic.id } })).status, 200);
  assert.deepEqual(ledNoMore(nco.id), [{ ...told, title: 'You no longer lead DISB' }]);
});

test('an invitation survives a rejected first attempt', async () => {
  const opToken = (await app.login('bolger')).body.token;
  const invite = await app.call('POST', `/api/org/units/${op.unitId}/invites`, { token: opToken, body: { first_name: 'Pat', last_name: 'Reyes' } });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  const token = new URL(invite.body.url).searchParams.get('token')!;
  const taken = await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'marine', password: PASSWORD, first_name: 'Pat', last_name: 'Reyes' } });
  assert.equal(taken.status, 400);
  const badRank = await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'reyes', password: PASSWORD, first_name: 'Pat', last_name: 'Reyes', rank_id: 'NOPE' } });
  assert.equal(badRank.status, 400);
  const ok = await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'reyes', password: PASSWORD, first_name: 'Pat', last_name: 'Reyes' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'reyes2', password: PASSWORD, first_name: 'Pat', last_name: 'Reyes' } })).status, 400);
});

test('the open invitations tell one that was revoked from one that was accepted', async () => {
  const token = (await app.login('bolger')).body.token;
  const invite = async (last_name: string) => (await app.call('POST', '/api/org/units/G8/invites', { token, body: { first_name: 'Pat', last_name } })).body as { id: string; url: string };
  const [accepted, revoked] = [await invite('Rivers'), await invite('Stone')];
  const link = (i: { url: string }) => new URL(i.url).searchParams.get('token')!;
  const accept = (i: { url: string }, username: string) => app.call('POST', '/api/auth/invite/accept', { body: { token: link(i), username, password: PASSWORD, first_name: 'Pat', last_name: 'Rivers' } });
  assert.equal((await accept(accepted, 'privers')).status, 200);
  assert.equal((await app.call('DELETE', `/api/org/invites/${revoked.id}`, { token })).status, 200);

  const { invites } = (await app.call('GET', '/api/org/units/G8/invites', { token })).body as { invites: Array<{ id: string; used_at: string | null; payload: Record<string, unknown> }> };
  const listed = (id: string) => { const i = invites.find((x) => x.id === id)!; return { over: Boolean(i.used_at), revoked: i.payload.revoked ?? false, last: i.payload.last_name }; };
  assert.deepEqual(listed(accepted.id), { over: true, revoked: false, last: 'Rivers' });
  assert.deepEqual(listed(revoked.id), { over: true, revoked: true, last: 'Stone' }, 'and it still says who it was for');
  assert.equal((await accept(revoked, 'pstone')).status, 400, 'the link opens nothing');
});

test('an invitation whose role was deleted still lets the person join, and says so to whoever sent it', async () => {
  const token = (await app.login('bolger')).body.token;
  await app.call('POST', '/api/auth/sudo', { token, body: { password: PASSWORD } });
  const role = await app.call('POST', '/api/org/roles', { token, body: { name: 'Night Desk', position: 5, permissions: 0, unit_id: 'G8' } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const invite = async () => new URL((await app.call('POST', '/api/org/units/G8/invites', { token, body: { role_id: role.body.id } })).body.url).searchParams.get('token')!;
  const [forNew, forMember] = [await invite(), await invite()];
  assert.equal((await app.call('DELETE', `/api/org/roles/${role.body.id}`, { token })).status, 200);

  const opened = await app.call('POST', '/api/auth/invite/accept', { body: { token: forNew, username: 'nightdesk', password: PASSWORD, first_name: 'Sam', last_name: 'Vale' } });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const joined = await app.register('nightdesk2', { first_name: 'Lee', last_name: 'Marsh' });
  assert.equal((await app.call('POST', '/api/auth/invite/claim', { token: joined.token, body: { token: forMember } })).status, 200);

  const told = (app.ctx.db.prepare("SELECT title, message FROM notifications WHERE user_id = ? AND title LIKE '%without the role%' ORDER BY rowid").all(op.id) as Array<{ title: string; message: string }>);
  assert.deepEqual(told.map((n) => n.title), ['Sam Vale joined G8 without the role in the invitation', 'Lee Marsh joined G8 without the role in the invitation']);
  assert.match(told[0].message, /deleted/);
  const held = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'unit_role_withheld' AND subject_id = ?").get(joined.id) as { detail: string } | undefined;
  assert.match(held?.detail ?? 'nothing recorded', /deleted/);
});

test('a role deleted while a join code gives it is told to whoever made the code, once for each code still in use', async () => {
  const token = (await app.login('bolger')).body.token;
  await app.call('POST', '/api/auth/sudo', { token, body: { password: PASSWORD } });
  const role = await app.call('POST', '/api/org/roles', { token, body: { name: 'Mail Room', position: 5, permissions: 0, unit_id: 'G8' } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const maker = await app.register('mailroom', { first_name: 'Sam', last_name: 'Vale' });
  const code = async (note: string, by = maker.id) => {
    const made = await app.call('POST', '/api/org/units/G8/join-codes', { token, body: { role_id: role.body.id, note } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    app.ctx.db.prepare('UPDATE unit_invites SET created_by = ? WHERE id = ?').run(by, made.body.id);
    return made.body as { id: string; code: string };
  };
  const live = await code('Second squad');
  const revoked = await code('Third squad');
  await code('Fourth squad');
  const expired = await code('Fifth squad');
  app.ctx.db.prepare("UPDATE unit_invites SET expires_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(expired.id);
  const spent = await code('Sixth squad');
  app.ctx.db.prepare('UPDATE unit_invites SET max_uses = 1, uses = 1 WHERE id = ?').run(spent.id);
  await code('Made by the person who deletes the role', op.id);
  assert.equal((await app.call('DELETE', `/api/org/units/G8/join-codes/${revoked.id}`, { token })).status, 200);
  assert.equal((await app.call('DELETE', `/api/org/roles/${role.body.id}`, { token })).status, 200);

  const told = app.ctx.db.prepare("SELECT user_id, title, message, action_url FROM notifications WHERE title LIKE '%join code%' ORDER BY rowid").all() as Array<{ user_id: string; title: string; message: string; action_url: string }>;
  assert.deepEqual(told.map((n) => [n.user_id, n.title]), Array(2).fill([maker.id, 'Your join code for G8 no longer gives Mail Room']));
  assert.match(told[0].message, /^That role was deleted\. The code noted “Second squad” still works/);
  assert.match(told[1].message, /^That role was deleted\. The code noted “Fourth squad” still works/);
  assert.equal(told[0].action_url, '/team/invitations?unit=G8', 'it opens the page where the code is revoked and another made, on that unit');
  assert.ok(!told[0].message.includes(live.code) && !told[0].message.includes(live.code.slice(0, 5)), 'the notice does not repeat the code');
  const joined = await app.register('mailroom2', { first_name: 'Lee', last_name: 'Marsh' });
  assert.equal((await app.call('POST', `/api/org/join-codes/${encodeURIComponent(live.code)}/join`, { token: joined.token })).status, 200, 'and the code still lets a Marine in');
});

test('removing a member returns their assigned unit work to its author', async () => {
  const opToken = (await app.login('bolger')).body.token;
  await app.call('POST', '/api/auth/sudo', { token: opToken, body: { password: PASSWORD } });
  const marineToken = (await app.login('marine')).body.token;
  const task = await app.call('POST', '/api/records/tasks', { token: opToken, body: { title: 'Assigned before departure', visibility: 'unit', unit_id: op.unitId, assignee_id: marine.id } });
  assert.equal(task.status, 201);
  assert.ok((await app.call('GET', '/api/records/tasks', { token: marineToken })).body.some((t: any) => t.id === task.body.id));
  assert.equal((await app.call('DELETE', `/api/org/units/${op.unitId}/members/${marine.id}`, { token: opToken })).status, 200);
  const after = await app.call('GET', `/api/records/tasks/${task.body.id}`, { token: opToken });
  assert.equal(after.body.assignee_id, null);
  const again = (await app.login('marine')).body.token;
  assert.ok(!(await app.call('GET', '/api/records/tasks', { token: again })).body.some((t: any) => t.id === task.body.id));
});

test('an owner can redefine the money metric, value types, and categories; forms, validation, and totals follow', async () => {
  const opToken = (await app.login('bolger')).body.token as string;
  const custom = {
    currency_label: 'Funds', currency_symbol: '€',
    value_types: [
      { key: 'executed', label: 'Executed', verb: 'executed', summable: true, definition: 'Money you executed.' },
      { key: 'reviewed', label: 'Reviewed', verb: 'reviewed', summable: false, definition: 'Passed through review.' },
    ],
    categories: [{ name: 'Contracting', color: '#1f9d6a' }, { name: 'Other', color: '#54627a' }],
    unit_suggestions: ['contracts', 'modifications'],
  };
  const saved = await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { metrics: custom } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.metrics.currency_label, 'Funds');
  const me = await app.call('GET', '/api/me', { token: opToken });
  assert.deepEqual(me.body.instance.metrics.value_types.map((t: { key: string }) => t.key), ['executed', 'reviewed']);

  const before = (await app.call('GET', '/api/org/units/G8/dashboard?from=2026-09-01&to=2026-09-30', { token: opToken })).body.totals;

  const ok = await app.call('POST', '/api/records/activities', { token: opToken, body: { title: 'Executed 3 contract mods', date: '2026-09-01', category: 'Contracting', dollar_amount: 5000, dollar_type: 'executed', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const passthrough = await app.call('POST', '/api/records/activities', { token: opToken, body: { title: 'Reviewed a package', date: '2026-09-02', dollar_amount: 700, dollar_type: 'reviewed', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(passthrough.status, 201);
  const retired = await app.call('POST', '/api/records/activities', { token: opToken, body: { title: 'Old style', date: '2026-09-03', dollar_amount: 1, dollar_type: 'reconciled' } });
  assert.equal(retired.status, 400);
  assert.match(retired.body.error, /Unknown value type/);

  // Headline totals follow the summable flags of the new types.
  const dash = await app.call('GET', '/api/org/units/G8/dashboard?from=2026-09-01&to=2026-09-30', { token: opToken });
  assert.equal(dash.status, 200, JSON.stringify(dash.body));
  assert.equal(Math.round(dash.body.totals.dollars - before.dollars), 5000);
  assert.equal(Math.round(dash.body.totals.reviewed - before.reviewed), 700);

  // The period comparison adds up by the same types as the analysis beside it.
  const days = 'from=2026-09-01&to=2026-09-30';
  const delta = (await app.call('GET', `/api/reports/delta?${days}`, { token: opToken })).body;
  const analysis = (await app.call('GET', `/api/reports/analysis?${days}`, { token: opToken })).body;
  const kpi = (key: string) => analysis.kpis.find((k: { key: string }) => k.key === key).value;
  assert.deepEqual([delta.headline.dollars.current, delta.headline.reviewed.current], [kpi('value'), kpi('reviewed')]);
  assert.deepEqual(delta.byDollarType.map((t: { key: string; label: string; current: number; summable: boolean }) => [t.key, t.label, t.current, t.summable]), [['executed', 'Executed', 5000, true], ['reviewed', 'Reviewed', 700, false]]);

  // Validation: every instance needs a headline type, keys must be unique.
  const noHeadline = await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { metrics: { ...custom, value_types: [{ key: 'x', label: 'X', summable: false }] } } });
  assert.equal(noHeadline.status, 400);
  const dupKeys = await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { metrics: { ...custom, value_types: [{ key: 'a', label: 'A', summable: true }, { key: 'a', label: 'B', summable: true }] } } });
  assert.equal(dupKeys.status, 400);
  const longWords = await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { metrics: { ...custom, value_types: [{ key: 'a', label: 'A'.repeat(41), verb: 'a'.repeat(41), summable: true }] } } });
  assert.equal(longWords.status, 400);
  assert.equal(longWords.body.error.match(/Keep it to 40 characters\./g)?.length, 2, `each box says its limit in words: ${longWords.body.error}`);

  // Settings survive a restart of the runtime.
  const { loadRuntime } = await import('../../server/app.ts');
  assert.equal(loadRuntime(app.ctx.db, app.ctx.config).metrics.currency_symbol, '€');
  const { DEFAULT_METRICS } = await import('../../shared/constants.ts');
  await app.call('PUT', '/api/platform/runtime', { token: opToken, body: { metrics: DEFAULT_METRICS } });
});

test('digest windows and AI dates follow the instance timezone', async () => {
  const { zonedDay } = await import('../../server/lib/clock.ts');
  const at = new Date('2026-09-04T23:30:00Z');
  assert.equal(zonedDay('America/New_York', 0, at), '2026-09-04');
  assert.equal(zonedDay('UTC', 0, at), '2026-09-04');
  assert.equal(zonedDay('Pacific/Kiritimati', 0, at), '2026-09-05');
  assert.equal(zonedDay('America/New_York', -7, at), '2026-08-28');
  assert.equal(zonedDay('America/New_York', 14, at), '2026-09-18');
});

test('a role given applies at once and keeps the person signed in; a role taken away signs them out (U8)', async () => {
  // Earlier tests here end the operator's sessions, so sign in afresh.
  op.token = (await app.login('bolger')).body.token;
  const person = await app.register('newnco', { rank_id: 'Sgt' });
  await enroll(app, op.token, 'G8', person.id);
  const token = (await app.login('newnco')).body.token as string;
  const can = async () => (await app.call('GET', '/api/me', { token })).status;
  const granted = await app.call('POST', `/api/org/team/${person.id}/roles`, { token: op.token, body: { role_id: 'G8:nco', unit_id: 'G8' } });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal(granted.body.sessionsRevoked, 0);
  assert.equal(await can(), 200, 'still signed in after being given a role');
  const me = (await app.call('GET', '/api/me', { token })).body as { memberships: Array<{ unit_id: string; roles?: Array<{ id: string }> }> };
  assert.ok(JSON.stringify(me).includes('G8:nco'), 'and the new role is already theirs on the next request');
  const removed = await app.call('DELETE', `/api/org/team/${person.id}/roles/G8:nco`, { token: op.token });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(await can(), 401, 'a role taken away still ends their sessions');
});

test('a leader brings in someone with an account by username: an invitation in their notices, or added at once and told (U9)', async () => {
  op.token = (await app.login('bolger')).body.token;
  const invited = await app.register('transferin', { rank_id: 'LCpl' });
  const added = await app.register('directadd', { rank_id: 'PFC' });
  const by = (body: Record<string, unknown>) => app.call('POST', '/api/org/units/G8/members/by-username', { token: op.token, body });
  const inMembers = (id: string) => Boolean(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = 'G8'").get(id));
  const notices = (id: string) => app.ctx.db.prepare('SELECT title, message, action_url FROM notifications WHERE user_id = ? ORDER BY created_at').all(id) as Array<{ title: string; message: string; action_url: string | null }>;

  assert.equal((await by({ username: 'no-such-person', mode: 'add' })).status, 404);
  assert.equal((await app.call('POST', '/api/org/units/G8/members/by-username', { token: (await app.login('marine')).body.token, body: { username: 'transferin', mode: 'add' } })).status, 403, 'only someone who manages members');

  // Invite: nothing changes until they accept, and the notice carries the invitation.
  const invite = await by({ username: 'TransferIn', mode: 'invite' });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  assert.equal(inMembers(invited.id), false);
  const offer = notices(invited.id).at(-1)!;
  assert.match(offer.title, /^Invitation to join /);
  assert.match(offer.action_url ?? '', /^\/invite\?token=/);
  const token = decodeURIComponent((offer.action_url ?? '').split('token=')[1]);
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: invited.token, body: { password: PASSWORD } })).status, 200);
  const accepted = await app.call('POST', '/api/auth/invite/claim', { token: invited.token, body: { token } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(inMembers(invited.id), true, 'accepting it makes them a member');

  // Add: only someone already in this Unit Instance (here, on a team under G8) is a member at once, still signed in,
  // and told who did it.
  assert.equal((await by({ username: 'directadd', mode: 'add' })).body.code, 'outside_instance', 'in no unit of this instance yet');
  const team = await app.call('POST', '/api/org/units', { token: op.token, body: { name: 'U9 team', short_name: 'U9', code: 'u9team', parent_id: 'G8' } });
  assert.equal(team.status, 201, JSON.stringify(team.body));
  await enroll(app, op.token, String(team.body.id), added.id);
  const before = (await app.call('GET', '/api/me', { token: added.token })).status;
  const add = await by({ username: 'directadd', mode: 'add', role_id: 'G8:nco' });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal(inMembers(added.id), true);
  assert.equal((await app.call('GET', '/api/me', { token: added.token })).status, before, 'still signed in');
  assert.match(notices(added.id).at(-1)!.message, /added you to .* as NCO\. If you did not expect this, ask /);
  assert.equal((await by({ username: 'directadd', mode: 'add' })).status, 409, 'already a member');

  // From another Unit Instance: invited, never added, and the leader learns nothing but the username typed.
  const outsider = await app.register('fromelsewhere', { rank_id: 'Cpl' });
  assert.equal((await app.call('POST', '/api/platform/orgs', { token: op.token, body: { name: 'Example Command G-1', code: 'G1', owner_user_id: outsider.id } })).status, 201);
  const refused = await by({ username: 'fromelsewhere', mode: 'add' });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'outside_instance');
  assert.doesNotMatch(JSON.stringify(refused.body), /Cpl|Fromelsewhere/i, 'no name or rank across the edge');
  assert.equal(inMembers(outsider.id), false);
  const offered = await by({ username: 'fromelsewhere', mode: 'invite' });
  assert.equal(offered.status, 201, JSON.stringify(offered.body));
  assert.equal(offered.body.name, 'fromelsewhere', 'only the username they typed');
  assert.equal(inMembers(outsider.id), false, 'nothing changes until they accept');
});

test('someone invited from outside the Unit Instance is known to it by their username alone until they accept, and only they can', async () => {
  op.token = (await app.login('bolger')).body.token;
  const outsider = await app.register('otherinstance', { rank_id: 'Cpl' });
  app.ctx.db.prepare("UPDATE users SET first_name = 'Orla', last_name = 'Quillfeather', email = 'orla.quillfeather@example.test' WHERE id = ?").run(outsider.id);
  assert.equal((await app.call('POST', '/api/platform/orgs', { token: op.token, body: { name: 'Example Command G-2', code: 'G2', owner_user_id: outsider.id } })).status, 201);
  assert.equal((await app.call('POST', '/api/org/units/G8/members/by-username', { token: op.token, body: { username: 'otherinstance', mode: 'invite' } })).status, 201);

  // Everything the unit and its Unit Instance can read of it: the open invitations, both access logs and a search of either.
  const read = async (path: string) => { const r = await app.call('GET', path, { token: op.token }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const logs = ['/api/org/units/G8/audit?action=invite_created', '/api/orgs/G8/audit?action=invite_created'];
  const open = await read('/api/org/units/G8/invites') as { invites: Array<{ email: string | null; payload: { username?: string } }> };
  assert.doesNotMatch(JSON.stringify(open), /Orla|Quillfeather/i, 'no name or address in the open invitations');
  assert.equal(open.invites[0].payload.username, 'otherinstance', 'which name who was invited as the leader did');
  for (const log of logs) {
    const [entry] = (await read(log)).rows as Array<{ subject_name: string | null; subject_username: string | null }>;
    assert.deepEqual([entry.subject_name, entry.subject_username], [null, 'otherinstance'], log);
    assert.deepEqual((await read(`${log}&q=quillfeather`)).rows, [], `${log}: nor found by a name nobody there was given`);
  }

  // The invitation is theirs: another account cannot take it, and it opens no second account.
  const notice = app.ctx.db.prepare("SELECT action_url FROM notifications WHERE user_id = ? AND title LIKE 'Invitation to join %'").get(outsider.id) as { action_url: string };
  const token = decodeURIComponent(notice.action_url.split('token=')[1]);
  const bystander = await app.register('bystander');
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: bystander.token, body: { password: PASSWORD } })).status, 200);
  assert.equal((await app.call('POST', '/api/auth/invite/claim', { token: bystander.token, body: { token } })).body.code, 'invite_other_account');
  assert.equal((await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'secondaccount', password: PASSWORD, first_name: 'Second', last_name: 'Account' } })).body.code, 'account_exists');

  const signedIn = (await app.login('otherinstance')).body.token as string;
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: signedIn, body: { password: PASSWORD } })).status, 200);
  assert.equal((await app.call('POST', '/api/auth/invite/claim', { token: signedIn, body: { token } })).status, 200);
  for (const log of logs) assert.equal(((await read(log)).rows as Array<{ subject_name: string | null }>)[0].subject_name, 'Orla Quillfeather', `${log}: named once they have joined`);
});
