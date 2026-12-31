import { test, expect, type Locator, type Page } from '@playwright/test';
import { ensureSetup, loginAs, logout, quickLog, registerAs, unique, OPERATOR } from './fixtures';

const H = { 'x-vantage-client': '1' };
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Records of the signed-in person's, made through the API twenty at a time, in the order given. */
async function make(page: Page, table: string, rows: Array<Record<string, unknown>>): Promise<Array<{ id: string }>> {
  const made: Array<{ id: string }> = [];
  for (let start = 0; start < rows.length; start += 20) {
    made.push(...await Promise.all(rows.slice(start, start + 20).map(async (data) => {
      const res = await page.request.post(`/api/records/${table}`, { headers: H, data: { visibility: 'private', ...data } });
      expect(res.ok(), await res.text()).toBeTruthy();
      return res.json();
    })));
  }
  return made;
}

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

/** A form refused before it is sent marks the field, moves focus to it and says why once: no toast repeats it. */
async function refusedAt(page: Page, field: Locator, text: string) {
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(new RegExp(text.replace(/[.?]/g, '\\$&')));
  await expect(page.locator('[role="alert"]').filter({ hasText: text })).toHaveCount(1);
}

test('quick log parses a sentence, saves it, and the record round-trips through list, detail, reports, PDF and CSV', async ({ page }) => {
  const dialog = await quickLog(page, 'Reconciled 30 ULOs totaling $1,118.38 in DAI for G-8 yesterday');
  await expect(dialog.getByLabel('Action amount')).toHaveValue('30');
  await expect(dialog.getByLabel('Transaction value')).toHaveValue(/1118/);
  await dialog.getByLabel('Result').fill('cleared the aged backlog with zero findings');
  await dialog.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' })).toBeVisible();

  // All time: on the first days of a fiscal year, yesterday is last year's. Found by search, as the list is read a page
  // at a time and a shared database holds entries dated after it.
  await page.goto('/records?period=all');
  await page.getByLabel('Search records').fill('Reconciled 30 ULOs');
  const row = page.getByRole('link', { name: /Reconciled 30 ULOs/ }).first();
  await expect(row).toBeVisible();
  await expect(page.getByRole('cell', { name: '$1,118', exact: true }).first()).toBeVisible();
  await row.click();
  await expect(page.getByRole('heading', { name: /Reconciled 30 ULOs/ })).toBeVisible();
  // Five points of five: it opens with the work, has a number, an outcome, a measured one ("zero findings"), an area.
  await expect(page.getByText('Strength 5/5', { exact: true })).toBeVisible();
  await expect(page.getByText('Complete. This one survives the cut.')).toBeVisible();

  await page.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit activity' });
  await edit.getByLabel('Organization').fill('G-8 Comptroller');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('G-8 Comptroller').first()).toBeVisible();

  // The page opens on the view last chosen, and this reads the narrative.
  await page.goto('/reports/analysis?period=all&view=narrative');
  await expect(page.getByRole('heading', { name: /JEPES input/ })).toBeVisible();
  // Billet accomplishments in MCO 1616.1's form, under the command input lines.
  await expect(page.getByRole('heading', { name: 'Billet accomplishments' })).toBeVisible();
  await expect(page.getByTestId('narrative')).toContainText('MOS and/or Mission Accomplishment');
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export JEPES input PDF' }).click()]);
  expect(pdf.suggestedFilename()).toMatch(/vantage-jepes-input.*\.pdf$/);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export activities', exact: true }).click()]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);
  const path = await csv.path();
  const text = (await import('node:fs')).readFileSync(path!, 'utf8');
  expect(text).toContain('Vantage ID');
  expect(text).toContain('Reconciled 30 ULOs');
});

