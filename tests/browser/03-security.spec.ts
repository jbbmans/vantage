import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, logout, registerAs, unique, confirmSudoIfAsked, PASSWORD } from './fixtures';
import { totpCode } from '../../server/auth/totp.ts';

const code = (secret: string) => totpCode(secret, Math.floor(Date.now() / 1000 / 30));
const nextCode = (secret: string) => totpCode(secret, Math.floor(Date.now() / 1000 / 30) + 1);

test('authenticator enrolment adds a second step to sign-in and recovery codes work once', async ({ page, request }) => {
  await ensureSetup(request);
  const username = unique('mfa');
  await registerAs(page, username);
  await page.goto('/settings?tab=security');
  await expect(page.getByText('You get eight recovery codes')).toBeVisible();
  await page.getByRole('button', { name: 'Set up' }).click();
  await confirmSudoIfAsked(page);
  const dialog = page.getByRole('dialog', { name: 'Set up your authenticator' });
  await expect(dialog).toBeVisible();
  const secret = (await dialog.locator('code').textContent())!.trim();
  await dialog.getByLabel('Code from the app').fill(code(secret));
  await dialog.getByRole('button', { name: 'Turn on' }).click();
  const codesDialog = page.getByRole('dialog', { name: 'Recovery codes' });
  await expect(codesDialog).toBeVisible();
  const recovery = await codesDialog.locator('li').allTextContents();
  expect(recovery).toHaveLength(8);
  await codesDialog.getByRole('button', { name: 'I saved them' }).click();
  await expect(page.getByText('On', { exact: true })).toBeVisible();

  await logout(page);
  await page.goto('/login');
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Second step' })).toBeVisible();
  await page.getByLabel('Code').fill('000000');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('alert')).toContainText('not valid');
  await page.getByLabel('Code').fill(recovery[0]);
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();

  await logout(page);
  await page.goto('/login');
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Code').fill(recovery[0]);
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('alert')).toContainText('not valid');
  await page.getByLabel('Code').fill(nextCode(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the second step has a field for a recovery code that asks for letters as well as numbers', async ({ page, request }) => {
    await ensureSetup(request);
    const username = unique('lostphone');
    await registerAs(page, username);
    const post = async (path: string, data: Record<string, unknown> = {}) => {
      const res = await page.request.post(path, { headers: { 'x-vantage-client': '1' }, data });
      expect(res.ok(), await res.text()).toBeTruthy();
      return res.json();
    };
    await post('/api/auth/sudo', { password: PASSWORD });
    const { secret } = await post('/api/me/mfa/totp/start') as { secret: string };
    const { recoveryCodes } = await post('/api/me/mfa/totp/confirm', { code: code(secret) }) as { recoveryCodes: string[] };

    await logout(page);
    await page.goto('/login');
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // The everyday field keeps the number pad and the code the phone offers to fill in.
    const six = page.getByLabel('Code', { exact: true });
    await expect(six).toHaveAttribute('inputmode', 'numeric');
    await expect(six).toHaveAttribute('autocomplete', 'one-time-code');
    await six.fill('000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('alert')).toContainText('not valid');

    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    const recovery = page.getByLabel('Recovery code', { exact: true });
    await expect(recovery).toBeFocused();
    await expect(recovery).toHaveValue('');
    await expect(recovery).toHaveAttribute('inputmode', 'text');
    await expect(recovery).toHaveAttribute('autocapitalize', 'none');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'Use the authenticator app' }).click();
    await expect(six).toBeFocused();
    // A code refused before going back is not waiting in the field at the next sign-in.
    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.keyboard.type('ab12-cd34');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toContainText('not valid');
    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(six).toHaveValue('');
    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.keyboard.type(recoveryCodes[0]);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  });
});

test('a passkey registered in settings signs the user in without a password', async ({ page, request }) => {
  await ensureSetup(request);
  const username = unique('pk');
  await registerAs(page, username);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  await page.goto('/settings?tab=security');
  await page.getByLabel('Passkey name').fill('Virtual authenticator');
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('status').filter({ hasText: 'Passkey added' })).toBeVisible();
  await expect(page.getByText('Virtual authenticator')).toBeVisible();

  await logout(page);
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await page.goto('/settings?tab=security');
  await expect(page.getByText(/used .* ago|used just now/)).toBeVisible();
});

test('changing the password signs out other devices', async ({ browser, page, request }) => {
  await ensureSetup(request);
  const username = unique('pw');
  await registerAs(page, username);
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await loginAs(otherPage, username);
  await page.goto('/settings?tab=security');
  await expect(page.getByText(/This device/)).toBeVisible();
  const next = 'harbor-lantern-quiet-meadow-4410';
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByLabel('New password').fill(next);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Password changed/ })).toBeVisible();
  await otherPage.reload();
  await expect(otherPage.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await other.close();
});
