import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { startApp } from './helpers.ts';
import { audit } from '../../server/services/audit.ts';
import { healthReport } from '../../server/services/operations.ts';
import { syslogLine, closeAuditSink, resumeAuditForwarding, auditForwardingStatus } from '../../server/services/auditSink.ts';

/** A syslog collector that reads RFC 6587 octet-counted frames. */
async function collector() {
  const lines: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        const space = buf.indexOf(' ');
        if (space < 0) break;
        const len = Number(buf.slice(0, space));
        const body = Buffer.from(buf.slice(space + 1), 'utf8');
        if (body.length < len) break;
        lines.push(body.subarray(0, len).toString('utf8'));
        buf = body.subarray(len).toString('utf8');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { lines, port: (server.address() as { port: number }).port, close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }) };
}

const until = async (ok: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
};

test('every audit record reaches a syslog collector with its chain hash, and a rolled-back record does not', async () => {
  const siem = await collector();
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: `tcp://127.0.0.1:${siem.port}` });
  try {
    await app.setupOperator();
    await until(() => siem.lines.some((l) => l.includes(' setup ') || l.includes('"action":"setup"')));
    assert.ok(siem.lines.length > 0, 'records arrive');
    const first = siem.lines[0];
    assert.match(first, /^<109>1 \d{4}-\d{2}-\d{2}T[^ ]+ \S+ vantage \d+ \S+ - \{/);
    const record = JSON.parse(first.slice(first.indexOf('{')));
    assert.equal(record.type, 'vantage.audit');
    const stored = app.ctx.db.prepare('SELECT entry_hash FROM audit_log WHERE id = ?').get(record.id) as { entry_hash: string };
    assert.equal(record.entry_hash, stored.entry_hash, 'the off-host copy carries the same hash as the chain');

    const before = siem.lines.length;
    try {
      app.ctx.db.transaction(() => {
        audit(app.ctx, { action: 'rolled_back_on_purpose', category: 'enterprise' });
        throw new Error('roll back');
      })();
    } catch { /* expected */ }
    audit(app.ctx, { action: 'kept_after_rollback', category: 'enterprise' });
    await until(() => siem.lines.some((l) => l.includes('kept_after_rollback')));
    const after = siem.lines.slice(before).join('\n');
    assert.match(after, /kept_after_rollback/);
    assert.doesNotMatch(after, /rolled_back_on_purpose/, 'a record that never reached the chain is never sent');

    const overview = await app.call('GET', '/api/platform/overview', { token: (await app.login('bolger')).body.token });
    assert.ok([200, 403].includes(overview.status));
  } finally {
    closeAuditSink(app.ctx);
    await app.close();
    await siem.close();
  }
});

test('a syslog line carries the action as its message id and never a control character', () => {
  const line = syslogLine({ id: 'a', at: '2026-10-02T12:00:00.000Z', action: 'login\nforged', actor_id: null, entity: null, entity_id: null, subject_id: null, unit_id: null, detail: 'x\ny', ip: null, prev_hash: null, entry_hash: 'h' }, 'vantage');
  assert.equal(line.split('\n').length, 1, 'one line, whatever the record holds');
  assert.match(line, / login_forged - /);
});

test('an address that is not udp, tcp or tls is refused at start', async () => {
  await assert.rejects(startApp({ VANTAGE_AUDIT_SYSLOG: 'http://siem.example.mil' }), /VANTAGE_AUDIT_SYSLOG/);
});

test('a collector CA file that cannot be read shows as not connected on the pages that report it, and what is written meanwhile waits', async () => {
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: 'tls://127.0.0.1:6514', VANTAGE_AUDIT_SYSLOG_CA: '/no/such/place/ca.pem' });
  try {
    const operator = await app.setupOperator();
    const check = healthReport(app.ctx).checks.find((c) => c.id === 'audit_forwarding')!;
    assert.equal(check.status, 'warn');
    assert.match(check.summary, /not connected.*VANTAGE_AUDIT_SYSLOG_CA/);
    for (const path of ['/api/platform/overview', '/api/platform/home', '/api/platform/operations']) {
      const page = await app.call('GET', path, { token: operator.token });
      assert.equal(page.status, 200, `${path} answers`);
      assert.doesNotMatch(page.text, /no\/such\/place/, `${path} keeps the host's path to itself`);
    }
    const status = auditForwardingStatus(app.ctx).syslog!;
    assert.equal(status.connected, false);
    const { n } = app.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number };
    assert.ok(n > 0 && status.queued === n, `each of the ${n} records waits for the file to be put right (${status.queued})`);
  } finally { closeAuditSink(app.ctx); await app.close(); }
});

