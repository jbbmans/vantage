import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { readableClause } from '../authz/records.ts';
import { badRequest } from '../lib/errors.ts';
import { parse } from '../lib/http.ts';
import { checkRange, rangeFields } from '../lib/dateRange.ts';
import { zonedDay } from '../lib/clock.ts';
import { zoneOf } from '../lib/zone.ts';
import { REDACTED, summableKeys } from '../../shared/constants.ts';
import { isRangeDay, shiftDay } from '../../shared/dateRange.ts';
import { areasFor, mapAreaToTrack, trackForGrade, type Track } from '../../shared/evaluationTracks.ts';
import { findDuplicates, screenImport, type DupSource } from '../../shared/duplicates.ts';
import { strength } from '../../shared/bullets.ts';
import { MAX_IMPORT_ROWS } from '../../shared/csv.ts';
import {
  ACTIVITY_QUALITIES, ACTIVITY_SORTS, RECORD_COUNTED, RECORD_PAGE, RECORD_PAGE_MAX,
  type ActivityImportScreen, type ActivityListSummary, type ActivityQuality, type ActivitySort, type AwardListSummary, type CareerTable, type CounselingListSummary, type ImportScreenRow,
  type OwnActivities, type ProjectChoices, type RecordListCount, type RecordListPage, type RecordListSummaries, type RecordListTable, type SummarizedTable, type TaskListSummary, type TrainingListSummary,
} from '../../shared/recordLists.ts';
import { TABLES, binClause, listRecords, listedRows } from './records.ts';
import { recordPeriodClause } from './timeframes.ts';
import { auditListedRecords } from './audit.ts';
import { placeholderResults } from './outcomes.ts';
import { trackOf } from './reports.ts';

/**
 * The record lists a page at a time (GET /api/record/lists/:table, ADR-0032 §1), modelled on the Duty page's list
 * (duties.ts dutyList). What the reader may read is decided in SQL before anything is filtered, counted, ordered or cut
 * to a page; each page goes on from a cursor on its table's order with the row's id last, so a page boundary neither
 * skips nor repeats a row; the first page says how many there are, counted up to RECORD_COUNTED, and what the page adds
 * up from the whole filtered list; and only the rows on a page are audited. GET /api/records/:table keeps its whole list.
 */

type Row = Record<string, unknown>;
type Where = { where: string[]; params: unknown[] };

// What a page asks for

const flag = z.enum(['1', '0', 'true', 'false']).optional().transform((v) => v === '1' || v === 'true');
const word = (max: number) => z.string().trim().min(1).max(max).optional();
const paging = {
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(RECORD_PAGE_MAX).default(RECORD_PAGE),
  deleted: flag,
};
const career = z.strictObject({ ...paging, ...rangeFields });

/** Each list's filters. A filter only narrows what the reader may read; one sent to a list that does not take it is refused. */
const QUERIES = {
  activities: z.strictObject({
    ...paging, ...rangeFields,
    owner: z.enum(['mine', 'others']).optional(),
    category: word(100),
    area: word(100),
    quality: z.enum(ACTIVITY_QUALITIES).optional(),
    q: z.string().max(200).optional(),
    sort: z.enum(ACTIVITY_SORTS).default('date'),
  }),
  projects: z.strictObject({ ...paging }),
  tasks: z.strictObject({
    ...paging, ...rangeFields,
    mine: flag,
    status: z.enum(['open', 'completed']).optional(),
    project_id: word(100),
    today: z.string().max(20).refine(isRangeDay, 'Must be a date (YYYY-MM-DD).').optional(),
  }),
  goals: z.strictObject({ ...paging, status: z.enum(['active', 'all']).default('all'), mine: flag }),
  trainings: career, awards: career, counselings: career,
} as const;

/** A list's request as the server reads it: every list's fields, those a table does not take left unset. */
export interface RecordListQuery {
  cursor?: string; limit: number; deleted: boolean; from?: string; to?: string;
  owner?: 'mine' | 'others'; category?: string; area?: string; quality?: ActivityQuality; q?: string; sort?: ActivitySort;
  mine?: boolean; status?: 'open' | 'completed' | 'active' | 'all'; project_id?: string; today?: string;
}

/** The query of a list, checked: its filters, and its days by the one range rule (ADR-0038). */
export function recordListQuery(table: RecordListTable, query: unknown): RecordListQuery {
  const q = parse<RecordListQuery>(QUERIES[table] as never, query);
  checkRange(q);
  return q;
}

/** What narrows a list's rows, without the page: what a summary or a count is worked out over. */
export type RecordListFilter = Omit<RecordListQuery, 'cursor' | 'limit'>;

/**
 * A summary or a count read without a page takes only what its caller sends: Career's tiles the bin alone, the shell's
 * task badge what the reader holds and whether it is done. Neither is audited, as a page is, so neither takes a filter
 * that picks out entries by what they say, whose they are or when they were: Career's tiles cover every readable row.
 */
