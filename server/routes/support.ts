import { Router } from 'express';
import { z } from 'zod';
import { text } from '../../shared/schemas.ts';
import { wrap, parse, clientIp, requestName } from '../lib/http.ts';
import { forbidden } from '../lib/errors.ts';
import { requireAuth } from '../auth/middleware.ts';
import { scopeFor } from '../authz/scope.ts';
import { limiters } from '../auth/limiter.ts';
import {
  raiseTicket, listTickets, ticketDetail, replyToTicket, updateTicket, worksQueue,
  TICKET_STATES, TICKET_CATEGORIES, TICKET_PRIORITIES,
} from '../services/support.ts';
import type { HelpRequested, SupportTicket, SupportTicketDetail, SupportTickets } from '../../shared/api/support.ts';

export const supportRouter = Router();

const raiseSchema = z.object({
  subject: text(200),
  body: text(8000),
  category: z.enum(TICKET_CATEGORIES).optional(),
  unit_id: z.string().max(64).nullable().optional(),
});

export const publicSupportRouter = Router();
publicSupportRouter.post('/tickets', wrap((req, res) => {
  const q = parse(raiseSchema.extend({
    requester_email: text(200).optional(),
    requester_name: text(120).optional(),
  }), req.body);
  if (!req.get('x-vantage-client')) throw forbidden('Request rejected: missing client header.', 'csrf');

  const ip = clientIp(req);
  const limited = limiters.supportIp.limited(ip);
  if (limited) return res.status(429).json({ error: 'Too many requests. Try again shortly.', code: 'rate_limited' });
  limiters.supportIp.bump(ip);
  const ticket = raiseTicket(req.ctx, {
    subject: q.subject, body: q.body, category: q.category,
    requester_email: q.requester_email ?? null, requester_name: q.requester_name ?? null,
  }, null, ip, requestName(req));
  return res.status(201).json({ ok: true, id: ticket.id } satisfies HelpRequested);
}));

supportRouter.use(requireAuth);

supportRouter.get('/tickets', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json({
    tickets: listTickets(req.ctx, req.user, scope, {
      state: typeof req.query.state === 'string' ? req.query.state : null,
      mine: req.query.mine === '1' || req.query.mine === 'true',
    }),
    works_queue: worksQueue(req.user, scope),
  } satisfies SupportTickets);
}));

supportRouter.post('/tickets', wrap((req, res) => {
  const q = parse(raiseSchema, req.body);
  res.status(201).json(raiseTicket(req.ctx, { ...q, unit_id: q.unit_id ?? null }, req.user, clientIp(req), requestName(req)) satisfies SupportTicket);
}));

supportRouter.get('/tickets/:id', wrap((req, res) => {
  res.json(ticketDetail(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id)) satisfies SupportTicketDetail);
}));

supportRouter.post('/tickets/:id/messages', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.status(201).json(replyToTicket(req.ctx, req.user, scope, String(req.params.id), String(req.body?.body ?? ''), Boolean(req.body?.internal), clientIp(req), requestName(req)) satisfies SupportTicketDetail);
}));

const patchSchema = z.object({
  state: z.enum(TICKET_STATES).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  assigned_to: z.string().max(64).nullable().optional(),
  version: z.coerce.number().int().optional(),
});

supportRouter.patch('/tickets/:id', wrap((req, res) => {
  const q = parse(patchSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(updateTicket(req.ctx, req.user, scope, String(req.params.id), {
    state: q.state, priority: q.priority, assigned_to: q.assigned_to, version: q.version ?? null,
  }, clientIp(req)) satisfies SupportTicketDetail);
}));
