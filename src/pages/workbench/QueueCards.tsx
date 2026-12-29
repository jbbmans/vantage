import { Badge } from '@/components/ui/primitives';
import { DueText } from '@/components/common';
import { StageBadge } from '@/components/work';
import { documentNumber } from '../../../shared/documentName';
import { formatDollarsExact } from '../../../shared/metrics';
import { PROCEDURES } from '../../../shared/procedures';
import { onePress } from '@/lib/keyboard';
import { cn } from '@/lib/utils';
import { isClosedRow, isOverdue, selectLabel } from './queue';
import { RowActions, type RowTools } from './RowActions';
import type { Queue } from './useQueue';

export function QueueCards({ rows, selected, toggleSelected, openItem, identity, tools }:
  Pick<Queue, 'rows' | 'selected' | 'toggleSelected' | 'openItem' | 'identity'> & { tools: RowTools }) {
  return (
    <ul aria-label="Work queue cards" aria-busy={tools.stale} inert={tools.stale} onKeyDown={(e) => { onePress(e); }} className="space-y-2">
      {rows.map((row, index) => (
        <li key={row.id} data-queue-row={row.id} className={cn('flex flex-wrap rounded-lg border border-line bg-surface transition-colors hover:border-line-strong', selected.has(row.id) && 'border-accent bg-accent/5')}>
          <label className="flex min-h-11 min-w-11 cursor-pointer items-start justify-center pt-4">
            <input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleSelected(row.id)} aria-label={selectLabel(row)} />
          </label>
          <button type="button" data-queue-index={index} onClick={() => openItem(row.id)} className="min-w-0 flex-1 rounded-r-lg p-3 pl-0 text-left">
            <span className="flex items-center justify-between gap-2">
              <span className="fig min-w-0 break-all text-xs font-semibold text-ink-2">{documentNumber(row)}</span>
              <StageBadge stage={row.stage || row.state} waiting={row.waiting_category} />
            </span>
            <span className="mt-1 block break-words text-sm text-ink">{row.title}</span>
            {/* The tags the table puts beside the title, on a line of their own: a phone reads the same facts about a document. */}
            <span className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
              {row.procedure_key && PROCEDURES[row.procedure_key] && <Badge tone="accent">{PROCEDURES[row.procedure_key].short}</Badge>}
              {!row.procedure_key && row.diagnosis?.issue && <Badge title={row.diagnosis.headline}>Reads as {row.diagnosis.issue}</Badge>}
              {row.source_changed_at && <Badge tone="warn">Source changed</Badge>}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
              {row.due_date && <span className={cn(isOverdue(row) && 'font-medium text-bad')}><DueText value={row.due_date} done={isClosedRow(row)} /></span>}
              {row.amount != null && <span className="fig">{formatDollarsExact(row.amount)}{row.amount_type ? ` ${row.amount_type}` : ''}</span>}
              {row.claimed_by && <span>{row.claimed_by === identity?.user.id ? 'You have this' : `${[row.holder_rank, row.holder_name].filter(Boolean).join(' ')} has this`}</span>}
            </span>
          </button>
          <div className="flex w-full justify-end border-t border-line px-2 py-1">
            <RowActions row={row} tools={tools} compact />
          </div>
        </li>
      ))}
    </ul>
  );
}
