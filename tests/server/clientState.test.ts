import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { parse } from '../../server/lib/http.ts';
import { badRequest, type HttpError } from '../../server/lib/errors.ts';
// Load the browser's plain transport module without pulling its DOM-only types into the server tsconfig.
interface ClientModule {
  api: { post: (path: string, body: unknown) => Promise<unknown>; get: (path: string) => Promise<unknown> };
  listWorkItems: (params: Record<string, string>, options: { signal: AbortSignal }) => Promise<unknown>;
  ApiError: new (message: string, status: number, extra?: Record<string, unknown>) => Error & { status: number; code: string | null };
  errorText: (error: unknown) => string;
  fieldText: (error: unknown, field?: string) => string;
  sessionExpiresAt: () => number | null;
  downloadFile: (url: string, fallbackName: string) => Promise<string>;
}
const { api, ApiError, downloadFile, errorText, fieldText, listWorkItems, sessionExpiresAt } = await import(new URL('../../src/lib/api.ts', import.meta.url).href) as ClientModule;
const { markSignedOut } = await import(new URL('../../src/lib/api/client.ts', import.meta.url).href) as { markSignedOut: () => void };
const { storedTheme } = await import(new URL('../../src/lib/theme.ts', import.meta.url).href) as { storedTheme: () => string };

test('an unreadable successful response is refused instead of masquerading as a saved null result', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => new Response('<html>proxy page</html>', { status: 200 }));
  try {
    await assert.rejects(api.post('/synthetic', {}), (error) => error instanceof ApiError && error.status === 502 && error.code === 'invalid_response');
  } finally { fetch.mock.restore(); }
});

test('what is sent again after no answer goes under the same name, and after an answer or a sign-out under a new one', async () => {
  const names: Array<string | null> = [];
  const answers: Array<() => Response | Promise<Response>> = [];
  const gone = () => { throw new TypeError('Failed to fetch'); };
  const cut = () => new Response(new ReadableStream({ start(stream) { stream.error(new TypeError('network error')); } }), { status: 201 });
  const fetch = mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => { names.push(new Headers(init.headers).get('idempotency-key')); return answers.shift()!(); });
  const send = async (answer: () => Response | Promise<Response>, body: unknown = { title: 'A' }, path = '/records/tasks') => {
    answers.push(answer);
    const error = await api.post(path, body).then(() => null, (e: unknown) => e as InstanceType<typeof ApiError>);
    return { name: names.at(-1), status: error?.status ?? 'answered' };
  };
  try {
    const first = await send(gone);
    assert.ok(first.name);
    assert.equal(first.status, 0);
    assert.notEqual((await send(gone, { title: 'B' })).name, first.name, 'another request has a name of its own');
    // Each is an end with no answer, so the name stands: the host's page, an answer nobody can read, one cut off half way.
    for (const [answer, status] of [[() => new Response('<html>', { status: 503 }), 503], [() => new Response('<html>', { status: 200 }), 502], [cut, 0], [() => Response.json({}), 'answered']] as const) {
      assert.deepEqual(await send(answer), { name: first.name, status });
    }
    const later = await send(gone);
    assert.notEqual(later.name, first.name, 'answered once, the same words are a new request');
    assert.equal((await send(() => Response.json({ error: 'No.' }, { status: 400 }))).name, later.name);
    const refused = await send(gone);
    assert.notEqual(refused.name, later.name, 'a refusal is an answer');
    markSignedOut();
    assert.notEqual((await send(gone)).name, refused.name, 'the next person has none of the last one’s');
    // The oldest are let go of.
    const oldest = await send(gone, { n: 0 });
    for (let n = 1; n <= 20; n += 1) await send(gone, { n });
    assert.notEqual((await send(gone, { n: 0 })).name, oldest.name);
    // A password or a link's code is never kept, and the page's own counts take nobody's place.
    for (const path of ['/auth/login', '/me/password', '/me/email/confirm', '/events']) assert.equal((await send(gone, { password: 'x' }, path)).name, null);
    answers.push(() => Response.json({}));
    await api.get('/records/tasks');
    assert.equal(names.at(-1), null);
  } finally { fetch.mock.restore(); }
});

