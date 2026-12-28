import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, registerAs, unique } from './fixtures';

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

/** The signed-in person's instance and account, as a deployment with one way in would answer. */
async function onlyWayIn(page: Page, onlySignIn: 'cac' | 'organization' | null, user: Record<string, unknown> = {}) {
  await page.unroute('**/api/me');
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, user: { ...me.user, ...user }, instance: { ...me.instance, onlySignIn } } });
  });
}

test('Settings offers no password or passkey where only one sign-in is accepted, and says which', async ({ page }) => {
  await registerAs(page, unique('card'));
  const offers = [page.getByRole('button', { name: 'Change password' }), page.getByRole('button', { name: 'Add passkey' })];
  const firstWeek = page.getByRole('region', { name: 'Your first week' });
  const tutorial = page.getByRole('complementary', { name: 'Getting started' });
  const protect = tutorial.getByRole('button', { name: /Protect your sign-in/ });
  for (const [only, says] of [['cac', 'This deployment accepts only the CAC'], ['organization', 'This deployment accepts only your organization’s sign-in']] as const) {
    await onlyWayIn(page, only);
    await page.goto('/settings?tab=security');
    await expect(page.getByText(says)).toBeVisible();
    await expect(page.getByText('This device')).toBeVisible();
    for (const offer of offers) await expect(offer).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Passkeys' })).toHaveCount(0);
    // Nor is anyone sent there for one from Today or the tutorial.
    await page.goto('/');
    await expect(firstWeek).toBeVisible();
    await expect(firstWeek.getByText('Protect your sign-in')).toHaveCount(0);
    await firstWeek.getByRole('button', { name: /^Take the .* tutorial$/ }).click();
    await expect(tutorial).toContainText('Tutorial · step 1 of');
    await expect(protect).toHaveCount(0);
    await tutorial.getByRole('button', { name: 'Close the tutorial' }).click();
  }
  await onlyWayIn(page, null);
  await page.goto('/settings?tab=security');
  for (const offer of offers) await expect(offer).toBeVisible();
  await expect(page.getByText(/This deployment accepts only/)).toHaveCount(0);
  await page.goto('/');
  await expect(firstWeek.getByText('Protect your sign-in')).toBeVisible();
  await firstWeek.getByRole('button', { name: /^Take the .* tutorial$/ }).click();
  await expect(protect).toBeVisible();
});

test('where only one sign-in is accepted, the authenticator app a Vantage staff role needs can still be set up', async ({ page }) => {
  await registerAs(page, unique('staff'));
  await page.route('**/api/me/mfa/totp/start', (route) => route.fulfill({ json: { secret: 'EXAMPLEKEY', otpauth: 'otpauth://totp/example', qr: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' } }));
  for (const only of ['cac', 'organization'] as const) {
    await onlyWayIn(page, only);
    await page.goto('/settings?tab=security');
    await expect(page.getByText('Not used to sign in here. Vantage staff need one.')).toBeVisible();
    await page.getByRole('button', { name: 'Set up', exact: true }).click();
    const setUp = page.getByRole('dialog', { name: 'Set up your authenticator' });
    await expect(setUp).toContainText('EXAMPLEKEY');
    await setUp.getByRole('button', { name: 'Cancel' }).click();
  }
});

test('a passkey and an authenticator app from before a deployment took only the CAC can still be removed', async ({ page }) => {
  await registerAs(page, unique('before'));
  await onlyWayIn(page, 'cac', { totp_enabled: 1, passkeys: 1 });
  await page.route('**/api/me/passkeys', (route) => route.fulfill({ json: { rpId: 'localhost', passkeys: [{ id: 'old', name: 'Office computer', created_at: '2026-01-05T12:00:00.000Z', last_used_at: null, backed_up: 0 }] } }));
  await page.goto('/settings?tab=security');
  await expect(page.getByRole('listitem').filter({ hasText: 'Office computer' }).getByRole('button', { name: 'Remove' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add passkey' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New recovery codes' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Turn off', exact: true }).click();
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).not.toContainText('password only');
});
