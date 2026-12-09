/**
 * Signing out when the server cannot be told (register: failed-sign-out-keeps-browser-state).
 *
 * The person asked to sign out, so nothing of theirs stays on show in this browser whatever the server answered:
 * drafts, recent visits and the signed-in marker all go. If the server could not be reached or failed, its session is
 * still open there, and this browser remembers that it owes a sign-out. At the next start, or when the network
 * returns, it ends that session before anything else. Entries still queued to send stay, as they do offline
 * (VANTAGE-SEC-007): each carries its owner, and goes only when that person signs in here again.
 *
 * No DOM here: the parts are handed in, so the rules can be tested.
 */

export const SIGN_OUT_PENDING_KEY = 'vantage.signOutPending';

export interface SignOutParts {
  /** Ends the server's session. Resolves when it is over, or there was none; rejects when the server could not be told. */
  endSession: () => Promise<void>;
  /** Everything of the person this browser shows or keeps besides the queue. */
  clearBrowser: () => void;
  clearQueue: () => Promise<void>;
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** True when someone has signed in here since: the session cookie is theirs now, and is not to be ended. */
  signedInAgain: () => boolean;
}

const forget = (p: SignOutParts) => { try { p.store?.removeItem(SIGN_OUT_PENDING_KEY); } catch { /* private mode */ } };

export const signOutIsPending = (store: SignOutParts['store']): boolean => {
  try { return Boolean(store?.getItem(SIGN_OUT_PENDING_KEY)); } catch { return false; }
};

/** Signs out of this browser at once, and of the server if it answers. `ended` is false when the server still holds the session. */
export async function signOut(p: SignOutParts): Promise<{ ended: boolean }> {
  let ended = true;
  try { await p.endSession(); } catch { ended = false; }
  p.clearBrowser();
  if (ended) { await p.clearQueue(); forget(p); return { ended }; }
  try { p.store?.setItem(SIGN_OUT_PENDING_KEY, new Date().toISOString()); } catch { /* private mode: the session ends by its idle limit */ }
  return { ended };
}

/** Ends the session a failed sign-out left on the server, unless someone has signed in here since. */
export async function finishPendingSignOut(p: SignOutParts): Promise<'none' | 'superseded' | 'ended' | 'pending'> {
  if (!signOutIsPending(p.store)) return 'none';
  if (p.signedInAgain()) { forget(p); return 'superseded'; }
  try { await p.endSession(); } catch { return 'pending'; }
  // Between asking and the answer nobody can have signed in without the marker saying so.
  if (!p.signedInAgain()) p.clearBrowser();
  forget(p);
  return 'ended';
}
