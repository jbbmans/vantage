/** Bulk work is a bounded collection of the existing per-case operations, never a new source of credit. */
export const BULK_WORK_LIMIT = 100;
/** The most cases one delete or restore names; clearing the whole queue asks for all instead. */
export const BULK_DELETE_LIMIT = 1000;
/** The most Marines one roster change takes; it applies to all of them or none (ADR-0017 §7). */
export const BULK_PERSONNEL_LIMIT = 200;
export type BulkWorkAction = 'claim' | 'release' | 'assign';
export interface BulkWorkInput {
  action: BulkWorkAction;
  items: Array<{ id: string; version: number }>;
  to_user_id?: string;
  note?: string;
}
export interface BulkWorkResult {
  id: string;
  reference: string | null;
  ok: boolean;
  message: string;
  code?: string;
  replayed?: boolean;
  /** The document's version once this was applied: taking it back at this version never undoes work done since. */
  version?: number;
}
export interface BulkWorkResponse {
  results: BulkWorkResult[];
  succeeded: number;
  failed: number;
}
export interface HandoffCandidate { id: string; name: string; rank: string | null }
