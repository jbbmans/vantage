import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, holdAnswer, loginAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * Demonstration instances (ADR-0076): a Vantage Administrator makes one, adds a person in one step and hands over the
 * sign-in details shown once; the person sees the demonstration and nothing else; access ends from the list. The page
 * reads cleanly to assistive technology and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
async function axe(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  expect(serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), where).toEqual([]);
}

test('a demonstration instance is made, a person is added in one step, sees only it, and their access is ended (ADR-0076)', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin/demo');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Demonstration', level: 1 })).toBeVisible();
  await expect(page.getByText(/For people outside your organization, offer the synthetic demonstration site instead/), 'people outside it are offered the synthetic site (ADR-0076)').toBeVisible();
  // The suite shares one server: make one only if none is there yet.
  const make = page.getByRole('button', { name: 'Make a demonstration instance' });
  if (await make.isVisible()) {
    await make.click();
    await confirmSudoIfAsked(page);
    await toast(page, 'Demonstration instance made.');
  }
  const form = page.getByRole('form', { name: 'Add people to the demonstration' });
  await expect(form).toBeVisible();
  await axe(page, '/admin/demo');

  const email = `${unique('alex.morgan.')}@example.mil`;
  await form.getByLabel('First name').fill('Alex');
  await form.getByLabel('Last name').fill('Morgan');
  await expect(form.getByRole('button', { name: 'Add this person' }), 'an email first').toBeDisabled();
  await form.getByLabel('Email').fill(email);
  await form.getByRole('button', { name: 'Add this person' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Added one person.');
  const details = page.getByRole('list', { name: 'Sign-in details' });
  await expect(details).toContainText('Alex Morgan');
  const shown = await details.innerText();
  const username = shown.match(/Username\s+(\S+)/)?.[1] ?? '';
  const password = shown.match(/Temporary password\s+(\S+)/)?.[1] ?? '';
  expect(username).toMatch(/^alex\.morgan\./);
  expect(password).toMatch(/^[a-z]+-[a-z]+-[a-z]+-\d{4}$/);
  await axe(page, 'the sign-in details shown once');

  // A second person, before the first one's details are handed over: both are kept until Done, and a password already
  // shown stays when its person is added again, which makes no new one.
  const people = /\/api\/platform\/demo-instances\/[^/]+\/people$/;
  const fill = async (row: ReturnType<typeof form.getByRole>, first: string, last: string, address: string) => {
    await row.getByLabel('First name').fill(first);
    await row.getByLabel('Last name').fill(last);
    await row.getByLabel('Email').fill(address);
  };
  const row = form.getByRole('group');
  // A slow line: the next person is typed while the answer about this one is on its way, and only this one's row goes.
  let answered = await holdAnswer(page, people);
  await fill(row, 'Riley', 'Example', `${unique('riley.example.')}@example.mil`);
  await form.getByRole('button', { name: 'Add this person' }).click();
  await form.getByRole('button', { name: 'Add another person' }).click();
  await fill(form.getByRole('group', { name: 'Person 2' }), 'Alex', 'Morgan', email);
  answered();
  await expect(details).toContainText('Riley Example');
  await expect(details, 'the first person’s details are still there').toContainText(password);
  await expect(details.getByText(/^Temporary password [a-z]+-/)).toHaveCount(2);
  await expect(row, 'the row of the one added is gone').toHaveCount(1);
  await expect(row.getByLabel('Email')).toHaveValue(email);
  await expect(row.getByLabel('Email'), 'still being typed in').toBeFocused();
  // Typed over the row that was sent, before its email is reached: what was typed stays, what was sent does not.
  answered = await holdAnswer(page, people);
  await form.getByRole('button', { name: 'Add this person' }).click();
  await row.getByLabel('First name').fill('Sam');
  answered();
  await expect(row.getByLabel('Email'), 'the form is ready for the next person').toHaveValue('');
  await expect(row.getByLabel('Last name')).toHaveValue('');
  await expect(row.getByLabel('First name')).toHaveValue('Sam');
  await expect(details.getByRole('listitem')).toHaveCount(2);
  await expect(details.getByRole('listitem').filter({ hasText: 'Alex Morgan' })).toContainText(password);
  // A browser that refuses the clipboard says so, as it does for a join code.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('refused')) } });
    document.execCommand = () => false;
  });
  await page.getByRole('button', { name: 'Copy the sign-in details for Riley Example' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not copy.' })).toBeVisible();

  // A fresh copy is another instance with the same people. Details not handed over yet are still to hand over: they are
  // shown once, and the accounts keep their passwords.
  await page.getByRole('button', { name: 'Fresh copy' }).click();
  await page.getByRole('dialog', { name: 'Start a fresh copy?' }).getByRole('button', { name: 'Fresh copy' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'A fresh copy is ready.');
  await expect(page.getByRole('table', { name: 'People in the demonstration' }).getByRole('row').filter({ hasText: email })).toBeVisible();
  await expect(details.getByRole('listitem').filter({ hasText: 'Alex Morgan' })).toContainText(password);
  await expect(details.getByRole('listitem')).toHaveCount(2);

  // The person, in a browser of their own: a temporary password changed first, then the demonstration and nothing else.
  const demoId = ((await (await page.request.get('/api/platform/demo-instances', { headers: H })).json()).instances[0].orgId) as string;
  const theirs = await browser.newContext();
  try {
    const first = await theirs.request.post('/api/auth/login', { headers: H, data: { username, password } });
    expect((await first.json()).mustChangePassword).toBe(true);
    expect((await theirs.request.post('/api/me/password', { headers: H, data: { current_password: password, new_password: PASSWORD } })).ok()).toBeTruthy();
    expect((await theirs.request.post('/api/auth/login', { headers: H, data: { username, password: PASSWORD } })).ok()).toBeTruthy();
    expect((await theirs.request.get(`/api/orgs/${demoId}/overview`, { headers: H })).status()).toBe(200);
    expect((await theirs.request.get('/api/orgs/G8/overview', { headers: H })).status(), 'no other Unit Instance').toBe(404);
  } finally {
    await theirs.close();
  }

  await page.getByRole('button', { name: 'Done' }).click();
  const table = page.getByRole('table', { name: 'People in the demonstration' });
  await expect(table.getByRole('row').filter({ hasText: email })).toContainText('Lead Unit Manager and unit leader');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'nothing scrolls sideways on a phone').toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await table.getByRole('button', { name: 'End access for Alex Morgan' }).click();
  await page.getByRole('dialog', { name: 'End Alex Morgan’s access?' }).getByRole('button', { name: 'End access' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Access ended.');
  await expect(table.getByRole('row').filter({ hasText: email })).toHaveCount(0);
});

test('sign-in details still to hand over follow their people to a fresh copy this page was never told of', async ({ page }) => {
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin/demo');
  await confirmSudoIfAsked(page);
  const make = page.getByRole('button', { name: 'Make a demonstration instance' });
  const form = page.getByRole('form', { name: 'Add people to the demonstration' });
  await expect(make.or(form)).toBeVisible();
  if (await make.isVisible()) {
    await make.click();
    await confirmSudoIfAsked(page);
  }
  const last = unique('Copied');
  await form.getByLabel('First name').fill('Sam');
  await form.getByLabel('Last name').fill(last);
  await form.getByLabel('Email').fill(`${unique('sam.')}@example.mil`);
  await form.getByRole('button', { name: 'Add this person' }).click();
  await confirmSudoIfAsked(page);
  const theirs = page.getByRole('list', { name: 'Sign-in details' }).getByRole('listitem').filter({ hasText: `Sam ${last}` });
  await expect(theirs).toContainText(/Temporary password\s+[a-z]+-/);
  const password = (await theirs.innerText()).match(/Temporary password\s+(\S+)/)![1];

  const instanceNow = async () => (await (await page.request.get('/api/platform/demo-instances', { headers: H })).json()).instances[0].orgId as string;
  const before = await instanceNow();
  // The copy is made and its answer lost on the way, as when somebody else makes it.
  await page.route('**/api/platform/demo-instances/*/fresh-copy', async (route) => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
  await page.getByRole('button', { name: 'Fresh copy' }).click();
  await page.getByRole('dialog', { name: 'Start a fresh copy?' }).getByRole('button', { name: 'Fresh copy' }).click();
  await expect.poll(instanceNow).not.toBe(before);
  const readAgain = async () => {
    const listed = page.waitForResponse((r) => r.url().endsWith('/api/platform/demo-instances') && r.ok());
    await page.clock.fastForward('01:00');
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await listed;
  };
  const added = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/people'));
  await readAgain();
  await expect(page.getByRole('table', { name: 'People in the demonstration' })).toContainText(`Sam ${last}`);
  await expect(theirs, 'shown once, and not handed over yet').toContainText(password);

  // Someone added to the copy joins them, and Done puts away both.
  await form.getByLabel('First name').fill('Riley');
  await form.getByLabel('Last name').fill('Example');
  await form.getByLabel('Email').fill(`${unique('riley.')}@example.mil`);
  await form.getByRole('button', { name: 'Add this person' }).click();
  await confirmSudoIfAsked(page);
  expect((await added).url()).toContain(await instanceNow());
  await expect(page.getByRole('list', { name: 'Sign-in details' }).getByRole('listitem')).toHaveCount(2);
  await expect(theirs).toContainText(password);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Sign-in details' })).toHaveCount(0);
  await readAgain();
  await expect(page.getByRole('list', { name: 'Sign-in details' })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an address mail cannot be sent to is called out on the form, and the person cannot be added under it', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/admin/demo');
  await confirmSudoIfAsked(page);
  const make = page.getByRole('button', { name: 'Make a demonstration instance' });
  const form = page.getByRole('form', { name: 'Add people to the demonstration' });
  await expect(make.or(form)).toBeVisible();
  if (await make.isVisible()) {
    await make.click();
    await confirmSudoIfAsked(page);
  }
  await form.getByLabel('First name').fill('Jordan');
  await form.getByLabel('Last name').fill(unique('Sample'));
  const add = form.getByRole('button', { name: 'Add this person' });
  const why = form.getByText('Not an email address. Check it for a stray character.');
  // The browser's own check takes this address and so did the form: an account was made that no mail could be sent to.
  await form.getByLabel('Email').fill(`${unique('jordan')}%relay@example.mil`);
  await expect(why).toBeVisible();
  await expect(add).toBeDisabled();
  await form.getByLabel('Email').fill(`${unique('jordan.')}@example.mil,`);
  await expect(why, 'a comma left after it').toBeVisible();
  await form.getByLabel('Email').fill(`${unique('jordan.')}@example.mil`);
  await expect(why).toBeHidden();
  await expect(add).toBeEnabled();
});
