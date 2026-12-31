import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, holdAnswer, joinUnit, loginAs, logout, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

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

test('a draft made while another is previewed is not published or discarded unseen: the drafts are shown again first', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const before = (await (await page.request.get('/api/orgs/G8/overview', { headers: H })).json()).organization as { name: string; short_name: string | null };
  const hoursBefore = (await (await page.request.get('/api/orgs/G8/configuration', { headers: H })).json()).settings.work.claimExpiryHours as number;
  const hours = hoursBefore === 96 ? 120 : 96;
  const draft = async (setting: string, value: unknown) => expect((await page.request.put(`/api/orgs/G8/settings/drafts/${setting}`, { headers: H, data: { value } })).ok(), setting).toBeTruthy();
  const bar = page.getByRole('region', { name: 'Unpublished changes' });
  // A refusal is an alert, not a status.
  const refused = () => expect(page.getByRole('alert').filter({ hasText: 'The drafts changed since you read them' }).first()).toBeVisible();
  try {
    await draft('claimExpiryHours', hours);
    await open(page, '/console/G8/settings', 'Settings');
    await expect(bar).toContainText('One change not yet published.');
    await bar.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByRole('dialog', { name: 'Unpublished changes' });
    const drafts = preview.getByRole('list', { name: 'Drafts' }).getByRole('listitem');
    await expect(drafts).toHaveCount(1);

    // Someone else drafts a second change, which this page has not read.
    await draft('shortName', 'UNSEEN');
    await preview.getByRole('button', { name: 'Publish one change' }).click();
    await page.getByRole('dialog', { name: 'Publish one change?' }).getByRole('button', { name: 'Publish' }).click();
    await confirmSudoIfAsked(page);
    await refused();
    await expect(drafts, 'the drafts are shown again as they are').toHaveCount(2);
    await expect(drafts.filter({ hasText: 'UNSEEN' })).toBeVisible();
    const after = (await (await page.request.get('/api/orgs/G8/overview', { headers: H })).json()).organization as { short_name: string | null };
    expect(after.short_name, 'nothing was published').toBe(before.short_name);
    expect((await (await page.request.get('/api/orgs/G8/configuration', { headers: H })).json()).settings.work.claimExpiryHours).toBe(hoursBefore);

    // The same for a discard: "Discard 2 changes?" does not discard a third.
    await preview.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(preview).toHaveCount(0);
    await draft('name', `${before.name} (unseen)`);
    await bar.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('dialog', { name: 'Discard 2 changes?' }).getByRole('button', { name: 'Discard' }).click();
    await confirmSudoIfAsked(page);
    await refused();
    await expect(bar).toContainText('3 changes not yet published.');

    // Read again, what is asked is what is done.
    await bar.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('dialog', { name: 'Discard 3 changes?' }).getByRole('button', { name: 'Discard' }).click();
    await confirmSudoIfAsked(page);
    await toast(page, '3 drafts discarded.');
    await expect(bar).toHaveCount(0);
  } finally {
    // As it was, whatever became of the test: no draft left, and nothing a failed run published.
    await page.request.delete('/api/orgs/G8/settings/drafts', { headers: H }).catch(() => undefined);
    await page.request.patch('/api/orgs/G8', { headers: H, data: { name: before.name, short_name: before.short_name } });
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

test('an announcement edited while its form is open keeps the other person’s correction, and words both changed are shown before they are replaced', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const first = unique('Travel vouchers are due by 1200 Thursday ');
  const corrected = first.replace('Thursday', 'Wednesday');
  const posted: string[] = [];
  const showing = (text: string) => page.locator('[data-announcement="showing"]').filter({ hasText: text });
  try {
    const made = await page.request.post('/api/orgs/G8/announcements', { headers: H, data: { message: first } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const id = (await made.json()).announcement.id as string;
    posted.push(id);
    const theirs = async (message: string) => expect((await page.request.patch(`/api/orgs/G8/announcements/${id}`, { headers: H, data: { message } })).ok(), message).toBeTruthy();
    const held = async () => ((await (await page.request.get('/api/orgs/G8/announcements', { headers: H })).json()).announcements as Array<{ id: string; message: string }>).find((a) => a.id === id)?.message;
    await open(page, '/console/G8/announcements', 'Announcements');
    const dialog = page.getByRole('dialog', { name: 'Edit the announcement' });

    // The form is open when someone else corrects the words. This person moves only the end.
    await showing(first).getByRole('button', { name: /^Edit the announcement/ }).click();
    await theirs(corrected);
    const end = await page.evaluate(() => {
      const d = new Date(Date.now() + 3 * 3_600_000);
      const two = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
    });
    await dialog.getByLabel('Ends').fill(end);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Announcement changed.');
    await expect(showing(corrected), 'the correction stays').toBeVisible();
    await expect(showing(first)).toHaveCount(0);

    // Both change the words: the second is shown what they read now before replacing them.
    await showing(corrected).getByRole('button', { name: /^Edit the announcement/ }).click();
    const again = corrected.replace('1200', '1100');
    await theirs(again);
    await dialog.getByLabel('Message').fill(`${corrected}, sharp`);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await confirmSudoIfAsked(page);
    await expect(dialog.getByRole('alert')).toContainText(`Its words now read: “${again}”.`);
    await expect(dialog.getByLabel('Message'), 'what was typed stays').toHaveValue(`${corrected}, sharp`);
    expect(await held(), 'nothing was replaced').toBe(again);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Announcement changed.');
    await expect(showing(`${corrected}, sharp`)).toBeVisible();
  } finally {
    await withdrawAll(page.request, '/api/orgs/G8/announcements', posted);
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

test('a maintenance window’s planned end moved while its form is open keeps the notice someone else corrected since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const message = unique('Vantage closes for the move on Thursday ');
  const corrected = message.replace('Thursday', 'Wednesday');
  const reason = `Moving the database to the new host, asked for in ${unique('ticket-')}`;
  let id: string | null = null;
  try {
    const made = await page.request.post('/api/platform/maintenance/schedule', { headers: H, data: { reason, message, startsAt: new Date(Date.now() + 26 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 28 * 3_600_000).toISOString() } });
    expect(made.ok(), await made.text()).toBeTruthy();
    id = (await made.json()).scheduled.id;
    await open(page, '/admin/maintenance', 'Maintenance');
    await page.locator('[data-window="scheduled"]').filter({ hasText: message }).getByRole('button', { name: /^Change the maintenance/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Change scheduled maintenance' });
    await expect(dialog.getByLabel('What everyone is told')).toHaveValue(message);
    // Someone else corrects what everyone is told, and why, while this form is open.
    const theirs = await page.request.patch(`/api/platform/maintenance/schedule/${id}`, { headers: H, data: { message: corrected, reason: `${reason}, a day earlier` } });
    expect(theirs.ok(), await theirs.text()).toBeTruthy();
    const end = await page.evaluate(() => {
      const d = new Date(Date.now() + 29 * 3_600_000);
      const two = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
    });
    await dialog.getByLabel('Planned end').fill(end);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Changed. Everyone is told the new times.');
    const row = page.locator('[data-window="scheduled"]').filter({ hasText: corrected });
    await expect(row, 'their notice stays').toBeVisible();
    await expect(row, 'and their reason').toContainText('a day earlier');
    await expect(page.locator('[data-window="scheduled"]').filter({ hasText: message })).toHaveCount(0);
  } finally {
    if (id) await page.request.post(`/api/platform/maintenance/schedule/${id}/cancel`, { headers: H, data: { note: 'A test window' } });
  }
});

test('scheduled maintenance cancelled or moved late leaves alone the one opened since, and starts it with an empty note', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const messages = [unique('Closing for the move '), unique('Closing for the test of the copies '), unique('Closing for the new disk ')];
  const ids: string[] = [];
  const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
  try {
    for (const [i, message] of messages.entries()) {
      const made = await page.request.post('/api/platform/maintenance/schedule', { headers: H, data: { reason: 'Moving the database to the new host', message, startsAt: hours(50 + i * 10), endsAt: hours(52 + i * 10) } });
      expect(made.ok(), await made.text()).toBeTruthy();
      ids.push((await made.json()).scheduled.id);
    }
    await open(page, '/admin/maintenance', 'Maintenance');
    const row = (message: string) => page.locator('[data-window="scheduled"]').filter({ hasText: message });
    const cancel = page.getByRole('dialog', { name: 'Cancel this scheduled maintenance?' });
    const note = cancel.getByLabel('Note');
    const cancelled = await holdAnswer(page, /\/api\/platform\/maintenance\/schedule\/[^/]+\/cancel$/);
    await row(messages[0]).getByRole('button', { name: /^Cancel the maintenance/ }).click();
    await note.fill('The move is postponed');
    await cancel.getByRole('button', { name: 'Cancel it' }).click();
    await cancel.getByRole('button', { name: 'Keep it' }).click();
    await row(messages[1]).getByRole('button', { name: /^Cancel the maintenance/ }).click();
    await expect(note, 'what was said of the other is not said of this one').toHaveValue('');
    await expect(cancel.getByRole('button', { name: 'Cancel it' })).not.toHaveAttribute('aria-busy', 'true');
    await note.fill('The copies were tested last week');
    cancelled();
    await expect(row(messages[0])).toHaveCount(0);
    await expect(note, 'nor does the answer about the other close it').toHaveValue('The copies were tested last week');
    await cancel.getByRole('button', { name: 'Cancel it' }).click();
    await expect(cancel).toHaveCount(0);

    // Moving one is the same: its answer leaves alone the change being made to another.
    const extra = await page.request.post('/api/platform/maintenance/schedule', { headers: H, data: { reason: 'Moving the database to the new host', message: messages[0], startsAt: hours(90), endsAt: hours(92) } });
    expect(extra.ok(), await extra.text()).toBeTruthy();
    ids.push((await extra.json()).scheduled.id);
    await page.reload();
    const change = page.getByRole('dialog', { name: 'Change scheduled maintenance' });
    const reason = change.getByLabel(/^Reason for closing/);
    const moved = await holdAnswer(page, /\/api\/platform\/maintenance\/schedule\/[^/]+$/, { method: 'PATCH' });
    await row(messages[0]).getByRole('button', { name: /^Change the maintenance/ }).click();
    await reason.fill('Moving the database, now with the files');
    await change.getByRole('button', { name: 'Save' }).click();
    await expect(change.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true');
    await change.getByRole('button', { name: 'Cancel' }).click();
    await row(messages[2]).getByRole('button', { name: /^Change the maintenance/ }).click();
    await reason.fill('Replacing the disk the copies are on');
    moved();
    await expect(row(messages[0])).toContainText('Moving the database, now with the files');
    await expect(reason).toHaveValue('Replacing the disk the copies are on');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    for (const id of ids) await page.request.post(`/api/platform/maintenance/schedule/${id}/cancel`, { headers: H, data: {} });
  }
});

test('a request about a limit answered late leaves alone the one opened since', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // Asking takes other Vantage Administrators, so two of their requests are laid over the page's own answer.
  const asked = (id: string, name: string, value: number) => ({
    id, setting: 'idleMinutes', value, reason: `Matching the policy ${name} was given`, requested_by: `asked-by-${id}`, requested_by_name: name, requested_at: new Date().toISOString(),
    status: 'pending', decided_by: null, decided_by_name: null, decided_at: null, decision_note: null, used_at: null, expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  });
  let waiting = [asked('one', 'Kit Earlier', 20), asked('two', 'Lou Later', 25)];
  await page.route('**/api/platform/limits', async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...await answer.json(), approvals: waiting, approvers: 2 } });
  });
  await open(page, '/admin/limits', 'Limits');
  const request = (name: string) => page.locator('[data-limit="idleMinutes"] [data-approval="pending"]').filter({ hasText: name });
  for (const [press, title, done] of [['Deny', 'Deny this request?', 'deny'], ['Approve', 'Approve idle sign-out at', 'approve']] as const) {
    waiting = [asked('one', 'Kit Earlier', 20), asked('two', 'Lou Later', 25)];
    await page.reload();
    const answered = await holdAnswer(page, new RegExp(`/api/platform/limit-approvals/one/${done}$`), { answered: async (route) => { waiting = waiting.slice(1); await route.fulfill({ json: { approval: { ...asked('one', 'Kit Earlier', 20), status: 'approved' } } }); } });
    const dialog = page.getByRole('dialog', { name: title });
    const send = dialog.getByRole('button', { name: press });
    await request('Kit Earlier').getByRole('button', { name: press }).click();
    if (press === 'Deny') await dialog.getByLabel('Why').fill('Keep it at the policy');
    await send.click();
    await expect(send).toHaveAttribute('aria-busy', 'true');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await request('Lou Later').getByRole('button', { name: press }).click();
    await expect(send, `${press}: the other one’s wait is not this one’s`).not.toHaveAttribute('aria-busy', 'true');
    if (press === 'Deny') await dialog.getByLabel('Why').fill('It was raised last week');
    answered();
    await expect(request('Kit Earlier')).toHaveCount(0);
    await expect(dialog, `${press}: nor does its answer close it`).toBeVisible();
    if (press === 'Deny') await expect(dialog.getByLabel('Why')).toHaveValue('It was raised last week');
  }

  // Nor does an approval close the change begun on the same limit since, or take its reason.
  waiting = [asked('one', 'Kit Earlier', 20)];
  await page.reload();
  const approved = await holdAnswer(page, /\/api\/platform\/limit-approvals\/one\/approve$/, { answered: async (route) => { waiting = []; await route.fulfill({ json: { approval: { ...asked('one', 'Kit Earlier', 20), status: 'approved' } } }); } });
  const ask = page.getByRole('dialog', { name: 'Approve idle sign-out at' });
  await request('Kit Earlier').getByRole('button', { name: 'Approve' }).click();
  await ask.getByRole('button', { name: 'Approve' }).click();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  const idle = page.locator('[data-limit="idleMinutes"]');
  await idle.getByRole('button', { name: 'Change idle sign-out' }).click();
  await idle.getByLabel('New value, in minutes').fill('17');
  await idle.getByLabel('Why').fill('Matching the policy given this week');
  await expect(idle.getByRole('button', { name: 'Ask for approval' })).not.toHaveAttribute('aria-busy', 'true');
  approved();
  await expect(request('Kit Earlier')).toHaveCount(0);
  await expect(idle.getByLabel('New value, in minutes')).toHaveValue('17');
  await expect(idle.getByLabel('Why')).toHaveValue('Matching the policy given this week');

  // A limit saved leaves alone the value typed since.
  const largest = page.locator('[data-limit="attachmentMaxBytes"]');
  const saved = await holdAnswer(page, /\/api\/platform\/limits\/attachmentMaxBytes$/, { method: 'PUT', answered: (route) => route.fulfill({ json: {} }) });
  await largest.getByRole('button', { name: 'Change largest attachment' }).click();
  await largest.getByLabel('New value, in MB').fill('1');
  await largest.getByRole('button', { name: 'Save' }).click();
  await largest.getByLabel('New value, in MB').fill('2');
  saved();
  await toast(page, 'Largest attachment set to 1 MB.');
  await expect(largest.getByLabel('New value, in MB')).toHaveValue('2');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('maintenance moved or scheduled late leaves alone the dialog opened since, and what is being typed', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // Maintenance the schedule began is laid over the page's own answer: nothing here closes Vantage or reaches the server.
  const window = { reason: 'Moving the database to the new host', message: null, until: new Date(Date.now() + 3_600_000).toISOString(), startedAt: new Date().toISOString(), startedBy: 'someone', startedByName: 'Kit Earlier', scheduledId: 'planned' };
  await page.route('**/api/platform/maintenance', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), maintenance: true, window, notice: 'Vantage is closed for scheduled maintenance.' } });
  });
  await open(page, '/admin/maintenance', 'Maintenance');
  const end = page.getByRole('dialog', { name: 'End maintenance and open Vantage again?' });
  const note = end.getByLabel('Note');
  await page.getByRole('button', { name: 'End maintenance' }).click();
  await note.fill('Left before it was sent');
  await end.getByRole('button', { name: 'Cancel' }).click();

  const move = page.getByRole('dialog', { name: 'Move the planned end?' });
  const moved = await holdAnswer(page, /\/api\/platform\/maintenance\/schedule\/planned$/, { method: 'PATCH', answered: (route) => route.fulfill({ status: 409, json: { error: 'It has ended already.' } }) });
  await page.getByRole('button', { name: 'Move the planned end' }).click();
  await move.getByLabel('Opens again').fill('2031-01-01T08:00');
  await move.getByRole('button', { name: 'Move it' }).click();
  await move.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'End maintenance' }).click();
  await expect(note, 'what was typed before it was left is not kept for the next').toHaveValue('');
  await expect(end.getByRole('button', { name: 'End maintenance' }), 'the move’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  await note.fill('The integrity checks passed');
  moved();
  await expect(page.locator('[data-toasts] [role="alert"]').filter({ hasText: 'It has ended already.' })).toBeAttached();
  await expect(note).toHaveValue('The integrity checks passed');
  await end.getByRole('button', { name: 'Cancel' }).click();

  // The form that schedules another empties only what was sent.
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Schedule', exact: true }) });
  const reason = form.getByLabel(/^Reason for closing/);
  const told = form.getByLabel(/^What everyone is told/);
  await reason.fill('Moving the database to the new host');
  await told.fill('Vantage is moving');
  await form.getByLabel(/^Closes/).fill('2031-02-01T08:00');
  await form.getByLabel(/^Planned end/).fill('2031-02-01T10:00');
  const scheduled = await holdAnswer(page, /\/api\/platform\/maintenance\/schedule$/, { answered: (route) => route.fulfill({ json: { scheduled: {} } }) });
  await form.getByRole('button', { name: 'Schedule' }).click();
  await reason.fill('Replacing the disk the copies are on');
  scheduled();
  await expect(told).toHaveValue('');
  await expect(form.getByLabel(/^Closes/)).toHaveValue('');
  await expect(reason).toHaveValue('Replacing the disk the copies are on');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a setting saved shows at once in either console, and what is typed while it is on its way stays', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const { organization, welcomeMessage } = await (await page.request.get('/api/orgs/G8/overview', { headers: H })).json();
  const { runtime } = await (await page.request.get('/api/platform/overview', { headers: H })).json();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  /** Saves a setting, with the reading that follows held back: what shows then is what the save answered. */
  const saveAndLook = async (overview: RegExp, label: string, text: string) => {
    await page.getByRole('button', { name: `Edit ${label.toLowerCase()}` }).click();
    await page.getByRole('textbox', { name: label }).fill(text);
    const read = await holdAnswer(page, overview, { method: 'GET' });
    await save.click();
    await expect(page.getByRole('textbox', { name: label })).toHaveCount(0);
    await expect(page.locator(`[data-setting="${label}"]`), `${label}: what was saved, not what stood before it`).toContainText(text);
    read();
  };
  try {
    await open(page, '/console/G8/settings', 'Settings');
    const org = /\/api\/orgs\/G8\/overview$/;
    await saveAndLook(org, 'Unit Instance name', unique('G-8 shown at once '));
    await saveAndLook(org, 'Welcome message', unique('Start with Today '));

    // Corrected while it is on its way: the field stays open with the correction.
    const answered = await holdAnswer(page, /\/api\/orgs\/G8$/, { method: 'PATCH' });
    await page.getByRole('button', { name: 'Edit short name' }).click();
    const short = page.getByRole('textbox', { name: 'Short name' });
    await short.fill('G8 FIRST');
    await save.click();
    await short.fill('G8 NEXT');
    answered();
    await toast(page, 'Short name saved.');
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    await expect(short).toHaveValue('G8 NEXT');

    // Put back from its history, the switch shows what holds now and not what was last pressed.
    const ask = page.getByRole('switch', { name: 'Ask a Lead Unit Manager first' });
    const was = await ask.getAttribute('aria-checked');
    await ask.click();
    await expect(ask).not.toHaveAttribute('aria-checked', was ?? '');
    await page.getByRole('table', { name: 'Unit Instance settings history' }).getByRole('row').nth(1).getByRole('button', { name: /^Put back vantage access to / }).click();
    await page.getByRole('dialog', { name: 'Put back an earlier value' }).getByRole('button', { name: 'Put back', exact: true }).click();
    await expect(ask).toHaveAttribute('aria-checked', was ?? '');

    await open(page, '/admin/settings', 'Platform settings');
    await saveAndLook(/\/api\/platform\/overview$/, 'Organization name', unique('Shown at once '));
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.patch('/api/orgs/G8', { headers: H, data: { name: organization.name, short_name: organization.short_name, settings: { vantageAccess: organization.settings.vantageAccess } } });
    await page.request.put('/api/orgs/G8/welcome', { headers: H, data: { message: welcomeMessage } });
    await page.request.put('/api/platform/runtime', { headers: H, data: { organizationName: runtime.organizationName ?? '' } });
  }
});
