import { createHash } from 'node:crypto';
import { databaseRoom } from '../db/size.ts';
import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { assertSameInstance, can, isMember, PERMISSIONS, scopeFor } from '../authz/scope.ts';
import { sessionStands } from '../auth/sessions.ts';
import { record } from './telemetry.ts';
import { HttpError, badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors.ts';
import { newId, now } from '../lib/ids.ts';
import { readWorkbook, readDelimited, sniffDelimiter, WorkbookError } from '../lib/workbook.ts';
import { ZipError } from '../lib/zip.ts';
import { appendEvent, applyProcedure, caseEventsOf, eventsFor, procedureOf, seedBody, type Seed } from './cases.ts';
import { tellReviewersCorrected } from './comments.ts';
import { CLOSED_STAGES, STATE_TO_STAGE, type ProcedurePick } from '../../shared/caseModel.ts';
import { PROCEDURES, fieldsOf, standing, suggestProcedure } from '../../shared/procedures.ts';
import { diagnose } from '../../shared/fmra/diagnose.ts';
import { toCents } from '../../shared/money.ts';
import { methodFromText, type MethodKey } from '../../shared/fmra/methods.ts';
import { issueReading, type SheetField } from '../../shared/caseDiagnosis.ts';
import { zonedDay } from '../lib/clock.ts';
import { zoneOf } from '../lib/zone.ts';
import type { Scanner } from './scanner.ts';
import { heldUsersClause, holdState, recordDispositionRun } from './holds.ts';
import { governingInstance, isWithheld } from './instanceFlags.ts';
import { infrastructureFileProblem } from '../../shared/dataTransfer.ts';
import { limitOf } from './limits.ts';
import { formatFileSize } from '../../shared/attachments.ts';
import { KEY_SEPARATOR, keyText } from '../../shared/documentName.ts';
import type {
  ImportJobResult, ImportJobRow, NormalizedRow, PreviewReading, PreviewResult, SheetSummary, SourceFileRow, SourceKind,
} from '../../shared/api/work.ts';
import { headingProblem, workHeaders } from '../../shared/workColumns.ts';
import type { Rejection } from '../../shared/api/common.ts';
import { beginsAsTotal, isDayFirstDate, isTotalsLabel, readSheetAmount, readSheetDate, readSheetQuantity, showsNoFigure, type FigureProblem } from '../../shared/sheetValues.ts';

export type { ImportJobRow, NormalizedRow, PreviewReading, PreviewResult, Rejection, SheetSummary, SourceFileRow, SourceKind };

export const SUPPORTED = {
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
  delimited: ['text/csv', 'text/plain', 'text/tab-separated-values', 'application/csv'],
};

const OOXML_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

export function classifyUpload(filename: string, contentType: string, buffer: Buffer): SourceKind {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (buffer.subarray(0, 4).equals(OLE_MAGIC) || ext === 'xls') {
    throw badRequest('This is an older .xls workbook. Open it in Excel and save it as .xlsx, then upload that.');
  }
  if (ext === 'xlsx' || ext === 'xlsm' || SUPPORTED.xlsx.includes(contentType)) {
    // The extension is a claim; the magic bytes are the fact.
    if (!buffer.subarray(0, 4).equals(OOXML_MAGIC)) throw badRequest('This file is named like a workbook but is not one. Re-save it from Excel and try again.');
    return 'xlsx';
  }
  if (['csv', 'tsv', 'txt'].includes(ext) || SUPPORTED.delimited.includes(contentType)) {
    if (buffer.subarray(0, 4).equals(OOXML_MAGIC)) throw badRequest('This file is named like a text file but is actually a workbook. Rename it with an .xlsx extension.');
    return 'delimited';
  }
  throw badRequest('Vantage reads .xlsx workbooks and delimited text files (.csv, .tsv). Export your data as one of those.');
}

function assertCanPlace(scope: Scope, unitId: string | null, visibility: string) {
  if (visibility === 'private') return;
  if (!unitId) throw badRequest('Choose the unit this work belongs to before sharing it.');
  if (!isMember(scope, unitId)) throw forbidden('You are not a member of that unit.');
}

export function storedBytesFor(ctx: AppContext, userId: string): number {
  const row = ctx.db.prepare('SELECT COALESCE(SUM(byte_size), 0) AS n FROM source_files WHERE user_id = ?').get(userId) as { n: number };
  return Number(row.n) || 0;
}

export function assertCapacity(ctx: AppContext, userId: string, incoming: number) {
  if (incoming >= databaseRoom(ctx.db, ctx.config.limits.maxDatabaseBytes)) {
    throw new HttpError(507, 'The database is too close to its safety threshold to take another upload. Ask a Vantage Administrator about its limit.', 'database_capacity');
  }
  const held = storedBytesFor(ctx, userId);
  const quota = limitOf(ctx, 'intakeBytesPerUser');
  if (held + incoming > quota) {
    // Nobody removes an upload by hand: its bytes go by age (pruneSources), or never where the deployment keeps them. A
    // Vantage Administrator sees the limit, and only the hosting team raises it past the deployment's own.
    const next = ctx.config.intake.retainDays ? 'Older files are cleared after a time. To upload sooner' : 'To upload more';
    throw new HttpError(507, `You are holding ${Math.round(held / 1_048_576)} MB of uploaded workbooks, and the limit here is ${Math.round(quota / 1_048_576)} MB. ${next}, ask a Vantage Administrator about the limit.`, 'storage_quota');
  }
}

/**
 * Files the scanner rejected before their bytes were discarded at once (uploadSource) still hold them: released here,
 * whatever their age and whether or not a retention window is set. A legal hold keeps them as it keeps any source.
 */
function releaseRejectedSources(ctx: AppContext): number {
  const due = (ctx.db.prepare("SELECT COUNT(*) AS n FROM source_files WHERE scan_status = 'rejected' AND byte_size > 0").get() as { n: number }).n;
  if (!due) return 0;
  const holds = holdState(ctx);
  if (holds.instance || holds.types.has('source_files') || holds.types.has('work_items')) return 0;
  const users = heldUsersClause(holds);
  const acted = Number(ctx.db.prepare(`UPDATE source_files SET content = zeroblob(0), byte_size = 0 WHERE scan_status = 'rejected' AND byte_size > 0${users.sql}`).run(...users.params).changes || 0);
  if (acted) recordDispositionRun(ctx, { actorId: null, recordType: 'source_files', disposition: 'destroy', eligible: due, acted, held: due - acted, detail: 'bytes of files the malware scanner rejected released; rows, hashes and verdicts kept' });
  return acted;
}

export function pruneSources(ctx: AppContext): number {
  const rejected = releaseRejectedSources(ctx);
  const days = ctx.config.intake.retainDays;
  if (!days) return rejected;
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const holds = holdState(ctx);
  const due = (ctx.db.prepare('SELECT COUNT(*) AS n FROM source_files WHERE created_at < ? AND byte_size > 0').get(cutoff) as { n: number }).n;
  // A rejected file's bytes went when it was rejected. Its row leaves the source list at the age a released source's does.
  const REJECTED_ROWS = "created_at < ? AND scan_status = 'rejected' AND byte_size = 0 AND deleted_at IS NULL";
  const listed = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM source_files WHERE ${REJECTED_ROWS}`).get(cutoff) as { n: number }).n;
  if (!due && !listed) return rejected;
  const typeHeld = holds.types.has('source_files') || holds.types.has('work_items');
  if (holds.instance || typeHeld) {
    if (due) recordDispositionRun(ctx, { actorId: null, recordType: 'source_files', disposition: 'destroy', eligible: 0, acted: 0, held: due, detail: holds.instance ? 'source bytes kept: an instance-wide legal hold is open' : 'source bytes kept: a hold covers imported work' });
    return rejected;
  }
  const users = heldUsersClause(holds);
  if (listed) ctx.db.prepare(`UPDATE source_files SET deleted_at = ? WHERE ${REJECTED_ROWS}${users.sql}`).run(now(), cutoff, ...users.params);
  if (!due) return rejected;
  const held = users.params.length ? (ctx.db.prepare(`SELECT COUNT(*) AS n FROM source_files WHERE created_at < ? AND byte_size > 0${users.onlySql}`).get(cutoff, ...users.params) as { n: number }).n : 0;
  const result = ctx.db.prepare(
    `UPDATE source_files SET content = zeroblob(0), byte_size = 0, deleted_at = COALESCE(deleted_at, ?), notes = COALESCE(notes, '') || ' Bytes released after the retention window.' WHERE created_at < ? AND byte_size > 0${users.sql}`
  ).run(now(), cutoff, ...users.params);
  const acted = Number(result.changes || 0);
  recordDispositionRun(ctx, { actorId: null, recordType: 'source_files', disposition: 'destroy', eligible: due - held, acted, held, detail: `source bytes released after ${days} days; rows, hashes and imported work kept` });
  return acted + rejected;
}

/** Vantage can turn spreadsheet intake off for one Unit Instance (ADR-0014): uploads and imports into it are refused. */
export function assertIntakeOn(ctx: AppContext, unitId: string | null, userId: string) {
  if (isWithheld(ctx, governingInstance(ctx, unitId, userId), 'intake')) throw forbidden('Vantage has turned spreadsheet intake off for this Unit Instance.', 'feature_withheld');
}

export async function uploadSource(
  ctx: AppContext,
  user: SessionUser,
  scope: Scope,
  scanner: Scanner,
  input: { filename: string; contentType: string; buffer: Buffer; unitId: string | null; visibility: 'private' | 'unit' },
  /** The session that sent the file: it must still be live when the scan answers (ADR-0035). */
  sessionId: string | null,
  /** Writes the audit entry, kept with what the scan said of the file; when it cannot be, the file is not kept. */
  recorded: (file: SourceFileRow) => void,
): Promise<SourceFileRow> {
  if (!ctx.config.intake.enabled) throw badRequest('Importing work is switched off on this instance.');
  if (!input.buffer.length) throw badRequest('That file is empty.');
  // An infrastructure backup is never a source: it would file every Unit Instance's data with one unit (ADR-0014).
  const backup = infrastructureFileProblem(input.buffer);
  if (backup) throw badRequest(backup, { code: 'infrastructure_file' });
  const maxBytes = limitOf(ctx, 'intakeMaxBytes');
  if (input.buffer.length > maxBytes) {
    throw badRequest(`That file is ${formatFileSize(input.buffer.length)}. The limit here is ${formatFileSize(maxBytes)}.`);
  }
  assertCanPlace(scope, input.unitId, input.visibility);
  // After the placement check, so whether a feature is withheld is told only to someone who may place work there.
  assertIntakeOn(ctx, input.unitId, user.id);
  assertCapacity(ctx, user.id, input.buffer.length);

  const kind = classifyUpload(input.filename, input.contentType, input.buffer);
  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const id = newId();
  const at = now();

  ctx.db.prepare(
    `INSERT INTO source_files (id, user_id, unit_id, visibility, filename, content_type, kind, byte_size, sha256, scan_status, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'quarantined', ?, ?)`
  ).run(id, user.id, input.unitId, input.visibility, input.filename.slice(0, 255), input.contentType.slice(0, 120), kind, input.buffer.length, sha256, input.buffer, at);

  const verdict = await scanner.scan(input.buffer, input.filename);
  // The scan awaits (ADR-0035). The session that sent the file must still be live, and its sender still able to place
  // work where they asked and still let to import there, read afresh; otherwise the quarantined copy goes too.
  try {
    if (!sessionStands(ctx, sessionId, user.id)) throw unauthorized();
    assertCanPlace(scopeFor(ctx, user), input.unitId, input.visibility);
    assertIntakeOn(ctx, input.unitId, user.id);
  } catch (error) {
    ctx.db.prepare('DELETE FROM source_files WHERE id = ?').run(id);
    throw error;
  }
  if (verdict.verdict === 'skipped' && ctx.config.intake.scanRequired) {
    ctx.db.prepare('DELETE FROM source_files WHERE id = ?').run(id);
    throw new HttpError(503, `${verdict.detail} This instance accepts only scanned files; try again shortly or ask your administrator.`, 'scan_unavailable');
  }
  // What the scanner rejected is not kept. Its row stays, with its hash and what was found, so its sender and the trail
  // can say which file it was; the bytes go now, rather than wait out the retention window in the database, in every
  // backup of it and in the service archive.
  const discard = verdict.verdict === 'rejected' ? ', content = zeroblob(0), byte_size = 0' : '';
  let file: SourceFileRow;
  try {
    file = ctx.db.transaction(() => {
      ctx.db.prepare(`UPDATE source_files SET scan_status = ?, scan_detail = ?, scanner = ?, scanned_at = ?${discard} WHERE id = ?`)
        .run(verdict.verdict, verdict.detail, verdict.scanner, now(), id);
      const kept = getSource(ctx, id)!;
      recorded(kept);
      return kept;
    }).immediate();
  } catch (error) {
    ctx.db.prepare('DELETE FROM source_files WHERE id = ?').run(id);
    throw error;
  }

  record(ctx, 'import.uploaded', {
    format: kind === 'xlsx' ? 'xlsx' : kind === 'delimited' ? 'csv' : 'other',
    bytes: input.buffer.length,
    scan: verdict.verdict === 'clean' ? 'clean' : verdict.verdict === 'rejected' ? 'infected' : verdict.verdict === 'skipped' ? 'skipped' : 'error',
  }, { id: user.id });
  return file;
}

export function getSource(ctx: AppContext, id: string): SourceFileRow | null {
  return (ctx.db.prepare(
    `SELECT id, user_id, unit_id, visibility, filename, content_type, kind, byte_size, sha256, scan_status, scan_detail, scanner, scanned_at, notes, created_at, deleted_at
       FROM source_files WHERE id = ? AND deleted_at IS NULL`
  ).get(id) as SourceFileRow | undefined) || null;
}

export function readableSource(ctx: AppContext, user: SessionUser, scope: Scope, id: string): SourceFileRow {
  const row = getSource(ctx, id);
  if (!row) throw notFound('No such upload.');
  if (row.user_id === user.id) return row;
  if (row.visibility === 'unit' && row.unit_id && can(scope, PERMISSIONS.VIEW_RECORDS, row.unit_id)) return row;
  throw forbidden('That upload is not yours to open.');
}

function sourceBytes(ctx: AppContext, id: string): Buffer {
  const row = ctx.db.prepare('SELECT content FROM source_files WHERE id = ? AND deleted_at IS NULL').get(id) as { content: Buffer } | undefined;
  if (!row) throw notFound('No such upload.');
  return row.content;
}

export function inspectSource(ctx: AppContext, row: SourceFileRow): { sheets: SheetSummary[]; notes: string[] } {
  if (row.scan_status === 'quarantined') throw conflict('This upload is still being scanned. Try again in a moment.');
  if (row.scan_status === 'rejected') throw forbidden('The malware scanner rejected this upload, so Vantage will not open it.');

  const buffer = sourceBytes(ctx, row.id);
  const limits = { maxRows: ctx.config.intake.maxRows, maxColumns: ctx.config.intake.maxColumns };
  try {
    if (row.kind === 'xlsx') {
      const wb = readWorkbook(buffer, limits);
      return {
        notes: wb.notes,
        sheets: wb.sheets.map((s) => ({
          name: s.name, rows: s.rows.length, truncated: s.truncated,
          columns: s.rows.reduce((n, r) => Math.max(n, r.length), 0),
          sample: s.rows.slice(0, 20),
        })),
      };
    }
    const text = buffer.toString('utf8');
    const all = readDelimited(text, sniffDelimiter(text));
    const rows = all.slice(0, limits.maxRows);
    // A delimited file longer than the intake reads is cut as a workbook's sheet is, and says so as a sheet does.
    return {
      notes: [],
      sheets: [{ name: row.filename, rows: rows.length, truncated: all.length > rows.length, columns: rows.reduce((n, r) => Math.max(n, r.length), 0), sample: rows.slice(0, 20) }],
    };
  } catch (e) {
    if (e instanceof WorkbookError || e instanceof ZipError) throw badRequest(e.message);
    throw e;
  }
}

/** The rows of one sheet of an upload, as the reader gives them. The error reports read a filed report through it (ADR-0021). */
export function sheetRows(ctx: AppContext, row: SourceFileRow, sheetName: string): string[][] {
  const buffer = sourceBytes(ctx, row.id);
  const limits = { maxRows: ctx.config.intake.maxRows, maxColumns: ctx.config.intake.maxColumns };
  if (row.kind === 'xlsx') {
    // Only a workbook's first bytes are checked when it is uploaded, so a damaged one is found here: refused in the
    // reader's own words (400), as inspecting it is, not as a failure of the server.
    let wb: ReturnType<typeof readWorkbook>;
    try { wb = readWorkbook(buffer, limits); }
    catch (e) {
      if (e instanceof WorkbookError || e instanceof ZipError) throw badRequest(e.message);
      throw e;
    }
    // A named sheet that is missing is an error, not a reason to import whichever sheet comes first.
    const sheet = sheetName ? wb.sheets.find((s) => s.name === sheetName) : wb.sheets[0];
    if (!sheet) throw badRequest(sheetName ? `This workbook has no sheet named “${sheetName}”. Choose one of its sheets.` : 'This workbook has no sheets.');
    return sheet.rows;
  }
  const text = buffer.toString('utf8');
  return readDelimited(text, sniffDelimiter(text)).slice(0, limits.maxRows);
}

export const MAPPABLE_FIELDS = [
  'title', 'reference', 'due_date', 'amount', 'amount_type', 'quantity', 'unit_label', 'state',
  'commitment', 'obligation', 'delivered', 'paid', 'purchase_method', 'error_text',
] as const;
export type MappableField = (typeof MAPPABLE_FIELDS)[number];

/** Which procedure field each financial column seeds. */
export const SEED_FIELDS: Partial<Record<MappableField, string>> = {
  commitment: 'commitment_amount', obligation: 'obligation_amount', delivered: 'delivered_amount', paid: 'paid_amount',
  purchase_method: 'purchase_method', error_text: 'error_text',
};

export interface Mapping { [column: string]: MappableField | 'ignore' | 'keep' }

export interface ImportPlan {
  sheet_name: string;
  header_row: number;
  headers: string[];
  key_columns: string[];
  mapping: Mapping;
  /** The column of amounts, for a caller that reads them itself and maps none: it only tells the sheet's total from a line. */
  amount_column?: string | null;
  visibility: 'private' | 'unit';
  unit_id: string | null;
  procedure?: string | null;
}

function damagedIdentifier(value: string): string | null {
  const text = value.trim();
  if (/^-?\d+(\.\d+)?[eE][+-]?\d+$/.test(text)) return 'the spreadsheet stored it in scientific notation, so its digits are no longer in the file';
  if (/^\d{16,}$/.test(text) && !Number.isSafeInteger(Number(text))) return 'it is longer than a spreadsheet can hold exactly, so its last digits may have been rounded';
  if (/^#(REF|VALUE|NAME|DIV\/0|N\/A|NULL|NUM)[!?]?$/i.test(text)) return 'the cell holds a spreadsheet error rather than a value';
  return null;
}

const VALID_STATES = new Set(['open', 'in_progress', 'waiting', 'resolved', 'not_applicable']);

const STATE_WORDS: Record<string, string> = {
  open: 'open', new: 'open', 'not started': 'open', pending: 'open',
  'in progress': 'in_progress', 'in-progress': 'in_progress', working: 'in_progress', active: 'in_progress',
  waiting: 'waiting', 'on hold': 'waiting', blocked: 'waiting', 'awaiting response': 'waiting',
  resolved: 'resolved', closed: 'resolved', complete: 'resolved', completed: 'resolved', done: 'resolved',
  'n/a': 'not_applicable', 'not applicable': 'not_applicable',
};

/** A date as a sheet writes one (shared/sheetValues.ts), for whatever else reads a sheet's dates. */
export const parseDate = readSheetDate;

/** What is said beside a row whose amount was not read. The row is still imported, with the amount blank. */
const AMOUNT_PROBLEMS: Record<FigureProblem, string> = {
  unreadable: 'Unreadable amount. The amount field will be blank.',
  commas: 'The commas in this amount are not thousands separators (as in 1,234.56), so it was not guessed. The amount field will be blank.',
  decimals: 'This amount has more than two decimal places, and a dollar figure is never rounded on the way in. The amount field will be blank.',
  large: 'This amount is too large to keep to the cent. The amount field will be blank.',
};
/** The columns that hold a document's lifecycle figures. Each is read as the amount is, and recorded on the case. */
const FIGURE_TARGETS = ['commitment', 'obligation', 'delivered', 'paid'] as const;
/**
 * What is said beside a row whose lifecycle figure was not read. An import records what a sheet says, and a cell nobody
 * can read says nothing: on a reimport, a figure an earlier import recorded in the case's history is not taken off it, and
 * the reason says it stays. A case under no procedure has none recorded: it is read from its row, which a reimport replaces,
 * so its earlier figure goes, and the reason promises nothing about it.
 */
const figureProblem = (why: FigureProblem, column: string) => `${{
  unreadable: 'Unreadable figure',
  commas: 'The commas in this figure are not thousands separators (as in 1,234.56), so it was not guessed',
  decimals: 'This figure has more than two decimal places, and a dollar figure is never rounded on the way in',
  large: 'This figure is too large to keep to the cent',
}[why]}. No figure is recorded from the ${column} column, and one already recorded in the document’s history stays.`;
const dueDateProblem = (value: string) => (isDayFirstDate(value)
  ? 'This date reads day first. Vantage reads a date of numbers month first (12/30/2026) and does not turn one round. The due date field will be blank.'
  : 'Unreadable due date. The due date field will be blank.');

/** The mapped columns whose unread cells are counted, so a column nobody could read is said once. */
type CountedField = 'amount' | 'due_date' | 'quantity' | typeof FIGURE_TARGETS[number];

/**
 * When every value of a mapped column went unread, the rows say so one at a time and the pattern is easy to miss. This
 * says it once, with what the column holds and what would be read.
 */
function columnWarnings(mapped: Record<CountedField, { filled: number; unread: number; first: string }>): string[] {
  const all = (field: keyof typeof mapped) => mapped[field].filled >= 2 && mapped[field].unread === mapped[field].filled;
  const out: string[] = [];
  if (all('due_date')) out.push(`None of the ${mapped.due_date.filled} due dates in this sheet could be read (the first is “${mapped.due_date.first.slice(0, 40)}”), so every document would come in with no due date. Vantage reads 12/30/2026, 2026-12-30, 30-Dec-2026 and December 30, 2026.`);
  if (all('amount')) out.push(`None of the ${mapped.amount.filled} amounts in this sheet could be read (the first is “${mapped.amount.first.slice(0, 40)}”), so every document would come in with no amount. Vantage reads 1234.56, 1,234.56, (1,234.56), 1,234.56- and 1,234.56 CR.`);
  if (all('quantity')) out.push(`None of the ${mapped.quantity.filled} quantities in this sheet could be read (the first is “${mapped.quantity.first.slice(0, 40)}”), so every document would come in with no quantity.`);
  for (const target of FIGURE_TARGETS) {
    if (all(target)) out.push(`None of the ${mapped[target].filled} ${target} figures in this sheet could be read (the first is “${mapped[target].first.slice(0, 40)}”), so none would be recorded. Vantage reads them as it reads an amount, such as 1234.56 or 1,234.56.`);
  }
  return out;
}

export function normalizeRows(rows: string[][], plan: ImportPlan): { rows: NormalizedRow[]; rejections: Rejection[]; headers: string[]; column_warnings: string[] } {
  const headerIndex = Math.max(0, plan.header_row - 1);
  const problem = headingProblem(rows[headerIndex]);
  if (problem) throw badRequest(problem);
  const headers = workHeaders(rows[headerIndex]);
  const columnOf = (name: string) => headers.indexOf(name);
  const keyIndexes = plan.key_columns.map(columnOf);
  if (!plan.key_columns.length) throw badRequest('Choose at least one column that identifies each row, so a reimport can recognise it.');
  if (keyIndexes.some((i) => i < 0)) throw badRequest('One of the key columns is not in this sheet. Check the header row.');

  const out: NormalizedRow[] = [];
  const rejections: Rejection[] = [];
  const seen = new Map<string, number>();
  const none = () => ({ filled: 0, unread: 0, first: '' });
  const mapped: Parameters<typeof columnWarnings>[0] = { amount: none(), due_date: none(), quantity: none(), commitment: none(), obligation: none(), delivered: none(), paid: none() };
  /** Counts a mapped cell that held something, and whether it was read, for columnWarnings. */
  const count = (field: CountedField, value: string, read: boolean) => {
    mapped[field].filled += 1;
    if (read) return;
    if (!mapped[field].unread) mapped[field].first = value;
    mapped[field].unread += 1;
  };

  const blank = (row: string[] | undefined) => (row ?? []).every((c) => !String(c || '').trim());
  let last = rows.length - 1;
  while (last > headerIndex && blank(rows[last])) last -= 1;
  const amountIndex = plan.amount_column ? columnOf(plan.amount_column) : headers.map((h) => plan.mapping[h]).lastIndexOf('amount');
  /** The amounts of the rows so far, in cents, brought in or not: the sheet's total adds them all. A zero adds nothing, so it is no part of a sum. */
  const above: number[] = [];

  for (let r = headerIndex + 1; r <= last; r += 1) {
    const row = rows[r] || [];
    const sourceRow = r + 1;
    if (blank(row)) continue;

    const keyParts = keyIndexes.map((i) => String(row[i] ?? '').trim());
    const cell = readSheetAmount(String(row[amountIndex] ?? '').trim());
    const cents = cell.ok ? toCents(cell.amount) : null;
    // The last row, called "Total UMT", say, and holding to the cent what the rows above it add up to.
    const addsUp = r === last && keyParts.some(beginsAsTotal) && above.length >= 2 && Boolean(cents) && cents === above.reduce((sum, c) => sum + c, 0);
    // A sheet's own total is not one of its lines: brought in, it would be a case nobody can work and a figure counted twice.
    if (addsUp || keyParts.some(isTotalsLabel)) { rejections.push({ source_row: sourceRow, value: keyParts.join(' / '), reason: 'This row is the sheet’s total, not one of its lines, so it is not imported.' }); continue; }
    if (cents) above.push(cents);
    if (keyParts.some((p) => !p)) { rejections.push({ source_row: sourceRow, reason: 'This row has no value in its key column, so nothing identifies it.' }); continue; }
    const damaged = keyParts.map(damagedIdentifier).find(Boolean);
    if (damaged) {
      rejections.push({
        source_row: sourceRow,
        value: keyParts.join(' / '),
        reason: `Vantage will not guess this identifier: ${damaged}. Format the column as Text in the source system and export it again.`,
      });
      continue;
    }
    const naturalKey = keyParts.join(KEY_SEPARATOR);
    const firstSeen = seen.get(naturalKey);
    if (firstSeen != null) { rejections.push({ source_row: sourceRow, value: keyParts.join(' / '), reason: `The same identifier is on row ${firstSeen} of this sheet. Vantage imports it once.` }); continue; }
    seen.set(naturalKey, sourceRow);

    const fields: Partial<Record<MappableField, string>> = {};
    const data: Record<string, string> = {};
    headers.forEach((header, i) => {
      const target = plan.mapping[header];
      if (target === 'ignore') return;
      const raw = String(row[i] ?? '').trim();
      if (target && target !== 'keep') fields[target] = raw;
      data[header] = raw;
    });

    const title = (fields.title || keyParts.join(' / ')).slice(0, 300);
    const state = fields.state ? (STATE_WORDS[fields.state.toLowerCase()] || (VALID_STATES.has(fields.state) ? fields.state : 'open')) : 'open';
    // Each is read exactly or left blank with the reason beside the row (shared/sheetValues.ts): never guessed or rounded.
    const amountRead = fields.amount && !showsNoFigure(fields.amount) ? readSheetAmount(fields.amount) : null;
    const amount = amountRead?.ok ? amountRead.amount : null;
    if (fields.amount && amountRead && !amountRead.ok) rejections.push({ source_row: sourceRow, value: fields.amount, field_warning: true, reason: AMOUNT_PROBLEMS[amountRead.why] });
    // What the cell gives, or '' where it is empty or holds only a dash.
    const given = (value: string | undefined) => (value && !showsNoFigure(value) ? value : '');
    const quantityText = given(fields.quantity);
    const quantity = quantityText ? readSheetQuantity(quantityText) : null;
    if (quantityText && quantity == null) rejections.push({ source_row: sourceRow, value: quantityText, field_warning: true, reason: 'Unreadable quantity. The quantity field will be blank.' });
    const dueText = given(fields.due_date);
    const dueDate = dueText ? readSheetDate(dueText) : null;
    if (dueText && !dueDate) rejections.push({ source_row: sourceRow, value: dueText, field_warning: true, reason: dueDateProblem(dueText) });
    for (const target of FIGURE_TARGETS) {
      const column = columnFor(plan, target);
      const value = column ? data[column] ?? '' : '';
      const read = showsNoFigure(value) ? null : readSheetAmount(value);
      if (column && read && !read.ok) rejections.push({ source_row: sourceRow, value, field_warning: true, reason: figureProblem(read.why, column) });
      if (read) count(target, value, read.ok);
    }
    if (fields.amount && amountRead) count('amount', fields.amount, amountRead.ok);
    if (quantityText) count('quantity', quantityText, quantity != null);
    if (dueText) count('due_date', dueText, dueDate != null);

    const normalized: Omit<NormalizedRow, 'row_hash'> = {
      source_row: sourceRow,
      natural_key: naturalKey,
      title,
      reference: fields.reference?.slice(0, 200) || null,
      due_date: dueDate,
      amount,
      amount_type: fields.amount_type?.slice(0, 60).toLowerCase() || null,
      quantity,
      unit_label: fields.unit_label?.slice(0, 60) || null,
      state,
      data,
    };
    const row_hash = createHash('sha256').update(JSON.stringify([normalized.title, normalized.reference, normalized.due_date, normalized.amount, normalized.amount_type, normalized.quantity, normalized.unit_label, normalized.state, normalized.data])).digest('hex');
    out.push({ ...normalized, row_hash });
  }

  return { rows: out, rejections, headers, column_warnings: columnWarnings(mapped) };
}

/**
 * What a reimport writes over on a case, so what it can say it changed. The state is not here: people move it, the
 * reimport leaves it alone, and a Status the sheet did change is kept, and named, with its other columns (previewImport).
 */
const CHANGE_FIELDS: Array<keyof NormalizedRow> = ['title', 'reference', 'due_date', 'amount', 'amount_type', 'quantity', 'unit_label'];

// Private work belongs to its owner, not a unit. Keys are unique per unit regardless of owner, so a private
// row placed in a unit could collide with someone else's case that the preview (own rows only) never sees.
const placed = (plan: ImportPlan): ImportPlan => (plan.visibility === 'private' ? { ...plan, unit_id: null } : plan);

const headerName = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * Whether a row comes from the same report as the case its key matches. Two reports can key their rows by the same
 * document number (a UMT report and an open-obligations report, say); a row from the other one must not overwrite
 * the case. A case keeps every column of the report it came from, so the columns tell them apart: a re-export with a
 * column added or renamed still shares most of them. A case with no columns on file (typed, or seeded) is no evidence
 * either way.
 */
export function sameReport(caseColumns: string[], rowColumns: string[]): boolean {
  const a = new Set(caseColumns.map(headerName).filter(Boolean));
  const b = new Set(rowColumns.map(headerName).filter(Boolean));
  if (!a.size || !b.size) return true;
  const shared = [...a].filter((h) => b.has(h)).length;
  return shared / (a.size + b.size - shared) >= 0.5;
}

export function previewImport(ctx: AppContext, user: SessionUser, scope: Scope, requested: ImportPlan, sourceId: string): PreviewResult {
  const plan = placed(requested);
  const source = readableSource(ctx, user, scope, sourceId);
  assertCanPlace(scope, plan.unit_id, plan.visibility);
  assertIntakeOn(ctx, plan.unit_id, user.id);
  if (plan.visibility === 'unit' && plan.unit_id && !can(scope, PERMISSIONS.CREATE_SHARED_WORK, plan.unit_id)) {
    throw forbidden('You cannot bring shared work into that unit.');
  }
  // A file shared with a unit is that unit's: it is imported into its own Unit Instance, never another (ADR-0008).
  if (source.visibility === 'unit') assertSameInstance(ctx, source.unit_id, plan.unit_id, 'That upload belongs to another Unit Instance. Import it there, or upload your own copy here.');
  if (source.scan_status === 'quarantined') throw conflict('This upload is still being scanned.');
  if (source.scan_status === 'rejected') throw forbidden('The malware scanner rejected this upload.');

  const raw = sheetRows(ctx, source, plan.sheet_name);
  const { rows, rejections, headers, column_warnings } = normalizeRows(raw, plan);

  const existing = plan.visibility === 'private'
    ? ctx.db.prepare(
      `SELECT id, natural_key, row_hash, title, reference, due_date, amount, amount_type, quantity, unit_label, state, claimed_by, data
         FROM work_items WHERE owner_id = ? AND visibility = 'private' AND unit_id IS ? AND deleted_at IS NULL`
    ).all(user.id, plan.unit_id) as Array<Record<string, unknown>>
    : ctx.db.prepare(
      `SELECT id, natural_key, row_hash, title, reference, due_date, amount, amount_type, quantity, unit_label, state, claimed_by, data
         FROM work_items WHERE unit_id IS ? AND visibility = 'unit' AND deleted_at IS NULL`
    ).all(plan.unit_id) as Array<Record<string, unknown>>;
  const byKey = new Map(existing.map((e) => [String(e.natural_key), e]));

  const willInsert: NormalizedRow[] = [];
  const willUpdate: PreviewResult['will_update'] = [];
  let unchanged = 0;

  for (const row of rows) {
    const match = byKey.get(row.natural_key);
    if (!match) { willInsert.push(row); continue; }
    if (match.row_hash === row.row_hash) { unchanged += 1; continue; }
    const before = JSON.parse(String(match.data || '{}')) as Record<string, string>;
    if (!sameReport(Object.keys(before), Object.keys(row.data))) {
      rejections.push({
        source_row: row.source_row,
        value: keyText(row.natural_key),
        reason: `A document from a different report already uses this identifier (“${String(match.title).slice(0, 80)}”), so it was left as it is. To bring both in, key this sheet by more than one column (the document number and its line, say), or import it privately.`,
      });
      continue;
    }
    const changes = CHANGE_FIELDS.filter((f) => String(match[f] ?? '') !== String(row[f] ?? ''));
    const revisions: Array<{ field: string; from: string | null; to: string | null }> = changes.map((f) => ({ field: f, from: match[f] == null ? null : String(match[f]), to: row[f] == null ? null : String(row[f]) }));
    // A changed column is named by its heading, unless a field above already says what it changed.
    const columns: string[] = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(row.data)])) {
      if ((before[key] ?? null) === (row.data[key] ?? null)) continue;
      revisions.push({ field: key, from: before[key] ?? null, to: row.data[key] ?? null });
      if (!(changes as string[]).includes(plan.mapping[key] ?? '')) columns.push(key);
    }
    // The hash also covers how a column was read and the order the columns stood in. With no value changed, the sheet did not
    // change, and whoever holds the case is not told it did.
    if (!revisions.length) { unchanged += 1; continue; }
    willUpdate.push({ ...row, existing_id: String(match.id), claimed_by: (match.claimed_by as string | null) ?? null, changes: [...changes, ...columns].slice(0, 60), revisions: revisions.slice(0, 60) });
  }

  const procedures: Record<string, number> = {};
  if (plan.procedure) for (const row of willInsert) { const key = (!comesInClosed(row) && procedureForRow(row, plan)) || 'none'; procedures[key] = (procedures[key] || 0) + 1; }
  const readings = readRows(willInsert, plan, source.filename, zonedDay(zoneOf(ctx, user)));

  return {
    headers, sheet_name: plan.sheet_name, total_rows: rows.length,
    will_insert: willInsert, will_update: willUpdate, unchanged, rejections, readings, column_warnings,
    notes: JSON.parse(source.notes || '[]'),
    ...(plan.procedure ? { procedures } : {}),
  };
}

export function runImport(
  ctx: AppContext,
  user: SessionUser,
  scope: Scope,
  requested: ImportPlan,
  sourceId: string,
  idempotencyKey: string | null,
): ImportJobResult {
  const plan = placed(requested);
  if (idempotencyKey) {
    const prior = ctx.db.prepare('SELECT * FROM import_jobs WHERE idempotency_key = ?').get(`${user.id}:${idempotencyKey}`) as ImportJobRow | undefined;
    // Only an import that finished is answered again with the job it made. One that failed gives its key back and the
    // request runs: answered with the failed job, the wizard showed an import that brought in nothing as done.
    if (prior?.status === 'completed') return prior;
    if (prior) ctx.db.prepare('UPDATE import_jobs SET idempotency_key = NULL WHERE id = ?').run(prior.id);
  }
  const preview = previewImport(ctx, user, scope, plan, sourceId);
  const jobId = newId();
  const at = now();

  ctx.db.prepare(
    `INSERT INTO import_jobs (id, source_file_id, user_id, unit_id, visibility, sheet_name, header_row, mapping, key_columns, status, total_rows, rejections, idempotency_key, started_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)`
  ).run(
    jobId, sourceId, user.id, plan.unit_id, plan.visibility, plan.sheet_name, plan.header_row,
    JSON.stringify(plan.mapping), JSON.stringify(plan.key_columns),
    preview.total_rows, JSON.stringify(preview.rejections.slice(0, 500)),
    idempotencyKey ? `${user.id}:${idempotencyKey}` : null, at, at, at,
  );

  const insert = ctx.db.prepare(
    `INSERT INTO work_items (id, unit_id, owner_id, visibility, source_file_id, import_job_id, natural_key, row_hash, source_row,
                             title, reference, due_date, amount, amount_type, quantity, unit_label, state, data, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );
  const setStage = ctx.db.prepare('UPDATE work_items SET stage = ? WHERE id = ?');
  const update = ctx.db.prepare(
    `UPDATE work_items
        SET row_hash = ?, source_row = ?, title = ?, reference = ?, due_date = ?, amount = ?, amount_type = ?,
            quantity = ?, unit_label = ?, data = ?, import_job_id = ?, source_file_id = ?,
            source_changed_at = CASE WHEN claimed_by IS NOT NULL THEN ? ELSE source_changed_at END,
            version = version + 1, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL AND unit_id IS ? AND visibility = ? AND (visibility = 'unit' OR owner_id = ?)`
  );

  let applied = 0;
  try {
    ctx.db.transaction(() => {
      for (const row of preview.will_insert) {
        const itemId = newId();
        insert.run(itemId, plan.unit_id, user.id, plan.visibility, sourceId, jobId, row.natural_key, row.row_hash, row.source_row,
          row.title, row.reference, row.due_date, row.amount, row.amount_type, row.quantity, row.unit_label, row.state, JSON.stringify(row.data), at, at);
        setStage.run(STATE_TO_STAGE[row.state] || 'not_started', itemId);
        appendEvent(ctx, { item: { id: itemId, unit_id: plan.unit_id }, actorId: user.id, kind: 'created', body: { origin: 'import', import_job_id: jobId, source_row: row.source_row } });
        // A row that comes in closed takes no procedure: it would have to be reopened first, and refusing it would refuse the import.
        const pick = plan.procedure && !comesInClosed(row) ? procedurePickForRow(row, plan) : null;
        if (pick) { applyProcedure(ctx, user, scope, itemId, pick.key, seedsForRow(row, plan), { audit: false, picked: pick.picked }); applied += 1; }
      }
      for (const row of preview.will_update) {
        const changed = update.run(row.row_hash, row.source_row, row.title, row.reference, row.due_date, row.amount, row.amount_type,
          row.quantity, row.unit_label, JSON.stringify(row.data), jobId, sourceId, at, at, row.existing_id,
          plan.unit_id, plan.visibility, user.id).changes;
        if (changed) reviseCase(ctx, user, row, plan, jobId);
      }
      ctx.db.prepare(
        `UPDATE import_jobs SET status = 'completed', processed_rows = ?, inserted_rows = ?, updated_rows = ?, unchanged_rows = ?, rejected_rows = ?, finished_at = ?, updated_at = ? WHERE id = ?`
      ).run(preview.total_rows, preview.will_insert.length, preview.will_update.length, preview.unchanged, preview.rejections.length, now(), now(), jobId);
    })();
  } catch (e) {
    ctx.db.prepare(`UPDATE import_jobs SET status = 'failed', idempotency_key = NULL, error = ?, finished_at = ?, updated_at = ? WHERE id = ?`)
      .run(String((e as Error).message).slice(0, 500), now(), now(), jobId);
    // A case the preview could not match (someone else's, in the same unit) already holds one of these keys.
    if ((e as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const taken = ctx.db.prepare('SELECT 1 FROM work_items WHERE unit_id IS ? AND natural_key = ? AND deleted_at IS NULL');
      const keys = preview.will_insert.map((r) => r.natural_key).filter((k) => taken.get(plan.unit_id, k)).slice(0, 20);
      throw conflict('Another document in this unit already uses some of these key values, so nothing was imported. Import privately, or ask whoever owns those documents.', 'import_key_conflict', { keys });
    }
    throw e;
  }

  record(ctx, 'import.committed', {
    inserted: preview.will_insert.length,
    updated: preview.will_update.length,
    unchanged: preview.unchanged,
    rejected: preview.rejections.length,
    reimport: preview.will_insert.length === 0 && preview.total_rows > 0,
  }, { id: user.id });
  const job = ctx.db.prepare('SELECT * FROM import_jobs WHERE id = ?').get(jobId) as ImportJobRow;
  return { ...job, procedures_applied: applied };
}

const columnFor = (plan: ImportPlan, target: MappableField) => Object.entries(plan.mapping).find(([, t]) => t === target)?.[0] || null;
const valueFor = (row: NormalizedRow, plan: ImportPlan, target: MappableField) => { const col = columnFor(plan, target); return col ? row.data[col] ?? null : null; };

const methodKey = (text: string | null): MethodKey | null => methodFromText(text);

const centsOrNull = (text: string | null) => {
  const t = String(text ?? '');
  if (showsNoFigure(t)) return null;
  const read = readSheetAmount(t);
  return read.ok ? toCents(read.amount) : null;
};

const SHEET_TARGETS: SheetField[] = ['commitment', 'obligation', 'delivered', 'paid', 'purchase_method', 'error_text'];

/** What the case diagnoser reads in each new row, before anything is imported or any procedure applied (ADR-0022). */
function readRows(rows: NormalizedRow[], plan: ImportPlan, filename: string, today: string): PreviewReading[] {
  const counts = new Map<string, PreviewReading>();
  for (const row of rows) {
    const sheet = SHEET_TARGETS.flatMap((field) => { const column = columnFor(plan, field); return column ? [{ field, column, value: row.data[column] ?? '' }] : []; });
    const r = issueReading({
      item: { title: row.title, reference: row.reference, due_date: row.due_date, created_at: today, stage: 'not_started', filename, source_row: row.source_row, cells: Object.values(row.data) },
      sheet, events: [], procedure: null, today,
    });
    const key = `${r.key}|${r.how}`;
    const seen = counts.get(key);
    if (seen) seen.rows += 1; else counts.set(key, { issue: r.key, short: r.short, how: r.how, rows: 1 });
  }
  return [...counts.values()].sort((a, b) => b.rows - a.rows);
}

const comesInClosed = (row: NormalizedRow) => CLOSED_STAGES.has(STATE_TO_STAGE[row.state] || 'not_started');

export function procedureForRow(row: NormalizedRow, plan: ImportPlan): string | null {
  return procedurePickForRow(row, plan)?.key ?? null;
}

/**
 * The procedure an import puts a new row under, and what chose it: the person running the import (`plan`), the row's
 * lifecycle figures (`figures`), or only the words on the row (`words`). A pick from words is a lead, not a reading: the
 * case diagnoser builds nothing on it until a person confirms it or applies the procedure that fits (ADR-0022).
 */
export function procedurePickForRow(row: NormalizedRow, plan: ImportPlan): { key: string; picked: ProcedurePick } | null {
  if (!plan.procedure) return null;
  if (plan.procedure !== 'auto') return PROCEDURES[plan.procedure] ? { key: plan.procedure, picked: 'plan' } : null;
  const figures = FIGURE_TARGETS.map((t) => centsOrNull(valueFor(row, plan, t)));
  if (figures.some((v) => v != null)) {
    const d = diagnose({ method: methodKey(valueFor(row, plan, 'purchase_method')), commitment: figures[0], obligation: figures[1], delivered: figures[2], paid: figures[3] });
    if (d.ok && d.procedure) return { key: d.procedure, picked: 'figures' };
  }
  const hit = suggestProcedure(row.title, valueFor(row, plan, 'error_text'))?.key;
  return hit ? { key: hit, picked: 'words' } : null;
}

export function seedsForRow(row: NormalizedRow, plan: ImportPlan): Seed[] {
  const seeds: Seed[] = [];
  for (const [target, field] of Object.entries(SEED_FIELDS) as Array<[MappableField, string]>) {
    const col = columnFor(plan, target);
    if (!col) continue;
    const raw = row.data[col] ?? '';
    if (target === 'purchase_method') { const m = methodKey(raw); if (m) seeds.push({ field, value_text: m }); continue; }
    if (target === 'error_text') { if (raw.trim()) seeds.push({ field, value_text: raw }); continue; }
    if (showsNoFigure(raw)) { seeds.push({ field, not_shown: true }); continue; }
    // A figure that cannot be read seeds nothing: its row says so (normalizeRows).
    const read = readSheetAmount(raw);
    if (read.ok) seeds.push({ field, amount: String(read.amount) });
  }
  if (row.amount != null) seeds.push({ field: 'hold_amount', amount: String(row.amount) });
  return seeds;
}

function reviseCase(ctx: AppContext, user: SessionUser, row: NormalizedRow & { existing_id: string; revisions: Array<{ field: string; from: string | null; to: string | null }> }, plan: ImportPlan, jobId: string) {
  const item = ctx.db.prepare('SELECT * FROM work_items WHERE id = ?').get(row.existing_id) as Parameters<typeof procedureOf>[0] & { id: string; unit_id: string | null; source_file_id: string | null; amount: number | null };
  if (!row.revisions.length) return;
  const revised = appendEvent(ctx, { item, actorId: user.id, kind: 'source_revised', body: { import_job_id: jobId, source_row: row.source_row, changes: row.revisions } });
  tellReviewersCorrected(ctx, user, item.id, revised.id, 'sheet');
  const procedure = procedureOf(item).procedure;
  if (!procedure) return;
  const events = standing(caseEventsOf(eventsFor(ctx, item.id)));
  const fields = fieldsOf(procedure);
  const seeds = seedsForRow(row, plan);
  const amountField = fields.find((f) => f.key === 'umt_amount' || f.key === 'hold_amount');
  if (amountField && row.amount != null && !seeds.some((sd) => sd.field === amountField.key)) seeds.push({ field: amountField.key, amount: String(row.amount) });
  for (const seed of seeds) {
    const field = fields.find((f) => f.key === seed.field);
    const step = procedure.steps.find((st) => st.fields?.some((f) => f.key === seed.field));
    if (!field || !step) continue;
    const prior = events.filter((e) => e.kind === 'observation' && e.body.field === seed.field && e.body.source === 'source_file').at(-1);
    const next = seedBody(field, seed, true);
    if (!next) continue;
    const same = prior && (prior.body.amount_cents ?? null) === (next.amount_cents ?? null) && (prior.body.value_text ?? null) === (next.value_text ?? null) && Boolean(prior.body.not_shown) === Boolean(next.not_shown);
    if (same) continue;
    appendEvent(ctx, { item, actorId: null, kind: 'observation', step: step.key, body: { ...next, revised_by_import: jobId }, supersedesId: prior?.id ?? null });
  }
}

/**
 * Uploads a stopped server left while the scanner was still reading them. No answer is coming for one, its sender was
 * never given it, and its unscanned bytes would count toward their limit until they aged out, so the row goes, as
 * uploadSource takes back an upload it cannot finish. One that anything refers to stays, and so does one a legal hold covers.
 */
function clearUnscannedUploads(ctx: AppContext) {
  const LEFT = `scan_status = 'quarantined' AND NOT EXISTS (SELECT 1 FROM import_jobs j WHERE j.source_file_id = source_files.id)
    AND NOT EXISTS (SELECT 1 FROM work_items w WHERE w.source_file_id = source_files.id) AND NOT EXISTS (SELECT 1 FROM error_snapshots s WHERE s.source_file_id = source_files.id)`;
  const due = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM source_files WHERE ${LEFT}`).get() as { n: number }).n;
  if (!due) return;
  const holds = holdState(ctx);
  if (holds.instance || holds.types.has('source_files') || holds.types.has('work_items')) return;
  const users = heldUsersClause(holds);
  const acted = Number(ctx.db.prepare(`DELETE FROM source_files WHERE ${LEFT}${users.sql}`).run(...users.params).changes || 0);
  if (acted) recordDispositionRun(ctx, { actorId: null, recordType: 'source_files', disposition: 'destroy', eligible: due, acted, held: due - acted, detail: 'uploads a restart cut off before the malware scanner had read them; nothing had used them' });
}

/** What a stopped server left unfinished: an upload still being scanned is cleared, and an import is failed. Answers how many imports. */
export function reconcileInterruptedJobs(ctx: AppContext): number {
  clearUnscannedUploads(ctx);
  const result = ctx.db.prepare(
    `UPDATE import_jobs SET status = 'failed', error = 'This import was interrupted when the server restarted. Nothing was left half-applied; run it again.', finished_at = ?, updated_at = ? WHERE status IN ('pending', 'running')`
  ).run(now(), now());
  return result.changes;
}
