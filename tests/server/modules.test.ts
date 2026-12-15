import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, enroll, type TestApp } from './helpers.ts';
import type { SettingChange } from '../../shared/settings.ts';
import {
  MENU_GROUPS, MENU_GROUP_IDS, MODULES, MODULE_IDS, modulesOffFor, readMenuOrder, readModuleChoices, readModulesOff,
  type MenuGroupId, type ModuleChoices, type ModuleId,
} from '../../shared/modules.ts';

/**
 * Modules and the menu (ADR-0079): the service leaves modules out for every Unit Instance that follows it and orders the
 * menu's groups for everyone; a Unit Instance turns modules on or off for its own people. Each is a setting with a
 * history, a draft and a way back, checked the same way however it arrives, and kept when other settings change.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person;
let member: Person;
let manager: Person;
let records: Person;
let outsider: Person;
let g1lead: Person;
const get = (token: string | undefined, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const patch = (token: string, path: string, body: unknown = {}) => app.call('PATCH', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const me = async (token: string) => (await get(token, '/api/me')).body as {
  unitDefaults: { modules: ModuleChoices | null }; instance: { modulesOff: ModuleId[]; menuOrder: MenuGroupId[] | null };
};
const offFor = async (token: string) => { const identity = await me(token); return modulesOffFor(identity.unitDefaults.modules, identity.instance.modulesOff); };
const setModules = (token: string, modules: unknown, orgId = 'G8') => put(token, `/api/orgs/${orgId}/modules`, { modules });
const history = async (scope: 'platform' | 'org', setting: string) =>
  (await get(op.token, scope === 'platform' ? `/api/platform/settings/history?setting=${setting}` : `/api/orgs/G8/settings/history?setting=${setting}`)).body.changes as SettingChange[];
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as
  { actor_id: string; detail: string; org_id: string | null } | undefined;
const audits = (action: string) => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action) as { n: number }).n;

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  const m = await app.register('modmember');
  await enroll(app, op.token, 'G8', m.id);
  member = { id: m.id, token: await login('modmember') };
  const g = await app.register('modmanager');
  await enroll(app, op.token, 'G8', g.id);
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: g.id, role: 'admin' })).status, 201);
  manager = { id: g.id, token: await login('modmanager') };
  const r = await app.register('modrecords');
  await enroll(app, op.token, 'G8', r.id);
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: r.id, role: 'records' })).status, 201);
  records = { id: r.id, token: await login('modrecords') };
  const o = await app.register('modoutsider');
  outsider = { id: o.id, token: await login('modoutsider') };
  const lead = await app.register('modg1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: lead.id })).status, 201);
  g1lead = { id: lead.id, token: await login('modg1lead') };
});
after(async () => { await app.close(); });

test('the shared rules: choices and lists are kept tidy, the nearest choice wins, and Vantage’s order is kept as none', () => {
  assert.deepEqual(readModuleChoices({ goals: false, nope: true, duty: 'off', correspondence: true }), { correspondence: true, goals: false }, 'known modules, true or false, in the list’s order');
  assert.deepEqual(readModuleChoices(['goals']), {});
  assert.deepEqual(readModulesOff(['awards', 'nope', 'reference', 'awards']), ['reference', 'awards'], 'known ones, once each, in the list’s order');
  assert.deepEqual(readModulesOff('awards'), []);
  assert.deepEqual(modulesOffFor({ correspondence: false, reference: true }, ['reference', 'goals']), ['correspondence', 'goals'], 'the Unit Instance’s own choice first, then the service’s');
  assert.deepEqual(modulesOffFor(null, ['duty']), ['duty'], 'no Unit Instance follows the service');
  assert.equal(readMenuOrder([...MENU_GROUP_IDS]), null, 'Vantage’s own order is kept as none');
  const moved: MenuGroupId[] = ['records', 'work', 'personnel', 'development', 'reports', 'admin'];
  assert.deepEqual(readMenuOrder(moved), moved);
  assert.equal(readMenuOrder(moved.slice(1)), null, 'every group, or none');
  assert.equal(readMenuOrder([...moved.slice(1), 'records', 'work']), null);
  assert.equal(readMenuOrder(['help', ...moved.slice(1)]), null, 'Help stays at the foot');
});

test('the menu, the routes and the shared lists name the same modules and groups', () => {
  const nav = readFileSync(new URL('../../src/config/nav.ts', import.meta.url), 'utf8');
  const groups = [...nav.matchAll(/\{\s*id: '([a-z]+)', label: '([^']+)'/g)].map(([, id, label]) => ({ id, label }));
  assert.deepEqual(groups, [...MENU_GROUPS, { id: 'help', label: 'Help' }], 'each group the menu may move is in the shared list, labelled the same');
  const routes = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8');
  for (const id of MODULE_IDS) {
    assert.equal([...nav.matchAll(new RegExp(`module: '${id}'`, 'g'))].length, 1, `${id} marks one page of the menu`);
    assert.ok(routes.includes(`<ModuleGate id="${id}">`), `${id}'s page is behind its switch`);
  }
  assert.equal(MODULES.length, new Set(MODULE_IDS).size);
});

test('the service: modules left out for everyone who follows it, and the menu’s order, each with a history, a draft and a way back', async () => {
  const fresh = await me(member.token);
  assert.deepEqual(fresh.instance.modulesOff, []);
  assert.equal(fresh.instance.menuOrder, null);
  assert.deepEqual(fresh.unitDefaults.modules, {}, 'the member’s own Unit Instance has chosen nothing');

  const saved = await put(op.token, '/api/platform/runtime', { modulesOff: ['reference', 'correspondence', 'reference'] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual((await me(member.token)).instance.modulesOff, ['correspondence', 'reference'], 'kept once each, in the list’s order');
  assert.deepEqual(await offFor(member.token), ['correspondence', 'reference'], 'a member whose Unit Instance has not chosen follows the service');
  assert.equal((await put(op.token, '/api/platform/runtime', { modulesOff: ['nope'] })).status, 400, 'no such module');
  assert.equal((await put(op.token, '/api/platform/runtime', { modulesOff: 'reference' })).status, 400, 'a list');
  const [change] = await history('platform', 'modulesOff');
  assert.deepEqual([change.before, change.after], [[], ['correspondence', 'reference']]);

  const moved: MenuGroupId[] = ['records', 'work', 'personnel', 'development', 'reports', 'admin'];
  assert.equal((await put(op.token, '/api/platform/runtime', { menuOrder: moved })).status, 200);
  assert.deepEqual((await me(member.token)).instance.menuOrder, moved);
  assert.equal((await put(op.token, '/api/platform/runtime', { menuOrder: moved.slice(1) })).status, 400, 'every group');
  assert.equal((await put(op.token, '/api/platform/runtime', { menuOrder: [...moved.slice(1), 'records', 'work'] })).status, 400, 'each once');
  assert.equal((await put(op.token, '/api/platform/runtime', { menuOrder: ['help', ...moved.slice(1)] })).status, 400, 'Help is not among them');
  assert.equal((await put(op.token, '/api/platform/runtime', { menuOrder: [...MENU_GROUP_IDS] })).status, 200);
  assert.equal((await me(member.token)).instance.menuOrder, null, 'Vantage’s order, kept as none');

  const drafted = await put(op.token, '/api/platform/settings/drafts/menuOrder', { value: moved });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.equal((await me(member.token)).instance.menuOrder, null, 'a draft is not in force');
  assert.equal((await put(op.token, '/api/platform/settings/drafts/menuOrder', { value: moved.slice(2) })).status, 400, 'a draft is checked as a typed value is');
  assert.equal((await post(op.token, '/api/platform/settings/drafts/publish')).status, 200);
  assert.deepEqual((await me(member.token)).instance.menuOrder, moved, 'published');

  const [offChange] = await history('platform', 'modulesOff');
  const restored = await post(op.token, '/api/platform/settings/restore', { change_id: offChange.id });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual((await me(member.token)).instance.modulesOff, [], 'put back to what it held before');

  assert.equal((await put(op.token, '/api/platform/runtime', { modulesOff: [], menuOrder: null })).status, 200);
});

test('a Unit Instance: its own choices for its own people, checked, in its trail and history, and only for its Unit Managers', async () => {
  const saved = await setModules(manager.token, { correspondence: false, reference: true, goals: null });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.modules, { correspondence: false, reference: true }, 'null follows the service, so it is not kept');
  assert.deepEqual((await get(records.token, '/api/orgs/G8/modules')).body.modules, { correspondence: false, reference: true }, 'read in its console');
  assert.deepEqual((await me(member.token)).unitDefaults.modules, { correspondence: false, reference: true });
  const audit = lastAudit('unit_modules_updated');
  assert.equal(audit?.actor_id, manager.id);
  assert.equal(audit?.org_id, 'G8');
  assert.equal(audit?.detail, 'Correspondence: follows the service → off; Reference: follows the service → on');
  const [change] = await history('org', 'modules');
  assert.deepEqual([change.before, change.after], [{}, { correspondence: false, reference: true }]);

  // The nearest choice wins: the Unit Instance's where it chose, the service's where it did not.
  assert.equal((await put(op.token, '/api/platform/runtime', { modulesOff: ['reference', 'goals'] })).status, 200);
  assert.deepEqual(await offFor(member.token), ['correspondence', 'goals']);
  assert.deepEqual(await offFor(outsider.token), ['reference', 'goals'], 'someone in no Unit Instance follows the service');
  assert.equal((await put(op.token, '/api/platform/runtime', { modulesOff: [] })).status, 200);

  const before = audits('unit_modules_updated');
  assert.equal((await setModules(manager.token, { reference: true, correspondence: false })).status, 200);
  assert.equal(audits('unit_modules_updated'), before, 'the same choices change nothing and record nothing');

  assert.equal((await setModules(manager.token, { nope: false })).status, 400, 'no such module');
  assert.equal((await setModules(manager.token, { goals: 'off' })).status, 400, 'on or off');
  assert.equal((await setModules(manager.token, ['goals'])).status, 400);
  assert.equal((await put(manager.token, '/api/orgs/G8/modules', { modules: {}, extra: true })).status, 400, 'nothing else in the body');
  assert.equal((await setModules(records.token, {})).status, 403, 'a role without org.settings');
  assert.equal((await setModules(outsider.token, {})).status, 404, 'nobody outside it');
  assert.equal((await setModules(g1lead.token, {})).status, 404, 'nor another Unit Instance’s Lead Unit Manager');
  assert.equal((await get(outsider.token, '/api/orgs/G8/modules')).status, 404);
});

test('a Unit Instance’s choices are drafted, published and put back, and kept when its other settings change', async () => {
  assert.equal((await setModules(manager.token, { awards: false })).status, 200);
  const drafted = await put(manager.token, '/api/orgs/G8/settings/drafts/modules', { value: { awards: false, duty: false } });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.deepEqual((await me(member.token)).unitDefaults.modules, { awards: false }, 'a draft is not in force');
  assert.equal((await put(manager.token, '/api/orgs/G8/settings/drafts/modules', { value: { nope: true } })).status, 400, 'a draft is checked as a typed value is');
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/drafts/publish')).status, 200);
  assert.deepEqual((await me(member.token)).unitDefaults.modules, { awards: false, duty: false }, 'published');

  const [published] = await history('org', 'modules');
  const restored = await post(manager.token, '/api/orgs/G8/settings/restore', { change_id: published.id });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual((await me(member.token)).unitDefaults.modules, { awards: false }, 'put back to what it held before');

  assert.equal((await put(manager.token, '/api/orgs/G8/brand', { accent: 'forest' })).status, 200);
  assert.equal((await patch(op.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: 48 } })).status, 200);
  assert.equal((await patch(manager.token, '/api/orgs/G8', { short_name: 'G-8' })).status, 200);
  assert.deepEqual((await get(manager.token, '/api/orgs/G8/modules')).body.modules, { awards: false }, 'other settings saved around it leave it as it was');
  assert.equal((await put(manager.token, '/api/orgs/G8/brand', { accent: null })).status, 200);
  assert.equal((await setModules(manager.token, {})).status, 200);
});
