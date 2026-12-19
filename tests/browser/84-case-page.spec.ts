import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, unique } from './fixtures';

// The case page, short by default: what to do next, the whole sheet row, and the work. Extended view adds the history,
// the diagnosis, the discussion and the rest, and stays on. The queue previews a case without leaving the list.

const H = { 'x-vantage-client': '1' };
test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The fixtures open the whole case; here the short view is under test, so its first visit starts with no choice made.
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('document-view-cleared')) { localStorage.removeItem('vantage.caseView'); sessionStorage.setItem('document-view-cleared', '1'); }
    } catch { /* no storage */ }
  });
});

/** One row imported from a sheet, with columns the queue does not map, so the whole row has something to show. */
async function importRow(page: Page, reference: string) {
  const csv = ['Document,Description,Due,Amount,Vendor,Line,Remarks', `${reference},Clear an aged obligation,2026-12-30,412.50,Acme Supply,0003,Called the vendor twice`].join('\n');
  const source = await page.request.post('/api/work/sources', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'aged.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' }, data: csv });
  expect(source.ok(), await source.text()).toBeTruthy();
  const job = await page.request.post('/api/work/imports', { headers: H, data: {
    source_file_id: (await source.json()).id, sheet_name: 'aged.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit',
    mapping: { Document: 'reference', Description: 'title', Due: 'due_date', Amount: 'amount' },
  } });
  expect(job.ok(), await job.text()).toBeTruthy();
}

async function findInQueue(page: Page, reference: string) {
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  return page.getByRole('row').filter({ hasText: reference });
}

test('a case opens short: what to do next, the whole sheet row, and Extended view for the rest, which stays on', async ({ page }) => {
  const reference = unique('CP-');
  await importRow(page, reference);
  const row = await findInQueue(page, reference);
  await row.getByText('Clear an aged obligation').click();
  await expect(page).toHaveURL(/\/work\/items\//);

  const facts = page.getByRole('region', { name: 'Key facts' });
  await expect(facts).toContainText('Do this next');
  await expect(facts).toContainText('Press Working to take it');
  await expect(facts).toContainText('The sheet row');
  for (const value of ['Acme Supply', '0003', 'Called the vendor twice']) await expect(facts).toContainText(value);
  await expect(facts).toContainText('aged.csv, row 2');
  // The short view leaves the rest out.
  for (const heading of ['History', 'Discussion', 'Who worked this']) await expect(page.getByRole('heading', { name: heading, exact: true })).toHaveCount(0);
  await expect(page.getByText('Everything the source said')).toHaveCount(0);

  // Working takes it, and the next step says what is left.
  await page.getByRole('group', { name: 'Stage' }).getByRole('button', { name: 'Working', exact: true }).click();
  await expect(facts).toContainText('Work it, then press Done');

  const extended = page.getByRole('switch', { name: /Extended view/ });
  await expect(extended).not.toBeChecked();
  await extended.click();
  for (const heading of ['History', 'Discussion', 'Who worked this']) await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: /Extended view/ })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'History', exact: true }).first()).toBeVisible();
});

test('Preview on a queue row shows the case in a side panel, and the list stays where it was', async ({ page }) => {
  const reference = unique('CPV-');
  await importRow(page, reference);
  const row = await findInQueue(page, reference);
  await row.getByRole('button', { name: `Preview ${reference}` }).click();
  const panel = page.getByRole('dialog', { name: reference });
  await expect(panel).toContainText('Clear an aged obligation');
  await expect(panel.getByRole('region', { name: 'Key facts' })).toContainText('Acme Supply');
  await expect(page).toHaveURL(/\/work\/queue/);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel('Search the queue')).toHaveValue(reference);

  await row.getByRole('button', { name: `Preview ${reference}` }).click();
  await panel.getByRole('button', { name: 'Open the document' }).click();
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(page.getByRole('heading', { level: 1, name: 'Clear an aged obligation' })).toBeVisible();
});
