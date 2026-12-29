import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, logout, registerAs, unique, OPERATOR } from './fixtures';
import { PERMISSIONS, ROLE_TEMPLATE } from '../../shared/permissions';

/**
 * The unit administration pages and the Unit Manager console draw each function with one component (ADR-0081), so the
 * two cannot drift: a unit's Roles page and the console's Unit roles show the same roles of the same unit, with who holds
 * each, and the console, for a Unit Manager who manages roles, grants and removes them.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
/** Each role card on the page, by name: its name and its permissions. */
const cards = async (page: Page) => (await page.getByRole('main').getByRole('article').evaluateAll((articles) => articles.map((a) => ({
  name: a.getAttribute('aria-label') || '',
  permissions: [...a.querySelectorAll('ul[aria-label$=" permissions"] li')].map((li) => li.textContent),
})))).sort((a, b) => a.name.localeCompare(b.name));

test('a unit’s roles are one component: its Roles page and the console show the same roles, with who holds each', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/team/roles');
  const main = page.getByRole('main');
  const snco = main.getByRole('article', { name: 'SNCO', exact: true });
  await expect(snco).toBeVisible();
  await expect(main.getByText(/^A unit role’s permissions apply in its unit and the units beneath it, never above it\./)).toBeVisible();
  await expect(snco.getByText('Held by')).toBeVisible();
  await expect(snco.getByRole('button', { name: 'Add person to SNCO' }), 'a leader who manages roles grants one on the role itself').toBeVisible();
  await expect(snco.getByRole('button', { name: 'Edit SNCO' })).toBeVisible();
  const onUnitPage = await cards(page);
  await axe(page, '/team/roles');

  await page.goto('/console/G8/unit-roles');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Unit roles', level: 1 })).toBeVisible();
  const inConsole = main.getByRole('article', { name: 'SNCO', exact: true });
  await expect(inConsole).toBeVisible();
  expect(await cards(page), 'the same roles of the same unit, with the same permissions').toEqual(onUnitPage);
  await expect(inConsole.getByText('Held by')).toBeVisible();
  await expect(inConsole.getByRole('button', { name: 'Add person to SNCO' })).toBeVisible();
  await inConsole.getByRole('button', { name: 'Edit SNCO' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit SNCO' });
  await expect(editor.getByRole('group', { name: 'Duty' }).getByRole('checkbox', { name: /^Approve own duty/ }), 'one editor: the same rule in both places').toBeDisabled();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await axe(page, '/console/G8/unit-roles');
});

test('a role’s position that is emptied, or is not a whole number, is marked at the field and saves nothing', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/unit-roles');
  await confirmSudoIfAsked(page);
  const sent: Array<{ position?: unknown }> = [];
  page.on('request', (r) => { if (r.url().includes('/api/org/roles') && ['POST', 'PUT'].includes(r.method())) sent.push(r.postDataJSON() as { position?: unknown }); });
  const name = unique('Clerk');
  await page.getByRole('button', { name: 'New role' }).click();
  const editor = page.getByRole('dialog', { name: 'New role' });
  await editor.getByLabel('Name', { exact: true }).fill(name);
  const fold = editor.getByText('Position and colour', { exact: true });
  const position = editor.getByLabel('Position', { exact: true });
  const save = editor.getByRole('button', { name: 'Save role' });
  await fold.click();
  // Emptied and folded away again: the fold opens on the field that is wrong.
  await position.fill('');
  await fold.click();
  await expect(position).toBeHidden();
  await save.click();
  await expect(position).toHaveAttribute('aria-invalid', 'true');
  await expect(position).toBeFocused();
  await expect(editor.getByRole('alert')).toHaveText('Required.');
  for (const [typed, said] of [['ten', 'That is not a number.'], ['4.5', 'Position must be a whole number from 0 to 99.'], ['120', 'Position must be a whole number from 0 to 99.']]) {
    await position.fill(typed);
    await expect(editor.getByRole('alert'), 'typing again clears the last message').toHaveCount(0);
    await save.click();
    await expect(editor.getByRole('alert')).toHaveText(said);
    await expect(position).toHaveValue(typed);
  }
  expect(sent, 'nothing was sent while the position could not be read').toEqual([]);

  await position.fill('40');
  await save.click();
  await expect(editor).toBeHidden();
  expect(sent.map((b) => b.position)).toEqual([40]);
  const card = page.getByRole('main').getByRole('article', { name, exact: true });
  await expect(card).toContainText('position 40');
  // Put back as found.
  await card.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: `Delete the ${name} role?` }).getByRole('button', { name: 'Delete' }).click();
  await expect(card).toHaveCount(0);
});

