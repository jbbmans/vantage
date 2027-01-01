import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, loginAs, OPERATOR, unique, pressAndHold } from './fixtures';

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};
const focusIn = (page: Page, selector: string) => page.evaluate((s) => Boolean(document.activeElement?.closest(s)), selector);

test('phone layout: drawer navigation, card records, and the tab bar log button', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Records', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your record' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Records pages' }).getByRole('link', { name: 'Activities' }).click();
  await expect(page.getByRole('heading', { name: 'Activities', level: 1 })).toBeVisible();
  // The owner leads a unit, so the bar offers Personnel beside Today and Work; a Marine's bar offers Records there
  // instead.
  const bar = page.getByRole('navigation', { name: 'Quick navigation' });
  await expect(bar.getByRole('link', { name: 'Personnel' })).toBeVisible();
  await expect(bar.getByRole('link', { name: 'Today' })).toBeVisible();
  await bar.getByRole('button', { name: 'Log activity' }).click();
  const dialog = page.getByRole('dialog', { name: 'Log activity' });
  await dialog.getByLabel('What did you do?').fill('Ran a 3 mile route with 8 Marines this morning');
  await dialog.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Ran a 3 mile route/ })).toBeVisible();
  const box = await page.locator('body').boundingBox();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(Math.ceil(box!.width) + 1);
});

test('F1/KB-04: the phone menu is a dialog named Menu that holds focus while open and hands it back when it closes', async ({ page, request }) => {
  // Axe reads the page behind the menu too, and Today's cards fade in one after another for a second or so; read
  // mid-fade, their text is paler than it is.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const opener = page.getByRole('button', { name: 'Open menu' });
  await opener.click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Today', exact: true })).toBeFocused();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    expect(await focusIn(page, '[role="dialog"]'), `Tab ${i + 1} left the menu`).toBe(true);
  }
  expect(await axe(page)).toEqual([]);
  await noSidewaysScroll(page, 'the open menu');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(opener).toBeFocused();

  const more = page.getByRole('navigation', { name: 'Quick navigation' }).getByRole('button', { name: 'More' });
  await more.click();
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: 'Close menu' }).click();
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();

  await opener.click();
  await menu.getByRole('link', { name: 'Records', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/record$/);
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main');
});

test('KB-07: on a phone the first Tab is the skip link, wherever the page’s strip is scrolled to', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/people');
  await confirmSudoIfAsked(page);
  for (const path of ['/work/queue', '/record', '/career/awards', '/team/access-log', '/settings', '/console/G8/people']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus'), path).toHaveText('Skip to content');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.activeElement?.id), path).toBe('main');
  }
  await page.goto('/team/access-log');
  const active = page.getByRole('navigation', { name: 'Administration pages' }).getByRole('link', { name: 'Access log' });
  await expect(active).toBeVisible();
  const box = await active.boundingBox();
  expect(box && box.x >= -1 && box.x + box.width <= (page.viewportSize()?.width ?? 0) + 1, 'the page you are on is in view').toBe(true);
});

test('a control at the foot of the screen takes the tap that follows a search, though the tab bar comes back there', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const tag = unique('FOOT').toUpperCase();
  const made = await page.request.post('/api/work/items', { headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title: 'Synthetic tap check', reference: tag } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto('/work/queue');
  const search = page.getByLabel('Search the queue');
  await search.fill(tag);
  await expect(page.getByText('1 document in this view.')).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Quick navigation' });
  const tick = page.getByRole('list', { name: 'Work queue cards' }).getByRole('checkbox');
  // The bar steps aside for the on-screen keyboard. Someone who has put the keyboard away is still in the field.
  for (const press of ['a finger', 'a mouse'] as const) {
    await search.focus();
    await expect(bar).toBeHidden();
    // A screen that ends just under the control, which then stands where the bar does when it is there.
    const at = (await tick.boundingBox())!;
    await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.ceil(at.y + at.height + 12) });
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await expect.poll(() => tick.evaluate((el, [px, py]) => document.elementFromPoint(px, py) === el, [x, y])).toBe(true);
    const before = await tick.isChecked();
    if (press === 'a finger') await page.touchscreen.tap(x, y);
    else await pressAndHold(page, tick);
    await expect(bar, 'the bar is back once the press is over').toBeVisible();
    expect(await tick.isChecked(), `what ${press} pressed was pressed`).toBe(!before);
  }
});

