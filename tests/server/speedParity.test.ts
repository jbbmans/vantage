/**
 * The speed work of ADR-0056 changes how figures are worked out, never what they are. Each rewrite is checked here against
 * the code it replaced (main at c9bedc6), kept below as the reference: the metric engine and the unit figures, goal
 * progress read once per source, and the handoff lists built with every scope at once. Random entries (spans, ongoing,
 * undated, deleted, private and shared, several units, every aggregation, filters, windows that cut a span) give
 * identical answers. Password hashing leaves the event loop, and what each route decides is decided after the hash.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, PASSWORD, type TestApp } from './helpers.ts';
import { newId } from '../../server/lib/ids.ts';
import { seedRoles } from '../../server/services/org.ts';
import { scopeFor, subtreeIds, can, PERMISSIONS, type Scope } from '../../server/authz/scope.ts';
import { currentSessionUser } from '../../server/auth/sessions.ts';
import { periodClause } from '../../server/services/timeframes.ts';
import { metricsReport, measuresFor, monthlyBuckets, BY_LAST_DAY, type MetricScopeOptions } from '../../server/services/metrics.ts';
import { goalsProgress, goalProgressFor, legacyMetricId, countsEntries, DIRECTIONS, AGGREGATIONS, type GoalRow } from '../../server/services/goals.ts';
import { handoffCandidates } from '../../server/services/cases.ts';
import { bulkHandoffCandidates } from '../../server/services/bulkWork.ts';
import { readable, mayClaim, mayReassign, getItem } from '../../server/services/work.ts';
import { applyAccounts, type RosterRow } from '../../server/services/accountImport.ts';
import { hashPassword, hashPasswords, verifyPassword } from '../../server/lib/crypto.ts';
import {
  measuresOfAll, matchesFilters, canonicalMetricId, catalog, totals, totalFor, series, progress, unitKeyOf, isTimeUnit,
  moneyMetricId, quantityMetricId, durationMetricId,
  type Measure, type MetricTotal, type Aggregation, type AggregateOptions, type Bucket, type Direction, type OutcomeRow,
} from '../../shared/metricEngine.ts';
import { DEFAULT_METRICS, isSummable, type MetricsConfig } from '../../shared/constants.ts';
import type { AppContext, SessionUser } from '../../server/context.ts';
import type { GoalProgress } from '../../shared/types.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The reference: the engine, the unit figures, goal progress and the handoff lists as they were on main at c9bedc6.
// ---------------------------------------------------------------------------------------------------------------------

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function refMeasuresOf(row: OutcomeRow, cfg: MetricsConfig = DEFAULT_METRICS): Measure[] {
  const out: Measure[] = [];
  const date = String(row.date || '').slice(0, 10);
  const dimensions: Record<string, string | null> = {
    category: row.category ?? null, area: row.eval_area ?? null, organization: row.organization ?? null,
    system: row.system ?? null, user_id: row.user_id ?? null, unit_id: row.unit_id ?? null,
  };
  const amount = num(row.dollar_amount);
  if (amount != null && amount !== 0) {
    const typeKey = String(row.dollar_type ?? '').trim().toLowerCase();
    const defined = cfg.value_types.find((t) => t.key.toLowerCase() === typeKey);
    const label = defined?.label || (typeKey ? String(row.dollar_type) : cfg.currency_label);
    out.push({
      outcomeId: row.id, metricId: moneyMetricId(row.dollar_type), metricLabel: `${cfg.currency_label}, ${label}`,
      kind: 'money', unit: cfg.currency_label, unitKey: `money:${typeKey || 'unclassified'}`,
      value: amount, date, headline: isSummable(row.dollar_type, cfg), dimensions,
    });
  }
  const quantity = num(row.quantity);
  const unit = (row.unit_label || 'items').trim();
  const hoursField = num(row.hours);
  const hours = hoursField != null && hoursField !== 0 ? hoursField : quantity != null && quantity !== 0 && isTimeUnit(unit) ? quantity : null;
  if (quantity != null && quantity !== 0 && !isTimeUnit(unit)) {
    out.push({ outcomeId: row.id, metricId: quantityMetricId(unit), metricLabel: unit, kind: 'quantity', unit, unitKey: unitKeyOf(unit), value: quantity, date, headline: true, dimensions });
  }
  if (hours != null) {
    out.push({ outcomeId: row.id, metricId: durationMetricId(), metricLabel: 'Hours', kind: 'duration', unit: 'hours', unitKey: 'hour', value: hours, date, headline: true, dimensions });
  }
  return out;
}
const refMeasuresOfAll = (rows: OutcomeRow[], cfg: MetricsConfig = DEFAULT_METRICS) => rows.flatMap((r) => refMeasuresOf(r, cfg));

function refDedupe(measures: Measure[]): Measure[] {
  const seen = new Set<string>();
  const out: Measure[] = [];
  for (const m of measures) {
    const key = `${m.outcomeId} ${m.metricId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
function refAggregate(aggregation: Aggregation, values: number[]): number {
  if (!values.length) return 0;
  switch (aggregation) {
    case 'max': return Math.max(...values);
    case 'min': return Math.min(...values);
    case 'average': return round(values.reduce((a, b) => a + b, 0) / values.length);
    case 'latest': return values[values.length - 1];
    case 'distinct': return values.length;
    case 'sum':
    default: return round(values.reduce((a, b) => a + b, 0));
  }
}

function refSelect(measures: Measure[], opts: AggregateOptions = {}): Measure[] {
  return refDedupe(measures).filter((m) => {
    if ((opts.from || opts.to) && !m.date) return false;
    if (opts.from && m.date < opts.from) return false;
    if (opts.to && m.date > opts.to) return false;
    return matchesFilters(m, opts.filters);
  });
}

function refTotals(measures: Measure[], opts: AggregateOptions = {}): MetricTotal[] {
  const aggregation = opts.aggregation || 'sum';
  const groups = new Map<string, Measure[]>();
  for (const m of refSelect(measures, opts)) {
    const list = groups.get(m.metricId);
    if (list) list.push(m); else groups.set(m.metricId, [m]);
  }
  const out: MetricTotal[] = [];
  for (const [metricId, list] of groups) {
    const ordered = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const head = ordered[0];
    out.push({
      metricId, metricLabel: head.metricLabel, kind: head.kind, unit: head.unit, unitKey: head.unitKey,
      aggregation, value: refAggregate(aggregation, ordered.map((m) => m.value)),
      outcomes: new Set(ordered.map((m) => m.outcomeId)).size,
      headline: head.headline,
      contributors: [...new Set(ordered.map((m) => m.outcomeId))],
    });
  }
  return out.sort((a, b) => Number(b.headline) - Number(a.headline) || Math.abs(b.value) - Math.abs(a.value));
}

function refTotalFor(measures: Measure[], metricId: string, opts: AggregateOptions = {}): MetricTotal | null {
  const id = canonicalMetricId(metricId);
  return refTotals(measures, opts).find((t) => t.metricId === id) || null;
}

function refHeadline(measures: Measure[], opts: AggregateOptions = {}) {
  const all = refTotals(measures, opts);
  return { headline: all.filter((t) => t.headline), tracked: all.filter((t) => !t.headline) };
}

function refSeries(measures: Measure[], metricId: string, buckets: Bucket[], opts: AggregateOptions = {}) {
  const id = canonicalMetricId(metricId);
  const selected = refSelect(measures, opts).filter((m) => m.metricId === id);
  return buckets.map((b) => {
    const inBucket = selected.filter((m) => m.date >= b.from && m.date <= b.to);
    return {
      key: b.key, label: b.label,
      value: refAggregate(opts.aggregation || 'sum', inBucket.map((m) => m.value)),
      outcomes: new Set(inBucket.map((m) => m.outcomeId)).size,
      contributors: [...new Set(inBucket.map((m) => m.outcomeId))],
    };
  });
}

const clampPercent = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n * 10) / 10)) : 0);
function refProgress(input: { measures: Measure[]; metricId: string; direction: Direction; baseline?: number | null; target?: number | null; aggregation?: Aggregation; from?: string | null; to?: string | null; filters?: AggregateOptions['filters']; completed?: boolean }) {
  const total = refTotalFor(input.measures, input.metricId, { aggregation: input.aggregation, filters: input.filters, from: input.from, to: input.to });
  const current = total?.value ?? 0;
  const outcomes = total?.outcomes ?? 0;
  const contributors = total?.contributors ?? [];
  const baseline = Number(input.baseline ?? 0);
  const target = input.target == null ? null : Number(input.target);
  if (input.direction === 'completion') { const met = Boolean(input.completed); return { current, percent: met ? 100 : 0, met, outcomes, contributors }; }
  if (target == null) return { current, percent: 0, met: false, outcomes, contributors };
  if (input.direction === 'threshold') { const met = current >= target; return { current, percent: met ? 100 : clampPercent((current / target) * 100), met, outcomes, contributors }; }
  if (input.direction === 'decrease') { const span = baseline - target; const met = current <= target; return { current, percent: span <= 0 ? (met ? 100 : 0) : clampPercent(((baseline - current) / span) * 100), met, outcomes, contributors }; }
  const span = target - baseline;
  const met = current >= target;
  return { current, percent: span <= 0 ? (met ? 100 : 0) : clampPercent(((current - baseline) / span) * 100), met, outcomes, contributors };
}

function shiftBack(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const span = Math.max(end - start, 0) + 86_400_000;
  return { from: new Date(start - span).toISOString().slice(0, 10), to: new Date(end - span).toISOString().slice(0, 10) };
}

/** The unit figures as /metrics answered them: the old report, then the old response that dropped the outcome ids. */
function refReport(ctx: AppContext, user: SessionUser, scope: Scope, opts: MetricScopeOptions) {
  const measures = measuresFor(ctx, user, scope, opts);
  const prior = shiftBack(opts.from, opts.to);
  const priorMeasures = measuresFor(ctx, user, scope, { ...opts, ...prior });
  const base: AggregateOptions = { aggregation: opts.aggregation, filters: opts.filters };
  const { headline: head, tracked } = refHeadline(measures, base);
  const buckets = monthlyBuckets(opts.from, opts.to);
  const dimensionTotals = (dimension: string) => {
    const valueOf = (m: Measure) => m.dimensions[dimension] ?? 'Unassigned';
    const values = new Set(refSelect(measures, base).map(valueOf));
    return [...values].sort().map((value) => ({ dimension, value, totals: refTotals(measures.filter((m) => valueOf(m) === value), base) })).filter((b) => b.totals.length);
  };
  const figure = ({ contributors: _ids, ...rest }: MetricTotal) => rest;
  const point = ({ contributors: _ids, ...rest }: ReturnType<typeof refSeries>[number]) => rest;
  const breakdown = (b: { dimension: string; value: string; totals: MetricTotal[] }) => ({ dimension: b.dimension, value: b.value, totals: b.totals.map(figure) });
  return {
    period: { from: opts.from, to: opts.to },
    prior,
    headline: head.map(figure),
    tracked: tracked.map(figure),
    priorHeadline: refHeadline(priorMeasures, base).headline.map(figure),
    monthly: head.slice(0, 4).map((t) => ({ metricId: t.metricId, metricLabel: t.metricLabel, unit: t.unit, points: refSeries(measures, t.metricId, buckets, base).map(point) })),
    byCategory: dimensionTotals('category').map(breakdown),
    byArea: dimensionTotals('area').map(breakdown),
    catalog: catalog(measures),
    outcomesWithMeasures: new Set(refSelect(measures, base).map((m) => m.outcomeId)).size,
  };
}