/** A collector on a port of its own choosing that can go away and come back on the same port. */
async function restartable(port = 0, opts: { resetFirst?: boolean } = {}) {
  const lines: string[] = [];
  const sockets = new Set<Socket>();
  let resets = opts.resetFirst ? 1 : 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    let buf = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      // The first connection dies as soon as it is sent anything: what was written into it never arrived.
      if (resets > 0) { resets -= 1; socket.destroy(); return; }
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const space = buf.indexOf(0x20);
        if (space < 0) break;
        const len = Number(buf.subarray(0, space).toString('utf8'));
        if (buf.length < space + 1 + len) break;
        lines.push(buf.subarray(space + 1, space + 1 + len).toString('utf8'));
        buf = buf.subarray(space + 1 + len);
      }
    });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  const actions = () => lines.map((l) => (JSON.parse(l.slice(l.indexOf('{'))) as { action: string }).action);
  return { lines, actions, port: (server.address() as { port: number }).port, close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }) };
}

// register: c12-audit-forwarder-drops-and-miscounts

test('an outage longer than any queue loses no audit record: the table is the queue, and what waits is sent in order when the collector is back', async () => {
  const first = await restartable();
  const port = first.port;
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: `tcp://127.0.0.1:${port}` });
  let siem = first;
  try {
    audit(app.ctx, { action: 'before_outage', category: 'enterprise' });
    await until(() => siem.actions().includes('before_outage'));
    await siem.close();
    // More than the 10,000 the old in-memory queue held before it began dropping the oldest.
    const many = 10_050;
    app.ctx.db.transaction(() => { for (let i = 0; i < many; i++) audit(app.ctx, { action: `outage_${i}`, category: 'enterprise' }); })();
    await new Promise((r) => setTimeout(r, 50));
    const waiting = auditForwardingStatus(app.ctx).syslog!;
    assert.equal(waiting.dropped, 0);
    assert.ok(waiting.queued >= many, `${waiting.queued} wait, none dropped`);
    siem = await restartable(port);
    resumeAuditForwarding(app.ctx);
    await until(() => siem.actions().includes(`outage_${many - 1}`), 20_000);
    const got = siem.actions().filter((a) => a.startsWith('outage_'));
    assert.equal(got[0], 'outage_0', 'the oldest waiting record was not dropped');
    assert.equal(new Set(got).size, many, 'every record arrived');
    assert.deepEqual([...new Set(got)], Array.from({ length: many }, (_, i) => `outage_${i}`), 'in the order written');
    await until(() => auditForwardingStatus(app.ctx).syslog!.queued === 0);
    assert.equal(auditForwardingStatus(app.ctx).syslog!.queued, 0);
  } finally { closeAuditSink(app.ctx); await app.close(); await siem.close(); }
});

test('a record written while the forwarder waits to reconnect is sent when the wait ends, with nothing written after it', async () => {
  const first = await restartable();
  const port = first.port;
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: `tcp://127.0.0.1:${port}` });
  let siem = first;
  try {
    audit(app.ctx, { action: 'before_drop', category: 'enterprise' });
    // Confirmed, so the connection that ends next leaves nothing owed and no retry of its own.
    await until(() => siem.actions().includes('before_drop') && auditForwardingStatus(app.ctx).syslog!.queued === 0, 5_000);
    await siem.close();
    // The forwarder has seen its connection end, and owed nothing then, so it set no retry of its own.
    await until(() => !auditForwardingStatus(app.ctx).syslog!.connected, 5_000);
    assert.equal(auditForwardingStatus(app.ctx).syslog!.connected, false);
    siem = await restartable(port);
    // Written inside the wait after the drop, and the last record written: only the wait's own end can send it.
    audit(app.ctx, { action: 'during_wait', category: 'enterprise' });
    await until(() => siem.actions().includes('during_wait'), 12_000);
    assert.ok(siem.actions().includes('during_wait'), 'the record written during the wait arrived once it ended');
    assert.equal(siem.actions().includes('before_drop'), false, 'what a connection kept until it closed in the ordinary way is not sent again');
  } finally { closeAuditSink(app.ctx); await app.close(); await siem.close(); }
});

test('records written before a restart are sent after it, and a write the connection never confirmed is sent again', async () => {
  const first = await restartable();
  const port = first.port;
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: `tcp://127.0.0.1:${port}` });
  let siem = first;
  try {
    audit(app.ctx, { action: 'first_process', category: 'enterprise' });
    await until(() => siem.actions().includes('first_process'));
    await siem.close();
    for (const action of ['while_down_1', 'while_down_2', 'while_down_3']) audit(app.ctx, { action, category: 'enterprise' });
    await new Promise((r) => setTimeout(r, 30));
    // The process stops with three records unsent. The next one starts with no memory of them but the cursor.
    closeAuditSink(app.ctx);
    // The collector comes back, and drops the first connection the moment it is sent anything.
    siem = await restartable(port, { resetFirst: true });
    resumeAuditForwarding(app.ctx);
    await until(() => siem.actions().includes('while_down_3'), 15_000);
    // Delivery is at least once: a record the old connection had not held long enough to count may arrive again, never go missing.
    assert.deepEqual([...new Set(siem.actions())].filter((a) => a.startsWith('while_down_')), ['while_down_1', 'while_down_2', 'while_down_3'], 'all three, in order, though the first connection died holding them');
    await until(() => auditForwardingStatus(app.ctx).syslog!.queued === 0, 5_000);
    assert.equal(auditForwardingStatus(app.ctx).syslog!.dropped, 0);
    const settled = auditForwardingStatus(app.ctx).syslog!;
    assert.ok(settled.sent >= 3 && settled.sent <= 12, `sent counts only writes a living connection kept (${settled.sent})`);
    assert.equal(siem.lines.length >= settled.sent, true, 'never more counted than arrived');
  } finally { closeAuditSink(app.ctx); await app.close(); await siem.close(); }
});

