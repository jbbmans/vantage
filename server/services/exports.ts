import type { AppContext } from '../context.ts';
import { RECORD_TABLE_NAMES } from './records.ts';
import { VERSION } from '../version.ts';
import { now } from '../lib/ids.ts';
import { audit, verifyAuditChain } from './audit.ts';
import { hmac } from '../lib/crypto.ts';
import { sanitizeEmailHtml } from '../lib/sanitizeHtml.ts';
import { loadRuntime } from '../runtime.ts';
import { appendRestore, chainPoint, settleDroppedMail } from './restoreLog.ts';
import { SERVICE_ARCHIVE_FORMAT, dataExportProblem } from '../../shared/dataTransfer.ts';
import { nextTurn, type Spool } from '../lib/spool.ts';
import { writeLineage } from './recovery.ts';
import { applyRuntimeLocks } from './deployment.ts';
import { auditAppendOnlyTriggers, dropAuditAppendOnlyTriggers, dropInstanceBoundaryTriggers, dropMembershipHistoryTriggers, dropPersonnelHistoryTriggers, foundOrganizations, instanceBoundaryTriggers, instanceBoundaryViolations, membershipHistoryTriggers, metaSet, openMissingMembershipPeriods, personnelHistoryTriggers, stampAttachmentUnits, backfillAwardRecorders, linkBilletsByTitle, dropTimeframeTriggers, timeframeTriggers, timeframeViolations, grantDutyReviewToStandardRoles, backfillWorkflowMessages, carryLegacyAnnouncement, SCHEMA_VERSION } from '../db/index.ts';
import { sealBacklog } from './caseSeal.ts';
import { loadChainKey, resealStoredSecrets, secretsOf } from '../lib/keys.ts';

const keyCheck = (secret: string) => hmac(secret, 'vantage-instance-key-check');
/** How much of the archive is gathered before each write to its spool. */
const ARCHIVE_CHUNK = 1024 * 1024;

