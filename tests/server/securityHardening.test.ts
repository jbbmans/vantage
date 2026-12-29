import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, enroll, PASSWORD, type TestApp } from './helpers.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';
import { totpCode } from '../../server/auth/totp.ts';
import { sanitizeEmailHtml } from '../../server/lib/sanitizeHtml.ts';
import { parseMaradminFeed } from '../../server/services/maradmins.ts';
import { resetLimiters } from '../../server/auth/limiter.ts';
import { scheduledJobs } from '../../server/app.ts';
import { healthReport } from '../../server/services/operations.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let sncoic: { token: string; id: string };
let marine: { token: string; id: string };
let outsider: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  sncoic = await app.register('sncoic', { rank_id: 'GySgt' });
  marine = await app.register('marine');
  outsider = await app.register('outsider');
  await enroll(app, op.token, 'G8', sncoic.id, 'sncoic');
  await enroll(app, op.token, 'G8', marine.id);
  sncoic.token = (await app.login('sncoic')).body.token;
  marine.token = (await app.login('marine')).body.token;
});
after(() => app.close());

test('a unit of your own does not let you enroll, look up or read a Marine you do not lead', async () => {
  const rogue = await app.call('POST', '/api/org/units', { token: outsider.token, body: { name: 'Rogue', short_name: 'ROGUE' } });
  assert.equal(rogue.status, 201, JSON.stringify(rogue.body));
  const token = (await app.login('outsider')).body.token;

  const found = await app.call('GET', '/api/org/directory?unit_id=ROGUE&q=mar', { token });
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.results, [], 'the directory only offers people the caller already leads');

  const enrolled = await app.call('POST', '/api/org/units/ROGUE/members', { token, body: { user_id: marine.id } });
  assert.equal(enrolled.status, 403);
  assert.equal(enrolled.body.code, 'invite_required');
  assert.equal((await app.call('GET', `/api/me/readiness/${marine.id}`, { token })).status, 403);
  assert.equal((await app.call('PUT', `/api/org/team/${marine.id}/profile`, { token, body: { first_name: 'Changed' } })).status, 403);
});

test('a leader may enroll the Marines they lead, but not the commander above them', async () => {
  // A cell inside their own command: enrolling there is enrolling inside one Unit Instance (ADR-0008).
  const side = await app.call('POST', '/api/org/units', { token: sncoic.token, body: { name: 'Side cell', short_name: 'SIDE', parent_id: 'G8' } });
  assert.equal(side.status, 201, JSON.stringify(side.body));
  const token = (await app.login('sncoic')).body.token;

  const lookup = await app.call('GET', '/api/org/directory?unit_id=SIDE&q=mar', { token });
  assert.deepEqual(lookup.body.results.map((r: { id: string }) => r.id), [marine.id]);
  assert.equal((await app.call('POST', '/api/org/units/SIDE/members', { token, body: { user_id: marine.id } })).status, 201);

  const commander = await app.call('POST', '/api/org/units/SIDE/members', { token, body: { user_id: op.id } });
  assert.equal(commander.status, 403);
  assert.equal(commander.body.code, 'invite_required');

  // A unit of their own at the top founds another Unit Instance, and leading someone here is no claim on them there:
  // that Marine joins it by invitation, as anyone outside an instance does.
  const own = await app.call('POST', '/api/org/units', { token, body: { name: 'Own cell', short_name: 'OWNCELL' } });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  const after = (await app.login('sncoic')).body.token;
  assert.deepEqual((await app.call('GET', '/api/org/directory?unit_id=OWNCELL&q=mar', { token: after })).body.results, []);
  const pulled = await app.call('POST', '/api/org/units/OWNCELL/members', { token: after, body: { user_id: marine.id } });
  assert.equal(pulled.status, 403);
  assert.equal(pulled.body.code, 'invite_required');
});

