import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PenLine, Plus, UserRound, History, ListChecks } from 'lucide-react';
import { Button, Panel, EmptyState, Badge, RoleBadge, type Tone } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { DateText, DescriptionList } from '@/components/common';
import * as api from '@/lib/api';
import { DraftStrip, useResumeDraft } from '@/components/FormDrafts';
import { formatStamp, fullName, shortName } from '@/lib/utils';
import { formatDate } from '../../shared/metrics';
import type { FormDraft } from '../../shared/drafts';
import type { AccountStatus, MembershipPeriod, PersonnelAssignment, PersonnelEvent, PersonnelInstance, PersonnelPersonRef, PersonnelRecordResponse } from '../../shared/types';
import { AssignmentDialog } from './personnelRecord/AssignmentDialog';
import { ResponsibilityDialog } from './personnelRecord/ResponsibilityDialog';
import { RecordsPanel } from './personnelRecord/RecordsPanel';

export { savedSentence } from './personnelRecord/savedSentence';
export { SupervisorPicker } from './personnelRecord/SupervisorPicker';
export { AssignmentDialog, ResponsibilityDialog };

/** Plain words for why a membership period began or ended (server/services/membership.ts). */
const PERIOD_REASONS: Record<'start' | 'end', Record<string, string>> = {
  start: { enrolled: 'Added by a leader', invitation: 'Accepted an invitation', join_code: 'Joined with a code', roster: 'Seated from the personnel roster', roster_restored: 'Restored by the personnel roster', transfer: 'Moved in', account_import: 'Imported with accounts', unit_created: 'Founded the unit', leader_assigned: 'Named its leader', manager_assigned: 'Named Lead Unit Manager by Vantage', demo: 'Demo', billet_changed: 'Billet changed', primary_changed: 'Primary unit changed', recorded: 'Joined before history was kept' },
  end: { removed: 'Removed', removed_from_instance: 'Removed from the command', roster_separation: 'Separated on the personnel roster', transfer: 'Moved out', left: 'Left', billet_changed: 'Billet changed', primary_changed: 'Primary unit changed', superseded: 'Replaced' },
};
const periodReason = (reason: string | null, edge: 'start' | 'end') => (reason && PERIOD_REASONS[edge][reason]) || (edge === 'start' ? 'Joined' : 'Ended');

export const ACCOUNT_STATUS: Record<AccountStatus, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'good' },
  locked: { label: 'Locked', tone: 'warn' },
  never_signed_in: { label: 'Never signed in', tone: 'neutral' },
  must_change_password: { label: 'Must change password', tone: 'info' },
  deactivated: { label: 'Deactivated', tone: 'bad' },
};

const FIELD_LABELS: Record<string, string> = {
  rank: 'Rank', mos: 'MOS', eas: 'EAS', account: 'Account', supervisor: 'Supervisor', checked_in: 'Check-in', assignment_start: 'Assignment start', assignment_end: 'Assignment end',
};
const DATE_FIELDS = new Set(['eas', 'checked_in', 'assignment_start', 'assignment_end']);
const SOURCES: Record<string, string> = { self: 'by themselves', leader: 'by a leader', feed: 'from the personnel feed', support: 'by Vantage support', departure: 'on leaving the command' };

const unitName = (a: Pick<PersonnelAssignment, 'unit_short' | 'unit_name'>) => a.unit_short || a.unit_name;

function eventSentence(e: PersonnelEvent): string {
  const field = FIELD_LABELS[e.field] || e.field;
  const shown = (label: string | null) => (label == null ? null : DATE_FIELDS.has(e.field) ? formatDate(label) : label);
  const from = shown(e.from_label); const to = shown(e.to_label);
  if (e.field === 'account') return e.to_value === 'active' ? 'Account reactivated' : 'Account deactivated';
  if (to == null) return `${field} cleared${from ? ` (was ${from})` : ''}`;
  if (from == null) return `${field} set to ${to}`;
  return `${field} changed from ${from} to ${to}`;
}

/** Whose assignment, in which unit, and what it says now. */
export interface AssignmentTarget {
  userId: string;
  name: string;
  assignment: PersonnelAssignment;
  unitLabel: string;
  supervisor: PersonnelPersonRef | null;
  checked_in_on: string | null;
  billets: PersonnelInstance['billets'];
  /** The draft of a change to it this form opens from (ADR-0030). */
  saved?: FormDraft | null;
  /** After a draft of it is saved, sent or discarded. */
  onDraft?: () => void;
}