test('a connected collector that takes nothing needs attention once a record has waited more than five minutes', async () => {
  // It accepts the connection and never reads, as a collector whose own disk is full does.
  const sockets = new Set<Socket>();
  const stalled = createServer((socket) => { sockets.add(socket); socket.on('error', () => {}); socket.pause(); });
  await new Promise<void>((r) => stalled.listen(0, '127.0.0.1', () => r()));
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: `tcp://127.0.0.1:${(stalled.address() as { port: number }).port}` });
  try {
    audit(app.ctx, { action: 'opens_the_connection', category: 'enterprise' });
    await until(() => auditForwardingStatus(app.ctx).syslog!.connected);
    // Read before the second in which a write is confirmed is up, this is what a stopped write leaves for as long as it
    // lasts: a connection that is up, nothing dropped, and records waiting.
    audit(app.ctx, { action: 'waits', category: 'enterprise' });
    const at = Date.now();
    const check = (when: number) => healthReport(app.ctx, when).checks.find((c) => c.id === 'audit_forwarding')!;
    const status = auditForwardingStatus(app.ctx, at).syslog!;
    assert.deepEqual([status.connected, status.dropped, status.queued > 0], [true, 0, true]);
    assert.equal(check(at).status, 'ok', 'a short wait is ordinary');
    const late = check(at + 6 * 60_000);
    assert.equal(late.status, 'warn');
    assert.match(late.summary, new RegExp(`: connected, .*${status.queued} waiting, 0 dropped\\. The oldest waiting record is 6 minutes old\\.`));
    assert.deepEqual([at, at + 6 * 60_000].map((when) => auditForwardingStatus(app.ctx, when).syslog!.late), [false, true], 'the overview says the same');
  } finally {
    closeAuditSink(app.ctx); await app.close();
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => stalled.close(() => r()));
  }
});

test('records counted while the path to the collector was silently dead are sent again when that connection ends in an error, and count once', async (t) => {
  // The first connection takes what it is given and passes none of it on, as a path that drops packets does. Then it is reset.
  let silent = true;
  const sockets = new Set<Socket>();
  const arrived: string[] = [];
  const peer = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    if (silent) { socket.pause(); return; }
    socket.on('data', (chunk) => { arrived.push(...[...chunk.toString('utf8').matchAll(/"action":"([^"]+)"/g)].map((m) => m[1])); });
  });
  await new Promise<void>((r) => peer.listen(0, '127.0.0.1', () => r()));
  const app = await startApp({ VANTAGE_AUDIT_SYSLOG: `tcp://127.0.0.1:${(peer.address() as { port: number }).port}` });
  // The forwarder's waits are minutes long here, so the clock is moved; the sockets are real.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const status = () => auditForwardingStatus(app.ctx).syslog!;
  const passes = async (what: string, ok: () => boolean, step = 0) => {
    for (const end = performance.now() + 5_000; !ok();) {
      assert.ok(performance.now() < end, what);
      await new Promise((r) => setImmediate(r));
      if (step) t.mock.timers.tick(step);
    }
  };
  const write = async (action: string) => { audit(app.ctx, { action, category: 'enterprise' }); await passes(`${action} is counted`, () => status().queued === 0, 50); };
  try {
    await write('long_before');
    t.mock.timers.tick(30 * 60_000);
    for (const action of ['silent_1', 'silent_2', 'silent_3']) await write(action);
    t.mock.timers.tick(15 * 60_000);
    const { sent } = status();
    assert.ok(sent >= 4 && !arrived.length, 'each was counted, though none arrived');

    silent = false;
    for (const socket of sockets) socket.resetAndDestroy();
    await passes('the reset is seen', () => !status().connected);
    assert.equal(status().queued, 3, 'what the ended connection may have lost waits again');
    t.mock.timers.tick(5_001);
    await passes('all three arrive', () => ['silent_1', 'silent_2', 'silent_3'].every((a) => arrived.includes(a)));
    await passes('they are counted again', () => status().queued === 0, 50);
    assert.equal(arrived.includes('long_before'), false, 'a record older than any unanswered write is not repeated');
    assert.equal(status().sent, sent, 'a repeat is not a second record');
  } finally {
    closeAuditSink(app.ctx);
    t.mock.timers.reset();
    await app.close();
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => peer.close(() => r()));
  }
});
