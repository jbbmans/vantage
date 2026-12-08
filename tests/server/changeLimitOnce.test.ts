import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';

// VANTAGE-SEC-005: a change to /api/platform or /api/orgs passes the catch-all /api router first, and used to count
// twice against the per-person change limit. Each request now counts once, whichever routers it passes.

test('the change limit counts each console request once', async () => {
  const app = await startApp({ VANTAGE_MUTATIONS_PER_15_MINUTES: '4' });
  try {
    const op = await app.setupOperator();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await app.call('POST', '/api/platform/case-guidance', { token: op.token, body: {} })).status);
    assert.ok(statuses.slice(0, 4).every((s) => s !== 429), `four changes are allowed: ${statuses.join(', ')}`);
    assert.equal(statuses[4], 429, 'the fifth is over the limit');
  } finally { await app.close(); }
});

test('a request still needs a session on every router that asks for one', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    assert.equal((await app.call('POST', '/api/platform/case-guidance', { body: {} })).status, 401);
    assert.equal((await app.call('PATCH', '/api/orgs/G8', { body: {} })).status, 401);
  } finally { await app.close(); }
});
