import { test, expect, type Page, type Route, type Browser } from '@playwright/test';
import { confirmSudoIfAsked, ensureSetup, holdAnswer, instanceDay, joinUnit, loginAs, network, OPERATOR, PASSWORD, quickLog, registerAs, unique } from './fixtures';
import { totpCode } from '../../server/auth/totp.ts';

/**
 * A dialog left while its answer is on the way. The answer is still said in a message and still brings the page up to
 * date, but a dialog opened since is not its own: it neither closes it, nor clears it, nor puts its refusal there.
 */

const H = { 'x-vantage-client': '1' };
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a move, or a step in a career plan, answered late leaves alone the dialog opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Late');
  const others = await browser.newContext();
  for (const first of ['Avery', 'Blake']) {
    await others.clearCookies();
    const reg = await others.request.post('/api/auth/register', { headers: H, data: { username: `${first}${last}`.toLowerCase(), password: PASSWORD, first_name: first, last_name: `${first}${last}`, rank_id: 'LCpl' } });
    expect(reg.ok(), await reg.text()).toBeTruthy();
    await joinUnit(page.request, others.request);
  }
  await others.close();
  const teams = [unique('First Late '), unique('Second Late ')];
  for (const name of teams) expect((await page.request.post('/api/org/units', { headers: H, data: { name, short_name: name, parent_id: 'G8' } })).ok()).toBeTruthy();

  await page.goto('/team/roster');
  const row = (first: string) => page.locator('[data-person]').filter({ hasText: `${first}${last}` });
  const moveOf = (first: string) => page.getByRole('dialog', { name: new RegExp(`^Move .*${first}${last}`) });
  let answer = await holdAnswer(page, /\/members\/[^/]+\/move$/);
  await row('Avery').getByRole('button', { name: /^Move/ }).click();
  await moveOf('Avery').getByRole('button', { name: 'Move', exact: true }).click();
  await moveOf('Avery').getByRole('button', { name: 'Cancel' }).click();
  await row('Blake').getByRole('button', { name: /^Move/ }).click();
  await moveOf('Blake').getByRole('switch', { name: /Take their shared entries/ }).click();
  await expect(moveOf('Blake').getByRole('button', { name: 'Move', exact: true }), 'the other one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(page.getByRole('status').filter({ hasText: `Avery${last} moved to` }).first()).toBeAttached();
  await expect(moveOf('Blake')).toBeVisible();
  await expect(moveOf('Blake').getByRole('switch', { name: /Take their shared entries/ })).toBeChecked();
  await moveOf('Blake').getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/career');
  answer = await holdAnswer(page, /\/career\/steps$/);
  const step = page.getByRole('dialog', { name: 'Add a next step' });
  const add = page.getByRole('button', { name: 'Add a step' });
  await add.click();
  await step.getByLabel(/^Step/).fill(`First ${last}`);
  await step.getByRole('button', { name: 'Save' }).click();
  await step.getByRole('button', { name: 'Cancel' }).click();
  await add.click();
  await step.getByLabel(/^Step/).fill('Words of the second');
  answer();
  await expect(page.locator('main').getByText(`First ${last}`), 'the list holds what was saved').toBeAttached();
  await expect(step.getByLabel(/^Step/)).toHaveValue('Words of the second');
});

