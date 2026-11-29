import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, logout, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * The console homes (ADR-0052): both open and read cleanly to assistive technology; a person arranges, hides and pins
 * tiles and finds them so after a reload, after signing out and after leaving the home mid-save; the figures refresh on their own with background reads;
 * and a refresh the server refuses for step-up pauses the home without opening the prompt, which Resume then opens.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const EMPTY = { order: [], hidden: [], pinned: [] };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const tiles = (page: Page) => page.locator('[data-tile]').evaluateAll((els) => els.map((e) => e.getAttribute('data-tile')));
const saved = (page: Page) => page.waitForResponse((r) => r.url().endsWith('/api/me/prefs') && r.request().method() === 'PUT' && r.ok());

async function openHome(page: Page, path: string, heading: string) {
  await page.goto(path);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
  await expect(page.getByText(/Refreshes every 30 seconds/)).toBeVisible();
}

test('both homes open with their tiles and no serious accessibility violations', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY, consoleHome: EMPTY } });

  await openHome(page, '/admin', 'The service');
  // Health carries its state in its heading.
  await expect(page.getByRole('heading', { name: /^Health (Healthy|Needs attention|Failing)$/, level: 2 })).toBeVisible();
  for (const name of ['Waiting on you', 'Scheduled jobs', 'Audit chain', 'Unit Instances', 'Service', 'Email']) await expect(page.getByRole('heading', { name, level: 2, exact: true })).toBeVisible();
  const g8 = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: OPERATOR.unit_name, level: 3 }) });
  await expect(g8).toContainText('members');
  await expect(g8).toContainText('Storage');
  await expect(g8.getByRole('link', { name: `Operations for ${OPERATOR.unit_name}` })).toHaveAttribute('href', /\/instances\?open=G8$/);
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), '/admin').toEqual([]);
  // In arranging, every control is named for its tile.
  await page.getByRole('button', { name: 'Arrange' }).click();
  await expect(page.getByRole('group', { name: 'Arrange Scheduled jobs' })).toBeVisible();
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), '/admin arranging').toEqual([]);
  // An instance's tile opens its operations.
  await page.getByRole('button', { name: 'Done arranging' }).click();
  await g8.getByRole('link', { name: `Operations for ${OPERATOR.unit_name}` }).click();
  await expect(page.getByRole('dialog', { name: OPERATOR.unit_name })).toBeVisible();

  await openHome(page, '/console/G8', OPERATOR.unit_name);
  for (const name of ['This Unit Instance', 'Waiting on you', 'Your role here', 'Records and the feed']) await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
  // The counts open their sections.
  await page.locator('[data-tile="counts"]').getByRole('link', { name: /Units/ }).click();
  await expect(page.getByRole('heading', { name: 'Units and teams', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'This Unit Instance', level: 2 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), '/console/G8').toEqual([]);
});

