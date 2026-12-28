import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Location, NavigateFunction } from 'react-router-dom';
import type { QueryClient } from '@tanstack/react-query';
import { groupFor, placeName, type Count, type NavGroup } from '@/config/nav';
import { useNav } from '@/lib/useNav';
import { shortcutsOn } from '@/lib/keyboard';
import type { PaletteAction } from '@/components/CommandPalette';
import { useTutorials } from '@/lib/tutorialContext';
import { useAfterPage } from '@/lib/later';
import { useOpenTaskCount, useThreadCount, useDrafts, invalidateDomains, type Identity, type useSavePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import type { useToast } from '@/components/ui/toast';
import { flushOutbox, onOutboxChange, outbox } from '@/lib/outbox';
import { VERSION } from '@/lib/version';
import { useView } from '@/lib/view';
import { THREADS_COUNTED } from '../../../shared/api/correspondence';
import { RECORD_COUNTED } from '../../../shared/recordLists';

export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true); const down = () => setOnline(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

export function useOutboxCount(userId: string | undefined) {
  const [count, setCount] = useState(0);
  useEffect(() => { if (!userId) { setCount(0); return; } const refresh = () => outbox.count(userId).then(setCount); refresh(); return onOutboxChange(refresh); }, [userId]);
  return count;
}

/** The figures beside a group's pages, fetched only while you are in that group (its pages fetch them anyway). */
export function useCounts(group: string | undefined): Record<Count, number | string> {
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

const queuedEntries = (n: number) => `${n} queued ${n === 1 ? 'entry' : 'entries'}`;

/** How long an entry waits before it is tried again: a minute at first, twice as long after each try, and never longer than this. */
const RETRY_FIRST_MS = 60_000;
const RETRY_LONGEST_MS = 15 * 60_000;

/** Who sends what waits: the person, the connection coming back, the person's return to the page, or the clock with nobody there. */
type SentBy = 'person' | 'connection' | 'return' | 'clock';
/** What says somebody is at the page again. */
const INPUT = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;

export function useOutboxFlush(userId: string | undefined, online: boolean, qc: QueryClient, toast: ReturnType<typeof useToast>) {
  /** The clock sent something, and what it changed has not been read again yet. */
  const unread = useRef(false);
  const send = useCallback(async (by: SentBy) => {
    if (!userId) return;
    const background = by === 'return' || by === 'clock';
    const { sent, duplicates, stopped } = await flushOutbox((payload) => api.sendQueuedActivity(payload, background), userId, background);
    // A notice about these entries is for the person who queued them, not for whoever has signed in here since.
    if (api.currentReader() !== userId) return;
    // Whoever asked is told why what is left is still here. A try nobody asked for is made again without a word.
    if (stopped && by === 'person') toast.error(stopped);
    if (!sent && !duplicates) return;
    // Reading the lists again counts as the person being active, so after a try by the clock it waits until they are.
    if (by === 'clock') unread.current = true; else invalidateDomains(qc, 'activity');
    const synced = sent ? `${queuedEntries(sent)} synced.` : '';
    const matched = duplicates ? `${queuedEntries(duplicates)} matched ${duplicates === 1 ? 'one already saved and was' : 'ones already saved and were'} not added.` : '';
    toast[sent ? 'success' : 'info']([synced, matched].filter(Boolean).join(' '));
  }, [qc, toast, userId]);
  const flush = useCallback(() => send('person'), [send]);
  useEffect(() => { if (online) void send('connection'); }, [online, send]);
  // The browser says the connection came back only when it saw it go. With the Wi-Fi up and the server out of reach it
  // saw nothing, so while entries wait they are tried again on coming back to the page and by the clock.
  useEffect(() => {
    if (!userId || !online) return;
    let live = true;
    let timer = 0;
    let wait = RETRY_FIRST_MS;
    const plan = async () => {
      const waiting = (await outbox.list(userId)).some((item) => !item.lastError);
      if (!live) return;
      if (!waiting) { window.clearTimeout(timer); timer = 0; wait = RETRY_FIRST_MS; return; }
      // Each try ends by saying the queue changed (flushOutbox), which plans the next one.
      timer ||= window.setTimeout(() => { timer = 0; wait = Math.min(wait * 2, RETRY_LONGEST_MS); void send('clock'); }, wait);
    };
    const onReturn = () => { if (document.visibilityState === 'visible') void send('return'); };
    void plan();
    const unsubscribe = onOutboxChange(plan);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => { live = false; window.clearTimeout(timer); unsubscribe(); window.removeEventListener('focus', onReturn); document.removeEventListener('visibilitychange', onReturn); };
  }, [userId, online, send]);
  useEffect(() => {
    const read = () => {
      if (!unread.current || document.visibilityState !== 'visible') return;
      unread.current = false;
      invalidateDomains(qc, 'activity');
    };
    for (const type of INPUT) window.addEventListener(type, read, { capture: true, passive: true });
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      for (const type of INPUT) window.removeEventListener(type, read, { capture: true });
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [qc]);
  return flush;
}

export function useShellNav(identity: Identity | undefined, location: Location) {
  // What this person may open, and so what the sidebar, the palette and the shortcuts offer.
  const { view } = useView(identity);
  const { groups: all, footer, visibleNav, teams } = useNav();
  // The menu lists each group's pages but their tabs, which the page they belong to stands for (ADR-0067).
  const groups = useMemo(() => all.map((g) => ({ ...g, pages: g.pages.filter((p) => !p.tab) })), [all]);
  const activeGroup = groupFor(location.pathname);
  const goKeys = useMemo(() => [
    ...visibleNav.filter((p) => p.key).map((p) => ({ key: p.key!, to: p.to })),
    ...groups.map((g) => ({ key: g.key, to: g.pages[0].to })),
  ], [visibleNav, groups]);
  const counts = useCounts(activeGroup?.id);
  const keysOn = shortcutsOn(identity?.prefs);
  return { view, groups, footer, visibleNav, teams, activeGroup, goKeys, counts, keysOn };
}

// The command palette and the tutorial panel are drawn only once opened: their code loads after the page.
const loadPalette = () => import('@/components/CommandPalette');
const loadTutorialPanel = () => import('@/components/TutorialPanel');

export function useShellActions(
  qc: QueryClient, navigate: NavigateFunction, toast: ReturnType<typeof useToast>, palette: boolean, setPalette: React.Dispatch<React.SetStateAction<boolean>>,
  theme: 'light' | 'dark', setTheme: React.Dispatch<React.SetStateAction<'light' | 'dark'>>, savePrefs: ReturnType<typeof useSavePrefs>, keysOn: boolean,
  setShortcuts: React.Dispatch<React.SetStateAction<boolean>>, openWhatsNew: () => void, location: Location,
) {
  const switchPersona = async (persona: 'marine' | 'leader') => {
    try { await api.demoPersona(persona); qc.clear(); navigate('/'); qc.invalidateQueries(); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const startOver = async () => {
    try { await api.demoReset(); qc.clear(); navigate('/'); qc.invalidateQueries(); toast.success('A fresh synthetic workspace is ready.'); }
    catch (e) { toast.error(api.errorText(e)); }
  };

  const tutorials = useTutorials();
  const paletteCode = useAfterPage(loadPalette, 'default', palette, () => { setPalette(false); toast.error('Search could not load. Try again once you are online.'); });
  const tutorialCode = useAfterPage(loadTutorialPanel, 'default', Boolean(tutorials?.active), () => { tutorials?.close(); toast.error('The tutorial could not load. Try again once you are online.'); });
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
    { id: 'import-work', title: 'Import work', subtitle: 'Taskers and documents from a spreadsheet, into the queue', keywords: 'upload spreadsheet xlsx workbook tasker documents import', run: () => navigate('/work/queue?import=1', { state: { importFrom: location.pathname } }) },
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
  return { switchPersona, startOver, CommandPalette, TutorialPanel, toggleTheme, paletteActions };
}

export function useOpenGroups(activeGroup: NavGroup | undefined) {
  // Which groups are open: the one you are in, and any you opened yourself. Your choices are remembered.
  const [opened, setOpened] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('vantage.nav') || '{}'); } catch { return {}; } });
  const setGroupOpen = (id: string, open: boolean) => setOpened((current) => {
    const next = { ...current, [id]: open };
    try { localStorage.setItem('vantage.nav', JSON.stringify(next)); } catch {}
    return next;
  });
  const isOpen = (g: NavGroup) => opened[g.id] ?? g.id === activeGroup?.id;
  return [isOpen, setGroupOpen] as const;
}
