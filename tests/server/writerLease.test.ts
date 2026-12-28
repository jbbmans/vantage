import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.ts';
import { openAsOnlyServer } from '../../server/start.ts';
import { SCHEMA_VERSION, copyFilePrivate, metaGet, metaSet } from '../../server/db/index.ts';
import { databaseState, upgradeCopiesIn } from '../../server/db/copies.ts';
import { tryAcquire, acquireWriterLease, LeaseHeld, LEASE_KEY, LEASE_MS } from '../../server/db/writerLease.ts';
import { verifyAuditChain } from '../../server/services/audit.ts';
import { FIXTURE_DIR, FIXTURE_SECRET, readManifest } from './fixtureDatabases.ts';
import { runningImport, startApp, steadyLease } from './helpers.ts';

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
  const job = runningImport(db, user);
  const entries = () => (db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n;
  return { entry, dir, path, db, job, entries, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('a second start on a database another server is using is refused before it upgrades or writes to it', async () => {
  const served = servedByThePreviousBuild();
  try {
    const first = steadyLease(served.db);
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

/** Runs one of the operator's scripts on a database, as a shell on the server does. */
function runScript(script: string, args: string[], db: string, env: Record<string, string>): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`scripts/${script}`, ...args], {
      env: {
        ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: db, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false',
        VANTAGE_SECRET: FIXTURE_SECRET, VANTAGE_PUBLIC_URL: 'http://localhost:5173', ...env,
      },
    });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('recovering access beside a running server leaves its import running and its lease alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-lease-'));
  const path = join(dir, 'vantage.db');
  const app = await startApp({ VANTAGE_DB: path });
  const lease = steadyLease(app.ctx.db);
  try {
    const op = await app.setupOperator();
    const job = runningImport(app.ctx.db, op.id);
    const held = metaGet(app.ctx.db, LEASE_KEY);
    let code = '';
    for (let i = 0; i < 3; i += 1) code = (await app.login('bolger', 'not the password')).body.code;
    assert.equal(code, 'account_locked', 'the owner is locked at this address, a lock only the server knows of');
    const done = await runScript('recover-operator.ts', ['bolger'], path, { VANTAGE_RECOVERY: '1' });
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /bolger recovered/);
    const printed = done.stdout.trim().split('\n').at(-1)!.trim();
    assert.equal((await app.login('bolger', printed)).status, 200, 'the password it printed signs in from there at once');
    assert.equal(job(), 'running', 'the import somebody is running is not marked failed');
    assert.equal(metaGet(app.ctx.db, LEASE_KEY), held, 'the server keeps its lease');
    // The script's entry and the server's next one are on the same chain.
    assert.equal((await app.login('bolger', 'not the password')).status, 401);
    assert.equal(verifyAuditChain(app.ctx).ok, true);

    // A secret the server has not started with would seal what the server then could not open.
    const before = databaseState(app.ctx.db);
    const rotated = await runScript('recover-operator.ts', ['bolger'], path, { VANTAGE_RECOVERY: '1', VANTAGE_SECRET: 'another-secret-another-secret-another-12', VANTAGE_SECRET_PREVIOUS: FIXTURE_SECRET });
    assert.equal(rotated.status, 1);
    assert.match(rotated.stderr, /^VANTAGE_SECRET is not the one this database was last started with\. Nothing was changed\./);
    assert.deepEqual(databaseState(app.ctx.db), before, 'no row of any table changed');
  } finally {
    lease.release();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an operator script newer than the running server is refused before it upgrades the database', async () => {
  const served = servedByThePreviousBuild();
  try {
    const manifest = join(served.dir, 'g1.json');
    writeFileSync(manifest, JSON.stringify({ name: 'Example Command G-1', code: 'G1' }));
    const first = steadyLease(served.db);
    const before = databaseState(served.db);
    const { username } = served.db.prepare('SELECT username FROM users ORDER BY rowid LIMIT 1').get() as { username: string };
    const provision = ['--by', username, manifest];
    const runs: Array<[string, string[], Record<string, string>]> = [
      ['recover-operator.ts', [username], { VANTAGE_RECOVERY: '1' }],
      ['provision-instance.ts', provision, { VANTAGE_PROVISION: '1' }],
      ['provision-instance.ts', [...provision, '--dry-run'], { VANTAGE_PROVISION: '1' }],
      ['start-over.ts', ['ERASE-EVERYTHING', '--unit', 'Test Command'], { VANTAGE_START_OVER: '1', VANTAGE_ADMIN_PASSWORD: 'harbor-quartz-lantern-4471' }],
    ];
    // Each is refused before it writes, so they run together: started one after another they took most of this file's time.
    const answers = await Promise.all(runs.map(([script, args, env]) => runScript(script, args, served.path, env)));
    for (const [at, run] of answers.entries()) {
      const script = runs[at][0];
      assert.equal(run.status, 1, `${script}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /^A Vantage server older than this build is using the database .*Deploy this build first, or stop that server.*wait a minute if it stopped without shutting down/, script);
    }
    assert.deepEqual(databaseState(served.db), before, 'none of them changed a row of any table');
    assert.deepEqual(upgradeCopiesIn(served.dir), [], 'and no copy is kept for an upgrade that did not begin');
    assert.equal(served.job(), 'running');

    // With the server stopped a script may upgrade the database, as a start would; a dry run still may not.
    first.release();
    served.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(LEASE_KEY, JSON.stringify({ id: first.id, host: 'stopped', pid: 1, at: '2026-12-08T12:00:00.000Z' }));
    const lapsed = databaseState(served.db);
    const dryRun = (path: string) => runScript('provision-instance.ts', [...provision, '--dry-run'], path, { VANTAGE_PROVISION: '1' });
    const missing = join(served.dir, 'none', 'vantage.db');
    const [dry, nowhere] = await Promise.all([dryRun(served.path), dryRun(missing)]);
    assert.equal(dry.status, 1, dry.stdout);
    assert.match(dry.stderr, /^This database is at schema \d+ and this build uses \d+\. A dry run changes nothing/);
    assert.deepEqual(databaseState(served.db), lapsed);
    assert.equal(nowhere.status, 1);
    assert.match(nowhere.stderr, /^There is no Vantage database/);
    assert.equal(existsSync(missing), false, 'a dry run makes no database');
  } finally { served.done(); }
});

test('a recovery or a provisioning that finds no database says so and makes none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-no-database-'));
  try {
    const manifest = join(dir, 'g1.json');
    writeFileSync(manifest, JSON.stringify({ name: 'Example Command G-1', code: 'G1' }));
    const path = join(dir, 'none', 'vantage.db');
    // They used to make an empty database there and answer that the account does not exist.
    const [recovery, provision] = await Promise.all([
      runScript('recover-operator.ts', ['bolger'], path, { VANTAGE_RECOVERY: '1' }),
      runScript('provision-instance.ts', ['--by', 'bolger', manifest], path, { VANTAGE_PROVISION: '1' }),
    ]);
    for (const run of [recovery, provision]) {
      assert.equal(run.status, 1, run.stdout);
      assert.match(run.stderr, /^There is no Vantage database at .*none.vantage\.db\. Nothing was changed\..*VANTAGE_DB/);
    }
    assert.equal(existsSync(join(dir, 'none')), false, 'neither the file nor its directory was made');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
