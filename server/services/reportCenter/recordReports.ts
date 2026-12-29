import type { AppContext, SessionUser } from '../../context.ts';
import { zonedDay } from '../../lib/clock.ts';
import type { Scope } from '../../authz/scope.ts';
import { periodClause } from '../timeframes.ts';
import { buildAnalysisReport } from '../analytics.ts';
import { statisticsProfile } from '../statistics.ts';
import { ownersAreaClause } from '../recordLists.ts';
import { isSummable, valueType } from '../../../shared/constants.ts';
import type { FigureFormat, Visual } from '../../../shared/unitAnalytics.ts';
import {
  REPORT_SPECS, type ColumnKind, type ReportChart, type ReportColumn, type ReportFigure, type ReportQuery, type ReportSection, type ReportTable,
} from '../../../shared/reportCatalog.ts';
import { SCAN_READ, scanned, cutNote, r2, words, day, pct, table, namesOf } from './helpers.ts';
import { type ReportTarget, ownership, type Period, type Built, sourceNote, SPAN_NOTE, plannedNotes } from './target.ts';
import { addMoney } from '../../../shared/money.ts';
import { hasOutcome } from '../../../shared/outcome.ts';

/**
 * The individual performance, statistics and activity reports.
 */

export function buildIndividual(ctx: AppContext, t: ReportTarget, q: ReportQuery): Built {
  const report = buildAnalysisReport(ctx, { userId: t.userId!, unitId: t.subject === 'member' ? t.unitId : null, unitIds: t.subject === 'member' ? t.detailUnits : undefined, period: q.period || 'last12', from: q.from, to: q.to, track: q.track, zone: t.zone });
  const cfg = report.metricsConfig;
  const kindOf = (f: string) => (f === 'money' ? 'money' : f === 'percent' ? 'percent' : f === 'hours' ? 'hours' : 'number') as ReportFigure['kind'];
  const suffix = (f: string) => (f === 'money' ? ` (${cfg.currency_symbol})` : f === 'percent' ? ' (%)' : f === 'hours' ? ' (hours)' : '');
  const share = (s: { name: string; entries: number; share: number; value: number; outcomeRate: number }) => ({ name: s.name, entries: s.entries, share: s.share, value: s.value, outcome: s.outcomeRate });
  const shareColumns = (first: string): ReportColumn[] => [
    { key: 'name', label: first, width: 26 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 }, { key: 'share', label: 'Share', kind: 'percent', width: 8 },
    { key: 'value', label: cfg.currency_label, kind: 'money', width: 12 }, { key: 'outcome', label: 'With an outcome', kind: 'percent', width: 10 },
  ];
  const sections: ReportSection[] = [];
  if (report.summary.length) sections.push({ id: 'brief', heading: 'In brief', tables: [], notes: report.summary });
  sections.push({
    id: 'measures', heading: 'Against the period before', lede: `${report.period.label} against ${report.prior.label}.`,
    tables: [table('measures', 'Measures', [
      { key: 'measure', label: 'Measure', width: 26 }, { key: 'current', label: 'This period', kind: 'number', width: 12 },
      { key: 'prior', label: 'Period before', kind: 'number', width: 12 }, { key: 'change', label: 'Change', kind: 'percent', width: 10 },
    ], report.kpis.map((k) => ({ measure: `${k.label}${suffix(k.format)}`, current: k.value, prior: k.prior, change: k.movement.pct })), 'No measures for this period.')],
  });
  const months = report.monthly.map((m) => ({ month: m.label, entries: m.entries, value: m.value, quantity: m.quantity, outcome: m.withOutcome }));
  sections.push({
    id: 'months', heading: 'Month by month',
    chart: { title: 'Entries by month', kind: 'number', bars: months.map((m) => ({ label: m.month, value: m.entries })), table: 'months', column: 'entries', shape: 'columns' },
    tables: [table('months', 'Month by month', [
      { key: 'month', label: 'Month', width: 12 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 }, { key: 'value', label: cfg.currency_label, kind: 'money', width: 12 },
      { key: 'quantity', label: 'Count', kind: 'number', width: 8 }, { key: 'outcome', label: 'With an outcome', kind: 'number', width: 10 },
    ], months, 'Nothing was logged in the period.')],
  });
  sections.push({
    id: 'categories', heading: 'By category',
    chart: { title: 'Entries by category', kind: 'number', bars: report.byCategory.filter((c) => c.entries).map((c) => ({ label: c.name, value: c.entries })), table: 'categories', column: 'entries' },
    tables: [table('categories', 'By category', shareColumns('Category'), report.byCategory.map(share), 'No entries in the period.')],
  });
  sections.push({ id: 'areas', heading: `By ${report.track === 'fitrep' ? 'FITREP' : 'JEPES'} area`, tables: [table('areas', 'By area', shareColumns('Area'), report.byArea.map(share), 'No entries in the period.')] });
  sections.push({
    id: 'goals', heading: 'Goals',
    tables: [table('goals', 'Goals', [
      { key: 'title', label: 'Goal', width: 28 }, { key: 'status', label: 'Status', width: 10 }, { key: 'current', label: 'Current', kind: 'number', width: 8 },
      { key: 'target', label: 'Target', kind: 'number', width: 8 }, { key: 'pct', label: 'Progress', kind: 'percent', width: 8 }, { key: 'unit_label', label: 'Of', width: 8 },
      { key: 'period_end', label: 'Until', kind: 'date', width: 9 },
    ], report.goals.items.map((g) => ({ title: g.title, status: words(g.status), current: g.current, target: g.target, pct: g.pct, unit_label: g.unit_label, period_end: g.period_end })), 'No goals ran in the period.')],
  });
  const c = report.career;
  sections.push({
    id: 'career', heading: 'Training, awards and counseling',
    figures: [
      { label: 'Training hours', value: c.trainingHours, kind: 'hours' }, { label: 'Courses', value: c.trainings.length, kind: 'number' },
      { label: 'Awards', value: c.awards.length, kind: 'number' }, { label: 'Counselings', value: c.counselings.count, kind: 'number' },
      { label: 'Last counseling', value: c.counselings.lastDate, kind: 'date' }, { label: 'Not yet acknowledged', value: c.counselings.unacknowledged, kind: 'number' },
    ],
    tables: [
      table('trainings', 'Training', [
        { key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'title', label: 'Course', width: 30 }, { key: 'type', label: 'Type', width: 12 },
        { key: 'hours', label: 'Hours', kind: 'hours', width: 8 }, { key: 'status', label: 'Status', width: 10 },
      ], c.trainings.map((x) => ({ date: x.date ?? null, title: x.title, type: words(x.type), hours: x.hours ?? null, status: words(x.status) })), 'No training in the period.'),
      table('awards', 'Awards', [
        { key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'name', label: 'Award', width: 30 }, { key: 'type', label: 'Type', width: 12 }, { key: 'status', label: 'Status', width: 10 },
      ], c.awards.map((x) => ({ date: x.date ?? null, name: x.name, type: words(x.type), status: words(x.status) })), 'No awards in the period.'),
    ],
    notes: ['Counselings are counted, never quoted: what was said stays on the counseling’s own page.'],
  });
  sections.push({
    id: 'ledger', heading: 'Every entry',
    tables: [table('ledger', 'Every entry in the period', [
      { key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'title', label: 'Activity', width: 28 }, { key: 'category', label: 'Category', width: 12 },
      { key: 'area', label: 'Area', width: 12 }, { key: 'quantity', label: 'Count', kind: 'number', width: 7 }, { key: 'unit_label', label: 'Of', width: 8 },
      { key: 'value', label: cfg.currency_label, kind: 'money', width: 10 }, { key: 'value_type', label: 'Value type', width: 10 }, { key: 'result', label: 'Outcome', width: 22 },
    ], report.appendix.map((l) => ({ date: l.date, title: l.title, category: l.category, area: l.area, quantity: l.quantity, unit_label: l.unit_label, value: l.value, value_type: l.value_type, result: l.result })), 'Nothing was logged in the period.')],
  });
  return {
    summary: report.kpis.slice(0, 8).map((k) => ({ label: k.label, value: k.value, kind: kindOf(k.format), hint: k.movement.pct == null ? undefined : `${k.movement.pct > 0 ? '+' : ''}${k.movement.pct}% on the period before` })),
    sections, primary: 'ledger',
    notes: [sourceNote(ctx, t), SPAN_NOTE, `Measured for ${report.track === 'fitrep' ? 'FITREP' : 'JEPES'}${q.track ? '' : ', by the Marine’s grade'}.`],
    period: { from: report.period.from, to: report.period.to, label: report.label },
  };
}

