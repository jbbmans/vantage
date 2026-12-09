import type { AppContext, SessionUser } from '../context.ts';
import { sha256 } from '../lib/crypto.ts';
import { randomToken, now } from '../lib/ids.ts';
import { withPlatform } from '../authz/platform.ts';
import { forbidden, HttpError, unauthorized } from '../lib/errors.ts';
import { audit } from '../services/audit.ts';
import { idleMinutes, limitOf } from '../services/limits.ts';

export const SESSION_COOKIE = 'vantage_session';
export const SIGNED_IN_COOKIE = 'vantage_signed_in';

export const sessionDigest = (token: string) => sha256(`session:${token}`);
/**
 * The value of the marker cookie the page reads to know a session is open (the session cookie is httpOnly). Each
 * session has its own, so a page can tell a 401 about a session a newer sign-in replaced; it is derived one way from the
 * token under its own label, so it opens nothing and does not give away the session's id.
 */
export const signedInMarker = (token: string) => sha256(`signed-in:${token}`).slice(0, 16);

/** A session as the sessions list and the audit trail name it: the first 12 characters of its id, never the whole. */
export const sessionRef = (id: string) => id.slice(0, 12);

const holdsPlatformRole = (ctx: AppContext, userId: string) => Boolean(ctx.db.prepare('SELECT 1 FROM platform_roles WHERE user_id = ? LIMIT 1').get(userId));

/** What a sign-in hears when the account changed while its proof was being checked (ADR-0035). */
export const credentialsChanged = () => unauthorized('Your sign-in details changed while you were signing in. Sign in again.', 'credentials_changed');

/**
 * Opens a session. `epoch` is the account's authentication epoch when the proof (a password, a code, a passkey, a provider's
 * answer) began to be checked: if a reset, a session wipe or a deactivation moved the account on meanwhile, nothing is
 * opened (ADR-0035). The check and the insert are one transaction, so nothing can slip between them.
 */
