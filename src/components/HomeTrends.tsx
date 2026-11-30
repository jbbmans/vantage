import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, LineChart } from 'lucide-react';
import { Button, Panel, Segmented, Select, Skeleton } from '@/components/ui/primitives';
import { ColumnChart, FigureFrame, summaryOf } from '@/components/analytics';
import { ScrollRegion } from '@/components/common';
import { useLiveHome } from '@/components/ConsoleHome';
import { humanize, timeAgo } from '@/lib/utils';
import * as api from '@/lib/api';
import { visualOf } from '../../shared/unitAnalytics';
import { formatNumber } from '../../shared/metrics';
import { TREND_DAYS, type ActivityItem, type InstanceDay, type ServiceDay, type TrendDays, type TrendMetric } from '../../shared/trends';

/**
 * The homes' Trends and Recent activity tiles (ADR-0054). A trend is a Unit Instance's or the service's counts day by day,
 * drawn as columns with the same figures as a table; the feed is an audit trail's newest entries with every EDIPI left
 * out. Each reads as the home does: first as the person, then in the background while the tab is visible.
 */

type TrendDay = InstanceDay | ServiceDay;
export interface TrendData { timezone: string; from: string; to: string; days: TrendDay[] }
export interface TrendScope { id: string; label: string }

const KB = 1024;
const MB = 1_048_576;
/** Storage as the homes' tiles show it: whole KB under a megabyte, MB to one place from there. */
export const storageText = (bytes: number) => (bytes < MB ? `${Math.max(bytes ? 1 : 0, Math.round(bytes / KB))} KB` : `${(bytes / MB).toFixed(1)} MB`);
/** A day as a column's label: 29 Nov. */
const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** A day's figure as counted, or null where nothing was counted. */
const countOf = (metric: TrendMetric<string>, d: TrendDay) => {
  const v: unknown = (d as unknown as Record<string, unknown>)[metric.key];
  return typeof v === 'number' ? v : null;
};
/** The table's cell: storage as the tiles show it, everything else as counted. */
const shown = (metric: TrendMetric<string>, v: number | null) => (v === null ? 'Not counted' : metric.format === 'bytes' ? storageText(v) : formatNumber(v));

