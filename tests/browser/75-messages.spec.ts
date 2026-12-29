import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * The standing messages: a Vantage Administrator writes the sign-in message and anyone opening the sign-in page reads
 * it, line breaks and all; a Unit Manager writes the welcome message and the Unit Instance's members read it at the top
 * of Today, hide it, and see it again once it changes. The suite shares one server, so each test leaves no message behind.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
const toast = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

test('a Vantage Administrator writes the sign-in message, and the sign-in page shows it with its line breaks', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin/settings');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Platform settings', level: 1 })).toBeVisible();
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    await page.getByRole('button', { name: 'Edit sign-in message' }).click();
    await page.getByRole('textbox', { name: 'Sign-in message' }).fill('For Example Command staff.\nHelp: the G-8 help desk.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(page, 'Sign-in message saved.');
    await expect(page.locator('[data-setting="Sign-in message"]').getByText('Help: the G-8 help desk.')).toBeVisible();

    // Anyone, before signing in, in a browser of their own.
    const visitor = await context.newPage();
    await visitor.goto('/login');
    await expect(visitor.getByRole('textbox', { name: 'Username' })).toBeVisible();
    const shown = visitor.locator('[data-sign-in-message]');
    await expect(shown).toBeVisible();
    expect(await shown.innerText(), 'its line break kept').toBe('For Example Command staff.\nHelp: the G-8 help desk.');
    await axe(visitor, 'the sign-in page with a sign-in message');
  } finally {
    await page.request.put('/api/platform/runtime', { headers: H, data: { signInMessage: '' } });
    await context.close();
  }
});

test('the sign-in page says what not to enter on commercial hosting, and says nothing of it where the deployment is not on it', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible();
  const notice = page.locator('[data-hosting-notice]');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText('This copy of Vantage runs on commercial hosting. Until your command approves it, do not enter CUI, PII such as DoD ID or Social Security numbers, or classified information.');
  await axe(page, 'the sign-in page with the hosting notice');

  // MCEN's answer, stood in for: the suite's one server is not an MCEN deployment (tests/server/hostingNotice.test.ts is).
  await page.route('**/api/auth/setup', async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, hostingNotice: null, signInMessage: 'The stand-in answer.' } });
  });
  await page.goto('/login');
  // The form is drawn before the answer arrives, so the absence means something only once the answer is on the page.
  await expect(page.locator('[data-sign-in-message]')).toHaveText('The stand-in answer.');
  await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('a Unit Manager writes the welcome message; a member reads it on Today, hides it, and sees a changed one again', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('welcomed'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/console/G8/settings');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Edit welcome message' }).click();
    await page.getByRole('textbox', { name: 'Welcome message' }).fill('Welcome to G-8.\nStart with Today, and ask your section lead.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(page, 'Welcome message saved.');

    await member.goto('/');
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    const card = member.getByRole('region', { name: /^From / });
    await expect(card).toContainText('ask your section lead');
    expect(await card.locator('p').innerText(), 'its line break kept').toBe('Welcome to G-8.\nStart with Today, and ask your section lead.');
    await axe(member, 'Today with a welcome message');

    await card.getByRole('button', { name: /^Hide the message from / }).click();
    await expect(card).toHaveCount(0);
    await member.reload();
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await expect(member.getByRole('region', { name: /^From / }), 'still hidden after a reload: kept with the person’s settings').toHaveCount(0);

    const changed = await page.request.put('/api/orgs/G8/welcome', { headers: H, data: { message: 'Welcome to G-8. The duty roster moved to Fridays.' } });
    expect(changed.ok(), await changed.text()).toBeTruthy();
    await member.reload();
    await expect(member.getByRole('region', { name: /^From / }), 'a changed message shows again').toContainText('The duty roster moved to Fridays.');
  } finally {
    await page.request.put('/api/orgs/G8/welcome', { headers: H, data: { message: '' } });
    await context.close();
  }
});
