import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, PASSWORD, type TestApp } from './helpers.ts';
import { PROJECT_ROOT } from '../../server/config.ts';
import { invalidateUserSessions } from '../../server/auth/sessions.ts';

const built = existsSync(join(PROJECT_ROOT, 'dist/index.html')) && existsSync(join(PROJECT_ROOT, 'dist/public.html'));
let app: TestApp;
before(async () => { app = await startApp(); await app.setupOperator(); });
after(() => app.close());

type Answer = (path: string) => Response | Promise<Response> | undefined;

/**
 * Runs public/sw.js's install step against the test server, sending the cookies a browser would attach, and returns
 * what it kept as '/', the copy the app opens from when it is offline, and the paths of the built files beside it.
 * `answer` stands in for the server where a test needs a request to go another way.
 */
async function install(cookie: string, answer: Answer = () => undefined): Promise<{ document: Response | undefined; assets: string[] }> {
  const listeners = new Map<string, (event: { waitUntil: (p: Promise<unknown>) => void }) => void>();
  const stores = new Map<string, Map<string, Response>>();
  const browserFetch = async (url: string, init: RequestInit = {}) => (await answer(url)) ?? fetch(new URL(url, app.base), { ...init, headers: cookie ? { cookie } : {} });
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      // Cache.add stores whatever an ok answer is, as a browser's does; addAll stores all of them or none.
      const fetched = async (url: string) => { const res = await browserFetch(url); if (!res.ok) throw new TypeError(`${url}: ${res.status}`); return res; };
      return {
        put: async (url: string, res: Response) => { store.set(url, res); },
        add: async (url: string) => { store.set(url, await fetched(url)); },
        addAll: async (urls: string[]) => { (await Promise.all(urls.map(fetched))).forEach((res, i) => store.set(urls[i], res)); },
      };
    },
  };
  const worker = {
    addEventListener: (type: string, fn: (event: { waitUntil: (p: Promise<unknown>) => void }) => void) => listeners.set(type, fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    location: { origin: new URL(app.base).origin },
  };
  new Function('self', 'caches', 'fetch', readFileSync(join(PROJECT_ROOT, 'public/sw.js'), 'utf8'))(worker, caches, browserFetch);
  let installed: Promise<unknown> = Promise.resolve();
  listeners.get('install')!({ waitUntil: (p) => { installed = p; } });
  await installed;
  const kept = (prefix: string) => [...stores].find(([name]) => name.startsWith(prefix))?.[1];
  return { document: kept('vantage-shell-')?.get('/'), assets: [...(kept('vantage-assets-')?.keys() ?? [])] };
}
const installKeeps = async (cookie: string) => (await install(cookie)).document;

const cookiesOf = (res: Response) => Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(';')[0].split('=') as [string, string]));

test('the service worker keeps only the application as its offline copy, whoever installs it', { skip: !built && 'needs npm run build' }, async () => {
  // A signed-out browser on a host shared with the public site is answered at '/' with the public page.
  const page = await fetch(`${app.base}/`);
  assert.match(await page.text(), /"@type":\s*"WebSite"/, 'the setting this test is about: / is the public page here');

  const isApp = async (kept: Response | undefined, who: string) => {
    assert.ok(kept, `${who}: something is kept as /`);
    assert.equal(kept.headers.get('x-vantage-document'), 'app', `${who}: the offline copy is the application`);
    assert.doesNotMatch(await kept.text(), /"@type":\s*"WebSite"/, `${who}: never the public page`);
  };

  await isApp(await installKeeps(''), 'a browser with no session');

  const reg = await fetch(`${app.base}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vantage-client': '1' }, body: JSON.stringify({ username: 'offline', password: PASSWORD, first_name: 'Off', last_name: 'Line' }) });
  assert.equal(reg.status, 200, await reg.clone().text());
  const { vantage_session: session, vantage_signed_in: marker } = cookiesOf(reg);
  await isApp(await installKeeps(`vantage_session=${session}; vantage_signed_in=${marker}`), 'a signed-in browser');

  // A role grant ends the person's sessions (ADR-0035) and the open page clears the marker it can reach; the session
  // cookie is httpOnly and stays until the next sign-in. An install then (a new build, say) still keeps the app.
  const me = (await (await fetch(`${app.base}/api/me`, { headers: { cookie: `vantage_session=${session}` } })).json()) as { user: { id: string } };
  invalidateUserSessions(app.ctx, me.user.id);
  await isApp(await installKeeps(`vantage_session=${session}`), 'a browser holding an ended session');
});

test('the service worker keeps the application with every script and stylesheet it names, or leaves the worker before it in place', { skip: !built && 'needs npm run build' }, async () => {
  const { document, assets } = await install('');
  const named = [...(await document!.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(named.some((path) => path.endsWith('.js')) && named.some((path) => path.endsWith('.css')), 'the built page names its scripts and its stylesheet');
  assert.deepEqual(assets.toSorted(), named.toSorted(), 'every file the kept page names is kept beside it');

  // Kept without one of its files the page would open empty, so the install fails and the last build's copy stays.
  await assert.rejects(install('', (path) => (path === named[0] ? new Response('', { status: 404 }) : undefined)), 'one of its scripts is missing');
  await assert.rejects(install('', (path) => (path === '/' ? new Response('', { status: 502 }) : undefined)), 'the service is restarting');
  await assert.rejects(install('', (path) => (path === '/login' ? Promise.reject(new TypeError('Failed to fetch')) : undefined)), 'the connection dropped');

  // An icon or a font is not worth the page.
  assert.ok((await install('', (path) => (/^\/(?:fonts|favicon)/.test(path) ? new Response('', { status: 404 }) : undefined))).document, 'the page is kept without its fonts and icons');
  // The public site on a host of its own serves no application: its worker installs with no offline copy.
  const site = await install('', (path) => (path === '/login' ? new Response(null, { status: 301, headers: { location: 'https://app.vantage.example/login' } }) : undefined));
  assert.equal(site.document, undefined, 'there is no application here to keep');
  assert.deepEqual(site.assets, [], 'and none of its files');
});

test('the service worker takes over early only when a page of this site asks', () => {
  const listeners = new Map<string, (event: { origin: string; data: unknown }) => void>();
  let takeovers = 0;
  const worker = {
    addEventListener: (type: string, fn: (event: { origin: string; data: unknown }) => void) => listeners.set(type, fn),
    skipWaiting: async () => { takeovers += 1; },
    clients: { claim: async () => undefined },
    location: { origin: 'https://vantage.example' },
  };
  new Function('self', 'caches', 'fetch', readFileSync(join(PROJECT_ROOT, 'public/sw.js'), 'utf8'))(worker, {}, fetch);
  const message = listeners.get('message')!;
  message({ origin: 'https://elsewhere.example', data: 'skip-waiting' });
  assert.equal(takeovers, 0, 'another site is ignored');
  message({ origin: 'https://vantage.example', data: 'something else' });
  assert.equal(takeovers, 0, 'only the one request is understood');
  message({ origin: 'https://vantage.example', data: 'skip-waiting' });
  assert.equal(takeovers, 1, 'a page of this site is heard');
});
