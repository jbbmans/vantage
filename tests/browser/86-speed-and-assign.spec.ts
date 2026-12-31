import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { clearLongAgo, confirmSudoIfAsked, dueLongAgo, ensureSetup, joinUnit, leavePage, loginAs, OPERATOR, PASSWORD, registerAs, unique } from './fixtures';

/**
 * What the section asked for on 2026-12-17: pages that do not make a slow computer wait, and work and roles handed out
 * where they are listed. A page arrives drawn, with nothing fading in and nothing blurred behind a dialog; a leader puts a
 * case in someone's hands from its row in the queue, or the selection from the bar above it, with no form; a role is given
 * on the role's own card; Today opens on the few things a person does here; and a Unit Manager cuts the menu down to the
 * essentials in one step.
 */

const H = { 'x-vantage-client': '1' };

/** Today's whole first load, scripts only, gzipped: 326.2 KB in 41 files at 18 December's build, plus a tenth. */
const TODAY_SCRIPT_BUDGET = Number(process.env.TODAY_SCRIPT_BUDGET ?? 360 * 1024);
const gzippedSize = (name: string) => {
  const file = join(process.cwd(), 'dist', 'assets', name);
  return existsSync(`${file}.gz`) ? statSync(`${file}.gz`).size : gzipSync(readFileSync(file), { level: 9 }).length;
};
test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });
test.afterEach(clearLongAgo);

/** A Marine registered on their own, who joined G8 with a join code from the leader signed in on `page`. */
async function enrolledMarine(page: Page, browser: Browser, last: string) {
  const other = await browser.newContext();
  const res = await other.request.post('/api/auth/register', { headers: H, data: { username: unique(last.toLowerCase()), password: PASSWORD, first_name: 'Sam', last_name: last, rank_id: 'LCpl' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const me = await (await other.request.get('/api/me')).json();
  await joinUnit(page.request, other.request);
  await other.close();
  return me.user.id as string;
}

async function makeCase(page: Page, reference: string) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic assign check', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  return (await made.json()) as { id: string };
}
const caseOf = async (page: Page, id: string) => (await page.request.get(`/api/work/items/${id}`)).json();

/** The queue narrowed to the cases whose reference holds `search`, once the list has caught up with the search box. */
async function queueFor(page: Page, search: string, rows: number) {
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(search);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(rows);
}

test('a leader assigns a case from its row: the name under Held by, then a person, with no note and no form', async ({ page, browser }) => {
  const last = `Okafor${unique('')}`;
  const marine = await enrolledMarine(page, browser, last);
  const reference = unique('ROW-ASSIGN-');
  const item = await makeCase(page, reference);
  await queueFor(page, reference, 1);
  const row = page.getByRole('row').filter({ hasText: reference });
  const holder = row.getByRole('button', { name: `Held by Nobody. Assign ${reference}` });

  // A letter typed in the menu chooses a name there. It is not the queue's "c claims": the case stays unheld.
  await holder.click();
  await expect(page.getByRole('menuitem', { name: new RegExp(last) })).toBeVisible();
  await page.keyboard.press('c');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  expect((await caseOf(page, item.id)).item.claimed_by).toBeNull();

  await holder.click();
  await page.getByRole('menuitem', { name: new RegExp(last) }).click();
  await expect(page.getByRole('status').filter({ hasText: `${reference} is with LCpl Sam ${last} now.` })).toBeVisible();
  // Choosing the name did not open the case: the row is still here, and names its holder in full.
  await expect(page).toHaveURL(/\/work\/queue/);
  await expect(row.getByRole('button', { name: `Held by LCpl Sam ${last}. Assign ${reference}` })).toBeVisible();
  const after = await caseOf(page, item.id);
  expect(after.item.claimed_by).toBe(marine);
  const handed = after.case.events.filter((e: { kind: string }) => e.kind === 'handed_off');
  expect(handed).toHaveLength(1);
  expect(handed[0].body.note ?? null, 'no note was asked for, and none is recorded').toBeNull();

  // The same menu puts it back in the queue.
  await row.getByRole('button', { name: /^Held by LCpl Sam/ }).click();
  await page.getByRole('menuitem', { name: 'Back to the queue' }).click();
  await expect(row.getByRole('button', { name: `Held by Nobody. Assign ${reference}` })).toBeVisible();
  expect((await caseOf(page, item.id)).item.claimed_by).toBeNull();
  // Read while they held it, the names left that Marine out. Nobody holds it now, so they are offered again.
  await holder.click();
  await expect(page.getByRole('menuitem', { name: new RegExp(last) })).toBeVisible();
});

test('a row whose names could not be read asks for them again when its menu is opened again', async ({ page, browser }) => {
  const last = `Alder${unique('')}`;
  await enrolledMarine(page, browser, last);
  const reference = unique('ROW-AGAIN-');
  await makeCase(page, reference);
  await queueFor(page, reference, 1);
  await page.route('**/api/work/bulk/candidates', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'The list of people is not available.' }) }), { times: 1 });
  const holder = page.getByRole('row').filter({ hasText: reference }).getByRole('button', { name: `Held by Nobody. Assign ${reference}` });
  await holder.click();
  await expect(page.getByRole('menu').getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await holder.click();
  await expect(page.getByRole('menuitem', { name: new RegExp(last) })).toBeVisible();
});

