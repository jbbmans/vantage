import type { AppContext, SessionUser } from '../context.ts';
import { documentName, documentNumber } from '../../shared/documentName.ts';
import { roundMoney } from '../../shared/money.ts';
import type { Scope } from '../authz/scope.ts';
import { can, PERMISSIONS, membersAcross } from '../authz/scope.ts';
import { readableClause } from '../authz/records.ts';
import { readableSubtree } from './dashboard.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { idFor, newId, now } from '../lib/ids.ts';
import { madeBefore } from './madeBefore.ts';
import { audit } from './audit.ts';
import { draftCount } from './drafts.ts';
import { NOT_CONTRIBUTION_KINDS, RESEARCH_KINDS, describeEvent, humanKey, type Stage } from '../../shared/caseModel.ts';
import { PROCEDURES, progress, stepObject, actedOn, midSentence } from '../../shared/procedures.ts';
import { capitalize, formatNumber } from '../../shared/metrics.ts';
import { CONTRIBUTION_DEFINITIONS, WORKLOAD_LIMITATIONS } from '../../shared/record.ts';
import { draftUpdateSchema } from '../../shared/recordSchemas.ts';
import { RESULT_MAX } from '../../shared/schemas.ts';
import { parse } from '../lib/http.ts';
import { eventsFor, eventsForEach, caseEventsOf, stageOf, procedureOf, type EventRow } from './cases.ts';
import { readable, type WorkItemRow } from './work.ts';
import { zonedDay, zonedDayBounds, zonedDateOf } from '../lib/clock.ts';
import { zoneOf } from '../lib/zone.ts';
import { checkRange } from '../lib/dateRange.ts';
import type { AssignedItem, ContributionCounts, WorkloadMember, WorkloadResponse } from '../../shared/caseView.ts';
import type {
  CareerOverview, CareerStep, ContributionPage, DraftFact, DraftFromWork, ProcedurePracticed, RecordDraft, RecordSummary, RecordWindow, SavedDraft,
} from '../../shared/api/record.ts';
import type { careerStepSchema } from '../../shared/recordSchemas.ts';
import type { z } from 'zod';

const RESEARCH = RESEARCH_KINDS.map((k) => `'${k}'`).join(',');
const BOOKKEEPING = NOT_CONTRIBUTION_KINDS.map((k) => `'${k}'`).join(',');
const OPEN = "('resolved','not_applicable')";

/** A run of local days, and the timezone whose days they are. */
export interface Window { from: string; to: string; timezone?: string }
/** The window's local days as UTC instants: events are stored in UTC, the window is days in the instance's timezone. */
const bounds = (timezone: string, w: Window) => zonedDayBounds(w.timezone || timezone, w.from, w.to);

const defaultWindow = (timezone: string, days: number): Window => ({ from: zonedDay(timezone, -(days - 1)), to: zonedDay(timezone) });

/** The window a request names, checked by the one rule (ADR-0038), or the last `days` days when it names none. */
export function parseWindow(timezone: string, query: Record<string, unknown>, days = 90): RecordWindow {
  const range = checkRange(query);
  return { ...(range ?? defaultWindow(timezone, days)), timezone };
}

/** The ids a statement is given as one JSON list. */
const LISTED = '(SELECT value FROM json_each(?))';
const SHARED = `EXISTS (SELECT 1 FROM work_items wi WHERE wi.id = e.work_item_id AND wi.unit_id IN ${LISTED} AND wi.visibility = 'unit' AND wi.deleted_at IS NULL)`;
const STANDING = 'NOT EXISTS (SELECT 1 FROM work_events s WHERE s.supersedes_id = e.id)';
/** A resolution is credited while it stands: the Undo of a close names the one it takes back. A later reopening does not. */
const RESOLVED = `e.kind = 'resolved' AND ${STANDING}`;
const NOT_UNDONE = `(e.kind <> 'resolved' OR ${STANDING})`;
const CURRENT_VERIFIED = `e.kind = 'verification' AND json_extract(e.body, '$.result') = 'verified' AND ${STANDING}
  AND NOT EXISTS (
    SELECT 1 FROM work_events l
     WHERE l.work_item_id = e.work_item_id AND l.kind = 'verification' AND l.id <> e.id
       AND json_extract(l.body, '$.check') = json_extract(e.body, '$.check')
       AND (l.occurred_at > e.occurred_at OR (l.occurred_at = e.occurred_at AND l.created_at > e.created_at))
       AND NOT EXISTS (SELECT 1 FROM work_events s2 WHERE s2.supersedes_id = l.id))`;

/** One check of one document, so a check read twice is one verified outcome. */
const CHECK_OF = `e.work_item_id || ':' || json_extract(e.body, '$.check')`;

export function contributionCounts(ctx: AppContext, userId: string, w: Window, unitId: string | string[] | null = null): ContributionCounts {
  const [lo, hi] = bounds(ctx.config.timezone, w);
  const units = unitId == null ? null : JSON.stringify(Array.isArray(unitId) ? unitId : [unitId]);
  const unitClause = units ? ` AND ${SHARED}` : '';
  const p = () => [userId, lo, hi, ...(units ? [units] : [])];
  const one = (sql: string) => (ctx.db.prepare(sql).get(...p()) as { n: number }).n;
  const from = 'FROM work_events e WHERE e.actor_id = ? AND e.occurred_at BETWEEN ? AND ?';
  return {
    documents_researched: one(`SELECT COUNT(DISTINCT e.work_item_id) AS n ${from}${unitClause} AND e.kind IN (${RESEARCH})`),
    research_actions: one(`SELECT COUNT(*) AS n ${from}${unitClause} AND e.kind IN (${RESEARCH})`),
    submitted_actions: one(`SELECT COUNT(*) AS n ${from}${unitClause} AND e.kind = 'action_submitted'`),
    verified_outcomes: one(`SELECT COUNT(DISTINCT ${CHECK_OF}) AS n ${from}${unitClause} AND ${CURRENT_VERIFIED}`),
    verification_actions: one(`SELECT COUNT(*) AS n ${from}${unitClause} AND e.kind = 'verification'`),
    resolved_work: one(`SELECT COUNT(DISTINCT e.work_item_id) AS n ${from}${unitClause} AND ${RESOLVED}`),
    handoffs: one(`SELECT COUNT(*) AS n ${from}${unitClause} AND e.kind = 'handed_off'`),
  };
}

