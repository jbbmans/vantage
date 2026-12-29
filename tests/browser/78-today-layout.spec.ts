import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, instanceDay, joinUnit, loginAs, quickLog, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Today's layout (ADR-0080): a Unit Manager hides a panel and moves another for the Unit Instance's people; a member sees
 * it, arranges their own Today, and follows the Unit Instance's again. The suite shares one server, so the test puts the
 * layout back as it found it.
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
/** Whether one panel's heading comes before another's on the page. */
const comesBefore = (page: Page, first: string, second: string) => page.evaluate(([a, b]) => {
  const find = (name: string) => [...document.querySelectorAll('h2')].find((h) => h.textContent?.trim() === name);
  const x = find(a); const y = find(b);
  return Boolean(x && y && x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING);
}, [first, second]);

test('a Unit Manager lays out Today for the Unit Instance; a member sees it, arranges their own, and follows it again', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  await registerAs(member, unique('laidout'));
  await joinUnit(page.request, member.request);
  try {
    await page.goto('/console/G8/today');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Dashboard layout', level: 1 })).toBeVisible();
    await expect(page.getByText('This follows Vantage’s layout until you save one here.')).toBeVisible();
    const outcomes = page.getByRole('switch', { name: /^Outcomes you logged/ });
    await outcomes.click();
    await expect(outcomes).toHaveAttribute('aria-checked', 'false');
    await page.getByRole('button', { name: 'Move Your record and development up' }).click();
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-move')), { message: 'focus stays with the panel that moved' }).toBe('personal:down');
    // Where it is now is said too, counting every panel the list shows in that part of the page.
    const place = page.getByRole('status').filter({ hasText: /^Your record and development, / });
    await expect(place).toHaveText('Your record and development, 1 of 3');
    await page.keyboard.press('Enter');
    await expect(place).toHaveText('Your record and development, 2 of 3');
    await page.getByRole('button', { name: 'Move Your record and development up' }).click();
    await expect(place).toHaveText('Your record and development, 1 of 3');
    await page.getByRole('button', { name: 'Save layout' }).click();
    await toast(page, 'Today’s layout saved.');
    await expect(page.getByText('This layout is chosen here.')).toBeVisible();
    await axe(page, '/console/G8/today');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll at 390px').toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });

    await member.goto('/');
    await expect(member.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await expect(member.getByRole('heading', { name: 'Your record and development' })).toBeVisible();
    await expect(member.getByRole('heading', { name: /^Outcomes you logged/ }), 'hidden by the Unit Instance').toHaveCount(0);
    expect(await comesBefore(member, 'Your record and development', 'Since you last looked'), 'moved up by the Unit Instance').toBe(true);

    await member.getByRole('button', { name: 'Arrange', exact: true }).click();
    const dialog = member.getByRole('dialog', { name: 'Arrange Today' });
    await expect(dialog.getByText(/your Unit Instance’s layout until you save your own/)).toBeVisible();
    await expect(dialog, 'what the dialog is for is read with its name').toHaveAccessibleDescription(/^Show, hide and order Today’s panels for yourself/);
    await dialog.getByRole('switch', { name: /^Outcomes you logged/ }).click();
    await axe(member, 'the Arrange Today dialog');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(member, 'Today saved.');
    await expect(member.getByRole('heading', { name: /^Outcomes you logged/ }), 'their own layout comes first').toBeVisible();

    await member.getByRole('button', { name: 'Arrange', exact: true }).click();
    await member.getByRole('dialog', { name: 'Arrange Today' }).getByRole('button', { name: 'Use your Unit Instance’s layout' }).click();
    await toast(member, 'Today follows your Unit Instance’s layout again.');
    await expect(member.getByRole('heading', { name: /^Outcomes you logged/ })).toHaveCount(0);
  } finally {
    await page.request.put('/api/orgs/G8/today-layout', { headers: H, data: { layout: null } });
    await context.close();
  }
});

test('the history of Today’s layout names its panels, and so does the question before a layout is put back', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const put = async (layout: unknown) => { const r = await page.request.put('/api/orgs/G8/today-layout', { headers: H, data: { layout } }); expect(r.ok(), await r.text()).toBeTruthy(); };
  const order = ['figures', 'available', 'waiting', 'changes', 'personal', 'pickUp', 'unit', 'outcomes'];
  try {
    await put({ hidden: ['outcomes'], order });
    await put({ hidden: [], order: [] });
    await page.goto('/console/G8/today');
    await confirmSudoIfAsked(page);
    await page.getByRole('button', { name: 'History of today’s layout' }).click();
    const history = page.getByRole('table', { name: 'History of today’s layout' });
    const cells = (row: number) => history.getByRole('row').nth(row).getByRole('cell');
    await expect(cells(1).nth(2)).toHaveText('Hidden: Outcomes you logged; in its own order');
    await expect(cells(1).nth(3)).toHaveText('Every panel shown');
    await expect(cells(2).nth(2)).toHaveText('No layout chosen here');
    await expect(history).not.toContainText('{');
    await history.getByRole('row').nth(1).getByRole('button', { name: /^Put back/ }).click();
    const question = page.getByRole('dialog', { name: 'Put back an earlier value' });
    await expect(question).toContainText('goes back to Hidden: Outcomes you logged; in its own order, what it held before');
    await question.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await put(null);
  }
});

