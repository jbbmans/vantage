import { expect, test, type Locator, type Page } from '@playwright/test';
import { clearLongAgo, dueLongAgo, ensureSetup, instanceDay, joinUnit, loginAs, OPERATOR, registerAs, unique } from './fixtures';
import { PERMISSIONS } from '../../shared/permissions';

/**
 * The screens a section works in every day, start to finish in as few steps as the work allows. A sheet Vantage can read
 * by itself imports without the questions, from the button or dropped on the queue. One box ticks a page of the queue.
 * Whoever holds a case that follows a procedure gets the step's form first, and recording it leaves the cursor in the
 * next one. Today claims open work, closes plain work and checks a task off on the row.
 */

const H = { 'x-vantage-client': '1' };
test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The fixtures open the whole case; the short view is under test here, so its first visit starts with no choice made.
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('document-view-cleared')) { localStorage.removeItem('vantage.caseView'); sessionStorage.setItem('document-view-cleared', '1'); }
    } catch { /* no storage */ }
  });
});
test.afterEach(clearLongAgo);

const sheet = (tag: string) => ['Document,Description,Due,Amount', `${tag}-1,Clear an aged obligation,2026-12-30,412.50`, `${tag}-2,Settle a travel order,2027-01-15,96.20`].join('\n');
const asFile = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

async function openImport(page: Page) {
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  return page.getByRole('dialog');
}

/** The name of the unit an import is for unless the person says otherwise: their home unit, which other tests may have moved. */
async function homeUnit(page: Page): Promise<string> {
  const me = await (await page.request.get('/api/me')).json();
  const home = (me.memberships as Array<{ unit_id: string; unit_short: string | null; unit_name: string }>).find((m) => m.unit_id === me.homeUnitId);
  expect(home, 'the operator has a home unit').toBeTruthy();
  return home!.unit_short || home!.unit_name;
}

/** From the preview of a sheet read without asking: read the same file again for another unit, or for the person alone. */
async function readFor(page: Page, who: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('note', { name: 'How this sheet was read' }).getByRole('button', { name: 'Change who it is for' }).click();
  await dialog.getByRole('combobox', { name: 'Who is this work for' }).click();
  await page.getByRole('option', { name: who, exact: true }).click();
  await dialog.getByRole('button', { name: 'Read it again' }).click();
}

