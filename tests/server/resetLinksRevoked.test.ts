import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, PASSWORD } from './helpers.ts';
import { issueToken } from '../../server/auth/tokens.ts';

// Register: reset-links-survive-credential-changes. A reset link issued before a password or address change no longer works.

const reset = (app: Awaited<ReturnType<typeof startApp>>, token: string) => app.call('POST', '/api/auth/reset', { body: { token, password: 'a-new-strong-passphrase-77' } });

test('a password change ends reset links sent before it', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const u = await app.register('marine');
    const { token } = issueToken(app.ctx, 'reset', { userId: u.id, email: 'marine@example.mil', ttlMinutes: 30 });
    const changed = await app.call('POST', '/api/me/password', { token: u.token, body: { current_password: PASSWORD, new_password: 'different-strong-passphrase-42' } });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await reset(app, token)).status, 400);
  } finally { await app.close(); }
});

test('a confirmed address change ends reset links sent to the old address', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const u = await app.register('marine');
    const { token } = issueToken(app.ctx, 'reset', { userId: u.id, email: 'old@example.mil', ttlMinutes: 30 });
    const confirm = issueToken(app.ctx, 'email_change', { userId: u.id, email: 'new@example.mil', ttlMinutes: 60 });
    assert.equal((await app.call('POST', '/api/me/email/confirm', { token: u.token, body: { token: confirm.token } })).status, 200);
    assert.equal((await reset(app, token)).status, 400);
  } finally { await app.close(); }
});

test('a link nothing has superseded still resets', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const u = await app.register('marine');
    const { token } = issueToken(app.ctx, 'reset', { userId: u.id, email: 'marine@example.mil', ttlMinutes: 30 });
    assert.equal((await reset(app, token)).status, 200);
  } finally { await app.close(); }
});

test('asking for a second reset link ends the first', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    await app.register('marine', { email: 'marine@example.mil' });
    /** Asks as the form does, and reads the link out of the email. */
    const ask = async () => {
      const sent = app.ctx.mailer.outbox.length;
      assert.equal((await app.call('POST', '/api/auth/forgot', { body: { identifier: 'marine' } })).status, 200);
      assert.equal(app.ctx.mailer.outbox.length, sent + 1, 'a link was emailed');
      return decodeURIComponent(app.ctx.mailer.outbox.at(-1)!.text.match(/reset\?token=([^\s]+)/)![1]);
    };
    const first = await ask();
    const second = await ask();
    assert.notEqual(first, second);
    assert.equal((await reset(app, first)).status, 400, 'the newer link replaced it');
    assert.equal((await reset(app, second)).status, 200);
  } finally { await app.close(); }
});
