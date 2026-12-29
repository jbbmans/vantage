import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, instanceDay, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Modules and the menu (ADR-0079): a Unit Manager turns a module off for the Unit Instance's people, and a member's menu
 * and the module's page follow, until it follows the service again; a Vantage Administrator puts the menu's groups in
 * another order and turns a module off for everyone who follows the service. The suite shares one server, so each test
 * puts the settings back as it found them.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
const toast = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** The groups of the menu with pages under them, in the order the rail shows them. */
const groupOrder = (page: Page) => page.getByRole('navigation', { name: 'Primary' }).locator('[aria-expanded]')
  .evaluateAll((buttons) => buttons.map((b) => (b.getAttribute('aria-label') || '').replace(/^(Show|Hide) the | pages$/g, '')));

test('a Unit Manager turns Correspondence off for the Unit Instance, and its members’ menu and page follow until it follows the service again', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('modular'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/console/G8/modules');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Modules', level: 1 })).toBeVisible();
    const correspondence = page.getByRole('tablist', { name: 'Correspondence' });
    await expect(correspondence.getByRole('tab', { name: 'Follow (On)' })).toHaveAttribute('aria-selected', 'true');
    await correspondence.getByRole('tab', { name: 'Off' }).click();
    await toast(page, 'Correspondence saved.');
    await expect(correspondence.getByRole('tab', { name: 'Off' })).toHaveAttribute('aria-selected', 'true');
    await axe(page, '/console/G8/modules');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await sideways(page), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: 'History of modules' }).click();
    const history = page.getByRole('table', { name: 'History of modules' });
    const latest = history.getByRole('row').nth(1).getByRole('cell');
    await expect(latest.nth(3), 'a change in the words of the page').toHaveText('Correspondence: Off');
    await expect(latest.nth(2)).toHaveText('Every module follows the service');
    await expect(history, 'and none as it is stored').not.toContainText('{');

    await member.goto('/work/queue');
    const workPages = member.getByRole('list', { name: 'Work pages' });
    await expect(workPages.getByRole('link', { name: /^Tasks\b/ }), 'the name ends with a count when there are open tasks').toBeVisible();
    await expect(workPages.getByRole('link', { name: /^Correspondence/ }), 'left out of the menu').toHaveCount(0);
    await member.goto('/work/correspondence');
    const card = member.locator('[data-module-off="correspondence"]');
    await expect(card.getByText('Correspondence is not offered here')).toBeVisible();
    await expect(card.getByText(/turned off for your Unit Instance\. Nothing in it was deleted/)).toBeVisible();
    await axe(member, 'the page of a module that is off');

    await correspondence.getByRole('tab', { name: 'Follow (On)' }).click();
    await toast(page, 'Correspondence saved.');
    await member.goto('/work/queue');
    await expect(member.getByRole('list', { name: 'Work pages' }).getByRole('link', { name: /^Correspondence/ }), 'back in the menu').toBeVisible();
    await member.goto('/work/correspondence');
    await expect(member.locator('[data-module-off]')).toHaveCount(0);
  } finally {
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});

test('the arrow keys move along a module’s choices and save nothing until one is pressed, and the one pressed keeps focus', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  try {
    await page.goto('/console/G8/modules');
    await confirmSudoIfAsked(page);
    const correspondence = page.getByRole('tablist', { name: 'Correspondence' });
    const follow = correspondence.getByRole('tab', { name: 'Follow (On)' });
    const off = correspondence.getByRole('tab', { name: 'Off' });
    await expect(follow).toHaveAttribute('aria-selected', 'true');
    // The first save is held, so what the switch does while it works can be read.
    const saves = { sent: 0, go: () => {} };
    await page.route(/\/api\/orgs\/G8\/modules$/, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      saves.sent += 1;
      await new Promise<void>((go) => { saves.go = go; });
      await route.continue();
    });
    await follow.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(off, 'past On, to Off').toBeFocused();
    await expect(follow, 'nothing is chosen on the way').toHaveAttribute('aria-selected', 'true');
    await page.waitForTimeout(300);
    expect(saves.sent, 'and nothing is saved').toBe(0);
    await page.keyboard.press('Enter');
    await expect.poll(() => saves.sent).toBe(1);
    await expect(off, 'while it saves').toBeFocused();
    await expect(off).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    saves.go();
    await toast(page, 'Correspondence saved.');
    await expect(off).toHaveAttribute('aria-selected', 'true');
    await expect(off, 'once it is saved').toBeFocused();
    expect(saves.sent, 'a second press while it saves sends nothing').toBe(1);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
  }
});

