import type { AppContext, MaintenanceWindow, SessionUser } from '../context.ts';
import { whoActs } from '../context.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { newId, now } from '../lib/ids.ts';
import { momentInWords } from '../lib/momentInWords.ts';
import { inOneChange } from '../lib/oneChange.ts';
import { MAINTENANCE_AHEAD_DAYS, MAINTENANCE_LONGEST_HOURS, SCHEDULED_MAINTENANCE_MESSAGE, type ScheduledMaintenance } from '../../shared/announcements.ts';
import { audit } from './audit.ts';
import { notifyStaff } from './notifications.ts';
import { stopDatabaseUpkeep } from './databaseUpkeep.ts';
import { recordChange } from './settingHistory.ts';

/**
 * Maintenance planned ahead (ADR-0053). A Vantage Administrator who may run maintenance schedules it with a reason for
 * the staff and the trail, a message for everyone, a start and a planned end within a week of it, up to 30 days ahead,
 * never overlapping another. Everyone is told in advance, on every page and the sign-in page. At its start the service
 * closes as a person would close it (ADR-0011): in the trail as maintenance_on by the service, naming who scheduled it.
 * At its planned end it opens again on its own; maintenance started by hand still ends only when somebody ends it, as
 * ADR-0011 has it. While a scheduled window runs, the staff may move its end, or end it sooner.
 */

