import { createHash } from 'node:crypto';
import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { can, isMember, PERMISSIONS } from '../authz/scope.ts';
import { assertFileableProject, readableClause } from '../authz/records.ts';
import { audit } from './audit.ts';
import { record } from './telemetry.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { idFor, newId, now } from '../lib/ids.ts';
import { madeBefore } from './madeBefore.ts';
import { zonedDay } from '../lib/clock.ts';
import { appendEvent, caseView, changeStage, assertMayResolveCase, isReturn, tellReturned, caseClosed, SELF_RESOLVED_DETAIL } from './cases.ts';
import { notify, retractNotice } from './notifications.ts';
import { closeRequests, reopenRequests, whoActs } from './comments.ts';
import { hasLeftUnit } from './membership.ts';
import { orgOfUnit } from '../authz/scope.ts';
import { summariesFor } from './caseDiagnosis.ts';
import { STAGES, STATE_TO_STAGE, type SimpleStage, type Stage } from '../../shared/caseModel.ts';
import { KEY_SEPARATOR, TYPED_KEY, documentNumber } from '../../shared/documentName.ts';
import type { WorkItemDetail, WorkItemRow } from '../../shared/caseView.ts';
import { actionNoteProblem } from '../../shared/api/work.ts';
import type { ClearQueuePreview, DeletedWork, DeleteWorkResult, RestoreWorkResult, WorkActionResult, WorkActionRow, WorkItemList, WorkQueueEntry, WorkView, WorkViewRow } from '../../shared/api/work.ts';
import { zoneOf } from '../lib/zone.ts';
import { parse } from '../lib/http.ts';
import { activitySchema } from '../../shared/schemas.ts';
import { UNIT_SETTING_LIMITS, normalizeUnitSettings } from '../../shared/unitConfig.ts';
import { replayedWorkRequest, workRequestKey, type WorkRequest } from './workRequests.ts';
import { parseMoney, roundMoney } from '../../shared/money.ts';

export type { WorkItemRow };

export const WORK_STATES = ['open', 'in_progress', 'waiting', 'resolved', 'not_applicable'] as const;
export type WorkState = (typeof WORK_STATES)[number];
const CLOSED_STATES = new Set<string>(['resolved', 'not_applicable']);

const hydrate = <T extends WorkItemRow>(row: T): Omit<T, 'data'> & { data: Record<string, string> } => ({ ...row, data: JSON.parse(row.data || '{}') as Record<string, string> });

/** What says whose a case is, and so who may read it, hold it or give it to somebody. */
type Standing = Pick<WorkItemRow, 'visibility' | 'unit_id' | 'owner_id' | 'claimed_by'>;
const shared = (row: Pick<WorkItemRow, 'visibility' | 'unit_id'>) => row.visibility === 'unit' && Boolean(row.unit_id);
/** Work a unit shares, as against one person's own list. */
export const sharedWithUnit = shared;
const stillHere = (scope: Scope, row: Standing) => !shared(row) || isMember(scope, row.unit_id);

export function readable(scope: Scope, user: SessionUser, row: Standing): boolean {
  if (shared(row)) return isMember(scope, row.unit_id);
  return row.owner_id === user.id || row.claimed_by === user.id;
}

const mine = (scope: Scope, user: SessionUser, row: Standing) => row.owner_id === user.id && stillHere(scope, row);
const holder = (scope: Scope, user: SessionUser, row: Standing) => row.claimed_by === user.id && stillHere(scope, row);
const bit = (scope: Scope, row: Standing, flag: number) => (row.unit_id ? can(scope, flag, row.unit_id) : false);

export const mayClaim = (scope: Scope, user: SessionUser, row: WorkItemRow) =>
  mine(scope, user, row) || bit(scope, row, PERMISSIONS.CLAIM_WORK);

export const mayResolve = (scope: Scope, user: SessionUser, row: WorkItemRow) =>
  mine(scope, user, row) || bit(scope, row, PERMISSIONS.RESOLVE_WORK);

/** Handing a case to somebody, or freeing one somebody is sitting on. */
export const mayReassign = (scope: Scope, user: SessionUser, row: Standing) =>
  mine(scope, user, row) || bit(scope, row, PERMISSIONS.REASSIGN_WORK) || bit(scope, row, PERMISSIONS.MANAGE_RECORDS);

export const mayEditFields = (scope: Scope, user: SessionUser, row: WorkItemRow) =>
  mine(scope, user, row) || bit(scope, row, PERMISSIONS.EDIT_WORK);
export const isImported = (row: WorkItemRow) => Boolean(row.source_file_id || row.import_job_id);

export const mayProgress = (scope: Scope, user: SessionUser, row: WorkItemRow) =>
  holder(scope, user, row) || mine(scope, user, row) || bit(scope, row, PERMISSIONS.MANAGE_RECORDS);

export const mayAct = (scope: Scope, user: SessionUser, row: WorkItemRow) =>
  holder(scope, user, row) || mine(scope, user, row) || bit(scope, row, PERMISSIONS.MANAGE_RECORDS);

export function getItem(ctx: AppContext, id: string): WorkItemRow | null {
  return (ctx.db.prepare('SELECT * FROM work_items WHERE id = ? AND deleted_at IS NULL').get(id) as WorkItemRow | undefined) || null;
}

export function readableItem(ctx: AppContext, user: SessionUser, scope: Scope, id: string): WorkItemRow {
  const row = getItem(ctx, id);
  if (!row) throw notFound('No such work item.');
  if (!readable(scope, user, row)) throw forbidden('That work is not yours to open.');
  return row;
}

export interface ListOptions {
  unitId?: string | null;
  state?: string | null;
  stage?: string | null;
  simpleStage?: SimpleStage;
  active?: boolean;
  claimed?: 'me' | 'anyone' | 'nobody' | null;
  projectId?: string | null;
  /** Narrow to one procedure, or 'none' for work that follows none. */
  procedure?: string | null;
  q?: string | null;
  dueBefore?: string | null;
  sort?: string | null;
  direction?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  /** Give each row a one-line reading from the case diagnoser (ADR-0022). */
  diagnose?: boolean;
}

/**
 * The stage a case is at, in the lifecycle's order, as SQL: its stage, or for a case recorded before stages were kept the
 * one its state stands for, as stageOf reads it. All of it is the application's own constants.
 */
const legacyStage = `CASE w.state ${Object.entries(STATE_TO_STAGE).map(([state, stage]) => `WHEN '${state}' THEN '${stage}'`).join(' ')} ELSE 'not_started' END`;
const stageOrder = `CASE COALESCE(NULLIF(w.stage, ''), ${legacyStage}) ${STAGES.map((stage, i) => `WHEN '${stage}' THEN ${i}`).join(' ')} ELSE ${STAGES.length} END`;

/** What the queue sorts by, as SQL. The Stage column sorts in the lifecycle's order, not the alphabet's. */
const SORTABLE: Record<string, string> = {
  due_date: 'w.due_date', title: 'w.title', reference: 'w.reference', amount: 'w.amount',
  quantity: 'w.quantity', state: stageOrder, stage: stageOrder, updated_at: 'w.updated_at', natural_key: 'w.natural_key',
};

