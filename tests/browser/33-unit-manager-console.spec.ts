import { readFile } from 'node:fs/promises';
import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, holdAnswer, joinUnit, loginAs, logout, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * The Unit Manager console's structure and configuration pages (ADR-0012): each opens and reads cleanly to
 * assistive technology at every width, a Unit Manager runs billets, duty types and their scoring, training requirements,
 * teams and work settings from them, and a Unit Auditor sees the same pages without a control that changes anything.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const PAGES: Array<[string, string]> = [
  ['units', 'Units and teams'], ['billets', 'Billets'], ['unit-roles', 'Unit roles'], ['duty', 'Duty'], ['training', 'Training'],
  ['error-reports', 'Error reports'], ['work', 'Work and reports'], ['data', 'Imports and exports'], ['audit', 'Audit trail'], ['settings', 'Settings'],
];

async function openConsole(page: Page, path: string, heading: string) {
  await page.goto(`/console/G8/${path}`);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
}
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

test('the configuration pages open for a Lead Unit Manager and have no serious accessibility violations', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await openConsole(page, '', OPERATOR.unit_name);
  for (const [, label] of PAGES) await expect(sections.getByRole('link', { name: label, exact: true })).toBeVisible();
  for (const [path, heading] of PAGES) {
    await openConsole(page, path, heading);
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
    expect(serious(results.violations), `/console/G8/${path}`).toEqual([]);
  }
  await openConsole(page, 'settings', 'Settings');
  await expect(page.getByRole('heading', { name: 'Set by Vantage' })).toBeVisible();
  // The shorter limit goes with a Vantage staff role, not with the console: a Unit Manager has everyone's.
  await expect(page.locator('dl > div').filter({ hasText: 'Idle sign-out' }).locator('dd')).toHaveText('15 min, 10 min for Vantage staff');
});

test('a Unit Manager lists a billet, sees it vacant, and assigns it to a member of the unit', async ({ page, request }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Billeted');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username: last.toLowerCase(), password: PASSWORD, first_name: 'Pat', last_name: last, rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  await joinUnit(page.request, request);

  const title = unique('Budget Analyst ');
  await openConsole(page, 'billets', 'Billets');
  await page.getByRole('button', { name: 'New billet' }).click();
  const dialog = page.getByRole('dialog', { name: 'New billet' });
  await dialog.getByLabel('Title', { exact: true }).fill(title);
  await dialog.getByLabel(/^Code/).fill('0105');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Billet added.');
  await expect(page.getByRole('cell', { name: title, exact: true })).toBeVisible();

  const roster = page.getByRole('list', { name: 'Billet roster' });
  const line = roster.getByRole('listitem').filter({ hasText: title });
  await expect(line).toContainText('Vacant');
  await line.getByRole('button', { name: `Assign ${title}` }).click();
  const assign = page.getByRole('dialog', { name: `Assign ${title}` });
  await assign.getByRole('combobox').click();
  await page.getByRole('option', { name: new RegExp(last) }).click();
  await assign.getByRole('button', { name: 'Assign' }).click();
  await toast(page, `${title} assigned.`);
  await expect(line).toContainText(last);
  await expect(line).not.toContainText('Vacant');

  await page.getByRole('button', { name: `Retire ${title}` }).click();
  await toast(page, /Billet retired/);
  await page.getByRole('button', { name: `Restore ${title}` }).click();
  await toast(page, 'Billet restored.');
});

