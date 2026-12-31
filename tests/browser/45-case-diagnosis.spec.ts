import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, confirmSudoIfAsked, holdAnswer, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';
import { DIAGNOSIS_ENGINE, type CaseDiagnosis } from '../../shared/caseDiagnosis.ts';
import { actionKind } from '../../shared/caseActions.ts';

/**
 * The automatic financial case diagnoser (ADR-0022). An import says what the diagnoser reads in the new rows
 * before anything is written; the queue says what an unprocessed case reads as; a case opens with its diagnosis in its
 * fixed order, every statement labelled, every recommendation naming its source and rank. A Unit Manager puts
 * the command's SOP on file and a Vantage Administrator official policy, and both reach the case ranked above the
 * training reference. A resolved, verified case is validated as an example by a leader who did not resolve it, is offered
 * to the next case like it, and is withdrawn with a reason. Every page reads cleanly to assistive technology and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
/** An open dialog on its own: the page behind it is dimmed, and is checked before the dialog opens. */
const axeDialog = async (page: Page) => serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations);
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};
/** The response's JSON once it succeeded, as the shape the caller reads from it. */
const ok = async <T = Record<string, unknown>>(res: Awaited<ReturnType<APIRequestContext['post']>>): Promise<T> => { expect(res.ok(), await res.text()).toBeTruthy(); return (await res.json()) as T; };

