import { expect, test, type Page } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, unique } from './fixtures';

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

async function makeCase(page: Page) {
  const reference = unique('QUEUE-FLOW-');
  const result = await page.request.post('/api/work/items', {
    headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title: 'Synthetic queue check', reference },
  });
  expect(result.ok(), await result.text()).toBeTruthy();
  return reference;
}

test('opening a case and returning keeps search and focus without allowing a filtered queue wipe', async ({ page }) => {
  const reference = await makeCase(page);
  await page.goto('/work/queue');
  const search = page.getByLabel('Search the queue');
  await search.fill(reference);
  const link = page.getByRole('link', { name: reference, exact: true });
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Clear queue', exact: true })).toHaveCount(0);
  await link.click();
  await expect(page.getByRole('button', { name: 'Copy document number' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to queue' }).click();
  await expect(search).toHaveValue(reference);
  await expect(link).toBeFocused();
  expect(page.url()).not.toContain(reference);
});

test('a phone can page past 200, preview a case and return to the first page', async ({ page }) => {
  const reference = await makeCase(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/work/items?*', async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') || 0);
    url.searchParams.set('q', reference);
    url.searchParams.set('offset', '0');
    const response = await route.fetch({ url: url.href });
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, total: 201, offset } });
  });
  await page.goto('/work/queue');
  const cards = page.getByRole('list', { name: 'Work queue cards' });
  await expect(cards.getByRole('button', { name: 'Claim', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText(/Showing 201 to 201 of 201/)).toBeVisible();
  await cards.getByRole('button', { name: 'Preview ' + reference }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Open the document' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByText(/Showing 1 to 1 of 201/)).toBeVisible();
});

test('an imported Working case can be claimed and its amount stays optional', async ({ page }) => {
  const reference = unique('QUEUE-UMT-');
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  const dialog = page.getByRole('dialog');
  const csv = ['Document Number,Condition,UMT Amount,Due Date,Office,Status', reference + ',Synthetic balance check,221.35,2026-06-01,Desk,Waiting'].join('\n');
  await page.getByLabel('Spreadsheet to import').setInputFiles({ name: 'queue-umt.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  // The sheet is read without asking; changing what a column means is behind "Change how it is read".
  await dialog.getByRole('button', { name: 'Change how it is read' }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByLabel('What UMT Amount means')).toContainText('Value');
  await dialog.getByLabel('What Office means').click();
  await page.getByRole('option', { name: 'Of what', exact: true }).click();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByLabel('What Office means')).toContainText('Of what');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await dialog.getByRole('button', { name: 'Open the queue' }).click();
  await page.getByLabel('Search the queue').fill(reference);
  await page.getByRole('link', { name: reference, exact: true }).click();
  const stage = page.getByRole('group', { name: 'Stage', exact: true });
  const working = stage.getByRole('button', { name: 'Working', exact: true });
  await expect(working).toHaveAttribute('aria-pressed', 'true');
  await working.click();
  const form = page.getByRole('region', { name: 'What did you do?' });
  await expect(form.getByLabel(/moved$/)).toHaveValue('');
  await form.getByRole('button', { name: /Use sheet amount/ }).click();
  await expect(form.getByLabel(/moved$/)).toHaveValue('221.35');
});
