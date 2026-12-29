import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { stillWaiting } from '@/lib/nextPage';
import { cn } from '@/lib/utils';
import { formatNumber } from '../../shared/metrics';
import { RECORD_COUNTED } from '../../shared/recordLists';

/** What the first page of a list says of the whole of it: how many rows it holds, counted up to RECORD_COUNTED. */
interface FirstPage { total?: number; total_more?: boolean }
type ListPage = FirstPage & { rows: Array<{ id: string }> };
/** The part of a list read a page at a time (useRecordPages) that a page shows it by. */
export interface PagedQuery<P extends ListPage = ListPage> {
  data?: { pages: P[] };
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  /** Reading the loaded pages again failed, so the rows on screen are the last ones read. */
  isRefetchError: boolean;
  error: unknown;
  fetchNextPage: () => Promise<{ isFetchNextPageError: boolean }>;
}

/** The first of the rows a page added, where the list shows its rows in the order they came. */
const firstCome = <R,>(added: R[]) => added[0];

/**
 * A record list's loaded pages as one list (ADR-0032 §1), read as the Duty page reads its own: each row once, however the
 * list moved between pages. "Show more" adds the next page under the last row, and focus goes to the first of the new
 * rows (the element `focusId` names), so the reader carries on from where they were rather than starting at the top.
 * A page that shows its rows in another order than they came names the first of them as it shows them (`firstShown`,
 * kept the same from one render to the next). It is marked once the page is in, so the move waits for the rows it goes to.
 */
export function usePagedRows<P extends ListPage>(list: PagedQuery<P>, focusId: (id: string) => string, firstShown: (added: Array<P['rows'][number]>) => P['rows'][number] | undefined = firstCome) {
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (list.data?.pages ?? []).flatMap((p) => p.rows as Array<P['rows'][number]>).filter((r) => !seen.has(r.id) && (seen.add(r.id), true));
  }, [list.data]);
  const [moreFrom, setMoreFrom] = useState<number | null>(null);
  useEffect(() => {
    if (moreFrom == null || list.isFetchingNextPage) return;
    const first = firstShown(rows.slice(moreFrom));
    if (first) document.getElementById(focusId(first.id))?.focus();
    setMoreFrom(null);
  }, [moreFrom, rows, list.isFetchingNextPage, focusId, firstShown]);
  const showMore = () => {
    const from = rows.length;
    const waiting = stillWaiting();
    list.fetchNextPage().then((r) => { if (waiting() && !r.isFetchNextPageError) setMoreFrom(from); });
  };
  return { rows, first: list.data?.pages[0], showMore };
}

/** "Showing 50 of 120, newest first.": the rows on screen against all the list holds, which past RECORD_COUNTED is "more than". */
export function shownOf(shown: number, first: FirstPage | undefined, order: string, noun?: string) {
  if (first?.total == null) return `Showing ${formatNumber(shown)}, ${order}.`;
  return `Showing ${formatNumber(shown)} of ${first.total_more ? `more than ${formatNumber(RECORD_COUNTED)}` : formatNumber(Math.max(first.total, shown))}${noun ? ` ${noun}` : ''}, ${order}.`;
}

/**
 * Said once at the top of a paged list whose loaded pages could not be read again, as the Duty page says it: the rows
 * and the count beside them are the last ones read and may be out of date.
 */
export function RefreshFailed({ list, className = 'mb-2' }: { list: Pick<PagedQuery, 'isRefetchError' | 'error'>; className?: string }) {
  if (!list.isRefetchError) return null;
  return <p className={cn(className, 'text-xs text-warn')} role="alert">The last refresh failed, so this list may be out of date. {api.errorText(list.error)}</p>;
}

/** What a list with nothing in it says, on a card, and that it may be out of date where it could not be read again. */
export function EmptyList({ list, children, 'data-tutorial': tutorial }: { list: Pick<PagedQuery, 'isRefetchError' | 'error'>; children: ReactNode; 'data-tutorial'?: string }) {
  return <><RefreshFailed list={list} /><div className="card" data-tutorial={tutorial}>{children}</div></>;
}

export function PagedFooter({ list, shown, order, noun, more, onMore, className }: {
  list: PagedQuery; shown: number; order: string;
  /** What the rows are, where the page counts more than one thing. */
  noun?: string;
  /** What the next page holds, for its failure: "More training" could not load. */
  more: string;
  onMore: () => void; className?: string;
}) {
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2">
        <p role="status" className="text-xs text-ink-3">{shownOf(shown, list.data?.pages[0], order, noun)}</p>
        {list.hasNextPage && <Button size="sm" onClick={onMore} loading={list.isFetchingNextPage}>{list.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>}
      </div>
      {list.isFetchNextPageError && <p className="border-t border-line px-5 py-2 text-xs text-bad" role="alert">{more} could not load. {api.errorText(list.error)}</p>}
    </div>
  );
}
