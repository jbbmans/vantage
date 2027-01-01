import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, instanceDay, joinUnit, loginAs, network, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Drafts (ADR-0030). A draft lives with its own kind. A new goal, award, training entry, task or billet change
 * can be saved as a draft to finish later; closing a form with unsaved text asks first. Each page lists its own drafts,
 * and the Drafts page lists every kind, each opening where it is finished. A leader's drafted award recommendation is
 * theirs alone: its Marine sees nothing and is told nothing until it is added. Every view reads cleanly to assistive
 * technology in both themes and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const bothThemes = async (page: Page, what: string) => {
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    expect(await axe(page), `${what}, ${theme}`).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
};
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};

/** The G-8 operator (its Unit Leader, who counsels its members), signed in on a page of their own. */
async function leader(browser: Browser) {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await loginAs(page, OPERATOR.username);
  return { context, page };
}

test('a goal saved as a draft waits on its page and in Drafts, only its author sees it, and adding it removes the draft', async ({ page }) => {
  test.setTimeout(120_000);
  await registerAs(page, unique('drft'));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  const title = `Close every aged ULO before FY close ${unique('g')}`;

  await page.goto('/goals');
  await page.getByRole('button', { name: 'New goal' }).first().click();
  const form = page.getByRole('dialog', { name: 'New goal' });
  await expect(form).toContainText('Save draft keeps it to you. Adding it puts it in the record now.');
  await form.getByLabel('Goal').fill(title);
  await page.keyboard.press('Escape');
  const leave = page.getByRole('dialog', { name: 'Keep what you wrote?' });
  await expect(leave).toContainText('This goal is not saved anywhere yet.');
  expect(await axe(page), 'the leave check').toEqual([]);
  await leave.getByRole('button', { name: 'Keep editing' }).click();
  await expect(leave).toHaveCount(0);
  await expect(form.getByLabel('Goal')).toHaveValue(title);
  await expect(form.getByLabel('Goal'), 'back where they were typing').toBeFocused();
  await form.getByRole('button', { name: 'Save draft' }).click();
  await toast(page, 'Saved to Drafts. Only you can see it.');
  await expect(form).toHaveCount(0);

  const strip = page.getByRole('region', { name: /Your drafts/ });
  await expect(strip).toContainText(title);
  await expect(strip).toContainText(/Kept until/);
  await expect(page.getByRole('heading', { level: 3, name: title })).toHaveCount(0);
  await bothThemes(page, 'goals with a draft');

  await page.goto('/record/drafts');
  await expect(page.getByText(/No leader, reviewer or administrator can open them/)).toBeVisible();
  const waiting = page.getByRole('region', { name: /Waiting on you/ });
  const item = waiting.getByRole('listitem').filter({ hasText: title });
  await expect(item).toContainText('Only you');
  await expect(item).toContainText('Goal');
  await bothThemes(page, 'the Drafts page');
  await item.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page).toHaveURL(/\/goals\?draft=/);
  const link = page.url();
  const resumed = page.getByRole('dialog', { name: 'New goal' });
  await expect(resumed).toContainText('Draft · only you. Opened from your drafts.');
  await expect(resumed.getByLabel('Goal')).toHaveValue(title);
  await resumed.getByRole('button', { name: 'Discard draft' }).click();
  const discard = page.getByRole('dialog', { name: 'Discard this draft?' });
  await expect(discard).toContainText('cannot be brought back');
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(discard).toHaveCount(0);
  await expect(resumed.getByRole('button', { name: 'Discard draft' })).toBeFocused();
  await resumed.getByRole('button', { name: 'Add goal' }).click();
  await toast(page, 'Goal added.');
  await expect(page).not.toHaveURL(/draft=/);
  await expect(page.getByRole('heading', { level: 3, name: title })).toBeVisible();
  await expect(page.getByRole('region', { name: /Your drafts/ })).toHaveCount(0);

  // Gone from Drafts once it is a goal: the record is the only copy.
  await page.goto('/record/drafts');
  await expect(page.getByText(/No leader, reviewer or administrator can open them/)).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
  const sent = await page.request.get('/api/drafts');
  expect((await sent.json()).items.some((d: { title: string }) => d.title === title)).toBe(false);
  await page.goto(link);
  await toast(page, 'That draft is no longer here. It was sent or discarded.');
  await expect(page).not.toHaveURL(/draft=/);
  await expect(page.getByRole('dialog', { name: 'New goal' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('discarding a draft saved again in another window says so and offers that version', async ({ page }) => {
  test.setTimeout(90_000);
  await registerAs(page, unique('disc'));
  const H = { 'x-vantage-client': '1' };
  const title = `Close every aged ULO before FY close ${unique('g')}`;
  const made = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'goal', payload: { title } } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id, version } = await made.json() as { id: string; version: number };
  const saveElsewhere = async (from: number, description: string) => {
    const saved = await page.request.put(`/api/drafts/forms/${id}`, { headers: H, data: { payload: { title, description }, version: from } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    return (await saved.json() as { version: number }).version;
  };

  await page.goto(`/goals?draft=${id}`);
  const form = page.getByRole('dialog', { name: 'New goal' });
  await expect(form.getByLabel('Goal')).toHaveValue(title);
  const newer = await saveElsewhere(version, 'Written on the other device.');
  const discard = async () => {
    await form.getByRole('button', { name: 'Discard draft' }).click();
    await page.getByRole('dialog', { name: 'Discard this draft?' }).getByRole('button', { name: 'Discard', exact: true }).click();
  };
  await discard();
  await expect(form.getByRole('alert')).toContainText('This draft was saved again in another window since you opened it.');
  expect((await page.request.get(`/api/drafts/forms/${id}`)).status(), 'what was written there is still kept').toBe(200);
  await form.getByRole('button', { name: 'Load the newer version' }).click();
  await expect(form.getByText('Written on the other device.')).toBeVisible();

  // Kept as it is here, the draft is discarded once they say so again, knowing there was a newer one.
  await saveElsewhere(newer, 'And once more.');
  await discard();
  await form.getByRole('button', { name: 'Keep mine' }).click();
  await discard();
  await toast(page, 'Draft discarded.');
  await expect(form).toHaveCount(0);
  expect((await page.request.get(`/api/drafts/forms/${id}`)).status()).toBe(404);
});

test('the wait for a quiet page takes in a request sent after the page was quiet once', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/goals');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  const quiet = network(page);
  const late: string[] = [];
  page.on('response', (r) => { const { pathname, search } = new URL(r.url()); if (pathname === '/api/health' && search) late.push(`${search} ${r.status()}`); });
  // What a form that looked for its draft again would do: a read a while after the last thing on the page, and another a
  // while after the first was answered. Neither answer is read, and the wait ends all the same.
  await page.evaluate(() => {
    const later = (ms: number) => new Promise((done) => { window.setTimeout(done, ms); });
    void (async () => { await later(250); await fetch('/api/health?late=1'); await later(300); void fetch('/api/health?late=2'); })();
  });
  await quiet();
  expect(late, 'the tests below would miss these if the wait returned at once').toEqual(['?late=1 200', '?late=2 200']);
});

test('a form’s draft, once discarded or sent, is not looked for again, and the notice says what was done with it', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  await registerAs(page, unique('told'));
  await joinUnit(lead.page.request, page.request);
  const me = (await (await page.request.get('/api/me')).json()).user;
  const H = { 'x-vantage-client': '1' };
  const drafted = async (who: Page, body: object) => {
    const made = await who.request.post('/api/drafts/forms', { headers: H, data: body });
    expect(made.ok(), await made.text()).toBeTruthy();
    return (await made.json() as { id: string }).id;
  };
  /** Every notice shown from now on, and every read of the draft: a notice can be replaced before anyone could read it. */
  const watch = async (who: Page, id: string) => {
    const reads: number[] = [];
    // A page with two forms that take a draft reads it twice as it opens: only what is read once it has settled counts.
    await who.waitForLoadState('networkidle');
    // A read that comes late is waited for by this, and not by asking for the state above again (fixtures.ts).
    const quiet = network(who);
    who.on('response', (r) => { if (r.request().method() === 'GET' && r.url().endsWith(`/api/drafts/forms/${id}`)) reads.push(r.status()); });
    await who.evaluate(() => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver((changes) => {
        for (const c of changes) for (const n of c.addedNodes) if (n instanceof HTMLElement && n.matches('[role]')) said.push(n.innerText.trim());
      }).observe(document.querySelector('[data-toasts]')!, { childList: true });
    });
    return async () => { await quiet(); return { reads, said: await who.evaluate(() => (window as unknown as { said: string[] }).said) }; };
  };

  for (const [press, said] of [['Discard draft', 'Draft discarded.'], ['Add goal', 'Goal added.']] as const) {
    const id = await drafted(page, { kind: 'goal', payload: { title: unique('Close every aged ULO '), target: 5, unit: 'documents' } });
    await page.goto(`/goals?draft=${id}`);
    const form = page.getByRole('dialog', { name: 'New goal' });
    await expect(form.getByLabel('Goal')).toHaveValue(/Close every aged ULO/);
    const told = await watch(page, id);
    await form.getByRole('button', { name: press }).click();
    if (press === 'Discard draft') await page.getByRole('dialog', { name: 'Discard this draft?' }).getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(page).not.toHaveURL(/draft=/);
    expect(await told(), press).toEqual({ reads: [], said: [said] });
  }

  const id = await drafted(lead.page, { kind: 'personnel_change', subject_id: me.id, unit_id: 'G8', payload: { changes: { billet: 'Budget Analyst', reason: 'Took over the desk' } } });
  await lead.page.goto(`/team/${me.id}?draft=${id}`);
  const form = lead.page.getByRole('dialog').filter({ hasText: 'Discard draft' });
  await expect(form).toBeVisible();
  const told = await watch(lead.page, id);
  await form.getByRole('button', { name: 'Discard draft' }).click();
  await lead.page.getByRole('dialog', { name: 'Discard this draft?' }).getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(await told(), 'a drafted billet change').toEqual({ reads: [], said: ['Draft discarded.'] });
  await lead.context.close();
});

test('a draft read in Drafts, and a drafted billet change, are not discarded over a version saved in another window', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  await registerAs(page, unique('dsc2'));
  await joinUnit(lead.page.request, page.request);
  const me = (await (await page.request.get('/api/me')).json()).user;
  const H = { 'x-vantage-client': '1' };
  const draftOf = async (reason: string) => {
    const made = await lead.page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'personnel_change', subject_id: me.id, unit_id: 'G8', payload: { changes: { billet: 'Budget Analyst', reason } } } });
    expect(made.ok(), await made.text()).toBeTruthy();
    return await made.json() as { id: string; version: number };
  };
  const saveElsewhere = async (d: { id: string; version: number }) => {
    const saved = await lead.page.request.put(`/api/drafts/forms/${d.id}`, { headers: H, data: { payload: { changes: { billet: 'Budget Analyst', reason: 'Written on the other device' } }, version: d.version } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  };
  const confirm = () => lead.page.getByRole('dialog', { name: 'Discard this draft?' }).getByRole('button', { name: 'Discard', exact: true }).click();

  const read = await draftOf('PCS orders');
  await lead.page.goto(`/record/drafts?read=${read.id}`);
  const panel = lead.page.locator('section[aria-labelledby="saved-form-heading"]');
  await expect(panel).toContainText('PCS orders');
  await saveElsewhere(read);
  await panel.getByRole('button', { name: 'Discard', exact: true }).click();
  await confirm();
  await expect(lead.page.getByText('This draft was saved in another window since you opened it. Read that version before discarding it.').first()).toBeVisible();
  await expect(panel, 'the newer version is what is read now').toContainText('Written on the other device');
  await panel.getByRole('button', { name: 'Discard', exact: true }).click();
  await confirm();
  await toast(lead.page, 'Draft discarded.');
  expect((await lead.page.request.get(`/api/drafts/forms/${read.id}`)).status()).toBe(404);

  const opened = await draftOf('PCS orders');
  await lead.page.goto(`/team/${me.id}?draft=${opened.id}`);
  const form = lead.page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(form.getByLabel('Why (optional)')).toHaveValue('PCS orders');
  await saveElsewhere(opened);
  await form.getByRole('button', { name: 'Discard draft' }).click();
  await confirm();
  await expect(form.getByRole('alert')).toContainText('This draft was saved again in another window since you opened it.');
  await form.getByRole('button', { name: 'Load the newer version' }).click();
  await expect(form.getByLabel('Why (optional)')).toHaveValue('Written on the other device');
  await form.getByRole('button', { name: 'Discard draft' }).click();
  await confirm();
  await toast(lead.page, 'Draft discarded.');
  expect((await lead.page.request.get(`/api/drafts/forms/${opened.id}`)).status()).toBe(404);
  await lead.context.close();
});