interface Row {
  id: string; reason: string; message: string | null; starts_at: string; ends_at: string; status: ScheduledMaintenance['status'];
  created_by: string; created_at: string; updated_by: string | null; updated_at: string | null;
  cancelled_by: string | null; cancelled_at: string | null; started_at: string | null; reopened_at: string | null;
  created_name?: string | null; updated_name?: string | null; cancelled_name?: string | null;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;

const named = (column: string, alias: string) => `NULLIF(TRIM(${alias}.first_name || ' ' || ${alias}.last_name), '') AS ${column}`;
const SELECT = `SELECT m.*, ${named('created_name', 'c')}, ${named('updated_name', 'u')}, ${named('cancelled_name', 'x')}
  FROM scheduled_maintenance m LEFT JOIN users c ON c.id = m.created_by LEFT JOIN users u ON u.id = m.updated_by LEFT JOIN users x ON x.id = m.cancelled_by`;

function view(row: Row): ScheduledMaintenance {
  return {
    id: row.id, reason: row.reason, message: row.message, startsAt: row.starts_at, endsAt: row.ends_at, status: row.status,
    createdBy: row.created_name ?? null, createdAt: row.created_at, updatedBy: row.updated_name ?? null, updatedAt: row.updated_at,
    cancelledBy: row.cancelled_name ?? null, cancelledAt: row.cancelled_at, startedAt: row.started_at,
  };
}

/** What the history keeps of a window: when, and what everyone is told. The reason is in the audit trail. */
const shape = (row: Pick<Row, 'message' | 'starts_at' | 'ends_at'>) => ({ message: row.message, startsAt: row.starts_at, endsAt: row.ends_at });

function load(ctx: AppContext, id: string): Row {
  const row = ctx.db.prepare(`${SELECT} WHERE m.id = ?`).get(id) as Row | undefined;
  if (!row) throw notFound('No such scheduled maintenance.');
  return row;
}

/** The Maintenance page's list: what is scheduled, then the last 30 days of windows that started, were cancelled or missed. */
export function scheduledMaintenanceList(ctx: AppContext): ScheduledMaintenance[] {
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  return (ctx.db.prepare(`${SELECT} WHERE m.status = 'scheduled' OR m.starts_at >= ? OR m.created_at >= ?
    ORDER BY CASE m.status WHEN 'scheduled' THEN 0 ELSE 1 END, m.starts_at DESC LIMIT 50`).all(since, since) as Row[]).map(view);
}

/** What everyone is told ahead: each window still to come, with what it says. Never the reason. */
export function upcomingMaintenance(ctx: AppContext): Array<{ id: string; message: string; startsAt: string; endsAt: string }> {
  const rows = ctx.db.prepare("SELECT id, message, starts_at, ends_at FROM scheduled_maintenance WHERE status = 'scheduled' AND ends_at > ? ORDER BY starts_at").all(now()) as Array<Pick<Row, 'id' | 'message' | 'starts_at' | 'ends_at'>>;
  return rows.map((r) => ({ id: r.id, message: r.message || SCHEDULED_MAINTENANCE_MESSAGE, startsAt: r.starts_at, endsAt: r.ends_at }));
}

export interface WindowInput { reason?: string; message?: string | null; startsAt?: string; endsAt?: string }

function validate(ctx: AppContext, input: { reason: string; message: string | null; startsAt: string; endsAt: string }, except: string | null) {
  const reason = input.reason.trim();
  if (reason.length < 10) throw badRequest('Say why the service will close, in at least ten characters. It goes in the audit trail.', { fieldErrors: { reason: 'At least ten characters.' } });
  if (reason.length > 300) throw badRequest('Keep the reason to 300 characters.', { fieldErrors: { reason: 'At most 300 characters.' } });
  const message = input.message?.replace(/\s+/g, ' ').trim() || null;
  if (message && message.length > 240) throw badRequest('Keep the message to 240 characters.', { fieldErrors: { message: 'At most 240 characters.' } });
  const start = Date.parse(input.startsAt);
  const end = Date.parse(input.endsAt);
  if (!Number.isFinite(start)) throw badRequest('The start is not a date and time.', { fieldErrors: { startsAt: 'Not a date and time.' } });
  if (!Number.isFinite(end)) throw badRequest('The planned end is not a date and time.', { fieldErrors: { endsAt: 'Not a date and time.' } });
  if (start <= Date.now() + 60_000) throw badRequest('Schedule it at least a minute ahead, or start maintenance now instead.', { fieldErrors: { startsAt: 'At least a minute ahead.' } });
  if (start > Date.now() + MAINTENANCE_AHEAD_DAYS * DAY) throw badRequest(`Schedule it within ${MAINTENANCE_AHEAD_DAYS} days.`, { fieldErrors: { startsAt: `Within ${MAINTENANCE_AHEAD_DAYS} days.` } });
  if (end <= start) throw badRequest('The planned end comes after the start.', { fieldErrors: { endsAt: 'After the start.' } });
  if (end > start + MAINTENANCE_LONGEST_HOURS * HOUR) throw badRequest('Plan the end within a week of the start.', { fieldErrors: { endsAt: 'Within a week of the start.' } });
  const startsAt = new Date(start).toISOString();
  const endsAt = new Date(end).toISOString();
  const overlap = ctx.db.prepare("SELECT starts_at, ends_at FROM scheduled_maintenance WHERE status = 'scheduled' AND id IS NOT ? AND starts_at < ? AND ends_at > ?").get(except, endsAt, startsAt) as { starts_at: string; ends_at: string } | undefined;
  if (overlap) throw conflict(`Maintenance is already scheduled from ${momentInWords(ctx, overlap.starts_at)} to ${momentInWords(ctx, overlap.ends_at)}. Change that one, or pick a time that does not overlap it.`, 'maintenance_overlap');
  // The window holding the service closed now counts too, to its planned end.
  const held = ctx.runtime.maintenance ? ctx.runtime.maintenanceWindow : null;
  if (held?.scheduledId && held.scheduledId !== except && held.until && startsAt < held.until) {
    throw conflict(`Scheduled maintenance is running until ${momentInWords(ctx, held.until)}. Start this one then or later, or move that end first.`, 'maintenance_overlap');
  }
  return { reason, message, startsAt, endsAt };
}

const describe = (w: { startsAt: string; endsAt: string; reason?: string }) => `from ${w.startsAt} to ${w.endsAt}${w.reason ? `: ${w.reason}` : ''}`;

export function scheduleMaintenance(ctx: AppContext, actor: SessionUser, input: WindowInput, ip?: string | null): ScheduledMaintenance {
  const kept = validate(ctx, { reason: input.reason ?? '', message: input.message ?? null, startsAt: input.startsAt ?? '', endsAt: input.endsAt ?? '' }, null);
  const id = newId();
  const at = now();
  ctx.db.transaction(() => {
    ctx.db.prepare(`INSERT INTO scheduled_maintenance (id, reason, message, starts_at, ends_at, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?)`)
      .run(id, kept.reason, kept.message, kept.startsAt, kept.endsAt, actor.id, at);
    recordChange(ctx, { scope: 'platform', setting: 'scheduledMaintenance', itemId: id, before: null, after: { message: kept.message, startsAt: kept.startsAt, endsAt: kept.endsAt }, actorId: actor.id, at });
    audit(ctx, { actor_id: actor.id, action: 'maintenance_scheduled', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: id, detail: describe(kept).slice(0, 900), ip });
  })();
  notifyStaff(ctx, 'platform.view', { kind: 'system', title: `${whoActs(actor)} scheduled maintenance`, message: `${kept.reason} Vantage closes to everyone but Vantage staff at the start.`, actionUrl: '/admin/maintenance' }, actor.id);
  rearm(ctx);
  return view(load(ctx, id));
}

/** Moves a window, or changes what it says, while it has not started; once it runs, only its planned end moves. */
export function rescheduleMaintenance(ctx: AppContext, actor: SessionUser, id: string, input: WindowInput, ip?: string | null): ScheduledMaintenance {
  const row = load(ctx, id);
  if (row.status === 'started' && running(ctx, id)) return moveRunningEnd(ctx, actor, row, input, ip);
  if (row.status !== 'scheduled') throw conflict(`That maintenance has ${row.status === 'started' ? 'ended' : `been ${row.status}`}.`, 'not_scheduled');
  const kept = validate(ctx, {
    reason: input.reason ?? row.reason, message: input.message === undefined ? row.message : input.message,
    startsAt: input.startsAt ?? row.starts_at, endsAt: input.endsAt ?? row.ends_at,
  }, id);
  const before = shape(row);
  const after = { message: kept.message, startsAt: kept.startsAt, endsAt: kept.endsAt };
  if (JSON.stringify(before) === JSON.stringify(after) && kept.reason === row.reason) return view(row);
  const at = now();
  ctx.db.transaction(() => {
    const changed = ctx.db.prepare("UPDATE scheduled_maintenance SET reason = ?, message = ?, starts_at = ?, ends_at = ?, updated_by = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'")
      .run(kept.reason, kept.message, kept.startsAt, kept.endsAt, actor.id, at, id).changes;
    if (!changed) throw conflict('That maintenance has started.', 'not_scheduled');
    if (JSON.stringify(before) !== JSON.stringify(after)) recordChange(ctx, { scope: 'platform', setting: 'scheduledMaintenance', itemId: id, before, after, actorId: actor.id, at });
    audit(ctx, { actor_id: actor.id, action: 'maintenance_rescheduled', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: id, detail: `${describe({ startsAt: row.starts_at, endsAt: row.ends_at })} → ${describe(kept)}`.slice(0, 900), ip });
  })();
  rearm(ctx);
  return view(load(ctx, id));
}

/** Is this the window the service is closed for now? */
const running = (ctx: AppContext, id: string) => Boolean(ctx.runtime.maintenance && ctx.runtime.maintenanceWindow?.scheduledId === id);

/**
 * The work runs late, or finishes early: the planned end of the window in force moves, so the service opens again then.
 * Still within a week of its start; its start, words and reason stay as they were when it closed the service.
 */
function moveRunningEnd(ctx: AppContext, actor: SessionUser, row: Row, input: WindowInput, ip?: string | null): ScheduledMaintenance {
  const asked = { reason: input.reason, message: input.message, startsAt: input.startsAt };
  const unchanged = (asked.reason === undefined || asked.reason.trim() === row.reason) && (asked.message === undefined || (asked.message?.replace(/\s+/g, ' ').trim() || null) === row.message)
    && (asked.startsAt === undefined || Date.parse(asked.startsAt) === Date.parse(row.starts_at));
  if (!unchanged) throw conflict('It has started, so only its planned end can change. End maintenance to open Vantage now.', 'already_started');
  if (input.endsAt === undefined) return view(row);
  const end = Date.parse(input.endsAt);
  if (!Number.isFinite(end)) throw badRequest('The planned end is not a date and time.', { fieldErrors: { endsAt: 'Not a date and time.' } });
  if (end <= Date.now() + 60_000) throw badRequest('Set the planned end at least a minute ahead, or end maintenance now instead.', { fieldErrors: { endsAt: 'At least a minute ahead.' } });
  const startedAt = Date.parse(row.started_at ?? row.starts_at);
  if (end > startedAt + MAINTENANCE_LONGEST_HOURS * HOUR) throw badRequest('Plan the end within a week of the start.', { fieldErrors: { endsAt: 'Within a week of the start.' } });
  const endsAt = new Date(end).toISOString();
  if (endsAt === row.ends_at) return view(row);
  // Never past the start of the next window, which would then find the service closed and leave it to this end.
  const next = ctx.db.prepare("SELECT starts_at FROM scheduled_maintenance WHERE status = 'scheduled' AND starts_at < ? ORDER BY starts_at LIMIT 1").get(endsAt) as { starts_at: string } | undefined;
  if (next) throw conflict(`Maintenance is scheduled from ${momentInWords(ctx, next.starts_at)}. End this one by then, or change that one first.`, 'maintenance_overlap');
  const at = now();
  const window = ctx.runtime.maintenanceWindow;
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("UPDATE scheduled_maintenance SET ends_at = ?, updated_by = ?, updated_at = ? WHERE id = ? AND status = 'started'").run(endsAt, actor.id, at, row.id);
      if (window) { ctx.runtime.maintenanceWindow = { ...window, until: endsAt }; ctx.saveRuntime(); }
      recordChange(ctx, { scope: 'platform', setting: 'scheduledMaintenance', itemId: row.id, before: shape(row), after: { ...shape(row), endsAt }, actorId: actor.id, at });
      audit(ctx, { actor_id: actor.id, action: 'maintenance_rescheduled', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: row.id, detail: `while running: planned end ${row.ends_at} → ${endsAt}`, ip });
    })();
  } catch (error) {
    // The saved settings roll back with the transaction; the ones in memory do not.
    ctx.runtime.maintenanceWindow = window;
    throw error;
  }
  notifyStaff(ctx, 'platform.view', { kind: 'system', title: `${whoActs(actor)} moved the end of maintenance`, message: `Vantage now opens again on ${momentInWords(ctx, endsAt)}.`, actionUrl: '/admin/maintenance' }, actor.id);
  rearm(ctx);
  return view(load(ctx, row.id));
}