test('csv import updates rows that carry a Vantage ID instead of duplicating them', async ({ page }) => {
  const title = `Import test ${Date.now()}`;
  const created = await (await page.request.post('/api/records/activities', { headers: { 'x-vantage-client': '1' }, data: { title, date: '2026-08-01', quantity: 4, unit_label: 'MIPRs', result: 'zero returns' } })).json();
  const csv = `Vantage ID,Date,Title,Action Amount,Action Unit,Result\n${created.id},2026-08-01,${title} (edited),9,MIPRs,zero returns\n,2026-08-02,Brand new imported row,1,brief,delivered\n`;
  await page.goto('/records?import=1&period=all');
  const dialog = page.getByRole('dialog', { name: 'Import activities from CSV' });
  await dialog.locator('input[type=file]').setInputFiles({ name: 'rows.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(dialog.getByText(/1.*update existing/)).toBeVisible();
  await dialog.getByRole('button', { name: /Import 2 rows/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /Imported 1 new, updated 1/ })).toBeVisible();
  // The search is the server's: the edited row is found by its own title, whatever else the list holds.
  await page.getByLabel('Search records').fill(title);
  await expect(page.getByRole('link', { name: `${title} (edited)` })).toBeVisible();
  await expect(page.getByText('9 MIPRs')).toBeVisible();
});

test('tasks, goals, training and awards can be created and appear on the dashboard', async ({ page }) => {
  // A new Marine's lists hold only what this test makes, so each record is on the first page however long the suite runs.
  await logout(page);
  await registerAs(page, unique('rec'));
  await page.goto('/work/tasks');
  await page.getByRole('button', { name: 'New task' }).first().click();
  const task = page.getByRole('dialog', { name: 'New task' });
  await task.getByLabel('Title').fill('Close out FY obligations');
  await task.getByLabel('Due').fill('2020-01-01');
  await task.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('heading', { name: 'Overdue' })).toBeVisible();

  await page.goto('/goals');
  await page.getByRole('button', { name: 'New goal' }).first().click();
  const goal = page.getByRole('dialog', { name: 'New goal' });
  await goal.getByLabel('Goal', { exact: true }).fill('Log 20 entries this quarter');
  await goal.getByLabel('Target').fill('20');
  await goal.getByRole('button', { name: 'Add goal' }).click();
  await expect(page.getByRole('heading', { name: 'Log 20 entries this quarter' })).toBeVisible();

  await page.goto('/career/awards');
  await page.getByRole('button', { name: 'New award' }).first().click();
  const award = page.getByRole('dialog', { name: 'New award' });
  await award.getByLabel('Award', { exact: true }).fill('Navy and Marine Corps Achievement Medal');
  await award.getByRole('button', { name: 'Add award' }).click();
  await expect(page.getByRole('heading', { name: 'Navy and Marine Corps Achievement Medal' })).toBeVisible();

  await page.goto('/');
  await expect(page.getByText('Close out FY obligations').first()).toBeVisible();
  await page.goto('/goals');
  await expect(page.getByRole('heading', { name: 'Log 20 entries this quarter' })).toBeVisible();
});

