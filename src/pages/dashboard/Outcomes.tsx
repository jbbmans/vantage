import { useMemo, useState } from 'react';
import { CheckCircle2, TrendingUp } from 'lucide-react';
import { Panel, Skeleton } from '@/components/ui/primitives';
import { AiAction, AiResult } from '@/components/AiPanel';
import DateRangePicker from '@/components/DateRangePicker';
import { usePeriodParam } from '@/lib/usePeriodParam';
import { metricsPeriod } from '@/lib/periodParams';
import { CUSTOM_PERIOD, rangeLabel } from '../../../shared/dateRange';
import { MetricTotalsGrid } from '@/components/MetricTotals';
import { QueryFailure } from '@/components/QueryFailure';
import { readFailed } from '@/lib/loadState';
import { useIdentity, useMetricsReport, usePrefs, useSavePrefs } from '@/lib/queries';
import { DEFAULT_PERIOD, rangeForPeriod } from '../../../shared/metrics';

export function Outcomes() {
  const prefs = usePrefs();
  const savePrefs = useSavePrefs();
  const [review, setReview] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  const { data: identity } = useIdentity();
  // A preset is kept in preferences, so Today opens on it; custom dates are kept only in the address (ADR-0038).
  const range = usePeriodParam(prefs.dashboardPeriod || DEFAULT_PERIOD, { presetsInUrl: false });
  const { period, from, to, custom } = range;
  const label = useMemo(() => {
    if (custom) return rangeLabel(from, to);
    const named = rangeForPeriod(period).label;
    return /^FY/.test(named) ? named : named.toLowerCase();
  }, [period, from, to, custom]);
  const params = useMemo(() => ({ ...metricsPeriod({ period, from, to, custom }), scope: 'me' }), [period, from, to, custom]);
  const report = useMetricsReport(params);
  return (
    <section aria-labelledby="outcomes-heading" className="mt-8">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="outcomes-heading" className="flex items-center gap-2 text-md font-semibold text-ink"><TrendingUp className="h-4 w-4 text-accent" aria-hidden />Outcomes you logged, {label}</h2>
        <div className="flex flex-wrap items-start gap-2">
          <DateRangePicker value={range} ignored={range.ignored} className="w-44" onChange={(next) => { range.set(next); if (next.period !== CUSTOM_PERIOD) savePrefs.mutate({ dashboardPeriod: next.period }); }} />
        </div>
      </div>
      {report.isPending ? <Skeleton className="h-28" /> : readFailed(report) || !report.data ? (
        <QueryFailure error={report.error} onRetry={() => report.refetch()} what="Your outcomes" />
      ) : (
        <MetricTotalsGrid
          headline={report.data.headline}
          tracked={report.data.tracked}
          prior={report.data.priorHeadline}
          params={params}
          emptyTitle="No measured outcome in this period"
          emptyDescription="Log activity takes what you did, written the way you would say it, and pulls out the date, the quantity, the value and the evaluation area."
        />
      )}
      {identity?.instance.aiEnabled && (
        <Panel className="mt-4" title="Where do I stand?" subtitle="Reads your own entries, goals and open tasks; nobody else’s"
          action={<AiAction workflow="personal_review" surface="dashboard" input={{ days: 90 }} label="Review my record" onResult={(output, meta) => setReview({ output, meta })} />}>
          {review ? <AiResult output={review.output} meta={review.meta} /> : <p className="flex items-center gap-2 text-sm text-ink-3"><CheckCircle2 className="h-4 w-4" />A read of the last 90 days. A draft, never a rating.</p>}
        </Panel>
      )}
    </section>
  );
}
