import { test, expect, type Browser, type Locator, type Page, type Route } from '@playwright/test';
import { ensureSetup, holdAnswer, joinUnit, loginAs, network, OPERATOR, PASSWORD, registerAs, unique } from './fixtures';

// The case page, short by default: what to do next, the whole sheet row, and the work. Extended view adds the history,
// the diagnosis, the discussion and the rest, and stays on. The queue previews a case without leaving the list.

const H = { 'x-vantage-client': '1' };
test.use({ contextOptions: { reducedMotion: 'reduce' } });
/** The fixtures open the whole case; here the short view is under test, so its first visit starts with no choice made. */
const startShort = (page: Page) => page.addInitScript(() => {
  try {
    if (!sessionStorage.getItem('document-view-cleared')) { localStorage.removeItem('vantage.caseView'); sessionStorage.setItem('document-view-cleared', '1'); }
  } catch { /* no storage */ }
});
/**
 * Opens a document, and waits until the page has been told which questions are asked on it: the short view draws its
 * discussion from that answer, so one looked for before it is missing whatever the answer says.
 */
async function openAnswered(page: Page, open: () => Promise<unknown>) {
  const asked = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/me/requests' && r.ok());
  const quiet = network(page);
  await open();
  await (await asked).finished();
  await quiet();
}
test.beforeEach(async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await startShort(page);
});

/** One row imported from a sheet, with columns the queue does not map, so the whole row has something to show. */
async function importRow(page: Page, reference: string) {
  const csv = ['Document,Description,Due,Amount,Vendor,Line,Remarks', `${reference},Clear an aged obligation,2026-12-30,412.50,Acme Supply,0003,Called the vendor twice`].join('\n');
  const source = await page.request.post('/api/work/sources', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': 'aged.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' }, data: csv });
  expect(source.ok(), await source.text()).toBeTruthy();
  const job = await page.request.post('/api/work/imports', { headers: H, data: {
    source_file_id: (await source.json()).id, sheet_name: 'aged.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit',
    mapping: { Document: 'reference', Description: 'title', Due: 'due_date', Amount: 'amount' },
  } });
  expect(job.ok(), await job.text()).toBeTruthy();
}

async function findInQueue(page: Page, reference: string) {
  await page.goto('/work/queue');
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  return page.getByRole('row').filter({ hasText: reference });
}

type Sent = [path: string, data: Record<string, unknown>];
const entry = (data: Record<string, unknown>): Sent => ['entries', data];

/**
 * A document under the 2-Way UMT procedure, held by whoever is signed in on the page, its first step recorded, and
 * whatever else is `done` on it sent the same way.
 */
async function procedureCase(page: Page, reference: string, done: Sent[] = []) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic award check', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  const first: Sent[] = [['procedure', { key: 'umt_2way_po_qty' }], ['claim', {}], entry({ kind: 'observation', step: 'identify', field: 'umt_amount', amount: '4,300.00', system: 'DAI' })];
  for (const [path, data] of [...first, ...done]) {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  }
  return id as string;
}

