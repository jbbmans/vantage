/**
 * What the Unit Manager console's API answers (/api/orgs/:orgId, server/routes/orgs.ts): one Unit Instance, for the
 * people who hold its roles. The Unit Instance's own shapes the Vantage Administrator console also reads (its public
 * face, its role holders, Vantage access, holds, the privacy inventory, its operations) are defined here once.
 */
import type { Announcement } from '../announcements.ts';
import type { GuidanceRecord } from '../caseGuidance.ts';
import type { FeedbackSummary } from '../diagnosisFeedback.ts';
import type { PERIOD_OPTIONS, PeriodKey } from '../metrics.ts';
import type { TRAINING_TYPES } from '../constants.ts';
import type { BackupState, HealthCheck, HealthStatus, InstanceTile, WaitingItem } from '../consoleHome.ts';
import type { ErrorReportType } from '../errorReports.ts';
import type { ScoringPolicy, ScoringPolicyStatus } from '../dutyScoring.ts';
import type { OrgPermission, OrgRole, RoleTemplate } from '../permissions.ts';
import type { RecordTable } from '../schemas.ts';
import type { SettingChange } from '../settings.ts';
import type { MembershipPeriod, Role } from '../types.ts';
import type { Billet, DutyType, TrainingRequirement, UNIT_SETTING_LIMITS, UnitSettings } from '../unitConfig.ts';
import type { UnitExplanation } from './common.ts';
import type { OrgSummary } from './me.ts';
import type { Brand, BrandChoices } from '../branding.ts';
import type { ModuleChoices } from '../modules.ts';
import type { TodayLayout } from '../todayLayout.ts';

// The Unit Instance

/** GET /api/orgs: the organizations the caller holds a role in, or belongs to. */
export interface OrgList { organizations: OrgSummary[] }

export type OrgStatus = 'active' | 'suspended' | 'archived';

export interface OrgSettings extends UnitSettings {
  /** Whether Vantage support needs an owner's approval to look ('approval'), or only tells the owners it did ('notify'). */
  vantageAccess: 'approval' | 'notify';
  /** What its members see where they have not chosen (ADR-0078): each null follows the service's. */
  brand: BrandChoices;
  /** The modules it offers its people or leaves out (ADR-0079); a module it does not name follows the service. */
  modules: ModuleChoices;
  /** Today's panels for its people who have not arranged their own (ADR-0080); null follows the service's. */
  todayLayout: TodayLayout | null;
}

/** A Unit Instance's layout of Today, as its console reads and saves it; null follows the service's. */
export interface TodayLayoutResponse { layout: TodayLayout | null }

/** A brand as its Branding page reads it: its choices and its mark's version. */
export interface BrandResponse { brand: Brand }

/** A Unit Instance's module choices, as its Modules page reads and saves them. */
export interface ModulesResponse { modules: ModuleChoices }

/** A Unit Instance as either console shows it: never its contents. */
export interface PublicOrg {
  id: string; slug: string; name: string; short_name: string | null; status: OrgStatus; root_unit_id: string | null;
  settings: OrgSettings; suspended_reason: string | null; suspended_at: string | null; created_at: string; created_by: string | null;
}

/** Counts a Unit Instance is described by, for Vantage staff and its own overview. */
export interface OrgCounts { units: number; members: number; owners: number; lastActive: string | null; pendingAccess: number }

/** What the caller holds in one Unit Instance. */
export interface OrgAuthority { orgId: string; roles: OrgRole[]; permissions: OrgPermission[]; expiresAt: string | null }

export interface RoleCatalogEntry<P extends string = string> { label: string; description: string; permissions: P[] }
export interface PermissionCatalogEntry<K extends string = string> { key: K; label: string; hint: string }
/** The Unit Instance roles and what each permission means, for the pages that explain them. */
export interface OrgCatalog { roles: Record<OrgRole, RoleCatalogEntry<OrgPermission>>; permissions: ReadonlyArray<PermissionCatalogEntry<OrgPermission>> }

/** The newest roster feed run, as the overview names it. */
export interface PersonnelSyncSummary { source: string; at: string; created: number; updated: number; separated: number }

