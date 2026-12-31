import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/lib/sudo';
import * as api from '@/lib/api';

/** A console action: done after a recent confirmation, with its result or its refusal said in a message. Null when refused. */
export function useAct() {
  const toast = useToast();
  return async <T,>(label: string, fn: () => Promise<T>, after?: () => void): Promise<T | null> => {
    try { const r = await withSudo(fn); toast.success(label); after?.(); return r; } catch (e) { toast.error(api.errorText(e)); return null; }
  };
}

/**
 * Runs what it is given, and says whether that is still going: true from the press until the answer or the refusal.
 *
 * `open`, where the button that runs it stands in a dialog that stays on the page when closed: whether that is open.
 * (One that is drawn only while it is open needs none.) What one opening of it sent is not the next one's. An answer
 * that comes after the dialog was closed is null, so it closes nothing opened since and leaves alone what is being
 * typed there, and it keeps no button there busy. What is run is given `here`, which says whether the dialog it was
 * pressed in is still the one on screen.
 */
export function usePending(open = true) {
  const [opening, setOpening] = useState({ open, n: 0 });
  if (opening.open !== open) setOpening({ open, n: opening.n + 1 });
  // None at all once the dialog is off the page, as one that is drawn only while it has something to show is when closed.
  const now = useRef(-1);
  useEffect(() => { now.current = opening.n; return () => { now.current = -1; }; }, [opening.n]);
  const [working, setWorking] = useState<number | null>(null);
  const during = async <T,>(fn: (here: () => boolean) => Promise<T>): Promise<T | null> => {
    const mine = opening.n;
    const here = () => now.current === mine;
    setWorking(mine);
    try { const r = await fn(here); return here() ? r : null; } finally { setWorking((w) => (w === mine ? null : w)); }
  };
  return [during, working === opening.n] as const;
}

/**
 * For a form that stays on the page: empties a field once what it held was taken, and leaves alone what was typed into it
 * while the answer was on its way. `setText(emptied(text))`, with `text` as it was sent.
 */
export const emptied = (sent: string) => (now: string) => (now === sent ? '' : now);

/** What a form holds now, for an answer that closes the form only where nothing was typed since it was sent. */
export function useNow<T>(value: T) {
  const now = useRef(value);
  useEffect(() => { now.current = value; }, [value]);
  return () => now.current;
}

/**
 * useAct for the one button that saves a dialog, with whether it is still working, for the button's `loading`, and
 * usePending's own `during` for one that answers a refusal itself. A list's row buttons keep to useAct: one of them at
 * work must not show every row busy.
 */
export function usePendingAct(open = true) {
  const act = useAct();
  const [during, pending] = usePending(open);
  return [<T,>(label: string, fn: () => Promise<T>, after?: () => void) => during(() => act(label, fn, after)), pending, during] as const;
}