export function createSession(ctx: AppContext, userId: string, { ip, userAgent, method = 'password', sudo = false, epoch }: { ip?: string | null; userAgent?: string | null; method?: string; sudo?: boolean; epoch?: number | null }) {
  const { db } = ctx;
  const token = randomToken(32);
  const id = sessionDigest(token);
  const created = Date.now();
  // The limits in force, which a Vantage Administrator may have lowered below the deployment's (ADR-0053).
  const maxActive = limitOf(ctx, 'sessionsPerPerson');
  const idle = new Date(created + idleMinutes(ctx, holdsPlatformRole(ctx, userId)) * 60_000);
  const absolute = new Date(created + limitOf(ctx, 'sessionHours') * 3_600_000);
  const sudoUntil = sudo ? new Date(created + limitOf(ctx, 'stepUpMinutes') * 60_000).toISOString() : null;
  db.transaction(() => {
    const account = db.prepare('SELECT active, auth_epoch FROM users WHERE id = ?').get(userId) as { active: number; auth_epoch: number } | undefined;
    if (!account || account.active !== 1 || (epoch != null && account.auth_epoch !== epoch)) throw credentialsChanged();
    // Room for the new one: a limit of one keeps none of the others.
    const keep = Math.max(0, maxActive - 1);
    // The oldest go when a sign-in would pass the limit, each in the trail under its own id (ADR-0040).
    const evicted = db.prepare(`SELECT id FROM sessions WHERE user_id = ? AND id NOT IN (SELECT id FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC LIMIT ?)`).all(userId, userId, keep) as Array<{ id: string }>;
    for (const s of evicted) {
      if (!db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id).changes) continue;
      audit(ctx, { actor_id: null, action: 'session_evicted', entity: 'sessions', entity_id: sessionRef(s.id), subject_id: userId, detail: `limit of ${maxActive} sessions` });
    }
    db.prepare(
      `INSERT INTO sessions (id, user_id, created_at, last_used_at, expires_at, absolute_expires_at, sudo_until, method, ip, user_agent, auth_epoch)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, userId, new Date(created).toISOString(), new Date(created).toISOString(), idle.toISOString(), absolute.toISOString(), sudoUntil, method, ip ? String(ip).slice(0, 64) : null, userAgent ? String(userAgent).slice(0, 200) : null, account.auth_epoch);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now(), userId);
  })();
  return { token, id, expires: idle, absoluteExpires: absolute };
}

/** A session past either deadline is over; at the very instant of a deadline it still stands. resolveSession and liveSession share this. */
const pastDeadline = (row: { expires_at: string; absolute_expires_at: string }, nowMs: number) =>
  new Date(row.expires_at).getTime() < nowMs || new Date(row.absolute_expires_at).getTime() < nowMs;

/**
 * Ends a session that ran out, whoever found it (a request on it, or the prune), with one entry in the trail by the
 * service: which deadline it passed. Only the call that removed the row writes it, so it is written once.
 */
function expireSession(ctx: AppContext, row: { id: string; user_id: string; expires_at: string; absolute_expires_at: string }, nowMs: number): void {
  if (!ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id).changes) return;
  // The deadline it passed first is the one that ended it, though both may have passed by the time it is found.
  const idle = new Date(row.expires_at).getTime();
  const absolute = new Date(row.absolute_expires_at).getTime();
  const which = absolute < nowMs && !(idle < absolute) ? 'absolute limit reached' : 'idle';
  audit(ctx, { actor_id: null, action: 'session_expired', entity: 'sessions', entity_id: sessionRef(row.id), subject_id: row.user_id, detail: which });
}

export interface LiveSession { id: string; userId: string; sudoUntil: string | null; method: string; epoch: number }

/**
 * Whether a session is good at this moment, asked without renewing it (ADR-0035): it exists, its account is open,
 * neither its idle nor its absolute deadline has passed, it was opened under its account's current authentication epoch,
 * and it belongs to `userId` when one is given. A request that waited on something outside the database (a malware scan,
 * a password check, a queued export, a rendered file) asks this before it writes or hands anything back; a scanner
 * answering is not the person using Vantage, so it never extends the session. It reads the row whether or not pruning
 * has run, and a session it refuses here is refused by the next request too.
 */
export function liveSession(ctx: AppContext, sessionId: string | null | undefined, userId?: string | null): LiveSession | null {
  if (!sessionId) return null;
  const row = ctx.db.prepare(
    `SELECT s.user_id, s.expires_at, s.absolute_expires_at, s.sudo_until, s.method, s.auth_epoch AS session_epoch, u.auth_epoch AS user_epoch
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND u.active = 1`
  ).get(sessionId) as { user_id: string; expires_at: string; absolute_expires_at: string; sudo_until: string | null; method: string; session_epoch: number; user_epoch: number } | undefined;
  if (!row || (userId != null && row.user_id !== userId) || row.session_epoch !== row.user_epoch || pastDeadline(row, Date.now())) return null;
  return { id: sessionId, userId: row.user_id, sudoUntil: row.sudo_until, method: row.method, epoch: row.user_epoch };
}

/**
 * After a proof (a password, a passkey response) was checked under `epoch`, whether the session that asked may still act on
 * it (ADR-0035). A session that no longer stands is a 401, as the next request on it would be. A session that stands under
 * a newer epoch (the person changed their password or signed out their other sessions from it meanwhile) stays signed in,
 * but the proof is stale: a 403, so the page asks again rather than signing out.
 */
export function assertProofCurrent(live: LiveSession | null, epoch: number): LiveSession {
  if (!live) throw unauthorized();
  if (live.epoch !== epoch) throw forbidden('Your sign-in details changed while this was being checked. Try again.', 'credentials_changed');
  return live;
}

/**
 * After a proof that needs a confirmed session (adding a passkey): the session is live, under the epoch the proof began
 * under, and its password confirmation has not run out (ADR-0035). 401, 403 `credentials_changed`, 403 `sudo_required`.
 */
export function assertConfirmedProof(ctx: AppContext, sessionId: string | null | undefined, userId: string, epoch: number): LiveSession {
  const live = assertProofCurrent(liveSession(ctx, sessionId, userId), epoch);
  if (!live.sudoUntil || new Date(live.sudoUntil).getTime() < Date.now()) throw new HttpError(403, 'Confirm your password to continue.', 'sudo_required');
  return live;
}

/** liveSession as a yes or no: the check every continuation makes after its wait (attachments, saved messages, imports). */
export const sessionStands = (ctx: AppContext, id: string | null | undefined, userId?: string | null) => Boolean(liveSession(ctx, id, userId));

export function destroySession(ctx: AppContext, id: string): number {
  return ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes;
}

/**
 * Ends a person's sessions, all of them or all but `exceptId`, and advances their authentication epoch in the same
 * transaction (ADR-0035). Every security transition comes through here (a password changed or reset, a second factor
 * reset, an account deactivated or separated, a role or a seat changed), so a proof that was being checked when it
 * happened (a password still hashing, a code challenge issued before it, a provider's answer on its way) can no longer
 * open a session: createSession, resolveSession and liveSession all compare epochs. The one session kept is re-stamped
 * with the new epoch, so the person who made the change stays signed in.
 */
export function invalidateUserSessions(ctx: AppContext, userId: string, exceptId: string | null = null): number {
  return ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE users SET auth_epoch = auth_epoch + 1 WHERE id = ?').run(userId);
    const revoked = exceptId
      ? ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(userId, exceptId).changes
      : ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes;
    if (exceptId) ctx.db.prepare('UPDATE sessions SET auth_epoch = (SELECT auth_epoch FROM users WHERE id = ?) WHERE id = ? AND user_id = ?').run(userId, exceptId, userId);
    return revoked;
  })();
}

/**
 * Ends the person's sessions that one method opened, all but `exceptId`. Removing a passkey ends what a passkey
 * opened (register: c35-passkey-profile-and-removal); the epoch does not move, since nothing else about the account
 * changed and the session making the change stays.
 */
export function endSessionsOpenedBy(ctx: AppContext, userId: string, method: string, exceptId: string | null = null): number {
  return ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND method = ? AND id <> ?').run(userId, method, exceptId ?? '').changes;
}

/** Every session row, live or not yet pruned: the prune job counts before and after to say how many it removed. */
export const sessionCount = (ctx: AppContext) => (ctx.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n;

export function pruneSessions(ctx: AppContext) {
  const t = now();
  const nowMs = Date.parse(t);
  const ended = ctx.db.prepare('SELECT id, user_id, expires_at, absolute_expires_at FROM sessions WHERE expires_at < ? OR absolute_expires_at < ?').all(t, t) as Array<{ id: string; user_id: string; expires_at: string; absolute_expires_at: string }>;
  for (const row of ended) expireSession(ctx, row, nowMs);
  ctx.db.prepare('DELETE FROM tokens WHERE expires_at < ? OR used_at IS NOT NULL').run(new Date(Date.now() - 86_400_000).toISOString());
  ctx.db.prepare('DELETE FROM passkey_challenges WHERE expires_at <= ?').run(t);
}

export function listSessions(ctx: AppContext, userId: string, currentId: string | null) {
  return (ctx.db.prepare('SELECT id, created_at, last_used_at, expires_at, absolute_expires_at, method, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC').all(userId) as Array<{ id: string; created_at: string; last_used_at: string; expires_at: string; absolute_expires_at: string; method: string; ip: string | null; user_agent: string | null }>)
    .map((s) => ({ id: String(s.id).slice(0, 12), current: s.id === currentId, created_at: s.created_at, last_used_at: s.last_used_at, expires_at: s.expires_at, absolute_expires_at: s.absolute_expires_at, method: s.method, ip: s.ip, user_agent: s.user_agent }));
}

/** Ends one of a person's sessions by the id its list shows. Returns the session's full id, or null when there is none. */
export function revokeSessionByPrefix(ctx: AppContext, userId: string, prefix: string): string | null {
  if (!prefix || prefix.length < 12) return null;
  const rows = ctx.db.prepare('SELECT id FROM sessions WHERE user_id = ?').all(userId) as Array<{ id: string }>;
  const hit = rows.find((r) => r.id.startsWith(prefix));
  if (!hit) return null;
  return ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(hit.id).changes ? hit.id : null;
}

/**
 * Confirms a session for sensitive changes. Given the epoch the confirming proof began under, it is granted only while the
 * session is still live under that epoch (ADR-0035): a password reset during a step-up's check confirms nothing.
 */
export function grantSudo(ctx: AppContext, sessionId: string, epoch?: number | null) {
  const until = new Date(Date.now() + limitOf(ctx, 'stepUpMinutes') * 60_000).toISOString();
  if (epoch == null) {
    ctx.db.prepare('UPDATE sessions SET sudo_until = ? WHERE id = ?').run(until, sessionId);
    return until;
  }
  return ctx.db.transaction(() => {
    assertProofCurrent(liveSession(ctx, sessionId), epoch);
    ctx.db.prepare('UPDATE sessions SET sudo_until = ? WHERE id = ? AND auth_epoch = ?').run(until, sessionId, epoch);
    return until;
  })();
}

/**
 * The session a token names, if it is still live. A request the person made (`touch`) keeps it alive; a background
 * poll does not, or a tab left open with its notification bell would never time out.
 */
export function resolveSession(ctx: AppContext, token: string | undefined, { touch = true }: { touch?: boolean } = {}): { user: SessionUser; session: { id: string; sudo_until: string | null; method: string; expires_at: string } } | null {
  if (!token) return null;
  const { db } = ctx;
  const id = sessionDigest(token);
  const row = db.prepare(
    `SELECT s.expires_at, s.absolute_expires_at, s.last_used_at, s.sudo_until, s.method, s.auth_epoch AS session_epoch, u.*
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND u.active = 1`
  ).get(id) as (SessionUser & { password_hash: string; totp_secret: string | null; totp_pending: string | null; totp_last_step: number | null; expires_at: string; absolute_expires_at: string; last_used_at: string; sudo_until: string | null; method: string; session_epoch: number; auth_epoch: number }) | undefined;
  if (!row) return null;
  const nowMs = Date.now();
  // Past a deadline, or opened under an epoch its account has since left (ADR-0035): over either way. Only running out is
  // news for the trail; a new epoch was written by the change that moved it.
  if (pastDeadline(row, nowMs)) { expireSession(ctx, { id, user_id: row.id, expires_at: row.expires_at, absolute_expires_at: row.absolute_expires_at }, nowMs); return null; }
  if (row.session_epoch !== row.auth_epoch) { destroySession(ctx, id); return null; }
  let expiresAt = row.expires_at;
  if (touch && nowMs - new Date(row.last_used_at).getTime() > 15_000) {
    expiresAt = new Date(Math.min(nowMs + idleMinutes(ctx, holdsPlatformRole(ctx, row.id)) * 60_000, new Date(row.absolute_expires_at).getTime())).toISOString();
    db.prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?').run(new Date(nowMs).toISOString(), expiresAt, id);
  }
  const { expires_at: _e, absolute_expires_at: _a, last_used_at: _l, sudo_until, method, session_epoch: _se, ...account } = row;
  return { user: asSessionUser(ctx, account), session: { id, sudo_until, method, expires_at: expiresAt } };
}

/**
 * An account row as a request sees it: never its credentials, lockout or epoch, and with its platform roles. The old
 * Instance Operator flag is no longer read anywhere (ADR-0006): authority comes from the role tables.
 */
function asSessionUser(ctx: AppContext, row: Record<string, unknown>): SessionUser {
  const { password_hash: _p, totp_secret: _t, totp_pending: _tp, totp_last_step: _ts, failed_sign_ins: _f, locked_until: _lu, is_operator: _op, auth_epoch: _ae, ...user } = row;
  return withPlatform(ctx, user as never) as unknown as SessionUser;
}

/** The account as it stands now, as a request would see it, or null if it is closed. For checks made after a wait (fresh.ts). */
export function currentSessionUser(ctx: AppContext, userId: string): SessionUser | null {
  const row = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(userId) as Record<string, unknown> | undefined;
  return row ? asSessionUser(ctx, row) : null;
}
