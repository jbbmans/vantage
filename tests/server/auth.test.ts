import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, PASSWORD, type TestApp } from './helpers.ts';
import { totpCode } from '../../server/auth/totp.ts';
import { resetLimiters } from '../../server/auth/limiter.ts';
import { unlockAccount } from '../../server/auth/lockout.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../../server/config.ts';
import { invalidateUserSessions, sessionDigest } from '../../server/auth/sessions.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
before(async () => { app = await startApp(); op = await app.setupOperator(); });
after(async () => { await app.close(); });

test('setup runs once and makes the first account a platform owner who owns and leads the first organization', async () => {
  assert.equal((await app.call('GET', '/api/auth/setup')).body.needsSetup, false);
  const again = await app.call('POST', '/api/auth/setup', { body: { username: 'x', password: PASSWORD, first_name: 'a', last_name: 'b', unit_name: 'c' } });
  assert.equal(again.status, 409);
  const me = await app.call('GET', '/api/me', { token: op.token });
  assert.deepEqual(me.body.platform.roles, ['owner']);
  assert.deepEqual(me.body.orgs.map((o: { id: string; roles: string[] }) => [o.id, o.roles]), [['G8', ['owner']]]);
  assert.equal(me.body.primaryUnitId, 'G8');
  assert.deepEqual(me.body.ownedUnitIds, ['G8']);
  assert.ok(me.body.canLead);
});

