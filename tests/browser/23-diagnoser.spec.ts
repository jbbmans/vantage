import { test, expect, type Locator } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR } from './fixtures';

test('a balance read in the diagnoser opens as a case in the reader’s hands, figures recorded as read', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/reference?tab=diagnose');
  const figures = page.locator('section[aria-label="The figures"]');
  await figures.getByLabel('Commitment', { exact: true }).fill('50,000.00');
  await figures.getByLabel('Obligation', { exact: true }).fill('50,000.00');
  await figures.getByLabel('Delivered', { exact: true }).fill('30,000.00');
  await figures.getByLabel('Paid', { exact: true }).fill('30,000.00');
  const reading = page.locator('section[aria-label="The reading"]');
  await expect(reading).toContainText('UDOU');
  await expect(reading).toContainText('$20,000.00');

  const reference = `M67854-26-RC-${Date.now().toString().slice(-5)}`;
  await page.getByLabel('Document number').fill(reference);
  await page.getByRole('button', { name: /Open the document/ }).click();
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(reference);
  // The person who opened it holds it; there is nothing left to claim.
  await expect(page.locator('dt', { hasText: 'Held by' }).first().locator('xpath=..')).toContainText('You');
  await expect(page.getByRole('button', { name: 'Claim', exact: true })).toHaveCount(0);
  await expect(page.getByText('What the figures show')).toBeVisible();
});

test('reading it yourself first hides the reading until you commit to one, then says whether you matched', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/reference?tab=diagnose');
  const figures = page.locator('section[aria-label="The figures"]');
  await expect(figures.getByRole('button', { name: 'OCMT full' })).toBeVisible();
  await figures.getByRole('switch', { name: /Read it yourself first/ }).click();
  await expect(figures.getByRole('button', { name: 'OCMT full' })).toHaveCount(0);
  await expect(figures.getByRole('button', { name: 'Example 1', exact: true })).toBeVisible();
  await figures.getByLabel('Commitment', { exact: true }).fill('50,000.00');
  await figures.getByLabel('Obligation', { exact: true }).fill('50,000.00');
  await figures.getByLabel('Delivered', { exact: true }).fill('30,000.00');
  await figures.getByLabel('Paid', { exact: true }).fill('30,000.00');
  const reading = page.locator('section[aria-label="The reading"]');
  await expect(reading.getByText('Your read first')).toBeVisible();
  await expect(reading).not.toContainText('$20,000.00');
  await expect(reading.getByRole('button', { name: /Show the reference/ })).toBeDisabled();
  await reading.getByRole('button', { name: 'OCMT' }).click();
  await reading.getByRole('button', { name: /Show the reference/ }).click();
  await expect(reading.getByRole('status')).toContainText('the reference reads UDOU');
  await expect(reading).toContainText('$20,000.00');

  await figures.getByLabel('Paid', { exact: true }).fill('30,000.01');
  await figures.getByLabel('Paid', { exact: true }).fill('30,000.00');
  await reading.getByRole('button', { name: 'UDOU' }).click();
  await reading.getByRole('button', { name: /Show the reference/ }).click();
  await expect(reading.getByRole('status')).toContainText('Your read matches the reference: UDOU');
  await expect(figures).toContainText('You have read 2 balances on this device and matched the reference on 1.');
});

