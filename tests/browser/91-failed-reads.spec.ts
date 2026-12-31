import { test, expect, type Locator, type Page } from '@playwright/test';
import { confirmSudoIfAsked, ensureSetup, instanceDay, joinUnit, loginAs, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * A read that got no answer says nothing about what it asked for. A page says so and offers to try again, and never
 * calls a link spent, or a list empty, because the service could not be reached.
 */
const H = { 'x-vantage-client': '1' };

/** Answers every read of `path` with a failure until `mend` is called. */
async function failRead(page: Page, path: string | RegExp) {
  let down = true;
  await page.route((url) => (typeof path === 'string' ? url.pathname === path : path.test(url.pathname + url.search)), (route) => (
    down && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: 'Synthetic failure.', code: 'internal' } }) : route.continue()));
  return () => { down = false; };
}

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a password link opened while the service cannot answer is not called spent, and is checked again when asked', async ({ page }) => {
  const mend = await failRead(page, '/api/auth/reset');
  await page.goto('/reset?token=spent-already');
  const notice = page.locator('.auth-notice').filter({ hasText: 'This link could not be checked.' });
  await expect(notice).toBeVisible();
  await expect(page.getByText('This link is invalid')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await expect(page.getByRole('button', { name: 'Set password and sign in' }), 'the server decides, not a failed check').toBeEnabled();

  // Answered, the page says what the server says of it.
  mend();
  await notice.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('This link is invalid, has expired, or was already used.')).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Choose a new password' }), 'the pressed control went with its notice').toBeFocused();
  await expect(page.getByRole('button', { name: 'Set password and sign in' })).toBeDisabled();
});

test('an invitation opened while the service cannot answer is not called expired, signed in or not', async ({ page, browser, baseURL }) => {
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/org/units/G8/invites', { headers: H, data: { first_name: 'Avery', last_name: 'Stone', billet: 'Budget Analyst' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { url } = await made.json() as { url: string };
  const link = new URL(url).pathname + new URL(url).search;

  const guest = await (await browser.newContext({ baseURL })).newPage();
  const mend = await failRead(guest, '/api/auth/invite');
  await guest.goto(link);
  const notice = guest.locator('.auth-notice').filter({ hasText: 'This link could not be checked.' });
  await expect(notice).toBeVisible();
  await expect(guest.getByText('This invitation is invalid')).toHaveCount(0);
  // What was typed meanwhile is kept over what the invitation suggests.
  await guest.getByLabel('First name').fill('Jordan');
  mend();
  await notice.getByRole('button', { name: 'Retry' }).click();
  await expect(guest.getByText('Already use Vantage?')).toBeVisible();
  await expect(guest.getByLabel('Last name')).toHaveValue('Stone');
  await expect(guest.getByLabel('First name')).toHaveValue('Jordan');
  await guest.context().close();

  const member = await (await browser.newContext({ baseURL })).newPage();
  await registerAs(member, unique('invited'));
  const mended = await failRead(member, '/api/auth/invite');
  await member.goto(link);
  await expect(member.getByText('Your invitation could not load')).toBeVisible();
  await expect(member.getByText('This invitation cannot be used')).toHaveCount(0);
  mended();
  await member.getByRole('button', { name: 'Try again' }).click();
  await expect(member.getByRole('button', { name: /^Join / })).toBeVisible();
  await member.context().close();
});

/**
 * A panel whose own read got no answer, on a page that is otherwise fine. The read is first left waiting, then answered
 * with a failure: neither is an answer, so the panel says none of `never`. It offers to try again, and then shows `right`.
 */
