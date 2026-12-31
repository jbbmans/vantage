/**
 * What the Vantage Administrator console's API answers (/api/platform, server/routes/platform.ts): the service, for
 * Vantage staff. Unit Instances appear as containers, never as their contents. The records the service keeps about
 * itself (releases, migrations, backups, drills, restores, upgrades, upkeep, job runs) are defined here once and read
 * by the server's services too.
 */
import type { ScheduledMaintenance } from '../announcements.ts';
import type { AnchorFinding, AuditAnchor, AuditHead, AuditPage, ChainCheck } from '../auditCatalog.ts';
import type { GuidanceRecord } from '../caseGuidance.ts';
import type { BackupState, HealthCheck, HealthStatus, InstanceTile, WaitingItem } from '../consoleHome.ts';
import type { LimitGroup, LimitKey, LimitUnit } from '../limits.ts';
import type { PlatformPermission, PlatformRole } from '../permissions.ts';
import type { MaintenanceWindow, RuntimeSettings, SettingChange } from '../settings.ts';
import type {
  AccessGrant, CountChange, HoldableType, InstanceFlag, InstanceOperations, OrgCounts, OrgHold, OrgRoleHolder, PublicOrg, RestoreMethod,
  OrgCatalog, PermissionCatalogEntry, RoleCatalogEntry, UpgradeFailure, UpgradeReview, UpgradeStatus, WithheldFlag,
} from './orgs.ts';
import type { AccountRef } from '../types.ts';
import type { MaradminSyncState } from './misc.ts';

// The deployment

/**
 * The environment a deployment answers to (ADR-0007). mcen: the Marine Corps Enterprise Network, the production target,
 * which refuses the public-internet services the legacy site used. legacy-public: the public site at vantageusmc.com that
 * ran before MCEN, kept working until it is retired. development: a workstation, a test run, or a non-production demo.
 */
export type DeploymentProfile = 'mcen' | 'legacy-public' | 'development';
/** shared: one service hosts many Unit Instances. dedicated: this service and its database hold exactly one. */
export type InstanceTopology = 'shared' | 'dedicated';
/**
 * How the MCEN profile treats a connection. refused: it will not start with it. approval: it reaches a service outside
 * the deployment that needs an approved connection before it is turned on (docs/engineering/INFRASTRUCTURE_QUESTIONS.md).
 * enterprise: a service the deployment itself names, expected to be the enterprise's own (relay, SIEM, scanner, IdP).
 */
export type McenTreatment = 'refused' | 'approval' | 'enterprise';
export interface OutboundConnection {
  id: 'genai' | 'maradmins' | 'email' | 'indexnow' | 'm365' | 'oidc' | 'audit_syslog' | 'clamd';
  purpose: string;
  /** A host, host:port or description. Never a credential: an SMTP URL's user and password are left out. */
  destination: string;
  enabled: boolean;
  /** The settings that turn it on or point it somewhere. */
  settings: string[];
  mcen: McenTreatment;
}
/** The ways in this deployment accepts (ADR-0009). */
export interface SignInMethods {
  password: boolean;
  passkey: boolean;
  cac: { mode: 'off' | 'direct' | 'proxy'; exclusive: boolean; autoProvision: boolean; revocation: 'crl' | 'off' | 'gateway' | null; stepUp: boolean };
  oidc: { enabled: boolean; exclusive: boolean; linkBy: 'email' | 'edipi' | 'none'; autoProvision: boolean };
  /** The test suite's bearer tokens. Never true on a deployment. */
  testTokens: boolean;
}
/** Where this deployment runs, how many Unit Instances it holds, and every connection it can open beyond itself (ADR-0007). */
export interface DeploymentPosture {
  profile: DeploymentProfile; inferred: boolean; topology: InstanceTopology; publicSite: boolean; unitInstances: number;
  locked: string[]; outbound: OutboundConnection[]; signIn: SignInMethods; notes: string[];
}
/** Where the audit records go besides this database. */
export interface AuditForwardingStatus {
  stdout: boolean;
  /** `waitingSince` is when the oldest record still waiting was written; `late` when that is longer than a working collector takes. */
  syslog: null | { target: string; transport: string; connected: boolean; sent: number; dropped: number; queued: number; waitingSince: string | null; late: boolean; lastError: string | null };
}

// Health, build and schema (ADR-0011)

