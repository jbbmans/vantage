import React, { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { installTelemetry, track } from '@/lib/telemetry';
import { warmOnIntent, warmPages } from '@/lib/warm';
import { useQueryClient } from '@tanstack/react-query';
import { movedTo, pageFor, type NavPage } from '@/config/nav';
import { useMediaQuery } from '@/lib/utils';
import { centerInStrip, isTextEntry, keepFocusClear, ownsKeys } from '@/lib/keyboard';
import { pageTitle } from '@/lib/title';
import QuickLog from '@/components/QuickLog';
import OutboxDialog from '@/components/OutboxDialog';
import ShortcutsDialog from '@/components/ShortcutsDialog';
import { ActivityBar } from '@/components/ui/motion';
import SudoDialog, { type SudoRequest } from '@/components/SudoDialog';
import IdleGuard from '@/components/IdleGuard';
import ErrorBoundary from '@/components/ErrorBoundary';
import { AnnouncementBanner } from '@/components/AnnouncementBanner';
import TabBar from '@/components/TabBar';
import { TutorialProvider } from '@/lib/tutorials';
import { OutboxContext } from '@/components/outboxContext';
import { useIdentity, useSavePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { resolveTheme, storedTheme } from '@/lib/theme';
import WhatsNewDialog, { useWhatsNew } from '@/components/WhatsNewDialog';
import { useBuildWatch } from '@/lib/build';
import { placeOf, plainClick, surfaceOf } from '@/components/shell/helpers';
import { TopBarGroup } from '@/components/shell/topBarGroup';
import { useOnline, useOpenGroups, useOutboxCount, useOutboxFlush, useShellActions, useShellNav } from '@/components/shell/hooks';
import { Rail, MenuDrawer } from '@/components/shell/Rail';
import { DemoBar, Footer, TopBar } from '@/components/shell/Frame';
import { UpdateNotice } from '@/components/UpdateNotice';
import { SectionStrip } from '@/components/shell/NavList';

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
  // The pages people open next are fetched while this one is read, so a click in the menu does not wait on a download.
  useEffect(() => { warmPages(() => qc.isFetching() + qc.isMutating() > 0); return warmOnIntent(); }, [qc]);
  // An address that moves (an old link, a page that became a view of another) is counted where it lands, not twice.
  useEffect(() => { if (!movedTo(location.pathname, location.search)) track('surface.viewed', { surface: surfaceOf(location.pathname, location.search) }); }, [location.pathname, location.search]);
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
  const news = useWhatsNew(identity?.user?.created_at, identity?.user?.id);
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

  const flush = useOutboxFlush(userId, online, qc, toast);

  const openQuickLog = useCallback((seed = '') => { setQuickLogSeed(seed); setQuickLog(true); }, []);
  useEffect(() => {
    const h = (e: Event) => openQuickLog((e as CustomEvent<string>).detail || '');
    window.addEventListener('vantage:open-quick-log', h);
    const sudoHandler = (e: Event) => setSudoOpen((e as CustomEvent<SudoRequest>).detail);
    window.addEventListener('vantage:sudo-required', sudoHandler);
    return () => { window.removeEventListener('vantage:open-quick-log', h); window.removeEventListener('vantage:sudo-required', sudoHandler); };
  }, [openQuickLog]);

  const demo = identity?.demo || null;
  const idleSignOut = useCallback((why: api.SignedOutWhy) => { api.logout().catch(() => {}).finally(() => api.announceSignedOut(why)); }, []);
  const { view, groups, footer, visibleNav, teams, activeGroup, goKeys, counts, keysOn } = useShellNav(identity, location);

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

  const { switchPersona, startOver, CommandPalette, TutorialPanel, toggleTheme, paletteActions } = useShellActions(qc, navigate, toast, palette, setPalette,
    theme, setTheme, savePrefs, keysOn, setShortcuts, openWhatsNew, location);
  function toggleRail() { setCollapsed((c) => { const n = !c; try { localStorage.setItem('vantage.rail', n ? 'collapsed' : 'open'); } catch {} return n; }); }
  const user = identity?.user;
  const who = [user?.rank?.abbr, user?.first_name, user?.last_name].filter(Boolean).join(' ');

  const [isOpen, setGroupOpen] = useOpenGroups(activeGroup);
  // The page this address is, by the same lookup as the header and title, so /record/ marks Overview as /record does.
  // The rail's links are plain Links: a NavLink sets aria-current by its own prefix match, which would mark Personnel
  // (/team) on Administration → Roles (/team/roles) and leave Records unmarked on Awards (/career/awards).
  const currentPage = pageFor(location.pathname);
  // A tab marks the page it belongs to, which stands for it in the menu (ADR-0067).
  const isCurrent = (page: NavPage) => currentPage?.to === page.to || currentPage?.tab === page.to;
  // The strip scrolls to the page you are on by itself; scrollIntoView would also move where the first Tab starts.
  useEffect(() => { centerInStrip(document.querySelector('[data-strip] a[aria-current="page"]')); }, [location.pathname]);

  const nav = { collapsed, groups, footer, keysOn, counts, activeGroup, isCurrent, isOpen, setGroupOpen };
  const account = { identity, user, who, view, demo, theme, news, navigate, toggleTheme, setShortcuts, openWhatsNew, startOver };
  const drawerClosed = (e: Event) => {
    e.preventDefault();
    const from = drawerOpener.current;
    drawerOpener.current = null;
    if (drawerLeaving.current) { drawerLeaving.current = false; document.getElementById('main')?.focus({ preventScroll: true }); return; }
    // The tab bar steps aside while the drawer is open, so its More button is drawn again; find it by its mark.
    const mark = from instanceof HTMLElement ? from.dataset.drawerOpener : undefined;
    const back = from instanceof HTMLElement && from.isConnected ? from : mark ? document.querySelector<HTMLElement>(`[data-drawer-opener="${mark}"]`) : null;
    back?.focus({ preventScroll: true });
  };
  const drawerClick = (e: React.MouseEvent) => {
    // A page chosen here, even the one already open, closes the menu.
    if ((e.target as HTMLElement).closest('a[href]') && plainClick(e)) { drawerLeaving.current = true; setDrawer(false); }
  };

  return (
    <OutboxContext.Provider value={{ pending, flush }}>
      <div className="flex min-h-[100dvh] bg-canvas">
        <a href="#main" className="skip-link">Skip to content</a>
        <ActivityBar />
        <Rail nav={nav} account={account} toggleRail={toggleRail} />

        <MenuDrawer drawer={drawer} setDrawer={setDrawer} onCloseAutoFocus={drawerClosed} onClick={drawerClick} nav={nav} />

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar account={account} place={place} online={online} pending={pending} openDrawer={openDrawer} setQueueOpen={setQueueOpen}
            setPalette={setPalette} openQuickLog={openQuickLog} />

          {demo && <DemoBar demo={demo} who={who} switchPersona={switchPersona} startOver={startOver} />}
          {/* --main-pt is the page's top padding, which a masthead that opens the page takes back to meet the bar (index.css). */}
          <main id="main" tabIndex={-1} className="app-main min-w-0 flex-1 px-4 pb-24 pt-[var(--main-pt)] outline-none [--main-pt:1.75rem] sm:px-6 lg:px-8 lg:pb-16 lg:[--main-pt:2.5rem]">
            {updateReady && <UpdateNotice />}
            {identity && <AnnouncementBanner variant="app" />}
            <SectionStrip {...nav} />
            <ErrorBoundary resetKey={location.pathname + location.search} surface={surfaceOf}><div key={location.pathname} className="page-root"><TopBarGroup.Provider value={place.group}><Outlet /></TopBarGroup.Provider></div></ErrorBoundary>
          </main>
          <Footer openWhatsNew={openWhatsNew} />
          {/* Room to scroll the page and its footer out from under an open tutorial (--tutorial is its height, TutorialPanel). */}
          <div aria-hidden className="no-print h-[var(--tutorial,0px)] shrink-0" />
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

