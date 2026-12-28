import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import type { SelectedWork } from '@/components/BulkWorkDialog';
import type { DeleteWorkResult, WorkItemListEntry } from '../../../shared/api/work';
import type { HandoffCandidate } from '../../../shared/bulkWork';
import { documentName, documentNumber } from '../../../shared/documentName';
import { formatNumber } from '../../../shared/metrics';
import { PERMISSIONS } from '../../../shared/permissions';
import { can, useBackgroundRefresh, useIdentity, usePrefs, invalidateWork } from '@/lib/queries';
import * as api from '@/lib/api';
import { useMediaQuery } from '@/lib/utils';
import { isTextEntry, shortcutsOn } from '@/lib/keyboard';
import { COMPACT_ROW_HEIGHT, DEFAULT_QUERY, isClosedRow, PROCEDURE_FILTER, ROW_HEIGHT, STATE_LABEL, cursorIndex, readCompactRows, restoredText, saveCompactRows, yesterday, type Query } from './queue';

interface QueueReturn {
  query: Query; activeViewId: string | null; showFilters: boolean; selected: string[]; id: string; top: number; pageY: number;
}

/** Looks at the calendar again every so often: the page draws again only when the day read has changed. */
const watchDay = (look: () => void) => { const timer = window.setInterval(look, 15_000); return () => window.clearInterval(timer); };