test('closing an edit with changes nobody saved asks first, by Escape or by a tap outside, and an edit nobody changed just closes', async ({ page }) => {
  test.setTimeout(90_000);
  await registerAs(page, unique('edit'));
  const H = { 'x-vantage-client': '1' };
  const title = `Close every aged ULO before FY close ${unique('g')}`;
  const made = await page.request.post('/api/records/goals', { headers: H, data: { title, metric: 'manual' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const goal = await made.json() as { id: string; version: number };
  await page.goto('/goals');
  const open = page.locator('article').filter({ hasText: title }).getByRole('button', { name: 'Edit', exact: true });
  const form = page.getByRole('dialog', { name: 'Edit goal' });
  const leave = page.getByRole('dialog', { name: 'Keep what you wrote?' });
  // Any dialog at all: the form behind an open question is hidden from its role, so its own count would not show one.
  const dialogs = page.getByRole('dialog');

  await open.click();
  await expect(form.getByLabel('Goal')).toHaveValue(title);
  await page.keyboard.press('Escape');
  await expect(dialogs, 'nothing was typed, so nothing is asked').toHaveCount(0);

  await open.click();
  await form.getByLabel('Goal').fill(`${title}, and brief it`);
  await page.keyboard.press('Escape');
  await expect(leave).toContainText('Your changes to this goal are not saved. Discard them and they will be lost.');
  // The goal is already in the record: there is no draft to keep it as.
  await expect(leave.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  expect(await axe(page), 'the leave check on an edit').toEqual([]);
  await leave.getByRole('button', { name: 'Keep editing' }).click();
  await expect(leave).toHaveCount(0);
  await expect(form.getByLabel('Goal')).toHaveValue(`${title}, and brief it`);
  await expect(form.getByLabel('Goal'), 'back where they were typing').toBeFocused();

  // The dim strip above the form on a phone is the easy one to touch by mistake.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.mouse.click(195, 12);
  await expect(leave).toBeVisible();
  await noSidewaysScroll(page, 'the leave check on a phone');
  await leave.getByRole('button', { name: 'Discard changes' }).click();
  await expect(dialogs).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 3, name: title, exact: true }), 'the goal is as it was').toBeVisible();

  // Someone saved it meanwhile. Once the newest copy is loaded, the form holds what is in the record and closes unasked.
  await open.click();
  await form.getByLabel('Goal').fill(`${title}, by hand`);
  const newer = await page.request.put(`/api/records/goals/${goal.id}`, { headers: H, data: { title: `${title}, by the 15th`, version: goal.version } });
  expect(newer.ok(), await newer.text()).toBeTruthy();
  await form.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('dialog', { name: 'This record changed while you were editing' }).getByRole('button', { name: 'Load the newest copy' }).click();
  await expect(form.getByLabel('Goal')).toHaveValue(`${title}, by the 15th`);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialogs, 'nothing on the form is unsaved').toHaveCount(0);

  await page.reload();
  await open.click();
  await form.getByLabel('Goal').fill(`${title}, saved`);
  await form.getByRole('button', { name: 'Save changes' }).click();
  await toast(page, 'Goal updated.');
  await expect(dialogs, 'a saved form has nothing to ask about').toHaveCount(0);
});

