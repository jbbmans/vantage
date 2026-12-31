import { startOfDay } from 'date-fns/startOfDay';
import { endOfDay } from 'date-fns/endOfDay';
import { startOfWeek } from 'date-fns/startOfWeek';
import { endOfWeek } from 'date-fns/endOfWeek';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';
import { startOfYear } from 'date-fns/startOfYear';
import { endOfYear } from 'date-fns/endOfYear';
import { subDays } from 'date-fns/subDays';
import { subMonths } from 'date-fns/subMonths';
import { addDays } from 'date-fns/addDays';
import { differenceInCalendarDays } from 'date-fns/differenceInCalendarDays';
import { parseISO } from 'date-fns/parseISO';
import { isValid } from 'date-fns/isValid';
import { format } from 'date-fns/format';
import { FISCAL_YEAR_START_MONTH, DEFAULT_METRICS, isSummable, type MetricsConfig } from './constants.ts';
import type { DateRange } from './types.ts';
import { inPeriod as covers } from './timeframe.ts';
import { addMoney } from './money.ts';
import { unitKeyOf } from './unitKey.ts';
import { hasOutcome } from './outcome.ts';

export function toDate(value: unknown): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : parseISO(String(value));
  return isValid(d) ? d : null;
}

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');
/**
 * YYYY-MM-DD from a date's local fields. toISOString gives the UTC day, which is already tomorrow every US evening.
 * Unlike dayKey it does not throw on an invalid date.
 */
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A day written YYYY-MM-DD that is on the calendar: 2026-02-29 and 2026-13-40 are not. */
export function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export function fiscalYearOf(ref = new Date()): number {
  return ref.getMonth() >= FISCAL_YEAR_START_MONTH ? ref.getFullYear() + 1 : ref.getFullYear();
}

export function fiscalYearRange(ref = new Date()): DateRange & { label: string; fy: number } {
  const fy = fiscalYearOf(ref);
  return {
    start: startOfDay(new Date(fy - 1, FISCAL_YEAR_START_MONTH, 1)),
    end: endOfDay(new Date(fy, FISCAL_YEAR_START_MONTH, 0)),
    label: `FY${String(fy).slice(-2)}`,
    fy,
  };
}

export function fiscalQuarterOf(ref = new Date()): number {
  return Math.floor(((ref.getMonth() - FISCAL_YEAR_START_MONTH + 12) % 12) / 3) + 1;
}

export function fiscalQuarterRange(ref = new Date()): DateRange & { label: string; fy: number; quarter: number } {
  const { fy } = fiscalYearRange(ref);
  const q = fiscalQuarterOf(ref);
  const startMonth = (FISCAL_YEAR_START_MONTH + (q - 1) * 3) % 12;
  const startYear = startMonth >= FISCAL_YEAR_START_MONTH ? fy - 1 : fy;
  const start = startOfDay(new Date(startYear, startMonth, 1));
  const end = endOfDay(new Date(startYear, startMonth + 3, 0));
  return { start, end, label: `FY${String(fy).slice(-2)} Q${q}`, fy, quarter: q };
}


export type PeriodKey = 'week' | 'month' | 'quarter' | 'fiscalQuarter' | 'lastFiscalQuarter' | 'fiscalYear' | 'lastFiscalYear' | 'year' | 'last30' | 'last90' | 'last12' | 'all';

/**
 * Where a list or a report opens when nobody has chosen. A rolling year: "Fiscal year" opens on a nearly empty page
 * every October, as if a Marine had done nothing, until they think to widen it.
 */
export const DEFAULT_PERIOD: PeriodKey = 'last12';

export const PERIOD_OPTIONS: Array<{ value: PeriodKey; label: string; short: string }> = [
  { value: 'week', label: 'This week', short: 'WK' },
  { value: 'month', label: 'This month', short: 'MO' },
  { value: 'last30', label: 'Last 30 days', short: '30D' },
  { value: 'last90', label: 'Last 90 days', short: '90D' },
  { value: 'last12', label: 'Last 12 months', short: '12M' },
  { value: 'fiscalQuarter', label: 'Fiscal quarter', short: 'FQ' },
  { value: 'lastFiscalQuarter', label: 'Last fiscal quarter', short: 'LFQ' },
  { value: 'fiscalYear', label: 'Fiscal year', short: 'FY' },
  { value: 'lastFiscalYear', label: 'Last fiscal year', short: 'LFY' },
  { value: 'year', label: 'Calendar year', short: 'CY' },
  { value: 'all', label: 'All time', short: 'ALL' },
];

