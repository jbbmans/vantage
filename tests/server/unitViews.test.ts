import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp, today as localToday } from './helpers.ts';

let app: TestApp;
let op: { token: string; id: string };
const people: Record<string, { id: string; token: string }> = {};
const today = localToday();
const as = (name: string) => people[name].token;
const relogin = async (name: string) => { people[name].token = (await app.login(name)).body.token; return people[name].token; };
const share = async (name: string, unit_id: string, title: string) => {
  const res = await app.call('POST', '/api/records/activities', { token: as(name), body: { title, date: today, visibility: 'unit', unit_id } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id as string;
};
const viewsOf = async (name: string) => {
  const me = await app.call('GET', '/api/me', { token: as(name) });
  return { list: me.body.views.map((v: { id: string; level: string }) => `${v.id}:${v.level}`), defaultViewId: me.body.defaultViewId };
};

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  for (const [name, short] of [['Alpha Team', 'ALPHA'], ['Bravo Team', 'BRAVO']]) {
    assert.equal((await app.call('POST', '/api/org/units', { token: op.token, body: { name, short_name: short, parent_id: 'G8' } })).status, 201);
  }
  const plan: Array<[string, string, string | undefined]> = [
    ['alphalead', 'ALPHA', 'sncoic'], ['alpha1', 'ALPHA', undefined], ['alpha2', 'ALPHA', undefined], ['alpha3', 'ALPHA', 'nco'],
    ['bravo1', 'BRAVO', undefined], ['g8sn', 'G8', 'sncoic'], ['peer', 'G8', 'sncoic'],
  ];
  for (const [name, unit, role] of plan) {
    const account = await app.register(name);
    await enroll(app, op.token, unit, account.id, role);
    people[name] = { id: account.id, token: '' };
  }
  await enroll(app, op.token, 'ALPHA', people.peer.id);
  for (const name of Object.keys(people)) await relogin(name);
});
after(async () => { await app?.close(); });

test('each person sees the command and their own team, at the level their roles allow', async () => {
  const owner = await app.call('GET', '/api/me', { token: op.token });
  assert.deepEqual(owner.body.views.map((v: { id: string; level: string }) => `${v.id}:${v.level}`), ['G8:full', 'ALPHA:full', 'BRAVO:full']);
  assert.equal(owner.body.defaultViewId, 'G8');
  assert.equal(owner.body.views[0].teams, 2);

  assert.deepEqual(await viewsOf('alpha1'), { list: ['G8:overview', 'ALPHA:overview'], defaultViewId: 'ALPHA' });
  assert.deepEqual(await viewsOf('alphalead'), { list: ['G8:overview', 'ALPHA:full'], defaultViewId: 'ALPHA' });
  assert.deepEqual(await viewsOf('g8sn'), { list: ['G8:full', 'ALPHA:full', 'BRAVO:full'], defaultViewId: 'G8' });
});

test('a command dashboard rolls up every team beneath it; a team leader never sees the command’s records', async () => {
  await share('alpha1', 'ALPHA', 'Alpha one');
  await share('alpha2', 'ALPHA', 'Alpha two');
  await share('bravo1', 'BRAVO', 'Bravo one');
  const g8 = await app.call('GET', '/api/org/units/G8/dashboard', { token: as('g8sn') });
  assert.equal(g8.status, 200);
  assert.equal(g8.body.rolls_up, 2);
  assert.equal(g8.body.totals.entries, 3);
  assert.deepEqual(Object.fromEntries(g8.body.by_team.map((t: { unit_id: string; entries: number }) => [t.unit_id, t.entries])), { ALPHA: 2, BRAVO: 1 });

  const alpha = await app.call('GET', '/api/org/units/ALPHA/dashboard', { token: as('alphalead') });
  assert.equal(alpha.body.totals.entries, 2);
  assert.equal((await app.call('GET', '/api/org/units/G8/dashboard', { token: as('alphalead') })).status, 403);
  assert.equal((await app.call('GET', '/api/org/units/BRAVO/dashboard', { token: as('alphalead') })).status, 403);
  assert.equal((await app.call('GET', '/api/org/units/ALPHA/dashboard', { token: as('alpha1') })).status, 403);
});