/** The Unit Instance at a glance, as its Overview and its console home read it. */
/**
 * `welcomeMessage`: what the Unit Instance says to its members on Today, '' for none. It is the Unit Instance's own, so it
 * is here, for the people who hold a role in it, and never in `PublicOrg`, which Vantage staff are shown.
 */
export interface OrgOverview { organization: PublicOrg; counts: OrgCounts; mine: OrgAuthority; holds: number; lastSync: PersonnelSyncSummary | null; catalog: OrgCatalog; welcomeMessage: string }

/** A Unit Instance's welcome message, as one of its members reads it on Today. */
export interface WelcomeMessage { orgId: string; orgName: string; message: string; updatedAt: string }
export interface WelcomeMessages { messages: WelcomeMessage[] }

/** The Unit Manager console's home (ADR-0052): the overview, the Unit Instance as a tile, and what waits on the reader. */
export interface InstanceHome { at: string; overview: OrgOverview; tile: InstanceTile; waiting: WaitingItem[] }

// Operations (ADR-0014)

export type UpgradeState = 'current' | 'attention' | 'failed' | 'ahead' | 'behind';
/** verified: no table lost rows. changed: some did. failed: a migration threw, and the start stopped. */
export type UpgradeStatus = 'verified' | 'changed' | 'failed';
export interface CountChange { table: string; before: number; after: number | null; intended?: boolean }
export interface UpgradeFailure { id: number; name: string; error: string }
/** A Vantage Administrator looked at an upgrade's losses and said so. */
export interface UpgradeReview { at: string; by: string; byName: string; note: string }
/** script: scripts/restore.ts. archive: a service archive imported in the console. detected: a start found the database replaced some other way. */
export type RestoreMethod = 'script' | 'archive' | 'detected';

export type InstanceFlag = 'attachments' | 'intake';
/** A feature Vantage turned off for one Unit Instance, and why. */
export interface WithheldFlag { org_id: string; org_name: string; flag: InstanceFlag; label: string; reason: string; set_at: string; set_by: string | null; set_by_name: string | null }

/** One Unit Instance's operations: its version and schema, its last upgrade, its health, the backup that holds it, its last restore. */
export interface InstanceOperations {
  id: string; slug: string; name: string; short_name: string | null; status: string; created_at: string;
  version: { version: string; build: string; since: string };
  schema: { database: number; code: number; state: 'current' | 'behind' | 'ahead' };
  upgrade: {
    state: UpgradeState;
    /** The newest upgrade this Unit Instance has been through: a new build, a schema migration, or both. */
    last: { at: string; release: { version: string; build: string; replaced: string | null } | null; schema: { from: number; to: number; status: UpgradeStatus } | null } | null;
    /** The newest schema upgrade's record, as it concerns this Unit Instance. */
    record: { id: string; at: string; status: UpgradeStatus; changes: CountChange[]; failed: UpgradeFailure | null; reviewed: UpgradeReview | null } | null;
  };
  health: { status: HealthStatus; checks: HealthCheck[] };
  backup: { state: BackupState; last: { at: string; method: string; ageHours: number } | null; maxAgeHours: number; changesSince: number | null };
  restore: { last: { id: string; at: string; method: RestoreMethod; restoredTo: string | null; lost: number | null; reason: string | null; by: string | null } | null };
  flags: WithheldFlag[];
}

/**
 * One Unit Instance's operations as its own console reads them: Vantage staff by name, never their account ids, and a
 * failed migration by name, without the database's error. Every InstanceOperations is one of these too.
 */
export type OrgOperations = Omit<InstanceOperations, 'upgrade' | 'flags'> & {
  upgrade: Omit<InstanceOperations['upgrade'], 'record'> & {
    record: (Omit<NonNullable<InstanceOperations['upgrade']['record']>, 'failed' | 'reviewed'> & { failed: Omit<UpgradeFailure, 'error'> | null; reviewed: Omit<UpgradeReview, 'by'> | null }) | null;
  };
  flags: Array<Omit<WithheldFlag, 'set_by'>>;
};

// Roles and members

