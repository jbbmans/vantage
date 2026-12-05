import { DueText } from '@/components/common';
import { StageBadge } from '@/components/work';
import { formatDollarsExact } from '../../../shared/metrics';
import { cn } from '@/lib/utils';
import { isClosedRow, isOverdue, selectLabel } from './queue';
import type { Queue } from './useQueue';

export function QueueCards({ rows, selected, toggleSelected, openItem, identity }:
  Pick<Queue, 'rows' | 'selected' | 'toggleSelected' | 'openItem' | 'identity'>) {
  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.id} className={cn('flex rounded-lg border border-line bg-surface transition-colors hover:border-line-strong', selected.has(row.id) && 'border-accent bg-accent/5')}>
          <label className="flex min-h-11 min-w-11 cursor-pointer items-start justify-center pt-4">
            <input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleSelected(row.id)} aria-label={selectLabel(row)} />
          </label>
          <button type="button" onClick={() => openItem(row.id)} className="min-w-0 flex-1 rounded-r-lg p-3 pl-0 text-left">
            <span className="flex items-center justify-between gap-2">
              <span className="fig text-xs font-semibold text-ink-2">{row.reference || row.natural_key}</span>
              <StageBadge stage={row.stage || row.state} waiting={row.waiting_category} />
            </span>
            <span className="mt-1 block text-sm text-ink">{row.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
              {row.due_date && <span className={cn(isOverdue(row) && 'font-medium text-bad')}><DueText value={row.due_date} done={isClosedRow(row)} /></span>}
              {row.amount != null && <span className="fig">{formatDollarsExact(row.amount)}{row.amount_type ? ` ${row.amount_type}` : ''}</span>}
              {row.claimed_by && <span>{row.claimed_by === identity?.user.id ? 'You have this' : `${[row.holder_rank, row.holder_name].filter(Boolean).join(' ')} has this`}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
