import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, enroll, fakeClamd, today, type TestApp } from './helpers.ts';
import { PLATFORM_ROLES, type OrgRole, type PlatformRole } from '../../shared/permissions.ts';
import { ACTIVE_NOW_MINUTES, instanceTileId } from '../../shared/consoleHome.ts';
import { recordUpgrade, UPGRADES_LISTED, type UpgradeRecord } from '../../server/db/upgrades.ts';

/**
 * The console homes (ADR-0052): who opens each, that step-up still holds and a refresh never keeps a session alive,
 * that each Unit Instance's tile counts its own people and files and no other's, that "Waiting on you" follows the
 * reader's own permissions, that neither home shows anything a Unit Instance keeps, and that each person's layout is
 * checked, saved, kept across sign-out and leaves Today's layout alone.
 */

type Person = { token: string; id: string };
let app: TestApp;
let clamd: Awaited<ReturnType<typeof fakeClamd>>;
let op: Person & { unitId: string };
let marine: Person;
let g1lead: Person;
const staff: Partial<Record<PlatformRole, Person>> = {};
const org: Partial<Record<OrgRole, Person>> = {};
const MARKER = 'OKAPI-TUNDRA-5582';
const BACKGROUND = { 'x-vantage-background': '1' };
const get = (token: string, path: string, headers?: Record<string, string>) => app.call('GET', path, { token, headers });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const count = (sql: string, ...args: unknown[]) => (app.ctx.db.prepare(sql).get(...args) as { n: number }).n;
const PDF = (n: string) => Buffer.from(`%PDF-1.4\n% ${n}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
const attach = (token: string, id: string, name: string, bytes: Buffer) =>
  app.call('POST', `/api/records/activities/${id}/attachments`, { token, raw: bytes, headers: { 'content-type': 'application/pdf', 'x-vantage-filename': name } });

async function staffMember(username: string, role: PlatformRole) {
  const person = await app.register(username);
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(person.id);
  const granted = await post(op.token, '/api/platform/staff', { user_id: person.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 0 WHERE id = ?').run(person.id);
  return { id: person.id, token: await login(username) };
}
async function orgRoleHolder(username: string, role: OrgRole) {
  const person = await app.register(username);
  await enroll(app, op.token, 'G8', person.id);
  const granted = await post(op.token, '/api/orgs/G8/roles', { user_id: person.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  return { id: person.id, token: await login(username) };
}

before(async () => {
  clamd = await fakeClamd();
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100', VANTAGE_CLAMD: clamd.address, VANTAGE_EMAIL_ALLOWED_DOMAINS: 'example.mil' });
  op = await app.setupOperator();
  staff.owner = op;
  staff.admin = await staffMember('homeadmin', 'admin');
  staff.support = await staffMember('homesupport', 'support');
  staff.auditor = await staffMember('homeauditor', 'auditor');
  org.owner = op;
  org.admin = await orgRoleHolder('homemgr', 'admin');
  org.records = await orgRoleHolder('homerec', 'records');
  org.auditor = await orgRoleHolder('homeaud', 'auditor');
  marine = await app.register('homemarine');
  await enroll(app, op.token, 'G8', marine.id);
  marine.token = await login('homemarine');
  g1lead = await app.register('homeg1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'MARFORRES G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('homeg1lead');
});
after(async () => { await app.close(); clamd.close(); });

test('every staff role opens the Vantage Administrator home; no Unit Manager or Marine does', async () => {
  for (const role of Object.keys(staff) as PlatformRole[]) {
    assert.ok(PLATFORM_ROLES[role].permissions.includes('platform.view'));
    const res = await get(staff[role]!.token, '/api/platform/home');
    assert.equal(res.status, 200, PLATFORM_ROLES[role].label);
    assert.deepEqual(Object.keys(res.body).sort(), ['at', 'instances', 'jobs', 'overview', 'waiting']);
    assert.deepEqual(res.body.instances.map((i: { id: string }) => i.id).sort(), ['G1', 'G8']);
    // The jobs as they stand; each one's last error stays on Operations.
    for (const job of res.body.jobs) assert.ok(!('lastError' in job), job.name);
  }
  for (const who of [marine, org.admin!, org.auditor!, g1lead]) {
    const res = await get(who.token, '/api/platform/home');
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'not_staff');
  }
});

test('the Unit Manager home is for those who hold a Unit Instance role there, and for no other Unit Instance', async () => {
  for (const role of ['owner', 'admin', 'records', 'auditor'] as OrgRole[]) {
    const res = await get(org[role]!.token, '/api/orgs/G8/home');
    assert.equal(res.status, 200, role);
    assert.deepEqual(Object.keys(res.body).sort(), ['at', 'overview', 'tile', 'waiting']);
    assert.equal(res.body.tile.id, 'G8');
    assert.deepEqual(res.body.overview.mine.roles, [role]);
  }
  // A Marine of the Unit Instance, the Lead Unit Manager of another, and Vantage staff without a role there: none.
  for (const [who, label] of [[marine, 'Marine'], [g1lead, 'another Unit Instance'], [staff.admin!, 'Vantage Administrator']] as const) {
    assert.equal((await get(who.token, '/api/orgs/G8/home')).status, 404, label);
  }
  assert.equal((await get(g1lead.token, '/api/orgs/G1/home')).body.tile.id, 'G1');
});

test('step-up still holds, a refused refresh is not a denial, and a background read never keeps a session alive', async () => {
  const sessions = (userId: string) => app.ctx.db.prepare('SELECT id, last_used_at FROM sessions WHERE user_id = ? ORDER BY id').all(userId) as Array<{ id: string; last_used_at: string }>;
  const denials = () => count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'access_denied'");
  const old = new Date(Date.now() - 5 * 60_000).toISOString();

  // With step-up current: a background read answers and leaves the session's last use where it was.
  for (const [token, userId, path] of [[op.token, op.id, '/api/platform/home'], [org.admin!.token, org.admin!.id, '/api/orgs/G8/home']] as const) {
    app.ctx.db.prepare('UPDATE sessions SET last_used_at = ? WHERE user_id = ?').run(old, userId);
    assert.equal((await get(token, path, BACKGROUND)).status, 200, path);
    assert.ok(sessions(userId).every((s) => s.last_used_at === old), `${path}: a refresh is not a person using Vantage`);
    assert.equal((await get(token, path)).status, 200);
    assert.ok(sessions(userId).some((s) => s.last_used_at > old), `${path}: the person's own read is`);
  }

  // Step-up lapsed: the server refuses either read the same way, writes no denial, and the person confirms in the page.
  const before = denials();
  app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL WHERE user_id IN (?, ?)').run(op.id, org.admin!.id);
  for (const [token, path] of [[op.token, '/api/platform/home'], [org.admin!.token, '/api/orgs/G8/home']] as const) {
    for (const headers of [BACKGROUND, undefined]) {
      const res = await get(token, path, headers);
      assert.equal(res.status, 403, path);
      assert.equal(res.body.code, 'sudo_required', path);
    }
  }
  assert.equal(denials(), before, 'asking to confirm is not a refusal');
  app.ctx.db.prepare('UPDATE sessions SET sudo_until = ? WHERE user_id IN (?, ?)').run(new Date(Date.now() + 10 * 60_000).toISOString(), op.id, org.admin!.id);
});

