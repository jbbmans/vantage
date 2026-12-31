import { Router } from 'express';
import type express from 'express';
import { z } from 'zod';
import { wrap, wrapOutsideTransaction, parse, clientIp, rawBody, requestName } from '../lib/http.ts';
import { fileLimit } from '../../shared/attachments.ts';
import { forbidden, notFound } from '../lib/errors.ts';
import { requireAuth } from '../auth/middleware.ts';
import { scopeFor } from '../authz/scope.ts';
import { audit } from '../services/audit.ts';
import { scannerFor } from '../services/scanner.ts';
import {
  uploadSource, inspectSource, previewImport, runImport, readableSource,
  MAPPABLE_FIELDS, type ImportPlan,
} from '../services/intake.ts';
import {
  listItems, itemDetail, claimItem, releaseItem, createItem, updateItem, moveItemStage, recordAction,
  listViews, saveView, deleteView, getItem, readable, WORK_STATES, ACTION_KINDS,
  deleteItems, deleteAllItems, restoreItem, restoreItems, listDeleted, clearQueuePreview, readableItem,
} from '../services/work.ts';

import { recordEntry, handOff, calculate, applyProcedure, handoffCandidates } from '../services/cases.ts';
import { validateExample, withdrawExample } from '../services/caseGuidance.ts';
import { diagnosisFor } from '../services/caseDiagnosis.ts';
import { feedbackState, recordFeedback } from '../services/diagnosisFeedback.ts';
import { feedbackInputSchema, type DiagnosisFeedbackResponse } from '../../shared/diagnosisFeedback.ts';
import { listComments, addRequest, answerRequest, withdrawRequest, listSpeakers } from '../services/comments.ts';
import { exampleSchema, retireSchema } from '../../shared/caseGuidance.ts';
import { teamWorkload, parseWindow } from '../services/record.ts';
import { PROCEDURES, PROCEDURE_LIST, PROCEDURE_VERSIONS, suggestProcedure } from '../../shared/procedures.ts';
import { SIMPLE_STAGES, STAGES } from '../../shared/caseModel.ts';
import { zoneOf } from '../lib/zone.ts';
import { AMOUNT_MAX, QUANTITY_MAX, isoDate, text } from '../../shared/schemas.ts';
import { ACTION_LIMITS } from '../../shared/api/work.ts';
import { parseBulkWork, previewBulkWork, runBulkWork, bulkHandoffCandidates } from '../services/bulkWork.ts';
import { BULK_DELETE_LIMIT, BULK_WORK_LIMIT } from '../../shared/bulkWork.ts';
import { limitOf } from '../services/limits.ts';
import type { BulkWorkResponse, HandoffCandidate } from '../../shared/bulkWork.ts';
import type { WorkItemDetail, WorkItemRow, WorkItemView, WorkloadResponse } from '../../shared/caseView.ts';
import type { GuidanceRecord } from '../../shared/caseGuidance.ts';
import { uploadNameFromHeader } from '../services/attachments.ts';
import type {
  CaseEntryResult, ClearQueuePreview, DeletedWork, DeleteWorkResult, RestoreWorkResult, ImportJobResult, ImportJobRow, PreviewResult, ProcedureListEntry, ProcedureSuggestion, ProcedureVersions, SourceFileListed,
  SourceFileRow, SourceInspection, WorkActionResult, WorkEventRow, WorkItemList, WorkView, WorkViewRow,
} from '../../shared/api/work.ts';
import type { Discussion } from '../../shared/workflowMessages.ts';

export const workRouter = Router();
workRouter.use(requireAuth);

workRouter.post('/bulk/preview', wrap((req, res) => {
  res.json(previewBulkWork(req.ctx, req.user, scopeFor(req.ctx, req.user, req), parseBulkWork(req.body)) satisfies BulkWorkResponse);
}));
// Each case is a change of its own: one that a server error stops keeps the cases before it (ADR-0031), and a retry does the rest.
workRouter.post('/bulk', wrapOutsideTransaction((req, res) => {
  res.json(runBulkWork(req.ctx, req.user, scopeFor(req.ctx, req.user, req), parseBulkWork(req.body), req.get('idempotency-key') || '') satisfies BulkWorkResponse);
}));
workRouter.post('/bulk/candidates', wrap((req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(BULK_WORK_LIMIT) }), req.body);
  res.json(bulkHandoffCandidates(req.ctx, req.user, scopeFor(req.ctx, req.user, req), [...new Set(ids)]) satisfies HandoffCandidate[]);
}));