test('figures out of order are not counted as nothing open when you read them yourself first', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/reference?tab=diagnose');
  const figures = page.locator('section[aria-label="The figures"]');
  await figures.getByRole('switch', { name: /Read it yourself first/ }).click();
  const reading = page.locator('section[aria-label="The reading"]');
  // A payment with no obligation shown: no normal condition is open, and the figures do not close either.
  await figures.getByLabel('Paid', { exact: true }).fill('150.00');
  await reading.getByRole('button', { name: 'Nothing open' }).click();
  await reading.getByRole('button', { name: /Show the reference/ }).click();
  // It read "Your read matches the reference: nothing open." above "Payment with no obligation shown".
  await expect(reading.getByRole('status')).toContainText('You read nothing open; the reference reads an abnormal pattern.');
  await expect(reading).toContainText('Payment with no obligation shown');
  await expect(figures).toContainText('You have read 1 balance on this device and matched the reference on 0.');

  await figures.getByLabel('Paid', { exact: true }).fill('150.01');
  await reading.getByRole('button', { name: 'Abnormal pattern' }).click();
  await reading.getByRole('button', { name: /Show the reference/ }).click();
  await expect(reading.getByRole('status')).toContainText('Your read matches the reference: an abnormal pattern.');

  // An open condition beside figures out of order: the reference reads both, as the reading below shows both.
  await figures.getByLabel('Obligation', { exact: true }).fill('500.00');
  await figures.getByLabel('Delivered', { exact: true }).fill('700.00');
  await figures.getByLabel('Paid', { exact: true }).fill('500.00');
  await reading.getByRole('button', { name: 'DOU', exact: true }).click();
  await reading.getByRole('button', { name: /Show the reference/ }).click();
  await expect(reading.getByRole('status')).toContainText('You read DOU; the reference reads DOU and an abnormal pattern.');
  await expect(reading).toContainText('Delivered exceeds obligation');
});

test('where no figures are compared there is no practice round: an error label alone, or figures all zero, are read and count nothing', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/reference?tab=diagnose');
  const figures = page.locator('section[aria-label="The figures"]');
  await figures.getByRole('switch', { name: /Read it yourself first/ }).click();
  const reading = page.locator('section[aria-label="The reading"]');

  // An exact report error and no figure: the reading rests on the label, and there is nothing to read first.
  await figures.getByLabel('Exact report error').click();
  await page.getByRole('option').nth(1).click();
  await expect(reading).toContainText('the reading rests on the report’s error label alone');
  await expect(reading).toContainText('Report error:');
  await expect(reading.getByText('Your read first')).toHaveCount(0);
  await expect(reading.getByRole('status')).toHaveCount(0);

  // Every figure read as zero: nothing is posted, which is not the same as nothing open.
  await figures.getByRole('button', { name: 'Clear' }).click();
  await figures.getByLabel('Commitment', { exact: true }).fill('0.00');
  await expect(reading).toContainText('Nothing is posted in any phase shown');
  await expect(reading.getByText('Your read first')).toHaveCount(0);
  await expect(reading.getByRole('status')).toHaveCount(0);
  await expect(figures).not.toContainText('You have read');

  // Figures that close are still read first, and "Nothing open" matches them.
  for (const phase of ['Commitment', 'Obligation', 'Delivered', 'Paid']) await figures.getByLabel(phase, { exact: true }).fill('100.00');
  await reading.getByRole('button', { name: 'Nothing open' }).click();
  await reading.getByRole('button', { name: /Show the reference/ }).click();
  await expect(reading.getByRole('status')).toContainText('Your read matches the reference: nothing open.');
  await expect(figures).toContainText('You have read 1 balance on this device and matched the reference on 1.');
});