const ACTIVITY_COLUMNS = `t.id, t.user_id, t.unit_id, t.date, t.end_date, t.ongoing, t.title, t.category, t.eval_area, t.quantity, t.unit_label,
  t.dollar_amount, t.dollar_type, t.organization, t.system, t.result, NULL AS hours`;
const TRAINING_COLUMNS = `t.id, t.user_id, t.unit_id, t.date, t.end_date, t.ongoing, t.title, NULL AS category, NULL AS eval_area,
  NULL AS quantity, NULL AS unit_label, NULL AS dollar_amount, NULL AS dollar_type, NULL AS organization,
  NULL AS system, NULL AS result, t.hours`;
type Row = OutcomeRow & { date: string };
type Load = (table: 'activities' | 'trainings', columns: string) => Row[];
const refCollect = (load: Load): Row[] => [
  ...load('activities', ACTIVITY_COLUMNS).map((r) => ({ ...r, id: `activities:${r.id}` })),
  ...load('trainings', TRAINING_COLUMNS).map((r) => ({ ...r, id: `trainings:${r.id}` })),
];
const refCounted = (rows: Row[], from: string) => rows.map((r) => (r.date < from ? { ...r, date: from } : r));

/**
 * One person's entries in one window, as goals read them. The statement is the old one with the person's date index
 * named, which this change adds: without it the planner reads a wide window by a scan and a narrow one by an index, so
 * the order of one day's entries (and with it a "latest" figure) followed the window. The test below shows the index
 * changes the order alone, never which rows are read.
 */
