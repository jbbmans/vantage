import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { confirmSudoIfAsked, ensureSetup, loginAs, OPERATOR, PASSWORD } from './fixtures';

const H = { 'content-type': 'application/json', 'x-vantage-client': '1' };

test('a task opens onto its own page and carries a conversation', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);

  await page.goto('/work/tasks');
  await page.getByRole('button', { name: 'New task' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.waitFor();
  const title = `Reconcile the October sheet ${Date.now()}`;
  await dialog.getByLabel(/title/i).first().fill(title);
  // A new task's form also has Save draft (ADR-0030), which keeps it to its author instead of adding it.
  await dialog.getByRole('button', { name: 'Add task', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  await page.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(/\/records\/tasks\/[^/]+$/);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Discussion' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Files' })).toBeVisible();

  const remark = 'Starting on the first hundred rows.';
  await page.getByLabel('Write a remark').fill(remark);
  await page.getByRole('button', { name: 'Post' }).click();
  await expect(page.getByText(remark)).toBeVisible();

  // It is on the server, not in the page: a reload still shows it.
  await page.reload();
  await expect(page.getByText(remark)).toBeVisible();
});

test('a remark being edited keeps its changed words over a look at another page, and lets them go once cancelled or saved', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/records/tasks', { headers: H, data: { title: `Synthetic remark task ${Date.now()}` } });
  expect(made.status()).toBe(201);
  const { id } = await made.json();
  expect((await page.request.post(`/api/records/tasks/${id}/comments`, { headers: H, data: { body: 'First count is 40.' } })).status()).toBe(201);
  await page.goto(`/records/tasks/${id}`);
  const edit = page.getByRole('button', { name: 'Edit your comment' });
  const words = page.getByLabel('Edit your remark');
  const remark = page.getByRole('listitem').filter({ has: words });
  const lookAway = async () => {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Discussion' })).toBeVisible();
  };
  // Opened and left as it stood, there is nothing to keep.
  await edit.click();
  await expect(words).toBeFocused();
  await lookAway();
  await expect(page.getByText('First count is 40.')).toBeVisible();
  await expect(words).toHaveCount(0);

  await edit.click();
  await words.fill('First count is 42.');
  await lookAway();
  await expect(words).toHaveValue('First count is 42.');
  // Coming back does not move the keyboard into it: the page opens as any other does.
  await expect(words).not.toBeFocused();
  await remark.getByRole('button', { name: 'Cancel' }).click();
  await lookAway();
  await expect(page.getByText('First count is 40.')).toBeVisible();
  await expect(words).toHaveCount(0);

  await edit.click();
  await words.fill('First count is 42.');
  await remark.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('First count is 42.')).toBeVisible();
  await lookAway();
  await expect(page.getByText('First count is 42.')).toBeVisible();
  await expect(words).toHaveCount(0);
});

test('a conversation is refused to somebody who cannot read the record itself', async ({ page, browser, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);

  const made = await page.request.post('/api/records/tasks', {
    headers: H,
    data: { title: 'Private tasking', visibility: 'private' },
  });
  expect(made.status()).toBe(201);
  const task = await made.json();
  expect((await page.request.post(`/api/records/tasks/${task.id}/comments`, {
    headers: H, data: { body: 'A private note.' },
  })).status()).toBe(201);

  const stranger = await browser.newContext();
  const username = `peer${Date.now()}`;
  await stranger.request.post('/api/auth/register', {
    headers: H,
    data: { username, password: PASSWORD, first_name: 'Peer', last_name: 'Tester', rank_id: 'Sgt' },
  });
  const denied = await stranger.request.get(`/api/records/tasks/${task.id}/comments`);
  expect(denied.status()).toBe(403);
  const refusedPost = await stranger.request.post(`/api/records/tasks/${task.id}/comments`, { headers: H, data: { body: 'let me in' } });
  expect(refusedPost.status()).toBe(403);
  await stranger.close();
});

test('a project page holds typed work and says where each row came from', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);

  const name = `October reconciliation ${Date.now()}`;
  const made = await page.request.post('/api/records/projects', { headers: H, data: { name, visibility: 'unit', unit_id: 'G8' } });
  expect(made.status()).toBe(201);
  const project = await made.json();

  await page.goto(`/records/projects/${project.id}`);
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Work under this project' })).toBeVisible();

  // Scoped to the work panel: the files panel has an Add button of its own.
  const work = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Work under this project' }) });

  await work.getByRole('button', { name: 'Add' }).click();
  await work.getByLabel('What needs doing?').fill('Ring the comptroller about the mismatch');
  await work.getByRole('button', { name: 'Add', exact: true }).click();

  await expect(work.getByText('Ring the comptroller about the mismatch')).toBeVisible();
  await expect(work.getByText('Typed in').first()).toBeVisible();

  await page.reload();
  await expect(page.getByText('Ring the comptroller about the mismatch')).toBeVisible();
});

