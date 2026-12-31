import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, joinUnit, loginAs, registerAs, unique, OPERATOR } from './fixtures';

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

const EML = [
  'From: "Dana Rowe" <dana.rowe@dfas.mil>',
  'To: bolger@example.mil',
  'Subject: RE: Aged obligation review',
  'Date: Mon, 12 May 2025 09:14:00 -0400',
  'Message-ID: <8f31c0e4-review@dfas.mil>',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>Pulled the file. <img src="https://tracker.example.com/pixel.gif"><script>alert(1)</script></p>',
  '',
].join('\r\n');

/** A thread started through the API, for a test about what is done with one. */
const startThread = async (page: Page, subject: string, visibility: 'private' | 'unit' = 'private'): Promise<string> => {
  const res = await page.request.post('/api/correspondence/threads', { headers: { 'x-vantage-client': '1' }, data: { subject, visibility, unit_id: visibility === 'unit' ? 'G8' : null } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).id;
};
const WHAT_YOU_WROTE = 'What you wrote, or the facts you want drafted into a request.';

test('a thread records a reply, the knowledge, and the close as three separate facts', async ({ page }) => {
  const subject = unique('Aged obligation review ');
  await page.goto('/work/correspondence');
  await page.getByRole('button', { name: 'New thread' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New thread' });
  await dialog.getByLabel('Subject').fill(subject);
  await dialog.getByRole('button', { name: 'Start thread' }).click();

  const drawer = page.getByRole('dialog', { name: subject });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Written, not sent.')).toBeVisible();

  await drawer.getByRole('button', { name: 'Sent', exact: true }).click();
  await drawer.getByRole('button', { name: 'Response received' }).click();
  await expect(drawer.getByText('Somebody replied. It may not have answered anything.')).toBeVisible();

  await expect(drawer.getByRole('term').filter({ hasText: 'Response received' })).toBeVisible();
  await expect(drawer.getByRole('definition').filter({ hasText: 'Not yet' })).toHaveCount(2);

  await drawer.getByRole('button', { name: 'KSD received' }).click();
  await drawer.getByRole('button', { name: 'Resolved' }).click();
  await expect(drawer.getByRole('definition').filter({ hasText: 'Not yet' })).toHaveCount(0);
});

test('a contact’s fields and a thread’s subject stop at the length the server keeps', async ({ page }) => {
  await page.goto('/work/correspondence');
  await page.getByRole('button', { name: 'New thread' }).first().click();
  const compose = page.getByRole('dialog', { name: 'New thread' });
  await expect(compose.getByLabel('Subject')).toHaveAttribute('maxlength', '500');
  await compose.getByRole('button', { name: 'Cancel' }).click();

  const name = unique('Dana Rowe ');
  await page.goto('/work/correspondence?mail=contacts');
  await page.getByRole('button', { name: 'New contact' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await dialog.getByLabel('Name').fill(name);
  for (const [label, max] of [['Name', '200'], ['Email', '255'], ['Organization', '200'], ['Role', '120'], ['Notes', '4000']]) {
    await expect(dialog.getByLabel(label), label).toHaveAttribute('maxlength', max);
  }
  const phone = dialog.getByLabel('Phone');
  await phone.pressSequentially('5'.repeat(65));
  await expect(phone).toHaveValue('5'.repeat(60));
  await dialog.getByRole('button', { name: 'Save contact' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(name)).toBeVisible();
});

test('contacts that could not load say so and can be tried again, on their tab and in a new thread', async ({ page }) => {
  const name = unique('Dana Rowe ');
  const made = await page.request.post('/api/correspondence/contacts', { headers: { 'x-vantage-client': '1' }, data: { name, visibility: 'private' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  let failing = true;
  await page.route('**/api/correspondence/contacts', (route) => (failing && route.request().method() === 'GET' ? route.fulfill({ status: 503, json: { error: 'The server is busy.' } }) : route.continue()));
  await page.goto('/work/correspondence?mail=contacts');
  await expect(page.getByText('Contacts could not load')).toBeVisible();
  await expect(page.getByText('No contacts yet')).toHaveCount(0);

  await page.getByRole('button', { name: 'New thread' }).click();
  const compose = page.getByRole('dialog', { name: 'New thread' });
  await expect(compose.getByText('Your contacts could not load')).toBeVisible();
  failing = false;
  await compose.getByRole('button', { name: 'Try again' }).click();
  await expect(compose.getByText('Your contacts could not load')).toHaveCount(0);
  await compose.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText(name)).toBeVisible();

  // Contacts already on screen stay when only a later read fails.
  failing = true;
  const again = page.waitForResponse((r) => r.url().includes('/api/correspondence/contacts') && r.request().method() === 'GET' && r.status() === 503);
  await page.getByRole('button', { name: 'New contact' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await dialog.getByLabel('Name').fill(unique('Avery Rowe '));
  await dialog.getByRole('button', { name: 'Save contact' }).click();
  await expect(dialog).toBeHidden();
  await again;
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByText('Contacts could not load')).toHaveCount(0);
});

test('contacts that could not load are tried again from their own tab', async ({ page }) => {
  const name = unique('Avery Rowe ');
  expect((await page.request.post('/api/correspondence/contacts', { headers: { 'x-vantage-client': '1' }, data: { name, visibility: 'private' } })).ok()).toBeTruthy();
  await page.route('**/api/correspondence/contacts', (route) => route.fulfill({ status: 500, json: { error: 'The server could not answer.' } }));
  await page.goto('/work/correspondence?mail=contacts');
  await expect(page.getByText('Contacts could not load')).toBeVisible();
  await page.unroute('**/api/correspondence/contacts');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(name)).toBeVisible();
});

test('an imported email is stripped of what could run and of images loaded from elsewhere', async ({ page }) => {
  const subject = unique('Import check ');
  await page.goto('/work/correspondence');
  await page.getByRole('button', { name: 'New thread' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New thread' });
  await dialog.getByLabel('Subject').fill(subject);
  await dialog.getByRole('button', { name: 'Start thread' }).click();

  const drawer = page.getByRole('dialog', { name: subject });
  await drawer.getByRole('button', { name: 'Import .eml' }).click();
  await drawer.locator('input[type=file]').setInputFiles({ name: 'reply.eml', mimeType: 'message/rfc822', buffer: Buffer.from(EML) });

  await expect(drawer.getByText('Pulled the file.')).toBeVisible();
  await expect(drawer.getByText('Images from elsewhere were not loaded.')).toBeVisible();
  await expect(drawer.getByText('Something that could run was removed.')).toBeVisible();
  await expect(drawer.getByText('alert(1)')).toHaveCount(0);

  // The same file again is the same email, not a second one.
  await drawer.locator('input[type=file]').setInputFiles({ name: 'reply.eml', mimeType: 'message/rfc822', buffer: Buffer.from(EML) });
  await expect(page.getByRole('status').filter({ hasText: 'already on this thread' })).toBeVisible();
  await expect(drawer.getByText('Pulled the file.')).toHaveCount(1);
});

test('an imported email whose words cannot be read says why, and one with no words says that', async ({ page }) => {
  const subject = unique('Sealed mail ');
  await page.goto('/work/correspondence');
  await page.getByRole('button', { name: 'New thread' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New thread' });
  await dialog.getByLabel('Subject').fill(subject);
  await dialog.getByRole('button', { name: 'Start thread' }).click();
  const drawer = page.getByRole('dialog', { name: subject });
  await drawer.getByRole('button', { name: 'Import .eml' }).click();
  const mail = (id: string, lines: string[]) => ({
    name: `${id}.eml`, mimeType: 'message/rfc822',
    buffer: Buffer.from([`Message-ID: <${unique(id)}@example.mil>`, 'From: Pat Reyes <pat.reyes@example.mil>', `Subject: ${id}`, 'MIME-Version: 1.0', ...lines].join('\r\n')),
  });
  await drawer.locator('input[type=file]').setInputFiles(mail('sealed', [
    'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"', 'Content-Disposition: attachment; filename="smime.p7m"', 'Content-Transfer-Encoding: base64', '', 'AAAA',
  ]));
  const sealed = drawer.getByRole('listitem').filter({ hasText: 'smime.p7m' });
  await expect(sealed).toContainText('This message is encrypted, or signed as one piece, so its words cannot be shown here. Read it in your mail program.');

  await drawer.locator('input[type=file]').setInputFiles(mail('file only', ['Content-Type: application/pdf; name="report.pdf"', 'Content-Transfer-Encoding: base64', '', 'AAAA']));
  const fileOnly = drawer.getByRole('listitem').filter({ hasText: 'report.pdf' });
  await expect(fileOnly).toContainText('This message has no text.');
  await expect(fileOnly).not.toContainText('encrypted');
});

test('a mailbox is named with its cloud, and nothing is read until it is authorized', async ({ page }) => {
  await page.goto('/work/correspondence?mail=mailboxes');
  await page.getByLabel('Mailbox address').fill(unique('G-8 inbox '));
  await page.getByRole('button', { name: 'Add mailbox' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Nothing is read until it is authorized' })).toBeVisible();

  await page.getByRole('button', { name: 'What it would ask for' }).first().click();
  await expect(page.getByText('https://login.microsoftonline.us/organizations/oauth2/v2.0/authorize')).toBeVisible();
  await expect(page.getByText('https://graph.microsoft.us/v1.0/me/messages/delta')).toBeVisible();
  await expect(page.getByText('https://graph.microsoft.us/Mail.Read', { exact: false })).toBeVisible();
});

test('a mailbox whose last sync failed offers another sync and a disconnect, not a new sign-in', async ({ page }) => {
  const label = unique('G-8 inbox ');
  const made = await page.request.post('/api/correspondence/connectors', { headers: { 'x-vantage-client': '1' }, data: { cloud: 'usgov', account_label: label } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  // No mailbox can be signed in to from this suite, so the state a failed sync leaves is put into the answer.
  await page.route('**/api/correspondence/connectors', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.availability = { available: true, reason: null };
    for (const c of body.connectors) if (c.id === id) Object.assign(c, { status: 'error', last_error: 'Microsoft Graph answered 503.' });
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/work/correspondence?mail=mailboxes');
  const row = page.getByRole('listitem').filter({ hasText: label });
  await expect(row.getByText('Sync failed')).toBeVisible();
  await expect(row.getByText('Microsoft Graph answered 503.')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Sync now' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Authorize at Microsoft' })).toHaveCount(0);
});

test('the list says how many threads it shows of how many, and Show more brings in the next page', async ({ page }) => {
  // One page and a little more, private, under a subject only this run uses, so the search holds exactly these.
  const tag = unique('Paged batch ');
  for (let i = 0; i < 52; i++) {
    const res = await page.request.post('/api/correspondence/threads', { headers: { 'x-vantage-client': '1' }, data: { subject: `${tag} ${String(i).padStart(2, '0')}`, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/work/correspondence');
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(tag);
  const status = page.getByRole('status').filter({ hasText: /^Showing/ });
  const rows = page.getByRole('button', { name: new RegExp(tag) });
  await expect(status).toHaveText('Showing 50 of 52, earliest follow-up first.');
  await expect(rows).toHaveCount(50);

  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(status).toHaveText('Showing 52 of 52, earliest follow-up first.');
  await expect(rows).toHaveCount(52);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  // Focus goes to the first of the new rows, so the reader carries on from where they were.
  await expect(page.locator(':focus')).toContainText(tag);

  // They are all the reader's own: asking for only theirs still finds every one, counted by the server.
  const mine = page.getByRole('button', { name: 'Mine', exact: true });
  await mine.click();
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toHaveText('Showing 50 of 52, earliest follow-up first.');
});

test('a search is asked once typing pauses, with the last list on screen meanwhile, and says when nothing matches', async ({ page }) => {
  const tag = unique('Quarterly ');
  const target = `Obligation ${unique('')}`;
  for (const subject of [target, ...Array.from({ length: 51 }, (_, i) => `${tag} ${String(i).padStart(2, '0')}`)]) {
    const res = await page.request.post('/api/correspondence/threads', { headers: { 'x-vantage-client': '1' }, data: { subject, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  // Each search the page sends, held until the test lets it through, so what is on screen meanwhile can be read.
  const asked: string[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === '/api/correspondence/threads' && url.searchParams.has('q'), async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('q')!);
    await held;
    await route.continue();
  });
  await page.goto('/work/correspondence');
  const rows = page.locator('[id^="thread-row-"]');
  const more = page.getByRole('button', { name: 'Show more' });
  await expect(rows).toHaveCount(50);
  await expect(more).toBeEnabled();

  const box = page.getByRole('textbox', { name: 'Search', exact: true });
  await box.pressSequentially(target, { delay: 20 });
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(rows, 'the last list stays while the search is read').toHaveCount(50);
  await expect(more, 'which has no next page to offer for the new search').toBeDisabled();
  release();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(target);
  expect(asked, 'one search, for the whole subject').toEqual([target]);

  // Nothing found is not nothing there: it offers the way back to the list.
  await box.fill(`${target} nowhere`);
  await expect(page.getByText('Nothing matches those filters')).toBeVisible();
  await expect(page.getByText('No correspondence yet')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(box).toHaveValue('');
  await expect(rows).toHaveCount(50);
});

test('words typed on one thread stay with it, and another thread opens with an empty box', async ({ page }) => {
  const first = unique('Vendor call notes ');
  const second = unique('ULO follow-up ');
  const firstId = await startThread(page, first);
  const secondId = await startThread(page, second);
  await page.goto('/work/correspondence');
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(first);
  await page.getByRole('button', { name: new RegExp(first) }).click();
  const drawer = page.getByRole('dialog', { name: first });
  await drawer.getByPlaceholder(WHAT_YOU_WROTE).fill('Vendor says the invoice is disputed');
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  // Closed by mistake, the same thread still holds what was being written.
  await page.getByRole('button', { name: new RegExp(first) }).click();
  await expect(drawer.getByPlaceholder(WHAT_YOU_WROTE)).toHaveValue('Vendor says the invoice is disputed');
  // A draft made from them belongs to this thread as well.
  await drawer.getByRole('button', { name: 'Draft this email' }).click();
  await expect(drawer.getByRole('button', { name: 'Use this draft' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(second);
  await page.getByRole('button', { name: new RegExp(second) }).click();
  const other = page.getByRole('dialog', { name: second });
  const box = other.getByPlaceholder(WHAT_YOU_WROTE);
  await expect(box).toBeVisible();
  await expect(box).toHaveValue('');
  await expect(other.getByRole('button', { name: 'Use this draft' }), 'the other thread’s draft is not offered here').toHaveCount(0);
  await expect(other.getByText(/^Drafted with/)).toHaveCount(0);
  await box.fill('Asked for the receiving report');
  await other.getByRole('button', { name: 'Record message' }).click();
  await expect(other.getByRole('listitem').filter({ hasText: 'Asked for the receiving report' })).toHaveCount(1);

  const words = async (id: string) => (await (await page.request.get(`/api/correspondence/threads/${id}`)).json()).messages.map((m: { body_text: string }) => m.body_text);
  expect(await words(secondId)).toEqual(['Asked for the receiving report']);
  expect(await words(firstId)).toEqual([]);

  // Back on the first thread, what was being written there is still in its box, and what was recorded on the other is not.
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(first);
  await page.getByRole('button', { name: new RegExp(first) }).click();
  await expect(drawer.getByPlaceholder(WHAT_YOU_WROTE)).toHaveValue('Vendor says the invoice is disputed');
});

test('a thread that cannot be read says why, and one that failed to load can be tried again', async ({ page }) => {
  const subject = unique('Closed file ');
  const id = await startThread(page, subject);
  let answer = { status: 403, error: 'That correspondence is not yours to read.' };
  await page.route(`**/api/correspondence/threads/${id}`, (route) => route.fulfill({ status: answer.status, json: { error: answer.error } }));
  await page.goto(`/work/correspondence?thread=${id}`);
  const drawer = page.getByRole('dialog', { name: 'Thread' });
  await expect(drawer.getByText('That correspondence is not yours to read.')).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Try again' }), 'asking again would be refused again').toHaveCount(0);

  answer = { status: 500, error: 'Something went wrong.' };
  await page.reload();
  await expect(drawer.getByText('This thread could not load')).toBeVisible();
  await page.unroute(`**/api/correspondence/threads/${id}`);
  await drawer.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('dialog', { name: subject }).getByText('Written, not sent.')).toBeVisible();
});

test('a thread offers only the moves it can make, and only to someone who may change it', async ({ page, browser }) => {
  const subject = unique('Receiving report ');
  const id = await startThread(page, subject, 'unit');
  const H = { 'x-vantage-client': '1' };
  const title = unique('Synthetic linked work ');
  // Linked work is named only to someone who could open it, so the linked piece is shared with the unit.
  const context = await browser.newContext();
  const member = await context.newPage();
  await registerAs(member, unique('reyes'));
  await joinUnit(page.request, member.request);
  const work = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', visibility: 'unit', title } });
  expect(work.ok(), await work.text()).toBeTruthy();
  const linked = await page.request.post(`/api/correspondence/threads/${id}/links`, { headers: H, data: { work_item_id: (await work.json()).id } });
  expect(linked.ok(), await linked.text()).toBeTruthy();
  await page.goto(`/work/correspondence?thread=${id}`);
  const drawer = page.getByRole('dialog', { name: subject });
  const move = (name: string) => drawer.getByRole('button', { name, exact: true });
  await expect(move('Sent')).toBeVisible();
  await expect(move('Resolved')).toBeVisible();
  for (const refused of ['Draft', 'Awaiting reply', 'Response received', 'KSD received']) await expect(move(refused), refused).toHaveCount(0);
  await expect(move('Unlink')).toBeVisible();
  await move('Resolved').click();
  await expect(move('Awaiting reply')).toBeVisible();
  for (const refused of ['Draft', 'Sent', 'Response received', 'KSD received', 'Resolved']) await expect(move(refused), refused).toHaveCount(0);

  // The member reads the shared thread, and is not offered what the server would refuse them.
  await member.goto(`/work/correspondence?thread=${id}`);
  const theirs = member.getByRole('dialog', { name: subject });
  await expect(theirs.getByText('The matter is closed.')).toBeVisible();
  await expect(theirs.getByText('Nothing on this thread yet.')).toBeVisible();
  await expect(theirs.getByText(title)).toBeVisible();
  for (const name of ['Awaiting reply', 'Import .eml', 'Record message', 'Unlink']) await expect(theirs.getByRole('button', { name }), name).toHaveCount(0);
  await expect(theirs.getByPlaceholder(WHAT_YOU_WROTE)).toHaveCount(0);
  await context.close();
});

test('a thread opens from the document it is linked to, and the document from the thread', async ({ page }) => {
  const H = { 'x-vantage-client': '1' };
  const subject = unique('Missing receiving report ');
  const reference = unique('LINK-');
  const thread = await startThread(page, subject);
  const work = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic linked document', reference } });
  expect(work.ok(), await work.text()).toBeTruthy();
  const { id } = await work.json();
  const linked = await page.request.post(`/api/correspondence/threads/${thread}/links`, { headers: H, data: { work_item_id: id } });
  expect(linked.ok(), await linked.text()).toBeTruthy();
  const document = page.getByRole('heading', { level: 1, name: 'Synthetic linked document' });
  const drawer = page.getByRole('dialog', { name: subject });

  await page.goto(`/work/items/${id}`);
  await page.getByRole('link', { name: subject }).click();
  await expect(drawer.getByText('Written, not sent.')).toBeVisible();
  await drawer.getByRole('link', { name: reference }).click();
  await expect(document).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await page.goBack();
  await expect(drawer, 'Back returns to the thread').toBeVisible();
  await page.goBack();
  await expect(document, 'and then to the document').toBeVisible();

  // Where Correspondence is not offered, the subject is still named, and leads nowhere.
  try {
    const off = await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: ['correspondence'] } });
    expect(off.ok(), await off.text()).toBeTruthy();
    await page.reload();
    await expect(page.getByText(subject)).toBeVisible();
    await expect(page.getByRole('link', { name: subject })).toHaveCount(0);
  } finally {
    await page.request.put('/api/platform/runtime', { headers: H, data: { modulesOff: [] } });
  }
});