test('a billet someone else gave the member while the dialog was open is named before this one replaces it', async ({ page, request }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Overtaken');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username: last.toLowerCase(), password: PASSWORD, first_name: 'Pat', last_name: last, rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const { user: { id } } = await (await request.get('/api/me')).json();
  await joinUnit(page.request, request);
  const [title, theirs] = [unique('Budget Analyst '), unique('Fiscal Clerk ')];
  const made = await page.request.post('/api/orgs/G8/billets', { headers: H, data: { title, unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await openConsole(page, 'billets', 'Billets');
  const line = page.getByRole('list', { name: 'Billet roster' }).getByRole('listitem').filter({ hasText: title });
  await line.getByRole('button', { name: `Assign ${title}` }).click();
  const assign = page.getByRole('dialog', { name: `Assign ${title}` });
  await assign.getByRole('combobox').click();
  await page.getByRole('option', { name: new RegExp(last) }).click();

  // Another leader gives them a billet of their own words while this dialog is open.
  const first = await page.request.put(`/api/org/units/G8/members/${id}`, { headers: H, data: { billet: theirs } });
  expect(first.ok(), await first.text()).toBeTruthy();

  await assign.getByRole('button', { name: 'Assign' }).click();
  await expect(assign.getByRole('alert')).toContainText(`${theirs} was given to them after you opened this. Press Assign again to replace it.`);
  await expect(assign.getByRole('button', { name: 'Assign' })).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('[data-toasts]'), 'said once, where it is put right').not.toContainText('Open it again');
  await expect(page.locator('ul[aria-label="Billet roster"] > li').filter({ hasText: title }), 'nothing was replaced unseen').toContainText('Vacant');

  await assign.getByRole('button', { name: 'Assign' }).click();
  await toast(page, `${title} assigned.`);
  await expect(line).toContainText(last);
});

test('an answer that comes after its dialog was cancelled leaves alone the one opened since', async ({ page, request }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Latecomer');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username: last.toLowerCase(), password: PASSWORD, first_name: 'Pat', last_name: last, rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  await joinUnit(page.request, request);
  await openConsole(page, 'billets', 'Billets');
  const [first, second] = [unique('Fiscal Clerk '), unique('Audit Clerk ')];
  const dialog = page.getByRole('dialog', { name: 'New billet' });
  const title = dialog.getByLabel('Title', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save' });
  const added = await holdAnswer(page, /\/api\/orgs\/G8\/billets$/);
  await page.getByRole('button', { name: 'New billet' }).click();
  await title.fill(first);
  await save.click();
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'New billet' }).click();
  await title.fill(second);
  await expect(save, 'what the first is waiting for does not keep this one busy').not.toHaveAttribute('aria-busy', 'true');
  added();
  await toast(page, 'Billet added.');
  await expect(page.locator('td').filter({ hasText: first })).toHaveCount(1);
  await expect(title, 'nor does its answer close it').toHaveValue(second);
  await save.click();
  await expect(page.getByRole('cell', { name: second, exact: true })).toBeVisible();

  // Refused late, it is told in the words for somebody who has left it, and marks nothing in the one opened since.
  const refused = await holdAnswer(page, /\/api\/org\/units\/G8\/members\/[^/]+$/, { method: 'PUT', answered: (route) => route.fulfill({ status: 409, json: { error: 'Someone changed this assignment after you opened it, so nothing was saved. Open it again to see what it says now.', code: 'assignment_changed', current: { billet: 'Budget Chief', billet_id: null } } }) });
  const assign = async (billet: string) => {
    await page.getByRole('list', { name: 'Billet roster' }).getByRole('button', { name: `Assign ${billet}` }).click();
    const box = page.getByRole('dialog', { name: `Assign ${billet}` });
    await box.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(last) }).click();
    return box;
  };
  const one = await assign(first);
  await one.getByRole('button', { name: 'Assign' }).click();
  await expect(one.getByRole('button', { name: 'Assign' })).toHaveAttribute('aria-busy', 'true');
  await one.getByRole('button', { name: 'Cancel' }).click();
  const other = await assign(second);
  refused();
  await expect(page.locator('[data-toasts]')).toContainText('Open it again to see what it says now.');
  await expect(other).toBeVisible();
  await expect(other).not.toContainText('Budget Chief');
});

