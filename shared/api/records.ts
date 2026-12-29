import type { RecordRows } from '../types.ts';
import type { Ok } from './common.ts';

/**
 * What the records router (/api/records) answers besides a list of rows, each defined once for the server that sends it
 * and the client that reads it.
 */

/** Where an imported record came from, and by whose word (ADR-0019). The author is left out of an anonymized duty. */
export interface RecordImportOrigin { at: string; filename: string | null; author: string | null }

/** GET /api/records/:table/:id: the record as its list gives it, and where it came from if an import brought it in. */
export type RecordRead<S extends keyof RecordRows> = RecordRows[S] & { imported?: RecordImportOrigin };

/** A record put in the bin, or an entry its owner kept as an activity: which one. */
export interface OkId extends Ok { id: string }

/**
 * POST /api/records/activities/import: how many entries were added and updated, which rows of the request were exact
 * duplicates and skipped (their positions), and how many read like an award or training, to move from Activities.
 */
export interface ActivityImportResult { created: number; updated: number; duplicates: number; duplicateRows: number[]; elsewhere: number }

/** One entry a goal counted (GET /api/records/goals/:id/contributors): by title, day and amount. */
export interface GoalContributor { table: string; id: string; date: string; title: string; value: number; unit: string; /** Whether it is the reader's own: a course opens only for the Marine who took it. */ own: boolean }