export interface OrgRoleHolder {
  /** No username where it is a card's number: anyone who may open the Unit Manager console reads this list. */
  user_id: string; username: string | null; first_name: string; last_name: string; rank_abbr: string | null; role: OrgRole;
  granted_by: string | null; granted_by_name: string | null; expires_at: string | null; created_at: string; member: boolean;
}
export interface OrgRoles { holders: OrgRoleHolder[]; catalog: OrgCatalog }
export interface OrgRoleHolders { holders: OrgRoleHolder[] }

export interface MemberExplanation {
  units: UnitExplanation[];
  orgRoles: Array<{ role: OrgRole; label: string; expires_at: string | null; granted_by_name: string | null }>;
}

/** Where a member has served in this Unit Instance, and when: its own units only. */
export interface MemberHistory { history: MembershipPeriod[] }

export interface AccountUnlocked { ok: true; unlocked: boolean }
export interface OrgMemberRemoved { units: number; claimsReleased: number; sessionsRevoked: number }

export interface OrgUnit {
  id: string; code: string; name: string; short_name: string | null; echelon: string; parent_id: string | null; active: number;
  owner_user_id: string | null; owner_first: string | null; owner_last: string | null; members: number;
}
export interface OrgUnits { units: OrgUnit[] }

/** A member's place in one unit of the Unit Instance, and the unit roles they hold there. */
export interface MemberUnit { unit_id: string; unit: string; billet: string | null; billet_id: string | null; is_primary: number; roles: string | null }
/** A member as the Unit Manager console lists them: who they are, how they sign in, and their units here. */
export interface OrgMember {
  id: string; username: string; email: string | null; first_name: string; last_name: string; rank_abbr: string | null; edipi: string | null; active: number;
  last_login_at: string | null; totp_enabled: number; must_change_password: number; locked_until: string | null; passkeys: number; other_orgs: number;
  units: MemberUnit[];
}
/** A page of members: `more` says another follows, and `next` is where it starts. */
export interface OrgMembersPage { members: OrgMember[]; more: boolean; next: string | null }

// Accounts

export interface PlannedAccount {
  line: number;
  username: string;
  name: string;
  rank_id: string | null;
  email: string | null;
  command: string | null;
  team: string | null;
  role: string;
  billet: string | null;
  status: 'create' | 'exists' | 'error';
  problems: string[];
  warnings: string[];
  generated_password: boolean;
}
/** What a roster of accounts would do, read before anything is written. */
export interface AccountPlan {
  accounts: PlannedAccount[];
  units: Array<{ name: string; parent: string | null; exists: boolean }>;
  counts: { create: number; exists: number; error: number; new_units: number };
}
/** What applying it did: the passwords made for accounts without an email, and the roles held back until they sign in. */
export interface AccountImport extends AccountPlan {
  created: number;
  generated: Array<{ username: string; password: string }>;
  withheld: Array<{ username: string; role: string }>;
}

export interface SignInRecipient { id: string; username: string; name: string; email: string | null; last_login_at: string | null; must_change_password: boolean; sent_at: string | null }
/** Who sign-in details may be sent to, and who has no email to send them to. */
export interface SignInAudience { emailEnabled: boolean; provider: string; linkHours: number; recipients: SignInRecipient[]; withoutEmail: SignInRecipient[] }
export type SignInResult = { id: string; status: 'sent' | 'queued' | 'failed' | 'skipped'; error?: string };
export interface SignInResults { results: SignInResult[] }

// Personnel feed