test('a queue card says what the row says: the procedure, what a document reads as, and that its source changed', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const H = { 'x-vantage-client': '1' };
  const tag = unique('CARD').toUpperCase();
  const bringIn = async (paid: string) => {
    const csv = [
      'Document,Description,Method,Commitment,Obligation,Delivered,Paid',
      `${tag}-1,Balance on a GCSS-MC buy,GCSS-MC,"50,000.00","50,000.00","30,000.00","${paid}"`,
      `${tag}-2,Short payment on a purchase order,,,,,`,
    ].join('\n');
    const source = await page.request.post('/api/work/sources', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'cards.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' }, data: csv });
    expect(source.ok(), await source.text()).toBeTruthy();
    const job = await page.request.post('/api/work/imports', { headers: H, data: {
      source_file_id: (await source.json()).id, sheet_name: 'cards.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit',
      mapping: { Document: 'reference', Description: 'title', Method: 'purchase_method', Commitment: 'commitment', Obligation: 'obligation', Delivered: 'delivered', Paid: 'paid' },
    } });
    expect(job.ok(), await job.text()).toBeTruthy();
  };
  await bringIn('30,000.00');
  const { items } = await (await page.request.get(`/api/work/items?q=${tag}`)).json() as { items: Array<{ id: string; reference: string; version: number }> };
  const [first, second] = [1, 2].map((n) => items.find((item) => item.reference === `${tag}-${n}`)!);
  // The first is held when its sheet comes in again with another figure; the second follows a procedure.
  for (const [path, data] of [[`${first.id}/claim`, { version: first.version }], [`${second.id}/procedure`, { key: 'umt_2way_po_qty' }]] as const) {
    const res = await page.request.post(`/api/work/items/${path}`, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await bringIn('25,000.00');

  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(tag);
  const cards = page.getByRole('list', { name: 'Work queue cards' }).getByRole('listitem');
  await expect(cards).toHaveCount(2);
  const changed = cards.filter({ hasText: `${tag}-1` });
  const procedure = cards.filter({ hasText: `${tag}-2` });
  await expect(changed).toContainText('Source changed');
  await expect(changed).toContainText('Reads as UDOU');
  await expect(procedure).toContainText('2-Way UMT');
  await expect(procedure).not.toContainText('Source changed');

  // The tags wrap inside the card on the narrowest phone, and read on the tint of a ticked one.
  await page.setViewportSize({ width: 320, height: 720 });
  for (const card of [changed, procedure]) await card.getByRole('checkbox').check();
  await noSidewaysScroll(page, 'the queue’s cards');
  expect(await axe(page)).toEqual([]);
});

