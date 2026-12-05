import { useInfiniteQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Button, Panel, Skeleton, EmptyState } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import * as api from '@/lib/api';
import { formatStamp, humanize } from '@/lib/utils';
import { useFocusWhenShown } from '@/lib/keyboard';

/**
 * Who has looked at the Marine's record, newest first, a page at a time: every entry is in reach, however old. A read
 * that fails says so; it is never shown as nobody having looked.
 */
export function RecordAccessLog() {
  const log = useInfiniteQuery({
    queryKey: ['my-audit'],
    queryFn: ({ pageParam }) => api.myAudit(pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last: api.AccessLogPage<api.MyAccessRow>) => last.next,
    refetchOnWindowFocus: false, retry: false,
  });
  const rows = (log.data?.pages ?? []).flatMap((p) => p.rows);
  // Focus moves to the first entry a page added, so it is not lost when the button goes after the last page.
  const focusWhenShown = useFocusWhenShown();
  const loadOlder = async () => {
    const before = rows.length;
    const added = ((await log.fetchNextPage()).data?.pages ?? []).flatMap((p) => p.rows)[before];
    if (added) focusWhenShown(`my-access-${added.id}`);
  };
  return (
    <Panel className="lg:col-span-2" data-tutorial="access-log" title="Who has looked at your record" subtitle="Every open of your data by someone else" padded={false}>
      {log.isPending ? <div className="p-3" aria-hidden><Skeleton className="h-24" /></div>
        : log.isError && !log.data ? <QueryFailure className="" error={log.error} onRetry={() => log.refetch()} what="Your access log" />
        : !rows.length ? <EmptyState icon={ShieldCheck} title="Nobody but you" description="Leaders opening your shared records will show up here." /> : (
          <>
            <Table label="Who has looked at your record" head={<><th className="w-40">When</th><th className="w-40">Who</th><th>What</th></>}>{rows.map((r) => <tr key={r.id} id={`my-access-${r.id}`} tabIndex={-1}><td className="fig text-xs text-ink-3">{formatStamp(r.at)}</td><td className="text-xs">{r.rank_abbr || ''} {r.last_name || 'System'}</td><td className="text-xs text-ink">{humanize(r.action)}{r.entity ? ` · ${r.entity}` : ''}{r.detail ? <span className="text-ink-3"> · {r.detail}</span> : ''}</td></tr>)}</Table>
            <div className="flex flex-wrap items-center justify-center gap-2 border-t border-line p-3">
              <span className="text-xs text-ink-3" role="status" aria-live="polite">{rows.length} shown, newest first</span>
              {log.isFetchNextPageError && <span className="text-xs text-bad" role="alert">Older entries could not load. {api.errorText(log.error)}</span>}
              {log.hasNextPage && <Button size="sm" onClick={loadOlder} loading={log.isFetchingNextPage}>{log.isFetchNextPageError ? 'Try again' : 'Load older'}</Button>}
            </div>
          </>
        )}
    </Panel>
  );
}
