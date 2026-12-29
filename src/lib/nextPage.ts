import { useFocusWhenShown } from './keyboard';

/**
 * Whether the reader is still where they were when this was called: nothing else focused or pressed since. A page of rows
 * can take a while to come, and the focus it brings is for a reader who waited for it. It is never taken from a search or
 * a filter they have begun on meanwhile. Ask once: asking ends the watch.
 */
export function stillWaiting(): () => boolean {
  const from = document.activeElement;
  let waiting = true;
  // Where a browser does not focus a pressed button, the page itself has the focus, and anything pressed next is elsewhere.
  const gone = (event: Event) => { if (!from || from === document.body || !from.contains(event.target as Node)) waiting = false; };
  document.addEventListener('focusin', gone, true);
  document.addEventListener('pointerdown', gone, true);
  return () => {
    document.removeEventListener('focusin', gone, true);
    document.removeEventListener('pointerdown', gone, true);
    return waiting;
  };
}

/** The part of a list read a page at a time (useInfiniteQuery) that this needs. */
interface Paged<P> { data?: { pages: P[] }; fetchNextPage: () => Promise<{ data?: { pages: P[] } }> }

/**
 * "Show more": reads the next page, then moves focus to the first row it added (the element `focusId` names), so the
 * reader carries on from where they were and is not put back at the top when the button goes with the last page.
 */
export function useNextPage<P, Id extends string | number>(list: Paged<P>, rowsOf: (page: P) => Array<{ id: Id }>, focusId: (id: Id) => string) {
  const focusWhenShown = useFocusWhenShown();
  return async () => {
    const shown = new Set((list.data?.pages ?? []).flatMap(rowsOf).map((r) => r.id));
    const waiting = stillWaiting();
    const read = await list.fetchNextPage();
    const added = (read.data?.pages ?? []).flatMap(rowsOf).find((r) => !shown.has(r.id));
    if (waiting() && added) focusWhenShown(focusId(added.id));
  };
}
