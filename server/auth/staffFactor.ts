import type { AppContext } from '../context.ts';
import { forbidden } from '../lib/errors.ts';

/**
 * Vantage staff (anyone holding a platform role) sign in with a second factor (VANTAGE-SEC-002). A platform role is
 * granted only to an account that has one, but that alone was not enough: the factor could be turned off afterwards,
 * a passkey-only account could still sign in with its password, and an owner named in configuration never had to have
 * one. These checks close those paths. `VANTAGE_STAFF_SECOND_FACTOR=false` turns them off, for recovery only.
 */

export function isStaff(ctx: AppContext, userId: string): boolean {
  return Boolean(ctx.db.prepare('SELECT 1 FROM platform_roles WHERE user_id = ? LIMIT 1').get(userId));
}

function factors(ctx: AppContext, userId: string): { totp: boolean; passkeys: number } {
  const row = ctx.db.prepare('SELECT totp_enabled FROM users WHERE id = ?').get(userId) as { totp_enabled: number } | undefined;
  const passkeys = (ctx.db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').get(userId) as { n: number }).n;
  return { totp: Boolean(row?.totp_enabled), passkeys };
}

/**
 * Called as a session is about to open. A sign-in proved by a password alone is refused for staff. The first owner's
 * own setup, and a temporary password from recovery, are the exceptions: each is followed by adding a factor.
 */
export function assertStaffSignInFactor(ctx: AppContext, userId: string, method: string, action: string) {
  if (!ctx.config.security.staffSecondFactor) return;
  if (method !== 'password' || action === 'setup') return;
  if (!isStaff(ctx, userId)) return;
  const { totp, passkeys } = factors(ctx, userId);
  // Recovery (scripts/recover-operator.ts, or support's Reset 2FA then Temp password) leaves no factor and a temporary
  // password that must be changed. That one sign-in is let through, like setup, so the person can change it and add a
  // factor; the next password-only sign-in is refused again.
  const temporary = (ctx.db.prepare('SELECT must_change_password FROM users WHERE id = ?').get(userId) as { must_change_password: number } | undefined)?.must_change_password;
  if (temporary && !totp && passkeys === 0) return;
  if (passkeys > 0) throw forbidden('Vantage staff sign in with their passkey. Use "Sign in with a passkey" instead of your password.', 'second_factor_required');
  throw forbidden('Vantage staff need a second factor to sign in, and this account has none. Another Lead Vantage Administrator can remove your staff role, or the service operator can recover the account on the server.', 'second_factor_required');
}

/** Called before a second factor is removed: staff keep at least one. */
export function assertMayRemoveFactor(ctx: AppContext, userId: string, removing: 'totp' | 'passkey') {
  if (!ctx.config.security.staffSecondFactor) return;
  if (!isStaff(ctx, userId)) return;
  const { totp, passkeys } = factors(ctx, userId);
  const left = (removing === 'totp' ? 0 : Number(totp)) + (removing === 'passkey' ? Math.max(0, passkeys - 1) : passkeys);
  if (left < 1) throw forbidden('Vantage staff keep at least one second factor. Add another before removing this one.', 'second_factor_required');
}

/** Staff accounts that could not sign in by password today: reported at start-up so nobody is surprised by a lockout. */
export function staffWithoutFactor(ctx: AppContext): string[] {
  return (ctx.db.prepare(`SELECT DISTINCT u.username FROM platform_roles p JOIN users u ON u.id = p.user_id
    WHERE u.active = 1 AND u.totp_enabled = 0 AND NOT EXISTS (SELECT 1 FROM passkeys k WHERE k.user_id = u.id) ORDER BY u.username`)
    .all() as Array<{ username: string }>).map((r) => r.username);
}
