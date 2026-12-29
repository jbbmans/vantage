import type { AppContext } from '../../context.ts';
import { zonedDateOf, zonedDayBounds, zonedDayStart } from '../../lib/clock.ts';
import { stageOf } from '../cases.ts';
import { PROCEDURES } from '../../../shared/procedures.ts';
import type { ReportQuery } from '../../../shared/reportCatalog.ts';
import { SCAN_READ, scanned, DAY_MS } from './helpers.ts';
import type { ReportTarget, Period } from './target.ts';
import { sqlSumMoney, sumMoney } from '../../../shared/money.ts';

/**
 * The cases a report reads, how they are capped and totalled, and how a case is described: its procedure, age and amount.
 */

export interface CaseRow {
  id: string; unit_id: string; title: string; reference: string | null; due_date: string | null; amount: number | null; state: string; stage: string | null;
  procedure_key: string | null; claimed_by: string | null; waiting_category: string | null; created_at: string; resolved_at: string | null;
  /** When it closed, resolved or not applicable; null while it is open. */
  closed_at: string | null;
}

const CASE_COLUMNS = 't.id, t.unit_id, t.title, t.reference, t.due_date, t.amount, t.state, t.stage, t.procedure_key, t.claimed_by, t.waiting_category, t.created_at, t.resolved_at';
/**
 * When a closed case closed. Only a resolution sets resolved_at; a case found not to apply is closed by its last stage
 * change into a closed stage. With no such change, a case that was closed when it was made (a row a sheet already gave as
 * closed) has been closed since then, whatever changed on it later. An older case with nothing on file about how it was
 * made is closed by its last change.
 */
const CLOSED_AT = `CASE WHEN t.resolved_at IS NOT NULL THEN t.resolved_at
  WHEN t.state IN ('resolved', 'not_applicable') OR t.stage IN ('resolved', 'not_applicable') THEN COALESCE((
    SELECT MAX(e.occurred_at) FROM work_events e WHERE e.work_item_id = t.id AND e.kind = 'stage_changed'
      AND CASE WHEN json_valid(e.body) THEN json_extract(e.body, '$.to') END IN ('resolved', 'not_applicable')),
    CASE WHEN EXISTS (SELECT 1 FROM work_events e WHERE e.work_item_id = t.id AND e.kind = 'created') THEN t.created_at END, t.updated_at)
  END`;

/** How old an open case is, in the bands the financial report and the casework analytics both use. */
export const CASE_AGE_BANDS: ReadonlyArray<{ key: string; label: string; test: (days: number) => boolean }> = [
  { key: 'under_7', label: 'Under 7 days', test: (d) => d < 7 },
  { key: 'from_7_to_30', label: '7 to 30 days', test: (d) => d >= 7 && d <= 30 },
  { key: 'from_31_to_90', label: '31 to 90 days', test: (d) => d > 30 && d <= 90 },
  { key: 'over_90', label: 'Over 90 days', test: (d) => d > 90 },
];

/**
 * isClosed in SQL, on alias t: a case's stage, or the stage its state stands for when it has none, is resolved or not
 * applicable (stageOf, STATE_TO_STAGE). A case with neither is not started, so open.
 */
export const CLOSED_CASE_SQL = `COALESCE(NULLIF(t.stage, ''), t.state, '') IN ('resolved', 'not_applicable')`;

export interface CaseOptions {
  /** Only the cases open now, or only those closed, decided in the read before it is cut. */
  state?: 'open' | 'closed';
  /** Only the open cases due before this day: overdue on it. */
  overdueOn?: string;
}

/**
 * The days a read of cases is cut to, and whose calendar they are days of: the reader's where the caller knows the
 * reader (zoneOf), otherwise the instance's.
 */
export type CasePeriod = Pick<Period, 'from' | 'to'> & { timezone?: string };

/** The days already read from instants (caseDay), by calendar and instant; emptied when it holds this many. */
const daysRead = new Map<string, string>();
const DAYS_KEPT = 20_000;

/**
 * The calendar day a case was opened, closed or resolved, on that calendar. Its times are stored as UTC instants, and
 * the UTC date is already tomorrow every evening in the United States (from 2 pm in Hawaii), so the first ten
 * characters of the instant are not the day it happened on.
 */
export function caseDay(timezone: string, instant: string | null | undefined): string | null {
  if (!instant) return null;
  // Read once for each instant on each calendar. The cases one import files share an instant, so a read of fifty
  // thousand of them asks about a handful, and reading a day from an instant is the slow part (about five microseconds).
  const key = `${timezone} ${instant}`;
  let day = daysRead.get(key);
  if (!day) {
    if (daysRead.size >= DAYS_KEPT) daysRead.clear();
    daysRead.set(key, day = zonedDateOf(timezone, instant));
  }
  return day;
}

