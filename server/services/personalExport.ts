import type { AppContext } from '../context.ts';
import { FITNESS_REPORT_COLUMNS, reportsForExport } from './fitnessReports.ts';
import { RECORD_TABLE_NAMES, getRecord, hydrate, isAnonymizedAward, withGoalProgress } from './records.ts';
import { withCourseDetail } from './courses.ts';
import { scopeFor } from '../authz/scope.ts';
import { canRead } from '../authz/records.ts';
import type { RecordTable } from '../../shared/schemas.ts';
import { listPasskeys } from '../auth/passkeys.ts';
import { listPermissions } from '../../shared/permissions.ts';
import { rowsToCsv } from '../../shared/csv.ts';
import { PERSONAL_FORMAT, RECORD_FORMAT, PROFILE_COLUMNS, READINESS_COLUMNS, TABLE_LABELS, categoryOf, inCategory, selectSections, sheetHeaders, sheetRow, type ImportTable, type SectionSelection } from '../../shared/recordTransfer.ts';
import { writeWorkbook, type SheetOut } from '../lib/workbook.ts';
import { badRequest } from '../lib/errors.ts';
import { VERSION } from '../version.ts';
import { now } from '../lib/ids.ts';
import { chosenUsername, isCardUsername, nameForFile, withoutCardNumbers } from '../lib/people.ts';
import { buildZip, type ZipEntry } from '../lib/zip.ts';
import { membershipHistory } from './membership.ts';
import { billetSides } from './personnelRecords.ts';
import { isAnonymizedCounseling } from './counselings.ts';
import { isAnonymizedDuty } from './duties.ts';
import { exportableNotices } from './notifications.ts';
import { withoutEdipis } from './auditQuery.ts';

type Row = Record<string, unknown>;

/**
 * Somebody else as the export names them, over a users alias: their username, or, where Vantage made the username from
 * a card, which makes it the person's EDIPI (server/auth/cac.ts), their rank and name. A Marine's own download never
 * carries another person's EDIPI, as the roster download does not (routes/orgs.ts).
 */
const nameOf = (p: string) =>
  `COALESCE(${chosenUsername(p)}, COALESCE((SELECT abbr || ' ' FROM ranks WHERE id = ${p}.rank_id), '') || ${p}.last_name || ', ' || ${p}.first_name)`;

/** A person as their own export names them: "Cpl Diaz, Ana". */
function personLabel(ctx: AppContext, id: unknown): string | null {
  if (typeof id !== 'string' || !id) return null;
  const u = ctx.db.prepare('SELECT u.first_name, u.last_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?').get(id) as { first_name: string; last_name: string; abbr: string | null } | undefined;
  return u ? `${u.abbr ? `${u.abbr} ` : ''}${u.last_name}, ${u.first_name}` : null;
}

/**
 * Where an attachment sits in the ZIP: attachments/<record type>-<first 8 of its id>-<its name>. The import finds each
 * file by this path, written beside the attachment in vantage-export.json as `file`.
 */
export const attachmentPath = (a: Record<string, unknown>) =>
  // Never two dots together, which a ZIP reader takes for a way out of the archive ("proof..pdf" is "proof.pdf").
  `attachments/${safeName(String(a.record_table))}-${String(a.id).slice(0, 8)}-${safeName(String(a.original_name)).replace(/\.{2,}/g, '.')}`;

/**
 * Everything one person keeps, as vantage-personal/1 (ADR-0019). `sections` chooses categories of it (shared/recordTransfer.ts):
 * none is all of it. `attachments` loads the files' bytes into `_files` for a ZIP.
 */
