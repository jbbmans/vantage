import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, enroll, today, type TestApp } from './helpers.ts';
import { registerJobs, startSchedulers } from '../../server/app.ts';
import { clearJobs, jobRuns, jobStatus, runJobByHand, trackedJob, JOB_EXCEPTIONS_DAYS, JOB_RUNS_KEPT } from '../../server/services/operations.ts';
import { countDays, instanceTrend, serviceTrend, shiftDay, BACKFILL_DAYS, COUNTS_KEPT_DAYS } from '../../server/services/dailyCounts.ts';
import { auditRows } from '../../server/services/auditQuery.ts';
import { audit, orgAuditWhere } from '../../server/services/audit.ts';
import { SIGN_IN_ACTIONS } from '../../server/services/signInHealth.ts';
import { MAINTENANCE_TASKS } from '../../server/services/maintenance.ts';
import { zonedDayBounds } from '../../server/lib/clock.ts';
import { databaseSize } from '../../server/db/size.ts';
import type { SessionUser } from '../../server/context.ts';
import { ACTIVITY_FEED_SIZE } from '../../shared/trends.ts';
import type { OrgRole, PlatformRole } from '../../shared/permissions.ts';

/**
 * Scheduled jobs, trends, feeds and the Database page (ADR-0054): every run saved with its result and kept to its bounds,
 * Run now for the jobs that allow it and its refusals, daily counts that equal what the trails and the tiles count, feeds
 * that carry no EDIPI and keep to their own trail, and a Database page that restores, imports and downloads nothing.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person & { unitId: string };
let marine: Person;
let g1lead: Person;
const staff: Partial<Record<PlatformRole, Person>> = {};
const org: Partial<Record<OrgRole, Person>> = {};
const EDIPI = '1234567890';
const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const login = async (username: string) => (await app.login(username)).body.token as string;
const count = (sql: string, ...args: unknown[]) => (app.ctx.db.prepare(sql).get(...args) as { n: number }).n;
const asUser = (id: string) => ({ id }) as unknown as SessionUser;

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

/** A gate a test job waits on, opened by the test. */
function gate() {
  let open = () => {};
  const shut = new Promise<void>((resolve) => { open = resolve; });
  return { shut, open: () => open() };
}

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  staff.owner = op;
  staff.admin = await staffMember('jobsadmin', 'admin');
  staff.support = await staffMember('jobssupport', 'support');
  staff.auditor = await staffMember('jobsauditor', 'auditor');
  org.admin = await orgRoleHolder('jobsmgr', 'admin');
  org.auditor = await orgRoleHolder('jobsaud', 'auditor');
  marine = await app.register('jobsmarine');
  await enroll(app, op.token, 'G8', marine.id);
  marine.token = await login('jobsmarine');
  g1lead = await app.register('jobsg1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('jobsg1lead');
  registerJobs(app.ctx);
});
after(async () => { clearJobs(app.ctx); await app.close(); });

// Jobs

test('every staff role reads the jobs and their runs; only those who hold Controlled maintenance may run one', async () => {
  for (const role of Object.keys(staff) as PlatformRole[]) {
    const res = await get(staff[role]!.token, '/api/platform/jobs');
    assert.equal(res.status, 200, role);
    assert.equal(res.body.canRun, role === 'owner' || role === 'admin', role);
    assert.deepEqual(res.body.kept, { newest: JOB_RUNS_KEPT, exceptions: 200, days: JOB_EXCEPTIONS_DAYS });
    const sessions = res.body.jobs.find((j: { name: string }) => j.name === 'sessions');
    assert.equal(sessions.byHand, true);
    assert.equal(res.body.jobs.find((j: { name: string }) => j.name === 'recycle_bin').byHand, false, 'a purge runs only on its schedule');
    assert.equal((await get(staff[role]!.token, '/api/platform/jobs/sessions/runs')).status, 200, role);
  }
  for (const role of ['support', 'auditor'] as const) assert.equal((await post(staff[role]!.token, '/api/platform/jobs/sessions/run')).status, 403, role);
  for (const person of [org.admin!, marine]) {
    assert.equal((await get(person.token, '/api/platform/jobs')).status, 403);
    assert.equal((await post(person.token, '/api/platform/jobs/sessions/run')).status, 403);
  }
  // A job a Unit Instance could start would run the service's sweep: nothing under /api/orgs runs one.
  assert.equal((await post(org.admin!.token, '/api/orgs/G8/jobs/sessions/run')).status, 404);
});

