import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, instanceDay, joinUnit, loginAs, network, pressAndHold, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * Personnel management (ADR-0017): a leader sets a Marine's billet, supervisor and check-in from the roster,
 * changes several Marines at once after a preview, and reads the result on the Marine's Personnel tab; a Unit Manager
 * manages the roster without opening a record; a Marine reads their own personnel record. Each page reads cleanly to
 * assistive technology and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};

/** A Marine registered on their own, who joined G8 with a join code from the leader signed in on `page`. */
async function marineInG8(page: Page, browser: Browser, last: string) {
  const username = unique(last.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const other = await browser.newContext();
  const res = await other.request.post('/api/auth/register', { headers: H, data: { username, password: PASSWORD, first_name: 'Sam', last_name: last, rank_id: 'LCpl' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const me = await (await other.request.get('/api/me')).json();
  await joinUnit(page.request, other.request);
  await other.close();
  return { id: me.user.id as string, username };
}

test('a leader sets a billet, supervisor and check-in, changes two Marines at once after a preview, and reads it on the Personnel tab', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const lastA = `Okoro${unique('')}`;
  const lastB = `Vance${unique('')}`;
  const a = await marineInG8(page, browser, lastA);
  await marineInG8(page, browser, lastB);
  await page.goto('/console/G8/billets');
  await confirmSudoIfAsked(page);
  const title = unique('Fiscal Clerk ');
  const made = await page.request.post('/api/orgs/G8/billets', { headers: H, data: { title, unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();

  // The roster does not wait on the whole team list: held back here, the roster still paints.
  let releaseTeam = () => {};
  const teamHeld = new Promise<void>((resolve) => { releaseTeam = resolve; });
  await page.route('**/api/org/team', async (route) => { await teamHeld; await route.continue(); });
  await page.goto('/team/roster?unit=G8');
  const rowA = page.getByRole('row').filter({ hasText: lastA });
  await expect(rowA).toBeVisible();
  // One layout at a time: at this width the table, and no phone list beside it.
  await expect(page.getByRole('list', { name: 'Roster' })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /^Showing \d+ of \d+ Marines\.$/ })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Roster' }).getByRole('columnheader', { name: 'Actions' })).toHaveCount(1);
  releaseTeam();
  await rowA.getByRole('button', { name: `Change ${lastA}’s billet` }).click();
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await dialog.getByLabel('Billet').fill(title);
  const supervisor = dialog.getByRole('combobox', { name: 'Supervisor' });
  await supervisor.fill('Bolge');
  await expect(supervisor).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('status').filter({ hasText: /^1 person to choose from\.$/ })).toBeAttached();
  // Each name is offered with its unit, so two Marines of one name and rank can be told apart.
  await expect(dialog.getByRole('option', { name: /Bolger/ })).toContainText(OPERATOR.unit_short_name);
  await dialog.getByRole('option', { name: /Bolger/ }).click();
  await expect(dialog.getByLabel('Supervisor')).toHaveValue(/Bolger/);
  await dialog.getByLabel('Checked in').fill('2026-10-01');
  await dialog.getByLabel('Why (optional)').fill('Reported aboard');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Billet, supervisor and check-in saved');
  await expect(rowA).toContainText(title);
  await expect(rowA).toContainText('Bolger');
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), 'roster').toEqual([]);

  await rowA.getByRole('checkbox', { name: `Select LCpl ${lastA}` }).check();
  await page.getByRole('row').filter({ hasText: lastB }).getByRole('checkbox', { name: `Select LCpl ${lastB}` }).check();
  const selection = page.getByRole('region', { name: 'Selected Marines' });
  await expect(selection).toContainText('2 selected');
  await selection.getByRole('button', { name: 'Change all 2' }).click();
  const bulk = page.getByRole('dialog', { name: 'Change 2 Marines' });
  await expect(bulk.getByRole('button', { name: 'Apply to 2' })).toBeDisabled();
  // The line at the foot of the form stands beside no field, so it says what is missing.
  await bulk.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Add a responsibility' }).click();
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await expect(bulk.getByRole('alert')).toHaveText('Name the responsibility.');
  await bulk.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Set the assignment end' }).click();
  await bulk.getByLabel('Date').fill('2027-09-30');
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await expect(bulk.getByRole('region', { name: 'Preview' })).toContainText('All 2 can be changed.');
  expect(serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations), 'bulk dialog').toEqual([]);
  await bulk.getByRole('button', { name: 'Apply to 2' }).click();
  await toast(page, 'Changed 2 Marines.');
  await expect(rowA).toContainText('Ends 30 Sep 27');
  await expect(page.getByRole('row').filter({ hasText: lastB })).toContainText('Ends 30 Sep 27');

  await page.getByRole('tab', { name: /^No supervisor/ }).click();
  await expect(page.getByRole('row').filter({ hasText: lastB })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: lastA })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Everyone' }).click();

  // The Marine's page opens on their personnel record, without waiting for their records, which fill their tabs after.
  let releaseRecords = () => {};
  const recordsHeld = new Promise<void>((resolve) => { releaseRecords = resolve; });
  await page.route(`**/api/org/team/${a.id}`, async (route) => { await recordsHeld; await route.continue(); });
  await rowA.getByRole('link', { name: `Open LCpl ${lastA}` }).click();
  await expect(page.getByRole('heading', { name: new RegExp(lastA), level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Personnel' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('list', { name: 'Assignments' })).toContainText(title);
  // Released, the route stays in place: what is held goes on, and later requests pass straight through.
  releaseRecords();
  // Each count is of what the reader may see, as the server counts it.
  await expect(page.getByRole('tab', { name: /^Activities/ })).toContainText('0');
  await expect(page.getByRole('list', { name: /Leadership chain/ })).toContainText('Bolger');
  const history = page.getByRole('list', { name: 'History' });
  await expect(history).toContainText('Supervisor set to');
  await expect(history).toContainText('“Reported aboard”');
  await expect(history).toContainText('part of a bulk change');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const resp = page.getByRole('dialog', { name: `New responsibility for LCpl ${lastA}` });
  await resp.getByLabel('Responsibility').fill('Safety NCO');
  await resp.getByRole('button', { name: 'Add' }).click();
  await toast(page, 'Safety NCO added for');
  await page.getByRole('button', { name: 'End Safety NCO' }).click();
  await page.getByRole('dialog', { name: /End Safety NCO/ }).getByRole('button', { name: 'End it' }).click();
  await toast(page, 'Safety NCO ended for');
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), 'Personnel tab').toEqual([]);
  await page.getByRole('tab', { name: /Activities/ }).click();
  await expect(page).toHaveURL(new RegExp(`/team/${a.id}\\?tab=activities`));

  expect((await page.request.post('/api/orgs/G8/duty-types/standard', { headers: H })).ok()).toBeTruthy();
  const options = await (await page.request.get('/api/record/duty/options')).json();
  const saf = (options.types as Array<{ id: string; code: string }>).find((t) => t.code === 'SAF');
  // The instance's day, not UTC's: from midnight UTC until midnight in New York, UTC's date is still to come there.
  const today = instanceDay();
  const watch = `Phone watch ${unique('')}`;
  const stood = await page.request.post('/api/records/duties', { headers: H, data: { duty_type_id: saf!.id, unit_id: 'G8', title: watch, date: today, start_time: '0800', end_date: today, end_time: '1600', visibility: 'unit', user_id: a.id } });
  expect(stood.ok(), await stood.text()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/team/${a.id}?tab=duty`);
  await expect(page.getByRole('list', { name: 'Shared duty' })).toContainText(watch);
  await expect(page.getByRole('table', { name: 'Shared duty' })).toHaveCount(0);
  await noSidewaysScroll(page, 'their duty');
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), 'duty on a phone').toEqual([]);
});

test('a blank name in Edit profile is marked at its field, and saves once it is filled', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = `Vance${unique('')}`;
  const marine = await marineInG8(page, browser, last);
  await page.goto(`/team/${marine.id}`);
  await page.getByRole('button', { name: 'Edit profile' }).click();
  const dialog = page.getByRole('dialog', { name: `Edit ${last}'s profile` });
  const lastName = dialog.getByLabel('Last name');
  await lastName.fill('');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(lastName).toHaveAttribute('aria-invalid', 'true');
  await expect(lastName).toBeFocused();
  await expect(lastName).toHaveAccessibleDescription('Required.');
  await expect(dialog.getByRole('alert'), 'said once, at the field').toHaveText('Required.');
  await expect(dialog.getByLabel('First name')).not.toHaveAttribute('aria-invalid', 'true');

  // Cancelled and opened again, the form starts clean.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await expect(lastName).toHaveValue(last);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await lastName.fill(`${last}a`);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Profile updated.');
  await expect(page.getByRole('heading', { name: new RegExp(`${last}a`), level: 1 })).toBeVisible();
});

test('a leader is told when a Marine’s records could not load, with a way to try again, and not that they may not open them', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = `Avery${unique('')}`;
  const { id } = await marineInG8(page, browser, last);
  const records = `**/api/org/team/${id}`;
  const access = page.getByText(/Their entries stay with those who may read them/);
  const failed = page.getByRole('alert').filter({ hasText: 'This Marine’s records could not load' });
  const activities = page.getByRole('tab', { name: /Activities/ });

  await page.route(records, (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong.' } }));
  await page.goto(`/team/${id}`);
  await expect(page.getByRole('heading', { name: new RegExp(last), level: 1 })).toBeVisible();
  await expect(failed).toBeVisible();
  await expect(access).toHaveCount(0);
  await expect(activities).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(serious(violations)).toEqual([]);
  await page.unroute(records);
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(activities).toBeVisible();
  await expect(failed).toHaveCount(0);

  // Refused, it is a limit on what they may read: the page says so and has nothing to try again.
  await page.route(records, (route) => route.fulfill({ status: 403, json: { error: 'Not available.' } }));
  await page.reload();
  await expect(access).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(activities).toHaveCount(0);
});

test('a Unit Manager manages the roster without opening a record, and a Marine reads their own from Settings, on a phone too', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const last = `Quill${unique('')}`;
  const marine = await marineInG8(page, browser, last);
  const managerName = unique('umgr');
  const manager = await browser.newContext();
  const reg = await manager.request.post('/api/auth/register', { headers: H, data: { username: managerName, password: PASSWORD, first_name: 'Uma', last_name: 'Manager', rank_id: 'SSgt' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const managerMe = await (await manager.request.get('/api/me')).json();
  // The manager joins on a section chief's code: a Unit Manager gives no Unit Instance role to an account they brought
  // in themselves until it has signed in with its own CAC or the organization's sign-in (ADR-0013).
  const chiefName = unique('chief');
  const chiefContext = await browser.newContext();
  const chief = await chiefContext.newPage();
  await registerAs(chief, chiefName, { first_name: 'Section', last_name: 'Chief' });
  const chiefMe = await (await chief.request.get('/api/me')).json();
  await joinUnit(page.request, chief.request);
  const made = await page.request.post(`/api/org/team/${chiefMe.user.id}/roles`, { headers: H, data: { role_id: 'G8:sncoic', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await loginAs(chief, chiefName);
  await joinUnit(chief.request, manager.request);
  await chiefContext.close();
  await page.goto('/console/G8');
  await confirmSudoIfAsked(page);
  const granted = await page.request.post('/api/orgs/G8/roles', { headers: H, data: { user_id: managerMe.user.id, role: 'admin' } });
  expect(granted.ok(), await granted.text()).toBeTruthy();
  await manager.close();

  const umContext = await browser.newContext();
  const um = await umContext.newPage();
  await loginAs(um, managerName);
  await um.goto('/team/roster?unit=G8');
  await expect(um.getByRole('heading', { name: 'Roster', level: 1 })).toBeVisible();
  const row = um.getByRole('row').filter({ hasText: last });
  await expect(row.getByRole('button', { name: `Change ${last}’s billet` })).toBeVisible();
  await row.getByRole('link', { name: `Open LCpl ${last}` }).click();
  await expect(um.getByRole('tab', { name: 'Personnel' })).toHaveAttribute('aria-selected', 'true');
  await expect(um.getByRole('tab', { name: /Activities/ })).toHaveCount(0);
  await expect(um.getByText(/Their entries stay with those who may read them/)).toBeVisible();
  await expect(um.getByRole('button', { name: 'Edit profile' })).toBeVisible();
  await um.getByRole('button', { name: `Change ${last}’s assignment in G8` }).click();
  const dialog = um.getByRole('dialog', { name: /billet and assignment/ });
  await dialog.getByLabel('Assignment start').fill('2026-10-01');
  // The change rests on the Unit Instance role, so once the confirmation from signing in has lapsed, it asks again and
  // then saves, as the Unit Manager console does.
  expect((await um.request.post(`/api/__test/end-step-up?user=${managerMe.user.id}`)).ok()).toBeTruthy();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const sudo = um.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(sudo).toBeVisible();
  await sudo.getByLabel('Current password').fill(PASSWORD);
  await sudo.getByRole('button', { name: 'Confirm' }).click();
  await toast(um, 'Assignment start saved');
  expect((await um.request.get(`/api/org/team/${marine.id}`)).status(), 'their records stay closed').toBe(403);
  await umContext.close();

  // Axe reads only pages of a context the test made.
  const ownContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const own = await ownContext.newPage();
  await loginAs(own, marine.username);
  await own.goto('/settings');
  await own.getByRole('link', { name: 'Your personnel record' }).click();
  await expect(own).toHaveURL(new RegExp(`/team/${marine.id}`));
  await expect(own.getByRole('tab', { name: 'Personnel' })).toHaveAttribute('aria-selected', 'true');
  await expect(own.getByRole('list', { name: 'Assignments' })).toContainText('G8');
  await expect(own.getByRole('list', { name: 'History' })).toContainText('Assignment start set to');
  await expect(own.getByRole('button', { name: /assignment in/ })).toHaveCount(0);
  await own.waitForLoadState('networkidle');
  await noSidewaysScroll(own, 'their own personnel record');
  expect(serious((await new AxeBuilder({ page: own }).analyze()).violations), 'own record on a phone').toEqual([]);
  await ownContext.close();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/team/roster?unit=G8');
  await expect(page.getByRole('list', { name: 'Roster' })).toContainText(last);
  await expect(page.getByRole('table', { name: 'Roster' })).toHaveCount(0);
  await noSidewaysScroll(page, 'the roster');
  const box = await page.getByRole('list', { name: 'Roster' }).getByRole('checkbox').first().locator('xpath=..').boundingBox();
  expect(box && box.width >= 44 && box.height >= 44, 'a roster checkbox is a 44 px target').toBeTruthy();
});

test('a long roster shows a hundred at a time, says how many it shows, and keeps the keyboard where it was', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // The roster as the server gives it, made long: a hundred and fifty Marines, each with their own name. The first read
  // fails, and the page offers to try again rather than leave a dead end.
  let reads = 0;
  await page.route('**/api/org/units/G8/personnel', async (route) => {
    if (reads++ === 0) { await route.fulfill({ status: 500, json: { error: 'The server is busy.' } }); return; }
    const res = await route.fetch();
    const body = await res.json();
    const first = body.rows.find((r: { self: boolean }) => !r.self) ?? body.rows[0];
    body.rows = Array.from({ length: 150 }, (_, i) => ({ ...first, id: `${first.id}-${i}`, first_name: 'Long', last_name: `Roster${String(i).padStart(3, '0')}`, self: false }));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('button', { name: 'Try again' }).click();
  const status = page.getByRole('status').filter({ hasText: /^Showing / });
  await expect(status).toHaveText('Showing 100 of 150 Marines.');
  await expect(page.getByRole('row').filter({ hasText: 'Roster099' })).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: 'Roster100' })).toHaveCount(0);
  const more = page.getByRole('button', { name: 'Show 50 more' });
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText('Showing 150 of 150 Marines.');
  await expect(page.getByRole('button', { name: /^Show \d+ more$/ })).toHaveCount(0);
  // The button is gone, so the keyboard is on the first Marine it brought in.
  await expect(page.getByRole('row').filter({ hasText: 'Roster100' }).getByRole('link', { name: /Roster100/ })).toBeFocused();
  await page.getByLabel('Search roster').fill('Roster14');
  await expect(status).toHaveText('Showing 10 of 10 matching, 150 on the roster.');
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), 'long roster').toEqual([]);
});

test('a move says the assignment dates stay behind, a bulk one offers only teams in the roster’s view, and of two billets with one title the one held is kept', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('');
  const unit = async (name: string, short: string, parent: string) => {
    const made = await page.request.post('/api/org/units', { headers: H, data: { name, short_name: short, echelon: 'section', parent_id: parent } });
    expect(made.ok(), await made.text()).toBeTruthy();
    return (await made.json()).id as string;
  };
  const left = await unit(`Left Section ${tag}`, `LS${tag}`, 'G8');
  await unit(`Left Team ${tag}`, `LT${tag}`, left);
  await unit(`Right Section ${tag}`, `RS${tag}`, 'G8');
  const last = `Ruiz${tag}`;
  const marine = await marineInG8(page, browser, last);
  const moved = await page.request.post(`/api/org/units/G8/members/${marine.id}/move`, { headers: H, data: { to: left } });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  // Out of G8 now, but in a team its leader leads, so the enroll search offers them.
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('button', { name: 'Enroll an existing account' }).click();
  const enroll = page.getByRole('dialog', { name: 'Enroll in G8' });
  const find = enroll.getByRole('combobox', { name: 'Find by username or name' });
  await find.fill('z');
  await expect(enroll.getByRole('status').filter({ hasText: 'Type at least 2 letters of a name.' })).toBeAttached();
  await find.fill(last);
  await expect(find).toHaveAttribute('aria-expanded', 'true');
  await expect(enroll.getByRole('status').filter({ hasText: /^1 person to choose from\.$/ })).toBeAttached();
  await expect(enroll.getByRole('option', { name: new RegExp(last) })).toBeVisible();
  expect(serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations), 'enroll dialog').toEqual([]);
  await find.fill('zzzz');
  await expect(enroll.getByRole('status').filter({ hasText: /Nobody you lead matches/ })).toBeVisible();
  await expect(find).toHaveAttribute('aria-expanded', 'false');
  await enroll.getByRole('button', { name: 'Cancel' }).click();
  // The same title on the command's list and on the Left Section's own; they hold the command's.
  const title = unique('Supply Clerk ');
  const billet = async (unitId: string | null) => {
    const made = await page.request.post('/api/orgs/G8/billets', { headers: H, data: { title, unit_id: unitId } });
    expect(made.ok(), await made.text()).toBeTruthy();
    return (await made.json()).id as string;
  };
  const everyUnit = await billet(null);
  const onlyLeft = await billet(left);
  const held = await page.request.put(`/api/org/units/${left}/members/${marine.id}`, { headers: H, data: { billet_id: everyUnit, assignment_end: '2027-02-26' } });
  expect(held.ok(), await held.text()).toBeTruthy();
  const billetNow = async () => ((await (await page.request.get(`/api/org/team/${marine.id}/personnel`)).json()).instances[0].assignments.find((a: { unit_id: string }) => a.unit_id === left).billet_id);

  await page.goto(`/team/roster?unit=${left}`);
  const row = page.getByRole('row').filter({ hasText: last });
  const dates = 'Their assignment start and end stay with the old team; set them again in the new one.';
  await row.getByRole('button', { name: `Move ${last} to another team` }).click();
  const move = page.getByRole('dialog', { name: `Move LCpl ${last}` });
  await expect(move.getByText(dates)).toBeVisible();
  await move.getByRole('button', { name: 'Cancel' }).click();
  await row.getByRole('checkbox', { name: `Select LCpl ${last}` }).check();
  await page.getByRole('region', { name: 'Selected Marines' }).getByRole('button', { name: 'Change one' }).click();
  const bulk = page.getByRole('dialog', { name: 'Change 1 Marine' });
  await bulk.getByRole('combobox').first().click();
  await expect(bulk.getByText(dates)).toHaveCount(0);
  await page.getByRole('option', { name: 'Move to another team' }).click();
  await expect(bulk.getByText(dates)).toBeVisible();
  await bulk.getByRole('combobox').nth(1).click();
  // Only the team beneath this view: the bulk change works inside the view it was opened on.
  await expect(page.getByRole('option')).toHaveText([`LT${tag}`]);
  await page.keyboard.press('Escape');
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await expect(bulk.getByRole('alert')).toHaveText('Choose the team to move them to.');
  await bulk.getByRole('button', { name: 'Cancel' }).click();

  // Saving a date alone keeps the billet they hold; the other one is chosen by name.
  await row.getByRole('button', { name: `Change ${last}’s billet` }).click();
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(dialog.getByLabel('Billet', { exact: true })).toHaveValue(title);
  await expect(dialog.getByRole('combobox', { name: 'Which billet' })).toContainText('every unit');
  await dialog.getByLabel('Checked in').fill('2026-10-20');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Check-in saved');
  expect(await billetNow()).toBe(everyUnit);
  await row.getByRole('button', { name: `Change ${last}’s billet` }).click();
  await dialog.getByRole('combobox', { name: 'Which billet' }).click();
  await page.getByRole('option', { name: `${title} · only LS${tag}` }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Billet saved');
  expect(await billetNow()).toBe(onlyLeft);
});

test('a supervisor offered again from the search already made, once the dialog is closed and opened, is the one chosen and saved', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const last = `Pryor${unique('')}`;
  const lastSup = `Hallow${unique('')}`;
  const marine = await marineInG8(page, browser, last);
  await marineInG8(page, browser, lastSup);
  // The first search reaches the server and any after it waits, so the second time the dialog opens, the names it offers
  // can only come from what the first search left in the query cache.
  let searches = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/api\/org\/units\/G8\/supervisor-candidates\?/, async (route) => { if (searches++ > 0) await held; await route.continue(); });
  await page.goto(`/team/${marine.id}`);
  await expect(page.getByRole('tab', { name: 'Personnel' })).toHaveAttribute('aria-selected', 'true');
  const change = page.getByRole('button', { name: `Change ${last}’s assignment in G8` });
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  const supervisor = dialog.getByRole('combobox', { name: 'Supervisor' });
  const option = dialog.getByRole('option', { name: new RegExp(lastSup) });
  await change.click();
  await supervisor.fill(lastSup);
  await expect(option).toBeVisible();
  await supervisor.press('Escape');
  await expect(supervisor).toHaveAttribute('aria-expanded', 'false');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  // Opened again, the same search is answered from the cache, and choosing the name it offers names them.
  await change.click();
  await supervisor.fill(lastSup);
  await option.click();
  await expect(dialog.getByLabel('Supervisor')).toHaveValue(new RegExp(lastSup));
  await expect(dialog.getByRole('button', { name: 'Clear the supervisor' })).toBeVisible();
  release();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Supervisor saved');
  await expect(page.getByRole('list', { name: /Leadership chain/ })).toContainText(lastSup);
});

test('a supervisor’s name typed and never chosen from the list is not saved as no supervisor, for one Marine or for several', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const last = `Quill${unique('')}`;
  const marine = await marineInG8(page, browser, last);
  const me = await (await page.request.get('/api/me')).json();
  const set = await page.request.put(`/api/org/units/G8/members/${marine.id}`, { headers: H, data: { supervisor_id: me.user.id } });
  expect(set.ok(), await set.text()).toBeTruthy();
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/org\/units\/G8\/(members|personnel)/.test(r.url())) sent.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  const notChosen = 'Choose a name from the list, or clear what you typed. A name that is only typed is not saved.';

  // One Marine: their supervisor is cleared to name another, whose name is typed and never chosen.
  await page.goto(`/team/${marine.id}`);
  await page.getByRole('button', { name: `Change ${last}’s assignment in G8` }).click();
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(dialog.getByLabel('Supervisor')).toHaveValue(/Bolger/);
  await dialog.getByRole('button', { name: 'Clear the supervisor' }).click();
  const supervisor = dialog.getByRole('combobox', { name: 'Supervisor' });
  await supervisor.fill('Bolge');
  await expect(dialog.getByRole('option', { name: /Bolger/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: notChosen })).toBeVisible();
  await expect(supervisor).toHaveAttribute('aria-invalid', 'true');
  expect(sent, 'nothing was saved').toEqual([]);
  // Chosen from the list, it is who they answer to already: the message goes, and there is nothing to change.
  await supervisor.click();
  await dialog.getByRole('option', { name: /Bolger/ }).click();
  await expect(dialog.getByText(notChosen)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Nothing changed.');
  await expect(page.getByRole('list', { name: /Leadership chain/ })).toContainText('Bolger');
  expect(sent, 'nothing was saved').toEqual([]);

  // Several Marines: the same typed name is not previewed or applied as clearing their supervisor.
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('row').filter({ hasText: last }).getByRole('checkbox', { name: `Select LCpl ${last}` }).check();
  await page.getByRole('region', { name: 'Selected Marines' }).getByRole('button', { name: 'Change one' }).click();
  const bulk = page.getByRole('dialog', { name: 'Change 1 Marine' });
  const next = bulk.getByRole('combobox', { name: 'New supervisor' });
  await next.fill('Bolge');
  await expect(bulk.getByRole('option', { name: /Bolger/ })).toBeVisible();
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await expect(bulk.getByRole('alert').filter({ hasText: notChosen })).toBeVisible();
  await expect(bulk.getByRole('region', { name: 'Preview' })).toHaveCount(0);
  expect(sent, 'nothing was asked').toEqual([]);
  // With the field cleared, the preview says what leaving it empty does.
  await next.fill('');
  await expect(bulk.getByText(notChosen)).toHaveCount(0);
  await bulk.getByRole('button', { name: 'Preview' }).click();
  await expect(bulk.getByRole('region', { name: 'Preview' })).toContainText('Would clear the supervisor.');
  await bulk.getByRole('button', { name: 'Cancel' }).click();
  expect(sent.filter((x) => !x.endsWith('/personnel/bulk')), 'only previews were asked').toEqual([]);
  await page.goto(`/team/${marine.id}`);
  await expect(page.getByRole('list', { name: /Leadership chain/ })).toContainText('Bolger');
});

