import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, FileWarning, Printer, Upload } from 'lucide-react';
import { Button, EmptyState, Field, Panel, Segmented, Select, Skeleton } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { clientVisual, VisualView } from '@/components/analytics';
import { QueryFailure } from '@/components/QueryFailure';
import { cn, formatStamp } from '@/lib/utils';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatCents } from '../../../shared/money';
import { formatDate, formatNumber, pluralFormatted } from '../../../shared/metrics';
import {
  AGE_BASIS_LABELS, DRILL_LABELS, type Drill, type DrillGroup, type ErrorReportsOverview, type GroupLine, type SnapshotSummary,
} from '../../../shared/errorReports';
import { errorKeys, READ, day, SERIES_HEADING } from './shared';
import { RowHead } from './RowHead';
import { ReportsFiled } from './ReportsFiled';
import { FigureCard } from './FigureCard';
import { DrillDialog, type DrillAsk } from './DrillDialog';
import { WithdrawDialog } from './WithdrawDialog';

const GROUPS: Array<{ value: DrillGroup; label: string }> = [{ value: 'category', label: 'Error type' }, { value: 'unit', label: 'Unit or office' }, { value: 'owner', label: 'Marine' }];

export function Series({ unitId, typeId, overview, onBack, onFile, search, setQuery, canFile }: {
  unitId: string; typeId: string; overview: ErrorReportsOverview; onBack: () => void; onFile: () => void;
  search: URLSearchParams; setQuery: (patch: Record<string, string>) => void; canFile: boolean;
}) {
  const q: api.ErrorComparisonQuery = { unit_id: unitId, type_id: typeId, snapshot: search.get('report') || undefined, against: search.get('against') || undefined };
  const result = useQuery({ queryKey: errorKeys.series(q), queryFn: () => api.errorComparison(q), placeholderData: keepPreviousData, ...READ });
  const [drill, setDrill] = useState<DrillAsk | null>(null);
  const [group, setGroup] = useState<DrillGroup>('category');
  const [withdrawing, setWithdrawing] = useState<SnapshotSummary | null>(null);
  // A withdrawal can be answered after its reader compared two other reports, or left: what is on screen then decides
  // whether the comparison stands.
  const withdrawn = useRef((_id: string) => {});
  useEffect(() => {
    const shown = result.data?.after ? [result.data.after.id, result.data.before?.id] : [];
    withdrawn.current = (id) => { if (shown.includes(id)) setQuery({ report: '', against: '' }); };
    return () => { withdrawn.current = () => {}; };
  });
  const type = overview.types.find((t) => t.id === typeId);
  const back = <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden />All error reports</Button>;

  if (result.isPending) return <div className="space-y-3">{back}<Skeleton className="h-96" /></div>;
  if (readFailed(result) || !result.data) {
    const missing = (result.error as { status?: number } | null)?.status === 404;
    return (
      <div className="space-y-3">
        {back}
        {missing ? (
          <div className="card">
            <EmptyState icon={FileWarning} title={type ? `No ${type.code} report is filed here yet` : 'No such series'} description={api.errorText(result.error)}
              action={canFile && type?.active ? <Button variant="primary" onClick={onFile}><Upload className="h-4 w-4" aria-hidden />File one</Button> : undefined} />
          </div>
        ) : <QueryFailure error={result.error} what="This comparison" onRetry={() => result.refetch()} />}
      </div>
    );
  }
  if (result.data.after === null) {
    // Every report of the series was withdrawn: nothing to compare, and each is still listed, with why.
    const h = result.data;
    return (
      <div className="space-y-4">
        {back}
        <Panel title={<span id={SERIES_HEADING} tabIndex={-1}>{h.type.code} · {h.type.name}</span>} subtitle={`${h.unit.name}${h.type.description ? ` · ${h.type.description}` : ''}`}>
          <p className="text-sm text-ink-2">{h.notes[0]}</p>
        </Panel>
        <ReportsFiled reports={h.reports} />
      </div>
    );
  }
  const r = result.data;
  const live = r.reports.filter((s) => !s.withdrawn);
  const at = live.findIndex((s) => s.id === r.after.id);
  const earlier = live.slice(at + 1);
  const groups = GROUPS.filter((g) => g.value !== 'owner' || r.groups.owner);
  const lines: GroupLine[] = (group === 'owner' ? r.groups.owner : r.groups[group]) ?? [];
  const library = `/reports/library?${new URLSearchParams({ type: 'comparison', subject: 'unit', unit_id: unitId, error_type: typeId, snapshot: r.after.id, ...(r.before ? { against: r.before.id } : {}) })}`;
  const count = (d: Drill) => r.summary.counts[d] ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {back}
        <div className="flex flex-wrap items-center gap-2">
          {canFile && r.type.active ? <Button onClick={onFile}><Upload className="h-4 w-4" aria-hidden />File the next report</Button> : null}
          <Button asChild><Link to={library}><Printer className="h-4 w-4" aria-hidden />Print or take a file</Link></Button>
        </div>
      </div>

      <Panel title={<span id={SERIES_HEADING} tabIndex={-1}>{r.type.code} · {r.type.name}</span>} subtitle={`${r.unit.name}${r.type.description ? ` · ${r.type.description}` : ''}`}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Report" hint={`${r.after.filename} · filed by ${r.after.filed_by} ${formatStamp(r.after.filed_at)}`}>
            <Select value={r.after.id} onValueChange={(v) => setQuery({ report: v, against: '' })} options={live.map((s) => ({ value: s.id, label: `${day(s.as_of)} · ${s.filename}` }))} />
          </Field>
          <Field label="Compared with" hint={r.before ? `${r.before.filename} · ${pluralFormatted(r.before.open_count, 'open error')}` : 'No earlier report stands in this series.'}>
            <Select value={r.before?.id ?? ''} disabled={!earlier.length} onValueChange={(v) => setQuery({ against: v })} placeholder="No earlier report" data-tutorial="error-reports-compare"
              options={earlier.map((s, i) => ({ value: s.id, label: `${day(s.as_of)}${i === 0 ? ' (the one before)' : ''}` }))} />
          </Field>
        </div>
      </Panel>

      <section aria-labelledby="figures-heading" className="space-y-2">
        <h2 id="figures-heading" className="text-md font-semibold text-ink">{r.before ? `${day(r.after.as_of)} against ${day(r.before.as_of)}` : `The report of ${day(r.after.as_of)}`}</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {r.summary.figures.map((f) => (
            <FigureCard key={f.id} figure={f} disabled={!f.drill || f.value == null || count(f.drill) === 0}
              onOpen={() => f.drill && setDrill({ drill: f.drill, title: f.drill === f.id ? f.label : `${DRILL_LABELS[f.drill]}, behind ${f.label.toLowerCase()}` })} />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title="By error type, unit and Marine" subtitle={r.before ? 'What each holds open now, and what came and went since the earlier report' : 'What each holds open on this report'} padded={false}
          action={<Segmented size="sm" label="Group by" value={group} onChange={setGroup} options={groups} />}>
          {!lines.length ? <p className="px-4 py-6 text-sm text-ink-3">Nothing is open on either report.</p> : (
            <Table label="By error type, unit and Marine" minWidth={r.before ? 720 : 360} head={<>
              <th scope="col">{GROUPS.find((g) => g.value === group)?.label}</th><th scope="col" className="text-right">Open</th><th scope="col" className="text-right">Value open</th>
              {r.before ? <><th scope="col" className="text-right">New</th><th scope="col" className="text-right">Still open</th><th scope="col" className="text-right">Reopened</th><th scope="col" className="text-right">Resolved</th><th scope="col" className="text-right">Value resolved</th></> : null}
            </>}>
              {lines.map((l) => {
                const cell = (d: Drill, n: number) => (
                  <td className="fig text-right">
                    {n ? <button type="button" className="link" onClick={() => setDrill({ drill: d, group, value: l.value, title: `${DRILL_LABELS[d]}: ${l.label}` })} aria-label={`${DRILL_LABELS[d]} for ${l.label}: ${n}. Show the rows`}>{formatNumber(n)}</button> : <span className="text-ink-3">0</span>}
                  </td>
                );
                return (
                  <tr key={l.value || 'none'}>
                    <RowHead className={cn(!l.value && 'text-ink-3')}>{l.label}</RowHead>
                    {cell('open', l.open)}
                    <td className="fig text-right">{formatCents(l.open_cents)}</td>
                    {r.before ? <>{cell('new', l.new)}{cell('still_open', l.still_open)}{cell('reopened', l.reopened)}{cell('resolved', l.resolved)}<td className="fig text-right">{formatCents(l.resolved_cents)}</td></> : null}
                  </tr>
                );
              })}
            </Table>
          )}
        </Panel>
        <Panel title="Oldest open" subtitle={r.summary.ages.oldest != null ? `The oldest is ${pluralFormatted(r.summary.ages.oldest, 'day')} old` : 'No open error has an age yet'}>
          {!r.oldest.length ? <p className="text-sm text-ink-3">An age needs an opened date or an age column, or a second report.</p> : (
            <ol className="space-y-2">
              {r.oldest.map((o) => (
                <li key={o.key} className="flex items-start justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="fig block truncate font-medium text-ink">{o.identifier}</span>
                    <span className="block truncate text-xs text-ink-3">{[o.category, o.description, o.owner].filter(Boolean).join(' · ') || 'No detail'}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="fig block text-ink">{pluralFormatted(o.days, 'day')}</span>
                    <span className="block text-2xs text-ink-3">{AGE_BASIS_LABELS[o.basis]}</span>
                    <span className="fig block text-xs text-ink-3">{o.amount_cents == null ? 'No amount' : formatCents(o.amount_cents)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      {r.trend.length > 1 ? (
        <VisualView first="Report" visual={clientVisual({
          id: 'error_trend', kind: 'columns', format: 'number', noun: 'error', level: true,
          question: `How many errors were open on each ${r.type.code} report?`,
          note: `The last ${pluralFormatted(r.trend.length, 'report')} of the series, each as of the day it was run. Compare two reports above to list the errors behind a change.`,
          buckets: r.trend.map((t) => ({ key: t.id, label: formatDate(t.as_of, 'dd MMM'), values: [t.open_count], counts: [t.open_count] })),
        })} />
      ) : null}

      <ReportsFiled reports={r.reports} afterId={r.after.id} beforeId={r.before?.id}
        onCompare={(s) => setQuery({ report: s.id, against: '' })} onWithdraw={r.can.file ? setWithdrawing : undefined} />

      <ul className="space-y-1 text-xs text-ink-3">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>

      {drill ? <DrillDialog ask={drill} q={{ ...q, snapshot: r.after.id, against: r.before?.id }} onClose={() => setDrill(null)} /> : null}
      {withdrawing ? <WithdrawDialog report={withdrawing} code={r.type.code} onClose={(id) => setWithdrawing((now) => (now?.id === id ? null : now))} onDone={(id) => withdrawn.current(id)} /> : null}
    </div>
  );
}
