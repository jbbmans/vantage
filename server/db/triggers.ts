import { TIMEFRAMES, timeframeColumns, type TimeframedTable, type TimeframeSpec } from '../../shared/timeframe.ts';
import { REDACTED } from '../../shared/constants.ts';
import { type Db, columnsOf, orgOf } from './common.ts';

/**
 * The other rules the database keeps itself: the shape of a discussion, the append-only audit log, membership and
 * personnel history, billets and their holders, and timeframes.
 */

/**
 * What the database keeps of a discussion's shape (ADR-0031), as the second line behind the code: an answer is on its
 * request's record, and what a request, an answer or an assignment note said is never rewritten, except by a retention
 * schedule's redaction. A reference to a request that is not there yet passes, as an archive loads table by table.
 */
export function workflowMessageTriggers(db: Db) {
  if (!columnsOf(db, 'comments').has('reply_to')) return;
  db.exec(`CREATE TRIGGER IF NOT EXISTS comments_reply_same_record BEFORE INSERT ON comments FOR EACH ROW
    WHEN NEW.reply_to IS NOT NULL AND EXISTS (SELECT 1 FROM comments r WHERE r.id = NEW.reply_to
      AND (r.record_table IS NOT NEW.record_table OR r.record_id IS NOT NEW.record_id OR r.kind NOT IN ('review_request', 'clarification_request')))
    BEGIN SELECT RAISE(ABORT, 'workflow_message: an answer belongs to its request, on its record'); END`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS comments_requests_kept BEFORE UPDATE OF body, kind, author_id, addressee_id ON comments FOR EACH ROW
    WHEN OLD.kind <> 'comment' AND (NEW.kind IS NOT OLD.kind OR NEW.author_id IS NOT OLD.author_id OR NEW.addressee_id IS NOT OLD.addressee_id
      OR (NEW.body IS NOT OLD.body AND NEW.body IS NOT '${REDACTED.replace(/'/g, "''")}'))
    BEGIN SELECT RAISE(ABORT, 'workflow_message: a request, an answer or an assignment note is kept as it was said'); END`);
}

const AUDIT_APPEND_ONLY_TRIGGERS = ['audit_log_no_update', 'audit_log_no_delete'] as const;

/**
 * The audit log is append-only, kept by the database as well as by the code (ADR-0013): an entry is never changed or
 * removed, so a defect or a hand-written statement cannot quietly rewrite the trail. The hash chain makes a rewrite
 * visible afterwards; these refuse it as it is tried. Each refusal begins `audit_append_only:`, which the API answers as
 * a refusal rather than a server error.
 */
export function auditAppendOnlyTriggers(db: Db) {
  db.exec(`CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log FOR EACH ROW
    BEGIN SELECT RAISE(ABORT, 'audit_append_only: an audit entry is never changed'); END`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log FOR EACH ROW
    BEGIN SELECT RAISE(ABORT, 'audit_append_only: an audit entry is never removed'); END`);
}

/**
 * Lifts the audit log's triggers for a caller that puts them back with `auditAppendOnlyTriggers` before its transaction
 * commits, so they are never missing outside it. Only three callers do: removing an expired demo workspace (a synthetic
 * database), loading an instance archive into a fresh instance, and scripts/start-over.ts. Outside a transaction it
 * refuses, so the log is never left open.
 */
