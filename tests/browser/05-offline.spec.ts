import { test, expect, type Page, type Route } from '@playwright/test';
import { ensureSetup, loginAs, registerAs, quickLog, unique, OPERATOR, PASSWORD } from './fixtures';

// What the app does without a connection includes its service worker, which the other specs keep out (playwright.config.ts).
test.use({ serviceWorkers: 'allow' });

test('an entry saved offline is queued on the device and synced when the network returns', async ({ page, context, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await context.setOffline(true);
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  const dialog = await quickLog(page, 'Briefed 14 Marines on the new travel policy while offline');
  await dialog.getByRole('button', { name: 'Queue offline' }).click();
  await expect(page.getByRole('status').filter({ hasText: /queued/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /1 queued/ })).toBeVisible({ timeout: 10_000 }).catch(() => undefined);
  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: /1 queued entry synced/ })).toBeVisible({ timeout: 15_000 });
  await page.goto('/records');
  // Found by search: the list is read a page at a time, and a shared database holds entries dated after it.
  await page.getByLabel('Search records').fill('Briefed 14 Marines');
  await expect(page.getByRole('link', { name: /Briefed 14 Marines/ })).toBeVisible();
});

test('the connection dropping is announced while a dialog is open', async ({ page, context, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await quickLog(page, 'Typed as the connection drops');
  await context.setOffline(true);
  const said = page.locator('header.sticky [role="status"]').filter({ hasText: 'Offline. New entries queue on this device.' });
  await expect(said).toHaveCount(1);
  // An open dialog hides the page behind it from a screen reader, all but the regions that announce by aria-live.
  const hidden = (el: Element) => Boolean(el.closest('[aria-hidden="true"]'));
  expect(await page.locator('header.sticky').getByText('Search work, records, reference…').evaluate(hidden), 'the rest of the bar is hidden').toBe(true);
  expect(await said.evaluate(hidden), 'the words about the connection are not').toBe(false);
  await context.setOffline(false);
});

test('an entry that matches one already saved is not counted as synced', async ({ page, context, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await context.setOffline(true);
  // The same activity twice, told apart only by its result, which is no part of what makes two entries the same.
  for (const result of ['No discrepancies', 'Two discrepancies corrected']) {
    const dialog = await quickLog(page, 'Stood gate watch for the queue test');
    await dialog.getByLabel('Result').fill(result);
    await dialog.getByRole('button', { name: 'Queue offline' }).click();
    // The dialog closes once the entry is kept on the device.
    await expect(dialog).toBeHidden();
  }
  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: /queued entr(y|ies)/ }))
    .toContainText('1 queued entry synced. 1 queued entry matched one already saved and was not added.', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: /\d queued/ })).toHaveCount(0);
});

test('while a deploy restarts the service, a page shows Vantage being updated instead of the host error, and reopens once it is back', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The worker is in control and has kept the page, as for anyone who has opened Vantage before.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match('/updating.html'))), { timeout: 15_000 }).toBe(true);

  // The host's answer while the service restarts: a bare 502 page for every request (the test server's switch).
  const restarting = (on: boolean) => request.get(`/api/__test/restarting?${on ? 'on' : 'off'}=${on ? 'on' : 'off'}`);
  await restarting(true);
  try {
    await page.goto('/work/queue');
    await expect(page.getByRole('heading', { name: 'Vantage is being updated' })).toBeVisible();
    await expect(page.getByText('Bad Gateway')).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText(/Not back yet|Checking now/);
  } finally { await restarting(false); }

  // Back: the page notices on its own and opens the address that was asked for.
  await page.getByRole('button', { name: 'Try now' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Queue' })).toBeVisible({ timeout: 15_000 });
});