test('the selection is assigned from the bar above the queue in two clicks', async ({ page, browser }) => {
  const last = `Ibarra${unique('')}`;
  const marine = await enrolledMarine(page, browser, last);
  const tag = unique('BAR-ASSIGN-');
  const first = await makeCase(page, `${tag}-A`);
  const second = await makeCase(page, `${tag}-B`);
  const third = await makeCase(page, `${tag}-C`);
  const fourth = await makeCase(page, `${tag}-D`);
  await queueFor(page, tag, 4);
  const pick = (ref: string) => page.getByRole('checkbox', { name: new RegExp(`^Select ${ref}`) }).check();
  const toMarine = () => page.getByRole('menuitem', { name: new RegExp(last) }).click();
  for (const ref of [`${tag}-A`, `${tag}-B`]) await pick(ref);
  const bar = page.getByRole('region', { name: 'Selected rows' });
  await bar.getByRole('button', { name: 'Assign to' }).click();
  await toMarine();
  await expect(page.getByRole('status').filter({ hasText: `2 documents are with LCpl Sam ${last} now.` })).toBeVisible();
  for (const made of [first, second]) expect((await caseOf(page, made.id)).item.claimed_by).toBe(marine);
  // Everything asked for was done, so nothing stays selected; the dialog with its preview is still there for the rest.
  await expect(bar).toHaveCount(0);

  // A row assigned from its own menu is not the selection's business: what is selected stays selected.
  await pick(`${tag}-D`);
  await page.getByRole('row').filter({ hasText: `${tag}-C` }).getByRole('button', { name: `Held by Nobody. Assign ${tag}-C` }).click();
  await toMarine();
  await expect(page.getByRole('status').filter({ hasText: `${tag}-C is with LCpl Sam ${last} now.` })).toBeVisible();
  await expect(bar).toContainText('1 selected');
  expect((await caseOf(page, third.id)).item.claimed_by).toBe(marine);
  // One selected case is assigned from the bar like several, and leaves the selection too.
  await bar.getByRole('button', { name: 'Assign to' }).click();
  await toMarine();
  await expect(page.getByRole('status').filter({ hasText: `${tag}-D is with LCpl Sam ${last} now.` })).toBeVisible();
  await expect(bar).toHaveCount(0);
  expect((await caseOf(page, fourth.id)).item.claimed_by).toBe(marine);
});

