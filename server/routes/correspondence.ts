import { Router } from 'express';
import type express from 'express';
import { z } from 'zod';
import { wrap, parse, clientIp, rawBody, requestName } from '../lib/http.ts';
import { fileLimit } from '../../shared/attachments.ts';
import { badRequest, conflict, unauthorized } from '../lib/errors.ts';
import { sessionStands } from '../auth/sessions.ts';
import { freshAuthority } from '../auth/fresh.ts';
import { infrastructureFileProblem } from '../../shared/dataTransfer.ts';
import { isoDate, text } from '../../shared/schemas.ts';
import { requireAuth } from '../auth/middleware.ts';
import { scopeFor } from '../authz/scope.ts';
import { audit } from '../services/audit.ts';
import { idFor } from '../lib/ids.ts';
import { madeBefore } from '../services/madeBefore.ts';
import { MalwareRejected, scanUpload } from '../services/scanner.ts';
import {
  listContacts, saveContact, listThreads, threadListQuery, createThread, threadDetail, setThreadState,
  addMessage, readableThread, importEml, assertEmlTarget, linkThreadMany, unlinkThread, threadsForItem, assertPlacement, THREAD_STATES,
} from '../services/correspondence.ts';
import {
  listConnectors, createConnector, ownedConnector, deleteConnector, authorizationPlan,
  publicView, syncMailbox, MICROSOFT_CLOUDS, READ_ONLY_SCOPES,
  mailboxAvailability, startAuthorization, completeAuthorization, accessTokenFor, disconnectConnector, graphFetcher, graphHostFor, holdsSignIn,
} from '../services/connectors.ts';
import { limitOf } from '../services/limits.ts';
import { CONTACT_LIMITS, MAILBOX_LABEL_MAX, MESSAGE_TEXT_MAX, THREAD_SUBJECT_MAX } from '../../shared/api/correspondence.ts';
import type {
  AuthorizationStart, ConnectorAuthorization, ConnectorDisconnected, ConnectorsResponse, ConnectorView, ContactRow, ImportResult,
  SyncResult, ThreadDetail, ThreadLinkResult, ThreadMessageRow, ThreadPage, ThreadRow, ThreadSummary,
} from '../../shared/api/correspondence.ts';

export const correspondenceRouter = Router();

correspondenceRouter.get('/connectors/callback', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const back = (query: string) => res.redirect(303, `/correspondence?mail=mailboxes&${query}`);
  requireAuth(req, res, (err?: unknown) => {
    if (err) return back('mailbox=signed_out');
    const q = req.query as Record<string, string | undefined>;
    completeAuthorization(req.ctx, req.user, { code: q.code, state: q.state, error: q.error, error_description: q.error_description }, (connector) => {
      audit(req.ctx, { actor_id: req.user.id, action: 'authorize_connector', entity: 'connectors', entity_id: connector.id, detail: `${connector.cloud}`, ip: clientIp(req) });
    })
      .then((connector) => back(`mailbox=connected&connector=${encodeURIComponent(connector.id)}`))
      .catch((e: { code?: string }) => back(`mailbox=failed&reason=${encodeURIComponent(String(e?.code || 'error').slice(0, 60))}`));
  });
});

correspondenceRouter.use(requireAuth);

const contactSchema = z.object({
  name: text(CONTACT_LIMITS.name),
  email: text(CONTACT_LIMITS.email).nullable().optional(),
  organization: text(CONTACT_LIMITS.organization).nullable().optional(),
  role: text(CONTACT_LIMITS.role).nullable().optional(),
  phone: text(CONTACT_LIMITS.phone).nullable().optional(),
  notes: text(CONTACT_LIMITS.notes).nullable().optional(),
  visibility: z.enum(['private', 'unit']).optional(),
  unit_id: z.string().max(64).nullable().optional(),
  // The version the editor read; a change made since is refused rather than overwritten (ADR-0035).
  version: z.coerce.number().int().min(0).optional(),
});

correspondenceRouter.get('/contacts', wrap((req, res) => {
  res.json(listContacts(req.ctx, req.user, scopeFor(req.ctx, req.user, req)) satisfies ContactRow[]);
}));

/** A contact added or changed is audited by what kind of change it was; its name, email, phone and notes stay out of the trail. */
const auditContact = (req: express.Request, change: ReturnType<typeof saveContact>) =>
  audit(req.ctx, { actor_id: req.user.id, action: change.action === 'create_contact' ? 'create_contact' : 'edit_contact', entity: 'contacts', entity_id: String(change.contact.id), unit_id: (change.contact.unit_id as string | null) ?? null, detail: change.detail, ip: clientIp(req) });

