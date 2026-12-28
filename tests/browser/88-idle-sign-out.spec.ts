import { expect, test, type Page, type Request } from '@playwright/test';
import { ensureSetup, PASSWORD, registerAs, unique } from './fixtures';

/**
 * The idle sign-out as a person meets it. Their own typing counts as activity, so writing a long entry never ends the
 * session, while a page nobody touches still ends it. A tab left in the background believes the server before it asks or
 * signs anyone out, because another tab may have kept the session going. And a person signed out by the limit is back on
 * their page once they sign in again.
 *
 * Only the page's clock is moved here. The server's is not, so where a step depends on time having passed on the server
 * (a request moving the deadline), the server's answer is given that deadline here; what the server itself counts as
 * activity is tested with the server (tests/server).
 */

const MINUTE = 60_000;
/** Past the point, two minutes before a 15 minute limit, where the page asks whether the person is still there. */
const TO_THE_QUESTION = 13 * MINUTE + 10_000;

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

/** A new account of its own on Settings, where there is a field to type in that saves nothing. */
async function onSettings(page: Page, name: string) {
  const username = unique(name);
  await page.clock.install();
  await registerAs(page, username);
  await page.goto('/settings');
  await expect(page.getByLabel('Join code')).toBeVisible();
  return username;
}

const question = (page: Page) => page.getByRole('dialog', { name: 'Still there?' });
const pageNow = (page: Page) => page.evaluate(() => Date.now());

/**
 * From here the server gives a deadline a quarter of an hour ahead, as it does once something has kept the session going.
 * In every answer: moving the page's clock sets off the bell's own reads as well, and one of those still carrying the
 * server's own time, just after the tab was told of the new deadline, would tell it that the session is ending after all.
 */
async function deadlineMovesOn(page: Page, seen: (request: Request) => void = () => undefined) {
  await page.route('**/api/**', async (route) => {
    seen(route.request());
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'x-session-expires': new Date(await pageNow(page) + 15 * MINUTE).toISOString() } });
  });
}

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

  // Staying is a request the server counts, and its answer carries the new deadline.
  await deadlineMovesOn(page);
  await page.keyboard.press('Enter');
  await expect(question(page)).toHaveCount(0);
  await expect(field, 'focus is back in the field the person was in').toBeFocused();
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
