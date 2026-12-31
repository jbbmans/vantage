import { createHash } from 'node:crypto';
import type { AppContext, SessionUser } from '../context.ts';
import { whoActs } from '../context.ts';
import { RECORD_SCHEMAS, type RecordTable } from '../../shared/schemas.ts';
import { withTypedProgress, validateTypedGoal } from './goals.ts';
import { PERMISSIONS, can, scopeFor, type Scope, isMember, detailUnitsFor, assertSameInstance, sameInstance, orgOfUnit } from '../authz/scope.ts';
import { readableClause, canPlace, canPlaceOwnDuty, canRead, type RecordRow, isAssignee, ASSIGNEE_FIELDS, assertFileableProject, recordedByOther, unfinalized } from '../authz/records.ts';
import { HttpError, badRequest, forbidden, notFound, conflict } from '../lib/errors.ts';
import { REDACTED, valueType } from '../../shared/constants.ts';
import { isDrawnFromWork, isLineageTable, kindText, recordKindOf, type LineageTable } from '../../shared/recordKinds.ts';
import { isTimeframed, timeframeColumns, timeframeProblems } from '../../shared/timeframe.ts';
import { recordPeriodClause } from './timeframes.ts';
import { isWithheld } from './instanceFlags.ts';
import { assertDutyOnce, assertDutyOpen, assertDutyWords, assertRecordersToChange, becomesAnotherDuty, dutyColumns, rescoresDuty, withDutyNames, type StoredDuty } from './duties.ts';
import type { Award, Goal, RecordRows, Task, Training } from '../../shared/types.ts';
import { RESUBMIT_SETS, resubmittedByCorrection } from './dutyReview.ts';
import { assertFinalizable, editRefusal, finalizedColumns, mayEditRecord, tellFinal, withCounselingDetail, type CounselingRow } from './counselings.ts';
import { courseColumns, rechecksCourse, withCourseDetail } from './courses.ts';

/** A goal that measures a whole unit reads its members' shared entries, so setting one takes the right to view them. */
function unitMeasureAllowed(scope: Scope, unitId: string | null | undefined) {
  if (!unitId) throw badRequest('Choose the unit this goal measures.', { fieldErrors: { unit_id: 'Required for a unit-wide goal.' } });
  if (!can(scope, PERMISSIONS.VIEW_RECORDS, unitId)) throw forbidden('Only someone who can view this unit’s shared records can set a goal measured across it.', 'unit_measure_forbidden');
}

function checkValueType(ctx: AppContext, table: string, data: Record<string, unknown>) {
  if (table === 'goals') {
    validateTypedGoal(ctx, data as never, data.target_value as number | null | undefined);
    return;
  }
  if (table !== 'activities' || !data.dollar_type) return;
  if (!valueType(String(data.dollar_type), ctx.runtime.metrics)) throw badRequest(`Unknown value type “${String(data.dollar_type)}”. Pick one of: ${ctx.runtime.metrics.value_types.map((t) => t.key).join(', ')}.`, { fieldErrors: { dollar_type: 'Not one of this instance’s value types.' } });
}

/**
 * A record does not end before it starts (ADR-0018): refused here with words for each field, before the database's
 * triggers would refuse it. `row` is the record as it would be saved: for an edit, the stored row with the change over it.
 * `today` is the day it is for whoever is writing: with it, an activity dated in the future is refused too.
 */
export function checkTimeframe(table: string, row: Record<string, unknown>, prefix = '', today?: string) {
  if (!isTimeframed(table)) return;
  const problem = timeframeProblems(table, row, today);
  if (problem) throw badRequest(`${prefix}${problem.message}`, { fieldErrors: problem.fieldErrors });
}

/**
 * Whether an edit changes the record's timeframe (or, for training, its status, which says whether it can still be
 * going on). An edit that leaves them as they are is not asked to put in order dates that were out of order before 026.
 */
const changesTimeframe = (table: RecordTable, row: Record<string, unknown>, data: Record<string, unknown>) =>
  isTimeframed(table) && [...timeframeColumns(table), ...(table === 'trainings' ? ['status'] : [])].some((c) => data[c] !== undefined && data[c] !== row[c]);
import { parse } from '../lib/http.ts';
import { idFor, newId, now } from '../lib/ids.ts';
import { takenAway } from './madeBefore.ts';
import { todayOf } from '../lib/zone.ts';
import { record } from './telemetry.ts';
import { audit, privateEntry } from './audit.ts';
import { heldRecordsClause, heldUsersClause, heldWritingClause, holdState, recordDispositionRun, type HoldState } from './holds.ts';
import { forgetNotices, notify } from './notifications.ts';
import { addAssignmentNote, closeRequests, reopenRequests } from './comments.ts';
import { hasLeftUnit } from './membership.ts';
import { assignmentNoteSchema } from '../../shared/workflowMessages.ts';
import { databaseRoom } from '../db/size.ts';
import type { ActivityImportResult, OkId } from '../../shared/api/records.ts';
import type { ImportReview } from '../../shared/recordTransfer.ts';

interface TableSpec { fields: string[]; json: string[]; shareFlag: number; personal?: boolean; memberReadable?: boolean; counselor?: boolean; assignee?: boolean; orderBy: string }

export const TABLES: Record<RecordTable, TableSpec> = {
  activities: {
    fields: ['date', 'end_date', 'start_time', 'end_time', 'ongoing', 'title', 'category', 'eval_area', 'quantity', 'unit_label', 'dollar_amount', 'dollar_type', 'result', 'organization', 'system', 'project_id', 'status', 'notes', 'evidence_links'],
    json: ['evidence_links'], shareFlag: PERMISSIONS.CREATE_SHARED_WORK, personal: true, orderBy: 't.date DESC, t.created_at DESC',
  },
  projects: { fields: ['name', 'description', 'status', 'priority', 'progress', 'start_date', 'target_date', 'organization'], json: [], shareFlag: PERMISSIONS.CREATE_SHARED_WORK, memberReadable: true, orderBy: 't.updated_at DESC' },
  tasks: { fields: ['title', 'notes', 'status', 'priority', 'due_date', 'project_id', 'assignee_id'], json: [], shareFlag: PERMISSIONS.CREATE_SHARED_WORK, memberReadable: true, assignee: true, orderBy: 't.due_date IS NULL, t.due_date, t.created_at DESC' },
  goals: {
    fields: ['title', 'description', 'type', 'category', 'metric', 'current_value', 'target_value', 'unit_label', 'status', 'period_start', 'period_end', 'assignee_id',
      'metric_id', 'direction', 'baseline_value', 'aggregation', 'filters', 'measure_scope', 'completed_at'],
    json: ['filters'], shareFlag: PERMISSIONS.CREATE_SHARED_GOALS, memberReadable: true, assignee: true, orderBy: 't.period_end IS NULL, t.period_end, t.created_at DESC',
  },
  // What of a course an approved source's catalog verifies is the server's to work out (courses.ts), never these fields (ADR-0029).
  trainings: { fields: ['date', 'end_date', 'start_time', 'end_time', 'ongoing', 'title', 'type', 'hours', 'provider', 'status', 'notes', 'course_code', 'ceus'], json: ['course_verified'], shareFlag: PERMISSIONS.CREATE_SHARED_WORK, personal: true, orderBy: 't.date DESC, t.created_at DESC' },
  awards: { fields: ['period_start', 'date', 'name', 'type', 'status', 'recommending_official', 'approving_authority', 'citation', 'notes', 'submitted_at', 'approved_at', 'presented_at'], json: [], shareFlag: PERMISSIONS.COUNSEL, personal: true, orderBy: 't.date DESC, t.created_at DESC' },
  counselings: { fields: ['date', 'type', 'counselor_name', 'summary', 'strengths', 'improvements', 'goals_set', 'follow_up_date'], json: [], shareFlag: PERMISSIONS.COUNSEL, personal: true, counselor: true, orderBy: 't.date DESC, t.created_at DESC' },
  // A duty's length, conditions and score are the server's to work out (duties.ts), never these fields (ADR-0023).
  duties: {
    fields: ['duty_type_id', 'title', 'location', 'date', 'start_time', 'end_date', 'end_time', 'conditions', 'notes'],
    json: ['conditions', 'scoring_basis'], shareFlag: PERMISSIONS.COUNSEL, personal: true, orderBy: 't.date DESC, t.start_time DESC, t.created_at DESC',
  },
};

export const RECORD_TABLE_NAMES = Object.keys(TABLES) as RecordTable[];
export const isRecordTable = (name: string): name is RecordTable => Object.prototype.hasOwnProperty.call(TABLES, name);

export function hydrate<T extends Record<string, unknown>>(row: T | undefined, table: RecordTable): T | undefined {
  if (!row) return row;
  for (const key of TABLES[table].json) {
    if (typeof row[key] === 'string') {
      try { (row as Record<string, unknown>)[key] = JSON.parse(row[key] as string); } catch { (row as Record<string, unknown>)[key] = []; }
    }
  }
  return row;
}

