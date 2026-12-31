import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { confirmSudoIfAsked, ensureSetup, holdAnswer, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Counseling (ADR-0027). A counselor drafts a counseling only they see, may share it with its Marine for review,
 * and finalizes it; its Marine reads it, answers in its comments and acknowledges it. A final counseling changes only by
 * amendment, which keeps what it said before and asks the Marine to acknowledge the new text. It prints as the COUNSELING
 * WORKSHEET itself (ADR-0033), on a page without the app around it, and downloads as a fillable PDF of the same form; each
 * person's EDIPI box prints the EDIPI on their own profile, which they type once if it is not there.
 * Every view reads cleanly to assistive technology and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};

/** The G-8 operator (its Unit Leader, who counsels its members), signed in on a page of their own. */
async function leader(browser: Browser) {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await loginAs(page, OPERATOR.username);
  return { context, page };
}

/** A new Marine of G-8, a Lance Corporal, signed in on `page`. */
async function marine(page: Page, lead: Page) {
  await registerAs(page, unique('cnsl'));
  await joinUnit(lead.request, page.request);
  return (await (await page.request.get('/api/me')).json()).user.id as string;
}

test('a counselor drafts, shares, finalizes and amends a counseling; its Marine reviews, acknowledges and prints it', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  const summary = `Discussed the GTCC delinquency report ${unique('s')}`;

  await lead.page.goto(`/team/${id}?tab=counseling`);
  await lead.page.getByRole('button', { name: 'New counseling' }).first().click();
  const form = lead.page.getByRole('dialog', { name: /New counseling for Marine/ });
  await expect(form.getByRole('button', { name: 'Save draft' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Share with Marine' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Finalize' })).toBeVisible();
  await expect(form).toContainText('Only you see a draft.');
  await form.getByLabel('Summary').fill(summary);
  await form.getByLabel('Strengths').fill('Owns the reconciliation; every MIPR traced.');
  await form.getByLabel('Goals set').fill('Close the three oldest delinquencies by the 15th.');
  expect(await axe(lead.page), 'the counseling form').toEqual([]);
  await form.getByRole('button', { name: 'Save draft' }).click();
  await toast(lead.page, 'Draft saved. Only you can see it.');
  const card = lead.page.locator('article').filter({ hasText: summary });
  await expect(card.getByText('Draft', { exact: true })).toBeVisible();

  await page.goto('/career/counseling');
  await expect(page.getByRole('heading', { name: 'Counseling', exact: true })).toBeVisible();
  // The list has loaded, and holds nothing yet: the draft is not on it, nor in what the server lists for the Marine.
  await expect(page.getByText('No counselings recorded')).toBeVisible();
  await expect(page.getByText(summary)).toHaveCount(0);
  const listed = await (await page.request.get('/api/record/lists/counselings', { headers: H })).json();
  expect(listed.total, JSON.stringify(listed)).toBe(0);
  expect(JSON.stringify(listed.rows)).not.toContain(summary);

  await card.getByRole('button', { name: 'Share with Marine' }).click();
  await toast(lead.page, 'Shared with the Marine for review.');
  await expect(card.getByText('Shared for review', { exact: true })).toBeVisible();

  await page.reload();
  const row = page.getByRole('row').filter({ hasText: summary });
  await expect(row.getByText('Shared for review', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
  await row.getByRole('button', { name: summary }).click();
  let view = page.getByRole('dialog', { name: /counseling/i });
  await expect(view.getByTestId('counseling-standing')).toContainText('shared with you for review');
  await expect(view.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
  await view.getByRole('textbox', { name: 'Write a remark' }).fill('Can we move the target to the 20th? Two of the three are TAD.');
  await view.getByRole('button', { name: 'Post' }).click();
  await expect(view.getByText('Can we move the target to the 20th?')).toBeVisible();
  expect(await axe(page), 'a counseling shared for review').toEqual([]);
  await page.keyboard.press('Escape');

  await card.getByRole('button', { name: 'Finalize' }).click();
  const ask = lead.page.getByRole('dialog', { name: 'Finalize this counseling?' });
  await expect(ask).toContainText('change only by amendment');
  await ask.getByRole('button', { name: 'Finalize' }).click();
  await toast(lead.page, 'Finalized. The Marine is asked to acknowledge it.');
  await expect(card.getByText('Awaiting acknowledgement', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Amend…' })).toBeVisible();

  await page.reload();
  await expect(row.getByText('To acknowledge', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: summary }).click();
  view = page.getByRole('dialog', { name: /counseling/i });
  await expect(view.getByTestId('counseling-standing')).toContainText('Acknowledge it to confirm you read it');
  // Its worksheet, previewed: the COUNSELING WORKSHEET itself (ADR-0033), each Vantage field in its box. The Marine's
  // EDIPI is not on their profile, so their EDIPI box offers to add it; what Vantage does not hold is left blank.
  await view.getByRole('tab', { name: 'Worksheet' }).click();
  const sheet = view.getByRole('article', { name: 'Counseling worksheet' });
  await expect(sheet.getByRole('heading', { name: 'COUNSELING WORKSHEET' })).toBeVisible();
  await expect(sheet).toContainText('References: NAVMC 2795 (Guide to Counseling), MCI 8002, MCI 7104, IRAM, MCO P1610.7E (PES)');
  for (const bar of ['A. ADMINISTRATIVE INFORMATION', 'B. BILLET TITLE', 'C. MAJOR ACCOMPLISHMENTS/SIGNIFICANT EVENTS', 'D. EVALUATION OF PERFORMANCE THIS PERIOD', 'E. TASKS ASSIGNED NEXT PERIOD', 'F. ADDITIONAL COMMENTS', 'G. CERTIFICATION']) {
    await expect(sheet.getByRole('heading', { name: new RegExp(`^${bar.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}`) })).toBeVisible();
  }
  await expect(sheet.getByRole('region', { name: 'E. TASKS ASSIGNED NEXT PERIOD' })).toContainText('Close the three oldest delinquencies by the 15th.');
  await expect(sheet).not.toContainText('SSN');
  await expect(view).toContainText('Your EDIPI is not on your profile, so your EDIPI box is blank.');
  await expect(sheet.getByRole('button', { name: 'Add yours' })).toBeVisible();
  expect(await axe(page), 'the worksheet preview').toEqual([]);
  await view.getByRole('button', { name: 'Acknowledge' }).click();
  await toast(page, 'Acknowledged.');
  await expect(view.getByTestId('counseling-standing')).toContainText('You acknowledged it on');
  await page.keyboard.press('Escape');
  await expect(row.getByText('Acknowledged', { exact: true })).toBeVisible();

  await lead.page.reload();
  await card.getByRole('button', { name: 'Amend…' }).click();
  const amend = lead.page.getByRole('dialog', { name: 'Amend counseling' });
  // A field with the asterisk is read out as required, and one without is not.
  await expect(amend.getByLabel('Why it is amended')).toHaveAttribute('aria-required', 'true');
  await expect(amend.getByLabel('Goals set')).not.toHaveAttribute('aria-required');
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByRole('alert')).toContainText('Nothing in the counseling changed.');
  // Checked on a tall screen, where the whole form shows: axe reads a label scrolled out of a dialog's view as no label.
  await lead.page.setViewportSize({ width: 1280, height: 1600 });
  expect(await axe(lead.page), 'the amendment form').toEqual([]);
  await lead.page.setViewportSize({ width: 1280, height: 720 });
  await amend.getByLabel('Goals set').fill('Close the three oldest delinquencies by the 20th.');
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByRole('alert')).toContainText('Say why the counseling is amended.');
  await amend.getByLabel('Why it is amended').fill('Target moved to the 20th: two of the three are TAD.');
  await amend.getByRole('button', { name: 'Amend' }).click();
  await toast(lead.page, /Amended. Revision 2 is the counseling now/);
  await expect(card.getByText('Amended', { exact: true })).toBeVisible();
  const history = card.getByRole('region', { name: 'Amendment history' });
  await expect(history).toContainText('Revision 1 replaced on');
  await expect(history).toContainText('Target moved to the 20th');

  await page.reload();
  await expect(row.getByText('To acknowledge', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: summary }).click();
  view = page.getByRole('dialog', { name: /counseling/i });
  await expect(view.getByRole('region', { name: 'Amendment history' })).toContainText('Changed Goals set; the Marine had acknowledged revision 1');
  await expect(view).toContainText('by the 20th');
  await view.getByRole('button', { name: 'Acknowledge' }).click();
  await toast(page, 'Acknowledged.');

  const opened = page.context().waitForEvent('page');
  await view.getByRole('button', { name: 'Print' }).click();
  const printed = await opened;
  await printed.waitForLoadState();
  expect(new URL(printed.url()).pathname).toMatch(/^\/career\/counseling\/[^/]+\/print$/);
  await expect(printed.getByRole('heading', { level: 1, name: 'COUNSELING WORKSHEET' })).toBeVisible();
  await expect(printed.getByText('AMENDED - REVISION 2', { exact: true }).first()).toBeVisible();
  await expect(printed.locator('aside, header.sticky, footer, nav.tabbar')).toHaveCount(0);
  await expect(printed.getByRole('toolbar', { name: 'Print' })).toBeVisible();
  // The Marine's EDIPI is not on their profile: they type it first, it saves to their profile, and prints in their box.
  const tools = printed.getByRole('toolbar', { name: 'Print' });
  await expect(tools.getByRole('button', { name: 'Print' })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'PDF' })).toBeDisabled();
  const asked = printed.getByRole('region', { name: 'Add your EDIPI to print this worksheet' });
  await asked.getByRole('textbox', { name: 'Your EDIPI' }).fill('12345');
  await expect(asked.getByRole('button', { name: 'Save EDIPI' })).toBeDisabled();
  expect(await axe(printed), 'the print page, asking for the EDIPI').toEqual([]);
  await asked.getByRole('textbox', { name: 'Your EDIPI' }).fill('1234567890');
  await asked.getByRole('button', { name: 'Save EDIPI' }).click();
  await toast(printed, 'EDIPI saved to your profile.');
  await expect(asked).toHaveCount(0);
  await expect(tools.getByRole('button', { name: 'Print' })).toBeEnabled();
  await expect(printed.getByRole('article', { name: 'Counseling worksheet' }).getByRole('group', { name: 'EDIPI' }).first()).toHaveText('1234567890');
  expect(await axe(printed), 'the print page').toEqual([]);

  // The PDF is the same worksheet, named for the record and its revision.
  const downloading = printed.waitForEvent('download');
  await printed.getByRole('button', { name: 'PDF' }).click();
  await confirmSudoIfAsked(printed);
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^vantage-counseling-[0-9a-f]{8}-r2\.pdf$/);
  const bytes = await (await import('node:fs/promises')).readFile((await file.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

  await printed.emulateMedia({ media: 'print' });
  await expect(printed.getByRole('toolbar', { name: 'Print' })).toBeHidden();
  // A message still on the screen ("Downloaded ...") is not printed with the worksheet.
  expect(await printed.evaluate(() => getComputedStyle(document.querySelector('[data-toasts]')!).display), 'messages are not printed').toBe('none');
  // The handling line heads and foots every printed page, as the PDF's does.
  const frame = await printed.evaluate(() => ({
    head: getComputedStyle(document.querySelector('.cw .report-frame > thead')!).display,
    foot: getComputedStyle(document.querySelector('.cw .report-frame > tfoot')!).display,
    running: [document.querySelector('.cw .report-frame > thead')!.textContent, document.querySelector('.cw .report-frame > tfoot')!.textContent],
  }));
  expect(frame.head, 'the handling line heads every page').toBe('table-header-group');
  expect(frame.foot, 'and foots every page').toBe('table-footer-group');
  for (const line of frame.running) expect(line).toContain('Working paper');
  const paper = (await printed.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
  expect(paper, 'Letter, portrait').toMatch(/\/MediaBox\s*\[\s*0 0 612 792\s*\]/);
  await printed.emulateMedia({ media: 'screen' });

  await printed.goto(`${new URL(printed.url()).pathname}?revision=1`);
  await expect(printed.getByText(/^REVISION 1 OF 2 - REPLACED BY AN AMENDMENT/)).toBeVisible();
  await expect(printed.getByRole('article', { name: 'Counseling worksheet' })).toContainText('by the 15th');

  await printed.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(printed, 'the worksheet at 390px');
  await printed.close();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press('Escape');
  await noSidewaysScroll(page, 'the counseling list at 390px');
  await lead.context.close();
});

test('a counseling finalized with its answer lost, then changed and finalized again, is said to be saved already', async ({ page, browser }) => {
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  await lead.page.goto(`/team/${id}?tab=counseling`);
  await lead.page.route('**/api/records/counselings', async (route) => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
  await lead.page.getByRole('button', { name: 'New counseling' }).first().click();
  const form = lead.page.getByRole('dialog', { name: /New counseling for Marine/ });
  const finalize = form.getByRole('button', { name: 'Finalize' });
  await form.getByLabel('Summary').fill('Went over the open obligations.');
  await finalize.click();
  await expect(lead.page.getByRole('alert').filter({ hasText: 'Cannot reach the Vantage server.' })).toBeVisible();
  const list = lead.page.locator('article').filter({ hasText: 'Went over the open obligations' });
  await expect(list, 'the list behind the form shows that it was saved').toHaveCount(1);
  await form.getByLabel('Summary').fill('Went over the open obligations and the travel claims.');
  await finalize.click();
  await expect(form.getByRole('alert')).toContainText('The first try was saved and is in the list.');
  await expect(list).toHaveCount(1);
  await expect(list).toContainText('Went over the open obligations.');
  // Somebody who does mean a second one presses once more.
  await finalize.click();
  await toast(lead.page, 'Finalized. The Marine is asked to acknowledge it.');
  await expect(list).toHaveCount(2);
  await lead.context.close();
});

test('an amendment asks before its words are lost, and an untouched one closes at once', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  const summary = `Quarterly on the open travel cards ${unique('s')}`;
  const made = await lead.page.request.post('/api/records/counselings', { headers: H, data: { user_id: id, unit_id: 'G8', visibility: 'unit', summary, date: '2026-11-01', type: 'monthly', stage: 'final' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await lead.page.setViewportSize({ width: 390, height: 844 });
  await lead.page.goto(`/team/${id}?tab=counseling`);
  const card = lead.page.locator('article').filter({ hasText: summary });
  const amend = lead.page.getByRole('dialog', { name: 'Amend counseling' });
  const leave = lead.page.getByRole('dialog', { name: 'Keep what you wrote?' });
  await card.getByRole('button', { name: 'Amend…' }).click();
  await expect(amend).toBeVisible();
  await lead.page.keyboard.press('Escape');
  await expect(lead.page.getByRole('dialog')).toHaveCount(0);

  await card.getByRole('button', { name: 'Amend…' }).click();
  await amend.getByLabel('Goals set').fill('Close both by the 20th.');
  await lead.page.keyboard.press('Escape');
  await expect(leave).toContainText('Your changes to this counseling are not saved.');
  await leave.getByRole('button', { name: 'Keep editing' }).click();
  await expect(amend.getByLabel('Goals set')).toHaveValue('Close both by the 20th.');
  await amend.getByRole('button', { name: 'Cancel' }).click();
  await leave.getByRole('button', { name: 'Discard changes' }).click();
  await expect(lead.page.getByRole('dialog')).toHaveCount(0);

  // While it is being saved nothing closes it and nothing is asked: it closes with its answer.
  await card.getByRole('button', { name: 'Amend…' }).click();
  await amend.getByLabel('Goals set').fill('Close both by the 25th.');
  await amend.getByLabel('Why it is amended').fill('The date was wrong.');
  const answer = await holdAnswer(lead.page, /\/counselings\/[^/]+\/amend$/);
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await lead.page.keyboard.press('Escape');
  await expect(leave).toHaveCount(0);
  await expect(amend).toBeVisible();
  answer();
  await toast(lead.page, /^Amended\. Revision 2 /);
  await expect(lead.page.getByRole('dialog')).toHaveCount(0);
  await lead.context.close();
});

test('an amendment refused for a field takes the counselor to that field, and says it once', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  const summary = `Monthly on the open MIPRs ${unique('s')}`;
  const made = await lead.page.request.post('/api/records/counselings', { headers: H, data: { user_id: id, unit_id: 'G8', visibility: 'unit', summary, date: '2026-11-01', type: 'monthly', stage: 'final' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await lead.page.setViewportSize({ width: 390, height: 844 });
  await lead.page.goto(`/team/${id}?tab=counseling`);
  await lead.page.locator('article').filter({ hasText: summary }).getByRole('button', { name: 'Amend…' }).click();
  const amend = lead.page.getByRole('dialog', { name: 'Amend counseling' });
  await amend.getByLabel('Summary').fill('');
  await amend.getByLabel('Why it is amended').fill('The summary named the wrong month.');
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByLabel('Summary')).toBeFocused();
  await expect(amend.getByLabel('Summary')).toBeInViewport();
  await expect(amend.getByRole('alert')).toHaveCount(1);
  await expect(amend.getByRole('alert')).toContainText('A summary is required.');

  await amend.getByLabel('Summary').fill('Monthly on the MIPRs still open in October.');
  await amend.getByLabel('Why it is amended').fill('');
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByLabel('Why it is amended')).toBeFocused();
  await expect(amend.getByRole('alert')).toHaveCount(1);

  // The server's own refusal of a field goes to that field too; one that names no field here is said below the form.
  await amend.getByLabel('Why it is amended').fill('The summary named the wrong month.');
  const refuse = (fieldErrors: Record<string, string>) => lead.page.route('**/api/records/counselings/*/amend', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'That amendment was refused.', fieldErrors }) }), { times: 1 });
  await refuse({ goals_set: 'Too long.' });
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByLabel('Goals set')).toBeFocused();
  await expect(amend.getByRole('alert')).toHaveText('Too long.');
  await refuse({ stage: 'Not now.' });
  await amend.getByRole('button', { name: 'Amend' }).click();
  await expect(amend.getByRole('alert')).toHaveText('That amendment was refused.');
  await lead.context.close();
});

