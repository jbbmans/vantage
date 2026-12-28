import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import {
  ORG_ROLES, ORG_ROLE_KEYS, PLATFORM_ROLES, PLATFORM_ROLE_KEYS, PERMISSIONS, PERMISSION_LIST, ORG_STRUCTURE_BITS, ORG_STRUCTURE_GRANTS,
  RECORD_READING_BITS, UNIT_MANAGER_ROLES, VANTAGE_ADMINISTRATOR_ROLES, orgStructureBits, seniorOrgRoleLabel, seniorPlatformRoleLabel,
  type OrgPermission, type OrgRole, type PlatformPermission, type PlatformRole,
} from '../../shared/permissions.ts';
import { addMember, removeMember } from '../../server/services/org.ts';
import { orgCounts } from '../../server/services/organizations.ts';
import { sweepExpiries } from '../../server/services/access.ts';
import { provisionUnitInstance } from '../../server/services/provisioning.ts';
import { isUnitOwner, scopeFor } from '../../server/authz/scope.ts';

/**
 * Vantage Administrator and Unit Manager (ADR-0010): explicit roles, granular permissions checked by the server, Unit
 * Managers scoped to the Unit Instances they are assigned to and only while they belong to them, and nobody, at either
 * tier, elevating themselves.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person & { unitId: string };
const org: Partial<Record<OrgRole, Person>> = {};
const staff: Partial<Record<PlatformRole, Person>> = {};
let marine: Person;
let g1lead: Person;
const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;

/** A G8 member holding one Unit Instance role, granted by the Lead Unit Manager who set Vantage up. */
async function orgRoleHolder(username: string, role: OrgRole) {
  const person = await app.register(username);
  await enroll(app, op.token, 'G8', person.id);
  const granted = await post(op.token, '/api/orgs/G8/roles', { user_id: person.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  return { id: person.id, token: await login(username) };
}

/** Vantage staff sign in with a second factor; the test flag is lifted again to sign in. */
async function staffMember(username: string, role: PlatformRole) {
  const person = await app.register(username);
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(person.id);
  const granted = await post(op.token, '/api/platform/staff', { user_id: person.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 0 WHERE id = ?').run(person.id);
  return { id: person.id, token: await login(username) };
}

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' }); // this suite registers more people than one connection may
  op = await app.setupOperator();
  org.owner = await orgRoleHolder('leadum', 'owner');
  org.admin = await orgRoleHolder('unitmgr', 'admin');
  org.records = await orgRoleHolder('recoff', 'records');
  org.auditor = await orgRoleHolder('unitaud', 'auditor');
  marine = await app.register('plainmarine');
  await enroll(app, op.token, 'G8', marine.id);
  marine.token = await login('plainmarine');
  staff.owner = op;
  staff.admin = await staffMember('vadmin', 'admin');
  staff.support = await staffMember('vsupport', 'support');
  staff.auditor = await staffMember('vauditor', 'auditor');
  // A second Unit Instance, with its own Lead Unit Manager.
  g1lead = await app.register('gonelead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('gonelead');
});
after(async () => { await app.close(); });

test('the roles are explicit: no role is called just owner or admin, and full unit authority is not a manager role', () => {
  const labels = [...ORG_ROLE_KEYS.map((r) => ORG_ROLES[r].label), ...PLATFORM_ROLE_KEYS.map((r) => PLATFORM_ROLES[r].label)];
  assert.equal(new Set(labels).size, labels.length, 'every role has a name of its own');
  for (const label of labels) assert.doesNotMatch(label, /^(owner|admin|administrator)$/i, label);
  assert.equal(ORG_ROLES.owner.label, 'Lead Unit Manager');
  assert.equal(ORG_ROLES.admin.label, 'Unit Manager');
  assert.equal(PLATFORM_ROLES.owner.label, 'Lead Vantage Administrator');
  assert.equal(PLATFORM_ROLES.admin.label, 'Vantage Administrator');
  assert.deepEqual([...UNIT_MANAGER_ROLES], ['owner', 'admin']);
  assert.deepEqual([...VANTAGE_ADMINISTRATOR_ROLES], ['owner', 'admin']);
  assert.equal(PERMISSION_LIST.find((p) => p.key === 'ADMINISTRATOR')?.label, 'Full unit authority');
  assert.equal(seniorOrgRoleLabel(['auditor', 'admin']), 'Unit Manager');
  assert.equal(seniorPlatformRoleLabel(['support', 'owner']), 'Lead Vantage Administrator');
  assert.equal(seniorOrgRoleLabel([]), null);
});

test('Unit Instance permissions confer structure, mapped one to one, and never a bit that reads records', () => {
  for (const [permission, bit] of Object.entries(ORG_STRUCTURE_GRANTS)) assert.equal((bit as number) & RECORD_READING_BITS, 0, permission);
  assert.equal(ORG_STRUCTURE_BITS & RECORD_READING_BITS, 0);
  assert.equal(orgStructureBits(ORG_ROLES.owner.permissions), ORG_STRUCTURE_BITS);
  assert.equal(orgStructureBits(ORG_ROLES.admin.permissions), ORG_STRUCTURE_BITS, 'a Unit Manager staffs units as a Lead Unit Manager does');
  assert.equal(orgStructureBits(ORG_ROLES.records.permissions), 0, 'a Records Officer has no structural reach');
  assert.equal(orgStructureBits(ORG_ROLES.auditor.permissions), 0);
  assert.equal(orgStructureBits(['org.members']), PERMISSIONS.MANAGE_MEMBERS | PERMISSIONS.VIEW_UNIT);
});

test('every Unit Instance role opens exactly the console routes its permissions name, and only in its own Unit Instance', async () => {
  const routes: Array<[string, OrgPermission[]]> = [
    ['/overview', ['org.view']],
    ['/roles', ['org.view']],
    ['/units', ['org.view']],
    ['/members', ['org.members', 'org.owners', 'org.roles']],
    ['/personnel', ['org.personnel']],
    ['/retention', ['org.retention', 'org.holds']],
    ['/privacy/inventory', ['org.privacy']],
    ['/audit', ['org.audit']],
    ['/export', ['org.export']],
    ['/access', ['org.access', 'org.audit']],
    ['/configuration', ['org.view']],
    ['/unit-roles', ['org.roles', 'org.members', 'org.owners']],
    ['/roster.csv', ['org.export']],
  ];
  for (const role of ORG_ROLE_KEYS) {
    const holder = org[role]!;
    for (const [path, needs] of routes) {
      const allowed = needs.some((p) => ORG_ROLES[role].permissions.includes(p));
      const res = await get(holder.token, `/api/orgs/G8${path}`);
      assert.equal(res.status, allowed ? 200 : 403, `${ORG_ROLES[role].label} ${path}: ${JSON.stringify(res.body).slice(0, 160)}`);
      if (!allowed) assert.equal(res.body.code, 'org_permission');
      assert.equal((await get(holder.token, `/api/orgs/G1${path}`)).status, 404, `${ORG_ROLES[role].label} in another Unit Instance ${path}`);
    }
  }
  for (const [path] of routes) assert.equal((await get(marine.token, `/api/orgs/G8${path}`)).status, 404, `a member with no Unit Instance role ${path}`);
  // Writes follow the same permissions: assigning Unit Instance roles is a Lead Unit Manager's alone.
  const assign = await post(org.admin!.token, '/api/orgs/G8/roles', { user_id: marine.id, role: 'auditor' });
  assert.equal(assign.status, 403);
  assert.equal(assign.body.code, 'org_permission');
  assert.equal((await post(org.records!.token, '/api/orgs/G8/units/G8/leader', { user_id: marine.id })).status, 403, 'a Records Officer names no leader');
  assert.equal((await post(org.owner!.token, '/api/orgs/G8/roles', { user_id: g1lead.id, role: 'admin' })).status, 400, 'a role goes only to a member of the Unit Instance');
});

test('whoever places legal holds finds a member of their own Unit Instance by name, and an open hold names only its own members', async () => {
  const people = (token: string, q = '', orgId = 'G8') => get(token, `/api/orgs/${orgId}/holds/people?q=${encodeURIComponent(q)}`);
  for (const role of ORG_ROLE_KEYS) {
    const allowed = ORG_ROLES[role].permissions.includes('org.holds');
    assert.equal(allowed, role === 'owner' || role === 'records');
    assert.equal((await people(org[role]!.token, 'plain')).status, allowed ? 200 : 403, ORG_ROLES[role].label);
  }
  const records = org.records!.token;
  assert.deepEqual((await people(records, 'plainmarine mar')).body, { people: [{ id: marine.id, rank: 'LCpl', name: 'Plainmarine Marine' }], more: false }, 'an id, a rank and a name, and nothing else');
  assert.deepEqual((await people(records, '%')).body.people, [], 'a wildcard is a letter like any other');
  assert.deepEqual((await people(records, 'gonelead')).body.people, [], 'another Unit Instance’s member is never offered');
  assert.equal((await people(records, '', 'G1')).status, 404);

  const place = async (path: string, token: string, body: object) => { const r = await post(token, path, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id as string; };
  const own = await place('/api/orgs/G8/holds', records, { scope: 'user', subject_id: marine.id, reason: 'IG inquiry 2026-14' });
  const elsewhere = await place('/api/platform/holds', op.token, { scope: 'user', subject_id: g1lead.id, reason: 'IG inquiry 2026-15' });
  const { holds } = (await get(records, '/api/orgs/G8/retention')).body as { holds: Array<{ id: string; subject_name: string | null }> };
  assert.equal(holds.find((h) => h.id === own)?.subject_name, 'LCpl Plainmarine Marine');
  assert.equal(holds.find((h) => h.id === elsewhere)?.subject_name, null, 'a platform-wide hold over somebody else is listed without a name');
  for (const path of [`/api/orgs/G8/holds/${own}`, `/api/platform/holds/${elsewhere}`]) assert.equal((await app.call('DELETE', path, { token: op.token })).status, 200, path);
});

test('a Unit Manager is listed the roles of every unit in their own Unit Instance, and of none in another', async () => {
  assert.equal((await post(op.token, '/api/org/units', { name: 'Budget Section', short_name: 'BUDG', parent_id: 'G8' })).status, 201);
  const listed = async (token: string) => (await get(token, '/api/org/roles')).body.roles as Array<{ id: string; unit_id: string; editable: boolean }>;
  const roles = await listed(org.admin!.token);
  assert.equal(roles.find((r) => r.id === 'BUDG:nco')?.editable, true, 'a unit they run and never joined');
  assert.equal(roles.find((r) => r.id === 'BUDG:unit-leader')?.editable, false, 'and leading it is still not theirs to edit');
  assert.ok(!roles.some((r) => r.unit_id === 'G1'), 'nothing of the other Unit Instance');
  assert.deepEqual([...new Set((await listed(org.auditor!.token)).map((r) => r.unit_id))], ['G8'], 'an auditor, who gives no roles, reads those of their own unit');
});

test('every Vantage staff role opens exactly the console routes its permissions name; Unit Managers open none', async () => {
  const routes: Array<[string, PlatformPermission]> = [
    ['/overview', 'platform.view'],
    ['/operations', 'platform.view'],
    ['/sign-in-health', 'platform.view'],
    ['/flags', 'platform.view'],
    ['/maintenance', 'platform.view'],
    ['/orgs', 'platform.view'],
    ['/staff', 'platform.view'],
    ['/access', 'platform.view'],
    ['/accounts', 'platform.accounts'],
    ['/audit', 'platform.audit'],
    ['/usage', 'platform.usage'],
    ['/email', 'platform.email'],
    ['/holds', 'platform.data'],
  ];
  for (const role of PLATFORM_ROLE_KEYS) {
    const holder = staff[role]!;
    for (const [path, needs] of routes) {
      const allowed = PLATFORM_ROLES[role].permissions.includes(needs);
      const res = await get(holder.token, `/api/platform${path}`);
      assert.equal(res.status, allowed ? 200 : 403, `${PLATFORM_ROLES[role].label} ${path}: ${JSON.stringify(res.body).slice(0, 160)}`);
    }
  }
  for (const role of ORG_ROLE_KEYS) {
    const res = await get(org[role]!.token, '/api/platform/overview');
    assert.equal(res.status, 403, ORG_ROLES[role].label);
    assert.equal(res.body.code, 'not_staff');
    assert.equal((await app.call('PUT', '/api/platform/runtime', { token: org[role]!.token, body: { selfServiceUnits: true } })).body.code, 'not_staff', 'enterprise settings are out of reach');
  }
  // A platform role confers nothing inside a Unit Instance: a Vantage Administrator holds no Unit Instance role in G8.
  for (const role of ['admin', 'support', 'auditor'] as PlatformRole[]) {
    assert.equal((await get(staff[role]!.token, '/api/orgs/G8/overview')).status, 404, PLATFORM_ROLES[role].label);
    assert.equal((await get(staff[role]!.token, '/api/org/units/G8/dashboard')).status, 403, PLATFORM_ROLES[role].label);
  }
});

test('a Unit Manager cannot elevate themselves through any door', async () => {
  const um = org.admin!;
  const lum = org.owner!;
  // Unit Instance roles: their own are another Lead Unit Manager's to change.
  assert.equal((await post(um.token, '/api/orgs/G8/roles', { user_id: um.id, role: 'owner' })).body.code, 'org_permission');
  assert.equal((await post(lum.token, '/api/orgs/G8/roles', { user_id: lum.id, role: 'records' })).body.code, 'self_grant');
  assert.equal((await post(lum.token, '/api/orgs/G8/roles', { user_id: lum.id, role: 'owner', expires_at: null })).body.code, 'self_grant', 'nor extend their own');

  // Unit roles that read records, for a Unit Manager and a Lead Unit Manager alike.
  for (const [who, name] of [[um, 'unitmgr'], [lum, 'leadum']] as const) {
    const self = await post(who.token, `/api/org/team/${who.id}/roles`, { role_id: 'G8:snco', unit_id: 'G8' });
    assert.equal(self.status, 403, `${name}: ${JSON.stringify(self.body)}`);
    assert.equal(self.body.code, 'self_grant');
    assert.equal(app.ctx.db.prepare("SELECT 1 FROM member_roles WHERE user_id = ? AND role_id = 'G8:snco'").get(who.id), undefined, 'nothing was written');
  }
  // Leading a unit reads its records: naming yourself, or taking it by transfer, is refused.
  const sub = await post(um.token, '/api/org/units', { name: 'Budget Cell', code: 'G8BC', parent_id: 'G8' });
  assert.equal(sub.status, 201, JSON.stringify(sub.body));
  assert.equal(sub.body.owner_user_id, null, 'a unit made through Unit Instance authority is led from above');
  assert.equal((await post(um.token, '/api/orgs/G8/units/G8BC/leader', { user_id: um.id })).body.code, 'self_grant');
  assert.equal((await post(lum.token, '/api/orgs/G8/units/G8BC/leader', { user_id: lum.id })).body.code, 'self_grant');
  addMember(app.ctx, um.id, 'G8BC', { invitedBy: null });
  assert.equal((await post(um.token, '/api/org/units/G8BC/owner', { user_id: um.id })).body.code, 'self_grant');
  assert.equal((await post(um.token, '/api/orgs/G8/units/G8BC/leader', { user_id: marine.id })).status, 200, 'naming someone else is the job');
  // Their own join code for a role that reads records.
  assert.equal((await post(um.token, '/api/org/units', { name: 'Disbursing Cell', code: 'G8DC', parent_id: 'G8' })).status, 201);
  const code = await post(um.token, '/api/org/units/G8DC/join-codes', { role_id: 'G8DC:snco' });
  assert.equal(code.status, 201, JSON.stringify(code.body));
  assert.equal((await post(um.token, `/api/org/join-codes/${encodeURIComponent(code.body.code)}/join`)).body.code, 'self_grant');
  // Widening a role they hold.
  const marineRole = app.ctx.db.prepare("SELECT permissions FROM roles WHERE id = 'G8:marine'").get() as { permissions: number };
  const widen = await app.call('PUT', '/api/org/roles/G8:marine', { token: lum.token, body: { permissions: marineRole.permissions | PERMISSIONS.VIEW_RECORDS } });
  assert.equal(widen.status, 403, JSON.stringify(widen.body));
  assert.equal(widen.body.code, 'self_grant');
  // Nor a role that reads nothing but carries authority the chain of command has not given them, such as making units.
  app.ctx.db.prepare("INSERT INTO roles (id, unit_id, name, permissions, is_default, created_at) VALUES ('G8:planner', 'G8', 'Planner', ?, 0, ?)").run(PERMISSIONS.VIEW_UNIT | PERMISSIONS.MANAGE_UNITS, new Date().toISOString());
  const planner = await post(um.token, `/api/org/team/${um.id}/roles`, { role_id: 'G8:planner', unit_id: 'G8' });
  assert.equal(planner.status, 403, JSON.stringify(planner.body));
  assert.equal(planner.body.code, 'self_grant');
  assert.equal((await post(um.token, `/api/org/team/${marine.id}/roles`, { role_id: 'G8:planner', unit_id: 'G8' })).status, 200, 'granting it to someone else is the job');
  // Nor a new end date on a role they already hold.
  const held = app.ctx.db.prepare("SELECT role_id FROM member_roles WHERE user_id = ? AND unit_id = 'G8'").get(um.id) as { role_id: string };
  const extend = await post(um.token, `/api/org/team/${um.id}/roles`, { role_id: held.role_id, unit_id: 'G8', expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() });
  assert.equal(extend.status, 403, JSON.stringify(extend.body));
  assert.equal(extend.body.code, 'self_grant');
  // The Vantage-access policy is a Lead Unit Manager's, not a Unit Manager's.
  assert.equal((await app.call('PATCH', '/api/orgs/G8', { token: um.token, body: { settings: { vantageAccess: 'notify' } } })).status, 403);
});

test('a Vantage Administrator never names themselves a Lead Unit Manager, and founds nothing they then run', async () => {
  const va = staff.admin!;
  const self = await post(va.token, '/api/platform/orgs', { name: 'Example Command G-2', code: 'G2', owner_user_id: va.id });
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'self_grant');
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM organizations WHERE id = 'G2'").get(), undefined, 'nothing was made');
  assert.equal((await post(va.token, '/api/platform/orgs', { name: 'Example Command G-2', code: 'G2' })).status, 201);
  assert.equal((await post(va.token, '/api/platform/orgs/G2/owner', { user_id: va.id })).body.code, 'self_grant');
  assert.equal((await get(va.token, '/api/orgs/G2/overview')).status, 404, 'creating one gives its creator no role in it');

  // The person the command designated, from outside the Unit Instance, is seated in its top unit to hold the role.
  const designated = await app.register('g2lead');
  const named = await post(va.token, '/api/platform/orgs/G2/owner', { user_id: designated.id });
  assert.equal(named.status, 200, JSON.stringify(named.body));
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = 'G2'").get(designated.id));
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G2' AND user_id = ? AND role = 'owner'").get(designated.id));
  assert.equal((await get(await login('g2lead'), '/api/orgs/G2/overview')).status, 200);
  const another = await post(va.token, '/api/platform/orgs/G2/owner', { user_id: marine.id });
  assert.equal(another.status, 409, 'one that has a Lead Unit Manager names its own');

  // From a manifest too, dry run included, and nothing is made.
  for (const dryRun of [true, false]) {
    assert.throws(() => provisionUnitInstance(app.ctx, { id: va.id }, { name: 'Example Command G-3', code: 'G3', manager: 'vadmin' }, { dryRun }), /never names themselves/);
  }
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM organizations WHERE id = 'G3'").get(), undefined);

  // The app's top-level unit is no way around it once self-service is off.
  assert.equal((await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { selfServiceUnits: false } })).status, 200);
  try {
    const founded = await post(va.token, '/api/org/units', { name: 'Admin Command', code: 'ADMCMD' });
    assert.equal(founded.status, 403);
    assert.equal(founded.body.code, 'org_creation_closed');
  } finally {
    await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { selfServiceUnits: true } });
  }
});

