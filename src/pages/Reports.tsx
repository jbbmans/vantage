import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, FileDown, Download, Copy, Sparkles, Printer, ShieldCheck } from 'lucide-react';
import { Button, Select, Panel, Segmented, Skeleton, EmptyState, Stat } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { AiAction, AiResult, ModelPicker } from '@/components/AiPanel';
import { DateText, PageShell } from '@/components/common';
import DateRangePicker from '@/components/DateRangePicker';
import { keys, useIdentity, usePrefs, useSavePrefs, useTrack, useMetricsReport } from '@/lib/queries';
import { MetricTotalsGrid } from '@/components/MetricTotals';
import * as api from '@/lib/api';
import { packageToText } from '../../shared/bullets';
import { DEFAULT_PERIOD, formatNumber } from '../../shared/metrics';
import { CUSTOM_PERIOD } from '../../shared/dateRange';
import { usePeriodParam } from '@/lib/usePeriodParam';
import { metricsPeriod, periodQuery } from '@/lib/periodParams';
import { trackMeta, type Track } from '../../shared/evaluationTracks';
import { copyToClipboard } from '@/lib/utils';
import { readFailed } from '@/lib/loadState';
import ReportAnalysis from './ReportAnalysis';
import NarrativeStudio, { choicesToParams, editStateOf, keyPart, useNarrativeChoices } from '@/components/NarrativeStudio';
import { usePlace } from '@/lib/place';
import { track as trackEvent } from '@/lib/telemetry';
import MarineStatisticsView from '@/components/MarineStatistics';
import { BulletPackage } from './reports/BulletPackage';
import { DeltaView } from './reports/DeltaView';

const AUDITED_READ = { staleTime: 60_000, refetchOnWindowFocus: false, retry: false } as const;
/** Periods that end today and move with it. */
const ROLLING_PERIODS = new Set(['last30', 'last90', 'last12', 'all']);
type View = 'narrative' | 'bullets' | 'delta' | 'analysis' | 'month';
const VIEWS: readonly string[] = ['narrative', 'bullets', 'delta', 'analysis', 'month'];

/**
 * By month (ADR-0081): one's own record month by month, the Statistics report's figures. A leader reads a Marine's on the
 * Marine's page, so a Marine's or a unit's analysis does not offer it and opens on the narrative. The Usage page counts it
 * under Statistics, the page it replaced, however it was opened.
 */
const offeredView = (v: View, own: boolean): View => (v === 'month' && !own ? 'narrative' : v);
function useByMonth(view: View): boolean {
  const months = view === 'month';
  useEffect(() => { if (months) trackEvent('surface.viewed', { surface: 'statistics' }); }, [months]);
  return months;
}

/** What the page is for, in the view shown: the record counted month by month, or the evaluation input written from it. */
const ledeFor = (months: boolean, fitrep: boolean, other: boolean) => (months
  ? 'Your own record over the period, month by month, counted the way your reports count it.'
  : fitrep
    ? `MRO worksheet input built from ${other ? 'their shared' : 'your'} logged entries: the Section C draft, and the PME and Other blocks beside it. Copy each block, or export a PDF for the reporting senior.`
    : `Billet accomplishments and a bullet package built from ${other ? 'their shared' : 'your'} logged entries. Copy them, or export a PDF to hand to the reporting senior.`);