const careerSummaryQuery = z.strictObject({ deleted: flag });
const taskCountQuery = z.strictObject({ mine: flag, status: z.enum(['open', 'completed']).optional() });

export function careerSummaryFilter(query: unknown): RecordListFilter {
  return parse<Pick<RecordListFilter, 'deleted'>>(careerSummaryQuery as never, query);
}

/** The query of a form's project choices: the project it already holds, if any. */
export const projectChoicesQuery = z.strictObject({ include: z.string().max(100).optional() });
/** Readiness's read of the reader's own activities takes no query. */
export const ownActivitiesQuery = z.strictObject({});

export function taskCountFilter(query: unknown): RecordListFilter {
  return { ...parse<Pick<RecordListFilter, 'mine' | 'status'>>(taskCountQuery as never, query), deleted: false };
}

// Which rows a list holds

/** Every row the reader may read (or, with `deleted`, their own recycle bin), before any filter. */
function baseWhere(ctx: AppContext, user: SessionUser, scope: Scope, table: RecordListTable, deleted: boolean): Where {
  if (deleted) { const bin = binClause(table, user.id); return { where: ['t.deleted_at IS NOT NULL', bin.clause], params: [...bin.params] }; }
  const spec = TABLES[table];
  const readable = readableClause(ctx, scope, user.id, 't', { memberReadable: spec.memberReadable, counselor: spec.counselor, assignee: spec.assignee });
  return { where: ['t.deleted_at IS NULL', readable.clause], params: [...readable.params] };
}

/** A column held to a list of values, given as one parameter: their JSON. */
const among = (column: string) => `${column} IN (SELECT value FROM json_each(?))`;
const OPEN_TASK = "COALESCE(t.status, '') <> 'completed'";

/**
 * The stored areas an area of the reader's track takes in, by mapAreaToTrack itself: every name of both tracks, whose
 * two maps hold no other names, read as the track reads it. "Unassigned" is what reads as no area of the track: no area,
 * "Unassigned", or a name neither track knows (which the quality filter "untagged" does not count).
 */
function areaClause(track: Track, area: string): { sql: string; params: unknown[] } {
  const named = [...new Set([...areasFor('jepes'), ...areasFor('fitrep')])];
  if (area === 'Unassigned') {
    const known = named.filter((n) => mapAreaToTrack(n, track) !== 'Unassigned');
    return { sql: `(t.eval_area IS NULL OR NOT ${among('t.eval_area')})`, params: [JSON.stringify(known)] };
  }
  const matching = named.filter((n) => mapAreaToTrack(n, track) === area);
  return matching.length ? { sql: among('t.eval_area'), params: [JSON.stringify(matching)] } : { sql: '0 = 1', params: [] };
}

/**
 * The entries of several Marines that an area takes in, each read by the track of the Marine who owns it and never the
 * reader's. The area may be either track's name for it: "MOS / Mission Accomplishment" is a Sgt's "Mission
 * Accomplishment", and the other way round. A name the owner's track has no counterpart for ("Intellect and Wisdom" on
 * JEPES, where it is only a part of another area) takes in the entries tagged with exactly it.
 */
export function ownersAreaClause(ctx: AppContext, area: string): { sql: string; params: unknown[] } {
  const on = (track: Track) => {
    const own = mapAreaToTrack(area, track);
    const counterpart = own === area || mapAreaToTrack(own, track === 'fitrep' ? 'jepes' : 'fitrep') === area;
    return counterpart ? areaClause(track, own) : { sql: 't.eval_area = ?', params: [area] };
  };
  const ranks = (ctx.db.prepare('SELECT id, grade FROM ranks').all() as Array<{ id: string; grade: string | null }>).filter((r) => trackForGrade(r.grade) === 'fitrep').map((r) => r.id);
  const [fitrep, jepes] = [on('fitrep'), on('jepes')];
  return {
    sql: `CASE WHEN t.user_id IN (SELECT u.id FROM users u WHERE ${among('u.rank_id')}) THEN ${fitrep.sql} ELSE ${jepes.sql} END`,
    params: [JSON.stringify(ranks), ...fitrep.params, ...jepes.params],
  };
}

