import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.ts';
import { metaGet, metaSet } from '../db/index.ts';
import type { RestoreDrillRecord as DrillRecord } from '../../shared/api/platform.ts';

/**
 * The restore drills run against this database (ADR-0041): `node scripts/restore.ts DRILL --from <backup.db>`, and
 * `REPLACE-DATABASE --dry-run`, which is the same drill. Each restores a backup into a scratch copy beside the database,
 * opens it with this build and checks it, then removes it; the live database is only read, and records the result here.
 * The running service writes each into the audit trail (auditDrills). Like backupLog.ts, this imports nothing beyond the
 * database helpers, so the restore script can use it without starting the application.
 */
export type { DrillRecord };

/** Drills already in the audit trail that are kept here; one not yet audited is dropped only past CAP in all, oldest first. */
const KEPT = 20;
const CAP = 200;

export function drillHistory(db: Db): DrillRecord[] {
  try {
    const parsed = JSON.parse(metaGet(db, 'drill_history') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

/** Adds a drill, under the write lock, so the script and the running service never lose one. */
export function recordDrill(db: Db, record: Omit<DrillRecord, 'id' | 'at' | 'audited'> & { at?: string }): DrillRecord {
  const entry: DrillRecord = { ...record, id: randomUUID(), at: record.at ?? new Date().toISOString(), audited: false };
  db.transaction(() => {
    const all = [...drillHistory(db), entry];
    const audited = all.filter((r) => r.audited).slice(-KEPT);
    metaSet(db, 'drill_history', JSON.stringify(all.filter((r) => !r.audited || audited.includes(r)).slice(-CAP)));
  }).immediate();
  return entry;
}

/** Marks drills audited, inside the caller's transaction, after the caller wrote their entries. */
export function markDrillsAudited(db: Db, ids: Set<string>) {
  if (!metaGet(db, 'drill_history')) return;
  metaSet(db, 'drill_history', JSON.stringify(drillHistory(db).map((r) => (ids.has(r.id) ? { ...r, audited: true } : r))));
}
