import { expect, type APIRequestContext, type Locator, type Page, type Request, type Route } from '@playwright/test';

export const PASSWORD = 'cobalt-orbit-velvet-anchor-927';
export const OPERATOR = { username: 'bolger', first_name: 'Evan', last_name: 'Bolger', unit_name: 'G-8 Comptroller', unit_short_name: 'G8' };
const H = { 'x-vantage-client': '1' };

export async function ensureSetup(request: APIRequestContext) {
  const status = await (await request.get('/api/auth/setup')).json();
  if (!status.needsSetup) return;
  const res = await request.post('/api/auth/setup', { headers: H, data: { ...OPERATOR, password: PASSWORD, rank_id: 'Cpl', mos: '3451', email: 'bolger@example.mil' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await request.post('/api/auth/logout', { headers: H });
}

/**
 * The case page is short by default; these tests read the whole case, as "Extended view" shows it. A test of the short
 * view itself removes the choice again (tests/browser/84-case-page.spec.ts).
 */
export async function wholeCaseView(page: Page) {
  await page.addInitScript(() => { try { localStorage.setItem('vantage.caseView', 'extended'); } catch { /* no storage */ } });
}

/**
 * Leaves the page before somebody else signs in on it. A page the last person left open starts again by itself once it
 * sees who is signed in now (src/lib/api/client.ts), and that would cut off the load the test asks for next.
 */
export const leavePage = (page: Page) => page.goto('about:blank');

export async function loginAs(page: Page, username: string, password = PASSWORD) {
  await leavePage(page);
  const res = await page.request.post('/api/auth/login', { headers: H, data: { username, password } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const body = await res.json();
  expect(body.ok, 'login needed MFA').toBeTruthy();
  await wholeCaseView(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}

export async function registerAs(page: Page, username: string, extra: Record<string, unknown> = {}) {
  await leavePage(page);
  const res = await page.request.post('/api/auth/register', { headers: H, data: { username, password: PASSWORD, first_name: username.charAt(0).toUpperCase() + username.slice(1), last_name: 'Marine', rank_id: 'LCpl', ...extra } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await wholeCaseView(page);
  await page.goto('/');
}

export async function logout(page: Page) {
  await page.request.post('/api/auth/logout', { headers: H }).catch(() => undefined);
  await page.context().clearCookies();
}

export async function confirmSudoIfAsked(page: Page) {
  const sudo = page.getByRole('dialog', { name: 'Confirm it is you' });
  try { await sudo.waitFor({ state: 'visible', timeout: 1500 }); } catch { return; }
  await sudo.getByLabel('Current password').fill(PASSWORD);
  await sudo.getByRole('button', { name: 'Confirm' }).click();
}

export const unique = (prefix: string) => `${prefix}${Date.now().toString(36).slice(-5)}`;

/** The test server's timezone (tests/browser/server.ts pins it): the calendar its "today" is reckoned in. */
export const INSTANCE_TIMEZONE = 'America/New_York';
/**
 * The day `offset` days before today as the server reckons it, YYYY-MM-DD. Not the UTC date: from 7pm Eastern (8pm in
 * summer) the UTC date is already tomorrow, a day the server refuses as one that has not come.
 */
export function instanceDay(offset = 0) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: INSTANCE_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return new Date(Date.parse(`${get('year')}-${get('month')}-${get('day')}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A press as a person makes it: aimed, and held for a moment. A page that moves or covers itself as a field loses the
 * focus does so while the button is down, and Playwright's own click is over before that.
 */
export async function pressAndHold(page: Page, target: Locator) {
  const at = (await target.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
}

export async function quickLog(page: Page, text: string) {
  await page.keyboard.press('n');
  const dialog = page.getByRole('dialog', { name: 'Log activity' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('What did you do?').fill(text);
  return dialog;
}

const longAgo: string[] = [];
/**
 * A document nobody holds, due so long ago that it is among the five Today lists. The suite shares one database, and five
 * of these left behind would keep every later test's own document off that list: a spec that makes them clears them away
 * after each test, with `test.afterEach(clearLongAgo)`.
 */
export async function dueLongAgo(page: Page, data: { reference: string; title: string; due_date: string; unit_id?: string; visibility?: string }) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', ...data } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const item = (await made.json()) as { id: string };
  longAgo.push(item.id);
  return item;
}

export async function clearLongAgo({ page }: { page: Page }) {
  const ids = longAgo.splice(0);
  if (!ids.length) return;
  const gone = await page.request.post('/api/work/items/delete', { headers: H, data: { ids } });
  expect(gone.ok(), await gone.text()).toBeTruthy();
  expect((await gone.json() as { refused: unknown[] }).refused, 'none is left behind').toEqual([]);
}

/**
 * Seat an account in a unit the way the product does: a leader (signed in on `leader`) makes a join code and the Marine
 * (signed in on `member`) joins with it. Nobody is pulled into a unit without their own step.
 */
export async function joinUnit(leader: APIRequestContext, member: APIRequestContext, unitId = 'G8') {
  const made = await leader.post(`/api/org/units/${unitId}/join-codes`, { headers: H, data: { max_uses: 1 } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { code } = await made.json();
  const joined = await member.post(`/api/org/join-codes/${encodeURIComponent(code)}/join`, { headers: H });
  expect(joined.ok(), await joined.text()).toBeTruthy();
}

/**
 * Tells when a page has gone quiet: nothing on its way, and nothing sent or answered for `ms`, counted from no earlier
 * than the asking. Start it before what is under test, and wait for what it gives back afterwards.
 * `waitForLoadState('networkidle')` cannot stand in for it once something was done in the page: that state holds from the
 * first time the document went quiet, so the wait returns at once from then on, whatever is sent later. A request counts
 * as answered when its answer arrives: one whose answer the page never reads is not reported as finished at all.
 */
export function network(page: Page) {
  const known = listening.get(page);
  if (known) return known;
  const onTheWay = new Set<Request>();
  let last = Date.now();
  const gone = (request: Request) => { onTheWay.delete(request); last = Date.now(); };
  page.on('request', (request) => {
    // A new document leaves behind whatever the one before it was still waiting for.
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) onTheWay.clear();
    onTheWay.add(request);
    last = Date.now();
  });
  page.on('response', (response) => gone(response.request()));
  page.on('requestfinished', gone);
  page.on('requestfailed', gone);
  const quiet = async (ms = 500) => {
    const asked = Date.now();
    while (onTheWay.size || Date.now() - Math.max(last, asked) < ms) await page.waitForTimeout(25);
  };
  listening.set(page, quiet);
  return quiet;
}
/** One listener for a page, however often a test asks for it. */
const listening = new WeakMap<Page, (ms?: number) => Promise<void>>();

/**
 * Holds the next answer to a `method` request at `path` until the function this gives back is called: a slow line, in which
 * a dialog can be left and another opened before the first one's answer is in.
 */
export async function holdAnswer(page: Page, path: RegExp, { method = 'POST', answered = (route) => route.continue() }: { method?: string; answered?: (route: Route) => Promise<void> } = {}) {
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  let taken = false;
  await page.route(path, async (route) => {
    if (taken || route.request().method() !== method) { await route.fallback(); return; }
    taken = true;
    await held;
    await answered(route);
  });
  return () => answer();
}
