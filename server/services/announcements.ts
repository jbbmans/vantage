import type { AppContext, SessionUser } from '../context.ts';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors.ts';
import { idFor, now } from '../lib/ids.ts';
import { parseJson } from '../lib/json.ts';
import { madeBefore } from './madeBefore.ts';
import {
  ANNOUNCEMENT_AHEAD_DAYS, ANNOUNCEMENT_LONGEST_DAYS, ANNOUNCEMENT_MAX, ANNOUNCEMENTS_OPEN_MAX, SCHEDULED_MAINTENANCE_MESSAGE,
  type Announcement, type AnnouncementState, type LiveNotice, type LiveNotices,
} from '../../shared/announcements.ts';
import { audit, firstUnits } from './audit.ts';
import { recordChange } from './settingHistory.ts';
import { upcomingMaintenance } from './maintenanceSchedule.ts';

/**
 * Timed announcements (ADR-0053). A Vantage Administrator posts one to the whole service; a Lead Unit Manager or Unit
 * Manager posts one to their own Unit Instance, which shows only to its members and in its console. Each shows from its
 * start to its end, or until withdrawn, and is never deleted: an edit or a withdrawal is in its history with the values
 * before and after. Pages are sent only what shows now, with each one's end and the next moment that changes, so an
 * announcement appears and goes on time without a reload.
 */

interface Row {
  id: string; org_id: string | null; message: string; starts_at: string; ends_at: string | null;
  created_by: string | null; created_at: string; updated_by: string | null; updated_at: string | null;
  withdrawn_by: string | null; withdrawn_at: string | null;
  created_name?: string | null; updated_name?: string | null; withdrawn_name?: string | null;
}

export interface AnnouncementInput {
  message?: string; startsAt?: string | null; endsAt?: string | null;
  /** What the author of an edit read of each part they change. */
  was?: { message?: string; startsAt?: string | null; endsAt?: string | null };
}

const PARTS = { message: 'words', startsAt: 'start', endsAt: 'end' } as const;
type Part = keyof typeof PARTS;
const sameTime = (a: string | null | undefined, b: string | null) => (a == null || b == null ? (a ?? null) === b : Date.parse(a) === Date.parse(b));

/** A start that asks for now: none, or a time already past. */
const startsNow = (asked: string | null | undefined, at: string) => !asked || Date.parse(asked) <= Date.parse(at);

/**
 * The parts an edit changes that no longer hold what its author read: someone changed them since the form was opened.
 * A part that already holds what the edit asks for is no conflict, so the same edit sent again after its answer was
 * lost goes through and changes nothing (the rule an assignment is held to as well).
 */
function movedSince(input: AnnouncementInput, holds: { message: string; startsAt: string; endsAt: string | null }, at: string): Part[] {
  const was = input.was;
  if (!was) return [];
  const read = (part: Part) => (part === 'message' ? was.message === holds.message : sameTime(was[part], holds[part]));
  const asked = (part: Part) => {
    if (part === 'message') return message(input.message ?? '') === holds.message;
    if (part === 'startsAt' && startsNow(input.startsAt, at)) return holds.startsAt <= at;
    return sameTime(input[part], holds[part]);
  };
  return (Object.keys(PARTS) as Part[]).filter((part) => input[part] !== undefined && was[part] !== undefined && !read(part) && !asked(part));
}

const KEPT: Record<Part, 'message' | 'startsAt' | 'endsAt'> = { message: 'message', startsAt: 'startsAt', endsAt: 'endsAt' };

/**
 * Who last changed these parts, from the announcement's history, newest first. Never whoever edited it last, who may
 * have changed another part, and never the person asking: a part they changed themselves names nobody.
 */
