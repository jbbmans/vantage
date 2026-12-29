import type { DiagnosisSummary, IssueHow } from '../caseDiagnosis.ts';
import type { WorkItemView } from '../caseView.ts';
import type { suggestProcedure } from '../procedures.ts';
import type { Procedure } from '../procedureTypes.ts';
import type { Rejection } from './common.ts';

/**
 * What the work router (server/routes/work.ts) answers, where shared/caseView.ts does not already say: the spreadsheet
 * intake, the queue, saved views, actions and a case's own entries. The server checks what it sends against these.
 */

// Spreadsheet intake (server/services/intake.ts)

// What the server sends at each step of the import wizard. Filing an error report (ADR-0021) uploads and inspects the
// same way, so it reads these too.

export type SourceKind = 'xlsx' | 'delimited';

/** An uploaded sheet as stored, without its bytes. POST /api/work/sources answers with it. */
export interface SourceFileRow {
  id: string; user_id: string; unit_id: string | null; visibility: string;
  filename: string; content_type: string; kind: SourceKind; byte_size: number; sha256: string;
  scan_status: 'quarantined' | 'clean' | 'rejected' | 'skipped'; scan_detail: string | null; scanner: string | null; scanned_at: string | null;
  notes: string; created_at: string; deleted_at: string | null;
}

/**
 * GET /api/work/sources: the newest hundred uploads the reader may see, their own and those shared with a unit whose
 * records they read, without their notes or content type.
 */
export type SourceFileListed = Omit<SourceFileRow, 'content_type' | 'notes' | 'deleted_at'>;

export interface SheetSummary { name: string; rows: number; columns: number; sample: string[][]; truncated: boolean }

/** GET /api/work/sources/:id: the upload, the first rows of each of its sheets, and what reading it noticed. */
export interface SourceInspection { source: SourceFileRow; sheets: SheetSummary[]; notes: string[] }

export interface NormalizedRow {
  source_row: number;
  natural_key: string;
  row_hash: string;
  title: string;
  reference: string | null;
  due_date: string | null;
  amount: number | null;
  amount_type: string | null;
  quantity: number | null;
  unit_label: string | null;
  state: string;
  data: Record<string, string>;
}

/** How many of the new rows read as each issue type, and from what (ADR-0022). A reading from words alone is a lead. */
export interface PreviewReading { issue: string | null; short: string | null; how: IssueHow | null; rows: number }

/** POST /api/work/imports/preview: what an import would do, row by row, before anything is written. */
export interface PreviewResult {
  headers: string[];
  sheet_name: string;
  total_rows: number;
  will_insert: NormalizedRow[];
  /** `changes`: the fields a row changes, then the heading of each changed column that none of those fields was read from. */
  will_update: Array<NormalizedRow & { existing_id: string; claimed_by: string | null; changes: string[]; revisions: Array<{ field: string; from: string | null; to: string | null }> }>;
  procedures?: Record<string, number>;
  readings: PreviewReading[];
  unchanged: number;
  rejections: Rejection[];
  /** Said once where every value of a mapped column went unread (all the due dates, say): what it holds, and what is read. */
  column_warnings: string[];
  notes: string[];
}

/** An import job as stored. GET /api/work/imports answers the reader's last fifty, GET /api/work/imports/:id one. */
export interface ImportJobRow {
  id: string; source_file_id: string; user_id: string; unit_id: string | null; visibility: string;
  sheet_name: string; header_row: number; mapping: string; key_columns: string;
  status: string; total_rows: number; processed_rows: number; inserted_rows: number; updated_rows: number;
  unchanged_rows: number; rejected_rows: number; rejections: string; error: string | null; idempotency_key: string | null;
  started_at: string | null; finished_at: string | null; created_at: string; updated_at: string;
}

/** POST /api/work/imports: the job. A run says how many new cases took a procedure; a retry of one already run does not. */
export interface ImportJobResult extends ImportJobRow { procedures_applied?: number }

// The queue (server/services/work.ts)

/** A row of the queue: the work, who holds it, and its project where the reader may see it. */
export interface WorkQueueEntry extends WorkItemView {
  holder_name: string | null;
  holder_rank: string | null;
  project_name: string | null;
}

/** A row of GET /api/work/items: a queue row and the case diagnoser's one-line reading of it (ADR-0022). */
export interface WorkItemListEntry extends WorkQueueEntry { diagnosis: DiagnosisSummary }

/** A page of the queue. GET /api/work/items sends each row with its reading; the search box reads them without one. */
export interface WorkItemList<Entry extends WorkQueueEntry = WorkItemListEntry> {
  total: number;
  /** Of `total`, how many the reader holds. */
  held_by_me: number;
  limit: number; offset: number; items: Entry[];
}