// Statistics: the Statistics tab, as tables (ADR-0051)

const FIGURE_KIND: Record<FigureFormat, Extract<ColumnKind, 'number' | 'money' | 'hours' | 'percent'>> = { number: 'number', money: 'money', hours: 'hours', percent: 'percent', days: 'number' };

export function buildStatistics(ctx: AppContext, user: SessionUser, scope: Scope, t: ReportTarget, q: ReportQuery): Built {
  // The tab's own read, for the Marine and the units the report resolved, so a file says what the tab says.
  const stats = statisticsProfile(ctx, user, scope, {
    userId: t.userId!, self: t.subject === 'self', unitId: t.subject === 'member' ? t.unitId : null, unitIds: t.subject === 'member' ? t.detailUnits : [],
  }, { period: q.period || REPORT_SPECS.statistics.period!, from: q.from, to: q.to });
  const money = ctx.runtime.metrics.currency_label;
  const figureLabel = (v: Visual) => (v.format === 'money' ? money : v.format === 'hours' ? 'Hours' : v.format === 'days' ? 'Days' : v.format === 'percent' ? 'Share' : 'Count');
  const dayOf = (value: string | null, kind: 'day' | 'instant') => (!value ? null : kind === 'day' ? value.slice(0, 10) : zonedDay(t.zone, 0, new Date(value)));
  const visuals = new Map(stats.sections.flatMap((s) => s.visuals.map((v) => [v.id, v] as const)));
  const sections: ReportSection[] = stats.sections.map((s) => {
    const figures: ReportFigure[] = [];
    const tables: ReportTable[] = [];
    let chart: ReportChart | undefined;
    for (const v of s.visuals) {
      if (v.kind === 'kpis') {
        for (const b of v.buckets) figures.push({ label: b.label, value: b.value, kind: FIGURE_KIND[b.format || v.format], ...(b.hint ? { hint: b.hint } : {}) });
        continue;
      }
      const rows = v.buckets.map((b) => ({ label: b.label, value: b.value, records: b.count }));
      tables.push(table(v.id, v.question, [
        { key: 'label', label: v.axis || (v.kind === 'columns' ? 'Month' : 'Part'), width: 26 },
        { key: 'value', label: figureLabel(v), kind: FIGURE_KIND[v.format], width: 12 }, { key: 'records', label: 'Records', kind: 'number', width: 8 },
      ], rows, 'Nothing in the range.', v.note ? { note: v.note } : {}));
      // Each section draws its first figure over time, from the table beside it.
      // Days are an average or a median at each point, never a count to sum (chartHeadline).
      if (!chart && v.kind === 'columns') chart = { title: v.question, kind: FIGURE_KIND[v.format], bars: rows.map((r) => ({ label: r.label, value: r.value })), table: v.id, column: 'value', shape: 'columns', ...(v.format === 'days' ? { level: true } : {}) };
    }
    for (const f of s.facts) figures.push({ label: f.label, value: dayOf(f.value, f.kind), kind: 'date', ...(f.value ? {} : { hint: f.empty }) });
    return { id: s.id, heading: s.title, lede: s.lede, figures, ...(chart ? { chart } : {}), tables, notes: s.notes };
  });
  // Every month's figures side by side: the table a CSV holds.
  const series = (id: string) => visuals.get(id)?.buckets ?? [];
  const entryMonths = series('entries_months');
  const at = (id: string, i: number) => series(id)[i]?.value ?? 0;
  sections.push({
    id: 'months', heading: 'Month by month',
    tables: [table('months', 'Month by month', [
      { key: 'month', label: 'Month', width: 12 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 }, { key: 'value', label: money, kind: 'money', width: 12 },
      { key: 'duty_hours', label: 'Duty hours', kind: 'hours', width: 9 }, { key: 'training_hours', label: 'Training hours', kind: 'hours', width: 9 },
      { key: 'added', label: 'Records added', kind: 'number', width: 9 },
    ], entryMonths.map((b, i) => ({
      month: b.label, entries: b.value, value: at('entries_value_months', i), duty_hours: at('duty_months', i), training_hours: at('training_months', i), added: at('activity_months', i),
    })), 'Nothing in the range.')],
  });
  const tile = (visual: string, key: string) => visuals.get(visual)?.buckets.find((b) => b.key === key)?.value ?? 0;
  return {
    summary: [
      { label: 'Entries in the range', value: tile('entries_now', 'entries'), kind: 'number' },
      { label: `Headline ${money.toLowerCase()}`, value: tile('entries_now', 'value'), kind: 'money' },
      { label: 'Duty hours', value: tile('duty_now', 'hours'), kind: 'hours' },
      { label: 'Approved duty points', value: tile('duty_now', 'approved_points'), kind: 'number' },
      { label: 'Training hours', value: tile('training_now', 'hours'), kind: 'hours' },
      { label: 'Counselings', value: tile('counseling_now', 'count'), kind: 'number' },
    ],
    sections, primary: 'months', notes: stats.notes,
    period: { from: stats.period.from, to: stats.period.to, label: stats.period.label },
    privacy: stats.privacy_act,
  };
}