export function cancelScheduledMaintenance(ctx: AppContext, actor: SessionUser, id: string, note: string | null, ip?: string | null): ScheduledMaintenance {
  const row = load(ctx, id);
  if (row.status !== 'scheduled') throw conflict(`That maintenance has ${row.status === 'started' ? 'started; end it from Maintenance' : `already been ${row.status}`}.`, 'not_scheduled');
  const at = now();
  ctx.db.transaction(() => {
    const changed = ctx.db.prepare("UPDATE scheduled_maintenance SET status = 'cancelled', cancelled_by = ?, cancelled_at = ? WHERE id = ? AND status = 'scheduled'").run(actor.id, at, id).changes;
    if (!changed) throw conflict('That maintenance has started.', 'not_scheduled');
    recordChange(ctx, { scope: 'platform', setting: 'scheduledMaintenance', itemId: id, before: shape(row), after: null, actorId: actor.id, at });
    audit(ctx, { actor_id: actor.id, action: 'maintenance_window_cancelled', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: id, detail: `${describe({ startsAt: row.starts_at, endsAt: row.ends_at })}${note?.trim() ? `; ${note.trim()}` : ''}`.slice(0, 900), ip });
  })();
  notifyStaff(ctx, 'platform.view', { kind: 'system', title: `${whoActs(actor)} cancelled scheduled maintenance`, message: note?.trim() || null, actionUrl: '/admin/maintenance' }, actor.id);
  rearm(ctx);
  return view(load(ctx, id));
}

