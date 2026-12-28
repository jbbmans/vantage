import { statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AppContext, SessionUser } from '../context.ts';
import { AUDITED_FROM, metaGet, metaSet, migrationHistory, MIGRATION_CATALOG, NEW_DATABASE, SCHEMA_VERSION, timeframeViolations } from '../db/index.ts';
import { databaseSize } from '../db/size.ts';
import { lastUpkeep, problemCount } from './databaseUpkeep.ts';
import { VERSION } from '../version.ts';
import { newId, now } from '../lib/ids.ts';
import { parseJson } from '../lib/json.ts';
import { conflict, notFound } from '../lib/errors.ts';
import { audit, type ChainCheck } from './audit.ts';
import { recentTrailCheck } from './recovery.ts';
import { auditForwardingStatus } from './auditSink.ts';
import { backupHistory } from './backupLog.ts';
import { drillHistory } from './drillLog.ts';
import { restoreHistory } from './restoreLog.ts';
import { upgradeHistory } from '../db/upgrades.ts';
import { signInChecks } from './signInHealth.ts';
import { seatedOrgRole } from '../authz/scope.ts';
import type { HealthCheck, HealthStatus } from '../../shared/consoleHome.ts';
import { notFoundTally } from '../lib/notFoundTally.ts';
import type { BackupStatus, HealthReport, JobRun, JobState, JobStatus, MigrationStatus, Release, SavedRun, VersionStatus } from '../../shared/api/platform.ts';

/**
 * The service's operational state for the Vantage Administrator console (ADR-0011): which build runs, whether the
 * database's schema matches it, when it was last backed up, whether the scheduled jobs run, and a health report over all
 * of it. Everything here describes the service. No Unit Instance's records are read: counts of rows at most.
 */

export type { HealthCheck, HealthStatus };

/** The worst of several checks: any failure fails, then any warning warns; info alone is ok. */
export const worstStatus = (statuses: HealthStatus[]): HealthStatus => (statuses.includes('fail') ? 'fail' : statuses.includes('warn') ? 'warn' : 'ok');

// Releases

export type { Release };
const RELEASES_KEPT = 20;
const running = new WeakMap<AppContext, { build: string; client: string | null; startedAt: string }>();

/**
 * Notes the build this process serves, and adds it to the database's release history when it differs from the last.
 * A new release (another version, build or commit) is a deployment, and goes in the audit trail; a restart of the same
 * one does not (ADR-0013).
 */
export function recordRelease(ctx: AppContext, { build, client }: { build: string; client: string | null }) {
  const startedAt = now();
  running.set(ctx, { build, client, startedAt });
  const history = releaseHistory(ctx);
  const last = history.at(-1);
  if (last && last.version === VERSION && last.build === build) return;
  metaSet(ctx.db, 'release_history', JSON.stringify([...history, { version: VERSION, build, client, firstStartedAt: startedAt }].slice(-RELEASES_KEPT)));
  const from = last ? `; replaces ${last.version} build ${String(last.build).slice(0, 40)}` : '; the first release this database records';
  audit(ctx, { actor_id: null, action: 'release_deployed', entity: 'release', entity_id: VERSION, detail: `${VERSION} build ${build.slice(0, 64)}${client && client !== build ? `, client ${client}` : ''}${from}` });
}

export function releaseHistory(ctx: AppContext): Release[] {
  const list = parseJson<unknown>(metaGet(ctx.db, 'release_history'), []);
  return Array.isArray(list) ? (list as Release[]) : [];
}

export function versionStatus(ctx: AppContext): VersionStatus {
  const self = running.get(ctx);
  const releases = releaseHistory(ctx);
  return {
    version: VERSION,
    build: self?.build ?? VERSION,
    client: self?.client ?? null,
    node: process.version,
    startedAt: self?.startedAt ?? null,
    uptime: Math.round(process.uptime()),
    releases: releases.slice(-10).reverse(),
  };
}

// Schema and migrations

