import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { assertSameInstance, can, isMember, PERMISSIONS } from '../authz/scope.ts';
import { audit } from './audit.ts';
import { record } from './telemetry.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { idFor, newId, now } from '../lib/ids.ts';
import { madeBefore } from './madeBefore.ts';
import { zonedDateOf, zonedDay } from '../lib/clock.ts';
import { zoneOf } from '../lib/zone.ts';
import { parseEml, looksLikeOutlookMsg, EmlError, type ParsedEmail } from '../lib/eml.ts';
import { sanitizeEmailHtml, htmlToText } from '../lib/sanitizeHtml.ts';
import { readable as readableWork, readableItem, type WorkItemRow } from './work.ts';
import { CONTACT_LIMITS, ITEM_THREADS_SHOWN, MESSAGE_TEXT_MAX, THREAD_MOVES, THREAD_SUBJECT_MAX, THREADS_COUNTED } from '../../shared/api/correspondence.ts';
import type {
  ContactRow, ImportResult, ThreadDetail, ThreadMessage, ThreadMessageRow, ThreadPage, ThreadRow, ThreadState, ThreadSummary,
} from '../../shared/api/correspondence.ts';

export const THREAD_STATES = ['draft', 'sent', 'awaiting_reply', 'response_received', 'ksd_received', 'resolved'] as const satisfies readonly ThreadState[];

export function assertPlacement(ctx: AppContext, scope: Scope, unitId: string | null, visibility: string) {
  if (visibility === 'private') {
    // Its owner alone sees it, so it may be filed under any unit, but only under one there is.
    if (unitId && !ctx.db.prepare('SELECT 1 FROM units WHERE id = ?').get(unitId)) throw badRequest('No such unit.', { fieldErrors: { unit_id: 'No such unit.' } });
    return;
  }
  if (!unitId) throw badRequest('Choose the unit this correspondence belongs to.');
  if (!isMember(scope, unitId)) throw forbidden('You are not a member of that unit.');
}

const readable = (scope: Scope, user: SessionUser, row: { owner_id: string; unit_id: string | null; visibility: string }) =>
  row.owner_id === user.id || (row.visibility === 'unit' && Boolean(row.unit_id) && isMember(scope, row.unit_id!));

const writable = (scope: Scope, user: SessionUser, row: { owner_id: string; unit_id: string | null; visibility: string }) =>
  row.owner_id === user.id || (Boolean(row.unit_id) && can(scope, PERMISSIONS.MANAGE_RECORDS, row.unit_id!));

interface ContactAccessRow { owner_id: string; unit_id: string | null; visibility: string; deleted_at?: string | null }

/**
 * The one rule for reading a contact (ADR-0035): it is not removed, and it is the reader's own or shared with a unit they
 * belong to. A thread the reader may open does not lend them its contact; every list, detail and join uses this rule or
 * contactReadableSql, its SQL twin.
 */
export const contactReadable = (scope: Scope, user: SessionUser, row: ContactAccessRow) =>
  !row.deleted_at && (row.owner_id === user.id || (row.visibility === 'unit' && Boolean(row.unit_id) && isMember(scope, row.unit_id!)));

/**
 * The one rule for changing a contact (ADR-0035): its owner, or someone who can read a shared contact and manages records
 * in its unit. A private contact is its owner's alone, whoever manages the unit it was once shared with.
 */
export const contactWritable = (scope: Scope, user: SessionUser, row: ContactAccessRow) =>
  contactReadable(scope, user, row)
  && (row.owner_id === user.id || (row.visibility === 'unit' && can(scope, PERMISSIONS.MANAGE_RECORDS, row.unit_id!)));

/** contactReadable as SQL over the contact alias `c`, with its parameters in order. */
function contactReadableSql(user: SessionUser, scope: Scope): { sql: string; params: unknown[] } {
  const units = scope.unitIds;
  return units.length
    ? { sql: `(c.deleted_at IS NULL AND (c.owner_id = ? OR (c.visibility = 'unit' AND c.unit_id IN (${units.map(() => '?').join(',')}))))`, params: [user.id, ...units] }
    : { sql: '(c.deleted_at IS NULL AND c.owner_id = ?)', params: [user.id] };
}

export function listContacts(ctx: AppContext, user: SessionUser, scope: Scope) {
  const readableClause = contactReadableSql(user, scope);
  return ctx.db.prepare(`SELECT c.* FROM contacts c WHERE ${readableClause.sql} ORDER BY c.name`).all(...readableClause.params) as ContactRow[];
}

/** `again`: sent once more after a lost answer, and nothing was written this time. */
export interface ContactChange { action: 'create_contact' | 'edit_contact'; contact: ContactRow; detail: string; again?: true }

/**
 * Add or change a contact. A change is checked and written in one transaction against the version the editor read, so a
 * contact made private, moved or removed meanwhile is never overwritten (ADR-0035). The returned detail names only what
 * kind of change it was, never the contact's words, for the audit trail.
 */
