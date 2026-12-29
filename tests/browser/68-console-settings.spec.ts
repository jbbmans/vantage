import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, joinUnit, loginAs, logout, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * The console's settings, limits and announcements (ADR-0053): the pages read cleanly to assistive technology; a setting
 * is changed in place and its change shows who made it and the value before and after; a limit above what the deployment
 * allows is refused at its field; an announcement appears at its start and goes at its end on a page already open, and
 * on the sign-in page; and a Unit Instance's announcement reaches its members and nobody else.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const notice = (page: Page, text: string) => page.locator('[data-notice="announcement"]').filter({ hasText: text });
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();

async function open(page: Page, path: string, heading: string) {
  await page.goto(path);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
}
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}
/** Withdraws what a test posted, whatever became of the test. */
async function withdrawAll(request: APIRequestContext, base: string, ids: string[]) {
  for (const id of ids) await request.post(`${base}/${id}/withdraw`, { headers: H }).catch(() => undefined);
}

test('the settings, announcements and limits pages open with no serious accessibility violations', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  for (const [path, heading, panel] of [
    ['/admin/settings', 'Platform settings', 'Identity'],
    ['/admin/announcements', 'Announcements', 'Showing and scheduled'],
    ['/admin/limits', 'Limits', 'History'],
    ['/admin/maintenance', 'Maintenance', 'Scheduled ahead'],
    ['/console/G8/settings', 'Settings', 'Every change'],
    ['/console/G8/announcements', 'Announcements', 'New announcement'],
  ] as const) {
    await open(page, path, heading);
    await expect(page.getByRole('heading', { name: panel }).first()).toBeVisible();
    await axe(page, path);
  }
  await open(page, '/admin/limits', 'Limits');
  const disclose = page.getByRole('button', { name: 'History of largest attachment' });
  await disclose.click();
  await expect(page.getByRole('button', { name: 'Hide history of largest attachment' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('[data-limit="attachmentMaxBytes"]').getByText(/No changes recorded yet|When/).first()).toBeVisible();
  await axe(page, '/admin/limits with a history open');
});

test('a setting is changed in place, and its change shows who made it and the value before and after', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const before = (await (await page.request.get('/api/platform/overview', { headers: H })).json()).runtime.organizationName ?? '';
  const name = unique('Example Command ');
  try {
    await open(page, '/admin/settings', 'Platform settings');
    const edit = page.getByRole('button', { name: 'Edit organization name' });
    await edit.click();
    const field = page.getByRole('textbox', { name: 'Organization name' });
    await field.fill('Not saved');
    await page.keyboard.press('Escape');
    await expect(edit).toBeFocused();
    await expect(field).toHaveCount(0);

    await edit.click();
    // Exactly Save: beside it, Save as draft holds the value until the drafts are published (ADR-0075).
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await field.fill(name);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(page, 'Organization name saved.');
    await expect(edit).toBeFocused();
    const item = page.locator('[data-setting="Organization name"]');
    await expect(item).toContainText(name);
    await expect(item).toContainText(`by ${OPERATOR.first_name} ${OPERATOR.last_name}`);

    await item.getByRole('button', { name: 'History of organization name' }).click();
    const row = page.getByRole('table', { name: 'History of organization name' }).getByRole('row').nth(1);
    await expect(row).toContainText(`${OPERATOR.first_name} ${OPERATOR.last_name}`);
    await expect(row).toContainText(before || 'Blank');
    await expect(row).toContainText(name);
    await expect(page.getByRole('table', { name: 'Platform settings history' }).getByRole('row').filter({ hasText: name }).first()).toBeVisible();
  } finally {
    await page.request.put('/api/platform/runtime', { headers: H, data: { organizationName: before } });
  }
});

const pattern = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

