import { DEFAULT_METRICS, isSummable, type MetricsConfig } from './constants.ts';

export type MetricKind = 'money' | 'quantity' | 'duration';
export type Aggregation = 'sum' | 'max' | 'min' | 'average' | 'latest' | 'distinct';
export type Direction = 'increase' | 'decrease' | 'threshold' | 'completion';

/** A single typed measurement produced by one outcome. */
export interface Measure {
  outcomeId: string;
  metricId: string;
  metricLabel: string;
  kind: MetricKind;
  /** Display unit, e.g. the money label, "ULOs", "hours". */
  unit: string;
  unitKey: string;
  value: number;
  date: string;
  /** Does this measure belong in a headline total for its unit? */
  headline: boolean;
  /** Free dimensions used for filtering and drill-down. */
  dimensions: Record<string, string | null>;
}

export interface MetricTotal {
  metricId: string;
  metricLabel: string;
  kind: MetricKind;
  unit: string;
  unitKey: string;
  aggregation: Aggregation;
  value: number;
  outcomes: number;
  headline: boolean;
  /** Outcome ids behind the figure, so every total can be opened. */
  contributors: string[];
}

/**
 * A figure as the metrics report sends it: the total without its outcome ids, which can run to thousands. The page opens
 * the outcomes behind a figure, or one month of it, from /metrics/contributors.
 */
export type MetricFigure = Omit<MetricTotal, 'contributors'>;

/** One month of a figure's series, as the metrics report sends it. */
export interface MetricPoint { key: string; label: string; value: number; outcomes: number }

/**
 * One key for a unit's singular and plural, read as unitFor in bullets.ts reads a plural ("discrepancies",
 * "boxes", "ULOs"). The singulars of the -ie and -ches/-xes words fold the same way, so "calorie" and "calories" meet.
 */
export function unitKeyOf(unit: string | null | undefined): string {
  const text = (String(unit ?? '').trim() || 'items').toLowerCase();
  if (text.length <= 3) return text;
  if (/ies?$/.test(text)) return text.replace(/ies?$/, 'y');
  if (/(ch|sh|ss|x|z)es?$/.test(text)) return text.replace(/es?$/, '');
  return /[^s]s$/.test(text) ? text.slice(0, -1) : text;
}

/** Hours typed as a count ("volunteered 6 hours") are the same measure as hours logged, so they total together. */
const TIME_UNIT_KEYS = new Set(['hour', 'hr', 'hrs', 'h']);
export const isTimeUnit = (unit: string | null | undefined) => TIME_UNIT_KEYS.has(unitKeyOf(unit));

export const durationMetricId = () => 'duration:hours';
export const moneyMetricId = (type: string | null | undefined) => `money:${String(type ?? '').trim().toLowerCase() || 'unclassified'}`;
export const quantityMetricId = (unit: string | null | undefined) => (isTimeUnit(unit) ? durationMetricId() : `quantity:${unitKeyOf(unit)}`);
/**
 * Metric ids saved under an older key (a goal, a link) still find their figure: hours from before they merged, and
 * units from when only a trailing "s" was dropped ("quantity:discrepancie", "quantity:classe", "quantity:clas").
 */
export function canonicalMetricId(id: string): string {
  if (!id.startsWith('quantity:')) return id;
  const key = id.slice('quantity:'.length);
  // No current key that long ends in a single "s"; the old one for "class" did.
  return quantityMetricId(key.length > 3 && /[^s]s$/.test(key) ? `${key}s` : key);
}

export interface OutcomeRow {
  id: string;
  date?: string | null;
  category?: string | null;
  eval_area?: string | null;
  quantity?: number | null;
  unit_label?: string | null;
  dollar_amount?: number | null;
  dollar_type?: string | null;
  hours?: number | null;
  organization?: string | null;
  system?: string | null;
  user_id?: string | null;
  unit_id?: string | null;
  result?: string | null;
}

export const finiteNumber = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

interface MoneyKind { metricId: string; metricLabel: string; unitKey: string; headline: boolean }
interface UnitKind { unit: string; time: boolean; metricId: string; unitKey: string }

/**
 * What a value type and a unit name come to (the metric, its label and key, whether it is time or totals into the
 * headline), worked out once for each different one in a read rather than once per entry.
 */
