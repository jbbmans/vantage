import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { can, detailUnitsFor, PERMISSIONS, orgOfUnit } from '../authz/scope.ts';
import { record } from './telemetry.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { checkNamedRange } from '../lib/dateRange.ts';
import { newId, now } from '../lib/ids.ts';
import { canRead, finalCounselings, readableClause } from '../authz/records.ts';
import { isRecordTable, hydrate } from './records.ts';
import { trackOf } from './reports.ts';
import { recordPeriodClause } from './timeframes.ts';
import { counselingTypeLabel } from '../../shared/counseling.ts';
import type { RecordTable } from '../../shared/schemas.ts';
import type { ReportDraft, ReportRevision, RevisionListing, SavedSection, Section, SourceRef, SourceSnapshot, StaleSource } from '../../shared/api/misc.ts';

export type { ReportDraft, Section, SourceRef, SourceSnapshot, StaleSource };

const SOURCE_TABLES = new Set(['activities', 'trainings', 'awards', 'counselings']);

function assertSubject(ctx: AppContext, user: SessionUser, scope: Scope, subjectId: string, unitId: string | null) {
  if (subjectId === user.id) return;
  const units = detailUnitsFor(ctx, scope, subjectId);
  if (!units.length) throw forbidden('You cannot build a report for that Marine.');
  if (unitId && !units.includes(unitId)) throw forbidden('You cannot build a report for that Marine in that unit.');
}

/** The keys a package's period is sent under, so a refusal names the one at fault. */
const PERIOD_FIELDS = { from: 'period_start', to: 'period_end' };