test('a figure that cannot be read is refused at its own field, and gives no reading and no document until it is corrected', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/reference?tab=diagnose');
  const figures = page.locator('section[aria-label="The figures"]');
  const reading = page.locator('section[aria-label="The reading"]');
  const obligation = figures.getByLabel('Obligation', { exact: true });
  await figures.getByLabel('Commitment', { exact: true }).fill('50,000.00');
  await obligation.fill('50,000.00');
  await figures.getByLabel('Delivered', { exact: true }).fill('30,000.00');
  await figures.getByLabel('Paid', { exact: true }).fill('30,000.00');
  const reference = `M67854-26-RC-${Date.now().toString().slice(-5)}`;
  await page.getByLabel('Document number').fill(reference);

  // Read as not shown, this figure would leave the whole commitment open and name another condition.
  await obligation.fill('50,000.005');
  await expect(obligation).toHaveAttribute('aria-invalid', 'true');
  await expect(obligation).toHaveAccessibleDescription(/Use at most two decimal places\./);
  // Its Not shown box stays level with it, above what is said of the figure.
  const middle = async (what: Locator) => { const at = (await what.boundingBox())!; return at.y + at.height / 2; };
  expect(Math.abs(await middle(figures.getByRole('checkbox', { name: 'Not shown (Obligation)' })) - await middle(obligation)), 'the box and its Not shown stand level').toBeLessThanOrEqual(3);
  await expect(figures.getByRole('alert'), 'said once, at the field').toHaveText(['Use at most two decimal places.']);
  await expect(reading).toContainText('Correct Obligation to see the reading.');
  await expect(reading).not.toContainText('OCMT');
  await expect(page.getByRole('button', { name: /Open the document/ })).toHaveCount(0);
  // Nor is it something to read for yourself: that reading would count.
  const first = figures.getByRole('switch', { name: /Read it yourself first/ });
  await first.click();
  await expect(reading.getByText('Your read first')).toHaveCount(0);
  await first.click();

  await obligation.fill('50,000.00');
  await expect(obligation).not.toHaveAttribute('aria-invalid', 'true');
  await expect(reading).toContainText('UDOU');
  await expect(page.getByLabel('Document number'), 'what was typed for the document is kept').toHaveValue(reference);
  await page.getByRole('button', { name: /Open the document/ }).click();
  await expect(page).toHaveURL(/\/work\/items\//);
  const detail = await (await page.request.get(`/api/work/items/${page.url().split('/').pop()}`)).json();
  const recorded = detail.case.events.filter((e: { body: { field?: string } }) => e.body.field === 'obligation_amount');
  expect(recorded.map((e: { body: { display: string } }) => e.body.display)).toEqual(['$50,000.00']);
});

test('a document that was made but not finished is opened, saying what was not recorded, and is never made twice', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const begin = async (reference: string, [obligation, delivered, paid] = ['50,000.00', '30,000.00', '30,000.00']) => {
    await page.goto('/reference?tab=diagnose');
    const figures = page.locator('section[aria-label="The figures"]');
    await figures.getByLabel('Commitment', { exact: true }).fill('50,000.00');
    await figures.getByLabel('Obligation', { exact: true }).fill(obligation);
    await figures.getByLabel('Delivered', { exact: true }).fill(delivered);
    await figures.getByLabel('Paid', { exact: true }).fill(paid);
    await page.getByLabel('Document number').fill(reference);
    await page.getByRole('button', { name: /Open the document/ }).click();
  };
  const made = async (reference: string) => (await (await page.request.get(`/api/work/items?q=${reference}`)).json()).items.length;
  const notice = page.locator('[data-toasts]').getByRole('alert');
  const refusal = { status: 502, json: { error: 'The server is busy.' } };
  const stamp = Date.now().toString().slice(-5);

  // The document itself is refused: nothing was made, and the form stays as it was typed.
  await page.route('**/api/work/items', (route) => (route.request().method() === 'POST' ? route.fulfill(refusal) : route.continue()));
  await begin(`M67854-26-RC-1${stamp}`);
  await expect(notice).toContainText('The server is busy.');
  await expect(page).toHaveURL(/\/reference/);
  await expect(page.getByLabel('Document number')).toHaveValue(`M67854-26-RC-1${stamp}`);
  await expect(page.getByRole('button', { name: /Open the document/ })).toBeEnabled();
  await page.unroute('**/api/work/items');

  // The third figure is refused: two were recorded, two were not.
  let entries = 0;
  await page.route('**/api/work/items/*/entries', (route) => (++entries === 3 ? route.fulfill(refusal) : route.continue()));
  await begin(`M67854-26-RC-2${stamp}`);
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(notice).toHaveText(/The document is open and in your hands, but these were not recorded: Delivered and Paid\. The server is busy\./);
  expect(await made(`M67854-26-RC-2${stamp}`)).toBe(1);
  await page.unroute('**/api/work/items/*/entries');

  // Its procedure is refused: it is held, with no steps and no figures.
  await page.route('**/api/work/items/*/procedure', (route) => route.fulfill(refusal));
  await begin(`M67854-26-RC-3${stamp}`);
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(notice).toContainText('The document is open and in your hands, but its procedure and figures were not recorded. The server is busy.');
  expect(await made(`M67854-26-RC-3${stamp}`)).toBe(1);
  // Paid beyond the award opens under a procedure that takes no figures, so none are said to be missing.
  await begin(`M67854-26-RC-6${stamp}`, ['50,000.00', '50,000.00', '60,000.00']);
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(notice).toContainText('The document is open and in your hands, but its procedure was not recorded. The server is busy.');
  expect(await made(`M67854-26-RC-6${stamp}`)).toBe(1);
  await page.unroute('**/api/work/items/*/procedure');

  // The claim is refused: nobody holds it either.
  await page.route('**/api/work/items/*/claim', (route) => route.fulfill(refusal));
  await begin(`M67854-26-RC-4${stamp}`);
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(notice).toContainText('The document is open, but you have not claimed it, and its procedure and figures were not recorded. The server is busy.');
  await expect(page.getByRole('button', { name: 'Claim', exact: true })).toBeVisible();
  expect(await made(`M67854-26-RC-4${stamp}`)).toBe(1);
});

