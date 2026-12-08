import type { ForgotPassword, InviteClaimed, InviteStatus, PasskeyOptions, PasswordSignIn, ResetStatus, SetupStatus, SignedIn, StepUp } from '../../../shared/api/auth';
import type { Ok } from '../../../shared/api/common';
import { clearDrafts } from '../drafts.ts';
import { outbox } from '../outbox.ts';
import { ApiError, api, markSignedIn, markSignedOut } from './client.ts';

export const setupStatus = () => api.get<SetupStatus>('/auth/setup');
export const runSetup = (payload: unknown) => api.post<SignedIn>('/auth/setup', payload).then((r) => { markSignedIn(); return r; });
export const register = (payload: unknown) => api.post<SignedIn>('/auth/register', payload).then((r) => { markSignedIn(); return r; });
export const login = (username: string, password: string) => api.post<PasswordSignIn>('/auth/login', { username, password }).then((r) => { if (r.ok) markSignedIn(); return r; });
/** The browser presents the card's certificate during the TLS handshake; there is nothing to send but the request. */
export const cacLogin = () => api.post<SignedIn>('/auth/cac').then((r) => { markSignedIn(); return r; });
export const loginMfa = (challenge: string, code: string) => api.post<SignedIn>('/auth/login/mfa', { challenge, code }).then((r) => { markSignedIn(); return r; });
export const passkeyOptions = (username?: string) => api.post<PasskeyOptions>('/auth/passkey/options', { username });
export const passkeyVerify = (key: string, response: unknown) => api.post<SignedIn>('/auth/passkey/verify', { key, response }).then((r) => { markSignedIn(); return r; });
/**
 * Signs out. Unsaved text in this browser goes whatever the server answers: the person asked to sign out. Entries still
 * queued to send go too once the server has answered (VANTAGE-SEC-007): online, the queue has already sent what it can,
 * and what is left failed and is listed for the person. Offline the sign-out itself fails, and the queue stays to send.
 */
export const logout = async () => {
  try { await api.post<Ok>('/auth/logout'); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; } finally { clearDrafts(); }
  await outbox.clear();
  markSignedOut();
};
export const sudo = (password: string) => api.post<StepUp>('/auth/sudo', { password });
export const cacStepUp = () => api.post<StepUp>('/auth/cac/step-up');
/** Accepts an invitation into the account already signed in: the same record, a new unit. */
export const claimInvite = (token: string) => api.post<InviteClaimed>('/auth/invite/claim', { token });
export const forgotPassword = (identifier: string) => api.post<ForgotPassword>('/auth/forgot', { identifier });
export const resetStatus = (token: string) => api.get<ResetStatus>(`/auth/reset?token=${encodeURIComponent(token)}`);
export const resetPassword = (token: string, password: string) => api.post<PasswordSignIn>('/auth/reset', { token, password }).then((r) => { if (r.ok) markSignedIn(); return r; });
export const inviteStatus = (token: string) => api.get<InviteStatus>(`/auth/invite?token=${encodeURIComponent(token)}`);
export const acceptInvite = (payload: unknown) => api.post<SignedIn>('/auth/invite/accept', payload).then((r) => { markSignedIn(); return r; });