async function secondRead(page: Page, panel: {
  read: string | RegExp;
  /** Goes to the page, and opens what asks for the read. */
  open: () => Promise<unknown>;
  never: Array<string | RegExp>;
  failed: string | RegExp;
  /** The way back beside the button, where the failure is all that the page holds. */
  back?: string;
  /** "Try again" in the app, "Retry" in the consoles. */
  button?: 'Try again' | 'Retry';
  right: () => Locator;
}) {
  await test.step(String(panel.failed), async () => {
    let asked = () => {};
    const waiting = new Promise<void>((resolve) => { asked = resolve; });
    let fail = () => {};
    const answered = new Promise<void>((resolve) => { fail = resolve; });
    let down = true;
    const reads = (url: URL) => (typeof panel.read === 'string' ? url.pathname === panel.read : panel.read.test(url.pathname + url.search));
    await page.route(reads, async (route) => {
      if (!down || route.request().method() !== 'GET') return route.continue();
      asked();
      await answered;
      return route.fulfill({ status: 500, json: { error: 'Synthetic failure.', code: 'internal' } });
    });
    await panel.open();
    await waiting;
    for (const words of panel.never) await expect(page.getByText(words), 'nothing is said while the read is out').toHaveCount(0);
    fail();
    // The nearest thing that holds both the failure and its button: a page may have more than one failure on it.
    const button = page.getByRole('button', { name: panel.button ?? 'Try again', exact: true });
    const failure = page.locator('div').filter({ has: page.getByText(panel.failed) }).filter({ has: button }).last();
    await expect(failure).toBeVisible();
    if (panel.back) await expect(failure.getByText(panel.back, { exact: true }), 'and the way back is there too').toBeVisible();
    // What a good read shows is not there yet: a heading that stands over a failure too would prove nothing below.
    await expect(panel.right(), 'what a good read shows waits for one').toHaveCount(0);
    for (const words of panel.never) await expect(page.getByText(words), 'a failed read is not an answer').toHaveCount(0);
    down = false;
    await failure.getByRole('button', { name: panel.button ?? 'Try again', exact: true }).click();
    await expect(panel.right()).toBeVisible();
    await page.unroute(reads);
  });
}

test('a Unit Manager is not told a billet is vacant, or the roster agrees, when who is there could not be read', async ({ page, request }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Posted');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username: last.toLowerCase(), password: PASSWORD, first_name: 'Pat', last_name: last, rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const { user: { id } } = await (await request.get('/api/me')).json();
  await joinUnit(page.request, request);
  const title = unique('Budget Analyst ');
  const made = await page.request.post('/api/orgs/G8/billets', { headers: H, data: { title, unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const config = await (await page.request.get('/api/orgs/G8/configuration')).json() as { billets: Array<{ id: string; title: string }> };
  const billet = config.billets.find((b) => b.title === title)!;
  const given = await page.request.put(`/api/org/units/G8/members/${id}`, { headers: H, data: { billet_id: billet.id } });
  expect(given.ok(), await given.text()).toBeTruthy();
  const course = unique('Fiscal Law ');
  const required = await page.request.post('/api/orgs/G8/training-requirements', { headers: H, data: { title: course, type: 'training', interval_months: 12, unit_id: 'G8' } });
  expect(required.ok(), await required.text()).toBeTruthy();
  const console = (path: string) => async () => { await page.goto(`/console/G8/${path}`); await confirmSudoIfAsked(page); };

  const roster = page.locator('ul[aria-label="Billet roster"] > li').filter({ hasText: title });
  await secondRead(page, {
    read: /^\/api\/orgs\/G8\/members\?.*unit=/, open: console('billets'), button: 'Retry', failed: 'Could not load',
    never: [/^Vacant$/, /Not in a listed billet here/], right: () => roster.filter({ hasText: last }),
  });
  await secondRead(page, {
    read: '/api/orgs/G8/units', open: console('billets'), button: 'Retry', failed: 'Could not load',
    never: [/^Vacant$/], right: () => roster.filter({ hasText: last }),
  });
  await secondRead(page, {
    read: '/api/orgs/G8/units', open: console('training'), button: 'Retry', failed: 'Could not load',
    never: [], right: () => page.getByRole('row').filter({ hasText: course }).filter({ hasText: OPERATOR.unit_short_name }),
  });
  await secondRead(page, {
    read: '/api/orgs/G8/personnel/divergence', open: console('personnel'), button: 'Retry', failed: 'Could not load',
    never: ['Every account is linked.', 'Every linked account is on the roster.', 'Everyone on the roster has an account.'],
    // Its count, not its names: the list stops at a hundred, and the suite makes more accounts than that.
    right: () => page.getByText(/^Accounts with no EDIPI [\d,]+$/),
  });
  await secondRead(page, {
    read: /^\/api\/orgs\/G8\/members\?.*unit=/, failed: 'The members could not load', never: ['Choose a member'],
    open: async () => {
      await console('unit-roles')();
      await page.getByRole('button', { name: /^Add person to / }).first().click();
    },
    right: () => page.getByRole('dialog').getByRole('combobox', { name: 'Member' }),
  });
});

test('a Unit Manager who does not grant Unit Instance roles is told when who holds them could not be read', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // The operator, as somebody whose role reads the list and grants none.
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, orgs: me.orgs.map((o: { permissions: string[] }) => ({ ...o, permissions: o.permissions.filter((p) => p !== 'org.owners') })) } });
  });
  await secondRead(page, {
    read: '/api/orgs/G8/roles', button: 'Retry', failed: 'Could not load', never: ['Nobody holds a Unit Instance role.'],
    open: async () => { await page.goto('/console/G8/people'); await confirmSudoIfAsked(page); },
    right: () => page.getByRole('table', { name: 'Unit Instance roles' }),
  });
});