type HistoryItem = { at: string; key: string; period?: MembershipPeriod; event?: PersonnelEvent };

/**
 * The Personnel tab of a Marine's page (ADR-0017): where they serve, in what billet, under whom, since when and until
 * when, what they are responsible for, their roles and account, links to their records, and what changed. Each part
 * shows only what the server sent, which is what the reader may see.
 */
export function PersonnelPanel({ record, onTab, onChanged }: { record: PersonnelRecordResponse; onTab?: (tab: string) => void; onChanged: () => void }) {
  const toast = useToast();
  const { person } = record;
  const name = shortName(person);
  const [editing, setEditing] = useState<AssignmentTarget | null>(null);
  const [adding, setAdding] = useState<{ userId: string; name: string; unitId: string; unitLabel: string } | null>(null);
  const [ending, setEnding] = useState<{ id: string; title: string } | null>(null);
  const editTarget = (inst: PersonnelInstance, a: PersonnelAssignment): AssignmentTarget => ({ userId: person.id, name, assignment: a, unitLabel: unitName(a), supervisor: inst.supervisor, checked_in_on: inst.checked_in_on, billets: inst.billets });
  // A change to their assignment saved as a draft (ADR-0030) opens here from ?draft=, over the assignment as it is now.
  const resume = useResumeDraft('personnel_change', (d, done) => {
    for (const inst of record.instances) {
      const a = inst.assignments.find((x) => x.unit_id === d.unit_id && x.canManage);
      if (a) { setEditing({ ...editTarget(inst, a), saved: d, onDraft: done }); return; }
    }
    toast.info('You can no longer change that assignment. The draft is in Drafts, where you can read it and discard it.');
    done();
  }, { subjectId: person.id, quiet: true, enabled: !record.self });
  const end = async () => {
    if (!ending) return;
    try { await api.endResponsibility(ending.id); toast.success(`${ending.title} ended for ${name}.`); onChanged(); } catch (e) { toast.error(api.errorText(e)); }
  };
  const history = useMemo<HistoryItem[]>(() => {
    if (!record.history) return [];
    return [
      ...record.history.periods.map((p) => ({ at: p.started_at, key: `p${p.id}`, period: p })),
      ...record.history.events.map((e) => ({ at: e.at, key: `e${e.id}`, event: e })),
    ].sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  }, [record.history]);
  const sourced = new Set(record.sourced);
  const fromFeed = (field: string) => (sourced.has(field) ? <span className="ml-1 text-2xs text-ink-3">from the personnel feed</span> : null);
  const counts = record.records;
  const links: Array<[string, number, string, string?]> = counts ? [
    ['Training', counts.trainings, 'career'], ['Education', counts.education, 'career'], ['Awards', counts.awards, 'career'], ['Counseling', counts.counselings, 'counseling'],
    ['Duty', counts.duty, 'duty'], ['Activities', counts.activities, 'activities'], ['Goals', counts.goals, 'overview'], ['Open tasks', counts.tasks, 'overview'],
  ] : [];
  // A name opens that Marine's page for a reader who sees Marines on a roster; the Marine reading their own record
  // may not, so for them it is a name.
  const personLink = (p: PersonnelPersonRef) => (record.self ? <span>{fullName(p)}</span> : <Link to={`/team/${p.id}`} className="hover:underline">{fullName(p)}</Link>);
  const who = (e: PersonnelEvent) => (e.actor ? `by ${record.self && e.actor.id === person.id ? 'you' : fullName(e.actor)}` : e.source ? (record.self && e.source === 'self' ? 'by you' : SOURCES[e.source] || '') : '');
  const responsibilities = record.instances.flatMap((i) => i.responsibilities);
  const manageable = record.instances.flatMap((i) => i.assignments.filter((a) => a.canManage));
  const addIn = manageable.find((a) => a.is_primary) || manageable[0];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="min-w-0 space-y-4 lg:col-span-2">
        {!record.self && <DraftStrip kind="personnel_change" subjectId={person.id} onContinue={resume.open} className="card overflow-hidden border border-dashed border-line-strong p-0" />}
        {!record.instances.length && <div className="card"><EmptyState icon={UserRound} title="Not assigned to a unit" description={record.self ? 'Ask a leader for an invitation or a join code.' : 'They serve in no unit you can see.'} /></div>}
        {record.instances.map((inst) => (
          <Panel key={inst.org_id} title={record.instances.length > 1 ? `Assignment in ${inst.org_name}` : 'Assignment'} subtitle={inst.team ? `Their team: ${inst.team.label}` : undefined} padded={false}>
            <div className="p-4 pb-3">
              <DescriptionList items={[
                ['Supervisor', inst.supervisor ? personLink(inst.supervisor) : <span className="text-ink-3">None named</span>],
                ['Checked in', <DateText key="c" value={inst.checked_in_on} fallback="Not recorded" />],
                ...(inst.supervises.length ? [['Supervises', inst.supervises.map((p) => shortName(p)).join(', ')] as [string, React.ReactNode]] : []),
              ]} />
            </div>
            <ul aria-label="Assignments">
              {inst.assignments.map((a) => (
                <li key={a.unit_id} className="row flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block text-ink">{unitName(a)}{a.is_primary ? <Badge tone="accent" className="ml-2">Primary</Badge> : <Badge className="ml-2">Secondary</Badge>}</span>
                    <span className="block text-xs text-ink-3">{a.billet || 'No billet'}{a.billet && !a.billet_id ? ' (not on the billet list)' : ''} · {a.assignment_start || a.assignment_end ? `assigned ${a.assignment_start ? formatDate(a.assignment_start) : '?'} – ${a.assignment_end ? formatDate(a.assignment_end) : 'open'}` : `joined ${formatDate(a.joined_at)}`}</span>
                  </span>
                  {a.canManage && <Button size="xs" variant="ghost" onClick={() => setEditing(editTarget(inst, a))} data-tutorial="personnel-change" aria-label={`Change ${person.last_name}’s assignment in ${unitName(a)}`}><PenLine className="h-3.5 w-3.5" />Change</Button>}
                </li>
              ))}
            </ul>
          </Panel>
        ))}

        {record.instances.length > 0 && (
          <Panel title="Functional responsibilities" subtitle="Duties beside the billet; none of them grants access" padded={false}
            action={addIn ? <Button size="xs" onClick={() => setAdding({ userId: person.id, name, unitId: addIn.unit_id, unitLabel: unitName(addIn) })}><Plus className="h-3.5 w-3.5" />Add</Button> : undefined}>
            {!responsibilities.length ? <EmptyState icon={ListChecks} title="No responsibilities" className="py-6" /> : <ul>{responsibilities.map((r) => (
              <li key={r.id} className="row flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block text-ink">{r.title}{r.ended_at && <Badge className="ml-2">Ended</Badge>}</span>
                  <span className="block text-xs text-ink-3">{[r.unit_label, r.starts_on || r.ends_on ? `${r.starts_on ? formatDate(r.starts_on) : '?'} – ${r.ends_on ? formatDate(r.ends_on) : 'open'}` : null, r.ended_at ? `ended ${formatDate(r.ended_at)}${r.end_reason === 'left' ? ' on leaving the command' : ''}` : null, r.assigned_by ? `assigned by ${shortName(r.assigned_by)}` : null].filter(Boolean).join(' · ')}</span>
                </span>
                {r.canEnd && <Button size="xs" variant="ghost" onClick={() => setEnding({ id: r.id, title: r.title })} aria-label={`End ${r.title}`}>End</Button>}
              </li>
            ))}</ul>}
          </Panel>
        )}

        {record.history && (
          <Panel title="History" subtitle={record.self ? 'Every unit you have belonged to and every change to your personnel record' : 'Their units and changes in this command; the same account throughout'} padded={false}>
            {!history.length ? <EmptyState icon={History} title="No history yet" className="py-6" /> : <ol aria-label="History">{history.map((h) => h.period ? (
              <li key={h.key} className="row flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span className="min-w-0"><span className="block text-ink">{h.period.unit_short || h.period.unit_name}{h.period.billet ? ` · ${h.period.billet}` : ''}{h.period.is_primary ? <Badge tone="accent" className="ml-2">Primary</Badge> : null}</span><span className="block text-xs text-ink-3">{periodReason(h.period.start_reason, 'start')}{h.period.ended_at ? ` · ${periodReason(h.period.end_reason, 'end')}` : ''}</span></span>
                <span className="fig text-xs text-ink-3">{formatDate(h.period.started_at)} – {h.period.ended_at ? formatDate(h.period.ended_at) : 'present'}</span>
              </li>
            ) : h.event ? (
              <li key={h.key} className="row flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span className="min-w-0"><span className="block text-ink">{eventSentence(h.event)}</span><span className="block text-xs text-ink-3">{[who(h.event), h.event.unit_label, h.event.reason ? `“${h.event.reason}”` : null, h.event.batch_id ? 'part of a bulk change' : null].filter(Boolean).join(' · ')}</span></span>
                <span className="fig text-xs text-ink-3">{formatStamp(h.event.at)}</span>
              </li>
            ) : null)}</ol>}
          </Panel>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        <Panel title="Service">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-2"><dt className="text-ink-3">Rank</dt><dd className="text-right text-ink">{person.rank_name ? `${person.rank_name}${person.rank_grade ? ` (${person.rank_grade})` : ''}` : <span className="text-ink-3">None</span>}{fromFeed('rank_id')}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-ink-3">MOS</dt><dd className="fig text-right text-ink">{person.mos || <span className="text-ink-3">None</span>}{fromFeed('mos')}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-ink-3">EAS</dt><dd className="text-right text-ink"><DateText value={person.eas} fallback="None" />{fromFeed('eas')}</dd></div>
          </dl>
        </Panel>
        {record.account && (
          <Panel title="Account">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-ink-3">Status</dt><dd><Badge tone={ACCOUNT_STATUS[record.account.status].tone}>{ACCOUNT_STATUS[record.account.status].label}</Badge></dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">Last signed in</dt><dd className="text-right text-ink">{record.account.last_login_at ? formatStamp(record.account.last_login_at) : <span className="text-ink-3">Never</span>}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">Second factor</dt><dd className="text-ink">{record.account.mfa ? 'On' : 'Off'}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">CAC</dt><dd className="text-ink">{record.account.cac ? 'Proven' : 'Not proven'}</dd></div>
            </dl>
          </Panel>
        )}
        {record.instances.some((i) => i.chain.length) && (
          <Panel title="Leadership chain" subtitle="Their supervisors, then the leaders of their unit and those above it">
            {record.instances.map((inst) => inst.chain.length > 0 && (
              <ol key={inst.org_id} className="space-y-1.5 text-sm" aria-label={`Leadership chain in ${inst.org_name}`}>
                {inst.chain.map((p, i) => <li key={`${p.id}-${i}`} className="flex justify-between gap-2"><span className="truncate text-ink">{personLink(p)}</span><span className="shrink-0 text-xs text-ink-3">{p.relation === 'supervisor' ? (i === 0 ? 'Supervisor' : 'Their supervisor') : `Leads ${p.unit_label || 'a unit'}`}</span></li>)}
              </ol>
            ))}
          </Panel>
        )}
        <Panel title="Roles in Vantage">
          {!record.instances.some((i) => i.roles.length || i.orgRoles.length) ? <p className="text-sm text-ink-3">Only the default Marine role.</p> : (
            <ul className="space-y-1.5 text-sm">
              {record.instances.flatMap((i) => [
                ...i.orgRoles.map((r) => <li key={`${i.org_id}-${r}`} className="flex items-center justify-between gap-2"><Badge tone="info">{r}</Badge><span className="text-xs text-ink-3">{i.org_name}</span></li>),
                ...i.roles.map((r) => <li key={`${r.unit_id}-${r.name}`} className="flex items-center justify-between gap-2"><RoleBadge color={r.color}>{r.name}</RoleBadge><span className="text-xs text-ink-3">{r.unit_label}</span></li>),
              ])}
            </ul>
          )}
        </Panel>
        {counts && <RecordsPanel record={record} links={links} onTab={onTab} />}
      </div>

      <AssignmentDialog target={editing} onClose={() => { setEditing(null); resume.done(); }} onSaved={onChanged} />
      <ResponsibilityDialog target={adding} onClose={() => setAdding(null)} onSaved={onChanged} />
      <ConfirmDialog open={Boolean(ending)} onOpenChange={(o) => { if (!o) setEnding(null); }} title={ending ? `End ${ending.title} for ${name}?` : ''} confirmLabel="End it"
        body="It stays in their record as ended today, with your name." onConfirm={end} />
    </div>
  );
}
