import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { useParam } from '@/components/common';
import { usePeriodParam } from '@/lib/usePeriodParam';
import { periodDays } from '@/lib/periodParams';
import type { DutyMode } from '@/components/DutyDialog';
import { entryHref, type MovedEntry } from '@/components/MoveRecordDialog';
import { keys, useDeleteRecord, useDutyPages, useDutyReviewQueue, useDutySummary, useIdentity, useRestoreRecord } from '@/lib/queries';
import * as api from '@/lib/api';
import { stillWaiting } from '@/lib/nextPage';
import { DUTY_STATUSES, type DutyStatus } from '../../../shared/duty';
import type { Duty as DutyRow } from '../../../shared/types';
import { usePlace } from '@/lib/place';
import { PANEL, rowTitleId, tabId, type Who } from './common';

const isStatus = (v: string): v is DutyStatus => (DUTY_STATUSES as readonly string[]).includes(v);

export function useDutyPage() {
  const place = usePlace();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const me = identity?.user.id;
  const [openId, setOpenId] = useParam('open');
  const [who, setWho] = useParam('who', 'mine');
  const range = usePeriodParam('all');
  const { period, from, to, custom } = range;
  const [unit, setUnit] = useParam('unit');
  const [statusParam, setStatus] = useParam('status');
  const [queueUnit, setQueueUnit] = useParam('queue_unit');
  const [, setSearchParams] = useSearchParams();
  const status = isStatus(statusParam) ? statusParam : undefined;

  const summary = useDutySummary();
  const tabs = summary.data?.tabs;
  const queue = useDutyReviewQueue(who === 'review' ? queueUnit || null : null);
  const reviewer = Boolean(queue.data?.reviewer);
  const waiting = useMemo(() => queue.data?.items ?? [], [queue.data]);
  // A view with nothing left in it (the last duty recorded for a Marine deleted, an old link) falls back to one's own.
  // Until the counts and the queue are read, the link is taken at its word, so the page does not read one tab and then another.
  const whoShown: Who = who === 'review' ? (reviewer || queue.isPending || queue.isError ? 'review' : 'mine')
    : who === 'recorded' ? (!tabs || tabs.recorded > 0 ? 'recorded' : 'mine')
      : who === 'units' ? (!tabs || tabs.units > 0 ? 'units' : 'mine') : 'mine';
  const listWho: api.DutyTab = whoShown === 'review' ? 'mine' : whoShown;

  const filters = useMemo<api.DutyListFilters>(() => {
    const days = periodDays({ period, from, to, custom });
    return { ...(unit ? { unit_id: unit } : {}), ...(days ?? {}), ...(status ? { status } : {}) };
  }, [period, from, to, custom, unit, status]);
  const filtered = Boolean(unit || status || custom || period !== 'all');
  // The review queue is a list of its own: while it shows, the tab's list is not read, so a decision there reads no list again.
  const list = useDutyPages(listWho, filters, whoShown !== 'review');
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (list.data?.pages ?? []).flatMap((p) => p.duties).filter((r) => !seen.has(r.id) && (seen.add(r.id), true));
  }, [list.data]);
  const first = list.data?.pages[0];

  const del = useDeleteRecord('duties');
  const restore = useRestoreRecord('duties');
  const [form, setForm] = useState<DutyMode | null>(null);
  const [view, setView] = useState<DutyRow | null>(null);
  const [confirm, setConfirm] = useState<DutyRow | null>(null);
  const [importing, setImporting] = useState(false);

  // A decision takes its duty out of the queue, and with it the button that made it. Focus goes to the next duty waiting
  // (the one before when it was the last, the queue itself when none is left), so a reviewer working down the list by
  // keyboard or screen reader keeps their place.
  const queueRows = useRef(new Map<string, HTMLButtonElement>());
  const queueRegion = useRef<HTMLDivElement>(null);
  const [decided, setDecided] = useState<{ id: string; next: string | null } | null>(null);
  useEffect(() => {
    if (!decided || waiting.some((w) => w.id === decided.id)) return;
    ((decided.next && queueRows.current.get(decided.next)) || queueRegion.current)?.focus();
    setDecided(null);
  }, [decided, waiting]);

  // "Show more" adds the next page under the last row; focus goes to the first of the new rows, so the reader carries on
  // from where they were rather than starting again at the top. It is marked once the page is in, so the move waits for
  // the rows it goes to.
  const [moreFrom, setMoreFrom] = useState<number | null>(null);
  useEffect(() => {
    if (moreFrom == null || list.isFetchingNextPage) return;
    if (rows.length > moreFrom) document.getElementById(rowTitleId(rows[moreFrom].id))?.focus();
    setMoreFrom(null);
  }, [moreFrom, rows, list.isFetchingNextPage]);
  const showMore = () => {
    const from = rows.length;
    const waiting = stillWaiting();
    list.fetchNextPage().then((r) => { if (waiting() && !r.isFetchNextPageError) setMoreFrom(from); });
  };

  // A notification, a timeline entry or a move opens the duty it is about: from the lists when they hold it, otherwise
  // read on its own, since the lists hold only their first pages and a notice may be about duty from long ago.
  // A duty just saved opens the same way, so the lists are let finish reading it again before it is read on its own. Each
  // link opens its duty once: closing it is not undone by a list or a read that comes in after.
  const loaded = openId ? rows.find((x) => x.id === openId) ?? waiting.find((x) => x.id === openId) : undefined;
  const listsRead = (whoShown === 'review' || (list.isFetched && !list.isFetching)) && !queue.isPending;
  const opened = useQuery({
    queryKey: keys.record('duties', openId), queryFn: () => api.getRecord('duties', openId),
    enabled: Boolean(openId) && !loaded && listsRead, staleTime: 60_000, refetchOnWindowFocus: false, retry: false,
  });
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!openId) { openedFor.current = null; return; }
    if (openedFor.current === openId) return;
    const r = loaded ?? (opened.data?.id === openId ? opened.data : undefined);
    if (r) { openedFor.current = openId; setView(r); }
  }, [openId, loaded, opened.data]);
  const openFailed = Boolean(openId) && !loaded && !view && opened.isError;
  const opening = Boolean(openId) && !view && !openFailed;

  // The open duty as the lists hold it now, so a decision made on it (here or by someone else) shows without reopening.
  // Whichever is newer wins: a decision just made is ahead of a list still being read again.
  const listed = view ? rows.find((r) => r.id === view.id) ?? waiting.find((r) => r.id === view.id) : undefined;
  const viewed = view ? (listed && listed.version >= view.version ? listed : view) : null;

  // A duty moves on with its files (ADR-0024 §3). After one is added, described or removed, the open duty is read again,
  // so an edit or a decision made from here is on the duty as it stands. Only while it is still the one open: a read
  // that comes back after the duty was closed does not open it again.
  const refreshView = useCallback((id: string) => {
    void api.getRecord('duties', id).then((fresh) => setView((v) => (v && v.id === id ? fresh : v))).catch(() => undefined);
  }, []);

  const goTo = (entry: MovedEntry) => { setView(null); setOpenId(''); navigate(entryHref(entry.table, entry.id)); };
  const openSaved = (saved: { id: string }) => { if (saved.id) setOpenId(saved.id); };
  const editViewed = (r: DutyRow) => { setView(null); setOpenId(''); setForm({ kind: 'edit', row: r }); };
  const onView = useCallback((r: DutyRow) => setView(r), []);
  const onEdit = useCallback((r: DutyRow) => setForm({ kind: 'edit', row: r }), []);
  const onDelete = useCallback((r: DutyRow) => setConfirm(r), []);
  // The filters are cleared in one change to the address. Each of their setters starts from the address this render read,
  // so calling them one after another would keep only the last change and leave the list narrowed.
  const clearFilters = () => setSearchParams((p) => {
    const n = new URLSearchParams(p);
    for (const name of ['period', 'from', 'to', 'unit', 'status']) n.delete(name);
    return n;
  }, { replace: true });

  const own = summary.data?.mine;
  const queueTotal = queue.data ? (queue.data.units.length ? queue.data.units.reduce((n, u) => n + u.count, 0) : queue.data.total) : 0;
  const showTabs = Boolean(tabs && (tabs.recorded > 0 || tabs.units > 0)) || reviewer || whoShown === 'review';
  // While there are tabs, whichever view shows is their one panel, named by the tab that shows it.
  const panel = showTabs ? { id: PANEL, role: 'tabpanel', 'aria-labelledby': tabId(whoShown) } : {};
  const tabCount = whoShown === 'review' ? 0 : listWho === 'mine' ? tabs?.mine ?? 0 : listWho === 'recorded' ? tabs?.recorded ?? 0 : tabs?.units ?? 0;
  const unitChoices = summary.data?.units ?? [];
  // Days a link carried that were not used are said beside the period, so the filters show to say it.
  const showFilters = whoShown !== 'review' && (filtered || Boolean(range.ignored) || tabCount > 10);

  // The queue names only the units where something waits. A unit narrowed to that has nothing left waiting stays in the
  // choice, under the name the reader's units give it, so the choice still says what it shows.
  const queueChoices = queue.data?.units ?? [];
  const queueUnitGone = Boolean(queueUnit) && !queueChoices.some((u) => u.id === queueUnit);
  const queueUnitName = unitChoices.find((u) => u.id === queueUnit)?.name ?? 'That unit';

  return {
    place, toast, identity, me, setOpenId, setWho, range, custom, unit, setUnit, status, setStatus, queueUnit, setQueueUnit, summary, tabs, queue, reviewer,
    waiting, whoShown, listWho, filtered, list, rows, first, del, restore, form, setForm, setView, confirm, setConfirm, importing, setImporting, queueRows,
    queueRegion, setDecided, showMore, opened, openFailed, opening, viewed, goTo, refreshView, openSaved, editViewed, onView, onEdit, onDelete, clearFilters, own, queueTotal, showTabs,
    panel, unitChoices, showFilters, queueChoices, queueUnitGone, queueUnitName,
  };
}