test('a sheet Vantage can read by itself goes from the file to the preview, which says how it was read and who it is for', async ({ page }) => {
  const tag = unique('FAST').toUpperCase();
  const home = await homeUnit(page);
  const dialog = await openImport(page);
  await page.getByLabel('Spreadsheet to import').setInputFiles(asFile('fast.csv', sheet(tag)));

  // No sheet step and no column step: the next thing shown is what the import would do, for the person's home unit.
  await expect(dialog.getByRole('heading', { name: 'Here is exactly what will happen' })).toBeVisible();
  const read = dialog.getByRole('note', { name: 'How this sheet was read' });
  await expect(read).toContainText('Vantage read this sheet without asking.');
  await expect(read).toContainText('Document identifies each row');
  await expect(read).toContainText(`The work is for ${home}.`);
  await expect(read.getByRole('list', { name: 'What each column was read as' }).getByRole('listitem')).toHaveText(['Document: Reference', 'Description: What the work is', 'Due: Due date', 'Amount: Value']);
  await expect(dialog.getByRole('button', { name: 'Import 2 rows' })).toBeVisible();

  // Who it is for is one link away, and the same file is read again for the new choice with no second trip to the folder.
  await read.getByRole('button', { name: 'Change who it is for' }).click();
  await expect(dialog.getByText('fast.csv is already here.')).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Who is this work for' }).click();
  await page.getByRole('option', { name: 'Just me' }).click();
  await dialog.getByRole('button', { name: 'Read it again' }).click();
  await expect(read).toContainText('The work is for you alone.');
  await readFor(page, OPERATOR.unit_short_name);
  await expect(read).toContainText(`The work is for ${OPERATOR.unit_short_name}.`);

  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();
  await expect(dialog.getByRole('heading', { name: 'Imported' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Open the queue' }).click();
  await page.getByLabel('Search the queue').fill(tag);
  await expect(page.getByRole('link', { name: `${tag}-1`, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: `${tag}-2`, exact: true })).toBeVisible();
});

test('a report dropped on the queue opens the import already reading it, and a sheet that needs the questions still gets them', async ({ page }) => {
  const tag = unique('DROP').toUpperCase();
  const home = await homeUnit(page);
  await page.goto('/work/queue');
  await expect(page.getByRole('button', { name: 'Import work' }).first()).toBeVisible();
  const dragged = await page.evaluateHandle(([name, text]) => {
    const data = new DataTransfer();
    data.items.add(new File([text], name, { type: 'text/csv' }));
    return data;
  }, ['dropped.csv', sheet(tag)]);
  await page.dispatchEvent('body', 'dragenter', { dataTransfer: dragged });
  await expect(page.getByText('Drop the report to import it')).toBeVisible();
  await page.dispatchEvent('body', 'dragover', { dataTransfer: dragged });
  await page.dispatchEvent('body', 'drop', { dataTransfer: dragged });

  // A dropped file never passed the step that asks who it is for, so the preview says: the person's home unit.
  const dialog = page.getByRole('dialog');
  const read = dialog.getByRole('note', { name: 'How this sheet was read' });
  await expect(read).toContainText(`The work is for ${home}.`);
  // Nobody pressed anything to get here, so focus is not moved to the start of the step as it is after a press.
  await expect(dialog.getByRole('group', { name: 'Here is exactly what will happen' })).not.toBeFocused();
  await expect(page.getByText('Drop the report to import it')).toHaveCount(0);
  await readFor(page, OPERATOR.unit_short_name);
  await expect(read).toContainText(`The work is for ${OPERATOR.unit_short_name}.`);
  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();
  await dialog.getByRole('button', { name: 'Open the queue' }).click();
  await page.getByLabel('Search the queue').fill(tag);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(2);

  // Headings three rows down are not guessed at: the sheet step asks where they sit, as it always has.
  await page.getByRole('button', { name: 'Import work' }).first().click();
  await page.getByLabel('Spreadsheet to import').setInputFiles(asFile('lower.csv', ['FY26 report,,,', 'Printed 2026-12-17,,,', 'Document,Description,Due,Amount', `${tag}-9,One more,2026-12-30,10`].join('\n')));
  await expect(dialog.getByRole('heading', { name: 'Which sheet, and where do the headings sit?' })).toBeVisible();
  await expect(dialog.getByRole('note', { name: 'How this sheet was read' })).toHaveCount(0);
  await expect(dialog.getByLabel('Heading row')).toBeVisible();
});

test('the box in the queue’s heading ticks every row on the page, shows when only some are ticked, and clears them', async ({ page }) => {
  const tag = unique('PAGE-');
  for (const n of [1, 2, 3]) {
    const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: `Synthetic page check ${n}`, reference: `${tag}-${n}` } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(tag);
  const rows = page.getByRole('checkbox', { name: /^Select / });
  await expect(rows).toHaveCount(3);
  const every = page.getByRole('checkbox', { name: 'Every row on this page' });
  const bar = page.getByRole('region', { name: 'Selected rows' });

  await every.check();
  await expect(bar).toContainText('3 selected');
  for (const box of await rows.all()) await expect(box).toBeChecked();

  // One row unticked: the heading's box says some, not all, and a click on it ticks the rest.
  await rows.first().uncheck();
  await expect(bar).toContainText('2 selected');
  await expect(every).not.toBeChecked();
  expect(await every.evaluate((el: HTMLInputElement) => el.indeterminate)).toBe(true);
  await every.click();
  await expect(bar).toContainText('3 selected');
  await expect(every).toBeChecked();

  await every.click();
  await expect(bar).toHaveCount(0);
  for (const box of await rows.all()) await expect(box).not.toBeChecked();
});

test('a page of more than one change can take copies whole, and one button brings it to the first 100 to assign', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const tag = unique('FULL').toUpperCase();
  const csv = ['Document,Description,Due', ...Array.from({ length: 101 }, (_, n) => `${tag}-${String(n + 1).padStart(3, '0')},Synthetic full page check,2027-01-15`)].join('\n');
  const source = await page.request.post('/api/work/sources', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'full.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' }, data: csv });
  expect(source.ok(), await source.text()).toBeTruthy();
  const job = await page.request.post('/api/work/imports', { headers: H, data: {
    source_file_id: (await source.json()).id, sheet_name: 'full.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit',
    mapping: { Document: 'reference', Description: 'title', Due: 'due_date' },
  } });
  expect(job.ok(), await job.text()).toBeTruthy();
  const { items } = await (await page.request.get(`/api/work/items?q=${tag}&limit=200`)).json() as { items: Array<{ id: string }> };
  expect(items).toHaveLength(101);

  try {
    await page.goto('/work/queue');
    // Handing out more than one change takes starts here: under All open work the assigned documents stay in the list, still first.
    const open = page.getByRole('group', { name: 'Whose work' }).getByRole('button', { name: 'Open to claim' });
    await open.click();
    await expect(open).toHaveAttribute('aria-pressed', 'true');
    // On its own this test's rows are the whole queue, so the count reads the same before the search lands; a new search clears the ticks.
    const searched = page.waitForResponse((res) => res.url().includes('/api/work/items?') && res.url().includes(`q=${tag}`));
    await page.getByLabel('Search the queue').fill(tag);
    await searched;
    await expect(page.getByText('101 documents in this view.')).toBeVisible();
    const bar = page.getByRole('region', { name: 'Selected rows' });
    await page.getByRole('checkbox', { name: 'Every row on this page' }).check();
    await expect(bar).toContainText('101 selected');

    // Copying has no such limit: all 101 rows go to the clipboard, under their heading.
    await bar.getByRole('button', { name: 'Copy' }).click();
    await expect(page.getByRole('status').filter({ hasText: '101 rows copied.' })).toBeVisible();
    expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')).toHaveLength(102);

    // The first 100 as the list shows them stay ticked, the keyboard stays on the bar, and Assign to is there.
    await expect(bar.getByRole('button', { name: 'Assign to' })).toHaveCount(0);
    // Under the bar, with the sentence that says why Update selected is off: beside the cards the bar stays one row.
    const keep = page.getByRole('button', { name: 'Keep the first 100' });
    await expect(keep).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Update selected' })).toHaveAccessibleDescription('Select up to 100 documents to update together.');
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 500, height: 800 });
    await expect(bar).toContainText('101 selected');
    expect((await bar.boundingBox())!.height, 'one row, the sentence under it').toBeLessThanOrEqual(76);
    await page.setViewportSize(size);
    await expect(page.getByRole('checkbox', { name: 'Every row on this page' })).toBeChecked();
    await keep.click();
    await expect(bar).toContainText('100 selected');
    await expect(bar).toBeFocused();
    await expect(keep).toHaveCount(0);
    await expect(bar.getByRole('button', { name: 'Update selected' })).toBeEnabled();
    await page.getByRole('region', { name: 'Work queue rows' }).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    const row = (n: number) => page.locator(`tr[aria-rowindex="${n + 1}"]`).getByRole('checkbox');
    await expect(row(101)).not.toBeChecked();
    await expect(row(100)).toBeChecked();

    await bar.getByRole('button', { name: 'Assign to' }).click();
    await page.getByRole('menuitem', { name: OPERATOR.last_name }).click();
    await expect(page.getByRole('status').filter({ hasText: '100 documents are with' })).toBeVisible();

    // Assigned documents leave Open to claim, so the heading's box now ticks only the rest of the page.
    await expect(bar).toHaveCount(0);
    await expect(page.getByText('1 document in this view.')).toBeVisible();
    await page.getByRole('checkbox', { name: 'Every row on this page' }).check();
    await expect(bar).toContainText('1 selected');
    await bar.getByRole('button', { name: 'Assign to' }).click();
    await page.getByRole('menuitem', { name: OPERATOR.last_name }).click();
    await expect(page.getByRole('status').filter({ hasText: 'is with' })).toBeVisible();
    await expect(bar).toHaveCount(0);
  } finally {
    // The rest of this file reads the same unit's lists, so the page of work goes when the test is done with it.
    await page.request.post('/api/work/items/delete', { headers: H, data: { ids: items.map((item) => item.id) } });
  }
});

