import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, loginAs, registerAs, OPERATOR, unique } from './fixtures';

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};

const CSV = [
  'Document,Description,Due,Amount,Type,Status',
  'WB-100,Clear a long-standing obligation,2026-06-30,1118.38,saved,Open',
  'WB-101,Reconcile a reimbursable order,2026-07-15,25000,reconciled,In progress',
  'WB-102,Chase a missing supporting document,2026-08-01,,,Waiting',
].join('\n');

// Contrast is measured on the page at rest, not halfway through a fade.
test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

test('a spreadsheet is imported through the wizard, and the preview is shown before anything is written', async ({ page }) => {
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/original file is kept unchanged/i)).toBeVisible();

  await page.getByLabel('Spreadsheet to import').setInputFiles({ name: 'queue.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });

  // A sheet Vantage can read by itself goes straight to the preview, which says how it was read and whether the file
  // was scanned, and writes nothing yet.
  const read = dialog.getByRole('note', { name: 'How this sheet was read' });
  await expect(read).toContainText('Document identifies each row');
  await expect(read.getByRole('list', { name: 'What each column was read as' })).toContainText('Description: What the work is');
  await expect(dialog.getByText(/no malware scanner is configured/i)).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Import 3 rows/ })).toBeVisible();

  // The two steps it skipped are one click away, for a sheet it read wrongly.
  await read.getByRole('button', { name: 'Change how it is read' }).click();
  await expect(dialog.getByText(/no malware scanner is configured/i)).toBeVisible();
  await expect(dialog.getByLabel('Heading row')).toHaveValue('1');
  await dialog.getByRole('button', { name: 'Next' }).click();

  await expect(dialog.getByLabel('Which column identifies each row')).toBeVisible();
  await dialog.getByRole('button', { name: 'Preview' }).click();

  await expect(dialog.getByText('New', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Import 3 rows/ })).toBeVisible();
  await dialog.getByRole('button', { name: /Import 3 rows/ }).click();
  await expect(dialog.getByText(/3 new, 0 updated/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Open the queue' }).click();

  await expect(page.getByText('WB-100')).toBeVisible();
  await expect(page.getByText('Clear a long-standing obligation')).toBeVisible();
});

test('the same file imported again changes nothing', async ({ page }) => {
  const upload = async () => {
    const res = await page.request.post('/api/work/sources', {
      headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'queue.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' },
      data: CSV,
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).id as string;
  };
  const plan = (id: string) => ({
    source_file_id: id, sheet_name: 'queue.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit',
    mapping: { Document: 'reference', Description: 'title', Due: 'due_date', Amount: 'amount', Type: 'amount_type', Status: 'state' },
  });

  const first = await page.request.post('/api/work/imports', { headers: H, data: plan(await upload()) });
  const firstJob = await first.json();
  const second = await page.request.post('/api/work/imports', { headers: H, data: plan(await upload()) });
  const secondJob = await second.json();

  expect(secondJob.inserted_rows).toBe(0);
  expect(secondJob.updated_rows).toBe(0);
  expect(secondJob.unchanged_rows).toBe(firstJob.inserted_rows + firstJob.unchanged_rows);
});

test('the preview names what changed in the words the columns were given', async ({ page }) => {
  const reference = unique('WB-NAMES-');
  const book = (due: string, type: string, title: string, office: string) => Buffer.from(['Document,Description,Due,Amount,Type,title,Office', `${reference},Clear a long-standing obligation,${due},1118.38,${type},${title},${office}`].join('\n'));
  const choose = async (buffer: Buffer) => {
    await page.goto('/work/queue');
    await page.getByRole('button', { name: 'Import work' }).first().click();
    await page.getByLabel('Spreadsheet to import').setInputFiles({ name: 'names.csv', mimeType: 'text/csv', buffer });
  };
  const dialog = page.getByRole('dialog');
  await choose(book('2026-06-30', 'saved', 'First look', 'Comptroller'));
  await dialog.getByRole('button', { name: /Import 1 row/ }).click();
  await expect(dialog.getByText(/1 new, 0 updated/)).toBeVisible();

  await choose(book('2026-07-31', 'deobligated', 'Second look', 'Supply'));
  await dialog.getByText('What changed on the 1 updated row', { exact: true }).click();
  const row = dialog.getByRole('listitem').filter({ hasText: reference });
  // A column that was only kept goes by its heading, even one spelled like a field.
  await expect(row).toContainText('Due date, Kind of value, title, Office');
  await expect(row).not.toContainText('due_date');
});

