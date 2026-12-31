import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { confirmSudoIfAsked, ensureSetup, joinUnit, loginAs, logout, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Training evidence (ADR-0025). A training holds its evidence as files: each says what it is, and in a line
 * what it shows, beside its name, its type, who added it and when. The Marine adds, corrects and removes their own;
 * whoever reads the unit's shared records opens a shared training's evidence from the Marine's page, and only someone
 * who may correct the record changes it. Every view reads cleanly to assistive technology and fits a phone.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });
// The first test failed 2 of 24 runs on code nobody changed (17 December audit, C3). One cause is found and fixed: after
// a file was attached, a frame could come before the panel was drawn again, and focus was then placed by what the panel
// showed before (focusOn in useAttachmentsPanel; the test below about a frame coming first makes that order happen every
// time). The tests here keep their one retry until the first test has run long enough without failing to say that was
// the only cause; a second failure in a row still fails the run. Every other spec runs once.
test.describe.configure({ retries: 1 });

const H = { 'x-vantage-client': '1' };
// View unit, Open member records and Manage members, without View shared records (shared/permissions.ts).
const VIEW_UNIT = 1 << 0;
const VIEW_MEMBER_DETAIL = 1 << 2;
const MANAGE_MEMBERS = 1 << 6;
const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const toast = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};
const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const closeDialogs = async (page: Page) => { await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); };

