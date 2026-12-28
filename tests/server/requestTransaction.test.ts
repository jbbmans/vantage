import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import Database from 'better-sqlite3';
import { wrap } from '../../server/lib/http.ts';
import { forbidden } from '../../server/lib/errors.ts';

// VANTAGE-DAT-004: a change and the audit entry that records it are written together.

const call = (handler: ReturnType<typeof wrap>, method: string, db: Database.Database) => {
  let passed: unknown;
  try { handler({ method, ctx: { db } } as never, { getHeaders: () => ({}), getHeaderNames: () => [] } as never, (e?: unknown) => { passed = e; }); } catch (e) { return { thrown: e, passed }; }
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
  const refusal = forbidden('refused');
  const { thrown } = call(wrap(() => { db.prepare("INSERT INTO audit_log VALUES ('refused')").run(); throw refusal; }), 'POST', db);
  assert.equal(thrown, refusal);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n, 1);
});

test('a change whose audit entry cannot be written is undone with it: a failure is not a refusal', () => {
  const db = new Database(':memory:');
  db.exec("CREATE TABLE changes (what TEXT); CREATE TABLE audit_log (action TEXT CHECK (action <> 'full'))");
  const { thrown } = call(wrap(() => {
    db.prepare("INSERT INTO changes VALUES ('a role taken away')").run();
    db.prepare("INSERT INTO audit_log VALUES ('full')").run();
  }), 'POST', db);
  assert.match(String(thrown), /CHECK constraint failed/, 'and the failure reaches the error handler');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM changes').get() as { n: number }).n, 0);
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

test('a change whose commit fails is answered as a failure, never as saved, and nothing of the first answer is left on it', async () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE owners (id INTEGER PRIMARY KEY); CREATE TABLE changes (owner INTEGER REFERENCES owners (id)); INSERT INTO owners VALUES (1)');
  db.pragma('foreign_keys = ON');
  const app = express();
  app.use((req, res, next) => { Object.assign(req, { ctx: { db } }); res.setHeader('X-Kept', 'set before the handler'); next(); });
  app.post('/changes/:owner', wrap((req, res) => {
    // A reference looked at only when the change is committed stands in for a disk that fills up at that moment.
    db.pragma('defer_foreign_keys = ON');
    db.prepare('INSERT INTO changes VALUES (?)').run(Number(req.params.owner));
    res.setHeader('Content-Disposition', 'attachment; filename="saved.txt"');
    res.status(201).json({ saved: true });
  }));
  app.use(((_error, _req, res, next) => { if (res.headersSent) next(_error); else res.status(500).json({ error: 'not saved' }); }) as ErrorRequestHandler);
  const server = app.listen(0);
  try {
    const post = async (owner: number) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/changes/${owner}`, { method: 'POST' });
      return { status: res.status, body: await res.json(), kept: res.headers.get('x-kept'), file: res.headers.get('content-disposition'), rows: (db.prepare('SELECT COUNT(*) AS n FROM changes').get() as { n: number }).n };
    };
    assert.deepEqual(await post(2), { status: 500, body: { error: 'not saved' }, kept: 'set before the handler', file: null, rows: 0 });
    assert.deepEqual(await post(1), { status: 201, body: { saved: true }, kept: 'set before the handler', file: 'attachment; filename="saved.txt"', rows: 1 });
  } finally { server.close(); db.close(); }
});