test('the newest copy loaded after a record changed elsewhere fills every field with what the record holds, and that is what is saved', async ({ page }) => {
  await registerAs(page, unique('newest'));
  const H = { 'x-vantage-client': '1' };
  const title = unique('Synthetic task changed elsewhere ');
  const made = await page.request.post('/api/records/tasks', { headers: H, data: { title } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const task = await made.json();
  await page.goto('/work/tasks');
  await page.getByRole('button', { name: `Edit ${title}` }).click();
  const form = page.getByRole('dialog', { name: 'Edit task' });
  // The record holds no notes and no due date. Both are typed, and the task is renamed in another window meanwhile.
  await form.getByLabel(/^Notes/).fill('Typed before the newest copy was loaded.');
  await form.getByLabel(/^Due/).fill('2026-12-31');
  const newer = await page.request.put(`/api/records/tasks/${task.id}`, { headers: H, data: { title: `${title}, renamed`, version: task.version } });
  expect(newer.ok(), await newer.text()).toBeTruthy();
  await form.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('dialog', { name: 'This record changed while you were editing' }).getByRole('button', { name: 'Load the newest copy' }).click();
  await expect(form.getByLabel('Title')).toHaveValue(`${title}, renamed`);
  await expect(form.getByLabel(/^Notes/), 'a field the record holds nothing for is empty, not left as it was typed').toHaveValue('');
  await expect(form.getByLabel(/^Due/)).toHaveValue('');

  // Typed again and saved, the record holds what the form showed.
  await form.getByLabel(/^Notes/).fill('Typed after.');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toBeHidden();
  const stored = await (await page.request.get(`/api/records/tasks/${task.id}`)).json();
  expect({ title: stored.title, notes: stored.notes, due_date: stored.due_date }).toEqual({ title: `${title}, renamed`, notes: 'Typed after.', due_date: null });
});

test('a new record with no drafts of its kind asks before it is let go, and says it will be lost', async ({ page }) => {
  await registerAs(page, unique('nodr'));
  await page.goto('/record/activities?period=all');
  await page.getByRole('button', { name: 'New activity' }).first().click();
  const form = page.getByRole('dialog', { name: 'New activity' });
  const title = form.getByRole('textbox', { name: 'Title' });
  await title.fill('Reconciled the GTCC report');
  await form.getByRole('button', { name: 'Cancel' }).click();
  const leave = page.getByRole('dialog', { name: 'Keep what you wrote?' });
  await expect(leave).toContainText('This activity is not saved anywhere yet. Discard your changes and they will be lost.');
  await expect(leave.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  await leave.getByRole('button', { name: 'Keep editing' }).click();
  await expect(title).toHaveValue('Reconciled the GTCC report');
  await page.keyboard.press('Escape');
  await leave.getByRole('button', { name: 'Discard changes' }).click();
  await expect(form).toHaveCount(0);
});

test('a draft refused from the question before leaving says why at its field, with the question gone', async ({ page }) => {
  await registerAs(page, unique('refuseddraft'));
  await page.goto('/goals');
  await page.getByRole('button', { name: 'New goal' }).first().click();
  const goal = page.getByRole('dialog', { name: 'New goal' }).getByLabel('Goal');
  const long = 'a'.repeat(8001);
  await goal.fill(long);
  await page.keyboard.press('Escape');
  const leave = page.getByRole('dialog', { name: 'Keep what you wrote?' });
  await leave.getByRole('button', { name: 'Save draft' }).click();
  await expect(leave, 'the reason is behind the question').toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: 'Too long to keep.' })).toBeVisible();
  await expect(goal).toBeFocused();
  await expect(goal).toHaveValue(long);
});

test('a drafted billet change refused from the question before leaving says why at its field, with the question gone', async ({ page, browser }) => {
  const lead = await leader(browser);
  await registerAs(page, unique('refusedbillet'));
  await joinUnit(lead.page.request, page.request);
  const me = (await (await page.request.get('/api/me')).json()).user;
  await lead.page.goto(`/team/${me.id}`);
  await lead.page.getByRole('button', { name: /’s assignment in G8$/ }).click();
  const dialog = lead.page.getByRole('dialog', { name: /billet and assignment/ });
  const billet = dialog.getByLabel('Billet', { exact: true });
  await billet.fill('Budget Analyst');
  await lead.page.route('**/api/drafts/forms', (route) => route.fulfill({ status: 400, json: { error: 'billet: Name another.', code: 'validation', fieldErrors: { billet: 'Name another.' } } }));
  await lead.page.keyboard.press('Escape');
  const leave = lead.page.getByRole('dialog', { name: 'Keep what you wrote?' });
  await leave.getByRole('button', { name: 'Save draft' }).click();
  await expect(leave, 'the reason is behind the question').toHaveCount(0);
  await expect(dialog.getByRole('alert').filter({ hasText: 'Name another.' })).toBeVisible();
  await expect(billet).toHaveValue('Budget Analyst');
  await lead.context.close();
});

