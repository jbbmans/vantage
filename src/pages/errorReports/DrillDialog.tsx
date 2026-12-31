import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge, Button, Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Table } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import * as api from '@/lib/api';
import { stillWaiting } from '@/lib/nextPage';
import { formatCents } from '../../../shared/money';
import { formatNumber, NO_VALUE, pluralFormatted } from '../../../shared/metrics';
import {
  AGE_BASIS_LABELS, FLAG_LABELS, STANDING_LABELS,
  type ChangeFlag, type Drill, type DrillGroup, type DrillResult, type DrillRow, type Standing,
} from '../../../shared/errorReports';
import { errorKeys, day } from './shared';
import { useFocusBack } from './useFocusBack';
import { RowHead } from './RowHead';

export interface DrillAsk { drill: Drill; group?: DrillGroup; value?: string; title: string }

/** The rows behind a figure, read a page at a time. */
const DRILL_PAGE = 100;

const standingTone: Record<Standing, 'accent' | 'warn' | 'good' | 'neutral'> = { new: 'accent', reopened: 'warn', still_open: 'neutral', resolved: 'good' };

/**
 * The rows behind a figure, as the file had them: its row number, every column, the earlier amount, and its case. They
 * come a page at a time, each page decided on the server after every check, so the dialog opens at once however many
 * there are; "Show more" brings the next page, and focus moves to the first row it brought.
 */
