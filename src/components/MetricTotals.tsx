import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Info } from 'lucide-react';
import { Badge, Button, EmptyState, Skeleton, Tooltip } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { TimeframeText } from '@/components/Timeframe';
import { useIdentity, useMetricContributors, type MetricContributor } from '@/lib/queries';
import { formatDollars, formatNumber, formatDollarsExact } from '../../shared/metrics';
import type { MetricFigure } from '../../shared/metricEngine';
import { QueryFailure } from '@/components/QueryFailure';
import { cn } from '@/lib/utils';
import { useReturnFocus } from '@/components/analytics';
import { readFailed } from '@/lib/loadState';

export function formatMetric(total: Pick<MetricFigure, 'kind' | 'value' | 'unit'>, exact = false): string {
  if (total.kind === 'money') return exact ? formatDollarsExact(total.value) : formatDollars(total.value);
  if (total.kind === 'duration') return `${formatNumber(total.value)} hrs`;
  return formatNumber(total.value);
}

/** The unit word shown under a figure, so no number on screen is unitless. */
export function metricUnitLabel(total: Pick<MetricFigure, 'kind' | 'unit' | 'metricLabel'>): string {
  if (total.kind === 'money') return total.metricLabel;
  if (total.kind === 'duration') return 'hours logged';
  return total.unit;
}

/**
 * The label at the top of a card, set like a heading: "Dollars reconciled", "Hours logged". Only a one-word value type
 * that reads as a verb ("Reconciled", "Executed") joins the metric's name; anything else an owner named ("Navy ERP")
 * keeps its comma and its case. A unit someone typed keeps its own case ("km", "ULOs"); only an all-lowercase phrase of
 * ordinary words gets a capital.
 */
function cardLabel(total: Pick<MetricFigure, 'kind' | 'unit' | 'metricLabel'>): string {
  const label = metricUnitLabel(total).replace(/^([^,]+), ([A-Z][a-z]+ed)$/, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);
  return /^[a-z]{4,}[a-z ]*$/.test(label) ? label[0].toUpperCase() + label.slice(1) : label;
}

function deltaLabel(current: number, prior: number | null): string | null {
  if (prior == null) return null;
  if (prior === 0) return current === 0 ? 'same as the period before' : 'nothing in the period before';
  const pct = Math.round(((current - prior) / Math.abs(prior)) * 100);
  if (pct === 0) return 'level with the period before';
  return `${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% on the period before`;
}

export interface MetricCardProps {
  total: MetricFigure;
  prior?: MetricFigure | null;
  params: Record<string, string | undefined>;
  tone?: 'headline' | 'tracked';
}