test('a run started by hand answers its result, goes first in the history and is in the audit trail as job_run', async () => {
  const before = count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'job_run'");
  const res = await post(staff.admin!.token, '/api/platform/jobs/sessions/run');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const run = res.body.run;
  assert.equal(run.job, 'sessions');
  assert.equal(run.byHand, true);
  assert.equal(run.ok, true);
  assert.match(run.summary, /^\d+ expired sessions? removed\.$/);
  assert.ok(run.ms >= 0 && Date.parse(run.finishedAt) >= Date.parse(run.startedAt));

  const runs = await get(op.token, '/api/platform/jobs/sessions/runs');
  assert.equal(runs.body.runs[0].id, run.id);
  assert.equal(runs.body.runs[0].byName, 'Jobsadmin Marine', 'a viewer who reads the trail sees who started it');
  assert.equal(runs.body.runs[0].actorId, staff.admin!.id);
  const unnamed = await get(staff.support!.token, '/api/platform/jobs/sessions/runs');
  assert.deepEqual([unnamed.body.runs[0].id, unnamed.body.runs[0].actorId, unnamed.body.runs[0].byName], [run.id, null, null], 'Support sees the run, not who started it');

  assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'job_run'"), before + 1);
  const entry = app.ctx.db.prepare("SELECT actor_id, entity, entity_id, detail, org_id, unit_id FROM audit_log WHERE action = 'job_run' ORDER BY seq DESC LIMIT 1").get();
  assert.deepEqual({ ...entry as object }, { actor_id: staff.admin!.id, entity: 'job', entity_id: 'sessions', detail: 'Session prune', org_id: null, unit_id: null });

  const listed = (await get(op.token, '/api/platform/jobs')).body.jobs.find((j: { name: string }) => j.name === 'sessions');
  assert.equal(listed.lastSummary, run.summary);
  assert.ok(listed.runs >= 1);
});

