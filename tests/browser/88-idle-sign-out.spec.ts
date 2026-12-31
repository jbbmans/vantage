import { expect, test, type Browser, type Page, type Request, type Route } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, PASSWORD, quickLog, registerAs, unique } from './fixtures';

/**
 * The idle sign-out as a person meets it. Their own typing counts as activity, so writing a long entry never ends the
 * session, while a page nobody touches still ends it. A tab left in the background believes the server before it asks or
 * signs anyone out, because another tab may have kept the session going. And a person signed out by the limit is back on
 * their page once they sign in again.
 *
 * Only the page's clock is moved here. The server's is not, and the page goes by the server's, which dates every answer:
 * so each answer is given the date it would carry had the server's clock moved too (serverInStep), and where a step
 * depends on a request moving the deadline, that deadline. What the server itself counts as activity is tested with the
 * server (tests/server).
 */

const MINUTE = 60_000;
/** Past the point, two minutes before a 15 minute limit, where the page asks whether the person is still there. */
const TO_THE_QUESTION = 13 * MINUTE + 10_000;

test.beforeEach(async ({ request }) => { await ensureSetup(request); });
// An answer still on its way as a test ends has nobody left to be given to.
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

/** A new account of its own on Settings, where there is a field to type in that saves nothing. */
async function onSettings(page: Page, name: string) {
  const username = unique(name);
  await page.clock.install();
  await registerAs(page, username);
  await page.goto('/settings');
  await expect(page.getByLabel('Join code')).toBeVisible();
  await serverInStep(page);
  return username;
}

const question = (page: Page) => page.getByRole('dialog', { name: 'Still there?' });
const pageNow = (page: Page) => page.evaluate(() => Date.now());

/**
 * From here every answer carries the date it would have had the server's clock moved with the page's, which runs `ahead`
 * of it, and whatever `more` says of that moment.
 */
async function serverInStep(page: Page, { ahead = 0, more = () => ({}), seen = () => undefined }: {
  ahead?: number; more?: (now: number) => Record<string, string>; seen?: (request: Request) => void;
} = {}) {
  await page.route('**/api/**', async (route) => {
    seen(route.request());
    const response = await route.fetch();
    const now = await pageNow(page) - ahead;
    await route.fulfill({ response, headers: { ...response.headers(), date: new Date(now).toUTCString(), ...more(now) } });
  });
}

/**
 * From here the server gives a deadline a quarter of an hour ahead, as it does once something has kept the session going.
 * In every answer: moving the page's clock sets off the bell's own reads as well, and one of those still carrying the
 * server's own time, just after the tab was told of the new deadline, would tell it that the session is ending after all.
 */
const deadlineMovesOn = (page: Page, seen?: (request: Request) => void) =>
  serverInStep(page, { seen, more: (now) => ({ 'x-session-expires': new Date(now + 15 * MINUTE).toISOString() }) });