test('a Vantage Administrator is not told that nobody matches when the search for an account failed', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await secondRead(page, {
    read: '/api/platform/accounts', button: 'Retry', failed: 'Could not load', never: ['No active account matches.'],
    open: async () => {
      await page.goto('/admin/staff');
      await confirmSudoIfAsked(page);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByPlaceholder('Search accounts…').fill(OPERATOR.username);
    },
    right: () => page.getByRole('dialog').getByRole('button', { name: new RegExp(`@${OPERATOR.username}`) }),
  });
  // Where only the choices are missing, the page says so beside them and reads them again there, with what was typed kept.
  const missing = page.getByRole('main').getByText('The Unit Instances could not load.');
  for (const path of ['access', 'flags']) {
    const mend = await failRead(page, '/api/platform/orgs');
    await page.goto(`/admin/${path}`);
    await confirmSudoIfAsked(page);
    await expect(missing).toBeVisible();
    const why = page.getByRole('textbox', { name: 'Why' });
    if (path === 'flags') await why.fill('Synthetic reason, typed first');
    mend();
    await page.getByRole('main').getByRole('button', { name: 'Try again' }).click();
    await expect(missing).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Unit Instance' }).click();
    await expect(page.getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Escape');
    if (path === 'flags') await expect(why).toHaveValue('Synthetic reason, typed first');
  }
});

test('a part of a page that is gone, or not the reader’s to read, is not offered again', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  for (const [status, said] of [[404, 'No such report.'], [403, 'You may not read that.'], [500, 'Something went wrong.']] as const) {
    await page.route('**/api/platform/course-sources', (route) => route.fulfill({ status, json: { error: said, code: 'synthetic' } }));
    await page.goto('/admin/courses');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('alert').filter({ hasText: said })).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', { name: 'Try again' }), String(status)).toHaveCount(status === 500 ? 1 : 0);
    await page.unroute('**/api/platform/course-sources');
  }
});

