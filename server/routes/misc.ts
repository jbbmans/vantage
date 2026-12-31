import { Router } from 'express';
import type { Request } from 'express';
import type { AppContext } from '../context.ts';
import { z } from 'zod';
import { ingest, record } from '../services/telemetry.ts';
import { wrap, parse, clientIp } from '../lib/http.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { requireAuth } from '../auth/middleware.ts';
import { freshAuthority } from '../auth/fresh.ts';
import { sendExport, type Authority } from '../services/exportLane.ts';
import { scopeFor, can, PERMISSIONS, detailUnitsFor, subjectUnits } from '../authz/scope.ts';
import { buildReport, periodBounds, subjectWhere, trackOf } from '../services/reports.ts';
import { metricsReport, metricContributors, defaultPeriod } from '../services/metrics.ts';
import { createDraft, listDrafts, readableDraft, listRevisions, getRevision, availableSources, citedNow, saveRevision, revisionDrift, renderRevisionText, StaleSourceError } from '../services/reportStudio.ts';
import { buildAnalysisReport } from '../services/analytics.ts';
import { marineStatistics } from '../services/statistics.ts';
import { renderAnalysisPdf } from '../services/analyticsPdf.ts';
import { renderReportPdf } from '../services/pdf.ts';
import { manualPdf } from '../services/manualPdf.ts';
import { VERSION } from '../version.ts';
import { documentNumber } from '../../shared/documentName.ts';
import { comparePeriods } from '../../shared/delta.ts';
import { DEFAULT_PERIOD, dayKey, previousRange, rangeForPeriod } from '../../shared/metrics.ts';
import { rangeOfDays } from '../../shared/dateRange.ts';
import { text } from '../../shared/schemas.ts';
import { REPORT_LIMITS } from '../../shared/api/misc.ts';
import { checkRange, periodField, rangeDay, rangeFields } from '../lib/dateRange.ts';
import { areasFor } from '../../shared/evaluationTracks.ts';
import { printable } from '../../shared/writer/realize.ts';
import { ledgerOf } from '../../shared/writer/ledger.ts';
import { keysFromParam } from '../../shared/narrative.ts';
import type { CaseWork, WrittenNarrative } from '../../shared/writer/compose.ts';
import { rowsToCsv, ACTIVITY_CSV_COLUMNS, activityToCsvRow } from '../../shared/csv.ts';
import { hydrate } from '../services/records.ts';
import { periodClause } from '../services/timeframes.ts';
import { runAiWorkflow, aiStatus, AiError, assertAiInputStillAllowed } from '../services/ai.ts';
import { listMaradmins, maradminDetail, readKeptAgain, syncMaradmins, maradminSyncState } from '../services/maradmins.ts';
import { audit, auditListedRecords } from '../services/audit.ts';
import { notifyStaff, recordLink } from '../services/notifications.ts';
import { now } from '../lib/ids.ts';
import { holdsName, namesOf } from '../lib/people.ts';
import { zonedDay, zonedNow } from '../lib/clock.ts';
import { listItems } from '../services/work.ts';
import { todayOf, zoneOf } from '../lib/zone.ts';
import { lookupCourse } from '../services/courses.ts';
import { COURSE_CODE_MAX, cleanCourseCode, type CourseLookup } from '../../shared/courses.ts';
import type { Comparison } from '../../shared/delta.ts';
import type { MarineStatistics } from '../../shared/marineStatistics.ts';
import type {
  AiAssistResult, AiStatus, AnalysisReport, IngestResult, MaradminDetail, MaradminList, MaradminMark, MetricContributorList, MetricsReport, Report,
  ReportDraft, ReportDraftPage, ReportDraftView, RevisionRead, SavedRevision, SearchResult, SearchResults,
} from '../../shared/api/misc.ts';

/** A MARADMIN as stored, its tags and audience JSON text. */

export const miscRouter = Router();
miscRouter.use(requireAuth);

miscRouter.post('/events', wrap((req, res) => {
  const events = Array.isArray(req.body?.events) ? req.body.events : [];
  const result = ingest(req.ctx, { id: req.user.id, sessionId: req.sessionId ?? null }, events, 'client');
  res.status(202).json(result satisfies IngestResult);
}));