const uploadBody = rawBody((req) => limitOf(req.ctx, 'intakeMaxBytes'), (maxBytes) => `That file is larger than an upload takes here: ${fileLimit(maxBytes)} at most.`);

workRouter.post('/sources', uploadBody, wrap(async (req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const filename = uploadNameFromHeader(req.get('x-filename'), 'upload');
  const unitId = req.get('x-unit-id') ? String(req.get('x-unit-id')) : null;
  const visibility = req.get('x-visibility') === 'private' ? 'private' : 'unit';
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const row = await uploadSource(req.ctx, req.user, scope, scannerFor({ clamd: req.ctx.config.intake.clamd, command: req.ctx.config.intake.scannerCommand }), {
    filename, contentType: String(req.get('content-type') || 'application/octet-stream'), buffer, unitId, visibility,
  }, req.sessionId, (kept) => {
    audit(req.ctx, { actor_id: req.user.id, action: 'upload_source', entity: 'source_files', entity_id: kept.id, unit_id: kept.unit_id, detail: `${kept.filename} (${buffer.length} bytes, scan ${kept.scan_status})`, ip: clientIp(req) });
  });
  res.status(201).json(row satisfies SourceFileRow);
}));

workRouter.get('/sources', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const units = scope.readableUnitIds;
  const rows = units.length
    ? req.ctx.db.prepare(`SELECT id, user_id, unit_id, visibility, filename, kind, byte_size, sha256, scan_status, scan_detail, scanner, scanned_at, created_at FROM source_files WHERE deleted_at IS NULL AND (user_id = ? OR (visibility = 'unit' AND unit_id IN (${units.map(() => '?').join(',')}))) ORDER BY created_at DESC LIMIT 100`).all(req.user.id, ...units) as SourceFileListed[]
    : req.ctx.db.prepare('SELECT id, user_id, unit_id, visibility, filename, kind, byte_size, sha256, scan_status, scan_detail, scanner, scanned_at, created_at FROM source_files WHERE deleted_at IS NULL AND user_id = ? ORDER BY created_at DESC LIMIT 100').all(req.user.id) as SourceFileListed[];
  res.json(rows satisfies SourceFileListed[]);
}));

workRouter.get('/sources/:id', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const row = readableSource(req.ctx, req.user, scope, String(req.params.id));
  res.json({ source: row, ...inspectSource(req.ctx, row) } satisfies SourceInspection);
}));

const planSchema = z.object({
  source_file_id: z.string().max(64),
  sheet_name: z.string().max(200),
  header_row: z.coerce.number().int().min(1).max(100).default(1),
  key_columns: z.array(z.string().max(200)).min(1).max(4),
  mapping: z.record(z.string().max(200), z.enum([...MAPPABLE_FIELDS, 'ignore', 'keep'])).default({}),
  unit_id: z.string().max(64).nullable().default(null),
  visibility: z.enum(['private', 'unit']).default('unit'),
  procedure: z.string().max(60).nullable().optional().refine((v) => !v || v === 'auto' || Boolean(PROCEDURES[v]), 'No such procedure.'),
});

const planFrom = (body: unknown): { plan: ImportPlan; sourceId: string } => {
  const q = parse(planSchema, body);
  return {
    sourceId: q.source_file_id,
    plan: { sheet_name: q.sheet_name, header_row: q.header_row, headers: [], key_columns: q.key_columns, mapping: q.mapping, unit_id: q.unit_id, visibility: q.visibility, procedure: q.procedure ?? null },
  };
};

workRouter.post('/imports/preview', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const { plan, sourceId } = planFrom(req.body);
  res.json(previewImport(req.ctx, req.user, scope, plan, sourceId) satisfies PreviewResult);
}));

workRouter.post('/imports', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const { plan, sourceId } = planFrom(req.body);
  const key = req.get('idempotency-key') ? String(req.get('idempotency-key')).slice(0, 120) : null;
  const job = runImport(req.ctx, req.user, scope, plan, sourceId, key);
  audit(req.ctx, { actor_id: req.user.id, action: 'run_import', entity: 'import_jobs', entity_id: job.id, unit_id: job.unit_id, detail: `${job.inserted_rows} new, ${job.updated_rows} updated, ${job.unchanged_rows} unchanged, ${job.rejected_rows} rejected`, ip: clientIp(req) });
  res.status(201).json(job satisfies ImportJobResult);
}));

