import type { AppContext, SessionUser } from '../context.ts';
import { PERMISSIONS, can, membersAcross, type Scope } from '../authz/scope.ts';
import { forbidden, notFound } from '../lib/errors.ts';
import { now } from '../lib/ids.ts';
import { todayOf } from '../lib/zone.ts';
import { nextTurn } from '../lib/spool.ts';
import { checkRange } from '../lib/dateRange.ts';
import { audit } from './audit.ts';
import { readableSubtree } from './dashboard.ts';
import { getUnit } from './org.ts';
import { hydrate } from './records.ts';
import { recordPeriodClause } from './timeframes.ts';
import type { ExportJob } from './exportLane.ts';

/** The record tables a unit export holds, in the order its file lists them. */
export const UNIT_EXPORT_TABLES = ['activities', 'projects', 'tasks', 'goals', 'trainings', 'awards', 'duties'] as const;
/** How many records a unit export reads at a time, with a turn of the event loop between each read. */
export const UNIT_EXPORT_BATCH = 500;

/**
 * The units a unit's export holds for its exporter: exporting a unit's shared records is reading them, so they are the
 * units beneath it the exporter reads in their own right and may export, as the dashboard and the report center decide it
 * (readableSubtree). A role that does not reach down (position 0) exports its own unit alone, and exporting needs View
 * shared records as well as Export data.
 */
function unitsExported(ctx: AppContext, scope: Scope, unitId: string): string[] {
  if (!can(scope, PERMISSIONS.EXPORT_DATA, unitId) || !can(scope, PERMISSIONS.VIEW_RECORDS, unitId)) throw forbidden('You cannot export that unit.');
  return readableSubtree(ctx, scope, unitId).units.filter((u) => can(scope, PERMISSIONS.EXPORT_DATA, u));
}

/**
 * A unit's shared records as one JSON file (ADR-0039, ADR-0057). Two days hold only the records in them, each by the days
 * it covers (ADR-0018), a task by its due day; neither day, every shared record. The roster is the unit's today either way.
 *
 * It is drawn in the export lane and read in batches: each table's ids are taken once, in the file's order, then read
 * UNIT_EXPORT_BATCH at a time with the export's rule applied again, so a record deleted or made private after its id was
 * taken is left out, and no read holds other requests for long. The file is the same JSON value it has always been.
 */
export function unitExport(ctx: AppContext, user: SessionUser, scope: Scope, unitId: string, days: { from?: unknown; to?: unknown }, ip?: string): ExportJob {
  const unit = getUnit(ctx, unitId);
  if (!unit) throw notFound('No such unit.');
  unitsExported(ctx, scope, unitId);
  // Both days or neither, real ones, in order, two years at most (ADR-0038).
  const range = checkRange(days);
  return {
    authority: 'session',
    draw: async (spool, turn) => {
      if (!getUnit(ctx, unitId)) throw notFound('No such unit.');
      const unitIds = unitsExported(ctx, turn.scope, unitId);
      const members = membersAcross(ctx, unitIds).map((m) => ({ id: m.id, first_name: m.first_name, last_name: m.last_name, mos: m.mos, billet: m.billet, rank_abbr: m.rank_abbr, unit_id: m.unit_id, team: m.team }));
      const head = JSON.stringify({ unit: { id: unit.id, name: unit.name }, units: unitIds, range, generated_at: now(), members });
      await spool.write(head.slice(0, -1));
      const counts: string[] = [];
      for (const table of UNIT_EXPORT_TABLES) {
        const span = recordPeriodClause(table, table, range?.from, range?.to);
        const where = `deleted_at IS NULL AND visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?)) AND ${span.sql}`;
        const params = [JSON.stringify(unitIds), ...span.params];
        const ids = ctx.db.prepare(`SELECT id FROM ${table} WHERE ${where} ORDER BY created_at DESC`).pluck().all(...params) as string[];
        const batch = ctx.db.prepare(`SELECT * FROM ${table} WHERE id IN (SELECT value FROM json_each(?)) AND ${where}`);
        let written = 0;
        await spool.write(`,${JSON.stringify(table)}:[`);
        for (let at = 0; at < ids.length; at += UNIT_EXPORT_BATCH) {
          if (at) await nextTurn();
          const slice = ids.slice(at, at + UNIT_EXPORT_BATCH);
          const rows = new Map((batch.all(JSON.stringify(slice), ...params) as Array<Record<string, unknown> & { id: string }>).map((r) => [r.id, r]));
          let text = '';
          for (const id of slice) {
            const row = rows.get(id);
            if (!row) continue;
            text += `${written ? ',' : ''}${JSON.stringify(hydrate(row, table))}`;
            written += 1;
          }
          await spool.write(text);
        }
        await spool.write(']');
        counts.push(`${written} ${table}`);
      }
      await spool.write('}');
      return {
        filename: `vantage-${unitId}-${range ? `${range.from}-to-${range.to}` : todayOf(ctx, user)}.json`,
        contentType: 'application/json; charset=utf-8',
        stillHeld: (after) => {
          const still = unitsExported(ctx, after.scope, unitId);
          if (!unitIds.every((u) => still.includes(u))) throw forbidden('Your access changed while the file was being drawn. Export the unit again.', 'access_changed');
        },
        audit: () => audit(ctx, { actor_id: user.id, action: 'export', entity: 'unit', entity_id: unitId, unit_id: unitId, detail: `${range ? `${range.from}..${range.to}` : 'every date'}; ${counts.join(', ')}`, ip }),
      };
    },
  };
}
