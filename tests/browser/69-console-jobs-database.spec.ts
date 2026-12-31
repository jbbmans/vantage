import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, loginAs, OPERATOR } from './fixtures';

/**
 * Jobs, trends and the Database page (ADR-0054): a job started by hand answers its result and heads its history, a job
 * that runs only on its schedule offers no Run now, the homes' trends show the figures their tiles count, the feeds name
 * no EDIPI, and the Database page brings the database together with no restore, import or download and no SQL. Each
 * reads cleanly to assistive technology.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => {
  await ensureSetup(request);
  // The test server runs no schedulers; this registers its jobs, without their timers, once.
  expect((await request.post('/api/__test/jobs')).ok()).toBeTruthy();
});

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const panel = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, level: 2, exact: true }) });

async function openAdmin(page: Page, path: string, heading: string) {
  await page.goto(`/admin/${path}`);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
}

test('a console left open across a release says that a new version is ready, with the button that loads it', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  for (const address of ['/admin/jobs', '/console/G8']) {
    const served = page.waitForResponse('**/api/health');
    await page.goto(address);
    await confirmSudoIfAsked(page);
    await served;
    const notice = page.getByRole('status').filter({ hasText: 'A new version of Vantage is ready.' });
    await expect(notice).toHaveCount(0);
    await page.route('**/api/health', (route) => route.fulfill({ json: { ok: true, client: 'a-later-build' } }));
    // The tab is come back to.
    await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await expect(notice.getByRole('button', { name: 'Reload' })).toBeVisible();
    await page.unroute('**/api/health');
  }
});

test('a job started by hand answers its result and heads its history; one that runs only on its schedule offers no Run now', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'jobs', 'Scheduled jobs');
  const list = panel(page, 'Scheduled jobs');
  const sessions = list.getByRole('listitem').filter({ hasText: 'Session prune' });
  await expect(sessions).toBeVisible();
  // A purge removes records: it runs only on its schedule.
  const purge = list.getByRole('listitem').filter({ hasText: /^Purge/ });
  await expect(purge).toContainText('only on its schedule');
  await expect(purge.getByRole('button', { name: /^Run now/ })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);

  // Read again as it ends, the list may still say that the job runs: the button waits, and the keyboard stays on it.
  await page.route('**/api/platform/jobs', async (route) => {
    const response = await route.fetch(); const body = await response.json() as { jobs: Array<{ name: string; running: boolean }> };
    await route.fulfill({ response, json: { ...body, jobs: body.jobs.map((j) => ({ ...j, running: true })) } });
  });
  const run = sessions.getByRole('button', { name: 'Run now: Session prune' });
  await run.press('Enter');
  await confirmSudoIfAsked(page);
  await expect(sessions.getByText('Running now')).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(run).toBeFocused();
  await expect(sessions.getByRole('status')).toContainText(/Ran in \d+ ms: \d+ expired sessions? removed\./);
  const history = panel(page, 'History: Session prune');
  await expect(history).toBeVisible();
  const first = history.getByRole('row').nth(1);
  await expect(first).toContainText('By hand');
  await expect(first).toContainText(`${OPERATOR.first_name} ${OPERATOR.last_name}`);
  await expect(first).toContainText(/expired sessions? removed/);
  expect(await axe(page)).toEqual([]);

  await page.goto('/admin');
  await confirmSudoIfAsked(page);
  const feed = page.getByRole('list', { name: 'Recent activity' });
  await expect(feed.getByRole('listitem').filter({ hasText: 'Job run' }).first()).toContainText(`${OPERATOR.first_name} ${OPERATOR.last_name}`);
});