/** LIKE text with its wildcards taken literally, as the work list and correspondence search it. */
const likeText = (q: string) => `%${q.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
/**
 * How a column is folded for a search: SQLite's lower() folds A to Z alone, so a search that holds any other letter
 * folds both sides as the browser does, through fold() (server/db/open.ts), and "Ángel" finds "ÁNGEL" as it did on the
 * page. A search of plain letters keeps lower(), which finds the same rows without a call into JavaScript for each.
 */
const folded = (needle: string) => ([...needle].every((c) => c.charCodeAt(0) < 128) ? 'lower' : 'fold');
const SEARCHED = ['title', 'result', 'organization', 'system', 'notes', 'category', 'eval_area'];

/**
 * The rows a list holds with its filters, as SQL over `t`: what the reader may read first, then each filter. `status`
 * false leaves out a task list's status, for the summary's groups; `duplicates` is the duplicate screen's ids, which the
 * quality filter "duplicates" keeps.
 */
export function recordListWhere(ctx: AppContext, user: SessionUser, scope: Scope, table: RecordListTable, q: RecordListFilter, opts: { status?: boolean; duplicates?: ReadonlySet<string> } = {}): Where {
  const { where, params } = baseWhere(ctx, user, scope, table, q.deleted);
  const add = (sql: string, ...values: unknown[]) => { where.push(sql); params.push(...values); };
  if ((q.from || q.to) && table !== 'projects' && table !== 'goals') { const period = recordPeriodClause(table, 't', q.from, q.to); add(period.sql, ...period.params); }
  if (table === 'activities') {
    if (q.owner === 'mine') add('t.user_id = ?', user.id);
    if (q.owner === 'others') add('t.user_id <> ?', user.id);
    if (q.category) add('t.category = ?', q.category);
    if (q.area) { const area = areaClause(trackOf(ctx, user.id), q.area); add(area.sql, ...area.params); }
    if (q.quality === 'needs-detail') add(`(t.result IS NULL OR ${among('t.result')})`, JSON.stringify(placeholderResults(ctx, where.join(' AND '), params).map((r) => r.result)));
    if (q.quality === 'untagged') add("(t.eval_area IS NULL OR t.eval_area IN ('', 'Unassigned'))");
    if (q.quality === 'no-numbers') add('t.quantity IS NULL AND t.dollar_amount IS NULL');
    if (q.quality === 'duplicates') add(among('t.id'), JSON.stringify([...(opts.duplicates ?? [])]));
    if (q.q?.trim()) {
      const needle = likeText(q.q);
      const fold = folded(needle);
      add(`(${SEARCHED.map((c) => `${fold}(COALESCE(t.${c}, '')) LIKE ? ESCAPE '\\'`).join(' OR ')})`, ...SEARCHED.map(() => needle));
    }
  }
  if (table === 'tasks') {
    if (q.mine) add('COALESCE(t.assignee_id, t.user_id) = ?', user.id);
    if (q.project_id) add('t.project_id = ?', q.project_id);
    if (opts.status !== false && q.status === 'open') add(OPEN_TASK);
    if (opts.status !== false && q.status === 'completed') add("t.status = 'completed'");
  }
  if (table === 'goals') {
    if (q.mine) add('COALESCE(t.assignee_id, t.user_id) = ?', user.id);
    if (q.status === 'active') add("t.status = 'active'");
  }
  return { where, params };
}

/** How many rows `where` holds, counted up to RECORD_COUNTED, and whether there are more than that. */
function counted(ctx: AppContext, table: RecordListTable, w: Where): { n: number; more: boolean } {
  const n = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM ${table} t WHERE ${w.where.join(' AND ')} LIMIT ?)`).get(...w.params, RECORD_COUNTED + 1) as { n: number }).n;
  return { n: Math.min(n, RECORD_COUNTED), more: n > RECORD_COUNTED };
}

// The orders, and the cursors that carry a list on from one page to the next

/** One key of an order: SQL over `t` that is never NULL, its direction, and what its value is in a cursor. */
interface OrderKey { sql: string; desc: boolean; kind: 'text' | 'number' }
/**
 * Each table's order (TABLES[...].orderBy), the Activities page's other sorts, and the row's id last, which breaks every
 * tie: two rows imported in one transaction share a created_at. A nullable column is read through COALESCE, which sorts
 * as the bare column does, so a cursor compares like with like.
 */
export interface ListOrder { name: string; keys: OrderKey[] }
const byDate: OrderKey[] = [{ sql: "COALESCE(t.date, '')", desc: true, kind: 'text' }, { sql: 't.created_at', desc: true, kind: 'text' }, { sql: 't.id', desc: true, kind: 'text' }];
const dueFirst = (column: string): OrderKey[] => [
  { sql: `(t.${column} IS NULL)`, desc: false, kind: 'number' }, { sql: `COALESCE(t.${column}, '')`, desc: false, kind: 'text' },
  { sql: 't.created_at', desc: true, kind: 'text' }, { sql: 't.id', desc: true, kind: 'text' },
];
export const LIST_ORDERS = {
  /** Newest first: activities, trainings, awards and counselings. */
  date: { name: 'date', keys: byDate },
  /** The largest dollar amount first, then newest first, as the page's sort kept the date order among equals. */
  value: { name: 'value', keys: [{ sql: 'COALESCE(t.dollar_amount, 0)', desc: true, kind: 'number' }, ...byDate] },
  updated: { name: 'updated', keys: [{ sql: 't.updated_at', desc: true, kind: 'text' }, ...byDate] },
  /** Projects: the latest change first. */
  project: { name: 'project', keys: [{ sql: 't.updated_at', desc: true, kind: 'text' }, { sql: 't.id', desc: true, kind: 'text' }] },
  /** Tasks: those with a due day first, soonest first, then newest first. */
  due: { name: 'due', keys: dueFirst('due_date') },
  /** Goals: those with an end first, soonest first, then newest first. */
  ending: { name: 'ending', keys: dueFirst('period_end') },
} satisfies Record<string, ListOrder>;
/** Strength is worked out in JavaScript (strengthPage), with the date order behind it; its cursor carries it like a column. */
const STRENGTH_ORDER: ListOrder = { name: 'strength', keys: [{ sql: '', desc: true, kind: 'number' }, ...byDate] };