const PERSON_INDEX = { activities: 'INDEXED BY idx_activities_user_date', trainings: 'INDEXED BY idx_trainings_user_date' } as const;
function refSubjectMeasures(ctx: AppContext, subjectId: string, opts: { from: string; to: string; unitId?: string | null; sharedOnly?: boolean }, hinted = true): Measure[] {
  const rows = refCollect((table, columns) => {
    const period = periodClause(table, 't', opts.from, opts.to);
    const where = ['t.deleted_at IS NULL', 't.user_id = ?', period.sql];
    const params: unknown[] = [subjectId, ...period.params];
    if (opts.sharedOnly && opts.unitId) { where.push("t.visibility = 'unit' AND t.unit_id IN (SELECT value FROM json_each(?))"); params.push(JSON.stringify(subtreeIds(ctx, opts.unitId))); }
    return ctx.db.prepare(`SELECT ${columns} FROM ${table} t ${hinted ? PERSON_INDEX[table] : ''} WHERE ${where.join(' AND ')}`).all(...params) as Row[];
  });
  return refMeasuresOfAll(refCounted(rows, opts.from), ctx.runtime.metrics);
}
function refUnitMeasures(ctx: AppContext, unitIds: readonly string[], opts: { from: string; to: string }): Measure[] {
  const rows = refCollect((table, columns) => {
    const period = periodClause(table, 't', opts.from, opts.to);
    return ctx.db.prepare(`SELECT ${columns} FROM ${table} t ${BY_LAST_DAY[table]} WHERE t.deleted_at IS NULL AND t.visibility = 'unit' AND t.unit_id IN (SELECT value FROM json_each(?)) AND ${period.sql}`)
      .all(JSON.stringify(unitIds), ...period.params) as Row[];
  });
  return refMeasuresOfAll(refCounted(rows, opts.from), ctx.runtime.metrics);
}

function parseFilters(value: unknown): Record<string, string | null> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, string | null>;
  try { return JSON.parse(String(value || '{}')) as Record<string, string | null>; } catch { return {}; }
}
const goalWindow = (g: GoalRow) => ({ from: g.period_start || '1970-01-01', to: g.period_end || '9999-12-31' });
const refMeasuresUnit = (ctx: AppContext, g: GoalRow) => g.measure_scope === 'unit' && Boolean(g.unit_id) && can(scopeFor(ctx, { id: g.user_id }), PERMISSIONS.VIEW_RECORDS, g.unit_id);
function refGoalMeasures(ctx: AppContext, g: GoalRow): Measure[] {
  const window = goalWindow(g);
  if (g.measure_scope === 'unit' && g.unit_id) {
    if (!refMeasuresUnit(ctx, g)) return [];
    const setter = scopeFor(ctx, { id: g.user_id });
    return refUnitMeasures(ctx, subtreeIds(ctx, g.unit_id).filter((u) => can(setter, PERMISSIONS.VIEW_RECORDS, u)), window);
  }
  return refSubjectMeasures(ctx, g.assignee_id || g.user_id, { ...window, unitId: g.unit_id, sharedOnly: g.visibility === 'unit' && Boolean(g.unit_id) });
}