export interface HealthReport { checkedAt: string; status: HealthStatus; checks: HealthCheck[]; process: { uptime: number; rssBytes: number; heapUsedBytes: number } }
export interface Release { version: string; build: string; client: string | null; firstStartedAt: string }
export interface VersionStatus { version: string; build: string; client: string | null; node: string; startedAt: string | null; uptime: number; releases: Release[] }
/** One migration this database ran: when, how long it took, and under which version of Vantage. */
export interface MigrationRun { id: number; name: string; at: string; ms: number; version: string }
export interface MigrationStatus {
  code: number;
  database: number;
  state: 'current' | 'behind' | 'ahead';
  historySince: { at: string; schema: number } | null;
  catalog: Array<{ id: number; name: string; applied: boolean; run: MigrationRun | null }>;
  notes: string[];
}

// Backups, drills, restores and upgrades (ADR-0014, ADR-0041)

/** A backup Vantage knows was taken: a download from the console, or scripts/backup.ts on the server. */
export interface BackupRecord {
  at: string;
  method: 'browser' | 'server';
  bytes: number | null;
  /** Who took it from the console. A server backup is taken by whoever runs the script, which Vantage cannot see. */
  by: string | null;
  /** The copy's file name, without its directory. */
  file: string | null;
  /**
   * The newest audit entry the copy holds: what a restore from it goes back to, and how a Unit Instance's changes since
   * are counted (ADR-0014). Absent on a backup recorded before it was kept.
   */
  seq?: number | null;
  /**
   * False until the backup is in the audit trail. A console backup is audited as it is taken; one taken on the server is
   * audited by the running service, which holds the key the trail is sealed with (auditServerBackups). Absent on a
   * backup recorded before it was kept, which is never audited after the fact.
   */
  audited?: boolean;
  /**
   * The copy's SHA-256 as it was taken (ADR-0041): how a file brought back later is matched to this record, and told from
   * one that changed since. Absent on a backup recorded before it was kept.
   */
  sha256?: string | null;
  /** True when the copy passed the backup check as it was taken; a copy that fails is never recorded. Absent before it was kept. */
  verified?: boolean;
  /** Whether the copy's audit trail verified as it was taken, or could not be checked there (no VANTAGE_SECRET for the script). */
  trail?: 'verified' | 'broken' | 'not_checked';
}

/** A restore drill run against this database: a backup restored into a scratch copy, opened with this build and checked. */
export interface RestoreDrillRecord {
  id: string;
  at: string;
  /** drill: `restore.ts DRILL`. dry_run: `REPLACE-DATABASE --dry-run`, which also checks who authorized it. */
  kind: 'drill' | 'dry_run';
  ok: boolean;
  /** Why it failed, in a sentence. */
  failure: string | null;
  /**
   * Set when a dry run stopped for something other than the backup: who authorized it, a backup of another database
   * named without --different-database, or too little room for the scratch copy. Such a run says nothing about whether
   * the backup restores, so it is audited but no one is told the backup failed.
   */
  refused?: 'authorization' | 'other_database' | 'space' | null;
  /**
   * Set when the run stopped on an error before it finished: it may be the host's or the live database's, so the backup
   * is neither cleared nor blamed, and staff are told to drill it again once that is put right.
   */
  stopped?: boolean;
  /** The backup rehearsed: its file name, size and SHA-256, the schema and newest audit entry it holds, and whether this database recorded taking it. */
  backup: { file: string; bytes: number | null; sha256: string | null; schema: number | null; seq: number | null; at: string | null; recorded: boolean };
  /** The upgrade this build ran on the restored copy, when it was at an older schema: from, to, and what the upgrade check found. */
  upgraded: { from: number; to: number; status: string } | null;
  /** The audit entries that verified on the restored copy, opened under VANTAGE_SECRET alone. */
  trail: number | null;
  /** Whether the backup is of this database, as a restore judges it; null when one of them carries no id and the trail cannot say. */
  sameDatabase: boolean | null;
  /** What a restore from it would undo: audit entries, Unit Instances among them, and account, authority and hold changes. */
  wouldUndo: { entries: number; instances: number; changes: number } | null;
  /** The Lead Vantage Administrator a dry run named, by username. */
  by: string | null;
  /** The account on the host that ran it. */
  hostUser: string | null;
  /** The build that ran it. */
  version: string;
  ms: number;
  audited: boolean;
}

