import { useMemo, useState } from 'react';
import { useToast } from '@/components/ui/toast';
import { useResumeDraft } from '@/components/FormDrafts';
import { usePagedRows } from '@/components/PagedList';
import { can, unitsWith, useDeleteRecord, useRestoreRecord, useIdentity, usePrefs, useMetrics, useMetricsReport, useRecordPages, useTeam } from '@/lib/queries';
import { DEFAULT_PERIOD, rangeForPeriod, dayKey } from '../../../shared/metrics';
import { quantityMetricId } from '../../../shared/metricEngine';
import { PERMISSIONS } from '../../../shared/permissions';
import { shortName, todayIso } from '@/lib/utils';
import { calendarNow } from '@/lib/calendar';
import { usePlace } from '@/lib/place';
import { goalFocus, type GoalDraft } from './common';

export function useGoalsPage() {
  const place = usePlace();
  const cfg = useMetrics();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const prefs = usePrefs();
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  // A page at a time, those ending soonest first (ADR-0032 §1): the server keeps only the active ones when that is the view.
  const goalList = useRecordPages('goals', { status: filter });
  const { rows: list, showMore } = usePagedRows(goalList, goalFocus);
  const remove = useDeleteRecord('goals');
  const restore = useRestoreRecord('goals');
  const [draft, setDraft] = useState<GoalDraft | null>(null);
  const [confirm, setConfirm] = useState<any>(null);
  const [counted, setCounted] = useState<any>(null);
  const me = identity?.user.id;
  // A leader assigns a shared goal to a member of its unit, as a task is assigned (ADR-0031: with a note if they like).
  const { data: team } = useTeam(Boolean(identity?.canLead));
  const roster: any[] = team?.roster || [];
  const canAssign = unitsWith(identity, PERMISSIONS.CREATE_SHARED_GOALS).length > 0;
  const nameOf = (id: string) => { const p = roster.find((r) => r.id === id); return p ? shortName(p) : 'a teammate'; };

  const yearParams = useMemo(() => { const r = rangeForPeriod(DEFAULT_PERIOD, calendarNow()); return { from: dayKey(r.start), to: dayKey(r.end), scope: 'me' }; }, []);
  const catalogQuery = useMetricsReport(yearParams);
  const metricOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of cfg.value_types) seen.set(`money:${t.key}`, `${cfg.currency_label}, ${t.label}${t.summable ? '' : ' (tracked separately)'}`);
    seen.set('duration:hours', 'Hours logged');
    for (const entry of catalogQuery.data?.catalog || []) if (!seen.has(entry.metricId)) seen.set(entry.metricId, entry.metricLabel);
    for (const unit of cfg.unit_suggestions) {
      const id = quantityMetricId(unit);
      if (!seen.has(id)) seen.set(id, unit);
    }
    return [...seen.entries()].map(([value, label]) => ({ value, label }));
  }, [cfg, catalogQuery.data]);

  const blankGoal = (): GoalDraft => ({
    title: '', description: '', type: 'quarterly', category: null,
    metric: 'manual', metric_id: null, direction: 'increase', aggregation: 'sum', measure_scope: 'subject',
    baseline_value: 0, current_value: 0, target_value: '', unit_label: '',
    status: 'active', period_start: todayIso(), period_end: '',
    visibility: prefs.defaultVisibility || 'private', unit_id: identity?.homeUnitId || null,
  });
  const newGoal = () => setDraft(blankGoal());
  // A goal saved as a draft (ADR-0030) opens here from ?draft=, as the form it was saved from.
  const restoreGoal = (p: Record<string, unknown>) => ({ ...blankGoal(), ...p }) as GoalDraft;
  const resume = useResumeDraft('goal', (d) => setDraft(restoreGoal(d.payload)));

  const canEditRow = (r: any) => r.user_id === me || can(identity, PERMISSIONS.MANAGE_RECORDS, r.unit_id);
  // Whom the form assigns the goal to, by name, when that is someone else and not who the goal already had: the only time
  // it takes an assignment note.
  const newAssignee = (d: GoalDraft) => {
    const before = d.id ? list.find((g) => g.id === d.id)?.assignee_id ?? null : null;
    return canAssign && d.visibility === 'unit' && d.assignee_id && d.assignee_id !== me && d.assignee_id !== before ? nameOf(d.assignee_id) : null;
  };

  return {
    place, cfg, toast, identity, filter, setFilter, goalList, list, showMore, remove, restore, draft, setDraft, confirm, setConfirm, counted, setCounted, me, roster,
    canAssign, nameOf, metricOptions, newGoal, restoreGoal, resume, canEditRow, newAssignee,
  };
}
