import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, loginAs, logout, registerAs, unique, OPERATOR } from './fixtures';

/**
 * The Vantage Administrator console's operations pages (ADR-0011): each opens and reads cleanly to assistive
 * technology, maintenance is started with a reason and ended from the console, and the audit trail filters on the server.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);

async function openAdmin(page: Page, path: string, heading: string) {
  await page.goto(`/admin/${path}`);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
}

test('the operations pages open for Vantage staff and have no serious accessibility violations', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const pages: Array<[string, string, string]> = [
    ['operations', 'Operations', 'Health'],
    ['sign-in', 'Sign-in health', 'Sign-in checks'],
    ['flags', 'Feature flags', 'Switched here'],
    ['maintenance', 'Maintenance', 'Maintenance mode'],
    ['audit', 'Platform audit trail', ''],
    ['', 'The service', 'Health'],
  ];
  for (const [path, heading, panel] of pages) {
    await openAdmin(page, path, heading);
    if (panel) await expect(page.getByRole('heading', { name: new RegExp(`^${panel}`) }).first()).toBeVisible();
    const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
    expect(serious(results.violations), `/admin/${path}`).toEqual([]);
  }
  await openAdmin(page, 'operations', 'Operations');
  await expect(page.getByRole('heading', { name: 'Scheduled jobs' })).toBeVisible();
  await page.getByRole('link', { name: 'Open the Database page' }).click();
  await expect(page.getByRole('heading', { name: 'Database', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Schema and migrations' })).toBeVisible();
  // The newest migrations are listed by name, whichever they are.
  await expect(page.getByText(/This build needs schema \d+; the database is at \d+/)).toBeVisible();
  await expect(page.getByRole('cell', { name: /^0\d\d_[a-z_]+$/ }).first()).toBeVisible();
});

test('maintenance is started with a reason, stops everyone else with its message, and is ended from the console', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const marineName = unique('waiting');
  const marine = await browser.newContext();
  const marinePage = await marine.newPage();
  await registerAs(marinePage, marineName);
  await loginAs(page, OPERATOR.username);
  try {
    await openAdmin(page, 'maintenance', 'Maintenance');
    const start = page.getByRole('button', { name: 'Start maintenance' });
    await expect(start, 'a reason comes first').toBeDisabled();
    await page.getByLabel('Why').fill('Restoring the database from the nightly backup');
    await page.getByLabel('What everyone else is told').fill('Vantage is being restored');
    await start.click();
    const confirm = page.getByRole('dialog', { name: 'Close Vantage to everyone but Vantage staff?' });
    await expect(confirm).toContainText('Restoring the database from the nightly backup');
    await confirm.getByRole('button', { name: 'Start maintenance' }).click();
    const banner = page.getByRole('status').filter({ hasText: 'Maintenance is on since' });
    await expect(banner, 'every page of the console says so').toBeVisible();
    await expect(page.getByText('Vantage is being restored. Try again shortly.')).toBeVisible();

    const refused = await marinePage.request.get('/api/records/activities');
    expect(refused.status()).toBe(503);
    expect((await refused.json()).error).toBe('Vantage is being restored. Try again shortly.');
    await logout(marinePage);
    await marinePage.goto('/login');
    await expect(marinePage.getByText('Vantage is being restored. Try again shortly. Only Vantage staff can sign in right now.')).toBeVisible();

    await page.getByRole('link', { name: 'Database page', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Database', level: 1 })).toBeVisible();
    await expect(banner).toBeVisible();
    await page.getByRole('button', { name: 'Run: Check the database for damage' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'No damage found.' })).toBeVisible();

    await openAdmin(page, 'maintenance', 'Maintenance');
    await page.getByRole('button', { name: 'End maintenance' }).click();
    const end = page.getByRole('dialog', { name: 'End maintenance and open Vantage again?' });
    await end.getByLabel('Note').fill('Restore verified');
    await end.getByRole('button', { name: 'End maintenance' }).click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByRole('cell', { name: 'Ended maintenance' }).first()).toBeVisible();
  } finally {
    // Whatever happened above, the service is open again for the specs that follow.
    await page.request.post('/api/platform/maintenance', { headers: H, data: { enabled: false } });
    await marine.close();
  }
});

test('the platform audit trail filters on the server and downloads what it shows', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'audit', 'Platform audit trail');
  await expect(page.getByText(/Chain intact/)).toBeVisible();
  await page.getByLabel('Search').fill('login');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText(/shown, filtered/)).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Login' }).first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^vantage-platform-audit-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('the platform audit trail filters by category from the keyboard, and each entry names its category', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'audit', 'Platform audit trail');
  await expect(page.getByRole('columnheader', { name: 'Action and category' })).toBeVisible();
  // The select is labelled and works without a pointer (ADR-0013).
  const category = page.getByRole('combobox', { name: 'Category' });
  await expect(category).toHaveText('All');
  await category.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'User activity' }).focus();
  await page.keyboard.press('Enter');
  await expect(category).toHaveText('User activity');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText(/shown, filtered/)).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toContainText('User activity');
  for (const text of await rows.allInnerTexts()) expect(text).toContain('User activity');
  const results = await new AxeBuilder({ page }).analyze();
  expect(serious(results.violations)).toEqual([]);
});

test('the operations pages fit tablet and phone widths without sideways scrolling', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  for (const [w, h] of [[768, 1024], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [path, heading] of [['operations', 'Operations'], ['sign-in', 'Sign-in health'], ['flags', 'Feature flags'], ['maintenance', 'Maintenance'], ['audit', 'Platform audit trail']]) {
      await openAdmin(page, path, heading);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `/admin/${path} at ${w}px`).toBeLessThanOrEqual(1);
      // The trail is wider than a phone: its columns scroll inside a named region the keyboard reaches.
      if (path === 'audit' && w === 390) {
        const region = page.getByRole('region', { name: 'Audit entries, newest first' });
        await region.focus();
        await expect(region).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
        expect(serious(results.violations), `/admin/audit at ${w}px`).toEqual([]);
      }
    }
  }
});

/** Pages of `size` entries instead of 200, so a test needs only a few entries to page back. */
async function smallPages(page: Page, size: number) {
  await page.route(/\/api\/platform\/audit\?/, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('limit', String(size));
    return route.continue({ url: url.toString() });
  });
}

