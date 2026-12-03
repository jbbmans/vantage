import type Database from 'better-sqlite3';

/**
 * The database's type, a migration's shape, and two helpers: the columns a table holds, which the migrations, backfills
 * and triggers read, and the Unit Instance a row belongs to, which the triggers and the boundary triggers read.
 */

export type Db = Database.Database;

/**
 * A schema migration. `reshapes` names tables whose row counts it changes on purpose, so upgrade verification records a
 * fall in one as intended rather than as a loss (ADR-0014).
 */
export interface Migration { id: number; name: string; run: (db: Db) => void; reshapes?: readonly string[] }

export const columnsOf = (db: Db, table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name));

/** The organization of a unit, as SQL over an expression that names one. */
export const orgOf = (unit: string) => `(SELECT org_id FROM units WHERE id = ${unit})`;