export function migrationStatus(ctx: AppContext): MigrationStatus {
  const database = Number(metaGet(ctx.db, 'schema_version') || 0);
  const history = migrationHistory(ctx.db);
  const byId = new Map(history.map((run) => [run.id, run]));
  const since = parseJson<{ at: string; schema: number } | null>(metaGet(ctx.db, 'migration_history_since'), null);
  const orgs = parseJson<{ at?: string; organizations?: number } | null>(metaGet(ctx.db, 'org_migration'), null);
  const boundary = parseJson<{ at?: string; found?: Record<string, number> } | null>(metaGet(ctx.db, 'instance_boundary_violations'), null);
  const notes: string[] = [];
  if (orgs?.at) notes.push(`Unit Instances were introduced on ${orgs.at.slice(0, 10)}; ${orgs.organizations ?? 0} were made from the units that existed then.`);
  if (boundary?.found && Object.keys(boundary.found).length) {
    const total = Object.values(boundary.found).reduce((n, v) => n + Number(v || 0), 0);
    notes.push(`${total} rows were already joined across a Unit Instance boundary when isolation began (${Object.keys(boundary.found).join(', ')}). They were kept; only new crossings are refused.`);
  }
  // Counted as they stand, so the note goes once each is put in order (ADR-0018).
  const outOfOrder = timeframeViolations(ctx.db);
  if (Object.keys(outOfOrder).length) {
    const total = Object.values(outOfOrder).reduce((n, v) => n + v, 0);
    notes.push(`${total} record${total === 1 ? ' ends' : 's end'} before ${total === 1 ? 'it starts' : 'they start'} (${Object.entries(outOfOrder).map(([t, n]) => `${t} ${n}`).join(', ')}), entered before Vantage refused dates out of order. ${total === 1 ? 'It was' : 'They were'} kept; whoever next changes the dates is asked to put them in order.`);
  }
  return {
    code: SCHEMA_VERSION,
    database,
    state: database === SCHEMA_VERSION ? 'current' : database < SCHEMA_VERSION ? 'behind' : 'ahead',
    historySince: since,
    catalog: MIGRATION_CATALOG.map((m) => ({ ...m, applied: m.id <= database, run: byId.get(m.id) ?? null })),
    notes,
  };
}

/**
 * Writes each migration this database ran and has not yet audited into the audit trail, once: at start-up, as soon as
 * the context can write entries. A new database writes one entry naming the schema it was created at instead of one
 * per migration. `migration_audited_through` keeps it to once across restarts (ADR-0013); migrate() sets it to the schema
 * an older build left, so what this start ran is audited however far back that was.
 */
export function auditMigrations(ctx: AppContext) {
  const { db } = ctx;
  const schema = Number(metaGet(db, 'schema_version') || 0);
  const stored = metaGet(db, 'migration_audited_through');
  if (stored === NEW_DATABASE) {
    const name = MIGRATION_CATALOG.find((m) => m.id === schema)?.name ?? 'none';
    audit(ctx, { actor_id: null, action: 'schema_migrated', entity: 'schema', entity_id: String(schema), detail: `database created at schema ${schema} (${name}) under ${VERSION}` });
    metaSet(db, 'migration_audited_through', String(schema));
    return;
  }
  const through = stored === null ? AUDITED_FROM - 1 : Number(stored);
  if (through >= schema) return;
  const runs = new Map(migrationHistory(db).map((run) => [run.id, run]));
  for (const m of MIGRATION_CATALOG) {
    if (m.id <= through || m.id > schema) continue;
    const run = runs.get(m.id);
    audit(ctx, { actor_id: null, action: 'schema_migrated', entity: 'schema', entity_id: String(m.id), detail: `${m.name}: schema ${m.id - 1} to ${m.id}${run ? ` at ${run.at} in ${run.ms} ms under ${run.version}` : ''}` });
  }
  metaSet(db, 'migration_audited_through', String(schema));
}

// Backups

/** The last backups Vantage knows of, and whether the newest is within VANTAGE_BACKUP_MAX_AGE_HOURS. */
export function backupStatus(ctx: AppContext, at = Date.now()): BackupStatus {
  const history = backupHistory(ctx.db);
  const last = history.at(-1) ?? null;
  const maxAgeHours = ctx.config.operations.backupMaxAgeHours;
  const ageHours = last ? Math.max(0, (at - Date.parse(last.at)) / 3_600_000) : null;
  const archive = (action: string) => (ctx.db.prepare('SELECT MAX(at) AS at FROM audit_log WHERE action = ? AND org_id IS NULL AND unit_id IS NULL').get(action) as { at: string | null }).at;
  return {
    state: !last ? 'never' : (ageHours ?? 0) > maxAgeHours ? 'stale' : 'fresh',
    last,
    ageHours: ageHours === null ? null : Math.round(ageHours * 10) / 10,
    maxAgeHours,
    browserBackups: ctx.config.security.browserBackups,
    history: [...history].reverse(),
    // The restore drills run against this database, newest first (ADR-0041): whether its backups are known to restore.
    drills: [...drillHistory(ctx.db)].reverse(),
    lastArchiveExport: archive('instance_export'),
    lastArchiveImport: archive('instance_import'),
  };
}