test('a Vantage Administrator puts the menu in another order and turns a module off for everyone who follows the service', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('ordered'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/admin/modules');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Modules and menu', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Put back Vantage’s order' })).toBeDisabled();
    await page.getByRole('button', { name: 'Move Records up' }).click();
    await toast(page, 'Records moved up.');
    await expect(page.getByRole('list', { name: 'Menu order' }).getByRole('listitem').first()).toContainText('Records');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-move')), { message: 'focus stays with the group that moved' }).toBe('records:down');

    await page.getByRole('tablist', { name: 'Readiness' }).getByRole('tab', { name: 'Off' }).click();
    await toast(page, 'Readiness saved.');
    await axe(page, '/admin/modules');
    const latest = (what: string) => page.getByRole('table', { name: `History of ${what}` }).getByRole('row').nth(1).getByRole('cell');
    await page.getByRole('button', { name: 'History of modules' }).click();
    await expect(latest('modules').nth(2)).toHaveText('Every module on');
    await expect(latest('modules').nth(3)).toHaveText('Off: Readiness');
    await page.getByRole('button', { name: 'History of menu order' }).click();
    await expect(latest('menu order').nth(2)).toHaveText('Vantage’s order');
    await expect(latest('menu order').nth(3)).toHaveText('Records, Work, Personnel, Training & Development, Evaluations & Reports, Administration');

    await member.goto('/career/training');
    await expect(member.getByRole('list', { name: 'Training & Development pages' }).getByRole('link', { name: 'Training', exact: true })).toBeVisible();
    await expect(member.getByRole('list', { name: 'Training & Development pages' }).getByRole('link', { name: 'Readiness' }), 'left out for everyone who follows the service').toHaveCount(0);
    const order = await groupOrder(member);
    expect(order.indexOf('Records'), `Records before Work in ${order.join(', ')}`).toBeLessThan(order.indexOf('Work'));
    await member.goto('/career/readiness');
    await expect(member.locator('[data-module-off="readiness"]').getByText(/turned off for this service/)).toBeVisible();

    await page.getByRole('button', { name: 'Put back Vantage’s order' }).click();
    await toast(page, 'Vantage’s order is back.');
    await member.goto('/');
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    const back = await groupOrder(member);
    expect(back.indexOf('Work'), `Work first again in ${back.join(', ')}`).toBeLessThan(back.indexOf('Records'));
  } finally {
    await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: [], menuOrder: null } });
    await context.close();
  }
});