export function useQueueQuery() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  // Keep case searches in this signed-in tab's query cache only, out of addresses and durable storage.
  const key = ['queue-return', identity?.user.id, location.key];
  const [back] = useState(() => qc.getQueryData<QueueReturn>(key));
  const [query, setQuery] = useState<Query>(() => back?.query ?? ({
    ...DEFAULT_QUERY,
    claimed: ['me', 'nobody', 'anyone'].includes(searchParams.get('claimed') || '') ? String(searchParams.get('claimed')) : '',
    procedure: PROCEDURE_FILTER.some((o) => o.value && o.value === searchParams.get('procedure')) ? String(searchParams.get('procedure')) : '',
    overdue: searchParams.get('overdue') === '1',
  }));
  const [search, setSearch] = useState(query.q);
  // ?import=1 (⌘K's "Import work") opens the import, on arrival or while already here, and Back, which takes the mark
  // away, closes it. Closing it takes only that mark off the address, so the queue's own filters stay; when ⌘K added the
  // mark here, closing goes back instead, so the queue is not left twice in the history and Back leaves it.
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
  const [activeViewId, setActiveViewId] = useState<string | null>(back?.activeViewId ?? null);
  const [deletingView, setDeletingView] = useState(false);
  // A procedure carried in on the address shows only in the Filter row, so the row starts open to say it is on.
  const [showFilters, setShowFilters] = useState(back?.showFilters ?? Boolean(query.procedure));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(back?.selected));
  const scroller = useRef<HTMLDivElement>(null);
  const openItem = (id: string) => {
    qc.setQueryData<QueueReturn>(key, { query, activeViewId, showFilters, selected: [...selected], id, top: scroller.current?.scrollTop ?? 0, pageY: window.scrollY });
    navigate(`/work/items/${id}`, { state: { fromQueue: true } });
  };
  // Rows cleared or worked after coming back are not ticked again the next time this place in the history is returned to.
  const returnKey = useRef(key);
  useEffect(() => {
    qc.setQueryData<QueueReturn>(returnKey.current, (kept) => kept && { ...kept, selected: [...selected] });
  }, [qc, selected]);
  const keysOn = shortcutsOn(usePrefs());
  // One layout or the other, never both in the DOM at once.
  const wide = useMediaQuery('(min-width: 1024px)');

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery((q) => (q.q === search ? q : { ...q, q: search, offset: 0 })), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  // The day that last ended, on the reader's calendar. Read outside the memo, so an open page asks for the new day's overdue.
  const ended = useSyncExternalStore(watchDay, yesterday);
  const params = useMemo(() => ({
    simple_stage: query.state === 'in_progress' ? 'working' : query.state === 'resolved' ? 'done' : undefined,
    state: query.state === 'in_progress' || query.state === 'resolved' ? undefined : query.state || undefined, active: query.active && !query.state ? '1' : undefined, claimed: query.claimed || undefined, q: query.q || undefined,
    unit_id: query.unit_id || undefined, procedure: query.procedure || undefined, sort: query.sort, direction: query.direction,
    limit: query.limit, offset: query.offset, due_before: query.overdue ? ended : undefined,
  }), [query, ended]);

  // The rows on screen stay while a new sort or page loads, so the header or pager button pressed keeps focus.
  // Nobody asks for the list midnight brings, so that read is a background one, as the timed ones are.
  const asked = useRef({ query, due: params.due_before });
  const read = async (signal: AbortSignal) => {
    const background = asked.current.query === query && asked.current.due !== params.due_before;
    const page = await api.listWorkItems(params, { signal, background });
    // Noted once the list has come, so a second try at midnight's list is still a background read.
    asked.current = { query, due: params.due_before };
    return page;
  };
  const list = useQuery({ queryKey: ['work-items', params], queryFn: ({ signal }) => read(signal), staleTime: 10_000, placeholderData: keepPreviousData });
  useBackgroundRefresh(['work-items', params], (signal) => api.listWorkItems(params, { signal, background: true }));
  const views = useQuery({ queryKey: ['work-views'], queryFn: api.listWorkViews, staleTime: 60_000 });
  const rows = useMemo(() => list.data?.items || [], [list.data]);
  const total = list.data?.total ?? 0;
  const held = list.data?.held_by_me ?? 0;
  // Compact rows: one line each, for a laptop screen that shows six rows at the full height (audit U6).
  const [compact, setCompactState] = useState(() => readCompactRows());
  const setCompact = (on: boolean) => { saveCompactRows(on); setCompactState(on); };
  const rowHeight = compact ? COMPACT_ROW_HEIGHT : ROW_HEIGHT;
  // Finishing or removing the last item on a page moves back to the last non-empty page.
  useEffect(() => {
    if (!list.isSuccess || list.isPlaceholderData || query.offset === 0 || query.offset < total) return;
    setQuery((q) => ({ ...q, offset: Math.floor(Math.max(0, total - 1) / q.limit) * q.limit }));
  }, [list.isSuccess, list.isPlaceholderData, query.offset, total]);
  return {
    toast, qc, identity, query, setQuery, search, setSearch, openItem, importing, setImporting, saveViewOpen, setSaveViewOpen, bulkOpen, setBulkOpen, bulkItems,
    setBulkItems, savingView, setSavingView, shareViewUnit, setShareViewUnit, viewName, setViewName, activeViewId, setActiveViewId, deletingView, setDeletingView,
    showFilters, setShowFilters, selected, setSelected, keysOn, wide, list, views, rows, total, held, scroller, back, compact, setCompact, rowHeight,
  };
}