test('the list reading itself again behind an open activity form leaves what was typed, new or edited', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await registerAs(page, unique('back'));
  const H = { 'x-vantage-client': '1' };
  const add = async (title: string) => {
    const made = await page.request.post('/api/records/activities', { headers: H, data: { title, date: instanceDay(1) } });
    expect(made.ok(), await made.text()).toBeTruthy();
  };
  /** Away for longer than a list stays fresh, and back: the page reads its list again, and shows what was added meanwhile. */
  const comeBackTo = async (title: string) => {
    await add(title);
    await page.clock.fastForward(31_000);
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await expect(page.locator('tr').filter({ hasText: title }), 'the list was read again').toHaveCount(1);
  };
  const first = `Reconciled the GTCC report ${unique('a')}`;
  await add(first);
  await page.goto('/record/activities?period=all');
  const row = page.locator('tr').filter({ hasText: first });
  await expect(row).toBeVisible();

  await page.getByRole('button', { name: 'New activity' }).first().click();
  const form = page.getByRole('dialog', { name: 'New activity' });
  await form.getByRole('textbox', { name: 'Title' }).fill('Cleared the oldest UMT');
  await comeBackTo(`Briefed the aged ULO list ${unique('b')}`);
  await expect(form.getByRole('textbox', { name: 'Title' }), 'what was typed in a new activity').toHaveValue('Cleared the oldest UMT');
  // It still counts as unsaved, so closing asks.
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog', { name: 'Keep what you wrote?' }).getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit activity' });
  await edit.getByRole('textbox', { name: 'Title' }).fill(`${first}, and briefed it`);
  await comeBackTo(`Closed the month in the ledger ${unique('c')}`);
  await expect(edit.getByRole('textbox', { name: 'Title' }), 'what was changed in an edit').toHaveValue(`${first}, and briefed it`);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await toast(page, 'Activity updated.');
  await expect(page.locator('tr').filter({ hasText: `${first}, and briefed it` })).toHaveCount(1);
});

test('an entry from work shows what was recorded on the document since, and leaves the words being typed', async ({ page }) => {
  await page.clock.install();
  await registerAs(page, unique('fromwork'));
  const H = { 'x-vantage-client': '1' };
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: 'Synthetic aged obligation', reference: unique('DRAFT-') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  const find = async (text: string) => expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text } })).ok()).toBeTruthy();
  const prepare = page.getByRole('button', { name: 'Prepare a private draft from my work' });
  await find('The line was paid twice.');
  await page.goto(`/work/items/${id}`);
  await prepare.click();
  await toast(page, 'A private draft is ready in your Record.');

  await find('The second payment was recovered.');
  await page.goto(`/work/items/${id}`);
  await prepare.click();
  await toast(page, 'Its facts now have what you recorded since.');
  await expect(page.getByText('Finding: The second payment was recovered.')).toBeVisible();

  const wording = page.getByLabel('Wording');
  await wording.fill('Found and recovered a double payment.');
  await find('The vendor confirmed it.');
  // Away for longer than the list stays fresh, and back.
  await page.clock.fastForward(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Finding: The vendor confirmed it.')).toBeVisible();
  await expect(wording).toHaveValue('Found and recovered a double payment.');

  // Asked for again in another window, the draft is stored anew with its later facts. Nobody's words changed.
  const backTo = async (text: string) => {
    await page.clock.fastForward(31_000);
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText(text)).toBeVisible();
  };
  await find('The refund posted.');
  const again = await page.request.post('/api/record/drafts/from-work', { headers: H, data: { work_item_id: id } });
  expect((await again.json()).updated, 'the draft has a new version').toBe(true);
  await backTo('Finding: The refund posted.');
  await expect(wording, 'what is being typed stays').toHaveValue('Found and recovered a double payment.');
  // The server keeps no space at the end of a title, so one typed here is nobody's change: a new title from another
  // window takes its place, and is not written over by the next save.
  const title = page.getByLabel('Title');
  const save = page.getByRole('button', { name: 'Save draft' });
  await title.fill('Recovered a double payment ');
  await save.click();
  await toast(page, 'Saved.');
  await expect(title).toHaveValue('Recovered a double payment ');
  const [named] = await (await page.request.get('/api/record/drafts', { headers: H })).json() as { id: string; title: string; version: number }[];
  expect(named.title).toBe('Recovered a double payment');
  const renamed = await page.request.put(`/api/record/drafts/${named.id}`, { headers: H, data: { title: 'Refund recovered', version: named.version } });
  expect(renamed.ok(), await renamed.text()).toBeTruthy();
  await find('The refund was matched.');
  await backTo('Finding: The refund was matched.');
  await expect(title).toHaveValue('Refund recovered');
  await expect(save, 'nothing here is unsaved').toBeDisabled();

  // Worded by hand in another window meanwhile: saving here is refused, and what was typed here is still on the page.
  await wording.fill('Found and recovered a double payment, and closed it.');
  const [now] = await (await page.request.get('/api/record/drafts', { headers: H })).json() as { id: string; version: number }[];
  const elsewhere = await page.request.put(`/api/record/drafts/${now.id}`, { headers: H, data: { wording: 'Recovered a double payment of the May invoice.', version: now.version } });
  expect(elsewhere.ok(), await elsewhere.text()).toBeTruthy();
  await find('The line is closed.');
  await backTo('Finding: The line is closed.');
  await expect(wording, 'nor does another window take it').toHaveValue('Found and recovered a double payment, and closed it.');
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This draft changed in another window.' })).toBeVisible();
  await expect(wording).toHaveValue('Found and recovered a double payment, and closed it.');
  // Put back as it was before, there is nothing of this window's to lose: the newest wording shows, and is kept.
  await wording.fill('Found and recovered a double payment.');
  await expect(wording).toHaveValue('Recovered a double payment of the May invoice.');
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await toast(page, 'Kept in your record as a private entry.');
});

test('an entry from work worded longer than the record holds says so at the wording, and keeps every word', async ({ page }) => {
  await registerAs(page, unique('longwords'));
  const H = { 'x-vantage-client': '1' };
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: 'Synthetic aged obligation', reference: unique('DRAFT-') } });
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'The line was paid twice.' } })).ok()).toBeTruthy();
  await page.goto(`/work/items/${id}`);
  await page.getByRole('button', { name: 'Prepare a private draft from my work' }).click();
  const wording = page.getByRole('textbox', { name: 'Wording' });
  const long = `${'Recovered a double payment. '.repeat(75)}Then closed it.`;
  await wording.fill(long);
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'An entry in your record holds 2,000 characters, and this wording has 2,115.' })).toBeVisible();
  await expect(wording).toBeFocused();
  await expect(wording).toHaveValue(long);
  await wording.fill('Recovered a double payment, then closed it.');
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await toast(page, 'Kept in your record as a private entry.');
});

test('a new title for an entry from work leaves its wording a suggestion, which goes on following the document', async ({ page }) => {
  await registerAs(page, unique('newtitle'));
  const H = { 'x-vantage-client': '1' };
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: 'Synthetic aged obligation', reference: unique('DRAFT-') } });
  const { id } = await made.json();
  const enter = async (data: Record<string, string>) => { const res = await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data }); expect(res.ok(), await res.text()).toBeTruthy(); };
  await enter({ kind: 'finding', text: 'The line was paid twice.' });
  await page.goto(`/work/items/${id}`);
  await page.getByRole('button', { name: 'Prepare a private draft from my work' }).click();
  const wording = page.getByRole('textbox', { name: 'Wording' });
  await expect(wording).toHaveValue(/researched/);
  // Read again after one more entry, the page shows a suggestion nobody has stored; then the document moves on once more.
  await enter({ kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'Synthetic report line cleared' });
  await page.reload();
  await expect(wording).toHaveValue(/verified the outcome/);
  await enter({ kind: 'action_submitted', step: 'submit_modification', reference: 'P00002' });

  await page.getByRole('textbox', { name: 'Title' }).fill('Recovered a double payment');
  const save = page.getByRole('button', { name: 'Save draft' });
  await save.click();
  await toast(page, 'Saved.');
  await expect(wording, 'nobody worded it, so it says what was recorded since').toHaveValue(/submitted the required actions/);
  await expect(save).toBeDisabled();
  const [draft] = await (await page.request.get('/api/record/drafts', { headers: H })).json() as Array<{ title: string; wording_source: string }>;
  expect(draft).toMatchObject({ title: 'Recovered a double payment', wording_source: 'template' });
});

