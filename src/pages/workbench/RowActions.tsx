import { Check, Eye, Hand, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import type { WorkItemListEntry } from '../../../shared/api/work';
import { isClosedRow } from './queue';
import type { Queue } from './useQueue';

export type RowTools = Pick<Queue, 'identity' | 'claim' | 'release' | 'done' | 'canClaim' | 'canResolve' | 'canDelete' | 'remove' | 'busyIds'>
  & { preview: (id: string) => void; stale: boolean };

export function RowActions({ row, tools, compact }: { row: WorkItemListEntry; tools: RowTools; compact?: boolean }) {
  const name = row.reference || row.natural_key;
  const open = !isClosedRow(row);
  const busy = tools.stale || tools.busyIds.has(row.id);
  const mine = row.claimed_by === tools.identity?.user.id;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      {open && (row.claimed_by
        ? mine && <Button size="sm" disabled={busy} variant="ghost" onClick={() => tools.release(row)}>Release</Button>
        : tools.canClaim(row) && <Button size="sm" disabled={busy} variant="ghost" onClick={() => tools.claim(row)}><Hand className="h-3.5 w-3.5" />Claim</Button>)}
      <Button size={compact ? 'sm' : 'icon-sm'} variant="ghost" title="Preview" aria-label={`Preview ${name}`} onClick={() => tools.preview(row.id)}><Eye className="h-3.5 w-3.5" aria-hidden />{compact && 'Preview'}</Button>
      {open && tools.canResolve(row) && <Button size="sm" disabled={busy} variant="default" aria-label={`Mark ${name} done`} onClick={() => tools.done(row)}><Check className="h-3.5 w-3.5" aria-hidden />Done</Button>}
      {!compact && tools.canDelete(row) && <Button size="icon-sm" disabled={busy} variant="ghost" title="Delete (restorable for 30 days)" aria-label={`Delete ${name}`} onClick={() => tools.remove(row)}><Trash2 className="h-3.5 w-3.5" aria-hidden /></Button>}
    </span>
  );
}