test('a link to one record opens it while its module is off, and closing it, or a record that is not theirs, ends on the card', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('linked'));
  await joinUnit(page.request, member.request);
  const tag = unique('Example ');
  const record = async (by: Page, table: string, data: Record<string, unknown>): Promise<string> => {
    const res = await by.request.post(`/api/records/${table}`, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).id;
  };
  expect((await page.request.post('/api/orgs/G8/duty-types/standard', { headers: H })).ok()).toBeTruthy();
  const { types } = await (await member.request.get('/api/record/duty/options')).json() as { types: Array<{ id: string }> };
  const award = await record(member, 'awards', { name: `${tag} award`, type: 'loa', status: 'presented', date: instanceDay(3), visibility: 'private' });
  const training = await record(member, 'trainings', { title: `${tag} course`, type: 'pme', status: 'completed', date: instanceDay(3), visibility: 'private' });
  const counseling = await record(member, 'counselings', { type: 'monthly', date: instanceDay(3), summary: `${tag} counseling`, visibility: 'private' });
  const duty = await record(member, 'duties', { duty_type_id: types[0].id, unit_id: 'G8', title: `${tag} duty`, date: instanceDay(3), start_time: '0800', end_date: instanceDay(3), end_time: '1600', visibility: 'unit' });
  const notTheirs = await record(page, 'awards', { name: `${tag} other award`, type: 'loa', status: 'presented', date: instanceDay(3), visibility: 'private' });
  const card = (id: string) => member.locator(`[data-module-off="${id}"]`);
  // The module's own page is not behind the record: nothing to record or import there while it is off.
  const onlyTheCard = async (id: string, create: string) => {
    await expect(card(id).getByText(/is not offered here/)).toBeVisible();
    await expect(member.getByRole('button', { name: create, exact: true })).toHaveCount(0);
    await expect(member.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  };
  try {
    const off = await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: { awards: false, training: false, counseling: false, duty: false } } });
    expect(off.ok(), await off.text()).toBeTruthy();

    // From the timeline, as a person meets it.
    await member.goto('/record/timeline');
    await member.getByRole('link', { name: new RegExp(`${tag} award`) }).click();
    const opened = member.getByRole('dialog', { name: `${tag} award` });
    await expect(opened, 'the award the timeline lists opens').toBeVisible();
    await expect(opened.getByText('Presented').first()).toBeVisible();
    await member.keyboard.press('Escape');
    await expect(opened).toHaveCount(0);
    await onlyTheCard('awards', 'New award');
    await axe(member, 'the card after the record is closed');

    // Search finds it too, and opens it the same way.
    await member.keyboard.press('Control+k');
    await member.getByRole('combobox', { name: 'Search' }).fill(`${tag} award`);
    await member.locator('#palette-list [id^="award-"]').filter({ hasText: `${tag} award` }).click();
    await expect(opened, 'the award search found opens').toBeVisible();
    await member.keyboard.press('Escape');
    await expect(opened).toHaveCount(0);

    for (const [id, path, name, create] of [
      ['training', `/career/training?open=${training}`, `${tag} course`, 'New training'],
      ['counseling', `/career/counseling?open=${counseling}`, 'Monthly counseling', 'New counseling'],
      ['duty', `/record/duty?open=${duty}`, `${tag} duty`, 'Record duty'],
    ] as const) {
      await member.goto(path);
      const dialog = member.getByRole('dialog', { name });
      await expect(dialog, `${id}: the record opens`).toBeVisible();
      await expect(dialog.getByText(new RegExp(tag)).first()).toBeVisible();
      await member.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await onlyTheCard(id, create);
    }

    // What the record itself offers still works from it: a duty is corrected in its form, which closes the record first.
    await member.goto(`/record/duty?open=${duty}`);
    await member.getByRole('dialog', { name: `${tag} duty` }).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(member.getByRole('dialog', { name: 'Change duty' })).toBeVisible();
    // And an award can still be moved to where it belongs.
    await member.goto(`/career/awards?open=${award}`);
    await opened.getByRole('button', { name: 'Move to…', exact: true }).click();
    await expect(member.getByRole('dialog', { name: 'Move to another record type' })).toBeVisible();

    const failed = member.getByRole('region', { name: 'The record this link opens' });
    for (const id of [notTheirs, 'no-such-award']) {
      await member.goto(`/career/awards?open=${id}`);
      await expect(failed, 'it says the record could not be opened').toBeVisible();
      await onlyTheCard('awards', 'New award');
      await expect(member.getByRole('dialog')).toHaveCount(0);
      await expect(member.getByText(`${tag} other award`)).toHaveCount(0);
      await failed.getByRole('button', { name: 'Dismiss' }).click();
      await expect(failed).toHaveCount(0);
      await onlyTheCard('awards', 'New award');
    }
    await member.goto('/career/awards');
    await onlyTheCard('awards', 'New award');
  } finally {
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});