export function listItems(ctx: AppContext, user: SessionUser, scope: Scope, opts: ListOptions & { diagnose: true }): WorkItemList;
export function listItems(ctx: AppContext, user: SessionUser, scope: Scope, opts?: ListOptions): WorkItemList<WorkQueueEntry>;
export function listItems(ctx: AppContext, user: SessionUser, scope: Scope, opts: ListOptions = {}): WorkItemList<WorkQueueEntry> {
  const readableUnits = scope.unitIds;
  const where: string[] = ['w.deleted_at IS NULL'];
  const params: unknown[] = [];

  // Each branch of the OR tests one indexed column (the owner, the holder, the units read), so each is read by its index
  // and nothing else of the table is (ADR-0042). Written as one condition with an OR inside, it read the whole table.
  const own = "(w.visibility <> 'unit' OR w.unit_id IS NULL)";
  const branches = [`(${own} AND w.owner_id = ?)`, `(${own} AND w.claimed_by = ?)`];
  if (readableUnits.length) branches.push(`(w.visibility = 'unit' AND w.unit_id IN (${readableUnits.map(() => '?').join(',')}))`);
  where.push(`(${branches.join(' OR ')})`);
  params.push(user.id, user.id, ...readableUnits);

  if (opts.unitId) { where.push('w.unit_id = ?'); params.push(opts.unitId); }
  if (opts.state) { where.push('w.state = ?'); params.push(opts.state); }
  if (opts.stage) { where.push('w.stage = ?'); params.push(opts.stage); }
  // Keep exact state and stage filters for API readers. The queue groups the same states as its badges.
  if (opts.simpleStage === 'open') where.push("w.state = 'open'");
  if (opts.simpleStage === 'working') where.push("w.state IN ('in_progress', 'waiting')");
  if (opts.simpleStage === 'done') where.push("w.state IN ('resolved', 'not_applicable')");
  if (opts.active) where.push("w.state NOT IN ('resolved', 'not_applicable')");
  if (opts.projectId) { where.push('w.project_id = ?'); params.push(opts.projectId); }
  if (opts.procedure === 'none') where.push('w.procedure_key IS NULL');
  else if (opts.procedure) { where.push('w.procedure_key = ?'); params.push(opts.procedure); }
  if (opts.claimed === 'me') { where.push('w.claimed_by = ?'); params.push(user.id); }
  else if (opts.claimed === 'nobody') where.push('w.claimed_by IS NULL');
  else if (opts.claimed === 'anyone') where.push('w.claimed_by IS NOT NULL');
  if (opts.dueBefore) { where.push('w.due_date IS NOT NULL AND w.due_date <= ?'); params.push(opts.dueBefore); }
  if (opts.q && opts.q.trim()) {
    const needle = `%${opts.q.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    // A pasted dollar figure is an exact amount match, alongside the existing literal identifier search.
    const input = opts.q.trim().replace(/^−/, '-');
    const money = /^(?:[-+]?[\d$,(]|USD)/i.test(input) && /[.$,()]/.test(input) ? parseMoney(input) : null;
    const amount = money?.ok ? ' OR w.amount = ?' : '';
    // A document a sheet knows by several columns is looked for by its number as it is shown (keyText).
    where.push("(lower(w.title) LIKE ? ESCAPE '\\' OR lower(replace(w.natural_key, ?, ' / ')) LIKE ? ESCAPE '\\' OR lower(COALESCE(w.reference, '')) LIKE ? ESCAPE '\\'" + amount + ")");
    params.push(needle, KEY_SEPARATOR, needle, needle);
    if (money?.ok) params.push(money.cents / 100);
  }

  const sort = String(opts.sort);
  const column = Object.hasOwn(SORTABLE, sort) ? SORTABLE[sort] : SORTABLE.due_date;
  const direction = opts.direction === 'desc' ? 'DESC' : 'ASC';
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
  const offset = Math.max(Number(opts.offset) || 0, 0);

  const clause = where.join(' AND ');
  // How many cases the filters find, and how many of them the reader holds.
  const counted = ctx.db.prepare(`SELECT COUNT(*) AS n, COUNT(CASE WHEN w.claimed_by = ? THEN 1 END) AS mine FROM work_items w WHERE ${clause}`)
    .get(user.id, ...params) as { n: number; mine: number };
  const total = counted.n;
  // A project is named only to someone who may read it, so a link cannot show a project that has since moved away.
  const project = readableClause(ctx, scope, user.id, 'p', { memberReadable: true });
  const rows = ctx.db.prepare(
    `SELECT w.*, h.first_name || ' ' || h.last_name AS holder_name, hr.abbr AS holder_rank, p.name AS project_name
       FROM work_items w LEFT JOIN users h ON h.id = w.claimed_by LEFT JOIN ranks hr ON hr.id = h.rank_id
       LEFT JOIN projects p ON p.id = w.project_id AND p.deleted_at IS NULL AND ${project.clause}
      WHERE ${clause} ORDER BY (${column} IS NULL), ${column} ${direction}, w.natural_key ASC, w.id ASC LIMIT ? OFFSET ?`
  ).all(...project.params, ...params, limit, offset) as Array<WorkItemRow & Pick<WorkQueueEntry, 'holder_name' | 'holder_rank' | 'project_name'>>;

  const readings = opts.diagnose ? summariesFor(ctx, user, rows) : null;
  return { total, held_by_me: counted.mine, limit, offset, items: rows.map((r) => (readings ? { ...hydrate(r), diagnosis: readings[r.id] ?? null } : hydrate(r))) };
}

export function itemDetail(ctx: AppContext, user: SessionUser, scope: Scope, id: string): WorkItemDetail {
  const row = readableItem(ctx, user, scope, id);
  const actions = ctx.db.prepare(
    `SELECT a.*, u.first_name, u.last_name, r.abbr AS rank_abbr
       FROM work_actions a JOIN users u ON u.id = a.user_id LEFT JOIN ranks r ON r.id = u.rank_id
      WHERE a.work_item_id = ? ORDER BY a.occurred_at DESC, a.created_at DESC LIMIT 200`
  ).all(id) as Array<Record<string, unknown>>;
  const source = row.source_file_id
    ? (ctx.db.prepare('SELECT id, filename, created_at, sha256 FROM source_files WHERE id = ?').get(row.source_file_id) as WorkItemDetail['source'] | undefined) ?? null
    : null;
  const readableProject = readableClause(ctx, scope, user.id, 'p', { memberReadable: true });
  const project = row.project_id
    ? (ctx.db.prepare(`SELECT p.id, p.name, p.target_date FROM projects p WHERE p.id = ? AND p.deleted_at IS NULL AND ${readableProject.clause}`).get(row.project_id, ...readableProject.params) as WorkItemDetail['project'] | undefined) ?? null
    : null;
  return { item: hydrate(row), actions, source, project, contributors: contributors(ctx, id), case: caseView(ctx, user, scope, row) };
}

export function contributors(ctx: AppContext, itemId: string) {
  const rows = ctx.db.prepare(
    `SELECT a.user_id, u.first_name, u.last_name, r.abbr AS rank_abbr,
            COUNT(*) AS actions, MIN(a.occurred_at) AS first_at, MAX(a.occurred_at) AS last_at
       FROM work_actions a JOIN users u ON u.id = a.user_id LEFT JOIN ranks r ON r.id = u.rank_id
      WHERE a.work_item_id = ? GROUP BY a.user_id ORDER BY actions DESC`
  ).all(itemId) as Array<Record<string, unknown>>;
  return rows;
}

function reload(ctx: AppContext, id: string): WorkItemRow {
  const row = getItem(ctx, id);
  if (!row) throw notFound('That work item is gone.');
  return row;
}

export function claimItem(ctx: AppContext, user: SessionUser, scope: Scope, id: string, expectedVersion: number | null, request?: WorkRequest) {
  return ctx.db.transaction(() => {
    const row = reload(ctx, id);
    if (!readable(scope, user, row)) throw forbidden('That work is not yours to claim.');
    if (replayedWorkRequest(ctx, user, id, request, 'claimed')) return hydrate(row);
    if (!mayClaim(scope, user, row)) throw forbidden('You can see this work but you are not cleared to pick it up.');
    // Before the version: a claim that lost to another is always on an old version, and whose row it is now says more.
    if (row.claimed_by && row.claimed_by !== user.id) {
      const holder = ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(row.claimed_by) as { first_name: string; last_name: string } | undefined;
      throw conflict(holder ? `${holder.first_name} ${holder.last_name} already picked this up.` : 'Someone else already picked this up.');
    }
    if (CLOSED_STATES.has(row.state)) throw conflict('This work is already closed.');
    if (expectedVersion != null && row.version !== expectedVersion) throw conflict('This row changed while you were looking at it. Reload and try again.');
    // Claiming what you already hold changes nothing, and must not add a second entry to the sealed history.
    if (row.claimed_by === user.id) return hydrate(row);
    const at = now();
    ctx.db.prepare(
      `UPDATE work_items SET claimed_by = ?, claimed_at = ?, state = CASE WHEN state = 'open' THEN 'in_progress' ELSE state END,
              stage = CASE WHEN state = 'open' THEN 'researching' ELSE COALESCE(stage, 'researching') END, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(user.id, at, at, id);
    appendEvent(ctx, { item: row, actorId: user.id, kind: 'claimed', ...(request ? { idempotencyKey: workRequestKey(user.id, id, request), body: { request_fingerprint: request.fingerprint } } : {}) });
    record(ctx, 'work.claimed', { bulk: Boolean(request), count: 1 }, { id: user.id });
    return hydrate(reload(ctx, id));
  })();
}