export const EXPORT_TABLES = [
  'ranks', 'users', 'readiness', 'units', 'unit_members', 'roles', 'member_roles', 'passkeys', 'recovery_codes',
  // Who belonged where, and when (ADR-0009): a moved instance keeps its people's histories.
  'unit_membership_periods',
  // Tenancy and authority (ADR-0006): who runs the platform, which organizations exist, who owns them, who looked in.
  'organizations', 'platform_roles', 'org_roles', 'access_grants',
  // Features Vantage turned off for one Unit Instance (ADR-0014): a moved service keeps what it withheld, and why.
  'instance_feature_flags',
  // Each Unit Instance's own configuration (ADR-0012): its billets, duty types and training requirements.
  'unit_billets', 'duty_types', 'training_requirements', 'duty_scoring_policies',
  // Each Marine's personnel record in each Unit Instance, and its history (ADR-0017).
  'personnel_records', 'personnel_responsibilities', 'personnel_events',
  // Approved course sources and every catalog applied for them (ADR-0029): before the trainings verified against them.
  'course_sources', 'course_catalog_loads', 'course_catalog_entries',
  ...RECORD_TABLE_NAMES,
  // Each duty's review history (ADR-0024): a moved service keeps who decided what, when and why. After the duties it hangs on.
  'duty_reviews',
  // Each counseling's amendment history (ADR-0027): what it said before each amendment, and who amended it, when and why.
  'counseling_revisions',
  'source_files', 'import_jobs', 'work_items', 'work_actions', 'work_events', 'work_event_seals', 'work_event_heads', 'work_views',
  // The financial error reports each unit filed, as they were filed, and the kinds it files (ADR-0021).
  'error_report_types', 'error_snapshots', 'error_snapshot_rows',
  // Guidance on file for the case diagnoser (ADR-0022): the service's official guidance, each instance's own, and its examples.
  'case_guidance',
  // What people said about a diagnosis's recommendations (ADR-0073), after the guidance a correction may be linked to.
  'diagnosis_feedback',
  // A person's own drafts and career plan move with the instance too, and the forms they saved to finish later (ADR-0030).
  'record_drafts', 'form_drafts', 'career_steps', 'career_profiles',
  // The fitness reports each Marine entered (ADR-0047): theirs, so a moved instance keeps them.
  'fitness_reports',
  // Where an entry was moved from, and what it said (ADR-0015): an undo still works on the host it moves to.
  'record_lineage',
  // What each person imported, and what each import wrote (ADR-0019): an undo still works on the host it moves to.
  'record_imports', 'record_import_origins',
  // Report Studio: a draft and every revision it has been saved as.
  'report_drafts', 'report_revisions',
  // Saved reports' choices (ADR-0020): a moved instance keeps the reports its people run.
  'report_definitions',
  'contacts', 'connectors', 'threads', 'thread_messages', 'thread_links',
  'attachments', 'comments', 'unit_invites', 'unit_invite_uses', 'support_tickets', 'support_messages',
  // A leader's messages to a unit, who each went to and the files they carried (ADR-0049): kept 180 days wherever it runs.
  'team_messages', 'team_message_recipients', 'team_message_files',
  // Each setting's history, the announcements and the maintenance planned ahead (ADR-0053): a moved service keeps who
  // changed what, and still says what it was to say. The drafts not yet published move too (ADR-0075).
  'setting_changes', 'setting_drafts', 'announcements', 'scheduled_maintenance', 'welcome_messages', 'brand_marks',
  // Which Unit Instances are demonstrations, and who was added to each until when (ADR-0076).
  'demo_instances', 'demo_people',
  'personnel_roster', 'personnel_sync_runs',
  // Holds and schedules decide what may be destroyed; a moved instance that forgot them would destroy what is held.
  'legal_holds', 'retention_schedules', 'disposition_runs',
  'audit_log', 'notifications', 'maradmins', 'maradmin_user_state', 'ai_usage_daily', 'product_events', 'email_log',
  // Each Unit Instance's counts and the service's, day by day (ADR-0054): a moved service keeps its graphs.
  'instance_daily_counts', 'service_daily_counts', 'meta',
] as const;

/**
 * meta keys that describe this database and host rather than the service's data: its schema, the migrations and releases
 * that ran on it and how far its migrations are audited (ADR-0013), and the backups taken of it (ADR-0011). An import keeps this host's, so Operations does not report
 * the old host's history, a backup this database never had, or a schema the archive's build ran.
 */
const HOST_META = [
  'schema_version', 'migration_history', 'migration_history_since', 'migration_audited_through', 'release_history', 'backup_history', 'last_backup_at',
  // Which database this is, and what was upgraded, restored and backed up on it (ADR-0014), and the drills run on its
  // backups (ADR-0041).
  'database_id', 'upgrade_history', 'restore_history', 'drill_history',
  // What the scheduled upkeep last found in this file (ADR-0042).
  'database_upkeep',
  // Which server holds this database now (server/db/writerLease.ts).
  'writer_lease',
  // How far this host's audit forwarding has got (server/services/auditSink.ts).
  'audit_forward_cursor',
  // When this database's scheduled jobs first ran (server/services/operations.ts).
  'long_jobs_since',
] as const;

/**
 * Tables left out of the archive on purpose: sign-ins, links, queued mail, support's approvals to change an account's
 * sign-in and the approvals to change a security-relevant limit, which belong to the old host. Each approval and its use
 * is in the audit trail, which moves, and a limit change also in its setting's history. The scheduled jobs' runs are the
 * old host's processes' (ADR-0054); a run started by hand is in the trail as job_run.
 */
export const NOT_EXPORTED = ['sessions', 'tokens', 'passkey_challenges', 'email_queue', 'connector_auth_states', 'oidc_states', 'demo_workspaces', 'credential_approvals', 'limit_approvals', 'job_runs'] as const;