const NOTHING_RECORDED: ContributionCounts = {
  documents_researched: 0, research_actions: 0, submitted_actions: 0, verified_outcomes: 0, verification_actions: 0, resolved_work: 0, handoffs: 0,
};

/**
 * What contributionCounts gives for each of `userIds`, and the last time each recorded anything, over work shared with
 * the units given: two statements however many people there are, so a unit's workload costs the same for five as for
 * three hundred. Someone with nothing in the window has zeros.
 */
function contributionCountsEach(ctx: AppContext, userIds: string[], w: Window, unitIds: string[]) {
  const [lo, hi] = bounds(ctx.config.timezone, w);
  const [who, units] = [JSON.stringify(userIds), JSON.stringify(unitIds)];
  const research = `e.kind IN (${RESEARCH})`;
  const counts = new Map((ctx.db.prepare(
    `SELECT e.actor_id AS id,
            COUNT(DISTINCT CASE WHEN ${research} THEN e.work_item_id END) AS documents_researched,
            COUNT(CASE WHEN ${research} THEN 1 END) AS research_actions,
            COUNT(CASE WHEN e.kind = 'action_submitted' THEN 1 END) AS submitted_actions,
            COUNT(DISTINCT CASE WHEN ${CURRENT_VERIFIED} THEN ${CHECK_OF} END) AS verified_outcomes,
            COUNT(CASE WHEN e.kind = 'verification' THEN 1 END) AS verification_actions,
            COUNT(DISTINCT CASE WHEN ${RESOLVED} THEN e.work_item_id END) AS resolved_work,
            COUNT(CASE WHEN e.kind = 'handed_off' THEN 1 END) AS handoffs
       FROM work_events e WHERE e.actor_id IN ${LISTED} AND e.occurred_at BETWEEN ? AND ? AND ${SHARED}
      GROUP BY e.actor_id`
  ).all(who, lo, hi, units) as Array<ContributionCounts & { id: string }>).map(({ id, ...n }) => [id, n]));
  const last = new Map((ctx.db.prepare(
    `SELECT e.actor_id AS id, MAX(e.occurred_at) AS at FROM work_events e WHERE e.actor_id IN ${LISTED} AND ${SHARED} GROUP BY e.actor_id`
  ).all(who, units) as Array<{ id: string; at: string }>).map((r) => [r.id, r.at]));
  return (userId: string) => ({ ...(counts.get(userId) ?? NOTHING_RECORDED), last_recorded_at: last.get(userId) ?? null });
}

/**
 * Case-history credit for the evaluation narrative: documents researched, outcomes verified and cases resolved in the
 * window, and the procedures they were worked under, most worked first. The same counts as the Record page. For a
 * leader's view, only work shared with the units given.
 */
export function caseworkFor(ctx: AppContext, userId: string, w: Window, unitId: string | string[] | null = null) {
  const c = contributionCounts(ctx, userId, w, unitId);
  const [lo, hi] = bounds(ctx.config.timezone, w);
  const units = unitId == null ? null : JSON.stringify(Array.isArray(unitId) ? unitId : [unitId]);
  const rows = ctx.db.prepare(
    `SELECT wi.procedure_key AS key, COUNT(DISTINCT e.work_item_id) AS n FROM work_events e JOIN work_items wi ON wi.id = e.work_item_id
      WHERE e.actor_id = ? AND e.occurred_at BETWEEN ? AND ?${units ? ` AND ${SHARED}` : ''} AND e.kind IN (${RESEARCH}) AND wi.procedure_key IS NOT NULL
      GROUP BY wi.procedure_key ORDER BY n DESC, wi.procedure_key`
  ).all(userId, lo, hi, ...(units ? [units] : [])) as Array<{ key: string; n: number }>;
  return {
    researched: c.documents_researched, verified: c.verified_outcomes, resolved: c.resolved_work,
    procedures: rows.filter((r) => PROCEDURES[r.key]).map((r) => PROCEDURES[r.key].short),
  };
}

type ItemRow = WorkItemRow & { project_name?: string | null };

/** The project a document is filed under, named only to someone who may read the project, as the queue names it. Its parameters come before the statement's own. */
function projectNamed(ctx: AppContext, user: SessionUser, scope: Scope) {
  const project = readableClause(ctx, scope, user.id, 'p', { memberReadable: true });
  return { join: `LEFT JOIN projects p ON p.id = w.project_id AND p.deleted_at IS NULL AND ${project.clause}`, params: project.params };
}

/** The open documents a person holds, soonest due first. */
function heldBy(ctx: AppContext, user: SessionUser, scope: Scope): ItemRow[] {
  const project = projectNamed(ctx, user, scope);
  return ctx.db.prepare(
    `SELECT w.*, p.name AS project_name FROM work_items w ${project.join}
      WHERE w.claimed_by = ? AND w.deleted_at IS NULL AND COALESCE(w.stage, '') NOT IN ${OPEN} AND w.state NOT IN ${OPEN}
        -- A shared row counts as held only while its holder is still in the unit.
        AND (w.visibility <> 'unit' OR w.unit_id IS NULL OR EXISTS (SELECT 1 FROM unit_members m WHERE m.user_id = w.claimed_by AND m.unit_id = w.unit_id))
      ORDER BY (w.due_date IS NULL), w.due_date, w.claimed_at`
  ).all(...project.params, user.id) as ItemRow[];
}

export const assignedWork = (ctx: AppContext, user: SessionUser, scope: Scope): AssignedItem[] => summarizeItems(ctx, heldBy(ctx, user, scope));

/** Each document with the step it waits on. The entries behind the steps are read once for the whole list. */
function summarizeItems(ctx: AppContext, rows: ItemRow[]): AssignedItem[] {
  const events = eventsForEach(ctx, rows.filter((row) => procedureOf(row).procedure).map((row) => row.id));
  return rows.map((row) => summarizeItem(row, events.get(row.id) ?? []));
}

