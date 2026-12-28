import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { connect as tcpConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import type { AppContext } from '../context.ts';
import type { AuditConfig } from '../config.ts';
import { metaGet, metaSet, type Db } from '../db/index.ts';
import type { AuditForwardingStatus } from '../../shared/api/platform.ts';

/**
 * Audit records leave the host as they are written.
 *
 * The audit chain and the case seals are keyed by a secret on this server, so on their own they prove nothing
 * against somebody who holds the server: with the database and the secret, a history can be rewritten and
 * re-signed. A copy held somewhere that person does not control (a SIEM, a syslog collector, the platform's
 * log store) is what makes a rewrite visible: the entry hashes there stop matching the chain here. The daily
 * anchor of every case head is an audit record, so it travels the same way.
 *
 * To a tcp:// or tls:// collector the audit table is itself the queue (register: c12-audit-forwarder-drops-and-miscounts).
 * A cursor in the meta table marks the last record the connection confirmed writing; everything after it is read from
 * the table in order and sent. So an outage drops nothing however long it lasts, and a restart resumes where the last
 * process stopped. Syslog has no acknowledgement, and a write into a connection whose far end has just gone succeeds
 * locally, so a record counts as sent only once its write was flushed and the connection then stayed up for a moment
 * (CONFIRM_AFTER_MS). Anything short of that is sent again after reconnecting, and so is what was counted lately on a
 * connection that ends in an error (UNANSWERED_MS). A collector tells a repeat by its id.
 */

export interface ForwardedAudit {
  id: string; at: string; action: string; actor_id: string | null; entity: string | null; entity_id: string | null;
  subject_id: string | null; unit_id: string | null; detail: string | null; ip: string | null;
  prev_hash: string | null; entry_hash: string;
  org_id?: string | null;
  /** User activity, unit administration or enterprise administration (ADR-0013); null only for an action the catalogue does not know. */
  category?: string | null;
}

export type { AuditForwardingStatus };

/** Records read from the table and handed to the socket at a time. */
const BATCH = 500;
/** The meta key of the cursor: which collector, and the rowid of the last audit record it confirmed. Host-only. */
export const FORWARD_CURSOR_KEY = 'audit_forward_cursor';
/** How long a connection must outlive a flushed write before the record counts as sent. */
export const CONFIRM_AFTER_MS = 1_000;
/**
 * How far back a connection that ends in an error is sent again. When a path goes dead without a reset, writes go on
 * succeeding here until the operating system gives up on the data nobody answered. Linux by default takes about 16
 * minutes, and its last retry can add two more.
 */
const UNANSWERED_MS = 20 * 60_000;
/**
 * How long a record may wait before forwarding needs attention. A collector that keeps its connection open and stops
 * reading loses nothing and never ends the connection, so the wait is the only sign of it.
 */
const LATE_AFTER_MS = 5 * 60_000;
const FORWARD_COLUMNS = 'id, at, action, actor_id, entity, entity_id, subject_id, unit_id, detail, ip, prev_hash, entry_hash, org_id, category';
/** RFC 5424 facility 13 is "log audit"; severity 5 is notice. */
const PRI = 13 * 8 + 5;
const HOST = (hostname() || '-').replace(/[^\x21-\x7e]/g, '').slice(0, 255) || '-';

/** One RFC 5424 line: the record as JSON, so a collector can index each field. */
export function syslogLine(entry: ForwardedAudit, appName: string): string {
  const msgId = entry.action.replace(/[^\x21-\x7e]/g, '_').slice(0, 32) || '-';
  const app = appName.replace(/[^\x21-\x7e]/g, '_').slice(0, 48) || '-';
  return `<${PRI}>1 ${entry.at} ${HOST} ${app} ${process.pid} ${msgId} - ${JSON.stringify({ type: 'vantage.audit', ...entry })}`;
}

/** The certificates a tls:// collector is checked against, where the operator named a file of them. A scheme reads the same in capitals. */
const collectorCa = (cfg: AuditConfig): Buffer | undefined => (cfg.syslogCa && /^tls:/i.test(cfg.syslog ?? '') ? readFileSync(cfg.syslogCa) : undefined);

/**
 * The server's own start is refused where the collector's CA file cannot be read: no record would ever leave the host,
 * and nothing about the running service would look wrong. Only the start asks this. A restore, a recovery or another
 * script loads the same settings and must work from an account that cannot read the file. A collector that is down is
 * not asked about at all: what it misses waits in the audit table.
 */
export function requireCollectorCa(cfg: AuditConfig) {
  try { collectorCa(cfg); } catch (e) { throw new Error(`VANTAGE_AUDIT_SYSLOG_CA must name a file this account can read: ${(e as Error).message}`, { cause: e }); }
}

class SyslogSink {
  readonly target: string;
  readonly transport: 'udp' | 'tcp' | 'tls';
  private readonly host: string;
  private readonly port: number;
  private readonly cfg: AuditConfig;
  /** Read once and kept, so a file replaced or taken away later does not stop a connection that worked. */
  private ca: Buffer | undefined;
  private caRead = false;
  private readonly appName: string;
  private udp: UdpSocket | null = null;
  private stream: Socket | null = null;
  private connecting = false;
  private retryAt = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  /** Highest rowid handed to the socket on this connection, and highest the socket confirmed. */
  private written = 0;
  private confirmed = 0;
  private started = false;
  private blocked = false;
  private closed = false;
  private persistTimer: NodeJS.Timeout | null = null;
  /** Flushed on the current connection, oldest first, waiting out CONFIRM_AFTER_MS. */
  private flushed: Array<{ seq: number; at: number }> = [];
  /** Highest rowid ever counted as sent, so a repeat is not counted again. */
  private countedTo = 0;
  /** What was counted within UNANSWERED_MS, oldest first: where the cursor stood before each step, and the step's last write. */
  private counted: Array<{ from: number; at: number }> = [];
  private settleTimer: NodeJS.Timeout | null = null;
  private readonly db: Db;
  sent = 0;
  dropped = 0;
  lastError: string | null = null;

  constructor(cfg: AuditConfig, db: Db) {
    this.db = db;
    const url = new URL(cfg.syslog!);
    this.target = `${url.protocol}//${url.host}`;
    this.transport = url.protocol.replace(':', '') as SyslogSink['transport'];
    this.host = url.hostname;
    this.port = Number(url.port) || (this.transport === 'tls' ? 6514 : 514);
    this.cfg = cfg;
    this.readCa();
    this.appName = cfg.appName;
    if (this.transport !== 'udp') this.restore();
  }

  /**
   * False, with the reason kept for the console, while the CA file cannot be read. The records wait as they do for a
   * collector that is down. The reason names the setting and not the path: staff who may not see the host's paths read it.
   */
  private readCa(): boolean {
    if (this.caRead) return true;
    try { this.ca = collectorCa(this.cfg); this.caRead = true; }
    catch (e) { this.lastError = `The file VANTAGE_AUDIT_SYSLOG_CA names cannot be read (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}).`; }
    return this.caRead;
  }

  /** Where the last process stopped, if it was sending to this collector. */
  private restore() {
    try {
      const saved = JSON.parse(metaGet(this.db, FORWARD_CURSOR_KEY) || 'null') as { target?: string; seq?: number } | null;
      const newest = (this.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM audit_log').get() as { n: number }).n;
      // A cursor past the table's end is from another database (a restored copy): nothing it points at is here.
      if (saved && saved.target === this.target && Number.isInteger(saved.seq) && saved.seq! <= newest) { this.confirmed = this.written = this.countedTo = saved.seq!; this.started = true; }
    } catch { /* no cursor yet */ }
  }

  /** True when a cursor for this collector was found: there may be records the last process never got out. */
  get resumed() { return this.started; }

  /** Records written to the audit table that the collector has not confirmed yet, and when the oldest was written. */
  get waiting(): { n: number; since: string | null } {
    const none = { n: 0, since: null };
    if (this.transport === 'udp' || !this.started) return none;
    try { return this.db.prepare('SELECT COUNT(*) AS n, MIN(at) AS since FROM audit_log WHERE rowid > ?').get(this.confirmed) as { n: number; since: string | null }; } catch { return none; }
  }

  get connected() { return this.transport === 'udp' ? Boolean(this.udp) : Boolean(this.stream && !this.connecting); }

  send(entry: ForwardedAudit) {
    const line = syslogLine(entry, this.appName);
    if (this.transport === 'udp') {
      this.udp ||= createSocket(this.host.includes(':') ? 'udp6' : 'udp4').on('error', (e) => { this.lastError = e.message; });
      this.udp.unref();
      this.udp.send(Buffer.from(line, 'utf8'), this.port, this.host, (e) => { if (e) { this.dropped += 1; this.lastError = e.message; } else this.sent += 1; });
      return;
    }
    // The first record ever sent to this collector is where the cursor starts: nothing before it is sent.
    if (!this.started) {
      const seq = (this.db.prepare('SELECT rowid AS seq FROM audit_log WHERE id = ?').get(entry.id) as { seq: number } | undefined)?.seq;
      if (seq === undefined) return;
      this.confirmed = this.written = this.countedTo = seq - 1;
      this.started = true;
      this.persist();
    }
    this.pump();
  }

  /** Sends what the table holds past the cursor, in order, as far as the connection will take it. */
  pump() {
    if (this.transport === 'udp' || this.closed || !this.started) return;
    if (!this.stream) { this.open(); return; }
    if (this.connecting || this.blocked) return;
    const socket = this.stream;
    let rows: Array<ForwardedAudit & { seq: number }>;
    try { rows = this.db.prepare(`SELECT rowid AS seq, ${FORWARD_COLUMNS} FROM audit_log WHERE rowid > ? ORDER BY rowid LIMIT ?`).all(this.written, BATCH) as typeof rows; }
    catch { return; /* database closed */ }
    for (const { seq, ...entry } of rows) {
      const line = syslogLine(entry, this.appName);
      this.written = seq;
      // RFC 6587 octet counting: the length in bytes, a space, then the message.
      const flowing = socket.write(`${Buffer.byteLength(line, 'utf8')} ${line}`, (error) => {
        // A write this connection did not take is not sent: the cursor stays behind it, and it goes again.
        if (error || this.stream !== socket) return;
        this.flushed.push({ seq, at: Date.now() });
        this.settleSoon();
      });
      if (!flowing) {
        this.blocked = true;
        socket.once('drain', () => { if (this.stream === socket) { this.blocked = false; this.pump(); } });
        return;
      }
    }
    if (rows.length === BATCH) setImmediate(() => this.pump()).unref();
  }

  /** Counts as sent what was flushed long enough ago on a connection that is still up. */
  private settle() {
    this.settleTimer = null;
    if (!this.stream || this.stream.destroyed) return;
    const due = Date.now() - CONFIRM_AFTER_MS;
    const from = this.countedTo;
    let moved = false;
    let last = 0;
    while (this.flushed.length && this.flushed[0].at <= due) {
      const { seq, at } = this.flushed.shift()!;
      if (seq > this.countedTo) { this.sent += 1; this.countedTo = seq; last = at; }
      if (seq > this.confirmed) { this.confirmed = seq; moved = true; }
    }
    // Only the first count is noted, so a path that keeps failing repeats a record for UNANSWERED_MS and no longer.
    if (this.countedTo > from) this.counted.push({ from, at: last });
    this.forgetOld();
    if (moved) this.persistSoon();
    if (this.flushed.length) this.settleSoon();
  }

  private forgetOld() {
    const since = Date.now() - UNANSWERED_MS;
    while (this.counted.length && this.counted[0].at < since) this.counted.shift();
  }

  /** After an error: what was counted lately may never have arrived, so the cursor goes back over it. */
  private goBack() {
    this.forgetOld();
    if (!this.counted.length || this.counted[0].from >= this.confirmed) return;
    this.confirmed = this.counted[0].from;
    this.persistSoon();
  }

  private settleSoon() {
    if (this.settleTimer || this.closed) return;
    this.settleTimer = setTimeout(() => this.settle(), CONFIRM_AFTER_MS / 4);
    this.settleTimer.unref();
  }

  private persist() {
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = null; }
    try { metaSet(this.db, FORWARD_CURSOR_KEY, JSON.stringify({ target: this.target, seq: this.confirmed })); } catch { /* database closed */ }
  }

  /** The cursor is saved a few times a second at most, not once a record; a crash between repeats a few records. */
  private persistSoon() {
    if (this.persistTimer || this.closed) return;
    this.persistTimer = setTimeout(() => { this.persistTimer = null; this.persist(); }, 250);
    this.persistTimer.unref();
  }

  private retryLater(ms = 5_000) {
    if (this.retryTimer || this.closed) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.pump(); }, ms);
    this.retryTimer.unref();
  }

  private open() {
    if (this.connecting) return;
    // Asked during the wait after a connection ended: the attempt is set for when the wait is over. Returning with none
    // set left what waits unsent until the next record was written, and a timer that fires a moment early by the wall
    // clock lands here too.
    const wait = this.retryAt - Date.now();
    if (wait > 0) { this.retryLater(wait); return; }
    if (!this.readCa()) { this.retryLater(); return; }
    this.connecting = true;
    const onReady = () => { this.connecting = false; this.lastError = null; this.pump(); };
    const socket = this.transport === 'tls'
      ? tlsConnect({ host: this.host, port: this.port, ca: this.ca, servername: this.host }, onReady)
      : tcpConnect({ host: this.host, port: this.port }, onReady);
    socket.unref();
    socket.setKeepAlive(true);
    let failed = false;
    socket.on('error', (e) => { failed = true; this.lastError = e.message; });
    // The far end closing its side is the connection ending: nothing more is written into it.
    socket.on('end', () => socket.destroy());
    socket.on('close', () => {
      if (this.stream === socket) this.stream = null;
      this.connecting = false;
      this.blocked = false;
      // Whatever this connection was handed and did not keep long enough to count goes again on the next one.
      this.flushed = [];
      // A connection the far end closed was being answered, so what was counted on it stands.
      if (failed) this.goBack(); else this.counted = [];
      this.written = this.confirmed;
      this.retryAt = Date.now() + 5_000;
      if (this.waiting.n) this.retryLater();
    });
    this.stream = socket;
  }

  close() {
    this.closed = true;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
    if (this.transport !== 'udp' && this.started) this.persist();
    try { this.udp?.close(); } catch {}
    try { this.stream?.end(); } catch {}
    this.udp = null; this.stream = null;
  }
}