function kindsFor(cfg: MetricsConfig) {
  const money = new Map<unknown, MoneyKind>();
  const units = new Map<unknown, UnitKind>();
  return {
    money(type: string | null | undefined): MoneyKind {
      let kind = money.get(type);
      if (!kind) {
        const typeKey = String(type ?? '').trim().toLowerCase();
        const defined = cfg.value_types.find((t) => t.key.toLowerCase() === typeKey);
        const label = defined?.label || (typeKey ? String(type) : cfg.currency_label);
        kind = { metricId: moneyMetricId(type), metricLabel: `${cfg.currency_label}, ${label}`, unitKey: `money:${typeKey || 'unclassified'}`, headline: isSummable(type, cfg) };
        money.set(type, kind);
      }
      return kind;
    },
    unit(label: string | null | undefined): UnitKind {
      let kind = units.get(label);
      if (!kind) {
        const unit = (label || 'items').trim();
        kind = { unit, time: isTimeUnit(unit), metricId: quantityMetricId(unit), unitKey: unitKeyOf(unit) };
        units.set(label, kind);
      }
      return kind;
    },
  };
}

function measuresInto(out: Measure[], row: OutcomeRow, cfg: MetricsConfig, kinds: ReturnType<typeof kindsFor>) {
  const date = String(row.date || '').slice(0, 10);
  const dimensions: Record<string, string | null> = {
    category: row.category ?? null,
    area: row.eval_area ?? null,
    organization: row.organization ?? null,
    system: row.system ?? null,
    user_id: row.user_id ?? null,
    unit_id: row.unit_id ?? null,
  };

  const amount = finiteNumber(row.dollar_amount);
  if (amount != null && amount !== 0) {
    const kind = kinds.money(row.dollar_type);
    out.push({
      outcomeId: row.id, metricId: kind.metricId, metricLabel: kind.metricLabel,
      kind: 'money', unit: cfg.currency_label, unitKey: kind.unitKey,
      value: amount, date, headline: kind.headline, dimensions,
    });
  }

  const quantity = finiteNumber(row.quantity);
  const unit = kinds.unit(row.unit_label);
  const hoursField = finiteNumber(row.hours);
  const hours = hoursField != null && hoursField !== 0 ? hoursField : quantity != null && quantity !== 0 && unit.time ? quantity : null;
  if (quantity != null && quantity !== 0 && !unit.time) {
    out.push({
      outcomeId: row.id, metricId: unit.metricId, metricLabel: unit.unit,
      kind: 'quantity', unit: unit.unit, unitKey: unit.unitKey,
      value: quantity, date, headline: true, dimensions,
    });
  }

  if (hours != null) {
    out.push({
      outcomeId: row.id, metricId: durationMetricId(), metricLabel: 'Hours',
      kind: 'duration', unit: 'hours', unitKey: 'hour',
      value: hours, date, headline: true, dimensions,
    });
  }
}

export function measuresOf(row: OutcomeRow, cfg: MetricsConfig = DEFAULT_METRICS): Measure[] {
  const out: Measure[] = [];
  measuresInto(out, row, cfg, kindsFor(cfg));
  return out;
}

export function measuresOfAll(rows: OutcomeRow[], cfg: MetricsConfig = DEFAULT_METRICS): Measure[] {
  const out: Measure[] = [];
  const kinds = kindsFor(cfg);
  for (const row of rows) measuresInto(out, row, cfg, kinds);
  return out;
}

/** Each row's measures, row by row: what measuresOfAll gives, kept apart by the row each came from. */
export function measuresByRow(rows: OutcomeRow[], cfg: MetricsConfig = DEFAULT_METRICS): Measure[][] {
  const kinds = kindsFor(cfg);
  return rows.map((row) => {
    const out: Measure[] = [];
    measuresInto(out, row, cfg, kinds);
    return out;
  });
}