/** Presses a button that records on the document, and gives back the server's answer to the first entry it sent. */
async function pressed(page: Page, id: string, button: Locator) {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/api/work/items/${id}/entries`));
  await button.click();
  return answer;
}

/** What stands recorded for one field of a document: each value, and where it was read. */
async function standing(page: Page, id: string, field: string) {
  const detail = await (await page.request.get(`/api/work/items/${id}`)).json();
  return (detail.case.events as Array<{ kind: string; superseded: boolean; body: { field?: string; display?: string; system?: string } }>)
    .filter((e) => e.kind === 'observation' && e.body.field === field && !e.superseded).map((e) => `${e.body.display} (${e.body.system})`);
}

test('a case opens short: what to do next, the whole sheet row, and Extended view for the rest, which stays on', async ({ page }) => {
  const reference = unique('CP-');
  await importRow(page, reference);
  const row = await findInQueue(page, reference);
  await openAnswered(page, () => row.getByText('Clear an aged obligation').click());
  await expect(page).toHaveURL(/\/work\/items\//);

  const facts = page.getByRole('region', { name: 'Key facts' });
  await expect(facts).toContainText('Do this next');
  await expect(facts).toContainText('Press Working to take it');
  await expect(facts).toContainText('The sheet row');
  for (const value of ['Acme Supply', '0003', 'Called the vendor twice']) await expect(facts).toContainText(value);
  await expect(facts).toContainText('aged.csv, row 2');
  // The short view leaves the rest out.
  for (const heading of ['Diagnosis', 'History', 'Discussion', 'Who worked this']) await expect(page.getByRole('heading', { name: heading, exact: true })).toHaveCount(0);
  await expect(page.getByText('Everything the source said')).toHaveCount(0);

  // Working takes it, and the next step says what is left.
  await page.getByRole('group', { name: 'Stage' }).getByRole('button', { name: 'Working', exact: true }).click();
  await expect(facts).toContainText('Work it, then press Done');

  const extended = page.getByRole('switch', { name: /Extended view/ });
  await expect(extended).not.toBeChecked();
  await extended.click();
  for (const heading of ['Diagnosis', 'History', 'Discussion', 'Who worked this']) await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: /Extended view/ })).toBeChecked();
  await expect(page.getByRole('heading', { name: 'History', exact: true }).first()).toBeVisible();
});

test('Preview on a queue row shows the case in a side panel, and the list stays where it was', async ({ page }) => {
  const reference = unique('CPV-');
  await importRow(page, reference);
  const row = await findInQueue(page, reference);
  await row.getByRole('button', { name: `Preview ${reference}` }).click();
  const panel = page.getByRole('dialog', { name: reference });
  await expect(panel).toContainText('Clear an aged obligation');
  await expect(panel.getByRole('region', { name: 'Key facts' })).toContainText('Acme Supply');
  await expect(page).toHaveURL(/\/work\/queue/);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel('Search the queue')).toHaveValue(reference);

  await row.getByRole('button', { name: `Preview ${reference}` }).click();
  await panel.getByRole('button', { name: 'Open the document' }).click();
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(page.getByRole('heading', { level: 1, name: 'Clear an aged obligation' })).toBeVisible();
});

test('a step that saved part of what was typed shows what it saved, and the corrected rest goes through without a reload', async ({ page }) => {
  const id = await procedureCase(page, unique('PART-'));
  await page.goto(`/work/items/${id}`);
  const step = page.getByRole('region', { name: 'Step: Research the award and invoices' });
  const record = step.getByRole('button', { name: 'Record what you found' });
  await step.getByLabel('Current award amount').fill('91,250.00');
  await step.getByLabel('Invoice amount').fill('45,000.005');
  await record.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Use at most two decimal places.' })).toBeVisible();
  // The award went in by its own request before the invoice was refused: the form shows it recorded and stops asking for it.
  await expect(step).toContainText('$91,250.00');
  await expect(step.getByLabel('Current award amount')).toHaveCount(0);
  await expect(step.getByLabel('Invoice amount')).toHaveValue('45,000.005');

  // The invoice corrected and where it was read changed, which every value on the form would carry.
  await step.getByLabel('Invoice amount').fill('45,000.00');
  await step.getByLabel('Where you read it').fill('DAI report');
  const answer = await pressed(page, id, record);
  expect(answer.status(), await answer.text()).toBe(201);
  await expect(page.getByRole('region', { name: 'Step: Record requisition funding' })).toBeVisible();
  expect(await standing(page, id, 'current_award')).toEqual(['$91,250.00 (DAI)']);
  expect(await standing(page, id, 'invoice_amount')).toEqual(['$45,000.00 (DAI report)']);
});

test('an entry recorded on a step that stays open does not stand in the way of the next one', async ({ page }) => {
  const id = await procedureCase(page, unique('NEXT-'), [
    entry({ kind: 'observation', step: 'research_award', field: 'current_award', amount: '91,250.00' }),
    entry({ kind: 'observation', step: 'research_award', field: 'invoice_amount', amount: '45,000.00', reference: 'INV-1' }),
    entry({ kind: 'observation', step: 'research_award', field: 'invoice_amount', amount: '44,725.00', reference: 'INV-2' }),
    entry({ kind: 'observation', step: 'record_funding', field: 'requisition_funding', amount: '1,500.00' }),
    ['calculate', { step: 'calculate' }],
    entry({ kind: 'decision', step: 'funding_decision', decision: 'funding_decision', choice: 'amend_requisition', rationale: 'The balance does not cover the increase.' }),
  ]);
  await page.goto(`/work/items/${id}`);

  // Prepared, then submitted: two entries from the one form, with nothing reloaded in between.
  const amend = page.getByRole('region', { name: 'Step: Amend the requisition' });
  await amend.getByLabel('Reference').fill('SYN-REQ-AMD-1');
  for (const name of ['Record as prepared', 'Record as submitted']) {
    const answer = await pressed(page, id, amend.getByRole('button', { name }));
    expect(answer.status(), `${name}: ${await answer.text()}`).toBe(201);
  }

  // Approval and taking effect are recorded separately, each when it is seen, as the step says.
  const effective = page.getByRole('region', { name: 'Step: Amendment approved and effective' });
  const shows = effective.getByRole('combobox', { name: 'What the system shows' });
  for (const event of ['Approved', 'Effective']) {
    await shows.click();
    await page.getByRole('option', { name: event, exact: true }).click();
    const answer = await pressed(page, id, effective.getByRole('button', { name: 'Record it' }));
    expect(answer.status(), `${event}: ${await answer.text()}`).toBe(201);
    // The step stays open for the next pick, and the keyboard is on it, not dropped to the top of the page.
    if (event === 'Approved') await expect(shows).toBeFocused();
  }
  await expect(page.getByRole('region', { name: 'Step: Prepare the award modification' })).toBeVisible();
});

test('a try that never heard back goes again as the same request, and what was saved is not sent a second time', async ({ page }) => {
  const id = await procedureCase(page, unique('AGAIN-'));
  await page.goto(`/work/items/${id}`);
  const step = page.getByRole('region', { name: 'Step: Research the award and invoices' });
  const record = step.getByRole('button', { name: 'Record what you found' });
  // Named "Another invoice amount" once one is on the record.
  const invoice = step.getByLabel('Invoice amount');
  // The server records the first entry sent, and its answer is lost on the way back.
  const keys: string[] = [];
  await page.route(`**/api/work/items/${id}/entries`, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) return route.continue();
    await route.fetch();
    await route.abort('connectionreset');
  });
  await invoice.fill('45,000.00');
  await record.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await expect(invoice).toHaveValue('45,000.00');

  // Pressed again unchanged, it is the same request, and the server answers with the entry it already has.
  const again = await pressed(page, id, record);
  expect(again.status(), await again.text()).toBe(200);
  expect(keys[1]).toBe(keys[0]);
  // What was saved is off the form, so the award recorded next does not carry the invoice in again.
  await expect(invoice).toHaveValue('');
  await step.getByLabel('Current award amount').fill('91,250.00');
  const award = await pressed(page, id, record);
  expect(award.status(), await award.text()).toBe(201);
  await expect(page.getByRole('region', { name: 'Step: Record requisition funding' })).toBeVisible();
  expect(await standing(page, id, 'invoice_amount')).toEqual(['$45,000.00 (DAI)']);
  expect(await standing(page, id, 'current_award')).toEqual(['$91,250.00 (DAI)']);
});

test('a value changed after a try that never heard back shows what was saved, and the next press goes through', async ({ page }) => {
  const id = await procedureCase(page, unique('LOST-'));
  await page.goto(`/work/items/${id}`);
  const step = page.getByRole('region', { name: 'Step: Research the award and invoices' });
  const record = step.getByRole('button', { name: 'Record what you found' });
  const invoice = step.getByLabel('Invoice amount');
  await page.route(`**/api/work/items/${id}/entries`, async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  }, { times: 1 });
  await invoice.fill('45,000.00');
  await record.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();

  // The server has the first amount, so the changed one is refused once, with the first shown as recorded.
  await invoice.fill('44,725.00');
  expect((await pressed(page, id, record)).status()).toBe(409);
  await expect(step).toContainText('$45,000.00');
  await expect(invoice).toHaveValue('44,725.00');
  const next = await pressed(page, id, record);
  expect(next.status(), await next.text()).toBe(201);
  expect(await standing(page, id, 'invoice_amount')).toEqual(['$45,000.00 (DAI)', '$44,725.00 (DAI)']);
});

/** Opens a document's Extended view, where its history and the form that adds to it are. */
async function openHistory(page: Page, id: string) {
  await page.goto(`/work/items/${id}`);
  await page.getByRole('switch', { name: /Extended view/ }).click();
  return page.getByRole('listitem');
}

/** The words of every entry of one kind on a document, oldest first. */
async function wordsOf(page: Page, id: string, kind: string) {
  const detail = await (await page.request.get(`/api/work/items/${id}`)).json();
  return (detail.case.events as Array<{ kind: string; body: { text?: string } }>).filter((e) => e.kind === kind).map((e) => e.body.text);
}

const updating = { status: 502, contentType: 'text/html', body: '<html><body>Bad gateway</body></html>' };

/**
 * Brings the person back to the page after a while, so that what is on it is read again, and waits for the answer to
 * each address in `read` to come with `status`.
 */
async function comeBack(page: Page, read: string[], status: number) {
  await page.clock.fastForward(61_000);
  const answers = read.map((path) => page.waitForResponse((r) => new URL(r.url()).pathname === path && r.status() === status));
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await Promise.all(answers);
}

test('coming back while the server restarts leaves the open document and what was typed on it', async ({ page }) => {
  await page.clock.install();
  const id = await procedureCase(page, unique('STAY-'));
  await openHistory(page, id);
  const invoice = page.getByRole('region', { name: 'Step: Research the award and invoices' }).getByLabel('Invoice amount');
  const question = page.getByLabel('Your question');
  await invoice.fill('45,000.00');
  await question.fill('Which award does this belong to?');
  const kept = async (when: string) => {
    await expect(invoice, when).toHaveValue('45,000.00');
    await expect(question, when).toHaveValue('Which award does this belong to?');
    await expect(page.getByRole('heading', { name: /sign in/i }), when).toHaveCount(0);
  };
  const me = '/api/me';
  const item = `/api/work/items/${id}`;
  const said = `/api/work/items/${id}/comments`;
  // Each read failing on its own, so that one failure does not stand in for another, and then all of them together.
  for (const failing of [[me], [item], [said], [me, item, said]]) {
    for (const path of failing) await page.route(`**${path}`, (route) => route.fulfill(updating));
    await comeBack(page, failing, 502);
    await kept(`${failing.join(', ')} failed`);
    for (const path of failing) await page.unroute(`**${path}`);
  }
  await comeBack(page, [me, item, said], 200);
  await kept('all three answered again');
});

for (const [status, title] of [[403, 'This work is not yours to open'], [404, 'This document is not here']] as const) {
  test(`an open document closes when reading it again answers ${status}, and a failed read after that does not bring it back`, async ({ page }) => {
    await page.clock.install();
    const id = await procedureCase(page, unique('SHUT-'));
    const item = `/api/work/items/${id}`;
    await page.goto(`/work/items/${id}`);
    const heading = page.getByRole('heading', { level: 1, name: 'Synthetic award check' });
    await expect(heading).toBeVisible();
    await page.route(`**${item}`, (route) => route.fulfill({ status, json: { error: 'Not available.' } }));
    await comeBack(page, [item], status);
    await expect(page.getByText(title)).toBeVisible();
    await expect(heading).toHaveCount(0);

    await page.unroute(`**${item}`);
    await page.route(`**${item}`, (route) => route.fulfill(updating));
    await comeBack(page, [item], 502);
    await expect(page.getByText('This document could not load')).toBeVisible();
    await expect(heading).toHaveCount(0);
  });

  test(`Discussion closes when reading it again answers ${status}, and a failed read after that does not bring it back`, async ({ page }) => {
    await page.clock.install();
    const id = await procedureCase(page, unique('HUSH-'));
    const said = `/api/work/items/${id}/comments`;
    await openHistory(page, id);
    const question = page.getByLabel('Your question');
    await expect(question).toBeVisible();
    await page.route(`**${said}`, (route) => route.fulfill({ status, json: { error: 'Not available.' } }));
    await comeBack(page, [said], status);
    await expect(page.getByText(status === 403 ? 'Not yours to see' : 'Not here any more')).toBeVisible();
    await expect(question).toHaveCount(0);

    await page.unroute(`**${said}`);
    await page.route(`**${said}`, (route) => route.fulfill(updating));
    await comeBack(page, [said], 502);
    await expect(page.getByText('This discussion could not load')).toBeVisible();
    await expect(question).toHaveCount(0);
  });
}

for (const outage of ['no connection', 'the server restarting'] as const) {
  test(`a step sent with ${outage} keeps its form and what was typed, and goes again as the same request`, async ({ page }) => {
    const id = await procedureCase(page, unique('DOWN-'));
    await page.goto(`/work/items/${id}`);
    const step = page.getByRole('region', { name: 'Step: Research the award and invoices' });
    const record = step.getByRole('button', { name: 'Record what you found' });
    const invoice = step.getByLabel('Invoice amount');
    await invoice.fill('45,000.00');
    const keys: string[] = [];
    let reads = 0;
    const item = `**/api/work/items/${id}`;
    const entries = `${item}/entries`;
    const down = (route: Route) => (outage === 'no connection' ? route.abort('internetdisconnected') : route.fulfill(updating));
    await page.route(entries, (route) => { keys.push(route.request().headers()['idempotency-key']); return down(route); });
    await page.route(item, (route) => { reads += 1; return down(route); });
    await record.click();
    const stale = page.getByRole('alert').filter({ hasText: 'The last refresh failed, so this document may be out of date.' });
    // With no connection the document is asked for twice before the page has its answer.
    await expect.poll(() => reads).toBe(outage === 'no connection' ? 2 : 1);
    await expect(stale).toContainText(outage === 'no connection' ? 'Cannot reach the Vantage server.' : 'Vantage is being updated');
    await expect(invoice).toHaveValue('45,000.00');

    await page.unroute(item);
    await page.unroute(entries);
    const answer = await pressed(page, id, record);
    expect(answer.status(), await answer.text()).toBe(201);
    expect(keys).toHaveLength(1);
    expect(answer.request().headers()['idempotency-key']).toBe(keys[0]);
    await expect(stale).toHaveCount(0);
    await expect(invoice).toHaveValue('');
    expect(await standing(page, id, 'invoice_amount')).toEqual(['$45,000.00 (DAI)']);
  });
}

test('a finding changed after a try that never heard back shows what was saved, and the next press adds it', async ({ page }) => {
  const id = await procedureCase(page, unique('FIND-'));
  const history = await openHistory(page, id);
  await page.getByRole('button', { name: 'Add a finding' }).click();
  const form = page.getByRole('region', { name: 'Add to the history' });
  const found = form.getByLabel('What you found');
  const add = form.getByRole('button', { name: 'Add', exact: true });
  await page.route(`**/api/work/items/${id}/entries`, async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  }, { times: 1 });
  await found.fill('The award is on hold.');
  await add.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();

  // The server has the first text, so the changed one is refused once, with the first shown in the history.
  await found.fill('The award is on hold until the vendor answers.');
  expect((await pressed(page, id, add)).status()).toBe(409);
  await expect(history.filter({ hasText: 'found: The award is on hold.' })).toBeVisible();
  await expect(found).toHaveValue('The award is on hold until the vendor answers.');
  const next = await pressed(page, id, add);
  expect(next.status(), await next.text()).toBe(201);
  await expect(form).toHaveCount(0);
  expect(await wordsOf(page, id, 'finding')).toEqual(['The award is on hold.', 'The award is on hold until the vendor answers.']);
});

test('words typed on a document are still there after a look at another page, and are gone once sent or signed out', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext();
  const next = unique('nexthere');
  const member = await context.newPage();
  await registerAs(member, next);
  await joinUnit(page.request, member.request);
  await context.close();
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', visibility: 'unit', title: 'Synthetic document to look up', reference: unique('LOOK-') } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  expect((await page.request.post(`/api/work/items/${id}/claim`, { headers: H, data: {} })).ok()).toBeTruthy();
  await openHistory(page, id);

  const did = page.getByRole('region', { name: 'What did you do?' });
  const happened = did.getByLabel(/^What happened/);
  const record = did.getByRole('button', { name: 'Record what you did' });
  const form = page.getByRole('region', { name: 'Add to the history' });
  const ask = page.getByLabel('What should they review');
  const lookAway = async (meanwhile?: () => Promise<void>) => {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await meanwhile?.();
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic document to look up' })).toBeVisible();
  };
  await happened.fill('Called the vendor about the invoice.');
  await did.getByLabel(/^How many/).fill('3');
  await did.getByLabel('Also add this to my own record').uncheck();
  await page.getByRole('button', { name: 'Add a note' }).click();
  await form.getByLabel('What you found').fill('The balance is right.');
  await page.getByText('Ask for review', { exact: true }).first().click();
  await ask.fill('Check the second line.');
  await lookAway();
  await expect(happened).toHaveValue('Called the vendor about the invoice.');
  await expect(did.getByLabel(/^How many/)).toHaveValue('3');
  await expect(did.getByLabel('Also add this to my own record')).not.toBeChecked();
  await expect(form.getByLabel('What you found')).toHaveValue('The balance is right.');
  await expect(ask, 'and it is still a review that is asked for').toHaveValue('Check the second line.');

  // Stored, with its answer lost: pressed again after a look at another page, it is the same action and not a second one.
  await page.route(`**/api/work/items/${id}/actions`, async (route) => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
  await record.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await lookAway();
  const again = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/${id}/actions`));
  await record.click();
  expect((await again).status(), 'the server answers with the action it already has').toBe(200);
  await expect(happened).toHaveValue('');
  // Answered while they are on the other page, what was sent is not there to be sent again.
  const answer = await holdAnswer(page, /\/entries$/);
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await lookAway(async () => { answer(); await expect(page.getByRole('status').filter({ hasText: 'Added to the history.' })).toBeVisible(); });
  await expect(happened).toHaveValue('');
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a note' }).click();
  await form.getByLabel('What you found').fill('Not worth keeping.');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Add a note' }).click();
  await expect(form.getByLabel('What you found'), 'Cancel lets the words go').toHaveValue('');
  await expect(ask).toHaveValue('Check the second line.');

  // Signed out, and the tab goes on with somebody else, then with the same person again: nothing typed before is there.
  await happened.fill('Words nobody else reads.');
  for (const username of [next, OPERATOR.username]) {
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    // The address moves inside the page, for a load would empty its memory by itself.
    await page.evaluate((to) => { window.history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, `/work/items/${id}`);
    await expect(page.getByLabel('Your question')).toHaveValue('');
  }
  await expect(happened).toHaveValue('');
});