test('a setting is put back from its history as a change of its own, in either console (ADR-0074)', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const orgName = (await (await page.request.get('/api/orgs/G8/overview', { headers: H })).json()).organization.name as string;
  const renamed = unique('G-8 put back ');
  const serviceName = (await (await page.request.get('/api/platform/overview', { headers: H })).json()).runtime.organizationName ?? '';
  const service = unique('Service put back ');
  try {
    // The Unit Manager console: the name changed, then put back from Every change.
    expect((await page.request.patch('/api/orgs/G8', { headers: H, data: { name: renamed } })).ok()).toBeTruthy();
    await open(page, '/console/G8/settings', 'Settings');
    const history = page.getByRole('table', { name: 'Unit Instance settings history' });
    const change = history.getByRole('row').filter({ hasText: renamed }).first();
    await change.getByRole('button', { name: pattern(`Put back name to ${orgName}`) }).click();
    const dialog = page.getByRole('dialog', { name: 'Put back an earlier value' });
    await expect(dialog).toContainText(orgName);
    await expect(dialog).toContainText('It is a new change, made by you');
    expect(serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations), 'putting a value back').toEqual([]);
    await dialog.getByRole('button', { name: 'Put back', exact: true }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Name put back. The history keeps the change.');
    await expect(page.locator('[data-setting="Unit Instance name"]')).toContainText(orgName);
    const newest = history.getByRole('row').nth(1);
    await expect(newest).toContainText(renamed);
    await expect(newest).toContainText(`${OPERATOR.first_name} ${OPERATOR.last_name}`);
    await axe(page, 'the Unit Manager console’s settings after a value was put back');

    // The Vantage Administrator console: the service's organization name, the same way.
    expect((await page.request.put('/api/platform/runtime', { headers: H, data: { organizationName: service } })).ok()).toBeTruthy();
    await open(page, '/admin/settings', 'Platform settings');
    const platform = page.getByRole('table', { name: 'Platform settings history' });
    await platform.getByRole('row').filter({ hasText: service }).first().getByRole('button', { name: /^Put back organization name to / }).click();
    await page.getByRole('dialog', { name: 'Put back an earlier value' }).getByRole('button', { name: 'Put back', exact: true }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Organization name put back. The history keeps the change.');
    await expect(page.locator('[data-setting="Organization name"]')).not.toContainText(service);
  } finally {
    await page.request.patch('/api/orgs/G8', { headers: H, data: { name: orgName } });
    await page.request.put('/api/platform/runtime', { headers: H, data: { organizationName: serviceName } });
  }
});

test('changes drafted on two pages wait in a bar, are previewed beside what holds now, and go in force together (ADR-0075)', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const orgName = (await (await page.request.get('/api/orgs/G8/overview', { headers: H })).json()).organization.name as string;
  const hoursBefore = (await (await page.request.get('/api/orgs/G8/configuration', { headers: H })).json()).settings.work.claimExpiryHours as number;
  const hours = hoursBefore === 96 ? 120 : 96;
  const name = unique('G-8 drafted ');
  const bar = page.getByRole('region', { name: 'Unpublished changes' });
  try {
    await open(page, '/console/G8/work', 'Work and reports');
    await page.getByLabel('A claim lapses after').fill(String(hours));
    await page.getByRole('button', { name: 'Save as draft' }).first().click();
    await toast(page, 'Drafted. Publish it from the bar at the top.');
    await expect(bar).toContainText('One change not yet published.');
    await expect(page.getByText(`Drafted: ${hours} hours, not yet published.`)).toBeVisible();

    await open(page, '/console/G8/settings', 'Settings');
    await page.getByRole('button', { name: 'Edit unit instance name' }).click();
    await page.getByRole('textbox', { name: 'Unit Instance name' }).fill(name);
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await toast(page, 'Name: drafted. Publish it from the bar at the top.');
    await expect(bar).toContainText('2 changes not yet published.');
    const field = page.locator('[data-setting="Unit Instance name"]');
    await expect(field, 'the page shows what holds now').toContainText(orgName);
    await expect(field).toContainText(`Drafted: ${name}, not yet published.`);

    await bar.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByRole('dialog', { name: 'Unpublished changes' });
    const drafts = preview.getByRole('list', { name: 'Drafts' }).getByRole('listitem');
    await expect(drafts).toHaveCount(2);
    await expect(drafts.filter({ hasText: 'How long a claim holds' })).toContainText(`Now${hoursBefore} hours`);
    await expect(drafts.filter({ hasText: name })).toContainText(`Now${orgName}`);
    await axe(page, 'the preview of unpublished changes');
    await preview.getByRole('button', { name: 'Publish 2 changes' }).click();
    await page.getByRole('dialog', { name: 'Publish 2 changes?' }).getByRole('button', { name: 'Publish' }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Published 2 changes.');
    await expect(bar).toHaveCount(0);
    await expect(field).toContainText(name);
    await expect(page.getByRole('table', { name: 'Unit Instance settings history' }).getByRole('row').filter({ hasText: name }).first()).toBeVisible();
    expect((await (await page.request.get('/api/orgs/G8/configuration', { headers: H })).json()).settings.work.claimExpiryHours).toBe(hours);

    // A draft discarded changes nothing, and the bar fits a phone.
    await page.getByRole('button', { name: 'Edit short name' }).click();
    await page.getByRole('textbox', { name: 'Short name' }).fill('DRAFTED');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await expect(bar).toContainText('One change not yet published.');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'nothing scrolls sideways').toBeLessThanOrEqual(1);
    await bar.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('dialog', { name: 'Discard one change?' }).getByRole('button', { name: 'Discard' }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'One draft discarded.');
    await expect(bar).toHaveCount(0);
    await expect(page.locator('[data-setting="Short name"]')).not.toContainText('DRAFTED');
  } finally {
    await page.request.delete('/api/orgs/G8/settings/drafts', { headers: H }).catch(() => undefined);
    await page.request.patch('/api/orgs/G8', { headers: H, data: { name: orgName } });
    await page.request.patch('/api/orgs/G8/configuration/settings', { headers: H, data: { work: { claimExpiryHours: hoursBefore } } });
  }
});