export function activityFingerprint(userId: string, row: { date?: string | null; start_time?: string | null; title?: string | null; quantity?: number | null; dollar_amount?: number | null }): string {
  const parts = [userId, row.date || '', String(row.title || '').trim().toLowerCase().replace(/\s+/g, ' '), row.quantity ?? '', row.dollar_amount ?? ''];
  // Its start time tells apart two of the same title on one day, a day watch and a night watch (ADR-0018). An entry with
  // no time keeps the fingerprint it always had, so nothing written before 026 changes.
  if (row.start_time) parts.push(row.start_time);
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

/** An edited entry's new fingerprint, except that one drawn from a financial case or a draft keeps saying so (ADR-0015). */
const keptFingerprint = (userId: string, current: unknown, merged: Record<string, unknown>) =>
  isDrawnFromWork(current) ? String(current) : activityFingerprint(userId, merged as never);

/**
 * What a whole list keeps first when it is longer than its cap: the reader's own records, those assigned to them or
 * written by them as counselor. Of tasks, open work before done: first what the reader holds, then what they gave
 * someone, then the unit's. So Today and Work never lose the reader's own work behind their units' (ADR-0032 §1).
 */
function keptFirst(table: RecordTable, userId: string): { sql: string; params: unknown[] } {
  const spec = TABLES[table];
  const held = ['t.user_id = ?', ...(spec.assignee ? ['t.assignee_id = ?'] : []), ...(spec.counselor ? ['t.counselor_id = ?'] : [])];
  const mine = `(${held.join(' OR ')})`;
  const theirs = held.map(() => userId);
  if (table !== 'tasks') return { sql: `CASE WHEN ${mine} THEN 0 ELSE 1 END`, params: theirs };
  return {
    sql: `CASE WHEN t.status <> 'completed' THEN (CASE WHEN COALESCE(t.assignee_id, t.user_id) = ? THEN 0 WHEN ${mine} THEN 1 ELSE 2 END) WHEN ${mine} THEN 3 ELSE 4 END`,
    params: [userId, ...theirs, ...theirs],
  };
}

/**
 * The reader's recycle bin of a table, as SQL over `t`: only the owner sees their own deleted rows. A counseling not yet
 * final is its counselor's, deleted or not: it is in their bin, never in its Marine's (ADR-0027).
 */
export function binClause(table: RecordTable, userId: string): { clause: string; params: unknown[] } {
  return table === 'counselings'
    ? { clause: "((t.user_id = ? AND t.stage = 'final') OR (t.counselor_id = ? AND t.stage <> 'final'))", params: [userId, userId] }
    : { clause: 't.user_id = ?', params: [userId] };
}

/** A whole row of a record table, as SELECT * reads it. */
type Row = Record<string, unknown>;

/**
 * Rows of a list as a list gives them: JSON fields read back, and what each table shows beside its rows. The rows are
 * whole rows of `table`, so each table's are read as its stored row, and what its decoration adds is checked against the
 * row the API declares for that table (RecordRows).
 */
export function listedRows(ctx: AppContext, userId: string, table: RecordTable, rows: Row[], scope: Scope) {
  const hydrated = rows.map((r) => hydrate(r, table)!);
  if (table === 'counselings') return withCounselingDetail(ctx, userId, hydrated as CounselingRow[], scope) satisfies Array<RecordRows['counselings']>;
  if (table === 'tasks') return withTaskPeople(ctx, userId, hydrated as Array<Task & Row>) satisfies Array<RecordRows['tasks']>;
  if (table === 'awards') return withRecorderNames(ctx, userId, hydrated as Array<Award & Row>) satisfies Array<RecordRows['awards']>;
  if (table === 'duties') return withDutyNames(ctx, userId, hydrated as StoredDuty[], scope) satisfies Array<RecordRows['duties']>;
  if (table === 'trainings') return withCourseDetail(ctx, withEvidenceCounts(ctx, hydrated as Array<Training & Row>)) satisfies Array<RecordRows['trainings']>;
  return table === 'goals' ? withGoalProgress(ctx, hydrated as Array<Goal & Row>) satisfies Array<RecordRows['goals']> : hydrated as Array<RecordRows['activities' | 'projects'] & Row>;
}

type ListOptions = { unitId?: string | null; from?: string | null; to?: string | null; limit?: number; offset?: number; q?: string | null; deleted?: boolean; owner?: 'mine' | null; counted?: (shown: number, total: number) => void };

/** A table's rows as GET /records/:table lists them: each table's checked as that table's (listedRows). */
export function listRecords<T extends RecordTable>(ctx: AppContext, user: SessionUser, table: T, scope: Scope, opts?: ListOptions): Array<RecordRows[T]>;
export function listRecords(ctx: AppContext, user: SessionUser, table: RecordTable, scope: Scope, opts: ListOptions = {}): Array<RecordRows[RecordTable]> {
  const spec = TABLES[table];
  const readable = readableClause(ctx, scope, user.id, 't', { memberReadable: spec.memberReadable, counselor: spec.counselor, assignee: spec.assignee });
  const bin = binClause(table, user.id);
  const where = opts.deleted ? ['t.deleted_at IS NOT NULL', bin.clause] : [`t.deleted_at IS NULL`, readable.clause];
  const params = [...(opts.deleted ? bin.params : readable.params)];
  // Only the reader's own: Readiness reads nothing of anyone else's, so it audits nothing either.
  if (opts.owner === 'mine') { where.push('t.user_id = ?'); params.push(user.id); }
  if (opts.unitId) { where.push('t.unit_id = ?'); params.push(opts.unitId); }
  // A record with a timeframe is in the period when any day of it is (ADR-0018); a task by its due date, a counseling by its date.
  const period = recordPeriodClause(table, 't', opts.from, opts.to);
  if (period.params.length) { where.push(period.sql); params.push(...period.params); }
  const cap = ctx.config.limits.maxRecordsPerUser;
  // Whole and in bounds whatever was asked for: the database takes no fraction of a row.
  const limit = Math.trunc(Math.min(Math.max(Number(opts.limit) || cap, 1), cap));
  const offset = Math.trunc(Math.min(Math.max(Number(opts.offset) || 0, 0), Number.MAX_SAFE_INTEGER));
  const paged = Boolean(Number(opts.limit) || Number(opts.offset));
  // A page is a page of the table's order. A whole list longer than its cap keeps the reader's own first, and is still
  // given in the table's order; how many there were is told (X-Vantage-Rows), so nothing is cut without a word.
  const keep = keptFirst(table, user.id);
  const rows = (paged || opts.deleted
    ? ctx.db.prepare(`SELECT t.* FROM ${table} t WHERE ${where.join(' AND ')} ORDER BY ${spec.orderBy} LIMIT ? OFFSET ?`).all(...params, limit, offset)
    : ctx.db.prepare(`SELECT t.* FROM ${table} t WHERE t.id IN (SELECT t.id FROM ${table} t WHERE ${where.join(' AND ')} ORDER BY ${keep.sql}, ${spec.orderBy} LIMIT ?) ORDER BY ${spec.orderBy}`).all(...params, ...keep.params, limit)) as Array<Record<string, unknown>>;
  if (opts.counted && rows.length === limit) {
    const total = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} t WHERE ${where.join(' AND ')}`).get(...params) as { n: number }).n;
    if (total > offset + rows.length) opts.counted(rows.length, total);
  }
  return listedRows(ctx, user.id, table, rows, scope);
}

/**
 * How many files of evidence each training holds (ADR-0025), so a list says which courses are backed by a certificate
 * without opening each one. A count only, for rows the reader may already read: the files are listed and opened by the
 * routes that decide that again. One lookup for the page, however many trainings are on it.
 */
export function withEvidenceCounts<T extends Record<string, unknown>>(ctx: AppContext, rows: T[]): Array<T & { evidence_count: number }> {
  if (!rows.length) return rows as Array<T & { evidence_count: number }>;
  const counts = new Map((ctx.db.prepare(`SELECT record_id, COUNT(*) AS n FROM attachments WHERE record_table = 'trainings' AND deleted_at IS NULL AND record_id IN (SELECT value FROM json_each(?)) GROUP BY record_id`)
    .all(JSON.stringify(rows.map((r) => String(r.id)))) as Array<{ record_id: string; n: number }>).map((c) => [c.record_id, c.n]));
  return rows.map((r) => ({ ...r, evidence_count: counts.get(String(r.id)) ?? 0 }));
}

/**
 * Who entered an award for the Marine it is about, for anyone reading it but its recorder (ADR-0015). Not on an award a
 * retention schedule has anonymized: its recommending official is gone, and the recorder's name would put it back.
 */
export const isAnonymizedAward = (r: Record<string, unknown>) => r.citation === REDACTED || r.recommending_official === REDACTED;
export function withRecorderNames<T extends Row>(ctx: AppContext, viewerId: string, rows: T[]): Array<T & { recorder_name?: string }> {
  const named = (r: Record<string, unknown>) => recordedByOther(r as unknown as RecordRow) && r.recorded_by !== viewerId && !isAnonymizedAward(r);
  const ids = [...new Set(rows.filter(named).map((r) => String(r.recorded_by)))];
  if (!ids.length) return rows;
  const names = new Map((ctx.db.prepare(
    `SELECT u.id, u.last_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (${ids.map(() => '?').join(',')})`
  ).all(...ids) as Array<{ id: string; last_name: string; abbr: string | null }>).map((u) => [u.id, `${u.abbr ? `${u.abbr} ` : ''}${u.last_name}`]));
  return rows.map((r) => (named(r) && names.has(String(r.recorded_by)) ? { ...r, recorder_name: names.get(String(r.recorded_by)) } : r));
}

/**
 * Who set a task and who holds it, for someone who can read the task but not the roster (a Marine sees "from SSgt
 * Diaz", not an id). Only the two people on a row the viewer may already read; the viewer's own name is left off.
 */
function withTaskPeople(ctx: AppContext, viewerId: string, rows: Task[]): Task[] {
  const ids = [...new Set(rows.flatMap((r) => [r.user_id, r.assignee_id]).filter((id): id is string => typeof id === 'string' && id !== viewerId))];
  if (!ids.length) return rows;
  const names = new Map((ctx.db.prepare(
    `SELECT u.id, u.last_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (${ids.map(() => '?').join(',')})`
  ).all(...ids) as Array<{ id: string; last_name: string; abbr: string | null }>).map((u) => [u.id, `${u.abbr ? `${u.abbr} ` : ''}${u.last_name}`]));
  return rows.map((r) => ({
    ...r,
    ...(r.user_id !== viewerId && names.has(String(r.user_id)) ? { owner_name: names.get(String(r.user_id)) } : {}),
    ...(r.assignee_id && r.assignee_id !== viewerId && names.has(String(r.assignee_id)) ? { assignee_name: names.get(String(r.assignee_id)) } : {}),
  }));
}

/** A goal as withGoalProgress gives it back: its filters parsed, whether they came as stored (JSON) or parsed already. */
type WithParsedFilters<T> = { [K in keyof T]: K extends 'filters' ? Goal['filters'] : T[K] };

export function withGoalProgress<T extends Record<string, unknown>>(ctx: AppContext, goals: T[]): Array<WithParsedFilters<T>> {
  return withTypedProgress(ctx, goals as never) as unknown as Array<WithParsedFilters<T>>;
}

/**
 * A record as its writer gets it back: as a read of it gives it, with a goal's progress and a duty's names. The table is
 * chosen when the request comes in, so its row is read as a whole row of no fixed type; each table's is read as its
 * stored row and checked against the row the API declares for it, as a list of it is (listedRows).
 */
function readBack<T extends RecordTable>(ctx: AppContext, table: T, id: string, viewerId: string): RecordRows[T];
function readBack(ctx: AppContext, table: RecordTable, id: string, viewerId: string): RecordRows[RecordTable] {
  const row = getRecord(ctx, table, id)!;
  return table === 'goals' ? withGoalProgress(ctx, [row as Goal & Row])[0] satisfies RecordRows['goals'] : table === 'duties' ? withDutyNames(ctx, viewerId, [row as StoredDuty])[0] satisfies RecordRows['duties']
    : table === 'counselings' ? withCounselingDetail(ctx, viewerId, [row as CounselingRow])[0] satisfies RecordRows['counselings']
    : table === 'trainings' ? withCourseDetail(ctx, withEvidenceCounts(ctx, [row as Training & Row]))[0] satisfies RecordRows['trainings'] : row as RecordRows['activities' | 'projects' | 'tasks' | 'awards'] & Row;
}

export function getRecord(ctx: AppContext, table: RecordTable, id: string, { includeDeleted = false } = {}) {
  const row = ctx.db.prepare(`SELECT * FROM ${table} WHERE id = ?${includeDeleted ? '' : ' AND deleted_at IS NULL'}`).get(id) as (RecordRow & Record<string, unknown>) | undefined;
  return hydrate(row, table);
}

/**
 * Why this account may not add `additional` more records, if it may not: its own record limit (`record_quota`), or the
 * database at its safety threshold (`database_capacity`), measured as every refusal and the console measure it
 * (databaseSize, ADR-0042).
 */
export function capacityProblem(ctx: AppContext, userId: string, additional = 1): { message: string; code: 'record_quota' | 'database_capacity' } | null {
  const total = RECORD_TABLE_NAMES.reduce((sum, t) => sum + (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`).get(userId) as { n: number }).n, 0);
  if (total + additional > ctx.config.limits.maxRecordsPerUser) return { message: `This account has reached its ${ctx.config.limits.maxRecordsPerUser.toLocaleString()}-record limit. Contact Vantage support if you need more.`, code: 'record_quota' };
  if (databaseRoom(ctx.db, ctx.config.limits.maxDatabaseBytes) <= 0) return { message: 'The database has reached its configured safety threshold. New records are paused to preserve recovery headroom.', code: 'database_capacity' };
  return null;
}