export function MetricCard({ total, prior, params, tone = 'headline' }: MetricCardProps) {
  const [open, setOpen] = useState(false);
  const delta = deltaLabel(total.value, prior ? prior.value : null);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'group flex w-full flex-col items-start gap-1.5 px-4 py-4 text-left transition-colors hover:bg-surface-2',
          tone === 'tracked' && 'border-l-[3px] border-l-line-strong'
        )}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span className="truncate text-base font-medium text-ink-2">{cardLabel(total)}</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" />
        </span>
        <span className={cn('fig text-3xl font-semibold', tone === 'tracked' ? 'text-ink-2' : 'text-ink')}>{formatMetric(total)}</span>
        <span className="text-xs text-ink-3">
          {total.outcomes} {total.outcomes === 1 ? 'outcome' : 'outcomes'}
          {delta ? ` · ${delta}` : ''}
        </span>
        {tone === 'tracked' && (
          <Badge tone="neutral" className="mt-1">Tracked on its own</Badge>
        )}
      </button>
      {open && <ContributorsDialog total={total} params={params} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The outcomes behind one figure. A smaller figure (one month of a chart, one category) narrows `params` to it (month,
 * category), and `figure` is that figure, so the list is checked against what was on screen. The server sends the first
 * of a long list and says how many there are. An outcome is opened where it can be: an activity at its record, a
 * training of one's own as that training; another Marine's training is listed without a link, since no page here
 * opens it.
 */
export function ContributorsDialog({ total, params, onClose, figure, title }: {
  total: MetricFigure; params: Record<string, string | undefined>; onClose: () => void;
  figure?: { value: number; outcomes: number; label: string }; title?: string;
}) {
  const query = useMetricContributors({ ...params, metric_id: total.metricId });
  const { data: identity } = useIdentity();
  useReturnFocus();
  const rows = query.data?.records || [];
  const count = query.data?.count ?? 0;
  const sum = query.data?.value ?? 0;
  const shown = figure ?? { value: total.value, outcomes: total.outcomes, label: `${params.from || 'the start'} to ${params.to || 'today'}` };
  const linkFor = (r: MetricContributor) => (r.table === 'activities' ? `/records/${r.id}` : r.user_id === identity?.user.id ? `/career/training?open=${encodeURIComponent(r.id)}` : null);
  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={title || `What counted toward ${metricUnitLabel(total)}`}
      description={`${formatMetric({ ...total, value: shown.value }, total.kind === 'money')} across ${shown.outcomes} ${shown.outcomes === 1 ? 'outcome' : 'outcomes'}, ${shown.label}.`}
      size="lg"
      footer={<Button variant="ghost" onClick={onClose}>Close</Button>}
    >
      {query.isPending ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : readFailed(query) ? (
        <QueryFailure error={query.error} onRetry={() => query.refetch()} what="These outcomes" className="py-2" />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing counted here" description="No outcome in this period contributed to this figure." />
      ) : (
        <>
          {count > rows.length ? <p className="mb-2 text-xs text-warn">Showing the first {formatNumber(rows.length)} of {formatNumber(count)}, newest first. Narrow the period to see the rest.</p> : null}
          <ul className="divide-y divide-line">
            {rows.map((r: MetricContributor) => {
              const to = linkFor(r);
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{r.title}</span>
                    <span className="block text-xs text-ink-3"><TimeframeText table={r.table} row={r} /></span>
                  </span>
                  <span className="fig shrink-0 text-sm font-medium text-ink">{formatMetric({ kind: total.kind, value: r.value, unit: r.unit }, total.kind === 'money')}</span>
                  {to ? <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden /> : null}
                </>
              );
              return (
                <li key={`${r.table}-${r.id}`}>
                  {to
                    ? <Link to={to} className="flex items-center gap-3 px-1 py-2.5 transition-colors hover:bg-surface-2" onClick={onClose}>{body}</Link>
                    : <div className="flex items-center gap-3 px-1 py-2.5">{body}</div>}
                </li>
              );
            })}
          </ul>
          {Math.abs(sum - shown.value) > 0.005 && total.aggregation === 'sum' && (
            <p className="mt-3 flex items-start gap-2 text-xs text-warn">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              These outcomes add to {formatMetric({ kind: total.kind, value: sum, unit: total.unit }, true)}, which does not match the figure above. Report this.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}

export function MetricTotalsGrid({ headline, tracked, prior, params, emptyTitle, emptyDescription, emptyAction }: {
  headline: MetricFigure[];
  tracked: MetricFigure[];
  prior: MetricFigure[];
  params: Record<string, string | undefined>;
  emptyTitle: string;
  emptyDescription?: React.ReactNode;
  emptyAction?: React.ReactNode;
}) {
  const priorFor = (metricId: string) => prior.find((p) => p.metricId === metricId) || null;
  if (!headline.length && !tracked.length) {
    return <div className="card"><EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} /></div>;
  }
  return (
    <div className="hairline-grid grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
      {headline.map((t) => <MetricCard key={t.metricId} total={t} prior={priorFor(t.metricId)} params={params} />)}
      {tracked.map((t) => (
        <Tooltip key={t.metricId} content="This value type is set not to count toward a headline total, so it is reported on its own.">
          <span className="block bg-surface"><MetricCard total={t} prior={priorFor(t.metricId)} params={params} tone="tracked" /></span>
        </Tooltip>
      ))}
    </div>
  );
}