/**
 * Tells a holder their claim went: lapsed, or released by someone else (ADR-0031). On a shared case they still read, the
 * notice names it; on a private one they no longer can, so it names none.
 */
function tellReleased(ctx: AppContext, row: WorkItemRow, title: string, actorId: string | null, dedupeKey: string) {
  if (!row.claimed_by) return;
  notify(ctx, row.claimed_by, shared(row)
    ? { kind: 'work_released', title, actionUrl: `/work/items/${row.id}`, entity: 'work_items', entityId: row.id, actorId, dedupeKey }
    : { kind: 'work_released', title, actionUrl: '/work', actorId, orgId: orgOfUnit(ctx, row.unit_id), dedupeKey });
}

export function releaseItem(ctx: AppContext, user: SessionUser, scope: Scope, id: string, expectedVersion: number | null, request?: WorkRequest, opts: { quiet?: boolean } = {}) {
  return ctx.db.transaction(() => {
    const row = reload(ctx, id);
    if (!readable(scope, user, row)) throw forbidden('That work is not yours.');
    if (replayedWorkRequest(ctx, user, id, request, 'released')) return hydrate(row);
    if (expectedVersion != null && row.version !== expectedVersion) throw conflict('This row changed while you were looking at it. Reload and try again.');
    if (!(holder(scope, user, row) || mayReassign(scope, user, row))) {
      throw forbidden('Only the person holding this work, or somebody who can reassign work here, can release it.');
    }
    if (!row.claimed_by) return hydrate(row);
    if (CLOSED_STATES.has(row.state)) throw conflict('This work is already closed.');
    const at = now();
    ctx.db.prepare(
      `UPDATE work_items SET claimed_by = NULL, claimed_at = NULL,
              stage = CASE WHEN state = 'in_progress' AND COALESCE(stage, 'researching') = 'researching' THEN 'not_started' ELSE stage END,
              state = CASE WHEN state = 'in_progress' AND COALESCE(stage, 'researching') = 'researching' THEN 'open' ELSE state END,
              version = version + 1, updated_at = ? WHERE id = ?`
    ).run(at, id);
    appendEvent(ctx, { item: row, actorId: user.id, kind: 'released', subjectId: row.claimed_by !== user.id ? row.claimed_by : null, ...(request ? { idempotencyKey: workRequestKey(user.id, id, request), body: { request_fingerprint: request.fingerprint } } : {}) });
    if (!opts.quiet && row.claimed_by !== user.id) tellReleased(ctx, row, `${whoActs(user)} released your claim on work`, user.id, `claim-released:${id}:${row.claimed_at}`);
    record(ctx, 'work.released', { held_hours: row.claimed_at ? Math.max(0, (Date.parse(at) - Date.parse(row.claimed_at)) / 3_600_000) : 0 }, { id: user.id });
    return hydrate(reload(ctx, id));
  })();
}

export function createItem(
  ctx: AppContext,
  user: SessionUser,
  scope: Scope,
  input: { unit_id?: string | null; title: string; reference?: string | null; due_date?: string | null; project_id?: string | null; visibility?: string },
  name?: string | null,
) {
  const id = idFor(user.id, 'work item', name);
  if (madeBefore(ctx, 'work_items', id)) return hydrate(readableItem(ctx, user, scope, id));
  const title = String(input.title || '').trim();
  if (!title) throw badRequest('A piece of work needs a title.', { fieldErrors: { title: 'Required.' } });
  if (title.length > 300) throw badRequest('Keep the title under 300 characters.', { fieldErrors: { title: 'Limit 300 characters.' } });

  const unitId = input.unit_id || null;
  const visibility = input.visibility === 'private' ? 'private' : 'unit';
  if (visibility === 'unit') {
    if (!unitId) throw badRequest('Choose the unit this work belongs to.');
    if (!can(scope, PERMISSIONS.CREATE_SHARED_WORK, unitId)) throw forbidden('You cannot put work on that unit’s queue.');
  } else if (unitId && !isMember(scope, unitId)) {
    throw forbidden('You are not a member of that unit.');
  }

  const projectId = input.project_id ? assertFileableProject(ctx, scope, user.id, String(input.project_id), unitId).id : null;

  const at = now();
  ctx.db.prepare(
    `INSERT INTO work_items (id, unit_id, owner_id, visibility, source_file_id, import_job_id, natural_key, row_hash, source_row,
                             title, reference, due_date, amount, amount_type, quantity, unit_label, state, data, project_id, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?, '', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, 'open', '{}', ?, 1, ?, ?)`
  ).run(id, unitId, user.id, visibility, `${TYPED_KEY}${id}`, title, input.reference?.trim() || null, input.due_date || null, projectId, at, at);
  ctx.db.prepare("UPDATE work_items SET stage = 'not_started' WHERE id = ?").run(id);
  appendEvent(ctx, { item: { id, unit_id: unitId }, actorId: user.id, kind: 'created', body: { origin: 'typed' } });
  audit(ctx, { actor_id: user.id, action: 'work_created', entity: 'work_items', entity_id: id, unit_id: unitId });
  record(ctx, 'work.created', { manual: true, count: 1 }, { id: user.id });
  return hydrate(reload(ctx, id));
}