test('Search leaves out the FMRA reference while Reference is off, and lists it again once it is on', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('searcher'));
  await joinUnit(page.request, member.request);
  const reference = member.locator('#palette-list [id^="ref-"]');
  const searchFor = async (text: string) => {
    await member.goto('/record');
    await expect(member.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await member.keyboard.press('Control+k');
    // The server's answer is in, and the list drawn with it, before anything is said about what it leaves out.
    const answered = member.waitForResponse((r) => r.url().includes('/api/search?'));
    await member.getByRole('combobox', { name: 'Search' }).fill(text);
    await answered;
    await member.waitForLoadState('networkidle');
    await expect(member.locator('#palette-list #act-log')).toBeVisible();
  };
  try {
    await searchFor('ULO');
    await expect(reference.first(), 'offered while Reference is on').toBeVisible();
    const off = await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: ['reference'] } });
    expect(off.ok(), await off.text()).toBeTruthy();
    await searchFor('ULO');
    await expect(reference, 'nothing that leads to a page that is not offered').toHaveCount(0);
    await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: [] } });
    await searchFor('ULO');
    await expect(reference.first(), 'back with the module').toBeVisible();
  } finally {
    await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: [] } });
    await context.close();
  }
});

test('a draft kept in a module that is off opens from Drafts over the card, and Today does not ask for it', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('unsent'));
  await joinUnit(page.request, member.request);
  const tag = unique('Example ');
  const post = async (path: string, data: Record<string, unknown>) => {
    const res = await member.request.post(path, { headers: H, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await post('/api/correspondence/threads', { subject: `${tag} obligation review`, visibility: 'private' });
  await post('/api/drafts/forms', { kind: 'goal', payload: { title: `${tag} goal`, type: 'quarterly' } });
  await post('/api/drafts/forms', { kind: 'training', payload: { title: `${tag} course`, type: 'course' } });
  await post('/api/drafts/forms', { kind: 'award', payload: { name: `${tag} award`, type: 'loa' } });
  await post('/api/drafts/forms', { kind: 'task', payload: { title: `${tag} task` } });
  const card = (id: string) => member.locator(`[data-module-off="${id}"]`);
  const fromDrafts = (title: string) => member.getByRole('main').getByRole('link', { name: new RegExp(`^${title}`) });
  try {
    await member.goto('/');
    const needs = member.getByRole('region', { name: 'Needs you' });
    await expect(needs.getByText(`${tag} obligation review`), 'Today asks for it while Correspondence is on').toBeVisible();

    const off = await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: { correspondence: false, goals: false, training: false, awards: false } } });
    expect(off.ok(), await off.text()).toBeTruthy();
    await member.goto('/');
    await expect(needs.getByText(`${tag} task`), 'a draft of a page still offered stays').toBeVisible();
    for (const what of ['obligation review', 'goal', 'course', 'award']) {
      await expect(needs.getByText(`${tag} ${what}`), `Today says nothing of the ${what}`).toHaveCount(0);
    }

    await member.goto('/record/drafts');
    await expect(member.getByRole('heading', { name: /^Waiting on you/ }), 'Drafts still lists and counts every one').toHaveText('Waiting on you (5)');
    await fromDrafts(`${tag} obligation review`).click();
    const thread = member.getByRole('dialog', { name: `${tag} obligation review` });
    await expect(thread, 'the unsent thread opens').toBeVisible();
    await expect(thread.getByRole('button', { name: 'Sent', exact: true }), 'and can be finished').toBeVisible();
    await expect(card('correspondence')).toBeAttached();
    await member.keyboard.press('Escape');
    await expect(thread).toHaveCount(0);
    await expect(card('correspondence').getByText('Correspondence is not offered here')).toBeVisible();
    await expect(member.getByRole('button', { name: 'New thread' }), 'none of the page’s own controls').toHaveCount(0);
    await expect(member.getByRole('tablist', { name: 'Correspondence' })).toHaveCount(0);
    await axe(member, 'the card after the thread is closed');

    for (const [id, what, form, label] of [
      ['goals', 'goal', 'New goal', 'Goal'], ['training', 'course', 'New training', 'Title'], ['awards', 'award', 'New award', 'Award'],
    ] as const) {
      await member.goto('/record/drafts');
      await fromDrafts(`${tag} ${what}`).click();
      const dialog = member.getByRole('dialog', { name: form });
      await expect(dialog, `${id}: the saved form opens`).toBeVisible();
      await expect(dialog.getByLabel(label).first()).toHaveValue(`${tag} ${what}`);
      await member.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(card(id).getByText(/is not offered here/)).toBeVisible();
      await expect(member.getByRole('button', { name: form, exact: true })).toHaveCount(0);
    }
    // An address with no record in it is the page, and the page is not offered.
    await member.goto('/goals');
    await expect(card('goals').getByText('Goals is not offered here')).toBeVisible();
  } finally {
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});