test('a person arranges their home, and finds it so after a reload and after signing out', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY } });
  try {
    await openHome(page, '/admin', 'The service');
    const standard = await tiles(page);
    expect(standard.slice(0, 6)).toEqual(['health', 'counts', 'waiting', 'jobs', 'audit', 'instances']);
    await page.getByRole('button', { name: 'Arrange' }).click();

    // What the live region says, in order.
    await page.evaluate(() => {
      const region = document.querySelector('p.sr-only[role="status"]')!;
      const said: string[] = []; (window as unknown as { said: string[] }).said = said;
      new MutationObserver(() => said.push(region.textContent ?? '')).observe(region, { childList: true, characterData: true, subtree: true });
    });
    const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
    // Move: saved at once, said aloud, and focus stays on the control used.
    let save = saved(page);
    await page.getByRole('button', { name: 'Move Scheduled jobs earlier' }).click();
    await save;
    await expect(page.getByRole('status').filter({ hasText: 'Scheduled jobs moved earlier.' })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Move Scheduled jobs earlier' })).toBeFocused();
    // The same words twice are said twice; then back, with focus on whichever control was used.
    save = saved(page);
    await page.getByRole('button', { name: 'Move Scheduled jobs earlier' }).click();
    await expect(page.getByRole('button', { name: 'Move Scheduled jobs earlier' })).toBeFocused();
    await save;
    await expect.poll(said).toEqual(['Scheduled jobs moved earlier.', '', 'Scheduled jobs moved earlier.']);
    save = saved(page);
    await page.getByRole('button', { name: 'Move Scheduled jobs later' }).click();
    await expect(page.getByRole('button', { name: 'Move Scheduled jobs later' })).toBeFocused();
    await save;
    await expect(page.getByRole('status').filter({ hasText: 'Scheduled jobs moved later.' })).toBeAttached();
    // Changes made while one is being saved wait as one save of the newest layout, and each is said once saved.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const puts: string[] = [];
    const onRequest = (r: { url(): string; method(): string }) => { if (r.url().endsWith('/api/me/prefs') && r.method() === 'PUT') puts.push(r.url()); };
    page.on('request', onRequest);
    await page.route('**/api/me/prefs', async (route) => { if (route.request().method() === 'PUT') await held; await route.fallback(); });
    const ways = ['later', 'earlier', 'later', 'earlier'] as const;
    for (const way of ways) {
      await page.getByRole('button', { name: `Move Scheduled jobs ${way}` }).click();
      await expect(page.getByRole('button', { name: `Move Scheduled jobs ${way}` })).toBeFocused();
    }
    expect(puts, 'the first is still being saved; the rest wait').toHaveLength(1);
    const before = (await said()).length;
    release();
    await expect.poll(async () => (await said()).slice(before), 'said once, all four').toEqual(['', ways.map((way) => `Scheduled jobs moved ${way}.`).join(' ')]);
    expect(puts, 'the three that waited went as one').toHaveLength(2);
    await page.unroute('**/api/me/prefs');
    page.off('request', onRequest);
    // A save refused after another was kept: the alert alone says which was kept and which was undone.
    let releaseFirst = () => {};
    const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let n = 0;
    await page.route('**/api/me/prefs', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      if (++n === 1) { await first; return route.fallback(); }
      return route.fulfill({ status: 500, json: { error: 'Something went wrong.' } });
    });
    await page.getByRole('button', { name: 'Move Scheduled jobs later' }).click();
    await page.getByRole('button', { name: 'Move Scheduled jobs earlier' }).click();
    const quiet = (await said()).length;
    releaseFirst();
    await expect(page.getByRole('alert')).toContainText('Saved: Scheduled jobs moved later. Could not save moving Scheduled jobs earlier, so that is undone.');
    await expect(page.getByRole('button', { name: 'Move Scheduled jobs earlier' }), 'focus back on the control used').toBeFocused();
    expect((await said()).slice(quiet), 'said in the alert alone').toEqual([]);
    await page.unroute('**/api/me/prefs');
    save = saved(page);
    await page.getByRole('button', { name: 'Move Scheduled jobs earlier' }).click();
    await save;
    await expect(page.getByRole('alert')).toHaveCount(0);
    // Hide, and the hidden tile is listed to show again; showing it puts focus back on its controls.
    save = saved(page);
    await page.getByRole('button', { name: 'Hide Email' }).click();
    await save;
    await page.getByRole('button', { name: 'Show Email' }).click();
    await expect(page.getByRole('button', { name: 'Hide Email' })).toBeFocused();
    save = saved(page);
    await page.getByRole('button', { name: 'Hide Email' }).click();
    await save;
    await expect(page.getByRole('button', { name: 'Show Email' })).toBeVisible();
    // A change the account refuses is undone and said so, where it can be seen, with focus back on the control used.
    const refuseOnce = () => page.route('**/api/me/prefs', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: 'Something went wrong.' } }) : route.continue()), { times: 1 });
    await refuseOnce();
    await page.getByRole('button', { name: 'Hide Service' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Could not save that change, so your home is as it was.' })).toBeVisible();
    await expect(page.locator('[data-tile="service"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show Service' })).toHaveCount(0);
    await refuseOnce();
    await page.getByRole('button', { name: `Pin ${OPERATOR.unit_name} to the top` }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Could not save that change' })).toBeVisible();
    await expect(page.getByRole('heading', { name: OPERATOR.unit_name, level: 2 })).toHaveCount(0);
    await expect(page.getByRole('button', { name: `Pin ${OPERATOR.unit_name} to the top` }), 'focus back on Pin, in the Unit Instances tile').toBeFocused();
    // Pin one Unit Instance to the top: its own tile, out of the Unit Instances tile, and focus on its Unpin.
    save = saved(page);
    await page.getByRole('button', { name: `Pin ${OPERATOR.unit_name} to the top` }).click();
    await expect(page.getByRole('button', { name: `Unpin ${OPERATOR.unit_name}` })).toBeFocused();
    await save;
    const arranged = ['instance:G8', 'health', 'counts', 'jobs', 'waiting', 'audit', 'instances', 'service'];
    await expect.poll(() => tiles(page)).toEqual(expect.arrayContaining(arranged));
    expect((await tiles(page)).slice(0, arranged.length)).toEqual(arranged);
    expect(await tiles(page)).not.toContain('email');
    await expect(page.getByRole('heading', { name: OPERATOR.unit_name, level: 2 })).toBeVisible();

    await page.reload();
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: OPERATOR.unit_name, level: 2 })).toBeVisible();
    expect((await tiles(page)).slice(0, arranged.length), 'after a reload').toEqual(arranged);

    await logout(page);
    await loginAs(page, OPERATOR.username);
    await openHome(page, '/admin', 'The service');
    expect((await tiles(page)).slice(0, arranged.length), 'after signing out and in').toEqual(arranged);
    expect(await tiles(page)).not.toContain('email');

    // The standard layout comes back in one step.
    await page.getByRole('button', { name: 'Arrange' }).click();
    save = saved(page);
    await page.getByRole('button', { name: 'Standard layout' }).click();
    await save;
    expect(await tiles(page)).toEqual(standard);
  } finally {
    await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY } });
  }
});

