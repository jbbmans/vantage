import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Skeleton } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { useToast } from '@/components/ui/toast';
import { DateText } from '@/components/common';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { documentName, documentNumber } from '../../../shared/documentName';
import { formatNumber } from '../../../shared/metrics';
import { restoredText } from './queue';

/** Cases deleted in the last 30 days, each restorable as it was, one at a time or all together. */
export function DeletedDialog({ onClose, onRestored }: { onClose: () => void; onRestored: () => void }) {
  const toast = useToast();
  const list = useQuery({ queryKey: ['work-deleted'], queryFn: api.listDeletedWork });
  const [busy, setBusy] = useState(false);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? items.length;
  const restore = async (ids: string[]) => {
    setBusy(true);
    try {
      const r = await api.restoreWorkItems(ids);
      toast[r.refused.length ? 'error' : 'success'](restoredText(r, ' to the queue'));
    } catch (e) { toast.error(api.errorText(e)); }
    setBusy(false);
    void list.refetch();
    onRestored();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title="Deleted work" size="md"
      description="Documents deleted in the last 30 days. Restoring one puts it back in the queue as it was."
      footer={<>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        {items.length > 1 && <Button loading={busy} onClick={() => restore(items.map((i) => i.id))}><RotateCcw className="h-4 w-4" />{total > items.length ? 'Restore these' : 'Restore all'} {items.length}</Button>}
      </>}>
      {list.isPending ? <Skeleton className="h-24" /> : readFailed(list) ? <PartFailed error={list.error} retry={() => void list.refetch()} /> : items.length === 0 ? (
        <p className="text-sm text-ink-3">Nothing has been deleted in the last 30 days.</p>
      ) : (
        <>
          {total > items.length && <p className="text-xs text-warn">Showing the first {formatNumber(items.length)} of {formatNumber(total)}, newest first. Restore these to see the rest.</p>}
          <ul className="divide-y divide-line" aria-label="Deleted documents">
            {items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{documentName(i)}</p>
                  {/* A long title takes the ellipsis. The date stays whole, and goes to its own line where the two do not fit. */}
                  <p className="flex flex-wrap gap-x-1 text-xs text-ink-3">{documentNumber(i) && <><span className="max-w-full truncate">{i.title}</span> </>}<span className="shrink-0">{documentNumber(i) ? '· restorable' : 'Restorable'} until <DateText value={i.restorable_until} /></span></p>
                </div>
                <Button size="sm" loading={busy} aria-label={`Restore ${documentName(i)}`} onClick={() => restore([i.id])}>Restore</Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
