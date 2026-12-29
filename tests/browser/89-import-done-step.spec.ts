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

  // An updated row that names no change says none was made, not that a value is missing.
  await page.route('**/api/work/imports/preview', async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...await answer.json(), will_update: [{ existing_id: 'same', natural_key: 'ULO-0264', claimed_by: null, changes: [], revisions: [] }] } });
  });
  await previewOf(page, ['Document,Description', `${unique('SAME').toUpperCase()}-1,Clear an aged obligation`]);
  await dialog.getByText('What changed on the 1 updated rows').click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'ULO-0264' })).toHaveText(/no value changed$/);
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

/** The import jobs whose file this is, newest first. */
async function jobsOf(page: Page, sourceId: string) {
  const res = await page.request.get('/api/work/imports');
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json() as Array<{ source_file_id: string; status: string }>).filter((j) => j.source_file_id === sourceId);
}

/** The first import reaches the server and finishes there, and its answer is lost on the way back. */
async function loseFirstAnswer(page: Page) {
  const sent: Array<{ key: string; source: string }> = [];
  await page.route('**/api/work/imports', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    sent.push({ key: (await request.allHeaders())['idempotency-key'], source: (request.postDataJSON() as { source_file_id: string }).source_file_id });
    if (sent.length > 1) return route.fallback();
    await route.fetch();
    return route.abort('connectionreset');
  });
  return sent;
}

test('an import changed after its answer was lost is run as it now stands, not answered with the one before', async ({ page }) => {
  const sent = await loseFirstAnswer(page);
  const reference = `${unique('LOST').toUpperCase()}-1`;
  const dialog = await previewOf(page, ['Document,Description,Office', `${reference},Clear an aged obligation,Travel desk`]);
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(dialog.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();

  // The rows are in, though nobody was told. A column is now read another way.
  await dialog.getByRole('button', { name: 'Back' }).click();
  await dialog.getByRole('combobox', { name: 'What Office means' }).click();
  await page.getByRole('option', { name: 'Of what' }).click();
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(dialog.getByRole('heading', { name: 'Imported' })).toBeVisible();
  await expect(dialog.getByText(/0 new, 1 updated/)).toBeVisible();
  expect(await jobsOf(page, sent[0].source)).toHaveLength(2);
  const found = await (await page.request.get(`/api/work/items?q=${encodeURIComponent(reference)}`)).json() as { items: Array<{ unit_label: string | null }> };
  expect(found.items.map((r) => r.unit_label)).toEqual(['Travel desk']);
});

test('an import sent again unchanged after its answer was lost is made once', async ({ page }) => {
  const sent = await loseFirstAnswer(page);
  const dialog = await previewOf(page, ['Document,Description', `${unique('ONCE').toUpperCase()}-1,Clear an aged obligation`]);
  const go = dialog.getByRole('button', { name: 'Import 1 row' });
  await go.click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(go).toBeEnabled();
  await go.click();
  await expect(dialog.getByRole('heading', { name: 'Imported' })).toBeVisible();
  await expect(dialog.getByText(/1 new, 0 updated/)).toBeVisible();
  expect(sent[1].key).toBe(sent[0].key);
  expect(await jobsOf(page, sent[0].source)).toHaveLength(1);
});

/** Opens the import with a sheet it has questions about, on the step that asks which row holds the headings. */
async function sheetStepOf(page: Page, lines: string[]) {
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  const dialog = page.getByRole('dialog');
  // The first step is where the dialog put focus when it opened, not at its own start.
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).not.toBe('group');
  await page.getByLabel('Spreadsheet to import').setInputFiles({ name: 'questions.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) });
  await expect(dialog.getByRole('heading', { name: 'Which sheet, and where do the headings sit?' })).toBeVisible();
  return dialog;
}

test('one press of Enter moves the import one step, and focus goes to the start of each', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { const path = new URL(r.url()).pathname; if (r.method() === 'POST' && path.startsWith('/api/work/imports')) asked.push(path); });
  // No column says what the work is, so this sheet takes the sheet and column steps.
  const dialog = await sheetStepOf(page, ['Document,Office', `${unique('STEP').toUpperCase()}-1,Travel desk`]);
  const start = (name: string) => dialog.getByRole('group', { name });
  const read = page.evaluate(() => document.activeElement?.getAttribute('aria-label'));

  await dialog.getByRole('button', { name: 'Next' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading', { name: 'What does each column mean?' })).toBeVisible();
  expect(asked, 'the second press previews nothing').toEqual([]);
  await expect(start('What does each column mean?')).toBeFocused();
  expect(await read, 'the step the file opened').toBe('Which sheet, and where do the headings sit?');

  // A preview that is refused stays on its step, and focus stays on the button to press again.
  await page.route('**/api/work/imports/preview', (route) => route.abort('connectionreset'), { times: 1 });
  const preview = dialog.getByRole('button', { name: 'Preview' });
  await preview.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => asked.length).toBe(1);
  await expect(preview).toBeEnabled();
  await expect(preview).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(start('Here is exactly what will happen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Import 1 row' })).toBeVisible();
  expect(asked, 'the press after the preview imports nothing').toEqual(['/api/work/imports/preview', '/api/work/imports/preview']);

  // So does an import that is refused.
  await page.route('**/api/work/imports', (route) => route.abort('connectionreset'), { times: 1 });
  const go = dialog.getByRole('button', { name: 'Import 1 row' });
  await go.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => asked.length).toBe(3);
  await expect(go).not.toHaveAttribute('aria-busy', 'true');
  await expect(go).toBeFocused();

  await dialog.getByRole('button', { name: 'Back' }).focus();
  await page.keyboard.press('Enter');
  await expect(start('What does each column mean?')).toBeFocused();
});

