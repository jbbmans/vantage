import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, unique } from './fixtures';

// The queue and tasks, made quicker: three stages (Open, Working, Done), Done from the queue's row, and a task added on
// one line and checked off from the list.

const H = { 'x-vantage-client': '1' };
test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

async function makeCase(page: Page, reference: string) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic simple-stage check', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  return made.json() as Promise<{ id: string; version: number }>;
}

test('a case moves Open, Working, Done from its header, and Working claims it in the same click', async ({ page }) => {
  const reference = unique('SIMPLE-');
  const item = await makeCase(page, reference);
  await page.goto(`/work/items/${item.id}`);
  const stage = page.getByRole('group', { name: 'Stage' });
  await expect(stage.getByRole('button', { name: 'Open', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: 'Move to stage' }), 'the nine-stage menu is gone').toHaveCount(0);

  await stage.getByRole('button', { name: 'Working', exact: true }).click();
  await toast(page, 'Moved to Working.');
  await expect(stage.getByRole('button', { name: 'Working', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const held = await (await page.request.get(`/api/work/items/${item.id}`)).json();
  expect(held.item.claimed_by, 'Working on a document is holding it').toBeTruthy();
  expect(held.item.stage).toBe('researching');

  await stage.getByRole('button', { name: 'Done', exact: true }).click();
  await toast(page, 'Moved to Done.');
  await expect(stage.getByRole('button', { name: 'Done', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect((await (await page.request.get(`/api/work/items/${item.id}`)).json()).item.stage).toBe('resolved');
});

test('Done on a queue row closes the case without opening it, and the row reads Done', async ({ page }) => {
  const reference = unique('ROWDONE-');
  const item = await makeCase(page, reference);
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  const row = page.getByRole('row').filter({ hasText: reference });
  await expect(row.getByText('Open', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: `Mark ${reference} done` }).click();
  await toast(page, `${reference} is done.`);
  await expect(page).toHaveURL(/\/work\/queue/);
  expect((await (await page.request.get(`/api/work/items/${item.id}`)).json()).item.stage).toBe('resolved');
});

test('a task added on one line is in the list, and checking it off completes it', async ({ page }) => {
  const title = `Turn in the TAD voucher ${unique('t')}`;
  await page.goto('/work/tasks');
  const add = page.getByRole('form', { name: 'Add a task' });
  await add.getByLabel('Task', { exact: true }).fill(title);
  await add.getByLabel('Task', { exact: true }).press('Enter');
  await toast(page, 'Task added.');
  const link = page.getByRole('link', { name: title });
  await expect(link).toBeVisible();
  await expect(add.getByLabel('Task', { exact: true }), 'the line clears for the next one').toHaveValue('');
  await page.getByRole('listitem').filter({ has: link }).getByRole('button', { name: 'Complete task' }).click();
  // Done work leaves the open list, and is there to reopen with completed tasks shown.
  await expect(link).toHaveCount(0);
  await page.getByLabel('Show completed').check();
  await expect(page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title }) }).getByRole('button', { name: 'Reopen task' })).toBeVisible();
});

test('the task form opens short, with the rarely used fields one click away', async ({ page }) => {
  await page.goto('/work/tasks');
  await page.getByRole('button', { name: 'New task' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog.getByLabel('Title')).toBeVisible();
  await expect(dialog.getByLabel('Due')).toBeVisible();
  await expect(dialog.getByText('Priority', { exact: true }), 'priority waits under More options').toHaveCount(0);
  await dialog.getByRole('button', { name: 'More options' }).click();
  await expect(dialog.getByText('Priority', { exact: true })).toBeVisible();
});