function assigneeProblem(ctx: AppContext, scope: Scope, userId: string, assigneeId: string | null | undefined, unitId: string | null): string | null {
  if (!assigneeId || assigneeId === userId) return null;
  const target = ctx.db.prepare('SELECT id, active FROM users WHERE id = ?').get(assigneeId) as { id: string; active: number } | undefined;
  if (!target) return 'No such Marine.';
  if (!target.active) return 'That account is deactivated.';
  if (!unitId) return 'Assign a unit before assigning another Marine.';
  const targetScope = scopeFor(ctx, { id: assigneeId });
  if (!isMember(targetScope, unitId)) return 'That Marine is not a member of that unit.';
  if (!can(scope, PERMISSIONS.CREATE_SHARED_WORK, unitId) && !can(scope, PERMISSIONS.CREATE_SHARED_GOALS, unitId)) return 'You cannot assign work in that unit.';
  return null;
}

/**
 * An entry's project link, checked whenever it is set or the entry moves: a new link must be to a project the author
 * can file under, and a kept link must not end up pointing into another Unit Instance (ADR-0008).
 */
function checkProjectLink(ctx: AppContext, scope: Scope, userId: string, table: RecordTable, projectId: string | null, previous: string | null, unitId: string | null, moved: boolean) {
  if (!TABLES[table].fields.includes('project_id') || !projectId) return;
  if (projectId !== previous) { assertFileableProject(ctx, scope, userId, projectId, unitId); return; }
  if (!moved) return;
  const project = ctx.db.prepare('SELECT unit_id FROM projects WHERE id = ?').get(projectId) as { unit_id: string | null } | undefined;
  assertSameInstance(ctx, project?.unit_id, unitId, 'This entry is filed under a project in another Unit Instance. Take it off the project before moving it.');
}

/**
 * Where somebody other than its owner may re-place a record (ADR-0008): inside the Unit Instance it sits in, and never
 * out of every unit, which would be a way across in two steps. One already in no unit goes only where its Marine serves.
 */
function assertReplaceableByOther(ctx: AppContext, row: RecordRow, unitId: string | null) {
  if (!unitId) {
    if (row.unit_id) throw forbidden('Only the Marine this record belongs to can take it out of its unit.', 'scope_owner_only');
    return;
  }
  if (row.unit_id) return assertSameInstance(ctx, row.unit_id, unitId, 'Only the Marine this record belongs to can move it into another Unit Instance.');
  if (!scopeFor(ctx, { id: row.user_id }).unitIds.some((u) => sameInstance(ctx, u, unitId))) throw forbidden('This record can be placed only in a Unit Instance its Marine serves in.', 'cross_instance');
}

/**
 * Whether putting a record from one unit into another may take it out of a Unit Instance (ADR-0008). A record in no unit
 * may have left one to get there, unless the service holds only one.
 */
export function mayLeaveInstance(ctx: AppContext, from: string | null, to: string | null): to is string {
  if (!to || to === from) return false;
  if (from) return !sameInstance(ctx, from, to);
  return (ctx.db.prepare('SELECT COUNT(*) AS n FROM organizations').get() as { n: number }).n > 1;
}

/**
 * What a record would carry with it out of its Unit Instance (ADR-0008): other people's comments, answers and
 * attachments, and for a project, the work filed under it. None of that leaves the instance it was written in, even
 * with its owner. Each is judged by the unit it was added in; one added where there was no unit, by whether its author
 * serves there.
 */
export function assertCarriesNothingAcross(ctx: AppContext, table: RecordTable, row: RecordRow, unitId: string) {
  const servesThere = (userId: string) => scopeFor(ctx, { id: userId }).unitIds.some((u) => sameInstance(ctx, u, unitId));
  const crosses = (added: { who: string; unit_id: string | null }) => (added.unit_id ? !sameInstance(ctx, added.unit_id, unitId) : !servesThere(added.who));
  // A request someone else answered carries their verdict, with or without a note of theirs: it is theirs, in the unit
  // it was asked in. One its asker withdrew is only the asker's words, and goes with the record (ADR-0031).
  const added = ctx.db.prepare(`SELECT author_id AS who, unit_id FROM comments WHERE record_table = ? AND record_id = ? AND author_id <> ? AND deleted_at IS NULL
                                UNION SELECT closed_by, unit_id FROM comments WHERE record_table = ? AND record_id = ? AND state IN ('answered', 'looks_right', 'needs_changes')
                                  AND closed_by IS NOT NULL AND closed_by <> ? AND deleted_at IS NULL
                                UNION SELECT uploaded_by, unit_id FROM attachments WHERE record_table = ? AND record_id = ? AND uploaded_by <> ? AND deleted_at IS NULL`)
    .all(table, row.id, row.user_id, table, row.id, row.user_id, table, row.id, row.user_id) as Array<{ who: string; unit_id: string | null }>;
  if (added.some(crosses)) {
    throw forbidden('Other people commented on this record, answered a request on it or attached files to it in another Unit Instance, so it stays there. Start a new entry for what is yours instead.', 'cross_instance');
  }
  // A question or review its Marine asked of someone there is still waiting on them there (ADR-0031): it does not follow.
  const asking = ctx.db.prepare(`SELECT 1 FROM comments WHERE record_table = ? AND record_id = ? AND state = 'open' AND addressee_id IS NOT NULL AND addressee_id <> ? AND deleted_at IS NULL LIMIT 1`)
    .get(table, row.id, row.user_id);
  if (asking) {
    throw forbidden('A question or review request on this record is still open with someone in its Unit Instance. Withdraw it first, or wait for their answer.', 'cross_instance');
  }
  // A duty's review history is its reviewers' words in the Unit Instance that reviewed it (ADR-0024): it stays there,
  // and the duty with it. The database refuses the same move (duties_reviews_same_org).
  if (table === 'duties' && ctx.db.prepare('SELECT 1 FROM duty_reviews WHERE duty_id = ? LIMIT 1').get(row.id)) {
    throw forbidden('This duty has been reviewed in its Unit Instance, so it stays there. Record the duty again in the other one.', 'cross_instance');
  }
  // A counseling's amendment history is its amenders' words in the Unit Instance it was amended in (ADR-0027): it stays
  // there, and the counseling with it. The database refuses the same move (counselings_revisions_same_org).
  if (table === 'counselings' && ctx.db.prepare('SELECT 1 FROM counseling_revisions WHERE counseling_id = ? LIMIT 1').get(row.id)) {
    throw forbidden('This counseling has been amended in its Unit Instance, so it stays there.', 'cross_instance');
  }
  if (table !== 'projects') return;
  // Work filed under a project goes only where it already is. The owner's own unplaced work belongs to no instance;
  // anyone else's is theirs, and stays out of an instance they do not serve in.
  for (const [child, owner] of [['activities', 'user_id'], ['tasks', 'user_id'], ['work_items', 'owner_id']]) {
    const filed = ctx.db.prepare(`SELECT DISTINCT ${owner} AS who, unit_id FROM ${child} WHERE project_id = ? AND (unit_id IS NOT NULL OR ${owner} <> ?)`)
      .all(row.id, row.user_id) as Array<{ who: string; unit_id: string | null }>;
    if (filed.some(crosses)) throw forbidden('Work from another Unit Instance is filed under this project, so it cannot move there.', 'cross_instance');
  }
}

/**
 * A record's files go where it goes. Where Vantage has turned attachments off for a Unit Instance (ADR-0014) nothing new
 * is added there, and a record that holds files does not arrive there either: otherwise the same files reach it by
 * being attached in another instance, or to an entry in no unit, and moved in with their record. What was already in
 * that instance stays readable and moves about inside it, and a record without files goes as before. Judged by the
 * unit it sits in, so an entry taken out of every unit first arrives no differently.
 */
export function assertFilesMayFollow(ctx: AppContext, table: string, row: { id: string; unit_id: string | null }, toUnitId: string | null) {
  const to = orgOfUnit(ctx, toUnitId);
  if (!to || to === orgOfUnit(ctx, row.unit_id) || !isWithheld(ctx, to, 'attachments')) return;
  if (!ctx.db.prepare('SELECT 1 FROM attachments WHERE record_table = ? AND record_id = ? AND deleted_at IS NULL LIMIT 1').get(table, row.id)) return;
  throw forbidden('Vantage has turned file attachments off for that Unit Instance, and this entry holds files. Remove its files first, or keep it where it is.', 'feature_withheld');
}

/**
 * Whether the caller may put their record, or one they re-place, in this unit with this visibility: by the table's share
 * permission, and one's own duty only in a unit one serves in (ADR-0023 §4), so create, edit and an import's undo agree.
 */
function placeable(scope: Scope, table: RecordTable, visibility: string, unitId: string | null): boolean {
  if (table === 'duties') return canPlaceOwnDuty(scope, unitId);
  return canPlace(scope, visibility, unitId, TABLES[table].shareFlag, Boolean(TABLES[table].personal));
}
const placementRefused = (table: RecordTable) => forbidden(table === 'duties' ? 'Record your own duty in a unit you serve in.' : 'You cannot place a record in that unit.');

/**
 * Whether its owner may put a record back where it was, its assignee with it (an import's undo, ADR-0019): the checks an
 * edit that re-places it takes, so an undo never carries what others added in one Unit Instance into another, nor puts a
 * record where its owner may not place it now. Throws the refusal the edit would.
 */
