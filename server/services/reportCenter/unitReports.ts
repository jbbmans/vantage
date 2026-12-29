import type { AppContext, SessionUser } from '../../context.ts';
import { zonedDay } from '../../lib/clock.ts';
import { zoneOf } from '../../lib/zone.ts';
import type { Scope } from '../../authz/scope.ts';
import { unitDashboard } from '../dashboard.ts';
import { teamWorkload } from '../record.ts';
import { personnelRoster } from '../personnelRecords.ts';
import { formatDTG } from '../../../shared/metrics.ts';
import { STAGE_LABEL, type Stage } from '../../../shared/caseModel.ts';
import { PERSONNEL_STATUSES, type ReportColumn, type ReportQuery, type ReportSection } from '../../../shared/reportCatalog.ts';
import { SCAN_READ, scanned, cutNote, DAY_MS, words, personName, table, namesOf } from './helpers.ts';
import { type ReportTarget, type Period, NO_DETAIL, detailNotes, type Built, sourceNote, SPAN_NOTE, plannedNotes } from './target.ts';

/**
 * The unit performance, leadership, personnel and workload reports.
 */

const dashboardOf = (ctx: AppContext, user: SessionUser, scope: Scope, t: ReportTarget, period: Period) =>
  unitDashboard(ctx, t.unitId!, period.from || '1970-01-01', period.to || zonedDay(t.zone), { units: t.unitIds, detailIn: new Set(t.detailUnits) }, { id: user.id, scope }, t.zone);
const memberLabel = (m: { rank_abbr: string | null; name: string }) => `${m.rank_abbr ? `${m.rank_abbr} ` : ''}${m.name}`;

export function buildUnit(ctx: AppContext, user: SessionUser, scope: Scope, t: ReportTarget, period: Period): Built {
  const cfg = ctx.runtime.metrics;
  const d = dashboardOf(ctx, user, scope, t, period);
  // Marines are listed from the units the reader sees by Marine, as on the Output tab (unitDashboard).
  const named = t.detailUnits.length > 0;
  const sections: ReportSection[] = [
    {
      id: 'weeks', heading: 'Week by week',
      chart: { title: 'Entries by week', kind: 'number', bars: d.weekly.map((w) => ({ label: formatDTG(w.week), value: w.entries })), table: 'weeks', column: 'entries', shape: 'columns' },
      tables: [table('weeks', 'Week by week', [
        { key: 'week', label: 'Week of', kind: 'date', width: 10 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 }, { key: 'dollars', label: cfg.currency_label, kind: 'money', width: 12 },
      ], d.weekly.map((w) => ({ week: w.week, entries: w.entries, dollars: w.dollars })), 'Nothing was shared in the period.')],
    },
    {
      id: 'categories', heading: 'By category',
      tables: [
        table('categories', 'By category', [{ key: 'category', label: 'Category', width: 24 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 }, { key: 'dollars', label: cfg.currency_label, kind: 'money', width: 12 }],
          d.by_category.map((c) => ({ category: c.category, entries: c.entries, dollars: c.dollars })), 'Nothing was shared in the period.'),
        table('areas', 'By evaluation area', [{ key: 'area', label: 'Area', width: 24 }, { key: 'entries', label: 'Entries', kind: 'number', width: 8 }],
          d.by_area.map((a) => ({ area: a.area, entries: a.entries })), 'Nothing was shared in the period.'),
      ],
    },
  ];
  if (d.by_team.length) {
    sections.push({
      id: 'teams', heading: 'Team by team',
      tables: [table('teams', 'Team by team', [
        { key: 'name', label: 'Team', width: 20 }, { key: 'members', label: 'Marines', kind: 'number', width: 8 }, { key: 'contributors', label: 'Contributing', kind: 'number', width: 9 },
        { key: 'entries', label: 'Entries', kind: 'number', width: 8 }, { key: 'dollars', label: cfg.currency_label, kind: 'money', width: 12 },
      ], d.by_team.map((x) => ({ name: x.name, members: x.members, contributors: x.contributors, entries: x.entries, dollars: x.dollars })), 'No teams beneath the unit.')],
    });
  }
  if (named) {
    sections.push({
      id: 'members', heading: 'Marine by Marine',
      tables: [table('members', 'Marine by Marine', [
        { key: 'name', label: 'Marine', width: 18 }, { key: 'billet', label: 'Billet', width: 14 }, ...(d.by_team.length ? [{ key: 'team', label: 'Team', width: 12 }] : []),
        { key: 'entries', label: 'Entries', kind: 'number', width: 7 }, { key: 'dollars', label: cfg.currency_label, kind: 'money', width: 11 }, { key: 'completeness', label: 'Complete', kind: 'percent', width: 8 },
        { key: 'last_entry', label: 'Last entry', kind: 'date', width: 9 }, { key: 'open_tasks', label: 'Open tasks', kind: 'number', width: 7 },
      ], d.members.map((m) => ({ name: memberLabel(m), billet: m.billet, team: m.team, entries: m.entries, dollars: m.dollars, completeness: m.completeness, last_entry: m.last_entry, open_tasks: m.open_tasks })), 'No Marines in the unit.')],
    });
  }
  return {
    summary: [
      { label: 'Marines', value: d.totals.members, kind: 'number' }, { label: 'Contributing', value: d.totals.contributors, kind: 'number' },
      { label: 'Entries shared', value: d.totals.entries, kind: 'number' }, { label: cfg.currency_label, value: d.totals.dollars, kind: 'money' },
      { label: 'Complete entries', value: d.totals.completeness, kind: 'percent', hint: 'With an outcome stated' },
      { label: 'Open tasks', value: d.totals.open_tasks, kind: 'number' }, { label: 'Active goals', value: d.totals.active_goals, kind: 'number' },
      { label: 'Awards in progress', value: d.totals.awards_in_progress, kind: 'number' },
    ],
    sections, primary: named ? 'members' : 'weeks',
    notes: [sourceNote(ctx, t), SPAN_NOTE, 'An entry begun before the period counts in its first week.', ...plannedNotes(d.totals.planned), ...detailNotes(t)],
  };
}

