/**
 * Answers several routers send alike. Types only: the server checks what it sends against them and the pages read them.
 */
import type { PermissionKey } from '../permissions.ts';

/** A change that answers only that it was made. */
export interface Ok { ok: true }

/** A change to someone's authority: their sessions end, so they pick it up when they sign in again. */
export interface SessionsRevoked { ok: true; sessionsRevoked: number }

/** "Why can they?" (ADR-0006): one grant behind someone's authority in a unit, and what it carries. */
export interface ExplainedSource {
  kind: 'role' | 'inherited' | 'owner' | 'org' | 'vantage';
  label: string;
  fromUnitId: string;
  fromUnitName: string | null;
  role: string | null;
  orgRole: string | null;
  expiresAt: string | null;
  permissions: PermissionKey[];
}
/** "Why can they?" for one unit: every grant behind what a person can do there. */
export interface UnitExplanation { unitId: string; unitName: string; permissions: PermissionKey[]; readsRecords: boolean; sources: ExplainedSource[] }

/**
 * A row the file could not be read into, with why. A spreadsheet import's preview and an error report's filing both
 * send it.
 */
export interface Rejection { source_row: number; reason: string; value?: string }

/** An access log a page at a time, newest first: `next` is the `before` of the page after it, null on the last. */
export interface AccessLogPage<Row> { rows: Row[]; next: number | null }
