import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { limitOf } from '../../server/services/limits.ts';
import { SETTINGS, mayRestore, settingSpec } from '../../shared/settingsRegistry.ts';
import { RUNTIME_HISTORY_KEYS } from '../../shared/settings.ts';
import { LIMITS } from '../../shared/limits.ts';

/**
 * A setting put back from its history (ADR-0074): a change of its own, through the same checks as a typed value, kept in
 * the history and the trail, by whoever may change that setting, inside one Unit Instance's history or the service's.
 * Announcements and scheduled windows are never put back, and a security control is asked for with a second approval.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person & { unitId: string };
let admin: Person;
let support: Person;
let manager: Person;
let records: Person;
let g1lead: Person;
const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const patch = (token: string, path: string, body: unknown = {}) => app.call('PATCH', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const restoreOrg = (token: string, orgId: string, change_id: number) => post(token, `/api/orgs/${orgId}/settings/restore`, { change_id });
const restorePlatform = (token: string, change_id: number) => post(token, '/api/platform/settings/restore', { change_id });
const orgHistory = async (setting: string) => (await get(op.token, `/api/orgs/G8/settings/history?setting=${setting}`)).body.changes as Array<{ id: number; before: unknown; after: unknown; actor: string | null }>;
const platformHistory = async (setting: string) => (await get(admin.token, `/api/platform/settings/history?setting=${setting}`)).body.changes as Array<{ id: number; before: unknown; after: unknown }>;
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as { actor_id: string; detail: string; org_id: string | null } | undefined;

async function staffMember(username: string, role: 'admin' | 'support') {
  const person = await app.register(username);
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(person.id);
  const granted = await post(op.token, '/api/platform/staff', { user_id: person.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 0 WHERE id = ?').run(person.id);
  return { id: person.id, token: await login(username) };
}
async function orgRoleHolder(username: string, role: 'admin' | 'records') {
  const person = await app.register(username);
  await enroll(app, op.token, 'G8', person.id);
  const granted = await post(op.token, '/api/orgs/G8/roles', { user_id: person.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  return { id: person.id, token: await login(username) };
}

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100', VANTAGE_ATTACHMENTS_PER_RECORD: '10' });
  op = await app.setupOperator();
  admin = await staffMember('rsadmin', 'admin');
  support = await staffMember('rssupport', 'support');
  manager = await orgRoleHolder('rsmanager', 'admin');
  records = await orgRoleHolder('rsrecords', 'records');
  g1lead = await app.register('rsgonelead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('rsgonelead');
});
after(async () => { await app.close(); });

test('the registry names every setting the history keeps, and what may come back', () => {
  for (const key of RUNTIME_HISTORY_KEYS) assert.ok(settingSpec('platform', key), `${key} is in the registry`);
  for (const l of LIMITS) assert.equal(settingSpec('platform', `limits.${l.key}`)?.restore, l.security ? 'approval' : 'direct', `${l.key}: a security control comes back only with a second approval`);
  for (const key of ['name', 'shortName', 'vantageAccess', 'claimExpiryHours', 'resolveBySecondPerson', 'reportPeriod']) assert.equal(settingSpec('org', key)?.restore, 'direct', key);
  for (const [scope, key] of [['platform', 'announcement'], ['platform', 'scheduledMaintenance'], ['org', 'announcement']] as const) assert.equal(settingSpec(scope, key)?.restore, 'item');
  assert.ok(SETTINGS.every((s) => s.purpose.length > 10 && s.label && !s.label.includes('.')), 'each says what it is for, under a label a person reads');
  assert.equal(mayRestore('org', 'vantageAccess', (p) => p === 'org.settings'), false, 'a Unit Manager does not put Vantage access back');
  assert.equal(mayRestore('org', 'vantageAccess', (p) => p === 'org.owners'), true);
  assert.equal(mayRestore('org', 'announcement', () => true), false);
});

test('a Unit Manager puts the name back as a change of its own, kept in the history and the trail', async () => {
  const original = (await get(op.token, '/api/orgs/G8/overview')).body.organization.name as string;
  assert.equal((await patch(manager.token, '/api/orgs/G8', { name: 'G-8 Restore A' })).status, 200);
  assert.equal((await patch(manager.token, '/api/orgs/G8', { name: 'G-8 Restore B' })).status, 200);
  const [toB, toA] = await orgHistory('name');
  assert.equal(toB.after, 'G-8 Restore B');

  const done = await restoreOrg(manager.token, 'G8', toB.id);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body, { setting: 'name', label: 'Name', value: 'G-8 Restore A' });
  assert.equal((await get(op.token, '/api/orgs/G8/overview')).body.organization.name, 'G-8 Restore A');
  const root = app.ctx.db.prepare('SELECT u.name FROM units u JOIN organizations o ON o.root_unit_id = u.id WHERE o.id = ?').get('G8') as { name: string };
  assert.equal(root.name, 'G-8 Restore A', 'whatever follows a typed change follows this one: the top unit is renamed with it');
  const [newest] = await orgHistory('name');
  assert.deepEqual([newest.before, newest.after], ['G-8 Restore B', 'G-8 Restore A'], 'the history keeps it as a change like any other');
  const trail = lastAudit('instance_setting_restored')!;
  assert.equal(trail.actor_id, manager.id);
  assert.equal(trail.org_id, 'G8');
  assert.match(trail.detail, new RegExp(`^Name: put back the value it held before the change of \\d{4}-\\d{2}-\\d{2} \\(change ${toB.id}\\)$`));

  const again = await restoreOrg(manager.token, 'G8', toB.id);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'already_current', 'putting back what is already there changes nothing');
  assert.equal((await restoreOrg(manager.token, 'G8', toA.id)).status, 200);
  assert.equal((await get(op.token, '/api/orgs/G8/overview')).body.organization.name, original);
});

test('who may put a setting back is the setting’s own rule', async () => {
  assert.equal((await patch(op.token, '/api/orgs/G8', { settings: { vantageAccess: 'notify' } })).status, 200);
  const [access] = await orgHistory('vantageAccess');
  const byManager = await restoreOrg(manager.token, 'G8', access.id);
  assert.equal(byManager.status, 403, 'Vantage access is a Lead Unit Manager’s');
  assert.equal(byManager.body.code, 'org_permission');
  assert.equal((await restoreOrg(records.token, 'G8', access.id)).status, 403, 'a Records Officer changes no setting');
  assert.equal((await restoreOrg(op.token, 'G8', access.id)).status, 200);
  assert.equal((await get(op.token, '/api/orgs/G8/overview')).body.organization.settings.vantageAccess, 'approval');

  const hours = (await get(manager.token, '/api/orgs/G8/configuration')).body.settings.work.claimExpiryHours as number;
  assert.equal((await patch(manager.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: hours + 4 } })).status, 200);
  const [claim] = await orgHistory('claimExpiryHours');
  assert.equal((await restoreOrg(manager.token, 'G8', claim.id)).status, 200, 'those who configure work put its settings back');
  assert.equal((await get(manager.token, '/api/orgs/G8/configuration')).body.settings.work.claimExpiryHours, hours);
});

test('a history holds only its own changes, and an announcement is never put back', async () => {
  const [name] = await orgHistory('name');
  assert.equal((await restoreOrg(g1lead.token, 'G1', name.id)).status, 404, 'G-8’s change is not in G-1’s history');
  assert.equal((await restoreOrg(g1lead.token, 'G8', name.id)).status, 404, 'nor is G-8 there to be found by a stranger');
  assert.equal((await restoreOrg(manager.token, 'G8', 999_999)).status, 404);

  assert.equal((await post(manager.token, '/api/orgs/G8/announcements', { message: 'G-8 all hands at 0900 Monday' })).status, 201);
  const [posted] = await orgHistory('announcement');
  const item = await restoreOrg(manager.token, 'G8', posted.id);
  assert.equal(item.status, 409);
  assert.equal(item.body.code, 'not_restorable');

  assert.equal((await put(admin.token, '/api/platform/runtime', { organizationName: 'Restore Org Name' })).status, 200);
  const [service] = await platformHistory('organizationName');
  assert.equal((await restoreOrg(manager.token, 'G8', service.id)).status, 404, 'the service’s change is not in a Unit Instance’s history');
  assert.equal((await restorePlatform(admin.token, name.id)).status, 404, 'nor a Unit Instance’s in the service’s');
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/restore', { change_id: 'one' })).status, 400);
});

test('a Vantage Administrator puts a service setting back through the same checks as a typed one', async () => {
  const before = app.ctx.runtime.displayName;
  assert.equal((await put(admin.token, '/api/platform/runtime', { displayName: 'Vantage Restore' })).status, 200);
  const [shown] = await platformHistory('displayName');
  assert.equal(shown.before, before);
  assert.equal((await restorePlatform(support.token, shown.id)).status, 403, 'Vantage Support changes no setting');
  const done = await restorePlatform(admin.token, shown.id);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(app.ctx.runtime.displayName, before);
  assert.equal(lastAudit('setting_restored')!.actor_id, admin.id);
  const [newest] = await platformHistory('displayName');
  assert.deepEqual([newest.before, newest.after], ['Vantage Restore', before]);

  // A limit a Vantage Administrator lowered goes back to the deployment's value, as Follow the deployment does.
  const ceiling = limitOf(app.ctx, 'attachmentsPerRecord');
  assert.equal((await put(admin.token, '/api/platform/limits/attachmentsPerRecord', { value: 3 })).status, 200);
  assert.equal(limitOf(app.ctx, 'attachmentsPerRecord'), 3);
  const [lowered] = await platformHistory('limits.attachmentsPerRecord');
  assert.equal((await restorePlatform(admin.token, lowered.id)).status, 200);
  assert.equal(limitOf(app.ctx, 'attachmentsPerRecord'), ceiling);
  assert.equal(app.ctx.runtime.limits?.attachmentsPerRecord, undefined);

  // A security control is asked for with a second approval, never put back alone.
  app.ctx.db.prepare("INSERT INTO setting_changes (scope, org_id, setting, item_id, before_value, after_value, actor_id, at) VALUES ('platform', NULL, 'limits.idleMinutes', NULL, '20', '10', ?, ?)")
    .run(admin.id, new Date().toISOString());
  const [idle] = await platformHistory('limits.idleMinutes');
  const refused = await restorePlatform(admin.token, idle.id);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'approval_required');

  assert.equal((await post(admin.token, '/api/platform/announcements', { message: 'Service note for the restore test' })).status, 201);
  const [notice] = await platformHistory('announcement');
  assert.equal((await restorePlatform(admin.token, notice.id)).body.code, 'not_restorable');
});