/** How long a claim holds in each Unit Instance (ADR-0012), within the limits Vantage sets. */
function claimExpiryByOrg(ctx: AppContext): Map<string, number> {
  const rows = ctx.db.prepare('SELECT id, settings FROM organizations').all() as Array<{ id: string; settings: string }>;
  return new Map(rows.map((o) => {
    let raw: unknown = {};
    try { raw = JSON.parse(o.settings || '{}'); } catch { /* the default */ }
    return [o.id, normalizeUnitSettings(raw).work.claimExpiryHours];
  }));
}

/**
 * Give up claims nobody has touched for a while, so work does not sit behind somebody who moved on. How long is each
 * Unit Instance's setting; `afterHours` names one window for every claim instead.
 */
export function releaseStaleClaims(ctx: AppContext, afterHours?: number): number {
  const byOrg = afterHours === undefined ? claimExpiryByOrg(ctx) : new Map<string, number>();
  const fallback = UNIT_SETTING_LIMITS.claimExpiryHours.default;
  const windowOf = (orgId: string | null) => afterHours ?? (orgId ? byOrg.get(orgId) : undefined) ?? fallback;
  const cutoffOf = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const widest = cutoffOf(afterHours ?? Math.min(fallback, ...byOrg.values()));
  const stale = (ctx.db.prepare(
    `SELECT w.id, w.unit_id, w.claimed_by, w.claimed_at, w.updated_at, u.org_id FROM work_items w LEFT JOIN units u ON u.id = w.unit_id
      WHERE w.claimed_by IS NOT NULL AND w.deleted_at IS NULL
        AND w.state IN ('open', 'in_progress') AND w.claimed_at < ? AND w.updated_at < ?`
  ).all(widest, widest) as Array<{ id: string; unit_id: string | null; claimed_by: string; claimed_at: string; updated_at: string; org_id: string | null }>)
    .map((row) => ({ ...row, hours: windowOf(row.org_id) }))
    .filter((row) => row.claimed_at < cutoffOf(row.hours) && row.updated_at < cutoffOf(row.hours));
  if (!stale.length) return 0;
  const at = now();
  ctx.db.transaction(() => {
    for (const row of stale) {
      ctx.db.prepare(
        `UPDATE work_items SET claimed_by = NULL, claimed_at = NULL,
                stage = CASE WHEN state = 'in_progress' AND COALESCE(stage, 'researching') = 'researching' THEN 'not_started' ELSE stage END,
                state = CASE WHEN state = 'in_progress' AND COALESCE(stage, 'researching') = 'researching' THEN 'open' ELSE state END,
                version = version + 1, updated_at = ? WHERE id = ?`
      ).run(at, row.id);
      appendEvent(ctx, { item: row, actorId: null, kind: 'claim_expired', subjectId: row.claimed_by, body: { after_hours: row.hours } });
      const item = reload(ctx, row.id);
      tellReleased(ctx, { ...item, claimed_by: row.claimed_by }, `Your claim on work lapsed after ${row.hours} hours untouched`, null, `claim-lapsed:${row.id}:${row.claimed_at}`);
      audit(ctx, { actor_id: null, action: 'work_claim_expired', entity: 'work_items', entity_id: row.id, subject_id: row.claimed_by, unit_id: row.unit_id, detail: `untouched for ${row.hours}h` });
    }
  })();
  return stale.length;
}

/** Puts back in the queue one unit case held by somebody who has left the unit, and says on its history why the claim ended. */
function releaseDeparted(ctx: AppContext, row: WorkItemRow, holderId: string, actorId: string | null) {
  ctx.db.prepare(
    `UPDATE work_items SET claimed_by = NULL, claimed_at = NULL,
            stage = CASE WHEN state = 'in_progress' AND COALESCE(stage, 'researching') = 'researching' THEN 'not_started' ELSE stage END,
            state = CASE WHEN state = 'in_progress' AND COALESCE(stage, 'researching') = 'researching' THEN 'open' ELSE state END,
            version = version + 1, updated_at = ? WHERE id = ?`
  ).run(now(), row.id);
  appendEvent(ctx, { item: row, actorId, kind: 'claim_expired', subjectId: holderId, body: { reason: 'left_unit' } });
  audit(ctx, { actor_id: actorId, action: 'work_claim_released_on_departure', entity: 'work_items', entity_id: row.id, subject_id: holderId, unit_id: row.unit_id });
}

/** What somebody leaving a unit held there and had not finished. A closed case keeps who held it, as an ordinary release leaves it. */
export function releaseClaimsOnDeparture(ctx: AppContext, userId: string, unitId: string, actorId: string | null): number {
  const held = ctx.db.prepare(
    `SELECT * FROM work_items WHERE claimed_by = ? AND unit_id = ? AND visibility = 'unit' AND deleted_at IS NULL
        AND state NOT IN ('resolved', 'not_applicable')`
  ).all(userId, unitId) as WorkItemRow[];
  for (const row of held) releaseDeparted(ctx, row, userId, actorId);
  return held.length;
}

/**
 * Open work that has just come back to the queue in the hands of somebody who left the unit meanwhile. A departure
 * releases what the person holds that day, and this is the same release for a case that was out of its reach then.
 * Returns whether the claim was released.
 */
function releaseIfHolderLeft(ctx: AppContext, id: string, actorId: string): boolean {
  const row = reload(ctx, id);
  if (!row.claimed_by || !row.unit_id || !shared(row) || CLOSED_STATES.has(row.state) || !hasLeftUnit(ctx, row.claimed_by, row.unit_id)) return false;
  releaseDeparted(ctx, row, row.claimed_by, actorId);
  return true;
}

/** Moves a case from its stage (changeStage), and puts one reopened after its holder left the unit back in the queue. */
export function moveItemStage(ctx: AppContext, user: SessionUser, scope: Scope, id: string, body: unknown): WorkItemRow {
  return ctx.db.transaction(() => {
    const wasClosed = CLOSED_STATES.has(reload(ctx, id).state);
    const moved = changeStage(ctx, user, scope, id, body);
    return wasClosed && releaseIfHolderLeft(ctx, id, user.id) ? reload(ctx, id) : moved;
  })();
}

export interface ItemPatch {
  state?: WorkState;
  acknowledge_source_change?: boolean;
  title?: string;
  reference?: string | null;
  due_date?: string | null;
  project_id?: string | null;
}

const EDITABLE_FIELDS = ['title', 'reference', 'due_date'] as const;