test('a row is claimed, worked and recorded, and the outcome reaches the dashboard once', async ({ page }) => {
  await page.goto('/work/queue');
  const row = page.getByRole('row').filter({ hasText: 'WB-100' }).first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Claim' }).click();
  await expect(page.getByText(/You picked up WB-100/)).toBeVisible();

  await page.getByText('Clear a long-standing obligation').first().click();
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(page.getByRole('heading', { name: 'Clear a long-standing obligation', level: 1 })).toBeVisible();
  await expect(page.getByText('Everything the source said')).toBeVisible();
  const detail = page.getByRole('region', { name: 'What did you do?' });

  await detail.getByLabel('How many').fill('12');
  await detail.getByLabel('Of what').fill('workbench-ULOs');
  await detail.getByLabel(/moved$/).fill('1118.38');
  await detail.getByLabel('Which kind of value').click();
  await page.getByRole('option', { name: 'Saved' }).click();
  await detail.getByLabel('What happened').fill('Confirmed the supporting document and released the balance.');
  await detail.getByLabel('This closes it out').check();
  await detail.getByRole('button', { name: 'Record what you did' }).click();
  await expect(page.getByText(/added to your own record/i)).toBeVisible();

  await page.goto('/');
  const ulos = page.getByRole('button', { name: /workbench-ULOs/ }).first();
  await expect(ulos).toBeVisible();
  await expect(ulos).toContainText('12');
  await expect(ulos).toContainText('1 outcome');

  await ulos.click();
  const drill = page.getByRole('dialog', { name: /What counted toward workbench-ULOs/ });
  await expect(drill.getByText('Clear a long-standing obligation')).toBeVisible();
});

test('what happened says how much the record takes before it is sent, and a longer note is kept on the document alone', async ({ page }) => {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: unique('Long note ') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const item = await made.json();
  const claimed = await page.request.post(`/api/work/items/${item.id}/claim`, { headers: H, data: { version: item.version } });
  expect(claimed.ok(), await claimed.text()).toBeTruthy();
  await page.goto(`/work/items/${item.id}`);
  const form = page.getByRole('region', { name: 'What did you do?' });
  const what = form.getByLabel('What happened');
  await expect(form.getByText('0 of 2,000 characters')).toBeVisible();
  await expect(form.getByLabel('Of what')).toHaveAttribute('maxlength', '60');

  const note = 'n'.repeat(2400);
  const problem = 'Your own record takes 2,000 characters at most.';
  await what.fill(note);
  await expect(form.getByText('2,400 of 2,000 characters')).toBeVisible();
  await expect(form.getByRole('alert')).toContainText(problem);
  await form.getByRole('button', { name: 'Record what you did' }).click();
  await expect(page.getByText(problem, { exact: false })).toHaveCount(2);
  await expect(what).toHaveValue(note);

  await form.getByLabel('Also add this to my own record').uncheck();
  await expect(form.getByText('2,400 of 5,000 characters')).toBeVisible();
  await expect(form.getByRole('alert')).toHaveCount(0);
  await form.getByRole('button', { name: 'Record what you did' }).click();
  await expect(page.getByText('Recorded.', { exact: true })).toBeVisible();
  await expect(what).toHaveValue('');
});

