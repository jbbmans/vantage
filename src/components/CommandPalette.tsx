import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, BookOpen, Building2, CornerDownLeft, History, Plus, Search } from 'lucide-react';
import type { NavPage } from '@/config/nav';
import * as api from '@/lib/api';
import { useIdentity } from '@/lib/queries';
import { useReturnFocus } from '@/components/ui/Dialog';
import { shortcutsOn } from '@/lib/keyboard';
import { useView, viewLabel } from '@/lib/view';
import { recentVisits } from '@/lib/recent';
import { cn } from '@/lib/utils';

interface Item { id: string; title: string; subtitle?: string | null; kind: string; to?: string; run?: () => void; ownsFocus?: boolean }
/** What the server last answered: the words it was asked about, what it found, and why it could not look if it could not. */
interface Answer { q: string; found: Item[]; failed: string | null }
const UNASKED: Answer = { q: '', found: [], failed: null };
/**
 * Something the palette can do rather than open; matched on its title and its keywords. One that `ownsFocus` puts focus
 * somewhere itself (a tutorial's panel), so the palette does not hand it back to Search as it closes.
 */
export interface PaletteAction { id: string; title: string; subtitle?: string; keywords?: string; run: () => void; ownsFocus?: boolean }

export default function CommandPalette({ open, onOpenChange, onQuickLog, nav, extra = [] }: { open: boolean; onOpenChange: (o: boolean) => void; onQuickLog: (seed?: string) => void; nav: NavPage[]; extra?: PaletteAction[] }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<Answer>(UNASKED);
  const [attempt, setAttempt] = useState(0);
  const [reference, setReference] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const { data: identity } = useIdentity();
  const { view, views, setView } = useView(identity);
  const keysOn = shortcutsOn(identity?.prefs);
  // Closed, focus goes back to what opened it (the header's Search), or to the page that was chosen here.
  useReturnFocus(open);
  const leaving = useRef(false);
  const handsOff = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The reader moved the highlight where it is, since the words and the list last changed.
  const reached = useRef(false);

  useEffect(() => { if (open) { setQuery(''); setAnswer(UNASKED); setReference([]); setActive(0); } }, [open]);
  // The desk reference is searched only while its page is offered (ADR-0079): every result there leads to it.
  const referenceOn = nav.some((n) => n.to === '/reference');
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || !referenceOn) { setReference([]); return; }
    let live = true;
    import('@/lib/referenceIndex').then(({ searchReference }) => { if (live) setReference(searchReference(q, 5).map((h) => ({ ...h, kind: 'reference' }))); }).catch(() => undefined);
    return () => { live = false; };
  }, [query, referenceOn]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setAnswer(UNASKED); return; }
    let live = true;
    const t = setTimeout(() => api.search(q)
      .then((r) => { if (live) setAnswer({ q, found: (r.results || []).map((x) => ({ id: `${x.type}-${x.id}`, title: x.title, subtitle: x.subtitle, kind: x.type, to: x.to })), failed: null }); })
      .catch((e) => { if (live) setAnswer({ q, found: [], failed: api.errorText(e) }); }), 160);
    return () => { live = false; clearTimeout(t); };
  }, [query, attempt]);
  const asked = query.trim();
  const failed = answer.q === asked ? answer.failed : null;
  // The button goes as it is pressed, so the keyboard goes back to the box.
  const tryAgain = () => { setAnswer(UNASKED); setAttempt((n) => n + 1); field.current?.focus(); };

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    // A typed apostrophe is straight; titles are set with curly ones (“What’s new”). Either finds either.
    const plain = (s: string) => s.replace(/[‘’]/g, "'");
    const more: Item[] = extra.filter((a) => !q || plain(`${a.title} ${a.keywords || ''}`.toLowerCase()).includes(plain(q))).map((a) => ({ id: `act-${a.id}`, title: a.title, subtitle: a.subtitle, kind: 'action', run: a.run, ownsFocus: a.ownsFocus }));
    const log: Item = { id: 'act-log', title: q && !/^(go|open|nav)/.test(q) && q.length > 6 ? `Log activity: “${query.trim()}”` : 'Log activity', subtitle: keysOn ? 'Press N anywhere' : undefined, kind: 'action', run: () => onQuickLog(q.length > 6 ? query.trim() : '') };
    // An action named by what was typed ("dark", "pdf") comes before the catch-all "log this sentence".
    const actions: Item[] = q ? (more.length ? [...more, log] : [log]) : [log];
    const pages = nav.filter((n) => !q || `${n.label} ${n.hint} ${n.keywords || ''}`.toLowerCase().includes(q)).map((n) => ({ id: `nav-${n.to}`, title: n.label, subtitle: n.key && keysOn ? `G then ${n.key.toUpperCase()} · ${n.hint}` : n.hint, kind: 'page', to: n.to }));
    const switches = views.length > 1 ? views.filter((v) => v.id !== view?.id && (!q || `view ${viewLabel(v)} ${v.name}`.toLowerCase().includes(q))).map((v) => ({ id: `view-${v.id}`, title: `View ${viewLabel(v)}`, subtitle: v.teams ? `Whole command · ${v.teams} ${v.teams === 1 ? 'team' : 'teams'}` : v.level === 'full' ? 'Team' : 'Team overview', kind: 'view', run: () => setView(v.id) })) : [];
    const recent = recentVisits(identity?.user.id).slice(0, 5).map((r) => ({ id: `recent-${r.to}`, title: r.title, subtitle: r.kind === 'case' ? 'Document you opened' : r.kind === 'marine' ? 'Marine you opened' : 'Entry you opened', kind: 'recent', to: r.to }));
    if (!q) return [...recent, ...actions, ...pages, ...switches.slice(0, 3), ...more];
    return /^(view|switch)/.test(q) ? [...switches, ...actions, ...pages, ...answer.found, ...reference] : [...answer.found, ...reference, ...actions, ...switches, ...pages];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, answer.found, reference, nav, onQuickLog, views, view, setView, open, identity?.user.id, extra, keysOn]);

  // A new list starts at its top, where the highlight is. New by what is in it: another list may be just as long.
  const listed = items.map((item) => item.id).join('\n');
  useEffect(() => { reached.current = false; setActive(0); if (list.current) list.current.scrollTop = 0; }, [listed]);

  const choose = (item: Item) => { onOpenChange(false); if (item.ownsFocus) handsOff.current = true; if (item.run) item.run(); else if (item.to) { leaving.current = true; navigate(item.to); } };
  // Focus stays in the search box, which names the highlighted result, so the browser scrolls nothing by itself: an arrow
  // key brings the result it moves to into view, inside the list's own padding. The list's own scroll, as the queue moves
  // its cursor. A result the pointer moves over is highlighted where it lies, and the list stays put. Moves, not entries:
  // scrolling slides other results under a resting pointer, and those would take the highlight back from the arrow keys.
  const move = (to: number) => {
    reached.current = true;
    setActive(to);
    const box = list.current;
    const row = box?.children[to];
    if (!box || !row) return;
    const pad = parseFloat(getComputedStyle(box).paddingTop) || 0;
    const view = box.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    if (at.top < view.top + pad) box.scrollTop -= view.top + pad - at.top;
    else if (at.bottom > view.bottom - pad) box.scrollTop += at.bottom - view.bottom + pad;
  };
  // Until these words are answered, what the server found for the ones before them is still listed. Enter does not open
  // one of those unless the reader moved to it; anything else listed (an action, a page, a view) is for these words.
  const outdated = (item: Item) => answer.q !== asked && !reached.current && answer.found.includes(item);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(Math.min(items.length - 1, active + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(Math.max(0, active - 1)); }
    // Enter held on the button that opened Search comes again here, and would open the first result before it is read.
    else if (e.key === 'Enter' && items[active]) { e.preventDefault(); if (!e.repeat && !outdated(items[active])) choose(items[active]); }
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-deep/50" />
        <DialogPrimitive.Content aria-describedby=""
          onCloseAutoFocus={(e) => { if (handsOff.current) { handsOff.current = false; e.preventDefault(); return; } if (!leaving.current) return; leaving.current = false; e.preventDefault(); document.getElementById('main')?.focus({ preventScroll: true }); }}
          className="fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-1.5rem)] max-w-2xl -translate-x-1/2 overflow-hidden rounded-2xl bg-surface shadow-modal animate-popover-in focus:outline-none">
          <DialogPrimitive.Title className="sr-only">Search and jump</DialogPrimitive.Title>
          <div className="flex items-center gap-3 border-b border-line px-5">
            <Search className="h-[18px] w-[18px] text-ink-3" />
            <input ref={field} autoFocus value={query} onChange={(e) => { reached.current = false; setQuery(e.target.value); }} onKeyDown={onKey} placeholder="Search work, records, people, the FMRA reference, or jump to a page…" className="h-14 flex-1 bg-transparent text-md text-ink outline-none placeholder:text-ink-3 focus-visible:shadow-none" aria-label="Search" role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={items[active]?.id} />
            <kbd className="kbd">Esc</kbd>
          </div>
          {/* Outside the list, so it is read out once and is never a result. */}
          <div className={cn('flex items-center gap-3 px-5 text-sm text-ink-2', failed && 'border-b border-line py-2')}>
            <p role="status" className="min-w-0 flex-1">{failed}</p>
            {failed && <button type="button" onClick={tryAgain} className="tap inline-flex shrink-0 items-center rounded-md px-2 py-1.5 text-xs font-medium text-accent hover:underline">Try again</button>}
          </div>
          <ul ref={list} id="palette-list" role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
            {items.map((item, i) => (
              <li key={item.id} id={item.id} role="option" aria-selected={i === active} onMouseMove={() => { reached.current = true; if (i !== active) setActive(i); }} onClick={() => choose(item)} className={cn('flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors', i === active ? 'bg-surface-2 text-ink' : 'text-ink-2')}>
                <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', item.kind === 'action' ? 'bg-accent/10 text-accent' : item.kind === 'reference' ? 'bg-accent-2/10 text-accent-2' : 'bg-surface-2 text-ink-3')}>
                  {item.kind === 'action' ? <Plus className="h-3.5 w-3.5" /> : item.kind === 'reference' ? <BookOpen className="h-3.5 w-3.5" /> : item.kind === 'view' ? <Building2 className="h-3.5 w-3.5" /> : item.kind === 'recent' ? <History className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{item.title}</span>
                  {item.subtitle && <span className="block truncate text-xs text-ink-3">{item.subtitle}</span>}
                </span>
                {i === active ? <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden /> : <span className="chip shrink-0">{item.kind}</span>}
              </li>
            ))}
            {items.length === 0 && <li className="px-3 py-8 text-center text-sm text-ink-3">Nothing matches.</li>}
          </ul>
          <div className="flex items-center gap-4 border-t border-line bg-surface-2/60 px-5 py-2 text-2xs text-ink-3">
            <span className="flex items-center gap-1"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> move</span>
            <span className="flex items-center gap-1"><kbd className="kbd">↵</kbd> open</span>
            {keysOn && <span className="ml-auto">Press <kbd className="kbd">N</kbd> anywhere to log</span>}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
