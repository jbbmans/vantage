import type { AppContext } from '../context.ts';
import { badRequest } from '../lib/errors.ts';
import { measuresByWindow, type MeasureSource, type MeasureWindow } from './metrics.ts';
import { PERMISSIONS, can, scopeFor, scopesFor, subtreeIds, unitTree, type Scope } from '../authz/scope.ts';
import { canRead } from '../authz/records.ts';
import { auditListedRecords } from './audit.ts';
import { progress, totals, selectMeasures, moneyMetricId, quantityMetricId, durationMetricId, canonicalMetricId, type Direction, type Aggregation, type Measure } from '../../shared/metricEngine.ts';
import type { GoalProgress } from '../../shared/types.ts';
import type { GoalContributor } from '../../shared/api/records.ts';

export const DIRECTIONS: Direction[] = ['increase', 'decrease', 'threshold', 'completion'];
export const AGGREGATIONS: Aggregation[] = ['sum', 'max', 'min', 'average', 'latest', 'distinct'];

function parseFilters(value: unknown): Record<string, string | null> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, string | null>;
  try { return JSON.parse(String(value || '{}')) as Record<string, string | null>; } catch { return {}; }
}

export interface GoalRow {
  id: string; user_id: string; assignee_id: string | null; unit_id: string | null; visibility: string;
  title: string; description: string | null; type: string; category: string | null;
  metric: string; metric_id: string | null; direction: string; baseline_value: number | null;
  aggregation: string; filters: string; measure_scope: string;
  current_value: number; target_value: number | null; unit_label: string | null;
  status: string; period_start: string | null; period_end: string | null; completed_at: string | null;
  version: number; created_at: string; updated_at: string;
}

export function legacyMetricId(goal: Pick<GoalRow, 'metric' | 'unit_label'>): string | null {
  switch (goal.metric) {
    case 'activity_dollars': return null; // spanned several value types, so it has no single typed metric
    case 'activity_quantity': return quantityMetricId(goal.unit_label);
    case 'training_hours': return durationMetricId();
    default: return null;
  }
}

export const countsEntries = (goal: Pick<GoalRow, 'metric' | 'metric_id'>) => !goal.metric_id && goal.metric === 'activity_count';

function windowFor(goal: GoalRow): { from: string | null; to: string | null } {
  return { from: goal.period_start || null, to: goal.period_end || null };
}

interface GoalWindow { from: string; to: string }

function goalWindow(goal: GoalRow): GoalWindow {
  const window = windowFor(goal);
  return { from: window.from || '1970-01-01', to: window.to || '9999-12-31' };
}

type UnitTree = ReturnType<typeof unitTree>;

/**
 * Whether a goal may read across its unit: only while the person who set it can view the unit's shared records. A
 * unit-wide measure with a person filter is otherwise a way to read entries the setter could never open directly
 * (titles and amounts through the contributors, a person's total through the progress), so without that permission
 * it reads nothing, including for a goal set before this was checked or by someone who has since lost the role.
 * `setter` is the setter's scope when the caller has already built it.
 */
export function measuresUnit(ctx: AppContext, goal: Pick<GoalRow, 'measure_scope' | 'unit_id' | 'user_id'>, setter?: Scope): boolean {
  return goal.measure_scope === 'unit' && Boolean(goal.unit_id) && can(setter ?? scopeFor(ctx, { id: goal.user_id }), PERMISSIONS.VIEW_RECORDS, goal.unit_id);
}

/**
 * The units a unit-wide goal reads: its unit and those beneath it where the person who set it views shared records in
 * their own right, as the dashboard reads them (readableSubtree), so a role that does not reach down (position 0) measures
 * its own unit alone. Its contributors, which name entries by title and amount, are also held to the units the person
 * reading them views.
 */
function goalUnits(ctx: AppContext, goal: GoalRow, reader?: Scope, setter = scopeFor(ctx, { id: goal.user_id }), tree?: UnitTree): string[] {
  return subtreeIds(ctx, goal.unit_id!, tree).filter((u) => can(setter, PERMISSIONS.VIEW_RECORDS, u) && (!reader || can(reader, PERMISSIONS.VIEW_RECORDS, u)));
}