/** goalProgressFor as it was: one read per goal, every metric totalled to find its own. */
function refGoalProgress(ctx: AppContext, goal: GoalRow): GoalProgress {
  const manual = goal.metric === 'manual' && !goal.metric_id;
  const filters = { ...parseFilters(goal.filters), ...(goal.category && !goal.metric_id ? { category: goal.category } : {}) };
  const saved = goal.metric_id || legacyMetricId(goal);
  const metricId = saved ? canonicalMetricId(saved) : saved;
  const direction = (DIRECTIONS.includes(goal.direction as Direction) ? goal.direction : 'increase') as Direction;
  const aggregation = (AGGREGATIONS.includes(goal.aggregation as Aggregation) ? goal.aggregation : 'sum') as Aggregation;
  const target = goal.target_value == null ? null : Number(goal.target_value);
  const baseline = goal.baseline_value == null ? 0 : Number(goal.baseline_value);
  const window = { from: goal.period_start || null, to: goal.period_end || null };
  const period = window.from || window.to ? `between ${window.from || 'the beginning'} and ${window.to || 'today'}` : 'over the whole record';
  const who = goal.measure_scope === 'unit' && goal.unit_id ? 'across the unit' : 'from the work of the person it is set for';
  if (countsEntries(goal)) {
    const current = Number(goal.current_value) || 0;
    return {
      current, percent: target ? Math.min(100, Math.max(0, (current / target) * 100)) : 0, met: target != null && current >= target, outcomes: 0, contributors: [],
      basis: 'This goal counts how many entries were made, which is not a measure of the work. It is kept as recorded. Set a goal on what the work produced instead.',
      auto: true, measuresEntries: true, metricId: null, unit: 'entries',
    };
  }
  if (manual || !metricId) {
    const current = Number(goal.current_value) || 0;
    const met = direction === 'completion' ? Boolean(goal.completed_at) : direction === 'decrease' ? (target != null && current <= target) : (target != null && current >= target);
    const span = direction === 'decrease' ? baseline - (target ?? 0) : (target ?? 0) - baseline;
    const moved = direction === 'decrease' ? baseline - current : current - baseline;
    return {
      current, percent: direction === 'completion' ? (met ? 100 : 0) : span <= 0 ? (met ? 100 : 0) : Math.max(0, Math.min(100, Math.round((moved / span) * 1000) / 10)),
      met, outcomes: 0, contributors: [],
      basis: goal.metric === 'activity_dollars'
        ? 'This goal was set before Vantage separated value types, so its figure is entered by hand. Point it at one value type to track it automatically.'
        : 'Entered by hand.',
      auto: false, measuresEntries: false, metricId: null, unit: goal.unit_label,
    };
  }
  const opts = goalWindow(goal);
  const measures = refGoalMeasures(ctx, goal);
  const result = refProgress({ measures, metricId, direction, baseline, target, aggregation, from: opts.from, to: opts.to, filters, completed: Boolean(goal.completed_at) });
  const filterText = Object.entries(filters).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} is ${v ?? 'unset'}`).join(', ');
  const counted = refTotals(measures, { filters, from: opts.from, to: opts.to });
  let mismatch = '';
  if (result.outcomes === 0 && metricId.startsWith('quantity:')) {
    const present = [...new Set(counted.filter((t) => t.kind === 'quantity').map((t) => t.unit))];
    if (present.length) mismatch = ` Nothing was counted, because the work in this period is measured in ${present.join(', ')} rather than ${goal.unit_label || 'items'}.`;
  }
  return {
    ...result,
    basis: `Counted ${aggregation === 'sum' ? 'by adding' : `by taking the ${aggregation}`} ${who} ${period}${filterText ? `, where ${filterText}` : ''}.${mismatch}`,
    auto: true, measuresEntries: false, metricId,
    unit: counted.find((t) => t.metricId === metricId)?.unit ?? goal.unit_label,
  };
}

/** The handoff list as it was: the roster read per case, one scopeFor per person. */
function refHandoff(ctx: AppContext, user: SessionUser, scope: Scope, id: string, scopes = new Map<string, Scope>()) {
  const row = getItem(ctx, id);
  if (!row) throw new Error('No such work item.');
  if (!readable(scope, user, row)) throw new Error('That work is not yours to open.');
  if (row.claimed_by !== user.id && !mayReassign(scope, user, row)) throw new Error('Only the person holding this work, or a leader who can reassign it, can hand it off.');
  if (!row.unit_id) return [];
  const members = ctx.db.prepare(
    `SELECT u.* , r.abbr AS rank_abbr FROM unit_members um JOIN users u ON u.id = um.user_id LEFT JOIN ranks r ON r.id = u.rank_id
      WHERE um.unit_id = ? AND u.active = 1 AND u.id <> ? ORDER BY r.sort DESC, u.last_name`,
  ).all(row.unit_id, row.claimed_by || '') as Array<SessionUser & { rank_abbr: string | null }>;
  return members
    .filter((m) => { const s = scopes.get(m.id) ?? scopeFor(ctx, m); scopes.set(m.id, s); return readable(s, m, row) && mayClaim(s, m, row); })
    .map((m) => ({ id: m.id, name: `${m.first_name} ${m.last_name}`, rank: m.rank_abbr }));
}
function refBulkHandoff(ctx: AppContext, user: SessionUser, scope: Scope, ids: string[]) {
  const people = new Map<string, { id: string; name: string; rank: string | null }>();
  const scopes = new Map<string, Scope>();
  for (const id of ids) {
    const row = getItem(ctx, id);
    if (!row || !readable(scope, user, row) || (row.claimed_by !== user.id && !mayReassign(scope, user, row))) continue;
    for (const person of refHandoff(ctx, user, scope, id, scopes)) people.set(person.id, person);
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A handoff list as it was, with people of the same rank and last name put by first name: the order the list now
 * promises. The old statement sorted by rank and last name only and left the rest to the query plan.
 */
function byFirstNameWithinTies(list: ReadonlyArray<{ id: string; name: string; rank: string | null }>) {
  const read = ctx.db.prepare('SELECT r.sort, u.last_name, u.first_name FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?');
  const keyed = list.map((person) => ({ person, key: read.get(person.id) as { sort: number | null; last_name: string; first_name: string } }));
  const out: typeof list[number][] = [];
  for (let i = 0; i < keyed.length;) {
    let j = i + 1;
    while (j < keyed.length && keyed[j].key.sort === keyed[i].key.sort && keyed[j].key.last_name === keyed[i].key.last_name) j += 1;
    const tie = keyed.slice(i, j).sort((a, b) => (a.key.first_name < b.key.first_name ? -1 : a.key.first_name > b.key.first_name ? 1 : 0));
    out.push(...tie.map((k) => k.person));
    i = j;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Random entries, the same every run.
// ---------------------------------------------------------------------------------------------------------------------

function seeded(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  return { next, pick, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), chance: (p: number) => next() < p };
}

const DAY = 86_400_000;
const BASE = Date.UTC(2026, 5, 15);
const dayAt = (offset: number) => new Date(BASE + offset * DAY).toISOString().slice(0, 10);

const UNITS = ['G8', 'G8-A', 'G8-A1', 'G8-B'];
const CATEGORIES = ['Fiscal & Financial', 'Readiness', 'Training & Education', null];
const AREAS = ['Leadership', 'MOS / Mission Accomplishment', 'Unassigned', null];
const VALUE_TYPES = ['obligated', 'de-obligated', 'Obligated ', 'travel', '', null];
const UNIT_LABELS = ['ULOs', 'ULO', ' ulos ', 'items', null, 'hours', 'Classes', 'class', 'discrepancies', 'aged items'];

let app: TestApp;
let ctx: AppContext;
let op: { token: string; id: string };
let people: string[] = [];
const items: string[] = [];

function addUnit(id: string, parent: string) {
  ctx.db.prepare('INSERT INTO units (id, code, name, echelon, parent_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, id, `Unit ${id}`, 'section', parent, new Date().toISOString());
  seedRoles(ctx, id);
}

function seatPerson(r: ReturnType<typeof seeded>, i: number, lastNames: string[]): string {
  const at = new Date().toISOString();
  const id = newId();
  ctx.db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, active, created_at, updated_at) VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?)`)
    .run(id, `parity${i}`, r.pick(['Avery', 'Blake', 'Casey', 'Drew']), r.pick(lastNames), r.pick(['Pvt', 'LCpl', 'Cpl', 'Sgt', 'SSgt']), r.chance(0.08) ? 0 : 1, at, at);
  const homes = UNITS.filter(() => r.chance(0.45));
  for (const unit of homes.length ? homes : [r.pick(UNITS)]) {
    ctx.db.prepare('INSERT INTO unit_members (unit_id, user_id, billet, is_primary, joined_at) VALUES (?, ?, NULL, 0, ?)').run(unit, id, at);
    ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, NULL, ?)')
      .run(id, `${unit}:${r.pick(['marine', 'marine', 'nco', 'snco', 'fire-team-leader'])}`, unit, at);
  }
  return id;
}