test('the whole queue row, its buttons included, fits beside the menu on a laptop screen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const reference = unique('FITS-');
  await makeCase(page, reference);
  await queueFor(page, reference, 1);
  const rows = page.getByRole('region', { name: 'Work queue rows' });
  expect(await rows.evaluate((el) => el.scrollWidth <= el.clientWidth), 'no sideways scroll to reach a button').toBeTruthy();
  const row = page.getByRole('row').filter({ hasText: reference });
  for (const name of ['Claim', `Preview ${reference}`, `Mark ${reference} done`, `Delete ${reference}`]) await expect(row.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
});

test('at a narrower width a row’s buttons stay at the list’s right edge, and what Tab reaches beside them is not under them', async ({ page }) => {
  const reference = unique('EDGE-');
  await makeCase(page, reference);
  await queueFor(page, reference, 1);
  const rows = page.getByRole('region', { name: 'Work queue rows' });
  const row = page.getByRole('row').filter({ hasText: reference });
  // What a press at its middle reaches, and whether all of it, from edge to edge, is what is on top there and inside the list.
  const inReach = (name: string) => row.getByRole('button', { name, exact: true }).evaluate((el) => {
    const at = el.getBoundingClientRect();
    const list = el.closest('[role=region]')!.getBoundingClientRect();
    const onTop = [at.left + 2, at.left + at.width / 2, at.right - 2].every((x) => el.contains(document.elementFromPoint(x, at.top + at.height / 2)));
    return onTop && at.left >= list.left && at.right <= list.right;
  });
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await rows.evaluate((el) => { el.scrollLeft = 0; return el.scrollWidth > el.clientWidth; }), `${width}: the row is wider than the list`).toBeTruthy();
    for (const name of ['Claim', `Preview ${reference}`, `Mark ${reference} done`, `Delete ${reference}`]) await expect.poll(() => inReach(name), { message: `${width}: ${name}` }).toBe(true);
  }
  await page.setViewportSize({ width: 1024, height: 800 });
  await row.getByRole('link', { name: reference }).focus();
  await page.keyboard.press('Tab');
  const holder = `Held by Nobody. Assign ${reference}`;
  await expect(row.getByRole('button', { name: holder })).toBeFocused();
  await expect.poll(() => inReach(holder), { message: 'Held by, reached with Tab' }).toBe(true);
  // On to the buttons, which are in reach already: the list stays where it is.
  const left = await rows.evaluate((el) => el.scrollLeft);
  await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Claim' })).toBeFocused();
  await page.waitForTimeout(100);
  expect(await rows.evaluate((el) => el.scrollLeft), 'the list has not moved').toBe(left);
});

test('a unit leader gives a role on the role’s own card, and takes it back there', async ({ page, browser }) => {
  const last = `Varga${unique('')}`;
  await enrolledMarine(page, browser, last);
  await page.goto('/team/roles');
  const nco = page.getByRole('main').getByRole('article', { name: 'NCO', exact: true });
  // The leader's own role and the default one are not given this way.
  await expect(page.getByRole('main').getByRole('article', { name: 'Unit Leader', exact: true }).getByRole('button', { name: /^Add person to/ })).toHaveCount(0);
  await nco.getByRole('button', { name: 'Add person to NCO' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a person to NCO' });
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: new RegExp(last) }).click();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('status').filter({ hasText: 'Role granted.' })).toBeVisible();
  await expect(nco.getByText(new RegExp(last))).toBeVisible();

  await nco.getByRole('button', { name: new RegExp(`^Remove NCO from .*${last}`) }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'the role ends now' }).getByRole('button', { name: 'Remove' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('status').filter({ hasText: 'Role removed.' })).toBeVisible();
  await expect(nco.getByText(new RegExp(last))).toHaveCount(0);
});