export function useQueueRows({ toast, qc, query, setQuery, search, openItem, importing, saveViewOpen, bulkOpen, deletingView, keysOn, wide, list, rows, identity, back, scroller, rowHeight, selected, setSelected }:
  Pick<ReturnType<typeof useQueueQuery>, 'toast' | 'qc' | 'query' | 'setQuery' | 'search' | 'openItem' | 'importing' | 'saveViewOpen' | 'bulkOpen' | 'deletingView' | 'keysOn'
    | 'wide' | 'list' | 'rows' | 'identity' | 'back' | 'scroller' | 'rowHeight' | 'selected' | 'setSelected'>) {
  // The keyboard cursor follows a case, not a row number, so a refresh that reorders or drops rows never leaves it on
  // somebody else's case. When its case leaves the list, it stays at the same place in the list.
  const [cursorAt, setCursorAt] = useState<{ id: string | null; index: number }>({ id: null, index: 0 });
  const head = useRef<HTMLTableSectionElement>(null);
  const prevPage = useRef<HTMLButtonElement>(null);
  const nextPage = useRef<HTMLButtonElement>(null);
  const [paging, setPaging] = useState<'prev' | 'next' | null>(null);
  const [scrollTop, setScrollTop] = useState(back?.top ?? 0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const cursor = useMemo(() => cursorIndex(cursorAt, rows), [cursorAt, rows]);

  const refresh = useCallback(() => {
    invalidateWork(qc);
    for (const key of ['work-item', 'work-deleted', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] });
  }, [qc]);
  useQueuePosition({ back, query, rows, scroller, list }, setCursorAt, setSelected, setScrollTop);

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
  }, [rows, bulkOpen, list.isPending, setSelected]);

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
  }, [gridShown, scroller]);

  // A page arrived. The pager button pressed keeps focus; if it can go no further (the first or last page), focus moves
  // to the other one rather than falling to the page.
  useEffect(() => {
    if (!paging || list.isPlaceholderData) return;
    setPaging(null);
    const [from, to] = paging === 'next' ? [nextPage.current, prevPage.current] : [prevPage.current, nextPage.current];
    if (from?.disabled && (document.activeElement === from || document.activeElement === document.body)) to?.focus();
    if (!wide && rows.length) {
      const first = document.querySelector<HTMLElement>('[data-queue-index="0"]');
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: 'center' });
    }
  }, [paging, list.isPlaceholderData, rows, wide]);

  const emptyCard = useRowFocus({ rows, query, list, scroller });

  const sortBy = (key: string) => setQuery((q) => ({ ...q, sort: key, direction: q.sort === key && q.direction === 'asc' ? 'desc' : 'asc', offset: 0 }));

  const toggleSelected = useCallback((id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), [setSelected]);

  const copySelection = useCallback(async () => {
    const chosen = selected.size ? rows.filter((r) => selected.has(r.id)) : rows.slice(cursor, cursor + 1);
    if (!chosen.length) return;
    const header = ['Identifier', 'What it is', 'Stage', 'Due', 'Value', 'Type'].join('\t');
    const body = chosen.map((r) => [documentNumber(r) ?? '', r.title, STATE_LABEL[r.state] || r.state, r.due_date || '', r.amount ?? '', r.amount_type || ''].join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(`${header}\n${body}`);
      toast.success(`${chosen.length} ${chosen.length === 1 ? 'row' : 'rows'} copied.`);
    } catch { toast.error('The browser would not let Vantage write to the clipboard.'); }
  }, [selected, rows, cursor, toast]);

  const { busyIds, once } = useRowLock();
  const { canClaim, claim, release } = useQueueClaim({ toast, identity, refresh });
  const canResolve = (row: WorkItemListEntry) => row.owner_id === identity?.user.id || can(identity, PERMISSIONS.RESOLVE_WORK, row.unit_id);

  // Done from the list, without opening the case. The server still decides: resolving is a permission, and procedure work
  // closes only once its outcome is verified, so a refusal says what is missing. A case closed by a slip of the hand
  // leaves the list at once, so its notice offers Undo: back to the stage it was at, with what the close closed.
  const done = useCallback(async (row: WorkItemListEntry) => {
    const name = documentName(row);
    try {
      const closed = await api.changeStage(row.id, { stage: 'resolved', version: row.version, waiting_category: null, reason: null });
      const undo = () => { void api.undoClose(row.id, closed.version, row).then(() => toast.success(`${name} is open again.`), (e: unknown) => toast.error(api.errorText(e))).finally(refresh); };
      toast.success(`${name} is done.`, api.canUndoClose(row) ? { label: 'Undo', onClick: undo } : undefined);
    }
    catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [toast, refresh]);

  const clearSelection = useCallback(() => setSelected(new Set()), [setSelected]);
  const { canDelete, remove, removeMany } = useQueueDelete({ toast, identity, refresh, clearSelection });

  const { canAssign, assign } = useQueueAssign({ toast, identity, refresh, setSelected });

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
  }, [selected, importing, saveViewOpen, bulkOpen, deletingView, copySelection, setSelected]);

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
    // A key typed in a menu opened from a row reaches here through React though the menu is drawn outside the grid: the
    // letters there choose a name, and must not move the cursor or claim the row.
    if (!event.currentTarget.contains(target)) return;
    // A key held down is one press: on Claim, its repeats would press the Release that takes its place, and Claim again.
    if (event.key === 'Enter' && event.repeat) { event.preventDefault(); return; }
    if (list.isPlaceholderData || search !== query.q || !keysOn || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextEntry(target)) return;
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
        const top = next * rowHeight;
        if (top < el.scrollTop) el.scrollTo({ top });
        else if (header + top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTo({ top: header + top + rowHeight - el.clientHeight });
      }
      setCursorAt({ id: rows[next]?.id ?? null, index: next });
      // With focus on a row, focus goes with the cursor, so Enter on it opens the row the cursor is on.
      if (inRow) focusRow(next);
    };
    if (event.key === 'j' || event.key === 'ArrowDown') move(1);
    else if (event.key === 'k' || event.key === 'ArrowUp') move(-1);
    else if (event.key === ' ' && !control) { event.preventDefault(); if (rows[cursor]) toggleSelected(rows[cursor].id); }
    else if (event.key === 'Enter' && !control) { event.preventDefault(); if (rows[cursor]) openItem(rows[cursor].id); }
    else if (event.key === 'c') { event.preventDefault(); const row = rows[cursor]; if (!event.repeat && row && !row.claimed_by && !isClosedRow(row) && canClaim(row)) void once(row, claim); }
  };
  return {
    selected, setSelected, setCursorAt, scroller, head, emptyCard, prevPage, nextPage, paging, setPaging, scrollTop, setScrollTop, viewportHeight, cursor, refresh, sortBy,
    toggleSelected, copySelection, busyIds, canClaim, canResolve, canDelete, removeMany, onRowsKey, canAssign, assign,
    claim: (row: WorkItemListEntry) => once(row, claim), release: (row: WorkItemListEntry) => once(row, release),
    done: (row: WorkItemListEntry) => once(row, done), remove: (row: WorkItemListEntry) => once(row, remove),
  };
}

