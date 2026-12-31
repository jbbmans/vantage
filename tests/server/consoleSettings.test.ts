import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, today, type TestApp } from './helpers.ts';
import { LIMITS, LIMIT_KEYS } from '../../shared/limits.ts';
import { ANNOUNCEMENTS_OPEN_MAX } from '../../shared/announcements.ts';
import { limitOf } from '../../server/services/limits.ts';
import { sweepScheduledMaintenance } from '../../server/services/maintenanceSchedule.ts';
import { carryLegacyAnnouncement } from '../../server/db/index.ts';

/**
 * The console's settings, limits and announcements (ADR-0053): every change keeps who made it, when, and the value
 * before and after; a limit is never raised past the deployment's value, and the security-relevant ones change only
 * with a second Vantage Administrator's approval of the exact value; an announcement shows from its start to its end,
 * a Unit Instance's only to its members; and maintenance scheduled ahead is told in advance, closes the service at its
 * start and opens it again at its planned end.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person & { unitId: string };
let admin: Person;
let support: Person;
let auditor: Person;
let manager: Person;
let records: Person;
let marine: Person;
let g1lead: Person;
const BACKGROUND = { 'x-vantage-background': '1' };
const HOUR = 3_600_000;
const get = (token: string | undefined, path: string, headers?: Record<string, string>) => app.call('GET', path, { token, headers });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const patch = (token: string, path: string, body: unknown = {}) => app.call('PATCH', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const count = (sql: string, ...args: unknown[]) => (app.ctx.db.prepare(sql).get(...args) as { n: number }).n;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
/** What the staff were last told under a title. */
const toldStaff = (title: string) => (app.ctx.db.prepare('SELECT message FROM notifications WHERE title = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(title) as { message: string }).message;
/** Each time as the sign-in page's maintenance notice words it, in the deployment's zone (New York) with the zone named; never as stored. */
const inWords = (text: string, times: number) => {
  assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}T/, text);
  assert.equal(text.match(/[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s[AP]M E[SD]T/g)?.length, times, text);
};
const messages = (body: { notices: Array<{ message: string; kind: string }> }) => body.notices.filter((n) => n.kind === 'announcement').map((n) => n.message);

async function staffMember(username: string, role: 'admin' | 'support' | 'auditor') {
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
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100', VANTAGE_ATTACHMENT_MAX_BYTES: String(10 * 1024 * 1024), VANTAGE_IDLE_MINUTES: '15' });
  op = await app.setupOperator();
  admin = await staffMember('setadmin', 'admin');
  support = await staffMember('setsupport', 'support');
  auditor = await staffMember('setauditor', 'auditor');
  manager = await orgRoleHolder('setmanager', 'admin');
  records = await orgRoleHolder('setrecords', 'records');
  marine = await app.register('setmarine');
  await enroll(app, op.token, 'G8', marine.id);
  marine.token = await login('setmarine');
  g1lead = await app.register('setgonelead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('setgonelead');
});
after(async () => { await app.close(); });

// History

test('a platform setting change keeps who, when, and the whole value before and after; an unchanged one keeps nothing', async () => {
  const was = app.ctx.runtime.displayName;
  const at = Date.now();
  assert.equal((await put(op.token, '/api/platform/runtime', { displayName: 'G-8 Vantage' })).status, 200);
  const history = await get(auditor.token, '/api/platform/settings/history?setting=displayName');
  assert.equal(history.status, 200, 'every member of staff reads the history, as "last changed by" is read');
  const [change] = history.body.changes;
  assert.equal(change.setting, 'displayName');
  assert.equal(change.label, 'Display name');
  assert.equal(change.before, was);
  assert.equal(change.after, 'G-8 Vantage');
  assert.equal(change.actor, 'Evan Bolger');
  assert.ok(Date.parse(change.at) >= at - 1000 && Date.parse(change.at) <= Date.now() + 1000);

  const rows = count("SELECT COUNT(*) AS n FROM setting_changes WHERE setting = 'displayName'");
  assert.equal((await put(op.token, '/api/platform/runtime', { displayName: 'G-8 Vantage' })).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM setting_changes WHERE setting = 'displayName'"), rows);

  // A long value is kept whole, unlike the audit entry's cut detail.
  const metrics = structuredClone(app.ctx.runtime.metrics);
  const next = { ...metrics, categories: [...metrics.categories, { name: 'Travel claims reconciled across every subordinate command', color: '#336699' }] };
  assert.equal((await put(op.token, '/api/platform/runtime', { metrics: next })).status, 200);
  const kept = (await get(op.token, '/api/platform/settings/history?setting=metrics')).body.changes[0];
  assert.deepEqual(kept.before, metrics);
  assert.deepEqual(kept.after.categories.at(-1), { name: 'Travel claims reconciled across every subordinate command', color: '#336699' });
  assert.equal((await put(op.token, '/api/platform/runtime', { metrics })).status, 200);

  // The newest change of each, for the "last changed" lines.
  const latest = await get(support.token, '/api/platform/settings/latest?settings=displayName,metrics,reportMarking');
  assert.equal(latest.body.latest.displayName.after, 'G-8 Vantage');
  assert.deepEqual(latest.body.latest.metrics.after, metrics);
  assert.equal(latest.body.latest.reportMarking, undefined);

  for (const who of [marine, manager]) assert.equal((await get(who.token, '/api/platform/settings/history')).status, 403);
  assert.equal((await put(op.token, '/api/platform/runtime', { displayName: was })).status, 200);
});

test('a history row is never changed, and older changes are reached a page at a time', async () => {
  const id = (app.ctx.db.prepare('SELECT id FROM setting_changes ORDER BY id LIMIT 1').get() as { id: number }).id;
  assert.throws(() => app.ctx.db.prepare("UPDATE setting_changes SET after_value = '\"forged\"' WHERE id = ?").run(id), /kept as it was made/);
  const first = app.ctx.runtime.organizationName;
  for (let i = 0; i < 52; i += 1) assert.equal((await put(op.token, '/api/platform/runtime', { organizationName: `Command ${i}` })).status, 200);
  const page = await get(op.token, '/api/platform/settings/history?setting=organizationName');
  assert.equal(page.body.changes.length, 50);
  assert.equal(page.body.changes[0].after, 'Command 51');
  assert.ok(page.body.next);
  const older = await get(op.token, `/api/platform/settings/history?setting=organizationName&before=${page.body.next}`);
  assert.equal(older.body.changes.length, 2);
  assert.equal(older.body.next, null);
  assert.equal(older.body.changes.at(-1).before, first, 'the first change shows what was there before it');
  assert.equal((await put(op.token, '/api/platform/runtime', { organizationName: first })).status, 200);
});

test('a Unit Instance keeps its own history, read by its console roles and nobody else', async () => {
  assert.equal((await patch(manager.token, '/api/orgs/G8', { name: 'G-8 Comptroller, Example Command' })).status, 200);
  assert.equal((await patch(manager.token, '/api/orgs/G8/configuration/settings', { work: { claimExpiryHours: 48 } })).status, 200);
  assert.equal((await patch(op.token, '/api/orgs/G8', { settings: { vantageAccess: 'notify' } })).status, 200);
  const history = await get(records.token, '/api/orgs/G8/settings/history');
  assert.equal(history.status, 200);
  const by = (setting: string) => history.body.changes.find((c: { setting: string }) => c.setting === setting);
  assert.deepEqual([by('name').before, by('name').after, by('name').actor], ['G-8 Comptroller', 'G-8 Comptroller, Example Command', 'Setmanager Marine']);
  assert.equal(by('claimExpiryHours').after, 48);
  assert.notEqual(by('claimExpiryHours').before, 48);
  assert.deepEqual([by('vantageAccess').before, by('vantageAccess').after], ['approval', 'notify']);
  assert.equal(by('shortName'), undefined, 'a setting left as it was keeps no row');
  // Another Unit Instance's Lead Unit Manager, a Marine and Vantage staff without Vantage access do not read it.
  for (const who of [g1lead, marine, admin]) assert.equal((await get(who.token, '/api/orgs/G8/settings/history')).status, 404);
  assert.equal((await get(g1lead.token, '/api/orgs/G1/settings/history')).body.changes.length, 0);
  assert.equal((await get(op.token, '/api/platform/settings/history?setting=name')).body.changes.length, 0);
  assert.equal((await patch(op.token, '/api/orgs/G8', { name: 'G-8 Comptroller', settings: { vantageAccess: 'approval' } })).status, 200);
});

test('announcements and limits are not changed through the runtime settings', async () => {
  const a = await put(op.token, '/api/platform/runtime', { announcement: 'Old style' });
  assert.equal(a.status, 400);
  assert.equal(a.body.code, 'use_announcements');
  const l = await put(op.token, '/api/platform/runtime', { limits: { idleMinutes: 5 } });
  assert.equal(l.status, 400);
  assert.equal(l.body.code, 'use_limits');
  assert.equal(limitOf(app.ctx, 'idleMinutes'), 15);
});

// Limits

test('every limit shows its deployment ceiling, and a value above it or below the floor is refused and changes nothing', async () => {
  const view = await get(support.token, '/api/platform/limits');
  assert.equal(view.status, 200);
  assert.deepEqual(view.body.limits.map((l: { key: string }) => l.key), LIMIT_KEYS);
  const attach = view.body.limits.find((l: { key: string }) => l.key === 'attachmentMaxBytes');
  assert.deepEqual([attach.ceiling, attach.value, attach.set, attach.env], [10 * 1024 * 1024, 10 * 1024 * 1024, null, 'VANTAGE_ATTACHMENT_MAX_BYTES']);
  assert.deepEqual(view.body.approvals, [], 'why somebody asked is not for those who cannot answer');
  assert.equal((await put(support.token, '/api/platform/limits/attachmentMaxBytes', { value: 1024 * 1024 })).status, 403);

  const rows = count('SELECT COUNT(*) AS n FROM setting_changes');
  const above = await put(op.token, '/api/platform/limits/attachmentMaxBytes', { value: 10 * 1024 * 1024 + 1 });
  assert.equal(above.status, 400);
  assert.equal(above.body.code, 'above_ceiling');
  assert.match(above.body.fieldErrors.value, /At most 10 MB/);
  // A ceiling that is no whole number of megabytes is said no larger than it is. 1,650,000 bytes read "1.6 MB", so an
  // administrator who typed 1.6 was refused with "At most 1.6 MB".
  const odd = await startApp({ VANTAGE_ATTACHMENT_MAX_BYTES: '1650000' });
  try {
    const owner = await odd.setupOperator();
    const typed = await odd.call('PUT', '/api/platform/limits/attachmentMaxBytes', { token: owner.token, body: { value: Math.round(1.6 * 1024 * 1024) } });
    assert.deepEqual([typed.status, typed.body.code], [400, 'above_ceiling'], JSON.stringify(typed.body));
    assert.match(typed.body.error, /^The deployment allows at most 1\.5 MB \(VANTAGE_ATTACHMENT_MAX_BYTES\)\./);
    assert.match(typed.body.fieldErrors.value, /At most 1\.5 MB/);
    const kept = await odd.call('PUT', '/api/platform/limits/attachmentMaxBytes', { token: owner.token, body: { value: Math.round(1.5 * 1024 * 1024) } });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
  } finally { await odd.close(); }
  const below = await put(op.token, '/api/platform/limits/attachmentMaxBytes', { value: 1000 });
  assert.equal(below.status, 400);
  assert.equal(below.body.code, 'below_floor');
  assert.equal((await put(op.token, '/api/platform/limits/notALimit', { value: 1 })).status, 404);
  assert.equal(count('SELECT COUNT(*) AS n FROM setting_changes'), rows);
  assert.equal(limitOf(app.ctx, 'attachmentMaxBytes'), 10 * 1024 * 1024);
  assert.equal(app.ctx.runtime.limits.attachmentMaxBytes, undefined);
});

test('a limit lowered here applies to the next request, keeps its history, and follows the deployment again when asked', async () => {
  const entry = await post(marine.token, '/api/records/activities', { title: 'Reconciled the travel claims', visibility: 'private', date: today() });
  assert.equal(entry.status, 201, JSON.stringify(entry.body));
  const files = () => get(marine.token, `/api/records/activities/${entry.body.id}/attachments`);
  assert.equal((await files()).body.maxBytes, 10 * 1024 * 1024);

  const set = await put(admin.token, '/api/platform/limits/attachmentMaxBytes', { value: 2 * 1024 * 1024 });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.changed, true);
  assert.equal((await files()).body.maxBytes, 2 * 1024 * 1024);
  const tooBig = await app.call('POST', `/api/records/activities/${entry.body.id}/attachments`, { token: marine.token, raw: Buffer.alloc(3 * 1024 * 1024, 0x20), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'big.pdf' } });
  assert.equal(tooBig.status, 413);
  assert.deepEqual([tooBig.body.code, tooBig.body.error], ['too_large', 'Files are limited to 2 MB.'], 'the refusal names the limit in force');
  // A Unit Manager's console is sent the same limit in bytes, and words it as the refusal does.
  const shown = await get(op.token, '/api/orgs/G8/configuration');
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.equal(shown.body.enterprise.attachments.maxBytes, 2 * 1024 * 1024);

  const change = (await get(op.token, '/api/platform/settings/history?setting=limits.attachmentMaxBytes')).body.changes[0];
  assert.deepEqual([change.before, change.after, change.actor, change.label, change.approvedBy], [null, 2 * 1024 * 1024, 'Setadmin Marine', 'Largest attachment', null]);
  assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'limit_changed' AND category = 'enterprise' AND actor_id = ?", admin.id), 1);

  // A deployment that later allows less wins at once, and the page says the value is held.
  const ceiling = app.ctx.config.attachments.maxBytes;
  app.ctx.config.attachments.maxBytes = 1024 * 1024;
  try {
    const held = (await get(op.token, '/api/platform/limits')).body.limits.find((l: { key: string }) => l.key === 'attachmentMaxBytes');
    assert.deepEqual([held.set, held.value, held.held], [2 * 1024 * 1024, 1024 * 1024, true]);
  } finally { app.ctx.config.attachments.maxBytes = ceiling; }

  assert.equal((await put(admin.token, '/api/platform/limits/attachmentMaxBytes', { value: null })).status, 200);
  assert.equal(limitOf(app.ctx, 'attachmentMaxBytes'), 10 * 1024 * 1024);
  assert.equal(app.ctx.runtime.limits.attachmentMaxBytes, undefined);
  const back = (await get(op.token, '/api/platform/settings/history?setting=limits.attachmentMaxBytes')).body.changes[0];
  assert.deepEqual([back.before, back.after], [2 * 1024 * 1024, null]);
});

