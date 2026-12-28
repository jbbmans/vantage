import { expect, test } from '@playwright/test';
import { ensureSetup, quickLog, registerAs, unique } from './fixtures';

/**
 * A person who chose a time zone in their profile logs work on that zone's calendar, whatever zone the device is set to
 * (ADR-0071). Here the device is in Tokyo, where it is already 1 October and the next fiscal year, and the person counts
 * their days in Chicago, where it is still the evening of 30 September. Only the page's clock is set.
 */
test.use({ timezoneId: 'Asia/Tokyo' });

const H = { 'x-vantage-client': '1' };

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('Log activity dates an entry, and reads yesterday, on the calendar of the zone the person chose', async ({ page }) => {
  await page.clock.setFixedTime('2026-09-30T23:00:00Z');
  await registerAs(page, unique('traveler'));
  const chosen = await page.request.put('/api/me/profile', { headers: H, data: { timezone: 'America/Chicago' } });
  expect(chosen.ok(), await chosen.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();

  const log = async (text: string) => {
    const dialog = await quickLog(page, text);
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/records/activities');
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    const response = await saved;
    expect(response.status(), await response.text()).toBe(201);
    await expect(dialog).toBeHidden();
    return (await response.json()).date as string;
  };
  expect(await log('Reconciled 3 ULOs totaling $1,118.38 in DAI'), 'no day written: today in Chicago').toBe('2026-09-30');
  expect(await log('Reconciled 2 ULOs yesterday'), 'yesterday in Chicago').toBe('2026-09-29');
});