/** The last backups Vantage knows of, whether the newest is fresh enough, and the drills run against them. */
export interface BackupStatus {
  state: Exclude<BackupState, 'not_yet'>;
  last: BackupRecord | null;
  ageHours: number | null;
  maxAgeHours: number;
  browserBackups: boolean;
  history: BackupRecord[];
  drills: RestoreDrillRecord[];
  lastArchiveExport: string | null;
  lastArchiveImport: string | null;
}

/** A point in a database's audit chain: its newest entry, how many it holds, and which database it is. */
export interface ChainPoint {
  seq: number | null;
  hash: string | null;
  /** When the newest entry was written. */
  at: string | null;
  count: number;
  database_id: string | null;
  schema: number;
}
/** An account, authority or hold change the restore undid: written after the backup, and gone with the entries after it. */
export interface UndoneChange {
  seq: number; at: string; action: string; subject_id: string | null; org_id: string | null;
  /** The account's username as the replaced database had it: an account opened after the backup is gone with the restore. */
  subject_username?: string | null;
}
/** A restore the database went through: by the script, an archive imported in the console, or a replacement a start found. */
export interface RestoreRecord {
  id: string;
  at: string;
  method: RestoreMethod;
  /** The Lead Vantage Administrator who authorized it; none for a detected replacement. */
  by: { id: string | null; username: string; name: string } | null;
  /** The account on the host that ran the command. */
  hostUser: string | null;
  reason: string | null;
  /** A change or incident record the restore was made under, when one was given. */
  change: string | null;
  /** What was put in place. */
  restored: ChainPoint & { file: string | null; bytes: number | null };
  /** What it replaced, when that could be read. */
  replaced: ChainPoint | null;
  /** True when the copy came from this same database, false from another, null when one of them carries no id. */
  sameDatabase: boolean | null;
  /** The audit entries the replaced database held past the restored one: how much was undone, in total and per Unit Instance. */
  lost: { entries: number; since: string | null; instances: Record<string, number> } | null;
  /** Account, authority and hold changes among them, which are as the backup had them again. */
  undone: { count: number; entries: UndoneChange[] } | null;
  /** What a detected replacement found: another database, or this one without the entry last noted, or with another in its place. */
  finding?: 'other_database' | 'missing_entry' | 'different_entry';
  /** The copy of the replaced database the restore kept, by file name. */
  safetyCopy: string | null;
  /**
   * A restore under a VANTAGE_SECRET other than the one the backup was sealed under moves its keys to the current one:
   * whether the audit chain key was wrapped again, and how many stored secrets were sealed again. The next start puts
   * it in the trail as the key rotation it is, since that start finds nothing left to rotate.
   */
  rotated?: { chainKey: boolean; resealed: number } | null;
  audited: boolean;
}
/** The restores this database records, newest first, and whether its lineage is kept. */
export interface RestoreStatus { history: RestoreRecord[]; lineage: { kept: boolean; writtenAt: string | null }; usernames: Record<string, string> }
export interface RecoveryReport { backups: BackupStatus; restores: RestoreStatus }

/** A copy kept before an upgrade. `trail` says whether its audit trail verified when it was taken, where a start checked. */
export interface UpgradeCopy { file: string; bytes: number; sha256: string; trail?: { ok: boolean; reason?: string } }
/**
 * What a database holds: its name, its schema, its newest audit entry, how many rows it holds outside `meta`, and a
 * SHA-256 of every row of every table, `meta` included but for the upgrade history (which the failed start writes after
 * this is taken). A failed upgrade records it as the start left the database, so the next start can tell whether
 * anything at all was written to the database since: a row added, removed or changed, or a setting, by a restore, by
 * the previous build serving it, or by hand. Reading every row takes a while on a large database; it is done only when
 * an upgrade has failed, by that start and by the next.
 */
