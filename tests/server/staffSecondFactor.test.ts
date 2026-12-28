import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp } from './helpers.ts';
import { totpCode } from '../../server/auth/totp.ts';
import { staffWithoutFactor } from '../../server/auth/staffFactor.ts';
import { now } from '../../server/lib/ids.ts';
import { recoverOperator } from '../../server/services/breakGlass.ts';

// VANTAGE-SEC-002: Vantage staff cannot sign in, or stay, on a password alone.
const ON = { VANTAGE_STAFF_SECOND_FACTOR: 'true' };

function addPasskey(app: TestApp, userId: string, id = 'pk-1') {
  app.ctx.db.prepare('INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES (?, ?, ?, ?, ?)').run(id, userId, Buffer.from('test'), 'Test key', now());
}

async function enableTotp(app: TestApp, token: string) {
  const start = await app.call('POST', '/api/me/mfa/totp/start', { token });
  const step = Math.floor(Date.now() / 30000);
  const confirmed = await app.call('POST', '/api/me/mfa/totp/confirm', { token, body: { code: totpCode(start.body.secret, step) } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return { secret: start.body.secret as string, step };
}

test('setup still signs the first owner in, but a later password-only sign-in is refused until a factor exists', async () => {
  const app = await startApp(ON);
  try {
    const op = await app.setupOperator();
    assert.ok(op.token, 'setup opens a session so the owner can add a factor');
    assert.deepEqual(staffWithoutFactor(app.ctx), ['bolger']);
    const refused = await app.login('bolger');
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
    assert.equal(refused.body.code, 'second_factor_required');
    const sessions = (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(op.id) as { n: number }).n;
    assert.equal(sessions, 1, 'the refused sign-in opened no session');
  } finally { await app.close(); }
});

test('people without a staff role still sign in with a password', async () => {
  const app = await startApp(ON);
  try {
    await app.setupOperator();
    await app.register('marine');
    assert.equal((await app.login('marine')).status, 200);
  } finally { await app.close(); }
});

test('staff with TOTP are asked for it and get in with it', async () => {
  const app = await startApp(ON);
  try {
    const op = await app.setupOperator();
    const { secret, step } = await enableTotp(app, op.token);
    assert.deepEqual(staffWithoutFactor(app.ctx), []);
    const pending = await app.login('bolger');
    assert.equal(pending.status, 200);
    assert.equal(pending.body.mfa, 'totp');
    const done = await app.call('POST', '/api/auth/login/mfa', { body: { challenge: pending.body.challenge, code: totpCode(secret, step + 1) } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  } finally { await app.close(); }
});

test('staff cannot turn off their only second factor', async () => {
  const app = await startApp(ON);
  try {
    const op = await app.setupOperator();
    await enableTotp(app, op.token);
    const off = await app.call('POST', '/api/me/mfa/totp/disable', { token: op.token });
    assert.equal(off.status, 403, JSON.stringify(off.body));
    assert.equal(off.body.code, 'second_factor_required');
    assert.equal((app.ctx.db.prepare('SELECT totp_enabled FROM users WHERE id = ?').get(op.id) as { totp_enabled: number }).totp_enabled, 1);
    addPasskey(app, op.id);
    assert.equal((await app.call('POST', '/api/me/mfa/totp/disable', { token: op.token })).status, 200, 'with a passkey left, TOTP may go');
    const last = await app.call('DELETE', '/api/me/passkeys/pk-1', { token: op.token });
    assert.equal(last.status, 403, 'and then the last passkey stays');
    assert.equal(last.body.code, 'second_factor_required');
  } finally { await app.close(); }
});

test('a passkey-only staff account cannot fall back to its password', async () => {
  const app = await startApp(ON);
  try {
    const op = await app.setupOperator();
    addPasskey(app, op.id);
    const refused = await app.login('bolger');
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'second_factor_required');
    assert.match(refused.body.error, /passkey/);
  } finally { await app.close(); }
});

test('a recovered account with a temporary password gets one sign-in to change it and add a factor', async () => {
  const app = await startApp(ON);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(op.id);
    const once = await app.login('bolger');
    assert.equal(once.status, 200, JSON.stringify(once.body));
    assert.equal(once.body.mustChangePassword, true);
    app.ctx.db.prepare('UPDATE users SET must_change_password = 0 WHERE id = ?').run(op.id);
    assert.equal((await app.login('bolger')).status, 403, 'once the password is changed, a factor is required again');
  } finally { await app.close(); }
});

test('an owner who lost the device their passkey is on is recovered: the temporary password signs in and no passkey is left', async () => {
  const app = await startApp(ON);
  try {
    const op = await app.setupOperator();
    await enableTotp(app, op.token);
    addPasskey(app, op.id);
    addPasskey(app, op.id, 'pk-2');
    const { password } = await recoverOperator(app.ctx, 'bolger');
    const signed = await app.login('bolger', password!);
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.mustChangePassword, true);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').get(op.id) as { n: number }).n, 0, 'the lost ones sign nobody in');
  } finally { await app.close(); }
});

test('the check is off when the recovery setting turns it off', async () => {
  const app = await startApp({ VANTAGE_STAFF_SECOND_FACTOR: 'false' });
  try {
    const op = await app.setupOperator();
    assert.equal((await app.login('bolger')).status, 200);
    await enableTotp(app, op.token);
    assert.equal((await app.call('POST', '/api/me/mfa/totp/disable', { token: op.token })).status, 200);
  } finally { await app.close(); }
});
