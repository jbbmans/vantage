import { execFile } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppContext } from '../context.ts';
import { PROJECT_ROOT } from '../config.ts';

/** The name a scheduled backup is given, so the service tells its own copies from any other file in the directory. */
const NAME = /^vantage-scheduled-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.db$/;
const stamp = (at: Date) => at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** How long one backup may take before it is stopped. */
const LIMIT_MS = 30 * 60_000;

/**
 * Takes one backup on the service's schedule (VANTAGE_BACKUP_DIR). It runs scripts/backup.ts in a process of its own,
 * so the copy is taken, checked and recorded exactly as one taken by hand is (ADR-0041), and the service's own thread
 * keeps answering while it runs. A copy that fails its check is removed by the script and the run fails, which the
 * console's scheduled jobs show. One cut off partway, by a stop of the service or by the time limit, leaves its file
 * behind: it never counts as a copy, so the next look takes another, and it is removed. The oldest beyond
 * VANTAGE_BACKUPS_KEPT are removed once a copy has passed, or before it when there is no room for it, so a failing disk
 * never costs the copies the operator chose to keep.
 */
export function takeScheduledBackup(ctx: AppContext, at = new Date(), disk?: Parameters<typeof noRoomForBackup>[2]): Promise<string> {
  const plan = ctx.config.operations.scheduledBackups;
  if (!plan) return Promise.resolve('Scheduled backups are off: VANTAGE_BACKUP_DIR is off, or unset where there is no default.');
  const newest = newestScheduledBackup(plan.dir);
  // Due once the newest copy is as old as the schedule, less a few minutes so an hourly look does not slip an hour.
  if (newest && at.getTime() - newest.at < plan.everyHours * 60 * 60_000 - 10 * 60_000) return Promise.resolve(`Not due: the newest scheduled backup is ${newest.name}.`);
  // First, so what a run that never finished left cannot fill the disk one hour at a time, or be why the next copy has no
  // room. One begun within the limit is left alone: a stop can leave its process still writing.
  removeUnfinished(plan.dir, at.getTime() - LIMIT_MS);
  // A full disk stops the live database too, so a copy is taken only with room to spare; otherwise the run fails, says
  // what it needs, and the copies up to the number kept stay. Those beyond it go first: the run tells an operator short of
  // room to keep fewer copies, and that number would otherwise count only after a copy there is no room to take.
  const upgradeDir = ctx.config.operations.upgradeCopies.dir ?? undefined;
  let short = noRoomForBackup(ctx.config.databasePath, plan.dir, disk, upgradeDir);
  const early = short ? pruneScheduledBackups(plan.dir, plan.keep) : 0;
  if (early) short = noRoomForBackup(ctx.config.databasePath, plan.dir, disk, upgradeDir);
  const cleared = early ? ` ${copies(early)} ${early === 1 ? 'was' : 'were'} removed first to make room.` : '';
  if (short) return Promise.reject(new Error(`${short}${cleared}`));
  const dest = join(plan.dir, `vantage-scheduled-${stamp(at)}.db`);
  return new Promise((done, fail) => {
    execFile(process.execPath, [join(PROJECT_ROOT, 'scripts', 'backup.ts'), dest], {
      cwd: PROJECT_ROOT, env: { ...process.env, VANTAGE_DB: ctx.config.databasePath }, timeout: LIMIT_MS, maxBuffer: 1 << 20,
    }, (error, _stdout, stderr) => {
      if (error) { fail(new Error(`The scheduled backup failed: ${(String(stderr).trim() || error.message).slice(0, 400)}${cleared}`)); return; }
      removeUnfinished(plan.dir, at.getTime());
      const removed = early + pruneScheduledBackups(plan.dir, plan.keep);
      done(`Backed up to ${dest}, checked and recorded${removed ? `; ${copies(removed)} removed` : ''}.`);
    });
  });
}

const copies = (n: number) => `${n} older scheduled ${n === 1 ? 'copy' : 'copies'}`;

/**
 * The scheduled backups in a directory, oldest first. The script writes a copy's .sha256 last, once the copy has passed
 * its check, so one without it was cut off partway: a file, not a backup.
 */
function scheduledFiles(dir: string): Array<{ name: string; at: number; finished: boolean }> {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const there = new Set(names);
  return names.sort().flatMap((name) => {
    const m = NAME.exec(name);
    return m ? [{ name, at: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), finished: there.has(`${name}.sha256`) }] : [];
  });
}

/** Removes a scheduled backup with what SQLite and the script keep beside it. False when it is not a file. */
function removeCopy(file: string): boolean {
  try { if (!statSync(file).isFile()) return false; } catch { return false; }
  for (const suffix of ['', '.sha256', '-journal', '-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
  return true;
}

/** The folder itself, or the nearest one above it that exists yet. */
function nearestFolder(dir: string): string {
  let at = dir;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return at;
}

/**
 * Why another copy would not fit, or null when it does. A copy takes about the database's size (its write-ahead log
 * included), and the disk keeps a tenth of itself, at least 64 MB, free after it for the live database. Where the copy
 * before an upgrade goes to the same disk (`upgradeDir`, the database's own folder by default) it keeps room for that
 * too, the database's size and 1 MB (copyBeforeUpgrade): without it a build with a migration refuses to start. Free
 * space is read where the copies go, or the nearest folder above it that exists yet. When the disk cannot be read the
 * copy is tried, and fails on its own if it must.
 */
export function noRoomForBackup(databasePath: string, dir: string, read = (at: string) => statfsSync(at), upgradeDir = dirname(databasePath)): string | null {
  try {
    const size = [databasePath, `${databasePath}-wal`].reduce((sum, file) => sum + (existsSync(file) ? statSync(file).size : 0), 0);
    const at = nearestFolder(dir);
    const disk = read(at);
    const forUpgrade = statSync(at).dev === statSync(nearestFolder(upgradeDir)).dev ? size + 1_048_576 : 0;
    const free = disk.bavail * disk.bsize;
    const need = size + Math.max(64 * 1_048_576, Math.ceil(disk.blocks * disk.bsize * 0.1), forUpgrade);
    if (free >= need) return null;
    return `Not taken: a copy needs about ${Math.ceil(need / 1_048_576)} MB free in ${dir}, the database's size and room for it to keep working and be upgraded, and there are ${Math.floor(free / 1_048_576)} MB. Free space on that disk or keep fewer copies (VANTAGE_BACKUPS_KEPT).`;
  } catch { return null; }
}

/** The newest scheduled copy in the directory and when it was taken, by the time in its name; null when there is none. */
export function newestScheduledBackup(dir: string): { name: string; at: number } | null {
  const newest = scheduledFiles(dir).filter((f) => f.finished).at(-1);
  return newest ? { name: newest.name, at: newest.at } : null;
}

/** Removes the oldest scheduled copies beyond `keep`, each with its checksum file. Other files there are left alone. */
export function pruneScheduledBackups(dir: string, keep: number): number {
  const copies = scheduledFiles(dir).filter((f) => f.finished);
  let removed = 0;
  for (const f of copies.slice(0, Math.max(0, copies.length - keep))) if (removeCopy(join(dir, f.name))) removed += 1;
  return removed;
}

/** Removes what runs begun before `begunBefore` left when they were cut off. */
function removeUnfinished(dir: string, begunBefore: number) {
  for (const f of scheduledFiles(dir)) if (!f.finished && f.at < begunBefore) removeCopy(join(dir, f.name));
}