export function assertRestorable(ctx: AppContext, scope: Scope, user: SessionUser, table: RecordTable, row: RecordRow & Record<string, unknown>, back: { visibility: string; unitId: string | null; assigneeId: string | null; measureScope: unknown }) {
  const spec = TABLES[table];
  const moved = back.unitId !== row.unit_id || back.visibility !== row.visibility;
  if (moved) {
    if (mayLeaveInstance(ctx, row.unit_id, back.unitId)) assertCarriesNothingAcross(ctx, table, row, back.unitId);
    assertFilesMayFollow(ctx, table, row, back.unitId);
    if (back.visibility === 'unit' && !back.unitId) throw badRequest('Choose a unit before sharing this record.');
    if (back.unitId && back.unitId !== row.unit_id && !ctx.db.prepare('SELECT 1 FROM units WHERE id = ? AND active = 1').get(back.unitId)) throw badRequest('No such unit.');
    if (!placeable(scope, table, back.visibility, back.unitId)) throw placementRefused(table);
    const project = (row.project_id as string | null | undefined) ?? null;
    checkProjectLink(ctx, scope, user.id, table, project, project, back.unitId, true);
  }
  if (table === 'goals' && back.measureScope === 'unit' && (moved || row.measure_scope !== 'unit')) unitMeasureAllowed(scope, back.unitId);
  if (spec.assignee && (moved || back.assigneeId !== (row.assignee_id ?? null))) {
    const problem = assigneeProblem(ctx, scope, user.id, back.assigneeId, back.unitId);
    if (problem) throw badRequest(problem);
  }
}

/**
 * The trail of an edit: where the record now sits, and when it crossed from one Unit Instance into another, where it
 * left as well. Each instance's trail says what crossed its edge without naming the other side (ADR-0008). A
 * counseling's edit is an amendment (ADR-0013): counseling_amended, naming the fields that changed (their names, never
 * their contents), so the trail shows that what a counseling said was revised after the fact.
 */
function auditEdit(ctx: AppContext, e: { actorId: string; table: RecordTable; id: string; subjectId: string | null; from: string | null; to: string | null; how: string; ip?: string; amended?: string[]; wasPrivate: boolean }) {
  const crossed = e.to !== e.from && Boolean(orgOfUnit(ctx, e.from)) && Boolean(e.to) && !sameInstance(ctx, e.from, e.to);
  const moved = e.to === e.from ? '' : crossed ? '; moved in from another Unit Instance' : `; moved from ${e.from ?? 'no unit'} to ${e.to ?? 'no unit'}`;
  const changed = e.amended ? `; changed: ${e.amended.join(', ') || 'nothing'}` : '';
  const amendment = Boolean(e.amended);
  audit(ctx, { actor_id: e.actorId, action: amendment ? 'counseling_amended' : 'edit', entity: e.table, entity_id: e.id, subject_id: e.subjectId, unit_id: e.to ?? e.from, detail: `${e.how}${changed}${moved}`, ip: e.ip });
  // The instance it left files it as the entry was there (ADR-0040), so one kept private there stays out of its unit's log.
  if (crossed) audit(ctx, { actor_id: e.actorId, action: amendment ? 'counseling_amended' : 'edit', entity: e.table, entity_id: e.id, subject_id: e.subjectId, unit_id: e.from, detail: `${e.how}${changed}; moved out to another Unit Instance`, ip: e.ip, privateEntry: e.wasPrivate });
}

function changedFields(spec: TableSpec, row: Record<string, unknown>, data: Record<string, unknown>, scopeChanged: boolean, finalUnit: string | null, finalVisibility: string): string[] {
  const same = (f: string) => (spec.json.includes(f) ? JSON.stringify(data[f] ?? []) === String(row[f] ?? '[]') : (data[f] ?? null) === (row[f] ?? null));
  const fields = spec.fields.filter((f) => data[f] !== undefined && !same(f));
  if (scopeChanged && finalVisibility !== row.visibility) fields.push('visibility');
  if (scopeChanged && finalUnit !== row.unit_id) fields.push('unit_id');
  return fields;
}

/**
 * How an import creates a record (ADR-0019): `importId` names it in the trail and leaves the record out of entry-quality
 * telemetry, which measures what people type, and out of the per-record capacity count, which the import makes once for
 * all it adds; `fingerprint` keeps an activity drawn from a financial case marked as one; `review` is the import's dry
 * run, rolled back, which writes no trail. `name` is what the request was sent under: sent again after a lost answer, it
 * is answered with the record it made (ADR-0026).
 */
export interface CreateOptions { importId?: string; fingerprint?: string; review?: boolean; /** Sent from a saved draft (ADR-0030). */ fromDraft?: boolean; name?: string | null }

/**
 * The note an assignment carries (ADR-0031), read from the body before its record's schema, which does not hold it. Only a
 * task or a goal takes one, and only when it is assigned to someone other than whoever assigns it.
 */
function assignmentNoteOf(table: RecordTable, body: unknown): string | null {
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).assignment_note : undefined;
  if (raw === undefined || raw === null || raw === '') return null;
  if (table !== 'tasks' && table !== 'goals') throw badRequest('Only a task or a goal carries an assignment note.', { fieldErrors: { assignment_note: 'Not taken here.' } });
  const result = assignmentNoteSchema.safeParse(raw);
  if (!result.success) throw badRequest(result.error.issues[0]?.message || 'Check the assignment note.', { fieldErrors: { assignment_note: result.error.issues[0]?.message || 'Check it.' } });
  return result.data || null;
}

const noAssignmentForNote = () => badRequest('A note goes with assigning this to someone else.', { fieldErrors: { assignment_note: 'Choose someone to assign it to first.' } });

/**
 * What a request sent again already made, for whoever may still read it. A record made and never changed since holds
 * what its request said, so one that says otherwise is another request under a used name. A counseling's form keeps its
 * name while its words are corrected, so there other words are never taken for the ones saved, whatever came after.
 */
function recordMadeBefore<T extends RecordTable>(ctx: AppContext, user: SessionUser, table: T, id: string, data: Record<string, unknown>, reqKey: object): RecordRows[T] | null {
  const row = getRecord(ctx, table, id, { includeDeleted: true });
  if (!row) return null;
  if (row.deleted_at) throw takenAway();
  readableRecord(ctx, user, table, id, reqKey);
  const spec = TABLES[table];
  const said: Record<string, unknown> = { ...data };
  // What createRecord settles itself, whatever was asked, is no difference: a duty's conditions and that it is shared, and
  // who a private task is for.
  if (table === 'duties') { delete said.conditions; delete said.visibility; }
  if (spec.assignee && row.visibility !== 'unit' && !row.assignee_id) delete said.assignee_id;
  // A character cut in half is stored as the sign for one that cannot be read, so words are compared as they are stored.
  const stored = (value: unknown) => (typeof value === 'string' ? Buffer.from(value).toString() : value);
  const differs = (field: string) => said[field] !== undefined && JSON.stringify(stored(said[field]) ?? (spec.json.includes(field) ? [] : null)) !== JSON.stringify(row[field] ?? null);
  const own = row.user_id === user.id;
  const other = spec.fields.some(differs) || (own ? differs('visibility') || (Boolean(said.unit_id) && differs('unit_id')) : false)
    || (said.user_id ?? user.id) !== row.user_id || (table === 'counselings' && !own && (said.stage ?? 'final') !== row.stage);
  if (other && (row.version === 1 || table === 'counselings')) throw conflict('The first try was saved and is in the list. This one differs from it. Save again only if you mean to add another.', 'idempotency_conflict');
  return readBack(ctx, table, id, user.id);
}

