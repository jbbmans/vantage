import { expect, test, type Page } from '@playwright/test';
import { ensureSetup, instanceDay, joinUnit, loginAs, logout, OPERATOR, PASSWORD, registerAs, unique } from './fixtures';

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

async function makeCase(page: Page, reference = unique('QUEUE-FLOW-'), extra: Record<string, unknown> = {}) {
  const result = await page.request.post('/api/work/items', {
    headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title: 'Synthetic queue check', reference, ...extra },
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

test('the rows ticked in the queue are still ticked after a document is opened, less one that has left the list', async ({ page }) => {
  const tag = unique('QUEUE-TICKS-');
  for (const n of [1, 2, 3, 4]) await makeCase(page, `${tag}-${n}`);
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(tag);
  const boxes = page.getByRole('checkbox', { name: /^Select / });
  await expect(boxes).toHaveCount(4);
  const box = (n: number) => page.getByRole('checkbox', { name: `Select ${tag}-${n},` });
  for (const n of [1, 2, 3]) await box(n).check();
  await expect(page.getByText('3 selected')).toBeVisible();

  await page.getByRole('link', { name: `${tag}-4`, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy document number' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to queue' }).click();
  await expect(page.getByText('3 selected')).toBeVisible();
  for (const n of [1, 2, 3]) await expect(box(n)).toBeChecked();
  await expect(box(4)).not.toBeChecked();

  // One of them is finished on its own page, so it is no longer in this list, nor among the ticked rows.
  await page.getByRole('link', { name: `${tag}-3`, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy document number' })).toBeVisible();
  const done = page.getByRole('group', { name: 'Stage', exact: true }).getByRole('button', { name: 'Done', exact: true });
  await done.click();
  await expect(done).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Back to queue' }).click();
  await expect(page.getByText('2 selected')).toBeVisible();
  await expect(boxes).toHaveCount(3);

  // Cleared, they stay cleared: coming back to the queue later does not tick them again.
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('link', { name: 'Today', exact: true }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(boxes).toHaveCount(3);
  await expect(page.getByText(/\d selected/)).toHaveCount(0);
});

/**
 * Only the page's clock is moved, and by less than the idle limit, so nobody is signed out on the way. The first account
 * has a shorter limit than a Marine does (ten minutes, against fifteen), so this one is a Marine's.
 */
test('a document worked for more than ten minutes still returns to the search it was opened from, and signing out forgets it', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const reference = await makeCase(page);
  const leader = await browser.newContext();
  const signedIn = await leader.request.post('/api/auth/login', { headers: { 'x-vantage-client': '1' }, data: { username: OPERATOR.username, password: PASSWORD } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  await logout(page);
  await page.clock.install();
  const username = unique('slowcase');
  await registerAs(page, username);
  await joinUnit(leader.request, page.request);
  await leader.close();

  await page.goto('/work/queue');
  const search = page.getByLabel('Search the queue');
  await search.fill(reference);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const link = page.getByRole('link', { name: reference, exact: true });
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  await link.click();
  await expect(page.getByRole('button', { name: 'Copy document number' })).toBeVisible();
  await page.clock.fastForward(11 * 60_000);
  await page.getByRole('link', { name: 'Back to queue' }).click();
  await expect(search).toHaveValue(reference);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(link).toBeFocused();

  // Signed out from the document, with the queue still behind it in this tab's history: the search went with the session.
  await link.click();
  await expect(page.getByRole('button', { name: 'Copy document number' })).toBeVisible();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Queue', level: 1 })).toBeVisible();
  await expect(search).toHaveValue('');
});

/**
 * The page's clock is set to two minutes before midnight on an earlier day, on the browser's own calendar, and taken past
 * it by less than the idle limit. Nothing on the page is touched after that.
 */
test('Overdue takes in what was due today once midnight passes, and a ticked row stays ticked', async ({ page }) => {
  const tag = unique('QUEUE-NIGHT-');
  const day = instanceDay(2);
  await makeCase(page, `${tag}-1`, { due_date: instanceDay(5) });
  await makeCase(page, `${tag}-2`, { due_date: day });
  const lateThatDay = await page.evaluate((at) => new Date(`${at}T23:58`).getTime(), day);
  await page.clock.install({ time: lateThatDay });
  const reads: Array<{ due: string | null; background: boolean }> = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (r.method() === 'GET' && url.pathname === '/api/work/items') reads.push({ due: url.searchParams.get('due_before'), background: r.headers()['x-vantage-background'] === '1' });
  });
  await page.goto('/work/queue?overdue=1');
  await page.getByLabel('Search the queue').fill(tag);
  const boxes = page.getByRole('checkbox', { name: /^Select / });
  await expect(boxes).toHaveCount(1);
  await page.getByRole('checkbox', { name: `Select ${tag}-1,` }).check();
  await expect(page.getByRole('link', { name: `${tag}-2`, exact: true })).toHaveCount(0);
  expect(reads.at(-1)?.due).toBe(instanceDay(3));

  const before = reads.length;
  // The first try at the new day's list fails, as it does while a computer wakes up: the second is nobody's asking either.
  let failed = 0;
  await page.route((url) => url.pathname === '/api/work/items' && url.searchParams.get('due_before') === day, (route) => (failed++ ? route.fallback() : route.abort()));
  await page.clock.fastForward(3 * 60_000);
  await expect.poll(() => failed).toBeGreaterThan(0);
  await page.clock.fastForward(5_000);
  await expect(page.getByRole('link', { name: `${tag}-2`, exact: true })).toBeVisible();
  await expect(boxes).toHaveCount(2);
  await expect(page.getByRole('checkbox', { name: `Select ${tag}-1,` })).toBeChecked();
  await expect(page.getByText('1 selected')).toBeVisible();
  expect(reads.at(-1)?.due).toBe(day);
  // Nobody asked for the new day's list, so reading it does not count as somebody at work.
  expect(reads.slice(before).every((read) => read.background)).toBeTruthy();
});

test('a claim made from Open to claim by mistake is one Undo to take back', async ({ page }) => {
  const reference = await makeCase(page);
  await page.goto('/work/queue?claimed=nobody');
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  const row = page.getByRole('row').filter({ hasText: reference });
  await row.getByRole('button', { name: 'Claim', exact: true }).click();
  const claimed = page.getByRole('status').filter({ hasText: `You picked up ${reference}. It is on your assigned list now.` });
  await expect(claimed).toBeVisible();
  await expect(row).toHaveCount(0);

  await claimed.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${reference} is back in the queue.` })).toBeVisible();
  // The view lists only what nobody holds, so the row being back, with Claim on it, says the document has no holder.
  await expect(row.getByRole('button', { name: 'Claim', exact: true })).toBeVisible();
});

test('a document assigned to the wrong Marine is one Undo to take back, unless they have started on it', async ({ page, browser }) => {
  const H = { 'x-vantage-client': '1' };
  const last = `Ibarra${unique('')}`;
  const other = await browser.newContext();
  const registered = await other.request.post('/api/auth/register', { headers: H, data: { username: unique('ibarra'), password: PASSWORD, first_name: 'Sam', last_name: last, rank_id: 'LCpl' } });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  await joinUnit(page.request, other.request);
  const tag = unique('QUEUE-HAND-');
  for (const n of [1, 2]) await makeCase(page, `${tag}-${n}`);
  await page.goto('/work/queue?claimed=nobody');
  await page.getByLabel('Search the queue').fill(tag);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(2);
  const row = (n: number) => page.getByRole('row').filter({ hasText: `${tag}-${n}` });
  const assign = async (n: number) => {
    await row(n).getByRole('button', { name: `Held by Nobody. Assign ${tag}-${n}` }).click();
    await page.getByRole('menuitem', { name: new RegExp(last) }).click();
    await expect(row(n)).toHaveCount(0);
    return page.getByRole('status').filter({ hasText: `${tag}-${n} is with LCpl Sam ${last} now.` });
  };
  await (await assign(1)).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${tag}-1 is back in the queue.` })).toBeVisible();
  await expect(row(1).getByRole('button', { name: 'Claim', exact: true })).toBeVisible();

  // The second is worked on before Undo is pressed: it stays with the Marine who started.
  const told = await assign(2);
  const mine = await (await other.request.get(`/api/work/items?claimed=me&q=${encodeURIComponent(`${tag}-2`)}`)).json();
  const { id, version } = mine.items[0] as { id: string; version: number };
  const moved = await other.request.post(`/api/work/items/${id}/stage`, { headers: H, data: { stage: 'blocked', reason: 'Waiting on a synthetic reply', version } });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  await told.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('This row changed while you were looking at it. Reload and try again.')).toBeVisible();
  expect((await (await other.request.get(`/api/work/items/${id}`)).json()).item.claimed_by).not.toBeNull();
  await other.close();
});

