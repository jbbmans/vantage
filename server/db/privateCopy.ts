import { existsSync, chmodSync, rmSync, writeFileSync, openSync, closeSync, fchmodSync, readSync, writeSync } from 'node:fs';

/**
 * Copies of a database file that are the service's alone from their first byte (ADR-0040).
 */

/**
 * A copy of a database that is the service's alone from its first page (ADR-0040): the file is made owner-only before
 * SQLite writes a byte to it, so no other account on the host reads the copy while it is drawn, and a copy that fails is
 * removed when this call made the file. Every copy the service or its scripts take comes through here.
 */
export async function backupDatabase(db: { backup: (destination: string) => Promise<unknown> }, dest: string): Promise<void> {
  const existed = existsSync(dest);
  writeFileSync(dest, '', { flag: 'a', mode: 0o600 });
  chmodSync(dest, 0o600);
  try { await db.backup(dest); }
  catch (error) {
    if (!existed) for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(`${dest}${suffix}`, { force: true });
    throw error;
  }
  chmodSync(dest, 0o600);
}

/**
 * A database file copied as its bytes, for one SQLite cannot read through (ADR-0040): owner-only before the first byte,
 * whatever the source's mode, since copyFile gives the copy the source's permissions. A copy that fails is removed.
 * Closing any descriptor on a file drops every POSIX lock this process holds on it, a SQLite lock included, so a copy
 * of a database this process holds locked passes `keepOpen`: the source's descriptor is added to it, still open, for
 * the caller to close once the lock may go.
 */
export function copyFilePrivate(src: string, dest: string, keepOpen?: number[]): void {
  const out = openSync(dest, 'w', 0o600);
  try {
    fchmodSync(out, 0o600);
    const input = openSync(src, 'r');
    keepOpen?.push(input);
    try {
      const chunk = Buffer.allocUnsafe(1 << 20);
      for (let n = readSync(input, chunk, 0, chunk.length, 0), at = 0; n > 0; at += n, n = readSync(input, chunk, 0, chunk.length, at)) {
        for (let w = 0; w < n;) w += writeSync(out, chunk, w, n - w);
      }
    } finally { if (!keepOpen) closeSync(input); }
  } catch (error) {
    closeSync(out);
    rmSync(dest, { force: true });
    throw error;
  }
  closeSync(out);
}