const reportQuery = z.object({
  period: periodField.default(DEFAULT_PERIOD), ...rangeFields,
  user_id: z.string().max(64).optional(), unit_id: z.string().max(64).optional(), style: z.enum(['jepes', 'fitrep', 'resume']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(), track: z.enum(['jepes', 'fitrep']).optional(),
  // How the narrative was written on screen, so the PDF says the same: wording, pins, exclusions, density, length,
  // or the text itself when it was edited by hand.
  seed: z.coerce.number().int().min(0).max(1_000_000).optional(), density: z.enum(['auto', 'full', 'compact']).optional(),
  exclude: z.string().max(4000).optional(), pin: z.string().max(4000).optional(), chars: z.coerce.number().int().min(200).max(5000).optional(),
  // The groupings the Marine keeps in the studio: each names its statements by one entry apiece, joined with "~" (shared/writer/themes.ts).
  themes: z.string().max(4000).optional(),
  // The version chosen for a statement: its key, "~" and the version (shared/writer/versions.ts).
  wording: z.string().max(4000).optional(),
  narrative: z.string().max(5000).optional(), format: z.enum(['paragraph', 'bullets']).optional(), spell: z.enum(['0', '1']).optional(),
  // The author's word that the figures in an edit which the record does not give are their own (figuresHold).
  own_figures: z.enum(['0', '1']).optional(),
});

// A key that holds a comma (a total whose unit was typed with one) arrives percent-encoded, and is read back whole.
const keys = (v?: string) => (v ? keysFromParam(v).slice(0, 200) : undefined);
const narrativeChoices = (q: z.infer<typeof reportQuery>) => ({ seed: q.seed, density: q.density, exclude: keys(q.exclude), pin: keys(q.pin), themes: keys(q.themes), wording: keys(q.wording), chars: q.chars, format: q.format, spell: q.spell === undefined ? undefined : q.spell === '1' });
/** The narrative as the Marine left it: edited text replaces the written text, plain characters only. */
const withEdits = <T extends { text: string; length: number; limit: number; fits: boolean }>(n: T, edited?: string): T => {
  const text = edited ? printable(edited) : '';
  // An edit with nothing left in it is no edit: the PDF prints the written version, as the studio says.
  if (!text) return n;
  // What the written version left out says nothing about text written by hand.
  return { ...n, text, length: text.length, fits: text.length <= n.limit, omitted: 0 };
};

/**
 * An edited narrative prints only figures the record gives, unless its author says the others are theirs
 * (docs/product/REDESIGN_PLAN.md, part 3). The refusal names each figure, so the studio can ask. The writer's own text
 * needs no check: every figure in it is traced to its entries (tests/server/ledger.test.ts).
 */
function figuresHold(n: Pick<WrittenNarrative, 'facts' | 'sentences' | 'left' | 'setAside'>, edited: string | undefined, casework: CaseWork | null | undefined, own: boolean) {
  const text = edited ? printable(edited) : '';
  if (!text || own) return;
  // An entry the Marine left out of the text, or one a rule holds, is still in the record: its figure is not asked about.
  const figures = ledgerOf(text, n.facts, [...n.sentences, ...n.left], casework, n.setAside).unsupported.map((l) => l.text);
  if (!figures.length) return;
  throw conflict(`${figures.length === 1 ? 'One figure in the edited text is' : `${figures.length} figures in the edited text are`} not in the record: ${figures.join(', ')}.`, 'unsupported_figures', { figures });
}

/**
 * Whom a report is about and which units it reads. A read of another Marine is written to each unit's access log
 * (build_report): at once for a report answered now, and for a file only once it leaves the export lane, so a file
 * refused or left behind in the line is no read (`auditNow: false`, then `auditRead` from the file's audit).
 */
function reportTarget(req: Parameters<Parameters<typeof wrap>[0]>[0], { auditNow = true } = {}) {
  const parsed = parse(reportQuery, req.query);
  // Both days or neither, real ones, in order, two years at most (ADR-0038). Two days win over a preset, as links send them.
  const range = checkRange(parsed);
  const q = { ...parsed, from: range?.from, to: range?.to };
  const scope = scopeFor(req.ctx, req.user, req);
  let userId = req.user.id;
  let unitId: string | null = null;
  let unitIds: string[] = [];
  if (q.user_id && q.user_id !== req.user.id) {
    // Another Marine: what they shared with every unit of one Unit Instance where the caller opens their records, the
    // instance of the unit asked for (subjectUnits). Private entries are never read.
    ({ unitId, unitIds } = subjectUnits(req.ctx, scope, q.user_id, q.unit_id, 'You cannot build a report for that Marine.'));
    userId = q.user_id;
  }
  const subject = userId;
  // Each unit read keeps the read in its own access log. One's own report is no read of another, and writes none.
  const auditRead = () => {
    if (subject === req.user.id) return;
    for (const unit of unitIds) audit(req.ctx, { actor_id: req.user.id, action: 'build_report', entity: 'user', entity_id: subject, subject_id: subject, unit_id: unit, ip: clientIp(req) });
  };
  if (auditNow) auditRead();
  return { q, userId, unitId, unitIds, auditRead };
}

/**
 * When a report's file has its turn in the export lane, and again once it is drawn (ADR-0035): for another Marine's
 * report, the reader must still open that Marine's records in every unit it was decided on, and for their records as a
 * spreadsheet, still hold the export permission in each, all read afresh. Their own report needs only their session,
 * which the lane asks for.
 */
function stillReportable(ctx: AppContext, now: Authority, userId: string, unitIds: string[], { exporting = false } = {}) {
  if (userId === now.user.id) return;
  const units = detailUnitsFor(ctx, now.scope, userId);
  const still = unitIds.length > 0 && unitIds.every((u) => units.includes(u) && (!exporting || can(now.scope, PERMISSIONS.EXPORT_DATA, u)));
  if (!still) throw forbidden('Your access changed while the file was being prepared. Run the report again.', 'access_changed');
}

// The period's days stay plain text here, so a bad one reaches the range rule, which names its field (ADR-0039).
const draftSchema = z.object({
  title: text(REPORT_LIMITS.title),
  period_start: rangeDay,
  period_end: rangeDay,
  subject_id: z.string().max(64).nullable().optional(),
  unit_id: z.string().max(64).nullable().optional(),
  track: z.enum(['jepes', 'fitrep']).optional(),
  visibility: z.enum(['private', 'unit']).optional(),
});

const draftListQuery = z.object({ before: z.string().max(200).optional() });

miscRouter.get('/studio/reports', wrap((req, res) => {
  const q = parse(draftListQuery, req.query);
  res.json(listDrafts(req.ctx, req.user, scopeFor(req.ctx, req.user, req), { before: q.before ?? null }) satisfies ReportDraftPage);
}));

miscRouter.post('/studio/reports', wrap((req, res) => {
  const q = parse(draftSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  const draft = createDraft(req.ctx, req.user, scope, { ...q, period_start: q.period_start ?? '', period_end: q.period_end ?? '', subject_id: q.subject_id ?? null, unit_id: q.unit_id ?? null });
  audit(req.ctx, { actor_id: req.user.id, action: 'create_report', entity: 'report_drafts', entity_id: draft.id, subject_id: draft.subject_id, unit_id: draft.unit_id, ip: clientIp(req) });
  res.status(201).json(draft satisfies ReportDraft);
}));

/** Opening a shared written report is a read of the Marine it is about: logged for anyone but them and its author. */
function auditReportRead(req: Request, draft: ReportDraft, detail?: string) {
  if (draft.user_id === req.user.id || draft.subject_id === req.user.id) return;
  audit(req.ctx, { actor_id: req.user.id, action: 'view_report', entity: 'report_drafts', entity_id: draft.id, subject_id: draft.subject_id, unit_id: draft.unit_id, detail, ip: clientIp(req) });
}

miscRouter.get('/studio/reports/:id', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const draft = readableDraft(req.ctx, req.user, scope, String(req.params.id));
  const revisions = listRevisions(req.ctx, draft.id);
  const latest = draft.latest_revision ? getRevision(req.ctx, draft.id, draft.latest_revision) : null;
  auditReportRead(req, draft);
  res.json({
    draft, revisions, latest,
    sources: availableSources(req.ctx, req.user, scope, draft),
    cited: citedNow(req.ctx, req.user, scope, draft, latest),
    drift: draft.latest_revision ? revisionDrift(req.ctx, draft.id, draft.latest_revision, latest) : [],
  } satisfies ReportDraftView);
}));

