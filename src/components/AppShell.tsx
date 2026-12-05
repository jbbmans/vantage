import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { installTelemetry, track } from '@/lib/telemetry';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight, Bell, Building2, Check, ChevronDown, ChevronsLeft, ChevronsRight, ChevronsUpDown, CloudOff, FlaskConical, KeyRound, Keyboard, LifeBuoy, LogOut, Menu as MenuIcon, Moon,
  Plus, RefreshCw, Search, Settings2, ShieldCheck, Sparkles, Sun, Users, WifiOff, X,
} from 'lucide-react';
import { HOME, groupFor, pageFor, placeName, type Count, type NavGroup, type NavPage } from '@/config/nav';
import { useNav } from '@/lib/useNav';
import { cn, initials, timeAgo, useMediaQuery } from '@/lib/utils';
import { centerInStrip, isTextEntry, keepFocusClear, ownsKeys, shortcutsOn } from '@/lib/keyboard';
import { pageTitle } from '@/lib/title';
import { Badge, Kbd, Skeleton, Tooltip } from '@/components/ui/primitives';
import Logo, { Mark } from '@/components/Logo';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/Menu';
import * as Popover from '@radix-ui/react-popover';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import QuickLog from '@/components/QuickLog';
import OutboxDialog from '@/components/OutboxDialog';
import type { PaletteAction } from '@/components/CommandPalette';
import ShortcutsDialog from '@/components/ShortcutsDialog';
import { ActivityBar } from '@/components/ui/motion';
import SudoDialog, { type SudoRequest } from '@/components/SudoDialog';
import IdleGuard from '@/components/IdleGuard';
import ErrorBoundary from '@/components/ErrorBoundary';
import { AnnouncementBanner } from '@/components/AnnouncementBanner';
import TabBar from '@/components/TabBar';
import { TutorialProvider } from '@/lib/tutorials';
import { useTutorials } from '@/lib/tutorialContext';
import { useAfterPage } from '@/lib/later';
import { OutboxContext } from '@/components/outboxContext';
import { useIdentity, useNotifications, useSavePrefs, signOutEverywhere, keys, invalidateDomains, useOpenTaskCount, useThreadCount, useDrafts } from '@/lib/queries';
import * as api from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { flushOutbox, onOutboxChange, outbox } from '@/lib/outbox';
import { resolveTheme, storedTheme } from '@/lib/theme';
import { VERSION } from '@/lib/version';
import WhatsNewDialog, { useWhatsNew } from '@/components/WhatsNewDialog';
import { useBuildWatch } from '@/lib/build';
import { useView, roleLine, viewLabel } from '@/lib/view';
import { NOTICE_KINDS, isNoticeKind, type NoticeRow } from '../../shared/notifications';
import { THREADS_COUNTED } from '../../shared/api/correspondence';
import { RECORD_COUNTED } from '../../shared/recordLists';

/** What the header says about where you are: the group and the page, or a page and what it is for. */
// A page about one thing (a case, an entry) is named for what it is, under its group, not "Vantage".
const DETAIL_PAGES: Array<[RegExp, string]> = [[/^\/work\/items\/[^/]+/, 'Case'], [/^\/records\/[^/]+\/[^/]+/, 'Item'], [/^\/records\/[^/]+/, 'Entry'], [/^\/support\/[^/]+/, 'Request']];