test('a refusal said away from its field says what it is about, and beside it only what is wrong', () => {
  const sent = (refuse: () => unknown) => {
    try { refuse(); } catch (e) { const r = e as HttpError; return new ApiError(r.message, r.status, { code: r.code, ...r.extra }); }
    throw new Error('nothing was refused');
  };
  // Worded by the server: its own sentence, unless the field's words say it and more.
  const worded = sent(() => { throw badRequest('Say what the problem is.', { fieldErrors: { subject: 'Required.' } }); });
  assert.deepEqual([errorText(worded), fieldText(worded, 'subject'), fieldText(worded), fieldText(worded, 'body')], ['Say what the problem is.', 'Required.', 'Required.', 'Say what the problem is.']);
  assert.equal(errorText(sent(() => { throw badRequest('It could not be read.', { fieldErrors: { description: 'It could not be read. Type it as plain text.' } }); })), 'It could not be read. Type it as plain text.');
  // Read from the form's own rules: each field by name, once, with no number and no code for it.
  const rules = z.object({ follow_up_date: z.string(), unit_id: z.string(), homeUnit: z.string(), edipi: z.string(), rows: z.array(z.object({ due_date: z.string() })), duty_type_id: z.string().min(1, 'Choose the duty type.') });
  const read = sent(() => parse(rules, { rows: [{}], duty_type_id: '' }));
  assert.equal(errorText(read), 'Follow up date: Required. Unit: Required. Home unit: Required. EDIPI: Required. Rows due date: Required. Choose the duty type.');
  assert.equal(errorText(sent(() => parse(z.object({}).refine(() => false, 'Say who or what the hold covers.'), {}))), 'Say who or what the hold covers.');
  assert.equal(errorText(new ApiError('Not signed in.', 401)), 'Not signed in.');
});

test('a cancelled read is not reported as an offline failure eligible for retry or queuing', async () => {
  const controller = new AbortController(); controller.abort();
  const reason = new DOMException('Synthetic cancellation', 'AbortError');
  const fetch = mock.method(globalThis, 'fetch', async () => { throw reason; });
  try { await assert.rejects(listWorkItems({}, { signal: controller.signal }), (error) => error === reason); }
  finally { fetch.mock.restore(); }
});

test('the server deadline is retained even before an idle-warning listener exists', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  const deadline = new Date(Date.now() + 600000).toISOString();
  const fetch = mock.method(globalThis, 'fetch', async () => new Response('{}', { headers: { 'x-session-expires': deadline } }));
  try { await api.get('/synthetic'); assert.equal(sessionExpiresAt(), Date.parse(deadline)); }
  finally { fetch.mock.restore(); if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); }
});

test('a 401 for a session a newer sign-in replaced keeps that sign-in; a 401 for the current one signs out', async () => {
  // The page's view of its cookies: only the readable signed-in marker, which each sign-in sets anew.
  let marker: string | null = 'first-sign-in';
  const jar = {
    get cookie() { return marker === null ? '' : `vantage_signed_in=${marker}`; },
    set cookie(v: string) { if (/^vantage_signed_in=/.test(v)) marker = /max-age=0/i.test(v) ? null : v.split(';')[0].slice('vantage_signed_in='.length); },
  };
  const events: string[] = [];
  const win = new EventTarget();
  for (const name of ['vantage:signed-in', 'vantage:signed-out']) win.addEventListener(name, () => events.push(name));
  const previous = { document: Object.getOwnPropertyDescriptor(globalThis, 'document'), window: Object.getOwnPropertyDescriptor(globalThis, 'window') };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: jar });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  // Sent under the first sign-in; the person signs in again (a role grant ended their sessions) before its 401 is back.
  let fetch = mock.method(globalThis, 'fetch', async () => { marker = 'second-sign-in'; return new Response('{"error":"Sign in."}', { status: 401 }); });
  try {
    await assert.rejects(api.get('/synthetic'), (error) => error instanceof ApiError && error.status === 401);
    assert.equal(marker, 'second-sign-in', 'the newer sign-in keeps its marker, so its next page load is signed in');
    assert.deepEqual(events, ['vantage:signed-in']);
    fetch.mock.restore();
    // Sent under the sign-in that is still current: that session has ended, and the page signs out.
    fetch = mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 401 }));
    await assert.rejects(api.get('/synthetic'), (error) => error instanceof ApiError && error.status === 401);
    assert.equal(marker, null);
    assert.deepEqual(events, ['vantage:signed-in', 'vantage:signed-out']);
  } finally {
    fetch.mock.restore();
    for (const [key, d] of Object.entries(previous)) { if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); }
  }
});