// Scheduled jobs

export type { JobRun, JobState, SavedRun };

/**
 * How a job may be started by hand from the console (ADR-0054): its scheduled run unless `run` says otherwise (upkeep by
 * hand runs whether it is due or not), and what refuses it now. A job without one runs only on its schedule.
 */
export interface ByHand {
  run?: () => unknown;
  /** Why it cannot start by hand now, in a sentence for the console; null when it can. */
  refuse?: () => string | null;
}

interface Job { state: JobState; fn: () => unknown; byHand: ByHand | null }
const jobs = new WeakMap<AppContext, Map<string, Job>>();

/** The newest runs each job keeps, and how many of its failures and runs by hand it keeps from the last 30 days. */
export const JOB_RUNS_KEPT = 50;
export const JOB_EXCEPTIONS_KEPT = 200;
export const JOB_EXCEPTIONS_DAYS = 30;

/**
 * Wraps a scheduled job so the console can say when it last ran, what it did and whether it failed. A failure is logged as
 * it always was and kept, shortened, for the console; the job runs again on its next tick. Each run is saved (job_runs),
 * and a failed save never stops the job. What the job returns, when it is a sentence, is the run's result.
 */
export function trackedJob(ctx: AppContext, name: string, label: string, everyMs: number, fn: () => unknown, { byHand = null }: { byHand?: ByHand | null } = {}): () => Promise<void> {
  if (!jobs.has(ctx)) jobs.set(ctx, new Map());
  const state: JobState = { name, label, everyMs, runs: 0, failures: 0, consecutiveFailures: 0, running: false, skipped: 0, lastRunAt: null, lastOkAt: null, lastError: null, lastMs: null, registeredAt: now(), lastSummary: null, byHand: Boolean(byHand) };
  const job: Job = { state, fn, byHand };
  jobs.get(ctx)!.set(name, job);
  return async () => { await runJob(ctx, job, fn, null); };
}

/**
 * A job this far apart is run by the age of its last saved run, not by a timer of its own: a service restarted or
 * released more often than that would begin the timer again each time and never come to the job.
 */
export const LONG_INTERVAL_MS = 6 * 3_600_000;
const LONG_JOBS_SINCE = 'long_jobs_since';

/** Notes when this database's scheduled jobs first ran, once: a job with no saved run is counted from then. */
export function noteJobsStarted(ctx: AppContext) {
  if (metaGet(ctx.db, LONG_JOBS_SINCE) === null) metaSet(ctx.db, LONG_JOBS_SINCE, now());
}

/** When a job last ran: in this process, or for one far apart in any process that shares the database. */
function lastRunOf(ctx: AppContext, state: JobState): string | null {
  if (state.everyMs < LONG_INTERVAL_MS) return state.lastRunAt;
  const saved = (ctx.db.prepare('SELECT MAX(started_at) AS at FROM job_runs WHERE job = ?').get(state.name) as { at: string | null }).at;
  // This process's own run counts too, so a run that could not be saved is not run again at every look.
  return [saved, state.lastRunAt].filter((at): at is string => at !== null).sort().at(-1) ?? null;
}

/** The moment a job's next run is counted from: its last run, or without one the start of its schedule. */
const countedFrom = (ctx: AppContext, state: JobState, last: string | null) =>
  Date.parse(last ?? (state.everyMs < LONG_INTERVAL_MS ? null : metaGet(ctx.db, LONG_JOBS_SINCE)) ?? state.registeredAt);

/**
 * Runs a registered job when its interval has passed since its last run, less a minute so an hourly look does not slip an
 * hour. A look that finds it not due starts nothing and saves nothing. Never throws.
 */
export async function runWhenDue(ctx: AppContext, name: string, at = Date.now()): Promise<void> {
  const job = jobs.get(ctx)?.get(name);
  if (!job) return;
  try {
    if (at - countedFrom(ctx, job.state, lastRunOf(ctx, job.state)) < job.state.everyMs - 60_000) return;
  } catch (e) { console.warn(`${job.state.label}: its last run could not be read: ${(e as Error).message}`); return; }
  await runJob(ctx, job, job.fn, null);
}

const resultOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, 300) : null);

/**
 * Runs a job once and saves the run. A slow mailbox, scan or feed finishes before another tick starts the same job in this
 * process, so a run while one is going is skipped (null). Never throws.
 */
function runJob(ctx: AppContext, job: Job, fn: () => unknown, actorId: string | null): Promise<JobRun> | null {
  const { state } = job;
  if (state.running) { state.skipped += 1; return null; }
  state.running = true;
  const startedAt = now();
  state.lastRunAt = startedAt;
  const started = performance.now();
  return (async () => {
    let summary: string | null = null;
    let error: string | null = null;
    try {
      summary = resultOf(await fn());
      state.lastOkAt = now();
      state.consecutiveFailures = 0;
      state.lastError = null;
      state.lastSummary = summary;
    } catch (e) {
      state.failures += 1;
      state.consecutiveFailures += 1;
      error = state.lastError = String((e as Error)?.message || e).slice(0, 300);
      console.warn(`${state.label} failed: ${error}`);
    } finally {
      state.running = false;
      state.runs += 1;
      state.lastMs = Math.round(performance.now() - started);
    }
    const run: JobRun = { id: newId(), job: state.name, byHand: actorId !== null, actorId, startedAt, finishedAt: now(), ms: state.lastMs ?? 0, ok: error === null, summary, error };
    saveRun(ctx, run, state.label);
    return run;
  })();
}

/** Saves a run and keeps the job's history to its bounds. The job's own work is done either way. */
function saveRun(ctx: AppContext, run: JobRun, label: string) {
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare('INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok, summary, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(run.id, run.job, run.byHand ? 1 : 0, run.actorId, run.startedAt, run.finishedAt, run.ms, run.ok ? 1 : 0, run.summary, run.error);
      const since = new Date(Date.parse(run.startedAt) - JOB_EXCEPTIONS_DAYS * 86_400_000).toISOString();
      ctx.db.prepare(`DELETE FROM job_runs WHERE job = ? AND id NOT IN (
          SELECT id FROM (SELECT id FROM job_runs WHERE job = ? ORDER BY started_at DESC, rowid DESC LIMIT ${JOB_RUNS_KEPT})
          UNION SELECT id FROM (SELECT id FROM job_runs WHERE job = ? AND (ok = 0 OR by_hand = 1) AND started_at >= ? ORDER BY started_at DESC, rowid DESC LIMIT ${JOB_EXCEPTIONS_KEPT}))`)
        .run(run.job, run.job, run.job, since);
    })();
  } catch (e) { console.warn(`${label}: its run was not saved: ${(e as Error).message}`); }
}

/** A job's saved runs, newest first: those of every process that shares this database. */
export function jobRuns(ctx: AppContext, name: string, limit = JOB_RUNS_KEPT): SavedRun[] {
  const rows = ctx.db.prepare(`SELECT r.*, u.first_name || ' ' || u.last_name AS by_name FROM job_runs r LEFT JOIN users u ON u.id = r.actor_id
     WHERE r.job = ? ORDER BY r.started_at DESC, r.rowid DESC LIMIT ?`).all(name, limit) as Array<Record<string, string | number | null>>;
  return rows.map((r) => ({
    id: String(r.id), job: String(r.job), byHand: r.by_hand === 1, actorId: (r.actor_id as string | null) ?? null, byName: (r.by_name as string | null) ?? null,
    startedAt: String(r.started_at), finishedAt: String(r.finished_at), ms: Number(r.ms), ok: r.ok === 1,
    summary: (r.summary as string | null) ?? null, error: (r.error as string | null) ?? null,
  }));
}

/** How long a start by hand waits for its run before it answers that the run goes on. */
export const BY_HAND_WAIT_MS = 10_000;

/**
 * Starts a job by hand (ADR-0054): the same guarded run as its schedule's, in this process, in the trail as job_run. Waits
 * for the run up to `waitMs` and answers it, or answers that it is still going; either way it ends in the job's history.
 * Refused with 404 for a job this process does not run and 409 for one that runs only on its schedule, one running now,
 * and one its own rule refuses now.
 */