test('login rejects bad credentials uniformly, and three consecutive failures lock the account in the database', async () => {
  const bad = await app.login('bolger', 'wrong-password-value');
  assert.equal(bad.status, 401);
  const nobody = await app.login('nobody', 'wrong-password-value');
  assert.equal(nobody.status, 401);
  assert.equal(bad.body.error, nobody.body.error);
  assert.equal((await app.login('bolger', 'wrong-password-value')).status, 401);
  const third = await app.login('bolger', 'wrong-password-value');
  assert.equal(third.status, 429);
  assert.equal(third.body.code, 'account_locked');
  const locked = await app.login('bolger');
  assert.equal(locked.status, 429, 'the right password does not open a locked account from that address');
  assert.match(locked.body.error, /locked/);
  assert.ok(app.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'login_lockout'").get(), 'the lockout is audited');
  // Off MCEN the lock holds for the address the guesses came from, so they cannot lock the person out everywhere (S1).
  const bolger = (app.ctx.db.prepare("SELECT id FROM users WHERE username = 'bolger'").get() as { id: string }).id;
  unlockAccount(app.ctx, bolger, bolger);
  assert.equal((await app.login('bolger')).status, 200, 'an administrator unlock lifts it');
  assert.equal((app.ctx.db.prepare("SELECT failed_sign_ins FROM users WHERE username = 'bolger'").get() as { failed_sign_ins: number }).failed_sign_ins, 0);
});

test('guesses from one address lock that address only; the account itself locks after five times as many from anywhere, and on MCEN after three', async () => {
  const proxied = await startApp({ TRUST_PROXY: '1' });
  const from = (ip: string) => ({ 'x-forwarded-for': ip });
  const login = (ip: string, password = 'wrong-password-value') => proxied.call('POST', '/api/auth/login', { headers: from(ip), body: { username: 'reyes', password } });
  try {
    await proxied.setupOperator();
    await proxied.register('reyes');
    for (let i = 0; i < 2; i++) assert.equal((await login('198.51.100.7')).status, 401);
    assert.equal((await login('198.51.100.7')).body.code, 'account_locked');
    assert.equal((await login('198.51.100.7', PASSWORD)).status, 429, 'locked from the address that guessed');
    assert.equal((await login('203.0.113.9', PASSWORD)).status, 200, 'and open from anywhere else');
    // Spread across many addresses, the guesses still lock the account itself, everywhere.
    let code = '';
    for (let i = 0; i < 15 && code !== 'account_locked'; i++) code = (await login(`192.0.2.${i + 1}`)).body.code;
    assert.equal(code, 'account_locked');
    assert.equal((await login('203.0.113.200', PASSWORD)).status, 429, 'once the account is locked, every address is refused');
    // A name with no account locks the same way, so the lock does not tell who has an account.
    for (let i = 0; i < 3; i++) await proxied.call('POST', '/api/auth/login', { headers: from('198.51.100.8'), body: { username: 'nobody-here', password: 'x-wrong-value' } });
    assert.equal((await proxied.call('POST', '/api/auth/login', { headers: from('203.0.113.10'), body: { username: 'nobody-here', password: 'x-wrong-value' } })).body.code, 'bad_credentials');

    // On MCEN three failures lock the account, wherever they came from (AC-7). The profile is set on this server's
    // config for the check alone: an MCEN start also needs the consent banner, the enterprise relay and the rest.
    const profile = proxied.ctx.config.deployment.profile;
    (proxied.ctx.config.deployment as { profile: string }).profile = 'mcen';
    try {
      await proxied.register('ortiz');
      const tryIt = (ip: string, password = 'wrong-password-value') => proxied.call('POST', '/api/auth/login', { headers: from(ip), body: { username: 'ortiz', password } });
      await tryIt('198.51.100.1'); await tryIt('198.51.100.2');
      assert.equal((await tryIt('198.51.100.3')).body.code, 'account_locked');
      assert.equal((await tryIt('203.0.113.4', PASSWORD)).status, 429, 'locked for every address');
    } finally { (proxied.ctx.config.deployment as { profile: string }).profile = profile; }
  } finally { await proxied.close(); }
});

test('wrong passwords from changing addresses are answered the same whether or not the name has an account', async () => {
  const proxied = await startApp({ TRUST_PROXY: '1' });
  try {
    await proxied.setupOperator();
    await proxied.register('reyes');
    /** Sixteen wrong passwords, each from an address of its own: past the account's own lock at fifteen. */
    const answers = async (username: string, net: string) => {
      const out: Array<[number, string, string]> = [];
      for (let i = 1; i <= 16; i += 1) {
        const r = await proxied.call('POST', '/api/auth/login', { headers: { 'x-forwarded-for': `${net}.${i}` }, body: { username, password: 'wrong-password-value' } });
        out.push([r.status, r.body.code, String(r.body.error).replace(/after \d\d:\d\d \S+?\./, 'after <time>.')]);
      }
      return out;
    };
    const real = await answers('reyes', '192.0.2');
    const made = await answers('no-account-has-this', '198.51.100');
    assert.deepEqual(made, real);
    assert.deepEqual(real.map(([status, code]) => `${status} ${code}`), [...Array<string>(14).fill('401 bad_credentials'), '429 account_locked', '429 account_locked']);

    // Sent all at once, some are still being checked when the lock falls. They do not lift it, for either kind of name.
    await proxied.register('ortiz');
    for (const username of ['ortiz', 'nor-has-this-one']) {
      const send = (ip: string) => proxied.call('POST', '/api/auth/login', { headers: { 'x-forwarded-for': ip }, body: { username, password: 'wrong-password-value' } });
      await Promise.all(Array.from({ length: 18 }, (_, i) => send(`203.0.113.${i + 1}`)));
      assert.equal((await send('203.0.113.100')).body.code, 'account_locked', username);
    }
    // Nor does one from the same address lift that address's own lock.
    await proxied.register('silva');
    for (const [username, ip] of [['silva', '198.51.100.201'], ['nor-this-one', '198.51.100.202']]) {
      const send = () => proxied.call('POST', '/api/auth/login', { headers: { 'x-forwarded-for': ip }, body: { username, password: 'wrong-password-value' } });
      await Promise.all(Array.from({ length: 4 }, send));
      assert.equal((await send()).body.code, 'account_locked', `${username}, from the address that guessed`);
    }
  } finally { await proxied.close(); }
});

test('a temporary password from support signs in at once, from the address whose wrong guesses locked it too', async () => {
  const own = await startApp();
  try {
    const op = await own.setupOperator();
    const marine = await own.register('reyes');
    let code = '';
    for (let i = 0; i < 3; i += 1) code = (await own.login('reyes', 'wrong-password-value')).body.code;
    assert.equal(code, 'account_locked');
    const issued = await own.call('POST', `/api/platform/accounts/${marine.id}/temporary-password`, { token: op.token, body: {} });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    const signed = await own.login('reyes', issued.body.password);
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.mustChangePassword, true);
  } finally { await own.close(); }
});