test('a role carrying permissions you do not hold cannot be granted, invited or put on a join code', async () => {
  const deputy = await app.call('POST', '/api/org/roles', { token: op.token, body: { unit_id: 'G8', name: 'Deputy', position: 10, permissions: PERMISSIONS.ADMINISTRATOR } });
  assert.equal(deputy.status, 201, JSON.stringify(deputy.body));
  const token = (await app.login('sncoic')).body.token;

  const self = await app.call('POST', `/api/org/team/${sncoic.id}/roles`, { token, body: { role_id: deputy.body.id, unit_id: 'G8' } });
  assert.equal(self.status, 403, 'granting yourself a lower role must not raise your own permissions');
  assert.equal(self.body.code, 'delegation');
  assert.equal((await app.call('POST', `/api/org/team/${marine.id}/roles`, { token, body: { role_id: deputy.body.id, unit_id: 'G8' } })).body.code, 'delegation');
  assert.equal((await app.call('POST', '/api/org/units/G8/invites', { token, body: { role_id: deputy.body.id } })).body.code, 'delegation');
  assert.equal((await app.call('POST', '/api/org/units/G8/join-codes', { token, body: { role_id: deputy.body.id } })).body.code, 'delegation');

  const nco = await app.call('POST', '/api/org/units/G8/join-codes', { token, body: { role_id: 'G8:nco' } });
  assert.equal(nco.status, 201, 'a role within your own permissions is still fine');
  const leader = await app.call('POST', '/api/org/units/G8/join-codes', { token: op.token, body: { role_id: 'G8:unit-leader' } });
  assert.equal(leader.status, 400, 'Unit Leader moves only by ownership transfer');
});

test('a manager cannot edit the membership of someone at or above them', async () => {
  const token = (await app.login('sncoic')).body.token;
  assert.equal((await app.call('PUT', `/api/org/units/G8/members/${op.id}`, { token, body: { billet: 'Clerk' } })).status, 403);
  assert.equal((await app.call('PUT', `/api/org/units/G8/members/${marine.id}`, { token, body: { billet: 'Clerk' } })).status, 200);
});

test('an authenticator code works once, and starting setup again leaves the old one in force', async () => {
  const u = await app.register('twofactor');
  const start = await app.call('POST', '/api/me/mfa/totp/start', { token: u.token });
  const step = Math.floor(Date.now() / 30000);
  assert.equal((await app.call('POST', '/api/me/mfa/totp/confirm', { token: u.token, body: { code: totpCode(start.body.secret, step) } })).status, 200);

  const first = await app.login('twofactor');
  const reused = await app.call('POST', '/api/auth/login/mfa', { body: { challenge: first.body.challenge, code: totpCode(start.body.secret, step) } });
  assert.equal(reused.status, 401, 'the code that confirmed setup is spent');
  const next = totpCode(start.body.secret, step + 1);
  assert.equal((await app.call('POST', '/api/auth/login/mfa', { body: { challenge: first.body.challenge, code: next } })).status, 200);
  const second = await app.login('twofactor');
  assert.equal((await app.call('POST', '/api/auth/login/mfa', { body: { challenge: second.body.challenge, code: next } })).status, 401, 'a code cannot be replayed');

  const fresh = (await app.call('POST', '/api/auth/login/mfa', { body: { challenge: second.body.challenge, code: totpCode(start.body.secret, step - 1) } }));
  assert.equal(fresh.status, 401, 'an older step than the last one used is refused too');

  const again = await app.call('POST', '/api/me/mfa/totp/start', { token: u.token });
  assert.equal(again.status, 200);
  assert.equal((await app.login('twofactor')).body.mfa, 'totp', 'abandoning a new setup does not switch two-factor off');
  const me = await app.call('GET', '/api/me', { token: u.token });
  assert.equal(me.body.user.totp_pending, undefined);
  assert.equal(me.body.user.totp_last_step, undefined);
});

test('guessing the current password on the change-password form, or a step-up, locks the account like sign-in does', async () => {
  resetLimiters();
  const u = await app.register('guesser');
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await app.call('POST', '/api/me/password', { token: u.token, body: { current_password: `wrong-${i}`, new_password: `${PASSWORD}!x` } })).status, 403);
  }
  assert.equal((await app.call('POST', '/api/auth/sudo', { token: u.token, body: { password: 'wrong-again' } })).status, 429, 'a step-up failure counts toward the same lock');
  const blocked = await app.call('POST', '/api/me/password', { token: u.token, body: { current_password: PASSWORD, new_password: `${PASSWORD}!x` } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'account_locked');
  assert.equal((await app.login('guesser')).status, 429, 'and sign-in is locked too');
  resetLimiters();
});

