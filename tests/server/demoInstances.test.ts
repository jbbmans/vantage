import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp, PASSWORD } from './helpers.ts';
import { zonedDateOf, zonedDay, zonedDayBounds } from '../../server/lib/clock.ts';
import { endExpiredDemoAccess } from '../../server/services/demoInstances.ts';
import { registerJobs } from '../../server/app.ts';
import { clearJobs } from '../../server/services/operations.ts';
import { addMember, ownerRoleId } from '../../server/services/org.ts';
import type { DemoActivity, DemoInstance, DemoPeopleAdded } from '../../shared/demoInstances.ts';

/**
 * Demonstration instances (ADR-0076): a Unit Instance of invented people, work and records; ordinary accounts a Vantage
 * Administrator adds to it in one step, each until a date; a fresh copy; and activity as counts. The people added see the
 * demonstration and nothing else, its invented people never sign in, and nothing is ever deleted from a trail.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person;
let admin: Person;
let support: Person;
const H = { 'x-vantage-client': '1' };
const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const del = (token: string, path: string) => app.call('DELETE', path, { token });
const login = async (username: string, password: string) => app.call('POST', '/api/auth/login', { body: { username, password }, headers: H });
const lastAudit = (action: string) => app.ctx.db.prepare('SELECT actor_id, detail, org_id, category, subject_id FROM audit_log WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action) as
  { actor_id: string | null; detail: string | null; org_id: string | null; category: string; subject_id: string | null } | undefined;
const count = (sql: string, ...args: unknown[]) => (app.ctx.db.prepare(sql).get(...args) as { n: number }).n;
const addPeople = (token: string, orgId: string, body: unknown) => post(token, `/api/platform/demo-instances/${orgId}/people`, body);
const person = (first: string, last: string, email: string, rank: string | null = null) => ({ first_name: first, last_name: last, email, rank });

async function staffMember(username: string, role: 'admin' | 'support') {
  const p = await app.register(username);
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(p.id);
  const granted = await post(op.token, '/api/platform/staff', { user_id: p.id, role });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  app.ctx.db.prepare('UPDATE users SET totp_enabled = 0 WHERE id = ?').run(p.id);
  return { id: p.id, token: (await app.login(username)).body.token as string };
}

/** Signs in with a temporary password and sets one of their own, as a new account must first. */
async function firstSignIn(username: string, temporary: string): Promise<string> {
  const first = await login(username, temporary);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.mustChangePassword, true, 'a temporary password is changed at first sign-in');
  const changed = await post(first.body.token, '/api/me/password', { current_password: temporary, new_password: PASSWORD });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const again = await login(username, PASSWORD);
  assert.equal(again.status, 200);
  return again.body.token as string;
}

let demo: DemoInstance;

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  admin = await staffMember('diadmin', 'admin');
  support = await staffMember('disupport', 'support');
});
after(async () => { await app.close(); });

test('a Vantage Administrator makes a demonstration instance of invented people and work; its invented people never sign in', async () => {
  const made = await post(admin.token, '/api/platform/demo-instances', {});
  assert.equal(made.status, 201, JSON.stringify(made.body));
  demo = made.body as DemoInstance;
  assert.match(demo.orgId, /^DEMO-[0-9A-F]{6}$/);
  assert.equal(demo.name, 'G-8 Budget Execution (demonstration)');
  assert.equal(demo.invented, 6);
  assert.deepEqual(demo.people, []);
  assert.deepEqual((await get(admin.token, '/api/platform/demo-instances')).body.instances.map((i: DemoInstance) => i.orgId), [demo.orgId]);
  assert.equal((await get(admin.token, `/api/platform/orgs/${demo.orgId}`)).body.organization.status, 'active', 'a Unit Instance like any other');
  assert.ok(count('SELECT COUNT(*) AS n FROM work_items w JOIN units u ON u.id = w.unit_id WHERE u.org_id = ?', demo.orgId) > 5, 'with invented work to show');
  const invented = app.ctx.db.prepare("SELECT u.username FROM demo_people p JOIN users u ON u.id = p.user_id WHERE p.org_id = ? AND p.kind = 'invented'").all(demo.orgId) as Array<{ username: string }>;
  assert.equal(invented.length, 6);
  for (const { username } of invented) assert.equal((await login(username, PASSWORD)).status, 401, `${username} never signs in`);
  const trail = lastAudit('demo_instance_created')!;
  assert.deepEqual([trail.actor_id, trail.org_id, trail.category], [admin.id, demo.orgId, 'enterprise']);
});

