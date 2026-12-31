import { useCallback, useState, useSyncExternalStore } from 'react';
import { useIdentity } from '@/lib/queries';
import { draftKey, formHeld, holdForm, showForm } from '@/lib/drafts';

/**
 * A form's fields, as useState holds them, that are still there when the person leaves the page to look something up and
 * comes back. `worded` says whether it holds anything typed: only then is it kept once it is off the screen, and with the
 * words goes everything that gives them their meaning. An answer that arrives after the page was left changes what is
 * kept, so what was sent is not there to be sent again. `blank` and `worded` stand outside the component.
 */
export function useKept<T extends object>(kind: string, id: string, blank: () => T, worded: (form: T) => boolean) {
  const { data: identity } = useIdentity();
  const key = draftKey(identity?.user.id, kind, id);
  const [start] = useState(blank);
  const show = useCallback((draw: () => void) => showForm(key, draw, worded), [key, worded]);
  const form = useSyncExternalStore(show, () => (formHeld(key) as T | undefined) ?? start);
  const set = useCallback((change: Partial<T> | ((now: T) => Partial<T>)) => holdForm<T>(key, (held) => {
    const now = held ?? start;
    return { ...now, ...(typeof change === 'function' ? change(now) : change) };
  }, worded), [key, start, worded]);
  return [form, set] as const;
}