test('a Unit Instance role lasts only while its holder belongs to the Unit Instance', async () => {
  const leaver = await orgRoleHolder('leaver', 'admin');
  assert.equal((await get(leaver.token, '/api/orgs/G8/overview')).status, 200);
  // A move within the Unit Instance keeps it.
  const moved = await post(op.token, `/api/org/units/G8/members/${leaver.id}/move`, { to: 'G8BC' });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal((await get(await login('leaver'), '/api/orgs/G8/overview')).status, 200, 'still a member, still a Unit Manager');
  // Taking a role holder out of their last unit ends the role, so it is a Lead Unit Manager's to do.
  const byUm = await app.call('DELETE', `/api/orgs/G8/members/${leaver.id}`, { token: org.admin!.token });
  assert.equal(byUm.status, 403);
  assert.equal(byUm.body.code, 'org_permission');
  const byLum = await app.call('DELETE', `/api/orgs/G8/members/${leaver.id}`, { token: org.owner!.token });
  assert.equal(byLum.status, 200, JSON.stringify(byLum.body));
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(leaver.id), undefined);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'org_role_ended' AND subject_id = ?").get(leaver.id), 'and the ending is audited');
  assert.equal((await get(await login('leaver'), '/api/orgs/G8/overview')).status, 404);

  // A role row whose holder no longer belongs (one left behind before ADR-0010) confers nothing, counts for nothing, and
  // hears nothing; it applies again only if they are seated again.
  const unseated = await orgRoleHolder('unseated', 'owner');
  const owners = orgCounts(app.ctx, 'G8').owners;
  removeMember(app.ctx, unseated.id, 'G8', op.id, 'left', { endInstanceRoles: false });
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ? AND role = 'owner'").get(unseated.id), 'the row stays');
  assert.equal((await get(await login('unseated'), '/api/orgs/G8/overview')).status, 404, 'but confers nothing');
  assert.equal(orgCounts(app.ctx, 'G8').owners, owners - 1, 'and is not counted as a Lead Unit Manager');
  const listed = await get(op.token, '/api/platform/orgs');
  const g8 = listed.body.organizations.find((o: { id: string }) => o.id === 'G8');
  assert.ok(!g8.owners.some((p: { id: string }) => p.id === unseated.id), 'nor shown as one to Vantage');
  const told = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(unseated.id) as { n: number }).n;
  const before = told();
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: marine.id, role: 'auditor' })).status, 201);
  assert.equal(told(), before, 'nor told what Lead Unit Managers are told');
  assert.equal((await app.call('DELETE', `/api/orgs/G8/roles/${marine.id}/auditor`, { token: op.token })).status, 200);
  addMember(app.ctx, unseated.id, 'G8', { invitedBy: null });
  assert.equal((await get(await login('unseated'), '/api/orgs/G8/overview')).status, 200, 'seated again, it applies again');
  assert.equal((await app.call('DELETE', `/api/orgs/G8/roles/${unseated.id}/owner`, { token: op.token })).status, 200);
});

