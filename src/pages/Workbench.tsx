import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { History, Inbox, Mail, RefreshCw, Trash2, Upload } from 'lucide-react';
import { Button, Input, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { PageShell } from '@/components/common';
import { QueueImport } from './workbench/QueueImport';
import BulkWorkDialog from '@/components/BulkWorkDialog';
import { useItemThreadCount, useItemThreads, useThreadChoices, invalidateCorrespondence } from '@/lib/queries';
import { ITEM_THREADS_SHOWN, THREADS_COUNTED } from '../../shared/api/correspondence';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatNumber } from '../../shared/metrics';
import { cn } from '@/lib/utils';
import { track } from '@/lib/telemetry';
import { useModulesOff } from '@/lib/useNav';
import { DEFAULT_QUERY, WINDOW_OVERSCAN, needsFilterRow, type Query } from './workbench/queue';
import { useQueueQuery, useQueueRows } from './workbench/useQueue';
import { QueueFilters, QueueToolbar, SelectionBar, SelectionCount, WhoseWork } from './workbench/QueueControls';
import { QueueCards } from './workbench/QueueCards';
import { QueryFailure } from '@/components/QueryFailure';
import { QueuePager } from './workbench/QueuePager';
import { QueueTable } from './workbench/QueueTable';
import { SaveViewDialog } from './workbench/SaveViewDialog';
import { DeletedDialog } from './workbench/DeletedDialog';
import { ClearQueueDialog } from './workbench/ClearQueueDialog';
import { QueuePreview } from './workbench/QueuePreview';