workRouter.get('/imports', wrap((req, res) => {
  const rows = req.ctx.db.prepare('SELECT * FROM import_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user.id) as ImportJobRow[];
  res.json(rows satisfies ImportJobRow[]);
}));

workRouter.get('/imports/:id', wrap((req, res) => {
  const row = req.ctx.db.prepare('SELECT * FROM import_jobs WHERE id = ? AND user_id = ?').get(String(req.params.id), req.user.id) as ImportJobRow | undefined;
  if (!row) throw notFound('No such import.');
  res.json(row satisfies ImportJobRow);
}));

const listSchema = z.object({
  unit_id: z.string().max(64).optional(),
  state: z.enum(WORK_STATES).optional(),
  stage: z.enum(STAGES).optional(),
  simple_stage: z.enum(SIMPLE_STAGES).optional(),
  active: z.enum(['1', 'true']).optional(),
  claimed: z.enum(['me', 'anyone', 'nobody']).optional(),
  q: z.string().max(200).optional(),
  project_id: z.string().max(64).optional(),
  // A procedure key, or 'none' for work that follows no procedure.
  procedure: z.string().max(60).optional(),
  due_before: z.string().max(10).optional(),
  sort: z.string().max(40).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

workRouter.get('/items', wrap((req, res) => {
  const q = parse(listSchema, req.query);
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(listItems(req.ctx, req.user, scope, {
    unitId: q.unit_id ?? null, state: q.state ?? null, stage: q.stage ?? null, simpleStage: q.simple_stage, active: Boolean(q.active), claimed: q.claimed ?? null, q: q.q ?? null, projectId: q.project_id ?? null,
    procedure: q.procedure ?? null,
    dueBefore: q.due_before ?? null, sort: q.sort ?? null, direction: q.direction, limit: q.limit, offset: q.offset, diagnose: true,
  }) satisfies WorkItemList);
}));

// Overdue checks compare YYYY-MM-DD text, so any other format reads as overdue or never due. Blank clears.
const optionalDay = isoDate.or(z.literal('')).nullable().optional();

const createSchema = z.object({
  unit_id: z.string().max(64).nullable().optional(),
  title: text(300),
  reference: text(200).nullable().optional(),
  due_date: optionalDay,
  project_id: z.string().max(64).nullable().optional(),
  visibility: z.enum(['private', 'unit']).optional(),
});

workRouter.post('/items', wrap((req, res) => {
  const q = parse(createSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  res.status(201).json(createItem(req.ctx, req.user, scope, {
    unit_id: q.unit_id ?? null, title: q.title, reference: q.reference ?? null,
    due_date: q.due_date || null, project_id: q.project_id ?? null, visibility: q.visibility,
  }, requestName(req)) satisfies WorkItemView);
}));

workRouter.get('/items/:id', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(itemDetail(req.ctx, req.user, scope, String(req.params.id)) satisfies WorkItemDetail);
}));

// A case's questions and review requests (ADR-0031): asked of one named person, kept with the case, apart from its sealed
// history. A case takes no free comments; its notes are in its history.
const caseArgs = (req: express.Request) => [req.ctx, req.user, scopeFor(req.ctx, req.user, req), 'work_items', String(req.params.id)] as const;
workRouter.get('/items/:id/comments', wrap((req, res) => { res.json({ comments: listComments(...caseArgs(req)) } satisfies Discussion); }));
workRouter.post('/items/:id/requests', wrap((req, res) => { res.status(201).json(addRequest(...caseArgs(req), req.body, clientIp(req))); }));
workRouter.post('/items/:id/requests/:requestId/answer', wrap((req, res) => { res.json(answerRequest(...caseArgs(req), String(req.params.requestId), req.body, clientIp(req))); }));
workRouter.post('/items/:id/requests/:requestId/withdraw', wrap((req, res) => { res.json(withdrawRequest(...caseArgs(req), String(req.params.requestId), clientIp(req))); }));
workRouter.get('/items/:id/people', wrap((req, res) => { res.json(listSpeakers(...caseArgs(req), String(req.query.q ?? ''), req.query.kind)); }));

// A unit leader holds a resolved, verified case up as an example for the next one like it (ADR-0022). Never the person
// who resolved it; withdrawn with a reason, never removed.
workRouter.post('/items/:id/example', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const body = parse(exampleSchema, req.body);
  res.status(201).json(validateExample(req.ctx, req.user, scope, String(req.params.id), { text: body.text, section: body.section ?? null }, clientIp(req)) satisfies GuidanceRecord);
}));
workRouter.post('/items/:id/example/withdraw', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(withdrawExample(req.ctx, req.user, scope, String(req.params.id), parse(retireSchema, req.body).reason, clientIp(req)) satisfies GuidanceRecord);
}));