export function createRecord<T extends RecordTable>(ctx: AppContext, user: SessionUser, table: T, body: unknown, reqKey: object, ip?: string, opts: CreateOptions = {}): RecordRows[T] {
  const spec = TABLES[table];
  const assignmentNote = assignmentNoteOf(table, body);
  const data = parse(RECORD_SCHEMAS[table] as never, body) as Record<string, unknown>;
  // Looked for before anything that would refuse a second one: the first is there.
  const id = idFor(user.id, table, opts.name);
  const before = opts.name ? recordMadeBefore(ctx, user, table, id, data, reqKey) : null;
  if (before) return before;
  checkValueType(ctx, table, data);
  checkTimeframe(table, data, '', todayOf(ctx, user));
  const capacity = opts.importId ? null : capacityProblem(ctx, user.id);
  if (capacity) throw new HttpError(507, capacity.message, capacity.code);
  const scope = scopeFor(ctx, user, reqKey);

  let ownerId = user.id;
  let counselorId: string | null = null;
  let onBehalf = false;
  // A counseling a leader writes for a Marine starts where they say: a draft, shared with the Marine for review, or final,
  // as every counseling was before 035 (ADR-0027). A Marine's own notes are always final.
  const askedStage = table === 'counselings' ? (data.stage as 'draft' | 'review' | 'final' | undefined) : undefined;
  delete data.stage;
  if ((table === 'counselings' || table === 'awards' || table === 'duties') && data.user_id && data.user_id !== user.id) {
    const subject = String(data.user_id);
    const units = detailUnitsFor(ctx, scope, subject).filter((u) => can(scope, PERMISSIONS.COUNSEL, u));
    if (!units.length) throw forbidden(table === 'awards' ? 'You cannot recommend an award for that Marine.' : table === 'duties' ? 'You cannot record duty for that Marine.' : 'You cannot record a counseling for that Marine.');
    ownerId = subject;
    onBehalf = true;
    if (table === 'counselings') counselorId = user.id;
    else data.visibility = 'unit';
    if (!data.unit_id || !units.includes(String(data.unit_id))) data.unit_id = units[0];
  }
  delete data.user_id;

  // Duty is stood for a unit: it is shared with it, never a private note (ADR-0023).
  const visibility = table === 'duties' ? 'unit' : (data.visibility as string) || 'private';
  const unitId = (data.unit_id as string | null | undefined) || scope.homeUnitId || null;
  if (unitId && !ctx.db.prepare('SELECT 1 FROM units WHERE id = ? AND active = 1').get(unitId)) throw badRequest('No such unit.', { fieldErrors: { unit_id: 'No such unit.' } });
  if (table === 'duties' && !unitId) throw badRequest('Choose the unit this duty was stood for.', { fieldErrors: { unit_id: 'Required.' } });
  if (visibility === 'unit' && !unitId) throw badRequest('Choose a unit before sharing this record.', { fieldErrors: { unit_id: 'Required to share.' } });
  if (!onBehalf && !placeable(scope, table, visibility, unitId)) throw placementRefused(table);
  if (table === 'goals' && data.measure_scope === 'unit') unitMeasureAllowed(scope, unitId);
  if (spec.assignee && visibility !== 'unit' && data.assignee_id && data.assignee_id !== user.id) data.assignee_id = null;
  if (spec.assignee) {
    const problem = assigneeProblem(ctx, scope, user.id, data.assignee_id as string | null, unitId);
    if (problem) throw badRequest(problem, { fieldErrors: { assignee_id: problem } });
  }
  checkProjectLink(ctx, scope, user.id, table, (data.project_id as string | null | undefined) ?? null, null, unitId, false);
  if (table === 'duties') assertDutyWords(data);
  const derived = table === 'duties' ? dutyColumns(ctx, { ...data, unit_id: unitId }, { typeChanged: true }) : null;
  if (derived) data.conditions = derived.conditions;
  // An import leaves out a duty that is already here itself, unless its owner says to bring it in.
  if (derived && !opts.importId) assertDutyOnce(ctx, scope, user.id, { ...data, user_id: ownerId });
  // What of a course the catalogs verify, from what the training holds (ADR-0029).
  const course = table === 'trainings' ? courseColumns(ctx, data) : null;

  const cols = ['id', 'user_id', 'unit_id', 'visibility', 'created_at', 'updated_at'];
  const createdAt = now();
  const vals: unknown[] = [id, ownerId, unitId, visibility, createdAt, createdAt];
  const stage = table === 'counselings' && counselorId ? askedStage ?? 'final' : 'final';
  if (table === 'counselings') {
    cols.push('counselor_id', 'stage'); vals.push(counselorId, stage);
    if (counselorId && stage === 'final') {
      assertFinalizable(data.date);
      const stamp = finalizedColumns(ctx, { user_id: ownerId, unit_id: unitId, counselor_id: counselorId, counselor_name: data.counselor_name }, user.id, createdAt);
      cols.push('finalized_at', 'finalized_by', 'particulars'); vals.push(stamp.finalized_at, stamp.finalized_by, stamp.particulars);
    }
  }
  // An award keeps who entered it: its owner, or the leader recommending them (ADR-0015).
  if (table === 'awards') { cols.push('recorded_by'); vals.push(user.id); }
  if (table === 'activities') { cols.push('fingerprint'); vals.push(opts.fingerprint && isDrawnFromWork(opts.fingerprint) ? opts.fingerprint : activityFingerprint(ownerId, data as never)); }
  if (table === 'activities' && data.kind_confirmed) { cols.push('kind_confirmed_at'); vals.push(now()); }
  // A duty keeps who submitted it and when, and what the server worked out; it starts as submitted, for review.
  if (derived) {
    cols.push('recorded_by', 'submitted_at', 'approval_status');
    vals.push(user.id, now(), 'pending');
    for (const [k, v] of Object.entries(derived)) if (k !== 'conditions') { cols.push(k); vals.push(v); }
  }
  if (course) for (const [k, v] of Object.entries(course)) { cols.push(k); vals.push(v); }
  for (const f of spec.fields) {
    if (data[f] === undefined) continue;
    cols.push(f);
    vals.push(spec.json.includes(f) ? JSON.stringify(data[f] ?? []) : data[f]);
  }
  const assigned = spec.assignee && data.assignee_id && data.assignee_id !== user.id ? String(data.assignee_id) : null;
  if (assignmentNote && !assigned) throw noAssignmentForNote();
  try {
    // The record and the note its assignment carries are written together, or neither is.
    ctx.db.transaction(() => {
      ctx.db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
      if (assigned && assignmentNote) addAssignmentNote(ctx, user.id, table as 'tasks' | 'goals', id, unitId, assigned, assignmentNote);
    })();
  } catch (error) {
    if (table === 'activities' && String((error as Error).message).includes('UNIQUE')) throw conflict('An identical activity already exists for that date.', 'duplicate');
    throw error;
  }
  if (!opts.review) audit(ctx, { actor_id: user.id, action: 'create', entity: table, entity_id: id, subject_id: ownerId !== user.id ? ownerId : null, unit_id: unitId, detail: opts.importId ? `import ${opts.importId}` : table === 'counselings' && counselorId ? `counseling ${stage}` : opts.fromDraft ? 'from saved form' : undefined, ip });
  if (opts.importId) return readBack(ctx, table, id, user.id);
  if (table === 'goals') {
    record(ctx, 'goal.created', {
      typed: Boolean(data.metric_id),
      direction: String(data.direction || 'increase'),
      automatic: Boolean(data.metric_id) && data.metric !== 'manual',
    }, { id: user.id });
  }
  if (table === 'activities') {
    if (data.quantity == null && data.dollar_amount == null) record(ctx, 'quality.record_missing_measure', { missing: 'quantity' }, { id: user.id });
    else if (!data.result) record(ctx, 'quality.record_missing_measure', { missing: 'outcome' }, { id: user.id });
    else if (!data.eval_area) record(ctx, 'quality.record_missing_measure', { missing: 'area' }, { id: user.id });
    else if (data.quantity != null && !data.unit_label) record(ctx, 'quality.record_missing_measure', { missing: 'unit' }, { id: user.id });
  }
  // Each notice names its record, whose name is read when the notice is (ADR-0031): none of them holds what it says.
  if (table === 'awards' && onBehalf) {
    notify(ctx, ownerId, { kind: 'award', title: `${whoActs(user)} recommended you for an award`, actionUrl: `/career/awards?open=${id}`, dedupeKey: `award:${id}`, entity: 'awards', entityId: id, actorId: user.id });
  }
  if (table === 'duties' && onBehalf && !opts.review) {
    notify(ctx, ownerId, { kind: 'duty', title: `${whoActs(user)} recorded duty for you`, actionUrl: `/record/duty?open=${id}`, dedupeKey: `duty:${id}`, entity: 'duties', entityId: id, actorId: user.id });
  }
  // Its Marine is told once it is final, or shared with them to review; a draft is its counselor's alone.
  if (table === 'counselings' && counselorId && stage === 'final') tellFinal(ctx, user, ownerId, id);
  if (table === 'counselings' && counselorId && stage === 'review') {
    notify(ctx, ownerId, { kind: 'counseling', title: 'Counseling draft to review', message: `${user.first_name} ${user.last_name} shared a counseling draft with you. Read it and answer in its comments before it is final.`, actionUrl: `/career/counseling?open=${id}`, dedupeKey: `counseling:${id}:review:1`, entity: 'counselings', entityId: id, actorId: user.id });
  }
  if (assigned) tellAssigned(ctx, user, table, id, assigned, 1);
  return readBack(ctx, table, id, user.id);
}

/** A task or goal given to someone: told once for each time it is given to them, never silenced by an earlier one. */
function tellAssigned(ctx: AppContext, user: SessionUser, table: RecordTable, id: string, assigneeId: string, version: number) {
  notify(ctx, assigneeId, {
    kind: 'assignment', title: `${whoActs(user)} assigned you ${table === 'tasks' ? 'a task' : 'a goal'}`, actionUrl: `/records/${table}/${id}`,
    dedupeKey: `assignment:${table}:${id}:${assigneeId}:v${version}`, entity: table as 'tasks' | 'goals', entityId: id, actorId: user.id,
  });
}