export interface DatabaseState { databaseId: string | null; schema: string | null; seq: number | null; hash: string | null; rows: number; contents?: string }
/** One schema upgrade, and whether it kept every table's rows, in the service and in each Unit Instance. */
export interface UpgradeRecord {
  id: string;
  at: string;
  kind: 'schema';
  /** The version of Vantage that ran it. */
  version: string;
  schema: { from: number; to: number };
  status: UpgradeStatus;
  ms: number;
  migrations: number[];
  failed?: UpgradeFailure;
  /** Tables whose service-wide count fell, or that are gone. */
  service: CountChange[];
  /** Unit Instances that hold fewer rows than before, and in which tables. */
  instances: Array<{ org_id: string; changes: CountChange[] }>;
  /** How many tables were counted. */
  checked: number;
  /** Written to the audit trail by the start that ran it (auditUpgrades). */
  audited: boolean;
  /** A Vantage Administrator looked at the losses and said so. */
  reviewed?: UpgradeReview | null;
  /** The copy of the database the start kept before it migrated, checked and with its SHA-256 (ADR-0041). Absent before it was kept. */
  copy?: UpgradeCopy | null;
  /** For a failed upgrade, the database as the start left it: the next start reuses `copy` only while it still is (ADR-0041). */
  left?: DatabaseState;
}

// Scheduled jobs (ADR-0054)

/** A scheduled job's state in this process. */
export interface JobState {
  name: string; label: string; everyMs: number; runs: number; failures: number; consecutiveFailures: number;
  running: boolean; skipped: number;
  lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; lastMs: number | null; registeredAt: string;
  /** What the last run that worked said it did. */
  lastSummary: string | null;
  /** Whether a Vantage Administrator may start it by hand (ADR-0054). */
  byHand: boolean;
}
/** A job's state with whether it is late and how it stands. */
export interface JobStatus extends JobState { overdue: boolean; status: HealthStatus }
/** One run of a job, as job_runs keeps it. */
export interface JobRun {
  id: string; job: string; byHand: boolean; actorId: string | null; startedAt: string; finishedAt: string; ms: number;
  ok: boolean; summary: string | null; error: string | null;
}
export interface SavedRun extends JobRun { byName: string | null }
export interface JobsReport { jobs: JobStatus[]; canRun: boolean; kept: { newest: number; exceptions: number; days: number } }
export interface JobRuns { runs: SavedRun[] }
/** What Run now answers: the run, or that it goes on past the wait. */
export type RunAnswer = { run: JobRun } | { running: true; startedAt: string };

// Operations, the Database page and each Unit Instance's operations

export interface OperationsReport { health: HealthReport; version: VersionStatus; schema: MigrationStatus; backups: BackupStatus; jobs: JobStatus[] }

/** One run of the database's upkeep. */
export interface UpkeepRecord {
  at: string;
  /** done: every step ran and found no damage. damaged: the integrity check found problems. failed: the run stopped. */
  outcome: 'done' | 'damaged' | 'failed';
  problems: number;
  messages: string[];
  /** The tables whose statistics had gone stale and were refreshed. */
  analyzed: string[];
  /** The write-ahead log: pages folded in on the thread, and whether the log was emptied. Null without a log, or on damage. */
  checkpoint: { folded: number; emptied: boolean } | null;
  skipped: string[];
  error: string | null;
  /** The last damage a run found, kept through runs that stop before they can check again, until one finds none. */
  damage: { at: string; problems: number; message: string } | null;
  ms: number;
}
/** The database's size (ADR-0042): every page, the pages in use, the free pages, and SQLite's page size. */
export interface DatabaseSize { bytes: number; usedBytes: number; freeBytes: number; pageSize: number }
/** A maintenance task the console may run: one of a fixed list. */
export interface MaintenanceTaskInfo { key: string; label: string; hint: string; needsMaintenance: boolean }
/** The Database page (ADR-0054): size and its graph, backups and drills, upkeep, tasks, schema and upgrades. */
export interface DatabaseReport {
  checks: HealthCheck[];
  size: DatabaseSize & { maxBytes: number };
  sizeTrend: Array<{ day: string; bytes: number | null }>;
  backups: BackupStatus;
  upkeep: { last: UpkeepRecord | null; due: boolean; running: boolean; everyHours: number; job: JobStatus | null; runs: SavedRun[] };
  maintenance: boolean;
  tasks: MaintenanceTaskInfo[];
  schema: MigrationStatus;
  upgrades: UpgradeRecord[];
  instanceNames: Record<string, string>;
  canRun: boolean;
  canReview: boolean;
}
/** How many Unit Instances stand in each health, upgrade and backup state. */
export interface OperationsSummary { instances: number; health: Record<string, number>; upgrade: Record<string, number>; backup: Record<string, number>; at: string }
export interface InstanceOperationsReport {
  service: { health: HealthReport; version: VersionStatus; schema: Pick<MigrationStatus, 'code' | 'database' | 'state'>; upgrades: UpgradeRecord[] };
  instances: InstanceOperations[];
  summary: OperationsSummary;
  canReview: boolean;
}

