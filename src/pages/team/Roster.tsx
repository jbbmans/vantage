import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Users, UserPlus, UserMinus, Search, ArrowRightLeft, PenLine, ListChecks, X } from 'lucide-react';
import { Button, Input, EmptyState, Badge, RoleBadge, Skeleton, Segmented } from '@/components/ui/primitives';
import { AssignmentDialog, ACCOUNT_STATUS, type AssignmentTarget } from '@/components/PersonnelRecord';
import PersonnelBulkDialog from '@/components/PersonnelBulk';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import { Table } from '@/components/common';
import { invalidateRoster, keys } from '@/lib/queries';
import * as api from '@/lib/api';
import { BULK_PERSONNEL_LIMIT } from '../../../shared/bulkWork';
import { formatDate } from '../../../shared/metrics';
import { holdsWords, searchWords } from '../../../shared/nameSearch';
import { cn, isoDay, shortName, useMediaQuery } from '@/lib/utils';
import { calendarNow } from '@/lib/calendar';
import type { PersonnelRosterRow } from '../../../shared/types';
import { MoveDialog, type MovePerson } from './MoveDialog';
import { EnrollDialog } from './EnrollDialog';

type RosterFilter = 'all' | 'no_supervisor' | 'no_billet' | 'ending';
/** How many Marines the roster puts on the page at a time; "Show more" adds as many again. */
const ROSTER_PAGE = 100;
const ROSTER_FILTERS: Array<{ value: RosterFilter; label: string; test: (r: PersonnelRosterRow, today: string, soon: string) => boolean }> = [
  { value: 'all', label: 'Everyone', test: () => true },
  { value: 'no_supervisor', label: 'No supervisor', test: (r) => !r.supervisor },
  { value: 'no_billet', label: 'No billet', test: (r) => !r.assignment.billet },
  { value: 'ending', label: 'Ending in 90 days', test: ({ assignment: { assignment_end: end } }, today, soon) => Boolean(end && end >= today && end <= soon) },
];

/**
 * What can be done with the ticked Marines. The roster is as long as its page at every width, so the bar is one row that
 * stays under the page's header, as the queue's is beside its cards (src/styles/index.css). That more are ticked than
 * one change takes is said under it.
 */