/** The profile fields the roster feed keeps for the accounts it maintains. */
export type SourcedField = 'first_name' | 'last_name' | 'middle_initial' | 'rank_id' | 'mos' | 'eas';
/** One run of the roster feed, as personnel_sync_runs keeps it. */
export interface PersonnelSyncRun {
  id: string; source: string; actor_id: string | null; dry_run: number; rows_seen: number; created: number; updated: number; separated: number;
  conflicts: number; detail: string; at: string; org_id: string | null;
}
export interface RosterStats { active: number; separated: number; linkedAccounts: number; lastSync: PersonnelSyncRun | null; sourcedFields: readonly SourcedField[] }
/** Where the roster and the accounts disagree. */
export interface RosterDivergence {
  accountsWithoutRoster: Array<{ id: string; username: string; edipi: string; first_name: string; last_name: string }>;
  accountsWithoutEdipi: Array<{ id: string; username: string; first_name: string; last_name: string }>;
  rosterWithoutAccount: Array<{ edipi: string; last_name: string; first_name: string; rank_id: string | null; unit_code: string | null }>;
  /** How many each list has in all: a list carries the first five hundred. */
  counts: Record<'accountsWithoutRoster' | 'accountsWithoutEdipi' | 'rosterWithoutAccount', number>;
}
export interface FieldChange { field: string; from: string | null; to: string | null }
/** A roster sync plan as the server summarises it (summarizePlan in server/services/personnel.ts). */
export interface SyncPlanSummary {
  source: string;
  rowsSeen: number;
  massSeparation: { count: number; activeBefore: number; share: number } | null;
  unchanged: number;
  counts: { creates: number; updates: number; separations: number; conflicts: number; rejected: number };
  creates: Array<{ edipi: string; name: string; rank_id: string | null; unit_code: string | null }>;
  updates: Array<{ edipi: string; name: string; changes: FieldChange[] }>;
  separations: Array<{ edipi: string; name: string; hasAccount: boolean; listed: boolean }>;
  /** `name` is there wherever Vantage knows it, from the roster or the row itself. */
  conflicts: Array<{ edipi: string; name?: string; reason: string }>;
  rejected: Array<{ line: number; reason: string }>;
}
export type PersonnelSync = { applied: false; plan: SyncPlanSummary } | { applied: true; runId: string; plan: SyncPlanSummary };

// Retention and holds

export type Disposition = 'destroy' | 'anonymize' | 'review';
export interface RetentionSchedule {
  id: string;
  org_id: string;
  record_type: string;
  retain_days: number;
  disposition: Disposition;
  authority: string | null;
  notes: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
}
export interface LegalHold {
  id: string;
  scope: 'instance' | 'user' | 'record_type';
  subject_id: string | null;
  record_type: string | null;
  reason: string;
  placed_by: string;
  placed_at: string;
  released_by: string | null;
  released_at: string | null;
  /** The organization the hold is for; none for a platform-wide hold, which covers every organization. */
  org_id: string | null;
}
/** An open hold as its Unit Instance reads it: the rank and name of the person it covers. A platform-wide hold names only a member there. */
export interface OrgHold extends LegalHold { subject_name: string | null }
/**
 * Someone a hold may name. `left`: they have left the Unit Instance, which still keeps what they shared there. `unit`: the
 * unit they serve in there, or served in last, only where another person found has the same rank and name.
 */
export interface HoldPerson { id: string; rank: string | null; name: string; left?: true; unit?: string }
/** The people a name found. `more`: others matched too, so typing more of a name may find them. */
export interface HoldPeople { people: HoldPerson[]; more: boolean }
/** What a hold can keep: every kind of record, and the saved forms, work, files and team messages beside them. */
export type HoldableType = RecordTable | 'work_items' | 'source_files' | 'form_drafts' | 'team_messages';
/** One run of a schedule, or of the whole disposition when a hold stopped it, as disposition_runs keeps it. */
export interface DispositionRun {
  id: string; actor_id: string | null; dry_run: number; record_type: string; disposition: string; eligible: number; acted: number; held: number;
  detail: string | null; at: string; org_id: string | null;
}
export interface OrgRetention { schedules: RetentionSchedule[]; retainableTypes: RecordTable[]; holdableTypes: readonly HoldableType[]; holds: OrgHold[]; history: DispositionRun[] }
export interface DispositionLine {
  record_type: string;
  disposition: Disposition;
  retain_days: number;
  cutoff: string;
  eligible: number;
  held: number;
  acted: number;
  skipped?: string;
  /** Under an anonymize schedule: the files on the records it anonymizes or has anonymized, which a run removes (ADR-0025). */
  files?: number;
  /**
   * Under an anonymize schedule: the records anonymized earlier that still have something said on them, which a run takes
   * now (ADR-0031). That is what was said before migration 038, when a record's discussion did not yet go with its words,
   * and what a person said while under a legal hold that has since been released.
   */
  discussions?: number;
}
export interface DispositionRunResult { lines: DispositionLine[]; blocked: string | null; applied: boolean }

