import type { ForgotPassword, InviteClaimed, InviteStatus, PasskeyOptions, PasswordSignIn, ResetStatus, SetupStatus, SignedIn, StepUp } from '../../../shared/api/auth';
import type { Ok } from '../../../shared/api/common';
import { clearDrafts } from '../drafts.ts';
import { outbox } from '../outbox.ts';
import { ApiError, api, hasSignedInMarker, markSignedIn, markSignedOut, tellOtherTabs } from './client.ts';
import { finishPendingSignOut, signOut, signOutIsPending, type SignOutParts } from '../signOut.ts';

export const setupStatus = () => api.get<SetupStatus>('/auth/setup');
export const runSetup = (payload: unknown) => api.post<SignedIn>('/auth/setup', payload).then((r) => { markSignedIn(); return r; });
export const register = (payload: unknown) => api.post<SignedIn>('/auth/register', payload).then((r) => { markSignedIn(); return r; });
export const login = (username: string, password: string) => api.post<PasswordSignIn>('/auth/login', { username, password }).then((r) => { if (r.ok) markSignedIn(); return r; });
/** The browser presents the card's certificate during the TLS handshake; there is nothing to send but the request. */
export const cacLogin = () => api.post<SignedIn>('/auth/cac').then((r) => { markSignedIn(); return r; });
export const loginMfa = (challenge: string, code: string) => api.post<SignedIn>('/auth/login/mfa', { challenge, code }).then((r) => { markSignedIn(); return r; });
export const passkeyOptions = (username?: string) => api.post<PasskeyOptions>('/auth/passkey/options', { username });
export const passkeyVerify = (key: string, response: unknown) => api.post<SignedIn>('/auth/passkey/verify', { key, response }).then((r) => { markSignedIn(); return r; });
const browserStore = (): SignOutParts['store'] => { try { return window.localStorage; } catch { return null; } };
const signOutParts = (): SignOutParts => ({
  // A session the server no longer knows is a session ended.
  endSession: async () => { try { await api.post<Ok>('/auth/logout'); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; } },
  clearBrowser: () => { clearDrafts(); markSignedOut(); tellOtherTabs(); },
  clearQueue: () => outbox.clear(),
  store: browserStore(),
  signedInAgain: hasSignedInMarker,
});

/**
 * Signs out (src/lib/signOut.ts). This browser is signed out whatever the server answers: unsaved text, recent visits
 * and the signed-in marker go. Entries still queued to send go too once the server has answered (VANTAGE-SEC-007).
 * When the server could not be told, `ended` is false: its session is ended as soon as it can be reached, and the
 * queue stays for its owner.
 */
export const logout = () => signOut(signOutParts());
/** Ends the session a failed sign-out left on the server. Run at start and when the network returns. */
export const finishSignOut = () => finishPendingSignOut(signOutParts());
export const signOutPending = () => signOutIsPending(browserStore());
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void finishSignOut(); });
  queueMicrotask(() => { void finishSignOut(); });
}
export const sudo = (password: string) => api.post<StepUp>('/auth/sudo', { password });
export const cacStepUp = () => api.post<StepUp>('/auth/cac/step-up');
/** Accepts an invitation into the account already signed in: the same record, a new unit. */
export const claimInvite = (token: string) => api.post<InviteClaimed>('/auth/invite/claim', { token });
export const forgotPassword = (identifier: string) => api.post<ForgotPassword>('/auth/forgot', { identifier });
export const resetStatus = (token: string) => api.get<ResetStatus>(`/auth/reset?token=${encodeURIComponent(token)}`);
export const resetPassword = (token: string, password: string) => api.post<PasswordSignIn>('/auth/reset', { token, password }).then((r) => { if (r.ok) markSignedIn(); return r; });
export const inviteStatus = (token: string) => api.get<InviteStatus>(`/auth/invite?token=${encodeURIComponent(token)}`);
export const acceptInvite = (payload: unknown) => api.post<SignedIn>('/auth/invite/accept', payload).then((r) => { markSignedIn(); return r; });
