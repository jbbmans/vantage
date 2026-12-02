import { randomBytes } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync, rmSync } from 'node:fs';
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

/** What a spool holds in memory before it moves to a file of its own. */
export const SPOOL_IN_MEMORY = 8 * 1024 * 1024;
/** Once on disk, how much it gathers before each write. */
const SPOOL_FLUSH = 1024 * 1024;
/** The directories spools are written in; a backup's copy is drawn under another prefix (vantage-backup-). */
export const SPOOL_PREFIX = 'vantage-export-';
/**
 * What this run of the service puts after the prefix: its process number and a mark of its own, so a sweep knows a spool
 * a stopped process left (its process is gone, or the number is this one's but the mark is not) from one being drawn.
 */
export const SPOOL_OWNER = `${process.pid}-${randomBytes(4).toString('hex')}`;
/** The directories of this process's spools that are being drawn or sent now: a sweep never removes one of them. */
const live = new Set<string>();

/** A turn of the event loop: a long read or write gives way here, so other requests are answered meanwhile. */
export const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * A file being drawn for download (ADR-0057). It is held in memory up to SPOOL_IN_MEMORY, then written to a file in a
 * directory only this service can open, and sent from there with backpressure. Its length is known before the first byte
 * leaves, so a download cut short is never saved as a whole file. Discarding it removes the file and its directory.
 */
export class Spool {
  /** Every byte written so far. */
  bytes = 0;
  #chunks: Buffer[] = [];
  #held = 0;
  #dir: string | null = null;
  #path: string | null = null;
  #file: FileHandle | null = null;

  async write(data: string | Uint8Array): Promise<void> {
    const chunk = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!chunk.length) return;
    this.#chunks.push(chunk);
    this.#held += chunk.length;
    this.bytes += chunk.length;
    if (this.#file ? this.#held >= SPOOL_FLUSH : this.bytes > SPOOL_IN_MEMORY) await this.#flush();
  }

  /** Whether it moved to disk. */
  get onDisk() { return this.#path !== null; }

  async #flush(): Promise<void> {
    if (!this.#held) return;
    if (!this.#file) {
      // mkdtemp makes the directory 0700; the file in it is 0600 and created anew.
      this.#dir = await mkdtemp(join(tmpdir(), `${SPOOL_PREFIX}${SPOOL_OWNER}-`));
      live.add(this.#dir);
      this.#path = join(this.#dir, 'file');
      this.#file = await open(this.#path, 'wx', 0o600);
    }
    const data = this.#chunks.length === 1 ? this.#chunks[0] : Buffer.concat(this.#chunks, this.#held);
    this.#chunks = [];
    this.#held = 0;
    for (let at = 0; at < data.length;) at += (await this.#file.write(data, at, data.length - at)).bytesWritten;
  }

  /** Everything written is on disk, or in memory, and the file is closed. */
  async finish(): Promise<void> {
    if (!this.#file) return;
    await this.#flush();
    await this.#file.close();
    this.#file = null;
  }

  /** Sends what it holds as the response body. A reader who leaves partway ends the send; nothing more is written. */
  async send(res: ServerResponse): Promise<void> {
    await this.finish();
    if (!this.#path) {
      res.end(this.#chunks.length === 1 ? this.#chunks[0] : Buffer.concat(this.#chunks, this.#held));
      return;
    }
    try {
      await pipeline(createReadStream(this.#path), res);
    } catch (error) {
      if (!res.headersSent) throw error;
      // Part of it left: the connection is ended, so the reader's copy is short of its stated length and is not saved whole.
      res.destroy();
    }
  }

  /** Drops what it holds, its file and its directory with it. */
  async discard(): Promise<void> {
    this.#chunks = [];
    this.#held = 0;
    const file = this.#file;
    this.#file = null;
    if (file) await file.close().catch(() => undefined);
    const dir = this.#dir;
    this.#dir = null;
    this.#path = null;
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      live.delete(dir);
    }
  }
}

/**
 * Whether the run that wrote a spool has stopped: another run of the service under this process's number, or a process
 * that is no longer running. A spool of this run that is not live here (its directory made a moment before it was
 * marked live) is never taken for a stopped one; nor is one whose process cannot be asked.
 */
function ownerStopped(name: string): boolean {
  const owner = /^(\d+)-([0-9a-f]+)-/.exec(name.slice(SPOOL_PREFIX.length));
  if (!owner) return false;
  if (Number(owner[1]) === process.pid) return `${owner[1]}-${owner[2]}` !== SPOOL_OWNER;
  try {
    process.kill(Number(owner[1]), 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/**
 * Removes spools a stopped process left behind: a crash or a forced stop between drawing a file and discarding it would
 * otherwise leave a copy of someone's records in the temporary directory. Run when the server starts and every hour. A
 * spool whose run has stopped goes at once; any other goes once older than `olderThanMs`, unless this process is drawing
 * or sending it now, so a spool another running process is drawing stays. Only what a spool is, a directory of this
 * account's that no other account may open (as mkdtemp makes it), is ever removed: anything else with the name, a link,
 * a file or another account's directory, is left alone, so no other account can steer what the removal reaches.
 * Returns how many it removed.
 */
export function sweepSpools(olderThanMs = 60 * 60_000, root = tmpdir()): number {
  let removed = 0;
  let names: string[] = [];
  try { names = readdirSync(root); } catch { return 0; }
  for (const name of names) {
    if (!name.startsWith(SPOOL_PREFIX)) continue;
    const path = join(root, name);
    if (live.has(path)) continue;
    try {
      const entry = lstatSync(path);
      if (!entry.isDirectory() || entry.uid !== process.getuid?.() || (entry.mode & 0o077) !== 0) continue;
      if (!ownerStopped(name) && Date.now() - entry.mtimeMs < olderThanMs) continue;
      rmSync(path, { recursive: true, force: true });
      removed += 1;
    } catch { /* gone already, or not ours to remove */ }
  }
  return removed;
}