// Unit roles and configuration (ADR-0012)

export interface UnitRoleHolder { user_id: string; expires_at: string | null; username: string; first_name: string; last_name: string; rank_abbr: string | null }
/** A unit role across the Unit Instance: who holds it, and whether the caller may change it. */
export interface UnitRole extends Role { editable: boolean; holders: UnitRoleHolder[] }
export interface UnitRoles { roles: UnitRole[]; template: RoleTemplate[] }

/** What Vantage decides for every Unit Instance, shown to Unit Managers read-only so they know where their settings stop. */
export interface EnterpriseControls {
  version: string;
  signIn: { cac: boolean; cacRequired: boolean; organizationSignIn: boolean; passwords: boolean };
  sessions: { idleMinutes: number; staffIdleMinutes: number; absoluteHours: number; reconfirmMinutes: number };
  /** The largest file, in bytes: a page words it with fileLimit, as the refusal of a larger file does. */
  attachments: { enabled: boolean; maxBytes: number; types: number };
  audit: { tamperEvident: boolean; forwarded: boolean };
  features: { ai: boolean; email: boolean; maradmins: boolean };
}
export interface ScoringOverview { today: string; current: string | null; policies: Array<ScoringPolicy & { status: ScoringPolicyStatus }> }
export interface Configuration {
  billets: Billet[];
  dutyTypes: DutyType[];
  trainingRequirements: TrainingRequirement[];
  errorReportTypes: ErrorReportType[];
  settings: UnitSettings;
  limits: typeof UNIT_SETTING_LIMITS;
  catalog: {
    trainingTypes: typeof TRAINING_TYPES;
    periods: typeof PERIOD_OPTIONS;
    standardDutyTypes: ReadonlyArray<{ code: string; name: string }>;
    standardErrorReportTypes: ReadonlyArray<{ code: string; name: string; description: string }>;
  };
  scoring: ScoringOverview;
  enterprise: EnterpriseControls;
}
export interface AddedStandard { added: string[] }

export type ImportOutcome = 'add' | 'restore' | 'exists' | 'skip';
/** What a configuration file brings: one kind of the Unit Instance's configuration. */
export type ConfigurationKind = 'billet' | 'duty_type' | 'training_requirement' | 'error_report_type';
export interface ImportLine { kind: ConfigurationKind | 'setting' | 'scoring_policy'; label: string; outcome: ImportOutcome; reason?: string }
export interface UnitSettingsPatch { work?: { claimExpiryHours?: number; resolveBySecondPerson?: boolean }; reports?: { defaultPeriod?: PeriodKey } }
/** What a configuration file would add, restore or skip, or did. */
export interface ImportPlan { lines: ImportLine[]; counts: Record<ImportOutcome, number>; settings: UnitSettingsPatch }
export interface ConfigurationImport extends ImportPlan { applied: boolean }

/** The command's own guidance on file, the examples its unit leaders validated, and the official guidance kept for everyone. */
export interface OrgCaseGuidance { entries: GuidanceRecord[]; examples: GuidanceRecord[]; enterprise: GuidanceRecord[]; feedback: FeedbackSummary[] }

// Vantage access (ADR-0010)

/** A Vantage staff member's request to look inside a Unit Instance, and what became of it. */
export interface AccessGrant {
  id: string; org_id: string; org_name: string; staff_user_id: string; staff_name: string; reason: string; minutes: number;
  status: 'pending' | 'active' | 'denied' | 'revoked' | 'expired' | 'ended' | 'withdrawn';
  requested_at: string; decided_by: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null;
  starts_at: string | null; expires_at: string | null; ended_at: string | null; ended_by: string | null;
}
export interface OrgAccess { grants: AccessGrant[] }

// Settings history and announcements (ADR-0053), the same from either console

/** The newest change of each setting asked for, by setting. */
export interface LatestChanges { latest: Record<string, SettingChange> }
/** A console's announcements, and how many may be open at once. */
export interface AnnouncementsResponse { announcements: Announcement[]; most: number }
export interface AnnouncementAnswer { announcement: Announcement }
