import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { LIMITS, type LimitKey } from '../../shared/limits.ts';
import { ceilingOf } from '../../server/services/limits.ts';
import { REPORT_PERIODS } from '../../shared/unitConfig.ts';
import type { SettingDraft } from '../../shared/settings.ts';

/**
 * Drafts (ADR-0075): a change to a setting kept out of force until someone whose role covers it publishes every draft
 * together, each through the same checks as a typed value, into its history and the trail. A draft is checked when it is
 * made, a stale one is refused at publish, a publish is all or nothing, and drafts stay in their Unit Instance.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person;
let admin: Person;
let support: Person;
let manager: Person;
let records: Person;
let g1lead: Person;
const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const patch = (token: string, path: string, body: unknown = {}) => app.call('PATCH', path, { token, body });
const del = (token: string, path: string) => app.call('DELETE', path, { token });
const login = async (username: string) => (await app.login(username)).body.token as string;
const draftOrg = (token: string, orgId: string, setting: string, value: unknown) => put(token, `/api/orgs/${orgId}/settings/drafts/${setting}`, { value });
const orgDrafts = async (token: string, orgId = 'G8') => (await get(token, `/api/orgs/${orgId}/settings/drafts`)).body.drafts as SettingDraft[];
const publishOrg = (token: string, orgId = 'G8') => post(token, `/api/orgs/${orgId}/settings/drafts/publish`);
const draftPlatform = (token: string, setting: string, value: unknown) => put(token, `/api/platform/settings/drafts/${setting}`, { value });
const platformDrafts = async (token: string) => (await get(token, '/api/platform/settings/drafts')).body.drafts as SettingDraft[];
const settingsOf = async () => (await get(op.token, '/api/orgs/G8/configuration')).body.settings as { work: { claimExpiryHours: number; resolveBySecondPerson: boolean }; reports: { defaultPeriod: string } };
const nameOf = async () => (await get(op.token, '/api/orgs/G8/overview')).body.organization.name as string;
const orgHistory = async (setting: string) => (await get(op.token, `/api/orgs/G8/settings/history?setting=${setting}`)).body.changes as Array<{ after: unknown; actor: string | null }>;
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id, category FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as
  { actor_id: string; detail: string; org_id: string | null; category: string } | undefined;
const draftCount = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM setting_drafts').get() as { n: number }).n;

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
  admin = await staffMember('sdadmin', 'admin');
  support = await staffMember('sdsupport', 'support');
  manager = await orgRoleHolder('sdmanager', 'admin');
  records = await orgRoleHolder('sdrecords', 'records');
  g1lead = await app.register('sdgonelead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('sdgonelead');
});
after(async () => { await app.close(); });

test('two drafted changes are in force only once published, then both are, each in its history and the trail', async () => {
  const name = await nameOf();
  const { work } = await settingsOf();
  const hours = work.claimExpiryHours === 96 ? 120 : 96;
  const drafted = await draftOrg(manager.token, 'G8', 'claimExpiryHours', hours);
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.equal(drafted.body.label, 'How long a claim holds');
  assert.deepEqual([drafted.body.value, drafted.body.base, drafted.body.current, drafted.body.stale], [hours, work.claimExpiryHours, work.claimExpiryHours, false]);
  assert.equal((await draftOrg(manager.token, 'G8', 'name', `  ${name} (drafted)  `)).status, 200);

  const drafts = await orgDrafts(manager.token);
  assert.deepEqual(drafts.map((d) => d.setting), ['claimExpiryHours', 'name'], 'oldest first');
  assert.equal(drafts[1].value, `${name} (drafted)`, 'kept as a typed value is: trimmed');
  assert.ok(drafts.every((d) => d.mayChange && d.draftedBy && !d.stale));
  assert.equal(await nameOf(), name, 'a draft is not in force');
  assert.equal((await settingsOf()).work.claimExpiryHours, work.claimExpiryHours);
  assert.equal(lastAudit('instance_setting_drafted')!.org_id, 'G8');

  const published = await publishOrg(manager.token);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.deepEqual(published.body.published.map((p: { setting: string; value: unknown }) => [p.setting, p.value]), [['claimExpiryHours', hours], ['name', `${name} (drafted)`]]);
  assert.equal(await nameOf(), `${name} (drafted)`);
  assert.equal((await settingsOf()).work.claimExpiryHours, hours);
  assert.deepEqual(await orgDrafts(manager.token), [], 'published drafts are gone');
  const [claim] = await orgHistory('claimExpiryHours');
  assert.equal(claim.after, hours, 'the change is in the setting’s history like a typed one');
  assert.ok(claim.actor?.length, 'with who published it');
  const trail = lastAudit('instance_settings_published')!;
  assert.equal(trail.actor_id, manager.id);
  assert.match(trail.detail, /2 drafted changes: How long a claim holds, Name$/);
  assert.equal(lastAudit('unit_settings_updated')!.actor_id, manager.id, 'each change also writes its own entry');

  // Back as it was, for the tests that follow.
  assert.equal((await patch(op.token, '/api/orgs/G8', { name })).status, 200);
  assert.equal((await patch(op.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: work.claimExpiryHours } })).status, 200);
});

test('a draft is checked as a typed value is; a value it already holds, an announcement or an unknown setting is nothing to draft', async () => {
  const { work, reports } = await settingsOf();
  for (const [setting, value] of [['claimExpiryHours', 0], ['claimExpiryHours', '72'], ['name', '   '], ['reportPeriod', 'fortnight'], ['resolveBySecondPerson', 'yes'], ['shortName', 'x'.repeat(41)]] as const) {
    const r = await draftOrg(manager.token, 'G8', setting, value);
    assert.equal(r.status, 400, `${setting} = ${JSON.stringify(value)}: ${JSON.stringify(r.body)}`);
  }
  assert.equal((await draftOrg(op.token, 'G8', 'vantageAccess', 'sometimes')).status, 400);
  const already = await draftOrg(manager.token, 'G8', 'reportPeriod', reports.defaultPeriod);
  assert.equal(already.status, 409);
  assert.equal(already.body.code, 'already_current');
  assert.equal((await draftOrg(manager.token, 'G8', 'claimExpiryHours', work.claimExpiryHours)).body.code, 'already_current');
  assert.equal((await draftOrg(manager.token, 'G8', 'announcement', 'x')).body.code, 'not_draftable', 'posted where it is kept');
  for (const setting of ['members', 'publish', 'constructor']) assert.equal((await draftOrg(manager.token, 'G8', setting, 'x')).status, 404, setting);
  assert.equal((await put(manager.token, '/api/orgs/G8/settings/drafts/claimExpiryHours', {})).status, 400, 'a draft says what the setting should hold');
  assert.equal(draftCount(), 0, 'nothing refused was kept');
  assert.equal((await publishOrg(manager.token)).body.code, 'nothing_drafted');
});

test('each setting keeps its own permission: who reads, drafts, publishes and discards', async () => {
  const { reports } = await settingsOf();
  const period = REPORT_PERIODS.find((p) => p !== reports.defaultPeriod)!;
  assert.equal((await get(records.token, '/api/orgs/G8/settings/drafts')).status, 200, 'every member of the console reads them');
  assert.equal((await draftOrg(records.token, 'G8', 'reportPeriod', period)).status, 403, 'a Records Officer changes no setting');
  const byManager = await draftOrg(manager.token, 'G8', 'vantageAccess', 'notify');
  assert.equal(byManager.status, 403, 'Vantage access is a Lead Unit Manager’s');
  assert.equal(byManager.body.code, 'org_permission');

  assert.equal((await draftOrg(op.token, 'G8', 'vantageAccess', 'notify')).status, 200);
  const seen = (await orgDrafts(manager.token)).find((d) => d.setting === 'vantageAccess')!;
  assert.equal(seen.mayChange, false, 'the manager sees it, and that it is not theirs to publish');
  const refused = await publishOrg(manager.token);
  assert.equal(refused.status, 403);
  assert.match(String(refused.body.error), /vantage access/i);
  assert.equal((await get(op.token, '/api/orgs/G8/overview')).body.organization.settings.vantageAccess, 'approval', 'refused whole: nothing in force');
  assert.equal((await del(manager.token, '/api/orgs/G8/settings/drafts/vantageAccess')).status, 403, 'nor theirs to discard');
  assert.deepEqual((await del(manager.token, '/api/orgs/G8/settings/drafts')).body, { discarded: 0 }, 'discarding all leaves what is not theirs');
  assert.equal((await orgDrafts(op.token)).length, 1);

  const gone = await del(op.token, '/api/orgs/G8/settings/drafts/vantageAccess');
  assert.deepEqual(gone.body, { discarded: 1 });
  assert.match(lastAudit('instance_setting_draft_discarded')!.detail, /Vantage access/);
  assert.equal((await del(op.token, '/api/orgs/G8/settings/drafts/vantageAccess')).body.code, 'no_draft');
  assert.equal(draftCount(), 0);
});

test('a draft its setting moved past is refused at publish, and none of the others goes in force', async () => {
  const { work, reports } = await settingsOf();
  const period = REPORT_PERIODS.find((p) => p !== reports.defaultPeriod)!;
  assert.equal((await draftOrg(manager.token, 'G8', 'claimExpiryHours', work.claimExpiryHours + 8)).status, 200);
  assert.equal((await draftOrg(manager.token, 'G8', 'reportPeriod', period)).status, 200);
  // Someone saves the claim's hours directly, meanwhile.
  assert.equal((await patch(op.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: work.claimExpiryHours + 4 } })).status, 200);
  const stale = (await orgDrafts(manager.token)).find((d) => d.setting === 'claimExpiryHours')!;
  assert.deepEqual([stale.stale, stale.base, stale.current], [true, work.claimExpiryHours, work.claimExpiryHours + 4]);

  const refused = await publishOrg(manager.token);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'draft_stale');
  assert.equal((await settingsOf()).reports.defaultPeriod, reports.defaultPeriod, 'the fresh draft waits with the stale one');

  // Drafted again over what it holds now, it publishes.
  assert.equal((await draftOrg(manager.token, 'G8', 'claimExpiryHours', work.claimExpiryHours + 8)).status, 200);
  assert.equal((await publishOrg(manager.token)).status, 200);
  const now = await settingsOf();
  assert.deepEqual([now.work.claimExpiryHours, now.reports.defaultPeriod], [work.claimExpiryHours + 8, period]);
  assert.equal((await patch(op.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: work.claimExpiryHours }, reports: { defaultPeriod: reports.defaultPeriod } })).status, 200);
});

test('drafts stay in their Unit Instance', async () => {
  assert.equal((await draftOrg(manager.token, 'G8', 'shortName', 'G-8 drafted')).status, 200);
  assert.deepEqual(await orgDrafts(g1lead.token, 'G1'), [], 'G-1 sees none of G-8’s');
  assert.equal((await get(g1lead.token, '/api/orgs/G8/settings/drafts')).status, 404, 'nor reads G-8’s');
  assert.equal((await draftOrg(g1lead.token, 'G8', 'shortName', 'Taken')).status, 404);
  assert.equal((await publishOrg(g1lead.token, 'G1')).body.code, 'nothing_drafted', 'publishing G-1 publishes nothing of G-8');
  assert.equal((await orgDrafts(manager.token)).length, 1);
  assert.equal((await del(manager.token, '/api/orgs/G8/settings/drafts')).status, 200);
});

test('the service’s drafts: an administrator drafts and publishes, support reads, and a security control is never drafted', async () => {
  const shown = app.ctx.runtime.displayName;
  const drafted = await draftPlatform(admin.token, 'displayName', ' Vantage (drafted) ');
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.equal(drafted.body.value, 'Vantage (drafted)');
  assert.equal(app.ctx.runtime.displayName, shown, 'not in force');
  const security = LIMITS.find((l) => l.security)!;
  const ask = await draftPlatform(admin.token, `limits.${security.key}`, 10);
  assert.equal(ask.status, 403);
  assert.equal(ask.body.code, 'approval_required', 'a security control takes a second Vantage Administrator');
  assert.equal((await draftPlatform(admin.token, 'limits.attachmentsPerRecord', 11)).status, 400, 'never above the deployment’s value');
  assert.equal((await draftPlatform(admin.token, 'limits.attachmentsPerRecord', 4)).status, 200);
  assert.equal((await draftPlatform(admin.token, 'scheduledMaintenance', null)).body.code, 'not_draftable');
  for (const setting of ['limits.constructor', 'limits.__proto__', 'limits.toString']) {
    assert.equal((await draftPlatform(admin.token, setting, 5)).status, 404, `${setting} names no limit`);
  }
  assert.throws(() => ceilingOf(app.ctx, 'constructor' as LimitKey), (e: { status?: number }) => e.status === 400, 'a key that names no limit is refused, never called');
  assert.equal((await draftPlatform(admin.token, 'displayName', '')).status, 400);

  const read = await platformDrafts(support.token);
  assert.deepEqual(read.map((d) => [d.setting, d.mayChange]), [['displayName', false], ['limits.attachmentsPerRecord', false]], 'support reads, and may change none');
  assert.equal((await draftPlatform(support.token, 'displayName', 'Mine')).status, 403);
  assert.equal((await post(support.token, '/api/platform/settings/drafts/publish')).status, 403);

  const published = await post(admin.token, '/api/platform/settings/drafts/publish');
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(app.ctx.runtime.displayName, 'Vantage (drafted)');
  assert.equal(app.ctx.runtime.limits?.attachmentsPerRecord, 4);
  const trail = lastAudit('settings_published')!;
  assert.equal(trail.category, 'enterprise');
  assert.match(trail.detail, /2 drafted changes/);
  assert.deepEqual(await platformDrafts(admin.token), []);
  assert.equal((await put(admin.token, '/api/platform/runtime', { displayName: shown })).status, 200);
  assert.equal((await put(admin.token, '/api/platform/limits/attachmentsPerRecord', { value: null })).status, 200);
});

test('a publish refused part way puts nothing in force, the settings in memory included, and keeps the drafts', async () => {
  const before = { self: app.ctx.runtime.selfRegistration, shown: app.ctx.runtime.displayName };
  assert.equal((await draftPlatform(admin.token, 'selfRegistration', !before.self)).status, 200);
  // A value no setting may hold, as an older build might have kept: drafted after the first, so the first is applied first.
  app.ctx.db.prepare("INSERT INTO setting_drafts (scope, org_id, setting, value, base_value, drafted_by, drafted_at) VALUES ('platform', NULL, 'displayName', '\"\"', ?, ?, ?)")
    .run(JSON.stringify(before.shown), admin.id, new Date().toISOString());
  const refused = await post(admin.token, '/api/platform/settings/drafts/publish');
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.deepEqual([app.ctx.runtime.selfRegistration, app.ctx.runtime.displayName], [before.self, before.shown], 'nothing in force, in memory either');
  assert.equal((await platformDrafts(admin.token)).length, 2, 'the drafts wait to be fixed or discarded');
  assert.deepEqual((await del(admin.token, '/api/platform/settings/drafts')).body, { discarded: 2 });
  assert.equal(draftCount(), 0);
});

test('publishing or discarding sends what was read, and is refused when a draft was made, changed or discarded since', async () => {
  const name = await nameOf();
  const { work } = await settingsOf();
  const hours = work.claimExpiryHours === 96 ? 120 : 96;
  const list = async (token: string) => (await get(token, '/api/orgs/G8/settings/drafts')).body as { drafts: Array<SettingDraft & { version: string }>; seen: string };

  // One person previews one change. Before they publish, another drafts a second.
  assert.equal((await draftOrg(manager.token, 'G8', 'claimExpiryHours', hours)).status, 200);
  const read = await list(manager.token);
  assert.equal(read.drafts.length, 1);
  assert.match(read.seen, /^[0-9a-f]{16}$/);
  assert.equal((await draftOrg(op.token, 'G8', 'name', `${name} (someone else’s)`)).status, 200);
  const refused = await post(manager.token, '/api/orgs/G8/settings/drafts/publish', { seen: read.seen });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'drafts_changed');
  assert.match(refused.body.error, /changed since you read them/);
  assert.equal(await nameOf(), name, 'the draft they never saw is not in force');
  assert.equal((await settingsOf()).work.claimExpiryHours, work.claimExpiryHours, 'nor the one they did see');
  assert.equal(draftCount(), 2, 'both wait');

  // "Discard one change?" does not discard two either.
  const kept = await del(manager.token, `/api/orgs/G8/settings/drafts?seen=${read.seen}`);
  assert.equal(kept.status, 409, JSON.stringify(kept.body));
  assert.equal(kept.body.code, 'drafts_changed');
  assert.equal(draftCount(), 2);

  // One draft read, then replaced by another person's value: discarding the one that was read does not discard theirs.
  const again = await list(manager.token);
  const theirs = again.drafts.find((d) => d.setting === 'name')!;
  assert.equal((await draftOrg(op.token, 'G8', 'name', `${name} (their second thought)`)).status, 200);
  const stale = await del(manager.token, `/api/orgs/G8/settings/drafts/name?seen=${theirs.version}`);
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, 'drafts_changed');
  assert.equal((await list(manager.token)).drafts.find((d) => d.setting === 'name')!.value, `${name} (their second thought)`);

  // Read again, what is sent is what is there: one draft discarded by itself, the other published.
  const now = await list(manager.token);
  assert.notEqual(now.seen, read.seen);
  assert.equal(now.drafts.length, 2);
  assert.equal((await del(manager.token, `/api/orgs/G8/settings/drafts/name?seen=${now.drafts.find((d) => d.setting === 'name')!.version}`)).status, 200);
  const last = await list(manager.token);
  const published = await post(manager.token, '/api/orgs/G8/settings/drafts/publish', { seen: last.seen });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.deepEqual(published.body.published.map((p: { setting: string }) => p.setting), ['claimExpiryHours']);
  assert.equal(await nameOf(), name);
  assert.equal(draftCount(), 0);

  // The service's drafts are held the same way.
  const shown = app.ctx.runtime.displayName;
  assert.equal((await draftPlatform(admin.token, 'displayName', `${shown} East`)).status, 200);
  const service = (await get(admin.token, '/api/platform/settings/drafts')).body as { seen: string };
  assert.equal((await draftPlatform(admin.token, 'organizationName', 'Example Command, drafted since')).status, 200);
  const held = await post(admin.token, '/api/platform/settings/drafts/publish', { seen: service.seen });
  assert.equal(held.status, 409, JSON.stringify(held.body));
  assert.equal(app.ctx.runtime.displayName, shown);
  assert.equal((await del(admin.token, `/api/platform/settings/drafts?seen=${service.seen}`)).status, 409);
  const serviceNow = (await get(admin.token, '/api/platform/settings/drafts')).body as { seen: string };
  assert.deepEqual((await del(admin.token, `/api/platform/settings/drafts?seen=${serviceNow.seen}`)).body, { discarded: 2 });
  assert.equal(draftCount(), 0);

  // Back as it was, for any test that follows.
  assert.equal((await patch(op.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: work.claimExpiryHours } })).status, 200);
});