export function saveContact(ctx: AppContext, user: SessionUser, scope: Scope, input: Record<string, unknown>, id?: string, sentAs?: string | null): ContactChange {
  const newContactId = idFor(user.id, 'contact', sentAs);
  if (!id && madeBefore(ctx, 'contacts', newContactId)) {
    const contact = ctx.db.prepare('SELECT * FROM contacts WHERE id = ?').get(newContactId) as ContactRow & ContactAccessRow;
    if (!contactReadable(scope, user, contact)) throw notFound('No such contact.');
    return { action: 'create_contact', contact, detail: contact.visibility, again: true };
  }
  const cut = (field: keyof typeof CONTACT_LIMITS) => String(input[field] || '').slice(0, CONTACT_LIMITS[field]) || null;
  const name = String(input.name || '').trim().slice(0, CONTACT_LIMITS.name);
  if (!name) throw badRequest('Give the contact a name.');
  const visibility = input.visibility === 'private' ? 'private' : 'unit';
  const unitId = (input.unit_id as string | null) || null;
  assertPlacement(ctx, scope, unitId, visibility);
  const email = String(input.email || '').trim().toLowerCase().slice(0, CONTACT_LIMITS.email) || null;
  if (email && !email.includes('@')) throw badRequest('That does not look like an email address.');
  const at = now();
  const fields = [name, email, cut('organization'), cut('role'), cut('phone'), cut('notes')];

  if (id) {
    const expected = input.version == null ? null : Number(input.version);
    return ctx.db.transaction((): ContactChange => {
      const existing = ctx.db.prepare('SELECT * FROM contacts WHERE id = ? AND deleted_at IS NULL').get(id) as (ContactAccessRow & Record<string, unknown>) | undefined;
      // A contact the editor cannot read is answered as missing, so an id learned earlier says nothing about it now.
      if (!existing || !contactReadable(scope, user, existing)) throw notFound('No such contact.');
      if (!contactWritable(scope, user, existing)) throw forbidden('That contact is not yours to edit.');
      if (expected != null && Number(existing.version) !== expected) {
        throw conflict('Someone changed this contact since you opened it. Open it again to see the change.', 'version_conflict');
      }
      const owner = existing.owner_id === user.id;
      if (!owner) {
        // Only its owner makes a shared contact private again, or takes it out of every unit.
        if (visibility === 'private') throw forbidden('Only the person who added this contact can make it private.', 'owner_only');
        // A leader may tidy a shared contact; only the person who added it may take it into another Unit Instance (ADR-0008).
        assertSameInstance(ctx, existing.unit_id, unitId, 'Only the person who added this contact can move it into another Unit Instance.');
        // And a leader moves it only to a unit where they manage records too.
        if (unitId !== existing.unit_id && !can(scope, PERMISSIONS.MANAGE_RECORDS, unitId!)) {
          throw forbidden('You can move this contact only to a unit where you manage records.');
        }
      }
      // Even its owner moves it only where the correspondence that names it is.
      if (unitId && unitId !== existing.unit_id && ctx.db.prepare(`SELECT 1 FROM threads t JOIN units tu ON tu.id = t.unit_id
        WHERE t.contact_id = ? AND tu.org_id IS NOT (SELECT org_id FROM units WHERE id = ?) LIMIT 1`).get(id, unitId)) {
        throw forbidden('Correspondence in another Unit Instance names this contact, so it cannot move there.', 'cross_instance');
      }
      const changed = ctx.db.prepare(`UPDATE contacts SET name = ?, email = ?, organization = ?, role = ?, phone = ?, notes = ?, visibility = ?, unit_id = ?,
          version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND deleted_at IS NULL`)
        .run(...fields, visibility, unitId, at, id, existing.version).changes;
      if (changed !== 1) throw conflict('Someone changed this contact since you opened it. Open it again to see the change.', 'version_conflict');
      const movement = existing.visibility !== visibility ? `${existing.visibility}_to_${visibility}` : unitId !== existing.unit_id ? 'moved' : 'edited';
      return { action: 'edit_contact', contact: ctx.db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as ContactRow, detail: `${owner ? 'owner' : 'unit_manager'} ${movement}` };
    })();
  }
  ctx.db.prepare('INSERT INTO contacts (id, owner_id, unit_id, visibility, name, email, organization, role, phone, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(newContactId, user.id, unitId, visibility, ...fields, at, at);
  return { action: 'create_contact', contact: ctx.db.prepare('SELECT * FROM contacts WHERE id = ?').get(newContactId) as ContactRow, detail: visibility };
}

/** A contact shown on a thread: one with no unit, or one in the thread's own Unit Instance (or a thread with no unit). */
const SAME_INSTANCE_CONTACT = `(c.unit_id IS NULL OR t.unit_id IS NULL
  OR (SELECT org_id FROM units WHERE id = c.unit_id) = (SELECT org_id FROM units WHERE id = t.unit_id))`;

export interface ThreadFilters {
  state?: string | null; unitId?: string | null; contactId?: string | null; workItemId?: string | null;
  /** Leaves out the threads already linked to this piece of work, as the work's own picker offers the rest. */
  excludeItemId?: string | null;
  dueOnly?: boolean;
  /** Only the reader's own threads, among their units'. */
  mine?: boolean;
  q?: string | null;
}

/** How many threads a page of the list holds unless it asks for fewer, and the most one may ask for. */
const THREAD_PAGE = 50;
const THREAD_PAGE_MAX = 100;

/** What one page of the thread list asks for (GET /api/correspondence/threads). Every filter only narrows what the reader may read. */
export const threadListQuery = z.object({
  state: z.enum(THREAD_STATES).optional(),
  unit_id: z.string().max(64).optional(),
  contact_id: z.string().max(64).optional(),
  work_item_id: z.string().max(64).optional(),
  exclude_item: z.string().max(64).optional(),
  due: z.enum(['1']).optional(),
  mine: z.enum(['1']).optional(),
  q: z.string().max(200).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(THREAD_PAGE_MAX).default(THREAD_PAGE),
});

/** A follow-up falls due on its day, by the Unit Instance's clock, until the thread is answered or closed. */
const FOLLOW_UP_DUE = "t.follow_up_at IS NOT NULL AND t.follow_up_at <= ? AND t.state NOT IN ('resolved', 'ksd_received')";

/** The list's order: the earliest follow-up first and threads with none last, then the latest changed, the id breaking every tie. */
const THREAD_ORDER = 't.follow_up_at IS NULL, t.follow_up_at, t.updated_at DESC, t.id DESC';

/** Where a page ends, in the list's order. */
interface ThreadKey { follow_up_at: string | null; updated_at: string; id: string }
const encodeThreadCursor = (r: ThreadKey) => Buffer.from(JSON.stringify([r.follow_up_at, r.updated_at, r.id])).toString('base64url');
function decodeThreadCursor(cursor: string): ThreadKey {
  let key: unknown = null;
  try { key = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { /* answered below as any other torn cursor */ }
  if (!Array.isArray(key) || key.length !== 3 || !(key[0] === null || typeof key[0] === 'string')
    || typeof key[1] !== 'string' || !key[1] || typeof key[2] !== 'string' || !key[2]) {
    throw badRequest('That page of the list is out of date. Load the list again.', { fieldErrors: { cursor: 'Not a page of this list.' } });
  }
  return { follow_up_at: key[0], updated_at: key[1], id: key[2] };
}

/**
 * The rows after `after` in THREAD_ORDER. Its directions are mixed (a follow-up day rising with none last, the change
 * and the id falling), so it is spelt out rather than compared as one row value.
 */
function afterThread(after: ThreadKey): { sql: string; params: unknown[] } {
  const later = '(t.updated_at < ? OR (t.updated_at = ? AND t.id < ?))';
  return after.follow_up_at === null
    ? { sql: `(t.follow_up_at IS NULL AND ${later})`, params: [after.updated_at, after.updated_at, after.id] }
    : { sql: `(t.follow_up_at IS NULL OR t.follow_up_at > ? OR (t.follow_up_at = ? AND ${later}))`, params: [after.follow_up_at, after.follow_up_at, after.updated_at, after.updated_at, after.id] };
}

/**
 * Which threads a list holds, as SQL over `t`. What the reader may read comes first and is never left out: their own,
 * and those shared with a unit they belong to, decided before anything is counted, ordered or cut to a page. The filters
 * only narrow it. A list narrowed to a piece of work is about that work, so the work must be the reader's to open.
 */
function threadListWhere(ctx: AppContext, user: SessionUser, scope: Scope, filters: ThreadFilters) {
  const units = scope.unitIds;
  const where = ['t.deleted_at IS NULL'];
  const params: unknown[] = [];
  where.push(units.length
    ? `(t.owner_id = ? OR (t.visibility = 'unit' AND t.unit_id IN (${units.map(() => '?').join(',')})))`
    : '(t.owner_id = ?)');
  params.push(user.id, ...units);
  if (filters.mine) { where.push('t.owner_id = ?'); params.push(user.id); }
  if (filters.state) { where.push('t.state = ?'); params.push(filters.state); }
  if (filters.unitId) { where.push('t.unit_id = ?'); params.push(filters.unitId); }
  if (filters.contactId) { where.push('t.contact_id = ?'); params.push(filters.contactId); }
  if (filters.workItemId) {
    readableItem(ctx, user, scope, filters.workItemId);
    where.push('t.id IN (SELECT thread_id FROM thread_links WHERE work_item_id = ?)'); params.push(filters.workItemId);
  }
  if (filters.excludeItemId) {
    readableItem(ctx, user, scope, filters.excludeItemId);
    where.push('t.id NOT IN (SELECT thread_id FROM thread_links WHERE work_item_id = ?)'); params.push(filters.excludeItemId);
  }
  if (filters.q?.trim()) { where.push("lower(t.subject) LIKE ? ESCAPE '\\'"); params.push(`%${filters.q.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); }
  return { where, params };
}

/** Up to `limit` threads `where` holds, in THREAD_ORDER, each with what a list shows beside it. */
function threadRows(ctx: AppContext, user: SessionUser, scope: Scope, where: string[], params: unknown[], limit: number): ThreadSummary[] {
  // A thread names its contact only to someone who may read that contact (ADR-0035); otherwise it says it has one they cannot see.
  const contactClause = contactReadableSql(user, scope);
  const rows = ctx.db.prepare(
    `SELECT t.*, c.name AS contact_name, c.organization AS contact_organization,
            CASE WHEN t.contact_id IS NOT NULL AND c.id IS NULL THEN 1 ELSE 0 END AS contact_hidden,
            (SELECT COUNT(*) FROM thread_messages m WHERE m.thread_id = t.id) AS message_count,
            (SELECT COUNT(*) FROM thread_links l WHERE l.thread_id = t.id) AS linked_items
       FROM threads t LEFT JOIN contacts c ON c.id = t.contact_id AND ${SAME_INSTANCE_CONTACT} AND ${contactClause.sql}
      WHERE ${where.join(' AND ')}
      ORDER BY ${THREAD_ORDER} LIMIT ?`
  ).all(...contactClause.params, ...params, limit) as Array<Omit<ThreadSummary, 'contact_hidden'> & { contact_hidden: number }>;
  return rows.map((r) => ({ ...r, contact_hidden: Boolean(r.contact_hidden) }));
}

/** How many threads `where` holds, counted up to THREADS_COUNTED, and whether there are more than that. */
function countedThreads(ctx: AppContext, where: string[], params: unknown[]): { n: number; more: boolean } {
  const n = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM threads t WHERE ${where.join(' AND ')} LIMIT ?)`).get(...params, THREADS_COUNTED + 1) as { n: number }).n;
  return { n: Math.min(n, THREADS_COUNTED), more: n > THREADS_COUNTED };
}

/**
 * One page of the threads the reader may read, in THREAD_ORDER. `next` carries on from the last row and is null on the
 * last page. The first page also says how many threads the list holds with its filters, and how many of those have a
 * follow-up due today by the reader's clock (zoneOf; what the follow-up filter would show), each counted up to
 * THREADS_COUNTED. Every page says what day that is, so a thread's overdue mark goes by the same clock.
 */
export function listThreads(ctx: AppContext, user: SessionUser, scope: Scope, filters: ThreadFilters = {}, page: { cursor?: string | null; limit?: number } = {}): ThreadPage {
  const after = page.cursor ? decodeThreadCursor(page.cursor) : null;
  const limit = page.limit ?? THREAD_PAGE;
  const today = zonedDay(zoneOf(ctx, user));
  const base = threadListWhere(ctx, user, scope, filters);
  const listed = { where: [...base.where], params: [...base.params] };
  if (filters.dueOnly) { listed.where.push(FOLLOW_UP_DUE); listed.params.push(today); }
  const where = [...listed.where];
  const params = [...listed.params];
  if (after) { const cut = afterThread(after); where.push(cut.sql); params.push(...cut.params); }
  const rows = threadRows(ctx, user, scope, where, params, limit + 1);
  const more = rows.length > limit;
  const threads = more ? rows.slice(0, limit) : rows;
  let counts: Pick<ThreadPage, 'total' | 'total_more' | 'due' | 'due_more'> = {};
  if (!after) {
    const total = countedThreads(ctx, listed.where, listed.params);
    const due = filters.dueOnly ? total : countedThreads(ctx, [...base.where, FOLLOW_UP_DUE], [...base.params, today]);
    counts = { total: total.n, total_more: total.more, due: due.n, due_more: due.more };
  }
  return { threads, next: more ? encodeThreadCursor(threads.at(-1)!) : null, ...counts, today };
}

export function createThread(ctx: AppContext, user: SessionUser, scope: Scope, input: Record<string, unknown>, id: string = newId()) {
  const subject = String(input.subject || '').trim().slice(0, THREAD_SUBJECT_MAX);
  if (!subject) throw badRequest('Give the thread a subject.');
  const visibility = input.visibility === 'private' ? 'private' : 'unit';
  const unitId = (input.unit_id as string | null) || null;
  assertPlacement(ctx, scope, unitId, visibility);
  const contactId = (input.contact_id as string | null) || null;
  if (contactId) {
    const contact = ctx.db.prepare('SELECT * FROM contacts WHERE id = ? AND deleted_at IS NULL').get(contactId) as (ContactAccessRow & Record<string, unknown>) | undefined;
    if (!contact) throw notFound('No such contact.');
    if (!contactReadable(scope, user, contact)) throw forbidden('That contact is not one you can use.');
    assertSameInstance(ctx, contact.unit_id as string | null, unitId, 'That contact belongs to another Unit Instance.');
  }
  const at = now();
  ctx.db.prepare('INSERT INTO threads (id, owner_id, unit_id, visibility, contact_id, subject, state, follow_up_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, user.id, unitId, visibility, contactId, subject, 'draft', (input.follow_up_at as string | null) || null, at, at);
  record(ctx, 'correspondence.thread_created', { has_contact: Boolean(contactId), has_follow_up: Boolean(input.follow_up_at) }, { id: user.id });
  return getThread(ctx, id)!;
}

export function getThread(ctx: AppContext, id: string): ThreadRow | null {
  return (ctx.db.prepare('SELECT * FROM threads WHERE id = ? AND deleted_at IS NULL').get(id) as ThreadRow | undefined) || null;
}

export function readableThread(ctx: AppContext, user: SessionUser, scope: Scope, id: string): ThreadRow {
  const row = getThread(ctx, id);
  if (!row) throw notFound('No such thread.');
  if (!readable(scope, user, row)) throw forbidden('That correspondence is not yours to read.');
  return row;
}

export function threadDetail(ctx: AppContext, user: SessionUser, scope: Scope, id: string): ThreadDetail {
  const thread = readableThread(ctx, user, scope, id);
  const messages = (ctx.db.prepare('SELECT * FROM thread_messages WHERE thread_id = ? ORDER BY COALESCE(sent_at, created_at) ASC').all(id) as ThreadMessageRow[])
    .map((m): ThreadMessage => ({ ...m, to_emails: JSON.parse(String(m.to_emails || '[]')), cc_emails: JSON.parse(String(m.cc_emails || '[]')), attachments: JSON.parse(String(m.attachments || '[]')) }));
  // A link names the work it points at, so it is shown only to someone who could open that work.
  const links = (ctx.db.prepare(
    `SELECT l.id AS link_id, l.created_at AS linked_at, w.*
       FROM thread_links l JOIN work_items w ON w.id = l.work_item_id
      WHERE l.thread_id = ? AND w.deleted_at IS NULL ORDER BY w.natural_key`
  ).all(id) as Array<WorkItemRow & { link_id: string; linked_at: string }>)
    .filter((w) => readableWork(scope, user, w))
    .map((w) => ({ id: w.link_id, work_item_id: w.id, created_at: w.linked_at, reference: w.reference, natural_key: w.natural_key, title: w.title, state: w.state }));
  // The thread's own content is the reader's to see; its contact only under the contact's own rule (ADR-0035).
  const contactClause = contactReadableSql(user, scope);
  const contact = thread.contact_id
    ? ctx.db.prepare(`SELECT c.* FROM contacts c JOIN threads t ON t.id = ? WHERE c.id = ? AND ${SAME_INSTANCE_CONTACT} AND ${contactClause.sql}`)
      .get(thread.id, thread.contact_id, ...contactClause.params) as ContactRow | undefined ?? null
    : null;
  return { thread, messages, links, contact, contact_hidden: Boolean(thread.contact_id) && !contact, can_edit: writable(scope, user, thread) };
}

export interface StateChange { state: ThreadState; at?: string | null; follow_up_at?: string | null; version?: number | null }

export function setThreadState(ctx: AppContext, user: SessionUser, scope: Scope, id: string, change: StateChange) {
  if (!THREAD_STATES.includes(change.state)) throw badRequest('That is not a state a thread can be in.');
  return ctx.db.transaction(() => {
    const thread = getThread(ctx, id);
    if (!thread) throw notFound('No such thread.');
    if (!readable(scope, user, thread)) throw forbidden('That correspondence is not yours.');
    if (!writable(scope, user, thread)) throw forbidden('Only the person who owns this thread, or a leader who can edit shared records, can move it.');
    if (change.version != null && thread.version !== change.version) throw conflict('This thread changed while you were looking at it. Reload and try again.');
    if (thread.state !== change.state && !THREAD_MOVES[thread.state].includes(change.state)) {
      throw badRequest(
        change.state === 'ksd_received' && thread.state === 'draft'
          ? 'A supporting document cannot arrive before anything was sent.'
          : `A thread cannot go from "${thread.state.replace(/_/g, ' ')}" to "${change.state.replace(/_/g, ' ')}".`,
      );
    }

    const at = change.at && /^\d{4}-\d{2}-\d{2}/.test(change.at) ? change.at : now();
    const stamps: Record<string, string | null> = {};
    if (change.state === 'response_received') stamps.response_at = at;
    if (change.state === 'ksd_received') stamps.ksd_at = at;
    if (change.state === 'resolved') stamps.resolved_at = at;
    // Reopening clears only the fact that stopped being true.
    if (change.state === 'awaiting_reply') stamps.resolved_at = null;

    const sets = ['state = ?', 'version = version + 1', 'updated_at = ?'];
    const params: unknown[] = [change.state, now()];
    for (const [key, value] of Object.entries(stamps)) { sets.push(`${key} = ?`); params.push(value); }
    if (change.follow_up_at !== undefined) { sets.push('follow_up_at = ?'); params.push(change.follow_up_at || null); }
    ctx.db.prepare(`UPDATE threads SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
    const sentAt = thread.last_message_at;
    record(ctx, 'correspondence.state_changed', {
      to: change.state,
      // Calendar days on the instance's clock, as the usage figures count every day: a reply the same evening is the same
      // day, though the UTC date has turned, and one the next morning is the next day, though it has not.
      days_since_sent: sentAt ? Math.max(0, (Date.parse(zonedDateOf(ctx.config.timezone, at)) - Date.parse(zonedDateOf(ctx.config.timezone, sentAt))) / 86_400_000) : 0,
    }, { id: user.id });
    return getThread(ctx, id)!;
  })();
}

/** A message filed late, older than the thread's newest, does not move the thread back in time. */
const LATEST_MESSAGE = 'last_message_at = MAX(COALESCE(last_message_at, ?), ?)';

export interface MessageInput {
  direction: 'outbound' | 'inbound';
  subject?: string | null;
  body_text?: string | null;
  from_name?: string | null;
  from_email?: string | null;
  to_emails?: string[];
  cc_emails?: string[];
  sent_at?: string | null;
}

/**
 * A message that went out sends a thread still in draft, on the trail as moving it by hand is, so a thread never says
 * "Written, not sent." over a message it lists as sent. One received leaves a draft as it is.
 */
function sendDraft(ctx: AppContext, user: SessionUser, scope: Scope, thread: ThreadRow, direction: 'inbound' | 'outbound', ip?: string | null) {
  if (direction !== 'outbound' || thread.state !== 'draft') return;
  setThreadState(ctx, user, scope, thread.id, { state: 'sent' });
  audit(ctx, { actor_id: user.id, action: 'thread_state', entity: 'threads', entity_id: thread.id, unit_id: thread.unit_id, detail: 'sent', ip });
}

/** Files a message written by hand on a thread. */
export function addMessage(ctx: AppContext, user: SessionUser, scope: Scope, threadId: string, input: MessageInput, ip?: string | null, name?: string | null) {
  return ctx.db.transaction(() => {
    const thread = readableThread(ctx, user, scope, threadId);
    const id = idFor(user.id, `message on ${threadId}`, name);
    if (madeBefore(ctx, 'thread_messages', id)) return ctx.db.prepare('SELECT * FROM thread_messages WHERE id = ?').get(id) as ThreadMessageRow;
    if (!writable(scope, user, thread)) throw forbidden('That correspondence is not yours to add to.');
    const direction = input.direction === 'inbound' ? 'inbound' : 'outbound';
    sendDraft(ctx, user, scope, thread, direction, ip);
    const at = now();
    const sentAt = input.sent_at && /^\d{4}-\d{2}-\d{2}/.test(input.sent_at) ? input.sent_at : at;
    ctx.db.prepare(
      `INSERT INTO thread_messages (id, thread_id, direction, source, from_name, from_email, to_emails, cc_emails, sent_at, subject, body_text, created_by, created_at)
       VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, threadId, direction,
      String(input.from_name || '').slice(0, 200) || null,
      String(input.from_email || '').toLowerCase().slice(0, 255) || null,
      JSON.stringify((input.to_emails || []).slice(0, 100).map((e) => String(e).toLowerCase().slice(0, 255))),
      JSON.stringify((input.cc_emails || []).slice(0, 100).map((e) => String(e).toLowerCase().slice(0, 255))),
      sentAt, String(input.subject || thread.subject).slice(0, THREAD_SUBJECT_MAX), String(input.body_text || '').slice(0, MESSAGE_TEXT_MAX) || null,
      user.id, at,
    );
    ctx.db.prepare(`UPDATE threads SET ${LATEST_MESSAGE}, version = version + 1, updated_at = ? WHERE id = ?`).run(sentAt, sentAt, at, threadId);
    return ctx.db.prepare('SELECT * FROM thread_messages WHERE id = ?').get(id) as ThreadMessageRow;
  })();
}

/** Cut stored HTML at a tag boundary, never inside a tag or attribute. */
const clip = (html: string, max: number) => (html.length <= max ? html : html.slice(0, Math.max(0, html.lastIndexOf('<', max))));

export function storeParsedMessage(
  ctx: AppContext,
  threadId: string,
  parsed: ParsedEmail,
  meta: { direction: 'inbound' | 'outbound'; source: 'eml' | 'graph'; connectorId?: string | null; providerMessageId?: string | null; createdBy?: string | null },
) {
  const safe = sanitizeEmailHtml(parsed.html || '');
  const text = parsed.text || htmlToText(safe.html);
  const id = newId();
  const at = now();
  ctx.db.prepare(
    `INSERT INTO thread_messages (id, thread_id, direction, provider_message_id, connector_id, source, from_name, from_email, to_emails, cc_emails,
                                  sent_at, subject, body_text, body_html, blocked_remote_images, blocked_active_content, attachments, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, threadId, meta.direction, meta.providerMessageId || parsed.messageId, meta.connectorId || null, meta.source,
    parsed.from?.name || null, parsed.from?.email || null,
    JSON.stringify(parsed.to.map((a) => a.email)), JSON.stringify(parsed.cc.map((a) => a.email)),
    parsed.date || at, parsed.subject, text.slice(0, 100_000), clip(safe.html, 200_000),
    safe.blockedRemoteImages ? 1 : 0, safe.blockedActiveContent ? 1 : 0,
    JSON.stringify(parsed.attachments), meta.createdBy || null, at,
  );
  ctx.db.prepare(`UPDATE threads SET ${LATEST_MESSAGE}, version = version + 1, updated_at = ? WHERE id = ?`).run(parsed.date || at, parsed.date || at, at, threadId);
  record(ctx, 'correspondence.message_imported', {
    source: meta.source,
    duplicate: false,
    blocked_remote_images: safe.blockedRemoteImages,
    blocked_active_content: safe.blockedActiveContent,
    attachments: parsed.attachments.length,
  }, { id: meta.createdBy || null });
  return ctx.db.prepare('SELECT * FROM thread_messages WHERE id = ?').get(id) as ThreadMessageRow;
}

/**
 * Whether the caller may put a saved message where the request says, decided from the request alone before its file is
 * read: a conversation they name must be one they may add to, and otherwise the unit and visibility they give must be
 * somewhere they may place a new one. importEml decides again once it has the message, which may join a conversation
 * it answers instead (asked to be private, only a private one of the caller's own); a request that says nothing the
 * caller may do is refused either way.
 */
export function assertEmlTarget(ctx: AppContext, user: SessionUser, scope: Scope, opts: { threadId?: string | null; unitId?: string | null; visibility?: 'private' | 'unit' }): void {
  if (opts.threadId) {
    if (!writable(scope, user, readableThread(ctx, user, scope, opts.threadId))) throw forbidden('That correspondence is not yours to add to.');
    return;
  }
  assertPlacement(ctx, scope, opts.unitId || null, opts.visibility === 'private' ? 'private' : 'unit');
}

export function importEml(
  ctx: AppContext,
  user: SessionUser,
  scope: Scope,
  buffer: Buffer,
  opts: { threadId?: string | null; unitId?: string | null; visibility?: 'private' | 'unit'; contactId?: string | null; direction?: 'inbound' | 'outbound'; ip?: string | null },
): ImportResult {
  if (looksLikeOutlookMsg(buffer)) {
    throw badRequest('That is an Outlook .msg file. In Outlook, use Save As and choose the .eml format, then upload that. Vantage does not open .msg files.');
  }
  let parsed: ParsedEmail;
  try { parsed = parseEml(buffer); }
  catch (e) { throw e instanceof EmlError ? badRequest(e.message) : e; }

  const direction = opts.direction === 'outbound' ? 'outbound' : 'inbound';

  return ctx.db.transaction(() => {
    let thread = opts.threadId ? readableThread(ctx, user, scope, opts.threadId) : null;
    let created = false;

    if (thread) {
      if (!writable(scope, user, thread)) throw forbidden('That correspondence is not yours to add to.');
    } else {
      // Saved messages keep their Message-ID as the provider id (connectors store ids of their own), so a
      // Message-ID names the conversation it was saved into, among threads this person can see.
      const holding = (messageId: string) => (ctx.db.prepare(
        `SELECT t.* FROM thread_messages m JOIN threads t ON t.id = m.thread_id
          WHERE m.connector_id IS NULL AND m.provider_message_id = ? AND t.deleted_at IS NULL ORDER BY m.created_at`
      ).all(messageId) as ThreadRow[]).filter((t) => readable(scope, user, t));
      const already = parsed.messageId ? holding(parsed.messageId)[0] : undefined;
      if (already) {
        const existing = ctx.db.prepare('SELECT * FROM thread_messages WHERE thread_id = ? AND connector_id IS NULL AND provider_message_id = ?').get(already.id, parsed.messageId) as ThreadMessageRow;
        record(ctx, 'correspondence.message_imported', { source: 'eml', duplicate: true, attachments: 0 }, { id: user.id });
        return { thread: already, message: existing, created: false, replayed: true };
      }
      // A reply joins the conversation it answers (nearest reference first), when that is one this person can add to.
      // Asked to be private, it joins only a private one of their own: anywhere else, others could read it.
      const joins = (t: ThreadRow) => writable(scope, user, t) && (opts.visibility !== 'private' || (t.visibility === 'private' && t.owner_id === user.id));
      for (const ref of [parsed.inReplyTo, ...[...parsed.references].reverse()]) {
        thread = (ref && holding(ref).find(joins)) || null;
        if (thread) break;
      }
    }
    if (!thread) {
      const visibility = opts.visibility === 'private' ? 'private' : 'unit';
      assertPlacement(ctx, scope, opts.unitId || null, visibility);
      thread = createThread(ctx, user, scope, {
        subject: parsed.subject, unit_id: opts.unitId || null, visibility, contact_id: opts.contactId || null,
      });
      created = true;
    }

    if (parsed.messageId) {
      const existing = ctx.db.prepare('SELECT * FROM thread_messages WHERE thread_id = ? AND provider_message_id = ?').get(thread.id, parsed.messageId) as ThreadMessageRow | undefined;
      // The same saved message imported twice is the same message.
      if (existing) {
        record(ctx, 'correspondence.message_imported', { source: 'eml', duplicate: true, attachments: 0 }, { id: user.id });
        return { thread: getThread(ctx, thread.id)!, message: existing, created, replayed: true };
      }
    }

    sendDraft(ctx, user, scope, thread, direction, opts.ip);
    const message = storeParsedMessage(ctx, thread.id, parsed, { direction, source: 'eml', createdBy: user.id });
    if (direction === 'inbound' && ['sent', 'awaiting_reply'].includes(thread.state)) {
      ctx.db.prepare("UPDATE threads SET state = 'response_received', response_at = COALESCE(response_at, ?), version = version + 1, updated_at = ? WHERE id = ?")
        .run(parsed.date || now(), now(), thread.id);
    }
    return { thread: getThread(ctx, thread.id)!, message, created, replayed: false };
  })();
}

export function linkThread(ctx: AppContext, user: SessionUser, scope: Scope, threadId: string, workItemId: string) {
  const thread = readableThread(ctx, user, scope, threadId);
  if (!writable(scope, user, thread)) throw forbidden('That correspondence is not yours to link.');
  const item = readableItem(ctx, user, scope, workItemId);
  assertSameInstance(ctx, thread.unit_id, item.unit_id, 'That work belongs to another Unit Instance than this correspondence.');
  const existing = ctx.db.prepare('SELECT id FROM thread_links WHERE thread_id = ? AND work_item_id = ?').get(threadId, workItemId);
  if (existing) return { linked: false, work_item_id: item.id };
  ctx.db.prepare('INSERT INTO thread_links (id, thread_id, work_item_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), threadId, workItemId, user.id, now());
  return { linked: true, work_item_id: item.id };
}

/** Takes the thread off one piece of work. Says whether there was a link to take, so the route audits only what happened. */
export function unlinkThread(ctx: AppContext, user: SessionUser, scope: Scope, threadId: string, workItemId: string): { unlinked: boolean } {
  const thread = readableThread(ctx, user, scope, threadId);
  if (!writable(scope, user, thread)) throw forbidden('That correspondence is not yours to unlink.');
  return { unlinked: ctx.db.prepare('DELETE FROM thread_links WHERE thread_id = ? AND work_item_id = ?').run(threadId, workItemId).changes > 0 };
}

export function linkThreadMany(ctx: AppContext, user: SessionUser, scope: Scope, threadId: string, workItemIds: string[]) {
  const unique = [...new Set(workItemIds.map(String))].slice(0, 500);
  return ctx.db.transaction(() => {
    let linked = 0;
    for (const itemId of unique) if (linkThread(ctx, user, scope, threadId, itemId).linked) linked += 1;
    record(ctx, 'correspondence.linked', { items: linked }, { id: user.id });
    return { linked, requested: unique.length };
  })();
}

/**
 * The threads about one piece of work the reader may open, as one list in THREAD_ORDER. It holds at most
 * ITEM_THREADS_SHOWN; past that `counted` is told how many there are, so the answer says it was cut.
 */
export function threadsForItem(ctx: AppContext, user: SessionUser, scope: Scope, workItemId: string, counted?: (shown: number, total: number) => void): ThreadSummary[] {
  const { where, params } = threadListWhere(ctx, user, scope, { workItemId });
  const rows = threadRows(ctx, user, scope, where, params, ITEM_THREADS_SHOWN + 1);
  if (rows.length <= ITEM_THREADS_SHOWN) return rows;
  const total = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM threads t WHERE ${where.join(' AND ')}`).get(...params) as { n: number }).n;
  counted?.(ITEM_THREADS_SHOWN, total);
  return rows.slice(0, ITEM_THREADS_SHOWN);
}