test('Today opens on Start here, and each choice does what it says', async ({ page }) => {
  await page.goto('/');
  const start = page.getByRole('navigation', { name: 'Start here' });
  await expect(start.getByRole('link', { name: /^Add a task/ })).toHaveAttribute('href', '/work/tasks');
  await expect(start.getByRole('link', { name: /^Pick up work/ })).toHaveAttribute('href', '/work/queue?claimed=nobody');
  // A leader has a fourth, for handing work out.
  await expect(start.getByRole('link', { name: /^Hand out work/ })).toHaveAttribute('href', '/work/queue');
  await start.getByRole('button', { name: /^Log what you did/ }).click();
  await expect(page.getByRole('dialog', { name: 'Log activity' })).toBeVisible();
});

test('coming back to Today does not read the section’s workload again, and claiming a document still does', async ({ page }) => {
  // Each read of a section's workload is written to the unit's audit trail, so a change of tab must not ask for another.
  const reference = unique('RETURN-');
  await dueLongAgo(page, { title: 'Synthetic return check', reference, due_date: '2001-01-01' });
  await leavePage(page);
  await page.clock.install();
  let asked = 0;
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/work/workload') asked += 1; });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Full workload' })).toBeVisible();
  expect(asked, 'read once on opening').toBe(1);

  await page.clock.fastForward(45_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(500);
  expect(asked, 'no second read on coming back').toBe(1);

  await page.getByRole('button', { name: `Claim ${reference}`, exact: true }).click();
  await expect.poll(() => asked, { message: 'the leader’s own change reads it again' }).toBe(2);
});

test('a page is drawn where it stands: nothing in it fades or slides in, and nothing is blurred behind a dialog', async ({ page }) => {
  // The browser's own setting is left alone here: this is what everyone gets, not only those who asked for less motion.
  await page.goto('/work/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible();
  // The most keyframe animations running in the page at once over the quarter second after it is asked: an entrance
  // animation, if there were one, would be running then. A hover or focus transition is not one, nor is a spinner.
  const moving = () => page.evaluate(async () => {
    const main = document.getElementById('main');
    let most = 0;
    for (let look = 0; look < 6; look += 1) {
      most = Math.max(most, document.getAnimations().filter((a) => {
        const effect = a.effect as KeyframeEffect | null;
        return a instanceof CSSAnimation && a.playState === 'running' && effect?.getComputedTiming().iterations !== Infinity && Boolean(effect?.target && main?.contains(effect.target));
      }).length);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    return most;
  });
  expect(await moving(), 'on arrival').toBe(0);
  // Changing page in the menu draws the next one at once too.
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  expect(await moving(), 'after a change of page').toBe(0);

  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'Log activity' })).toBeVisible();
  const filters = await page.evaluate(() => [...document.querySelectorAll('*')].map((el) => getComputedStyle(el).backdropFilter).filter((f) => f && f !== 'none'));
  expect(filters, 'no backdrop filter anywhere while a dialog is open').toEqual([]);
});

test('a page whose script is already here opens in the same pass as the click, with no placeholder first', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  // Every loading placeholder a route puts on screen, counted from here on. A placeholder, once shown, is held for about
  // a third of a second even when the page behind it is ready: that hold is the wait this guards against.
  await page.evaluate(() => {
    const seen = { placeholders: 0 };
    (window as unknown as { seen: typeof seen }).seen = seen;
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element && (node.matches('[data-page-loading]') || node.querySelector('[data-page-loading]'))) seen.placeholders += 1;
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  const queue = page.getByRole('navigation', { name: 'Start here' }).getByRole('link', { name: /^Hand out work/ });
  // Pointing at a link fetches the page behind it, ahead of the click.
  await queue.hover();
  const script = /\/assets\/Workbench-[\w-]+\.js$/.source;
  await expect.poll(() => page.evaluate((source) => performance.getEntriesByType('resource').some((entry) => new RegExp(source).test(entry.name)), script), { message: 'the queue page is fetched once its link is pointed at' }).toBe(true);
  // Asking for the same script again waits until it has run: the browser holds one copy and answers both.
  await page.evaluate(async (source) => {
    const entry = performance.getEntriesByType('resource').find((each) => new RegExp(source).test(each.name));
    await import(entry!.name);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }, script);

  await queue.click();
  await expect(page.getByRole('heading', { name: 'Queue', level: 1 })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: { placeholders: number } }).seen.placeholders), 'placeholders shown on the way to the queue').toBe(0);
});

