import { tooMany } from '../lib/errors.ts';

const WINDOW_MS = 15 * 60 * 1000;

interface Entry { count: number; start: number }
class Window {
  private map = new Map<string, Entry>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs = WINDOW_MS) { this.max = max; this.windowMs = windowMs; }
  peek(key: string, nowMs = Date.now()): number {
    const e = this.map.get(key);
    if (!e || nowMs - e.start > this.windowMs) return 0;
    return e.count;
  }
  bump(key: string, nowMs = Date.now()): Entry {
    const e = this.map.get(key) || { count: 0, start: nowMs };
    if (nowMs - e.start > this.windowMs) { e.count = 0; e.start = nowMs; }
    e.count += 1;
    this.map.set(key, e);
    return e;
  }
  retryAfter(key: string, nowMs = Date.now()): number {
    const e = this.map.get(key);
    if (!e) return 1;
    return Math.max(1, Math.ceil((e.start + this.windowMs - nowMs) / 1000));
  }
  /**
   * Whether this key has used its allowance. `max` is the limit in force when a Vantage Administrator may change it
   * while the service runs (ADR-0053): the counts are kept, so a change applies to the next request without forgiving a
   * flood already under way.
   */
  limited(key: string, max = this.max): { retryAfter: number } | null {
    return this.peek(key) >= max ? { retryAfter: this.retryAfter(key) } : null;
  }
  clear(key?: string) { if (key) this.map.delete(key); else this.map.clear(); }
  prune(nowMs = Date.now()) { for (const [k, e] of this.map) if (nowMs - e.start > this.windowMs) this.map.delete(k); }
}

export const limiters = {
  loginIp: new Window(15),
  loginUser: new Window(10),
  registerIp: new Window(20),
  resetIp: new Window(10),
  supportIp: new Window(10),
  mfaToken: new Window(6),
  mfaUser: new Window(10),
  mutations: new Window(300),
  consoleReads: new Window(1800),
  resetUser: new Window(3, 60 * 60_000),
  mailUser: new Window(10),
  teamMail: new Window(5, 60 * 60_000),
  // Questions and review requests one person sends (ADR-0031), and lookups of who may be named or asked on a record.
  workflowRequests: new Window(30, 60 * 60_000),
  peopleLookups: new Window(300),
  aiGlobal: new Window(100, 60_000),
  aiUser: new Window(12, 60_000),
};

export function configureLimits({ mutations, registrations, consoleReads }: { mutations: number; registrations: number; consoleReads?: number }) {
  limiters.mutations = new Window(mutations);
  if (consoleReads) limiters.consoleReads = new Window(consoleReads);
  limiters.registerIp = new Window(registrations);
}

export function configureAiLimits({ global, perUser }: { global: number; perUser: number }) {
  limiters.aiGlobal = new Window(global, 60_000);
  limiters.aiUser = new Window(perUser, 60_000);
}

/** Mail this server sends on a person's say-so, capped so an account cannot be used to flood an inbox. */
export function mailAllowance(userId: string) {
  const limited = limiters.mailUser.limited(userId);
  if (limited) throw tooMany('Too many emails sent from this account in a short period. Try again later.', limited.retryAfter);
  limiters.mailUser.bump(userId);
}

export function pruneLimiters() { for (const w of Object.values(limiters)) w.prune(); }
export function resetLimiters() { for (const w of Object.values(limiters)) w.clear(); }