test('adding a person makes an ordinary account with a temporary password, and they see the demonstration and nothing else', async () => {
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Pat', 'Lee', 'Pat.Lee@Example.mil', 'Capt')], access: 'manager_and_leader', days: 30 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { added, instance } = r.body as DemoPeopleAdded;
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].username, added[0].existed], ['pat.lee', false]);
  assert.match(added[0].password!, /^[a-z]+-[a-z]+-[a-z]+-\d{4}$/, 'a temporary passphrase, shown this once');
  assert.deepEqual(instance.people.map((p) => [p.name, p.access, p.email]), [['Pat Lee', 'manager_and_leader', 'pat.lee@example.mil']]);
  const until = Date.parse(instance.people[0].until!);
  assert.ok(Math.abs(until - (Date.now() + 30 * 86_400_000)) < 120_000, 'until the date asked');
  assert.match(lastAudit('demo_person_added')!.detail!, /^new account pat\.lee; manager_and_leader until \d{4}-\d{2}-\d{2}$/);
  assert.equal(count('SELECT COUNT(*) AS n FROM audit_log WHERE detail LIKE ?', `%${added[0].password}%`), 0, 'the password is in no trail');

  const token = await firstSignIn('pat.lee', added[0].password!);
  assert.equal((await get(token, `/api/orgs/${demo.orgId}/overview`)).status, 200, 'the Unit Manager console of the demonstration');
  assert.equal((await get(token, '/api/orgs/G8/overview')).status, 404, 'and no other Unit Instance');
  assert.equal((await get(token, '/api/platform/orgs')).status, 403, 'nor anything of the service');
  assert.equal(count('SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ? AND org_id <> ?', added[0].userId, demo.orgId), 0);
});