test('what each column means can be scrolled from the keyboard where it is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await sheetStepOf(page, ['Document,Office', `${unique('WIDE').toUpperCase()}-1,Travel desk`]);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('table', { name: 'What each column means' })).toBeVisible();
  const columns = dialog.getByRole('region', { name: 'What each column means' });
  await columns.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => columns.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test('a step of the import opens at its top, however far down the one before was read', async ({ page }) => {
  // A 1366 by 768 screen at twice its size, where the preview is longer than the dialog as well.
  await page.setViewportSize({ width: 683, height: 384 });
  const names = Array.from({ length: 29 }, (_, i) => `Field ${i + 1}`);
  const tag = unique('LONGSTEP').toUpperCase();
  const dialog = await sheetStepOf(page, [['Document', ...names].join(','), ...Array.from({ length: 12 }, (_, i) => [i % 2 ? `${tag}-${i}` : '1.23457E+14', ...names.map((n) => `${n} value`)].join(','))]);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('combobox', { name: 'What Field 29 means' }).scrollIntoViewIfNeeded();
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByRole('button', { name: 'Import 6 rows' })).toBeVisible();
  await expect(dialog.getByText('New', { exact: true })).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog.getByLabel('Which column identifies each row')).toBeInViewport({ ratio: 1 });
});

test('a heading row well down the sheet can be seen in the sample once it is chosen', async ({ page }) => {
  const titles = Array.from({ length: 9 }, (_, i) => `Invented report title line ${i + 1}`);
  const tag = unique('HEAD').toUpperCase();
  const lines = [...titles, 'Voucher,Office', ...Array.from({ length: 12 }, (_, i) => `${tag}-${i + 1},Travel desk`)];
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    const dialog = await sheetStepOf(page, lines);
    const sample = dialog.getByRole('table', { name: 'First rows of the sheet' });
    const heading = sample.getByRole('cell', { name: 'Voucher', exact: true });
    await expect(sample.getByRole('row')).toHaveCount(20);
    await expect(sample.getByText('Invented report title line 1', { exact: true })).toBeInViewport();
    const row = dialog.getByLabel('Heading row');
    await row.fill('10');
    await expect(heading, `at ${width} px`).toBeInViewport({ ratio: 0.9 });
    // The sample scrolls by itself: the number being typed stays where it is, with focus in it.
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport({ ratio: 1 });
    await row.fill('1');
    await expect(sample.getByText('Invented report title line 1', { exact: true })).toBeInViewport({ ratio: 0.9 });
    await page.keyboard.press('Escape');
  }
});