const feed = (token: string, orgId: string, rows: string[]) => app.call('POST', `/api/orgs/${orgId}/personnel/sync?source=MCTFS&apply=1&confirm_separations=1`, {
  token, raw: Buffer.from(['DoD ID,Last,First,MI,Grade,PMOS,EAS,RUC,Status', ...rows].join('\n')), headers: { 'content-type': 'text/plain' },
});

test('the roster feed ends a separated holder’s Unit Instance roles, gives them back on restore, and holds back what it may not end', async () => {
  const lead = await orgRoleHolder('feedlead', 'owner');
  const manager = await orgRoleHolder('feedmgr', 'admin');
  app.ctx.db.prepare("UPDATE users SET edipi = '5550002001' WHERE id = ?").run(lead.id);
  app.ctx.db.prepare("UPDATE users SET edipi = '5550002002' WHERE id = ?").run(manager.id);
  const row = (edipi: string, last: string, status: string) => `${edipi},${last},Pat,,Sgt,3451,2028-01-31,G8,${status}`;
  const both = (managerStatus: string) => [row('5550002001', 'Lead', 'Active'), row('5550002002', 'Manager', managerStatus)];
  const roleOf = (userId: string) => app.ctx.db.prepare("SELECT role FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(userId) as { role: string } | undefined;
  assert.equal((await feed(op.token, 'G8', both('Active'))).status, 200);

  // A Unit Manager's extract cannot separate a role holder: ending a Unit Instance role is a Lead Unit Manager's.
  const byUm = await feed(org.admin!.token, 'G8', both('Separated'));
  assert.equal(byUm.status, 200, JSON.stringify(byUm.body));
  assert.ok(byUm.body.plan.conflicts.some((c: { edipi: string; reason: string }) => c.edipi === '5550002002' && /held back for a Lead Unit Manager/.test(c.reason)));
  assert.equal(roleOf(manager.id)?.role, 'admin');
  assert.equal((app.ctx.db.prepare("SELECT status FROM personnel_roster WHERE org_id = 'G8' AND edipi = '5550002002'").get() as { status: string }).status, 'active', 'still on the roster, so the next extract raises it again');

  // A Lead Unit Manager's does, and the role ends with the membership, on the record.
  assert.equal((await feed(op.token, 'G8', both('Separated'))).status, 200);
  assert.equal(roleOf(manager.id), undefined);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'org_role_ended' AND org_id = 'G8' AND subject_id = ?").get(manager.id));
  const kept = JSON.parse((app.ctx.db.prepare("SELECT removed_units FROM personnel_roster WHERE org_id = 'G8' AND edipi = '5550002002'").get() as { removed_units: string }).removed_units);
  assert.ok(Array.isArray(kept), 'still the list earlier versions restore from');
  assert.deepEqual(kept.flatMap((m: { orgRoles?: Array<{ role: string }> }) => (m.orgRoles ?? []).map((r) => r.role)), ['admin'], 'kept with the memberships');

  // Back on the extract, the role comes back with the membership.
  assert.equal((await feed(op.token, 'G8', both('Active'))).status, 200);
  assert.equal(roleOf(manager.id)?.role, 'admin');
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'org_role_restored' AND org_id = 'G8' AND subject_id = ?").get(manager.id));
  assert.equal((await get(await login('feedmgr'), '/api/orgs/G8/overview')).status, 200);

  // The last Lead Unit Manager is held back, even on their own extract.
  const g2lead = app.ctx.db.prepare("SELECT id FROM users WHERE username = 'g2lead'").get() as { id: string };
  app.ctx.db.prepare("UPDATE users SET edipi = '5550002003' WHERE id = ?").run(g2lead.id);
  const g2token = await login('g2lead');
  assert.equal((await feed(g2token, 'G2', [row('5550002003', 'Lead', 'Active')])).status, 200);
  const last = await feed(g2token, 'G2', [row('5550002003', 'Lead', 'Separated')]);
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.ok(last.body.plan.conflicts.some((c: { reason: string }) => /last Lead Unit Manager/.test(c.reason)));
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G2' AND user_id = ? AND role = 'owner'").get(g2lead.id));
  assert.equal((app.ctx.db.prepare('SELECT active FROM users WHERE id = ?').get(g2lead.id) as { active: number }).active, 1);
  void lead;
});

test('a unit role that ran out while its holder was off the roster stays ended on restore', async () => {
  const bell = await app.register('feedbell');
  await enroll(app, op.token, 'G8', bell.id);
  app.ctx.db.prepare("UPDATE users SET edipi = '5550002009' WHERE id = ?").run(bell.id);
  const later = new Date(Date.now() + 30 * 86_400_000).toISOString();
  for (const role_id of ['G8:nco', 'G8:snco']) assert.equal((await post(op.token, `/api/org/team/${bell.id}/roles`, { role_id, unit_id: 'G8', expires_at: later })).status, 200);
  const extract = (status: string) => feed(op.token, 'G8', [`5550002009,Bell,Pat,,Sgt,3451,2028-01-31,G8,${status}`]);
  assert.equal((await extract('Active')).status, 200);
  assert.equal((await extract('Separated')).status, 200);
  const held = () => app.ctx.db.prepare("SELECT role_id, expires_at FROM member_roles WHERE user_id = ? AND role_id <> 'G8:marine' ORDER BY role_id").all(bell.id);
  assert.deepEqual(held(), []);

  // The NCO role's date passes while they are away.
  const kept = app.ctx.db.prepare("SELECT removed_units FROM personnel_roster WHERE org_id = 'G8' AND edipi = '5550002009'").get() as { removed_units: string };
  const units = JSON.parse(kept.removed_units) as Array<{ roles: Array<{ role_id: string; expires_at: string | null }> }>;
  for (const r of units.flatMap((u) => u.roles)) if (r.role_id === 'G8:nco') r.expires_at = new Date(Date.now() - 86_400_000).toISOString();
  app.ctx.db.prepare("UPDATE personnel_roster SET removed_units = ? WHERE org_id = 'G8' AND edipi = '5550002009'").run(JSON.stringify(units));
  assert.equal((await extract('Active')).status, 200);
  assert.deepEqual(held(), [{ role_id: 'G8:snco', expires_at: later }], 'the one still running comes back with its date');
  assert.equal(sweepExpiries(app.ctx).unitRoles, 0);
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM notifications WHERE user_id = ? AND title LIKE '%role ended'").get(bell.id), undefined, 'and nobody is told that it ended today');
});

test('a Vantage Administrator adds and removes Unit Managers in a running Unit Instance, never themselves, and its Lead Unit Managers are told', async () => {
  const va = staff.admin!;
  const pick = await app.register('pickedmgr');
  await enroll(app, op.token, 'G8', pick.id);
  const toldLead = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(org.owner!.id) as { n: number }).n;
  const leadBefore = toldLead();

  const assigned = await post(va.token, '/api/platform/orgs/G8/managers', { user_id: pick.id, role: 'admin' });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
  assert.ok(assigned.body.roles.some((r: { user_id: string; role: string }) => r.user_id === pick.id && r.role === 'admin'));
  assert.ok(toldLead() > leadBefore, 'its Lead Unit Managers are told');
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'org_role_granted' AND org_id = 'G8' AND subject_id = ?").get(pick.id), 'in the Unit Instance’s trail');
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'platform_manager_assigned' AND org_id IS NULL AND subject_id = ?").get(pick.id), 'and the platform’s');
  assert.equal((await get(await login('pickedmgr'), '/api/orgs/G8/overview')).status, 200);

  // Never themselves, only members, only Lead Unit Manager or Unit Manager, and only with Unit Manager assignment.
  const self = await post(va.token, '/api/platform/orgs/G8/managers', { user_id: va.id, role: 'owner' });
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'self_grant');
  assert.equal((await post(va.token, '/api/platform/orgs/G8/managers', { user_id: g1lead.id, role: 'admin' })).status, 400, 'a member of the Unit Instance only');
  assert.equal((await post(va.token, '/api/platform/orgs/G8/managers', { user_id: marine.id, role: 'records' })).status, 400);
  assert.equal((await post(staff.support!.token, '/api/platform/orgs/G8/managers', { user_id: marine.id, role: 'admin' })).status, 403, 'Vantage Support does not assign');
  assert.equal((await post(org.owner!.token, '/api/platform/orgs/G8/managers', { user_id: marine.id, role: 'admin' })).body.code, 'not_staff');
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id IN (?, ?)").get(va.id, marine.id), undefined, 'nothing was written');

  const toldPick = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(pick.id) as { n: number }).n;
  const pickBefore = toldPick();
  const leadMid = toldLead();
  const removed = await app.call('DELETE', `/api/platform/orgs/G8/managers/${pick.id}/admin`, { token: va.token });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(pick.id), undefined);
  assert.deepEqual([toldPick() - pickBefore, toldLead() - leadMid], [1, 1], 'the person and its Lead Unit Managers are told, once each');
  const lastTold = (userId: string) => (app.ctx.db.prepare('SELECT message FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(userId) as { message: string }).message;
  assert.equal(lastTold(pick.id), 'A Vantage Administrator removed the role. Ask your Lead Unit Manager if you did not expect this.');
  assert.match(lastTold(org.owner!.id), /^Removed by Vantage \(.+\)\.$/);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'org_role_revoked' AND org_id = 'G8' AND subject_id = ?").get(pick.id));
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'platform_manager_removed' AND org_id IS NULL AND subject_id = ?").get(pick.id));

  // Never the last Lead Unit Manager.
  const g2lead = app.ctx.db.prepare("SELECT id FROM users WHERE username = 'g2lead'").get() as { id: string };
  const lastOne = await app.call('DELETE', `/api/platform/orgs/G2/managers/${g2lead.id}/owner`, { token: va.token });
  assert.equal(lastOne.status, 400);
  assert.equal(lastOne.body.code, 'last_owner');
});

