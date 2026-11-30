import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, quickLog, confirmSudoIfAsked, OPERATOR } from './fixtures';

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

test('quick log extracts fields with AI and the model picker offers the allowlist', async ({ page }) => {
  const dialog = await quickLog(page, 'Reconciled 30 ULOs totaling $1,118.38 in DAI for G-8 on 20 Aug');
  await expect(dialog.getByLabel('AI model')).toBeVisible();
  await dialog.getByRole('button', { name: 'Extract with AI' }).click();
  await expect(page.getByText(/Drafted with model-fast/)).toBeVisible();
  await expect(dialog.getByLabel('Action amount')).toHaveValue('30');
  await expect(dialog.getByLabel('Result')).toHaveValue('cleared the aged backlog');
  await expect(dialog.getByLabel('System')).toHaveValue('DAI');
});

test('AI is offered where the work happens, and there is no standalone destination', async ({ page }) => {
  await page.goto('/assist');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'AI assist' })).toHaveCount(0);

  // The review reads your own record, from the dashboard.
  await page.getByRole('button', { name: 'Review my record' }).click();
  await expect(page.getByText('Steady fiscal work with measurable outcomes.')).toBeVisible();
  await expect(page.getByText(/today \d+ requests?, [\d,]+ of [\d,]+ tokens/)).toBeVisible();

  // Coaching on entry quality sits with the entries.
  await page.goto('/records');
  await page.getByRole('button', { name: 'Coach my entries' }).click();
  await expect(page.getByRole('heading', { name: 'Which entries are weak' })).toBeVisible();
});

test('the owner console shows the gateway key, discovers models, and can switch AI off and on', async ({ page }) => {
  await page.goto('/operator?tab=ai');
  await expect(page.getByText(/key [0-9a-f]{10}/)).toBeVisible();
  await page.getByRole('button', { name: 'Discover' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('button', { name: '+ model-large' })).toBeVisible();
  await page.getByRole('button', { name: '+ model-large' }).click();

  await page.getByRole('switch', { name: 'AI assistance on' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByText('AI settings saved.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Review my record' })).toHaveCount(0);

  await page.goto('/operator?tab=ai');
  await page.getByRole('switch', { name: 'AI assistance on' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByText('AI settings saved.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Review my record' })).toBeVisible();
});

test('the owner console offers only models that read the drafting rules', async ({ page }) => {
  await page.goto('/operator?tab=ai');
  await expect(page.getByLabel('GenAI.mil key for the reach check')).toHaveCount(0);
  await page.getByLabel('Model id').fill('gemini-4-argon');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/gemini-4-argon is on the gateway's assist lane/)).toBeVisible();
  await page.getByRole('button', { name: 'Discover' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('button', { name: '+ gemini-4-argon-withtools' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ gemini-4-argon', exact: true })).toHaveCount(0);
  await expect(page.getByText('Left out: gemini-4-argon, gemini-embedding-2.')).toBeVisible();
});