test('what is typed on a step is still there after a look at another page, and what was recorded is not', async ({ page }) => {
  const id = await procedureCase(page, unique('STEPLOOK-'), [
    entry({ kind: 'observation', step: 'research_award', field: 'current_award', amount: '91,250.00' }),
    entry({ kind: 'observation', step: 'research_award', field: 'invoice_amount', amount: '45,000.00', reference: 'INV-1' }),
    entry({ kind: 'observation', step: 'research_award', field: 'invoice_amount', amount: '44,725.00', reference: 'INV-2' }),
    entry({ kind: 'observation', step: 'record_funding', field: 'requisition_funding', amount: '1,500.00' }),
    ['calculate', { step: 'calculate' }],
    entry({ kind: 'decision', step: 'funding_decision', decision: 'funding_decision', choice: 'amend_requisition', rationale: 'The balance does not cover the increase.' }),
  ]);
  await page.goto(`/work/items/${id}`);
  const amend = page.getByRole('region', { name: 'Step: Amend the requisition' });
  const reference = amend.getByLabel('Reference');
  const prepared = amend.getByRole('button', { name: 'Record as prepared' });
  const lookAway = async () => {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await page.goBack();
    await expect(amend).toBeVisible();
  };
  await reference.fill('SYN-REQ-AMD-7');
  await amend.getByLabel('Note').fill('Sent to contracting.');
  await lookAway();
  await expect(reference).toHaveValue('SYN-REQ-AMD-7');
  await expect(amend.getByLabel('Note')).toHaveValue('Sent to contracting.');

  // Stored, with its answer lost: pressed again after a look at another page, it is the same entry and not a second one.
  const keys: string[] = [];
  await page.route(`**/api/work/items/${id}/entries`, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) return route.continue();
    await route.fetch();
    await route.abort('connectionreset');
  });
  await prepared.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await lookAway();
  const again = await pressed(page, id, prepared);
  expect(again.status(), await again.text()).toBe(200);
  expect(keys[1]).toBe(keys[0]);
  // Recorded, the words stay on the form for the entry that follows. Once the step is left they are not kept to be sent again.
  await expect(reference).toHaveValue('SYN-REQ-AMD-7');
  await lookAway();
  await expect(reference).toHaveValue('');
  await expect(amend.getByLabel('Note')).toHaveValue('');
});

/** Leaves the document for Today by the menu and comes back, as a person does to look something up. */
async function lookAtToday(page: Page, back: Locator) {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(back).toBeVisible();
}