function summarizeItem(row: ItemRow, events: EventRow[]): AssignedItem {
  const stage = stageOf(row);
  const procedure = procedureOf(row).procedure;
  let nextStep: { key: string; title: string; status: string; note: string | null } | null = null;
  if (procedure) {
    const prog = progress(procedure, caseEventsOf(events), { reference: row.reference, stage });
    const step = prog.steps.find((s) => s.key === prog.next);
    const def = procedure.steps.find((s) => s.key === prog.next);
    if (step && def) nextStep = { key: def.key, title: def.title, status: step.status, note: step.note };
  }
  return {
    id: row.id, title: row.title, reference: row.reference, natural_key: row.natural_key, due_date: row.due_date,
    stage, state: row.state, waiting_category: row.waiting_category || null, waiting_since: row.waiting_since || null,
    blocked_reason: row.blocked_reason || null, claimed_at: row.claimed_at, unit_id: row.unit_id,
    project_id: row.project_id || null, project_name: row.project_name || null,
    amount: row.amount, amount_type: row.amount_type, procedure_key: row.procedure_key || null,
    procedure_short: procedure?.short || null,
    next_step: nextStep, version: row.version,
  };
}

export function recordSummary(ctx: AppContext, user: SessionUser, scope: Scope, w: RecordWindow): RecordSummary {
  const assigned = heldBy(ctx, user, scope).map(stageOf);
  const personal = (table: string, col: string) => (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND deleted_at IS NULL AND ${col} BETWEEN ? AND ?`).get(user.id, w.from, w.to) as { n: number }).n;
  // Every draft of theirs, wherever it is kept (ADR-0030): the Drafts page lists the same.
  const drafts = draftCount(ctx, user.id);
  return {
    window: w,
    assigned: {
      total: assigned.length,
      waiting: assigned.filter((stage) => stage === 'waiting').length,
      blocked: assigned.filter((stage) => stage === 'blocked').length,
    },
    contributions: contributionCounts(ctx, user.id, w),
    personal: {
      activities: personal('activities', 'date'), trainings: personal('trainings', 'date'), open_drafts: drafts,
      // Whether they have logged anything at all, whatever the window: Getting started asks this.
      any_activity: Boolean(ctx.db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND deleted_at IS NULL LIMIT 1').get(user.id)),
    },
    definitions: CONTRIBUTION_DEFINITIONS,
  };
}

/**
 * The procedures a person has actually worked, from the case histories: how many cases they acted on, and how many
 * of those reached a verified outcome. Evidence of what they can do, which belongs to them and not to the tool. Passing
 * a document on is listed among their contributions, but is not working the procedure.
 */
export function proceduresPracticed(ctx: AppContext, userId: string): ProcedurePracticed[] {
  const verified = CURRENT_VERIFIED.replace(/\be\./g, 'v.');
  const rows = ctx.db.prepare(
    `SELECT w.procedure_key AS key, COUNT(DISTINCT w.id) AS worked, MAX(e.occurred_at) AS last,
            COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM work_events v WHERE v.work_item_id = w.id AND ${verified}) THEN w.id END) AS verified
       FROM work_events e JOIN work_items w ON w.id = e.work_item_id
      WHERE e.actor_id = ? AND e.kind NOT IN (${BOOKKEEPING},'handed_off') AND ${NOT_UNDONE} AND w.procedure_key IS NOT NULL AND w.deleted_at IS NULL
      GROUP BY w.procedure_key ORDER BY worked DESC, last DESC`
  ).all(userId) as Array<{ key: string; worked: number; verified: number; last: string }>;
  return rows.filter((r) => PROCEDURES[r.key]).map((r) => ({ ...r, title: PROCEDURES[r.key].title, short: PROCEDURES[r.key].short }));
}

/** A value under no field of a procedure is named only by the words typed beside it. */
const ownWords = (body: Record<string, unknown>) => (body.field === 'other' && body.text ? `, ${String(body.text)}` : '');

/** How many documents a page of Contributions holds. */
const CONTRIBUTIONS_PAGE = 60;

/**
 * The documents a person contributed to, latest first, a page at a time, with how many there are. The page is cut by
 * document, so each one on it has all of its entries behind its counts, however many the person made in the window.
 */
export function contributionHistory(ctx: AppContext, user: SessionUser, scope: Scope, w: Window, offset = 0): ContributionPage {
  const [lo, hi] = bounds(ctx.config.timezone, w);
  const theirs = `FROM work_events e WHERE e.actor_id = ? AND e.occurred_at BETWEEN ? AND ? AND e.kind NOT IN (${BOOKKEEPING}) AND ${NOT_UNDONE}`;
  const { total } = ctx.db.prepare(`SELECT COUNT(DISTINCT e.work_item_id) AS total ${theirs}`).get(user.id, lo, hi) as { total: number };
  const ids = (ctx.db.prepare(
    `SELECT e.work_item_id AS id ${theirs} GROUP BY e.work_item_id ORDER BY MAX(e.occurred_at) DESC, MAX(e.created_at) DESC, e.work_item_id LIMIT ? OFFSET ?`
  ).all(user.id, lo, hi, CONTRIBUTIONS_PAGE, offset) as Array<{ id: string }>).map((r) => r.id);
  if (!ids.length) return { rows: [], total, next: null };
  const listed = `(${ids.map(() => '?').join(',')})`;
  const events = ctx.db.prepare(
    `SELECT e.* ${theirs} AND e.work_item_id IN ${listed} ORDER BY e.occurred_at DESC, e.created_at DESC`
  ).all(user.id, lo, hi, ...ids) as Array<{ id: string; work_item_id: string; kind: string; step: string | null; body: string; occurred_at: string; subject_id: string | null; supersedes_id: string | null }>;
  const byItem = new Map<string, typeof events>();
  for (const e of events) {
    const list = byItem.get(e.work_item_id) || [];
    list.push(e);
    byItem.set(e.work_item_id, list);
  }
  const items = new Map((ctx.db.prepare(`SELECT * FROM work_items WHERE id IN ${listed}`).all(...ids) as ItemRow[]).map((r) => [r.id, r]));
  // As the total counts them (verified_outcomes): each check once, and only while this person's reading of it stands.
  const verified = new Map((ctx.db.prepare(`SELECT e.work_item_id AS id, COUNT(DISTINCT ${CHECK_OF}) AS n FROM work_events e WHERE e.actor_id = ? AND e.occurred_at BETWEEN ? AND ? AND ${CURRENT_VERIFIED} GROUP BY e.work_item_id`)
    .all(user.id, lo, hi) as Array<{ id: string; n: number }>).map((r) => [r.id, r.n]));
  const rows = ids.map((id) => {
    const item = items.get(id);
    const list = byItem.get(id)!;
    const canOpen = item ? readable(scope, user, item) : false;
    return {
      id,
      item: item ? { id, title: item.title, reference: documentNumber(item), stage: stageOf(item), open: canOpen, procedure_key: item.procedure_key || null } : { id, title: 'Removed work item', reference: null, stage: 'not_applicable' as Stage, open: false, procedure_key: null },
      research: list.filter((e) => RESEARCH_KINDS.includes(e.kind as never)).length,
      submitted: list.filter((e) => e.kind === 'action_submitted').length,
      verified: verified.get(id) ?? 0,
      resolved: list.some((e) => e.kind === 'resolved'),
      last_at: list[0].occurred_at,
      events: list.slice(0, 12).map((e) => {
        const body = JSON.parse(e.body) as Record<string, unknown>;
        return { id: e.id, kind: e.kind, step: e.step, occurred_at: e.occurred_at, summary: `${describeEvent(e.kind, { ...body, step: e.step })}${e.kind === 'observation' ? ownWords(body) : ''}` };
      }),
      events_total: list.length,
    };
  });
  return { rows, total, next: offset + rows.length < total ? offset + rows.length : null };
}

/** How many of the documents that need a decision a leader's screens list, and how many of those places are kept for work with no due date. */
const ATTENTION_LISTED = 6;
const UNDATED_KEPT = 2;

/** Soonest due first, work with no due date after it, and then whatever was brought in first, so a cut is always the same. */
const soonestFirst = (a: ItemRow, b: ItemRow) =>
  (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

/**
 * The first rows of work that needs a decision. Blocked or unverified work with no due date keeps a place or two at the
 * end, or a section with a few overdue documents would never be shown it.
 */
function firstToDecide(rows: ItemRow[]): ItemRow[] {
  const sorted = [...rows].sort(soonestFirst);
  const dated = sorted.filter((i) => i.due_date);
  const undated = sorted.filter((i) => !i.due_date);
  const places = ATTENTION_LISTED - Math.min(undated.length, UNDATED_KEPT);
  return [...dated.slice(0, places), ...undated].slice(0, ATTENTION_LISTED);
}

export function teamWorkload(ctx: AppContext, user: SessionUser, scope: Scope, unitId: string, w: Window): WorkloadResponse {
  if (!can(scope, PERMISSIONS.VIEW_RECORDS, unitId)) throw forbidden('You cannot view workload for that unit.');
  const includeMembers = can(scope, PERMISSIONS.VIEW_MEMBER_DETAIL, unitId);
  // The units beneath are read only where the reader views their records in their own right, and Marines are named only
  // where the reader opens member records, as the dashboard and the report center decide it (readableSubtree): a role
  // that does not reach down (position 0) sees its own unit's work alone.
  const reach = readableSubtree(ctx, scope, unitId);
  const unitIds = reach.units;
  const units = JSON.stringify(unitIds);
  const [lo, hi] = bounds(ctx.config.timezone, w);
  const today = zonedDay(w.timezone || ctx.config.timezone);
  const project = projectNamed(ctx, user, scope);
  const items = ctx.db.prepare(
    `SELECT w.*, p.name AS project_name FROM work_items w ${project.join}
      WHERE w.unit_id IN ${LISTED} AND w.visibility = 'unit' AND w.deleted_at IS NULL
        -- Closed work is left where it is: a unit closes more every year, and nothing below reads it.
        AND w.state IN ('open','in_progress','waiting')`
  ).all(...project.params, units) as ItemRow[];
  const open = items.filter((i) => !['resolved', 'not_applicable'].includes(stageOf(i)));
  const ageDays = (i: ItemRow) => Math.floor((Date.now() - Date.parse(i.created_at)) / 86_400_000);
  const waitingHours = (i: ItemRow) => (i.waiting_since ? Math.max(0, (Date.now() - Date.parse(i.waiting_since)) / 3_600_000) : 0);

  const byWaiting: Record<string, { count: number; oldest_hours: number }> = {};
  for (const i of open.filter((x) => stageOf(x) === 'waiting')) {
    const key = i.waiting_category || 'unspecified';
    const cur = byWaiting[key] || { count: 0, oldest_hours: 0 };
    cur.count += 1; cur.oldest_hours = Math.max(cur.oldest_hours, Math.round(waitingHours(i)));
    byWaiting[key] = cur;
  }
  const stages: Record<string, number> = {};
  for (const i of open) stages[stageOf(i)] = (stages[stageOf(i)] || 0) + 1;

  const byProcedure = new Map<string, { key: string; short: string; title: string; family: string | null; open: number; unassigned: number; blocked: number; overdue: number }>();
  for (const i of open) {
    const p = i.procedure_key ? PROCEDURES[i.procedure_key] : null;
    const key = p ? p.key : i.procedure_key ? i.procedure_key : 'none';
    const row = byProcedure.get(key) || { key, short: p?.short || (key === 'none' ? 'No procedure' : key), title: p?.title || (key === 'none' ? 'Work that follows no modelled procedure' : 'A procedure this build does not have'), family: p?.family || null, open: 0, unassigned: 0, blocked: 0, overdue: 0 };
    row.open += 1;
    if (!i.claimed_by) row.unassigned += 1;
    if (stageOf(i) === 'blocked') row.blocked += 1;
    if (i.due_date && i.due_date < today) row.overdue += 1;
    byProcedure.set(key, row);
  }

  // Joined to the unit's documents, not checked against them entry by entry: written as a check, SQLite read every unit's
  // entries for one unit's figures on a database with many units, or with no statistics yet.
  const sectionCount = (agg: string, where: string) =>
    (ctx.db.prepare(
      `SELECT ${agg} AS n FROM work_items wi JOIN work_events e ON e.work_item_id = wi.id
        WHERE wi.unit_id IN ${LISTED} AND wi.visibility = 'unit' AND wi.deleted_at IS NULL AND e.occurred_at BETWEEN ? AND ? AND ${where}`
    ).get(units, lo, hi) as { n: number }).n;
  const section = {
    open: open.length,
    unassigned: open.filter((i) => !i.claimed_by).length,
    overdue: open.filter((i) => i.due_date && i.due_date < today).length,
    blocked: open.filter((i) => stageOf(i) === 'blocked').length,
    waiting: open.filter((i) => stageOf(i) === 'waiting').length,
    verification_required: open.filter((i) => stageOf(i) === 'verification_required').length,
    aging: {
      under_7_days: open.filter((i) => ageDays(i) < 7).length,
      from_7_to_30_days: open.filter((i) => ageDays(i) >= 7 && ageDays(i) <= 30).length,
      over_30_days: open.filter((i) => ageDays(i) > 30).length,
    },
    by_stage: stages,
    by_waiting: byWaiting,
    by_procedure: [...byProcedure.values()].sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : b.open - a.open)),
    documents_researched: sectionCount(`COUNT(DISTINCT e.work_item_id)`, `e.actor_id IS NOT NULL AND e.kind IN (${RESEARCH})`),
    resolved: sectionCount('COUNT(DISTINCT e.work_item_id)', RESOLVED),
    verified: sectionCount(`COUNT(DISTINCT ${CHECK_OF})`, CURRENT_VERIFIED),
    submitted: sectionCount('COUNT(*)', "e.kind = 'action_submitted'"),
  };

  // The counts reach the units beneath; a shared document opens only to a member of its unit. Each row listed says which it
  // is, by the rule the document's own page asks, so no row links to a page that turns its reader away.
  const listed = (rows: ItemRow[]): AssignedItem[] => summarizeItems(ctx, rows).map((item, n) => ({ ...item, open: readable(scope, user, rows[n]) }));
  const unassigned = listed(open.filter((i) => !i.claimed_by)
    .sort(soonestFirst)
    .slice(0, 12));
  const toDecide = open.filter((i) => stageOf(i) === 'blocked' || (i.due_date && i.due_date < today) || stageOf(i) === 'verification_required');
  const attention = listed(firstToDecide(toDecide));

  let members: WorkloadMember[] = [];
  if (includeMembers) {
    // A figure beside a name counts only work of the units where the reader opens member records.
    const detailUnits = unitIds.filter((u) => reach.detailIn.has(u));
    const detailSet = new Set(detailUnits);
    const people = membersAcross(ctx, detailUnits);
    const byHolder = new Map<string, ItemRow[]>();
    for (const i of open) {
      if (!i.claimed_by || i.unit_id == null || !detailSet.has(i.unit_id)) continue;
      const list = byHolder.get(i.claimed_by);
      if (list) list.push(i); else byHolder.set(i.claimed_by, [i]);
    }
    const recorded = contributionCountsEach(ctx, people.map((m) => m.id), w, detailUnits);
    members = people.map((m) => {
      const held = byHolder.get(m.id) ?? [];
      return {
        id: m.id, name: `${m.first_name} ${m.last_name}`, rank_abbr: m.rank_abbr, billet: m.billet, team: unitIds.length > 1 ? m.team : null,
        assigned: held.length,
        waiting: held.filter((i) => stageOf(i) === 'waiting').length,
        blocked: held.filter((i) => stageOf(i) === 'blocked').length,
        overdue: held.filter((i) => i.due_date && i.due_date < today).length,
        ...recorded(m.id),
      };
    });
    audit(ctx, { actor_id: user.id, action: 'view_team_workload', entity: 'unit', entity_id: unitId, unit_id: unitId, detail: `${w.from}..${w.to}` });
  }

  const unit = ctx.db.prepare('SELECT name, short_name FROM units WHERE id = ?').get(unitId) as { name: string; short_name: string | null } | undefined;
  return {
    unit_id: unitId, unit_name: unit ? unit.short_name || unit.name : null, rolls_up: unitIds.length - 1, window: w, section, unassigned, attention, attention_total: toDecide.length, members, members_visible: includeMembers,
    definitions: CONTRIBUTION_DEFINITIONS, limitations: WORKLOAD_LIMITATIONS,
  };
}

type Fact = DraftFact;

interface DraftRow extends Omit<RecordDraft, 'facts'> { facts: string }

const draftRow = (ctx: AppContext, userId: string, id: string): RecordDraft => {
  const row = ctx.db.prepare('SELECT * FROM record_drafts WHERE id = ? AND deleted_at IS NULL').get(id) as DraftRow | undefined;
  if (!row || row.user_id !== userId) throw notFound('No such draft.');
  return { ...row, facts: JSON.parse(row.facts || '[]') as Fact[] };
};

export function listDrafts(ctx: AppContext, user: SessionUser, scope: Scope): RecordDraft[] {
  const rows = (ctx.db.prepare('SELECT * FROM record_drafts WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC').all(user.id) as DraftRow[])
    .map((r) => ({ ...r, facts: JSON.parse(r.facts || '[]') as Fact[] }));
  return withFactsNow(ctx, user, scope, rows);
}

/** How many facts a draft holds: the latest ones, so a long history does not leave out how the work ended. */
const FACTS_HELD = 40;

/**
 * Each draft with its facts as the document's history gives them now, for as long as it is not in the record: work goes
 * on after a draft is started, and the entry is dated and its amount decided by how the work ended. The suggested wording
 * follows the facts until the person changes it; their own wording, and the title, are never touched. A draft whose
 * document its author can no longer open keeps what it had. Nothing is stored here: one whose facts have not changed is
 * the row that was given.
 */
function withFactsNow(ctx: AppContext, user: SessionUser, scope: Scope, rows: RecordDraft[]): RecordDraft[] {
  const wanted = rows.filter((r) => r.work_item_id && !r.activity_id).map((r) => r.work_item_id);
  if (!wanted.length) return rows;
  const items = new Map((ctx.db.prepare(`SELECT * FROM work_items WHERE id IN ${LISTED} AND deleted_at IS NULL`).all(JSON.stringify(wanted)) as ItemRow[])
    .filter((item) => readable(scope, user, item)).map((item) => [item.id, item]));
  const histories = eventsForEach(ctx, [...items.keys()]);
  const zone = zoneOf(ctx, user);
  return rows.map((row) => {
    const item = row.activity_id || !row.work_item_id ? undefined : items.get(row.work_item_id);
    if (!item) return row;
    const events = histories.get(item.id) ?? [];
    const all = factsFor(item, events, user.id, zone);
    const facts = all.slice(-FACTS_HELD);
    if (JSON.stringify(facts) === JSON.stringify(row.facts)) return row;
    return { ...row, facts, wording: row.wording_source === 'template' ? templateWording(item, all, othersOn(ctx, user.id, events)) : row.wording };
  });
}

/** Who else worked a document, by rank and name. */
function othersOn(ctx: AppContext, userId: string, events: EventRow[]): string[] {
  const others = [...new Set(events.filter((e) => e.actor_id && e.actor_id !== userId && !NOT_CONTRIBUTION_KINDS.includes(e.kind as never)).map((e) => e.actor_id!))];
  if (!others.length) return [];
  return (ctx.db.prepare(`SELECT u.first_name, u.last_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (${others.map(() => '?').join(',')})`).all(...others) as Array<{ first_name: string; last_name: string; abbr: string | null }>)
    .map((p) => [p.abbr, p.first_name, p.last_name].filter(Boolean).join(' '));
}

export function draftFromWork(ctx: AppContext, user: SessionUser, scope: Scope, itemId: string): DraftFromWork {
  const item = ctx.db.prepare('SELECT * FROM work_items WHERE id = ? AND deleted_at IS NULL').get(itemId) as ItemRow | undefined;
  // Only a case they can still open: someone who has left its unit cannot read its title or who else worked on it.
  if (!item || !readable(scope, user, item)) throw notFound('No such work item.');
  // One draft per case at a time (ADR-0030): asked again, it is the one already started, not a second copy.
  const open = ctx.db.prepare('SELECT id FROM record_drafts WHERE user_id = ? AND work_item_id = ? AND activity_id IS NULL AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1').get(user.id, itemId) as { id: string } | undefined;
  if (open) {
    const was = draftRow(ctx, user.id, open.id);
    const [is] = withFactsNow(ctx, user, scope, [was]);
    if (is !== was) {
      ctx.db.prepare('UPDATE record_drafts SET facts = ?, wording = ?, version = version + 1, updated_at = ? WHERE id = ?').run(JSON.stringify(is.facts), is.wording, now(), is.id);
    }
    return { ...draftRow(ctx, user.id, open.id), collaborators: [] as string[], existing: true, ...(is !== was ? { updated: true as const } : {}) };
  }
  const events = eventsFor(ctx, itemId);
  const mine = events.filter((e) => e.actor_id === user.id);
  if (!mine.length) throw forbidden('A draft is built from your own recorded work, and you have none on this item.');
  const facts = factsFor(item, events, user.id, zoneOf(ctx, user));
  if (!facts.length) {
    throw conflict('There is nothing of yours on this document to draft from yet. Holding or moving work is not a contribution; record research, a decision, a submission or a verification first.', 'nothing_to_draft');
  }
  const names = othersOn(ctx, user.id, events);
  const number = documentNumber(item);
  // No space at its end where the cut falls after a word, as in a title somebody saves.
  const title = (number ? `${number}: ${item.title}` : item.title).slice(0, 300).trimEnd();
  const wording = templateWording(item, facts, names);
  const id = newId();
  const at = now();
  ctx.db.prepare(
    `INSERT INTO record_drafts (id, user_id, work_item_id, title, facts, wording, wording_source, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'template', 1, ?, ?)`
  ).run(id, user.id, itemId, title, JSON.stringify(facts.slice(-FACTS_HELD)), wording, at, at);
  return { ...draftRow(ctx, user.id, id), collaborators: names };
}

function factsFor(item: ItemRow, events: ReturnType<typeof eventsFor>, userId: string, timezone: string): Fact[] {
  const superseded = new Set(events.map((e) => e.supersedes_id).filter(Boolean));
  const procedure = procedureOf(item).procedure;
  const stepTitle = (key: string | null) => procedure?.steps.find((s) => s.key === key)?.title || humanKey(key);
  const facts: Fact[] = [];
  for (const e of events) {
    if (e.actor_id !== userId || superseded.has(e.id)) continue;
    const body = JSON.parse(e.body || '{}');
    const date = zonedDateOf(timezone, e.occurred_at);
    const source = { kind: e.kind, event_id: e.id };
    const push = (text: string) => facts.push({ text, date, source });
    if (e.kind === 'observation') push(`Recorded ${String(body.label || humanKey(body.field)).toLowerCase()}: ${body.display}${body.system ? ` (${body.system})` : ''}${ownWords(body)}`);
    else if (e.kind === 'calculation') push(`Calculated ${midSentence(String(body.title || 'the candidate figure'))}: ${body.display}`);
    else if (e.kind === 'decision') {
      const choice = procedure?.steps.find((s) => s.decision?.key === body.decision)?.decision?.choices.find((c) => c.key === body.choice)?.label;
      push(`Decided ${choice ? midSentence(choice) : `${humanKey(body.decision).toLowerCase()}: ${humanKey(body.choice).toLowerCase()}`}`);
    } else if (e.kind === 'action_prepared') push(`${capitalize(actedOn('prepared', stepTitle(e.step)))}${body.reference ? ` (${body.reference})` : ''}`);
    else if (e.kind === 'action_submitted') push(`${capitalize(actedOn('submitted', stepTitle(e.step)))}${body.reference ? ` (${body.reference})` : ''}`);
    else if (e.kind === 'funds_check') push(`Recorded a funds check: ${body.result}`);
    else if (e.kind === 'external_event') push(`Confirmed ${midSentence(stepObject(stepTitle(body.step || e.step)))} ${body.event}${body.system ? ` in ${body.system}` : ''}`);
    else if (e.kind === 'verification' && body.result === 'verified') push(`Verified ${midSentence(stepTitle(e.step)).replace(/^verify (that )?/, '')} (${body.reference})`);
    else if (e.kind === 'finding') push(`Finding: ${body.text}`);
    else if (e.kind === 'action_recorded') push(`Recorded work: ${body.action}${body.text ? `, ${body.text}` : ''}`);
    else if (e.kind === 'resolved') push('Resolved the work item');
    // Only a hand-off that said something is the person's own contribution; assigning work with no note is bookkeeping.
    else if (e.kind === 'handed_off' && body.note) push('Handed the work on with a note');
  }
  return facts;
}

function templateWording(item: ItemRow, facts: Fact[], collaborators: string[]): string {
  const has = (prefix: string) => facts.some((f) => f.text.startsWith(prefix));
  const verbs: string[] = [];
  if (has('Recorded') || has('Finding')) verbs.push('researched the values and evidence behind it');
  const calc = facts.find((f) => f.text.startsWith('Calculated'));
  if (calc) verbs.push(calc.text.replace(/^Calculated /, 'calculated ').replace(/: .*/, ''));
  if (has('Decided')) verbs.push('decided the correction the evidence supported');
  if (has('Submitted')) verbs.push('submitted the required actions');
  if (has('Verified')) verbs.push('verified the outcome in the system of record');
  if (has('Resolved')) verbs.push('closed the document');
  const number = documentNumber(item);
  const body = verbs.length ? verbs.join(', ').replace(/, ([^,]*)$/, ', and $1') : 'contributed to the work';
  const withWhom = collaborators.length ? ` Worked alongside ${collaborators.join(', ')}.` : '';
  return `On ${number ? `${number} (${item.title})` : item.title}, ${body}.${withWhom}`;
}

export function updateDraft(ctx: AppContext, user: SessionUser, scope: Scope, id: string, body: unknown): RecordDraft {
  const input = parse(draftUpdateSchema, body);
  const stored = draftRow(ctx, user.id, id);
  const [row] = withFactsNow(ctx, user, scope, [stored]);
  // Kept, it is an entry in the record: changed there, so the record is the only copy (ADR-0030).
  if (row.activity_id) throw conflict('This draft is already in your record. Edit the entry there.', 'already_recorded', { activity_id: row.activity_id });
  if (input.version != null && input.version !== row.version) throw conflict('This draft changed in another window. Reload it.', 'version_conflict');
  // Sent back as it was suggested, before or after the latest facts, it is still the suggestion and not the person's.
  const wordingChanged = input.wording !== undefined && input.wording !== row.wording && input.wording !== stored.wording;
  ctx.db.prepare('UPDATE record_drafts SET title = ?, facts = ?, wording = ?, wording_source = ?, version = version + 1, updated_at = ? WHERE id = ?')
    .run(input.title ?? row.title, JSON.stringify(row.facts), wordingChanged ? input.wording : row.wording, wordingChanged ? 'person' : row.wording_source, now(), id);
  return draftRow(ctx, user.id, id);
}

export function saveDraftToRecord(ctx: AppContext, user: SessionUser, scope: Scope, id: string): SavedDraft {
  const [row] = withFactsNow(ctx, user, scope, [draftRow(ctx, user.id, id)]);
  if (row.activity_id) throw conflict('This draft is already in your record.');
  if (!row.facts.length) throw conflict('This draft has no recorded facts behind it, so it cannot become a completed entry. Delete it, or draft again once you have recorded work on the document.', 'nothing_to_draft');
  if (!row.wording.trim()) throw badRequest('Write the entry before saving it to your record.');
  if (row.wording.length > RESULT_MAX) {
    const wording = `An entry in your record holds ${formatNumber(RESULT_MAX)} characters, and this wording has ${formatNumber(row.wording.length)}. Shorten it before you keep it.`;
    throw badRequest(wording, { fieldErrors: { wording } });
  }
  const date = row.facts.map((f) => f.date).sort().at(-1) || zonedDay(zoneOf(ctx, user));
  const item = row.work_item_id ? (ctx.db.prepare('SELECT * FROM work_items WHERE id = ?').get(row.work_item_id) as ItemRow | undefined) : undefined;
  const fingerprint = row.work_item_id ? `case:${row.work_item_id}` : `draft:${id}`;
  const existing = ctx.db.prepare('SELECT id FROM activities WHERE user_id = ? AND fingerprint = ? AND deleted_at IS NULL').get(user.id, fingerprint) as { id: string } | undefined;
  if (existing) throw conflict('Your record already has an entry drawn from this document. Edit that entry instead of adding a second one.', 'already_recorded', { activity_id: existing.id });

  let quantity: number | null = null;
  let unitLabel: string | null = null;
  let dollars: number | null = null;
  let dollarType: string | null = null;
  const credit: string[] = [];
  if (item) {
    const actionRecorded = ctx.db.prepare("SELECT 1 FROM activities WHERE user_id = ? AND fingerprint LIKE ? AND deleted_at IS NULL").get(user.id, `work:${item.id}:%`);
    if (actionRecorded) credit.push('Count and amount are not repeated here: an action on this document is already in your record with its own.');
    else {
      const procedure = procedureOf(item).procedure;
      quantity = 1;
      unitLabel = procedure?.family === 'umt' ? 'UMTs' : item.unit_label || 'documents';
      // Verified as the record counts it (verified_outcomes): a pass corrected since, or overtaken by a later check of the
      // same thing, no longer stands and earns no amount.
      const verifiers = (ctx.db.prepare(`SELECT DISTINCT e.actor_id FROM work_events e WHERE e.work_item_id = ? AND ${CURRENT_VERIFIED}`).all(item.id) as Array<{ actor_id: string | null }>).map((r) => r.actor_id);
      const resolved = stageOf(item) === 'resolved';
      if (item.amount != null && resolved && verifiers.includes(user.id)) {
        dollars = roundMoney(Number(item.amount));
        dollarType = 'reconciled';
        credit.push(`Amount credited as reconciled: the document is resolved and you recorded its verified outcome.`);
      } else if (item.amount != null) {
        credit.push(!resolved ? 'Amount not credited yet: the document is not resolved.'
          : verifiers.length ? 'Amount not credited: the verified outcome on this document was recorded by somebody else.'
            : 'Amount not credited: no verified outcome stands on this document.');
      }
    }
  }
  const links = item ? [{ label: `Vantage document ${documentName(item)}`, url: `/work/items/${item.id}` }] : [];
  const notes = ['Facts from recorded work:', ...row.facts.map((f) => `- ${f.date}: ${f.text} [${f.source.kind} ${f.source.event_id}]`), ...(credit.length ? ['', ...credit] : [])].join('\n').slice(0, 8000);

  const activityId = newId();
  const at = now();
  ctx.db.transaction(() => {
    ctx.db.prepare(
      `INSERT INTO activities (id, user_id, unit_id, visibility, date, title, category, quantity, unit_label, dollar_amount, dollar_type, result, status, notes, evidence_links, fingerprint, version, created_at, updated_at)
       VALUES (?, ?, NULL, 'private', ?, ?, NULL, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, 1, ?, ?)`
    ).run(activityId, user.id, date, row.title.slice(0, 300), quantity, unitLabel, dollars, dollarType, row.wording, notes, JSON.stringify(links), fingerprint, at, at);
    ctx.db.prepare('UPDATE record_drafts SET activity_id = ?, facts = ?, wording = ?, version = version + 1, updated_at = ? WHERE id = ?').run(activityId, JSON.stringify(row.facts), row.wording, at, id);
  })();
  return { draft: draftRow(ctx, user.id, id), activity_id: activityId };
}

export function deleteDraft(ctx: AppContext, user: SessionUser, id: string) {
  draftRow(ctx, user.id, id);
  ctx.db.prepare('UPDATE record_drafts SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), id);
}

export function careerOverview(ctx: AppContext, user: SessionUser): CareerOverview {
  const profile = ctx.db.prepare(
    `SELECT u.first_name, u.last_name, u.rank_id, r.name AS rank_name, r.grade, u.mos, u.eas FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?`
  ).get(user.id) as Omit<CareerOverview['profile'], 'billet' | 'unit_name'>;
  const billet = ctx.db.prepare('SELECT um.billet, u.name AS unit_name FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? ORDER BY um.is_primary DESC LIMIT 1').get(user.id) as { billet: string | null; unit_name: string } | undefined;
  const plan = (ctx.db.prepare('SELECT military_goal, civilian_interests, updated_at FROM career_profiles WHERE user_id = ?').get(user.id) as CareerOverview['plan'] | undefined) || null;
  const readiness = (ctx.db.prepare('SELECT pme_complete, degree, college_credits, ceus, rifle_qual, mcmap_belt, pft_score, cft_score FROM readiness WHERE user_id = ?').get(user.id) as CareerOverview['readiness'] | undefined) || null;
  const steps = ctx.db.prepare(`SELECT * FROM career_steps WHERE user_id = ? AND deleted_at IS NULL ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'planned' THEN 1 WHEN 'done' THEN 2 ELSE 3 END, (due_date IS NULL), due_date, created_at`).all(user.id) as CareerStep[];
  const training = ctx.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(hours), 0) AS hours FROM trainings WHERE user_id = ? AND deleted_at IS NULL AND status = 'completed'`).get(user.id) as CareerOverview['training'];
  return { profile: { ...profile, billet: billet?.billet || null, unit_name: billet?.unit_name || null }, plan, readiness, steps, training };
}