let made = 0;
/** A new PDF each time: the same file twice on one training is one file. */
const pdf = (note: string) => Buffer.from(`%PDF-1.7\n% ${note} ${Date.now()} ${(made += 1)}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);

/** The G-8 operator (its Unit Leader), signed in on a page of their own. */
async function leader(browser: Browser) {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await loginAs(page, OPERATOR.username);
  return { context, page };
}

/** Records a training over the API as whoever `page` is signed in as: shared with G-8 unless told otherwise. */
async function train(page: Page, title: string, extra: Record<string, unknown> = {}) {
  const res = await page.request.post('/api/records/trainings', { headers: H, data: { title, type: 'pme', status: 'completed', date: day(3), hours: 40, provider: 'SNCO Academy', visibility: 'unit', unit_id: 'G8', ...extra } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return await res.json() as { id: string };
}

/** Chooses what the file is, in the form or the details it is asked in. */
async function choose(page: Page, within: ReturnType<Page['getByRole']>, kind: string) {
  await within.getByRole('combobox', { name: 'What it is' }).click();
  await page.getByRole('option', { name: kind, exact: true }).click();
}

test('a Marine adds evidence to a training, says what it is, corrects it, and removes it only after confirming', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  await registerAs(page, unique('evid'));
  await joinUnit(lead.page.request, page.request);
  const title = `Corporals Course ${unique('t')}`;
  await train(page, title);

  await page.goto('/career/training');
  await expect(page.getByRole('columnheader', { name: 'Evidence' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: title });
  await expect(row).toContainText('None');
  await row.getByRole('button', { name: title }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog.getByRole('heading', { name: 'Evidence' })).toBeVisible();
  await expect(dialog).toContainText('No evidence yet.');
  await expect(dialog).toContainText('PDF, JPEG, PNG, TXT or CSV, up to 10 MB each');

  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  const form = dialog.getByRole('group', { name: 'Add evidence' });
  await expect(form.getByRole('combobox', { name: 'What it is' })).toBeFocused();
  await form.getByRole('button', { name: 'Attach' }).click();
  await expect(form).toContainText('Choose what this file is.');
  await expect(form).toContainText('Choose a file.');
  expect(await axe(page), 'the evidence form with its errors').toEqual([]);

  // The server checks the file's contents against what it says it is, and says so beside the file.
  await choose(page, form, 'Certificate');
  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'corporals-course.pdf', mimeType: 'application/pdf', buffer: Buffer.from('This is not a PDF at all.') });
  await form.getByRole('button', { name: 'Attach' }).click();
  await expect(form.getByRole('alert')).toContainText('The file contents do not match the declared type.');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'corporals-course.pdf' })).toHaveCount(0);

  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'corporals-course.pdf', mimeType: 'application/pdf', buffer: pdf('certificate') });
  await form.getByLabel('Description').fill('Signed by the course director');
  await form.getByRole('button', { name: 'Attach' }).click();
  await toast(page, 'Attached corporals-course.pdf.');
  await expect(form).toHaveCount(0);
  const file = dialog.getByRole('listitem').filter({ hasText: 'corporals-course.pdf' });
  await expect(file).toContainText('Certificate');
  await expect(file).toContainText('Signed by the course director');
  await expect(file).toContainText('PDF');
  await expect(file).toContainText('added by you');

  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  await choose(page, form, 'Roster');
  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'class-roster.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Rank\nMarine,LCpl\n') });
  await form.getByRole('button', { name: 'Attach' }).click();
  await toast(page, 'Attached class-roster.csv.');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'class-roster.csv' })).toContainText('Roster');

  // A download is saved under its own name and never shown as a page.
  const href = await file.getByRole('link', { name: 'corporals-course.pdf' }).getAttribute('href');
  const got = await page.request.get(href!);
  expect(got.ok()).toBeTruthy();
  expect(got.headers()['content-disposition']).toContain('attachment; filename="corporals-course.pdf"');
  expect(got.headers()['x-content-type-options']).toBe('nosniff');
  expect(got.headers()['content-security-policy']).toBe("sandbox; default-src 'none'");

  await file.getByRole('button', { name: 'Edit details of corporals-course.pdf' }).click();
  const details = dialog.getByRole('group', { name: 'Details of corporals-course.pdf' });
  await expect(details.getByRole('combobox', { name: 'What it is' })).toBeFocused();
  await choose(page, details, 'Completion document');
  await details.getByLabel('Description').fill('Completion letter, class 3-26');
  await details.getByRole('button', { name: 'Save details' }).click();
  await toast(page, 'Details saved.');
  await expect(file).toContainText('Completion document');
  await expect(file).toContainText('Completion letter, class 3-26');
  await expect(file).not.toContainText('Signed by the course director');
  await expect(file.getByRole('button', { name: 'Edit details of corporals-course.pdf' })).toBeFocused();
  expect(await axe(page), 'a training with its evidence').toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page, 'a training’s evidence on a phone');
  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  await expect(form).toBeVisible();
  await noSidewaysScroll(page, 'the evidence form on a phone');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByRole('button', { name: 'Add evidence' })).toBeFocused();

  // On a phone as on a desk, Keep takes exactly the place Remove had: a second tap in the same spot keeps the file.
  const keepCoversRemove = async (where: string) => {
    const remove = file.getByRole('button', { name: 'Remove corporals-course.pdf', exact: true });
    const was = (await remove.boundingBox())!;
    await remove.click();
    const now = (await file.getByRole('button', { name: 'Keep corporals-course.pdf' }).boundingBox())!;
    expect(now.x, `${where}: Keep starts no later than Remove did`).toBeLessThanOrEqual(was.x + 1);
    expect(now.x + now.width, `${where}: Keep ends no sooner than Remove did`).toBeGreaterThanOrEqual(was.x + was.width - 1);
    expect(Math.abs(now.y - was.y), `${where}: Keep is on the line Remove was on`).toBeLessThanOrEqual(1);
    await page.mouse.click(was.x + was.width / 2, was.y + was.height / 2);
    await expect(file.getByRole('group', { name: 'Remove corporals-course.pdf?' })).toHaveCount(0);
    await expect(file).toBeVisible();
  };
  await keepCoversRemove('on a phone');
  // Between the two, a file's details and its actions fit on one line and the longer question would not.
  for (const width of [480, 520, 560]) {
    await page.setViewportSize({ width, height: 844 });
    await keepCoversRemove(`at ${width} px`);
    await noSidewaysScroll(page, `a training’s evidence at ${width} px`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await keepCoversRemove('on a desk');

  await file.getByRole('button', { name: 'Remove corporals-course.pdf', exact: true }).click();
  const ask = file.getByRole('group', { name: 'Remove corporals-course.pdf?' });
  await expect(ask.getByRole('button', { name: 'Keep corporals-course.pdf' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ask).toHaveCount(0);
  await expect(file).toBeVisible();
  await expect(file.getByRole('button', { name: 'Remove corporals-course.pdf', exact: true })).toBeFocused();
  await file.getByRole('button', { name: 'Remove corporals-course.pdf', exact: true }).click();
  await ask.getByRole('button', { name: 'Yes, remove corporals-course.pdf' }).click();
  await toast(page, 'Removed corporals-course.pdf.');
  await expect(file).toHaveCount(0);
  await expect(dialog.getByRole('listitem').filter({ hasText: 'class-roster.csv' })).toBeVisible();

  // One request at a time. Enter pressed twice sends the file once, and while it is on its way nothing else is offered.
  // A file on its way is held here until the test has looked at the panel, however fast or slow the machine is.
  let sent = 0;
  let release = () => {};
  let held = Promise.resolve();
  const hold = () => { held = new Promise<void>((done) => { release = done; }); };
  await page.route('**/api/records/trainings/*/attachments', async (route) => {
    if (route.request().method() === 'POST') { sent += 1; await held; }
    await route.continue();
  });
  hold();
  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  await choose(page, form, 'Transcript');
  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'transcript.pdf', mimeType: 'application/pdf', buffer: pdf('transcript') });
  // A removal is waiting to be confirmed on another file while this one is sent: neither answer is offered meanwhile.
  await dialog.getByRole('button', { name: 'Remove class-roster.csv', exact: true }).click();
  await form.getByLabel('Description').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(form.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Yes, remove class-roster.csv' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Keep class-roster.csv' })).toBeDisabled();
  expect(sent, 'one file, sent once').toBe(1);
  release();
  await toast(page, 'Attached transcript.pdf.');
  await expect(form).toHaveCount(0);
  expect(sent, 'one file, sent once').toBe(1);
  const transcript = dialog.getByRole('listitem').filter({ hasText: 'transcript.pdf' });
  await expect(transcript).toContainText('Transcript');
  await expect(dialog.getByRole('button', { name: 'Add evidence' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep class-roster.csv' }).click();

  // Someone who has moved on while a file is sent keeps their place: the panel does not pull the keyboard back.
  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  await choose(page, form, 'Other evidence');
  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'orders.pdf', mimeType: 'application/pdf', buffer: pdf('orders') });
  hold();
  await form.getByRole('button', { name: 'Attach' }).click();
  const remark = dialog.getByRole('textbox', { name: 'Write a remark' });
  await remark.click();
  await page.keyboard.type('Orders attached');
  await expect(form.getByRole('button', { name: 'Attach' })).toBeDisabled();
  release();
  await toast(page, 'Attached orders.pdf.');
  await expect(form).toHaveCount(0);
  await page.keyboard.type(' for the record.');
  await expect(remark).toBeFocused();
  await expect(remark).toHaveValue('Orders attached for the record.');
  await remark.fill('');
  await page.unroute('**/api/records/trainings/*/attachments');
  const orders = dialog.getByRole('listitem').filter({ hasText: 'orders.pdf' });
  await orders.getByRole('button', { name: 'Remove orders.pdf', exact: true }).click();
  await orders.getByRole('button', { name: 'Yes, remove orders.pdf' }).click();
  await toast(page, 'Removed orders.pdf.');

  // With the form open there is no Add button to go back to: after a removal the keyboard is on the next file's Remove.
  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  await transcript.getByRole('button', { name: 'Remove transcript.pdf', exact: true }).click();
  await transcript.getByRole('button', { name: 'Yes, remove transcript.pdf' }).click();
  await toast(page, 'Removed transcript.pdf.');
  await expect(dialog.getByRole('button', { name: 'Remove class-roster.csv', exact: true })).toBeFocused();
  await form.getByRole('button', { name: 'Cancel' }).click();

  await closeDialogs(page);
  await expect(row).toContainText('1 file');
  await lead.context.close();
});

test('after a file is attached the keyboard is on Add evidence, even when a frame comes before the panel is drawn again', async ({ page }) => {
  await registerAs(page, unique('evfr'));
  const title = `Lance Corporal Seminar ${unique('t')}`;
  await train(page, title, { visibility: 'private', unit_id: null });

  await page.goto('/career/training');
  await page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: title }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await dialog.getByRole('button', { name: 'Add evidence' }).click();
  const form = dialog.getByRole('group', { name: 'Add evidence' });
  await expect(form.getByRole('combobox', { name: 'What it is' })).toBeFocused();
  await choose(page, form, 'Certificate');
  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'seminar.pdf', mimeType: 'application/pdf', buffer: pdf('seminar') });

  // The order a busy machine produces now and then, made to happen here every time: a frame that is asked for runs at
  // once, before the page has drawn what the upload changed (a frame asked for from inside one waits its turn). The
  // panel then still shows the form and no Add button, and this training has no other file whose Remove could take
  // the keyboard meanwhile.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    let inside = false;
    window.requestAnimationFrame = (run) => {
      if (inside) return frame(run);
      queueMicrotask(() => { inside = true; try { run(performance.now()); } finally { inside = false; } });
      return 0;
    };
  });
  await form.getByLabel('Description').focus();
  await page.keyboard.press('Enter');
  await toast(page, 'Attached seminar.pdf.');
  await expect(form).toHaveCount(0);
  await expect(dialog.getByRole('listitem').filter({ hasText: 'seminar.pdf' })).toContainText('Certificate');
  await expect(dialog.getByRole('button', { name: 'Add evidence' })).toBeFocused();
});

test('the training list shows 50 at a time, its tiles count every training, and a link opens one past the first page', async ({ page }) => {
  test.setTimeout(120_000);
  await registerAs(page, unique('tpage'));
  // 55 private trainings of two hours and one CEU each, a day apart: the oldest five are past the first page.
  const made: Array<{ id: string }> = [];
  for (let start = 0; start < 55; start += 20) {
    made.push(...await Promise.all(Array.from({ length: Math.min(20, 55 - start) }, (_, k) => {
      const n = start + k + 1;
      return train(page, `Paged course ${String(n).padStart(2, '0')}`, { date: day(n + 3), hours: 2, ceus: 1, visibility: 'private', unit_id: null });
    })));
  }

  await page.goto('/career/training');
  const status = page.getByRole('status').filter({ hasText: /^Showing / });
  await expect(status).toHaveText('Showing 50 of 55, newest first.');
  const rows = page.getByRole('table', { name: 'Training' }).locator('tbody tr');
  await expect(rows).toHaveCount(50);
  // The tiles add up every training on the server, not the page loaded.
  const hours = page.locator('.stat').filter({ hasText: 'Training hours' });
  await expect(hours).toContainText('110');
  await expect(hours).toContainText('55 entries · 55 CEUs');

  // A link to the oldest, which no loaded page holds, opens it all the same.
  await page.goto(`/career/training?open=${made[54].id}`);
  const dialog = page.getByRole('dialog', { name: 'Paged course 55' });
  await expect(dialog).toBeVisible();
  await expect(rows.filter({ hasText: 'Paged course 55' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/career\/training$/);

  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(status).toHaveText('Showing 55 of 55, newest first.');
  await expect(rows).toHaveCount(55);
  await expect(page.getByRole('button', { name: 'Paged course 51' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);

  // The page shows its own figure and asks for no other list's: awards and counselings have theirs on their own pages.
  const asked: string[] = [];
  page.on('request', (r) => { const path = new URL(r.url()).pathname; if (path.startsWith('/api/record/lists/')) asked.push(path); });
  await page.reload();
  await expect(hours).toContainText('110');
  await expect(page.locator('.stat')).toHaveCount(1);
  expect([...new Set(asked)]).toEqual(['/api/record/lists/trainings']);
  // And Awards does not carry the training figure.
  await page.goto('/career/awards');
  await expect(page.getByRole('heading', { name: 'Awards', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New award' }).first()).toBeVisible();
  await expect(hours).toHaveCount(0);
});

test('whoever reads a unit’s shared records opens a Marine’s training evidence from their page; only someone who may correct the record changes it', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const lead = await leader(browser);
  await registerAs(page, unique('held'));
  await joinUnit(lead.page.request, page.request);
  const me = await (await page.request.get('/api/me')).json();
  const marineId = me.user?.id ?? me.id;
  const tag = unique('s');
  const shared = await train(page, `Sergeants Course ${tag}`);
  await train(page, `Private course ${tag}`, { visibility: 'private', unit_id: null });
  const letter = await page.request.post('/api/records/awards', { headers: H, data: { name: `Letter from the CO ${tag}`, type: 'loa', status: 'presented', date: '2026-05-01', visibility: 'unit', unit_id: 'G8' } });
  expect(letter.ok(), await letter.text()).toBeTruthy();
  const up = await page.request.post(`/api/records/trainings/${shared.id}/attachments`, {
    headers: { ...H, 'content-type': 'application/pdf', 'x-vantage-filename': encodeURIComponent('sergeants-course.pdf'), 'x-vantage-evidence-kind': 'certificate', 'x-vantage-description': encodeURIComponent('Completion certificate') },
    data: pdf('sergeants course'),
  });
  expect(up.ok(), await up.text()).toBeTruthy();

  // A fire team leader reads the unit's shared records and its Marines' pages, and corrects nobody's record.
  const reader = await browser.newContext({ reducedMotion: 'reduce' });
  const readerPage = await reader.newPage();
  const readerName = unique('ftl');
  await registerAs(readerPage, readerName);
  await joinUnit(lead.page.request, readerPage.request);
  const them = await (await readerPage.request.get('/api/me')).json();
  // Off the app while the role is given, so nothing the open page does in answer reaches the new sign-in.
  await readerPage.goto('about:blank');
  const granted = await lead.page.request.post(`/api/org/team/${them.user?.id ?? them.id}/roles`, { headers: H, data: { role_id: 'G8:fire-team-leader', unit_id: 'G8' } });
  expect(granted.ok(), await granted.text()).toBeTruthy();
  // A role given applies at once and they stay signed in; signing in afresh shows it holds there too.
  await logout(readerPage);
  await loginAs(readerPage, readerName);

  await readerPage.goto(`/team/${marineId}?tab=career`);
  const listed = readerPage.getByRole('listitem').filter({ hasText: `Sergeants Course ${tag}` });
  await expect(listed).toContainText('Evidence: 1 file');
  await expect(readerPage.getByText(`Private course ${tag}`)).toHaveCount(0);
  // A shared award says its type in words, as the Marine's own pages do: a letter of appreciation read "Loa" here.
  await expect(readerPage.getByRole('listitem').filter({ hasText: `Letter from the CO ${tag}` })).toContainText('· Letter of appreciation');
  await listed.getByRole('button', { name: `Sergeants Course ${tag}` }).click();
  const read = readerPage.getByRole('dialog', { name: `Sergeants Course ${tag}` });
  await expect(read.getByRole('heading', { name: 'Evidence' })).toBeVisible();
  const theirs = read.getByRole('listitem').filter({ hasText: 'sergeants-course.pdf' });
  await expect(theirs).toContainText('Certificate');
  await expect(theirs).toContainText('Completion certificate');
  await expect(theirs).toContainText('added by LCpl Marine');
  const link = await theirs.getByRole('link', { name: 'sergeants-course.pdf' }).getAttribute('href');
  expect((await readerPage.request.get(link!)).ok(), 'whoever reads the training opens its evidence').toBeTruthy();
  // Nothing is offered that the server would refuse.
  await expect(read.getByRole('button', { name: /Add evidence|Edit details|Remove/ })).toHaveCount(0);
  const refused = await readerPage.request.put(link!, { headers: H, data: { description: 'Mine now' } });
  expect(refused.status()).toBe(403);
  expect(await axe(readerPage), 'a Marine’s evidence, read by a leader').toEqual([]);
  await readerPage.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(readerPage, 'a Marine’s evidence on a phone');
  await reader.close();

  // Someone who keeps the roster and may open a Marine's page, but does not read the unit's shared records, is told the
  // training exists and is offered nothing to open: the server would refuse its evidence.
  const roster = await browser.newContext({ reducedMotion: 'reduce' });
  const rosterPage = await roster.newPage();
  const rosterName = unique('rost');
  await registerAs(rosterPage, rosterName);
  await joinUnit(lead.page.request, rosterPage.request);
  const rosterMe = await (await rosterPage.request.get('/api/me')).json();
  await rosterPage.goto('about:blank');
  const made = await lead.page.request.post('/api/org/roles', { headers: H, data: { unit_id: 'G8', name: `Roster keeper ${tag}`, position: 10, permissions: VIEW_UNIT | VIEW_MEMBER_DETAIL | MANAGE_MEMBERS } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const given = await lead.page.request.post(`/api/org/team/${rosterMe.user?.id ?? rosterMe.id}/roles`, { headers: H, data: { role_id: (await made.json()).id, unit_id: 'G8' } });
  expect(given.ok(), await given.text()).toBeTruthy();
  await logout(rosterPage);
  await loginAs(rosterPage, rosterName);
  await rosterPage.goto(`/team/${marineId}?tab=career`);
  const plain = rosterPage.getByRole('listitem').filter({ hasText: `Sergeants Course ${tag}` });
  await expect(plain).toBeVisible();
  await expect(plain).not.toContainText('Evidence:');
  await expect(plain.getByRole('button')).toHaveCount(0);
  expect((await rosterPage.request.get(`/api/records/trainings/${shared.id}/attachments`)).status()).toBe(403);
  await roster.close();

  await lead.page.goto(`/team/${marineId}?tab=career`);
  await lead.page.getByRole('button', { name: `Sergeants Course ${tag}` }).click();
  const open = lead.page.getByRole('dialog', { name: `Sergeants Course ${tag}` });
  await open.getByRole('button', { name: 'Add evidence' }).click();
  const form = open.getByRole('group', { name: 'Add evidence' });
  await choose(lead.page, form, 'Roster');
  await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'graduation-roster.pdf', mimeType: 'application/pdf', buffer: pdf('roster') });
  await form.getByLabel('Description').fill('Graduation roster, class 1-27');
  await form.getByRole('button', { name: 'Attach' }).click();
  await toast(lead.page, 'Attached graduation-roster.pdf.');
  await expect(open.getByRole('listitem').filter({ hasText: 'graduation-roster.pdf' })).toContainText('added by you');
  const existing = open.getByRole('listitem').filter({ hasText: 'sergeants-course.pdf' });
  await existing.getByRole('button', { name: 'Edit details of sergeants-course.pdf' }).click();
  const details = open.getByRole('group', { name: 'Details of sergeants-course.pdf' });
  await details.getByLabel('Description').fill('Completion certificate, verified against the roster');
  // The page behind is read again after a change. When that read fails, the page and the open training stay as they were.
  const memberRead = `**/api/org/team/${marineId}`;
  await lead.page.route(memberRead, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong.' }) }));
  const failed = lead.page.waitForResponse((r) => r.url().endsWith(`/api/org/team/${marineId}`) && r.status() === 500);
  await details.getByRole('button', { name: 'Save details' }).click();
  await toast(lead.page, 'Details saved.');
  // Looked at once the page has drawn what it makes of the failed read, not in the moment before.
  await (await failed).finished();
  await lead.page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); }));
  await expect(existing).toContainText('Completion certificate, verified against the roster');
  await expect(open, 'the open training is not taken for one that was un-shared').toBeVisible();
  await expect(lead.page.locator('li').filter({ hasText: `Sergeants Course ${tag}` }), 'the page behind still lists it').toHaveCount(1);
  await expect(lead.page.getByText('This Marine’s records could not load')).toHaveCount(0);
  // The Marine takes the training back while the leader has it open. Read again when the leader comes back to the
  // page, the page no longer lists it, and what was open closes with it.
  const share = async (data: Record<string, unknown>) => {
    const current = await (await page.request.get(`/api/records/trainings/${shared.id}`)).json();
    const res = await page.request.put(`/api/records/trainings/${shared.id}`, { headers: H, data: { ...data, version: current.version } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await share({ visibility: 'private', unit_id: null });
  await lead.page.unroute(memberRead);
  const again = lead.page.waitForResponse((r) => r.url().endsWith(`/api/org/team/${marineId}`) && r.ok());
  await lead.page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await again;
  await expect(open).toHaveCount(0);
  await expect(lead.page.getByText(`Sergeants Course ${tag}`)).toHaveCount(0);
  await share({ visibility: 'unit', unit_id: 'G8' });
  await lead.page.reload();
  await expect(lead.page.getByRole('listitem').filter({ hasText: `Sergeants Course ${tag}` })).toContainText('Evidence: 2 files');

  await page.goto('/career/training');
  await page.getByRole('row').filter({ hasText: `Sergeants Course ${tag}` }).getByRole('button', { name: `Sergeants Course ${tag}` }).click();
  const mine = page.getByRole('dialog', { name: `Sergeants Course ${tag}` });
  // By rank and name, or by name alone: another spec may have left the seeded leader with no rank.
  await expect(mine.getByRole('listitem').filter({ hasText: 'graduation-roster.pdf' })).toContainText(/added by (?:\S+ )?Bolger/);
  await expect(mine.getByRole('listitem').filter({ hasText: 'sergeants-course.pdf' })).toContainText('Completion certificate, verified against the roster');
  await lead.context.close();
});

test('a retention preview counts the files an anonymize run would remove, and a run takes a file an earlier run left behind', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, OPERATOR.username);
  // A shared training that ended eleven years ago, with its certificate. A ten-year schedule reaches it and nothing else here.
  const old = await train(page, `Course long past ${unique('t')}`, { date: day(11 * 365) });
  const add = (name: string) => page.request.post(`/api/records/trainings/${old.id}/attachments`, {
    headers: { ...H, 'content-type': 'application/pdf', 'x-vantage-filename': encodeURIComponent(name), 'x-vantage-evidence-kind': 'certificate' }, data: pdf(name),
  });
  const onFile = async () => (await (await page.request.get(`/api/records/trainings/${old.id}/attachments`)).json()).attachments.length as number;
  const schedule = (enabled: boolean) => page.request.put('/api/orgs/G8/retention/schedule', { headers: H, data: { record_type: 'trainings', retain_days: 3650, disposition: 'anonymize', authority: 'Browser test', enabled } });
  const first = await add('old-certificate.pdf');
  expect(first.ok(), await first.text()).toBeTruthy();
  const saved = await schedule(true);
  expect(saved.ok(), await saved.text()).toBeTruthy();

  const confirm = page.getByRole('dialog', { name: 'Run disposition now?' });
  const result = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Cutoff' }) });
  const history = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'When' }) });
  const lastApplied = history.getByRole('row').filter({ hasText: 'Applied' }).first();
  let applies = 0;
  await page.route('**/api/orgs/*/retention/run*', async (route) => {
    if (route.request().url().includes('apply=1')) { applies += 1; await new Promise((r) => setTimeout(r, 500)); }
    await route.continue();
  });
  const run = async ({ twice = false } = {}) => {
    const before = applies;
    await page.getByRole('button', { name: 'Run disposition' }).click();
    await expect(confirm).toContainText('removes 1 attached file and cannot be undone.');
    // Pressed twice, the confirmation still sends one run.
    if (twice) await confirm.getByRole('button', { name: 'Run disposition' }).dblclick();
    else await confirm.getByRole('button', { name: 'Run disposition' }).click();
    await confirmSudoIfAsked(page);
    await expect(result.getByText('1 attached file removed')).toBeVisible();
    await expect(confirm).toHaveCount(0);
    if (twice) expect(applies - before, 'one run for two presses').toBe(1);
    // A run acts on a preview, never on the result of the run before it.
    await expect(page.getByRole('button', { name: 'Run disposition' })).toBeDisabled();
  };
  try {
    await page.goto('/operator?tab=retention');
    await confirmSudoIfAsked(page);
    await expect(page.getByRole('heading', { name: 'Retention schedules' })).toBeVisible();

    await page.getByRole('button', { name: 'See what is eligible' }).click();
    await confirmSudoIfAsked(page);
    await expect(result.getByText('1 attached file would be removed')).toBeVisible();
    expect(await onFile(), 'a preview removes nothing').toBe(1);
    expect(await axe(page), 'the retention preview').toEqual([]);
    await run();
    expect(await onFile()).toBe(0);
    // The history keeps what the run took with the words, after the result above it is gone.
    await expect(lastApplied).toContainText(/1 attached file removed\s*Anonymize\s*1\s*1\s*Applied/);

    // A file on a training an earlier run anonymized: no record is left to count, and the run is still offered.
    const later = await add('added-later.pdf');
    expect(later.ok(), await later.text()).toBeTruthy();
    await page.getByRole('button', { name: 'See what is eligible' }).click();
    await confirmSudoIfAsked(page);
    await expect(result.getByText('1 attached file would be removed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run disposition' })).toBeEnabled();
    await run({ twice: true });
    expect(await onFile()).toBe(0);
    // A run that took only a file does not read as a run that took nothing.
    await expect(lastApplied).toContainText(/1 attached file removed\s*Anonymize\s*0\s*0\s*Applied/);
    expect(await axe(page), 'the retention history').toEqual([]);
  } finally {
    await schedule(false);
  }
});

test('a size limit under one megabyte is said as it is, on the page and when a file is over it', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const set = await page.request.put('/api/platform/limits/attachmentMaxBytes', { headers: H, data: { value: 256 * 1024 } });
  expect(set.ok(), await set.text()).toBeTruthy();
  try {
    const title = `Corporals Course ${unique('k')}`;
    await train(page, title);
    await page.goto('/career/training');
    await page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: title }).click();
    const dialog = page.getByRole('dialog', { name: title });
    // It read "up to 8 MB each" here, and the dialog refused the file with "Files are limited to 8 MB."; where the server
    // refused it, it said "0 MB".
    await expect(dialog).toContainText('PDF, JPEG, PNG, TXT or CSV, up to 256 KB each');
    await dialog.getByRole('button', { name: 'Add evidence' }).click();
    const form = dialog.getByRole('group', { name: 'Add evidence' });
    await choose(page, form, 'Roster');
    await form.getByLabel('File', { exact: true }).setInputFiles({ name: 'roster.txt', mimeType: 'text/plain', buffer: Buffer.alloc(300 * 1024, 'a') });
    await form.getByRole('button', { name: 'Attach' }).click();
    await expect(form.getByRole('alert')).toContainText('Files are limited to 256 KB.');
  } finally {
    await page.request.put('/api/platform/limits/attachmentMaxBytes', { headers: H, data: { value: null } });
  }
});

test('the same limit reads the same on an activity’s own page and in the Unit Manager console', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  const setLimit = async (value: number | null) => {
    const res = await page.request.put('/api/platform/limits/attachmentMaxBytes', { headers: H, data: { value } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title: `Inventoried the armory ${unique('k')}`, date: '2026-01-05', visibility: 'private' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const entry = await made.json() as { id: string };
  const noFiles = page.getByText(/^No files yet\. Attach /);
  const inConsole = page.locator('dl > div').filter({ has: page.locator('dt', { hasText: /^Attachments$/ }) }).locator('dd');
  const openSettings = async () => { await page.goto('/console/G8/settings'); await confirmSudoIfAsked(page); };
  try {
    // 256 KB read "Max 8 MB each." on the activity and "Up to 0.3 MB" in the console, beside a refusal that said 256 KB.
    await setLimit(256 * 1024);
    await page.goto(`/records/${entry.id}`);
    await expect(noFiles).toContainText('Max 256 KB each.');
    // The page has no check of its own, so a larger file is refused by the server: it said "Request body is too large."
    await page.getByLabel('Attach a file').setInputFiles({ name: 'inventory.txt', mimeType: 'text/plain', buffer: Buffer.alloc(300 * 1024, 'a') });
    await expect(page.getByRole('alert').filter({ hasText: 'Files are limited to 256 KB.' })).toBeVisible();
    await openSettings();
    await expect(inConsole).toContainText('Up to 256 KB, ');
    // One and a half megabytes read "Max 2 MB each." on the activity.
    await setLimit(1_572_864);
    await page.goto(`/records/${entry.id}`);
    await expect(noFiles).toContainText('Max 1.5 MB each.');
    await openSettings();
    await expect(inConsole).toContainText('Up to 1.5 MB, ');
  } finally {
    await setLimit(null);
  }
});
