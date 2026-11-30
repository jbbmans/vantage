import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, instanceDay, loginAs, logout, unique, OPERATOR } from './fixtures';

/**
 * The two front doors (ADR-0055). Signed in, Today is one ordered list of what needs the person, with a leader's section
 * figures above it; signed out, `/` is an official information page. Both pass WCAG 2.2 AA from 320 to 1280 px, light
 * and dark, and neither scrolls sideways.
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const H = { 'content-type': 'application/json', 'x-vantage-client': '1' };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WIDTHS = [
  { name: 'phone 320', width: 320, height: 640 },
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'tablet 768', width: 768, height: 1024 },
  { name: 'desktop 1280', width: 1280, height: 800 },
];
const SAAS = /vantageusmc|sign[- ]?up|pricing|price|subscri|free trial|self[- ]host|your own network|per seat|buy now|\bwww\.|https?:|\.com\b/i;
const APPROVAL = /\b(approved|accredit\w*|authori[sz]ed to operate|authority to operate|ATO|endorsed|certified)\b/i;

const failures = (violations: Array<{ id: string; impact?: string | null; nodes: Array<{ target: unknown }> }>) =>
  violations.map((v) => `${v.id} [${v.impact}] ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(' ')}`);

async function check(page: Page, where: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).exclude('[data-radix-popper-content-wrapper]').analyze();
  expect(failures(results.violations), where).toEqual([]);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways, `${where} scrolls sideways`).toBeLessThanOrEqual(1);
}

/** Two tasks of the operator's own: one past due and one with no date, so the list has an order to show. */
async function seedTasks(page: Page) {
  const late = unique('Overdue return to the G-8 ');
  const held = unique('Undated note for the section ');
  for (const data of [{ title: held }, { title: late, due_date: instanceDay(3), priority: 'medium' }]) {
    const made = await page.request.post('/api/records/tasks', { headers: H, data: { ...data, visibility: 'private' } });
    expect(made.status(), await made.text()).toBe(201);
  }
  return { late, held };
}

test('Today lists what needs the person in one order, under the section figures, and does not repeat Log activity', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const { late, held } = await seedTasks(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();

  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toBeVisible();
  await expect(needs).toHaveAttribute('data-tutorial', 'today-needs-you');
  const overdue = needs.getByRole('listitem').filter({ hasText: late });
  await expect(overdue).toContainText('Overdue');
  await expect(needs.getByRole('heading', { name: 'Overdue', level: 3 })).toBeVisible();
  // The overdue task comes before the undated one, whatever else the list holds.
  const titles = await needs.getByRole('listitem').allInnerTexts();
  const at = (t: string) => titles.findIndex((x) => x.includes(t));
  expect(at(late), 'the overdue task is listed').toBeGreaterThanOrEqual(0);
  if (at(held) >= 0) expect(at(late)).toBeLessThan(at(held));
  await expect(page.getByRole('main')).toContainText(/\d+ (or more )?(thing needs|things need) you, \d+ of them overdue\./);

  // A leader's figures come first, then the list.
  if (await page.locator('#section-heading').count()) {
    const before = await page.evaluate(() => {
      const a = document.getElementById('section-heading');
      const b = document.getElementById('needs-you');
      return Boolean(a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(before, 'section figures sit above Needs you').toBe(true);
  }

  // Log activity lives in the header and the tab bar; Today's own content no longer repeats it.
  await expect(page.getByRole('main').getByRole('button', { name: /Log activity/ })).toHaveCount(0);
  await expect(page.getByRole('main').getByText('Quick capture')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log activity' }).first()).toBeVisible();
});

test('signed out, the commercial site opens on the information page, with no sales wording and no claim of approval', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Vantage', level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toHaveAttribute('href', '/login');
  const text = await page.locator('body').innerText();
  expect(text.match(SAAS)?.[0] ?? null, 'sales or sign-up wording').toBeNull();
  expect(text.match(APPROVAL)?.[0] ?? null, 'a claim of approval').toBeNull();
  await expect(page.locator('#statement')).toHaveCount(0);
});

for (const size of WIDTHS) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test(`Today and the landing page pass WCAG 2.2 AA at ${size.name}, light and dark`, async ({ page, request }) => {
      test.setTimeout(180_000);
      await ensureSetup(request);
      await logout(page);
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'Vantage', level: 1, exact: true })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await check(page, `the landing page at ${size.name} in ${scheme}`);
      }
      await page.emulateMedia({ colorScheme: 'light' });

      await loginAs(page, OPERATOR.username);
      for (const t of ['light', 'dark'] as const) {
        await page.goto('/');
        await page.evaluate((v) => document.documentElement.setAttribute('data-theme', v), t);
        await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await check(page, `Today at ${size.name} in ${t}`);
      }
    });
  });
}