test('a procedure carried in from Today shows in the open Filter row, and a view the pills already show leaves it closed', async ({ page }) => {
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await page.goto('/work?procedure=umt_2way_po_qty');
  await expect(page).toHaveURL(/\/work\/queue\?procedure=umt_2way_po_qty$/);
  await expect(filter).toHaveAttribute('aria-expanded', 'true');
  const procedure = page.getByRole('combobox', { name: 'Procedure' });
  await expect(procedure).toContainText('2-Way UMT');
  // A pill narrows further and leaves the procedure on, so the row that says so stays open.
  await page.getByRole('button', { name: 'Open to claim' }).click();
  await expect(procedure).toContainText('2-Way UMT');

  await page.goto('/work/queue?claimed=me');
  await expect(page.getByRole('button', { name: 'Mine', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(filter).toHaveAttribute('aria-expanded', 'false');
});

test('a saved view with a procedure or a unit opens the Filter row, and one the pills already show leaves it closed', async ({ page }) => {
  const H = { 'x-vantage-client': '1' };
  const tag = unique('Saved ');
  const save = async (name: string, config: Record<string, unknown>) => {
    const saved = await page.request.post('/api/work/views', { headers: H, data: { name: `${tag} ${name}`, shared: false, unit_id: null, config } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  };
  await save('mine', { active: true, claimed: 'me' });
  await save('two-way', { active: true, procedure: 'umt_2way_po_qty', unit_id: 'G8' });
  await page.goto('/work/queue');
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  const choose = async (name: string) => {
    await page.getByRole('combobox', { name: 'Saved views' }).click();
    await page.getByRole('option', { name: `${tag} ${name}` }).click();
  };
  await choose('mine');
  await expect(page.getByRole('button', { name: 'Mine', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(filter).toHaveAttribute('aria-expanded', 'false');

  await choose('two-way');
  await expect(filter).toHaveAttribute('aria-expanded', 'true');
  // A pill keeps the procedure and unit and drops the view's name, so the row is what says they are still on.
  await page.getByRole('button', { name: 'Open to claim' }).click();
  await expect(page.getByRole('combobox', { name: 'Procedure' })).toContainText('2-Way UMT');
  await expect(page.getByRole('combobox', { name: 'Unit', exact: true })).not.toContainText('Every unit I am in');
  // Choosing a view never closes a row somebody has open.
  await choose('mine');
  await expect(filter).toHaveAttribute('aria-expanded', 'true');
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

test('a document added with a title and no number is called by its title everywhere, never by its stored key', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const title = unique('Synthetic document without a number ');
  const made = await page.request.post('/api/work/items', { headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json() as { id: string };
  // The whole page: what is drawn, and the names and tips its controls carry.
  const noKey = async (where: string) => expect(await page.content(), where).not.toContain('manual:');

  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(title);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  await noKey('the queue row');
  await expect(page.getByRole('link', { name: new RegExp(`^No number ?, ${title}$`) })).toBeVisible();
  await expect(page.getByRole('button', { name: `Mark ${title} done` })).toBeVisible();

  await page.getByRole('checkbox', { name: `Select ${title}` }).check();
  await page.getByRole('button', { name: /^Copy/ }).click();
  await expect(page.getByRole('status').filter({ hasText: '1 row copied.' })).toBeVisible();
  const copied = (await page.evaluate(() => navigator.clipboard.readText())).split('\n')[1].split('\t');
  expect(copied.slice(0, 2)).toEqual(['', title]);

  await page.getByRole('button', { name: `Preview ${title}` }).click();
  const preview = page.getByRole('dialog', { name: title });
  await expect(preview.getByText('Entered by hand')).toBeVisible();
  await noKey('the preview');
  await preview.getByRole('button', { name: 'Open the document' }).click();

  await expect(page).toHaveURL(new RegExp(`/work/items/${id}`));
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy document number' })).toHaveCount(0);
  await noKey('the document’s page');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Deleted ${title}.` })).toBeVisible();

  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Deleted work' }).getByRole('button', { name: `Restore ${title}` })).toBeVisible();
  await noKey('Deleted work');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('dialog', { name: 'Deleted work' }).getByRole('button', { name: `Restore ${title}` }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Work queue cards' })).toBeVisible();
  await noKey('the queue on a phone');
});