test('an entry from work can be typed in again right after Save draft, and saved again', async ({ page }) => {
  await registerAs(page, unique('keeptyping'));
  const H = { 'x-vantage-client': '1' };
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: 'Synthetic aged obligation', reference: unique('DRAFT-') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'The line was paid twice.' } })).ok()).toBeTruthy();
  await page.goto(`/work/items/${id}`);
  await page.getByRole('button', { name: 'Prepare a private draft from my work' }).click();
  const wording = page.getByLabel('Wording');
  await wording.fill('Found a double payment.');

  // On a slow network the list comes back after they have gone on typing.
  let arrive = () => {};
  const slow = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route('**/api/record/drafts', async (route) => { await slow; await route.continue(); });
  const save = page.getByRole('button', { name: 'Save draft' });
  await save.click();
  await toast(page, 'Saved.');
  await expect(save, 'what is saved is not waiting to be, whatever the list still says').toBeDisabled();
  await wording.fill('Found a double payment and recovered it.');
  const listed = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/record/drafts' && r.request().method() === 'GET');
  arrive();
  await listed;
  await expect(wording).toHaveValue('Found a double payment and recovered it.');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT');
  await save.click();
  expect((await saved).status(), 'nobody else changed it').toBe(200);
  await expect(save, 'and it is saved').toBeDisabled();

  // Asked for again in another window moments ago, it has a version this page has not read. The refusal reads it, and the
  // same press then saves: a reload would have cost them what they typed.
  await wording.fill('Found a double payment, recovered it and closed the line.');
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'The refund posted.' } })).ok()).toBeTruthy();
  expect((await (await page.request.post('/api/record/drafts/from-work', { headers: H, data: { work_item_id: id } })).json()).updated).toBe(true);
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'This draft changed in another window.' })).toBeVisible();
  await expect(page.getByText('Finding: The refund posted.')).toBeVisible();
  await expect(wording).toHaveValue('Found a double payment, recovered it and closed the line.');
  await save.click();
  await expect(save, 'the next press saves it').toBeDisabled();
});

test('an entry from work that was saved without the answer arriving can be typed in and saved again', async ({ page }) => {
  await registerAs(page, unique('lostanswer'));
  const H = { 'x-vantage-client': '1' };
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: 'Synthetic aged obligation', reference: unique('DRAFT-') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'The line was paid twice.' } })).ok()).toBeTruthy();
  await page.goto(`/work/items/${id}`);
  await page.getByRole('button', { name: 'Prepare a private draft from my work' }).click();
  const wording = page.getByLabel('Wording');
  const save = page.getByRole('button', { name: 'Save draft' });
  // The server stores it, and the connection goes before its answer is here.
  const loseTheAnswer = () => page.route('**/api/record/drafts/*', async (route) => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
  const answered = () => page.waitForResponse((r) => r.request().method() === 'PUT').then((r) => r.status());

  // The connection is back at once: the page reads what was stored, and the next press saves.
  // The server keeps the title without the space it ends in here, and it is this window's own all the same.
  const title = page.getByLabel('Title');
  await loseTheAnswer();
  await title.fill('Recovered a double ');
  await wording.fill('Found a double payment.');
  const read = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/record/drafts' && r.request().method() === 'GET');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await read;
  await title.fill('Recovered a double payment ');
  await wording.fill('Found a double payment and recovered it.');
  let status = answered();
  await save.click();
  expect(await status).toBe(200);
  await expect(save, 'a space at the end of the title is nothing unsaved').toBeDisabled();

  // It is not back until later: the first press is refused, reads what was stored, and the next one saves.
  await loseTheAnswer();
  await page.route('**/api/record/drafts', (route) => route.abort('connectionreset'));
  await wording.fill('Found a double payment, recovered it and closed the line.');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await page.unroute('**/api/record/drafts');
  await wording.fill('Found a double payment, recovered it, closed the line and told the vendor.');
  const reread = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/record/drafts' && r.request().method() === 'GET');
  await save.click();
  await reread;
  await expect(wording, 'what was typed since is still there').toHaveValue('Found a double payment, recovered it, closed the line and told the vendor.');
  status = answered();
  await save.click();
  expect(await status, 'the words the server has are this window’s own').toBe(200);
  await expect(save).toBeDisabled();
  const [kept] = await (await page.request.get('/api/record/drafts', { headers: H })).json() as { wording: string }[];
  expect(kept.wording).toBe('Found a double payment, recovered it, closed the line and told the vendor.');
});

test('opening another draft in the list asks first when the one being worded has changes nobody saved', async ({ page }) => {
  await registerAs(page, unique('twodrafts'));
  const H = { 'x-vantage-client': '1' };
  const titles = [unique('Synthetic double payment '), unique('Synthetic aged obligation ')];
  for (const title of titles) {
    const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const { id } = await made.json();
    expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: `Read the file of ${title}.` } })).ok()).toBeTruthy();
    expect((await page.request.post('/api/record/drafts/from-work', { headers: H, data: { work_item_id: id } })).ok()).toBeTruthy();
  }
  await page.goto('/record/drafts');
  const row = (i: number) => page.getByRole('button', { name: titles[i], exact: true });
  const title = page.getByLabel('Title', { exact: true });
  const wording = page.getByLabel('Wording');
  const asked = page.getByRole('dialog', { name: 'Keep what you wrote?' });

  // Nothing typed, one press goes from one to the other.
  await row(0).click();
  await expect(title).toHaveValue(titles[0]);
  await row(1).click();
  await expect(title).toHaveValue(titles[1]);
  await row(0).click();
  await expect(title).toHaveValue(titles[0]);

  await wording.fill('Found a double payment and recovered it.');
  await row(1).click();
  await expect(asked, 'the words are not let go of without asking').toBeVisible();
  await asked.getByRole('button', { name: 'Keep editing' }).click();
  await expect(asked).toHaveCount(0);
  await expect(title).toHaveValue(titles[0]);
  await expect(wording).toHaveValue('Found a double payment and recovered it.');
  // The draft already open is nowhere else to go.
  await row(0).click();
  await expect(asked).toHaveCount(0);

  await row(1).click();
  await asked.getByRole('button', { name: 'Save draft' }).click();
  await expect(title, 'saved, the one asked for opens').toHaveValue(titles[1]);
  await expect(page.getByRole('heading', { name: 'Entry from your work' }), 'and is where the keyboard goes on from').toBeFocused();
  await wording.fill('Words to let go of.');
  await row(0).click();
  await asked.getByRole('button', { name: 'Discard changes' }).click();
  await expect(title).toHaveValue(titles[0]);
  await expect(wording).toHaveValue('Found a double payment and recovered it.');
  await row(1).click();
  await expect(title).toHaveValue(titles[1]);
  await expect(wording).not.toHaveValue('Words to let go of.');

  // Kept over a poor connection, the words are saved and only the keeping fails: there is nothing left to ask about.
  await wording.fill('Researched it and asked for the documents.');
  await page.route('**/api/record/drafts/*/save', (route) => route.fulfill({ status: 503, json: { error: 'The server is busy.' } }), { times: 1 });
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The server is busy.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await row(0).click();
  await expect(title).toHaveValue(titles[0]);
  await row(1).click();
  await expect(wording).toHaveValue('Researched it and asked for the documents.');
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await toast(page, 'Kept in your record as a private entry.');
});