test('a Unit Manager turns every optional module off in one step with Essentials only, and back on in another', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  const member = await context.newPage();
  await registerAs(member, unique('essential'));
  await joinUnit(page.request, member.request);
  const modules = ['Correspondence', 'Projects', 'Error reports', 'Reference', 'Awards', 'Counseling', 'Duty', 'Training', 'Career plan', 'Goals', 'Readiness'];
  const every = async (choice: 'On' | 'Off') => {
    for (const name of modules) await expect(page.getByRole('tablist', { name, exact: true }).getByRole('tab', { name: choice, exact: true }), `${name} is ${choice}`).toHaveAttribute('aria-selected', 'true');
  };
  const workPages = () => member.getByRole('list', { name: 'Work pages' });
  try {
    await page.goto('/console/G8/modules');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Modules', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Essentials only' }).click();
    // It reaches everyone's menu, so it is asked first, naming the unit.
    const asked = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Turn every module off for' });
    await expect(asked).toBeVisible();
    await asked.getByRole('button', { name: 'Turn them off' }).click();
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('status').filter({ hasText: 'Every module is off.' }).first()).toBeVisible();
    await every('Off');
    // A member's menu is down to the essentials: the queue and tasks stay, and the optional pages have left it.
    await member.goto('/work/queue');
    // The link's name ends with a count of open tasks when there are any, so it is matched by how the name starts.
    await expect(workPages().getByRole('link', { name: /^Tasks\b/ })).toBeVisible();
    for (const gone of ['Correspondence', 'Projects', 'Error reports', 'Reference']) await expect(workPages().getByRole('link', { name: new RegExp(`^${gone}`) }), `${gone} left out of the menu`).toHaveCount(0);

    await page.getByRole('button', { name: 'Everything on' }).press('Enter');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('status').filter({ hasText: 'Every module is on.' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Everything on' }), 'the keyboard is still on what it pressed').toBeFocused();
    await every('On');
    await member.goto('/work/queue');
    for (const back of ['Correspondence', 'Projects']) await expect(workPages().getByRole('link', { name: new RegExp(`^${back}`) }), `${back} back in the menu`).toBeVisible();
  } finally {
    // The suite shares one server, so the Unit Instance follows the service again, as it was found.
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});

test('Today, signed in, loads within its script budget: everything it draws, not only the files named in the page (C6)', async ({ browser }) => {
  // The budget the build checks counts the files the page names up front. This counts what a signed-in Today actually
  // fetches once it has drawn every panel, with the background warm-up held back (as on a connection that saves data),
  // so a panel that pulls in a large library is caught here.
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.addInitScript(() => { Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true }); });
  const page = await context.newPage();
  try {
    await loginAs(page, OPERATOR.username);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const scripts = await page.evaluate(() => (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((r) => r.initiatorType === 'script' || r.initiatorType === 'link' || /\.js(\?|$)/.test(r.name))
      .filter((r) => /\/assets\/.+\.js(\?|$)/.test(r.name))
      .map((r) => r.name.split('/').pop()!.split('?')[0]));
    // Sized as gzip, from the copies the build writes beside each file: what a browser over HTTPS is sent at most, and
    // the same measure as the build's own budget, whatever this local server chose to send.
    const sized = [...new Set(scripts)].map((name) => ({ name, bytes: gzippedSize(name) }));
    const total = sized.reduce((sum, s) => sum + s.bytes, 0);
    console.log(`Today, signed in: ${sized.length} script files, ${(total / 1024).toFixed(1)} KB gzipped`);
    expect(sized.length).toBeGreaterThan(0);
    expect(total, sized.map((s) => `${s.name} ${s.bytes}`).join('\n')).toBeLessThan(TODAY_SCRIPT_BUDGET);
  } finally { await context.close(); }
});