test('a Unit Manager cannot re-key a Lead Unit Manager’s CAC sign-in, and Vantage support on a role holder’s account is told to the instance', async () => {
  const target = await orgRoleHolder('cacleader', 'owner');
  const byUm = await post(org.admin!.token, '/api/orgs/G8/personnel/link', { user_id: target.id, edipi: '5550003001' });
  assert.equal(byUm.status, 403, JSON.stringify(byUm.body));
  assert.equal(byUm.body.code, 'org_permission');
  assert.equal((app.ctx.db.prepare('SELECT edipi FROM users WHERE id = ?').get(target.id) as { edipi: string | null }).edipi, null);
  assert.equal((await post(org.admin!.token, '/api/orgs/G8/personnel/link', { user_id: marine.id, edipi: '5550003002' })).status, 200, 'a member with no Unit Instance role is the job');
  assert.equal((await post(org.owner!.token, '/api/orgs/G8/personnel/link', { user_id: target.id, edipi: '5550003001' })).status, 200, 'a Lead Unit Manager may');

  const toldLead = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(org.owner!.id) as { n: number }).n;
  const before = toldLead();
  // They hold authority, so a second member of Vantage staff approves the takeover first (ADR-0013).
  const alone = await post(staff.support!.token, `/api/platform/accounts/${target.id}/temporary-password`);
  assert.equal(alone.status, 403, JSON.stringify(alone.body));
  assert.equal(alone.body.code, 'approval_required');
  const asked = await post(staff.support!.token, `/api/platform/accounts/${target.id}/credential-approvals`, { action: 'temporary_password', reason: 'Ticket 4410: locked out after a phone swap' });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal((await post(staff.admin!.token, `/api/platform/credential-approvals/${asked.body.approval.id}/approve`)).status, 200);
  const reset = await post(staff.support!.token, `/api/platform/accounts/${target.id}/temporary-password`, { approvalId: asked.body.approval.id });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'vantage_account_support' AND org_id = 'G8' AND subject_id = ? AND detail LIKE '%approved by Vadmin Marine'").get(target.id), 'in the Unit Instance’s trail, naming who approved it');
  assert.ok(toldLead() > before, 'and its Lead Unit Managers are told');
  // The marine leads a unit by now (see above), so a member who holds nothing.
  const plain = await app.register('plainsupport');
  await enroll(app, op.token, 'G8', plain.id);
  const quiet = toldLead();
  assert.equal((await post(staff.support!.token, `/api/platform/accounts/${plain.id}/reset-mfa`)).status, 200);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'vantage_account_support' AND org_id = 'G8' AND subject_id = ?").get(plain.id));
  assert.equal(toldLead(), quiet, 'a member holding no authority is recorded, not announced');
});