/**
 * What the minute sweep and the start timer do: each window whose start has come closes the service, as its scheduler
 * would have (or is marked started if maintenance is on already); one whose start passed while the service was down
 * closes late if its planned end is still ahead, and is marked missed otherwise. Once the planned end of the window in
 * force has passed, the service opens again and the staff are told. `at` is the moment the sweep runs as, for the tests.
 */
export function sweepScheduledMaintenance(ctx: AppContext, at = Date.now()) {
  const moment = new Date(at).toISOString();
  const result = { started: 0, missed: 0, reopened: 0 };
  const due = ctx.db.prepare(`${SELECT} WHERE m.status = 'scheduled' AND m.starts_at <= ? ORDER BY m.starts_at`).all(moment) as Row[];
  // Each is one change with its entry on the trail. One that could not be recorded is not in force, and the next sweep
  // takes it up again.
  for (const row of due) {
    const became = inOneChange(ctx, () => begin(ctx, row, moment));
    if (!became) continue;
    result[became] += 1;
    if (became === 'started') stopDatabaseUpkeep(ctx);
  }
  // The schedule opens what it closed, at the planned end. Maintenance somebody started by hand waits for them.
  const current = ctx.runtime.maintenance ? ctx.runtime.maintenanceWindow : null;
  if (current?.scheduledId && current.until && current.until <= moment) {
    inOneChange(ctx, () => openAgain(ctx, current, at));
    result.reopened += 1;
  }
  return result;
}