/** Entries for a trail to page through, whichever spec runs first: each check of an anchor writes one. */
async function fillTrail(page: Page, entries: number) {
  for (let i = 0; i < entries; i += 1) {
    const checked = await page.request.post('/api/platform/integrity/verify', { headers: H, data: { seq: 1, entry_hash: 'e'.repeat(64) } });
    expect(checked.ok(), await checked.text()).toBeTruthy();
  }
}

test('pages read back stay when the window regains focus; focus moves to the first older entry (AUD-9)', async ({ page }) => {
  await page.clock.install();
  await smallPages(page, 4);
  await loginAs(page, OPERATOR.username);
  await fillTrail(page, 8);
  await openAdmin(page, 'audit', 'Platform audit trail');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(4);
  // The rows are drawn some time after the answer. A look for the first of them one frame later may come before that; here
  // it would come at once, so a page that looks only then never finds it.
  await page.evaluate(() => { window.requestAnimationFrame = (look) => { look(performance.now()); return 0; }; });
  await page.getByRole('button', { name: 'Load older' }).click();
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(4), 'focus is on the first entry the page added').toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: '8 shown, newest first' })).toBeVisible();

  let reads = 0;
  page.on('request', (r) => { if (/\/api\/platform\/audit\?/.test(r.url())) reads += 1; });
  // Past the point where a read would have gone stale, the reader comes back to the window.
  await page.clock.fastForward('01:05');
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(500);
  expect(reads, 'coming back to the window reads nothing').toBe(0);
  await expect(rows).toHaveCount(8);

  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
  await expect(rows).toHaveCount(8);
});