export function updateItem(ctx: AppContext, user: SessionUser, scope: Scope, id: string, patch: ItemPatch, expectedVersion: number | null) {
  return ctx.db.transaction(() => {
    const row = reload(ctx, id);
    if (!readable(scope, user, row)) throw forbidden('That work is not yours.');
    if (expectedVersion != null && row.version !== expectedVersion) throw conflict('This row changed while you were looking at it. Reload and try again.');
    const at = now();
    const sets: string[] = ['version = version + 1', 'updated_at = ?'];
    const params: unknown[] = [at];
    const after: Array<() => void> = [];

    if (patch.state) {
      if (!WORK_STATES.includes(patch.state)) throw badRequest('That is not a state a work item can be in.');
      const closing = CLOSED_STATES.has(patch.state);
      const reopening = CLOSED_STATES.has(row.state) && !closing;
      if (closing || reopening) {
        if (!mayResolve(scope, user, row)) {
          throw forbidden(closing
            ? 'You can work this document but closing one out is not yours to do.'
            : 'Reopening a closed document is not yours to do.');
        }
      } else if (!mayProgress(scope, user, row)) {
        throw forbidden('Pick this work up before changing it.');
      }
      const facts = row.procedure_key && patch.state === 'resolved' ? assertMayResolveCase(ctx, row, user) : null;
      if (row.procedure_key && patch.state === 'not_applicable') {
        throw conflict('This work follows a procedure. Mark it not applicable from the document, with the reason.', 'reason_required');
      }
      const stageNow = (row as WorkItemRow & { stage?: string | null }).stage || STATE_TO_STAGE[row.state];
      const returning = isReturn(stageNow as Stage, STATE_TO_STAGE[patch.state]);
      if (returning && row.claimed_by !== user.id) {
        throw conflict('This work is waiting to be verified. Return it for correction from its stage, saying what needs correcting.', 'reason_required');
      }
      if (returning) after.push(() => tellReturned(ctx, user, row as never));
      // Only a case that really closes now tells its holder: sending the same closed state again changes nothing.
      if (closing && stageNow !== STATE_TO_STAGE[patch.state]) after.push(() => caseClosed(ctx, user, row as never, STATE_TO_STAGE[patch.state!] as Stage));
      sets.push('state = ?'); params.push(patch.state);
      if (patch.state !== row.state) { sets.push('resolved_at = ?'); params.push(patch.state === 'resolved' ? at : null); }
      const toStage = STATE_TO_STAGE[patch.state];
      sets.push('stage = ?'); params.push(toStage);
      if (patch.state !== 'waiting') { sets.push('waiting_category = NULL', 'waiting_since = NULL'); }
      const fromStage = (row as WorkItemRow & { stage?: string | null }).stage || STATE_TO_STAGE[row.state];
      if (fromStage !== toStage) {
        appendEvent(ctx, { item: row, actorId: user.id, kind: 'stage_changed', body: { from: fromStage, to: toStage, reason: null } });
        if (toStage === 'resolved') appendEvent(ctx, { item: row, actorId: user.id, kind: 'resolved', body: facts?.selfResolved ? { self_resolved: true } : {} });
        if (CLOSED_STATES.has(row.state) && !closing) appendEvent(ctx, { item: row, actorId: user.id, kind: 'reopened', body: {} });
        // A case closed or reopened here is in the trail as one moved from its stage is (ADR-0040), once the change is made.
        if (closing || reopening) after.push(() => audit(ctx, { actor_id: user.id, action: closing ? 'work_closed' : 'work_reopened', entity: 'work_items', entity_id: id, unit_id: row.unit_id, detail: facts?.selfResolved ? `${toStage}; ${SELF_RESOLVED_DETAIL}` : toStage }));
        if (reopening) after.push(() => { releaseIfHolderLeft(ctx, id, user.id); });
      }
    }

    const edits = EDITABLE_FIELDS.filter((f) => patch[f] !== undefined);
    if (edits.length) {
      if (isImported(row)) {
        throw forbidden('This row came from an imported sheet. Its values are what the sheet said. Record an action instead of rewriting them.');
      }
      if (!mayEditFields(scope, user, row)) throw forbidden('Changing this row is not yours to do.');
      for (const field of edits) {
        const value = patch[field];
        if (field === 'title') {
          const title = String(value ?? '').trim();
          if (!title) throw badRequest('A work item needs a title.', { fieldErrors: { title: 'Required.' } });
          if (title.length > 300) throw badRequest('Keep the title under 300 characters.');
          sets.push('title = ?'); params.push(title);
        } else {
          sets.push(`${field} = ?`); params.push(value === '' || value == null ? null : String(value));
        }
      }
    }

    if (patch.project_id !== undefined) {
      if (!mayEditFields(scope, user, row)) throw forbidden('Filing this work under a project is not yours to do.');
      if (patch.project_id) {
        sets.push('project_id = ?'); params.push(assertFileableProject(ctx, scope, user.id, String(patch.project_id), row.unit_id).id);
      } else {
        sets.push('project_id = NULL');
      }
    }

    if (patch.acknowledge_source_change) {
      if (!mayProgress(scope, user, row) && !mayEditFields(scope, user, row)) throw forbidden('That is not yours to acknowledge.');
      sets.push('source_changed_at = NULL');
    }
    if (sets.length === 2) throw badRequest('Nothing to change.');
    ctx.db.prepare(`UPDATE work_items SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
    for (const tell of after) tell();
    return hydrate(reload(ctx, id));
  })();
}

export interface ActionInput {
  kind: string;
  note?: string | null;
  occurred_at?: string | null;
  quantity?: number | null;
  unit_label?: string | null;
  dollar_amount?: number | null;
  dollar_type?: string | null;
  draft_record?: boolean;
  resolve?: boolean;
  category?: string | null;
  eval_area?: string | null;
}

export const ACTION_KINDS = ['worked', 'contacted', 'escalated', 'corrected', 'reconciled', 'validated', 'resolved', 'noted'] as const;

export function recordAction(
  ctx: AppContext,
  user: SessionUser,
  scope: Scope,
  itemId: string,
  input: ActionInput,
  idempotencyKey: string | null,
): WorkActionResult {
  const scopedKey = idempotencyKey ? `${user.id}:${itemId}:${idempotencyKey}` : null;

  const kind = ACTION_KINDS.includes(input.kind as never) ? input.kind : 'worked';
  const occurredAt = input.occurred_at && /^\d{4}-\d{2}-\d{2}$/.test(input.occurred_at) ? input.occurred_at : zonedDay(zoneOf(ctx, user));
  const note = (input.note || '').slice(0, 5000) || null;
  const quantity = input.quantity == null ? null : Number(input.quantity);
  const dollarAmount = input.dollar_amount == null ? null : roundMoney(Number(input.dollar_amount));
  // What this request asks for, so a retry with a changed body is told so instead of getting the saved action back.
  const fingerprint = createHash('sha256').update(JSON.stringify([
    kind, note, input.occurred_at ?? null, quantity, input.unit_label || null, dollarAmount, input.dollar_type || null,
    Boolean(input.draft_record), Boolean(input.resolve), input.category || null, input.eval_area || null,
  ])).digest('hex');

  return ctx.db.transaction(() => {
    const row = reload(ctx, itemId);
    if (!readable(scope, user, row)) throw forbidden('That work is not yours.');
    // A retry of an action already saved answers with that action before anything is checked again: the instance's
    // value types can change between a lost response and its retry, and a refused retry invites entering it twice.
    if (scopedKey) {
      const prior = ctx.db.prepare('SELECT * FROM work_actions WHERE idempotency_key = ?').get(scopedKey) as WorkActionRow | undefined;
      if (prior) {
        const event = ctx.db.prepare(`SELECT body FROM work_events WHERE work_item_id = ? AND kind = 'action_recorded' AND json_extract(body, '$.action_id') = ?`).get(itemId, prior.id) as { body: string } | undefined;
        const saved = event ? (JSON.parse(event.body) as { request_fingerprint?: string }).request_fingerprint : undefined;
        // Actions saved before fingerprints were kept answer every retry, as they always did.
        if (saved && saved !== fingerprint) {
          throw conflict('An action was already recorded with this request, and it differs from this one. Reload the document to see what was saved, then record any change as a new action.', 'idempotency_conflict');
        }
        return { action: prior, item: hydrate(row), activity_id: prior.activity_id, replayed: true };
      }
    }
    // Refused, never cut to fit: the end of a note is often the outcome, and the entry is what an evaluation cites.
    const noteProblem = actionNoteProblem(note?.length ?? 0, Boolean(input.draft_record));
    if (noteProblem) throw badRequest(noteProblem, { fieldErrors: { note: noteProblem } });
    if (quantity != null && !Number.isFinite(quantity)) throw badRequest('The amount of work done is not a number.');
    if (dollarAmount != null && !Number.isFinite(dollarAmount)) throw badRequest('The value is not a number.');
    if (dollarAmount != null && !input.dollar_type) throw badRequest('Say what kind of value this is. An unlabelled amount cannot be counted.');
    if (input.dollar_type && !ctx.runtime.metrics.value_types.some((t) => t.key === input.dollar_type)) {
      throw badRequest('That is not a value type this instance tracks.');
    }
    if (!mayAct(scope, user, row)) throw forbidden('Pick this work up before recording what you did.');

    const at = now();
    let activityId: string | null = null;

    if (input.draft_record) {
      // The drafted entry is a record entry like any other, held to the same rules: no negative
      // figures, real calendar dates, known evaluation areas.
      const drafted = parse(activitySchema, {
        title: `${row.title}`.slice(0, 300), date: occurredAt, category: input.category || null, eval_area: input.eval_area || null,
        quantity, unit_label: input.unit_label || row.unit_label || null, dollar_amount: dollarAmount, dollar_type: input.dollar_type || null,
        result: note,
      });
      activityId = newId();
      ctx.db.prepare(
        `INSERT INTO activities (id, user_id, unit_id, visibility, date, title, category, eval_area, quantity, unit_label,
                                 dollar_amount, dollar_type, result, organization, system, project_id, status, notes, evidence_links,
                                 fingerprint, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'completed', NULL, '[]', ?, 1, ?, ?)`
      ).run(
        activityId, user.id, row.unit_id, row.visibility, drafted.date ?? occurredAt, drafted.title,
        drafted.category ?? null, drafted.eval_area ?? null,
        drafted.quantity ?? null, drafted.unit_label ?? null,
        drafted.dollar_amount ?? null, drafted.dollar_type ?? null, drafted.result ?? null,
        `work:${itemId}:${scopedKey || newId()}`,
        at, at,
      );
    }

    const actionId = newId();
    ctx.db.prepare(
      `INSERT INTO work_actions (id, work_item_id, user_id, unit_id, kind, note, occurred_at, quantity, unit_label, dollar_amount, dollar_type, activity_id, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(actionId, itemId, user.id, row.unit_id, kind, note, occurredAt, quantity, input.unit_label || null, dollarAmount, input.dollar_type || null, activityId, scopedKey, at);
    appendEvent(ctx, {
      item: row, actorId: user.id, kind: 'action_recorded', occurredAt: `${occurredAt}T12:00:00.000Z`,
      body: { action_id: actionId, action: kind, text: note, quantity, unit_label: input.unit_label || null, drafted_record: Boolean(activityId), ...(scopedKey ? { request_fingerprint: fingerprint } : {}) },
    });

    if (input.resolve || kind === 'resolved') {
      if (!mayResolve(scope, user, row)) {
        throw forbidden('You can record what you did, but closing this document out is not yours to do.');
      }
      if (row.procedure_key) {
        throw conflict('This work follows a procedure. Verify the original condition cleared, then resolve it from the document.', 'verification_required');
      }
      const fromStage = (row as WorkItemRow & { stage?: string | null }).stage || STATE_TO_STAGE[row.state];
      // From a page that still shows it open, the case may be resolved already: when it was, and its dollars' month, stay.
      // One that arrived closed in a sheet has no day of its own on file, and is not resolved today by an action on it.
      const resolvedAt = row.state === 'resolved' ? row.resolved_at : at;
      ctx.db.prepare(`UPDATE work_items SET state = 'resolved', stage = 'resolved', waiting_category = NULL, waiting_since = NULL, resolved_at = ?, version = version + 1, updated_at = ? WHERE id = ?`).run(resolvedAt, at, itemId);
      if (fromStage !== 'resolved') caseClosed(ctx, user, row as never, 'resolved');
      if (fromStage !== 'resolved') {
        appendEvent(ctx, { item: row, actorId: user.id, kind: 'stage_changed', body: { from: fromStage, to: 'resolved', reason: null } });
        appendEvent(ctx, { item: row, actorId: user.id, kind: 'resolved', body: {} });
        audit(ctx, { actor_id: user.id, action: 'work_closed', entity: 'work_items', entity_id: itemId, unit_id: row.unit_id, detail: 'resolved' });
      }
    } else {
      ctx.db.prepare(`UPDATE work_items SET state = CASE WHEN state = 'open' THEN 'in_progress' ELSE state END,
                             stage = CASE WHEN state = 'open' THEN 'researching' ELSE COALESCE(stage, 'researching') END,
                             version = version + 1, updated_at = ? WHERE id = ?`).run(at, itemId);
    }

    const action = ctx.db.prepare('SELECT * FROM work_actions WHERE id = ?').get(actionId) as WorkActionRow;
    record(ctx, 'work.action_recorded', { kind, drafted_record: Boolean(activityId), resolved: Boolean(input.resolve || kind === 'resolved') }, { id: user.id });
    return { action, item: hydrate(reload(ctx, itemId)), activity_id: activityId, replayed: false };
  })();
}

export function listViews(ctx: AppContext, user: SessionUser, scope: Scope): WorkView[] {
  const units = scope.unitIds;
  const rows = units.length
    ? ctx.db.prepare(`SELECT * FROM work_views WHERE user_id = ? OR (shared = 1 AND unit_id IN (${units.map(() => '?').join(',')})) ORDER BY name`).all(user.id, ...units)
    : ctx.db.prepare('SELECT * FROM work_views WHERE user_id = ? ORDER BY name').all(user.id);
  return (rows as WorkViewRow[]).map((r) => {
    let config = {};
    try { config = JSON.parse(String(r.config || '{}')); } catch { /* a view saved before configs were size-checked may hold cut-off JSON */ }
    return { ...r, config };
  });
}

export function saveView(ctx: AppContext, user: SessionUser, scope: Scope, input: { id?: string | null; name: string; unit_id?: string | null; shared?: boolean; config: unknown }): WorkViewRow {
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) throw badRequest('Give the view a name.');
  if (input.shared) {
    if (!input.unit_id) throw badRequest('Choose the unit to share this view with.');
    if (!can(scope, PERMISSIONS.CREATE_SHARED_WORK, input.unit_id)) throw forbidden('You cannot share a view with that unit.');
  }
  const config = JSON.stringify(input.config ?? {});
  if (config.length > 8000) throw badRequest('That view holds too many filters to save.');
  const at = now();
  if (input.id) {
    const existing = ctx.db.prepare('SELECT * FROM work_views WHERE id = ?').get(input.id) as { user_id: string } | undefined;
    if (!existing) throw notFound('No such view.');
    if (existing.user_id !== user.id) throw forbidden('That view belongs to someone else.');
    ctx.db.prepare('UPDATE work_views SET name = ?, unit_id = ?, shared = ?, config = ?, updated_at = ? WHERE id = ?')
      .run(name, input.unit_id || null, input.shared ? 1 : 0, config, at, input.id);
    return ctx.db.prepare('SELECT * FROM work_views WHERE id = ?').get(input.id) as WorkViewRow;
  }
  const id = newId();
  ctx.db.prepare('INSERT INTO work_views (id, user_id, unit_id, name, shared, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, user.id, input.unit_id || null, name, input.shared ? 1 : 0, config, at, at);
  return ctx.db.prepare('SELECT * FROM work_views WHERE id = ?').get(id) as WorkViewRow;
}

export function deleteView(ctx: AppContext, user: SessionUser, id: string) {
  const existing = ctx.db.prepare('SELECT user_id FROM work_views WHERE id = ?').get(id) as { user_id: string } | undefined;
  if (!existing) throw notFound('No such view.');
  if (existing.user_id !== user.id) throw forbidden('That view belongs to someone else.');
  ctx.db.prepare('DELETE FROM work_views WHERE id = ?').run(id);
}

// Deleting work

/** How long a deleted case can be restored: the queue's undo. After that it stays out of every list for good. */
export const DELETE_UNDO_DAYS = 30;
/** How many of them the Deleted list shows at once; it says how many there are in all. */
const DELETED_LISTED = 500;
const undoCutoff = () => new Date(Date.now() - DELETE_UNDO_DAYS * 86_400_000).toISOString();
const isUniqueClash = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message ?? ''));