// Sign-in health

/** A CRL file as read from its DER: whose it is and the window it is good for, or why it could not be read. */
export interface CrlValidity { file: string; issuer: string | null; thisUpdate: string | null; nextUpdate: string | null; error: string | null }
export interface CrlStatus extends CrlValidity { status: HealthStatus }
export interface CaStatus { subject: string; validTo: string; status: HealthStatus }
/** Whether each way in can still let people in, and how sign-in has gone lately. Counts and dates only. */
export interface SignInHealth {
  checkedAt: string;
  status: HealthStatus;
  checks: HealthCheck[];
  methods: SignInMethods;
  cac: { mode: 'off' | 'direct' | 'proxy'; revocation: 'crl' | 'off' | 'gateway' | null; crls: CrlStatus[]; cas: CaStatus[]; lastSignIn: string | null; policyOids: number };
  oidc: { enabled: boolean; issuerHost: string | null; label: string | null; linkBy: 'email' | 'edipi' | 'none'; exclusive: boolean; lastSignIn: string | null };
  lockout: { attempts: number; minutes: number; lockedNow: number };
  coverage: { staff: number; staffWithoutSecondFactor: number; managers: number; managersPasswordOnly: number };
  last24h: { lockouts: number; cacRejected: number; oidcRejected: number; consoleRefused: number; stepUpRefused: number; signIns: Record<string, number> };
  sessions: { open: number; byMethod: Record<string, number> };
}
/** The identity provider reached the way a sign-in would. */
export interface ProviderCheck { ok: boolean; issuer?: string; authorizationHost?: string; keys?: number; error?: string; checkedAt: string }

// Feature flags

export type RuntimeFlagKey = 'selfRegistration' | 'selfServiceUnits' | 'attachmentsEnabled' | 'maradminsEnabled' | 'aiEnabled';
export interface RuntimeFlag {
  key: RuntimeFlagKey; label: string; hint: string; settings: string[]; on: boolean; blockedBy: string | null;
  reaches: { destination: string; mcen: McenTreatment } | null; changedAt: string | null; changedBy: string | null;
}
export interface EnvironmentFlag { key: string; label: string; on: boolean; value?: 'off' | 'dod' | 'custom'; settings: string[]; hint: string }
export interface InstanceFlagStatus { flags: Array<{ key: InstanceFlag; label: string; hint: string; serviceOn: boolean }>; withheld: WithheldFlag[] }
/** The platform-level switches (ADR-0011): those changed from the console, and those set when the service is deployed. */
export interface FeatureFlags { profile: DeploymentProfile; runtime: RuntimeFlag[]; selfServiceUnitLimit: number; environment: EnvironmentFlag[] }
export interface FlagReport extends FeatureFlags { instances: InstanceFlagStatus }
export interface WithheldFlags { withheld: WithheldFlag[] }

// Controlled maintenance (ADR-0011, ADR-0053)

/** A maintenance step from the platform trail. */
export interface MaintenanceStep { at: string; action: string; task: string | null; detail: string | null; actor: string | null }
export interface MaintenanceReport {
  maintenance: boolean;
  window: MaintenanceWindow | null;
  notice: string | null;
  overrun: boolean;
  maxHours: number;
  tasks: MaintenanceTaskInfo[];
  /** Maintenance planned ahead (ADR-0053), and how far ahead and how long it may be. */
  scheduled: ScheduledMaintenance[];
  scheduleLimits: { aheadDays: number; longestHours: number };
  history: MaintenanceStep[];
}
/** Maintenance planned ahead, as scheduling, moving or cancelling it answers. */
export interface ScheduledAnswer { scheduled: ScheduledMaintenance }
/** What a maintenance task found or did. */
export interface TaskResult { task: string; label: string; ok: boolean; summary: string; detail: string[]; ms: number; at: string }

// AI assistance and the MARADMIN feed

export interface AiModels { models: string[] }
/** A sync by hand: what it fetched, or that the feed is off. */
export type MaradminSync = ({ updated: number; inserted: number; fetchedAt: string } | { disabled: true } | { fresh: true; fetchedAt: string | null }) & { state: MaradminSyncState };

// Email