correspondenceRouter.post('/contacts', wrap((req, res) => {
  const q = parse(contactSchema, req.body);
  const change = saveContact(req.ctx, req.user, scopeFor(req.ctx, req.user, req), q as never, undefined, requestName(req));
  if (!change.again) auditContact(req, change);
  res.status(201).json(change.contact satisfies ContactRow);
}));

correspondenceRouter.put('/contacts/:id', wrap((req, res) => {
  const q = parse(contactSchema, req.body);
  const change = saveContact(req.ctx, req.user, scopeFor(req.ctx, req.user, req), q as never, String(req.params.id));
  auditContact(req, change);
  res.json(change.contact satisfies ContactRow);
}));

// The threads the reader may read a page at a time, decided before a page is cut or anything counted. Reading threads
// is not audited; starting, moving and linking one is.
correspondenceRouter.get('/threads', wrap((req, res) => {
  const q = parse(threadListQuery, req.query);
  res.json(listThreads(req.ctx, req.user, scopeFor(req.ctx, req.user, req), {
    state: q.state ?? null, unitId: q.unit_id ?? null, contactId: q.contact_id ?? null,
    workItemId: q.work_item_id ?? null, excludeItemId: q.exclude_item ?? null, dueOnly: q.due === '1', mine: q.mine === '1', q: q.q ?? null,
  }, { cursor: q.cursor ?? null, limit: q.limit }) satisfies ThreadPage);
}));

const threadSchema = z.object({
  subject: text(THREAD_SUBJECT_MAX),
  unit_id: z.string().max(64).nullable().optional(),
  visibility: z.enum(['private', 'unit']).optional(),
  contact_id: z.string().max(64).nullable().optional(),
  follow_up_at: isoDate.nullable().optional(),
});

correspondenceRouter.post('/threads', wrap((req, res) => {
  const q = parse(threadSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  const id = idFor(req.user.id, 'thread', requestName(req));
  if (madeBefore(req.ctx, 'threads', id)) return void res.status(201).json(readableThread(req.ctx, req.user, scope, id) satisfies ThreadRow);
  const thread = createThread(req.ctx, req.user, scope, q as never, id);
  audit(req.ctx, { actor_id: req.user.id, action: 'create_thread', entity: 'threads', entity_id: thread.id, unit_id: thread.unit_id, ip: clientIp(req) });
  res.status(201).json(thread satisfies ThreadRow);
}));

correspondenceRouter.get('/threads/:id', wrap((req, res) => {
  res.json(threadDetail(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id)) satisfies ThreadDetail);
}));

const stateSchema = z.object({
  state: z.enum(THREAD_STATES),
  at: z.string().max(30).nullable().optional(),
  follow_up_at: isoDate.nullable().optional(),
  version: z.coerce.number().int().optional(),
});

correspondenceRouter.post('/threads/:id/state', wrap((req, res) => {
  const q = parse(stateSchema, req.body);
  const thread = setThreadState(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id), {
    state: q.state, at: q.at ?? null, follow_up_at: q.follow_up_at, version: q.version ?? null,
  });
  audit(req.ctx, { actor_id: req.user.id, action: 'thread_state', entity: 'threads', entity_id: thread.id, unit_id: thread.unit_id, detail: q.state, ip: clientIp(req) });
  res.json(thread satisfies ThreadRow);
}));

const messageSchema = z.object({
  direction: z.enum(['outbound', 'inbound']).default('outbound'),
  subject: text(THREAD_SUBJECT_MAX).nullable().optional(),
  body_text: text(MESSAGE_TEXT_MAX).nullable().optional(),
  from_name: z.string().max(200).nullable().optional(),
  from_email: z.string().max(255).nullable().optional(),
  to_emails: z.array(z.string().max(255)).max(100).optional(),
  cc_emails: z.array(z.string().max(255)).max(100).optional(),
  sent_at: z.string().max(30).nullable().optional(),
});

correspondenceRouter.post('/threads/:id/messages', wrap((req, res) => {
  const q = parse(messageSchema, req.body);
  res.status(201).json(addMessage(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id), q as never, clientIp(req), requestName(req)) satisfies ThreadMessageRow);
}));

// Links: one thread, many pieces of work.
correspondenceRouter.post('/threads/:id/links', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const ids = Array.isArray(req.body?.work_item_ids) ? req.body.work_item_ids.map(String)
    : req.body?.work_item_id ? [String(req.body.work_item_id)] : [];
  if (!ids.length) throw badRequest('Name the work this correspondence is about.');
  const result = linkThreadMany(req.ctx, req.user, scope, String(req.params.id), ids);
  audit(req.ctx, { actor_id: req.user.id, action: 'link_thread', entity: 'threads', entity_id: String(req.params.id), detail: `${result.linked} of ${result.requested}`, ip: clientIp(req) });
  res.status(201).json(result satisfies ThreadLinkResult);
}));