test('older entries that arrive after the reader has gone on to a filter leave the focus there', async ({ page }) => {
  await smallPages(page, 4);
  await loginAs(page, OPERATOR.username);
  await fillTrail(page, 8);
  await openAdmin(page, 'audit', 'Platform audit trail');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(4);
  let release = () => {};
  await page.route(/\/api\/platform\/audit\?.*before=/, async (route) => { await new Promise<void>((go) => { release = go; }); await route.fallback(); });
  const asked = page.waitForRequest(/\/api\/platform\/audit\?.*before=/);
  await page.getByRole('button', { name: 'Load older' }).click();
  await asked;
  const from = page.getByLabel('From (UTC)');
  await from.focus();
  release();
  await expect(rows).toHaveCount(8);
  await page.waitForTimeout(200);
  await expect(from).toBeFocused();
});

test('a backwards date range is said at its field, the count is announced, and a long detail is shown whole (AUD-12)', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // An entry with a long detail: an anchor check names the hash it was given.
  const checked = await page.request.post('/api/platform/integrity/verify', { headers: H, data: { seq: 1, entry_hash: 'e'.repeat(64) } });
  expect(checked.ok(), await checked.text()).toBeTruthy();
  await openAdmin(page, 'audit', 'Platform audit trail');
  const from = page.getByLabel('From (UTC)');
  await from.fill('2026-03-10');
  await page.getByLabel('To (UTC)').fill('2026-03-01');
  await page.getByRole('button', { name: 'Apply' }).click();
  const to = page.getByLabel('To (UTC)');
  await expect(to).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert').filter({ hasText: 'On or after the first day.' })).toBeVisible();
  await expect(page.getByText(/shown, filtered/), 'nothing was sent').toHaveCount(0);

  // A window around today, inside the span every range keeps (ADR-0038).
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  await from.fill(day(-30));
  await to.fill(day(1));
  await expect(to).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Search').fill('anchor');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('status').filter({ hasText: /shown, filtered/ })).toBeVisible();
  const detail = page.getByRole('cell', { name: new RegExp(`hash ${'e'.repeat(64)}`) }).first();
  await expect(detail).toBeVisible();
  expect(await detail.evaluate((el) => [getComputedStyle(el).textOverflow, getComputedStyle(el).whiteSpace])).toEqual(['clip', 'normal']);
  const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
  expect(serious(results.violations)).toEqual([]);
});

test('the platform trail says it could not load rather than showing an empty trail', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.route(/\/api\/platform\/audit\?/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Database is locked' }) }));
  await openAdmin(page, 'audit', 'Platform audit trail');
  await expect(page.getByRole('alert').filter({ hasText: 'The audit trail could not load' })).toBeVisible();
  await expect(page.getByText('Nothing matches')).toHaveCount(0);
});

test('a console page whose first read fails says so with Retry, and reads again when asked', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const failed = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Database is locked' }) };
  // Each page's own read, by path; the headings, menus and histories around it answer as usual.
  const reads = /\/api\/(?:platform\/(?:overview|staff|access|holds|ai|brand)|orgs\/G8\/(?:overview|modules|today-layout|brand))(?:\?|$)/;
  await openAdmin(page, 'operations', 'Operations');
  await page.route(reads, (route) => (route.request().method() === 'GET' ? route.fulfill(failed) : route.continue()));
  const main = page.getByRole('main');
  const retry = main.getByRole('button', { name: 'Retry' });
  const pages = [
    ...['staff', 'access', 'holds', 'settings', 'branding', 'modules', 'today', 'ai', 'metrics'].map((path) => `/admin/${path}`),
    ...['settings', 'branding', 'modules', 'today'].map((path) => `/console/G8/${path}`),
  ];
  for (const path of pages) {
    await page.goto(path);
    await expect(retry, path).toBeVisible();
    await expect(main.getByText('Database is locked'), path).toBeVisible();
  }
  await page.goto('/admin/staff');
  await expect(retry).toBeVisible();
  await page.unroute(reads);
  await retry.click();
  await expect(main.getByText('People who run the service.', { exact: false })).toBeVisible();
  await expect(retry).toHaveCount(0);
});

