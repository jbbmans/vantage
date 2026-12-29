import { randomUUID } from 'node:crypto';
import { RANKS } from './ranks.ts';
import { compareCounts, failedUpgradeFrom, metaGet, metaSet, recordUpgrade, rowCounts, upgradeStatus, type UpgradeRecord } from './upgrades.ts';
import { databaseState, type UpgradeCopy } from './copies.ts';
import { VERSION } from '../version.ts';
import type { Db, Migration } from './common.ts';
import { SCHEMA } from './baseSchema.ts';
import { auditAppendOnlyTriggers } from './triggers.ts';
import { MIGRATIONS } from './migrations.ts';
import type { MigrationRun } from '../../shared/api/platform.ts';

/** What `migration_audited_through` holds for a database created by this start whose creation is not audited yet. */
export const NEW_DATABASE = 'new';

/** Migrations up to this one ran before Vantage audited them; a database that has not said otherwise audits from the next. */
export const AUDITED_FROM = 21;

export type { MigrationRun };
const MIGRATION_HISTORY_KEPT = 100;

/**
 * What a start does to the schema, in order: the base schema replayed (it only creates what is missing), the migrations
 * the database has not run, the audit log made append-only again and the ranks seeded. Exported so the database fixtures
 * can run a changed list of migrations exactly as a start runs this build's (ADR-0041).
 */
export function upgradeSchema(db: Db, options: { migrations?: readonly Migration[]; copy?: UpgradeCopy | null } = {}) {
  db.exec(SCHEMA);
  migrate(db, options.migrations ?? MIGRATIONS, options.copy ?? null);
  // The audit log is append-only on every start, not only from the migration that first made it so (ADR-0013): a
  // database restored or copied without the triggers gets them back before anything is served.
  auditAppendOnlyTriggers(db);
  seed(db);
}

/**
 * Runs what the database has not run yet, each migration in a transaction of its own with its record in the history
 * (`migration_history`), so a migration and the note that it ran land together or not at all. A database that ran its
 * migrations before the history was kept says from when, and at which schema, it has been kept (`migration_history_since`).
 * Every database is named once (`database_id`), so a restore can tell a copy of this database from another one (ADR-0014).
 */
function migrate(db: Db, migrations: readonly Migration[], copy: UpgradeCopy | null) {
  if (!metaGet(db, 'database_id')) metaSet(db, 'database_id', randomUUID());
  const version = Number(metaGet(db, 'schema_version') || 0);
  if (!metaGet(db, 'migration_history_since')) metaSet(db, 'migration_history_since', JSON.stringify({ at: new Date().toISOString(), schema: version }));
  // A new database is audited as created at its schema, not as every migration it ran to get there (auditMigrations).
  if (version === 0 && !metaGet(db, 'migration_audited_through')) metaSet(db, 'migration_audited_through', NEW_DATABASE);
  // One an older build migrated has audited nothing yet: every migration this start runs is audited, from the schema it
  // began at, and never fewer than from AUDITED_FROM.
  if (version > 0 && version < migrations.at(-1)!.id && !metaGet(db, 'migration_audited_through')) metaSet(db, 'migration_audited_through', String(Math.min(version, AUDITED_FROM - 1)));
  runMigrations(db, migrations.filter((m) => m.id > version), version, copy);
}

/**
 * Runs these migrations in order from the schema the database is at. A database that already held data is counted before
 * and after, table by table and Unit Instance by Unit Instance, and the result goes in its upgrade history; a migration
 * that throws is recorded there with its error, and the error is thrown on so the start stops (ADR-0014). Exported so
 * the tests can run a migration this build does not carry.
 */
export function runMigrations(db: Db, pending: readonly Migration[], from: number, copy: UpgradeCopy | null = null): UpgradeRecord | null {
  if (!pending.length) return null;
  const started = performance.now();
  const verify = from > 0;
  const before = verify ? rowCounts(db) : null;
  let failed: UpgradeRecord['failed'];
  let failure: unknown = null;
  const ran: number[] = [];
  for (const m of pending) {
    const begun = performance.now();
    try {
      db.transaction(() => {
        m.run(db);
        metaSet(db, 'schema_version', String(m.id));
        const run: MigrationRun = { id: m.id, name: m.name, at: new Date().toISOString(), ms: Math.round(performance.now() - begun), version: VERSION };
        metaSet(db, 'migration_history', JSON.stringify([...migrationHistory(db), run].slice(-MIGRATION_HISTORY_KEPT)));
      })();
      ran.push(m.id);
    } catch (error) {
      failed = { id: m.id, name: m.name, error: String((error as Error)?.message || error).slice(0, 500) };
      failure = error;
      break;
    }
  }
  if (!verify && !failed) return null;
  const after = verify ? rowCounts(db) : null;
  const { service, instances } = before && after ? compareCounts(before, after, new Set(pending.flatMap((m) => m.reshapes ?? []))) : { service: [], instances: [] };
  const record = recordUpgrade(db, {
    id: randomUUID(), at: new Date().toISOString(), kind: 'schema', version: VERSION,
    schema: { from, to: Number(metaGet(db, 'schema_version') || 0) },
    status: failed ? 'failed' : upgradeStatus(service, instances),
    ms: Math.round(performance.now() - started), migrations: ran, ...(failed ? { failed, left: databaseState(db) } : {}),
    service, instances, checked: before ? Object.keys(before.tables).length : 0, audited: false, reviewed: null,
    ...(copy ? { copy } : {}),
  });
  if (failure) {
    const back = !copy ? 'Restore the backup taken before the upgrade'
      : copy.trail?.ok === false ? `The copy taken before the upgrade, ${copy.file}, has an audit trail that does not verify, as this database's did not, so a restore refuses it: restore the last backup whose trail verifies`
        : `Restore the copy taken before the upgrade, ${copy.file} (beside the database, or in VANTAGE_UPGRADE_COPY_DIR)`;
    // The previous build takes the database only while its schema is the one that build left: once an earlier migration of
    // this upgrade has committed, in this start or one before it, that build refuses it (openDatabase).
    const began = failedUpgradeFrom(db);
    const previous = began === record.schema.to ? ', or run the build this database last ran.'
      : began === null ? '.' : `. The build this database last ran refuses schema ${record.schema.to}, so do not start it before the restore.`;
    console.error(`Migration ${failed!.name} failed and was rolled back; the database stays at schema ${record.schema.to}. The upgrade history records it. ${back}${previous}`);
    throw failure;
  }
  if (record.status === 'changed') console.warn(`The upgrade to schema ${record.schema.to} left fewer rows in ${record.service.map((c) => c.table).join(', ') || 'some Unit Instances'}. Review it under Database, Schema upgrades, in the Vantage Administrator console before relying on the data.`);
  return record;
}

/** The migrations this database ran since it began keeping a history, oldest first. */
export function migrationHistory(db: Db): MigrationRun[] {
  try {
    const parsed = JSON.parse(metaGet(db, 'migration_history') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function seed(db: Db) {
  const insert = db.prepare(
    `INSERT INTO ranks (id, grade, abbr, name, tier, sort) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET grade = excluded.grade, name = excluded.name, tier = excluded.tier, sort = excluded.sort`
  );
  db.transaction(() => { for (const r of RANKS) insert.run(r.abbr, r.grade, r.abbr, r.name, r.tier, r.sort); })();
}