test('each Not shown box says which figure it is for, in the diagnoser and on the document', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const each = async () => {
    for (const figure of ['Commitment', 'Obligation', 'Delivered', 'Paid']) {
      await expect(page.getByRole('checkbox', { name: `Not shown (${figure})`, exact: true })).toHaveCount(1);
    }
  };
  await page.goto('/reference?tab=diagnose');
  await expect(page.locator('section[aria-label="The figures"]')).toBeVisible();
  await each();

  const post = async (path: string, data: object) => {
    const res = await page.request.post(`/api/work/items${path}`, { headers: { 'x-vantage-client': '1' }, data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  };
  const item = await post('', { visibility: 'private', title: 'Four figures to read', reference: `M67854-26-RC-5${Date.now().toString().slice(-5)}` });
  await post(`/${item.id}/procedure`, { key: 'udou_research' });
  await post(`/${item.id}/claim`, {});
  await page.goto(`/work/items/${item.id}`);
  await expect(page.getByLabel('Commitment', { exact: true })).toBeVisible();
  await each();
});

test('showing the reference’s reading puts focus on the verdict, and nothing glides when motion is reduced', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.addInitScript(() => {
    const seen: Array<string | undefined> = [];
    Object.assign(window, { scrolled: seen });
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
      seen.push(typeof arg === 'object' ? arg.behavior : undefined);
      real.call(this, arg);
    };
  });
  const scrolled = () => page.evaluate(() => (window as unknown as { scrolled: string[] }).scrolled);
  const reveal = async () => {
    await page.goto('/reference?tab=diagnose');
    const figures = page.locator('section[aria-label="The figures"]');
    const first = figures.getByRole('switch', { name: /Read it yourself first/ });
    if (await first.getAttribute('aria-checked') === 'false') await first.click();
    await figures.getByRole('button', { name: 'Example 1', exact: true }).click();
    const reading = page.locator('section[aria-label="The reading"]');
    await reading.getByRole('button', { name: 'OCMT' }).click();
    await reading.getByRole('button', { name: /Show the reference/ }).press('Enter');
    const focused = page.locator(':focus');
    // The verdict and nothing around it: the page and the reading hold these words too.
    await expect(focused).toHaveText(/^(Your read matches the reference: .+\.|You read .+ shows where the difference sits\.)$/);
    await expect(focused.getByRole('status')).toBeInViewport();
  };

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await reveal();
  expect(await scrolled()).toEqual(['auto']);
  await page.goto('/reference?tab=abnormal#umt');
  await expect(page.locator('#umt')).toBeInViewport();
  await expect.poll(scrolled).toEqual(['auto']);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await reveal();
  expect(await scrolled(), 'everyone else keeps the motion').toEqual(['smooth']);
});
