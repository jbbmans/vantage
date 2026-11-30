import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { readableClause } from '../authz/records.ts';
import { subtreeIds } from '../authz/scope.ts';
import { zonedDay } from '../lib/clock.ts';
import { periodClause, coveredDaysSql } from './timeframes.ts';
import {
  measuresOfAll, measuresByRow, catalog, selectMeasures, canonicalMetricId, aggregateValues, figuresOf, inDateOrder, bucketMeasures,
  type Measure, type MetricFigure, type MetricPoint, type Bucket, type Aggregation, type AggregateOptions,
} from '../../shared/metricEngine.ts';
import { DRILL_LIMIT } from '../../shared/unitAnalytics.ts';
import { badRequest } from '../lib/errors.ts';

/**
 * A unit's records in a window, read by the index on the last day each record covers (migration 039), so a window costs
 * its own rows rather than every year of history before it. The index is on the very expression periodClause writes;
 * naming it means a change to that expression stops these reads with an error, which a test catches, rather than
 * quietly reading all of history. Each such read keeps `deleted_at IS NULL`, and `visibility = 'unit'` where the index
 * has it, at the top level of its WHERE, which the index needs.
 */
export const BY_LAST_DAY = {
  activities: 'INDEXED BY idx_activities_unit_last',
  trainings: 'INDEXED BY idx_trainings_unit_last',
  duties: 'INDEXED BY idx_duties_unit_last',
} as const;

export interface MetricScopeOptions {
  from: string;
  to: string;
  unitId?: string | null;
  /** Restrict to one person. Omitted means everyone in scope. */
  subjectId?: string | null;
  /**
   * For another Marine: the units their figures are read in (subjectUnits), as their Analysis reads them. Only what they
   * shared with these units counts, whatever else the reader reads.
   */
  subjectUnitIds?: string[] | null;
  /** Only the caller's own work, whatever else they can read. */
  mineOnly?: boolean;
  aggregation?: Aggregation;
  filters?: AggregateOptions['filters'];
}

interface SourceRow {
  id: string; user_id: string; unit_id: string | null; date: string; end_date: string | null; ongoing: number; title: string;
  category: string | null; eval_area: string | null; quantity: number | null; unit_label: string | null;
  dollar_amount: number | null; dollar_type: string | null; organization: string | null; system: string | null;
  result: string | null; hours: number | null;
}

const ACTIVITY_COLUMNS = `t.id, t.user_id, t.unit_id, t.date, t.end_date, t.ongoing, t.title, t.category, t.eval_area, t.quantity, t.unit_label,
  t.dollar_amount, t.dollar_type, t.organization, t.system, t.result, NULL AS hours`;

const TRAINING_COLUMNS = `t.id, t.user_id, t.unit_id, t.date, t.end_date, t.ongoing, t.title, NULL AS category, NULL AS eval_area,
  NULL AS quantity, NULL AS unit_label, NULL AS dollar_amount, NULL AS dollar_type, NULL AS organization,
  NULL AS system, NULL AS result, t.hours`;

type RowLoader = (table: 'activities' | 'trainings', columns: string) => SourceRow[];

/**
 * An entry is in the window when any day of it is (ADR-0018), and counted on its first day there: once in a total, in
 * one bucket of a series, however long it ran. The rows keep their own dates for anyone reading them.
 */
const counted = (rows: SourceRow[], from: string): SourceRow[] => rows.map((r) => (r.date < from ? { ...r, date: from } : r));

/** Both tables' rows, each id prefixed with its table. The rows are the read's own objects, so the id is set in place. */
function collectRows(load: RowLoader): SourceRow[] {
  const rows = load('activities', ACTIVITY_COLUMNS);
  for (const r of rows) r.id = `activities:${r.id}`;
  for (const r of load('trainings', TRAINING_COLUMNS)) { r.id = `trainings:${r.id}`; rows.push(r); }
  return rows;
}

function sourceRows(ctx: AppContext, user: SessionUser, scope: Scope, opts: MetricScopeOptions): SourceRow[] {
  return collectRows((table, columns) => {
    const period = periodClause(table, 't', opts.from, opts.to);
    // Another Marine's figures read the units their Analysis reads, and nothing else: what they shared with those units.
    if (opts.subjectId && opts.subjectUnitIds) {
      return ctx.db.prepare(`SELECT ${columns} FROM ${table} t WHERE t.deleted_at IS NULL AND t.user_id = ? AND t.unit_id IN (SELECT value FROM json_each(?)) AND t.visibility = 'unit' AND ${period.sql}`)
        .all(opts.subjectId, JSON.stringify(opts.subjectUnitIds), ...period.params) as SourceRow[];
    }
    const { clause, params } = readableClause(ctx, scope, user.id, 't');
    const where = ['t.deleted_at IS NULL', clause, period.sql];
    params.push(...period.params);
    if (opts.unitId) { where.push("t.unit_id IN (SELECT value FROM json_each(?)) AND t.visibility = 'unit'"); params.push(JSON.stringify(subtreeIds(ctx, opts.unitId))); }
    if (opts.subjectId) { where.push('t.user_id = ?'); params.push(opts.subjectId); }
    if (opts.mineOnly) { where.push('t.user_id = ?'); params.push(user.id); }
    // A unit's figures read the unit's window by the last day each record covers; one person's read by their own index.
    const by = opts.unitId && !opts.subjectId && !opts.mineOnly ? ` ${BY_LAST_DAY[table]}` : '';
    return ctx.db.prepare(`SELECT ${columns} FROM ${table} t${by} WHERE ${where.join(' AND ')}`).all(...params) as SourceRow[];
  });
}