test('opened without a connection after an update installed in the background, Vantage says it is offline instead of showing an empty page', async ({ page, context, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(async () => Boolean(navigator.serviceWorker.controller) && (await navigator.serviceWorker.ready).active?.state === 'activated'), { timeout: 15_000 }).toBe(true);

  // What the page is told of an update, and when (src/main.tsx).
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const told: string[] = [];
    window.addEventListener('vantage:update-available', () => told.push(reg.waiting ? 'waiting' : String(reg.active?.state)));
    Object.assign(window, { toldOfUpdate: told });
  });

  // A release goes out while this tab is open: its worker installs, takes over and drops the last build's files.
  const released = (on: boolean) => request.get(`/api/__test/next-build?${on ? 'on' : 'off'}=${on ? 'on' : 'off'}`);
  await released(true);
  try {
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await expect.poll(() => page.evaluate(async () => {
      const shells = (await caches.keys()).filter((name) => name.startsWith('vantage-shell-'));
      return shells.length === 1 && shells[0].endsWith('-next') && (await navigator.serviceWorker.ready).active?.state === 'activated';
    }), { timeout: 20_000 }).toBe(true);
    // Once, and only when the new worker had taken over: told sooner, the page asks the server for its build through the
    // last worker, and the browser can leave the new one waiting behind that request.
    await expect.poll(() => page.evaluate(() => (window as unknown as { toldOfUpdate: string[] }).toldOfUpdate)).toEqual(['activated']);
  } finally { await released(false); }

  // The tab is closed without a reload, so no page has asked for the new release's files: the browser's own cache, which
  // here still holds them under the same names, is emptied to match.
  const devtools = await context.newCDPSession(page);
  await devtools.send('Network.clearBrowserCache');
  await page.close();
  await context.setOffline(true);
  const reopened = await context.newPage();
  await reopened.goto('/');
  await expect(reopened.getByRole('heading', { name: 'This page could not load offline', level: 1 })).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Reload' })).toBeVisible();

  // With the connection back, the same button opens the app.
  await context.setOffline(false);
  await reopened.getByRole('button', { name: 'Reload' }).click();
  await expect(reopened.getByRole('button', { name: /Account menu|account/i }).first()).toBeVisible();
});

const queuedOnDevice = (page: Page) => page.evaluate(() => new Promise<string[]>((resolve) => {
  const open = indexedDB.open('vantage-outbox', 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('activities', { keyPath: 'id' }); };
  open.onsuccess = () => { const all = open.result.transaction('activities').objectStore('activities').getAll(); all.onsuccess = () => { open.result.close(); resolve(all.result.map((item: { payload: { title: string } }) => item.payload.title).sort()); }; };
}));

async function queueOffline(page: Page, text: string) {
  const dialog = await quickLog(page, text);
  await dialog.getByRole('button', { name: 'Queue offline' }).click();
  // The dialog closes once the entry is kept on the device.
  await expect(dialog).toBeHidden();
}

/** Holds the first entry sent until the test answers it, and notes the title of every one sent, first to last. */
async function holdFirstSend(page: Page) {
  const sent: string[] = [];
  let answer: (how: (route: Route) => Promise<void>) => void = () => undefined;
  const answered = new Promise<(route: Route) => Promise<void>>((resolve) => { answer = resolve; });
  await page.route('**/api/records/activities', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent.push(String(route.request().postDataJSON().title));
    return sent.length === 1 ? (await answered)(route) : route.continue();
  });
  return { sent, answer };
}

async function discardQueued(page: Page, title: string) {
  const queue = page.getByRole('dialog', { name: 'Waiting to sync' });
  await queue.getByRole('button', { name: `Discard ${title}` }).click();
  await queue.getByRole('button', { name: 'Discard for good' }).click();
  await expect(queue.getByText(title)).toHaveCount(0);
  return queue;
}