test('reset emails to one account are capped however many connections ask', async () => {
  resetLimiters();
  const before = app.ctx.mailer.outbox.filter((m) => m.kind === 'reset').length;
  for (let i = 0; i < 6; i += 1) {
    const r = await app.call('POST', '/api/auth/forgot', { body: { identifier: 'bolger' } });
    assert.equal(r.status, 200, 'the response never reveals the cap');
  }
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(app.ctx.mailer.outbox.filter((m) => m.kind === 'reset').length - before, 3);
  resetLimiters();
});

test('evidence links accept web and mail addresses only, however the scheme is disguised', async () => {
  const token = (await app.login('marine')).body.token;
  for (const url of ['\u0001javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd']) {
    const r = await app.call('POST', '/api/records/activities', { token, body: { title: `Link ${url.length}`, date: '2026-09-01', evidence_links: [{ label: 'x', url }] } });
    assert.equal(r.status, 400, `accepted ${JSON.stringify(url)}`);
  }
  const ok = await app.call('POST', '/api/records/activities', { token, body: { title: 'Good link', date: '2026-09-01', evidence_links: [{ label: 'x', url: 'https://www.marines.mil/' }] } });
  assert.equal(ok.status, 201);
});

test('a help request goes only to a unit the requester belongs to', async () => {
  const token = (await app.login('outsider')).body.token;
  const r = await app.call('POST', '/api/support/tickets', { token, body: { subject: 'Hi', body: 'Help', unit_id: 'G8' } });
  assert.equal(r.status, 400);
  assert.equal((await app.call('POST', '/api/support/tickets', { token, body: { subject: 'Hi', body: 'Help' } })).status, 201);
});

test('the browser may talk only to this server, every console included: the AI gateway takes no calls from a page', async () => {
  const connectOf = (r: { headers: Headers }) => /connect-src ([^;]*);/.exec(r.headers.get('content-security-policy') || '')?.[1].trim().split(/\s+/);
  assert.deepEqual(connectOf(await app.call('GET', '/api/health')), ["'self'"]);
  const admin = await fetch(`${app.base}/admin`, { redirect: 'manual' });
  if (admin.status === 200) assert.deepEqual(connectOf(admin), ["'self'"], 'the Vantage Administrator console too');
});

test('the public health address says only that the service answers, and which client to load', async () => {
  const r = await app.call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ['client', 'ok']);
  assert.equal(r.headers.get('x-vantage-build'), null);
});

test('the run book names the fields the health address answers with, when email needs attention and how often the bin is purged', async () => {
  const guide = readFileSync(new URL('../../docs/operations.md', import.meta.url), 'utf8');
  const fields = /`GET \/api\/health` returns `\{ ([^}]+) \}`/.exec(guide)?.[1].split(', ').sort();
  assert.deepEqual(fields, Object.keys((await app.call('GET', '/api/health')).body).sort());

  // One failed message among several sent, and a provider chosen without its key: the console warns about both.
  const { db, config } = app.ctx;
  const log = db.prepare("INSERT INTO email_log (id, to_address, kind, subject, status, created_at) VALUES (?, 'marine@example.mil', 'reset', 'Reset', ?, ?)");
  const at = new Date().toISOString();
  const email = (over: Partial<typeof app.ctx>) => healthReport({ ...app.ctx, ...over }).checks.find((c) => c.id === 'email')?.status;
  for (const [id, status] of [['doc-1', 'sent'], ['doc-2', 'sent']]) log.run(id, status, at);
  assert.equal(email({ mailer: { ...app.ctx.mailer, enabled: true } }), 'ok', 'two sent and none failed');
  log.run('doc-3', 'failed', at);
  assert.equal(email({ mailer: { ...app.ctx.mailer, enabled: true } }), 'warn');
  assert.equal(email({ mailer: { ...app.ctx.mailer, enabled: false }, config: { ...config, email: { ...config.email, provider: 'resend' } } }), 'warn');
  db.prepare("DELETE FROM email_log WHERE id LIKE 'doc-%'").run();
  const row = /^\| Email in the last day \| ([^|]+) \|/m.exec(guide)?.[1] ?? '';
  assert.match(row, /any message failed/);
  assert.match(row, /a provider chosen without its key/);

  const purge = scheduledJobs(app.ctx).find((j) => j.name === 'recycle_bin');
  assert.equal(purge?.everyMs, 6 * 60 * 60_000);
  assert.match(/^- Deleted records sit in a recycle bin[^\n]*/m.exec(guide)?.[0] ?? '', /every six hours/);
});

