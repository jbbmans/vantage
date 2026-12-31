import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { DateText, dueIn } from '@/components/common';
import { StageBadge } from '@/components/work';
import { documentName, documentNumber } from '../../../shared/documentName';
import type { WorkItemListEntry } from '../../../shared/api/work';
import { formatDollarsExact, NO_VALUE } from '../../../shared/metrics';
import { cn } from '@/lib/utils';
import { PROCEDURES } from '../../../shared/procedures';
import { COLUMNS, isClosedRow, isOverdue, selectLabel } from './queue';
import { Holder, RowActions, type RowTools } from './RowActions';
import type { Queue } from './useQueue';

/**
 * Ticks every row on the page, or clears them: the quick way to copy a page out, or to hand a page of work to one person.
 * Its name does not begin with "Select", which is how each row's own box is named.
 */
function PageCheckbox({ rows, selected, toggleSelected }: { rows: WorkItemListEntry[]; selected: Set<string>; toggleSelected: (id: string) => void }) {
  const chosen = rows.filter((r) => selected.has(r.id)).length;
  const all = rows.length > 0 && chosen === rows.length;
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = chosen > 0 && !all; }, [chosen, all]);
  return (
    <input ref={box} type="checkbox" checked={all} disabled={!rows.length} aria-label="Every row on this page" title={all ? 'Clear every row on this page' : 'Select every row on this page'}
      // With all of them ticked the click clears them; otherwise it ticks the ones that are not.
      onChange={() => { for (const r of rows) if (selected.has(r.id) === all) toggleSelected(r.id); }} />
  );
}

/**
 * The buttons of a row stay at the right edge of the list where the list is narrower than its rows (from 1024 to about
 * 1350 pixels beside the menu), and the other columns pass under them. data-pinned tells keepFocusClear of it
 * (src/lib/keyboard.ts). The line at their left edge is a box of its own: a border of a collapsed table scrolls away with
 * the columns, and a shadow is not drawn in one.
 */
const PINNED = 'sticky right-0 before:absolute before:-inset-y-[0.5px] before:-left-px before:w-px before:bg-line';

