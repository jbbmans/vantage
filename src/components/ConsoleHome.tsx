import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, type QueryKey } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, EyeOff, LayoutGrid, Pin, PinOff, RefreshCw, RotateCcw } from 'lucide-react';
import { Badge, Button, EmptyState, Panel, Skeleton } from '@/components/ui/primitives';
import { withSudo } from '@/components/SudoDialog';
import { usePrefs, useSavePrefs } from '@/lib/queries';
import { cn } from '@/lib/utils';
import * as api from '@/lib/api';
import { EMPTY_LAYOUT, HOME_REFRESH_MS, PINNED_MAX, arrange, orderedIds, type HomeKey, type HomeLayout, type WaitingItem } from '../../shared/consoleHome';

/**
 * The console homes' framework (ADR-0052): a home is tiles, kept fresh by background reads and arranged by the person
 * reading it. The first read is the person's own and asks them to confirm it is them when the console needs that, as
 * every console page does. Every refresh after it is a background read: it never opens that prompt and never keeps an
 * idle session alive. A refresh the server refuses for step-up stops refreshing and says so; Resume reads again as the
 * person, which asks.
 */

export interface HomeTile {
  id: string;
  /** The tile's name, for its arrange controls and what the page says when it moves. */
  title: string;
  render: () => React.ReactNode;
  /** Spans the whole row. */
  wide?: boolean;
  /** Shown only when pinned: a Unit Instance's own tile, which otherwise sits inside the Unit Instances tile. */
  pinOnly?: boolean;
}

type Pause = 'sudo' | null;