test('a step recorded with nothing typed, its answer lost, is the same entry when pressed again after a look at another page', async ({ page }) => {
  const id = await procedureCase(page, unique('STEPKEY-'), [
    entry({ kind: 'observation', step: 'research_award', field: 'current_award', amount: '91,250.00' }),
    entry({ kind: 'observation', step: 'research_award', field: 'invoice_amount', amount: '45,000.00', reference: 'INV-1' }),
    entry({ kind: 'observation', step: 'research_award', field: 'invoice_amount', amount: '44,725.00', reference: 'INV-2' }),
    entry({ kind: 'observation', step: 'record_funding', field: 'requisition_funding', amount: '1,500.00' }),
    ['calculate', { step: 'calculate' }],
    entry({ kind: 'decision', step: 'funding_decision', decision: 'funding_decision', choice: 'amend_requisition', rationale: 'The balance does not cover the increase.' }),
  ]);
  await page.goto(`/work/items/${id}`);
  const amend = page.getByRole('region', { name: 'Step: Amend the requisition' });
  const prepared = amend.getByRole('button', { name: 'Record as prepared' });
  // Reference and Note are left empty, which the form and the server allow. The entry is stored and its answer lost.
  const keys: string[] = [];
  await page.route(`**/api/work/items/${id}/entries`, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) return route.continue();
    await route.fetch();
    await route.abort('connectionreset');
  });
  await prepared.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  await lookAtToday(page, amend);
  // The key went with the words, and there were none: pressed again, it went under a new key and was recorded twice.
  const again = await pressed(page, id, prepared);
  expect(again.status(), await again.text()).toBe(200);
  expect(keys[1]).toBe(keys[0]);
  const detail = await (await page.request.get(`/api/work/items/${id}`, { headers: H })).json() as { case: { events: Array<{ kind: string }> } };
  expect(detail.case.events.filter((e) => e.kind === 'action_prepared')).toHaveLength(1);
});

test('a value typed on a step while another is on its way is still there after a look at another page', async ({ page }) => {
  const id = await procedureCase(page, unique('STEPWAY-'));
  await page.goto(`/work/items/${id}`);
  const step = page.getByRole('region', { name: 'Step: Research the award and invoices' });
  await step.getByLabel('Current award amount').fill('91,250.00');
  const answer = await holdAnswer(page, /\/entries$/);
  await step.getByRole('button', { name: 'Record what you found' }).click();
  // The award is on its way. The invoice is typed meanwhile and was never sent.
  await step.getByLabel('Invoice amount').fill('45,000.00');
  answer();
  await expect(page.getByRole('status').filter({ hasText: 'Recorded.' })).toBeVisible();
  await expect(step.getByLabel('Current award amount')).toHaveCount(0);
  await expect(step.getByLabel('Invoice amount')).toHaveValue('45,000.00');
  // It was taken for recorded with the award, and so was not kept once the step left the screen.
  await lookAtToday(page, step);
  await expect(step.getByLabel('Invoice amount')).toHaveValue('45,000.00');
});

/** Opens the form that records a value, on a document's Extended view, with one kind of value chosen. */
async function recordValue(page: Page, which: string) {
  await page.getByRole('button', { name: 'Record a value' }).click();
  const form = page.getByRole('region', { name: 'Add to the history' });
  await form.getByLabel('Which value').click();
  await page.getByRole('option', { name: which, exact: true }).click();
  return { form, add: form.getByRole('button', { name: 'Add', exact: true }), saw: form.getByLabel('What you saw') };
}

test('a value recorded with an amount keeps what was typed under “What you saw”', async ({ page }) => {
  const id = await procedureCase(page, unique('SAW-'));
  const history = await openHistory(page, id);
  const { form, add, saw } = await recordValue(page, 'Current award amount');
  await form.getByLabel('Amount').fill('1,200.00');
  await saw.fill('Read on mod P00002, line 0003.');
  await add.click();
  await expect(form).toHaveCount(0);
  await expect(history.filter({ hasText: '$1,200.00' })).toContainText('“Read on mod P00002, line 0003.”');

  // Something else has no name of its own: the sentence is kept whole and said once, with a figure beside it or without.
  const long = 'The vendor letter dated 3 December gives a restocking charge for the two crates that came back, and says the charge is not on any invoice sent so far.';
  const other = await recordValue(page, 'Something else');
  await other.form.getByLabel('Amount').fill('75.00');
  await other.saw.fill(long);
  await other.add.click();
  await expect(history.filter({ hasText: '$75.00' })).toContainText(`recorded observation: $75.00 (DAI)“${long}”`);
  // Corrected, the figure changes and the words still say what it is.
  await history.filter({ hasText: '$75.00' }).getByRole('button', { name: 'Correct' }).click();
  const correct = page.getByRole('dialog', { name: 'Correct: Observation' });
  await correct.getByLabel('Correct value').fill('80.00');
  await correct.getByLabel('Why').fill('Read the wrong line of the letter.');
  await correct.getByRole('button', { name: 'Record the correction' }).click();
  await expect(correct).toHaveCount(0);
  await expect(history.filter({ hasText: '$80.00' })).toContainText(`recorded observation: $80.00 (DAI)“${long}”`);
  const words = await recordValue(page, 'Something else');
  await words.saw.fill('The mod is not signed.');
  await words.add.click();
  await expect(history.filter({ hasText: 'The mod is not signed.' })).toContainText('recorded observation: The mod is not signed. (DAI)');
});

test('a value recorded outside a step says where it was read', async ({ page }) => {
  const id = await procedureCase(page, unique('WHERE-'));
  await openHistory(page, id);
  const { form, add } = await recordValue(page, 'Invoice amount');
  const where = form.getByLabel('Where you read it');
  await expect(where).toHaveValue('DAI');
  await form.getByLabel('Amount').fill('640.00');
  await where.fill('Paper invoice');
  await add.click();
  await expect(form).toHaveCount(0);
  expect(await standing(page, id, 'invoice_amount')).toEqual(['$640.00 (Paper invoice)']);
  // The next value starts from the usual place again, not from where the last one was read.
  const next = await recordValue(page, 'Current award amount');
  await expect(next.form.getByLabel('Where you read it')).toHaveValue('DAI');
});

test('a value that is money asks for its amount instead of saying it can be left blank', async ({ page }) => {
  const id = await procedureCase(page, unique('ASKS-'));
  const history = await openHistory(page, id);
  const { form, add, saw } = await recordValue(page, 'Current award amount');
  const optional = form.getByText('Leave blank to describe it instead');
  await expect(optional).toHaveCount(0);
  await saw.fill('Read on mod P00002, line 0003.');
  await expect(add, 'the words alone would be refused').toBeDisabled();
  await form.getByLabel('Amount').fill('1,200.00');
  await expect(add).toBeEnabled();

  // A value with no figure of its own can be told in words, and the box says so.
  await form.getByLabel('Which value').click();
  await page.getByRole('option', { name: 'Something else', exact: true }).click();
  await expect(optional).toBeVisible();
  await form.getByLabel('Amount').fill('');
  await add.click();
  await expect(history.filter({ hasText: 'Read on mod P00002, line 0003.' })).toBeVisible();
});

test('a step records no source when the box for it is emptied', async ({ page }) => {
  const id = await procedureCase(page, unique('NOWHERE-'));
  await page.goto(`/work/items/${id}`);
  const step = page.getByRole('region', { name: 'Step: Research the award and invoices' });
  await step.getByLabel('Current award amount').fill('91,250.00');
  await step.getByLabel('Where you read it').fill('');
  const answer = await pressed(page, id, step.getByRole('button', { name: 'Record what you found' }));
  expect(answer.status(), await answer.text()).toBe(201);
  expect(await standing(page, id, 'current_award'), 'nobody said DAI').toEqual(['$91,250.00 (null)']);
});