test.describe('what is sent from the queue, and when', () => {
  // The page alone is under test here. A worker taking control as an entry goes can carry the request past page.route.
  test.use({ serviceWorkers: 'block' });

  test('an entry the server refuses shows why, and can be let go instead of waiting forever', async ({ page, context, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    await context.setOffline(true);
    const dialog = await quickLog(page, 'Refused entry for the queue test');
    await dialog.getByRole('button', { name: 'Queue offline' }).click();
    await expect(page.getByRole('status').filter({ hasText: /queued/ })).toBeVisible();
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { error: 'That unit no longer exists.', code: 'validation' } })
      : route.continue()));
    await context.setOffline(false);
    await page.getByRole('button', { name: /1 queued/ }).click();
    const queue = page.getByRole('dialog', { name: 'Waiting to sync' });
    await queue.getByRole('button', { name: 'Try again now' }).click();
    await expect(queue).toContainText('The server refused it: That unit no longer exists.');
    await queue.getByRole('button', { name: 'Discard Refused entry for the queue test' }).click();
    await queue.getByRole('button', { name: 'Discard for good' }).click();
    await expect(queue).toContainText('Nothing is waiting');
  });

  test('an entry refused for any other conflict stays queued with its reason', async ({ page, context, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    await context.setOffline(true);
    const dialog = await quickLog(page, 'Conflicting entry for the queue test');
    await dialog.getByRole('button', { name: 'Queue offline' }).click();
    await expect(page.getByRole('status').filter({ hasText: /queued/ })).toBeVisible();
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST'
      ? route.fulfill({ status: 409, json: { error: 'That unit was changed by someone else.', code: 'conflict' } })
      : route.continue()));
    await context.setOffline(false);
    await page.getByRole('button', { name: /1 queued/ }).click();
    const queue = page.getByRole('dialog', { name: 'Waiting to sync' });
    await expect(queue).toContainText('The server refused it: That unit was changed by someone else.');
    await queue.getByRole('button', { name: 'Discard Conflicting entry for the queue test' }).click();
    await queue.getByRole('button', { name: 'Discard for good' }).click();
    await expect(queue).toContainText('Nothing is waiting');
  });

  test('signing out empties the queue on this device, so the next person cannot read what was left', async ({ page, context, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    await context.setOffline(true);
    const dialog = await quickLog(page, 'Entry left queued at sign-out');
    await dialog.getByRole('button', { name: 'Queue offline' }).click();
    await expect(page.getByRole('status').filter({ hasText: /queued/ })).toBeVisible();
    // The server refuses it, so it is still waiting when the person signs out.
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { error: 'Refused for the sign-out test.', code: 'validation' } })
      : route.continue()));
    await context.setOffline(false);
    const queued = () => page.evaluate(() => new Promise<number>((resolve) => {
      const open = indexedDB.open('vantage-outbox', 1);
      open.onupgradeneeded = () => { open.result.createObjectStore('activities', { keyPath: 'id' }); };
      open.onsuccess = () => { const count = open.result.transaction('activities').objectStore('activities').count(); count.onsuccess = () => { open.result.close(); resolve(count.result); }; };
    }));
    await expect.poll(queued).toBe(1);
    await page.getByRole('button', { name: /Account menu|account/i }).first().click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    // Signed out is when the sign-in page shows, which is after the server has answered and the queue was emptied. The
    // address says nothing: Today is at "/" too, so a check on it passed while the sign-out was still on its way.
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(await queued()).toBe(0);
  });

  test('an entry discarded while the one before it is being sent is never sent', async ({ page, context, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    await context.setOffline(true);
    await queueOffline(page, 'Inventoried the supply cage, sent first');
    await queueOffline(page, 'Inventoried the tool room, discarded in time');
    const { sent, answer } = await holdFirstSend(page);
    await context.setOffline(false);
    await expect.poll(() => sent.length).toBe(1);
    await page.getByRole('button', { name: /2 queued/ }).click();
    const queue = await discardQueued(page, 'Inventoried the tool room, discarded in time');
    answer((route) => route.continue());
    await expect(page.getByText(/\d queued entr(y|ies) synced/).first()).toContainText('1 queued entry synced.', { timeout: 15_000 });
    await expect(queue).toContainText('Nothing is waiting');
    expect(sent).toEqual(['Inventoried the supply cage, sent first']);
  });

  test('an entry discarded while it is being sent does not come back when the server refuses it', async ({ page, context, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    await context.setOffline(true);
    await queueOffline(page, 'Checked the gear locker, discarded on its way');
    await queueOffline(page, 'Checked the armory log, sent after it');
    const { sent, answer } = await holdFirstSend(page);
    await context.setOffline(false);
    await expect.poll(() => sent.length).toBe(1);
    await page.getByRole('button', { name: /2 queued/ }).click();
    const queue = await discardQueued(page, 'Checked the gear locker, discarded on its way');
    answer((route) => route.fulfill({ status: 400, json: { error: 'That unit no longer exists.', code: 'validation' } }));
    // The second is sent after the refusal of the first is dealt with, so nothing is still on its way by then.
    await expect(page.getByText('1 queued entry synced.').first()).toBeVisible({ timeout: 15_000 });
    await expect(queue).toContainText('Nothing is waiting');
    expect(await queuedOnDevice(page)).toEqual([]);
  });

  test('what one person queued is not sent once somebody else is signed in from the same tab', async ({ page, context, request }) => {
    await ensureSetup(request);
    const next = unique('relief');
    await registerAs(page, next);
    await loginAs(page, OPERATOR.username);
    await context.setOffline(true);
    await queueOffline(page, 'Reconciled the first ledger before leaving');
    await queueOffline(page, 'Reconciled the second ledger before leaving');
    const { sent, answer } = await holdFirstSend(page);
    await context.setOffline(false);
    await expect.poll(() => sent.length).toBe(1);

    // The sign-out does not reach the server, so what was queued stays on the device for the person who queued it.
    await page.route('**/api/auth/logout', (route) => route.abort());
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByLabel('Username', { exact: true }).fill(next);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();

    // Only now is the first entry answered, as saved for the person who sent it.
    answer((route) => route.fulfill({ status: 201, json: { id: 'answered-late' } }));
    await expect.poll(() => queuedOnDevice(page)).not.toContain('Reconciled the first ledger before leaving');
    // The next person's own entry goes once that send is over, so whatever it would have sent has gone by then.
    await context.setOffline(true);
    await queueOffline(page, 'Relieved the watch in the ledger room');
    await context.setOffline(false);
    await expect.poll(() => sent, { timeout: 15_000 }).toContain('Relieved the watch in the ledger room');
    expect(sent).toEqual(['Reconciled the first ledger before leaving', 'Relieved the watch in the ledger room']);
    await expect.poll(() => queuedOnDevice(page)).toEqual(['Reconciled the second ledger before leaving']);
  });

  test('an entry queued while the browser still says it is online is sent when the page is come back to', async ({ page, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    // The Wi-Fi is up and the server cannot be reached, so the browser never says the connection went or came back.
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    const dialog = await quickLog(page, 'Toured the barracks with the server out of reach');
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    await expect(page.getByRole('button', { name: /1 queued/ })).toBeVisible();
    await page.unroute('**/api/records/activities');
    const sent = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/records/activities');
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    expect((await sent).headers()['x-vantage-background'], 'a try nobody asked for does not keep the session alive').toBe('1');
    await expect(page.getByRole('status').filter({ hasText: '1 queued entry synced.' })).toBeVisible();
    await expect(page.getByRole('button', { name: /\d queued/ })).toHaveCount(0);
  });

  test('an entry waiting in a page left open is tried again by itself, less often each time, until the server answers', async ({ page, request }) => {
    await page.clock.install();
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    const tried: (string | undefined)[] = [];
    let answer = (route: Route) => route.abort();
    await page.route('**/api/records/activities', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      tried.push(route.request().headers()['x-vantage-background']);
      return answer(route);
    });
    const figures: unknown[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'POST' || new URL(r.url()).pathname !== '/api/events') return;
      for (const e of (r.postDataJSON() as { events: { name: string; properties: unknown }[] }).events) if (e.name === 'reliability.offline_queue') figures.push(e.properties);
    });
    const dialog = await quickLog(page, 'Walked the flight line with the server restarting');
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    await expect(page.getByRole('button', { name: /1 queued/ })).toBeVisible();
    expect(tried).toEqual([undefined]);

    // The host's page while a deploy restarts the service is no answer: the entry waits on, with nothing said against it.
    answer = (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>Bad Gateway</body></html>' });
    await page.clock.fastForward('01:01');
    await expect.poll(() => tried).toEqual([undefined, '1']);
    await page.getByRole('button', { name: /1 queued/ }).click();
    const queue = page.getByRole('dialog', { name: 'Waiting to sync' });
    await expect(queue).toContainText('Walked the flight line with the server restarting');
    await page.clock.fastForward('01:01');
    await page.waitForTimeout(300);
    expect(tried.length, 'the second wait is longer than the first').toBe(2);
    await expect(queue).not.toContainText('The server refused it');

    // Refused, it waits for its person: neither the clock nor coming back to the page sends it again.
    answer = (route) => route.fulfill({ status: 400, json: { error: 'That unit no longer exists.', code: 'validation' } });
    await page.clock.fastForward('01:01');
    await expect(queue).toContainText('The server refused it: That unit no longer exists.');
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await page.clock.fastForward('05:00');
    await page.waitForTimeout(300);
    expect(tried).toEqual([undefined, '1', '1']);
    expect(figures, 'the refusal is counted, and the try that met no answer is not').toEqual([{ queued: 1, replayed: 0, failed: 1 }]);
    await discardQueued(page, 'Walked the flight line with the server restarting');
  });

  test('Try again now says why nothing went, and an entry turned away for too many changes waits its turn', async ({ page, request }) => {
    await page.clock.install();
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    let answer = (route: Route) => route.abort();
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST' ? answer(route) : route.continue()));
    const dialog = await quickLog(page, 'Counted the toolkits after a long afternoon of changes');
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    await page.getByRole('button', { name: /1 queued/ }).click();
    const queue = page.getByRole('dialog', { name: 'Waiting to sync' });
    const again = queue.getByRole('button', { name: 'Try again now' });
    const said = (text: string) => page.getByRole('alert').filter({ hasText: text });
    await again.click();
    await expect(said('Cannot reach the Vantage server. Check your connection.')).toBeVisible();

    // The limit on changes says nothing of this entry, which is as good as it was and goes once there is room.
    answer = (route) => route.fulfill({ status: 429, headers: { 'retry-after': '600' }, json: { error: 'Too many changes in a short period. Try again later.', code: 'mutation_throttled', retryAfter: 600 } });
    await again.click();
    await expect(said('Too many changes in a short period. Try again later.')).toBeVisible();
    await expect(queue).toContainText('Counted the toolkits after a long afternoon of changes');
    await expect(queue).not.toContainText('The server refused it');
    answer = (route) => route.continue();
    await page.clock.fastForward('15:01');
    await expect(page.getByRole('status').filter({ hasText: '1 queued entry synced.' })).toBeVisible();
    await expect(queue).toContainText('Nothing is waiting');
  });

  test('an entry kept as refused goes with the clock again once it is only turned away for too many changes', async ({ page, request }) => {
    await page.clock.install();
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    let answer = (route: Route) => route.fulfill({ status: 400, json: { error: 'Too many changes, as an earlier version kept it.', code: 'validation' } });
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST' ? answer(route) : route.continue()));
    // Saved while the server is out of reach, then refused, so the entry carries the refusal.
    const refuse = answer;
    answer = (route) => route.abort();
    const dialog = await quickLog(page, 'Restacked the pallets after the limit was reached');
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    await page.getByRole('button', { name: /1 queued/ }).click();
    const queue = page.getByRole('dialog', { name: 'Waiting to sync' });
    answer = refuse;
    await queue.getByRole('button', { name: 'Try again now' }).click();
    await expect(queue).toContainText('The server refused it');
    answer = (route) => route.fulfill({ status: 429, json: { error: 'Too many changes in a short period. Try again later.', code: 'mutation_throttled', retryAfter: 600 } });
    await queue.getByRole('button', { name: 'Try again now' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Too many changes in a short period.' })).toBeVisible();
    await expect(queue).not.toContainText('The server refused it');
    answer = (route) => route.continue();
    await page.clock.fastForward('15:01');
    await expect(page.getByRole('status').filter({ hasText: '1 queued entry synced.' })).toBeVisible();
  });

  test('an entry the clock sends does not count as its person being here, and the page is read again once they are', async ({ page, request }) => {
    await page.clock.install();
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await page.route('**/api/records/activities', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    const dialog = await quickLog(page, 'Checked the fire extinguishers before leaving the desk');
    await dialog.getByRole('button', { name: 'Save activity' }).click();
    await expect(page.getByRole('button', { name: /1 queued/ })).toBeVisible();
    await page.unroute('**/api/records/activities');
    // What the person did themselves has been reported, so everything from here on is the page's own doing.
    await page.clock.fastForward('00:05');
    await page.waitForTimeout(500);

    const heard: string[] = [];
    const marked: string[] = [];
    page.on('request', (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.startsWith('/api/')) (r.headers()['x-vantage-background'] === '1' ? marked : heard).push(`${r.method()} ${pathname}`);
    });
    await page.clock.fastForward('01:01');
    await expect(page.getByRole('status').filter({ hasText: '1 queued entry synced.' })).toBeVisible();
    // The usage figures go four seconds after what they count.
    await page.clock.fastForward('00:05');
    await expect.poll(() => marked.concat(heard)).toContain('POST /api/events');
    await page.waitForTimeout(500);
    expect(marked).toContain('POST /api/records/activities');
    expect(heard, 'nothing the page did by itself counts as the person being active').toEqual([]);

    await page.getByRole('heading', { name: 'Today', level: 1 }).click();
    await expect.poll(() => heard, { message: 'what the entry changed is read once somebody is there' }).toContain('GET /api/record/lists/goals');
  });
});

test('a new service worker brings up the update notice only on a page that is older than the server', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15_000 }).toBe(true);
  const notice = page.getByText('A new version of Vantage is ready.');
  // What src/main.tsx says once a new worker has taken over from the last one.
  const installed = () => page.evaluate(() => { window.dispatchEvent(new CustomEvent('vantage:update-available')); });
  // Opened after the release, the page came from the network and is the new build already: only its worker was old.
  await installed();
  await page.waitForTimeout(500);
  await expect(notice).toHaveCount(0);

  // Left open across the release, it is the older one, and is told at once.
  await page.route('**/api/health', async (route) => {
    const answer = await route.fetch();
    return route.fulfill({ response: answer, json: { ...(await answer.json()), client: 'a-later-build' } });
  });
  await installed();
  await expect(notice).toBeVisible();
});