/** One home's data: read as the person first, then in the background every half minute while the tab is visible. */
export function useLiveHome<T>(queryKey: QueryKey, read: (background: boolean, signal: AbortSignal) => Promise<T>, { keepPrevious = false }: { keepPrevious?: boolean } = {}) {
  // The next read is the person's: the first one on opening the page, and Resume or Retry.
  const asPerson = useRef(true);
  const [paused, setPaused] = useState<Pause>(null);
  const [retried, setRetried] = useState(false);
  const query = useQuery<T>({
    queryKey,
    // The signal ends a read when the page closes, so the next opening makes its own read rather than joining one
    // still running from a page that is gone.
    queryFn: async ({ signal }) => {
      const foreground = asPerson.current;
      asPerson.current = false;
      if (foreground) { const data = await withSudo(() => read(false, signal)); setPaused(null); return data; }
      try { const data = await read(true, signal); setPaused(null); return data; }
      catch (error) {
        // The confirmation lapsed while the page sat open: stop here rather than ask unprompted.
        if ((error as api.ApiError)?.code === 'sudo_required') setPaused('sudo');
        throw error;
      }
    },
    // Opening the page is the person's read even when figures from a moment ago are cached; otherwise the first
    // refresh would be the person's read, and could ask on its own.
    refetchOnMount: 'always',
    retry: false,
    refetchInterval: paused ? false : HOME_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: !paused,
    // A tile whose question changes (another window, another Unit Instance) keeps what it shows until the new answer comes.
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
  const { refetch } = query;
  /** Reads again as the person: Resume after a pause, Retry after a failure. */
  const resume = useCallback(() => { asPerson.current = true; return refetch(); }, [refetch]);
  /** Retry after the first read failed. The home that then opens takes focus, as the Retry button is gone. */
  const retry = useCallback(() => { setRetried(true); return resume(); }, [resume]);
  return { ...query, paused, resume, retry, retried };
}

/** The line under a home's title: when it last read, and whether it is still refreshing. */
export function LiveStatus({ updatedAt, failedAt, paused, fetching, onResume }: { updatedAt: number; failedAt: number | null; paused: Pause; fetching: boolean; onResume: () => Promise<{ isError: boolean }> }) {
  const { focusHome } = useHomeLayout();
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const failed = !paused && failedAt !== null && failedAt > updatedAt;
  // Resume goes once the home is current again: focus moves to the home's own controls rather than to the page.
  const resume = async () => { if (!(await onResume()).isError) focusHome(); };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
      <span>Updated <time dateTime={new Date(updatedAt).toISOString()}>{time(updatedAt)}</time>{fetching ? ', reading again' : ''}{failed ? <>; last tried <time dateTime={new Date(failedAt!).toISOString()}>{time(failedAt!)}</time></> : null}</span>
      {/* Only a change in whether it refreshes is announced, in words that stay the same while it lasts: the times
          change every half minute and sit outside. */}
      <span role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
        {paused === 'sudo' ? (
          <>
            <Badge tone="warn">Paused</Badge>
            <span className="text-ink-2">Confirm it is you to keep these figures current.</span>
            <Button size="xs" onClick={() => { void resume(); }}><RefreshCw className="h-3 w-3" aria-hidden />Resume</Button>
          </>
        ) : failed ? (
          <span className="text-warn">Could not read again, so these figures may be out of date. It tries again every {Math.round(HOME_REFRESH_MS / 1000)} seconds.</span>
        ) : <span>Refreshes every {Math.round(HOME_REFRESH_MS / 1000)} seconds while this page is open.</span>}
      </span>
    </div>
  );
}

interface LayoutApi { pinned: string[]; arranging: boolean; togglePin: (id: string, title: string) => void; focusHome: () => void }
const LayoutContext = createContext<LayoutApi>({ pinned: [], arranging: false, togglePin: () => {}, focusHome: () => {} });
/** For a tile that offers to pin something of its own, such as one Unit Instance. */
export const useHomeLayout = () => useContext(LayoutContext);

/** A change to the layout: what is said once it is saved, what it was if it is undone, and the showing that made it. */
interface Change { layout: HomeLayout; messages: string[]; undo: string[]; focus: string; from: symbol }
/** The home on the page now, which hears how a save went. */
interface Live { id: symbol; setPending: (layout: HomeLayout | null) => void; announce: (text: string) => void; warn: (text: string) => void; focus: (id: string) => void }
type Told = { how: 'announce' | 'warn'; text: string };
/**
 * One line of saves for each home, kept outside any one showing of it. A home left and opened again while a save is
 * under way, or opened for another Unit Instance, joins the same line: it shows the layout being saved, its own changes
 * wait behind it, and what is said or refused reaches the home on the page. Saves go one at a time, each the whole
 * layout, so the account ends with the newest; changes made while one is saving wait as one save of the newest layout.
 */
interface SaveLine {
  sending: boolean;
  queued: Change | null;
  /** Saved and not yet said: said together once nothing waits, so each change is heard. */
  unsaid: string[];
  pending: HomeLayout | null;
  live: Live | null;
  /** What no home was on the page to hear: the next home to open says or shows it. */
  missed: Told[];
  save: ((patch: Partial<Record<HomeKey, HomeLayout>>) => Promise<unknown>) | null;
}
const saveLines = new Map<HomeKey, SaveLine>();
const lineFor = (key: HomeKey): SaveLine => {
  let line = saveLines.get(key);
  if (!line) saveLines.set(key, (line = { sending: false, queued: null, unsaid: [], pending: null, live: null, missed: [], save: null }));
  return line;
};
// The next person to sign in on this page starts with nothing of the last one's.
if (typeof window !== 'undefined') window.addEventListener('vantage:signed-out', () => saveLines.clear());
const showPending = (line: SaveLine, layout: HomeLayout | null) => { line.pending = layout; line.live?.setPending(layout); };
const tell = (line: SaveLine, how: Told['how'], text: string) => {
  if (!text) return;
  if (line.live) line.live[how](text);
  else line.missed.push({ how, text });
};
/** "a, b and c". */
const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] ?? '');

// Every change is said once it is saved. A change the account refuses is undone with any made after it: the home shows
// what the account holds, the alert names what was kept and what was undone, and focus goes back to the control used
// last, when this showing of the home used it.
async function sendOn(key: HomeKey, line: SaveLine, change: Change): Promise<void> {
  line.sending = true;
  try {
    await line.save!({ [key]: change.layout } as Partial<Record<HomeKey, HomeLayout>>);
  } catch (error) {
    const undone = [...change.undo, ...(line.queued?.undo ?? [])];
    const last = line.queued ?? change;
    const kept = line.unsaid.join(' ');
    line.sending = false;
    line.queued = null;
    line.unsaid = [];
    if (line.live && line.live.id === last.from) line.live.focus(last.focus);
    showPending(line, null);
    // Said in the alert alone, so nothing said politely at the same moment is cut off by it.
    tell(line, 'warn', kept
      ? `Saved: ${kept} Could not save ${listed(undone)}, so ${undone.length > 1 ? 'those are' : 'that is'} undone. ${api.errorText(error)}`
      : `Could not save ${undone.length > 1 ? listed(undone) : 'that change'}, so your home is as it was. ${api.errorText(error)}`);
    return;
  }
  line.unsaid.push(...change.messages);
  const next = line.queued;
  line.queued = null;
  if (next) return sendOn(key, line, next);
  line.sending = false;
  showPending(line, null);
  const said = line.unsaid.join(' ');
  line.unsaid = [];
  tell(line, 'announce', said);
}