test('your own invitation is no way into a role that reads records, and a founder who archives their Unit Instance gives up its role', async () => {
  const um = org.admin!;
  assert.equal((await post(um.token, '/api/org/units', { name: 'Invoicing Cell', code: 'G8IC', parent_id: 'G8' })).status, 201);
  const invite = await post(um.token, '/api/org/units/G8IC/invites', { role_id: 'G8IC:snco' });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  const token = new URL(invite.body.url).searchParams.get('token');
  const claim = await post(um.token, '/api/auth/invite/claim', { token });
  assert.equal(claim.status, 403, JSON.stringify(claim.body));
  assert.equal(claim.body.code, 'self_grant');
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = 'G8IC'").get(um.id), undefined);

  // Self-service (legacy-public only): a founder leads their own Unit Instance, and archiving its top unit ends the role.
  const founder = await app.register('founder');
  const founded = await post(founder.token, '/api/org/units', { name: 'Founders Cell', code: 'FNDR' });
  assert.equal(founded.status, 201, JSON.stringify(founded.body));
  const orgId = (app.ctx.db.prepare("SELECT org_id FROM units WHERE id = 'FNDR'").get() as { org_id: string }).org_id;
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = ? AND user_id = ? AND role = 'owner'").get(orgId, founder.id));
  const archived = await app.call('DELETE', '/api/org/units/FNDR', { token: await login('founder') });
  assert.equal(archived.status, 200, JSON.stringify(archived.body));
  assert.equal(app.ctx.db.prepare('SELECT 1 FROM org_roles WHERE org_id = ? AND user_id = ?').get(orgId, founder.id), undefined);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'org_role_ended' AND org_id = ? AND subject_id = ?").get(orgId, founder.id));
});

