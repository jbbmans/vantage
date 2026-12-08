import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../server/config.ts';
import { startApp } from './helpers.ts';

// VANTAGE-SEC-008 and SEC-015: defaults that hold on every profile.

const SECRET = 'x'.repeat(40);

test('browser backups are off unless a deployment asks for them', () => {
  const dev = loadConfig({ NODE_ENV: 'development', VANTAGE_SECRET: SECRET });
  assert.equal(dev.security.browserBackups, false);
  assert.equal(loadConfig({ NODE_ENV: 'development', VANTAGE_SECRET: SECRET, VANTAGE_BROWSER_BACKUPS: 'true' }).security.browserBackups, true);
});

test('the legacy public profile will not run outside production, where it would use the built-in secret', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'development', VANTAGE_DEPLOYMENT_PROFILE: 'legacy-public' }), /legacy-public needs NODE_ENV=production/);
  assert.equal(loadConfig({ NODE_ENV: 'development' }).deployment.profile, 'development', 'a workstation is still development');
});

test('a username reserved for a configured owner cannot be registered by anyone else', async () => {
  const app = await startApp({ VANTAGE_PLATFORM_OWNERS: 'boletz,reserved-lead' });
  try {
    await app.setupOperator();
    const taken = await app.call('POST', '/api/auth/register', { body: { username: 'Reserved-Lead', password: 'a-long-enough-password-1', first_name: 'Pat', last_name: 'Doe' } });
    assert.equal(taken.status, 400, JSON.stringify(taken.body));
    assert.equal(taken.body.fieldErrors?.username, 'That username is unavailable.');
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(username) = 'reserved-lead'").get() as { n: number }).n, 0);
    assert.equal((await app.register('someone-else')).id ? 1 : 0, 1, 'other names still register');
  } finally { await app.close(); }
});