const sinks = new WeakMap<AuditConfig, SyslogSink>();

function sinkFor(ctx: AppContext): SyslogSink | null {
  const cfg = ctx.config.audit;
  if (!cfg.syslog) return null;
  let sink = sinks.get(cfg);
  if (!sink) { sink = new SyslogSink(cfg, ctx.db); sinks.set(cfg, sink); }
  return sink;
}

/**
 * At start: sends what the last process wrote and never got out. Without a cursor there is nothing owed, and the first
 * record written begins one.
 */
export function resumeAuditForwarding(ctx: AppContext) {
  try { const sink = sinkFor(ctx); if (sink?.resumed) sink.pump(); } catch { /* forwarding never stops a start */ }
}

export function forwardAudit(ctx: AppContext, entry: ForwardedAudit) {
  const cfg = ctx.config.audit;
  try {
    if (cfg.stdout) process.stdout.write(`${JSON.stringify({ type: 'vantage.audit', ...entry })}\n`);
    sinkFor(ctx)?.send(entry);
  } catch (e) {
    // Forwarding never blocks the record itself: the chain in the database is still written and still verifies.
    const sink = sinks.get(cfg);
    if (sink) { if (sink.transport === 'udp') sink.dropped += 1; sink.lastError = (e as Error).message; }
  }
}

export function auditForwardingStatus(ctx: AppContext, at = Date.now()): AuditForwardingStatus {
  const cfg = ctx.config.audit;
  const sink = sinkFor(ctx);
  const waiting = sink?.waiting ?? { n: 0, since: null };
  const late = waiting.since !== null && at - Date.parse(waiting.since) > LATE_AFTER_MS;
  return {
    stdout: cfg.stdout,
    syslog: sink ? { target: sink.target, transport: sink.transport, connected: sink.connected, sent: sink.sent, dropped: sink.dropped, queued: waiting.n, waitingSince: waiting.since, late, lastError: sink.lastError } : null,
  };
}

export function closeAuditSink(ctx: AppContext) { sinks.get(ctx.config.audit)?.close(); sinks.delete(ctx.config.audit); }
