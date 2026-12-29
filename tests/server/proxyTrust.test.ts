import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';
import { loadConfig } from '../../server/config.ts';
import { privateAddress, trustProxySetting } from '../../server/lib/http.ts';

// VANTAGE-SEC-003: a hop count trusts forwarding headers only from a proxy on a private or loopback address.

test('private, loopback, link-local and carrier-grade NAT addresses count as a host proxy; public ones do not', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.1.1', '100.64.0.9', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.7']) assert.ok(privateAddress(a), a);
  for (const a of ['8.8.8.8', '172.32.0.1', '203.0.113.9', '2001:db8::1', '::ffff:8.8.8.8', 'not-an-address']) assert.ok(!privateAddress(a), a);
});

test('a hop count trusts only private hops, and only as many as it names', () => {
  const trust = trustProxySetting(1) as (address: string, hop: number) => boolean;
  assert.equal(trust('10.0.0.2', 0), true, "the host's own proxy");
  assert.equal(trust('203.0.113.9', 0), false, 'a client reaching the port directly names nothing');
  assert.equal(trust('10.0.0.3', 1), false, 'one hop, not two');
  const two = trustProxySetting(2) as (address: string, hop: number) => boolean;
  assert.equal(two('10.0.0.3', 1), true);
});

test('other settings pass through as the operator wrote them', () => {
  assert.equal(trustProxySetting(false), false);
  assert.equal(trustProxySetting('198.51.100.0/24'), '198.51.100.0/24');
  assert.equal(trustProxySetting('loopback'), 'loopback');
});

test('a proxy written by name stops the start and names the setting; every form Express takes is still taken', () => {
  const read = (value: string) => loadConfig({ NODE_ENV: 'development', TRUST_PROXY: value }).trustProxy;
  // Express refuses these too, but only once the database has been opened and upgraded, and without naming the setting.
  for (const wrong of ['proxy.example.mil', '10.20.30.40, proxy.example.mil', '10.0.0.0/33', '10.0.0.1:8080', 'Loopback']) {
    assert.throws(() => read(wrong), (e: Error) => e.message.startsWith(`TRUST_PROXY=${wrong} `) && /IP address or subnet/.test(e.message), wrong);
  }
  for (const right of ['10.20.30.40', '10.0.0.0/8, 127.0.0.1', '10.0.0.0/255.0.0.0', '2001:db8::/32', '::ffff:10.0.0.7', 'loopback', 'loopback, linklocal,uniquelocal', '198.51.100.0/24']) {
    assert.equal(read(right), right);
    assert.equal(trustProxySetting(read(right)), right);
  }
  assert.deepEqual([read('true'), read('2'), read('0'), read('off')], [1, 2, false, false]);
});

test('behind a local proxy the forwarded address is still the one recorded', async () => {
  const app = await startApp({ TRUST_PROXY: '1' });
  try {
    await app.setupOperator();
    await app.call('POST', '/api/auth/login', { headers: { 'x-forwarded-for': '198.51.100.7' }, body: { username: 'nobody-here', password: 'wrong-password-xxxx' } });
    const row = app.ctx.db.prepare("SELECT ip FROM audit_log WHERE action LIKE 'login%' ORDER BY rowid DESC LIMIT 1").get() as { ip: string } | undefined;
    assert.equal(row?.ip, '198.51.100.7', 'the test client connects over loopback, which a hop count trusts');
  } finally { await app.close(); }
});
