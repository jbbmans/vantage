import { test, expect, type Browser, type Page } from '@playwright/test';
import { ensureSetup, joinUnit, loginAs, registerAs, unique, OPERATOR, leavePage } from './fixtures';

/**
 * A Fire Team Leader's way into the Team console: someone who holds the billet and the role in one team, and no Unit
 * Instance role, reaches that console from the app's menu, the account menu and search, each saying what it opens.
 */
const H = { 'x-vantage-client': '1' };
const LEDE = 'Your assigned team and its shared operational figures';
const INSTANCE_HINT = 'Run your Unit Instance';

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

/** A Marine seated in a team under G8 with the billet and the role of a Fire Team Leader there, signed in on Today. */
async function fireTeamLeader(lead: Page, browser: Browser) {
  const short = unique('TC').toUpperCase();
  const made = await lead.request.post('/api/org/units', { headers: H, data: { name: `Console Team ${short}`, short_name: short, parent_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id: team } = await made.json();
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const name = unique('ftl');
  await registerAs(page, name, { first_name: 'Fran', last_name: 'Teamlead' });
  await joinUnit(lead.request, page.request, team);
  const { user } = await (await page.request.get('/api/me')).json();
  // Off the app while their place in the team is set, so nothing the open page does in answer reaches the new sign-in.
  await page.goto('about:blank');
  const billet = await lead.request.put(`/api/org/units/${team}/members/${user.id}`, { headers: H, data: { billet: 'Fire Team Leader' } });
  expect(billet.ok(), await billet.text()).toBeTruthy();
  const role = await lead.request.post(`/api/org/team/${user.id}/roles`, { headers: H, data: { role_id: `${team}:fire-team-leader`, unit_id: team } });
  expect(role.ok(), await role.text()).toBeTruthy();
  await loginAs(page, name);
  return { page, context, team, short };
}

test('a Fire Team Leader finds the Team console by its name, and the account menu opens it', async ({ page: lead, browser }) => {
  await loginAs(lead, OPERATOR.username);
  const { page, context, team, short } = await fireTeamLeader(lead, browser);

  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('team console');
  const found = page.getByRole('option').filter({ hasText: LEDE });
  await expect(found, 'search finds it by the name the console gives itself').toHaveCount(1);
  await expect(page.getByRole('option').filter({ hasText: INSTANCE_HINT }), 'and promises no Unit Instance').toHaveCount(0);
  await page.keyboard.press('Escape');

  // It is the one page they have under Administration, so the group opens it and the shortcut list is where it is named.
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Administration' })).toHaveAttribute('href', '/console');
  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts.getByText('Go to Team console', { exact: true })).toBeVisible();
  await expect(shortcuts.getByText('Go to Unit Manager console', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Account menu/ }).first().click();
  await expect(page.getByRole('menuitem', { name: 'Unit Manager console' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Team console', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/console/_team/${team}$`));
  await expect(page.getByRole('heading', { level: 1, name: short })).toBeVisible();
  await expect(page.getByText(`${LEDE}.`)).toBeVisible();
  await context.close();
});

test('a Lead Unit Manager’s entry still says what it runs, and a Marine is offered no console', async ({ page: lead, browser }) => {
  await loginAs(lead, OPERATOR.username);
  await lead.keyboard.press('ControlOrMeta+k');
  await lead.getByRole('combobox', { name: 'Search' }).fill('unit manager console');
  await expect(lead.getByRole('option').filter({ hasText: INSTANCE_HINT })).toHaveCount(1);
  await lead.keyboard.press('Escape');
  await lead.getByRole('button', { name: /Account menu/ }).first().click();
  await expect(lead.getByRole('menuitem', { name: 'Unit Manager console', exact: true })).toBeVisible();

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await registerAs(page, unique('marine'));
  await page.getByRole('button', { name: /Account menu/ }).first().click();
  await expect(page.getByRole('menuitem', { name: 'Your profile' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /console$/ })).toHaveCount(0);
  await context.close();
});

test('readiness on the dashboard and the Team console counts only Marines whose records the reader may open', async ({ page: lead, browser }) => {
  await loginAs(lead, OPERATOR.username);
  // The team's own leader made it and sits above the Fire Team Leader, so of its two people the reader opens one.
  const { page, context, team } = await fireTeamLeader(lead, browser);
  const saved = await page.request.put('/api/me/readiness', { headers: H, data: { pft_score: 271, cft_score: 288 } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto(`/console/_team/${team}`);
  await expect(page.locator('.card').filter({ hasText: 'Readiness reported' })).toContainText('1/1');
  await page.goto(`/team/dashboard?unit=${team}`);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Readiness and pipeline' }) });
  await expect(panel).toContainText('Avg PFT271');
  await expect(panel).toContainText('Readiness reported1/1');
  await expect(panel).toContainText('readiness counts only Marines whose records you may open');

  // An NCO reads the shared records and opens nobody's: the panel says so and gives no figure of readiness.
  const reader = await browser.newContext({ reducedMotion: 'reduce' });
  const nco = await reader.newPage();
  const name = unique('nco');
  await registerAs(nco, name, { first_name: 'Nora', last_name: 'Teamreader' });
  await joinUnit(lead.request, nco.request, team);
  const { user } = await (await nco.request.get('/api/me')).json();
  await nco.goto('about:blank');
  const role = await lead.request.post(`/api/org/team/${user.id}/roles`, { headers: H, data: { role_id: `${team}:nco`, unit_id: team } });
  expect(role.ok(), await role.text()).toBeTruthy();
  await loginAs(nco, name);
  await nco.goto(`/team/dashboard?unit=${team}`);
  const theirs = nco.locator('section').filter({ has: nco.getByRole('heading', { name: 'Readiness and pipeline' }) });
  await expect(theirs).toContainText('Active goals');
  await expect(theirs).toContainText('readiness counts only Marines whose records you may open');
  await expect(theirs).not.toContainText(/Avg|271|Readiness reported/);
  await reader.close();
  await context.close();
});

test('coming back to the Team console reads neither its dashboard nor its roster again', async ({ page: lead, browser }) => {
  await loginAs(lead, OPERATOR.username);
  const { page, context, team } = await fireTeamLeader(lead, browser);
  // Each of these reads is written to the unit's access log, so a change of tab must not ask for another.
  const asked = { dashboard: 0, personnel: 0 };
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path === `/api/org/units/${team}/dashboard`) asked.dashboard += 1;
    if (path === `/api/org/units/${team}/personnel`) asked.personnel += 1;
  });
  await leavePage(page);
  await page.clock.install();
  const comeBack = async () => {
    await page.clock.fastForward(45_000);
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(500);
  };
  await page.goto(`/console/_team/${team}`);
  await expect(page.locator('.card').filter({ hasText: 'Readiness reported' })).toBeVisible();
  expect(asked.dashboard, 'the dashboard, read once on opening').toBe(1);
  await comeBack();
  expect.soft(asked.dashboard, 'the dashboard, not read again on coming back').toBe(1);

  await page.getByRole('link', { name: 'Roster', exact: true }).click();
  await expect(page.getByText('Fire Team Leader').first()).toBeVisible();
  expect(asked.personnel, 'the roster, read once on opening').toBe(1);
  await comeBack();
  expect(asked.personnel, 'the roster, not read again on coming back').toBe(1);
  await context.close();
});
