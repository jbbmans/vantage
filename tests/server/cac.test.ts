import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { startApp, PASSWORD, WHOLE_EDIPI } from './helpers.ts';
import { identityFromPem } from '../../server/auth/cac.ts';
import type { CacError } from '../../server/auth/cac.ts';
import type { CacConfig } from '../../server/config.ts';

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8');
const USER = fixture('cac-user.pem');        // CN AVERY.JORDAN.Q.1234567890, SAN 1234567890@mil (synthetic)
const OTHER = fixture('other.pem');          // CN RIVERA.ANA.9998887770
const EXPIRED = fixture('expired.pem');
const MISMATCH = fixture('mismatch.pem');    // CN says …1234567890, SAN says 1111111111

const SECRET = 'proxy-secret-proxy-secret-proxy-secret';
const base: CacConfig = {
  mode: 'proxy', exclusive: false, caBundlePath: '', certHeader: 'x-client-cert',
  verifyHeader: 'x-client-verify', verifySuccessValue: 'SUCCESS',
  proxySecretHeader: 'x-cac-proxy-secret', proxySecret: SECRET, requirePolicyOids: [], autoProvisionFromRoster: false, crlDir: '', revocation: 'crl',
};
const proxyEnv = {
  CAC_MODE: 'proxy', CAC_PROXY_SECRET: SECRET,
};
const asProxy = (pem: string, extra: Record<string, string> = {}) => ({
  'x-client-cert': encodeURIComponent(pem), 'x-client-verify': 'SUCCESS', 'x-cac-proxy-secret': SECRET, ...extra,
});

test('a DoD certificate yields its EDIPI, and the identity never comes from the name', () => {
  const id = identityFromPem(USER, base);
  assert.equal(id.edipi, '1234567890');
  assert.equal(id.commonName, 'AVERY.JORDAN.Q.1234567890');
  assert.ok(id.policies.includes('2.16.840.1.101.3.2.1.3.13'), 'policy OIDs are read from the DER');
});

test('a certificate a proxy wrote on one line reads the same with spaces around its breaks, and a run of spaces costs only its length', () => {
  const oneLine = USER.trim().split('\n').join(' \\n  ');
  assert.equal(identityFromPem(oneLine, base).edipi, '1234567890');
  const started = performance.now();
  assert.throws(() => identityFromPem(`x${' '.repeat(50_000)}x`, base));
  assert.ok(performance.now() - started < 500, `took ${Math.round(performance.now() - started)} ms`);
});

test('a certificate whose CN and SAN name different people is refused', () => {
  assert.throws(() => identityFromPem(MISMATCH, base), (e: CacError) => e.code === 'cac_ambiguous');
});

test('an expired certificate is refused even when the gateway accepted it', () => {
  assert.throws(() => identityFromPem(EXPIRED, base), (e: CacError) => e.code === 'cac_expired');
});

test('a policy requirement fails closed when the certificate does not assert it', () => {
  assert.doesNotThrow(() => identityFromPem(USER, { ...base, requirePolicyOids: ['2.16.840.1.101.3.2.1.3.13'] }));
  assert.throws(() => identityFromPem(USER, { ...base, requirePolicyOids: ['1.2.3.4.5'] }), (e: CacError) => e.code === 'cac_policy');
  assert.throws(() => identityFromPem(OTHER, { ...base, requirePolicyOids: ['2.16.840.1.101.3.2.1.3.13'] }), (e: CacError) => e.code === 'cac_policy');
});

test('only a sign-in certificate signs in, and an EDIPI is read from the UPN, never from an email address', () => {
  const signing = fixture('cac-email.pem');   // email protection only (synthetic)
  assert.throws(() => identityFromPem(signing, base), (e: CacError) => e.code === 'cac_wrong_certificate');
  const mail = fixture('cac-rfc822.pem');     // client auth, SAN email:1234567890@mail.mil, no EDIPI in the CN (synthetic)
  assert.throws(() => identityFromPem(mail, base), (e: CacError) => e.code === 'cac_no_edipi');
  assert.equal(identityFromPem(USER, base).edipi, '1234567890', 'the authentication certificate still signs in');
});