test('unauthenticated and CSRF-missing requests are rejected', async () => {
  assert.equal((await app.call('GET', '/api/me')).status, 401);
  const res = await fetch(`${app.base}/api/records/activities`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'vantage_session=fake' }, body: '{}' });
  assert.equal(res.status, 401);
});

test('cookie sessions require the client header for writes', async () => {
  const login = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'bolger', password: PASSWORD }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const noHeader = await fetch(`${app.base}/api/records/activities`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ title: 'x' }) });
  assert.equal(noHeader.status, 403);
  const withHeader = await fetch(`${app.base}/api/records/activities`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-vantage-client': '1' }, body: JSON.stringify({ title: 'x' }) });
  assert.equal(withHeader.status, 201);
  const logout = await fetch(`${app.base}/api/auth/logout`, { method: 'POST', headers: { cookie, 'x-vantage-client': '1' } });
  assert.equal(logout.status, 200);
  assert.equal((await fetch(`${app.base}/api/me`, { headers: { cookie } })).status, 401);
});

test('a write from another site is refused even with the client header, and one from this site or a script is not', async () => {
  const login = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'bolger', password: PASSWORD }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  let n = 0;
  // Each entry its own title, so none is refused as a repeat of the one before.
  const write = (extra: Record<string, string>) => fetch(`${app.base}/api/records/activities`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-vantage-client': '1', ...extra }, body: JSON.stringify({ title: `Checked where change ${++n} came from` }) });
  for (const [why, extra] of [
    ['a browser that says another site sent it', { 'sec-fetch-site': 'cross-site' }],
    ['an older browser whose Origin is another host', { origin: 'https://evil.example' }],
    ['an Origin of null, a sandboxed page', { origin: 'null' }],
  ] as const) {
    const res = await write(extra);
    assert.equal(res.status, 403, why);
    assert.equal(((await res.json()) as { code: string }).code, 'csrf', why);
  }
  const host = new URL(app.base).host;
  for (const [why, extra] of [
    ['this site, as a browser says', { 'sec-fetch-site': 'same-origin' }],
    ['this host, as an older browser says', { origin: `http://${host}` }],
    ['a script that says neither', {}],
  ] as const) assert.equal((await write(extra)).status, 201, why);
  // A read is not a change, wherever it comes from.
  assert.equal((await fetch(`${app.base}/api/me`, { headers: { cookie, 'sec-fetch-site': 'cross-site' } })).status, 200);
  await fetch(`${app.base}/api/auth/logout`, { method: 'POST', headers: { cookie, 'x-vantage-client': '1' } });
});

const signInCookies = async () => {
  const res = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'bolger', password: PASSWORD }) });
  assert.equal(res.status, 200);
  return Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(';')[0].split('=') as [string, string]));
};
const signOutCookies = (c: Record<string, string>) => fetch(`${app.base}/api/auth/logout`, { method: 'POST', headers: { cookie: `vantage_session=${c.vantage_session}`, 'x-vantage-client': '1' } });

