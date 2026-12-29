import { test, expect } from '@playwright/test';
import { ensureSetup, holdAnswer, joinUnit, loginAs, OPERATOR, PASSWORD, unique } from './fixtures';

/**
 * A dialog left while its answer is on the way. The answer is still said in a message and still brings the page up to
 * date, but a dialog opened since is not its own: it neither closes it, nor clears it, nor puts its refusal there.
 */

const H = { 'x-vantage-client': '1' };
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a move, or a step in a career plan, answered late leaves alone the dialog opened since', async ({ page, browser }) => {
  await loginAs(page, OPERATOR.username);
  const last = unique('Late');
  const others = await browser.newContext();
  for (const first of ['Avery', 'Blake']) {
    await others.clearCookies();
    const reg = await others.request.post('/api/auth/register', { headers: H, data: { username: `${first}${last}`.toLowerCase(), password: PASSWORD, first_name: first, last_name: `${first}${last}`, rank_id: 'LCpl' } });
    expect(reg.ok(), await reg.text()).toBeTruthy();
    await joinUnit(page.request, others.request);
  }
  await others.close();
  const teams = [unique('First Late '), unique('Second Late ')];
  for (const name of teams) expect((await page.request.post('/api/org/units', { headers: H, data: { name, short_name: name, parent_id: 'G8' } })).ok()).toBeTruthy();

  await page.goto('/team/roster');
  const row = (first: string) => page.locator('[data-person]').filter({ hasText: `${first}${last}` });
  const moveOf = (first: string) => page.getByRole('dialog', { name: new RegExp(`^Move .*${first}${last}`) });
  let answer = await holdAnswer(page, /\/members\/[^/]+\/move$/);
  await row('Avery').getByRole('button', { name: /^Move/ }).click();
  await moveOf('Avery').getByRole('button', { name: 'Move', exact: true }).click();
  await moveOf('Avery').getByRole('button', { name: 'Cancel' }).click();
  await row('Blake').getByRole('button', { name: /^Move/ }).click();
  await moveOf('Blake').getByRole('switch', { name: /Take their shared entries/ }).click();
  await expect(moveOf('Blake').getByRole('button', { name: 'Move', exact: true }), 'the other one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(page.getByRole('status').filter({ hasText: `Avery${last} moved to` }).first()).toBeAttached();
  await expect(moveOf('Blake')).toBeVisible();
  await expect(moveOf('Blake').getByRole('switch', { name: /Take their shared entries/ })).toBeChecked();
  await moveOf('Blake').getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/career');
  answer = await holdAnswer(page, /\/career\/steps$/);
  const step = page.getByRole('dialog', { name: 'Add a next step' });
  const add = page.getByRole('button', { name: 'Add a step' });
  await add.click();
  await step.getByLabel(/^Step/).fill(`First ${last}`);
  await step.getByRole('button', { name: 'Save' }).click();
  await step.getByRole('button', { name: 'Cancel' }).click();
  await add.click();
  await step.getByLabel(/^Step/).fill('Words of the second');
  answer();
  await expect(page.locator('main').getByText(`First ${last}`), 'the list holds what was saved').toBeAttached();
  await expect(step.getByLabel(/^Step/)).toHaveValue('Words of the second');
});
