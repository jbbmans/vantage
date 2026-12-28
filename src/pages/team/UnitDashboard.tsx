import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, Sparkles } from 'lucide-react';
import { Button, Select, EmptyState, Badge, Panel, Stat, Skeleton, Segmented } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { AiAction, AiResult } from '@/components/AiPanel';
import { clientVisual, DrillDialog, VisualView, type DrillTarget, type OnDrill } from '@/components/analytics';
import { QueryFailure } from '@/components/QueryFailure';
import { DateText, Table, useParam } from '@/components/common';
import { keys, useMetrics, useMetricsReport } from '@/lib/queries';
import { ContributorsDialog, MetricTotalsGrid } from '@/components/MetricTotals';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatDollars, NO_VALUE } from '../../../shared/metrics';
import { cn, formatRange, todayIso } from '@/lib/utils';
import DateRangePicker from '@/components/DateRangePicker';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/Menu';
import { windowDays } from '@/lib/periodParams';
import { useWindowParam } from '@/lib/usePeriodParam';
import { DASHBOARD_WINDOW, windowSeed } from '@/lib/windows';
import type { ReportType } from '../../../shared/reportCatalog';
import type { AnalyticsSection, FigureFormat } from '../../../shared/unitAnalytics';

/** What the unit dashboard shows: what the unit produced (shared outcomes), or one area of its analytics. */
type DashboardShow = 'output' | AnalyticsSection;
const DASHBOARD_SHOWS: Array<{ value: DashboardShow; label: string }> = [
  { value: 'output', label: 'Output' }, { value: 'work', label: 'Documents' }, { value: 'duty', label: 'Duty' }, { value: 'training', label: 'Training' }, { value: 'personnel', label: 'Personnel' },
];
export const isDashboardShow = (v: string): v is DashboardShow => DASHBOARD_SHOWS.some((s) => s.value === v);
// The dashboard's window is kept in the address (?days=, or custom dates) so "Print or file" and a shared link carry it.
const dashboardSeed = windowSeed(DASHBOARD_WINDOW);
// The report each part of the dashboard prints as, so "Print or file" carries what is on screen.
export const DASHBOARD_REPORTS: Record<DashboardShow, ReportType> = { output: 'unit', work: 'financial', duty: 'duty', training: 'training', personnel: 'personnel' };
const SHOW_LEDES: Record<AnalyticsSection, string> = {
  work: 'Documents this unit and the units beneath it hold: what is open, how old, what came in and what was resolved.',
  duty: 'Duty recorded in the window: who stood how much, of what kind, and what still waits for approval.',
  training: 'Shared training in the window, and where each Marine stands on what the command requires.',
  personnel: 'Who is on the roster today, by grade, team and MOS, and where a supervisor, billet or end date needs a look.',
};

export function UnitDashboard({ unitId, unitLabel, canExport, canDetail }: { unitId: string; unitLabel: string; canExport: boolean; canDetail: boolean }) {
  const toast = useToast();
  const [show, setShow] = useParam('show', 'output');
  const shown: DashboardShow = isDashboardShow(show) ? show : 'output';
  const range = useWindowParam(DASHBOARD_WINDOW);
  const { period, custom } = range;
  const { from, to } = useMemo(() => windowDays({ period, from: range.from, to: range.to, custom }), [period, range.from, range.to, custom]);
  // The export holds the dates on screen, or every date: what it held before dates could be chosen (ADR-0039).
  const exportJson = async (days: { from: string; to: string } | null) => {
    try {
      await api.downloadFile(api.unitExportUrl(unitId, days ?? undefined), days ? `vantage-${unitId}-${days.from}-to-${days.to}.json` : `vantage-${unitId}-${todayIso()}.json`);
      toast.success(days ? `Unit export for ${formatRange(days.from, days.to)} downloaded.` : 'Unit export of every date downloaded.');
    } catch (e) { toast.error(api.errorText(e)); }
  };
  const exportLabel = <><Download className="h-4 w-4" />Export unit data</>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" data-tutorial="dashboard-show">
        <Segmented label="Show" value={shown} onChange={setShow} options={DASHBOARD_SHOWS.map((s) => ({ ...s, id: `dashboard-tab-${s.value}`, controls: 'dashboard-panel' }))} />
        {shown !== 'personnel' && <DateRangePicker label="Window" presets={DASHBOARD_WINDOW.options} seed={dashboardSeed} value={range} ignored={range.ignored} onChange={range.set} className="w-40" />}
        <span className="text-xs text-ink-3">{shown === 'output' ? `Shared entries only · ${formatRange(from, to)}` : shown === 'personnel' ? 'As of today' : formatRange(from, to)}</span>
        {canExport && (shown === 'personnel'
          // The roster stands on today, so there are no dates on screen to export by.
          ? <Button className="ml-auto" onClick={() => exportJson(null)}>{exportLabel}</Button>
          : (
            <Menu>
              <MenuTrigger asChild><Button className="ml-auto">{exportLabel}</Button></MenuTrigger>
              <MenuContent align="end">
                <MenuItem onSelect={() => exportJson({ from, to })}><span className="flex flex-col"><span>These dates</span><span className="text-2xs text-ink-3">{formatRange(from, to)}</span></span></MenuItem>
                <MenuItem onSelect={() => exportJson(null)}><span className="flex flex-col"><span>Every date</span><span className="text-2xs text-ink-3">All of the unit’s shared work</span></span></MenuItem>
              </MenuContent>
            </Menu>
          ))}
      </div>
      {/* The tabs change the address, so one panel holds whichever is chosen, named by its tab. */}
      <div id="dashboard-panel" role="tabpanel" aria-labelledby={`dashboard-tab-${shown}`}>
        {shown === 'output'
          ? <UnitOutput unitId={unitId} unitLabel={unitLabel} from={from} to={to} canExport={canExport} canDetail={canDetail} />
          : <UnitAnalyticsPanel key={`${unitId}:${shown}`} unitId={unitId} section={shown} from={from} to={to} />}
      </div>
    </div>
  );
}

