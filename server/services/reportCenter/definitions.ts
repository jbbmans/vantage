import type { AppContext, SessionUser } from '../../context.ts';
import { badRequest, forbidden, notFound } from '../../lib/errors.ts';
import { checkRange } from '../../lib/dateRange.ts';
import { newId, now } from '../../lib/ids.ts';
import { audit } from '../audit.ts';
import { PERMISSIONS, can, type Scope } from '../../authz/scope.ts';
import { REPORT_PARAM_KEYS, REPORT_TYPES, reportQuerySchema, type ReportQuery, type ReportType } from '../../../shared/reportCatalog.ts';
import { namesOf } from './helpers.ts';

/**
 * Saved reports: a report's choices kept to run again, never its data.
 */

export const DEFINITION_LIMIT = 100;

export interface ReportDefinition {
  id: string; user_id: string; unit_id: string | null; visibility: 'private' | 'unit'; name: string; type: ReportType;
  params: Partial<ReportQuery>; created_at: string; updated_at: string; mine: boolean; owner_name: string | null;
}

interface DefinitionRow { id: string; user_id: string; unit_id: string | null; visibility: 'private' | 'unit'; name: string; type: string; params: string; created_at: string; updated_at: string }

function toDefinitions(ctx: AppContext, userId: string, rows: DefinitionRow[]): ReportDefinition[] {
  const names = namesOf(ctx, rows.map((r) => r.user_id));
  return rows.filter((r) => (REPORT_TYPES as readonly string[]).includes(r.type)).map((r) => {
    let params: Partial<ReportQuery> = {};
    try { params = JSON.parse(r.params || '{}'); } catch { /* choices that cannot be read run with none */ }
    return { ...r, type: r.type as ReportType, params, mine: r.user_id === userId, owner_name: names.get(r.user_id) || null };
  });
}

/** One's own saved reports, and those shared with a unit one belongs to. */
export function listDefinitions(ctx: AppContext, user: SessionUser, scope: Scope): ReportDefinition[] {
  const rows = ctx.db.prepare(`SELECT * FROM report_definitions WHERE user_id = ? OR (visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))) ORDER BY name COLLATE NOCASE`)
    .all(user.id, JSON.stringify(scope.unitIds)) as DefinitionRow[];
  return toDefinitions(ctx, user.id, rows);
}

export interface DefinitionInput { name: string; type: ReportType; params: Record<string, unknown>; visibility?: 'private' | 'unit'; unit_id?: string | null }

/**
 * Keep a report's choices under a name. Its filters are checked as a run checks them; nobody's records are kept. Shared
 * with a unit it names no Marine: whoever runs it runs it about themselves, a Marine they choose, or the unit, and only
 * with the authority they hold.
 */
export function saveDefinition(ctx: AppContext, user: SessionUser, scope: Scope, input: DefinitionInput, id?: string, ip?: string): ReportDefinition {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw badRequest('Give the report a name.', { fieldErrors: { name: 'Required.' } });
  const visibility = input.visibility === 'unit' ? 'unit' : 'private';
  // A private one is shared with no unit, so it keeps none: only a unit it is shared with is checked and kept.
  const unitId = visibility === 'unit' ? input.unit_id || null : null;
  if (visibility === 'unit') {
    if (!unitId) throw badRequest('Choose the unit to share it with.', { fieldErrors: { unit_id: 'Required.' } });
    if (!scope.unitIds.includes(unitId) || !can(scope, PERMISSIONS.VIEW_RECORDS, unitId)) throw forbidden('You can share a report only with a unit you belong to and whose shared records you view.');
  }
  const kept = Object.fromEntries(Object.entries(input.params || {})
    .filter(([k, v]) => (REPORT_PARAM_KEYS as readonly string[]).includes(k) && v != null && v !== '' && !(visibility === 'unit' && k === 'user_id')));
  const checked = reportQuerySchema.safeParse({ ...kept, type: input.type });
  if (!checked.success) throw badRequest('Those report choices are not ones Vantage runs.', { fieldErrors: { params: checked.error.issues[0]?.message || 'Invalid.' } });
  // A saved report keeps exact days only as custom dates chosen on purpose, and only a range Vantage would run.
  checkRange(checked.data);
  const params = JSON.stringify(Object.fromEntries(Object.entries(checked.data).filter(([k, v]) => k !== 'type' && v !== undefined)));
  if (params.length > 4000) throw badRequest('Those report choices are too long to keep.');
  const at = now();
  const key = ctx.db.transaction(() => {
    if (id) {
      const existing = ctx.db.prepare('SELECT * FROM report_definitions WHERE id = ?').get(id) as DefinitionRow | undefined;
      if (!existing) throw notFound('No such saved report.');
      if (existing.user_id !== user.id) throw forbidden('That saved report is someone else’s.');
      ctx.db.prepare('UPDATE report_definitions SET name = ?, type = ?, params = ?, visibility = ?, unit_id = ?, updated_at = ? WHERE id = ?').run(name, input.type, params, visibility, unitId, at, id);
      return id;
    }
    const count = (ctx.db.prepare('SELECT COUNT(*) AS n FROM report_definitions WHERE user_id = ?').get(user.id) as { n: number }).n;
    if (count >= DEFINITION_LIMIT) throw badRequest(`Keep up to ${DEFINITION_LIMIT} saved reports. Remove one you no longer run.`);
    const created = newId();
    ctx.db.prepare('INSERT INTO report_definitions (id, user_id, unit_id, visibility, name, type, params, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(created, user.id, unitId, visibility, name, input.type, params, at, at);
    return created;
  })();
  audit(ctx, { actor_id: user.id, action: 'report_definition_saved', entity: 'report_definitions', entity_id: key, unit_id: visibility === 'unit' ? unitId : null, detail: `${input.type}; ${visibility}${id ? '; changed' : ''}`, ip });
  return toDefinitions(ctx, user.id, [ctx.db.prepare('SELECT * FROM report_definitions WHERE id = ?').get(key) as DefinitionRow])[0];
}

export function deleteDefinition(ctx: AppContext, user: SessionUser, id: string, ip?: string) {
  const existing = ctx.db.prepare('SELECT * FROM report_definitions WHERE id = ?').get(id) as DefinitionRow | undefined;
  if (!existing) throw notFound('No such saved report.');
  if (existing.user_id !== user.id) throw forbidden('That saved report is someone else’s.');
  ctx.db.prepare('DELETE FROM report_definitions WHERE id = ?').run(id);
  audit(ctx, { actor_id: user.id, action: 'report_definition_deleted', entity: 'report_definitions', entity_id: id, unit_id: existing.visibility === 'unit' ? existing.unit_id : null, detail: existing.type, ip });
}