test('a change made while a save is under way holds when the home is left and opened again', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY } });
  try {
    await openHome(page, '/admin', 'The service');
    await page.getByRole('button', { name: 'Arrange' }).click();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/me/prefs', async (route) => { if (route.request().method() === 'PUT') await held; await route.fallback(); });
    await page.getByRole('button', { name: 'Move Scheduled jobs earlier' }).click();
    await page.getByRole('button', { name: 'Hide Email' }).click();
    // Away to one Unit Instance's operations and back while the first is still being saved.
    await page.getByRole('button', { name: 'Done arranging' }).click();
    await page.getByRole('link', { name: `Operations for ${OPERATOR.unit_name}` }).click();
    await expect(page.getByRole('dialog', { name: OPERATOR.unit_name })).toBeVisible();
    await page.goBack();
    await confirmSudoIfAsked(page);
    await expect(page.getByText(/Refreshes every 30 seconds/)).toBeVisible();
    expect((await tiles(page)).slice(0, 4), 'the layout being saved').toEqual(['health', 'counts', 'jobs', 'waiting']);
    expect(await tiles(page)).not.toContain('email');
    // A change made now waits behind them, and all three are said once saved.
    await page.getByRole('button', { name: 'Arrange' }).click();
    await page.getByRole('button', { name: 'Move Scheduled jobs earlier' }).click();
    release();
    await expect(page.getByRole('status').filter({ hasText: 'Scheduled jobs moved earlier. Email hidden. Show it again under Hidden tiles. Scheduled jobs moved earlier.' })).toBeAttached();
    await page.unroute('**/api/me/prefs');
    await page.reload();
    await confirmSudoIfAsked(page);
    await expect(page.getByText(/Refreshes every 30 seconds/)).toBeVisible();
    expect((await tiles(page)).slice(0, 4), 'all three saved to the account').toEqual(['health', 'jobs', 'counts', 'waiting']);
    expect(await tiles(page)).not.toContain('email');
  } finally {
    await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY } });
  }
});

