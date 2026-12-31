import { Router } from 'express';
import { z } from 'zod';
import { wrap, parse, clientIp, requestName } from '../lib/http.ts';
import { requireAuth } from '../auth/middleware.ts';
import { scopeFor } from '../authz/scope.ts';
import {
  recordSummary, proceduresPracticed, assignedWork, contributionHistory, parseWindow, listDrafts, draftFromWork, updateDraft, saveDraftToRecord, deleteDraft,
  careerOverview, saveCareerProfile, saveCareerStep, deleteCareerStep,
} from '../services/record.ts';
import { careerProfileSchema, careerStepSchema } from '../../shared/recordSchemas.ts';
import { zoneOf } from '../lib/zone.ts';
import { checkRange } from '../lib/dateRange.ts';
import { recordTimeline } from '../services/timeline.ts';
import { moveCandidates, dutyMoveCandidates } from '../services/recordMoves.ts';
import { dutyList, dutyListQuery, dutyOptions, dutySummary } from '../services/duties.ts';
import { dutyReviewQueue } from '../services/dutyReview.ts';
import { careerSummaryFilter, importScreenBody, ownActivities, ownActivitiesQuery, projectChoices, projectChoicesQuery, recordList, recordListCount, recordListQuery, recordListSummary, screenActivityImport, taskCountFilter } from '../services/recordLists.ts';
import { notFound } from '../lib/errors.ts';
import { isCareerTable, isRecordListTable, type ActivityImportScreen, type OwnActivities, type ProjectChoices, type RecordListCount } from '../../shared/recordLists.ts';
import type { RecordPractice } from '../../shared/api/record.ts';

export const recordRouter = Router();
recordRouter.use(requireAuth);

recordRouter.get('/summary', wrap((req, res) => {
  res.json(recordSummary(req.ctx, req.user, scopeFor(req.ctx, req.user, req), parseWindow(zoneOf(req.ctx, req.user), req.query as Record<string, unknown>)));
}));

recordRouter.get('/practice', wrap((req, res) => res.json({ procedures: proceduresPracticed(req.ctx, req.user.id) } satisfies RecordPractice)));

recordRouter.get('/assigned', wrap((req, res) => res.json(assignedWork(req.ctx, req.user, scopeFor(req.ctx, req.user, req)))));

const contributionsSchema = z.object({ offset: z.coerce.number().int().min(0).max(10_000_000).default(0) });

recordRouter.get('/contributions', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const { offset } = parse(contributionsSchema, req.query);
  res.json(contributionHistory(req.ctx, req.user, scope, parseWindow(zoneOf(req.ctx, req.user), req.query as Record<string, unknown>), offset));
}));

recordRouter.get('/timeline', wrap((req, res) => res.json(recordTimeline(req.ctx, req.user, req.query as Record<string, unknown>))));

// Activities that read like an award received or training completed, for their owner to move or keep (ADR-0015).
recordRouter.get('/move-candidates', wrap((req, res) => res.json(moveCandidates(req.ctx, req.user))));

// What the duty form offers (ADR-0023): the units, duty types in use and scoring versions to record duty with, for the
// caller or, with ?for=, for a Marine they may record it for. The activities that read like duty, for their owner to move.
recordRouter.get('/duty/options', wrap((req, res) => res.json(dutyOptions(req.ctx, req.user, req, typeof req.query.for === 'string' ? req.query.for : null))));
recordRouter.get('/duty/candidates', wrap((req, res) => res.json(dutyMoveCandidates(req.ctx, req.user))));
// The Duty page's tabs a page at a time, newest first, and what the page adds up from all of the reader's duty rather
// than the page they have open. Only duty the reader may read, decided before a page is cut or anything counted.
recordRouter.get('/duty/list', wrap((req, res) => {
  const q = parse(dutyListQuery, req.query);
  checkRange(q);
  res.json(dutyList(req.ctx, req.user, scopeFor(req.ctx, req.user, req), q, clientIp(req)));
}));
recordRouter.get('/duty/summary', wrap((req, res) => res.json(dutySummary(req.ctx, req.user, scopeFor(req.ctx, req.user, req)))));
// Duty waiting for the caller's decision, in the units where they review it (ADR-0024).
recordRouter.get('/duty/review-queue', wrap((req, res) => res.json(dutyReviewQueue(req.ctx, req.user, req, { unitId: typeof req.query.unit_id === 'string' ? req.query.unit_id : null }, clientIp(req)))));