test('Records, Today, a document and Your profile link to no page of a module that is off, and keep their figures', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('nolinks'), { rank_id: 'Sgt' });
  await joinUnit(page.request, member.request);
  const post = async (by: Page, path: string, data: Record<string, unknown>) => {
    const res = await by.request.post(path, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  await post(member, '/api/record/career/steps', { title: 'Finish the Sergeants Course' });
  const { id: goal } = await post(member, '/api/records/goals', { title: 'Close fifty files', metric: 'manual', target_value: 50, status: 'achieved', visibility: 'private' });
  const { id: project } = await post(member, '/api/records/projects', { name: 'Close out the year', visibility: 'private' });
  expect((await member.request.put('/api/me/readiness', { headers: H, data: { fitrep_period_end: instanceDay(-20) } })).ok()).toBeTruthy();
  // The operator leads the unit, so their Today has the ledger of open work by procedure, which this document is in.
  const { id: work } = await post(page, '/api/work/items', { unit_id: 'G8', title: unique('Synthetic travel order ') });
  await post(page, `/api/work/items/${work}/procedure`, { key: 'udou_research' });
  await post(page, `/api/work/items/${work}/claim`, {});
  await post(page, `/api/work/items/${work}/entries`, { kind: 'observation', step: 'observe_balances', field: 'purchase_method', value_text: 'tdy' });

  const leads = (on: Page) => on.getByRole('main').locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href') || '')
    .filter((href) => /^\/(reference|career\/training|career\/readiness|career|goals)([?#]|$)/.test(href) && !/[?&](open|draft)=/.test(href)));
  const read: Array<[Page, string, string | RegExp]> = [
    [member, '/record', 'Practise reading balances'], [page, `/work/items/${work}`, 'Method'], [member, '/profile', 'Career plan'], [page, '/', 'What each condition means'], [member, '/', /FITREP period ends in/],
  ];
  const settled = async (on: Page, path: string) => {
    await on.goto(path);
    await expect(on.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await on.waitForLoadState('networkidle');
  };
  try {
    for (const [on, path, link] of read) {
      await settled(on, path);
      await expect(on.getByRole('main').getByRole('link', { name: link, exact: typeof link === 'string' }).first(), `${path} while the module is on`).toBeVisible();
    }
    const off = await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: { reference: false, training: false, careerPlan: false, readiness: false, goals: false, projects: false } } });
    expect(off.ok(), await off.text()).toBeTruthy();
    for (const [on, path] of read) {
      await settled(on, path);
      expect(await leads(on), `links on ${path}`).toEqual([]);
    }
    await settled(member, '/record');
    await expect(member.getByRole('term').filter({ hasText: /^Training$/ }), 'the figure stays').toBeVisible();
    await settled(member, '/profile');
    const pft = member.locator('dl > div').filter({ has: member.getByText('PFT', { exact: true }) });
    await expect(pft).toContainText('Not recorded');
    await expect(member.getByText('Finish the Sergeants Course'), 'what was planned is still on the profile').toBeVisible();
    // What the reminder is about does not wait on Readiness, so it leads to where the input is written.
    await settled(member, '/');
    await member.getByRole('main').getByRole('link', { name: /FITREP period ends in/ }).click();
    await expect(member).toHaveURL(/\/reports$/);
    // A goal or a project opened on its own page goes back to a page that is offered.
    for (const [path, back] of [[`/records/goals/${goal}`, /\/record\/timeline$/], [`/records/projects/${project}`, /\/work\/tasks$/]] as const) {
      await settled(member, path);
      await member.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(member).toHaveURL(back);
    }
  } finally {
    await page.request.put('/api/orgs/G8/modules', { headers: H, data: { modules: {} } });
    await context.close();
  }
});
