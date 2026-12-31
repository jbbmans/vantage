import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { zonedDateOf, zonedDay, zonedDayBounds } from '../lib/clock.ts';
import { now } from '../lib/ids.ts';
import { databaseSize } from '../db/size.ts';
import { instanceTiles } from './consoleHome.ts';
import { SIGN_IN_ACTIONS } from './signInHealth.ts';
import { TREND_DAYS, type InstanceDay, type ServiceDay, type TrendBegan, type TrendDays } from '../../shared/trends.ts';
import { shiftDay } from '../../shared/dateRange.ts';

/**
 * Each Unit Instance's counts and the service's, day by day (ADR-0054), for the consoles' trend graphs. A day is the
 * deployment's calendar day (VANTAGE_TIMEZONE). Two kinds of figure:
 * - from the audit trail, exact for any day and counted again until the day has passed: who signed in and how many
 *   entries the trail gained. The first count fills the last 30 days.
 * - as the console's tile counts them (instanceTiles), only for the day the count runs: members and what the files take,
 *   and for the service its active accounts, its Unit Instances and the database's size. A day before the counting
 *   began has none.
 * Today is counted as the page reads it, so a graph's last column is the tile's own figure. Counts only, never an entry's
 * words.
 */

/** How far back the first count fills from the trail, and how long a day's counts are kept. */
export const BACKFILL_DAYS = 30;
export const COUNTS_KEPT_DAYS = 731;

export { shiftDay };

const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

interface TrailCounts { signedIn: number; auditEntries: number }

/**
 * One day's figures from the trail, for each Unit Instance and for the service. A Unit Instance's entries are those its
 * trail shows (orgAuditClause): its own, and those of its units written before it named them. Who signed in is read from
 * the service's sign-in entries: for a Unit Instance, those of its members (active accounts in any of its units, as its
 * tile counts them), each person once.
 */
export function trailCounts(ctx: AppContext, day: string): { instances: Map<string, TrailCounts>; service: TrailCounts } {
  const [from, to] = zonedDayBounds(ctx.config.timezone, day, day);
  const { db } = ctx;
  const instances = new Map<string, TrailCounts>();
  const of = (id: string) => { let c = instances.get(id); if (!c) instances.set(id, c = { signedIn: 0, auditEntries: 0 }); return c; };
  const entries = db.prepare(`SELECT COALESCE(al.org_id, un.org_id) AS org_id, COUNT(*) AS n FROM audit_log al
      LEFT JOIN units un ON al.org_id IS NULL AND un.id = al.unit_id
     WHERE al.at >= ? AND al.at <= ? GROUP BY 1`).all(from, to) as Array<{ org_id: string | null; n: number }>;
  let auditEntries = 0;
  for (const r of entries) { auditEntries += r.n; if (r.org_id) of(r.org_id).auditEntries = r.n; }
  const signIn = `al.action IN (${marks(SIGN_IN_ACTIONS.length)}) AND al.at >= ? AND al.at <= ? AND al.org_id IS NULL AND al.unit_id IS NULL AND al.actor_id IS NOT NULL`;
  const people = db.prepare(`SELECT un.org_id, COUNT(DISTINCT al.actor_id) AS n FROM audit_log al
      JOIN users u ON u.id = al.actor_id AND u.active = 1
      JOIN unit_members um ON um.user_id = al.actor_id JOIN units un ON un.id = um.unit_id AND un.org_id IS NOT NULL
     WHERE ${signIn} GROUP BY un.org_id`).all(...SIGN_IN_ACTIONS, from, to) as Array<{ org_id: string; n: number }>;
  for (const r of people) of(r.org_id).signedIn = r.n;
  const { n: signedIn } = db.prepare(`SELECT COUNT(DISTINCT al.actor_id) AS n FROM audit_log al WHERE ${signIn}`).get(...SIGN_IN_ACTIONS, from, to) as { n: number };
  return { instances, service: { signedIn, auditEntries } };
}

