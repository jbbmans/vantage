import { test, expect } from '@playwright/test';
import { ensureSetup, confirmSudoIfAsked, loginAs, OPERATOR } from './fixtures';

/**
 * Code a page loads after it draws (ADR-0057): a console page whose code would not load is tried once more, says so when
 * the browser is offline, and leaves every other page working; Log activity's bullet preview that would not load says so
 * and is tried again each time Log activity opens. The service worker is kept out so each request reaches the network.
 *
 * A second try names the code by its address with a mark after it ("…/sections-1a2b.js?again=1"), since a browser may
 * refuse an address that failed without asking the network again (src/lib/later.ts). Each pattern here takes both.
 */
const code = (name: string) => new RegExp(`/assets/${name}-[^/?]+\\.js(\\?again=\\d+)?$`);

test.use({ serviceWorkers: 'block', contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a console page whose code would not load is tried once more, says so offline, and the other pages still open', async ({ page, context }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'This Unit Instance', level: 2 })).toBeVisible();
  const rail = page.getByRole('navigation', { name: 'Sections' });

  // One dropped request: the page opens on its second try, which reaches the network in every browser.
  const asked: string[] = [];
  await page.route(code('sections'), (route) => { asked.push(new URL(route.request().url()).search); return asked.length === 1 ? route.abort() : route.continue(); });
  await rail.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible();
  expect(asked, 'its code was asked for twice: as it is named, then by its marked address').toEqual(['', '?again=1']);

  // Offline, a page whose code was never fetched says so, not that Vantage was updated, and is caught once.
  const caught: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && m.text().startsWith('Vantage page error')) caught.push(m.text()); });
  await context.setOffline(true);
  await rail.getByRole('link', { name: 'Units and teams', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This page could not load offline', level: 1 })).toBeVisible();
  await expect(page.getByText('Vantage was updated')).toHaveCount(0);
  expect(caught, 'one failure is caught once').toHaveLength(1);

  // Back online, another page opens: the error was that page's alone.
  await context.setOffline(false);
  await rail.getByRole('link', { name: 'Operations', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Operations', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This page could not load offline' })).toHaveCount(0);
  // The page that failed offline still says why when it is opened again, online.
  await rail.getByRole('link', { name: 'Units and teams', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This page could not load offline', level: 1 })).toBeVisible();
  await expect(page.getByText('Vantage was updated')).toHaveCount(0);
});

test('a console page whose code would not load online is described as updated, even when it is opened again offline', async ({ page, context }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'This Unit Instance', level: 2 })).toBeVisible();
  const rail = page.getByRole('navigation', { name: 'Sections' });
  const units = rail.getByRole('link', { name: 'Units and teams', exact: true });
  const updated = page.getByRole('heading', { name: 'Vantage was updated', level: 1 });
  const offline = page.getByRole('heading', { name: 'This page could not load offline' });

  // Online, its code is gone (a newer version was published): both tries fail and the page says Vantage was updated.
  await page.route(code('configuration'), (route) => route.abort());
  await units.click();
  await expect(updated).toBeVisible();

  // Opened again offline, the same failure is caught again; how it first failed still decides what the page says.
  await rail.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible();
  await context.setOffline(true);
  await units.click();
  await expect(updated).toBeVisible();
  await expect(offline).toHaveCount(0);

  await context.setOffline(false);
  await rail.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible();
  await units.click();
  await expect(updated).toBeVisible();
  await expect(offline).toHaveCount(0);
});

test('a bullet preview that would not load says so, and is tried again each time Log activity opens or the browser is back online', async ({ page, context }) => {
  let blocked = true;
  let asked = 0;
  await page.route(code('coach'), (route) => { asked += 1; return blocked ? route.abort() : route.continue(); });
  await loginAs(page, OPERATOR.username);
  // It is asked for once the page has drawn, and once more when that fails.
  await expect.poll(() => asked).toBe(2);
  const before = asked;

  const log = page.getByRole('dialog', { name: 'Log activity' });
  const write = async () => {
    await page.getByRole('button', { name: 'Log activity' }).first().click();
    await expect(log).toBeVisible();
    await log.getByLabel('What did you do?').fill('Reconciled 30 ULOs totaling $1,118.38 in DAI yesterday');
  };
  const failed = log.getByText(/^The bullet preview could not load\./);
  const preview = log.getByText('Bullet preview', { exact: true });

  // Online, a load that fails is tried when Log activity opens; the dialog says how to try again, and still saves.
  await write();
  await expect(failed).toHaveText(/Open Log activity again, or reload, to try again; the activity saves as usual\.$/);
  await expect(preview).toHaveCount(0);
  expect(asked, 'opening Log activity asked for it again').toBeGreaterThan(before);
  await expect(log.getByRole('button', { name: 'Save activity' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(log).toBeHidden();

  // Offline, it says the preview comes back online, and it does, with the dialog still open.
  await context.setOffline(true);
  blocked = false;
  await write();
  await expect(failed).toHaveText(/It comes back once you are online; the activity saves as usual\.$/);
  await context.setOffline(false);
  await expect(preview).toBeVisible();
  await expect(failed).toHaveCount(0);
});
