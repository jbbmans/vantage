import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * The feature audit's words (ADR-0081): the writing page has one name, in the menu, at the top of the page, in the
 * browser tab and in search, which still finds it by the old one; Goals and the career plan each say how they differ and
 * link to the other, and neither links to the other once the Unit Instance turns it off. The suite shares one server, so
 * the test that turns a module off puts it back.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const NAME = 'Write a JEPES or FITREP report';
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
const lede = (page: Page) => page.getByRole('main').locator('.page-lede').first();

test('the writing page has one name: the menu, its heading, the browser tab and search all call it Write a JEPES or FITREP report', async ({ page }) => {
  await registerAs(page, unique('writer'));
  await page.goto('/reports/analysis');
  const reports = page.getByRole('navigation', { name: 'Primary' }).getByRole('list', { name: 'Evaluations & Reports pages' });
  await reports.getByRole('link', { name: NAME, exact: true }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(`^${NAME} · `));
  await expect(page.getByRole('heading', { name: 'How a report works', level: 2 })).toBeVisible();
  await expect(page.getByText(/\bpackages?\b/i), 'the page no longer calls a report a package').toHaveCount(0);

  // Someone who knew the page as Packages still finds it.
  await page.goto('/record');
  await expect(page.getByRole('heading', { name: 'Your record', level: 1 })).toBeVisible();
  await page.keyboard.press('Meta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('packages');
  await page.getByRole('option', { name: new RegExp(`^Evaluations & Reports: ${NAME} `) }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await axe(page, '/reports');

  // On a phone the group's pages run along a strip that scrolls on its own; the long name widens nothing else.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/reports');
  const strip = page.locator('nav[data-strip]');
  await expect(strip.getByRole('link', { name: NAME, exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await sideways(page), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
});

test('a written report is a report in the count under the list and in Drafts, never a package', async ({ page }) => {
  await registerAs(page, unique('counted'));
  const made = await page.request.post('/api/studio/reports', { headers: H, data: { title: 'Quarterly input', period_start: '2026-07-01', period_end: '2026-09-30' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto('/reports');
  await expect(page.getByRole('list', { name: 'Reports', exact: true }).getByText('Quarterly input')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /^1 report\.$/ })).toBeVisible();
  await expect(page.getByText(/\bpackages?\b/i)).toHaveCount(0);
  await page.goto('/record/drafts');
  await expect(page.getByRole('link', { name: new RegExp(`^Quarterly input \\(not saved yet\\) ?, open it in ${NAME}$`) })).toBeVisible();
  await expect(page.getByText(/Counselings, written reports and correspondence say below who else can read them/)).toBeVisible();
  await expect(page.getByText(/\bpackages?\b/i)).toHaveCount(0);
});

test('Goals and the career plan each point to the other, and not to one the Unit Instance turned off', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('planner'));
  await joinUnit(page.request, member.request);
  try {
    await member.goto('/goals');
    await expect(lede(member)).toHaveText('What you are aiming for, measured from where you started. Your next career steps, which only you see, go in your career plan.');
    await axe(member, '/goals');
    await lede(member).getByRole('link', { name: 'career plan', exact: true }).click();
    await expect(member).toHaveURL(/\/career$/);
    await expect(member.getByRole('heading', { name: 'Your career plan', level: 1 })).toBeVisible();
    await expect(lede(member)).toContainText('Only you see it. A target with a figure, or one a leader assigns, goes in Goals.');
    await axe(member, '/career');
    await lede(member).getByRole('link', { name: 'Goals', exact: true }).click();
    await expect(member).toHaveURL(/\/goals$/);

    // The Unit Manager turns the career plan off: Goals stops pointing to a page its people cannot open.
    await page.goto('/console/G8/modules');
    await confirmSudoIfAsked(page);
    await page.getByRole('tablist', { name: 'Career plan', exact: true }).getByRole('tab', { name: 'Off' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Career plan saved.' }).first()).toBeVisible();
    await member.goto('/goals');
    await expect(lede(member)).toHaveText('What you are aiming for, measured from where you started.');
    await expect(lede(member).getByRole('link')).toHaveCount(0);

    // And Goals off: the career plan no longer points to it.
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: { goals: false } } });
    await member.goto('/career');
    await expect(member.getByRole('heading', { name: 'Your career plan', level: 1 })).toBeVisible();
    await expect(lede(member)).toHaveText('Where you are headed, the next steps toward it, and what to finish before your next evaluation.');
  } finally {
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});
