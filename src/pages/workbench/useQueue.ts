import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import type { SelectedWork } from '@/components/BulkWorkDialog';
import type { DeleteWorkResult, WorkItemListEntry } from '../../../shared/api/work';
import { PERMISSIONS } from '../../../shared/permissions';
import { can, useBackgroundRefresh, useIdentity, usePrefs, invalidateWork } from '@/lib/queries';
import * as api from '@/lib/api';
import { useMediaQuery } from '@/lib/utils';
import { isTextEntry, shortcutsOn } from '@/lib/keyboard';
import { DEFAULT_QUERY, PROCEDURE_FILTER, ROW_HEIGHT, STATE_LABEL, cursorIndex, yesterday, type Query } from './queue';

export function useQueueQuery() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState<Query>(() => ({
    ...DEFAULT_QUERY,
    claimed: ['me', 'nobody', 'anyone'].includes(searchParams.get('claimed') || '') ? String(searchParams.get('claimed')) : '',
    procedure: PROCEDURE_FILTER.some((o) => o.value && o.value === searchParams.get('procedure')) ? String(searchParams.get('procedure')) : '',
    overdue: searchParams.get('overdue') === '1',
  }));
  const [search, setSearch] = useState('');
  const openItem = useCallback((id: string) => navigate(`/work/items/${id}`), [navigate]);
  // ?import=1 (⌘K's "Import work") opens the import, on arrival or while already here, and Back, which takes the mark
  // away, closes it. Closing it takes only that mark off the address, so the queue's own filters stay; when ⌘K added the
  // mark here, closing goes back instead, so the queue is not left twice in the history and Back leaves it.
  const location = useLocation();
  const [importing, setImportingState] = useState(() => searchParams.get('import') === '1');
  const askedToImport = searchParams.get('import') === '1';
  useEffect(() => { setImportingState(askedToImport); }, [askedToImport]);
  const bare = (path: string) => path.replace(/(.)\/+$/, '$1');
  const importFrom = (location.state as { importFrom?: string } | null)?.importFrom;
  const markedHere = askedToImport && importFrom !== undefined && bare(importFrom) === bare(location.pathname);
  const setImporting = useCallback((open: boolean) => {
    setImportingState(open);
    if (open) return;
    if (markedHere) navigate(-1);
    else setSearchParams((p) => { if (!p.has('import')) return p; const n = new URLSearchParams(p); n.delete('import'); return n; }, { replace: true });
  }, [markedHere, navigate, setSearchParams]);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkItems, setBulkItems] = useState<SelectedWork[]>([]);
  const [savingView, setSavingView] = useState(false);
  const [shareViewUnit, setShareViewUnit] = useState('');
  const [viewName, setViewName] = useState('');
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [deletingView, setDeletingView] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const keysOn = shortcutsOn(usePrefs());
  // One layout or the other, never both in the DOM at once.
  const wide = useMediaQuery('(min-width: 1024px)');

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery((q) => (q.q === search ? q : { ...q, q: search, offset: 0 })), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const params = useMemo(() => ({
    state: query.state || undefined, active: query.active && !query.state ? '1' : undefined, claimed: query.claimed || undefined, q: query.q || undefined,
    unit_id: query.unit_id || undefined, procedure: query.procedure || undefined, sort: query.sort, direction: query.direction,
    limit: query.limit, offset: query.offset, due_before: query.overdue ? yesterday() : undefined,
  }), [query]);

  // The rows on screen stay while a new sort or page loads, so the header or pager button pressed keeps focus.
  const list = useQuery({ queryKey: ['work-items', params], queryFn: ({ signal }) => api.listWorkItems(params, { signal }), staleTime: 10_000, placeholderData: keepPreviousData });
  useBackgroundRefresh(['work-items', params], (signal) => api.listWorkItems(params, { signal, background: true }));
  const views = useQuery({ queryKey: ['work-views'], queryFn: api.listWorkViews, staleTime: 60_000 });
  const rows = useMemo(() => list.data?.items || [], [list.data]);
  const total = list.data?.total ?? 0;
  const held = list.data?.held_by_me ?? 0;
  return {
    toast, qc, identity, query, setQuery, search, setSearch, openItem, importing, setImporting, saveViewOpen, setSaveViewOpen, bulkOpen, setBulkOpen, bulkItems,
    setBulkItems, savingView, setSavingView, shareViewUnit, setShareViewUnit, viewName, setViewName, activeViewId, setActiveViewId, deletingView, setDeletingView,
    showFilters, setShowFilters, keysOn, wide, list, views, rows, total, held,
  };
}

