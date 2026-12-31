import { useRef } from 'react';
import { Bookmark, ChevronDown, ClipboardCopy, Filter, Search, Trash2, UserRoundPlus, X } from 'lucide-react';
import { Button, Input, Select } from '@/components/ui/primitives';
import { BULK_WORK_LIMIT } from '../../../shared/bulkWork';
import { AssignMenu } from './AssignMenu';
import { DEFAULT_QUERY, PROCEDURE_FILTER, STATES, WHOSE_WORK, pillOn } from './queue';
import type { Queue } from './useQueue';

export function WhoseWork({ query, setQuery }: Pick<Queue, 'query' | 'setQuery'>) {
  return (
    <div className="scroll-x-quiet -mx-4 -mt-1 mb-2 flex items-center gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:mb-3 sm:mt-0 sm:flex-wrap sm:overflow-visible sm:p-0" role="group" aria-label="Whose work">
      {WHOSE_WORK.map(([key, label, patch]) => {
        const on = pillOn(query, patch);
        return <Button key={key} size="sm" variant={on ? 'primary' : 'default'} className="shrink-0" aria-pressed={on} onClick={() => setQuery((q) => ({ ...q, ...patch, offset: 0 }))}>{label}</Button>;
      })}
    </div>
  );
}

export function QueueToolbar({
  search, setSearch, showFilters, setShowFilters, views, activeView, applyView, setActiveViewId, identity, setDeletingView, setShareViewUnit, setSaveViewOpen,
}: Pick<Queue, 'search' | 'setSearch' | 'showFilters' | 'setShowFilters' | 'views' | 'setActiveViewId' | 'identity' | 'setDeletingView' | 'setShareViewUnit'
  | 'setSaveViewOpen'> & { activeView: NonNullable<Queue['views']['data']>[number] | null; applyView: (config: Record<string, unknown>) => void }) {
  return (
    <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
      <div className="relative min-w-[12rem] flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <Input aria-label="Search the queue" className="pl-8 pr-9" maxLength={200} placeholder="Document, title or $ amount" value={search} onChange={(e) => setSearch(e.target.value)} />
        {search && <Button size="icon-sm" variant="ghost" aria-label="Clear queue search" className="absolute right-1 top-1" onClick={() => setSearch('')}><X className="h-4 w-4" /></Button>}
      </div>
      <Button variant={showFilters ? 'primary' : 'default'} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}><Filter className="h-4 w-4" />Filter</Button>
      {views.data && views.data.length > 0 && (
        <Select
          aria-label="Saved views" className="w-44" value={activeView?.id ?? ''} placeholder="Saved views"
          onValueChange={(id) => { const v = views.data.find((x) => x.id === id); if (v) { applyView(v.config); setActiveViewId(v.id); } }}
          options={views.data.map((v) => ({ value: v.id, label: v.shared ? `${v.name} (shared)` : v.name }))}
        />
      )}
      {activeView && activeView.user_id === identity?.user.id && (
        <Button variant="ghost" size="sm" aria-label={`Delete the saved view “${activeView.name}”`} onClick={() => setDeletingView(true)}><Trash2 className="h-4 w-4" /></Button>
      )}
      <Button onClick={() => { setShareViewUnit(''); setSaveViewOpen(true); }}><Bookmark className="h-4 w-4" />Save this view</Button>
    </div>
  );
}

export function QueueFilters({ query, setQuery, identity, setSearch, setActiveViewId }:
  Pick<Queue, 'query' | 'setQuery' | 'identity' | 'setSearch' | 'setActiveViewId'>) {
  return (
    <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
      <Select aria-label="Stage" className="w-44" value={query.state || (query.active ? 'active' : '')}
        onValueChange={(v) => setQuery((q) => ({
          ...q, state: v === 'active' ? '' : v, active: v !== 'resolved' && v !== '', overdue: v !== 'resolved' && v !== '' && q.overdue, offset: 0,
        }))} options={STATES} />
      <Select
        aria-label="Who is holding it" className="w-44" value={query.claimed}
        onValueChange={(v) => setQuery((q) => ({ ...q, claimed: v, offset: 0 }))}
        options={[{ value: '', label: 'Anyone or nobody' }, { value: 'me', label: 'Held by me' }, { value: 'nobody', label: 'Nobody has it' }, { value: 'anyone', label: 'Someone has it' }]}
      />
      <Select aria-label="Procedure" className="w-40" value={query.procedure} onValueChange={(v) => setQuery((q) => ({ ...q, procedure: v, offset: 0 }))} options={PROCEDURE_FILTER} />
      {identity && identity.memberships.length > 0 && (
        <Select
          aria-label="Unit" className="w-44" value={query.unit_id}
          onValueChange={(v) => setQuery((q) => ({ ...q, unit_id: v, offset: 0 }))}
          options={[{ value: '', label: 'Every unit I am in' }, ...identity.memberships.map((m) => ({ value: m.unit_id, label: m.unit_short || m.unit_name }))]}
        />
      )}
      <Button variant="ghost" onClick={() => { setQuery(DEFAULT_QUERY); setSearch(''); setActiveViewId(null); }}>Clear</Button>
    </div>
  );
}