export function updateRecord<T extends RecordTable>(ctx: AppContext, user: SessionUser, table: T, id: string, body: unknown, reqKey: object, ip?: string): RecordRows[T] {
  const spec = TABLES[table];
  const row = getRecord(ctx, table, id);
  if (!row) throw notFound('No such record.');
  const scope = scopeFor(ctx, user, reqKey);
  // A counseling not yet final is no such record to anyone who may not read it (ADR-0027).
  if (unfinalized(row) && !canRead(scope, user.id, row)) throw notFound('No such record.');
  if (table === 'duties' && canRead(scope, user.id, row)) assertDutyOpen(row, 'edit');
  const editable = mayEditRecord(ctx, scope, user.id, row);
  const assigneeOnly = !editable && isAssignee(scope, user.id, row);
  if (!editable && !assigneeOnly) throw editRefusal(ctx, scope, user.id, row, 'edit')!;
  const assignmentNote = assignmentNoteOf(table, body);
  const data = parse((RECORD_SCHEMAS[table] as unknown as { partial: () => never }).partial() as never, body) as Record<string, unknown>;
  if (assigneeOnly) {
    const allowed = new Set([...(ASSIGNEE_FIELDS[table] || []), 'version']);
    const blocked = Object.keys(data).filter((k) => data[k] !== undefined && !allowed.has(k));
    if (blocked.length) throw forbidden(`As the assignee you may update ${(ASSIGNEE_FIELDS[table] || []).join(' and ')}, not ${blocked.join(', ')}.`, 'assignee_fields_only');
  }
  checkValueType(ctx, table, data);
  if (changesTimeframe(table, row as Record<string, unknown>, data)) checkTimeframe(table, { ...row, ...data }, '', todayOf(ctx, user));

  const finalVisibility = (data.visibility as string | undefined) ?? row.visibility;
  const finalUnit = data.unit_id === undefined ? row.unit_id : ((data.unit_id as string | null) || null);
  const scopeChanged = finalUnit !== row.unit_id || finalVisibility !== row.visibility;
  if (scopeChanged && row.user_id !== user.id && row.counselor_id !== user.id) throw forbidden('A record manager may correct content but may not change another Marine’s disclosure scope.', 'scope_owner_only');
  // A counselor may re-place what they wrote, inside the Unit Instance it was written in. Only its owner takes it across.
  if (scopeChanged && row.user_id !== user.id) assertReplaceableByOther(ctx, row, finalUnit);
  if (mayLeaveInstance(ctx, row.unit_id, finalUnit)) assertCarriesNothingAcross(ctx, table, row, finalUnit);
  if (scopeChanged) assertFilesMayFollow(ctx, table, row, finalUnit);
  if (finalVisibility === 'unit' && !finalUnit) throw badRequest('Choose a unit before sharing this record.', { fieldErrors: { unit_id: 'Required to share.' } });
  if (finalUnit && finalUnit !== row.unit_id && !ctx.db.prepare('SELECT 1 FROM units WHERE id = ? AND active = 1').get(finalUnit)) throw badRequest('No such unit.', { fieldErrors: { unit_id: 'No such unit.' } });
  if (scopeChanged && !placeable(scope, table, finalVisibility, finalUnit)) throw placementRefused(table);
  if (table === 'goals' && (data.measure_scope ?? row.measure_scope) === 'unit' && ['measure_scope', 'unit_id', 'filters', 'metric_id'].some((k) => data[k] !== undefined)) unitMeasureAllowed(scope, finalUnit);
  if (spec.assignee && finalVisibility !== 'unit') { const who = (data.assignee_id as string | null | undefined) ?? (row.assignee_id as string | null); if (who && who !== user.id) data.assignee_id = null; }
  if (spec.assignee && (data.assignee_id !== undefined || scopeChanged)) {
    const problem = assigneeProblem(ctx, scope, user.id, (data.assignee_id as string | null | undefined) ?? (row.assignee_id as string | null), finalUnit);
    if (problem) throw badRequest(problem, { fieldErrors: { assignee_id: problem } });
  }
  const keptProject = (row as Record<string, unknown>).project_id as string | null | undefined ?? null;
  checkProjectLink(ctx, scope, user.id, table, data.project_id === undefined ? keptProject : ((data.project_id as string | null) || null), keptProject, finalUnit, scopeChanged);
  // A duty is worked out again, and scored under the version in force on its (new) first day, when what it is scored by
  // changes; otherwise it keeps the score it has (ADR-0023).
  const given = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  if (table === 'duties') assertDutyWords(given);
  const rescored = table === 'duties' && (rescoresDuty(row as Record<string, unknown>, given) || scopeChanged);
  // While it waits, only whoever recorded a duty changes what it is scored by: a reviewer returns it first (ADR-0024 §3).
  if (rescored) assertRecordersToChange(row as Record<string, unknown>, user.id, 'rescore');
  const derived = rescored
    ? dutyColumns(ctx, { ...row, ...given, unit_id: finalUnit }, { typeChanged: given.duty_type_id !== undefined && given.duty_type_id !== row.duty_type_id })
    : null;
  // A returned duty held no place while it was returned, so any correction that sends it back asks again.
  if (table === 'duties' && (row.approval_status === 'returned' || (derived && becomesAnotherDuty(row as Record<string, unknown>, given)))) assertDutyOnce(ctx, scope, user.id, { ...row, ...given }, id);
  // Not scored again, its conditions are the ones it has: the same claims, beside the weekend and overnight its times give.
  if (derived) data.conditions = derived.conditions;
  else if (table === 'duties') delete data.conditions;
  // A course is checked against the catalogs again when what it is checked by changes (ADR-0029); otherwise what was
  // verified, and when, stays.
  const course = table === 'trainings' && rechecksCourse(row as Record<string, unknown>, data) ? courseColumns(ctx, { ...row, ...given }) : null;

  const sets = ['updated_at = ?', 'version = version + 1'];
  const vals: unknown[] = [now()];
  if (scopeChanged) { sets.push('visibility = ?', 'unit_id = ?'); vals.push(finalVisibility, finalUnit); }
  if (derived) for (const [k, v] of Object.entries(derived)) if (k !== 'conditions') { sets.push(`${k} = ?`); vals.push(v); }
  if (course) for (const [k, v] of Object.entries(course)) { sets.push(`${k} = ?`); vals.push(v); }
  for (const f of spec.fields) {
    if (data[f] === undefined) continue;
    sets.push(`${f} = ?`);
    vals.push(spec.json.includes(f) ? JSON.stringify(data[f] ?? []) : data[f]);
  }
  if (table === 'activities') {
    const merged = { ...row, ...data };
    sets.push('fingerprint = ?');
    vals.push(keptFingerprint(row.user_id, (row as Record<string, unknown>).fingerprint, merged));
  }
  // A returned duty that is corrected goes back for review with the correction (ADR-0024 §3): the same update sets it
  // waiting again, and its line of review history and audit entry are written with it or not at all.
  const resubmits = table === 'duties' && row.approval_status === 'returned';
  if (resubmits) { sets.push(...RESUBMIT_SETS); vals.push(vals[0]); }
  const expected = data.version as number | undefined;
  // The newer version, as a read of it gives it: a training with what it says was verified, so a form loaded from it keeps that.
  const newest = () => (table === 'trainings' ? withCourseDetail(ctx, [getRecord(ctx, table, id)!])[0] : getRecord(ctx, table, id));
  let result;
  let tellReviewer: (() => void) | null = null;
  // Who it goes to now, when that changed and is not the person changing it: told, with the note the change carries.
  const reassigned = spec.assignee && data.assignee_id !== undefined && (data.assignee_id || null) !== (row.assignee_id ?? null);
  const newAssignee = reassigned && data.assignee_id && data.assignee_id !== user.id ? String(data.assignee_id) : null;
  if (assignmentNote && !newAssignee) throw noAssignmentForNote();
  const wasPrivate = privateEntry(ctx, table, id);
  try {
    ctx.db.transaction(() => {
      if (expected !== undefined) {
        result = ctx.db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ? AND version = ?${resubmits ? " AND approval_status = 'returned'" : ''}`).run(...vals, id, expected);
        if (result.changes === 0) throw conflict('This record changed while you were editing it. Reload to see the latest version.', 'stale', { current: newest() });
      } else {
        const changed = ctx.db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?${resubmits ? " AND approval_status = 'returned'" : ''}`).run(...vals, id).changes;
        if (resubmits && !changed) throw conflict('This record changed while you were editing it. Reload to see the latest version.', 'stale', { current: newest() });
      }
      // Written once the record is where it is going, so a note said on a task moved to another unit is said there.
      if (newAssignee && assignmentNote) addAssignmentNote(ctx, user.id, table as 'tasks' | 'goals', id, finalUnit, newAssignee, assignmentNote);
      if (resubmits) tellReviewer = resubmittedByCorrection(ctx, user, row, finalUnit as string, String(vals[0]), ip);
    })();
  } catch (error) {
    if (table === 'activities' && String((error as Error).message).includes('UNIQUE')) throw conflict('An identical activity already exists for that date.', 'duplicate');
    throw error;
  }
  (tellReviewer as (() => void) | null)?.();
  const amended = table === 'counselings' ? changedFields(spec, row as Record<string, unknown>, data, scopeChanged, finalUnit, finalVisibility) : undefined;
  auditEdit(ctx, { actorId: user.id, table, id, subjectId: row.user_id !== user.id ? row.user_id : null, from: row.unit_id, to: finalUnit, how: row.user_id === user.id ? 'author edit' : row.counselor_id === user.id ? 'counselor edit' : recordedByOther(row) && row.recorded_by === user.id ? 'recorder edit' : 'manager edit', ip, amended, wasPrivate });
  const after = getRecord(ctx, table, id) as (RecordRow & Record<string, unknown>) | undefined;
  const version = Number(after?.version ?? 0);
  if (newAssignee) tellAssigned(ctx, user, table, id, newAssignee, version);
  // Whoever it was given to before hears that it moved, with no record named: it may no longer be theirs to open.
  if (reassigned && row.assignee_id && row.assignee_id !== user.id && row.assignee_id !== row.user_id) {
    notify(ctx, String(row.assignee_id), { kind: 'work_moved', title: `${whoActs(user)} gave ${table === 'tasks' ? 'a task' : 'a goal'} you were assigned to someone else`, dedupeKey: `unassigned:${table}:${id}:${row.assignee_id}:v${version}`, actorId: user.id, orgId: orgOfUnit(ctx, finalUnit) });
  }
  if (table === 'tasks' && data.status === 'completed' && row.status !== 'completed') {
    notify(ctx, row.user_id, { kind: 'task_done', title: `${whoActs(user)} completed a task you set`, actionUrl: `/records/tasks/${id}`, dedupeKey: `task-done:${id}:v${version}`, entity: 'tasks', entityId: id, actorId: user.id });
  }
  if (table === 'awards' && data.status !== undefined && data.status !== row.status) {
    notify(ctx, row.user_id, { kind: 'award', title: `${whoActs(user)} marked your award ${String(data.status)}`, actionUrl: `/career/awards?open=${id}`, dedupeKey: `award:${id}:${String(data.status)}:v${version}`, entity: 'awards', entityId: id, actorId: user.id });
  }
  return readBack(ctx, table, id, user.id);
}

export function deleteRecord(ctx: AppContext, user: SessionUser, table: RecordTable, id: string, reqKey: object, ip?: string): OkId {
  const row = getRecord(ctx, table, id);
  if (!row) throw notFound('No such record.');
  const scope = scopeFor(ctx, user, reqKey);
  if (unfinalized(row) && !canRead(scope, user.id, row)) throw notFound('No such record.');
  if (table === 'duties' && canRead(scope, user.id, row)) assertDutyOpen(row, 'delete');
  const refused = editRefusal(ctx, scope, user.id, row, 'delete');
  if (refused) throw refused;
  // A duty not yet decided is binned by whoever recorded it; a reviewer rejects it, with a reason (ADR-0024 §3).
  if (table === 'duties') assertRecordersToChange(row as Record<string, unknown>, user.id, 'delete');
  let detail: string | undefined;
  ctx.db.transaction(() => {
    ctx.db.prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(now(), now(), id);
    // Nobody can answer a request on a record in the bin: its open requests close, and their notices are taken back.
    closeRequests(ctx, table, id, user.id);
    if (table === 'projects') {
      // A shared project's entry is in its unit's access log, which never tells of a private one (ADR-0040).
      const live = `project_id = ? AND deleted_at IS NULL${row.visibility === 'unit' ? " AND visibility = 'unit'" : ''}`;
      const tasks = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${live}`).get(id) as { n: number }).n;
      const acts = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM activities WHERE ${live}`).get(id) as { n: number }).n;
      detail = `${tasks} tasks, ${acts} activities still linked`;
    }
  })();
  audit(ctx, { actor_id: user.id, action: 'delete', entity: table, entity_id: id, subject_id: row.user_id !== user.id ? row.user_id : null, unit_id: row.unit_id, detail, ip });
  return { ok: true, id };
}

export function restoreRecord<T extends RecordTable>(ctx: AppContext, user: SessionUser, table: T, id: string, reqKey: object, ip?: string): RecordRows[T] {
  const row = getRecord(ctx, table, id, { includeDeleted: true });
  if (!row || !row.deleted_at) throw notFound('No such deleted record.');
  const scope = scopeFor(ctx, user, reqKey);
  if (unfinalized(row) && !canRead(scope, user.id, row)) throw notFound('No such deleted record.');
  const refused = editRefusal(ctx, scope, user.id, row, 'restore');
  if (refused) throw refused;
  if (table === 'activities' && row.fingerprint) {
    const twin = ctx.db.prepare('SELECT id, title, user_id, unit_id, visibility FROM activities WHERE user_id = ? AND fingerprint = ? AND deleted_at IS NULL AND id != ?').get(row.user_id, row.fingerprint, id) as (RecordRow & { id: string; title: string }) | undefined;
    // A leader may be restoring over an entry its Marine has not shared: which one it is, is not theirs to be told.
    if (twin && !canRead(scope, user.id, twin)) throw conflict('This Marine already has an identical live entry, so this one cannot be restored.', 'duplicate');
    if (twin) throw conflict(`An identical live entry already exists (“${twin.title}”). Delete that one first, or leave this copy to purge.`, 'duplicate', { duplicate_id: twin.id });
  }
  if (table === 'duties' && row.approval_status === 'pending') assertDutyOnce(ctx, scope, user.id, row as Record<string, unknown>, id);
  const deletedAt = String(row.deleted_at);
  // The route already refuses a name that is not a record table; said again here, where the name goes into the SQL.
  if (!RECORD_TABLE_NAMES.includes(table)) throw notFound('No such record type.');
  ctx.db.transaction(() => {
    ctx.db.prepare(`UPDATE ${table} SET deleted_at = NULL, updated_at = ? WHERE id = ?`).run(now(), id);
    // Leaving a unit takes the person off its tasks and goals, and one in the bin that day is no exception once it is back.
    if (row.assignee_id && row.unit_id && hasLeftUnit(ctx, row.assignee_id, row.unit_id)) {
      ctx.db.prepare(`UPDATE ${table} SET assignee_id = NULL, version = version + 1 WHERE id = ?`).run(id);
    }
    // Back as it was: the requests its deletion closed can be answered again, so they are open again.
    reopenRequests(ctx, table, id, deletedAt, user.id);
  })();
  audit(ctx, { actor_id: user.id, action: 'restore', entity: table, entity_id: id, subject_id: row.user_id !== user.id ? row.user_id : null, unit_id: row.unit_id, ip });
  return readBack(ctx, table, id, user.id);
}