test('a correction read by hand does not say it came from the sheet', async ({ page }) => {
  const reference = unique('SHEET-');
  await importRow(page, reference);
  const { items: [{ id }] } = await (await page.request.get(`/api/work/items?q=${reference}`)).json() as { items: Array<{ id: string }> };
  for (const [path, data] of [['procedure', { key: 'umt_2way_po_qty' }], ['claim', {}]] as Sent[]) {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  }
  expect(await standing(page, id, 'umt_amount')).toEqual(['$412.50 (Imported sheet)']);
  const history = await openHistory(page, id);
  const dialog = page.getByRole('dialog', { name: /^Correct: / });
  const correct = async (shown: string, value: string) => {
    const row = history.filter({ hasText: shown }).filter({ has: page.getByRole('button', { name: 'Correct', exact: true }) });
    await row.hover();
    await row.getByRole('button', { name: 'Correct', exact: true }).click();
    await dialog.getByLabel('Correct value').fill(value);
    await dialog.getByLabel('Why').fill('The sheet was behind.');
  };
  await correct('$412.50', '400.00');
  await dialog.getByRole('button', { name: 'Record the correction' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await standing(page, id, 'umt_amount')).toEqual(['$400.00 (DAI)']);

  // One read by hand starts from where it was read, and the person can say otherwise.
  await correct('$400.00', '401.00');
  await dialog.getByLabel('Where you read it').fill('DAI report');
  await dialog.getByRole('button', { name: 'Record the correction' }).click();
  await expect(dialog).toHaveCount(0);
  await correct('$401.00', '402.00');
  await expect(dialog.getByLabel('Where you read it')).toHaveValue('DAI report');

  // One recorded with no source: correcting its value names none for it.
  await dialog.getByLabel('Where you read it').fill('');
  await dialog.getByRole('button', { name: 'Record the correction' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await standing(page, id, 'umt_amount')).toEqual(['$402.00 (null)']);
  await correct('$402.00', '403.00');
  await expect(dialog.getByLabel('Where you read it')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Record the correction' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await standing(page, id, 'umt_amount')).toEqual(['$403.00 (null)']);
});

test.describe('Correct sends the value and then the reason', () => {
  /** The Correct dialog open on a $4,300.00 entry, and what each request it sends is. */
  async function correcting(page: Page, prefix: string) {
    const id = await procedureCase(page, unique(prefix));
    const history = await openHistory(page, id);
    const row = history.filter({ hasText: '$4,300.00' }).filter({ has: page.getByRole('button', { name: 'Correct', exact: true }) });
    await row.hover();
    await row.getByRole('button', { name: 'Correct', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /^Correct: / });
    const sent: string[] = [];
    /** Loses the next request of one kind: before it reaches the server, or, `saved`, its answer on the way back. */
    const lose = async (kind: string, saved = false) => {
      let lost = false;
      await page.route(`**/api/work/items/${id}/entries`, async (route) => {
        const body = route.request().postDataJSON() as { kind: string };
        sent.push(body.kind);
        if (lost || body.kind !== kind) return route.continue();
        lost = true;
        if (saved) await route.fetch();
        await route.abort('connectionreset');
      });
    };
    return { id, dialog, sent, lose, value: dialog.getByLabel('Correct value'), why: dialog.getByLabel('Why'), record: dialog.getByRole('button', { name: 'Record the correction' }) };
  }
  const unreachable = (page: Page) => expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' }).first()).toBeVisible();
  /** Each value recorded for the field, corrected ones included. */
  const values = async (page: Page, id: string) => {
    const detail = await (await page.request.get(`/api/work/items/${id}`)).json();
    return (detail.case.events as Array<{ kind: string; body: { field?: string; display?: string } }>).filter((e) => e.kind === 'observation' && e.body.field === 'umt_amount').map((e) => e.body.display);
  };

  test('a reason that was not saved goes on the next press, and the correction is not sent again', async ({ page }) => {
    const { id, dialog, sent, lose, value, why, record } = await correcting(page, 'WHY-');
    await lose('note');
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    // The correction is in, and the dialog shows it as what is recorded now.
    await expect(dialog).toContainText('Recorded: $4,350.00');
    await record.click();
    await expect(dialog).toHaveCount(0);
    expect(sent).toEqual(['observation', 'note', 'note']);
    expect(await values(page, id)).toEqual(['$4,300.00', '$4,350.00']);
    expect(await wordsOf(page, id, 'note')).toEqual([expect.stringContaining('Read the wrong line.')]);
  });

  test('a connection lost before the reason is sent leaves the dialog as it was, and the press once it is back records the reason', async ({ page }) => {
    const { id, dialog, sent, lose, value, why, record } = await correcting(page, 'WHYD-');
    await lose('note');
    const reads = `**/api/work/items/${id}`;
    await page.route(reads, (route) => route.abort('connectionreset'));
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    // A read of the case that gets no answer is tried once more a second later, and only then has it failed.
    await page.waitForTimeout(2_000);
    await expect(dialog).toContainText('Recorded: $4,350.00');
    await expect(value).toHaveValue('4,350.00');
    await expect(why).toHaveValue('Read the wrong line.');
    await page.unroute(reads);
    await record.click();
    await expect(dialog).toHaveCount(0);
    expect(sent).toEqual(['observation', 'note', 'note']);
    expect(await values(page, id)).toEqual(['$4,300.00', '$4,350.00']);
    expect(await wordsOf(page, id, 'note')).toEqual([expect.stringContaining('Read the wrong line.')]);
  });

  test('a correction whose reason was given up on shows in the history once the dialog is closed', async ({ page }) => {
    const { id, dialog, lose, value, why, record } = await correcting(page, 'WHYC-');
    await lose('note');
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('listitem').filter({ hasText: '$4,350.00' }).filter({ hasText: 'Correction' })).toBeVisible();
    expect(await standing(page, id, 'umt_amount')).toEqual(['$4,350.00 (DAI)']);
  });

  test('a value changed after its reason was not saved corrects the correction, and the reason goes with it', async ({ page }) => {
    const { id, dialog, lose, value, why, record } = await correcting(page, 'WHYV-');
    await lose('note');
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    await value.fill('4,355.00');
    await record.click();
    await expect(dialog).toHaveCount(0);
    expect(await values(page, id)).toEqual(['$4,300.00', '$4,350.00', '$4,355.00']);
    expect(await standing(page, id, 'umt_amount')).toEqual(['$4,355.00 (DAI)']);
    expect(await wordsOf(page, id, 'note')).toEqual([expect.stringContaining('Read the wrong line.')]);
  });

  test('a source changed after its reason was not saved is recorded too, with the same value', async ({ page }) => {
    const { id, dialog, lose, value, why, record } = await correcting(page, 'WHYS-');
    await lose('note');
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    await dialog.getByLabel('Where you read it').fill('DAI report');
    await record.click();
    await expect(dialog).toHaveCount(0);
    expect(await standing(page, id, 'umt_amount')).toEqual(['$4,350.00 (DAI report)']);
    expect(await wordsOf(page, id, 'note')).toEqual([expect.stringContaining('Read the wrong line.')]);
  });

  test('a value changed after a try that never heard back shows the correction that was saved, and the next press goes through', async ({ page }) => {
    const { id, dialog, lose, value, why, record } = await correcting(page, 'WHYL-');
    await lose('observation', true);
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    await value.fill('4,355.00');
    expect((await pressed(page, id, record)).status()).toBe(409);
    await expect(dialog).toContainText('Recorded: $4,350.00');
    await expect(value).toHaveValue('4,355.00');
    await record.click();
    await expect(dialog).toHaveCount(0);
    expect(await standing(page, id, 'umt_amount')).toEqual(['$4,355.00 (DAI)']);
    expect(await wordsOf(page, id, 'note')).toEqual([expect.stringContaining('Read the wrong line.')]);
  });

  test('a reason changed after a try that never heard back is recorded on the press after the refusal', async ({ page }) => {
    const { id, dialog, sent, lose, value, why, record } = await correcting(page, 'WHYR-');
    await lose('note', true);
    await value.fill('4,350.00');
    await why.fill('Read the wrong line.');
    await record.click();
    await unreachable(page);
    await why.fill('Read the line above it.');
    await record.click();
    await expect(page.getByRole('alert').filter({ hasText: 'already used for a different entry' })).toBeVisible();
    await record.click();
    await expect(dialog).toHaveCount(0);
    expect(sent.filter((kind) => kind === 'observation')).toHaveLength(1);
    expect(await values(page, id)).toEqual(['$4,300.00', '$4,350.00']);
    expect(await wordsOf(page, id, 'note')).toEqual([expect.stringContaining('Read the wrong line.'), expect.stringContaining('Read the line above it.')]);
  });
});

test('the short view shows what a notice brings a person to: the request to whoever is asked to verify, and why the work came back to its holder', async ({ page, browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const holder = await context.newPage();
  await registerAs(holder, unique('short'));
  await joinUnit(page.request, holder.request);
  await startShort(holder);
  const sent = async (by: Page, path: string, data: Record<string, unknown>) => {
    const res = await by.request.post(`/api/work/items${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { id } = await sent(page, '', { unit_id: 'G8', title: 'Synthetic case to verify', reference: unique('RET-') });
  await sent(holder, `/${id}/claim`, {});
  const move = async (by: Page, stage: string, reason?: string) => {
    const { item } = await (await by.request.get(`/api/work/items/${id}`)).json();
    await sent(by, `/${id}/stage`, { stage, reason, version: item.version });
  };
  const open = async (by: Page) => {
    // Every visit in this test is a short one, whatever the fixtures chose before it.
    await by.evaluate(() => sessionStorage.removeItem('document-view-cleared'));
    await openAnswered(by, () => by.goto(`/work/items/${id}`));
    await expect(by.getByRole('heading', { level: 1, name: 'Synthetic case to verify' })).toBeVisible();
    await expect(by.getByRole('switch', { name: /Extended view/ })).not.toBeChecked();
  };
  const history = (on: Page) => on.getByRole('heading', { name: 'History', exact: true });
  const discussion = (on: Page) => on.getByRole('heading', { name: 'Discussion', exact: true });

  await move(holder, 'verification_required');
  const { user } = await (await page.request.get('/api/me')).json();
  await sent(holder, `/${id}/requests`, { kind: 'review_request', addressee_id: user.id, body: 'Check the award total, please.' });
  await open(page);
  await expect(page.getByText('Check the award total, please.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Looks right' })).toBeVisible();
  await expect(history(page)).toBeVisible();
  // The foot of the page offers only what is still left out.
  await expect(page.getByRole('button', { name: 'Show the diagnosis and everything else' })).toBeVisible();

  await move(page, 'not_started', 'The award total is from the wrong mod.');
  await open(holder);
  const why = holder.getByText('The award total is from the wrong mod.');
  await expect(why).toBeVisible();
  await expect(discussion(holder)).toBeVisible();

  // It stays while the holder corrects the work: started again, and waited on, it is still to be put right.
  const stage = (name: string) => holder.getByRole('group', { name: 'Stage' }).getByRole('button', { name, exact: true });
  await stage('Working').click();
  await expect(stage('Working')).toHaveAttribute('aria-pressed', 'true');
  await expect(why).toBeVisible();
  await sent(holder, `/${id}/stage`, { stage: 'waiting', waiting_category: 'external_response', version: (await (await holder.request.get(`/api/work/items/${id}`)).json()).item.version });
  await open(holder);
  await expect(why).toBeVisible();

  // Taken back by its holder, there is nothing to say why, and the page is short again.
  await move(holder, 'verification_required');
  await move(holder, 'researching');
  await open(holder);
  await expect(holder.getByRole('button', { name: 'Show the history, diagnosis and discussion' })).toBeVisible();
  await expect(history(holder)).toHaveCount(0);
  await expect(discussion(holder)).toHaveCount(0);
  await context.close();
});

test('the short view shows the note a document was handed over with, and a question on it to whoever is asked and whoever asked', async ({ page, browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const holder = await context.newPage();
  await registerAs(holder, unique('taker'));
  await joinUnit(page.request, holder.request);
  await startShort(holder);
  const sent = async (by: Page, path: string, data: Record<string, unknown>) => {
    const res = await by.request.post(`/api/work/items${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const { user } = await (await holder.request.get('/api/me')).json();
  const { id } = await sent(page, '', { unit_id: 'G8', title: 'Synthetic case to hand over', reference: unique('GIVE-') });
  await sent(page, `/${id}/claim`, {});
  await sent(page, `/${id}/handoff`, { to_user_id: user.id, note: 'Invoice B is on the wrong line.' });
  const open = async (by: Page) => {
    // Every visit in this test is a short one, whatever the fixtures chose before it.
    await by.evaluate(() => sessionStorage.removeItem('document-view-cleared'));
    await openAnswered(by, () => by.goto(`/work/items/${id}`));
    await expect(by.getByRole('heading', { level: 1, name: 'Synthetic case to hand over' })).toBeVisible();
    await expect(by.getByRole('switch', { name: /Extended view/ })).not.toBeChecked();
  };
  const history = (on: Page) => on.getByRole('heading', { name: 'History', exact: true });
  const discussion = (on: Page) => on.getByRole('heading', { name: 'Discussion', exact: true });
  const note = (on: Page) => on.getByText(/handed this to you: “Invoice B is on the wrong line\.”/);

  // The note is one line, with who wrote it, and the page is otherwise as short as it was.
  await open(holder);
  await expect(note(holder)).toContainText(OPERATOR.last_name);
  await expect(history(holder)).toHaveCount(0);
  await expect(discussion(holder)).toHaveCount(0);
  // In Extended view the history says it, so it is not said twice.
  await holder.getByRole('switch', { name: /Extended view/ }).click();
  await expect(history(holder)).toBeVisible();
  await expect(note(holder)).toHaveCount(0);
  await expect(holder.getByText('Invoice B is on the wrong line.')).toHaveCount(1);

  await sent(page, `/${id}/requests`, { kind: 'clarification_request', addressee_id: user.id, body: 'Which mod is invoice B under?' });
  await open(holder);
  await expect(holder.getByText('Which mod is invoice B under?')).toBeVisible();
  await expect(history(holder)).toHaveCount(0);
  // Somebody with a hundred newer ones open, the most their list holds, still finds this one here.
  const newer = Array.from({ length: 100 }, (_, i) => ({ id: `synthetic-${i}`, kind: 'clarification_request', state: 'open', record_table: 'work_items', record_id: `synthetic-${i}` }));
  await holder.route('**/api/me/requests', (route) => route.fulfill({ json: { asked_of_you: newer, you_asked: [] } }));
  await open(holder);
  await expect(holder.getByText('Which mod is invoice B under?')).toBeVisible();
  await holder.unroute('**/api/me/requests');
  await expect(holder.getByRole('button', { name: 'Show the history, diagnosis and everything else' })).toBeVisible();
  await holder.getByLabel(/^Your answer/).fill('It is under mod P00002.');
  await holder.getByRole('button', { name: 'Answer', exact: true }).click();
  // Answered, it stays for the rest of the visit, with the answer on it.
  await expect(holder.getByText('Answered', { exact: true })).toBeVisible();
  await expect(holder.getByText('It is under mod P00002.')).toBeVisible();

  // Whoever asked has the answer on the page its notice opens, and a hand-off to somebody else is not theirs to read there.
  await open(page);
  await expect(page.getByText('It is under mod P00002.')).toBeVisible();
  await expect(note(page)).toHaveCount(0);

  // Put back and taken up again it is no longer held by that hand-off, and with nothing left to answer the page is short.
  await sent(holder, `/${id}/release`, {});
  await sent(holder, `/${id}/claim`, {});
  await open(holder);
  await expect(holder.getByRole('button', { name: 'Show the history, diagnosis and discussion' })).toBeVisible();
  await expect(note(holder)).toHaveCount(0);
  await expect(discussion(holder)).toHaveCount(0);
  await context.close();
});

test('whoever asked for a review finds what came back on the document, with a hundred requests of their own still open', async ({ page, browser }) => {
  const context = await browser.newContext();
  const reviewer = await context.newPage();
  await registerAs(reviewer, unique('reviewer'));
  await joinUnit(page.request, reviewer.request);
  const { user } = await (await reviewer.request.get('/api/me')).json();
  const sent = async (by: Page, path: string, data: Record<string, unknown>) => {
    const res = await by.request.post(`/api/work/items${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  // The open ones are listed first, so a hundred of them, the most the list holds, leave every answered one out.
  const others = Array.from({ length: 100 }, (_, i) => ({ id: `synthetic-${i}`, kind: 'review_request', state: 'open', record_table: 'work_items', record_id: `synthetic-${i}` }));
  await page.route('**/api/me/requests', (route) => route.fulfill({ json: { asked_of_you: [], you_asked: others } }));
  const discussion = page.getByRole('heading', { name: 'Discussion', exact: true });
  const reviewed = async (end: 'answer' | 'withdraw', by: Page, data: Record<string, unknown>) => {
    const { id } = await sent(page, '', { unit_id: 'G8', title: 'Synthetic case to look over', reference: unique('LOOK-') });
    const request = await sent(page, `/${id}/requests`, { kind: 'review_request', addressee_id: user.id, body: 'Check the award total, please.' });
    await sent(by, `/${id}/requests/${request.id}/${end}`, data);
    const read = page.waitForResponse((r) => r.url().includes(`/api/work/items/${id}/comments`));
    // Every visit in this test is a short one, whatever the fixtures chose before it.
    await page.evaluate(() => sessionStorage.removeItem('document-view-cleared'));
    await page.goto(`/work/items/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Synthetic case to look over' })).toBeVisible();
    await expect(page.getByRole('switch', { name: /Extended view/ })).not.toBeChecked();
    expect((await read).ok()).toBeTruthy();
  };

  await reviewed('answer', reviewer, { outcome: 'needs_changes', body: 'The total is from the wrong mod.' });
  await expect(discussion).toBeVisible();
  await expect(page.getByText('The total is from the wrong mod.')).toBeVisible();
  await reviewed('answer', reviewer, { outcome: 'looks_right' });
  await expect(discussion).toBeVisible();
  await expect(page.getByText('Looks right', { exact: true })).toBeVisible();
  // One they took back has nothing left to say, and the page stays short.
  await reviewed('withdraw', page, {});
  await expect(page.getByRole('button', { name: 'Show the history, diagnosis and discussion' })).toBeVisible();
  await expect(discussion).toHaveCount(0);
  await context.close();
});

/** A feeder reject held by whoever is signed in on the page, every step recorded, so what is left is for someone to check it. */
async function readyToCheck(page: Page) {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic reject to close', reference: unique('ASK-') } });
  const { id } = await made.json();
  const verified = (step: string, check: string) => entry({ kind: 'verification', step, check, result: 'verified', reference: 'SYN-1' });
  const done: Sent[] = [
    ['procedure', { key: 'feeder_reject' }], ['claim', {}],
    ...[['document_number', 'SYN-1'], ['feeder_system', 'dts'], ['reject_text', 'Synthetic reject']].map(([field, value_text]) => entry({ kind: 'observation', step: 'identify', field, value_text })),
    entry({ kind: 'decision', step: 'cause', decision: 'reject_cause', choice: 'data_mismatch', rationale: 'Synthetic cause.' }),
    entry({ kind: 'action_submitted', step: 'correct_data', reference: 'SYN-1' }),
    entry({ kind: 'external_event', step: 'correct_data', event: 'effective', system: 'DAI', reference: 'SYN-1' }),
    verified('verify_transaction', 'transaction_posted'), verified('verify_cleared', 'condition_cleared'),
  ];
  for (const [path, data] of done) {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  }
  return id as string;
}

test('"Ask someone to check it" opens ready to name who, and the person named has the request once it moves', async ({ page, browser }) => {
  const context = await browser.newContext();
  const checker = await context.newPage();
  const name = unique('checker');
  await registerAs(checker, name);
  await joinUnit(page.request, checker.request);
  const id = await readyToCheck(page);
  await page.goto(`/work/items/${id}`);
  await page.getByRole('button', { name: 'Ask someone to check it' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move to verification required' });
  const ask = dialog.getByRole('switch', { name: 'Ask someone to verify it' });
  const move = dialog.getByRole('button', { name: 'Move it' });
  await expect(ask).toBeChecked();
  const whom = dialog.getByRole('combobox', { name: 'Ask whom' });
  await expect(whom).toBeFocused();
  await expect(move).toBeDisabled();
  // The switch still turns off, for a move that asks nobody.
  await ask.click();
  await expect(move).toBeEnabled();
  await ask.click();
  await whom.fill(name);
  await dialog.getByRole('option', { name: new RegExp(name, 'i') }).click();
  await expect(move).toBeDisabled();
  await dialog.getByLabel('What should they check').fill('The posted transaction, please.');
  await move.click();
  await expect(page.getByRole('status').filter({ hasText: 'is asked to verify it.' })).toBeVisible();
  const { asked_of_you: asked } = await (await checker.request.get('/api/me/requests')).json();
  expect(asked.map((r: { record_id: string; body: string }) => [r.record_id, r.body])).toEqual([[id, 'The posted transaction, please.']]);
  await context.close();
});

test('a request that was not sent once the document moved keeps its note, and only the request goes again', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext();
  const checker = await context.newPage();
  const name = unique('checker');
  await registerAs(checker, name);
  await joinUnit(page.request, checker.request);
  const moved = page.getByRole('dialog', { name: 'Ask someone to verify it' });
  const press = async (note: string) => {
    const id = await readyToCheck(page);
    await page.goto(`/work/items/${id}`);
    await page.getByRole('button', { name: 'Ask someone to check it' }).click();
    const dialog = page.getByRole('dialog', { name: 'Move to verification required' });
    await dialog.getByRole('combobox', { name: 'Ask whom' }).fill(name);
    await dialog.getByRole('option', { name: new RegExp(name, 'i') }).click();
    await dialog.getByLabel('What should they check').fill(note);
    await dialog.getByRole('button', { name: 'Move it' }).click();
    return { id, dialog };
  };
  const moveAndAsk = async (note: string) => {
    const { id } = await press(note);
    // The document has moved: only the request is left, with what was typed.
    await expect(moved).toContainText('It has moved to verification required.');
    await expect(moved.getByLabel('What should they check')).toHaveValue(note);
    await expect(moved.getByLabel('Reason')).toHaveCount(0);
    return id;
  };
  const asked = async (id: string) => ((await (await checker.request.get('/api/me/requests')).json()).asked_of_you as Array<{ record_id: string; body: string }>)
    .filter((r) => r.record_id === id).map((r) => r.body);
  const moves = async (id: string) => ((await (await page.request.get(`/api/work/items/${id}`)).json()).case.events as Array<{ kind: string; body: { to?: string } }>)
    .filter((e) => e.body.to === 'verification_required').length;
  const unavailable = (route: Route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'The service is not available.' }) });

  // Refused outright: nobody was asked, and the next press asks them once.
  await page.route('**/api/work/items/*/requests', unavailable, { times: 1 });
  const first = await moveAndAsk('The posted transaction, please.');
  expect(await asked(first)).toEqual([]);
  await moved.getByRole('button', { name: 'Ask for review' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'is asked to verify it.' })).toBeVisible();
  await expect(moved).toHaveCount(0);
  expect([await asked(first), await moves(first)]).toEqual([['The posted transaction, please.'], 1]);

  // Sent, and the answer lost on the way back: the next press finds them asked already, and asks nobody twice.
  await page.route('**/api/work/items/*/requests', async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  const second = await moveAndAsk('The closing balance, please.');
  await moved.getByRole('button', { name: 'Ask for review' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'is asked to verify it.' })).toBeVisible();
  await expect(moved).toHaveCount(0);
  expect([await asked(second), await moves(second)]).toEqual([['The closing balance, please.'], 1]);

  // Closed without asking: the page behind shows the document where it now stands.
  await page.route('**/api/work/items/*/requests', unavailable, { times: 1 });
  await moveAndAsk('Never sent.');
  await moved.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(moved).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask someone to check it' })).toHaveCount(0);

  // Closed while the request was still on its way, and it then failed: the page behind catches up all the same.
  let fail = () => {};
  const held = new Promise<void>((resolve) => { fail = resolve; });
  await page.route('**/api/work/items/*/requests', async (route) => { await held; await unavailable(route); }, { times: 1 });
  const sending = page.waitForRequest('**/api/work/items/*/requests');
  const { dialog } = await press('Still on its way.');
  await sending;
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  fail();
  await expect(page.getByRole('alert').filter({ hasText: 'was not asked' })).toBeVisible();
  await expect(moved).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask someone to check it' })).toHaveCount(0);
  await context.close();
});

test('the evidence panel lists what stands: a corrected value is gone from it, and a second document examined stays', async ({ page }) => {
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic order, not delivered', reference: unique('KSD-') } });
  const { id } = await made.json();
  const post = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  await post('procedure', { key: 'udou_research' });
  await post('claim', {});
  const receipt = (value_text: string, supersedes?: string) => post('entries', { kind: 'observation', step: 'research', field: 'ksd_receipt', value_text, supersedes });
  await post('entries', { kind: 'observation', step: 'observe_balances', field: 'purchase_method', value_text: 'contract' });
  await receipt('DD 250 for all items');
  const first = (await (await page.request.get(`/api/work/items/${id}`)).json()).case.events.find((e: { body: { field?: string } }) => e.body.field === 'ksd_receipt');
  await receipt('DD 1348-1A for half the items', first.id);
  await receipt('Signed vendor receipt for the rest');

  await page.goto(`/work/items/${id}`);
  const panel = page.locator('.card').filter({ has: page.getByRole('heading', { name: /^Evidence for a/ }) });
  await expect(panel.getByText(/^Examined:/)).toHaveText([/DD 1348-1A for half the items/, /Signed vendor receipt for the rest/]);
});

test.describe('a document that changes under an open dialog', () => {
  /** A teammate, and something they add to the document while the dialog is open. */
  async function teammate(page: Page, browser: Browser) {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const mate = await context.newPage();
    const name = unique('mate');
    await registerAs(mate, name);
    await joinUnit(page.request, mate.request);
    return { context, mate, name };
  }
  const item = async (page: Page, id: string) => (await page.request.get(`/api/work/items/${id}`)).json();
  const post = async (by: Page, path: string, data: Record<string, unknown>) => {
    const res = await by.request.post(`/api/work/items${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const refusal = (page: Page) => page.getByRole('alert').filter({ hasText: 'What you typed is still here.' });

  test('a hand-off is refused once, keeps its note, and goes through on the next press', async ({ page, browser }) => {
    const { context, name } = await teammate(page, browser);
    const { id } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to pass on', reference: unique('MOVE-') });
    await post(page, `/${id}/claim`, {});
    await page.goto(`/work/items/${id}`);
    await page.getByRole('button', { name: 'Hand off', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand this off' });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(name, 'i') }).click();
    await dialog.getByLabel(/What they need to know/).fill('Start with the second invoice.');
    await post(page, `/${id}/entries`, { kind: 'note', text: 'The vendor called back.' });

    const send = dialog.getByRole('button', { name: 'Hand off', exact: true });
    await send.click();
    await expect(refusal(page)).toBeVisible();
    // "Reload" would clear the note, so these dialogs do not say it.
    await expect(page.getByRole('alert').filter({ hasText: 'Reload' })).toHaveCount(0);
    await expect(dialog.getByLabel(/What they need to know/)).toHaveValue('Start with the second invoice.');
    await expect(dialog.getByRole('combobox')).toContainText(new RegExp(name, 'i'));
    await send.click();
    await expect(dialog).toHaveCount(0);
    const { case: c } = await item(page, id);
    expect(c.events.filter((e: { kind: string }) => e.kind === 'handed_off').map((e: { body: { note: string } }) => e.body.note)).toEqual(['Start with the second invoice.']);
    await context.close();
  });

  test('a hand-off refused after its dialog was left says it was not made, and of nothing typed that it is still here', async ({ page, browser }) => {
    const { context, name } = await teammate(page, browser);
    const reference = unique('LEFT-');
    const { id } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to pass on', reference });
    await post(page, `/${id}/claim`, {});
    await page.goto(`/work/items/${id}`);
    await page.getByRole('button', { name: 'Hand off', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand this off' });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(name, 'i') }).click();
    await post(page, `/${id}/entries`, { kind: 'note', text: 'The vendor called back.' });
    const answer = await holdAnswer(page, /\/handoff$/);
    await dialog.getByRole('button', { name: 'Hand off', exact: true }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    answer();
    const notMade = page.getByRole('alert').filter({ hasText: 'so your last change to it was not made. Check the page, then try again.' });
    await expect(notMade).toBeVisible();
    await expect(refusal(page)).toHaveCount(0);

    // The browser's Back takes the page away, and the dialog and its note with it.
    await (await findInQueue(page, reference)).getByRole('link').first().click();
    await page.getByRole('button', { name: 'Hand off', exact: true }).click();
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(name, 'i') }).click();
    await post(page, `/${id}/entries`, { kind: 'note', text: 'The vendor called again.' });
    const later = await holdAnswer(page, /\/handoff$/);
    await dialog.getByRole('button', { name: 'Hand off', exact: true }).click();
    await page.goBack();
    await expect(page).toHaveURL(/\/work\/queue/);
    await expect(notMade, 'the first message has gone').toHaveCount(0);
    later();
    await expect(notMade).toBeVisible();
    await expect(refusal(page)).toHaveCount(0);
    await context.close();
  });

  test('a hand-off refused on work that cannot be read again says so, and goes through once it can', async ({ page, browser }) => {
    const { context, name } = await teammate(page, browser);
    const { id } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to pass on', reference: unique('UNREAD-') });
    await post(page, `/${id}/claim`, {});
    await page.goto(`/work/items/${id}`);
    await page.getByRole('button', { name: 'Hand off', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand this off' });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(name, 'i') }).click();
    await dialog.getByLabel(/What they need to know/).fill('Start with the second invoice.');
    await post(page, `/${id}/entries`, { kind: 'note', text: 'The vendor called back.' });
    await page.route(`**/api/work/items/${id}`, (route) => route.fulfill({ status: 503, json: { error: 'The server is busy.' } }));

    const send = dialog.getByRole('button', { name: 'Hand off', exact: true });
    await send.click();
    // The page behind still shows the document as it was, so nobody is sent to check it.
    await expect(refusal(page)).toContainText('could not be read again. What you typed is still here. The server is busy.');
    await expect(page.getByRole('alert').filter({ hasText: 'Check the page behind this' })).toHaveCount(0);
    await expect(dialog.getByLabel(/What they need to know/)).toHaveValue('Start with the second invoice.');
    await page.unroute(`**/api/work/items/${id}`);
    await send.click();
    await expect(page.getByRole('alert').filter({ hasText: 'Check the page behind this' })).toBeVisible();
    await send.click();
    await expect(dialog).toHaveCount(0);
    await context.close();
  });

  test('a hand-off refused on work that is no longer theirs to open does not say the note is still here', async ({ page, browser }) => {
    const { context, name } = await teammate(page, browser);
    const { id } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to pass on', reference: unique('GONE-') });
    await post(page, `/${id}/claim`, {});
    await page.goto(`/work/items/${id}`);
    await page.getByRole('button', { name: 'Hand off', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand this off' });
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(name, 'i') }).click();
    await dialog.getByLabel(/What they need to know/).fill('Start with the second invoice.');
    await post(page, `/${id}/entries`, { kind: 'note', text: 'The vendor called back.' });
    await page.route(`**/api/work/items/${id}`, (route) => route.fulfill({ status: 403, json: { error: 'This work is not shared with you.' } }));
    await dialog.getByRole('button', { name: 'Hand off', exact: true }).click();
    // The page is gone, and the dialog and its note with it.
    await expect(page.getByRole('heading', { name: 'This work is not yours to open' })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: 'This work is not shared with you.' }).first()).toBeAttached();
    await expect(refusal(page)).toHaveCount(0);
    await context.close();
  });

  test('an answer that comes after its dialog was closed leaves alone the one opened since', async ({ page, browser }) => {
    const { context, mate, name } = await teammate(page, browser);
    /** Holds the next POST to this path until the returned function is called. */
    const hold = async (path: string) => {
      let go = () => {};
      const until = new Promise<void>((resolve) => { go = resolve; });
      await page.route(`**/api/work/items/${path}`, async (route) => { await until; await route.continue(); }, { times: 1 });
      return go;
    };
    /** The page's own next read of the document, which follows the answer. */
    const caughtUp = (id: string) => page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === `/api/work/items/${id}`);
    const { id: held } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to pass on', reference: unique('LATE-') });
    await post(page, `/${held}/claim`, {});
    await page.goto(`/work/items/${held}`);
    const pass = page.getByRole('dialog', { name: 'Hand this off' });
    const handOff = page.getByRole('button', { name: 'Hand off', exact: true });
    await handOff.click();
    await pass.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(name, 'i') }).click();
    let answer = await hold(`${held}/handoff`);
    await pass.getByRole('button', { name: 'Hand off', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(pass).toHaveCount(0);
    await handOff.click();
    await pass.getByLabel(/What they need to know/).fill('Written since.');
    let read = caughtUp(held);
    answer();
    await expect(page.getByRole('status').filter({ hasText: 'Handed off.' })).toBeVisible();
    await read;
    await expect(pass.getByLabel(/What they need to know/)).toHaveValue('Written since.');

    const { id: waiting } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to return', reference: unique('LATER-') });
    await post(mate, `/${waiting}/claim`, {});
    await post(mate, `/${waiting}/stage`, { stage: 'verification_required' });
    await page.goto(`/work/items/${waiting}`);
    const back = page.getByRole('dialog', { name: 'Return for correction' });
    const open = page.getByRole('group', { name: 'Stage' }).getByRole('button', { name: 'Open', exact: true });
    await open.click();
    await back.getByLabel('What needs correcting').fill('The total is from the wrong mod.');
    answer = await hold(`${waiting}/stage`);
    await back.getByRole('button', { name: 'Return for correction' }).click();
    await page.keyboard.press('Escape');
    await expect(back).toHaveCount(0);
    await open.click();
    const again = page.getByRole('dialog');
    await again.getByRole('textbox').fill('Written since.');
    read = caughtUp(waiting);
    answer();
    await expect(page.getByRole('status').filter({ hasText: 'Returned for correction.' })).toBeVisible();
    await read;
    await expect(again.getByRole('textbox')).toHaveValue('Written since.');
    await context.close();
  });

  test('a return for correction is refused once, keeps its reason, and goes through on the next press', async ({ page, browser }) => {
    const { context, mate } = await teammate(page, browser);
    const { id } = await post(page, '', { unit_id: 'G8', title: 'Synthetic case to return', reference: unique('BACK-') });
    await post(mate, `/${id}/claim`, {});
    await post(mate, `/${id}/stage`, { stage: 'verification_required' });
    await page.goto(`/work/items/${id}`);
    await page.getByRole('group', { name: 'Stage' }).getByRole('button', { name: 'Open', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Return for correction' });
    await dialog.getByLabel('What needs correcting').fill('The total is from the wrong mod.');
    await post(mate, `/${id}/entries`, { kind: 'note', text: 'Added the invoice list.' });

    const send = dialog.getByRole('button', { name: 'Return for correction' });
    await send.click();
    await expect(refusal(page)).toBeVisible();
    await expect(dialog.getByLabel('What needs correcting')).toHaveValue('The total is from the wrong mod.');
    await send.click();
    await expect(dialog).toHaveCount(0);
    expect((await item(page, id)).case.stage).toBe('not_started');
    await context.close();
  });
});
