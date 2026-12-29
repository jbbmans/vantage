import { test, expect } from '@playwright/test';
import { ensureSetup, joinUnit, loginAs, OPERATOR, PASSWORD, registerAs } from './fixtures';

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
  // An account made from a card is `edipi-` and its number, as a card's first sign-in makes it.
  const number = String(Date.now()).slice(-10);
  const last = `Dyke${number.replace(/\d/g, (d) => 'abcdefghij'[Number(d)])}`;
  const theirs = await browser.newContext();
  const sam = await theirs.newPage();
  await registerAs(sam, `edipi-${number}`, { first_name: 'Sam', last_name: `Van ${last}`, rank_id: 'SSgt' });
  await joinUnit(page.request, sam.request);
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
  await theirs.close();
});
