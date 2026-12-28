import { Router } from 'express';
import { z } from 'zod';
import { wrap, parse, clientIp } from '../lib/http.ts';
import { badRequest, conflict, forbidden, notFound, tooMany, unauthorized, HttpError } from '../lib/errors.ts';
import { registrationSchema, setupSchema, passwordField, requiredText, usernameField, emailField } from '../../shared/schemas.ts';
import { hashPassword, verifyPassword, burnVerification, safeEqual, decryptSecret, sha256, needsRehash } from '../lib/crypto.ts';
import { assertNotLocked, assertNameNotLocked, assertSignInNotLocked, recordFailure, recordNameFailure, recordSignInFailure, clearFailures } from '../auth/lockout.ts';
import { assertStaffSignInFactor } from '../auth/staffFactor.ts';
import { DOD_CONSENT_BANNER } from '../../shared/consent.ts';
import { secretsOf } from '../lib/keys.ts';
import { limiters } from '../auth/limiter.ts';
import { createSession, credentialsChanged, destroySession, invalidateUserSessions, resolveSession, sessionRef, signedInMarker, SESSION_COOKIE, SIGNED_IN_COOKIE, grantSudo } from '../auth/sessions.ts';
import { requireAuth, requireSudo } from '../auth/middleware.ts';
import { issueToken, consumeToken, peekToken, revokeTokens, type TokenRow } from '../auth/tokens.ts';
import { matchTotp } from '../auth/totp.ts';
import { presentedCertificate, forgedCertificateHeader, resolveAccount, CacError } from '../auth/cac.ts';
import { assertPasskeysUsedHere, authenticationOptions, completeAuthentication } from '../auth/passkeys.ts';
import { record } from '../services/telemetry.ts';
import { facesOf } from '../lib/hosts.ts';
import { audit } from '../services/audit.ts';
import { maintenanceNotice, publicMaintenance } from '../services/maintenance.ts';
import { liveNotices } from '../services/announcements.ts';
import { RESET_SUBJECT, resetMessage } from '../services/mailMessages.ts';
import { newId, now } from '../lib/ids.ts';
import { claimUnit, addMember, guardSelfReach, mayCarryRole, noteRoleGone } from '../services/org.ts';
import { scopeFor, seatedOrgRole } from '../authz/scope.ts';
import { teamConsoleUnits } from '../../shared/teamConsole.ts';
import { slug } from '../lib/ids.ts';
import type { Request, Response } from 'express';
import type { AppContext } from '../context.ts';
import { startSignIn, completeSignIn, resolveOidcAccount, OidcError, browserCookieName, browserHasPending, isBrowserBinding, newBrowserBinding, redirectUri, STATE_MINUTES, type Face } from '../auth/oidc.ts';
import { markEdipiVerified } from '../services/identity.ts';
import type { ForgotPassword, InviteClaimed, InvitePayload, InviteStatus, MfaChallenge, PasskeyOptions, ResetStatus, SetupStatus, SignedIn, StepUp } from '../../shared/api/auth.ts';
import type { Ok } from '../../shared/api/common.ts';
import { maskEdipi } from '../../shared/counseling.ts';
import { limitOf } from '../services/limits.ts';
import { serviceBrand } from '../services/branding.ts';

export const authRouter = Router();

interface UserRow { id: string; username: string; email: string | null; first_name: string; last_name: string; password_hash: string; totp_enabled: number; totp_secret: string | null; totp_last_step: number | null; must_change_password: number; active: number; is_operator: number; auth_epoch: number }

function cookieOptions(req: Request) {
  const secure = req.ctx.config.production || req.secure;
  return { httpOnly: true, sameSite: 'lax' as const, secure, path: '/' };
}

export function finishSignIn(req: Request, res: Response, user: { id: string; must_change_password: number; auth_epoch: number }, method: string, action = 'login') {
  const { token, expires } = openSession(req, res, user, method, action);
  // The deadline is a Date here, and goes out as its ISO string.
  const body: Omit<SignedIn, 'expires'> & { expires: Date } = { ok: true, expires, mustChangePassword: Boolean(user.must_change_password) };
  if (req.ctx.config.test) body.token = token;
  return res.json(body);
}

/**
 * Every way of getting a session ends here: the notice, the console's owners-only rule, the lockout count and the
 * cookies. `consented` is for a sign-in that came back from another site and so carries no header. `user.auth_epoch` is
 * the account's authentication epoch as the proof found it: the session is opened only if it is still the account's
 * (ADR-0035).
 */
function openSession(req: Request, res: Response, user: { id: string; auth_epoch: number }, method: string, action: string, opts: { consented?: boolean; sudo?: boolean } = {}) {
  const ctx = req.ctx;
  // The router refused anything unaccepted before it ran; this is the backstop for any future way in.
  if (consentFor(ctx) && !(opts.consented ?? req.get('x-vantage-consent') === '1')) throw forbidden('Read and accept the notice before signing in.', 'consent_required');
  // A console on a host of its own is for the people it serves, and nobody else signs in there: the Unit Manager console
  // for those who hold a role in a Unit Instance they still belong to, and for a Fire Team Leader, whose Team console it
  // serves; the Vantage Administrator console for Vantage staff.
  const faces = facesOf(res);
  if (!faces.has('app') && (faces.has('console') || faces.has('admin'))) {
    const staff = Boolean(ctx.db.prepare('SELECT 1 FROM platform_roles WHERE user_id = ? LIMIT 1').get(user.id));
    const orgRole = Boolean(ctx.db.prepare(`SELECT 1 FROM org_roles r WHERE r.user_id = ? AND (r.expires_at IS NULL OR r.expires_at > ?) AND ${seatedOrgRole('r')} LIMIT 1`).get(user.id, now()));
    const teamLead = faces.has('console') && ctx.config.accessMode !== 'demo' && teamConsoleUnits(scopeFor(ctx, user)).length > 0;
    const allowed = (faces.has('admin') && staff) || (faces.has('console') && (orgRole || teamLead));
    if (!allowed) {
      audit(ctx, { actor_id: user.id, action: 'console_sign_in_refused', ip: clientIp(req), detail: method });
      // An address that serves both consoles cannot tell which one was wanted, so it says whom each is for.
      const staffOnly = 'Vantage Administrator console is for Vantage staff';
      const managersOnly = 'Unit Manager console is for authorized Unit Instance managers and Fire Team Leaders';
      const whom = faces.has('admin') && faces.has('console') ? `The ${staffOnly}, and the ${managersOnly}.` : `The ${faces.has('admin') ? staffOnly : managersOnly}.`;
      throw forbidden(`${whom} Sign in at ${ctx.config.urls.app} instead.`, 'console_owners_only');
    }
  }
  assertStaffSignInFactor(ctx, user.id, method, action);
  // The session and its entry are kept together or not at all, whichever handler opens it: most have waited on a proof,
  // so no transaction stands around them.
  const { token, expires } = ctx.db.transaction(() => {
    const opened = createSession(ctx, user.id, { ip: clientIp(req), userAgent: req.get('user-agent'), method, sudo: opts.sudo ?? true, epoch: user.auth_epoch });
    // The session by the id its list shows, so its end can be matched to it; the detail stays the method, which sign-in health counts.
    audit(ctx, { actor_id: user.id, action, entity: 'sessions', entity_id: sessionRef(opened.id), ip: clientIp(req), detail: method });
    // Last, because the locks it lifts in memory would not come back with a rollback.
    clearFailures(ctx, user.id);
    return opened;
  }).immediate();
  res.cookie(SESSION_COOKIE, token, cookieOptions(req));
  setSignedInMarker(req, res, token);
  return { token, expires };
}

