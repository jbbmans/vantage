import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { AUDIT_CATEGORIES, auditActionsIn, auditCategoryOf, type AuditRow } from '../../shared/auditCatalog.ts';
import { maskEdipi } from '../../shared/counseling.ts';
import { checkRange, rangeDay } from '../lib/dateRange.ts';
import { ACTIVITY_FEED_SIZE, type ActivityItem } from '../../shared/trends.ts';
import { rowsToCsv } from '../../shared/csv.ts';
import { badRequest } from '../lib/errors.ts';
import { nextTurn, type Spool } from '../lib/spool.ts';
import { chosenUsername, holdsName, namesOf } from '../lib/people.ts';

/**
 * Reading one audit trail a page at a time: the platform's own (ADR-0011) or a Unit Instance's (ADR-0012). Each is
 * filtered and paged on the server, so nothing older than a page is out of reach, and exported whole or not at all.
 */

/** A calendar day, YYYY-MM-DD, that exists: 2026-02-30 does not. */
export const auditDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date: YYYY-MM-DD.')
  .refine((d) => { const t = Date.parse(`${d}T00:00:00.000Z`); return Number.isFinite(t) && new Date(t).toISOString().startsWith(d); }, 'That date does not exist.');

export const auditQuery = z.object({
  q: z.string().trim().max(80).optional(),
  action: z.string().trim().max(60).optional(),
  /** User activity, unit administration or enterprise administration (ADR-0013). */
  category: z.enum(AUDIT_CATEGORIES).optional(),
  /** UTC days, both or neither, checked by the one range rule (ADR-0038) when the trail is read. */
  from: rangeDay,
  to: rangeDay,
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  /**
   * One person, by user id: the entries they wrote and those about them that somebody else (or nobody) wrote, inside the
   * trail. Never a name or a username. An id the trail holds nothing for reads as an empty page, whoever it belongs to.
   */
  person: z.string().trim().min(1).max(64).optional(),
});
export type AuditQuery = z.infer<typeof auditQuery>;

/** The most entries one exported file holds. More is refused with a request to narrow the dates, never cut short. */
export const AUDIT_EXPORT_MAX = 50_000;
export const AUDIT_CSV_COLUMNS = ['seq', 'at', 'action', 'category', 'actor_username', 'actor_id', 'subject_username', 'subject_id', 'entity', 'entity_id', 'detail', 'ip', 'prev_hash', 'entry_hash'];

export interface AuditTrail {
  /** The SQL naming which entries belong to this trail, over `al`, and its parameters. */
  where: string;
  params: unknown[];
  /** More columns to read with each entry, over `al`, `u` (the actor) and `s` (the subject). */
  columns?: string;
  /** Also match the search against the actor's and subject's names, not only their usernames. */
  names?: boolean;
  /**
   * Leave out every EDIPI, from what is returned and from what the search matches: a Unit Instance's trail is read by
   * roles that never see one. That is the usernames Vantage made from a card (`edipi-` and the number), a roster entry's
   * EDIPI, and the number a card link's words carry (withoutEdipis).
   */
  hideCacUsernames?: boolean;
  /**
   * Carry no address and never match one in a search, not even exactly: a unit's own log is read by roles that are not
   * told where anyone signed in from (ADR-0081).
   */
  hideAddresses?: boolean;
  /**
   * Carry no address on a notice of what another Unit Instance did to an account it shares (NOTICE_OF_ANOTHERS_ACT), and
   * never match such an entry by one: the address is where that instance's manager acted from, and says who as surely
   * as a name. An entry written before the notice stopped carrying it still holds one; the log is never rewritten, so it
   * is left out as the entry is read. The instance that acted keeps the address in its own entry of the act.
   */
  hideOthersAddresses?: boolean;
  /**
   * The index the trail is read through, where the planner could otherwise take one that walks more of the log: one
   * person's entries by `idx_audit_actor` or `idx_audit_subject`, newest first. SQLite refuses the read if it is missing.
   */
  index?: AuditIndex;
}

/** The audit log's indexes a trail may name. A fixed list, so nothing but these names reaches the SQL. */
export type AuditIndex = 'idx_audit_actor' | 'idx_audit_subject' | 'idx_audit_unit' | 'idx_audit_org';
const indexed = (trail: AuditTrail) => (trail.index ? ` INDEXED BY ${trail.index}` : '');