export function saveCareerProfile(ctx: AppContext, user: SessionUser, input: { military_goal: string | null; civilian_interests: string | null }): CareerOverview {
  ctx.db.prepare(
    `INSERT INTO career_profiles (user_id, military_goal, civilian_interests, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET military_goal = excluded.military_goal, civilian_interests = excluded.civilian_interests, updated_at = excluded.updated_at`
  ).run(user.id, input.military_goal, input.civilian_interests, now());
  return careerOverview(ctx, user);
}

const stepRow = (ctx: AppContext, userId: string, id: string): CareerStep => {
  const row = ctx.db.prepare('SELECT * FROM career_steps WHERE id = ? AND deleted_at IS NULL').get(id) as CareerStep | undefined;
  if (!row || row.user_id !== userId) throw notFound('No such career step.');
  return row;
};

export function saveCareerStep(ctx: AppContext, user: SessionUser, id: string | null, input: z.output<typeof careerStepSchema>, name?: string | null): CareerStep {
  const at = now();
  if (id) {
    const row = stepRow(ctx, user.id, id);
    if (input.version != null && input.version !== row.version) throw conflict('This step changed in another window. Reload it.', 'version_conflict');
    ctx.db.prepare(
      `UPDATE career_steps SET title = ?, category = ?, status = ?, due_date = ?, notes = ?, source_label = ?, source_url = ?, source_checked_on = ?, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(input.title, input.category, input.status, input.due_date, input.notes, input.source_label, input.source_url, input.source_checked_on, at, id);
    return stepRow(ctx, user.id, id);
  }
  const newStepId = idFor(user.id, 'career step', name);
  if (madeBefore(ctx, 'career_steps', newStepId)) return stepRow(ctx, user.id, newStepId);
  ctx.db.prepare(
    `INSERT INTO career_steps (id, user_id, title, category, status, due_date, notes, source_label, source_url, source_checked_on, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(newStepId, user.id, input.title, input.category, input.status, input.due_date, input.notes, input.source_label, input.source_url, input.source_checked_on, at, at);
  return stepRow(ctx, user.id, newStepId);
}

export function deleteCareerStep(ctx: AppContext, user: SessionUser, id: string) {
  stepRow(ctx, user.id, id);
  ctx.db.prepare('UPDATE career_steps SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), id);
}