function Selection({ chosen, onChange, setSelected }: { chosen: PersonnelRosterRow[]; onChange: () => void; setSelected: (ids: Set<string>) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const [over, why] = [chosen.length > BULK_PERSONNEL_LIMIT, useId()];
  return (<>
    <div ref={bar} tabIndex={-1} role="region" aria-label="Selected Marines" data-always="" className="selection-bar mb-3 flex flex-wrap items-center gap-2 rounded-md border border-accent/30 bg-accent-soft px-3 py-2 text-sm">
      <span className="shrink-0 font-medium text-ink">{chosen.length} selected</span>
      {/* Its padding is the room a focus ring takes, which a box that scrolls cuts off. */}
      <span className="scroll-x-quiet flex min-w-0 flex-1 items-center overflow-x-auto p-1 lg:contents">
        <Button size="sm" variant="primary" onClick={onChange} disabled={over} aria-describedby={over ? why : undefined}><ListChecks className="h-4 w-4" />Change {chosen.length === 1 ? 'one' : `all ${chosen.length}`}</Button>
      </span>
      <Button size="sm" variant="ghost" aria-label="Clear selection" onClick={() => setSelected(new Set())}><X className="h-4 w-4 lg:hidden" aria-hidden /><span className="hidden lg:inline">Clear selection</span></Button>
    </div>
    {over && (
      <div className="mb-3 flex flex-wrap items-center gap-2 px-1">
        <p id={why} className="text-xs text-ink-2">Select up to {BULK_PERSONNEL_LIMIT} Marines to change together.</p>
        {/* It goes away once it has done its work, so focus moves to the bar rather than falling to the page. */}
        <Button size="sm" onClick={() => { setSelected(new Set(chosen.slice(0, BULK_PERSONNEL_LIMIT).map((r) => r.id))); bar.current?.focus(); }}>Keep the first {BULK_PERSONNEL_LIMIT}</Button>
      </div>
    )}
  </>);
}

/**
 * Personnel → Roster (ADR-0017): each Marine in the unit and the teams beneath it once, on their own team, with billet,
 * supervisor, dates, responsibilities and roles; account status for those the reader manages. Those who manage members
 * change one Marine from the row, or several at once from a selection, previewed before it applies.
 */
export function Roster({ unit, unitLabel, canManage, subtree, moveTargets }: { unit: string; unitLabel: (id: string) => string; canManage: boolean; subtree: string[]; moveTargets: Array<{ id: string; depth: number; label: string }> }) {
  // Each read of the roster is logged, so it is not read again on returning to the window.
  const { data, isPending, error, refetch } = useQuery({ queryKey: keys.personnelRoster(unit), queryFn: () => api.personnelRoster(unit), enabled: Boolean(unit), staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<RosterFilter>('all');
  const [limit, setLimit] = useState(ROSTER_PAGE);
  // One layout at a time: a phone gets the list, anything wider the table, never both in the page.
  const wide = useMediaQuery('(min-width: 640px)');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  const [enroll, setEnroll] = useState(false);
  const [editing, setEditing] = useState<AssignmentTarget | null>(null);
  const [moving, setMoving] = useState<{ person: MovePerson; from: string } | null>(null);
  const [removing, setRemoving] = useState<{ person: PersonnelRosterRow; unit: string } | null>(null);
  const toast = useToast(); const qc = useQueryClient();
  const refresh = () => invalidateRoster(qc);
  const remove = async () => {
    if (!removing) return;
    try {
      const r = await api.removeMember(removing.unit, removing.person.id);
      const parts = [r.recordsFrozen && `${r.recordsFrozen} shared ${r.recordsFrozen === 1 ? 'record is' : 'records are'} now read-only`, r.claimsReleased && `${r.claimsReleased} held ${r.claimsReleased === 1 ? 'item is' : 'items are'} back in the queue`,
        r.responsibilitiesEnded && `${r.responsibilitiesEnded} ${r.responsibilitiesEnded === 1 ? 'responsibility' : 'responsibilities'} ended`, r.supervisionsEnded && `${r.supervisionsEnded} ${r.supervisionsEnded === 1 ? 'Marine needs' : 'Marines need'} a new supervisor`].filter(Boolean);
      toast.success(`${shortName(removing.person)} left ${unitLabel(removing.unit)}.${parts.length ? ` ${parts.join('; ')}.` : ''}`);
      setSelected((s) => { const n = new Set(s); n.delete(removing.person.id); return n; });
      refresh();
    } catch (e) { toast.error(api.errorText(e)); }
  };
  const manage = canManage && Boolean(data?.canManage);
  const rollup = Boolean(data?.rows.some((r) => r.assignment.unit_id !== unit));
  // An assignment that has ended is not ending: today and the 90th day, on the reader's calendar, as the unit dashboard counts.
  const [today, soon] = useMemo(() => { const d = calendarNow(); const from = isoDay(d); d.setDate(d.getDate() + 90); return [from, isoDay(d)]; }, []);
  const term = q.trim().toLowerCase();
  // A name is typed as people write one, last name first or with its rank: every word has to be there, in any order.
  const matching = useMemo(() => {
    const words = searchWords(term);
    return (data?.rows || []).filter((r) => !term || (words.length > 0 && holdsWords([r.first_name, r.last_name, r.rank_abbr, r.mos, r.assignment.billet, r.team_label, r.supervisor?.last_name, ...r.responsibilities].filter(Boolean).join(' '), words)));
  }, [data, term]);
  const shown = useMemo(() => matching.filter((r) => ROSTER_FILTERS.find((f) => f.value === filter)!.test(r, today, soon)), [matching, filter, today, soon]);
  // A new search or filter starts from the top of what it finds.
  useEffect(() => { setLimit(ROSTER_PAGE); }, [term, filter]);
  const visible = useMemo(() => shown.slice(0, limit), [shown, limit]);
  const selectable = (r: PersonnelRosterRow) => manage && r.canManage && !r.self;
  const chosen = useMemo(() => (data?.rows || []).filter((r) => selected.has(r.id) && selectable(r)), [data, selected]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Everyone shown" is everyone on screen: those past "Show more" are not chosen unseen.
  const shownSelectable = visible.filter(selectable);
  const allShown = shownSelectable.length > 0 && shownSelectable.every((r) => selected.has(r.id));
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleShown = () => setSelected((s) => { const n = new Set(s); for (const r of shownSelectable) { if (allShown) n.delete(r.id); else n.add(r.id); } return n; });
  const edit = (r: PersonnelRosterRow) => setEditing({ userId: r.id, name: shortName(r), assignment: r.assignment, unitLabel: unitLabel(r.assignment.unit_id), supervisor: r.supervisor, checked_in_on: r.checked_in_on, billets: data?.billets || [] });
  const initialsOf = (p: PersonnelRosterRow) => (p.first_name[0] || '') + (p.last_name[0] || '');
  const roles = (p: PersonnelRosterRow) => p.roles.map((r) => <RoleBadge key={r.id} color={r.color}>{r.name}</RoleBadge>);
  const status = (p: PersonnelRosterRow) => (p.status && p.status !== 'active' ? <Badge tone={ACCOUNT_STATUS[p.status].tone}>{ACCOUNT_STATUS[p.status].label}</Badge> : null);
  const dates = (p: PersonnelRosterRow) => [p.checked_in_on && `In ${formatDate(p.checked_in_on)}`, p.assignment.assignment_end && `Ends ${formatDate(p.assignment.assignment_end)}`].filter(Boolean).join(' · ');
  // The box sits in a label a finger can hit (44 px), as the rest of the row's controls are.
  const checkbox = (p: PersonnelRosterRow, className: string) => (selectable(p) ? <label className={cn('inline-flex shrink-0 cursor-pointer items-center justify-center', className)}><input type="checkbox" data-tutorial="roster-select" className="h-4 w-4 accent-accent" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${shortName(p)}`} /></label> : null);
  // The same controls in the table and in the phone list, so the two never offer different things.
  const actions = (p: PersonnelRosterRow) => {
    const m = p.assignment;
    const memberships = (p.unit_ids.length ? p.unit_ids : [m.unit_id]).map((unit_id) => ({ unit_id }));
    return (
      <span className="inline-flex items-center gap-1">{manage && p.canManage && !p.self && <>
        <Button size="xs" variant="ghost" onClick={() => edit(p)} aria-label={`Change ${p.last_name}’s billet`} title="Billet, dates, supervisor and check-in"><PenLine className="h-3.5 w-3.5" /></Button>
        {moveTargets.some((t) => t.id !== m.unit_id && !memberships.some((x) => x.unit_id === t.id)) && <Button size="xs" variant="ghost" onClick={() => setMoving({ person: { id: p.id, rank_abbr: p.rank_abbr, last_name: p.last_name, memberships }, from: m.unit_id })} aria-label={`Move ${p.last_name} to another team`}><ArrowRightLeft className="h-3.5 w-3.5" /></Button>}
        <Button size="xs" variant="ghost" onClick={() => setRemoving({ person: p, unit: m.unit_id })} aria-label={`Remove ${p.last_name} from ${unitLabel(m.unit_id)}`}><UserMinus className="h-3.5 w-3.5" /></Button>
      </>}<Button size="xs" asChild data-tutorial="roster-open"><Link to={`/team/${p.id}`} aria-label={`Open ${p.rank_abbr || ''} ${p.last_name}`.replace(/\s+/g, ' ')}>Open</Link></Button></span>
    );
  };
  const counts = (f: (typeof ROSTER_FILTERS)[number]) => matching.filter((r) => f.test(r, today, soon)).length;
  const total = data?.rows.length ?? 0;
  const left = shown.length - visible.length;
  // Showing more keeps the keyboard on the button; when the last of them appear and the button goes, it moves to the
  // first of those, so nobody is sent back to the top of the page.
  const showMore = () => {
    const next = shown[visible.length];
    setLimit((l) => l + ROSTER_PAGE);
    if (left <= ROSTER_PAGE && next) window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-person="${next.id}"] a`)?.focus());
  };
  const showing = !data ? '' : shown.length === total ? `Showing ${visible.length} of ${total} ${total === 1 ? 'Marine' : 'Marines'}.` : `Showing ${visible.length} of ${shown.length} matching, ${total} on the roster.`;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-3" /><Input aria-label="Search roster" data-tutorial="roster-search" className="pl-8" placeholder="Name, rank, MOS, billet, supervisor…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {canManage && <Button variant="primary" onClick={() => setEnroll(true)}><UserPlus className="h-4 w-4" />Enroll an existing account</Button>}
      </div>
      {data && data.rows.length > 0 && <Segmented className="mb-3" size="sm" label="Show" value={filter} onChange={setFilter} options={ROSTER_FILTERS.map((f) => ({ value: f.value, label: f.value === 'all' ? f.label : `${f.label} (${counts(f)})` }))} />}
      {manage && chosen.length > 0 && <Selection chosen={chosen} onChange={() => setBulk(true)} setSelected={setSelected} />}
      <p role="status" aria-live="polite" className={cn('mb-2 text-xs text-ink-3', !showing && 'sr-only')}>{showing}</p>
      {isPending ? <Skeleton className="h-64" /> : error && !data ? <QueryFailure error={error} onRetry={() => refetch()} what="The roster" />
        : !shown.length ? <div className="card"><EmptyState icon={Users} title={data?.rows.length ? 'Nobody matches' : 'No members here yet'} description={data?.rows.length ? 'Try another search or show everyone.' : canManage ? 'Invite Marines from the Invitations page, or enroll an account that already exists.' : 'Nobody has joined this unit yet.'} /></div> : (
        <>
        {/* A phone gets a list: the table's columns leave a name two words wide and the controls off the screen. */}
        {!wide ? <ul className="card divide-y divide-line overflow-hidden p-0" aria-label="Roster">
          {visible.map((p) => (
            <li key={p.id} data-person={p.id} className="flex items-start gap-3 px-4 py-3">
              {checkbox(p, '-m-1 h-11 w-11') ?? <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-xs font-bold text-ink" aria-hidden>{initialsOf(p)}</span>}
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink">{p.rank_abbr || ''} {p.last_name}, {p.first_name}</span>
                <span className="block text-xs text-ink-3">{[p.assignment.billet, p.mos, rollup ? p.team_label : p.assignment.is_primary ? null : 'secondary', p.supervisor && `under ${shortName(p.supervisor)}`, dates(p)].filter(Boolean).join(' · ')}</span>
                <span className="mt-1.5 flex flex-wrap gap-1">{status(p)}{roles(p)}</span>
              </span>
              <span className="shrink-0">{actions(p)}</span>
            </li>
          ))}
        </ul> : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <Table label="Roster" head={<>{manage && <th scope="col" className="w-8">{shownSelectable.length > 0 ? <label className="tap -m-1 inline-flex min-w-[2.75rem] cursor-pointer items-center justify-center p-1"><input type="checkbox" className="h-4 w-4 accent-accent" checked={allShown} onChange={toggleShown} aria-label="Select everyone shown" /></label> : <span className="sr-only">Select</span>}</th>}<th scope="col">Marine</th>{rollup && <th scope="col" className="w-40">Team</th>}<th scope="col">Billet</th><th scope="col" className="w-40">Supervisor</th><th scope="col" className="w-32">Dates</th><th scope="col">Roles</th><th scope="col" className="relative w-28"><span className="sr-only">Actions</span></th></>}>
            {visible.map((p) => (
              <tr key={p.id} data-person={p.id}>
                {manage && <td>{checkbox(p, 'tap -m-1 min-w-[2.75rem] p-1')}</td>}
                <td><span className="flex items-center gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-xs font-bold text-ink">{initialsOf(p)}</span><span className="min-w-0"><span className="block font-medium text-ink">{p.rank_abbr || ''} {p.last_name}, {p.first_name}</span><span className="block text-xs text-ink-3">{[p.mos, rollup ? null : `${p.team_label}${p.assignment.is_primary ? '' : ' (secondary)'}`].filter(Boolean).join(' · ')}</span></span></span></td>
                {rollup && <td className="text-xs text-ink-2">{p.team_label}{p.assignment.is_primary ? '' : ' (secondary)'}</td>}
                <td className="text-xs text-ink-2"><span className="block">{p.assignment.billet || ''}</span>{p.responsibilities.length > 0 && <span className="block text-2xs text-ink-3">{p.responsibilities.join(', ')}</span>}</td>
                <td className="text-xs text-ink-2">{p.supervisor ? shortName(p.supervisor) : ''}</td>
                <td className="text-xs text-ink-3">{dates(p)}</td>
                <td><span className="flex flex-wrap gap-1">{status(p)}{roles(p)}</span></td>
                <td className="text-right">{actions(p)}</td>
              </tr>
            ))}
          </Table>
        </div>
        )}
        {left > 0 && (
          <div className="mt-3 flex justify-center">
            <Button onClick={showMore}>Show {Math.min(left, ROSTER_PAGE)} more</Button>
          </div>
        )}
        </>
      )}
      <EnrollDialog open={enroll} onOpenChange={setEnroll} unitId={unit} unitLabel={unitLabel(unit)} />
      <MoveDialog move={moving} onClose={() => setMoving(null)} targets={moveTargets} unitLabel={unitLabel} />
      <AssignmentDialog target={editing} onClose={() => setEditing(null)} onSaved={refresh} />
      {/* One Marine moves to any team the leader manages; a bulk move stays inside this view, as the bulk route does. */}
      <PersonnelBulkDialog open={bulk} onOpenChange={setBulk} unitId={unit} unitLabel={unitLabel(unit)} rows={chosen} billets={data?.billets || []} moveTargets={moveTargets.filter((t) => subtree.includes(t.id))} onSaved={refresh} onDone={() => { setBulk(false); setSelected(new Set()); }} />
      <ConfirmDialog
        open={Boolean(removing)} onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title={removing ? `Remove ${shortName(removing.person)} from ${unitLabel(removing.unit)}?` : ''} confirmLabel="Remove"
        body="Their account, private entries and history stay with them. What they shared with this unit becomes read-only, work they were holding here goes back to the queue, their roles here end, and they are signed out everywhere. If it was their last unit in this command, their supervisor, check-in and responsibilities here end too. To keep them in the command, move them instead."
        onConfirm={remove}
      />
    </>
  );
}
