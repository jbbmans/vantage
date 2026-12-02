import { clearDrafts } from '../drafts.ts';
import { ApiError, api, markSignedIn, markSignedOut } from './client.ts';

export const setupStatus = () => api.get('/auth/setup');
export const runSetup = (payload: unknown) => api.post('/auth/setup', payload).then((r) => { markSignedIn(); return r; });
export const register = (payload: unknown) => api.post('/auth/register', payload).then((r) => { markSignedIn(); return r; });
export const login = (username: string, password: string) => api.post('/auth/login', { username, password }).then((r) => { if (r.ok) markSignedIn(); return r; });
/** The browser presents the card's certificate during the TLS handshake; there is nothing to send but the request. */
export const cacLogin = () => api.post('/auth/cac').then((r) => { markSignedIn(); return r; });
export const loginMfa = (challenge: string, code: string) => api.post('/auth/login/mfa', { challenge, code }).then((r) => { markSignedIn(); return r; });
export const passkeyOptions = (username?: string) => api.post('/auth/passkey/options', { username });
export const passkeyVerify = (key: string, response: unknown) => api.post('/auth/passkey/verify', { key, response }).then((r) => { markSignedIn(); return r; });
/** Signs out. Unsaved text in this browser goes whatever the server answers: the person asked to sign out. */
export const logout = async () => {
  try { await api.post('/auth/logout'); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; } finally { clearDrafts(); }
  markSignedOut();
};
export const sudo = (password: string) => api.post('/auth/sudo', { password });
export const cacStepUp = () => api.post('/auth/cac/step-up');
/** Accepts an invitation into the account already signed in: the same record, a new unit. */
export const claimInvite = (token: string): Promise<{ ok: true; unit_id: string; unit_name: string; primary: boolean }> => api.post('/auth/invite/claim', { token });
export const forgotPassword = (identifier: string) => api.post('/auth/forgot', { identifier });
export const resetStatus = (token: string) => api.get(`/auth/reset?token=${encodeURIComponent(token)}`);
export const resetPassword = (token: string, password: string) => api.post('/auth/reset', { token, password }).then((r) => { if (r.ok) markSignedIn(); return r; });
export const inviteStatus = (token: string) => api.get(`/auth/invite?token=${encodeURIComponent(token)}`);
export const acceptInvite = (payload: unknown) => api.post('/auth/invite/accept', payload).then((r) => { markSignedIn(); return r; });