export function DrillDialog({ ask, q, onClose }: { ask: DrillAsk; q: api.ErrorComparisonQuery; onClose: () => void }) {
  useFocusBack();
  const params = { ...q, drill: ask.drill, group: ask.group, value: ask.group ? ask.value ?? '' : undefined };
  // A drill is audited, so each page is read once for as long as the dialog is open: not again on focus or failure.
  const rows = useInfiniteQuery({
    queryKey: errorKeys.rows(params),
    queryFn: ({ pageParam }) => api.errorDrill({ ...params, offset: pageParam, limit: DRILL_PAGE }),
    initialPageParam: 0,
    getNextPageParam: (last: DrillResult) => last.next_offset,
    staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const pages = useMemo(() => rows.data?.pages ?? [], [rows.data]);
  const d = pages[0];
  const list = useMemo(() => pages.flatMap((p) => p.rows), [pages]);
  const headers = useMemo(() => [...new Set(pages.flatMap((p) => p.headers))], [pages]);
  const earlier = ask.drill === 'resolved' || ask.drill === 'before';
  const body = useRef<HTMLDivElement>(null);
  const firstNew = useRef<{ at: number; waiting: () => boolean } | null>(null);
  useEffect(() => {
    const next = firstNew.current;
    if (!next || list.length <= next.at) return;
    firstNew.current = null;
    if (next.waiting()) body.current?.querySelectorAll<HTMLElement>('tbody > tr')[next.at]?.querySelector<HTMLElement>('summary')?.focus();
  }, [list.length]);
  // Closed while a page is on its way, the watch ends with the dialog.
  useEffect(() => () => { firstNew.current?.waiting(); }, []);
  const more = () => { firstNew.current?.waiting(); firstNew.current = { at: list.length, waiting: stillWaiting() }; void rows.fetchNextPage(); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} size="xl" title={ask.title}
      description={d ? `${pluralFormatted(d.total, 'row')} · ${formatCents(d.cents)} · from ${earlier && d.before ? `${d.before.filename}, the report of ${day(d.before.as_of)}` : `${d.after.filename}, the report of ${day(d.after.as_of)}`}` : 'The rows this figure counts.'}>
      {rows.isPending ? <Skeleton className="h-64" /> : !d ? <QueryFailure error={rows.error} what="These rows" className="py-2" onRetry={() => void rows.refetch()} /> : !list.length ? <p className="text-sm text-ink-3">No row is behind this figure.</p> : (
        <div ref={body} className="space-y-2">
          <Table label={ask.title} minWidth={900} head={<>
            <th scope="col">Identifier</th><th scope="col">What</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col" className="text-right">Amount</th>
            <th scope="col" className="text-right">Age</th><th scope="col" className="text-right">Row</th><th scope="col">Document</th>
          </>}>
            {list.map((row) => <DrillLine key={row.key} row={row} headers={headers} earlier={earlier} />)}
          </Table>
          {/* How much is shown, said once the rows are cut and again as each page comes. */}
          <p role="status" className="text-xs text-ink-3">{d.total > list.length ? `Showing ${formatNumber(list.length)} of ${formatNumber(d.total)} rows.` : d.total > DRILL_PAGE ? `Showing all ${formatNumber(d.total)} rows.` : ''}</p>
          {rows.isFetchNextPageError ? <p className="text-sm text-bad" role="alert">More rows could not load. {api.errorText(rows.error)}</p> : null}
          {rows.hasNextPage ? (
            <div className="flex justify-center">
              <Button onClick={more} loading={rows.isFetchingNextPage}>{rows.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>
            </div>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

/**
 * One row behind a figure. Every column it carried is drawn only once its "Every column" is opened: a page of rows
 * with every column of every row drawn up front is a page that takes seconds to open.
 */
function DrillLine({ row, headers, earlier }: { row: DrillRow; headers: string[]; earlier: boolean }) {
  const [open, setOpen] = useState(false);
  const amount = earlier ? row.before_amount_cents : row.amount_cents ?? row.before_amount_cents;
  const other = earlier ? row.amount_cents : row.before_amount_cents;
  return (
    <tr>
      <RowHead>
        <span className="fig font-medium text-ink">{row.identifier}</span>
        <span className="mt-0.5 flex flex-wrap gap-1">
          {row.standing ? <Badge tone={standingTone[row.standing]}>{STANDING_LABELS[row.standing].label}</Badge> : null}
          {row.flags.map((fl: ChangeFlag) => <Badge key={fl} tone="neutral">{FLAG_LABELS[fl].label}</Badge>)}
        </span>
        <details className="mt-1 text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary className="cursor-pointer text-ink-3">Every column<span className="sr-only"> of {row.identifier}</span></summary>
          {open ? (
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
              {headers.filter((h) => row.data[h] !== undefined).map((h) => <div key={h} className="contents"><dt className="text-ink-3">{h}</dt><dd className="break-words text-ink-2">{row.data[h] || NO_VALUE}</dd></div>)}
            </dl>
          ) : null}
        </details>
      </RowHead>
      <td className="max-w-[18rem]">{row.description || row.reference || NO_VALUE}{row.category ? <span className="block text-xs text-ink-3">{row.category}</span> : null}{row.unit ? <span className="block text-xs text-ink-3">{row.unit}</span> : null}</td>
      <td>{row.marine ?? row.owner ?? <span className="text-ink-3">None named</span>}{row.marine && row.owner && row.marine !== row.owner ? <span className="block text-xs text-ink-3">{row.owner}</span> : null}</td>
      <td>{row.status ?? <span className="text-ink-3">{NO_VALUE}</span>}{row.closed ? <Badge tone="good" className="ml-1">Closed</Badge> : null}</td>
      <td className="fig text-right">{amount == null ? NO_VALUE : formatCents(amount)}{other != null && other !== amount ? <span className="block text-xs text-ink-3">{earlier ? 'now' : 'was'} {formatCents(other)}</span> : null}</td>
      <td className="fig text-right">{row.age_days == null ? NO_VALUE : pluralFormatted(row.age_days, 'day')}{row.age_basis ? <span className="block text-2xs text-ink-3">{AGE_BASIS_LABELS[row.age_basis]}</span> : null}</td>
      <td className="fig text-right">{formatNumber(row.source_row)}</td>
      <td>{row.case_id ? <Link className="link" to={`/work/items/${encodeURIComponent(row.case_id)}`}>Open the document</Link> : <span className="text-ink-3">{NO_VALUE}</span>}</td>
    </tr>
  );
}