test('the task groups count every task, not only the page loaded, and Today says when it reads only part of them', async ({ page }) => {
  test.setTimeout(180_000);
  await logout(page);
  await registerAs(page, unique('tpage'));
  // Three overdue and 98 with no due day: 101 open tasks, more than a page of the list and more than Today reads at once.
  await make(page, 'tasks', [
    ...[1, 2, 3].map((n) => ({ title: `Overdue paged task ${n}`, due_date: `2020-01-0${n}` })),
    ...Array.from({ length: 98 }, (_, i) => ({ title: `Later paged task ${String(i + 1).padStart(3, '0')}` })),
  ].map((t) => ({ ...t, status: 'planned', priority: 'medium' })));
  await make(page, 'goals', Array.from({ length: 101 }, (_, i) => ({
    title: `Closing goal ${String(i + 1).padStart(3, '0')}`, status: 'active', current_value: 1, target_value: 10, period_start: inDays(-30), period_end: inDays(5),
  })));

  await page.goto('/work/tasks');
  const group = (name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const status = page.getByRole('status').filter({ hasText: /^Showing / });
  await expect(status).toHaveText('Showing 50 of 101, soonest due first.');
  await expect(group('Overdue').getByRole('listitem')).toHaveCount(3);
  await expect(group('Overdue').locator('header .fig')).toHaveText('3');
  // The first page holds 47 of the later tasks; the group counts all 98.
  await expect(group('Later').getByRole('listitem')).toHaveCount(47);
  await expect(group('Later').locator('header .fig')).toHaveText('98');
  await expect(page.getByRole('link', { name: /^Tasks\s*101$/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(status).toHaveText('Showing 100 of 101, soonest due first.');
  await expect(group('Later').getByRole('listitem')).toHaveCount(97);
  await expect(group('Later').getByRole('listitem').nth(47).getByRole('link')).toBeFocused();
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(status).toHaveText('Showing 101 of 101, soonest due first.');
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);

  await page.goto('/');
  await expect(page.getByText('Overdue paged task 1')).toBeVisible();
  await expect(page.getByText('You hold 101 open tasks. Today reads the 100 due soonest.')).toBeVisible();
  // It reads the 100 goals ending soonest, all closing soon, so its reminder is a floor, not a count of them all.
  await expect(page.getByText('You have 101 active goals. Today reads the 100 ending soonest.')).toBeVisible();
  await expect(page.getByText('100 or more goals closing within 14 days', { exact: true })).toBeVisible();
  // Inside a sentence a link is underlined: its blue and the sentence's grey are too close to tell it by color alone.
  for (const name of ['See them all on Tasks', 'See them all on Goals']) await expect(page.getByRole('link', { name })).toHaveCSS('text-decoration-line', 'underline');
  await page.getByRole('link', { name: 'See them all on Goals' }).click();
  await expect(page).toHaveURL(/\/goals$/);
  await page.goto('/');
  await page.getByRole('link', { name: 'See them all on Tasks' }).click();
  await expect(page).toHaveURL(/\/work\/tasks$/);
});

test('What you can do says when it could not load, and tries again', async ({ page }) => {
  await page.route('**/api/record/practice', (route) => route.fulfill({ status: 500, json: { error: 'The server could not answer.' } }));
  await page.goto('/record');
  const panel = page.getByRole('main').locator('section, .card').filter({ has: page.getByRole('heading', { name: 'What you can do' }) }).last();
  await expect(panel.getByText('Your procedures could not load')).toBeVisible();
  await expect(panel.getByText('No procedures worked yet')).toHaveCount(0);
  await page.unroute('**/api/record/practice');
  const read = page.waitForResponse((r) => r.url().includes('/api/record/practice'));
  await panel.getByRole('button', { name: 'Try again' }).click();
  expect((await read).ok()).toBeTruthy();
  await expect(panel.getByText('Your procedures could not load')).toHaveCount(0);
});

test('a project counts what is filed under it on the server, and its tasks open on Tasks with the project and done filters on the server', async ({ page }) => {
  test.setTimeout(120_000);
  await logout(page);
  await registerAs(page, unique('ppage'));
  const [filed] = await make(page, 'projects', [{ name: 'Filed project', status: 'active', priority: 'medium' }]);
  await make(page, 'projects', [{ name: 'Other project', status: 'active', priority: 'medium' }]);
  // Fifty open tasks under no project, due first; then the project's two, one done and one open, due after them.
  await make(page, 'tasks', [
    ...Array.from({ length: 50 }, (_, i) => ({ title: `Unfiled task ${String(i + 1).padStart(2, '0')}`, status: 'planned', due_date: '2090-01-01' })),
    { title: 'Filed task done', status: 'completed', due_date: '2091-01-01', project_id: filed.id },
    { title: 'Filed task open', status: 'planned', due_date: '2092-01-01', project_id: filed.id },
  ].map((t) => ({ ...t, priority: 'medium' })));
  await make(page, 'activities', [{ title: 'Filed activity', date: '2026-08-01', project_id: filed.id }]);

  await page.goto('/work/projects');
  await expect(page.getByRole('status').filter({ hasText: /^Showing / })).toHaveText('Showing 2 of 2, latest changed first.');
  const card = (name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
  await expect(card('Filed project')).toContainText('1 of 2 tasks done · 1 activity');
  await expect(card('Other project')).toContainText('No tasks yet · 0 activities');

  await card('Filed project').getByRole('button', { name: 'View tasks' }).click();
  await expect(page).toHaveURL(new RegExp(`/work/tasks\\?project=${filed.id}$`));
  const filter = page.getByRole('combobox', { name: 'Project filter' });
  await expect(filter).toHaveText('Filed project');
  const group = (name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const status = page.getByRole('status').filter({ hasText: /^Showing / });
  await expect(status).toHaveText('Showing 1 of 1, soonest due first.');
  await expect(group('Later').getByRole('link', { name: 'Filed task open' })).toBeVisible();
  await expect(group('Later').locator('header .fig')).toHaveText('1');
  await expect(page.getByRole('link', { name: 'Filed task done' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Unfiled task 01' })).toHaveCount(0);

  await page.getByLabel('Show completed').check();
  await expect(status).toHaveText('Showing 2 of 2, soonest due first.');
  await expect(group('Completed').getByRole('link', { name: 'Filed task done' })).toBeVisible();
  await expect(group('Completed').locator('header .fig')).toHaveText('1');

  await filter.click();
  await page.getByRole('option', { name: 'All projects' }).click();
  await expect(page).toHaveURL(/\/work\/tasks$/);
  await expect(status).toHaveText('Showing 50 of 52, soonest due first.');
  await expect(filter).toBeFocused();
  await expect(filter).toHaveText('All projects');
  await expect(group('Later').locator('header .fig')).toHaveText('51');
  await expect(group('Completed')).toHaveCount(0);

  // The next page holds the project's two: the done one shows last, under Completed, and the open one under Later above
  // it. Focus goes to the open one, the first new task on the page as it reads.
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(status).toHaveText('Showing 52 of 52, soonest due first.');
  await expect(group('Completed').getByRole('link', { name: 'Filed task done' })).toBeVisible();
  await expect(group('Later').getByRole('link', { name: 'Filed task open' })).toBeFocused();
});

test('F15, KB-06, KB-08, KB-14: an empty form says what is missing at the field, and closing gives focus back', async ({ page }) => {
  await page.goto('/record/activities');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('n');
  const log = page.getByRole('dialog', { name: 'Log activity' });
  await expect(log).toBeVisible();
  await log.getByRole('button', { name: 'Save activity' }).click();
  await refusedAt(page, log.getByLabel('What did you do?'), 'Give the entry a title before saving.');
  await page.keyboard.press('Escape');
  await expect(log).toBeHidden();
  const logButton = page.locator('button[aria-label="Log activity"]').filter({ visible: true }).first();
  await expect(logButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(log).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(logButton).toBeFocused();

  await page.goto('/records?period=all');
  const newActivity = page.getByRole('button', { name: 'New activity' });
  await newActivity.click();
  const activity = page.getByRole('dialog', { name: 'New activity' });
  await activity.getByRole('button', { name: 'Add activity' }).click();
  await refusedAt(page, activity.getByLabel('Title'), 'A title is required.');
  await page.keyboard.press('Escape');
  await expect(activity).toBeHidden();
  await expect(newActivity).toBeFocused();

  await page.goto('/career/training');
  await page.getByRole('button', { name: 'New training' }).first().click();
  const training = page.getByRole('dialog', { name: 'New training' });
  await training.getByRole('button', { name: 'Add training' }).click();
  await refusedAt(page, training.getByLabel('Title'), 'A title is required.');
  await page.keyboard.press('Escape');

  await page.goto('/career/awards');
  await page.getByRole('button', { name: 'New award' }).first().click();
  const award = page.getByRole('dialog', { name: 'New award' });
  // The citation is named by its visible label, not by its placeholder.
  await expect(award.getByRole('textbox', { name: 'Citation' })).toBeVisible();
  await award.getByRole('button', { name: 'Add award' }).click();
  await refusedAt(page, award.getByLabel('Award', { exact: true }), 'The award name is required.');
  await page.keyboard.press('Escape');

  await page.goto('/goals');
  await page.getByRole('button', { name: 'New goal' }).first().click();
  const goal = page.getByRole('dialog', { name: 'New goal' });
  await goal.getByRole('button', { name: 'Add goal' }).click();
  await refusedAt(page, goal.getByLabel('Goal', { exact: true }), 'A title is required.');
});

/** The activities of the signed-in person, as the API holds them. */
const activitiesOf = async (page: Page) => (await (await page.request.get('/api/records/activities')).json()) as Array<Record<string, unknown>>;

test('Log activity saves an amount typed with a comma, and a dollar sign on its own as no value', async ({ page }) => {
  await logout(page);
  await registerAs(page, unique('comma'));
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const log = await quickLog(page, 'Validated open obligations');
  await log.getByLabel('Action amount').fill('1,200');
  await log.getByLabel('Transaction value').fill('$');
  await log.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' })).toBeVisible();
  expect((await activitiesOf(page)).map((a) => [a.title, a.quantity, a.dollar_amount])).toEqual([['Validated open obligations', 1200, null]]);
});

test('the bullet preview carries a figure typed with a comma, as the saved entry will', async ({ page }) => {
  await logout(page);
  await registerAs(page, unique('preview'));
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const log = await quickLog(page, 'Validated open obligations');
  const preview = log.locator('.card').filter({ hasText: 'Bullet preview' });
  await log.getByLabel('Action unit').fill('ULOs');
  await log.getByLabel('Action amount').fill('1200');
  await expect(preview).toContainText('1,200 ULOs');
  const plain = await preview.innerText();
  await log.getByLabel('Action amount').fill('');
  await expect(preview).not.toContainText('1,200');
  await log.getByLabel('Action amount').fill('1,200');
  await expect(preview).toContainText('1,200 ULOs');
  await log.getByLabel('Transaction value').fill('$1,118.38');
  // A bullet is written in whole dollars; the line under it gives the cent.
  await expect(preview.getByText(/^Validated open obligations/)).toContainText('$1,118.');
  await log.getByLabel('Transaction value').fill('');
  await expect.poll(() => preview.innerText(), 'typed with a comma or without, it reads the same').toBe(plain);
});

test('Log activity refuses a figure it cannot read at its field, before anything is saved or queued', async ({ page, context }) => {
  await logout(page);
  await registerAs(page, unique('typed'));
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const log = await quickLog(page, 'Validated open obligations');
  const amount = log.getByLabel('Action amount');
  const value = log.getByLabel('Transaction value');
  const save = log.getByRole('button', { name: /^(Save activity|Queue offline)$/ });
  await amount.fill('30 ULOs');
  await save.click();
  await refusedAt(page, amount, 'That is not a number.');
  await amount.fill('30');
  await expect(amount).not.toHaveAttribute('aria-invalid', 'true');

  // Offline the entry would wait in the queue without its figure, so it is refused there too.
  await value.fill('about 500');
  await context.setOffline(true);
  await save.click();
  await refusedAt(page, value, 'That is not a number.');
  await expect(page.getByText(/The entry is queued/)).toHaveCount(0);
  await context.setOffline(false);
  await expect(log).toBeVisible();
  expect(await activitiesOf(page)).toEqual([]);
});

/** A new account of its own. The page is left first, so no page still open for the last person moves itself as this one arrives. */
async function asNewMarine(page: Page, name: string) {
  await page.goto('about:blank');
  await logout(page);
  await registerAs(page, unique(name));
}

test('Log activity closed before saving comes back with the corrected fields, and starts empty once saved or cleared', async ({ page }) => {
  await asNewMarine(page, 'keeps');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const log = await quickLog(page, 'Processed 12 MIPRs, zero returns');
  const words = log.getByLabel('What did you do?');
  const value = log.getByLabel('Transaction value');
  const notes = log.getByLabel('Notes');
  const more = log.getByRole('button', { name: 'Organization, system, notes, visibility' });
  await value.fill('4,310.22');
  await more.click();
  await notes.fill('Two went back for a signature.');
  await page.keyboard.press('Escape');
  await expect(log).toHaveCount(0);

  await page.keyboard.press('n');
  await expect(words).toHaveValue('Processed 12 MIPRs, zero returns');
  await expect(value).toHaveValue('4,310.22');
  // The fields kept under the fold open with it when one of them was filled in.
  await expect(notes).toHaveValue('Two went back for a signature.');
  // What was corrected belongs to that sentence, and goes when the sentence is cleared.
  await words.fill('');
  await words.fill('Reconciled 30 ULOs');
  await expect(value).toHaveValue('');
  await expect(notes).toHaveValue('');
  await value.fill('4,310.22');
  await notes.fill('Two went back for a signature.');
  await log.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' })).toBeVisible();
  expect((await activitiesOf(page)).map((a) => [a.quantity, a.dollar_amount, a.notes])).toEqual([[30, 4310.22, 'Two went back for a signature.']]);

  await page.keyboard.press('n');
  await expect(words).toHaveValue('');
  await words.fill('Validated open obligations');
  await expect(value).toHaveValue('');
  await more.click();
  await expect(notes).toHaveValue('');
});

test('Log activity remembers Keep as activity with the sentence, drops corrections for a sentence from Search, and reads text kept the earlier way', async ({ page }) => {
  await asNewMarine(page, 'seeded');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const log = await quickLog(page, 'Received a Navy and Marine Corps Achievement Medal');
  const keep = log.getByRole('button', { name: 'Keep as activity' });
  await keep.click();
  await log.getByLabel('Transaction value').fill('75');
  await page.keyboard.press('Escape');
  await expect(log).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(log.getByLabel('Transaction value')).toHaveValue('75');
  await expect(keep, 'the choice was made for this sentence').toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(log).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await page.keyboard.type('Validated open obligations');
  await page.getByRole('option', { name: /Log activity: “Validated open obligations”/ }).click();
  await expect(log.getByLabel('What did you do?')).toHaveValue('Validated open obligations');
  await expect(log.getByLabel('Transaction value')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(log).toHaveCount(0);

  // A tab open since before corrections were kept holds the words alone.
  await page.evaluate(() => { for (const key of Object.keys(sessionStorage)) if (key.endsWith('.quicklog')) sessionStorage.setItem(key, JSON.stringify('Reconciled 30 ULOs')); });
  await page.keyboard.press('n');
  await expect(log.getByLabel('What did you do?')).toHaveValue('Reconciled 30 ULOs');
  await expect(log.getByLabel('Action amount')).toHaveValue('30');
});

test('F10: a page draws its first frame in the accent Settings shows as the default', async ({ browser }) => {
  const context = await browser.newContext();
  const fresh = await context.newPage();
  await fresh.goto('/login');
  await expect(fresh.locator('html')).toHaveAttribute('data-accent', 'cobalt');
  await context.close();
});

test('appearance settings switch theme and accent and persist across reload', async ({ page }) => {
  // The operator is every other test's too, so their own look is put back whatever happens here.
  const held = await (await page.request.get('/api/me/prefs')).json() as { theme?: string; accent?: string };
  try {
    await page.goto('/settings?tab=appearance');
    await page.getByRole('tab', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: /Ocean/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-accent', 'ocean');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-accent', 'ocean');
    await page.getByRole('tab', { name: 'Light' }).click();
    // The page stays white paper in every palette (ADR-0064); its ink and the sidebar take the palette's hue.
    const paint = () => page.evaluate(() => ({
      ink: getComputedStyle(document.body).color,
      rail: getComputedStyle(document.querySelector('aside') || document.body).backgroundColor,
    }));
    const before = await paint();
    await page.getByRole('button', { name: /Scarlet/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('html')).toHaveAttribute('data-accent', 'scarlet');
    await expect.poll(async () => (await paint()).ink).not.toBe(before.ink);
    expect((await paint()).rail).not.toBe(before.rail);
  } finally {
    const put = await page.request.put('/api/me/prefs', { headers: H, data: { theme: held.theme ?? 'system', accent: held.accent ?? null } });
    expect(put.ok(), await put.text()).toBeTruthy();
  }
});

test('the Activities list says in words which entries only the person sees and which are shared', async ({ page }) => {
  const mark = unique('Share column ');
  await make(page, 'activities', [
    { title: `${mark} kept`, date: inDays(-1), visibility: 'private' },
    { title: `${mark} shared`, date: inDays(-1), visibility: 'unit', unit_id: 'G8' },
  ]);
  await page.goto(`/record/activities?period=all&q=${encodeURIComponent(mark)}`);
  const row = (which: string) => page.getByRole('row').filter({ hasText: `${mark} ${which}` });
  await expect(row('kept')).toBeVisible();
  // The cell shows only a lock or a group of people: its words are there for a screen reader, not in a tooltip alone.
  await expect(row('kept').getByRole('cell', { name: 'Only you', exact: true })).toBeVisible();
  await expect(row('shared').getByRole('cell', { name: /^Shared with \S/ })).toBeVisible();
});

test('a setting the server does not save goes back to what it was and says why', async ({ page }) => {
  const refuseOnce = () => page.route('**/api/me/prefs', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: 'The server could not save that.' } }) : route.fallback()), { times: 1 });
  const said = page.getByRole('alert').filter({ hasText: 'The server could not save that.' });
  await page.goto('/settings?tab=appearance');
  const entries = page.getByRole('combobox', { name: 'New entries are' });
  await expect(entries).toHaveText('Only me');
  await refuseOnce();
  await entries.click();
  await page.getByRole('option', { name: 'Shared with my unit' }).click();
  await expect(said).toBeVisible();
  await expect(entries).toHaveText('Only me');

  await page.goto('/settings?tab=notifications');
  const day = page.getByRole('combobox', { name: 'Day' });
  await expect(day).toHaveText('Monday');
  await refuseOnce();
  await day.click();
  await page.getByRole('option', { name: 'Friday' }).click();
  await expect(said).toBeVisible();
  await expect(day).toHaveText('Monday');
});