const revisionSchema = z.object({
  title: text(REPORT_LIMITS.title).optional(),
  period_start: rangeDay,
  period_end: rangeDay,
  note: text(REPORT_LIMITS.note).nullable().optional(),
  base_revision: z.coerce.number().int().nullable().optional(),
  sections: z.array(z.object({ heading: text(REPORT_LIMITS.heading), body: text(REPORT_LIMITS.body), source_ids: z.array(z.string().max(64)).max(200).optional() })).max(40),
  sources: z.array(z.object({ table: z.string().max(40), id: z.string().max(64), version: z.coerce.number().int() })).max(400),
});

miscRouter.post('/studio/reports/:id/revisions', wrap((req, res) => {
  const q = parse(revisionSchema, req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  try {
    const result = saveRevision(req.ctx, req.user, scope, String(req.params.id), q as never);
    audit(req.ctx, { actor_id: req.user.id, action: 'save_report_revision', entity: 'report_revisions', entity_id: result.revision.id, subject_id: result.draft.subject_id, unit_id: result.draft.unit_id, detail: `revision ${result.revision.revision}`, ip: clientIp(req) });
    res.status(201).json(result satisfies SavedRevision);
  } catch (e) {
    if (e instanceof StaleSourceError) throw conflict(e.message, 'stale_sources', { stale: e.stale });
    throw e;
  }
}));

miscRouter.get('/studio/reports/:id/revisions/:revision', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const draft = readableDraft(req.ctx, req.user, scope, String(req.params.id));
  const revision = getRevision(req.ctx, draft.id, Number(req.params.revision));
  if (!revision) throw notFound('No such revision.');
  auditReportRead(req, draft, `revision ${revision.revision}`);
  res.json({ draft, revision, drift: revisionDrift(req.ctx, draft.id, revision.revision, revision) } satisfies RevisionRead);
}));