test('a role’s position at or above the reader’s own is refused at the field, in the range its hint gives', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const H = { 'x-vantage-client': '1' };
  const post = async (path: string, data: unknown) => {
    const r = await page.request.post(path, { headers: H, data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return await r.json() as { id: string };
  };
  const tag = unique('').toUpperCase();
  const unit = (await post('/api/org/units', { name: `Order Team ${tag}`, short_name: `Order${tag}`, parent_id: 'G8' })).id;
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const clerk = await context.newPage();
  try {
    const username = unique('orderclerk');
    await registerAs(clerk, username);
    await joinUnit(page.request, clerk.request, unit);
    const me = await (await clerk.request.get('/api/me')).json() as { user: { id: string } };
    const role = await post('/api/org/roles', { unit_id: unit, name: 'Roles clerk', position: 30, permissions: ROLE_TEMPLATE[1].permissions | PERMISSIONS.MANAGE_ROLES });
    await post(`/api/org/team/${me.user.id}/roles`, { role_id: role.id, unit_id: unit });
    await logout(clerk);
    await loginAs(clerk, username);
    await clerk.goto('/team/roles');
    await clerk.getByRole('button', { name: 'New role' }).click();
    const editor = clerk.getByRole('dialog', { name: 'New role' });
    await editor.getByLabel('Name', { exact: true }).fill('Assistant clerk');
    await editor.getByText('Position and colour', { exact: true }).click();
    await expect(editor.getByText('0 to 29', { exact: true })).toBeVisible();
    const position = editor.getByLabel('Position', { exact: true });
    await position.fill('30');
    await editor.getByRole('button', { name: 'Save role' }).click();
    await expect(editor.getByRole('alert')).toHaveText('Position must be a whole number from 0 to 29.');
    await expect(position).toBeFocused();
    await position.fill('29');
    await editor.getByRole('button', { name: 'Save role' }).click();
    await expect(editor).toBeHidden();
    await expect(clerk.getByRole('main').getByRole('article', { name: 'Assistant clerk', exact: true })).toContainText('position 29');
  } finally { await context.close(); }
});

test('units are one component: a team made on the Units page is in the console’s tree, and each place names a leader its own way', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/team/units');
  const table = page.getByRole('table', { name: 'Units' });
  await expect(table).toBeVisible();
  await expect(page.getByRole('button', { name: /^Transfer leadership of / }).first(), 'a leader hands a unit over here').toBeVisible();
  await expect(page.getByRole('button', { name: /^Set leader for / })).toHaveCount(0);
  const team = unique('Team');
  await page.getByRole('button', { name: 'New team' }).click();
  const dialog = page.getByRole('dialog', { name: 'New team' });
  await expect(dialog.getByLabel('Location'), 'this page reads a unit’s location, so it may set one').toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill(team);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${team} created.` }).first()).toBeVisible();
  await expect(table.getByRole('button', { name: `Edit ${team}` })).toBeVisible();
  await axe(page, '/team/units');

  await page.goto('/console/G8/units');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Units and teams', level: 1 })).toBeVisible();
  const tree = page.getByRole('table', { name: 'Units' });
  await expect(tree.getByRole('row').filter({ hasText: `└ ${team}` })).toHaveCount(1);
  await expect(tree.getByRole('columnheader', { name: 'Members' }), 'the console reads how many members each unit has').toBeVisible();
  await expect(page.getByRole('button', { name: `Set leader for ${team}` })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Transfer leadership of / })).toHaveCount(0);
  await page.getByRole('button', { name: `Edit ${team}` }).click();
  await expect(page.getByRole('dialog', { name: `Edit ${team}` }).getByLabel('Location'), 'the console does not read locations, so it never sends one').toHaveCount(0);
  await page.getByRole('dialog', { name: `Edit ${team}` }).getByRole('button', { name: 'Cancel' }).click();
  // Put back as found: the team is archived from the console.
  await page.getByRole('button', { name: `Archive ${team}` }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: `Archive ${team}?` }).getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Unit archived.' }).first()).toBeVisible();
});

test('invitations are one component: a link made in the console is open on the unit’s own Invitations page', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/invitations');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Invitations', level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Unit' }), 'the console invites to any unit of the Unit Instance').toBeVisible();
  const last = unique('Invitee');
  await page.getByLabel('First name').fill('Avery');
  await page.getByLabel('Last name').fill(last);
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.locator('[data-invite-url]').first()).toContainText('/invite?token=');
  await expect(page.getByRole('table', { name: 'Open invitations' }).getByRole('row').filter({ hasText: last })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Create join code' }), 'join codes come with it').toBeVisible();
  await axe(page, '/console/G8/invitations');

  await page.goto('/team/invitations');
  const row = page.getByRole('table', { name: 'Open invitations' }).getByRole('row').filter({ hasText: last });
  await expect(row).toHaveCount(1);
  // Put back as found: revoked where a unit leader would.
  const revoked = page.waitForResponse((r) => r.url().includes('/api/org/invites/') && r.request().method() === 'DELETE');
  await row.getByRole('button', { name: 'Revoke' }).click();
  expect((await revoked).status()).toBe(200);
  // A link that can no longer be used stays listed, marked with how it ended: nobody joined with this one.
  await expect(row.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
  await expect(row.getByText('Revoked', { exact: true })).toBeVisible();
  await expect(row.getByText('Used', { exact: true })).toHaveCount(0);
});

test('a join code and an invitation link made for one unit leave the page with it', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const tag = unique('').toUpperCase();
  const made = await page.request.post('/api/org/units', { headers: { 'x-vantage-client': '1' }, data: { name: `Second Team ${tag}`, short_name: `Second${tag}`, parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto('/team/invitations');
  const view = page.getByRole('combobox', { name: 'View' });
  const show = async (name: RegExp) => { await view.click(); await page.getByRole('option', { name }).click(); };
  await show(/^\s*G8\b/);
  await page.getByLabel('First name').fill('Avery');
  await page.getByRole('button', { name: 'Create link' }).click();
  await page.getByRole('button', { name: 'Create join code' }).click();
  await expect(page.locator('[data-invite-url]')).toHaveCount(1);
  await expect(page.locator('[data-join-code]')).toHaveCount(1);
  await page.getByLabel('First name').fill('Blake');

  await show(new RegExp(`Second${tag}`));
  await expect(page.getByRole('heading', { name: `Join code for Second${tag}` })).toBeVisible();
  await expect(page.locator('[data-join-code]'), 'the first unit’s code is not read out as this one’s').toHaveCount(0);
  await expect(page.locator('[data-invite-url]')).toHaveCount(0);
  await expect(page.getByLabel('First name')).toHaveValue('');
});

test('a role’s end date that is unfinished or no real day is said at the field and grants nothing, in all three places', async ({ page, browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  const username = unique('acting');
  await registerAs(member, username);
  await loginAs(page, OPERATOR.username);
  await joinUnit(page.request, member.request);
  const id = (await (await member.request.get('/api/me')).json() as { user: { id: string } }).user.id;
  const sent: Array<{ expires_at?: string | null }> = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/(org\/team\/[^/]+|orgs\/[^/]+)\/roles$/.test(new URL(r.url()).pathname)) sent.push(r.postDataJSON() as { expires_at?: string | null }); });
  const type = async (until: Locator, keys: string) => { await until.fill(''); await until.focus(); await page.keyboard.type(keys); };
  const refused = async (until: Locator, press: Locator) => {
    // A month and a day with no year, then a day February does not have.
    for (const keys of ['1205', '02312027']) {
      await type(until, keys);
      await press.click();
      await expect(until).toHaveAttribute('aria-invalid', 'true');
      await expect(until).toBeFocused();
      await expect(page.getByRole('alert').filter({ hasText: 'Finish the date or clear it.' })).toBeVisible();
    }
    expect(sent, 'nothing was granted').toEqual([]);
  };

  // On the role itself.
  await page.goto('/team/roles');
  await page.getByRole('button', { name: 'Add person to NCO', exact: true }).click();
  const add = page.getByRole('dialog', { name: 'Add a person to NCO' });
  await add.getByRole('combobox', { name: 'Member' }).click();
  await page.getByRole('option', { name: new RegExp(username, 'i') }).click();
  await refused(add.getByLabel('Until'), add.getByRole('button', { name: 'Add', exact: true }));
  await add.getByRole('button', { name: 'Cancel' }).click();

  // As a Unit Instance role, in the console.
  await page.goto('/console/G8/people');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: 'Grant a role' }).click();
  const grant = page.getByRole('dialog', { name: 'Grant a Unit Instance role' });
  await grant.getByRole('combobox', { name: 'Person' }).fill(username);
  await page.getByRole('option', { name: new RegExp(username, 'i') }).click();
  await refused(grant.getByLabel('Until'), grant.getByRole('button', { name: 'Grant', exact: true }));

  // On the Marine’s page, where a date cleared again still means no end.
  await page.goto(`/team/${id}?tab=roles`);
  const nco = page.getByRole('listitem').filter({ has: page.getByText('NCO', { exact: true }) }).getByRole('button', { name: 'Grant' });
  await refused(page.getByLabel('Until'), nco);
  await page.getByLabel('Until').fill('');
  await nco.click();
  await expect(page.getByRole('status').filter({ hasText: 'Role granted.' }).first()).toBeVisible();
  expect(sent.map((b) => b.expires_at)).toEqual([null]);
  await context.close();
});

test('granting a role on a Marine’s page says that they stay signed in, and they do', async ({ page, browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('staysin'));
  await loginAs(page, OPERATOR.username);
  await joinUnit(page.request, member.request);
  const id = (await (await member.request.get('/api/me')).json() as { user: { id: string } }).user.id;
  await page.goto(`/team/${id}?tab=roles`);
  const main = page.getByRole('main');
  await expect.soft(main.getByText('Only roles below your own position. A role applies at once, and they stay signed in.')).toBeVisible();
  await page.getByRole('listitem').filter({ has: page.getByText('NCO', { exact: true }) }).getByRole('button', { name: 'Grant' }).click();
  const said = page.getByRole('status').filter({ hasText: 'Role granted' }).first();
  expect(await said.innerText()).not.toContain('sessions');
  expect((await member.request.get('/api/me')).status()).toBe(200);

  // What explains their authority follows both ways.
  const why = page.locator('section, .card').filter({ has: page.getByRole('heading', { name: 'Why can they?' }) }).last();
  const granted = why.getByRole('listitem').filter({ hasText: 'NCO' });
  await expect(granted).toHaveCount(1);
  await page.getByRole('listitem').filter({ has: page.getByText('NCO', { exact: true }) }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Role removed.' }).first()).toBeVisible();
  await expect(granted, 'a role taken away explains nothing any more').toHaveCount(0);
  await context.close();
});
