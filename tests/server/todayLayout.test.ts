import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import type { SettingChange } from '../../shared/settings.ts';
import {
  DEFAULT_TODAY_LAYOUT, TODAY_PANEL_IDS, effectiveTodayLayout, movePanel, panelsIn, readTodayLayout, type TodayLayout, type TodayPanelId,
} from '../../shared/todayLayout.ts';

/**
 * Today's layout (ADR-0080): a person arranges their own Today; a Unit Instance gives its people a layout where they have
 * not; the service gives one to everyone else. The nearest whole layout wins. The Unit Instance's and the service's are
 * settings with a history, a draft and a way back; the person's is a preference, kept on every device.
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
const login = async (username: string) => (await app.login(username)).body.token as string;
type Me = { prefs: { dashboardLayout?: unknown }; unitDefaults: { todayLayout: TodayLayout | null }; instance: { todayLayout: TodayLayout | null } };
const me = async (token: string) => (await get(token, '/api/me')).body as Me;
const seen = async (token: string) => { const identity = await me(token); return effectiveTodayLayout(identity.prefs.dashboardLayout, identity.unitDefaults.todayLayout, identity.instance.todayLayout); };
const setLayout = (token: string, layout: unknown, orgId = 'G8') => put(token, `/api/orgs/${orgId}/today-layout`, { layout });
const history = async (scope: 'platform' | 'org', setting: string) =>
  (await get(op.token, scope === 'platform' ? `/api/platform/settings/history?setting=${setting}` : `/api/orgs/G8/settings/history?setting=${setting}`)).body.changes as SettingChange[];
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as
  { actor_id: string; detail: string; org_id: string | null } | undefined;
const rest = (...first: TodayPanelId[]): TodayPanelId[] => [...first, ...TODAY_PANEL_IDS.filter((id) => !first.includes(id))];

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  const m = await app.register('laymember');
  await enroll(app, op.token, 'G8', m.id);
  member = { id: m.id, token: await login('laymember') };
  const g = await app.register('laymanager');
  await enroll(app, op.token, 'G8', g.id);
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: g.id, role: 'admin' })).status, 201);
  manager = { id: g.id, token: await login('laymanager') };
  const r = await app.register('layrecords');
  await enroll(app, op.token, 'G8', r.id);
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: r.id, role: 'records' })).status, 201);
  records = { id: r.id, token: await login('layrecords') };
  const o = await app.register('layoutsider');
  outsider = { id: o.id, token: await login('layoutsider') };
  const lead = await app.register('layg1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: lead.id })).status, 201);
  g1lead = { id: lead.id, token: await login('layg1lead') };
});
after(async () => { await app.close(); });

test('the shared rules: a layout is kept tidy and complete, the nearest whole layout wins, and a panel moves only within its part', () => {
  assert.equal(readTodayLayout(null), null);
  assert.equal(readTodayLayout(['outcomes']), null);
  assert.deepEqual(readTodayLayout({ hidden: ['outcomes', 'nope', 'figures', 'outcomes'], order: ['pickUp', 'nope', 'pickUp'] }),
    { hidden: ['figures', 'outcomes'], order: rest('pickUp') }, 'known panels once each; the order names every panel, the rest in Vantage’s order');
  const unit: TodayLayout = { hidden: ['available'], order: rest() };
  const service: TodayLayout = { hidden: ['outcomes'], order: rest() };
  assert.deepEqual(effectiveTodayLayout(undefined, unit, service), unit, 'the Unit Instance’s, where the person has none');
  assert.deepEqual(effectiveTodayLayout(undefined, null, service), service, 'the service’s, where the Unit Instance has none');
  assert.deepEqual(effectiveTodayLayout(undefined, null, null), DEFAULT_TODAY_LAYOUT, 'Vantage’s, where nobody chose');
  assert.deepEqual(effectiveTodayLayout({ hidden: [], order: [] }, unit, service), DEFAULT_TODAY_LAYOUT, 'a person’s own, even when it is Vantage’s, comes first');
  assert.deepEqual(panelsIn(service, 'below'), ['unit']);
  assert.deepEqual(panelsIn(DEFAULT_TODAY_LAYOUT, 'side'), ['changes', 'personal', 'pickUp']);
  const moved = movePanel(DEFAULT_TODAY_LAYOUT, 'personal', -1);
  assert.deepEqual(panelsIn(moved, 'side'), ['personal', 'changes', 'pickUp'], 'up one place among the side panels');
  assert.deepEqual(panelsIn(moved, 'main'), ['waiting', 'available'], 'the other parts keep their places');
  assert.deepEqual(movePanel(DEFAULT_TODAY_LAYOUT, 'changes', -1), DEFAULT_TODAY_LAYOUT, 'the first of its part does not move up');
  assert.deepEqual(movePanel(DEFAULT_TODAY_LAYOUT, 'figures', 1), DEFAULT_TODAY_LAYOUT, 'nor the only one down');
});

test('the service: a layout for everyone else, checked, with a history, a draft and a way back', async () => {
  assert.equal((await me(member.token)).instance.todayLayout, null);
  const saved = await put(op.token, '/api/platform/runtime', { todayLayout: { hidden: ['outcomes'], order: ['pickUp', 'changes'] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual((await me(member.token)).instance.todayLayout, { hidden: ['outcomes'], order: rest('pickUp', 'changes') });
  assert.deepEqual(panelsIn(await seen(member.token), 'side'), ['pickUp', 'changes', 'personal'], 'a member whose Unit Instance has not chosen sees the service’s');
  assert.equal((await put(op.token, '/api/platform/runtime', { todayLayout: { hidden: ['nope'], order: [] } })).status, 400, 'no such panel');
  assert.equal((await put(op.token, '/api/platform/runtime', { todayLayout: { hidden: [], order: [], extra: 1 } })).status, 400, 'the panels hidden and their order, and nothing else');
  const [change] = await history('platform', 'todayLayout');
  assert.equal(change.before, null);

  const drafted = await put(op.token, '/api/platform/settings/drafts/todayLayout', { value: { hidden: ['figures'], order: [] } });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.deepEqual((await me(member.token)).instance.todayLayout?.hidden, ['outcomes'], 'a draft is not in force');
  assert.equal((await post(op.token, '/api/platform/settings/drafts/publish')).status, 200);
  assert.deepEqual((await me(member.token)).instance.todayLayout?.hidden, ['figures'], 'published');
  const [published] = await history('platform', 'todayLayout');
  assert.equal((await post(op.token, '/api/platform/settings/restore', { change_id: published.id })).status, 200);
  assert.deepEqual((await me(member.token)).instance.todayLayout?.hidden, ['outcomes'], 'put back');
  assert.equal((await put(op.token, '/api/platform/runtime', { todayLayout: null })).status, 200);
  assert.equal((await me(member.token)).instance.todayLayout, null, 'none: Vantage’s');
});

test('a Unit Instance: a layout for its own people, checked, in its trail and history, and only for its Unit Managers', async () => {
  const saved = await setLayout(manager.token, { hidden: ['available', 'available'], order: ['personal'] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.layout, { hidden: ['available'], order: rest('personal') });
  assert.deepEqual((await get(records.token, '/api/orgs/G8/today-layout')).body.layout, saved.body.layout, 'read in its console');
  assert.deepEqual((await me(member.token)).unitDefaults.todayLayout, saved.body.layout);
  assert.equal((await put(op.token, '/api/platform/runtime', { todayLayout: { hidden: ['outcomes'], order: [] } })).status, 200);
  assert.deepEqual((await seen(member.token)).hidden, ['available'], 'the Unit Instance’s layout, not the service’s, for its people');
  assert.deepEqual((await seen(outsider.token)).hidden, ['outcomes'], 'the service’s for someone in no Unit Instance');
  assert.equal((await put(op.token, '/api/platform/runtime', { todayLayout: null })).status, 200);
  const audit = lastAudit('unit_today_layout_updated');
  assert.equal(audit?.actor_id, manager.id);
  assert.equal(audit?.org_id, 'G8');
  assert.equal(audit?.detail, 'Today’s layout: follows the service → hidden: Open to claim, in its own order');
  const [change] = await history('org', 'todayLayout');
  assert.deepEqual([change.before, change.after], [null, saved.body.layout]);

  assert.equal((await setLayout(manager.token, { hidden: ['nope'], order: [] })).status, 400, 'no such panel');
  assert.equal((await setLayout(manager.token, { hidden: [], order: [], extra: true })).status, 400, 'nothing else in a layout');
  assert.equal((await setLayout(manager.token, ['outcomes'])).status, 400);
  assert.equal((await put(manager.token, '/api/orgs/G8/today-layout', {})).status, 400, 'say which, or none');
  assert.equal((await setLayout(records.token, null)).status, 403, 'a role without org.settings');
  assert.equal((await setLayout(outsider.token, null)).status, 404, 'nobody outside it');
  assert.equal((await setLayout(g1lead.token, null)).status, 404, 'nor another Unit Instance’s Lead Unit Manager');

  const drafted = await put(manager.token, '/api/orgs/G8/settings/drafts/todayLayout', { value: null });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/drafts/publish')).status, 200);
  assert.equal((await me(member.token)).unitDefaults.todayLayout, null, 'published: it follows the service again');
  const [followed] = await history('org', 'todayLayout');
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/restore', { change_id: followed.id })).status, 200);
  assert.deepEqual((await me(member.token)).unitDefaults.todayLayout, saved.body.layout, 'put back');
  assert.equal((await put(manager.token, '/api/orgs/G8/modules', { modules: { goals: false } })).status, 200);
  assert.deepEqual((await get(manager.token, '/api/orgs/G8/today-layout')).body.layout, saved.body.layout, 'kept when its other settings change');
  assert.equal((await put(manager.token, '/api/orgs/G8/modules', { modules: {} })).status, 200);
});

test('a person: their own layout comes first, is checked, and none follows their Unit Instance again', async () => {
  assert.equal((await setLayout(manager.token, { hidden: ['outcomes'], order: [] })).status, 200);
  const own = await put(member.token, '/api/me/prefs', { dashboardLayout: { hidden: ['figures'], order: ['outcomes', 'unit'] } });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  const mine = await seen(member.token);
  assert.deepEqual(mine.hidden, ['figures'], 'their own, not the Unit Instance’s');
  assert.deepEqual(panelsIn(mine, 'below'), ['outcomes', 'unit']);
  assert.equal((await put(member.token, '/api/me/prefs', { dashboardLayout: { hidden: ['nope'], order: [] } })).status, 400, 'no such panel');
  assert.equal((await put(member.token, '/api/me/prefs', { dashboardLayout: null })).status, 200);
  assert.deepEqual((await seen(member.token)).hidden, ['outcomes'], 'none: their Unit Instance’s again');
  assert.equal((await setLayout(manager.token, null)).status, 200);
});