/** The entry that tells one Unit Instance what another did to an account they share (server/services/identity.ts). */
const NOTICE_OF_ANOTHERS_ACT = 'shared_account_notice';

/** Ten digits standing alone: how an EDIPI appears in an entry's words. */
const EDIPI_IN_WORDS = /(?<!\d)\d{10}(?!\d)/g;
/**
 * Ten digits in a row in an entry's words, as SQLite's GLOB says it. On a trail that hides EDIPIs, the search does not
 * look in the words of an entry that carries one, whatever its action, so no guess at an EDIPI (or part of one) is
 * confirmed by which entries come back. Such an entry is still found by its action, people, entity and address.
 */
const TEN_DIGITS_GLOB = `'*${'[0-9]'.repeat(10)}*'`;

/**
 * An entry as a reader who never sees an EDIPI reads it: a roster entry, which the MCTFS feed keys by EDIPI, and any
 * EDIPI its words carry, masked to the last four digits as the screen masks one (shared/counseling.ts). The entry in the
 * log is untouched; only what is shown or handed over is masked.
 */
export function withoutEdipis<T extends Record<string, unknown> | { entity?: unknown; entity_id?: unknown; detail?: unknown }>(row: T): T {
  const out: Record<string, unknown> = row;
  if (out.entity === 'personnel_roster' && typeof out.entity_id === 'string') out.entity_id = maskEdipi(out.entity_id);
  if (typeof out.detail === 'string') out.detail = out.detail.replace(EDIPI_IN_WORDS, (d) => maskEdipi(d));
  return row;
}

/**
 * The subject's name, as SQL over `al` and `s`, in a trail a Unit Instance reads. Someone invited from outside it is known
 * to it by the username they were invited by and nothing else until they join (docs/security.md), so an invitation's entry
 * leaves their name out, and no search finds it by that name, until then.
 */
const SUBJECT_UNNAMED = "al.action = 'invite_created' AND NOT EXISTS (SELECT 1 FROM unit_members um JOIN units mu ON mu.id = um.unit_id WHERE um.user_id = al.subject_id AND mu.org_id = al.org_id)";
export const SUBJECT_NAME = `CASE WHEN ${SUBJECT_UNNAMED} THEN NULL ELSE s.first_name || ' ' || s.last_name END`;

/** What a list page shows of each entry: everything but the seals, which only an exported file carries. */
const LIST_COLUMNS = 'al.seq, al.id, al.at, al.action, al.category, al.actor_id, al.subject_id, al.entity, al.entity_id, al.unit_id, al.org_id, al.detail, al.ip';
const SEAL_COLUMNS = 'al.prev_hash, al.entry_hash';
const JOINS = 'LEFT JOIN users u ON u.id = al.actor_id LEFT JOIN users s ON s.id = al.subject_id';

/**
 * How a trail is read for a filter. Most filters narrow the trail's own SQL. One person is read as two branches merged in
 * order, as the personal export reads one (personalAuditTrail): the entries they wrote, by idx_audit_actor, and those about
 * them that somebody else or nobody wrote, by idx_audit_subject, each newest first and each still inside the trail. One OR
 * over both columns would read the trail's whole index, or sort every entry of a busy person. The person never becomes
 * part of the trail itself, so its count and its action list stay the trail's.
 */
function readAs(trail: AuditTrail, q: { person?: string }): AuditTrail[] {
  if (!q.person) return [trail];
  return [
    { ...trail, where: `(${trail.where}) AND al.actor_id = ?`, params: [...trail.params, q.person], index: 'idx_audit_actor' },
    { ...trail, where: `(${trail.where}) AND al.subject_id = ? AND al.actor_id IS NOT ?`, params: [...trail.params, q.person, q.person], index: 'idx_audit_subject' },
  ];
}

