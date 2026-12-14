import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { crc32, deflateSync } from 'node:zlib';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Branding, bounded (ADR-0078): a Vantage Administrator chooses the service's palette and uploads its mark, and the
 * sign-in page shows both to a device that never chose; a Unit Manager chooses the Unit Instance's palette and text
 * size, and a member's app follows them until the member chooses their own, then follows again. The suite shares one
 * server, so each test puts the brand back as it found it.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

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
    await page.getByRole('group', { name: 'Palette' }).getByRole('button', { name: /^Teal/ }).click();
    await toast(page, 'Palette saved.');
    await expect(page.getByRole('group', { name: 'Palette' }).getByRole('button', { name: /^Teal/ })).toHaveAttribute('aria-pressed', 'true');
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
    await member.getByRole('tablist', { name: 'Text size' }).getByRole('tab', { name: 'Standard' }).click();
    await expect.poll(() => root(member, 'data-text-size')).toBe(null);
  } finally {
    await page.request.delete('/api/orgs/G8/brand/mark', { headers: H });
    await page.request.put('/api/orgs/G8/brand', { headers: H, data: { accent: null, density: null, textSize: null } });
    await context.close();
  }
});
