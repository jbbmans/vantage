import type { UseQueryResult } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { Button, Panel, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { readFailed } from '@/lib/loadState';
import { comparisonToText, type Comparison, type Movement } from '../../../shared/delta';
import { formatDollars, formatNumber } from '../../../shared/metrics';
import type { trackMeta } from '../../../shared/evaluationTracks';
import { MovementInline, MovementTile } from './Movement';

export function DeltaView({ delta, deltaError, refetchDelta, meta, copy }: {
  delta: Comparison | undefined; deltaError: Error | null; refetchDelta: UseQueryResult<Comparison>['refetch']; meta: ReturnType<typeof trackMeta>;
  copy: (text: string, what: string) => Promise<void>;
}) {
  return readFailed({ data: delta, error: deltaError }) ? <QueryFailure error={deltaError} onRetry={() => refetchDelta()} what="The comparison" /> : !delta ? <Skeleton className="h-64" /> : (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Panel className="lg:col-span-2" title={`${delta.label.current} vs ${delta.label.prior}`} action={<Button size="sm" variant="ghost" onClick={() => copy(comparisonToText(delta, meta.inputName), 'Comparison')}><Copy className="h-3.5 w-3.5" />Copy</Button>}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {([['Entries', delta.headline.activities, formatNumber], ['Summable dollars', delta.headline.dollars, formatDollars], ['Reviewed dollars', delta.headline.reviewed, formatDollars], ['Quantity', delta.headline.quantity, formatNumber], ['With outcome', delta.headline.withOutcome, formatNumber], ['Awards', delta.extras.awards, formatNumber]] as Array<[string, Movement, (n: number) => string]>).map(([label, m, f]) => <MovementTile key={label} label={label} m={m} format={f} />)}
        </div>
        <h3 className="mb-2 mt-5 text-md font-semibold text-ink">By {meta.areaLabel}</h3>
        <ul className="space-y-1.5">{delta.byArea.map((a) => <li key={a.area} className="flex items-center justify-between gap-2 text-sm"><span className="text-ink">{a.area}</span><span className="flex items-center gap-2"><MovementInline m={a} format={formatNumber} /><span className="text-xs text-ink-3"><MovementInline m={a.dollars} format={formatDollars} /></span></span></li>)}</ul>
        <h3 className="mb-2 mt-5 text-md font-semibold text-ink">By dollar type</h3>
        <ul className="space-y-1.5">{delta.byDollarType.filter((d) => d.current || d.prior).map((d) => <li key={d.key} className="flex items-center justify-between text-sm"><span className="text-ink">{d.label}{!d.summable && <span className="ml-1 text-2xs text-ink-3">not summed</span>}</span><MovementInline m={d} format={formatDollars} /></li>)}</ul>
      </Panel>
      <Panel title="Reading the change"><ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-2">{delta.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Panel>
    </div>
  );
}