test('typing is reported as activity at most once a minute, and a page nobody touches reports nothing', async ({ page }) => {
  await onSettings(page, 'typist');
  const reports: Request[] = [];
  page.on('request', (r) => { if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/me/prefs' && !r.headers()['x-vantage-background']) reports.push(r); });

  // A minute with the page left alone: nothing tells the server the person is here.
  await page.clock.fastForward(MINUTE + 1000);
  await page.waitForTimeout(300);
  expect(reports.length, 'nothing is reported without input').toBe(0);

  // The first key says so once, and the keys and the scrolling that follow within the minute say nothing more.
  await page.getByLabel('Join code').click();
  await expect.poll(() => reports.length, { message: 'the first input after a minute is reported' }).toBe(1);
  await page.keyboard.type('stillwriting');
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(300);
  expect(reports.length, 'input within the minute is not reported again').toBe(1);

  // A minute on, the next key is reported again.
  await page.clock.fastForward(MINUTE + 1000);
  await page.keyboard.type('x');
  await expect.poll(() => reports.length, { message: 'a minute later the next key is reported' }).toBe(2);
});

test('a tab left in the background asks the server first: a session another tab kept going is not questioned', async ({ page }) => {
  await onSettings(page, 'twotabs');
  // The work went on in another tab, so the server's deadline is a quarter of an hour ahead again when this tab asks.
  let asked = 0;
  await deadlineMovesOn(page, (r) => { if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/me/prefs' && r.headers()['x-vantage-background']) asked += 1; });
  await page.clock.fastForward(TO_THE_QUESTION);
  await expect.poll(() => asked, { message: 'the tab asks the server when the session ends' }).toBe(1);
  await page.waitForTimeout(500);
  await expect(question(page)).toHaveCount(0);
  // And it is not signed out at its own old deadline either.
  await page.clock.fastForward(2 * MINUTE);
  await page.waitForTimeout(500);
  await expect(page.getByLabel('Join code')).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});

test('two minutes before the end the question opens on Stay signed in, and staying puts the person back where they were', async ({ page }) => {
  await onSettings(page, 'stayer');
  const field = page.getByLabel('Join code');
  await field.click();
  await page.clock.fastForward(TO_THE_QUESTION);
  await expect(question(page)).toBeVisible();
  // A key pressed as the question appears keeps the session: focus is on staying, never on signing out.
  await expect(question(page).getByRole('button', { name: 'Stay signed in' })).toBeFocused();
  // A screen reader reads the name and the description as it opens: how long is left and what is lost, and why.
  await expect(question(page)).toHaveAccessibleDescription(/^You will be signed out in about two minutes, and unsaved text is cleared\. Vantage signs you out after a period with no activity/);

  // Staying is a request the server counts, and its answer carries the new deadline.
  await deadlineMovesOn(page);
  await page.keyboard.press('Enter');
  await expect(question(page)).toHaveCount(0);
  await expect(field, 'focus is back in the field the person was in').toBeFocused();
});

test('a device whose clock is wrong is asked, and stays signed in, as any other', async ({ browser }) => {
  // Twenty minutes fast, the quarter of an hour the server gives is over before the page has opened. An hour slow, its end would pass unasked.
  for (const ahead of [20 * MINUTE, -60 * MINUTE]) {
    const context = await browser.newContext();
    const tab = await context.newPage();
    await tab.clock.install({ time: Date.now() + ahead });
    await registerAs(tab, unique('wrongclock'));
    await tab.goto('/settings');
    await expect(tab.getByLabel('Join code')).toBeVisible();
    await tab.waitForTimeout(1500);
    await expect(question(tab)).toHaveCount(0);
    await expect(tab.getByLabel('Join code')).toBeVisible();

    await serverInStep(tab, { ahead });
    await tab.clock.fastForward(TO_THE_QUESTION);
    await expect(question(tab)).toBeVisible();
    await tab.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  }
});

test('a clock put right while the page is open signs nobody out', async ({ page }) => {
  await page.clock.install({ time: Date.now() + 20 * MINUTE });
  await registerAs(page, unique('putright'));
  await page.goto('/settings');
  await expect(page.getByLabel('Join code')).toBeVisible();
  await page.clock.setSystemTime(Date.now());
  // The next answer is the first to be read by the clock as it is now.
  await page.getByRole('tab', { name: 'Security' }).click();
  await expect(page.getByRole('heading', { name: 'Signed-in devices' })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(question(page)).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/settings');
});

test('a tab that wakes with less than two minutes left says about how long, and does not say it again each second', async ({ page }) => {
  await onSettings(page, 'latewake');
  await page.clock.fastForward(14 * MINUTE + 10_000);
  await expect(question(page)).toBeVisible();
  const description = () => question(page).evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? '');
  const opened = await description();
  expect(opened).toMatch(/^You will be signed out in about (30|40|50) seconds, and unsaved text is cleared\./);
  // The countdown on screen goes on. The words read as the question opened stay as they were.
  const countdown = question(page).getByText(/^You will be signed out in 0:\d\d\./);
  const before = await countdown.textContent();
  await page.clock.fastForward(12_000);
  await expect(countdown).not.toHaveText(before ?? '');
  expect(await description()).toBe(opened);
});

async function signIn(page: Page, username: string) {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

const noteOfReturn = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('vantage.returnTo') || 'null') as { user: string; to: string; at: number } | null);

test('at the idle limit the person is signed out, and only the path of their page is noted for their return', async ({ page }) => {
  await onSettings(page, 'idler');
  await page.getByRole('tab', { name: 'Security' }).click();
  await expect(page).toHaveURL(/\/settings\?tab=security$/);

  // A quarter of an hour with nobody at the page: asked at thirteen minutes, signed out at fifteen.
  await page.clock.fastForward(TO_THE_QUESTION);
  await expect(question(page)).toBeVisible();
  await page.clock.fastForward(2 * MINUTE);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  // The address names no page of theirs. The note holds the path, not what followed the question mark.
  expect(new URL(page.url()).pathname).toBe('/login');
  const note = await noteOfReturn(page);
  expect(note?.to).toBe('/settings');
  expect(Object.keys(note ?? {}).sort()).toEqual(['at', 'to', 'user']);
});

test('a person whose session was ended for them is back on their page after signing in; having chosen to sign out, they start on Today', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const username = unique('returner');
  await registerAs(page, username);
  await page.goto('/settings');
  await expect(page.getByLabel('Join code')).toBeVisible();

  // The same person, on another device, signs their other sessions out. This tab learns of it at its next request.
  const elsewhere = await browser.newContext();
  const signedIn = await elsewhere.request.post('/api/auth/login', { headers: { 'x-vantage-client': '1' }, data: { username, password: PASSWORD } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  const revoked = await elsewhere.request.post('/api/me/sessions/revoke-others', { headers: { 'x-vantage-client': '1' } });
  expect(revoked.ok(), await revoked.text()).toBeTruthy();
  await elsewhere.close();
  await page.getByRole('tab', { name: 'Security' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/login');
  expect((await noteOfReturn(page))?.to).toBe('/settings');

  await signIn(page, username);
  await expect(page.getByLabel('Join code')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/settings');
  expect(await noteOfReturn(page), 'the note is used once').toBeNull();

  // Signing out by choice leaves no note, and signing in again starts on Today.
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('vantage.returnTo'))).toBeNull();
  await signIn(page, username);
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});

/** What a browser tells a page when the person comes back to its tab. Pages of one context may all count as in view, so it is said here. */
const comeBack = (page: Page) => page.evaluate(() => {
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  window.dispatchEvent(new Event('focus'));
});

const H = { 'x-vantage-client': '1' };
/** Ends the session the browser holds and tells no tab about it, as a sign-out in a page that has since been closed. */
async function endSession(page: Page) {
  const out = await page.context().request.post('/api/auth/logout', { headers: H });
  expect(out.ok(), await out.text()).toBeTruthy();
}
/** The browser is signed in as somebody else, with this tab told nothing. */
async function signInElsewhere(page: Page, username: string) {
  const signedIn = await page.context().request.post('/api/auth/login', { headers: H, data: { username, password: PASSWORD } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
}

/** What each tab has asked the server and has not been answered yet. */
const unanswered = new WeakMap<Page, Set<Request>>();
test.beforeEach(({ page }) => {
  const open = new Set<Request>();
  unanswered.set(page, open);
  page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) open.add(r); });
  page.on('requestfinished', (r) => open.delete(r));
  page.on('requestfailed', (r) => open.delete(r));
});
/**
 * The browser's session ends and `username` signs in, as in another window: this tab is told nothing. What the tab had
 * asked is answered first, and what it asks meanwhile waits for the sign-in. A request of its own refused in between
 * would sign the tab out by itself, and it would stay on the sign-in form: the session ended, which is tested above.
 */
async function sessionReplaced(page: Page, username: string) {
  const open = unanswered.get(page)!;
  const kept = new Set<Request>();
  let done = () => {};
  const replaced = new Promise<void>((resolve) => { done = resolve; });
  const wait = async (route: Route) => { kept.add(route.request()); await replaced; await route.fallback(); };
  await page.route('**/api/**', wait);
  await expect.poll(() => [...open].filter((r) => !kept.has(r)).length, 'the tab’s own requests are answered').toBe(0);
  await endSession(page);
  await signInElsewhere(page, username);
  done();
  await page.unroute('**/api/**', wait);
}

/** From here this tab hears nothing from the server, so it is no refused request of its own that signs it out. */
const noAnswers = (page: Page) => page.route('**/api/**', (route) => route.abort());

/** Somebody with an account of their own, made in a browser of its own. */
async function anotherPerson(browser: Browser, name: string) {
  const username = unique(name);
  const context = await browser.newContext();
  await registerAs(await context.newPage(), username);
  await context.close();
  return username;
}

/** A new account on its own activities, one of them private and on the page. */
async function onPrivateActivities(page: Page, name: string, title: string) {
  const username = unique(name);
  await registerAs(page, username);
  const saved = await page.request.post('/api/records/activities', { headers: H, data: { title, visibility: 'private', date: new Date().toISOString().slice(0, 10) } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto('/record/activities');
  await expect(page.getByText(title).first()).toBeVisible();
  return username;
}

test('signing out in one tab signs out every tab of the browser, with nothing of theirs left on the page', async ({ page }) => {
  const title = 'Reconciled a synthetic travel order';
  await onPrivateActivities(page, 'twotabout', title);
  const other = await page.context().newPage();
  await other.goto('/');
  await noAnswers(page);
  await other.getByRole('button', { name: 'Account menu' }).click();
  await other.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(other.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  // Nobody has touched the first tab: it may be in view in a second window.
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});

test('a tab the person comes back to after the session ended elsewhere shows Sign in', async ({ page }) => {
  const title = 'Reconciled a synthetic purchase order';
  await onPrivateActivities(page, 'comeback', title);
  await noAnswers(page);
  await endSession(page);
  await comeBack(page);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});

test('a tab left open by one person starts on Today for the next person who signed in on the browser', async ({ page, browser }) => {
  const title = 'Reviewed a synthetic obligation';
  const next = await anotherPerson(browser, 'nextup');
  await onPrivateActivities(page, 'firstup', title);
  // Unsaved text of the first person's, kept in this tab.
  await quickLog(page, 'Half a sentence about a synthetic invoice');
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('vantage.draft.')).length)).toBe(1);
  await sessionReplaced(page, next);

  await comeBack(page);
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.getByText(title)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Log activity' })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('vantage.draft.')))).toEqual([]);
  const me = await (await page.request.get('/api/me')).json();
  expect(me.user.username).toBe(next);
});

test('what one person typed in a tab is never saved as the next person’s', async ({ page, browser }) => {
  const next = await anotherPerson(browser, 'savesnext');
  await onPrivateActivities(page, 'typedfirst', 'Reviewed a synthetic voucher');
  const dialog = await quickLog(page, 'Closed 3 synthetic invoices');
  const save = dialog.getByRole('button', { name: /^(Save|Log)/ }).first();
  await expect(save).toBeEnabled();
  await sessionReplaced(page, next);

  // The tab was in view all along, so nothing told it that somebody else had signed in before the entry was sent.
  await save.click();
  await expect(dialog).toHaveCount(0);
  const entries = await page.request.get('/api/records/activities');
  expect(entries.ok()).toBeTruthy();
  expect(await entries.text()).not.toContain('synthetic invoices');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
});

test('the same person signing in again elsewhere keeps the page this tab is on and what they typed', async ({ page }) => {
  const title = 'Reviewed a synthetic contract';
  const username = await onPrivateActivities(page, 'samehand', title);
  const dialog = await quickLog(page, 'Half a sentence about a synthetic order');
  await sessionReplaced(page, username);
  const asked = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/me' && r.request().headers()['x-vantage-background'] === '1');
  await comeBack(page);
  expect((await asked).ok(), 'the tab asks who is signed in, without counting as activity').toBeTruthy();
  await page.waitForTimeout(300);
  await expect(dialog.getByLabel('What did you do?')).toHaveValue('Half a sentence about a synthetic order');
  expect(new URL(page.url()).pathname).toBe('/record/activities');
});

test('the Unit Manager console left open in a tab does not stay with the next person', async ({ page, browser }) => {
  const next = await anotherPerson(browser, 'consolenext');
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/people');
  await expect(page.getByRole('navigation', { name: 'Sections' }).first()).toBeVisible();
  await expect(page.getByText(OPERATOR.username, { exact: true }).first()).toBeVisible();
  await sessionReplaced(page, next);

  await comeBack(page);
  await expect(page.getByText('This is the Unit Manager console')).toBeVisible();
  expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/console');
  await expect(page.getByText(OPERATOR.username, { exact: true })).toHaveCount(0);
});
