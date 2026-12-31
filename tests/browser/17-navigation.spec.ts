import { test, expect, type Locator, type Page } from '@playwright/test';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, quickLog, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

// A group's page labels, without the "G X" hint the rail shows beside a hovered page, or the count beside one
// (Drafts counts what is waiting on you).
const listed = (list: Locator) => expect.poll(async () => (await list.getByRole('link').allInnerTexts()).map((l) => l.trim().replace(/\s*G [A-Z]$/, '').replace(/\s+\d+$/, '')));

test('old addresses, from bookmarks, emails and notifications, land on the page that took their place', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);

  const moved: Array<[string, string, string]> = [
    // Merged destinations from before the tabs.
    ['/queue', '/work/queue', 'Queue'],
    ['/correspondence', '/work/correspondence', 'Correspondence'],
    ['/studio', '/reports', 'Write a JEPES or FITREP report'],
    ['/activities', '/record/activities', 'Activities'],
    ['/records', '/record/activities', 'Activities'],
    ['/readiness', '/career/readiness', 'readiness'],
    // Statistics, which is Analysis's By month view now (ADR-0081).
    ['/reports/statistics', '/reports/analysis?view=month', 'By month'],
    ['/reports?tab=statistics', '/reports/analysis?view=month', 'By month'],
    // The tabs, which are pages now. The rest of the query comes along.
    ['/work', '/work/queue', 'Queue'],
    ['/work?tab=mail&mail=contacts', '/work/correspondence?mail=contacts', 'Correspondence'],
    ['/work?tab=projects', '/work/projects', 'Projects'],
    ['/record?tab=entries', '/record/activities', 'Activities'],
    ['/record?tab=drafts', '/record/drafts', 'Drafts'],
    ['/career?tab=awards', '/career/awards', 'Awards'],
    ['/career?tab=messages', '/maradmins', 'MARADMIN'],
    ['/reports?tab=analysis', '/reports/analysis', 'input'],
    ['/team?tab=workload', '/team/workload', 'Workload'],
    ['/team?tab=audit', '/team/access-log', 'Access log'],
  ];
  for (const [from, to, visible] of moved) {
    await page.goto(from);
    await expect(page, `${from} should move to ${to}`).toHaveURL(new RegExp(`${to.replace(/\?/g, '\\?')}$`));
    await expect(page.getByText(visible).first()).toBeVisible();
  }
});