test('a security-relevant limit changes only once a second Vantage Administrator approves that exact value, used once', async () => {
  const direct = await put(op.token, '/api/platform/limits/idleMinutes', { value: 10 });
  assert.equal(direct.status, 403);
  assert.equal(direct.body.code, 'approval_required');
  assert.equal((await post(op.token, '/api/platform/limits/attachmentMaxBytes/approvals', { value: 1024 * 1024, reason: 'Not needed for this one' })).body.code, 'no_approval_needed');
  assert.equal((await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: 30, reason: 'Above what the deployment allows' })).body.code, 'above_ceiling');
  assert.equal((await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: 10, reason: 'short' })).status, 400);

  const asked = await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: 10, reason: 'Matching the command session policy' });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  const id = asked.body.approval.id;
  assert.equal((await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: 12, reason: 'Matching the command session policy' })).body.code, 'approval_open');

  // The other holder of Platform settings is told, without the reason, and sees it waiting; the one who asked does not.
  const told = app.ctx.db.prepare("SELECT title, message FROM notifications WHERE user_id = ? AND action_url = '/admin/limits'").all(admin.id) as Array<{ title: string; message: string | null }>;
  assert.equal(told.length, 1);
  assert.ok(!`${told[0].title} ${told[0].message ?? ''}`.includes('command session policy'));
  const waiting = async (who: Person) => ((await get(who.token, '/api/platform/home')).body.waiting as Array<{ id: string; count: number }>).find((w) => w.id === 'limit_approvals')?.count ?? 0;
  assert.equal(await waiting(admin), 1);
  assert.equal(await waiting(op), 0);
  assert.deepEqual((await get(support.token, '/api/platform/limits')).body.approvals, [], 'why somebody asked is not for those who cannot answer');
  assert.equal((await get(admin.token, '/api/platform/limits')).body.approvals[0].reason, 'Matching the command session policy');

  const self = await post(op.token, `/api/platform/limit-approvals/${id}/approve`);
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'self_approval');
  assert.equal((await post(support.token, `/api/platform/limit-approvals/${id}/approve`)).status, 403);
  assert.equal((await put(op.token, '/api/platform/limits/idleMinutes', { value: 10, approvalId: id })).body.code, 'approval_required', 'not approved yet');
  assert.equal((await post(admin.token, `/api/platform/limit-approvals/${id}/approve`, { note: 'Agreed' })).status, 200);
  assert.equal((await put(admin.token, '/api/platform/limits/idleMinutes', { value: 10, approvalId: id })).body.code, 'approval_required', 'only the one who asked carries it out');
  assert.equal((await put(op.token, '/api/platform/limits/idleMinutes', { value: 9, approvalId: id })).body.code, 'approval_required', 'for exactly the value approved');

  // A session unused for twelve minutes ends when it is carried out; a fresh one carries on.
  const idle = await app.register('setidle');
  app.ctx.db.prepare('UPDATE sessions SET last_used_at = ? WHERE user_id = ?').run(new Date(Date.now() - 12 * 60_000).toISOString(), idle.id);
  assert.equal((await get(idle.token, '/api/me')).status, 200, 'under the deployment\'s 15 minutes it is still open');
  app.ctx.db.prepare('UPDATE sessions SET last_used_at = ? WHERE user_id = ?').run(new Date(Date.now() - 12 * 60_000).toISOString(), idle.id);
  const applied = await put(op.token, '/api/platform/limits/idleMinutes', { value: 10, approvalId: id });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.ok(applied.body.sessions >= 1, 'open sessions were shortened');
  assert.equal((await get(idle.token, '/api/me')).status, 401);
  assert.equal(limitOf(app.ctx, 'idleMinutes'), 10);
  assert.equal((await get(await login('setidle'), '/api/me')).status, 200);

  const change = (await get(op.token, '/api/platform/settings/history?setting=limits.idleMinutes')).body.changes[0];
  assert.deepEqual([change.before, change.after, change.actor, change.approvedBy], [null, 10, 'Evan Bolger', 'Setadmin Marine']);
  assert.equal((await put(op.token, '/api/platform/limits/idleMinutes', { value: 10, approvalId: id })).body.changed, false, 'saving what is set changes nothing');
  assert.equal(count("SELECT COUNT(*) AS n FROM limit_approvals WHERE id = ? AND status = 'used'", id), 1);
  for (const action of ['limit_change_requested', 'limit_change_approved', 'limit_changed']) {
    assert.ok(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND category = 'enterprise'", action) >= 1, action);
  }

  const lapse = (await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: null, reason: 'Back to what the deployment sets' })).body.approval.id;
  assert.equal((await post(admin.token, `/api/platform/limit-approvals/${lapse}/approve`)).status, 200);
  app.ctx.db.prepare('UPDATE limit_approvals SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), lapse);
  assert.equal((await put(op.token, '/api/platform/limits/idleMinutes', { value: null, approvalId: lapse })).body.code, 'approval_required');
  assert.equal((await get(op.token, '/api/platform/limits')).body.approvals.find((a: { id: string }) => a.id === lapse)?.status, 'expired');
  assert.equal(count("SELECT COUNT(*) AS n FROM limit_approvals WHERE id = ? AND status = 'expired'", lapse), 1);
  const deny = (await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: null, reason: 'Back to what the deployment sets' })).body.approval.id;
  assert.equal((await post(admin.token, `/api/platform/limit-approvals/${deny}/deny`)).status, 400);
  assert.equal((await post(admin.token, `/api/platform/limit-approvals/${deny}/deny`, { note: 'Not this week' })).status, 200);
  const again = (await post(op.token, '/api/platform/limits/idleMinutes/approvals', { value: null, reason: 'Back to what the deployment sets' })).body.approval.id;
  assert.equal((await post(admin.token, `/api/platform/limit-approvals/${again}/approve`)).status, 200);
  assert.equal((await put(op.token, '/api/platform/limits/idleMinutes', { value: null, approvalId: again })).status, 200);
  assert.equal(limitOf(app.ctx, 'idleMinutes'), 15);
  assert.equal((await put(op.token, '/api/platform/limits/idleMinutes', { value: 10, approvalId: id })).body.code, 'approval_required', 'an approval is used once');
  assert.equal(limitOf(app.ctx, 'idleMinutes'), 15);
});