/** What a window whose start has come becomes: started, or missed where its planned end has passed as well. */
function begin(ctx: AppContext, row: Row, moment: string): 'started' | 'missed' | null {
  if (row.ends_at <= moment) {
    if (!ctx.db.prepare("UPDATE scheduled_maintenance SET status = 'missed' WHERE id = ? AND status = 'scheduled'").run(row.id).changes) return null;
    audit(ctx, { actor_id: null, action: 'maintenance_window_missed', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: row.id, detail: `${describe({ startsAt: row.starts_at, endsAt: row.ends_at })}: the service was not running at its start, or its start could not be recorded` });
    notifyStaff(ctx, 'platform.view', { kind: 'system', title: 'Scheduled maintenance did not start', message: `The service was not running from ${momentInWords(ctx, row.starts_at)} to ${momentInWords(ctx, row.ends_at)}, or the start could not be recorded, so it never closed. Schedule it again if it is still needed.`, actionUrl: '/admin/maintenance' });
    return 'missed';
  }
  if (!ctx.db.prepare("UPDATE scheduled_maintenance SET status = 'started', started_at = ? WHERE id = ? AND status = 'scheduled'").run(moment, row.id).changes) return null;
  const held = ctx.runtime.maintenance ? ctx.runtime.maintenanceWindow : null;
  if (held?.scheduledId) {
    // The window before it still holds the service closed (back to back, or both passed while the service was down):
    // this one takes over, so the service stays closed to its own planned end rather than opening at the other's.
    const until = held.until && held.until > row.ends_at ? held.until : row.ends_at;
    ctx.runtime.maintenanceWindow = {
      reason: row.reason, message: row.message, until, startedAt: held.startedAt,
      startedBy: row.created_by, startedByName: `the schedule ${row.created_name?.trim() || 'a Vantage Administrator'} set`, scheduledId: row.id,
    };
    ctx.saveRuntime();
    audit(ctx, { actor_id: null, action: 'maintenance_window_started', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: row.id, detail: `${describe({ startsAt: row.starts_at, endsAt: row.ends_at })}; took over from the scheduled maintenance before it, so the service stays closed` });
    notifyStaff(ctx, 'platform.view', { kind: 'system', title: 'Scheduled maintenance continues', message: `${row.reason} The next scheduled window began as the last one ended. Vantage stays closed until ${momentInWords(ctx, until)}, when it opens again on its own.`, actionUrl: '/admin/maintenance' });
    return 'started';
  }
  if (ctx.runtime.maintenance) {
    // Somebody closed the service by hand already: it stays as they closed it, to end when they end it.
    audit(ctx, { actor_id: null, action: 'maintenance_window_started', category: 'enterprise', entity: 'scheduled_maintenance', entity_id: row.id, detail: `${describe({ startsAt: row.starts_at, endsAt: row.ends_at })}; maintenance was already on` });
    return 'started';
  }
  const window: MaintenanceWindow = {
    reason: row.reason, message: row.message, until: row.ends_at, startedAt: moment,
    // Pages say it was started by this: the service closed it on its own, as its scheduler set it to.
    startedBy: row.created_by, startedByName: `the schedule ${row.created_name?.trim() || 'a Vantage Administrator'} set`, scheduledId: row.id,
  };
  ctx.runtime.maintenance = true;
  ctx.runtime.maintenanceWindow = window;
  ctx.saveRuntime();
  audit(ctx, { actor_id: null, action: 'maintenance_on', entity: 'platform', entity_id: row.id, detail: `scheduled by ${row.created_name?.trim() || row.created_by}: ${row.reason}; expected end ${row.ends_at}`.slice(0, 900) });
  notifyStaff(ctx, 'platform.view', { kind: 'system', title: 'Scheduled maintenance has started', message: `${row.reason} Only Vantage staff can sign in until ${momentInWords(ctx, row.ends_at)}, when it opens again on its own, unless somebody ends it sooner.`, actionUrl: '/admin/maintenance' });
  return 'started';
}