export default function Reports({ embedded }: { embedded?: boolean } = {}) {
  const place = usePlace();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const prefs = usePrefs();
  const savePrefs = useSavePrefs();
  const myTrack = useTrack();
  const [params, setParams] = useSearchParams();
  const subjectId = params.get('user') || '';
  const unitParam = params.get('unit') || '';
  // A link may open the page on a view (a Marine's page opens their Analysis). The view is that link's only: it is not
  // saved as the reader's own, and another address (another Marine, or the reader's own report) opens on its own link's
  // view or the saved one. A view the reader picks takes the link's out of the address, so a reload or Back shows it.
  const viewParam = params.get('view') || '';
  const range = usePeriodParam(prefs.reportPeriod || identity?.unitDefaults?.reportPeriod || DEFAULT_PERIOD);
  const { period, from, to, custom } = range;
  // The bullet style is sent only once someone picks one, so the package is written in the report's own track form by
  // default (FITREP shorthand on a FITREP package, the full JEPES form on a JEPES one) whoever is reading it.
  const [picked, setStyle] = useState<'jepes' | 'fitrep' | 'resume' | ''>('');
  const [track, setTrack] = useState<Track | ''>('');
  const own = !subjectId && !unitParam;
  const opensOn = (): View => offeredView(VIEWS.includes(viewParam) ? viewParam as View : (prefs.reportView as View) || 'narrative', own);
  // The view shown and the address (Marine and link view) it was chosen for. When the address changes the page opens on
  // the new one's view, except for the address a pick is moving to, whose view is the one just picked.
  const opened = `${subjectId}|${viewParam}`;
  const [shown, setShown] = useState<{ view: View; at: string; moving: string | null }>(() => ({ view: opensOn(), at: opened, moving: null }));
  if (shown.at !== opened) setShown({ view: opened === shown.moving ? shown.view : opensOn(), at: opened, moving: null });
  const view = offeredView(shown.view, own);
  const months = useByMonth(view);
  const pick = (v: View) => {
    setShown((s) => ({ ...s, view: v, moving: viewParam ? `${subjectId}|` : null }));
    savePrefs.mutate({ reportView: v });
    if (viewParam) setParams((p) => { const next = new URLSearchParams(p); next.delete('view'); return next; }, { replace: true });
  };
  const [limit, setLimit] = useState(8);
  const [aiOut, setAiOut] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  useEffect(() => { setStyle(''); }, [track, subjectId]);
  const q = { ...periodQuery({ period, from, to, custom }), style: picked || undefined, track: track || undefined, limit, user_id: subjectId || undefined, unit_id: unitParam || undefined };
  // Reading a Marine's or a unit's report is audited and rebuilt from every entry in the period, so it is read when asked
  // for, not again on every focus; an edit to a record invalidates it.
  const { data: report, isPending, error } = useQuery({ queryKey: keys.report(q), queryFn: () => api.report(q), enabled: !months, ...AUDITED_READ });
  const { data: delta, error: deltaError, refetch: refetchDelta } = useQuery({ queryKey: keys.delta(q), queryFn: () => api.reportDelta(q), enabled: view === 'delta', ...AUDITED_READ });
  const metricParams = useMemo(
    () => ({ ...metricsPeriod({ period, from, to, custom }), user_id: subjectId || undefined, unit_id: unitParam || undefined, scope: subjectId || unitParam ? undefined : 'me' }),
    [period, from, to, custom, subjectId, unitParam],
  );
  const reportMetrics = useMetricsReport(metricParams, !months);
  // The Marine is named by the report itself, whoever's roster they are on. A report about another Marine names the units
  // it was drawn from.
  const other = Boolean(subjectId) && subjectId !== identity?.user.id;
  const subject = other ? report?.person : undefined;
  const drawnFrom = other ? report?.units || [] : [];
  const effectiveTrack: Track = report?.track || myTrack;
  const meta = trackMeta(effectiveTrack);
  const style = picked || (effectiveTrack === 'fitrep' ? 'fitrep' : 'jepes');
  // A rolling period ("last 30 days") is kept by its name, so an edit made today is still there after midnight, and the
  // studio says what changed under it; a fixed one by its days. A Marine's view through a unit is that unit's own, by
  // the unit the server built the report for (it chooses one when the link names none, or one the reader cannot open);
  // a Marine's own report is the same whatever unit is picked, as the server reads it.
  const rolling = !custom && ROLLING_PERIODS.has(period);
  const reportUnit = report?.unit?.id;
  const [choices, setChoices] = useNarrativeChoices(
    [identity?.user.id || 'me', effectiveTrack, ...(rolling ? [period] : [report?.from || period, report?.to || '']), subjectId, subjectId ? reportUnit || 'pending' : ''].map(keyPart).join('.'),
    // The key before units were part of it, moved once, and only for a Marine's own report: a leader's old edit of a
    // Marine's narrative could have been written from another unit's view, so it is not carried into this one.
    subjectId ? undefined : `${identity?.user.id || 'me'}.${effectiveTrack}.${report?.from || period}.${report?.to || ''}.`,
  );
  // An edit the record has moved on from, or one that cannot be checked, goes into the PDFs as written: say so in every view.
  const edit = useMemo(() => (report ? editStateOf(choices, report.activities, report.casework) : null), [report, choices]);
  const pkgText = useMemo(() => (report ? packageToText(report.pkg, `${meta.inputName} · ${report.subject} · ${report.label}`) : ''), [report, meta.inputName]);
  const worksheet = report?.worksheet ?? null;
  const copy = async (text: string, what: string) => { if (await copyToClipboard(text)) toast.success(`${what} copied.`); else toast.error('Could not copy.'); };
  // A PDF of an edited narrative is refused when it states a figure the record does not give: the author is asked, by
  // name of each figure, and their word that the figures are theirs goes with the second request.
  const [figureAsk, setFigureAsk] = useState<{ kind: 'pdf' | 'analysis'; figures: string[] } | null>(null);
  const download = async (kind: 'pdf' | 'csv' | 'analysis', own = false) => {
    const params = { ...q, limit: 12, ...choicesToParams(choices), own_figures: own ? 1 : undefined };
    try { const name = await api.downloadFile(kind === 'pdf' ? api.reportPdfUrl(params) : kind === 'analysis' ? api.analysisPdfUrl(params) : api.reportCsvUrl(q), kind === 'pdf' ? 'vantage-report.pdf' : kind === 'analysis' ? 'vantage-analysis.pdf' : 'vantage-activities.csv'); toast.success(`Downloaded ${name}.`); }
    catch (e) {
      if (kind !== 'csv' && e instanceof api.ApiError && e.code === 'unsupported_figures') setFigureAsk({ kind, figures: (e.extra.figures as string[]) || [] });
      else toast.error(api.errorText(e));
    }
  };

  return (
    <PageShell
      embedded={embedded}
      eyebrow={place.group}
      title={subject ? `${meta.inputName} for ${subject.rank_abbr || ''} ${subject.last_name}` : meta.inputName}
      lede={ledeFor(months, effectiveTrack === 'fitrep', other)}
      actions={months ? undefined : <>
        <Button asChild><Link to={`/reports/library?${new URLSearchParams({ type: 'individual', ...periodQuery({ period, from, to, custom }), ...(track ? { track } : {}), ...(subjectId ? { subject: 'member', user_id: subjectId, ...(unitParam ? { unit_id: unitParam } : {}) } : { subject: 'self' }) })}`}><Printer className="h-4 w-4" aria-hidden />Print or file</Link></Button>
        <Button onClick={() => download('csv')}><Download className="h-4 w-4" />Export activities</Button>
        <Button onClick={() => download('analysis')}><FileDown className="h-4 w-4" />Export analysis PDF</Button>
        <Button variant="primary" onClick={() => download('pdf')}><FileDown className="h-4 w-4" />Export {meta.inputName} PDF</Button>
      </>}
    >

      <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
        <DateRangePicker value={range} ignored={range.ignored} className="w-44" onChange={(next) => { range.set(next); if (next.period !== CUSTOM_PERIOD) savePrefs.mutate({ reportPeriod: next.period }); }} />
        {!months && <><Select aria-label="Evaluation system" className="w-auto min-w-[10rem]" value={track || 'auto'} onValueChange={(v) => setTrack(v === 'auto' ? '' : (v as Track))} options={[{ value: 'auto', label: `By rank (${meta.name})` }, { value: 'jepes', label: 'JEPES' }, { value: 'fitrep', label: 'FITREP' }]} />
        <Select aria-label="Bullet style" className="w-36" value={style} onValueChange={(v) => setStyle(v as never)} options={[{ value: 'jepes', label: 'JEPES style' }, { value: 'fitrep', label: 'FITREP style' }, { value: 'resume', label: 'Résumé style' }]} />
        <Select aria-label="Bullets per area" className="w-40" value={String(limit)} onValueChange={(v) => setLimit(Number(v))} options={[4, 8, 12, 20].map((n) => ({ value: String(n), label: `${n} per area` }))} /></>}
        <Segmented className="sm:ml-auto" label="View" value={view} onChange={pick} options={[{ value: 'narrative', label: 'Narrative' }, { value: 'bullets', label: 'Bullets' }, { value: 'delta', label: 'Period over period' }, { value: 'analysis', label: 'Full analysis', 'data-tutorial': 'analysis-full' }, ...(own ? [{ value: 'month' as const, label: 'By month' }] : [])]} />
      </div>

      {months ? <MarineStatisticsView picker={false} /> : isPending ? <Skeleton className="h-72" /> : readFailed({ data: report, error }) || !report ? <div className="card"><EmptyState title="Could not build the report" description={api.errorText(error)} /></div> : (
        <>
          {drawnFrom.length > 0 && (
            <p className="mb-4 flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              Drawn from what {report.subject} shared with {drawnFrom.map((u) => u.short_name || u.name).join(', ')}. Private entries are never included.
            </p>
          )}
          {view !== 'narrative' && (edit?.kind === 'changed' || edit?.kind === 'unknown') && (
            <div role="status" className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/[.06] px-3 py-2 text-sm text-ink-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warn" aria-hidden />
              <span className="min-w-0 flex-1">{edit.kind === 'changed' ? 'The record changed after the narrative was edited.' : 'Vantage cannot say whether the record changed since the narrative was edited.'} The PDFs use the edited text as written.</span>
              <Button size="sm" variant="ghost" onClick={() => pick('narrative')}>Check the narrative</Button>
            </div>
          )}
          <div className="mb-4">
            <h2 className="eyebrow mb-2">What the work produced, {report.label}</h2>
            <MetricTotalsGrid
              headline={reportMetrics.data?.headline || []}
              tracked={reportMetrics.data?.tracked || []}
              prior={reportMetrics.data?.priorHeadline || []}
              params={metricParams}
              emptyTitle="Nothing measurable in this period"
              emptyDescription="Widen the period, or add a quantity or a value to the work you logged."
            />
            <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-2">
              <Stat label="Awards in period" value={report.counts.awards} />
              <Stat label="Training hours in period" value={formatNumber(report.counts.trainingHours)} />
            </div>
          </div>

          {view === 'narrative' && (
            <NarrativeStudio
              report={report} title={effectiveTrack === 'fitrep' ? 'Section C draft' : 'Billet accomplishments'} choices={choices} setChoices={setChoices} onCopy={(t) => copy(t, 'Narrative')}
              aside={<>
                {worksheet ? <>
                  {([['PME and self-education', 'The worksheet’s PME/Self Education block: courses, PME and reading in the period.', worksheet.pme, 'PME block'],
                    ['Other', 'The worksheet’s Other block: awards, commendatory correspondence, community involvement.', worksheet.other, 'Other block']] as const).map(([title, subtitle, lines, what]) => (
                    <Panel key={title} title={title} subtitle={subtitle} action={lines.length ? <Button size="sm" variant="ghost" onClick={() => copy(lines.map((l) => `-${l}`).join('\n'), what)}><Copy className="h-3.5 w-3.5" />Copy</Button> : undefined}>
                      {lines.length ? <ul className="space-y-1 font-mono text-sm text-ink">{lines.map((l, i) => <li key={i}>-{l}</li>)}</ul> : <p className="text-sm text-ink-3">Nothing in this period.</p>}
                    </Panel>
                  ))}
                </> : <Panel title="Recognitions in period">{report.awards.length === 0 && report.trainings.length === 0 ? <p className="text-sm text-ink-3">No awards or training in this period.</p> : <ul className="space-y-1 text-sm">{report.awards.map((a, i) => <li key={`a${i}`} className="flex justify-between gap-2"><span className="truncate text-ink">{a.name}</span><span className="shrink-0 text-xs text-ink-3"><DateText value={a.date} /></span></li>)}{report.trainings.map((t, i) => <li key={`t${i}`} className="flex justify-between gap-2"><span className="truncate text-ink-2">{t.title}</span><span className="fig shrink-0 text-xs text-ink-3">{t.hours ? `${t.hours} h` : ''}</span></li>)}</ul>}</Panel>}
                {identity?.instance.aiEnabled && !subjectId && (
                  <Panel title="AI narrative draft" subtitle="From the same entries; verify every figure" action={<ModelPicker className="h-8 w-40 text-xs" />}>
                    <AiAction workflow="report_narrative" input={{ from: report.from, to: report.to, track: effectiveTrack, character_limit: report.narrative.limit }} label="Draft narrative" onResult={(output, meta2) => setAiOut({ output, meta: meta2 })} size="md" />
                    {aiOut && <div className="mt-3"><AiResult output={aiOut.output} meta={aiOut.meta} primaryKey="narrative" /></div>}
                    {!aiOut && <p className="mt-2 flex items-center gap-1.5 text-2xs text-ink-3"><Sparkles className="h-3 w-3" />Sends your entries in this period to GenAI.mil.</p>}
                  </Panel>
                )}
              </>}
            />
          )}

          {view === 'bullets' && <BulletPackage report={report} pkgText={pkgText} copy={copy} />}

          {view === 'analysis' && <ReportAnalysis q={q} areaLabel={meta.areaLabel} onDownload={() => download('analysis')} />}

          {view === 'delta' && <DeltaView delta={delta} deltaError={deltaError} refetchDelta={refetchDelta} meta={meta} copy={copy} />}
        </>
      )}
      <ConfirmDialog
        open={Boolean(figureAsk)} onOpenChange={(o) => { if (!o) setFigureAsk(null); }} danger={false}
        title={figureAsk?.figures.length === 1 ? 'A figure is not in your record' : 'Figures are not in your record'}
        body={<><p>Your edited text states {figureAsk?.figures.length === 1 ? 'a figure' : 'figures'} that no entry in the period gives:</p><p className="fig my-2 font-medium text-ink">{figureAsk?.figures.join(', ')}</p><p>Go back to correct the text, or print it as written if {figureAsk?.figures.length === 1 ? 'the figure is' : 'the figures are'} yours.</p></>}
        confirmLabel="Print as written" onConfirm={() => { if (figureAsk) void download(figureAsk.kind, true); }}
      />
    </PageShell>
  );
}