test('an overview withholds totals built from fewer than three people, and stops at the viewer’s chain of command', async () => {
  const early = await app.call('GET', '/api/org/units/ALPHA/overview?roster=1', { token: as('alpha1') });
  assert.equal(early.status, 200);
  assert.equal(early.body.level, 'overview');
  assert.equal(early.body.totals.withheld, true);
  assert.equal(early.body.totals.entries, null);
  assert.ok(early.body.roster.some((p: { id: string }) => p.id === people.alpha2.id), 'the roster is shown to whoever may view the unit');
  const pulse = await app.call('GET', '/api/org/units/ALPHA/overview', { token: as('alpha1') });
  assert.equal(pulse.body.roster, undefined, 'the pulse asks for no names, so none are sent');
  assert.deepEqual({ ...pulse.body, roster: undefined }, { ...early.body, roster: undefined }, 'and is otherwise the same');

  const led = await app.call('GET', '/api/org/units/ALPHA/overview', { token: as('alphalead') });
  assert.equal(led.body.level, 'full');
  assert.equal(led.body.totals.withheld, false);
  assert.equal(led.body.totals.entries, 2);

  await share('alpha3', 'ALPHA', 'Alpha three');
  const later = await app.call('GET', '/api/org/units/ALPHA/overview', { token: as('alpha1') });
  assert.equal(later.body.totals.withheld, false);
  assert.equal(later.body.totals.entries, 3);

  const command = await app.call('GET', '/api/org/units/G8/overview', { token: as('alpha1') });
  assert.equal(command.status, 200);
  const teams = Object.fromEntries(command.body.teams.map((t: { unit_id: string; withheld: boolean; entries: number | null }) => [t.unit_id, t]));
  assert.equal(teams.ALPHA.withheld, false);
  assert.equal(teams.BRAVO.withheld, true, 'one contributor in Bravo is not shown to a Marine in Alpha');
  assert.equal(teams.BRAVO.entries, null);
  assert.equal((await app.call('GET', '/api/org/units/BRAVO/overview', { token: as('alpha1') })).status, 403);
});