function seedEntries(r: ReturnType<typeof seeded>, count: number) {
  const at = new Date().toISOString();
  const activity = ctx.db.prepare(`INSERT INTO activities (id, user_id, unit_id, date, end_date, ongoing, title, category, eval_area, quantity, unit_label, dollar_amount, dollar_type, organization, system, status, visibility, deleted_at, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, 1)`);
  const training = ctx.db.prepare(`INSERT INTO trainings (id, user_id, unit_id, date, end_date, ongoing, title, hours, status, visibility, deleted_at, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, 1)`);
  const owners = [op.id, ...people];
  ctx.db.transaction(() => {
    for (let i = 0; i < count; i += 1) {
      const start = r.int(-900, 120);
      const dated = !r.chance(0.03);
      // Only a dated entry runs over days or is still running (the timeframe triggers refuse anything else).
      const span = dated && r.chance(0.2) ? r.int(1, 200) : 0;
      const ongoing = dated && span === 0 && r.chance(0.05) ? 1 : 0;
      // Whole and fractional amounts, so sums that depend on order would show it.
      const amount = r.chance(0.6) ? (r.chance(0.2) ? 0 : Math.round(r.next() * 500000) / 100 * (r.chance(0.1) ? -1 : 1)) : null;
      const quantity = r.chance(0.6) ? (r.chance(0.1) ? 0 : r.chance(0.3) ? Math.round(r.next() * 1000) / 10 : r.int(1, 40)) : null;
      activity.run(
        newId(), r.pick(owners), r.chance(0.1) ? null : r.pick(UNITS), dated ? dayAt(start) : null, span ? dayAt(start + span) : null, ongoing,
        `Entry ${i}`, r.pick(CATEGORIES), r.pick(AREAS), quantity, r.pick(UNIT_LABELS), amount, r.pick(VALUE_TYPES),
        r.pick(['HQMC', 'MARFORPAC', null]), r.pick(['GCSS', 'DTS', null]), r.chance(0.75) ? 'unit' : 'private', r.chance(0.05) ? at : null, at, at,
      );
      if (r.chance(0.2)) {
        training.run(newId(), r.pick(owners), r.chance(0.1) ? null : r.pick(UNITS), dated ? dayAt(start) : null, span ? dayAt(start + Math.min(span, 10)) : null, ongoing,
          `Course ${i}`, r.chance(0.1) ? null : r.int(1, 40) / 2, r.chance(0.7) ? 'unit' : 'private', r.chance(0.05) ? at : null, at, at);
      }
    }
  })();
  ctx.db.exec('ANALYZE');
}

before(async () => {
  app = await startApp();
  ctx = app.ctx;
  op = await app.setupOperator();
  addUnit('G8-A', 'G8');
  addUnit('G8-A1', 'G8-A');
  addUnit('G8-B', 'G8');
  const r = seeded(50);
  people = Array.from({ length: 14 }, (_, i) => seatPerson(r, i, ['Adams', 'Baker', 'Baker', 'Cruz', 'Diaz']));
  // Cases are opened through the route before the long checks below hold the loop (the client's idle connection would
  // then be closed under it); some are held by someone else.
  for (let i = 0; i < 24; i += 1) {
    const res = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: r.pick(UNITS), title: `Reconcile claim ${i}`, reference: `PARITY-${i}` } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    items.push(res.body.id);
    if (r.chance(0.4)) ctx.db.prepare('UPDATE work_items SET claimed_by = ? WHERE id = ?').run(r.pick(people), res.body.id);
  }
  seedEntries(r, 2500);
});
after(async () => { await app.close(); });

const sessionUser = (id: string) => currentSessionUser(ctx, id)!;

// ---------------------------------------------------------------------------------------------------------------------
// The engine and the unit figures.
// ---------------------------------------------------------------------------------------------------------------------

test('the measures of a row are what they were, whatever value types and units the rows name', () => {
  const r = seeded(7);
  const cfg = ctx.runtime.metrics;
  const rows: OutcomeRow[] = Array.from({ length: 3000 }, (_, i) => ({
    id: `activities:${i}`, date: r.chance(0.05) ? null : dayAt(r.int(-400, 30)), category: r.pick(CATEGORIES), eval_area: r.pick(AREAS),
    quantity: r.pick([null, 0, 3, 2.5, '7', 'x', -4]) as number | null, unit_label: r.pick(UNIT_LABELS), hours: r.pick([null, 0, 1.5, 8]) as number | null,
    dollar_amount: r.pick([null, 0, 12.34, '99.5', -10]) as number | null, dollar_type: r.pick(VALUE_TYPES), organization: null, system: null,
    user_id: r.pick(['a', 'b']), unit_id: r.pick(UNITS),
  }));
  assert.deepEqual(measuresOfAll(rows, cfg), refMeasuresOfAll(rows, cfg));
});

test('totals, series and progress are what the engine gave before, for every aggregation, filter and window', () => {
  const r = seeded(11);
  const rows: OutcomeRow[] = Array.from({ length: 2500 }, (_, i) => ({
    id: `${r.pick(['activities', 'trainings'])}:${i % 2200}`, date: r.chance(0.04) ? null : dayAt(r.int(-500, 40)),
    category: r.pick(CATEGORIES), eval_area: r.pick(AREAS), quantity: r.chance(0.6) ? Math.round(r.next() * 1000) / 10 : null,
    unit_label: r.pick(UNIT_LABELS), hours: r.chance(0.2) ? r.int(1, 12) : null, dollar_amount: r.chance(0.6) ? Math.round(r.next() * 100000) / 100 : null,
    dollar_type: r.pick(VALUE_TYPES), organization: null, system: null, user_id: r.pick(['a', 'b', 'c']), unit_id: r.pick(UNITS),
  }));
  // Rows repeat ids on purpose: the first measure of an outcome and metric is the one counted.
  const measures = measuresOfAll(rows, ctx.runtime.metrics);
  const metricIds = [...new Set(measures.map((m) => m.metricId)), 'quantity:classe', 'quantity:nothing'];
  const months = monthlyBuckets(dayAt(-500), dayAt(40));
  const overlapping: Bucket[] = [
    { key: 'a', from: dayAt(-300), to: dayAt(-100), label: 'a' }, { key: 'b', from: dayAt(-200), to: dayAt(0), label: 'b' },
    { key: 'c', from: dayAt(-50), to: dayAt(-60), label: 'c' }, { key: 'd', from: '', to: dayAt(-450), label: 'd' },
  ];
  for (const aggregation of AGGREGATIONS) {
    for (const opts of [
      {}, { from: dayAt(-120), to: dayAt(0) }, { from: dayAt(-30) }, { to: dayAt(-200) },
      { filters: { category: 'Readiness' } }, { filters: { area: null } }, { filters: { unit_id: 'G8-A', category: undefined } },
    ] as AggregateOptions[]) {
      const o = { ...opts, aggregation };
      assert.deepEqual(totals(measures, o), refTotals(measures, o), `totals, ${aggregation} ${JSON.stringify(opts)}`);
      for (const id of metricIds) {
        assert.deepEqual(totalFor(measures, id, o), refTotalFor(measures, id, o), `totalFor ${id}`);
        for (const buckets of [months, overlapping]) assert.deepEqual(series(measures, id, buckets, o), refSeries(measures, id, buckets, o), `series ${id}`);
        for (const direction of DIRECTIONS) {
          const input = { measures, metricId: id, direction, baseline: 5, target: 400, aggregation, from: o.from, to: o.to, filters: o.filters, completed: direction === 'completion' };
          assert.deepEqual(progress(input), refProgress(input), `progress ${id} ${direction}`);
        }
      }
    }
  }
});