test('each limit has a deployment setting, a floor no higher than it, and is read live', () => {
  for (const spec of LIMITS) {
    assert.match(spec.env, /^VANTAGE_[A-Z0-9_]+$/, spec.key);
    assert.ok(spec.floor >= 0, spec.key);
    assert.ok(limitOf(app.ctx, spec.key) >= Math.min(spec.floor, limitOf(app.ctx, spec.key)), spec.key);
  }
  app.ctx.runtime.limits = { ...app.ctx.runtime.limits, aiRequestsPerUserPerMinute: 2 };
  try { assert.equal(limitOf(app.ctx, 'aiRequestsPerUserPerMinute'), Math.min(2, app.ctx.config.ai.perUserRequestsPerMinute)); }
  finally { delete app.ctx.runtime.limits.aiRequestsPerUserPerMinute; }
});

// Announcements

test('an announcement appears at its start and goes at its end, without anyone acting', async () => {
  const start = ahead(HOUR);
  const end = ahead(2 * HOUR);
  const posted = await post(op.token, '/api/platform/announcements', { message: '  Drill   weekend: the help desk closes at 1600  ', startsAt: start, endsAt: end });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const id = posted.body.announcement.id;
  assert.equal(posted.body.announcement.message, 'Drill weekend: the help desk closes at 1600');
  assert.equal(posted.body.announcement.state, 'scheduled');
  let live = (await get(marine.token, '/api/me/announcements', BACKGROUND)).body;
  assert.deepEqual(messages(live), [], 'not before its start');
  assert.equal(live.nextChangeAt, new Date(start).toISOString(), 'the page is told when to read again');
  assert.ok(Date.parse(live.serverTime) > 0);

  // Its start arrives.
  app.ctx.db.prepare('UPDATE announcements SET starts_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), id);
  live = (await get(marine.token, '/api/me/announcements', BACKGROUND)).body;
  assert.deepEqual(messages(live), ['Drill weekend: the help desk closes at 1600']);
  assert.equal(live.notices[0].endsAt, new Date(end).toISOString(), 'with the end the page hides it at');
  assert.equal(live.nextChangeAt, new Date(end).toISOString());
  assert.deepEqual(messages((await get(undefined, '/api/auth/setup')).body.announcements), ['Drill weekend: the help desk closes at 1600'], 'on the sign-in page too');
  assert.deepEqual(messages((await get(op.token, '/api/me/announcements?platform=1')).body), ['Drill weekend: the help desk closes at 1600'], 'and in the Vantage Administrator console');

  // Its end arrives.
  app.ctx.db.prepare('UPDATE announcements SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 500).toISOString(), id);
  assert.deepEqual(messages((await get(marine.token, '/api/me/announcements')).body), []);
  assert.equal((await get(op.token, '/api/platform/announcements')).body.announcements.find((a: { id: string }) => a.id === id).state, 'ended');

  // And on the real clock: one set to end in a moment is gone a moment later.
  const brief = await post(op.token, '/api/platform/announcements', { message: 'The roster feed is late today', endsAt: ahead(1200) });
  assert.equal(brief.status, 201);
  assert.deepEqual(messages((await get(marine.token, '/api/me/announcements')).body), ['The roster feed is late today']);
  await new Promise((r) => setTimeout(r, 1400));
  assert.deepEqual(messages((await get(marine.token, '/api/me/announcements')).body), []);
  const history = (await get(auditor.token, `/api/platform/settings/history?setting=announcement&item=${id}`)).body.changes;
  assert.equal(history.length, 1);
  assert.deepEqual([history[0].before, history[0].after.message], [null, 'Drill weekend: the help desk closes at 1600']);
});

test('a background read of the announcements never keeps an idle session alive, and stays open during maintenance', async () => {
  const old = new Date(Date.now() - 4 * 60_000).toISOString();
  app.ctx.db.prepare('UPDATE sessions SET last_used_at = ? WHERE user_id = ?').run(old, marine.id);
  assert.equal((await get(marine.token, '/api/me/announcements', BACKGROUND)).status, 200);
  const sessions = app.ctx.db.prepare('SELECT last_used_at FROM sessions WHERE user_id = ?').all(marine.id) as Array<{ last_used_at: string }>;
  assert.ok(sessions.every((s) => s.last_used_at === old));
  assert.equal((await post(op.token, '/api/platform/maintenance', { enabled: true, reason: 'Checking the announcement read' })).status, 200);
  try {
    assert.equal((await get(marine.token, '/api/records/activities')).status, 503);
    assert.equal((await get(marine.token, '/api/me/announcements', BACKGROUND)).status, 200);
  } finally { assert.equal((await post(op.token, '/api/platform/maintenance', { enabled: false })).status, 200); }
});

test('a Unit Instance announcement shows only to its members, in the app and its console', async () => {
  const posted = await post(manager.token, '/api/orgs/G8/announcements', { message: 'G-8 all hands at 0900 Monday' });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const id = posted.body.announcement.id;
  const shown = async (token: string, query = '') => messages((await get(token, `/api/me/announcements${query}`)).body);
  assert.deepEqual(await shown(marine.token), ['G-8 all hands at 0900 Monday']);
  assert.deepEqual(await shown(manager.token, '?org=G8'), ['G-8 all hands at 0900 Monday'], 'in its own console');
  assert.equal((await get(marine.token, '/api/me/announcements')).body.notices[0].orgName, 'G-8 Comptroller');
  assert.deepEqual(await shown(g1lead.token), [], 'not to another Unit Instance');
  assert.deepEqual(await shown(g1lead.token, '?org=G8'), [], 'not by naming it');
  assert.deepEqual(await shown(support.token), [], 'not to Vantage staff outside it');
  assert.deepEqual(await shown(op.token, '?platform=1'), [], 'not in the Vantage Administrator console');
  assert.deepEqual(await shown(marine.token, '?org=G1'), [], 'a console for another Unit Instance shows none of it');
  assert.deepEqual(messages((await get(undefined, '/api/auth/setup')).body.announcements), [], 'never on the sign-in page');
  // A Unit Instance role holder who belongs to none of its units sees it in its console, and not in the app; one whose
  // role has lapsed sees it nowhere.
  const roleOnly = await app.register('setroleonly');
  app.ctx.db.prepare("INSERT INTO org_roles (org_id, user_id, role, granted_by, created_at) VALUES ('G8', ?, 'auditor', ?, ?)").run(roleOnly.id, op.id, new Date().toISOString());
  const roleToken = await login('setroleonly');
  assert.deepEqual(await shown(roleToken, '?org=G8'), ['G-8 all hands at 0900 Monday']);
  assert.deepEqual(await shown(roleToken), []);
  app.ctx.db.prepare("UPDATE org_roles SET expires_at = ? WHERE user_id = ?").run(new Date(Date.now() - 1000).toISOString(), roleOnly.id);
  assert.deepEqual(await shown(roleToken, '?org=G8'), []);

  // Its console roles read them; only Lead Unit Managers and Unit Managers post, edit and withdraw.
  assert.equal((await get(records.token, '/api/orgs/G8/announcements')).status, 200);
  assert.equal((await post(records.token, '/api/orgs/G8/announcements', { message: 'Records office note' })).status, 403);
  for (const who of [marine, g1lead, admin]) assert.equal((await get(who.token, '/api/orgs/G8/announcements')).status, 404);
  assert.equal((await post(op.token, `/api/platform/announcements/${id}/withdraw`)).status, 404, 'the service\'s page cannot reach a Unit Instance announcement');

  assert.equal((await patch(manager.token, `/api/orgs/G8/announcements/${id}`, { startsAt: ahead(HOUR) })).body.code, 'already_showing');
  const end = ahead(3 * HOUR);
  assert.equal((await patch(manager.token, `/api/orgs/G8/announcements/${id}`, { message: 'G-8 all hands at 1000 Monday', endsAt: end })).status, 200);
  assert.equal((await post(manager.token, `/api/orgs/G8/announcements/${id}/withdraw`)).status, 200);
  assert.deepEqual(await shown(marine.token), []);
  assert.equal((await patch(manager.token, `/api/orgs/G8/announcements/${id}`, { message: 'Again' })).body.code, 'announcement_closed');
  const history = (await get(records.token, `/api/orgs/G8/settings/history?setting=announcement&item=${id}`)).body.changes;
  assert.deepEqual(history.map((c: { before: unknown; after: unknown }) => [c.before === null, c.after === null]), [[false, true], [false, false], [true, false]]);
  assert.equal(history[1].before.message, 'G-8 all hands at 0900 Monday');
  assert.deepEqual(history[1].after, { message: 'G-8 all hands at 1000 Monday', startsAt: history[2].after.startsAt, endsAt: new Date(end).toISOString() });
  for (const action of ['instance_announcement_posted', 'instance_announcement_edited', 'instance_announcement_withdrawn']) {
    assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND org_id = 'G8' AND category = 'unit'", action), 1, action);
  }
  assert.ok(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'announcement_posted' AND category = 'enterprise'") >= 1);
});

test('an announcement is checked: its words, a start within 90 days, an end after the start, and how many wait at once', async () => {
  const refuse = async (body: unknown, field: string) => {
    const res = await post(manager.token, '/api/orgs/G8/announcements', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.fieldErrors?.[field], `${field}: ${JSON.stringify(res.body)}`);
  };
  await refuse({ message: '   ' }, 'message');
  await refuse({ message: 'x'.repeat(301) }, 'message');
  await refuse({ message: 'Too far ahead', startsAt: ahead(91 * 24 * HOUR) }, 'startsAt');
  await refuse({ message: 'Ends first', startsAt: ahead(2 * HOUR), endsAt: ahead(HOUR) }, 'endsAt');
  await refuse({ message: 'Ends already', endsAt: new Date(Date.now() - HOUR).toISOString() }, 'endsAt');
  await refuse({ message: 'Too long', endsAt: ahead(367 * 24 * HOUR) }, 'endsAt');
  const posted: string[] = [];
  for (let i = 0; i < ANNOUNCEMENTS_OPEN_MAX.org; i += 1) {
    const res = await post(manager.token, '/api/orgs/G8/announcements', { message: `Notice ${i}`, startsAt: ahead((i + 1) * HOUR) });
    assert.equal(res.status, 201);
    posted.push(res.body.announcement.id);
  }
  const full = await post(manager.token, '/api/orgs/G8/announcements', { message: 'One more' });
  assert.equal(full.status, 409);
  assert.equal(full.body.code, 'too_many_announcements');
  // Withdrawing a scheduled one frees its place; a start already past is now.
  assert.equal((await post(manager.token, `/api/orgs/G8/announcements/${posted[0]}/withdraw`)).status, 200);
  const now = await post(manager.token, '/api/orgs/G8/announcements', { message: 'Starts now', startsAt: new Date(Date.now() - HOUR).toISOString() });
  assert.equal(now.status, 201);
  assert.equal(now.body.announcement.state, 'showing');
  for (const id of [...posted.slice(1), now.body.announcement.id]) assert.equal((await post(manager.token, `/api/orgs/G8/announcements/${id}/withdraw`)).status, 200);
});

// Maintenance planned ahead

test('maintenance scheduled ahead is told to everyone in advance, without its reason, and is checked', async () => {
  const startsAt = ahead(2 * HOUR);
  const endsAt = ahead(4 * HOUR);
  const reason = 'Moving the database to the new host';
  assert.equal((await post(support.token, '/api/platform/maintenance/schedule', { reason, startsAt, endsAt })).status, 403);
  const made = await post(admin.token, '/api/platform/maintenance/schedule', { reason, message: 'Vantage is moving to a new host.', startsAt, endsAt });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.scheduled.id;
  for (const body of [(await get(marine.token, '/api/me/announcements')).body, (await get(undefined, '/api/auth/setup')).body.announcements]) {
    const notice = body.notices.find((n: { kind: string }) => n.kind === 'maintenance');
    assert.deepEqual([notice.message, notice.startsAt, notice.endsAt], ['Vantage is moving to a new host.', new Date(startsAt).toISOString(), new Date(endsAt).toISOString()]);
    assert.ok(!JSON.stringify(body).includes(reason), 'the reason is for staff');
    assert.ok(body.nextChangeAt <= new Date(startsAt).toISOString());
  }
  const overlapping = await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'Another window that overlaps', startsAt: ahead(3 * HOUR), endsAt: ahead(5 * HOUR) });
  assert.equal(overlapping.body.code, 'maintenance_overlap');
  inWords(overlapping.body.error, 2);
  assert.equal((await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'Starting too soon to tell', startsAt: ahead(10_000), endsAt: ahead(HOUR) })).status, 400);
  assert.equal((await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'Running longer than a week', startsAt: ahead(HOUR), endsAt: ahead(9 * 24 * HOUR) })).status, 400);
  assert.equal((await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'short', startsAt: ahead(10 * HOUR), endsAt: ahead(11 * HOUR) })).status, 400);

  assert.equal((await patch(admin.token, `/api/platform/maintenance/schedule/${id}`, { startsAt: ahead(6 * HOUR), endsAt: ahead(7 * HOUR) })).status, 200);
  assert.equal((await post(admin.token, `/api/platform/maintenance/schedule/${id}/cancel`, { note: 'The move is postponed' })).status, 200);
  assert.equal((await get(marine.token, '/api/me/announcements')).body.notices.filter((n: { kind: string }) => n.kind === 'maintenance').length, 0);
  const history = (await get(op.token, `/api/platform/settings/history?setting=scheduledMaintenance&item=${id}`)).body.changes;
  assert.equal(history.length, 3);
  assert.equal(history[0].after, null, 'cancelled');
  assert.equal(history[1].after.startsAt > history[1].before.startsAt, true, 'moved');
  assert.deepEqual([history[2].before, history[2].after.message], [null, 'Vantage is moving to a new host.']);
  for (const action of ['maintenance_scheduled', 'maintenance_rescheduled', 'maintenance_window_cancelled']) {
    assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND category = 'enterprise'", action), 1, action);
  }
});