export default function Workbench({ embedded }: { embedded?: boolean } = {}) {
  const queue = useQueueQuery();
  const {
    toast, qc, identity, query, setQuery, search, setSearch, openItem, importing, setImporting, saveViewOpen, setSaveViewOpen, bulkOpen, setBulkOpen, bulkItems,
    setBulkItems, savingView, setSavingView, shareViewUnit, setShareViewUnit, viewName, setViewName, activeViewId, setActiveViewId, deletingView, setDeletingView,
    showFilters, setShowFilters, keysOn, wide, list, views, rows, total, held,
  } = queue;
  const {
    selected, setSelected, setCursorAt, scroller, head, emptyCard, prevPage, nextPage, paging, setPaging, scrollTop, setScrollTop, viewportHeight, cursor, refresh, sortBy,
    toggleSelected, copySelection, claim, release, done, canClaim, canResolve, busyIds, canDelete, remove, removeMany, onRowsKey, canAssign, assign,
  } = useQueueRows(queue);
  // Deleting: one row, the selection, or every case in the queue, each restorable from Deleted for 30 days.
  const [deletedOpen, setDeletedOpen] = useState(false);
  // A case looked at from the list, in a side panel, without leaving the queue.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const stale = list.isPlaceholderData || search !== query.q;
  const tools = { identity, claim, release, done, canClaim, canResolve, canDelete, remove, busyIds, canAssign, assign, preview: setPreviewId, stale };
  const filtered = Boolean(query.q || query.state || query.claimed || query.unit_id || query.overdue || query.procedure || !query.active);
  const emptyTitle = filtered ? 'Nothing matches this view' : 'No active work';
  const canClear = !filtered && !stale && !list.isError && !selected.size && rows.some((row) => canDelete(row));

  const { rowHeight, compact, setCompact } = queue;
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - WINDOW_OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + WINDOW_OVERSCAN * 2;
  const windowed = rows.slice(first, first + visibleCount);
  const below = Math.max(0, rows.length - first - windowed.length);

  const applyView = (config: Record<string, unknown>) => {
    const next = { ...DEFAULT_QUERY, ...config } as Query;
    setQuery(next);
    setSearch(next.q);
    // What the pills cannot say is on shows only in the Filter row. The row opens for it, and never closes on anyone.
    if (needsFilterRow(next)) setShowFilters(true);
  };
  // A view stays selected only while the queue still shows it; once anything changes, picking it again reapplies it.
  const showing = (config: Record<string, unknown>) => {
    const v = { ...DEFAULT_QUERY, ...config } as Query;
    return v.q === search.trim() && (['state', 'active', 'claimed', 'sort', 'direction', 'unit_id', 'procedure', 'overdue'] as const).every((k) => v[k] === query[k]);
  };
  const activeView = views.data?.find((v) => v.id === activeViewId && showing(v.config)) ?? null;
  const deleteActiveView = async () => {
    if (!activeView) return;
    try {
      await api.deleteWorkView(activeView.id);
      toast.success(`Deleted the view “${activeView.name}”.`);
      setActiveViewId((id) => (id === activeView.id ? null : id));
      qc.invalidateQueries({ queryKey: ['work-views'] });
    } catch (e) { toast.error(api.errorText(e)); }
  };

  const saveCurrentView = async () => {
    if (savingView) return;
    setSavingView(true);
    try {
      // The search box reaches the query a beat after typing stops; the view keeps what the box says now.
      const q = search.trim();
      const saved = await api.saveWorkView({ name: viewName, shared: Boolean(shareViewUnit), unit_id: shareViewUnit || null, config: { state: query.state, active: query.active, claimed: query.claimed, q, sort: query.sort, direction: query.direction, unit_id: query.unit_id, procedure: query.procedure, overdue: query.overdue } });
      track('work.view_saved', { filters: [query.state, query.claimed, q, query.unit_id, query.procedure].filter(Boolean).length });
      toast.success('View saved.');
      setSaveViewOpen(false); setViewName(''); setShareViewUnit('');
      setActiveViewId(saved?.id ?? null);
      qc.invalidateQueries({ queryKey: ['work-views'] });
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setSavingView(false); }
  };

  // Counted by the server across every case the filters find, not only the page on screen.
  const heldByMe = held;

  return (
    <PageShell
      embedded={embedded}
      eyebrow="Work"
      title="Queue"
      lede={list.isError ? 'The queue could not be refreshed.' : list.isPending ? 'Loading the queue.' : total ? `${formatNumber(total)} ${total === 1 ? 'document' : 'documents'} in this view. ${heldByMe ? `You hold ${formatNumber(heldByMe)}.` : 'You hold none of them. Claim a document to take it, then open it to work it.'}` : 'Nothing in this view.'}
      actions={<>
        <Button onClick={() => setImporting(true)} data-tutorial="import-work"><Upload className="h-4 w-4" />Import work</Button>
        <Button onClick={refresh} aria-label="Refresh the queue"><RefreshCw className={cn('h-4 w-4', list.isFetching && 'animate-spin')} />Refresh</Button>
        <Button variant="ghost" onClick={() => setDeletedOpen(true)}><History className="h-4 w-4" />Deleted</Button>
        {canClear && <Button variant="danger" onClick={() => setClearing(true)}><Trash2 className="h-4 w-4" />Clear queue</Button>}
      </>}
    >


      {/* One row that scrolls sideways on a phone, rather than two rows of pills before the first case. */}
      <WhoseWork query={query} setQuery={setQuery} />

      <QueueToolbar search={search} setSearch={setSearch} showFilters={showFilters} setShowFilters={setShowFilters} views={views} activeView={activeView}
        applyView={applyView} setActiveViewId={setActiveViewId} identity={identity} setDeletingView={setDeletingView} setShareViewUnit={setShareViewUnit}
        setSaveViewOpen={setSaveViewOpen} />

      {showFilters && <QueueFilters query={query} setQuery={setQuery} identity={identity} setSearch={setSearch} setActiveViewId={setActiveViewId} />}

      <SelectionCount count={selected.size} />
      {!stale && !list.isError && selected.size > 0 && (
        <SelectionBar selected={selected} rows={rows} setBulkItems={setBulkItems} setBulkOpen={setBulkOpen} copySelection={copySelection} canAssign={canAssign} assign={assign}
          setSelected={setSelected} onDelete={rows.some((row) => selected.has(row.id) && canDelete(row)) ? () => removeMany([...selected]) : undefined} />
      )}

      {list.isPending ? (
        <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-11" />)}</div>
      ) : list.isError ? (
        <QueryFailure what="The queue" error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <div ref={emptyCard} tabIndex={-1} role="group" aria-label={emptyTitle} className="card outline-none">
          <EmptyState
            icon={Inbox}
            title={emptyTitle}
            description={filtered ? 'Clear the filters, or widen them.' : 'Choose Done to find closed documents, or import your spreadsheet to add work.'}
            action={filtered
              ? <Button onClick={() => { setQuery(DEFAULT_QUERY); setSearch(''); setActiveViewId(null); }}>Clear the filters</Button>
              : <Button variant="primary" onClick={() => setImporting(true)} data-tutorial="import-work"><Upload className="h-4 w-4" />Import work</Button>}
          />
        </div>
      ) : (
        <>
          {/* Phone: cards. A data grid at this width is a grid nobody can read. */}
          {!wide && <QueueCards rows={rows} selected={selected} toggleSelected={toggleSelected} openItem={openItem} identity={identity} tools={tools} />}

          {/* Desktop: one table, its header held at the top while the rows scroll beneath it, so every cell is read with its
              column. Only the rows in view are drawn; a spacer row above and below stands for the rest. */}
          {wide && (
            <QueueTable scroller={scroller} head={head} list={list} onRowsKey={onRowsKey} setScrollTop={setScrollTop}
              total={total} query={query} sortBy={sortBy} first={first} windowed={windowed} below={below} cursor={cursor} selected={selected}
              setCursorAt={setCursorAt} openItem={openItem} toggleSelected={toggleSelected} tools={tools} keysOn={keysOn} compact={compact} rowHeight={rowHeight} />
          )}
          {wide && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-ink-2">
              <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />Compact rows: one line each, more rows on the screen
            </label>
          )}
          <QueuePager prevPage={prevPage} nextPage={nextPage} list={list} query={query} setQuery={setQuery} rows={rows} total={total}
            keysOn={keysOn} paging={paging} setPaging={setPaging} />
        </>
      )}

      <QueueImport importing={importing} setImporting={setImporting} refresh={refresh} />
      {bulkOpen && <BulkWorkDialog items={bulkItems} onClose={() => setBulkOpen(false)} onApplied={(result) => {
        setSelected(new Set(result.results.filter((row) => !row.ok).map((row) => row.id)));
        refresh();
      }} />}

      <ConfirmDialog
        open={deletingView} onOpenChange={setDeletingView}
        title="Delete this saved view?" body={activeView ? `“${activeView.name}” goes from your saved views${activeView.shared ? ' and from everyone it was shared with' : ''}. The work in it is not touched.` : ''}
        onConfirm={deleteActiveView}
      />

      {clearing && <ClearQueueDialog onClose={() => setClearing(false)} onConfirm={() => removeMany('all')} />}
      {deletedOpen && <DeletedDialog onClose={() => setDeletedOpen(false)} onRestored={refresh} />}
      {previewId && <QueuePreview id={previewId} onClose={() => setPreviewId(null)} onOpen={(id) => { setPreviewId(null); openItem(id); }} />}

      <SaveViewDialog saveViewOpen={saveViewOpen} savingView={savingView} setSaveViewOpen={setSaveViewOpen} viewName={viewName} setViewName={setViewName}
        saveCurrentView={saveCurrentView} identity={identity} shareViewUnit={shareViewUnit} setShareViewUnit={setShareViewUnit} />
    </PageShell>
  );
}

