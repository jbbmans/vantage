import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type TestApp } from './helpers.ts';
import { backupDatabase } from '../../server/db/index.ts';
import { scheduledJobs } from '../../server/app.ts';
import { audit } from '../../server/services/audit.ts';
import { writeLineage } from '../../server/services/recovery.ts';
import { readLineage, restoreHistory } from '../../server/services/restoreLog.ts';

// The reset that ends in first-run setup (docs/operations.md): it runs in the service's own shell, beside the server,
// and the restart comes after it.

const SECRET = 'test-secret-test-secret-test-secret-1234';
const replacements = (app: TestApp) => (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'database_replaced'").get() as { n: number }).n;

/** Runs `body` on a service with a file database, and removes it after. */
async function withService(body: (path: string, app: TestApp, start: () => Promise<TestApp>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-reset-'));
  const path = join(dir, 'vantage.db');
  const started: TestApp[] = [];
  const start = async () => { const app = await startApp({ VANTAGE_DB: path }); started.push(app); return app; };
  try { await body(path, await start(), start); } finally {
    for (const app of started) await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function reset(path: string) {
  const env = { ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_SECRET: SECRET, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false' };
  const ran = spawnSync(process.execPath, ['scripts/factory-reset.ts', 'ERASE-EVERYTHING'], { env: { ...env, VANTAGE_FACTORY_RESET: '1' }, encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  assert.ok(!existsSync(path) && !existsSync(`${path}.lineage`), 'the database and its lineage are gone');
}

test('a reset beside the running service is not taken for a replaced database at the next start', async () => {
  await withService(async (path, app, start) => {
    await app.setupOperator();
    writeLineage(app.ctx);
    assert.ok(readLineage(`${path}.lineage`));
    reset(path);

    // Someone is still at work in the running server, which notes its newest entry each minute and as it stops.
    audit(app.ctx, { actor_id: null, action: 'maintenance_task', entity: 'database', detail: 'after the reset' });
    writeLineage(app.ctx);
    assert.equal(readLineage(`${path}.lineage`), null, 'the running server writes nothing about the database that was erased');
    await app.close();

    const next = await start();
    assert.equal(next.ctx.db.prepare('SELECT 1 FROM users').get(), undefined, 'first-run setup again');
    assert.deepEqual(restoreHistory(next.ctx.db), []);
    assert.equal(replacements(next), 0);
    const kept = readLineage(`${path}.lineage`);
    assert.ok(kept?.database_id, 'the new database has a lineage of its own');
  });
});

test('a server still stopping leaves the lineage of the new server’s database alone', async () => {
  await withService(async (path, app, start) => {
    await app.setupOperator();
    reset(path);
    const next = await start();
    const mine = readLineage(`${path}.lineage`);
    audit(app.ctx, { actor_id: null, action: 'maintenance_task', entity: 'database', detail: 'after the reset' });
    writeLineage(app.ctx);
    assert.deepEqual(readLineage(`${path}.lineage`), mine, 'another file is at the path now');
    // The new server goes on noting its own.
    await next.setupOperator();
    assert.ok(writeLineage(next.ctx));
    await next.close();
    await app.close();
    const again = await start();
    assert.equal(replacements(again), 0);
  });
});

test('an older copy put over the database of a running service is still noticed at the next start', async () => {
  await withService(async (path, app, start) => {
    const older = join(path, '..', 'older.db');
    await backupDatabase(app.ctx.db, older);
    await app.setupOperator();
    assert.ok(writeLineage(app.ctx));
    for (const suffix of ['-wal', '-shm']) if (existsSync(`${path}${suffix}`)) unlinkSync(`${path}${suffix}`);
    renameSync(older, path);
    writeLineage(app.ctx, { force: true });
    await app.close();
    const next = await start();
    assert.equal(restoreHistory(next.ctx.db).at(-1)?.method, 'detected');
    assert.equal(replacements(next), 1);
  });
});

test('work done after a copy was put over the database of a running service is still counted as lost', async () => {
  await withService(async (path, app, start) => {
    await app.setupOperator();
    assert.ok(writeLineage(app.ctx));
    const copy = join(path, '..', 'copy.db');
    await backupDatabase(app.ctx.db, copy);
    for (const suffix of ['-wal', '-shm']) if (existsSync(`${path}${suffix}`)) unlinkSync(`${path}${suffix}`);
    renameSync(copy, path);
    // The copy holds every entry noted so far, so only an entry written after it can tell the next start what was lost.
    audit(app.ctx, { actor_id: null, action: 'maintenance_task', entity: 'database', detail: 'after the copy was put in place' });
    writeLineage(app.ctx);
    await app.close();
    const next = await start();
    const found = restoreHistory(next.ctx.db).at(-1);
    assert.equal(found?.finding, 'missing_entry', 'the next start finds the entry the copy does not hold');
    assert.equal(found?.lost?.entries, 1);
    assert.equal(replacements(next), 2, 'once in the platform trail and once in that of the Unit Instance the copy holds');
  });
});

test('the lineage job says why nothing was written once the database file is no longer the one the service opened', async () => {
  await withService(async (path, app) => {
    await app.setupOperator();
    const run = () => scheduledJobs(app.ctx).find((j) => j.name === 'lineage')!.run();
    assert.equal(run(), 'Lineage brought up to date.');
    assert.equal(run(), 'Nothing new to write.');
    reset(path);
    audit(app.ctx, { actor_id: null, action: 'maintenance_task', entity: 'database', detail: 'after the reset' });
    assert.equal(run(), 'Not written: the database file was removed or replaced while the service was running, so work saved since then is lost when it stops.');
    assert.equal(readLineage(`${path}.lineage`), null);
  });
});

test('the lineage job says the file is not the one in use when a copy of it was put there, with something to write or not', async () => {
  await withService(async (path, app) => {
    await app.setupOperator();
    const run = () => scheduledJobs(app.ctx).find((j) => j.name === 'lineage')!.run();
    assert.equal(run(), 'Lineage brought up to date.');
    // A copy with the same identity, put over the file by hand. What is done from now on is only in the file it replaced.
    const copy = join(path, '..', 'copy.db');
    await backupDatabase(app.ctx.db, copy);
    for (const suffix of ['-wal', '-shm']) if (existsSync(`${path}${suffix}`)) unlinkSync(`${path}${suffix}`);
    renameSync(copy, path);
    const lost = 'the database file was removed or replaced while the service was running, so work saved since then is lost when it stops.';
    assert.equal(run(), `Not written: ${lost}`);
    audit(app.ctx, { actor_id: null, action: 'maintenance_task', entity: 'database', detail: 'after the copy' });
    assert.equal(run(), `Lineage brought up to date, but ${lost}`, 'the note is what the next start reads the replacement from');
  });
});

test('the lineage job says when the service keeps no lineage', async () => {
  const app = await startApp();
  try {
    assert.equal(app.ctx.config.operations.lineageFile, null, 'a database held in memory has none');
    assert.equal(scheduledJobs(app.ctx).find((j) => j.name === 'lineage')!.run(), 'Not written: this service keeps no lineage.');
  } finally { await app.close(); }
});

test('the run book does not promise a reset without a shell, and says this one keeps no copy', () => {
  const guide = readFileSync(new URL('../../docs/operations.md', import.meta.url), 'utf8');
  const starting = guide.split('\n## Starting over\n')[1].split('\n## ')[0];
  const paragraphs = starting.split(/\n\s*\n/);
  assert.deepEqual(paragraphs.filter((p) => /without a shell/i.test(p) && p.includes('node scripts/')), []);
  const reset = paragraphs.find((p) => p.includes('scripts/factory-reset.ts'));
  assert.ok(reset);
  assert.match(reset, /\*\*Shell\*\*/);
  assert.match(reset, /keeps no copy/);
  assert.match(paragraphs[0], /first saves a copy of the database/, 'the other way does');
});
