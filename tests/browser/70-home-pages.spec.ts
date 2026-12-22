import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, instanceDay, loginAs, logout, registerAs, unique, OPERATOR } from './fixtures';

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

/** A task of the signed-in person's own, private to them. */
async function makeTask(page: Page, data: Record<string, unknown>) {
  const made = await page.request.post('/api/records/tasks', { headers: H, data: { visibility: 'private', ...data } });
  expect(made.status(), await made.text()).toBe(201);
}

test('Today lists what needs a Marine in one order, eight at first, and keeps what waits on others apart', async ({ page, request }) => {
  await ensureSetup(request);
  // A Marine of their own, so the list holds only what this test gave them.
  await registerAs(page, unique('today'));
  const late = unique('Return the G-8 binder ');
  const soon = unique('Turn in the travel claim ');
  const urgent = unique('Brief the section ');
  const paused = unique('Waiting on the S-1 ');
  await makeTask(page, { title: late, due_date: instanceDay(3) });
  await makeTask(page, { title: soon, due_date: instanceDay(-5) });
  await makeTask(page, { title: urgent, priority: 'high' });
  for (let i = 1; i <= 7; i++) await makeTask(page, { title: `Routine note ${i} ${unique('')}`, priority: 'low' });
  await makeTask(page, { title: paused, status: 'waiting' });
  await page.goto('/');

  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toBeVisible();
  await expect(needs).toHaveAttribute('data-tutorial', 'today-needs-you');
  // Ten tasks, and the readiness fields a new Marine has not filled in yet.
  const showAll = needs.getByRole('button', { name: /^Show all \d+$/ });
  const total = Number((await showAll.textContent())?.match(/\d+/)?.[0]);
  expect(total).toBeGreaterThanOrEqual(10);
  await expect(page.getByRole('main')).toContainText(`${total} things need you, 1 of them overdue. 1 is waiting on someone else.`);
  await expect(needs.getByRole('heading', { level: 3 })).toHaveText(['Overdue', 'Due soon', 'In your hands']);
  const rows = needs.getByRole('listitem');
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(0)).toContainText(late);
  await expect(rows.nth(0)).toContainText('Overdue');
  await expect(rows.nth(1)).toContainText(soon);
  await expect(rows.nth(2)).toContainText(urgent);

  await expect(showAll).toHaveAttribute('aria-expanded', 'false');
  await showAll.click();
  await expect(rows).toHaveCount(total);
  await expect(needs.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
  await needs.getByRole('button', { name: 'Show fewer' }).click();
  await expect(rows).toHaveCount(8);

  // The task marked waiting is not in the list, and is not lost: it waits on someone else.
  await expect(needs).not.toContainText(paused);
  const waiting = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Waiting on someone else', level: 2 }) });
  await expect(waiting.getByRole('link', { name: new RegExp(paused) })).toHaveAttribute('href', /\/records\/tasks\//);

  // Log activity lives in the header and the tab bar; Today's own content does not repeat it.
  await expect(page.getByRole('main').getByRole('button', { name: /Log activity/ })).toHaveCount(0);
  await expect(page.getByRole('main').getByText('Quick capture')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log activity' }).first()).toBeVisible();
});

test('a leader’s Today opens on the section figures, then what needs them', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const late = unique('Overdue return to the G-8 ');
  await makeTask(page, { title: late, due_date: instanceDay(3), priority: 'medium' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(page.locator('#section-heading')).toBeVisible();
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs.getByRole('heading', { name: 'Overdue', level: 3 })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(/\d+ (or more )?things? needs? you, \d+ (or more )?of them overdue\./);
  const before = await page.evaluate(() => {
    const a = document.getElementById('section-heading');
    const b = document.getElementById('needs-you');
    return Boolean(a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(before, 'section figures sit above Needs you').toBe(true);
  await expect(page.getByRole('main').getByRole('button', { name: /Log activity/ })).toHaveCount(0);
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
  // The site statement (owner's decision, 18 December 2026) names who runs this copy and says it is not official.
  await expect(page.locator('#statement')).toContainText('It is not an official Marine Corps or Department of Defense website.');
});

test('a trust page served where there is no public page hides its links into it, and keeps its own', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.goto('/security');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const shown = page.locator('[data-landing]:visible');
  expect(await shown.count(), 'the trust page carries links into the public page').toBeGreaterThan(0);
  // MCEN serves its documents with this mark (server/app.ts, unpublished); the stylesheet does the rest.
  await page.evaluate(() => document.documentElement.setAttribute('data-public-site', 'none'));
  await expect(shown).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Privacy', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible();
});

for (const size of WIDTHS) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test(`Today and the landing page pass WCAG 2.2 AA at ${size.name}, light and dark`, async ({ page, request }) => {
      test.setTimeout(180_000);
      await ensureSetup(request);
      await logout(page);
      // The public page and the trust pages beside it follow the device's setting, so each is checked in both.
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'Vantage', level: 1, exact: true })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await check(page, `the landing page at ${size.name} in ${scheme}`);
        for (const path of ['/security', '/privacy', '/accessibility', '/changes']) {
          await page.goto(path);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await page.waitForLoadState('networkidle');
          await check(page, `${path} at ${size.name} in ${scheme}`);
        }
      }
      await page.emulateMedia({ colorScheme: 'light' });

      await loginAs(page, OPERATOR.username);
      for (const t of ['light', 'dark'] as const) {
        await page.goto('/');
        await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
        await page.waitForLoadState('networkidle');
        // Set once the page has settled, so the saved preference applied on load cannot put it back, and checked as it runs.
        await page.evaluate((v) => document.documentElement.setAttribute('data-theme', v), t);
        await expect(page.locator('html')).toHaveAttribute('data-theme', t);
        await check(page, `Today at ${size.name} in ${t}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', t);
      }
    });
  });
}