test('a Vantage Administrator naming a Lead Unit Manager for a led top unit seats them as a member, recorded as an assignment', async () => {
  const leader = await app.register('g4leader');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-4', code: 'G4', owner_user_id: leader.id })).status, 201);
  // Its Lead Unit Manager is gone (a role left from before ADR-0010 being cleared, say), but its top unit is still led.
  app.ctx.db.prepare("DELETE FROM org_roles WHERE org_id = 'G4'").run();
  const outsider = await app.register('g4named');
  const named = await post(staff.admin!.token, '/api/platform/orgs/G4/owner', { user_id: outsider.id });
  assert.equal(named.status, 200, JSON.stringify(named.body));
  assert.equal((app.ctx.db.prepare("SELECT owner_user_id FROM units WHERE id = 'G4'").get() as { owner_user_id: string }).owner_user_id, leader.id, 'the unit keeps its leader');
  const period = app.ctx.db.prepare("SELECT start_reason FROM unit_membership_periods WHERE user_id = ? AND unit_id = 'G4' AND ended_at IS NULL").get(outsider.id) as { start_reason: string } | undefined;
  assert.equal(period?.start_reason, 'manager_assigned');
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'platform_owner_named' AND org_id IS NULL AND subject_id = ?").get(outsider.id), 'in the platform’s trail too');
  assert.equal((await get(await login('g4named'), '/api/orgs/G4/overview')).status, 200);
});

test('the last Lead Unit Manager is never removed out from under the Unit Instance', async () => {
  // G1 has one Lead Unit Manager, who leads its top unit. A second member is made Lead Unit Manager, and the first steps down.
  const second = await app.register('gonesecond');
  addMember(app.ctx, second.id, 'G1', { invitedBy: g1lead.id });
  assert.equal((await post(g1lead.token, '/api/orgs/G1/roles', { user_id: second.id, role: 'owner' })).status, 201);
  assert.equal((await app.call('DELETE', `/api/orgs/G1/roles/${g1lead.id}/owner`, { token: g1lead.token })).status, 200, 'giving one up reduces authority, so it needs nobody else');
  const secondToken = await login('gonesecond');
  g1lead.token = await login('gonelead');
  // The only Lead Unit Manager left cannot give up the role, nor leave the Unit Instance and take it with them.
  const drop = await app.call('DELETE', `/api/orgs/G1/roles/${second.id}/owner`, { token: secondToken });
  assert.equal(drop.body.code, 'last_owner');
  const leave = await app.call('DELETE', `/api/org/units/G1/members/${second.id}`, { token: secondToken });
  assert.equal(leave.status, 400, JSON.stringify(leave.body));
  assert.equal(leave.body.code, 'last_owner');
  // The unit's leader, who holds no Unit Instance role now, cannot take a Lead Unit Manager out of it either.
  const remove = await app.call('DELETE', `/api/org/units/G1/members/${second.id}`, { token: g1lead.token });
  assert.equal(remove.status, 403, JSON.stringify(remove.body));
  assert.equal(remove.body.code, 'org_permission');
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G1' AND user_id = ? AND role = 'owner'").get(second.id));
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE unit_id = 'G1' AND user_id = ?").get(second.id));

  // Nor archive the one sub-unit they lead and belong to, which would take them out of it the same way.
  assert.equal((await post(g1lead.token, '/api/org/units', { name: 'G-1 Shop', code: 'G1S', parent_id: 'G1' })).status, 201);
  removeMember(app.ctx, g1lead.id, 'G1S', g1lead.id, 'left', { endInstanceRoles: false });
  addMember(app.ctx, second.id, 'G1S', { invitedBy: g1lead.id });
  removeMember(app.ctx, second.id, 'G1', g1lead.id, 'transfer', { endInstanceRoles: false });
  app.ctx.db.prepare("UPDATE units SET owner_user_id = ? WHERE id = 'G1S'").run(second.id);
  const archive = await app.call('DELETE', '/api/org/units/G1S', { token: await login('gonesecond') });
  assert.equal(archive.status, 400, JSON.stringify(archive.body));
  assert.equal(archive.body.code, 'last_owner');
  assert.equal((app.ctx.db.prepare("SELECT active FROM units WHERE id = 'G1S'").get() as { active: number }).active, 1);
});