function changedBy(ctx: AppContext, id: string, parts: Part[], askerId: string): string[] {
  const rows = ctx.db.prepare(`SELECT c.before_value, c.after_value, c.actor_id, NULLIF(TRIM(a.first_name || ' ' || a.last_name), '') AS actor
      FROM setting_changes c LEFT JOIN users a ON a.id = c.actor_id WHERE c.setting = 'announcement' AND c.item_id = ? ORDER BY c.id DESC LIMIT 200`)
    .all(id) as Array<{ before_value: string; after_value: string; actor_id: string | null; actor: string | null }>;
  const names: string[] = [];
  for (const part of parts) {
    const change = rows.find((row) => {
      const before = parseJson<Record<string, unknown> | null>(row.before_value, null);
      const after = parseJson<Record<string, unknown> | null>(row.after_value, null);
      return Boolean(before && after) && before![KEPT[part]] !== after![KEPT[part]];
    });
    if (change?.actor && change.actor_id !== askerId && !names.includes(change.actor)) names.push(change.actor);
  }
  return names;
}

const DAY = 86_400_000;

const stateOf = (row: Row, at: string): AnnouncementState =>
  row.withdrawn_at ? 'withdrawn' : row.starts_at > at ? 'scheduled' : row.ends_at && row.ends_at <= at ? 'ended' : 'showing';

const named = (column: string, alias: string) => `NULLIF(TRIM(${alias}.first_name || ' ' || ${alias}.last_name), '') AS ${column}`;
const SELECT = `SELECT a.*, ${named('created_name', 'c')}, ${named('updated_name', 'u')}, ${named('withdrawn_name', 'w')}
  FROM announcements a LEFT JOIN users c ON c.id = a.created_by LEFT JOIN users u ON u.id = a.updated_by LEFT JOIN users w ON w.id = a.withdrawn_by`;

function view(row: Row, at: string): Announcement {
  return {
    id: row.id, message: row.message, startsAt: row.starts_at, endsAt: row.ends_at, state: stateOf(row, at),
    createdBy: row.created_name ?? null, createdAt: row.created_at, updatedBy: row.updated_name ?? null, updatedAt: row.updated_at,
    withdrawnBy: row.withdrawn_name ?? null, withdrawnAt: row.withdrawn_at,
  };
}

/** What the history keeps of an announcement: its words and its times. */
const shape = (row: Pick<Row, 'message' | 'starts_at' | 'ends_at'>) => ({ message: row.message, startsAt: row.starts_at, endsAt: row.ends_at });

const scopeClause = (orgId: string | null) => (orgId ? 'a.org_id = ?' : 'a.org_id IS NULL AND ? IS NULL');

/** A console's announcements: what shows or waits to, then the last 30 days of those that ended or were withdrawn. */
export function listAnnouncements(ctx: AppContext, orgId: string | null): Announcement[] {
  const at = now();
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  const rows = ctx.db.prepare(`${SELECT} WHERE ${scopeClause(orgId)}
      AND (a.withdrawn_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > ?) OR COALESCE(a.withdrawn_at, a.ends_at) >= ?)
    ORDER BY CASE WHEN a.withdrawn_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > ?) THEN 0 ELSE 1 END, a.starts_at DESC LIMIT 100`)
    .all(orgId, at, since, at) as Row[];
  return rows.map((row) => view(row, at));
}

function load(ctx: AppContext, orgId: string | null, id: string): Row {
  const row = ctx.db.prepare(`${SELECT} WHERE a.id = ? AND ${scopeClause(orgId)}`).get(id, orgId) as Row | undefined;
  if (!row) throw notFound('No such announcement.');
  return row;
}

const message = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A start ahead as asked; none, or one already past, is now. Text that is no date is passed on to be refused. */
function startFrom(asked: string | null | undefined, at: string): string {
  if (!asked) return at;
  const ms = Date.parse(asked);
  if (!Number.isFinite(ms)) return asked;
  return ms > Date.parse(at) ? new Date(ms).toISOString() : at;
}