/** Where a goal reads its entries, or null when it reads none (a unit-wide goal its setter may no longer read across). */
function goalSource(ctx: AppContext, goal: GoalRow, reader?: Scope, setter?: Scope, tree?: UnitTree): MeasureSource | null {
  if (goal.measure_scope === 'unit' && goal.unit_id) {
    if (!measuresUnit(ctx, goal, setter)) return null;
    return { unitIds: goalUnits(ctx, goal, reader, setter, tree) };
  }
  const sharedOnly = goal.visibility === 'unit' && Boolean(goal.unit_id);
  return { subjectId: goal.assignee_id || goal.user_id, sharedIn: sharedOnly ? subtreeIds(ctx, goal.unit_id!, tree) : null };
}

function measuresForGoal(ctx: AppContext, goal: GoalRow, reader?: Scope): Measure[] {
  const source = goalSource(ctx, goal, reader);
  return source ? measuresByWindow(ctx, source, [goalWindow(goal)])[0] : [];
}

/** The metric a goal follows automatically, or null for one entered by hand or one that counts entries. */
function trackedMetric(goal: GoalRow): string | null {
  if (countsEntries(goal) || (goal.metric === 'manual' && !goal.metric_id)) return null;
  const saved = goal.metric_id || legacyMetricId(goal);
  return saved ? canonicalMetricId(saved) || null : null;
}

