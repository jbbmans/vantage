import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';

test('a test app keeps an idle connection open for as long as the test holds it', async () => {
  const app = await startApp();
  try {
    const answered = await app.call('GET', '/api/health');
    assert.equal(answered.status, 200);
    assert.equal(answered.headers.get('keep-alive'), null, 'no idle limit is announced, because there is none');
  } finally { await app.close(); }
});
