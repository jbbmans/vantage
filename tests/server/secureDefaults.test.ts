import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('production refuses a secret this repository publishes, and still takes it as the earlier secret so a service can change it', () => {
  const example = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8').match(/^VANTAGE_SECRET=(.*)$/m)![1];
  assert.ok(example.length >= 32, 'long enough to pass for a secret');
  const builtIn = loadConfig({ NODE_ENV: 'development' }).secret;
  const production = { NODE_ENV: 'production', VANTAGE_SETUP_TOKEN: 't'.repeat(24), VANTAGE_PUBLIC_URL: 'https://vantage.example.com' };
  for (const published of [example, builtIn]) {
    assert.throws(() => loadConfig({ ...production, VANTAGE_SECRET: published }), (e: Error) => /^VANTAGE_SECRET /.test(e.message) && e.message.includes('VANTAGE_SECRET_PREVIOUS') && !e.message.includes(published));
    assert.deepEqual(loadConfig({ ...production, VANTAGE_SECRET: SECRET, VANTAGE_SECRET_PREVIOUS: published }).previousSecrets, [published]);
    assert.equal(loadConfig({ NODE_ENV: 'development', VANTAGE_SECRET: published }).secret, published, 'a workstation may keep it');
  }
});

test('a username reserved for a configured owner cannot be registered by anyone else', async () => {
  const app = await startApp({ VANTAGE_PLATFORM_OWNERS: 'bolger,reserved-lead' });
  try {
    await app.setupOperator();
    const taken = await app.call('POST', '/api/auth/register', { body: { username: 'Reserved-Lead', password: 'a-long-enough-password-1', first_name: 'Pat', last_name: 'Doe' } });
    assert.equal(taken.status, 400, JSON.stringify(taken.body));
    assert.equal(taken.body.fieldErrors?.username, 'That username is unavailable.');
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(username) = 'reserved-lead'").get() as { n: number }).n, 0);
    assert.equal((await app.register('someone-else')).id ? 1 : 0, 1, 'other names still register');
  } finally { await app.close(); }
});