test('a counselor keeps the signed worksheet with a final counseling, and its Marine opens it and cannot remove it', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  const summary = `Initial counseling on the approving official role ${unique('s')}`;
  const made = await lead.page.request.post('/api/records/counselings', { headers: H, data: { user_id: id, unit_id: 'G8', visibility: 'unit', summary, date: '2026-11-01', type: 'initial', stage: 'final' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const link = `/career/counseling?open=${(await made.json()).id}`;

  await lead.page.goto(link);
  const view = lead.page.getByRole('dialog', { name: /counseling/i });
  const files = view.getByRole('group', { name: 'Files' });
  await expect(files).toContainText('No files yet. Attach the sheet');
  await expect(view.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
  // Its Marine reads the files and adds none, so nothing invites them to.
  await page.goto(link);
  const marines = page.getByRole('dialog', { name: /counseling/i });
  await expect(marines.getByRole('group', { name: 'Files' })).toHaveText('No files yet.');
  await expect(marines.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await expect(view).not.toContainText('managed by the leader who recorded it');
  await files.locator('input[type=file]').setInputFiles({ name: 'signed-worksheet.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n% synthetic signed worksheet\ntrailer<<>>\n%%EOF\n') });
  await toast(lead.page, 'Attached signed-worksheet.pdf.');
  await expect(files.getByRole('link', { name: 'signed-worksheet.pdf' })).toBeVisible();
  await expect(files.getByRole('button', { name: 'Remove signed-worksheet.pdf' })).toBeVisible();
  expect(await axe(lead.page), 'a counseling with its signed worksheet').toEqual([]);

  await page.goto(link);
  const theirs = marines.getByRole('group', { name: 'Files' });
  await expect(theirs.getByRole('link', { name: 'signed-worksheet.pdf' })).toBeVisible();
  await expect(theirs.getByRole('button')).toHaveCount(0);
  await expect(marines.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await lead.context.close();
});

test('a worksheet prints the same whether its reader set Text size to Standard or Large', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  const words = 'Traced every open obligation to its source document and closed the ones past due. ';
  const made = await lead.page.request.post('/api/records/counselings', { headers: H, data: { user_id: id, unit_id: 'G8', visibility: 'unit', summary: words.repeat(5), strengths: words.repeat(4), improvements: words.repeat(4), goals_set: words.repeat(4), date: '2026-11-01', type: 'monthly', stage: 'final' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const link = `/career/counseling/${(await made.json()).id}/print`;
  const printed = async (textSize: 'standard' | 'large') => {
    const saved = await page.request.put('/api/me/prefs', { headers: H, data: { textSize } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    await page.goto(link);
    await expect(page.getByRole('heading', { level: 1, name: 'COUNSELING WORKSHEET' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-text-size'))).toBe(textSize === 'large' ? 'large' : null);
    await page.emulateMedia({ media: 'print' });
    const paper = await page.evaluate(() => ({
      root: getComputedStyle(document.documentElement).fontSize,
      words: getComputedStyle(document.querySelector('.cw-narrative')!).fontSize,
      height: document.querySelector('.report-print')!.getBoundingClientRect().height,
    }));
    await page.emulateMedia({ media: 'screen' });
    return paper;
  };
  const standard = await printed('standard');
  expect(standard.root).toBe('16px');
  expect(await printed('large'), 'the form takes the same paper').toEqual(standard);
  await lead.context.close();
});

test('a counseling still in draft is no such record to its Marine, and their own notes keep no workflow', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  const id = await marine(page, lead.page);
  const made = await lead.page.request.post('/api/records/counselings', { headers: H, data: { user_id: id, unit_id: 'G8', visibility: 'unit', summary: 'Draft only the counselor sees', date: '2026-11-01', type: 'monthly', stage: 'draft' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const draft = await made.json() as { id: string };

  // A link to it opens nothing for its Marine: not on their list, it is read by id and found to be no such record. Its
  // worksheet is no such record either.
  await page.goto(`/career/counseling?open=${draft.id}`);
  await expect(page.getByRole('heading', { name: 'Counseling', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'The record this link opens' })).toContainText('Not here any more');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto(`/career/counseling/${draft.id}/print`);
  await expect(page.getByText('Could not prepare the worksheet')).toBeVisible();
  expect((await page.request.get(`/api/records/counselings/${draft.id}/worksheet`, { headers: H })).status()).toBe(404);

  await page.goto('/career/counseling');
  await page.getByRole('button', { name: 'New counseling' }).first().click();
  const form = page.getByRole('dialog', { name: 'New counseling' });
  await expect(form.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Add counseling' }).click();
  await expect(form.getByLabel('Summary')).toBeFocused();
  await expect(form.getByLabel('Summary')).toHaveAttribute('aria-invalid', 'true');
  await expect(form.getByLabel('Summary')).toHaveAccessibleDescription(/A summary is required\./);
  await expect(page.locator('[role="alert"]').filter({ hasText: 'A summary is required.' })).toHaveCount(1);
  await form.getByLabel('Summary').fill('My notes from the quarterly with SSgt Reyes');
  await form.getByLabel('Counselor').fill('SSgt Reyes');
  await form.getByRole('button', { name: 'Add counseling' }).click();
  await toast(page, 'Counseling added.');
  const row = page.getByRole('row').filter({ hasText: 'My notes from the quarterly' });
  await expect(row.getByText('Self-recorded', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit counseling' });
  await edit.getByLabel('Goals set').fill('Finish the SNCO distance course.');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await toast(page, 'Counseling updated.');
  await row.getByRole('button', { name: /My notes from the quarterly/ }).click();
  const view = page.getByRole('dialog', { name: /counseling/i });
  await expect(view.getByTestId('counseling-standing')).toContainText('Your own notes of a counseling.');
  await view.getByRole('tab', { name: 'Worksheet' }).click();
  await expect(view.getByRole('article', { name: 'Counseling worksheet' })).toContainText('No counselor finalized or signed them in Vantage.');
  expect(await axe(page), 'own counseling notes').toEqual([]);

  await lead.page.goto('/career/counseling');
  const mine = lead.page.getByRole('row').filter({ hasText: 'Draft only the counselor sees' });
  await expect(mine.getByText('Draft', { exact: true })).toBeVisible();
  await mine.getByRole('button', { name: 'Edit' }).click();
  const editing = lead.page.getByRole('dialog', { name: 'Edit draft counseling' });
  await editing.getByLabel('Goals set').fill('Clear the oldest UMT first.');
  await editing.getByRole('button', { name: 'Share with Marine' }).click();
  await toast(lead.page, 'Shared with the Marine for review.');
  await expect(mine.getByText('Shared for review', { exact: true })).toBeVisible();
  await lead.context.close();
});