test('each sign-in writes a signed-in marker of its own, which does not give away its session token', async () => {
  const first = await signInCookies();
  const second = await signInCookies();
  assert.match(first.vantage_signed_in, /^[0-9a-f]{16}$/);
  assert.notEqual(first.vantage_signed_in, second.vantage_signed_in, 'a page tells a 401 for a replaced session by the marker it was sent with');
  assert.ok(!first.vantage_session.includes(first.vantage_signed_in));
  for (const c of [first, second]) await signOutCookies(c);
});

test('a document served to a live session restores a signed-in marker a page cleared', { skip: !existsSync(join(PROJECT_ROOT, 'dist/index.html')) && 'needs npm run build' }, async () => {
  const live = await signInCookies();
  const markerOf = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith('vantage_signed_in='))?.split(';')[0].slice('vantage_signed_in='.length);
  const doc = (cookie: string) => fetch(`${app.base}/work/queue`, { headers: { cookie } });
  assert.equal(markerOf(await doc(`vantage_session=${live.vantage_session}`)), live.vantage_signed_in);
  assert.equal(markerOf(await doc(`vantage_session=${live.vantage_session}; vantage_signed_in=1`)), live.vantage_signed_in, 'a marker from before is replaced');
  assert.equal(markerOf(await doc(`vantage_session=${live.vantage_session}; vantage_signed_in=${live.vantage_signed_in}`)), undefined, 'a right marker is left alone');
  await signOutCookies(live);
  assert.equal(markerOf(await doc(`vantage_session=${live.vantage_session}`)), undefined, 'an ended session gets none');

  // A session that idled out still has its row until a request ends it; a page load gives it no marker either and ends
  // it, without touching it. Its cookie is left alone: a newer sign-in's may have replaced it (the next test).
  const idle = await signInCookies();
  app.ctx.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), sessionDigest(idle.vantage_session));
  const res = await doc(`vantage_session=${idle.vantage_session}`);
  assert.equal(markerOf(res), undefined, 'an idled-out session gets no marker');
  assert.ok(!res.headers.getSetCookie().some((c) => c.startsWith('vantage_session=')), 'its cookie is left alone');
  assert.equal(app.ctx.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionDigest(idle.vantage_session)), undefined, 'and the session is over');
});

/** A browser's jar, as far as these cookies go: each answer's Set-Cookie applies in the order answers arrive, and a clear (empty or 1970) deletes by name, whatever value is held. */
const applyCookies = (jar: Map<string, string>, res: Response) => {
  for (const line of res.headers.getSetCookie()) {
    const [pair, ...attrs] = line.split(';');
    const name = pair.slice(0, pair.indexOf('='));
    const value = pair.slice(pair.indexOf('=') + 1);
    if (!value || attrs.some((a) => /^\s*(expires=thu, 01 jan 1970|max-age=0)/i.test(a))) jar.delete(name);
    else jar.set(name, value);
  }
};
const jarHeader = (jar: Map<string, string>) => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