/** Two invented Unit Instances with no Lead Unit Manager, in place of the list: the other specs share the real one. */
async function twoUnitInstances(page: Page) {
  await page.route('**/api/platform/orgs', async (route) => {
    const answer = await (await route.fetch()).json() as { organizations: Array<Record<string, unknown>> };
    const [first] = answer.organizations;
    const made = ['Example Command', 'Sample Command'].map((name, i) => ({ ...first, id: `EX${i}`, slug: `ex${i}`, name, short_name: null, status: 'active', higher_command_id: null, owners: [] }));
    await route.fulfill({ json: { ...answer, organizations: made } });
  });
}

test('closing a Unit Instance’s dialog lets go of what was chosen, so the next one opens empty', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await twoUnitInstances(page);
  await openAdmin(page, 'orgs', 'Unit Instances');
  const row = (name: string) => page.getByRole('row').filter({ hasText: name });
  const closes: Array<(name: string) => Promise<void>> = [
    (name) => page.getByRole('dialog', { name }).getByRole('button', { name: 'Cancel' }).click(),
    () => page.keyboard.press('Escape'),
  ];
  for (const close of closes) {
    await row('Example Command').getByRole('button', { name: 'Name Lead Unit Manager' }).click();
    let naming = page.getByRole('dialog', { name: 'Name a Lead Unit Manager for Example Command' });
    await naming.getByPlaceholder('Search accounts…').fill(OPERATOR.username);
    await naming.getByRole('button', { name: new RegExp(`@${OPERATOR.username}`) }).click();
    await expect(naming.getByRole('button', { name: 'Name Lead Unit Manager' })).toBeEnabled();
    await close('Name a Lead Unit Manager for Example Command');
    await expect(naming).toBeHidden();
    await row('Sample Command').getByRole('button', { name: 'Name Lead Unit Manager' }).click();
    naming = page.getByRole('dialog', { name: 'Name a Lead Unit Manager for Sample Command' });
    await expect(naming.getByPlaceholder('Search accounts…')).toHaveValue('');
    await expect(naming.getByRole('button', { name: 'Name Lead Unit Manager' })).toBeDisabled();
    await page.keyboard.press('Escape');

    await row('Example Command').getByRole('button', { name: 'Ask for access' }).click();
    let asking = page.getByRole('dialog', { name: 'Ask to look at Example Command' });
    await asking.getByLabel('Why').fill('Ticket 1042: the total does not match.');
    await asking.getByRole('combobox', { name: 'For' }).click();
    await page.getByRole('option', { name: '8 hours' }).click();
    await close('Ask to look at Example Command');
    await expect(asking).toBeHidden();
    await row('Sample Command').getByRole('button', { name: 'Ask for access' }).click();
    asking = page.getByRole('dialog', { name: 'Ask to look at Sample Command' });
    await expect(asking.getByLabel('Why')).toHaveValue('');
    await expect(asking.getByRole('combobox', { name: 'For' })).toHaveText('4 hours');
    await expect(asking.getByRole('button', { name: 'Ask' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(asking).toBeHidden();
  }
});

test('Suspend shows it is working and takes no second press', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await twoUnitInstances(page);
  await openAdmin(page, 'orgs', 'Unit Instances');
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/platform/orgs/EX0/status', async (route) => { sent += 1; await held; await route.fulfill({ json: { ok: true } }); });
  await page.getByRole('row').filter({ hasText: 'Example Command' }).getByRole('button', { name: 'Suspend' }).click();
  const dialog = page.getByRole('dialog', { name: 'Suspend Example Command?' });
  await dialog.getByLabel('Reason').fill('The command is moving to another service.');
  const suspend = dialog.getByRole('button', { name: 'Suspend' });
  await suspend.click();
  await expect(suspend).toHaveAttribute('aria-busy', 'true');
  // The busy button says it is unavailable, which an ordinary click would wait out: this one presses it regardless.
  await suspend.click({ force: true });
  release();
  await expect(dialog).toBeHidden();
  expect(sent, 'the second press sends nothing').toBe(1);
});

test('releasing a platform hold asks first, and says what it covers and what follows', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'holds', 'Platform legal holds');
  const reason = `IG inquiry ${unique('')}`;
  const placed = await page.request.post('/api/platform/holds', { headers: H, data: { scope: 'record_type', record_type: 'awards', reason } });
  expect(placed.ok(), await placed.text()).toBeTruthy();
  await page.reload();
  const line = page.getByRole('listitem').filter({ hasText: reason });
  const ask = page.getByRole('dialog', { name: 'Release this hold?' });
  let released = 0;
  page.on('request', (r) => { if (r.method() === 'DELETE' && r.url().includes('/api/platform/holds/')) released += 1; });

  await line.getByRole('button', { name: 'Release' }).click();
  await expect(ask).toContainText('Awards, everywhere');
  await expect(ask).toContainText(reason);
  await expect(ask).toContainText('unless another hold covers them');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(line).toBeVisible();
  expect(released, 'nothing is released until it is confirmed').toBe(0);

  await line.getByRole('button', { name: 'Release' }).click();
  await ask.getByRole('button', { name: 'Release' }).click();
  await expect(page.getByText('Hold released.')).toBeVisible();
  await expect(line).toHaveCount(0);
});

