import { Button } from '@/components/ui/primitives';
import { formatNumber } from '../../../shared/metrics';
import type { Queue } from './useQueue';

export function QueuePager({ prevPage, nextPage, list, query, setQuery, rows, total, keysOn, paging, setPaging }:
  Pick<Queue, 'prevPage' | 'nextPage' | 'list' | 'query' | 'setQuery' | 'rows' | 'total' | 'keysOn' | 'paging' | 'setPaging'>) {
  const offset = list.data?.offset ?? query.offset;
  return (
  <div className="flex flex-wrap items-center justify-between gap-2 px-1 py-2 text-xs text-ink-3">
        <span role="status">
          Showing {rows.length ? offset + 1 : 0} to {offset + rows.length} of {formatNumber(total)}.
          {keysOn && <span className="ml-2 hidden lg:inline">In the rows, j and k move, space selects, Enter opens, c claims.</span>}
        </span>
        <span className="flex items-center gap-2">
          <Button ref={prevPage} size="sm" variant="ghost" disabled={query.offset === 0} aria-disabled={list.isPlaceholderData || undefined} loading={list.isPlaceholderData && paging === 'prev'}
            onClick={() => { if (list.isPlaceholderData) return; setPaging('prev'); setQuery((q) => ({ ...q, offset: Math.max(0, q.offset - q.limit) })); }}>Previous</Button>
          <Button ref={nextPage} size="sm" variant="ghost" disabled={query.offset + query.limit >= total && !list.isPlaceholderData} aria-disabled={list.isPlaceholderData || undefined} loading={list.isPlaceholderData && paging === 'next'}
            onClick={() => { if (list.isPlaceholderData) return; setPaging('next'); setQuery((q) => ({ ...q, offset: q.offset + q.limit })); }}>Next</Button>
        </span>
      </div>
  );
}