export function dropAuditAppendOnlyTriggers(db: Db) {
  if (!db.inTransaction) throw new Error('The audit log is opened only inside a transaction that closes it again.');
  for (const name of AUDIT_APPEND_ONLY_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
}

const MEMBERSHIP_TRIGGERS = ['unit_membership_opened', 'unit_membership_changed', 'unit_membership_closed'] as const;
const AT_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/**
 * Membership history is written by the database (ADR-0009), so no way of joining, moving or leaving a unit (a route, the
 * personnel feed, an import, a script) can change unit_members without leaving its period behind. The service fills in
 * why and by whom afterwards, in the same transaction (server/services/membership.ts).
 */
export function membershipHistoryTriggers(db: Db) {
  db.exec(`CREATE TRIGGER IF NOT EXISTS unit_membership_opened AFTER INSERT ON unit_members FOR EACH ROW
    BEGIN
      UPDATE unit_membership_periods SET ended_at = NEW.joined_at, end_reason = 'superseded'
       WHERE user_id = NEW.user_id AND unit_id = NEW.unit_id AND ended_at IS NULL;
      INSERT INTO unit_membership_periods (user_id, unit_id, billet, is_primary, started_at, started_by)
      VALUES (NEW.user_id, NEW.unit_id, NEW.billet, NEW.is_primary, NEW.joined_at, NEW.invited_by);
    END`);
  // A new billet or a primary flag that moved closes one period and opens the next; an update that changes neither is no change.
  const why = "CASE WHEN OLD.billet IS NOT NEW.billet THEN 'billet_changed' ELSE 'primary_changed' END";
  db.exec(`CREATE TRIGGER IF NOT EXISTS unit_membership_changed AFTER UPDATE OF billet, is_primary ON unit_members FOR EACH ROW
    WHEN OLD.billet IS NOT NEW.billet OR OLD.is_primary IS NOT NEW.is_primary
    BEGIN
      UPDATE unit_membership_periods SET ended_at = ${AT_NOW}, end_reason = ${why}
       WHERE user_id = OLD.user_id AND unit_id = OLD.unit_id AND ended_at IS NULL;
      INSERT INTO unit_membership_periods (user_id, unit_id, billet, is_primary, started_at, start_reason)
      VALUES (NEW.user_id, NEW.unit_id, NEW.billet, NEW.is_primary, ${AT_NOW}, ${why});
    END`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS unit_membership_closed AFTER DELETE ON unit_members FOR EACH ROW
    BEGIN
      UPDATE unit_membership_periods SET ended_at = ${AT_NOW}
       WHERE user_id = OLD.user_id AND unit_id = OLD.unit_id AND ended_at IS NULL;
    END`);
}

/** Lifted while an instance archive loads, which brings its own history, and put back before it commits. */
export function dropMembershipHistoryTriggers(db: Db) {
  for (const name of MEMBERSHIP_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
}

const PERSONNEL_TRIGGERS = ['personnel_profile_changed', 'personnel_record_opened', 'personnel_record_changed', 'personnel_assignment_dated', 'personnel_assignment_opened'] as const;

/**
 * A Marine's personnel history is written by the database (ADR-0017), as their membership history is (ADR-0009): rank,
 * MOS, EAS and account status on the account, supervisor and check-in in each Unit Instance, and the dates of each
 * assignment. Whatever changes one of them (the person, a leader, the personnel feed, Vantage support, a script) leaves a
 * row; the service names who, how and why afterwards (server/services/personnelRecords.ts). A name is not tracked: it is
 * the person, not a personnel fact, and the audit trail says who changed it.
 */
export function personnelHistoryTriggers(db: Db) {
  const event = (columns: string, values: string, when: string) =>
    `INSERT INTO personnel_events (${columns}, at) SELECT ${values}, ${AT_NOW} WHERE ${when};`;
  const profile = (field: string, column: string) => event('user_id, field, from_value, to_value', `NEW.id, '${field}', OLD.${column}, NEW.${column}`, `OLD.${column} IS NOT NEW.${column}`);
  const status = (v: string) => `CASE ${v} WHEN 1 THEN 'active' ELSE 'deactivated' END`;
  db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_profile_changed AFTER UPDATE OF rank_id, mos, eas, active ON users FOR EACH ROW
    WHEN OLD.rank_id IS NOT NEW.rank_id OR OLD.mos IS NOT NEW.mos OR OLD.eas IS NOT NEW.eas OR OLD.active IS NOT NEW.active
    BEGIN
      ${profile('rank', 'rank_id')}
      ${profile('mos', 'mos')}
      ${profile('eas', 'eas')}
      ${event('user_id, field, from_value, to_value', `NEW.id, 'account', ${status('OLD.active')}, ${status('NEW.active')}`, 'OLD.active IS NOT NEW.active')}
    END`);
  const record = (field: string, column: string, when: string, from: string) =>
    event('user_id, org_id, field, from_value, to_value', `NEW.user_id, NEW.org_id, '${field}', ${from}, NEW.${column}`, when);
  db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_record_opened AFTER INSERT ON personnel_records FOR EACH ROW
    BEGIN
      ${record('supervisor', 'supervisor_id', 'NEW.supervisor_id IS NOT NULL', 'NULL')}
      ${record('checked_in', 'checked_in_on', 'NEW.checked_in_on IS NOT NULL', 'NULL')}
    END`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_record_changed AFTER UPDATE OF supervisor_id, checked_in_on ON personnel_records FOR EACH ROW
    WHEN OLD.supervisor_id IS NOT NEW.supervisor_id OR OLD.checked_in_on IS NOT NEW.checked_in_on
    BEGIN
      ${record('supervisor', 'supervisor_id', 'OLD.supervisor_id IS NOT NEW.supervisor_id', 'OLD.supervisor_id')}
      ${record('checked_in', 'checked_in_on', 'OLD.checked_in_on IS NOT NEW.checked_in_on', 'OLD.checked_in_on')}
    END`);
  const dated = (field: string) => event('user_id, org_id, unit_id, field, from_value, to_value',
    `NEW.user_id, ${orgOf('NEW.unit_id')}, NEW.unit_id, '${field}', OLD.${field}, NEW.${field}`, `OLD.${field} IS NOT NEW.${field}`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_assignment_dated AFTER UPDATE OF assignment_start, assignment_end ON unit_members FOR EACH ROW
    WHEN OLD.assignment_start IS NOT NEW.assignment_start OR OLD.assignment_end IS NOT NEW.assignment_end
    BEGIN
      ${dated('assignment_start')}
      ${dated('assignment_end')}
    END`);
  // A membership that begins with its dates (a script, an import tool) records them as set from nothing (025).
  const opened = (field: string) => event('user_id, org_id, unit_id, field, from_value, to_value',
    `NEW.user_id, ${orgOf('NEW.unit_id')}, NEW.unit_id, '${field}', NULL, NEW.${field}`, `NEW.${field} IS NOT NULL`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS personnel_assignment_opened AFTER INSERT ON unit_members FOR EACH ROW
    WHEN NEW.assignment_start IS NOT NULL OR NEW.assignment_end IS NOT NULL
    BEGIN
      ${opened('assignment_start')}
      ${opened('assignment_end')}
    END`);
}