function caseQuery(ctx: AppContext, t: Pick<ReportTarget, 'unitIds'>, q: Pick<ReportQuery, 'procedure'>, period: CasePeriod | null | undefined, opts: CaseOptions) {
  const where = [`t.unit_id IN (SELECT value FROM json_each(?))`, `t.visibility = 'unit'`, 't.deleted_at IS NULL'];
  const params: unknown[] = [JSON.stringify(t.unitIds)];
  if (q.procedure) { if (q.procedure === 'none') where.push('t.procedure_key IS NULL'); else { where.push('t.procedure_key = ?'); params.push(q.procedure); } }
  if (opts.state) where.push(opts.state === 'open' ? `NOT (${CLOSED_CASE_SQL})` : CLOSED_CASE_SQL);
  if (opts.overdueOn) { where.push(`NOT (${CLOSED_CASE_SQL})`, `COALESCE(t.due_date, '') <> ''`, 't.due_date < ?'); params.push(opts.overdueOn); }
  // Open on any day of the period: opened by its end and not closed, resolved or found not to apply, before its start.
  // Each end of the period is the instant its day begins or ends on the period's calendar, compared with the stored
  // instant (both ISO in UTC, so they compare as text): a case opened at 9 pm Eastern was opened that day.
  const zone = period?.timezone || ctx.config.timezone;
  if (period?.to) { where.push('t.created_at <= ?'); params.push(zonedDayBounds(zone, period.to, period.to)[1]); }
  const closedBefore = period?.from ? ' WHERE c.closed_at IS NULL OR c.closed_at >= ?' : '';
  if (period?.from) params.push(zonedDayStart(zone, period.from).toISOString());
  return { sql: `SELECT * FROM (SELECT ${CASE_COLUMNS}, ${CLOSED_AT} AS closed_at FROM work_items t WHERE ${where.join(' AND ')}) c${closedBefore}`, params };
}

/** The cases a report reads, soonest due first, and whether the read stopped at SCAN_LIMIT with more to go. */
export function readCases(ctx: AppContext, t: Pick<ReportTarget, 'unitIds'>, q: Pick<ReportQuery, 'procedure'>, period?: CasePeriod | null, opts: CaseOptions = {}): { rows: CaseRow[]; cut: boolean } {
  const { sql, params } = caseQuery(ctx, t, q, period, opts);
  return scanned(ctx.db.prepare(`${sql} ORDER BY c.due_date IS NULL, c.due_date, c.created_at LIMIT ${SCAN_READ}`).all(...params) as CaseRow[]);
}

/**
 * The totals of every case the same read would hold, for a report whose read was cut: how many, their amounts, how many
 * are overdue on `today` (open, and due before it) and how many nobody holds.
 */
export function caseTotals(ctx: AppContext, t: Pick<ReportTarget, 'unitIds'>, q: Pick<ReportQuery, 'procedure'>, today: string, opts: CaseOptions = {}, period: CasePeriod | null = null) {
  const { sql, params } = caseQuery(ctx, t, q, period, opts);
  const closed = CLOSED_CASE_SQL.replace(/\bt\./g, 'c.');
  return ctx.db.prepare(`SELECT COUNT(*) AS count, ${sqlSumMoney('c.amount')} AS amount,
      COUNT(CASE WHEN NOT (${closed}) AND COALESCE(c.due_date, '') <> '' AND c.due_date < ? THEN 1 END) AS overdue,
      COUNT(CASE WHEN COALESCE(c.claimed_by, '') = '' THEN 1 END) AS unassigned
    FROM (${sql}) c`).get(today, ...params) as { count: number; amount: number; overdue: number; unassigned: number };
}

/**
 * Whether a shorter period can bring the rest into a read of the period that was cut. A case open now that was opened by
 * the period's end is in every period with that end, so when those alone pass the cap none can. One opened after the
 * period is not in it, and does not count here.
 */
export function shorterPeriodHelps(ctx: AppContext, t: Pick<ReportTarget, 'unitIds'>, q: Pick<ReportQuery, 'procedure'>, today: string, period: CasePeriod | null): boolean {
  return caseTotals(ctx, t, q, today, { state: 'open' }, period && { ...period, from: null }).count < SCAN_READ;
}

export const isClosed = (c: CaseRow) => ['resolved', 'not_applicable'].includes(stageOf(c as never));
export const procedureOfCase = (c: CaseRow) => (c.procedure_key ? PROCEDURES[c.procedure_key] : null);
export const procedureLabel = (c: CaseRow) => procedureOfCase(c)?.short || (c.procedure_key ? c.procedure_key : 'No procedure');
export const ageOf = (c: CaseRow, at: number) => Math.max(0, Math.floor(((c.closed_at ? Date.parse(c.closed_at) : at) - Date.parse(c.created_at)) / DAY_MS));

export const amountOf = (list: Array<{ amount: number | null }>) => sumMoney(list.map((c) => c.amount));
