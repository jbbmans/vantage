import { useEffect, useId } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Target, Sparkles, ArrowRight } from 'lucide-react';
import { PageHeader, Button, Field, Input, Select, Textarea, EmptyState, NumberInput, Segmented, Skeleton } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import RecordDialog, { missing } from '@/components/RecordDialog';
import { DraftStrip } from '@/components/FormDrafts';
import VisibilityPicker from '@/components/VisibilityPicker';
import { AiAction } from '@/components/AiPanel';
import { track } from '@/lib/telemetry';
import { DateText, onText } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { EmptyList, PagedFooter, RefreshFailed } from '@/components/PagedList';
import { useGoalContributors } from '@/lib/queries';
import { useModulesOff } from '@/lib/useNav';
import { OnlyItsRecord } from '@/components/ModuleGate';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { GOAL_TYPES, GOAL_STATUS, categoryNames } from '../../shared/constants';
import { formatNumber, formatDollars } from '../../shared/metrics';
import { PERMISSIONS } from '../../shared/permissions';
import { humanize } from '@/lib/utils';
import { ASSIGNMENT_NOTE_MAX } from '../../shared/workflowMessages';
import { DIRECTION_OPTIONS, toGoalDraft, type GoalDraft } from './goals/common';
import { useGoalsPage } from './goals/useGoalsPage';
import { GoalCard } from './goals/GoalCard';

const AGGREGATION_OPTIONS = [
  { value: 'sum', label: 'Add them up' },
  { value: 'max', label: 'Take the highest' },
  { value: 'min', label: 'Take the lowest' },
  { value: 'average', label: 'Take the average' },
  { value: 'latest', label: 'Take the most recent' },
  { value: 'distinct', label: 'Count how many outcomes' },
];