/** Opens a document under a procedure, held by whoever is signed in on the page, with the values `recorded` on it. */
async function openUnder(page: Page, procedure: string, recorded: Array<Record<string, unknown>> = []) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic document', reference: unique('PROC-') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json() as { id: string };
  for (const [path, data] of [['procedure', { key: procedure }], ['claim', {}], ...recorded.map((body) => ['entries', { kind: 'observation', ...body }] as const)] as const) {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  }
  await page.goto(`/work/items/${id}`);
}

test('a quantity is recorded as a count from the box beside it, and a figure typed as money does not become one', async ({ page }) => {
  await openUnder(page, 'invoice_hold');
  await page.getByRole('button', { name: 'Record a value' }).click();
  const form = page.getByRole('region', { name: 'Add to the history' });
  const choose = async (which: string) => {
    await form.getByLabel('Which value').click();
    await page.getByRole('option', { name: which, exact: true }).click();
  };
  await choose('Quantity billed');
  await form.getByLabel('How many').fill('30');
  await form.getByLabel('What you saw').fill('Line 0003 of the invoice.');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(form).toHaveCount(0);
  const entry = page.getByRole('listitem').filter({ hasText: 'recorded quantity billed' });
  await expect(entry).toContainText('quantity billed: 30 (DAI)');
  await expect(entry).toContainText('“Line 0003 of the invoice.”');
  await expect(entry).not.toContainText('$');

  await page.getByRole('button', { name: 'Record a value' }).click();
  await choose('Amount on hold');
  await form.getByLabel('Amount').fill('1,250.00');
  await choose('Billed amount');
  await expect(form.getByLabel('Amount')).toHaveValue('1,250.00');
  await choose('Quantity received');
  await expect(form.getByLabel('How many')).toHaveValue('');
});

test('a chosen value is corrected from the same list, and a quantity as a count', async ({ page }) => {
  const history = page.getByRole('listitem');
  const dialog = page.getByRole('dialog', { name: /^Correct: / });
  const correct = async (shown: string) => {
    const row = history.filter({ hasText: shown }).filter({ has: page.getByRole('button', { name: 'Correct', exact: true }) });
    await row.hover();
    await row.getByRole('button', { name: 'Correct', exact: true }).click();
  };
  const record = async () => {
    await dialog.getByLabel('Why').fill('Read the wrong line.');
    await dialog.getByRole('button', { name: 'Record the correction' }).click();
    await expect(dialog).toHaveCount(0);
  };
  await openUnder(page, 'udou_research', [{ field: 'purchase_method', value_text: 'gpc' }]);
  await correct('purchase method: GPC');
  await dialog.getByRole('combobox', { name: 'Correct value' }).click();
  await page.getByRole('option', { name: 'TDY / DTS', exact: true }).click();
  await record();
  await expect(history.filter({ hasText: 'purchase method: TDY / DTS' })).toContainText('Correction');
  await expect(history.filter({ hasText: 'purchase method: GPC' })).toContainText('Corrected later');

  await openUnder(page, 'invoice_hold', [{ field: 'quantity_billed', value_text: '30' }]);
  await correct('quantity billed: 30');
  await expect(dialog.getByLabel('Correct value')).toHaveAccessibleDescription('A count, not dollars');
  await dialog.getByLabel('Correct value').fill('35');
  await record();
  await expect(history.filter({ hasText: 'quantity billed: 35' })).toContainText('Correction');
});

test('an identifier the spreadsheet mangled is refused with the reason, not repaired', async ({ page }) => {
  const damaged = ['Document,Description', '1.23457E+14,A number Excel turned into a float', 'FINE-1,A row that is fine'].join('\n');
  const res = await page.request.post('/api/work/sources', {
    headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'damaged.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' },
    data: damaged,
  });
  const source = await res.json();
  const preview = await page.request.post('/api/work/imports/preview', {
    headers: H,
    data: { source_file_id: source.id, sheet_name: 'damaged.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: { Document: 'reference', Description: 'title' } },
  });
  const body = await preview.json();
  expect(body.will_insert).toHaveLength(1);
  expect(body.rejections).toHaveLength(1);
  expect(body.rejections[0].reason).toMatch(/scientific notation/i);
  expect(JSON.stringify(body)).not.toMatch(/123457000000000/);
});