export async function runJobByHand(ctx: AppContext, user: SessionUser, name: string, ip: string | null, { waitMs = BY_HAND_WAIT_MS } = {}): Promise<{ run: JobRun } | { running: true; startedAt: string }> {
  const job = jobs.get(ctx)?.get(name);
  if (!job) throw notFound('This server process does not run that job.');
  const { state } = job;
  if (!job.byHand) throw conflict(`${state.label} runs only on its schedule.`, 'job_scheduled_only');
  if (state.running) throw conflict(`${state.label} is running now. Its run goes in the history when it ends.`, 'job_running');
  const refused = job.byHand.refuse?.() ?? null;
  if (refused) throw conflict(refused, 'job_refused');
  audit(ctx, { actor_id: user.id, action: 'job_run', entity: 'job', entity_id: name, detail: state.label, ip });
  const running = runJob(ctx, job, job.byHand.run ?? job.fn, user.id)!;
  const startedAt = state.lastRunAt!;
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); timer.unref?.(); });
  try {
    const run = await Promise.race([running, waited]);
    return run ? { run } : { running: true, startedAt };
  } finally { clearTimeout(timer); }
}

export function jobStatus(ctx: AppContext, at = Date.now()): JobStatus[] {
  return [...(jobs.get(ctx)?.values() ?? [])].map(({ state: job }) => {
    // Twice the interval and a minute's grace: a job later than that is not running.
    const lastRunAt = lastRunOf(ctx, job);
    const due = countedFrom(ctx, job, lastRunAt) + job.everyMs * 2 + 60_000;
    const overdue = at > due;
    return { ...job, lastRunAt, overdue, status: (job.consecutiveFailures || overdue ? 'warn' : 'ok') as HealthStatus };
  });
}

/** For tests: forget the jobs registered against a context. */
export function clearJobs(ctx: AppContext) { jobs.delete(ctx); }

// Health

const mb = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;

function databaseCheck(ctx: AppContext): HealthCheck {
  try { ctx.db.prepare('SELECT 1').get(); } catch (e) { return { id: 'database', label: 'Database', status: 'fail', summary: `The database does not answer: ${(e as Error).message}` }; }
  const size = databaseSize(ctx.db).bytes;
  const max = ctx.config.limits.maxDatabaseBytes;
  const share = size / max;
  return {
    id: 'database', label: 'Database',
    status: share >= 1 ? 'fail' : share >= 0.8 ? 'warn' : 'ok',
    summary: share >= 1 ? `${mb(size)}, at its ${mb(max)} safety threshold: new records are paused. Raise VANTAGE_MAX_DB_BYTES or compact the database.`
      : `${mb(size)} of the ${mb(max)} safety threshold (${Math.round(share * 100)}%).`,
  };
}

function diskCheck(ctx: AppContext): HealthCheck | null {
  if (ctx.db.name === ':memory:') return null;
  try {
    const disk = statfsSync(dirname(ctx.db.name));
    const free = disk.bavail * disk.bsize;
    const share = free / (disk.blocks * disk.bsize);
    return { id: 'disk', label: 'Disk', status: share < 0.05 ? 'fail' : share < 0.15 ? 'warn' : 'ok', summary: `${mb(free)} free where the database lives (${Math.round(share * 100)}%).` };
  } catch (e) { return { id: 'disk', label: 'Disk', status: 'warn', summary: `Free space could not be read: ${(e as Error).message}` }; }
}

/** A wait in the unit a reader would say it in, as a backup's age is. */
const waited = (ms: number) => (ms < 7_200_000 ? `${Math.floor(ms / 60_000)} minutes` : ms < 172_800_000 ? `${Math.floor(ms / 3_600_000)} hours` : `${Math.floor(ms / 86_400_000)} days`);