export function buildLeadership(ctx: AppContext, user: SessionUser, scope: Scope, t: ReportTarget, period: Period): Built {
  const d = dashboardOf(ctx, user, scope, t, period);
  const named = t.detailUnits.length > 0;
  const units = JSON.stringify(t.unitIds);
  const today = zonedDay(zoneOf(ctx, user));
  const AWARDS = `FROM awards WHERE unit_id IN (SELECT value FROM json_each(?)) AND visibility = 'unit' AND deleted_at IS NULL AND status IN ('recommended', 'submitted', 'approved')`;
  const TASKS = `FROM tasks WHERE unit_id IN (SELECT value FROM json_each(?)) AND visibility = 'unit' AND deleted_at IS NULL AND status <> 'completed' AND due_date IS NOT NULL AND due_date < ?`;
  const awardRead = scanned(ctx.db.prepare(`SELECT name, type, status, date, user_id ${AWARDS} ORDER BY CASE status WHEN 'recommended' THEN 0 WHEN 'submitted' THEN 1 ELSE 2 END, date LIMIT ${SCAN_READ}`).all(units) as Array<{ name: string; type: string | null; status: string; date: string | null; user_id: string }>);
  const taskRead = scanned(ctx.db.prepare(`SELECT title, due_date, priority, assignee_id, user_id ${TASKS} ORDER BY due_date LIMIT ${SCAN_READ}`).all(units, today) as Array<{ title: string; due_date: string; priority: string | null; assignee_id: string | null; user_id: string }>);
  const [awards, tasks] = [awardRead.rows, taskRead.rows];
  // Their counts are of every one, however many the lists hold.
  const awardCount = awardRead.cut ? (ctx.db.prepare(`SELECT COUNT(*) AS n ${AWARDS}`).get(units) as { n: number }).n : awards.length;
  const taskCount = taskRead.cut ? (ctx.db.prepare(`SELECT COUNT(*) AS n ${TASKS}`).get(units, today) as { n: number }).n : tasks.length;
  const names = namesOf(ctx, [...awards.map((a) => a.user_id), ...tasks.map((x) => x.assignee_id || x.user_id)]);
  const due = d.members.filter((m) => m.counseling_due);
  const unready = d.members.filter((m) => m.readiness_complete < 5);
  // The averages count only Marines whose records the reader may open, and say how many when that is not everyone.
  const scored = d.totals.readiness_members;
  const scoredHint = scored < d.totals.members ? { hint: `Of the ${scored} ${scored === 1 ? 'Marine' : 'Marines'} whose records you may open` } : {};
  const sections: ReportSection[] = [];
  if (named) {
    sections.push({
      id: 'counseling', heading: 'Counseling due', lede: 'No counseling shared with the unit in the last 45 days.',
      tables: [table('counseling', 'Counseling due', [
        { key: 'name', label: 'Marine', width: 20 }, { key: 'billet', label: 'Billet', width: 16 }, ...(d.by_team.length ? [{ key: 'team', label: 'Team', width: 12 }] : []),
        { key: 'last', label: 'Last counseling', kind: 'date', width: 10 },
      ], due.map((m) => ({ name: memberLabel(m), billet: m.billet, team: m.team, last: m.last_counseling })), 'Every Marine has been counseled in the last 45 days.')],
    });
  }
  sections.push({
    id: 'awards', heading: 'Awards in progress',
    tables: [table('awards', 'Awards in progress', [
      { key: 'name', label: 'Award', width: 26 }, { key: 'marine', label: 'Marine', width: 18 }, { key: 'type', label: 'Type', width: 12 },
      { key: 'status', label: 'Status', width: 10 }, { key: 'date', label: 'Date', kind: 'date', width: 9 },
    ], awards.map((a) => ({ name: a.name, marine: names.get(a.user_id) || null, type: words(a.type), status: words(a.status), date: a.date })), 'No awards are in progress.', { total: awardCount })],
  });
  sections.push({
    id: 'tasks', heading: 'Overdue tasks',
    tables: [table('tasks', 'Overdue tasks', [
      { key: 'title', label: 'Task', width: 30 }, { key: 'assignee', label: 'Assigned to', width: 18 }, { key: 'priority', label: 'Priority', width: 9 },
      { key: 'due', label: 'Due', kind: 'date', width: 9 }, { key: 'days', label: 'Days late', kind: 'number', width: 8 },
    ], tasks.map((x) => ({ title: x.title, assignee: names.get(x.assignee_id || x.user_id) || null, priority: words(x.priority), due: x.due_date, days: Math.round((Date.parse(today) - Date.parse(x.due_date)) / DAY_MS) })), 'No shared task is overdue.', { total: taskCount })],
  });
  if (named) {
    sections.push({
      id: 'readiness', heading: 'Readiness not fully reported', lede: 'PFT, CFT, rifle qualification, MCMAP belt and PME: how many of the five each Marine has on record.',
      tables: [table('readiness', 'Readiness not fully reported', [
        { key: 'name', label: 'Marine', width: 20 }, { key: 'billet', label: 'Billet', width: 16 }, { key: 'reported', label: 'Reported of 5', kind: 'number', width: 9 },
      ], unready.map((m) => ({ name: memberLabel(m), billet: m.billet, reported: m.readiness_complete })), 'Every Marine has all five on record.')],
    });
  }
  return {
    summary: [
      ...(named ? [{ label: 'Counseling due', value: due.length, kind: 'number' as const }] : []),
      { label: 'Awards in progress', value: awardCount, kind: 'number' }, { label: 'Overdue tasks', value: taskCount, kind: 'number' },
      ...(named ? [{ label: 'Readiness incomplete', value: unready.length, kind: 'number' as const }] : []),
      ...(scored ? [{ label: 'Average PFT', value: d.totals.avg_pft, kind: 'number' as const, ...scoredHint }, { label: 'Average CFT', value: d.totals.avg_cft, kind: 'number' as const, ...scoredHint }] : []),
    ],
    sections, primary: named ? 'counseling' : 'awards',
    notes: [
      sourceNote(ctx, t), 'Counselings are dated, never quoted.', ...detailNotes(t),
      ...(awardRead.cut ? [cutNote('awards in progress', { totals: true, dated: false })] : []),
      ...(taskRead.cut ? [cutNote('overdue tasks', { totals: true, dated: false })] : []),
    ],
  };
}