test('a new Unit Instance and a new member of staff start from an empty form after a cancel', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'orgs', 'Unit Instances');
  const start = page.getByRole('button', { name: 'New Unit Instance' });
  const dialog = page.getByRole('dialog', { name: 'New Unit Instance' });
  await start.click();
  await dialog.getByLabel('Name', { exact: true }).fill('Example Command nobody made');
  await dialog.getByLabel('Short name').fill('NONE');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await start.click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Short name')).toHaveValue('');
  await page.keyboard.press('Escape');

  await openAdmin(page, 'staff', 'Vantage staff');
  const add = page.getByRole('dialog', { name: 'Add Vantage staff' });
  const send = add.getByRole('button', { name: 'Add', exact: true });
  await page.getByRole('main').getByRole('button', { name: 'Add', exact: true }).click();
  await add.getByPlaceholder('Search accounts…').fill(OPERATOR.username);
  await add.getByRole('button', { name: new RegExp(`@${OPERATOR.username}`) }).click();
  await expect(send).toBeEnabled();
  await add.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(send, 'the person chosen before is not still there to add').toBeDisabled();
});

test('a platform hold over one person names them, in the list and before it is released', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const theirs = await browser.newContext();
  const held = [];
  for (const rank_id of ['SSgt', 'Cpl']) {
    const marine = await theirs.newPage();
    const username = unique('held');
    await registerAs(marine, username, { rank_id });
    const { user } = await (await marine.request.get('/api/me')).json() as { user: { id: string; first_name: string; last_name: string } };
    const reason = `IG inquiry ${unique('')}`;
    const placed = await page.request.post('/api/platform/holds', { headers: H, data: { scope: 'user', subject_id: user.id, reason } });
    expect(placed.ok(), await placed.text()).toBeTruthy();
    held.push({ id: (await placed.json() as { id: string }).id, reason, name: `${rank_id} ${user.first_name} ${user.last_name}, everywhere` });
  }
  await theirs.close();
  await openAdmin(page, 'holds', 'Platform legal holds');
  for (const { reason, name } of held) await expect(page.getByRole('listitem').filter({ hasText: reason })).toContainText(name);
  await page.getByRole('listitem').filter({ hasText: held[0].reason }).getByRole('button', { name: 'Release' }).click();
  await expect(page.getByRole('dialog', { name: 'Release this hold?' })).toContainText(held[0].name);
  for (const { id } of held) await page.request.delete(`/api/platform/holds/${id}`, { headers: H });
});

