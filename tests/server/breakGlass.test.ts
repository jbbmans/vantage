import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, PASSWORD } from './helpers.ts';
import { recoverOperator, RecoveryRefused } from '../../server/services/breakGlass.ts';

// register: recovery-script-useless-in-exclusive-modes

const SECRET = 'c'.repeat(40);
const lock = (app: Awaited<ReturnType<typeof startApp>>, id: string) => app.ctx.db.prepare("UPDATE users SET failed_sign_ins = 3, locked_until = '2999-01-01T00:00:00.000Z', active = 0 WHERE id = ?").run(id);
const state = (app: Awaited<ReturnType<typeof startApp>>, id: string) => app.ctx.db.prepare('SELECT active, failed_sign_ins, locked_until, must_change_password, edipi, email FROM users WHERE id = ?').get(id) as { active: number; failed_sign_ins: number; locked_until: string | null; must_change_password: number; edipi: string | null; email: string | null };

test('where passwords are accepted, recovery gives a temporary password and lifts the lock that kept the owner out', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET failed_sign_ins = 3, locked_until = '2999-01-01T00:00:00.000Z' WHERE id = ?").run(op.id);
    assert.equal((await app.login('boletz')).status, 429, 'locked');
    const r = await recoverOperator(app.ctx, 'BOLETZ');
    assert.equal(r.method, 'password');
    const now = state(app, op.id);
    assert.deepEqual([now.active, now.failed_sign_ins, now.locked_until, now.must_change_password], [1, 0, null, 1]);
    const signed = await app.call('POST', '/api/auth/login', { body: { username: 'boletz', password: r.password } });
    assert.equal(signed.status, 200, 'the temporary password signs in at once');
    assert.equal((await app.call('GET', '/api/me', { token: op.token })).status, 401, 'earlier sessions ended');
    assert.equal((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'operator_recovery'").get() as { detail: string }).detail, 'shell recovery: temporary password');
    await assert.rejects(recoverOperator(app.ctx, 'nobody'), RecoveryRefused);
  } finally { await app.close(); }
});

test('where a CAC is the only way in, recovery sets no password: it links the card and says to sign in with it', async () => {
  const app = await startApp({ CAC_MODE: 'proxy', CAC_PROXY_SECRET: SECRET, CAC_EXCLUSIVE: 'true' });
  try {
    const op = await app.setupOperator();
    const hashBefore = (app.ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(op.id) as { password_hash: string }).password_hash;
    lock(app, op.id);
    await assert.rejects(recoverOperator(app.ctx, 'boletz'), /has no card linked.*--edipi/, 'a password would be refused here, so none is offered');
    await assert.rejects(recoverOperator(app.ctx, 'boletz', { edipi: '12345' }), /exactly ten digits/);
    const r = await recoverOperator(app.ctx, 'boletz', { edipi: '1234567890' });
    assert.deepEqual([r.method, r.password], ['cac', null]);
    assert.match(r.message, /sign in with the card whose EDIPI ends in 7890/);
    const now = state(app, op.id);
    assert.deepEqual([now.active, now.locked_until, now.edipi, now.must_change_password], [1, null, '1234567890', 0]);
    assert.equal((app.ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(op.id) as { password_hash: string }).password_hash, hashBefore, 'no password was set');
    assert.equal((await app.call('POST', '/api/auth/login', { body: { username: 'boletz', password: PASSWORD } })).body.code, 'cac_required');
    assert.match((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'operator_recovery'").get() as { detail: string }).detail, /card sign-in, EDIPI ending 7890 linked/);
    // Already linked: nothing more is needed.
    assert.equal((await recoverOperator(app.ctx, 'boletz')).method, 'cac');
  } finally { await app.close(); }
});

test('where the provider is the only way in, recovery sets no password and makes sure the provider can find the account', async () => {
  const app = await startApp({ VANTAGE_OIDC_ISSUER: 'http://127.0.0.1:9', VANTAGE_OIDC_CLIENT_ID: 'vantage-test', VANTAGE_OIDC_CLIENT_SECRET: 'provider-secret', VANTAGE_OIDC_TRUST_EMAIL: 'true', VANTAGE_OIDC_EXCLUSIVE: 'true' });
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare('UPDATE users SET email = NULL WHERE id = ?').run(op.id);
    lock(app, op.id);
    await assert.rejects(recoverOperator(app.ctx, 'boletz'), /nothing ties boletz to a sign-in there.*--email/);
    const r = await recoverOperator(app.ctx, 'boletz', { email: 'boletz@example.mil' });
    assert.deepEqual([r.method, r.password], ['oidc', null]);
    const now = state(app, op.id);
    assert.deepEqual([now.active, now.locked_until, now.email], [1, null, 'boletz@example.mil']);
    assert.equal((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'operator_recovery'").get() as { detail: string }).detail, 'shell recovery: provider sign-in');
  } finally { await app.close(); }
});