test('a page load sent under an ended session and answered after a newer sign-in leaves that sign-in in place', { skip: !existsSync(join(PROJECT_ROOT, 'dist/index.html')) && 'needs npm run build' }, async () => {
  const jar = new Map<string, string>();
  const post = (path: string, body: object) => fetch(`${app.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vantage-client': '1' }, body: JSON.stringify(body) });
  const me = () => fetch(`${app.base}/api/me`, { headers: { cookie: jarHeader(jar) } });
  const reg = await post('/api/auth/register', { username: 'racer', password: PASSWORD, first_name: 'Race', last_name: 'Marine' });
  assert.equal(reg.status, 200, await reg.clone().text());
  applyCookies(jar, reg);
  // A role grant ends the person's sessions (routes/org.ts, ADR-0035). The open page's next request is a 401, and it
  // clears the marker it can reach (src/lib/api.ts); the session cookie is httpOnly and stays.
  invalidateUserSessions(app.ctx, ((await (await me()).json()) as { user: { id: string } }).user.id);
  assert.equal((await me()).status, 401);
  jar.delete('vantage_signed_in');
  // A page load leaves now with these cookies (the service worker fetching '/', a reload in another tab)...
  const stale = jarHeader(jar);
  // ...the person signs in again and the new session's cookies land...
  const login = await post('/api/auth/login', { username: 'racer', password: PASSWORD });
  assert.equal(login.status, 200);
  applyCookies(jar, login);
  const fresh = jar.get('vantage_session');
  // ...and the page load is answered after that, so its Set-Cookie lands last.
  const page = await fetch(`${app.base}/`, { headers: { cookie: stale } });
  applyCookies(jar, page);
  assert.equal(jar.get('vantage_session'), fresh, 'the new sign-in keeps its cookie');
  assert.equal((await me()).status, 200, 'and the person is still signed in');
  // The dead cookie that page load carried counted for nothing: a signed-out visitor to the shared host gets the public page.
  assert.match(await page.text(), /"@type":\s*"WebSite"/);
});

test('self-registration creates an unattached account and can be disabled', async () => {
  const u = await app.register('rivera');
  const me = await app.call('GET', '/api/me', { token: u.token });
  assert.equal(me.body.unitIds.length, 0);
  assert.equal(me.body.canLead, false);
  // The names Vantage gives accounts made from a card are not a person's to choose.
  const kept = await app.call('POST', '/api/auth/register', { body: { username: 'EDIPI-1234567890', password: PASSWORD, first_name: 'Z', last_name: 'Z' } });
  assert.equal(kept.status, 400);
  assert.equal(kept.body.fieldErrors.username, 'That form is kept for accounts made from a card. Choose another.');
  app.ctx.runtime.selfRegistration = false;
  assert.equal((await app.call('POST', '/api/auth/register', { body: { username: 'zed', password: PASSWORD, first_name: 'Z', last_name: 'Z' } })).status, 404);
  app.ctx.runtime.selfRegistration = true;
});

test('password change, sudo, and session revocation', async () => {
  const u = await app.register('kim');
  const second = await app.login('kim');
  const bad = await app.call('POST', '/api/me/password', { token: u.token, body: { current_password: 'nope', new_password: 'different-strong-passphrase-42' } });
  assert.equal(bad.status, 403);
  const ok = await app.call('POST', '/api/me/password', { token: u.token, body: { current_password: PASSWORD, new_password: 'different-strong-passphrase-42' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.otherSessionsRevoked, 1);
  assert.equal((await app.call('GET', '/api/me', { token: second.body.token })).status, 401);
  assert.equal((await app.login('kim')).status, 401);
  assert.equal((await app.login('kim', 'different-strong-passphrase-42')).status, 200);
  const sessions = await app.call('GET', '/api/me/sessions', { token: u.token });
  assert.ok(sessions.body.sessions.find((s: any) => s.current));
});

test('TOTP enrollment gates login and recovery codes work once', async () => {
  const u = await app.register('totp');
  const sudo = await app.call('POST', '/api/auth/sudo', { token: u.token, body: { password: PASSWORD } });
  assert.equal(sudo.status, 200);
  const start = await app.call('POST', '/api/me/mfa/totp/start', { token: u.token });
  assert.equal(start.status, 200);
  assert.ok(start.body.qr.startsWith('data:image/png'));
  const wrong = await app.call('POST', '/api/me/mfa/totp/confirm', { token: u.token, body: { code: '000000' } });
  assert.ok(wrong.status === 400);
  const code = totpCode(start.body.secret, Math.floor(Date.now() / 30000));
  const confirm = await app.call('POST', '/api/me/mfa/totp/confirm', { token: u.token, body: { code } });
  assert.equal(confirm.status, 200);
  assert.equal(confirm.body.recoveryCodes.length, 8);
  // Someone copying the codes down counts them against the number they were told to expect.
  for (const file of ['src/pages/settings/Security.tsx', 'shared/manual/chapters/accessing.ts']) {
    assert.match(readFileSync(join(PROJECT_ROOT, file), 'utf8'), /\beight recovery codes\b/, file);
  }
  const login = await app.login('totp');
  assert.equal(login.status, 200);
  assert.equal(login.body.mfa, 'totp');
  assert.ok(!login.body.token);
  const badCode = await app.call('POST', '/api/auth/login/mfa', { body: { challenge: login.body.challenge, code: '123456' } });
  assert.equal(badCode.status, 401);
  const good = await app.call('POST', '/api/auth/login/mfa', { body: { challenge: login.body.challenge, code: totpCode(start.body.secret, Math.floor(Date.now() / 30000) + 1) } });
  assert.equal(good.status, 200);
  assert.ok(good.body.token);
  const login2 = await app.login('totp');
  const rc = confirm.body.recoveryCodes[0];
  assert.equal((await app.call('POST', '/api/auth/login/mfa', { body: { challenge: login2.body.challenge, code: rc } })).status, 200);
  const login3 = await app.login('totp');
  assert.equal((await app.call('POST', '/api/auth/login/mfa', { body: { challenge: login3.body.challenge, code: rc } })).status, 401);
  const sessions = await app.call('GET', '/api/me/sessions', { token: good.body.token });
  assert.ok(sessions.body.sessions.some((s: any) => s.method === 'password+totp'));
  const disable = await app.call('POST', '/api/me/mfa/totp/disable', { token: good.body.token });
  assert.equal(disable.status, 200);
  assert.ok((await app.login('totp')).body.token);
});

test('sudo-gated actions refuse stale sessions', async () => {
  const u = await app.register('stale');
  app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL').run();
  const res = await app.call('POST', '/api/me/mfa/totp/start', { token: u.token });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'sudo_required');
});

test('forgot password emails a single-use link and resets', async () => {
  const u = await app.register('forgetful', { email: 'forgetful@example.mil' });
  const before = app.ctx.mailer.outbox.length;
  const res = await app.call('POST', '/api/auth/forgot', { body: { identifier: 'Forgetful@Example.mil' } });
  assert.equal(res.status, 200);
  assert.equal(app.ctx.mailer.outbox.length, before + 1);
  const mail = app.ctx.mailer.outbox.at(-1)!;
  const token = decodeURIComponent(mail.text.match(/reset\?token=([^\s]+)/)![1]);
  assert.equal((await app.call('GET', `/api/auth/reset?token=${encodeURIComponent(token)}`)).body.valid, true);
  const unknown = await app.call('POST', '/api/auth/forgot', { body: { identifier: 'nobody@example.mil' } });
  assert.equal(unknown.status, 200);
  const reset = await app.call('POST', '/api/auth/reset', { body: { token, password: 'brand-new-passphrase-for-testing' } });
  assert.equal(reset.status, 200);
  assert.equal((await app.call('GET', '/api/me', { token: u.token })).status, 401);
  assert.equal((await app.call('POST', '/api/auth/reset', { body: { token, password: 'another-brand-new-passphrase-99' } })).status, 400);
  assert.equal((await app.login('forgetful', 'brand-new-passphrase-for-testing')).status, 200);
});

test('invitations create attached accounts with the intended role', async () => {
  const invite = await app.call('POST', '/api/org/units/G8/invites', { token: op.token, body: { email: 'newguy@example.mil', first_name: 'New', last_name: 'Guy', rank_id: 'LCpl', role_id: 'G8:nco', billet: 'Budget Analyst' } });
  assert.equal(invite.status, 201);
  assert.equal(invite.body.emailed, true);
  const token = decodeURIComponent(invite.body.url.split('token=')[1]);
  const peek = await app.call('GET', `/api/auth/invite?token=${encodeURIComponent(token)}`);
  assert.equal(peek.body.valid, true);
  assert.equal(peek.body.unit, 'G8');
  const list = await app.call('GET', '/api/org/units/G8/invites', { token: op.token });
  assert.equal(list.body.invites.length, 1);
  const accept = await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'newguy', password: PASSWORD, first_name: 'New', last_name: 'Guy', rank_id: 'LCpl' } });
  assert.equal(accept.status, 200);
  const me = await app.call('GET', '/api/me', { token: accept.body.token });
  assert.equal(me.body.primaryUnitId, 'G8');
  assert.equal(me.body.memberships[0].billet, 'Budget Analyst');
  assert.ok(me.body.roles.some((r: any) => r.id === 'G8:nco'));
  assert.equal(me.body.user.email, 'newguy@example.mil');
  assert.equal((await app.call('POST', '/api/auth/invite/accept', { body: { token, username: 'again', password: PASSWORD, first_name: 'A', last_name: 'B' } })).status, 400);
  const linkOnly = await app.call('POST', '/api/org/units/G8/invites', { token: op.token, body: {} });
  assert.equal(linkOnly.status, 201);
  assert.equal(linkOnly.body.emailed, false);
  assert.equal((await app.call('DELETE', `/api/org/invites/${linkOnly.body.id}`, { token: op.token })).status, 200);
});

test('non-leaders cannot invite; hierarchy caps the role', async () => {
  const u = await app.register('plain');
  assert.equal((await app.call('POST', '/api/org/units/G8/invites', { token: u.token, body: {} })).status, 403);
  assert.equal((await app.call('POST', '/api/org/units/G8/invites', { token: op.token, body: { role_id: 'G8:unit-leader' } })).status, 400);
});

test('maintenance mode blocks registration and non-owner requests but lets owners work', async () => {
  const m = await startApp();
  try {
    const op = await m.setupOperator();
    const user = await m.register('maint');
    await m.call('POST', '/api/auth/sudo', { token: op.token, body: { password: PASSWORD } });
    assert.equal((await m.call('POST', '/api/platform/maintenance', { token: op.token, body: { enabled: true, reason: 'Testing maintenance mode end to end.' } })).status, 200);
    assert.equal((await m.call('POST', '/api/auth/register', { body: { username: 'late', password: PASSWORD, first_name: 'L', last_name: 'M' } })).status, 503);
    assert.equal((await m.call('GET', '/api/records/activities', { token: user.token })).status, 503);
    assert.equal((await m.call('GET', '/api/me', { token: user.token })).status, 200);
    assert.equal((await m.login('maint')).status, 200);
    assert.equal((await m.call('GET', '/api/records/activities', { token: op.token })).status, 200);
    assert.equal((await m.call('POST', '/api/platform/maintenance', { token: op.token, body: { enabled: false } })).status, 200);
    assert.equal((await m.call('GET', '/api/records/activities', { token: user.token })).status, 200);
  } finally { await m.close(); }
});

test('a password reset on an MFA-enabled account still asks for the second factor', async () => {
  const m = await startApp();
  try {
    await m.setupOperator();
    const u = await m.register('resetmfa', { email: 'resetmfa@example.mil' });
    await m.call('POST', '/api/auth/sudo', { token: u.token, body: { password: PASSWORD } });
    const start = await m.call('POST', '/api/me/mfa/totp/start', { token: u.token });
    const code = totpCode(start.body.secret, Math.floor(Date.now() / 30000));
    assert.equal((await m.call('POST', '/api/me/mfa/totp/confirm', { token: u.token, body: { code } })).status, 200);
    assert.equal((await m.call('POST', '/api/auth/forgot', { body: { identifier: 'resetmfa' } })).status, 200);
    const mail = m.ctx.mailer.outbox.find((x) => x.kind === 'reset');
    assert.ok(mail, 'reset email sent');
    const token = decodeURIComponent(/token=([^\s&"]+)/.exec(mail!.text)![1]);
    const reset = await m.call('POST', '/api/auth/reset', { body: { token, password: 'meadow-copper-signal-harbor-8812' } });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.ok, false);
    assert.equal(reset.body.mfa, 'totp');
    const done = await m.call('POST', '/api/auth/login/mfa', { body: { challenge: reset.body.challenge, code: totpCode(start.body.secret, Math.floor(Date.now() / 30000) + 1) } });
    assert.equal(done.status, 200);
    assert.equal(done.body.ok, true);
  } finally { await m.close(); }
});

test('a pre-5.0 database file is set aside instead of being opened', async () => {
  const { mkdtempSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const Database = (await import('better-sqlite3')).default;
  const { openDatabase } = await import('../../server/db/index.ts');
  const dir = mkdtempSync(join(tmpdir(), 'vantage-legacy-'));
  const path = join(dir, 'vantage.db');
  const old = new Database(path);
  old.exec('CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, is_admin INTEGER); INSERT INTO users VALUES (\'u1\', \'legacy\', 1);');
  old.close();
  const db = openDatabase(path);
  const columns = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name);
  assert.ok(columns.includes('is_operator'));
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 0);
  db.close();
  assert.ok(readdirSync(dir).some((f) => f.startsWith('vantage.db.legacy-')));
});

test('passkey option requests count against the sign-in limiter and the challenge store stays bounded', async () => {
  const { passkeyChallengeCount, MAX_CHALLENGES, resetPasskeyChallenges } = await import('../../server/auth/passkeys.ts');
  resetPasskeyChallenges(app.ctx);
  let last = 200;
  for (let i = 0; i < 20 && last === 200; i++) last = (await app.call('POST', '/api/auth/passkey/options', { body: {} })).status;
  assert.equal(last, 429);
  assert.ok(passkeyChallengeCount(app.ctx) <= MAX_CHALLENGES);
  resetPasskeyChallenges(app.ctx);
  resetLimiters();
});

test('second-factor failures are counted per account, so a fresh challenge does not reset the limit', async () => {
  resetLimiters();
  const u = await app.register('lockme');
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: u.token, body: { password: PASSWORD } })).status, 200);
  const start = await app.call('POST', '/api/me/mfa/totp/start', { token: u.token });
  assert.equal(start.status, 200);
  assert.equal((await app.call('POST', '/api/me/mfa/totp/confirm', { token: u.token, body: { code: totpCode(start.body.secret, Math.floor(Date.now() / 30000)) } })).status, 200);
  let lastLogin = 0;
  for (let i = 0; i < 12; i++) {
    const login = await app.login('lockme');
    lastLogin = login.status;
    if (login.status !== 200) break;
    assert.equal(login.body.mfa, 'totp');
    const bad = await app.call('POST', '/api/auth/login/mfa', { body: { challenge: login.body.challenge, code: '000000' } });
    assert.ok(bad.status === 401 || bad.status === 429, `attempt ${i}: ${bad.status} ${JSON.stringify(bad.body)}`);
  }
  assert.equal(lastLogin, 429, 'replacement challenges should stop being issued once the account is locked');
  resetLimiters();
});

test('the profile endpoint cannot change an email address without the confirmation link when email is configured', async () => {
  const u = await app.register('mailer', { email: 'mailer@example.mil' });
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: u.token, body: { password: PASSWORD } })).status, 200);
  const direct = await app.call('PUT', '/api/me/profile', { token: u.token, body: { email: 'stolen@example.mil' } });
  assert.equal(direct.status, 400);
  assert.match(direct.body.error, /confirm/i);
  assert.equal((await app.call('GET', '/api/me', { token: u.token })).body.user.email, 'mailer@example.mil');
  const cleared = await app.call('PUT', '/api/me/profile', { token: u.token, body: { email: null } });
  assert.equal(cleared.status, 200);
  assert.equal((await app.call('GET', '/api/me', { token: u.token })).body.user.email, null);
});
