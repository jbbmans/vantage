import type { NextFunction, Request, Response } from 'express';
import type { AppContext } from '../context.ts';
import { resolveSession, SESSION_COOKIE } from './sessions.ts';
import { limiters } from './limiter.ts';
import { HttpError, unauthorized, forbidden } from '../lib/errors.ts';
import type { PlatformPermission } from '../../shared/permissions.ts';
import { maintenanceNotice } from '../services/maintenance.ts';
import { limitOf } from '../services/limits.ts';
import { restsOnInstanceAuthority, type Scope } from '../authz/scope.ts';
import { requestZone } from '../lib/zone.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * A change sent by a page on another site. The client header and the SameSite cookie already stop one in a current
 * browser; this is the third check. A browser says where a request came from in Sec-Fetch-Site, and an older one in
 * Origin, whose host must then be this one. A request with neither (a script, a test) is judged by the other checks.
 */
export function fromAnotherSite(req: Request): boolean {
  const site = req.get('sec-fetch-site');
  if (site) return site === 'cross-site';
  const origin = req.get('origin');
  if (!origin || origin === 'null') return Boolean(origin);
  try { return new URL(origin).hostname !== req.hostname; } catch { return true; }
}

export function attachContext(ctx: AppContext) {
  return (req: Request, _res: Response, next: NextFunction) => { req.ctx = ctx; next(); };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  // A request can pass more than one router that requires a session: /api/platform and /api/orgs are reached through
  // the catch-all /api router first. The session was resolved and the change counted the first time; counting again
  // halved the change limit on those routes (VANTAGE-SEC-005).
  if (req.user && req.sessionId) return next();
  const ctx = req.ctx;
  const header = req.get('authorization') || '';
  const bearer = ctx.config.test && header.startsWith('Bearer ') ? header.slice(7) : null;
  const token = bearer || (req.cookies?.[SESSION_COOKIE] as string | undefined);
  // A background poll says so, and does not count as the person being active.
  const resolved = resolveSession(ctx, token, { touch: req.get('x-vantage-background') !== '1' });
  if (!resolved) return next(unauthorized());
  if (!bearer && !SAFE.has(req.method) && !req.get('x-vantage-client')) return next(new HttpError(403, 'Request rejected: missing client header.', 'csrf'));
  if (!bearer && !SAFE.has(req.method) && fromAnotherSite(req)) return next(new HttpError(403, 'Request rejected: it came from another site.', 'csrf'));
  if (!SAFE.has(req.method)) {
    const limited = limiters.mutations.limited(resolved.user.id, limitOf(ctx, 'changesPer15Minutes'));
    if (limited) return next(new HttpError(429, 'Too many changes in a short period. Try again later.', 'mutation_throttled', { retryAfter: limited.retryAfter }));
    limiters.mutations.bump(resolved.user.id);
  }
  if (resolved.user.must_change_password) {
    const allowed = ['/api/me', '/api/me/password', '/api/auth/logout'];
    if (!allowed.includes(req.originalUrl.split('?')[0])) return next(new HttpError(403, 'Change the temporary password before using Vantage.', 'password_change_required'));
  }
  if (ctx.runtime.maintenance && !resolved.user.platform.length) {
    // Announcements stay readable, so the page can say when the service opens again (ADR-0053).
    const allowed = ['/api/me', '/api/me/announcements', '/api/auth/logout', '/api/auth/sudo'];
    if (!allowed.includes(req.originalUrl.split('?')[0])) return next(new HttpError(503, maintenanceNotice(ctx), 'maintenance'));
  }
  req.user = resolved.user;
  // Where the page is, for the days of a person who saved no zone of their own (zoneOf).
  const zone = requestZone(req.get('x-vantage-zone'));
  if (zone) req.user.deviceZone = zone;
  req.sessionId = resolved.session.id;
  req.sessionRow = resolved.session;
  // The client warns before an idle sign-out instead of losing what the person was typing.
  res.setHeader('X-Session-Expires', resolved.session.expires_at);
  next();
}

/**
 * Reads from the Vantage Administrator and Unit Manager consoles, per person (ADR-0013). Each page asks for a handful of
 * things and polls a few; a script walking every account, member or entry of the audit trail asks for thousands. Changes
 * are counted by requireAuth's own limit. Runs after requireAuth.
 */
export function limitConsoleReads(req: Request, _res: Response, next: NextFunction) {
  if (!SAFE.has(req.method) || !req.user) return next();
  const limited = limiters.consoleReads.limited(req.user.id, limitOf(req.ctx, 'consoleReadsPer15Minutes'));
  if (limited) return next(new HttpError(429, 'Too many requests from this console in a short period. Wait a few minutes and try again.', 'reads_throttled', { retryAfter: limited.retryAfter }));
  limiters.consoleReads.bump(req.user.id);
  next();
}

/** A Vantage staff action: the account holds a platform role that carries this permission (ADR-0006). */
export const requirePlatform = (permission: PlatformPermission) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user?.platformPermissions.includes(permission)) return next(forbidden('That is a Vantage staff action.', 'not_staff'));
  next();
};

/** Step-up: the session must have re-authenticated recently. requireSudo is this as a route's guard. */
export function assertSudo(req: Request): void {
  const until = req.sessionRow?.sudo_until;
  if (!until || new Date(until).getTime() < Date.now()) throw new HttpError(403, 'Confirm your password to continue.', 'sudo_required');
}

export function requireSudo(req: Request, _res: Response, next: NextFunction) {
  try { assertSudo(req); } catch (error) { return next(error); }
  next();
}

/**
 * A unit change made on Unit Instance authority asks for step-up, as the Unit Manager console does (ADR-0040): when every
 * unit it could rest on is one the caller reaches through a Unit Instance role and not the chain of command. A change that
 * needs several units at once calls this for each.
 */
export function stepUpOnInstanceAuthority(req: Request, scope: Scope, unitIds: ReadonlyArray<string | null | undefined>): void {
  const units = unitIds.filter((u): u is string => Boolean(u));
  if (units.length && units.every((u) => restsOnInstanceAuthority(scope, u))) assertSudo(req);
}
