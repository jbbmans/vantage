import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { unitTree, subtreeIds } from '../../server/authz/scope.ts';
import type { AppContext } from '../../server/context.ts';

// VANTAGE-ARC-003: the unit tree is built, and a subtree walked, in time linear in the units.

const ctxWith = (rows: Array<[string, string | null, number?]>) => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE units (id TEXT PRIMARY KEY, parent_id TEXT, active INTEGER NOT NULL DEFAULT 1)');
  const insert = db.prepare('INSERT INTO units (id, parent_id, active) VALUES (?, ?, ?)');
  db.transaction(() => { for (const [id, parent, active] of rows) insert.run(id, parent, active ?? 1); })();
  return { db } as unknown as AppContext;
};

test('a subtree is every active unit beneath, once each, inactive branches left out', () => {
  const ctx = ctxWith([['root', null], ['a', 'root'], ['b', 'root'], ['a1', 'a'], ['gone', 'root', 0], ['under-gone', 'gone']]);
  assert.deepEqual(subtreeIds(ctx, 'root'), ['root', 'a', 'b', 'a1']);
  assert.deepEqual(subtreeIds(ctx, 'a'), ['a', 'a1']);
  assert.deepEqual(subtreeIds(ctx, 'gone'), []);
});

test('a parent loop does not run forever', () => {
  const ctx = ctxWith([['x', 'y'], ['y', 'x']]);
  assert.deepEqual(subtreeIds(ctx, 'x').sort(), ['x', 'y']);
});

test('a unit of 20,000 children and a deep chain of 4,000 are walked quickly', () => {
  const wide: Array<[string, string | null]> = [['top', null]];
  for (let i = 0; i < 20000; i++) wide.push([`w${i}`, 'top']);
  const deep: Array<[string, string | null]> = [['c0', null]];
  for (let i = 1; i < 4000; i++) deep.push([`c${i}`, `c${i - 1}`]);
  const ctx = ctxWith([...wide, ...deep]);
  const started = performance.now();
  const tree = unitTree(ctx);
  for (let i = 0; i < 50; i++) {
    assert.equal(subtreeIds(ctx, 'top', tree).length, 5000, 'a walk stops at 5,000 units');
    assert.equal(subtreeIds(ctx, 'c0', tree).length, 4000);
  }
  // Quadratic, as before, took about 2.6 seconds here; linear takes about 60 milliseconds.
  assert.ok(performance.now() - started < 700, `took ${Math.round(performance.now() - started)} ms`);
});
