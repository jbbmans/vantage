import { clearDrafts } from '../drafts.ts';
import { newKey } from '../newKey.ts';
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

/** A field's name in plain words: "follow_up_date" is "Follow up date", "unit_id" is "Unit". A row's number is left out. */
function fieldName(key: string) {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s._]+/).filter((w) => w && !/^\d+$/.test(w));
  if (words.length > 1 && /^ids?$/.test(words[words.length - 1])) words.pop();
  const name = words.join(' ').replace(/\b(edipi|mos)\b/g, (w) => w.toUpperCase());
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Why something was refused, for a notice or a line of its own, where no field stands beside it to say what "Required."
 * is about. That is the server's sentence, or the field's words where they are that sentence and more. Where the server
 * only ran the fields together (inOneLine, server/lib/http.ts), each is named here unless its words name it already.
 */
export const errorText = (err: unknown): string => {
  if (!(err instanceof ApiError)) return err instanceof Error ? err.message : 'Request failed.';
  const fields = Object.entries(err.fieldErrors ?? {});
  if (fields.length && err.message === fields.map(([key, words]) => (key === '_' ? words : `${key}: ${words}`)).join(' ')) {
    return fields.map(([key, words]) => {
      const name = fieldName(key);
      return !name || words.toLowerCase().includes(name.toLowerCase()) ? words : `${name}: ${words}`;
    }).join(' ');
  }
  const said = fields.map(([, words]) => words).join(' ');
  return said.startsWith(err.message) ? said : err.message;
};

/** The same, beside a field: only what is wrong with it. With `field`, a refusal about another one is said in full. */
export const fieldText = (err: unknown, field?: string): string => {
  const fields = (err instanceof ApiError && err.fieldErrors) || {};
  return (field ? fields[field] : Object.values(fields).join(' ')) || errorText(err);
};

export const isOffline = (err: unknown) => err instanceof ApiError && err.status === 0;

/** Set when the person accepts the sign-in notice; sent with each sign-in, and forgotten at sign-out so it is shown again. */
let consentAccepted = false;
let sessionExpiry: number | null = null;
/** The latest server deadline by this device's clock, including a response received before IdleGuard mounted. */
export const sessionExpiresAt = () => sessionExpiry;

/** How far this device's clock is ahead of the server's. */
let clockAhead = 0;
/**
 * The server ends a session by its own clock, and a laptop's can be an hour out: read by that, the session would be
 * over as its person arrived, or its end would pass unasked. So the deadline is moved by the difference, read again
 * from the date on every answer, because a clock can be put right while the page is open. Half a minute is an answer's
 * journey and not a wrong clock: left alone, one deadline stays one moment here.
 */
function noteDeadline(headers: Headers) {
  const expires = Date.parse(headers.get('x-session-expires') || '');
  if (!Number.isFinite(expires)) return;
  const ahead = Date.now() - Date.parse(headers.get('date') || '');
  if (Math.abs(ahead - clockAhead) > 30_000) clockAhead = Math.abs(ahead) > 30_000 ? ahead : 0;
  sessionExpiry = expires + clockAhead;
  window.dispatchEvent(new CustomEvent('vantage:session-expires', { detail: sessionExpiry }));
}
export const acceptConsent = () => { consentAccepted = true; };
export const consentWasAccepted = () => consentAccepted;

/**
 * Whose screens this tab shows, by the last answer to /me, and the sign-in they were read under. A browser holds one
 * session for all its tabs, so on a shared computer another tab can end it and somebody else can sign in while this
 * one still shows the first person's work (lookAgain, below).
 */
let reader: string | null = null;
let readUnder: string | null | undefined = null;
/** The person this tab is signed in as, or null between a sign-out or a sign-in and the answer that says who it is. */
export const currentReader = () => reader;
/** This tab was signed out by what happened in another, so it follows the next sign-in made there too. */
let followsOtherTabs = false;
/** Somebody else is signed in now and this tab is on its way to the start page: nothing more is sent from it. */
let handedOver = false;
/** Where the application this page belongs to starts: a console has an address of its own. */
let startPage = '/';
export const startsAt = (path: string) => { startPage = path; };