test("each Unit Instance's tile counts its own people, files and jobs, never another's", async () => {
  // Evidence in G8, from the Marine; one file in G1 that no G8 count may take.
  const mine = await post(marine.token, '/api/records/activities', { title: 'Reconciled the travel claims', visibility: 'unit', date: today() });
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
  assert.equal((await attach(marine.token, mine.body.id, 'loa.pdf', PDF('g8 marine'))).status, 201);
  const theirs = await post(g1lead.token, '/api/records/activities', { title: 'Closed out the G-1 audit', visibility: 'unit', date: today() });
  assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
  assert.equal((await attach(g1lead.token, theirs.body.id, 'g1.pdf', PDF('g1 lead, a file of some length to tell it apart'))).status, 201);
  // A locked account, and one person last active long ago.
  app.ctx.db.prepare('UPDATE users SET locked_until = ? WHERE id = ?').run(new Date(Date.now() + 15 * 60_000).toISOString(), marine.id);
  app.ctx.db.prepare('UPDATE sessions SET last_used_at = ? WHERE user_id = ?').run(new Date(Date.now() - (ACTIVE_NOW_MINUTES + 5) * 60_000).toISOString(), org.records!.id);
  // A session used a moment ago but past its absolute end is over, whatever its idle end says.
  const past = 'home-test-past-absolute';
  app.ctx.db.prepare('INSERT INTO sessions (id, user_id, created_at, last_used_at, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(past, org.records!.id, new Date(Date.now() - 13 * 3600_000).toISOString(), new Date().toISOString(), new Date(Date.now() + 3600_000).toISOString(), new Date(Date.now() - 60_000).toISOString());

  const tiles = (await get(op.token, '/api/platform/home')).body.instances as Array<Record<string, any>>;
  const g8 = tiles.find((t) => t.id === 'G8')!; const g1 = tiles.find((t) => t.id === 'G1')!;
  const bytes = (orgId: string) => ({ ...(app.ctx.db.prepare('SELECT COUNT(*) AS files, COALESCE(SUM(a.size_bytes), 0) AS bytes FROM attachments a JOIN units u ON u.id = a.unit_id WHERE u.org_id = ?').get(orgId) as object) });
  assert.deepEqual(g8.storage.evidence, bytes('G8'));
  assert.deepEqual(g1.storage.evidence, bytes('G1'));
  assert.equal(g1.storage.evidence.files, 1);
  assert.equal(g8.storage.bytes, g8.storage.evidence.bytes + g8.storage.sources.bytes + g8.storage.messages.bytes);

  // People as the Overview counts them; active now is a session used in the last quarter hour.
  const overview = (await get(op.token, '/api/orgs/G8/overview')).body;
  assert.equal(g8.users.members, overview.counts.members);
  assert.equal(g8.users.locked, 1);
  const activeNow = count(`SELECT COUNT(DISTINCT s.user_id) AS n FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE u.active = 1 AND s.last_used_at >= ? AND s.expires_at > ? AND s.absolute_expires_at > ? AND s.user_id IN (SELECT um.user_id FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE un.org_id = 'G8')`,
  new Date(Date.now() - ACTIVE_NOW_MINUTES * 60_000).toISOString(), new Date().toISOString(), new Date().toISOString());
  assert.equal(g8.users.activeNow, activeNow, 'a session past its absolute end is not someone active now');
  assert.ok(g8.users.activeNow < g8.users.members, 'the one last active long ago is not active now');
  assert.equal(g8.leads, 1); assert.equal(g1.leads, 1);
  assert.equal(g8.jobs.feed, null, 'no feed loaded yet');

  // The same tile on the Unit Manager home.
  const home = (await get(org.admin!.token, '/api/orgs/G8/home')).body;
  assert.deepEqual(home.tile.storage, g8.storage);
  assert.deepEqual(home.tile.users, g8.users);
  app.ctx.db.prepare('UPDATE users SET locked_until = NULL WHERE id = ?').run(marine.id);
  app.ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(past);
});

test('"Waiting on you" follows the permissions the reader holds, in the Unit Instance they read', async () => {
  type Item = { id: string; tone: string; count: number | null; title: string; detail: string; until?: string; section?: string; app?: string };
  const waiting = async (token: string, path = '/api/orgs/G8/home') => ((await get(token, path)).body.waiting as Item[]);
  const ids = async (token: string, path?: string) => (await waiting(token, path)).map((w) => w.id).sort();

  // Vantage support asks to look inside G8: the Lead Unit Manager answers it; nobody else in G8 is asked.
  const asked = await post(staff.support!.token, '/api/platform/access', { org_id: 'G8', reason: 'Ticket 77: the G8 totals look wrong', minutes: 60 });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  app.ctx.db.prepare('UPDATE users SET locked_until = ? WHERE id = ?').run(new Date(Date.now() + 15 * 60_000).toISOString(), marine.id);
  const lead = await waiting(op.token);
  const ask = lead.find((w) => w.id === 'access_asked');
  assert.equal(ask?.count, 1); assert.equal(ask?.tone, 'warn'); assert.equal(ask?.section, 'access');
  assert.equal(lead.find((w) => w.id === 'leads')!.count, 1, 'one Lead Unit Manager: a second covers leave');
  assert.ok((await ids(op.token)).includes('locked'));
  assert.ok((await ids(org.admin!.token)).includes('locked'), 'a Unit Manager manages members');
  for (const role of ['admin', 'records', 'auditor'] as const) {
    const mine = await ids(org[role]!.token);
    assert.ok(!mine.includes('access_asked'), `${role}: only a Lead Unit Manager answers Vantage support`);
    assert.ok(!mine.includes('leads'), `${role}: only a Lead Unit Manager names another`);
  }
  for (const role of ['records', 'auditor'] as const) assert.ok(!(await ids(org[role]!.token)).includes('locked'), `${role} manages no members`);
  // The one who asked sees it waiting on the Unit Instance; another Vantage Administrator does not.
  assert.ok((await ids(staff.support!.token, '/api/platform/home')).includes('access_asked'));
  assert.ok(!(await ids(staff.admin!.token, '/api/platform/home')).includes('access_asked'));

  // Once approved, the look is open: the Lead Unit Manager and the auditor see it, with when it ends.
  const approved = await post(op.token, `/api/orgs/G8/access/${asked.body.id}/approve`, { note: 'Look at September only.' });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  for (const token of [op.token, org.auditor!.token]) {
    const open = (await waiting(token)).find((w) => w.id === 'access_open');
    assert.ok(open && typeof open.until === 'string' && Date.parse(open.until) > Date.now(), 'a look in progress, with its end');
  }
  assert.ok((await ids(staff.support!.token, '/api/platform/home')).includes('access_open'));

  // Never the reader's own request, which they may not answer, nor one that lapsed unanswered.
  const own = await post(op.token, '/api/platform/access', { org_id: 'G8', reason: 'Checking the G8 totals myself', minutes: 60 });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  assert.equal(own.body.status, 'pending');
  assert.ok(!(await ids(op.token)).includes('access_asked'), 'not their own request');
  assert.equal((await post(op.token, `/api/orgs/G8/access/${own.body.id}/approve`, {})).body.code, 'self_approval', 'which they may not approve');
  const old = await post(staff.admin!.token, '/api/platform/access', { org_id: 'G8', reason: 'Ticket 79: the September totals', minutes: 60 });
  assert.equal(old.status, 201, JSON.stringify(old.body));
  assert.equal((await waiting(op.token)).find((w) => w.id === 'access_asked')?.count, 1, 'the other request, not their own');
  app.ctx.db.prepare('UPDATE access_grants SET requested_at = ? WHERE id = ?').run(new Date(Date.now() - 25 * 3600_000).toISOString(), old.body.id);
  assert.ok(!(await ids(op.token)).includes('access_asked'), 'a request older than a day has lapsed');
  app.ctx.db.prepare("UPDATE access_grants SET status = 'withdrawn' WHERE id IN (?, ?)").run(own.body.id, old.body.id);

  // A Unit Instance with nobody to lead it waits on the staff who name Lead Unit Managers, and is flagged on its tile.
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'MARFORRES G-4', code: 'G4' })).status, 201);
  const home = (await get(staff.admin!.token, '/api/platform/home')).body;
  assert.equal(home.waiting.find((w: Item) => w.id === 'leaderless')?.count, 1);
  assert.ok(home.instances.find((t: { id: string }) => t.id === 'G4').health.alerts.some((a: { id: string }) => a.id === 'leaders'));
  assert.ok(!(await ids(staff.support!.token, '/api/platform/home')).includes('leaderless'), 'support names no Lead Unit Managers');

  // A credential change waits for a second member of staff, never for the one who asked.
  // One that needs a second person: an account that holds authority, as the Unit Manager does.
  const requested = await post(staff.support!.token, `/api/platform/accounts/${org.admin!.id}/credential-approvals`, { action: 'temporary_password', reason: 'Ticket 78: locked out before the deadline' });
  assert.equal(requested.status, 201, JSON.stringify(requested.body));
  assert.ok((await ids(staff.admin!.token, '/api/platform/home')).includes('approvals'));
  assert.ok(!(await ids(staff.support!.token, '/api/platform/home')).includes('approvals'), 'not your own request');
  assert.ok(!(await ids(staff.auditor!.token, '/api/platform/home')).includes('approvals'), 'an auditor answers none');

  // A support request that belongs to no Unit Instance waits on Vantage support, never on the one who raised it.
  const support = async (token: string) => (await waiting(token, '/api/platform/home')).find((w) => w.id === 'support')?.count ?? 0;
  const [lead0, raiser0] = [await support(op.token), await support(staff.support!.token)];
  const raised = await post(staff.support!.token, '/api/support/tickets', { subject: 'The export stalls', body: 'The September export never finishes.' });
  assert.equal(raised.status, 201, JSON.stringify(raised.body));
  assert.equal(raised.body.unit_id, null);
  assert.equal(await support(op.token), lead0 + 1, 'another member of Vantage support is asked');
  assert.equal(await support(staff.support!.token), raiser0, 'not the one who raised it');
  // One raised by somebody who could not sign in belongs to nobody on staff, so it waits on all of Vantage support.
  const signedOut = await app.call('POST', '/api/public-support/tickets', { headers: { 'x-vantage-client': '1' }, body: { subject: 'Cannot sign in', body: 'The reset mail never arrives.', category: 'sign_in', requester_email: 'locked@example.mil' } });
  assert.equal(signedOut.status, 201, JSON.stringify(signedOut.body));
  assert.equal(await support(op.token), lead0 + 2, 'one raised while signed out counts');
  assert.equal(await support(staff.support!.token), raiser0 + 1, 'for the one who raised another too');

  // Every item opens a section its reader can see.
  for (const w of [...await waiting(op.token), ...await waiting(org.auditor!.token)]) assert.ok(!w.section || ['people', 'units', 'personnel', 'access'].includes(w.section), w.id);
  app.ctx.db.prepare('UPDATE users SET locked_until = NULL WHERE id = ?').run(marine.id);
});