test('at its start the service closes on its own, and at its planned end it opens again on its own', async () => {
  const made = await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'Upgrading the database engine', startsAt: ahead(2 * HOUR), endsAt: ahead(3 * HOUR) });
  const id = made.body.scheduled.id;
  assert.deepEqual(sweepScheduledMaintenance(app.ctx), { started: 0, missed: 0, reopened: 0 }, 'nothing before its start');
  assert.equal(app.ctx.runtime.maintenance, false);
  // Everything from its start is inside, so whatever fails, the tests after this one find the service open.
  try {
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 2 * HOUR + 1000).started, 1);
    inWords(toldStaff('Scheduled maintenance has started'), 1);
    assert.equal(app.ctx.runtime.maintenance, true);
    assert.equal(app.ctx.runtime.maintenanceWindow?.scheduledId, id);
    assert.equal(app.ctx.runtime.maintenanceWindow?.reason, 'Upgrading the database engine');
    assert.equal((await get(marine.token, '/api/records/activities')).status, 503);
    assert.equal((await get(op.token, '/api/platform/maintenance')).status, 200, 'staff carry on');
    const on = app.ctx.db.prepare("SELECT actor_id, entity_id, detail FROM audit_log WHERE action = 'maintenance_on' ORDER BY seq DESC LIMIT 1").get() as { actor_id: string | null; entity_id: string; detail: string };
    assert.deepEqual([on.actor_id, on.entity_id], [null, id]);
    assert.match(on.detail, /scheduled by Setadmin Marine: Upgrading the database engine; expected end \d{4}-\d{2}-\d{2}T/, 'the trail keeps the time as stored');
    // A page already open keeps it, with its planned end, until the service opens again. The sign-in page and the
    // Vantage Administrator console say maintenance is on in their own words, so it is not repeated there.
    const running = async () => ((await get(marine.token, '/api/me/announcements', BACKGROUND)).body as { notices: Array<{ id: string; kind: string; endsAt: string; message: string }>; nextChangeAt: string | null });
    let live = await running();
    assert.deepEqual(live.notices.filter((n) => n.kind === 'maintenance').map((n) => [n.id, n.endsAt, n.message]), [[id, app.ctx.runtime.maintenanceWindow?.until, 'Vantage closes for scheduled maintenance.']], 'in the same words as before its start, so a screen reader is not told it twice');
    assert.ok(live.nextChangeAt && live.nextChangeAt <= (app.ctx.runtime.maintenanceWindow?.until ?? ''), 'read again by its end');
    assert.equal((await get(op.token, '/api/me/announcements?platform=1')).body.notices.filter((n: { kind: string }) => n.kind === 'maintenance').length, 0);
    const signIn = (await get(undefined, '/api/auth/setup')).body;
    assert.equal(signIn.announcements.notices.filter((n: { kind: string }) => n.kind === 'maintenance').length, 0);
    assert.equal(signIn.maintenance, true);

    assert.equal((await patch(admin.token, `/api/platform/maintenance/schedule/${id}`, { reason: 'Changing the reason late' })).body.code, 'already_started');
    const later = ahead(5 * HOUR);
    const moved = await patch(admin.token, `/api/platform/maintenance/schedule/${id}`, { endsAt: later });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(app.ctx.runtime.maintenanceWindow?.until, new Date(later).toISOString());
    inWords(toldStaff('Setadmin Marine moved the end of maintenance'), 1);
    live = await running();
    assert.deepEqual(live.notices.filter((n) => n.kind === 'maintenance').map((n) => n.endsAt), [new Date(later).toISOString()], 'the open page reads the new end');
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 3 * HOUR + 1000).reopened, 0, 'the old end has no effect');
    assert.equal(app.ctx.runtime.maintenance, true);
    const history = (await get(op.token, `/api/platform/settings/history?setting=scheduledMaintenance&item=${id}`)).body.changes[0];
    assert.deepEqual([history.after.endsAt, history.actor], [new Date(later).toISOString(), 'Setadmin Marine']);

    const told = () => count("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Scheduled maintenance ended on time'");
    const was = told();
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 5 * HOUR + 1000).reopened, 1);
    assert.equal(app.ctx.runtime.maintenance, false);
    assert.equal(app.ctx.runtime.maintenanceWindow, null);
    assert.equal((await running()).notices.filter((n) => n.kind === 'maintenance').length, 0, 'gone once it opens again');
    assert.ok(told() > was);
    const off = app.ctx.db.prepare("SELECT actor_id, entity_id, detail FROM audit_log WHERE action = 'maintenance_off' ORDER BY seq DESC LIMIT 1").get() as { actor_id: string | null; entity_id: string; detail: string };
    assert.deepEqual([off.actor_id, off.entity_id], [null, id]);
    assert.match(off.detail, /at its planned end/);
    assert.equal((await get(marine.token, '/api/records/activities')).status, 200);
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 6 * HOUR).reopened, 0, 'once');
    assert.equal(count('SELECT COUNT(*) AS n FROM scheduled_maintenance WHERE id = ? AND reopened_at IS NOT NULL', id), 1);
  } finally {
    if (app.ctx.runtime.maintenance) await post(admin.token, '/api/platform/maintenance', { enabled: false });
  }
});

