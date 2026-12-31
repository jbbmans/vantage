import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, holdAnswer, registerAs, unique } from './fixtures';
import { writeWorkbook } from '../../server/lib/workbook.ts';

/**
 * Import, export and download (ADR-0019). A workbook comes in through a review that says what each row is and
 * where it goes: awards as awards, courses as training, duty as duty and never an Activity. A row that only reads
 * like an award is offered as one and goes in as one only when its owner says so. A row that cannot be read is fixed on
 * the review. The import can be undone. A person exports the categories they choose, and downloads one record from its
 * page. Each Marine here is new, so what they see is only what the test gave them.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).include('[role="dialog"]').exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};
const list = async (page: Page, table: string) => {
  const res = await page.request.get(`/api/records/${table}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()) as Array<Record<string, unknown>>;
};

const workbook = () => writeWorkbook([
  { name: 'Awards', rows: [['Name', 'Type', 'Status', 'Date'], ['Navy and Marine Corps Achievement Medal', 'Personal', 'presented', '2026-05-01']] },
  { name: 'Training', rows: [['Title', 'Date', 'Hours'], [`MarineNet Fiscal Law ${'x'.repeat(300)}`, '03/32/2026', 8]] },
  { name: 'Duty', rows: [['Date', 'Duty', 'Hours'], ['2026-03-01', 'Officer of the Day', 24]] },
  { name: 'Log', rows: [['Title', 'Date'], ['Received the Navy Achievement Medal at formation', '2026-06-02'], ['Reconciled 40 ULOs', '2026-06-01']] },
]);

test('a workbook comes in through its review: each record keeps its type, a fix and a suggestion are the Marine’s, and undo puts it back', async ({ page }) => {
  await registerAs(page, unique('importer'));
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'my records.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook() });

  await expect(dialog.getByRole('heading', { name: 'What each sheet holds' })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Read Awards as' })).toHaveText('Awards');
  await expect(dialog.getByRole('combobox', { name: 'Read Duty as' })).toHaveText('Duty');
  for (const group of ['Awards', 'Training', 'Activities', 'Duty']) await expect(dialog.getByRole('heading', { name: new RegExp(`^${group}`), level: 4 })).toBeVisible();
  // Duty is read as duty (ADR-0023): with no unit and no times it needs a fix before it can go in, and it never becomes an Activity.
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Officer of the Day' }).getByText('Needs a fix')).toBeVisible();
  expect(await axe(page), 'the review').toEqual([]);

  // The course's date cannot be read: fixed on the review. That shows its title is too long; fixing that keeps the date.
  const course = dialog.getByRole('listitem').filter({ hasText: 'MarineNet Fiscal Law' });
  await expect(course.getByText('Needs a fix')).toBeVisible();
  await course.getByRole('button', { name: 'Fix' }).click();
  await course.getByLabel('Date', { exact: true }).fill('2026-03-31');
  await course.getByRole('button', { name: 'Apply' }).click();
  await expect(course.getByText(/title:/i)).toBeVisible();
  await course.getByRole('button', { name: 'Fix' }).click();
  await course.getByLabel('Title', { exact: true }).fill('MarineNet Fiscal Law');
  await course.getByRole('button', { name: 'Apply' }).click();
  await expect(course.getByText('New', { exact: true })).toBeVisible();

  const medal = dialog.getByRole('listitem').filter({ hasText: 'Received the Navy Achievement Medal' });
  await medal.getByRole('button', { name: 'Import as award' }).click();
  await expect(dialog.getByRole('heading', { name: /^Awards/, level: 4 }).locator('..').getByText('Received the Navy Achievement Medal at formation')).toBeVisible();

  await dialog.getByRole('button', { name: 'Import 4 records' }).click();
  await expect(dialog.getByRole('heading', { name: 'Imported.' })).toBeFocused();
  await expect(dialog.getByText(/^Added .*2 awards/)).toBeVisible();
  expect((await list(page, 'awards')).map((a) => a.name).sort()).toEqual(['Navy and Marine Corps Achievement Medal', 'Received the Navy Achievement Medal at formation']);
  expect((await list(page, 'trainings')).map((t) => [t.title, t.date])).toEqual([['MarineNet Fiscal Law', '2026-03-31']]);
  const activities = await list(page, 'activities');
  expect(activities.map((a) => a.title)).toEqual(['Reconciled 40 ULOs']);

  // Undo: what it added is removed, and the page says what can be brought back and how.
  await dialog.getByRole('button', { name: 'Undo this import' }).click();
  await expect(dialog.getByRole('heading', { name: 'This import was undone.' })).toBeVisible();
  await expect(dialog.getByText('4 records were removed.')).toBeVisible();
  await expect(dialog.getByText('Only activities can be restored from Records, for 30 days. Import the file again to bring the rest back.')).toBeVisible();
  expect(await list(page, 'awards')).toEqual([]);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: 'Recent imports' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'my records.xlsx' }).getByText('Undone')).toBeVisible();
});

test('an import or an undo whose answer is lost shows what became of it, and one that never arrived keeps the review', async ({ page }) => {
  await registerAs(page, unique('lostanswer'));
  // The server does the work and the connection drops before its answer; or the request never arrives.
  const lost = async (route: Route) => { await route.fetch(); await route.abort('connectionreset'); };
  const gone = (route: Route) => route.abort('internetdisconnected');
  const csv = (...names: string[]) => Buffer.from(['Name,Type,Status,Date', ...names.map((n) => `${n},certificate,presented,2026-02-02`)].join('\n'));
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'awards.csv', mimeType: 'text/csv', buffer: csv('Certificate of Commendation', 'Letter of Appreciation', 'Meritorious Mast') });
  const mast = dialog.getByRole('checkbox', { name: 'Import Meritorious Mast' });
  await mast.click();
  await expect(mast).not.toBeChecked();
  const send = dialog.getByRole('button', { name: 'Import 2 records' });

  // It never arrived: the import still waits, with the row the Marine left out still out.
  await page.route('**/api/me/imports/*/commit', gone, { times: 1 });
  await send.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server. Check your connection.' })).toBeVisible();
  await expect(send).toBeEnabled();
  await expect(mast).not.toBeChecked();
  expect(await list(page, 'awards')).toEqual([]);

  // It went in, and neither its answer nor the question after it got through: the first message stands, and so does the review.
  await page.route('**/api/me/imports/*/commit', lost, { times: 1 });
  await page.route(/\/api\/me\/imports\/[^/]+$/, gone, { times: 1 });
  await send.click();
  await expect.poll(async () => (await list(page, 'awards')).length).toBe(2);
  await expect(send).toBeEnabled();
  await expect(mast).not.toBeChecked();
  // Pressed again, the server says it is no longer waiting; the page asks what became of it, and shows that.
  await send.click();
  await expect(dialog.getByRole('heading', { name: 'Imported.' })).toBeFocused();
  await expect(dialog.getByText('Added 2 awards.')).toBeVisible();
  expect((await list(page, 'awards')).map((a) => a.name).sort()).toEqual(['Certificate of Commendation', 'Letter of Appreciation']);

  await page.route('**/api/me/imports/*/undo', lost, { times: 1 });
  await dialog.getByRole('button', { name: 'Undo this import' }).click();
  await expect(dialog.getByRole('heading', { name: 'This import was undone.' })).toBeVisible();
  expect(await list(page, 'awards')).toEqual([]);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // The same from Recent imports, for another file: an undo that was done reads as undone there.
  const staged = await page.request.post('/api/me/imports', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'later.csv' }, data: csv('Certificate of Appreciation') });
  expect((await page.request.post(`/api/me/imports/${(await staged.json()).id}/commit`, { headers: H, data: {} })).ok()).toBeTruthy();
  await page.goto('/settings?tab=data');
  const later = page.getByRole('listitem').filter({ hasText: 'later.csv' });
  await page.route('**/api/me/imports/*/undo', lost, { times: 1 });
  await later.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo import' }).click();
  await expect(later.getByText('Undone')).toBeVisible();
  await toast(page, 'Import undone.');
});

test('a choice on the review whose answer is lost leaves nothing written over an edit made since, and the review is shown again', async ({ page }) => {
  await registerAs(page, unique('lostreview'));
  const made = await page.request.post('/api/records/tasks', { headers: H, data: { title: 'Close out the IDIQ' } });
  const { id } = await made.json() as { id: string };
  const title = async () => (await list(page, 'tasks')).find((t) => t.id === id)?.title;
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'tasks.csv', mimeType: 'text/csv', buffer: Buffer.from(`Vantage ID,Title\n${id},Close out the BPA\n`) });
  const send = dialog.getByRole('button', { name: 'Import 1 record' });
  await expect(send).toBeEnabled();
  // Edited in another tab while the review is open. The next choice makes a review with the edit in it, and its answer is lost.
  expect((await page.request.put(`/api/records/tasks/${id}`, { headers: H, data: { title: 'Close out the IDIQ and file it' } })).ok()).toBeTruthy();
  await page.route(/\/api\/me\/imports\/[^/]+$/, async (route: Route) => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
  await dialog.getByRole('tab', { name: 'Only me' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server. Check your connection.' })).toBeVisible();
  const asked = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/api\/me\/imports\/[^/]+$/.test(r.url()));
  await send.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was imported: this page shows an earlier review than the last one made. Review it again.' })).toBeVisible();
  expect(await title(), 'the edit stands').toBe('Close out the IDIQ and file it');
  // The page asks for the review again by itself, and shows it.
  expect((await asked).ok()).toBeTruthy();
  await expect(send).toBeEnabled();
  // A choice whose request never got there is in no review either: the page goes back to the one it shows.
  await page.route(/\/api\/me\/imports\/[^/]+$/, (route: Route) => route.abort('connectionreset'), { times: 1 });
  const unsent = page.waitForEvent('requestfailed');
  await dialog.getByRole('tab', { name: 'Only me' }).click();
  await unsent;
  await expect(dialog.getByRole('tab', { name: 'As the file says' })).toHaveAttribute('aria-selected', 'true');
  await expect(send).toBeEnabled();
  // A choice made while an import is being refused is the one that stands: the page asks for no review of the one before.
  const reviews: string[] = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && /\/api\/me\/imports\/[^/]+$/.test(r.url())) reviews.push(r.url()); });
  const refuse = await holdAnswer(page, /\/api\/me\/imports\/[^/]+\/commit$/, { answered: (route) => route.fulfill({ status: 409, json: { error: 'Your records changed since the review.', code: 'import_changed' } }) });
  await send.click();
  await dialog.getByRole('tab', { name: 'Only me' }).click();
  await expect(send).toBeEnabled();
  refuse();
  await expect(page.getByRole('alert').filter({ hasText: 'Your records changed since the review.' })).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'Only me' })).toHaveAttribute('aria-selected', 'true');
  expect(reviews, 'the review of the choice made meanwhile, and no other').toHaveLength(1);
  // Import then goes by what the page shows.
  await send.click();
  await expect(dialog.getByRole('heading', { name: 'Imported.' })).toBeVisible();
  expect(await title()).toBe('Close out the BPA');
});

test('a choice that does not get through is put back, so it can be made again, and a typed correction is kept', async ({ page }) => {
  await registerAs(page, unique('lostchoice'));
  expect((await page.request.put('/api/me/profile', { headers: H, data: { mos: '0111' } })).ok()).toBeTruthy();
  const file = await (await page.request.get('/api/me/export?format=json')).json();
  file.profile.mos = '3451';
  const review = /\/api\/me\/imports\/[^/]+$/;
  const gone = (route: Route) => route.abort('connectionreset');
  const lost = page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server. Check your connection.' });
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'my-record.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const send = dialog.getByRole('button', { name: 'Import', exact: true });
  const profile = dialog.getByRole('combobox', { name: 'Your profile' });
  const choose = async (name: string) => { await profile.click(); await page.getByRole('option', { name }).click(); };
  await expect(send).toBeDisabled();
  // Asked for while the line is down: the control says what the rows say, and the same choice can be made again.
  await page.route(review, gone, { times: 1 });
  await choose('Replace with the file’s');
  await expect(lost).toBeVisible();
  await expect(profile).toHaveText('Fill in what is empty');
  // An earlier choice that fails once a later one is in changes nothing.
  const fail = await holdAnswer(page, review, { method: 'PUT', answered: gone });
  await dialog.getByRole('tab', { name: 'Only me' }).click();
  await choose('Replace with the file’s');
  await expect(send).toBeEnabled();
  const late = page.waitForEvent('requestfailed');
  fail();
  await late;
  await expect(profile).toHaveText('Replace with the file’s');
  await expect(dialog.getByRole('tab', { name: 'Only me' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByText('Replaces it')).toBeVisible();

  // What was typed to correct a row is still in its form, to apply again.
  await dialog.getByRole('button', { name: 'Choose another file' }).click();
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'awards.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Type,Status,Date\nLetter of Appreciation,certificate,presented,03/32/2026\n') });
  await dialog.getByRole('button', { name: 'Fix' }).click();
  await dialog.getByLabel('Date', { exact: true }).fill('2026-03-31');
  await page.route(review, gone, { times: 1 });
  const unsent = page.waitForEvent('requestfailed');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await unsent;
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue('2026-03-31');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.getByRole('button', { name: 'Import 1 record' })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeHidden();
});

test('a record deleted here is restored from the import that holds it, and a refused restore says why', async ({ page }) => {
  await registerAs(page, unique('restorer'));
  const made = async (store: string, data: Record<string, unknown>) => (await (await page.request.post(`/api/records/${store}`, { headers: H, data: { visibility: 'private', ...data } })).json()) as { id: string };
  const award = await made('awards', { name: 'Certificate of Appreciation', type: 'certificate', status: 'presented', date: '2026-02-02' });
  const entry = await made('activities', { title: 'Reconciled 40 ULOs', date: '2026-02-03' });
  await page.goto('/settings?tab=data');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Everything (JSON)' }).click();
  await confirmSudoIfAsked(page);
  const file = await (await download).path();

  // Deleted from Awards: the question promises only what there is, an Undo right after.
  await page.goto('/career/awards');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('You can undo right after. It is removed for good after 30 days.')).toBeVisible();
  await page.getByRole('dialog', { name: 'Delete this record?' }).getByRole('button', { name: 'Delete' }).click();
  await toast(page, 'Deleted.');
  // The activity is deleted and logged again, so its restore is refused.
  expect((await page.request.delete(`/api/records/activities/${entry.id}`, { headers: H })).ok()).toBeTruthy();
  await made('activities', { title: 'Reconciled 40 ULOs', date: '2026-02-03' });

  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: readFileSync(file) });
  const row = (name: string) => dialog.getByRole('listitem').filter({ hasText: name });
  await expect(row('Certificate of Appreciation')).toContainText('It was deleted here, so it is not brought in again.');
  await row('Certificate of Appreciation').getByRole('button', { name: 'Restore' }).click();
  await toast(page, 'Restored.');
  await expect(row('Certificate of Appreciation')).toContainText('Already in Vantage. An import never overwrites a record that is here.');
  await expect(row('Certificate of Appreciation').getByRole('button', { name: 'Restore' })).toHaveCount(0);
  expect((await list(page, 'awards')).map((a) => a.id)).toEqual([award.id]);

  await row('Reconciled 40 ULOs').getByRole('button', { name: 'Restore' }).click();
  await expect(row('Reconciled 40 ULOs').getByRole('alert')).toContainText('An identical live entry already exists');
  await expect(row('Reconciled 40 ULOs').getByRole('button', { name: 'Restore' })).toBeEnabled();
  expect(await axe(page), 'the review with a refused restore').toEqual([]);

  // The award's id on a training sheet: taken for the award by mistake, the row is the one deleted here, and can be taken back.
  expect((await page.request.delete(`/api/records/awards/${award.id}`, { headers: H })).ok()).toBeTruthy();
  await page.goto('/settings?tab=data&import=1');
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'training.csv', mimeType: 'text/csv', buffer: Buffer.from(`Vantage ID,Title,Date\n${award.id},Certificate of Appreciation,2026-02-02\n`) });
  const importAs = async (type: string) => {
    await row('Certificate of Appreciation').getByRole('button', { name: 'Change' }).click();
    await row('Certificate of Appreciation').getByRole('combobox', { name: 'Import it as' }).click();
    await page.getByRole('option', { name: type, exact: true }).click();
    await row('Certificate of Appreciation').getByRole('button', { name: 'Apply' }).click();
  };
  await importAs('Award');
  await expect(row('Certificate of Appreciation')).toContainText('It was deleted here, so it is not brought in again.');
  await importAs('Training');
  await expect(row('Certificate of Appreciation').getByText('New', { exact: true })).toBeVisible();
});

test('a task, an award and a course an import brought in say so, and by whose word, where their dates are', async ({ page }) => {
  await registerAs(page, unique('broughtin'));
  const book = writeWorkbook([
    { name: 'Tasks', rows: [['Title'], ['Send the turnover binder']] },
    { name: 'Awards', rows: [['Name', 'Type', 'Status', 'Date', 'Recorded By'], ['Letter of Appreciation', 'Certificate', 'presented', '2026-05-01', 'GySgt Bolger']] },
    { name: 'Training', rows: [['Title', 'Date'], ['Fiscal law refresher', '2026-05-02']] },
  ]);
  const staged = await page.request.post('/api/me/imports', { headers: { ...H, 'content-type': 'application/octet-stream', 'x-filename': 'my records.xlsx' }, data: book });
  expect(staged.ok(), await staged.text()).toBeTruthy();
  const { id, counts, stamp } = await staged.json();
  const done = await page.request.post(`/api/me/imports/${id}/commit`, { headers: H, data: { expected: { new: counts.new, update: counts.update, stamp } } });
  expect(done.ok(), await done.text()).toBeTruthy();

  const [task] = await list(page, 'tasks');
  await page.goto(`/records/tasks/${task.id}`);
  await expect(page.getByText(/ · imported \d\d \w{3} \d\d \d{4} from my records\.xlsx$/)).toBeVisible();

  const draft = await (await page.request.post('/api/studio/reports', { headers: H, data: { title: 'Brought in', period_start: '2026-04-01', period_end: '2026-06-30' } })).json();
  await page.goto(`/reports?open=${draft.id}`);
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  for (const title of ['Letter of Appreciation', 'Fiscal law refresher']) await picker.getByText(title).click();
  await picker.getByRole('button', { name: /Use 2 selected/ }).click();
  for (const [title, word] of [['Letter of Appreciation', ', written by GySgt Bolger'], ['Fiscal law refresher', '']]) {
    await page.getByRole('button', { name: title, exact: true }).click();
    const cited = page.getByRole('dialog', { name: title });
    await expect(cited.getByText(new RegExp(`^Updated .* · version 1 · imported .* from my records\\.xlsx${word}$`))).toBeVisible();
    await cited.getByRole('button', { name: 'Back to writing' }).click();
  }
});

test('a Marine exports the categories they choose, and downloads one record from its page', async ({ page }) => {
  await registerAs(page, unique('exporter'));
  const award = await (await page.request.post('/api/records/awards', { headers: H, data: { name: 'Certificate of Commendation', type: 'certificate', status: 'presented', date: '2026-02-02', visibility: 'private' } })).json();
  const entry = await (await page.request.post('/api/records/activities', { headers: H, data: { title: 'Closed out 12 ULOs', date: '2026-02-03', visibility: 'private' } })).json();

  await page.goto('/settings?tab=data');
  await expect(page.getByRole('heading', { name: 'Export everything' })).toBeVisible();
  await page.getByRole('checkbox', { name: /^Awards and recognition/ }).check();
  await page.getByRole('combobox', { name: 'Format' }).click();
  await page.getByRole('option', { name: 'CSV, one category' }).click();
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export 1 category' }).click();
  await confirmSudoIfAsked(page);
  expect((await download).suggestedFilename()).toMatch(/-awards-\d{4}-\d{2}-\d{2}\.csv$/);
  // A second category: a CSV holds one, so the workbook is offered instead.
  await page.getByRole('checkbox', { name: /^Counselings/ }).check();
  await expect(page.getByRole('combobox', { name: 'Format' })).toHaveText('Excel workbook, a sheet each');

  await page.goto('/career/awards');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Import records' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /As an Excel workbook/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(`/career/awards?open=${award.id}`);
  const view = page.getByRole('dialog', { name: 'Certificate of Commendation' });
  await view.getByRole('button', { name: 'Download' }).click();
  download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /As a Vantage file/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^vantage-award-[0-9a-f-]{8}\.json$/);
  await toast(page, /Downloaded vantage-award-/);
  await page.keyboard.press('Escape');

  await page.goto(`/records/${entry.id}`);
  await page.getByRole('button', { name: 'Download' }).click();
  download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /As a spreadsheet row/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^vantage-activity-[0-9a-f-]{8}\.csv$/);
});

test('on a phone the import review fits and reads cleanly', async ({ page }) => {
  await registerAs(page, unique('phoneimport'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'my records.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook() });
  await expect(dialog.getByRole('heading', { name: 'What each sheet holds' })).toBeVisible();
  await noSidewaysScroll(page, 'the import review');
  // Phone width, tall enough that the whole review is in view: axe takes a label scrolled out of the dialog for a hidden one.
  await page.setViewportSize({ width: 390, height: 2400 });
  expect(await axe(page), 'the review on a phone').toEqual([]);
  await dialog.getByRole('button', { name: 'Cancel import' }).click();
  await expect(dialog).toBeHidden();
});

test('on a phone a long file name breaks on the review, on the entry it brought in and where a report cites that', async ({ page }) => {
  await registerAs(page, unique('longname'));
  await page.setViewportSize({ width: 390, height: 844 });
  const name = `FY26_Q3_reconciliation_log_${'final_'.repeat(12)}v2.csv`;
  const csv = 'Title,Date\nCounted the open documents,2026-05-04\n';
  const fits = async (line: Locator, what: string) => {
    await expect(line).toBeVisible();
    expect(await line.evaluate((el) => el.scrollWidth - el.clientWidth), `${what} is cut off`).toBeLessThanOrEqual(1);
    const box = (await line.boundingBox())!;
    expect(box.x + box.width, `${what} runs past the screen`).toBeLessThanOrEqual(390);
  };
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await fits(dialog.getByText(name, { exact: true }).first(), 'the file on the review');
  await dialog.getByRole('button', { name: 'Import 1 record' }).click();
  await expect(dialog.getByRole('heading', { name: 'Imported.' })).toBeVisible();

  const [entry] = await list(page, 'activities');
  await page.goto(`/records/${entry.id}`);
  await fits(page.getByText(new RegExp(`^Created .* from ${name}$`)), 'where the entry came from');
  const draft = await (await page.request.post('/api/studio/reports', { headers: H, data: { title: 'Brought in', period_start: '2026-04-01', period_end: '2026-06-30' } })).json();
  const cited = await page.request.post(`/api/studio/reports/${draft.id}/revisions`, { headers: H, data: { sections: [{ heading: 'Mission', body: 'Counted.', source_ids: [] }], sources: [{ table: 'activities', id: entry.id, version: entry.version }] } });
  expect(cited.ok(), await cited.text()).toBeTruthy();
  await page.goto(`/reports?open=${draft.id}`);
  await page.getByRole('button', { name: 'Counted the open documents', exact: true }).click();
  await fits(page.getByRole('dialog', { name: 'Counted the open documents' }).getByText(new RegExp(`^Updated .* from ${name}$`)), 'where the cited entry came from');
});

test('the files an import leaves out can be read to the end from the keyboard, and the list says how many more there are', async ({ page }) => {
  await registerAs(page, unique('filesout'));
  // The review as the server gives it, with sixty files it could not take.
  await page.route('**/api/me/imports', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    body.attachments.problems = Array.from({ length: 60 }, (_, i) => ({ name: `certificate-${i + 1}.pdf`, reason: 'No record in this file holds it.' }));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/settings?tab=data&import=1');
  const dialog = page.getByRole('dialog', { name: 'Import records' });
  await dialog.getByLabel('Choose a file to import').setInputFiles({ name: 'my records.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook() });
  await expect(dialog.getByRole('heading', { name: '60 files stay out' })).toBeVisible();
  const files = dialog.getByRole('region', { name: 'Files that stay out, and why' });
  await files.focus();
  await page.keyboard.press('End');
  await expect(files.getByText('certificate-50.pdf')).toBeInViewport();
  await expect(dialog.getByText('…and 10 more')).toBeVisible();
});

