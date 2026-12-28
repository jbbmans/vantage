import { expect, test, type Page } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, unique } from './fixtures';

/**
 * The last step of an import of work. The rows Vantage skipped, and the fields it left blank, are listed there with
 * their reasons: once the window closes, only reading the same file again shows them. An import that did not finish is
 * never shown as done.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

/** Opens the import with a sheet Vantage can read by itself, which goes straight to the preview. */
async function previewOf(page: Page, lines: string[]) {
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  const dialog = page.getByRole('dialog');
  await page.getByLabel('Spreadsheet to import').setInputFiles({ name: 'balances.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) });
  await expect(dialog.getByRole('heading', { name: 'Here is exactly what will happen' })).toBeVisible();
  return dialog;
}

test('the last step lists the rows an import skipped and the fields it left blank, each with its reason', async ({ page }) => {
  const tag = unique('DONE').toUpperCase();
  const lines = [
    'Document,Description,Due,Amount',
    `${tag}-1,Clear an aged obligation,2026-12-30,412.50`,
    '1.23457E+14,Settle a travel order,2027-01-15,96.20',
    `${tag}-2,Match a receipt,2027-01-15,12.345`,
    'Total,,,508.70',
  ];
  const dialog = await previewOf(page, lines);
  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();

  await expect(dialog.getByRole('heading', { name: 'Imported' })).toBeVisible();
  await expect(dialog.getByText(/2 new, 0 updated/)).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Rows to check' })).toBeVisible();
  const row = (label: string) => dialog.getByRole('listitem').filter({ hasText: label });
  await expect(row('Skipped · Row 3: 1.23457E+14')).toContainText(/scientific notation/i);
  await expect(row('Field warning · Row 4: 12.345')).toContainText(/amount/i);
  await expect(row('Skipped · Row 5: Total')).toContainText('This row is the sheet’s total, not one of its lines, so it is not imported.');
  await expect(dialog.getByText('3 issues recorded.')).toBeVisible();
  await expect(dialog.getByText(/import history/i)).toHaveCount(0);

  // The manual says how to see the list again: the same file, read again, lists it on the preview and has nothing to import.
  await dialog.getByRole('button', { name: 'Open the queue' }).click();
  await expect(dialog).toHaveCount(0);
  await previewOf(page, lines);
  await expect(dialog.getByRole('heading', { name: 'Rows to check' })).toBeVisible();
  await expect(row('Skipped · Row 3: 1.23457E+14')).toBeVisible();
  await expect(row('Field warning · Row 4: 12.345')).toBeVisible();
  await expect(row('Skipped · Row 5: Total')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Import/ })).toHaveCount(0);
});

test('an import with nothing to check lists nothing on the last step', async ({ page }) => {
  const dialog = await previewOf(page, ['Document,Description', `${unique('CLEAN').toUpperCase()}-1,Clear an aged obligation`]);
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(dialog.getByRole('heading', { name: 'Imported' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Rows to check' })).toHaveCount(0);
  await expect(dialog.getByText(/issues? recorded/)).toHaveCount(0);
});

test('a list the job cut short says how many rows there were in all', async ({ page }) => {
  // The job keeps the first 500 rows to check and counts them all, so its count is the one to give.
  await page.route('**/api/work/imports', async (route) => {
    const answer = await route.fetch();
    const kept = Array.from({ length: 500 }, (_, i) => ({ source_row: i + 2, reason: 'This row has no value in its key column, so nothing identifies it.' }));
    await route.fulfill({ response: answer, json: { ...await answer.json(), rejected_rows: 812, rejections: JSON.stringify(kept) } });
  });
  const dialog = await previewOf(page, ['Document,Description', `${unique('LONG').toUpperCase()}-1,Clear an aged obligation`]);
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(dialog.getByText('812 issues recorded.')).toBeVisible();
  await expect(dialog.getByText('The first 50 of 812 are listed.')).toBeVisible();
  // Counts by reason would be of the 500 kept, not of the 812.
  await expect(dialog.getByRole('list', { name: 'Issues by kind' })).toHaveCount(0);
});

test('an import that did not finish stays on the preview and says so, with no mark that it is done', async ({ page }) => {
  await page.route('**/api/work/imports', async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...await answer.json(), status: 'failed', inserted_rows: 0 } });
  });
  const dialog = await previewOf(page, ['Document,Description', `${unique('FAIL').toUpperCase()}-1,Clear an aged obligation`]);
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(page.getByText('This import did not finish, so nothing was imported. Select Import to run it again.')).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Here is exactly what will happen' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
  await expect(dialog.getByRole('heading', { name: 'Imported' })).toHaveCount(0);
});