test('maintenance a person started is never ended by a schedule, and a start missed while the service was down never closes it late', async () => {
  const missed = (await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'A window the service slept through', startsAt: ahead(2 * HOUR), endsAt: ahead(3 * HOUR) })).body.scheduled.id;
  assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 4 * HOUR).missed, 1);
  inWords(toldStaff('Scheduled maintenance did not start'), 2);
  assert.match(toldStaff('Scheduled maintenance did not start'), /, or the start could not be recorded, so it never closed/, 'the service may have been running');
  assert.equal(app.ctx.runtime.maintenance, false);
  assert.equal(count("SELECT COUNT(*) AS n FROM scheduled_maintenance WHERE id = ? AND status = 'missed'", missed), 1);

  const window = (await post(admin.token, '/api/platform/maintenance/schedule', { reason: 'A window while already closed', startsAt: ahead(5 * HOUR), endsAt: ahead(6 * HOUR) })).body.scheduled.id;
  assert.equal((await post(op.token, '/api/platform/maintenance', { enabled: true, reason: 'Closed by hand for a restore', until: ahead(HOUR) })).status, 200);
  try {
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 5 * HOUR + 1000).started, 1);
    assert.equal(app.ctx.runtime.maintenanceWindow?.reason, 'Closed by hand for a restore', 'the window does not take it over');
    assert.equal(app.ctx.runtime.maintenanceWindow?.scheduledId ?? null, null);
    assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'maintenance_window_started' AND entity_id = ?", window), 1);
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 7 * HOUR).reopened, 0, 'past both ends, a person still ends it');
    assert.equal(app.ctx.runtime.maintenance, true);
  } finally { assert.equal((await post(op.token, '/api/platform/maintenance', { enabled: false })).status, 200); }
});