test('the last day of access is the one on the reader’s calendar: the notice by the person’s, the trail by the page it was given from', async () => {
  // Two zones a whole day apart at every hour, so neither date can stand in for the other. The person's is the one whose
  // date is not the UTC one either, whatever the hour this runs at.
  const zones = ['Pacific/Honolulu', 'Pacific/Kiritimati'];
  const [theirs, device] = new Date().getUTCHours() < 10 ? zones : zones.reverse();
  const known = await app.register('faraway', { email: 'far.away@example.mil' });
  app.ctx.db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(theirs, known.id);
  const r = await app.call('POST', `/api/platform/demo-instances/${demo.orgId}/people`, { token: admin.token, headers: { 'x-vantage-zone': device }, body: { people: [person('Far', 'Away', 'far.away@example.mil')], access: 'member', days: 30 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const until = (r.body as DemoPeopleAdded).instance.people.find((p) => p.userId === known.id)!.until!;
  const { message } = app.ctx.db.prepare("SELECT message FROM notifications WHERE user_id = ? AND title LIKE 'You were added to %'").get(known.id) as { message: string };
  assert.ok(message.includes(`until ${zonedDateOf(theirs, until)}.`), `${message} (${until})`);
  assert.ok(lastAudit('demo_person_added')!.detail!.endsWith(`until ${zonedDateOf(device, until)}`), `${lastAudit('demo_person_added')!.detail} (${until})`);
  assert.notEqual(zonedDateOf(theirs, until), until.slice(0, 10));
});

test('an account that exists is added as it is, without a new password, and is told', async () => {
  const known = await app.register('dimarine', { email: 'di.marine@example.mil' });
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Di', 'Marine', 'DI.MARINE@example.mil')], access: 'member' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [one] = (r.body as DemoPeopleAdded).added;
  assert.deepEqual([one.userId, one.existed, one.password, one.username], [known.id, true, null, 'dimarine']);
  assert.equal(count("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND title LIKE 'You were added to %'", known.id), 1);
  assert.equal((await login('dimarine', PASSWORD)).status, 200, 'their own password still works');
  assert.equal(count('SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ?', known.id), 0, 'a member holds no Unit Instance role');
  assert.equal(count('SELECT COUNT(*) AS n FROM unit_members m JOIN units u ON u.id = m.unit_id WHERE m.user_id = ? AND u.org_id = ?', known.id, demo.orgId), 1);
});

test('only into a demonstration instance, by whoever manages Unit Instances, with the checks a form needs', async () => {
  const one = { people: [person('Sam', 'Ortiz', 'sam.ortiz@example.mil')], access: 'member' };
  assert.equal((await addPeople(admin.token, 'G8', one)).status, 404, 'a real Unit Instance takes nobody this way');
  assert.equal((await addPeople(support.token, demo.orgId, one)).status, 403, 'support does not manage Unit Instances');
  assert.equal((await post(support.token, '/api/platform/demo-instances', {})).status, 403);
  for (const [body, why] of [
    [{ people: [person('Sam', 'Ortiz', 'not-an-email')], access: 'member' }, 'an email address'],
    [{ people: [person('', 'Ortiz', 'x@example.mil')], access: 'member' }, 'a name'],
    [{ people: [person('A', 'B', 'dup@example.mil'), person('C', 'D', 'DUP@example.mil')], access: 'member' }, 'once each'],
    [{ people: [person('Sam', 'Ortiz', 'sam.ortiz@example.mil', 'Admiral of the Fleet')], access: 'member' }, 'a known rank'],
    [{ people: [person('Sam', 'Ortiz', 'sam.ortiz@example.mil')], access: 'member', days: 0 }, 'a day at least'],
    [{ people: [person('Sam', 'Ortiz', 'sam.ortiz@example.mil')], access: 'owner' }, 'a known access'],
    [{ people: [], access: 'member' }, 'someone'],
  ] as const) assert.equal((await addPeople(admin.token, demo.orgId, body)).status, 400, why);
  assert.equal(count("SELECT COUNT(*) AS n FROM users WHERE email = 'sam.ortiz@example.mil'"), 0, 'nothing refused was made');
});

test('access ends when it is ended or on its date, and the account stays the person’s', async () => {
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Jo', 'Reyes', 'jo.reyes@example.mil'), person('Kim', 'Shaw', 'kim.shaw@example.mil')], access: 'manager_and_leader' });
  const [jo, kim] = (r.body as DemoPeopleAdded).added;
  const ended = await del(admin.token, `/api/platform/demo-instances/${demo.orgId}/people/${jo.userId}`);
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
  assert.ok(!(ended.body as DemoInstance).people.some((p) => p.userId === jo.userId));
  assert.equal(count('SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ?', jo.userId), 0);
  assert.equal(count('SELECT COUNT(*) AS n FROM unit_members WHERE user_id = ?', jo.userId), 0);
  assert.equal(count('SELECT COUNT(*) AS n FROM users WHERE id = ? AND active = 1', jo.userId), 1, 'the account stays');
  assert.equal(lastAudit('demo_access_ended')!.subject_id, jo.userId);
  assert.equal((await del(admin.token, `/api/platform/demo-instances/${demo.orgId}/people/${jo.userId}`)).status, 404);

  app.ctx.db.prepare('UPDATE demo_people SET until = ? WHERE user_id = ?').run(new Date(Date.now() - 1000).toISOString(), kim.userId);
  app.ctx.db.prepare('UPDATE org_roles SET expires_at = ? WHERE user_id = ?').run(new Date(Date.now() - 1000).toISOString(), kim.userId);
  assert.equal(endExpiredDemoAccess(app.ctx), 1);
  assert.equal(count('SELECT COUNT(*) AS n FROM unit_members WHERE user_id = ?', kim.userId), 0, 'its date came');
  const expired = lastAudit('demo_access_expired')!;
  assert.deepEqual([expired.actor_id, expired.subject_id, expired.org_id], [null, kim.userId, demo.orgId]);
  assert.equal(endExpiredDemoAccess(app.ctx), 0, 'once');
});

/** What a person still holds in a demonstration, in any of its units: memberships, unit roles, units led and Unit Instance roles. */
const heldIn = (orgId: string, userId: string) => [
  count('SELECT COUNT(*) AS n FROM unit_members m JOIN units u ON u.id = m.unit_id WHERE m.user_id = ? AND u.org_id = ?', userId, orgId),
  count('SELECT COUNT(*) AS n FROM member_roles r JOIN units u ON u.id = r.unit_id WHERE r.user_id = ? AND u.org_id = ?', userId, orgId),
  count('SELECT COUNT(*) AS n FROM units WHERE owner_user_id = ? AND org_id = ?', userId, orgId),
  count('SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ? AND org_id = ?', userId, orgId),
];

test('access that ends takes the person out of every team of the demonstration, and out of nothing else', async () => {
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Sam', 'Ortiz', 'sam.ortiz@example.mil'), person('Al', 'Ng', 'al.ng@example.mil')], access: 'manager_and_leader' });
  const [sam, al] = (r.body as DemoPeopleAdded).added;
  const root = (app.ctx.db.prepare('SELECT root_unit_id FROM organizations WHERE id = ?').get(demo.orgId) as { root_unit_id: string }).root_unit_id;
  addMember(app.ctx, sam.userId, 'G8', { primary: false });
  const token = await firstSignIn('sam.ortiz', sam.password!);
  for (const code of ['NEWTEAM', 'OLDTEAM']) {
    const made = await post(token, '/api/org/units', { name: `Team ${code}`, code, parent_id: root });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  app.ctx.db.prepare("UPDATE units SET active = 0 WHERE id = 'OLDTEAM'").run();
  assert.deepEqual(heldIn(demo.orgId, sam.userId), [3, 6, 2, 1], 'whoever makes a team leads it');

  assert.equal((await del(admin.token, `/api/platform/demo-instances/${demo.orgId}/people/${sam.userId}`)).status, 200);
  assert.deepEqual(heldIn(demo.orgId, sam.userId), [0, 0, 0, 0], 'an archived team too');
  assert.deepEqual(app.ctx.db.prepare('SELECT unit_id, is_primary FROM unit_members WHERE user_id = ?').all(sam.userId), [{ unit_id: 'G8', is_primary: 1 }], 'their real unit stays, and is their primary');

  const intoTeam = (id: string) => {
    addMember(app.ctx, id, 'NEWTEAM', { primary: false });
    app.ctx.db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, created_at) VALUES (?, ?, ?, ?)').run(id, ownerRoleId('NEWTEAM'), 'NEWTEAM', new Date().toISOString());
  };
  intoTeam(al.userId);
  app.ctx.db.prepare('UPDATE demo_people SET until = ? WHERE user_id = ?').run(new Date(Date.now() - 1000).toISOString(), al.userId);
  assert.equal(endExpiredDemoAccess(app.ctx), 1);
  assert.deepEqual(heldIn(demo.orgId, al.userId), [0, 0, 0, 0], 'its date does the same');

  // Someone whose access ended while a team still held them is found by the same look, once, and it is on the record.
  intoTeam(al.userId);
  const ended = new Date(Date.now() + 1000).toISOString();
  app.ctx.db.prepare('UPDATE demo_people SET ended_at = ? WHERE user_id = ?').run(ended, al.userId);
  const entries = count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'demo_access_expired' AND subject_id = ?", al.userId);
  assert.equal(endExpiredDemoAccess(app.ctx), 1);
  assert.deepEqual(heldIn(demo.orgId, al.userId), [0, 0, 0, 0]);
  assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'demo_access_expired' AND subject_id = ?", al.userId), entries + 1);
  assert.equal(count('SELECT COUNT(*) AS n FROM demo_people WHERE user_id = ? AND ended_at = ?', al.userId, ended), 1, 'and it still says when their access ended');
  assert.equal(endExpiredDemoAccess(app.ctx), 0, 'once');

  // Someone a Unit Manager of the demonstration seats again after that is theirs to keep.
  app.ctx.db.prepare('UPDATE demo_people SET ended_at = ? WHERE user_id = ?').run(new Date(Date.now() - 60_000).toISOString(), al.userId);
  intoTeam(al.userId);
  assert.equal(endExpiredDemoAccess(app.ctx), 0);
  assert.equal(heldIn(demo.orgId, al.userId)[0], 1);
});

test('adding someone again gives them what is chosen now, and takes away what was chosen before', async () => {
  const again = async (access: string) => {
    const r = await addPeople(admin.token, demo.orgId, { people: [person('Kim', 'Shaw', 'kim.shaw@example.mil')], access });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return (r.body as DemoPeopleAdded).added[0];
  };
  const { userId } = await again('manager_and_leader');
  const root = (app.ctx.db.prepare('SELECT root_unit_id FROM organizations WHERE id = ?').get(demo.orgId) as { root_unit_id: string }).root_unit_id;
  const holds = () => [
    count("SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ? AND org_id = ? AND role = 'owner'", userId, demo.orgId),
    count('SELECT COUNT(*) AS n FROM member_roles WHERE user_id = ? AND role_id = ?', userId, ownerRoleId(root)),
  ];
  assert.deepEqual(holds(), [1, 1]);
  // Given by someone inside the demonstration, not by this form.
  app.ctx.db.prepare("INSERT INTO org_roles (org_id, user_id, role, created_at) VALUES (?, ?, 'records', ?)").run(demo.orgId, userId, new Date().toISOString());
  await again('leader');
  assert.deepEqual(holds(), [0, 1], 'a unit leader is no Lead Unit Manager');
  await again('manager');
  assert.deepEqual(holds(), [1, 0], 'nor the other way round');
  await again('member');
  assert.deepEqual(holds(), [0, 0], 'a member is neither');
  assert.equal(count("SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ? AND org_id = ? AND role = 'records'", userId, demo.orgId), 1, 'a role given there by someone else stays');
});

test('activity is counts of actions and sign-ins, day by day, and nothing anyone wrote', async () => {
  const r = await get(admin.token, `/api/platform/demo-instances/${demo.orgId}/activity`);
  assert.equal(r.status, 200);
  assert.equal(r.body.days.length, 14);
  const today = r.body.days.at(-1);
  assert.equal(today.day, zonedDay(app.ctx.config.timezone), 'today on the deployment’s calendar');
  assert.ok(today.actions > 0 && today.signIns >= 1, JSON.stringify(today));
  assert.deepEqual(Object.keys(today).sort(), ['actions', 'day', 'signIns']);
  assert.equal((await get(admin.token, '/api/platform/demo-instances/G8/activity')).status, 404);
});

test('a fresh copy starts again from the invented data with the same people, and archives the old one whole', async () => {
  const before = (await get(admin.token, '/api/platform/demo-instances')).body.instances[0] as DemoInstance;
  const trailBefore = count('SELECT COUNT(*) AS n FROM audit_log');
  const r = await post(admin.token, `/api/platform/demo-instances/${demo.orgId}/fresh-copy`);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const fresh = r.body as DemoInstance;
  assert.notEqual(fresh.orgId, demo.orgId);
  assert.equal(fresh.name, demo.name);
  assert.deepEqual(fresh.people.map((p) => [p.userId, p.access]).sort(), before.people.map((p) => [p.userId, p.access]).sort(), 'the same people, with the same access');
  assert.equal((await get(admin.token, `/api/platform/orgs/${demo.orgId}`)).body.organization.status, 'archived');
  assert.deepEqual((await get(admin.token, '/api/platform/demo-instances')).body.instances.map((i: DemoInstance) => i.orgId), [fresh.orgId]);
  assert.ok(count('SELECT COUNT(*) AS n FROM audit_log') > trailBefore, 'nothing was taken out of the trail');
  const pat = fresh.people.find((p) => p.username === 'pat.lee')!;
  assert.equal(count('SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ? AND org_id = ?', pat.userId, fresh.orgId), 1);
  assert.equal(count('SELECT COUNT(*) AS n FROM org_roles WHERE user_id = ? AND org_id = ?', pat.userId, demo.orgId), 0);
  assert.equal((await addPeople(admin.token, demo.orgId, { people: [person('Al', 'Ng', 'al.ng@example.mil')], access: 'member' })).status, 404, 'the old one takes nobody');
  assert.equal(lastAudit('demo_instance_refreshed')!.org_id, demo.orgId);
  demo = fresh;
});

test('someone whose access is ended is told so, as the page that ends it says they are', async () => {
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Lee', 'Marsh', 'lee.marsh@example.mil')], access: 'member' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [lee] = (r.body as DemoPeopleAdded).added;
  assert.equal((await del(admin.token, `/api/platform/demo-instances/${demo.orgId}/people/${lee.userId}`)).status, 200);
  // The page says "They leave the demonstration now and are told when they next sign in." Nothing was written for them.
  const told = app.ctx.db.prepare("SELECT kind, title, message, org_id FROM notifications WHERE user_id = ? AND title LIKE 'Your access to %'").all(lee.userId) as Array<{ kind: string; title: string; message: string | null; org_id: string | null }>;
  assert.deepEqual(told.map((n) => [n.kind, n.org_id]), [['unit', demo.orgId]]);
  assert.match(told[0].title, /^Your access to .+ ended$/);
  assert.match(told[0].message ?? '', /A Vantage Administrator ended it\. Your account stays yours\./);
});

test('an address mail cannot be sent to is refused when people are added, as every other address field refuses it', async () => {
  // Each of these passed the form's own pattern, made an account under it, and then no mail could reach it.
  for (const email of ['jordan.sample@example.mil,', 'jordan.sample@example.mil.', '<jordan.sample@example.mil>', 'jordan.sample@example.mil;', '"jordan"@example.mil', 'jordan.sample@exa_mple.mil']) {
    const res = await addPeople(admin.token, demo.orgId, { people: [person('Jordan', 'Sample', email)], access: 'member' });
    assert.equal(res.status, 400, `${email}: ${JSON.stringify(res.body)}`);
  }
  assert.equal(count("SELECT COUNT(*) AS n FROM users WHERE first_name = 'Jordan' AND last_name = 'Sample'"), 0, 'and no account is made under one');
  const plain = await addPeople(admin.token, demo.orgId, { people: [person('Jordan', 'Sample', ' Jordan.Sample@Example.mil ')], access: 'member' });
  assert.equal(plain.status, 201, JSON.stringify(plain.body));
  assert.equal(count("SELECT COUNT(*) AS n FROM users WHERE email = 'jordan.sample@example.mil'"), 1, 'a plain address is taken as before, trimmed and in lower case');
});

test('access that runs out on its date tells its person once, with the day it was given until on their calendar', async () => {
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Noor', 'Dated', 'noor.dated@example.mil')], access: 'member', days: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [noor] = (r.body as DemoPeopleAdded).added;
  app.ctx.db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run('Pacific/Honolulu', noor.userId);
  const until = new Date(Date.now() - 1000).toISOString();
  app.ctx.db.prepare('UPDATE demo_people SET until = ? WHERE user_id = ?').run(until, noor.userId);
  const told = () => app.ctx.db.prepare("SELECT kind, title, message, org_id FROM notifications WHERE user_id = ? AND title LIKE 'Your access to %'").all(noor.userId) as Array<{ kind: string; title: string; message: string | null; org_id: string | null }>;
  assert.equal(endExpiredDemoAccess(app.ctx), 1);
  // Their next sign-in showed no demonstration, and nothing said why.
  assert.deepEqual(told().map((n) => [n.kind, n.org_id, n.message]), [['unit', demo.orgId, `It was given until ${zonedDateOf('Pacific/Honolulu', until)}. Your account stays yours.`]]);
  assert.equal(endExpiredDemoAccess(app.ctx), 0);
  assert.equal(told().length, 1, 'once');
});

test('someone added as manager and leader whose date comes is told once by the whole expiry sweep, and the trail keeps the end of each role', async (t) => {
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Pat', 'Lapse', 'pat.lapse@example.mil')], access: 'manager_and_leader', days: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [pat] = (r.body as DemoPeopleAdded).added;
  // The form writes the unit role and the Unit Instance role with the date the access is given until.
  const until = new Date(Date.now() - 1000).toISOString();
  app.ctx.db.prepare('UPDATE demo_people SET until = ? WHERE user_id = ?').run(until, pat.userId);
  assert.equal(app.ctx.db.prepare('UPDATE org_roles SET expires_at = ? WHERE user_id = ? AND expires_at IS NOT NULL').run(until, pat.userId).changes, 1);
  assert.equal(app.ctx.db.prepare('UPDATE member_roles SET expires_at = ? WHERE user_id = ? AND expires_at IS NOT NULL').run(until, pat.userId).changes, 1);
  const notices = () => (app.ctx.db.prepare('SELECT title FROM notifications WHERE user_id = ? ORDER BY created_at, rowid').all(pat.userId) as Array<{ title: string }>).map((n) => n.title);
  assert.deepEqual(notices(), []);

  // The sweep as it runs each minute: the roles' dates, then the demonstration's. One lapse told them three times: two
  // notices that a role ended, and that their access ended.
  registerJobs(app.ctx);
  t.after(() => clearJobs(app.ctx));
  const run = await post(admin.token, '/api/platform/jobs/expiries/run');
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.deepEqual(notices(), [`Your access to ${demo.name} ended`]);
  assert.deepEqual(heldIn(demo.orgId, pat.userId), [0, 0, 0, 0]);
  // Nothing is lost from the trail for it: each role's end and the access's end are still there.
  const trail = (app.ctx.db.prepare("SELECT action FROM audit_log WHERE subject_id = ? AND action IN ('role_expired', 'org_role_expired', 'demo_access_expired') ORDER BY seq").all(pat.userId) as Array<{ action: string }>).map((e) => e.action);
  assert.deepEqual(trail, ['role_expired', 'org_role_expired', 'demo_access_expired']);

  // A role that runs out on its own date, with the access still running, is still told.
  const l = await addPeople(admin.token, demo.orgId, { people: [person('Lee', 'Lapse', 'lee.lapse@example.mil')], access: 'leader', days: 3 });
  assert.equal(l.status, 201, JSON.stringify(l.body));
  const [lee] = (l.body as DemoPeopleAdded).added;
  assert.equal(app.ctx.db.prepare('UPDATE member_roles SET expires_at = ? WHERE user_id = ? AND expires_at IS NOT NULL').run(until, lee.userId).changes, 1);
  assert.equal((await post(admin.token, '/api/platform/jobs/expiries/run')).status, 200);
  const hers = (app.ctx.db.prepare('SELECT title FROM notifications WHERE user_id = ?').all(lee.userId) as Array<{ title: string }>).map((n) => n.title);
  assert.equal(hers.length, 1, JSON.stringify(hers));
  assert.match(hers[0], /^Your .+ role ended$/);
});

test('activity counts a day as the deployment’s calendar has it, and a person’s sign-ins only while they had access', async () => {
  const zone = app.ctx.config.timezone;
  const r = await addPeople(admin.token, demo.orgId, { people: [person('Ava', 'Evening', 'ava.evening@example.mil'), person('Ben', 'Left', 'ben.left@example.mil')], access: 'member' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [ava, ben] = (r.body as DemoPeopleAdded).added;
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  app.ctx.db.prepare('UPDATE demo_people SET added_at = ? WHERE user_id IN (?, ?)').run(ago(5), ava.userId, ben.userId);
  app.ctx.db.prepare('UPDATE demo_people SET ended_at = ? WHERE user_id = ?').run(ago(2), ben.userId);
  const activity = async () => {
    const res = await get(admin.token, `/api/platform/demo-instances/${demo.orgId}/activity`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return new Map((res.body as DemoActivity).days.map((d) => [d.day, d]));
  };
  const before = await activity();
  // The last moment of yesterday on the deployment's calendar: west of Greenwich, already today's date in UTC.
  const yesterday = zonedDay(zone, -1);
  const lateYesterday = zonedDayBounds(zone, yesterday, yesterday)[1];
  const signIn = app.ctx.db.prepare("INSERT INTO audit_log (id, actor_id, action, at, entry_hash, category) VALUES (?, ?, 'login', ?, 'x', 'user')");
  signIn.run('activity-late', ava.userId, lateYesterday);
  signIn.run('activity-early', ava.userId, ago(6)); // before she was added: her account's own business
  signIn.run('activity-after', ben.userId, ago(1)); // after his access ended
  app.ctx.db.prepare("INSERT INTO audit_log (id, actor_id, action, org_id, at, entry_hash, category) VALUES ('activity-done', ?, 'create', ?, ?, 'x', 'user')").run(ava.userId, demo.orgId, lateYesterday);
  const after = await activity();
  assert.deepEqual([...after.keys()], Array.from({ length: 14 }, (_, i) => zonedDay(zone, i - 13)), 'the last 14 days of the deployment’s calendar, oldest first');
  const gained = [...after.values()].map((d) => [d.day, d.signIns - (before.get(d.day)?.signIns ?? 0)] as const).filter(([, n]) => n !== 0);
  assert.deepEqual(gained, [[yesterday, 1]], 'one sign-in, on the day it was made here');
  assert.equal(after.get(yesterday)!.actions - before.get(yesterday)!.actions, 1, 'and what was done late that day counts in it too');

  // Added again while her access still runs, to give her more: the day she was first added stands. A new day there
  // dropped the sign-ins she had made with access from their days, and the People list read "Not yet".
  const signInsByDay = (days: Map<string, DemoActivity['days'][number]>) => [...days.values()].map((d) => [d.day, d.signIns]);
  const again = await addPeople(admin.token, demo.orgId, { people: [person('Ava', 'Evening', 'ava.evening@example.mil')], access: 'manager' });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const listed = (again.body as DemoPeopleAdded).instance.people.find((p) => p.userId === ava.userId)!;
  assert.deepEqual([listed.access, listed.lastSignIn], ['manager', lateYesterday]);
  assert.deepEqual(signInsByDay(await activity()), signInsByDay(after), 'her sign-in yesterday still counts on its day');
  // Someone whose access had ended is added anew from today: a sign-in between the two is his account's own business.
  const back = await addPeople(admin.token, demo.orgId, { people: [person('Ben', 'Left', 'ben.left@example.mil')], access: 'member' });
  assert.equal(back.status, 201, JSON.stringify(back.body));
  const benNow = app.ctx.db.prepare('SELECT added_at, ended_at FROM demo_people WHERE user_id = ?').get(ben.userId) as { added_at: string; ended_at: string | null };
  assert.ok(benNow.added_at > ago(1) && benNow.ended_at === null, JSON.stringify(benNow));
  assert.deepEqual(signInsByDay(await activity()), signInsByDay(after));
});