/** The order a list is read in. Strength has no SQL: it is null here. */
export function listOrder(table: RecordListTable, sort: ActivitySort | undefined): ListOrder | null {
  if (table === 'activities') return sort === 'strength' ? null : LIST_ORDERS[sort ?? 'date'];
  return table === 'projects' ? LIST_ORDERS.project : table === 'tasks' ? LIST_ORDERS.due : table === 'goals' ? LIST_ORDERS.ending : LIST_ORDERS.date;
}

type KeyValue = string | number;
const encodeCursor = (order: ListOrder, values: KeyValue[]) => Buffer.from(JSON.stringify([order.name, ...values])).toString('base64url');
const staleCursor = () => badRequest('That page of the list is out of date. Load the list again.', { fieldErrors: { cursor: 'Not a page of this list.' } });
function decodeCursor(order: ListOrder, cursor: string): KeyValue[] {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { throw staleCursor(); }
  if (!Array.isArray(parsed) || parsed.length !== order.keys.length + 1 || parsed[0] !== order.name) throw staleCursor();
  const values = parsed.slice(1) as unknown[];
  if (!values.every((v, i) => (order.keys[i].kind === 'number' ? typeof v === 'number' && Number.isFinite(v) : typeof v === 'string'))) throw staleCursor();
  return values as KeyValue[];
}

/**
 * The rows after a cursor, as SQL: past it on the first key, or level with it there and past it on the next, and so
 * on. Keys all one way compare as one row value; an order of mixed directions spells out each step.
 */
export function afterCursor(keys: OrderKey[], values: KeyValue[]): { sql: string; params: KeyValue[] } {
  const past = (k: OrderKey) => (k.desc ? '<' : '>');
  if (keys.every((k) => k.desc === keys[0].desc)) return { sql: `(${keys.map((k) => k.sql).join(', ')}) ${past(keys[0])} (${keys.map(() => '?').join(', ')})`, params: values };
  const steps = keys.map((k, i) => `(${[...keys.slice(0, i).map((p) => `${p.sql} = ?`), `${k.sql} ${past(k)} ?`].join(' AND ')})`);
  return { sql: `(${steps.join(' OR ')})`, params: keys.flatMap((_, i) => values.slice(0, i + 1)) };
}

/** Two cursor keys compared, in an order whose keys all run newest (largest) first. */
const compareKeys = (a: KeyValue[], b: KeyValue[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
};

/** One page's SQL in an order of columns: the rows after the cursor, and one more than the page, which says whether more follow. */
export function recordPageSql(table: RecordListTable, w: Where, order: ListOrder, q: Pick<RecordListQuery, 'cursor' | 'limit'>) {
  const where = [...w.where];
  const params = [...w.params];
  if (q.cursor) { const after = afterCursor(order.keys, decodeCursor(order, q.cursor)); where.push(after.sql); params.push(...after.params); }
  const keys = order.keys.map((k, i) => `${k.sql} AS _k${i}`).join(', ');
  return { sql: `SELECT t.*, ${keys} FROM ${table} t WHERE ${where.join(' AND ')} ORDER BY ${order.keys.map((k) => `${k.sql} ${k.desc ? 'DESC' : 'ASC'}`).join(', ')} LIMIT ?`, params: [...params, q.limit + 1] };
}

function columnPage(ctx: AppContext, table: RecordListTable, w: Where, order: ListOrder, q: RecordListQuery): { rows: Row[]; next: string | null } {
  const page = recordPageSql(table, w, order, q);
  const found = ctx.db.prepare(page.sql).all(...page.params) as Row[];
  const shown = found.slice(0, q.limit);
  const keyOf = (r: Row) => order.keys.map((_, i) => r[`_k${i}`] as KeyValue);
  const next = found.length > q.limit ? encodeCursor(order, keyOf(shown.at(-1)!)) : null;
  // The keys were for the cursor alone.
  const rows = shown.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !/^_k\d+$/.test(k))));
  return { rows, next };
}

/** What strength reads of an entry (shared/writer EntryInput), and its place in the date order behind it. */
const STRENGTH_COLUMNS = ['id', 'title', 'category', 'eval_area', 'quantity', 'unit_label', 'dollar_amount', 'dollar_type', 'system', 'organization', 'result', 'date', 'created_at'];

/**
 * The strongest entries first (shared/bullets.ts strength), then newest first. Strength is the narrative writer's reading
 * of an entry, which SQL cannot do, so every entry the filters hold is read here, by the columns the writer uses, and
 * ranked; a page is a slice of that ranking after its cursor, which carries the strength as it carries a column. At most
 * the per-person record limit is ranked: a longer list is refused with words, never ranked in part.
 */