test('someone who signs in with a card is named in a comment by name, and nobody is shown the card’s number', async ({ page, browser, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // An account made from a card is `edipi-` and its number. Nobody chooses such a name when registering, so this one
  // comes in on a list, with a password of its own from the first sign-in.
  const number = String(Date.now()).slice(-10);
  const last = `Dyke${number.replace(/\d/g, (d) => 'abcdefghij'[Number(d)])}`;
  const theirs = await browser.newContext();
  const sam = await theirs.newPage();
  const { orgs } = await (await page.request.get('/api/me')).json();
  const list = await page.request.post(`/api/orgs/${orgs[0].id}/accounts/import?apply=1`, {
    headers: { ...H, 'content-type': 'text/csv', 'x-vantage-filename': 'roster.csv' },
    data: `Rank,First Name,Last Name,Username,Password\nSSgt,Sam,Van ${last},edipi-${number},${PASSWORD}-first`,
  });
  expect(list.ok(), await list.text()).toBeTruthy();
  const signedIn = await sam.request.post('/api/auth/login', { headers: H, data: { username: `edipi-${number}`, password: `${PASSWORD}-first` } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  expect((await sam.request.post('/api/me/password', { headers: H, data: { current_password: `${PASSWORD}-first`, new_password: PASSWORD } })).ok()).toBeTruthy();
  const assignee = (await (await sam.request.get('/api/me')).json()).user.id as string;
  const made = await page.request.post('/api/records/tasks', { headers: H, data: { title: `Synthetic tasking ${last}`, visibility: 'unit', unit_id: 'G8', assignee_id: assignee } });
  expect(made.status()).toBe(201);

  await page.goto(`/records/tasks/${(await made.json()).id}`);
  await page.getByRole('button', { name: 'Name someone' }).click();
  await page.getByRole('combobox', { name: 'Name someone' }).fill(`sam van ${last}`);
  const found = page.getByRole('option', { name: new RegExp(`Sam Van ${last}`) });
  await expect(found).toHaveText(new RegExp(`@SamVan${last}$`));
  await found.click();
  await expect(page.getByLabel('Write a remark')).toHaveValue(`@SamVan${last} `);
  await page.getByLabel('Write a remark').pressSequentially('please look.');
  await page.getByRole('button', { name: 'Post' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: `@SamVan${last} please look.` })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: `Sam Van ${last}` })).toContainText('told');
  await expect(page.locator('body')).not.toContainText(number);

  // Nor is it printed on their own pages, which show no more than its last four digits.
  await sam.goto('/notifications');
  await expect(sam.getByText(/mentioned you/).first()).toBeVisible();
  await sam.goto('/settings');
  await expect(sam.getByText(`Sam Van ${last} · Staff Sergeant`)).toBeVisible();
  await expect(sam.locator('body')).not.toContainText(number);

  // An export made before Vantage left the number out still holds it, in its name too: what it is an export of is said by name.
  const own = await (await sam.request.get('/api/me/export?format=json')).json();
  own.profile.username = `edipi-${number}`;
  await sam.goto('/settings?tab=data');
  await sam.getByRole('button', { name: 'Import records', exact: true }).click();
  const imports = sam.getByRole('dialog', { name: 'Import records' });
  await imports.getByLabel('Choose a file to import').setInputFiles({ name: `vantage-edipi-${number}-2026-11-02.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(own)) });
  await expect(imports.getByText(/^Vantage export .*exported/)).toContainText(` by Sam Van ${last}`);
  await expect(imports).not.toContainText(number);
  await expect(imports.getByText('vantage-2026-11-02.json', { exact: true })).toBeVisible();
  await imports.getByRole('button', { name: 'Cancel' }).click();

  // Nor does the list of what they imported say it, or the entry that came in with it.
  const taken = await sam.request.post('/api/me/imports', { headers: { ...H, 'content-type': 'text/csv', 'x-filename': `vantage-edipi-${number}-activities-2026-11-02.csv` }, data: 'Title,Date\nSynthetic entry from a file,2026-11-01\n' });
  expect((await sam.request.post(`/api/me/imports/${(await taken.json()).id}/commit`, { headers: H, data: {} })).ok()).toBeTruthy();
  await sam.goto('/settings?tab=data');
  await expect(sam.getByText('vantage-activities-2026-11-02.csv', { exact: true })).toBeVisible();
  await expect(sam.locator('body')).not.toContainText(number);
  const [entry] = await (await sam.request.get('/api/records/activities')).json() as Array<{ id: string }>;
  await sam.goto(`/records/${entry.id}`);
  await expect(sam.getByText(/ from vantage-activities-2026-11-02\.csv$/)).toBeVisible();

  // Nor is the number written at the head of the recovery codes they save.
  await sam.route('**/api/me/mfa/totp/start', (route) => route.fulfill({ json: { secret: 'SYNTHETICSECRET', otpauth: '', qr: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' } }));
  await sam.route('**/api/me/mfa/totp/confirm', (route) => route.fulfill({ json: { ok: true, recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] } }));
  await sam.goto('/settings?tab=security');
  await sam.getByRole('button', { name: 'Set up' }).click();
  await confirmSudoIfAsked(sam);
  await sam.getByLabel('Code from the app').fill('123456');
  await sam.getByRole('button', { name: 'Turn on' }).click();
  const saved = sam.waitForEvent('download');
  await sam.getByRole('button', { name: 'Download' }).click();
  expect(readFileSync((await (await saved).path())!, 'utf8')).toBe(`Vantage recovery codes for Sam Van ${last}\n\naaaa-bbbb\ncccc-dddd\n`);
  await theirs.close();
});