const ACCOUNT_STATUS: Record<string, string> = { active: 'Active', locked: 'Locked', never_signed_in: 'Never signed in', must_change_password: 'Must change password', deactivated: 'Deactivated' };

export function buildPersonnel(ctx: AppContext, user: SessionUser, scope: Scope, t: ReportTarget, q: ReportQuery): Built {
  const roster = personnelRoster(ctx, scope, user.id, t.unitId!);
  const status = q.status && PERSONNEL_STATUSES.some((s) => s.value === q.status) ? q.status : 'all';
  const rows = roster.rows.filter((r) => status === 'all' || (status === 'unsupervised' ? !r.supervisor : !r.checked_in_on));
  const withStatus = rows.some((r) => r.status);
  const columns: ReportColumn[] = [
    { key: 'name', label: 'Marine', width: 18 }, { key: 'mos', label: 'MOS', width: 6 }, { key: 'unit', label: 'Unit', width: 14 }, { key: 'billet', label: 'Billet', width: 14 },
    { key: 'supervisor', label: 'Supervisor', width: 16 }, { key: 'start', label: 'Assigned', kind: 'date', width: 9 }, { key: 'checked_in', label: 'Checked in', kind: 'date', width: 9 },
    { key: 'eas', label: 'EAS', kind: 'date', width: 9 }, { key: 'responsibilities', label: 'Responsibilities', width: 18 }, { key: 'roles', label: 'Roles', width: 14 },
    ...(withStatus ? [{ key: 'status', label: 'Account', width: 10 }] : []),
  ];
  const out = rows.map((r) => ({
    name: personName(r), mos: r.mos, unit: r.assignment.unit_short || r.assignment.unit_name, billet: r.assignment.billet, supervisor: r.supervisor ? personName(r.supervisor) : null,
    start: r.assignment.assignment_start, checked_in: r.checked_in_on, eas: r.eas, responsibilities: r.responsibilities.join('; ') || null, roles: r.roles.map((x) => x.name).join('; ') || null,
    status: r.status ? ACCOUNT_STATUS[r.status] || words(r.status) : null,
  }));
  const all = roster.rows;
  // The roster by the unit each Marine is on, from the same rows as its count: every Marine once, at their own team.
  const units = new Map<string, { unit: string; marines: number; no_supervisor: number; no_billet: number }>();
  for (const r of all) {
    const key = r.assignment.unit_id || '';
    const u = units.get(key) || { unit: r.assignment.unit_short || r.assignment.unit_name || 'No unit', marines: 0, no_supervisor: 0, no_billet: 0 };
    u.marines += 1; if (!r.supervisor) u.no_supervisor += 1; if (!r.assignment.billet) u.no_billet += 1;
    units.set(key, u);
  }
  const byUnit = [...units.values()].sort((a, b) => b.marines - a.marines || a.unit.localeCompare(b.unit));
  return {
    summary: [
      { label: 'On the roster', value: all.length, kind: 'number' }, { label: 'Supervisor named', value: all.filter((r) => r.supervisor).length, kind: 'number' },
      { label: 'No supervisor', value: all.filter((r) => !r.supervisor).length, kind: 'number' }, { label: 'No check-in date', value: all.filter((r) => !r.checked_in_on).length, kind: 'number' },
      { label: 'Holding a responsibility', value: all.filter((r) => r.responsibilities.length).length, kind: 'number' },
    ],
    sections: [
      { id: 'roster', heading: 'Roster', tables: [table('roster', 'Personnel', columns, out, 'Nobody matches these filters.')] },
      ...(byUnit.length > 1 ? [{
        id: 'by_unit', heading: 'Unit by unit',
        chart: { title: 'Marines on each unit’s roster', kind: 'number' as const, bars: byUnit.map((x) => ({ label: x.unit, value: x.marines })), table: 'by_unit', column: 'marines' },
        tables: [table('by_unit', 'By unit', [
          { key: 'unit', label: 'Unit', width: 20 }, { key: 'marines', label: 'Marines', kind: 'number', width: 8 },
          { key: 'no_supervisor', label: 'No supervisor', kind: 'number', width: 9 }, { key: 'no_billet', label: 'No billet', kind: 'number', width: 8 },
        ], byUnit, 'Nobody is on the roster.')],
      }] : []),
    ],
    primary: 'roster',
    notes: ['Each Marine once, at their own team beneath the unit. Account status shows only for the Marines you manage.'],
    filters: status !== 'all' ? [{ label: 'Showing', value: PERSONNEL_STATUSES.find((s) => s.value === status)!.label }] : [],
  };
}