export default function Goals() {
  const {
    place, cfg, toast, identity, filter, setFilter, goalList, list, showMore, remove, restore, draft, setDraft, confirm, setConfirm, counted, setCounted, me, roster,
    canAssign, nameOf, metricOptions, newGoal, restoreGoal, resume, canEditRow, newAssignee,
  } = useGoalsPage();
  // Goals and the career plan differ in who sees them and whether they are measured; each page says so and points to
  // the other, unless the Unit Instance turned the other off (ADR-0081).
  const modulesOff = useModulesOff();
  const careerPlanOn = !modulesOff.has('careerPlan');
  // Reached while Goals is off only by a link to one saved form: that form, and none of the page's own (ADR-0079).
  const offered = !modulesOff.has('goals');

  return (
    <div className="page">
      {!offered ? <OnlyItsRecord id="goals" opening={resume.reading} /> : <>
      <PageHeader eyebrow={place.group} title="Goals" lede={<>What you are aiming for, measured from where you started.{careerPlanOn && <> Your next career steps, which only you see, go in your <Link to="/career" className="link">career plan</Link>.</>}</>}>
        <Segmented value={filter} onChange={setFilter} options={[{ value: 'active', label: 'Active' }, { value: 'all', label: 'All' }]} label="Filter" />
        <Button variant="primary" onClick={newGoal}><Plus className="h-4 w-4" />New goal</Button>
      </PageHeader>

      <DraftStrip kind="goal" onContinue={resume.open} />

      {goalList.isPending ? <Skeleton className="h-40" /> : goalList.isError && !goalList.data ? (
        <QueryFailure error={goalList.error} what="Your goals" onRetry={() => goalList.refetch()} />
      ) : list.length === 0 && !goalList.hasNextPage ? (
        <EmptyList list={goalList}><EmptyState icon={Target} title={filter === 'active' ? 'No active goals' : 'No goals yet'} description="Pick one number you want to move this quarter, in the unit the work is measured in." action={<Button variant="primary" onClick={newGoal}>New goal</Button>} /></EmptyList>
      ) : (
        <><RefreshFailed list={goalList} /><div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {list.map((g) => <GoalCard key={g.id} g={g} canEditRow={canEditRow} setCounted={setCounted} setDraft={setDraft} setConfirm={setConfirm} />)}
        </div>
        <PagedFooter list={goalList} shown={list.length} order="those ending soonest first" more="More goals" onMore={showMore} className="card mt-3" /></>
      )}
      </>}

      <RecordDialog<GoalDraft>
        store="goals" fromCurrent={toGoalDraft} open={Boolean(draft)} onOpenChange={(o) => { if (!o) { setDraft(null); resume.done(); } }} initial={draft}
        title={draft?.id ? 'Edit goal' : 'New goal'} noun="Goal"
        formDraft={{ kind: 'goal', saved: resume.saved, restore: restoreGoal, told: (d) => (d.assignee_id && d.assignee_id !== me ? nameOf(d.assignee_id) : null), onChange: resume.done }}
        validate={(d) => {
          if (!d.title.trim()) return missing('title', 'A title is required.');
          if (d.metric_id && d.direction !== 'completion' && d.target_value === '') return missing('target_value', 'Say what the target is.');
          return null;
        }}
        fields={(d, set, errors) => (
          <>
            <div className="flex items-end gap-2">
              <Field label="Goal" required error={errors.title} className="flex-1">
                <Input autoFocus value={d.title} onChange={onText(set, 'title')} placeholder="Reconcile every aged obligation before FY close" />
              </Field>
              <AiAction
                workflow="goal_draft"
                input={{ objective: d.title || d.description, target_date: d.period_end || null, context: d.description }}
                label="Make it measurable"
                onResult={(out) => {
                  if (out.title) set('title', String(out.title));
                  if (out.description) set('description', String(out.description));
                  if (out.target_value != null) set('target_value', out.target_value);
                  if (out.unit) set('unit_label', String(out.unit));
                  if (out.period_end) set('period_end', String(out.period_end));
                }}
              />
            </div>
            <Field label="Why it matters"><Textarea rows={2} value={d.description} onChange={onText(set, 'description')} /></Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Type"><Select value={d.type} onValueChange={(v) => set('type', v)} options={GOAL_TYPES.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
              <Field label="Status"><Select value={d.status} onValueChange={(v) => set('status', v)} options={GOAL_STATUS.map((s) => ({ value: s, label: humanize(s) }))} /></Field>

              <Field label="What it measures" className="col-span-2" hint="Choose a metric to have Vantage track it from your work, or keep it by hand when the number lives elsewhere.">
                <Select
                  value={d.metric_id || '__manual'}
                  onValueChange={(v) => {
                    const id = v === '__manual' ? null : v;
                    set('metric_id', id);
                    set('metric', 'manual');
                    if (id?.startsWith('quantity:') && !d.unit_label) set('unit_label', id.slice('quantity:'.length));
                  }}
                  options={[{ value: '__manual', label: 'A number I keep by hand' }, ...metricOptions]}
                />
              </Field>

              {d.metric_id && (
                <>
                  <Field label="Which way is better"><Select value={d.direction} onValueChange={(v) => set('direction', v)} options={DIRECTION_OPTIONS} /></Field>
                  <Field label="How to combine"><Select value={d.aggregation} onValueChange={(v) => set('aggregation', v)} options={AGGREGATION_OPTIONS} /></Field>
                  <Field label="Measure the work of" className="col-span-2">
                    <Select
                      value={d.measure_scope} onValueChange={(v) => set('measure_scope', v)}
                      options={[{ value: 'subject', label: 'The person this goal is for' }, { value: 'unit', label: 'The whole unit' }]}
                    />
                  </Field>
                  <Field label="Only count category" className="col-span-2">
                    <Select value={d.category || '__any'} onValueChange={(v) => set('category', v === '__any' ? null : v)} options={[{ value: '__any', label: 'Any category' }, ...categoryNames(cfg).map((c) => ({ value: c, label: c }))]} />
                  </Field>
                </>
              )}

              {d.direction !== 'completion' && (
                <>
                  <Field label="Starts from" hint="Where things stand today. Zero for a fresh count."><NumberInput value={d.baseline_value} onChange={onText(set, 'baseline_value')} /></Field>
                  <Field label="Target" required error={errors.target_value}><NumberInput value={d.target_value} onChange={onText(set, 'target_value')} placeholder="100" /></Field>
                </>
              )}

              {!d.metric_id && <Field label="Current" error={errors.current_value}><NumberInput value={d.current_value} onChange={onText(set, 'current_value')} /></Field>}
              <Field label="Unit label" className={d.metric_id ? 'col-span-2' : ''}><Input value={d.unit_label} onChange={onText(set, 'unit_label')} placeholder="ULOs" list="goal-units" /></Field>
              <datalist id="goal-units">{cfg.unit_suggestions.map((u) => <option key={u} value={u} />)}</datalist>

              <Field label="Starts"><Input type="date" value={d.period_start} onChange={onText(set, 'period_start')} /></Field>
              <Field label="Ends"><Input type="date" value={d.period_end} onChange={onText(set, 'period_end')} /></Field>
            </div>

            <VisibilityPicker permission={PERMISSIONS.CREATE_SHARED_GOALS} value={d.visibility} unitId={d.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); }} />
            {canAssign && d.visibility === 'unit' && (
              <Field label="Assign to" hint="members of the shared unit" error={errors.assignee_id}>
                <Select value={d.assignee_id || '__me'} onValueChange={(v) => set('assignee_id', v === '__me' ? null : v)}
                  options={[{ value: '__me', label: 'Myself' }, ...roster.filter((r) => r.id !== me && r.memberships.some((m: any) => m.unit_id === d.unit_id)).map((r) => ({ value: r.id, label: `${r.rank_abbr || ''} ${r.last_name}, ${r.first_name}`.trim() }))]} />
              </Field>
            )}
            <AssignmentNote to={newAssignee(d)} value={d.assignment_note} error={errors.assignment_note} onChange={(v) => set('assignment_note', v)} />
            {identity?.instance.aiEnabled && <p className="flex items-center gap-1.5 text-2xs text-ink-3"><Sparkles className="h-3 w-3" />Check an AI suggestion’s number and date before you use it.</p>}
          </>
        )}
      />

      {counted && <WhatCounted goal={counted} onClose={() => setCounted(null)} />}

      <ConfirmDialog
        open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title="Delete this goal?" body="You can undo right after. It is removed for good after 30 days."
        onConfirm={async () => { const id = confirm.id; try { await remove.mutateAsync(id); toast.success('Goal deleted.', { label: 'Undo', onClick: () => restore.mutateAsync(id).then(() => toast.success('Goal restored.')).catch((e) => toast.error(api.errorText(e))) }); } catch (e) { toast.error(api.errorText(e)); } }}
      />
    </div>
  );
}

