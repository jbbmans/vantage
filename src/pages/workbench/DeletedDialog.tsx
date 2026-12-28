import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { DateText } from '@/components/common';
import * as api from '@/lib/api';

/** Cases deleted in the last 30 days, each restorable as it was, one at a time or all together. */
export function DeletedDialog({ onClose, onRestored }: { onClose: () => void; onRestored: () => void }) {
  const toast = useToast();
  const list = useQuery({ queryKey: ['work-deleted'], queryFn: api.listDeletedWork });
  const [busy, setBusy] = useState(false);
  const items = list.data?.items ?? [];
  const restore = async (ids: string[]) => {
    setBusy(true);
    try {
      const r = await api.restoreWorkItems(ids);
      if (r.restored.length) toast.success(r.restored.length === 1 ? 'Restored to the queue.' : `Restored ${r.restored.length} documents to the queue.`);
      if (r.refused.length) toast.error(r.refused[0].reason);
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
        {items.length > 1 && <Button loading={busy} onClick={() => restore(items.map((i) => i.id))}><RotateCcw className="h-4 w-4" />Restore all {items.length}</Button>}
      </>}>
      {list.isPending ? <Skeleton className="h-24" /> : list.isError ? <p className="text-sm text-bad">{api.errorText(list.error)}</p> : items.length === 0 ? (
        <p className="text-sm text-ink-3">Nothing has been deleted in the last 30 days.</p>
      ) : (
        <ul className="divide-y divide-line" aria-label="Deleted documents">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{i.reference || i.natural_key || i.title}</p>
                {/* A long title takes the ellipsis. The date stays whole, and goes to its own line where the two do not fit. */}
                <p className="flex flex-wrap gap-x-1 text-xs text-ink-3"><span className="max-w-full truncate">{i.title}</span> <span className="shrink-0">· restorable until <DateText value={i.restorable_until} /></span></p>
              </div>
              <Button size="sm" loading={busy} aria-label={`Restore ${i.reference || i.natural_key || i.title}`} onClick={() => restore([i.id])}>Restore</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