export function markSignedOut() {
  // The marker is the next person's by then, and signing the last one out of this tab must not take it from them.
  if (handedOver) return;
  sessionExpiry = null;
  sessionState = 'none';
  reader = null;
  followsOtherTabs = false;
  consentAccepted = false;
  unheard.clear();
  clearDrafts();
  clearRecentVisits();
  try { document.cookie = 'vantage_signed_in=; Max-Age=0; path=/'; } catch {}
}

export const hasSession = () => sessionState !== 'none';
/** True when the signed-in marker is set: someone is signed in on this browser. */
export const hasSignedInMarker = () => Boolean(signedInMarker());
/** Somebody signed in from this tab. Whoever it is, /me says so before anything of theirs is on the page. */
export const markSignedIn = () => { reader = null; pickUpSession(); };
function pickUpSession() {
  sessionState = 'active';
  followsOtherTabs = false;
  // A sign-out that never reached the server is superseded: the session cookie is this sign-in's now.
  try { window.localStorage.removeItem('vantage.signOutPending'); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent('vantage:signed-in'));
}

/**
 * A request was answered 401. If someone signed in again after it left (in this tab or another: a role grant ends a
 * person's sessions, and they sign in anew), the 401 is about the session that sign-in replaced, and the browser is
 * signed in: the page picks up the new session rather than clear the marker that sign-in set, once the server says it
 * is the same person's (sameReader). Otherwise the session it was sent with has ended, and the page signs out. A
 * clearing can still land after a sign-in this page could not see yet; the next document served to the live session
 * puts the marker back (restoreSignedInMarker, server/routes/auth.ts).
 */
async function sessionEnded(sentWith: string | null | undefined) {
  if (sessionState === 'none') return;
  const current = signedInMarker();
  if (current && sentWith !== undefined && current !== sentWith) {
    // The question itself can be the request refused; it does not wait for its own answer.
    if (reader && !asking) await sameReader();
    pickUpSession();
    return;
  }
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

const signedInAnew = () => { const now = signedInMarker(); return Boolean(reader && now && now !== readUnder); };

let asking: Promise<unknown> | null = null;
/**
 * Asks who is signed in now, without counting as activity. The same person (a role change ends their sessions, and they
 * sign in anew) keeps their page and what they typed. For anybody else, or when the server cannot say, it rejects.
 */
function sameReader(): Promise<unknown> {
  asking ??= send('GET', '/me', undefined, { headers: { 'x-vantage-background': '1' } }).finally(() => { asking = null; });
  return asking;
}

const sessionOver = (payload: Record<string, unknown> = {}) => new ApiError((payload.error as string) || 'Your session has expired. Sign in again.', 401, payload);

/** Takes this tab from the person it was showing: their unsaved text goes, and the page starts again from nothing. */
function handOver() {
  handedOver = true;
  unheard.clear();
  // This tab's own store and no more: the marker and what the browser keeps for every tab are the new person's.
  try { window.sessionStorage.clear(); } catch { /* private mode: nothing was kept */ }
  // Nothing of the last person's stays in view while the page loads.
  document.body.hidden = true;
  window.location.replace(startPage);
}

/**
 * Checks this tab against the browser's sign-in: when the person comes back to it, and when another tab signs out. The
 * session gone, it signs out as that tab did. A sign-in it has not seen, it asks whose.
 */
function lookAgain() {
  const current = signedInMarker();
  if (handedOver || current === undefined) return;
  if (sessionState === 'none') { if (current && followsOtherTabs) pickUpSession(); return; }
  // Nobody's screens are up yet, as between a password and the second step: there is nothing to take down.
  if (!reader) return;
  if (current === null) { markSignedOut(); followsOtherTabs = true; announceSignedOut('ended'); return; }
  if (signedInAnew()) sameReader().catch(() => undefined);
}

const SIGNED_OUT_KEY = 'vantage.signedOut';
/** Has the browser's other tabs look again: one in view in a second window is never come back to. */
export function tellOtherTabs() {
  try { window.localStorage.setItem(SIGNED_OUT_KEY, '1'); window.localStorage.removeItem(SIGNED_OUT_KEY); } catch { /* private mode: each looks when it is next used */ }
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('focus', lookAgain);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lookAgain(); });
  window.addEventListener('storage', (event) => { if (event.key === SIGNED_OUT_KEY && event.newValue === null) lookAgain(); });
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