test('whoever holds a procedure case gets the step’s form first, and recording it leaves the cursor in the next step', async ({ page }) => {
  const reference = unique('STEP-');
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic step-first check', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  for (const [path, data] of [['procedure', { key: 'umt_2way_po_qty' }], ['claim', {}]] as const) {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  }

  await page.goto(`/work/items/${id}`);
  const step = page.getByRole('region', { name: 'Step: Identify the item' });
  const facts = page.getByRole('region', { name: 'Key facts' });
  await expect(step).toBeVisible();
  // The form is above the sheet row, says what to do in a sentence, and the page does not say "do this next" twice.
  await expect(step).toContainText('Record the document number');
  expect((await step.boundingBox())!.y).toBeLessThan((await facts.boundingBox())!.y);
  await expect(page.getByText('Do this next')).toHaveCount(0);
  // One Copy button, in the heading beside the document number, which is above the form.
  const copy = page.getByRole('button', { name: 'Copy document number' });
  await expect(copy).toHaveCount(1);
  expect((await copy.boundingBox())!.y).toBeLessThan((await step.boundingBox())!.y);

  await step.getByLabel('Document number').fill(reference);
  await step.getByLabel('UMT source amount').fill('412.50');
  await step.getByRole('button', { name: 'Record what you found' }).click();
  const next = page.getByRole('region', { name: 'Step: Research the award and invoices' });
  await expect(next).toBeVisible();
  await expect(next.getByLabel('Current award amount')).toBeFocused();

  // The whole case is one switch away in the heading, and the foot of the short view says so.
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the history, diagnosis and discussion' }).click();
  await expect(page.getByRole('switch', { name: /Extended view/ })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'History', exact: true }).first()).toBeVisible();
  await expect(page.getByText('This is the short view.')).toHaveCount(0);
});

