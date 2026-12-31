import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { ariaShortcut, isTextEntry, ownsKeys, shortcutLabel } from '@/lib/keyboard';
import { cn } from '@/lib/utils';

/** Something a notice offers to do about what it says: Undo, or the step that usually follows. */
export interface ToastAction { label: string; onClick: () => void }
interface Toast { id: number; kind: 'success' | 'error' | 'info'; message: string; actions: ToastAction[] }
type Tell = (message: string, action?: ToastAction | ToastAction[]) => void;
interface ToastApi { success: Tell; error: Tell; info: Tell }
const Ctx = createContext<ToastApi>({ success: () => {}, error: () => {}, info: () => {} });
export const useToast = () => useContext(Ctx);

/**
 * How long a notice stays. One that offers something to do stays long enough to be read and reached for, and its time
 * stops while the pointer or the keyboard is on it.
 */
const lifeOf = (t: Pick<Toast, 'kind' | 'actions'>) => (t.actions.length ? 10_000 : t.kind === 'error' ? 7000 : 3800);
/** A notice that offers something to do is not pushed off by the notices that follow. At most this many of them stay. */
const OFFERS_KEPT = 2;
const undoOf = (t: Toast) => t.actions.find((a) => a.label === 'Undo');

/**
 * ⌘Z or Ctrl+Z presses the Undo of the newest notice that has one. The notices are the last thing on the page, so from a
 * row of the queue Tab came to Undo after the whole list, and mostly after the notice had gone. In a field the key is the
 * browser's own and undoes the typing; behind an open dialog, which may hold words nobody has saved, it does nothing. It is
 * not a single key, so it works with the single-key shortcuts off (WCAG 2.1.4).
 */
function useUndoKey(offer: Toast | undefined, press: (t: Toast, action: ToastAction) => void) {
  useEffect(() => {
    const action = offer && undoOf(offer);
    if (!action) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return;
      if (event.defaultPrevented || isTextEntry(event.target) || ownsKeys(event.target)) return;
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      // Left to the browser, the key would also undo what was last typed in a field that has lost the focus.
      event.preventDefault();
      // A key held down is one press: its repeats would press the Undo of the notice before this one.
      if (!event.repeat) press(offer, action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [offer, press]);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const timers = useRef(new Map<number, number>());
  const hold = useCallback((id: number) => { window.clearTimeout(timers.current.get(id)); timers.current.delete(id); }, []);
  const drop = useCallback((id: number) => { hold(id); setToasts((t) => t.filter((x) => x.id !== id)); }, [hold]);
  const arm = useCallback((t: Toast) => { hold(t.id); timers.current.set(t.id, window.setTimeout(() => drop(t.id), lifeOf(t))); }, [hold, drop]);
  useEffect(() => { const running = timers.current; return () => { for (const timer of running.values()) window.clearTimeout(timer); }; }, []);

  const push = useCallback((kind: Toast['kind'], message: string, action?: ToastAction | ToastAction[]) => {
    const toast: Toast = { id: ++counter.current, kind, message, actions: action ? [action].flat() : [] };
    // The newest notice takes the place of the last plain one. One that offers an Undo stays until its own time is up.
    setToasts((t) => {
      const offers = t.filter((x) => x.actions.length);
      const kept = toast.actions.length ? OFFERS_KEPT - 1 : OFFERS_KEPT;
      return [...offers.slice(offers.length - kept), toast];
    });
    arm(toast);
  }, [arm]);
  const api = useMemo<ToastApi>(() => ({ success: (m, a) => push('success', m, a), error: (m, a) => push('error', m, a), info: (m, a) => push('info', m, a) }), [push]);
  const press = useCallback((t: Toast, action: ToastAction) => { action.onClick(); drop(t.id); }, [drop]);
  const offer = toasts.findLast(undoOf);
  useUndoKey(offer, press);
  return (
    <Ctx.Provider value={api}>
      {children}
      {/* Never printed: a message still up when a page is printed ("Downloaded ...", "Saved") is not part of the page. */}
      <div data-toasts="" className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+var(--tabbar,0px)+var(--tutorial-lift,0px))] z-[60] flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6" aria-live="polite">
        {toasts.map((t) => {
          const Icon = t.kind === 'success' ? CheckCircle2 : t.kind === 'error' ? AlertCircle : Info;
          return (
            <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} onMouseEnter={() => hold(t.id)} onMouseLeave={() => arm(t)} onFocus={() => hold(t.id)} onBlur={() => arm(t)}
              className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl bg-surface px-3.5 py-3 text-sm shadow-pop animate-scale-in">
              <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-lg', t.kind === 'success' && 'bg-good/10 text-good', t.kind === 'error' && 'bg-bad/10 text-bad', t.kind === 'info' && 'bg-info/10 text-info')}><Icon className="h-3.5 w-3.5" /></span>
              <span className="min-w-0 flex-1 pt-0.5 leading-snug text-ink">{t.message}</span>
              {t.actions.map((a) => {
                const keyed = t === offer && a === undoOf(t);
                return (
                  <button key={a.label} type="button" onClick={() => press(t, a)} aria-keyshortcuts={keyed ? ariaShortcut('Z') : undefined}
                    className="-my-0.5 shrink-0 rounded px-1 py-1 text-xs font-semibold text-accent hover:underline">
                    {a.label}{keyed && <kbd className="kbd ml-1.5 hidden lg:inline-flex" aria-hidden>{shortcutLabel('Z')}</kbd>}
                  </button>
                );
              })}
              <button type="button" onClick={() => drop(t.id)} className="-my-0.5 shrink-0 rounded p-[5px] text-ink-3 hover:text-ink" aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