test('Run now refuses a job this process does not run, one only on its schedule, one running now and one its rule refuses', async () => {
  const unknown = await post(op.token, '/api/platform/jobs/no_such_job/run');
  assert.deepEqual([unknown.status, unknown.body.code], [404, 'not_found']);
  const scheduled = await post(op.token, '/api/platform/jobs/recycle_bin/run');
  assert.deepEqual([scheduled.status, scheduled.body.code], [409, 'job_scheduled_only']);
  assert.match(scheduled.body.error, /^Purge runs only on its schedule\.$/);

  const g = gate();
  const start = trackedJob(app.ctx, 'test_gated', 'Gated test job', 60_000, async () => { await g.shut; return 'Opened.'; }, { byHand: {} });
  const scheduledRun = start();
  const busy = await post(op.token, '/api/platform/jobs/test_gated/run');
  assert.deepEqual([busy.status, busy.body.code], [409, 'job_running']);
  g.open();
  await scheduledRun;
  assert.equal(jobRuns(app.ctx, 'test_gated')[0].byHand, false, 'the scheduled run is saved as one');

  let refuse: string | null = 'Not while the test says so.';
  trackedJob(app.ctx, 'test_refusing', 'Refusing test job', 60_000, () => 'Ran.', { byHand: { refuse: () => refuse } });
  const refused = await post(op.token, '/api/platform/jobs/test_refusing/run');
  assert.deepEqual([refused.status, refused.body.code, refused.body.error], [409, 'job_refused', 'Not while the test says so.']);
  refuse = null;
  assert.equal((await post(op.token, '/api/platform/jobs/test_refusing/run')).status, 200);
  assert.equal(jobRuns(app.ctx, 'test_refusing').length, 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'job_run' AND entity_id = 'test_refusing'"), 1);
});

test('a run longer than the wait is answered as running, then saved with its result when it ends', async () => {
  const g = gate();
  trackedJob(app.ctx, 'test_slow', 'Slow test job', 60_000, async () => { await g.shut; return 'Finally done.'; }, { byHand: {} });
  const answer = await runJobByHand(app.ctx, asUser(op.id), 'test_slow', null, { waitMs: 20 });
  assert.ok('running' in answer && answer.running);
  assert.equal(jobStatus(app.ctx).find((j) => j.name === 'test_slow')!.running, true);
  assert.equal(jobRuns(app.ctx, 'test_slow').length, 0, 'nothing is saved while it runs');
  g.open();
  for (let i = 0; i < 50 && !jobRuns(app.ctx, 'test_slow').length; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  const [run] = jobRuns(app.ctx, 'test_slow');
  assert.deepEqual([run.byHand, run.actorId, run.ok, run.summary, run.startedAt], [true, op.id, true, 'Finally done.', answer.startedAt]);
});

test('a failed run is saved with its reason; the job carries on, and an unnamed viewer reads no path on the host', async () => {
  trackedJob(app.ctx, 'test_failing', 'Failing test job', 60_000, () => { throw new Error('Could not open /home/vantage/secret/feed.csv'); }, { byHand: {} });
  const res = await post(op.token, '/api/platform/jobs/test_failing/run');
  assert.equal(res.status, 200, 'the run happened; it failed');
  assert.deepEqual([res.body.run.ok, res.body.run.summary, res.body.run.error], [false, null, 'Could not open /home/vantage/secret/feed.csv']);
  const supportView = await get(staff.support!.token, '/api/platform/jobs/test_failing/runs');
  assert.ok(!supportView.text.includes('/home/vantage'), supportView.text);
  assert.match(supportView.body.runs[0].error, /feed\.csv/);
  const listed = (await get(staff.support!.token, '/api/platform/jobs')).body.jobs.find((j: { name: string }) => j.name === 'test_failing');
  assert.ok(!listed.lastError.includes('/home/vantage'));
  assert.equal(listed.status, 'warn');
});

test('each job keeps its newest runs, and its failures and runs by hand for a while longer; each job only its own', async () => {
  const run = trackedJob(app.ctx, 'test_many', 'Many test job', 60_000, () => 'Ran.');
  const old = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const insert = app.ctx.db.prepare('INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok, summary, error) VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL, ?)');
  insert.run('old-failure', 'test_many', 0, null, old(JOB_EXCEPTIONS_DAYS + 5), old(JOB_EXCEPTIONS_DAYS + 5), 0, 'Long ago.');
  insert.run('recent-failure', 'test_many', 0, null, old(3), old(3), 0, 'Three days ago.');
  insert.run('recent-by-hand', 'test_many', 1, op.id, old(4), old(4), 1, null);
  insert.run('old-by-hand', 'test_many', 1, op.id, old(JOB_EXCEPTIONS_DAYS + 1), old(JOB_EXCEPTIONS_DAYS + 1), 1, null);
  insert.run('other-job', 'test_other', 0, null, old(400), old(400), 1, null);
  for (let i = 0; i < JOB_RUNS_KEPT + 10; i += 1) await run();
  const ids = new Set((app.ctx.db.prepare("SELECT id FROM job_runs WHERE job = 'test_many'").all() as Array<{ id: string }>).map((r) => r.id));
  assert.equal(ids.size, JOB_RUNS_KEPT + 2, 'the newest runs, the recent failure and the recent run by hand');
  assert.ok(ids.has('recent-failure') && ids.has('recent-by-hand'));
  assert.ok(!ids.has('old-failure') && !ids.has('old-by-hand'));
  assert.equal(count("SELECT COUNT(*) AS n FROM job_runs WHERE id = 'other-job'"), 1, 'another job is not pruned by this one');
  assert.equal(jobRuns(app.ctx, 'test_many').length, JOB_RUNS_KEPT, 'the history lists the newest runs');
  assert.equal(jobRuns(app.ctx, 'test_many')[0].summary, 'Ran.');
});

test('a daily job runs when its last saved run is a day old, however recently the service started, and is late by that run', async () => {
  const { db } = app.ctx;
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const anchors = () => count("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'audit_chain_anchored'");
  const saved = () => count("SELECT COUNT(*) AS n FROM job_runs WHERE job = 'audit_anchor'");
  const lastRun = (hours: number | null) => {
    db.prepare("DELETE FROM job_runs WHERE job = 'audit_anchor'").run();
    if (hours !== null) db.prepare("INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok, summary) VALUES ('anchor-before', 'audit_anchor', 0, NULL, ?, ?, 1, 1, 'Anchored.')").run(hoursAgo(hours), hoursAgo(hours));
  };
  const listed = () => jobStatus(app.ctx).find((j) => j.name === 'audit_anchor')!;
  /** A new process that stays up this many minutes, with something written in the trail since the last anchor. Only its timers are moved on, so a case that turns on the time sets it back five minutes in. */
  const upFor = async (minutes: number, anHourOn?: () => void) => {
    audit(app.ctx, { actor_id: op.id, action: 'org_role_granted', entity: 'organization', entity_id: 'G8', detail: 'A change to anchor' });
    clearJobs(app.ctx);
    const before = anchors();
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const stop = startSchedulers(app.ctx);
    try {
      mock.timers.tick(5 * 60_000);
      anHourOn?.();
      mock.timers.tick((minutes - 5) * 60_000);
      // Each run is saved once its work has ended.
      await new Promise((resolve) => setImmediate(resolve));
    } finally { stop(); mock.timers.reset(); }
    return anchors() - before;
  };
  try {
    lastRun(25);
    assert.equal(await upFor(5), 1, 'a day since the last run: it runs soon after the start');
    lastRun(2);
    assert.equal(await upFor(5), 0, 'two hours since the last run: it is not due');
    assert.equal(saved(), 1, 'a look that finds nothing due saves no run');
    lastRun(23.9);
    assert.equal(await upFor(5), 0);
    lastRun(23.5);
    assert.equal(await upFor(61, () => lastRun(24.5)), 1, 'due half an hour after the start: the look an hour in runs it');
    // A service restarted every few hours since its first start has no saved run, and still comes to its first.
    lastRun(null);
    db.prepare("DELETE FROM meta WHERE key = 'long_jobs_since'").run();
    assert.equal(await upFor(5), 0, 'the first start of all begins the first day');
    assert.equal(listed().overdue, false);
    db.prepare("UPDATE meta SET value = ? WHERE key = 'long_jobs_since'").run(hoursAgo(25));
    assert.equal(await upFor(5), 1, 'a day after the first start it runs, whatever restarted between');

    lastRun(72);
    clearJobs(app.ctx);
    registerJobs(app.ctx);
    assert.equal(listed().overdue, true, 'three days since the last run is late straight after a start');
    assert.ok(Date.parse(listed().lastRunAt!) < Date.now() - 71 * 3_600_000, 'and the list says when that was');
    assert.equal(listed().everyMs, 24 * 3_600_000);
    lastRun(2);
    assert.equal(listed().overdue, false);
  } finally {
    lastRun(null);
    // The hour ran the hourly count as well, and its first run is a later test's subject.
    for (const table of ['service_daily_counts', 'instance_daily_counts']) db.prepare(`DELETE FROM ${table}`).run();
    clearJobs(app.ctx);
    registerJobs(app.ctx);
  }
});

test('the job run table says what each run is, and a run by hand names a person', () => {
  const at = new Date().toISOString();
  assert.throws(() => app.ctx.db.prepare("INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok) VALUES ('x1', 'sessions', 0, ?, ?, ?, 1, 1)").run(op.id, at, at), /CHECK/, 'a scheduled run has no person');
  assert.throws(() => app.ctx.db.prepare("INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok) VALUES ('x2', 'sessions', 2, NULL, ?, ?, 1, 1)").run(at, at), /CHECK/);
  assert.throws(() => app.ctx.db.prepare("INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok, summary) VALUES ('x3', 'sessions', 0, NULL, ?, ?, 1, 1, ?)").run(at, at, 'x'.repeat(301)), /CHECK/);
});

// Daily counts and trends

/** The entries a Unit Instance's audit trail shows for one calendar day of the deployment, counted from the trail itself. */
function trailEntries(orgId: string, day: string) {
  const [from, to] = zonedDayBounds(app.ctx.config.timezone, day, day);
  return auditRows(app.ctx, orgAuditWhere(app.ctx, orgId), {}, 1_000_000).filter((r) => String(r.at) >= from && String(r.at) <= to).length;
}
/** Each member of a Unit Instance (or anyone, for the service) who signed in on a day, counted once. */
function signedIn(orgId: string | null, day: string) {
  const [from, to] = zonedDayBounds(app.ctx.config.timezone, day, day);
  const members = new Set((app.ctx.db.prepare(orgId
    ? 'SELECT DISTINCT um.user_id AS id FROM unit_members um JOIN units un ON un.id = um.unit_id JOIN users u ON u.id = um.user_id AND u.active = 1 WHERE un.org_id = ?'
    : 'SELECT id FROM users').all(...(orgId ? [orgId] : [])) as Array<{ id: string }>).map((r) => r.id));
  const rows = app.ctx.db.prepare('SELECT actor_id, action, at, org_id, unit_id FROM audit_log WHERE actor_id IS NOT NULL').all() as Array<{ actor_id: string; action: string; at: string; org_id: string | null; unit_id: string | null }>;
  const actions = new Set<string>(SIGN_IN_ACTIONS);
  return new Set(rows.filter((r) => actions.has(r.action) && r.at >= from && r.at <= to && r.org_id === null && r.unit_id === null && members.has(r.actor_id)).map((r) => r.actor_id)).size;
}
const dayTotal = (day: string) => count('SELECT COUNT(*) AS n FROM audit_log WHERE at >= ? AND at <= ?', ...zonedDayBounds(app.ctx.config.timezone, day, day));

test("today's trend is what the trail and the Unit Instance's tile count now, and no other instance's", async () => {
  const day = today();
  // Something in each instance's own trail.
  audit(app.ctx, { actor_id: g1lead.id, action: 'org_role_granted', entity: 'organization', entity_id: 'G1', org_id: 'G1', detail: 'A G-1 change' });
  audit(app.ctx, { actor_id: org.admin!.id, action: 'org_role_granted', entity: 'organization', entity_id: 'G8', org_id: 'G8', detail: 'A G-8 change' });
  for (const [id, token] of [['G8', org.admin!.token], ['G1', g1lead.token]] as const) {
    const res = await get(token, `/api/orgs/${id}/trends`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.days.length, 30);
    assert.equal(res.body.to, day);
    assert.equal(res.body.from, shiftDay(day, -29));
    assert.equal(res.body.timezone, app.ctx.config.timezone);
    const last = res.body.days.at(-1);
    assert.equal(last.day, day);
    const tile = (await get(token, `/api/orgs/${id}/home`)).body.tile;
    assert.deepEqual([last.members, last.files, last.bytes], [tile.users.members, tile.storage.files, tile.storage.bytes], `${id}: the tile's own figures`);
    assert.equal(last.auditEntries, trailEntries(id, day), `${id}: the entries its trail shows today`);
    assert.equal(last.signedIn, signedIn(id, day), `${id}: its members who signed in today`);
    // Founded today, nothing counted yet: nothing is drawn for the days before.
    assert.ok(res.body.days.slice(0, -1).every((d: Record<string, unknown>) => Object.entries(d).every(([k, v]) => k === 'day' || v === null)));
  }
  assert.equal((await get(g1lead.token, '/api/orgs/G1/trends')).body.days.at(-1).signedIn, 1, 'G-1 counts its own Lead Unit Manager, no one of G-8');
  assert.ok((await get(org.admin!.token, '/api/orgs/G8/trends')).body.days.at(-1).signedIn >= 4);

  const service = (await get(staff.support!.token, '/api/platform/trends')).body.days.at(-1);
  assert.equal(service.accounts, count('SELECT COUNT(*) AS n FROM users WHERE active = 1'));
  assert.equal(service.instances, 2);
  assert.equal(service.signedIn, signedIn(null, day));
  assert.equal(service.auditEntries, dayTotal(day));
  assert.ok(Math.abs(service.databaseBytes - databaseSize(app.ctx.db).bytes) < 1_048_576);
  assert.equal((await get(staff.support!.token, '/api/platform/orgs/G1/trends')).status, 200);
  assert.equal((await get(staff.support!.token, '/api/platform/orgs/NOPE/trends')).status, 404);
  assert.equal((await get(g1lead.token, '/api/orgs/G8/trends')).status, 404);
  assert.equal((await get(org.admin!.token, '/api/platform/trends')).status, 403);
  assert.equal((await get(marine.token, '/api/orgs/G8/trends')).status, 404);
});

test('the hourly count stores each day as the trail counts it, fills the last 30 days once, counts again a day counted before it ended, and keeps two years', async () => {
  const day = today();
  const tomorrow = Date.now() + 86_400_000;
  const stamp = new Date().toISOString();
  const kept = [shiftDay(day, -(COUNTS_KEPT_DAYS - 1)), shiftDay(day, -400)];
  for (const d of [shiftDay(day, -COUNTS_KEPT_DAYS - 3), ...kept]) {
    app.ctx.db.prepare('INSERT INTO service_daily_counts (day, signed_in, audit_entries, counted_at) VALUES (?, 1, 1, ?)').run(d, stamp);
    app.ctx.db.prepare("INSERT INTO instance_daily_counts (org_id, day, signed_in, audit_entries, counted_at) VALUES ('G8', ?, 1, 1, ?)").run(d, stamp);
  }
  try {
    assert.equal(countDays(app.ctx).days, BACKFILL_DAYS, 'the first count fills the last 30 days');
    assert.equal(countDays(app.ctx).days, 2, 'later counts recount only today and yesterday');
    // A day last counted while it was still going (the service then stopped for days) is counted again in full.
    const early = shiftDay(day, -5);
    app.ctx.db.prepare('UPDATE service_daily_counts SET audit_entries = 999999, counted_at = ? WHERE day = ?').run(zonedDayBounds(app.ctx.config.timezone, early, early)[0], early);
    assert.equal(countDays(app.ctx).days, 3, 'today, yesterday and the day counted early');
    assert.equal(count('SELECT audit_entries AS n FROM service_daily_counts WHERE day = ?', early), dayTotal(early));
    assert.equal(countDays(app.ctx).days, 2, 'and then it is done');
    assert.equal(count('SELECT COUNT(*) AS n FROM service_daily_counts WHERE day < ?', kept[0]), 0, 'older than two years goes');
    assert.equal(count('SELECT COUNT(*) AS n FROM instance_daily_counts WHERE day < ?', kept[0]), 0, "and an instance's with it");
    for (const d of kept) {
      assert.equal(count('SELECT COUNT(*) AS n FROM service_daily_counts WHERE day = ?', d), 1, `${d} is kept`);
      assert.equal(count("SELECT COUNT(*) AS n FROM instance_daily_counts WHERE org_id = 'G8' AND day = ?", d), 1, `${d} is kept for the instance`);
    }
  } finally {
    for (const d of kept) {
      app.ctx.db.prepare('DELETE FROM service_daily_counts WHERE day = ?').run(d);
      app.ctx.db.prepare("DELETE FROM instance_daily_counts WHERE org_id = 'G8' AND day = ?").run(d);
    }
  }
  // An instance has no days before it was founded.
  assert.equal(count("SELECT COUNT(*) AS n FROM instance_daily_counts WHERE org_id = 'G1'"), 1);
  const stored = app.ctx.db.prepare("SELECT * FROM instance_daily_counts WHERE org_id = 'G8' AND day = ?").get(day) as Record<string, number>;
  const tile = (await get(org.admin!.token, '/api/orgs/G8/home')).body.tile;
  assert.deepEqual([stored.members, stored.files, stored.bytes], [tile.users.members, tile.storage.files, tile.storage.bytes]);

  // Tomorrow, today is counted once more from the trail and read back as stored: the same numbers.
  countDays(app.ctx, tomorrow);
  try {
    const asStored = instanceTrend(app.ctx, 'G8', 30, tomorrow).days.find((d) => d.day === day)!;
    assert.equal(asStored.auditEntries, trailEntries('G8', day));
    assert.equal(asStored.signedIn, signedIn('G8', day));
    assert.equal(asStored.members, tile.users.members, "the standing figures are today's last count");
    const svc = serviceTrend(app.ctx, 90, tomorrow);
    assert.equal(svc.days.length, 90);
    assert.equal(svc.days.find((d) => d.day === day)!.auditEntries, dayTotal(day));
  } finally {
    app.ctx.db.prepare('DELETE FROM instance_daily_counts WHERE day > ?').run(day);
    app.ctx.db.prepare('DELETE FROM service_daily_counts WHERE day > ?').run(day);
  }

  const res = await post(op.token, '/api/platform/jobs/daily_counts/run');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.run.summary, 'Counted 2 days for the service and 2 Unit Instances.');
});

test('a trend reads 30 or 90 days and nothing else', async () => {
  assert.equal((await get(op.token, '/api/platform/trends?days=90')).body.days.length, 90);
  assert.equal((await get(op.token, '/api/platform/orgs/G8/trends?days=90')).body.days.length, 90);
  assert.equal((await get(org.auditor!.token, '/api/orgs/G8/trends?days=90')).body.days.length, 90);
  for (const days of ['7', '365', 'x', '30.5']) assert.equal((await get(op.token, `/api/platform/trends?days=${days}`)).status, 400, days);
});

test('a trend names the first day each kind of figure was kept, so a stopped day is never taken for a day before the counting began', async () => {
  // Its own service, so the days it invents touch no other test: the count first ran 40 days ago, and the service was
  // stopped for the whole of two days soon after.
  const fresh = await startApp();
  try {
    const operator = await fresh.setupOperator();
    const day = today();
    // The middle of a calendar day, whatever the clock did in between.
    const noon = (d: string) => Date.parse(zonedDayBounds(fresh.ctx.config.timezone, d, d)[0]) + 12 * 3_600_000;
    // Nothing is kept yet. Today is counted as a trend is read, so today is the first day of both kinds.
    assert.deepEqual(serviceTrend(fresh.ctx, 30).began, { happened: day, standing: day });
    assert.deepEqual(instanceTrend(fresh.ctx, 'G8', 30).began, { happened: day, standing: day });

    // The Unit Instance is 60 days old, older than the count, as one is where the count is switched on later.
    const founded = shiftDay(day, -60);
    fresh.ctx.db.prepare("UPDATE organizations SET created_at = ? WHERE id = 'G8'").run(new Date(noon(founded)).toISOString());
    const first = shiftDay(day, -40);
    const stopped = [shiftDay(day, -35), shiftDay(day, -34)];
    for (let ago = 40; ago >= 0; ago -= 1) if (!stopped.includes(shiftDay(day, -ago))) countDays(fresh.ctx, noon(shiftDay(day, -ago)));

    // What happened on a day is read back from the trail, so it reaches 29 days before the first count, though never
    // before a Unit Instance was founded. A day's standing figures are taken on the day itself, so they begin with the
    // first count.
    const service = serviceTrend(fresh.ctx, 90);
    assert.deepEqual(service.began, { happened: shiftDay(first, -(BACKFILL_DAYS - 1)), standing: first });
    const instance = instanceTrend(fresh.ctx, 'G8', 90);
    assert.deepEqual(instance.began, { happened: founded, standing: first });
    for (const d of service.days) {
      assert.equal(d.signedIn === null, d.day < service.began.happened, `${d.day}: what happened is kept from the first day the count reached`);
      assert.equal(d.accounts === null, d.day < first || stopped.includes(d.day), `${d.day}: standing figures are missing before the first count and on a stopped day`);
    }
    for (const d of instance.days) {
      assert.equal(d.signedIn === null, d.day < founded, `${d.day}: the Unit Instance has no days before it was founded`);
      assert.equal(d.members === null, d.day < first || stopped.includes(d.day), `${d.day} for the Unit Instance`);
    }

    // Read six days ago, the 30 days open with the two stopped days. They are later than the first count, so the page
    // can say that the count did not run, where it said the counting had not begun.
    const later = serviceTrend(fresh.ctx, 30, noon(shiftDay(day, -6)));
    assert.deepEqual(later.days.slice(0, 3).map((d) => [d.day, d.accounts === null]), [[stopped[0], true], [stopped[1], true], [shiftDay(day, -33), false]]);
    assert.equal(later.began.standing, first);
    assert.ok(later.days[0].day > later.began.standing);
    const laterInstance = instanceTrend(fresh.ctx, 'G8', 30, noon(shiftDay(day, -6)));
    assert.deepEqual([laterInstance.days[0].members, laterInstance.days[1].members, laterInstance.began.standing], [null, null, first]);

    // Each read of a trend carries it.
    const whole = await fresh.call('GET', '/api/platform/trends', { token: operator.token });
    assert.deepEqual([whole.status, whole.body.began], [200, service.began]);
    for (const path of ['/api/platform/orgs/G8/trends', '/api/orgs/G8/trends?days=90']) {
      const res = await fresh.call('GET', path, { token: operator.token });
      assert.deepEqual([res.status, res.body.began], [200, instance.began], path);
    }
  } finally { await fresh.close(); }
});

test('a Unit Instance that goes takes its counts with it', () => {
  const at = new Date().toISOString();
  app.ctx.db.prepare("INSERT INTO organizations (id, slug, name, status, created_at, updated_at) VALUES ('TMP', 'tmp', 'Temporary', 'active', ?, ?)").run(at, at);
  app.ctx.db.prepare('INSERT INTO instance_daily_counts (org_id, day, signed_in, audit_entries, counted_at) VALUES (?, ?, 0, 0, ?)').run('TMP', today(), at);
  app.ctx.db.prepare("DELETE FROM organizations WHERE id = 'TMP'").run();
  assert.equal(count("SELECT COUNT(*) AS n FROM instance_daily_counts WHERE org_id = 'TMP'"), 0);
});

// Activity feeds

test("the service's feed is its trail's newest entries, for the staff who read the trail, with no EDIPI and no address", async () => {
  app.ctx.db.prepare('UPDATE users SET last_name = ? WHERE id = ?').run(`Marine ${EDIPI}`, staff.auditor!.id);
  try {
    audit(app.ctx, { actor_id: staff.auditor!.id, action: 'job_run', entity: 'job', entity_id: 'sessions', detail: `Asked about ${EDIPI} by phone`, ip: '10.1.2.3' });
    for (const role of ['owner', 'admin', 'auditor'] as const) {
      const res = await get(staff[role]!.token, '/api/platform/activity');
      assert.equal(res.status, 200, role);
      assert.ok(res.body.items.length > 0 && res.body.items.length <= ACTIVITY_FEED_SIZE);
      assert.ok(!res.text.includes(EDIPI), res.text);
      assert.ok(!res.text.includes('10.1.2.3'));
      for (const item of res.body.items) assert.deepEqual(Object.keys(item).sort(), ['action', 'actor', 'at', 'category', 'detail', 'entity', 'seq', 'times', 'times_more']);
      const newest = res.body.items[0];
      assert.deepEqual([newest.action, newest.actor, newest.detail], ['job_run', 'Jobsauditor Marine ••••••7890', 'Asked about ••••••7890 by phone']);
      const seqs = res.body.items.map((i: { seq: number }) => i.seq);
      assert.deepEqual(seqs, [...seqs].sort((a, b) => b - a));
      assert.equal(count(`SELECT COUNT(*) AS n FROM audit_log WHERE seq IN (${seqs.map(() => '?').join(', ')}) AND org_id IS NULL AND unit_id IS NULL`, ...seqs), seqs.length);
    }
    assert.equal((await get(staff.support!.token, '/api/platform/activity')).status, 403);
  } finally { app.ctx.db.prepare("UPDATE users SET last_name = 'Marine' WHERE id = ?").run(staff.auditor!.id); }
});

test('entries that repeat one after another are one line of the feed with a count, so a burst pushes nothing off it', async () => {
  // A prune started by hand, then the forty idle sessions it ended: each is an entry of its own in the trail.
  audit(app.ctx, { actor_id: staff.admin!.id, action: 'job_run', entity: 'job', entity_id: 'sessions', detail: 'Session prune' });
  app.ctx.db.transaction(() => { for (let i = 0; i < 40; i += 1) audit(app.ctx, { action: 'session_expired', entity: 'session', detail: 'idle' }); })();
  const feed = (await get(staff.owner!.token, '/api/platform/activity')).body.items as Array<{ action: string; times: number; times_more: boolean; seq: number }>;
  assert.deepEqual([feed[0].action, feed[0].times, feed[0].times_more], ['session_expired', 40, false]);
  assert.deepEqual([feed[1].action, feed[1].times], ['job_run', 1], 'the job that ended them is still on the feed, next');
  assert.ok(feed.length <= ACTIVITY_FEED_SIZE);
  assert.equal(feed[0].seq, count('SELECT MAX(seq) AS n FROM audit_log WHERE org_id IS NULL AND unit_id IS NULL'), 'a line carries its newest entry');
  // A run longer than the feed reads back says its count is not the whole of it.
  app.ctx.db.transaction(() => { for (let i = 0; i < ACTIVITY_FEED_SIZE * 25 + 5; i += 1) audit(app.ctx, { action: 'session_expired', entity: 'session', detail: 'absolute' }); })();
  const long = (await get(staff.owner!.token, '/api/platform/activity')).body.items as Array<{ action: string; times: number; times_more: boolean }>;
  assert.deepEqual([long.length, long[0].times, long[0].times_more], [1, ACTIVITY_FEED_SIZE * 25, true]);
});

test("a Unit Instance's feed is its own trail's newest entries, for the roles that read it", async () => {
  // A username Vantage made from a card is an EDIPI: it is never shown, even for someone with no name.
  app.ctx.db.prepare("UPDATE users SET username = ?, first_name = '', last_name = '' WHERE id = ?").run(`edipi-${EDIPI}`, org.auditor!.id);
  audit(app.ctx, { actor_id: g1lead.id, action: 'org_role_granted', entity: 'organization', entity_id: 'G1', org_id: 'G1', detail: 'G-1 only' });
  audit(app.ctx, { actor_id: org.auditor!.id, action: 'org_role_granted', entity: 'organization', entity_id: 'G8', org_id: 'G8', detail: `Roster ${EDIPI}`, ip: '10.9.9.9' });
  for (const person of [org.admin!, org.auditor!, op]) {
    const res = await get(person.token, '/api/orgs/G8/activity');
    assert.equal(res.status, 200);
    assert.ok(!res.text.includes(EDIPI) && !res.text.includes('10.9.9.9') && !res.text.includes('G-1 only'), res.text);
    assert.deepEqual([res.body.items[0].detail, res.body.items[0].actor], ['Roster ••••••7890', null]);
    const seqs = res.body.items.map((i: { seq: number }) => i.seq);
    const own = count(`SELECT COUNT(*) AS n FROM audit_log al LEFT JOIN units un ON un.id = al.unit_id WHERE al.seq IN (${seqs.map(() => '?').join(', ')}) AND (al.org_id = 'G8' OR (al.org_id IS NULL AND un.org_id = 'G8'))`, ...seqs);
    assert.equal(own, seqs.length, 'every entry is from G-8');
  }
  assert.equal((await get(g1lead.token, '/api/orgs/G1/activity')).body.items[0].detail, 'G-1 only');
  assert.equal((await get(g1lead.token, '/api/orgs/G8/activity')).status, 404);
  assert.equal((await get(marine.token, '/api/orgs/G8/activity')).status, 404);
});

// The Database page

/** Every key in an answer, at any depth. */
const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]) : []);