/** A trend in a tile: whose counts (on the Vantage Administrator console), which figure, and 30 or 90 days. */
export function TrendTile({ scopes, metricsFor, queryKey, read }: {
  scopes?: TrendScope[];
  metricsFor: (scope: string) => ReadonlyArray<TrendMetric<string>>;
  queryKey: (scope: string, days: TrendDays) => readonly unknown[];
  read: (scope: string, days: TrendDays, background: boolean, signal: AbortSignal) => Promise<TrendData>;
}) {
  const [scope, setScope] = useState(scopes?.[0]?.id ?? '');
  const [days, setDays] = useState<TrendDays>(TREND_DAYS[0]);
  const metrics = metricsFor(scope);
  const [key, setKey] = useState(metrics[0].key);
  const metric = metrics.find((m) => m.key === key) ?? metrics[0];
  const trend = useLiveHome<TrendData>(queryKey(scope, days), (background, signal) => read(scope, days, background, signal), { keepPrevious: true });
  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      {scopes && scopes.length > 1 && <Select aria-label="Whose counts" className="h-8 w-48" value={scope} onValueChange={setScope} options={scopes.map((s) => ({ value: s.id, label: s.label }))} />}
      <Select aria-label="Which figure" className="h-8 w-52" value={metric.key} onValueChange={setKey} options={metrics.map((m) => ({ value: m.key, label: m.label }))} />
      <Segmented size="sm" label="Days" value={String(days)} onChange={(v) => setDays(Number(v) as TrendDays)} options={TREND_DAYS.map((d) => ({ value: String(d), label: `${d} days` }))} />
    </div>
  );
  let body: React.ReactNode;
  if (trend.isPending) body = <Skeleton className="h-40" />;
  else if (!trend.data) body = <div className="space-y-2 text-sm"><p className="text-ink-2">{api.errorText(trend.error)}</p><Button size="sm" onClick={() => { void trend.retry(); }}>Retry</Button></div>;
  else {
    const data = trend.data;
    const figures = data.days.map((d) => ({ day: d.day, value: countOf(metric, d) }));
    const counted = figures.filter((f): f is { day: string; value: number } => f.value !== null);
    // Storage is drawn in KB while the window's largest day is under a megabyte, and in MB to two places from there.
    const unit = metric.format !== 'bytes' ? null : Math.max(0, ...counted.map((f) => f.value)) < MB ? 'KB' : 'MB';
    const drawn = (v: number) => (unit === 'KB' ? Math.round(v / KB) : unit === 'MB' ? Math.round((v / MB) * 100) / 100 : v);
    const visual = visualOf({
      id: `trend-${metric.key}`, question: metric.question, kind: 'columns', format: 'number', noun: unit ?? 'count',
      level: metric.level, drill: false, axis: 'Day', buckets: counted.map((f) => ({ key: f.day, label: dayLabel(f.day), values: [drawn(f.value)] })),
    });
    const missing = figures.length - counted.length;
    body = (
      <FigureFrame className="shadow-none" question={metric.question}
        summary={counted.length ? summaryOf(visual) : 'Nothing counted in this window yet.'}
        note={<>Days in {data.timezone}. Today is counted as this tile reads it, earlier days as last counted.{missing ? ` ${missing} ${missing === 1 ? 'day' : 'days'} before the counting began ${missing === 1 ? 'is' : 'are'} left out of the chart.` : ''}{unit ? ` The chart is in ${unit}.` : ''}</>}
        empty={counted.length ? undefined : <p className="text-sm text-ink-3">Nothing counted yet. The count runs every hour.</p>}
        chart={<ColumnChart visual={visual} />}
        table={(
          <ScrollRegion label={`${metric.label}, day by day`}>
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{metric.label}, day by day</caption>
              <thead><tr className="border-b border-line-strong text-left [&>th]:table-head [&>th]:px-2.5 [&>th]:py-1.5"><th scope="col">Day</th><th scope="col" className="text-right">{metric.label}</th></tr></thead>
              <tbody className="[&>tr>td]:px-2.5 [&>tr>td]:py-1.5 [&>tr>th]:px-2.5 [&>tr>th]:py-1.5 [&>tr]:border-b [&>tr]:border-line">
                {[...figures].reverse().map((f) => <tr key={f.day}><th scope="row" className="text-left font-normal text-ink">{dayLabel(f.day)}</th><td className={`fig text-right ${f.value === null ? 'text-ink-3' : ''}`}>{shown(metric, f.value)}</td></tr>)}
              </tbody>
            </table>
          </ScrollRegion>
        )} />
    );
  }
  return (
    <Panel title={<span className="flex items-center gap-2"><LineChart className="h-4 w-4 text-ink-3" aria-hidden />Trends</span>} subtitle="Counts day by day" action={controls}>
      <div aria-busy={trend.isPlaceholderData} className={trend.isPlaceholderData ? 'opacity-60' : undefined}>{body}</div>
      {trend.paused && <Paused resume={() => { void trend.resume(); }} />}
    </Panel>
  );
}

/** An audit trail's newest entries: when, who and what. The full trail is a link away. */
export function ActivityTile({ queryKey, read, link }: { queryKey: readonly unknown[]; read: (background: boolean, signal: AbortSignal) => Promise<{ items: ActivityItem[] }>; link: string }) {
  const feed = useLiveHome<{ items: ActivityItem[] }>(queryKey, read);
  return (
    <Panel title={<span className="flex items-center gap-2"><Activity className="h-4 w-4 text-ink-3" aria-hidden />Recent activity</span>} subtitle="From the audit trail, EDIPIs left out" action={<Link className="link text-sm" to={link}>Audit trail</Link>}>
      {feed.isPending ? <Skeleton className="h-32" /> : !feed.data ? (
        <div className="space-y-2 text-sm"><p className="text-ink-2">{api.errorText(feed.error)}</p><Button size="sm" onClick={() => { void feed.retry(); }}>Retry</Button></div>
      ) : !feed.data.items.length ? <p className="text-sm text-ink-3">Nothing in the trail yet.</p> : (
        <ul className="divide-y divide-line" aria-label="Recent activity">
          {feed.data.items.map((i) => (
            <li key={i.seq} className="py-1.5 text-sm first:pt-0 last:pb-0">
              <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-medium text-ink">{humanize(i.action)}</span><time className="fig text-xs text-ink-3" dateTime={i.at} title={i.at}>{timeAgo(i.at)}</time></p>
              <p className="text-xs text-ink-2">{i.actor ?? 'The service'}{i.detail ? <span className="text-ink-3"> · {i.detail}</span> : null}</p>
            </li>
          ))}
        </ul>
      )}
      {feed.paused && <Paused resume={() => { void feed.resume(); }} />}
    </Panel>
  );
}

/** A tile that stopped refreshing because the console wants the person to confirm it is them again. */
function Paused({ resume }: { resume: () => void }) {
  return <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-3">Not refreshing until you confirm it is you. <Button size="sm" variant="ghost" onClick={resume}>Read again</Button></p>;
}