miscRouter.get('/studio/reports/:id/revisions/:revision/export.txt', wrap(async (req, res) => {
  const id = String(req.params.id);
  const revision = Number(req.params.revision);
  readableDraft(req.ctx, req.user, scopeFor(req.ctx, req.user, req), id);
  renderRevisionText(req.ctx, id, revision);
  await sendExport(req, res, {
    authority: 'session',
    draw: async (spool, turn) => {
      const draft = readableDraft(req.ctx, turn.user, turn.scope, id);
      await spool.write(renderRevisionText(req.ctx, draft.id, revision));
      return {
        filename: `vantage-report-r${revision}.txt`, contentType: 'text/plain; charset=utf-8',
        stillHeld: (after) => { readableDraft(req.ctx, after.user, after.scope, id); },
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'export_report_revision', entity: 'report_revisions', entity_id: `${draft.id}:${revision}`, subject_id: draft.subject_id, unit_id: draft.unit_id, ip: clientIp(req), privateEntry: draft.visibility === 'private' }),
        sent: () => record(req.ctx, 'report.exported', { revision, format: 'txt' }, { id: req.user.id }),
      };
    },
  });
}));

// A window is a preset by name, or two real days in order and two years at most (ADR-0038). All time is asked for by
// name, so it is never one long custom range.
const metricsQuery = z.object({
  period: periodField.optional(), ...rangeFields,
  unit_id: z.string().max(64).optional(), user_id: z.string().max(64).optional(),
  scope: z.enum(['me', 'all']).default('me'),
  aggregation: z.enum(['sum', 'max', 'min', 'average', 'latest', 'distinct']).optional(),
  category: z.string().max(120).optional(), area: z.string().max(120).optional(),
});

function metricTarget(req: Parameters<Parameters<typeof wrap>[0]>[0]) {
  const q = parse(metricsQuery, req.query);
  const range = checkRange(q);
  const scope = scopeFor(req.ctx, req.user, req);
  // Another Marine's figures count what the Analysis about them counts: what they shared with the units of one Unit
  // Instance where the reader opens their records, the unit asked for choosing the instance (subjectUnits).
  const other = q.user_id && q.user_id !== req.user.id ? q.user_id : null;
  const subjectUnitIds = other ? subjectUnits(req.ctx, scope, other, q.unit_id, 'You cannot see that Marine\'s figures.').unitIds : null;
  if (!other && q.unit_id && !can(scope, PERMISSIONS.VIEW_RECORDS, q.unit_id)) throw forbidden('You cannot see that unit\'s figures.');
  const filters: Record<string, string | null> = {};
  if (q.category) filters.category = q.category === 'Unassigned' ? null : q.category;
  if (q.area) filters.area = q.area === 'Unassigned' ? null : q.area;
  const zone = zoneOf(req.ctx, req.user);
  const named = q.period ? periodBounds(q.period, null, null, zone) : null;
  // All time runs through tomorrow, as the rolling periods do: a reader east of the instance's clock dates today's work
  // a day ahead of it, and that work is in All time too.
  const { from, to } = range ?? (named ? (q.period === 'all' ? { from: named.from, to: zonedDay(zone, 1) } : named) : defaultPeriod(req.ctx, zone));
  return {
    scope,
    opts: {
      from, to,
      unitId: other ? null : q.unit_id || null, subjectId: q.user_id || null, subjectUnitIds,
      mineOnly: q.scope === 'me' && !q.unit_id && !q.user_id,
      aggregation: q.aggregation,
      filters: Object.keys(filters).length ? filters : undefined,
    },
  };
}

miscRouter.get('/metrics', wrap((req, res) => {
  const { scope, opts } = metricTarget(req);
  // The figures go without the outcome ids behind them; a figure's outcomes are opened from /metrics/contributors.
  res.json(metricsReport(req.ctx, req.user, scope, opts) satisfies MetricsReport);
}));

