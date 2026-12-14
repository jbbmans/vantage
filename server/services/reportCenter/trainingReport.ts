import type { AppContext, SessionUser } from '../../context.ts';
import { periodClause } from '../timeframes.ts';
import { formatDTG } from '../../../shared/metrics.ts';
import { DUE_SOON_DAYS, TRAINING_STATUSES, type ReportColumn, type ReportQuery, type ReportSection } from '../../../shared/reportCatalog.ts';
import { SCAN_READ, scanned, cutNote, r2, words, day, table, namesOf, unitLabel } from './helpers.ts';
import { type ReportTarget, ownership, type Period, asOfDay, NO_DETAIL, type Built, sourceNote } from './target.ts';
import { type Requirement, requirementStandings } from './standings.ts';

/**
 * Training: what was completed, and where each Marine stands against the requirements.
 */

const STANDING_LABEL: Record<string, string> = { met: 'Met', due_soon: 'Due soon', overdue: 'Past due', missing: 'No record' };

export function buildTraining(ctx: AppContext, user: SessionUser, t: ReportTarget, q: ReportQuery, period: Period | null): Built {
  const asOf = asOfDay(ctx, user, q);
  const own = ownership(t, 'trainings');
  const span = periodClause('trainings', 't', period?.from, period?.to);
  const where = [own.sql, 't.deleted_at IS NULL', span.sql];
  const params: unknown[] = [...own.params, ...span.params];
  if (q.kind) { where.push('t.type = ?'); params.push(q.kind); }
  const { rows, cut } = scanned(ctx.db.prepare(`SELECT t.* FROM trainings t WHERE ${where.join(' AND ')} ORDER BY t.date DESC LIMIT ${SCAN_READ}`).all(...params) as Array<Record<string, unknown>>);
  const names = t.subject === 'unit' ? namesOf(ctx, rows.map((r) => r.user_id as string)) : new Map<string, string>();
  // The period's totals count every course in it, however many the list holds.
  const totals = cut
    ? ctx.db.prepare(`SELECT COUNT(*) AS courses, COALESCE(SUM(t.hours), 0) AS hours FROM trainings t WHERE ${where.join(' AND ')}`).get(...params) as { courses: number; hours: number }
    : { courses: rows.length, hours: rows.reduce((n, r) => n + (Number(r.hours) || 0), 0) };
  const hours = totals.hours;
  const courses = rows.map((r) => ({
    date: day(r.date as string), end_date: day(r.end_date as string), owner: names.get(r.user_id as string) || null, title: r.title as string,
    type: words(r.type as string), hours: r.hours == null ? null : Number(r.hours), provider: (r.provider as string) || null, status: words(r.status as string),
  }));
  const courseColumns: ReportColumn[] = [
    { key: 'date', label: 'Date', kind: 'date', width: 9 }, { key: 'end_date', label: 'End date', kind: 'date', width: 9 },
    ...(t.subject === 'unit' ? [{ key: 'owner', label: 'Marine', width: 16 }] : []),
    { key: 'title', label: 'Course', width: 30 }, { key: 'type', label: 'Type', width: 12 }, { key: 'hours', label: 'Hours', kind: 'hours', width: 7 },
    { key: 'provider', label: 'Provider', width: 14 }, { key: 'status', label: 'Status', width: 10 },
  ];

  const { orgId, requirements, standings } = requirementStandings(ctx, t, asOf, q.kind);
  const status = q.status && TRAINING_STATUSES.some((s) => s.value === q.status) ? q.status : 'all';

  const shown = standings.filter((x) => status === 'all' || x.s.status === status);
  const unitNames = new Map<string, string>();
  const appliesTo = (r: Requirement) => {
    if (!r.unit_id) return 'Every unit';
    if (!unitNames.has(r.unit_id)) unitNames.set(r.unit_id, unitLabel(ctx, r.unit_id) || 'A unit');
    return unitNames.get(r.unit_id)!;
  };
  const recurs = (r: Requirement) => (r.interval_months ? `Every ${r.interval_months} month${r.interval_months === 1 ? '' : 's'}` : 'Once');
  const counts = (key: string) => standings.filter((x) => x.s.status === key).length;

  const sections: ReportSection[] = [{ id: 'courses', heading: 'Training in the period', tables: [table('courses', 'Training', courseColumns, courses, 'No training in the period.', { total: totals.courses })] }];
  const lede = `Where each stands on ${formatDTG(asOf)}. Due soon is due again within ${DUE_SOON_DAYS} days.`;
  if (!orgId) {
    sections.push({ id: 'requirements', heading: 'Against the training requirements', tables: [], notes: ['Not in a Unit Instance, so no training requirements apply.'] });
  } else if (t.subject === 'unit') {
    const summary = requirements.map((r) => {
      const of = standings.filter((x) => x.r.id === r.id);
      const n = (key: string) => of.filter((x) => x.s.status === key).length;
      return { title: r.title, type: words(r.type), applies: appliesTo(r), recurs: recurs(r), marines: of.length, met: n('met'), due_soon: n('due_soon'), overdue: n('overdue'), missing: n('missing') };
    });
    sections.push({
      id: 'requirements', heading: 'Against the training requirements', lede,
      chart: { title: 'Marines who have met each requirement', kind: 'number', bars: summary.map((x) => ({ label: x.title, value: x.met })), table: 'requirements', column: 'met', level: true },
      tables: [table('requirements', 'By requirement', [
        { key: 'title', label: 'Requirement', width: 24 }, { key: 'type', label: 'Type', width: 10 }, { key: 'applies', label: 'Applies to', width: 14 }, { key: 'recurs', label: 'Recurs', width: 10 },
        { key: 'marines', label: 'Marines', kind: 'number', width: 7 }, { key: 'met', label: 'Met', kind: 'number', width: 6 }, { key: 'due_soon', label: 'Due soon', kind: 'number', width: 7 },
        { key: 'overdue', label: 'Past due', kind: 'number', width: 7 }, { key: 'missing', label: 'No record', kind: 'number', width: 7 },
      ], summary, 'The Unit Instance has no training requirements in use.')],
    });
    if (t.detail) {
      sections.push({
        id: 'standing', heading: 'By Marine',
        tables: [table('standing', 'Each Marine against each requirement', [
          { key: 'marine', label: 'Marine', width: 18 }, ...(t.unitIds.length > 1 ? [{ key: 'team', label: 'Team', width: 12 }] : []),
          { key: 'requirement', label: 'Requirement', width: 24 }, { key: 'last', label: 'Last completed', kind: 'date', width: 10 }, { key: 'due', label: 'Due again', kind: 'date', width: 10 },
          { key: 'status', label: 'Standing', width: 9 },
        ], shown.map((x) => ({ marine: x.p.name, team: x.p.team, requirement: x.r.title, last: x.s.last, due: x.s.due, status: STANDING_LABEL[x.s.status] })), 'No Marine matches this standing.')],
      });
    }
  } else {
    sections.push({
      id: 'standing', heading: 'Against the training requirements', lede,
      tables: [table('standing', 'Each requirement', [
        { key: 'requirement', label: 'Requirement', width: 26 }, { key: 'applies', label: 'Applies to', width: 14 }, { key: 'recurs', label: 'Recurs', width: 10 },
        { key: 'last', label: 'Last completed', kind: 'date', width: 10 }, { key: 'due', label: 'Due again', kind: 'date', width: 10 }, { key: 'status', label: 'Standing', width: 9 },
      ], shown.map((x) => ({ requirement: x.r.title, applies: appliesTo(x.r), recurs: recurs(x.r), last: x.s.last, due: x.s.due, status: STANDING_LABEL[x.s.status] })), 'No requirement matches this standing.')],
    });
  }
  return {
    summary: [
      { label: 'Courses in the period', value: totals.courses, kind: 'number' }, { label: 'Training hours', value: r2(hours), kind: 'hours' },
      ...(orgId ? [
        { label: 'Met', value: counts('met'), kind: 'number' as const }, { label: 'Due soon', value: counts('due_soon'), kind: 'number' as const },
        { label: 'Past due', value: counts('overdue'), kind: 'number' as const }, { label: 'No record', value: counts('missing'), kind: 'number' as const },
      ] : []),
    ],
    sections,
    primary: !orgId ? 'courses' : t.subject === 'unit' && !t.detail ? 'requirements' : 'standing',
    notes: [
      sourceNote(ctx, t),
      'A requirement is met by a completed course with its title, with its course code, or with its course code in the title. No record means no such course was shared, not that none was taken.',
      ...(t.subject === 'unit' && !t.detail ? [NO_DETAIL] : []),
      ...(cut ? [cutNote('courses in the period', { totals: true })] : []),
    ],
    filters: [
      { label: 'Standing on', value: formatDTG(asOf) },
      ...(q.kind ? [{ label: 'Type', value: words(q.kind)! }] : []),
      ...(status !== 'all' ? [{ label: 'Standing', value: TRAINING_STATUSES.find((s) => s.value === status)!.label }] : []),
    ],
  };
}