/**
 * The note a new assignment carries (ADR-0031), kept on the goal where its assignee reads it; the notice they get names
 * the goal, never the note. The server takes one only with an assignment to someone else, so it is offered only then,
 * and let go of when the form stops assigning it (back to Myself, or made private).
 */
function AssignmentNote({ to, value, error, onChange }: { to: string | null; value: string | undefined; error?: string; onChange: (v: string | undefined) => void }) {
  const uid = useId();
  const orphaned = !to && value !== undefined;
  useEffect(() => { if (orphaned) onChange(undefined); }, [orphaned, onChange]);
  if (!to) return null;
  const text = value ?? '';
  return (
    <div>
      <Field label={`Note for ${to}`} hint={`optional · ${text.length} of ${ASSIGNMENT_NOTE_MAX}`} error={error}>
        <Textarea rows={2} value={text} maxLength={ASSIGNMENT_NOTE_MAX} aria-describedby={`${uid}-kept`} placeholder="What they should know about it" onChange={(e) => onChange(e.target.value)} />
      </Field>
      <p id={`${uid}-kept`} className="mt-1 text-xs text-ink-3">It stays on the goal, where they read it. The notice they get does not quote it.</p>
    </div>
  );
}


function WhatCounted({ goal, onClose }: { goal: any; onClose: () => void }) {
  const query = useGoalContributors(goal.id);
  useEffect(() => { if (query.data) track('goal.inspected', { contributors: query.data.length }); }, [query.data]);
  const rows = query.data || [];
  const money = String(goal.metric_id || '').startsWith('money:');
  const sum = rows.reduce((n, r) => n + r.value, 0);
  return (
    <Dialog
      open onOpenChange={(o) => { if (!o) onClose(); }}
      title={`What counted toward "${goal.title}"`}
      description={goal.progress?.basis}
      size="lg"
      footer={<Button variant="ghost" onClick={onClose}>Close</Button>}
    >
      {query.isPending ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-11" />)}</div>
      ) : readFailed(query) ? (
        <QueryFailure error={query.error} onRetry={() => query.refetch()} what="What counted" className="py-2" />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing has counted yet" description="No outcome in this goal's period matches what it measures." />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              // An activity opens at its record and a course of one's own as that course. Another Marine's course has no page here.
              const to = r.table === 'activities' ? `/records/${r.id}` : r.own ? `/career/training?open=${encodeURIComponent(r.id)}` : null;
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{r.title}</span>
                    <span className="block text-xs text-ink-3"><DateText value={r.date} /></span>
                  </span>
                  <span className="fig shrink-0 text-sm font-medium text-ink">{money ? formatDollars(r.value) : `${formatNumber(r.value)} ${r.unit}`}</span>
                  {to && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />}
                </>
              );
              return (
                <li key={`${r.table}-${r.id}`}>
                  {to ? <Link to={to} onClick={onClose} className="flex items-center gap-3 px-1 py-2.5 transition-colors hover:bg-surface-2">{body}</Link>
                    : <div className="flex items-center gap-3 px-1 py-2.5">{body}</div>}
                </li>
              );
            })}
          </ul>
          <p className="fig mt-3 text-right text-sm text-ink-2">
            {rows.length} {rows.length === 1 ? 'outcome' : 'outcomes'}, {money ? formatDollars(sum) : formatNumber(sum)} in total
          </p>
        </>
      )}
    </Dialog>
  );
}