test('a forged certificate header without the proxy secret does not sign anyone in', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);

    // Everything a real proxy would send, except the shared secret.
    const forged = await app.call('POST', '/api/auth/cac', {
      headers: { 'x-client-cert': encodeURIComponent(USER), 'x-client-verify': 'SUCCESS' },
    });
    assert.equal(forged.status, 401);
    assert.equal(forged.body.code, 'cac_no_certificate', 'a request that fails the secret check looks like no card at all');
    const recorded = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'cac_rejected' ORDER BY rowid DESC LIMIT 1").get() as { detail: string } | undefined;
    assert.equal(recorded?.detail, 'cac_header_without_gateway_secret', 'but it is recorded, since only a forged request looks like this');

    const wrongSecret = await app.call('POST', '/api/auth/cac', {
      headers: asProxy(USER, { 'x-cac-proxy-secret': 'not-the-secret-not-the-secret-xxxx' }),
    });
    assert.equal(wrongSecret.status, 401);
    assert.equal(wrongSecret.body.code, 'cac_no_certificate');
  } finally { await app.close(); }
});

test('proxy mode refuses to start without a long shared secret', async () => {
  await assert.rejects(() => startApp({ CAC_MODE: 'proxy' }), /CAC_PROXY_SECRET/);
  await assert.rejects(() => startApp({ CAC_MODE: 'proxy', CAC_PROXY_SECRET: 'short' }), /at least 32/);
});

test('a certificate the gateway did not verify is refused', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);
    const res = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER, { 'x-client-verify': 'FAILED' }) });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'cac_untrusted');

    const missing = await app.call('POST', '/api/auth/cac', {
      headers: { 'x-client-cert': encodeURIComponent(USER), 'x-cac-proxy-secret': SECRET },
    });
    assert.equal(missing.status, 401, 'no verdict header at all is also refused');
    assert.equal(missing.body.code, 'cac_untrusted');
  } finally { await app.close(); }
});

test('a linked card signs in, and an unlinked one does not', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    const unlinked = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(unlinked.status, 401);
    assert.equal(unlinked.body.code, 'cac_unlinked');

    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);
    const ok = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);

    const me = await app.call('GET', '/api/me', { token: ok.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.id, op.id, 'the session belongs to the account holding that EDIPI');
  } finally { await app.close(); }
});

test('a card belonging to nobody on this instance cannot borrow another account', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);
    // A valid certificate, correctly proxied, for an EDIPI no account carries.
    const res = await app.call('POST', '/api/auth/cac', { headers: asProxy(OTHER) });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'cac_unlinked');
  } finally { await app.close(); }
});

test('a deactivated account cannot sign in with its card', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890', active = 0 WHERE id = ?").run(op.id);
    const res = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'cac_inactive');
  } finally { await app.close(); }
});

test('a card counts as both factors, so an account with TOTP is not challenged again', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890', totp_enabled = 1, totp_secret = 'x' WHERE id = ?").run(op.id);
    const res = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true, 'no second-factor challenge is issued');
  } finally { await app.close(); }
});

test('auto-provisioning creates an account only for someone the roster lists', async () => {
  const app = await startApp({ ...proxyEnv, CAC_AUTO_PROVISION: 'true' });
  try {
    await app.setupOperator();
    const at = new Date().toISOString();
    app.ctx.db.prepare(`INSERT INTO personnel_roster (org_id, edipi, last_name, first_name, rank_id, status, source, row_hash, synced_at, created_at, updated_at)
                        VALUES ('G8','1234567890','Bolger','Evan','Cpl','active','MCTFS','h',?,?,?)`).run(at, at, at);

    const ok = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(ok.status, 200, 'on the roster: provisioned and signed in');
    const seated = app.ctx.db.prepare("SELECT um.unit_id FROM unit_members um JOIN users u ON u.id = um.user_id WHERE u.edipi = '1234567890'").all() as Array<{ unit_id: string }>;
    assert.deepEqual(seated.map((m) => m.unit_id), ['G8'], 'the organization whose roster lists them is the one they join');

    const off = await app.call('POST', '/api/auth/cac', { headers: asProxy(OTHER) });
    assert.equal(off.status, 401);
    assert.equal(off.body.code, 'cac_not_on_roster');
  } finally { await app.close(); }
});