test('the unit figures are the same figures, for every scope, window, aggregation and filter the page asks for', () => {
  const user = sessionUser(op.id);
  const scope = scopeFor(ctx, user);
  const windows = [
    { from: '1990-01-01', to: dayAt(0) }, { from: dayAt(-89), to: dayAt(0) }, { from: dayAt(-400), to: dayAt(-30) },
    { from: dayAt(-10), to: dayAt(-10) }, { from: dayAt(-60), to: dayAt(60) },
  ];
  const scopes: Array<Partial<MetricScopeOptions>> = [
    { unitId: 'G8' }, { unitId: 'G8-A' }, {}, { mineOnly: true }, { subjectId: people[1] }, { subjectId: people[2], subjectUnitIds: ['G8', 'G8-B'] },
  ];
  let compared = 0;
  let drawn = 0;
  for (const w of windows) for (const s of scopes) for (const aggregation of ['sum', 'latest', 'max', 'average'] as Aggregation[]) for (const filters of [undefined, { category: 'Readiness' }]) {
    const opts: MetricScopeOptions = { ...w, ...s, aggregation, filters };
    const report = metricsReport(ctx, user, scope, opts);
    assert.deepEqual(report, refReport(ctx, user, scope, opts), JSON.stringify(opts));
    compared += 1;
    if (report.headline.length > 1 && report.byCategory.length && report.monthly.some((m) => m.points.some((p) => p.outcomes))) drawn += 1;
  }
  assert.equal(compared, windows.length * scopes.length * 8);
  assert.ok(drawn > compared / 3, `${drawn} of ${compared} reports drew figures, breakdowns and series`);
});

test('a series over more than a hundred thousand values still takes its largest and smallest', () => {
  // Math.max(...values) threw past about that many arguments; the pairwise reduction gives what it gave below it.
  const values = Array.from({ length: 300_000 }, (_, i) => ((i * 7919) % 100_003) - 50_000);
  const measures: Measure[] = values.map((value, i) => ({ outcomeId: `activities:${i}`, metricId: 'quantity:ulo', metricLabel: 'ULOs', kind: 'quantity', unit: 'ULOs', unitKey: 'ulo', value, date: dayAt(-(i % 300)), headline: true, dimensions: {} }));
  assert.equal(totalFor(measures, 'quantity:ulo', { aggregation: 'max' })!.value, 50_002);
  assert.equal(totalFor(measures, 'quantity:ulo', { aggregation: 'min' })!.value, -50_000);
  assert.equal(totalFor(measures.slice(0, 50_000), 'quantity:ulo', { aggregation: 'max' })!.value, refTotalFor(measures.slice(0, 50_000), 'quantity:ulo', { aggregation: 'max' })!.value);
});

// ---------------------------------------------------------------------------------------------------------------------
// Goal progress.
// ---------------------------------------------------------------------------------------------------------------------

function randomGoals(r: ReturnType<typeof seeded>, count: number): GoalRow[] {
  const at = new Date().toISOString();
  const setters = [op.id, ...people.slice(0, 6)];
  return Array.from({ length: count }, (_, i) => {
    const kind = r.pick(['typed', 'typed', 'typed', 'legacy', 'manual', 'count']);
    const metricId = kind === 'typed' ? r.pick(['money:obligated', 'money:travel', 'money:unclassified', 'quantity:ulo', 'quantity:item', 'quantity:class', 'quantity:classe', 'duration:hours', 'quantity:discrepancy', 'money:nothing']) : null;
    const metric = kind === 'legacy' ? r.pick(['activity_quantity', 'training_hours', 'activity_dollars']) : kind === 'count' ? 'activity_count' : kind === 'manual' ? 'manual' : r.pick(['manual', 'activity_quantity']);
    const unitWide = r.chance(0.35);
    const start = r.chance(0.15) ? null : dayAt(r.int(-700, 0));
    const end = r.chance(0.15) ? null : dayAt(r.int(start ? Math.round((Date.parse(start) - BASE) / DAY) : -700, 120));
    return {
      id: `goal${i}`, user_id: r.pick(setters), assignee_id: r.chance(0.25) ? r.pick(people) : null,
      unit_id: unitWide || r.chance(0.4) ? r.pick([...UNITS, 'G8-gone']) : null, visibility: r.chance(0.5) ? 'unit' : 'private',
      title: `Goal ${i}`, description: null, type: 'quarterly', category: r.chance(0.2) ? r.pick(CATEGORIES) : null,
      metric, metric_id: metricId, direction: r.pick([...DIRECTIONS, 'sideways']), baseline_value: r.chance(0.3) ? null : r.int(0, 50),
      aggregation: r.pick([...AGGREGATIONS, 'median']),
      filters: r.pick(['{}', '{"category":"Readiness"}', '{"area":null}', `{"user_id":"${r.pick(people)}"}`, '{"unit_id":"G8-A1"}', 'not json', '']),
      measure_scope: unitWide ? 'unit' : 'subject', current_value: r.int(0, 300), target_value: r.chance(0.1) ? null : r.int(1, 2000),
      unit_label: r.pick(UNIT_LABELS), status: 'active', period_start: start, period_end: end, completed_at: r.chance(0.2) ? at : null,
      version: 1, created_at: at, updated_at: at,
    } as GoalRow;
  });
}