/**
 * Reading a unit's figures is audited, so a read is not repeated on focus or failure, and a minute-old answer is used
 * as it is; a change to the records refreshes it.
 */
const AUDITED_READ = { staleTime: 60_000, refetchOnWindowFocus: false, retry: false } as const;

function UnitAnalyticsPanel({ unitId, section, from, to }: { unitId: string; section: AnalyticsSection; from: string; to: string }) {
  const q = useQuery({ queryKey: keys.unitAnalytics(unitId, section, from, to), queryFn: () => api.unitAnalytics(unitId, section, from, to), ...AUDITED_READ });
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  if (q.isPending) return <Skeleton className="h-64" />;
  if (readFailed(q) || !q.data) return <div className="card"><QueryFailure error={q.error} onRetry={() => q.refetch()} what="These figures" /></div>;
  const d = q.data;
  const ask = drill ? { from: d.from, to: d.to, visual: drill.visual.id, key: drill.bucket.key, series: drill.series?.key ?? null } : null;
  const at = drill?.series ? drill.visual.series.findIndex((x) => x.key === drill.series!.key) : -1;
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-2">{SHOW_LEDES[section]}</p>
      {d.visuals.filter((v) => v.kind === 'kpis').map((v) => <VisualView key={v.id} visual={v} onDrill={setDrill} />)}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {d.visuals.filter((v) => v.kind !== 'kpis').map((v) => <VisualView key={v.id} visual={v} onDrill={setDrill} className={v.kind === 'columns' ? 'lg:col-span-2' : undefined} />)}
      </div>
      {d.notes.length > 0 && <ul className="space-y-1 text-xs leading-relaxed text-ink-3">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {drill && ask && (
        <DrillDialog
          title={`${drill.bucket.label}${drill.series ? ` · ${drill.series.label}` : ''}`}
          description={drill.visual.question}
          queryKey={keys.unitAnalyticsDrill({ unitId, section, ...ask })}
          load={() => api.unitAnalyticsDrill(unitId, section, ask)}
          expected={at >= 0 ? drill.bucket.values[at] : drill.bucket.value}
          onClose={() => setDrill(null)}
        />
      )}
    </div>
  );
}

/** The Marines the Output tab lists before "Show all": enough to read, few enough that the page below stays a few Tab stops away. */
const MEMBERS_SHOWN = 25;

/**
 * What the unit produced in the window, from shared outcomes: the figures, one metric month by month and by category,
 * readiness, and the members behind it. Each month and category opens the outcomes it adds up.
 */