/**
 * How many rows are ticked, for a screen reader. Always on the page and empty while none is: a live region that arrives
 * with its words already in it, as the bar does, is not reliably read out.
 */
export function SelectionCount({ count }: { count: number }) {
  return <p role="status" aria-live="polite" className="sr-only">{count === 0 ? '' : count === 1 ? 'One row is selected.' : `${count} rows are selected.`}</p>;
}

/**
 * What can be done with the ticked rows. Beside the queue as cards (below 1024 pixels), which is as long as the page, it is
 * one row that stays under the page's header, the buttons in a strip that scrolls sideways with Clear in sight after it.
 * Above the table, which scrolls in a box of its own, it stands still. keepFocusClear (src/lib/keyboard.ts) finds it by
 * data-selection-bar, and so does the page's scroll padding (src/styles/index.css).
 */
export function SelectionBar({ selected, rows, setBulkItems, setBulkOpen, copySelection, setSelected, onDelete, canAssign, assign }:
  Pick<Queue, 'selected' | 'rows' | 'setBulkItems' | 'setBulkOpen' | 'copySelection' | 'setSelected' | 'canAssign' | 'assign'> & { onDelete?: () => void }) {
  const chosen = rows.filter((row) => selected.has(row.id));
  const bar = useRef<HTMLDivElement>(null);
  // Assigning the selection in two clicks: offered when every chosen case is one the reader may assign.
  const assignable = chosen.length > 0 && chosen.length <= BULK_WORK_LIMIT && chosen.every((row) => canAssign(row));
  return (
    <div ref={bar} data-selection-bar="" tabIndex={-1} role="region" aria-label="Selected rows"
      className="card mb-3 flex flex-wrap items-center gap-2 p-3 max-lg:sticky max-lg:top-[60px] max-lg:z-20 max-lg:-mx-4 max-lg:rounded-none max-lg:px-4 max-lg:py-1 max-lg:shadow-[0_1px_0_rgb(var(--line)),0_-1px_0_rgb(var(--line))] max-lg:focus-visible:-outline-offset-2 sm:max-lg:-mx-6 sm:max-lg:px-6">
      <span className="shrink-0 text-sm font-medium text-ink">{selected.size} selected</span>
      {/* Its padding is the room a focus ring takes, which a box that scrolls cuts off. */}
      <div className="scroll-x-quiet flex min-w-0 flex-1 items-center gap-2 overflow-x-auto p-1 lg:contents">
        {assignable && (
          <AssignMenu ids={chosen.map((row) => row.id)} heading={`Assign ${chosen.length === 1 ? 'this document' : `these ${chosen.length} documents`} to`} onAssign={(person) => assign(chosen, person, true)}>
            {/* Without its picture on the narrowest phones, so that the start of the next button says there is more. */}
            <Button variant="primary"><UserRoundPlus className="h-4 w-4 max-[359px]:hidden" aria-hidden />Assign to<ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden /></Button>
          </AssignMenu>
        )}
        <Button variant={assignable ? 'default' : 'primary'} onClick={() => { setBulkItems(chosen.map(({ id, version, reference, title }) => ({ id, version, reference, title }))); setBulkOpen(true); }} disabled={selected.size > BULK_WORK_LIMIT}>Update selected</Button>
        <Button onClick={copySelection}><ClipboardCopy className="h-4 w-4" />Copy</Button>
        {onDelete && <Button variant="danger" onClick={onDelete}><Trash2 className="h-4 w-4" />Delete selected</Button>}
      </div>
      <Button variant="ghost" className="max-lg:px-2.5" onClick={() => setSelected(new Set())}><X className="h-4 w-4" /><span className="max-lg:sr-only">Clear</span></Button>
      {selected.size > BULK_WORK_LIMIT && (<>
        <p className="text-xs text-ink-2">Select up to {BULK_WORK_LIMIT} documents to update together.</p>
        {/* The heading's box ticks a page of up to 200, which Copy takes whole. This brings it to what one change takes, in the
            list's order, and then goes away, so focus moves to the bar rather than falling to the page. */}
        <Button size="sm" onClick={() => { setSelected(new Set(chosen.slice(0, BULK_WORK_LIMIT).map((row) => row.id))); bar.current?.focus(); }}>Keep the first {BULK_WORK_LIMIT}</Button>
      </>)}
    </div>
  );
}