test('a limit above what the deployment allows is refused at its field, and a lower one applies', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const view = await (await page.request.get('/api/platform/limits', { headers: H })).json();
  const attach = view.limits.find((l: { key: string }) => l.key === 'attachmentMaxBytes');
  const ceilingMb = attach.ceiling / (1024 * 1024);
  try {
    await open(page, '/admin/limits', 'Limits');
    const item = page.locator('[data-limit="attachmentMaxBytes"]');
    const value = item.locator('[data-limit-value]');
    const shownBefore = await value.textContent();
    await item.getByRole('button', { name: 'Change largest attachment' }).click();
    await item.getByLabel('New value, in MB').fill(String(ceilingMb + 1));
    await item.getByRole('button', { name: 'Save' }).click();
    await expect(item.getByText(/At most/)).toBeVisible();
    await expect(value).toHaveText(shownBefore ?? '');
    expect((await (await page.request.get('/api/platform/limits', { headers: H })).json()).limits.find((l: { key: string }) => l.key === 'attachmentMaxBytes').set).toBeNull();

    await item.getByLabel('New value, in MB').fill('1');
    await item.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Largest attachment set to 1 MB.');
    await expect(value).toHaveText('1 MB');
    await expect(item).toContainText('Set here');
    await item.getByRole('button', { name: 'Change largest attachment' }).click();
    await item.getByRole('button', { name: 'Follow the deployment' }).click();
    await toast(page, 'Largest attachment follows the deployment again.');
    await expect(item).toContainText('Follows the deployment');

    // A security control takes a second Vantage Administrator. With nobody else holding the permission, the page says so
    // and offers no change it could never carry out.
    const idle = page.locator('[data-limit="idleMinutes"]');
    await expect(idle).toContainText('Two people');
    await expect(idle).toContainText('nobody can approve a change to it');
    await expect(idle.getByRole('button', { name: 'Change idle sign-out' })).toHaveCount(0);
  } finally {
    await page.request.put('/api/platform/limits/attachmentMaxBytes', { headers: H, data: { value: null } });
  }
});

test('an announcement appears at its start and goes at its end on a page already open, and shows on the sign-in page', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const posted: string[] = [];
  const brief = unique('The roster feed is late ');
  const standing = unique('Drill weekend: the help desk closes at 1600 ');
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    const at = Date.now();
    const made = await page.request.post('/api/platform/announcements', { headers: H, data: { message: brief, startsAt: new Date(at + 6_000).toISOString(), endsAt: new Date(at + 14_000).toISOString() } });
    expect(made.ok(), await made.text()).toBeTruthy();
    posted.push((await made.json()).announcement.id);
    // The page already open is told at its next read, then waits for the start without being reloaded.
    await page.reload();
    await expect(notice(page, brief)).toHaveCount(0);
    await expect(notice(page, brief)).toBeVisible({ timeout: 15_000 });
    expect(Date.now(), 'not before its start').toBeGreaterThanOrEqual(at + 5_000);
    await expect(notice(page, brief)).toBeHidden({ timeout: 15_000 });
    expect(Date.now(), 'not before its end').toBeGreaterThanOrEqual(at + 13_000);

    const kept = await page.request.post('/api/platform/announcements', { headers: H, data: { message: standing } });
    expect(kept.ok(), await kept.text()).toBeTruthy();
    posted.push((await kept.json()).announcement.id);
    await open(page, '/admin/announcements', 'Announcements');
    await expect(page.locator('[data-announcement="showing"]').filter({ hasText: standing })).toBeVisible();
    await expect(page.locator('[data-announcement="ended"]').filter({ hasText: brief })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Announcement history' }).getByRole('row').filter({ hasText: standing }).first()).toBeVisible();
    await logout(page);
    await page.goto('/login');
    await expect(notice(page, standing)).toBeVisible();
    await expect(notice(page, brief)).toHaveCount(0);
  } finally {
    await loginAs(page, OPERATOR.username);
    await withdrawAll(page.request, '/api/platform/announcements', posted);
  }
});

