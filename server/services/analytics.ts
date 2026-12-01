import type { AppContext } from '../context.ts';
import { buildAnalysis, type Analysis } from '../../shared/analytics.ts';
import { areasFor, trackForGrade, type Track } from '../../shared/evaluationTracks.ts';
import { previousRange, formatDTG } from '../../shared/metrics.ts';
import { hydrate, withGoalProgress } from './records.ts';
import { periodBounds, reportUnits, subjectWhere, type ReportUnit } from './reports.ts';
import { periodClause } from './timeframes.ts';
import { isoDay, zonedNow } from '../lib/clock.ts';


export interface AnalysisReport extends Analysis {
  subject: string; person: { first_name: string; last_name: string; mos: string | null; rank_abbr: string | null } | undefined;
  /** About another Marine, the unit it was drawn for (the anchor), and every unit it was drawn from, that one first. */
  unit: ReportUnit | undefined; units: ReportUnit[];
  track: Track; generatedAt: string; label: string; metricsConfig: AppContext['runtime']['metrics'];
}

export function buildAnalysisReport(ctx: AppContext, opts: { userId: string; unitId?: string | null; unitIds?: string[]; period: string; from?: string | null; to?: string | null; track?: Track | null }): AnalysisReport {
  const bounds = periodBounds(opts.period, opts.from, opts.to, ctx.config.timezone);
  const cur = { start: new Date(`${bounds.from}T00:00:00`), end: new Date(`${bounds.to}T23:59:59`) };
  const prev = previousRange(cur);
  const prior = { from: isoDay(prev.start), to: isoDay(prev.end), label: `${formatDTG(prev.start)} to ${formatDTG(prev.end)}` };
  const person = ctx.db.prepare(`SELECT u.first_name, u.last_name, u.mos, r.abbr AS rank_abbr, r.grade AS rank_grade FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?`).get(opts.userId) as { first_name: string; last_name: string; mos: string | null; rank_abbr: string | null; rank_grade: string | null } | undefined;
  const track: Track = opts.track || trackForGrade(person?.rank_grade);
  // About another Marine: what they shared with every unit read, never a private entry (subjectUnits).
  const unitIds = opts.unitId ? (opts.unitIds?.length ? opts.unitIds : [opts.unitId]) : [];
  const { where, params } = subjectWhere(opts.userId, unitIds);
  const units = JSON.stringify(unitIds);
  // Both periods at once; anything with a day in either (ADR-0018). buildAnalysis sorts each into its period.
  const window = (table: 'activities' | 'awards' | 'trainings') => periodClause(table, table, prior.from, bounds.to);
  const [a, w, t] = [window('activities'), window('awards'), window('trainings')];
  const activities = (ctx.db.prepare(`SELECT * FROM activities WHERE ${where} AND deleted_at IS NULL AND ${a.sql} ORDER BY date DESC`).all(...params, ...a.params) as Array<Record<string, unknown>>).map((r) => hydrate(r, 'activities')!);
  const awards = ctx.db.prepare(`SELECT name, period_start, date, status, type FROM awards WHERE ${where} AND deleted_at IS NULL AND ${w.sql}`).all(...params, ...w.params) as Array<{ name: string; period_start: string | null; date: string | null; status: string; type: string | null }>;
  const trainings = ctx.db.prepare(`SELECT title, date, end_date, ongoing, hours, type, status FROM trainings WHERE ${where} AND deleted_at IS NULL AND ${t.sql}`).all(...params, ...t.params) as Array<{ title: string; date: string | null; end_date: string | null; ongoing: number; hours: number | null; type: string | null; status: string | null }>;
  const counselings = ctx.db.prepare(`SELECT date, type, acknowledged_at FROM counselings WHERE ${where} AND deleted_at IS NULL AND stage = 'final' AND date >= ? AND date <= ?`).all(...params, prior.from, bounds.to) as Array<{ date: string | null; type: string | null; acknowledged_at: string | null }>;
  const goalWhere = unitIds.length ? `(user_id = ? OR assignee_id = ?) AND unit_id IN (SELECT value FROM json_each(?)) AND visibility = 'unit'` : '(user_id = ? OR assignee_id = ?)';
  const goalParams = unitIds.length ? [opts.userId, opts.userId, units] : [opts.userId, opts.userId];
  const goals = withGoalProgress(ctx, ctx.db.prepare(`SELECT * FROM goals WHERE ${goalWhere} AND deleted_at IS NULL AND (period_end IS NULL OR period_end >= ?) AND (period_start IS NULL OR period_start <= ?) ORDER BY updated_at DESC LIMIT 50`).all(...goalParams, bounds.from, bounds.to) as never[]) as Array<Record<string, unknown>>;
  const profile = unitIds.length ? null : (ctx.db.prepare('SELECT * FROM readiness WHERE user_id = ?').get(opts.userId) as Record<string, unknown> | undefined) || {};
  const named = reportUnits(ctx, unitIds);
  const today = isoDay(zonedNow(ctx.config.timezone));
  const analysis = buildAnalysis({
    activities: activities as never, period: { from: bounds.from, to: bounds.to, label: bounds.label }, prior, today, areas: areasFor(track), track, metrics: ctx.runtime.metrics,
    goals: goals as never, trainings, awards, counselings, profile,
    // About another Marine, no composite score of them: each entry keeps its own, as their record shows it.
    averageStrength: !unitIds.length,
  });
  return {
    ...analysis, track, label: bounds.label, person, unit: named[0], units: named, metricsConfig: ctx.runtime.metrics,
    subject: `${person?.rank_abbr || ''} ${person?.first_name || ''} ${person?.last_name || ''}`.replace(/\s+/g, ' ').trim(),
    generatedAt: today,
  };
}