test('a panel in the app whose own read failed says so, and never that there is nothing in it', async ({ page }) => {
  test.setTimeout(120_000);
  await registerAs(page, unique('second'));
  const make = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.post(path, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  };
  const goal = unique('Clear aged items ');
  await make('/api/records/goals', { title: goal, visibility: 'private', status: 'active', metric_id: 'quantity:aged item', direction: 'increase', baseline_value: 0, target_value: 50, unit_label: 'aged items' });
  await secondRead(page, {
    read: /^\/api\/records\/goals\/[^/]+\/contributors/, failed: 'What counted could not load', never: ['Nothing has counted yet'],
    open: async () => { await page.goto('/goals'); await page.getByRole('button', { name: 'What counted?' }).click(); },
    right: () => page.getByText('Nothing has counted yet'),
  });

  const item = await make('/api/work/items', { title: unique('Invoice '), visibility: 'private' }) as { id: string };
  await secondRead(page, {
    read: `/api/correspondence/items/${item.id}/threads`, failed: 'Linked email could not load', never: ['No email is linked to this row yet.'],
    open: () => page.goto(`/work/items/${item.id}`), right: () => page.getByText('No email is linked to this row yet.'),
  });

  await make('/api/support/tickets', { subject: 'The export stopped', body: 'It stopped half way.', category: 'bug', unit_id: null });
  await secondRead(page, {
    read: '/api/support/tickets', failed: 'Your requests could not load', never: ['No requests yet'],
    open: () => page.goto('/support'), right: () => page.getByRole('link', { name: 'The export stopped' }),
  });

  const project = await make('/api/records/projects', { name: unique('Year-end review '), visibility: 'private', status: 'active' }) as { id: string };
  await make('/api/work/items', { title: 'Reconcile the ledger', visibility: 'private', project_id: project.id });
  await secondRead(page, {
    read: /^\/api\/work\/items\?.*project_id=/, failed: 'The work under this project could not load', never: ['Nothing filed under this project yet'],
    open: () => page.goto(`/records/projects/${project.id}`), right: () => page.getByText('Reconcile the ledger'),
  });

  const entry = await make('/api/records/activities', { title: 'Trained two Marines', date: '2026-01-05', visibility: 'private' }) as { id: string };
  await secondRead(page, {
    read: `/api/records/activities/${entry.id}/attachments`, failed: 'Attachments could not load', never: [/No files/],
    open: () => page.goto(`/records/${entry.id}`), right: () => page.getByText(/No files yet/),
  });
  await secondRead(page, {
    read: '/api/metrics', failed: 'These figures could not load', never: ['Nothing measurable in this period'],
    open: () => page.goto('/reports/analysis'), right: () => page.getByText('Nothing measurable in this period'),
  });

  await make(`/api/work/items/${item.id}/entries`, { kind: 'finding', text: 'The line was paid twice.' });
  await make('/api/record/drafts/from-work', { work_item_id: item.id });
  const [draft] = await (await page.request.get('/api/record/drafts')).json() as Array<{ id: string }>;
  await secondRead(page, {
    read: '/api/record/drafts', failed: 'This draft could not load', never: ['No drafts'],
    open: () => page.goto(`/record/drafts?open=${draft.id}`), right: () => page.getByLabel('Wording'),
  });
});