test('a leader the roster separated by mistake leads again on restore, unless a leader was named meanwhile', async () => {
  const leader = await app.register('feedleader');
  await enroll(app, op.token, 'G8', leader.id);
  app.ctx.db.prepare("UPDATE users SET edipi = '5550002004' WHERE id = ?").run(leader.id);
  assert.equal((await post(op.token, '/api/org/units', { name: 'Feed Cell', code: 'FDLC', parent_id: 'G8' })).status, 201);
  assert.equal((await post(op.token, '/api/orgs/G8/units/FDLC/leader', { user_id: leader.id })).status, 200);
  op.token = await login('bolger'); // handing on the unit they made signed them out
  const row = (edipi: string, last: string, status: string) => `${edipi},${last},Pat,,Sgt,3451,2028-01-31,G8,${status}`;
  const extract = (status: string) => [row('5550002001', 'Lead', 'Active'), row('5550002002', 'Manager', 'Active'), row('5550002004', 'Leader', status)];
  const ownerOf = () => (app.ctx.db.prepare("SELECT owner_user_id FROM units WHERE id = 'FDLC'").get() as { owner_user_id: string | null }).owner_user_id;
  const holdsLeaderRole = (id: string) => Boolean(app.ctx.db.prepare("SELECT 1 FROM member_roles WHERE user_id = ? AND role_id = 'FDLC:unit-leader'").get(id));
  assert.equal((await feed(op.token, 'G8', extract('Active'))).status, 200);

  // Separated: the leadership ends with the membership, and the roster row remembers they led the unit.
  assert.equal((await feed(op.token, 'G8', extract('Separated'))).status, 200);
  assert.equal(ownerOf(), null);
  const kept = JSON.parse((app.ctx.db.prepare("SELECT removed_units FROM personnel_roster WHERE org_id = 'G8' AND edipi = '5550002004'").get() as { removed_units: string }).removed_units);
  assert.equal(kept.find((m: { unit_id: string }) => m.unit_id === 'FDLC')?.led, true);
  assert.equal(kept.find((m: { unit_id: string }) => m.unit_id === 'G8')?.led, undefined);

  // Back on the extract with the unit still unled: they lead it again, role and all, on the record.
  assert.equal((await feed(op.token, 'G8', extract('Active'))).status, 200);
  assert.equal(ownerOf(), leader.id);
  assert.equal(isUnitOwner(app.ctx, leader.id, 'FDLC'), true);
  assert.equal(holdsLeaderRole(leader.id), true);
  const set = app.ctx.db.prepare("SELECT actor_id, detail, category FROM audit_log WHERE action = 'unit_leader_set' AND subject_id = ? ORDER BY seq DESC LIMIT 1").get(leader.id) as { actor_id: string; detail: string; category: string };
  assert.equal(set.actor_id, op.id);
  assert.match(set.detail, /^unled -> \S+; MCTFS: back on the roster$/);
  assert.equal(set.category, 'unit');

  // Separated again, and a Unit Manager names another leader meanwhile: the restore gives back membership, not leadership.
  assert.equal((await feed(op.token, 'G8', extract('Separated'))).status, 200);
  const next = await app.register('feednext');
  await enroll(app, op.token, 'G8', next.id);
  assert.equal((await post(op.token, '/api/orgs/G8/units/FDLC/leader', { user_id: next.id })).status, 200);
  assert.equal((await feed(op.token, 'G8', extract('Active'))).status, 200);
  assert.equal(ownerOf(), next.id);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = 'FDLC'").get(leader.id), 'a member again');
  assert.equal(holdsLeaderRole(leader.id), false, 'the Unit Leader role goes only with leading the unit');
  assert.equal((scopeFor(app.ctx, { id: leader.id }).permissions.FDLC ?? 0) & PERMISSIONS.ADMINISTRATOR, 0);
});

test('a Unit Instance role’s last day is named as its granter chose it, in the trail and to the Lead Unit Managers', async () => {
  // The page sends the end of the day chosen: in the Eastern zone, the instance's, already the next day in UTC.
  const lastDay = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const expires_at = `${new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10)}T03:59:00.000Z`;
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: marine.id, role: 'auditor', expires_at })).status, 201);
  const { detail } = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'org_role_granted' AND subject_id = ? ORDER BY seq DESC LIMIT 1").get(marine.id) as { detail: string };
  assert.equal(detail, `auditor until ${lastDay}`);
  const { message } = app.ctx.db.prepare("SELECT message FROM notifications WHERE user_id = ? AND title LIKE 'Plainmarine % was made %' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(org.owner!.id) as { message: string };
  assert.equal(message, `By Evan Bolger, until ${lastDay}.`);
  assert.equal((await app.call('DELETE', `/api/orgs/G8/roles/${marine.id}/auditor`, { token: op.token })).status, 200);
});

test('giving up one’s own role needs nobody else, and is never silent; ending someone else’s tells them', async () => {
  // register: role-self-revoke-asymmetry. Granting oneself a role is refused (self_grant); ending one's own is not,
  // on purpose: it reduces authority (ADR-0010). What the missing second person would have seen is told instead: the
  // other Leads hear of it, and a role someone else ended is told to its holder. Before, ending a role told nobody.
  const notices = (userId: string, like: string) => (app.ctx.db.prepare('SELECT title, message FROM notifications WHERE user_id = ? AND title LIKE ? ORDER BY created_at, rowid').all(userId, like) as Array<{ title: string; message: string | null }>);
  const trail = (action: string, subject: string) => app.ctx.db.prepare('SELECT actor_id, subject_id, detail FROM audit_log WHERE action = ? AND subject_id = ? ORDER BY seq DESC LIMIT 1').get(action, subject) as { actor_id: string; subject_id: string; detail: string };

  // A Unit Instance: a second Lead Unit Manager gives the role up themselves.
  const second = await orgRoleHolder('stepdown', 'owner');
  assert.equal((await post(second.token, '/api/orgs/G8/roles', { user_id: second.id, role: 'admin' })).body.code, 'self_grant', 'giving oneself a role is still another Lead’s to do');
  const gaveUp = await app.call('DELETE', `/api/orgs/G8/roles/${second.id}/owner`, { token: second.token });
  assert.equal(gaveUp.status, 200, JSON.stringify(gaveUp.body));
  assert.deepEqual(trail('org_role_revoked', second.id), { actor_id: second.id, subject_id: second.id, detail: 'owner' }, 'the trail names them as their own subject');
  for (const lead of [op, org.owner!]) assert.deepEqual(notices(lead.id, '% is no longer Lead Unit Manager').at(-1), { title: 'Stepdown Marine is no longer Lead Unit Manager', message: 'They gave the role up themselves.' }, 'each other Lead Unit Manager is told');
  assert.deepEqual(notices(second.id, 'You are no longer %'), [], 'and nobody tells them what they did themselves');
  assert.equal((await get(await login('stepdown'), '/api/orgs/G8/overview')).status, 404, 'the authority is gone with it');

  // Someone else's role: its holder is told, and so are the other Leads, but not the one who ended it.
  const ended = await app.call('DELETE', `/api/orgs/G8/roles/${org.records!.id}/records`, { token: op.token });
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
  assert.equal(notices(org.records!.id, 'You are no longer %').length, 1);
  assert.match(notices(org.records!.id, 'You are no longer %')[0].message ?? '', /^Ended by /);
  assert.equal(notices(org.owner!.id, '% is no longer Records Officer').length, 1);
  assert.equal(notices(op.id, '% is no longer Records Officer').length, 0);

  // Vantage staff, the same way: a second Lead Vantage Administrator gives the role up; the last one cannot.
  const lead = await staffMember('vlead', 'owner');
  assert.equal((await post(lead.token, '/api/platform/staff', { user_id: lead.id, role: 'support' })).body.code, 'self_grant');
  const stepped = await app.call('DELETE', `/api/platform/staff/${lead.id}/owner`, { token: lead.token });
  assert.equal(stepped.status, 200, JSON.stringify(stepped.body));
  assert.deepEqual(trail('staff_role_revoked', lead.id), { actor_id: lead.id, subject_id: lead.id, detail: 'owner' });
  assert.deepEqual(notices(op.id, '% is no longer Lead Vantage Administrator').at(-1), { title: 'Vlead Marine is no longer Lead Vantage Administrator', message: 'They gave the role up themselves.' });
  assert.equal((await app.call('DELETE', `/api/platform/staff/${op.id}/owner`, { token: op.token })).body.code, 'last_owner', 'the last Lead Vantage Administrator stays');
  const supportEnded = await app.call('DELETE', `/api/platform/staff/${staff.support!.id}/support`, { token: op.token });
  assert.equal(supportEnded.status, 200);
  assert.equal(notices(staff.support!.id, 'You are no longer %').length, 1, 'a staff role someone else ended is told to its holder');
});