export function useQueueRows({ toast, qc, query, setQuery, openItem, importing, saveViewOpen, bulkOpen, deletingView, keysOn, wide, list, rows, identity }:
  Pick<ReturnType<typeof useQueueQuery>, 'toast' | 'qc' | 'query' | 'setQuery' | 'openItem' | 'importing' | 'saveViewOpen' | 'bulkOpen' | 'deletingView' | 'keysOn'
    | 'wide' | 'list' | 'rows' | 'identity'>) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The keyboard cursor follows a case, not a row number, so a refresh that reorders or drops rows never leaves it on
  // somebody else's case. When its case leaves the list, it stays at the same place in the list.
  const [cursorAt, setCursorAt] = useState<{ id: string | null; index: number }>({ id: null, index: 0 });
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  const prevPage = useRef<HTMLButtonElement>(null);
  const nextPage = useRef<HTMLButtonElement>(null);
  const [paging, setPaging] = useState<'prev' | 'next' | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const cursor = useMemo(() => cursorIndex(cursorAt, rows), [cursorAt, rows]);

  const refresh = useCallback(() => invalidateWork(qc), [qc]);

  useEffect(() => {
    setCursorAt({ id: null, index: 0 }); setSelected(new Set());
    if (scroller.current) scroller.current.scrollTop = 0;
    setScrollTop(0);
  }, [query]);

  useEffect(() => {
    if (!rows.length) return;
    setCursorAt((at) => {
      const index = cursorIndex(at, rows);
      return at.id === rows[index].id && at.index === index ? at : { id: rows[index].id, index };
    });
  }, [rows]);

  useEffect(() => {
    if (bulkOpen || list.isPending) return;
    const visible = new Set(rows.map((row) => row.id));
    setSelected((current) => {
      const next = new Set([...current].filter((id) => visible.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [rows, bulkOpen, list.isPending]);

  // Measured once the grid is drawn: on arrival the page shows skeletons, and the grid is not there yet.
  const gridShown = wide && rows.length > 0;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 600);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [gridShown]);

  // A page arrived. The pager button pressed keeps focus; if it can go no further (the first or last page), focus moves
  // to the other one rather than falling to the page.
  useEffect(() => {
    if (!paging || list.isPlaceholderData) return;
    setPaging(null);
    const [from, to] = paging === 'next' ? [nextPage.current, prevPage.current] : [prevPage.current, nextPage.current];
    if (from?.disabled && (document.activeElement === from || document.activeElement === document.body)) to?.focus();
  }, [paging, list.isPlaceholderData, rows]);

  const sortBy = (key: string) => setQuery((q) => ({ ...q, sort: key, direction: q.sort === key && q.direction === 'asc' ? 'desc' : 'asc', offset: 0 }));

  const toggleSelected = useCallback((id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);

  const copySelection = useCallback(async () => {
    const chosen = selected.size ? rows.filter((r) => selected.has(r.id)) : rows.slice(cursor, cursor + 1);
    if (!chosen.length) return;
    const header = ['Identifier', 'What it is', 'State', 'Due', 'Value', 'Type'].join('\t');
    const body = chosen.map((r) => [r.reference || r.natural_key, r.title, STATE_LABEL[r.state] || r.state, r.due_date || '', r.amount ?? '', r.amount_type || ''].join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(`${header}\n${body}`);
      toast.success(`${chosen.length} ${chosen.length === 1 ? 'row' : 'rows'} copied.`);
    } catch { toast.error('The browser would not let Vantage write to the clipboard.'); }
  }, [selected, rows, cursor, toast]);

  const claim = useCallback(async (row: WorkItemListEntry) => {
    try { await api.claimWorkItem(row.id, row.version); toast.success(`You picked up ${row.reference || row.natural_key}. It is on your assigned list now.`); refresh(); }
    catch (e) { toast.error(api.errorText(e)); refresh(); }
  }, [toast, refresh]);

  // Done from the list, without opening the case. The server still decides: resolving is a permission, and procedure work
  // closes only once its outcome is verified, so a refusal says what is missing.
  const done = useCallback(async (row: WorkItemListEntry) => {
    try { await api.changeStage(row.id, { stage: 'resolved', version: row.version, waiting_category: null, reason: null }); toast.success(`${row.reference || row.natural_key} is done.`); refresh(); }
    catch (e) { toast.error(api.errorText(e)); refresh(); }
  }, [toast, refresh]);

  const clearSelection = useCallback(() => setSelected(new Set()), []);
  const { canDelete, remove, removeMany } = useQueueDelete({ toast, identity, refresh, clearSelection });

  const release = useCallback(async (row: WorkItemListEntry) => {
    try { await api.releaseWorkItem(row.id, row.version); toast.success(`${row.reference || row.natural_key} is back in the queue.`); refresh(); }
    catch (e) { toast.error(api.errorText(e)); refresh(); }
  }, [toast, refresh]);

  // Anywhere on the page: ⌘C or Ctrl+C copies the selection and Escape clears it (neither is a single character key), and
  // Escape leaves a field. The single keys are the rows' own (onRowsKey).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // A key a dialog already handled (Escape closing it, say) is not a queue shortcut too, and nothing in a dialog is.
      if (event.defaultPrevented || importing || saveViewOpen || bulkOpen || deletingView || target?.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      if (isTextEntry(target)) {
        if (event.key === 'Escape') target.blur();
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === 'c' && selected.size) { event.preventDefault(); void copySelection(); }
        return;
      }
      if (event.key === 'Escape') setSelected(new Set());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, importing, saveViewOpen, bulkOpen, deletingView, copySelection]);

  /** Moves focus to a row's link, once the row is drawn (only the rows in view are). */
  const focusRow = (index: number) => {
    const find = () => scroller.current?.querySelector<HTMLElement>(`tr[data-index="${index}"] a[href]`);
    const now = find();
    if (now) now.focus({ preventScroll: true });
    else window.setTimeout(() => find()?.focus({ preventScroll: true }), 60);
  };

  // The queue's single keys act only here, with focus in its rows, and only while the person has single-key shortcuts on
  // (WCAG 2.1.4): a stray key elsewhere on the page, or a word said to speech input, claims nothing.
  const onRowsKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!keysOn || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextEntry(target)) return;
    // Enter and Space on a focused link, button or checkbox do what that control does, not what the cursor row does.
    const control = target !== event.currentTarget && Boolean(target.closest('button, a[href], input, [role="button"], [role="link"], [role="checkbox"]'));
    const inRow = Boolean(target.closest('tr[data-index]'));
    const move = (delta: number) => {
      event.preventDefault();
      if (!rows.length) return;
      const next = Math.max(0, Math.min(rows.length - 1, cursor + delta));
      const el = scroller.current;
      if (el) {
        // The header stays at the top of the scroller, over the first rows' place.
        const header = head.current?.offsetHeight ?? 0;
        const top = next * ROW_HEIGHT;
        if (top < el.scrollTop) el.scrollTop = top;
        else if (header + top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = header + top + ROW_HEIGHT - el.clientHeight;
      }
      setCursorAt({ id: rows[next]?.id ?? null, index: next });
      // With focus on a row, focus goes with the cursor, so Enter on it opens the row the cursor is on.
      if (inRow) focusRow(next);
    };
    if (event.key === 'j' || event.key === 'ArrowDown') move(1);
    else if (event.key === 'k' || event.key === 'ArrowUp') move(-1);
    else if (event.key === ' ' && !control) { event.preventDefault(); if (rows[cursor]) toggleSelected(rows[cursor].id); }
    else if (event.key === 'Enter' && !control) { event.preventDefault(); if (rows[cursor]) openItem(rows[cursor].id); }
    else if (event.key === 'c') { event.preventDefault(); if (rows[cursor]) void claim(rows[cursor]); }
  };
  return {
    selected, setSelected, setCursorAt, scroller, head, prevPage, nextPage, paging, setPaging, scrollTop, setScrollTop, viewportHeight, cursor, refresh, sortBy,
    toggleSelected, copySelection, claim, release, done, canDelete, remove, removeMany, onRowsKey,
  };
}

