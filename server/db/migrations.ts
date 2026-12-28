import { metaSet } from './upgrades.ts';
import { REDACTED } from '../../shared/constants.ts';
import { type Db, type Migration, columnsOf } from './common.ts';
import { instanceBoundaryTriggers, instanceBoundaryViolations } from './boundary.ts';
import {
  workflowMessageTriggers, auditAppendOnlyTriggers, membershipHistoryTriggers, personnelHistoryTriggers, billetHolderTriggers, timeframeTriggers,
  timeframeViolations,
} from './triggers.ts';
import {
  carryLegacyAnnouncement, grantDutyReviewToStandardRoles, backfillWorkflowMessages, foundOrganizations, openMissingMembershipPeriods,
  widenRecordLineage, linkBilletsByTitle, backfillAwardRecorders, stampAttachmentUnits,
} from './backfills.ts';

/** Ordered migrations applied after the base schema. Keep each idempotent. */
export const MIGRATIONS: Migration[] = [
  { id: 1, name: '001_initial', run: () => {} },
  { id: 2, name: '002_work_intake', run: () => {} },
  {
    id: 3,
    name: '003_typed_goals',
    run: (db) => {
      const existing = new Set((db.prepare('PRAGMA table_info(goals)').all() as Array<{ name: string }>).map((c) => c.name));
      const columns: Array<[string, string]> = [
        ['metric_id', 'TEXT'],
        ['direction', "TEXT NOT NULL DEFAULT 'increase'"],
        ['baseline_value', 'REAL'],
        ['aggregation', "TEXT NOT NULL DEFAULT 'sum'"],
        ['filters', "TEXT NOT NULL DEFAULT '{}'"],
        ['measure_scope', "TEXT NOT NULL DEFAULT 'subject'"],
        ['completed_at', 'TEXT'],
      ];
      for (const [name, type] of columns) if (!existing.has(name)) db.exec(`ALTER TABLE goals ADD COLUMN ${name} ${type}`);
    },
  },
  // Correspondence tables come from schema.sql, which is safe to replay.
  { id: 4, name: '004_correspondence', run: () => {} },
  { id: 5, name: '005_product_events', run: () => {} },
  {
    id: 6,
    name: '006_authoritative_identity',
    run: (db) => {
      const existing = new Set((db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      const columns: Array<[string, string]> = [
        ['edipi', 'TEXT'],
        ['identity_source', "TEXT NOT NULL DEFAULT 'local'"],
        ['identity_synced_at', 'TEXT'],
      ];
      for (const [name, type] of columns) if (!existing.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_edipi ON users(edipi) WHERE edipi IS NOT NULL');
    },
  },
  {
    id: 7,
    name: '007_work_coherence',
    run: (db) => {
      const work = new Set((db.prepare('PRAGMA table_info(work_items)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!work.has('project_id')) db.exec('ALTER TABLE work_items ADD COLUMN project_id TEXT REFERENCES projects(id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_work_items_project ON work_items(project_id, state)');

      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_activities_project ON activities(project_id)');

      const CLAIM_WORK = 1 << 13, EDIT_WORK = 1 << 14, RESOLVE_WORK = 1 << 15, REASSIGN_WORK = 1 << 16;
      const MANAGE_RECORDS = 1 << 3;
      db.prepare('UPDATE roles SET permissions = permissions | ? WHERE permissions > 0').run(CLAIM_WORK | RESOLVE_WORK);
      db.prepare('UPDATE roles SET permissions = permissions | ? WHERE permissions & ? != 0')
        .run(EDIT_WORK | REASSIGN_WORK, MANAGE_RECORDS);
    },
  },
  {
    id: 8,
    name: '008_case_history',
    run: (db) => {
      const work = new Set((db.prepare('PRAGMA table_info(work_items)').all() as Array<{ name: string }>).map((c) => c.name));
      const workColumns: Array<[string, string]> = [
        ['stage', 'TEXT'],
        ['waiting_category', 'TEXT'],
        ['waiting_since', 'TEXT'],
        ['blocked_reason', 'TEXT'],
        ['procedure_key', 'TEXT'],
        ['procedure_version', 'TEXT'],
      ];
      for (const [name, type] of workColumns) if (!work.has(name)) db.exec(`ALTER TABLE work_items ADD COLUMN ${name} ${type}`);
      db.exec(`UPDATE work_items SET stage = CASE state
                 WHEN 'open' THEN 'not_started' WHEN 'in_progress' THEN 'researching' WHEN 'waiting' THEN 'waiting'
                 WHEN 'resolved' THEN 'resolved' WHEN 'not_applicable' THEN 'not_applicable' ELSE 'not_started' END
               WHERE stage IS NULL`);
      db.exec('CREATE INDEX IF NOT EXISTS idx_work_items_stage ON work_items(unit_id, stage)');

      db.exec(`INSERT OR IGNORE INTO work_events (id, work_item_id, unit_id, actor_id, kind, body, idempotency_key, occurred_at, created_at)
               SELECT 'backfill-action-' || a.id, a.work_item_id, a.unit_id, a.user_id, 'action_recorded',
                      json_object('action_id', a.id, 'action', a.kind, 'text', a.note, 'quantity', a.quantity, 'unit_label', a.unit_label,
                                  'drafted_record', a.activity_id IS NOT NULL, 'backfilled', 1),
                      'backfill:action:' || a.id, a.occurred_at || 'T12:00:00.000Z', a.created_at
                 FROM work_actions a`);
      db.exec(`INSERT OR IGNORE INTO work_events (id, work_item_id, unit_id, actor_id, kind, body, idempotency_key, occurred_at, created_at)
               SELECT 'backfill-claim-' || w.id, w.id, w.unit_id, w.claimed_by, 'claimed', json_object('backfilled', 1),
                      'backfill:claim:' || w.id, w.claimed_at, w.claimed_at
                 FROM work_items w WHERE w.claimed_by IS NOT NULL AND w.claimed_at IS NOT NULL AND w.deleted_at IS NULL`);

      const users = new Set((db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!users.has('demo_workspace_id')) db.exec('ALTER TABLE users ADD COLUMN demo_workspace_id TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS idx_users_demo_workspace ON users(demo_workspace_id) WHERE demo_workspace_id IS NOT NULL');
    },
  },
  {
    id: 9,
    name: '009_mailbox_authorization',
    run: (db) => {
      const existing = new Set((db.prepare('PRAGMA table_info(connectors)').all() as Array<{ name: string }>).map((c) => c.name));
      const columns: Array<[string, string]> = [
        ['access_token_enc', 'TEXT'], ['refresh_token_enc', 'TEXT'], ['token_expires_at', 'TEXT'],
        ['account_id', 'TEXT'], ['account_address', 'TEXT'], ['tenant_id', 'TEXT'], ['authorized_at', 'TEXT'],
      ];
      for (const [name, type] of columns) if (!existing.has(name)) db.exec(`ALTER TABLE connectors ADD COLUMN ${name} ${type}`);
    },
  },
  {
    id: 10,
    name: '010_totp_replay',
    run: (db) => {
      const existing = new Set((db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!existing.has('totp_pending')) db.exec('ALTER TABLE users ADD COLUMN totp_pending TEXT');
      if (!existing.has('totp_last_step')) db.exec('ALTER TABLE users ADD COLUMN totp_last_step INTEGER');
    },
  },
  {
    id: 11,
    name: '011_marforres_primary_membership',
    run: (db) => {
      const command = db.prepare(`
        SELECT id, owner_user_id
          FROM units
         WHERE active = 1
           AND parent_id IS NULL
           AND (
             lower(COALESCE(short_name, '')) = 'marforres'
             OR lower(COALESCE(code, '')) = 'marforres'
             OR lower(name) = 'marine forces reserve'
           )
         ORDER BY CASE WHEN lower(COALESCE(short_name, '')) = 'marforres' THEN 0 ELSE 1 END, created_at
         LIMIT 1
      `).get() as { id: string; owner_user_id: string | null } | undefined;
      if (!command) return;

      const at = new Date().toISOString();
      const defaultRole = db.prepare('SELECT id FROM roles WHERE unit_id = ? AND is_default = 1 LIMIT 1').get(command.id) as { id: string } | undefined;
      const people = db.prepare('SELECT id FROM users WHERE active = 1').all() as Array<{ id: string }>;

      for (const person of people) {
        const hasMembership = db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? LIMIT 1').get(person.id);
        if (!hasMembership) continue;

        db.prepare(`
          INSERT INTO unit_members (user_id, unit_id, is_primary, billet, joined_at, invited_by)
          VALUES (?, ?, 0, NULL, ?, ?)
          ON CONFLICT(user_id, unit_id) DO NOTHING
        `).run(person.id, command.id, at, command.owner_user_id);

        db.prepare('UPDATE unit_members SET is_primary = CASE WHEN unit_id = ? THEN 1 ELSE 0 END WHERE user_id = ?')
          .run(command.id, person.id);

        if (defaultRole) {
          db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(person.id, defaultRole.id, command.id, command.owner_user_id, at);
        }
      }
    },
  },
  { id: 12, name: '012_email_queue', run: () => {} },
  {
    id: 13,
    name: '013_lockout_and_timezone',
    run: (db) => {
      // Failed sign-ins are counted in the database, so a lockout outlasts a restart and holds across processes.
      // A person's own timezone decides their "today" and what is overdue for them.
      const existing = new Set((db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      const columns: Array<[string, string]> = [['failed_sign_ins', 'INTEGER NOT NULL DEFAULT 0'], ['locked_until', 'TEXT'], ['timezone', 'TEXT']];
      for (const [name, type] of columns) if (!existing.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
    },
  },
  {
    id: 14,
    name: '014_organization_sign_in',
    run: (db) => {
      // The identity an account is linked to at the organization's provider: issuer and subject, never reassigned.
      const existing = new Set((db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      for (const name of ['oidc_issuer', 'oidc_subject']) if (!existing.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} TEXT`);
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc ON users(oidc_issuer, oidc_subject) WHERE oidc_subject IS NOT NULL');
    },
  },
  {
    id: 15,
    name: '015_organizations',
    run: migrateToOrganizations,
  },
  {
    id: 16,
    name: '016_unit_instance_isolation',
    run: (db) => {
      instanceBoundaryTriggers(db);
      // Rows joined across the boundary before it was kept stay as they are, so nothing is lost, and are counted, so an
      // operator can find them (ADR-0008). Their owners can still edit them; only a new crossing is refused.
      const found = instanceBoundaryViolations(db);
      if (Object.keys(found).length) metaSet(db, 'instance_boundary_violations', JSON.stringify({ at: new Date().toISOString(), found }));
    },
  },
  {
    id: 17,
    name: '017_attachment_unit',
    run: (db) => {
      // A file keeps the unit its record sat in when it was added, as a comment does, so a move across the boundary is
      // judged by where the file was added and not by where its uploader serves now (ADR-0008).
      if (!columnsOf(db, 'attachments').has('unit_id')) db.exec('ALTER TABLE attachments ADD COLUMN unit_id TEXT REFERENCES units(id)');
      stampAttachmentUnits(db);
    },
  },
  {
    id: 18,
    name: '018_identity_and_membership_history',
    run: (db) => {
      // When the account's EDIPI was last proven by its card (ADR-0009). Accounts whose card already signed in under the
      // EDIPI they carry now are proven from the audit log; any other EDIPI was typed in by someone and stays unproven.
      const users = columnsOf(db, 'users');
      if (!users.has('edipi_verified_at')) db.exec('ALTER TABLE users ADD COLUMN edipi_verified_at TEXT');
      if (users.has('edipi')) db.exec(`UPDATE users SET edipi_verified_at = (
          SELECT MAX(a.at) FROM audit_log a WHERE a.actor_id = users.id AND a.action IN ('cac_verified', 'cac_provisioned')
             AND (a.detail = 'edipi=' || users.edipi OR a.detail LIKE 'edipi=' || users.edipi || ' %'))
        WHERE edipi IS NOT NULL AND edipi_verified_at IS NULL`);
      // The table comes from schema.sql. Memberships held before it existed open their first period at the joined date.
      membershipHistoryTriggers(db);
      openMissingMembershipPeriods(db);
    },
  },
  {
    id: 19,
    name: '019_audit_action_index',
    // The Vantage Administrator console counts sign-ins and refusals by action over a day, and filters the trail by
    // action (ADR-0011): without this, each of those reads the whole audit log.
    run: (db) => db.exec('CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action, at)'),
  },
  {
    id: 20,
    name: '020_unit_configuration',
    // A Unit Instance's billets, duty types and training requirements (ADR-0012). The tables come from schema.sql; this
    // keeps them inside the boundary on a database that ran 016 before they existed.
    run: (db) => instanceBoundaryTriggers(db),
  },
  {
    id: 21,
    name: '021_audit_categories_and_append_only',
    // Each audit entry seals its category, and the log is append-only from here (ADR-0013). Entries already written are
    // left as they are, with no category: their hashes never sealed one, so a read takes it from the catalogue. The
    // credential_approvals table comes from schema.sql; email_log gains the Unit Instance a message was sent for.
    run: (db) => {
      if (!columnsOf(db, 'audit_log').has('category')) {
        db.exec("ALTER TABLE audit_log ADD COLUMN category TEXT CHECK (category IS NULL OR category IN ('user', 'unit', 'enterprise'))");
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_audit_category ON audit_log(category, seq)');
      auditAppendOnlyTriggers(db);
      // Mail names the Unit Instance it was sent for, so a unit's support queue sees only its own; older mail names none.
      if (!columnsOf(db, 'email_log').has('org_id')) db.exec('ALTER TABLE email_log ADD COLUMN org_id TEXT');
    },
  },
  {
    id: 22,
    name: '022_instance_operations',
    // Features a Vantage Administrator has turned off for one Unit Instance (ADR-0014). The table comes from schema.sql;
    // the upgrade, backup and restore records it is tracked by live in meta.
    run: () => {},
  },
  {
    id: 23,
    name: '023_record_lineage',
    // Each record type keeps its own records, and an entry its owner moves between them keeps its lineage (ADR-0015). The
    // lineage table comes from schema.sql. An award keeps who entered it, so a leader's recommendation is no longer its
    // subject's to change. Nothing already in Activities moves: each owner moves what they choose
    // (ADR-0015), so no row is removed and the migration declares nothing it reshapes.
    run: (db) => {
      if (!columnsOf(db, 'awards').has('recorded_by')) db.exec('ALTER TABLE awards ADD COLUMN recorded_by TEXT REFERENCES users(id)');
      if (!columnsOf(db, 'activities').has('kind_confirmed_at')) db.exec('ALTER TABLE activities ADD COLUMN kind_confirmed_at TEXT');
      backfillAwardRecorders(db);
    },
  },
  {
    id: 24,
    name: '024_personnel_records',
    // Personnel as a structured record (ADR-0017). The supervisor, check-in, responsibility and history tables come from
    // schema.sql; a membership gains the catalogue billet it fills and its assignment dates. A membership whose billet
    // reads as exactly one active billet of its Unit Instance is linked to it; any other keeps its title and no link.
    // Triggers write the history from here, and the boundary keeps a billet, a responsibility and a supervisor inside the
    // Unit Instance. No row is removed or reshaped.
    run: (db) => {
      const members = columnsOf(db, 'unit_members');
      if (!members.has('billet_id')) db.exec('ALTER TABLE unit_members ADD COLUMN billet_id TEXT REFERENCES unit_billets(id)');
      if (!members.has('assignment_start')) db.exec('ALTER TABLE unit_members ADD COLUMN assignment_start TEXT');
      if (!members.has('assignment_end')) db.exec('ALTER TABLE unit_members ADD COLUMN assignment_end TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS idx_unit_members_billet ON unit_members(billet_id) WHERE billet_id IS NOT NULL');
      linkBilletsByTitle(db);
      personnelHistoryTriggers(db);
      instanceBoundaryTriggers(db);
    },
  },
  {
    id: 25,
    name: '025_personnel_guards',
    // Two gaps in 024 (ADR-0017): a membership created with its assignment dates already set now leaves them in the
    // history, as a later change to them does, and a billet is not narrowed to one unit while a Marine in another unit
    // holds it. Nothing already written is changed; a billet that already disagrees with a holder is left for its Unit
    // Managers to reassign.
    run: (db) => {
      personnelHistoryTriggers(db);
      billetHolderTriggers(db);
    },
  },
  {
    id: 26,
    name: '026_record_timeframes',
    // Records take a timeframe (ADR-0018). Activities and training gain an end date, a time of day at each end and
    // "ongoing"; their date stays the first day, so every entry already written reads as the single day it was. An award
    // gains the start of the period it recognizes; its date stays the period's end. Triggers refuse a timeframe that ends
    // before it starts on every record type that has one. No row is removed or reshaped: a row already out of order (a
    // goal whose deadline was entered before its start) is kept, counted for the Vantage Administrator console, and asked
    // to be put in order only when its dates are next changed.
    run: (db) => {
      for (const table of ['activities', 'trainings'] as const) {
        const have = columnsOf(db, table);
        if (!have.has('end_date')) db.exec(`ALTER TABLE ${table} ADD COLUMN end_date TEXT`);
        for (const column of ['start_time', 'end_time']) if (!have.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT CHECK (${timeOfDayCheck(column)})`);
        if (!have.has('ongoing')) db.exec(`ALTER TABLE ${table} ADD COLUMN ongoing INTEGER NOT NULL DEFAULT 0 CHECK (ongoing IN (0, 1))`);
      }
      if (!columnsOf(db, 'awards').has('period_start')) db.exec('ALTER TABLE awards ADD COLUMN period_start TEXT');
      timeframeTriggers(db);
      const found = timeframeViolations(db);
      if (Object.keys(found).length) metaSet(db, 'timeframe_violations', JSON.stringify({ at: new Date().toISOString(), found }));
    },
  },
  {
    id: 27,
    name: '027_record_imports',
    // A person imports their own records back, each into its own record type, staged first and undoable (ADR-0019). The
    // two tables come from schema.sql. Nothing already written is read, moved or reshaped.
    run: () => {},
  },
  {
    id: 28,
    name: '028_report_definitions',
    // Saved reports (ADR-0020): a report's choices kept under a name, never its data. The table comes from schema.sql.
    // Nothing already written is read, moved or reshaped.
    run: () => {},
  },
  {
    id: 29,
    name: '029_error_report_snapshots',
    // Financial error reports filed and compared (ADR-0021). The tables, and the triggers that keep a filed report as it
    // was filed, come from schema.sql; the boundary keeps a report, its type and its file in one
    // Unit Instance. Nothing already written is read, moved or reshaped: the queue's cases stay as they are.
    run: (db) => instanceBoundaryTriggers(db),
  },
  {
    id: 30,
    name: '030_case_guidance',
    // Guidance on file for the case diagnoser (ADR-0022): command SOPs, validated SME workflows, validated past cases and,
    // service-wide, cited official policy and system guidance. The table and the triggers that keep an entry as it was put
    // on file come from schema.sql; the boundary keeps a validated case and its entry in one Unit
    // Instance. Nothing already written is read, moved or reshaped: a diagnosis is derived on read, never stored.
    run: (db) => instanceBoundaryTriggers(db),
  },
  {
    id: 31,
    name: '031_duty_records',
    // Duty as a record of its own (ADR-0023). The duties table comes from schema.sql; the
    // boundary keeps a duty, its type and its scoring version in one Unit Instance, and its start and end are kept in
    // order as every record's are (ADR-0018). The move history widens to name duty, so an activity that was a duty can be
    // moved to it by its owner and back. Nothing already written moves: an activity logged as duty stays one until its
    // owner moves it (ADR-0015), so the migration declares nothing it reshapes.
    run: (db) => {
      widenRecordLineage(db);
      instanceBoundaryTriggers(db);
      timeframeTriggers(db);
    },
  },
  {
    id: 32,
    name: '032_duty_review',
    // Duty is reviewed (ADR-0024). A duty gains who set its approved points apart from the calculated ones, when
    // and why; a database that had the duties table before these columns gets them here, with the check schema.sql gives a
    // new one. Its review history (duty_reviews) comes from schema.sql, and the boundary keeps a
    // review in its duty's Unit Instance. The standard SNCO and SNCOIC roles of every unit gain the review permissions the
    // role template now gives them, so duty already waiting has reviewers: a role a unit made itself is left as it is, one
    // it cut back gains nothing it was cut back from, and no role gains the permission to approve one's own duty. No row
    // is removed or reshaped, and no duty's status, points or scoring version is touched: nothing is recalculated.
    run: (db) => {
      const have = columnsOf(db, 'duties');
      if (!have.has('points_override_reason')) db.exec('ALTER TABLE duties ADD COLUMN points_override_reason TEXT');
      if (!have.has('points_overridden_by')) db.exec('ALTER TABLE duties ADD COLUMN points_overridden_by TEXT REFERENCES users(id)');
      if (!have.has('points_overridden_at')) db.exec(`ALTER TABLE duties ADD COLUMN points_overridden_at TEXT CHECK ((points_overridden_at IS NULL) = (points_overridden_by IS NULL) AND (points_overridden_at IS NULL) = (points_override_reason IS NULL) AND (points_overridden_at IS NULL OR approval_status = 'approved'))`);
      db.exec('CREATE INDEX IF NOT EXISTS idx_duties_review ON duties(unit_id, approval_status, submitted_at)');
      grantDutyReviewToStandardRoles(db);
      instanceBoundaryTriggers(db);
    },
  },
  {
    id: 33,
    name: '033_attachment_evidence',
    // Training evidence (ADR-0025). A file gains what it is evidence of (a certificate, a transcript, a
    // completion or qualification document, a roster) and a line on what it shows. A database that had the attachments
    // table before these columns gets them here, with the checks schema.sql gives a new one. Both are empty on every
    // file already attached: nothing is guessed from a filename, no row is removed or reshaped, and no file's content,
    // hash, uploader, unit or date is touched. The check on the type is not tied to the record type, because a file
    // follows an entry that moves to another record type and comes back with it (ADR-0015).
    run: (db) => {
      const have = columnsOf(db, 'attachments');
      if (!have.has('kind')) db.exec(`ALTER TABLE attachments ADD COLUMN kind TEXT CHECK (kind IS NULL OR kind IN ('certificate', 'transcript', 'completion', 'qualification', 'roster', 'other'))`);
      if (!have.has('description')) db.exec('ALTER TABLE attachments ADD COLUMN description TEXT CHECK (description IS NULL OR length(description) <= 500)');
    },
  },
  // The ephemeral challenge table and its index come from schema.sql. No existing rows change.
  { id: 34, name: '034_durable_passkey_challenges', run: () => {} },
  {
    id: 35,
    name: '035_counseling_workflow',
    // Counseling as structured data (ADR-0027). A counseling gains where it stands (a draft, shared with its
    // Marine for review, or final), which text it is (its revision), who finalized it and when, and the particulars its
    // worksheet prints as they stood then. A database that had the counselings table before these columns gets them here,
    // with the checks schema.sql gives a new one. Every counseling already written is final at revision 1, as it read to
    // its Marine the moment it was written, with no finalization stamp or particulars, because nothing recorded them: its
    // worksheet says so. No row is removed or reshaped, and no counseling's text, people, unit or acknowledgement is
    // touched. Its amendment history (counseling_revisions) comes from schema.sql, and the
    // boundary keeps an amendment in its counseling's Unit Instance.
    run: (db) => {
      const have = columnsOf(db, 'counselings');
      if (!have.has('stage')) db.exec(`ALTER TABLE counselings ADD COLUMN stage TEXT NOT NULL DEFAULT 'final' CHECK (stage IN ('draft', 'review', 'final'))`);
      if (!have.has('revision')) db.exec('ALTER TABLE counselings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)');
      if (!have.has('finalized_at')) db.exec('ALTER TABLE counselings ADD COLUMN finalized_at TEXT');
      if (!have.has('finalized_by')) db.exec('ALTER TABLE counselings ADD COLUMN finalized_by TEXT REFERENCES users(id)');
      if (!have.has('particulars')) db.exec('ALTER TABLE counselings ADD COLUMN particulars TEXT');
      // One a retention schedule already anonymized stays done: its new particulars are redacted as its words are, so the
      // next run neither counts it again nor stamps it as disposed of that day.
      db.prepare(`UPDATE counselings SET particulars = ? WHERE particulars IS NULL AND summary IS ? AND strengths IS ? AND improvements IS ? AND goals_set IS ? AND counselor_name IS ?`)
        .run(REDACTED, REDACTED, REDACTED, REDACTED, REDACTED, REDACTED);
      db.exec('CREATE INDEX IF NOT EXISTS idx_counselings_stage ON counselings(counselor_id, stage)');
      instanceBoundaryTriggers(db);
    },
  },
  {
    id: 36,
    name: '036_course_lookup',
    // Course lookup (ADR-0029). A training gains the course code its person enters and the CEUs it earned, and
    // what of it an approved source's catalog verified: the entry it was checked against, which values matched and when.
    // A database that had the trainings table before these columns gets them here, with the checks schema.sql gives a new
    // one, last and in its order. Every training already written has no course code and nothing verified: its values are
    // what its person typed, and nothing is guessed from a title. The approved sources, their catalogs and their entries
    // come from schema.sql; they are the service's, not a Unit Instance's, so no boundary trigger
    // is needed. No row is removed or reshaped.
    run: (db) => {
      const have = columnsOf(db, 'trainings');
      if (!have.has('course_code')) db.exec('ALTER TABLE trainings ADD COLUMN course_code TEXT CHECK (course_code IS NULL OR length(course_code) BETWEEN 1 AND 40)');
      if (!have.has('ceus')) db.exec('ALTER TABLE trainings ADD COLUMN ceus REAL CHECK (ceus IS NULL OR (ceus >= 0 AND ceus <= 1000))');
      if (!have.has('course_entry_id')) db.exec('ALTER TABLE trainings ADD COLUMN course_entry_id TEXT REFERENCES course_catalog_entries(id)');
      if (!have.has('course_verified')) db.exec(`ALTER TABLE trainings ADD COLUMN course_verified TEXT CHECK (course_verified IS NULL OR (json_valid(course_verified) AND json_type(course_verified) = 'array'))`);
      if (!have.has('course_verified_at')) db.exec('ALTER TABLE trainings ADD COLUMN course_verified_at TEXT CHECK ((course_verified_at IS NULL) = (course_entry_id IS NULL) AND (course_verified_at IS NULL) = (course_verified IS NULL))');
      // A staged catalog that is discarded removes its entries; the index keeps that from reading every training.
      db.exec('CREATE INDEX IF NOT EXISTS idx_trainings_course_entry ON trainings(course_entry_id)');
    },
  },
  // Drafts (ADR-0030). A form its author saves to finish later, a goal, an award, a training entry, a task or a
  // change to a Marine's assignment, is kept in form_drafts until it is sent through its kind's own route, discarded or
  // left 90 days. The table and its indexes come from schema.sql. Every other draft stays where it
  // always was: a counseling's stage, a report package with no revision, correspondence not sent, an entry from work not
  // kept. A draft about a Marine names its unit, checked when it is saved; no boundary trigger, as with report_drafts
  // (ADR-0008). No row is removed or reshaped.
  { id: 37, name: '037_form_drafts', run: () => {} },
  {
    id: 38,
    name: '038_workflow_messages',
    // Workflow messaging (ADR-0031). A comment gains its kind (a comment, a question or a review request to one
    // named person, the answer to one, an assignment's note), whom a request is for, where it stands, the request an
    // answer is to, who closed a request and when, and whether it was said on a counseling before it was final. A notice
    // gains its Unit Instance, the record or work case it is about, who acted, and how many events one unread notice
    // stands for. A database that had these tables before the columns gets them here, with the checks schema.sql gives a
    // new one, last and in order. Every comment already written is a comment; one said on a counseling before it was
    // final becomes private to its counselor and its Marine, as it was when it was said. Every notice already sent that
    // links to a record is given that record, so it is checked again when read; the words old notices quoted from a
    // comment, a hand-off, a task, a help request, or a reason or note about Vantage access or a sign-in change are
    // cleared, because a notice carries nobody's words. No row is removed.
    run: (db) => {
      const comments = columnsOf(db, 'comments');
      if (!comments.has('kind')) db.exec(`ALTER TABLE comments ADD COLUMN kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'review_request', 'clarification_request', 'answer', 'assignment_note'))`);
      if (!comments.has('addressee_id')) db.exec('ALTER TABLE comments ADD COLUMN addressee_id TEXT REFERENCES users(id)');
      if (!comments.has('state')) db.exec(`ALTER TABLE comments ADD COLUMN state TEXT CHECK ((state IS NULL) = (kind NOT IN ('review_request', 'clarification_request'))
                      AND (state IS NULL OR state IN ('open', 'answered', 'looks_right', 'needs_changes', 'withdrawn', 'closed'))
                      AND (kind NOT IN ('review_request', 'clarification_request') OR addressee_id IS NOT NULL))`);
      if (!comments.has('reply_to')) db.exec(`ALTER TABLE comments ADD COLUMN reply_to TEXT CHECK ((reply_to IS NULL) = (kind <> 'answer'))`);
      if (!comments.has('closed_by')) db.exec('ALTER TABLE comments ADD COLUMN closed_by TEXT REFERENCES users(id)');
      if (!comments.has('closed_at')) db.exec(`ALTER TABLE comments ADD COLUMN closed_at TEXT CHECK ((closed_at IS NULL) = (state IS NULL OR state = 'open'))`);
      if (!comments.has('private')) db.exec('ALTER TABLE comments ADD COLUMN private INTEGER NOT NULL DEFAULT 0 CHECK (private IN (0, 1))');
      const notices = columnsOf(db, 'notifications');
      if (!notices.has('org_id')) db.exec('ALTER TABLE notifications ADD COLUMN org_id TEXT');
      if (!notices.has('entity')) db.exec('ALTER TABLE notifications ADD COLUMN entity TEXT');
      if (!notices.has('entity_id')) db.exec('ALTER TABLE notifications ADD COLUMN entity_id TEXT CHECK ((entity IS NULL) = (entity_id IS NULL))');
      if (!notices.has('actor_id')) db.exec('ALTER TABLE notifications ADD COLUMN actor_id TEXT REFERENCES users(id)');
      if (!notices.has('count')) db.exec('ALTER TABLE notifications ADD COLUMN count INTEGER CHECK (count IS NULL OR (count >= 1 AND dedupe_key IS NULL AND entity IS NOT NULL))');
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_coalesce ON notifications(user_id, kind, entity, entity_id) WHERE read_at IS NULL AND count IS NOT NULL`);
      db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_entity ON notifications(entity, entity_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_comments_addressee ON comments(addressee_id, state)');
      backfillWorkflowMessages(db);
      workflowMessageTriggers(db);
      instanceBoundaryTriggers(db);
    },
  },
  {
    id: 39,
    name: '039_performance_indexes',
    // Performance at MCEN scale (ADR-0032). Indexes only: no table, column, trigger or row changes. Each serves a
    // read that otherwise scans a table or sorts it in memory, and the read's test asserts its plan. Built here rather than
    // in schema.sql because several are on columns earlier migrations added, which schema.sql runs before. The period
    // indexes are on the exact expression periodClause (server/services/timeframes.ts) writes for the last day a record
    // covers: an edit to that expression must change these indexes with it, or those reads fall back to a scan.
    run: (db) => {
      for (const sql of [
        // Personnel: the latest roster sync of a Unit Instance; a Marine's trainings and awards in date order.
        'CREATE INDEX IF NOT EXISTS idx_sync_runs_org ON personnel_sync_runs(org_id, at)',
        'CREATE INDEX IF NOT EXISTS idx_trainings_user_date ON trainings(user_id, date)',
        'CREATE INDEX IF NOT EXISTS idx_awards_user_date ON awards(user_id, date)',
        // Report Studio: drafts about a Marine and a unit's shared drafts, newest first.
        'CREATE INDEX IF NOT EXISTS idx_report_drafts_subject ON report_drafts(subject_id, updated_at DESC)',
        'CREATE INDEX IF NOT EXISTS idx_report_drafts_unit ON report_drafts(unit_id, visibility, updated_at DESC)',
        // Error snapshots: a series' history read by key, and the snapshots filed from one uploaded file.
        'CREATE INDEX IF NOT EXISTS idx_error_snapshot_rows_key_closed ON error_snapshot_rows(natural_key, snapshot_id, closed)',
        'CREATE INDEX IF NOT EXISTS idx_error_snapshots_source ON error_snapshots(source_file_id)',
        // Audit: the actions a trail holds, for its filter.
        'CREATE INDEX IF NOT EXISTS idx_audit_trail_action ON audit_log(org_id, unit_id, action)',
        // Duty: the live duty list newest first, page by page; what links an activity to work and to drafts.
        'CREATE INDEX IF NOT EXISTS idx_duties_live_order ON duties(date DESC, start_time DESC, created_at DESC, id DESC) WHERE deleted_at IS NULL',
        'CREATE INDEX IF NOT EXISTS idx_work_actions_activity ON work_actions(activity_id) WHERE activity_id IS NOT NULL',
        'CREATE INDEX IF NOT EXISTS idx_record_drafts_activity ON record_drafts(activity_id) WHERE activity_id IS NOT NULL',
        // Analytics: a unit's records in a period, bounded on both sides by the last day each covers.
        "CREATE INDEX IF NOT EXISTS idx_activities_unit_last ON activities(unit_id, visibility, (CASE WHEN ongoing = 1 THEN '9999-12-31' ELSE COALESCE(end_date, date) END)) WHERE deleted_at IS NULL",
        "CREATE INDEX IF NOT EXISTS idx_trainings_unit_last ON trainings(unit_id, visibility, (CASE WHEN ongoing = 1 THEN '9999-12-31' ELSE COALESCE(end_date, date) END)) WHERE deleted_at IS NULL",
        'CREATE INDEX IF NOT EXISTS idx_duties_unit_last ON duties(unit_id, (COALESCE(end_date, date)))',
      ]) db.exec(sql);
    },
  },
  {
    id: 40,
    name: '040_form_edipi',
    // The EDIPI a person types for their counseling worksheets (ADR-0033): what the form's EDIPI box prints when their CAC
    // has not proved one. It is only ever set by its own person (PUT /api/me/edipi), is never unique, and is never read to
    // sign anyone in: `users.edipi`, the CAC's, stays the only sign-in link, and wins over it. Two columns, added empty;
    // no row is changed. Rolled back by dropping both columns, which nothing before 040 reads.
    run: (db) => {
      const users = columnsOf(db, 'users');
      if (!users.has('form_edipi')) db.exec(`ALTER TABLE users ADD COLUMN form_edipi TEXT CHECK (form_edipi IS NULL OR (length(form_edipi) = 10 AND form_edipi NOT GLOB '*[^0-9]*'))`);
      if (!users.has('form_edipi_at')) db.exec('ALTER TABLE users ADD COLUMN form_edipi_at TEXT CHECK ((form_edipi_at IS NULL) = (form_edipi IS NULL))');
    },
  },
  {
    id: 41,
    name: '041_auth_epoch',
    // Fresh authority across waits (ADR-0035). `users.auth_epoch` counts the security transitions an account has been
    // through (invalidateUserSessions advances it); `sessions.auth_epoch` is the epoch a session was opened under, and a
    // session stands only while the two match, so a proof checked across a reset cannot open one. `oidc_states.browser_hash`
    // is the digest of the cookie set in the browser that began an organization sign-in, which its return must present.
    // Three columns, added with defaults; no row is changed. Every account and session starts at 0, so they still match
    // and nobody is signed out by the upgrade. A sign-in begun at the provider before it has no browser hash and is
    // refused (ten minutes at most); a code challenge issued before it carries no epoch and is refused the same way
    // (five minutes). Rolled back by restoring the pre-upgrade backup with the previous build.
    run: (db) => {
      if (!columnsOf(db, 'users').has('auth_epoch')) db.exec('ALTER TABLE users ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 0 CHECK (auth_epoch >= 0)');
      if (!columnsOf(db, 'sessions').has('auth_epoch')) db.exec('ALTER TABLE sessions ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 0 CHECK (auth_epoch >= 0)');
      if (!columnsOf(db, 'oidc_states').has('browser_hash')) db.exec('ALTER TABLE oidc_states ADD COLUMN browser_hash TEXT');
    },
  },
  {
    id: 42,
    name: '042_attachment_scan',
    // What the malware scan said of each file (ADR-0040): `clean`, or `skipped` when it was kept without a verdict (no
    // scanner, or one that timed out or could not be reached while scanning is optional). A file kept before this has no
    // verdict on record, so every existing row takes `unrecorded`; nothing claims a scan it cannot show. One column,
    // added with that default; no other value is changed. Rolled back by restoring the pre-upgrade backup with the
    // previous build.
    run: (db) => {
      if (!columnsOf(db, 'attachments').has('scan_status')) db.exec("ALTER TABLE attachments ADD COLUMN scan_status TEXT NOT NULL DEFAULT 'unrecorded' CHECK (scan_status IN ('clean', 'skipped', 'unrecorded'))");
    },
  },
  {
    id: 43,
    name: '043_tune_up_indexes',
    // The reads that still scanned a table (ADR-0042). Indexes only: no table, column, trigger or row changes, and each
    // read's test asserts its plan. A person's goals as owner or assignee, their work items, contacts and sign-in links,
    // a unit's help requests, and the foreign keys into users and units each get an index; the recycle bin's sweep reads
    // only what was deleted, by a partial index that holds nothing else, so a live write or read never touches it. The
    // three unit window indexes of 039 are built again under their names with the first day after the last, so a window's
    // two ends are both tested in the index and the period before one is read without the period after it. Every
    // statement only creates what is missing, and a window index is rebuilt only while it lacks that column, so a rerun
    // does nothing. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: (db) => {
      for (const sql of [
        'CREATE INDEX IF NOT EXISTS idx_goals_assignee ON goals(assignee_id) WHERE assignee_id IS NOT NULL',
        'CREATE INDEX IF NOT EXISTS idx_work_items_owner ON work_items(owner_id, visibility, unit_id)',
        'CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id)',
        'CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id, kind)',
        'CREATE INDEX IF NOT EXISTS idx_support_unit ON support_tickets(unit_id, state)',
        ...BINNED_TABLES.map((table) => `CREATE INDEX IF NOT EXISTS idx_${table}_deleted ON ${table}(deleted_at) WHERE deleted_at IS NOT NULL`),
      ]) db.exec(sql);
      for (const [name, sql] of Object.entries(UNIT_WINDOW_INDEXES)) {
        const keys = (db.prepare('SELECT name FROM pragma_index_xinfo(?) WHERE key = 1 ORDER BY seqno').all(name) as Array<{ name: string | null }>).map((k) => k.name);
        if (keys.at(-1) === 'date') continue;
        db.exec(`DROP INDEX IF EXISTS ${name}`);
        db.exec(sql);
      }
    },
  },  {
    id: 44,
    name: '044_jepes_inputs',
    // The figures a JEPES estimate reads that readiness did not keep (ADR-0046): the rifle score the order's tables
    // read, whether the Marine is an MCMAP instructor at their belt, a second associate degree, off-duty courses in
    // service and in grade, the MOS qualification points MOL shows, and the bonus lines of the worksheet. Thirteen
    // columns, each added empty with its range checked; no row is changed, and each is added only while missing, so a
    // rerun does nothing. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: (db) => {
      const have = columnsOf(db, 'readiness');
      for (const [column, definition] of JEPES_INPUT_COLUMNS) if (!have.has(column)) db.exec(`ALTER TABLE readiness ADD COLUMN ${column} ${definition}`);
    },
  },
  {
    id: 45,
    name: '045_fitness_reports',
    // The fitness reports a Marine received, as they copy them off their Master Brief Sheet (ADR-0047). The table and
    // its index come from schema.sql; every column's range is checked there. Nothing already
    // written is read, moved or reshaped, and no report's standing is stored: it is worked on read. Rolled back by
    // restoring the pre-upgrade copy with the previous build.
    run: () => {},
  },
  {
    id: 46,
    name: '046_team_messages',
    // A leader's team message kept as it was sent, who it went to, and the files it carried as email attachments
    // (ADR-0049). The three tables, their indexes and the triggers that keep a message and its files as sent come from
    // schema.sql. Nothing already written is read, moved or reshaped; messages sent before this
    // build were never kept and stay so. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: () => {},
  },
  {
    id: 47,
    name: '047_console_settings',
    // Each setting's history, the requests to change a security-relevant limit, timed announcements and maintenance
    // planned ahead (ADR-0053). The four tables, their indexes and the trigger that keeps a change as it was made come
    // from schema.sql. The one announcement the settings held becomes the first announcement,
    // shown from now until withdrawn, and leaves the settings; nothing else is read, moved or reshaped. Rolled back by
    // restoring the pre-upgrade copy with the previous build.
    run: (db) => carryLegacyAnnouncement(db),
  },
  {
    id: 48,
    name: '048_jobs_and_daily_counts',
    // Each scheduled job's runs, and each Unit Instance's and the service's counts day by day (ADR-0054). The three tables
    // and their indexes come from schema.sql. The index on when each audit entry was written
    // keeps a day's count a read of that day's entries. Nothing already written is read, moved or reshaped: the first
    // count fills the last 30 days from the trail. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: (db) => db.exec('CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at, org_id, unit_id)'),
  },
  {
    id: 49,
    name: '049_money_to_the_cent',
    // Every dollar figure kept to the cent (VANTAGE-REP-001): an activity's and a work action's dollar amount and a work
    // item's amount, where one was stored with more places, are rounded to the nearest cent. No column changes and nothing
    // else is read or moved. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: (db) => {
      for (const [table, column] of [['activities', 'dollar_amount'], ['work_actions', 'dollar_amount'], ['work_items', 'amount']] as const) {
        db.prepare(`UPDATE ${table} SET ${column} = ROUND(${column}, 2) WHERE ${column} IS NOT NULL AND ${column} <> ROUND(${column}, 2)`).run();
      }
    },
  },
  {
    id: 50,
    name: '050_maradmin_text',
    // A MARADMIN's text and what was read from it (ADR-0068), as schema.sql declares them. A cancellation notice is
    // numbered in a series of its own, so one kept as a message took the place of the MARADMIN with its number; the
    // notices kept so far are removed, with who read or saved them, and the next sync keeps each message and marks
    // what each notice cancels. Rolled back by restoring the pre-upgrade copy with the previous build.
    reshapes: ['maradmins', 'maradmin_user_state'],
    run: (db) => {
      const have = columnsOf(db, 'maradmins');
      for (const [column, definition] of MARADMIN_TEXT_COLUMNS) if (!have.has(column)) db.exec(`ALTER TABLE maradmins ADD COLUMN ${column} ${definition}`);
      const notice = "(title LIKE 'CANCELLATION OF MARADMIN%' OR title LIKE 'CANCELATION OF MARADMIN%' OR title LIKE 'CANCELLATION IS ISSUED TO CANCEL MARADMIN%')";
      db.exec(`DELETE FROM maradmin_user_state WHERE maradmin_id IN (SELECT id FROM maradmins WHERE ${notice})`);
      db.exec(`DELETE FROM maradmins WHERE ${notice}`);
    },
  },
  {
    id: 51,
    name: '051_diagnosis_feedback',
    // What people say about a diagnosis's recommendations (ADR-0073): accepted, rejected or corrected. The table and the
    // triggers that keep feedback as it was given come from schema.sql; the boundary keeps feedback, its case and the
    // guidance put on file from it in one Unit Instance. Nothing already written is read, moved or reshaped.
    run: (db) => instanceBoundaryTriggers(db),
  },
  {
    id: 52,
    name: '052_setting_drafts',
    // A setting's change drafted in a console and published later (ADR-0075). The table and its indexes come from
    // schema.sql. Nothing already written is read, moved or reshaped. Rolled back by restoring the pre-upgrade copy with
    // the previous build.
    run: () => {},
  },
  {
    id: 53,
    name: '053_demo_instances',
    // Demonstration instances and the people in them (ADR-0076). The tables come from schema.sql. Nothing already
    // written is read, moved or reshaped. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: () => {},
  },
  {
    id: 54,
    name: '054_welcome_messages',
    // What each Unit Instance says to its members on Today. The table comes from schema.sql. Nothing already written is
    // read, moved or reshaped. Rolled back by restoring the pre-upgrade copy with the previous build.
    run: () => {},
  },
  {
    id: 55,
    name: '055_brand_marks',
    // The marks uploaded for the service and each Unit Instance (ADR-0078). The table and its indexes come from
    // schema.sql. Nothing already written is read, moved or reshaped. Rolled back by restoring the pre-upgrade copy with
    // the previous build.
    run: () => {},
  },
  {
    id: 56,
    name: '056_arq_rifle',
    // The rifle as the Annual Rifle Qualification scores it: the destroys (0 to 50) and the drill types passed (0 to 3),
    // which a JEPES estimate reads off the ARQ table. Two columns, each added empty with its range checked; the 0 to 350
    // score stays as it was and no row is changed. Each is added only while missing, so a rerun does nothing. Rolled
    // back by restoring the pre-upgrade copy with the previous build.
    run: (db) => {
      const have = columnsOf(db, 'readiness');
      for (const [column, definition] of ARQ_RIFLE_COLUMNS) if (!have.has(column)) db.exec(`ALTER TABLE readiness ADD COLUMN ${column} ${definition}`);
    },
  },
];

/** The readiness columns migration 056 adds, as schema.sql declares them, so a new and an upgraded database match. */
const ARQ_RIFLE_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['rifle_destroys', 'INTEGER CHECK (rifle_destroys IS NULL OR rifle_destroys BETWEEN 0 AND 50)'],
  ['rifle_drills', 'INTEGER CHECK (rifle_drills IS NULL OR rifle_drills BETWEEN 0 AND 3)'],
];

/** The columns migration 050 adds, as schema.sql declares them, so a new and an upgraded database match. */
const MARADMIN_TEXT_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['body', 'TEXT'],
  ['body_source', "TEXT CHECK (body_source IS NULL OR body_source IN ('feed', 'page'))"],
  ['facts', 'TEXT'],
  ['cancelled_by', 'TEXT'],
  ['cancelled_at', 'TEXT'],
  ['text_checked_at', 'TEXT'],
];

/** The readiness columns migration 044 adds, as schema.sql declares them, so a new and an upgraded database match. */
const JEPES_INPUT_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['rifle_score', 'INTEGER CHECK (rifle_score IS NULL OR rifle_score BETWEEN 0 AND 350)'],
  ['mcmap_instructor', 'INTEGER CHECK (mcmap_instructor IS NULL OR mcmap_instructor IN (0, 1))'],
  ['associate_degrees', 'INTEGER CHECK (associate_degrees IS NULL OR associate_degrees BETWEEN 0 AND 9)'],
  ['courses_in_service', 'INTEGER CHECK (courses_in_service IS NULL OR courses_in_service BETWEEN 0 AND 99)'],
  ['courses_in_grade', 'INTEGER CHECK (courses_in_grade IS NULL OR courses_in_grade BETWEEN 0 AND 99)'],
  ['mos_qual_points', 'INTEGER CHECK (mos_qual_points IS NULL OR mos_qual_points BETWEEN 0 AND 100)'],
  ['bonus_di_school', 'INTEGER CHECK (bonus_di_school IS NULL OR bonus_di_school IN (0, 1))'],
  ['bonus_recruiter_school', 'INTEGER CHECK (bonus_recruiter_school IS NULL OR bonus_recruiter_school IN (0, 1))'],
  ['bonus_msg_school', 'INTEGER CHECK (bonus_msg_school IS NULL OR bonus_msg_school IN (0, 1))'],
  ['bonus_combat_instructor', 'INTEGER CHECK (bonus_combat_instructor IS NULL OR bonus_combat_instructor IN (0, 1))'],
  ['bonus_security_forces', 'INTEGER CHECK (bonus_security_forces IS NULL OR bonus_security_forces IN (0, 1))'],
  ['bonus_reserve_affiliation', 'INTEGER CHECK (bonus_reserve_affiliation IS NULL OR bonus_reserve_affiliation IN (0, 1))'],
  ['recruiting_referrals', 'INTEGER CHECK (recruiting_referrals IS NULL OR recruiting_referrals BETWEEN 0 AND 99)'],
];

/** The tables the recycle bin keeps deleted rows in until its sweep removes them (purgeDeleted). */
const BINNED_TABLES = ['activities', 'projects', 'tasks', 'goals', 'trainings', 'awards', 'counselings', 'duties', 'attachments', 'comments'] as const;

/**
 * A unit's records in a window (migration 039, rebuilt by 043): the Unit Instance and visibility, the last day a record
 * covers, exactly as periodClause writes it (server/services/timeframes.ts), then its first day. The reads name these
 * indexes (BY_LAST_DAY in server/services/metrics.ts), so a change to that expression must change them too.
 */
export const UNIT_WINDOW_INDEXES = {
  idx_activities_unit_last: "CREATE INDEX idx_activities_unit_last ON activities(unit_id, visibility, (CASE WHEN ongoing = 1 THEN '9999-12-31' ELSE COALESCE(end_date, date) END), date) WHERE deleted_at IS NULL",
  idx_trainings_unit_last: "CREATE INDEX idx_trainings_unit_last ON trainings(unit_id, visibility, (CASE WHEN ongoing = 1 THEN '9999-12-31' ELSE COALESCE(end_date, date) END), date) WHERE deleted_at IS NULL",
  idx_duties_unit_last: 'CREATE INDEX idx_duties_unit_last ON duties(unit_id, (COALESCE(end_date, date)), date)',
} as const;
export const SCHEMA_VERSION = MIGRATIONS.at(-1)!.id;
/** Every migration this build carries, in order: what the database fixtures run, and change, to test an upgrade (ADR-0041). */
export const BUILD_MIGRATIONS: readonly Migration[] = MIGRATIONS;
/** The migrations this build carries, for the Vantage Administrator console's migration status. */
export const MIGRATION_CATALOG: ReadonlyArray<{ id: number; name: string }> = MIGRATIONS.map(({ id, name }) => ({ id, name }));

/**
 * One central service, organizations as tenants (ADR-0006). Adds before it changes anything:
 * - every top-level unit founds an organization, and every unit beneath it carries that organization;
 * - former Instance Operators become platform owners; each organization's owners are its root unit's leader,
 *   or the former operators where it had none;
 * - the roster feed, retention schedules, holds and their runs become the first organization's.
 * Audit entries are not rewritten: their hashes stay valid, and an organization's view derives older entries' org from
 * their unit.
 */
function migrateToOrganizations(db: Db) {
  const at = new Date().toISOString();
  const add = (table: string, column: string, type: string) => { if (!columnsOf(db, table).has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`); };
  add('units', 'org_id', 'TEXT');
  add('member_roles', 'expires_at', 'TEXT');
  add('audit_log', 'org_id', 'TEXT');
  add('legal_holds', 'org_id', 'TEXT');
  add('disposition_runs', 'org_id', 'TEXT');
  add('personnel_sync_runs', 'org_id', 'TEXT');

  const { roots, operators } = foundOrganizations(db, at);
  db.exec('CREATE INDEX IF NOT EXISTS idx_units_org ON units(org_id)');

  // The instance's governance data becomes the first organization's.
  const first = [...roots.values()].filter((r) => r.active).sort((a, b) => a.created_at.localeCompare(b.created_at))[0]?.id ?? [...roots.keys()][0] ?? null;
  if (!columnsOf(db, 'personnel_roster').has('org_id')) {
    db.exec(`CREATE TABLE personnel_roster_v2 (
      org_id TEXT NOT NULL, edipi TEXT NOT NULL, last_name TEXT NOT NULL, first_name TEXT NOT NULL, middle_initial TEXT, rank_id TEXT, mos TEXT, eas TEXT,
      unit_code TEXT, billet TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'separated')), source TEXT NOT NULL, row_hash TEXT NOT NULL,
      synced_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_units TEXT, PRIMARY KEY (org_id, edipi))`);
    if (first) db.prepare(`INSERT INTO personnel_roster_v2 (org_id, edipi, last_name, first_name, middle_initial, rank_id, mos, eas, unit_code, billet, status, source, row_hash, synced_at, created_at, updated_at)
                           SELECT ?, edipi, last_name, first_name, middle_initial, rank_id, mos, eas, unit_code, billet, status, source, row_hash, synced_at, created_at, updated_at FROM personnel_roster`).run(first);
    db.exec('DROP TABLE personnel_roster');
    db.exec('ALTER TABLE personnel_roster_v2 RENAME TO personnel_roster');
    db.exec('CREATE INDEX IF NOT EXISTS idx_roster_status ON personnel_roster(status, unit_code)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_roster_name ON personnel_roster(last_name, first_name)');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_roster_edipi ON personnel_roster(edipi)');
  if (!columnsOf(db, 'retention_schedules').has('org_id')) {
    db.exec(`CREATE TABLE retention_schedules_v2 (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, record_type TEXT NOT NULL, retain_days INTEGER NOT NULL CHECK (retain_days > 0),
      disposition TEXT NOT NULL CHECK (disposition IN ('destroy', 'anonymize', 'review')), authority TEXT, notes TEXT,
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (org_id, record_type))`);
    if (first) db.prepare(`INSERT INTO retention_schedules_v2 (id, org_id, record_type, retain_days, disposition, authority, notes, enabled, created_at, updated_at)
                           SELECT id, ?, record_type, retain_days, disposition, authority, notes, enabled, created_at, updated_at FROM retention_schedules`).run(first);
    db.exec('DROP TABLE retention_schedules');
    db.exec('ALTER TABLE retention_schedules_v2 RENAME TO retention_schedules');
  }
  if (first) {
    for (const table of ['legal_holds', 'disposition_runs', 'personnel_sync_runs']) db.prepare(`UPDATE ${table} SET org_id = ? WHERE org_id IS NULL`).run(first);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_holds_org ON legal_holds(org_id, released_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_log(org_id, seq DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_member_roles_expiry ON member_roles(expires_at) WHERE expires_at IS NOT NULL');
  db.prepare("INSERT INTO meta (key, value) VALUES ('org_migration', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify({ at, organizations: roots.size, platformOwners: operators.length, governanceTo: first }));
}

/** A time of day as the columns hold it, HH:MM on a 24-hour clock; schema.sql says the same. */
const timeOfDayCheck = (column: string) => `${column} IS NULL OR ${column} GLOB '[01][0-9]:[0-5][0-9]' OR ${column} GLOB '2[0-3]:[0-5][0-9]'`;