// Unlinking is on the trail as linking is: it takes a thread off a piece of work. Only a link really taken is recorded.
correspondenceRouter.delete('/threads/:id/links/:workItemId', wrap((req, res) => {
  const { unlinked } = unlinkThread(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id), String(req.params.workItemId));
  if (unlinked) audit(req.ctx, { actor_id: req.user.id, action: 'unlink_thread', entity: 'threads', entity_id: String(req.params.id), detail: `work ${String(req.params.workItemId)}`, ip: clientIp(req) });
  res.status(204).end();
}));

// One piece of work's threads, as one list. Cut, it says so: X-Vantage-Rows is what it shows of how many there are.
correspondenceRouter.get('/items/:id/threads', wrap((req, res) => {
  res.json(threadsForItem(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id),
    (shown, total) => res.setHeader('X-Vantage-Rows', `${shown}/${total}`)) satisfies ThreadSummary[]);
}));

const emlBody = rawBody((req) => limitOf(req.ctx, 'intakeMaxBytes'), (maxBytes) => `That message is larger than Vantage reads here: ${fileLimit(maxBytes)} at most.`);

/** Where a saved message is to go, as its request's headers say. */
const emlTarget = (req: express.Request) => ({
  threadId: req.get('x-thread-id') || null,
  unitId: req.get('x-unit-id') || null,
  visibility: req.get('x-visibility') === 'private' ? 'private' as const : 'unit' as const,
});

// Where the message may go is settled before its file is read (as an attachment's upload is, ADR-0025): a caller who
// names a conversation they may not add to, or a unit they may not place correspondence in, is refused without the
// server taking in a body up to the size limit or sending it to the scanner. The handler decides again once it has the
// message and the scan has answered.
correspondenceRouter.post('/messages/import', wrap((req, _res, next) => { assertEmlTarget(req.ctx, req.user, scopeFor(req.ctx, req.user, req), emlTarget(req)); next(); }), emlBody, wrap(async (req, res) => {
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buffer.length) throw badRequest('That file is empty.');
  // A data import never takes an infrastructure backup (ADR-0014).
  const backup = infrastructureFileProblem(buffer);
  if (backup) throw badRequest(backup, { code: 'infrastructure_file' });
  // A saved message carries its attachments with it, so it is scanned before anything is read out of it.
  try { await scanUpload(req.ctx.config.intake, buffer, 'message.eml'); }
  catch (e) {
    if (e instanceof MalwareRejected) audit(req.ctx, { actor_id: req.user.id, action: 'upload_rejected', entity: 'thread_messages', detail: `saved message rejected by the malware scanner: ${e.finding}`.slice(0, 300), ip: clientIp(req) });
    throw e;
  }
  // The scan awaits. The session that sent the message must still stand, and where the message may go is decided on
  // the sender's memberships and roles as they are now, read afresh, with nothing awaited between that and the write
  // (as an attachment's upload is, ADR-0025).
  if (!sessionStands(req.ctx, req.sessionId, req.user.id)) throw unauthorized();
  const scope = scopeFor(req.ctx, req.user);
  // The message and its entry together, or neither: this handler waited, so no transaction stands around it (wrap).
  const result = req.ctx.db.transaction(() => {
    const stored = importEml(req.ctx, req.user, scope, buffer, {
      ...emlTarget(req),
      contactId: req.get('x-contact-id') || null,
      direction: req.get('x-direction') === 'outbound' ? 'outbound' : 'inbound',
      ip: clientIp(req),
    });
    if (!stored.replayed) {
      audit(req.ctx, { actor_id: req.user.id, action: 'import_email', entity: 'thread_messages', entity_id: String(stored.message.id), unit_id: stored.thread.unit_id, ip: clientIp(req) });
    }
    return stored;
  }).immediate();
  res.status(result.replayed ? 200 : 201).json(result satisfies ImportResult);
}));

correspondenceRouter.get('/connectors', wrap((req, res) => {
  res.json({
    connectors: listConnectors(req.ctx, req.user),
    clouds: Object.entries(MICROSOFT_CLOUDS).map(([value, v]) => ({ value, label: v.label, graph: v.graph, authority: v.authority })),
    scopes: READ_ONLY_SCOPES,
    availability: mailboxAvailability(req.ctx),
  } satisfies ConnectorsResponse);
}));

const connectorSchema = z.object({
  provider: z.string().max(40).optional(),
  cloud: z.string().max(20),
  account_label: text(MAILBOX_LABEL_MAX),
});