test('a name typed for a supervisor is not saved as a draft either, and is not remembered once a newer draft is loaded over it', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const last = `Rudd${unique('')}`;
  const marine = await marineInG8(page, browser, last);
  const me = await (await page.request.get('/api/me')).json();
  const set = await page.request.put(`/api/org/units/G8/members/${marine.id}`, { headers: H, data: { supervisor_id: me.user.id } });
  expect(set.ok(), await set.text()).toBeTruthy();
  const made = await page.request.post('/api/drafts/forms', { headers: H, data: { kind: 'personnel_change', subject_id: marine.id, unit_id: 'G8', payload: { changes: { billet: 'Budget Analyst', reason: 'First version' } } } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const draft = await made.json() as { id: string; version: number };
  const notChosen = 'Choose a name from the list, or clear what you typed. A name that is only typed is not saved.';
  const supervisorNow = async () => ((await (await page.request.get(`/api/org/team/${marine.id}/personnel`)).json()) as { instances: Array<{ supervisor: { id: string } | null }> }).instances[0].supervisor?.id ?? null;
  expect(await supervisorNow()).toBe(me.user.id);

  await page.goto(`/team/${marine.id}?draft=${draft.id}`);
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(dialog.getByLabel('Why (optional)')).toHaveValue('First version');
  await dialog.getByRole('button', { name: 'Clear the supervisor' }).click();
  await dialog.getByRole('combobox', { name: 'Supervisor' }).fill('Oko');
  // Save draft with the name typed and nobody chosen: refused at the field, and the draft is not saved again.
  const saves: string[] = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes(`/api/drafts/forms/${draft.id}`)) saves.push(r.url()); });
  await dialog.getByRole('button', { name: 'Save draft' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: notChosen })).toBeVisible();
  expect(saves, 'the draft was not saved with a name nobody chose').toEqual([]);

  // The draft is saved again elsewhere; discarding it here is refused, and the newer version is loaded over the form.
  const elsewhere = await page.request.put(`/api/drafts/forms/${draft.id}`, { headers: H, data: { payload: { changes: { billet: 'Budget Analyst', reason: 'Written on the other device' } }, version: draft.version } });
  expect(elsewhere.ok(), await elsewhere.text()).toBeTruthy();
  await dialog.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('dialog', { name: 'Discard this draft?' }).getByRole('button', { name: 'Discard', exact: true }).click();
  await dialog.getByRole('button', { name: 'Load the newer version' }).click();
  await expect(dialog.getByLabel('Why (optional)')).toHaveValue('Written on the other device');
  await expect(dialog.getByLabel('Supervisor')).toHaveValue(/Bolger/);
  // The name typed before is on no screen now. An emptied field clears the supervisor, as the form says.
  await dialog.getByRole('button', { name: 'Clear the supervisor' }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByText(notChosen)).toHaveCount(0);
  await expect.poll(supervisorNow).toBeNull();
});