function useQueuePosition(
  { back, query, rows, scroller, list }: Pick<ReturnType<typeof useQueueQuery>, 'back' | 'query' | 'rows' | 'scroller' | 'list'>,
  setCursorAt: (at: { id: string | null; index: number }) => void, setSelected: (ids: Set<string>) => void, setScrollTop: (top: number) => void,
) {
  const restoring = useRef(Boolean(back));

  useEffect(() => {
    if (back && query === back.query) return;
    restoring.current = false;
    setCursorAt({ id: null, index: 0 }); setSelected(new Set());
    scroller.current?.scrollTo({ top: 0 });
    setScrollTop(0);
  }, [query, back, scroller, setCursorAt, setSelected, setScrollTop]);

  useEffect(() => {
    if (!back || !restoring.current || !rows.length || list.isPlaceholderData) return;
    const frame = requestAnimationFrame(() => {
      restoring.current = false;
      const index = rows.findIndex((r) => r.id === back.id);
      const el = scroller.current;
      if (el) {
        el.scrollTo({ top: back.top });
        setScrollTop(el.scrollTop);
      }
      window.scrollTo(0, back.pageY);
      if (index >= 0) {
        setCursorAt({ id: back.id, index });
        document.querySelector<HTMLElement>(`[data-queue-index="${index}"]`)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [back, rows, list.isPlaceholderData, scroller, setCursorAt, setScrollTop]);
}

/**
 * Claiming, finishing, releasing or deleting a case can take its row out of the view, and the focus on the row with it: it
 * falls to the page, where the queue's keys are not heard. Focus then goes to the row now in its place, or, when that was
 * the last one, to what the page says instead. A row that stays can lose the button that was pressed (Done, once it is
 * done): the row's own link then has the focus. Only the row that had focus does this, and only while nothing else has been
 * focused or pressed since, so a refresh never pulls anyone back into the rows.
 */
function useRowFocus({ rows, query, list, scroller }: Pick<ReturnType<typeof useQueueQuery>, 'rows' | 'query' | 'list' | 'scroller'>) {
  const held = useRef<{ id: string | null; index: number; control: Element } | null>(null);
  const emptyCard = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rowOf = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>('[data-queue-row]') : null);
    const onFocus = (event: Event) => {
      const row = rowOf(event);
      held.current = row ? { id: row.dataset.queueRow ?? null, index: Number(row.querySelector<HTMLElement>('[data-queue-index]')?.dataset.queueIndex) || 0, control: event.target as Element } : null;
    };
    const onPress = (event: Event) => { if (held.current && rowOf(event)?.dataset.queueRow !== held.current.id) held.current = null; };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPress);
    return () => { document.removeEventListener('focusin', onFocus); document.removeEventListener('pointerdown', onPress); };
  }, []);
  useEffect(() => {
    const at = held.current;
    if (!at || !list.isSuccess || list.isPlaceholderData) return;
    const index = cursorIndex(at, rows);
    // Only the rows in view are drawn.
    const drawn = document.querySelector<HTMLElement>(`[data-queue-index="${index}"]`);
    if (rows[index]?.id === at.id && (at.control.isConnected || !drawn)) { at.index = index; return; }
    // The last row of a later page: the page before it is on its way.
    if (!rows.length && query.offset > 0) return;
    held.current = null;
    if (document.activeElement !== document.body) return;
    // For a row that is not drawn, the rows themselves take focus and hear the keys.
    (rows.length ? drawn ?? scroller.current : emptyCard.current)?.focus({ preventScroll: true });
  }, [rows, query.offset, list.isSuccess, list.isPlaceholderData, scroller]);
  return emptyCard;
}