test('a Unit Manager takes back a unit role they may give, from another Unit Manager or the unit’s leader', async () => {
  const mgr = await login('unitmgr');
  const take = (token: string, userId: string, roleId: string) => app.call('DELETE', `/api/org/team/${userId}/roles/${roleId}`, { token });
  for (const [who, userId] of [['another Unit Manager', org.owner!.id], ['the unit’s leader', op.id]] as const) {
    assert.equal((await post(mgr, `/api/org/team/${userId}/roles`, { role_id: 'G8:nco', unit_id: 'G8' })).status, 200, who);
    const taken = await take(mgr, userId, 'G8:nco');
    assert.equal(taken.status, 200, `${who}: ${JSON.stringify(taken.body)}`);
    assert.ok(taken.body.sessionsRevoked >= 1, `${who} is signed out, as anyone whose role is taken away is`);
    const entry = app.ctx.db.prepare("SELECT actor_id, subject_id FROM audit_log WHERE action = 'revoke_role' ORDER BY seq DESC LIMIT 1").get();
    assert.deepEqual(entry, { actor_id: org.admin!.id, subject_id: userId });
  }
  op.token = await login('bolger');
  assert.equal((await take(mgr, op.id, 'G8:unit-leader')).status, 400, 'leading the unit is still ended by naming another leader');
  assert.equal((await take(mgr, marine.id, 'G8:marine')).status, 400, 'and the default role goes with membership');

  // Authority from the chain of command alone still reaches only those beneath it.
  const [sn, peer] = [await app.register('snone'), await app.register('sntwo')];
  for (const p of [sn, peer]) await enroll(app, op.token, 'G8', p.id, 'sncoic');
  assert.equal((await post(op.token, `/api/org/team/${peer.id}/roles`, { role_id: 'G8:nco', unit_id: 'G8' })).status, 200);
  const refused = await take(await login('snone'), peer.id, 'G8:nco');
  assert.deepEqual([refused.status, refused.body.code], [403, 'hierarchy']);
  // Someone who is a Lead Unit Manager now, of the other Unit Instance: the leader before them gave that role up above.
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles r JOIN users u ON u.id = r.user_id WHERE u.username = 'gonesecond' AND r.org_id = 'G1' AND r.role = 'owner'").get());
  const elsewhere = await take(await login('gonesecond'), peer.id, 'G8:nco');
  assert.deepEqual([elsewhere.status, elsewhere.body.error], [403, 'You cannot manage roles there.'], 'nor does a Lead Unit Manager reach another Unit Instance');
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM member_roles WHERE user_id = ? AND role_id = 'G8:nco'").get(peer.id), 'and the role is still held');
});

test('whether a Marine is in a unit is told only to someone who may manage it: removal and role grants refuse on authority first', async () => {
  // register: member-removal-membership-oracle. Removing a member checked that the Marine was in the unit before it
  // checked that the caller could remove anyone there: 404 for a stranger, 403 for a member. So anyone signed in, in
  // another Unit Instance too, could ask of any account and any unit whether it serves there. Granting a role answered
  // the same way (400 for a stranger, 403 for a member).
  const member = marine.id;                       // serves in G8
  const stranger = g1lead.id;                     // does not
  const nobody = '00000000-0000-4000-8000-000000000000';
  const remove = (token: string, userId: string) => app.call('DELETE', `/api/org/units/G8/members/${userId}`, { token });
  const grant = (token: string, userId: string) => post(token, `/api/org/team/${userId}/roles`, { role_id: 'G8:nco', unit_id: 'G8' });
  const answer = (res: { status: number; body: any }) => [res.status, res.body?.code ?? null, res.body?.error];

  // Signed in afresh: earlier tests changed what both hold, which ends their sessions.
  for (const [name, token] of [['someone who leads a unit of another Unit Instance', await login('gonelead')], ['a Marine of the unit who manages nobody', await login('plainmarine')]] as const) {
    const removed = [await remove(token, member), await remove(token, stranger), await remove(token, nobody)].map(answer);
    assert.equal(removed[0][0], 403, `${name}: refused`);
    assert.deepEqual(removed[1], removed[0], `${name}: the same answer for someone who is not in the unit`);
    assert.deepEqual(removed[2], removed[0], `${name}: and for an account that does not exist`);
    const granted = [await grant(token, member), await grant(token, stranger), await grant(token, nobody)].map(answer);
    assert.equal(granted[0][0], 403, `${name}: a role grant is refused`);
    assert.deepEqual(granted[1], granted[0], `${name}: with the same answer for a stranger`);
    assert.deepEqual(granted[2], granted[0], `${name}: and for nobody`);
  }
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = 'G8'").get(member), 'and nothing was removed');

  // Whoever manages the unit's members is still told plainly, as before.
  const told = await remove(op.token, stranger);
  assert.deepEqual([told.status, told.body.error], [404, 'That Marine is not a member of this unit.']);
  const role = await grant(op.token, stranger);
  assert.deepEqual([role.status, role.body.error], [400, 'That Marine is not a member of this unit.']);
  assert.equal((await grant(op.token, member)).status, 200);
});