function UnitOutput({ unitId, unitLabel, from, to, canExport, canDetail }: { unitId: string; unitLabel: string; from: string; to: string; canExport: boolean; canDetail: boolean }) {
  const cfg = useMetrics();
  const dashboard = useQuery({ queryKey: keys.dashboard(unitId, from, to), queryFn: () => api.unitDashboard(unitId, from, to), ...AUDITED_READ });
  const { data } = dashboard;
  const unitMetricParams = useMemo(() => ({ from, to, unit_id: unitId }), [from, to, unitId]);
  const unitMetrics = useMetricsReport(unitMetricParams, true, AUDITED_READ);
  // A brief is of the window it was drafted for; another window on screen puts it away rather than show it under the wrong dates.
  const [drafted, setBrief] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number }; from: string; to: string } | null>(null);
  const brief = drafted && drafted.from === from && drafted.to === to ? drafted : null;
  const series = unitMetrics.data?.monthly || [];
  const [picked, setPicked] = useState('');
  const top = series.find((m) => m.metricId === picked) || series[0];
  const total = top ? [...(unitMetrics.data?.headline || []), ...(unitMetrics.data?.tracked || [])].find((t) => t.metricId === top.metricId) : undefined;
  const [opened, setOpened] = useState<{ month?: string; category?: string; value: number; outcomes: number; label: string } | null>(null);
  const [allMembers, setAllMembers] = useState(false);
  const membersId = useId();
  if (readFailed(dashboard)) return <QueryFailure error={dashboard.error} onRetry={() => dashboard.refetch()} what="The unit’s output" />;
  if (dashboard.isPending || !data) return <Skeleton className="h-64" />;
  const t = data.totals;
  // The server lists only the Marines the reader may see by Marine; the page shows the first of them, and says so.
  const members = data.members;
  const listed = allMembers ? members : members.slice(0, MEMBERS_SHOWN);
  const format: FigureFormat = total?.kind === 'money' ? 'money' : total?.kind === 'duration' ? 'hours' : 'number';
  const noun = 'outcome';
  const months = top ? clientVisual({
    id: 'output_months', question: `How much ${top.metricLabel.toLowerCase()} did the unit record each month?`, kind: 'columns', format, noun,
    buckets: top.points.map((p) => ({ key: p.key, label: p.label, values: [p.value], counts: [p.outcomes] })),
  }) : null;
  const categories = top ? clientVisual({
    id: 'output_categories', question: `Where did the ${top.metricLabel.toLowerCase()} land?`, kind: 'bars', format, noun,
    note: 'By the category each outcome was recorded under.',
    buckets: (unitMetrics.data?.byCategory || []).map((c) => ({ c, m: c.totals.find((x) => x.metricId === top.metricId) }))
      .filter((x) => x.m && x.m.outcomes)
      .map(({ c, m }) => ({ key: c.value, label: c.value, values: [m!.value], counts: [m!.outcomes] }))
      .sort((a, b) => b.values[0] - a.values[0]),
  }) : null;
  const picker = series.length > 1 ? <Select aria-label="Figure" className="w-48" value={top?.metricId || ''} onValueChange={setPicked} options={series.map((m) => ({ value: m.metricId, label: m.metricLabel }))} /> : null;
  const onMonth: OnDrill = ({ bucket }) => {
    const point = top?.points.find((p) => p.key === bucket.key);
    if (point) setOpened({ month: point.key, value: point.value, outcomes: point.outcomes, label: `in ${point.label}` });
  };
  const onCategory: OnDrill = ({ bucket }) => setOpened({ category: bucket.key, value: bucket.value, outcomes: bucket.count, label: `under ${bucket.label}, ${formatRange(from, to)}` });
  return (
    <div className="space-y-4">
      <div>
        <h3 className="eyebrow mb-2">What the unit produced in this window</h3>
        {unitMetrics.isPending ? <Skeleton className="h-28" /> : readFailed(unitMetrics) ? <QueryFailure error={unitMetrics.error} onRetry={() => unitMetrics.refetch()} what="These figures" /> : <MetricTotalsGrid
          headline={unitMetrics.data?.headline || []}
          tracked={unitMetrics.data?.tracked || []}
          prior={unitMetrics.data?.priorHeadline || []}
          params={unitMetricParams}
          emptyTitle="Nothing measurable shared in this window"
          emptyDescription="Members have shared no entry carrying a quantity, a value, or logged hours."
        />}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Members" value={t.members} hint={`${t.contributors} shared something`} />
        <Stat label="Outcomes with a result" value={`${t.completeness}%`} hint={t.completeness >= 100 ? 'every one says what came of it' : 'the rest need a result written'} tone={t.completeness < 60 ? 'warn' : undefined} />
        <Stat label="Needs attention" value={t.overdue_tasks + t.counseling_due} hint={`${t.overdue_tasks} overdue tasks, ${t.counseling_due} counselings due`} tone={t.overdue_tasks + t.counseling_due ? 'warn' : 'good'} />
      </div>
      {/* The charts are drawn from the same read as the figures above, which says when it is out or has failed. */}
      {unitMetrics.isPending || readFailed(unitMetrics) ? null : months && categories ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <VisualView className="lg:col-span-2" visual={months} onDrill={onMonth} first="Month" actions={picker} />
          <VisualView visual={categories} onDrill={onCategory} first="Category" />
        </div>
      ) : (
        <div className="card"><EmptyState title="Not enough shared outcomes for a chart yet" description="Shared outcomes that carry a quantity, a value or hours will show month by month here." /></div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="Readiness and pipeline" subtitle={t.readiness_members < t.members ? 'readiness counts only Marines whose records you may open' : undefined}><dl className="grid grid-cols-2 gap-2 text-sm">{[...(t.readiness_reported == null ? [] : [['Avg PFT', t.avg_pft ?? NO_VALUE], ['Avg CFT', t.avg_cft ?? NO_VALUE], ['Readiness reported', `${t.readiness_reported}/${t.readiness_members}`]]), ['Active goals', t.active_goals], ['Goals achieved', t.goals_achieved], ['Awards in progress', t.awards_in_progress]].map(([k, v]) => <div key={String(k)} className="rounded-md border border-line px-3 py-2"><dt className="eyebrow">{k}</dt><dd className="fig mt-0.5 font-semibold text-ink">{String(v)}</dd></div>)}</dl></Panel>
        <Panel className="lg:col-span-2" title="Members" subtitle={canDetail ? 'open a Marine to see their shared record' : 'member detail requires the Open member records permission'} padded={false}>
          {!members.length ? <EmptyState title={canDetail ? 'No members' : 'Member breakdown hidden'} /> : (
            <>
            <div id={membersId}>
            <Table label="Members" head={<><th>Marine</th><th className="w-28 text-right">{cfg.currency_label}</th><th className="w-24 text-right">With a result</th><th className="w-24 text-right" title="How many outcomes they shared. Provenance for the figures, not a score.">Shared</th><th className="w-24">Last shared</th><th className="w-28">Counseling</th></>}>
              {listed.map((m) => <tr key={m.id}><td><Link to={`/team/${m.id}`} className="font-medium text-ink hover:underline">{m.rank_abbr || ''} {m.name}</Link>{(m.team || m.billet) && <span className="block text-xs text-ink-3">{[m.team, m.billet].filter(Boolean).join(' · ')}</span>}</td><td className="fig text-right text-xs">{m.dollars ? formatDollars(m.dollars) : ''}</td><td className={cn('fig text-right text-xs', m.completeness != null && m.completeness < 60 && 'text-warn')}>{m.completeness == null ? NO_VALUE : `${m.completeness}%`}</td><td className="fig text-right text-xs text-ink-3">{m.entries}</td><td className="text-xs"><DateText value={m.last_entry} fallback="none" /></td><td>{m.counseling_due ? <Badge tone="warn">Due</Badge> : <span className="text-xs text-ink-3"><DateText value={m.last_counseling} fallback="" /></span>}</td></tr>)}
            </Table>
            </div>
            {members.length > MEMBERS_SHOWN && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2 text-xs text-ink-3">
                {allMembers ? null : <span>Showing the first {MEMBERS_SHOWN} of {members.length}.</span>}
                <button type="button" className="link no-print" aria-expanded={allMembers} aria-controls={membersId} onClick={() => setAllMembers(!allMembers)}>{allMembers ? 'Show fewer' : `Show all ${members.length}`}</button>
              </p>
            )}
            </>
          )}
        </Panel>
      </div>
      {canExport && <Panel title="Command brief" subtitle="AI summarizes aggregate totals only; no names leave the server" action={<AiAction workflow="command_brief" input={{ unit_id: unitId, from, to }} label="Draft brief" onResult={(output, meta) => setBrief({ output, meta, from, to })} />}>{brief ? <AiResult output={brief.output} meta={brief.meta} primaryKey="executive_summary" /> : <p className="flex items-center gap-2 text-sm text-ink-3"><Sparkles className="h-4 w-4" />A one-paragraph read of {unitLabel} for the window above.</p>}</Panel>}
      {opened && total && (
        <ContributorsDialog
          total={total}
          params={{ ...unitMetricParams, category: opened.category, month: opened.month }}
          figure={{ value: opened.value, outcomes: opened.outcomes, label: opened.label }}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}