function strengthPage(ctx: AppContext, user: SessionUser, w: Where, q: RecordListQuery): { rows: Row[]; next: string | null } {
  const cap = ctx.config.limits.maxRecordsPerUser;
  const entries = ctx.db.prepare(`SELECT ${STRENGTH_COLUMNS.map((c) => `t.${c}`).join(', ')} FROM activities t WHERE ${w.where.join(' AND ')} LIMIT ?`).all(...w.params, cap + 1) as Row[];
  if (entries.length > cap) throw badRequest(`Sorting by strength reads every entry, and this list holds more than ${cap.toLocaleString('en-US')}. Narrow it first: your own entries, or a shorter period.`, { fieldErrors: { sort: 'Too many entries to sort by strength.' } });
  const track = trackOf(ctx, user.id) === 'fitrep' ? 'fitrep' : 'jepes';
  const ranked = entries.map((e) => ({ id: String(e.id), key: [strength(e, track, ctx.runtime.metrics), String(e.date ?? ''), String(e.created_at), String(e.id)] as KeyValue[] }))
    .sort((a, b) => compareKeys(b.key, a.key));
  const after = q.cursor ? decodeCursor(STRENGTH_ORDER, q.cursor) : null;
  const start = after ? ranked.findIndex((r) => compareKeys(r.key, after) < 0) : 0;
  const slice = start < 0 ? [] : ranked.slice(start, start + q.limit + 1);
  const shown = slice.slice(0, q.limit);
  const byId = new Map((shown.length ? ctx.db.prepare(`SELECT t.* FROM activities t WHERE ${w.where.join(' AND ')} AND t.id IN (SELECT value FROM json_each(?))`).all(...w.params, JSON.stringify(shown.map((s) => s.id))) as Row[] : []).map((r) => [String(r.id), r]));
  return { rows: shown.map((s) => byId.get(s.id)).filter((r): r is Row => Boolean(r)), next: slice.length > q.limit ? encodeCursor(STRENGTH_ORDER, shown.at(-1)!.key) : null };
}

// Possible duplicates

const DUPLICATE_COLUMNS = 't.id, t.date, t.start_time, t.dollar_amount, t.quantity, t.title, t.created_at';
/** The reader's own entries first, then newest first: what a duplicate read keeps when the per-person limit cuts it. */
const OWN_FIRST = `CASE WHEN t.user_id = ? THEN 0 ELSE 1 END, ${LIST_ORDERS.date.keys.map((k) => `${k.sql} DESC`).join(', ')}`;
const idsOf = (rows: DupSource[]) => new Set(findDuplicates(rows).flatMap((g) => g.records.map((r) => String(r.id))));

/**
 * The entries that look like another (shared/duplicates.ts findDuplicates: the same day, start time, amount, count and
 * title words, whoever logged them), among every entry the reader may read in the live list, or in their bin: what the
 * page has always counted, whatever its filters. The signature cannot be written in SQL, so the columns it reads are read here, at
 * most the per-person record limit of them, the reader's own first; `more` says there were others it did not read.
 */
function duplicateScreen(ctx: AppContext, user: SessionUser, scope: Scope, deleted: boolean): { ids: Set<string>; more: boolean } {
  const base = baseWhere(ctx, user, scope, 'activities', deleted);
  const cap = ctx.config.limits.maxRecordsPerUser;
  const rows = ctx.db.prepare(`SELECT ${DUPLICATE_COLUMNS} FROM activities t WHERE ${base.where.join(' AND ')} ORDER BY ${OWN_FIRST} LIMIT ?`)
    .all(...base.params, user.id, cap + 1) as DupSource[];
  return { ids: idsOf(rows.slice(0, cap)), more: rows.length > cap };
}

/**
 * Which entries on a page look like another the reader may read. A duplicate shares its day, so only that day's entries
 * are read, however long the list: at most the per-person record limit of them, the reader's own first, as the screen
 * reads them, since every undated entry shares one day.
 */
function duplicatesOnPage(ctx: AppContext, user: SessionUser, scope: Scope, deleted: boolean, rows: Row[]): Set<string> {
  if (!rows.length) return new Set();
  const base = baseWhere(ctx, user, scope, 'activities', deleted);
  const days = [...new Set(rows.map((r) => String(r.date || '').slice(0, 10)))];
  return idsOf(ctx.db.prepare(`SELECT ${DUPLICATE_COLUMNS} FROM activities t WHERE ${base.where.join(' AND ')} AND substr(COALESCE(t.date, ''), 1, 10) IN (SELECT value FROM json_each(?))
      ORDER BY ${OWN_FIRST} LIMIT ?`).all(...base.params, JSON.stringify(days), user.id, ctx.config.limits.maxRecordsPerUser) as DupSource[]);
}

// What a list adds up

const cents = (n: number) => Math.round(n * 100) / 100;

