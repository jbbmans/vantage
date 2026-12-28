import type { AppConfig } from './config.ts';
import type { AppContext } from './context.ts';
import { createContext } from './app.ts';
import { acquireWriterLease, waitForOtherServer, type LeaseWait, type WriterLease } from './db/writerLease.ts';

/**
 * One server per database: a second start waits for the first to stop, and is refused if it does not (VANTAGE-ARC-004).
 * It waits before it opens the database, because opening it upgrades it, ends old sessions and marks unfinished imports
 * and messages as failed, all of which the server still running has in use.
 */
export async function openAsOnlyServer(config: AppConfig, wait: LeaseWait = {}): Promise<{ ctx: AppContext; lease: WriterLease }> {
  await waitForOtherServer(config.databasePath, wait);
  const ctx = createContext(config);
  const lease = await acquireWriterLease(ctx.db, wait);
  return { ctx, lease };
}