const contributorsQuery = z.object({ metric_id: z.string().max(200).optional(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Must be a month (YYYY-MM).').optional() });

miscRouter.get('/metrics/contributors', wrap((req, res) => {
  const { metric_id: metricId, month } = parse(contributorsQuery, { metric_id: req.query.metric_id || undefined, month: req.query.month || undefined });
  if (!metricId) throw badRequest('Name the metric to open.');
  const { scope, opts } = metricTarget(req);
  const list = metricContributors(req.ctx, req.user, scope, { ...opts, metricId, month: month ?? null });
  // Another Marine's records, listed by title and id, are a read of theirs, as any list of records is, whether one Marine
  // was named or a unit's figure was opened: one list_records entry for each Marine and unit they came from, at most every
  // five minutes, and none for the reader's own (auditListedRecords). The figures alone are not.
  for (const table of ['activities', 'trainings'] as const) auditListedRecords(req.ctx, req.user.id, table, list.records.filter((r) => r.table === table), clientIp(req));
  res.json(list satisfies MetricContributorList);
}));

miscRouter.get('/reports', wrap((req, res) => {
  const { q, userId, unitId, unitIds } = reportTarget(req);
  const report = buildReport(req.ctx, { userId, unitId, unitIds, period: q.period, from: q.from, to: q.to, style: q.style, limit: q.limit, track: q.track, narrative: narrativeChoices(q), zone: zoneOf(req.ctx, req.user) });
  res.json(report satisfies Report);
}));

miscRouter.get('/reports/delta', wrap((req, res) => {
  const { q, userId, unitIds } = reportTarget(req);
  const { where, params } = subjectWhere(userId, unitIds);
  // The days asked for, or the preset's on the reader's clock; the period before is as long (previousRange).
  const range = q.from && q.to ? rangeOfDays(q.from, q.to) : rangeForPeriod(q.period, zonedNow(zoneOf(req.ctx, req.user)));
  // Only the two periods compared are read: an entry or a course with a day in either, as comparePeriods counts them.
  const span = (table: 'activities' | 'trainings') => periodClause(table, table, dayKey(previousRange(range).start), dayKey(range.end));
  const [a, t] = [span('activities'), span('trainings')];
  const activities = (req.ctx.db.prepare(`SELECT * FROM activities WHERE ${where} AND deleted_at IS NULL AND ${a.sql}`).all(...params, ...a.params) as Array<Record<string, unknown>>).map((r) => hydrate(r, 'activities')!);
  const awards = req.ctx.db.prepare(`SELECT date FROM awards WHERE ${where} AND deleted_at IS NULL`).all(...params) as Array<{ date: string | null }>;
  const trainings = req.ctx.db.prepare(`SELECT date, end_date, ongoing, hours FROM trainings WHERE ${where} AND deleted_at IS NULL AND ${t.sql}`).all(...params, ...t.params) as Array<{ date: string | null; end_date: string | null; ongoing: number; hours: number | null }>;
  const goals = req.ctx.db.prepare(`SELECT status FROM goals WHERE ${where} AND deleted_at IS NULL`).all(...params) as Array<{ status: string }>;
  const track = q.track || trackOf(req.ctx, userId);
  res.json(comparePeriods(activities as never, range, { areas: areasFor(track), awards, trainings, goals, metrics: req.ctx.runtime.metrics }) satisfies Comparison);
}));

miscRouter.get('/reports/analysis', wrap((req, res) => {
  const { q, userId, unitId, unitIds } = reportTarget(req);
  res.json(buildAnalysisReport(req.ctx, { userId, unitId, unitIds, period: q.period, from: q.from, to: q.to, track: q.track, zone: zoneOf(req.ctx, req.user) }) satisfies AnalysisReport);
}));

// A Marine's statistics (ADR-0051): one's own, or a Marine whose record one opens, over one range. Whom it may be about
// is decided in server/services/statistics.ts before anything is read, and a read about another Marine is audited there.
const statisticsQuery = z.object({
  period: periodField.default(DEFAULT_PERIOD), ...rangeFields,
  user_id: z.string().max(64).optional(), unit_id: z.string().max(64).optional(),
});

miscRouter.get('/statistics', wrap((req, res) => {
  const parsed = parse(statisticsQuery, req.query);
  const range = checkRange(parsed);
  res.json(marineStatistics(req.ctx, req.user, scopeFor(req.ctx, req.user, req), { ...parsed, from: range?.from, to: range?.to }, clientIp(req)) satisfies MarineStatistics);
}));

miscRouter.get('/reports/analysis.pdf', wrap(async (req, res) => {
  const { q, userId, unitId, unitIds, auditRead } = reportTarget(req, { auditNow: false });
  await sendExport(req, res, {
    authority: 'session',
    draw: async (spool, turn) => {
      stillReportable(req.ctx, turn, userId, unitIds);
      const zone = zoneOf(req.ctx, turn.user);
      const report = buildAnalysisReport(req.ctx, { userId, unitId, unitIds, period: q.period, from: q.from, to: q.to, track: q.track, zone });
      const base = buildReport(req.ctx, { userId, unitId, unitIds, period: q.period, from: q.from, to: q.to, style: q.style, limit: q.limit ?? 12, track: q.track, narrative: narrativeChoices(q), zone });
      figuresHold(base.narrative, q.narrative, base.casework, q.own_figures === '1');
      // Its handling line is the one every report carries (ADR-0020).
      await spool.write(await renderAnalysisPdf({ report, narrative: withEdits(base.narrative, q.narrative), pkg: base.pkg, classification: req.ctx.runtime.reportMarking }));
      return {
        filename: `vantage-analysis-${report.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.pdf`, contentType: 'application/pdf',
        stillHeld: (after) => stillReportable(req.ctx, after, userId, unitIds),
        audit: () => { auditRead(); audit(req.ctx, { actor_id: req.user.id, action: 'export_pdf', entity: 'user', entity_id: userId, subject_id: userId !== req.user.id ? userId : null, unit_id: unitId, detail: `analysis; ${report.label}`, ip: clientIp(req) }); },
      };
    },
  });
}));

miscRouter.get('/reports/pdf', wrap(async (req, res) => {
  const { q, userId, unitId, unitIds, auditRead } = reportTarget(req, { auditNow: false });
  await sendExport(req, res, {
    authority: 'session',
    draw: async (spool, turn) => {
      stillReportable(req.ctx, turn, userId, unitIds);
      const report = buildReport(req.ctx, { userId, unitId, unitIds, period: q.period, from: q.from, to: q.to, style: q.style, limit: q.limit ?? 12, track: q.track, narrative: narrativeChoices(q), zone: zoneOf(req.ctx, turn.user) });
      const title = `${report.track === 'fitrep' ? 'FITREP' : 'JEPES'} input`;
      figuresHold(report.narrative, q.narrative, report.casework, q.own_figures === '1');
      await spool.write(await renderReportPdf({
        title, subject: report.subject, unitLine: report.units.map((u) => u.short_name || u.name).join(', '), period: report.label, track: report.track,
        generatedAt: report.generatedAt, narrative: withEdits(report.narrative, q.narrative), pkg: report.pkg, metrics: report.metrics, counts: report.counts, awards: report.awards, trainings: report.trainings, worksheet: report.worksheet,
        classification: req.ctx.runtime.reportMarking,
      }));
      return {
        filename: `vantage-${report.track}-input-${report.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.pdf`, contentType: 'application/pdf',
        stillHeld: (after) => stillReportable(req.ctx, after, userId, unitIds),
        audit: () => { auditRead(); audit(req.ctx, { actor_id: req.user.id, action: 'export_pdf', entity: 'user', entity_id: userId, subject_id: userId !== req.user.id ? userId : null, unit_id: unitId, detail: report.label, ip: clientIp(req) }); },
      };
    },
  });
}));

miscRouter.get('/reports/csv', wrap(async (req, res) => {
  const { q, userId, unitId, unitIds, auditRead } = reportTarget(req, { auditNow: false });
  // The file holds every unit read, so it leaves only with the export permission in each of them.
  const scope = scopeFor(req.ctx, req.user, req);
  if (userId !== req.user.id && !(unitIds.length && unitIds.every((u) => can(scope, PERMISSIONS.EXPORT_DATA, u)))) throw forbidden('Exporting another Marine’s records needs the export permission in every unit it reads.');
  await sendExport(req, res, {
    authority: 'session',
    draw: async (spool, turn) => {
      stillReportable(req.ctx, turn, userId, unitIds, { exporting: true });
      const { where, params } = subjectWhere(userId, unitIds);
      // Every entry with a day in the period, one that began before it and ran into it included (ADR-0018). All time with
      // no days given is every entry, undated ones too.
      const bounds = q.period === 'all' && !q.from ? null : periodBounds(q.period, q.from, q.to, zoneOf(req.ctx, turn.user));
      const period = periodClause('activities', 'activities', bounds?.from, bounds?.to);
      const rows = (req.ctx.db.prepare(`SELECT * FROM activities WHERE ${where} AND deleted_at IS NULL AND ${period.sql} ORDER BY date DESC`).all(...params, ...period.params) as Array<Record<string, unknown>>).map((r) => hydrate(r, 'activities')!);
      await spool.write(`\uFEFF${rowsToCsv(rows.map(activityToCsvRow), ACTIVITY_CSV_COLUMNS.map((c) => c.header))}`);
      return {
        filename: `vantage-activities-${todayOf(req.ctx, turn.user)}.csv`, contentType: 'text/csv; charset=utf-8',
        stillHeld: (after) => stillReportable(req.ctx, after, userId, unitIds, { exporting: true }),
        audit: () => { auditRead(); audit(req.ctx, { actor_id: req.user.id, action: 'export_csv', entity: 'activities', subject_id: userId !== req.user.id ? userId : null, unit_id: unitId, detail: `${rows.length} rows; ${bounds ? bounds.label : 'All time'}`, ip: clientIp(req) }); },
      };
    },
  });
}));

miscRouter.get('/ai/status', wrap((req, res) => res.json(aiStatus(req.ctx, { userId: req.user.id }) satisfies AiStatus)));

miscRouter.post('/ai/assist', wrap(async (req, res) => {
  const ctx = req.ctx;
  const workflow = String(req.body?.workflow || '');
  try {
    const result = await runAiWorkflow(ctx, req.user, workflow, req.body?.input, req.body?.model, req);
    // The provider's answer awaits. It is handed back only to a session still live whose reader may still reach what it
    // was drawn from (ADR-0035): another Marine's records, a case, a unit's figures.
    assertAiInputStillAllowed(ctx, freshAuthority(ctx, req.sessionId, req.user.id).user, workflow, req.body?.input);
    audit(ctx, { actor_id: req.user.id, action: 'ai_assist', entity: 'ai_request', entity_id: result.request_id, detail: `${workflow}; ${result.model}; ${result.usage.total_tokens} tokens; suggestion only`, ip: clientIp(req) });
    res.json(result satisfies AiAssistResult);
  } catch (error) {
    if (error instanceof AiError) {
      if (error.code === 'ai_key_locked') notifyStaff(ctx, 'platform.ai', { kind: 'system', title: 'GenAI.mil key needs unlock', message: 'AI assistance is paused until the GenAI.mil key lock is cleared in the Vantage Administrator console.', actionUrl: '/admin/ai', dedupeKey: `genai-lock:${now().slice(0, 13)}` });
      audit(ctx, { actor_id: req.user.id, action: 'ai_assist_failed', entity: 'ai_request', detail: `${workflow || 'unknown'}; ${error.code}`, ip: clientIp(req) });
    }
    throw error;
  }
}));

// What a course code is listed as in the current catalogs of approved sources (ADR-0029). Course details are no
// one's record and name no one, so anyone signed in may look one up; Vantage fetches nothing to answer.
const lookupQuery = z.object({ code: z.string().max(COURSE_CODE_MAX * 4).transform((v) => cleanCourseCode(v)).pipe(z.string().min(1, 'Enter a course code.').max(COURSE_CODE_MAX)) });
miscRouter.get('/courses/lookup', wrap((req, res) => res.json(lookupCourse(req.ctx, parse(lookupQuery, req.query).code) satisfies CourseLookup)));

miscRouter.get('/maradmins', wrap(async (req, res) => {
  const ctx = req.ctx;
  let syncError: string | null = null;
  const cached = (ctx.db.prepare('SELECT COUNT(*) AS n FROM maradmins').get() as { n: number }).n > 0;
  if (ctx.runtime.maradminsEnabled) {
    if (!cached || req.query.wait === '1') { try { await syncMaradmins(ctx); } catch (e) { syncError = (e as Error).message; } }
    else syncMaradmins(ctx).catch((e: Error) => console.warn('MARADMIN feed refresh failed; the saved list is shown:', e.message));
  }
  // The list is served from what is kept, with the feed on or off: what is kept is read by today's rules first.
  readKeptAgain(ctx);
  const rows = listMaradmins(ctx, req.user);
  res.json({ rows, sync: { ...maradminSyncState(ctx), error: syncError } } satisfies MaradminList);
}));

// One message with its text and what was read from it (ADR-0068). Public text, the same for every reader but its last line: whether it names them.
miscRouter.get('/maradmins/:id', wrap((req, res) => {
  const detail = maradminDetail(req.ctx, req.user, String(req.params.id));
  if (!detail) throw notFound('No such MARADMIN.');
  res.json(detail satisfies MaradminDetail);
}));

miscRouter.put('/maradmins/:id/state', wrap((req, res) => {
  const ctx = req.ctx;
  const id = String(req.params.id);
  if (!ctx.db.prepare('SELECT 1 FROM maradmins WHERE id = ?').get(id)) throw notFound('No such MARADMIN.');
  const existing = ctx.db.prepare('SELECT read_at, saved_at FROM maradmin_user_state WHERE user_id = ? AND maradmin_id = ?').get(req.user.id, id) as { read_at: string | null; saved_at: string | null } | undefined;
  const readAt = req.body?.read === undefined ? existing?.read_at || null : (req.body.read ? now() : null);
  const savedAt = req.body?.saved === undefined ? existing?.saved_at || null : (req.body.saved ? now() : null);
  ctx.db.prepare('INSERT INTO maradmin_user_state (user_id, maradmin_id, read_at, saved_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, maradmin_id) DO UPDATE SET read_at = excluded.read_at, saved_at = excluded.saved_at').run(req.user.id, id, readAt, savedAt);
  res.json({ ok: true, read_at: readAt, saved_at: savedAt } satisfies MaradminMark);
}));

// The manual as a book to print (ADR-0082): the words Help → Manual shows, under the deployment's handling line. It is
// the same for everyone and holds no one's records, so it neither waits in the export line nor leaves an audit entry.
miscRouter.get('/manual.pdf', wrap(async (req, res) => {
  const pdf = await manualPdf(req.ctx.runtime.reportMarking, VERSION);
  res.setHeader('content-type', 'application/pdf');
  res.setHeader('content-disposition', 'attachment; filename="vantage-manual.pdf"');
  res.setHeader('cache-control', 'private, no-store');
  res.send(pdf);
}));

const humanStage = (w: { stage?: string | null; state?: string | null }) => String(w.stage || w.state || '').replace(/_/g, ' ');

miscRouter.get('/search', wrap((req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q.length < 2) return res.json({ results: [] } satisfies SearchResults);
  const scope = scopeFor(req.ctx, req.user, req);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const results: SearchResult[] = [];
  // Each opens its record at the address a notification gives it, never the list it is in.
  const own = (table: string, titleCol: string, subCol: string, type: string) => {
    const rows = req.ctx.db.prepare(`SELECT id, ${titleCol} AS title, ${subCol} AS subtitle FROM ${table} WHERE user_id = ? AND deleted_at IS NULL AND (${titleCol} LIKE ? ESCAPE '\\' COLLATE NOCASE) ORDER BY updated_at DESC LIMIT 6`).all(req.user.id, like) as Array<{ id: string; title: string; subtitle: string | null }>;
    for (const r of rows) results.push({ type, id: r.id, title: r.title, subtitle: r.subtitle, to: recordLink(table, r.id) });
  };
  // Cases first: a document number from an email is the most common thing anyone types here. Same scope as the queue.
  for (const w of listItems(req.ctx, req.user, scope, { q, limit: 8, sort: 'updated_at', direction: 'desc' }).items) {
    const ref = documentNumber(w);
    results.push({ type: 'work', id: w.id, title: ref && ref !== w.title ? `${ref} · ${w.title}` : w.title, subtitle: [humanStage(w), w.due_date ? `due ${w.due_date}` : null].filter(Boolean).join(' · ') || null, to: `/work/items/${w.id}` });
  }
  own('activities', 'title', 'date', 'activity');
  own('tasks', 'title', 'status', 'task');
  own('projects', 'name', 'status', 'project');
  own('goals', 'title', 'status', 'goal');
  own('awards', 'name', 'status', 'award');
  own('trainings', 'title', 'date', 'training');
  if (scope.readableUnitIds.length) {
    const ph = scope.readableUnitIds.map(() => '?').join(',');
    const named = holdsName(namesOf('u'), q);
    const people = req.ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, r.abbr AS rank_abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id
      WHERE u.active = 1 AND u.id IN (SELECT um.user_id FROM unit_members um WHERE um.unit_id IN (${ph})) AND ${named.sql}
      ORDER BY lower(u.last_name), lower(u.first_name), u.id LIMIT 6`).all(...scope.readableUnitIds, ...named.params) as Array<{ id: string; first_name: string; last_name: string; rank_abbr: string | null }>;
    for (const p of people) results.push({ type: 'person', id: p.id, title: `${p.rank_abbr || ''} ${p.last_name}, ${p.first_name}`.trim(), subtitle: null, to: `/team/${p.id}` });
  }
  const maradmins = req.ctx.db.prepare(`SELECT id, number, title FROM maradmins WHERE title LIKE ? ESCAPE '\\' COLLATE NOCASE OR number LIKE ? ESCAPE '\\' LIMIT 5`).all(like, like) as Array<{ id: string; number: string; title: string }>;
  for (const m of maradmins) results.push({ type: 'maradmin', id: m.id, title: `MARADMIN ${m.number}`, subtitle: m.title, to: `/maradmins?open=${encodeURIComponent(m.number)}` });
  res.json({ results: results.slice(0, 30) } satisfies SearchResults);
}));

