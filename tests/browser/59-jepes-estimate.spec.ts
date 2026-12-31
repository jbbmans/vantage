import { test, expect, request as playwrightRequest, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, holdAnswer, joinUnit, loginAs, logout, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * The JEPES estimate on Readiness (ADR-0046): the order's worksheet worked on the figures a Lance Corporal enters, each
 * pillar open to its lines and the reason for each, a what-if that is never saved, and the next steps ranked by the
 * points they add. A leader who sees the Marine's readiness sees the same estimate on the Marine's page.
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });
const H = { 'x-vantage-client': '1' };

const panel = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

async function choose(page: Page, name: string, option: string) {
  await page.getByRole('combobox', { name, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

/** The figures of tests/server/jepesEstimate.test.ts's Lance Corporal, worked there by hand to 657. */
async function enterFigures(page: Page) {
  const fill = (label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value);
  await fill('Rifle destroys', '30');
  await fill('Drill types passed', '2');
  await choose(page, 'MCMAP belt', 'Grey');
  await fill('PFT', '250');
  await fill('CFT', '280');
  await fill('MarineNet CEUs', '25');
  await choose(page, 'Degree', 'Associate');
  await fill('Off-duty courses in service', '2');
  await fill('Off-duty courses in grade', '3');
  await fill('MOS qualification points', '30');
  await fill('MOS / Mission Accomplishment', '4.2');
  await fill('Leadership', '4.0');
  await fill('Individual Character', '4.4');
  await fill('Recruiting referrals who enlisted', '1');
}

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

test('a Lance Corporal sees the estimate, the reason for each line, a what-if that is never saved, and the steps by points', async ({ page }) => {
  const name = unique('jepes');
  await registerAs(page, name);
  await page.goto('/career/readiness');
  await expect(page.getByRole('heading', { level: 1, name: /JEPES readiness/ })).toBeVisible();
  const estimate = panel(page, 'Your JEPES estimate');
  await expect(estimate).toContainText('Lance Corporal and below tables');
  await expect(estimate).toContainText('Your score of record is the one on MOL.');
  await expect(page.getByText('Vantage never computes a JEPES score')).toHaveCount(0);
  // Nothing entered: every line is open, so the estimate is a range.
  await expect(estimate).toContainText('0 to 975');
  await expect(estimate).toContainText('a range until the blank figures are entered');

  // The reserve affiliation incentive is for an eligible Corporal, so a Lance Corporal is not offered it.
  await expect(page.getByRole('switch', { name: /Drill Instructor School/ })).toBeVisible();
  await expect(page.getByRole('switch', { name: /Reserve affiliation incentive/ })).toHaveCount(0);

  await enterFigures(page);
  await expect(estimate.locator('.text-3xl')).toHaveText('657');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Readiness saved.')).toBeVisible();

  await estimate.getByText('Warfighting', { exact: true }).click();
  await expect(estimate).toContainText('30 destroys with 2 drill types is Marksman, value 56 on the ARQ table.');
  await expect(page.getByLabel('Rifle qualification', { exact: true })).toHaveValue('Marksman');
  await expect(estimate).toContainText('Line 1d: 123 × 1.25 = 153.75, rounded to 154.');
  await expect(estimate.getByRole('link', { name: /ARQ Rifle Score, All Ranks E-4 and Below \(v27Aug21\)/ }).first()).toHaveAttribute('href', /marines\.mil/);
  await expect(estimate).toContainText('Line 6a: 154 + 160 + 113 + 210 + 20 = 657, of 1,000.');
  await estimate.getByText(/The tables this estimate reads/).click();
  await expect(estimate).toContainText('maradmin-367-21');

  const steps = panel(page, 'Where the points are');
  const points = (await steps.locator('li').filter({ hasText: 'From the order’s tables' }).locator('text=/^\\+\\d+ points?$/').allTextContents()).map((t) => Number(t.replace(/\D/g, '')));
  expect(points.length).toBeGreaterThan(2);
  expect(points).toEqual([...points].sort((a, b) => b - a));
  await expect(steps).toContainText('Also worth doing');

  const whatIf = panel(page, 'What if');
  await steps.getByRole('button', { name: /^Try it in the what-if: Advance to Green belt/ }).click();
  const result = whatIf.locator('[aria-live="polite"]');
  await expect(result).toBeFocused();
  // Grey 67 to Green 100 on Table 1: (56 + 100) x 1.25 = 195, against 154.
  await expect(result).toHaveText('With these changes: 698 of 1,000, 41 more than now.');
  await expect(whatIf).toContainText('Warfighting');
  await whatIf.getByLabel('What if: PFT', { exact: true }).fill('300');
  await expect(result).toContainText('more than now');
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  // From the keyboard, so the result that takes focus shows it: with the outline every control has, and no ring beside it.
  await whatIf.getByRole('button', { name: 'Start over' }).press('Enter');
  await expect(result).toHaveText(/Type a figure above/);
  await expect(result).toBeFocused();
  await expect(result).toHaveCSS('outline-style', 'solid');
  await expect(result).toHaveCSS('outline-width', '2px');
  await expect(result).toHaveCSS('box-shadow', 'none');

  const scan = await new AxeBuilder({ page }).include('main').analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

  await page.reload();
  await expect(panel(page, 'Your JEPES estimate').locator('.text-3xl')).toHaveText('657');
  await expect(panel(page, 'What if').locator('[aria-live="polite"]')).toHaveText(/Type a figure above/);

  const me = await (await page.request.get('/api/me')).json();
  const leader = await playwrightRequest.newContext({ baseURL: page.url().replace(/^(https?:\/\/[^/]+).*$/, '$1') });
  const signedIn = await leader.post('/api/auth/login', { headers: H, data: { username: OPERATOR.username, password: PASSWORD } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  await joinUnit(leader, page.request);
  await leader.dispose();
  await logout(page);
  await loginAs(page, OPERATOR.username);
  await page.goto(`/team/${me.user.id}`);
  await page.getByRole('tab', { name: 'Overview' }).click();
  const theirs = panel(page, 'JEPES estimate');
  await expect(theirs).toContainText('From the figures the Marine entered');
  await expect(theirs.locator('.text-3xl')).toHaveText('657');
  await expect(theirs).toContainText('The score of record is the one on MOL.');
});

test('a save changes only the figures typed here, and a figure changed in another window stays as it was left there', async ({ page }) => {
  await registerAs(page, unique('jepestwo'));
  const save = (data: Record<string, unknown>) => page.request.put('/api/me/readiness', { headers: H, data });
  const kept = async () => { const r = await (await page.request.get('/api/me/readiness')).json(); return [r.pft_score, r.cft_score, r.cmd_mos, r.degree]; };
  expect((await save({ pft_score: 250, cft_score: 280, cmd_mos: 4, degree: 'associate' })).ok()).toBeTruthy();
  await page.goto('/career/readiness');
  const [pft, cft, button] = [page.getByLabel('PFT', { exact: true }), page.getByLabel('CFT', { exact: true }), page.getByRole('button', { name: 'Save' })];
  await expect(cft).toHaveValue('280');
  await pft.fill('261');

  // The other window saves its own figure, and this page reads the figures again behind what is being typed.
  expect((await save({ cft_score: 291 })).ok()).toBeTruthy();
  const saveOf = () => page.waitForRequest((r) => r.method() === 'PUT' && new URL(r.url()).pathname === '/api/me/readiness');
  let sent = saveOf();
  await button.click();
  expect((await sent).postDataJSON(), 'what this window never touched is not sent').toEqual({ pft_score: '261' });
  await expect(page.getByText('Readiness saved.')).toBeVisible();
  await expect(cft).toHaveValue('291');
  await expect(button).toBeDisabled();
  expect(await kept()).toEqual([261, 291, 4, 'associate']);

  // A figure emptied here is cleared, and nothing else is.
  await pft.fill('');
  sent = saveOf();
  await button.click();
  expect((await sent).postDataJSON()).toEqual({ pft_score: null });
  await expect(button).toBeDisabled();
  expect(await kept()).toEqual([null, 291, 4, 'associate']);
});

test('a figure changed and then put back is not sent with the next one saved', async ({ page }) => {
  await registerAs(page, unique('jepesback'));
  const save = (data: Record<string, unknown>) => page.request.put('/api/me/readiness', { headers: H, data });
  expect((await save({ pft_score: 250, cft_score: 280 })).ok()).toBeTruthy();
  await page.goto('/career/readiness');
  const [pft, cft, button] = [page.getByLabel('PFT', { exact: true }), page.getByLabel('CFT', { exact: true }), page.getByRole('button', { name: 'Save' })];
  await expect(cft).toHaveValue('280');
  await cft.fill('281');
  await expect(button).toBeEnabled();
  await cft.fill('280');
  await expect(button, 'nothing is left to save').toBeDisabled();
  // A bonus nobody has recorded reads as off, so turned on and off again it is back to what is recorded.
  const bonus = page.getByRole('switch', { name: /^Drill Instructor School/ });
  await bonus.click();
  await expect(button).toBeEnabled();
  await bonus.click();
  await expect(bonus).not.toBeChecked();
  await expect(button, 'a bonus put back is not to be saved either').toBeDisabled();
  // Another window records a newer figure, which this one must not put back.
  expect((await save({ cft_score: 291 })).ok()).toBeTruthy();
  await pft.fill('261');
  const sent = page.waitForRequest((r) => r.method() === 'PUT' && new URL(r.url()).pathname === '/api/me/readiness');
  await button.click();
  expect((await sent).postDataJSON()).toEqual({ pft_score: '261' });
  await expect(page.getByText('Readiness saved.')).toBeVisible();
  await expect(cft).toHaveValue('291');
});

test('a figure put back while a save is on its way is not sent with the next one', async ({ page }) => {
  await registerAs(page, unique('jepesmid'));
  const save = (data: Record<string, unknown>) => page.request.put('/api/me/readiness', { headers: H, data });
  expect((await save({ pft_score: 250, cft_score: 280 })).ok()).toBeTruthy();
  await page.goto('/career/readiness');
  const [pft, cft, button] = [page.getByLabel('PFT', { exact: true }), page.getByLabel('CFT', { exact: true }), page.getByRole('button', { name: 'Save' })];
  await expect(cft).toHaveValue('280');
  const path = /\/api\/me\/readiness$/;
  let newer = 290;
  for (const [refused, first, next] of [[false, '261', '262'], [true, '263', '264']] as const) {
    const was = await cft.inputValue();
    const answer = await holdAnswer(page, path, { method: 'PUT', ...(refused ? { answered: (route) => route.fulfill({ status: 500, json: { error: 'Synthetic failure.', code: 'internal' } }) } : {}) });
    await pft.fill(first);
    await button.click();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await cft.fill('281');
    await cft.fill(was);
    answer();
    await expect(button).not.toHaveAttribute('aria-busy', 'true');
    // Another window records a newer figure, which the next save here must not put back.
    newer += 1;
    expect((await save({ cft_score: newer })).ok()).toBeTruthy();
    await pft.fill(next);
    const sent = page.waitForRequest((r) => r.method() === 'PUT' && path.test(new URL(r.url()).pathname));
    await button.click();
    expect((await sent).postDataJSON(), refused ? 'after a save that was refused' : 'after a save that went through').toEqual({ pft_score: next });
    await expect(cft).toHaveValue(String(newer));
    await expect(button).toBeDisabled();
  }
});

test('figures that could not be read are said to be missing, and no empty form is offered in their place', async ({ page }) => {
  await registerAs(page, unique('jepesdown'));
  expect((await page.request.put('/api/me/readiness', { headers: H, data: { pft_score: 250, cft_score: 280 } })).ok()).toBeTruthy();
  let down = true;
  await page.route('**/api/me/readiness', (route) => (down ? route.fulfill({ status: 500, json: { error: 'Synthetic failure.', code: 'internal' } }) : route.continue()));
  await page.goto('/career/readiness');
  await expect(page.getByText('Your readiness figures could not load')).toBeVisible();
  await expect(page.getByLabel('PFT', { exact: true }), 'an empty form saved would clear what was recorded').toHaveCount(0);
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel('PFT', { exact: true })).toHaveValue('250');
});

test('a refused figure is marked with the reason, and the mark goes once it is corrected and saved', async ({ page }) => {
  await registerAs(page, unique('jepes'));
  await page.goto('/career/readiness');
  await expect(page.getByRole('heading', { level: 1, name: /JEPES readiness/ })).toBeVisible();
  const figures = panel(page, 'Your figures');
  const pft = figures.getByLabel('PFT', { exact: true });
  const cft = figures.getByLabel('CFT', { exact: true });
  const save = page.getByRole('button', { name: 'Save' });
  // PFT and CFT share the limit, so the message alone does not say which of the two is wrong.
  await pft.fill('3000');
  await cft.fill('280');
  await save.click();
  await expect(pft).toBeFocused();
  await expect(pft).toHaveAttribute('aria-invalid', 'true');
  await expect(pft).toHaveAccessibleDescription(/Must be at most 300\.$/);
  await expect(cft).not.toHaveAttribute('aria-invalid', 'true');
  // Said once, beside the figure, and not again in a toast.
  await expect(page.getByText('Must be at most 300.')).toHaveCount(1);

  // The rifle figures are a part of their own, shown on both tracks.
  const destroys = figures.getByLabel('Rifle destroys', { exact: true });
  await pft.fill('285');
  await destroys.fill('51');
  await save.click();
  await expect(destroys).toBeFocused();
  await expect(destroys).toHaveAccessibleDescription(/Must be at most 50\.$/);
  await expect(pft).not.toHaveAttribute('aria-invalid', 'true');

  await destroys.fill('30');
  await save.click();
  await expect(page.getByText('Readiness saved.')).toBeVisible();
  await expect(figures.locator('[aria-invalid="true"]')).toHaveCount(0);
  await expect(figures.getByText(/Must be at most/)).toHaveCount(0);
  await expect(pft).toHaveValue('285');
});
