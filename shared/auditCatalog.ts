/**
 * Every action Vantage writes to the audit trail, and the category it belongs to (ADR-0013). The trail is read in three
 * parts: what people do as themselves and with records, what unit leaders and Unit Instance roles do to run a unit or a
 * Unit Instance, and what Vantage staff and the service itself do. An entry seals its category into the chain when it is
 * written; an entry from before categories derives it from here when it is read.
 *
 * A new action is added here before it is written: the test suite refuses an action this catalogue does not name, and
 * tests/server/auditCatalog.test.ts scans the server and the scripts for every action written, so nothing is missed and
 * nothing is listed that nothing writes.
 */

export const AUDIT_CATEGORIES = ['user', 'unit', 'enterprise'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  user: 'User activity',
  unit: 'Unit administration',
  enterprise: 'Enterprise administration',
};

export const isAuditCategory = (value: unknown): value is AuditCategory => (AUDIT_CATEGORIES as readonly unknown[]).includes(value);

/**
 * Actions whose names are built when they are written, each family spelled out so the catalogue and its test can name
 * every one. The comment on each says where it is built.
 */
export const AUDIT_ACTION_FAMILIES = {
  /** server/routes/auth.ts openSession: the action each way of signing in names (finishSignIn and the OIDC return). */
  sign_in: ['login', 'setup', 'register', 'password_reset_login', 'invite_login', 'demo_start', 'demo_persona'],
  /** server/services/accessEnding.ts recordAccess: each step of a Vantage support access request, written to both trails. */
  vantage_access: [
    'vantage_access_requested', 'vantage_access_started', 'vantage_access_approved', 'vantage_access_denied',
    'vantage_access_revoked', 'vantage_access_withdrawn', 'vantage_access_ended', 'vantage_access_expired', 'vantage_access_lapsed',
  ],
  /** server/services/organizations.ts setOrgStatus: `organization_${status}`, with active written as restored. */
  organization_status: ['organization_restored', 'organization_suspended', 'organization_archived'],
  /** server/services/unitConfig.ts record: `${kind}_${lifecycle}` for billets, duty types, training requirements and error report types. */
  unit_configuration: (['billet', 'duty_type', 'training_requirement', 'error_report_type'] as const).flatMap((kind) =>
    (['created', 'updated', 'retired', 'restored'] as const).map((step) => `${kind}_${step}`)),
} as const satisfies Record<string, readonly string[]>;