test('the sidebar is the specification’s structure: each group lists its pages, and the one you are in is open', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const rail = page.getByRole('navigation', { name: 'Primary' });
  const top = (await rail.getByRole('link').allInnerTexts()).map((l) => l.trim().replace(/\s*G [A-Z]$/, ''));
  expect(top.slice(0, 7)).toEqual(['Today', 'Work', 'Records', 'Personnel', 'Training & Development', 'Evaluations & Reports', 'Administration']);
  expect(top.slice(-2)).toEqual(['Help', 'Settings']);

  // Awards are a record: the page keeps its address and sits under Records.
  await page.goto('/career/awards');
  const records = rail.getByRole('list', { name: 'Records pages' });
  // Your record's Timeline, Drafts and Contributions are tabs of its Overview, which stands for them here (ADR-0067).
  await listed(records).toEqual(['Overview', 'Activities', 'Awards', 'Counseling', 'Duty']);
  await expect(records.getByRole('link', { name: 'Awards' })).toHaveAttribute('aria-current', 'page');
  await expect(rail.getByRole('list', { name: 'Training & Development pages' })).toHaveCount(0);
  await expect(page).toHaveTitle('Awards · Records · Vantage');
  // A trailing slash is the same address: /record/ marks Records → Overview, as /record does.
  await page.goto('/record/');
  await expect(records.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  // A tab keeps its own address and title, and the Overview that stands for it in the menu is the one marked.
  const tabs = page.getByRole('navigation', { name: 'Your record' });
  await expect(tabs.getByRole('link')).toHaveText(['Overview', 'Timeline', /^Drafts/, 'Contributions']);
  // The Timeline tab opens the whole timeline, as the menu did; a window the person chose goes with them (ADR-0039).
  await expect(tabs.getByRole('link', { name: 'Timeline' })).toHaveAttribute('href', '/record/timeline');
  await page.goto('/record?window=30');
  await expect(tabs.getByRole('link', { name: 'Timeline' })).toHaveAttribute('href', /^\/record\/timeline\?period=custom&from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/);
  await expect(tabs.getByRole('link', { name: 'Contributions' })).toHaveAttribute('href', '/record/contributions?window=30');
  await tabs.getByRole('link', { name: 'Contributions' }).click();
  await expect(page).toHaveURL(/\/record\/contributions/);
  await expect(page).toHaveTitle('Contributions · Records · Vantage');
  await expect(records.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(tabs.getByRole('link', { name: 'Contributions' })).toHaveAttribute('aria-current', 'page');

  await rail.getByRole('button', { name: 'Show the Training & Development pages' }).click();
  const development = rail.getByRole('list', { name: 'Training & Development pages' });
  // MARADMINs joins them when the feed is on; it is off here.
  await listed(development).toEqual(['Training', 'Career plan', 'Goals', 'Readiness']);
  await page.reload();
  await expect(development).toBeVisible();
  await development.getByRole('link', { name: 'Goals' }).click();
  await expect(page).toHaveURL(/\/goals$/);
  await expect(page.getByRole('heading', { name: 'Goals', level: 1 })).toBeVisible();

  await rail.getByRole('button', { name: 'Show the Work pages' }).click();
  await listed(rail.getByRole('list', { name: 'Work pages' })).toEqual(['Queue', 'Tasks', 'Projects', 'Error reports', 'Correspondence', 'Reference']);

  // A unit leader's people, figures and administration are three groups, not one list of eight.
  await page.goto('/team/roster');
  await listed(rail.getByRole('list', { name: 'Personnel pages' })).toEqual(['Overview', 'Roster', 'Workload']);
  await page.goto('/team/dashboard');
  await listed(rail.getByRole('list', { name: 'Evaluations & Reports pages' })).toEqual(['Write a JEPES or FITREP report', 'Analysis', 'Report library', 'Unit dashboard']);
  await page.goto('/team/roles');
  const admin = rail.getByRole('list', { name: 'Administration pages' });
  await listed(admin).toEqual(['Invitations', 'Roles', 'Units', 'Access log', 'Unit Manager console', 'Vantage Administrator console']);
  await expect(admin.getByRole('link', { name: 'Roles' })).toHaveAttribute('aria-current', 'page');
  // Roles sits beneath /team, but it is Administration's page, so Personnel is not the page you are on.
  await expect(rail.getByRole('link', { name: 'Personnel', exact: true })).not.toHaveAttribute('aria-current', 'page');
});

test('a Marine without a unit is not offered Personnel or Administration, and a collapsed sidebar puts the group’s pages along the top', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('loner'));
  const rail = page.getByRole('navigation', { name: 'Primary' });
  await expect(rail.getByRole('link', { name: 'Personnel' })).toHaveCount(0);
  await expect(rail.getByRole('link', { name: 'Administration' })).toHaveCount(0);

  await page.goto('/career/training');
  await expect(page.getByRole('navigation', { name: 'Training & Development pages' })).toBeHidden();
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  const strip = page.getByRole('navigation', { name: 'Training & Development pages' });
  await expect(strip).toBeVisible();
  await expect(strip.getByRole('link', { name: 'Training' })).toHaveAttribute('aria-current', 'page');
  // The group's icon opens Training, so here it is the page; on the group's other pages it is the group you are in.
  await expect(rail.getByRole('link', { name: 'Training & Development' })).toHaveAttribute('aria-current', 'page');
  await strip.getByRole('link', { name: 'Readiness' }).click();
  await expect(page).toHaveURL(/\/career\/readiness$/);
  // The collapsed rail marks the group the page is in, wherever its address sits: Awards is under Records.
  await expect(rail.getByRole('link', { name: 'Training & Development' })).toHaveAttribute('aria-current', 'true');
  await expect(strip.getByRole('link', { name: 'Readiness' })).toHaveAttribute('aria-current', 'page');
  await page.goto('/career/awards');
  await expect(rail.getByRole('link', { name: 'Records' })).toHaveAttribute('aria-current', 'true');
  await expect(rail.getByRole('link', { name: 'Training & Development' })).not.toHaveAttribute('aria-current');
  await expect(page.locator('[aria-current="page"]:visible')).toHaveCount(1);
  await page.getByRole('button', { name: 'Expand navigation' }).click();
});