test('Today claims open work, closes plain work and checks a task off on the row, and a finished task opens the log with its title', async ({ page }) => {
  const reference = unique('TODAY-');
  const task = unique('Send the status notes ');
  // Due long ago, so both are first in lists that other tests have filled.
  const { id } = await dueLongAgo(page, { title: 'Synthetic one-click check', reference, due_date: '2001-01-01' });
  const added = await page.request.post('/api/records/tasks', { headers: H, data: { visibility: 'private', title: task, due_date: '2001-01-01' } });
  expect(added.status(), await added.text()).toBe(201);

  // Looked at first, in nobody's hands yet.
  await page.goto(`/work/items/${id}`);
  const heldBy = (whom: string) => expect(page.getByRole('main').locator('dl').filter({ hasText: 'Held by' }).first()).toContainText(`Held by ${whom}`);
  await heldBy('Nobody yet');
  const today = page.getByRole('link', { name: 'Today', exact: true }).first();
  await today.click();
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toBeVisible();

  // Claim from "Open to claim": the case moves into Needs you without the page being left.
  await page.getByRole('button', { name: `Claim ${reference}` }).click();
  await expect(page.getByRole('status').filter({ hasText: `You picked up ${reference}. It is on your assigned list now.` })).toBeVisible();
  const done = needs.getByRole('button', { name: `Mark ${reference} done` });
  await expect(done).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  // Its own page, opened again from the row, says so too.
  await needs.getByRole('link', { name: new RegExp(reference) }).click();
  await heldBy('You');
  await today.click();

  // It follows no procedure, so Done on the row closes it.
  await done.click();
  await expect(page.getByRole('status').filter({ hasText: `${reference} is done.` })).toBeVisible();
  await expect(needs.getByText(reference, { exact: true })).toHaveCount(0);
  expect((await (await page.request.get(`/api/work/items/${id}`)).json()).case.stage).toBe('resolved');

  // A task is checked off with its circle, and the notice offers to log it with the title already typed.
  await needs.getByRole('button', { name: `Complete task: ${task}` }).click();
  const notice = page.getByRole('status').filter({ hasText: 'Task done.' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Log it' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox').first()).toHaveValue(task);
  await page.keyboard.press('Escape');
  await expect(needs.getByText(task)).toHaveCount(0);
});

