import { Check, ChevronDown, Eye, Hand, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { documentName } from '../../../shared/documentName';
import type { WorkItemListEntry } from '../../../shared/api/work';
import { cn } from '@/lib/utils';
import { AssignMenu } from './AssignMenu';
import { isClosedRow } from './queue';
import type { Queue } from './useQueue';

export type RowTools = Pick<Queue, 'identity' | 'claim' | 'release' | 'done' | 'canClaim' | 'canResolve' | 'canDelete' | 'remove' | 'busyIds' | 'canAssign' | 'assign'>
  & { preview: (id: string) => void; stale: boolean };

/**
 * Who holds a row. For someone who may put the work in another's hands it is also where they do it: the name opens the
 * people who can take it, and choosing one assigns the case, without opening it and without a form.
 */
export function Holder({ row, tools }: { row: WorkItemListEntry; tools: RowTools }) {
  const mine = row.claimed_by === tools.identity?.user.id;
  const holder = row.claimed_by ? (mine ? 'You' : [row.holder_rank, row.holder_name].filter(Boolean).join(' ') || 'Someone else') : 'Nobody';
  if (!tools.canAssign(row)) return <span className="block truncate px-1.5 text-ink-3" title={holder}>{holder}</span>;
  const name = documentName(row);
  return (
    <AssignMenu ids={[row.id]} heading={row.claimed_by ? 'Hand this to' : 'Assign this to'} disabled={tools.stale} busy={tools.busyIds.has(row.id)}
      onAssign={(person) => tools.assign([row], person)} onRelease={row.claimed_by ? () => { void tools.release(row); } : undefined}>
      <button type="button" aria-disabled={tools.busyIds.has(row.id) || undefined} aria-label={`Held by ${holder}. Assign ${name}`} title={`${holder}. Choose who takes it.`}
        className="flex w-full items-center justify-between gap-1 rounded-md border border-transparent px-1.5 py-1 text-left text-ink-2 hover:border-line-strong hover:bg-surface disabled:opacity-50 aria-disabled:opacity-70">
        <span className="truncate">{holder}</span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-60" aria-hidden />
      </button>
    </AssignMenu>
  );
}

export function RowActions({ row, tools, compact }: { row: WorkItemListEntry; tools: RowTools; compact?: boolean }) {
  const name = documentName(row);
  const open = !isClosedRow(row);
  // Rows of the page before are on their way out, so their buttons are disabled. A row at work keeps its buttons in reach,
  // with the focus one of them may have, and takes no press until it is done. No spinner: it would widen the button.
  const busy = tools.busyIds.has(row.id);
  const act = (move: (r: WorkItemListEntry) => unknown) => ({
    disabled: tools.stale, 'aria-disabled': busy || undefined, onClick: () => { if (!busy) void move(row); },
    className: 'aria-disabled:cursor-progress aria-disabled:opacity-70',
  });
  const mine = row.claimed_by === tools.identity?.user.id;
  return (
    // On one line in the grid, so every row's buttons sit in the same place; a phone's card wraps them.
    <span className={cn('inline-flex items-center justify-end gap-1', compact ? 'flex-wrap' : 'flex-nowrap')}>
      {open && (row.claimed_by
        ? mine && <Button size="sm" variant="ghost" {...act(tools.release)}>Release</Button>
        : tools.canClaim(row) && <Button size="sm" variant="ghost" {...act(tools.claim)}>{compact && <Hand className="h-3.5 w-3.5" />}Claim</Button>)}
      <Button size={compact ? 'sm' : 'icon-sm'} variant="ghost" title="Preview" aria-label={`Preview ${name}`} onClick={() => tools.preview(row.id)}><Eye className="h-3.5 w-3.5" aria-hidden />{compact && 'Preview'}</Button>
      {open && tools.canResolve(row) && <Button size="sm" variant="default" aria-label={`Mark ${name} done`} {...act(tools.done)}><Check className="h-3.5 w-3.5" aria-hidden />Done</Button>}
      {!compact && tools.canDelete(row) && <Button size="icon-sm" variant="ghost" title="Delete (restorable for 30 days)" aria-label={`Delete ${name}`} {...act(tools.remove)}><Trash2 className="h-3.5 w-3.5" aria-hidden /></Button>}
    </span>
  );
}