export interface EmailLogRow { to_address: string; kind: string; status: string; error: string | null; created_at: string }
/** A DNS record the sending domain needs, with the value to paste. */
export interface EmailRecord { id: string; type: string; host: string; fqdn: string; value: string; why: string }
export interface CheckedEmailRecord extends EmailRecord { status: 'ok' | 'missing' | 'different' | 'unknown'; found: string[] }
/** Whether this server reaches receivers on port 25, and what its address resolves to. */
export interface PathReport { checkedAt: string; open: boolean; ip: string | null; ptr: string | null; forwardConfirmed: boolean; server: string | null; error?: string }
export interface DnsHost { name: string | null; nameservers: string[] }
export interface EmailSetup {
  provider: string; from: string; domain: string; replyTo: string | null;
  records: EmailRecord[];
  path: PathReport | null;
  helo: string | null;
  queue: { waiting: number; oldest: string | null };
  /** VANTAGE_EMAIL_ALLOWED_DOMAINS as the server read it; null when it is not set and every domain is allowed. */
  allowedDomains: readonly string[] | null;
  /** True where mail leaves only through the enterprise relay (the MCEN profile): the start refuses direct and resend there. */
  relayOnly: boolean;
  recent: EmailLogRow[];
}
/** The setup with the published records read and the path checked. */
export interface EmailCheck extends Omit<EmailSetup, 'records' | 'path'> { records: CheckedEmailRecord[]; path: PathReport; dnsHost: DnsHost }
export interface EmailTest { ok: true; queued: boolean }

// The service at a glance

/** What GET /api/platform/overview answers. */
export interface PlatformOverview {
  version: string; schemaVersion: number; uptime: number; node: string;
  organizations: { active: number; suspended: number; archived: number; withoutOwner: number };
  users: number; inactiveUsers: number; lockedUsers: number; staff: number; units: number; sessions: number; mfaUsers: number; passkeyUsers: number;
  access: { pending: number; active: number };
  support: { open: number };
  database: { sizeBytes: number; freeBytes: number; maxBytes: number; status: HealthStatus };
  /** Who was written to is for those who run email; everyone else sees the provider only. */
  email: { provider: string; enabled: boolean; from: string; recent: EmailLogRow[] };
  maradmins: MaradminSyncState;
  runtime: RuntimeSettings;
  urls: { site: string; app: string; console: string; admin: string };
  rpId: string;
  timezone: string;
  audit: ChainCheck & { checkedAt: string };
  auditForwarding: AuditForwardingStatus;
  browserBackups: boolean;
  deployment: DeploymentPosture;
  health: { status: HealthStatus; checkedAt: string; attention: HealthCheck[] };
  build: string;
  backups: { state: BackupStatus['state']; last: { at: string; method: BackupRecord['method'] } | null; maxAgeHours: number };
}
/** A job as the home shows it: its state only; its last error is on Operations. */
export type HomeJob = Pick<JobStatus, 'name' | 'label' | 'everyMs' | 'running' | 'lastRunAt' | 'lastOkAt' | 'consecutiveFailures' | 'overdue' | 'status'>;
/** The Vantage Administrator console's home (ADR-0052). */
export interface PlatformHome { at: string; overview: PlatformOverview; instances: InstanceTile[]; jobs: HomeJob[]; waiting: WaitingItem[] }

// Unit Instances, as containers

/** A higher command groups Unit Instances in the administrator directory. It conveys no access. */
export interface OrgListing extends PublicOrg {
  counts: OrgCounts; owners: AccountRef[];
  higher_command_id: string | null; duty_station: boolean;
}
export interface PlatformOrgs { organizations: OrgListing[] }
/** A role holder as the Vantage Administrator console lists them: without the username. */
export type PlatformRoleHolder = Omit<OrgRoleHolder, 'username'>;
export interface PlatformOrg { organization: PublicOrg; counts: OrgCounts; roles: PlatformRoleHolder[]; access: AccessGrant[] }
export interface PlatformOrgRoles { roles: PlatformRoleHolder[] }
export interface OrgOwnerNamed { roles: OrgRoleHolder[] }

// Accounts, approvals and staff

