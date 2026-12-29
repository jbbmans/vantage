import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, PASSWORD, type TestApp } from './helpers.ts';
import { teamConsoleUnits } from '../../shared/teamConsole.ts';

// Admission to the Team console from what is stored: the billet on a membership, the roles held and until when. The rule
// itself, given a scope by hand, is tests/server/teamConsole.test.ts.
const APP = 'secure.vantage.test';
const CONSOLE = 'dev.vantage.test';

let app: TestApp;
let op: string;

/** A request as it reaches the server through the proxy: the host the visitor used rides in X-Forwarded-Host. */
const on = (host: string): TestApp['call'] => (method, path, opts = {}) =>
  app.call(method, path, { ...opts, headers: { 'x-forwarded-host': host, 'x-vantage-client': '1', ...opts.headers } });
const signIn = (host: string, username: string) => on(host)('POST', '/api/auth/login', { body: { username, password: PASSWORD } });

/** A Marine seated in Alpha Team with this billet and, where one is named, this role until this date. */
async function seat(username: string, { billet, role, until = null }: { billet: string; role?: string; until?: string | null }) {
  const made = await on(APP)('POST', '/api/auth/register', { body: { username, password: PASSWORD, first_name: username, last_name: 'Marine', rank_id: 'Cpl' } });
  assert.equal(made.status, 200, made.text);
  const id = (await on(APP)('GET', '/api/me', { token: made.body.token })).body.user.id as string;
  await enroll({ ...app, call: on(APP) }, op, 'ALPHA', id);
  const placed = await on(APP)('PUT', `/api/org/units/ALPHA/members/${id}`, { token: op, body: { billet } });
  assert.equal(placed.status, 200, placed.text);
  if (role) {
    const given = await on(APP)('POST', `/api/org/team/${id}/roles`, { token: op, body: { role_id: `ALPHA:${role}`, unit_id: 'ALPHA', expires_at: until } });
    assert.equal(given.status, 200, given.text);
  }
  return id;
}

/** What the console decides on, read afresh: whether it is the only console they have, and the teams it opens. */
async function admission(username: string) {
  const token = (await signIn(APP, username)).body.token as string;
  const me = await on(APP)('GET', '/api/me', { token });
  assert.equal(me.status, 200, me.text);
  return { only: me.body.teamConsoleOnly as boolean, teams: teamConsoleUnits(me.body).map((m) => m.unit_id) };
}
const ALPHA_ONLY = { only: true, teams: ['ALPHA'] };
const NOT_ADMITTED = { only: false, teams: [] };

async function refusedOnTheConsole(username: string) {
  const refused = await signIn(CONSOLE, username);
  assert.equal(refused.status, 403, refused.text);
  assert.equal(refused.body.code, 'console_owners_only');
}

before(async () => {
  app = await startApp({ VANTAGE_SITE_URL: 'http://www.vantage.test', VANTAGE_APP_URL: `http://${APP}`, VANTAGE_CONSOLE_URL: `http://${CONSOLE}`, TRUST_PROXY: 'true' });
  const setup = await on(APP)('POST', '/api/auth/setup', { body: { username: 'bolger', password: PASSWORD, first_name: 'Evan', last_name: 'Bolger', unit_name: 'G-8 Comptroller', unit_short_name: 'G8', email: 'bolger@example.mil' } });
  assert.equal(setup.status, 200, setup.text);
  op = setup.body.token;
  for (const [name, short] of [['Alpha Team', 'ALPHA'], ['Bravo Team', 'BRAVO']]) {
    assert.equal((await on(APP)('POST', '/api/org/units', { token: op, body: { name, short_name: short, parent_id: 'G8' } })).status, 201);
  }
});
after(() => app?.close());