/** The tiles in the person's order, pinned first, with the controls to arrange them. */
export function ConsoleHome({ homeKey, tiles, status, columns = 2, focusOnMount = false }: { homeKey: HomeKey; tiles: HomeTile[]; status: React.ReactNode; columns?: 2 | 3; focusOnMount?: boolean }) {
  const prefs = usePrefs();
  const save = useSavePrefs();
  const line = lineFor(homeKey);
  // The change being saved shows at once, in the same render as the focus it keeps; the saved layout once it is in. A
  // home opened while a save is under way shows the layout being saved.
  const [pending, setPending] = useState<HomeLayout | null>(() => line.pending);
  const layout: HomeLayout = pending ?? prefs[homeKey] ?? EMPTY_LAYOUT;
  const [arranging, setArranging] = useState(false);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const focusNext = useRef<string | null>(null);
  // Words waiting for the live region: a second announcement before the first is written adds to it.
  const sayNext = useRef<string[]>([]);
  const warnNext = useRef<string | null>(null);
  const me = useRef(Symbol('home')).current;
  const timers = useRef<{ said?: number; problem?: number }>({});
  const { shown, hidden, pinned } = arrange(tiles, layout);
  const fixed = tiles.filter((t) => !t.pinOnly);
  const rest = shown.filter((t) => !pinned.includes(t.id));
  const arrangeId = `${homeKey}-arrange`;
  const focusHome = () => document.getElementById(arrangeId)?.focus();
  // Words not yet written when this home closes go to the home that replaces it, or wait for the next to open.
  useEffect(() => () => {
    window.clearTimeout(timers.current.said);
    window.clearTimeout(timers.current.problem);
    const words = sayNext.current.join(' ');
    const problemText = warnNext.current;
    sayNext.current = [];
    warnNext.current = null;
    if (line.live?.id === me) line.live = null;
    tell(line, 'announce', words);
    if (problemText) tell(line, 'warn', problemText);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A home opened by Retry takes focus, as the button pressed is gone.
  useEffect(() => { if (focusOnMount) focusHome(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Cleared first, so the same words said twice are said again.
  const announce = (text: string) => {
    if (text) sayNext.current.push(text);
    setSaid('');
    window.clearTimeout(timers.current.said);
    timers.current.said = window.setTimeout(() => { setSaid(sayNext.current.join(' ')); sayNext.current = []; }, 60);
  };
  const warn = (text: string) => {
    warnNext.current = text;
    setProblem('');
    window.clearTimeout(timers.current.problem);
    timers.current.problem = window.setTimeout(() => { warnNext.current = null; setProblem(text); }, 60);
  };

  // This home is the one on the page: the line of saves reports to it. After every render, so the line always holds this
  // render's callbacks. What no home heard is said or shown now, once; and a save that settled after this home first
  // rendered and before it joined the line is caught up with.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const live: Live = { id: me, setPending, announce, warn, focus: (id) => { focusNext.current = id; } };
    line.live = live;
    line.save = save.mutateAsync;
    for (const told of line.missed.splice(0)) live[told.how](told.text);
    if (line.pending !== pending) setPending(line.pending);
    return () => { if (line.live === live) line.live = null; };
  });

  // After a move the tile's controls are somewhere else on the page: keep focus on the control that was used.
  useEffect(() => {
    if (!focusNext.current) return;
    const el = document.getElementById(focusNext.current) as HTMLButtonElement | null;
    focusNext.current = null;
    if (el && !el.disabled) el.focus();
    else focusHome();
  });

  const commit = (next: HomeLayout, message: string, undo: string, focus?: string) => {
    // Only tiles this home offers are saved, so a layout never grows past what the account keeps.
    const offered = new Set(tiles.map((t) => t.id)); const ordered = new Set(fixed.map((t) => t.id));
    const clean: HomeLayout = { order: next.order.filter((id) => ordered.has(id)), hidden: next.hidden.filter((id) => ordered.has(id)), pinned: next.pinned.filter((id) => offered.has(id)) };
    const change: Change = { layout: clean, messages: [message], undo: [undo], focus: focus ?? arrangeId, from: me };
    line.pending = clean;
    setPending(clean);
    setProblem('');
    focusNext.current = change.focus;
    if (!line.sending) void sendOn(homeKey, line, change);
    else line.queued = line.queued ? { ...change, messages: [...line.queued.messages, message], undo: [...line.queued.undo, undo] } : change;
  };
  const order = () => orderedIds(fixed.map((t) => t.id), layout.order);
  const move = (tile: HomeTile, by: -1 | 1) => {
    const direction = by < 0 ? 'earlier' : 'later';
    if (pinned.includes(tile.id)) {
      const list = [...pinned]; const i = list.indexOf(tile.id); const j = i + by;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      return commit({ ...layout, pinned: list }, `${tile.title} moved ${direction}.`, `moving ${tile.title} ${direction}`, `${homeKey}-${tile.id}-${direction}`);
    }
    const i = rest.findIndex((t) => t.id === tile.id); const neighbour = rest[i + by];
    if (!neighbour) return;
    const full = order(); const a = full.indexOf(tile.id); const b = full.indexOf(neighbour.id);
    [full[a], full[b]] = [full[b], full[a]];
    commit({ ...layout, order: full }, `${tile.title} moved ${direction}.`, `moving ${tile.title} ${direction}`, `${homeKey}-${tile.id}-${direction}`);
  };
  const togglePin = (id: string, title: string) => {
    const on = pinned.includes(id);
    if (!on && pinned.length >= PINNED_MAX) return warn(`A home pins up to ${PINNED_MAX} tiles. Unpin one to pin ${title}.`);
    commit({ ...layout, pinned: on ? layout.pinned.filter((p) => p !== id) : [...layout.pinned.filter((p) => p !== id), id], hidden: layout.hidden.filter((h) => h !== id) },
      on ? `${title} unpinned.` : `${title} pinned to the top.`, on ? `unpinning ${title}` : `pinning ${title}`, `${homeKey}-${id}-pin`);
  };
  const hide = (tile: HomeTile) => commit({ ...layout, hidden: [...layout.hidden, tile.id], pinned: layout.pinned.filter((p) => p !== tile.id) }, `${tile.title} hidden. Show it again under Hidden tiles.`, `hiding ${tile.title}`);
  const show = (tile: HomeTile) => commit({ ...layout, hidden: layout.hidden.filter((h) => h !== tile.id) }, `${tile.title} shown again.`, `showing ${tile.title} again`, `${homeKey}-${tile.id}-hide`);
  const reset = () => commit(EMPTY_LAYOUT, 'The standard layout is back.', 'going back to the standard layout');
  const changed = layout.order.length > 0 || layout.hidden.length > 0 || layout.pinned.length > 0;

  const controls = (tile: HomeTile) => {
    const isPinned = pinned.includes(tile.id);
    const list = isPinned ? pinned : rest.map((t) => t.id);
    const i = list.indexOf(tile.id);
    const id = (what: string) => `${homeKey}-${tile.id}-${what}`;
    return (
      <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1.5" role="group" aria-label={`Arrange ${tile.title}`}>
        <span className="mr-auto truncate text-xs font-semibold text-ink-2">{tile.title}{isPinned && <Badge tone="info" className="ml-2">Pinned</Badge>}</span>
        <Button id={id('earlier')} size="xs" variant="ghost" disabled={i <= 0} onClick={() => move(tile, -1)} aria-label={`Move ${tile.title} earlier`}><ArrowUp className="h-3 w-3" aria-hidden />Earlier</Button>
        <Button id={id('later')} size="xs" variant="ghost" disabled={i < 0 || i >= list.length - 1} onClick={() => move(tile, 1)} aria-label={`Move ${tile.title} later`}><ArrowDown className="h-3 w-3" aria-hidden />Later</Button>
        <Button id={id('pin')} size="xs" variant="ghost" onClick={() => togglePin(tile.id, tile.title)} aria-label={isPinned ? `Unpin ${tile.title}` : `Pin ${tile.title} to the top`}>
          {isPinned ? <PinOff className="h-3 w-3" aria-hidden /> : <Pin className="h-3 w-3" aria-hidden />}{isPinned ? 'Unpin' : 'Pin'}
        </Button>
        {!tile.pinOnly && <Button id={id('hide')} size="xs" variant="ghost" onClick={() => hide(tile)} aria-label={`Hide ${tile.title}`}><EyeOff className="h-3 w-3" aria-hidden />Hide</Button>}
      </div>
    );
  };

  const grid = columns === 3 ? 'grid-cols-1 lg:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1 lg:grid-cols-2';
  const span = columns === 3 ? 'lg:col-span-2 xl:col-span-3' : 'lg:col-span-2';
  return (
    <LayoutContext.Provider value={{ pinned, arranging, togglePin, focusHome }}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {status}
          <div className="flex flex-wrap gap-2">
            {arranging && changed && <Button size="sm" variant="ghost" onClick={reset}><RotateCcw className="h-3.5 w-3.5" aria-hidden />Standard layout</Button>}
            <Button id={arrangeId} size="sm" variant={arranging ? 'primary' : 'outline'} onClick={() => { setArranging((a) => !a); setSaid(''); setProblem(''); }}>
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden />{arranging ? 'Done arranging' : 'Arrange'}
            </Button>
          </div>
        </div>
        <p className="sr-only" role="status" aria-live="polite">{said}</p>
        {problem && <p role="alert" className="text-sm text-warn">{problem}</p>}
        {arranging && <p className="text-xs text-ink-3">Move, pin or hide each tile. Every change is saved to your account at once, so this home looks the same on any device and after you sign out.</p>}
        {!shown.length && <div className="card"><EmptyState title="Every tile is hidden" description="Show one again under Hidden tiles, or go back to the standard layout." action={<Button onClick={reset}>Standard layout</Button>} /></div>}
        <div className={cn('grid gap-4', grid)}>
          {shown.map((tile) => (
            <div key={tile.id} data-tile={tile.id} className={cn('min-w-0', tile.wide && span)}>
              {arranging && controls(tile)}
              {tile.render()}
            </div>
          ))}
        </div>
        {arranging && hidden.length > 0 && (
          <Panel title="Hidden tiles" subtitle="Not on this home until you show them again.">
            <ul className="flex flex-wrap gap-2">
              {hidden.map((tile) => <li key={tile.id}><Button size="sm" variant="outline" onClick={() => show(tile)} aria-label={`Show ${tile.title}`}>{tile.title}</Button></li>)}
            </ul>
          </Panel>
        )}
      </div>
    </LayoutContext.Provider>
  );
}

/** A home that could not read at all: the first read failed, so there are no figures to keep showing. */
export function HomeFailed({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="card"><EmptyState title="Could not load" description={api.errorText(error)} action={<Button onClick={retry}>Retry</Button>} /></div>;
}

export const HomeLoading = () => <Skeleton className="h-64" />;

/** "Waiting on you": what the reader's own permissions make theirs to answer, each with where to answer it. */
export function WaitingTile({ items, link }: { items: WaitingItem[]; link: (item: WaitingItem) => React.ReactNode }) {
  const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <Panel title="Waiting on you" subtitle={items.length ? undefined : 'From the roles you hold.'} action={items.length ? <Badge tone={items.some((i) => i.tone === 'warn') ? 'warn' : 'info'}>{items.length}</Badge> : undefined}>
      {!items.length ? <p className="text-sm text-ink-2">Nothing waits on you.</p> : (
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm font-medium text-ink">{item.count !== null && <Badge tone={item.tone} className="mr-1.5">{item.count}</Badge>}{item.title}</p>
                <p className="mt-0.5 text-xs text-ink-2">{item.detail}{item.until ? <> Until <time dateTime={item.until}>{when(item.until)}</time>.</> : null}</p>
              </div>
              {link(item)}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