test('a tab that finds a newer sign-in asks whose it is: the same person keeps the page, anybody else gets the start page and nothing they did not send', async () => {
  const map = new Map<string, string>();
  const session = { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); }, clear: () => map.clear() };
  let marker = 'first-sign-in';
  let signedInAs = 'u1';
  const wentTo: string[] = [];
  const events: string[] = [];
  const sent: Array<[string, string, string | null]> = [];
  const body = { hidden: false };
  const win = Object.assign(new EventTarget(), { sessionStorage: session, location: { replace: (to: string) => wentTo.push(to) } });
  for (const name of ['vantage:signed-in', 'vantage:signed-out']) win.addEventListener(name, () => events.push(name));
  const saved = ['document', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  const doc = Object.defineProperty(Object.assign(new EventTarget(), { body, hidden: false }), 'cookie', { get: () => `vantage_signed_in=${marker}` });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  let refuseOnce = false;
  const fetch = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push([init.method ?? '', url, new Headers(init.headers).get('x-vantage-background')]);
    if (refuseOnce) { refuseOnce = false; marker = 'overtaken'; signedInAs = 'u2'; return Response.json({ error: 'Sign in.' }, { status: 401 }); }
    return Response.json(url === '/api/me' ? { user: { id: signedInAs } } : {});
  });
  const refused = (error: unknown) => error instanceof Error && (error as { status?: number }).status === 401;
  /** A copy of its own: this is one tab, from its start. */
  const tab = async (name: string) => (await import(new URL(`../../src/lib/api/client.ts?tab=${name}`, import.meta.url).href) as ClientModule).api;
  try {
    const first = await tab('one');
    await first.get('/me');
    map.set('vantage.draft.u1.quicklog', '"half a sentence"');

    // A role change ended their sessions and they signed in again in another tab: it is asked once, and they keep the page.
    marker = 'second-sign-in';
    sent.length = 0;
    await Promise.all([first.post('/records/activities', {}), first.get('/me/org')]);
    assert.deepEqual(sent, [['GET', '/api/me', '1'], ['POST', '/api/records/activities', null], ['GET', '/api/me/org', null]]);
    assert.deepEqual([wentTo, map.size, body.hidden], [[], 1, false]);

    // Somebody else has signed in: what this tab was about to save is not sent, then or later, and their marker stays.
    marker = 'third-sign-in'; signedInAs = 'u2';
    sent.length = 0;
    await assert.rejects(first.post('/records/activities', {}), refused);
    await assert.rejects(first.post('/events', {}), refused);
    assert.deepEqual(sent, [['GET', '/api/me', '1']]);
    assert.deepEqual([wentTo, map.size, body.hidden, marker], [['/'], 0, true, 'third-sign-in']);

    // The same when the sign-in overtakes a request already on its way, which is then refused.
    signedInAs = 'u1'; wentTo.length = 0;
    const second = await tab('two');
    await second.get('/me');
    refuseOnce = true;
    await assert.rejects(second.get('/me/org'), refused);
    assert.deepEqual([wentTo, marker], [['/'], 'overtaken']);
    assert.deepEqual(events, [], 'neither tab was told it had signed in or out');
  } finally {
    fetch.mock.restore();
    for (const [key, d] of saved) { if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); }
  }
});

