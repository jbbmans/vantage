import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.ts';
import { openAsOnlyServer } from '../../server/start.ts';
import { SCHEMA_VERSION, copyFilePrivate, metaGet, metaSet } from '../../server/db/index.ts';
import { databaseState, upgradeCopiesIn } from '../../server/db/copies.ts';
import { tryAcquire, acquireWriterLease, LeaseHeld, LEASE_KEY, LEASE_MS } from '../../server/db/writerLease.ts';
import { FIXTURE_DIR, FIXTURE_SECRET, readManifest } from './fixtureDatabases.ts';

// VANTAGE-ARC-004: one server writes a database at a time.

const fresh = () => { const db = new Database(':memory:'); db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)'); return db; };

test('a second server is kept out while the first holds the lease, and gets in once it lapses', () => {
  const db = fresh();
  const t = Date.parse('2026-12-08T12:00:00.000Z');
  assert.equal(tryAcquire(db, 'first', t), null, 'free: taken');
  assert.equal(tryAcquire(db, 'first', t + 10_000), null, 'the holder renews');
  assert.equal(tryAcquire(db, 'second', t + 20_000)?.id, 'first', 'held: refused, and told who holds it');
  assert.equal(tryAcquire(db, 'second', t + 10_000 + LEASE_MS), null, 'lapsed: taken over');
});

test('a start that cannot get the lease in time is refused with who holds it; a released lease is free at once', async () => {
  const db = fresh();
  const first = await acquireWriterLease(db, { waitMs: 0 });
  await assert.rejects(acquireWriterLease(db, { waitMs: 30, pollMs: 10 }), (e: unknown) => e instanceof LeaseHeld && e.holder.id === first.id);
  first.release();
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM meta WHERE key = ?').get(LEASE_KEY) as { n: number }).n, 0, 'released: the row is gone');
  const second = await acquireWriterLease(db, { waitMs: 0 });
  assert.notEqual(second.id, first.id);
  second.release();
});

/** What a start is given for a database on disk. */
const configFor = (path: string) => loadConfig({
  ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false',
  VANTAGE_SECRET: FIXTURE_SECRET, VANTAGE_PUBLIC_URL: 'http://localhost:5173', VANTAGE_OPERATOR: '', VANTAGE_STAFF_SECOND_FACTOR: 'false',
} as NodeJS.ProcessEnv);

/** A database the previous build wrote, in a directory of its own, open as that build's server has it and with an import running. */
function servedByThePreviousBuild() {
  const entry = readManifest().fixtures.filter((f) => f.schema < SCHEMA_VERSION).at(-1)!;
  const dir = mkdtempSync(join(tmpdir(), 'vantage-lease-'));
  const path = join(dir, 'vantage.db');
  copyFilePrivate(join(FIXTURE_DIR, entry.file), path);
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  const { id: user } = db.prepare('SELECT id FROM users ORDER BY rowid LIMIT 1').get() as { id: string };
  const at = '2026-12-08T12:00:00.000Z';
  db.prepare("INSERT INTO source_files (id, user_id, filename, content_type, kind, byte_size, sha256, content, created_at) VALUES ('file-1', ?, 'tracker.csv', 'text/csv', 'delimited', 1, 'x', x'61', ?)").run(user, at);
  db.prepare("INSERT INTO import_jobs (id, source_file_id, user_id, sheet_name, status, created_at, updated_at) VALUES ('job-1', 'file-1', ?, 'Sheet1', 'running', ?, ?)").run(user, at, at);
  const job = () => (db.prepare("SELECT status FROM import_jobs WHERE id = 'job-1'").get() as { status: string }).status;
  const entries = () => (db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n;
  return { entry, dir, path, db, job, entries, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('a second start on a database another server is using is refused before it upgrades or writes to it', async () => {
  const served = servedByThePreviousBuild();
  try {
    const first = await acquireWriterLease(served.db, { waitMs: 0 });
    const entries = served.entries();
    const before = databaseState(served.db);
    await assert.rejects(openAsOnlyServer(configFor(served.path), { waitMs: 30, pollMs: 10 }), (e: unknown) => e instanceof LeaseHeld && e.holder.id === first.id);
    assert.equal(metaGet(served.db, 'schema_version'), String(served.entry.schema), 'the schema the running server knows');
    assert.equal(served.job(), 'running', 'the running server’s import is not marked failed');
    assert.equal(served.entries(), entries, 'nothing is added to the audit trail');
    assert.deepEqual(databaseState(served.db), before, 'no row of any table changed');
    assert.deepEqual(upgradeCopiesIn(served.dir), [], 'no copy is kept for an upgrade that did not begin');
    first.release();
  } finally { served.done(); }
});

test('a start that waited goes on to upgrade the database once the other server gives up its lease', async () => {
  const served = servedByThePreviousBuild();
  try {
    const first = await acquireWriterLease(served.db, { waitMs: 0 });
    const starting = openAsOnlyServer(configFor(served.path), { waitMs: 10_000, pollMs: 10 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(metaGet(served.db, 'schema_version'), String(served.entry.schema), 'still waiting');
    first.release();
    const { ctx, lease } = await starting;
    try {
      assert.equal(metaGet(ctx.db, 'schema_version'), String(SCHEMA_VERSION));
      assert.equal(served.job(), 'failed', 'an import the stopped server left running is settled');
      assert.equal(JSON.parse(metaGet(ctx.db, LEASE_KEY)!).id, lease.id);
    } finally { lease.release(); ctx.db.close(); }
  } finally { served.done(); }
});

test('a database with no lease to read starts at once, and one newer than this build is refused in its own words', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-lease-'));
  try {
    for (const path of [':memory:', join(dir, 'new', 'vantage.db')]) {
      const { ctx, lease } = await openAsOnlyServer(configFor(path), { waitMs: 0 });
      assert.equal(metaGet(ctx.db, 'schema_version'), String(SCHEMA_VERSION), path);
      lease.release();
      ctx.db.close();
    }
    const newer = new Database(join(dir, 'new', 'vantage.db'));
    metaSet(newer, 'schema_version', String(SCHEMA_VERSION + 1));
    const first = await acquireWriterLease(newer, { waitMs: 0 });
    await assert.rejects(openAsOnlyServer(configFor(join(dir, 'new', 'vantage.db')), { waitMs: 60_000 }), /newer than this build/);
    first.release();
    newer.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