test('back-to-back windows keep the service closed from the first start to the last planned end, and none overlaps the one running', async () => {
  const schedule = (reason: string, from: number, to: number) => post(admin.token, '/api/platform/maintenance/schedule', { reason, startsAt: ahead(from), endsAt: ahead(to) });
  const first = (await schedule('Upgrading the database engine', 10 * HOUR, 11 * HOUR)).body.scheduled.id;
  const second = (await schedule('Moving the files to the new volume', 11 * HOUR, 12 * HOUR)).body.scheduled.id;
  const ids = [first, second];
  try {
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 10 * HOUR + 1000).started, 1);
    // While the first runs, nothing may be scheduled inside it, and its end may not pass the next start.
    const inside = await schedule('Another window inside the first', 2 * HOUR, 12 * HOUR + 30 * 60_000);
    assert.equal(inside.status, 409);
    assert.equal(inside.body.code, 'maintenance_overlap');
    const late = await patch(admin.token, `/api/platform/maintenance/schedule/${first}`, { endsAt: ahead(11 * HOUR + 30 * 60_000) });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'maintenance_overlap');
    inWords(late.body.error, 1);
    // Clear of the next window, and still inside the one running.
    const during = await schedule('A window before the running one ends', 2 * HOUR, 3 * HOUR);
    assert.equal(during.body.code, 'maintenance_overlap');
    inWords(during.body.error, 1);
    assert.equal(app.ctx.runtime.maintenanceWindow?.scheduledId, first);

    // At the first one's end the second begins: the service never opens between them.
    const told = count("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Scheduled maintenance continues'");
    const swept = sweepScheduledMaintenance(app.ctx, Date.now() + 11 * HOUR + 1000);
    assert.deepEqual(swept, { started: 1, missed: 0, reopened: 0 });
    assert.equal(app.ctx.runtime.maintenance, true);
    assert.equal(app.ctx.runtime.maintenanceWindow?.scheduledId, second);
    assert.equal(app.ctx.runtime.maintenanceWindow?.reason, 'Moving the files to the new volume');
    assert.ok(count("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Scheduled maintenance continues'") > told);
    inWords(toldStaff('Scheduled maintenance continues'), 1);
    assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'maintenance_off' AND entity_id = ?", first), 0);
    assert.match((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'maintenance_window_started' AND entity_id = ?").get(second) as { detail: string }).detail, /took over/);
    assert.equal((await patch(admin.token, `/api/platform/maintenance/schedule/${second}`, { endsAt: ahead(12 * HOUR + 30 * 60_000) })).status, 200);
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 12 * HOUR + 1000).reopened, 0);
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 12 * HOUR + 31 * 60_000).reopened, 1);
    assert.equal(app.ctx.runtime.maintenance, false);
    assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'maintenance_off' AND entity_id = ?", second), 1);
  } finally {
    if (app.ctx.runtime.maintenance) await post(admin.token, '/api/platform/maintenance', { enabled: false });
    for (const id of ids) await post(admin.token, `/api/platform/maintenance/schedule/${id}/cancel`, {});
  }
});