export function buildActivity(ctx: AppContext, t: ReportTarget, q: ReportQuery, period: Period | null): Built {
  const cfg = ctx.runtime.metrics;
  const own = ownership(t, 'activities');
  const span = periodClause('activities', 't', period?.from, period?.to);
  const where = [own.sql, 't.deleted_at IS NULL', span.sql];
  const params: unknown[] = [...own.params, ...span.params];
  if (q.category) { where.push('t.category = ?'); params.push(q.category); }
  if (q.area) { const area = ownersAreaClause(ctx, q.area); where.push(area.sql); params.push(...area.params); }
  // Work done is listed and added up; what is only planned is counted in a note (isDone, shared/constants.ts).
  const planned = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM activities t WHERE ${where.join(' AND ')} AND t.status = 'planned'`).get(...params) as { n: number }).n;
  where.push("t.status <> 'planned'");
  const { rows, cut } = scanned(ctx.db.prepare(`SELECT t.* FROM activities t WHERE ${where.join(' AND ')} ORDER BY t.date DESC, t.created_at DESC LIMIT ${SCAN_READ}`).all(...params) as Array<Record<string, unknown>>);
  const names = t.subject === 'unit' ? namesOf(ctx, rows.map((r) => r.user_id as string)) : new Map<string, string>();
  const byCategory = new Map<string, { entries: number; value: number; quantity: number }>();
  let value = 0; let outcomes = 0;
  for (const r of rows) {
    const amount = Number(r.dollar_amount) || 0;
    const counts = isSummable(r.dollar_type as string | null, cfg);
    if (counts) value = addMoney(value, amount);
    if (hasOutcome(r.result)) outcomes += 1;
    const key = (r.category as string) || 'Other';
    const b = byCategory.get(key) || { entries: 0, value: 0, quantity: 0 };
    b.entries += 1; b.value = addMoney(b.value, counts ? amount : 0); b.quantity += Number(r.quantity) || 0;
    byCategory.set(key, b);
  }
  const categories = [...byCategory.entries()].map(([name, b]) => ({ name, entries: b.entries, value: r2(b.value), quantity: b.quantity })).sort((a, b) => b.entries - a.entries);
  const columns: ReportColumn[] = [
    { key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'end_date', label: 'End date', kind: 'date', width: 9 },
    ...(t.subject === 'unit' ? [{ key: 'owner', label: 'Marine', width: 16 }] : []),
    { key: 'title', label: 'Activity', width: 28 }, { key: 'category', label: 'Category', width: 12 }, { key: 'area', label: 'Area', width: 12 },
    { key: 'quantity', label: 'Count', kind: 'number', width: 7 }, { key: 'unit_label', label: 'Of', width: 8 },
    { key: 'value', label: cfg.currency_label, kind: 'money', width: 10 }, { key: 'value_type', label: 'Value type', width: 10 }, { key: 'result', label: 'Outcome', width: 22 },
  ];
  const ledger = rows.map((r) => ({
    date: day(r.date as string), end_date: day(r.end_date as string), owner: names.get(r.user_id as string) || null, title: r.title as string,
    category: (r.category as string) || null, area: (r.eval_area as string) || null, quantity: r.quantity == null ? null : Number(r.quantity), unit_label: (r.unit_label as string) || null,
    value: r.dollar_amount == null ? null : Number(r.dollar_amount), value_type: r.dollar_type ? valueType(r.dollar_type as string, cfg)?.label || String(r.dollar_type) : null, result: (r.result as string) || null,
  }));
  const contributors = new Set(rows.map((r) => r.user_id)).size;
  return {
    summary: [
      { label: 'Entries', value: rows.length, kind: 'number' }, { label: cfg.currency_label, value: r2(value), kind: 'money', hint: 'Value types that count toward the total' },
      { label: 'With an outcome', value: pct(outcomes, rows.length), kind: 'percent' },
      ...(t.subject === 'unit' ? [{ label: 'Marines contributing', value: contributors, kind: 'number' as const }] : []),
    ],
    sections: [
      {
        id: 'categories', heading: 'By category',
        chart: { title: 'Entries by category', kind: 'number', bars: categories.map((c) => ({ label: c.name, value: c.entries })), table: 'categories', column: 'entries' },
        tables: [table('categories', 'By category', [
          { key: 'name', label: 'Category', width: 24 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 },
          { key: 'value', label: cfg.currency_label, kind: 'money', width: 12 }, { key: 'quantity', label: 'Count', kind: 'number', width: 8 },
        ], categories, 'No activities in the period.')],
      },
      { id: 'activities', heading: 'Every activity', tables: [table('activities', 'Activities', columns, ledger, 'No activities match these filters.', { total: rows.length })] },
    ],
    primary: 'activities',
    notes: [sourceNote(ctx, t), SPAN_NOTE, ...plannedNotes(planned), ...(cut ? [cutNote('activities')] : [])],
    filters: [...(q.category ? [{ label: 'Category', value: q.category }] : []), ...(q.area ? [{ label: 'Area', value: q.area }] : [])],
  };
}