const USER = [
  // Signing in and out, as oneself, and every refusal on the way.
  ...AUDIT_ACTION_FAMILIES.sign_in.filter((a) => a !== 'setup'),
  'logout', 'login_failed', 'self_register', 'recovery_code_used', 'password_reset_requested', 'password_reset', 'invite_accepted',
  // A session confirmed by password, one of one's own ended from the sessions list, and those the service ends: pushed
  // out by the session limit, or run out (idle or at its absolute limit). Each names the session (ADR-0040).
  'password_step_up', 'session_revoked', 'session_evicted', 'session_expired',
  'oidc_rejected', 'oidc_provisioned', 'oidc_linked', 'cac_rejected', 'cac_provisioned', 'cac_verified', 'cac_step_up',
  'cac_step_up_refused', 'console_sign_in_refused', 'login_lockout', 'cross_instance_refused', 'unit_invite_redeemed',
  // One's own account and settings.
  'edit_profile', 'email_confirmed', 'export_personal', 'mfa_enabled', 'mfa_disabled', 'passkey_added', 'passkey_removed',
  'password_change', 'recovery_codes_regenerated', 'revoke_sessions', 'digest_sent',
  // Records: entries, files, counselings, comments, and every read of somebody else's.
  'create', 'edit', 'delete', 'restore', 'import', 'list_records', 'view_record', 'view_member', 'view_roster', 'view_personnel',
  'view_readiness', 'view_fitness_reports', 'view_statistics', 'view_unit_dashboard', 'view_unit_analytics', 'drill_unit_analytics', 'view_team_workload', 'acknowledge_counseling', 'counseling_amended', 'upload_attachment',
  'upload_rejected', 'download_attachment', 'update_attachment', 'delete_attachment', 'comment_added', 'comment_edited', 'comment_deleted',
  'comment_removed_by_moderator', 'export', 'export_csv', 'export_pdf', 'team_message',
  // A team message kept in Vantage (ADR-0049): each file it carried and each Marine it went to, and a send refused whole.
  'team_message_file', 'team_message_recipient', 'team_message_refused',
  // A question or a review request to one named person on a record or a case, and each one answered, withdrawn or closed
  // by its workflow (ADR-0031), and one opened again because what closed it was taken back (a restore, or a close undone).
  // The words are on the record; the entry names the request by id.
  'request_sent', 'request_closed', 'request_reopened',
  // An entry its owner moved to the record type it belongs in, and a move undone (ADR-0015).
  'record_moved', 'record_move_undone', 'record_kind_confirmed',
  // A counseling's workflow (ADR-0027): a draft shared with its Marine and taken back, finalized, and printed.
  'counseling_shared', 'counseling_withdrawn', 'counseling_finalized', 'print_counseling',
  // A duty's review (ADR-0024): each decision, each change to its approved points, each time it went back for review.
  'duty_approved', 'duty_returned', 'duty_rejected', 'duty_resubmitted', 'duty_reopened', 'duty_points_changed',
  // One's own records brought in from a file, and one record downloaded (ADR-0019).
  'record_import_staged', 'record_import_committed', 'record_import_undone', 'record_import_cancelled', 'export_record',
  // Reports and the writing assistant.
  'build_report', 'create_report', 'save_report_revision', 'export_report_revision', 'ai_assist', 'ai_assist_failed',
  // The report center (ADR-0020): another's report or a unit's read, any report printed or filed, and saved reports.
  'view_report', 'print_report', 'export_report', 'report_definition_saved', 'report_definition_deleted',
  // Forms saved to finish later, and discarded (ADR-0030); a draft sent is audited as the record or change it became.
  'save_draft', 'discard_draft',
  // Work, cases and correspondence.
  'work_created', 'work_action', 'work_handed_off', 'work_closed', 'work_reopened', 'work_claim_expired', 'work_deleted', 'work_restored',
  'work_claim_released_on_departure', 'procedure_applied', 'procedure_migrated', 'upload_source', 'run_import',
  // A recommendation of a case's diagnosis accepted, rejected or corrected (ADR-0073).
  'diagnosis_feedback',
  // Financial error reports (ADR-0021): a report filed or withdrawn, and every read of a unit's comparison or its rows.
  'error_snapshot_filed', 'error_snapshot_withdrawn', 'view_error_report',
  'create_connector', 'start_connector_authorization', 'authorize_connector', 'disconnect_connector', 'delete_connector', 'sync_mailbox',
  'create_thread', 'thread_state', 'link_thread', 'unlink_thread', 'import_email',
  // A contact added or changed (ADR-0035): what kind of change, never the contact's words.
  'create_contact', 'edit_contact',
  // Asking for help, and answering one's own request.
  'support_ticket_raised', 'support_reply_added',
] as const;

