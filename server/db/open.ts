import Database from 'better-sqlite3';
import { mkdirSync, existsSync, renameSync, chmodSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { metaGet, upgradeHistory } from './upgrades.ts';
import { copyBeforeUpgrade, databaseState, sameState, type UpgradeCopy, type UpgradeCopyOptions } from './copies.ts';
import type { Db } from './common.ts';
import { SCHEMA_VERSION } from './migrations.ts';
import { plainName } from '../../shared/nameSearch.ts';
import { upgradeSchema } from './migrate.ts';

function isLegacyDatabase(db: Db): boolean {
  const hasUsers = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (!hasUsers) return false;
  const columns = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name);
  return !columns.includes('is_operator');
}

export interface OpenOptions {
  /**
   * Where the copy kept before an upgrade goes and how many are kept (ADR-0041). `false` only for a database that is a
   * scratch copy already, as the restore drill's is; a start always keeps one.
   */
  upgradeCopy?: UpgradeCopyOptions | false;
}

/** The file at a path, by its device and inode, or null when there is none. */
function fileAt(path: string): string | null {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stat ? `${stat.dev}:${stat.ino}` : null;
}

const openedFile = new WeakMap<Db, string | null>();

/**
 * Whether the file at this connection's path is still the one it opened. A file erased or put in another's place while
 * the service runs leaves the connection reading and writing the one it opened, which nothing else can reach any more.
 */
export function stillAtItsPath(db: Db): boolean {
  const opened = openedFile.get(db);
  return !opened || fileAt(db.name) === opened;
}

export function openDatabase(path: string, options: OpenOptions = {}): Db {
  // The database holds every personnel record, sealed secret and audit entry: its directory and file are this service's
  // alone, and SQLite gives the WAL and shared-memory files the database file's own permissions.
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let db = new Database(path);
  if (path !== ':memory:') { try { chmodSync(path, 0o600); } catch { /* a file this account does not own keeps the host's permissions */ } }
  // Refuse an unknown/newer schema before applying even the idempotent base DDL. An older binary must not silently
  // open a database written by a newer release, nor treat damaged version metadata as an empty database.
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  const storedVersion = hasMeta ? metaGet(db, 'schema_version') : null;
  if (storedVersion !== null && (!/^\d+$/.test(storedVersion) || Number(storedVersion) > SCHEMA_VERSION)) {
    db.close();
    throw new Error(`Database schema ${storedVersion} is invalid or newer than this build's ${SCHEMA_VERSION}. Use the matching build or the supported restore procedure.`);
  }
  let from = storedVersion === null ? 0 : Number(storedVersion);
  // A database that already holds anything outside its settings but records no schema is not a new one: which migrations
  // it ran cannot be told, so it is neither copied nor migrated as if it were empty (ADR-0041). A new database has rows in
  // no table but meta until its first migration records schema 1; the base schema creates tables and inserts nothing.
  if (path !== ':memory:' && from === 0 && !isLegacyDatabase(db)) {
    const tables = (db.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name <> 'meta' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const held = tables.flatMap((name) => {
      const n = (db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get() as { n: number }).n;
      return n ? [`${n} in ${name}`] : [];
    });
    if (held.length) {
      db.close();
      throw new Error(`The database at ${path} holds rows (${held.slice(0, 5).join(', ')}${held.length > 5 ? `, and ${held.length - 5} more tables` : ''}) but records no schema version, so this build cannot tell which migrations it has run. Nothing was migrated. Restore the last good backup with node scripts/restore.ts, then start again.`);
    }
  }
  if (path !== ':memory:' && isLegacyDatabase(db)) {
    db.close();
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${path}${suffix}`)) renameSync(`${path}${suffix}`, `${path}.legacy-${stamp}${suffix}`);
    console.warn(`Found a pre-5.0 Vantage database at ${path}. It was moved to ${path}.legacy-${stamp} and a fresh database was created. Restore it on a 4.x build if you need its contents.`);
    db = new Database(path);
    try { chmodSync(path, 0o600); } catch { /* as above */ }
    from = 0;
  }
  if (path !== ':memory:') openedFile.set(db, fileAt(path));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  // Sorts and scratch tables in memory, and a larger page cache: faster, and no change to what is durable.
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -32000');
  // What is deleted is overwritten where it lay, so a removed record's text is not left readable on a free page of the
  // file or of a copy taken from it (ADR-0042). It holds for this connection; Compact clears what was deleted before.
  db.pragma('secure_delete = ON');
  // Text folded in JavaScript, because SQLite's lower() folds A to Z alone: fold(text) as the browser lowers it, for a
  // record search that holds another letter (recordLists.ts), and fold(text, 'name') as a person's name is looked for
  // (people.ts).
  db.function('fold', { deterministic: true, varargs: true }, (text: unknown, as?: unknown) => (text == null ? null : as === 'name' ? plainName(String(text)) : String(text).toLowerCase()));
  // A database this build is about to upgrade is checked and copied as the last build left it, before even the base
  // schema is replayed over it (ADR-0041). Anything wrong stops the start here, with nothing migrated.
  let copy: UpgradeCopy | null = null;
  if (path !== ':memory:' && options.upgradeCopy !== false && from > 0 && from < SCHEMA_VERSION) {
    // A start after a failed upgrade keeps the copy that start took, while the copy is unchanged and nothing was written
    // to the database since: a restore, or the previous build serving it, makes the next start take a copy of its own.
    // The copies failed starts named since the last upgrade that completed are never pruned.
    const history = upgradeHistory(db);
    const last = history.at(-1);
    const kept = last?.status === 'failed' && last.copy && last.left && sameState(last.left, databaseState(db)) ? last.copy : null;
    const protect = history.slice(history.findLastIndex((r) => r.status !== 'failed') + 1).flatMap((r) => (r.copy ? [r.copy.file] : []));
    try { copy = copyBeforeUpgrade(db, path, from, SCHEMA_VERSION, { ...(options.upgradeCopy ?? {}), kept, protect }); }
    catch (error) { db.close(); throw error; }
  }
  upgradeSchema(db, { copy });
  // Refresh the planner's statistics where they have gone stale; SQLite's advice for a long-lived connection.
  db.pragma('optimize = 0x10002');
  cacheStatements(db);
  return db;
}

/**
 * The code prepares its statements where it uses them, and compiling the same text again on every call was the largest
 * single cost of a request, so the connection keeps what it compiled and hands the same statement back. Nothing puts a
 * statement into a special mode (pluck, raw, expand), and a statement that is iterated has SQL text no other code
 * prepares (the audit chain walk), so a shared statement always behaves like a fresh one. Bounded, because a few
 * statements are built with a variable number of placeholders.
 */
function cacheStatements(db: Db, limit = 1000) {
  const compile = db.prepare.bind(db);
  const cache = new Map<string, Database.Statement>();
  db.prepare = ((sql: string) => {
    let statement = cache.get(sql);
    if (statement) { cache.delete(sql); cache.set(sql, statement); return statement; }
    statement = compile(sql);
    cache.set(sql, statement);
    if (cache.size > limit) cache.delete(cache.keys().next().value!);
    return statement;
  }) as Db['prepare'];
}