test('upgrades to review are those Instance operations lists, where each is marked reviewed', async () => {
  const kept = (app.ctx.db.prepare("SELECT value FROM meta WHERE key = 'upgrade_history'").get() as { value: string } | undefined)?.value ?? null;
  const upgrade = (n: number, status: UpgradeRecord['status']): UpgradeRecord => ({
    id: `home-${n}`, at: new Date(Date.now() - (100 - n) * 60_000).toISOString(), kind: 'schema', version: 'test', schema: { from: n, to: n + 1 },
    status, ms: 1, migrations: [n + 1], service: status === 'verified' ? [] : [{ table: 'activities', before: 2, after: 1 }], instances: [], checked: 1, audited: true,
  });
  const review = async () => ((await get(op.token, '/api/platform/home')).body.waiting as Array<{ id: string; count: number }>).find((w) => w.id === 'upgrades')?.count ?? 0;
  try {
    // One that lost rows, then more verified ones than the page lists: it is off the page, so nothing waits.
    recordUpgrade(app.ctx.db, upgrade(0, 'changed'));
    for (let n = 1; n <= UPGRADES_LISTED; n += 1) recordUpgrade(app.ctx.db, upgrade(n, 'verified'));
    const listed = (await get(op.token, '/api/platform/instances/operations')).body.service.upgrades as Array<{ id: string }>;
    assert.equal(listed.length, UPGRADES_LISTED);
    assert.ok(!listed.some((u) => u.id === 'home-0'));
    assert.equal(await review(), 0);
    // A new one that lost rows is listed, and waits until it is reviewed.
    recordUpgrade(app.ctx.db, upgrade(UPGRADES_LISTED + 1, 'changed'));
    assert.equal(await review(), 1);
    assert.equal((await get(staff.support!.token, '/api/platform/home')).body.waiting.find((w: { id: string }) => w.id === 'upgrades'), undefined, 'support reviews no upgrades');
  } finally {
    if (kept === null) app.ctx.db.prepare("DELETE FROM meta WHERE key = 'upgrade_history'").run();
    else app.ctx.db.prepare("UPDATE meta SET value = ? WHERE key = 'upgrade_history'").run(kept);
  }
});