test('an entry in Log activity answered late leaves alone the one being typed since, and a refusal says whose words were not saved', async ({ page }) => {
  await registerAs(page, unique('latelog'));
  // A server that can draft, with nothing behind it: only the answer matters here.
  await page.route('**/api/ai/status', async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, json: { ...await res.json(), available: true, models: ['drafting-model'], default_model: 'drafting-model' } }); });
  await page.goto('/record/activities');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const log = page.getByRole('dialog', { name: 'Log activity' });
  const words = log.getByLabel('What did you do?');
  const save = log.getByRole('button', { name: 'Save activity' });
  const cancel = log.getByRole('button', { name: 'Cancel' });

  let answer = await holdAnswer(page, /\/api\/records\/activities$/);
  await quickLog(page, 'Reconciled 12 open commitments');
  await save.click();
  await cancel.click();
  await page.keyboard.press('n');
  await expect(words, 'what is on its way is not offered again').toHaveValue('');
  await words.fill('Trained 9 Marines on the ledger');
  await expect(save, 'the other one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' }).first()).toBeAttached();
  await expect(words).toHaveValue('Trained 9 Marines on the ledger');

  answer = await holdAnswer(page, /\/api\/records\/activities$/, { answered: (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong here.' } }) });
  await save.click();
  await cancel.click();
  await page.keyboard.press('n');
  await words.fill('Processed 4 vouchers');
  answer();
  await expect(page.getByRole('alert').filter({ hasText: '“Trained 9 Marines on the ledger” was not saved.' }).first()).toBeAttached();
  await expect(words).toHaveValue('Processed 4 vouchers');

  // Left and not opened again, the words that were refused are where they were typed.
  answer = await holdAnswer(page, /\/api\/records\/activities$/, { answered: (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong here.' } }) });
  await save.click();
  await cancel.click();
  answer();
  await expect(page.getByRole('alert').filter({ hasText: 'Your text is kept in Log activity.' }).first()).toBeAttached();
  await page.keyboard.press('n');
  await expect(words).toHaveValue('Processed 4 vouchers');

  answer = await holdAnswer(page, /\/api\/ai\/assist$/, { answered: (route) => route.fulfill({ json: { request_id: 'r', workflow: 'quick_log', model: 'drafting-model', output: { result: 'drafted for the first' }, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } }) });
  await log.getByRole('button', { name: 'Extract with AI' }).click();
  await cancel.click();
  await page.keyboard.press('n');
  await words.fill('Filed 3 travel claims');
  const drafted = page.waitForResponse(/\/api\/ai\/assist$/);
  answer();
  await (await drafted).finished();
  await page.waitForTimeout(200);
  await expect(log.getByLabel('Result')).toHaveValue('');
});

test('a draft discarded late leaves alone the form opened since, and the form it was in', async ({ page }) => {
  await registerAs(page, unique('latedraft'));
  const saved = async (title: string) => {
    const made = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'goal', payload: { title } } });
    expect(made.ok(), await made.text()).toBeTruthy();
    return (await made.json() as { id: string }).id;
  };
  const form = page.getByRole('dialog', { name: 'New goal' });
  const goal = form.getByLabel('Goal', { exact: true });
  const asked = page.getByRole('dialog', { name: 'Discard this draft?' });
  const discardAndCancel = async () => {
    const answer = await holdAnswer(page, /\/api\/drafts\/forms\//, { method: 'DELETE' });
    await form.getByRole('button', { name: 'Discard draft' }).click();
    await asked.getByRole('button', { name: 'Discard', exact: true }).click();
    await asked.getByRole('button', { name: 'Cancel' }).click();
    return answer;
  };
  const discarded = page.getByRole('status').filter({ hasText: 'Draft discarded.' });

  await page.goto(`/goals?draft=${await saved('Close the aged orders')}`);
  await expect(goal).toHaveValue('Close the aged orders');
  let answer = await discardAndCancel();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'New goal' }).first().click();
  await goal.fill('Words of the second');
  answer();
  await expect(discarded.first()).toBeAttached();
  await expect(goal).toHaveValue('Words of the second');

  await page.goto(`/goals?draft=${await saved('Close the open orders')}`);
  await expect(goal).toHaveValue('Close the open orders');
  answer = await discardAndCancel();
  await goal.fill('Close the open orders by June');
  answer();
  await expect(discarded.first()).toBeAttached();
  await expect(form.getByRole('button', { name: 'Discard draft' }), 'what is typed is in no draft now').toHaveCount(0);
  await expect(goal).toHaveValue('Close the open orders by June');
  await form.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved to Drafts.' }).first()).toBeAttached();

  // Nothing was typed since, and what is on screen is kept nowhere else: leaving it asks first.
  await page.goto(`/goals?draft=${await saved('Close the late orders')}`);
  await expect(goal).toHaveValue('Close the late orders');
  answer = await discardAndCancel();
  answer();
  await expect(form.getByRole('button', { name: 'Discard draft' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog', { name: 'Keep what you wrote?' })).toBeVisible();
});

const csvFile = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('an import of activities answered late leaves alone the file chosen since', async ({ page }) => {
  await registerAs(page, unique('lateimport'));
  await page.goto('/records?import=1&period=all');
  const activities = page.getByRole('dialog', { name: 'Import activities from CSV' });
  const answer = await holdAnswer(page, /\/activities\/import$/);
  await activities.getByLabel('Choose a CSV file').setInputFiles(csvFile('first.csv', 'Date,Title\n2026-02-02,Balanced the first ledger\n'));
  await activities.getByRole('button', { name: 'Import 1 rows' }).click();
  await expect(activities.getByRole('button', { name: 'Choose another file' }), 'no file takes the place of the one being imported').toBeDisabled();
  await activities.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Import activities' }).click();
  await activities.getByLabel('Choose a CSV file').setInputFiles(csvFile('second.csv', 'Date,Title\n2026-02-03,Balanced the second ledger\n'));
  await expect(activities.getByText('second.csv')).toBeVisible();
  await expect(activities.getByRole('button', { name: 'Import 1 rows' })).not.toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 new, updated 0.' }).first()).toBeAttached();
  await expect(activities.getByText('second.csv')).toBeVisible();
});

test('an import of records answered late is not shown over the file chosen since', async ({ page }) => {
  await registerAs(page, unique('laterecords'));
  await page.goto('/settings?tab=data&import=1');
  const records = page.getByRole('dialog', { name: 'Import records' });
  const choose = (award: string) => records.getByLabel('Choose a file to import').setInputFiles(csvFile('awards.csv', `Name,Type,Status,Date\n${award},certificate,presented,2026-02-02\n`));
  await choose('Letter of Appreciation');
  await expect(records.getByRole('checkbox', { name: 'Import Letter of Appreciation' })).toBeVisible();
  // It goes in, and its answer comes once another file has been read.
  let late = () => {};
  const held = new Promise<void>((resolve) => { late = resolve; });
  await page.route(/\/commit$/, async (route) => { const response = await route.fetch(); await held; await route.fulfill({ response }); }, { times: 1 });
  const went = page.waitForRequest(/\/commit$/);
  await records.getByRole('button', { name: 'Import 1 record' }).click();
  await went;
  await records.getByRole('button', { name: 'Cancel import' }).click();
  await expect(records).toHaveCount(0);
  await page.getByRole('button', { name: 'Import records' }).click();
  await choose('Meritorious Mast');
  await expect(records.getByRole('checkbox', { name: 'Import Meritorious Mast' })).toBeVisible();
  late();
  await expect(page.getByRole('status').filter({ hasText: 'Imported.' }).first()).toBeAttached();
  await expect(records.getByRole('checkbox', { name: 'Import Meritorious Mast' })).toBeVisible();
  await expect(records.getByRole('button', { name: 'Import 1 record' })).toBeEnabled();
});

test('a file for an import of records that arrives late does not take the place of the one chosen after it', async ({ page }) => {
  await registerAs(page, unique('lateupload'));
  await page.goto('/settings?tab=data&import=1');
  const records = page.getByRole('dialog', { name: 'Import records' });
  const choose = (award: string) => records.getByLabel('Choose a file to import').setInputFiles(csvFile('awards.csv', `Name,Type,Status,Date\n${award},certificate,presented,2026-02-02\n`));
  const arrives = await holdAnswer(page, /\/api\/me\/imports$/);
  const went = page.waitForRequest(/\/api\/me\/imports$/);
  await choose('Letter of Appreciation');
  const first = await went;
  await records.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Import records' }).click();
  await choose('Meritorious Mast');
  await expect(records.getByRole('checkbox', { name: 'Import Meritorious Mast' })).toBeVisible();
  const quiet = network(page);
  arrives();
  // Before it was stopped, the first was read and let go of; both have happened once the page is quiet.
  await first.response().catch(() => null);
  await quiet();
  await records.getByRole('button', { name: 'Import 1 record' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported.' }).first()).toBeAttached();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a comment, or a console setting, answered late leaves alone what was opened since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title: unique('Reconciled the ledger '), date: '2026-02-02', visibility: 'private' } });
  const { id } = await made.json() as { id: string };
  for (const body of ['First remark', 'Second remark']) expect((await page.request.post(`/api/records/activities/${id}/comments`, { headers: H, data: { body } })).ok()).toBeTruthy();
  await page.goto(`/records/${id}`);
  const remark = (text: string) => page.getByRole('list', { name: 'What has been said' }).locator('li').filter({ hasText: text });
  const question = page.getByRole('dialog', { name: 'Remove this comment?' });
  let answer = await holdAnswer(page, /\/comments\/[^/]+$/, { method: 'DELETE' });
  await remark('First remark').getByRole('button', { name: 'Remove your comment' }).click();
  await question.getByRole('button', { name: 'Remove' }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await remark('Second remark').getByRole('button', { name: 'Remove your comment' }).click();
  await expect(question.getByRole('button', { name: 'Remove' }), 'the other one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(page.getByText('First remark')).toHaveCount(0);
  await expect(question).toBeVisible();

  await page.goto('/console/G8/settings');
  await confirmSudoIfAsked(page);
  const refused = { answered: (route: Route) => route.fulfill({ status: 500, json: { error: 'Something went wrong here.' } }) };
  answer = await holdAnswer(page, /\/api\/orgs\/G8/, { method: 'PUT', ...refused });
  const edit = page.getByRole('button', { name: 'Edit welcome message' });
  const field = page.getByRole('textbox', { name: 'Welcome message' });
  await edit.click();
  await field.fill('Start with Today.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await edit.click();
  await field.fill('Ask your section lead.');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  answer();
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong here.' })).toHaveCount(1);
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveValue('Ask your section lead.');
});

/** Sends what a test sets up through the API, and gives back the answer. */
const sent = async (page: Page, path: string, data: Record<string, unknown> = {}) => {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  return res.json();
};
const told = (page: Page, text: string | RegExp) => page.locator('[data-toasts] [role="status"]').filter({ hasText: text }).first();
const refused = (page: Page, text: string | RegExp) => page.locator('[data-toasts] [role="alert"]').filter({ hasText: text }).first();

test('the queue cleared, or a saved view deleted, answered late leaves alone the question asked since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await sent(page, '/api/work/items', { unit_id: 'G8', title: 'Synthetic late answer', reference: unique('LATE-') });
  const [first, second] = [unique('Late view A '), unique('Late view B ')];
  for (const name of [first, second]) await sent(page, '/api/work/views', { name, config: { state: '', active: true, claimed: '', q: '', sort: 'due_date', direction: 'asc', unit_id: '', procedure: '', overdue: false } });
  await page.goto('/work/queue');

  // Answered by the test: nothing in the queue is deleted for the tests that share it.
  let answer = await holdAnswer(page, /\/work\/items\/delete$/, { answered: (route) => route.fulfill({ json: { deleted: ['late-one', 'late-two'], refused: [] } }) });
  const clear = page.getByRole('button', { name: 'Clear queue' });
  const all = page.getByRole('dialog', { name: /^Delete all .* in the queue\?$/ });
  await clear.click();
  await all.getByRole('button', { name: /^Delete \d/ }).click();
  await all.getByRole('button', { name: 'Cancel' }).click();
  await clear.click();
  await expect(all).toBeVisible();
  answer();
  await expect(told(page, 'Deleted 2 documents.')).toBeAttached();
  await expect(all, 'asked again, it is still to be answered').toBeVisible();
  await all.getByRole('button', { name: 'Cancel' }).click();

  const pick = async (name: string) => { await page.getByRole('combobox', { name: 'Saved views' }).click(); await page.getByRole('option', { name }).click(); };
  const ask = (name: string) => page.getByRole('button', { name: `Delete the saved view “${name}”` });
  const question = page.getByRole('dialog', { name: 'Delete this saved view?' });
  answer = await holdAnswer(page, /\/work\/views\/[^/]+$/, { method: 'DELETE' });
  await pick(first);
  await ask(first).click();
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await pick(second);
  await ask(second).click();
  await expect(question).toContainText(second);
  answer();
  await expect(told(page, `Deleted the view “${first}”.`)).toBeAttached();
  await expect(question).toContainText(second);
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(told(page, `Deleted the view “${second}”.`)).toBeAttached();
});

test('a correction answered late leaves alone the one being typed since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const { id } = await sent(page, '/api/work/items', { unit_id: 'G8', title: 'Synthetic late correction', reference: unique('LATE-FIX-') });
  await sent(page, `/api/work/items/${id}/procedure`, { key: 'umt_2way_po_qty' });
  await sent(page, `/api/work/items/${id}/claim`);
  for (const amount of ['4,300.00', '5,150.00']) await sent(page, `/api/work/items/${id}/entries`, { kind: 'observation', step: 'identify', field: 'umt_amount', amount, system: 'DAI' });
  await page.goto(`/work/items/${id}`);
  const entry = (shown: string) => page.getByRole('listitem').filter({ hasText: shown }).filter({ has: page.getByRole('button', { name: 'Correct', exact: true }) });
  const correct = page.getByRole('dialog', { name: /^Correct: / });
  const answer = await holdAnswer(page, /\/entries$/);
  await entry('$4,300.00').getByRole('button', { name: 'Correct', exact: true }).click();
  await correct.getByLabel('Correct value').fill('4,310.00');
  await correct.getByLabel('Why').fill('Read the wrong line.');
  await correct.getByRole('button', { name: 'Record the correction' }).click();
  await correct.getByRole('button', { name: 'Cancel' }).click();
  await entry('$5,150.00').getByRole('button', { name: 'Correct', exact: true }).click();
  await correct.getByLabel('Why').fill('Words of the second');
  answer();
  await expect(told(page, 'Corrected. The original is kept.')).toBeAttached();
  await expect(page.locator('main').getByText('$4,310.00').first(), 'the history holds the first').toBeAttached();
  await expect(correct).toContainText('$5,150.00');
  await expect(correct.getByLabel('Why')).toHaveValue('Words of the second');
});

test('a contact, a thread or a message answered late leaves alone what is being typed since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Late');
  await page.goto('/work/correspondence?mail=contacts');
  for (const [opener, title, field, button, path, said] of [
    ['New contact', 'New contact', 'Name', 'Save contact', /\/correspondence\/contacts$/, 'Contact saved.'],
    ['New thread', 'New thread', 'Subject', 'Start thread', /\/correspondence\/threads$/, 'Thread started.'],
  ] as const) {
    const dialog = page.getByRole('dialog', { name: title });
    const box = dialog.getByLabel(field, { exact: true });
    const save = dialog.getByRole('button', { name: button });
    const answer = await holdAnswer(page, path);
    await page.getByRole('button', { name: opener }).first().click();
    await box.fill(`First ${last}`);
    await save.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: opener }).first().click();
    await box.fill('Words of the second');
    await expect(save, 'the other one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
    answer();
    await expect(told(page, said)).toBeAttached();
    await expect(box).toHaveValue('Words of the second');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  }
  await expect(page.getByText(`First ${last}`).first(), 'the contact is in the list').toBeVisible();
  // The thread started is opened from its message, not over what was being typed.
  await told(page, 'Thread started.').getByRole('button', { name: 'Open' }).click();
  const thread = page.getByRole('dialog', { name: `First ${last}` });
  const wrote = thread.getByPlaceholder('What you wrote, or the facts you want drafted into a request.');
  const recorded = await holdAnswer(page, /\/threads\/[^/]+\/messages$/);
  await wrote.fill('Sent on Monday.');
  await thread.getByRole('button', { name: 'Record message' }).click();
  await wrote.fill('Sent on Tuesday.');
  recorded();
  await expect(thread.getByRole('listitem').filter({ hasText: 'Sent on Monday.' })).toBeVisible();
  await expect(wrote, 'typed while the first was on its way').toHaveValue('Sent on Tuesday.');

  // A contact changed meanwhile is refused and read again, and the one being edited since stays as it is.
  const other = await sent(page, '/api/correspondence/contacts', { name: `Second ${last}`, visibility: 'private' });
  const mine = (await (await page.request.get('/api/correspondence/contacts')).json() as Array<{ id: string; name: string; visibility: string; unit_id: string | null }>).find((c) => c.name === `First ${last}`)!;
  await page.goto('/work/correspondence?mail=contacts');
  const edit = page.getByRole('dialog', { name: 'Edit contact' });
  const editOf = (name: string) => page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  const late = await holdAnswer(page, new RegExp(`/correspondence/contacts/${mine.id}$`), { method: 'PUT' });
  await editOf(`First ${last}`);
  await edit.getByRole('button', { name: 'Save contact' }).click();
  await edit.getByRole('button', { name: 'Cancel' }).click();
  await editOf(other.name);
  await edit.getByLabel('Name', { exact: true }).fill('Words of the second');
  expect((await page.request.put(`/api/correspondence/contacts/${mine.id}`, { headers: H, data: { name: `Renamed ${last}`, visibility: mine.visibility, unit_id: mine.unit_id } })).ok()).toBeTruthy();
  late();
  await expect(page.locator('[data-toasts] [role="alert"]')).toBeAttached();
  await expect(page.locator('main').getByText(`Renamed ${last}`), 'the list holds it as it now stands').toBeAttached();
  await expect(edit.getByLabel('Name', { exact: true })).toHaveValue('Words of the second');
  await edit.getByRole('button', { name: 'Cancel' }).click();
});

test('an error report withdrawn late leaves alone the reason being typed for another', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const short = unique('LW').toUpperCase();
  const team = await sent(page, '/api/org/units', { name: `Late Team ${short}`, short_name: short, parent_id: 'G8' });
  const overview = await (await page.request.get(`/api/error-reports?unit_id=${encodeURIComponent(team.id)}`)).json() as { types: Array<{ id: string; code: string }> };
  const ulo = overview.types.find((t) => t.code === 'ULO')!.id;
  for (const back of [14, 7, 0]) {
    const name = `ULO ${short} ${back}.csv`;
    const source = await page.request.post('/api/work/sources', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': name, 'x-unit-id': team.id, 'x-visibility': 'unit' }, data: `Document,Status\nL-${back},Open\n` });
    expect(source.ok(), await source.text()).toBeTruthy();
    await sent(page, '/api/error-reports/snapshots', { unit_id: team.id, type_id: ulo, as_of: instanceDay(back), source_file_id: (await source.json()).id, sheet_name: name, header_row: 1, key_columns: ['Document'], columns: { Document: 'reference', Status: 'status' }, closed_statuses: ['closed'], note: null });
  }
  await page.goto(`/work/error-reports?unit=${encodeURIComponent(team.id)}&type=${encodeURIComponent(ulo)}`);
  const filed = page.getByRole('table', { name: 'Every report filed' });
  const dialog = page.getByRole('dialog', { name: /^Withdraw the report of / });
  const why = dialog.getByRole('textbox', { name: 'Why' });
  const askFor = (n: number) => filed.getByRole('button', { name: /^Withdraw the report of / }).nth(n).click();
  let answer = await holdAnswer(page, /\/withdraw$/, { answered: (route) => route.fulfill({ status: 409, json: { error: 'That report was withdrawn already.' } }) });
  await askFor(0);
  await why.fill('Filed against the wrong office');
  await dialog.getByRole('button', { name: 'Withdraw it' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await askFor(1);
  await why.fill('Words of the second');
  answer();
  await expect(refused(page, 'That report was withdrawn already.'), 'a refusal is never lost').toBeAttached();
  await expect(dialog).not.toContainText('withdrawn already');
  await expect(why).toHaveValue('Words of the second');

  answer = await holdAnswer(page, /\/withdraw$/);
  await dialog.getByRole('button', { name: 'Withdraw it' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await askFor(2);
  await why.fill('Words of the third');
  answer();
  await expect(told(page, 'Withdrew the ULO report of')).toBeAttached();
  await expect(page.locator('main').getByText('Words of the second'), 'the series shows it withdrawn').toBeAttached();
  await expect(why).toHaveValue('Words of the third');
});

test('choices saved, or a report started, answered late leaves alone the name being typed since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('late');
  await page.goto('/reports/library?type=activity&subject=self&period=year');
  const save = page.getByRole('dialog', { name: 'Save these choices' });
  const name = save.getByRole('textbox', { name: 'Name' });
  const path = /\/report-center\/definitions$/;
  const opener = page.getByRole('button', { name: 'Save these choices' });
  let answer = await holdAnswer(page, path, { answered: (route) => route.fulfill({ status: 409, json: { error: 'You have a saved report with that name.' } }) });
  await opener.click();
  await name.fill(`First ${last}`);
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await save.getByRole('button', { name: 'Cancel' }).click();
  await opener.click();
  await name.fill(`Second ${last}`);
  answer();
  await expect(refused(page, 'You have a saved report with that name.')).toBeAttached();
  await expect(save.getByRole('alert')).toHaveCount(0);
  answer = await holdAnswer(page, path);
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await save.getByRole('button', { name: 'Cancel' }).click();
  await opener.click();
  await name.fill('Words of the third');
  answer();
  await expect(told(page, `Saved Second ${last}.`)).toBeAttached();
  await expect(name).toHaveValue('Words of the third');
  // Nothing typed since: the next set of choices starts with no name, and is not shared.
  const share = save.getByRole('switch', { name: 'Share with a unit' });
  answer = await holdAnswer(page, path);
  await name.fill(`Third ${last}`);
  await share.click();
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await save.getByRole('button', { name: 'Cancel' }).click();
  answer();
  await expect(told(page, `Saved Third ${last}.`)).toBeAttached();
  await opener.click();
  await expect(name).toHaveValue('');
  await expect(share).not.toBeChecked();

  await page.goto('/reports');
  const start = page.getByRole('dialog', { name: 'New report' });
  const title = start.getByLabel('Title');
  const fresh = page.getByRole('button', { name: 'New report' }).first();
  answer = await holdAnswer(page, /\/studio\/reports$/);
  await fresh.click();
  await title.fill(`Started ${last}`);
  await start.getByRole('button', { name: 'Start', exact: true }).click();
  await start.getByRole('button', { name: 'Cancel' }).click();
  await fresh.click();
  await title.fill('Words of the second');
  answer();
  await expect(told(page, `Started ${last}`)).toBeAttached();
  await expect(title).toHaveValue('Words of the second');
  await start.getByRole('button', { name: 'Cancel' }).click();
  await told(page, `Started ${last}`).getByRole('button', { name: 'Open' }).click();
  await expect(page.getByText('Not saved yet. Pick the records this report is built from, then save a revision.')).toBeVisible();
});

test('a Marine enrolled or removed late leaves alone the dialog about another', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Later');
  const others = await browser.newContext();
  for (const first of ['Avery', 'Blake']) {
    await others.clearCookies();
    await others.request.post('/api/auth/register', { headers: H, data: { username: `${first}${last}`.toLowerCase(), password: PASSWORD, first_name: first, last_name: `${first}${last}`, rank_id: 'LCpl' } });
    await joinUnit(page.request, others.request);
  }
  await others.close();
  await page.goto('/team/roster');
  const enroll = page.getByRole('dialog', { name: /^Enroll in / });
  const username = enroll.getByLabel('Username', { exact: true });
  const open = page.getByRole('button', { name: 'Enroll an existing account' });
  let answer = await holdAnswer(page, /\/members\/by-username$/, { answered: (route) => route.fulfill({ json: { ok: true, mode: 'invite', name: 'LCpl Casey Late' } }) });
  await open.click();
  await username.fill('casey.late');
  await enroll.getByRole('button', { name: 'Send invitation' }).click();
  await enroll.getByRole('button', { name: 'Cancel' }).click();
  await open.click();
  await username.fill('drew.late');
  await expect(enroll.getByRole('button', { name: 'Send invitation' })).not.toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(told(page, 'Invitation sent to LCpl Casey Late.')).toBeAttached();
  await expect(username).toHaveValue('drew.late');
  await enroll.getByRole('button', { name: 'Cancel' }).click();

  const remove = (first: string) => page.getByRole('button', { name: new RegExp(`^Remove ${first}${last} from `) });
  const question = page.getByRole('dialog', { name: /^Remove .* from / });
  answer = await holdAnswer(page, /\/members\/[^/]+$/, { method: 'DELETE', answered: (route) => route.fulfill({ status: 409, json: { error: 'That Marine has left already.' } }) });
  await remove('Avery').click();
  await question.getByRole('button', { name: 'Remove', exact: true }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await remove('Blake').click();
  answer();
  await expect(refused(page, 'That Marine has left already.')).toBeAttached();
  await expect(question).toHaveAccessibleName(new RegExp(`Blake${last}`));
});

test('a duty deleted late, or a summary drafted late, leaves alone the duty or the message opened since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const [first, second] = [unique('Late watch A '), unique('Late watch B ')];
  await sent(page, '/api/orgs/G8/duty-types/standard');
  const { types } = await (await page.request.get('/api/record/duty/options')).json() as { types: Array<{ id: string; code: string }> };
  // At an hour of their own: a duty of one type is recorded once from one start, and other tests record this person's at 0800.
  for (const [i, title] of [first, second].entries()) await sent(page, '/api/records/duties', { duty_type_id: types.find((t) => t.code === 'DNCO')!.id, unit_id: 'G8', title, date: instanceDay(i + 1), start_time: '0900', end_date: instanceDay(i + 1), end_time: '1700', visibility: 'unit' });
  await page.goto('/record/duty');
  const row = (title: string) => page.getByRole('row').filter({ hasText: title });
  let answer = await holdAnswer(page, /\/records\/duties\/[^/]+$/, { method: 'DELETE' });
  await row(first).getByRole('button', { name: 'Delete' }).click();
  const question = page.getByRole('dialog', { name: 'Delete this duty?' });
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await row(second).getByRole('button', { name: 'View' }).click();
  answer();
  await expect(told(page, 'Deleted.')).toBeAttached();
  await expect(page.getByRole('dialog', { name: second })).toBeVisible();

  // The feed and the drafting are off in these tests, so both are answered here.
  await page.route(/\/api\/me$/, async (route) => {
    const response = await route.fetch();
    const me = await response.json();
    await route.fulfill({ response, json: { ...me, instance: { ...me.instance, maradminsEnabled: true, aiEnabled: true } } });
  });
  await page.route(/\/api\/ai\/status$/, (route) => route.fulfill({ json: { enabled: true, configured: true, available: true, locked: false, provider: 'test', models: ['test-model'], default_model: 'test-model', workflows: ['maradmin_summary'], notice: '' } }));
  const message = (n: number) => ({ id: `late-${n}`, number: `90${n}/29`, title: `SYNTHETIC MESSAGE ${n}`, summary: '', url: 'https://www.marines.mil/m/901', tags: [], audience: [], published_at: '2029-01-02T00:00:00.000Z', source_hash: null, fetched_at: '2029-01-02T00:00:00.000Z', read_at: '2029-01-02T00:00:00.000Z', saved_at: null, has_text: false, body_source: null, cancelled_by: null, cancelled_at: null, facts: null, for_you: [] });
  await page.route(/\/api\/maradmins(\?|$)/, (route) => route.fulfill({ json: { rows: [message(1), message(2)], sync: { enabled: true, source: '', lastSuccess: null, lastError: null, count: 2, withText: 0, error: null } } }));
  await page.route(/\/api\/maradmins\/late-/, (route) => route.fulfill({ status: 503, json: { error: 'Not here.' } }));
  await page.goto('/maradmins');
  answer = await holdAnswer(page, /\/api\/ai\/assist$/, { answered: (route) => route.fulfill({ json: { output: { plain_language: 'About the first message.' }, model: 'test-model', usage: { total_tokens: 1 } } }) });
  await page.getByRole('button', { name: /SYNTHETIC MESSAGE 1/ }).click();
  await page.getByRole('dialog', { name: 'MARADMIN 901/29' }).getByRole('button', { name: 'Plain-language summary' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /SYNTHETIC MESSAGE 2/ }).click();
  // How much drafting is left is read again once the answer is in the page. The draft was asked for in a dialog that is
  // gone, so it is dropped, and nobody is told to check the facts of something they cannot see.
  const taken = page.waitForResponse(/\/api\/ai\/status$/);
  answer();
  await taken;
  await expect(page.getByRole('dialog', { name: 'MARADMIN 902/29' })).toBeVisible();
  await expect(page.getByText('About the first message.')).toHaveCount(0);
  await expect(told(page, 'Drafted with test-model.')).toHaveCount(0);
});

/** What a message says, found also while a dialog stands over the page and hides it from its roles. */
const said = (page: Page, how: 'status' | 'alert', text: string | RegExp) => expect(page.locator(`[role=${how}]`).filter({ hasText: text }).first()).toBeAttached();

test('a unit or a role saved, or a unit archived, late leaves alone the form or the question opened since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const [first, second, third] = ['One', 'Two', 'Three'].map((n) => unique(`Late ${n} `));
  const made = await page.request.post('/api/org/units', { headers: H, data: { name: first, short_name: first, echelon: 'fire_team', parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();

  await page.goto('/team/units');
  const team = page.getByRole('dialog', { name: 'New team' });
  const name = team.getByLabel('Name', { exact: true });
  let answer = await holdAnswer(page, /\/api\/org\/units$/);
  await page.getByRole('button', { name: 'New team' }).click();
  await name.fill(second);
  await team.getByRole('button', { name: 'Save' }).click();
  await team.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'New team' }).click();
  await name.fill(third);
  await expect(team.getByRole('button', { name: 'Save' }), 'the first one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'status', `${second} created.`);
  await expect(page.locator('table').getByText(second).first(), 'the list holds what was saved').toBeAttached();
  await expect(name).toHaveValue(third);
  await team.getByRole('button', { name: 'Cancel' }).click();

  const archive = (what: string) => page.getByRole('button', { name: `Archive ${what}` });
  const question = (what: string) => page.getByRole('dialog', { name: `Archive ${what}?` });
  answer = await holdAnswer(page, /\/api\/org\/units\/[^/]+$/, { method: 'DELETE' });
  await archive(first).click();
  await question(first).getByRole('button', { name: 'Archive' }).click();
  await question(first).getByRole('button', { name: 'Cancel' }).click();
  await archive(second).click();
  answer();
  await said(page, 'status', 'Unit archived.');
  await expect(page.locator('table').getByText(first), 'the archived one has left the list').toHaveCount(0);
  await expect(question(second)).toBeVisible();
  await question(second).getByRole('button', { name: 'Archive' }).click();
  await expect(question(second)).toHaveCount(0);

  await page.goto('/team/roles');
  const role = page.getByRole('dialog', { name: 'New role' });
  answer = await holdAnswer(page, /\/api\/org\/roles$/);
  await page.getByRole('button', { name: 'New role' }).click();
  await role.getByLabel('Name', { exact: true }).fill(second);
  await role.getByRole('button', { name: 'Save role' }).click();
  await role.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'New role' }).click();
  await role.getByLabel('Description').fill('Words of the second');
  answer();
  await said(page, 'status', 'Role saved.');
  await expect(role.getByLabel('Description')).toHaveValue('Words of the second');
});

/** A Marine who registered and joined G8, by the leader signed in on `page`. */
async function marine(page: Page, browser: Browser, last: string) {
  const own = await browser.newContext();
  const reg = await own.request.post('/api/auth/register', { headers: H, data: { username: unique(last.toLowerCase()), password: PASSWORD, first_name: 'Sam', last_name: last, rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const { user } = await (await own.request.get('/api/me')).json() as { user: { id: string } };
  await joinUnit(page.request, own.request);
  return { id: user.id, context: own };
}

test('a change to several Marines, a responsibility, or a draft let go, answered late leaves alone what was opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Later');
  const { id, context } = await marine(page, browser, last);
  await context.close();

  await page.goto('/team/roster?unit=G8');
  await page.getByRole('row').filter({ hasText: last }).getByRole('checkbox', { name: `Select LCpl ${last}` }).check();
  const change = page.getByRole('region', { name: 'Selected Marines' }).getByRole('button', { name: /^Change/ });
  const bulk = page.getByRole('dialog', { name: 'Change 1 Marine' });
  const responsibility = bulk.getByLabel('Responsibility', { exact: true });
  const choose = async (title: string) => {
    await change.click();
    await bulk.getByRole('combobox').first().click();
    await page.getByRole('option', { name: 'Add a responsibility' }).click();
    await responsibility.fill(title);
  };
  await choose('Safety NCO');
  // A preview is of what was asked: one answered after the change was typed over would let it through unseen.
  let answer = await holdAnswer(page, /\/personnel\/bulk$/);
  const answered = page.waitForResponse(/\/personnel\/bulk$/);
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await responsibility.fill('Voting Officer');
  answer();
  await answered;
  await expect(bulk.getByRole('button', { name: 'Preview' })).not.toHaveAttribute('aria-busy', 'true');
  await expect(bulk.getByRole('button', { name: 'Apply to 1' })).toBeDisabled();
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await expect(bulk.getByRole('region', { name: 'Preview' })).toContainText('can be changed.');
  answer = await holdAnswer(page, /\/personnel\/bulk$/);
  await bulk.getByRole('button', { name: 'Apply to 1' }).click();
  await bulk.getByRole('button', { name: 'Cancel' }).click();
  await choose('Words of the second');
  await expect(bulk.getByRole('button', { name: 'Apply to 1' }), 'the first one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'status', 'Changed 1 Marine.');
  await expect(responsibility).toHaveValue('Words of the second');

  await page.goto(`/team/${id}`);
  const add = page.getByRole('button', { name: 'Add', exact: true });
  const one = page.getByRole('dialog', { name: `New responsibility for LCpl ${last}` });
  answer = await holdAnswer(page, /\/responsibilities$/, { answered: (route) => route.fulfill({ status: 503, json: { error: 'The service is being updated.' } }) });
  await add.click();
  await one.getByLabel('Responsibility').fill('Barracks NCO');
  await one.getByRole('button', { name: 'Add' }).click();
  await one.getByRole('button', { name: 'Cancel' }).click();
  await add.click();
  await one.getByLabel('Responsibility').fill('Words of the second');
  await expect(one.getByRole('button', { name: 'Add' })).not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'alert', 'The service is being updated.');
  answer = await holdAnswer(page, /\/responsibilities$/);
  await one.getByRole('button', { name: 'Add' }).click();
  await one.getByRole('button', { name: 'Cancel' }).click();
  await add.click();
  await one.getByLabel('Responsibility').fill('Words of the third');
  answer();
  await said(page, 'status', 'Words of the second added for');
  await expect(one.getByLabel('Responsibility')).toHaveValue('Words of the third');

  // A draft on its way out keeps its form, as one being saved does.
  const drafted = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'personnel_change', subject_id: id, unit_id: 'G8', payload: { changes: { billet: 'Budget Analyst', reason: 'PCS orders' } } } });
  expect(drafted.ok(), await drafted.text()).toBeTruthy();
  await page.goto(`/team/${id}?draft=${(await drafted.json()).id}`);
  const form = page.getByRole('dialog', { name: /billet and assignment/ });
  answer = await holdAnswer(page, /\/api\/drafts\/forms\/[^/]+$/, { method: 'DELETE' });
  await form.getByRole('button', { name: 'Discard draft' }).click();
  const question = page.getByRole('dialog', { name: 'Discard this draft?' });
  await question.getByRole('button', { name: 'Discard', exact: true }).click();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(form.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  answer();
  await said(page, 'status', 'Draft discarded.');
  await expect(form).toHaveCount(0);
});

test('a Marine’s profile refused, or saved, late leaves alone the form opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Later');
  const { id, context } = await marine(page, browser, last);
  await context.close();
  await page.goto(`/team/${id}`);
  const edit = page.getByRole('button', { name: 'Edit profile' });
  const form = page.getByRole('dialog', { name: `Edit ${last}'s profile` });
  const mos = form.getByLabel('MOS');
  const save = form.getByRole('button', { name: 'Save', exact: true });

  let answer = await holdAnswer(page, /\/team\/[^/]+\/profile$/, { method: 'PUT', answered: (route) => route.fulfill({ status: 400, json: { error: 'Check the first name.', fieldErrors: { first_name: 'Refused in the first.' } } }) });
  await edit.click();
  await save.click();
  await expect(save, 'a second press sends nothing').toHaveAttribute('aria-busy', 'true');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await edit.click();
  await mos.fill('3451');
  await expect(save, 'the first one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'alert', 'Check the first name.');
  await expect(form.getByRole('alert'), 'nor its refusal').toHaveCount(0);
  await expect(form.getByLabel('First name')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(mos).toHaveValue('3451');

  answer = await holdAnswer(page, /\/team\/[^/]+\/profile$/, { method: 'PUT' });
  await save.click();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await edit.click();
  await form.getByLabel('First name').fill('Words of the second');
  answer();
  await said(page, 'status', 'Profile updated.');
  await expect(page.locator('main').getByText(/MOS 3451/).first(), 'the page holds what was saved').toBeAttached();
  await expect(form.getByLabel('First name')).toHaveValue('Words of the second');
});

test('a unit’s leader named, or a person added to a role, late leaves alone the form opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Later');
  await (await marine(page, browser, last)).context.close();
  const teams = [unique('Led One '), unique('Led Two ')] as [string, string];
  for (const name of teams) expect((await page.request.post('/api/org/units', { headers: H, data: { name, short_name: name, echelon: 'fire_team', parent_id: 'G8' } })).ok()).toBeTruthy();

  // Both are answered here and never sent on, so nobody's lead or role changes.
  await page.goto('/console/G8/units');
  await confirmSudoIfAsked(page);
  const leader = (team: string) => page.getByRole('dialog', { name: `Leader for ${team}` });
  const name = async (team: string) => {
    await page.getByRole('button', { name: `Set leader for ${team}` }).click();
    await leader(team).getByRole('combobox', { name: 'Member' }).fill(last);
    await page.getByRole('option', { name: new RegExp(last) }).click();
  };
  let answer = await holdAnswer(page, /\/units\/[^/]+\/leader$/, { answered: (route) => route.fulfill({ json: { sessionsRevoked: 0 } }) });
  await name(teams[0]);
  await leader(teams[0]).getByRole('button', { name: 'Set leader' }).click();
  await leader(teams[0]).getByRole('button', { name: 'Cancel' }).click();
  await name(teams[1]);
  await expect(leader(teams[1]).getByRole('button', { name: 'Set leader' }), 'the first one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'status', 'Leader set.');
  await expect(leader(teams[1]).getByRole('button', { name: /^Change from / })).toBeVisible();

  await page.goto('/team/roles');
  const add = page.getByRole('dialog', { name: 'Add a person to NCO' });
  const choose = async () => {
    await page.getByRole('button', { name: 'Add person to NCO', exact: true }).click();
    await add.getByRole('combobox', { name: 'Member' }).click();
    await page.getByRole('option', { name: new RegExp(last) }).click();
  };
  answer = await holdAnswer(page, /\/team\/[^/]+\/roles$/, { answered: (route) => route.fulfill({ json: {} }) });
  await choose();
  await add.getByRole('button', { name: 'Add', exact: true }).click();
  await add.getByRole('button', { name: 'Cancel' }).click();
  await choose();
  await expect(add.getByRole('button', { name: 'Add', exact: true })).not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'status', 'Role granted.');
  await expect(add.getByRole('combobox', { name: 'Member' })).toContainText(last);
});

test('a hold refused, or a schedule saved, late is said in a message and leaves alone the form opened since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/retention');
  await confirmSudoIfAsked(page);
  const hold = page.getByRole('dialog', { name: 'Place a legal hold' });
  const place = hold.getByRole('button', { name: 'Place the hold' });
  let answer = await holdAnswer(page, /\/api\/orgs\/G8\/holds$/, { answered: (route) => route.fulfill({ status: 503, json: { error: 'The service is being updated.' } }) });
  await page.getByRole('button', { name: 'Place a hold' }).click();
  await hold.getByLabel('Reason').fill('Words of the first');
  await place.click();
  await hold.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Place a hold' }).click();
  await hold.getByLabel('Reason').fill('Words of the second');
  await expect(place, 'the first one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await said(page, 'alert', 'The service is being updated.');
  await expect(hold.getByRole('alert'), 'nor its refusal').toHaveCount(0);
  await expect(hold.getByLabel('Reason')).toHaveValue('Words of the second');
  await hold.getByRole('button', { name: 'Cancel' }).click();

  // Answered here and never sent on, so no schedule is left behind for the specs that read them.
  answer = await holdAnswer(page, /\/retention\/schedule$/, { method: 'PUT', answered: (route) => route.fulfill({ json: {} }) });
  const change = (kind: string) => page.getByRole('row').filter({ hasText: kind }).getByRole('button', { name: /^(Set|Edit|Change)$/ }).click();
  const schedule = (kind: string) => page.getByRole('dialog', { name: `Retention for ${kind}` });
  await change('Awards');
  await schedule('Awards').getByRole('button', { name: 'Save schedule' }).click();
  await schedule('Awards').getByRole('button', { name: 'Cancel' }).click();
  await change('Trainings');
  await schedule('Trainings').getByLabel('Authority').fill('Example records schedule, item 12');
  answer();
  await said(page, 'status', 'Schedule saved.');
  await expect(schedule('Trainings').getByLabel('Authority')).toHaveValue('Example records schedule, item 12');
});