const UNIT = [
  // Members, units and unit roles.
  'add_member', 'edit_membership', 'move_member', 'remove_member', 'edit_member_profile', 'create_unit', 'edit_unit',
  'archive_unit', 'transfer_ownership', 'unit_leader_set', 'unit_leader_ended', 'create_role', 'edit_role', 'delete_role', 'grant_role',
  'revoke_role', 'role_expired', 'unit_role_withheld', 'force_logout', 'account_unlock',
  // Personnel records (ADR-0017): responsibilities, and a change made to many Marines at once.
  'add_responsibility', 'end_responsibility', 'personnel_bulk',
  // A refusal at a unit's or a Unit Instance's routes; the platform's own refusals are sealed enterprise.
  'access_denied',
  // Invitations, join codes, account imports and sign-in details.
  'invite_created', 'invite_revoked', 'unit_invite_created', 'unit_invite_revoked', 'accounts_imported', 'account_imported', 'sign_in_details_sent',
  // Unit Instance roles, settings and Vantage access decisions.
  'org_role_granted', 'org_role_revoked', 'org_role_ended', 'org_role_expired', 'org_role_restored', 'organization_updated',
  'removed_from_organization', 'shared_account_notice', 'vantage_access_approved', 'vantage_access_denied', 'vantage_access_revoked',
  // Configuration: billets, duty types and scoring, training, the structure as a file.
  ...AUDIT_ACTION_FAMILIES.unit_configuration, 'duty_types_standard_added', 'error_report_types_standard_added', 'unit_settings_updated', 'unit_configuration_imported',
  'unit_configuration_exported', 'duty_scoring_policy_published', 'duty_scoring_policy_withdrawn',
  // The Unit Instance's own announcements (ADR-0053), a setting put back from its history (ADR-0074), and a change
  // drafted, discarded or published with the others (ADR-0075).
  'instance_announcement_posted', 'instance_announcement_edited', 'instance_announcement_withdrawn', 'instance_setting_restored',
  'instance_setting_drafted', 'instance_setting_draft_discarded', 'instance_settings_published',
  // What the Unit Instance says to its members on Today: the change, never the words.
  'welcome_message_updated',
  // Its brand: palette, density and text size, and its mark (ADR-0078).
  'unit_brand_updated', 'unit_mark_changed',
  // The modules it offers its people (ADR-0079), and the layout of Today it gives them (ADR-0080).
  'unit_modules_updated', 'unit_today_layout_updated',
  // Guidance on file for the case diagnoser (ADR-0022): a command SOP or SME workflow, and a validated example.
  'case_guidance_added', 'case_guidance_retired', 'case_example_validated', 'case_example_withdrawn',
  // The personnel feed.
  'personnel_sync_planned', 'personnel_sync', 'personnel_sync_update', 'personnel_provisioned', 'personnel_profile_updated',
  'personnel_separated', 'personnel_reactivated', 'personnel_restored', 'personnel_link', 'personnel_unlink',
  // Retention, holds and the Unit Instance's own exports.
  'retention_schedule_saved', 'disposition_run', 'legal_hold_placed', 'legal_hold_released', 'organization_export',
  'organization_roster_exported', 'organization_audit_exported',
  // Working the unit's support queue.
  'support_note_added', 'support_ticket_updated',
] as const;

const ENTERPRISE = [
  // Setting the service up, and getting back into it.
  'setup', 'operator_recovery',
  // Unit Instance lifecycle and who runs each one.
  'create_organization', 'organization_created', 'unit_instance_provisioned', ...AUDIT_ACTION_FAMILIES.organization_status,
  'org_owner_named', 'platform_owner_named', 'platform_manager_assigned', 'platform_manager_removed', 'platform_owner_configured',
  // Demonstration instances and the people added to them, until a date (ADR-0076).
  'demo_instance_created', 'demo_instance_refreshed', 'demo_person_added', 'demo_access_ended', 'demo_access_expired',
  // Vantage staff and account support.
  'staff_role_granted', 'staff_role_revoked', 'temporary_password', 'reset_mfa', 'edipi_corrected', 'deactivate_account',
  'reactivate_account', 'vantage_account_support', 'credential_change_requested', 'credential_change_approved',
  'credential_change_denied', 'credential_change_cancelled', 'vantage_access_requested', 'vantage_access_started',
  'vantage_access_withdrawn', 'vantage_access_ended', 'vantage_access_expired', 'vantage_access_lapsed',
  // Settings (one put back from its history too, ADR-0074, and drafts, ADR-0075), sign-in, email, AI and maintenance.
  'edit_configuration', 'service_mark_changed', 'setting_restored', 'setting_drafted', 'setting_draft_discarded', 'settings_published', 'oidc_checked', 'email_setup_checked', 'ai_unlocked', 'sync_maradmins', 'maintenance_on',
  'maintenance_off', 'maintenance_task', 'database_upkeep', 'purge_deleted', 'drafts_expired', 'notifications_expired', 'team_messages_expired',
  // A scheduled job started by hand from the Vantage Administrator console (ADR-0054).
  'job_run',
  // Operational limits and the second Vantage Administrator's approval of a security-relevant one, the service's
  // announcements, and maintenance planned ahead (ADR-0053).
  'limit_changed', 'limit_change_requested', 'limit_change_approved', 'limit_change_denied', 'limit_change_cancelled',
  'announcement_posted', 'announcement_edited', 'announcement_withdrawn',
  'maintenance_scheduled', 'maintenance_rescheduled', 'maintenance_window_cancelled', 'maintenance_window_missed', 'maintenance_window_started',
  // A message the allowed recipient domains kept from leaving (ADR-0048): the service enforcing the deployment's setting.
  'email_refused',
  // What the service does to itself: a new build, each schema migration it runs, and what counting rows around them found.
  'release_deployed', 'secret_rotated', 'sealed_values_unopened', 'schema_migrated', 'upgrade_verified', 'upgrade_rows_lost', 'upgrade_failed', 'upgrade_reviewed',
  // Features turned off for one Unit Instance, and given back.
  'instance_feature_withheld', 'instance_feature_restored',
  // Official policy and system guidance the case diagnoser cites for every Unit Instance (ADR-0022).
  'official_guidance_added', 'official_guidance_retired',
  // Approved course sources and the catalogs loaded for them, which verify course values on trainings (ADR-0029).
  'course_source_registered', 'course_source_withdrawn', 'course_catalog_staged', 'course_catalog_applied', 'course_catalog_discarded',
  // Data: backups, archives, restores and the integrity of the trail.
  'backup', 'restore_drill', 'instance_export', 'instance_import', 'database_restored', 'database_replaced', 'platform_audit_exported',
  'case_history_anchor', 'case_history_anchor_requested', 'audit_chain_anchored', 'audit_anchor_verified',
] as const;