test('a Fire Team Leader with the billet and the role signs in on the console and opens their own team alone', async () => {
  await seat('leader', { billet: 'Fire Team Leader', role: 'fire-team-leader' });
  assert.deepEqual(await admission('leader'), ALPHA_ONLY);

  const signedIn = await signIn(CONSOLE, 'leader');
  assert.equal(signedIn.status, 200, signedIn.text);
  const dashboard = (unit: string) => on(CONSOLE)('GET', `/api/org/units/${unit}/dashboard`, { token: signedIn.body.token });
  assert.equal((await dashboard('ALPHA')).status, 200, 'the console’s own page is answered on its host');
  assert.equal((await dashboard('BRAVO')).status, 403, 'another team’s is not');
  assert.equal((await dashboard('G8')).status, 403, 'nor the command’s');
});

test('the billet without the role admits nobody, and neither does the role without the billet', async () => {
  await seat('billeted', { billet: 'Fire Team Leader' });
  assert.deepEqual(await admission('billeted'), NOT_ADMITTED);
  await refusedOnTheConsole('billeted');

  await seat('unbilleted', { billet: 'Fiscal Clerk', role: 'fire-team-leader' });
  assert.deepEqual(await admission('unbilleted'), NOT_ADMITTED);
  await refusedOnTheConsole('unbilleted');
});

test('a role past its end date admits nobody, whether or not the sweep has taken it away', async () => {
  const id = await seat('acting', { billet: 'Fire Team Leader', role: 'fire-team-leader', until: new Date(Date.now() + 14 * 86_400_000).toISOString() });
  assert.deepEqual(await admission('acting'), ALPHA_ONLY);
  const passed = app.ctx.db.prepare('UPDATE member_roles SET expires_at = ? WHERE user_id = ? AND role_id = ?').run(new Date(Date.now() - 60_000).toISOString(), id, 'ALPHA:fire-team-leader');
  assert.equal(passed.changes, 1);
  assert.deepEqual(await admission('acting'), NOT_ADMITTED);
  await refusedOnTheConsole('acting');
});

test('a Fire Team Leader whose role is taken away, or who is removed from the team, is no longer admitted', async () => {
  const relieved = await seat('relieved', { billet: 'Fire Team Leader', role: 'fire-team-leader' });
  assert.deepEqual(await admission('relieved'), ALPHA_ONLY);
  const taken = await on(APP)('DELETE', `/api/org/team/${relieved}/roles/${encodeURIComponent('ALPHA:fire-team-leader')}`, { token: op });
  assert.equal(taken.status, 200, taken.text);
  assert.deepEqual(await admission('relieved'), NOT_ADMITTED);
  await refusedOnTheConsole('relieved');

  const departed = await seat('departed', { billet: 'Fire Team Leader', role: 'fire-team-leader' });
  assert.deepEqual(await admission('departed'), ALPHA_ONLY);
  const removed = await on(APP)('DELETE', `/api/org/units/ALPHA/members/${departed}`, { token: op });
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual(await admission('departed'), NOT_ADMITTED);
  await refusedOnTheConsole('departed');
});

test('a move carries the billet and the role, so the console opens the new team and no longer the old one', async () => {
  const until = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const id = await seat('mover', { billet: 'Fire Team Leader', role: 'fire-team-leader', until });
  assert.deepEqual(await admission('mover'), ALPHA_ONLY);
  const moved = await on(APP)('POST', `/api/org/units/ALPHA/members/${id}/move`, { token: op, body: { to: 'BRAVO' } });
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual(await admission('mover'), { only: true, teams: ['BRAVO'] });

  const signedIn = await signIn(CONSOLE, 'mover');
  assert.equal(signedIn.status, 200, signedIn.text);
  const dashboard = (unit: string) => on(CONSOLE)('GET', `/api/org/units/${unit}/dashboard`, { token: signedIn.body.token });
  assert.equal((await dashboard('BRAVO')).status, 200);
  assert.equal((await dashboard('ALPHA')).status, 403, 'the team they left');
  const held = app.ctx.db.prepare("SELECT expires_at FROM member_roles WHERE user_id = ? AND role_id = 'BRAVO:fire-team-leader'").get(id);
  assert.deepEqual(held, { expires_at: until }, 'and the role ends in the new team when it was to end in the old one');
});