export function rangeForPeriod(key: PeriodKey | string, ref = new Date()): DateRange & { label: string } {
  switch (key) {
    case 'week':
      return { start: startOfWeek(ref, { weekStartsOn: 1 }), end: endOfWeek(ref, { weekStartsOn: 1 }), label: 'This week' };
    case 'month':
      return { start: startOfMonth(ref), end: endOfMonth(ref), label: format(ref, 'MMMM yyyy') };
    // A rolling window runs through tomorrow: somebody east of the server (Okinawa, on a Chicago instance) dates
    // today's work a day ahead of the server's today for most of the day, and that entry belongs in "the last 30 days".
    case 'last30':
      return { start: startOfDay(subDays(ref, 29)), end: endOfDay(addDays(ref, 1)), label: 'Last 30 days' };
    case 'last90':
      return { start: startOfDay(subDays(ref, 89)), end: endOfDay(addDays(ref, 1)), label: 'Last 90 days' };
    case 'last12':
      return { start: startOfDay(addDays(subMonths(ref, 12), 1)), end: endOfDay(addDays(ref, 1)), label: 'Last 12 months' };
    case 'quarter': {
      const q = Math.floor(ref.getMonth() / 3);
      return {
        start: startOfDay(new Date(ref.getFullYear(), q * 3, 1)),
        end: endOfDay(new Date(ref.getFullYear(), q * 3 + 3, 0)),
        label: `Q${q + 1} ${ref.getFullYear()}`,
      };
    }
    case 'fiscalQuarter':
      return fiscalQuarterRange(ref);
    case 'fiscalYear':
      return fiscalYearRange(ref);
    // The period just closed, which is the one an evaluation is usually written for.
    case 'lastFiscalQuarter':
      return fiscalQuarterRange(subDays(fiscalQuarterRange(ref).start, 1));
    case 'lastFiscalYear':
      return fiscalYearRange(subDays(fiscalYearRange(ref).start, 1));
    case 'year':
      return { start: startOfYear(ref), end: endOfYear(ref), label: `CY${ref.getFullYear()}` };
    case 'all':
    default:
      return { start: new Date(1970, 0, 1), end: endOfDay(ref), label: 'All time' };
  }
}

/** The entries with any day in the range: one begun before it and still going counts (ADR-0018). */
export function activitiesInRange<T extends { date?: string | null; end_date?: string | null; ongoing?: number | boolean | null }>(list: T[] = [], range?: DateRange | null): T[] {
  if (!range) return list;
  const from = dayKey(range.start), to = dayKey(range.end);
  return list.filter((a) => covers('activities', a, from, to));
}

export interface Bucket { count: number; dollars: number; quantity: number }
export interface Metrics {
  totalActivities: number; totalQuantity: number; totalDollars: number; reviewedDollars: number;
  byCategory: Record<string, Bucket>; byArea: Record<string, Bucket>; dollarsByType: Record<string, number>;
  /** `key` is one for a unit's singular and plural (unitKeyOf), to match one period's units with another's; `unit` is the label first seen. */
  byUnit: Array<{ key: string; unit: string; total: number; count: number }>; withOutcome: number;
}

export interface MetricSource {
  category?: string | null; eval_area?: string | null; quantity?: number | null; unit_label?: string | null;
  dollar_amount?: number | null; dollar_type?: string | null; result?: string | null;
}