/** Deleting from the queue: a case, the selected cases or the whole queue, each restorable for 30 days. */
function useQueueDelete({ toast, identity, refresh, clearSelection }: Pick<ReturnType<typeof useQueueQuery>, 'toast' | 'identity'> & { refresh: () => void; clearSelection: () => void }) {
  // Deleting: whoever brought a case in, or may reassign work or manage records in its unit (the server holds the rule).
  const canDelete = useCallback((row: Pick<WorkItemListEntry, 'owner_id' | 'unit_id'>) =>
    row.owner_id === identity?.user.id || Boolean(row.unit_id && (can(identity, PERMISSIONS.REASSIGN_WORK, row.unit_id) || can(identity, PERMISSIONS.MANAGE_RECORDS, row.unit_id))), [identity]);

  // A deleted case can be restored for 30 days, so deleting asks nothing first: its notice offers Undo instead.
  const undoDelete = useCallback(async (ids: string[]) => {
    try { const r = await api.restoreWorkItems(ids); toast.success(r.restored.length === 1 ? 'Restored.' : `Restored ${r.restored.length}.`); }
    catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [toast, refresh]);
  const tellDeleted = useCallback((r: DeleteWorkResult, name?: string) => {
    const n = r.deleted.length;
    const kept = r.refused.length;
    if (!n) { toast.error(r.refused[0]?.reason || 'Nothing was deleted.'); return; }
    const said = name && n === 1 ? `Deleted ${name}.` : `Deleted ${n} ${n === 1 ? 'case' : 'cases'}.`;
    toast.success(`${said}${kept ? ` ${kept} ${kept === 1 ? 'is' : 'are'} not yours to delete.` : ''}`, { label: 'Undo', onClick: () => { void undoDelete(r.deleted); } });
  }, [toast, undoDelete]);

  const remove = useCallback(async (row: WorkItemListEntry) => {
    try { tellDeleted(await api.deleteWorkItems({ ids: [row.id] }), row.reference || row.natural_key || row.title); }
    catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [tellDeleted, toast, refresh]);

  /** The selected cases, or with 'all' every case in the reader's queue they may delete. */
  const removeMany = useCallback(async (which: string[] | 'all') => {
    try { tellDeleted(await api.deleteWorkItems(which === 'all' ? { all: true } : { ids: which })); clearSelection(); }
    catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [tellDeleted, toast, refresh, clearSelection]);
  return { canDelete, remove, removeMany };
}

export type Queue = ReturnType<typeof useQueueQuery> & ReturnType<typeof useQueueRows>;
