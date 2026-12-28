import { randomBytes } from 'node:crypto';
import type { AppContext } from '../context.ts';
import { hashPassword } from '../lib/crypto.ts';
import { invalidateUserSessions } from '../auth/sessions.ts';
import { clearFailures } from '../auth/lockout.ts';
import { revokeTokens } from '../auth/tokens.ts';
import { audit } from './audit.ts';
import { isEdipi } from './personnel.ts';

/**
 * Break glass: when no Lead Vantage Administrator can sign in, somebody with a shell on the server makes one again
 * (scripts/recover-operator.ts). It is the one credential change outside the two-person rule for accounts with
 * authority (ADR-0013), because there may be nobody left to approve; holding the server is the control.
 *
 * The way back in is the way this instance signs people in (register: recovery-script-useless-in-exclusive-modes).
 * Where passwords are accepted, a temporary one, with the authenticator, recovery codes and passkeys removed. Where a
 * CAC is the only way in, the account's card: its EDIPI is linked here if it is not already. Where the organization's
 * provider is the only way in, the provider: the account must be one the provider's answer will find. Whichever it is,
 * the account is active again, any lock on it is lifted, its sessions end, and a reset link sent before stops working.
 */

export class RecoveryRefused extends Error {}

export interface Recovery {
  method: 'password' | 'cac' | 'oidc';
  /** Printed once, where passwords are accepted; never stored or logged. */
  password: string | null;
  /** What to tell the person at the keyboard. */
  message: string;
}

async function temporaryPassword(): Promise<{ password: string; hash: string }> {
  const password = `${randomBytes(6).toString('hex')}-${randomBytes(6).toString('hex')}-${randomBytes(3).toString('hex')}`;
  return { password, hash: await hashPassword(password) };
}

export async function recoverOperator(ctx: AppContext, username: string, opts: { edipi?: string | null; email?: string | null } = {}): Promise<Recovery> {
  const user = ctx.db.prepare('SELECT id, username, edipi, email, oidc_subject FROM users WHERE username = ? COLLATE NOCASE').get(username) as
    { id: string; username: string; edipi: string | null; email: string | null; oidc_subject: string | null } | undefined;
  if (!user) throw new RecoveryRefused(`No account named ${username}.`);
  const { cac, oidc } = ctx.config;
  const at = new Date().toISOString();
  const edipi = opts.edipi?.trim() || null;
  const email = opts.email?.trim() || null;
  if (edipi !== null && !isEdipi(edipi)) throw new RecoveryRefused('An EDIPI is exactly ten digits.');
  const taken = (column: 'edipi' | 'email', value: string) => ctx.db.prepare(`SELECT username FROM users WHERE ${column} = ? COLLATE NOCASE AND id <> ?`).get(value, user.id) as { username: string } | undefined;

  const temporary = cac.exclusive || oidc.exclusive ? null : await temporaryPassword();
  // All of it or none: a recovery that fails part way leaves the account as it was, to be run again. The hash is made
  // first, since a transaction here cannot wait.
  return ctx.db.transaction((): Recovery => {
    let recovery: Recovery;
    let detail: string;
    if (cac.exclusive) {
      const card = edipi ?? user.edipi;
      if (!card) throw new RecoveryRefused(`This instance signs in with a CAC only, and ${user.username} has no card linked. Run again with --edipi and the ten digits on the card.`);
      if (edipi && taken('edipi', edipi)) throw new RecoveryRefused(`That EDIPI is already linked to ${taken('edipi', edipi)!.username}.`);
      if (edipi && edipi !== user.edipi) ctx.db.prepare('UPDATE users SET edipi = ?, updated_at = ? WHERE id = ?').run(edipi, at, user.id);
      recovery = { method: 'cac', password: null, message: `Lead Vantage Administrator ${user.username} recovered. This instance signs in with a CAC only: sign in with the card whose EDIPI ends in ${card.slice(-4)}. No password was set.` };
      detail = `shell recovery: card sign-in${edipi && edipi !== user.edipi ? `, EDIPI ending ${edipi.slice(-4)} linked` : ''}`;
    } else if (oidc.exclusive) {
      if (email && taken('email', email)) throw new RecoveryRefused(`That address already belongs to ${taken('email', email)!.username}.`);
      if (edipi && taken('edipi', edipi)) throw new RecoveryRefused(`That EDIPI is already linked to ${taken('edipi', edipi)!.username}.`);
      const findable = Boolean(user.oidc_subject)
        || (oidc.linkBy === 'email' && Boolean(email ?? user.email))
        || (oidc.linkBy === 'edipi' && Boolean(edipi ?? user.edipi));
      if (!findable) {
        const need = oidc.linkBy === 'email' ? 'Run again with --email and the address the provider reports for this person.'
          : oidc.linkBy === 'edipi' ? 'Run again with --edipi and the ten digits the provider reports for this person.'
            : 'No account is linked by its address or EDIPI here (VANTAGE_OIDC_LINK=none): start once with VANTAGE_OIDC_EXCLUSIVE=false and run this again for a temporary password.';
        throw new RecoveryRefused(`This instance signs in through ${oidc.label} only, and nothing ties ${user.username} to a sign-in there. ${need}`);
      }
      if (email && email !== user.email) ctx.db.prepare('UPDATE users SET email = ?, updated_at = ? WHERE id = ?').run(email, at, user.id);
      if (edipi && edipi !== user.edipi) ctx.db.prepare('UPDATE users SET edipi = ?, updated_at = ? WHERE id = ?').run(edipi, at, user.id);
      recovery = { method: 'oidc', password: null, message: `Lead Vantage Administrator ${user.username} recovered. This instance signs in through ${oidc.label} only: sign in there. No password was set.` };
      detail = 'shell recovery: provider sign-in';
    } else {
      const { password, hash } = temporary!;
      ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, totp_enabled = 0, totp_secret = NULL, totp_pending = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?').run(hash, at, user.id);
      ctx.db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(user.id);
      // Passkeys as well, as support's Reset 2FA removes them: with one left, the temporary password would sign no staff in.
      ctx.db.prepare('DELETE FROM passkeys WHERE user_id = ?').run(user.id);
      recovery = { method: 'password', password, message: `Lead Vantage Administrator ${user.username} recovered. Temporary password (change at first sign-in):` };
      detail = 'shell recovery: temporary password';
    }
    ctx.db.prepare('UPDATE users SET active = 1, updated_at = ? WHERE id = ?').run(at, user.id);
    // A lock from the failed attempts that led here would keep the recovered account out until it lapsed.
    clearFailures(ctx, user.id);
    // A Lead Vantage Administrator of the service (ADR-0006, ADR-0010); it confers nothing inside any Unit Instance.
    ctx.db.prepare("INSERT OR IGNORE INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, 'owner', NULL, ?)").run(user.id, at);
    invalidateUserSessions(ctx, user.id);
    // However the account signs in from here, a link sent before this one must not set its password afterwards.
    revokeTokens(ctx, 'reset', user.id);
    audit(ctx, { actor_id: user.id, action: 'operator_recovery', entity: 'user', entity_id: user.id, subject_id: user.id, detail });
    return recovery;
  }).immediate();
}
