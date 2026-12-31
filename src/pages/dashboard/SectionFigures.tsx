import { Link } from 'react-router-dom';
import { Building2, Users } from 'lucide-react';
import { Panel, Skeleton } from '@/components/ui/primitives';
import { BarChart, FigureFrame, FigureTable, clientVisual } from '@/components/analytics';
import { AttentionList } from '@/components/work';
import { readFailed } from '@/lib/loadState';
import { useWorkload } from '@/lib/queries';
import { useModulesOff } from '@/lib/useNav';
import { WAITING_LABEL, type WaitingCategory } from '../../../shared/caseModel';
import { formatDate } from '../../../shared/metrics';
import { cn } from '@/lib/utils';
import { TeamStrip, useUnitOverview } from '@/components/UnitOverview';
import { CountUp } from '@/components/ui/motion';

/** The figures a leader opens Today on: what their section holds, by state and by procedure, and its teams. */
export function SectionFigures({ unitId }: { unitId: string }) {
  const w = useWorkload(unitId);
  if (w.isPending) return <Skeleton className="mb-6 h-40" />;
  if (readFailed(w) || !w.data) return null;
  const s = w.data.section;
  const unitLabel: string = w.data.unit_name || 'Your section';
  const teams: number = w.data.rolls_up || 0;
  const waitingBits = Object.entries(s.by_waiting as Record<string, { count: number; oldest_hours: number }>);
  return (
    <section aria-labelledby="section-heading" className="mb-6">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="section-heading" className="flex items-center gap-2 text-md font-semibold text-ink">{teams ? <Building2 className="h-4 w-4 text-accent" aria-hidden /> : <Users className="h-4 w-4 text-accent" aria-hidden />}{unitLabel}{teams ? <span className="text-sm font-normal text-ink-3">· whole command, {teams} {teams === 1 ? 'team' : 'teams'}</span> : null}</h2>
        <Link to="/team/workload" className="text-xs text-accent hover:underline">Full workload</Link>
      </div>
      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Unassigned" value={s.unassigned} hint="open to claim or assign" to="/work?claimed=nobody" tone={s.unassigned ? 'accent' : undefined} />
        <Tile label="Overdue" value={s.overdue} hint="past due and still open" to="/team/workload" tone={s.overdue ? 'bad' : undefined} />
        <Tile label="Blocked" value={s.blocked} hint="something is in the way" to="/team/workload" tone={s.blocked ? 'warn' : undefined} />
        <Tile label="Waiting" value={s.waiting} hint={waitingBits.map(([k, v]) => `${v.count} ${WAITING_LABEL[k as WaitingCategory]?.toLowerCase() || k}`).join(', ') || 'on approvals or posting'} to="/team/workload" />
      </div>
      {Array.isArray(s.by_procedure) && s.by_procedure.some((p) => p.key !== 'none') && <ProcedureLedger rows={s.by_procedure} />}
      {teams > 0 && <CommandTeams unitId={unitId} />}
    </section>
  );
}

/** Below a leader's own list: the section's stuck work and who holds what. The same workload read as the figures. */
export function SectionDetail({ unitId }: { unitId: string }) {
  const w = useWorkload(unitId);
  if (w.isPending || readFailed(w) || !w.data) return null;
  // The same figure as a chart and as a table, so it can be read either way and prints with its numbers.
  const holders = clientVisual({
    id: 'holders', kind: 'bars', format: 'number', noun: 'document', question: 'Who holds what',
    buckets: (w.data.members_visible ? w.data.members : []).filter((m) => m.assigned || m.documents_researched).map((m) => ({
      key: m.id, label: `${m.rank_abbr ? `${m.rank_abbr} ` : ''}${m.name}`, values: [m.assigned], counts: [m.assigned],
      hint: `${m.assigned} held · ${m.documents_researched} documents researched${m.waiting ? `, ${m.waiting} waiting` : ''}${m.blocked ? `, ${m.blocked} blocked` : ''}`,
    })),
  });
  return (
    <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Needs a decision" subtitle="Blocked, overdue, or waiting on verification in your section" padded={false}>
        <AttentionList items={w.data.attention} total={w.data.attention_total} />
      </Panel>
      <FigureFrame
        question="Who holds what"
        summary={`Open work held now, with documents researched since ${formatDate(w.data.window.from)}`}
        note="Counts show what was recorded. They do not measure effort or quality, and zero recorded is not zero work."
        chart={<BarChart visual={holders} />}
        table={<FigureTable visual={holders} first="Marine" />}
        empty={!w.data.members_visible ? <p className="text-sm text-ink-3">Your role shows section totals only.</p>
          : !holders.buckets.length ? <p className="text-sm text-ink-3">Nobody holds open work, and nothing has been researched in this window.</p>
          : undefined}
      />
    </div>
  );
}

function CommandTeams({ unitId }: { unitId: string }) {
  const { data } = useUnitOverview(unitId);
  if (!data?.teams.length) return null;
  return <div className="mt-4"><TeamStrip data={data} /></div>;
}

function ProcedureLedger({ rows }: { rows: Array<{ key: string; short: string; title: string; open: number; unassigned: number; blocked: number; overdue: number }> }) {
  const referenceOn = !useModulesOff().has('reference');
  return (
    <div className="card mt-4 overflow-hidden p-0">
      <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h3 className="text-sm font-semibold text-ink">Open work by procedure</h3>
        {referenceOn && <Link to="/reference?tab=conditions" className="text-xs text-accent hover:underline">What each condition means</Link>}
      </div>
      <ul className="-mb-px -mr-px grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] [&>li]:border-b [&>li]:border-r [&>li]:border-line">
        {rows.map((r) => (
          <li key={r.key}>
            <Link to={`/work?procedure=${encodeURIComponent(r.key)}`} title={r.title} className="group block h-full px-4 py-3 transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2">
              <span className="block truncate text-xs font-semibold text-ink-3 group-hover:text-accent">{r.short}</span>
              <span className="stat-value mt-1 block text-[1.625rem]"><CountUp value={r.open} /></span>
              <span className="mt-0.5 block text-2xs leading-snug text-ink-3">
                {[r.unassigned && `${r.unassigned} unclaimed`, r.blocked && `${r.blocked} blocked`, r.overdue && `${r.overdue} overdue`].filter(Boolean).join(' · ') || 'all in hand'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tile({ label, value, hint, to, tone }: { label: string; value: number; hint: string; to: string; tone?: 'accent' | 'bad' | 'warn' }) {
  return (
    <Link to={to} className="card card-hover stat block p-4">
      <p className="stat-label">{label}</p>
      <p className={cn('stat-value mt-2', tone === 'accent' && 'text-accent', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}><CountUp value={value} /></p>
      <p className="mt-1 truncate text-xs text-ink-3">{hint}</p>
    </Link>
  );
}