test('a Unit Manager starts the duty list, adds training and changes the claim window within its limits', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openConsole(page, 'duty', 'Duty');
  const standard = page.getByRole('button', { name: 'Add the standard list' });
  if (await standard.isVisible()) { await standard.click(); await toast(page, /Added \d+ duty types/); }
  await expect(page.getByRole('cell', { name: 'Funeral Detail', exact: true })).toBeVisible();
  const duty = unique('Gate Sentry ');
  await page.getByRole('button', { name: 'New duty type' }).click();
  const dutyDialog = page.getByRole('dialog', { name: 'New duty type' });
  await dutyDialog.getByLabel('Name', { exact: true }).fill(duty);
  await dutyDialog.getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Duty type added.');
  await page.getByRole('button', { name: `Retire ${duty}` }).click();
  await expect(page.getByRole('row').filter({ hasText: duty })).toContainText('Retired');

  await openConsole(page, 'training', 'Training');
  const course = unique('Fiscal Law ');
  await page.getByRole('button', { name: 'New requirement' }).click();
  const trainingDialog = page.getByRole('dialog', { name: 'New training requirement' });
  await trainingDialog.getByLabel('Title', { exact: true }).fill(course);
  // Words with the number are refused at the field: saved, the requirement would be one that never comes round again.
  const recurs = trainingDialog.getByLabel('Recurs every');
  await recurs.fill('12 months');
  await expect(trainingDialog.getByRole('alert').filter({ hasText: 'That is not a number.' })).toBeVisible();
  await expect(trainingDialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await recurs.fill('12');
  await trainingDialog.getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Requirement added.');
  await expect(page.getByRole('row').filter({ hasText: course })).toContainText('Every year');

  await openConsole(page, 'work', 'Work and reports');
  const hours = page.getByLabel('A claim lapses after');
  // The work queue's Save comes first; the report default's second.
  const save = page.getByRole('button', { name: 'Save' }).first();
  await hours.fill('2');
  await expect(page.getByRole('alert').filter({ hasText: 'Between 4 and 336 hours.' })).toBeVisible();
  await expect(save).toBeDisabled();
  await hours.fill('48');
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/orgs/G8/configuration/settings', async (route) => { sent += 1; await held; await route.continue(); });
  await save.click();
  await expect(save, 'it says it is on its way').toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('button', { name: 'Save as draft' }).first()).toBeDisabled();
  await save.click({ force: true });
  // Before the page has been read again.
  const read = await holdAnswer(page, /\/api\/orgs\/G8\/configuration$/, { method: 'GET' });
  release();
  await toast(page, 'Saved. The next sweep uses it.');
  expect(sent, 'the second press sends nothing').toBe(1);
  await expect(hours, 'what was saved, not what stood before it').toHaveValue('48');
  await expect(save).toBeDisabled();
  read();
  await page.reload();
  await confirmSudoIfAsked(page);
  await expect(page.getByLabel('A claim lapses after')).toHaveValue('48');
  // A correction typed while a save is on its way is still there to be saved once the answer is in.
  const corrected = await holdAnswer(page, /\/api\/orgs\/G8\/configuration\/settings$/, { method: 'PATCH' });
  await hours.fill('60');
  await save.click();
  await hours.fill('96');
  corrected();
  await expect(save).not.toHaveAttribute('aria-busy', 'true');
  await expect(hours).toHaveValue('96');
  await expect(save).toBeEnabled();
  // Back to the default, for the specs that follow.
  const reset = await page.request.patch('/api/orgs/G8/configuration/settings', { headers: H, data: { work: { claimExpiryHours: 72 } } });
  expect(reset.ok(), await reset.text()).toBeTruthy();
});