/**
 * Where a goal's entries come from: one person's records (only those they shared with the units in `sharedIn`, when it
 * is given), or the shared records of a set of units. The caller decides which units may be read.
 */
export type MeasureSource = { subjectId: string; sharedIn?: readonly string[] | null } | { unitIds: readonly string[] };

export interface MeasureWindow { from: string; to: string }

/**
 * One person's records are found by their own date index and put in the order one unit's records come in by
 * BY_LAST_DAY: by the last day each covers, then its first day, then the order they were made. Left to choose, the
 * planner read a wide window by scanning the table and a narrow one, or one with statistics, by one index or another,
 * so the order of entries counted on one day (which decides a "latest" figure, the order of contributors and the last
 * digits of a sum) followed the window and the statistics. Named, it follows neither.
 */
const BY_PERSON = {
  activities: 'INDEXED BY idx_activities_user_date',
  trainings: 'INDEXED BY idx_trainings_user_date',
} as const;
const PERSON_ORDER = 'ORDER BY covered_last, covered_first, t.rowid';
/** A unit's records in the order BY_LAST_DAY keeps them, so the index gives it without a sort and no plan changes it. */
const UNIT_ORDER = 'ORDER BY t.unit_id, covered_last, covered_first, t.rowid';

/**
 * Text in SQLite's order (BINARY compares the UTF-8 bytes), which is JavaScript's own for any string without UTF-16
 * surrogates or characters from U+E000 up. Values of other types compare as SQLite does: a number before any text, a
 * blob after it, and NULL never.
 */
const BEYOND_BMP_ORDER = /[\uD800-￿]/;
function textCompare(a: string, b: string): number {
  if (BEYOND_BMP_ORDER.test(a) || BEYOND_BMP_ORDER.test(b)) return Buffer.compare(Buffer.from(a), Buffer.from(b));
  return a < b ? -1 : a > b ? 1 : 0;
}
function sqlCompare(value: unknown, text: string): number | null {
  if (value == null) return null;
  if (typeof value === 'string') return textCompare(value, text);
  return typeof value === 'number' || typeof value === 'bigint' ? -1 : 1;
}

interface CoveredRow extends SourceRow { covered_first: unknown; covered_last: unknown }

/**
 * A source's measures for each of several windows, from one read over the widest of them: for each window, exactly
 * what reading that window alone gives. Every read names its order (a unit's by UNIT_ORDER, a person's by
 * PERSON_ORDER), so the rows a narrower window keeps come in the order reading it alone gives; a row is kept when the
 * first and last day the statement computes for it fall as its period clause would place them; and a row that began
 * before the window is counted from the window's first day.
 */
export function measuresByWindow(ctx: AppContext, source: MeasureSource, windows: readonly MeasureWindow[]): Measure[][] {
  if (!windows.length) return [];
  const units = 'unitIds' in source ? source.unitIds : source.sharedIn;
  if (units && !units.length) return windows.map(() => []);
  const from = windows.reduce((a, w) => (textCompare(w.from, a) < 0 ? w.from : a), windows[0].from);
  const to = windows.reduce((a, w) => (textCompare(w.to, a) > 0 ? w.to : a), windows[0].to);
  const rows = collectRows((table, columns) => {
    const period = periodClause(table, 't', from, to);
    const covered = coveredDaysSql(table, 't');
    const select = `${columns}, ${covered.first} AS covered_first, ${covered.last} AS covered_last`;
    if ('unitIds' in source) {
      return ctx.db.prepare(
        `SELECT ${select} FROM ${table} t ${BY_LAST_DAY[table]} WHERE t.deleted_at IS NULL AND t.visibility = 'unit' AND t.unit_id IN (SELECT value FROM json_each(?)) AND ${period.sql} ${UNIT_ORDER}`
      ).all(JSON.stringify(source.unitIds), ...period.params) as SourceRow[];
    }
    const where = ['t.deleted_at IS NULL', 't.user_id = ?', period.sql];
    const params: unknown[] = [source.subjectId, ...period.params];
    if (source.sharedIn) { where.push("t.visibility = 'unit' AND t.unit_id IN (SELECT value FROM json_each(?))"); params.push(JSON.stringify(source.sharedIn)); }
    return ctx.db.prepare(`SELECT ${select} FROM ${table} t ${BY_PERSON[table]} WHERE ${where.join(' AND ')} ${PERSON_ORDER}`).all(...params) as SourceRow[];
  }) as CoveredRow[];
  const byRow = measuresByRow(rows as never, ctx.runtime.metrics);
  return windows.map((w) => {
    const out: Measure[] = [];
    const counted = w.from.slice(0, 10);
    rows.forEach((row, i) => {
      if (!((sqlCompare(row.covered_first, w.to) ?? 1) <= 0 && (sqlCompare(row.covered_last, w.from) ?? -1) >= 0)) return;
      if (row.date < w.from) for (const m of byRow[i]) out.push({ ...m, date: counted });
      else for (const m of byRow[i]) out.push(m);
    });
    return out;
  });
}

