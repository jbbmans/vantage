import { clearDrafts } from '../drafts.ts';
import { clearRecentVisits } from '../recent.ts';

/**
 * The signed-in marker: the cookie the page can read (the session's own is httpOnly). Each sign-in sets a value of its
 * own, so the value a request left with says which sign-in it was sent under. `undefined` when the cookie cannot be read.
 */
const signedInMarker = (): string | null | undefined => {
  try { return /(?:^|;\s*)vantage_signed_in=([^;]*)/.exec(document.cookie)?.[1] ?? null; } catch { return undefined; }
};

let sessionState: 'none' | 'unknown' | 'active' = signedInMarker() === null ? 'none' : 'unknown';

// The sign-in cookies end with the browser and local storage does not: a browser closed without signing out starts here
// signed out, with what the last person opened still listed on the device. Their unsaved text is theirs to come back to.
if (sessionState === 'none') clearRecentVisits();

export class ApiError extends Error {
  status: number; code: string | null; fieldErrors: Record<string, string> | null; extra: Record<string, unknown>;
  constructor(message: string, status: number, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = (extra.code as string) || null;
    this.fieldErrors = (extra.fieldErrors as Record<string, string>) || null;
    this.extra = extra;
  }
}

export const errorText = (err: unknown): string => {
  if (err instanceof ApiError) {
    const fields = err.fieldErrors ? Object.values(err.fieldErrors).join(' ') : '';
    return err.fieldErrors && Object.keys(err.fieldErrors).length ? fields : err.message;
  }
  return err instanceof Error ? err.message : 'Request failed.';
};

export const isOffline = (err: unknown) => err instanceof ApiError && err.status === 0;

/** Set when the person accepts the sign-in notice; sent with each sign-in, and forgotten at sign-out so it is shown again. */
let consentAccepted = false;
let sessionExpiry: number | null = null;
/** The latest server deadline, including a response received before IdleGuard mounted. */
export const sessionExpiresAt = () => sessionExpiry;
export const acceptConsent = () => { consentAccepted = true; };
export const consentWasAccepted = () => consentAccepted;

export function markSignedOut() {
  sessionExpiry = null;
  sessionState = 'none';
  consentAccepted = false;
  clearDrafts();
  clearRecentVisits();
  try { document.cookie = 'vantage_signed_in=; Max-Age=0; path=/'; } catch {}
}

export const hasSession = () => sessionState !== 'none';
/** True when the signed-in marker is set: someone is signed in on this browser. */
export const hasSignedInMarker = () => Boolean(signedInMarker());
export const markSignedIn = () => {
  sessionState = 'active';
  // A sign-out that never reached the server is superseded: the session cookie is this sign-in's now.
  try { window.localStorage.removeItem('vantage.signOutPending'); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent('vantage:signed-in'));
};

/**
 * A request was answered 401. If someone signed in again after it left (in this tab or another: a role grant ends a
 * person's sessions, and they sign in anew), the 401 is about the session that sign-in replaced, and the browser is
 * signed in: the page picks up the new session rather than clear the marker that sign-in set. Otherwise the session it
 * was sent with has ended, and the page signs out. A clearing can still land after a sign-in this page could not see
 * yet; the next document served to the live session puts the marker back (restoreSignedInMarker, server/routes/auth.ts).
 */
function sessionEnded(sentWith: string | null | undefined) {
  if (sessionState === 'none') return;
  const current = signedInMarker();
  if (current && sentWith !== undefined && current !== sentWith) { markSignedIn(); return; }
  markSignedOut();
  announceSignedOut('ended');
}

/**
 * Why this browser is signed out: the person chose to, or the session was ended for them (the idle limit ran out, or
 * the server ended it). Someone signed out for them is put back on their page when they sign in again (returnTo.ts).
 */
export type SignedOutWhy = 'chosen' | 'ended';
export function announceSignedOut(why: SignedOutWhy) {
  window.dispatchEvent(new CustomEvent<SignedOutWhy>('vantage:signed-out', { detail: why }));
}