/**
 * A billet stays where its holders are (ADR-0017). One that a Marine holds in a unit is not narrowed to another unit,
 * which would leave a membership holding a billet its unit does not have. The Unit Manager console refuses it first
 * (server/services/unitConfig.ts); this refuses any other writer. Moving it to another Unit Instance is refused by the
 * instance boundary.
 */
export function billetHolderTriggers(db: Db) {
  db.exec(`CREATE TRIGGER IF NOT EXISTS unit_billets_holders_fit BEFORE UPDATE OF unit_id ON unit_billets FOR EACH ROW
    WHEN NEW.unit_id IS NOT NULL AND NEW.unit_id IS NOT OLD.unit_id AND EXISTS (SELECT 1 FROM unit_members m WHERE m.billet_id = NEW.id AND m.unit_id <> NEW.unit_id)
    BEGIN SELECT RAISE(ABORT, 'billet_held: a Marine in another unit holds this billet'); END`);
}

/** Lifted while an instance archive loads, which brings its own personnel history, and put back before it commits. */
export function dropPersonnelHistoryTriggers(db: Db) {
  for (const name of PERSONNEL_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
}

/** The record types whose timeframe columns this database has: all of them once 026 has run. */
const timeframedTables = (db: Db) => (Object.keys(TIMEFRAMES) as TimeframedTable[]).filter((table) => {
  const have = columnsOf(db, table);
  return timeframeColumns(table).every((column) => have.has(column));
});

/**
 * Whether `row` (NEW in a trigger, a table alias in a count) breaks its timeframe: the same rules as timeframeProblems in
 * shared/timeframe.ts, which the server and the forms apply first with words for each field. The days compare as
 * calendar days, as there.
 */
function timeframeBreach(table: TimeframedTable, row: string): string {
  const spec: TimeframeSpec = TIMEFRAMES[table];
  const start = `${row}.${spec.start}`, end = `${row}.${spec.end}`;
  const startDay = `substr(${start}, 1, 10)`, endDay = `substr(${end}, 1, 10)`;
  const breaches = [`(${start} IS NOT NULL AND ${end} IS NOT NULL AND ${endDay} < ${startDay})`];
  if (!spec.open) breaches.push(`(${end} IS NOT NULL AND ${start} IS NULL)`);
  if (spec.ongoing) breaches.push(`(${row}.ongoing = 1 AND (${start} IS NULL OR ${end} IS NOT NULL${spec.times ? ` OR ${row}.end_time IS NOT NULL` : ''}))`);
  if (spec.times) {
    breaches.push(`((${row}.start_time IS NOT NULL OR ${row}.end_time IS NOT NULL) AND ${start} IS NULL)`);
    breaches.push(`(${row}.start_time IS NOT NULL AND ${row}.end_time IS NOT NULL AND ${start} IS NOT NULL AND (${end} IS NULL OR ${endDay} = ${startDay})${spec.ongoing ? ` AND ${row}.ongoing = 0` : ''} AND ${row}.end_time < ${row}.start_time)`);
  }
  return `(${breaches.join(' OR ')})`;
}

/**
 * A record does not end before it starts (ADR-0018), whoever writes it: a route, an import, the personnel feed, a script.
 * The server refuses it first with words for each field (shared/timeframe.ts); these refuse any other writer, each
 * refusal beginning `timeframe:`, which the API answers as a refusal of the request rather than a server error. A change
 * that leaves the dates alone is not checked, so a row already out of order before 026 can still be edited in its other
 * fields; changing its dates asks for them in order.
 */
export function timeframeTriggers(db: Db) {
  for (const table of timeframedTables(db)) {
    const columns = timeframeColumns(table);
    const refuse = `BEGIN SELECT RAISE(ABORT, 'timeframe: a record in ${table} cannot end before it starts'); END`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_timeframe_written BEFORE INSERT ON ${table} FOR EACH ROW
      WHEN ${timeframeBreach(table, 'NEW')} ${refuse}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_timeframe_changed BEFORE UPDATE OF ${columns.join(', ')} ON ${table} FOR EACH ROW
      WHEN (${columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(' OR ')}) AND ${timeframeBreach(table, 'NEW')} ${refuse}`);
  }
}

/** Lifted while an instance archive loads, which is counted whole once it is in, and put back before it commits. */
export function dropTimeframeTriggers(db: Db) {
  for (const table of Object.keys(TIMEFRAMES)) for (const when of ['written', 'changed']) db.exec(`DROP TRIGGER IF EXISTS ${table}_timeframe_${when}`);
}

/** Rows whose timeframe is out of order, by record type, leaving out the types with none. */
export function timeframeViolations(db: Db): Record<string, number> {
  const found: Record<string, number> = {};
  for (const table of timeframedTables(db)) {
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${table} x WHERE ${timeframeBreach(table, 'x')}`).get() as { n: number };
    if (n) found[table] = n;
  }
  return found;
}