test('an unknown saved theme falls back to the system instead of becoming an invalid theme attribute', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let value = 'invalid-theme';
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => value } });
  try {
    assert.equal(storedTheme(), 'system');
    for (const valid of ['light', 'dark', 'system'] as const) { value = valid; assert.equal(storedTheme(), valid); }
  } finally { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage'); }
});

test('signing out forgets what was opened on this device, in both storages, and keeps everything else', async () => {
  // A shared workstation (security review C14): titles, case references and Marines' names are not left for the next person.
  const storage = (entries: Record<string, string>) => {
    const map = new Map(Object.entries(entries));
    return { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); }, keys: () => [...map.keys()].sort() };
  };
  const local = storage({ 'vantage.recent.u1': '[{"to":"/entries/1","title":"Obligation N00123","kind":"entry"}]', 'vantage.recent.u2': '[]', 'vantage.theme': 'dark' });
  const session = storage({ 'vantage.recent.u1': '[]', 'vantage.draft.x': '{}' });
  const saved = ['localStorage', 'sessionStorage', 'document', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { cookie: '' } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  const fetch = mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}'));
  try {
    const { logout } = await import(new URL('../../src/lib/api.ts', import.meta.url).href) as { logout: () => Promise<void> };
    await logout();
    assert.deepEqual(local.keys(), ['vantage.theme'], 'the recent lists go; the theme stays');
    assert.deepEqual(session.keys(), [], 'and from the session too, with the drafts');
  } finally {
    fetch.mock.restore();
    for (const [key, d] of saved) { if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); }
  }
});

test('a browser closed without signing out forgets what was opened there at its next start, and one still signed in does not', async () => {
  // The sign-in cookies end with the browser and local storage does not, so the next start is signed out with the last
  // person's list still on the device: no request is sent, so none is answered 401, and nothing else would clear it.
  const recent = '[{"to":"/team/members/1","title":"Cpl Alvarez","kind":"marine"}]';
  const start = async (name: string, page: { cookie: string } | object) => {
    const map = new Map(Object.entries({ 'vantage.recent.u1': recent, 'vantage.theme': 'dark', 'vantage.narrative.u1': 'text in progress', 'vantage.returnTo': '/work' }));
    const local = { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
    const saved = ['localStorage', 'document'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
    try {
      // A copy of its own, so this is the page starting and not the module the other tests share.
      await import(new URL(`../../src/lib/api/client.ts?start=${name}`, import.meta.url).href);
      return [...map.keys()].sort();
    } finally {
      for (const [key, d] of saved) { if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); }
    }
  };
  const kept = ['vantage.narrative.u1', 'vantage.returnTo', 'vantage.theme'];
  assert.deepEqual(await start('signed-out', { cookie: 'other=1' }), kept, 'signed out: the list goes, and the Marine’s own unsaved text and choices stay');
  assert.deepEqual(await start('signed-in', { cookie: 'other=1; vantage_signed_in=abc' }), [...kept, 'vantage.recent.u1'].sort(), 'still signed in: the list is offered back');
  assert.deepEqual(await start('unreadable', { get cookie(): string { throw new Error('SecurityError'); } }), [...kept, 'vantage.recent.u1'].sort(), 'cookies that cannot be read say nothing about who is signed in');
});

test('a download that gets no answer from Vantage says so in the words every other action uses', async () => {
  const failure = async (answer: () => Response, action: () => Promise<unknown>) => {
    const fetch = mock.method(globalThis, 'fetch', async () => answer());
    try { await action(); } catch (error) { return error; } finally { fetch.mock.restore(); }
    return assert.fail('it was refused');
  };
  const lost = () => { throw new TypeError('Failed to fetch'); };
  const restarting = () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
  for (const [answer, status, code] of [[lost, 0, 'offline'], [restarting, 502, 'updating']] as const) {
    const saved = await failure(answer, () => api.get('/synthetic'));
    const downloaded = await failure(answer, () => downloadFile('/api/synthetic', 'synthetic.csv'));
    assert.ok(saved instanceof ApiError && downloaded instanceof ApiError, `an ApiError, not the browser's own: ${String(downloaded)}`);
    assert.deepEqual([downloaded.status, downloaded.code, downloaded.message], [status, code, saved.message]);
  }
  // The connection goes while the file is on its way: the answer began, and there is no whole file to save.
  const cut = () => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }));
  const halfway = await failure(cut, () => downloadFile('/api/synthetic', 'synthetic.csv'));
  assert.ok(halfway instanceof ApiError && halfway.code === 'offline', String(halfway));
});