export function measuresFor(ctx: AppContext, user: SessionUser, scope: Scope, opts: MetricScopeOptions): Measure[] {
  return measuresOfAll(counted(sourceRows(ctx, user, scope, opts), opts.from) as never, ctx.runtime.metrics);
}

/** The most months a series draws: the last twenty years of a longer window, such as All time. */
export const MAX_MONTHS = 240;

export function monthlyBuckets(from: string, to: string): Bucket[] {
  const out: Bucket[] = [];
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  if (!fy || !ty) return out;
  // A window longer than the series draws keeps its latest months, the ones that end where the window does.
  const months = (ty - fy) * 12 + (tm - fm) + 1;
  const skip = Math.max(0, months - MAX_MONTHS);
  let y = fy + Math.floor((fm - 1 + skip) / 12); let m = ((fm - 1 + skip) % 12) + 1;
  for (let guard = 0; guard < MAX_MONTHS && (y < ty || (y === ty && m <= tm)); guard += 1) {
    const start = `${y}-${String(m).padStart(2, '0')}-01`;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const end = `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
    out.push({
      key: start.slice(0, 7),
      from: start < from ? from : start,
      to: end > to ? to : end,
      label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
    });
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

function shiftBack(from: string, to: string): { from: string; to: string } {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const span = Math.max(end - start, 0) + 86_400_000;
  return {
    from: new Date(start - span).toISOString().slice(0, 10),
    to: new Date(end - span).toISOString().slice(0, 10),
  };
}

export interface MetricBreakdown { dimension: string; value: string; totals: MetricFigure[] }

/**
 * The report as /metrics answers it: every figure without the outcome ids behind it. The page opens a figure's outcomes
 * through /metrics/contributors, a page at a time, so the report stays the size of its figures however many records
 * they count.
 */
export interface MetricsReport {
  period: { from: string; to: string };
  prior: { from: string; to: string };
  headline: MetricFigure[];
  tracked: MetricFigure[];
  priorHeadline: MetricFigure[];
  monthly: Array<{ metricId: string; metricLabel: string; unit: string; points: MetricPoint[] }>;
  byCategory: MetricBreakdown[];
  byArea: MetricBreakdown[];
  catalog: ReturnType<typeof catalog>;
  outcomesWithMeasures: number;
}

/**
 * The figures of a window and the window before it. The measures are chosen once and put in date order once; each then
 * goes to its figure, its category's figures, its area's figures and its month of a series in one pass. The cost is the
 * same however many months, categories or areas the report draws, where it used to filter every measure again for each
 * one (unit-metrics-stall: up to 240 months for each of four series). Every value and count is what the per-figure
 * totals and series give (tests/server/speedParity.test.ts keeps that code as the reference).
 */
export function metricsReport(ctx: AppContext, user: SessionUser, scope: Scope, opts: MetricScopeOptions): MetricsReport {
  const measures = measuresFor(ctx, user, scope, opts);
  const prior = shiftBack(opts.from, opts.to);
  const priorMeasures = measuresFor(ctx, user, scope, { ...opts, ...prior });
  const aggregation = opts.aggregation || 'sum';
  const base: AggregateOptions = { aggregation: opts.aggregation, filters: opts.filters };
  const chosen = selectMeasures(measures, base);
  const dated = inDateOrder(chosen);
  const figures = figuresOf(chosen, aggregation, { dated });
  const head = figures.filter((t) => t.headline);
  const buckets = monthlyBuckets(opts.from, opts.to);

  const breakdown = (dimension: string): MetricBreakdown[] => {
    // No value and the literal "Unassigned" (what an unknown area is saved as) are one bucket, so the rows sum to the headline.
    const valueOf = (m: Measure) => m.dimensions[dimension] ?? 'Unassigned';
    const chosenBy = new Map<string, Measure[]>();
    const datedBy = new Map<string, Measure[]>();
    for (const m of chosen) {
      const value = valueOf(m);
      const list = chosenBy.get(value);
      if (list) list.push(m); else { chosenBy.set(value, [m]); datedBy.set(value, []); }
    }
    for (const m of dated) datedBy.get(valueOf(m))!.push(m);
    return [...chosenBy.keys()].sort().map((value) => ({
      dimension, value,
      totals: figuresOf(chosenBy.get(value)!, aggregation, { dated: datedBy.get(value) }),
    })).filter((b) => b.totals.length);
  };

  // The four headline series, each measure placed in its month by bucketMeasures, in the order it was chosen.
  const shown = head.slice(0, 4);
  const seriesOf = new Map<string, Measure[]>(shown.map((t) => [canonicalMetricId(t.metricId), []]));
  for (const m of chosen) seriesOf.get(m.metricId)?.push(m);

  return {
    period: { from: opts.from, to: opts.to },
    prior,
    headline: head,
    tracked: figures.filter((t) => !t.headline),
    priorHeadline: figuresOf(selectMeasures(priorMeasures, base), aggregation).filter((t) => t.headline),
    monthly: shown.map((t) => {
      const held = bucketMeasures(seriesOf.get(canonicalMetricId(t.metricId))!, buckets);
      return {
        metricId: t.metricId, metricLabel: t.metricLabel, unit: t.unit,
        points: buckets.map((b, i) => ({
          key: b.key, label: b.label,
          value: aggregateValues(aggregation, held[i].map((m) => m.value)),
          outcomes: new Set(held[i].map((m) => m.outcomeId)).size,
        })),
      };
    }),
    byCategory: breakdown('category'),
    byArea: breakdown('area'),
    catalog: catalog(measures),
    outcomesWithMeasures: new Set(chosen.map((m) => m.outcomeId)).size,
  };
}

export interface Contributor {
  id: string; table: 'activities' | 'trainings'; date: string; end_date: string | null; ongoing: boolean; title: string;
  user_id: string; unit_id: string | null; value: number; unit: string;
}

/** The outcomes behind one figure: how many, what they add to, and the first DRILL_LIMIT of them, newest first. */
export interface ContributorList { count: number; value: number; records: Contributor[] }

/**
 * The outcomes one figure counts, or one month of it. Read through the same authorization as the figure (readableClause,
 * or another Marine's units read), so the count and the sum are of what the reader may see, and cut to DRILL_LIMIT only
 * after that, with the count saying how many there are in all.
 */
export function metricContributors(ctx: AppContext, user: SessionUser, scope: Scope, opts: MetricScopeOptions & { metricId: string; month?: string | null }): ContributorList {
  const rows = sourceRows(ctx, user, scope, opts);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const measures = measuresOfAll(counted(rows, opts.from) as never, ctx.runtime.metrics);
  let selected = selectMeasures(measures, { aggregation: opts.aggregation, filters: opts.filters }).filter((m) => m.metricId === canonicalMetricId(opts.metricId));
  if (opts.month) {
    // The month as the series draws it, so its list is exactly what its column counts.
    const bucket = monthlyBuckets(opts.from, opts.to).find((b) => b.key === opts.month);
    if (!bucket) throw badRequest('That month is not in the window.', { fieldErrors: { month: 'Not in the window.' } });
    selected = selected.filter((m) => m.date >= bucket.from && m.date <= bucket.to);
  }
  const all = selected.map((m) => {
    const row = byId.get(m.outcomeId)!;
    const [table, id] = m.outcomeId.split(':') as ['activities' | 'trainings', string];
    return { id, table, date: row.date, end_date: row.end_date, ongoing: row.ongoing === 1, title: row.title, user_id: row.user_id, unit_id: row.unit_id, value: m.value, unit: m.unit };
  }).sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.value) - Math.abs(a.value));
  // What the figure is, by its own aggregation over the same values in date order (a sum, a maximum, the latest...).
  const value = Math.round(aggregateValues(opts.aggregation || 'sum', [...all].sort((a, b) => a.date.localeCompare(b.date)).map((c) => c.value)) * 100) / 100;
  // Measures are one per outcome and metric (dedupe), so this counts outcomes, as the figure's `outcomes` does.
  return { count: all.length, value, records: all.slice(0, DRILL_LIMIT) };
}

export function defaultPeriod(ctx: AppContext): { from: string; to: string } {
  const today = zonedDay(ctx.config.timezone);
  const [year, month] = today.split('-').map(Number);
  const fyStart = month >= 10 ? year : year - 1;
  return { from: `${fyStart}-10-01`, to: today };
}