test('the queue is keyboard-navigable and a selection copies as pasteable rows', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/work/queue');
  await expect(page.getByText('WB-101')).toBeVisible();

  await page.getByRole('region', { name: 'Work queue rows' }).or(page.locator('[aria-label="Work queue rows"]')).first().click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press('Escape');
  await page.keyboard.press('j');
  await page.keyboard.press(' ');
  await expect(page.getByText('1 selected')).toBeVisible();

  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByText(/1 row copied/)).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard.split('\n')[0]).toContain('Identifier\tWhat it is');
  // The stage is headed by the queue's own word for it.
  await expect(page.getByRole('columnheader', { name: 'Stage' })).toBeVisible();
  expect(clipboard.split('\n')[0].split('\t')).toContain('Stage');
  expect(clipboard.split('\n')).toHaveLength(2);
});

test('KB-10/F5: the queue is one table, sorted from its headers without losing focus, each case a link and each checkbox named', async ({ page }) => {
  await page.goto('/work/queue');
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'WB-101', exact: true })).toBeVisible();
  // One table: the header row stays at the top while the rows scroll, so each cell is read with its column.
  await expect(main.getByRole('table')).toHaveCount(1);
  await expect(main.getByRole('region', { name: 'Work queue rows' }).getByRole('table')).toHaveCount(1);

  const due = main.getByRole('columnheader', { name: 'Sort by Due' });
  const documents = main.getByRole('columnheader', { name: 'Sort by Document' });
  await expect(due).toHaveAttribute('aria-sort', 'ascending');
  await expect(documents).toHaveAttribute('aria-sort', 'none');
  await expect(main.getByRole('columnheader', { name: 'Held by' })).not.toHaveAttribute('aria-sort');

  // Sorting keeps the rows in place while the next order loads, so the header pressed keeps focus.
  const sort = main.getByRole('button', { name: 'Sort by Document' });
  await sort.focus();
  await page.keyboard.press('Enter');
  await expect(documents).toHaveAttribute('aria-sort', 'ascending');
  await expect(due).toHaveAttribute('aria-sort', 'none');
  await expect(sort).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(documents).toHaveAttribute('aria-sort', 'descending');
  await expect(sort).toBeFocused();
  await expect(main.getByRole('region', { name: 'Work queue rows' })).not.toHaveAttribute('aria-busy');
  await expect(main.getByRole('table')).toHaveCSS('opacity', '1');

  await expect(main.getByRole('checkbox', { name: 'Select WB-101, Reconcile a reimbursable order' })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await noSidewaysScroll(page, 'the queue');

  await main.getByRole('link', { name: 'WB-101', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(page.getByRole('heading', { name: 'Reconcile a reimbursable order', level: 1 })).toBeVisible();
});

test('KB-03: the queue’s single keys act only in its rows, and not at all once shortcuts are off', async ({ page }) => {
  const claims: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/work\/items\/[^/]+\/claim$/.test(new URL(r.url()).pathname)) claims.push(r.url()); });
  await page.goto('/work/queue');
  const main = page.getByRole('main');
  const hint = main.getByText('In the rows, j and k move, space selects, Enter opens, c claims.');
  const first = main.getByRole('link', { name: 'WB-101', exact: true });
  await expect(first).toBeVisible();
  await expect(hint).toBeVisible();

  // Outside the rows a letter is only a letter: nothing on the page, and nothing in the buttons above them, claims.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('c');
  await main.getByRole('button', { name: 'Mine' }).focus();
  await page.keyboard.press('c');
  await page.keyboard.press('j');
  await expect(main.getByRole('button', { name: 'Mine' })).toBeFocused();
  await page.waitForTimeout(300);
  expect(claims).toEqual([]);

  const index = Number(await main.getByRole('row').filter({ has: page.getByRole('link', { name: 'WB-101', exact: true }) }).getAttribute('data-index'));
  await first.focus();
  await page.keyboard.press('j');
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('tr')?.getAttribute('data-index'))).toBe(String(index + 1));
  const next = await page.evaluate(() => document.activeElement?.textContent ?? '');
  await page.keyboard.press('c');
  await expect(page.getByText(`You picked up ${next}`)).toBeVisible();
  expect(claims).toHaveLength(1);

  try {
    expect((await page.request.put('/api/me/prefs', { headers: H, data: { shortcuts: false } })).ok()).toBeTruthy();
    await page.reload();
    await expect(first).toBeVisible();
    await expect(hint).toHaveCount(0);
    await first.focus();
    await page.keyboard.press('c');
    await page.keyboard.press('j');
    await expect(first).toBeFocused();
    await page.waitForTimeout(300);
    expect(claims).toHaveLength(1);
  } finally {
    await page.request.put('/api/me/prefs', { headers: H, data: { shortcuts: true } });
  }
});