test('the Unit Managers of a Unit Instance are said not to have loaded, never to be nobody', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await twoUnitInstances(page);
  await openAdmin(page, 'orgs', 'Unit Instances');
  let down = true;
  await page.route(/\/api\/platform\/orgs\/[^/?]+$/, (route) => (down ? route.fulfill({ status: 500, json: { error: 'The service is restarting.' } }) : route.fulfill({ json: { roles: [] } })));
  await page.getByRole('row').filter({ hasText: 'Example Command' }).getByRole('button', { name: 'Unit Managers' }).click();
  const dialog = page.getByRole('dialog', { name: 'Unit Managers of Example Command' });
  await expect(dialog.getByText('Could not load')).toBeVisible();
  await expect(dialog.getByText('The service is restarting.')).toBeVisible();
  await expect(dialog.getByText('No Lead Unit Manager or Unit Manager.')).toHaveCount(0);
  down = false;
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByText('No Lead Unit Manager or Unit Manager.'), 'said once the read has found none').toBeVisible();
  await expect(dialog.getByText('Could not load')).toHaveCount(0);
});

test('the Usage page asks for the password once its confirmation has run out, as the other pages here do', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'usage', 'Usage');
  await expect(page.getByLabel('Period')).toBeVisible();
  const me = await (await page.request.get('/api/me')).json() as { user: { id: string } };
  expect((await page.request.post(`/api/__test/end-step-up?user=${me.user.id}`)).ok()).toBeTruthy();
  // Another period is a new read. It said only "Confirm your password to continue.", with Retry and nowhere to confirm.
  await page.getByLabel('Period').click();
  await page.getByRole('option', { name: 'Last 7 days' }).click();
  const sudo = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(sudo).toBeVisible();
  await confirmSudoIfAsked(page);
  await expect(page.getByLabel('Period')).toBeVisible();
  await expect(page.getByText('Could not read usage')).toHaveCount(0);
});

test('the Email page names the settings the start accepts where mail leaves only through the enterprise relay', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // The test server is not on MCEN: the read is answered as an MCEN deployment with email off answers it.
  await page.route('**/api/platform/email', async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), provider: 'none', relayOnly: true } });
  });
  await openAdmin(page, 'email', 'Email');
  await expect(page.getByRole('heading', { name: 'Send through the enterprise relay' })).toBeVisible();
  await expect(page.getByText('VANTAGE_EMAIL_PROVIDER=smtp')).toBeVisible();
  await expect(page.getByText('VANTAGE_EMAIL_ALLOWED_DOMAINS')).toBeVisible();
  // It told an administrator to set a provider that an MCEN start refuses.
  await expect(page.getByText('VANTAGE_EMAIL_PROVIDER=direct')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Send from your own domain' })).toHaveCount(0);

  // The Overview points to what this tab shows there. Its Email card still said "The Email tab shows how to send from
  // your own domain with no email service", which the tab does not show on MCEN and the start refuses.
  await page.route('**/api/platform/home', async (route) => {
    const answer = await route.fetch();
    const home = await answer.json();
    await route.fulfill({ response: answer, json: { ...home, overview: { ...home.overview, email: { ...home.overview.email, enabled: false }, deployment: { ...home.overview.deployment, profile: 'mcen' } } } });
  });
  await openAdmin(page, '', 'The service');
  await expect(page.getByText('The Email tab shows what to set to send through the enterprise relay.')).toBeVisible();
  await expect(page.getByText('your own domain')).toHaveCount(0);
});

test('where Vantage may deliver its own mail, the Overview still points to sending from your own domain', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.route('**/api/platform/home', async (route) => {
    const answer = await route.fetch();
    const home = await answer.json();
    await route.fulfill({ response: answer, json: { ...home, overview: { ...home.overview, email: { ...home.overview.email, enabled: false } } } });
  });
  await openAdmin(page, '', 'The service');
  await expect(page.getByText('The Email tab shows how to send from your own domain with no email service.')).toBeVisible();
});