/** Each table's summary over `w`, the whole filtered list. Totals of rows the reader may read, with no names, so nothing is audited. */
function summaryOf(ctx: AppContext, user: SessionUser, scope: Scope, table: SummarizedTable, q: RecordListFilter, screen: { ids: Set<string>; more: boolean } | null): RecordListSummaries[SummarizedTable] {
  // The quality filter "duplicates" keeps the screen's entries, so the screen is read before the list it narrows.
  const dup = table === 'activities' ? screen ?? duplicateScreen(ctx, user, scope, q.deleted) : null;
  const w = recordListWhere(ctx, user, scope, table, q, { status: table !== 'tasks', duplicates: dup?.ids });
  const from = `FROM ${table} t WHERE ${w.where.join(' AND ')}`;
  if (dup) {
    // aggregateMetrics (shared/metrics.ts): the dollars of a summable value type, or of none; an outcome that says something. Of work done (isDone).
    const sums = ctx.db.prepare(`SELECT COUNT(*) AS count,
        COALESCE(SUM(t.status = 'planned'), 0) AS planned,
        COALESCE(SUM(CASE WHEN t.status <> 'planned' AND (t.dollar_type IS NULL OR t.dollar_type = '' OR t.dollar_type IN (SELECT value FROM json_each(?))) THEN COALESCE(t.dollar_amount, 0) ELSE 0 END), 0) AS dollars,
        COUNT(CASE WHEN t.status <> 'planned' THEN t.result END) AS with_result ${from}`).get(JSON.stringify(summableKeys(ctx.runtime.metrics)), ...w.params) as { count: number; planned: number; dollars: number; with_result: number };
    const unsaid = placeholderResults(ctx, `${w.where.join(' AND ')} AND t.status <> 'planned'`, w.params).reduce((n, r) => n + r.n, 0);
    const base = baseWhere(ctx, user, scope, 'activities', q.deleted);
    const held = ctx.db.prepare(`SELECT EXISTS (SELECT 1 FROM activities t WHERE ${base.where.join(' AND ')} AND t.user_id <> ?) AS shared,
        EXISTS (SELECT 1 FROM activities t WHERE ${base.where.join(' AND ')}) AS entries`).get(...base.params, user.id, ...base.params) as { shared: number; entries: number };
    return {
      count: sums.count, summable_dollars: cents(sums.dollars), with_outcome: sums.with_result - unsaid, duplicates: dup.ids.size, has_shared: held.shared === 1, has_entries: held.entries === 1,
      ...(sums.planned ? { planned: sums.planned } : {}), ...(dup.more ? { duplicates_more: true } : {}),
    } satisfies ActivityListSummary;
  }
  if (table === 'trainings') {
    const s = ctx.db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(COALESCE(t.hours, 0)), 0) AS hours, COALESCE(SUM(COALESCE(t.ceus, 0)), 0) AS ceus ${from}`).get(...w.params) as TrainingListSummary;
    return { count: s.count, hours: cents(s.hours), ceus: cents(s.ceus) } satisfies TrainingListSummary;
  }
  if (table === 'awards') {
    return ctx.db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(t.status IN ('recommended', 'submitted', 'approved')), 0) AS in_progress,
        COALESCE(SUM(t.status = 'presented'), 0) AS presented ${from}`).get(...w.params) as AwardListSummary;
  }
  if (table === 'counselings') {
    // shared/counseling.ts counselingOptions: a counseling a leader wrote, final, about the reader, not yet acknowledged
    // nor anonymized, waits for their acknowledgement; one they wrote that is not final is a draft of theirs.
    return ctx.db.prepare(`SELECT COUNT(*) AS count,
        COALESCE(SUM(t.deleted_at IS NULL AND t.counselor_id IS NOT NULL AND t.counselor_id <> t.user_id AND t.stage = 'final' AND t.user_id = ? AND t.acknowledged_at IS NULL AND t.summary <> ?), 0) AS awaiting_ack,
        COALESCE(SUM(t.counselor_id = ? AND t.counselor_id <> t.user_id AND t.stage <> 'final'), 0) AS own_drafts ${from}`).get(user.id, REDACTED, user.id, ...w.params) as CounselingListSummary;
  }
  // Tasks: the page's groups, by the reader's today, over every status.
  const today = q.today ?? zonedDay(zoneOf(ctx, user));
  const dated = "t.due_date IS NOT NULL AND t.due_date <> ''";
  const g = ctx.db.prepare(`SELECT COALESCE(SUM(t.status = 'completed'), 0) AS done, COALESCE(SUM(${OPEN_TASK}), 0) AS open,
      COALESCE(SUM(${OPEN_TASK} AND ${dated} AND t.due_date < ?), 0) AS overdue,
      COALESCE(SUM(${OPEN_TASK} AND ${dated} AND t.due_date >= ? AND t.due_date <= ?), 0) AS this_week ${from}`).get(today, today, shiftDay(today, 7), ...w.params) as Omit<TaskListSummary, 'later'>;
  return { overdue: g.overdue, this_week: g.this_week, later: g.open - g.overdue - g.this_week, done: g.done, open: g.open } satisfies TaskListSummary;
}

// The reads

