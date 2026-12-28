import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR } from './fixtures';

test('email checks retain DNS results while test sends refresh the queue and visible errors', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const records = ['dkim', 'spf', 'dmarc'].map((id) => ({ id, type: 'TXT', host: id, fqdn: `${id}.example.test`, value: 'test-record', why: 'Test record' }));
  const setup = {
    provider: 'direct', from: 'Vantage <no-reply@example.test>', domain: 'example.test', replyTo: null, helo: 'example.test',
    records, path: null, queue: { waiting: 0, oldest: null as string | null },
    recent: [] as Array<{ to_address: string; kind: string; status: string; error: string; created_at: string }>,
  };
  await page.route('**/api/platform/email', (route) => route.fulfill({ json: setup }));
  await page.route('**/api/platform/email/check', (route) => route.fulfill({ json: {
    ...setup, records: records.map((r) => ({ ...r, status: 'ok' })), dnsHost: { name: 'Cloudflare', nameservers: [] },
    path: { checkedAt: new Date().toISOString(), open: false, ip: null, ptr: null, forwardConfirmed: false, server: 'mx.example.test', error: '421 try later' },
  } }));
  let attempts = 0;
  await page.route('**/api/platform/email/test', async (route) => {
    attempts++;
    setup.queue = { waiting: 1, oldest: new Date().toISOString() };
    setup.recent.unshift({ to_address: 'recipient@example.test', kind: 'test', status: attempts === 1 ? 'queued' : 'failed', error: attempts === 1 ? '451 greylisted, try later' : '550 no such user', created_at: new Date().toISOString() });
    await route.fulfill(attempts === 1 ? { json: { ok: true, queued: true } } : { status: 400, json: { error: '550 no such user' } });
  });

  await page.goto('/operator?tab=email');
  await page.getByRole('button', { name: 'Check everything' }).click();
  await expect(page.getByText('SMTP check failed: 421 try later')).toBeVisible();
  await expect(page.getByText('3 of 3 published correctly.')).toBeVisible();
  await page.getByRole('button', { name: 'Send test', exact: true }).click();
  await expect(page.locator('li').filter({ hasText: 'test → recipient@example.test' })).toContainText('queued');
  await expect(page.locator('li').filter({ hasText: 'test → recipient@example.test' })).toContainText('451 greylisted, try later');
  await expect(page.locator('dt').filter({ hasText: 'Waiting to retry' }).locator('+ dd')).toHaveText('1');
  await expect(page.getByText('3 of 3 published correctly.')).toBeVisible();

  await page.getByRole('button', { name: 'Send test', exact: true }).click();
  const recent = page.locator('li').filter({ hasText: 'test → recipient@example.test' });
  await expect(recent).toHaveCount(2);
  await expect(recent.first()).toContainText('failed');
  await expect(recent.first()).toContainText('550 no such user');
});

test('canceling a test email password confirmation does not reopen the dialog', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  let needsSudo = false;
  let settingsReads = 0;
  const sudoRequired = { status: 403, json: { error: 'Confirm your password to continue.', code: 'sudo_required' } };
  await page.route('**/api/platform/email', async (route) => {
    settingsReads++;
    await route.fulfill(needsSudo ? sudoRequired : { json: {
      provider: 'memory', from: 'Vantage <no-reply@example.test>', domain: 'example.test', replyTo: null,
      helo: null, records: [], path: null, queue: { waiting: 0, oldest: null }, recent: [],
    } });
  });
  await page.route('**/api/platform/email/test', (route) => route.fulfill(sudoRequired));
  await page.goto('/operator?tab=email');
  const send = page.getByRole('button', { name: 'Send test', exact: true });
  await expect(send).toBeVisible();
  const readsBeforeCancel = settingsReads;
  needsSudo = true;
  await send.click();
  const dialog = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(send).toBeEnabled();
  await expect(dialog).toHaveCount(0);
  expect(settingsReads).toBe(readsBeforeCancel);
});

test('the password prompt opens empty each time, and only a wrong password leaves what was typed with its error', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.route('**/api/platform/email', (route) => route.fulfill({ json: {
    provider: 'memory', from: 'Vantage <no-reply@example.test>', domain: 'example.test', replyTo: null,
    helo: null, records: [], path: null, queue: { waiting: 0, oldest: null }, recent: [],
  } }));
  await page.route('**/api/platform/email/test', (route) => route.fulfill({ status: 403, json: { error: 'Confirm your password to continue.', code: 'sudo_required' } }));
  let answer: () => void = () => undefined;
  let held = false;
  await page.route('**/api/auth/sudo', async (route) => {
    if (held) await new Promise<void>((resolve) => { answer = resolve; });
    await route.fulfill({ status: 403, json: { error: 'That password is not correct.' } });
  });
  await page.goto('/operator?tab=email');
  const send = page.getByRole('button', { name: 'Send test', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Confirm it is you' });
  const password = dialog.getByLabel('Current password');
  const confirm = dialog.getByRole('button', { name: 'Confirm', exact: true });
  const opensEmpty = async () => {
    await send.click();
    await expect(password).toHaveValue('');
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByText('That password is not correct.')).toHaveCount(0);
  };

  // A wrong password leaves the prompt open, with what was typed and why it was refused.
  await opensEmpty();
  await password.fill('not-the-password');
  await confirm.click();
  await expect(dialog.getByText('That password is not correct.')).toBeVisible();
  await expect(password).toHaveValue('not-the-password');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Canceled while the answer is on its way: the refusal arrives with the prompt closed, and is not there at the next.
  held = true;
  await opensEmpty();
  await password.fill('still-not-it');
  await confirm.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const refused = page.waitForResponse('**/api/auth/sudo');
  answer();
  await refused;
  await opensEmpty();
});