function auditChecks(ctx: AppContext, at: number, verified?: ChainCheck): HealthCheck[] {
  // Every health report shares the chain check of the last minute: verifying walks the whole service's log.
  const chain = verified ?? recentTrailCheck(ctx);
  const checks: HealthCheck[] = [{ id: 'audit_chain', label: 'Audit trail', status: chain.ok ? 'ok' : 'fail', summary: chain.ok ? `Intact across ${chain.count} entries.` : `Broken: ${chain.reason}.` }];
  const forwarding = auditForwardingStatus(ctx, at);
  const mcen = ctx.config.deployment.profile === 'mcen';
  if (forwarding.syslog) {
    const s = forwarding.syslog;
    const trouble = !s.connected || s.dropped > 0 || s.late;
    checks.push({ id: 'audit_forwarding', label: 'Audit forwarding', status: trouble ? 'warn' : 'ok', summary: `${s.transport.toUpperCase()} to ${s.target}: ${s.connected ? 'connected' : 'not connected'}, ${s.sent} sent, ${s.queued} waiting, ${s.dropped} dropped.${s.late ? ` The oldest waiting record is ${waited(at - Date.parse(s.waitingSince!))} old.` : ''}${s.lastError ? ` Last error: ${s.lastError}` : ''}` });
  } else if (forwarding.stdout) checks.push({ id: 'audit_forwarding', label: 'Audit forwarding', status: 'ok', summary: 'Each entry is written to standard output for the host’s log collector.' });
  else checks.push({ id: 'audit_forwarding', label: 'Audit forwarding', status: mcen ? 'warn' : 'info', summary: 'Audit entries stay in the database only. Set VANTAGE_AUDIT_SYSLOG or VANTAGE_AUDIT_STDOUT to send them to the SIEM.' });
  return checks;
}

function backupCheck(ctx: AppContext, at: number): HealthCheck {
  const b = backupStatus(ctx, at);
  if (b.state === 'never') return { id: 'backup', label: 'Backups', status: 'warn', summary: 'Vantage has no record of a backup. Take one on the server with node scripts/backup.ts <file>; copies the hosting environment makes on its own do not show here.' };
  const age = b.ageHours! < 48 ? `${Math.round(b.ageHours!)} hours` : `${Math.round(b.ageHours! / 24)} days`;
  return { id: 'backup', label: 'Backups', status: b.state === 'stale' ? 'warn' : 'ok', summary: `Last backup ${age} ago (${b.last!.method === 'server' ? 'on the server' : 'downloaded from the console'}). The service expects one every ${b.maxAgeHours} hours.` };
}

