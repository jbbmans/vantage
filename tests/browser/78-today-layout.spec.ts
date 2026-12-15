import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Today's layout (ADR-0080): a Unit Manager hides a panel and moves another for the Unit Instance's people; a member sees
 * it, arranges their own Today, and follows the Unit Instance's again. The suite shares one server, so the test puts the
 * layout back as it found it.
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
/** Whether one panel's heading comes before another's on the page. */
const comesBefore = (page: Page, first: string, second: string) => page.evaluate(([a, b]) => {
  const find = (name: string) => [...document.querySelectorAll('h2')].find((h) => h.textContent?.trim() === name);
  const x = find(a); const y = find(b);
  return Boolean(x && y && x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);
}, [first, second]);

test('a Unit Manager lays out Today for the Unit Instance; a member sees it, arranges their own, and follows it again', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('laidout'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/console/G8/today');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Dashboard layout', level: 1 })).toBeVisible();
    await expect(page.getByText('This follows Vantage’s layout until you save one here.')).toBeVisible();
    const outcomes = page.getByRole('switch', { name: /^Outcomes you logged/ });
    await outcomes.click();
    await expect(outcomes).toHaveAttribute('aria-checked', 'false');
    await page.getByRole('button', { name: 'Move Your record and development up' }).click();
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-move')), { message: 'focus stays with the panel that moved' }).toBe('personal:down');
    await page.getByRole('button', { name: 'Save layout' }).click();
    await toast(page, 'Today’s layout saved.');
    await expect(page.getByText('This layout is chosen here.')).toBeVisible();
    await axe(page, '/console/G8/today');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });

    await member.goto('/');
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await expect(member.getByRole('heading', { name: 'Your record and development' })).toBeVisible();
    await expect(member.getByRole('heading', { name: /^Outcomes you logged/ }), 'hidden by the Unit Instance').toHaveCount(0);
    expect(await comesBefore(member, 'Your record and development', 'Since you last looked'), 'moved up by the Unit Instance').toBe(true);

    await member.getByRole('button', { name: 'Arrange', exact: true }).click();
    const dialog = member.getByRole('dialog', { name: 'Arrange Today' });
    await expect(dialog.getByText(/your Unit Instance’s layout until you save your own/)).toBeVisible();
    await dialog.getByRole('switch', { name: /^Outcomes you logged/ }).click();
    await axe(member, 'the Arrange Today dialog');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(member, 'Today saved.');
    await expect(member.getByRole('heading', { name: /^Outcomes you logged/ }), 'their own layout comes first').toBeVisible();

    await member.getByRole('button', { name: 'Arrange', exact: true }).click();
    await member.getByRole('dialog', { name: 'Arrange Today' }).getByRole('button', { name: 'Use your Unit Instance’s layout' }).click();
    await toast(member, 'Today follows your Unit Instance’s layout again.');
    await expect(member.getByRole('heading', { name: /^Outcomes you logged/ })).toHaveCount(0);
  } finally {
    await page.request.put('/api/orgs/G8/today-layout', { headers: H, data: { layout: null } });
    await context.close();
  }
});
