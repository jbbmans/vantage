import { test, expect, type Page } from '@playwright/test';
import { ensureSetup } from './fixtures';

test.beforeEach(async ({ request }) => { await ensureSetup(request); });

/** The test server has no card reader, so the instance's answers are stood in for; the page's behaviour is what is under test. */
async function asInstance(page: Page, cac: { enabled: boolean; exclusive: boolean }) {
  await page.route('**/api/auth/setup', async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, cac, selfRegistration: real.selfRegistration && !cac.exclusive } });
  });
  await page.route('**/api/auth/cac', (route) => route.fulfill({ status: 401, json: { error: 'No card was presented. Check the card is in the reader, then try again.', code: 'cac_no_certificate' } }));
}

test('a CAC-only instance offers the card, not a password form that would always be refused', async ({ page }) => {
  await asInstance(page, { enabled: true, exclusive: true });
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in with your CAC' })).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Forgot your password?' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in with your CAC' }).click();
  await expect(page.getByRole('alert')).toContainText('No card was presented');
});

test('where a card is one way in, it sits beside the password and the passkey', async ({ page }) => {
  await asInstance(page, { enabled: true, exclusive: false });
  await page.goto('/login');
  await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with your CAC' })).toBeVisible();
});

test('a spent password link on a CAC-only instance sends the reader to the sign-in there is, not to a link the page does not have', async ({ page }) => {
  await asInstance(page, { enabled: true, exclusive: true });
  await page.goto('/reset?token=spent-already');
  const notice = page.locator('.auth-notice').filter({ hasText: 'This link is invalid, has expired, or was already used.' });
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText('Forgot your password?');
  await expect(notice).toContainText('choose “Back to sign in”');
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with your CAC' })).toBeVisible();
});

test('a spent password link where passwords are used still names the way to a new one', async ({ page }) => {
  await asInstance(page, { enabled: true, exclusive: false });
  await page.goto('/reset?token=spent-already');
  await expect(page.getByText('Request a new one with “Forgot your password?”')).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('button', { name: 'Forgot your password?' })).toBeVisible();
});

test('a password link that still works offers no password form where the server would refuse it', async ({ page }) => {
  await asInstance(page, { enabled: true, exclusive: true });
  await page.route('**/api/auth/reset?token=*', (route) => route.fulfill({ json: { valid: true, email: 'a***@example.mil', purpose: 'sign_in', username: 'avery.stone', expiresAt: new Date(Date.now() + 3_600_000).toISOString() } }));
  await page.goto('/reset?token=sample-token');
  await expect(page.getByText('Passwords are off here: choose “Back to sign in” for the way to sign in.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set password and sign in' })).toHaveCount(0);
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Choose a password to finish')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with your CAC' })).toBeVisible();
});

test('what the service cannot take as a username is said at its field, which takes the focus', async ({ page }) => {
  await asInstance(page, { enabled: false, exclusive: false });
  await page.goto('/login');
  const username = page.getByRole('textbox', { name: 'Username' });
  await username.fill('avery.stone.fiscal.section@instance.example');
  await page.getByLabel('Password', { exact: true }).fill('not-the-password-1');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(username).toHaveAccessibleDescription('A username is 40 characters or fewer. Sign in with your username, not your email address.');
  await expect(username).toHaveAttribute('aria-invalid', 'true');
  await expect(username).toBeFocused();
  await username.fill('avery.stone');
  await expect(username).not.toHaveAttribute('aria-invalid');

  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  const asked = page.getByRole('textbox', { name: 'Username or email' });
  await asked.fill('a'.repeat(255));
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(asked).toHaveAccessibleDescription('A username or email is 254 characters or fewer.');
  await expect(asked).toBeFocused();
});

test('agreeing to the notice moves the focus to the form behind it', async ({ page }) => {
  await page.route('**/api/auth/setup', async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, selfRegistration: true, consent: 'A sample notice for a test. You agree to it by going on.' } });
  });
  await page.goto('/register');
  await page.getByRole('button', { name: 'I agree' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'First name' })).toBeFocused();
  // Where a field of the form takes the focus by itself, it keeps it.
  await page.goto('/login');
  await page.getByRole('button', { name: 'I agree' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Username' })).toBeFocused();
});
