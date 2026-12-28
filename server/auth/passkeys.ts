import {
  generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse,
  type RegistrationResponseJSON, type AuthenticationResponseJSON, type AuthenticatorTransport,
} from '@simplewebauthn/server';
import type { AppContext } from '../context.ts';
import { now } from '../lib/ids.ts';
import { hmac, sha256 } from '../lib/crypto.ts';
import { badRequest, forbidden, HttpError } from '../lib/errors.ts';

/** A passkey is used on the application, the Unit Manager console and the Vantage Administrator console, wherever each one lives. */
const passkeyOrigins = (ctx: AppContext) => [...new Set([ctx.config.urls.app, ctx.config.urls.console, ctx.config.urls.admin])];

const CHALLENGE_TTL = 5 * 60_000;
export const MAX_CHALLENGES = 2000;
type ChallengeKind = 'registration' | 'authentication';

function remember(ctx: AppContext, kind: ChallengeKind, key: string, challenge: string, userId: string | null) {
  ctx.db.transaction(() => {
    const at = now();
    ctx.db.prepare('DELETE FROM passkey_challenges WHERE expires_at <= ?').run(at);
    ctx.db.prepare('INSERT OR REPLACE INTO passkey_challenges (key_hash, kind, challenge, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sha256(key), kind, challenge, userId, new Date(Date.now() + CHALLENGE_TTL).toISOString(), at);
    // Keep the newest bounded set, even when more than one application process shares the database.
    ctx.db.prepare('DELETE FROM passkey_challenges WHERE key_hash IN (SELECT key_hash FROM passkey_challenges ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)').run(MAX_CHALLENGES);
  }).immediate();
}
export function passkeyChallengeCount(ctx: AppContext) { return (ctx.db.prepare('SELECT COUNT(*) AS n FROM passkey_challenges').get() as { n: number }).n; }

function take(ctx: AppContext, kind: ChallengeKind, key: string) {
  return ctx.db.transaction(() => {
    const entry = ctx.db.prepare('DELETE FROM passkey_challenges WHERE key_hash = ? AND kind = ? RETURNING challenge, user_id, expires_at')
      .get(sha256(key), kind) as { challenge: string; user_id: string | null; expires_at: string } | undefined;
    if (!entry || Date.parse(entry.expires_at) <= Date.now()) return null;
    return { challenge: entry.challenge, userId: entry.user_id };
  }).immediate();
}

interface PasskeyRow { id: string; user_id: string; public_key: Buffer; counter: number; transports: string; device_type: string | null; backed_up: number; name: string; created_at: string; last_used_at: string | null }

export function listPasskeys(ctx: AppContext, userId: string) {
  return (ctx.db.prepare('SELECT id, name, device_type, backed_up, created_at, last_used_at, transports FROM passkeys WHERE user_id = ? ORDER BY created_at').all(userId) as Array<Omit<PasskeyRow, 'public_key' | 'counter' | 'user_id'>>)
    .map((r) => ({ ...r, transports: JSON.parse(r.transports || '[]') as string[] }));
}

export async function registrationOptions(ctx: AppContext, user: { id: string; username: string; first_name: string; last_name: string }) {
  const existing = ctx.db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(user.id) as Array<{ id: string; transports: string }>;
  const options = await generateRegistrationOptions({
    rpName: ctx.runtime.displayName || 'Vantage',
    rpID: ctx.config.rpId,
    userName: user.username,
    userDisplayName: `${user.first_name} ${user.last_name}`,
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: JSON.parse(c.transports || '[]') as AuthenticatorTransport[] })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  remember(ctx, 'registration', `reg:${user.id}`, options.challenge, user.id);
  return options;
}

/**
 * Why a passkey does not fit the instance's profile, or null (register: c35-passkey-profile-and-removal). Under
 * device-bound, a passkey its provider can copy to other devices is refused whether or not it has been copied yet:
 * the authenticator says which it is (the backup-eligible flag), and that never changes for a credential.
 */
export function passkeyProfileProblem(profile: 'any' | 'device-bound', passkey: { deviceType: string | null; backedUp: boolean }): string | null {
  if (profile !== 'device-bound') return null;
  if (passkey.deviceType === 'multiDevice' || passkey.backedUp) return 'This instance takes only a passkey that stays on the device that made it, such as a security key. That one can be copied to other devices by its provider.';
  return null;
}

/**
 * Saves a new passkey once its response verifies; a response that does not is a 400. `stillAllowed` runs after that wait
 * and before anything is written: the caller's check that the session that asked is still live and still confirmed
 * (ADR-0035). It throws to refuse. `added` writes the audit entry, kept with the passkey or neither is.
 */
export async function completeRegistration(ctx: AppContext, userId: string, response: RegistrationResponseJSON, name: string, { stillAllowed, added }: { stillAllowed: () => void; added: (name: string) => void }) {
  const pending = take(ctx, 'registration', `reg:${userId}`);
  if (!pending) throw badRequest('Passkey registration timed out. Start again.');
  const verification = await verifyRegistrationResponse({
    response, expectedChallenge: pending.challenge, expectedOrigin: passkeyOrigins(ctx), expectedRPID: ctx.config.rpId, requireUserVerification: true,
  }).catch((error: Error) => { throw badRequest(error.message); });
  if (!verification.verified || !verification.registrationInfo) throw badRequest('The passkey could not be verified.');
  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const unfit = passkeyProfileProblem(ctx.config.security.passkeyProfile, { deviceType: credentialDeviceType, backedUp: credentialBackedUp });
  if (unfit) throw new HttpError(400, unfit, 'passkey_profile');
  try {
    ctx.db.transaction(() => {
      stillAllowed();
      ctx.db.prepare(
        `INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(credential.id, userId, Buffer.from(credential.publicKey), credential.counter, JSON.stringify(credential.transports || []), credentialDeviceType, credentialBackedUp ? 1 : 0, name.slice(0, 80) || 'Passkey', now());
      added(name);
    }).immediate();
  } catch (error) {
    if (String((error as Error).message).includes('UNIQUE')) throw badRequest('That passkey is already added.');
    throw error;
  }
  return { id: credential.id, name };
}

function decoyCredentialId(ctx: AppContext, username: string): string {
  return Buffer.from(hmac(ctx.config.secret, `passkey-decoy:${username.toLowerCase()}`), 'hex').toString('base64url');
}

export async function authenticationOptions(ctx: AppContext, username?: string | null) {
  let allow: Array<{ id: string; transports?: AuthenticatorTransport[] }> | undefined;
  let userId: string | null = null;
  if (username) {
    const user = ctx.db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND active = 1').get(username) as { id: string } | undefined;
    if (user) {
      userId = user.id;
      allow = (ctx.db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(user.id) as Array<{ id: string; transports: string }>)
        .map((c) => ({ id: c.id, transports: JSON.parse(c.transports || '[]') as AuthenticatorTransport[] }));
    }
    // An unknown name, or an account with no passkey, used to get no list or an empty one, which told an unauthenticated
    // caller whether the username exists (register: passkey-options-enumerate-usernames). Either now gets one credential
    // id derived from the name under the service secret: the same every time, and matching no authenticator.
    if (!allow?.length) allow = [{ id: decoyCredentialId(ctx, username), transports: ['internal', 'hybrid'] }];
  }
  const options = await generateAuthenticationOptions({ rpID: ctx.config.rpId, allowCredentials: allow, userVerification: 'required' });
  const key = `auth:${options.challenge}`;
  remember(ctx, 'authentication', key, options.challenge, userId);
  return { options, key };
}

export async function completeAuthentication(ctx: AppContext, response: AuthenticationResponseJSON, challengeKey: string) {
  const pending = take(ctx, 'authentication', challengeKey);
  if (!pending) throw new Error('Passkey sign-in timed out. Try again.');
  const row = ctx.db.prepare('SELECT * FROM passkeys WHERE id = ?').get(response.id) as PasskeyRow | undefined;
  if (!row) throw new Error('That passkey is not registered here.');
  if (pending.userId && pending.userId !== row.user_id) throw new Error('That passkey belongs to a different account.');
  // One registered before the profile was set, or under another, signs in no longer.
  const unfit = passkeyProfileProblem(ctx.config.security.passkeyProfile, { deviceType: row.device_type, backedUp: Boolean(row.backed_up) });
  if (unfit) throw new Error(unfit);
  // The account's authentication epoch as this proof begins (ADR-0035): the session it opens must still be under it.
  const epoch = (ctx.db.prepare('SELECT auth_epoch FROM users WHERE id = ?').get(row.user_id) as { auth_epoch: number } | undefined)?.auth_epoch ?? -1;
  const verification = await verifyAuthenticationResponse({
    response, expectedChallenge: pending.challenge, expectedOrigin: passkeyOrigins(ctx), expectedRPID: ctx.config.rpId, requireUserVerification: true,
    credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: JSON.parse(row.transports || '[]') },
  });
  if (!verification.verified) throw new Error('The passkey could not be verified.');
  // What the authenticator says of itself now is what is kept, and what the profile is held against.
  const { newCounter, credentialDeviceType, credentialBackedUp } = verification.authenticationInfo;
  const nowUnfit = passkeyProfileProblem(ctx.config.security.passkeyProfile, { deviceType: credentialDeviceType, backedUp: credentialBackedUp });
  // A passkey removed while it was being checked opens nothing.
  const kept = ctx.db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ?, device_type = ?, backed_up = ? WHERE id = ? AND user_id = ?').run(newCounter, now(), credentialDeviceType, credentialBackedUp ? 1 : 0, row.id, row.user_id).changes;
  if (nowUnfit) throw new Error(nowUnfit);
  if (kept !== 1) throw new Error('That passkey was removed. Sign in another way.');
  return { userId: row.user_id, passkeyId: row.id, epoch };
}

export function deletePasskey(ctx: AppContext, userId: string, id: string): boolean {
  return ctx.db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function resetPasskeyChallenges(ctx: AppContext) { ctx.db.prepare('DELETE FROM passkey_challenges').run(); }

/**
 * Where a card or the organization's provider is the only way in, passkeys are not used: none signs in and none is
 * added (register: c06-passkey-accepted-under-exclusive-modes).
 */
export function assertPasskeysUsedHere(ctx: AppContext): void {
  if (ctx.config.cac.exclusive) throw forbidden('Vantage requires a CAC here. Passkeys are not used.', 'cac_required');
  if (ctx.config.oidc.exclusive) throw forbidden(`Vantage signs in through your organization here. Use ${ctx.config.oidc.label}.`, 'oidc_required');
}