test('the Database page brings the database together and offers no restore, import, download or SQL', async () => {
  const res = await get(op.token, '/api/platform/database');
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body).sort(), ['backups', 'canReview', 'canRun', 'checks', 'instanceNames', 'maintenance', 'schema', 'size', 'sizeTrend', 'tasks', 'upgrades', 'upkeep']);
  assert.deepEqual(res.body.tasks.map((t: { key: string }) => t.key), Object.keys(MAINTENANCE_TASKS), 'the tasks are the fixed list');
  assert.ok(res.body.checks.length > 0 && res.body.checks.every((c: { id: string }) => ['database', 'disk', 'upkeep', 'backup', 'schema', 'upgrade'].includes(c.id)));
  assert.equal(res.body.sizeTrend.length, 90);
  assert.ok(res.body.size.maxBytes > 0 && res.body.size.bytes > 0);
  assert.ok(Math.abs(res.body.sizeTrend.at(-1).bytes - res.body.size.bytes) < 1_048_576, "the graph's last column is the size shown");
  assert.equal(res.body.upkeep.job, null, 'upkeep runs on a file; this database is in memory');
  assert.deepEqual([res.body.canRun, res.body.canReview], [true, true]);
  // What it says of past restores and imports is dates; it names no way to start one, nor any SQL.
  const keys = keysOf(res.body);
  for (const word of [/^restore/i, /^import/i, /download/i, /sql/i, /query/i]) assert.ok(!keys.some((k) => word.test(k)), `${word}: ${keys.filter((k) => word.test(k))}`);
  for (const path of ['/api/platform/import', '/api/platform/backup', '/api/platform/export', 'restore.ts --']) assert.ok(!res.text.includes(path), path);
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await app.call(method, '/api/platform/database', { token: op.token, body: { sql: 'DROP TABLE users' } })).status, 404, method);
  assert.equal(count("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'users'"), 1);

  for (const role of ['support', 'auditor'] as const) {
    const seen = await get(staff[role]!.token, '/api/platform/database');
    assert.equal(seen.status, 200, role);
    assert.deepEqual([seen.body.canRun, seen.body.canReview], [false, false], role);
  }
  assert.equal((await get(org.admin!.token, '/api/platform/database')).status, 403);
});