test('opening a draft that is finished on another page asks first when the entry being worded has changes nobody saved', async ({ page, context }) => {
  await registerAs(page, unique('draftaway'));
  const H = { 'x-vantage-client': '1' };
  const entry = unique('Synthetic double payment ');
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: entry } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'Found a double payment.' } })).ok()).toBeTruthy();
  expect((await page.request.post('/api/record/drafts/from-work', { headers: H, data: { work_item_id: id } })).ok()).toBeTruthy();
  const goal = unique('Close every aged ULO ');
  const saved = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'goal', payload: { title: goal } } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const goalAddress = new RegExp(`/goals\\?draft=${(await saved.json()).id}$`);

  await page.goto('/record/drafts');
  const goalRow = page.getByRole('link', { name: goal });
  const wording = page.getByLabel('Wording');
  const asked = page.getByRole('dialog', { name: 'Keep what you wrote?' });
  const form = page.getByRole('dialog', { name: 'New goal' });
  const openEntry = () => page.getByRole('button', { name: entry, exact: true }).click();
  await openEntry();
  await wording.fill('Found a double payment and recovered it.');

  await goalRow.click();
  await expect(asked, 'the words are not let go of without asking').toBeVisible();
  await asked.getByRole('button', { name: 'Keep editing' }).click();
  await expect(asked).toHaveCount(0);
  await expect(page).toHaveURL(/\/record\/drafts\?open=/);
  await expect(wording).toHaveValue('Found a double payment and recovered it.');

  // A new tab takes nothing away from this one, so it opens as any link does.
  const tab = context.waitForEvent('page');
  await goalRow.click({ modifiers: ['ControlOrMeta'] });
  await (await tab).close();
  await expect(asked).toHaveCount(0);
  await expect(wording).toHaveValue('Found a double payment and recovered it.');

  // Saved, the words are there on the way back.
  await goalRow.click();
  await asked.getByRole('button', { name: 'Save draft' }).click();
  await expect(form.getByLabel('Goal')).toHaveValue(goal);
  await page.goto('/record/drafts');
  await openEntry();
  await expect(wording).toHaveValue('Found a double payment and recovered it.');

  await wording.fill('Words to let go of.');
  await goalRow.click();
  await asked.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page).toHaveURL(goalAddress);
  await expect(form.getByLabel('Goal')).toHaveValue(goal);
  await page.goto('/record/drafts');
  await openEntry();
  await expect(wording).toHaveValue('Found a double payment and recovered it.');

  // Nothing typed, one press opens it.
  await goalRow.click();
  await expect(form.getByLabel('Goal')).toHaveValue(goal);
});

test('Open the work, beside an entry being worded, asks first when the words are not saved', async ({ page }) => {
  await registerAs(page, unique('draftwork'));
  const H = { 'x-vantage-client': '1' };
  const entry = unique('Synthetic double payment ');
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: entry } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'Found a double payment.' } })).ok()).toBeTruthy();
  expect((await page.request.post('/api/record/drafts/from-work', { headers: H, data: { work_item_id: id } })).ok()).toBeTruthy();
  await page.goto('/record/drafts');
  await page.getByRole('button', { name: entry, exact: true }).click();
  const wording = page.getByLabel('Wording');
  const work = page.getByRole('link', { name: 'Open the work' });
  const asked = page.getByRole('dialog', { name: 'Keep what you wrote?' });
  await wording.fill('Found a double payment and recovered it.');

  await work.click();
  await expect(asked, 'the words are not let go of without asking').toBeVisible();
  await asked.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page).toHaveURL(/\/record\/drafts\?open=/);
  await expect(wording).toHaveValue('Found a double payment and recovered it.');

  await work.click();
  await asked.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(new RegExp(`/work/items/${id}$`));
  await page.goBack();
  await expect(wording).toHaveValue('Found a double payment and recovered it.');

  // Nothing typed, one press opens it.
  await work.click();
  await expect(page).toHaveURL(new RegExp(`/work/items/${id}$`));
});

test('an entry being worded keeps its words when the page is left by the menu, and does not take another window’s place', async ({ page }) => {
  await registerAs(page, unique('draftmenu'));
  const H = { 'x-vantage-client': '1' };
  const entry = unique('Synthetic double payment ');
  const made = await page.request.post('/api/work/items', { headers: H, data: { visibility: 'private', title: entry } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'finding', text: 'Found a double payment.' } })).ok()).toBeTruthy();
  expect((await page.request.post('/api/record/drafts/from-work', { headers: H, data: { work_item_id: id } })).ok()).toBeTruthy();
  const menu = page.getByRole('navigation', { name: 'Primary' });
  const wording = page.getByLabel('Wording');
  const save = page.getByRole('button', { name: 'Save draft' });
  const lookAway = async (meanwhile?: () => Promise<void>) => {
    await menu.getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await meanwhile?.();
    await page.goBack();
  };
  /** Worded by hand in another window, over whatever is stored. */
  const wordElsewhere = async (words: string) => {
    const [now] = await (await page.request.get('/api/record/drafts', { headers: H })).json() as { id: string; version: number }[];
    const res = await page.request.put(`/api/record/drafts/${now.id}`, { headers: H, data: { wording: words, version: now.version } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await page.goto('/record/drafts');
  await page.getByRole('button', { name: entry, exact: true }).click();
  await wording.fill('Found a double payment and recovered it.');
  await lookAway();
  await expect(wording).toHaveValue('Found a double payment and recovered it.');
  await expect(save).toBeEnabled();
  await save.click();
  await toast(page, 'Saved.');
  await expect(save).toBeDisabled();

  // Worded in another window meanwhile, the words typed here are still here, and saving them over the other window's is refused.
  await wording.fill('Recovered a double payment, and closed the line.');
  await lookAway(() => wordElsewhere('Recovered it in June.'));
  await expect(wording).toHaveValue('Recovered a double payment, and closed the line.');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'This draft changed in another window.' })).toBeVisible();
  await expect(wording).toHaveValue('Recovered a double payment, and closed the line.');

  // Let go of when asked, they do not come back.
  await page.getByRole('link', { name: 'Open the work' }).click();
  await page.getByRole('dialog', { name: 'Keep what you wrote?' }).getByRole('button', { name: 'Discard changes' }).click();
  await expect(page).toHaveURL(new RegExp(`/work/items/${id}$`));
  await page.goBack();
  await expect(wording).toHaveValue('Recovered it in June.');
  await expect(save).toBeDisabled();

  // Worded and kept in the record from another window meanwhile, saving is refused, and what is read here from then on is
  // what was kept, not the words typed here.
  const title = page.getByLabel('Title', { exact: true });
  await title.fill(`${entry} recovered`);
  await wording.fill('Recovered a double payment in July.');
  await lookAway(async () => {
    await wordElsewhere('Recovered it in June, and closed the line.');
    const [{ id: draft }] = await (await page.request.get('/api/record/drafts', { headers: H })).json() as { id: string }[];
    const kept = await page.request.post(`/api/record/drafts/${draft}/save`, { headers: H });
    expect(kept.ok(), await kept.text()).toBeTruthy();
  });
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'This draft is already in your record.' })).toBeVisible();
  const reads = async () => {
    await expect(page.getByRole('note').filter({ hasText: 'this draft is what was kept' })).toBeVisible();
    await expect(wording).toHaveValue('Recovered it in June, and closed the line.');
    await expect(title).toHaveValue(entry);
  };
  await reads();
  await lookAway();
  await reads();
});