test('moving a Marine between teams needs authority over both, respects rank, and carries roles and entries on request', async () => {
  const denied = await app.call('POST', `/api/org/units/ALPHA/members/${people.alpha1.id}/move`, { token: as('alphalead'), body: { to: 'BRAVO' } });
  assert.equal(denied.status, 403, 'an Alpha leader has no say in Bravo');
  const self = await app.call('POST', `/api/org/units/ALPHA/members/${people.g8sn.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'self_membership_change', 'nobody moves themselves');
  const peer = await app.call('POST', `/api/org/units/ALPHA/members/${people.peer.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  assert.equal(peer.status, 403);
  assert.equal(peer.body.code, 'hierarchy', 'a peer at the same position cannot be moved');

  const oldToken = as('alpha1');
  const moved = await app.call('POST', `/api/org/units/ALPHA/members/${people.alpha1.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO', entries: 'move' } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.entriesMoved, 1);
  assert.equal((await app.call('GET', '/api/me', { token: oldToken })).status, 401, 'the move signs them out so their access is re-read');
  await relogin('alpha1');
  assert.deepEqual((await viewsOf('alpha1')).list, ['G8:overview', 'BRAVO:overview']);
  const units = app.ctx.db.prepare('SELECT unit_id, frozen_at FROM activities WHERE user_id = ?').all(people.alpha1.id) as Array<{ unit_id: string; frozen_at: string | null }>;
  assert.deepEqual(units, [{ unit_id: 'BRAVO', frozen_at: null }]);

  const stay = await app.call('POST', `/api/org/units/ALPHA/members/${people.alpha2.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  assert.equal(stay.status, 200);
  assert.equal(stay.body.recordsFrozen, 1);
  const kept = app.ctx.db.prepare('SELECT unit_id, frozen_at FROM activities WHERE user_id = ?').get(people.alpha2.id) as { unit_id: string; frozen_at: string | null };
  assert.equal(kept.unit_id, 'ALPHA', 'by default the entry stays with the team the work was done for');
  assert.ok(kept.frozen_at);

  const withRole = await app.call('POST', `/api/org/units/ALPHA/members/${people.alpha3.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  assert.equal(withRole.status, 200);
  assert.deepEqual(withRole.body.roles, ['NCO']);
  const roles = app.ctx.db.prepare('SELECT role_id FROM member_roles WHERE user_id = ? ORDER BY role_id').all(people.alpha3.id) as Array<{ role_id: string }>;
  assert.deepEqual(roles.map((r) => r.role_id), ['BRAVO:marine', 'BRAVO:nco']);

  const again = await app.call('POST', `/api/org/units/ALPHA/members/${people.alpha3.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  assert.equal(again.status, 404);
  const audit = app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'move_member'").get() as { n: number };
  assert.equal(audit.n, 3);
});

test('a Marine whose primary unit is the command, as an imported roster makes it, still sees only the command and their own team', async () => {
  const account = await app.register('cmdmarine');
  people.cmdmarine = { id: account.id, token: '' };
  await enroll(app, op.token, 'G8', account.id);
  await enroll(app, op.token, 'ALPHA', account.id);
  await relogin('cmdmarine');
  const primary = app.ctx.db.prepare('SELECT unit_id FROM unit_members WHERE user_id = ? AND is_primary = 1').get(account.id) as { unit_id: string };
  assert.equal(primary.unit_id, 'G8');

  assert.deepEqual(await viewsOf('cmdmarine'), { list: ['G8:overview', 'ALPHA:overview'], defaultViewId: 'ALPHA' });
  assert.equal((await app.call('GET', '/api/org/units/BRAVO/overview', { token: as('cmdmarine') })).status, 403, 'belonging to the command does not open every team');
  assert.equal((await app.call('GET', '/api/org/units/ALPHA/overview', { token: as('cmdmarine') })).status, 200);
  const shared = await app.call('POST', '/api/records/activities', { token: as('cmdmarine'), body: { title: 'Shared by default', date: today, visibility: 'unit' } });
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  assert.equal(shared.body.unit_id, 'ALPHA', 'sharing without naming a unit reaches their own team, so their team leader sees it');
  assert.equal((await app.call('GET', '/api/me', { token: as('cmdmarine') })).body.homeUnitId, 'ALPHA');

  const moved = await app.call('POST', `/api/org/units/ALPHA/members/${account.id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const after = app.ctx.db.prepare('SELECT unit_id, is_primary FROM unit_members WHERE user_id = ? ORDER BY unit_id').all(account.id) as Array<{ unit_id: string; is_primary: number }>;
  assert.deepEqual(after, [{ unit_id: 'BRAVO', is_primary: 0 }, { unit_id: 'G8', is_primary: 1 }], 'a move between teams leaves the command as their primary unit');
});

test('a role given until a date keeps that date in the new team, and one whose date has passed is not given again', async () => {
  // The page sends the end of the day chosen, on its own calendar: in the Eastern zone, already the next day in UTC.
  const lastDay = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const until = `${new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10)}T03:59:00.000Z`;
  for (const name of ['acting', 'lapsed']) {
    const account = await app.register(name);
    people[name] = { id: account.id, token: '' };
    await enroll(app, op.token, 'ALPHA', account.id);
    const given = await app.call('POST', `/api/org/team/${account.id}/roles`, { token: op.token, body: { role_id: 'ALPHA:nco', unit_id: 'ALPHA', expires_at: until } });
    assert.equal(given.status, 200, JSON.stringify(given.body));
  }
  // The second one's date has passed and the sweep that takes the role away has not run yet.
  app.ctx.db.prepare('UPDATE member_roles SET expires_at = ? WHERE user_id = ? AND role_id = ?').run(new Date(Date.now() - 60_000).toISOString(), people.lapsed.id, 'ALPHA:nco');
  const rolesOf = (name: string) => app.ctx.db.prepare('SELECT role_id, expires_at FROM member_roles WHERE user_id = ? ORDER BY role_id').all(people[name].id);
  const move = (name: string) => app.call('POST', `/api/org/units/ALPHA/members/${people[name].id}/move`, { token: as('g8sn'), body: { to: 'BRAVO' } });
  const trail = (name: string, action = 'move_member') => (app.ctx.db.prepare('SELECT detail FROM audit_log WHERE action = ? AND subject_id = ? ORDER BY seq DESC LIMIT 1').get(action, people[name].id) as { detail: string }).detail;
  assert.match(trail('acting', 'grant_role'), new RegExp(`^NCO until ${lastDay};`), 'the day the leader chose, not the UTC date');

  const moved = await move('acting');
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual(rolesOf('acting'), [{ role_id: 'BRAVO:marine', expires_at: null }, { role_id: 'BRAVO:nco', expires_at: until }], 'an acting role does not become a standing one by a move');
  assert.match(trail('acting'), new RegExp(`roles kept: NCO until ${lastDay};`), 'and the trail says until when');

  const late = await move('lapsed');
  assert.equal(late.status, 200, JSON.stringify(late.body));
  assert.deepEqual(rolesOf('lapsed'), [{ role_id: 'BRAVO:marine', expires_at: null }], 'a role that had ended is not given again');
  assert.deepEqual(late.body.rolesSkipped, ['NCO']);

  // From a device in another zone than the one its owner saved, the day is the device's: that is where it was chosen.
  app.ctx.db.prepare("UPDATE users SET timezone = 'America/New_York' WHERE id = ?").run(op.id);
  const pacific = `${until.slice(0, 10)}T06:59:00.000Z`;
  const again = await app.call('POST', `/api/org/team/${people.acting.id}/roles`, { token: op.token, headers: { 'x-vantage-zone': 'America/Los_Angeles' }, body: { role_id: 'BRAVO:nco', unit_id: 'BRAVO', expires_at: pacific } });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  app.ctx.db.prepare('UPDATE users SET timezone = NULL WHERE id = ?').run(op.id);
  assert.match(trail('acting', 'grant_role'), new RegExp(`^NCO until ${lastDay};`));
});

test('average scores and how many reported are drawn only from Marines whose records the reader may open', async () => {
  assert.equal((await app.call('POST', '/api/org/units', { token: op.token, body: { name: 'Charlie Team', short_name: 'CHARLIE', parent_id: 'G8' } })).status, 201);
  for (const [name, role] of [['charlielead', 'sncoic'], ['charlieftl', 'fire-team-leader'], ['charlienco', 'nco'], ['charlie1', undefined], ['charlie2', undefined]] as const) {
    const account = await app.register(name);
    await enroll(app, op.token, 'CHARLIE', account.id, role);
    people[name] = { id: account.id, token: '' };
    await relogin(name);
  }
  const report = async (name: string, scores: { pft_score: number; cft_score: number }) => {
    const res = await app.call('PUT', '/api/me/readiness', { token: as(name), body: scores });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  };
  const seenBy = async (name: string) => {
    const t = (await app.call('GET', '/api/org/units/CHARLIE/dashboard', { token: as(name) })).body.totals;
    return { avg_pft: t.avg_pft, avg_cft: t.avg_cft, reported: t.readiness_reported, of: t.readiness_members };
  };
  await report('charlie1', { pft_score: 271, cft_score: 288 });
  assert.equal((await app.call('GET', `/api/me/readiness/${people.charlie1.id}`, { token: as('charlienco') })).status, 403);
  assert.deepEqual(await seenBy('charlienco'), { avg_pft: null, avg_cft: null, reported: null, of: 0 }, 'an NCO opens no Marine’s readiness, so is given no figure of it');
  assert.deepEqual(await seenBy('charlielead'), { avg_pft: 271, avg_cft: 288, reported: 1, of: 5 }, 'their leader opens the four beneath them and their own, not the one who made the team and leads it');

  // A Fire Team Leader opens the Marines beneath them and their own, not the leader above them.
  await report('charlielead', { pft_score: 201, cft_score: 202 });
  assert.equal((await app.call('GET', `/api/me/readiness/${people.charlielead.id}`, { token: as('charlieftl') })).status, 403);
  assert.deepEqual(await seenBy('charlieftl'), { avg_pft: 271, avg_cft: 288, reported: 1, of: 4 }, 'a senior’s scores are in no average a junior reads');
  assert.deepEqual(await seenBy('charlielead'), { avg_pft: 236, avg_cft: 245, reported: 2, of: 5 });

  const figures = async (name: string) => {
    const doc = await app.call('GET', '/api/report-center/run?type=leadership&unit_id=CHARLIE', { token: as(name) });
    assert.equal(doc.status, 200, JSON.stringify(doc.body));
    return Object.fromEntries((doc.body.summary as Array<{ label: string; value: unknown; hint?: string }>).filter((f) => f.label.startsWith('Average')).map((f) => [f.label, [f.value, f.hint]]));
  };
  assert.deepEqual(await figures('charlienco'), {}, 'nor on the Leadership report');
  assert.deepEqual(await figures('charlieftl'), { 'Average PFT': [271, 'Of the 4 Marines whose records you may open'], 'Average CFT': [288, 'Of the 4 Marines whose records you may open'] });
  people.owner = { id: op.id, token: op.token };
  assert.deepEqual(await seenBy('owner'), { avg_pft: 236, avg_cft: 245, reported: 2, of: 6 });
  assert.deepEqual(await figures('owner'), { 'Average PFT': [236, undefined], 'Average CFT': [245, undefined] }, 'a reader who opens everyone is told of no limit');
});