test('upkeep by hand runs whether due or not, never during maintenance, and the Database page shows its runs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-jobs-'));
  const disk = await startApp({ VANTAGE_DB: join(dir, 'vantage.db') });
  try {
    const owner = await disk.setupOperator();
    registerJobs(disk.ctx);
    const ran = await disk.call('POST', '/api/platform/jobs/database_upkeep/run', { token: owner.token });
    assert.equal(ran.status, 200, JSON.stringify(ran.body));
    assert.equal(ran.body.run.ok, true, JSON.stringify(ran.body));
    const first = (await disk.call('GET', '/api/platform/database', { token: owner.token })).body.upkeep.last.at as string;
    // Again at once: not due, and it does the work all the same, so its record is the new one.
    const again = await disk.call('POST', '/api/platform/jobs/database_upkeep/run', { token: owner.token });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.run.ok, true);
    assert.match(again.body.run.summary, /^No damage found\./);
    const page = await disk.call('GET', '/api/platform/database', { token: owner.token });
    assert.deepEqual(page.body.upkeep.runs.map((r: { id: string }) => r.id), [again.body.run.id, ran.body.run.id]);
    assert.equal(page.body.upkeep.job.name, 'database_upkeep');
    assert.equal(page.body.upkeep.last.outcome, 'done');
    assert.ok(page.body.upkeep.last.at > first, 'the upkeep record is the second run\'s');

    assert.equal((await disk.call('POST', '/api/platform/maintenance', { token: owner.token, body: { enabled: true, reason: 'Testing upkeep by hand' } })).status, 200);
    const refused = await disk.call('POST', '/api/platform/jobs/database_upkeep/run', { token: owner.token });
    assert.deepEqual([refused.status, refused.body.code], [409, 'job_refused']);
    assert.match(refused.body.error, /maintenance/);
    assert.equal((await disk.call('GET', '/api/platform/database', { token: owner.token })).body.maintenance, true);
    assert.equal((await disk.call('POST', '/api/platform/maintenance', { token: owner.token, body: { enabled: false } })).status, 200);
  } finally { clearJobs(disk.ctx); await disk.close(); rmSync(dir, { recursive: true, force: true }); }
});