// A held key and a double tap must not submit the same version twice.
function useRowLock() {
  const locks = useRef(new Set<string>());
  const [busyIds, setBusyIds] = useState(new Set<string>());
  const once = async (row: WorkItemListEntry, action: (r: WorkItemListEntry) => Promise<void>) => {
    if (locks.current.has(row.id)) return;
    locks.current.add(row.id);
    setBusyIds(new Set(locks.current));
    try { await action(row); }
    finally { locks.current.delete(row.id); setBusyIds(new Set(locks.current)); }
  };
  return { busyIds, once };
}

/** Undo for a case just taken or handed out: it goes back to the queue, unless it has changed since that move. */
const undoHold = ({ toast, refresh }: Pick<ReturnType<typeof useQueueQuery>, 'toast'> & { refresh: () => void }, row: WorkItemListEntry, version: number) => ({
  label: 'Undo',
  onClick: () => { void api.releaseWorkItem(row.id, version).then(() => toast.success(`${documentName(row)} is back in the queue.`), (e: unknown) => toast.error(api.errorText(e))).finally(refresh); },
});

/** Taking a case nobody holds, and putting it back. */
function useQueueClaim({ toast, identity, refresh }: Pick<ReturnType<typeof useQueueQuery>, 'toast' | 'identity'> & { refresh: () => void }) {
  const canClaim = (row: WorkItemListEntry) => row.owner_id === identity?.user.id || can(identity, PERMISSIONS.CLAIM_WORK, row.unit_id);
  // Claimed by a slip, a case leaves "Open to claim" at once, so its notice offers Undo, as Today's does: the claim is released.
  const claim = useCallback(async (row: WorkItemListEntry) => {
    try {
      const claimed = await api.claimWorkItem(row.id, row.version);
      toast.success(`You picked up ${documentName(row)}. It is on your assigned list now.`, undoHold({ toast, refresh }, row, claimed.version));
    }
    catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [toast, refresh]);

  const release = useCallback(async (row: WorkItemListEntry) => {
    try { await api.releaseWorkItem(row.id, row.version); toast.success(`${documentName(row)} is back in the queue.`); refresh(); }
    catch (e) { toast.error(api.errorText(e)); refresh(); }
  }, [toast, refresh]);
  return { canClaim, claim, release };
}

/**
 * Putting work in someone's hands from the queue: one case from its row, or the selection, in one request and with no
 * form. What could not be assigned is said, and stays selected.
 */
function useQueueAssign({ toast, identity, refresh, setSelected }: Pick<ReturnType<typeof useQueueQuery>, 'toast' | 'identity'> & { refresh: () => void; setSelected: (ids: Set<string>) => void }) {
  // Whoever holds the case, brought it in, or may reassign work or manage records in its unit. The server holds the rule
  // and names who can take it; this only decides whether the row offers the menu.
  const canAssign = useCallback((row: WorkItemListEntry) => {
    const me = identity?.user.id;
    return Boolean(me && row.unit_id) && !isClosedRow(row) && (row.claimed_by === me || row.owner_id === me
      || can(identity, PERMISSIONS.REASSIGN_WORK, row.unit_id) || can(identity, PERMISSIONS.MANAGE_RECORDS, row.unit_id));
  }, [identity]);
  const assign = useCallback(async (items: WorkItemListEntry[], person: HandoffCandidate, fromSelection = false) => {
    const who = [person.rank, person.name].filter(Boolean).join(' ');
    try {
      const result = await api.runBulkWork({ action: 'assign', items: items.map(({ id, version }) => ({ id, version })), to_user_id: person.id }, crypto.randomUUID());
      const refused = result.results.filter((r) => !r.ok);
      // A row nobody held can be taken back from the wrong person: whoever may assign one of those may release it too. One
      // somebody held would not go back to them, and a selection may mix the two, so neither offers it.
      const version = result.results[0]?.version;
      const undo = !fromSelection && items.length === 1 && !items[0].claimed_by && version != null ? undoHold({ toast, refresh }, items[0], version) : undefined;
      if (result.succeeded) toast.success(items.length === 1 ? `${documentName(items[0])} is with ${who} now.` : `${result.succeeded} ${result.succeeded === 1 ? 'document is' : 'documents are'} with ${who} now.`, undo);
      if (refused.length) toast.error(refused.length === 1 ? refused[0].message : `${refused.length} could not be assigned. ${refused[0].message}`);
      // Assigned from the selection, what went through leaves it. A row assigned from its own menu leaves the selection be.
      if (fromSelection) setSelected(new Set(refused.map((r) => r.id)));
    } catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [toast, refresh, setSelected]);
  return { canAssign, assign };
}

/** Deleting from the queue: a case, the selected cases or the whole queue, each restorable for 30 days. */
function useQueueDelete({ toast, identity, refresh, clearSelection }: Pick<ReturnType<typeof useQueueQuery>, 'toast' | 'identity'> & { refresh: () => void; clearSelection: () => void }) {
  // Deleting: whoever brought a case in, or may reassign work or manage records in its unit (the server holds the rule).
  const canDelete = useCallback((row: Pick<WorkItemListEntry, 'owner_id' | 'unit_id'>) =>
    row.owner_id === identity?.user.id || Boolean(row.unit_id && (can(identity, PERMISSIONS.REASSIGN_WORK, row.unit_id) || can(identity, PERMISSIONS.MANAGE_RECORDS, row.unit_id))), [identity]);

  // A deleted case can be restored for 30 days, so deleting asks nothing first: its notice offers Undo instead.
  const undoDelete = useCallback(async (ids: string[]) => {
    try {
      const r = await api.restoreWorkItems(ids);
      toast[r.refused.length ? 'error' : 'success'](restoredText(r));
    }
    catch (e) { toast.error(api.errorText(e)); }
    refresh();
  }, [toast, refresh]);
  const tellDeleted = useCallback((r: DeleteWorkResult, name?: string) => {
    const n = r.deleted.length;
    const kept = r.refused.length;
    if (!n) { toast.error(r.refused[0]?.reason || 'Nothing was deleted.'); return; }
    const said = name && n === 1 ? `Deleted ${name}.` : `Deleted ${formatNumber(n)} ${n === 1 ? 'document' : 'documents'}.`;
    toast.success(`${said}${kept ? ` ${kept} ${kept === 1 ? 'is' : 'are'} not yours to delete.` : ''}`, { label: 'Undo', onClick: () => { void undoDelete(r.deleted); } });
  }, [toast, undoDelete]);

  const remove = useCallback(async (row: WorkItemListEntry) => {
    try { tellDeleted(await api.deleteWorkItems({ ids: [row.id] }), documentName(row)); }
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