/**
 * What is filed under each project on a page that the reader may read: its tasks, how many of them are done, and its
 * activities. Two reads for the page, however many projects are on it.
 */
function withProjectCounts(ctx: AppContext, user: SessionUser, scope: Scope, rows: Row[]): Row[] {
  if (!rows.length) return rows;
  const ids = JSON.stringify(rows.map((r) => String(r.id)));
  const filed = (table: 'tasks' | 'activities', extra: string) => {
    const base = baseWhere(ctx, user, scope, table, false);
    return new Map((ctx.db.prepare(`SELECT t.project_id AS id, COUNT(*) AS n${extra} FROM ${table} t WHERE ${base.where.join(' AND ')} AND t.project_id IN (SELECT value FROM json_each(?)) GROUP BY t.project_id`)
      .all(...base.params, ids) as Array<{ id: string; n: number; done?: number }>).map((c) => [c.id, c]));
  };
  const tasks = filed('tasks', ", COALESCE(SUM(t.status = 'completed'), 0) AS done");
  const activities = filed('activities', '');
  return rows.map((r) => ({ ...r, task_count: tasks.get(String(r.id))?.n ?? 0, tasks_done: tasks.get(String(r.id))?.done ?? 0, activity_count: activities.get(String(r.id))?.n ?? 0 }));
}

/**
 * The name of the project each task on a page is filed under, where the reader may read that project: Tasks names a
 * task's project from it, as it named it from the whole projects list. One read for the page, and the projects named
 * are audited as a list of them, as their choices are.
 */
function withProjectNames(ctx: AppContext, user: SessionUser, scope: Scope, rows: Row[], ip?: string | null): Row[] {
  const ids = [...new Set(rows.map((r) => r.project_id).filter((id): id is string => typeof id === 'string' && id !== ''))];
  if (!ids.length) return rows;
  const base = baseWhere(ctx, user, scope, 'projects', false);
  const named = ctx.db.prepare(`SELECT t.id, t.name, t.user_id, t.unit_id FROM projects t WHERE ${base.where.join(' AND ')} AND t.id IN (SELECT value FROM json_each(?))`)
    .all(...base.params, JSON.stringify(ids)) as Array<{ id: string; name: string; user_id: string; unit_id: string | null }>;
  auditListedRecords(ctx, user.id, 'projects', named, ip);
  const names = new Map(named.map((p) => [p.id, p.name]));
  return rows.map((r) => (names.has(String(r.project_id)) ? { ...r, project_name: names.get(String(r.project_id)) } : r));
}

/**
 * One page of a list, with what each row shows beside it (as the whole list gives it), `next` to carry on, and on the
 * first page how many the list holds and its summary. Reading a page is a read of the Marines on it, audited as any list
 * of records is: the rows returned, not the list behind them.
 */
export function recordList<T extends RecordListTable>(ctx: AppContext, user: SessionUser, scope: Scope, table: T, q: RecordListQuery, ip?: string | null): RecordListPage<T> {
  const activities = table === 'activities';
  const screen = activities && (q.quality === 'duplicates' || !q.cursor) ? duplicateScreen(ctx, user, scope, q.deleted) : null;
  const w = recordListWhere(ctx, user, scope, table, q, { duplicates: screen?.ids });
  const order = listOrder(table, q.sort);
  const page = order ? columnPage(ctx, table, w, order, q) : strengthPage(ctx, user, w, q);
  const total = q.cursor ? null : counted(ctx, table, w);
  const summary = !q.cursor && table !== 'projects' && table !== 'goals' ? summaryOf(ctx, user, scope, table as SummarizedTable, q, screen) : undefined;
  auditListedRecords(ctx, user.id, table, page.rows, ip);
  let rows = listedRows(ctx, user.id, table, page.rows, scope) as Row[];
  if (activities) { const dup = duplicatesOnPage(ctx, user, scope, q.deleted, page.rows); rows = rows.map((r) => ({ ...r, duplicate: dup.has(String(r.id)) })); }
  if (table === 'projects') rows = withProjectCounts(ctx, user, scope, rows);
  if (table === 'tasks') rows = withProjectNames(ctx, user, scope, rows, ip);
  return {
    rows: rows as unknown as RecordListPage<T>['rows'], next: page.next,
    ...(total ? { total: total.n, total_more: total.more } : {}),
    ...(summary ? { summary: summary as RecordListPage<T>['summary'] } : {}),
  };
}

/** What a Career list adds up, without a page: Career's tiles for the lists it does not have open. */
export function recordListSummary<T extends CareerTable>(ctx: AppContext, user: SessionUser, scope: Scope, table: T, q: RecordListFilter): RecordListSummaries[T] {
  return summaryOf(ctx, user, scope, table, q, null) as RecordListSummaries[T];
}

/** How many tasks the reader may read with the badge's filters, counted up to RECORD_COUNTED: the shell's task badge. */
export function recordListCount(ctx: AppContext, user: SessionUser, scope: Scope, table: 'tasks', q: RecordListFilter): RecordListCount {
  const c = counted(ctx, table, recordListWhere(ctx, user, scope, table, q));
  return { total: c.n, total_more: c.more };
}

