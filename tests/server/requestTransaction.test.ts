import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { wrap } from '../../server/lib/http.ts';

// VANTAGE-DAT-004: a change and the audit entry that records it are written together.

const call = (handler: ReturnType<typeof wrap>, method: string, db: Database.Database) => {
  let passed: unknown;
  try { handler({ method, ctx: { db } } as never, {} as never, (e?: unknown) => { passed = e; }); } catch (e) { return { thrown: e, passed }; }
  return { thrown: undefined, passed };
};

test('a changing request that does not wait runs in one transaction; reads and waiting handlers do not', async () => {
  const db = new Database(':memory:');
  const seen: Record<string, boolean> = {};
  call(wrap(() => { seen.post = db.inTransaction; }), 'POST', db);
  call(wrap(() => { seen.get = db.inTransaction; }), 'GET', db);
  call(wrap(async () => { seen.async = db.inTransaction; }), 'DELETE', db);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, { post: true, get: false, async: false });
  assert.equal(db.inTransaction, false, 'committed when the handler returns');
});

test('a refusal keeps what was written before it, its own audit entry among it, and still reaches the error handler', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE audit_log (action TEXT)');
  const refusal = new Error('refused');
  const { thrown } = call(wrap(() => { db.prepare("INSERT INTO audit_log VALUES ('refused')").run(); throw refusal; }), 'POST', db);
  assert.equal(thrown, refusal);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n, 1);
});

test('a process that stops between the change and its audit entry keeps neither', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-crash-'));
  try {
    const file = join(dir, 'crash.db');
    const setup = new Database(file);
    setup.pragma('journal_mode = WAL');
    setup.exec('CREATE TABLE changes (what TEXT)');
    setup.close();
    const run = spawnSync(process.execPath, [join(import.meta.dirname, '../fixtures/crashMidRequest.ts'), file], { encoding: 'utf8' });
    assert.equal(run.status, 9, run.stderr);
    const after = new Database(file);
    assert.equal((after.prepare('SELECT COUNT(*) AS n FROM changes').get() as { n: number }).n, 0, 'the unaudited change did not land');
    after.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