/** The catalogue by category, as written above. An action is in one category only; the test suite holds it to that. */
export const AUDIT_CATALOG_GROUPS: Readonly<Record<AuditCategory, readonly string[]>> = { user: USER, unit: UNIT, enterprise: ENTERPRISE };

const catalogOf = (category: AuditCategory, actions: readonly string[]) => actions.map((a) => [a, category] as const);

/** Every action written today, with its default category. A caller may seal another, as the platform's own callers do. */
export const AUDIT_CATALOG: Readonly<Record<string, AuditCategory>> = Object.freeze(Object.fromEntries([
  ...catalogOf('user', USER), ...catalogOf('unit', UNIT), ...catalogOf('enterprise', ENTERPRISE),
]));

/** Actions an older build wrote and nothing writes now, so their entries still read in a category. */
export const LEGACY_AUDIT_ACTIONS: Readonly<Record<string, AuditCategory>> = Object.freeze({
  claim_unit: 'unit', deactivate_member: 'unit', reactivate_member: 'unit', work_assigned: 'user', prune_events: 'enterprise',
  // Granting and revoking instance-operator authority, before Unit Instances (5.x builds before 2026-10-05).
  grant_operator: 'enterprise', revoke_operator: 'enterprise',
});

export function auditCategoryOf(action: string): AuditCategory | null {
  return Object.hasOwn(AUDIT_CATALOG, action) ? AUDIT_CATALOG[action] : Object.hasOwn(LEGACY_AUDIT_ACTIONS, action) ? LEGACY_AUDIT_ACTIONS[action] : null;
}

/** Every action, current or older, whose default category is this one: how an entry from before categories is filtered. */
export function auditActionsIn(category: AuditCategory): string[] {
  return [...Object.entries(AUDIT_CATALOG), ...Object.entries(LEGACY_AUDIT_ACTIONS)].filter(([, c]) => c === category).map(([a]) => a);
}

/** Whether the chain of entries holds: every entry's seal recomputed, how many there are, and where it broke. */
export interface ChainCheck { ok: boolean; count: number; reason?: string }
/** The newest entry of the chain and how many entries it holds. Null for an empty log. */
export interface AuditHead { seq: number; hash: string; count: number }
/** A head written into the chain: when, by whom, and the entry that holds it. */
export interface AuditAnchor extends AuditHead { at: string; actor_id: string | null; anchored_seq: number }
export type AnchorFinding = 'match' | 'missing' | 'different';

/**
 * One entry of a trail as a list page reads it: everything but the seals, which only an exported file carries, and the
 * usernames of who acted and whom it was about.
 */
export type AuditRow = {
  seq: number; id: string; at: string; action: string;
  /** User activity, unit administration or enterprise administration (ADR-0013); null only for an action nobody catalogued. */
  category: string | null;
  actor_id: string | null; subject_id: string | null; entity: string | null; entity_id: string | null; unit_id: string | null; org_id: string | null;
  detail: string | null; ip: string | null; actor_username: string | null; subject_username: string | null;
  prev_hash?: string | null; entry_hash?: string;
  /** A Unit Instance's trail also names people, and marks what Vantage staff did in it. */
  actor_name?: string | null; subject_name?: string | null; actor_is_staff?: number | null;
};
/** A page of a trail, newest first: `next` is the `before` of the page after it; the chain and the action list come on a first page. */
export interface AuditPage<Chain extends ChainCheck = ChainCheck> { rows: AuditRow[]; next: number | null; chain: Chain | null; actions: string[] | null }
