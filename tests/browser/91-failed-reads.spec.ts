import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, loginAs, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * A read that got no answer says nothing about what it asked for. A page says so and offers to try again, and never
 * calls a link spent, or a list empty, because the service could not be reached.
 */
const H = { 'x-vantage-client': '1' };

/** Answers every read of `path` with a failure until `mend` is called. */
async function failRead(page: Page, path: string | RegExp) {
  let down = true;
  await page.route((url) => (typeof path === 'string' ? url.pathname === path : path.test(url.pathname + url.search)), (route) => (
    down && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: 'Synthetic failure.', code: 'internal' } }) : route.continue()));
  return () => { down = false; };
}

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a password link opened while the service cannot answer is not called spent, and is checked again when asked', async ({ page }) => {
  const mend = await failRead(page, '/api/auth/reset');
  await page.goto('/reset?token=spent-already');
  const notice = page.locator('.auth-notice').filter({ hasText: 'This link could not be checked.' });
  await expect(notice).toBeVisible();
  await expect(page.getByText('This link is invalid')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await expect(page.getByRole('button', { name: 'Set password and sign in' }), 'the server decides, not a failed check').toBeEnabled();

  // Answered, the page says what the server says of it.
  mend();
  await notice.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('This link is invalid, has expired, or was already used.')).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Choose a new password' }), 'the pressed control went with its notice').toBeFocused();
  await expect(page.getByRole('button', { name: 'Set password and sign in' })).toBeDisabled();
});

test('an invitation opened while the service cannot answer is not called expired, signed in or not', async ({ page, browser, baseURL }) => {
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/org/units/G8/invites', { headers: H, data: { first_name: 'Avery', last_name: 'Stone', billet: 'Budget Analyst' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { url } = await made.json() as { url: string };
  const link = new URL(url).pathname + new URL(url).search;

  const guest = await (await browser.newContext({ baseURL })).newPage();
  const mend = await failRead(guest, '/api/auth/invite');
  await guest.goto(link);
  const notice = guest.locator('.auth-notice').filter({ hasText: 'This link could not be checked.' });
  await expect(notice).toBeVisible();
  await expect(guest.getByText('This invitation is invalid')).toHaveCount(0);
  // What was typed meanwhile is kept over what the invitation suggests.
  await guest.getByLabel('First name').fill('Jordan');
  mend();
  await notice.getByRole('button', { name: 'Retry' }).click();
  await expect(guest.getByText('Already use Vantage?')).toBeVisible();
  await expect(guest.getByLabel('Last name')).toHaveValue('Stone');
  await expect(guest.getByLabel('First name')).toHaveValue('Jordan');
  await guest.context().close();

  const member = await (await browser.newContext({ baseURL })).newPage();
  await registerAs(member, unique('invited'));
  const mended = await failRead(member, '/api/auth/invite');
  await member.goto(link);
  await expect(member.getByText('Your invitation could not load')).toBeVisible();
  await expect(member.getByText('This invitation cannot be used')).toHaveCount(0);
  mended();
  await member.getByRole('button', { name: 'Try again' }).click();
  await expect(member.getByRole('button', { name: /^Join / })).toBeVisible();
  await member.context().close();
});