/** An account as Vantage support sees it: who someone is and how they sign in, never what they keep. */
export interface PlatformAccount {
  id: string; username: string; email: string | null; first_name: string; last_name: string; active: number; totp_enabled: number;
  must_change_password: number; last_login_at: string | null;
  /** The CAC sign-in key, and when the person's own card last proved it (ADR-0009). */
  edipi: string | null; edipi_verified_at: string | null;
  locked_until: string | null; created_at: string; rank_abbr: string | null;
  passkeys: number; organizations: string | null; platform_roles: string | null;
}
export interface PlatformAccounts { accounts: PlatformAccount[] }
export interface TemporaryPassword { ok: true; password: string; sessionsRevoked: number }
export interface EdipiCorrected { ok: true; changed: boolean; sessionsRevoked: number }

/** A credential change to an account that holds authority, and the second staff member it waits on (ADR-0013). */
export type CredentialAction = 'temporary_password' | 'reset_mfa' | 'edipi';
export interface CredentialApproval {
  id: string; target_user_id: string; target_username: string; target_name: string; action: CredentialAction; edipi: string | null;
  reason: string; requested_by: string; requested_by_name: string; requested_at: string;
  status: 'pending' | 'approved' | 'denied' | 'used' | 'expired' | 'cancelled';
  decided_by: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null;
  used_at: string | null; expires_at: string;
}
export interface CredentialApprovals { approvals: CredentialApproval[]; hours: number }
export interface CredentialApprovalAnswer { approval: CredentialApproval }

export interface StaffRow {
  user_id: string; role: PlatformRole; granted_by: string | null; created_at: string; username: string; first_name: string; last_name: string;
  active: number; totp_enabled: number; last_login_at: string | null; passkeys: number; granted_by_name: string | null;
}
export interface PlatformStaff { staff: StaffRow[]; roles: Record<PlatformRole, RoleCatalogEntry<PlatformPermission>> }

/** GET /api/platform/me: the caller's platform roles and what they grant, with the catalogs the console names roles and permissions from. */
export interface PlatformMe {
  roles: PlatformRole[];
  permissions: PlatformPermission[];
  catalog: {
    roles: Record<PlatformRole, RoleCatalogEntry<PlatformPermission>>;
    permissions: ReadonlyArray<PermissionCatalogEntry<PlatformPermission>>;
    orgRoles: OrgCatalog['roles'];
    orgPermissions: OrgCatalog['permissions'];
  };
}

export interface PlatformAccess { grants: AccessGrant[]; defaults: { minutes: number; maxMinutes: number }; canRequest: boolean }

// Audit, integrity, separation of duties, usage

export type PlatformAuditPage = AuditPage<ChainCheck & { checkedAt: string }>;
/** Every case's sealed history checked: how many, which broke, and how many predate sealing. */
export interface CaseSealCheck { ok: boolean; checked: number; broken: Array<{ work_item_id: string; reason?: string }>; unsealed: number }
export interface Integrity { audit: ChainCheck; cases: CaseSealCheck; head: AuditHead | null; lastAnchor: (AuditAnchor & { by: string | null }) | null }
export interface Anchored { digest: string; cases: number; audit: AuditHead | null }
/** An anchor kept off the host, checked against the chain. */
export interface AnchorCheck { ok: boolean; entry: AnchorFinding; chain: ChainCheck; seq: number; entry_hash: string; head: AuditHead | null }

export interface SodPerson { id: string; username: string; name: string; active: boolean }
export interface SodInstance { orgId: string; orgName: string; roles: string[] }
/** Every account whose authority crosses a line the role model draws, for review (ADR-0013). */
export interface SeparationOfDuties {
  checkedAt: string;
  /** A Vantage staff role and a Unit Instance role: the platform's authority and a command's in one account. */
  platformAndInstance: Array<{ person: SodPerson; platformRoles: string[]; instances: SodInstance[] }>;
  /** In one Unit Instance, a Unit Instance role and a unit role that reads records, or the leadership of a unit. */
  instanceAndRecords: Array<{ person: SodPerson; orgId: string; orgName: string; instanceRoles: string[]; reading: Array<{ unitId: string; unitName: string; role: string }> }>;
  /** A Lead Unit Manager or Unit Manager role in more than one Unit Instance. */
  managersAcrossInstances: Array<{ person: SodPerson; instances: SodInstance[] }>;
  /** A unit whose recorded leader no longer belongs to it: the leadership confers nothing until somebody is named. */
  leadersNotMembers: Array<{ person: SodPerson; unitId: string; unitName: string; orgId: string | null; orgName: string | null }>;
  /** An account that has not signed in as its own, holding a role that reads records from the person who created or invited it. */
  unprovenReaders: Array<{ person: SodPerson; unitId: string | null; unitName: string | null; orgId: string | null; orgName: string | null; role: string; grantedBy: SodPerson }>;
}