test('every goal\'s progress is what one read per goal gave, however many goals share a source', () => {
  const goals = randomGoals(seeded(23), 160);
  const all = goalsProgress(ctx, goals);
  goals.forEach((goal, i) => {
    const expected = refGoalProgress(ctx, goal);
    assert.deepEqual(all[i], expected, `goal ${i}: ${JSON.stringify(goal)}`);
    assert.deepEqual(goalProgressFor(ctx, goal), expected);
  });
  // The goals above are many to a source, which is what the batch is for, and most count something.
  assert.ok(new Set(goals.map((g) => `${g.measure_scope}/${g.assignee_id || g.user_id}`)).size < goals.length / 4);
  assert.ok(all.filter((p) => p.outcomes > 0).length > goals.length / 4, 'enough goals count entries for the comparison to mean something');
});

test('a person\'s goals read the same entries by their date index as without it, in one order whatever the window', () => {
  for (const subject of [op.id, ...people.slice(0, 5)]) {
    for (const window of [{ from: '1970-01-01', to: '9999-12-31' }, { from: dayAt(-30), to: dayAt(30) }, { from: dayAt(-400), to: dayAt(-100) }]) {
      for (const shared of [false, true]) {
        const opts = { ...window, unitId: 'G8', sharedOnly: shared };
        const ids = (ms: Measure[]) => ms.map((m) => `${m.outcomeId} ${m.metricId} ${m.date} ${m.value}`).sort();
        assert.deepEqual(ids(refSubjectMeasures(ctx, subject, opts, true)), ids(refSubjectMeasures(ctx, subject, opts, false)));
      }
    }
  }
});

test('goal lists read each source once, whatever the number of goals', () => {
  const goals = randomGoals(seeded(29), 120);
  const proto = Object.getPrototypeOf(ctx.db.prepare('SELECT 1')) as Record<'all' | 'get', (...args: unknown[]) => unknown>;
  const [all, get] = [proto.all, proto.get];
  let statements = 0;
  proto.all = function counted(this: unknown, ...args: unknown[]) { statements += 1; return all.apply(this, args); };
  proto.get = function counted(this: unknown, ...args: unknown[]) { statements += 1; return get.apply(this, args); };
  try { goalsProgress(ctx, goals); } finally { proto.all = all; proto.get = get; }
  const sources = new Set(goals.map((g) => (g.measure_scope === 'unit' && g.unit_id ? `u${g.unit_id}${g.user_id}` : `s${g.assignee_id || g.user_id}${g.visibility === 'unit' && g.unit_id ? g.unit_id : ''}`))).size;
  // Two reads a source (activities and trainings), the setters' scopes at once, and the unit tree once.
  assert.ok(statements <= 2 * sources + 12, `${statements} statements for ${sources} sources`);
});

// ---------------------------------------------------------------------------------------------------------------------
// Handoff lists.
// ---------------------------------------------------------------------------------------------------------------------

test('who a case can be handed to is who it was, for one case and for a bulk selection', () => {
  const opUser = sessionUser(op.id);
  const listed = (id: string) => { try { return refHandoff(ctx, opUser, scopeFor(ctx, opUser), id).length; } catch { return 0; } };
  assert.ok(items.some((id) => listed(id) > 1), 'some cases have several people to go to');
  for (const who of [op.id, ...people.slice(0, 8)]) {
    const user = sessionUser(who);
    if (!user) continue;
    const scope = scopeFor(ctx, user);
    for (const id of [...items, 'no-such-item']) {
      let expected: unknown;
      try { expected = byFirstNameWithinTies(refHandoff(ctx, user, scope, id)); } catch (error) { expected = (error as Error).message; }
      let actual: unknown;
      try { actual = handoffCandidates(ctx, user, scope, id); } catch (error) { actual = (error as Error).message; }
      assert.deepEqual(actual, expected, `${who} handing off ${id}`);
    }
    // The bulk list sorts by full name, so only people with the very same name could come in another order, and those
    // joined here in the order their accounts were made.
    for (const ids of [items, items.slice(0, 5), [...items].reverse(), ['no-such-item', ...items.slice(3, 9)]]) {
      assert.deepEqual(bulkHandoffCandidates(ctx, user, scope, ids), refBulkHandoff(ctx, user, scope, ids));
    }
  }
});

test('people of the same rank and last name are listed by first name, then in the order they joined, whatever the statistics', async () => {
  const at = new Date().toISOString();
  const firsts = ['Drew', 'Avery', 'Casey', 'Avery', 'Blake'];
  const tied: string[] = firsts.map((first, i) => {
    const id = newId();
    ctx.db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, active, created_at, updated_at) VALUES (?, ?, 'x', ?, 'Tie', 'Sgt', 1, ?, ?)`)
      .run(id, `tie${i}`, first, at, at);
    return id;
  });
  // They join in the reverse of the order their accounts were made, so neither order can pass for the other.
  for (const id of [...tied].reverse()) {
    ctx.db.prepare('INSERT INTO unit_members (unit_id, user_id, billet, is_primary, joined_at) VALUES (?, ?, NULL, 0, ?)').run('G8-B', id, at);
    ctx.db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, NULL, ?)').run(id, 'G8-B:nco', 'G8-B', at);
  }
  ctx.db.exec('ANALYZE');
  const res = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8-B', title: 'Tie order', reference: 'PARITY-TIE' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  // A sixth person in the unit holds the case and hands it off.
  const holder = newId();
  ctx.db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, active, created_at, updated_at) VALUES (?, 'tieholder', 'x', 'Jordan', 'Holder', 'SSgt', 1, ?, ?)`).run(holder, at, at);
  ctx.db.prepare('INSERT INTO unit_members (unit_id, user_id, billet, is_primary, joined_at) VALUES (?, ?, NULL, 0, ?)').run('G8-B', holder, at);
  ctx.db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, NULL, ?)').run(holder, 'G8-B:nco', 'G8-B', at);
  ctx.db.prepare('UPDATE work_items SET claimed_by = ? WHERE id = ?').run(holder, res.body.id);
  const user = sessionUser(holder);
  const all = handoffCandidates(ctx, user, scopeFor(ctx, user), res.body.id);
  assert.equal(all.filter((p) => tied.includes(p.id)).length, tied.length, 'all five can take the case');
  const listed = all.filter((p) => tied.includes(p.id)).map((p) => tied.indexOf(p.id));
  // Avery (made fourth, joined second), Avery (made second, joined fourth), Blake, Casey, Drew.
  assert.deepEqual(listed, [3, 1, 4, 2, 0]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Password hashing.
// ---------------------------------------------------------------------------------------------------------------------

/** Every .ts file under a directory. */
const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : [];
});

