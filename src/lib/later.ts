import { lazy, useEffect, useRef, useState, type ComponentType } from 'react';

type Exports = Record<PropertyKey, unknown>;
/** What each loader gave, or is still fetching: asked for again, it is that same code, so it runs once. */
const loads = new WeakMap<object, Promise<unknown>>();
let marks = 0;

/**
 * The module a file gives when read by its address, as its loader would give it. A module only ever loaded this way is
 * the file's own exports. One that other code imports as well is built into a file that exports it whole under a short
 * name, which the loader the build wrote picks out; read by address, it is the one export that is itself a module
 * and has `has`, an export the caller needs. Null when there is no such one, or more than one.
 */
function moduleIn(file: Exports, has: PropertyKey): Exports | null {
  if (has in file) return file;
  const inner = Object.values(file).filter((v): v is Exports => (v as Exports | null)?.[Symbol.toStringTag] === 'Module' && has in (v as Exports));
  return inner.length === 1 ? inner[0] : null;
}

/**
 * Loads, and once more when that fails, so one dropped request does not leave a page unable to draw.
 *
 * A browser may remember an import that failed for as long as the page is open, and refuse the same address again
 * without asking the network: Chrome 151 does, Chrome 158 does not. So the second try names the code by another
 * address: the one the browser's error gives (Chromium and Firefox name it, on this origin; Safari does not), with a
 * mark after it, which the server reads as the same file. Where the error names no address, the second try is the same
 * import again. `has` names an export the module must have; a second try that loads something else fails as the first
 * did. A load that fails is forgotten, so the next one asked for starts over, under the next mark.
 */
export function loadTwice<M>(load: () => Promise<M>, has: keyof M): Promise<M> {
  let got = loads.get(load) as Promise<M> | undefined;
  if (!got) {
    got = load().catch((e: unknown) => {
      const address = /https?:\S+?\.js\b/.exec((e as Error | null)?.message ?? '')?.[0];
      if (!address?.startsWith(`${location.origin}/`)) return load();
      return (import(/* @vite-ignore */ `${address}?again=${marks += 1}`) as Promise<Exports>).then((file) => { const m = moduleIn(file, has); if (!m) throw e; return m as M; });
    });
    loads.set(load, got);
    got.catch(() => loads.delete(load));
  }
  return got;
}

/**
 * A named export of a module, loaded the first time it renders (React.lazy takes only a default export). A load that
 * fails is tried once more (loadTwice).
 */
export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  return lazy(() => loadTwice(load, name).then((m) => ({ default: m[name] as unknown as ComponentType<unknown> }))) as unknown as M[K];
}

/**
 * A module the page does not need to draw, loaded right after it has drawn and kept from then on. Loading it then,
 * rather than when it is first wanted, puts it in the offline cache and lets it open at once. `wanted` says it is
 * wanted now: a load that failed (offline before it was ever fetched) is tried again, again each time the browser comes
 * back online while it is still wanted, and `onFail` is told each time that fails. `load` must be the same function on
 * every render; `has` names an export the module must have (loadTwice).
 */
export function useAfterPage<M>(load: () => Promise<M>, has: keyof M, wanted = false, onFail?: () => void): M | null {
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
    loadTwice(load, has).then((m) => { if (live) setMod(() => m); }, () => { if (live && wanted) failed.current?.(); });
    return () => { live = false; };
  }, [load, has, mod, wanted, tries]);
  return mod;
}