test('no console tile shows what a Unit Instance keeps', async () => {
  const shared = await post(marine.token, '/api/records/activities', { title: `Reconciled ${MARKER} accounts`, notes: `Private notes ${MARKER}`, visibility: 'unit', date: today() });
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  await post(marine.token, '/api/records/activities', { title: `My own ${MARKER}`, visibility: 'private', date: today() });
  assert.equal((await attach(marine.token, shared.body.id, `${MARKER}.pdf`, PDF(MARKER))).status, 201);
  const file = { name: `${MARKER} funds.csv`, type: 'text/csv', content: Buffer.from(`Document,Amount\n${MARKER},1.00\n`).toString('base64') };
  const sent = await post(op.token, '/api/org/units/G8/message', { subject: `About ${MARKER}`, body: `The ${MARKER} figures are attached.`, files: [file], confirmFiles: true });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.files, 1);

  const reads: Array<[string, string]> = [[op.token, '/api/platform/home'], [staff.support!.token, '/api/platform/home'], [op.token, '/api/orgs/G8/home'], [org.admin!.token, '/api/orgs/G8/home'], [org.auditor!.token, '/api/orgs/G8/home']];
  for (const [token, path] of reads) {
    const res = await get(token, path);
    assert.equal(res.status, 200, path);
    assert.ok(!res.text.includes(MARKER), `${path} shows nothing a Unit Instance keeps`);
  }
  // The files are counted, by size.
  const tile = (await get(op.token, '/api/orgs/G8/home')).body.tile;
  assert.ok(tile.storage.messages.files >= 1 && tile.storage.messages.bytes > 0);

  // The label a Unit Manager gives a feed load stays in the Unit Instance: staff see when it loaded, never what it was called.
  const roster = 'DoD ID,Last,First,MI,Grade,PMOS,EAS,RUC,Status\n1112223334,Okafor,Dana,,Cpl,3451,2027-06-30,G8,Active';
  const synced = await app.call('POST', `/api/orgs/G8/personnel/sync?source=${MARKER}&apply=1`, { token: op.token, raw: Buffer.from(roster), headers: { 'content-type': 'text/plain' } });
  assert.equal(synced.status, 200, JSON.stringify(synced.body));
  for (const token of [op.token, staff.support!.token, staff.auditor!.token]) {
    const res = await get(token, '/api/platform/home');
    assert.ok(!res.text.includes(MARKER), 'no staff home names a feed load');
    assert.ok(Date.parse(res.body.instances.find((t: { id: string }) => t.id === 'G8').jobs.feed.at) > 0, 'only when it loaded');
  }
  const home = (await get(org.admin!.token, '/api/orgs/G8/home')).body;
  assert.ok(!JSON.stringify(home.tile).includes(MARKER));
  assert.ok(!(home.waiting as Array<{ id: string }>).some((w) => w.id === 'feed_never'));
  assert.equal(home.overview.lastSync.source, MARKER, 'its own Overview names its own load, as before');
});

