import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Eye, Hand, Trash2 } from 'lucide-react';
import { Button, Badge } from '@/components/ui/primitives';
import { DateText, dueIn } from '@/components/common';
import { StageBadge } from '@/components/work';
import type { WorkItemListEntry } from '../../../shared/api/work';
import { formatDollarsExact, formatNumber, NO_VALUE } from '../../../shared/metrics';
import { cn } from '@/lib/utils';
import { PROCEDURES } from '../../../shared/procedures';
import { COLUMNS, ROW_HEIGHT, isClosedRow, isOverdue, selectLabel } from './queue';
import type { Queue } from './useQueue';

export function QueueTable({
  scroller, head, prevPage, nextPage, list, onRowsKey, setScrollTop, total, query, setQuery, sortBy, first, windowed, below, cursor, selected, identity,
  setCursorAt, openItem, toggleSelected, release, claim, done, canDelete, remove, rows, keysOn, paging, setPaging, preview,
}: Pick<Queue, 'scroller' | 'head' | 'prevPage' | 'nextPage' | 'list' | 'onRowsKey' | 'setScrollTop' | 'total' | 'query' | 'setQuery' | 'sortBy' | 'cursor'
  | 'selected' | 'identity' | 'setCursorAt' | 'openItem' | 'toggleSelected' | 'release' | 'claim' | 'done' | 'canDelete' | 'remove' | 'rows' | 'keysOn' | 'paging' | 'setPaging'>
  & { first: number; windowed: WorkItemListEntry[]; below: number; preview?: (id: string) => void }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <div ref={scroller} role="region" aria-label="Work queue rows" tabIndex={0} aria-busy={list.isPlaceholderData || undefined}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} onKeyDown={onRowsKey}
        className="max-h-[60vh] overflow-y-auto [scroll-padding-top:2.5rem]">
        <table className={cn('w-full table-fixed border-collapse text-sm transition-opacity', list.isPlaceholderData && 'opacity-60')} aria-rowcount={total + 1}>
          <caption className="sr-only">Work queue</caption>
          <thead ref={head} className="sticky top-0 z-10 bg-surface-2">
            <tr aria-rowindex={1}>
              <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Select work</span></th>
              {COLUMNS.map((c) => {
                const sorted = query.sort === c.key;
                return (
                  <th key={c.key} scope="col" className={cn('px-3 py-2 text-left text-xs font-semibold text-ink-2', c.width)}
                    aria-sort={c.key === 'claimed' ? undefined : sorted ? (query.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    {c.key === 'claimed' ? c.label : (
                      <button type="button" onClick={() => sortBy(c.key)} className="inline-flex items-center gap-1 hover:text-ink" aria-label={`Sort by ${c.label}`}>
                        {c.label}
                        {sorted && (query.direction === 'asc' ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)}
                      </button>
                    )}
                  </th>
                );
              })}
              <th scope="col" className="w-56 px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {first > 0 && <tr aria-hidden="true" style={{ height: first * ROW_HEIGHT }}><td colSpan={COLUMNS.length + 2} className="p-0" /></tr>}
            {windowed.map((row, i) => {
              const index = first + i;
              const isCursor = index === cursor;
              const isSelected = selected.has(row.id);
              const mine = row.claimed_by === identity?.user.id;
              return (
                <tr
                  key={row.id}
                  data-index={index}
                  aria-rowindex={query.offset + index + 2}
                  style={{ height: ROW_HEIGHT }}
                  // Focus on any of the row's controls puts the cursor on it, so the keys act on the row in focus.
                  onFocus={() => { if (!isCursor) setCursorAt({ id: row.id, index }); }}
                  onClick={(e) => { if ((e.target as HTMLElement).closest('a[href], button, input, label')) return; setCursorAt({ id: row.id, index }); openItem(row.id); }}
                  className={cn('cursor-pointer border-b border-line transition-colors', isSelected && 'bg-accent/5', isCursor && 'outline outline-2 -outline-offset-2 outline-accent', !isSelected && 'hover:bg-surface-2')}
                >
                  <td className="w-10 px-3" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={isSelected} onChange={() => toggleSelected(row.id)} aria-label={selectLabel(row)} />
                  </td>
                  <td className="fig w-36 px-3 text-xs font-semibold text-ink-2">
                    {/* A link a keyboard reaches with Tab, and a screen reader lists, opens the case; the row's click is for a mouse. */}
                    <Link to={`/work/items/${row.id}`} className="block truncate rounded-sm hover:text-ink hover:underline">{row.reference || row.natural_key}</Link>
                  </td>
                  <td className="px-3 text-ink" title={row.diagnosis ? `${row.title}\n${row.diagnosis.headline}` : row.title}>
                    {/* Two lines, not one: rows of the same report differ at the end of the title, which a single line cut off. */}
                    <span className="line-clamp-2 text-[13px] leading-snug">
                      {row.procedure_key && PROCEDURES[row.procedure_key] && <Badge tone="accent" className="mr-2">{PROCEDURES[row.procedure_key].short}</Badge>}
                      {/* The case diagnoser's reading of a case no procedure is applied to yet (ADR-0022): a lead, not a label. */}
                      {!row.procedure_key && row.diagnosis?.issue && <Badge className="mr-2" title={row.diagnosis.headline}>Reads as {row.diagnosis.issue}</Badge>}
                      {row.title}
                      {row.source_changed_at && <Badge tone="warn" className="ml-2">Source changed</Badge>}
                    </span>
                  </td>
                  <td className="w-40 truncate px-3"><StageBadge stage={row.stage || row.state} waiting={row.waiting_category} /></td>
                  <td className={cn('w-28 px-3 text-xs', isOverdue(row) ? 'font-medium text-bad' : 'text-ink-3')}>
                    <DateText value={row.due_date} fallback={NO_VALUE} />{(() => { const near = dueIn(row.due_date, isClosedRow(row)); return near ? <span className={cn('block whitespace-nowrap text-2xs', near.days >= 0 && near.days <= 1 && 'font-medium text-warn')}>{near.words}</span> : null; })()}
                  </td>
                  <td className="fig w-28 px-3 text-right text-xs">{row.amount == null ? '' : formatDollarsExact(row.amount)}</td>
                  <td className="w-32 truncate px-3 text-xs text-ink-3">{row.claimed_by ? (mine ? 'You' : [row.holder_rank, row.holder_name].filter(Boolean).join(' ') || 'Someone else') : 'Nobody'}</td>
                  <td className="w-56 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <span className="inline-flex items-center justify-end gap-1">
                      {row.claimed_by
                        ? (mine && !isClosedRow(row) ? <Button size="sm" variant="ghost" onClick={() => release(row)}>Release</Button> : null)
                        : ['resolved', 'not_applicable'].includes(row.state) ? null
                        : <Button size="sm" variant="ghost" onClick={() => claim(row)}><Hand className="h-3.5 w-3.5" />Claim</Button>}
                      {preview && <Button size="sm" variant="ghost" title="Preview" aria-label={`Preview ${row.reference || row.natural_key}`} onClick={() => preview(row.id)}><Eye className="h-3.5 w-3.5" aria-hidden /></Button>}
                      {!isClosedRow(row) && <Button size="sm" variant="default" aria-label={`Mark ${row.reference || row.natural_key} done`} onClick={() => done(row)}><Check className="h-3.5 w-3.5" aria-hidden />Done</Button>}
                      {canDelete(row) && <Button size="sm" variant="ghost" title="Delete (restorable for 30 days)" aria-label={`Delete ${row.reference || row.natural_key}`} onClick={() => remove(row)}><Trash2 className="h-3.5 w-3.5" aria-hidden /></Button>}
                    </span>
                  </td>
                </tr>
              );
            })}
            {below > 0 && <tr aria-hidden="true" style={{ height: below * ROW_HEIGHT }}><td colSpan={COLUMNS.length + 2} className="p-0" /></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-ink-3">
        <span>
          Showing {rows.length ? query.offset + 1 : 0} to {query.offset + rows.length} of {formatNumber(total)}.
          {keysOn && <span className="ml-2 hidden lg:inline">In the rows, j and k move, space selects, Enter opens, c claims.</span>}
        </span>
        <span className="flex items-center gap-2">
          <Button ref={prevPage} size="sm" variant="ghost" disabled={!list.isPlaceholderData && query.offset === 0} loading={list.isPlaceholderData && paging === 'prev'}
            onClick={() => { setPaging('prev'); setQuery((q) => ({ ...q, offset: Math.max(0, q.offset - q.limit) })); }}>Previous</Button>
          <Button ref={nextPage} size="sm" variant="ghost" disabled={!list.isPlaceholderData && query.offset + rows.length >= total} loading={list.isPlaceholderData && paging === 'next'}
            onClick={() => { setPaging('next'); setQuery((q) => ({ ...q, offset: q.offset + q.limit })); }}>Next</Button>
        </span>
      </div>
    </div>
  );
}