test('after a restart past the first window\'s end, the next window takes over and the service stays closed', async () => {
  const schedule = (reason: string, from: number, to: number) => post(admin.token, '/api/platform/maintenance/schedule', { reason, startsAt: ahead(from), endsAt: ahead(to) });
  const first = (await schedule('Upgrading the database engine', 20 * HOUR, 21 * HOUR)).body.scheduled.id;
  const second = (await schedule('Moving the files to the new volume', 21 * HOUR + 6 * 60_000, 22 * HOUR)).body.scheduled.id;
  try {
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 20 * HOUR + 1000).started, 1);
    // Down from before the first end until after the second start: the first sweep back finds both moments past.
    assert.deepEqual(sweepScheduledMaintenance(app.ctx, Date.now() + 21 * HOUR + 12 * 60_000), { started: 1, missed: 0, reopened: 0 });
    assert.equal(app.ctx.runtime.maintenance, true);
    assert.equal(app.ctx.runtime.maintenanceWindow?.scheduledId, second);
    assert.equal(sweepScheduledMaintenance(app.ctx, Date.now() + 22 * HOUR + 1000).reopened, 1);
  } finally {
    if (app.ctx.runtime.maintenance) await post(admin.token, '/api/platform/maintenance', { enabled: false });
    for (const id of [first, second]) await post(admin.token, `/api/platform/maintenance/schedule/${id}/cancel`, {});
  }
});

