import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { wrap, wrapOutsideTransaction, parse, clientIp } from '../lib/http.ts';
import { HttpError, forbidden, notFound, tooMany } from '../lib/errors.ts';
import { requireAuth } from '../auth/middleware.ts';
import { limiters } from '../auth/limiter.ts';
import { resolveSession, destroySession, sessionRef, SESSION_COOKIE } from '../auth/sessions.ts';
import { finishSignIn } from './auth.ts';
import { audit, verifyAuditChain } from '../services/audit.ts';
import { buildInventory } from '../services/privacyInventory.ts';
import { verifyAllCases } from '../services/caseSeal.ts';
import { createWorkspace, demoStatus, workspaceOf, purgeWorkspace, sampleSheet, type Persona } from '../services/demo.ts';
import type { DemoGovernance } from '../../shared/api/demo.ts';
import type { AppContext } from '../context.ts';

export const demoRouter = Router();

demoRouter.use((req, _res, next) => (req.ctx.config.accessMode === 'demo' ? next() : next(notFound('No such API route.'))));

demoRouter.get('/status', wrap((req, res) => {
  const session = resolveSession(req.ctx, req.cookies?.[SESSION_COOKIE]);
  res.json(demoStatus(req.ctx, session?.user.id ?? null));
}));

// Starting a workspace removes the expired ones, with foreign keys off, which a transaction would ignore.
demoRouter.post('/start', wrapOutsideTransaction((req, res) => {
  if (!req.get('x-vantage-client')) throw forbidden('Request rejected: missing client header.', 'csrf');
  const ip = clientIp(req);
  const limited = limiters.registerIp.limited(ip);
  if (limited) throw tooMany('Too many demo workspaces from this connection. Try again shortly.', limited.retryAfter, 'demo_throttled');
  limiters.registerIp.bump(ip);
  const ws = createWorkspace(req.ctx);
  const user = req.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(ws.persona_user_id) as { id: string; must_change_password: number; auth_epoch: number };
  return finishSignIn(req, res, user, 'demo', 'demo_start');
}));

const personaSchema = z.object({ persona: z.enum(['marine', 'leader']) });

demoRouter.post('/persona', requireAuth, wrap((req, res) => {
  const { persona } = parse(personaSchema, req.body);
  const ws = workspaceOf(req.ctx, req.user.id);
  if (!ws) throw forbidden('Only a demo persona can switch personas.');
  const targetId = (persona as Persona) === 'leader' ? ws.leader_user_id : ws.persona_user_id;
  const target = req.ctx.db.prepare('SELECT * FROM users WHERE id = ? AND demo_workspace_id = ?').get(targetId, ws.id) as { id: string; must_change_password: number; auth_epoch: number } | undefined;
  if (!target) throw notFound('That persona is gone. Reset the demo.');
  destroySession(req.ctx, req.sessionId);
  // The session it ends, named as the sessions list names it (ADR-0040); the one it opens is in its sign-in entry.
  audit(req.ctx, { actor_id: req.user.id, action: 'demo_persona', entity: 'sessions', entity_id: sessionRef(req.sessionId), subject_id: target.id, unit_id: ws.unit_id, detail: persona });
  return finishSignIn(req, res, target, 'demo', 'demo_persona');
}));

demoRouter.post('/reset', requireAuth, wrapOutsideTransaction((req, res) => {
  const ws = workspaceOf(req.ctx, req.user.id);
  if (!ws) throw forbidden('Only a demo persona can reset the demo.');
  destroySession(req.ctx, req.sessionId);
  purgeWorkspace(req.ctx, ws.id);
  const fresh = createWorkspace(req.ctx);
  const user = req.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(fresh.persona_user_id) as { id: string; must_change_password: number; auth_epoch: number };
  return finishSignIn(req, res, user, 'demo', 'demo_start');
}));

/**
 * The Unit Manager console is not part of the demo (it is instance-wide, and every visitor shares the instance). What it
 * governs can still be shown: the privacy inventory is derived from the schema, so it says nothing about any visitor.
 */
demoRouter.get('/governance', requireAuth, wrap((req, res) => {
  res.json(demoGovernance(req.ctx));
}));

/**
 * The governance page's answer, worked out at most once a minute. Its checks walk every case history and the whole audit
 * trail, and anyone may start a demo, so working them out for every request would let one visitor keep the server busy.
 * Nothing in the answer belongs to a visitor, so every visitor shares it.
 */
let governance: { ctx: AppContext; at: number; body: DemoGovernance } | null = null;
export const GOVERNANCE_FRESH_MS = 60_000;
export function demoGovernance(ctx: AppContext, nowMs = Date.now()): DemoGovernance {
  if (governance && governance.ctx === ctx && nowMs - governance.at < GOVERNANCE_FRESH_MS) return governance.body;
  const inventory = buildInventory(ctx);
  const body = {
    inventory: { ...inventory, tables: inventory.tables.map((t) => ({ ...t, rows: null })) },
    caseHistories: verifyAllCases(ctx).ok,
    auditChain: verifyAuditChain(ctx).ok,
  } satisfies DemoGovernance;
  governance = { ctx, at: nowMs, body };
  return body;
}

/** The synthetic sheet a section lead can import, to watch a tasker arrive. */
demoRouter.get('/sample.csv', requireAuth, wrap((_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="FY26-Q4-UMT-batch-2 (synthetic).csv"');
  res.send(sampleSheet());
}));

const DEMO_CLOSED: Array<[string, RegExp]> = [
  ['POST', /^\/api\/auth\/(login|login\/mfa|register|setup|forgot|reset|invite\/accept|cac|passkey\/options|passkey\/verify|sudo)$/],
  ['*', /^\/api\/me\/(password|mfa|passkeys|email)/],
  ['*', /^\/api\/admin\//],
  ['*', /^\/api\/(public-)?support\//],
  ['POST', /^\/api\/org\/units$/],
  ['*', /^\/api\/org\/units\/[^/]+\/(members|invites|join-codes|owner)/],
  ['*', /^\/api\/org\/(join-codes|invites|directory)/],
  ['*', /^\/api\/org\/team\/[^/]+\/(deactivate|reactivate|reset-mfa|temporary-password|logout|operator)/],
  ['*', /^\/api\/correspondence\/connectors/],
  ['POST', /^\/api\/ai\//],
];

export function demoGuard(req: Request, _res: Response, next: NextFunction) {
  if (req.ctx.config.accessMode !== 'demo') return next();
  const path = req.path.toLowerCase().replace(/\/+$/, '');
  for (const [method, pattern] of DEMO_CLOSED) {
    if ((method === '*' || method === req.method) && pattern.test(path)) {
      return next(new HttpError(403, 'That is not part of the synthetic demo. Sign-in, accounts and administration are evaluated on an accounts-mode instance.', 'demo_mode'));
    }
  }
  next();
}