test('on a narrow phone the supervisor search shows a Marine’s name whole beside a long unit name', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  // A section with a long name and no short name: the search names a Marine by the deepest unit they are in.
  const unitName = `Financial Management Resource Office Disbursing Detachment ${unique('')}`;
  const made = await page.request.post('/api/org/units', { headers: H, data: { name: unitName, echelon: 'section', parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const section = await made.json() as { id: string };
  const last = `Nye${unique('')}`;
  const offered = await marineInG8(page, browser, last);
  const added = await page.request.post(`/api/org/units/${section.id}/members`, { headers: H, data: { user_id: offered.id, role_id: null } });
  expect(added.ok(), await added.text()).toBeTruthy();
  const marine = await marineInG8(page, browser, `Orr${unique('')}`);

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/team/${marine.id}`);
  await page.getByRole('button', { name: /’s assignment in G8$/ }).click();
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await dialog.getByRole('combobox', { name: 'Supervisor' }).fill(last);
  const option = dialog.getByRole('option', { name: new RegExp(last) });
  await expect(option).toBeVisible();
  await expect(option).toContainText('Financial Management Resource Office');
  const name = option.locator('span').first();
  await expect(name).toHaveText(`LCpl Sam ${last}`);
  const [shown, whole] = await name.evaluate((el) => [el.clientWidth, el.scrollWidth]);
  expect(shown, 'the name is not cut short by the unit beside it').toBeGreaterThanOrEqual(whole);
  expect(whole).toBeGreaterThan(60);
  await noSidewaysScroll(page, 'the supervisor search with a long unit name');
});

test('a name the enroll search offers again from what it already found, after the roster was left and opened, is the one enrolled', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('');
  const made = await page.request.post('/api/org/units', { headers: H, data: { name: `Far Section ${tag}`, short_name: `FS${tag}`, echelon: 'section', parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const far = (await made.json()).id as string;
  const last = `Quill${tag}`;
  const marine = await marineInG8(page, browser, last);
  const moved = await page.request.post(`/api/org/units/G8/members/${marine.id}/move`, { headers: H, data: { to: far } });
  expect(moved.ok(), await moved.text()).toBeTruthy();

  await page.goto('/team/roster?unit=G8');
  const open = page.getByRole('button', { name: 'Enroll an existing account' });
  const enroll = page.getByRole('dialog', { name: 'Enroll in G8' });
  const find = enroll.getByRole('combobox', { name: 'Find by username or name' });
  const option = enroll.getByRole('option', { name: new RegExp(last) });
  await open.click();
  await find.fill(last);
  await expect(option).toBeVisible();
  await enroll.getByRole('button', { name: 'Cancel' }).click();
  // Away from the roster to a Marine's page and back, inside the app: the same search is answered from what the first
  // one found.
  await page.getByRole('table', { name: 'Roster' }).getByRole('link').first().click();
  await expect(page).not.toHaveURL(/\/team\/roster/);
  await page.goBack();
  await expect(page.getByRole('table', { name: 'Roster' })).toBeVisible();
  await open.click();
  await find.fill(last);
  await option.click();
  await expect(enroll.getByRole('button', { name: `Change from ${last} to someone else` })).toBeVisible();
  await expect(enroll.getByText(`@${marine.username}`)).toBeVisible();
  await enroll.getByRole('button', { name: 'Cancel' }).click();
});

test('Workload shows who left and who joined, and their documents back in Unassigned, on the way back from the roster', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('');
  const last = `Ruiz${tag}`;
  const marine = await marineInG8(page, browser, last);
  // Someone in a team under G8, whom the enroll search offers.
  const made = await page.request.post('/api/org/units', { headers: H, data: { name: `Near Section ${tag}`, short_name: `NS${tag}`, echelon: 'section', parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const joining = `Quill${tag}`;
  const other = await marineInG8(page, browser, joining);
  const moved = await page.request.post(`/api/org/units/G8/members/${other.id}/move`, { headers: H, data: { to: (await made.json()).id } });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  // One document of G8's, held by the Marine who leaves.
  const item = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic roster check', reference: unique('LEAVES-') } });
  expect(item.ok(), await item.text()).toBeTruthy();
  const context = await browser.newContext();
  const signedIn = await context.request.post('/api/auth/login', { headers: H, data: { username: marine.username, password: PASSWORD } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  const claimed = await context.request.post(`/api/work/items/${(await item.json()).id}/claim`, { headers: H, data: {} });
  expect(claimed.ok(), await claimed.text()).toBeTruthy();
  await context.close();

  let asked = 0;
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/work/workload') asked += 1; });
  await page.goto('/team/workload?unit=G8');
  const workload = page.getByRole('table', { name: 'Workload and recorded contributions by person' });
  const unassigned = page.locator('.card').filter({ has: page.getByText('Unassigned', { exact: true }) }).locator('.stat-value');
  await expect(workload.getByRole('row').filter({ hasText: last }).getByRole('cell').nth(1)).toHaveText('1');
  const before = Number(await unassigned.textContent());
  expect(asked, 'read once on opening').toBe(1);

  // By the links in the page: a reload would read everything again whatever the roster did.
  const to = (name: string) => page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name, exact: true }).click();
  await to('Roster');
  await page.getByRole('button', { name: `Remove ${last} from G8` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await confirmSudoIfAsked(page);
  await toast(page, /1 held item is back in the queue/);
  await to('Workload');
  await expect(workload).toBeVisible();
  await expect(workload.getByRole('row').filter({ hasText: last })).toHaveCount(0);
  await expect(unassigned).toHaveText(String(before + 1));
  expect(asked, 'read again after the change, and only once').toBe(2);

  await to('Roster');
  await page.getByRole('button', { name: 'Enroll an existing account' }).click();
  const enroll = page.getByRole('dialog', { name: 'Enroll in G8' });
  await enroll.getByRole('combobox', { name: 'Find by username or name' }).fill(joining);
  await enroll.getByRole('option', { name: new RegExp(joining) }).click();
  await enroll.getByRole('button', { name: 'Enroll', exact: true }).click();
  await confirmSudoIfAsked(page);
  await toast(page, `${joining} enrolled in G8.`);
  await to('Workload');
  await expect(workload.getByRole('row').filter({ hasText: joining })).toBeVisible();
  await expect.poll(() => asked, { message: 'read again after enrolling a Marine' }).toBe(3);
});

test('one change on a Marine’s page reads their record once, so the access log has one entry for it', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const last = `Okoro${unique('')}`;
  const marine = await marineInG8(page, browser, last);
  expect((await page.request.post('/api/orgs/G8/duty-types/standard', { headers: H })).ok()).toBeTruthy();
  expect((await page.request.post('/api/__test/duty-scoring?org=G8', { headers: H })).ok()).toBeTruthy();
  // A duty the Marine recorded, for the leader to decide.
  const own = await browser.newContext();
  expect((await own.request.post('/api/auth/login', { headers: H, data: { username: marine.username, password: PASSWORD } })).ok()).toBeTruthy();
  const types = (await (await own.request.get('/api/record/duty/options')).json()).types as Array<{ id: string; code: string }>;
  const watch = `Phone watch ${unique('')}`;
  const stood = await own.request.post('/api/records/duties', { headers: H, data: { duty_type_id: types.find((t) => t.code === 'DNCO')!.id, unit_id: 'G8', title: watch, date: instanceDay(6), start_time: '0800', end_date: instanceDay(6), end_time: '1600', visibility: 'unit' } });
  expect(stood.ok(), await stood.text()).toBeTruthy();
  await own.close();

  const reads = { personnel: 0, record: 0 };
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (r.method() !== 'GET') return;
    if (pathname === `/api/org/team/${marine.id}/personnel`) reads.personnel += 1;
    if (pathname === `/api/org/team/${marine.id}`) reads.record += 1;
  });
  // What the last step read, once the page has gone quiet, so that a second request sent after the first is counted.
  const quiet = network(page);
  const since = async () => {
    await quiet();
    const seen = { ...reads };
    reads.personnel = 0; reads.record = 0;
    return seen;
  };
  await page.goto(`/team/${marine.id}`);
  await expect(page.getByRole('tab', { name: /^Activities/ })).toContainText('0');
  expect(await since(), 'on opening').toEqual({ personnel: 1, record: 1 });

  const billet = unique('Fiscal Clerk ');
  await page.getByRole('button', { name: `Change ${last}’s assignment in G8` }).click();
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await dialog.getByLabel('Billet', { exact: true }).fill(billet);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Billet saved');
  await expect(page.getByRole('list', { name: 'Assignments' })).toContainText(billet);
  expect(await since(), 'after a new billet').toEqual({ personnel: 1, record: 1 });

  await page.getByRole('button', { name: 'Record duty' }).first().click();
  const form = page.getByRole('dialog', { name: 'Record duty' });
  await form.getByLabel('Duty type').click();
  await page.getByRole('option', { name: 'SAF (SAF)', exact: true }).click();
  await form.getByLabel('Start date').fill(instanceDay(4));
  await form.getByLabel('Start time').fill('0800');
  await form.getByLabel('End time').fill('1600');
  await form.getByRole('button', { name: 'Record duty' }).click();
  await toast(page, /^Duty recorded for /);
  const row = page.getByRole('row').filter({ hasText: 'SAF' });
  await expect(row).toContainText('Submitted');
  expect(await since(), 'after a duty').toEqual({ personnel: 1, record: 1 });

  // Decided in the open dialog, which goes on to show the duty as it now stands.
  await page.getByRole('row').filter({ hasText: watch }).getByRole('button', { name: 'Review' }).click();
  const duty = page.getByRole('dialog', { name: watch });
  await duty.getByRole('button', { name: /^Approve 3 points for .+$/ }).click();
  await toast(page, 'Approved for 3 points.');
  await expect(duty.getByRole('region', { name: 'Review history' })).toContainText('Approved by You');
  await expect(duty.getByRole('button', { name: /^Approve 3 points for .+$/ })).toHaveCount(0);
  expect(await since(), 'after a decision').toEqual({ personnel: 1, record: 1 });
  await expect(duty.getByRole('button', { name: 'Reopen…' }), 'still as it was decided').toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('row').filter({ hasText: watch })).toContainText('Approved');
});

test('a Marine’s page lists an entry as it is after a leader corrected it, and no longer once they deleted it', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('');
  const marine = await marineInG8(page, browser, `Vance${tag}`);
  const own = await browser.newContext();
  expect((await own.request.post('/api/auth/login', { headers: H, data: { username: marine.username, password: PASSWORD } })).ok()).toBeTruthy();
  const title = `Reconciled a travel voucher ${tag}`;
  const made = await own.request.post('/api/records/activities', { headers: H, data: { title, date: instanceDay(), dollar_amount: 1200, dollar_type: 'reconciled', visibility: 'unit', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await own.close();

  await page.goto(`/team/${marine.id}?tab=activities`);
  const row = page.getByRole('table', { name: 'Shared activities' }).getByRole('row').filter({ hasText: title });
  await expect(row).toContainText('$1,200');
  await row.getByRole('link').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit activity' });
  await edit.getByLabel('Transaction value').fill('2100');
  await edit.getByRole('button', { name: /^Save/ }).click();
  await expect(edit).toHaveCount(0);
  // Back inside the app: a reload would read everything again whatever the change did.
  await page.goBack();
  await expect(row).toContainText('$2,100');

  await row.getByRole('link').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await toast(page, 'Entry deleted.');
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole('tab', { name: /^Activities/ })).toContainText('0');
  await expect(row).toHaveCount(0);
  // The Personnel tab counts the same entries from a read of its own, and says the same number as the tab above it.
  await page.getByRole('tab', { name: 'Personnel', exact: true }).click();
  await expect(page.getByRole('main').getByRole('button', { name: /^Activities/ })).toHaveText('Activities0');
});

test('a leader whose form is older than another leader’s change is told both choices before one replaces the other', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const last = `Mills${unique('')}`;
  const [ortiz, vance] = [`Ortiz${unique('')}`, `Vance${unique('')}`];
  const marine = await marineInG8(page, browser, last);
  const first = await marineInG8(page, browser, ortiz);
  await marineInG8(page, browser, vance);
  await page.goto('/team/roster?unit=G8');
  const row = page.getByRole('row').filter({ hasText: last });
  await row.getByRole('button', { name: `Change ${last}’s billet` }).click();
  const dialog = page.getByRole('dialog', { name: /billet and assignment/ });
  await expect(dialog.getByRole('combobox', { name: 'Supervisor' })).toHaveValue('');

  // While the form is open, someone else names a supervisor and a check-in day.
  const theirs = await page.request.put(`/api/org/units/G8/members/${marine.id}`, { headers: H, data: { supervisor_id: first.id, checked_in_on: '2026-10-01' } });
  expect(theirs.ok(), await theirs.text()).toBeTruthy();

  await dialog.getByRole('combobox', { name: 'Supervisor' }).fill(vance);
  await dialog.getByRole('option', { name: new RegExp(vance) }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const told = dialog.getByRole('alert');
  await expect(told).toContainText(`Supervisor: their record now says LCpl Sam ${ortiz}, and you entered LCpl Sam ${vance}.`);
  await expect(told, 'only the field both changed').not.toContainText('Checked in');
  await expect(dialog.getByLabel('Supervisor')).toHaveValue(new RegExp(vance));
  // The roster behind the form has caught up with the other change.
  await expect(page.locator('tr').filter({ hasText: last })).toContainText(ortiz);
  expect(serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations), 'the form with both choices').toEqual([]);

  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Supervisor saved');
  await expect(row).toContainText(vance);
  await expect(row, 'the other change is kept').toContainText('In 01 Oct 26');
});

test('choosing more Marines than one change takes says so in the selection bar before the form is filled in', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = `Avery${unique('')}`;
  await marineInG8(page, browser, last);
  // The roster as the server gives it, made long: two hundred and fifty Marines the reader manages.
  await page.route('**/api/org/units/G8/personnel', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const one = body.rows.find((r: { last_name: string }) => r.last_name === last);
    body.rows = Array.from({ length: 250 }, (_, i) => ({ ...one, id: `${one.id}-${i}`, last_name: `Roster${String(i).padStart(3, '0')}` }));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('button', { name: 'Show 100 more' }).click();
  await page.getByRole('button', { name: 'Show 50 more' }).click();
  await page.getByRole('checkbox', { name: 'Select everyone shown' }).check();
  const bar = page.getByRole('region', { name: 'Selected Marines' });
  // Said under the bar, which stays one row, and to whoever cannot see it as what the button that is off is about.
  const limit = page.getByText('Select up to 200 Marines to change together.');
  await expect(bar).toContainText('250 selected');
  await expect(limit).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Change all 250' })).toBeDisabled();
  await expect(bar.getByRole('button', { name: 'Change all 250' })).toHaveAccessibleDescription('Select up to 200 Marines to change together.');
  expect(serious((await new AxeBuilder({ page }).include('[aria-label="Selected Marines"]').analyze()).violations), 'the selection bar').toEqual([]);
  // The roster is as long as its page: at its last Marine the bar is still in view, beside the table and on a narrow screen.
  const size = page.viewportSize()!;
  await page.getByRole('checkbox', { name: 'Select LCpl Roster249' }).scrollIntoViewIfNeeded();
  await expect(bar.getByText('250 selected')).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 500, height: 800 });
  await page.getByRole('checkbox', { name: 'Select LCpl Roster249' }).scrollIntoViewIfNeeded();
  await expect(bar.getByText('250 selected')).toBeInViewport({ ratio: 1 });
  expect((await bar.boundingBox())!.height, 'one row, the sentence under it').toBeLessThanOrEqual(76);
  await page.setViewportSize(size);
  await page.evaluate(() => window.scrollTo(0, 0));
  // Nobody is left out unless the reader says so, and the keyboard stays with the bar when that button goes.
  await page.getByRole('button', { name: 'Keep the first 200' }).click();
  await expect(bar).toBeFocused();
  await expect(bar).toContainText('200 selected');
  await expect(limit).toHaveCount(0);
  await expect(bar.getByRole('button', { name: 'Change all 200' })).toBeEnabled();
  await expect(page.getByRole('checkbox', { name: 'Select LCpl Roster199' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Select LCpl Roster200' })).not.toBeChecked();
});

test('Ending in 90 days lists assignments still to end, as the unit dashboard counts them, and not one that ended', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const [past, coming] = [`Stone${unique('')}`, `Quill${unique('')}`];
  for (const [last, end] of [[past, instanceDay(400)], [coming, instanceDay(-30)]] as const) {
    const { id } = await marineInG8(page, browser, last);
    const set = await page.request.put(`/api/org/units/G8/members/${id}`, { headers: H, data: { assignment_end: end } });
    expect(set.ok(), await set.text()).toBeTruthy();
  }
  await page.goto('/team/roster?unit=G8');
  const tab = page.getByRole('tab', { name: /^Ending in 90 days/ });
  await tab.click();
  await expect(page.getByRole('row').filter({ hasText: coming })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: past })).toHaveCount(0);
  const listed = Number((await tab.textContent())!.match(/\((\d+)\)/)![1]);
  await page.goto('/team/dashboard?unit=G8&show=personnel');
  await expect(page.getByRole('button', { name: new RegExp(`^Assignment ends in 90 days: ${listed}\\.`) })).toBeVisible();
});

test('a press under an open list of names lands, though the list folds away and the dialog shrinks', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const results = Array.from({ length: 5 }, (_, i) => ({ id: `person-${i + 1}`, username: `example${i + 1}`, last_name: `Example ${i + 1}`, first_name: 'Pat', rank_abbr: 'LCpl' }));
  await page.route(/\/api\/org\/directory\?/, (route) => route.fulfill({ json: { results, more: false } }));
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('button', { name: 'Enroll an existing account' }).click();
  const enroll = page.getByRole('dialog', { name: 'Enroll in G8' });
  await enroll.getByRole('combobox', { name: 'Find by username or name' }).fill('ex');
  await expect(enroll.getByRole('option')).toHaveCount(5);
  await enroll.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await pressAndHold(page, enroll.getByRole('button', { name: 'Cancel', exact: true }));
  await expect(enroll).toBeHidden();
});

test('a Marine is found on the roster and in Search by a name typed in either order, or with its rank', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Van Dyke');
  const marine = await marineInG8(page, browser, last);
  await page.goto('/team/roster?unit=G8');
  const row = page.locator(`[data-person="${marine.id}"]`);
  await expect(row).toBeVisible();
  for (const typed of [`Sam ${last}`, `${last}, Sam`, `LCpl ${last}`, `LCpl ${last}, Sam`]) {
    await page.getByLabel('Search roster').fill(`${typed} nobody`);
    await expect(row, 'every word counts').toHaveCount(0);
    await page.getByLabel('Search roster').fill(typed);
    await expect(row, typed).toBeVisible();
  }
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog');
  for (const typed of [`Sam ${last}`, `LCpl ${last}, Sam`]) {
    await palette.getByRole('combobox').fill(typed);
    await expect(palette.getByRole('option', { name: new RegExp(`^LCpl ${last}, Sam`) }), typed).toBeVisible();
  }
});

test('whoever is typing again before the list they left has folded away is still offered people', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const results = Array.from({ length: 5 }, (_, i) => ({ id: `person-${i + 1}`, username: `example${i + 1}`, last_name: `Example ${i + 1}`, first_name: 'Pat', rank_abbr: 'LCpl' }));
  await page.route(/\/api\/org\/directory\?/, (route) => route.fulfill({ json: { results, more: false } }));
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('button', { name: 'Enroll an existing account' }).click();
  const enroll = page.getByRole('dialog', { name: 'Enroll in G8' });
  const field = enroll.getByRole('combobox', { name: 'Find by username or name' });
  await field.fill('ex');
  await expect(enroll.getByRole('option')).toHaveCount(5);
  // A press elsewhere takes the focus, and on a page that is busy the person is back and typing before the list folds.
  await field.evaluate((el: HTMLInputElement) => {
    const mouse = (type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons: type === 'mousedown' ? 1 : 0 }));
    mouse('mousedown');
    el.blur();
    mouse('mouseup');
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'exam');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return new Promise((done) => { window.setTimeout(done, 50); });
  });
  await expect(field).toHaveValue('exam');
  await expect(enroll.getByRole('option')).toHaveCount(5);
});