export function aggregateMetrics(list: MetricSource[] = [], cfg: MetricsConfig = DEFAULT_METRICS): Metrics {
  // Kept in maps, since a category or a unit is whatever was typed and may be the name of a built-in property.
  const byCategory = new Map<string, Bucket>();
  const byArea = new Map<string, Bucket>();
  const dollarsByType: Record<string, number> = {};
  const unitTotals = new Map<string, Metrics['byUnit'][number]>();
  let totalQuantity = 0;
  let totalDollars = 0;
  let reviewedDollars = 0;
  let withOutcome = 0;

  for (const a of list) {
    // Reviewed dollars passed through without a balance change; they are no one area's impact, as in the headline.
    const impact = isSummable(a.dollar_type, cfg) ? Number(a.dollar_amount) || 0 : 0;
    for (const [buckets, name] of [[byCategory, a.category || 'Other'], [byArea, a.eval_area || 'Unassigned']] as const) {
      const b = buckets.get(name) || { count: 0, dollars: 0, quantity: 0 };
      b.count += 1;
      b.dollars = addMoney(b.dollars, impact);
      b.quantity += Number(a.quantity) || 0;
      buckets.set(name, b);
    }

    if (hasOutcome(a.result)) withOutcome += 1;

    if (a.dollar_amount) {
      const type = a.dollar_type || (cfg.value_types.find((d) => d.summable)?.key || cfg.value_types[0]?.key || 'impact');
      dollarsByType[type] = addMoney(dollarsByType[type], a.dollar_amount);
      if (isSummable(a.dollar_type, cfg)) totalDollars = addMoney(totalDollars, a.dollar_amount);
      else reviewedDollars = addMoney(reviewedDollars, a.dollar_amount);
    }

    if (a.quantity) {
      totalQuantity += Number(a.quantity);
      const key = unitKeyOf(a.unit_label);
      const u = unitTotals.get(key) || { key, unit: (a.unit_label || 'items').trim().toLowerCase(), total: 0, count: 0 };
      u.total += Number(a.quantity);
      u.count += 1;
      unitTotals.set(key, u);
    }
  }

  return {
    totalActivities: list.length,
    totalQuantity,
    totalDollars: round2(totalDollars),
    reviewedDollars: round2(reviewedDollars),
    byCategory: Object.fromEntries(byCategory),
    byArea: Object.fromEntries(byArea),
    dollarsByType,
    byUnit: [...unitTotals.values()].sort((a, b) => b.total - a.total),
    withOutcome,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;


export function delta(current: number, previous: number): number | null {
  if (previous === 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

/**
 * The period before, as many calendar days long. Counted in days and not in hours: across a clock change a quarter is
 * an hour longer or shorter, and taking that time away from local midnight lands on the day before.
 */
export function previousRange(range: DateRange): DateRange {
  const days = differenceInCalendarDays(range.end, range.start) + 1;
  return { start: startOfDay(subDays(range.start, days)), end: endOfDay(subDays(range.start, 1)) };
}

const nf = new Intl.NumberFormat('en-US');
const exact2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let currencySymbol = '$';
export const setCurrencySymbol = (s: string) => { currencySymbol = s || '$'; };

export function formatNumber(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '0';
  return nf.format(Math.round(n * 100) / 100);
}

/** "1 file", "1234 files": the number as it is, with no thousands separator. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "1 course", "1,234 courses": the number as formatNumber writes it. */
export const pluralFormatted = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function formatDollars(n: number | null | undefined, symbol = currencySymbol): string {
  if (!n) return `${symbol}0`;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  // The unit is chosen after rounding, so $999,999.50 is "$1.00M", never "$1000.0K".
  const reaches = (scale: number, places: number) => Number((abs / scale).toFixed(places)) >= 1000;
  if (abs >= 1e9 || reaches(1e6, 2)) return `${sign}${symbol}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6 || reaches(1e3, 1)) return `${sign}${symbol}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${sign}${symbol}${(abs / 1e3).toFixed(1)}K`;
  // So is the sign: what rounds to nothing is "$0", never "-$0".
  const whole = Math.round(abs);
  return `${whole ? sign : ''}${symbol}${nf.format(whole)}`;
}

export function formatDollarsExact(n: number | null | undefined, symbol = currencySymbol): string {
  if (n == null) return `${symbol}0.00`;
  // Credits and debits that cancel can leave a fraction of a cent behind: that is "$0.00", never "-$0.00".
  const shown = exact2.format(Math.abs(n));
  return `${n < 0 && shown !== '0.00' ? '-' : ''}${symbol}${shown}`;
}

interface GoalUnit { metric_id?: string | null; unit_label?: string | null }
const isMoneyGoal = (g: GoalUnit) => String(g.metric_id || '').startsWith('money:');
/** A goal's figure as its card shows it, without the unit: the "21" of "21 of 30 UMTs". */
export const goalNumber = (g: GoalUnit, n: number) => (isMoneyGoal(g) ? formatDollars(n) : formatNumber(n));
/** The same with its unit, a percent sign against its number: "30 UMTs", "100% complete". */
export const goalFigure = (g: GoalUnit, n: number) => (isMoneyGoal(g) || !g.unit_label ? goalNumber(g, n) : `${formatNumber(n)}${String(g.unit_label).startsWith('%') ? '' : ' '}${g.unit_label}`);

/** What a screen, a print or a PDF shows where there is no value. */
export const NO_VALUE = 'None';

export function formatDate(value: unknown, pattern = 'dd MMM yy'): string {
  const d = toDate(value);
  return d ? format(d, pattern) : NO_VALUE;
}

export function formatDTG(value: unknown): string {
  const d = toDate(value);
  return d ? format(d, 'dd MMM yy').toUpperCase() : NO_VALUE;
}

