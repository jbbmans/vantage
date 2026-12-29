import { test } from 'node:test';
import assert from 'node:assert/strict';

// A test left on .only after debugging runs alone and passes, and every other browser test is skipped without a word.
test('in CI a browser test left on .only fails the run', async () => {
  const before = process.env.CI;
  process.env.CI = 'true';
  try {
    const { default: config } = await import('../../playwright.config.ts');
    assert.equal(config.forbidOnly, true);
  } finally {
    if (before === undefined) delete process.env.CI;
    else process.env.CI = before;
  }
});