test('an entry someone saved meanwhile shows its newest version once a one-press tag is refused, and the next press tags it', async ({ page }) => {
  await registerAs(page, unique('tagr'));
  const H = { 'x-vantage-client': '1' };
  const title = `Led a working party of 8 Marines ${unique('t')}`;
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title, date: instanceDay() } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const entry = await made.json() as { id: string; version: number };
  await page.goto('/records');
  const row = page.getByRole('row').filter({ hasText: title });
  const tag = row.getByRole('button', { name: /^Tag “/ });
  await expect(tag).toBeVisible();
  const newer = await page.request.put(`/api/records/activities/${entry.id}`, { headers: H, data: { title: `${title}, all four`, version: entry.version } });
  expect(newer.ok(), await newer.text()).toBeTruthy();
  await tag.click();
  await expect(row, 'the list holds the newest version').toContainText(`${title}, all four`);
  await tag.click();
  await expect(page.getByRole('status').filter({ hasText: /^Tagged / }).first()).toBeVisible();
  await expect(tag).toHaveCount(0);
});

test('a record someone saved meanwhile shows its newest version in the list once the edit is refused, and the next edit saves', async ({ page }) => {
  await registerAs(page, unique('newr'));
  const H = { 'x-vantage-client': '1' };
  const title = `Close every aged ULO before FY close ${unique('g')}`;
  const made = await page.request.post('/api/records/goals', { headers: H, data: { title, metric: 'manual' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const goal = await made.json() as { id: string; version: number };
  await page.goto('/goals');
  const open = page.locator('article').filter({ hasText: title }).getByRole('button', { name: 'Edit', exact: true });
  const form = page.getByRole('dialog', { name: 'Edit goal' });
  const changed = page.getByRole('dialog', { name: 'This record changed while you were editing' });
  await open.click();
  await form.getByLabel('Goal').fill(`${title}, by hand`);
  const newer = await page.request.put(`/api/records/goals/${goal.id}`, { headers: H, data: { title: `${title}, by the 15th`, version: goal.version } });
  expect(newer.ok(), await newer.text()).toBeTruthy();
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(changed).toBeVisible();
  // The list behind the question is read again; what was typed is still there to overwrite with, or to go back to.
  await expect(page.locator('article').filter({ hasText: `${title}, by the 15th` }), 'the list holds the newest version').toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(changed).toHaveCount(0);
  await expect(form.getByLabel('Goal'), 'what was typed').toHaveValue(`${title}, by hand`);
  await form.getByRole('button', { name: 'Save changes' }).click();
  await changed.getByRole('button', { name: 'Load the newest copy' }).click();
  await expect(form.getByLabel('Goal')).toHaveValue(`${title}, by the 15th`);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // No reload: the next edit starts from the newest version, so it is not asked about the same change again.
  await open.click();
  await expect(form.getByLabel('Goal')).toHaveValue(`${title}, by the 15th`);
  await form.getByLabel('Goal').fill(`${title}, saved`);
  await form.getByRole('button', { name: 'Save changes' }).click();
  await toast(page, 'Goal updated.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a counseling saved before its next step was refused closes without asking about what was saved', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  await registerAs(page, unique('step'));
  await joinUnit(lead.page.request, page.request);
  const me = (await (await page.request.get('/api/me')).json()).user;
  const summary = `Discussed the GTCC delinquency report ${unique('s')}`;
  await lead.page.goto(`/team/${me.id}?tab=counseling`);
  await lead.page.getByRole('button', { name: 'New counseling' }).first().click();
  await lead.page.getByRole('dialog', { name: /New counseling for/ }).getByLabel('Summary').fill(summary);
  await lead.page.getByRole('dialog', { name: /New counseling for/ }).getByRole('button', { name: 'Save draft' }).click();
  await toast(lead.page, 'Draft saved. Only you can see it.');

  await lead.page.route('**/api/records/counselings/*/share', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'You no longer counsel this Marine.' }) }));
  await lead.page.locator('article').filter({ hasText: summary }).getByRole('button', { name: 'Edit', exact: true }).click();
  const form = lead.page.getByRole('dialog', { name: /counseling/i }).filter({ has: lead.page.getByLabel('Goals set') });
  await form.getByLabel('Goals set').fill('Clear the oldest UMT first.');
  await form.getByRole('button', { name: 'Share with Marine' }).click();
  await expect(lead.page.getByText('You no longer counsel this Marine.').first()).toBeVisible();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(lead.page.getByRole('dialog'), 'what was typed is saved, so nothing is asked').toHaveCount(0);
  await lead.context.close();
});

test('a leader’s drafted award recommendation stays theirs; its Marine sees and hears nothing until it is added', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const lead = await leader(browser);
  await registerAs(page, unique('awrd'));
  await joinUnit(lead.page.request, page.request);
  const me = (await (await page.request.get('/api/me')).json()).user;
  const award = `Navy and Marine Corps Achievement Medal ${unique('a')}`;

  await lead.page.goto(`/team/${me.id}`);
  await lead.page.getByRole('button', { name: 'Recommend award' }).click();
  const form = lead.page.getByRole('dialog', { name: /Recommend .* for an award/ });
  await expect(form).toContainText(/Adding it puts it in the record now, and .+ is told\./);
  await form.getByRole('combobox', { name: /^Award/ }).or(form.getByRole('textbox', { name: /^Award/ })).first().fill(award);
  await form.getByRole('button', { name: 'Save draft' }).click();
  await toast(lead.page, 'Saved to Drafts. Only you can see it.');
  const strip = lead.page.getByRole('region', { name: /Your drafts/ });
  await expect(strip).toContainText(award);
  expect(await axe(lead.page), 'their page with a drafted recommendation').toEqual([]);

  const awards = await (await page.request.get('/api/records/awards')).json();
  expect(Array.isArray(awards), JSON.stringify(awards)).toBe(true);
  expect(JSON.stringify(awards)).not.toContain(award);
  await page.goto('/career/awards');
  await expect(page.getByRole('heading', { level: 1, name: 'Awards' })).toBeVisible();
  // The list has loaded, and holds nothing: the award is on no page of it, nor in what the server lists a page at a time.
  await expect(page.getByText('No awards tracked')).toBeVisible();
  await expect(page.getByText(award)).toHaveCount(0);
  const listed = await (await page.request.get('/api/record/lists/awards')).json();
  expect(listed.total, JSON.stringify(listed)).toBe(0);
  const theirs = await (await page.request.get('/api/drafts')).json();
  expect(theirs.items.some((d: { title: string }) => d.title.includes(award))).toBe(false);
  const notices = await (await page.request.get('/api/me/notifications?limit=40')).json();
  expect(JSON.stringify(notices)).not.toContain(award);

  await lead.page.goto('/career/awards');
  const mine = lead.page.getByRole('region', { name: /Your drafts/ });
  await expect(mine).toContainText(award);
  await mine.getByRole('link', { name: new RegExp(`Continue ${award}`) }).click();
  await expect(lead.page).toHaveURL(new RegExp(`/team/${me.id}\\?draft=`));
  const resumed = lead.page.getByRole('dialog', { name: /Recommend .* for an award/ });
  await expect(resumed.getByRole('combobox', { name: /^Award/ }).or(resumed.getByRole('textbox', { name: /^Award/ })).first()).toHaveValue(award);
  await resumed.getByRole('button', { name: 'Add award' }).click();
  await toast(lead.page, 'Award added.');
  await expect(lead.page.getByRole('region', { name: /Your drafts/ })).toHaveCount(0);

  await page.goto('/career/awards');
  await expect(page.getByText(award).first()).toBeVisible();
  await lead.context.close();
});