/**
 * What tells a holder that open work in their hands was deleted: one notice for each deletion and Unit Instance, however
 * many cases went. It names no case: a deleted case cannot be opened, and a notice never points at what its reader
 * cannot read.
 */
const deletedNoticeKey = (deletedAt: string, orgId: string | null) => `work-deleted:${deletedAt}:${orgId ?? 'none'}`;
/** Open work somebody other than `user` holds: the work whose holder is told when it is deleted or comes back. */
const heldByAnother = (row: WorkItemRow, user: SessionUser): row is WorkItemRow & { claimed_by: string } =>
  Boolean(row.claimed_by) && row.claimed_by !== user.id && !CLOSED_STATES.has(row.state);

/**
 * Deletes cases. Each leaves every list and page at once and can be restored for DELETE_UNDO_DAYS; its sealed history is
 * kept as it was. Deleting is close-out authority (whoever may resolve the case), each deletion is in the audit trail,
 * requests still open on a case close with it, and whoever held open work that went is told. A case the reader cannot
 * see, or may not close, is refused and named.
 */
export function deleteItems(ctx: AppContext, user: SessionUser, scope: Scope, ids: readonly string[], ip?: string): DeleteWorkResult {
  const result: DeleteWorkResult = { deleted: [], refused: [] };
  ctx.db.transaction(() => {
    const at = now();
    const lost = new Map<string, { holder: string; orgId: string | null; cases: number }>();
    for (const id of [...new Set(ids)]) {
      const row = getItem(ctx, id);
      if (!row || !readable(scope, user, row)) { result.refused.push({ id, reason: 'No such document.' }); continue; }
      if (!mayReassign(scope, user, row)) { result.refused.push({ id, reason: 'Deleting it is not yours to do.' }); continue; }
      ctx.db.prepare('UPDATE work_items SET deleted_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(at, at, id);
      closeRequests(ctx, 'work_items', id, user.id);
      audit(ctx, { actor_id: user.id, action: 'work_deleted', entity: 'work_items', entity_id: id, unit_id: row.unit_id, detail: documentNumber(row), ip });
      if (heldByAnother(row, user)) {
        const orgId = orgOfUnit(ctx, row.unit_id);
        const key = `${row.claimed_by}:${orgId ?? 'none'}`;
        lost.set(key, { holder: row.claimed_by, orgId, cases: (lost.get(key)?.cases ?? 0) + 1 });
      }
      result.deleted.push(id);
    }
    for (const t of lost.values()) {
      notify(ctx, t.holder, {
        kind: 'work_moved', title: `${whoActs(user)} deleted ${t.cases === 1 ? 'a document' : `${t.cases} documents`} you held`,
        actionUrl: '/work', actorId: user.id, orgId: t.orgId, dedupeKey: deletedNoticeKey(at, t.orgId),
      });
    }
  })();
  return result;
}

/** The reader's queue as Clear queue takes it: theirs, held by them, or shared with a unit they read. */
function wholeQueue(ctx: AppContext, user: SessionUser, scope: Scope): WorkItemRow[] {
  const units = scope.unitIds;
  const shared = units.length ? ` OR (visibility = 'unit' AND unit_id IN (${units.map(() => '?').join(',')}))` : '';
  return ctx.db.prepare(`SELECT * FROM work_items WHERE deleted_at IS NULL AND (owner_id = ? OR claimed_by = ?${shared})`).all(user.id, user.id, ...units) as WorkItemRow[];
}

/** Deletes every case in the reader's queue that they may delete: theirs, held by them, or shared with a unit they read. */
export function deleteAllItems(ctx: AppContext, user: SessionUser, scope: Scope, ip?: string): DeleteWorkResult {
  const result = deleteItems(ctx, user, scope, wholeQueue(ctx, user, scope).map((r) => r.id), ip);
  // Cases the reader may see but not delete stay in the queue; they are counted, not listed one by one.
  return { deleted: result.deleted, refused: result.refused.filter((r) => r.reason !== 'No such document.') };
}

/**
 * What deleting every case in the reader's queue would take, for them to read before they confirm it: how many cases, how
 * many of them are closed already, how many stay because deleting them is not the reader's to do, and whose open work
 * is among them. The same cases deleteAllItems takes, by the same rule, and nothing is changed.
 */
export function clearQueuePreview(ctx: AppContext, user: SessionUser, scope: Scope): ClearQueuePreview {
  const seen = wholeQueue(ctx, user, scope).filter((row) => readable(scope, user, row));
  const going = seen.filter((row) => mayReassign(scope, user, row));
  const held = new Map<string, number>();
  for (const row of going) if (heldByAnother(row, user)) held.set(row.claimed_by, (held.get(row.claimed_by) ?? 0) + 1);
  const named = held.size
    ? ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, u.username, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (${[...held.keys()].map(() => '?').join(',')})`)
      .all(...held.keys()) as Array<Pick<SessionUser, 'id' | 'first_name' | 'last_name' | 'username'> & { abbr: string | null }>
    : [];
  return {
    count: going.length,
    closed: going.filter((row) => CLOSED_STATES.has(row.state)).length,
    kept: seen.length - going.length,
    held_by_others: named.map((u) => ({ user_id: u.id, name: [u.abbr, whoActs(u)].filter(Boolean).join(' '), count: held.get(u.id) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** A case just brought back: the row as it was while deleted, and whether its claim was released because its holder left. */
interface BroughtBack { row: WorkItemRow; released: boolean }

/**
 * A holder of open work that was deleted, once all of it from that deletion is back: one who has not yet read that it
 * went is never told, and one who has is told it is back. While some of it is still deleted the first notice stands.
 * One who has left the unit is not told it is back: it is no longer theirs, and they cannot open it.
 * `back` is everything one restore brought back, so each holder is looked at once for each deletion and Unit Instance.
 */
function tellRestored(ctx: AppContext, user: SessionUser, back: readonly BroughtBack[]) {
  const holders = new Map<string, { holder: string; deletedAt: string; orgId: string | null; keeps: boolean }>();
  for (const { row, released } of back) {
    if (!heldByAnother(row, user) || !row.deleted_at) continue;
    const orgId = orgOfUnit(ctx, row.unit_id);
    const key = `${row.claimed_by}|${row.deleted_at}|${orgId ?? ''}`;
    const seen = holders.get(key);
    if (!seen) holders.set(key, { holder: row.claimed_by, deletedAt: row.deleted_at, orgId, keeps: !released });
    else if (!released) seen.keeps = true;
  }
  for (const { holder, deletedAt, orgId, keeps } of holders.values()) {
    const stillGone = (ctx.db.prepare(`SELECT DISTINCT unit_id FROM work_items WHERE deleted_at = ? AND claimed_by = ? AND state NOT IN ('resolved', 'not_applicable')`)
      .all(deletedAt, holder) as Array<{ unit_id: string | null }>).some((other) => orgOfUnit(ctx, other.unit_id) === orgId);
    if (stillGone) continue;
    const key = deletedNoticeKey(deletedAt, orgId);
    retractNotice(ctx, holder, key);
    if (!keeps) continue;
    const read = ctx.db.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?').get(holder, key);
    if (read) notify(ctx, holder, { kind: 'work_moved', title: `${whoActs(user)} restored the work you held`, actionUrl: '/work', actorId: user.id, orgId, dedupeKey: `work-restored:${deletedAt}:${orgId ?? 'none'}` });
  }
}

const duplicateRow = () => conflict('The same sheet row is in the queue again as another document. Delete that one first, then restore this one.', 'duplicate');

/**
 * Whether a private sheet row is already back as another case. The index that keeps a key unique is by unit, and private
 * imports have none, so nothing in the database would refuse the second one. The match is the one an import makes.
 */
const importedAgainPrivately = (ctx: AppContext, row: WorkItemRow) => row.visibility === 'private' && !row.unit_id
  && Boolean(ctx.db.prepare(`SELECT 1 FROM work_items WHERE owner_id = ? AND visibility = 'private' AND unit_id IS NULL AND natural_key = ? AND deleted_at IS NULL`).get(row.owner_id, row.natural_key));

/**
 * Brings a deleted case back, as it was, within DELETE_UNDO_DAYS of its deletion: the requests its deletion closed are
 * open again. A holder who left the unit meanwhile no longer holds it. The caller tells the holder (tellRestored).
 */
function bringBack(ctx: AppContext, user: SessionUser, scope: Scope, id: string, ip?: string): BroughtBack {
  const row = ctx.db.prepare('SELECT * FROM work_items WHERE id = ? AND deleted_at IS NOT NULL').get(id) as WorkItemRow | undefined;
  if (!row || !readable(scope, user, row)) throw notFound('No such deleted document.');
  if (!mayReassign(scope, user, row)) throw forbidden('Restoring it is not yours to do.');
  if ((row.deleted_at ?? '') < undoCutoff()) throw conflict(`It was deleted more than ${DELETE_UNDO_DAYS} days ago, so it cannot be restored.`, 'restore_expired');
  try {
    return ctx.db.transaction(() => {
      if (importedAgainPrivately(ctx, row)) throw duplicateRow();
      ctx.db.prepare('UPDATE work_items SET deleted_at = NULL, version = version + 1, updated_at = ? WHERE id = ?').run(now(), id);
      reopenRequests(ctx, 'work_items', id, row.deleted_at!, user.id);
      const released = releaseIfHolderLeft(ctx, id, user.id);
      audit(ctx, { actor_id: user.id, action: 'work_restored', entity: 'work_items', entity_id: id, unit_id: row.unit_id, detail: documentNumber(row), ip });
      return { row, released };
    })();
  } catch (e) {
    if (isUniqueClash(e)) throw duplicateRow();
    throw e;
  }
}

/** Restores one deleted case, and its holder hears what tellRestored says. */
export function restoreItem(ctx: AppContext, user: SessionUser, scope: Scope, id: string, ip?: string): WorkItemRow {
  ctx.db.transaction(() => tellRestored(ctx, user, [bringBack(ctx, user, scope, id, ip)]))();
  return getItem(ctx, id)!;
}

/**
 * Restores several deleted cases at once (the undo after a delete), each on its own terms; one refused stops none of the
 * rest. Their holders are told at the end, once each. What came back is back by then, so a notice that fails is logged
 * and does not turn a restored case into a refused one.
 */
export function restoreItems(ctx: AppContext, user: SessionUser, scope: Scope, ids: readonly string[], ip?: string): RestoreWorkResult {
  const result: RestoreWorkResult = { restored: [], refused: [] };
  const back: BroughtBack[] = [];
  for (const id of [...new Set(ids)]) {
    try { back.push(bringBack(ctx, user, scope, id, ip)); result.restored.push(id); }
    catch (e) { result.refused.push({ id, reason: (e as Error).message }); }
  }
  try { ctx.db.transaction(() => tellRestored(ctx, user, back))(); }
  catch (e) { console.error('Restoring work: telling the people who held it failed:', (e as Error).message); }
  return result;
}

/**
 * The cases the reader deleted or could restore, newest first, from the last DELETE_UNDO_DAYS. The query already narrows to
 * the reader's own work and the units they may restore in: a limit over everybody's deletions would let a queue cleared
 * elsewhere hide theirs. The filter after it still decides each row, so the total is counted after it, over all of them,
 * and the query reads what the filter and the list need and no sheet data.
 */
export function listDeleted(ctx: AppContext, user: SessionUser, scope: Scope): DeletedWork {
  const units = scope.unitIds.filter((id) => can(scope, PERMISSIONS.REASSIGN_WORK, id) || can(scope, PERMISSIONS.MANAGE_RECORDS, id));
  const shared = units.length ? ` OR (visibility = 'unit' AND unit_id IN (${units.map(() => '?').join(',')}))` : '';
  const rows = ctx.db.prepare(`SELECT id, reference, natural_key, title, amount, unit_id, visibility, owner_id, claimed_by, deleted_at FROM work_items WHERE deleted_at IS NOT NULL AND deleted_at >= ? AND (owner_id = ? OR claimed_by = ?${shared}) ORDER BY deleted_at DESC`)
    .all(undoCutoff(), user.id, user.id, ...units) as Array<Standing & Pick<WorkItemRow, 'id' | 'reference' | 'natural_key' | 'title' | 'amount' | 'deleted_at'>>;
  const theirs = rows.filter((r) => readable(scope, user, r) && mayReassign(scope, user, r));
  const items = theirs.slice(0, DELETED_LISTED).map((r) => ({
    id: r.id, reference: r.reference, natural_key: r.natural_key, title: r.title, amount: r.amount, unit_id: r.unit_id, deleted_at: r.deleted_at!,
    restorable_until: new Date(Date.parse(r.deleted_at!) + DELETE_UNDO_DAYS * 86_400_000).toISOString(),
  }));
  return { items, total: theirs.length };
}
