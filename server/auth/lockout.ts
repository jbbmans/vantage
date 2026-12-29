import type { AppContext } from '../context.ts';
import { tooMany } from '../lib/errors.ts';
import { now } from '../lib/ids.ts';
import { audit } from '../services/audit.ts';
import type { AuditCategory } from '../../shared/auditCatalog.ts';
import { limitOf } from '../services/limits.ts';

/**
 * An account locks after a few consecutive failures: a wrong password at sign-in, a wrong second factor, or a wrong
 * password when confirming a sensitive change. The count lives in the database, so a restart does not reset it and
 * every process sees the same lock. A passkey or a CAC still signs the person in: neither can be guessed.
 */

interface LockRow { failed_sign_ins: number; locked_until: string | null; password_hash: string }

const row = (ctx: AppContext, userId: string) =>
  ctx.db.prepare('SELECT failed_sign_ins, locked_until, password_hash FROM users WHERE id = ?').get(userId) as LockRow | undefined;

const hhmm = (iso: string, timeZone: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' });

/** The one answer for a locked name, whether or not an account has it. It names the ways back in that still work. */
const lockedError = (ctx: AppContext, untilIso: string) => tooMany(
  `This account is locked after too many failed attempts. Try again after ${hhmm(untilIso, ctx.config.timezone)}. A passkey, a CAC or a password reset link still signs you in, or ask your administrator to unlock it.`,
  Math.max(1, Math.ceil((Date.parse(untilIso) - Date.now()) / 1000)), 'account_locked');

/** Refuses when the account is locked. Checked before the password, so a locked account cannot keep being guessed. */
export function assertNotLocked(ctx: AppContext, userId: string) {
  const r = row(ctx, userId);
  if (!r?.locked_until) return;
  if (Date.parse(r.locked_until) <= Date.now()) return;
  throw lockedError(ctx, r.locked_until);
}

/**
 * A name that matches no account "locks" exactly as a real one does: the same count, the same answer, the same
 * length of time. Otherwise the third wrong password says "locked" for a real account and "incorrect" for a made-up
 * one, and the lock becomes a way to find out who has an account. Kept in memory: nothing about it needs to last.
 */
const phantoms = new Map<string, { count: number; until: number }>();
const PHANTOM_CAP = 20_000;

/**
 * Off MCEN, wrong passwords lock a name only from the network address they came from (17 December audit, S1), so it takes
 * more for someone who knows a username to lock that person out everywhere. The account itself still locks, everywhere,
 * after ACCOUNT_FACTOR times as many failures from any mix of addresses, so spreading guesses across addresses stops too.
 * docs/security.md says what that leaves. On MCEN the account locks after the set number of failures, wherever they come
 * from (the DoD lockout rule, AC-7).
 */
const ACCOUNT_FACTOR = 5;
const byAddress = (ctx: AppContext) => ctx.config.deployment.profile !== 'mcen';
const nameKey = (ctx: AppContext, name: string, ip?: string | null) => (byAddress(ctx) ? `${name}|${ip ?? ''}` : name);

/** Off MCEN, a made-up name's failures from every address together: it "locks" everywhere when an account would. */
const phantomAccounts = new Map<string, { count: number; until: number }>();

export function assertNameNotLocked(ctx: AppContext, name: string, ip?: string | null) {
  // The lock for every address before this address's own, as assertSignInNotLocked reads an account's.
  for (const p of [byAddress(ctx) ? phantomAccounts.get(name) : undefined, phantoms.get(nameKey(ctx, name, ip))]) {
    if (p?.until && p.until > Date.now()) throw lockedError(ctx, new Date(p.until).toISOString());
  }
}

/**
 * Counts one failure against a made-up name. Returns when its lock ends if this failure reached the limit. A failure
 * still being checked when the lock fell leaves it in force, as recordFailure does.
 */
function countPhantom(ctx: AppContext, counts: typeof phantoms, key: string, limit: number): number | null {
  const nowMs = Date.now();
  const p = counts.get(key);
  const count = (p && (!p.until || p.until > nowMs) ? p.count : 0) + 1;
  if (counts.size >= PHANTOM_CAP) { for (const [k, v] of counts) if (!v.until || v.until <= nowMs) counts.delete(k); if (counts.size >= PHANTOM_CAP) counts.clear(); }
  if (count >= limit) {
    const until = nowMs + ctx.config.security.lockoutMinutes * 60_000;
    counts.set(key, { count: 0, until });
    return until;
  }
  counts.set(key, { count, until: p && p.until > nowMs ? p.until : 0 });
  return null;
}

export function recordNameFailure(ctx: AppContext, name: string, ip?: string | null) {
  const lockoutAttempts = limitOf(ctx, 'lockoutAttempts');
  // Both are counted before either answers, as recordSignInFailure counts a real account's.
  const here = countPhantom(ctx, phantoms, nameKey(ctx, name, ip), lockoutAttempts);
  const everywhere = byAddress(ctx) ? countPhantom(ctx, phantomAccounts, name, lockoutAttempts * ACCOUNT_FACTOR) : null;
  const until = everywhere ?? here;
  if (until) throw lockedError(ctx, new Date(until).toISOString());
}

/**
 * A real account's sign-in failures, one count per name and address (byAddress); kept in memory, as the phantoms are.
 * Each is of guesses at one password, so a new one ends it: scripts/recover-operator.ts sets one beside the running
 * server, where nothing else would lift a lock that only the server holds.
 */
const addressLocks = new Map<string, { count: number; until: number; password_hash: string }>();

/** This address's count for the account, while it is of guesses at the password the account has now. */
const atAddress = (ctx: AppContext, userId: string, ip?: string | null) => {
  const a = addressLocks.get(`${userId}|${ip ?? ''}`);
  return a && a.password_hash === row(ctx, userId)?.password_hash ? a : undefined;
};

/** Before the password is checked at sign-in: the account's own lock, and off MCEN this address's lock for it. */
export function assertSignInNotLocked(ctx: AppContext, userId: string, ip?: string | null) {
  assertNotLocked(ctx, userId);
  if (!byAddress(ctx)) return;
  const a = atAddress(ctx, userId, ip);
  if (a?.until && a.until > Date.now()) throw lockedError(ctx, new Date(a.until).toISOString());
}

/**
 * A wrong password at sign-in. On MCEN it counts toward the account's lock. Off MCEN it locks this address for the
 * account at the set number, and counts toward the account's own lock at ACCOUNT_FACTOR times that. Returns true when
 * this failure locked something, so the caller answers with the lock.
 */
export function recordSignInFailure(ctx: AppContext, userId: string, ip?: string | null): boolean {
  if (!byAddress(ctx)) return recordFailure(ctx, userId, { ip, where: 'password' });
  const { lockoutMinutes } = ctx.config.security;
  const lockoutAttempts = limitOf(ctx, 'lockoutAttempts');
  const key = `${userId}|${ip ?? ''}`;
  const nowMs = Date.now();
  const a = atAddress(ctx, userId, ip);
  const password_hash = row(ctx, userId)?.password_hash ?? '';
  const count = (a && (!a.until || a.until > nowMs) ? a.count : 0) + 1;
  if (addressLocks.size >= PHANTOM_CAP) { for (const [k, v] of addressLocks) if (!v.until || v.until <= nowMs) addressLocks.delete(k); if (addressLocks.size >= PHANTOM_CAP) addressLocks.clear(); }
  const accountLocked = recordFailure(ctx, userId, { ip, where: 'password', limit: lockoutAttempts * ACCOUNT_FACTOR });
  if (count >= lockoutAttempts) {
    const until = nowMs + lockoutMinutes * 60_000;
    addressLocks.set(key, { count: 0, until, password_hash });
    audit(ctx, { actor_id: userId, action: 'login_lockout', ip, detail: `${count} consecutive failures (password) from one address; locked there until ${new Date(until).toISOString()}` });
    return true;
  }
  // One still being checked when the lock fell leaves it in force, as recordFailure does.
  addressLocks.set(key, { count, until: a && a.until > nowMs ? a.until : 0, password_hash });
  return accountLocked;
}

/** Counts a failure, and locks the account when it reaches the limit. Returns true when this failure locked it. */
export function recordFailure(ctx: AppContext, userId: string, { ip, where, limit }: { ip?: string | null; where: 'password' | 'second_factor' | 'step_up' | 'password_change'; limit?: number }): boolean {
  const { lockoutMinutes } = ctx.config.security;
  const lockoutAttempts = limit ?? limitOf(ctx, 'lockoutAttempts');
  const current = row(ctx, userId);
  if (!current) return false;
  const lapsed = current.locked_until && Date.parse(current.locked_until) <= Date.now();
  const count = (lapsed ? 0 : current.failed_sign_ins) + 1;
  if (count >= lockoutAttempts) {
    const until = new Date(Date.now() + lockoutMinutes * 60_000).toISOString();
    ctx.db.prepare('UPDATE users SET failed_sign_ins = 0, locked_until = ? WHERE id = ?').run(until, userId);
    audit(ctx, { actor_id: userId, action: 'login_lockout', ip, detail: `${count} consecutive failures (${where}); locked until ${until}` });
    return true;
  }
  ctx.db.prepare('UPDATE users SET failed_sign_ins = ?, locked_until = CASE WHEN ? THEN NULL ELSE locked_until END WHERE id = ?').run(count, lapsed ? 1 : 0, userId);
  return false;
}

export function clearFailures(ctx: AppContext, userId: string) {
  for (const key of addressLocks.keys()) if (key.startsWith(`${userId}|`)) addressLocks.delete(key);
  ctx.db.prepare('UPDATE users SET failed_sign_ins = 0, locked_until = NULL WHERE id = ? AND (failed_sign_ins <> 0 OR locked_until IS NOT NULL)').run(userId);
}

/** An administrator's unlock, audited: enterprise administration when Vantage support unlocks it, unit administration otherwise (ADR-0013). */
export function unlockAccount(ctx: AppContext, userId: string, actorId: string, ip?: string | null, category?: AuditCategory) {
  let fromAddress = 0;
  for (const [key, v] of addressLocks) if (key.startsWith(`${userId}|`)) { if (v.until > Date.now()) fromAddress += 1; addressLocks.delete(key); }
  const changed = ctx.db.prepare('UPDATE users SET failed_sign_ins = 0, locked_until = NULL WHERE id = ? AND locked_until IS NOT NULL').run(userId).changes + fromAddress;
  if (changed) audit(ctx, { actor_id: actorId, action: 'account_unlock', category, subject_id: userId, ip, detail: `at ${now()}` });
  return changed > 0;
}