test("the homes' reads name only tables of counts, sizes and dates, and never a column anyone writes in", () => {
  const source = readFileSync(join(import.meta.dirname, '../../server/services/consoleHome.ts'), 'utf8');
  // Every query is passed to prepare() or to one(), the count helper.
  const sql = [...source.matchAll(/\b(?:prepare|one)\(\s*(["'`])([\s\S]*?)\1/g)].map((m) => m[2]);
  const selects = (text: string) => (text.match(/\bSELECT\b/g) ?? []).length;
  assert.equal(sql.reduce((n, q) => n + selects(q), 0), selects(source), 'every SELECT is in a query found');
  assert.ok(sql.length >= 14, `every query is found (${sql.length})`);
  const tables = new Set(sql.flatMap((q) => [...q.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/g)].map((m) => m[1])));
  const allowed = new Set(['m', 'unit_members', 'units', 'users', 'sessions', 'org_roles', 'attachments', 'source_files', 'team_message_files', 'personnel_sync_runs', 'disposition_runs', 'access_grants', 'credential_approvals', 'limit_approvals', 'platform_roles', 'support_tickets']);
  for (const t of tables) assert.ok(allowed.has(t), `${t} is not a table the home reads`);
  for (const q of sql) assert.doesNotMatch(q, /\b(content|original_name|filename|subject|body|title|notes|description|reason|detail|decision_note|mime_type|sha256|source)\b/, q);
});

test('each console keeps its own layout, checked, saved to the account, kept across sign-out, and Today keeps its own', async () => {
  const person = await app.register('homelayout');
  await enroll(app, op.token, 'G8', person.id);
  let token = await login('homelayout');
  const todayLayout = { hidden: ['streak'], order: ['week', 'streak'] };
  assert.equal((await put(token, '/api/me/prefs', { dashboardLayout: todayLayout })).status, 200);

  const saved = await put(token, '/api/me/prefs', {
    adminHome: { order: ['jobs', 'health', 'jobs'], hidden: ['email'], pinned: [instanceTileId('G8'), 'waiting'] },
    consoleHome: { order: ['waiting', 'instance'], hidden: [], pinned: ['records'] },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.adminHome.order, ['jobs', 'health'], 'a tile once');

  for (const bad of [
    { adminHome: { order: ['<script>'], hidden: [], pinned: [] } },
    { adminHome: { order: [], hidden: [], pinned: ['a b'] } },
    { consoleHome: { order: Array.from({ length: 41 }, (_, i) => `t${i}`), hidden: [], pinned: [] } },
    { consoleHome: { order: [], hidden: [] } },
    { consoleHome: { order: [], hidden: [], pinned: ['x'.repeat(81)] } },
  ]) assert.equal((await put(token, '/api/me/prefs', bad)).status, 400, JSON.stringify(bad).slice(0, 60));

  // Sign out, sign in: both homes as they were left, and Today's layout untouched.
  assert.equal((await post(token, '/api/auth/logout')).status, 200);
  token = await login('homelayout');
  const prefs = (await get(token, '/api/me')).body.prefs;
  assert.deepEqual(prefs.adminHome, { order: ['jobs', 'health'], hidden: ['email'], pinned: ['instance:G8', 'waiting'] });
  assert.deepEqual(prefs.consoleHome, { order: ['waiting', 'instance'], hidden: [], pinned: ['records'] });
  assert.deepEqual(prefs.dashboardLayout, todayLayout);
});