/** The marker the page reads, never the session itself: its value is this session's own (signedInMarker). */
export function setSignedInMarker(req: Request, res: Response, token: string) {
  res.cookie(SIGNED_IN_COOKIE, signedInMarker(token), { ...cookieOptions(req), httpOnly: false });
}

/**
 * A page clears the marker when a request it sent comes back 401, and a newer sign-in may have set it a moment before:
 * cookie writes keep no order, and a page cannot make its clearing conditional. A document served to a session that
 * still stands puts the marker back, so the page it loads is signed in. Costs a lookup only when the marker is wrong.
 *
 * The same holds the other way for the session cookie, so a document never clears it. A browser attaches cookies when
 * a request leaves, and a page load sent under a session that has since ended (a reload in another tab, the service
 * worker fetching the app again) can be answered after a newer sign-in stored its cookie; a clear in that answer
 * matches the cookie by name, not by value, and took the new sign-in with it. A dead cookie opens nothing, and the
 * next sign-in replaces it. Returns whether the visitor counts as signed in for the document it is served: a marker
 * that matches its session is trusted without a lookup, so a session that ended with its marker still in the browser
 * gets the app, whose first request is refused and clears the marker.
 */
export function restoreSignedInMarker(req: Request, res: Response): boolean {
  const token = req.cookies?.[SESSION_COOKIE];
  const marker = req.cookies?.[SIGNED_IN_COOKIE];
  if (typeof token !== 'string' || !token) return Boolean(marker);
  if (marker === signedInMarker(token)) return true;
  // Read as any request reads it, expiry included, without counting as use: a session that idled out ends here and
  // gets no marker, so the page asks nothing of it.
  if (!resolveSession(req.ctx, token, { touch: false })) return false;
  setSignedInMarker(req, res, token);
  return true;
}

/**
 * A hash made the old way is replaced while the password is in hand, so the instance moves to PBKDF2 as people sign in.
 * The new hash is made first, off the event loop, and what comes back is the write, for the caller to make once it has
 * read the account again (ADR-0035). It writes only while the stored hash is still the one the password was checked
 * against, so a password changed meanwhile is never overwritten.
 */