correspondenceRouter.post('/connectors', wrap((req, res) => {
  const q = parse(connectorSchema, req.body);
  const connector = createConnector(req.ctx, req.user, q);
  audit(req.ctx, { actor_id: req.user.id, action: 'create_connector', entity: 'connectors', entity_id: connector.id, detail: `${connector.provider} (${connector.cloud})`, ip: clientIp(req) });
  res.status(201).json(connector satisfies ConnectorView);
}));

correspondenceRouter.get('/connectors/:id/authorization', wrap((req, res) => {
  const connector = ownedConnector(req.ctx, req.user, String(req.params.id));
  res.json({ connector: publicView(connector), plan: authorizationPlan(connector, req.ctx.config.m365.tenant), availability: mailboxAvailability(req.ctx) } satisfies ConnectorAuthorization);
}));

// Deleting a connection is on the trail as making, authorizing and disconnecting it are.
correspondenceRouter.delete('/connectors/:id', wrap((req, res) => {
  const gone = deleteConnector(req.ctx, req.user, String(req.params.id));
  audit(req.ctx, { actor_id: req.user.id, action: 'delete_connector', entity: 'connectors', entity_id: String(req.params.id), detail: `${gone.provider} (${gone.cloud}); ${gone.threads} thread${gone.threads === 1 ? '' : 's'} kept, detached`, ip: clientIp(req) });
  res.status(204).end();
}));

correspondenceRouter.post('/connectors/:id/authorize', wrap((req, res) => {
  const started = startAuthorization(req.ctx, req.user, String(req.params.id));
  audit(req.ctx, { actor_id: req.user.id, action: 'start_connector_authorization', entity: 'connectors', entity_id: String(req.params.id), ip: clientIp(req) });
  res.json(started satisfies AuthorizationStart);
}));

correspondenceRouter.post('/connectors/:id/disconnect', wrap((req, res) => {
  const result = disconnectConnector(req.ctx, req.user, String(req.params.id));
  audit(req.ctx, { actor_id: req.user.id, action: 'disconnect_connector', entity: 'connectors', entity_id: result.connector.id, ip: clientIp(req) });
  res.json(result satisfies ConnectorDisconnected);
}));

correspondenceRouter.post('/connectors/:id/sync', wrap(async (req, res) => {
  const connector = ownedConnector(req.ctx, req.user, String(req.params.id));
  if (!holdsSignIn(connector.status)) {
    res.status(409).json({
      error: 'This mailbox is not authorized yet, so there is nothing to sync. Vantage has no sign-in for it.',
      code: 'connector_not_authorized',
      plan: authorizationPlan(connector, req.ctx.config.m365.tenant),
      availability: mailboxAvailability(req.ctx),
    });
    return;
  }
  const visibility = req.body?.visibility === 'unit' ? 'unit' : 'private';
  const unitId = typeof req.body?.unit_id === 'string' && req.body.unit_id ? req.body.unit_id : null;
  // Synced threads land where any other thread would, so they are held to the same rule: only a unit you are in.
  assertPlacement(req.ctx, scopeFor(req.ctx, req.user, req), unitId, visibility);
  const token = await accessTokenFor(req.ctx, connector);
  try {
    const result = await syncMailbox(req.ctx, req.user, connector.id, graphFetcher(connector, token, 20_000, graphHostFor(req.ctx, connector)), {
      unitId,
      visibility,
      graphHost: graphHostFor(req.ctx, connector),
      // After each page from Microsoft, on the session and scope as they are then (ADR-0035).
      stillAllowed: () => assertPlacement(req.ctx, freshAuthority(req.ctx, req.sessionId, req.user.id).scope, unitId, visibility),
      recorded: (r, finished) => {
        audit(req.ctx, { actor_id: req.user.id, action: 'sync_mailbox', entity: 'connectors', entity_id: connector.id, detail: `${r.stored} stored, ${r.skipped} already held${finished ? '' : '; stopped before the end'}`, ip: clientIp(req) });
      },
    });
    res.json(result satisfies SyncResult);
  } catch (e) {
    if ((e as { reauthorize?: boolean }).reauthorize) {
      req.ctx.db.prepare("UPDATE connectors SET status = 'needs_authorization', access_token_enc = NULL, refresh_token_enc = NULL, token_expires_at = NULL, last_error = ?, updated_at = ? WHERE id = ? AND status <> 'disconnected'")
        .run('Microsoft Graph stopped accepting this connection’s sign-in. Authorize it again.', new Date().toISOString(), connector.id);
      res.status(409).json({ error: 'Microsoft stopped accepting this mailbox connection. Authorize it again.', code: 'connector_reauthorize' });
      return;
    }
    // Microsoft failing is answered as it is while a sign-in is renewed: a refusal with the reason, not a fault here.
    const told = (e as { told?: string }).told;
    if (told) throw conflict(told, 'connector_unreachable');
    throw e;
  }
}));
