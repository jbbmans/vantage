import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, loginAs, quickLog, unique, OPERATOR } from './fixtures';

/**
 * Unified analytics (ADR-0028). The Unit dashboard answers questions about the unit's casework, duty, training
 * and personnel. Every chart is headed by its question, switches to a table of the same figures, prints with that table,
 * and opens the records behind each bar, by pointer or keyboard. It reads cleanly to assistive technology in both
 * themes and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};
const theme = (page: Page, t: 'light' | 'dark') => page.evaluate((x) => document.documentElement.setAttribute('data-theme', x), t);

test('casework: each figure answers a question, opens the cases it counts, and has a table that prints', async ({ page }) => {
  test.setTimeout(120_000);
  const title = `Analytics check ${unique('')}`;
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title } });
  expect(made.ok(), await made.text()).toBeTruthy();

  await page.goto('/team/dashboard?unit=G8');
  await expect(page.getByRole('tab', { name: 'Output', selected: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Documents' }).click();
  await expect(page).toHaveURL(/show=work/);
  await expect(page.getByRole('link', { name: 'Print or file' })).toHaveAttribute('href', /type=financial/);
  // The window is in the address, and "Print or file" carries it, so the printed report covers what is on screen.
  await page.getByRole('combobox', { name: 'Window' }).click();
  await page.getByRole('option', { name: 'Last year' }).click();
  await expect(page).toHaveURL(/days=365/);
  const href = await page.getByRole('link', { name: 'Print or file' }).getAttribute('href');
  const carried = new URL(href!, 'http://x').searchParams;
  expect(carried.get('from'), 'from a year ago').toBe(await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 364); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }));
  expect(carried.get('to')).toBeTruthy();
  const aging = page.getByRole('figure', { name: 'How long have the open documents been open?' });
  await expect(aging).toBeVisible();
  await expect(page.getByRole('figure', { name: 'Are documents being closed as fast as they arrive?' })).toBeVisible();

  // A headline figure is a button with a visible focus ring, and opens the cases behind it; each case opens.
  const openNow = page.getByRole('button', { name: /^Open now: \d+\. Show the \d+ documents?$/ });
  await openNow.focus();
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  await expect(openNow).toBeFocused();
  // The ring stands inside the tile's own edge: the grid cuts off one drawn outside it.
  const ring = await openNow.evaluate((el) => { const c = getComputedStyle(el); return { style: c.outlineStyle, width: parseFloat(c.outlineWidth), offset: parseFloat(c.outlineOffset) }; });
  expect(ring.style, 'a focused tile shows its ring').not.toBe('none');
  expect(ring.offset, 'inside its own edge').toBeLessThanOrEqual(-ring.width);
  await openNow.click();
  const list = page.getByRole('dialog', { name: 'Open now' });
  await expect(list).toBeVisible();
  await expect(list).toContainText('Where do the documents stand?');
  expect(await axe(page), 'the drill dialog').toEqual([]);
  await list.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  await page.goBack();
  const bar = aging.getByRole('button', { name: /^Under 7 days: \d+\. Show the \d+ documents?$/ });
  await bar.focus();
  await page.keyboard.press('Enter');
  const under7 = page.getByRole('dialog', { name: 'Under 7 days' });
  await expect(under7.getByText(title)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(under7).toBeHidden();
  await expect(bar).toBeFocused();

  const tableTab = aging.getByRole('tab', { name: 'Table' });
  await tableTab.click();
  const panel = page.locator(`#${await tableTab.getAttribute('aria-controls')}`);
  await expect(panel).toHaveAttribute('role', 'tabpanel');
  const table = aging.getByRole('table', { name: 'How long have the open documents been open?' });
  await expect(table).toBeVisible();
  await expect(panel.getByRole('table')).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Open for' })).toBeVisible();
  await expect(table.getByRole('rowheader', { name: 'Over 90 days' })).toBeVisible();
  // Opened and closed are not parts of a whole: their table has no "All".
  const flow = page.getByRole('figure', { name: 'Are documents being closed as fast as they arrive?' });
  await flow.getByRole('tab', { name: 'Table' }).click();
  await expect(flow.getByRole('columnheader', { name: 'Month' })).toBeVisible();
  await expect(flow.getByRole('columnheader', { name: 'All' })).toHaveCount(0);
  const rate = page.getByRole('figure', { name: 'How many of the window’s documents were resolved?' });
  await rate.getByRole('tab', { name: 'Table' }).click();
  await expect(rate.getByRole('table')).toBeVisible();
  await aging.getByRole('tab', { name: 'Chart' }).click();
  await expect(table).toBeHidden();

  for (const t of ['light', 'dark'] as const) {
    await theme(page, t);
    expect(await axe(page), `casework, ${t}`).toEqual([]);
  }
  await theme(page, 'light');

  await page.emulateMedia({ media: 'print' });
  await expect(table).toBeVisible();
  await expect(aging.getByRole('tab', { name: 'Table' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });

  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page, 'casework at phone width');
});

test('a list cut at its limit says how many there are, and promises no file that does not list them', async ({ page }) => {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: `Long list check ${unique('')}` } });
  expect(made.ok(), await made.text()).toBeTruthy();
  // The answer as a unit with 1,200 open documents would get it: the first 200, and how many there are.
  await page.route(/\/analytics\/work\/drill\?/, async (route) => {
    const res = await route.fetch();
    const drill = await res.json();
    const records = Array.from({ length: 200 }, (_, i) => ({ ...drill.records[0], id: `invented-${i}`, title: `Invented document ${i + 1}`, value: 1 }));
    await route.fulfill({ response: res, json: { ...drill, count: 1200, value: 1200, records } });
  });
  await page.goto('/team/dashboard?unit=G8&show=work');
  await page.getByRole('button', { name: /^Open now: \d+\. Show the \d+ documents?$/ }).click();
  const list = page.getByRole('dialog', { name: 'Open now' });
  await expect(list.getByText(/^Showing the first/)).toHaveText('Showing the first 200 of 1,200.');
});

test('duty, training and personnel each answer their questions, in both themes and at phone width', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/team/dashboard?show=duty');
  await expect(page.getByRole('heading', { name: 'How much duty is being stood, and how much counts yet?' })).toBeVisible();
  await expect(page.getByRole('figure', { name: 'How long has duty waited for review?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Print or file' })).toHaveAttribute('href', /type=duty/);

  await page.getByRole('tab', { name: 'Training' }).click();
  await expect(page.getByRole('heading', { name: 'How much training is being done?' })).toBeVisible();
  await expect(page.getByRole('figure', { name: 'How many training hours each month?' })).toBeVisible();
  // Printed, the training report covers the dashboard's 90 days, not its own default of 12 months.
  await page.getByRole('link', { name: 'Print or file' }).click();
  await expect(page).toHaveURL(/type=training.*from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
  await expect(page.getByText(/the dates in this page's link\. Choose a period to replace them\./)).toBeVisible();
  // The hint is the Period control's description, so a screen reader hears it on focus.
  const period = page.getByRole('combobox', { name: 'Period' });
  const described = await period.getAttribute('aria-describedby');
  expect(described).toBeTruthy();
  await expect(page.locator(`[id="${described!.split(' ')[0]}"]`)).toContainText('Choose a period to replace them.');
  // A saved report keeps the rolling period that matches the dashboard's 90 days, never that day's dates.
  let saved: { params?: Record<string, string> } = {};
  await page.route('**/api/report-center/definitions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    saved = route.request().postDataJSON();
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'saved-in-test' }) });
  });
  await page.getByRole('button', { name: 'Save these choices' }).click();
  const save = page.getByRole('dialog', { name: 'Save these choices' });
  await save.getByRole('textbox', { name: 'Name' }).fill('Training, as on the dashboard');
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(save).toBeHidden();
  expect(saved.params).toMatchObject({ period: 'last90' });
  expect(saved.params).not.toHaveProperty('from');
  expect(saved.params).not.toHaveProperty('to');
  await page.unroute('**/api/report-center/definitions');
  await page.goBack();

  await page.getByRole('tab', { name: 'Personnel' }).click();
  await expect(page.getByRole('heading', { name: 'Who is on the roster, and where are the gaps?' })).toBeVisible();
  // The roster stands on today, so it has no window, and its report is printed as of today.
  await expect(page.getByRole('combobox', { name: 'Window' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Print or file' })).not.toHaveAttribute('href', /from=/);
  await page.getByRole('button', { name: /^On the roster: \d+\. Show the \d+ Marines?$/ }).click();
  const roster = page.getByRole('dialog', { name: 'On the roster' });
  // One's own row is listed and not linked: one's own record is not opened from a roster.
  await expect(roster.getByText(/Bolger/).first()).toBeVisible();
  await expect(roster.getByRole('link', { name: /Bolger/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  for (const [show, tab] of [['duty', 'Duty'], ['training', 'Training'], ['personnel', 'Personnel']] as const) {
    await page.goto(`/team/dashboard?show=${show}`);
    await expect(page.getByRole('tab', { name: tab, selected: true })).toBeVisible();
    await expect(page.getByRole('figure').first()).toBeVisible();
    for (const t of ['light', 'dark'] as const) {
      await theme(page, t);
      expect(await axe(page), `${show}, ${t}`).toEqual([]);
    }
    await theme(page, 'light');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const show of ['output', 'duty', 'training', 'personnel']) {
    await page.goto(`/team/dashboard?show=${show}`);
    await expect(page.getByRole('tab', { name: 'Output' })).toBeVisible();
    await noSidewaysScroll(page, `${show} at phone width`);
  }
});

test('the personal analysis opens the entries behind a month of its trend', async ({ page }) => {
  const title = `Reconciled ${unique('')} travel vouchers`;
  const dialog = await quickLog(page, title);
  await dialog.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' })).toBeVisible();

  await page.goto('/reports/analysis');
  await page.getByRole('tab', { name: 'Full analysis' }).click();
  const trend = page.getByRole('figure', { name: 'How many entries were logged each month?' });
  await expect(trend).toBeVisible();
  await trend.getByRole('button', { name: /Show the \d+ entr(y|ies)$/ }).last().click();
  const entries = page.getByRole('dialog');
  await expect(entries.getByRole('link', { name: new RegExp(title) })).toBeVisible();
  await expect(entries.getByText(/does not match the figure/)).toHaveCount(0);
  await entries.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

test('the Output tab: a month opens exactly its outcomes, the members list is cut to 25 and says so, and the tabs name their panel', async ({ page }) => {
  test.setTimeout(120_000);
  const title = `Output month check ${unique('')}`;
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title, visibility: 'unit', unit_id: 'G8', date: new Date().toISOString().slice(0, 10), dollar_amount: 1250, dollar_type: 'obligated', quantity: 3, unit_label: 'MIPRs' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  // Thirty Marines, from the server's own answer, so the list is long enough to cut.
  await page.route('**/api/org/units/G8/dashboard*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const first = body.members[0];
    body.members = Array.from({ length: 30 }, (_, i) => ({ ...first, id: `${first.id}-${i}`, name: `Listed, Marine ${String(i + 1).padStart(2, '0')}` }));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/team/dashboard?unit=G8');
  for (const tab of await page.getByRole('tablist', { name: 'Show' }).getByRole('tab').all()) {
    const controls = await tab.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    await expect(page.locator(`[id="${controls}"]`)).toHaveAttribute('role', 'tabpanel');
  }
  await expect(page.getByRole('tabpanel', { name: 'Output' })).toHaveAttribute('aria-labelledby', (await page.getByRole('tab', { name: 'Output', selected: true }).getAttribute('id'))!);

  const members = page.getByRole('table', { name: 'Members' });
  await expect(members.locator('tbody tr')).toHaveCount(25);
  await expect(page.getByText('Showing the first 25 of 30.')).toBeVisible();
  const more = page.getByRole('button', { name: 'Show all 30' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(members.locator('tbody tr')).toHaveCount(30);
  const fewer = page.getByRole('button', { name: 'Show fewer' });
  await expect(fewer).toHaveAttribute('aria-expanded', 'true');
  await expect(fewer).toBeFocused();

  // A month's column opens the outcomes it adds up, asked of the server by month, and they add to the column.
  const months = page.getByRole('figure', { name: /did the unit record each month\?$/ });
  await expect(months).toBeVisible();
  const column = months.getByRole('button', { name: /Show the \d+ outcomes?$/ }).last();
  const shown = Number(/Show the (\d+) outcome/.exec((await column.getAttribute('aria-label'))!)![1]);
  const asked = page.waitForRequest((r) => r.url().includes('/api/metrics/contributors') && /[?&]month=\d{4}-\d{2}/.test(r.url()));
  await column.click();
  await asked;
  const dialog = page.getByRole('dialog', { name: /What counted toward/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(Math.min(shown, 200));
  await expect(dialog.getByText(/does not match the figure/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.unroute('**/api/org/units/G8/dashboard*');
});

test('a figure that fails to load says so and offers to try again, and the page around it stays', async ({ page }) => {
  await page.route('**/api/metrics?*', (route) => route.fulfill({ status: 500, json: { error: 'Injected failure', code: 'server_error' } }));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  const outcomes = page.locator('section[aria-labelledby="outcomes-heading"]');
  await expect(outcomes.getByRole('alert')).toContainText('Your outcomes could not load');
  await expect(outcomes.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(await axe(page), 'Today with a failed figure').toEqual([]);
  await page.unroute('**/api/metrics?*');

  await page.route('**/api/org/units/G8/dashboard*', (route) => route.fulfill({ status: 500, json: { error: 'Injected failure', code: 'server_error' } }));
  await page.goto('/team/dashboard?unit=G8');
  const panel = page.getByRole('tabpanel', { name: 'Output' });
  await expect(panel.getByRole('alert')).toContainText('The unit’s output could not load');
  await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.unroute('**/api/org/units/G8/dashboard*');
});

test('Today’s “Who holds what” is a figure with a table, and analytics fit a phone with every region reachable', async ({ page }) => {
  test.setTimeout(120_000);
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: `Held for the figure ${unique('')}` } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const item = await made.json();
  expect((await page.request.post(`/api/work/items/${item.id}/claim`, { headers: H, data: { version: item.version } })).ok()).toBeTruthy();
  await page.goto('/');
  const holders = page.getByRole('figure', { name: 'Who holds what' });
  await expect(holders).toBeVisible();
  await holders.getByRole('tab', { name: 'Table' }).click();
  const table = holders.getByRole('table', { name: 'Who holds what' });
  await expect(table.getByRole('columnheader', { name: 'Marine' })).toBeVisible();
  await expect(table).toContainText('held');

  // At 320px a figure's own controls wrap under its question rather than push the page sideways.
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/team/dashboard?unit=G8');
  await expect(page.getByRole('figure', { name: /did the unit record each month\?$/ })).toBeVisible();
  await noSidewaysScroll(page, 'the Output tab at 320px');

  await page.setViewportSize({ width: 390, height: 844 });
  // Paired months keep a 24px target each, and scroll inside the chart rather than the page.
  await page.goto('/team/dashboard?unit=G8&show=work&days=365');
  const flow = page.getByRole('figure', { name: 'Are documents being closed as fast as they arrive?' });
  await expect(flow).toBeVisible();
  for (const slot of await flow.locator('.chart-col-slot').all()) {
    const box = await slot.boundingBox();
    expect(box!.width, 'a paired column is at least 24px wide').toBeGreaterThanOrEqual(23.5);
  }
  await noSidewaysScroll(page, 'casework at phone width');
  expect(await axe(page), 'casework at phone width').toEqual([]);

  // So does each month of a single measure, as on the analysis page, where two months side by side may both open records.
  await page.goto('/reports/analysis');
  const months = page.locator('.chart-col-slot:visible');
  await expect(months.first()).toBeVisible();
  for (const slot of await months.all()) {
    const box = await slot.boundingBox();
    expect(box!.width, 'a month is at least 24px wide').toBeGreaterThanOrEqual(23.5);
  }
  await noSidewaysScroll(page, 'the analysis at phone width');

  // The full analysis with its ledger open: every table a keyboard can scroll, in both themes.
  await page.goto('/reports/analysis');
  await page.getByRole('tab', { name: 'Full analysis' }).click();
  await page.getByRole('button', { name: 'Show the ledger' }).click();
  await expect(page.getByRole('table', { name: 'Entry ledger' })).toBeVisible();
  await noSidewaysScroll(page, 'the analysis at phone width');
  for (const t of ['light', 'dark'] as const) {
    await theme(page, t);
    expect(await axe(page), `the analysis with its ledger, ${t}`).toEqual([]);
  }
  await theme(page, 'light');
  const ledger = page.getByRole('region', { name: 'Entry ledger' });
  await ledger.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => ledger.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test('a page printed from the dark theme is dark ink on white paper, in a palette with an ink of its own', async ({ page }) => {
  await page.goto('/team/dashboard?unit=G8');
  await expect(page.getByRole('tab', { name: 'Output', selected: true })).toBeVisible();
  // The tabs are drawn before the unit's figures arrive, and there is no card to read until they do.
  await expect(page.getByRole('tabpanel', { name: 'Output' }).locator('.card').first()).toBeVisible();
  // A tone's contrast on white paper, read as the page resolves it.
  const look = (mode: 'light' | 'dark', accent: string) => page.evaluate(([t, a]) => {
    const root = document.documentElement;
    root.setAttribute('data-theme', t);
    root.setAttribute('data-accent', a);
    const token = (name: string) => getComputedStyle(root).getPropertyValue(name).trim();
    const onWhite = (rgb: string) => {
      const [r, g, b] = rgb.split(/\s+/).map((n) => { const c = Number(n) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
    };
    return {
      title: getComputedStyle(document.querySelector('h1')!).color,
      card: getComputedStyle(document.querySelector('.card')!).backgroundColor,
      accent: token('--accent'),
      faint: ['--ink-2', '--ink-3', '--good', '--warn', '--bad', '--info', '--accent', '--accent-2'].filter((name) => onWhite(token(name)) < 4.5),
    };
  }, [mode, accent] as const);

  const onScreen = (await look('light', 'ocean')).accent;
  await page.emulateMedia({ media: 'print' });
  for (const accent of ['ocean', 'cobalt']) {
    const printed = await look('dark', accent);
    expect(printed.title, `the title, printed from dark ${accent}`).toBe('rgb(0, 0, 0)');
    expect(printed.card, `a card, printed from dark ${accent}`).toBe('rgb(255, 255, 255)');
    expect(printed.faint, `tones too pale for paper, printed from dark ${accent}`).toEqual([]);
  }
  const light = await look('light', 'ocean');
  expect(light.title).toBe('rgb(0, 0, 0)');
  expect(light.accent, 'a light page prints in the reader’s own palette').toBe(onScreen);
});