test('a page about one thing says it could not load and offers it again, and calls it not available only when it is', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const make = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.post(path, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()) as { id: string; user_id: string };
  };
  const heading = (name: string | RegExp) => () => page.getByRole('heading', { level: 1, name });

  const title = unique('Trained two Marines ');
  const entry = await make('/api/records/activities', { title, date: '2026-01-05', visibility: 'private' });
  await secondRead(page, {
    read: `/api/records/activities/${entry.id}`, failed: 'This entry could not load', back: 'Back to records', never: ['That entry is not available'],
    open: () => page.goto(`/records/${entry.id}`), right: heading(title),
  });
  const task = unique('File the travel voucher ');
  const { id: taskId } = await make('/api/records/tasks', { title: task, visibility: 'private' });
  await secondRead(page, {
    read: `/api/records/tasks/${taskId}`, failed: 'That task could not load', back: 'Back', never: ['That task is not available'],
    open: () => page.goto(`/records/tasks/${taskId}`), right: heading(task),
  });
  const subject = unique('The export stopped ');
  await make('/api/support/tickets', { subject, body: 'It stopped half way.', category: 'bug', unit_id: null });
  const { tickets } = (await (await page.request.get('/api/support/tickets')).json()) as { tickets: Array<{ id: string; subject: string }> };
  const ticket = tickets.find((t) => t.subject === subject)!;
  await secondRead(page, {
    read: `/api/support/tickets/${ticket.id}`, failed: 'This request could not load', back: 'All requests', never: ['This request is not available'],
    open: () => page.goto(`/support/${ticket.id}`), right: heading(subject),
  });
  const report = await make('/api/studio/reports', { title: unique('First quarter '), period_start: '2026-01-01', period_end: '2026-03-31' });
  await secondRead(page, {
    read: `/api/studio/reports/${report.id}`, failed: 'This report could not load', back: 'Back', never: ['Cannot open this report'],
    open: () => page.goto(`/reports?open=${report.id}`), right: () => page.getByRole('button', { name: 'Choose', exact: true }),
  });

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const member = await context.newPage();
    const name = unique('Onepage');
    await registerAs(member, name.toLowerCase());
    await joinUnit(page.request, member.request);
    const { user: { id } } = await (await member.request.get('/api/me')).json();
    await secondRead(page, {
      read: `/api/org/team/${id}/personnel`, failed: 'This Marine’s page could not load', back: 'Back to Personnel', never: ['Cannot open this Marine'],
      open: () => page.goto(`/team/${id}`), right: heading(new RegExp(name)),
    });
    await secondRead(page, {
      read: `/api/org/team/${id}/why`, failed: 'Synthetic failure.', never: [],
      open: () => page.goto(`/team/${id}?tab=roles`), right: () => page.getByRole('listitem').filter({ hasText: 'granted in G8' }),
    });
  } finally {
    await context.close();
  }

  // One that is really not there is still said to be, with the way back and nothing to try again.
  await page.goto('/records/no-such-entry');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('That entry is not available');
  await expect(page.getByRole('button', { name: 'Back to records' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('a dialog or panel that could not load is asked for again where it stands', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const failed = 'Synthetic failure.';
  const reference = unique('AGAIN-');
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic second read', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = (await made.json()) as { id: string };
  const queue = async () => {
    await page.goto('/work/queue');
    await page.getByLabel('Search the queue').fill(reference);
    await expect(page.getByText('1 document in this view.')).toBeVisible();
  };

  await secondRead(page, {
    read: `/api/work/items/${id}`, failed, never: [],
    open: async () => { await queue(); await page.getByRole('button', { name: `Preview ${reference}` }).click(); },
    right: () => page.getByRole('dialog', { name: reference }),
  });
  await secondRead(page, {
    read: '/api/work/clearable', failed, never: [],
    open: async () => { await page.goto('/work/queue'); await page.getByRole('button', { name: 'Clear queue', exact: true }).click(); },
    right: () => page.getByRole('dialog', { name: /^Delete all [\d,]+ documents? in the queue\?$/ }),
  });
  await secondRead(page, {
    read: '/api/work/deleted', failed, never: [/^Nothing/],
    open: async () => { await page.goto('/work/queue'); await page.getByRole('button', { name: 'Deleted', exact: true }).click(); },
    right: () => page.getByRole('dialog', { name: 'Deleted work' }).getByText(/^Nothing|Restore/).first(),
  });
  await secondRead(page, {
    read: '/api/record/duty/options', failed, never: [],
    open: async () => { await page.goto('/record/duty'); await page.getByRole('button', { name: 'Record duty' }).first().click(); },
    // The field is drawn before its units are read, so one of them has to be in it.
    right: () => page.getByRole('dialog', { name: 'Record duty' }).getByRole('combobox', { name: 'Unit' }).filter({ hasNotText: /^(Choose the unit|No unit)/ }),
  });
  await secondRead(page, {
    read: '/api/reports', failed: 'This report could not load', never: [],
    open: () => page.goto('/reports/analysis?view=narrative'), right: () => page.getByRole('heading', { name: 'Billet accomplishments' }),
  });
  await secondRead(page, {
    read: '/api/report-center/run', failed: 'Could not prepare the report', never: [],
    open: () => page.goto(`/reports/print?${new URLSearchParams({ type: 'activity', subject: 'self', period: 'all' })}`),
    right: () => page.getByRole('heading', { level: 1, name: 'Activity' }),
  });
});

test('fitness reports that could not load are asked for again, on the Marine’s own page and on Readiness', async ({ page, browser }) => {
  await registerAs(page, unique('fitrep'), { rank_id: 'SSgt' });
  const { user: { id } } = await (await page.request.get('/api/me')).json();
  await secondRead(page, {
    read: '/api/me/fitness-reports', failed: 'Synthetic failure.', never: [],
    open: () => page.goto('/career/readiness'), right: () => page.getByRole('button', { name: 'Add a report' }),
  });
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const lead = await context.newPage();
    await loginAs(lead, OPERATOR.username);
    await joinUnit(lead.request, page.request);
    await secondRead(lead, {
      read: `/api/me/readiness/${id}/fitness-reports`, failed: 'Synthetic failure.', never: ['The Marine shares no fitness reports.'],
      open: () => lead.goto(`/team/${id}?tab=overview`), right: () => lead.getByText('The Marine shares no fitness reports.'),
    });
  } finally {
    await context.close();
  }
});

test('Readiness asks again for the entries it could not read, and says nothing is counted until then', async ({ page }) => {
  await registerAs(page, unique('evidence'), { rank_id: 'SSgt' });
  await secondRead(page, {
    read: '/api/record/lists/activities/own', failed: 'Your entries could not load, so nothing here counts them.', never: [/^Section D: /],
    open: () => page.goto('/career/readiness'), right: () => page.getByRole('heading', { level: 3, name: /^Section D: / }),
  });
});

test('both consoles offer a failed read again where it stands', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const at = (path: string) => async () => { await page.goto(path); await confirmSudoIfAsked(page); };
  const inPanel = 'Synthetic failure.';
  for (const [path, read, failed, right, button] of [
    ['/console/G8/personnel', '/api/orgs/G8/personnel', 'Could not load the roster', 'Load a roster extract', 'Retry'],
    ['/console/G8/retention', '/api/orgs/G8/retention', 'Could not load retention', 'Retention schedules', 'Retry'],
    ['/console/G8/privacy', '/api/orgs/G8/privacy/inventory', 'Could not build the inventory', 'Unclassified columns', 'Retry'],
    ['/admin/email', '/api/platform/email', 'Could not load email settings', /^(Send a test|Send(ing)? from your own domain)$/, 'Retry'],
    ['/admin/usage', '/api/platform/usage', 'Could not read usage', 'Three different times', 'Retry'],
    ['/admin/accounts', '/api/platform/accounts', 'Could not load accounts', OPERATOR.username, 'Retry'],
    ['/admin/audit', '/api/platform/integrity', inPanel, 'Current head', 'Try again'],
    ['/admin/courses', '/api/platform/course-sources', inPanel, 'In use', 'Try again'],
    ['/admin/guidance', '/api/platform/case-guidance', inPanel, 'On file', 'Try again'],
  ] as const) {
    await secondRead(page, { read, failed, button, never: [], open: at(path), right: () => page.getByRole('main').getByText(right).first() });
  }
});

