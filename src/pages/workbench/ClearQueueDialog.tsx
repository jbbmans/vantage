import { useQuery } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Skeleton } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import { formatNumber } from '../../../shared/metrics';

/** At most this many holders are named; the rest are counted. */
const NAMED = 5;
const cases = (n: number) => `${formatNumber(n)} ${n === 1 ? 'document' : 'documents'}`;

/**
 * The question asked before every case in the queue is deleted. It says what would go, counted by the server by the same
 * rule the deletion uses: how many cases, how many of them are closed already, whose open work is among them, and what
 * stays. Nothing is deleted until the count has been read, and the button says the number.
 */
export function ClearQueueDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: () => Promise<void> }) {
  // Counted afresh each time the question is asked: the queue may have changed since it was last asked.
  const preview = useQuery({ queryKey: ['work-clearable'], queryFn: api.clearQueuePreview, staleTime: 0, gcTime: 0 });
  const [during, busy] = usePending();
  const p = preview.data;
  const others = p?.held_by_others ?? [];
  const theirs = others.reduce((sum, h) => sum + h.count, 0);
  const named = others.slice(0, NAMED).map((h) => `${h.name} (${formatNumber(h.count)})`).join(', ');
  const unnamed = others.length - NAMED;
  // Cancelled while it works and asked again, the question on screen is a new one, still to be answered.
  const confirm = () => during(async (here) => { await onConfirm(); if (here()) onClose(); });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} size="sm"
      title={p?.count ? `Delete all ${cases(p.count)} in the queue?` : 'Delete every document in the queue?'}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="danger" loading={busy} disabled={!p?.count} onClick={confirm}>{p?.count ? `Delete ${cases(p.count)}` : 'Delete them'}</Button>
      </>}>
      {preview.isPending ? <Skeleton className="h-20" /> : preview.isError ? (
        <div className="space-y-2 text-sm">
          <p className="text-ink-2">The queue could not be counted, so nothing can be deleted yet.</p>
          <PartFailed error={preview.error} retry={() => void preview.refetch()} />
        </div>
      ) : !p?.count ? (
        <p className="text-sm leading-relaxed text-ink-2">Nothing in the queue is yours to delete.{p?.kept ? ` ${cases(p.kept)} in it ${p.kept === 1 ? 'is' : 'are'} someone else’s to delete.` : ''}</p>
      ) : (
        <div className="space-y-2 text-sm leading-relaxed text-ink-2">
          <p>This deletes {cases(p.count)}, on every page of the queue{p.closed ? `, ${formatNumber(p.closed)} of them closed already` : ''}.</p>
          {theirs > 0 && (
            <p data-testid="clear-holders">
              <span className="font-semibold text-ink">{cases(theirs)} {theirs === 1 ? 'is' : 'are'} open work in someone else’s hands:</span>{' '}
              {named}{unnamed > 0 ? ` and ${formatNumber(unnamed)} more ${unnamed === 1 ? 'person' : 'people'}` : ''}. Each of them is told.
            </p>
          )}
          {p.kept > 0 && <p>{cases(p.kept)} {p.kept === 1 ? 'stays' : 'stay'}: deleting {p.kept === 1 ? 'it' : 'them'} is not yours to do.</p>}
          <p>You can restore them from Deleted for 30 days.</p>
        </div>
      )}
    </Dialog>
  );
}
