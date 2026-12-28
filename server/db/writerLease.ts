import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { Db } from './common.ts';
import { SCHEMA_VERSION } from './migrations.ts';
import { metaGet, metaSet } from './upgrades.ts';

/**
 * One server writes a database at a time (VANTAGE-ARC-004). Rate limits, sign-in lockouts and the scheduled jobs live in
 * the process, so a second server on the same file would keep counters of its own, doubling every limit in effect, and run
 * every job twice. A running server holds a lease in the meta table and renews it; a second start waits for the lease to
 * lapse, which it does within LEASE_MS of the holder stopping without a word, and is refused if it does not. A stop that
 * goes through shutdown gives the lease back at once.
 */

export const LEASE_KEY = 'writer_lease';
export const LEASE_MS = 60_000;
export const RENEW_MS = 20_000;

export interface Lease { id: string; host: string; pid: number; at: string }

const read = (db: Db): Lease | null => {
  const raw = metaGet(db, LEASE_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as Lease; } catch { return null; }
};

const stamp = (id: string, at: number): string => JSON.stringify({ id, host: hostname(), pid: process.pid, at: new Date(at).toISOString() } satisfies Lease);

export class LeaseHeld extends Error {
  holder: Lease;
  constructor(holder: Lease) {
    super(`Another Vantage server is using this database (host ${holder.host}, process ${holder.pid}, last seen ${holder.at}). Only one server may write a database at a time. Stop it, or wait a minute if it stopped without shutting down.`);
    this.holder = holder;
  }
}

/** Takes the lease if it is free or has lapsed, and returns null; otherwise returns who holds it. One immediate transaction. */
export function tryAcquire(db: Db, id: string, at = Date.now()): Lease | null {
  return db.transaction(() => {
    const held = read(db);
    if (held && held.id !== id && at - Date.parse(held.at) < LEASE_MS) return held;
    metaSet(db, LEASE_KEY, stamp(id, at));
    return null;
  }).immediate();
}

export interface LeaseWait { waitMs?: number; pollMs?: number }
export interface WriterLease { id: string; release: () => void }

/** Asks again until nobody else holds the lease, and throws LeaseHeld when somebody still does once the wait is over. */
async function waitUntilFree(heldBy: () => Lease | null, opts: LeaseWait): Promise<void> {
  const until = Date.now() + (opts.waitMs ?? LEASE_MS + RENEW_MS);
  const pollMs = opts.pollMs ?? 5_000;
  let held = heldBy();
  if (held) console.warn(`Waiting for the database: another Vantage server (host ${held.host}, process ${held.pid}) last renewed its lease at ${held.at}.`);
  while (held) {
    if (Date.now() >= until) throw new LeaseHeld(held);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    held = heldBy();
  }
}

/**
 * The schema of the database at this path and who holds a live lease on it, read without writing to it. Null when there
 * is no such file or it records no schema. No lease is reported when this build would refuse to open the database:
 * opening it says why.
 */
export function readServedAt(path: string): { schema: number; lease: Lease | null } | null {
  if (path === ':memory:' || !existsSync(path)) return null;
  let db: Db | null = null;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    const schema = metaGet(db, 'schema_version');
    if (schema === null || !/^\d+$/.test(schema)) return null;
    const held = Number(schema) > SCHEMA_VERSION ? null : read(db);
    return { schema: Number(schema), lease: held && Date.now() - Date.parse(held.at) < LEASE_MS ? held : null };
  } catch { return null; } finally { db?.close(); }
}

/**
 * Waits for another server to let go of the database before a start opens it, since opening it upgrades it. It takes no
 * lease of its own: a row written here would make the database look changed since a failed upgrade, and each start after
 * one would keep another copy of it (databaseState in copies.ts). So two servers starting together can both get past
 * this; the lease each asks for once it has the database open refuses the second.
 */
export const waitForOtherServer = (path: string, opts: LeaseWait = {}): Promise<void> => waitUntilFree(() => readServedAt(path)?.lease ?? null, opts);

export async function acquireWriterLease(db: Db, opts: LeaseWait = {}): Promise<WriterLease> {
  const id = randomUUID();
  await waitUntilFree(() => tryAcquire(db, id), opts);
  // Renewed unconditionally: this process is the one serving, and loading an archive can replace the meta table's rows.
  const timer = setInterval(() => { try { metaSet(db, LEASE_KEY, stamp(id, Date.now())); } catch { /* closing */ } }, RENEW_MS);
  timer.unref();
  return {
    id,
    release: () => {
      clearInterval(timer);
      try { db.prepare("DELETE FROM meta WHERE key = ? AND json_extract(value, '$.id') = ?").run(LEASE_KEY, id); } catch { /* already closed */ }
    },
  };
}
