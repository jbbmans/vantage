/**
 * Where a person was when their session was ended for them (the idle limit, or the server ending it), so that signing
 * in again puts them back on that page and not on Today.
 *
 * Only the page's path is kept, never what follows the question mark: a path holds ids, and a query can hold what
 * somebody typed into a search box. Titles, case references and names are not left on a shared workstation (recent.ts),
 * and nothing here is one. The note lives in this tab alone, under the person's own account, for a working day, and is
 * used once. Anyone else who signs in here starts on Today, and so does a person who chose to sign out.
 *
 * No DOM here: the store is handed in, so the rules can be tested.
 */

export const RETURN_KEY = 'vantage.returnTo';
/** A page left longer ago than this is not gone back to. */
export const RETURN_KEPT_MS = 12 * 60 * 60_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
interface Kept { user: string; to: string; at: number }

/** The pages a signed-out person sees, which are never somewhere to go back to. */
const SIGN_IN_PAGE = /^\/(?:login|register|reset|invite|setup)(?:\/|$)/;

/** A page of this application other than Today: one leading slash, so never an address on another site. */
const isPage = (to: unknown): to is string => typeof to === 'string' && /^\/[^/\\]/.test(to) && !/[?#]/.test(to) && !SIGN_IN_PAGE.test(to);

const tabStore = (): Store => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

/** Notes the page `userId` was on as their session ends. Today and the sign-in pages are not noted: Today is where they land anyway. */
export function rememberPage(userId: string | undefined, pathname: string, store: Store = tabStore(), now = Date.now()): void {
  if (!userId || !isPage(pathname)) return;
  try { store?.setItem(RETURN_KEY, JSON.stringify({ user: userId, to: pathname, at: now } satisfies Kept)); } catch { /* private mode: they land on Today */ }
}

/** Reads the note and throws it away, readable or not. */
function takeNote(store: Store): Partial<Kept> | null {
  try {
    const raw = store?.getItem(RETURN_KEY);
    store?.removeItem(RETURN_KEY);
    return raw ? (JSON.parse(raw) as Partial<Kept> | null) : null;
  } catch { return null; }
}

/** The page to put `userId` back on now that they have signed in, or null. The note is thrown away whoever asks. */
export function pageToReturnTo(userId: string, store: Store = tabStore(), now = Date.now()): string | null {
  const kept = takeNote(store);
  if (!kept || kept.user !== userId || !isPage(kept.to)) return null;
  if (typeof kept.at !== 'number' || !Number.isFinite(kept.at) || kept.at > now || now - kept.at > RETURN_KEPT_MS) return null;
  return kept.to;
}

/** A person who chose to sign out is not brought back anywhere. */
export function forgetPage(store: Store = tabStore()): void {
  try { store?.removeItem(RETURN_KEY); } catch { /* nothing was kept */ }
}