test('a Unit Manager publishes a duty scoring version after trying it, and it is on the record', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openConsole(page, 'duty', 'Duty');
  const standard = page.getByRole('button', { name: 'Add the standard list' });
  if (await standard.isVisible()) { await standard.click(); await toast(page, /Added \d+ duty types/); }
  await page.getByRole('button', { name: 'New version' }).click();
  const dialog = page.getByRole('dialog', { name: 'New scoring version' });
  // Checked as it opens: axe counts a label scrolled out of view inside the dialog as hidden.
  await expect(dialog.getByLabel('Takes effect')).toBeVisible();
  const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
  expect(serious(results.violations), 'the new scoring version dialog').toEqual([]);
  await dialog.getByRole('combobox', { name: 'How DNCO is scored', exact: true }).click();
  await page.getByRole('option', { name: 'Fixed', exact: true }).click();
  await dialog.getByLabel('Points for DNCO', { exact: true }).fill('5');
  const multipliers = dialog.getByRole('group', { name: 'Multipliers' });
  await multipliers.getByRole('checkbox', { name: 'Holiday' }).check();
  await multipliers.getByLabel('Holiday multiplier').fill('1.5');
  const trial = dialog.getByRole('group', { name: 'Try it' });
  await trial.getByRole('combobox').click();
  await page.getByRole('option', { name: 'DNCO', exact: true }).click();
  await trial.getByRole('checkbox', { name: 'Holiday' }).check();
  await expect(dialog.getByTestId('scoring-trial')).toContainText('7.5 points');

  const publish = dialog.getByRole('button', { name: 'Publish' });
  await expect(publish).toBeDisabled();
  const note = unique('Policy letter ');
  await dialog.getByLabel('Why it changes').fill(note);
  await publish.click();
  await toast(page, 'Scoring version published.');
  const versions = page.getByRole('list', { name: 'Scoring versions' });
  const item = versions.getByRole('listitem').filter({ hasText: note });
  // It takes effect tomorrow at the soonest, so it is scheduled, and can be withdrawn until then; it stays on the record.
  await expect(item).toContainText('Scheduled');
  await expect(item).toContainText(OPERATOR.last_name);
  await item.getByRole('button', { name: /^Withdraw version / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Withdraw' }).click();
  await toast(page, /withdrawn/);
  await expect(item).toContainText('Withdrawn');
});

test('a Unit Manager creates a team beneath a unit, finds it under Teams, and archives it', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openConsole(page, 'units', 'Units and teams');
  const team = unique('Alpha Team ');
  await page.getByRole('button', { name: 'New team' }).click();
  const dialog = page.getByRole('dialog', { name: 'New team' });
  await dialog.getByLabel('Name', { exact: true }).fill(team);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await toast(page, `${team} created.`);
  await page.getByRole('tab', { name: 'Teams' }).click();
  const row = page.getByRole('row').filter({ hasText: team });
  // The Lead Unit Manager here also leads G8 through the chain of command, so the team they create is theirs to lead.
  await expect(row).toContainText('Fire Team');
  await expect(row).toContainText(OPERATOR.last_name);
  await row.getByRole('button', { name: `Archive ${team}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await toast(page, 'Unit archived.');
});

test('the Unit Instance’s audit trail filters on the server by action', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // Something to find.
  const made = await page.request.post('/api/orgs/G8/billets', { headers: H, data: { title: unique('Audited Billet ') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await openConsole(page, 'audit', 'Audit trail');
  await expect(page.getByRole('combobox', { name: 'Unit' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Action' }).click();
  await page.getByRole('option', { name: 'Billet created' }).click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText(/shown, filtered/)).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toContainText('Billet created');
  for (const text of await rows.allInnerTexts()) expect(text).toContain('Billet created');
  // A billet is unit administration (ADR-0013), and the category filter agrees.
  await expect(rows.first()).toContainText('Unit administration');
  await page.getByRole('combobox', { name: 'Category' }).click();
  await page.getByRole('option', { name: 'Enterprise administration' }).click();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Nothing matches')).toBeVisible();
});

test('the data inventory export asks for a lapsed confirmation again and saves the inventory, never a refusal', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const me = await (await page.request.get('/api/me')).json();
  await openConsole(page, 'privacy', 'Privacy inventory');
  const exportButton = page.getByRole('button', { name: 'Export for the PIA' });
  await expect(exportButton).toBeVisible();
  const saved: string[] = [];
  page.on('download', (d) => saved.push(d.suggestedFilename()));

  // The page stays open past the ten minutes a sign-in confirms it is the person for.
  expect((await page.request.post(`/api/__test/end-step-up?user=${me.user.id}`)).ok()).toBeTruthy();
  await exportButton.click();
  const sudo = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(sudo).toBeVisible();
  expect(saved, 'nothing is saved before the confirmation').toEqual([]);
  await sudo.getByLabel('Current password').fill(PASSWORD);
  const downloading = page.waitForEvent('download');
  await sudo.getByRole('button', { name: 'Confirm' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('vantage-data-inventory.md');
  const text = await readFile(await file.path(), 'utf8');
  expect(text).toMatch(/^# Data inventory/);
  expect(text).not.toContain('sudo_required');
  await toast(page, 'Downloaded vantage-data-inventory.md.');

  // Any other failure is an error on the page, and no file.
  await page.route('**/privacy/inventory?format=markdown', (route) => route.abort());
  await exportButton.click();
  await expect(page.getByText('Cannot reach the Vantage server. Check your connection.')).toBeVisible();
  expect(saved).toEqual(['vantage-data-inventory.md']);
});

test('a Unit Auditor reads the configuration pages and finds no control that changes anything', async ({ page, browser, request }) => {
  await loginAs(page, OPERATOR.username);
  const username = unique('auditor');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username, password: PASSWORD, first_name: 'Audrey', last_name: 'Auditor', rank_id: 'Sgt' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const me = await (await request.get('/api/me')).json();
  // The auditor joins on a section chief's code: an account a Unit Manager created or invited gets no Unit Instance role
  // from that same person until it has signed in with its own CAC or the organization's sign-in (ADR-0013).
  const chiefName = unique('chief');
  const chiefContext = await browser.newContext({ reducedMotion: 'reduce' });
  const chief = await chiefContext.newPage();
  await registerAs(chief, chiefName, { first_name: 'Section', last_name: 'Chief' });
  const chiefMe = await (await chief.request.get('/api/me')).json();
  await joinUnit(page.request, chief.request);
  const made = await page.request.post(`/api/org/team/${chiefMe.user.id}/roles`, { headers: H, data: { role_id: 'G8:sncoic', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await loginAs(chief, chiefName);
  await joinUnit(chief.request, request);
  await chiefContext.close();
  const granted = await page.request.post('/api/orgs/G8/roles', { headers: H, data: { user_id: me.user.id, role: 'auditor' } });
  expect(granted.ok(), await granted.text()).toBeTruthy();

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const auditor = await context.newPage();
  await loginAs(auditor, username);
  const sections = auditor.getByRole('navigation', { name: 'Sections' });
  await openConsole(auditor, 'billets', 'Billets');
  await expect(sections.getByRole('link', { name: 'Unit roles' }), 'a Unit Auditor manages no unit roles').toHaveCount(0);
  await expect(auditor.getByRole('button', { name: 'New billet' })).toHaveCount(0);
  await expect(auditor.getByRole('button', { name: /^Retire / })).toHaveCount(0);
  await openConsole(auditor, 'duty', 'Duty');
  await expect(auditor.getByRole('button', { name: 'New duty type' })).toHaveCount(0);
  await expect(auditor.getByRole('heading', { name: 'Scoring' })).toBeVisible();
  await expect(auditor.getByRole('button', { name: 'New version' })).toHaveCount(0);
  await openConsole(auditor, 'work', 'Work and reports');
  await expect(auditor.getByLabel('A claim lapses after')).toBeDisabled();
  await expect(auditor.getByText('a Unit Manager changes them')).toBeVisible();
  const refused = await auditor.request.post('/api/orgs/G8/billets', { headers: H, data: { title: 'Not mine to add' } });
  expect(refused.status()).toBe(403);
  await context.close();
});

test('the configuration pages fit a tablet and a phone without scrolling sideways', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  for (const [w, h] of [[768, 1024], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [path, heading] of PAGES) {
      await openConsole(page, path, heading);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `/console/G8/${path} at ${w}px`).toBeLessThanOrEqual(1);
    }
  }
});

test('the People page is a list on a phone, says how many it shows, and every chooser finds a person by name', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  await openConsole(page, 'people', 'People');
  await expect(page.getByRole('status').filter({ hasText: /^\d+ (person|people) shown/ })).toBeVisible();
  await expect(page.getByRole('table', { name: 'People' }).getByRole('columnheader', { name: 'Actions' })).toHaveCount(1);
  // Granting a Unit Instance role: the person is found by name, not picked from the first page of a list.
  await page.getByRole('button', { name: 'Grant a role' }).click();
  const grant = page.getByRole('dialog', { name: 'Grant a Unit Instance role' });
  const person = grant.getByRole('combobox', { name: 'Person' });
  await person.fill('zzzz-nobody');
  await expect(grant.getByRole('status').filter({ hasText: 'No active member by that name.' })).toBeVisible();
  await expect(person).toHaveAttribute('aria-expanded', 'false');
  await grant.getByRole('button', { name: 'Cancel' }).click();
  // A unit's leader likewise.
  await openConsole(page, 'units', 'Units and teams');
  await page.getByRole('button', { name: /^Set leader for / }).first().click();
  const leader = page.getByRole('dialog', { name: /^Leader for / });
  await leader.getByRole('combobox', { name: 'Member' }).fill(OPERATOR.last_name);
  await expect(leader.getByRole('option', { name: new RegExp(OPERATOR.last_name) })).toBeVisible();
  await expect(leader.getByRole('status').filter({ hasText: /to choose from\./ })).toBeAttached();
  expect(serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations), 'leader dialog').toEqual([]);
  await leader.getByRole('button', { name: 'Cancel' }).click();

  for (const [w, h] of [[390, 844], [320, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    await openConsole(page, 'people', 'People');
    await expect(page.getByRole('list', { name: 'People' })).toContainText(OPERATOR.last_name);
    await expect(page.getByRole('table', { name: 'People' })).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `/console/G8/people at ${w}px`).toBeLessThanOrEqual(1);
    expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), `people at ${w}px`).toEqual([]);
  }
});

test('closing the grant dialog lets go of the person chosen, so Grant waits for a new choice when it opens again', async ({ page, request }) => {
  await loginAs(page, OPERATOR.username);
  // Someone to choose: an active member of the Unit Instance other than the Lead Unit Manager, found by a name nobody else has.
  const last = unique('Grantee');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username: last.toLowerCase(), password: PASSWORD, first_name: 'Gale', last_name: last, rank_id: 'LCpl' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  await joinUnit(page.request, request);

  await openConsole(page, 'people', 'People');
  const grant = page.getByRole('dialog', { name: 'Grant a Unit Instance role' });
  const grantButton = grant.getByRole('button', { name: 'Grant', exact: true });
  // Put away with Cancel, then with Escape: each time it opens again showing nobody, and Grant cannot send the earlier choice.
  const closes: Array<() => Promise<void>> = [
    () => grant.getByRole('button', { name: 'Cancel' }).click(),
    () => page.keyboard.press('Escape'),
  ];
  for (const close of closes) {
    await page.getByRole('button', { name: 'Grant a role' }).click();
    await grant.getByRole('combobox', { name: 'Person' }).fill(last);
    await grant.getByRole('option', { name: new RegExp(last) }).click();
    await expect(grant.getByRole('button', { name: new RegExp(`^Change from .*${last} to someone else$`) })).toBeVisible();
    await expect(grantButton).toBeEnabled();
    await close();
    await expect(grant).toBeHidden();

    await page.getByRole('button', { name: 'Grant a role' }).click();
    await expect(grant.getByRole('combobox', { name: 'Person' })).toHaveValue('');
    await expect(grant.getByRole('button', { name: /^Change from / })).toHaveCount(0);
    await expect(grantButton).toBeDisabled();
    await grant.getByRole('button', { name: 'Cancel' }).click();
    await expect(grant).toBeHidden();
  }
});

test('a dialog’s save button shows it is working and takes no second press', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openConsole(page, 'billets', 'Billets');
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/orgs/G8/billets', async (route) => { sent += 1; await held; await route.continue(); });
  await page.getByRole('button', { name: 'New billet' }).click();
  const dialog = page.getByRole('dialog', { name: 'New billet' });
  await dialog.getByLabel('Title').fill(unique('Slow Billet '));
  const save = dialog.getByRole('button', { name: 'Save' });
  await save.click();
  await expect(save).toHaveAttribute('aria-busy', 'true');
  // The busy button says it is unavailable, which an ordinary click would wait out: this one presses it regardless.
  await save.click({ force: true });
  release();
  await toast(page, 'Billet added.');
  await expect(dialog).toBeHidden();
  expect(sent, 'the second press sends nothing').toBe(1);
});

test('“Why can they?” names each permission as the page that makes roles does', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/people');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: `Why can they? ${OPERATOR.username}` }).click();
  const why = page.getByRole('dialog');
  await expect(why.getByRole('listitem').filter({ hasText: 'Leadership' }).first()).toContainText('Full unit authority');
  await expect(why).not.toContainText('Everything');
});

test('signing in at a console’s own sign-in address opens its first page', async ({ page }) => {
  for (const [path, heading, address] of [['/console/login', 'G-8 Comptroller', /\/console\/G8$/], ['/admin/login', 'The service', /\/admin\/?$/]] as const) {
    await page.goto('about:blank');
    await logout(page);
    await page.goto(path);
    await page.getByLabel('Username', { exact: true }).fill(OPERATOR.username);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(page).toHaveURL(address);
  }
});

/**
 * Members whom a Unit Manager may give a Unit Instance role: they join on a section chief's code, since an account that
 * answered a Unit Manager's own invitation or code gets no such role from that same person (ADR-0013). Gives their ids.
 */
async function joinOnAnothersCode(page: Page, browser: Browser, people: Array<{ username: string; first_name: string; last_name: string }>) {
  const person = async (username: string, name: object) => {
    const context = await browser.newContext();
    const theirs = await context.newPage();
    await registerAs(theirs, username, { ...name });
    return { context, page: theirs, id: ((await (await theirs.request.get('/api/me')).json()) as { user: { id: string } }).user.id };
  };
  const name = unique('chief');
  const chief = await person(name, { first_name: 'Section', last_name: 'Chief' });
  await joinUnit(page.request, chief.page.request);
  const made = await page.request.post(`/api/org/team/${chief.id}/roles`, { headers: H, data: { role_id: 'G8:sncoic', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await loginAs(chief.page, name);
  const ids: string[] = [];
  for (const { username, ...theirs } of people) {
    const member = await person(username, theirs);
    await joinUnit(chief.page.request, member.page.request);
    await member.context.close();
    ids.push(member.id);
  }
  await chief.context.close();
  return ids;
}

test('a role granted late, and one removed late, leave alone what was opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const [first, second] = [unique('Earlier'), unique('Later')];
  await joinOnAnothersCode(page, browser, [first, second].map((last) => ({ username: last.toLowerCase(), first_name: 'Pat', last_name: last })));
  await openConsole(page, 'people', 'People');
  const grant = page.getByRole('dialog', { name: 'Grant a Unit Instance role' });
  const send = grant.getByRole('button', { name: 'Grant', exact: true });
  const choose = async (last: string) => {
    await page.getByRole('button', { name: 'Grant a role' }).click();
    await grant.getByRole('combobox', { name: 'Person' }).fill(last);
    await grant.getByRole('option', { name: new RegExp(last) }).click();
  };
  const granted = await holdAnswer(page, /\/api\/orgs\/G8\/roles$/);
  await choose(first);
  await send.click();
  await expect(send).toHaveAttribute('aria-busy', 'true');
  await grant.getByRole('button', { name: 'Cancel' }).click();
  await choose(second);
  await expect(send, 'what the first is waiting for does not keep this one busy').not.toHaveAttribute('aria-busy', 'true');
  granted();
  const holders = page.getByRole('table', { name: 'Unit Instance roles', includeHidden: true });
  await expect(holders).toContainText(first);
  await expect(grant.getByRole('button', { name: new RegExp(`^Change from .*${second} to someone else$`) }), 'nor does its answer close it').toBeVisible();
  await send.click();
  await expect(grant).toHaveCount(0);

  const removing = (last: string) => page.getByRole('dialog', { name: new RegExp(`^Remove .*${last} as `) });
  const removed = await holdAnswer(page, /\/api\/orgs\/G8\/roles\/[^/]+\/admin$/, { method: 'DELETE' });
  const ask = async (last: string) => {
    await page.getByRole('table', { name: 'Unit Instance roles' }).getByRole('row').filter({ hasText: last }).getByRole('button', { name: 'Remove' }).click();
    await expect(removing(last)).toBeVisible();
  };
  await ask(first);
  await removing(first).getByRole('button', { name: 'Remove' }).click();
  await removing(first).getByRole('button', { name: 'Cancel' }).click();
  await ask(second);
  removed();
  await expect(holders).not.toContainText(first);
  await expect(removing(second), 'the question about somebody else waits for its own answer').toBeVisible();
  await removing(second).getByRole('button', { name: 'Remove' }).click();
  await expect(removing(second)).toHaveCount(0);
  await expect(holders).not.toContainText(second);
});

test('somebody whose account was made from their card is shown among the role holders by name alone', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Cardholder');
  const [id] = await joinOnAnothersCode(page, browser, [{ username: last.toLowerCase(), first_name: 'Sam', last_name: last }]);
  const granted = await page.request.post('/api/orgs/G8/roles', { headers: H, data: { user_id: id, role: 'auditor' } });
  expect(granted.ok(), await granted.text()).toBeTruthy();
  let member = true;
  // Nobody chooses the username a card's first sign-in gives, so theirs is left out here, as the server leaves it out.
  await page.route(/\/api\/orgs\/G8\/roles$/, async (route) => {
    const answer = await route.fetch();
    const body = await answer.json() as { holders: Array<{ user_id: string; member: boolean }> };
    await route.fulfill({ response: answer, json: { ...body, holders: body.holders.map((h) => (h.user_id === id ? { ...h, username: null, member } : h)) } });
  });
  const person = page.getByRole('table', { name: 'Unit Instance roles' }).getByRole('row').filter({ hasText: last }).getByRole('cell').first();
  await openConsole(page, 'people', 'People');
  await expect(person).toHaveText(new RegExp(`^\\S+ Sam ${last}$`));
  // Named to a Unit Instance before they have joined it, they hold a role that gives nothing, and that stands alone too.
  member = false;
  await page.reload();
  await expect(person).toHaveText(new RegExp(`^\\S+ Sam ${last}No longer a member, so it confers nothing$`));
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('People says the roles could not load, not that nobody holds one, and reads them again when asked', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  let down = true;
  await page.route(/\/api\/orgs\/[^/]+\/roles$/, (route) => (down ? route.fulfill({ status: 500, json: { error: 'The service is restarting.' } }) : route.continue()));
  await openConsole(page, 'people', 'People');
  await expect(page.getByText('Could not load')).toBeVisible();
  await expect(page.getByText('The service is restarting.')).toBeVisible();
  await expect(page.getByText('Nobody holds a Unit Instance role.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Grant a role' }), 'the roles to choose from come with the same read').toBeDisabled();
  down = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('table', { name: 'Unit Instance roles' }).getByText(`@${OPERATOR.username}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grant a role' })).toBeEnabled();
});