export function createDraft(
  ctx: AppContext,
  user: SessionUser,
  scope: Scope,
  input: { title: string; period_start: string; period_end: string; subject_id?: string | null; unit_id?: string | null; track?: string; visibility?: 'private' | 'unit' },
): ReportDraft {
  const subjectId = input.subject_id || user.id;
  const unitId = input.unit_id || null;
  assertSubject(ctx, user, scope, subjectId, unitId);
  if (input.visibility === 'unit') {
    if (!unitId) throw badRequest('Choose the unit to share this report with.');
    if (!can(scope, PERMISSIONS.VIEW_RECORDS, unitId)) throw forbidden('You cannot share a report with that unit.');
  }
  if (unitId && !ctx.db.prepare('SELECT 1 FROM units WHERE id = ?').get(unitId)) throw badRequest('No such unit.', { fieldErrors: { unit_id: 'No such unit.' } });
  // A package's period follows the one range rule (ADR-0039), named at the field the request sent.
  checkNamedRange(input.period_start, input.period_end, PERIOD_FIELDS);
  const title = String(input.title || '').trim().slice(0, 200);
  if (!title) throw badRequest('Give the report a title.');

  const id = newId();
  const at = now();
  ctx.db.prepare(
    `INSERT INTO report_drafts (id, user_id, subject_id, unit_id, visibility, title, period_start, period_end, track, latest_revision, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
  ).run(id, user.id, subjectId, unitId, input.visibility || 'private', title, input.period_start, input.period_end, input.track === 'fitrep' || input.track === 'jepes' ? input.track : trackOf(ctx, subjectId), at, at);
  return getDraft(ctx, id)!;
}

export function getDraft(ctx: AppContext, id: string): ReportDraft | null {
  return (ctx.db.prepare('SELECT * FROM report_drafts WHERE id = ? AND deleted_at IS NULL').get(id) as ReportDraft | undefined) || null;
}

export function readableDraft(ctx: AppContext, user: SessionUser, scope: Scope, id: string): ReportDraft {
  const draft = getDraft(ctx, id);
  if (!draft) throw notFound('No such report.');
  if (draft.user_id === user.id || draft.subject_id === user.id) return draft;
  if (draft.visibility === 'unit' && draft.unit_id && can(scope, PERMISSIONS.VIEW_RECORDS, draft.unit_id)) return draft;
  throw forbidden('That report is not yours to open.');
}

/**
 * A report placed in a unit carries only records from that unit's Unit Instance, or records placed in no unit
 * (ADR-0008). Someone who leads a Marine in two organizations cannot carry one's records into the other's report.
 */
/** A counseling is cited once it is final (ADR-0027): a draft is its counselor's working copy, not yet the Marine's record. */
const settled = (row: { stage?: unknown }) => row.stage === undefined || row.stage === 'final';
/** The check above for one package, reading each unit's Unit Instance once however many of its records are weighed. */
function citableIn(ctx: AppContext, draft: ReportDraft) {
  const org = draft.unit_id ? orgOfUnit(ctx, draft.unit_id) : null;
  const orgs = new Map<string, string | null>();
  return (row: { unit_id?: unknown }) => {
    if (!draft.unit_id || !row.unit_id) return true;
    const unit = String(row.unit_id);
    if (!orgs.has(unit)) orgs.set(unit, orgOfUnit(ctx, unit));
    return Boolean(org) && orgs.get(unit) === org;
  };
}

/** The records a revision cites, read once per kind of record however many it cites; a deleted one is not there. */
function citedRows(ctx: AppContext, refs: ReadonlyArray<{ table: RecordTable; id: string }>): Map<string, Record<string, unknown>> {
  const byTable = new Map<RecordTable, string[]>();
  for (const ref of refs) {
    if (!isRecordTable(ref.table)) continue;
    const ids = byTable.get(ref.table);
    if (ids) ids.push(String(ref.id)); else byTable.set(ref.table, [String(ref.id)]);
  }
  const out = new Map<string, Record<string, unknown>>();
  for (const [table, ids] of byTable) {
    const rows = ctx.db.prepare(`SELECT * FROM ${table} WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL`).all(JSON.stringify(ids)) as Array<Record<string, unknown>>;
    for (const row of rows) out.set(`${table}:${row.id}`, hydrate(row, table)!);
  }
  return out;
}

/**
 * A report about another Marine placed in no unit still speaks for one Unit Instance: what it cites comes from one, so a
 * leader in two cannot join both commands' records of the same Marine in one document (ADR-0008). Your own report on
 * yourself may cite all of your own records.
 */
function assertOneInstance(ctx: AppContext, draft: ReportDraft, rows: Array<{ unit_id?: unknown }>) {
  if (draft.unit_id || draft.subject_id === draft.user_id) return;
  const instances = new Set(rows.filter((r) => r.unit_id).map((r) => orgOfUnit(ctx, String(r.unit_id))));
  if (instances.size > 1) throw forbidden('A report about another Marine cites records from one Unit Instance. Place it in a unit, or cite one instance’s records.', 'cross_instance');
}

function assertAuthor(draft: ReportDraft, user: SessionUser) {
  if (draft.user_id !== user.id) throw forbidden('Only the person writing this report can save a revision of it.');
}

/** The most packages one page of the list holds; the next page carries on from the last of them. */
export const DRAFT_PAGE = 100;

const encodeDraftCursor = (d: Pick<ReportDraft, 'updated_at' | 'id'>) => Buffer.from(`${d.updated_at}|${d.id}`).toString('base64url');
/** Where a page of packages carries on from, or null for a cursor Vantage did not give. */
function decodeDraftCursor(cursor: string): { at: string; id: string } | null {
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  return at && id ? { at, id } : null;
}

/**
 * The packages one may open, newest first, a page at a time: one's own, those about oneself, and those shared with a
 * unit whose shared records one views, as readableDraft decides. Who may open each is decided in the read, before the
 * page is cut, so a page is never short of packages one could open; next_cursor says where the next page starts.
 */
export function listDrafts(ctx: AppContext, user: SessionUser, scope: Scope, opts: { before?: string | null; limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? DRAFT_PAGE, 1), DRAFT_PAGE);
  const after = opts.before ? decodeDraftCursor(opts.before) : null;
  if (opts.before && !after) throw badRequest('That page of reports is not one Vantage gave. Reload the list.', { fieldErrors: { before: 'Not a page Vantage gave.' } });
  const rows = ctx.db.prepare(
    `SELECT * FROM report_drafts
      WHERE deleted_at IS NULL
        AND (user_id = ? OR subject_id = ? OR (visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))))
        ${after ? 'AND (updated_at < ? OR (updated_at = ? AND id < ?))' : ''}
      ORDER BY updated_at DESC, id DESC LIMIT ?`,
  ).all(user.id, user.id, JSON.stringify(scope.readableUnitIds), ...(after ? [after.at, after.at, after.id] : []), limit + 1) as ReportDraft[];
  const drafts = rows.slice(0, limit);
  return { drafts, next_cursor: rows.length > limit ? encodeDraftCursor(drafts.at(-1)!) : null };
}

/** The most records of each kind a package offers to cite, the newest first. */
export const SOURCE_LIMIT = 400;

/**
 * The records an author may cite in a package, newest first: the subject's, in the package's period by the one rule for
 * that (ADR-0018: any day of a record, an award by its award date, a counseling by its one day), that the author may
 * read, final if a counseling, and of the package's Unit Instance when it is placed in a unit. Each of those is decided
 * in the read itself, before it is cut to SOURCE_LIMIT, so records one could never cite do not crowd out the ones one
 * may (ADR-0008, ADR-0027). The same checks run again on each row as it is offered.
 */
export function availableSources(ctx: AppContext, user: SessionUser, scope: Scope, draft: ReportDraft): SourceSnapshot[] {
  const out: SourceSnapshot[] = [];
  const org = draft.unit_id ? orgOfUnit(ctx, draft.unit_id) : null;
  const citable = citableIn(ctx, draft);
  for (const table of ['activities', 'trainings', 'awards', 'counselings'] as RecordTable[]) {
    const readable = readableClause(ctx, scope, user.id, 't', { counselor: table === 'counselings' });
    const period = recordPeriodClause(table, 't', draft.period_start, draft.period_end);
    const where = ['t.user_id = ?', 't.deleted_at IS NULL', period.sql, readable.clause];
    const params: unknown[] = [draft.subject_id, ...period.params, ...readable.params];
    if (table === 'counselings') where.push(finalCounselings('t'));
    // A unit with no Unit Instance matches no other unit, as sameInstance has it: only records placed in no unit remain.
    if (draft.unit_id) {
      where.push(org ? '(t.unit_id IS NULL OR t.unit_id IN (SELECT id FROM units WHERE org_id = ?))' : 't.unit_id IS NULL');
      if (org) params.push(org);
    }
    const rows = ctx.db.prepare(`SELECT t.* FROM ${table} t WHERE ${where.join(' AND ')} ORDER BY t.date DESC LIMIT ${SOURCE_LIMIT}`)
      .all(...params) as Array<Record<string, unknown>>;
    for (const row of rows) {
      if (!canRead(scope, user.id, row as never) || !citable(row) || !settled(row)) continue;
      out.push(snapshotOf(table, row));
    }
  }
  return out.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

/**
 * The records a saved revision cites as they stand now, whether or not the list above still reaches them: one whose date
 * was corrected to outside the period is still cited, and its author keeps, updates or removes it. The list's other
 * checks hold, so a record the reader may no longer open is left out, and the revision's own snapshot stands for it.
 */
export function citedNow(ctx: AppContext, user: SessionUser, scope: Scope, draft: ReportDraft, saved: ReportRevision | null): SourceSnapshot[] {
  if (!saved) return [];
  const rows = citedRows(ctx, saved.source_snapshots);
  const citable = citableIn(ctx, draft);
  return saved.source_snapshots.flatMap((snap) => {
    const row = rows.get(`${snap.table}:${snap.id}`);
    return row && String(row.user_id) === draft.subject_id && canRead(scope, user.id, row as never) && citable(row) && settled(row) ? [snapshotOf(snap.table, row)] : [];
  });
}

/**
 * What a cited record is called: an activity's or course's title, an award's name, and a counseling by its kind, since it
 * has neither. Never by its summary, which a shared report or its export would then carry.
 */
const titleOf = (table: RecordTable, row: Record<string, unknown>) =>
  table === 'counselings' ? `${counselingTypeLabel(row.type as string | null)} counseling` : String(row.title || row.name || '');

function snapshotOf(table: RecordTable, row: Record<string, unknown>): SourceSnapshot {
  return {
    table, id: String(row.id), version: Number(row.version) || 1,
    title: titleOf(table, row), date: (row.date as string | null) ?? null,
    user_id: String(row.user_id),
    quantity: row.quantity == null ? null : Number(row.quantity),
    unit_label: (row.unit_label as string | null) ?? null,
    dollar_amount: row.dollar_amount == null ? null : Number(row.dollar_amount),
    dollar_type: (row.dollar_type as string | null) ?? null,
    result: (row.result as string | null) ?? null,
  };
}

export interface SaveRevisionInput {
  title?: string;
  period_start?: string;
  period_end?: string;
  sections: Section[];
  sources: SourceRef[];
  note?: string | null;
  base_revision?: number | null;
}

export class StaleSourceError extends Error {
  stale: StaleSource[];
  constructor(stale: StaleSource[]) {
    super('A record this report cites has changed since you wrote it. Review the new facts, then save again.');
    this.name = 'StaleSourceError';
    this.stale = stale;
  }
}

export function saveRevision(ctx: AppContext, user: SessionUser, scope: Scope, draftId: string, input: SaveRevisionInput) {
  const draft = readableDraft(ctx, user, scope, draftId);
  assertAuthor(draft, user);

  if (!Array.isArray(input.sections) || input.sections.length === 0) throw badRequest('A report needs at least one section.');
  if (input.sections.length > 40) throw badRequest('A report can hold up to 40 sections.');
  if (!Array.isArray(input.sources)) throw badRequest('Say which records this wording was built from.');
  if (input.sources.length > 400) throw badRequest('A report can cite up to 400 records.');
  for (const s of input.sources) {
    if (!isRecordTable(s.table) || !SOURCE_TABLES.has(s.table)) throw badRequest('A report can only cite activities, training, awards and counselings.');
    if (!Number.isFinite(Number(s.version))) throw badRequest('Every cited record must say which version it was.');
  }

  const sections = input.sections.map((s) => ({
    heading: String(s.heading || '').slice(0, 200),
    body: String(s.body || '').slice(0, 20_000),
    source_ids: Array.isArray(s.source_ids) ? s.source_ids.slice(0, 200).map(String) : [],
  }));

  const title = (input.title ?? draft.title).trim().slice(0, 200) || draft.title;
  const periodStart = input.period_start ?? draft.period_start;
  const periodEnd = input.period_end ?? draft.period_end;
  // A revision that names a period moves it, so the period it moves to follows the rule. One that names none keeps the
  // package's own, which is never checked again: a package made before the rule still opens and saves.
  if (input.period_start !== undefined || input.period_end !== undefined) checkNamedRange(periodStart, periodEnd, PERIOD_FIELDS);
  else if (periodStart > periodEnd) throw badRequest('The report cannot end before it starts.');

  return ctx.db.transaction(() => {
    const current = getDraft(ctx, draftId);
    if (!current) throw notFound('That report is gone.');
    if (input.base_revision != null && current.latest_revision !== input.base_revision) {
      throw conflict(`This report is now at revision ${current.latest_revision}. Copy what you have written, then reload the report before saving again.`);
    }

    const stale: StaleSource[] = [];
    const snapshots: SourceSnapshot[] = [];
    const cited: Array<Record<string, unknown>> = [];
    const rows = citedRows(ctx, input.sources);
    const citable = citableIn(ctx, draft);
    for (const ref of input.sources) {
      const row = rows.get(`${ref.table}:${ref.id}`);
      if (!row) {
        stale.push({ table: ref.table, id: ref.id, title: '', expected_version: Number(ref.version), actual_version: null, reason: 'It was deleted after you cited it.' });
        continue;
      }
      if (!canRead(scope, user.id, row as never)) throw forbidden('This report cites a record you cannot read.');
      if (String(row.user_id) !== draft.subject_id) throw badRequest('A report can only cite records belonging to the person it is about.');
      if (!citable(row)) throw forbidden('This report cites a record from another Unit Instance.', 'cross_instance');
      if (!settled(row)) throw badRequest('A report cites only a final counseling. This one is still a draft.');
      cited.push(row);
      const actual = Number(row.version) || 1;
      if (actual !== Number(ref.version)) {
        stale.push({ table: ref.table, id: ref.id, title: titleOf(ref.table, row), expected_version: Number(ref.version), actual_version: actual, reason: 'Its facts changed after this wording was written.' });
        continue;
      }
      snapshots.push(snapshotOf(ref.table, row));
    }
    assertOneInstance(ctx, draft, cited);
    if (stale.length) {
      record(ctx, 'report.stale_source_rejected', { sources: input.sources.length, stale: stale.length }, { id: user.id });
      throw new StaleSourceError(stale);
    }

    const revision = current.latest_revision + 1;
    const at = now();
    ctx.db.prepare(
      `INSERT INTO report_revisions (id, report_id, revision, title, period_start, period_end, sections, source_snapshots, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(newId(), draftId, revision, title, periodStart, periodEnd, JSON.stringify(sections), JSON.stringify(snapshots), (input.note || '').slice(0, 500) || null, user.id, at);
    ctx.db.prepare('UPDATE report_drafts SET title = ?, period_start = ?, period_end = ?, latest_revision = ?, version = version + 1, updated_at = ? WHERE id = ?')
      .run(title, periodStart, periodEnd, revision, at, draftId);

    record(ctx, 'report.revision_saved', {
      revision,
      sources: snapshots.length,
      sections: sections.length,
      characters: sections.reduce((n, sec) => n + String(sec.body || '').length, 0),
    }, { id: user.id });
    return { draft: getDraft(ctx, draftId)!, revision: getRevision(ctx, draftId, revision)! };
  })();
}