/** Unclaimed cases of this test's own, due in the order they are named, and the search that finds only them. */
async function openToClaim(page: Page, count: number) {
  const search = unique('KEEPFOCUS-');
  const references = Array.from({ length: count }, (_, i) => `${search}-${i + 1}`);
  for (const [i, reference] of references.entries()) {
    const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic focus check', reference, due_date: `2026-05-0${i + 1}` } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  await page.goto('/work/queue?claimed=nobody');
  const found = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === search);
  await page.getByLabel('Search the queue').fill(search);
  await found;
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(count);
  // Rows take no focus while a search is still on its way.
  await expect(page.getByRole('main').locator('[inert]')).toHaveCount(0);
  return references;
}

test('ticking rows says how many are selected in a region a screen reader is already listening to', async ({ page }) => {
  await openToClaim(page, 2);
  // A live region put on the page with its words already in it is not reliably read, so only those there before count.
  await page.evaluate(() => { for (const el of document.querySelectorAll('main [aria-live="polite"]')) el.setAttribute('data-was-here', ''); });
  const spoken = page.locator('main [data-was-here]').filter({ hasText: /rows? (is|are) selected/ });
  await expect(spoken).toHaveCount(0);
  const boxes = page.getByRole('checkbox', { name: /^Select / });
  await boxes.first().check();
  await expect(spoken).toHaveText('One row is selected.');
  await boxes.last().check();
  await expect(spoken).toHaveText('2 rows are selected.');
  await boxes.last().uncheck();
  await boxes.first().uncheck();
  await expect(spoken).toHaveCount(0);
});

test('a row that leaves “Open to claim” hands focus to the next one, so the keys go on working', async ({ page }) => {
  const claims: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/work\/items\/[^/]+\/claim$/.test(new URL(r.url()).pathname)) claims.push(r.url()); });
  const references = await openToClaim(page, 4);
  const main = page.getByRole('main');
  const link = (i: number) => main.getByRole('link', { name: references[i], exact: true });

  await link(0).focus();
  await page.keyboard.press('c');
  await expect(link(0)).toHaveCount(0);
  await expect(link(1)).toBeFocused();
  await page.keyboard.press('c');
  await expect(link(1)).toHaveCount(0);
  await expect(link(2)).toBeFocused();
  expect(new Set(claims).size).toBe(2);

  // A row's own button takes the row away too.
  await main.getByRole('button', { name: `Mark ${references[2]} done` }).focus();
  await page.keyboard.press('Enter');
  await expect(link(2)).toHaveCount(0);
  await expect(link(3)).toBeFocused();

  // With the last row gone there is no next one: focus is on what the page says instead, a Tab from its button.
  await page.keyboard.press('c');
  await expect(link(3)).toHaveCount(0);
  await expect(main.getByRole('group', { name: 'Nothing matches this view' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(main.getByRole('button', { name: 'Clear the filters' })).toBeFocused();
});

test('a row that leaves the queue takes no focus from someone who has moved on', async ({ page }) => {
  const references = await openToClaim(page, 3);
  const main = page.getByRole('main');
  const link = (i: number) => main.getByRole('link', { name: references[i], exact: true });
  // The claim is held at the network until the person has gone somewhere else.
  let release = () => {};
  await page.route('**/api/work/items/*/claim', async (route) => { await new Promise<void>((go) => { release = go; }); await route.continue(); });
  const claimAndLeave = async (i: number, leave: () => Promise<void>) => {
    await link(i).focus();
    const sent = page.waitForRequest(/\/api\/work\/items\/[^/]+\/claim$/);
    await page.keyboard.press('c');
    await sent;
    await leave();
    release();
    await expect(link(i)).toHaveCount(0);
    await page.waitForTimeout(200);
  };

  // A press on the bar above the page takes no focus of its own, so where they went shows only in the press.
  await claimAndLeave(0, async () => {
    await page.getByRole('banner').getByText('Queue').click();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });
  await expect(link(1)).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.closest('[aria-label="Work queue rows"]') ?? null)).toBeNull();

  await claimAndLeave(1, () => page.getByLabel('Search the queue').focus());
  await expect(page.getByLabel('Search the queue')).toBeFocused();
});

