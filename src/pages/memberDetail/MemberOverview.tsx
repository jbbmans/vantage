// A Marine's overview tab: area balance, readiness, open work, and their JEPES estimate or fitness reports.
import { Sparkles } from 'lucide-react';
import { Panel, Skeleton } from '@/components/ui/primitives';
import { AiAction, AiResult } from '@/components/AiPanel';
import { DateText } from '@/components/common';
import * as api from '@/lib/api';
import { NO_VALUE } from '../../../shared/metrics';
import { trackMeta, mapAreaToTrack } from '../../../shared/evaluationTracks';
import { EstimateBreakdown, EstimateSources, EstimateTotal } from '@/components/JepesEstimate';
import { SharedFitnessReports } from '@/components/FitrepStanding';
import { humanize, cn } from '@/lib/utils';
import type { useMemberDetail } from './useMemberDetail';

type MemberPage = ReturnType<typeof useMemberDetail>;
type Props = Pick<MemberPage, 'track' | 'metrics' | 'readiness' | 'est' | 'isSelf' | 'fitrep' | 'canCounsel' | 'identity' | 'id' | 'unitId' | 'prep' | 'setPrep'>
  & { records: NonNullable<MemberPage['data']> };

export function MemberOverview({ records, track, metrics, readiness, est, isSelf, fitrep, canCounsel, identity, id, unitId, prep, setPrep }: Props) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Panel title={`${trackMeta(track).areaLabel} balance`} subtitle={records.counts.activities > records.activities.length ? `From the newest ${records.activities.length} of ${records.counts.activities} shared activities` : undefined} className="lg:col-span-1"><ul className="space-y-1.5">{Object.entries(metrics.byArea).map(([area, b]) => <li key={area} className="flex items-center justify-between text-sm"><span className="text-ink">{mapAreaToTrack(area, track)}</span><span className="fig text-xs text-ink-3">{b.count}</span></li>)}{!Object.keys(metrics.byArea).length && <li className="text-sm text-ink-3">No shared entries.</li>}</ul></Panel>
      <Panel title="Readiness" subtitle="As entered by the Marine">{!readiness || !Object.keys(readiness).length ? <p className="text-sm text-ink-3">Nothing entered.</p> : <dl className="grid grid-cols-2 gap-2 text-sm">{[['PFT', readiness.pft_score], ['CFT', readiness.cft_score], ['Rifle', readiness.rifle_qual], ['MCMAP', readiness.mcmap_belt], ['PME', readiness.pme_complete ? humanize(readiness.pme_complete) : null], ['CEUs', readiness.ceus]].map(([k, v]) => <div key={String(k)} className="rounded-md border border-line px-3 py-2"><dt className="eyebrow">{k}</dt><dd className={cn('fig mt-0.5 font-semibold', v == null || v === '' ? 'text-ink-3' : 'text-ink')}>{v == null || v === '' ? NO_VALUE : String(v)}</dd></div>)}</dl>}</Panel>
      <Panel title="Open work and goals">{records.tasks.length === 0 && records.goals.length === 0 ? <p className="text-sm text-ink-3">Nothing shared.</p> : <ul className="space-y-1.5 text-sm">{records.tasks.slice(0, 5).map((t) => <li key={t.id} className="flex justify-between gap-2"><span className="truncate text-ink">{t.title}</span><span className="text-xs text-ink-3"><DateText value={t.due_date} fallback="" /></span></li>)}{records.goals.filter((g) => g.status === 'active').slice(0, 4).map((g) => <li key={g.id} className="flex justify-between gap-2"><span className="truncate text-ink-2">Goal: {g.title}</span><span className="fig text-xs text-ink-3">{g.target_value ? `${Math.round((Number(g.current_value) / Number(g.target_value)) * 100)}%` : ''}</span></li>)}</ul>}</Panel>
      {est && track === 'jepes' && est.applies && <Panel title="JEPES estimate" subtitle="From the figures the Marine entered" className="lg:col-span-3"><EstimateTotal est={est} /><p className="mt-1 text-xs text-ink-2">The score of record is the one on MOL. This works the MCO 1616.1 worksheet on the Marine’s own figures, as they see it on Readiness.</p><div className="mt-3"><EstimateBreakdown est={est} /></div><div className="mt-3"><EstimateSources est={est} /></div></Panel>}
      {track === 'fitrep' && <Panel title={isSelf ? 'Your fitness reports' : 'Shared fitness reports'} subtitle={isSelf ? 'As you entered them on Readiness' : 'The reports the Marine chose to share'} className="lg:col-span-3">{fitrep.isPending ? <Skeleton className="h-16" /> : fitrep.isError ? <p role="alert" className="text-sm text-bad">{api.errorText(fitrep.error)}</p> : <SharedFitnessReports reports={fitrep.data?.reports ?? []} sharedOnly={fitrep.data?.shared_only ?? true} />}</Panel>}
      {canCounsel && identity?.instance.aiEnabled && <Panel className="lg:col-span-3" title="Counseling preparation" subtitle="AI drafts talking points from shared records; verify before the sit-down" action={<AiAction workflow="counseling_prep" input={{ user_id: id, unit_id: unitId, days: 90 }} label="Prepare" onResult={(output, meta) => setPrep({ output, meta })} />}>{prep ? <AiResult output={prep.output} meta={prep.meta} /> : <p className="flex items-center gap-2 text-sm text-ink-3"><Sparkles className="h-4 w-4" />Uses the last 90 days of shared entries, goals, and prior counselings.</p>}</Panel>}
    </div>
  );
}