test('a thread closed to its reader on a later read is taken off the screen', async ({ page }) => {
  await registerAs(page, unique('thread'));
  const subject = unique('Vendor inquiry ');
  const made = await page.request.post('/api/correspondence/threads', { headers: H, data: { subject, visibility: 'private', unit_id: null } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json() as { id: string };
  await page.goto(`/work/correspondence?thread=${id}`);
  const drawer = page.getByRole('dialog', { name: subject });
  await expect(drawer.getByText('Where it stands')).toBeVisible();
  await page.route(`**/api/correspondence/threads/${id}`, (route) => (route.request().method() === 'GET'
    ? route.fulfill({ status: 403, json: { error: 'This thread is private to its author.', code: 'forbidden' } }) : route.continue()));
  // Recording a message reads the thread again.
  await drawer.getByRole('textbox').fill('Asked for the receiving report.');
  await drawer.getByRole('button', { name: 'Record message' }).click();
  await expect(page.getByRole('dialog').getByText('Not yours to see')).toBeVisible();
  await expect(page.getByText('Where it stands')).toHaveCount(0);
  await expect(drawer).toHaveCount(0);
});

test('a leader is not told that nothing was shared, or nobody invited, when the read failed', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  // One figure of the week's own: the heading over the figures is there on a failure too.
  const counted = unique('ledgers ');
  const shared = await page.request.post('/api/records/activities', { headers: H, data: { title: 'Reconciled the ledgers', date: instanceDay(), visibility: 'unit', unit_id: 'G8', quantity: 7, unit_label: counted } });
  expect(shared.ok(), await shared.text()).toBeTruthy();
  await secondRead(page, {
    read: '/api/metrics', failed: 'These figures could not load', never: ['Nothing measurable shared in this window', 'Not enough shared outcomes for a chart yet'],
    open: () => page.goto('/team/dashboard?unit=G8&days=7'), right: () => page.getByRole('button', { name: new RegExp(`${counted}.*7.*1 outcome`, 'i') }),
  });
  const invited = unique('Stone');
  expect((await page.request.post('/api/org/units/G8/invites', { headers: H, data: { first_name: 'Avery', last_name: invited } })).ok()).toBeTruthy();
  const note = unique('Second squad ');
  expect((await page.request.post('/api/org/units/G8/join-codes', { headers: H, data: { max_uses: 1, note } })).ok()).toBeTruthy();
  await secondRead(page, {
    read: '/api/org/units/G8/invites', failed: 'Open invitations could not load', never: ['No open invitations'],
    open: () => page.goto('/team/invitations?unit=G8'), right: () => page.getByRole('row').filter({ hasText: invited }),
  });
  await secondRead(page, {
    read: '/api/org/units/G8/join-codes', failed: 'Join codes could not load', never: ['No join codes'],
    open: () => page.goto('/team/invitations?unit=G8'), right: () => page.getByRole('row').filter({ hasText: note }),
  });
  await secondRead(page, {
    read: '/api/org/units/G8/message', failed: 'Who it goes to could not load', never: [/Nobody else is on this roster/],
    open: async () => { await page.goto('/team?unit=G8'); await page.getByRole('button', { name: 'Email the team' }).click(); },
    right: () => page.getByRole('dialog').getByText(/\d+ Marines?[:,]|Nobody else is on this roster/),
  });
});

test('Settings does not show a failed read as no passkey, no device, no import or an empty digest', async ({ page }) => {
  await registerAs(page, unique('settings'));
  await secondRead(page, {
    read: '/api/me/passkeys', failed: 'Your passkeys could not load', never: ['0 registered'],
    open: () => page.goto('/settings?tab=security'), right: () => page.getByText('0 registered'),
  });
  await secondRead(page, {
    read: '/api/me/sessions', failed: 'Your signed-in devices could not load', never: [],
    open: () => page.goto('/settings?tab=security'), right: () => page.getByText('This device'),
  });
  await secondRead(page, {
    read: '/api/me/imports', failed: 'Recent imports could not load', never: ['No imports yet.'],
    open: () => page.goto('/settings?tab=data'), right: () => page.getByText('No imports yet.'),
  });
  await secondRead(page, {
    read: '/api/me/digest/preview', failed: 'The preview could not load', never: [],
    open: () => page.goto('/settings?tab=notifications'), right: () => page.locator('pre'),
  });
});

test('the Report library says when the Marines or the error reports to choose from could not be read', async ({ page, request }) => {
  const reg = await request.post('/api/auth/register', { headers: H, data: { username: unique('chosen'), password: PASSWORD, first_name: 'Pat', last_name: 'Marine', rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  await loginAs(page, OPERATOR.username);
  await joinUnit(page.request, request);
  await secondRead(page, {
    read: '/api/org/team', failed: 'Your Marines could not load, so a report about one of them is not offered.', never: [],
    open: () => page.goto('/reports/library?type=individual'),
    right: () => page.getByRole('tablist', { name: 'Whom the report is about' }).getByRole('tab', { name: 'A Marine' }),
  });
  const reports = await failRead(page, '/api/error-reports/choices');
  await page.goto('/reports/library?type=comparison&subject=unit&unit_id=G8');
  const failed = page.getByRole('alert').filter({ hasText: 'The error reports could not load.' });
  await expect(failed).toBeVisible();
  await expect(page.getByText('This unit has filed no error report yet.')).toHaveCount(0);
  reports();
  await page.locator('div').filter({ has: failed }).last().getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(failed).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Error report' })).toBeVisible();
});

test('the Report library does not call saved reports that could not be read none saved', async ({ page }) => {
  await registerAs(page, unique('saved'));
  for (const name of ['My entries this year', 'My training this year']) {
    const made = await page.request.post('/api/report-center/definitions', { headers: H, data: { name, type: name.includes('training') ? 'training' : 'activity', params: { period: 'year' } } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  const none = 'Save a report’s choices to run it again in one step.';
  const saved = (name: string) => page.getByRole('navigation', { name: 'Reports' }).getByRole('button', { name: new RegExp(`^${name}`) });
  await secondRead(page, {
    read: '/api/report-center/definitions', failed: 'Saved reports could not load.', never: [none],
    open: () => page.goto('/reports/library'), right: () => saved('My entries this year'),
  });
  // Read once, the list stays when a later read of it fails: it is not emptied, and not called empty.
  const mend = await failRead(page, '/api/report-center/definitions');
  const again = page.waitForResponse((r) => r.status() === 500 && r.url().includes('/api/report-center/definitions'));
  await page.getByRole('button', { name: 'Delete My training this year' }).click();
  await again;
  await expect(saved('My entries this year')).toBeVisible();
  await expect(page.getByText(none)).toHaveCount(0);
  mend();
});

test('an entry that can take no more files does not ask for one', async ({ page, browser }) => {
  const lead = await browser.newContext();
  const leader = await lead.newPage();
  await loginAs(leader, OPERATOR.username);
  const username = unique('nofiles');
  await registerAs(page, username);
  await joinUnit(lead.request, page.request);
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title: 'Trained two Marines', date: '2026-01-05', visibility: 'unit', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const entry = await made.json() as { id: string; user_id: string };
  await page.goto(`/records/${entry.id}`);
  await expect(page.getByText(/^No files yet\. Attach /)).toBeVisible();

  // Its Marine leaves the unit it was shared with. It stays on their record as it was, and nothing on it can be added to.
  const left = await lead.request.delete(`/api/org/units/G8/members/${entry.user_id}`, { headers: H, data: { reason: 'Moved to another unit' } });
  expect(left.ok(), await left.text()).toBeTruthy();
  await loginAs(page, username);
  await page.goto(`/records/${entry.id}`);
  await expect(page.getByText('No files yet.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await lead.close();
});

test('a list with nothing in it that could not be read again says so beside it', async ({ page }) => {
  await page.clock.install();
  await registerAs(page, unique('nothing'));
  const stale = page.getByRole('alert').filter({ hasText: 'The last refresh failed, so this list may be out of date.' });
  const failsAgain = async (read: string | RegExp, none: string) => {
    await expect(page.getByText(none).first(), String(read)).toBeVisible();
    await expect(stale).toHaveCount(0);
    const mend = await failRead(page, read);
    const again = page.waitForResponse((r) => r.status() === 500);
    await page.clock.fastForward('01:00');
    await page.evaluate(() => { window.dispatchEvent(new Event('visibilitychange')); });
    await again;
    await expect(stale, String(read)).toBeVisible();
    await expect(page.getByText(none).first(), 'what was read stays').toBeVisible();
    mend();
  };
  for (const [path, read, none] of [
    ['/record/duty', '/api/record/duty/list', 'No duty recorded'],
    ['/notifications', '/api/me/notifications', 'No notices yet'],
    ['/work/correspondence', '/api/correspondence/threads', 'No correspondence yet'],
  ] as const) {
    await page.goto(path);
    await failsAgain(read, none);
  }
  // Two that other tests may have filled: somebody's review queue, and the history of one setting.
  const queue = '/api/record/duty/review-queue';
  await page.route((url) => url.pathname === queue, (route) => route.fulfill({ json: { items: [], total: 0, units: [], reviewer: true } }));
  await page.goto('/record/duty?who=review');
  await failsAgain(queue, 'Nothing is waiting for your review');
  const history = /^\/api\/platform\/settings\/history\?.*setting=/;
  await loginAs(page, OPERATOR.username);
  // The history says it with a change in it as well.
  const change = { id: 1, setting: 'limits.attachmentMaxBytes', label: 'Largest attachment', itemId: null, before: 5_000_000, after: 6_000_000, actor: 'Synthetic Marine', approvedBy: null, at: '2026-08-03T12:00:00.000Z' };
  for (const [changes, shown] of [[[], 'No changes recorded yet.'], [[change], 'Synthetic Marine']] as const) {
    await page.route((url) => history.test(url.pathname + url.search), (route) => route.fulfill({ json: { changes, next: null } }));
    await page.goto('/admin/limits');
    await page.getByRole('button', { name: 'History of largest attachment' }).click();
    await failsAgain(history, shown);
  }
});