function progressFrom(goal: GoalRow, measures: Measure[]): GoalProgress {
  const filters = { ...parseFilters(goal.filters), ...(goal.category && !goal.metric_id ? { category: goal.category } : {}) };
  const metricId = trackedMetric(goal);
  const direction = (DIRECTIONS.includes(goal.direction as Direction) ? goal.direction : 'increase') as Direction;
  const aggregation = (AGGREGATIONS.includes(goal.aggregation as Aggregation) ? goal.aggregation : 'sum') as Aggregation;
  const target = goal.target_value == null ? null : Number(goal.target_value);
  const baseline = goal.baseline_value == null ? 0 : Number(goal.baseline_value);
  const window = windowFor(goal);
  const period = window.from || window.to ? `between ${window.from || 'the beginning'} and ${window.to || 'today'}` : 'over the whole record';
  const who = goal.measure_scope === 'unit' && goal.unit_id ? 'across the unit' : 'from the work of the person it is set for';

  if (countsEntries(goal)) {
    // Read, never rewritten, and never presented as a measure of the work.
    const current = Number(goal.current_value) || 0;
    return {
      current, percent: target ? Math.min(100, Math.max(0, (current / target) * 100)) : 0,
      met: target != null && current >= target, outcomes: 0, contributors: [],
      basis: 'This goal counts how many entries were made, which is not a measure of the work. It is kept as recorded. Set a goal on what the work produced instead.',
      auto: true, measuresEntries: true, metricId: null, unit: 'entries',
    };
  }

  if (!metricId) {
    const current = Number(goal.current_value) || 0;
    const met = direction === 'completion' ? Boolean(goal.completed_at)
      : direction === 'decrease' ? (target != null && current <= target)
      : (target != null && current >= target);
    const span = direction === 'decrease' ? baseline - (target ?? 0) : (target ?? 0) - baseline;
    const moved = direction === 'decrease' ? baseline - current : current - baseline;
    return {
      current,
      percent: direction === 'completion' ? (met ? 100 : 0) : span <= 0 ? (met ? 100 : 0) : Math.max(0, Math.min(100, Math.round((moved / span) * 1000) / 10)),
      met, outcomes: 0, contributors: [],
      basis: goal.metric === 'activity_dollars'
        ? 'This goal was set before Vantage separated value types, so its figure is entered by hand. Point it at one value type to track it automatically.'
        : 'Entered by hand.',
      auto: false, measuresEntries: false, metricId: null, unit: goal.unit_label,
    };
  }

  const opts = goalWindow(goal);
  const result = progress({
    measures, metricId, direction, baseline, target, aggregation,
    from: opts.from, to: opts.to, filters,
    completed: Boolean(goal.completed_at),
  });
  const filterText = Object.entries(filters).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} is ${v ?? 'unset'}`).join(', ');
  const counted = (only?: string) => totals(only ? measures.filter((m) => m.metricId === only) : measures, { filters, from: opts.from, to: opts.to });
  let note = '';
  if (result.outcomes === 0 && metricId.startsWith('quantity:')) {
    const present = [...new Set(counted().filter((t) => t.kind === 'quantity').map((t) => t.unit))];
    if (present.length) note = ` Nothing was counted, because the work in this period is measured in ${present.join(', ')} rather than ${goal.unit_label || 'items'}.`;
  }
  // Its figure is then the one it starts from, which no work was counted for.
  if (!note && direction === 'decrease' && result.outcomes === 0 && target != null && !result.met) note = ' Nothing has counted yet, so it stands where it starts.';
  return {
    ...result,
    basis: `Counted ${aggregation === 'sum' ? 'by adding' : `by taking the ${aggregation}`} ${who} ${period}${filterText ? `, where ${filterText}` : ''}.${note}`,
    auto: true, measuresEntries: false, metricId,
    // The figure of this metric alone is the one the totals of every metric hold for it.
    unit: counted(metricId)[0]?.unit ?? goal.unit_label,
  };
}

/**
 * Many goals' progress with a fixed number of reads, each exactly what goalProgressFor gives the goal alone: the scopes
 * of everyone who set a unit-wide goal at once, the unit tree once, and each source's entries once (one person's own,
 * what one person shared in a unit, or one set of units) over the widest window any of its goals asks for.
 */
export function goalsProgress(ctx: AppContext, goals: GoalRow[]): GoalProgress[] {
  const reads = goals.map((g) => Boolean(trackedMetric(g)));
  const unitWide = goals.filter((g, i) => reads[i] && g.measure_scope === 'unit' && g.unit_id);
  const setters = unitWide.length ? scopesFor(ctx, unitWide.map((g) => g.user_id)) : new Map<string, Scope>();
  const tree = goals.some((g, i) => reads[i] && g.unit_id && (g.measure_scope === 'unit' || g.visibility === 'unit')) ? unitTree(ctx) : undefined;
  const sources = new Map<string, { source: MeasureSource; windows: Map<string, MeasureWindow>; goals: Array<[number, string]> }>();
  goals.forEach((goal, i) => {
    if (!reads[i]) return;
    const source = goalSource(ctx, goal, undefined, setters.get(goal.user_id), tree);
    if (!source) return;
    const key = JSON.stringify(source);
    const entry = sources.get(key) ?? { source, windows: new Map<string, MeasureWindow>(), goals: [] as Array<[number, string]> };
    sources.set(key, entry);
    const window = goalWindow(goal);
    const at = `${window.from}\n${window.to}`;
    entry.windows.set(at, window);
    entry.goals.push([i, at]);
  });
  const measures: Measure[][] = goals.map(() => []);
  for (const { source, windows, goals: members } of sources.values()) {
    const read = measuresByWindow(ctx, source, [...windows.values()]);
    const byWindow = new Map([...windows.keys()].map((at, j) => [at, read[j]]));
    for (const [i, at] of members) measures[i] = byWindow.get(at)!;
  }
  return goals.map((goal, i) => progressFrom(goal, measures[i]));
}

export function goalProgressFor(ctx: AppContext, goal: GoalRow): GoalProgress {
  return goalsProgress(ctx, [goal])[0];
}

export function withTypedProgress(ctx: AppContext, goals: GoalRow[]) {
  const all = goalsProgress(ctx, goals);
  return goals.map((g, i) => {
    const p = all[i];
    return { ...g, filters: parseFilters(g.filters), current_value: p.current, progress: p };
  });
}

/**
 * The entries a goal counted, by title, date and amount. With a reader, only the entries that reader could open as
 * records: a goal they may see (one assigned in their unit, say) tells them its total, never its subject's entries. Other
 * Marines' entries listed to them are a read of those Marines, logged as any list of records is.
 */
export function goalContributors(ctx: AppContext, goal: GoalRow, reader?: { scope: Scope; userId: string; ip?: string | null }): GoalContributor[] {
  const saved = goal.metric_id || legacyMetricId(goal);
  const metricId = saved ? canonicalMetricId(saved) : saved;
  if (!metricId) return [];
  const filters = { ...parseFilters(goal.filters), ...(goal.category && !goal.metric_id ? { category: goal.category } : {}) };
  const window = goalWindow(goal);
  const measures = measuresForGoal(ctx, goal, reader?.scope);
  const chosen = selectMeasures(measures, { filters, from: window.from, to: window.to }).filter((m) => m.metricId === metricId);
  // One lookup per table for the titles, not one per contributing entry.
  const ids = { activities: new Set<string>(), trainings: new Set<string>() };
  for (const m of chosen) { const [table, id] = m.outcomeId.split(':'); ids[table === 'trainings' ? 'trainings' : 'activities'].add(id); }
  const sources = new Map<string, { title: string; date: string; user_id: string; unit_id: string | null }>();
  for (const [table, set] of Object.entries(ids)) {
    if (!set.size) continue;
    const found = ctx.db.prepare(`SELECT id, title, date, user_id, unit_id, visibility FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...set])) as Array<{ id: string; title: string; date: string; user_id: string; unit_id: string | null; visibility: string }>;
    for (const row of found) if (!reader || canRead(reader.scope, reader.userId, row)) sources.set(`${table}:${row.id}`, row);
  }
  const rows = new Map<string, GoalContributor>();
  const listed = { activities: new Set<{ user_id: string; unit_id: string | null }>(), trainings: new Set<{ user_id: string; unit_id: string | null }>() };
  for (const m of chosen) {
    const [table, id] = m.outcomeId.split(':');
    const from = table === 'trainings' ? 'trainings' : 'activities';
    const source = sources.get(`${from}:${id}`);
    if (reader && !source) continue;
    if (source) listed[from].add(source);
    rows.set(m.outcomeId, { table, id, date: source?.date || m.date, title: source?.title || '', value: m.value, unit: m.unit, own: Boolean(reader && source?.user_id === reader.userId) });
  }
  if (reader) for (const table of ['activities', 'trainings'] as const) auditListedRecords(ctx, reader.userId, table, [...listed[table]], reader.ip);
  return [...rows.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export interface TypedGoalInput {
  metric_id?: string | null;
  direction?: string;
  baseline_value?: number | null;
  aggregation?: string;
  filters?: Record<string, string | null> | null;
  measure_scope?: string;
}

export function validateTypedGoal(ctx: AppContext, input: TypedGoalInput, target: number | null | undefined) {
  const direction = input.direction || 'increase';
  if (!DIRECTIONS.includes(direction as Direction)) throw badRequest('That is not a direction a goal can have.');
  if (input.aggregation && !AGGREGATIONS.includes(input.aggregation as Aggregation)) throw badRequest('That is not a way Vantage can aggregate a measure.');
  if (input.measure_scope && !['subject', 'unit'].includes(input.measure_scope)) throw badRequest('A goal measures either one person or one unit.');
  if (direction !== 'completion' && input.metric_id && (target == null || !Number.isFinite(Number(target)))) {
    throw badRequest('Say what the target is, in the unit the metric is measured in.');
  }
  if (input.metric_id) {
    const id = String(input.metric_id);
    const known = id === durationMetricId()
      || id.startsWith('quantity:')
      || ctx.runtime.metrics.value_types.some((t) => moneyMetricId(t.key) === id);
    if (!known) throw badRequest('That is not a metric this instance measures.');
  }
  if (input.filters) {
    const allowed = new Set(['category', 'area', 'organization', 'system', 'user_id', 'unit_id']);
    for (const key of Object.keys(input.filters)) if (!allowed.has(key)) throw badRequest(`A goal cannot be filtered by "${key}".`);
  }
}