test('a save refused while the home is closed is shown when it opens again', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY } });
  try {
    await openHome(page, '/admin', 'The service');
    await page.getByRole('button', { name: 'Arrange' }).click();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/me/prefs', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      await held;
      return route.fulfill({ status: 500, json: { error: 'Something went wrong.' } });
    });
    await page.getByRole('button', { name: 'Hide Email' }).click();
    await page.getByRole('button', { name: 'Done arranging' }).click();
    await page.getByRole('link', { name: `Operations for ${OPERATOR.unit_name}` }).click();
    await expect(page.getByRole('dialog', { name: OPERATOR.unit_name })).toBeVisible();
    // Refused while no home is on the page: the account is read again once the refusal is handled, then a moment more.
    const refused = page.waitForResponse((r) => r.url().endsWith('/api/me/prefs') && r.request().method() === 'PUT' && r.status() === 500);
    const reread = page.waitForResponse((r) => r.url().endsWith('/api/me') && r.request().method() === 'GET');
    release();
    await refused;
    await (await reread).finished();
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await page.unroute('**/api/me/prefs');
    await page.goBack();
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('alert')).toContainText('Could not save that change, so your home is as it was.');
    expect(await tiles(page), 'the change is undone').toContain('email');
  } finally {
    await page.request.put('/api/me/prefs', { headers: H, data: { adminHome: EMPTY } });
  }
});

test('a home that could not open says so, and Retry opens it with focus on its controls', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.route('**/api/platform/home', (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong.' } }), { times: 1 });
  await page.goto('/admin');
  await confirmSudoIfAsked(page);
  await expect(page.getByText('Could not load')).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByText(/Refreshes every 30 seconds/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Arrange' })).toBeFocused();
});

test('the figures refresh on their own, as background reads, without a reload', async ({ page, request }) => {
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  await openHome(page, '/console/G8', OPERATOR.unit_name);
  const members = page.locator('[data-tile="counts"] a').filter({ hasText: 'Members' }).locator('.stat-value');
  const before = Number(await members.textContent());

  // Someone joins while the page sits open.
  const username = unique('homejoin');
  const registered = await request.post('/api/auth/register', { headers: H, data: { username, password: PASSWORD, first_name: 'Home', last_name: 'Joiner', rank_id: 'LCpl' } });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  await joinUnit(page.request, request);

  const refresh = page.waitForRequest((r) => r.url().endsWith('/api/orgs/G8/home') && r.headers()['x-vantage-background'] === '1');
  await page.clock.fastForward(31_000);
  await refresh;
  await expect(members).toHaveText(String(before + 1));
  await expect(page.getByRole('dialog', { name: 'Confirm it is you' })).toHaveCount(0);
});

test('a refresh refused for step-up pauses the home without the prompt, and Resume asks', async ({ page }) => {
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  // The server refuses the refresh as it would once the ten minutes pass, and the next read the person makes once.
  let askNext = false;
  await page.route('**/api/platform/home', async (route) => {
    const background = route.request().headers()['x-vantage-background'] === '1';
    if (background || askNext) { askNext = false; return route.fulfill({ status: 403, json: { error: 'Confirm it is you to continue.', code: 'sudo_required' } }); }
    return route.continue();
  });
  await openHome(page, '/admin', 'The service');

  await page.clock.fastForward(31_000);
  const status = page.getByRole('status').filter({ hasText: 'Confirm it is you to keep these figures current.' });
  await expect(status).toBeVisible();
  await expect(status.getByText('Paused')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Confirm it is you' }), 'a refresh never opens the prompt').toHaveCount(0);
  // Paused: no more refreshes while it waits.
  let reads = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/platform/home')) reads += 1; });
  await page.clock.fastForward(61_000);
  expect(reads).toBe(0);

  // Resume is the person's own read: it asks, and once they confirm the home is current again.
  askNext = true;
  await status.getByRole('button', { name: 'Resume' }).click();
  const sudo = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(sudo).toBeVisible();
  await sudo.getByLabel('Current password').fill(PASSWORD);
  await sudo.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText(/Refreshes every 30 seconds/)).toBeVisible();
  await expect(status).toHaveCount(0);
  // Resume is gone: focus goes to the home's own controls.
  await expect(page.getByRole('button', { name: 'Arrange' })).toBeFocused();
});