test('a card ticked far down the queue has the bar for the selection in reach, in one row, and what has focus is never under it', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const tag = unique('FAR').toUpperCase();
  for (let n = 10; n < 26; n += 1) {
    const made = await page.request.post('/api/work/items', { headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title: 'Synthetic selection check', reference: `${tag}-${n}` } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(tag);
  const ticks = page.getByRole('list', { name: 'Work queue cards' }).getByRole('checkbox');
  await expect(ticks).toHaveCount(16);
  await ticks.nth(14).check();
  const bar = page.getByRole('region', { name: 'Selected rows' });
  await expect(bar.getByText('1 selected')).toBeInViewport({ ratio: 1 });
  // Clear is a picture alone there, in a narrower button than beside the table, which leaves the row to the others.
  expect(await bar.getByRole('button', { name: 'Clear' }).evaluate((el) => getComputedStyle(el).paddingLeft)).toBe('10px');
  await bar.getByRole('button', { name: 'Assign to' }).tap();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // The smallest phone, with large text: still one row, which two rows of buttons would be well over.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.dataset.textSize = 'large'; });
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(76);
  await noSidewaysScroll(page, 'the queue with a selection');
  // Backwards through the cards above, each control comes out from under the bar.
  await ticks.nth(14).focus();
  for (let n = 0; n < 12; n += 1) {
    await page.keyboard.press('Shift+Tab');
    await expect.poll(() => page.evaluate(() => {
      const el = document.activeElement!;
      const { left, top } = el.getBoundingClientRect();
      const hit = document.elementFromPoint(left + 8, top + 2);
      return Boolean(el.closest('[data-queue-row]')) && Boolean(hit && (el.contains(hit) || hit.contains(el)));
    }), { message: `Shift+Tab ${n + 1}` }).toBe(true);
  }
  // Clear is in sight too, and the bar goes with the selection.
  await bar.getByRole('button', { name: 'Clear' }).tap();
  await expect(bar).toHaveCount(0);
  await expect(ticks.nth(14)).not.toBeChecked();
});

test('a Marine ticked far down the roster has the bar for the selection in reach, in one row, and what has focus is never under it', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The roster as the server gives it, made long: forty invented Marines the reader manages.
  await page.route('**/api/org/units/G8/personnel', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.rows = Array.from({ length: 40 }, (_, i) => ({ ...body.rows[0], id: `${body.rows[0].id}-${i}`, first_name: 'Long', last_name: `Roster${String(i).padStart(3, '0')}`, self: false, canManage: true }));
    await route.fulfill({ response: res, json: { ...body, canManage: true } });
  });
  await page.goto('/team/roster?unit=G8');
  const ticks = page.getByRole('list', { name: 'Roster' }).getByRole('checkbox');
  await expect(ticks).toHaveCount(40);
  await ticks.nth(29).check();
  const bar = page.getByRole('region', { name: 'Selected Marines' });
  await expect(bar.getByText('1 selected')).toBeInViewport({ ratio: 1 });
  await bar.getByRole('button', { name: 'Change one' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The smallest phone, with large text and three more ticked: still one row.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.dataset.textSize = 'large'; });
  for (const n of [26, 27, 28]) await ticks.nth(n).check();
  await expect(bar.getByText('4 selected')).toBeInViewport({ ratio: 1 });
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(76);
  await noSidewaysScroll(page, 'the roster with a selection');
  // Backwards through the Marines above, each control comes out from under the bar.
  await ticks.nth(29).focus();
  for (let n = 0; n < 12; n += 1) {
    await page.keyboard.press('Shift+Tab');
    await expect.poll(() => page.evaluate(() => {
      const el = document.activeElement!;
      const { left, top } = el.getBoundingClientRect();
      const hit = document.elementFromPoint(left + 8, top + 2);
      return Boolean(el.closest('[data-person]')) && Boolean(hit && (el.contains(hit) || hit.contains(el)));
    }), { message: `Shift+Tab ${n + 1}` }).toBe(true);
  }
  // Clear is in sight too, and the bar goes with the selection.
  await bar.getByRole('button', { name: 'Clear selection' }).tap();
  await expect(bar).toHaveCount(0);
  await expect(ticks.nth(29)).not.toBeChecked();
});

test('on a phone, Correct is drawn beside a value in a case’s history before the row is touched', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const sent = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.post(`/api/work/items${path}`, { headers: { 'x-vantage-client': '1' }, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { id } = await sent('', { unit_id: 'G8', title: 'Synthetic value to correct', reference: unique('COR-') });
  await sent(`/${id}/claim`, {});
  await sent(`/${id}/entries`, { kind: 'observation', field: 'other', label: 'Award read', amount: '910.00', system: 'DAI' });
  await page.goto(`/work/items/${id}`);
  const correct = page.getByRole('listitem').filter({ hasText: '$910.00' }).getByRole('button', { name: 'Correct', exact: true });
  await expect(correct).toHaveCSS('opacity', '1');
  await noSidewaysScroll(page, 'a case with a value to correct');
  await correct.click();
  await expect(page.getByRole('dialog', { name: 'Correct: Award read' })).toBeVisible();
});