test('a drafted billet change changes nothing until it is saved, and says what moved since it was drafted', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  await registerAs(page, unique('blt'));
  await joinUnit(lead.page.request, page.request);
  const me = (await (await page.request.get('/api/me')).json()).user;
  const H = { 'x-vantage-client': '1' };

  await lead.page.goto(`/team/${me.id}`);
  await lead.page.getByRole('button', { name: /’s assignment in G8$/ }).click();
  const dialog = lead.page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(dialog).toContainText('Save draft keeps it to you and changes nothing. Save changes their assignment now, and their history records it.');
  await dialog.getByLabel('Billet', { exact: true }).fill('Budget Analyst');
  await dialog.getByLabel('Why (optional)').fill('PCS orders');
  await dialog.getByRole('button', { name: 'Save draft' }).click();
  await toast(lead.page, 'Saved to Drafts. Only you can see it, and nothing changes until you save it.');
  const strip = lead.page.getByRole('region', { name: /Your drafts/ });
  await expect(strip).toContainText('Assignment change: billet');
  const record = async () => (await (await page.request.get(`/api/org/team/${me.id}/personnel`)).json()) as { instances: Array<{ assignments: Array<{ billet: string | null }> }> };
  expect((await record()).instances[0].assignments[0].billet, 'a draft changes nothing').not.toBe('Budget Analyst');

  // Someone else changes the billet meanwhile; the draft says so when it is opened.
  const moved = await lead.page.request.put(`/api/org/units/G8/members/${me.id}`, { headers: H, data: { billet: 'Fiscal Clerk' } });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  await lead.page.reload();
  await lead.page.getByRole('region', { name: /Your drafts/ }).getByRole('button', { name: /^Continue Assignment change/ }).click();
  const resumed = lead.page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(resumed).toContainText('Since you saved this draft, someone changed their billet.');
  await expect(resumed.getByLabel('Billet', { exact: true })).toHaveValue('Budget Analyst');
  await expect(resumed.getByLabel('Why (optional)')).toHaveValue('PCS orders');
  expect(await axe(lead.page), 'a drafted change opened again').toEqual([]);
  await resumed.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(lead.page, /Billet saved/);
  await expect(lead.page.getByRole('region', { name: /Your drafts/ })).toHaveCount(0);
  expect((await record()).instances[0].assignments[0].billet).toBe('Budget Analyst');
  await lead.context.close();
});

test('Drafts and a page with drafts fit a phone', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await registerAs(page, unique('drph'));
  const H = { 'x-vantage-client': '1' };
  const saved = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'task', payload: { title: `Reconcile the GTCC report ${unique('t')}`, priority: 'high' } } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto('/work/tasks');
  await expect(page.getByRole('region', { name: /Your drafts/ })).toBeVisible();
  await noSidewaysScroll(page, 'tasks with a draft');
  expect(await axe(page), 'tasks with a draft, on a phone').toEqual([]);
  await page.goto('/record/drafts');
  await expect(page.getByRole('region', { name: /Waiting on you/ })).toBeVisible();
  await noSidewaysScroll(page, 'the Drafts page');
  expect(await axe(page), 'the Drafts page, on a phone').toEqual([]);

  // A desktop window at four times its size: a goal opened again from its draft can still be read, finished and added.
  const title = `Close every aged ULO ${unique('g')}`;
  const goal = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'goal', payload: { title } } });
  expect(goal.ok(), await goal.text()).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto(`/goals?draft=${(await goal.json()).id}`);
  const form = page.getByRole('dialog', { name: 'New goal' });
  await expect(form.getByLabel('Goal')).toHaveValue(title);
  for (const stop of [form.getByLabel('Goal'), form.getByRole('button', { name: 'Discard draft' }), form.getByRole('button', { name: 'Save draft' }), form.getByRole('button', { name: 'Add goal' })]) {
    await stop.focus();
    await expect(stop).toBeInViewport({ ratio: 0.99 });
    // In view, and not under the title or anything else that stays put.
    expect(await stop.evaluate((el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }), 'nothing covers it').toBe(true);
  }
  await noSidewaysScroll(page, 'the goal form at 320 by 256');
  await form.getByRole('button', { name: 'Add goal' }).click();
  await toast(page, 'Goal added.');
  await context.close();
});

test('on a phone a form keeps its note about Save draft on a line of its own, and no button breaks its words', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await registerAs(page, unique('drft'));
  await page.goto('/work/tasks');
  await page.getByRole('button', { name: 'New task' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  const note = dialog.getByText('Save draft keeps it to you. Adding it puts it in the record now.');
  const buttons = ['Cancel', 'Save draft', 'Add task'].map((name) => dialog.getByRole('button', { name, exact: true }));
  const oneLine = (await buttons[0].boundingBox())!.height;
  // 390 px is the common phone, 320 px the narrowest one and a desktop window at four times its size.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(note).toBeVisible();
    const [text, footer] = [(await note.boundingBox())!, (await dialog.locator('footer').boundingBox())!];
    // Beside the buttons the sentence was left a column one word wide, six lines tall, and the form lost that height.
    expect(text.width, `the note has the footer's width, at ${width}`).toBeGreaterThan(footer.width * 0.8);
    expect(text.height, `the note is a line or two, at ${width}`).toBeLessThan(40);
    for (const button of buttons) {
      const box = (await button.boundingBox())!;
      expect(box.y, `a button sits below the note, at ${width}`).toBeGreaterThanOrEqual(text.y + text.height - 1);
      expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), `a button holds its words on one line, at ${width}`).toBeTruthy();
      expect(box.height, `a button is one line tall, at ${width}`).toBeLessThanOrEqual(oneLine + 1);
    }
    await noSidewaysScroll(page, `the task form at ${width}`);
  }
  await context.close();
});