// What a person who works the case says about one of its diagnosis's recommendations (ADR-0073): accepted, rejected or
// corrected. Kept as given; their latest word stands. It answers the diagnosis as they see it now.
workRouter.post('/items/:id/diagnosis-feedback', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const row = getItem(req.ctx, String(req.params.id));
  if (!row || !readable(scope, req.user, row)) throw notFound('No such work item.');
  const body = parse(feedbackInputSchema, req.body);
  const given = recordFeedback(req.ctx, req.user, scope, row, diagnosisFor(req.ctx, req.user, scope, row), body, clientIp(req));
  res.status(201).json({ given, feedback: feedbackState(req.ctx, req.user, scope, row) } satisfies DiagnosisFeedbackResponse);
}));

const versionOf = (body: unknown) => {
  const v = (body as { version?: unknown })?.version;
  return v == null ? null : Number(v);
};

workRouter.post('/items/:id/claim', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const item = claimItem(req.ctx, req.user, scope, String(req.params.id), versionOf(req.body));
  res.json(item satisfies WorkItemView);
}));

workRouter.post('/items/:id/release', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(releaseItem(req.ctx, req.user, scope, String(req.params.id), versionOf(req.body)) satisfies WorkItemView);
}));

// Deleting: chosen cases or every case in the reader's queue, each restorable for 30 days.
const deleteSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(BULK_DELETE_LIMIT).optional(), all: z.literal(true).optional() })
  .refine((b) => Boolean(b.all) !== Boolean(b.ids?.length), { message: 'Name the documents to delete, or ask for all of them.' });

workRouter.post('/items/delete', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const body = parse(deleteSchema, req.body);
  const result = body.all ? deleteAllItems(req.ctx, req.user, scope, clientIp(req)) : deleteItems(req.ctx, req.user, scope, body.ids ?? [], clientIp(req));
  res.json(result satisfies DeleteWorkResult);
}));

workRouter.post('/items/restore', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const body = parse(z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(BULK_DELETE_LIMIT) }), req.body);
  res.json(restoreItems(req.ctx, req.user, scope, body.ids, clientIp(req)) satisfies RestoreWorkResult);
}));

workRouter.post('/items/:id/restore', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(restoreItem(req.ctx, req.user, scope, String(req.params.id), clientIp(req)) satisfies WorkItemRow);
}));

workRouter.get('/deleted', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(listDeleted(req.ctx, req.user, scope) satisfies DeletedWork);
}));

// What "delete every case in the queue" would take, for the question that is asked before it does.
workRouter.get('/clearable', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(clearQueuePreview(req.ctx, req.user, scope) satisfies ClearQueuePreview);
}));

const patchSchema = z.object({
  state: z.enum(WORK_STATES).optional(),
  acknowledge_source_change: z.boolean().optional(),
  title: text(300).optional(),
  reference: text(200).nullable().optional(),
  due_date: optionalDay,
  project_id: z.string().max(64).nullable().optional(),
  version: z.coerce.number().int().optional(),
});

workRouter.patch('/items/:id', wrap((req, res) => {
  const q = parse(patchSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(updateItem(req.ctx, req.user, scope, String(req.params.id), {
    state: q.state, acknowledge_source_change: q.acknowledge_source_change,
    title: q.title, reference: q.reference, due_date: q.due_date, project_id: q.project_id,
  }, q.version ?? null) satisfies WorkItemView);
}));

/** A figure no larger than an activity's may be. One below zero is taken, as it always was, down to the same size. */
const figure = (most: number) => z.coerce.number().min(-most, `Must be at least ${-most}.`).max(most, `Must be at most ${most}.`).nullable().optional();

const actionSchema = z.object({
  kind: z.enum(ACTION_KINDS).default('worked'),
  note: text(ACTION_LIMITS.note).nullable().optional(),
  occurred_at: optionalDay,
  quantity: figure(QUANTITY_MAX),
  unit_label: text(ACTION_LIMITS.unit_label).nullable().optional(),
  dollar_amount: figure(AMOUNT_MAX),
  dollar_type: z.string().max(60).nullable().optional(),
  draft_record: z.boolean().default(false),
  resolve: z.boolean().default(false),
  category: z.string().max(120).nullable().optional(),
  eval_area: z.string().max(120).nullable().optional(),
});

workRouter.post('/items/:id/actions', wrap((req, res) => {
  const q = parse(actionSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  const key = req.get('idempotency-key') ? String(req.get('idempotency-key')).slice(0, 120) : null;
  const result = recordAction(req.ctx, req.user, scope, String(req.params.id), q, key);
  if (!result.replayed) {
    audit(req.ctx, { actor_id: req.user.id, action: 'work_action', entity: 'work_items', entity_id: String(req.params.id), unit_id: result.item.unit_id, detail: q.kind, ip: clientIp(req) });
  }
  res.status(result.replayed ? 200 : 201).json(result satisfies WorkActionResult);
}));

workRouter.get('/workload', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const unitId = String(req.query.unit_id || '');
  if (!unitId) throw forbidden('Choose a unit.');
  res.json(teamWorkload(req.ctx, req.user, scope, unitId, parseWindow(zoneOf(req.ctx, req.user), req.query as Record<string, unknown>, 30)) satisfies WorkloadResponse);
}));

