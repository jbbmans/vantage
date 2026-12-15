import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, unique } from './fixtures';

// Deleting queued work: from a row, from the case, the selected cases, or the whole queue. A deleted case can be
// restored for 30 days, from the notice's Undo or from the Deleted list.

const H = { 'x-vantage-client': '1' };
test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

async function makeCase(page: Page, reference: string) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic delete check', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  return made.json() as Promise<{ id: string; version: number }>;
}
const gone = async (page: Page, id: string) => (await page.request.get(`/api/work/items/${id}`)).status() === 404;
const deletedIds = async (page: Page) => ((await (await page.request.get('/api/work/deleted')).json()).items as { id: string }[]).map((i) => i.id);

async function findInQueue(page: Page, reference: string, rows = 1) {
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(rows);
}

test('Delete on a queue row removes the case at once, and Undo brings it back', async ({ page }) => {
  const reference = unique('DEL-ROW-');
  const item = await makeCase(page, reference);
  await page.goto('/work/queue');
  await findInQueue(page, reference);
  await page.getByRole('row').filter({ hasText: reference }).getByRole('button', { name: `Delete ${reference}` }).click();
  await toast(page, `Deleted ${reference}.`);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);
  expect(await gone(page, item.id)).toBe(true);

  await page.getByRole('status').filter({ hasText: `Deleted ${reference}.` }).getByRole('button', { name: 'Undo' }).click();
  await toast(page, 'Restored.');
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  expect(await gone(page, item.id)).toBe(false);
});

test('Delete selected removes every chosen case, and the Deleted list restores one', async ({ page }) => {
  const tag = unique('DEL-SEL-');
  const first = await makeCase(page, `${tag}-A`);
  const second = await makeCase(page, `${tag}-B`);
  await page.goto('/work/queue');
  await findInQueue(page, tag, 2);
  await page.getByRole('checkbox', { name: new RegExp(`^Select ${tag}-A`) }).check();
  await page.getByRole('checkbox', { name: new RegExp(`^Select ${tag}-B`) }).check();
  await page.getByRole('button', { name: 'Delete selected' }).click();
  await toast(page, 'Deleted 2 cases.');
  expect(await gone(page, first.id)).toBe(true);
  expect(await gone(page, second.id)).toBe(true);

  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Deleted work' });
  await dialog.getByRole('button', { name: `Restore ${tag}-A` }).click();
  await toast(page, 'Restored to the queue.');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await findInQueue(page, tag, 1);
  expect(await gone(page, first.id)).toBe(false);
  expect(await gone(page, second.id)).toBe(true);
});

test('Delete on the case page goes back to the queue, and Undo opens the case again', async ({ page }) => {
  const reference = unique('DEL-CASE-');
  const item = await makeCase(page, reference);
  await page.goto(`/work/items/${item.id}`);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/work\/queue/);
  await toast(page, `Deleted ${reference}.`);
  expect(await gone(page, item.id)).toBe(true);
  await page.getByRole('status').filter({ hasText: `Deleted ${reference}.` }).getByRole('button', { name: 'Undo' }).click();
  await expect(page).toHaveURL(new RegExp(`/work/items/${item.id}`));
  expect(await gone(page, item.id)).toBe(false);
});

test('Clear queue asks once, then deletes every case in the queue; the Deleted list can restore them all', async ({ page }) => {
  const reference = unique('DEL-ALL-');
  const item = await makeCase(page, reference);
  const before = new Set(await deletedIds(page));
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Clear queue' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete every case in the queue?' });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(await gone(page, item.id), 'Cancel deletes nothing').toBe(false);

  await page.getByRole('button', { name: 'Clear queue' }).click();
  await confirm.getByRole('button', { name: 'Delete them' }).click();
  await toast(page, /^Deleted \d+ cases?\./);
  expect(await gone(page, item.id)).toBe(true);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);

  // Put back only what this test cleared, so the cases other tests made stay as they were.
  const cleared = (await deletedIds(page)).filter((id) => !before.has(id));
  expect(cleared).toContain(item.id);
  const restored = await page.request.post('/api/work/items/restore', { headers: H, data: { ids: cleared } });
  expect(restored.ok(), await restored.text()).toBeTruthy();
  expect(await gone(page, item.id)).toBe(false);
});