export function buildWorkload(ctx: AppContext, user: SessionUser, scope: Scope, t: ReportTarget, period: Period): Built {
  const tz = zoneOf(ctx, user);
  const w = teamWorkload(ctx, user, scope, t.unitId!, { from: period.from || '1970-01-01', to: period.to || zonedDay(tz), timezone: tz });
  const s = w.section;
  const stages = Object.entries(s.by_stage).map(([stage, n]) => ({ stage: STAGE_LABEL[stage as Stage] || words(stage), open: n })).sort((a, b) => b.open - a.open);
  const sections: ReportSection[] = [
    {
      id: 'stages', heading: 'Where the open work stands',
      chart: { title: 'Open work by stage', kind: 'number', bars: stages.map((x) => ({ label: x.stage || '', value: x.open })), table: 'stages', column: 'open' },
      tables: [
        table('stages', 'By stage', [{ key: 'stage', label: 'Stage', width: 20 }, { key: 'open', label: 'Open', kind: 'number', width: 8 }], stages, 'No open work.'),
        table('aging', 'By age', [{ key: 'age', label: 'Open for', width: 20 }, { key: 'open', label: 'Open', kind: 'number', width: 8 }], [
          { age: 'Under 7 days', open: s.aging.under_7_days }, { age: '7 to 30 days', open: s.aging.from_7_to_30_days }, { age: 'Over 30 days', open: s.aging.over_30_days },
        ], 'No open work.'),
        table('waiting', 'Waiting on', [{ key: 'on', label: 'Waiting on', width: 20 }, { key: 'count', label: 'Documents', kind: 'number', width: 8 }, { key: 'oldest', label: 'Longest (hours)', kind: 'number', width: 10 }],
          Object.entries(s.by_waiting).map(([on, v]) => ({ on: words(on), count: v.count, oldest: v.oldest_hours })), 'Nothing is waiting.'),
      ],
    },
    {
      id: 'procedures', heading: 'By procedure',
      tables: [table('procedures', 'By procedure', [
        { key: 'short', label: 'Procedure', width: 14 }, { key: 'title', label: 'What it is', width: 30 }, { key: 'open', label: 'Open', kind: 'number', width: 7 },
        { key: 'unassigned', label: 'Unassigned', kind: 'number', width: 8 }, { key: 'blocked', label: 'Blocked', kind: 'number', width: 7 }, { key: 'overdue', label: 'Overdue', kind: 'number', width: 7 },
      ], s.by_procedure.map((p) => ({ short: p.short, title: p.title, open: p.open, unassigned: p.unassigned, blocked: p.blocked, overdue: p.overdue })), 'No open work.')],
    },
  ];
  if (w.members_visible) {
    sections.push({
      id: 'members', heading: 'Marine by Marine', lede: `Held now, and what each recorded on shared work from ${formatDTG(w.window.from)} to ${formatDTG(w.window.to)}.`,
      tables: [table('members', 'Marine by Marine', [
        { key: 'name', label: 'Marine', width: 18 }, ...(w.rolls_up ? [{ key: 'team', label: 'Team', width: 12 }] : []),
        { key: 'assigned', label: 'Holding', kind: 'number', width: 7 }, { key: 'overdue', label: 'Overdue', kind: 'number', width: 7 }, { key: 'blocked', label: 'Blocked', kind: 'number', width: 7 },
        { key: 'researched', label: 'Researched', kind: 'number', width: 8 }, { key: 'submitted', label: 'Submitted', kind: 'number', width: 8 },
        { key: 'verified', label: 'Verified', kind: 'number', width: 7 }, { key: 'resolved', label: 'Resolved', kind: 'number', width: 7 }, { key: 'last', label: 'Last recorded', kind: 'date', width: 9 },
      ], w.members.map((m) => ({
        name: memberLabel(m), team: m.team, assigned: m.assigned, overdue: m.overdue, blocked: m.blocked,
        researched: m.documents_researched, submitted: m.submitted_actions, verified: m.verified_outcomes, resolved: m.resolved_work,
        // The day it was where the reader is; the instant's own first ten characters are the UTC date.
        last: m.last_recorded_at ? zonedDay(tz, 0, new Date(m.last_recorded_at)) : null,
      })), 'No Marines in the unit.')],
    });
  }
  return {
    summary: [
      { label: 'Open', value: s.open, kind: 'number' }, { label: 'Unassigned', value: s.unassigned, kind: 'number' }, { label: 'Overdue', value: s.overdue, kind: 'number' },
      { label: 'Blocked', value: s.blocked, kind: 'number' }, { label: 'Waiting', value: s.waiting, kind: 'number' },
      { label: 'Resolved in the period', value: s.resolved, kind: 'number' }, { label: 'Documents researched', value: s.documents_researched, kind: 'number' },
    ],
    sections, primary: w.members_visible ? 'members' : 'procedures',
    notes: [sourceNote(ctx, t), ...w.limitations, ...(w.members_visible ? [] : [NO_DETAIL])],
  };
}