export function dedupe(measures: Measure[]): Measure[] {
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

/**
 * One figure from its values in date order, as the aggregation reads them. The largest and smallest are taken pairwise,
 * which gives what Math.max(...values) gives without passing every value as an argument (that throws past about a
 * hundred thousand).
 */
export function aggregateValues(aggregation: Aggregation, values: number[]): number {
  if (!values.length) return 0;
  switch (aggregation) {
    case 'max': return values.reduce((a, b) => Math.max(a, b));
    case 'min': return values.reduce((a, b) => Math.min(a, b));
    case 'average': return round(values.reduce((a, b) => a + b, 0) / values.length);
    case 'latest': return values[values.length - 1];
    case 'distinct': return values.length;
    case 'sum':
    default: return round(values.reduce((a, b) => a + b, 0));
  }
}

export interface AggregateOptions {
  aggregation?: Aggregation;
  filters?: Record<string, string | null | undefined>;
  from?: string | null;
  to?: string | null;
}

export function matchesFilters(m: Measure, filters: AggregateOptions['filters']): boolean {
  if (!filters) return true;
  for (const [key, want] of Object.entries(filters)) {
    if (want === undefined) continue;
    const have = m.dimensions[key] ?? null;
    if ((want ?? null) !== have) return false;
  }
  return true;
}

export function selectMeasures(measures: Measure[], opts: AggregateOptions = {}): Measure[] {
  return dedupe(measures).filter((m) => {
    if ((opts.from || opts.to) && !m.date) return false;
    if (opts.from && m.date < opts.from) return false;
    if (opts.to && m.date > opts.to) return false;
    return matchesFilters(m, opts.filters);
  });
}

const byDate = (a: Measure, b: Measure) => a.date.localeCompare(b.date);

/** Measures in date order; the sort is stable, so measures of one day keep the order they came in. */
export const inDateOrder = (measures: Measure[]): Measure[] => [...measures].sort(byDate);

/**
 * One figure per metric from measures already chosen (selectMeasures), in a single pass: grouped by metric in the order
 * each metric first appears, each group in date order. `dated` is the same measures already in date order (inDateOrder),
 * which spares a sort per group and gives the same groups, since a stable sort of the whole keeps each group's ties in
 * the order they came in. Outcome ids are gathered only when `ids` asks for them.
 */
export function figuresOf(chosen: Measure[], aggregation: Aggregation, opts: { dated?: Measure[]; ids: true }): MetricTotal[];
export function figuresOf(chosen: Measure[], aggregation: Aggregation, opts?: { dated?: Measure[]; ids?: false }): MetricFigure[];
export function figuresOf(chosen: Measure[], aggregation: Aggregation, { dated, ids = false }: { dated?: Measure[]; ids?: boolean } = {}): Array<MetricFigure | MetricTotal> {
  const groups = new Map<string, Measure[]>();
  for (const m of chosen) if (!groups.has(m.metricId)) groups.set(m.metricId, []);
  for (const m of dated ?? chosen) groups.get(m.metricId)!.push(m);
  const out: Array<MetricFigure | MetricTotal> = [];
  for (const [metricId, list] of groups) {
    const ordered = dated ? list : list.sort(byDate);
    const head = ordered[0];
    const outcomes = new Set(ordered.map((m) => m.outcomeId));
    const figure: MetricFigure = {
      metricId, metricLabel: head.metricLabel, kind: head.kind, unit: head.unit, unitKey: head.unitKey,
      aggregation, value: aggregateValues(aggregation, ordered.map((m) => m.value)),
      outcomes: outcomes.size,
      headline: head.headline,
    };
    out.push(ids ? { ...figure, contributors: [...outcomes] } : figure);
  }
  return out.sort((a, b) => Number(b.headline) - Number(a.headline) || Math.abs(b.value) - Math.abs(a.value));
}

export function totals(measures: Measure[], opts: AggregateOptions = {}): MetricTotal[] {
  return figuresOf(selectMeasures(measures, opts), opts.aggregation || 'sum', { ids: true });
}

/** One metric's total. Only that metric's measures are totalled: a metric's figure never depends on another's. */
export function totalFor(measures: Measure[], metricId: string, opts: AggregateOptions = {}): MetricTotal | null {
  const id = canonicalMetricId(metricId);
  return totals(measures.filter((m) => m.metricId === id), opts)[0] || null;
}

export function headline(measures: Measure[], opts: AggregateOptions = {}): { headline: MetricTotal[]; tracked: MetricTotal[] } {
  const all = totals(measures, opts);
  return { headline: all.filter((t) => t.headline), tracked: all.filter((t) => !t.headline) };
}

export interface Bucket { key: string; from: string; to: string; label: string }

/**
 * Which buckets hold each measure, keeping the measures' own order inside each bucket. Buckets in order that do not
 * touch (each ends before the next begins, as months do) hold a measure in at most one, found by binary search: the last
 * bucket beginning on or before its day, if that bucket has not ended by then. Any other set of buckets is tested one
 * bucket at a time, so a measure can be in several.
 */
export function bucketMeasures(measures: Measure[], buckets: Bucket[]): Measure[][] {
  const held = buckets.map((): Measure[] => []);
  const apart = buckets.every((b, i) => i === 0 || (buckets[i - 1].from < b.from && buckets[i - 1].to < b.from));
  if (!apart) {
    buckets.forEach((b, i) => { held[i] = measures.filter((m) => m.date >= b.from && m.date <= b.to); });
    return held;
  }
  for (const m of measures) {
    let lo = 0, hi = buckets.length - 1, at = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (buckets[mid].from <= m.date) { at = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (at >= 0 && m.date <= buckets[at].to) held[at].push(m);
  }
  return held;
}

export function series(measures: Measure[], metricId: string, buckets: Bucket[], opts: AggregateOptions = {}) {
  const id = canonicalMetricId(metricId);
  const selected = selectMeasures(measures, opts).filter((m) => m.metricId === id);
  const held = bucketMeasures(selected, buckets);
  return buckets.map((b, i) => {
    const inBucket = held[i];
    return {
      key: b.key, label: b.label,
      value: aggregateValues(opts.aggregation || 'sum', inBucket.map((m) => m.value)),
      outcomes: new Set(inBucket.map((m) => m.outcomeId)).size,
      contributors: [...new Set(inBucket.map((m) => m.outcomeId))],
    };
  });
}

export interface ProgressInput {
  measures: Measure[];
  metricId: string;
  direction: Direction;
  baseline?: number | null;
  target?: number | null;
  aggregation?: Aggregation;
  from?: string | null;
  to?: string | null;
  filters?: AggregateOptions['filters'];
  completed?: boolean;
}

export interface ProgressResult { current: number; percent: number; met: boolean; outcomes: number; contributors: string[] }

/** Progress toward a typed target. Never compares across units. */
export function progress(input: ProgressInput): ProgressResult {
  const opts: AggregateOptions = { aggregation: input.aggregation, filters: input.filters, from: input.from, to: input.to };
  const total = totalFor(input.measures, input.metricId, opts);
  const current = total?.value ?? 0;
  const outcomes = total?.outcomes ?? 0;
  const contributors = total?.contributors ?? [];
  const baseline = Number(input.baseline ?? 0);
  const target = input.target == null ? null : Number(input.target);

  if (input.direction === 'completion') {
    const met = Boolean(input.completed);
    return { current, percent: met ? 100 : 0, met, outcomes, contributors };
  }
  if (target == null) return { current, percent: 0, met: false, outcomes, contributors };
  if (input.direction === 'threshold') {
    const met = current >= target;
    return { current, percent: met ? 100 : clampPercent((current / target) * 100), met, outcomes, contributors };
  }
  if (input.direction === 'decrease') {
    const span = baseline - target;
    // Nothing measured is not a measured zero: a number to bring down stands where it starts until work counts toward it.
    const at = outcomes === 0 && span > 0 ? baseline : current;
    const met = at <= target;
    return { current: at, percent: span <= 0 ? (met ? 100 : 0) : clampPercent(((baseline - at) / span) * 100), met, outcomes, contributors };
  }
  const span = target - baseline;
  const met = current >= target;
  return { current, percent: span <= 0 ? (met ? 100 : 0) : clampPercent(((current - baseline) / span) * 100), met, outcomes, contributors };
}

/** A calendar day as a whole number, from "2026-10-04" or a local Date, so a DST change never shifts a count. */
const dayNumber = (v: string | Date | null | undefined): number | null => {
  if (v instanceof Date) return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) / 86_400_000;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
  return ymd ? Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3]) / 86_400_000 : null;
};

