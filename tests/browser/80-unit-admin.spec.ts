import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, loginAs, OPERATOR } from './fixtures';

/**
 * The unit administration pages and the Unit Manager console draw each function with one component (ADR-0081), so the
 * two cannot drift: a unit's Roles page and the console's Unit roles show the same roles of the same unit, with who holds
 * each, and the console, for a Unit Manager who manages roles, grants and removes them.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
/** Each role card on the page, by name: its name and its permissions. */
const cards = async (page: Page) => (await page.getByRole('main').getByRole('article').evaluateAll((articles) => articles.map((a) => ({
  name: a.getAttribute('aria-label') || '',
  permissions: [...a.querySelectorAll('ul[aria-label$=" permissions"] li')].map((li) => li.textContent),
})))).sort((a, b) => a.name.localeCompare(b.name));

test('a unit’s roles are one component: its Roles page and the console show the same roles, with who holds each', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/team/roles');
  const main = page.getByRole('main');
  const snco = main.getByRole('article', { name: 'SNCO', exact: true });
  await expect(snco).toBeVisible();
  await expect(main.getByText(/^A unit role’s permissions apply in its unit and the units beneath it, never above it\./)).toBeVisible();
  await expect(snco.getByText('Held by')).toBeVisible();
  await expect(snco.getByRole('button', { name: 'Grant SNCO' }), 'roles are granted from the roster here').toHaveCount(0);
  await expect(snco.getByRole('button', { name: 'Edit SNCO' })).toBeVisible();
  const onUnitPage = await cards(page);
  await axe(page, '/team/roles');

  await page.goto('/console/G8/unit-roles');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Unit roles', level: 1 })).toBeVisible();
  const inConsole = main.getByRole('article', { name: 'SNCO', exact: true });
  await expect(inConsole).toBeVisible();
  expect(await cards(page), 'the same roles of the same unit, with the same permissions').toEqual(onUnitPage);
  await expect(inConsole.getByText('Held by')).toBeVisible();
  await expect(inConsole.getByRole('button', { name: 'Grant SNCO' })).toBeVisible();
  await inConsole.getByRole('button', { name: 'Edit SNCO' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit SNCO' });
  await expect(editor.getByRole('group', { name: 'Duty' }).getByRole('checkbox', { name: /^Approve own duty/ }), 'one editor: the same rule in both places').toBeDisabled();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await axe(page, '/console/G8/unit-roles');
});