test('a card whose account name somebody else holds is refused in words, on the trail, and nothing is half made', async () => {
  const app = await startApp({ ...proxyEnv, CAC_AUTO_PROVISION: 'true' });
  try {
    const op = await app.setupOperator();
    const at = new Date().toISOString();
    app.ctx.db.prepare(`INSERT INTO personnel_roster (org_id, edipi, last_name, first_name, rank_id, status, source, row_hash, synced_at, created_at, updated_at)
                        VALUES ('G8','1234567890','Bolger','Evan','Cpl','active','MCTFS','h',?,?,?)`).run(at, at, at);
    // As an account brought in from a list could be named: the name, without the EDIPI.
    app.ctx.db.prepare("UPDATE users SET username = 'edipi-1234567890' WHERE id = ?").run(op.id);

    const taken = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(taken.status, 401);
    assert.equal(taken.body.code, 'cac_conflict');
    assert.match(taken.body.error, /one with the same name already exists\. Ask your administrator\./);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 1);
    const trail = app.ctx.db.prepare("SELECT action, detail FROM audit_log WHERE action LIKE 'cac_%' OR action = 'personnel_provisioned'").all();
    assert.deepEqual(trail, [{ action: 'cac_rejected', detail: 'cac_conflict edipi=••••••7890' }]);
  } finally { await app.close(); }
});

test('an account a card would open is not kept when its entry on the trail cannot be written', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = await startApp({ ...proxyEnv, CAC_AUTO_PROVISION: 'true' });
  try {
    await app.setupOperator();
    const { db } = app.ctx;
    const at = new Date().toISOString();
    db.prepare(`INSERT INTO personnel_roster (org_id, edipi, last_name, first_name, rank_id, status, source, row_hash, synced_at, created_at, updated_at)
                VALUES ('G8','1234567890','Bolger','Evan','Cpl','active','MCTFS','h',?,?,?)`).run(at, at, at);
    const kept = () => ({
      accounts: (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n,
      seats: (db.prepare('SELECT COUNT(*) AS n FROM unit_members').get() as { n: number }).n,
    });
    const before = kept();
    db.exec("CREATE TEMP TRIGGER refuse_entry BEFORE INSERT ON audit_log WHEN NEW.action = 'cac_provisioned' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
    assert.equal((await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) })).status, 500);
    assert.deepEqual(kept(), before, 'neither the account nor its seat');
    db.exec('DROP TRIGGER refuse_entry');
    assert.equal((await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) })).status, 200, 'and the card opens it once the entry can be written');
    assert.deepEqual(kept(), { accounts: before.accounts + 1, seats: before.seats + 1 });
  } finally { await app.close(); }
});

test('an instance that requires cards refuses passwords and self-registration', async () => {
  const app = await startApp({ ...proxyEnv, CAC_EXCLUSIVE: 'true' });
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);

    const pw = await app.call('POST', '/api/auth/login', { body: { username: 'operator', password: PASSWORD } });
    assert.equal(pw.status, 403);
    assert.equal(pw.body.code, 'cac_required');

    const reg = await app.call('POST', '/api/auth/register', { body: { username: 'newbie', password: PASSWORD, first_name: 'New', last_name: 'Marine', rank_id: 'LCpl' } });
    assert.equal(reg.status, 403);

    const card = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(card.status, 200, 'the card still works');
  } finally { await app.close(); }
});