// The record lists a page at a time (ADR-0032 §1): only what the reader may read, decided before a page is cut or anything
// counted; the first page says how many there are and what the page adds up. GET /api/records/:table keeps its whole list.
const listTable = (name: unknown) => {
  const table = String(name || '');
  if (!isRecordListTable(table)) throw notFound('No such record list.');
  return table;
};
// The projects a form may file under, and a CSV import screened against the reader's own entries, before the lists.
recordRouter.get('/lists/projects/choices', wrap((req, res) => {
  const include = parse(projectChoicesQuery, req.query).include || null;
  res.json(projectChoices(req.ctx, req.user, scopeFor(req.ctx, req.user, req), include, clientIp(req)) satisfies ProjectChoices);
}));
// Readiness: the reader's own activities, whole, with how many there are should a lowered limit ever cut them.
recordRouter.get('/lists/activities/own', wrap((req, res) => {
  parse(ownActivitiesQuery, req.query);
  res.json(ownActivities(req.ctx, req.user, scopeFor(req.ctx, req.user, req), clientIp(req)) satisfies OwnActivities);
}));
recordRouter.post('/lists/activities/screen', wrap((req, res) => res.json(screenActivityImport(req.ctx, req.user, parse(importScreenBody, req.body).rows) satisfies ActivityImportScreen)));
// Read without a page, and so not audited: Career's tiles, of every row or the bin, and the shell's task badge. Any other list's
// summary and count come with its first page, which is audited as the rows it gives.
recordRouter.get('/lists/:table/summary', wrap((req, res) => {
  const table = listTable(req.params.table);
  if (!isCareerTable(table)) throw notFound('The summary of this list comes with its first page.');
  res.json(recordListSummary(req.ctx, req.user, scopeFor(req.ctx, req.user, req), table, careerSummaryFilter(req.query)));
}));
recordRouter.get('/lists/:table/count', wrap((req, res) => {
  const table = listTable(req.params.table);
  if (table !== 'tasks') throw notFound('The count of this list comes with its first page.');
  res.json(recordListCount(req.ctx, req.user, scopeFor(req.ctx, req.user, req), table, taskCountFilter(req.query)) satisfies RecordListCount);
}));
recordRouter.get('/lists/:table', wrap((req, res) => {
  const table = listTable(req.params.table);
  res.json(recordList(req.ctx, req.user, scopeFor(req.ctx, req.user, req), table, recordListQuery(table, req.query), clientIp(req)));
}));

recordRouter.get('/drafts', wrap((req, res) => res.json(listDrafts(req.ctx, req.user, scopeFor(req.ctx, req.user, req)))));
recordRouter.post('/drafts/from-work', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.status(201).json(draftFromWork(req.ctx, req.user, scope, String(req.body?.work_item_id || '')));
}));
recordRouter.put('/drafts/:id', wrap((req, res) => res.json(updateDraft(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id), req.body))));
recordRouter.post('/drafts/:id/save', wrap((req, res) => res.status(201).json(saveDraftToRecord(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.id)))));
recordRouter.delete('/drafts/:id', wrap((req, res) => { deleteDraft(req.ctx, req.user, String(req.params.id)); res.status(204).end(); }));

recordRouter.get('/career', wrap((req, res) => res.json(careerOverview(req.ctx, req.user))));
recordRouter.put('/career/profile', wrap((req, res) => res.json(saveCareerProfile(req.ctx, req.user, parse(careerProfileSchema, req.body)))));
recordRouter.post('/career/steps', wrap((req, res) => res.status(201).json(saveCareerStep(req.ctx, req.user, null, parse(careerStepSchema, req.body), requestName(req)))));
recordRouter.put('/career/steps/:id', wrap((req, res) => res.json(saveCareerStep(req.ctx, req.user, String(req.params.id), parse(careerStepSchema, req.body)))));
recordRouter.delete('/career/steps/:id', wrap((req, res) => { deleteCareerStep(req.ctx, req.user, String(req.params.id)); res.status(204).end(); }));