test('a download Vantage itself refuses keeps the reason it gave, and one refused for want of a session signs out', async () => {
  const saved = ['document', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  const events: string[] = [];
  const win = new EventTarget();
  win.addEventListener('vantage:signed-out', () => events.push('signed-out'));
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { cookie: '' } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  let answer = new Response('{}');
  const fetch = mock.method(globalThis, 'fetch', async () => answer);
  try {
    await api.get('/synthetic');
    for (const [status, body] of [[503, { error: 'Exports are paused while the backup runs.' }], [403, { error: 'Confirm your password.', code: 'sudo_required' }]] as const) {
      answer = Response.json(body, { status });
      await assert.rejects(downloadFile('/api/synthetic', 'synthetic.csv'), (error) => error instanceof ApiError && error.status === status && error.message === body.error && error.code === ('code' in body ? body.code : null));
    }
    assert.deepEqual(events, []);
    answer = Response.json({ error: 'Sign in.' }, { status: 401 });
    await assert.rejects(downloadFile('/api/synthetic', 'synthetic.csv'), (error) => error instanceof ApiError && error.status === 401);
    assert.deepEqual(events, ['signed-out']);
  } finally {
    fetch.mock.restore();
    for (const [key, d] of saved) { if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); }
  }
});

test('the page keeps the words of fifty forms: past that the one typed in longest ago goes, never one on screen, and signing out empties them all', async () => {
  type Form = { words: string };
  const { formHeld, holdForm, showForm, clearDrafts } = await import(new URL('../../src/lib/drafts.ts', import.meta.url).href) as {
    formHeld: (key: string) => object | undefined; clearDrafts: () => void;
    holdForm: (key: string, change: (held: Form | undefined) => Form, worded: (form: Form) => boolean) => void;
    showForm: (key: string, draw: () => void, worded: (form: Form) => boolean) => () => void;
  };
  const worded = (form: Form) => Boolean(form.words);
  let drawn = 0;
  /** A form comes on screen and is typed in. What it gives back takes it off the screen again. */
  const typed = (key: string, words: string) => { const leave = showForm(key, () => { drawn += 1; }, worded); holdForm(key, () => ({ words }), worded); return leave; };
  const leaveFirst = typed('first', 'still being written');
  typed('empty', '')();
  assert.equal(formHeld('empty'), undefined, 'left with nothing in it, a form is not kept');
  for (let n = 0; n < 50; n += 1) typed(`form-${n}`, `words ${n}`)();
  assert.deepEqual(formHeld('first'), { words: 'still being written' }, 'the oldest is on screen, so it stays');
  assert.equal(formHeld('form-0'), undefined, 'and the oldest that is not goes');
  assert.deepEqual(formHeld('form-1'), { words: 'words 1' });
  // An answer that changes a form off the screen makes it the newest, and one for a form no longer kept changes nothing.
  holdForm('form-1', () => ({ words: 'more' }), worded);
  holdForm('form-0', () => ({ words: 'too late' }), worded);
  assert.equal(formHeld('form-0'), undefined);
  typed('form-50', 'words 50')();
  assert.equal(formHeld('form-2'), undefined);
  assert.deepEqual(formHeld('form-1'), { words: 'more' });
  // Emptied by an answer while off the screen, it is let go.
  holdForm('form-3', () => ({ words: '' }), worded);
  assert.equal(formHeld('form-3'), undefined);
  const before = drawn;
  clearDrafts();
  assert.equal(formHeld('first'), undefined);
  assert.equal(formHeld('form-50'), undefined);
  assert.equal(drawn, before + 1, 'the form on screen is drawn again, empty');
  leaveFirst();
});