test('every page in the sidebar opens without an error boundary, headed as the menu names it', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));

  // [address, its group (the eyebrow), its heading]. A heading is the menu's label, or that label made specific.
  const pages: Array<[string, string | null, string | RegExp]> = [
    ['/', null, 'Today'],
    ['/work/queue', 'Work', 'Queue'], ['/work/tasks', 'Work', 'Tasks'], ['/work/projects', 'Work', 'Projects'],
    ['/work/error-reports', 'Work', 'Error reports'], ['/work/correspondence', 'Work', 'Correspondence'], ['/reference', 'Work', 'Reference'],
    ['/record', 'Records', 'Your record'], ['/record/timeline', 'Records', 'Timeline'], ['/record/activities', 'Records', 'Activities'],
    ['/career/awards', 'Records', 'Awards'], ['/career/counseling', 'Records', 'Counseling'], ['/record/drafts', 'Records', 'Drafts'],
    ['/record/contributions', 'Records', 'Contributions'],
    ['/team', 'Personnel', /.+/], ['/team/roster', 'Personnel', 'Roster'], ['/team/workload', 'Personnel', 'Workload'],
    ['/career/training', 'Training & Development', 'Training'], ['/career', 'Training & Development', 'Your career plan'],
    ['/goals', 'Training & Development', 'Goals'], ['/career/readiness', 'Training & Development', /readiness$/],
    ['/maradmins', 'Training & Development', 'MARADMINs'],
    ['/reports', 'Evaluations & Reports', 'Write a JEPES or FITREP report'], ['/reports/analysis', 'Evaluations & Reports', /input$/],
    ['/team/dashboard', 'Evaluations & Reports', 'Unit dashboard'],
    ['/team/invitations', 'Administration', 'Invitations'], ['/team/roles', 'Administration', 'Roles'], ['/team/units', 'Administration', 'Units'],
    ['/team/access-log', 'Administration', 'Access log'],
    ['/help', 'Help', 'Field guide'], ['/help/manual', 'Help', 'Manual'], ['/support', 'Help', 'Support'], ['/settings', null, 'Settings'],
  ];
  for (const [path, group, heading] of pages) {
    await page.goto(path);
    const h1 = page.getByRole('main').getByRole('heading', { level: 1 }).first();
    await expect(h1, path).toBeVisible();
    await expect(h1, path).toHaveText(heading);
    if (group) await expect(page.getByRole('main').locator('.eyebrow').first(), path).toHaveText(new RegExp(`^${group}`));
    await expect(page.getByText('This page hit an error')).toHaveCount(0);
  }
  await page.goto('/operator');
  await expect(page.getByText('This page hit an error')).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('what changed is a click away, marked until it has been read', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // Somebody who last read an older list sees the mark on their avatar.
  const me = (await (await page.request.get('/api/me')).json()) as { user: { id: string } };
  await page.evaluate((id) => localStorage.setItem(`vantage.seen-changes.${id}`, '2000-01-01'), me.user.id);
  await page.reload();
  const account = page.getByRole('button', { name: /Account menu/ }).first();
  await expect(account).toHaveAccessibleName(/Something new/);

  await page.getByRole('button', { name: /^Vantage v/ }).click();
  const dialog = page.getByRole('dialog', { name: 'What’s new' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { level: 3 }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  // Named by what it shows first (the person and their role), then what it opens; the mark has gone.
  await expect(account).toHaveAccessibleName(/Account menu$/);
  await expect(account).not.toHaveAccessibleName(/Something new/);

  await page.keyboard.press('Meta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill("what's new");
  await page.getByRole('option', { name: /What’s new in Vantage/ }).click();
  await expect(dialog).toBeVisible();
});

test('the mark on what changed is each person’s own, on a browser that more than one person uses', async ({ page, request }) => {
  await ensureSetup(request);
  const idOf = async () => ((await (await page.request.get('/api/me')).json()) as { user: { id: string } }).user.id;
  const account = page.getByRole('button', { name: /Account menu/ }).first();
  const second = unique('reader');
  await registerAs(page, second);
  const secondId = await idOf();
  await loginAs(page, OPERATOR.username);
  const firstId = await idOf();
  // Both last read an older list on this browser.
  await page.evaluate((ids) => { for (const id of ids) localStorage.setItem(`vantage.seen-changes.${id}`, '2000-01-01'); }, [firstId, secondId]);
  await page.reload();
  await expect(account).toHaveAccessibleName(/Something new/);
  await page.getByRole('button', { name: /^Vantage v/ }).click();
  await expect(page.getByRole('dialog', { name: 'What’s new' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(account).not.toHaveAccessibleName(/Something new/);

  // The second signs in here, never having opened it. One mark served the whole browser, so theirs had gone too.
  await loginAs(page, second);
  await expect(account).toHaveAccessibleName(/Something new/);

  // Somebody who joined after the newest change has nothing to catch up on, whatever was last read here before them.
  await page.evaluate(() => localStorage.setItem('vantage.seen-changes', '2000-01-01'));
  await registerAs(page, unique('newcomer'));
  await expect(account).toBeVisible();
  await expect(account).toHaveAccessibleName(/Account menu$/);
});

test('F12: every page names itself in the browser tab, and a page with nothing to show still has one heading', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const heading = page.getByRole('main').getByRole('heading', { level: 1 });

  // Settings is the page, as the menu and the tab name it; whose settings they are is the line beneath.
  await page.goto('/settings');
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText('Settings');
  await expect(page).toHaveTitle('Settings · Vantage');

  await page.goto('/no-such-page');
  await expect(heading).toHaveText('Page not found');
  await expect(page).toHaveTitle('Page not found · Vantage');
  await page.goto('/records/duties/nothing-here');
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText('Nothing to open here');
  await expect(page).toHaveTitle('Nothing to open here · Vantage');
  await page.goto('/records/tasks/nothing-here');
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText('That task is not available');
  await expect(page).toHaveTitle('That task is not available · Vantage');

  // Each console section is a place of its own in history and among the browser's tabs.
  await page.goto('/console/G8/people');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible();
  await expect(page).toHaveTitle('People · Unit Manager console · Vantage');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Overview' }).click();
  await expect(page).toHaveTitle(`${OPERATOR.unit_name} · Unit Manager console · Vantage`);
  await page.goto('/console/G8/no-such-section');
  await expect(page.getByRole('heading', { name: 'No page here', level: 1 })).toBeAttached();
  await expect(page).toHaveTitle('No page here · Unit Manager console · Vantage');

  await page.goto('/admin/staff');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Vantage staff', level: 1 })).toBeVisible();
  await expect(page).toHaveTitle('Vantage staff · Vantage Administrator console');
});

const updating = { status: 502, contentType: 'text/html', body: '<html><body>Bad gateway</body></html>' };
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));

/** The person comes back until `read` is answered so: a page that reads it again by itself does not ask twice at once. */
const backUntil = (page: Page, read: string, status: number) => expect(async () => {
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === read && r.status() === status, { timeout: 2_000 });
  await comeBack(page);
  await answer;
}).toPass({ timeout: 20_000 });

/** The person comes back to the page after a while and every read of it again fails, `read` among them; then they all answer. */
async function awayThroughARestart(page: Page, read: string) {
  const reads = (url: URL) => url.pathname.startsWith('/api/');
  await page.route(reads, (route) => (route.request().method() === 'GET' ? route.fulfill(updating) : route.continue()));
  await page.clock.fastForward(61_000);
  await backUntil(page, read, 502);
  await page.unroute(reads);
  await backUntil(page, read, 200);
}

test('a form open on a page keeps what was typed when the page cannot be read again', async ({ page, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/records/activities', { headers: { 'x-vantage-client': '1' }, data: { title: unique('Reconciled MIPRs '), date: '2026-08-01', visibility: 'private' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  const forms: Array<[string, string, string, string]> = [
    [`/records/${id}`, 'Edit', 'Title', `/api/records/activities/${id}`],
    ['/career', 'Add a step', 'Step', '/api/record/career'],
    ['/console/G8/billets', 'New billet', 'Title', '/api/orgs/G8/configuration'],
  ];
  for (const [address, open, field, read] of forms) {
    await page.goto(address);
    if (address.startsWith('/console')) await confirmSudoIfAsked(page);
    await page.getByRole('button', { name: open, exact: true }).first().click();
    const typed = page.getByRole('dialog').getByLabel(field).first();
    await typed.fill('Half written');
    await awayThroughARestart(page, read);
    await expect(typed, address).toHaveValue('Half written');
  }
});

test('what was found about an upgrade, and a job’s open history, stay when their page cannot be read again', async ({ page, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  // No upgrade here has ever lost a row, so one that did is laid over the page's own report.
  const lost = { id: 'upgrade-that-lost-rows', at: '2026-08-01T12:00:00.000Z', status: 'changed' };
  const changes = [{ table: 'activities', before: 12, after: 11 }];
  const report = '/api/platform/instances/operations';
  await page.route(`**${report}`, async (route) => {
    const answer = await route.fetch();
    const body = await answer.json();
    const instances = body.instances.map((i: { id: string; upgrade: object }) => (i.id === 'G8' ? { ...i, upgrade: { ...i.upgrade, state: 'attention', record: { ...lost, changes, failed: null, reviewed: null } } } : i));
    const upgrade = { ...lost, kind: 'schema', version: '5.0.0', schema: { from: 64, to: 65 }, ms: 40, migrations: [65], service: changes, instances: [{ org_id: 'G8', changes }], checked: 90, audited: true, reviewed: null };
    await route.fulfill({ response: answer, json: { ...body, canReview: true, instances, service: { ...body.service, upgrades: [upgrade] } } });
  });
  await page.goto('/admin/instances?open=G8');
  await confirmSudoIfAsked(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Mark reviewed' }).click();
  const found = page.getByRole('dialog', { name: 'Mark this upgrade reviewed' }).getByLabel('What you found');
  await found.fill('The entry was a copy of another');
  await awayThroughARestart(page, report);
  await expect(found).toHaveValue('The entry was a copy of another');
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // This server runs no schedulers, so the page would list no job to open.
  const job = {
    name: 'digest', label: 'Weekly digest', everyMs: 3_600_000, runs: 1, failures: 0, consecutiveFailures: 0, running: false, skipped: 0, lastRunAt: lost.at, lastOkAt: lost.at,
    lastError: null, lastMs: 40, registeredAt: lost.at, lastSummary: 'Sent none.', byHand: true, overdue: false, status: 'ok',
  };
  await page.route('**/api/platform/jobs', (route) => route.fulfill({ json: { jobs: [job], canRun: true, kept: { newest: 50, exceptions: 50, days: 30 } } }));
  await page.route('**/api/platform/jobs/digest/runs', (route) => route.fulfill({ json: { runs: [] } }));
  await page.goto('/admin/jobs');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: 'History of Weekly digest' }).click();
  const history = page.getByRole('heading', { name: /^History: / });
  await expect(history).toBeVisible();
  await page.evaluate(() => { for (const el of document.querySelectorAll('main h2')) el.setAttribute('data-was', ''); });
  const before = await page.locator('[data-was]').count();
  expect(before).toBeGreaterThan(1);
  await awayThroughARestart(page, '/api/platform/jobs');
  await expect(history).toBeVisible();
  expect(await page.locator('[data-was]').count(), 'the page was drawn afresh').toBe(before);
});

test('a page that cannot be read again stays as it was', async ({ page, browser, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  const H = { 'x-vantage-client': '1' };
  const other = await browser.newContext();
  const joined = await other.request.post('/api/auth/register', { headers: H, data: { username: unique('rivera'), password: PASSWORD, first_name: 'Alex', last_name: 'Rivera', rank_id: 'LCpl' } });
  expect(joined.ok(), await joined.text()).toBeTruthy();
  const marine = (await (await other.request.get('/api/me')).json()).user.id as string;
  await joinUnit(page.request, other.request);
  const entry = unique('Synthetic shared entry ');
  const shared = await other.request.post('/api/records/activities', { headers: H, data: { title: entry, date: '2026-08-01', visibility: 'unit', unit_id: 'G8' } });
  expect(shared.ok(), await shared.text()).toBeTruthy();
  await other.close();
  const pages: Array<[string, string, string]> = [
    ['/', 'Outcomes you logged', '/api/metrics'],
    ['/record', 'Assigned to you', '/api/record/summary'],
    ['/profile', 'Recent record', '/api/record/career'],
    ['/notifications?tab=asked', 'Asked of you', '/api/me/requests'],
    [`/team/${marine}?tab=activities`, entry, `/api/org/team/${marine}`],
    ['/admin/accounts', 'Accounts', '/api/platform/accounts'],
    ['/console/G8/operations', 'Health', '/api/orgs/G8/operations'],
  ];
  for (const [address, name, read] of pages) {
    await page.goto(address);
    if (/^\/(?:admin|console)\//.test(address)) await confirmSudoIfAsked(page);
    const heading = address.startsWith('/team/') ? page.getByRole('main').getByText(name) : page.getByRole('heading', { name });
    await expect(heading).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Marked on the page itself: one drawn afresh in its place would carry no mark.
    await page.getByRole('main').evaluate((main) => { for (const el of main.querySelectorAll('h1, h2, h3, p, dt, li, td')) el.setAttribute('data-was', ''); });
    const before = await page.locator('[data-was]').count();
    await awayThroughARestart(page, read);
    await expect(heading, address).toBeVisible();
    expect(await page.locator('[data-was]').count(), `${address} was drawn afresh`).toBe(before);
  }
});

test('an empty list that could not be read again says that it may be out of date', async ({ page, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await registerAs(page, unique('emptylists'));
  const lists: Array<[address: string, empty: string]> = [
    ['/record/activities', 'No activities yet'],
    ['/record/contributions', 'No recorded contributions in this window'],
    ['/work/tasks', 'No open tasks'],
    ['/work/projects', 'No projects'],
    ['/career/training', 'No training'],
    ['/career/awards', 'No awards'],
    ['/career/counseling', 'No counselings'],
    ['/goals', 'No active goals'],
  ];
  const reads = (url: URL) => url.pathname.startsWith('/api/');
  for (const [address, empty] of lists) {
    await page.goto(address);
    const nothing = page.getByRole('main').getByText(empty);
    await expect(nothing, address).toBeVisible();
    await page.waitForLoadState('networkidle');
    const stale = page.getByRole('alert').filter({ hasText: 'The last refresh failed, so this list may be out of date.' });
    await expect(stale).toHaveCount(0);
    await page.route(reads, (route) => (route.request().method() === 'GET' ? route.fulfill(updating) : route.continue()));
    await page.clock.fastForward(61_000);
    await comeBack(page);
    await expect.soft(stale, address).toBeVisible({ timeout: 5_000 });
    await expect(nothing, address).toBeVisible();
    await page.unroute(reads);
    await comeBack(page);
    await expect(stale, address).toHaveCount(0);
  }
});

test('a page stays in recent visits when it fails to load, and leaves it once it is gone or no longer theirs to open', async ({ page, browser, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  const H = { 'x-vantage-client': '1' };
  const made = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.post(path, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).id as string;
  };
  const other = await browser.newContext();
  const joined = await other.request.post('/api/auth/register', { headers: H, data: { username: unique('avery'), password: PASSWORD, first_name: 'Sam', last_name: 'Avery', rank_id: 'LCpl' } });
  expect(joined.ok(), await joined.text()).toBeTruthy();
  const marine = (await (await other.request.get('/api/me')).json()).user.id as string;
  await joinUnit(page.request, other.request);
  await other.close();
  const document = await made('/api/work/items', { unit_id: 'G8', title: 'Synthetic award check', reference: unique('RV-') });
  const entry = await made('/api/records/activities', { title: unique('Reconciled MIPRs '), date: '2026-08-01', visibility: 'private' });

  const { user } = await (await page.request.get('/api/me')).json();
  const visited = () => page.evaluate((key) => (JSON.parse(localStorage.getItem(key) || '[]') as Array<{ to: string }>).map((v) => v.to), `vantage.recent.${user.id}`);
  const opened: Array<[address: string, read: string, refused: string, status: number]> = [
    [`/work/items/${document}`, `/api/work/items/${document}`, 'This document is not here', 404],
    [`/records/${entry}`, `/api/records/activities/${entry}`, 'That entry is not available', 404],
    [`/team/${marine}`, `/api/org/team/${marine}/personnel`, 'Cannot open this Marine', 403],
  ];
  for (const [address, read, refused, status] of opened) {
    await page.goto(address);
    await expect.poll(visited).toContain(address);

    await page.route(`**${read}`, (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong.' } }));
    await page.reload();
    await expect(page.getByText('Something went wrong.')).toBeVisible();
    expect(await visited(), `${address} failed to load`).toContain(address);

    await page.unroute(`**${read}`);
    await page.route(`**${read}`, (route) => route.fulfill({ status, json: { error: 'Not available.' } }));
    await page.reload();
    await expect(page.getByText(refused)).toBeVisible();
    await expect.poll(visited, `${address} answered ${status}`).not.toContain(address);

    // Gone while it was open, the page still holds what it read before when somebody comes back to it.
    await page.unroute(`**${read}`);
    await page.reload();
    await expect.poll(visited).toContain(address);
    await page.route(`**${read}`, (route) => route.fulfill({ status, json: { error: 'Not available.' } }));
    await page.clock.fastForward(61_000);
    await comeBack(page);
    await expect(page.getByText(refused)).toBeVisible();
    await page.getByRole('link', { name: 'Today', exact: true }).first().click();
    await expect(page.getByText(refused)).toHaveCount(0);
    await page.goBack();
    await expect(page.getByText(refused)).toBeVisible();
    expect(await visited(), `${address} opened again once it is gone`).not.toContain(address);
  }
});

test('a form drawn on the page itself stays open, the cursor in it, when what it is drawn from cannot be read again', async ({ page, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  const send = async (path: string, data: Record<string, unknown> | Buffer, headers = {}) => {
    const answer = await page.request.post(path, { headers: { 'x-vantage-client': '1', ...headers }, data });
    expect(answer.ok(), await answer.text()).toBeTruthy();
    return answer.json();
  };
  /** Types in a field and marks it, so that the same words in a form drawn afresh are not taken for it. */
  const typed = async (field: Locator, text: string) => { await field.fill(text); await field.evaluate((el) => el.setAttribute('data-typed-in', '')); };
  const stays = async (what: string, text: string) => {
    const field = page.locator('[data-typed-in]');
    await expect(field, what).toHaveValue(text);
    await expect(field, what).toBeFocused();
  };

  // A file's details, on a training's evidence.
  const course = unique('Corporals Course ');
  const { id } = await send('/api/records/trainings', { title: course, type: 'pme', status: 'completed', date: '2026-08-01', visibility: 'private', unit_id: null });
  await send(`/api/records/trainings/${id}/attachments`, Buffer.from('%PDF-1.7\n% synthetic\ntrailer<<>>\n%%EOF\n'), { 'content-type': 'application/pdf', 'x-vantage-filename': 'certificate.pdf', 'x-vantage-evidence-kind': 'certificate' });
  await page.goto('/career/training');
  await page.getByRole('button', { name: course }).first().click();
  await page.getByRole('button', { name: 'Edit details of certificate.pdf' }).click();
  await typed(page.getByRole('group', { name: 'Details of certificate.pdf' }).getByLabel('Description'), 'Half written');
  await awayThroughARestart(page, `/api/records/trainings/${id}/attachments`);
  await stays('the details of a file', 'Half written');

  // An anchor being checked against the platform's trail.
  await page.goto('/admin/audit');
  await confirmSudoIfAsked(page);
  await typed(page.getByRole('form', { name: 'Check a kept anchor' }).getByLabel('Entry number'), '12');
  await awayThroughARestart(page, '/api/platform/integrity');
  await stays('the anchor being checked', '12');

  // A narrative being worded. Coming back does not read it again, and something logged over the page does.
  await send('/api/records/activities', { title: 'Reconciled 31 ULOs in DAI', quantity: 31, unit_label: 'ULOs', date: '2026-08-02', visibility: 'private' });
  // Analysis opens on the view the reader chose last, which another test may have changed.
  await page.goto('/reports/analysis?period=all&view=narrative');
  await page.getByRole('button', { name: 'Edit text' }).click();
  await typed(page.getByRole('textbox', { name: 'Narrative text' }), '-Reconciled 31 ULOs in DAI.');
  const report = (url: URL) => url.pathname === '/api/reports';
  const logs = async (text: string, status: number) => {
    const read = page.waitForResponse((r) => report(new URL(r.url())) && r.status() === status);
    await page.getByRole('heading', { level: 1 }).click();
    await (await quickLog(page, text)).getByRole('button', { name: 'Save activity' }).click();
    await read;
  };
  await page.route(report, (route) => route.fulfill(updating));
  await logs('Cleared 12 OCMTs in DAI', 502);
  await page.unroute(report);
  await logs('Cleared 3 OCMTs in DAI', 200);
  await expect(page.locator('[data-typed-in]'), 'the narrative').toHaveValue('-Reconciled 31 ULOs in DAI.');
});

test('Check again on Unit Instance operations says when it could not', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin/instances');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'The service they run on' })).toBeVisible();
  await page.route('**/api/platform/instances/operations', (route) => route.fulfill(updating));
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('Vantage is being updated')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The service they run on' })).toBeVisible();

  // The other pages of checks do the same: a check that could not be made takes none of the last one away.
  for (const [address, heading, read] of [['operations', 'Health', 'operations'], ['sign-in', 'Sign-in checks', 'sign-in-health'], ['separation', 'Vantage staff with a Unit Instance role', 'separation-of-duties']]) {
    await page.goto(`/admin/${address}`);
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await page.route(`**/api/platform/${read}`, (route) => route.fulfill(updating));
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Vantage is being updated' }), address).toBeVisible();
    await expect(page.getByRole('heading', { name: heading, exact: true }), address).toBeVisible();
  }
});

test('a console address for a Unit Instance the reader does not hold says so and stays put; one with no Unit Instance still finds its section', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/people');
  await confirmSudoIfAsked(page);
  await expect(page).toHaveURL(/\/console\/G8\/people$/);

  await page.goto('/console/NOTMINE/people');
  await expect(page.getByRole('heading', { name: 'No page here', level: 1 })).toBeAttached();
  await expect(page.getByText('That address is not in a Unit Instance you can open.')).toBeVisible();
  await expect(page).toHaveURL(/\/console\/NOTMINE\/people$/);
  await page.getByRole('main').getByRole('link', { name: `Open ${OPERATOR.unit_name}` }).click();
  await expect(page).toHaveURL(/\/console\/G8$/);
  await expect(page.getByRole('heading', { name: OPERATOR.unit_name, level: 1 })).toBeVisible();
});
