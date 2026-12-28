import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, loginAs, logout, confirmSudoIfAsked, OPERATOR, PASSWORD } from './fixtures';

/**
 * WCAG 2.2 AA at every width people use Vantage at (ADR-0032): a phone held upright at 320 and 390 px, a tablet
 * at 768 and a desktop at 1280, in light and dark. Every rule axe tags WCAG 2.0, 2.1 or 2.2 A or AA must pass, whatever
 * its impact, on each core page, the consoles and the dialogs people open most. Reflow (1.4.10): no page scrolls sideways.
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const H = { 'x-vantage-client': '1' };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WIDTHS = [
  { name: 'phone 320', width: 320, height: 640 },
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'tablet 768', width: 768, height: 1024 },
  { name: 'desktop 1280', width: 1280, height: 800 },
];
const APP = ['/', '/record', '/record/activities', '/record/duty', '/record/drafts', '/record/timeline', '/career', '/career/training',
  '/career/awards', '/career/counseling', '/career/readiness', '/goals', '/team', '/team/workload', '/work', '/work/queue', '/work/tasks',
  '/work/error-reports', '/work/correspondence', '/reports', '/reports/analysis', '/reports/analysis?view=month', '/reports/library', '/notifications', '/settings',
  '/settings?tab=security', '/help', '/reference'];
const CONSOLE = ['/console/G8', '/console/G8/people', '/console/G8/units', '/console/G8/audit', '/console/G8/operations',
  '/console/G8/privacy', '/console/G8/retention', '/console/G8/personnel'];
const ADMIN = ['/admin', '/admin/orgs', '/admin/accounts', '/admin/operations', '/admin/jobs', '/admin/database', '/admin/audit'];

const failures = (violations: Array<{ id: string; impact?: string | null; nodes: Array<{ target: unknown }> }>) =>
  violations.map((v) => `${v.id} [${v.impact}] ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(' ')}`);

async function settle(page: Page) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

interface Look { theme: 'light' | 'dark'; accent?: string }

/** Every rule on the page as it stands. Given a look, the page must be in it: a scan in another one would prove nothing. */
async function check(page: Page, where: string, look?: Look) {
  if (look) await expect(page.locator('html'), where).toHaveAttribute('data-theme', look.theme);
  if (look?.accent) await expect(page.locator('html'), where).toHaveAttribute('data-accent', look.accent);
  const results = await new AxeBuilder({ page }).withTags(TAGS).exclude('[data-radix-popper-content-wrapper]').analyze();
  expect(failures(results.violations), where).toEqual([]);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways, `${where} scrolls sideways`).toBeLessThanOrEqual(1);
}

/** Called once the page has settled: the theme saved on the account is put on when the server says who this is, over one set sooner. */
async function theme(page: Page, value: Look['theme']) {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), value);
}

for (const size of WIDTHS) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test(`signed-out pages pass WCAG 2.2 AA at ${size.name}`, async ({ page, request }) => {
      await ensureSetup(request);
      await logout(page);
      for (const path of ['/login', '/register', '/display', '/security', '/privacy', '/accessibility', '/changes']) {
        await page.goto(path);
        await settle(page);
        await check(page, `${path} at ${size.name}`);
      }
    });

    test(`the app's core pages pass WCAG 2.2 AA at ${size.name}, light and dark`, async ({ page, request }) => {
      test.setTimeout(420_000);
      await ensureSetup(request);
      await loginAs(page, OPERATOR.username);
      // Dark everywhere would double the run for little: both themes at a phone and a desktop width, light at the others.
      const themes: Array<'light' | 'dark'> = size.width === 390 || size.width === 1280 ? ['light', 'dark'] : ['light'];
      for (const t of themes) {
        for (const path of APP) {
          await page.goto(path);
          await settle(page);
          await theme(page, t);
          await check(page, `${path} at ${size.name} in ${t}`, { theme: t });
        }
      }
    });

    test(`the Unit Manager and Vantage Administrator consoles pass WCAG 2.2 AA at ${size.name}`, async ({ page, request }) => {
      test.setTimeout(240_000);
      await ensureSetup(request);
      await loginAs(page, OPERATOR.username);
      // An anchor puts a hash of 64 characters with no space in it at the head of the trail, which the home and audit pages print.
      // The home masks a run of exactly ten digits as an EDIPI, and about one hash in fourteen holds one: six bullets and
      // the last four digits stand in its place, so what it prints is still 64 characters long.
      const sudo = await page.request.post('/api/auth/sudo', { headers: H, data: { password: PASSWORD } });
      expect(sudo.ok(), await sudo.text()).toBeTruthy();
      const anchored = await page.request.post('/api/platform/integrity/anchor', { headers: H });
      expect(anchored.ok(), await anchored.text()).toBeTruthy();
      await page.goto('/admin');
      await confirmSudoIfAsked(page);
      await expect(page.getByRole('list', { name: 'Recent activity' }).getByText(/hash [0-9a-f•]{64}/).first()).toBeVisible();
      for (const path of [...CONSOLE, ...ADMIN]) {
        await page.goto(path);
        await confirmSudoIfAsked(page);
        await settle(page);
        await check(page, `${path} at ${size.name}`);
      }
    });

    test(`the dialogs people open most pass WCAG 2.2 AA at ${size.name}`, async ({ page, request }) => {
      await ensureSetup(request);
      await loginAs(page, OPERATOR.username);
      await page.goto('/record/activities');
      await settle(page);
      const open = async (name: string, how: () => Promise<void>) => {
        await how();
        const dialog = page.getByRole('dialog', { name });
        await expect(dialog).toBeVisible();
        const results = await new AxeBuilder({ page }).withTags(TAGS).include('[role=dialog]').analyze();
        expect(failures(results.violations), `${name} at ${size.name}`).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      };
      await open('Log activity', () => page.getByRole('button', { name: 'Log activity' }).first().click());
      await open('Keyboard shortcuts', () => page.keyboard.press('Shift+?'));
      await page.goto('/record/duty');
      await settle(page);
      await open('Record duty', () => page.getByRole('button', { name: 'Record duty' }).first().click());
    });
  });
}

test.describe('the consoles in the dark theme', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // One palette besides the default, at a desk's width. The look is saved on the account, as a person would have it: a
  // console puts the saved one on when it opens, over anything set on the page before.
  test('both consoles pass WCAG 2.2 AA in the dark theme of the Ocean palette', async ({ page, request }) => {
    test.setTimeout(240_000);
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    const sudo = await page.request.post('/api/auth/sudo', { headers: H, data: { password: PASSWORD } });
    expect(sudo.ok(), await sudo.text()).toBeTruthy();
    const look = { theme: 'dark', accent: 'ocean' } as const;
    const held = await (await page.request.get('/api/me/prefs')).json();
    try {
      const saved = await page.request.put('/api/me/prefs', { headers: H, data: look });
      expect(saved.ok(), await saved.text()).toBeTruthy();
      for (const path of [...CONSOLE, ...ADMIN]) {
        await page.goto(path);
        await settle(page);
        await check(page, `${path} in dark Ocean`, look);
      }
    } finally {
      await page.request.put('/api/me/prefs', { headers: H, data: { theme: held.theme ?? 'system', accent: held.accent ?? null } });
    }
  });
});
