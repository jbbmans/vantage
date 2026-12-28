import { test, expect, type Locator, type Page } from '@playwright/test';
import { confirmSudoIfAsked, ensureSetup, loginAs, registerAs, joinUnit, unique, OPERATOR } from './fixtures';

/**
 * Lists read a page at a time. The next page takes focus to the first row it added, also when the button goes with the
 * last page; it takes nothing from a reader who has gone on to something else by the time it comes. Pages are cut to a
 * few rows, so a few rows are enough.
 */
const H = { 'x-vantage-client': '1' };
const at = (path: string) => (url: URL) => url.pathname === path;

/** Every page of `path` is `size` rows long. */
async function smallPages(page: Page, path: string, size: number) {
  await page.route(at(path), (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('limit', String(size));
    return route.continue({ url: url.toString() });
  });
}

/** Presses `button`, and has the reader go to `elsewhere` before the page it asked of `path` is let through. */
async function goneBefore(page: Page, path: string, button: Locator, elsewhere: Locator, rows: Locator, whole: number) {
  let release = () => {};
  const held = new Promise<void>((go) => { release = go; });
  await page.route(at(path), async (route) => { await held; await route.fallback(); });
  const asked = page.waitForRequest((r) => at(path)(new URL(r.url())));
  await button.click();
  await asked;
  await elsewhere.focus();
  release();
  await expect(rows, path).toHaveCount(whole);
  await page.waitForTimeout(200);
  await expect(elsewhere, `${path}: the reader keeps the place they went to`).toBeFocused();
}

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a page that comes late leaves the focus where the reader has gone', async ({ page }) => {
  await registerAs(page, unique('gone'));
  for (let i = 0; i < 5; i += 1) {
    const entry = await page.request.post('/api/records/activities', { headers: H, data: { title: `Late page entry ${i}`, date: `2026-08-0${i + 1}`, visibility: 'private' } });
    expect(entry.ok(), await entry.text()).toBeTruthy();
    const thread = await page.request.post('/api/correspondence/threads', { headers: H, data: { subject: `Late page thread ${i}`, visibility: 'private' } });
    expect(thread.ok(), await thread.text()).toBeTruthy();
  }
  await smallPages(page, '/api/record/lists/activities', 3);
  await page.goto('/record/activities?period=all');
  const entries = page.getByRole('table', { name: 'Activities' }).locator('tbody tr');
  await expect(entries).toHaveCount(3);
  await goneBefore(page, '/api/record/lists/activities', page.getByRole('button', { name: 'Show more' }), page.getByLabel('Search records'), entries, 5);

  await smallPages(page, '/api/correspondence/threads', 3);
  await page.goto('/work/correspondence');
  const threads = page.locator('[id^="thread-row-"]');
  await expect(threads).toHaveCount(3);
  await goneBefore(page, '/api/correspondence/threads', page.getByRole('button', { name: 'Show more' }), page.getByRole('textbox', { name: 'Search', exact: true }), threads, 5);

  await smallPages(page, '/api/me/activity', 4);
  await page.goto('/settings?tab=activity');
  const log = page.getByRole('table', { name: 'Your activity, newest first' }).locator('tbody tr');
  await expect(log).toHaveCount(4);
  await goneBefore(page, '/api/me/activity', page.getByRole('button', { name: 'Load older' }), page.getByLabel('From (UTC)'), log, 8);
});

test('the last page keeps the reader’s place in the notices, the people of a Unit Instance and the history of a setting', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  // Two people who join, for the list of people, and ask their leader about an entry each, for the notices.
  const leader = (await (await page.request.get('/api/me')).json()).user.id as string;
  for (const who of ['first', 'second']) {
    const context = await browser.newContext();
    const them = await context.newPage();
    await registerAs(them, unique(who));
    await joinUnit(page.request, them.request);
    const entry = await them.request.post('/api/records/activities', { headers: H, data: { title: `Entry of the ${who}`, date: '2026-08-01', visibility: 'unit', unit_id: 'G8' } });
    expect(entry.ok(), await entry.text()).toBeTruthy();
    const asked = await them.request.post(`/api/records/activities/${(await entry.json()).id}/requests`, { headers: H, data: { kind: 'review_request', addressee_id: leader, body: 'Does this read right?' } });
    expect(asked.ok(), await asked.text()).toBeTruthy();
    await context.close();
  }

  // Each list is opened with all but its last rows on it.
  const whole = async (path: string, rows: string) => ((await (await page.request.get(path)).json())[rows] as unknown[]).length;
  const notices = await whole('/api/me/notifications?limit=100', 'rows');
  expect(notices).toBeGreaterThan(1);
  await smallPages(page, '/api/me/notifications', notices - 1);
  await page.goto('/notifications');
  const list = page.getByRole('list', { name: 'Notices' }).locator(':scope > li');
  await expect(list).toHaveCount(notices - 1);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(list).toHaveCount(notices);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(list.nth(notices - 1), 'notices').toBeFocused();

  const people = await whole('/api/orgs/G8/members', 'members');
  await smallPages(page, '/api/orgs/G8/members', people - 1);
  await page.goto('/console/G8/people');
  await confirmSudoIfAsked(page);
  const members = page.getByRole('table', { name: 'People' }).locator('tbody tr');
  await expect(members).toHaveCount(people - 1);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(members).toHaveCount(people);
  await expect(members.nth(people - 1), 'people').toBeFocused();

  // A setting's history is cut by the server at fifty changes, so its pages are written here.
  const change = (id: number) => ({ id, setting: 'density', label: 'Density', itemId: null, before: 'standard', after: 'compact', actor: 'Avery Stone', approvedBy: null, at: '2026-08-01T12:00:00.000Z' });
  let down = false;
  await page.route(at('/api/platform/settings/history'), (route) => (
    !new URL(route.request().url()).searchParams.get('before') ? route.fulfill({ json: { changes: [change(9), change(8)], next: 8 } })
      : down ? route.fulfill({ status: 500, json: { error: 'Synthetic failure.', code: 'internal' } })
        : route.fulfill({ json: { changes: [change(7), change(6)], next: null } })));
  await page.goto('/admin/branding');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: 'History of density' }).click();
  const changes = page.getByRole('table', { name: 'History of density' }).locator('tbody tr');
  await expect(changes).toHaveCount(2);
  down = true;
  await page.getByRole('button', { name: 'Show older changes' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Older changes could not load. Synthetic failure.' })).toBeVisible();
  await expect(changes, 'what was read stays when the rest cannot be').toHaveCount(2);
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(changes).toHaveCount(4);
  await expect(changes.nth(2), 'history').toBeFocused();
});