function placeOf(pathname: string): { title: string; detail: string; group?: string } {
  const page = pageFor(pathname);
  const group = groupFor(pathname);
  const detail = DETAIL_PAGES.find(([re]) => re.test(pathname));
  if (detail) return { title: detail[1], detail: '', group: group?.label };
  if (page && group && group.pages.length > 1) return { title: page.label, detail: page.hint, group: group.label };
  if (page) return { title: page.label, detail: page.hint };
  if (group) return { title: group.label, detail: group.hint };
  return { title: 'Vantage', detail: '' };
}

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true); const down = () => setOnline(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

function useOutboxCount(userId: string | undefined) {
  const [count, setCount] = useState(0);
  useEffect(() => { if (!userId) { setCount(0); return; } const refresh = () => outbox.count(userId).then(setCount); refresh(); return onOutboxChange(refresh); }, [userId]);
  return count;
}

function ViewSwitcher({ mobile }: { mobile: boolean }) {
  const { data: identity } = useIdentity();
  const { view, views, setView } = useView(identity);
  const [open, setOpen] = useState(false);
  const keysOn = shortcutsOn(identity?.prefs);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const step = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const navigate = useNavigate();
  useEffect(() => {
    const show = () => { if (trigger.current?.offsetParent) setOpen(true); };
    window.addEventListener('vantage:open-views', show);
    return () => window.removeEventListener('vantage:open-views', show);
  }, []);
  const childCount = (id: string) => views.find((v) => v.id === id)?.teams || 0;
  const parent = view?.parent_id ? views.find((v) => v.id === view.parent_id) : null;
  const caption = !view ? identity?.instance.organizationName || 'Workspace' : childCount(view.id) ? `Command · ${childCount(view.id)} ${childCount(view.id) === 1 ? 'team' : 'teams'}` : parent ? viewLabel(parent) : identity?.instance.organizationName || 'Workspace';
  const badge = (viewLabel(view) || identity?.instance.organizationName || 'V').replace(/^the\s+/i, '').slice(0, 3).toUpperCase();
  if (!views.length) {
    return (
      <div className="mx-3 mb-3 mt-1 rounded-[5px] bg-white/[.03] p-1 ring-1 ring-white/[.08]">
        <button type="button" onClick={() => navigate('/settings')} className="flex w-full items-center gap-2.5 rounded-[4px] bg-white/[.04] px-2.5 py-2 text-left hover:bg-white/[.08]">
          <span className="min-w-0 flex-1"><span className="block truncate text-[11px] leading-tight text-white/55">{identity?.instance.organizationName || 'Workspace'}</span><span className="block truncate text-sm font-medium leading-tight text-white">No unit yet</span></span>
        </button>
      </div>
    );
  }
  return (
    <div className="mx-3 mb-3 mt-1 rounded-[5px] bg-white/[.03] p-1 ring-1 ring-white/[.08]">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button ref={trigger} type="button" aria-label={`Viewing ${viewLabel(view)}. Switch view`} aria-keyshortcuts={keysOn ? 'v' : undefined} data-testid="view-switcher"
            className="group flex w-full items-center gap-2.5 rounded-[4px] bg-white/[.04] px-2.5 py-2 text-left transition-colors hover:bg-white/[.08]">
            <span key={view?.id} className="view-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] bg-rail-active text-2xs font-semibold tracking-[0.06em] text-white ring-1 ring-inset ring-marker/45">{badge}</span>
            <span key={`${view?.id}-label`} className="view-label min-w-0 flex-1">
              <span className="block truncate text-[11px] leading-tight text-white/55">{caption}</span>
              <span className="block truncate text-sm font-medium leading-tight text-white">{viewLabel(view)}</span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-white/40 transition-transform duration-300 group-hover:scale-110" aria-hidden />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side={mobile ? 'bottom' : 'right'} align="start" sideOffset={mobile ? 6 : 14} collisionPadding={12} onOpenAutoFocus={(e) => { e.preventDefault(); list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus(); }}
            className="z-50 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-1.5 shadow-pop animate-scale-in focus:outline-none">
            <p className="px-2.5 pb-1.5 pt-1 text-2xs font-semibold uppercase tracking-[0.14em] text-ink-3">Views</p>
            <ul ref={list} onKeyDown={step} className="stagger max-h-[60vh] space-y-0.5 overflow-y-auto p-0.5" role="listbox" aria-label="Views">
              {views.map((v, i) => {
                const kids = childCount(v.id);
                const selected = v.id === view?.id;
                return (
                  <li key={v.id} style={{ '--i': i } as React.CSSProperties}>
                    <button type="button" role="option" aria-selected={selected} onClick={() => { setView(v.id); setOpen(false); track('view.switched', { depth: Math.min(v.depth, 3), whole: kids > 0 }); }}
                      className={cn('flex w-full items-center gap-2.5 rounded-sm py-2 pr-2.5 text-left text-sm transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40', selected && 'bg-accent-soft')}
                      style={{ paddingLeft: `${10 + v.depth * 18}px` }}>
                      <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-sm', kids ? 'bg-deep text-white' : 'bg-surface-3 text-ink-2')}>
                        {kids ? <Building2 className="h-3.5 w-3.5" aria-hidden /> : <Users className="h-3.5 w-3.5" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-ink">{v.short_name || v.name}</span>
                        <span className="block truncate text-2xs text-ink-3">{kids ? `Whole command · ${kids} ${kids === 1 ? 'team' : 'teams'}` : v.member ? 'Your team' : 'Team'}{v.level === 'full' ? ' · leading' : ''}</span>
                      </span>
                      {selected && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

// The command palette and the tutorial panel are drawn only once opened: their code loads after the page.
const loadPalette = () => import('@/components/CommandPalette');
const loadTutorialPanel = () => import('@/components/TutorialPanel');

/** Where a notice opens: its own link when it is one of ours, otherwise the notifications page, where it is listed. */
const noticeHref = (n: NoticeRow) => (n.action_url && n.action_url.startsWith('/') && !n.action_url.startsWith('//') ? n.action_url : '/notifications');

/** What a notice that stands for several events adds ("3 new comments"), unless its title already says so. */
function noticeCount(n: NoticeRow): string | null {
  if (!n.count || n.count < 2 || !isNoticeKind(n.kind)) return null;
  const spec = NOTICE_KINDS[n.kind];
  if (!('many' in spec)) return null;
  const text = `${n.count} ${spec.many}`;
  return n.title === text ? null : text;
}

/** A plain click follows a link here; a click that opens a new tab or window leaves this page as it is. */
const plainClick = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * What the status line says when notices arrive between polls: how many more are unread than at the last poll. Never on
 * the first load, nor when the person changes; reading notices only lowers the count, so it never speaks for that.
 */
function useArrivals(unread: number | undefined, userId: string | undefined): string {
  const last = React.useRef<{ user: string | undefined; unread: number } | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (unread === undefined) return;
    const before = last.current;
    last.current = { user: userId, unread };
    if (!before || before.user !== userId || unread <= before.unread) return;
    const n = unread - before.unread;
    // Cleared first, so the same words said twice in a row are said again.
    setSaid('');
    const t = window.setTimeout(() => setSaid(`${n} new ${n === 1 ? 'notification' : 'notifications'}`), 120);
    return () => window.clearTimeout(t);
  }, [unread, userId]);
  return said;
}

function NotificationBell() {
  const { data, error, isPending, isRefetchError, refetch } = useNotifications();
  const { data: identity } = useIdentity();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const following = React.useRef(false);
  const content = React.useRef<HTMLDivElement>(null);
  const headingId = React.useId();
  const unread = data?.unread ?? 0;
  const rows: NoticeRow[] = data?.rows ?? [];
  const arrivals = useArrivals(data?.unread, identity?.user.id);

  // Following a notice (or "See all") closes the bell and puts focus on the page it opened, not back on the bell.
  const follow = (e: React.MouseEvent, n?: NoticeRow) => {
    if (n && !n.read_at) api.markRead(n.id).catch(() => undefined).finally(() => qc.invalidateQueries({ queryKey: keys.notifications }));
    if (!plainClick(e)) return;
    following.current = true;
    setOpen(false);
    window.requestAnimationFrame(() => {
      following.current = false;
      const main = document.getElementById('main');
      if (main && (!document.activeElement || document.activeElement === document.body)) main.focus({ preventScroll: true });
    });
  };
  const markAll = async () => {
    try { await api.markAllRead(); } catch (e) { toast.error(api.errorText(e)); }
    await qc.invalidateQueries({ queryKey: keys.notifications });
    // The button goes once nothing is unread; focus stays in the bell rather than falling to the page.
    if (!document.activeElement || document.activeElement === document.body) content.current?.focus();
  };

  let body: React.ReactNode;
  if (!data && error) {
    body = (
      <div className="px-3 py-6 text-center">
        <p className="text-sm font-medium text-ink">Your notifications could not load.</p>
        <p className="mt-0.5 text-xs text-ink-3">{api.errorText(error)}</p>
        <button type="button" onClick={() => refetch()} className="tap mt-2 inline-flex items-center rounded-md px-2 py-1.5 text-xs font-medium text-accent hover:underline">Try again</button>
      </div>
    );
  } else if (isPending) {
    body = <div className="space-y-2 p-2.5"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>;
  } else if (rows.length === 0) {
    body = (
      <div className="flex flex-col items-center px-4 py-10 text-center">
        <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-surface-2 text-ink-3"><Bell className="h-4 w-4" aria-hidden /></span>
        <p className="text-sm font-medium text-ink">You are caught up</p>
        <p className="mt-0.5 text-xs text-ink-3">Questions and reviews asked of you, decisions on your records and mentions land here.</p>
      </div>
    );
  } else {
    body = (
      <ul aria-labelledby={headingId} className="space-y-0.5">
        {rows.map((n) => {
          const count = noticeCount(n);
          return (
            <li key={n.id}>
              <Link to={noticeHref(n)} onClick={(e) => follow(e, n)}
                className={cn('flex w-full items-start gap-3 rounded-[4px] px-2.5 py-2.5 text-left transition-colors hover:bg-surface-2', !n.read_at && 'bg-accent-soft/50')}>
                <span className={cn('mt-1.5 badge-dot shrink-0', n.read_at ? 'bg-line-strong' : 'bg-accent')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-start gap-2">
                    <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium text-ink">{n.title}</span>
                    {!n.read_at && <Badge tone="accent" className="shrink-0 px-1.5 py-0 text-2xs">New</Badge>}
                  </span>
                  {n.label && <span className="mt-0.5 block truncate text-sm text-ink-2">{n.label}</span>}
                  {n.message && <span className="mt-0.5 block text-xs leading-snug text-ink-2">{n.message}</span>}
                  <span className="mt-1 block text-2xs text-ink-3">
                    {count && `${count} · `}
                    {n.org_name && <><span className="sr-only">Unit Instance: </span>{n.org_name} · </>}
                    <time dateTime={n.created_at}>{timeAgo(n.created_at)}</time>
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) refetch(); }}>
        <Popover.Trigger asChild>
          {/* 36px to the eye; its hit area reaches 44px, for a thumb. */}
          <button type="button" className="relative flex h-9 w-9 items-center justify-center rounded-[4px] text-ink-2 transition-colors before:absolute before:-inset-1 before:content-[''] hover:bg-white/[.07] hover:text-ink" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} data-tutorial="notifications-bell">
            <Bell className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden />
            {/* Attention, so scarlet: the signal colour, ringed in the bar's navy. */}
            {unread > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-[3px] bg-signal px-1 text-[10px] font-semibold text-signal-ink ring-2 ring-frame" aria-hidden>{unread > 9 ? '9+' : unread}</span>}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content ref={content} aria-labelledby={headingId} align="end" sideOffset={10} collisionPadding={12}
            onCloseAutoFocus={(e) => { if (following.current) e.preventDefault(); }}
            className="z-50 flex w-[min(calc(100vw-1.5rem),400px)] flex-col overflow-hidden rounded-xl bg-surface shadow-pop animate-scale-in focus:outline-none">
            <div className="flex items-center justify-between gap-3 px-4 pb-1.5 pt-3">
              <h2 id={headingId} className="text-md font-semibold text-ink">Notifications</h2>
              {unread > 0 && <button type="button" onClick={markAll} className="tap -mr-2 inline-flex items-center rounded-md px-2 py-1.5 text-xs font-medium text-accent hover:underline">Mark all read</button>}
            </div>
            {data && isRefetchError && <p className="px-4 pb-1.5 text-xs text-ink-3">Newer notices could not be checked just now.</p>}
            <div className="max-h-[60vh] overflow-y-auto px-1.5 pb-1.5">{body}</div>
            <div className="flex justify-end border-t border-line px-2 py-1">
              <Link to="/notifications" onClick={(e) => follow(e)} className="tap inline-flex items-center rounded-md px-2 py-1.5 text-xs font-medium text-accent hover:underline">See all</Link>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {/* Outside the bell and always here, so a screen reader hears new arrivals whether the bell is open or not. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{arrivals}</div>
    </>
  );
}

function surfaceOf(pathname: string, search: string): string {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (under('/work/correspondence')) return 'correspondence';
  if (under('/work/tasks') || under('/work/projects')) return 'tasks';
  if (under('/work')) return 'queue';
  if (under('/reports/analysis')) return 'reports';
  if (under('/reports')) return 'studio';
  if (under('/career/readiness')) return 'readiness';
  if (under('/reference')) { const tab = new URLSearchParams(search).get('tab'); return tab === 'diagnose' || !tab ? 'diagnose' : 'reference'; }
  const map: Record<string, string> = {
    '': 'dashboard', records: 'records', record: 'records', goals: 'goals', career: 'career',
    maradmins: 'maradmins', team: 'team', settings: 'settings', operator: 'operator', console: 'operator', admin: 'operator', help: 'help', support: 'help',
    notifications: 'notifications',
  };
  return map[pathname.split('/')[1] || ''] || 'dashboard';
}

/** The figures beside a group's pages, fetched only while you are in that group (its pages fetch them anyway). */
function useCounts(group: string | undefined): Record<Count, number | string> {
  // Every open task the reader may read, counted by the server rather than read whole.
  const tasks = useOpenTaskCount(group === 'work');
  // Counted by the server over every thread the reader may read, not the length of a page.
  const threads = useThreadCount({ state: 'awaiting_reply' }, group === 'work');
  // Every draft waiting on the person, of every kind (ADR-0030), as the Drafts page counts them.
  const drafts = useDrafts(group === 'records');
  return {
    // The server stops counting at RECORD_COUNTED and THREADS_COUNTED and says when there are more.
    tasks: tasks.data?.total_more ? `${RECORD_COUNTED}+` : tasks.data?.total ?? 0,
    mail: threads.data?.total_more ? `${THREADS_COUNTED}+` : threads.data?.total ?? 0,
    drafts: drafts.data?.waiting ?? 0,
  };
}

/** The shell, inside the tutorials it offers (ADR-0034): the page header, the palette and the panel all read them. */
export default function AppShell() {
  return <TutorialProvider><Shell /></TutorialProvider>;
}

function Shell() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const savePrefs = useSavePrefs();
  const location = useLocation();

  useEffect(() => keepFocusClear(), []);
  useEffect(() => { installTelemetry(); track('session.started', { returning: document.referrer.includes(window.location.host) }); }, []);
  useEffect(() => { track('surface.viewed', { surface: surfaceOf(location.pathname, location.search) }); }, [location.pathname, location.search]);
  const navigate = useNavigate();
  const online = useOnline();
  const userId = identity?.user.id;
  const pending = useOutboxCount(userId);
  const [queueOpen, setQueueOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // The phone's menu gives focus back to the control that opened it, or, when a page was chosen in it, to that page.
  const drawerOpener = React.useRef<Element | null>(null);
  const drawerLeaving = React.useRef(false);
  const drawerOpen = React.useRef(false);
  drawerOpen.current = drawer;
  const openDrawer = useCallback(() => { drawerOpener.current = document.activeElement; setDrawer(true); }, []);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('vantage.rail') === 'collapsed'; } catch { return false; } });
  const [quickLog, setQuickLog] = useState(false);
  const [quickLogSeed, setQuickLogSeed] = useState('');
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [whatsNew, setWhatsNew] = useState(false);
  const news = useWhatsNew(identity?.user?.created_at);
  const openWhatsNew = () => { setWhatsNew(true); news.markSeen(); };
  const [sudoOpen, setSudoOpen] = useState<null | SudoRequest>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => resolveTheme(identity?.prefs.theme || storedTheme()));
  const updateReady = useBuildWatch();

  useEffect(() => { setTheme(resolveTheme(identity?.prefs.theme || storedTheme())); }, [identity?.prefs.theme]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll reset on path change only
  useEffect(() => { if (drawerOpen.current) drawerLeaving.current = true; setDrawer(false); if (!location.hash) window.scrollTo({ top: 0 }); }, [location.pathname]);
  // The drawer is the phone's and the tablet's; a window widened past it has the rail, and nothing left open behind it.
  const desk = useMediaQuery('(min-width: 1024px)');
  useEffect(() => { if (desk) setDrawer(false); }, [desk]);
  const place = placeOf(location.pathname);
  // The tab says where the page is, as the header does: "Awards · Records · Vantage", never two pages called "Overview".
  // A page that names itself (no page here) keeps its name.
  useEffect(() => { document.title = pageTitle([...new Set([place.title, place.group, 'Vantage'].filter(Boolean))].join(' · ')); }, [place.title, place.group]);

  const flush = useCallback(async () => {
    if (!userId) return;
    const result = await flushOutbox((payload) => api.createRecord('activities', payload), userId);
    if (result.sent) {
      invalidateDomains(qc, 'activity');
      toast.success(`${result.sent} queued ${result.sent === 1 ? 'entry' : 'entries'} synced.`);
    }
  }, [qc, toast, userId]);
  useEffect(() => { if (online) flush(); }, [online, flush]);

  const openQuickLog = useCallback((seed = '') => { setQuickLogSeed(seed); setQuickLog(true); }, []);
  useEffect(() => {
    const h = (e: Event) => openQuickLog((e as CustomEvent<string>).detail || '');
    window.addEventListener('vantage:open-quick-log', h);
    const sudoHandler = (e: Event) => setSudoOpen((e as CustomEvent<SudoRequest>).detail);
    window.addEventListener('vantage:sudo-required', sudoHandler);
    return () => { window.removeEventListener('vantage:open-quick-log', h); window.removeEventListener('vantage:sudo-required', sudoHandler); };
  }, [openQuickLog]);

  const demo = identity?.demo || null;
  const idleSignOut = useCallback(() => { api.logout().catch(() => {}).finally(() => window.dispatchEvent(new CustomEvent('vantage:signed-out'))); }, []);
  // What this person may open, and so what the sidebar, the palette and the shortcuts offer.
  const { view } = useView(identity);
  const { groups, footer, visibleNav, teams } = useNav();
  const activeGroup = groupFor(location.pathname);
  const goKeys = useMemo(() => [
    ...visibleNav.filter((p) => p.key).map((p) => ({ key: p.key!, to: p.to })),
    ...groups.map((g) => ({ key: g.key, to: g.pages[0].to })),
  ], [visibleNav, groups]);
  const counts = useCounts(activeGroup?.id);
  const keysOn = shortcutsOn(identity?.prefs);

  useEffect(() => {
    // The G chord's second key, listened for once and for a moment after G.
    let second: ((next: KeyboardEvent) => void) | null = null;
    let expiry = 0;
    const disarm = () => {
      if (second) window.removeEventListener('keydown', second, true);
      second = null;
      window.clearTimeout(expiry);
    };
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPalette((v) => !v); return; }
      // A single key is a shortcut only when the person has them on, nothing has handled it already, and it was not
      // pressed in a field, a dialog, a menu or a list, all of which take typed letters themselves (WCAG 2.1.4).
      if (!keysOn || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextEntry(event.target) || ownsKeys(event.target)) return;
      if (event.key === 'n') { event.preventDefault(); openQuickLog(''); }
      else if (event.key === '/') { event.preventDefault(); setPalette(true); }
      else if (event.key === '?') { event.preventDefault(); setShortcuts((v) => !v); }
      else if (event.key === '[') { event.preventDefault(); toggleRail(); }
      else if (event.key === 'v' && identity?.views && identity.views.length > 1) {
        event.preventDefault();
        if (!window.matchMedia('(min-width: 1024px)').matches) openDrawer();
        else if (collapsed) toggleRail();
        window.setTimeout(() => window.dispatchEvent(new Event('vantage:open-views')), 80);
      }
      else if (event.key === 'g') {
        disarm();
        second = (next) => {
          disarm();
          // The second key passes the same checks as the first: G, then a click into a field and typing, types.
          if (next.metaKey || next.ctrlKey || next.altKey || isTextEntry(next.target) || ownsKeys(next.target)) return;
          const hit = goKeys.find((i) => i.key === next.key);
          if (!hit) return;
          // Taken here, before the page or this shell's own handler sees it: G G goes to Goals, and does not start G again.
          next.preventDefault();
          next.stopImmediatePropagation();
          navigate(hit.to);
        };
        window.addEventListener('keydown', second, true);
        expiry = window.setTimeout(disarm, 1200);
      }
    };
    const openPalette = () => setPalette(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('vantage:open-palette', openPalette);
    return () => { disarm(); window.removeEventListener('keydown', onKey); window.removeEventListener('vantage:open-palette', openPalette); };
  }, [navigate, openQuickLog, openDrawer, goKeys, identity?.views, collapsed, keysOn]);

  const switchPersona = async (persona: 'marine' | 'leader') => {
    try { await api.demoPersona(persona); qc.clear(); navigate('/'); qc.invalidateQueries(); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const startOver = async () => {
    try { await api.demoReset(); qc.clear(); navigate('/'); qc.invalidateQueries(); toast.success('A fresh synthetic workspace is ready.'); }
    catch (e) { toast.error(api.errorText(e)); }
  };

  const tutorials = useTutorials();
  const paletteCode = useAfterPage(loadPalette, palette, () => { setPalette(false); toast.error('Search could not load. Try again once you are online.'); });
  const tutorialCode = useAfterPage(loadTutorialPanel, Boolean(tutorials?.active), () => { tutorials?.close(); toast.error('The tutorial could not load. Try again once you are online.'); });
  const CommandPalette = paletteCode?.default;
  const TutorialPanel = tutorialCode?.default;
  const toggleTheme = () => { const next = theme === 'dark' ? 'light' : 'dark'; setTheme(next); savePrefs.mutate({ theme: next }); };
  // What ⌘K can do besides go somewhere: the things people otherwise hunt through menus for.
  const paletteActions: PaletteAction[] = [
    { id: 'theme', title: theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme', keywords: 'theme dark light mode appearance', run: toggleTheme },
    { id: 'shortcuts', title: 'Keyboard shortcuts', subtitle: keysOn ? 'Press ? anywhere' : 'Turned off; turn them on here', keywords: 'keys hotkeys help single key', run: () => setShortcuts(true) },
    { id: 'whats-new', title: 'What’s new in Vantage', subtitle: `v${VERSION}`, keywords: 'changes changelog release notes updates version', run: openWhatsNew },
    // Import and export, from anywhere, named as the pages name them (ADR-0016).
    { id: 'import-activities', title: 'Import activities', subtitle: `From a CSV, in ${placeName('/record/activities')}`, keywords: 'upload spreadsheet csv entries import', run: () => navigate('/record/activities?import=1') },
    { id: 'import-records', title: 'Import records', subtitle: 'Awards, training, counselings and the rest, from a Vantage export or a spreadsheet', keywords: 'upload restore spreadsheet xlsx workbook json zip awards training counseling import', run: () => navigate('/settings?tab=data&import=1') },
    { id: 'import-work', title: 'Import work', subtitle: 'Taskers and cases from a spreadsheet, into the queue', keywords: 'upload spreadsheet xlsx workbook tasker cases import', run: () => navigate('/work/queue?import=1', { state: { importFrom: location.pathname } }) },
    { id: 'export-activities', title: 'Export activities', subtitle: 'A CSV of the last 12 months, which imports back without duplicates', keywords: 'download csv spreadsheet entries export', run: () => { api.downloadFile(api.reportCsvUrl({ period: 'last12' }), 'vantage-activities.csv').then((name) => toast.success(`Downloaded ${name}.`)).catch((e) => toast.error(api.errorText(e))); } },
    { id: 'export-pdf', title: 'Export my record as a PDF', subtitle: 'The last 12 months, ready for a reporting senior', keywords: 'download export pdf report jepes fitrep print', run: () => { api.downloadFile(api.reportPdfUrl({ period: 'last12', limit: 12 }), 'vantage-report.pdf').then((name) => toast.success(`Downloaded ${name}.`)).catch((e) => toast.error(api.errorText(e))); } },
    { id: 'export-everything', title: 'Export everything Vantage holds about me', subtitle: 'Settings → Your data', keywords: 'download export personal data privacy archive', run: () => navigate('/settings?tab=data') },
    // Each tutorial this person may take, by its name and the words of its steps (ADR-0034). It takes focus itself.
    ...(tutorials?.offered ?? []).map((t) => ({
      id: `tutorial-${t.id}`, title: `Tutorial: ${t.title}`, subtitle: t.outcome, ownsFocus: true,
      keywords: `tutorial how to learn guide walkthrough ${t.keywords ?? ''} ${tutorials!.stepsOf(t).map((s) => s.title).join(' ')}`,
      run: () => tutorials!.start(t.id),
    })),
  ];
  function toggleRail() { setCollapsed((c) => { const n = !c; try { localStorage.setItem('vantage.rail', n ? 'collapsed' : 'open'); } catch {} return n; }); }
  const user = identity?.user;
  const who = [user?.rank?.abbr, user?.first_name, user?.last_name].filter(Boolean).join(' ');

  const accountMenu = (trigger: React.ReactNode) => (
    <Menu>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent>
        <div className="mb-1 flex items-center gap-2.5 border-b border-line px-2.5 pb-2.5 pt-1.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] bg-rail-active text-xs font-semibold text-white">{initials(user?.first_name, user?.last_name)}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-ink">{who}</span>
            <span className="block truncate text-xs text-ink-3">{view ? `${roleLine(identity, view)} · ${viewLabel(view)}` : 'No unit yet'}</span>
          </span>
        </div>
        <MenuItem icon={Settings2} onSelect={() => navigate('/settings')}>Settings</MenuItem>
        {!demo && identity?.orgs?.some((o) => o.status === 'active' && o.permissions.includes('org.view')) ? <MenuItem icon={ShieldCheck} onSelect={() => navigate('/console')}>Unit Manager console</MenuItem> : null}
        {!demo && identity?.platform?.roles.length ? <MenuItem icon={KeyRound} onSelect={() => navigate('/admin')}>Vantage Administrator console</MenuItem> : null}
        <MenuItem onSelect={toggleTheme} icon={theme === 'dark' ? Sun : Moon}>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</MenuItem>
        <MenuItem icon={Keyboard} onSelect={() => setShortcuts(true)}>Keyboard shortcuts</MenuItem>
        <MenuItem icon={Sparkles} onSelect={openWhatsNew}>What’s new{news.unseen && <><span className="sr-only"> (new)</span><span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" aria-hidden /></>}</MenuItem>
        {!demo && <MenuItem icon={LifeBuoy} onSelect={() => navigate('/support')}>Ask for help</MenuItem>}
        <MenuSeparator />
        {demo
          ? <MenuItem icon={RefreshCw} onSelect={() => startOver()}>Start the demo over</MenuItem>
          : <MenuItem danger icon={LogOut} onSelect={() => signOutEverywhere()}>Sign out</MenuItem>}
      </MenuContent>
    </Menu>
  );

  // Which groups are open: the one you are in, and any you opened yourself. Your choices are remembered.
  const [opened, setOpened] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('vantage.nav') || '{}'); } catch { return {}; } });
  const setGroupOpen = (id: string, open: boolean) => setOpened((current) => {
    const next = { ...current, [id]: open };
    try { localStorage.setItem('vantage.nav', JSON.stringify(next)); } catch {}
    return next;
  });
  const isOpen = (g: NavGroup) => opened[g.id] ?? g.id === activeGroup?.id;

  const badge = (count?: Count) => {
    const n = count ? counts[count] : 0;
    return n ? <span className="ml-auto rounded-[3px] bg-white/10 px-1.5 py-px font-mono text-[10px] text-white/80">{n}</span> : null;
  };
  const hint = (page: NavPage | NavGroup, wide: boolean, mobile: boolean) => (wide && !mobile && keysOn && page.key
    ? <span className="ml-auto hidden font-mono text-[10px] text-white/35 group-hover:inline" aria-hidden>G {page.key.toUpperCase()}</span> : null);
  // The page this address is, by the same lookup as the header and title, so /record/ marks Overview as /record does.
  // The rail's links are plain Links: a NavLink sets aria-current by its own prefix match, which would mark Personnel
  // (/team) on Administration → Roles (/team/roles) and leave Records unmarked on Awards (/career/awards).
  const currentPage = pageFor(location.pathname);
  const isCurrent = (page: NavPage) => currentPage?.to === page.to;
  const topItem = (page: NavPage, wide: boolean, mobile: boolean) => (
    <Tooltip key={page.to} content={!wide ? page.label : null} side="right">
      <Link to={page.to} className={cn('nav-item group', !wide && 'justify-center px-0')} aria-current={isCurrent(page) ? 'page' : undefined}>
        <page.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
        {wide && <span className="truncate">{page.label}</span>}
        {hint(page, wide, mobile)}
      </Link>
    </Tooltip>
  );

  const groupItem = (g: NavGroup, wide: boolean, mobile: boolean) => {
    const here = g.id === activeGroup?.id;
    // A narrow rail has room for the group alone; its pages are the strip at the top of the page. The icon is the page
    // you are on only when it opens that page; otherwise it is the group you are in, and the strip names the page.
    if (!wide) {
      return (
        <Tooltip key={g.id} content={g.label} side="right">
          <Link to={g.pages[0].to} className="nav-item justify-center px-0" aria-current={here ? (isCurrent(g.pages[0]) ? 'page' : 'true') : undefined} aria-label={g.label}>
            <g.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
          </Link>
        </Tooltip>
      );
    }
    const open = isOpen(g);
    const single = g.pages.length === 1;
    return (
      <div key={g.id} className="pt-0.5">
        <div className={cn('nav-item group pr-1', here && 'text-white')}>
          <g.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />
          <Link to={g.pages[0].to} onClick={() => setGroupOpen(g.id, true)} className="min-w-0 flex-1 leading-snug after:absolute after:inset-0 after:content-['']" aria-current={single && isCurrent(g.pages[0]) ? 'page' : undefined}>{g.label}</Link>
          {single && g.pages[0].away && <ArrowUpRight className="h-3 w-3 shrink-0 text-white/40" aria-hidden />}
          {hint(g, wide, mobile)}
          {!single && (
            <button type="button" onClick={() => setGroupOpen(g.id, !open)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the ${g.label} pages`}
              className="relative z-10 ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-white/45 hover:bg-white/10 hover:text-white">
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', !open && '-rotate-90')} />
            </button>
          )}
        </div>
        {!single && open && (
          <ul className="relative mb-1 mt-0.5 space-y-px before:absolute before:bottom-1.5 before:left-[20px] before:top-1.5 before:w-px before:bg-white/10" aria-label={`${g.label} pages`}>
            {g.pages.map((p) => (
              <li key={p.to}>
                {/* A console is an application of its own; the arrow says the link leaves this one. A long label wraps rather than being cut short. */}
                <Link to={p.to} className="nav-item nav-sub group" aria-current={isCurrent(p) ? 'page' : undefined}>
                  <span className="min-w-0 leading-snug">{p.label}</span>
                  {p.away && <ArrowUpRight className="h-3 w-3 shrink-0 text-white/40" aria-hidden />}
                  {badge(p.count) || hint(p, wide, mobile)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  const navList = (mobile: boolean) => {
    const wide = !collapsed || mobile;
    return (
      <nav className="flex flex-1 flex-col overflow-y-auto px-3 py-2" aria-label="Primary">
        <div className="space-y-0.5">
          {topItem(HOME, wide, mobile)}
          {groups.filter((g) => !g.foot).map((g) => groupItem(g, wide, mobile))}
        </div>
        <div className="mt-auto space-y-0.5 pt-5">
          {groups.filter((g) => g.foot).map((g) => groupItem(g, wide, mobile))}
          {footer.map((p) => topItem(p, wide, mobile))}
        </div>
      </nav>
    );
  };

  // The pages of the group you are in, along the top of the page, where the sidebar does not list them.
  const strip = activeGroup ? groups.find((g) => g.id === activeGroup.id)?.pages ?? [] : [];
  const sectionStrip = strip.length > 1 ? (
    // On the navy ground, above the masthead (index.css): the page you are on is the white tab.
    <nav data-strip aria-label={`${activeGroup!.label} pages`} className={cn('on-navy no-print page -mt-3 mb-6 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]', !collapsed && 'lg:hidden')}>
      {strip.map((p) => (
        <Link key={p.to} to={p.to} aria-current={isCurrent(p) ? 'page' : undefined}
          className={cn('flex shrink-0 items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition-colors', isCurrent(p) ? 'bg-ink text-rail ring-ink' : 'bg-white/[.04] text-ink-2 ring-white/10 hover:text-ink hover:ring-white/25')}>
          {p.label}
          {p.away && <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden />}
          {p.count && counts[p.count] ? <span className={cn('rounded-[3px] px-1.5 font-mono text-[10px]', isCurrent(p) ? 'bg-rail/10' : 'bg-white/10 text-ink-2')}>{counts[p.count]}</span> : null}
        </Link>
      ))}
    </nav>
  ) : null;
  // The strip scrolls to the page you are on by itself; scrollIntoView would also move where the first Tab starts.
  useEffect(() => { centerInStrip(document.querySelector('[data-strip] a[aria-current="page"]')); }, [location.pathname]);

  const workspace = (wide: boolean, mobile = false) => wide ? <ViewSwitcher mobile={mobile} /> : null;

  // The coat's navy, plain: no glow, no gradient. The top bar and the masthead stand on the same colour.
  const railBackground = 'bg-frame';

  return (
    <OutboxContext.Provider value={{ pending, flush }}>
      <div className="flex min-h-[100dvh] bg-canvas">
        <a href="#main" className="skip-link">Skip to content</a>
        <ActivityBar />
        <aside className={cn('no-print sticky top-0 hidden h-[100dvh] shrink-0 flex-col border-r border-white/[.07] transition-[width] duration-300 [transition-timing-function:var(--ease-spring)] lg:flex', railBackground, collapsed ? 'w-[72px]' : 'w-[248px]')}>
          <div className={cn('flex h-[60px] shrink-0 items-center border-b border-white/[.07] px-5', collapsed && 'justify-center px-0')}>
            {collapsed ? <Mark size={26} reversed /> : <Logo size={24} reversed />}
          </div>
          <div className="h-3 shrink-0" aria-hidden />
          {workspace(!collapsed)}
          {navList(false)}
          <div className="border-t border-white/[.07] p-3">
            {!collapsed ? (
              <div className="flex items-center gap-1">
                {accountMenu(
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[4px] px-2 py-1.5 text-left transition-colors hover:bg-white/[.06]" aria-label={news.unseen ? 'Account menu. Something new in Vantage' : 'Account menu'}>
                    <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-white/10 text-2xs font-semibold text-white ring-1 ring-inset ring-white/10">{initials(user?.first_name, user?.last_name)}{news.unseen && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-marker ring-2 ring-frame" aria-hidden />}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-white">{who}</span>
                      <span className="block truncate text-2xs text-white/60">{roleLine(identity, view)}</span>
                    </span>
                  </button>,
                )}
                <Tooltip content={keysOn ? 'Collapse  [' : 'Collapse'} side="right">
                  <button type="button" onClick={toggleRail} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] text-white/50 transition-colors hover:bg-white/[.06] hover:text-white" aria-label="Collapse navigation"><ChevronsLeft className="h-4 w-4" /></button>
                </Tooltip>
              </div>
            ) : (
              <Tooltip content={keysOn ? 'Expand  [' : 'Expand'} side="right">
                <button type="button" onClick={toggleRail} className="flex h-9 w-full items-center justify-center rounded-[4px] text-white/50 transition-colors hover:bg-white/[.06] hover:text-white" aria-label="Expand navigation"><ChevronsRight className="h-4 w-4" /></button>
              </Tooltip>
            )}
          </div>
        </aside>

        {/* The phone's menu is a dialog: focus goes in, to the page you are on, and stays in until it closes; Escape or a tap
            beside it closes it, and the page behind is out of reach meanwhile. */}
        <DialogPrimitive.Root open={drawer} onOpenChange={setDrawer}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="no-print fixed inset-0 z-50 bg-deep/60 backdrop-blur-sm animate-fade-in lg:hidden" />
            <DialogPrimitive.Content aria-describedby={undefined}
              className={cn('no-print fixed inset-y-0 left-0 z-50 flex w-[min(86vw,292px)] flex-col shadow-modal animate-slide-in-left focus:outline-none lg:hidden', railBackground)}
              onOpenAutoFocus={(e) => {
                const here = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('nav a[aria-current="page"]');
                if (here) { e.preventDefault(); here.focus(); }
              }}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                const from = drawerOpener.current;
                drawerOpener.current = null;
                if (drawerLeaving.current) { drawerLeaving.current = false; document.getElementById('main')?.focus({ preventScroll: true }); return; }
                // The tab bar steps aside while the drawer is open, so its More button is drawn again; find it by its mark.
                const mark = from instanceof HTMLElement ? from.dataset.drawerOpener : undefined;
                const back = from instanceof HTMLElement && from.isConnected ? from : mark ? document.querySelector<HTMLElement>(`[data-drawer-opener="${mark}"]`) : null;
                back?.focus({ preventScroll: true });
              }}
              onClick={(e) => {
                // A page chosen here, even the one already open, closes the menu.
                if ((e.target as HTMLElement).closest('a[href]') && plainClick(e)) { drawerLeaving.current = true; setDrawer(false); }
              }}>
              <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
              <aside className="flex min-h-0 flex-1 flex-col">
                <div className="mb-3 flex h-[60px] shrink-0 items-center gap-2 border-b border-white/[.07] px-5">
                  <Logo size={24} reversed />
                  <DialogPrimitive.Close className="ml-auto rounded-[4px] p-2 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Close menu"><X className="h-4 w-4" /></DialogPrimitive.Close>
                </div>
                {workspace(true, true)}
                {navList(true)}
              </aside>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* The top bar is the rail's navy, so the two read as one frame; what it holds takes the dark tokens (on-navy). */}
          <header className="on-navy no-print sticky top-0 z-30 flex h-[60px] items-center gap-3 border-b border-white/[.07] bg-frame px-3 sm:px-5 lg:px-8">
            <button type="button" className="rounded-[4px] p-1.5 text-ink-2 hover:bg-white/[.07] hover:text-ink lg:hidden" onClick={openDrawer} aria-label="Open menu" aria-haspopup="dialog" data-drawer-opener="menu"><MenuIcon className="h-5 w-5" /></button>
            <p className="flex min-w-0 items-baseline gap-2">
              {place.group && <><span className="hidden shrink-0 text-[15px] text-ink-3 sm:inline">{place.group}</span><span className="hidden shrink-0 text-marker/70 sm:inline" aria-hidden>/</span></>}
              <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">{place.title}</span>
              {!place.group && place.detail && <><span className="hidden shrink-0 text-marker/70 sm:inline" aria-hidden>/</span><span className="hidden truncate text-sm text-ink-3 sm:inline">{place.detail}</span></>}
            </p>
            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              {!online && <Tooltip content="Offline. New entries queue on this device."><span className="flex h-8 items-center gap-1.5 rounded-[4px] bg-warn/10 px-3 text-xs font-medium text-warn ring-1 ring-warn/25"><WifiOff className="h-3.5 w-3.5" /><span className="hidden sm:inline">Offline</span></span></Tooltip>}
              {online && pending > 0 && <button type="button" onClick={() => setQueueOpen(true)} title="Entries waiting to sync" className="flex h-8 items-center gap-1.5 rounded-[4px] bg-info/10 px-3 text-xs font-medium text-info ring-1 ring-info/25 hover:bg-info/15"><CloudOff className="h-3.5 w-3.5" />{pending} queued</button>}
              <button type="button" onClick={() => setPalette(true)} className="flex h-9 items-center gap-2 rounded-[4px] bg-white/[.05] px-3 text-sm text-ink-3 ring-1 ring-inset ring-white/[.12] transition-[box-shadow,color,background-color] hover:bg-white/[.08] hover:text-ink-2 hover:ring-white/25 md:w-64 lg:w-80" aria-label="Search" data-tutorial="search">
                <Search className="h-4 w-4 shrink-0" aria-hidden /><span className="hidden md:inline">Search work, records, reference…</span><span className="ml-auto hidden lg:inline"><Kbd>⌘K</Kbd></span>
              </button>
              {/* Below the large breakpoint the tab bar carries this, in reach of a thumb. The one global action, so the signal colour. */}
              <button type="button" onClick={() => openQuickLog('')} aria-label="Log activity" data-tutorial="log-activity"
                className="group hidden h-9 items-center gap-2 rounded-[4px] bg-signal pl-3 pr-1 lg:flex text-sm font-semibold text-signal-ink shadow-[inset_0_-1px_0_rgb(0_0_0/.25)] transition-[filter,transform] hover:brightness-[1.1] xl:pl-3.5">
                <span className="hidden xl:inline">Log activity</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-[3px] bg-black/15 transition-transform duration-200 group-hover:rotate-90"><Plus className="h-4 w-4" /></span>
              </button>
              <NotificationBell />
              {accountMenu(
                <button type="button" className="relative flex h-9 w-9 items-center justify-center rounded-[4px] bg-white/10 text-xs font-semibold text-white ring-1 ring-inset ring-white/15 transition-[filter] hover:brightness-125 lg:hidden" aria-label={news.unseen ? 'Account menu. Something new in Vantage' : 'Account menu'}>{initials(user?.first_name, user?.last_name)}{news.unseen && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-marker ring-2 ring-frame" aria-hidden />}</button>,
              )}
            </div>
          </header>

          {demo && (
            <div role="region" aria-label="Synthetic demo" className="no-print flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2 text-sm text-ink sm:px-6 lg:px-8">
              {/* One row on a phone: what this is, whose eyes, and a way to start again. The sentence is for wider screens. */}
              <span className="flex items-center gap-2 font-semibold"><span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-accent-soft text-accent ring-1 ring-inset ring-accent/20"><FlaskConical className="h-3.5 w-3.5" aria-hidden /></span><span className="sm:hidden">Demo</span><span className="hidden sm:inline">Synthetic demo</span></span>
              <span className="hidden text-ink-2 sm:inline">
                You are {who}, {demo.workspace?.persona === 'leader' ? 'the section lead' : 'a budget analyst'}.
                <span className="hidden md:inline"> Everything here is invented; changes last {demo.ttl_hours} hours.</span>
              </span>
              <span className="ml-auto flex items-center gap-1">
                <span className="flex rounded-[4px] bg-surface-2 p-0.5 ring-1 ring-inset ring-line">
                  <button type="button" onClick={() => demo.workspace?.persona === 'leader' && switchPersona('marine')} aria-pressed={demo.workspace?.persona !== 'leader'}
                    aria-label={demo.workspace?.persona === 'leader' ? 'View as the Marine' : 'The Marine'}
                    className={cn('rounded-[3px] px-3 py-1 text-xs font-medium transition-colors', demo.workspace?.persona !== 'leader' ? 'bg-frame text-white' : 'text-ink-2 hover:text-ink')}>
                    <span className="sm:hidden">Marine</span><span className="hidden sm:inline">{demo.workspace?.persona === 'leader' ? 'View as the Marine' : 'The Marine'}</span>
                  </button>
                  <button type="button" onClick={() => demo.workspace?.persona !== 'leader' && switchPersona('leader')} aria-pressed={demo.workspace?.persona === 'leader'}
                    aria-label={demo.workspace?.persona === 'leader' ? 'The section lead' : 'View as the section lead'}
                    className={cn('rounded-[3px] px-3 py-1 text-xs font-medium transition-colors', demo.workspace?.persona === 'leader' ? 'bg-frame text-white' : 'text-ink-2 hover:text-ink')}>
                    <span className="sm:hidden">Section lead</span><span className="hidden sm:inline">{demo.workspace?.persona === 'leader' ? 'The section lead' : 'View as the section lead'}</span>
                  </button>
                </span>
                <button type="button" onClick={startOver} className="ml-1 rounded-[4px] px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-surface-2 hover:text-ink sm:px-3">Start over</button>
              </span>
            </div>
          )}
          {/* --main-pt is the page's top padding, which a masthead that opens the page takes back to meet the bar (index.css). */}
          <main id="main" tabIndex={-1} className="app-main min-w-0 flex-1 px-4 pb-24 pt-[var(--main-pt)] outline-none [--main-pt:1.75rem] sm:px-6 lg:px-10 lg:pb-16 lg:[--main-pt:2.5rem]">
            {updateReady && (
              <div role="status" className="no-print page card mb-5 flex items-center gap-3 px-4 py-3 text-base text-ink">
                <span className="flex h-7 w-7 items-center justify-center rounded-sm bg-info/10 text-info"><RefreshCw className="h-4 w-4" /></span>
                <span className="flex-1">A new version of Vantage is ready.</span>
                <button type="button" className="rounded-[4px] bg-ink px-3.5 py-1.5 text-xs font-medium text-surface hover:brightness-125" onClick={() => { navigator.serviceWorker?.getRegistration().then((r) => r?.waiting?.postMessage('skip-waiting')); setTimeout(() => window.location.reload(), 300); }}>Reload</button>
              </div>
            )}
            {/* The service's announcements and those of the person's Unit Instances, each shown and gone on time (ADR-0053). */}
            {identity && <AnnouncementBanner variant="app" />}
            {sectionStrip}
            <ErrorBoundary resetKey={location.pathname + location.search}><div key={location.pathname} className="animate-fade-up"><Outlet /></div></ErrorBoundary>
            {/* Room to scroll the foot of a page out from under an open tutorial (--tutorial is its height, TutorialPanel). */}
            <div aria-hidden className="no-print h-[var(--tutorial,0px)]" />
          </main>
          <footer className="no-print mx-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pb-[calc(1.25rem+var(--tabbar,0px))] pt-4 text-xs text-ink-3 sm:mx-6 lg:mx-10">
            <button type="button" onClick={openWhatsNew} className="flex items-center gap-1.5 rounded-sm font-medium text-ink-2 transition-colors hover:text-ink" aria-label={`Vantage v${VERSION}. What’s new`} title="What’s new"><Mark size={12} />Vantage v{VERSION}</button>
            <span>Your Unit Instance’s records are kept apart from every other’s.</span>
          </footer>
        </div>

        <TabBar hidden={drawer || quickLog || palette} leads={teams.has('workload')} onLog={() => openQuickLog('')} onMore={openDrawer} />
        <QuickLog open={quickLog} onOpenChange={setQuickLog} initialText={quickLogSeed} />
        {userId && <OutboxDialog open={queueOpen} onOpenChange={setQueueOpen} userId={userId} onRetry={flush} />}
        {CommandPalette && <CommandPalette open={palette} onOpenChange={setPalette} onQuickLog={openQuickLog} nav={visibleNav} extra={paletteActions} />}
        <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} nav={visibleNav} groups={groups} views={(identity?.views?.length || 0) > 1} />
        <WhatsNewDialog open={whatsNew} onOpenChange={setWhatsNew} />
        {TutorialPanel && <TutorialPanel />}
        {!demo && <IdleGuard onSignOut={idleSignOut} />}
        <SudoDialog open={Boolean(sudoOpen)} onOpenChange={(o) => { if (!o) { sudoOpen?.cancel(); setSudoOpen(null); } }} onConfirmed={() => { const req = sudoOpen; setSudoOpen(null); req?.confirm(); }} />
      </div>
    </OutboxContext.Provider>
  );
}