export function ThreadsForItem({ itemId }: { itemId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const linked = useItemThreads(itemId);
  const offered = !useModulesOff().has('correspondence');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  // The server answers which threads match and are not linked here yet, rather than the page cutting a list it loaded.
  const choices = useThreadChoices(itemId, query, picking);
  const candidates = choices.data?.threads ?? [];
  const choicesTotal = choices.data?.total ?? candidates.length;
  // The work's own list holds at most ITEM_THREADS_SHOWN; when it is full, how many there are is asked, so a cut says so.
  const shown = linked.data?.length ?? 0;
  const linkedCount = useItemThreadCount(itemId, shown >= ITEM_THREADS_SHOWN);
  const linkedTotal = linkedCount.data?.total ?? shown;

  const link = async (threadId: string) => {
    setBusy(true);
    try {
      await api.linkThreadWork(threadId, [itemId]);
      invalidateCorrespondence(qc, threadId);
      setPicking(false);
      setText('');
      toast.success('Linked.');
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-md font-semibold text-ink">Correspondence</h3>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setPicking((v) => !v)}><Mail className="h-3.5 w-3.5" />{picking ? 'Cancel' : 'Link a thread'}</Button>
      </div>
      {picking && (
        <div className="mb-2 space-y-2">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Subject" aria-label="Search threads to link" />
          {choices.isPending ? <Skeleton className="h-8" /> : choices.isError ? (
            <p className="text-sm text-bad" role="alert">Threads could not load. {api.errorText(choices.error)}</p>
          ) : candidates.length ? (
            <>
              <ul className="space-y-1">
                {candidates.map((t) => (
                  <li key={t.id}>
                    <button type="button" disabled={busy} onClick={() => link(t.id)} className="w-full truncate rounded-md border border-line px-3 py-1.5 text-left text-sm text-ink-2 hover:border-line-strong hover:bg-surface-2">{t.subject}</button>
                  </li>
                ))}
              </ul>
              {choicesTotal > candidates.length && (
                <p role="status" className="text-xs text-ink-3">Showing {formatNumber(candidates.length)} of {choices.data?.total_more ? `more than ${formatNumber(THREADS_COUNTED)}` : formatNumber(choicesTotal)}. Search by subject to find the rest.</p>
              )}
            </>
          ) : <p className="text-sm text-ink-3">{query ? 'No other thread matches that subject.' : 'No other threads to link. Start one under Correspondence.'}</p>}
        </div>
      )}
      {linked.isPending ? <Skeleton className="h-8" /> : readFailed(linked) ? <QueryFailure error={linked.error} onRetry={() => linked.refetch()} what="Linked email" className="py-2" /> : (linked.data?.length ? (
        <>
          <ul className="space-y-1 text-sm">
            {linked.data.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
                {offered ? <Link to={`/work/correspondence?thread=${t.id}`} className="link min-w-0 truncate">{t.subject}</Link> : <span className="min-w-0 truncate text-ink">{t.subject}</span>}
                <span className="shrink-0 text-xs text-ink-3">{t.state.replace(/_/g, ' ')}</span>
              </li>
            ))}
          </ul>
          {linkedTotal > shown ? (
            <p role="status" className="mt-2 text-xs text-ink-3">Showing {formatNumber(shown)} of {linkedCount.data?.total_more ? `more than ${formatNumber(THREADS_COUNTED)}` : formatNumber(linkedTotal)} linked threads, earliest follow-up first.</p>
          ) : shown >= ITEM_THREADS_SHOWN && !linkedCount.isSuccess && (
            // A full list may be cut: until it is counted, or if it cannot be, it still says it shows only the first.
            <p role="status" className="mt-2 text-xs text-ink-3">Showing the first {formatNumber(shown)} linked threads, earliest follow-up first.{linkedCount.isError ? ' How many there are in all could not be counted.' : ''}</p>
          )}
        </>
      ) : <p className="text-sm text-ink-3">No email is linked to this row yet.</p>)}
    </div>
  );
}
