import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Modules and the menu (ADR-0079): a Unit Manager turns a module off for the Unit Instance's people, and a member's menu
 * and the module's page follow, until it follows the service again; a Vantage Administrator puts the menu's groups in
 * another order and turns a module off for everyone who follows the service. The suite shares one server, so each test
 * puts the settings back as it found them.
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
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** The groups of the menu with pages under them, in the order the rail shows them. */
const groupOrder = (page: Page) => page.getByRole('navigation', { name: 'Primary' }).locator('[aria-expanded]')
  .evaluateAll((buttons) => buttons.map((b) => (b.getAttribute('aria-label') || '').replace(/^(Show|Hide) the | pages$/g, '')));

test('a Unit Manager turns Correspondence off for the Unit Instance, and its members’ menu and page follow until it follows the service again', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('modular'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/console/G8/modules');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Modules', level: 1 })).toBeVisible();
    const correspondence = page.getByRole('tablist', { name: 'Correspondence' });
    await expect(correspondence.getByRole('tab', { name: 'Follow (On)' })).toHaveAttribute('aria-selected', 'true');
    await correspondence.getByRole('tab', { name: 'Off' }).click();
    await toast(page, 'Correspondence saved.');
    await expect(correspondence.getByRole('tab', { name: 'Off' })).toHaveAttribute('aria-selected', 'true');
    await axe(page, '/console/G8/modules');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await sideways(page), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });

    await member.goto('/work/queue');
    const workPages = member.getByRole('list', { name: 'Work pages' });
    await expect(workPages.getByRole('link', { name: /^Tasks\b/ }), 'the name ends with a count when there are open tasks').toBeVisible();
    await expect(workPages.getByRole('link', { name: /^Correspondence/ }), 'left out of the menu').toHaveCount(0);
    await member.goto('/work/correspondence');
    const card = member.locator('[data-module-off="correspondence"]');
    await expect(card.getByText('Correspondence is not offered here')).toBeVisible();
    await expect(card.getByText(/turned off for your Unit Instance\. Nothing in it was deleted/)).toBeVisible();
    await axe(member, 'the page of a module that is off');

    await correspondence.getByRole('tab', { name: 'Follow (On)' }).click();
    await toast(page, 'Correspondence saved.');
    await member.goto('/work/queue');
    await expect(member.getByRole('list', { name: 'Work pages' }).getByRole('link', { name: /^Correspondence/ }), 'back in the menu').toBeVisible();
    await member.goto('/work/correspondence');
    await expect(member.locator('[data-module-off]')).toHaveCount(0);
  } finally {
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});

test('a Vantage Administrator puts the menu in another order and turns a module off for everyone who follows the service', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('ordered'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/admin/modules');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Modules and menu', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Put back Vantage’s order' })).toBeDisabled();
    await page.getByRole('button', { name: 'Move Records up' }).click();
    await toast(page, 'Records moved up.');
    await expect(page.getByRole('list', { name: 'Menu order' }).getByRole('listitem').first()).toContainText('Records');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-move')), { message: 'focus stays with the group that moved' }).toBe('records:down');

    await page.getByRole('tablist', { name: 'Readiness' }).getByRole('tab', { name: 'Off' }).click();
    await toast(page, 'Readiness saved.');
    await axe(page, '/admin/modules');

    await member.goto('/career/training');
    await expect(member.getByRole('list', { name: 'Training & Development pages' }).getByRole('link', { name: 'Training', exact: true })).toBeVisible();
    await expect(member.getByRole('list', { name: 'Training & Development pages' }).getByRole('link', { name: 'Readiness' }), 'left out for everyone who follows the service').toHaveCount(0);
    const order = await groupOrder(member);
    expect(order.indexOf('Records'), `Records before Work in ${order.join(', ')}`).toBeLessThan(order.indexOf('Work'));
    await member.goto('/career/readiness');
    await expect(member.locator('[data-module-off="readiness"]').getByText(/turned off for this service/)).toBeVisible();

    await page.getByRole('button', { name: 'Put back Vantage’s order' }).click();
    await toast(page, 'Vantage’s order is back.');
    await member.goto('/');
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    const back = await groupOrder(member);
    expect(back.indexOf('Work'), `Work first again in ${back.join(', ')}`).toBeLessThan(back.indexOf('Records'));
  } finally {
    await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: [], menuOrder: null } });
    await context.close();
  }
});