test('certificate sign-in is absent unless the instance turns it on', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const res = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(res.status, 404, 'the route reports it is not enabled rather than half-working');
    const setup = await app.call('GET', '/api/auth/setup');
    assert.equal(setup.body.cac.enabled, false);
  } finally { await app.close(); }
});

test('the check for a whole EDIPI finds ten digits on their own, and not a run inside a build id or a record’s id', () => {
  for (const text of ['1234567890', 'edipi=1234567890', 'card 9876543210 noted', 'CN AVERY.JORDAN.Q.1234567890', '1234567890@mil']) assert.match(text, WHOLE_EDIPI);
  // The build id is the one main's server tests failed on; the record id is of the same shape as any other.
  for (const text of ['5.0.0 build 1a1b414543096812', 'user 3f2a9c1e-7b4d-4e2a-9c1b-1234567890ab', '12345678901', 'edipi=••••••7890']) assert.doesNotMatch(text, WHOLE_EDIPI);
});

test('every certificate decision is on the audit trail', async () => {
  const app = await startApp(proxyEnv);
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);
    await app.call('POST', '/api/auth/cac', { headers: asProxy(OTHER) });   // rejected
    await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });    // accepted

    const actions = (app.ctx.db.prepare('SELECT action, detail FROM audit_log ORDER BY seq DESC LIMIT 10').all() as Array<{ action: string; detail: string | null }>);
    assert.ok(actions.some((a) => a.action === 'cac_rejected'), 'a refusal is recorded');
    const verified = actions.find((a) => a.action === 'cac_verified');
    assert.ok(verified, 'an acceptance is recorded');
    assert.match(verified!.detail || '', /edipi=••••••7890/, 'the card is named as the screens show it');
    // Nothing in the trail reads as an EDIPI, and neither card's number is written out. A release's build id is hex
    // and may hold ten digits in a row; that is not one.
    for (const a of actions) {
      assert.doesNotMatch(a.detail || '', WHOLE_EDIPI, `no whole EDIPI in ${a.action}`);
      for (const edipi of ['1234567890', '9998887770']) assert.ok(!(a.detail || '').includes(edipi), `neither card's EDIPI in ${a.action}`);
    }
    assert.match(verified!.detail || '', /serial=/, 'the certificate serial is kept so a card can be traced');
  } finally { await app.close(); }
});

test('during maintenance a card still signs staff in and confirms it is them, but makes no new account', async () => {
  const app = await startApp({ ...proxyEnv, CAC_EXCLUSIVE: 'true', CAC_AUTO_PROVISION: 'true' });
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);
    const at = new Date().toISOString();
    app.ctx.db.prepare(`INSERT INTO personnel_roster (org_id, edipi, last_name, first_name, rank_id, status, source, row_hash, synced_at, created_at, updated_at)
                        VALUES ('G8','9998887770','Rivera','Ana','Sgt','active','MCTFS','h',?,?,?)`).run(at, at, at);
    app.ctx.runtime.maintenance = true;

    // Where only a card signs in, the card is the only way back in to end maintenance.
    const card = await app.call('POST', '/api/auth/cac', { headers: asProxy(USER) });
    assert.equal(card.status, 200, 'staff sign in with their card');
    const stepUp = await app.call('POST', '/api/auth/cac/step-up', { token: op.token, headers: asProxy(USER) });
    assert.equal(stepUp.status, 200, 'and confirm it is them with it');

    // A roster Marine with no account yet waits until maintenance ends, as registration does.
    const fresh = await app.call('POST', '/api/auth/cac', { headers: asProxy(OTHER) });
    assert.equal(fresh.status, 503);
    assert.equal(fresh.body.code, 'maintenance');
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE edipi = '9998887770'").get() as { n: number }).n, 0, 'no account was made');

    app.ctx.runtime.maintenance = false;
    assert.equal((await app.call('POST', '/api/auth/cac', { headers: asProxy(OTHER) })).status, 200, 'afterwards the roster provisions them as before');
  } finally { await app.close(); }
});