function validate(input: { message: string; startsAt: string; endsAt: string | null }, { startFixed }: { startFixed: boolean }) {
  const text = message(input.message);
  if (!text) throw badRequest('Write the announcement.', { fieldErrors: { message: 'Required.' } });
  if (text.length > ANNOUNCEMENT_MAX) throw badRequest(`An announcement is at most ${ANNOUNCEMENT_MAX} characters.`, { fieldErrors: { message: `At most ${ANNOUNCEMENT_MAX} characters.` } });
  const start = Date.parse(input.startsAt);
  if (!Number.isFinite(start)) throw badRequest('The start is not a date and time.', { fieldErrors: { startsAt: 'Not a date and time.' } });
  if (!startFixed && start > Date.now() + ANNOUNCEMENT_AHEAD_DAYS * DAY) throw badRequest(`Start it within ${ANNOUNCEMENT_AHEAD_DAYS} days.`, { fieldErrors: { startsAt: `Within ${ANNOUNCEMENT_AHEAD_DAYS} days.` } });
  let end: number | null = null;
  if (input.endsAt) {
    end = Date.parse(input.endsAt);
    if (!Number.isFinite(end)) throw badRequest('The end is not a date and time.', { fieldErrors: { endsAt: 'Not a date and time.' } });
    if (end <= start) throw badRequest('The end comes after the start.', { fieldErrors: { endsAt: 'After the start.' } });
    if (end <= Date.now()) throw badRequest('The end has already passed. Withdraw the announcement instead.', { fieldErrors: { endsAt: 'Pick a time ahead.' } });
    if (end > start + ANNOUNCEMENT_LONGEST_DAYS * DAY) throw badRequest('An announcement runs for a year at most. Leave the end blank to show it until it is withdrawn.', { fieldErrors: { endsAt: 'Within a year of the start.' } });
  }
  return { message: text, startsAt: new Date(start).toISOString(), endsAt: end === null ? null : new Date(end).toISOString() };
}

const describe = (row: { message: string; starts_at: string; ends_at: string | null }) =>
  `"${row.message.length > 80 ? `${firstUnits(row.message, 80)}…` : row.message}", from ${row.starts_at} ${row.ends_at ? `to ${row.ends_at}` : 'until withdrawn'}`;

function auditOf(ctx: AppContext, actor: SessionUser, orgId: string | null, step: 'posted' | 'edited' | 'withdrawn', id: string, detail: string, ip?: string | null) {
  const entry = { actor_id: actor.id, entity: 'announcement', entity_id: id, detail: detail.slice(0, 900), ip };
  // The service's announcements are enterprise administration; a Unit Instance's are in its own trail.
  if (orgId) {
    const unit = { ...entry, category: 'unit' as const, org_id: orgId };
    if (step === 'posted') audit(ctx, { action: 'instance_announcement_posted', ...unit });
    else if (step === 'edited') audit(ctx, { action: 'instance_announcement_edited', ...unit });
    else audit(ctx, { action: 'instance_announcement_withdrawn', ...unit });
    return;
  }
  const service = { ...entry, category: 'enterprise' as const };
  if (step === 'posted') audit(ctx, { action: 'announcement_posted', ...service });
  else if (step === 'edited') audit(ctx, { action: 'announcement_edited', ...service });
  else audit(ctx, { action: 'announcement_withdrawn', ...service });
}

