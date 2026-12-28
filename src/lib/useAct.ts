import { useState } from 'react';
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

/** Runs what it is given, and says whether that is still going: true from the press until the answer or the refusal. */
export function usePending() {
  const [pending, setPending] = useState(false);
  const during = async <T,>(fn: () => Promise<T>): Promise<T> => { setPending(true); try { return await fn(); } finally { setPending(false); } };
  return [during, pending] as const;
}

/**
 * useAct for the one button that saves a dialog, with whether it is still working, for the button's `loading`. A list's
 * row buttons keep to useAct: one of them at work must not show every row busy.
 */
export function usePendingAct() {
  const act = useAct();
  const [during, pending] = usePending();
  return [<T,>(label: string, fn: () => Promise<T>, after?: () => void) => during(() => act(label, fn, after)), pending] as const;
}