/** The SQL that picks a trail's entries for a filter, over `al`, `u` (the actor) and `s` (the subject). */
function filterSql(trail: AuditTrail, q: Omit<AuditQuery, 'limit'>) {
  const where = [`(${trail.where})`];
  const params: unknown[] = [...trail.params];
  if (q.action) { where.push('al.action = ?'); params.push(q.action); }
  if (q.category) {
    // An entry from before categories sealed none (ADR-0013): it is in the category the catalogue gives its action.
    const actions = auditActionsIn(q.category);
    where.push(`(al.category = ? OR (al.category IS NULL AND al.action IN (${actions.map(() => '?').join(', ')})))`);
    params.push(q.category, ...actions);
  }
  const range = checkRange(q);
  if (range) {
    where.push('al.at >= ?', 'al.at < ?');
    params.push(`${range.from}T00:00:00.000Z`, new Date(Date.parse(`${range.to}T00:00:00.000Z`) + 86_400_000).toISOString());
  }
  if (q.before) { where.push('al.seq < ?'); params.push(q.before); }
  const username = (p: 'u' | 's') => (trail.hideCacUsernames ? chosenUsername(p) : `${p}.username`);
  if (q.q) {
    const like = `%${q.q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    // Whose name it is, is asked of the accounts once rather than of every entry: a trail holds many more.
    const named = holdsName(namesOf('p'), q.q);
    const theirs = `(SELECT p.id FROM users p WHERE ${named.sql})`;
    const people = trail.names ? ` OR al.actor_id IN ${theirs} OR (al.subject_id IN ${theirs} AND NOT (${SUBJECT_UNNAMED}))` : '';
    // A trail that hides EDIPIs never matches one either: not a roster entry's, nor one an entry's words carry.
    const words = trail.hideCacUsernames ? `(lower(coalesce(al.detail, '')) LIKE ? ESCAPE '\\' AND coalesce(al.detail, '') NOT GLOB ${TEN_DIGITS_GLOB})` : `lower(coalesce(al.detail, '')) LIKE ? ESCAPE '\\'`;
    const entity = trail.hideCacUsernames ? "(al.entity_id = ? AND al.entity IS NOT 'personnel_roster')" : 'al.entity_id = ?';
    const address = trail.hideAddresses ? '' : trail.hideOthersAddresses ? ` OR (al.ip = ? AND al.action <> '${NOTICE_OF_ANOTHERS_ACT}')` : ' OR al.ip = ?';
    where.push(`(lower(al.action) LIKE ? ESCAPE '\\' OR ${words} OR lower(coalesce(${username('u')}, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(${username('s')}, '')) LIKE ? ESCAPE '\\'${people} OR ${entity}${address})`);
    params.push(like, like, like, like, ...(trail.names ? [...named.params, ...named.params] : []), q.q, ...(trail.hideAddresses ? [] : [q.q]));
  }
  return { where: where.join(' AND '), params, username };
}

/**
 * A trail's entries for a filter: newest first, from before `before` when paging back. Dates are UTC days. Each carries
 * its category: the one it sealed, or for an entry from before categories, the one the catalogue gives its action. A
 * list page leaves out each entry's seals; an export asks for them (`seals`).
 */
export function auditRows(ctx: AppContext, trail: AuditTrail, q: Omit<AuditQuery, 'limit'>, limit: number, { seals = false } = {}) {
  const parts = readAs(trail, q).map((t) => {
    const { where, params, username } = filterSql(t, q);
    return { params, sql: `SELECT ${LIST_COLUMNS}${seals ? `, ${SEAL_COLUMNS}` : ''}, ${username('u')} AS actor_username, ${username('s')} AS subject_username${t.columns ? `, ${t.columns}` : ''} FROM audit_log al${indexed(t)}
      ${JOINS}
     WHERE ${where}` };
  });
  // One trail is ordered by its own column; a person's two branches are merged by the position each one returns.
  const rows = ctx.db.prepare(`${parts.map((p) => p.sql).join('\n     UNION ALL ')} ORDER BY ${parts.length > 1 ? 'seq' : 'al.seq'} DESC LIMIT ?`)
    .all(...parts.flatMap((p) => p.params), limit) as AuditRow[];
  for (const row of rows) {
    row.category ??= auditCategoryOf(row.action);
    if (trail.hideCacUsernames) withoutEdipis(row);
    if (trail.hideAddresses || (trail.hideOthersAddresses && row.action === NOTICE_OF_ANOTHERS_ACT)) row.ip = null;
  }
  return rows;
}

/**
 * The newest entries of a trail as a console's activity feed (ADR-0054): when, what, and who by name, with every EDIPI
 * left out whoever reads it. A username Vantage made from a card is never shown, an EDIPI in the words or a name is
 * masked to its last four digits, and the address, the account ids and the seals are not carried at all.
 */
export function activityFeed(ctx: AppContext, trail: AuditTrail, limit = ACTIVITY_FEED_SIZE): ActivityItem[] {
  // Entries that repeat one after another are one line with a count: a prune that ends forty idle sessions writes forty
  // entries, which would otherwise be the whole feed and push off the job run that caused them. Enough of the trail is
  // read to fill the feed with lines that differ.
  const read = limit * ACTIVITY_READ_AHEAD;
  const rows = auditRows(ctx, { where: trail.where, params: trail.params, hideCacUsernames: true, columns: "u.first_name || ' ' || u.last_name AS actor_name" }, {}, read);
  const masked = (text: unknown) => (typeof text === 'string' && text.trim() ? text.replace(EDIPI_IN_WORDS, (d) => maskEdipi(d)) : null);
  const items: ActivityItem[] = [];
  for (const [i, r] of rows.entries()) {
    const actor = masked(r.actor_name) ?? masked(r.actor_username);
    const detail = masked(r.detail)?.slice(0, 200) ?? null;
    const last = items.at(-1);
    if (last && last.action === r.action && last.actor === actor && last.detail === detail) {
      last.times += 1;
      // The read ended inside this run: there may be more of it further back.
      if (i === rows.length - 1 && rows.length === read) last.times_more = true;
      continue;
    }
    if (items.length === limit) break;
    items.push({ seq: r.seq, at: String(r.at), action: r.action, category: r.category, actor, entity: typeof r.entity === 'string' ? r.entity : null, detail, times: 1, times_more: false });
  }
  return items;
}

/** How many entries the feed reads for each line it shows, so runs of one repeated entry still leave a full feed. */
const ACTIVITY_READ_AHEAD = 25;

/**
 * How many entries a filter matches, counting no further than `cap`: enough for an export to refuse a file too large
 * before it reads a single entry of it.
 */
export function auditCount(ctx: AppContext, trail: AuditTrail, q: Omit<AuditQuery, 'limit' | 'before'>, cap: number): number {
  const parts = readAs(trail, q).map((t) => {
    const { where, params } = filterSql(t, q);
    // Only a text search reads the actor's and the subject's names; without one the count walks the entries alone.
    return { params, sql: `SELECT 1 FROM audit_log al${indexed(t)} ${q.q ? JOINS : ''} WHERE ${where}` };
  });
  return (ctx.db.prepare(`SELECT COUNT(*) AS n FROM (${parts.map((p) => p.sql).join(' UNION ALL ')} LIMIT ?)`).get(...parts.flatMap((p) => p.params), cap) as { n: number }).n;
}

/** How many entries an exported file reads at a time, with a turn of the event loop between reads. */
export const AUDIT_EXPORT_PAGE = 1_000;

/**
 * Refuses a file of more than AUDIT_EXPORT_MAX entries, counted before any is read: a file is complete or not made,
 * never cut short. `q.before`, when given, is where the file ends.
 */
export function assertAuditExportFits(ctx: AppContext, trail: AuditTrail, q: Omit<AuditQuery, 'limit'>) {
  if (auditCount(ctx, trail, q, AUDIT_EXPORT_MAX + 1) > AUDIT_EXPORT_MAX) throw badRequest(`More than ${AUDIT_EXPORT_MAX.toLocaleString('en-US')} entries match. Narrow the dates and export each range.`, { code: 'export_too_large' });
}

/**
 * A trail's entries for a filter as an exported file (ADR-0057), drawn into its spool a page at a time: every entry the
 * trail held when the file's turn came, newest first, each with its seals. An entry written while it is drawn, its own
 * audit entry among them, is in the next file. A CSV has the columns given; JSON is `head` with the entries as its
 * `rows`. Returns how many entries the file holds.
 */
export async function drawAuditFile(ctx: AppContext, trail: AuditTrail, q: Omit<AuditQuery, 'limit' | 'before'>, spool: Spool, file: { format: 'csv' | 'json'; columns: string[]; head: Record<string, unknown> }): Promise<number> {
  const top = (ctx.db.prepare('SELECT MAX(seq) AS top FROM audit_log').get() as { top: number | null }).top ?? 0;
  let before = top + 1;
  // Counted again at its turn: the trail grew while the file waited.
  assertAuditExportFits(ctx, trail, { ...q, before });
  const header = rowsToCsv([], file.columns);
  await spool.write(file.format === 'csv' ? header : `${JSON.stringify(file.head).slice(0, -1)},"rows":[`);
  let written = 0;
  for (;;) {
    const page = auditRows(ctx, trail, { ...q, before }, AUDIT_EXPORT_PAGE, { seals: true });
    if (page.length) {
      await spool.write(file.format === 'csv' ? rowsToCsv(page, file.columns).slice(header.length) : `${written ? ',' : ''}${page.map((row) => JSON.stringify(row)).join(',')}`);
      written += page.length;
    }
    if (page.length < AUDIT_EXPORT_PAGE) break;
    before = page.at(-1)!.seq;
    await nextTurn();
  }
  if (file.format === 'json') await spool.write(']}');
  return written;
}

/** Whether a request is a trail's first page with no filter at all, one person included. */
export const unfilteredFirstPage = (q: Partial<AuditQuery> & { unit?: string }) => !q.before && !q.q && !q.action && !q.category && !q.from && !q.to && !q.unit && !q.person;

/**
 * Whether a page carries the trail's action list: a first page that nothing narrows but, at most, one person. The list is
 * the whole trail's and never the person's (readAs keeps the person out of the trail), and the same reader gets it on an
 * unfiltered first page, so it says nothing new. A trail opened on one person, from a link or a reload, can still be
 * narrowed by action. Any other filter keeps the list it was given.
 */
export const carriesActionList = (q: Partial<AuditQuery> & { unit?: string }) => unfilteredFirstPage({ ...q, person: undefined });

/** Each trail's action list, when it was read and the newest entry it covers, keyed by the trail's SQL and parameters. */
const actionLists = new WeakMap<AppContext, Map<string, { at: number; through: number; actions: string[] }>>();

/**
 * The actions a trail holds, for its filter. idx_audit_trail_action (org_id, unit_id, action) answers it from the index
 * alone, and it is read whole at most once a minute for each trail. In between, the list is brought up to date from the
 * entries written since, which are few: the log only grows, so an action done a moment ago is already in the filter.
 * The key is the trail's SQL with its parameters, so one Unit Instance's list is never another's.
 */
export function auditActions(ctx: AppContext, trail: AuditTrail, maxAgeMs = 60_000): string[] {
  const key = `${trail.where}\u0000${JSON.stringify(trail.params)}`;
  let lists = actionLists.get(ctx);
  if (!lists) actionLists.set(ctx, (lists = new Map()));
  const head = (ctx.db.prepare('SELECT MAX(seq) AS seq FROM audit_log').get() as { seq: number | null }).seq ?? 0;
  const seen = lists.get(key);
  if (seen && Date.now() - seen.at < maxAgeMs) {
    if (head > seen.through) {
      // Only the entries after the list, read by position, then held to the trail: the trail's own index would read
      // all of its entries to find the new ones.
      const fresh = (ctx.db.prepare(`WITH al AS MATERIALIZED (SELECT * FROM audit_log WHERE seq > ?) SELECT DISTINCT al.action FROM al WHERE ${trail.where}`)
        .all(seen.through, ...trail.params) as Array<{ action: string }>).map((r) => r.action);
      if (fresh.some((a) => !seen.actions.includes(a))) seen.actions = [...new Set([...seen.actions, ...fresh])].sort();
      seen.through = head;
    }
    return seen.actions;
  }
  const actions = (ctx.db.prepare(`SELECT DISTINCT al.action FROM audit_log al WHERE ${trail.where} ORDER BY al.action`).all(...trail.params) as Array<{ action: string }>).map((r) => r.action);
  // A list for every Unit Instance there is, at most; one that stopped being asked for goes when the map is rebuilt.
  if (lists.size >= 1000) lists.clear();
  lists.set(key, { at: Date.now(), through: head, actions });
  return actions;
}

/** A filter as the audit detail of the export that used it. */
export const auditFilterLabel = (q: Record<string, unknown>) =>
  Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join(' ');
