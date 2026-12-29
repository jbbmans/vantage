import { expect, test } from '@playwright/test';
import { ensureSetup, joinUnit, loginAs, OPERATOR, quickLog, registerAs, unique } from './fixtures';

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

/**
 * A moment is kept in UTC and read as the day it was where the reader is. At 2300Z on 30 September it is already
 * 1 October in Tokyo, and every evening in the United States it is already tomorrow in UTC.
 */
test('a moment reads as the reader’s day: when an export was made, how long a deleted document can be restored', async ({ page }) => {
  await registerAs(page, unique('dayreader'));

  await page.goto('/settings?tab=data&import=1');
  const review = page.getByRole('dialog', { name: 'Import records' });
  const file = { format: 'vantage-personal/1', version: 1, exported_at: '2026-09-30T23:00:00.000Z', activities: [{ title: 'Reconciled 4 ULOs', date: '2026-09-29' }] };
  await review.getByLabel('Choose a file to import').setInputFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(review.getByText(/exported /)).toContainText('exported 01 Oct 26');

  await page.route('**/api/work/deleted', (route) => route.fulfill({ json: { items: [{
    id: 'gone', title: 'Aging PR', reference: 'SYN-DAY-1', natural_key: 'SYN-DAY-1', deleted_at: '2026-08-31T23:00:00.000Z', restorable_until: '2026-09-30T23:00:00.000Z',
  }] } }));
  await page.goto('/work');
  await page.getByRole('button', { name: 'Deleted' }).click();
  await expect(page.getByRole('list', { name: 'Deleted documents' }).getByRole('listitem')).toContainText('restorable until 01 Oct 26');
});

test('a role may be granted until tomorrow on the reader’s calendar, from the roster and from the console', async ({ page, browser }) => {
  const context = await browser.newContext();
  const member = await context.newPage();
  const username = unique('acting');
  await registerAs(member, username);
  await loginAs(page, OPERATOR.username);
  await joinUnit(page.request, member.request);
  const id = (await (await member.request.get('/api/me')).json()).user.id as string;
  await context.close();

  await page.clock.setFixedTime('2026-09-30T23:00:00Z');
  await page.goto(`/team/${id}?tab=roles`);
  await expect(page.getByLabel('Until')).toHaveAttribute('min', '2026-10-02');

  await page.goto('/console/G8/people');
  await page.getByRole('button', { name: 'Grant a role' }).click();
  await expect(page.getByRole('dialog', { name: 'Grant a Unit Instance role' }).getByLabel('Until')).toHaveAttribute('min', '2026-10-02');
});