export type Pace = 'ahead' | 'on' | 'behind';
export interface PaceResult { pace: Pace; /** Where an even pace would have it by now, 0–100. */ expected: number }

/**
 * Whether a goal that builds over its period is where it should be by now: its progress against the share of the
 * period gone, within ten points either way. Only for goals that move a little at a time (increase, decrease); a
 * threshold such as a PFT score starts most of the way there, and a completion is done or not. It says nothing in the
 * first tenth of the period, when one entry swings it, once the period is over, or once the goal is met. A tracked goal
 * to bring a number down says nothing until something has counted: where that number stands is not known yet.
 */
export function goalPace(
  goal: { direction?: string | null; status?: string | null; period_start?: string | null; period_end?: string | null },
  result: { percent: number; met: boolean; auto?: boolean; outcomes?: number },
  now = new Date(),
): PaceResult | null {
  if (result.met || (goal.status && goal.status !== 'active')) return null;
  if (goal.direction !== 'increase' && goal.direction !== 'decrease') return null;
  if (goal.direction === 'decrease' && result.auto && result.outcomes === 0) return null;
  const start = dayNumber(goal.period_start);
  const end = dayNumber(goal.period_end);
  const today = dayNumber(now)!;
  if (start == null || end == null || end < start) return null;
  // The end day is the period's last day, so a period from the 1st to the 30th is 30 days long.
  const gone = (today - start) / (end - start + 1);
  if (gone < 0.1 || gone >= 1) return null;
  const expected = Math.round(gone * 100);
  return { pace: result.percent >= expected + 10 ? 'ahead' : result.percent <= expected - 10 ? 'behind' : 'on', expected };
}

const clampPercent = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n * 10) / 10)) : 0);

export interface CatalogEntry { metricId: string; metricLabel: string; kind: MetricKind; unit: string; headline: boolean }

export function catalog(measures: Measure[]): CatalogEntry[] {
  const seen = new Map<string, CatalogEntry>();
  for (const m of measures) if (!seen.has(m.metricId)) seen.set(m.metricId, { metricId: m.metricId, metricLabel: m.metricLabel, kind: m.kind, unit: m.unit, headline: m.headline });
  return [...seen.values()].sort((a, b) => a.metricLabel.localeCompare(b.metricLabel));
}