/**
 * The names of requests that ended with no answer, by where each went and what it said. The server may have done what
 * one asked, so the same request sent again goes under the same name, and what it made the first time is answered with
 * rather than made twice (ADR-0026). An answer, a refusal too, ends it: said once more, it is a new request.
 */
const unheard = new Map<string, string>();
const UNHEARD_KEPT = 20;
/** What signs a person in, or changes how they do: a password or a code is in these, and is not kept here. Nor are the page's own counts, which would take the place of what somebody typed. */
const NOT_NAMED = /^\/(auth\/|events$|me\/(password|mfa|passkeys|email)\b)/;

async function named<T>(path: string, body: unknown, init: RequestInit): Promise<T> {
  const what = `${path}\n${JSON.stringify(body)}`;
  const name = unheard.get(what) ?? newKey();
  const asker = reader;
  try {
    const answer = await send<T>('POST', path, body, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), 'idempotency-key': name } });
    unheard.delete(what);
    return answer;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    unheard.delete(what);
    // What the last person was sending is not kept for the next one.
    if ((error.status === 0 || (error.status >= 502 && error.status <= 504)) && reader === asker && !handedOver) unheard.set(what, name);
    if (unheard.size > UNHEARD_KEPT) unheard.delete(unheard.keys().next().value!);
    throw error;
  }
}

/** A tab left in view is told nothing, so a sign-in it has not seen is asked about before anything is sent under it. */
export async function request<T = unknown>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  if (handedOver) throw sessionOver();
  if (signedInAnew()) await sameReader();
  const own = (init.headers as Record<string, string> | undefined)?.['idempotency-key'];
  // A caller that names its own request keeps its name.
  const names = method === 'POST' && body !== undefined && !(body instanceof Blob || body instanceof ArrayBuffer) && !own && !NOT_NAMED.test(path);
  return names ? named<T>(path, body, init) : send<T>(method, path, body, init);
}

async function send<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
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
    await sessionEnded(sentWith);
    const text = await res.text().catch(() => '');
    let payload: any = null; try { payload = JSON.parse(text); } catch {}
    throw sessionOver(payload || {});
  }
  noteDeadline(res.headers);
  // The connection can go while the answer is on its way: what was asked may be done, and nothing says so.
  const text = await res.text().catch((error: unknown) => { throw init.signal?.aborted ? error : refusal(0); });
  let payload: any = null;
  if (text) {
    try { payload = JSON.parse(text); }
    catch {
      if (res.ok) throw new ApiError('The server returned an unreadable response. Refresh to check whether your change was applied before submitting it again.', 502, { code: 'invalid_response' });
    }
  }
  if (!res.ok) throw refusal(res.status, payload, `Request failed (${res.status}).`);
  if (!/^\/auth\/(setup|forgot|reset|invite|passkey)/.test(path) && path !== '/health') sessionState = 'active';
  // An answer that a newer sign-in overtook says nothing of who is signed in now.
  if (method === 'GET' && path === '/me' && payload?.user && signedInMarker() === sentWith) {
    if (reader && reader !== payload.user.id) { handOver(); throw sessionOver(); }
    reader = payload.user.id; readUnder = sentWith;
  }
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
  if (handedOver) throw sessionOver();
  if (signedInAnew()) await sameReader();
  const sentWith = signedInMarker();
  // A report drawn as a file counts its days where this page does, as the screen it was opened from.
  const res = await fetch(url, { credentials: 'same-origin', headers: { 'x-vantage-zone': DEVICE_ZONE } }).catch(() => { throw refusal(0); });
  if (res.status === 401) { await sessionEnded(sentWith); throw new ApiError('Your session has expired.', 401); }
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
