import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, PASSWORD } from './helpers.ts';
import { recoverOperator, RecoveryRefused } from '../../server/services/breakGlass.ts';
import { issueToken, peekToken } from '../../server/auth/tokens.ts';

// register: recovery-script-useless-in-exclusive-modes

const SECRET = 'c'.repeat(40);
const lock = (app: Awaited<ReturnType<typeof startApp>>, id: string) => app.ctx.db.prepare("UPDATE users SET failed_sign_ins = 3, locked_until = '2999-01-01T00:00:00.000Z', active = 0 WHERE id = ?").run(id);
const state = (app: Awaited<ReturnType<typeof startApp>>, id: string) => app.ctx.db.prepare('SELECT active, failed_sign_ins, locked_until, must_change_password, edipi, email FROM users WHERE id = ?').get(id) as { active: number; failed_sign_ins: number; locked_until: string | null; must_change_password: number; edipi: string | null; email: string | null };

test('where passwords are accepted, recovery gives a temporary password and lifts the lock that kept the owner out', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET failed_sign_ins = 3, locked_until = '2999-01-01T00:00:00.000Z' WHERE id = ?").run(op.id);
    assert.equal((await app.login('bolger')).status, 429, 'locked');
    const r = await recoverOperator(app.ctx, 'BOLGER');
    assert.equal(r.method, 'password');
    const now = state(app, op.id);
    assert.deepEqual([now.active, now.failed_sign_ins, now.locked_until, now.must_change_password], [1, 0, null, 1]);
    const signed = await app.call('POST', '/api/auth/login', { body: { username: 'bolger', password: r.password } });
    assert.equal(signed.status, 200, 'the temporary password signs in at once');
    assert.equal((await app.call('GET', '/api/me', { token: op.token })).status, 401, 'earlier sessions ended');
    assert.equal((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'operator_recovery'").get() as { detail: string }).detail, 'shell recovery: temporary password');
    await assert.rejects(recoverOperator(app.ctx, 'nobody'), RecoveryRefused);
  } finally { await app.close(); }
});

test('recovery ends the reset links sent before it, and one asked for afterwards works', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const link = () => issueToken(app.ctx, 'reset', { userId: op.id, email: 'bolger@example.mil', ttlMinutes: 30 }).token;
    const reset = (token: string) => app.call('POST', '/api/auth/reset', { body: { token, password: 'a-new-strong-passphrase-77' } });
    const earlier = link();
    const { password } = await recoverOperator(app.ctx, 'bolger');
    assert.equal((await reset(earlier)).status, 400, 'a link sent before the recovery sets nothing');
    assert.equal((await app.login('bolger', password!)).status, 200, 'the temporary password still signs in');
    assert.equal((await reset(link())).status, 200, 'a link asked for after it still resets');
  } finally { await app.close(); }
});

test('a recovery that cannot be recorded changes nothing', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const earlier = issueToken(app.ctx, 'reset', { userId: op.id, email: 'bolger@example.mil', ttlMinutes: 30 }).token;
    app.ctx.db.exec("CREATE TEMP TRIGGER refuse_recovery BEFORE INSERT ON audit_log WHEN NEW.action = 'operator_recovery' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
    await assert.rejects(recoverOperator(app.ctx, 'bolger'), /synthetic write failure/);
    assert.equal(state(app, op.id).must_change_password, 0);
    assert.equal((await app.call('GET', '/api/me', { token: op.token })).status, 200, 'the session stands');
    assert.ok(peekToken(app.ctx, 'reset', earlier), 'and so does the link');
    assert.equal((await app.login('bolger')).status, 200, 'the password is the one it was');
    app.ctx.db.exec('DROP TRIGGER refuse_recovery');
    assert.equal((await recoverOperator(app.ctx, 'bolger')).method, 'password');
  } finally { await app.close(); }
});