export async function rehashIfOld(ctx: AppContext, userId: string, password: string, stored: string): Promise<() => void> {
  if (!needsRehash(stored)) return () => undefined;
  const hash = await hashPassword(password);
  return () => { ctx.db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?').run(hash, userId, stored); };
}

/** The notice to acknowledge before sign-in, if this instance shows one. */
function consentFor(ctx: AppContext): string | null {
  const { consentBanner, consentText } = ctx.config.security;
  if (consentBanner === 'off' || ctx.config.accessMode === 'demo') return null;
  return consentBanner === 'dod' ? DOD_CONSENT_BANNER : consentText;
}

function userCount(ctx: AppContext) { return (ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n; }

/**
 * Where a CAC or the organization's provider is the only way in, no password is accepted or set by any route: not at
 * sign-in, not through a reset link, not by accepting an invitation, not to confirm a sensitive change. Otherwise a
 * reset link would be a password sign-in by another door. A passkey is refused the same way: the only way in is the
 * only way in (register: c06-passkey-accepted-under-exclusive-modes).
 */
function assertPasswordsAccepted(ctx: AppContext, cardMessage = 'Vantage requires a CAC here. Sign in with your card.') {
  if (ctx.config.cac.exclusive) throw forbidden(cardMessage, 'cac_required');
  if (ctx.config.oidc.exclusive) throw forbidden(`Vantage signs in through your organization here. Use ${ctx.config.oidc.label}.`, 'oidc_required');
}

/** The owner's rule for commercial hosting, 18 December 2026: no CUI until the command approves the host. */
const HOSTING_NOTICE = 'This copy of Vantage runs on commercial hosting. Until your command approves it, do not enter CUI, PII such as DoD ID or Social Security numbers, or classified information.';

authRouter.get('/setup', wrap((req, res) => {
  const ctx = req.ctx;
  res.json({
    accessMode: ctx.config.accessMode,
    needsSetup: ctx.config.accessMode === 'demo' ? false : userCount(ctx) === 0,
    requiresSetupToken: ctx.config.production && userCount(ctx) === 0,
    selfRegistration: ctx.runtime.selfRegistration && !ctx.config.cac.exclusive && !ctx.config.oidc.exclusive,
    cac: { enabled: ctx.config.cac.mode !== 'off', exclusive: ctx.config.cac.exclusive },
    sso: { enabled: ctx.config.oidc.enabled, label: ctx.config.oidc.label, exclusive: ctx.config.oidc.exclusive },
    emailEnabled: ctx.mailer.enabled,
    displayName: ctx.runtime.displayName,
    signInMessage: ctx.runtime.signInMessage || null,
    hostingNotice: ctx.config.deployment.profile === 'mcen' ? null : HOSTING_NOTICE,
    brand: serviceBrand(ctx),
    // The service's announcements and maintenance planned ahead, nothing of a Unit Instance's (ADR-0053).
    announcements: liveNotices(ctx, { userId: null }),
    maintenance: ctx.runtime.maintenance,
    // What the sign-in page tells everyone while maintenance is on; the reason stays with Vantage staff (ADR-0011).
    maintenanceNotice: publicMaintenance(ctx),
    consent: consentFor(ctx),
  } satisfies SetupStatus);
}));

/** Every request that creates an account or a session. With a sign-in notice on, none of them runs until it is accepted. */
const NEEDS_CONSENT = new Set(['/setup', '/register', '/login', '/login/mfa', '/passkey/verify', '/reset', '/invite/accept', '/cac']);
authRouter.use((req, _res, next) => {
  const path = req.path.toLowerCase().replace(/\/+$/, '');
  if (req.method === 'POST' && NEEDS_CONSENT.has(path) && consentFor(req.ctx) && req.get('x-vantage-consent') !== '1') {
    return next(forbidden('Read and accept the notice before signing in.', 'consent_required'));
  }
  next();
});

authRouter.post('/setup', wrap(async (req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  const limited = limiters.loginIp.limited(ip);
  if (limited) throw tooMany('Too many attempts from this connection. Try again later.', limited.retryAfter);
  if (userCount(ctx) > 0) throw conflict('Vantage is already set up.', 'already_setup');
  if (ctx.config.production) {
    const supplied = String(req.get('x-vantage-setup-token') || req.body?.setup_token || '');
    if (!safeEqual(sha256(supplied), sha256(ctx.config.setupToken))) { limiters.loginIp.bump(ip); throw forbidden('The deployment setup token is incorrect.', 'setup_locked'); }
  }
  const body = parse(setupSchema, req.body);
  const unitId = slug(body.unit_short_name || body.unit_name);
  if (!unitId) throw badRequest('That unit name produces an empty code.', { fieldErrors: { unit_name: 'Use letters or numbers.' } });
  const hash = await hashPassword(body.password);
  const id = newId();
  ctx.db.transaction(() => {
    // Counted again with the write: two set-ups sent together both pass the first count while their passwords hash.
    if (userCount(ctx) > 0) throw conflict('Vantage is already set up.', 'already_setup');
    ctx.db.prepare(`INSERT INTO users (id, username, email, password_hash, first_name, last_name, middle_initial, rank_id, mos, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, body.username, body.email || null, hash, body.first_name, body.last_name, body.middle_initial || null, body.rank_id || null, body.mos || null, now(), now());
    // The first account owns the service, and the first organization (its first unit founds it, ADR-0006).
    ctx.db.prepare("INSERT INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, 'owner', NULL, ?)").run(id, now());
    ctx.db.prepare('INSERT INTO units (id, code, name, short_name, echelon, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(unitId, unitId, body.unit_name, body.unit_short_name || null, 'command', now());
    claimUnit(ctx, unitId, id, 'unit_created');
    ctx.db.prepare("INSERT INTO org_roles (org_id, user_id, role, granted_by, created_at) SELECT org_id, ?, 'owner', NULL, ? FROM units WHERE id = ?").run(id, now(), unitId);
    ctx.db.prepare('UPDATE organizations SET created_by = ? WHERE id = (SELECT org_id FROM units WHERE id = ?)').run(id, unitId);
    audit(ctx, { actor_id: id, action: 'setup', entity: 'platform', unit_id: unitId, ip });
  }).immediate();
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
  return finishSignIn(req, res, user, 'password', 'setup');
}));

authRouter.post('/register', wrap(async (req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  const open = () => {
    assertPasswordsAccepted(ctx, 'Vantage requires a CAC here. Accounts are created from your Unit Instance’s personnel roster.');
    if (!ctx.runtime.selfRegistration) throw notFound('Self-registration is not enabled. Ask a leader for an invitation.');
    if (userCount(ctx) === 0) throw conflict('The deployment must be initialized before accounts can self-register.', 'setup_required');
  };
  open();
  const limited = limiters.registerIp.limited(ip);
  if (limited) throw tooMany('Too many accounts were requested from this connection. Try again later.', limited.retryAfter, 'registration_throttled');
  limiters.registerIp.bump(ip);
  const body = parse(registrationSchema, req.body);
  // A username named in VANTAGE_PLATFORM_OWNERS is made Lead Vantage Administrator at every start, so nobody may claim
  // one by registering it before its holder does (VANTAGE-SEC-015). It is answered like any taken name.
  if (ctx.config.operatorUsernames.includes(body.username.toLowerCase())) throw badRequest('That username is unavailable.', { fieldErrors: { username: 'That username is unavailable.' } });
  const hash = await hashPassword(body.password);
  // Decided again after the hash (ADR-0035): registration turned off, or the address taken, meanwhile is seen.
  open();
  if (body.rank_id && !ctx.db.prepare('SELECT 1 FROM ranks WHERE id = ?').get(body.rank_id)) throw badRequest('No such rank.', { fieldErrors: { rank_id: 'No such rank.' } });
  if (body.email && ctx.db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(body.email)) throw badRequest('That email is already in use.', { fieldErrors: { email: 'Already in use.' } });
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare(`INSERT INTO users (id, username, email, password_hash, first_name, last_name, middle_initial, rank_id, mos, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, body.username, body.email || null, hash, body.first_name, body.last_name, body.middle_initial || null, body.rank_id || null, body.mos || null, now(), now());
      audit(ctx, { actor_id: id, action: 'self_register', entity: 'user', entity_id: id, subject_id: id, ip });
    }).immediate();
  } catch (error) {
    if (String((error as Error).message).includes('UNIQUE')) throw badRequest('That username is unavailable.', { fieldErrors: { username: 'That username is unavailable.' } });
    throw error;
  }
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
  return finishSignIn(req, res, user, 'password', 'register');
}));

const loginSchema = z.object({ username: z.string().max(40, 'A username is 40 characters or fewer. Sign in with your username, not your email address.'), password: z.string().max(512, 'Too long (limit 512 characters).') });

authRouter.post('/login', wrap(async (req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  assertPasswordsAccepted(ctx);
  const { username, password } = parse(loginSchema, req.body);
  const name = username.trim().toLowerCase();
  const ipLimit = limiters.loginIp.limited(ip);
  if (ipLimit) throw tooMany('Too many sign-in attempts from this connection. Try again later.', ipLimit.retryAfter);
  const row = ctx.db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE AND active = 1').get(name) as UserRow | undefined;
  if (!row) {
    assertNameNotLocked(ctx, name, ip);
    await burnVerification(password);
    limiters.loginIp.bump(ip);
    // A name that matches no account is recorded without it: what somebody typed may be a password, or another person's name.
    audit(ctx, { actor_id: null, action: 'login_failed', ip, detail: 'password; no account has that name' });
    if (name) recordNameFailure(ctx, name, ip);
    throw unauthorized('Username or password is incorrect.', 'bad_credentials');
  }
  assertSignInNotLocked(ctx, row.id, ip);
  if (!(await verifyPassword(password, row.password_hash))) {
    limiters.loginIp.bump(ip);
    audit(ctx, { actor_id: null, action: 'login_failed', subject_id: row.id, ip, detail: 'password' });
    if (recordSignInFailure(ctx, row.id, ip)) assertSignInNotLocked(ctx, row.id, ip);
    throw unauthorized('Username or password is incorrect.', 'bad_credentials');
  }
  const rehash = await rehashIfOld(ctx, row.id, password, row.password_hash);
  // The account as it stands now, not as it stood when the password began to be checked (ADR-0035): a reset, a session
  // wipe or a deactivation meanwhile ends this sign-in, and a second factor turned on meanwhile is asked for.
  const current = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(row.id) as UserRow | undefined;
  if (!current || current.auth_epoch !== row.auth_epoch) {
    audit(ctx, { actor_id: null, action: 'login_failed', subject_id: row.id, ip, detail: 'password; the account changed while it was checked' });
    throw credentialsChanged();
  }
  rehash();
  if (current.totp_enabled) {
    const mfaLimit = limiters.mfaUser.limited(current.id);
    if (mfaLimit) throw tooMany('Too many second-factor failures for this account. Try again later.', mfaLimit.retryAfter);
    // The challenge carries the epoch it was issued under; a reset before it is answered spends it (ADR-0035).
    const { token } = issueToken(ctx, 'login_mfa', { userId: current.id, ttlMinutes: 5, payload: { ip, epoch: current.auth_epoch } });
    return res.json({ ok: false, mfa: 'totp', challenge: token } satisfies MfaChallenge);
  }
  return finishSignIn(req, res, current, 'password');
}));

authRouter.post('/login/mfa', wrap((req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  const { challenge, code } = parse(z.object({ challenge: z.string().max(200), code: z.string().max(20) }), req.body);
  const key = sha256(challenge).slice(0, 16);
  const limited = limiters.mfaToken.limited(key);
  if (limited) throw tooMany('Too many codes tried. Sign in again.', limited.retryAfter);
  const pending = peekToken(ctx, 'login_mfa', challenge);
  if (!pending?.user_id) throw unauthorized('The sign-in challenge expired. Start again.', 'challenge_expired');
  const row = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(pending.user_id) as UserRow | undefined;
  if (!row) throw unauthorized('The sign-in challenge expired. Start again.', 'challenge_expired');
  // A challenge stands only in the epoch it was issued under (ADR-0035): one issued before a reset, a second-factor reset
  // or a session wipe is spent unanswered, and so is one from before the epoch existed.
  if (typeof pending.payload.epoch !== 'number' || pending.payload.epoch !== row.auth_epoch) {
    consumeToken(ctx, 'login_mfa', challenge);
    throw unauthorized('The sign-in challenge expired. Start again.', 'challenge_expired');
  }
  const accountLimit = limiters.mfaUser.limited(row.id);
  if (accountLimit) throw tooMany('Too many second-factor failures for this account. Try again later.', accountLimit.retryAfter);
  assertNotLocked(ctx, row.id);
  const secret = row.totp_secret ? decryptSecret(secretsOf(ctx.config), row.totp_secret) : null;
  const clean = code.replace(/\s+/g, '').toLowerCase();
  const step = secret ? matchTotp(secret, clean) : null;
  const recoveryCode = /^[a-f0-9]{5}-?[a-f0-9]{5}$/.test(clean) ? (clean.includes('-') ? clean : `${clean.slice(0, 5)}-${clean.slice(5)}`) : null;
  // The code is spent, the challenge consumed and a recovery code's use audited in one transaction. If the challenge
  // cannot be consumed (it expired a moment ago, or another request used it), the throw rolls back the spend, so a
  // recovery code is not lost to a challenge that was already gone.
  const factor = ctx.db.transaction((): 'totp' | 'recovery' | null => {
    let spent: 'totp' | 'recovery' | null = null;
    if (step !== null && ctx.db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, -1) < ?').run(step, row.id, step).changes === 1) spent = 'totp';
    else if (recoveryCode) {
      const rc = ctx.db.prepare('SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').get(row.id, sha256(`recovery:${recoveryCode}`)) as { id: string } | undefined;
      if (rc && ctx.db.prepare('UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now(), rc.id).changes === 1) spent = 'recovery';
    }
    if (spent && !consumeToken(ctx, 'login_mfa', challenge)) throw unauthorized('The sign-in challenge expired or was already used. Start again.', 'challenge_expired');
    if (spent === 'recovery') audit(ctx, { actor_id: row.id, action: 'recovery_code_used', ip });
    return spent;
  }).immediate();
  if (!factor) {
    limiters.mfaToken.bump(key);
    limiters.loginIp.bump(ip);
    limiters.mfaUser.bump(row.id);
    audit(ctx, { actor_id: null, action: 'login_failed', subject_id: row.id, ip, detail: 'second factor' });
    if (recordFailure(ctx, row.id, { ip, where: 'second_factor' })) { consumeToken(ctx, 'login_mfa', challenge); assertNotLocked(ctx, row.id); }
    throw unauthorized('That code is not valid.', 'bad_code');
  }
  limiters.mfaUser.clear(row.id);
  return finishSignIn(req, res, row, 'password+totp');
}));

authRouter.post('/passkey/options', wrap(async (req, res) => {
  const ctx = req.ctx;
  // Where a card or the organization's provider is the only way in, a passkey is not another one (register: c06).
  assertPasskeysUsedHere(ctx);
  const ip = clientIp(req);
  const limited = limiters.loginIp.limited(ip);
  if (limited) throw tooMany('Too many sign-in attempts from this connection. Try again later.', limited.retryAfter);
  limiters.loginIp.bump(ip);
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase().slice(0, 40) : null;
  const { options, key } = await authenticationOptions(ctx, username || null);
  res.json({ options, key } satisfies PasskeyOptions);
}));

authRouter.post('/passkey/verify', wrap(async (req, res) => {
  const ctx = req.ctx;
  assertPasskeysUsedHere(ctx);
  const ip = clientIp(req);
  const { key, response } = req.body || {};
  if (typeof key !== 'string' || !response || typeof response !== 'object') throw badRequest('A passkey response is required.');
  let result;
  try { result = await completeAuthentication(ctx, response, key); }
  catch (error) { limiters.loginIp.bump(ip); throw unauthorized((error as Error).message, 'passkey_failed'); }
  const row = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(result.userId) as UserRow | undefined;
  if (!row) throw unauthorized('That account is not active.', 'inactive');
  // Opened under the epoch the passkey's check began in, or not at all (ADR-0035).
  return finishSignIn(req, res, { ...row, auth_epoch: result.epoch }, 'passkey');
}));

authRouter.post('/logout', requireAuth, wrap((req, res) => {
  destroySession(req.ctx, req.sessionId);
  audit(req.ctx, { actor_id: req.user.id, action: 'logout', entity: 'sessions', entity_id: sessionRef(req.sessionId), ip: clientIp(req) });
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.clearCookie(SIGNED_IN_COOKIE, { path: '/' });
  res.json({ ok: true } satisfies Ok);
}));

/** Step-up authentication for sensitive settings. */
authRouter.post('/sudo', requireAuth, wrap(async (req, res) => {
  const ctx = req.ctx;
  // A CAC-only deployment confirms with the card (POST /cac/step-up). A provider-only deployment confirms through the
  // provider: GET /oidc/start?reauth=1 asks it to authenticate the person again, and the return opens the window. A
  // password set before either was made the only way in confirms nothing there.
  if (ctx.config.cac.exclusive) throw forbidden('Confirm with your CAC here.', 'cac_required');
  if (ctx.config.oidc.exclusive) throw forbidden(`Confirm through ${ctx.config.oidc.label} here.`, 'oidc_required');
  const { password } = parse(z.object({ password: z.string().max(512) }), req.body);
  // Failures here count toward the same lockout as sign-in: a stolen session must not become a way to guess the password.
  try { assertNotLocked(ctx, req.user.id); } catch (e) { record(ctx, 'security.step_up', { granted: false, method: 'password' }, { id: req.user.id }); throw e; }
  const row = ctx.db.prepare('SELECT password_hash, auth_epoch FROM users WHERE id = ?').get(req.user.id) as { password_hash: string; auth_epoch: number };
  if (!(await verifyPassword(password, row.password_hash))) {
    record(ctx, 'security.step_up', { granted: false, method: 'password' }, { id: req.user.id });
    if (recordFailure(ctx, req.user.id, { ip: clientIp(req), where: 'step_up' })) assertNotLocked(ctx, req.user.id);
    throw forbidden('Current password is incorrect.', 'bad_password');
  }
  const rehash = await rehashIfOld(ctx, req.user.id, password, row.password_hash);
  const until = ctx.db.transaction(() => {
    // Granted only to a session still live under the epoch the password was checked in (ADR-0035): a reset or a sign-out
    // everywhere while it hashed confirms nothing.
    const at = grantSudo(ctx, req.sessionId, row.auth_epoch);
    rehash();
    // In the trail as the card's is (ADR-0040), or not granted. A wrong password is counted toward the lockout, which is
    // audited, not here.
    audit(ctx, { actor_id: req.user.id, action: 'password_step_up', entity: 'sessions', entity_id: sessionRef(req.sessionId), subject_id: req.user.id, ip: clientIp(req), detail: `until ${at}` });
    // Last, because the locks it lifts in memory would not come back with a rollback.
    clearFailures(ctx, req.user.id);
    return at;
  }).immediate();
  record(ctx, 'security.step_up', { granted: true, method: 'password' }, { id: req.user.id });
  res.json({ ok: true, until } satisfies StepUp);
}));

authRouter.post('/forgot', wrap(async (req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  assertPasswordsAccepted(ctx);
  const limited = limiters.resetIp.limited(ip);
  if (limited) throw tooMany('Too many reset requests. Try again later.', limited.retryAfter);
  limiters.resetIp.bump(ip);
  const { identifier } = parse(z.object({ identifier: z.string().trim().max(254, 'A username or email is 254 characters or fewer.') }), req.body);
  const lookup = identifier.toLowerCase();
  const row = ctx.db.prepare('SELECT id, username, email, first_name FROM users WHERE active = 1 AND (username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE)').get(lookup, lookup) as { id: string; username: string; email: string | null; first_name: string } | undefined;
  // Always respond the same way; never confirm whether an account exists.
  if (row?.email && ctx.mailer.enabled && !limiters.resetUser.limited(row.id)) {
    limiters.resetUser.bump(row.id);
    // An address outside the allowed domains gets no link (refused and audited), and the answer is the same.
    const refused = ctx.mailer.checkRecipient({ to: row.email, subject: RESET_SUBJECT, kind: 'reset', userId: row.id });
    audit(ctx, { actor_id: row.id, action: 'password_reset_requested', subject_id: row.id, ip });
    if (!refused) {
      revokeTokens(ctx, 'reset', row.id);
      const { token, expiresAt } = issueToken(ctx, 'reset', { userId: row.id, email: row.email, ttlMinutes: 30, payload: { ip } });
      const url = `${ctx.config.urls.app}/reset?token=${encodeURIComponent(token)}`;
      const mail = resetMessage({ firstName: row.first_name, username: row.username, url, origin: ctx.config.urls.app });
      void ctx.mailer.send({ to: row.email, subject: mail.subject, text: mail.text, html: mail.html, kind: 'reset', userId: row.id, linkExpiresAt: expiresAt }).catch(() => undefined);
    }
  }
  res.json({ ok: true, emailEnabled: ctx.mailer.enabled } satisfies ForgotPassword);
}));

authRouter.get('/reset', wrap((req, res) => {
  const token = String(req.query.token || '');
  const pending = peekToken(req.ctx, 'reset', token);
  // A sign-in link's email already told its holder the username; saying it again on the page is what makes it usable.
  const signIn = pending?.payload.purpose === 'sign_in' && pending.user_id
    ? req.ctx.db.prepare('SELECT username FROM users WHERE id = ? AND active = 1').get(pending.user_id) as { username: string } | undefined
    : undefined;
  res.json({
    valid: Boolean(pending), email: pending?.email ? pending.email.replace(/^(.).*(@.*)$/, '$1***$2') : null,
    ...(signIn ? { purpose: 'sign_in', username: signIn.username, expiresAt: pending!.expires_at } : {}),
  } satisfies ResetStatus);
}));

/**
 * The reset and invitation links whose password is being hashed right now. Such a link is spent only once its hash is
 * ready, so a second request with it meanwhile is refused at once (asked to try again, for an invitation) rather than
 * costing the server a hash of its own. A link therefore costs at most one hash at a time, however many requests carry
 * it, and the checks made before the hash keep an answer that cannot succeed from costing one at all.
 */
const linksBeingHashed = new Set<string>();
async function hashForLink(kind: 'reset' | 'invite', token: string, password: string, refusal: () => HttpError): Promise<string> {
  const key = `${kind}:${sha256(token)}`;
  if (linksBeingHashed.has(key)) throw refusal();
  linksBeingHashed.add(key);
  try {
    return await hashPassword(password);
  } finally {
    linksBeingHashed.delete(key);
  }
}

authRouter.post('/reset', wrap(async (req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  assertPasswordsAccepted(ctx);
  const { token, password } = parse(z.object({ token: z.string().max(200), password: passwordField }), req.body);
  const invalid = () => badRequest('That reset link is invalid or has expired. Request a new one.');
  // Looked at first, so a link that is no good costs no hash; spent only once the hash is ready, so a link used or
  // replaced while it was made sets nothing.
  if (!peekToken(ctx, 'reset', token)?.user_id) throw invalid();
  const hash = await hashForLink('reset', token, password, invalid);
  // The spent link, the new password, the ended sessions and the audit entry are kept together or not at all: this
  // handler waited for the hash, so no transaction stands around it.
  const userId = ctx.db.transaction((): string => {
    const pending = consumeToken(ctx, 'reset', token);
    if (!pending?.user_id) throw invalid();
    ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hash, now(), pending.user_id);
    invalidateUserSessions(ctx, pending.user_id);
    audit(ctx, { actor_id: pending.user_id, action: 'password_reset', subject_id: pending.user_id, ip });
    // A reset link proves the mailbox, so it is also the way out of a lock somebody else's guesses put on the account.
    // Last, because the locks it lifts in memory would not come back with a rollback.
    clearFailures(ctx, pending.user_id);
    return pending.user_id;
  }).immediate();
  const row = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(userId) as UserRow | undefined;
  if (!row) throw badRequest('That account is not active.');
  if (row.totp_enabled) {
    const { token: challenge } = issueToken(ctx, 'login_mfa', { userId: row.id, ttlMinutes: 5, payload: { ip, epoch: row.auth_epoch } });
    return res.json({ ok: false, mfa: 'totp', challenge } satisfies MfaChallenge);
  }
  return finishSignIn(req, res, row, 'password', 'password_reset_login');
}));

const UNIT_GONE = 'The unit in that invitation no longer exists. Ask your leader for a new one.';

/** Does the invitation name a unit that has been archived since it was sent? One that names no unit promises none. */
const unitGone = (ctx: AppContext, pending: TokenRow) =>
  Boolean(pending.payload.unit_id) && !ctx.db.prepare('SELECT 1 FROM units WHERE id = ? AND active = 1').get(String(pending.payload.unit_id));

authRouter.get('/invite', wrap((req, res) => {
  const ctx = req.ctx;
  const pending = peekToken(ctx, 'invite', String(req.query.token || ''));
  if (!pending || unitGone(ctx, pending)) return res.json({ valid: false } satisfies InviteStatus);
  const unit = pending.payload.unit_id ? (ctx.db.prepare('SELECT name, short_name FROM units WHERE id = ?').get(String(pending.payload.unit_id)) as { name: string; short_name: string | null } | undefined) : undefined;
  const inviter = pending.created_by ? (ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(pending.created_by) as { first_name: string; last_name: string } | undefined) : undefined;
  // An invitation's payload is the one POST /org/units/:unitId/invites wrote.
  res.json({ valid: true, email: pending.email, unit: unit ? unit.short_name || unit.name : null, invitedBy: inviter ? `${inviter.first_name} ${inviter.last_name}` : null, suggested: pending.payload as unknown as InvitePayload } satisfies InviteStatus);
}));

authRouter.post('/invite/accept', wrap(async (req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  // A new account here is a password account. Where only a card or the provider signs in, the invited person signs in
  // that way and accepts the invitation into the account it opens (POST /invite/claim).
  assertPasswordsAccepted(ctx, 'Vantage requires a CAC here. Sign in with your card, then accept the invitation.');
  const body = parse(z.object({ token: z.string().max(200), username: usernameField, password: passwordField, first_name: requiredText(80), last_name: requiredText(80), rank_id: z.string().max(12).nullish(), mos: z.string().max(12).nullish(), email: emailField.optional() }), req.body);
  const pending = peekToken(ctx, 'invite', body.token);
  if (!pending) throw badRequest('That invitation is invalid or has expired. Ask your leader for a new one.');
  const refuse = () => {
    // Someone who already has an account keeps it: a second one would split their record and history in two (ADR-0009).
    // The invitation was sent to this account or address, so its holder already knows of the account.
    if (pending.user_id || (pending.email && ctx.db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(pending.email))) {
      throw conflict('You already have a Vantage account. Sign in to it and accept the invitation there, so your record and history stay in one account.', 'account_exists');
    }
    // Said to someone new as it is to someone with an account: the account opened here would belong to no unit.
    if (unitGone(ctx, pending)) throw badRequest(UNIT_GONE);
    // An invitation link sent to no address takes the address its holder gives, which no other account may have.
    if (!pending.email && body.email && ctx.db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(body.email)) {
      throw badRequest('That username or email is already in use.', { fieldErrors: { email: 'Unavailable.' } });
    }
    if (ctx.db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(body.username)) throw badRequest('That username is taken.', { fieldErrors: { username: 'Unavailable.' } });
    if (body.rank_id && !ctx.db.prepare('SELECT 1 FROM ranks WHERE id = ?').get(body.rank_id)) throw badRequest('No such rank.', { fieldErrors: { rank_id: 'No such rank.' } });
  };
  // Checked before the hash, so an answer that cannot succeed costs nothing and an invitation link cannot be used to
  // make hash after hash; checked again once it is ready, against the accounts as they are then (ADR-0035). The
  // invitation is spent with the write, so one used meanwhile opens nothing.
  refuse();
  const hash = await hashForLink('invite', body.token, body.password, () => badRequest('That invitation is being accepted right now. Wait a moment, then try again.'));
  refuse();
  const email = pending.email || body.email || null;
  const id = newId();
  try {
    ctx.db.transaction(() => {
      if (!consumeToken(ctx, 'invite', body.token)) throw badRequest('That invitation was just used. Ask your leader for a new one.');
      ctx.db.prepare(`INSERT INTO users (id, username, email, password_hash, first_name, last_name, rank_id, mos, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, body.username, email, hash, body.first_name, body.last_name, body.rank_id || null, body.mos || null, now(), now());
      const unitId = pending.payload.unit_id ? String(pending.payload.unit_id) : null;
      if (unitId && ctx.db.prepare('SELECT 1 FROM units WHERE id = ? AND active = 1').get(unitId)) {
        addMember(ctx, id, unitId, { invitedBy: pending.created_by, primary: true, billet: pending.payload.billet ? String(pending.payload.billet) : null, reason: 'invitation' });
        const roleId = pending.payload.role_id ? String(pending.payload.role_id) : null;
        const role = roleId ? ctx.db.prepare('SELECT name, permissions FROM roles WHERE id = ? AND unit_id = ?').get(roleId, unitId) as { name: string; permissions: number } | undefined : undefined;
        if (roleId && !role) noteRoleGone(ctx, pending.created_by, id, unitId, { ip });
        // A new password account is one its inviter opened: a role that reads records waits until it signs in as its own.
        if (roleId && role && mayCarryRole(ctx, pending.created_by, id, unitId, role, id, { ip })) {
          ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(id, roleId, unitId, pending.created_by, now());
        }
      }
      audit(ctx, { actor_id: id, action: 'invite_accepted', entity: 'user', entity_id: id, subject_id: id, unit_id: unitId, ip });
    }).immediate();
  } catch (error) {
    if (String((error as Error).message).includes('UNIQUE')) throw badRequest('That username or email is already in use.', { fieldErrors: { username: 'Unavailable.' } });
    throw error;
  }
  const row = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
  return finishSignIn(req, res, row, 'password', 'invite_login');
}));

/**
 * Accepts an invitation into the account already signed in: the same person, the same record, a new membership
 * (ADR-0009). This is how someone who transfers joins their new command without a second account. An invitation sent
 * to an address is for the account that holds that address, and one sent by username is for that account. Joining another
 * Unit Instance widens who governs the account, so it asks for a recent sign-in or confirmation.
 */
authRouter.post('/invite/claim', requireAuth, requireSudo, wrap((req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  const { token } = parse(z.object({ token: z.string().max(200) }), req.body);
  const pending = peekToken(ctx, 'invite', token);
  if (!pending) throw badRequest('That invitation is invalid or has expired. Ask your leader for a new one.');
  if (pending.user_id && pending.user_id !== req.user.id) throw forbidden('This invitation was sent to another account. Sign in with that account, or ask your leader to invite this one.', 'invite_other_account');
  if (!pending.user_id && pending.email && (req.user.email || '').toLowerCase() !== pending.email.toLowerCase()) {
    throw forbidden('This invitation was sent to another address. Sign in with the account that uses that address, or ask your leader to invite this one.', 'invite_other_account');
  }
  const unitId = pending.payload.unit_id ? String(pending.payload.unit_id) : null;
  const unit = unitId ? ctx.db.prepare('SELECT id, name, short_name FROM units WHERE id = ? AND active = 1').get(unitId) as { id: string; name: string; short_name: string | null } | undefined : undefined;
  if (!unit) throw badRequest(UNIT_GONE);
  if (ctx.db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = ?').get(req.user.id, unit.id)) throw conflict(`You already belong to ${unit.short_name || unit.name}.`, 'already_member');
  const role = pending.payload.role_id ? ctx.db.prepare('SELECT id, name, permissions FROM roles WHERE id = ? AND unit_id = ?').get(String(pending.payload.role_id), unit.id) as { id: string; name: string; permissions: number } | undefined : undefined;
  // An invitation you sent cannot be your own way into a role that reads records, as with your own join code.
  if (role && pending.created_by === req.user.id) guardSelfReach(ctx, req.user, scopeFor(ctx, req.user), unit.id, role.permissions, req.user.id, `Accepting your own invitation for ${role.name}`);
  ctx.db.transaction(() => {
    if (!consumeToken(ctx, 'invite', token)) throw badRequest('That invitation was just used. Ask your leader for a new one.');
    addMember(ctx, req.user.id, unit.id, { invitedBy: pending.created_by, primary: true, billet: pending.payload.billet ? String(pending.payload.billet) : null, reason: 'invitation' });
    if (pending.payload.role_id && !role) noteRoleGone(ctx, pending.created_by, req.user.id, unit.id, { ip });
    if (role && mayCarryRole(ctx, pending.created_by, req.user.id, unit.id, role, req.user.id, { ip })) ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(req.user.id, role.id, unit.id, pending.created_by, now());
  })();
  const primary = Boolean((ctx.db.prepare('SELECT is_primary FROM unit_members WHERE user_id = ? AND unit_id = ?').get(req.user.id, unit.id) as { is_primary: number }).is_primary);
  audit(ctx, { actor_id: req.user.id, action: 'invite_accepted', entity: 'user', entity_id: req.user.id, subject_id: req.user.id, unit_id: unit.id, ip, detail: `existing account${primary ? '; primary unit' : ''}` });
  res.json({ ok: true, unit_id: unit.id, unit_name: unit.short_name || unit.name, primary } satisfies InviteClaimed);
}));

/** Where a failed organization sign-in lands: the sign-in page of the face it started from, with the reason. */
function signInPage(req: Request, res: Response, code: string): string {
  const faces = facesOf(res);
  const base = faces.has('console') && !faces.has('app') ? '/' : '/login';
  return `${base}?sso_error=${encodeURIComponent(code)}`;
}

/** A path on this host to return to after signing in; anything else (another host, a scheme) is ignored. */
const localPath = (value: unknown): string | null => {
  const v = typeof value === 'string' ? value : '';
  return /^\/(?!\/)[^\\\s]*$/.test(v) ? v.slice(0, 300) : null;
};

/** The face an organization sign-in begins and must end on: the console on a host of its own, else the app. */
const oidcFace = (res: Response): Face => {
  const faces = facesOf(res);
  return faces.has('console') && !faces.has('app') ? 'console' : 'app';
};

/** Sends the browser to the organization's identity provider, bound to this browser by a short-lived cookie (ADR-0035). */
authRouter.get('/oidc/start', wrap(async (req, res) => {
  const ctx = req.ctx;
  if (!ctx.config.oidc.enabled) throw notFound('Organization sign-in is not enabled here.');
  const face = oidcFace(res);
  // The provider returns to the configured address, and the binding cookie belongs to one host, so a sign-in begun under
  // any other name (an alias, an IP, the platform's own hostname, an admin-only host) first moves to that address. The
  // target comes from configuration, never from the request's Host, so this is no open redirect. Names are compared
  // without ports, as cookies are. A browser moves once (`moved=1`): having followed an absolute redirect to the
  // configured address it is there, whatever Host a proxy in front then hands on, and asking it to move again would
  // send it round for ever.
  const canonical = new URL(redirectUri(ctx, face));
  if (String(req.hostname || '').toLowerCase() !== canonical.hostname.toLowerCase() && req.query.moved !== '1') {
    const target = new URL(`${canonical.origin}${req.originalUrl}`);
    target.searchParams.set('moved', '1');
    if (target.origin === canonical.origin) return res.redirect(302, target.toString());
  }
  const ip = clientIp(req);
  const limited = limiters.loginIp.limited(ip);
  if (limited) return res.redirect(302, signInPage(req, res, 'throttled'));
  limiters.loginIp.bump(ip);
  // Confirming it is you (the step-up dialog) asks the provider to authenticate the person again instead of returning
  // the session it already holds. The notice was accepted when the session asking was opened, so it is not asked twice.
  const reauth = req.query.reauth === '1';
  const signedIn = reauth && Boolean(resolveSession(ctx, req.cookies?.[SESSION_COOKIE] as string | undefined, { touch: false }));
  const consented = req.query.consent === '1' || signedIn;
  // The notice is accepted on the sign-in page before the browser leaves for the provider; the answer rides in the state.
  if (consentFor(ctx) && !consented) return res.redirect(302, signInPage(req, res, 'consent_required'));
  const options = cookieOptions(req);
  const name = browserCookieName(options.secure);
  // Tabs of one browser share its binding, so a sign-in begun in each can finish in each.
  const presented = req.cookies?.[name];
  const browser = isBrowserBinding(presented) ? presented : newBrowserBinding();
  try {
    const url = await startSignIn(ctx, { face, consented, returnTo: localPath(req.query.return), browser, reauth });
    res.cookie(name, browser, { ...options, maxAge: STATE_MINUTES * 60_000 });
    res.redirect(302, url);
  } catch (error) {
    if (!(error instanceof OidcError)) throw error;
    audit(ctx, { action: 'oidc_rejected', ip, detail: `${error.code}: ${error.message}`.slice(0, 300) });
    res.redirect(302, signInPage(req, res, error.code));
  }
}));

authRouter.get('/oidc/callback', wrap(async (req, res) => {
  const ctx = req.ctx;
  if (!ctx.config.oidc.enabled) throw notFound('Organization sign-in is not enabled here.');
  const ip = clientIp(req);
  const q = req.query as Record<string, string | undefined>;
  const options = cookieOptions(req);
  const name = browserCookieName(options.secure);
  const browser = typeof req.cookies?.[name] === 'string' ? String(req.cookies[name]) : null;
  // The binding goes once this browser has no sign-in left to finish; another tab's still needs it.
  const settle = () => { if (browser && !browserHasPending(ctx, browser)) res.clearCookie(name, options); };
  try {
    const done = await completeSignIn(ctx, { code: q.code, state: q.state, error: q.error, error_description: q.error_description }, { browser, face: oidcFace(res) });
    const account = resolveOidcAccount(ctx, done.claims, (linked) => {
      const e = linked.ended;
      const ended = e ? [e.password && 'its password', e.passkeys && `${e.passkeys} passkey${e.passkeys === 1 ? '' : 's'}`, e.secondFactor && 'its second factor', e.links && `${e.links} unused link${e.links === 1 ? '' : 's'}`, e.sessions && `${e.sessions} session${e.sessions === 1 ? '' : 's'}`].filter(Boolean) : [];
      const how = e ? `; found by its ${e.by === 'edipi' ? 'EDIPI' : 'address'}, so every other way in ended${ended.length ? `: ${ended.join(', ')}` : ''}` : '';
      audit(ctx, { actor_id: linked.userId, action: linked.provisioned ? 'oidc_provisioned' : 'oidc_linked', subject_id: linked.userId, ip, detail: `${done.claims.iss} ${done.claims.sub}${how}`.slice(0, 300) });
    });
    const user = ctx.db.prepare('SELECT id, must_change_password, auth_epoch FROM users WHERE id = ? AND active = 1').get(account.userId) as { id: string; must_change_password: number; auth_epoch: number } | undefined;
    if (!user) throw new OidcError('That account is not active.', 'oidc_inactive');
    // The enterprise provider asserting the EDIPI the account carries proves it, as the card does (ADR-0009).
    const asserted = ctx.config.oidc.edipiClaim ? String(done.claims[ctx.config.oidc.edipiClaim] ?? '').trim() : '';
    if (/^\d{10}$/.test(asserted)) markEdipiVerified(ctx, user.id, asserted);
    // A provider can return a session it opened hours ago without asking for anything. That return signs the person in,
    // but opens the step-up window only when the provider says it authenticated them within that window (register:
    // step-up-granted-by-any-sign-in). Otherwise a sensitive change asks again, as after any later moment.
    const authTime = typeof done.claims.auth_time === 'number' ? done.claims.auth_time : null;
    const fresh = authTime !== null && Date.now() / 1000 - authTime <= limitOf(ctx, 'stepUpMinutes') * 60;
    openSession(req, res, user, 'oidc', 'login', { consented: done.consented, sudo: fresh });
    settle();
    res.redirect(302, done.returnTo || '/');
  } catch (error) {
    const code = error instanceof OidcError ? error.code : error instanceof HttpError ? error.code : null;
    if (!code) throw error;
    settle();
    limiters.loginIp.bump(ip);
    // The owner reads the reason in the audit log; the browser is only told the code.
    audit(ctx, { action: 'oidc_rejected', ip, detail: `${code}: ${(error as Error).message}`.slice(0, 300) });
    res.redirect(302, signInPage(req, res, code));
  }
}));

/**
 * A card's common name usually ends in the holder's EDIPI (LAST.FIRST.MI.1234567890). Audit detail keeps the name and
 * only the last four digits of any EDIPI, as the screens show it (VANTAGE-SEC-006): the trail is read by people who
 * never need the whole number, and the account it belongs to is already on the entry.
 */
function maskedCommonName(cn: string | null | undefined): string {
  return cn ? cn.replace(/\d{10}/g, (run) => maskEdipi(run)) : '(none)';
}

authRouter.post('/cac', wrap((req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  if (ctx.config.cac.mode === 'off') throw notFound('Certificate sign-in is not enabled here.');

  const limited = limiters.loginIp.limited(ip);
  if (limited) throw tooMany('Too many sign-in attempts from this connection. Try again later.', limited.retryAfter);

  let identity;
  try {
    identity = presentedCertificate(req, ctx.config.cac);
  } catch (error) {
    limiters.loginIp.bump(ip);
    if (error instanceof CacError) {
      audit(ctx, { action: 'cac_rejected', ip, detail: error.code });
      throw unauthorized(error.message, error.code);
    }
    throw error;
  }
  if (!identity) {
    if (forgedCertificateHeader(req, ctx.config.cac)) {
      limiters.loginIp.bump(ip);
      audit(ctx, { action: 'cac_rejected', ip, detail: 'cac_header_without_gateway_secret' });
    }
    throw unauthorized('No card was presented. Check the card is in the reader, then try again.', 'cac_no_certificate');
  }
  // During maintenance a card signs in an account that already exists. Making one from the roster waits, as registration does.
  if (ctx.runtime.maintenance && !ctx.db.prepare('SELECT 1 FROM users WHERE edipi = ?').get(identity.edipi)) {
    throw new HttpError(503, maintenanceNotice(ctx), 'maintenance');
  }

  let resolution;
  try {
    resolution = resolveAccount(ctx, identity);
  } catch (error) {
    if (error instanceof CacError) {
      limiters.loginIp.bump(ip);
      audit(ctx, { action: 'cac_rejected', ip, detail: `${error.code} edipi=${maskEdipi(identity.edipi)}` });
      throw unauthorized(error.message, error.code);
    }
    throw error;
  }

  const row = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(resolution.userId) as UserRow | undefined;
  if (!row) throw unauthorized('That account is not active.', 'cac_inactive');

  limiters.loginIp.clear(ip);
  if (resolution.provisioned) {
    audit(ctx, { actor_id: row.id, action: 'cac_provisioned', subject_id: row.id, ip, detail: `edipi=${maskEdipi(identity.edipi)} from roster` });
  }
  audit(ctx, {
    actor_id: row.id, action: 'cac_verified', ip,
    detail: `edipi=${maskEdipi(identity.edipi)} cn=${maskedCommonName(identity.commonName)} issuer=${identity.issuer ?? '(none)'} serial=${identity.serial ?? '(none)'}`,
  });
  // The card proved the EDIPI the account carries; from here only Vantage support moves it (ADR-0009).
  markEdipiVerified(ctx, row.id, identity.edipi);
  return finishSignIn(req, res, row, 'cac');
}));

/**
 * Confirms it is you with your card instead of a password, for the ten minutes a sensitive change asks for. The card
 * must carry the EDIPI the signed-in account carries: somebody else's valid card is not you. Accounts a card or the
 * roster created have no password, so without this they could never confirm anything.
 */
authRouter.post('/cac/step-up', requireAuth, wrap((req, res) => {
  const ctx = req.ctx;
  const ip = clientIp(req);
  if (ctx.config.cac.mode === 'off') throw notFound('Certificate sign-in is not enabled here.');
  const limited = limiters.loginIp.limited(ip);
  if (limited) throw tooMany('Too many attempts from this connection. Try again later.', limited.retryAfter);
  const refuse = (code: string, message: string, detail: string) => {
    limiters.loginIp.bump(ip);
    record(ctx, 'security.step_up', { granted: false, method: 'cac' }, { id: req.user.id });
    audit(ctx, { actor_id: req.user.id, action: 'cac_step_up_refused', subject_id: req.user.id, ip, detail: `${code}${detail ? ` ${detail}` : ''}` });
    // 403, not 401: the session is fine, and a 401 would sign the browser out.
    return forbidden(message, code);
  };
  let identity;
  try {
    identity = presentedCertificate(req, ctx.config.cac);
  } catch (error) {
    if (error instanceof CacError) throw refuse(error.code, error.message, '');
    throw error;
  }
  if (!identity && forgedCertificateHeader(req, ctx.config.cac)) throw refuse('cac_no_certificate', 'No card was presented. Check the card is in the reader, then try again.', 'cac_header_without_gateway_secret');
  if (!identity) throw forbidden('No card was presented. Check the card is in the reader, then try again.', 'cac_no_certificate');
  const own = (ctx.db.prepare('SELECT edipi FROM users WHERE id = ?').get(req.user.id) as { edipi: string | null }).edipi;
  if (!own) throw refuse('cac_unlinked', 'No card is linked to your account, so it cannot confirm it is you. Ask your administrator to link it.', `edipi=${maskEdipi(identity.edipi)}`);
  if (identity.edipi !== own) throw refuse('cac_mismatch', 'That card belongs to a different account.', `edipi=${maskEdipi(identity.edipi)}`);
  limiters.loginIp.clear(ip);
  markEdipiVerified(ctx, req.user.id, identity.edipi);
  const until = grantSudo(ctx, req.sessionId);
  record(ctx, 'security.step_up', { granted: true, method: 'cac' }, { id: req.user.id });
  audit(ctx, { actor_id: req.user.id, action: 'cac_step_up', entity: 'sessions', entity_id: sessionRef(req.sessionId), subject_id: req.user.id, ip, detail: `edipi=${maskEdipi(identity.edipi)} issuer=${identity.issuer ?? '(none)'} serial=${identity.serial ?? '(none)'}` });
  res.json({ ok: true, until } satisfies StepUp);
}));