test('a roster read, or sign-in details sent, late fills in nothing in the dialog opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const mailed = await browser.newContext();
  const username = unique('latemail');
  const reg = await mailed.request.post('/api/auth/register', { headers: H, data: { username, password: PASSWORD, first_name: 'Sam', last_name: 'Later', rank_id: 'LCpl', email: `${username}@example.mil` } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  await joinUnit(page.request, mailed.request);
  await mailed.close();
  await page.goto('/console/people');
  await confirmSudoIfAsked(page);

  const importing = page.getByRole('dialog', { name: 'Import accounts from a roster' });
  const open = page.getByRole('button', { name: 'Import accounts' });
  const roster = (first: string) => importing.getByLabel('Choose a roster file').setInputFiles({ name: `${first}.csv`, mimeType: 'text/csv', buffer: Buffer.from(`First Name,Last Name,Username,Role\n${first},Import,${unique(`${first.toLowerCase()}.`)},Marine`) });
  let answer = await holdAnswer(page, /\/accounts\/import$/);
  await open.click();
  await roster('Avery');
  await expect(importing.getByText('Reading…')).toBeVisible();
  await importing.getByRole('button', { name: 'Cancel' }).click();
  await open.click();
  await expect(importing.getByText('Reading…'), 'nothing was chosen in this one').toHaveCount(0);
  let answered = page.waitForResponse(/\/accounts\/import$/);
  answer();
  await (await answered).finished();
  await roster('Blake');
  await expect(importing.getByRole('row').filter({ hasText: 'Blake' })).toBeVisible();
  await expect(importing.getByRole('row').filter({ hasText: 'Avery' })).toHaveCount(0);
  await importing.getByRole('button', { name: 'Cancel' }).click();
  // Another file chosen while the first is still being read is the one the dialog is about.
  answer = await holdAnswer(page, /\/accounts\/import$/);
  await open.click();
  await roster('Avery');
  await roster('Blake');
  await expect(importing.getByRole('row').filter({ hasText: 'Blake' })).toBeVisible();
  answered = page.waitForResponse(/\/accounts\/import$/);
  answer();
  await (await answered).finished();
  await expect(importing.getByRole('row').filter({ hasText: 'Avery' })).toHaveCount(0);
  await expect(importing.getByRole('row').filter({ hasText: 'Blake' })).toBeVisible();
  await importing.getByRole('button', { name: 'Cancel' }).click();

  const details = page.getByRole('dialog', { name: 'Email sign-in details' });
  const begin = page.getByRole('button', { name: 'Email sign-in details' });
  const send = details.getByRole('button', { name: /^Send to \d+ (person|people)$/ });
  answer = await holdAnswer(page, /\/accounts\/sign-in-details$/, { method: 'GET', answered: (route) => route.fulfill({ status: 503, json: { error: 'The service is being updated.' } }) });
  await begin.click();
  await details.getByRole('button', { name: 'Cancel' }).click();
  await begin.click();
  await expect(send).toBeEnabled();
  answer();
  await said(page, 'alert', 'The service is being updated.');
  await expect(send).toBeVisible();
  // Closing stops it after the batch on its way; what that batch says is not the next opening's.
  answer = await holdAnswer(page, /\/accounts\/sign-in-details$/, { answered: (route) => route.fulfill({ json: { results: [] } }) });
  await send.click();
  await page.keyboard.press('Escape');
  await begin.click();
  await expect(send, 'the first one’s wait is not this one’s').toBeEnabled();
  answer();
  await said(page, 'status', /^Sign-in details sent to 0 people before you stopped\.$/);
  await expect(send).toBeEnabled();
});

test('accounts being made keep their dialog when a roster chosen earlier is read late', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/people');
  await confirmSudoIfAsked(page);
  const importing = page.getByRole('dialog', { name: 'Import accounts from a roster' });
  const roster = (first: string) => importing.getByLabel('Choose a roster file').setInputFiles({ name: `${first}.csv`, mimeType: 'text/csv', buffer: Buffer.from(`First Name,Last Name,Username,Role\n${first},Import,${unique(`${first.toLowerCase()}.`)},Marine`) });
  const read = await holdAnswer(page, /\/accounts\/import$/);
  await page.getByRole('button', { name: 'Import accounts' }).click();
  await roster('Avery');
  await roster('Blake');
  const made = await holdAnswer(page, /\/accounts\/import\?apply=1$/);
  await importing.getByRole('button', { name: 'Create 1 account' }).click();
  const answered = page.waitForResponse(/\/accounts\/import$/);
  read();
  await (await answered).finished();
  // The temporary passwords are in the answer still to come, so nothing closes the dialog before it.
  await page.keyboard.press('Escape');
  await expect(importing.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  made();
  await expect(page.getByRole('dialog', { name: 'Accounts created' }).getByText('1 row had no temporary password, so one was made. It is shown only now.')).toBeVisible();
});

test('an announcement changed or withdrawn late leaves alone the one opened since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const posted: Array<{ id: string; message: string }> = [];
  for (const n of ['First', 'Second']) {
    const res = await page.request.post('/api/orgs/G8/announcements', { headers: H, data: { message: `${n} notice ${unique('')}` } });
    expect(res.ok(), await res.text()).toBeTruthy();
    posted.push((await res.json()).announcement);
  }
  const [first, second] = posted as [typeof posted[number], typeof posted[number]];
  try {
    await page.goto('/console/G8/announcements');
    await confirmSudoIfAsked(page);
    const dialog = page.getByRole('dialog', { name: 'Edit the announcement' });
    const words = dialog.getByLabel('Message');
    const press = (what: 'Edit' | 'Withdraw', which: { message: string }) => page.locator('[data-announcement="showing"]').filter({ hasText: which.message }).getByRole('button', { name: new RegExp(`^${what} the announcement`) }).click();
    let answer = await holdAnswer(page, /\/announcements\/[^/]+$/, { method: 'PATCH', answered: (route) => route.fulfill({ status: 503, json: { error: 'The service is being updated.' } }) });
    await press('Edit', first);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await press('Edit', second);
    answer();
    await said(page, 'alert', 'The service is being updated.');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    answer = await holdAnswer(page, /\/announcements\/[^/]+$/, { method: 'PATCH' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await press('Edit', first);
    await words.fill('Words of the second');
    answer();
    await said(page, 'status', 'Announcement changed.');
    await expect(words).toHaveValue('Words of the second');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    const question = page.getByRole('dialog', { name: 'Withdraw this announcement?' });
    answer = await holdAnswer(page, /\/withdraw$/);
    await press('Withdraw', first);
    await question.getByRole('button', { name: 'Withdraw' }).click();
    await question.getByRole('button', { name: 'Cancel' }).click();
    await press('Withdraw', second);
    await expect(question.getByRole('button', { name: 'Withdraw' })).not.toHaveAttribute('aria-busy', 'true');
    answer();
    await said(page, 'status', 'Withdrawn. It is gone from every page.');
    await expect(page.locator('[data-announcement="withdrawn"]').filter({ hasText: first.message })).toBeAttached();
    await expect(question).toContainText(second.message);
  } finally {
    for (const a of posted) await page.request.post(`/api/orgs/G8/announcements/${a.id}/withdraw`, { headers: H });
  }
});

test('an entry on its way to another record type keeps its dialog, where a refusal is read', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const entry = await page.request.post('/api/records/activities', { headers: H, data: { title: `Received a coin ${unique('')}`, date: instanceDay() } });
  expect(entry.ok(), await entry.text()).toBeTruthy();
  await page.goto(`/records/${(await entry.json()).id}`);
  const move = page.getByRole('dialog', { name: 'Move to another record type' });
  const answer = await holdAnswer(page, /\/move$/, { answered: (route) => route.fulfill({ status: 503, json: { error: 'The service is being updated.' } }) });
  await page.getByRole('button', { name: /^Move to…/ }).click();
  await move.getByRole('button', { name: /^Move to / }).click();
  await page.keyboard.press('Escape');
  await expect(move.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  answer();
  await expect(move.getByRole('alert'), 'a refusal is read where the words were typed').toHaveText('The service is being updated.');
});

test('a duty approved late does not come back over the one opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const types = await page.request.post('/api/orgs/G8/duty-types/standard', { headers: H });
  expect(types.ok(), await types.text()).toBeTruthy();
  const { context } = await marine(page, browser, unique('Latewatch'));
  const { types: offered } = await (await context.request.get('/api/record/duty/options')).json() as { types: Array<{ id: string; code: string }> };
  const titles = ['First watch ', 'Second watch '].map((t) => unique(t));
  for (const [i, title] of titles.entries()) {
    const day = instanceDay(i + 3);
    const stood = await context.request.post('/api/records/duties', { headers: H, data: { duty_type_id: offered.find((t) => t.code === 'DNCO')!.id, unit_id: 'G8', title, date: day, start_time: '0800', end_date: day, end_time: '1600', visibility: 'unit' } });
    expect(stood.ok(), await stood.text()).toBeTruthy();
  }
  await context.close();
  await page.goto('/record/duty?who=review');
  const duty = (title: string) => page.getByRole('dialog', { name: title });
  const read = (title: string) => page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: title, exact: true }).click();
  const answer = await holdAnswer(page, /\/api\/records\/duties\/[^/]+\/review$/);
  await read(titles[0]!);
  await duty(titles[0]!).getByRole('region', { name: 'Your decision' }).getByRole('button', { name: /^Approve .*for/ }).click();
  await page.keyboard.press('Escape');
  await expect(duty(titles[0]!)).toHaveCount(0);
  await read(titles[1]!);
  await expect(duty(titles[1]!)).toBeVisible();
  answer();
  await said(page, 'status', /^Approved for/);
  await expect(page.locator('tr').filter({ hasText: titles[0]! }), 'it has left the queue').toHaveCount(0);
  await expect(duty(titles[1]!)).toBeVisible();
});