/** One thing someone recorded doing on a piece of work, kept beside the case's sealed history. */
export interface WorkActionRow {
  id: string; work_item_id: string; user_id: string; unit_id: string | null; kind: string; note: string | null; occurred_at: string;
  quantity: number | null; unit_label: string | null; dollar_amount: number | null; dollar_type: string | null;
  activity_id: string | null; idempotency_key: string | null; created_at: string;
}

/** What an action takes at most, in characters. `entry` is what of its note the record entry drafted from it can hold. */
export const ACTION_LIMITS = { note: 5000, entry: 2000, unit_label: 60 } as const;

/** Why a note cannot be recorded as it stands, said on the form before it is sent and by the server that refuses it. */
export function actionNoteProblem(length: number, intoRecord: boolean): string | undefined {
  if (length > ACTION_LIMITS.note) return `This takes ${ACTION_LIMITS.note.toLocaleString('en-US')} characters at most. Shorten what happened.`;
  if (intoRecord && length > ACTION_LIMITS.entry) return `Your own record takes ${ACTION_LIMITS.entry.toLocaleString('en-US')} characters at most. Shorten what happened, or untick “Also add this to my own record” to keep all of it on the document.`;
  return undefined;
}

/** POST /api/work/items/:id/actions: the action, the work after it, and the record entry drafted from it, if any. */
export interface WorkActionResult { action: WorkActionRow; item: WorkItemView; activity_id: string | null; replayed: boolean }

/** POST /api/work/items/delete: what was deleted, and what was refused with why. */
export interface DeleteWorkResult { deleted: string[]; refused: Array<{ id: string; reason: string }> }
/** POST /api/work/items/restore: what came back, and what could not with why. */
export interface RestoreWorkResult { restored: string[]; refused: Array<{ id: string; reason: string }> }
/** GET /api/work/clearable: what deleting every case in the reader's queue would take, read before they confirm it. */
export interface ClearQueuePreview {
  /** Cases that would be deleted. */
  count: number;
  /** Of those, the ones closed already. */
  closed: number;
  /** Cases the reader sees that would stay, because deleting them is not theirs to do. */
  kept: number;
  /** Of those deleted, open work in somebody else's hands, by holder, most first. Each holder is told when it goes. */
  held_by_others: Array<{ user_id: string; name: string; count: number }>;
}

/** A case deleted in the last 30 days that the reader may restore. */
export interface DeletedWorkEntry {
  id: string; reference: string | null; natural_key: string | null; title: string; amount: WorkItemView['amount']; unit_id: string | null;
  deleted_at: string; restorable_until: string;
}
/** GET /api/work/deleted: the newest of them, and how many there are in all. */
export interface DeletedWork { items: DeletedWorkEntry[]; total: number }

/** A saved arrangement of the workbench as stored, its filters JSON text. Saving one answers with it. */
export interface WorkViewRow { id: string; user_id: string; unit_id: string | null; name: string; shared: number; config: string; created_at: string; updated_at: string }

/** A saved view as GET /api/work/views lists it, its filters read back. */
export interface WorkView extends Omit<WorkViewRow, 'config'> { config: Record<string, unknown> }

// A case's history (server/services/cases.ts)

/** An entry in a case's sealed history as stored, its body JSON text. Recording an entry or a calculation answers with it. */
export interface WorkEventRow {
  id: string; work_item_id: string; unit_id: string | null; actor_id: string | null; kind: string; step: string | null;
  subject_id: string | null; body: string; supersedes_id: string | null; correlation_id: string | null;
  idempotency_key: string | null; occurred_at: string; created_at: string;
}

/** POST /api/work/items/:id/entries: the entry, or the one an earlier request with the same key recorded. */
export interface CaseEntryResult { event: WorkEventRow; replayed: boolean }

/** GET /api/work/items/:id/suggestion: the procedure the work's own words point to, and why, or null. */
export type ProcedureSuggestion = ReturnType<typeof suggestProcedure>;

/** GET /api/work/procedures: each procedure at its newest version, its steps counted, and the versions on file. */
export interface ProcedureListEntry extends Pick<Procedure, 'key' | 'version' | 'title' | 'short' | 'family' | 'trigger' | 'objective' | 'authority'> {
  references: string[];
  steps: number;
  versions: string[];
}

/** GET /api/work/procedures/:key: a procedure at its newest version and every version on file. */
export interface ProcedureVersions { current: Procedure; versions: Procedure[] }