test('where a CAC is the only way in, recovery sets no password: it links the card and says to sign in with it', async () => {
  const app = await startApp({ CAC_MODE: 'proxy', CAC_PROXY_SECRET: SECRET, CAC_EXCLUSIVE: 'true' });
  try {
    const op = await app.setupOperator();
    const hashBefore = (app.ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(op.id) as { password_hash: string }).password_hash;
    lock(app, op.id);
    const { token: earlier } = issueToken(app.ctx, 'reset', { userId: op.id, email: 'bolger@example.mil', ttlMinutes: 30 });
    await assert.rejects(recoverOperator(app.ctx, 'bolger'), /has no card linked.*--edipi/, 'a password would be refused here, so none is offered');
    await assert.rejects(recoverOperator(app.ctx, 'bolger', { edipi: '12345' }), /exactly ten digits/);
    const r = await recoverOperator(app.ctx, 'bolger', { edipi: '1234567890' });
    assert.deepEqual([r.method, r.password], ['cac', null]);
    assert.match(r.message, /sign in with the card whose EDIPI ends in 7890/);
    const now = state(app, op.id);
    assert.deepEqual([now.active, now.locked_until, now.edipi, now.must_change_password], [1, null, '1234567890', 0]);
    assert.equal((app.ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(op.id) as { password_hash: string }).password_hash, hashBefore, 'no password was set');
    assert.equal(peekToken(app.ctx, 'reset', earlier), null, 'a reset link sent before it is over here as well');
    assert.equal((await app.call('POST', '/api/auth/login', { body: { username: 'bolger', password: PASSWORD } })).body.code, 'cac_required');
    assert.match((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'operator_recovery'").get() as { detail: string }).detail, /card sign-in, EDIPI ending 7890 linked/);
    // Already linked: nothing more is needed.
    assert.equal((await recoverOperator(app.ctx, 'bolger')).method, 'cac');
  } finally { await app.close(); }
});

test('where the provider is the only way in, recovery sets no password and makes sure the provider can find the account', async () => {
  const app = await startApp({ VANTAGE_OIDC_ISSUER: 'http://127.0.0.1:9', VANTAGE_OIDC_CLIENT_ID: 'vantage-test', VANTAGE_OIDC_CLIENT_SECRET: 'provider-secret', VANTAGE_OIDC_TRUST_EMAIL: 'true', VANTAGE_OIDC_EXCLUSIVE: 'true' });
  try {
    const op = await app.setupOperator();
    const { token: earlier } = issueToken(app.ctx, 'reset', { userId: op.id, email: 'bolger@example.mil', ttlMinutes: 30 });
    app.ctx.db.prepare('UPDATE users SET email = NULL WHERE id = ?').run(op.id);
    lock(app, op.id);
    await assert.rejects(recoverOperator(app.ctx, 'bolger'), /nothing ties bolger to a sign-in there.*--email/);
    const r = await recoverOperator(app.ctx, 'bolger', { email: 'bolger@example.mil' });
    assert.deepEqual([r.method, r.password], ['oidc', null]);
    const now = state(app, op.id);
    assert.deepEqual([now.active, now.locked_until, now.email], [1, null, 'bolger@example.mil']);
    assert.equal(peekToken(app.ctx, 'reset', earlier), null, 'a reset link sent before it is over here too');
    assert.equal((app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'operator_recovery'").get() as { detail: string }).detail, 'shell recovery: provider sign-in');
  } finally { await app.close(); }
});

test('where the provider links no account by itself, the refusal names the setting the service reads and the way back in', async () => {
  const app = await startApp({ VANTAGE_OIDC_ISSUER: 'http://127.0.0.1:9', VANTAGE_OIDC_CLIENT_ID: 'vantage-test', VANTAGE_OIDC_EXCLUSIVE: 'true', VANTAGE_OIDC_LINK: 'none' });
  try {
    await app.setupOperator();
    const refusal = await recoverOperator(app.ctx, 'bolger').then(() => null, (e: Error) => e);
    assert.ok(refusal instanceof RecoveryRefused);
    assert.match(refusal.message, /VANTAGE_OIDC_LINK=none.*VANTAGE_OIDC_EXCLUSIVE=false/);
    const config = readFileSync(new URL('../../server/config.ts', import.meta.url), 'utf8');
    for (const name of refusal.message.match(/VANTAGE_[A-Z_]+/g)!) assert.ok(config.includes(`'${name}'`) || config.includes(`env.${name} `), `${name} is a setting the service reads`);
  } finally { await app.close(); }
});
