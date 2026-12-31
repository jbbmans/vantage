import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import type { SettingChange } from '../../shared/settings.ts';

/**
 * The standing messages: the service's sign-in message, set by a Vantage Administrator and shown on the sign-in page to
 * anyone, and a Unit Instance's welcome message, set by its Unit Managers and shown to its own members on Today. Both are
 * plain text kept tidy, both are settings with a history, a draft and a way back, and a welcome message stays inside its
 * Unit Instance: Vantage staff are never shown it with the Unit Instance's name and settings.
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
const signInMessage = async () => (await get(undefined, '/api/auth/setup')).body.signInMessage as string | null;
const myWelcome = async (token: string) => (await get(token, '/api/me/welcome')).body.messages as Array<{ orgId: string; orgName: string; message: string; updatedAt: string }>;
const setWelcome = (token: string, message: string, orgId = 'G8') => put(token, `/api/orgs/${orgId}/welcome`, { message });
const orgHistory = async (setting: string) => (await get(op.token, `/api/orgs/G8/settings/history?setting=${setting}`)).body.changes as SettingChange[];
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as
  { actor_id: string; detail: string; org_id: string | null } | undefined;

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  const m = await app.register('msgmember');
  await enroll(app, op.token, 'G8', m.id);
  member = { id: m.id, token: await login('msgmember') };
  const g = await app.register('msgmanager');
  await enroll(app, op.token, 'G8', g.id);
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: g.id, role: 'admin' })).status, 201);
  manager = { id: g.id, token: await login('msgmanager') };
  const r = await app.register('msgrecords');
  await enroll(app, op.token, 'G8', r.id);
  assert.equal((await post(op.token, '/api/orgs/G8/roles', { user_id: r.id, role: 'records' })).status, 201);
  records = { id: r.id, token: await login('msgrecords') };
  const o = await app.register('msgoutsider');
  outsider = { id: o.id, token: await login('msgoutsider') };
  const lead = await app.register('msgg1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: lead.id })).status, 201);
  g1lead = { id: lead.id, token: await login('msgg1lead') };
});
after(async () => { await app.close(); });

test('the sign-in message: set by a Vantage Administrator, kept tidy, shown before sign-in, and cleared by a blank', async () => {
  assert.equal(await signInMessage(), null, 'none until one is set');
  const saved = await put(op.token, '/api/platform/runtime', { signInMessage: '  For G-8 staff only.   \r\n\r\n\r\n\r\nHelp: the G-8 help desk, ext. 1234.  ' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(await signInMessage(), 'For G-8 staff only.\n\nHelp: the G-8 help desk, ext. 1234.', 'line ends as \\n, no trailing space, one blank line at most');

  assert.equal((await put(op.token, '/api/platform/runtime', { signInMessage: 'x'.repeat(501) })).status, 400, 'at most 500 characters');
  assert.equal((await put(op.token, '/api/platform/runtime', { signInMessage: Array.from({ length: 13 }, (_, i) => `Line ${i}`).join('\n') })).status, 400, 'at most 12 lines');
  assert.equal((await put(op.token, '/api/platform/runtime', { signInMessage: 'Bell\u0007' })).status, 400, 'plain text only');
  assert.equal((await put(member.token, '/api/platform/runtime', { signInMessage: 'Mine' })).status, 403, 'Vantage staff only');
  assert.equal(await signInMessage(), 'For G-8 staff only.\n\nHelp: the G-8 help desk, ext. 1234.', 'nothing refused was kept');

  // A setting like any other: drafted, published, and in the service's history.
  const drafted = await put(op.token, '/api/platform/settings/drafts/signInMessage', { value: 'Drafted line.' });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.equal(drafted.body.label, 'Sign-in message');
  assert.notEqual(await signInMessage(), 'Drafted line.', 'a draft is not in force');
  assert.equal((await post(op.token, '/api/platform/settings/drafts/publish')).status, 200);
  assert.equal(await signInMessage(), 'Drafted line.');
  const history = (await get(op.token, '/api/platform/settings/history?setting=signInMessage')).body.changes as SettingChange[];
  assert.ok(history.length >= 2, 'each change is in the history');

  assert.equal((await put(op.token, '/api/platform/runtime', { signInMessage: '   ' })).status, 200);
  assert.equal(await signInMessage(), null, 'a blank message shows none');
});

test('a welcome message: set by a Unit Manager, read by the Unit Instance’s members on Today, and by no one outside it', async () => {
  assert.deepEqual(await myWelcome(member.token), [], 'none until one is set');
  const saved = await setWelcome(manager.token, 'Welcome to G-8.\nStart with Today; ask your section lead.   ');
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.message, 'Welcome to G-8.\nStart with Today; ask your section lead.');

  const mine = await myWelcome(member.token);
  assert.deepEqual(mine.map((w) => [w.orgId, w.message]), [['G8', 'Welcome to G-8.\nStart with Today; ask your section lead.']]);
  assert.ok(mine[0].orgName && mine[0].updatedAt);
  assert.deepEqual(await myWelcome(outsider.token), [], 'not a member: not shown');
  assert.deepEqual(await myWelcome(g1lead.token), [], 'another Unit Instance’s people: not shown');
  assert.equal((await get(manager.token, '/api/orgs/G8/overview')).body.welcomeMessage, 'Welcome to G-8.\nStart with Today; ask your section lead.', 'its console reads it');

  // Vantage staff see the Unit Instance as a container: its name and settings, never its words to its members.
  const detail = await get(op.token, '/api/platform/orgs/G8');
  assert.equal(detail.status, 200);
  assert.ok(!JSON.stringify(detail.body).includes('section lead'), 'not in the Unit Instance as Vantage staff see it');
  assert.ok(!JSON.stringify((await get(op.token, '/api/platform/orgs')).body).includes('section lead'), 'nor in the list of Unit Instances');

  // Who may change it, and what it may be.
  assert.equal((await setWelcome(member.token, 'Not mine')).status, 404, 'a member without a console role finds no console to change it in');
  assert.equal((await setWelcome(g1lead.token, 'Not yours')).status, 404, 'nor does another Unit Instance’s Lead Unit Manager');
  assert.equal((await setWelcome(records.token, 'Not mine either')).status, 403, 'a console role without org.settings does not set it');
  assert.equal((await setWelcome(manager.token, 'x'.repeat(801))).status, 400, 'at most 800 characters');
  assert.equal((await setWelcome(manager.token, 'Tab\there')).status, 400, 'plain text only');

  // In the trail by its change, never its words, and in the setting history whole.
  const entry = lastAudit('welcome_message_updated');
  assert.equal(entry?.actor_id, manager.id);
  assert.equal(entry?.org_id, 'G8');
  assert.ok(entry && !entry.detail.includes('section lead'), entry?.detail);
  const history = await orgHistory('welcomeMessage');
  assert.equal(history[0].after, 'Welcome to G-8.\nStart with Today; ask your section lead.');
});

test('a welcome message is drafted, published, put back, and removed by a blank one', async () => {
  const before = (await get(manager.token, '/api/orgs/G8/overview')).body.welcomeMessage as string;
  const drafted = await put(manager.token, '/api/orgs/G8/settings/drafts/welcomeMessage', { value: 'Drafted welcome.' });
  assert.equal(drafted.status, 200, JSON.stringify(drafted.body));
  assert.equal(drafted.body.label, 'Welcome message');
  assert.deepEqual((await myWelcome(member.token)).map((w) => w.message), [before], 'a draft is not in force');
  assert.equal((await put(manager.token, '/api/orgs/G8/settings/drafts/welcomeMessage', { value: 'x'.repeat(801) })).status, 400, 'a draft is checked as a typed value is');
  assert.equal((await post(manager.token, '/api/orgs/G8/settings/drafts/publish')).status, 200);
  assert.deepEqual((await myWelcome(member.token)).map((w) => w.message), ['Drafted welcome.']);

  // Put back what it held before the published change.
  const [published] = await orgHistory('welcomeMessage');
  const restored = await post(manager.token, '/api/orgs/G8/settings/restore', { change_id: published.id });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual((await myWelcome(member.token)).map((w) => w.message), [before]);

  assert.equal((await setWelcome(manager.token, '  ')).status, 200);
  assert.deepEqual(await myWelcome(member.token), [], 'a blank message removes it');
  assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM welcome_messages WHERE org_id = 'G8'").get() as { n: number }).n, 0);
  assert.equal(lastAudit('welcome_message_updated')?.detail, 'welcome message removed');
  assert.equal((await orgHistory('welcomeMessage'))[0].after, '', 'the history keeps what it was');
});

test('the welcome messages a person hid are kept with their own settings, twenty at most', async () => {
  const saved = await put(member.token, '/api/me/prefs', { welcomeHidden: ['G8@2026-12-14T10:00:00.000Z'] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual((await get(member.token, '/api/me/prefs')).body.welcomeHidden, ['G8@2026-12-14T10:00:00.000Z']);
  assert.equal((await put(member.token, '/api/me/prefs', { welcomeHidden: Array.from({ length: 21 }, (_, i) => `G8@${i}`) })).status, 400, 'twenty at most');
});

test('a message of blanks is tidied in step with its length, so a long one is answered at once', async () => {
  const { tidyMessage } = await import('../../shared/messages.ts');
  // A long run of spaces before a letter took time with the square of its length: 80,000 took seconds. The request that
  // reached it was the setting's draft, which takes any value and reads the length limit only after tidying; the direct
  // route refuses anything over 4,000 characters before it reads them.
  const blanks = `Welcome aboard.${' '.repeat(80_000)}x\nSecond line   \n\n\n\nLast\t \u00a0`;
  const began = performance.now();
  const tidy = tidyMessage(blanks);
  const took = performance.now() - began;
  assert.ok(took < 250, `tidied in ${Math.round(took)} ms`);
  // What it keeps is what it kept: no space at a line's end, one blank line at most, trimmed.
  assert.equal(tidy, `Welcome aboard.${' '.repeat(80_000)}x\nSecond line\n\nLast`);
  assert.equal(tidyMessage('a \u2003\r\nb\u00a0\r c\t'), 'a\nb\n c');
  const draft = (value: unknown) => put(manager.token, '/api/orgs/G8/settings/drafts/welcomeMessage', { value });
  const sent = performance.now();
  const refused = await draft(blanks);
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /at most 800 characters/);
  assert.ok(performance.now() - sent < 1500, 'the draft is refused for its length without holding the server');
  assert.equal((await setWelcome(manager.token, blanks)).status, 400, 'as the direct route refuses it');

  // A draft takes no more than the direct route does: far more than the limit is refused as it arrived, before it is
  // tidied, however little of it would be kept.
  const padded = `Welcome aboard.${' '.repeat(4000)}`;
  assert.equal((await setWelcome(manager.token, padded)).status, 400);
  const paddedDraft = await draft(padded);
  assert.equal(paddedDraft.status, 400, JSON.stringify(paddedDraft.body));
  assert.match(paddedDraft.body.error, /at most 800 characters/);
  // Within that, blanks are tidied away and the message is kept, as before.
  const kept = await draft(`Welcome aboard.${' '.repeat(3000)}\n\n`);
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal(kept.body.value, 'Welcome aboard.');
  assert.equal((await app.call('DELETE', '/api/orgs/G8/settings/drafts/welcomeMessage', { token: manager.token })).status, 200);
});