test('a Unit Instance announcement reaches its members and nobody else, and goes when withdrawn', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const member = await browser.newContext();
  const outsider = await browser.newContext();
  const message = unique('G-8 all hands at 0900 Monday ');
  let id: string | null = null;
  try {
    const marine = await member.newPage();
    await registerAs(marine, unique('gmember'));
    await joinUnit(page.request, marine.request);
    const other = await outsider.newPage();
    await registerAs(other, unique('goutside'));

    await open(page, '/console/G8/announcements', 'Announcements');
    await page.getByLabel('Message').fill(message);
    await page.getByRole('button', { name: 'Post now' }).click();
    await toast(page, 'Posted. It shows now.');
    const row = page.locator('[data-announcement="showing"]').filter({ hasText: message });
    await expect(row).toBeVisible();
    id = (await (await page.request.get('/api/orgs/G8/announcements', { headers: H })).json()).announcements.find((a: { message: string }) => a.message === message)?.id ?? null;
    await expect(page.locator('[data-notice="announcement"]').filter({ hasText: message })).toBeVisible();
    await marine.goto('/');
    await expect(notice(marine, message)).toBeVisible();
    await expect(notice(marine, message)).toContainText(OPERATOR.unit_name);
    await other.goto('/');
    await expect(other.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(notice(other, message)).toHaveCount(0);

    await row.getByRole('button', { name: /^Withdraw the announcement/ }).click();
    await page.getByRole('dialog', { name: 'Withdraw this announcement?' }).getByRole('button', { name: 'Withdraw' }).click();
    await toast(page, 'Withdrawn. It is gone from every page.');
    await marine.reload();
    await expect(marine.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(notice(marine, message)).toHaveCount(0);
    id = null;
  } finally {
    if (id) await withdrawAll(page.request, '/api/orgs/G8/announcements', [id]);
    await member.close();
    await outsider.close();
  }
});

test('maintenance scheduled ahead is told on the sign-in page with its planned end, and goes when cancelled', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const message = unique('Vantage is moving to a new host ');
  const reason = `${'Moving the database to the new host. '.repeat(5)}Asked for in ${unique('ticket-')}`;
  let id: string | null = null;
  try {
    const made = await page.request.post('/api/platform/maintenance/schedule', { headers: H, data: { reason, message, startsAt: new Date(Date.now() + 26 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 28 * 3_600_000).toISOString() } });
    expect(made.ok(), await made.text()).toBeTruthy();
    id = (await made.json()).scheduled.id;
    await open(page, '/admin/maintenance', 'Maintenance');
    const row = page.locator('[data-window="scheduled"]').filter({ hasText: message });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Moving the database to the new host');
    // The step is in Recent maintenance with its whole detail in the cell, for a finger or the keyboard as for a mouse.
    const detail = page.getByRole('table', { name: 'Recent maintenance' }).getByRole('cell').filter({ hasText: reason.slice(-20) });
    await expect(detail).toHaveCount(1);
    expect(await detail.evaluate((cell) => cell.scrollWidth - cell.clientWidth), 'none of the detail is cut off').toBeLessThanOrEqual(1);

    await logout(page);
    await page.goto('/login');
    const told = page.locator('[data-notice="maintenance"]');
    await expect(told).toContainText(message);
    await expect(told).toContainText('Scheduled maintenance from');
    await expect(page.getByText('Moving the database to the new host')).toHaveCount(0);

    await loginAs(page, OPERATOR.username);
    await open(page, '/admin/maintenance', 'Maintenance');
    await page.locator('[data-window="scheduled"]').filter({ hasText: message }).getByRole('button', { name: /^Cancel the maintenance/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel this scheduled maintenance?' });
    await dialog.getByLabel('Note').fill('The move is postponed');
    await dialog.getByRole('button', { name: 'Cancel it' }).click();
    await toast(page, 'Cancelled. Nobody is told of it any more.');
    id = null;
    await logout(page);
    await page.goto('/login');
    await expect(page.locator('[data-notice="maintenance"]')).toHaveCount(0);
  } finally {
    if (id) {
      await loginAs(page, OPERATOR.username);
      await page.request.post(`/api/platform/maintenance/schedule/${id}/cancel`, { headers: H, data: {} });
    }
  }
});

test.afterAll(async ({ request }) => {
  // Nothing this file posted is left showing for the files after it.
  await request.post('/api/auth/login', { headers: H, data: { username: OPERATOR.username, password: PASSWORD } });
  const left = await (await request.get('/api/platform/announcements', { headers: H })).json().catch(() => ({ announcements: [] }));
  const ours = (left.announcements ?? []).filter((a: { message: string; state: string }) => /^(The roster feed|Drill weekend)/.test(a.message) && (a.state === 'showing' || a.state === 'scheduled'));
  await withdrawAll(request, '/api/platform/announcements', ours.map((a: { id: string }) => a.id));
  await request.post('/api/auth/logout', { headers: H });
});
