import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { crc32, deflateSync } from 'node:zlib';
import { clearLongAgo, dueLongAgo, ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * Branding, bounded (ADR-0078): a Vantage Administrator chooses the service's palette and uploads its mark, and the
 * sign-in page shows both to a device that never chose; a Unit Manager chooses the Unit Instance's palette and text
 * size, and a member's app follows them until the member chooses their own, then follows again. Both consoles follow the
 * same choices as the app. The suite shares one server, so each test puts the brand back as it found it.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });
test.afterEach(clearLongAgo);

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
const toast = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const root = (page: Page, attribute: string) => page.evaluate((name) => document.documentElement.getAttribute(name), attribute);

/** A whole PNG of one colour, as an image editor would save it. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width * 3 }, (_, i) => [21, 122, 58][i % 3]))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

test('a Vantage Administrator chooses the service’s palette and mark, and a new device’s sign-in page shows both', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin/branding');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Branding', level: 1 })).toBeVisible();
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const teal = page.getByRole('group', { name: 'Palette' }).getByRole('button', { name: /^Teal/ });
    await teal.press('Enter');
    await toast(page, 'Palette saved.');
    await expect(teal).toHaveAttribute('aria-pressed', 'true');
    await expect(teal, 'the keyboard is still on what it pressed').toBeFocused();
    await page.locator('input[type=file]').setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: png(96, 96) });
    await toast(page, 'Mark saved.');
    await expect(page.getByRole('img', { name: 'The mark in use' })).toBeVisible();
    await axe(page, '/admin/branding');

    const visitor = await context.newPage();
    await visitor.goto('/login');
    await expect(visitor.getByRole('textbox', { name: 'Username' })).toBeVisible();
    await expect.poll(() => root(visitor, 'data-accent'), { message: 'a device that never chose shows the service’s palette' }).toBe('teal');
    const mark = visitor.locator('.auth-mark-wrap img');
    await expect(mark).toBeVisible();
    expect(await mark.evaluate((img: HTMLImageElement) => img.naturalWidth), 'the image loaded').toBe(96);
    await axe(visitor, 'the sign-in page with the service’s mark');

    await page.getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('dialog', { name: 'Remove the mark?' }).getByRole('button', { name: 'Remove' }).click();
    await toast(page, 'Mark removed.');
    await expect(page.getByText('None. Vantage’s own mark shows instead.')).toBeVisible();
    await page.getByRole('button', { name: 'History of mark' }).click();
    const removed = page.getByRole('table', { name: 'History of mark' }).getByRole('row').nth(1).getByRole('cell');
    await expect(removed.nth(2), 'never the file’s fingerprint').toHaveText('A mark');
    await expect(removed.nth(3)).toHaveText('No mark');
  } finally {
    await page.request.delete('/api/platform/brand/mark', { headers: H });
    await page.request.put('/api/platform/runtime', { headers: H, data: { accent: null, density: null, textSize: null } });
    await context.close();
  }
});

test('a Unit Manager brands the Unit Instance; a member follows it, chooses their own, and follows again', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('branded'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/console/G8/branding');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Branding', level: 1 })).toBeVisible();
    // With no mark of the Unit Instance's own, the view switcher shows letters, never Vantage's mark: the page says so.
    await expect(page.getByText('None. The view switcher shows the first letters of the unit’s name instead.')).toBeVisible();
    await expect(page.getByText('Vantage’s own mark')).toHaveCount(0);
    await page.getByRole('group', { name: 'Palette' }).getByRole('button', { name: /^Forest/ }).click();
    await toast(page, 'Palette saved.');
    await page.getByRole('tablist', { name: 'Text size' }).getByRole('tab', { name: 'Large' }).click();
    await toast(page, 'Text size saved.');
    await page.locator('input[type=file]').setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: png(64, 64) });
    await toast(page, 'Mark saved.');
    await axe(page, '/console/G8/branding');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });

    await member.goto('/');
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await expect.poll(() => root(member, 'data-accent'), { message: 'the member follows the Unit Instance’s palette' }).toBe('forest');
    expect(await root(member, 'data-text-size')).toBe('large');
    await expect(member.getByTestId('view-switcher').locator('img')).toBeVisible();

    await member.goto('/settings?tab=appearance');
    await member.getByRole('button', { name: /^Violet/ }).click();
    await expect.poll(() => root(member, 'data-accent'), { message: 'their own choice comes first' }).toBe('violet');
    await member.getByRole('button', { name: /^Follow your Unit Instance/ }).click();
    await expect.poll(() => root(member, 'data-accent'), { message: 'and Follow goes back to the Unit Instance’s' }).toBe('forest');
    // The arrow keys only move along the sizes; the page keeps the size it has until one is pressed.
    const sizes = member.getByRole('tablist', { name: 'Text size' });
    await sizes.getByRole('tab', { name: 'Follow (Large)' }).focus();
    await member.keyboard.press('ArrowRight');
    await expect(sizes.getByRole('tab', { name: 'Standard' })).toBeFocused();
    await expect(sizes.getByRole('tab', { name: 'Follow (Large)' })).toHaveAttribute('aria-selected', 'true');
    expect(await root(member, 'data-text-size')).toBe('large');
    await member.keyboard.press('Enter');
    await expect.poll(() => root(member, 'data-text-size')).toBe(null);

    await page.getByRole('button', { name: 'Remove' }).click();
    const removing = page.getByRole('dialog', { name: 'Remove the mark?' });
    await expect(removing).toContainText('The first letters of the unit’s name show in its place. You can upload it again at any time.');
    await removing.getByRole('button', { name: 'Remove' }).click();
    await toast(page, 'Mark removed.');
    await member.reload();
    await expect(member.getByTestId('view-switcher')).toBeVisible();
    await expect(member.getByTestId('view-switcher').locator('img')).toHaveCount(0);
    await expect(member.getByTestId('view-switcher').locator('.view-badge'), 'the letters the page promised').toHaveText('G8');
  } finally {
    await page.request.delete('/api/orgs/G8/brand/mark', { headers: H });
    await page.request.put('/api/orgs/G8/brand', { headers: H, data: { accent: null, density: null, textSize: null } });
    await context.close();
  }
});

test('Appearance names whose choice each of palette, density and text size follows', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const sudo = await page.request.post('/api/auth/sudo', { headers: H, data: { password: PASSWORD } });
  expect(sudo.ok(), await sudo.text()).toBeTruthy();
  const put = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.put(path, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('follows'));
  await joinUnit(page.request, member.request);
  try {
    await put('/api/platform/runtime', { accent: 'teal', density: null, textSize: null });
    await put('/api/orgs/G8/brand', { accent: null, density: null, textSize: null });
    await member.goto('/settings?tab=appearance');
    // The Unit Instance chose nothing, so what is followed is the service's.
    await expect(member.getByRole('button', { name: /^Follow/ })).toHaveText(/^Follow Vantage\s*Teal now$/);
    await expect(member.getByText('Follow uses what Vantage chose, and changes when they do.')).toBeVisible();

    // One choice of the Unit Instance's own is that one's alone.
    await put('/api/orgs/G8/brand', { density: 'compact' });
    await member.reload();
    await expect(member.getByText('Follow uses what your Unit Instance chose for density and what Vantage chose for text size, and changes when they do.')).toBeVisible();
    await expect(member.getByRole('button', { name: /^Follow/ })).toHaveText(/^Follow Vantage\s*Teal now$/);
  } finally {
    await put('/api/platform/runtime', { accent: null, density: null, textSize: null });
    await put('/api/orgs/G8/brand', { accent: null, density: null, textSize: null });
    await context.close();
  }
});

test('Large makes the text itself larger, in the app, the queue’s rows and the phone’s tab bar, and nothing scrolls sideways', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const held = (await (await page.request.get('/api/me/prefs')).json()).textSize ?? null;
  const choose = async (textSize: string | null) => {
    const res = await page.request.put('/api/me/prefs', { headers: H, data: { textSize } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  const reference = unique('SIZE-');
  const long = 'Synthetic size check with a title long enough to need a second line in the column it stands in, and a third';
  await dueLongAgo(page, { title: long, reference, due_date: '1999-01-01' });
  // A document under a procedure has a tag before its title, in the same two lines.
  const tagged = await dueLongAgo(page, { title: long, reference: `${reference}-T`, due_date: '1999-01-01' });
  const applied = await page.request.post(`/api/work/items/${tagged.id}/procedure`, { headers: H, data: { key: 'umt_2way_po_qty' } });
  expect(applied.ok(), await applied.text()).toBeTruthy();
  const size = (selector: string) => page.locator(selector).first().evaluate((el) => { const c = getComputedStyle(el); return [parseFloat(c.fontSize), parseFloat(c.lineHeight)]; });
  /** The font size and line height of what a person reads, on the page of the person's own look. */
  const measure = async () => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/work/queue');
    await page.getByLabel('Search the queue').fill(reference);
    await expect(page.locator('main [data-queue-row]')).toHaveCount(2);
    const withTag = page.locator(`main [data-queue-row="${tagged.id}"]`);
    const row = page.locator(`main [data-queue-row]:not([data-queue-row="${tagged.id}"])`);
    await expect(withTag.locator('.line-clamp-2.leading-snug .chip')).toHaveCount(1);
    const queue = {
      body: await size('body'), title: await size('h1'), tag: await size('main .chip'), rowTitle: await size('main [data-queue-row] .line-clamp-2.leading-snug'),
      field: await size('main input[type="text"], main input[type="search"], main .field'),
    };
    // The rows are drawn a window at a time, each taken to be as tall as the next: what is in one must not stretch it.
    for (const [each, what] of [[row, 'a row'], [withTag, 'a row with a tag']] as const) expect(Math.floor((await each.boundingBox())!.height), `${what} keeps the height the list counts on`).toBe(52);
    const lines = await row.locator('.line-clamp-2.leading-snug').evaluate((el) => ({ lines: el.clientHeight / parseFloat(getComputedStyle(el).lineHeight), width: el.clientWidth / parseFloat(getComputedStyle(el).fontSize) }));
    expect(lines.lines, 'the title keeps both its lines').toBeCloseTo(2, 1);
    await page.getByLabel(/^Compact rows/).check();
    // Both are measured, as the table's own edge halves the line of a row that stands alone.
    for (const each of [row, withTag]) await expect.poll(async () => Math.floor((await each.boundingBox())?.height ?? 0), { message: 'and so does a compact row' }).toBe(36);
    await page.getByLabel(/^Compact rows/).uncheck();
    let typed = 0;
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const path of ['/', '/work/queue', '/settings?tab=appearance']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path}: no sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
        // A field on a phone is at least 16px, so the browser does not zoom into it: one a person types in, too.
        if (path === '/work/queue') typed = (await size('main input[aria-label="Search the queue"]'))[0];
        if (!path.startsWith('/settings')) continue;
        for (const name of ['Theme', 'Density', 'Text size']) {
          const choices = page.getByRole('tablist', { name, exact: true });
          await choices.getByRole('tab').last().focus();
          const edge = await choices.evaluate((el) => el.getBoundingClientRect().right - el.closest('.card')!.getBoundingClientRect().right);
          expect(edge, `${name} stays in its panel at ${width}px, and scrolls there`).toBeLessThan(0);
        }
      }
    }
    const tab = page.locator('.tabbar-item');
    expect(await tab.evaluateAll((items) => items.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent)), 'every tab’s label fits at 320px').toEqual([]);
    return { ...queue, titleWidth: lines.width, tab: await size('.tabbar-item'), phoneField: (await size('select, input.field, button[role="combobox"]'))[0], phoneTyped: typed };
  };
  try {
    await choose('standard');
    const standard = await measure();
    expect(standard.body).toEqual([14, 21]);
    expect(standard.tag).toEqual([12, 17]);
    expect(standard.phoneField).toBe(16);
    expect(standard.phoneTyped, 'a field typed in').toBeGreaterThanOrEqual(16);
    await choose('large');
    const large = await measure();
    expect(large.body, 'body text').toEqual([15.75, 23.625]);
    expect(large.tag, 'a tag').toEqual([13.5, 19.125]);
    for (const part of ['title', 'rowTitle', 'field', 'tab'] as const) expect(large[part][0] / standard[part][0], part).toBeCloseTo(1.125, 3);
    expect(large.phoneField).toBe(18);
    expect(large.phoneTyped).toBe(18);
    // The title's column grows with its letters: it holds about as many of them, give or take one.
    expect(large.titleWidth).toBeGreaterThan(standard.titleWidth * 0.9);
    // Last, so that text which does not grow is what a failure names, and not the setting behind it.
    expect(await root(page, 'data-text-size')).toBe('large');
  } finally {
    await choose(held);
  }
});