export function QueueTable({
  scroller, head, list, onRowsKey, setScrollTop, total, query, sortBy, first, windowed, below, cursor, selected,
  setCursorAt, openItem, toggleSelected, tools, keysOn, compact, rowHeight,
}: Pick<Queue, 'scroller' | 'head' | 'list' | 'onRowsKey' | 'setScrollTop' | 'total' | 'query' | 'sortBy' | 'cursor'
  | 'selected' | 'setCursorAt' | 'openItem' | 'toggleSelected' | 'keysOn' | 'compact' | 'rowHeight'>
  & { first: number; windowed: WorkItemListEntry[]; below: number; tools: RowTools }) {
  // A compact row is one line: the title is cut to one, the days-left line under the due date is left out, and the words
  // under a document's number that say its sheet changed are a mark in front of its title.
  return (
    <div className="relative overflow-hidden rounded-lg border border-line bg-surface">
      <div ref={scroller} role="region" aria-label="Work queue rows" tabIndex={0} aria-busy={list.isPlaceholderData || undefined}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} onKeyDown={onRowsKey}
        // As tall as the window allows once the page is scrolled to it, so a short laptop screen shows every row it has room for.
        className="peer group/rows max-h-[max(60vh,calc(100dvh-10rem))] overflow-auto [scroll-padding-top:2.5rem]">
        <table className={cn('w-full min-w-[65rem] table-fixed border-collapse text-sm transition-opacity', list.isPlaceholderData && 'opacity-60')} aria-rowcount={total + 1}>
          <caption className="sr-only">Work queue</caption>
          <thead ref={head} className="sticky top-0 z-10 bg-surface-2">
            <tr aria-rowindex={1}>
              <th scope="col" className="w-9 px-2.5 py-2"><span className="sr-only">Select work</span><PageCheckbox rows={list.data?.items ?? []} selected={selected} toggleSelected={toggleSelected} /></th>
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
              <th scope="col" data-pinned="" className={cn('w-[13.5rem] bg-surface-2 px-2 py-2', PINNED)}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody inert={tools.stale}>
            {first > 0 && <tr aria-hidden="true" style={{ height: first * rowHeight }}><td colSpan={COLUMNS.length + 2} className="p-0" /></tr>}
            {windowed.map((row, i) => {
              const index = first + i;
              const isCursor = index === cursor;
              const isSelected = selected.has(row.id);
              return (
                <tr
                  key={row.id}
                  data-index={index}
                  data-queue-row={row.id}
                  aria-rowindex={query.offset + index + 2}
                  style={{ height: rowHeight }}
                  // Focus on any of the row's controls puts the cursor on it, so the keys act on the row in focus.
                  onFocus={() => { if (!isCursor) setCursorAt({ id: row.id, index }); }}
                  onClick={(e) => { if ((e.target as HTMLElement).closest('a[href], button, input, label')) return; setCursorAt({ id: row.id, index }); openItem(row.id); }}
                  // The row the keys act on is outlined while they act, which is with the focus in the rows. The style is written out
                  // because the class merger takes Tailwind's plain "outline" for a width and drops it before "outline-2".
                  className={cn('group/row cursor-pointer border-b border-line transition-colors', isSelected && 'bg-accent/5', !isSelected && 'hover:bg-surface-2',
                    keysOn && isCursor && 'outline-2 -outline-offset-2 outline-accent group-focus-within/rows:[outline-style:solid]')}
                >
                  <td className="p-0" onClick={(e) => e.stopPropagation()}>
                    {/* The whole cell answers the click, not only the 16px box (WCAG 2.5.8). The row's line takes a pixel of a
                        compact row, so filling all of it made every row after the first a pixel taller than the list counts on. */}
                    <label className="tick-area" style={{ minWidth: 0, ...(compact ? { minHeight: rowHeight - 1 } : {}) }}><input type="checkbox" checked={isSelected} onChange={() => toggleSelected(row.id)} aria-label={selectLabel(row)} /></label>
                  </td>
                  <td className="fig pl-3 pr-1 text-xs font-semibold text-ink-2">
                    {/* A link a keyboard reaches with Tab, and a screen reader lists, opens the case; the row's click is for a mouse. */}
                    <Link data-queue-index={index} title={documentName(row)} to={`/work/items/${row.id}`}
                      onClick={(e) => {
                        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                        e.preventDefault(); openItem(row.id);
                      }} className={cn(compact ? 'line-clamp-1' : 'line-clamp-2', row.source_changed_at && !compact && 'leading-tight', 'rounded-sm [overflow-wrap:anywhere] hover:text-ink hover:underline')}>{documentNumber(row) ?? <>No number<span className="sr-only">, {row.title}</span></>}</Link>
                    {/* Not after the title, where a title of two lines cut it off. Set close, so that a number of two lines and this fit the row. */}
                    {row.source_changed_at && !compact && <span className="block whitespace-nowrap text-2xs font-medium leading-none text-warn">Source changed</span>}
                  </td>
                  <td className="px-3 text-ink" title={row.diagnosis ? `${row.title}\n${row.diagnosis.headline}` : row.title}>
                    {/* Two lines, not one: rows of the same report differ at the end of the title, which a single line cut off. */}
                    <span className={cn(compact ? 'line-clamp-1' : 'line-clamp-2', 'text-[0.8125rem] leading-snug')}>
                      {row.source_changed_at && compact && <span title="Source changed" className="mr-1.5 text-warn"><RefreshCw className="inline h-3.5 w-3.5" aria-hidden /><span className="sr-only">Source changed. </span></span>}
                      {row.procedure_key && PROCEDURES[row.procedure_key] && <Badge tone="accent" className="mr-2">{PROCEDURES[row.procedure_key].short}</Badge>}
                      {/* The case diagnoser's reading of a case no procedure is applied to yet (ADR-0022): a lead, not a label. */}
                      {!row.procedure_key && row.diagnosis?.issue && <Badge className="mr-2" title={row.diagnosis.headline}>Reads as {row.diagnosis.issue}</Badge>}
                      {row.title}
                    </span>
                  </td>
                  <td className="truncate px-3"><StageBadge stage={row.stage || row.state} waiting={row.waiting_category} /></td>
                  <td className={cn('px-3 text-xs', isOverdue(row) ? 'font-medium text-bad' : 'text-ink-3')}>
                    <DateText value={row.due_date} fallback={NO_VALUE} />{(() => { const near = dueIn(row.due_date, isClosedRow(row)); return near ? <span className={cn(compact ? 'sr-only' : 'block whitespace-nowrap text-2xs', near.days >= 0 && near.days <= 1 && 'font-medium text-warn')}>{near.words}</span> : null; })()}
                  </td>
                  {/* An amount of eight figures and a sign takes two lines, which are set close in a compact row so that both fit it. */}
                  <td className={cn('fig break-all px-2 text-right text-xs', compact && 'leading-[1.15]')}>{row.amount == null ? '' : formatDollarsExact(row.amount)}</td>
                  {/* A click on the name, or in its menu, is not a click on the row: it must not open the case. */}
                  <td className="px-1.5 text-xs" onClick={(e) => e.stopPropagation()}><Holder row={row} tools={tools} /></td>
                  {/* It has the row's colour on a ground of its own, so that nothing shows through, and the part of the row's
                      outline that it would cover: the whole of it but the left side. */}
                  <td data-pinned="" onClick={(e) => e.stopPropagation()} className={cn('bg-surface px-2 text-right transition-colors', PINNED,
                    isSelected ? 'bg-[image:linear-gradient(rgb(var(--accent)/0.05),rgb(var(--accent)/0.05))]' : 'group-hover/row:bg-surface-2',
                    keysOn && isCursor && "after:pointer-events-none after:absolute after:-inset-y-[0.5px] after:-left-[3px] after:right-0 after:outline-2 after:-outline-offset-2 after:outline-accent after:[clip-path:inset(0_0_0_2px)] group-focus-within/rows:after:[outline-style:solid]")}>
                    <RowActions row={row} tools={tools} />
                  </td>
                </tr>
              );
            })}
            {below > 0 && <tr aria-hidden="true" style={{ height: below * rowHeight }}><td colSpan={COLUMNS.length + 2} className="p-0" /></tr>}
          </tbody>
        </table>
      </div>
      {/* The list's own focus ring runs under its heading and the pinned buttons: this is the same ring, over them. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 z-20 outline-2 -outline-offset-2 outline-accent peer-focus-visible:[outline-style:solid]" />
    </div>
  );
}