export function readableRecord(ctx: AppContext, user: SessionUser, table: RecordTable, id: string, reqKey: object) {
  const row = getRecord(ctx, table, id, { includeDeleted: true });
  if (!row || (row.deleted_at && row.user_id !== user.id && !(unfinalized(row) && row.counselor_id === user.id))) throw notFound('No such record.');
  const scope = scopeFor(ctx, user, reqKey);
  // A counseling not yet final is no such record to anyone but its counselor, and its Marine once shared (ADR-0027).
  if (!canRead(scope, user.id, row)) throw unfinalized(row) ? notFound('No such record.') : forbidden('You cannot open that record.');
  return row;
}

export function importActivities(ctx: AppContext, user: SessionUser, rows: unknown[], reqKey: object, ip?: string): ActivityImportResult {
  if (!Array.isArray(rows) || !rows.length) throw badRequest('No rows to import.');
  if (rows.length > 1000) throw badRequest('Imports are limited to 1000 activities per request. Split the file and import in batches.');
  const scope = scopeFor(ctx, user, reqKey);
  const planned: Array<{ id?: string; exists: boolean; data: Record<string, unknown>; visibility: string; unitId: string | null }> = [];
  rows.forEach((raw, i) => {
    const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const { id, ...rest } = source;
    const result = RECORD_SCHEMAS.activities.safeParse(rest);
    if (!result.success) throw badRequest(`Row ${i + 1}: ${result.error.issues[0]?.message || 'invalid'} (${result.error.issues[0]?.path.join('.')})`, { row: i });
    const data = result.data as Record<string, unknown>;
    if (data.dollar_type && !valueType(String(data.dollar_type), ctx.runtime.metrics)) throw badRequest(`Row ${i + 1}: unknown value type “${String(data.dollar_type)}”. This instance uses: ${ctx.runtime.metrics.value_types.map((t) => t.key).join(', ')}.`, { row: i });
    const existing = typeof id === 'string' && id ? (ctx.db.prepare('SELECT * FROM activities WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, user.id) as (RecordRow & { project_id: string | null }) | undefined) : undefined;
    // A row that updates an entry is judged with the entry's other dates; one that adds an entry, on its own.
    const updates = existing && !existing.frozen_at;
    if (!updates || changesTimeframe('activities', existing as unknown as Record<string, unknown>, data)) checkTimeframe('activities', updates ? { ...existing, ...data } : data, `Row ${i + 1}: `, todayOf(ctx, user));
    const visibility = (data.visibility as string | undefined) ?? existing?.visibility ?? 'private';
    const unitId = data.unit_id !== undefined ? ((data.unit_id as string | null) || null) : existing ? existing.unit_id : (scope.homeUnitId ?? null);
    if (visibility === 'unit' && !unitId) throw badRequest(`Row ${i + 1}: shared activities need a unit.`, { row: i });
    if (!canPlace(scope, visibility, unitId, PERMISSIONS.CREATE_SHARED_WORK, true)) throw forbidden(`Row ${i + 1}: you cannot import into that unit.`);
    try {
      const kept = existing?.project_id ?? null;
      checkProjectLink(ctx, scope, user.id, 'activities', data.project_id === undefined ? kept : ((data.project_id as string | null) || null), kept, unitId, Boolean(existing) && (existing!.unit_id !== unitId || existing!.visibility !== visibility));
      // Re-placing one's own entry by import is the same move as editing it, and carries no more across (ADR-0008).
      if (existing && !existing.frozen_at && mayLeaveInstance(ctx, existing.unit_id, unitId)) assertCarriesNothingAcross(ctx, 'activities', existing, unitId);
      if (existing && !existing.frozen_at) assertFilesMayFollow(ctx, 'activities', existing, unitId);
    } catch (error) {
      if (error instanceof HttpError) throw new HttpError(error.status, `Row ${i + 1}: ${error.message}`, error.code, { row: i });
      throw error;
    }
    planned.push({ id: typeof id === 'string' && id ? id : undefined, exists: Boolean(existing), data, visibility, unitId });
  });
  const capacity = capacityProblem(ctx, user.id, planned.filter((p) => !p.exists).length);
  if (capacity) throw new HttpError(507, capacity.message, capacity.code);
  const spec = TABLES.activities;
  let created = 0; let updated = 0; const duplicates: number[] = [];
  // Rows that read like an award received or training completed are imported as activities, as asked, and counted, so
  // the person can move them to their own records from Activities (ADR-0015). Only rows that went in and will be offered
  // for a move: not a duplicate skipped, not an entry its owner has already kept as an activity. Semantic import belongs to the record import (ADR-0019).
  let elsewhere = 0;
  const offered = (row: Record<string, unknown>) => !row.kind_confirmed_at && !isDrawnFromWork(row.fingerprint) && Boolean(recordKindOf(kindText('activities', row)));
  ctx.db.transaction(() => {
    planned.forEach((p, i) => {
      if (p.id) {
        const existing = ctx.db.prepare('SELECT * FROM activities WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(p.id, user.id) as RecordRow | undefined;
        if (existing && !existing.frozen_at) {
          const sets = ['updated_at = ?', 'version = version + 1', 'fingerprint = ?', 'visibility = ?', 'unit_id = ?'];
          const merged = { ...existing, ...p.data } as Record<string, unknown>;
          const fingerprint = keptFingerprint(user.id, merged.fingerprint, merged);
          const vals: unknown[] = [now(), fingerprint, p.visibility, p.unitId];
          for (const f of spec.fields) { if (p.data[f] === undefined) continue; sets.push(`${f} = ?`); vals.push(spec.json.includes(f) ? JSON.stringify(p.data[f] ?? []) : p.data[f]); }
          try { ctx.db.prepare(`UPDATE activities SET ${sets.join(', ')} WHERE id = ?`).run(...vals, p.id); updated += 1; }
          catch (error) { if (String((error as Error).message).includes('UNIQUE')) { duplicates.push(i); return; } throw error; }
          if (offered({ ...merged, fingerprint })) elsewhere += 1;
          if (p.unitId !== existing.unit_id) auditEdit(ctx, { actorId: user.id, table: 'activities', id: p.id, subjectId: null, from: existing.unit_id, to: p.unitId, how: 'import', ip, wasPrivate: existing.visibility === 'private' });
          return;
        }
      }
      const id = newId();
      const cols = ['id', 'user_id', 'unit_id', 'visibility', 'fingerprint', 'created_at', 'updated_at'];
      const vals: unknown[] = [id, user.id, p.unitId, p.visibility, activityFingerprint(user.id, p.data as never), now(), now()];
      for (const f of spec.fields) { if (p.data[f] === undefined) continue; cols.push(f); vals.push(spec.json.includes(f) ? JSON.stringify(p.data[f] ?? []) : p.data[f]); }
      try { ctx.db.prepare(`INSERT INTO activities (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals); created += 1; }
      catch (error) { if (String((error as Error).message).includes('UNIQUE')) { duplicates.push(i); return; } throw error; }
      if (offered(p.data)) elsewhere += 1;
    });
  })();
  audit(ctx, { actor_id: user.id, action: 'import', entity: 'activities', detail: `${created} created, ${updated} updated, ${duplicates.length} duplicates skipped`, ip });
  return { created, updated, duplicates: duplicates.length, duplicateRows: duplicates, elsewhere };
}

/**
 * Destroy records for good, with what hangs off them: their attachments and comments go too, work history keeps its
 * entry without the link, and a draft that became the entry goes with it. Run inside the caller's transaction.
 */
export function destroyRecords(ctx: AppContext, table: RecordTable, ids: string[], holds?: HoldState): { records: number; attachments: number; comments: number } {
  if (!ids.length) return { records: 0, attachments: 0, comments: 0 };
  const list = JSON.stringify(ids);
  const each = 'IN (SELECT value FROM json_each(?))';
  destroyLineage(ctx, table, ids, holds);
  forgetImportSnapshots(ctx, table, ids);
  forgetImportedFiles(ctx, (ctx.db.prepare(`SELECT id FROM attachments WHERE record_table = ? AND record_id ${each}`).all(table, list) as Array<{ id: string }>).map((a) => a.id));
  const attachments = ctx.db.prepare(`DELETE FROM attachments WHERE record_table = ? AND record_id ${each}`).run(table, list).changes;
  const comments = ctx.db.prepare(`DELETE FROM comments WHERE record_table = ? AND record_id ${each}`).run(table, list).changes;
  // Its notices go too: nothing is left to open, and none of them names it again (ADR-0031).
  forgetNotices(ctx, table, ids);
  if (table === 'activities') {
    ctx.db.prepare(`UPDATE work_actions SET activity_id = NULL WHERE activity_id ${each}`).run(list);
    ctx.db.prepare(`DELETE FROM record_drafts WHERE activity_id ${each}`).run(list);
  }
  if (table === 'projects') for (const linked of ['tasks', 'activities', 'work_items']) ctx.db.prepare(`UPDATE ${linked} SET project_id = NULL WHERE project_id ${each}`).run(list);
  const records = ctx.db.prepare(`DELETE FROM ${table} WHERE id ${each}`).run(list).changes;
  return { records, attachments, comments };
}

interface LineageLink { id: string; user_id: string; from_table: string; from_id: string; to_table: string; to_id: string; kept_for_hold_at: string | null }

/** Every move chained to this record. A move removes the entry it starts from, so a chain of moves and undos ends in one record. */
function lineageChain(ctx: AppContext, table: string, id: string, seen: Set<string>): LineageLink[] {
  const linked = ctx.db.prepare('SELECT id, user_id, from_table, from_id, to_table, to_id, kept_for_hold_at FROM record_lineage WHERE (to_table = ? AND to_id = ?) OR (from_table = ? AND from_id = ?)');
  const chain = new Map<string, LineageLink>();
  let frontier: Array<[string, string]> = [[table, id]];
  while (frontier.length) {
    const next: Array<[string, string]> = [];
    for (const [t, i] of frontier) {
      if (seen.has(`${t}:${i}`)) continue;
      seen.add(`${t}:${i}`);
      for (const l of linked.all(t, i, t, i) as LineageLink[]) {
        if (chain.has(l.id)) continue;
        chain.set(l.id, l);
        next.push([l.from_table, l.from_id], [l.to_table, l.to_id]);
      }
    }
    frontier = next;
  }
  return [...chain.values()];
}

/** A legal hold keeps a chain whole: one over its person, over any record type the entry has been, or over the whole instance. */
const chainHeld = (holds: HoldState, chain: LineageLink[]) =>
  holds.instance || chain.some((l) => holds.users.has(l.user_id) || holds.types.has(l.from_table) || holds.types.has(l.to_table));

/**
 * Of these records, the ones whose lineage a legal hold keeps (destroyLineage below). What such an entry carries, its
 * files among it, stays with the lineage that is kept (ADR-0025).
 */
export function lineageHeld(ctx: AppContext, table: string, ids: string[], holds: HoldState): Set<string> {
  const held = new Set<string>();
  if (!isLineageTable(table)) return held;
  for (const id of ids) {
    const chain = lineageChain(ctx, table, id, new Set());
    if (chain.length && chainHeld(holds, chain)) held.add(id);
  }
  return held;
}

/**
 * The lineage of records being destroyed goes with them (ADR-0015): every move that led to one, each holding the entry
 * as it was before. The whole chain is that record's. A chain a legal hold covers stays, since it holds what the entry
 * said as a record of a held type, but only as evidence: it is marked kept for the hold, so nobody reads it back or
 * undoes a move from it, and it goes at the first recycle-bin purge after the hold is released (sweepLineage).
 * With no holds given, every open hold counts.
 */
export function destroyLineage(ctx: AppContext, table: string, ids: string[], holds: HoldState = holdState(ctx)): number {
  if (!isLineageTable(table)) return 0;
  const remove = ctx.db.prepare('DELETE FROM record_lineage WHERE id = ?');
  const keep = ctx.db.prepare('UPDATE record_lineage SET kept_for_hold_at = ? WHERE id = ? AND kept_for_hold_at IS NULL');
  const seen = new Set<string>();
  const at = now();
  let removed = 0;
  for (const id of ids) {
    const chain = lineageChain(ctx, table, id, seen);
    if (!chain.length) continue;
    if (chainHeld(holds, chain)) { for (const l of chain) keep.run(at, l.id); continue; }
    // An entry that was imported and has moved since is known to its import as it was then.
    for (const l of chain) { removed += remove.run(l.id).changes; forgetImportSnapshots(ctx, l.from_table, [l.from_id]); }
  }
  return removed;
}

/**
 * What is kept of an import once it has gone in (ADR-0019): its counts, its sheets and how they were read, and nothing that
 * any one record or file in it said. Its results, and what it wrote, are kept beside it for the undo.
 */
export function finishedImport(review: Partial<ImportReview>, plan: { rows?: unknown; scanned?: unknown }): { review: string; plan: string } {
  const { rows: _corrected, scanned: _paths, ...choices } = plan;
  void _corrected; void _paths;
  return {
    review: JSON.stringify({ ...review, rows: [], ...(review.attachments ? { attachments: { ...review.attachments, problems: [] } } : {}) }),
    plan: JSON.stringify(choices),
  };
}

/**
 * What an import says about a record goes when the record is destroyed or anonymized, as its lineage does: what its undo
 * would write back over it (the undo keeps such a record as it is, since nothing restores what disposition took), and who
 * the file said wrote it. An import that went in before its rows were left out still holds each one's title, date and
 * author, so every finished import of the record's owner is emptied of them, whether it wrote the record or only found it
 * there. Answers how many updates can no longer be written back.
 */
export function forgetImportSnapshots(ctx: AppContext, table: string, ids: string[]): number {
  if (!ids.length) return 0;
  const list = JSON.stringify(ids);
  const each = 'IN (SELECT value FROM json_each(?))';
  ctx.db.prepare(`UPDATE record_import_origins SET author = NULL WHERE author IS NOT NULL AND record_table = ? AND record_id ${each}`).run(table, list);
  const empty = ctx.db.prepare('UPDATE record_imports SET review = ?, plan = ? WHERE id = ?');
  for (const i of ctx.db.prepare(`SELECT id, review, plan FROM record_imports WHERE status IN ('imported', 'undone') AND review IS NOT NULL AND user_id IN (SELECT user_id FROM ${table} WHERE id ${each})`)
    .all(list) as Array<{ id: string; review: string; plan: string }>) {
    let kept = { review: '{}', plan: '{}' };
    try { kept = finishedImport(JSON.parse(i.review) as Partial<ImportReview>, JSON.parse(i.plan || '{}') as { rows?: unknown; scanned?: unknown }); } catch { /* unreadable, so nothing of it is kept */ }
    if (kept.review !== i.review || kept.plan !== i.plan) empty.run(kept.review, kept.plan, i.id);
  }
  return ctx.db.prepare(`UPDATE record_import_origins SET before = NULL WHERE record_table = ? AND action = 'updated' AND record_id ${each}`).run(table, list).changes;
}

/** A file an import brought in, once disposition takes it, is no longer named in where the import found it. */
export function forgetImportedFiles(ctx: AppContext, fileIds: string[]): void {
  if (fileIds.length) ctx.db.prepare("UPDATE record_import_origins SET source_ref = NULL WHERE record_table = 'attachments' AND record_id IN (SELECT value FROM json_each(?))").run(JSON.stringify(fileIds));
}

// The field anonymizing writes over first in each movable type (server/services/retention.ts).
const ANONYMIZED_BY: Record<LineageTable, string> = { activities: 'title', trainings: 'title', awards: 'citation', duties: 'title' };

/**
 * Lineage let go when nothing holds it any more: what a hold kept once its record was destroyed or anonymized, even if
 * the record has been written to since, and a chain with no record standing at any of its ends. Run by the
 * recycle-bin purge.
 */
export function sweepLineage(ctx: AppContext, holds: HoldState): number {
  const standing = new Map((Object.keys(ANONYMIZED_BY) as LineageTable[]).map((t) =>
    [t as string, ctx.db.prepare(`SELECT 1 FROM ${t} WHERE id = ? AND ${ANONYMIZED_BY[t]} IS NOT ?`)]));
  const stands = (t: string, id: string) => Boolean(standing.get(t)?.get(id, REDACTED));
  const remove = ctx.db.prepare('DELETE FROM record_lineage WHERE id = ?');
  const seen = new Set<string>();
  let removed = 0;
  for (const start of ctx.db.prepare('SELECT DISTINCT to_table, to_id FROM record_lineage').all() as Array<{ to_table: string; to_id: string }>) {
    const chain = lineageChain(ctx, start.to_table, start.to_id, seen);
    if (!chain.length || chainHeld(holds, chain)) continue;
    const orphaned = !chain.some((l) => stands(l.from_table, l.from_id) || stands(l.to_table, l.to_id));
    for (const l of chain) if (orphaned || l.kept_for_hold_at) { removed += remove.run(l.id).changes; forgetImportSnapshots(ctx, l.from_table, [l.from_id]); }
  }
  return removed;
}

export function purgeDeleted(ctx: AppContext, days = 30): { records: number; attachments: number; comments: number; held: number; blocked: boolean } {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  let records = 0; let attachments = 0; let comments = 0; let heldTotal = 0;
  const holds = holdState(ctx);
  if (holds.instance) {
    const waiting = RECORD_TABLE_NAMES.reduce((n, t) => n + (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE deleted_at IS NOT NULL AND deleted_at < ?`).get(cutoff) as { n: number }).n, 0);
    if (waiting) recordDispositionRun(ctx, { actorId: null, recordType: '(recycle bin)', disposition: 'destroy', eligible: waiting, acted: 0, held: waiting, detail: 'recycle-bin purge skipped: an instance-wide legal hold is open' });
    return { records: 0, attachments: 0, comments: 0, held: waiting, blocked: true };
  }
  const users = heldUsersClause(holds);
  ctx.db.transaction(() => {
    for (const table of RECORD_TABLE_NAMES) {
      const past = `deleted_at IS NOT NULL AND deleted_at < ?`;
      const kept = heldRecordsClause(holds, table);
      if (holds.types.has(table)) {
        const held = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${past}`).get(cutoff) as { n: number }).n;
        if (held) recordDispositionRun(ctx, { actorId: null, recordType: table, disposition: 'destroy', eligible: 0, acted: 0, held, detail: `recycle-bin purge (${days} days): a hold covers this record type` });
        heldTotal += held;
        continue;
      }
      const held = kept.params.length ? (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${past}${kept.onlySql}`).get(cutoff, ...kept.params) as { n: number }).n : 0;
      heldTotal += held;
      const gone = ctx.db.prepare(`SELECT id FROM ${table} WHERE ${past}${kept.sql}`).all(cutoff, ...kept.params) as Array<{ id: string }>;
      if (!gone.length) {
        if (held) recordDispositionRun(ctx, { actorId: null, recordType: table, disposition: 'destroy', eligible: 0, acted: 0, held, detail: `recycle-bin purge (${days} days): rows of people under hold, and rows they wrote on, kept` });
        continue;
      }
      const destroyed = destroyRecords(ctx, table, gone.map((r) => r.id), holds);
      const acted = destroyed.records;
      records += acted; attachments += destroyed.attachments; comments += destroyed.comments;
      recordDispositionRun(ctx, { actorId: null, recordType: table, disposition: 'destroy', eligible: gone.length, acted, held, detail: `recycle-bin purge: deleted more than ${days} days ago` });
    }
    const keep: string[] = [];
    const keepParams: string[] = [];
    for (const type of holds.types) { keep.push('record_table = ?'); keepParams.push(type); }
    if (users.params.length) {
      const list = users.params.map(() => '?').join(',');
      keep.push(`uploaded_by IN (${list})`); keepParams.push(...users.params);
      for (const table of RECORD_TABLE_NAMES) {
        const whole = heldWritingClause(holds, table);
        keep.push(`(record_table = '${table}' AND record_id IN (SELECT id FROM ${table} WHERE id IS NOT NULL${whole.onlySql}))`); keepParams.push(...whole.params);
      }
    }
    const guard = keep.length ? ` AND NOT (${keep.join(' OR ')})` : '';
    // A file taken off a record that stays goes here, so what its import says of where it was found goes here too (ADR-0019).
    forgetImportedFiles(ctx, (ctx.db.prepare(`SELECT id FROM attachments WHERE deleted_at IS NOT NULL AND deleted_at < ?${guard}`).all(cutoff, ...keepParams) as Array<{ id: string }>).map((a) => a.id));
    attachments += ctx.db.prepare(`DELETE FROM attachments WHERE deleted_at IS NOT NULL AND deleted_at < ?${guard}`).run(cutoff, ...keepParams).changes;
    // A comment its author or a moderator removed goes with the bin too (ADR-0031), unless a hold keeps it: a hold on its
    // author, on the Marine whose record it is on or whoever wrote that record, or on its record type.
    comments += ctx.db.prepare(`DELETE FROM comments WHERE deleted_at IS NOT NULL AND deleted_at < ? AND kind = 'comment'${guard.replace(/uploaded_by IN/g, 'author_id IN')}`)
      .run(cutoff, ...keepParams).changes;
    sweepLineage(ctx, holds);
  })();
  if (records || attachments || comments) audit(ctx, { actor_id: null, action: 'purge_deleted', entity: 'instance', detail: `${records} records, ${attachments} attachments, ${comments} comments older than ${days} days${heldTotal ? `; ${heldTotal} kept under hold` : ''}` });
  return { records, attachments, comments, held: heldTotal, blocked: false };
}
