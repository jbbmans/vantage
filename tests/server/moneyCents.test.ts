import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { addMoney, roundMoney, sqlSumMoney, sumMoney } from '../../shared/money.ts';
import { activitySchema } from '../../shared/schemas.ts';

// VANTAGE-REP-001: dollar figures are kept, and added up, to the cent.

test('totals are exact to the cent however many figures they add', () => {
  assert.equal(addMoney(0.1, 0.2), 0.3);
  assert.equal(sumMoney(Array(1000).fill(0.1)), 100);
  assert.equal(sumMoney([19.99, 0.01, null, 'x', 5]), 25);
  let running = 0;
  for (let i = 0; i < 10_000; i++) running = addMoney(running, 1.1);
  assert.equal(running, 11000);
});

test('a figure is kept to the cent, rounded as typed', () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(10.125), 10.13);
  assert.equal(roundMoney(null), null);
  assert.equal(activitySchema.partial().parse({ dollar_amount: '1,234.567' }).dollar_amount, 1234.57);
});

test('a credit is rounded as the charge of the same size is', () => {
  assert.equal(roundMoney(-10.125), -10.13, 'the mirror of 10.125');
  assert.equal(roundMoney(-1.005), -1.01);
  assert.equal(addMoney(-10.125, 0), -10.13);
  assert.equal(addMoney(10.125, -10.125), 0, 'a charge and its credit cancel');
  assert.ok(Object.is(roundMoney(-0.001), 0), 'nothing is nothing, never minus nothing');
  // What a SQL total and an upgrade make of the same figure.
  const db = new Database(':memory:');
  assert.equal((db.prepare(`SELECT ${sqlSumMoney('x')} AS n FROM (SELECT -10.125 AS x)`).get() as { n: number }).n, roundMoney(-10.125));
});

test('a SQL total adds whole cents', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (x REAL)');
  const insert = db.prepare('INSERT INTO t VALUES (?)');
  for (let i = 0; i < 1000; i++) insert.run(0.1);
  assert.equal((db.prepare(`SELECT ${sqlSumMoney('x')} AS n FROM t`).get() as { n: number }).n, 100);
});