test('on Today, the link on the Open to claim panel is named for the view of the queue it opens', async ({ page }) => {
  // Due long ago and held by nobody, so the panel has something to show whatever other tests have left.
  await dueLongAgo(page, { title: 'Synthetic link check', reference: unique('LINK-'), due_date: '2001-01-01' });

  await page.goto('/');
  const link = page.locator('a[href="/work/queue?claimed=nobody"]').filter({ hasText: /^All / });
  await expect(link).toBeVisible();
  const words = (await link.innerText()).toLowerCase();
  await link.click();
  const view = page.getByRole('group', { name: 'Whose work' }).locator('button[aria-pressed="true"]');
  await expect(view).toHaveText('Open to claim');
  expect(words).toContain((await view.innerText()).toLowerCase());
});

test('each one-click move on Today is one click to take back: Undo releases the claim, reopens the case and unchecks the task', async ({ page }) => {
  const reference = unique('UNDO-');
  const task = unique('File the trip report ');
  const { id } = await dueLongAgo(page, { title: 'Synthetic undo check', reference, due_date: '2001-01-01' });
  const added = await page.request.post('/api/records/tasks', { headers: H, data: { visibility: 'private', title: task, due_date: '2001-01-01' } });
  expect(added.status(), await added.text()).toBe(201);
  const { id: taskId } = await added.json();
  const now = async () => (await (await page.request.get(`/api/work/items/${id}`)).json()) as { item: { claimed_by: string | null }; case: { stage: string } };
  const notice = (text: string) => page.getByRole('status').filter({ hasText: text });

  await page.goto('/');
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs).toBeVisible();

  // A claim taken back: the case is in the queue again, in nobody's hands.
  await page.getByRole('button', { name: `Claim ${reference}` }).click();
  await notice(`You picked up ${reference}.`).getByRole('button', { name: 'Undo' }).click();
  await expect(notice(`${reference} is back in the queue.`)).toBeVisible();
  expect((await now()).item.claimed_by).toBeNull();

  // Claimed again and marked done by a slip of the hand: Undo opens it again at the stage it was at, in the same hands.
  await page.getByRole('button', { name: `Claim ${reference}` }).click();
  const done = needs.getByRole('button', { name: `Mark ${reference} done` });
  await expect(done).toBeVisible();
  const before = await now();
  await done.click();
  await notice(`${reference} is done.`).getByRole('button', { name: 'Undo' }).click();
  await expect(notice(`${reference} is open again.`)).toBeVisible();
  const after = await now();
  expect(after.case.stage).toBe(before.case.stage);
  expect(after.item.claimed_by).toBe(before.item.claimed_by);
  await expect(done).toBeVisible();

  // A task checked off by a slip is open again; Log it is still offered beside Undo.
  const check = needs.getByRole('button', { name: `Complete task: ${task}` });
  await check.click();
  await expect(notice('Task done.').getByRole('button', { name: 'Log it' })).toBeVisible();
  await notice('Task done.').getByRole('button', { name: 'Undo' }).click();
  await expect(notice('Task open again.')).toBeVisible();
  await expect(check).toBeVisible();
  // Left open, it would stand first on this person's Today for every test after this one.
  expect((await page.request.delete(`/api/records/tasks/${taskId}`, { headers: H })).ok()).toBeTruthy();

  // The document keeps both, and says the close was undone, not that it was corrected.
  await page.evaluate(() => localStorage.setItem('vantage.caseView', 'extended'));
  await page.goto(`/work/items/${id}`);
  const history = page.locator('li').filter({ has: page.locator('time') });
  await expect(history.filter({ hasText: 'undid the close and reopened this' })).toBeVisible();
  await expect(history.filter({ hasText: 'resolved this' }).getByText('Undone', { exact: true })).toBeVisible();
  await expect(page.getByText(/^(Corrected later|Correction)$/)).toHaveCount(0);
});