const count = (ctx: AppContext, sql: string) => (ctx.db.prepare(sql).get() as { n: number }).n;
const serviceStanding = (ctx: AppContext) => ({
  accounts: count(ctx, 'SELECT COUNT(*) AS n FROM users WHERE active = 1'),
  instances: count(ctx, "SELECT COUNT(*) AS n FROM organizations WHERE status = 'active'"),
  databaseBytes: databaseSize(ctx.db).bytes,
});

/** Each Unit Instance's members and files as its tile counts them now. */
const instanceStanding = (ctx: AppContext, at: number, orgId?: string) =>
  new Map(instanceTiles(ctx, { at, service: 'ok', orgId }).map((t) => [t.id, { members: t.users.members, files: t.storage.files, bytes: t.storage.bytes }]));

/** Each Unit Instance and the calendar day it was founded on: it has no counts before. */
const foundings = (ctx: AppContext) => (ctx.db.prepare('SELECT id, created_at FROM organizations').all() as Array<{ id: string; created_at: string }>)
  .map((o) => ({ id: o.id, since: zonedDateOf(ctx.config.timezone, o.created_at) }));

/**
 * The hourly count: today and yesterday again, any of the last 30 days not counted since it ended, and today's standing
 * figures. Days older than two years go. One transaction, so a graph never reads half a count.
 */
export function countDays(ctx: AppContext, at = Date.now()): { days: number; instances: number } {
  const tz = ctx.config.timezone;
  const today = zonedDay(tz, 0, new Date(at));
  const yesterday = shiftDay(today, -1);
  const first = shiftDay(today, -(BACKFILL_DAYS - 1));
  // A day is done once it was counted after it ended. One counted while it was still going (the service then stopped
  // for a day or more) is counted again, from the whole of its trail.
  const done = new Set((ctx.db.prepare('SELECT day, counted_at FROM service_daily_counts WHERE day >= ?').all(first) as Array<{ day: string; counted_at: string }>)
    .filter((r) => r.counted_at > zonedDayBounds(tz, r.day, r.day)[1]).map((r) => r.day));
  const days = Array.from({ length: BACKFILL_DAYS }, (_, i) => shiftDay(first, i)).filter((d) => d === today || d === yesterday || !done.has(d));
  const orgs = foundings(ctx);
  const t = now();
  const instanceRow = ctx.db.prepare(`INSERT INTO instance_daily_counts (org_id, day, signed_in, audit_entries, counted_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (org_id, day) DO UPDATE SET signed_in = excluded.signed_in, audit_entries = excluded.audit_entries, counted_at = excluded.counted_at`);
  const serviceRow = ctx.db.prepare(`INSERT INTO service_daily_counts (day, signed_in, audit_entries, counted_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (day) DO UPDATE SET signed_in = excluded.signed_in, audit_entries = excluded.audit_entries, counted_at = excluded.counted_at`);
  ctx.db.transaction(() => {
    for (const day of days) {
      const c = trailCounts(ctx, day);
      for (const o of orgs) {
        if (o.since > day) continue;
        const own = c.instances.get(o.id);
        instanceRow.run(o.id, day, own?.signedIn ?? 0, own?.auditEntries ?? 0, t);
      }
      serviceRow.run(day, c.service.signedIn, c.service.auditEntries, t);
    }
    const setInstance = ctx.db.prepare('UPDATE instance_daily_counts SET members = ?, files = ?, bytes = ? WHERE org_id = ? AND day = ?');
    for (const [id, v] of instanceStanding(ctx, at)) setInstance.run(v.members, v.files, v.bytes, id, today);
    const s = serviceStanding(ctx);
    ctx.db.prepare('UPDATE service_daily_counts SET accounts = ?, instances = ?, database_bytes = ? WHERE day = ?').run(s.accounts, s.instances, s.databaseBytes, today);
    const oldest = shiftDay(today, -(COUNTS_KEPT_DAYS - 1));
    ctx.db.prepare('DELETE FROM instance_daily_counts WHERE day < ?').run(oldest);
    ctx.db.prepare('DELETE FROM service_daily_counts WHERE day < ?').run(oldest);
  })();
  return { days: days.length, instances: orgs.length };
}