export interface RevisionRow {
  id: string; report_id: string; revision: number; title: string; period_start: string; period_end: string;
  sections: string; source_snapshots: string; note: string | null; created_by: string; created_at: string;
}

export function getRevision(ctx: AppContext, reportId: string, revision: number): ReportRevision | null {
  const row = ctx.db.prepare('SELECT * FROM report_revisions WHERE report_id = ? AND revision = ?').get(reportId, revision) as RevisionRow | undefined;
  if (!row) return null;
  return {
    ...row,
    sections: JSON.parse(row.sections || '[]') as SavedSection[],
    source_snapshots: JSON.parse(row.source_snapshots || '[]') as SourceSnapshot[],
  };
}

export function listRevisions(ctx: AppContext, reportId: string) {
  const rows = ctx.db.prepare(
    `SELECT r.revision, r.title, r.period_start, r.period_end, r.note, r.created_at, r.created_by,
            u.first_name, u.last_name
       FROM report_revisions r JOIN users u ON u.id = r.created_by
      WHERE r.report_id = ? ORDER BY r.revision DESC`
  ).all(reportId) as RevisionListing[];
  return rows;
}

/** Which cited records changed or went since a revision was saved. A caller that already read the revision passes it. */
export function revisionDrift(ctx: AppContext, reportId: string, revision: number, read?: ReturnType<typeof getRevision>): StaleSource[] {
  const saved = read && read.revision === revision && read.report_id === reportId ? read : getRevision(ctx, reportId, revision);
  if (!saved) return [];
  const drift: StaleSource[] = [];
  const rows = citedRows(ctx, saved.source_snapshots);
  for (const snap of saved.source_snapshots) {
    const row = rows.get(`${snap.table}:${snap.id}`);
    if (!row) { drift.push({ table: snap.table, id: snap.id, title: snap.title, expected_version: snap.version, actual_version: null, reason: 'It has been deleted since this revision was saved.' }); continue; }
    const actual = Number(row.version) || 1;
    if (actual !== snap.version) drift.push({ table: snap.table, id: snap.id, title: snap.title, expected_version: snap.version, actual_version: actual, reason: 'It has been edited since this revision was saved.' });
  }
  return drift;
}

export function renderRevisionText(ctx: AppContext, reportId: string, revision: number): string {
  const saved = getRevision(ctx, reportId, revision);
  if (!saved) throw notFound('No such revision.');
  const lines: string[] = [
    saved.title,
    `${saved.period_start} to ${saved.period_end}`,
    `Revision ${saved.revision}, saved ${saved.created_at}`,
    '',
  ];
  for (const section of saved.sections) {
    lines.push(section.heading.toUpperCase(), section.body, '');
  }
  lines.push('SOURCE RECORDS');
  saved.source_snapshots.forEach((s, i) => {
    const measure = [
      s.quantity != null ? `${s.quantity} ${s.unit_label || ''}`.trim() : null,
      s.dollar_amount != null ? `${s.dollar_amount} ${s.dollar_type || ''}`.trim() : null,
    ].filter(Boolean).join(', ');
    lines.push(`[${String(i + 1).padStart(2, '0')}] ${s.title} (${s.table}, ${s.date || 'no date'}, version ${s.version})${measure ? ` - ${measure}` : ''}`);
  });
  return lines.join('\n');
}