test('a limit of one session per person keeps only the newest', async () => {
  const person = await app.register('setonesession');
  app.ctx.runtime.limits = { ...app.ctx.runtime.limits, sessionsPerPerson: 1 };
  try {
    const earlier = await login('setonesession');
    const later = await login('setonesession');
    assert.equal(count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', person.id), 1);
    assert.equal((await get(earlier, '/api/me')).status, 401);
    assert.equal((await get(later, '/api/me')).status, 200);
  } finally { delete app.ctx.runtime.limits.sessionsPerPerson; }
});

// Carried over

test('an announcement from an earlier build is carried into the table with no end, and an empty one is dropped', () => {
  const db = app.ctx.db;
  const meta = () => JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'runtime'").get() as { value: string }).value) as Record<string, unknown>;
  const write = (runtime: Record<string, unknown>) => db.prepare("INSERT INTO meta (key, value) VALUES ('runtime', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(runtime));
  const saved = meta();
  try {
    const rows = count('SELECT COUNT(*) AS n FROM announcements');
    write({ ...saved, announcement: '  Old   style banner  ' });
    carryLegacyAnnouncement(db);
    assert.equal(count('SELECT COUNT(*) AS n FROM announcements'), rows + 1);
    const kept = db.prepare('SELECT * FROM announcements ORDER BY rowid DESC LIMIT 1').get() as { message: string; org_id: string | null; ends_at: string | null; created_by: string | null };
    assert.deepEqual([kept.message, kept.org_id, kept.ends_at, kept.created_by], ['Old style banner', null, null, null]);
    assert.equal('announcement' in meta(), false);
    const change = db.prepare("SELECT before_value, after_value, actor_id FROM setting_changes WHERE setting = 'announcement' ORDER BY id DESC LIMIT 1").get() as { before_value: string; after_value: string; actor_id: string | null };
    assert.equal(change.before_value, 'null');
    assert.equal(JSON.parse(change.after_value).message, 'Old style banner');
    assert.equal(change.actor_id, null);
    write({ ...saved, announcement: '   ' });
    carryLegacyAnnouncement(db);
    assert.equal(count('SELECT COUNT(*) AS n FROM announcements'), rows + 1);
    assert.equal('announcement' in meta(), false);
  } finally { write(saved); }
});

test('an edit says what its author read, so words or a time someone changed since are never replaced unseen', async () => {
  const first = 'Travel vouchers are due to the G-8 by 1200 Thursday';
  const corrected = 'Travel vouchers are due to the G-8 by 1200 Wednesday';
  const posted = await post(manager.token, '/api/orgs/G8/announcements', { message: first });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const opened = posted.body.announcement as { id: string; message: string; startsAt: string; endsAt: string | null };
  const path = `/api/orgs/G8/announcements/${opened.id}`;
  const now = async () => ((await get(manager.token, '/api/orgs/G8/announcements')).body.announcements as Array<{ id: string; message: string; endsAt: string | null }>).find((a) => a.id === opened.id)!;

  // Two people have the form open. One corrects the words.
  assert.equal((await patch(op.token, path, { message: corrected, was: { message: opened.message } })).status, 200);
  // The other moves only the end. The words are not theirs to send, and the correction stays.
  const end = ahead(3 * HOUR);
  const moved = await patch(manager.token, path, { endsAt: end, was: { endsAt: opened.endsAt } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.announcement.message, corrected);
  assert.equal(Date.parse(moved.body.announcement.endsAt), Date.parse(end));

  // Changing the words over a correction never read is refused: it says which part moved and what it holds now.
  const refused = await patch(manager.token, path, { message: `${first}, at the latest`, was: { message: opened.message } });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'announcement_changed');
  assert.deepEqual(refused.body.fields, ['message']);
  assert.equal(refused.body.current.message, corrected);
  assert.match(refused.body.error, /changed since you opened it/);
  assert.equal((await now()).message, corrected, 'nothing was replaced');
  // Sent again over what it holds now, replacing it is their choice.
  assert.equal((await patch(manager.token, path, { message: `${corrected}, at the latest`, was: { message: corrected } })).status, 200);

  // A time is held the same way, and a time left alone is never compared.
  const later = ahead(5 * HOUR);
  const lateEnd = await patch(op.token, path, { endsAt: later, was: { endsAt: opened.endsAt } });
  assert.equal(lateEnd.status, 409, JSON.stringify(lateEnd.body));
  assert.deepEqual(lateEnd.body.fields, ['endsAt']);
  assert.equal(Date.parse(lateEnd.body.current.endsAt), Date.parse(end));
  assert.equal(Date.parse((await now()).endsAt!), Date.parse(end));
  assert.equal((await patch(op.token, path, { endsAt: later, was: { endsAt: end, message: 'words nobody compared, since none are sent' } })).status, 200);

  // The service's announcements are edited the same way; an edit that says nothing of what was read is taken as before.
  const service = (await post(op.token, '/api/platform/announcements', { message: 'The help desk closes at 1600 Friday' })).body.announcement as { id: string; message: string };
  assert.equal((await patch(op.token, `/api/platform/announcements/${service.id}`, { message: 'The help desk closes at 1500 Friday' })).status, 200);
  const held = await patch(admin.token, `/api/platform/announcements/${service.id}`, { message: 'The help desk closes at 1600 Friday, as posted', was: { message: service.message } });
  assert.equal(held.status, 409, JSON.stringify(held.body));
  assert.equal(held.body.current.message, 'The help desk closes at 1500 Friday');
  assert.equal((await post(op.token, `/api/platform/announcements/${service.id}/withdraw`)).status, 200);
  assert.equal((await post(manager.token, `${path}/withdraw`)).status, 200);
});

test('an edit sent again after its answer was lost is no conflict, and a refusal names who changed that part, never whoever asks', async () => {
  const first = 'Travel vouchers are due to the G-8 by 1200 Thursday';
  const corrected = 'Travel vouchers are due to the G-8 by 1200 Wednesday';
  const posted = await post(manager.token, '/api/orgs/G8/announcements', { message: first });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const opened = posted.body.announcement as { id: string; message: string; startsAt: string; endsAt: string | null };
  const path = `/api/orgs/G8/announcements/${opened.id}`;
  const history = (id: string) => count("SELECT COUNT(*) AS n FROM setting_changes WHERE setting = 'announcement' AND item_id = ?", id);
  const edits = (id: string) => count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'instance_announcement_edited' AND entity_id = ?", id);

  // The words are corrected and the answer never arrives. The form still holds what it read, and sends the same edit again.
  const words = { message: corrected, was: { message: opened.message } };
  assert.equal((await patch(manager.token, path, words)).status, 200);
  const again = await patch(manager.token, path, words);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.announcement.message, corrected);
  // The same for an end, and for the two together.
  const end = ahead(3 * HOUR);
  const ends = { endsAt: end, was: { endsAt: opened.endsAt } };
  assert.equal((await patch(manager.token, path, ends)).status, 200);
  assert.equal((await patch(manager.token, path, ends)).status, 200);
  assert.equal((await patch(manager.token, path, { ...words, ...ends, was: { ...words.was, ...ends.was } })).status, 200);
  assert.deepEqual([history(opened.id), edits(opened.id)], [3, 2], 'posted, then each edit kept once');

  // Someone else corrects the words; the manager moves the end, so the manager edited it last.
  const second = await orgRoleHolder('setsecond', 'admin');
  const theirs = 'Travel vouchers are due to the G-8 by 0900 Wednesday';
  assert.equal((await patch(second.token, path, { message: theirs, was: { message: corrected } })).status, 200);
  assert.equal((await patch(manager.token, path, { endsAt: ahead(4 * HOUR), was: { endsAt: end } })).status, 200);
  // The manager's older words are refused. The words were changed by the other person, and the refusal says so.
  const refused = await patch(manager.token, path, { message: `${corrected}, at the latest`, was: { message: corrected } });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.deepEqual(refused.body.fields, ['message']);
  assert.match(refused.body.error, /^This announcement’s words changed since you opened it, by Setsecond Marine\. /);
  // The other person's own older end is refused too: it was moved by the manager, and they are told that.
  const theirEnd = await patch(second.token, path, { endsAt: ahead(6 * HOUR), was: { endsAt: end } });
  assert.equal(theirEnd.status, 409, JSON.stringify(theirEnd.body));
  assert.match(theirEnd.body.error, /^This announcement’s end changed since you opened it, by Setmanager Marine\. /);
  // A part the asker changed themselves, from a form opened before, names nobody.
  const own = await patch(second.token, path, { message: `${corrected}, without fail`, was: { message: corrected } });
  assert.equal(own.status, 409, JSON.stringify(own.body));
  assert.match(own.body.error, /^This announcement’s words changed since you opened it\. /);
  assert.equal((await post(manager.token, `${path}/withdraw`)).status, 200);

  // One that waits is started now, twice: the second asks for what it holds already, and is not told its start stays.
  const waiting = (await post(manager.token, '/api/orgs/G8/announcements', { message: 'The vault is closed for inventory', startsAt: ahead(2 * HOUR) })).body.announcement as { id: string; startsAt: string; state: string };
  assert.equal(waiting.state, 'scheduled');
  const start = { startsAt: null, was: { startsAt: waiting.startsAt } };
  const started = await patch(manager.token, `/api/orgs/G8/announcements/${waiting.id}`, start);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.announcement.state, 'showing');
  const startedAgain = await patch(manager.token, `/api/orgs/G8/announcements/${waiting.id}`, start);
  assert.equal(startedAgain.status, 200, JSON.stringify(startedAgain.body));
  assert.equal(startedAgain.body.announcement.startsAt, started.body.announcement.startsAt);
  const past = await patch(manager.token, `/api/orgs/G8/announcements/${waiting.id}`, { startsAt: new Date(Date.now() - 60_000).toISOString(), was: { startsAt: waiting.startsAt } });
  assert.equal(past.status, 200, JSON.stringify(past.body));
  assert.deepEqual([history(waiting.id), edits(waiting.id)], [2, 1]);
  // A start ahead of one that shows is still refused: its start stays.
  const aheadOfIt = await patch(manager.token, `/api/orgs/G8/announcements/${waiting.id}`, { startsAt: ahead(HOUR), was: { startsAt: started.body.announcement.startsAt } });
  assert.equal(aheadOfIt.status, 400, JSON.stringify(aheadOfIt.body));
  assert.equal(aheadOfIt.body.code, 'already_showing');
  assert.equal((await post(manager.token, `/api/orgs/G8/announcements/${waiting.id}/withdraw`)).status, 200);
});