test('words typed into a form on the page while its answer is on the way stay there', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // One line to add a task, made for adding several.
  await page.goto('/work/tasks');
  const add = page.getByRole('form', { name: 'Add a task' });
  const task = add.getByLabel('Task', { exact: true });
  let answer = await holdAnswer(page, /\/api\/records\/tasks$/);
  await task.fill(unique('First line '));
  await add.getByLabel('Due').fill('2027-01-04');
  await task.press('Enter');
  await task.fill('Second line');
  answer();
  await expect(told(page, 'Task added.')).toBeAttached();
  await expect(task).toHaveValue('Second line');
  await expect(add.getByLabel('Due'), 'what went with the first goes with it').toHaveValue('');

  const entry = await sent(page, '/api/records/activities', { title: unique('Reconciled the ledger '), date: '2026-02-02', visibility: 'private' });
  await page.goto(`/records/${entry.id}`);
  const remark = page.getByLabel('Write a remark');
  answer = await holdAnswer(page, /\/comments$/);
  await remark.fill('The first remark.');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await remark.fill('The next one.');
  answer();
  await expect(page.getByRole('list', { name: 'What has been said' }).getByText('The first remark.')).toBeVisible();
  await expect(remark).toHaveValue('The next one.');

  // A document's history: the form stays open for what it holds.
  const work = await sent(page, '/api/work/items', { unit_id: 'G8', title: 'Synthetic document to note', reference: unique('NOTE-') });
  await sent(page, `/api/work/items/${work.id}/claim`);
  await page.goto(`/work/items/${work.id}`);
  const did = page.getByRole('region', { name: 'What did you do?' });
  answer = await holdAnswer(page, /\/actions$/);
  await did.getByLabel(/^How many/).fill('3');
  await did.getByLabel(/^What happened/).fill('Checked three invoices.');
  await did.getByRole('button', { name: 'Record what you did' }).click();
  await did.getByLabel(/^What happened/).fill('Called the vendor.');
  answer();
  await expect(told(page, /^Recorded/)).toBeAttached();
  await expect(did.getByLabel(/^What happened/)).toHaveValue('Called the vendor.');
  await expect(did.getByLabel(/^How many/)).toHaveValue('');
  await page.getByRole('button', { name: 'Add a note' }).click();
  const history = page.getByRole('region', { name: 'Add to the history' });
  answer = await holdAnswer(page, /\/entries$/);
  await history.getByLabel('What you found').fill('The balance is right.');
  await history.getByRole('button', { name: 'Add', exact: true }).click();
  await history.getByLabel('What you found').fill('The vendor is closed today.');
  answer();
  await expect(told(page, 'Added to the history.')).toBeAttached();
  await expect(history.getByLabel('What you found')).toHaveValue('The vendor is closed today.');
  // A value may go with no words, so the next amount counts as typed since too, and one already sent is not offered again.
  await history.getByLabel('What you found').fill('');
  await history.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Record a value' }).click();
  const [figure, words] = [history.getByLabel(/^Amount/), history.getByLabel('What you saw')];
  const put = history.getByRole('button', { name: 'Add', exact: true });
  const recorded = async (typing: () => Promise<void>) => {
    answer = await holdAnswer(page, /\/entries$/);
    await put.click();
    await typing();
    await expect(put).toHaveAttribute('aria-busy', 'true');
    answer();
    await expect(put, 'the form is still open').not.toHaveAttribute('aria-busy', 'true');
  };
  await figure.fill('100.00');
  await recorded(() => figure.fill('250.00'));
  await expect(figure).toHaveValue('250.00');
  await recorded(() => words.fill('Read again at noon.'));
  await expect(words).toHaveValue('Read again at noon.');
  await expect(figure, 'what was sent cannot be recorded twice').toHaveValue('');

  // An invitation and a join code, each of which clears for the next.
  await page.goto('/team/invitations');
  answer = await holdAnswer(page, /\/invites$/);
  await page.getByLabel('First name').fill('Avery');
  await page.getByLabel('Last name').fill('Stone');
  await page.getByRole('button', { name: 'Create link' }).click();
  await page.getByLabel('First name').fill('Blake');
  answer();
  await expect(page.getByText('Invitation ready')).toBeVisible();
  await expect(page.getByLabel('First name')).toHaveValue('Blake');
  await expect(page.getByLabel('Last name')).toHaveValue('');
  answer = await holdAnswer(page, /\/join-codes$/);
  await page.getByLabel(/^Note/).fill('First squad');
  await page.getByRole('button', { name: 'Create join code' }).click();
  await page.getByLabel(/^Note/).fill('Second squad');
  answer();
  await expect(told(page, 'Join code created.')).toBeAttached();
  await expect(page.getByLabel(/^Note/)).toHaveValue('Second squad');
});