export const trendQuery = z.object({ days: z.enum(['30', '90'], 'Thirty or ninety days.').optional().transform((d): TrendDays => (d === '90' ? 90 : 30)) });

const windowOf = (ctx: AppContext, days: TrendDays, at: number) => {
  const today = zonedDay(ctx.config.timezone, 0, new Date(at));
  return { today, from: shiftDay(today, -(days - 1)), list: Array.from({ length: days }, (_, i) => shiftDay(today, i - (days - 1))) };
};

/** The first day each kind of figure was kept (TrendBegan), from the oldest kept day and the oldest with a standing figure. */
const beganOf = (kept: { happened: string | null; standing: string | null } | undefined, today: string): TrendBegan => ({ happened: kept?.happened ?? today, standing: kept?.standing ?? today });

/**
 * A Unit Instance's trend: every day of the window, oldest first, each with what was counted for it (null where nothing
 * was) and today counted as it is read.
 */
export function instanceTrend(ctx: AppContext, orgId: string, days: TrendDays = TREND_DAYS[0], at = Date.now()) {
  const w = windowOf(ctx, days, at);
  const stored = new Map((ctx.db.prepare('SELECT day, signed_in, audit_entries, members, files, bytes FROM instance_daily_counts WHERE org_id = ? AND day >= ? AND day < ?')
    .all(orgId, w.from, w.today) as Array<{ day: string; signed_in: number; audit_entries: number; members: number | null; files: number | null; bytes: number | null }>).map((r) => [r.day, r]));
  const live = trailCounts(ctx, w.today).instances.get(orgId);
  const standing = instanceStanding(ctx, at, orgId).get(orgId);
  const kept = ctx.db.prepare('SELECT MIN(day) AS happened, MIN(CASE WHEN members IS NOT NULL THEN day END) AS standing FROM instance_daily_counts WHERE org_id = ? AND day <= ?')
    .get(orgId, w.today) as { happened: string | null; standing: string | null } | undefined;
  return {
    timezone: ctx.config.timezone, from: w.from, to: w.today, began: beganOf(kept, w.today),
    days: w.list.map((day): InstanceDay => {
      if (day === w.today) return { day, signedIn: live?.signedIn ?? 0, auditEntries: live?.auditEntries ?? 0, members: standing?.members ?? 0, files: standing?.files ?? 0, bytes: standing?.bytes ?? 0 };
      const r = stored.get(day);
      if (!r) return { day, signedIn: null, auditEntries: null, members: null, files: null, bytes: null };
      return { day, signedIn: r.signed_in, auditEntries: r.audit_entries, members: r.members, files: r.files, bytes: r.bytes };
    }),
  };
}

export function serviceTrend(ctx: AppContext, days: TrendDays = TREND_DAYS[0], at = Date.now()) {
  const w = windowOf(ctx, days, at);
  const stored = new Map((ctx.db.prepare('SELECT day, signed_in, audit_entries, accounts, instances, database_bytes FROM service_daily_counts WHERE day >= ? AND day < ?')
    .all(w.from, w.today) as Array<{ day: string; signed_in: number; audit_entries: number; accounts: number | null; instances: number | null; database_bytes: number | null }>).map((r) => [r.day, r]));
  const live = trailCounts(ctx, w.today).service;
  const standing = serviceStanding(ctx);
  const kept = ctx.db.prepare('SELECT MIN(day) AS happened, MIN(CASE WHEN accounts IS NOT NULL THEN day END) AS standing FROM service_daily_counts WHERE day <= ?')
    .get(w.today) as { happened: string | null; standing: string | null } | undefined;
  return {
    timezone: ctx.config.timezone, from: w.from, to: w.today, began: beganOf(kept, w.today),
    days: w.list.map((day): ServiceDay => {
      if (day === w.today) return { day, signedIn: live.signedIn, auditEntries: live.auditEntries, ...standing };
      const r = stored.get(day);
      if (!r) return { day, signedIn: null, auditEntries: null, accounts: null, instances: null, databaseBytes: null };
      return { day, signedIn: r.signed_in, auditEntries: r.audit_entries, accounts: r.accounts, instances: r.instances, databaseBytes: r.database_bytes };
    }),
  };
}