export function buildPersonalExport(ctx: AppContext, userId: string, { attachments = true, sections = null as readonly string[] | null } = {}) {
  const selection = selectSections(sections);
  const db = ctx.db;
  const user = db.prepare('SELECT id, username, email, first_name, last_name, middle_initial, rank_id, mos, eas, is_operator, active, totp_enabled, prefs, digest_last_sent_at, last_login_at, created_at, updated_at FROM users WHERE id = ?').get(userId) as Row | undefined;
  if (!user) throw new Error('No such user.');
  const rank = user.rank_id ? (db.prepare('SELECT id, grade, abbr, name FROM ranks WHERE id = ?').get(String(user.rank_id)) as Row | undefined) : null;
  let prefs: unknown = {};
  try { prefs = JSON.parse(String(user.prefs || '{}')); } catch { /* keep the raw string below */ }

  const memberships = db.prepare(`SELECT m.unit_id, m.is_primary, m.billet, m.billet_id, m.assignment_start, m.assignment_end, m.joined_at, u.code AS unit_code, u.name AS unit_name, u.short_name AS unit_short, u.echelon, u.location, u.parent_id, p.name AS parent_name
    FROM unit_members m JOIN units u ON u.id = m.unit_id LEFT JOIN units p ON p.id = u.parent_id WHERE m.user_id = ? ORDER BY m.is_primary DESC, m.joined_at`).all(userId) as Row[];
  // Every unit they have served in and when, across every Unit Instance: it is their own history (ADR-0009).
  const membershipPeriods = membershipHistory(ctx, userId, null, 10_000);
  const roles = (db.prepare(`SELECT mr.unit_id, mr.created_at AS granted_at, r.id AS role_id, r.key, r.name, r.description, r.color, r.position, r.permissions FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? ORDER BY mr.unit_id, r.position DESC`).all(userId) as Row[])
    .map((r) => ({ ...r, permission_names: listPermissions(Number(r.permissions)) }));
  const units = db.prepare(`SELECT id, code, name, short_name, echelon, location, parent_id, owner_user_id = ? AS owned_by_me, created_at FROM units WHERE id IN (SELECT unit_id FROM unit_members WHERE user_id = ?) OR owner_user_id = ? ORDER BY name`).all(userId, userId, userId) as Row[];
  const readiness = db.prepare('SELECT * FROM readiness WHERE user_id = ?').get(userId) as Row | undefined;
  // The fitness reports they entered, shared or not (ADR-0047): their own history, as they copied it off their MBS.
  const fitnessReports = reportsForExport(ctx, userId) as unknown as Row[];
  // Their personnel record in each Unit Instance, the responsibilities they hold or held, and its history (ADR-0017).
  const personnelRecords = db.prepare(`SELECT pr.org_id, o.name AS organization, ${nameOf('s')} AS supervisor, pr.checked_in_on, pr.updated_at
    FROM personnel_records pr LEFT JOIN organizations o ON o.id = pr.org_id LEFT JOIN users s ON s.id = pr.supervisor_id WHERE pr.user_id = ? ORDER BY pr.org_id`).all(userId) as Row[];
  const responsibilities = db.prepare(`SELECT r.id, r.org_id, r.unit_id, r.title, r.starts_on, r.ends_on, ${nameOf('a')} AS assigned_by, r.created_at, r.ended_at, ${nameOf('e')} AS ended_by, r.end_reason
    FROM personnel_responsibilities r LEFT JOIN users a ON a.id = r.assigned_by LEFT JOIN users e ON e.id = r.ended_by WHERE r.user_id = ? ORDER BY r.created_at`).all(userId) as Row[];
  const personnelEvents = db.prepare(`SELECT ev.at, ev.org_id, ev.unit_id, ev.field, ev.from_value, ev.to_value, ev.source, ev.reason, CASE WHEN ev.actor_id = ? THEN 'me' ELSE ${nameOf('a')} END AS actor, ev.batch_id
    FROM personnel_events ev LEFT JOIN users a ON a.id = ev.actor_id WHERE ev.user_id = ? ORDER BY ev.at, ev.id`).all(userId, userId) as Row[];
  // A supervisor is a person: the history names them by rank and name, as the app's own page does, never by this
  // instance's id for them. Someone who is no longer here is a former member.
  const supervisorName = (v: unknown) => (v == null || v === '' ? v : personLabel(ctx, v) ?? 'A former member');
  // A billet of the catalogue is named as the app's own page names it, for the same reason.
  const personnelHistory = personnelEvents.map((e) => {
    if (e.field === 'supervisor') return { ...e, from_value: supervisorName(e.from_value), to_value: supervisorName(e.to_value) };
    if (e.field === 'billet') { const [from, to] = billetSides(ctx, (e.from_value as string | null) ?? null, (e.to_value as string | null) ?? null); return { ...e, from_value: from, to_value: to }; }
    return e;
  });

  const records: Record<string, Row[]> = {};
  for (const table of RECORD_TABLE_NAMES) {
    // A counseling about the Marine is theirs once it is final; one they wrote, draft or final, is theirs to keep (ADR-0027).
    // A task or goal someone else owns is theirs only as its read rule gives it to them: assigned, shared with the unit,
    // and not in its owner's recycle bin, which is the owner's alone.
    const where = table === 'counselings' ? "((user_id = ? AND stage = 'final') OR counselor_id = ?)" : table === 'tasks' || table === 'goals' ? "(user_id = ? OR (assignee_id = ? AND visibility = 'unit' AND deleted_at IS NULL))" : 'user_id = ?';
    const params = where.includes('OR') ? [userId, userId] : [userId];
    let rows = (db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY created_at DESC`).all(...params) as Row[]).map((r) => hydrate(r, table as RecordTable)!);
    if (table === 'goals') rows = withGoalProgress(ctx, rows as never) as Row[];
    records[table] = rows;
  }
  // Who wrote what someone else wrote about the Marine: a counseling's counselor, an award's recorder. The ids are this
  // instance's, so the export names them too; an import keeps the name, never the id (ADR-0019).
  for (const r of records.counselings ?? []) withCounselingLabels(ctx, r, userId);
  for (const r of records.awards ?? []) withAwardLabel(ctx, r, userId);
  for (const r of records.duties ?? []) withDutyLabels(ctx, r, userId);
  // What each training's course values were verified against travels with it, as its page shows it (ADR-0029).
  if (records.trainings) records.trainings = withCourseDetail(ctx, records.trainings);
  const recordIds = new Map<string, Set<string>>();
  for (const [table, rows] of Object.entries(records)) recordIds.set(table, new Set(rows.map((r) => String(r.id))));

  // What hangs off the Marine's own records: one indexed lookup per record type, however many records there are.
  const onOwnRecords = (columns: string, from: 'attachments' | 'comments') => [...recordIds].flatMap(([table, ids]) => (ids.size
    ? db.prepare(`SELECT ${columns} FROM ${from} WHERE record_table = ? AND record_id IN (SELECT value FROM json_each(?))`).all(table, JSON.stringify([...ids])) as Row[]
    : []));
  // What a file is evidence of and what was written about it travel with it (ADR-0025).
  const attachmentColumns = 'id, record_table, record_id, uploaded_by, original_name, mime_type, size_bytes, sha256, created_at, deleted_at, kind, description, scan_status';
  const byOwnRecord = onOwnRecords(attachmentColumns, 'attachments');
  const byUpload = db.prepare(`SELECT ${attachmentColumns} FROM attachments WHERE uploaded_by = ?`).all(userId) as Row[];
  const seenAttachments = new Set<string>();
  const attachmentRows = [...byOwnRecord, ...byUpload]
    .filter((a) => { const id = String(a.id); if (seenAttachments.has(id)) return false; seenAttachments.add(id); return true; })
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  // Who added a file somebody else added, by name: the id is this instance's, and an import makes the importer the
  // uploader (ADR-0019), so the name is what says who it first came from.
  for (const a of attachmentRows) { a.uploader_label = a.uploaded_by !== userId ? personLabel(ctx, a.uploaded_by) : null; a.file = attachmentPath(a); }
  // What is said about a file belongs to the record it hangs on, and whoever keeps that record may have rewritten it
  // since. For a file the Marine added to somebody else's record, the export says what it is only while the Marine can
  // still open that record (ADR-0025). The file they supplied, and its name, stay theirs to take.
  const scope = scopeFor(ctx, { id: userId });
  const opens = (a: Row) => {
    if (recordIds.get(String(a.record_table))?.has(String(a.record_id))) return true;
    const host = (RECORD_TABLE_NAMES as readonly string[]).includes(String(a.record_table)) ? getRecord(ctx, a.record_table as RecordTable, String(a.record_id)) : undefined;
    return Boolean(host && canRead(scope, userId, host));
  };
  for (const a of attachmentRows) if (!opens(a)) { a.kind = null; a.description = null; }

  // Notices are checked as the list checks them (ADR-0031): one about a record the Marine may no longer open is left out,
  // and one about a record names it as it is called now, never what anybody wrote.
  const notifications = exportableNotices(ctx, { id: userId }, scope) as Row[];

  const commentColumns = 'id, record_table, record_id, author_id, body, mentions, edited_at, created_at, deleted_at, kind, addressee_id, state, reply_to, closed_at, private';
  const ownComments = db.prepare(`SELECT ${commentColumns} FROM comments WHERE author_id = ?`).all(userId) as Row[];
  const seenComments = new Set<string>();
  // What others said on the Marine's records, as it stands: words its author or a moderator removed are not theirs to take.
  const commentRows = [...ownComments, ...onOwnRecords(commentColumns, 'comments').filter((c) => c.author_id === userId || c.deleted_at == null)]
    .filter((c) => { const id = String(c.id); if (seenComments.has(id)) return false; seenComments.add(id); return true; })
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .map((c) => ({ ...c, body: withoutCardNumbers(db, String(c.body ?? '')) }));
  const { rows: auditTrail, cut: auditTrailCut } = personalAuditTrail(ctx, userId);
  const aiUsage = db.prepare('SELECT day, workflow, model, requests, prompt_tokens, completion_tokens, total_tokens, failures FROM ai_usage_daily WHERE user_id = ? ORDER BY day DESC').all(userId) as Row[];
  const emails = db.prepare('SELECT id, to_address, kind, subject, status, error, created_at FROM email_log WHERE user_id = ? ORDER BY created_at DESC').all(userId) as Row[];
  const maradminState = db.prepare('SELECT s.*, m.number, m.title FROM maradmin_user_state s LEFT JOIN maradmins m ON m.id = s.maradmin_id WHERE s.user_id = ?').all(userId) as Row[];
  const passkeys = listPasskeys(ctx, userId);
  const sessions = db.prepare('SELECT created_at, last_used_at, method, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC').all(userId) as Row[];

  const contributions = db.prepare('SELECT id, work_item_id, unit_id, kind, step, subject_id, body, supersedes_id, occurred_at, created_at FROM work_events WHERE actor_id = ? ORDER BY created_at').all(userId) as Row[];
  const drafts = db.prepare('SELECT * FROM record_drafts WHERE user_id = ? ORDER BY created_at').all(userId) as Row[];
  // The forms they saved to finish later (ADR-0030), each as they left it. One about another Marine, an award they would
  // recommend or a change to an assignment, stays in Vantage with its Marine's unit, as a report package about them does:
  // what a leader drafts about a Marine is not carried out in the leader's own copy.
  const savedDrafts = (db.prepare('SELECT id, kind, title, payload, version, created_at, updated_at FROM form_drafts WHERE user_id = ? AND subject_id IS NULL AND deleted_at IS NULL ORDER BY created_at').all(userId) as Row[])
    .map((r) => { let payload: unknown = {}; try { payload = JSON.parse(String(r.payload)); } catch { /* kept as saved */ } return { ...r, payload }; });
  const careerSteps = db.prepare('SELECT * FROM career_steps WHERE user_id = ? ORDER BY created_at').all(userId) as Row[];
  const careerProfile = db.prepare('SELECT * FROM career_profiles WHERE user_id = ?').get(userId) as Row | undefined;
  // Their entries' moves between record types, with what each said before (ADR-0015).
  const lineage = db.prepare('SELECT * FROM record_lineage WHERE user_id = ? ORDER BY at').all(userId) as Row[];

  // What reviewers decided about the duty they stood, and why (ADR-0024).
  const dutyReviews = dutyReviewHistory(ctx, records.duties ?? [], userId);
  const counselingRevisions = counselingRevisionHistory(ctx, records.counselings ?? [], userId);

  const counts = Object.fromEntries(Object.entries(records).map(([t, rows]) => [t, rows.length]));
  const full = {
    format: PERSONAL_FORMAT, version: VERSION, exported_at: now(), instance: { display_name: ctx.runtime.displayName, organization: ctx.runtime.organizationName, metrics: ctx.runtime.metrics },
    profile: { ...user, prefs, rank } as Row & { username: string; rank: Row | null | undefined; prefs: unknown },
    readiness: readiness || null,
    fitness_reports: fitnessReports,
    units, memberships, membership_history: membershipPeriods, roles,
    personnel: { records: personnelRecords, responsibilities, history: personnelHistory },
    records,
    attachments: attachmentRows,
    notifications, comments: commentRows, audit_trail: auditTrail, audit_trail_cut: auditTrailCut, ai_usage: aiUsage, email_log: emails, maradmin_state: maradminState,
    contributions, drafts, saved_drafts: savedDrafts, career: { profile: careerProfile || null, steps: careerSteps }, record_moves: lineage, duty_reviews: dutyReviews, counseling_revisions: counselingRevisions,
    security: { passkeys, sessions, authenticator_enabled: Boolean(user.totp_enabled) },
    counts: { ...counts, attachments: attachmentRows.length, notifications: notifications.length, comments: commentRows.length, audit_trail: auditTrail.length, contributions: contributions.length, drafts: drafts.length, saved_drafts: savedDrafts.length, career_steps: careerSteps.length, fitness_reports: fitnessReports.length, record_moves: lineage.length, responsibilities: responsibilities.length, personnel_history: personnelHistory.length },
  };
  const archive = selection.all ? full : narrowExport(full, selection);
  const _files: Array<Row & { content: Buffer }> = attachments
    ? (archive.attachments as Row[]).filter((a) => !a.deleted_at).map((a) => ({ ...a, content: (db.prepare('SELECT content FROM attachments WHERE id = ?').get(String(a.id)) as { content: Buffer }).content }))
    : [];
  return { ...archive, _files };
}

/**
 * The export cut down to the categories chosen: each record type's rows in them, the attachments on those rows, and the
 * other datasets only when chosen. It says what it holds in `sections`, so an import knows what a missing dataset means.
 */
function narrowExport<T extends Record<string, unknown> & { records: Record<string, Row[]>; attachments: Row[]; fitness_reports: Row[]; duty_reviews: Row[]; counseling_revisions: Row[]; career: { profile: Row | null; steps: Row[] }; profile: Row }>(full: T, sel: SectionSelection): T {
  const records: Record<string, Row[]> = {};
  for (const [table, rows] of Object.entries(full.records)) {
    const chosen = sel.tables.get(table as ImportTable);
    if (!chosen) continue;
    records[table] = chosen === 'all' ? rows : rows.filter((r) => chosen.some((c) => inCategory(c, r)));
  }
  const kept = new Set(Object.entries(records).flatMap(([t, rows]) => rows.map((r) => `${t}:${String(r.id)}`)));
  const attachments = sel.attachments ? full.attachments.filter((a) => kept.has(`${String(a.record_table)}:${String(a.record_id)}`)) : [];
  const career = sel.tables.has('career_steps') ? full.career : null;
  const account = sel.account;
  const out: Record<string, unknown> = {
    format: full.format, version: full.version, exported_at: full.exported_at, instance: full.instance, sections: sel.keys,
    // Some of one's records may be handed to somebody else, who is told whose they are and not a card's number.
    owner: { id: full.profile.id, username: isCardUsername(String(full.profile.username)) ? null : full.profile.username, first_name: full.profile.first_name, last_name: full.profile.last_name },
    ...(sel.profile ? { profile: full.profile, readiness: full.readiness, fitness_reports: full.fitness_reports } : {}),
    ...(account ? { units: full.units, memberships: full.memberships, membership_history: full.membership_history, roles: full.roles, notifications: full.notifications, comments: full.comments, audit_trail: full.audit_trail, audit_trail_cut: full.audit_trail_cut, ai_usage: full.ai_usage, email_log: full.email_log, maradmin_state: full.maradmin_state, contributions: full.contributions, drafts: full.drafts, saved_drafts: full.saved_drafts, record_moves: full.record_moves, security: full.security } : {}),
    ...(sel.personnel ? { personnel: full.personnel } : {}),
    ...(career ? { career } : {}),
    records, attachments,
    // A duty's review history goes where the duty goes (ADR-0024).
    ...(records.duties ? { duty_reviews: full.duty_reviews.filter((v) => kept.has(`duties:${String(v.duty_id)}`)) } : {}),
    // So does a counseling's amendment history (ADR-0027).
    ...(records.counselings ? { counseling_revisions: full.counseling_revisions.filter((v) => kept.has(`counselings:${String(v.counseling_id)}`)) } : {}),
  };
  out.counts = { ...Object.fromEntries(Object.entries(records).map(([t, rows]) => [t, rows.length])), attachments: attachments.length, ...(career ? { career_steps: career.steps.length } : {}), ...(sel.profile ? { fitness_reports: full.fitness_reports.length } : {}) };
  return out as T;
}

/**
 * The most audit entries one personal export holds: the newest. The rest of an export is built in memory, and a leader's
 * trail over years can run to hundreds of thousands of entries. When there are more, the export says so
 * (`audit_trail_cut`, and the README), with how many there are and how far back it goes; it never leaves them out
 * silently.
 */
export const PERSONAL_AUDIT_MAX = 20_000;

export interface AuditTrailCut { kept: number; total: number; oldest_seq: number; oldest_at: string }

/**
 * What a person did, and what others did about them, newest first. Read as two branches merged in order, each from its
 * own index (idx_audit_actor, idx_audit_subject), so the newest entries come first without reading the rest: one OR
 * over both columns makes SQLite read and sort every entry of a busy leader, or walk the whole log.
 */
export function personalAuditTrail(ctx: AppContext, userId: string, max = PERSONAL_AUDIT_MAX): { rows: Row[]; cut: AuditTrailCut | null } {
  // Where an entry came from is the Marine's to take only for what they did: another person's address is for audit
  // readers alone, and the Marine's own view of who opened their record leaves it out too (GET /api/me/audit).
  const columns = `al.seq, al.id, al.at, al.action, al.entity, al.entity_id, al.unit_id, al.detail, CASE WHEN al.actor_id = @me THEN al.ip END AS ip, CASE WHEN al.actor_id = @me THEN 'me' ELSE COALESCE(${nameOf('u')}, al.actor_id) END AS actor, CASE WHEN al.subject_id = @me THEN 'me' ELSE COALESCE(${nameOf('s')}, al.subject_id) END AS subject`;
  const from = 'FROM audit_log al LEFT JOIN users u ON u.id = al.actor_id LEFT JOIN users s ON s.id = al.subject_id';
  const rows = ctx.db.prepare(`SELECT ${columns} ${from} WHERE al.actor_id = @me
    UNION ALL SELECT ${columns} ${from} WHERE al.subject_id = @me AND al.actor_id IS NOT @me
    ORDER BY seq DESC LIMIT @limit`).all({ me: userId, limit: max + 1 }) as Array<Row & { seq?: number }>;
  const kept = rows.slice(0, max);
  let cut: AuditTrailCut | null = null;
  if (rows.length > max) {
    const { n } = ctx.db.prepare('SELECT (SELECT COUNT(*) FROM audit_log WHERE actor_id = @me) + (SELECT COUNT(*) FROM audit_log WHERE subject_id = @me AND actor_id IS NOT @me) AS n').get({ me: userId }) as { n: number };
    const oldest = kept.at(-1)!;
    cut = { kept: kept.length, total: n, oldest_seq: Number(oldest.seq), oldest_at: String(oldest.at) };
  }
  // The entries keep the columns an export has always had; the position was only for putting them in order. Somebody
  // else's EDIPI is masked as the screen masks it: one a roster entry is keyed by, or one a card link's words carry. An
  // entry about the Marine keeps theirs whole.
  for (const r of kept) {
    delete r.seq;
    const aboutMe = r.subject === 'me' || (r.subject == null && r.actor === 'me' && r.entity !== 'personnel_roster');
    if (!aboutMe) withoutEdipis(r);
  }
  return { rows: kept, cut };
}

const flat = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v != null && typeof v === 'object' ? JSON.stringify(v) : v]));
const fileOwner = (ctx: AppContext, userId: string) => nameForFile(ctx.db.prepare('SELECT username, first_name, last_name FROM users WHERE id = ?').get(userId) as Parameters<typeof nameForFile>[0]);
const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'file';

type Archive = Omit<ReturnType<typeof buildPersonalExport>, '_files'>;

/** The profile and readiness as one spreadsheet row, under the columns an import reads (shared/recordTransfer.ts). */
function profileRow(archive: Archive): Row {
  const profile = archive.profile as Row & { rank?: Row | null };
  const readiness = (archive.readiness || {}) as Row;
  const row: Row = {};
  for (const c of PROFILE_COLUMNS) row[c.header] = c.key === 'rank_id' ? (profile.rank as Row | null)?.abbr ?? profile.rank_id ?? '' : profile[c.key] ?? '';
  for (const c of READINESS_COLUMNS) row[c.header] = readiness[c.key] ?? '';
  return { ...row, Username: profile.username, Email: profile.email ?? '' };
}

const CSV_NAMES: Record<string, string> = { career_steps: 'career-steps' };

/**
 * The export as a ZIP: README, vantage-export.json, a CSV per dataset, and the files. Each record type's CSV uses the
 * columns an import reads, so the CSVs come back as well as the JSON does. `day` is the reader's today (todayOf), which
 * the file and its README are named for; without one it is the UTC day. exported_at stays the moment itself.
 */
export function buildPersonalExportZip(ctx: AppContext, userId: string, { sections = null as readonly string[] | null, day = null as string | null } = {}): { buffer: Buffer; filename: string; counts: Record<string, number> } {
  const data = buildPersonalExport(ctx, userId, { sections });
  const { _files, ...archive } = data;
  const stamp = day ?? archive.exported_at.slice(0, 10);
  const owner = fileOwner(ctx, userId);
  const entries: ZipEntry[] = [];
  const readme = [
    `Vantage personal export for ${owner} (${stamp})`, '',
    'vantage-export.json holds everything in one structured file. The CSVs are the same data one dataset per file, for spreadsheets.',
    'Import records (Settings, Your data) reads this ZIP back: awards stay awards, training stays training, files stay on their records.',
    'attachments/ holds the files you uploaded, named <record>-<attachment id>-<original name>. attachments.csv lists each with what it is evidence of, its description, who added it and when.', '',
    'Records include entries in the recycle bin (deleted_at is set). Evaluations of record are on MOL.',
    ...('sections' in archive ? ['', `Holds only: ${(archive as unknown as { sections: string[] }).sections.map((k) => categoryOf(k)?.label ?? k).join(', ')}.`] : []),
    ...(archive.audit_trail_cut ? ['', auditCutNote(archive.audit_trail_cut)] : []),
    '', 'Datasets:', ...Object.entries(archive.counts).map(([k, v]) => `  ${k}: ${v}`),
  ].join('\n');
  entries.push({ name: 'README.txt', data: readme });
  entries.push({ name: 'vantage-export.json', data: JSON.stringify(archive, null, 2) });
  if (archive.profile) entries.push({ name: 'profile.csv', data: `\uFEFF${rowsToCsv([profileRow(archive)])}` });
  if (archive.readiness) entries.push({ name: 'readiness.csv', data: rowsToCsv([flat(archive.readiness)]) });
  if (archive.units) {
    entries.push({ name: 'units.csv', data: rowsToCsv(archive.units.map(flat)) });
    entries.push({ name: 'memberships.csv', data: rowsToCsv(archive.memberships.map(flat)) });
    entries.push({ name: 'membership-history.csv', data: rowsToCsv(archive.membership_history.map((p) => flat({ ...p }))) });
    entries.push({ name: 'roles.csv', data: rowsToCsv(archive.roles.map(flat)) });
  }
  if (archive.personnel) {
    entries.push({ name: 'personnel-records.csv', data: rowsToCsv(archive.personnel.records.map(flat)) });
    entries.push({ name: 'responsibilities.csv', data: rowsToCsv(archive.personnel.responsibilities.map(flat)) });
    entries.push({ name: 'personnel-history.csv', data: rowsToCsv(archive.personnel.history.map(flat)) });
  }
  for (const [table, rows] of Object.entries(archive.records)) {
    // The import's own columns; a bare "Unit" is an import alias for the action unit, so the unit is "Unit ID".
    entries.push({ name: `${table}.csv`, data: `\uFEFF${rowsToCsv(ownRows(rows, userId).map((r) => ({ ...sheetRow(table as ImportTable, r), ...extraColumns(table, r) })), [...sheetHeaders(table as ImportTable), ...extraHeaders(table)])}` });
  }
  if (archive.fitness_reports) entries.push({ name: 'fitness-reports.csv', data: `\uFEFF${rowsToCsv(archive.fitness_reports.map(flat), FITNESS_REPORT_HEADERS)}` });
  if (archive.career) entries.push({ name: 'career-steps.csv', data: `\uFEFF${rowsToCsv(archive.career.steps.map((r) => sheetRow('career_steps', r)), sheetHeaders('career_steps'))}` });
  entries.push({ name: 'attachments.csv', data: rowsToCsv(archive.attachments.map(flat)) });
  if (archive.notifications) {
    entries.push({ name: 'notifications.csv', data: rowsToCsv(archive.notifications.map(flat)) });
    entries.push({ name: 'comments.csv', data: rowsToCsv(archive.comments.map(flat)) });
    entries.push({ name: 'audit-trail.csv', data: rowsToCsv(archive.audit_trail.map(flat)) });
    entries.push({ name: 'ai-usage.csv', data: rowsToCsv(archive.ai_usage.map(flat)) });
    entries.push({ name: 'email-log.csv', data: rowsToCsv(archive.email_log.map(flat)) });
    entries.push({ name: 'contributions.csv', data: rowsToCsv(archive.contributions.map(flat)) });
    entries.push({ name: 'drafts.csv', data: rowsToCsv(archive.drafts.map(flat)) });
    entries.push({ name: 'saved-drafts.csv', data: rowsToCsv(((archive as { saved_drafts?: Row[] }).saved_drafts ?? []).map(flat)) });
    entries.push({ name: 'record-moves.csv', data: rowsToCsv(archive.record_moves.map(flat)) });
  }
  if ('duty_reviews' in archive && (archive.duty_reviews as Row[]).length) entries.push({ name: 'duty-reviews.csv', data: rowsToCsv((archive.duty_reviews as Row[]).map(flat)) });
  if ('counseling_revisions' in archive && (archive.counseling_revisions as Row[]).length) entries.push({ name: 'counseling-revisions.csv', data: rowsToCsv((archive.counseling_revisions as Row[]).map(flat)) });
  for (const f of _files) entries.push({ name: attachmentPath(f), data: f.content as Buffer, modified: new Date(String(f.created_at)) });
  return { buffer: buildZip(entries), filename: `vantage-${safeName(owner)}-${stamp}${'sections' in archive ? '-selected' : ''}.zip`, counts: archive.counts };
}

/** What the README says when the audit trail in an export is not the whole of it. */
export const auditCutNote = (cut: AuditTrailCut) =>
  `audit-trail.csv and audit_trail hold the newest ${cut.kept.toLocaleString('en-US')} of the ${cut.total.toLocaleString('en-US')} audit entries by you or about you, back to ${cut.oldest_at.slice(0, 10)} (entry ${cut.oldest_seq}). The older ones are not in this export; they remain in Vantage's audit trail.`;

/** What a record type's spreadsheet carries beyond the import's columns: who else wrote it. */
const extraHeaders = (table: string) => (table === 'counselings' || table === 'awards' || table === 'duties' ? ['Recorded By'] : []);
const extraColumns = (table: string, r: Row): Row => (table === 'counselings' ? { 'Recorded By': r.counselor_label ?? '' } : table === 'awards' || table === 'duties' ? { 'Recorded By': r.recorder_label ?? '' } : {});

/**
 * Who counseled, for anyone's file but the counselor's own, and in that one, whom they counseled. A counseling a retention
 * schedule anonymized names nobody, in a file as on its page and worksheet (`isAnonymizedCounseling`).
 */
function withCounselingLabels(ctx: AppContext, r: Row, readerId: string) {
  if (isAnonymizedCounseling(r)) return;
  if (r.counselor_id && r.counselor_id !== readerId) r.counselor_label = personLabel(ctx, r.counselor_id);
  if (r.user_id !== readerId) r.subject_label = personLabel(ctx, r.user_id);
}

/** Who recommended an award, where that is not the Marine it is for. An anonymized one names nobody here either. */
function withAwardLabel(ctx: AppContext, r: Row, ownerId: string) {
  if (r.recorded_by && r.recorded_by !== ownerId && !isAnonymizedAward(r)) r.recorder_label = personLabel(ctx, r.recorded_by);
}

/**
 * A duty as a file keeps it: its type by code and name (its id is this instance's, and an import finds the type again by
 * code, ADR-0023), and who recorded it and who reviewed it by name, never id. A duty a retention schedule anonymized
 * names nobody, in a file as on a page (`isAnonymizedDuty`).
 */
function withDutyLabels(ctx: AppContext, r: Row, ownerId: string) {
  const type = ctx.db.prepare('SELECT code, name FROM duty_types WHERE id = ?').get(r.duty_type_id) as { code: string; name: string } | undefined;
  r.duty_type = type?.code ?? null;
  r.duty_type_name = type?.name ?? null;
  if (isAnonymizedDuty(r)) return;
  if (r.recorded_by && r.recorded_by !== ownerId) r.recorder_label = personLabel(ctx, r.recorded_by);
  if (r.reviewed_by) r.reviewer_label = personLabel(ctx, r.reviewed_by);
  if (r.points_overridden_by) r.overrider_label = personLabel(ctx, r.points_overridden_by);
}

/**
 * The review history of the duty a person stood (ADR-0024): each decision on it, by whom (by name, never id; "me" for
 * their own), when and why. Nobody is named on a duty a retention schedule anonymized.
 */
function dutyReviewHistory(ctx: AppContext, duties: Row[], userId: string): Row[] {
  const own = duties.filter((d) => d.user_id === userId);
  if (!own.length) return [];
  const anonymized = new Set(own.filter((d) => isAnonymizedDuty(d)).map((d) => String(d.id)));
  const rows = ctx.db.prepare(`SELECT id, duty_id, actor_id, event, from_status, to_status, reason, calculated_points, approved_points, scoring_version, override, created_at
                               FROM duty_reviews WHERE duty_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, rowid`).all(JSON.stringify(own.map((d) => String(d.id)))) as Row[];
  return rows.map(({ actor_id, ...r }) => ({ ...r, actor: actor_id === userId ? 'me' : anonymized.has(String(r.duty_id)) ? null : personLabel(ctx, actor_id) }));
}

/**
 * The amendment history of the counselings in the export (ADR-0027): what each said before each amendment, who amended
 * it (by name, never id; "me" for the exporter), when and why. Kept as written; anonymized ones carry the retention notice, and name
 * nobody.
 */
function counselingRevisionHistory(ctx: AppContext, counselings: Row[], userId: string): Row[] {
  if (!counselings.length) return [];
  const anonymized = new Set(counselings.filter((c) => isAnonymizedCounseling(c)).map((c) => String(c.id)));
  const rows = ctx.db.prepare(`SELECT id, counseling_id, revision, content, finalized_at, acknowledged_at, amended_by, reason, changed, created_at
                               FROM counseling_revisions WHERE counseling_id IN (SELECT value FROM json_each(?)) ORDER BY counseling_id, revision`).all(JSON.stringify(counselings.map((c) => String(c.id)))) as Row[];
  return rows.map(({ amended_by, content, ...r }) => {
    let parsed: unknown = content;
    try { parsed = JSON.parse(String(content)); } catch { /* the retention notice, kept as it is */ }
    return { ...r, content: parsed, amended_by: amended_by === userId ? 'me' : anonymized.has(String(r.counseling_id)) ? null : personLabel(ctx, String(amended_by)) };
  });
}

/**
 * A record type's rows for a spreadsheet, which an import reads back as its reader's own: only the exporter's. What they
 * wrote about another Marine, and what someone else set them, stay in the JSON, where an import knows them for what they
 * are (ADR-0019).
 */
const ownRows = (rows: Row[], userId: string) => rows.filter((r) => !r.user_id || String(r.user_id) === userId);

/** The fitness reports as the Marine entered them, a removed one with the day it was removed (ADR-0047). */
const FITNESS_REPORT_HEADERS = ['id', ...FITNESS_REPORT_COLUMNS, 'version', 'created_at', 'updated_at', 'deleted_at'];

/** The export as one workbook: a sheet per record type under the import's columns, the profile, and an About sheet. */
export function buildPersonalExportWorkbook(ctx: AppContext, userId: string, { sections = null as readonly string[] | null, day = null as string | null } = {}): { buffer: Buffer; filename: string; counts: Record<string, number> } {
  const { _files, ...archive } = buildPersonalExport(ctx, userId, { sections, attachments: false });
  void _files;
  const stamp = day ?? archive.exported_at.slice(0, 10);
  const owner = fileOwner(ctx, userId);
  const sheets: SheetOut[] = [];
  const grid = (headers: string[], rows: Row[]): SheetOut['rows'] => [headers, ...rows.map((r) => headers.map((h) => cellValue(r[h])))];
  if (archive.profile) { const row = profileRow(archive); sheets.push({ name: 'Profile', rows: grid(Object.keys(row), [row]) }); }
  let others = 0;
  for (const [table, rows] of Object.entries(archive.records)) {
    const t = table as ImportTable;
    const own = ownRows(rows, userId);
    others += rows.length - own.length;
    sheets.push({ name: TABLE_LABELS[t].many, rows: grid([...sheetHeaders(t), ...extraHeaders(t)], own.map((r) => ({ ...sheetRow(t, r), ...extraColumns(t, r) }))) });
  }
  if (archive.career) sheets.push({ name: TABLE_LABELS.career_steps.many, rows: grid(sheetHeaders('career_steps'), archive.career.steps.map((r) => sheetRow('career_steps', r))) });
  if (archive.fitness_reports) sheets.push({ name: 'Fitness reports', rows: grid(FITNESS_REPORT_HEADERS, archive.fitness_reports) });
  if (archive.personnel) sheets.push({ name: 'Personnel history', rows: grid(['at', 'org_id', 'unit_id', 'field', 'from_value', 'to_value', 'source', 'reason', 'actor'], archive.personnel.history as Row[]) });
  sheets.push({ name: 'About', rows: [
    ['Vantage personal export'], ['Exported', archive.exported_at], ['For', owner], ['Format', `${PERSONAL_FORMAT} as a workbook`],
    ['Holds', ('sections' in archive ? (archive as unknown as { sections: string[] }).sections : ['everything']).map((k) => categoryOf(k)?.label ?? k).join(', ')],
    ['Files', 'Attachments are not in a workbook. Export a ZIP to keep them.'],
    ...(others ? [['Not here', `${others} records that are other Marines' (counselings you recorded about them, tasks and goals they set you). Export JSON or a ZIP to keep them.`]] : []),
    ['Import', 'Import records (Settings, Your data) reads this workbook back: each sheet goes into its own record type.'],
  ] });
  return { buffer: writeWorkbook(sheets), filename: `vantage-${safeName(owner)}-${stamp}.xlsx`, counts: archive.counts };
}

const cellValue = (v: unknown): string | number | null => (v == null ? null : typeof v === 'number' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** One category as a CSV, under the import's columns: one record type, or the profile. */
export function buildPersonalExportCsv(ctx: AppContext, userId: string, key: string, day: string | null = null): { text: string; filename: string; counts: Record<string, number> } {
  const category = categoryOf(key);
  if (!category || (!category.table && key !== 'profile')) throw badRequest('A CSV holds one record type. Choose one category, or download a ZIP or a workbook.', { code: 'csv_one_category' });
  const { _files, ...archive } = buildPersonalExport(ctx, userId, { sections: [key], attachments: false });
  void _files;
  const stamp = day ?? archive.exported_at.slice(0, 10);
  const owner = fileOwner(ctx, userId);
  if (key === 'profile') return { text: `\uFEFF${rowsToCsv([profileRow(archive)])}`, filename: `vantage-${safeName(owner)}-profile-${stamp}.csv`, counts: { profile: 1 } };
  const t = category.table!;
  const rows = t === 'career_steps' ? archive.career?.steps ?? [] : ownRows(archive.records[t] ?? [], userId);
  return {
    text: `\uFEFF${rowsToCsv(rows.map((r) => ({ ...sheetRow(t, r), ...extraColumns(t, r) })), [...sheetHeaders(t), ...extraHeaders(t)])}`,
    filename: `vantage-${safeName(owner)}-${CSV_NAMES[key] ?? key}-${stamp}.csv`, counts: { [key]: rows.length },
  };
}

/**
 * One record and the files on it, as its page downloads it (ADR-0019): vantage-record/1 JSON, a CSV row under the import's
 * columns, or a ZIP of both with the files. The caller has already decided the reader may open the record.
 */
export function buildRecordExport(ctx: AppContext, table: ImportTable, row: Row, format: 'json' | 'csv' | 'zip', { files = true } = {}): { body: Buffer | string; filename: string; contentType: string; attachments: number } {
  // Each file with what is tracked about it (ADR-0025): what it is, what was written about it, and who added it by name,
  // never by id, which is this instance's. A record in the recycle bin shows no files anywhere: they are not listed or
  // opened there, so its own export neither describes nor carries them. Restoring it brings them back, and a person's
  // whole export still holds everything of theirs, the bin included.
  const meta = row.deleted_at ? [] : (ctx.db.prepare('SELECT id, record_table, record_id, original_name, mime_type, size_bytes, sha256, created_at, kind, description, scan_status, uploaded_by FROM attachments WHERE record_table = ? AND record_id = ? AND deleted_at IS NULL ORDER BY created_at').all(table, String(row.id)) as Row[])
    .map(({ uploaded_by, ...a }) => ({ ...a, uploader_label: personLabel(ctx, uploaded_by), file: attachmentPath(a) }) as Row);
  const record: Row = { ...row };
  if (table === 'counselings') withCounselingLabels(ctx, record, String(row.user_id));
  if (table === 'awards') withAwardLabel(ctx, record, String(row.user_id));
  if (table === 'duties') withDutyLabels(ctx, record, String(row.user_id));
  if (table === 'trainings') Object.assign(record, withCourseDetail(ctx, [record])[0]);
  const doc = { format: RECORD_FORMAT, version: VERSION, exported_at: now(), table, record, attachments: meta };
  const stem = `vantage-${TABLE_LABELS[table].one.replace(/\s+/g, '-')}-${String(row.id).slice(0, 8)}`;
  const csv = `\uFEFF${rowsToCsv([{ ...sheetRow(table, record), ...extraColumns(table, record) }], [...sheetHeaders(table), ...extraHeaders(table)])}`;
  if (format === 'json') return { body: JSON.stringify(doc, null, 2), filename: `${stem}.json`, contentType: 'application/json; charset=utf-8', attachments: 0 };
  if (format === 'csv') return { body: csv, filename: `${stem}.csv`, contentType: 'text/csv; charset=utf-8', attachments: 0 };
  const entries: ZipEntry[] = [{ name: 'record.json', data: JSON.stringify(doc, null, 2) }, { name: 'record.csv', data: csv }];
  if (files) for (const a of meta) entries.push({ name: String(a.file), data: (ctx.db.prepare('SELECT content FROM attachments WHERE id = ?').get(String(a.id)) as { content: Buffer }).content, modified: new Date(String(a.created_at)) });
  return { body: buildZip(entries), filename: `${stem}.zip`, contentType: 'application/zip', attachments: files ? meta.length : 0 };
}