test('no key is derived on the event loop: nothing in the server or its scripts calls a synchronous derivation', () => {
  const root = join(import.meta.dirname, '..', '..');
  const offenders = [...sources(join(root, 'server')), ...sources(join(root, 'scripts'))]
    .filter((file) => /\b(pbkdf2Sync|scryptSync)\s*\(/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(offenders, []);
});

test('hashing a list keeps each hash in its password\'s place', async () => {
  const passwords = ['first-password-one', 'second-password-two', 'third-password-three', 'fourth-password-four', 'fifth-password-five'];
  const hashes = await hashPasswords(passwords);
  assert.equal(hashes.length, passwords.length);
  for (let i = 0; i < passwords.length; i += 1) {
    assert.ok(await verifyPassword(passwords[i], hashes[i]));
    assert.ok(!(await verifyPassword(passwords[(i + 1) % passwords.length], hashes[i])));
  }
  assert.deepEqual(await hashPasswords([]), []);
});

test('two set-ups sent together make one owner: the count is taken again with the write', async () => {
  const fresh = await startApp();
  try {
    const body = (username: string) => ({ username, password: PASSWORD, first_name: 'First', last_name: 'Owner', rank_id: 'Cpl', unit_name: `Unit ${username}`, unit_short_name: username.toUpperCase() });
    const [a, b] = await Promise.all([fresh.call('POST', '/api/auth/setup', { body: body('alpha') }), fresh.call('POST', '/api/auth/setup', { body: body('bravo') })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal((fresh.ctx.db.prepare("SELECT COUNT(*) AS n FROM platform_roles WHERE role = 'owner'").get() as { n: number }).n, 1);
    assert.equal((fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 1);
  } finally { await fresh.close(); }
});

test('a reset link sent twice at once sets one password: it is spent once the hash is ready', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    assert.equal((await fresh.call('POST', '/api/auth/forgot', { body: { identifier: 'boletz' } })).status, 200);
    const mail = fresh.ctx.mailer.outbox.find((m) => m.kind === 'reset');
    assert.ok(mail, 'the reset email is sent');
    const link = decodeURIComponent(/token=([^\s&"]+)/.exec(mail.text)![1]);
    const [a, b] = await Promise.all([
      fresh.call('POST', '/api/auth/reset', { body: { token: link, password: 'harbor-quartz-willow-4821' } }),
      fresh.call('POST', '/api/auth/reset', { body: { token: link, password: 'ember-kestrel-summit-9932' } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 400]);
    const stored = (fresh.ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(owner.id) as { password_hash: string }).password_hash;
    const winner = a.status === 200 ? 'harbor-quartz-willow-4821' : 'ember-kestrel-summit-9932';
    assert.ok(await verifyPassword(winner, stored));
    const bad = await fresh.call('POST', '/api/auth/reset', { body: { token: 'not-a-token', password: 'harbor-quartz-willow-4821' } });
    assert.equal(bad.status, 400);
  } finally { await fresh.close(); }
});

test('an import decides again once its passwords are hashed: a refusal then writes nothing, and a changed roster is not half applied', async () => {
  const fresh = await startApp();
  try {
    await fresh.setupOperator();
    const fctx = fresh.ctx;
    const owner = currentSessionUser(fctx, (fctx.db.prepare('SELECT id FROM users').get() as { id: string }).id)!;
    const row = (line: number, username: string): RosterRow => ({ line, values: { rank: 'Cpl', first_name: 'Pat', last_name: `Row${line}`, command: '', team: '', username, email: '', password: '', role: 'Marine', billet: '' } });
    const rows = [row(2, 'import.one'), row(3, 'import.two'), row(4, 'boletz')];
    const users = () => (fctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    const before = users();

    await assert.rejects(applyAccounts(fctx, owner, 'G8', rows, 'test', { stillAllowed: () => { throw new Error('access changed'); } }), /access changed/);
    assert.equal(users(), before, 'nothing is written when the importer may no longer import');

    // boletz is taken, so that row was not hashed; freed meanwhile, it would now be created without a password.
    await assert.rejects(
      applyAccounts(fctx, owner, 'G8', rows, 'test', { stillAllowed: () => { fctx.db.prepare("UPDATE users SET username = 'boletz.renamed' WHERE username = 'boletz'").run(); return owner; } }),
      (error: Error & { code?: string }) => error.code === 'import_changed',
    );
    assert.equal(users(), before);
    fctx.db.prepare("UPDATE users SET username = 'boletz' WHERE username = 'boletz.renamed'").run();

    // A row created meanwhile is left as it is, and its generated password is not handed out.
    const result = await applyAccounts(fctx, owner, 'G8', rows, 'test', {
      stillAllowed: () => {
        fctx.db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, 'import.two', 'x', 'Someone', 'Else', ?, ?)`).run(newId(), new Date().toISOString(), new Date().toISOString());
        return owner;
      },
    });
    assert.equal(result.created, 1);
    assert.deepEqual(result.generated.map((g) => g.username), ['import.one']);
    const one = fctx.db.prepare("SELECT password_hash FROM users WHERE username = 'import.one'").get() as { password_hash: string };
    assert.ok(await verifyPassword(result.generated[0].password, one.password_hash));
  } finally { await fresh.close(); }
});

test('a hash is made off the event loop: the loop keeps turning while one is made at full strength', async () => {
  const { configurePasswordHashing } = await import('../../server/lib/crypto.ts');
  configurePasswordHashing(600_000);
  try {
    let turns = 0;
    const timer = setInterval(() => { turns += 1; }, 5);
    await hashPassword('a-password-at-full-strength');
    clearInterval(timer);
    assert.ok(turns >= 3, `the loop turned ${turns} times while the hash was made`);
  } finally { configurePasswordHashing(ctx.config.security.passwordIterations); }
});