test('the Database page brings the database together, runs a task, and offers no restore, import, download or SQL', async ({ page }) => {
  expect((await page.request.post('/api/__test/drills')).ok()).toBeTruthy();
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'database', 'Database');
  for (const name of ['Size', 'Checks', 'Backups and drills', 'Upkeep', 'Database tasks', 'Schema and migrations', 'Schema upgrades']) await expect(panel(page, name), name).toBeVisible();
  await expect(panel(page, 'Size')).toContainText(/MB of the .+ safety threshold/);
  // The test server's database is in memory, which has no upkeep.
  await expect(panel(page, 'Upkeep')).toContainText('This service’s database is in memory, so it has none.');
  await expect(panel(page, 'Backups and drills').getByRole('table', { name: 'Recent restore drills' })).toContainText('nightly.db');
  await expect(page.getByRole('button', { name: /restore|import|download|\bsql\b/i })).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect(await axe(page)).toEqual([]);

  // The size graph's table lists today, its newest row, as the panel reads it.
  const sizeText = (await panel(page, 'Size').innerText()).match(/(\d+(?:\.\d)? [KM]B) of the .+ safety threshold/)?.[1];
  expect(sizeText).toBeTruthy();
  const size = page.getByRole('figure', { name: 'How large was the database each day?' });
  await size.getByRole('tab', { name: 'Table' }).click();
  const today = size.getByRole('table', { name: 'Database size, day by day' }).getByRole('row').nth(1);
  await expect(today).toBeVisible();
  await expect(today.getByRole('cell').last()).toHaveText(sizeText!);

  await page.getByRole('button', { name: 'Run: Check the database for damage' }).click();
  await confirmSudoIfAsked(page);
  await expect(panel(page, 'Database tasks').getByRole('status').filter({ hasText: 'No damage found.' })).toBeVisible();
  // Compacting needs maintenance, which is off.
  await expect(page.getByRole('button', { name: 'Run: Compact the database' })).toBeDisabled();
});

test("each home's trend shows the figure its tiles count, and the feed is the Unit Instance's own", async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto(`/console/${OPERATOR.unit_short_name}`);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: OPERATOR.unit_name, level: 1 })).toBeVisible();
  const trends = page.locator('[data-tile="trends"]');
  await expect(trends.getByRole('heading', { name: 'Trends', level: 2 })).toBeVisible();
  await trends.getByRole('combobox', { name: 'Which figure' }).click();
  await page.getByRole('option', { name: 'Members', exact: true }).click();
  const figure = trends.getByRole('figure', { name: 'How many members did it have each day?' });
  await figure.getByRole('tab', { name: 'Table' }).click();
  const members = (await page.locator('[data-tile="counts"] a').filter({ hasText: 'Members' }).locator('.stat-value').innerText()).trim();
  // Today, the newest row, is the count the tile shows.
  await expect(figure.getByRole('table', { name: 'Members, day by day' }).getByRole('row').nth(1).getByRole('cell')).toHaveText(members);
  await trends.getByRole('tab', { name: '90 days' }).click();
  await expect(figure.getByRole('table', { name: 'Members, day by day' }).getByRole('row')).toHaveCount(91);
  // The feed is the Unit Instance's own trail, newest first: a job started on the service is not in it.
  const activity = page.locator('[data-tile="activity"]');
  await expect(activity.getByRole('heading', { name: 'Recent activity', level: 2 })).toBeVisible();
  await expect(activity.getByRole('link', { name: 'Audit trail' })).toHaveAttribute('href', /\/G8\/audit$/);
  const own = (await (await page.request.get('/api/orgs/G8/activity', { headers: H })).json()).items as Array<{ at: string }>;
  expect(own.length).toBeGreaterThan(0);
  await expect(activity.getByRole('listitem').first().locator('time')).toHaveAttribute('datetime', own[0].at);
  await expect(activity.getByRole('listitem').filter({ hasText: 'Job run' })).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  expect(await axe(page)).toEqual([]);

  await page.goto('/admin');
  await confirmSudoIfAsked(page);
  const service = page.locator('[data-tile="trends"]');
  await expect(service.getByRole('combobox', { name: 'Whose counts' })).toBeVisible();
  await service.getByRole('combobox', { name: 'Which figure' }).click();
  await page.getByRole('option', { name: 'Active Unit Instances' }).click();
  const instances = service.getByRole('figure', { name: 'How many Unit Instances were active each day?' });
  await instances.getByRole('tab', { name: 'Table' }).click();
  const active = (await page.locator('[data-tile="counts"] .stat').filter({ has: page.locator('.stat-label', { hasText: /^Unit Instances$/ }) }).locator('.stat-value').innerText()).trim();
  await expect(instances.getByRole('table', { name: 'Active Unit Instances, day by day' }).getByRole('row').nth(1).getByRole('cell')).toHaveText(active);
  await service.getByRole('combobox', { name: 'Whose counts' }).click();
  await page.getByRole('option', { name: OPERATOR.unit_name }).click();
  await expect(service.getByRole('combobox', { name: 'Which figure' })).toHaveText('Members who signed in');
  await page.waitForLoadState('networkidle');
  expect(await axe(page)).toEqual([]);
});