test('a layout put back from its history is the one the editor shows, with nothing left to save', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  try {
    await page.goto('/console/G8/today');
    await confirmSudoIfAsked(page);
    const outcomes = page.getByRole('switch', { name: /^Outcomes you logged/ });
    const save = page.getByRole('button', { name: 'Save layout' });
    // One layout saved with the panel shown, then one with it hidden, which is what is taken back.
    await save.click();
    await expect(page.getByText('This layout is chosen here.')).toBeVisible();
    await outcomes.click();
    await page.getByRole('button', { name: 'Undo changes' }).press('Enter');
    await expect(save, 'what took back the change is gone, and hands on the keyboard').toBeFocused();
    await outcomes.click();
    await save.press('Enter');
    await expect(page.getByRole('button', { name: 'Undo changes' })).toHaveCount(0);
    await expect(save, 'saved, so there is nothing more to save').toBeDisabled();
    await expect(save, 'and the keyboard is still on it').toBeFocused();
    await expect(outcomes).toHaveAttribute('aria-checked', 'false');

    await page.getByRole('button', { name: 'History of today’s layout' }).click();
    await page.getByRole('table', { name: 'History of today’s layout' }).getByRole('row').nth(1).getByRole('button', { name: /^Put back/ }).click();
    await page.getByRole('dialog', { name: 'Put back an earlier value' }).getByRole('button', { name: 'Put back' }).click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Today’s layout put back.');
    await expect(outcomes, 'the layout now in force').toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('button', { name: 'Undo changes' })).toHaveCount(0);
    await expect(save, 'nothing that would take the restore back').toBeDisabled();
  } finally {
    await page.request.put('/api/orgs/G8/today-layout', { headers: H, data: { layout: null } });
  }
});

test('the unit panel counts what a member shares from Today as soon as it is saved', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  // Below three contributors the panel says "Withheld" before and after, so three others have shared something already.
  for (const n of [1, 2, 3]) {
    const other = await browser.newContext();
    const sharer = await other.newPage();
    await registerAs(sharer, unique(`sharer${n}`));
    await joinUnit(page.request, sharer.request);
    const shared = await sharer.request.post('/api/records/activities', { headers: H, data: { title: 'Reconciled the open commitments', date: instanceDay(1), visibility: 'unit', unit_id: 'G8' } });
    expect(shared.ok(), await shared.text()).toBeTruthy();
    await other.close();
  }
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const member = await context.newPage();
  try {
    await registerAs(member, unique('counted'));
    await joinUnit(page.request, member.request);
    await member.goto('/');
    const figure = (label: string) => member.locator('.stat').filter({ has: member.getByText(label, { exact: true }) }).locator('.stat-value');
    await expect(figure('Contributors')).toHaveText(/^\d+$/);
    const contributors = Number(await figure('Contributors').textContent());

    const log = await quickLog(member, 'Reconciled 12 ULOs');
    await log.getByRole('button', { name: 'Organization, system, notes, visibility' }).click();
    await log.getByRole('radio', { name: /^Share with unit/ }).click();
    await log.getByRole('button', { name: 'Save activity' }).click();
    await expect(log).toHaveCount(0);
    await expect(figure('Contributors'), 'one more person has shared work').toHaveText(String(contributors + 1));
  } finally { await context.close(); }
});

test('the unit’s overview lists a goal just shared with the unit, on coming back within the minute it is kept', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/team');
  await expect(page.locator('.stat').filter({ has: page.getByText('Unit goals', { exact: true }) })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Primary' });
  await menu.getByRole('link', { name: 'Training & Development', exact: true }).click();
  await menu.getByRole('link', { name: 'Goals', exact: true }).click();
  await page.getByRole('button', { name: 'New goal' }).first().click();
  const form = page.getByRole('dialog', { name: 'New goal' });
  const title = unique('Close the aged obligations ');
  await form.getByLabel('Goal', { exact: true }).fill(title);
  await form.getByRole('radio', { name: /^Share with unit/ }).click();
  await form.getByRole('button', { name: 'Add goal' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await menu.getByRole('link', { name: 'Personnel', exact: true }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Goals', exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: title })).toBeVisible();
});
