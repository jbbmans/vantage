import type { Request, Response } from 'express';
import type { SessionUser } from '../context.ts';
import type { OrgPermission, PlatformPermission } from '../../shared/permissions.ts';
import { scopeFor, type Scope } from '../authz/scope.ts';
import { freshAuthority, freshConfirmedAuthority, freshOrgAuthority, freshPlatformAuthority } from '../auth/fresh.ts';
import { tooMany } from '../lib/errors.ts';
import { Spool } from '../lib/spool.ts';
import { attachmentDisposition } from './attachments.ts';

/**
 * The export lane (ADR-0057): every data export and the service archive leave through here. Files are drawn one at a time
 * in a process, behind those already waiting; each is drawn into a spool, decided again before it leaves, audited once and
 * sent with its length. The database backup keeps its own streamed, checked path (ADR-0041).
 */

/**
 * How many exports may wait while one is drawn. A file is read and drawn in long stretches, so exports run one at a time
 * in a process, and past this many waiting a reader is asked to try again shortly.
 */
export const EXPORTS_WAITING = 8;
/** How many of one person's files may be in the line at once: one more is refused at once (429 `exports_busy`) until one of these is drawn. */
export const EXPORTS_PER_PERSON = 2;

let exportTail: Promise<unknown> = Promise.resolve();
let exportsInLine = 0;
const inLineFor = new Map<string, number>();

/**
 * Runs one export after those already in line, or refuses it at once when the line is full or `person` already has
 * EXPORTS_PER_PERSON files in it. The refusal is thrown, not returned, so nothing is queued for it.
 */
export function inExportLine<T>(work: () => Promise<T>, person?: string): Promise<T> {
  if (exportsInLine > EXPORTS_WAITING) throw tooMany('Vantage is preparing other files. Try again in a few seconds.', 5, 'exports_busy');
  const theirs = person ? inLineFor.get(person) ?? 0 : 0;
  if (person && theirs >= EXPORTS_PER_PERSON) throw tooMany(`${EXPORTS_PER_PERSON} of your files are being prepared. Try again once one has downloaded.`, 5, 'exports_busy');
  exportsInLine += 1;
  if (person) inLineFor.set(person, theirs + 1);
  const run = exportTail.then(work);
  exportTail = run.catch(() => undefined);
  return run.finally(() => {
    exportsInLine -= 1;
    if (!person) return;
    const left = (inLineFor.get(person) ?? 1) - 1;
    if (left > 0) inLineFor.set(person, left);
    else inLineFor.delete(person);
  });
}

/**
 * What a reader must still hold when the file's turn comes and once it is drawn (ADR-0035): a live session; a live and
 * still confirmed one; a Vantage Administrator permission; or one of a Unit Instance's permissions.
 */
export type ExportAuthority = 'session' | 'confirmed' | { platform: PlatformPermission } | { org: string; permissions: readonly OrgPermission[] };

/** The reader as they stand at a moment of the export: their account read again, and a scope built afresh. */
export interface Authority { user: SessionUser; scope: Scope }

/** A file drawn into its spool, and what remains to decide and do before it leaves. */
export interface DrawnFile {
  filename: string;
  contentType: string;
  /** Headers of its own, such as how many of a table's rows a CSV holds. */
  headers?: Record<string, string>;
  /** On the authority read after drawing: the reader still holds everything the file holds, or this throws and it stays. */
  stillHeld?: (after: Authority) => void;
  /** The file's audit entry or entries, written once, just before it leaves, and never for a file that does not. */
  audit: () => void;
  /** What else happens once it leaves, such as telling the other Lead Vantage Administrators an archive went out. */
  sent?: () => void;
}

export interface ExportJob {
  authority: ExportAuthority;
  /**
   * At the file's turn, on the authority read then: decides the route's own rule again (what the reader may take now, not
   * what they could when they asked) and draws the file into the spool.
   */
  draw: (spool: Spool, turn: Authority) => Promise<DrawnFile>;
}

function authorityNow(req: Request, authority: ExportAuthority): Authority {
  const now = authorityRead(req, authority);
  // The account is read again, but the file still goes to the page that asked: its days are that page's (zoneOf).
  if (req.user.deviceZone) now.user.deviceZone = req.user.deviceZone;
  return now;
}

function authorityRead(req: Request, authority: ExportAuthority): Authority {
  const { ctx, sessionId, user } = req;
  if (authority === 'session') return freshAuthority(ctx, sessionId, user.id);
  if (authority === 'confirmed') return freshConfirmedAuthority(ctx, sessionId, user.id);
  if ('platform' in authority) {
    const now = freshPlatformAuthority(ctx, sessionId, user.id, authority.platform);
    return { user: now, scope: scopeFor(ctx, now) };
  }
  return freshOrgAuthority(ctx, sessionId, user.id, authority.org, authority.permissions);
}

/** A file's Content-Disposition: the plain form for the names Vantage makes, the RFC 8187 form for any other. */
export function fileDisposition(filename: string): string {
  return /^[\x20-\x7e]+$/.test(filename) && !/["\\]/.test(filename) ? `attachment; filename="${filename}"` : attachmentDisposition(filename);
}

/**
 * Sends one export through the lane. The route has already decided, on the request, that its reader may ask for it; here
 * it waits its turn, is decided again and drawn, decided once more, audited and sent:
 *
 * - A reader who left (their connection closed) is skipped at their turn, or their drawn file dropped: never sent, never
 *   audited as sent.
 * - A session, account, role or permission that ended while it waited or was drawn ends the export with the answer a new
 *   request would get, before any byte of the file leaves (ADR-0035).
 * - The file is spooled, so its length is sent with it and a large one is streamed from disk with backpressure; the spool
 *   is removed once sent, refused or dropped.
 */
export async function sendExport(req: Request, res: Response, job: ExportJob): Promise<void> {
  let gone = false;
  res.on('close', () => { if (!res.writableEnded) gone = true; });
  const spool = new Spool();
  try {
    const drawn = await inExportLine(async () => {
      if (gone) return null;
      const file = await job.draw(spool, authorityNow(req, job.authority));
      await spool.finish();
      // Drawing awaits, so before any of it leaves the reader is asked again: for the authority the route needs, for every
      // export, and by the job's own rule for everything the file holds.
      const after = authorityNow(req, job.authority);
      file.stillHeld?.(after);
      return file;
    }, req.user.id);
    if (!drawn || gone) { res.end(); return; }
    // Audited before any of the file's headers is set, so an entry that cannot be written answers as a plain error.
    drawn.audit();
    drawn.sent?.();
    const headers: Record<string, string> = { 'Content-Type': drawn.contentType, 'Content-Disposition': fileDisposition(drawn.filename), 'Content-Length': String(spool.bytes), ...drawn.headers };
    const had = Object.keys(headers).map((name) => [name, res.getHeader(name)] as const);
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    try {
      await spool.send(res);
    } catch (error) {
      // Nothing left: the answer is an error, carrying none of the file's headers and every header it had before.
      for (const [name, value] of had) {
        if (value === undefined) res.removeHeader(name);
        else res.setHeader(name, value);
      }
      throw error;
    }
  } finally {
    await spool.discard();
  }
}
