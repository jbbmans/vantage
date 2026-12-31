import type { AppContext } from '../context.ts';
import { newId, now } from '../lib/ids.ts';

export interface HoldState { instance: boolean; types: Set<string>; users: Set<string> }

/**
 * The holds that bind a disposition. For one organization: its own holds and the platform's. With none named (the
 * service's own sweeps), every open hold, whichever organization placed it. A hold on a person always counts.
 */
export function holdState(ctx: AppContext, orgId?: string): HoldState {
  const state: HoldState = { instance: false, types: new Set(), users: new Set() };
  const rows = ctx.db.prepare('SELECT scope, subject_id, record_type, org_id FROM legal_holds WHERE released_at IS NULL').all() as Array<{ scope: string; subject_id: string | null; record_type: string | null; org_id: string | null }>;
  for (const hold of rows) {
    const binds = orgId === undefined || hold.org_id === null || hold.org_id === orgId;
    if (hold.scope === 'instance') { if (binds) state.instance = true; }
    else if (hold.scope === 'record_type' && hold.record_type) { if (binds) state.types.add(hold.record_type); }
    else if (hold.scope === 'user' && hold.subject_id) state.users.add(hold.subject_id);
  }
  return state;
}

export function heldUsersClause(holds: HoldState, column = 'user_id'): { sql: string; params: string[]; onlySql: string } {
  const users = [...holds.users];
  if (!users.length) return { sql: '', params: [], onlySql: ' AND 0' };
  const list = users.map(() => '?').join(',');
  return { sql: ` AND (${column} IS NULL OR ${column} NOT IN (${list}))`, params: users, onlySql: ` AND ${column} IN (${list})` };
}

/**
 * What each kind of record says about who wrote it, beside the Marine it is on: a column of its own, or a history kept
 * beside it. Every other kind says only whose it is. A leader who manages the unit's records may correct a shared one,
 * but only the audit trail names them, so a hold on that leader does not keep it.
 */
const AUTHORS: Record<string, { columns: string[]; histories: Array<{ table: string; record: string; by: string }> }> = {
  counselings: { columns: ['counselor_id'], histories: [{ table: 'counseling_revisions', record: 'counseling_id', by: 'amended_by' }] },
  awards: { columns: ['recorded_by'], histories: [] },
  duties: { columns: ['recorded_by'], histories: [{ table: 'duty_reviews', record: 'duty_id', by: 'actor_id' }] },
};

const NO_HOLD = { sql: '', params: [] as string[], onlySql: ' AND 0' };

function heldWhere(users: string[], tests: string[]): { sql: string; params: string[]; onlySql: string } {
  const held = `(${tests.join(' OR ')})`;
  return { sql: ` AND NOT ${held}`, params: tests.flatMap(() => users), onlySql: ` AND ${held}` };
}

const listOf = (users: string[]) => users.map(() => '?').join(',');

/** The tests for a record a held person owns or wrote. An author column can be empty, and an empty one is nobody's. */
function writtenBy(table: string, users: string[]): string[] {
  const list = listOf(users);
  const { columns, histories } = AUTHORS[table] ?? { columns: [], histories: [] };
  return [
    `${table}.user_id IN (${list})`,
    ...columns.map((c) => `(${table}.${c} IS NOT NULL AND ${table}.${c} IN (${list}))`),
    ...histories.map((h) => `${table}.id IN (SELECT h.${h.record} FROM ${h.table} h WHERE h.${h.by} IN (${list}))`),
  ];
}

/**
 * The records a hold on a person keeps whole, words and all: their own, and any they wrote on somebody else's record, as
 * its counselor, its recorder, whoever amended it or whoever reviewed it. No schedule anonymizes or destroys one until
 * the hold is released.
 */
export function heldWritingClause(holds: HoldState, table: string): { sql: string; params: string[]; onlySql: string } {
  const users = [...holds.users];
  return users.length ? heldWhere(users, writtenBy(table, users)) : NO_HOLD;
}

/**
 * The records a hold on a person keeps from being destroyed: the ones it keeps whole (heldWritingClause), and any that
 * carries a comment or a file of theirs, taken off again or not. A hold keeps what its person said and filed on anyone's
 * record (ADR-0025, ADR-0031), and destroying the record would take both with it, so the record stays until the hold is
 * released. Anonymizing is not destroying: it redacts a record they only commented on or added a file to, and leaves
 * their words and files on it (retention.ts).
 */
export function heldRecordsClause(holds: HoldState, table: string): { sql: string; params: string[]; onlySql: string } {
  const users = [...holds.users];
  if (!users.length) return NO_HOLD;
  const on = (words: string, by: string) => `EXISTS (SELECT 1 FROM ${words} w WHERE w.record_table = '${table}' AND w.record_id = ${table}.id AND w.${by} IN (${listOf(users)}))`;
  return heldWhere(users, [...writtenBy(table, users), on('comments', 'author_id'), on('attachments', 'uploaded_by')]);
}

export function recordDispositionRun(ctx: AppContext, run: { actorId: string | null; recordType: string; disposition: string; eligible: number; acted: number; held: number; detail: string; dryRun?: boolean }) {
  ctx.db.prepare(
    `INSERT INTO disposition_runs (id, actor_id, dry_run, record_type, disposition, eligible, acted, held, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(newId(), run.actorId, run.dryRun ? 1 : 0, run.recordType, run.disposition, run.eligible, run.acted, run.held, run.detail.slice(0, 500), now());
}
