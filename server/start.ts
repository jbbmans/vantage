import { existsSync } from 'node:fs';
import type { AppConfig } from './config.ts';
import type { AppContext } from './context.ts';
import { createContext } from './app.ts';
import { SCHEMA_VERSION } from './db/index.ts';
import { acquireWriterLease, readServedAt, waitForOtherServer, type LeaseWait, type WriterLease } from './db/writerLease.ts';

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

/**
 * The way in for a script an operator runs on the host. Beside a running server it opens the database without a start's
 * settling work, which would mark the imports and messages that server has under way as failed, and it takes no lease,
 * so the server carries on. With no server running it opens the database as a start does. A dry run never settles
 * anything. Where opening the database would upgrade it under a running server, or for a dry run, the script is refused
 * before anything is written. A script that works on what the database already holds passes `existing`: run in a shell
 * without the service's settings, it would otherwise make an empty database and answer from that. Only whether the file
 * is there is asked, so one this build cannot read is still explained as a start explains it.
 */
export function openForScript(config: AppConfig, { dryRun = false, existing = false }: { dryRun?: boolean; existing?: boolean } = {}): AppContext {
  if (existing && !existsSync(config.databasePath)) throw new Error(`There is no Vantage database at ${config.databasePath}. Nothing was changed. Set VANTAGE_DB to the service's own database and run this again.`);
  const served = readServedAt(config.databasePath);
  const holder = served?.lease;
  if (!holder && !dryRun) return createContext(config);
  if (!served) throw new Error(`There is no Vantage database this build can read at ${config.databasePath}. Nothing was changed.`);
  if (served.schema < SCHEMA_VERSION) {
    throw new Error(holder
      ? `A Vantage server older than this build is using the database (host ${holder.host}, process ${holder.pid}): it is at schema ${served.schema}, and this build would upgrade it to ${SCHEMA_VERSION}. Nothing was changed. Deploy this build first, or stop that server (wait a minute if it stopped without shutting down), then run this again.`
      : `This database is at schema ${served.schema} and this build uses ${SCHEMA_VERSION}. A dry run changes nothing, so it does not upgrade it. Start this build once, then run this again.`);
  }
  return createContext(config, { settle: false });
}
