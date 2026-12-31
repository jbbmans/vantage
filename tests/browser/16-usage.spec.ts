import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, quickLog, OPERATOR } from './fixtures';

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

test('using the app produces the events, and the console reports them in aggregate', async ({ page }) => {
  const dialog = await quickLog(page, 'Reconciled 14 aged obligations totaling $402.10 in DAI');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Activity logged.')).toBeVisible();

  const second = await quickLog(page, 'Half a thought');
  await second.getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/records');
  await page.goto('/goals');
  await page.waitForTimeout(5000);

  await page.goto('/operator?tab=usage');
  await expect(page.getByRole('heading', { name: 'Three different times' })).toBeVisible();

  // The three times are named separately and never combined into one figure.
  await expect(page.getByText('Form open', { exact: true })).toBeVisible();
  await expect(page.getByText('Active editing, estimated')).toBeVisible();
  await expect(page.getByText('Work duration, confirmed')).toBeVisible();
  await expect(page.getByText('An estimate, never time worked.')).toBeVisible();
  // No usage event carries typing time, so the card stays empty: it says so, and does not read as a figure still to
  // come. It says no more than that. A person's typing still tells the server they are there, so the card never said
  // truly that Vantage keeps no record of when anyone types.
  await expect(page.getByText('Not measured today: no usage event carries typing time, so this card stays empty.')).toBeVisible();
  await expect(page.getByText('keeps no record of when anyone types')).toHaveCount(0);
  // The panel no longer says all three are measured.
  await expect(page.getByText('Different things, never added together. Active editing is not measured today.')).toBeVisible();
  await expect(page.getByText('Measured separately')).toHaveCount(0);

  await expect(page.getByText('capture.completed', { exact: false }).first()).toBeVisible();
  await expect(page.getByText(/There is no free-text property/)).toBeVisible();
});

test('a single person\'s activity is withheld rather than shown as a breakdown', async ({ page }) => {
  await page.goto('/operator?tab=usage');
  await expect(page.getByRole('heading', { name: 'Which destinations get used' })).toBeVisible();
  await expect(page.getByText(/too few people contributed|No page views recorded yet/).first()).toBeVisible();
});