function openAgain(ctx: AppContext, held: MaintenanceWindow, at: number) {
  const minutes = Math.max(0, Math.round((at - Date.parse(held.startedAt)) / 60_000));
  ctx.runtime.maintenance = false;
  ctx.runtime.maintenanceWindow = null;
  ctx.saveRuntime();
  ctx.db.prepare('UPDATE scheduled_maintenance SET reopened_at = ? WHERE id = ? AND reopened_at IS NULL').run(new Date(at).toISOString(), held.scheduledId);
  audit(ctx, { actor_id: null, action: 'maintenance_off', entity: 'platform', entity_id: held.scheduledId, detail: `at its planned end, after ${minutes} min, as scheduled` });
  notifyStaff(ctx, 'platform.view', { kind: 'system', title: 'Scheduled maintenance ended on time', message: `Vantage is open again after ${minutes} minute${minutes === 1 ? '' : 's'}, at the planned end.`, actionUrl: '/admin/maintenance' });
}

// The start timer: armed by startSchedulers only, so a test that never starts them has no timer.
const timers = new WeakMap<AppContext, NodeJS.Timeout | null>();
/** setTimeout holds at most about 24.8 days; a start further off is reached in steps. */
const LONGEST_WAIT = 2 ** 31 - 1;

/**
 * Sets a timer for the next scheduled start or planned end, to the second, so the service closes and opens on time. Once
 * a sweep has run, a moment still past means it could not act (a write refused, say): the timer waits half a minute
 * rather than firing again at once, and the minute sweep stays the net.
 */
export function armMaintenanceTimer(ctx: AppContext, afterSweep = false) {
  const previous = timers.get(ctx);
  if (previous) clearTimeout(previous);
  const start = (ctx.db.prepare("SELECT MIN(starts_at) AS at FROM scheduled_maintenance WHERE status = 'scheduled'").get() as { at: string | null }).at;
  // The planned end of the window the service is closed for, when the schedule closed it, is the other moment to act.
  const window = ctx.runtime.maintenance ? ctx.runtime.maintenanceWindow : null;
  const end = window?.scheduledId && window.until ? window.until : null;
  const next = [start, end].filter((t): t is string => Boolean(t)).sort()[0];
  if (!next) { timers.set(ctx, null); return; }
  const due = Date.parse(next) - Date.now();
  const wait = Math.min(due > 0 ? due : afterSweep ? 30_000 : 0, LONGEST_WAIT);
  const timer = setTimeout(() => {
    try { sweepScheduledMaintenance(ctx); } catch (error) { console.warn(`Scheduled maintenance could not act: ${(error as Error).message}`); }
    armMaintenanceTimer(ctx, true);
  }, wait);
  timer.unref?.();
  timers.set(ctx, timer);
}

export function disarmMaintenanceTimer(ctx: AppContext) {
  const timer = timers.get(ctx);
  if (timer) clearTimeout(timer);
  timers.delete(ctx);
}

/** After a change, only where startSchedulers armed a timer. */
function rearm(ctx: AppContext) {
  if (timers.has(ctx)) armMaintenanceTimer(ctx);
}