test('coming back to Today with the browser finds the whole list still open where it was left, and a new visit starts short', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const marine = await context.newPage();
  await registerAs(marine, unique('today'));
  const tag = unique('Due today ');
  for (let n = 1; n <= 12; n += 1) {
    const made = await marine.request.post('/api/records/tasks', { headers: H, data: { title: `${tag} ${String(n).padStart(2, '0')}`, visibility: 'private', due_date: instanceDay() } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  await marine.goto('/');
  const needs = marine.getByRole('region', { name: 'Needs you' });
  const rows = needs.getByRole('listitem');
  await expect(rows).toHaveCount(8);
  await needs.getByRole('button', { name: /^Show all \d+$/ }).click();
  await expect(rows.nth(11)).toBeVisible();
  const last = rows.filter({ hasText: tag }).last().getByRole('link').first();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(marine).toHaveURL(/\/records\/tasks/);
  await expect(needs).toHaveCount(0);
  await marine.goBack();
  await expect(needs.getByRole('button', { name: 'Show fewer' })).toBeVisible();
  await expect(last).toBeInViewport();

  await marine.getByRole('button', { name: 'Find work' }).click();
  await expect(needs).toHaveCount(0);
  await marine.getByRole('link', { name: 'Today', exact: true }).first().click();
  await expect(needs.getByRole('button', { name: /^Show all \d+$/ })).toBeVisible();
  await expect(rows).toHaveCount(8);
  await context.close();
});

test('a person in no unit yet is shown on Today how to join one, and joining with the code takes the box away', async ({ page, browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const newcomer = await context.newPage();
  try {
    await registerAs(newcomer, unique('newcomer'));
    await expect(newcomer.getByRole('heading', { name: 'Join your unit' })).toBeVisible();
    // The one join box on Today is the panel's.
    const panel = newcomer.locator('form').filter({ has: newcomer.getByLabel('Join code') });
    const made = await page.request.post('/api/org/units/G8/join-codes', { headers: H, data: { max_uses: 1 } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const { code } = await made.json();
    await panel.getByLabel('Join code').fill(code);
    await panel.getByRole('button', { name: 'Continue' }).click();
    await newcomer.getByRole('alertdialog').or(newcomer.getByRole('dialog')).getByRole('button', { name: 'Join', exact: true }).click();
    await expect(newcomer.getByRole('status').filter({ hasText: /^You joined / }).first()).toBeVisible();
    await expect(newcomer.getByRole('heading', { name: 'Join your unit' })).toHaveCount(0);
  } finally { await context.close(); }
});

test('compact rows fit one line to a case, the whole cell around a tick box answers the click, and the choice is kept', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const tag = unique('ROWS-');
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic row check with a title long enough to need a second line in the column', reference: `${tag}-1` } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(tag);
  const box = page.getByRole('checkbox', { name: /^Select / });
  await expect(box).toHaveCount(1);
  // The rows take clicks once the search has caught up with what was typed (the body is inert until then).
  await expect(page.locator('main table tbody[inert]')).toHaveCount(0);
  // Whole pixels: a collapsed border adds half of one to the box.
  // No box for a moment, as while the table is drawn again after a reload, reads as 0 and is asked for again.
  const height = async () => Math.floor((await page.locator('main table tbody tr:not([aria-hidden])').first().boundingBox())?.height ?? 0);
  expect(await height()).toBe(52);
  // The box is drawn at 16 pixels, and a click anywhere in its cell, not only on the box, ticks it.
  expect(Math.round((await box.boundingBox())!.width)).toBe(16);
  // Clicked near the cell's edge, well off the box itself; read again each time, as the selection bar moves the table.
  const edge = async () => { const cell = (await box.locator('xpath=ancestor::label[1]').boundingBox())!; expect(cell.width).toBeGreaterThanOrEqual(24); await page.mouse.click(cell.x + 3, cell.y + cell.height / 2); };
  await edge();
  await expect(box).toBeChecked();
  await edge();
  await expect(box).not.toBeChecked();

  await page.getByLabel(/^Compact rows/).check();
  await expect.poll(height).toBe(36);
  await page.reload();
  await page.getByLabel('Search the queue').fill(tag);
  await expect(box).toHaveCount(1);
  await expect(page.locator('main table tbody[inert]')).toHaveCount(0);
  await expect(page.getByLabel(/^Compact rows/)).toBeChecked();
  await expect.poll(height).toBe(36);
  await page.getByLabel(/^Compact rows/).uncheck();
  await expect.poll(height).toBe(52);
});

test('Workload links a document only where its reader can open it: a team’s own document is listed without a link', async ({ page, browser }) => {
  const short = `W${unique('').slice(-4).toUpperCase()}`;
  const post = async (path: string, data: Record<string, unknown>) => {
    const made = await page.request.post(path, { headers: H, data });
    expect(made.ok(), await made.text()).toBeTruthy();
    return (await made.json()).id as string;
  };
  const teamId = await post('/api/org/units', { name: `Workload Team ${short}`, short_name: short, parent_id: 'G8' });
  // Due long ago, so both are first in lists that other tests have filled.
  const add = async (unit: string, reference: string) => (await dueLongAgo(page, { unit_id: unit, visibility: 'unit', title: 'Synthetic workload check', reference, due_date: '1999-01-01' })).id;
  const theirs = await add(teamId, `${short}-TEAM`);
  const ours = await add('G8', `${short}-OWN`);

  // Whoever creates a unit is a member of it, so the page is read by another leader: G8's, with a role that reaches down.
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const lead = await context.newPage();
  try {
    await registerAs(lead, unique('worklead'));
    await joinUnit(page.request, lead.request);
    const me = await (await lead.request.get('/api/me')).json();
    const role = await post('/api/org/roles', { unit_id: 'G8', name: `Lead ${short}`, position: 50, permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS });
    const given = await page.request.post(`/api/org/team/${me.user.id}/roles`, { headers: H, data: { role_id: role, unit_id: 'G8' } });
    expect(given.ok(), await given.text()).toBeTruthy();
    expect((await lead.request.get(`/api/work/items/${theirs}`)).status(), 'the leader is not a member of the team').toBe(403);

    await lead.goto('/team/workload');
    const row = (reference: string) => lead.locator('section.card').filter({ has: lead.getByRole('heading', { name: 'Unassigned', exact: true }) }).getByRole('listitem').filter({ hasText: reference });
    await expect(row(`${short}-OWN`).getByRole('link')).toHaveAttribute('href', `/work/items/${ours}`);
    await expect(row(`${short}-TEAM`)).toContainText('Synthetic workload check');
    await expect(row(`${short}-TEAM`).getByRole('link')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('Needs a decision says how much it leaves out, on Workload and on Today', async ({ page }) => {
  const short = `N${unique('').slice(-4).toUpperCase()}`;
  const made = await page.request.post('/api/org/units', { headers: H, data: { name: `Decision Team ${short}`, short_name: short, parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const team = (await made.json()).id as string;
  for (let n = 1; n <= 7; n += 1) {
    await dueLongAgo(page, { unit_id: team, visibility: 'unit', title: 'Synthetic overdue check', reference: `${short}-${n}`, due_date: `1998-01-0${8 - n}` });
  }
  const panel = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Needs a decision', exact: true }) });
  await page.goto(`/team/workload?unit=${team}`);
  await expect(panel.getByRole('listitem')).toHaveCount(6);
  await expect(panel.getByRole('listitem').first()).toContainText(`${short}-7`);
  await expect(panel).toContainText('Showing 6 of 7, soonest due first.');
  await page.goto('/');
  await expect(panel).toContainText(/Showing 6 of \d+, soonest due first\./);
});

test('a sixty-character document number with no space in it wraps on a phone, on Today, in Deleted work and in what the source said', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const tag = unique('WIDE').toUpperCase();
  const reference = tag.padEnd(60, 'X7');
  const noSidewaysScroll = async (what: string) => {
    const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
  };
  // The page clips what runs past its edge, so each number is also measured against the box that holds it.
  const within = async (text: Locator, holder: Locator, what: string) => {
    await expect(text).toBeVisible();
    const [inner, outer] = [(await text.boundingBox())!, (await holder.boundingBox())!];
    expect(inner.x + inner.width, `${what} runs past the edge of its box`).toBeLessThanOrEqual(outer.x + outer.width + 1);
    expect(await text.evaluate((el) => el.scrollWidth - el.clientWidth), `${what} is cut off`).toBeLessThanOrEqual(1);
  };

  // On Today the number ends before the row's own button starts.
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic wide number', reference, due_date: '1999-01-01' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  await page.goto('/');
  const claim = page.getByRole('button', { name: `Claim ${reference}` });
  await expect(claim).toBeVisible();
  const row = page.getByRole('listitem').filter({ has: claim });
  await within(row.getByText(reference, { exact: true }), row.getByRole('link'), 'the number on Today');
  await noSidewaysScroll('Today');

  // Deleted work shows the whole number, beside its Restore button.
  expect((await page.request.post('/api/work/items/delete', { headers: H, data: { ids: [id] } })).ok()).toBeTruthy();
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  const deleted = page.getByRole('dialog', { name: 'Deleted work' }).getByRole('listitem').filter({ has: page.getByRole('button', { name: `Restore ${reference}` }) });
  await within(deleted.getByText(reference, { exact: true }), deleted.locator('> div'), 'the number in Deleted work');
  await noSidewaysScroll('Deleted work');
  await page.keyboard.press('Escape');

  // An imported row keeps every cell as it came, and a short heading beside a long value keeps its words whole.
  const dialog = await openImport(page);
  await page.getByLabel('Spreadsheet to import').setInputFiles(asFile(`wide_${reference}.csv`, ['Document,Description,Due,Amount', `${tag}-1${reference},Synthetic wide row,2026-12-30,412.50`].join('\n')));
  await dialog.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(dialog.getByRole('heading', { name: 'Imported' })).toBeVisible();
  const found = await (await page.request.get(`/api/work/items?q=${tag}-1`)).json();
  await page.goto(`/work/items/${found.items[0].id}`);
  await page.getByText('Everything the source said').click();
  const aside = page.getByRole('complementary', { name: 'About this work' });
  const from = aside.locator('p').filter({ hasText: 'The original file is kept unchanged.' });
  await within(from, aside, 'the name of the file it came from');
  const cells = aside.locator('dl > div');
  const cell = cells.filter({ hasText: reference });
  await within(cell.locator('dd'), cell, 'the number in what the source said');
  expect((await cell.locator('dt').boundingBox())!.height, 'the heading stays on one line').toBeLessThan(24);
  await noSidewaysScroll('the case page');
});