/** A UDOU case with the procedure applied, through the API, so a test starts on the case page. */
async function udouCase(request: APIRequestContext, reference: string) {
  const made = await ok<{ id: string }>(await request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Undelivered order on a GCSS-MC buy', reference } }));
  await ok(await request.post(`/api/work/items/${made.id}/procedure`, { headers: H, data: { key: 'udou_research' } }));
  return made.id;
}

test('an import is read before it is written, the queue says what a case reads as, and the case opens with its diagnosis', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  const tag = unique('DX').toUpperCase();
  const csv = [
    'Document,Description,Method,Commitment,Obligation,Delivered,Paid',
    `${tag}-1,Balance on a GCSS-MC buy,GCSS-MC,"50,000.00","50,000.00","30,000.00","30,000.00"`,
    `${tag}-2,Commitment never obligated,GPC,"12,000.00",-,-,-`,
  ].join('\n');

  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  const dialog = page.getByRole('dialog');
  await page.getByLabel('Spreadsheet to import').setInputFiles({ name: `${tag}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  // The sheet names its document and description columns, so the wizard reads it without asking and shows the preview.
  const readings = dialog.getByRole('list', { name: 'What the document diagnoser reads in the new rows' });
  await expect(readings).toContainText('UDOU · 1');
  await expect(readings).toContainText('OCMT · 1');
  expect(await axeDialog(page), 'the import preview').toEqual([]);
  await dialog.getByRole('button', { name: /Import 2 rows/ }).click();
  await dialog.getByRole('button', { name: 'Open the queue' }).click();

  await page.getByLabel('Search the queue').fill(tag);
  const row = page.getByRole('row').filter({ hasText: `${tag}-1` });
  await expect(row.getByText('Reads as UDOU')).toBeVisible();
  await row.getByText(`${tag}-1`, { exact: true }).click();
  await expect(page).toHaveURL(/\/work\/items\//);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Balance on a GCSS-MC buy');

  const panel = page.locator('#diagnosis');
  await expect(panel.getByText(`Rules v${DIAGNOSIS_ENGINE.version}`)).toBeVisible();
  await expect(panel).toContainText('Undelivered order, unpaid (UDOU).');
  await expect(panel).toContainText('No AI wrote it.');
  const legend = panel.getByRole('list', { name: 'How each statement is known' });
  for (const label of ['Known fact', 'Derived value', 'Recommendation', 'Unknown', 'Human decision required']) await expect(legend).toContainText(label);
  // The figures are known facts that name the file, row and column they came from; the balance is derived from them.
  const issue = panel.getByRole('list', { name: 'Issue type' });
  await expect(issue).toContainText('Known fact');
  await expect(panel).toContainText(`Imported from ${tag}.csv, row 2`);
  await panel.getByText('Calculations', { exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Calculations' })).toContainText('$20,000.00');
  await expect(panel.getByRole('list', { name: 'Calculations' })).toContainText('Derived value');
  await expect(panel.getByRole('list', { name: 'Research needed' })).toContainText('Training reference (FMRAC), rank 5');
  await panel.getByText('Sources weighed, in order').click();
  const sources = panel.getByRole('list', { name: 'Sources weighed, in order' });
  await expect(sources.getByRole('listitem').first()).toContainText('1. Official policy');
  await expect(panel.getByRole('list', { name: 'Limits of this diagnosis' })).toBeVisible();
  expect(await axe(page), 'a document with its diagnosis').toEqual([]);

  // Under its procedure, with a figure recorded, the balance reading points to the diagnosis for its causes rather than repeating them.
  const id = page.url().split('/').pop()!;
  await ok(await page.request.post(`/api/work/items/${id}/procedure`, { headers: H, data: { key: 'udou_research' } }));
  await ok(await page.request.post(`/api/work/items/${id}/claim`, { headers: H, data: {} }));
  await ok(await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'observation', field: 'commitment_amount', amount: '50,000.00', system: 'OAS' } }));
  await page.reload();
  await expect(page.getByRole('link', { name: /are in the diagnosis/ })).toHaveAttribute('href', '#diagnosis');

  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page, 'a document with its diagnosis at 390px');
  expect(errors).toEqual([]);
});

test('the command’s SOP and official policy reach the diagnosis, ranked above the training reference, and retire with a reason', async ({ page }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('SOP').toUpperCase();
  const id = await udouCase(page.request, `${tag}-1`);
  const sop = { text: `Ask the supply chief for the back-order report (${tag}).`, citation: `G-8 SOP 7300.2 para 4.b (${tag})` };
  const policy = { text: `Confirm the correction posted before closing (${tag}).`, citation: `DoD FMR Vol 3 Ch 8, 080301 (${tag})` };

  await page.goto('/console/case-guidance');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Document guidance' })).toBeVisible();
  await page.getByRole('button', { name: 'Put guidance on file' }).first().click();
  let dialog = page.getByRole('dialog', { name: 'Put guidance on file' });
  await expect(dialog.getByRole('combobox', { name: 'Kind of source' })).toHaveText('Approved command SOP (rank 3)');
  await dialog.getByRole('combobox', { name: 'Issue type' }).click();
  await page.getByRole('option', { name: 'Undelivered order, unpaid (UDOU)' }).click();
  await dialog.getByRole('combobox', { name: 'Part of the diagnosis' }).click();
  await page.getByRole('option', { name: 'Research needed' }).click();
  await dialog.getByLabel('What it says to do').fill(sop.text);
  await dialog.getByLabel('Citation').fill(sop.citation);
  await expect(dialog.getByRole('button', { name: 'Put on file' }), 'an SOP names who approved it').toBeDisabled();
  await dialog.getByLabel('Approved by').fill('Comptroller, G-8');
  expect(await axeDialog(page), 'putting guidance on file').toEqual([]);
  await dialog.getByRole('button', { name: 'Put on file' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Guidance on file.');
  const command = page.getByRole('list', { name: 'Command guidance' });
  await expect(command).toContainText(sop.text);
  await expect(command).toContainText('Approved command SOP · rank 3');
  expect(await axe(page), 'the console’s document guidance').toEqual([]);

  await page.goto('/admin/guidance');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Official guidance' })).toBeVisible();
  await page.getByRole('button', { name: 'Put guidance on file' }).click();
  dialog = page.getByRole('dialog', { name: 'Put guidance on file' });
  await expect(dialog.getByRole('combobox', { name: 'Kind of source' })).toHaveText('Official policy (rank 1)');
  await dialog.getByRole('combobox', { name: 'Part of the diagnosis' }).click();
  await page.getByRole('option', { name: 'Verification' }).click();
  await dialog.getByLabel('What it says to do').fill(policy.text);
  await dialog.getByLabel('Citation').fill(policy.citation);
  await dialog.getByRole('button', { name: 'Put on file' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Guidance on file.');
  await expect(page.getByRole('list', { name: 'Official guidance on file' })).toContainText('Official policy · rank 1');
  expect(await axe(page), 'official guidance').toEqual([]);

  await page.goto(`/work/items/${id}`);
  const panel = page.locator('#diagnosis');
  const research = panel.getByRole('list', { name: 'Research needed' });
  await expect(research.getByRole('listitem').filter({ hasText: sop.text })).toContainText(`Approved command SOP, rank 3 · ${sop.citation} · approved by Comptroller, G-8 · Binds this command only.`);
  await panel.getByText('Verification', { exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Verification' }).getByRole('listitem').filter({ hasText: policy.text })).toContainText(`Official policy, rank 1 · ${policy.citation}`);
  await panel.getByText('Sources weighed, in order').click();
  await expect(panel.getByRole('list', { name: 'Sources weighed, in order' }).getByRole('listitem').filter({ hasText: 'Approved command SOP' })).toContainText('1 used here');

  await page.goto('/admin/guidance');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: `Retire ${policy.citation}` }).click();
  const retire = page.getByRole('dialog', { name: 'Retire this guidance' });
  await expect(retire.getByRole('button', { name: 'Retire it' })).toBeDisabled();
  await retire.getByLabel('Why').fill('Reissued');
  await retire.getByRole('button', { name: 'Retire it' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Retired. It is kept with your reason.');
  await expect(page.getByRole('list', { name: 'Retired official guidance' })).toContainText(policy.text);
  await page.goto('/console/case-guidance');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: `Retire ${sop.citation}` }).click();
  await page.getByRole('dialog', { name: 'Retire this guidance' }).getByLabel('Why').fill('Superseded');
  await page.getByRole('dialog', { name: 'Retire this guidance' }).getByRole('button', { name: 'Retire it' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Retired. It is kept with your reason.');
  await page.goto(`/work/items/${id}`);
  await expect(page.locator('#diagnosis')).toContainText(`Rules v${DIAGNOSIS_ENGINE.version}`);
  await expect(page.locator('#diagnosis')).not.toContainText(sop.text);
  await expect(page.locator('#diagnosis')).not.toContainText(policy.text);
});

test('retiring guidance shows it is working, takes no second press, and keeps the reason when it is refused', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const citation = `G-8 SOP 7300.3 (${unique('RT')})`;
  await page.goto('/console/case-guidance');
  await confirmSudoIfAsked(page);
  await ok(await page.request.post('/api/orgs/G8/case-guidance', { headers: H, data: { authority: 'approved_local_sop', issue: 'any', section: 'verification', text: 'Read the balance again after the correction posts.', citation, approved_by: 'Comptroller, G-8' } }));
  await page.reload();
  await page.getByRole('button', { name: `Retire ${citation}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Retire this guidance' });
  const why = dialog.getByLabel('Why');
  const retire = dialog.getByRole('button', { name: 'Retire it' });
  await why.fill('Superseded');
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/orgs/G8/case-guidance/*/retire', async (route) => {
    sent += 1; await held;
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'The service is being updated.' }) });
  });
  await retire.click();
  await expect(retire).toHaveAttribute('aria-busy', 'true');
  await retire.click({ force: true });
  release();
  await expect(page.getByText('The service is being updated.')).toBeVisible();
  expect(sent, 'the second press sends nothing').toBe(1);
  await expect(why, 'a refusal keeps the reason').toHaveValue('Superseded');
  await page.unroute('**/api/orgs/G8/case-guidance/*/retire');
  await retire.click();
  await toast(page, 'Retired. It is kept with your reason.');
  await expect(dialog).toBeHidden();
});

test('a leader who did not resolve a verified case validates it as an example, the next case is offered it, and it is withdrawn', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('EX').toUpperCase();
  const first = await udouCase(page.request, `${tag}-1`);
  const next = await udouCase(page.request, `${tag}-2`);

  // The operator works the first and verifies it. An SNCO of G8, a second person, checks that and resolves it (ADR-0062).
  const name = unique('exsnco');
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const snco = await context.newPage();
  await registerAs(snco, name, { first_name: 'Sam', last_name: 'Senior' });
  const me = await (await snco.request.get('/api/me')).json();
  await joinUnit(page.request, snco.request);
  await ok(await page.request.post(`/api/org/team/${me.user.id}/roles`, { headers: H, data: { role_id: 'G8:snco', unit_id: 'G8' } }));
  await loginAs(snco, name);
  const s = snco.request;
  await ok(await page.request.post(`/api/work/items/${first}/claim`, { headers: H, data: {} }));
  await ok(await page.request.post(`/api/work/items/${first}/entries`, { headers: H, data: { kind: 'decision', decision: 'udou_cause', choice: 'valid_back_order', rationale: 'Vendor confirms the balance ships in December.', step: 'cause' } }));
  await ok(await page.request.post(`/api/work/items/${first}/entries`, { headers: H, data: { kind: 'verification', check: 'balance_validated', result: 'verified', reference: 'Vendor email', step: 'verify_valid' } }));
  await ok(await s.post(`/api/work/items/${first}/stage`, { headers: H, data: { stage: 'resolved', reason: 'Validated as a back-order.' } }));
  await snco.goto(`/work/items/${first}`);
  await expect(snco.locator('#diagnosis')).toContainText(`Rules v${DIAGNOSIS_ENGINE.version}`);
  await expect(snco.getByRole('button', { name: 'Validate as an example' }), 'the person who resolved it does not hold it up').toHaveCount(0);
  await context.close();

  await page.goto(`/work/items/${first}`);
  const panel = page.locator('#diagnosis');
  await expect(panel.getByRole('button', { name: 'Validate as an example' })).toBeVisible();
  expect(await axe(page), 'a resolved document a leader may validate').toEqual([]);
  await panel.getByRole('button', { name: 'Validate as an example' }).click();
  const dialog = page.getByRole('dialog', { name: 'Validate as an example' });
  await expect(dialog.getByRole('button', { name: 'Validate', exact: true })).toBeDisabled();
  const lesson = `A vendor’s ship date in writing is what made the balance valid (${tag}).`;
  await dialog.getByLabel('What it shows the next person').fill(lesson);
  expect(await axeDialog(page), 'validating an example').toEqual([]);
  // Refused after the dialog was left, the next opening of it is not held busy, and keeps what is typed in it.
  const refuse = await holdAnswer(page, /\/api\/work\/items\/[^/]+\/example$/, { answered: (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong here.' } }) });
  await dialog.getByRole('button', { name: 'Validate', exact: true }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await panel.getByRole('button', { name: 'Validate as an example' }).click();
  await expect(dialog.getByRole('button', { name: 'Validate', exact: true }), 'the first press is not this opening’s').not.toHaveAttribute('aria-busy', 'true');
  refuse();
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong here.' }).first()).toBeAttached();
  await expect(dialog.getByLabel('What it shows the next person')).toHaveValue(lesson);
  // Held on its way, a second press sends nothing, and the button says it is busy.
  let sent = 0;
  let release = () => {};
  const letGo = new Promise<void>((go) => { release = go; });
  await page.route(/\/api\/work\/items\/[^/]+\/example$/, async (route) => { sent += 1; await letGo; await route.continue(); });
  const validate = dialog.getByRole('button', { name: 'Validate', exact: true });
  await validate.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => sent).toBe(1);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(sent, 'a second press while busy sends nothing').toBe(1);
  await expect(validate).toHaveAttribute('aria-disabled', 'true');
  await expect(validate).toBeFocused();
  release();
  await toast(page, 'Validated. Documents like it will offer it.');
  await expect(panel.getByText('A validated example for the next document like it')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'This document as an example' })).toContainText('Validated historical document · rank 6');

  await page.goto(`/work/items/${next}`);
  const offered = page.locator('#diagnosis').getByRole('list', { name: 'Probable cause' }).getByRole('listitem').filter({ hasText: lesson });
  await expect(offered).toContainText('Validated historical document, rank 6');
  await expect(offered).toContainText('One document. It shows what was true then, not a rule.');
  await offered.getByRole('link', { name: new RegExp(`^Document ${tag}-1, resolved`) }).click();
  await expect(page).toHaveURL(new RegExp(`/work/items/${first}$`));

  await page.goto('/console/case-guidance');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('list', { name: 'Validated examples' })).toContainText(lesson);
  await page.goto(`/work/items/${first}`);
  await panel.getByRole('button', { name: new RegExp(`^Withdraw Document ${tag}-1`) }).click();
  const withdraw = page.getByRole('dialog', { name: 'Withdraw this example' });
  await withdraw.getByLabel('Why').fill('The vendor later cancelled');
  await withdraw.getByRole('button', { name: 'Withdraw it' }).click();
  await toast(page, 'Example withdrawn. It is kept with your reason.');
  await expect(panel.getByRole('button', { name: 'Validate as an example' })).toBeVisible();
  await page.goto(`/work/items/${next}`);
  await expect(page.locator('#diagnosis')).not.toContainText(lesson);
});

test('a procedure an import chose from the words alone is a lead until a person confirms it on the case', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, OPERATOR.username);
  const tag = unique('WP').toUpperCase();
  const name = `${tag}.csv`;
  const src = await ok<{ id: string }>(await page.request.post('/api/work/sources', {
    headers: { ...H, 'content-type': 'text/csv', 'x-filename': name, 'x-unit-id': 'G8', 'x-visibility': 'unit' },
    data: ['Document,Description', `${tag}-1,Outstanding travel order`].join('\n'),
  }));
  const job = await ok<{ procedures_applied: number }>(await page.request.post('/api/work/imports', { headers: H, data: {
    source_file_id: src.id, sheet_name: name, header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', procedure: 'auto',
    mapping: { Document: 'reference', Description: 'title' },
  } }));
  expect(job.procedures_applied).toBe(1);
  const found = await ok<{ items: Array<{ id: string }> }>(await page.request.get(`/api/work/items?q=${tag}-1`, { headers: H }));
  const id = found.items[0].id;
  await ok(await page.request.post(`/api/work/items/${id}/claim`, { headers: H, data: {} }));

  await page.goto(`/work/items/${id}`);
  const confirm = page.getByRole('region', { name: 'Confirm the issue type' });
  await expect(confirm).toContainText('The import chose this procedure from the words on the row alone');
  const panel = page.locator('#diagnosis');
  await expect(panel).toContainText('(a lead, not confirmed)');
  expect(await axe(page), 'the document with an unconfirmed pick').toEqual([]);

  await confirm.getByRole('button', { name: 'Confirm' }).click();
  await toast(page, 'Confirmed. The diagnosis now builds on this procedure.');
  await expect(confirm).toHaveCount(0);
  await expect(panel).not.toContainText('(a lead, not confirmed)');

  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page, 'the confirmed document');
});

test('a recommendation is accepted, rejected or corrected, the next case sees the correction as a lead, and a Unit Manager puts it on file', async ({ page }) => {
  test.setTimeout(180_000);
  await loginAs(page, OPERATOR.username);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  const tag = unique('FB').toUpperCase();
  const first = await udouCase(page.request, `${tag}-1`);
  const next = await udouCase(page.request, `${tag}-2`);
  await ok(await page.request.post(`/api/work/items/${first}/claim`, { headers: H, data: {} }));
  const d = (await ok<{ case: { diagnosis: CaseDiagnosis } }>(await page.request.get(`/api/work/items/${first}`, { headers: H }))).case.diagnosis;
  const answerable = d.sections.find((s) => s.key === 'research')!.statements.filter((s) => s.label === 'recommendation' && s.key);
  expect(answerable.length, 'research needed holds recommendations to answer').toBeGreaterThanOrEqual(2);
  const [kept, ruledOut] = answerable;

  // How far the reading goes, and why. The cause is not decided, so it is not high; what comes next is research.
  await page.goto(`/work/items/${first}`);
  const panel = page.locator('#diagnosis');
  expect(d.confidence.level).not.toBe('high');
  const confidence = panel.getByRole('region', { name: 'Confidence' });
  await expect(confidence).toContainText(d.confidence.level === 'moderate' ? 'Moderate' : 'Low');
  for (const reason of d.confidence.reasons) await expect(confidence.getByRole('list', { name: 'Why this confidence' })).toContainText(reason);
  expect(d.next?.kinds).toContain('research');
  await expect(panel.getByRole('region', { name: 'Next action' })).toContainText(actionKind('research').label);

  // Accept, then think better of it and correct it: the latest word stands. Reject another with a reason.
  const list = panel.getByRole('list', { name: 'Research needed' });
  const row = (text: string) => list.getByRole('listitem').filter({ hasText: text }).first();
  await row(kept.text).getByRole('button', { name: 'Accept this recommendation' }).click();
  await toast(page, 'Feedback kept with the document.');
  await expect(row(kept.text)).toContainText('You accepted this.');
  await expect(row(kept.text).getByRole('button', { name: 'Accept this recommendation' })).toHaveAttribute('aria-pressed', 'true');
  expect(await axe(page), 'a document with feedback given').toEqual([]);

  const note = `Get the vendor’s ship date in writing first (${tag}).`;
  await row(kept.text).getByRole('button', { name: 'Correct this recommendation' }).click();
  let dialog = page.getByRole('dialog', { name: 'Correct this recommendation' });
  await expect(dialog.getByRole('button', { name: 'Save' }), 'a correction says what it should be').toBeDisabled();
  await dialog.getByLabel('What it should say').fill(note);
  expect(await axeDialog(page), 'correcting a recommendation').toEqual([]);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row(kept.text)).toContainText(`You corrected it to: “${note}”`);
  await expect(row(kept.text).getByRole('button', { name: 'Accept this recommendation' })).toHaveAttribute('aria-pressed', 'false');
  // What was typed for a dialog that was left is not the next one's, nor does a late answer reach the one opened since.
  const rejecting = page.getByRole('dialog', { name: 'Reject this recommendation' });
  const correction = dialog.getByLabel('What it should say');
  await row(ruledOut.text).getByRole('button', { name: 'Reject this recommendation' }).click();
  await rejecting.getByLabel('Why it does not fit').fill('Not on this one');
  await rejecting.getByRole('button', { name: 'Cancel' }).click();
  await row(ruledOut.text).getByRole('button', { name: 'Correct this recommendation' }).click();
  await expect(correction, 'why it was going to be rejected is no correction').toHaveValue('');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // Two answers that arrive the other way round: the word given last stands.
  let [stored, arrive] = [() => {}, () => {}];
  const [onFile, late] = [new Promise<void>((done) => { stored = done; }), new Promise<void>((done) => { arrive = done; })];
  await page.route(/\/diagnosis-feedback$/, async (route) => { const response = await route.fetch(); stored(); await late; await route.fulfill({ response }); }, { times: 1 });
  await row(ruledOut.text).getByRole('button', { name: 'Reject this recommendation' }).click();
  await rejecting.getByRole('button', { name: 'Save' }).click();
  await onFile;
  await rejecting.getByRole('button', { name: 'Cancel' }).click();
  await row(ruledOut.text).getByRole('button', { name: 'Accept this recommendation' }).click();
  await expect(row(ruledOut.text)).toContainText('You accepted this.');
  const earlier = page.waitForResponse(/\/diagnosis-feedback$/);
  arrive();
  await (await earlier).finished();
  await page.evaluate(() => new Promise((drawn) => { requestAnimationFrame(() => requestAnimationFrame(drawn)); }));
  await expect(row(ruledOut.text), 'the word given last').toContainText('You accepted this.');
  const answer = await holdAnswer(page, /\/diagnosis-feedback$/);
  await row(ruledOut.text).getByRole('button', { name: 'Reject this recommendation' }).click();
  await rejecting.getByLabel('Why it does not fit').fill('The order was cancelled');
  await rejecting.getByRole('button', { name: 'Save' }).click();
  await rejecting.getByRole('button', { name: 'Cancel' }).click();
  await row(ruledOut.text).getByRole('button', { name: 'Correct this recommendation' }).click();
  await correction.fill('Ask the vendor first');
  answer();
  await expect(panel.locator('li').filter({ hasText: 'You rejected this: The order was cancelled' }).first(), 'it is taken in all the same').toBeAttached();
  await expect(correction).toHaveValue('Ask the vendor first');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row(ruledOut.text)).toContainText('You rejected this: The order was cancelled');

  // The next case like it: the correction is a lead just above inference, never policy, and the counts sit beside the recommendation.
  await page.goto(`/work/items/${next}`);
  const nextList = page.locator('#diagnosis').getByRole('list', { name: 'Research needed' });
  const lead = nextList.getByRole('listitem').filter({ hasText: `a person corrected it to: “${note}”` });
  await expect(lead).toContainText('Feedback on an earlier document, not validated, rank 8');
  await expect(lead.getByRole('group', { name: 'Feedback on this recommendation' }), 'a lead from feedback is not itself answered').toHaveCount(0);
  await expect(nextList.getByRole('listitem').filter({ hasText: kept.text }).filter({ hasNotText: 'a person corrected it to' })).toContainText(/On earlier documents like this one: .*\d+ corrected/);
  await expect(nextList.getByRole('listitem').filter({ hasText: ruledOut.text }).first()).toContainText(/On earlier documents like this one: .*\d+ rejected/);
  expect(await axe(page), 'a document with a lead from feedback').toEqual([]);
  await lead.getByRole('link', { name: new RegExp(`^Feedback on document ${tag}-1`) }).click();
  await expect(page).toHaveURL(new RegExp(`/work/items/${first}$`));

  // A Unit Manager reads what people said and puts the correction on file as the command's SOP. The guidance then speaks instead.
  await page.goto('/console/case-guidance');
  await confirmSudoIfAsked(page);
  const said = page.getByRole('list', { name: 'Feedback on recommendations' }).getByRole('listitem').filter({ hasText: kept.text }).first();
  await expect(said).toContainText(`Corrected to: ${note}`);
  expect(await axe(page), 'the console with feedback').toEqual([]);
  await said.getByRole('button', { name: /^Put on file the correction “Get the vendor’s ship date/ }).click();
  dialog = page.getByRole('dialog', { name: 'Put guidance on file' });
  await expect(dialog.getByRole('combobox', { name: 'Kind of source' })).toHaveText('Approved command SOP (rank 3)');
  await expect(dialog.getByLabel('What it says to do')).toHaveValue(note);
  const citation = `G-8 SOP 7300.2 para 4.c (${tag})`;
  await dialog.getByLabel('Citation').fill(citation);
  await dialog.getByLabel('Approved by').fill('Comptroller, G-8');
  await dialog.getByRole('button', { name: 'Put on file' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Guidance on file.');
  await expect(page.getByRole('list', { name: 'Command guidance' })).toContainText(note);
  await expect(page.getByRole('list', { name: 'What people wrote' }).getByRole('listitem').filter({ hasText: note })).toContainText('On file');

  await page.goto(`/work/items/${next}`);
  const now = page.locator('#diagnosis').getByRole('list', { name: 'Research needed' });
  await expect(now.getByRole('listitem').filter({ hasText: note }).first()).toContainText('Approved command SOP, rank 3');
  await expect(now).not.toContainText('a person corrected it to');

  // Retired again, so the guidance on file is as the other tests found it.
  await page.goto('/console/case-guidance');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: `Retire ${citation}` }).click();
  const retire = page.getByRole('dialog', { name: 'Retire this guidance' });
  await retire.getByLabel('Why').fill('Superseded');
  await retire.getByRole('button', { name: 'Retire it' }).click();
  await confirmSudoIfAsked(page);
  await toast(page, 'Retired. It is kept with your reason.');

  await page.goto(`/work/items/${first}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page, 'a document with feedback at 390px');
  expect(errors).toEqual([]);
});

test('the figures panel says why it reads nothing when figures on the case are credits, in the diagnosis’s words', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const id = await udouCase(page.request, unique('CR').toUpperCase());
  await ok(await page.request.post(`/api/work/items/${id}/claim`, { headers: H, data: {} }));
  for (const [field, amount] of [['commitment_amount', '100.00'], ['obligation_amount', '100.00'], ['delivered_amount', '-20.00'], ['paid_amount', '-50.00']]) {
    await ok(await page.request.post(`/api/work/items/${id}/entries`, { headers: H, data: { kind: 'observation', field, amount, system: 'DAI' } }));
  }
  await page.goto(`/work/items/${id}`);
  const said = 'Delivered and Paid are credits (\u2212$20.00 and \u2212$50.00). The reference compares what is posted in each phase, so nothing is worked out from these figures.';
  const panel = page.locator('section[aria-label="What the figures show"]');
  await expect(panel).toContainText(said);
  // The bars beside the sentence name no open amount worked out from a credit.
  await expect(panel).not.toContainText('DOU');
  await expect(panel.getByRole('figure')).toContainText('Not worked out (a figure is a credit)');
  // The diagnosis beside it names the same two figures.
  await expect(page.locator('#diagnosis')).toContainText('not worked out, because delivered and paid are credits.');
});
