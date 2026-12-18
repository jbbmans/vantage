import { WARM_ORDER, fetchPageAt } from '@/lib/pages';

/**
 * The pages people open, fetched in the background once the first page has drawn, so that opening one is a change of
 * what is on screen and neither a download nor a wait on a placeholder: a page fetched here is drawn in the same pass as
 * the click that opens it (lazyPage). Each is the same file the route loads, so the browser (and the offline cache)
 * hold one copy.
 */

/** How long after the shell draws before the first page is fetched: the page in front of the person comes first. */
const HEAD_START_MS = 2500;
/** The pause between one page and the next, and how soon to look again while the person's own requests are in flight. */
const BETWEEN_MS = 400;
const BUSY_RETRY_MS = 800;

let started = false;

/**
 * Fetches those pages one at a time and never twice, each only while nothing the person asked for is in flight
 * (`busy`): on a slow connection a background download must never stand in front of a click. A person who asked their
 * browser to save data is left alone, and a page that fails to load here simply loads when it is opened.
 */
export function warmPages(busy: () => boolean = () => false): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  const whenIdle = (run: () => void) => { if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 4000 }); else window.setTimeout(run, 200); };
  let next = 0;
  const step = () => {
    if (next >= WARM_ORDER.length) return;
    // Offline, a download can only fail and its one attempt is spent: wait for the network to return instead.
    if (navigator.onLine === false) { window.addEventListener('online', () => whenIdle(step), { once: true }); return; }
    if (busy() || document.visibilityState === 'hidden') { window.setTimeout(() => whenIdle(step), BUSY_RETRY_MS); return; }
    const page = WARM_ORDER[next];
    next += 1;
    page.preload().catch(() => undefined).finally(() => window.setTimeout(() => whenIdle(step), BETWEEN_MS));
  };
  window.setTimeout(() => whenIdle(step), HEAD_START_MS);
}

/**
 * Fetches a page the moment a link to it is pointed at, touched or reached by keyboard, ahead of the click. This covers
 * the first seconds after the shell draws, before the warm-up has reached that page, and the pages it fetches last.
 * Returns the function that stops listening.
 */
export function warmOnIntent(): () => void {
  const onIntent = (event: Event) => {
    const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!link || link.origin !== window.location.origin || link.target === '_blank') return;
    fetchPageAt(link.pathname, link.search);
  };
  const quiet = { passive: true } as const;
  document.addEventListener('pointerover', onIntent, quiet);
  document.addEventListener('touchstart', onIntent, quiet);
  document.addEventListener('focusin', onIntent, quiet);
  return () => {
    document.removeEventListener('pointerover', onIntent);
    document.removeEventListener('touchstart', onIntent);
    document.removeEventListener('focusin', onIntent);
  };
}