/**
 * The zone this device is in, sent with every request: for a person who has chosen no zone of their own, the server
 * counts today and a period's days where they are, as this page does (server/lib/zone.ts).
 */
const DEVICE_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || '';

/**
 * Why a request or a download did not go through, in the words the page shows. Status 0 is no answer at all. 502 to 504
 * with no answer of Vantage's own is the host's page while a deploy restarts the service.
 */
function refusal(status: number, payload: Record<string, unknown> | null = null, fallback = ''): ApiError {
  if (status === 0) return new ApiError('Cannot reach the Vantage server. Check your connection.', 0, { code: 'offline' });
  if (status >= 502 && status <= 504 && !payload) return new ApiError('Vantage is being updated, so this did not go through. Try again in a minute.', status, { code: 'updating' });
  return new ApiError((payload?.error as string) || fallback, status, payload || {});
}

export async function request<T = unknown>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  let res: Response;
  const sentWith = signedInMarker();
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      method,
      credentials: 'same-origin',
      headers: { ...(body instanceof Blob || body instanceof ArrayBuffer ? {} : { 'content-type': 'application/json' }), ...(init.headers as Record<string, string> | undefined), 'x-vantage-client': '1', ...(consentAccepted ? { 'x-vantage-consent': '1' } : {}), 'x-vantage-zone': DEVICE_ZONE },
      body: body === undefined ? undefined : body instanceof Blob || body instanceof ArrayBuffer ? (body as BodyInit) : JSON.stringify(body),
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw refusal(0);
  }
  if (res.status === 401) {
    sessionEnded(sentWith);
    const text = await res.text().catch(() => '');
    let payload: any = null; try { payload = JSON.parse(text); } catch {}
    throw new ApiError(payload?.error || 'Your session has expired. Sign in again.', 401, payload || {});
  }
  const expires = res.headers.get('x-session-expires');
  if (expires && Number.isFinite(Date.parse(expires))) {
    sessionExpiry = Date.parse(expires);
    window.dispatchEvent(new CustomEvent('vantage:session-expires', { detail: sessionExpiry }));
  }
  const text = await res.text();
  let payload: any = null;
  if (text) {
    try { payload = JSON.parse(text); }
    catch {
      if (res.ok) throw new ApiError('The server returned an unreadable response. Refresh to check whether your change was applied before submitting it again.', 502, { code: 'invalid_response' });
    }
  }
  if (!res.ok) throw refusal(res.status, payload, `Request failed (${res.status}).`);
  if (!/^\/auth\/(setup|forgot|reset|invite|passkey)/.test(path) && path !== '/health') sessionState = 'active';
  return payload as T;
}

export const api = {
  get: <T = unknown>(p: string) => request<T>('GET', p),
  post: <T = unknown>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T = unknown>(p: string, b?: unknown) => request<T>('PUT', p, b ?? {}),
  patch: <T = unknown>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T = unknown>(p: string) => request<T>('DELETE', p),
};

export const qs = (params: Record<string, string | number | undefined | null>) => Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

export const enc = encodeURIComponent;
/** A console home's read (ADR-0052). A refresh is a background read: it never keeps an idle session alive. */
export const homeRead = <T>(path: string, background: boolean, signal?: AbortSignal) => request<T>('GET', path, undefined, { signal, ...(background ? { headers: { 'x-vantage-background': '1' } } : {}) });

export async function downloadFile(url: string, fallbackName: string) {
  const sentWith = signedInMarker();
  // A report drawn as a file counts its days where this page does, as the screen it was opened from.
  const res = await fetch(url, { credentials: 'same-origin', headers: { 'x-vantage-zone': DEVICE_ZONE } }).catch(() => { throw refusal(0); });
  if (res.status === 401) { sessionEnded(sentWith); throw new ApiError('Your session has expired.', 401); }
  if (!res.ok) throw refusal(res.status, await res.json().catch(() => null), `Download failed (${res.status}).`);
  // The connection can go while the file is on its way, and part of a file is not saved.
  const blob = await res.blob().catch(() => { throw refusal(0); });
  const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || fallbackName;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  return name;
}
