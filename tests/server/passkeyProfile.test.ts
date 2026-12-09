import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, PASSWORD } from './helpers.ts';
import { passkeyProfileProblem } from '../../server/auth/passkeys.ts';
import { loadConfig } from '../../server/config.ts';

// register: c35-passkey-profile-and-removal

test('the device-bound profile refuses a passkey its provider can copy, copied yet or not; the open profile takes any', () => {
  assert.equal(passkeyProfileProblem('any', { deviceType: 'multiDevice', backedUp: true }), null);
  assert.equal(passkeyProfileProblem('device-bound', { deviceType: 'singleDevice', backedUp: false }), null);
  assert.match(passkeyProfileProblem('device-bound', { deviceType: 'multiDevice', backedUp: false })!, /stays on the device/);
  assert.match(passkeyProfileProblem('device-bound', { deviceType: 'multiDevice', backedUp: true })!, /stays on the device/);
  const base = { NODE_ENV: 'test', VANTAGE_TEST: '1' };
  assert.equal(loadConfig(base as NodeJS.ProcessEnv).security.passkeyProfile, 'any');
  assert.equal(loadConfig({ ...base, VANTAGE_DEPLOYMENT_PROFILE: 'mcen' } as NodeJS.ProcessEnv).security.passkeyProfile, 'device-bound', 'MCEN takes only device-bound passkeys unless told otherwise');
  assert.throws(() => loadConfig({ ...base, VANTAGE_PASSKEY_PROFILE: 'synced' } as NodeJS.ProcessEnv), /VANTAGE_PASSKEY_PROFILE/);
});

test('under the device-bound profile a synced passkey registered earlier no longer signs in', async () => {
  const app = await startApp({ VANTAGE_PASSKEY_PROFILE: 'device-bound' });
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name, created_at) VALUES ('synced-key', ?, x'00', 0, '[]', 'multiDevice', 1, 'Phone', '2026-11-01')").run(op.id);
    const options = await app.call('POST', '/api/auth/passkey/options', { body: { username: 'boletz' } });
    const verify = await app.call('POST', '/api/auth/passkey/verify', { body: { key: options.body.key, response: { id: 'synced-key', rawId: 'synced-key', type: 'public-key', response: {}, clientExtensionResults: {} } } });
    assert.deepEqual([verify.status, verify.body.code], [401, 'passkey_failed']);
    assert.match(verify.body.error, /stays on the device/);
  } finally { await app.close(); }
});

test('removing a passkey ends the other sessions a passkey opened, and keeps the one making the change', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name, created_at) VALUES ('lost-key', ?, x'00', 0, '[]', 'singleDevice', 0, 'Lost key', '2026-11-01')").run(op.id);
    // A session the lost passkey opened somewhere else, and one a password opened.
    const elsewhere = await app.login('boletz');
    const byPassword = await app.login('boletz');
    const ids = (app.ctx.db.prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid').all(op.id) as Array<{ id: string }>).map((s) => s.id);
    app.ctx.db.prepare("UPDATE sessions SET method = 'passkey' WHERE id = ?").run(ids[ids.length - 2]);
    assert.equal((await app.call('GET', '/api/me', { token: elsewhere.body.token })).status, 200);

    assert.equal((await app.call('POST', '/api/auth/sudo', { token: op.token, body: { password: PASSWORD } })).status, 200);
    const removed = await app.call('DELETE', '/api/me/passkeys/lost-key', { token: op.token });
    assert.equal(removed.status, 200);
    assert.equal((await app.call('GET', '/api/me', { token: elsewhere.body.token })).status, 401, 'the session the passkey opened is over');
    assert.equal((await app.call('GET', '/api/me', { token: byPassword.body.token })).status, 200, 'a session a password opened is not');
    assert.equal((await app.call('GET', '/api/me', { token: op.token })).status, 200, 'nor the one that removed it');
    const trail = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'passkey_removed'").get() as { detail: string };
    assert.equal(trail.detail, '1 session a passkey opened ended');
  } finally { await app.close(); }
});
