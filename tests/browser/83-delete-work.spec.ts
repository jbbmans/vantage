import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, joinUnit, loginAs, OPERATOR, PASSWORD, unique } from './fixtures';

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
  await toast(page, 'Deleted 2 documents.');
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

test('the Deleted list shows the whole date a document can be restored until, on a phone and beside a long title', async ({ page }) => {
  const tag = unique('DEL-DATE-');
  const make = async (reference: string, title: string) => {
    const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title, reference } });
    expect(made.ok(), await made.text()).toBeTruthy();
    return (await made.json()).id as string;
  };
  const ids = [await make(`${tag}-A`, 'Synthetic delete check'), await make(`${tag}-B`, 'Synthetic delete check with a title longer than one line of the list '.repeat(3).trim())];
  expect((await page.request.post('/api/work/items/delete', { headers: H, data: { ids } })).ok()).toBeTruthy();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/work/queue');
    await page.getByRole('button', { name: 'Deleted', exact: true }).click();
    const list = page.getByRole('dialog', { name: 'Deleted work' }).getByRole('list', { name: 'Deleted documents' });
    for (const reference of [`${tag}-A`, `${tag}-B`]) {
      const row = list.getByRole('listitem').filter({ hasText: reference });
      const date = row.getByText(/restorable until \d{2} \w{3} \d{2}$/);
      await expect(date).toBeVisible();
      expect(await date.evaluate((el) => el.scrollWidth - el.clientWidth), `the date for ${reference} is cut off at ${width} px`).toBeLessThanOrEqual(1);
      const [inner, outer] = [(await date.boundingBox())!, (await row.locator('> div').boundingBox())!];
      expect(inner.x + inner.width, `the date for ${reference} runs under its button at ${width} px`).toBeLessThanOrEqual(outer.x + outer.width + 1);
    }
  }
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

test('Clear queue says how many cases go and whose open work is among them, then deletes them; the Deleted list can restore them all', async ({ page, browser }) => {
  const reference = unique('DEL-ALL-');
  const item = await makeCase(page, reference);
  // Open work in another Marine's hands: the question counts it and names its holders, and she is told when it goes.
  const marine = await browser.newContext();
  const last = `Vance${unique('')}`;
  const registered = await marine.request.post('/api/auth/register', { headers: H, data: { username: unique('holder'), password: PASSWORD, first_name: 'Rae', last_name: last, rank_id: 'LCpl' } });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  await joinUnit(page.request, marine.request);
  const held = await makeCase(page, unique('DEL-HELD-'));
  const claimed = await marine.request.post(`/api/work/items/${held.id}/claim`, { headers: H, data: {} });
  expect(claimed.ok(), await claimed.text()).toBeTruthy();

  const before = new Set(await deletedIds(page));
  const counted = await (await page.request.get('/api/work/clearable')).json() as { count: number; held_by_others: Array<{ name: string; count: number }> };
  expect(counted.held_by_others).toContainEqual(expect.objectContaining({ name: `LCpl Rae ${last}`, count: 1 }));
  const theirs = counted.held_by_others.reduce((sum, h) => sum + h.count, 0);
  const cases = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'document' : 'documents'}`;

  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Clear queue' }).click();
  const confirm = page.getByRole('dialog', { name: `Delete all ${cases(counted.count)} in the queue?` });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByTestId('clear-holders')).toContainText(`${cases(theirs)} ${theirs === 1 ? 'is' : 'are'} open work in someone else’s hands`);
  await expect(confirm.getByTestId('clear-holders')).toContainText('Each of them is told.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(await gone(page, item.id), 'Cancel deletes nothing').toBe(false);

  await page.getByRole('button', { name: 'Clear queue' }).click();
  await confirm.getByRole('button', { name: `Delete ${cases(counted.count)}` }).click();
  await toast(page, /^Deleted [\d,]+ documents?\./);
  expect(await gone(page, item.id)).toBe(true);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);
  // The Marine whose open work went is told, and the notice names no case.
  const news = JSON.stringify(await (await marine.request.get('/api/me/notifications')).json());
  expect(news).toContain('deleted a document you held');
  expect(news).not.toContain('DEL-HELD-');
  await marine.close();

  // Put back only what this test cleared, so the cases other tests made stay as they were.
  const cleared = (await deletedIds(page)).filter((id) => !before.has(id));
  expect(cleared).toContain(item.id);
  const restored = await page.request.post('/api/work/items/restore', { headers: H, data: { ids: cleared } });
  expect(restored.ok(), await restored.text()).toBeTruthy();
  expect(await gone(page, item.id)).toBe(false);
});

// More documents than one request takes: the ids are invented and the server's answers stand in for a queue that size.
const manyIds = (n: number) => Array.from({ length: n }, (_, i) => `cleared-${i}`);
async function clearMany(page: Page, ids: string[]) {
  await page.route('**/api/work/items/delete', (route) => route.fulfill({ json: { deleted: ids, refused: [] } }));
  await makeCase(page, unique('DEL-MANY-'));
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Clear queue' }).click();
  await page.getByRole('dialog', { name: /^Delete all / }).getByRole('button', { name: /^Delete [\d,]+ documents?$/ }).click();
  await page.getByRole('status').filter({ hasText: /^Deleted [\d,]+ documents\./ }).getByRole('button', { name: 'Undo' }).click();
}

test('Undo after clearing a queue larger than one request takes brings all of it back, and says how many', async ({ page }) => {
  const ids = manyIds(1001);
  const sent: string[][] = [];
  await page.route('**/api/work/items/restore', (route) => {
    sent.push(route.request().postDataJSON().ids);
    return route.fulfill({ json: { restored: sent.at(-1), refused: [] } });
  });
  await clearMany(page, ids);
  await expect.poll(() => sent.map((s) => s.length), 'no request names more than the server takes').toEqual([1000, 1]);
  await toast(page, 'Restored 1,001 documents.');
  expect(sent.flat()).toEqual(ids);
});

test('an Undo that fails part of the way says what came back and what did not', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/work/items/restore', (route) => {
    asked += 1;
    return asked === 1 ? route.fulfill({ json: { restored: route.request().postDataJSON().ids, refused: [] } })
      : route.fulfill({ status: 409, json: { error: 'The queue is busy. Try again in a minute.' } });
  });
  await clearMany(page, manyIds(2500));
  await expect(page.getByRole('alert')).toHaveText('Restored 1,000 documents. 1,500 could not be restored. The queue is busy. Try again in a minute.');
  expect(asked, 'nothing more is sent after a request fails').toBe(2);
});

test('the Deleted list says how many there are in all when it shows only the newest', async ({ page }) => {
  const at = '2026-12-01T15:00:00.000Z';
  const items = manyIds(3).map((id) => ({ id, title: 'Synthetic delete check', reference: `SYN-${id}`, natural_key: id, amount: null, unit_id: 'G8', deleted_at: at, restorable_until: at }));
  let total = 1200;
  await page.route('**/api/work/deleted', (route) => route.fulfill({ json: { items, total } }));
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Deleted work' });
  await expect(dialog.getByText('Showing the first 3 of 1,200, newest first. Restore these to see the rest.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Restore these 3' })).toBeVisible();

  total = 3;
  await page.reload();
  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Restore all 3' })).toBeVisible();
  await expect(dialog.getByText(/^Showing the first/)).toHaveCount(0);
});