test('someone reporting a vulnerability is not sent to the health address for a version it does not give', () => {
  const page = readFileSync(new URL('../../src/pages/public/TrustPages.tsx', import.meta.url), 'utf8');
  const policy = readFileSync(new URL('../../SECURITY.md', import.meta.url), 'utf8');
  for (const [name, text] of [['the Security page', page], ['SECURITY.md', policy]] as const) {
    assert.match(text, /Include the version/, `${name} asks for the version`);
    assert.doesNotMatch(text, /\/api\/health/, `${name} sends a reporter to an address that does not report the version`);
  }
});

test('the Security page gives the shorter idle limit to everyone who holds a Vantage staff role, with the number in force', () => {
  const page = readFileSync(new URL('../../src/pages/public/TrustPages.tsx', import.meta.url), 'utf8');
  const line = /\['Sessions', '([^']*)'\]/.exec(page)?.[1] ?? '';
  const { idleMinutes, operatorIdleMinutes } = app.ctx.config.sessions;
  assert.ok(line.includes(`after ${idleMinutes} idle minutes`), line);
  assert.ok(line.includes(`(${operatorIdleMinutes} for anyone who holds a Vantage staff role)`), line);
});

test('the operations guide gives the shorter idle limit to those who hold a Vantage staff role, not to everyone in a console', () => {
  const guide = readFileSync(new URL('../../docs/operations.md', import.meta.url), 'utf8');
  const line = guide.split('\n').find((l) => l.startsWith('- Sessions expire after')) ?? '';
  const { idleMinutes, operatorIdleMinutes } = app.ctx.config.sessions;
  assert.ok(line.includes(`after ${idleMinutes} minutes idle (${operatorIdleMinutes} for anyone who holds a Vantage staff role)`), line);
});

test('the MCEN first start looks for the profile in the log line, not at the health address that keeps it back', () => {
  const guide = readFileSync(new URL('../../docs/deploy-mcen.md', import.meta.url), 'utf8');
  const step = /## First start[^#]*?\n1\. ([\s\S]*?)\n2\. /.exec(guide)?.[1] ?? '';
  assert.match(step, /profile=mcen/, 'the step says what to look for');
  assert.doesNotMatch(step, /\/api\/health/, 'the step sends an installer to an address that does not report the profile');
  const start = readFileSync(new URL('../../server/index.ts', import.meta.url), 'utf8');
  assert.match(start, /profile=\$\{config\.deployment\.profile\} topology=\$\{config\.deployment\.topology\}/, 'the log line prints both');
});

test('email HTML cannot break out of an attribute', () => {
  const out = sanitizeEmailHtml(`<a href='https://x" style="position:fixed;inset:0' title='a"b'>go</a><img src='data:image/png;base64,AA" onerror="x' alt='q"r'>`).html;
  assert.doesNotMatch(out, /" style=/);
  assert.doesNotMatch(out, /" onerror=/);
  assert.match(out, /href="https:\/\/x&quot; style=&quot;/);
});

test('a MARADMIN whose link is not an https address is skipped', () => {
  const item = (link: string) => `<item><title>MARADMIN 123/26 TEST</title><link>${link}</link><description>MARADMIN 123/26</description><pubDate>Mon, 01 Sep 2026 00:00:00 GMT</pubDate></item>`;
  assert.equal(parseMaradminFeed(`<rss>${item('javascript:alert(1)')}</rss>`).length, 0);
  assert.equal(parseMaradminFeed(`<rss>${item('https://www.marines.mil/News/Messages/')}</rss>`).length, 1);
});

test('the demo guard cannot be sidestepped with capitals or a trailing slash', async () => {
  const demo = await startApp({ VANTAGE_ACCESS_MODE: 'demo' });
  try {
    const start = await demo.call('POST', '/api/demo/start', { headers: { 'x-vantage-client': '1' } });
    const token = start.body.token as string;
    for (const [method, path] of [['GET', '/api/ADMIN/overview'], ['GET', '/api/org/Directory?unit_id=x&q=ab'], ['POST', '/api/org/units/'], ['POST', '/api/Me/password']] as const) {
      const r = await demo.call(method, path, { token, body: method === 'POST' ? {} : undefined });
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.equal(r.body.code, 'demo_mode', `${method} ${path}`);
    }
  } finally { await demo.close(); }
});
