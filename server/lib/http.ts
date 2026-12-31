import express, { type NextFunction, type Request, type Response, type RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { BlockList, isIP } from 'node:net';
import { HttpError } from './errors.ts';
import { inOneChange } from './oneChange.ts';
import './plainIssues.ts';
import { fieldErrors } from '../../shared/schemas.ts';

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown;

/**
 * A route's whole body as bytes, up to a limit read as the request arrives. A body over the limit is refused by its
 * size before anything reads it, and is told the limit in the route's own words: the parser's own answer names none.
 */
export const rawBody = (limit: (req: Request) => number, tooLarge: (maxBytes: number) => string): RequestHandler => (req, res, next) => {
  const maxBytes = limit(req);
  express.raw({ type: () => true, limit: maxBytes })(req, res, (error?: unknown) => {
    next((error as { type?: string } | undefined)?.type === 'entity.too.large' ? new HttpError(413, tooLarge(maxBytes), 'too_large') : error);
  });
};

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
const isAsync = (fn: Handler) => fn.constructor.name === 'AsyncFunction';

/** Keeps an answer from leaving until it is sent, or drops it with everything it said, as if it had never been given. */
function holdAnswer(res: Response) {
  const { end, statusCode } = res;
  const headers = res.getHeaders();
  let held: unknown[] | null = null;
  res.end = (...args: unknown[]) => { held ??= args; return res; };
  return {
    send() { res.end = end; if (held) Reflect.apply(end, res, held); },
    drop() {
      res.end = end;
      if (res.headersSent) return;
      res.statusCode = statusCode;
      for (const name of res.getHeaderNames()) if (!(name in headers)) res.removeHeader(name);
      for (const [name, value] of Object.entries(headers)) if (value !== undefined) res.setHeader(name, value);
    },
  };
}

/**
 * A route handler. One that changes something and runs start to finish without waiting does all of it in one
 * transaction (VANTAGE-DAT-004): its change and the audit entry that records it are written together, or, if the
 * process stops part way, neither is. What a handler wrote before it refused (an HttpError), the refusal's own audit
 * entry among it, is kept, and the refusal goes on to the error handler. Anything else it throws is a failure, an audit
 * entry that could not be written above all: nothing of the change is kept, as the person is told, and no setting it
 * changed is in force. A handler that awaits commits as it goes; one whose work cannot run inside a transaction is
 * wrapped with wrapOutsideTransaction.
 * The answer is written inside the transaction and leaves once it has been committed: a commit can still fail, on a disk
 * that is full above all, and nobody is told that something was saved which was not.
 */
export const wrap = (fn: Handler): RequestHandler => {
  if (isAsync(fn)) return (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
  return (req, res, next) => {
    const db = req.ctx?.db;
    if (READS.has(req.method) || !db || db.inTransaction) { Promise.resolve(fn(req, res, next)).catch(next); return; }
    let thrown: { error: unknown } | null = null;
    let result: unknown;
    const answer = holdAnswer(res);
    try {
      inOneChange(req.ctx, () => {
        try { result = fn(req, res, next); } catch (error) { if (!(error instanceof HttpError)) throw error; thrown = { error }; }
      });
    } catch (error) { answer.drop(); throw error; }
    answer.send();
    if (thrown) throw (thrown as { error: unknown }).error;
    Promise.resolve(result).catch(next);
  };
};

/**
 * A route handler whose work must not run inside one transaction: a VACUUM, or switching foreign keys off to load or
 * remove a whole set of rows, which SQLite ignores inside one; or steps that each stand whatever becomes of the next, and
 * that each write their own audit entry with the change.
 */
export const wrapOutsideTransaction = (fn: Handler): RequestHandler =>
  (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };

/** What is wrong with each field, in one line. */
export const inOneLine = (errors: Record<string, string>) => Object.entries(errors).map(([field, words]) => (field === '_' ? words : `${field}: ${words}`)).join(' ');

export function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const errors = fieldErrors(result.error);
    throw new HttpError(400, inOneLine(errors) || 'Invalid request.', 'validation', { fieldErrors: errors });
  }
  return result.data;
}

// Cloudflare's published edge ranges (https://www.cloudflare.com/ips/). A request whose peer is one of these carries
// the visitor's own address in CF-Connecting-IP, which Cloudflare sets and overwrites; from anyone else it is ignored.
const CLOUDFLARE_RANGES = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];
const CLOUDFLARE = new BlockList();
for (const range of CLOUDFLARE_RANGES) { const [address, bits] = range.split('/'); CLOUDFLARE.addSubnet(address, Number(bits), address.includes(':') ? 'ipv6' : 'ipv4'); }

export function fromCloudflare(address: string): boolean {
  const bare = address.replace(/^::ffff:/i, '');
  const family = isIP(bare);
  return family !== 0 && CLOUDFLARE.check(bare, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * The address a request came from, for rate limits and the audit trail. Behind Cloudflare the proxy chain ends at a
 * Cloudflare edge, so every visitor reaching through the same edge would share one address (and one rate limit);
 * with VANTAGE_CLIENT_IP=cloudflare the visitor's own address is used instead, but only when the peer really is
 * Cloudflare, so a request that reaches the origin some other way cannot choose its own address.
 */
const PRIVATE = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) PRIVATE.addSubnet(net, bits, 'ipv6');

/** Loopback, private, link-local or carrier-grade NAT: where a host's own reverse proxy connects from. */
export function privateAddress(address: string): boolean {
  const bare = address.replace(/^::ffff:/i, '');
  const family = isIP(bare);
  return family !== 0 && PRIVATE.check(bare, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * Express's "trust proxy" from TRUST_PROXY (VANTAGE-SEC-003). A hop count used to trust that many forwarding headers
 * from any peer, so a client reaching the app port directly could name its own address and slip the per-address
 * limits. A hop count now trusts a hop only when it comes from a private or loopback address, where a host's own proxy
 * sits. A proxy on a public address is named in TRUST_PROXY by its address or subnet, which Express trusts as given.
 */
export function trustProxySetting(value: boolean | number | string): boolean | string | ((address: string, hop: number) => boolean) {
  if (typeof value !== 'number') return value;
  const hops = value;
  return (address: string, hop: number) => hop < hops && privateAddress(address);
}

/** The name a request was sent under, which it keeps when it is sent again after no answer (ADR-0026), if it has one. */
export const requestName = (req: Request): string | null => req.get('idempotency-key')?.slice(0, 120) || null;

export function clientIp(req: Request): string {
  const peer = String(req.ip || req.socket?.remoteAddress || '');
  if (req.ctx?.config.clientIp === 'cloudflare' && fromCloudflare(peer)) {
    const visitor = String(req.get('cf-connecting-ip') || '').trim();
    if (isIP(visitor)) return visitor.slice(0, 64);
  }
  return peer.slice(0, 64);
}

export function sendError(res: Response, error: HttpError) {
  if (typeof error.extra.retryAfter === 'number') res.setHeader('Retry-After', String(error.extra.retryAfter));
  res.status(error.status).json({ error: error.message, code: error.code, ...error.extra });
}