test('an internal note begun while another is on its way does not turn into a reply', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const ticket = await sent(page, '/api/support/tickets', { subject: unique('Cannot open a report '), body: 'It says the page is not here.', category: 'bug' }) as { id: string };
  await page.goto(`/support/${ticket.id}`);
  const answer = await holdAnswer(page, /\/api\/support\/tickets\/[^/]+\/messages$/);
  await page.getByRole('switch', { name: /Internal note/ }).click();
  await page.getByRole('textbox', { name: 'Internal note' }).fill('Looks like a stale link.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await page.getByRole('textbox', { name: 'Internal note' }).fill('Ask whoever sent it.');
  answer();
  await expect(told(page, 'Note added.')).toBeAttached();
  await expect(page.getByRole('textbox', { name: 'Internal note' })).toHaveValue('Ask whoever sent it.');
  await expect(page.getByRole('switch', { name: /Internal note/ })).toBeChecked();
});

test('a task saved with its answer lost, and saved again, is in the list once', async ({ page }) => {
  await registerAs(page, unique('lostsave'));
  await page.goto('/work/tasks');
  await page.route('**/api/records/tasks', async (route) => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
  await page.getByRole('button', { name: 'New task' }).first().click();
  const form = page.getByRole('dialog', { name: 'New task' });
  await form.getByLabel('Title').fill('Certify the travel vouchers');
  await form.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await form.getByRole('button', { name: 'Add task' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator('main').getByText('Certify the travel vouchers')).toHaveCount(1);
  expect(await (await page.request.get('/api/records/tasks', { headers: H })).json()).toHaveLength(1);
});

test('the authenticator turned on, or new recovery codes asked for, with two presses sends one', async ({ page }) => {
  await registerAs(page, unique('twice'));
  expect((await page.request.post('/api/auth/sudo', { headers: H, data: { password: PASSWORD } })).ok()).toBeTruthy();
  const asked: string[] = [];
  page.on('request', (r) => { if (/\/api\/me\/mfa\//.test(r.url())) asked.push(new URL(r.url()).pathname.replace('/api/me/mfa/', '')); });
  await page.goto('/settings?tab=security');
  const setUp = page.getByRole('dialog', { name: 'Set up your authenticator' });
  const codes = page.getByRole('dialog', { name: 'Recovery codes' });
  let answer = await holdAnswer(page, /\/mfa\/totp\/start$/);
  await page.getByRole('button', { name: 'Set up', exact: true }).dblclick();
  answer();
  await expect(setUp).toBeVisible();
  expect(asked).toEqual(['totp/start']);
  const secret = (await setUp.locator('code').textContent())!;
  await setUp.getByLabel('Code from the app').fill(totpCode(secret, Math.floor(Date.now() / 30_000)));
  answer = await holdAnswer(page, /\/mfa\/totp\/confirm$/);
  await setUp.getByRole('button', { name: 'Turn on' }).dblclick();
  answer();
  await expect(codes).toBeVisible();
  await codes.getByRole('button', { name: 'I saved them' }).click();
  answer = await holdAnswer(page, /\/mfa\/recovery\/regenerate$/);
  await page.getByRole('button', { name: 'New recovery codes' }).dblclick();
  answer();
  await expect(codes).toBeVisible();
  expect(asked).toEqual(['totp/start', 'totp/confirm', 'recovery/regenerate']);
});