test('both consoles open in the Unit Instance’s palette, density and text size, in light and dark, until the person chooses their own', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await loginAs(page, OPERATOR.username);
  const held = await (await page.request.get('/api/me/prefs')).json();
  const put = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.put(path, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  // Signed in, in a browser that has never opened the app: nothing it left in storage can stand in for the console's own work.
  const { cookies } = await page.context().storageState();
  try {
    await put('/api/me/prefs', { theme: 'light', accent: null, density: null, textSize: null });
    await put('/api/orgs/G8/brand', { density: 'compact', textSize: 'large' });
    await page.goto('/console/G8/branding');
    await page.getByRole('group', { name: 'Palette' }).getByRole('button', { name: /^Forest/ }).click();
    await toast(page, 'Palette saved.');
    await expect.poll(() => root(page, 'data-accent'), { message: 'the page that saves a palette shows it' }).toBe('forest');
    for (const path of ['/console/G8/branding', '/admin/branding']) {
      await put('/api/me/prefs', { theme: 'light', accent: null, density: null, textSize: null });
      const context = await browser.newContext({ reducedMotion: 'reduce', storageState: { cookies, origins: [] } });
      try {
        const desk = await context.newPage();
        const heading = desk.getByRole('heading', { name: 'Branding', level: 1 });
        await desk.goto(path);
        await expect(heading).toBeVisible();
        await expect.poll(() => root(desk, 'data-accent'), { message: `${path} follows the Unit Instance’s palette` }).toBe('forest');
        expect(await root(desk, 'data-density'), `${path} follows its density`).toBe('compact');
        expect(await root(desk, 'data-text-size'), `${path} follows its text size`).toBe('large');
        expect(await desk.evaluate(() => getComputedStyle(document.documentElement).fontSize), 'and the text is larger').toBe('18px');

        for (const theme of ['light', 'dark']) {
          await put('/api/me/prefs', { theme });
          await desk.reload();
          await expect(heading).toBeVisible();
          await expect.poll(() => root(desk, 'data-theme')).toBe(theme);
          await axe(desk, `${path} in ${theme}`);
        }
        await desk.setViewportSize({ width: 390, height: 844 });
        expect(await desk.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path}: no sideways scroll at 390px`).toBeLessThanOrEqual(1);
        await desk.setViewportSize({ width: 1280, height: 800 });

        // Before the server has said who this is, the page already stands in the look it had, so it does not resize as it opens.
        let answer = () => {};
        const waiting = new Promise<void>((resolve) => { answer = resolve; });
        await desk.route('**/api/me', async (route) => { await waiting; await route.fallback(); });
        await desk.reload({ waitUntil: 'domcontentloaded' });
        expect(await root(desk, 'data-accent'), `${path} starts in the palette it had`).toBe('forest');
        expect(await root(desk, 'data-text-size'), `${path} starts in the text size it had`).toBe('large');
        answer();
        await expect(heading).toBeVisible();

        await put('/api/me/prefs', { accent: 'violet', density: 'comfortable', textSize: 'standard' });
        await desk.reload();
        await expect.poll(() => root(desk, 'data-accent'), { message: `${path}: their own choice comes first` }).toBe('violet');
        expect(await root(desk, 'data-density')).toBe('comfortable');
        expect(await root(desk, 'data-text-size')).toBe(null);
      } finally {
        await context.close();
      }
    }
  } finally {
    await page.request.put('/api/me/prefs', { headers: H, data: { theme: held.theme ?? 'system', accent: held.accent ?? null, density: held.density ?? null, textSize: held.textSize ?? null } });
    await page.request.put('/api/orgs/G8/brand', { headers: H, data: { accent: null, density: null, textSize: null } });
  }
});

test('a page opened first on a device set to dark is dark from its first paint, in the app and in both consoles', async ({ browser }) => {
  for (const path of ['/login', '/console', '/admin']) {
    const context = await browser.newContext({ colorScheme: 'dark', reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      // Every theme the page puts on, in order: the first is what it paints with before its script has loaded.
      await page.addInitScript(() => {
        const seen: string[] = [];
        (window as unknown as { themes: string[] }).themes = seen;
        new MutationObserver((records) => {
          for (const record of records) if (record.target === document.documentElement) seen.push(document.documentElement.getAttribute('data-theme') ?? '');
        }).observe(document, { attributes: true, attributeFilter: ['data-theme'], subtree: true });
      });
      await page.goto(path, { waitUntil: 'load' });
      const themes = await page.evaluate(() => (window as unknown as { themes: string[] }).themes);
      expect(themes[0], `${path} put on ${themes.join(', then ')}`).toBe('dark');
    } finally {
      await context.close();
    }
  }
});
