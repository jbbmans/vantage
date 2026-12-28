import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Hand } from 'lucide-react';
import { Button, EmptyState, Panel, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { WorkRow } from '@/components/work';
import * as api from '@/lib/api';
import { useFocusHandoff } from '@/lib/focusHandoff';
import { documentName } from '../../../shared/documentName';
import type { Stage } from '../../../shared/caseModel';
import { useTodayMoves } from './useTodayMoves';

/** Work nobody holds yet. Someone who holds nothing is told where to start; someone who does sees it only when there is some. */
export function AvailableWork({ holding }: { holding: boolean }) {
  const list = useQuery({ queryKey: ['work-items', { claimed: 'nobody', active: '1', limit: 5 }], queryFn: () => api.listWorkItems({ claimed: 'nobody', active: '1', sort: 'due_date', limit: 5 }), staleTime: 15_000 });
  const rows = list.data?.items || [];
  const moves = useTodayMoves();
  const listed = useRef<HTMLUListElement>(null);
  useFocusHandoff(listed);
  if (list.isError && !list.data) return <QueryFailure what="Unassigned work" error={list.error} onRetry={() => list.refetch()} />;
  if (holding && !rows.length) return null;
  return (
    <Panel title="Open to claim" subtitle="Unassigned work in your units, soonest due first" padded={false}
      action={<Link to="/work/queue?claimed=nobody" className="text-xs text-accent hover:underline">All open to claim</Link>}>
      {!holding && rows.length > 0 && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">You are not holding anything. Claiming one of these puts it on your list at once.</p>}
      {list.isPending ? <Skeleton className="m-4 h-16" /> : rows.length ? (
        <ul ref={listed} className="divide-y divide-line">{rows.map((r) => (
          // Claiming is one click on the row; a row the reader may not claim says only that it is open.
          <WorkRow key={r.id} item={{ ...r, stage: r.stage as Stage }}
            trailing={moves.canClaim(r) ? undefined : <span className="flex items-center gap-1 text-accent"><Hand className="h-3 w-3" aria-hidden />Open to claim</span>}
            action={moves.canClaim(r)
              ? <Button size="sm" loading={moves.busy.has(r.id)} aria-label={`Claim ${documentName(r)}`} onClick={() => { void moves.claim(r); }}><Hand className="h-3.5 w-3.5" aria-hidden />Claim</Button>
              : undefined} />
        ))}</ul>
      ) : <EmptyState title="Nothing waiting to be claimed" description="When a leader brings in a tasker, its documents appear here." />}
    </Panel>
  );
}