test('on a phone, a card that leaves “Open to claim” hands focus to the next one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const references = await openToClaim(page, 2);
  const cards = page.getByRole('list', { name: 'Work queue cards' });
  await cards.getByRole('listitem').filter({ hasText: references[0] }).getByRole('button', { name: 'Claim', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(cards.getByRole('listitem')).toHaveCount(1);
  await expect(cards.getByRole('button', { name: new RegExp(`^${references[1]}`) })).toBeFocused();
});

test('every row is as tall as the list counts on, whatever is on it, and the row the keys reach is outlined and wholly in sight', async ({ page, browser, baseURL }) => {
  await registerAs(page, unique('rowheights'));
  const long = 'Unliquidated obligation on a purchase order that ran past the end of the year, with the vendor’s last invoice still in dispute';
  for (let n = 0; n < 40; n += 1) {
    const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', reference: `${unique('M67443-26-SU-0012-')}-${n}`, title: `${long} ${n}`, due_date: '2026-01-05' } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  // What an import, a procedure and a reading of the case put on a row, each on its own and together.
  const marks = (on: Page) => on.route((url) => url.pathname === '/api/work/items', async (route) => {
    const res = await route.fetch();
    const body = await res.json() as { items: Array<Record<string, unknown>> };
    body.items.forEach((row, i) => {
      row.amount = -12_345_678.9;
      if (i % 2) row.source_changed_at = '2026-12-01T12:00:00.000Z';
      if (i % 3 === 1) row.procedure_key = 'partial_liquidation';
      if (i % 3 === 2) row.diagnosis = { issue: '2-Way UMT', headline: '2-Way UMT: PO open quantity below DCAS quantity' };
    });
    await route.fulfill({ response: res, json: body });
  });
  const check = async (on: Page, heights: ReadonlyArray<readonly [textSize: string, compact: boolean, tall: number]>) => {
    await marks(on);
    const list = on.getByRole('region', { name: 'Work queue rows' });
    // The row the keys act on, by what is painted: its place in the list, and how far it runs under the list's lower edge.
    const marked = () => list.evaluate((el) => {
      const edge = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
      return [...el.querySelectorAll('tr[data-index]')].filter((row) => getComputedStyle(row).outlineStyle !== 'none')
        .map((row) => ({ index: Number(row.getAttribute('data-index')), under: Math.max(0, Math.floor(row.getBoundingClientRect().bottom - edge)) }));
    });
    for (const [textSize, compact, tall] of heights) {
      expect((await on.request.put('/api/me/prefs', { headers: H, data: { textSize } })).ok()).toBeTruthy();
      const where = `${on === page ? 'a mouse' : 'a finger'}, ${textSize}, ${compact ? 'compact' : 'two lines'}`;
      await on.goto('/work/queue');
      await on.getByLabel(/^Compact rows/).setChecked(compact);
      // Half a pixel for the border the first row shares with the heading over it.
      await expect.poll(() => list.locator('tr[data-index]').evaluateAll((rows, px) => rows.map((row) => row.getBoundingClientRect().height).filter((h) => Math.abs(h - px) > 0.5), tall), { message: where }).toEqual([]);
      expect(await marked(), `${where}: no row is marked while the keys would do nothing`).toEqual([]);
      await list.focus();
      await expect.poll(marked, { message: where }).toEqual([{ index: 0, under: 0 }]);
      for (let n = 0; n < 30; n += 1) await on.keyboard.press('j');
      await expect.poll(marked, { message: where }).toEqual([{ index: 30, under: 0 }]);
    }
  };
  await page.setViewportSize({ width: 1366, height: 768 });
  await check(page, [['standard', false, 52], ['standard', true, 36], ['large', false, 52], ['large', true, 36]]);
  // A tablet with a keyboard: the buttons in a row are as tall as a finger needs, and the row with them.
  const tablet = await browser.newContext({ baseURL, storageState: await page.context().storageState(), hasTouch: true, isMobile: true, viewport: { width: 1366, height: 1024 }, reducedMotion: 'reduce' });
  try { await check(await tablet.newPage(), [['standard', true, 47], ['large', false, 53]]); } finally { await tablet.close(); }
});

test('a document whose sheet changed under its holder says so on its row, however long its title is, and on a compact row too', async ({ page }) => {
  const reference = unique('CHG-').toUpperCase();
  const bringIn = async (amount: string) => {
    const name = `${reference}.csv`;
    const csv = `Document,Description,Amount\n${reference},Unliquidated obligation on a purchase order that ran past the end of the year,${amount}\n`;
    const source = await page.request.post('/api/work/sources', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': name, 'x-unit-id': 'G8', 'x-visibility': 'unit' }, data: csv });
    expect(source.ok(), await source.text()).toBeTruthy();
    const job = await page.request.post('/api/work/imports', { headers: H, data: {
      source_file_id: (await source.json()).id, sheet_name: name, header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: { Document: 'reference', Description: 'title', Amount: 'amount' },
    } });
    expect(job.ok(), await job.text()).toBeTruthy();
    return (await (await page.request.get(`/api/work/items?q=${reference}`)).json()).items[0] as { id: string; version: number };
  };
  const item = await bringIn('1200.00');
  const procedure = await page.request.post(`/api/work/items/${item.id}/procedure`, { headers: H, data: { key: 'umt_2way_po_qty' } });
  expect(procedure.ok(), await procedure.text()).toBeTruthy();
  const { items } = await (await page.request.get(`/api/work/items?q=${reference}`)).json() as { items: Array<{ version: number }> };
  expect((await page.request.post(`/api/work/items/${item.id}/claim`, { headers: H, data: { version: items[0].version } })).ok()).toBeTruthy();
  await bringIn('900.00');

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(reference);
  const row = page.locator('main [data-queue-row]');
  await expect(row).toHaveCount(1);
  // In the row's markup is not enough: what a two-line title cuts off is there as well, and nobody sees it.
  const seen = (mark: ReturnType<Page['locator']>) => mark.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return Boolean(top && el.contains(top));
  });
  await expect.poll(() => seen(row.getByText('Source changed', { exact: true }))).toBe(true);
  expect(Math.floor((await row.boundingBox())!.height), 'the row keeps the height the list counts on').toBe(52);
  await page.getByLabel(/^Compact rows/).check();
  try {
    await expect.poll(async () => Math.floor((await row.boundingBox())?.height ?? 0)).toBe(36);
    await expect.poll(() => seen(row.getByTitle('Source changed'))).toBe(true);
    await expect(row).toContainText('Source changed');
  } finally { await page.getByLabel(/^Compact rows/).uncheck(); }
});