/**
 * The reader's own live activities, whole (the whole list's owner=mine read): Readiness adds up those done, dated or
 * not, and leaves the planned ones among them out (isDone, shared/constants.ts). Cut, like the whole list, at the
 * per-person record limit, which own entries can only pass if it is lowered; the count of them all then comes with the
 * rows, since the page cannot read the whole list's X-Vantage-Rows. Their own entries are no one else's read, so the
 * audit of the rows given records nothing.
 */
export function ownActivities(ctx: AppContext, user: SessionUser, scope: Scope, ip?: string | null): OwnActivities {
  let total: number | null = null;
  const rows = listRecords(ctx, user, 'activities', scope, { owner: 'mine', counted: (_shown, all) => { total = all; } });
  auditListedRecords(ctx, user.id, 'activities', rows, ip);
  return { rows: rows, total: total ?? rows.length };
}

/**
 * The projects the reader may file an entry or a task under, latest change first, by name: those they may read, which is
 * the rule assertFileableProject applies besides staying in the entry's Unit Instance. `include` is a project a form
 * already holds, given even past the first RECORD_COUNTED, when the reader may read it. Names of the unit's projects
 * are a list of records, audited as one.
 */
export function projectChoices(ctx: AppContext, user: SessionUser, scope: Scope, include: string | null, ip?: string | null): ProjectChoices {
  const base = baseWhere(ctx, user, scope, 'projects', false);
  const select = `SELECT t.id, t.name, t.user_id, t.unit_id FROM projects t WHERE ${base.where.join(' AND ')}`;
  const found = ctx.db.prepare(`${select} ORDER BY t.updated_at DESC, t.id DESC LIMIT ?`).all(...base.params, RECORD_COUNTED + 1) as Array<{ id: string; name: string; user_id: string; unit_id: string | null }>;
  const rows = found.slice(0, RECORD_COUNTED);
  if (include && !rows.some((r) => r.id === include)) {
    const asked = ctx.db.prepare(`${select} AND t.id = ?`).get(...base.params, include) as (typeof rows)[number] | undefined;
    if (asked) rows.push(asked);
  }
  auditListedRecords(ctx, user.id, 'projects', rows, ip);
  return { projects: rows.map((r) => ({ id: r.id, name: r.name })), more: found.length > RECORD_COUNTED };
}

/** The rows a CSV import screens: where each is in the file, the id it names, and what a duplicate is judged by. */
export const importScreenBody = z.strictObject({
  rows: z.array(z.strictObject({
    index: z.number().int().min(0).max(1_000_000),
    id: z.string().max(100).nullish(),
    title: z.string().max(2000).nullish(),
    date: z.string().max(40).nullish(),
    start_time: z.string().max(8).nullish(),
    dollar_amount: z.number().finite().nullish(),
    quantity: z.number().finite().nullish(),
  })).max(MAX_IMPORT_ROWS),
});

/**
 * A CSV import's rows against the reader's own live activities, as the record import screens (recordImport.ts): a row
 * whose id names one of them updates it, and the rest are screened by screenImport for exact and near duplicates. Both
 * kinds share their day, so only the entries on the file's days are read. Nobody else's entries: an import adds to the
 * reader's own record, whose duplicates the database refuses by the same rule.
 */
export function screenActivityImport(ctx: AppContext, user: SessionUser, rows: ImportScreenRow[]): ActivityImportScreen {
  const named = [...new Set(rows.map((r) => r.id).filter((id): id is string => Boolean(id)))];
  const own = new Map(named.length ? (ctx.db.prepare('SELECT id, visibility, unit_id FROM activities WHERE user_id = ? AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))')
    .all(user.id, JSON.stringify(named)) as ActivityImportScreen['updates']).map((r) => [r.id, r]) : []);
  const updates = rows.filter((r) => r.id && own.has(r.id)).map((r) => ({ ...own.get(r.id!)!, index: r.index }));
  const fresh = rows.filter((r) => !(r.id && own.has(r.id))).map((r) => ({ ...r, id: r.id ?? undefined }));
  const days = [...new Set(fresh.map((r) => String(r.date || '').slice(0, 10)))];
  const existing = days.length ? ctx.db.prepare(`SELECT id, title, date, start_time, dollar_amount, quantity FROM activities t WHERE t.user_id = ? AND t.deleted_at IS NULL AND substr(COALESCE(t.date, ''), 1, 10) IN (SELECT value FROM json_each(?))`)
    .all(user.id, JSON.stringify(days)) as Array<{ id: string; title: string | null; date: string | null; start_time: string | null; dollar_amount: number | null; quantity: number | null }> : [];
  const screened = screenImport(fresh, existing);
  return {
    updates,
    exact: screened.exact.map((r) => r.index),
    near: screened.near.map((n) => ({ index: n.row.index, match: { id: String(n.match.id), title: n.match.title ?? null, date: n.match.date ?? null }, score: n.score })),
  };
}
