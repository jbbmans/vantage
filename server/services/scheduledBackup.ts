import { execFile } from 'node:child_process';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import { PROJECT_ROOT } from '../config.ts';

/** The name a scheduled backup is given, so the service tells its own copies from any other file in the directory. */
const NAME = /^vantage-scheduled-\d{8}T\d{6}Z\.db$/;
const stamp = (at: Date) => at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * Takes one backup on the service's schedule (VANTAGE_BACKUP_DIR). It runs scripts/backup.ts in a process of its own,
 * so the copy is taken, checked and recorded exactly as one taken by hand is (ADR-0041), and the service's own thread
 * keeps answering while it runs. A copy that fails its check is removed by the script and the run fails, which the
 * console's scheduled jobs show. Only once a copy has passed are the oldest beyond VANTAGE_BACKUPS_KEPT removed, so a
 * failing disk never costs the copies already there.
 */
export function takeScheduledBackup(ctx: AppContext, at = new Date()): Promise<string> {
  const plan = ctx.config.operations.scheduledBackups;
  if (!plan) return Promise.resolve('Scheduled backups are off: VANTAGE_BACKUP_DIR is not set.');
  const newest = newestScheduledBackup(plan.dir);
  // Due once the newest copy is as old as the schedule, less a few minutes so an hourly look does not slip an hour.
  if (newest && at.getTime() - newest.at < plan.everyHours * 60 * 60_000 - 10 * 60_000) return Promise.resolve(`Not due: the newest scheduled backup is ${newest.name}.`);
  const dest = join(plan.dir, `vantage-scheduled-${stamp(at)}.db`);
  return new Promise((done, fail) => {
    execFile(process.execPath, [join(PROJECT_ROOT, 'scripts', 'backup.ts'), dest], {
      cwd: PROJECT_ROOT, env: { ...process.env, VANTAGE_DB: ctx.config.databasePath }, timeout: 30 * 60_000, maxBuffer: 1 << 20,
    }, (error, _stdout, stderr) => {
      if (error) { fail(new Error(`The scheduled backup failed: ${(String(stderr).trim() || error.message).slice(0, 400)}`)); return; }
      const removed = pruneScheduledBackups(plan.dir, plan.keep);
      done(`Backed up to ${dest}, checked and recorded${removed ? `; ${removed} older scheduled ${removed === 1 ? 'copy' : 'copies'} removed` : ''}.`);
    });
  });
}

/** The newest scheduled copy in the directory and when it was taken, by the time in its name; null when there is none. */
export function newestScheduledBackup(dir: string): { name: string; at: number } | null {
  let names: string[];
  try { names = readdirSync(dir).filter((n) => NAME.test(n)).sort(); } catch { return null; }
  const name = names.at(-1);
  if (!name) return null;
  const m = /(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(name)!;
  return { name, at: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) };
}

/** Removes the oldest scheduled copies beyond `keep`, each with its checksum file. Other files there are left alone. */
export function pruneScheduledBackups(dir: string, keep: number): number {
  let names: string[];
  try { names = readdirSync(dir).filter((n) => NAME.test(n)); } catch { return 0; }
  const oldestFirst = names.sort();
  let removed = 0;
  for (const name of oldestFirst.slice(0, Math.max(0, oldestFirst.length - keep))) {
    const file = join(dir, name);
    try { if (!statSync(file).isFile()) continue; } catch { continue; }
    for (const suffix of ['', '.sha256', '-journal', '-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
    removed += 1;
  }
  return removed;
}
