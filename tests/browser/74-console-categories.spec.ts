import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, loginAs, OPERATOR } from './fixtures';

/**
 * Both consoles list their pages under categories, as a hosting control panel does: each category is a named group in
 * the rail, and on a narrower screen a strip of categories sits above the pages of the one you are in. Nothing is lost
 * from either console, and both read cleanly to assistive technology at a phone's width.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the Vantage Administrator console lists its pages under categories, and a phone shows the pages of the one you are in', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'The service', level: 1 })).toBeVisible();

  const sections = page.getByRole('navigation', { name: 'Sections' });
  await expect(sections.getByRole('link', { name: 'Overview', exact: true }), 'the overview heads the list, in no category').toBeVisible();
  const listed: Array<[string, string[]]> = [
    ['Unit Instances', ['Unit Instances', 'Instance operations', 'Demonstration', 'Vantage access']],
    ['People and sign-in', ['Accounts', 'Staff', 'Sign-in health']],
    ['Configuration', ['Settings', 'Feature flags', 'Limits', 'Announcements', 'Branding', 'Modules', 'Dashboard layout', 'AI', 'Metrics']],
    ['Guidance', ['Official guidance', 'Course sources']],
    ['Running the service', ['Operations', 'Jobs', 'Database', 'Backup and restore', 'Maintenance', 'Email', 'Usage']],
    ['Oversight', ['Audit trail', 'Separation of duties', 'Privacy', 'Legal holds']],
  ];
  for (const [category, pages] of listed) {
    const group = sections.getByRole('group', { name: category });
    await expect(group.getByRole('link'), category).toHaveText(pages);
  }
  await sections.getByRole('group', { name: 'Configuration' }).getByRole('link', { name: 'Limits' }).click();
  await expect(page.getByRole('heading', { name: 'Limits', level: 1 })).toBeVisible();
  await axe(page, '/admin/limits with categories');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/data');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Backup and restore', level: 1 })).toBeVisible();
  const categories = page.getByRole('navigation', { name: 'Categories' });
  await expect(categories.getByRole('link', { name: 'Running the service' })).toHaveAttribute('aria-current', 'true');
  await expect(sections.getByRole('link', { name: 'Backup and restore' })).toHaveAttribute('aria-current', 'page');
  await expect(sections.getByRole('link', { name: 'Audit trail' }), 'only the pages of the category you are in').toHaveCount(0);
  await categories.getByRole('link', { name: 'Oversight' }).click();
  await expect(page).toHaveURL(/\/admin\/audit$/);
  await expect(page.getByRole('heading', { name: 'Platform audit trail', level: 1 })).toBeVisible();
  await expect(sections.getByRole('link')).toHaveText(['Audit trail', 'Separation of duties', 'Privacy', 'Legal holds']);
  expect(await sideways(page), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
  await axe(page, '/admin/audit at 390px');
  await categories.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'The service', level: 1 })).toBeVisible();
  await expect(sections, 'a category of one page needs no strip of its own').toHaveCount(0);
});

test('the Unit Manager console lists its pages under categories, and a phone shows the pages of the one you are in', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: OPERATOR.unit_name, level: 1 })).toBeVisible();

  const sections = page.getByRole('navigation', { name: 'Sections' });
  const listed: Array<[string, string[]]> = [
    ['People and units', ['People', 'Invitations', 'Units and teams', 'Billets', 'Unit roles']],
    ['Work', ['Work and reports', 'Duty', 'Training', 'Error reports', 'Document guidance']],
    ['Configuration', ['Settings', 'Announcements', 'Branding', 'Modules', 'Dashboard layout']],
    ['Data', ['Imports and exports', 'Personnel feed', 'Retention']],
    ['Oversight', ['Audit trail', 'Vantage access', 'Privacy', 'Operations']],
  ];
  for (const [category, pages] of listed) {
    const group = sections.getByRole('group', { name: category });
    await expect(group.getByRole('link'), category).toHaveText(pages);
  }
  await axe(page, '/console/G8 with categories');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/console/G8/billets');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Billets', level: 1 })).toBeVisible();
  const categories = page.getByRole('navigation', { name: 'Categories' });
  await expect(categories.getByRole('link', { name: 'People and units' })).toHaveAttribute('aria-current', 'true');
  await categories.getByRole('link', { name: 'Configuration' }).click();
  await expect(page).toHaveURL(/\/console\/G8\/settings$/);
  await expect(sections.getByRole('link')).toHaveText(['Settings', 'Announcements', 'Branding', 'Modules', 'Dashboard layout']);
  await sections.getByRole('link', { name: 'Announcements' }).click();
  await expect(page.getByRole('heading', { name: 'Announcements', level: 1 })).toBeVisible();
  await expect(categories.getByRole('link', { name: 'Configuration' })).toHaveAttribute('aria-current', 'true');
  expect(await sideways(page), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
  await axe(page, '/console/G8/announcements at 390px');
});