test('the sign-in trend names its busiest day and never adds the days up, as one person signs in on many', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto(`/console/${OPERATOR.unit_short_name}`);
  await confirmSudoIfAsked(page);
  const trends = page.locator('[data-tile="trends"]');
  await expect(trends.getByRole('combobox', { name: 'Which figure' })).toHaveText('Members who signed in');
  const signedIn = trends.getByRole('figure', { name: 'How many members signed in each day?' });
  // It read "118 from 2 Dec to 31 Dec; the most was 2 Dec, at 5." of a unit with six members.
  await expect(signedIn).toContainText(/The most was \d+ \w+, at \d+/);
  await expect(signedIn).not.toContainText(/\d from \d+ \w+ to \d+ \w+;/);
  // What happened on each day is still added up.
  await trends.getByRole('combobox', { name: 'Which figure' }).click();
  await page.getByRole('option', { name: 'Audit trail entries' }).click();
  await expect(trends.getByRole('figure', { name: 'How many entries did the audit trail gain each day?' })).toContainText(/\d (from|in) \d+ \w+/);
});

test('a day the count did not run is not called a day before the counting began', async ({ page }) => {
  // Three days before the first count, and two days since on which the service did not run: neither has a figure.
  await page.route(/\/api\/orgs\/[^/]+\/trends\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json() as { began: { standing: string }; days: Array<{ day: string; members: number | null }> };
    body.days.forEach((d, i) => { d.members = i < 3 || i === 10 || i === 11 ? null : d.members ?? 6; });
    body.began.standing = body.days[3].day;
    await route.fulfill({ response, json: body });
  });
  await loginAs(page, OPERATOR.username);
  await page.goto(`/console/${OPERATOR.unit_short_name}`);
  await confirmSudoIfAsked(page);
  const trends = page.locator('[data-tile="trends"]');
  await trends.getByRole('combobox', { name: 'Which figure' }).click();
  await page.getByRole('option', { name: 'Members', exact: true }).click();
  const figure = trends.getByRole('figure', { name: 'How many members did it have each day?' });
  // It read "5 days before the counting began are left out of the chart."
  await expect(figure).toContainText('3 days before the counting began and 2 days with no count since are left out of the chart.');
});

test('stopped days at the start of a trend are not called days before the counting began', async ({ page }) => {
  // The same five days without a figure, in a Unit Instance counted since long before these 30 days: the service did
  // not run on any of them. The first three read "before the counting began" once the days before them had left the
  // window, and the day before they read "with no count".
  await page.route(/\/api\/orgs\/[^/]+\/trends\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json() as { began: { standing: string }; days: Array<{ day: string; members: number | null }> };
    body.days.forEach((d, i) => { d.members = i < 3 || i === 10 || i === 11 ? null : d.members ?? 6; });
    body.began.standing = '2026-01-05';
    await route.fulfill({ response, json: body });
  });
  await loginAs(page, OPERATOR.username);
  await page.goto(`/console/${OPERATOR.unit_short_name}`);
  await confirmSudoIfAsked(page);
  const trends = page.locator('[data-tile="trends"]');
  await trends.getByRole('combobox', { name: 'Which figure' }).click();
  await page.getByRole('option', { name: 'Members', exact: true }).click();
  const figure = trends.getByRole('figure', { name: 'How many members did it have each day?' });
  await expect(figure).toContainText('5 days with no count are left out of the chart.');
  await expect(figure).not.toContainText('before the counting began');
  // What happened on a day is kept from another first day: the trail is read back to before the first count.
  await trends.getByRole('combobox', { name: 'Which figure' }).click();
  await page.getByRole('option', { name: 'Audit trail entries' }).click();
  await expect(trends.getByRole('figure', { name: 'How many entries did the audit trail gain each day?' })).not.toContainText('with no count');
});

test('the Jobs and Database pages fit tablet and phone widths without sideways scrolling', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  for (const [w, h] of [[768, 1024], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [path, heading] of [['jobs', 'Scheduled jobs'], ['database', 'Database']]) {
      await openAdmin(page, path, heading);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `/admin/${path} at ${w}px`).toBeLessThanOrEqual(1);
    }
  }
});