/** Import activities on the Activities page, with a CSV chosen in it. */
const importActivities = async (page: Page, csv: string) => {
  await page.goto('/records?import=1&period=all');
  const dialog = page.getByRole('dialog', { name: 'Import activities from CSV' });
  await dialog.getByLabel('Choose a CSV file').setInputFiles({ name: 'log.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  return dialog;
};
const log = async (page: Page, data: Record<string, unknown>) => {
  const res = await page.request.post('/api/records/activities', { headers: H, data: { visibility: 'private', ...data } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()) as Record<string, unknown>;
};

test('Import activities reads a refused file again once it is corrected under the same name', async ({ page }) => {
  await registerAs(page, unique('corrected'));
  const dialog = await importActivities(page, 'Date,Title\n');
  await expect(dialog.getByText('That file has a header but no rows.')).toBeVisible();
  // A browser says nothing when the path chosen is the one the field already holds, so the field must hold none.
  await expect(dialog.getByLabel('Choose a CSV file')).toHaveValue('');
  await dialog.getByLabel('Choose a CSV file').setInputFiles({ name: 'log.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Title\n2026-08-02,Closed out 12 MIPRs\n') });
  await expect(dialog.getByRole('row').filter({ hasText: 'Closed out 12 MIPRs' })).toBeVisible();
  await expect(dialog.getByText('That file has a header but no rows.')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
});

test('Import activities skips an exact duplicate, names a row that is only similar, and adds it with both watches of one day', async ({ page }) => {
  await registerAs(page, unique('similar'));
  await log(page, { title: 'Reconciled 30 aged ULOs in DAI', date: '2026-08-01', dollar_amount: 100 });
  await log(page, { title: 'Closed out 12 MIPRs', date: '2026-08-02', quantity: 12 });
  const dialog = await importActivities(page, [
    'Date,Start Time,Title,Action Amount,Transaction Value',
    '2026-08-01,,Reconciled 30 ULOs in DAI,,100',
    '2026-08-02,,Closed out 12 MIPRs,12,',
    '2026-08-03,0800,Barracks duty,,',
    '2026-08-03,2000,Barracks duty,,',
  ].join('\n'));
  await expect(dialog.getByText('0 update existing entries · 3 new, 1 of them similar to an entry already logged · 1 exact duplicate (skipped)')).toBeVisible();
  const similar = dialog.getByRole('list', { name: 'Similar rows that will still be added' });
  await expect(similar.getByRole('listitem')).toHaveText(['2026-08-01 “Reconciled 30 ULOs in DAI” looks like “Reconciled 30 aged ULOs in DAI” on the same day']);
  expect(await axe(page), 'the import dialog').toEqual([]);

  // With the box cleared the duplicate is sent too, and the server still refuses one identical to an entry already logged: no promise is made.
  await dialog.getByRole('checkbox', { name: 'Skip exact duplicates of entries already logged' }).uncheck();
  await expect(dialog.getByText('1 exact duplicate (one identical to an entry already logged is still skipped)')).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'Skip exact duplicates of entries already logged' }).check();
  await dialog.getByRole('button', { name: 'Import 3 rows' }).click();
  await toast(page, 'Imported 3 new, updated 0.');
  expect((await list(page, 'activities')).map((a) => `${a.date} ${a.start_time ?? ''} ${a.title}`).sort()).toEqual([
    '2026-08-01  Reconciled 30 ULOs in DAI', '2026-08-01  Reconciled 30 aged ULOs in DAI', '2026-08-02  Closed out 12 MIPRs',
    '2026-08-03 08:00 Barracks duty', '2026-08-03 20:00 Barracks duty',
  ]);
});

test('Import activities takes back an export with an undated entry in it, and says which row has no date', async ({ page }) => {
  await registerAs(page, unique('undated'));
  const undated = await log(page, { title: 'Reference note on the FMR' });
  const dated = await log(page, { title: 'Closed out 12 MIPRs', date: '2026-08-02' });
  const exported = await page.request.get('/api/reports/csv?period=all');
  expect(exported.ok(), await exported.text()).toBeTruthy();
  const csv = (await exported.text()).replace('Reference note on the FMR', 'Reference note on the FMR chapter 3');
  let dialog = await importActivities(page, csv);
  await expect(dialog.getByText('2 update existing entries · 0 new · 0 exact duplicates · 1 with no date')).toBeVisible();
  await expect(dialog.getByRole('row').filter({ hasText: 'Reference note on the FMR chapter 3' }).getByRole('cell').first()).toHaveText('No date');
  await expect(dialog.getByText('cannot be imported')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();
  await toast(page, 'Imported 0 new, updated 2.');
  const rows = await list(page, 'activities');
  expect(rows.map((a) => [a.id, a.title, a.date]).sort()).toEqual([[undated.id, 'Reference note on the FMR chapter 3', null], [dated.id, 'Closed out 12 MIPRs', '2026-08-02']].sort());

  // A Date that says something unreadable, and a time with no date to go with, are still refused beside their rows.
  dialog = await importActivities(page, 'Date,Start Time,Title\nsometime,,Barracks duty\n,0800,Barracks duty\n');
  await expect(dialog.getByText('2 rows cannot be imported')).toBeVisible();
  await expect(dialog.getByText('Row 2: unreadable date')).toBeVisible();
  await expect(dialog.getByText('Row 3: A time needs the date it goes with.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Import \d+ rows$/ })).toBeDisabled();
});
