import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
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
export function useLiveHome<T>(queryKey: QueryKey, read: (background: boolean, signal: AbortSignal) => Promise<T>) {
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

/** The tiles in the person's order, pinned first, with the controls to arrange them. */
interface Change { layout: HomeLayout; message: string; focus: string }

export function ConsoleHome({ homeKey, tiles, status, columns = 2, focusOnMount = false }: { homeKey: HomeKey; tiles: HomeTile[]; status: React.ReactNode; columns?: 2 | 3; focusOnMount?: boolean }) {
  const prefs = usePrefs();
  const save = useSavePrefs();
  // The change being saved shows at once, in the same render as the focus it keeps; the saved layout once it is in.
  const [pending, setPending] = useState<HomeLayout | null>(null);
  const layout: HomeLayout = pending ?? prefs[homeKey] ?? EMPTY_LAYOUT;
  const [arranging, setArranging] = useState(false);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const focusNext = useRef<string | null>(null);
  // One save at a time: a change made while one is being saved waits, and only the newest waits.
  const sending = useRef(false);
  const queued = useRef<Change | null>(null);
  const timers = useRef<{ said?: number; problem?: number }>({});
  const { shown, hidden, pinned } = arrange(tiles, layout);
  const fixed = tiles.filter((t) => !t.pinOnly);
  const rest = shown.filter((t) => !pinned.includes(t.id));
  const arrangeId = `${homeKey}-arrange`;
  const focusHome = () => document.getElementById(arrangeId)?.focus();
  useEffect(() => () => { window.clearTimeout(timers.current.said); window.clearTimeout(timers.current.problem); }, []);
  // A home opened by Retry takes focus, as the button pressed is gone.
  useEffect(() => { if (focusOnMount) focusHome(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Cleared first, so the same words said twice are said again.
  const announce = (text: string) => {
    setSaid('');
    window.clearTimeout(timers.current.said);
    timers.current.said = window.setTimeout(() => setSaid(text), 60);
  };
  const warn = (text: string) => {
    setProblem('');
    window.clearTimeout(timers.current.problem);
    timers.current.problem = window.setTimeout(() => setProblem(text), 60);
  };

  // After a move the tile's controls are somewhere else on the page: keep focus on the control that was used.
  useEffect(() => {
    if (!focusNext.current) return;
    const el = document.getElementById(focusNext.current) as HTMLButtonElement | null;
    focusNext.current = null;
    if (el && !el.disabled) el.focus();
    else focusHome();
  });

  // Saved one after another, each the whole layout, so the account ends with the newest. Said once saved. A change the
  // account refuses is undone with any made after it: the home shows what the account holds, says so where it can be
  // seen, and focus goes back to the control used.
  const send = async (change: Change): Promise<void> => {
    sending.current = true;
    try {
      await save.mutateAsync({ [homeKey]: change.layout } as Partial<Record<HomeKey, HomeLayout>>);
    } catch (error) {
      sending.current = false;
      queued.current = null;
      focusNext.current = change.focus;
      setPending(null);
      warn(`Could not save that change, so your home is as it was. ${api.errorText(error)}`);
      return;
    }
    const next = queued.current;
    queued.current = null;
    if (next) return send(next);
    sending.current = false;
    setPending(null);
    announce(change.message);
  };
  const commit = (next: HomeLayout, message: string, focus?: string) => {
    // Only tiles this home offers are saved, so a layout never grows past what the account keeps.
    const offered = new Set(tiles.map((t) => t.id)); const ordered = new Set(fixed.map((t) => t.id));
    const clean: HomeLayout = { order: next.order.filter((id) => ordered.has(id)), hidden: next.hidden.filter((id) => ordered.has(id)), pinned: next.pinned.filter((id) => offered.has(id)) };
    const change: Change = { layout: clean, message, focus: focus ?? arrangeId };
    setPending(clean);
    setProblem('');
    focusNext.current = change.focus;
    if (sending.current) queued.current = change;
    else void send(change);
  };
  const order = () => orderedIds(fixed.map((t) => t.id), layout.order);
  const move = (tile: HomeTile, by: -1 | 1) => {
    const direction = by < 0 ? 'earlier' : 'later';
    if (pinned.includes(tile.id)) {
      const list = [...pinned]; const i = list.indexOf(tile.id); const j = i + by;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      return commit({ ...layout, pinned: list }, `${tile.title} moved ${direction}.`, `${homeKey}-${tile.id}-${direction}`);
    }
    const i = rest.findIndex((t) => t.id === tile.id); const neighbour = rest[i + by];
    if (!neighbour) return;
    const full = order(); const a = full.indexOf(tile.id); const b = full.indexOf(neighbour.id);
    [full[a], full[b]] = [full[b], full[a]];
    commit({ ...layout, order: full }, `${tile.title} moved ${direction}.`, `${homeKey}-${tile.id}-${direction}`);
  };
  const togglePin = (id: string, title: string) => {
    const on = pinned.includes(id);
    if (!on && pinned.length >= PINNED_MAX) return warn(`A home pins up to ${PINNED_MAX} tiles. Unpin one to pin ${title}.`);
    commit({ ...layout, pinned: on ? layout.pinned.filter((p) => p !== id) : [...layout.pinned.filter((p) => p !== id), id], hidden: layout.hidden.filter((h) => h !== id) },
      on ? `${title} unpinned.` : `${title} pinned to the top.`, `${homeKey}-${id}-pin`);
  };
  const hide = (tile: HomeTile) => commit({ ...layout, hidden: [...layout.hidden, tile.id], pinned: layout.pinned.filter((p) => p !== tile.id) }, `${tile.title} hidden. Show it again under Hidden tiles.`);
  const show = (tile: HomeTile) => commit({ ...layout, hidden: layout.hidden.filter((h) => h !== tile.id) }, `${tile.title} shown again.`, `${homeKey}-${tile.id}-hide`);
  const reset = () => commit(EMPTY_LAYOUT, 'The standard layout is back.');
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