export interface UsageBucket { key: string; events: number; people: number }
export interface UsageDistribution { count: number; median: number | null; p90: number | null; total: number }
/** How the product is used, in aggregate over a period: counts above a minimum cohort, never one person's row. */
export interface UsageReport {
  period: { from: string; to: string };
  events: number;
  coverage: Array<{ name: string; family: string; events: number; instrumented: boolean }>;
  adoption: { people: number; sessions: number; returning: number; activeDays: Array<{ day: string; people: number }>; surfaces: UsageBucket[]; surfacesWithheld: number };
  capture: {
    opened: number; completed: number; abandoned: number; completionRate: number | null;
    abandonmentStates: UsageBucket[]; abandonmentWithheld: number;
    withMeasure: number; withOutcome: number; aiAssisted: number;
    /** Three separate times. Never summed, never presented as one number. */
    times: { formOpen: UsageDistribution; activeEditorEstimate: UsageDistribution; confirmedWorkMinutes: UsageDistribution };
  };
  work: { claimed: number; released: number; actions: number; draftedRecords: number; resolved: number; confirmedWorkMinutes: UsageDistribution };
  imports: { uploaded: number; previewed: number; committed: number; abandoned: number; conversion: number | null; scanVerdicts: UsageBucket[]; abandonmentStates: UsageBucket[]; abandonmentWithheld: number; rowsInserted: number; rowsUnchanged: number; rowsRejected: number; damagedIdentifiers: number; reimports: number };
  editor: { sessions: number; saved: number; activeEditorEstimate: UsageDistribution; formOpen: UsageDistribution; characters: number };
  correspondence: { threads: number; imported: number; duplicates: number; blockedRemoteImages: number; blockedActiveContent: number; linked: number; states: UsageBucket[]; statesWithheld: number; daysToResponse: UsageDistribution };
  goalsAndReports: { goalsCreated: number; typedGoals: number; automaticGoals: number; goalInspections: number; revisions: number; staleRejections: number; exports: number; sourcesPerRevision: UsageDistribution };
  ai: { requested: number; answered: number; accepted: number; edited: number; failed: number; acceptanceRate: number | null; tokens: number; workflows: UsageBucket[]; workflowsWithheld: number; failureReasons: UsageBucket[]; latencyMs: UsageDistribution };
  reliability: { failedRequests: number; byRoute: UsageBucket[]; clientErrors: number; recovered: number; offlineQueued: number; offlineReplayed: number; offlineFailed: number };
  security: { stepUps: number; stepUpsGranted: number; authorizationDenied: number; deniedByRoute: UsageBucket[] };
  quality: { missingMeasures: UsageBucket[]; duplicatesSuspected: number };
}
export interface PlatformUsage { report: UsageReport; minimumCohort: number; catalogSize: number }

// Operational limits (ADR-0053)

/** One operational limit as the Limits page shows it (ADR-0053). */
export interface LimitRow {
  key: LimitKey; group: LimitGroup; label: string; hint: string; unit: LimitUnit; env: string; security: boolean; lowering: string | null;
  floor: number; ceiling: number; set: number | null; value: number; held: boolean; lastChange: SettingChange | null;
}
/** A request to change a security-relevant limit, which a second Vantage Administrator answers. */
export interface LimitApproval {
  id: string; setting: LimitKey; value: number | null; reason: string;
  requested_by: string; requested_by_name: string; requested_at: string;
  status: 'pending' | 'approved' | 'denied' | 'used' | 'expired' | 'cancelled';
  decided_by: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null;
  used_at: string | null; expires_at: string;
}
/** The Limits page: each limit, the requests to change one, and how many could answer them. */
export interface LimitsView { limits: LimitRow[]; approvals: LimitApproval[]; approvers: number; approvalHours: number }
/** A limit changed: whether it was, how many open sessions now end sooner, and the page again. */
export interface LimitChanged extends LimitsView { changed: boolean; sessions: number }
export interface LimitApprovalAnswer { approval: LimitApproval }

// Holds, guidance and the service archive

export interface PlatformHolds { holds: OrgHold[]; holdableTypes: readonly HoldableType[] }
export interface PlatformCaseGuidance { entries: GuidanceRecord[] }
export interface InstanceImported { ok: true; counts: Record<string, number>; note: string }
