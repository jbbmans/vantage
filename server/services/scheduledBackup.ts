import { execFile } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
  if (!plan) return Promise.resolve('Scheduled backups are off: VANTAGE_BACKUP_DIR is off, or unset where there is no default.');
  const newest = newestScheduledBackup(plan.dir);
  // Due once the newest copy is as old as the schedule, less a few minutes so an hourly look does not slip an hour.
  if (newest && at.getTime() - newest.at < plan.everyHours * 60 * 60_000 - 10 * 60_000) return Promise.resolve(`Not due: the newest scheduled backup is ${newest.name}.`);
  // A full disk stops the live database too, so a copy is taken only with room to spare; otherwise the run fails, says
  // what it needs, and the copies already there stay.
  const short = noRoomForBackup(ctx.config.databasePath, plan.dir);
  if (short) return Promise.reject(new Error(short));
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

/**
 * Why another copy would not fit, or null when it does. A copy takes about the database's size (its write-ahead log
 * included), and the disk keeps a tenth of itself, at least 64 MB, free after it for the live database. Free space is
 * read where the copies go, or the nearest folder above it that exists yet. When the disk cannot be read the copy is
 * tried, and fails on its own if it must.
 */
export function noRoomForBackup(databasePath: string, dir: string, read = (at: string) => statfsSync(at)): string | null {
  try {
    const size = [databasePath, `${databasePath}-wal`].reduce((sum, file) => sum + (existsSync(file) ? statSync(file).size : 0), 0);
    let at = dir;
    while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
    const disk = read(at);
    const free = disk.bavail * disk.bsize;
    const need = size + Math.max(64 * 1_048_576, Math.ceil(disk.blocks * disk.bsize * 0.1));
    if (free >= need) return null;
    return `Not taken: a copy needs about ${Math.ceil(need / 1_048_576)} MB free in ${dir}, the database's size and room for it to keep working, and there are ${Math.floor(free / 1_048_576)} MB. Free space on that disk or keep fewer copies (VANTAGE_BACKUPS_KEPT).`;
  } catch { return null; }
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
