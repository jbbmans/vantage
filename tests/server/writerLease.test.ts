import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { tryAcquire, acquireWriterLease, LeaseHeld, LEASE_KEY, LEASE_MS } from '../../server/db/writerLease.ts';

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