function emailCheck(ctx: AppContext, at: number): HealthCheck {
  // Email somebody chose but did not finish setting up is a fault to fix; email left off is a choice.
  const { provider } = ctx.config.email;
  const missing = ctx.mailer.enabled ? null : provider === 'resend' ? 'RESEND_API_KEY' : provider === 'smtp' ? 'SMTP_URL' : null;
  if (missing) return { id: 'email', label: 'Email', status: 'warn', summary: `VANTAGE_EMAIL_PROVIDER is ${provider}, but ${missing} is not set, so nothing is sent by email.` };
  if (!ctx.mailer.enabled) return { id: 'email', label: 'Email', status: 'info', summary: 'No mail relay is set, so nothing is sent by email.' };
  const since = new Date(at - 86_400_000).toISOString();
  const failures = ctx.db.prepare("SELECT kind, COUNT(*) AS n FROM email_log WHERE status = 'failed' AND created_at >= ? GROUP BY kind ORDER BY n DESC, kind").all(since) as Array<{ kind: string; n: number }>;
  const failed = failures.reduce((sum, f) => sum + f.n, 0);
  const sent = (ctx.db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE status = 'sent' AND created_at >= ?").get(since) as { n: number }).n;
  const queue = ctx.db.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM email_queue').get() as { n: number; oldest: string | null };
  const stuck = queue.oldest !== null && at - Date.parse(queue.oldest) > 6 * 3_600_000;
  // One failed message is a warning: it may be a reset link someone is waiting on, and the person was told to look for it.
  const which = failed ? ` Failed: ${failures.slice(0, 4).map((f) => `${f.n} ${f.kind.replace(/_/g, ' ')}`).join(', ')}. Each reason is in the server log, and a support ticket from the person shows their own.` : '';
  return {
    id: 'email', label: 'Email',
    status: failed > 0 || stuck ? 'warn' : 'ok',
    summary: `Last 24 hours: ${sent} sent, ${failed} failed.${which} ${queue.n ? `${queue.n} waiting to retry${stuck ? ', the oldest for more than six hours' : ''}.` : 'Nothing waiting.'}`,
  };
}

function jobsCheck(ctx: AppContext, at: number): HealthCheck {
  const list = jobStatus(ctx, at);
  if (!list.length) return { id: 'jobs', label: 'Scheduled jobs', status: 'warn', summary: 'No scheduled jobs run in this process. Expired access, sessions and queued mail are not being swept.' };
  const failing = list.filter((j) => j.consecutiveFailures);
  const overdue = list.filter((j) => j.overdue);
  return {
    id: 'jobs', label: 'Scheduled jobs',
    status: failing.length || overdue.length ? 'warn' : 'ok',
    summary: failing.length ? `${failing.map((j) => j.label).join(', ')} failed on the last run.` : overdue.length ? `${overdue.map((j) => j.label).join(', ')} ${overdue.length === 1 ? 'is' : 'are'} overdue.` : `${list.length} jobs running on schedule.`,
  };
}

/**
 * The scheduled upkeep (ADR-0042): damage its integrity check found fails the service until a later run finds none; a
 * run that stopped, or none for twice its interval, needs attention. None for a database held in memory.
 */
function upkeepCheck(ctx: AppContext, at: number): HealthCheck | null {
  if (ctx.db.name === ':memory:') return null;
  const every = ctx.config.operations.upkeepHours;
  const last = lastUpkeep(ctx);
  const label = 'Database upkeep';
  if (!last) return { id: 'upkeep', label, status: 'info', summary: `Not run yet. Every ${every} hours it checks the database for damage, refreshes the query statistics and empties the write-ahead log.` };
  const when = `${last.at.slice(0, 16).replace('T', ' ')} UTC`;
  if (last.outcome === 'damaged') return { id: 'upkeep', label, status: 'fail', summary: `On ${when} SQLite's integrity check found ${problemCount(last.problems)} in the database. Restore from the last good backup and raise it with the hosting team.` };
  // A run that stopped before it could check again leaves the last damage found standing.
  if (last.outcome === 'failed' && last.damage) return { id: 'upkeep', label, status: 'fail', summary: `On ${last.damage.at.slice(0, 16).replace('T', ' ')} UTC SQLite's integrity check found ${problemCount(last.damage.problems)} in the database, and the run on ${when} stopped before it could check again: ${last.error}. Restore from the last good backup and raise it with the hosting team.` };
  if (last.outcome === 'failed') return { id: 'upkeep', label, status: 'warn', summary: `The run on ${when} stopped: ${last.error}. The next runs ${every} hours after it.` };
  const late = at - Date.parse(last.at) > (every * 2 + 1) * 3_600_000;
  return { id: 'upkeep', label, status: late ? 'warn' : 'ok', summary: `${late ? `Late: it runs every ${every} hours, and last ran` : 'Last ran'} ${when}, and found no damage.` };
}

function maintenanceCheck(ctx: AppContext, at: number): HealthCheck | null {
  if (!ctx.runtime.maintenance) return null;
  const w = ctx.runtime.maintenanceWindow;
  const over = w?.until && Date.parse(w.until) < at;
  return { id: 'maintenance', label: 'Maintenance', status: 'warn', summary: `On${w ? ` since ${w.startedAt.slice(0, 16).replace('T', ' ')} UTC, started by ${w.startedByName}` : ''}. Only Vantage staff can sign in.${over ? ' It has run past its expected end.' : ''}` };
}

function instanceChecks(ctx: AppContext): HealthCheck[] {
  const leaderless = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM organizations o WHERE o.status = 'active' AND NOT EXISTS (
      SELECT 1 FROM org_roles r JOIN users u ON u.id = r.user_id
       WHERE r.org_id = o.id AND r.role = 'owner' AND u.active = 1 AND (r.expires_at IS NULL OR r.expires_at > ?) AND ${seatedOrgRole('r')})`).get(now()) as { n: number }).n;
  const checks: HealthCheck[] = [];
  if (leaderless) checks.push({ id: 'instances', label: 'Unit Instances', status: 'warn', summary: `${leaderless} active Unit Instance${leaderless === 1 ? ' has' : 's have'} no Lead Unit Manager. Name one from Unit Instances.` });
  return checks;
}

function schemaCheck(ctx: AppContext): HealthCheck {
  const m = migrationStatus(ctx);
  if (m.state === 'ahead') return { id: 'schema', label: 'Schema', status: 'warn', summary: `The database is at schema ${m.database}, ahead of this build's ${m.code}: a newer build migrated it. Run that build, or restore the backup taken before the upgrade.` };
  if (m.state === 'behind') return { id: 'schema', label: 'Schema', status: 'fail', summary: `The database is at schema ${m.database} and this build needs ${m.code}. Restart to migrate it.` };
  return { id: 'schema', label: 'Schema', status: 'ok', summary: `Schema ${m.code}, current.` };
}

/** The newest schema upgrade, while it failed or lost rows and nobody has reviewed it (ADR-0014). */
function upgradeCheck(ctx: AppContext): HealthCheck | null {
  const last = upgradeHistory(ctx.db).at(-1);
  if (!last || last.status === 'verified' || last.reviewed) return null;
  if (last.status === 'failed') return { id: 'upgrade', label: 'Upgrade', status: 'warn', summary: `The upgrade of ${last.at.slice(0, 10)} failed at ${last.failed?.name ?? 'a migration'} and was rolled back: ${last.failed?.error ?? 'no error recorded'}. Review it on the Database page.` };
  const tables = [...new Set([...last.service, ...last.instances.flatMap((i) => i.changes)].filter((c) => !c.intended).map((c) => c.table))];
  return { id: 'upgrade', label: 'Upgrade', status: 'warn', summary: `The upgrade to schema ${last.schema.to} on ${last.at.slice(0, 10)} left fewer rows in ${tables.join(', ')}${last.instances.length ? `, in ${last.instances.length} Unit Instance${last.instances.length === 1 ? '' : 's'}` : ''}. Review it on the Database page.` };
}

/** A restore, or a database replaced outside the restore command, in the last two weeks (ADR-0014). */
function restoreCheck(ctx: AppContext, at: number): HealthCheck | null {
  const last = restoreHistory(ctx.db).at(-1);
  if (!last || at - Date.parse(last.at) > 14 * 86_400_000) return null;
  if (last.method === 'detected') return { id: 'restore', label: 'Restore', status: 'warn', summary: `On ${last.at.slice(0, 10)} a start found the database replaced outside the restore command (${last.finding === 'other_database' ? 'another database' : 'put back to an earlier state'}). A Lead Vantage Administrator can see what changed under Backup and restore.` };
  return { id: 'restore', label: 'Restore', status: 'info', summary: `Restored on ${last.at.slice(0, 10)}${last.method === 'archive' ? ' from a service archive' : ' from a backup'}${last.lost ? `; ${last.lost.entries} audit entries after it were undone` : ''}.` };
}

/**
 * Which addresses were answered 404 since the start, most often first, so a run of them can be traced to a scanner, an
 * old link or a missing file. A note, never a warning: on a public address most are probes for software it does not run.
 */
function notFoundCheck(): HealthCheck | null {
  const tally = notFoundTally();
  if (!tally.total) return null;
  const top = tally.top.map((t) => `${t.path} (${formatCount(t.count)})`).join(', ');
  return { id: 'not_found', label: 'Not found', status: 'info', summary: `${formatCount(tally.total)} answered 404 since ${tally.since.slice(0, 16).replace('T', ' ')} UTC. Most often: ${top}${tally.other ? `; ${formatCount(tally.other)} more at other addresses` : ''}.` };
}
const formatCount = (n: number) => n.toLocaleString('en-US');

/** Every check, worst first, and the service's status: the worst of them. Informational notes never lower it. */
export function healthReport(ctx: AppContext, at = Date.now(), { chain }: { chain?: ChainCheck } = {}): HealthReport {
  const checks = [
    databaseCheck(ctx), diskCheck(ctx), schemaCheck(ctx), upgradeCheck(ctx), ...auditChecks(ctx, at, chain), backupCheck(ctx, at), restoreCheck(ctx, at), emailCheck(ctx, at),
    jobsCheck(ctx, at), upkeepCheck(ctx, at), ...signInChecks(ctx, at), maintenanceCheck(ctx, at), ...instanceChecks(ctx), notFoundCheck(),
  ].filter((c): c is HealthCheck => Boolean(c));
  const rank: Record<HealthStatus, number> = { fail: 0, warn: 1, info: 2, ok: 3 };
  const memory = process.memoryUsage();
  return {
    checkedAt: new Date(at).toISOString(),
    status: worstStatus(checks.map((c) => c.status)),
    checks: checks.map((c, i) => ({ c, i })).sort((a, b) => rank[a.c.status] - rank[b.c.status] || a.i - b.i).map(({ c }) => c),
    process: { uptime: Math.round(process.uptime()), rssBytes: memory.rss, heapUsedBytes: memory.heapUsed },
  };
}