/**
 * What a person entered that is not one of the record tables: the queue and its files, drafts, correspondence, fitness
 * reports and career steps. An import empties these too, so a host that holds any of them is not a fresh one. Case
 * guidance, course sources and catalogs, and filed error reports are left out: an operator may have put those on file
 * before loading the archive.
 */
const WORK_TABLES = ['work_items', 'source_files', 'report_drafts', 'record_drafts', 'form_drafts', 'contacts', 'threads', 'fitness_reports', 'career_steps'] as const;

/** The whole service, read at once so the archive is one consistent snapshot (it is imported back): every table's rows. */
function instanceSnapshot(ctx: AppContext) {
  const head = { format: SERVICE_ARCHIVE_FORMAT, version: VERSION, exported_at: now(), key_check: keyCheck(ctx.config.secret) };
  const tables = new Map<string, Array<Record<string, unknown>>>();
  for (const table of EXPORT_TABLES) tables.set(table, ctx.db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>);
  return { head, tables };
}

/** A row as the archive carries it: bytes, such as an attachment's contents, as base64. */
function portable(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = Buffer.isBuffer(v) ? { $bytes: v.toString('base64') } : v;
  return out;
}

export function exportInstance(ctx: AppContext) {
  const { head, tables } = instanceSnapshot(ctx);
  return { ...head, tables: Object.fromEntries([...tables].map(([table, rows]) => [table, rows.map(portable)])) };
}

/**
 * The service archive drawn into a spool for the export lane (ADR-0057): the same JSON value as exportInstance, its format
 * mark first, read as one snapshot and then written table by table, a few thousand rows at a time with a turn of the event
 * loop between them, rather than built as one string. Each table's rows are let go once written.
 */
export async function drawInstanceArchive(ctx: AppContext, spool: Spool): Promise<void> {
  const { head, tables } = instanceSnapshot(ctx);
  await spool.write(`${JSON.stringify(head).slice(0, -1)},"tables":{`);
  let first = true;
  for (const table of EXPORT_TABLES) {
    const rows = tables.get(table)!;
    tables.delete(table);
    let text = `${first ? '' : ','}${JSON.stringify(table)}:[`;
    first = false;
    for (let i = 0; i < rows.length; i++) {
      text += `${i ? ',' : ''}${JSON.stringify(portable(rows[i]))}`;
      if (text.length >= ARCHIVE_CHUNK) {
        await spool.write(text);
        text = '';
        await nextTurn();
      }
    }
    await spool.write(`${text}]`);
  }
  await spool.write('}}');
}