export function postAnnouncement(ctx: AppContext, actor: SessionUser, orgId: string | null, input: AnnouncementInput, ip?: string | null, name?: string | null): Announcement {
  const at = now();
  const id = idFor(actor.id, `announcement ${orgId ?? 'of the service'}`, name);
  if (madeBefore(ctx, 'announcements', id)) return view(load(ctx, orgId, id), at);
  const kept = validate({ message: input.message ?? '', startsAt: startFrom(input.startsAt, at), endsAt: input.endsAt ?? null }, { startFixed: false });
  const open = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM announcements a WHERE ${scopeClause(orgId)} AND a.withdrawn_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > ?)`).get(orgId, at) as { n: number }).n;
  const most = orgId ? ANNOUNCEMENTS_OPEN_MAX.org : ANNOUNCEMENTS_OPEN_MAX.platform;
  if (open >= most) throw conflict(`${most} announcements are showing or waiting to show${orgId ? ' in this Unit Instance' : ''}. Withdraw one first.`, 'too_many_announcements');
  ctx.db.transaction(() => {
    ctx.db.prepare('INSERT INTO announcements (id, org_id, message, starts_at, ends_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, orgId, kept.message, kept.startsAt, kept.endsAt, actor.id, at);
    recordChange(ctx, { scope: orgId ? 'org' : 'platform', orgId, setting: 'announcement', itemId: id, before: null, after: kept, actorId: actor.id, at });
    auditOf(ctx, actor, orgId, 'posted', id, describe({ message: kept.message, starts_at: kept.startsAt, ends_at: kept.endsAt }), ip);
  })();
  return view(load(ctx, orgId, id), now());
}

/**
 * Changes the words or times of one that shows or waits to. One that has started keeps its start. An edit that says what
 * its author read (`was`) is refused when a part it changes was changed since, with what the announcement holds now.
 */
export function editAnnouncement(ctx: AppContext, actor: SessionUser, orgId: string | null, id: string, input: AnnouncementInput, ip?: string | null): Announcement {
  const row = load(ctx, orgId, id);
  const at = now();
  const state = stateOf(row, at);
  if (state === 'withdrawn' || state === 'ended') throw conflict(`That announcement has ${state === 'withdrawn' ? 'been withdrawn' : 'ended'}. Post a new one.`, 'announcement_closed');
  const moved = movedSince(input, shape(row), at);
  if (moved.length) {
    const listed = (words: string[]) => (words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
    const who = changedBy(ctx, id, moved, actor.id);
    throw conflict(`This announcement’s ${listed(moved.map((part) => PARTS[part]))} changed since you opened it${who.length ? `, by ${listed(who)}` : ''}. Read what it holds now, then save again to replace it with yours.`,
      'announcement_changed', { fields: moved, current: view(row, at) });
  }
  const started = state === 'showing';
  // One that shows keeps its start. A start that asks for now, or for a time already past, asks for what it has.
  if (started && input.startsAt !== undefined && !startsNow(input.startsAt, at) && Date.parse(input.startsAt!) !== Date.parse(row.starts_at)) {
    throw new HttpError(400, 'It is already showing, so its start stays. Change the words or the end, or withdraw it.', 'already_showing', { fieldErrors: { startsAt: 'Already showing.' } });
  }
  const startsAt = !started && input.startsAt !== undefined ? startFrom(input.startsAt, at) : row.starts_at;
  const kept = validate({ message: input.message ?? row.message, startsAt, endsAt: input.endsAt === undefined ? row.ends_at : input.endsAt }, { startFixed: started });
  const before = shape(row);
  if (JSON.stringify(before) === JSON.stringify(kept)) return view(row, at);
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE announcements SET message = ?, starts_at = ?, ends_at = ?, updated_by = ?, updated_at = ? WHERE id = ? AND withdrawn_at IS NULL')
      .run(kept.message, kept.startsAt, kept.endsAt, actor.id, at, id);
    recordChange(ctx, { scope: orgId ? 'org' : 'platform', orgId, setting: 'announcement', itemId: id, before, after: kept, actorId: actor.id, at });
    auditOf(ctx, actor, orgId, 'edited', id, `${describe(row)} → ${describe({ message: kept.message, starts_at: kept.startsAt, ends_at: kept.endsAt })}`, ip);
  })();
  return view(load(ctx, orgId, id), now());
}

/** Takes one down early, or stops one that has not started. It stays in the list and its history. */
export function withdrawAnnouncement(ctx: AppContext, actor: SessionUser, orgId: string | null, id: string, ip?: string | null): Announcement {
  const row = load(ctx, orgId, id);
  const at = now();
  const state = stateOf(row, at);
  if (state === 'withdrawn') throw conflict('That announcement was already withdrawn.', 'announcement_closed');
  if (state === 'ended') throw conflict('That announcement has already ended.', 'announcement_closed');
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE announcements SET withdrawn_by = ?, withdrawn_at = ? WHERE id = ? AND withdrawn_at IS NULL').run(actor.id, at, id);
    recordChange(ctx, { scope: orgId ? 'org' : 'platform', orgId, setting: 'announcement', itemId: id, before: shape(row), after: null, actorId: actor.id, at });
    auditOf(ctx, actor, orgId, 'withdrawn', id, `${describe(row)}, ${state === 'scheduled' ? 'before it started' : 'while showing'}`, ip);
  })();
  return view(load(ctx, orgId, id), now());
}

/** The Unit Instances whose announcements this person is shown: those they belong to, while each is active. */
function readerOrgs(ctx: AppContext, userId: string): string[] {
  return (ctx.db.prepare(`SELECT DISTINCT u.org_id FROM unit_members m JOIN units u ON u.id = m.unit_id JOIN organizations o ON o.id = u.org_id
     WHERE m.user_id = ? AND u.active = 1 AND o.status = 'active'`).all(userId) as Array<{ org_id: string }>).map((r) => r.org_id);
}

/** A Unit Instance role the reader holds and has not lapsed, in a Unit Instance that is active. */
function holdsRoleIn(ctx: AppContext, userId: string, orgId: string, at: string): boolean {
  return Boolean(ctx.db.prepare(`SELECT 1 FROM org_roles r JOIN organizations o ON o.id = r.org_id
     WHERE r.org_id = ? AND r.user_id = ? AND (r.expires_at IS NULL OR r.expires_at > ?) AND o.status = 'active' LIMIT 1`).get(orgId, userId, at));
}

/**
 * What a page shows now: the service's announcements, the reader's Unit Instances' when one is signed in (or only
 * `orgId`'s, for its console), and maintenance planned ahead; with the next moment any of that changes.
 */
export function liveNotices(ctx: AppContext, reader: { userId: string | null; orgId?: string | null; platformOnly?: boolean }): LiveNotices {
  const at = now();
  let orgs: string[] = [];
  if (reader.userId && !reader.platformOnly) {
    const mine = readerOrgs(ctx, reader.userId);
    // A console asks for its own Unit Instance's, shown to one of its members or a holder of one of its roles.
    orgs = reader.orgId === undefined ? mine : reader.orgId && (mine.includes(reader.orgId) || holdsRoleIn(ctx, reader.userId, reader.orgId, at)) ? [reader.orgId] : [];
  }
  const inOrgs = orgs.length ? ` OR a.org_id IN (${orgs.map(() => '?').join(', ')})` : '';
  const rows = ctx.db.prepare(`SELECT a.id, a.org_id, o.name AS org_name, a.message, a.starts_at, a.ends_at FROM announcements a LEFT JOIN organizations o ON o.id = a.org_id
     WHERE a.withdrawn_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > ?) AND (a.org_id IS NULL${inOrgs})
     ORDER BY a.starts_at, a.id`).all(at, ...orgs) as Array<{ id: string; org_id: string | null; org_name: string | null; message: string; starts_at: string; ends_at: string | null }>;
  const maintenance = upcomingMaintenance(ctx);
  const changes: string[] = [];
  const notices: LiveNotice[] = [];
  for (const row of rows) {
    if (row.starts_at > at) { changes.push(row.starts_at); continue; }
    if (row.ends_at) changes.push(row.ends_at);
    notices.push({ id: row.id, kind: 'announcement', orgId: row.org_id, orgName: row.org_name, message: row.message, startsAt: row.starts_at, endsAt: row.ends_at });
  }
  // While a scheduled window holds the service closed, a signed-in page keeps it until the service opens again, with its
  // planned end as it stands now. The sign-in page and the Vantage Administrator console say so in words of their own.
  const held = ctx.runtime.maintenance ? ctx.runtime.maintenanceWindow : null;
  if (held?.scheduledId && held.until && held.until > at && reader.userId && !reader.platformOnly) {
    changes.push(held.until);
    notices.push({ id: held.scheduledId, kind: 'maintenance', orgId: null, orgName: null, message: held.message || SCHEDULED_MAINTENANCE_MESSAGE, startsAt: held.startedAt, endsAt: held.until });
  }
  for (const window of maintenance) {
    if (window.id === held?.scheduledId) continue;
    // A start already passed is the sweep's to act on within the minute; the page does not wait on it again.
    if (window.startsAt > at) changes.push(window.startsAt);
    notices.push({ id: window.id, kind: 'maintenance', orgId: null, orgName: null, message: window.message, startsAt: window.startsAt, endsAt: window.endsAt });
  }
  changes.sort();
  return { notices, nextChangeAt: changes[0] ?? null, serverTime: at };
}
