import { lazy, useEffect, useRef, useState, type ComponentType } from 'react';

/**
 * A named export of a module, loaded the first time it renders (React.lazy takes only a default export). A load that
 * fails is tried once more, so one dropped request does not leave the page unable to draw.
 */
export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  return lazy(() => load().catch(() => load()).then((m) => ({ default: m[name] as unknown as ComponentType<unknown> }))) as unknown as M[K];
}

/**
 * A module the page does not need to draw, loaded right after it has drawn and kept from then on. Loading it then,
 * rather than when it is first wanted, puts it in the offline cache and lets it open at once. `wanted` says it is
 * wanted now: a load that failed (offline before it was ever fetched) is tried again, again each time the browser comes
 * back online while it is still wanted, and `onFail` is told each time that fails. `load` must be the same function on
 * every render.
 */
export function useAfterPage<M>(load: () => Promise<M>, wanted = false, onFail?: () => void): M | null {
  const [mod, setMod] = useState<M | null>(null);
  const [tries, setTries] = useState(0);
  const failed = useRef(onFail);
  useEffect(() => { failed.current = onFail; });
  useEffect(() => {
    if (mod || !wanted) return;
    const again = () => setTries((t) => t + 1);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [mod, wanted]);
  useEffect(() => {
    if (mod) return;
    let live = true;
    load().then((m) => { if (live) setMod(() => m); }, () => { if (live && wanted) failed.current?.(); });
    return () => { live = false; };
  }, [load, mod, wanted, tries]);
  return mod;
}