export function importInstance(ctx: AppContext, archive: { format?: string; key_check?: string; tables?: Record<string, Array<Record<string, unknown>>> }, actorId: string) {
  // A data export is not a backup, and says so rather than failing as an unknown file (ADR-0014).
  const notBackup = dataExportProblem(archive);
  if (notBackup) throw new Error(notBackup);
  if (archive?.format !== 'vantage-instance/1' || !archive.tables) throw new Error('That file is not a Vantage instance archive.');
  if (archive.key_check && !secretsOf(ctx.config).some((secret) => keyCheck(secret) === archive.key_check)) throw new Error('This archive was exported under a different VANTAGE_SECRET. Set the same secret on this host before importing, or authenticator secrets and the audit chain will not verify.');
  // Only what this build can hold, and only with the trail it was exported with, as restore.ts takes a backup (ADR-0014).
  // An archive from a newer build would bring columns and tables this one does not know, and they would be dropped
  // without a word; an archive without its trail would bring every record and leave a chain that holds only this import.
  const archiveSchema = Number((archive.tables.meta || []).find((m) => m.key === 'schema_version')?.value ?? 0);
  if (archiveSchema > SCHEMA_VERSION) throw new Error(`This archive is at schema ${archiveSchema}, newer than this build's ${SCHEMA_VERSION}. Import it with the build that exported it, or a later one.`);
  if (!(archive.tables.audit_log || []).length) throw new Error('This archive holds no audit trail. A Vantage instance archive always carries the trail it was exported with; export it again from the source instance.');
  // A fresh instance is its first run: one account, one Unit Instance, and no record or work of any kind. Every table the
  // archive replaces is emptied, the trail with them, so one that holds a person's work is never taken for fresh.
  const count = (sql: string) => (ctx.db.prepare(sql).get() as { n: number }).n;
  const users = count('SELECT COUNT(*) AS n FROM users');
  const instances = count('SELECT COUNT(*) AS n FROM organizations');
  const entered = [...RECORD_TABLE_NAMES, ...WORK_TABLES].some((table) => ctx.db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get());
  if (users > 1 || instances > 1 || entered) throw new Error('Import only into a fresh instance (one operator account, one Unit Instance, no records or work).');
  // Read now: the archive replaces this host's accounts, and the importer's may not be among the ones it brings.
  const importer = ctx.db.prepare('SELECT username, first_name, last_name FROM users WHERE id = ?').get(actorId) as { username: string; first_name: string; last_name: string } | undefined;
  const replaced = chainPoint(ctx.db);
  const counts: Record<string, number> = {};
  // An archive from before organizations has none: its governance rows go to the oldest top unit's organization, the
  // same rule the migration follows, and its units found their organizations once they are in.
  const legacy = !archive.tables.organizations;
  const firstRoot = legacy
    ? ((archive.tables.units || []).filter((u) => !u.parent_id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0]?.id as string | undefined) ?? null
    : null;
  const ORG_OWNED = new Set(['personnel_roster', 'retention_schedules', 'legal_holds', 'disposition_runs', 'personnel_sync_runs']);
  // Files attached before they kept a unit get the one their record sits in, as migration 017 gives a live database's.
  const unstamped = (archive.tables.attachments || []).some((a) => !('unit_id' in a));
  // An archive from before 023 names nobody as an award's recorder; its create entries do, as the migration reads them.
  const unrecorded = (archive.tables.awards || []).some((a) => !('recorded_by' in a));
  // An archive from before 024 links no membership to its billet; the titles do, as the migration reads them.
  const unlinked = (archive.tables.unit_members || []).some((m) => !('billet_id' in m));
  // An archive from before 032 has no review history and roles from before duty was reviewed: its standard SNCO and
  // SNCOIC roles gain the review permissions, as the migration gives a live database's (ADR-0024).
  const unreviewed = !archive.tables.duty_reviews;
  // An archive from before migration 038 (ADR-0031): its counseling comments become private where they were said before
  // final, and its notices are given the record they link to and lose the words they quoted, as a live database's were.
  const unmessaged = (archive.tables.comments || []).some((c) => !('kind' in c)) || (archive.tables.notifications || []).some((n) => !('entity' in n));
  let crossings: Record<string, number> = {};
  let outOfOrder: Record<string, number> = {};
  if (ctx.db.inTransaction) throw new Error('Loading an archive cannot run inside a transaction: foreign keys cannot be switched off there.');
  ctx.db.pragma('foreign_keys = OFF');
  try {
    ctx.db.transaction(() => {
      // The boundary's triggers are lifted while the archive loads table by table, and put back before it commits. So are
      // the membership history's: the archive brings its own history, and loading its memberships is not anybody joining.
      dropInstanceBoundaryTriggers(ctx.db);
      dropMembershipHistoryTriggers(ctx.db);
      dropPersonnelHistoryTriggers(ctx.db);
      // Dates out of order are refused as they are written (ADR-0018); an archive's are counted once it is all in.
      dropTimeframeTriggers(ctx.db);
      // The audit log is append-only (ADR-0013). Only here, loading a fresh instance, is it emptied: the archive brings
      // its own chain in place of this host's first-run entries. Its triggers are back before this commits.
      dropAuditAppendOnlyTriggers(ctx.db);
      // So are the triggers that keep other rows from ever being removed: append-only records, filed error reports, case
      // guidance, approved course sources and applied catalogs (ADR-0021, 0022, 0029). A fresh instance's operator may have
      // put one on file before loading the archive, which replaces it. They go back exactly as they were before this commits.
      const keepers = ctx.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name <> 'audit_log' AND sql LIKE '%BEFORE DELETE ON%' AND sql LIKE '%RAISE(ABORT%'").all() as Array<{ name: string; sql: string }>;
      for (const t of keepers) ctx.db.exec(`DROP TRIGGER "${t.name.replace(/"/g, '""')}"`);
      const hostMeta = ctx.db.prepare(`SELECT key, value FROM meta WHERE key IN (${HOST_META.map(() => '?').join(',')})`).all(...HOST_META) as Array<{ key: string; value: string }>;
      for (const table of [...NOT_EXPORTED, ...[...EXPORT_TABLES].reverse()]) ctx.db.prepare(`DELETE FROM ${table}`).run();
      for (const table of EXPORT_TABLES) {
        const rows = archive.tables![table] || [];
        if (!rows.length) { counts[table] = 0; continue; }
        const info = ctx.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; dflt_value: string | null }>;
        const columns = info.map((c) => c.name);
        // A column the archive's rows do not have, one a later migration added, takes its default, as that migration gave
        // it to the rows a live database already held: an archive from before 026 brings activities that are not ongoing.
        const defaults = new Map(info.filter((c) => c.dflt_value != null).map((c) => [c.name, (ctx.db.prepare(`SELECT ${c.dflt_value} AS v`).get() as { v: unknown }).v]));
        const insert = ctx.db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
        for (const row of rows) {
          insert.run(...columns.map((c) => {
            const v = row[c];
            if (v && typeof v === 'object' && '$bytes' in (v as object)) return Buffer.from(String((v as { $bytes: string }).$bytes), 'base64');
            if (legacy && c === 'org_id' && v == null && ORG_OWNED.has(table)) return firstRoot;
            // Stored email HTML is rendered as markup. Mail Vantage imports is sanitized on the way in; an archive's rows are
            // only as trustworthy as the file, which nothing signs but its audit trail, so they pass the same sanitizer.
            if (table === 'thread_messages' && c === 'body_html' && typeof v === 'string') return sanitizeEmailHtml(v).html;
            return v === undefined ? (defaults.get(c) ?? null) : v;
          }));
        }
        counts[table] = rows.length;
      }
      ctx.db.prepare(`DELETE FROM meta WHERE key IN (${HOST_META.map(() => '?').join(',')})`).run(...HOST_META);
      for (const { key, value } of hostMeta) metaSet(ctx.db, key, value);
      // The trail the archive brings is the one it was exported with: it verifies against its own signed head, under its
      // own chain key, before anything is committed, as restore.ts verifies a backup's. An entry changed or removed in
      // the file is refused here; once in, the append-only trail could never be put right.
      const chain = verifyAuditChain({ db: ctx.db, chainKey: loadChainKey(ctx.db, ctx.config) } as unknown as AppContext);
      if (!chain.ok) throw new Error(`This archive's audit trail does not verify (${chain.reason}). It was changed after it was exported, or sealed under another secret. Nothing was imported.`);
      if (legacy) foundOrganizations(ctx.db);
      if (unstamped) stampAttachmentUnits(ctx.db);
      if (unrecorded) backfillAwardRecorders(ctx.db);
      if (unlinked) linkBilletsByTitle(ctx.db);
      if (unreviewed) grantDutyReviewToStandardRoles(ctx.db);
      if (unmessaged) backfillWorkflowMessages(ctx.db);
      // An archive from before announcements had their own table brings its one announcement in its settings.
      carryLegacyAnnouncement(ctx.db);
      settleDroppedMail(ctx.db);
      // An archive from before the history opens a period for each membership it holds, as migration 018 does.
      openMissingMembershipPeriods(ctx.db);
      membershipHistoryTriggers(ctx.db);
      personnelHistoryTriggers(ctx.db);
      // Rows the archive brings already joined across the boundary are kept and counted, as migration 016 keeps a live
      // database's: a backup restores as the instance it came from was kept, and nothing new crosses from here (ADR-0008).
      crossings = instanceBoundaryViolations(ctx.db);
      if (Object.keys(crossings).length) metaSet(ctx.db, 'instance_boundary_violations', JSON.stringify({ at: now(), found: crossings }));
      else ctx.db.prepare("DELETE FROM meta WHERE key = 'instance_boundary_violations'").run();
      instanceBoundaryTriggers(ctx.db);
      // Dates the archive brings out of order are kept and counted, as migration 026 counts a live database's.
      outOfOrder = timeframeViolations(ctx.db);
      if (Object.keys(outOfOrder).length) metaSet(ctx.db, 'timeframe_violations', JSON.stringify({ at: now(), found: outOfOrder }));
      else ctx.db.prepare("DELETE FROM meta WHERE key = 'timeframe_violations'").run();
      timeframeTriggers(ctx.db);
      auditAppendOnlyTriggers(ctx.db);
      for (const t of keepers) ctx.db.exec(t.sql);
      const violations = ctx.db.pragma('foreign_key_check') as unknown[];
      if (violations.length) throw new Error(`Archive has ${violations.length} foreign key violation(s): ${JSON.stringify(violations.slice(0, 3))}`);
    })();
  } finally {
    ctx.db.pragma('foreign_keys = ON');
  }
  Object.assign(ctx.runtime, loadRuntime(ctx.db, ctx.config));
  // Settings another deployment saved open are held shut here at once where this one's profile locks them or it is a demonstration, as at a start.
  applyRuntimeLocks(ctx.config, ctx.runtime);
  // The archive brought its own chain key (or, from before there was one, chains signed with the secret itself).
  ctx.chainKey = loadChainKey(ctx.db, ctx.config);
  resealStoredSecrets(ctx.db, ctx.config);
  // An archive from before sealing brings histories without seals. Seal them now, so that from here on a history
  // without seals can only mean its seals were removed.
  sealBacklog(ctx);
  metaSet(ctx.db, 'case_seals_backfilled', now());
  const crossed = Object.keys(crossings).length ? `; joined across Unit Instances: ${JSON.stringify(crossings)}` : '';
  const misdated = Object.keys(outOfOrder).length ? `; ending before they start: ${JSON.stringify(outOfOrder)}` : '';
  // The importer is the actor when the archive holds their account. When it does not, the entry names them instead, so
  // the restore is still attributed to a person and not to an id nothing in the chain resolves.
  const kept = Boolean(ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(actorId));
  const by = `by ${importer?.username ?? 'an account no longer here'} (${actorId})${kept ? '' : ', whose account the archive does not hold'}`;
  audit(ctx, { actor_id: kept ? actorId : null, action: 'instance_import', entity: 'instance', detail: `${by}${crossed}${misdated}; ${JSON.stringify(counts)}`.slice(0, 900) });
  // Loading an archive is a restore (ADR-0014): it is in the restore history, audited above, and the lineage beside the
  // database is noted afresh, so the next start does not take the archive's chain for a database replaced behind its back.
  appendRestore(ctx.db, {
    method: 'archive', by: importer ? { id: kept ? actorId : null, username: importer.username, name: `${importer.first_name} ${importer.last_name}`.trim() || importer.username } : null,
    hostUser: null, reason: null, change: null, restored: { ...chainPoint(ctx.db), file: null, bytes: null }, replaced,
    sameDatabase: null, lost: null, undone: null, safetyCopy: null, audited: true,
  });
  writeLineage(ctx, { force: true });
  return counts;
}