workRouter.get('/procedures', wrap((_req, res) => {
  res.json(PROCEDURE_LIST.map((p) => ({
    key: p.key, version: p.version, title: p.title, short: p.short, family: p.family, trigger: p.trigger, objective: p.objective,
    authority: p.authority, references: p.references || [], steps: p.steps.length,
    versions: Object.keys(PROCEDURE_VERSIONS[p.key] || {}),
  })) satisfies ProcedureListEntry[]);
}));

workRouter.get('/procedures/:key', wrap((req, res) => {
  const versions = PROCEDURE_VERSIONS[String(req.params.key)];
  if (!versions) throw notFound('No such procedure.');
  res.json({ current: PROCEDURES[String(req.params.key)], versions: Object.values(versions) } satisfies ProcedureVersions);
}));

workRouter.get('/items/:id/suggestion', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const detail = itemDetail(req.ctx, req.user, scope, String(req.params.id));
  const data = detail.item.data as Record<string, string>;
  res.json(suggestProcedure(detail.item.title, detail.item.reference, ...Object.values(data || {})) satisfies ProcedureSuggestion);
}));

// The three writes below ask first whether the person may open the case at all, so one who may not is refused before
// the body is read, and learns nothing of its fields from the answer.
workRouter.post('/items/:id/entries', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  readableItem(req.ctx, req.user, scope, String(req.params.id));
  const key = req.get('idempotency-key') ? String(req.get('idempotency-key')).slice(0, 120) : null;
  const result = recordEntry(req.ctx, req.user, scope, String(req.params.id), req.body, key);
  res.status(result.replayed ? 200 : 201).json(result satisfies CaseEntryResult);
}));

workRouter.post('/items/:id/stage', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  readableItem(req.ctx, req.user, scope, String(req.params.id));
  res.json(moveItemStage(req.ctx, req.user, scope, String(req.params.id), req.body) satisfies WorkItemRow);
}));

workRouter.get('/items/:id/handoff-candidates', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(handoffCandidates(req.ctx, req.user, scope, String(req.params.id)) satisfies HandoffCandidate[]);
}));

workRouter.post('/items/:id/handoff', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  readableItem(req.ctx, req.user, scope, String(req.params.id));
  res.json(handOff(req.ctx, req.user, scope, String(req.params.id), req.body) satisfies WorkItemRow);
}));

workRouter.post('/items/:id/calculate', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const step = typeof req.body?.step === 'string' ? req.body.step.slice(0, 60) : null;
  res.status(201).json(calculate(req.ctx, req.user, scope, String(req.params.id), step) satisfies WorkEventRow);
}));

workRouter.post('/items/:id/procedure', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const key = String((req.body as { key?: unknown })?.key || '');
  res.json(applyProcedure(req.ctx, req.user, scope, String(req.params.id), key) satisfies WorkItemRow);
}));

workRouter.get('/views', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(listViews(req.ctx, req.user, scope) satisfies WorkView[]);
}));

const viewSchema = z.object({
  id: z.string().max(64).nullable().optional(),
  name: text(80),
  unit_id: z.string().max(64).nullable().optional(),
  shared: z.boolean().optional(),
  config: z.unknown().optional(),
});

workRouter.post('/views', wrap((req, res) => {
  const q = parse(viewSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  res.status(201).json(saveView(req.ctx, req.user, scope, { id: q.id ?? null, name: q.name, unit_id: q.unit_id ?? null, shared: q.shared, config: q.config }) satisfies WorkViewRow);
}));

workRouter.delete('/views/:id', wrap((req, res) => {
  deleteView(req.ctx, req.user, String(req.params.id));
  res.status(204).end();
}));
