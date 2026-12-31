import { Router, type NextFunction, type Request, type Response } from 'express';
import express from 'express';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { PLATFORM_ROLE_KEYS, PLATFORM_ROLES, PLATFORM_PERMISSION_LIST, ORG_ROLES, ORG_PERMISSION_LIST, UNIT_MANAGER_ROLES, type PlatformRole } from '../../shared/permissions.ts';
import { wrap, wrapOutsideTransaction, parse, clientIp, requestName } from '../lib/http.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { notify, notifyOrg, notifyStaff } from '../services/notifications.ts';
import { limitConsoleReads, requireAuth, requirePlatform, requireSudo } from '../auth/middleware.ts';
import { freshPlatformAuthority } from '../auth/fresh.ts';
import { anchorAuditChain, audit, auditHead, lastAuditAnchor, verifyAuditAnchor, type AuditAnchor } from '../services/audit.ts';
import { AUDIT_CSV_COLUMNS, activityFeed, assertAuditExportFits, auditActions, auditFilterLabel, auditQuery, auditRows, carriesActionList, drawAuditFile, type AuditTrail } from '../services/auditQuery.ts';
import { sendExport } from '../services/exportLane.ts';
import { SERVICE_ARCHIVE_MAX_MB } from '../../shared/dataTransfer.ts';
import { auditForwardingStatus } from '../services/auditSink.ts';
import { aiStatus, discoverModels, unlockAi } from '../services/ai.ts';
import { syncMaradmins, maradminSyncState } from '../services/maradmins.ts';
import { drawInstanceArchive, importInstance } from '../services/exports.ts';
import { SCHEMA_VERSION, backupDatabase } from '../db/index.ts';
import { databaseSize } from '../db/size.ts';
import { VERSION } from '../version.ts';
import { newId, now } from '../lib/ids.ts';
import { holdsName, namesOf } from '../lib/people.ts';
import { zonedDay } from '../lib/clock.ts';
import { checkRange, rangeFields } from '../lib/dateRange.ts';
import { todayOf } from '../lib/zone.ts';
import { testMessage } from '../services/mailMessages.ts';
import { checkRecords, dnsHostOf, domainOf, heloName, lastPath, probePath, requiredRecords } from '../services/directMail.ts';
import type { AppContext, SessionUser } from '../context.ts';
import { usageReport, MIN_COHORT } from '../services/usage.ts';
import { EVENTS } from '../services/telemetry.ts';
import { placeHold, releaseHold, serviceHolds, HOLDABLE_TYPES } from '../services/retention.ts';
import { buildInventory, inventoryMarkdown } from '../services/privacyInventory.ts';
import { separationOfDuties } from '../services/separationOfDuties.ts';
import { verifyAllCases, anchorCaseHeads } from '../services/caseSeal.ts';
import { sendSignInDetails, MAX_SIGN_IN_BATCH } from '../services/signInMail.ts';
import { invalidateUserSessions } from '../auth/sessions.ts';
import { clearFailures, unlockAccount } from '../auth/lockout.ts';
import { hashPassword } from '../lib/crypto.ts';
import { isEdipi } from '../services/personnel.ts';
import { endSupervisionsOf, withPersonnelNote } from '../services/personnelRecords.ts';
import { APPROVAL_HOURS, CREDENTIAL_ACTIONS, cancelApproval, decideApproval, listApprovals, requestApproval, useApproval, type UsedApproval } from '../services/credentialApprovals.ts';
import { assignManager, createOrganization, getOrg, listOrganizations, nameFirstOwner, orgCounts, orgRoleHolders, publicOrg, removeManager, setOrgStatus, updateOrganization } from '../services/organizations.ts';
import { endOpenAccess } from '../services/accessEnding.ts';
import { accessForPlatform, endAccess, requestAccess, ACCESS_DEFAULT_MINUTES, ACCESS_MAX_MINUTES } from '../services/access.ts';
import { platformRolesOf, staffWith } from '../authz/platform.ts';
import { seatedOrgRole } from '../authz/scope.ts';
import { deploymentPosture } from '../services/deployment.ts';
import { JOB_EXCEPTIONS_DAYS, JOB_EXCEPTIONS_KEPT, JOB_RUNS_KEPT, backupStatus, healthReport, jobRuns, jobStatus, migrationStatus, runJobByHand, versionStatus, type SavedRun } from '../services/operations.ts';
import { instanceTrend, serviceTrend, trendQuery } from '../services/dailyCounts.ts';
import { lastUpkeep, upkeepDue, upkeepRunning } from '../services/databaseUpkeep.ts';
import { MAINTENANCE_TASKS, endMaintenance, maintenanceState, runMaintenanceTask, startMaintenance } from '../services/maintenance.ts';
import { featureFlags } from '../services/featureFlags.ts';
import { latestChanges, settingHistory } from '../services/settingHistory.ts';
import { updateRuntime } from '../services/runtimeSettings.ts';
import { restorePlatformSetting } from '../services/settingRestore.ts';
import { discardDrafts, listDrafts, publishDrafts, putDraft, seenFrom } from '../services/settingDrafts.ts';
import { cancelLimitApproval, decideLimitApproval, limitsView, requestLimitApproval, setLimit } from '../services/limits.ts';
import { editAnnouncement, listAnnouncements, postAnnouncement, withdrawAnnouncement } from '../services/announcements.ts';
import { cancelScheduledMaintenance, rescheduleMaintenance, scheduleMaintenance } from '../services/maintenanceSchedule.ts';
import { isLimitKey, type LimitKey } from '../../shared/limits.ts';
import { ANNOUNCEMENTS_OPEN_MAX } from '../../shared/announcements.ts';
import { announcementEditSchema, announcementSchema, approvalNoteSchema, latestSettingsQuery, limitApprovalSchema, limitChangeSchema, optionalText, requiredText, scheduledMaintenanceEditSchema, scheduledMaintenanceSchema, settingHistoryQuery, text } from '../../shared/schemas.ts';
import { addEnterpriseGuidance, enterpriseGuidance, retireEnterpriseGuidance } from '../services/caseGuidance.ts';
import { guidanceInputSchema, retireSchema, type GuidanceInput } from '../../shared/caseGuidance.ts';
import { applyCatalog, browseCatalog, discardCatalog, listCourseSources, registerCourseSource, stageCatalog, withdrawCourseSource } from '../services/courseCatalog.ts';
import { applyCatalogSchema, browseCatalogQuery, courseSourceSchema, stageCatalogQuery, withdrawSourceSchema } from '../../shared/courseSchemas.ts';
import { MAX_CATALOG_BYTES, type CourseSources } from '../../shared/courses.ts';
import { instanceFlagStatus, isInstanceFlag, setInstanceFlag } from '../services/instanceFlags.ts';
import { instanceOperations, operationsSummary } from '../services/instanceOperations.ts';
import { instanceTiles, platformWaiting } from '../services/consoleHome.ts';
import { recentTrailCheck, restoreStatus, reviewUpgrade, verifyAuditTrail } from '../services/recovery.ts';
import { checkBackupOffThread, fileFaults } from '../services/backupCheck.ts';
import { listedUpgrades } from '../db/upgrades.ts';
import { signInHealth } from '../services/signInHealth.ts';
import { probeProvider } from '../auth/oidc.ts';
import { recordBackup } from '../services/backupLog.ts';
import type {
  AccessGrant, AccountUnlocked, AnnouncementAnswer, AnnouncementsResponse, LatestChanges, LegalHold, PublicOrg, SignInResults,
} from '../../shared/api/orgs.ts';
import type { Ok, SessionsRevoked } from '../../shared/api/common.ts';
import type { Inventory } from '../../shared/privacyInventory.ts';
import type {
  AiModels, AnchorCheck, Anchored, CredentialApprovalAnswer, CredentialApprovals, DatabaseReport, EdipiCorrected, EmailCheck, EmailLogRow, EmailSetup,
  EmailTest, FlagReport, InstanceImported, InstanceOperationsReport, Integrity, JobRuns, JobsReport, LimitApprovalAnswer, LimitChanged, LimitsView,
  MaintenanceReport, MaradminSync, OperationsReport, OrgOwnerNamed, PlatformAccess, PlatformAccount, PlatformAccounts, PlatformAuditPage,
  PlatformCaseGuidance, PlatformHolds, PlatformHome, PlatformMe, PlatformOrg, PlatformOrgRoles, PlatformOrgs, PlatformOverview, PlatformStaff, PlatformUsage,
  ProviderCheck, RecoveryReport, RunAnswer, ScheduledAnswer, SeparationOfDuties, SignInHealth, StaffRow, TaskResult, TemporaryPassword, UpgradeRecord,
  WithheldFlags,
} from '../../shared/api/platform.ts';
import type { AiOperatorStatus } from '../../shared/api/misc.ts';
import type { GuidanceRecord } from '../../shared/caseGuidance.ts';
import type { RuntimeSettings, SettingDraft, SettingDrafts, SettingRestored, SettingsPublished } from '../../shared/settings.ts';
import type { ActivityFeed, InstanceDay, ServiceDay, Trend } from '../../shared/trends.ts';
import { revokeTokens } from '../auth/tokens.ts';
import { uploadNameFromHeader } from '../services/attachments.ts';
import { addDemoPeople, createDemoInstance, demoActivity, endDemoAccess, freshDemoCopy, listDemoInstances } from '../services/demoInstances.ts';
import { DEMO_MAX_DAYS, DEMO_MAX_PEOPLE, type DemoActivity, type DemoInstance, type DemoInstances, type DemoPeopleAdded } from '../../shared/demoInstances.ts';
import { removeMark, serviceBrand, uploadMark, uploadedBytes } from '../services/branding.ts';
import { MARK_MAX_BYTES } from '../../shared/branding.ts';
import type { BrandResponse } from '../../shared/api/orgs.ts';

/**
 * The Vantage Administrator console's API (ADR-0006, ADR-0010): the service, for Vantage staff. Unit Instances appear
 * here as containers (names, counts, Lead Unit Managers, status), never as their contents. Seeing inside one takes that organization's
 * approval, through an access request.
 */
export const platformRouter = Router();
platformRouter.use(requireAuth, limitConsoleReads, (req, _res, next) => next(req.user.platform.length ? undefined : forbidden('The Vantage Administrator console is for Vantage staff.', 'not_staff')), requireSudo);

const ip = (req: Request) => clientIp(req);

platformRouter.get('/me', wrap((req, res) => res.json({
  roles: req.user.platform,
  permissions: req.user.platformPermissions,
  catalog: { roles: PLATFORM_ROLES, permissions: PLATFORM_PERMISSION_LIST, orgRoles: ORG_ROLES, orgPermissions: ORG_PERMISSION_LIST },
} satisfies PlatformMe)));

/** The service at a glance, as the Overview and the console home read it. */
function overviewOf(req: Request): PlatformOverview {
  const { db } = req.ctx;
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  // The chain's state as the trail's first page shows it: one verification a minute, not one per visit.
  const chain = recentTrailCheck(req.ctx);
  const health = healthReport(req.ctx, Date.now(), { chain });
  // The size the health check and every refusal measure (ADR-0042), with the check's verdict, so the page shows one size.
  const size = databaseSize(db);
  const sizeStatus = health.checks.find((c) => c.id === 'database')?.status ?? 'ok';
  return {
    version: VERSION, schemaVersion: SCHEMA_VERSION, uptime: Math.round(process.uptime()), node: process.version,
    organizations: {
      active: count("SELECT COUNT(*) AS n FROM organizations WHERE status = 'active'"),
      suspended: count("SELECT COUNT(*) AS n FROM organizations WHERE status = 'suspended'"),
      archived: count("SELECT COUNT(*) AS n FROM organizations WHERE status = 'archived'"),
      withoutOwner: count(`SELECT COUNT(*) AS n FROM organizations o WHERE o.status = 'active' AND NOT EXISTS (SELECT 1 FROM org_roles r JOIN users u ON u.id = r.user_id WHERE r.org_id = o.id AND r.role = 'owner' AND u.active = 1 AND ${seatedOrgRole('r')})`),
    },
    users: count('SELECT COUNT(*) AS n FROM users WHERE active = 1'), inactiveUsers: count('SELECT COUNT(*) AS n FROM users WHERE active = 0'),
    lockedUsers: (db.prepare('SELECT COUNT(*) AS n FROM users WHERE locked_until > ?').get(now()) as { n: number }).n,
    staff: count('SELECT COUNT(DISTINCT p.user_id) AS n FROM platform_roles p JOIN users u ON u.id = p.user_id WHERE u.active = 1'),
    units: count('SELECT COUNT(*) AS n FROM units WHERE active = 1'),
    sessions: count('SELECT COUNT(*) AS n FROM sessions'),
    mfaUsers: count('SELECT COUNT(*) AS n FROM users WHERE totp_enabled = 1 AND active = 1'), passkeyUsers: count('SELECT COUNT(DISTINCT user_id) AS n FROM passkeys'),
    access: {
      pending: count("SELECT COUNT(*) AS n FROM access_grants WHERE status = 'pending'"),
      active: (db.prepare("SELECT COUNT(*) AS n FROM access_grants WHERE status = 'active' AND expires_at > ?").get(now()) as { n: number }).n,
    },
    support: { open: count("SELECT COUNT(*) AS n FROM support_tickets WHERE state NOT IN ('resolved', 'closed') AND unit_id IS NULL AND deleted_at IS NULL") },
    database: { sizeBytes: size.bytes, freeBytes: size.freeBytes, maxBytes: req.ctx.config.limits.maxDatabaseBytes, status: sizeStatus },
    // Who was written to is for those who run email; everyone else sees the provider only.
    email: { provider: req.ctx.mailer.provider, enabled: req.ctx.mailer.enabled, from: req.ctx.config.email.from, recent: req.user.platformPermissions.includes('platform.email') ? db.prepare('SELECT to_address, kind, status, error, created_at FROM email_log ORDER BY created_at DESC LIMIT 10').all() as EmailLogRow[] : [] },
    maradmins: maradminSyncState(req.ctx),
    runtime: req.ctx.runtime,
    urls: req.ctx.config.urls, rpId: req.ctx.config.rpId, timezone: req.ctx.config.timezone,
    audit: chain,
    auditForwarding: auditForwardingStatus(req.ctx),
    browserBackups: req.ctx.config.security.browserBackups,
    deployment: deploymentPosture(req.ctx),
    health: { status: health.status, checkedAt: health.checkedAt, attention: health.checks.filter((c) => c.status === 'warn' || c.status === 'fail') },
    build: versionStatus(req.ctx).build,
    // How fresh the last backup is, for Backup and restore; who took it is on Operations, for those who may see it.
    backups: (({ state, last, maxAgeHours }) => ({ state, last: last && { at: last.at, method: last.method }, maxAgeHours }))(backupStatus(req.ctx)),
  };
}

platformRouter.get('/overview', requirePlatform('platform.view'), wrap((req, res) => { res.json(overviewOf(req)); }));

// The console home (ADR-0052): the overview, each Unit Instance as a tile, the scheduled jobs' state and what waits on
// the reader. Read again every half minute as a background read, so it never keeps an idle session alive.
platformRouter.get('/home', requirePlatform('platform.view'), wrap((req, res) => {
  const at = Date.now();
  const overview = overviewOf(req);
  const instances = instanceTiles(req.ctx, { at, service: overview.health.status });
  // Each job's state only; its last error is on Operations.
  const jobs = jobStatus(req.ctx).map(({ name, label, everyMs, running, lastRunAt, lastOkAt, consecutiveFailures, overdue, status }) => ({ name, label, everyMs, running, lastRunAt, lastOkAt, consecutiveFailures, overdue, status }));
  res.json({ at: new Date(at).toISOString(), overview, instances, jobs, waiting: platformWaiting(req.ctx, req.user, instances, at) } satisfies PlatformHome);
}));

// Operations: the service's health, build, schema, backups and scheduled jobs (ADR-0011)

/** A text with every absolute path on the host cut to its file name, for viewers from whom the host's layout is withheld. */
const withoutHostPaths = (text: string) =>
  text.replace(/(^|[\s('"`=:])(\/[^\s'"`()]+)/g, (_, before: string, path: string) => `${before}${path.split('/').filter(Boolean).at(-1) ?? ''}`);

/** Who did what on the host, and the host's paths, are for the staff who hold the backups or read the audit trail. */
const namedViewer = (req: Request) => req.user.platformPermissions.includes('platform.data') || req.user.platformPermissions.includes('platform.audit');

/** The backups and drills as a viewer may read them: Operations and the Database page show the same. */
function backupsFor(req: Request) {
  const backups = backupStatus(req.ctx);
  const named = namedViewer(req);
  const anonymous = <T extends { by: string | null }>(b: T): T => (named ? b : { ...b, by: null });
  // Who ran a drill, as whom on the host, and the name a refused dry run gave are for the same staff. A failure's text
  // can name paths on the host, a home directory among them: other viewers see each by its file name.
  return { ...backups, last: backups.last && anonymous(backups.last), history: backups.history.map(anonymous), drills: backups.drills.map((d) => (named ? d : { ...d, by: null, hostUser: null, failure: d.refused === 'authorization' ? 'The person named as authorizing it is not an active Lead Vantage Administrator.' : d.failure && withoutHostPaths(d.failure) })) };
}

platformRouter.get('/operations', requirePlatform('platform.view'), wrap((req, res) => {
  const ctx = req.ctx;
  res.json({
    health: healthReport(ctx),
    version: versionStatus(ctx),
    schema: migrationStatus(ctx),
    backups: backupsFor(req),
    jobs: jobStatus(ctx),
  } satisfies OperationsReport);
}));

// Scheduled jobs (ADR-0054): each job's state in this process, the runs every process saved, and a run started by hand.

/** A saved run as a viewer may read it: who started it by hand, and the paths an error names, as for a drill. */
const runFor = (named: boolean) => (r: SavedRun): SavedRun => (named ? r : { ...r, actorId: null, byName: null, error: r.error && withoutHostPaths(r.error) });

platformRouter.get('/jobs', requirePlatform('platform.view'), wrap((req, res) => {
  const named = namedViewer(req);
  res.json({
    jobs: jobStatus(req.ctx).map((j) => (named ? j : { ...j, lastError: j.lastError && withoutHostPaths(j.lastError) })),
    canRun: req.user.platformPermissions.includes('platform.maintenance'),
    kept: { newest: JOB_RUNS_KEPT, exceptions: JOB_EXCEPTIONS_KEPT, days: JOB_EXCEPTIONS_DAYS },
  } satisfies JobsReport);
}));

platformRouter.get('/jobs/:name/runs', requirePlatform('platform.view'), wrap((req, res) => {
  res.json({ runs: jobRuns(req.ctx, String(req.params.name).slice(0, 64)).map(runFor(namedViewer(req))) } satisfies JobRuns);
}));

/** Runs a job now, in this process: its answer is the run, or 202 while it goes on past ten seconds. */
platformRouter.post('/jobs/:name/run', requirePlatform('platform.maintenance'), wrap(async (req, res) => {
  const result = await runJobByHand(req.ctx, req.user, String(req.params.name).slice(0, 64), ip(req));
  if ('run' in result) res.json(result satisfies RunAnswer);
  else res.status(202).json(result satisfies RunAnswer);
}));

// Trends (ADR-0054): the service's counts day by day, and each Unit Instance's. Counts and dates only.

platformRouter.get('/trends', requirePlatform('platform.view'), wrap((req, res) => {
  res.json(serviceTrend(req.ctx, parse(trendQuery, req.query).days) satisfies Trend<ServiceDay>);
}));

platformRouter.get('/orgs/:orgId/trends', requirePlatform('platform.view'), wrap((req, res) => {
  const org = getOrg(req.ctx, String(req.params.orgId));
  if (!org) throw notFound('No such Unit Instance.');
  res.json(instanceTrend(req.ctx, org.id, parse(trendQuery, req.query).days) satisfies Trend<InstanceDay>);
}));

/**
 * The Database page (ADR-0054): the database's size and its graph, its backups and drills, its upkeep, the allowlisted
 * tasks, its schema and its upgrades, from the four pages that showed them. Nothing here restores, imports, downloads or
 * takes SQL: a restore is run on the host (ADR-0014), and each task is one of a fixed list.
 */
const DATABASE_CHECKS = new Set(['database', 'disk', 'upkeep', 'backup', 'schema', 'upgrade']);
platformRouter.get('/database', requirePlatform('platform.view'), wrap((req, res) => {
  const ctx = req.ctx;
  const named = namedViewer(req);
  const may = req.user.platformPermissions.includes('platform.maintenance');
  const upgrades = listedUpgrades(ctx.db);
  const ids = [...new Set(upgrades.flatMap((u) => u.instances.map((i) => i.org_id)))];
  const names = ids.length ? ctx.db.prepare(`SELECT id, name FROM organizations WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids) as Array<{ id: string; name: string }> : [];
  const upkeepJob = jobStatus(ctx).find((j) => j.name === 'database_upkeep') ?? null;
  res.json({
    checks: healthReport(ctx).checks.filter((c) => DATABASE_CHECKS.has(c.id)),
    size: { ...databaseSize(ctx.db), maxBytes: ctx.config.limits.maxDatabaseBytes },
    sizeTrend: serviceTrend(ctx, 90).days.map((d) => ({ day: d.day, bytes: d.databaseBytes })),
    backups: backupsFor(req),
    upkeep: {
      last: lastUpkeep(ctx), due: upkeepDue(ctx), running: upkeepRunning(ctx) || Boolean(upkeepJob?.running),
      everyHours: ctx.config.operations.upkeepHours, job: upkeepJob && (named ? upkeepJob : { ...upkeepJob, lastError: upkeepJob.lastError && withoutHostPaths(upkeepJob.lastError) }),
      runs: jobRuns(ctx, 'database_upkeep', 10).map(runFor(named)),
    },
    maintenance: ctx.runtime.maintenance,
    tasks: Object.entries(MAINTENANCE_TASKS).map(([key, t]) => ({ key, label: t.label, hint: t.hint, needsMaintenance: t.needsMaintenance })),
    schema: migrationStatus(ctx),
    upgrades,
    instanceNames: Object.fromEntries(names.map((n) => [n.id, n.name])),
    canRun: may,
    canReview: may,
  } satisfies DatabaseReport);
}));

// Each Unit Instance's operations: version, schema, upgrades, health, backups, restores and withheld features (ADR-0014)

platformRouter.get('/instances/operations', requirePlatform('platform.view'), wrap((req, res) => {
  const ctx = req.ctx;
  const health = healthReport(ctx);
  // Who authorized a restore is for those who hold the backups or read the audit trail, as for who took a backup.
  const named = req.user.platformPermissions.includes('platform.data') || req.user.platformPermissions.includes('platform.audit');
  const instances = instanceOperations(ctx, { service: health.status }).map((i) => (named || !i.restore.last ? i : { ...i, restore: { last: { ...i.restore.last, by: null } } }));
  const { code, database, state } = migrationStatus(ctx);
  res.json({
    service: { health, version: versionStatus(ctx), schema: { code, database, state }, upgrades: listedUpgrades(ctx.db) },
    instances,
    summary: operationsSummary(instances),
    canReview: req.user.platformPermissions.includes('platform.maintenance'),
  } satisfies InstanceOperationsReport);
}));

/** A Vantage Administrator says an upgrade that failed or lost rows was looked at, and what was found. */
platformRouter.post('/upgrades/:id/review', requirePlatform('platform.maintenance'), wrap((req, res) => {
  const { note } = parse(z.object({ note: z.string().trim().min(10, 'Say what you found, in at least ten characters.').max(500) }), req.body ?? {});
  res.json(reviewUpgrade(req.ctx, req.user, String(req.params.id), note, ip(req)) satisfies UpgradeRecord);
}));

platformRouter.get('/sign-in-health', requirePlatform('platform.view'), wrap((req, res) => res.json(signInHealth(req.ctx) satisfies SignInHealth)));

// It reaches out to the provider and refreshes the discovery the sign-in uses, so it is for the staff who configure the service.
platformRouter.post('/sign-in-health/oidc-check', requirePlatform('platform.settings'), wrap(async (req, res) => {
  const ctx = req.ctx;
  if (!ctx.config.oidc.enabled) throw badRequest('Organization sign-in is not configured here.', { code: 'oidc_off' });
  let result: { ok: boolean; issuer?: string; authorizationHost?: string; keys?: number; error?: string };
  try { result = { ok: true, ...(await probeProvider(ctx)) }; } catch (error) { result = { ok: false, error: String((error as Error).message).slice(0, 300) }; }
  audit(ctx, { actor_id: req.user.id, action: 'oidc_checked', entity: 'platform', detail: result.ok ? `reached; ${result.keys} signing keys` : `failed: ${result.error}`, ip: ip(req) });
  res.json({ ...result, checkedAt: now() } satisfies ProviderCheck);
}));

// Official policy and official system guidance the case diagnoser cites for every Unit Instance (ADR-0022). Each entry is
// cited, never edited, and retired with a reason; a Unit Instance's own SOPs are its Unit Managers' to keep.
platformRouter.get('/case-guidance', requirePlatform('platform.view'), wrap((req, res) => res.json({ entries: enterpriseGuidance(req.ctx) } satisfies PlatformCaseGuidance)));
platformRouter.post('/case-guidance', requirePlatform('platform.settings'), wrap((req, res) => {
  res.status(201).json(addEnterpriseGuidance(req.ctx, req.user, parse(guidanceInputSchema, req.body) as GuidanceInput, ip(req)) satisfies GuidanceRecord);
}));
platformRouter.post('/case-guidance/:id/retire', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(retireEnterpriseGuidance(req.ctx, req.user, String(req.params.id), parse(retireSchema, req.body).reason, ip(req)) satisfies GuidanceRecord);
}));

// Approved course sources and their catalogs (ADR-0029): what a course code on a training is verified against.
// Registering a source names the authorization that approves it; a catalog file is staged, looked at, then applied.
platformRouter.get('/course-sources', requirePlatform('platform.view'), wrap((req, res) => res.json({ sources: listCourseSources(req.ctx) } satisfies CourseSources)));
platformRouter.post('/course-sources', requirePlatform('platform.settings'), wrap((req, res) => {
  res.status(201).json(registerCourseSource(req.ctx, req.user, parse(courseSourceSchema, req.body), ip(req)));
}));
platformRouter.post('/course-sources/:id/withdraw', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(withdrawCourseSource(req.ctx, req.user, String(req.params.id), parse(withdrawSourceSchema, req.body).reason, ip(req)));
}));
// The file is read only once the caller is known to hold the permission: the body parser comes after the check.
platformRouter.post('/course-sources/:id/import', requirePlatform('platform.settings'), express.raw({ type: () => true, limit: MAX_CATALOG_BYTES }), wrap(async (req, res) => {
  const { as_of } = parse(stageCatalogQuery, req.query);
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const filename = uploadNameFromHeader(req.get('x-filename'), 'catalog');
  res.status(201).json(await stageCatalog(req.ctx, req.user, String(req.params.id), { buffer, filename, contentType: String(req.get('content-type') || ''), as_of, sessionId: req.sessionId }, ip(req)));
}));
platformRouter.post('/course-sources/:id/loads/:loadId/apply', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(applyCatalog(req.ctx, req.user, String(req.params.id), String(req.params.loadId), parse(applyCatalogSchema, req.body).file_sha256, ip(req)));
}));
platformRouter.post('/course-sources/:id/loads/:loadId/discard', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(discardCatalog(req.ctx, req.user, String(req.params.id), String(req.params.loadId), ip(req)));
}));
platformRouter.get('/course-sources/:id/loads/:loadId/entries', requirePlatform('platform.view'), wrap((req, res) => {
  res.json(browseCatalog(req.ctx, String(req.params.id), String(req.params.loadId), parse(browseCatalogQuery, req.query)));
}));

platformRouter.get('/flags', requirePlatform('platform.view'), wrap((req, res) => res.json({ ...featureFlags(req.ctx), instances: instanceFlagStatus(req.ctx) } satisfies FlagReport)));

/** Turns a feature off for one Unit Instance, with a reason, or gives it the service's setting back (ADR-0014). */
platformRouter.put('/orgs/:orgId/features/:flag', requirePlatform('platform.settings'), wrap((req, res) => {
  const flag = String(req.params.flag);
  if (!isInstanceFlag(flag)) throw notFound('No such feature.');
  const body = parse(z.object({ withheld: z.boolean(), reason: text(500).nullish() }), req.body ?? {});
  res.json({ withheld: setInstanceFlag(req.ctx, req.user, String(req.params.orgId), flag, { withheld: body.withheld, reason: body.reason ?? null }, ip(req)) } satisfies WithheldFlags);
}));

// Platform settings (server/services/runtimeSettings.ts: the same checks whether typed here or put back from history)

platformRouter.put('/runtime', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(updateRuntime(req.ctx, req.user, req.body, ip(req)) satisfies RuntimeSettings);
}));

// Branding (ADR-0078): the palette, density and text size are settings (PUT /runtime); the mark is an image, read only
// once the caller is known to hold the permission, then checked, scanned and kept.
platformRouter.get('/brand', requirePlatform('platform.view'), wrap((req, res) => res.json({ brand: serviceBrand(req.ctx) } satisfies BrandResponse)));
platformRouter.put('/brand/mark', requirePlatform('platform.settings'), express.raw({ type: () => true, limit: MARK_MAX_BYTES + 1024 }), wrap(async (req, res) => {
  const image = uploadedBytes(req.body);
  res.json({ brand: await uploadMark(req.ctx, req.user, req.sessionId, { scope: 'platform' }, image, ip(req)) } satisfies BrandResponse);
}));
platformRouter.delete('/brand/mark', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json({ brand: removeMark(req.ctx, req.user, { scope: 'platform' }, ip(req)) } satisfies BrandResponse);
}));

// Controlled maintenance (ADR-0011)

platformRouter.get('/maintenance', requirePlatform('platform.view'), wrap((req, res) => res.json(maintenanceState(req.ctx) satisfies MaintenanceReport)));

const maintenanceBody = z.object({
  enabled: z.boolean(),
  reason: text(300).optional(),
  message: text(240).nullish(),
  until: z.string().max(40).nullish(),
  note: text(300).nullish(),
});
platformRouter.post('/maintenance', requirePlatform('platform.maintenance'), wrap((req, res) => {
  const body = parse(maintenanceBody, req.body);
  if (body.enabled) {
    if (!body.reason?.trim()) throw badRequest('Say why the service is closing. It goes in the audit trail.', { fieldErrors: { reason: 'Required.' } });
    startMaintenance(req.ctx, req.user, { reason: body.reason, message: body.message, until: body.until }, ip(req));
  } else endMaintenance(req.ctx, req.user, body.note ?? null, ip(req));
  res.json({ ...maintenanceState(req.ctx) } satisfies MaintenanceReport);
}));

// A task may VACUUM or checkpoint, neither of which runs inside a transaction.
platformRouter.post('/maintenance/tasks/:task', requirePlatform('platform.maintenance'), wrapOutsideTransaction((req, res) => {
  res.json(runMaintenanceTask(req.ctx, req.user, String(req.params.task), ip(req)) satisfies TaskResult);
}));

// Maintenance planned ahead (ADR-0053): everyone is told before it, and the service closes on its own at the start.
platformRouter.post('/maintenance/schedule', requirePlatform('platform.maintenance'), wrap((req, res) => {
  res.status(201).json({ scheduled: scheduleMaintenance(req.ctx, req.user, parse(scheduledMaintenanceSchema, req.body), ip(req)) } satisfies ScheduledAnswer);
}));
platformRouter.patch('/maintenance/schedule/:id', requirePlatform('platform.maintenance'), wrap((req, res) => {
  res.json({ scheduled: rescheduleMaintenance(req.ctx, req.user, String(req.params.id), parse(scheduledMaintenanceEditSchema, req.body ?? {}), ip(req)) } satisfies ScheduledAnswer);
}));
platformRouter.post('/maintenance/schedule/:id/cancel', requirePlatform('platform.maintenance'), wrap((req, res) => {
  const { note } = parse(approvalNoteSchema, req.body ?? {});
  res.json({ scheduled: cancelScheduledMaintenance(req.ctx, req.user, String(req.params.id), note ?? null, ip(req)) } satisfies ScheduledAnswer);
}));

// Each setting's history (ADR-0053): who changed it, when, and what it held before and after, read by every member of
// Vantage staff as "last changed by" is.
platformRouter.get('/settings/history', requirePlatform('platform.view'), wrap((req, res) => {
  const q = parse(settingHistoryQuery, req.query);
  res.json(settingHistory(req.ctx, 'platform', null, { setting: q.setting, prefix: q.prefix, itemId: q.item, before: q.before }));
}));
platformRouter.get('/settings/latest', requirePlatform('platform.view'), wrap((req, res) => {
  const { settings } = parse(latestSettingsQuery, req.query);
  res.json({ latest: latestChanges(req.ctx, 'platform', null, settings.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 40)) } satisfies LatestChanges);
}));
// A setting put back to what it held before one change in its history (ADR-0074), through the same checks as a typed
// value. A security control is asked for with a second Vantage Administrator's approval instead, never put back alone.
platformRouter.post('/settings/restore', requirePlatform('platform.settings'), wrap((req, res) => {
  const { change_id } = parse(z.object({ change_id: z.number().int().positive() }), req.body);
  res.json(restorePlatformSetting(req.ctx, req.user, change_id, (p) => (req.user.platformPermissions as readonly string[]).includes(p), ip(req)) satisfies SettingRestored);
}));
// Drafts (ADR-0075): the service's settings changed together when a Vantage Administrator publishes them. Every member
// of Vantage staff reads them; a security control is never drafted, it is asked for with a second approval.
const staffHolds = (req: Request) => (p: string) => (req.user.platformPermissions as readonly string[]).includes(p);
platformRouter.get('/settings/drafts', requirePlatform('platform.view'), wrap((req, res) => {
  res.json(listDrafts(req.ctx, 'platform', null, staffHolds(req)) satisfies SettingDrafts);
}));
platformRouter.put('/settings/drafts/:setting', requirePlatform('platform.settings'), wrap((req, res) => {
  const { value } = parse(z.object({ value: z.unknown() }), req.body ?? {});
  res.json(putDraft(req.ctx, req.user, 'platform', null, String(req.params.setting), value, staffHolds(req), ip(req)) satisfies SettingDraft);
}));
platformRouter.delete('/settings/drafts/:setting', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(discardDrafts(req.ctx, req.user, 'platform', null, String(req.params.setting), staffHolds(req), ip(req), seenFrom(req.query.seen)));
}));
platformRouter.delete('/settings/drafts', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(discardDrafts(req.ctx, req.user, 'platform', null, null, staffHolds(req), ip(req), seenFrom(req.query.seen)));
}));
platformRouter.post('/settings/drafts/publish', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json(publishDrafts(req.ctx, req.user, 'platform', null, staffHolds(req), ip(req), seenFrom((req.body as { seen?: unknown } | undefined)?.seen)) satisfies SettingsPublished);
}));

// Operational limits (ADR-0053): lowered here, never past the deployment's value; the security-relevant ones with a
// second Vantage Administrator's approval.
const limitKeyOf = (req: Request): LimitKey => {
  const key = String(req.params.key);
  if (!isLimitKey(key)) throw notFound('No such limit.');
  return key;
};
platformRouter.get('/limits', requirePlatform('platform.view'), wrap((req, res) => {
  const view = limitsView(req.ctx, req.user);
  // Why somebody asked is for those who may answer or ask.
  res.json(req.user.platformPermissions.includes('platform.settings') ? view : { ...view, approvals: [] } satisfies LimitsView);
}));
platformRouter.put('/limits/:key', requirePlatform('platform.settings'), wrap((req, res) => {
  const key = limitKeyOf(req);
  const body = parse(limitChangeSchema, req.body);
  const result = setLimit(req.ctx, req.user, key, body.value, body.approvalId, ip(req));
  res.json({ ...result, ...limitsView(req.ctx, req.user) } satisfies LimitChanged);
}));
platformRouter.post('/limits/:key/approvals', requirePlatform('platform.settings'), wrap((req, res) => {
  const key = limitKeyOf(req);
  const body = parse(limitApprovalSchema, req.body);
  res.status(201).json({ approval: requestLimitApproval(req.ctx, req.user, key, { value: body.value, reason: body.reason }, ip(req)) } satisfies LimitApprovalAnswer);
}));
platformRouter.post('/limit-approvals/:id/approve', requirePlatform('platform.settings'), wrap((req, res) => {
  const { note } = parse(approvalNoteSchema, req.body ?? {});
  res.json({ approval: decideLimitApproval(req.ctx, req.user, String(req.params.id), true, note ?? null, ip(req)) } satisfies LimitApprovalAnswer);
}));
platformRouter.post('/limit-approvals/:id/deny', requirePlatform('platform.settings'), wrap((req, res) => {
  const { note } = parse(approvalNoteSchema, req.body ?? {});
  res.json({ approval: decideLimitApproval(req.ctx, req.user, String(req.params.id), false, note ?? null, ip(req)) } satisfies LimitApprovalAnswer);
}));
platformRouter.post('/limit-approvals/:id/cancel', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json({ approval: cancelLimitApproval(req.ctx, req.user, String(req.params.id), ip(req)) } satisfies LimitApprovalAnswer);
}));

// The service's announcements (ADR-0053): in the app, both consoles and on the sign-in page, from a start to an end.
platformRouter.get('/announcements', requirePlatform('platform.view'), wrap((req, res) => {
  res.json({ announcements: listAnnouncements(req.ctx, null), most: ANNOUNCEMENTS_OPEN_MAX.platform } satisfies AnnouncementsResponse);
}));
platformRouter.post('/announcements', requirePlatform('platform.settings'), wrap((req, res) => {
  res.status(201).json({ announcement: postAnnouncement(req.ctx, req.user, null, parse(announcementSchema, req.body), ip(req), requestName(req)) } satisfies AnnouncementAnswer);
}));
platformRouter.patch('/announcements/:id', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json({ announcement: editAnnouncement(req.ctx, req.user, null, String(req.params.id), parse(announcementEditSchema, req.body ?? {}), ip(req)) } satisfies AnnouncementAnswer);
}));
platformRouter.post('/announcements/:id/withdraw', requirePlatform('platform.settings'), wrap((req, res) => {
  res.json({ announcement: withdrawAnnouncement(req.ctx, req.user, null, String(req.params.id), ip(req)) } satisfies AnnouncementAnswer);
}));

platformRouter.get('/ai', requirePlatform('platform.ai'), wrap((req, res) => res.json(aiStatus(req.ctx, { operator: true, userId: req.user.id }) satisfies AiOperatorStatus)));
platformRouter.post('/ai/discover', requirePlatform('platform.ai'), wrap(async (req, res) => res.json({ models: await discoverModels(req.ctx) } satisfies AiModels)));
// The lock is held in memory alone, so the entry is committed by itself first: an unlock that could not be kept on the
// trail is not in force.
platformRouter.post('/ai/unlock', requirePlatform('platform.ai'), wrapOutsideTransaction((req, res) => { audit(req.ctx, { actor_id: req.user.id, action: 'ai_unlocked', entity: 'platform', ip: ip(req) }); unlockAi(); res.json(aiStatus(req.ctx, { operator: true }) satisfies AiOperatorStatus); }));

platformRouter.post('/maradmins/sync', requirePlatform('platform.settings'), wrap(async (req, res) => {
  const result = await syncMaradmins(req.ctx, { force: true });
  audit(req.ctx, { actor_id: req.user.id, action: 'sync_maradmins', entity: 'platform', detail: JSON.stringify(result), ip: ip(req) });
  res.json({ ...result, state: maradminSyncState(req.ctx) } satisfies MaradminSync);
}));

// Email

function emailSetup(ctx: AppContext): EmailSetup {
  const direct = ctx.mailer.provider === 'direct';
  const queue = ctx.db.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM email_queue').get() as { n: number; oldest: string | null };
  return {
    provider: ctx.mailer.provider, from: ctx.config.email.from, domain: domainOf(ctx.config.email.from), replyTo: ctx.config.email.replyTo || null,
    records: direct ? requiredRecords(ctx.db, ctx.config) : [],
    path: direct ? lastPath(ctx.db) : null,
    helo: direct ? heloName(ctx.db, ctx.config) : null,
    queue: { waiting: queue.n, oldest: queue.oldest },
    // Who mail may go to (ADR-0048): null when every domain is allowed.
    allowedDomains: ctx.mailer.allowedDomains,
    // The page advises only what this deployment's start accepts (mcenRefusals in server/config.ts).
    relayOnly: ctx.config.deployment.profile === 'mcen',
    recent: ctx.db.prepare('SELECT to_address, kind, status, error, created_at FROM email_log ORDER BY created_at DESC LIMIT 15').all() as EmailLogRow[],
  };
}

platformRouter.get('/email', requirePlatform('platform.email'), wrap((req, res) => res.json(emailSetup(req.ctx))));

platformRouter.post('/email/check', requirePlatform('platform.email'), wrap(async (req, res) => {
  const ctx = req.ctx;
  // On MCEN the start refuses the direct provider (mcenRefusals in server/config.ts), so the refusal does not advise it.
  if (ctx.mailer.provider !== 'direct') {
    throw badRequest(`These checks are for sending from the service’s own domain. ${ctx.config.deployment.profile === 'mcen' ? 'On MCEN, mail leaves through the enterprise relay, so they do not apply here.' : 'Set VANTAGE_EMAIL_PROVIDER=direct first.'}`);
  }
  const path = await probePath(ctx.db, ctx.config);
  const records = await checkRecords(ctx.db, ctx.config);
  const dnsHost = await dnsHostOf(domainOf(ctx.config.email.from));
  audit(ctx, { actor_id: req.user.id, action: 'email_setup_checked', entity: 'platform', detail: `SMTP check ${path.open ? 'passed' : 'failed'}; ${records.map((r) => `${r.id} ${r.status}`).join(', ')}`, ip: ip(req) });
  res.json({ ...emailSetup(ctx), records, path, dnsHost } satisfies EmailCheck);
}));

platformRouter.post('/email/test', requirePlatform('platform.email'), wrap(async (req, res) => {
  const ctx = req.ctx;
  if (!ctx.mailer.enabled) throw badRequest('Email is not configured. Set VANTAGE_EMAIL_PROVIDER and its credentials.');
  const to = String(req.body?.to || req.user.email || '');
  if (!to) throw badRequest('Provide a destination address or add an email to your profile.');
  const sentAt = new Date().toLocaleString('en-US', { timeZone: ctx.config.timezone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const mail = testMessage({ appUrl: ctx.config.urls.app, provider: ctx.mailer.provider, from: ctx.config.email.from, sentAt, origin: ctx.config.urls.app });
  const result = await ctx.mailer.send({ to, subject: mail.subject, text: mail.text, html: mail.html, kind: 'test', userId: req.user.id, actorId: req.user.id });
  // The one place a provider's own words are shown: this is the Vantage Administrator's test of the provider.
  if (!result.ok) throw badRequest(result.error || 'Send failed.');
  res.json({ ok: true, queued: Boolean(result.queued) } satisfies EmailTest);
}));

// Organizations: containers, never contents

platformRouter.get('/orgs', requirePlatform('platform.view'), wrap((req, res) => res.json({ organizations: listOrganizations(req.ctx) } satisfies PlatformOrgs)));

const orgCreate = z.object({ name: text(120), short_name: text(40).nullish(), code: text(40).nullish(), owner_user_id: z.string().max(64).nullish() });
platformRouter.post('/orgs', requirePlatform('platform.orgs'), wrap((req, res) => {
  res.status(201).json(createOrganization(req.ctx, req.user, parse(orgCreate, req.body), ip(req)) satisfies PublicOrg);
}));

platformRouter.get('/orgs/:orgId', requirePlatform('platform.view'), wrap((req, res) => {
  const org = getOrg(req.ctx, String(req.params.orgId));
  if (!org) throw notFound('No such Unit Instance.');
  const recentAccess = accessForPlatform(req.ctx).filter((g) => g.org_id === org.id).slice(0, 20);
  res.json({ organization: publicOrg(org), counts: orgCounts(req.ctx, org.id), roles: orgRoleHolders(req.ctx, org.id).map(({ username: _u, ...r }) => r), access: recentAccess } satisfies PlatformOrg);
}));

platformRouter.patch('/orgs/:orgId', requirePlatform('platform.orgs'), wrap((req, res) => {
  const body = parse(z.object({ name: text(120).optional(), short_name: text(40).nullish() }), req.body);
  res.json(updateOrganization(req.ctx, req.user, String(req.params.orgId), body, ip(req), 'enterprise') satisfies PublicOrg);
}));

platformRouter.post('/orgs/:orgId/status', requirePlatform('platform.orgs'), wrap((req, res) => {
  const body = parse(z.object({ status: z.enum(['active', 'suspended', 'archived']), reason: text(500).nullish() }), req.body);
  res.json(setOrgStatus(req.ctx, req.user, String(req.params.orgId), body.status, body.reason ?? null, ip(req)) satisfies PublicOrg);
}));

platformRouter.post('/orgs/:orgId/owner', requirePlatform('platform.orgs'), wrap((req, res) => {
  const body = parse(z.object({ user_id: z.string().max(64) }), req.body);
  res.json({ roles: nameFirstOwner(req.ctx, req.user, String(req.params.orgId), body.user_id, ip(req)) } satisfies OrgOwnerNamed);
}));

// Demonstration instances (ADR-0076): a Unit Instance of invented people, work and records, and the ordinary accounts a
// Vantage Administrator adds to it, each until a date. A fresh copy archives it and starts another with the same people.
platformRouter.get('/demo-instances', requirePlatform('platform.orgs'), wrap((req, res) => res.json(listDemoInstances(req.ctx) satisfies DemoInstances)));
platformRouter.post('/demo-instances', requirePlatform('platform.orgs'), wrap((req, res) => {
  const body = parse(z.object({ name: text(120).nullish() }), req.body ?? {});
  res.status(201).json(createDemoInstance(req.ctx, req.user, body, ip(req)) satisfies DemoInstance);
}));
const demoPeople = z.object({
  people: z.array(z.object({ rank: z.string().max(20).nullish(), first_name: text(60), last_name: text(60), email: z.string().max(254) })).min(1).max(DEMO_MAX_PEOPLE),
  access: z.enum(['manager_and_leader', 'manager', 'leader', 'member']),
  days: z.number().int().min(1).max(DEMO_MAX_DAYS).nullish(),
});
platformRouter.post('/demo-instances/:orgId/people', requirePlatform('platform.orgs'), wrap(async (req, res) => {
  res.status(201).json(await addDemoPeople(req.ctx, req.user, String(req.params.orgId), parse(demoPeople, req.body), ip(req)) satisfies DemoPeopleAdded);
}));
platformRouter.delete('/demo-instances/:orgId/people/:userId', requirePlatform('platform.orgs'), wrap((req, res) => {
  res.json(endDemoAccess(req.ctx, req.user, String(req.params.orgId), String(req.params.userId), ip(req)) satisfies DemoInstance);
}));
platformRouter.post('/demo-instances/:orgId/fresh-copy', requirePlatform('platform.orgs'), wrap((req, res) => {
  res.status(201).json(freshDemoCopy(req.ctx, req.user, String(req.params.orgId), ip(req)) satisfies DemoInstance);
}));
platformRouter.get('/demo-instances/:orgId/activity', requirePlatform('platform.orgs'), wrap((req, res) => res.json(demoActivity(req.ctx, String(req.params.orgId)) satisfies DemoActivity)));

// Unit Manager assignment (ADR-0010 §5): any time, never yourself, members of the Unit Instance only.
platformRouter.post('/orgs/:orgId/managers', requirePlatform('platform.managers'), wrap((req, res) => {
  const body = parse(z.object({ user_id: z.string().max(64), role: z.enum(UNIT_MANAGER_ROLES) }), req.body);
  res.json({ roles: assignManager(req.ctx, req.user, String(req.params.orgId), body, ip(req)).map(({ username: _u, ...r }) => r) } satisfies PlatformOrgRoles);
}));

platformRouter.delete('/orgs/:orgId/managers/:userId/:role', requirePlatform('platform.managers'), wrap((req, res) => {
  const role = parse(z.enum(UNIT_MANAGER_ROLES), String(req.params.role));
  res.json({ roles: removeManager(req.ctx, req.user, String(req.params.orgId), String(req.params.userId), role, ip(req)).map(({ username: _u, ...r }) => r) } satisfies PlatformOrgRoles);
}));

// Accounts: sign-in help. Who someone is and how they sign in; never what they keep.

platformRouter.get('/accounts', requirePlatform('platform.accounts'), wrap((req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
  const filter = String(req.query.filter || '');
  const where: string[] = [];
  const params: unknown[] = [now()];
  if (q) {
    const p = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const named = holdsName(`${namesOf('u')} || ' ' || u.username`, q);
    where.push(`(${named.sql} OR lower(u.email) LIKE ? ESCAPE '\\' OR u.edipi = ?)`);
    params.push(...named.params, p, q);
  }
  if (filter === 'locked') { where.push('u.locked_until > ?'); params.push(now()); }
  if (filter === 'inactive') where.push('u.active = 0');
  if (filter === 'staff') where.push('EXISTS (SELECT 1 FROM platform_roles p WHERE p.user_id = u.id)');
  const rows = req.ctx.db.prepare(`SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.active, u.totp_enabled, u.must_change_password, u.last_login_at, u.edipi, u.edipi_verified_at,
      CASE WHEN u.locked_until > ? THEN u.locked_until END AS locked_until, u.created_at, r.abbr AS rank_abbr,
      (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys,
      (SELECT GROUP_CONCAT(DISTINCT o.name) FROM unit_members um JOIN units un ON un.id = um.unit_id JOIN organizations o ON o.id = un.org_id WHERE um.user_id = u.id) AS organizations,
      (SELECT GROUP_CONCAT(p.role) FROM platform_roles p WHERE p.user_id = u.id) AS platform_roles
    FROM users u LEFT JOIN ranks r ON r.id = u.rank_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY u.active DESC, u.last_name COLLATE NOCASE LIMIT 200`).all(...params) as PlatformAccount[];
  res.json({ accounts: rows } satisfies PlatformAccounts);
}));

/** The account a support action is on. `actor` is the staff member as they stand now, after a wait (ADR-0035). */
const accountTarget = (req: Request, actor: SessionUser = req.user) => {
  const id = String(req.params.userId);
  const row = req.ctx.db.prepare('SELECT id, username, active FROM users WHERE id = ?').get(id) as { id: string; username: string; active: number } | undefined;
  if (!row) throw notFound('No such account.');
  // A staff member's account is recovered only by a Lead Vantage Administrator: support cannot take over the people above it.
  const theirRoles = platformRolesOf(req.ctx, id);
  if (theirRoles.length && id !== actor.id && !actor.platformPermissions.includes('platform.staff')) throw forbidden('Only a Lead Vantage Administrator changes another staff member’s sign-in.', 'staff_account');
  return row;
};

/**
 * Vantage support changing someone's sign-in is written into the audit trail of every Unit Instance they serve in, and
 * where they hold a Unit Instance role or lead a unit, its Lead Unit Managers are told: otherwise staff could sign in as a
 * Unit Manager without the instance ever knowing (ADR-0010). Where a second staff member approved the change (ADR-0013),
 * both name them.
 */
function tellInstancesOfSupport(ctx: AppContext, actor: SessionUser, targetId: string, what: string, from?: string | null, approvedBy?: string | null) {
  const person = ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(targetId) as { first_name: string; last_name: string };
  const orgs = ctx.db.prepare('SELECT DISTINCT u.org_id FROM unit_members m JOIN units u ON u.id = m.unit_id WHERE m.user_id = ? AND u.org_id IS NOT NULL').all(targetId) as Array<{ org_id: string }>;
  const approval = approvedBy ? `, approved by ${approvedBy}` : '';
  for (const { org_id } of orgs) {
    audit(ctx, { actor_id: actor.id, action: 'vantage_account_support', entity: 'user', entity_id: targetId, subject_id: targetId, org_id, detail: `Vantage support ${what}${approval}`, ip: from });
    const authority = ctx.db.prepare(`SELECT 1 FROM org_roles WHERE org_id = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?)
      UNION ALL SELECT 1 FROM units WHERE org_id = ? AND owner_user_id = ? AND active = 1 LIMIT 1`).get(org_id, targetId, now(), org_id, targetId);
    if (authority) notifyOrg(ctx, org_id, 'org.owners', { kind: 'security', title: `Vantage support ${what} for ${person.first_name} ${person.last_name}`, message: `They hold authority in this Unit Instance.${approvedBy ? ` ${actor.first_name} ${actor.last_name} made the change and ${approvedBy} of Vantage staff approved it.` : ''} If nobody here asked for it, raise it with Vantage.`, actionUrl: `/console/${org_id}/audit` }, targetId);
  }
}

/** The approval a staff member names when carrying out a change that needed one (ADR-0013). */
const approvalIdOf = (req: Request) => parse(z.object({ approvalId: z.string().trim().min(1).max(64).optional() }), req.body ?? {}).approvalId;
const approvedBy = (approval: UsedApproval | null) => (approval ? `; approved by ${approval.approverName} (request ${approval.id})` : '');

platformRouter.post('/accounts/:userId/unlock', requirePlatform('platform.accounts'), wrap((req, res) => {
  const target = accountTarget(req);
  res.json({ ok: true, unlocked: unlockAccount(req.ctx, target.id, req.user.id, ip(req), 'enterprise') } satisfies AccountUnlocked);
}));

platformRouter.post('/accounts/:userId/logout', requirePlatform('platform.accounts'), wrap((req, res) => {
  const target = accountTarget(req);
  const revoked = invalidateUserSessions(req.ctx, target.id);
  audit(req.ctx, { actor_id: req.user.id, action: 'force_logout', category: 'enterprise', entity: 'user', entity_id: target.id, subject_id: target.id, detail: `sessions revoked: ${revoked}`, ip: ip(req) });
  res.json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

platformRouter.post('/accounts/:userId/temporary-password', requirePlatform('platform.accounts'), wrap(async (req, res) => {
  const ctx = req.ctx;
  if (accountTarget(req).id === req.user.id) throw badRequest('Use Change password for your own account.');
  const approvalId = approvalIdOf(req);
  const hex = randomBytes(10).toString('hex');
  const password = `${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16)}`;
  const hash = await hashPassword(password);
  // Decided again once the hash is ready (ADR-0035): the session still live and confirmed, the staff member still holding
  // the permission, and the account read as it stands, then the approval spent with the write. The sessions it ends, its
  // entry and the people told are kept with it or not at all: this handler waited, so no transaction stands around it.
  const actor = freshPlatformAuthority(ctx, req.sessionId, req.user.id, 'platform.accounts');
  const target = accountTarget(req, actor);
  const revoked = ctx.db.transaction(() => {
    const approval = useApproval(ctx, actor, target.id, 'temporary_password', approvalId);
    ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?').run(hash, now(), target.id);
    revokeTokens(ctx, 'reset', target.id);
    const ended = invalidateUserSessions(ctx, target.id);
    audit(ctx, { actor_id: req.user.id, action: 'temporary_password', entity: 'user', entity_id: target.id, subject_id: target.id, detail: `sessions revoked: ${ended}${approvedBy(approval)}`, ip: ip(req) });
    tellInstancesOfSupport(ctx, req.user, target.id, 'set a temporary password', ip(req), approval?.approverName);
    notify(ctx, target.id, { kind: 'security', title: 'Vantage support set a temporary password on your account', message: 'If you did not ask for this, contact Vantage support.', actionUrl: '/settings' });
    // A new password is support's answer to a locked account, so it unlocks it too, at the address the wrong guesses came
    // from as well. Last, because the locks it lifts in memory would not come back with a rollback.
    clearFailures(ctx, target.id);
    return ended;
  }).immediate();
  res.json({ ok: true, password, sessionsRevoked: revoked } satisfies TemporaryPassword);
}));

platformRouter.post('/accounts/:userId/reset-mfa', requirePlatform('platform.accounts'), wrap((req, res) => {
  const ctx = req.ctx;
  const target = accountTarget(req);
  const approvalId = approvalIdOf(req);
  const approval = ctx.db.transaction(() => {
    const used = useApproval(ctx, req.user, target.id, 'reset_mfa', approvalId);
    ctx.db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_pending = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?').run(now(), target.id);
    ctx.db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(target.id);
    ctx.db.prepare('DELETE FROM passkeys WHERE user_id = ?').run(target.id);
    return used;
  })();
  const revoked = invalidateUserSessions(ctx, target.id);
  audit(ctx, { actor_id: req.user.id, action: 'reset_mfa', entity: 'user', entity_id: target.id, subject_id: target.id, detail: `sessions revoked: ${revoked}${approvedBy(approval)}`, ip: ip(req) });
  tellInstancesOfSupport(ctx, req.user, target.id, 'reset the second factor', ip(req), approval?.approverName);
  notify(ctx, target.id, { kind: 'security', title: 'Vantage support reset your second factor', message: 'Set one up again from Settings.', actionUrl: '/settings' });
  res.json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

/**
 * Corrects an account's EDIPI: the one change to a CAC sign-in key an organization cannot make once the person's card has
 * proven it (ADR-0009). Support says why; the person is told, signed out everywhere, and proves the new one with their card.
 */
platformRouter.post('/accounts/:userId/edipi', requirePlatform('platform.accounts'), wrap((req, res) => {
  const ctx = req.ctx;
  const target = accountTarget(req);
  const { edipi, reason, approvalId } = parse(z.object({ edipi: z.string().trim().max(32).nullable(), reason: requiredText(300).min(10), approvalId: z.string().trim().min(1).max(64).optional() }), req.body);
  if (edipi !== null && !isEdipi(edipi)) throw badRequest('An EDIPI is exactly ten digits.', { fieldErrors: { edipi: 'Ten digits.' } });
  const before = (ctx.db.prepare('SELECT edipi FROM users WHERE id = ?').get(target.id) as { edipi: string | null }).edipi;
  if (edipi === before) return res.json({ ok: true, changed: false, sessionsRevoked: 0 } satisfies EdipiCorrected);
  if (edipi && ctx.db.prepare('SELECT 1 FROM users WHERE edipi = ? AND id <> ?').get(edipi, target.id)) throw badRequest('Another account already carries that EDIPI.', { fieldErrors: { edipi: 'Already linked to another account.' } });
  const approval = ctx.db.transaction(() => {
    const used = useApproval(ctx, req.user, target.id, 'edipi', approvalId, edipi);
    ctx.db.prepare("UPDATE users SET edipi = ?, edipi_verified_at = NULL, identity_source = CASE WHEN ? IS NULL THEN 'local' ELSE identity_source END, updated_at = ? WHERE id = ?").run(edipi, edipi, now(), target.id);
    return used;
  })();
  const revoked = invalidateUserSessions(ctx, target.id);
  audit(ctx, { actor_id: req.user.id, action: 'edipi_corrected', entity: 'user', entity_id: target.id, subject_id: target.id, detail: `${before ?? 'none'} → ${edipi ?? 'none'}; ${reason}; sessions revoked: ${revoked}${approvedBy(approval)}`.slice(0, 900), ip: ip(req) });
  tellInstancesOfSupport(ctx, req.user, target.id, edipi ? 'changed the linked CAC' : 'removed the linked CAC', ip(req), approval?.approverName);
  notify(ctx, target.id, { kind: 'security', title: 'Vantage support changed the CAC linked to your account', message: edipi ? `Your account now signs in with the card whose DoD ID ends ${edipi.slice(-4)}. If that is not your card, contact Vantage support.` : 'No card signs in to your account now. If you did not ask for this, contact Vantage support.', actionUrl: '/settings' });
  res.json({ ok: true, changed: true, sessionsRevoked: revoked } satisfies EdipiCorrected);
}));

platformRouter.post('/accounts/:userId/deactivate', requirePlatform('platform.accounts'), wrap((req, res) => {
  const ctx = req.ctx;
  const target = accountTarget(req);
  if (target.id === req.user.id) throw badRequest('You cannot deactivate your own account.');
  const leads = ctx.db.prepare('SELECT name FROM units WHERE owner_user_id = ? AND active = 1').all(target.id) as Array<{ name: string }>;
  if (leads.length) throw badRequest(`They lead ${leads.map((u) => u.name).join(', ')}. That Unit Instance transfers the leadership first.`);
  withPersonnelNote(ctx, { actorId: req.user.id, source: 'support', reason: String(req.body?.reason || '').slice(0, 200) || null }, () =>
    ctx.db.prepare('UPDATE users SET active = 0, updated_at = ? WHERE id = ?').run(now(), target.id));
  const supervisionsEnded = endSupervisionsOf(ctx, target.id, req.user.id, 'support');
  const revoked = invalidateUserSessions(ctx, target.id);
  audit(ctx, { actor_id: req.user.id, action: 'deactivate_account', entity: 'user', entity_id: target.id, subject_id: target.id, detail: `${String(req.body?.reason || '').slice(0, 200)}; supervisions ended: ${supervisionsEnded}; sessions revoked: ${revoked}`, ip: ip(req) });
  tellInstancesOfSupport(ctx, req.user, target.id, 'deactivated the account', ip(req));
  res.json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

platformRouter.post('/accounts/:userId/reactivate', requirePlatform('platform.accounts'), wrap((req, res) => {
  const target = accountTarget(req);
  withPersonnelNote(req.ctx, { actorId: req.user.id, source: 'support' }, () => req.ctx.db.prepare('UPDATE users SET active = 1, updated_at = ? WHERE id = ?').run(now(), target.id));
  audit(req.ctx, { actor_id: req.user.id, action: 'reactivate_account', entity: 'user', entity_id: target.id, subject_id: target.id, ip: ip(req) });
  tellInstancesOfSupport(req.ctx, req.user, target.id, 'reactivated the account', ip(req));
  res.json({ ok: true } satisfies Ok);
}));

// Two people for a takeover (ADR-0013): a second staff member approves a credential change to an account with authority.

platformRouter.get('/credential-approvals', requirePlatform('platform.accounts'), wrap((req, res) => {
  res.json({ approvals: listApprovals(req.ctx), hours: APPROVAL_HOURS } satisfies CredentialApprovals);
}));

platformRouter.post('/accounts/:userId/credential-approvals', requirePlatform('platform.accounts'), wrap((req, res) => {
  const target = accountTarget(req);
  const body = parse(z.object({
    action: z.enum(CREDENTIAL_ACTIONS),
    reason: z.string().trim().min(10, 'Say why, naming the ticket.').max(300),
    edipi: z.string().trim().max(32).nullable().optional(),
  }), req.body);
  res.status(201).json({ approval: requestApproval(req.ctx, req.user, target.id, body, ip(req)) } satisfies CredentialApprovalAnswer);
}));

platformRouter.post('/credential-approvals/:id/approve', requirePlatform('platform.accounts'), wrap((req, res) => {
  const { note } = parse(z.object({ note: optionalText(300) }), req.body ?? {});
  res.json({ approval: decideApproval(req.ctx, req.user, String(req.params.id), true, note ?? null, ip(req)) } satisfies CredentialApprovalAnswer);
}));

platformRouter.post('/credential-approvals/:id/deny', requirePlatform('platform.accounts'), wrap((req, res) => {
  const { note } = parse(z.object({ note: optionalText(300) }), req.body ?? {});
  res.json({ approval: decideApproval(req.ctx, req.user, String(req.params.id), false, note ?? null, ip(req)) } satisfies CredentialApprovalAnswer);
}));

platformRouter.post('/credential-approvals/:id/cancel', requirePlatform('platform.accounts'), wrap((req, res) => {
  res.json({ approval: cancelApproval(req.ctx, req.user, String(req.params.id), ip(req)) } satisfies CredentialApprovalAnswer);
}));

platformRouter.post('/accounts/sign-in-details', requirePlatform('platform.accounts'), wrap(async (req, res) => {
  const ctx = req.ctx;
  const { userIds } = parse(z.object({ userIds: z.array(z.string().max(64)).min(1).max(MAX_SIGN_IN_BATCH) }), req.body);
  if (!ctx.mailer.enabled) throw badRequest('Email is not configured. Set VANTAGE_EMAIL_PROVIDER and its credentials.');
  const results = [];
  for (const id of [...new Set(userIds)]) results.push(await sendSignInDetails(ctx, req.user, id, null, ip(req)));
  res.json({ results } satisfies SignInResults);
}));

// Vantage staff

platformRouter.get('/staff', requirePlatform('platform.view'), wrap((req, res) => {
  const rows = req.ctx.db.prepare(`SELECT p.user_id, p.role, p.granted_by, p.created_at, u.username, u.first_name, u.last_name, u.active, u.totp_enabled, u.last_login_at,
      (SELECT COUNT(*) FROM passkeys k WHERE k.user_id = u.id) AS passkeys, g.first_name || ' ' || g.last_name AS granted_by_name
    FROM platform_roles p JOIN users u ON u.id = p.user_id LEFT JOIN users g ON g.id = p.granted_by
    ORDER BY CASE p.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'support' THEN 2 ELSE 3 END, u.last_name`).all() as StaffRow[];
  res.json({ staff: rows, roles: PLATFORM_ROLES } satisfies PlatformStaff);
}));

platformRouter.post('/staff', requirePlatform('platform.staff'), wrap((req, res) => {
  const ctx = req.ctx;
  const body = parse(z.object({ user_id: z.string().max(64).optional(), username: z.string().max(80).optional(), role: z.enum(PLATFORM_ROLE_KEYS as [PlatformRole, ...PlatformRole[]]) }), req.body);
  const user = (body.user_id
    ? ctx.db.prepare('SELECT id, first_name, last_name, totp_enabled FROM users WHERE id = ? AND active = 1').get(body.user_id)
    : ctx.db.prepare('SELECT id, first_name, last_name, totp_enabled FROM users WHERE username = ? COLLATE NOCASE AND active = 1').get(String(body.username || ''))) as { id: string; first_name: string; last_name: string; totp_enabled: number } | undefined;
  if (!user) throw notFound('No such active account.');
  if (user.id === req.user.id) throw forbidden('Another Lead Vantage Administrator gives you a staff role. Giving one up is yours to do.', 'self_grant');
  const passkeys = (ctx.db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').get(user.id) as { n: number }).n;
  if (!user.totp_enabled && !passkeys) throw badRequest('Vantage staff need a second factor on their account. They set one up in Settings first.', { code: 'mfa_required' });
  const r = ctx.db.prepare('INSERT OR IGNORE INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?)').run(user.id, body.role, req.user.id, now());
  if (!r.changes) throw conflict('They already hold that role.');
  invalidateUserSessions(ctx, user.id);
  audit(ctx, { actor_id: req.user.id, action: 'staff_role_granted', entity: 'platform', entity_id: user.id, subject_id: user.id, detail: body.role, ip: ip(req) });
  notifyStaff(ctx, 'platform.staff', { kind: 'system', title: `${user.first_name} ${user.last_name} is now ${PLATFORM_ROLES[body.role].label}`, message: `Granted by ${req.user.first_name} ${req.user.last_name}.`, actionUrl: '/admin/staff' }, req.user.id);
  res.status(201).json({ ok: true } satisfies Ok);
}));

// Ending a staff role asks for no second person when it is the actor's own, as granting one does: giving a role up
// reduces authority (ADR-0010 section 4), and the last Lead Vantage Administrator still cannot go. It is never silent:
// the trail names the actor as its own subject, the other Lead Vantage Administrators are told, and so is anyone whose
// role someone else ended.
platformRouter.delete('/staff/:userId/:role', requirePlatform('platform.staff'), wrap((req, res) => {
  const ctx = req.ctx;
  const userId = String(req.params.userId);
  const role = String(req.params.role);
  if (role === 'owner') {
    const owners = (ctx.db.prepare("SELECT p.user_id FROM platform_roles p JOIN users u ON u.id = p.user_id WHERE p.role = 'owner' AND u.active = 1").all() as Array<{ user_id: string }>).map((r) => r.user_id);
    if (owners.includes(userId) && owners.length === 1) throw badRequest('Vantage always keeps at least one Lead Vantage Administrator.', { code: 'last_owner' });
  }
  const r = ctx.db.prepare('DELETE FROM platform_roles WHERE user_id = ? AND role = ?').run(userId, role);
  if (!r.changes) throw notFound('They do not hold that role.');
  // Access opened under a role they no longer hold ends with it.
  if (!platformRolesOf(ctx, userId).length) endOpenAccess(ctx, req.user, { staffId: userId }, 'their last Vantage role ended', ip(req));
  invalidateUserSessions(ctx, userId);
  audit(ctx, { actor_id: req.user.id, action: 'staff_role_revoked', entity: 'platform', entity_id: userId, subject_id: userId, detail: role, ip: ip(req) });
  const label = PLATFORM_ROLES[role as PlatformRole]?.label ?? role;
  const own = userId === req.user.id;
  const who = ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(userId) as { first_name: string; last_name: string } | undefined;
  const by = `${req.user.first_name} ${req.user.last_name}`;
  if (!own) notify(ctx, userId, { kind: 'system', title: `You are no longer ${label}`, message: `Ended by ${by}.`, actionUrl: '/settings' });
  for (const lead of staffWith(ctx, 'platform.staff')) {
    if (lead !== req.user.id && lead !== userId) notify(ctx, lead, { kind: 'system', title: `${who ? `${who.first_name} ${who.last_name}` : 'A staff member'} is no longer ${label}`, message: own ? 'They gave the role up themselves.' : `Ended by ${by}.`, actionUrl: '/admin/staff' });
  }
  res.json({ ok: true } satisfies Ok);
}));

// Vantage access to an organization

platformRouter.get('/access', requirePlatform('platform.view'), wrap((req, res) => {
  const all = req.user.platformPermissions.includes('platform.audit') || req.user.platformPermissions.includes('platform.staff');
  res.json({
    grants: accessForPlatform(req.ctx, all ? { status: String(req.query.status || '') || undefined } : { staffId: req.user.id }),
    defaults: { minutes: ACCESS_DEFAULT_MINUTES, maxMinutes: ACCESS_MAX_MINUTES },
    canRequest: req.user.platformPermissions.includes('platform.access'),
  } satisfies PlatformAccess);
}));

platformRouter.post('/access', requirePlatform('platform.access'), wrap((req, res) => {
  const body = parse(z.object({ org_id: z.string().max(64), reason: text(1000), minutes: z.coerce.number().int().min(15).max(ACCESS_MAX_MINUTES).optional() }), req.body);
  res.status(201).json(requestAccess(req.ctx, req.user, body.org_id, body, ip(req)) satisfies AccessGrant);
}));

platformRouter.post('/access/:id/end', requirePlatform('platform.access'), wrap((req, res) => {
  res.json(endAccess(req.ctx, req.user, String(req.params.id), 'staff', undefined, ip(req)) satisfies AccessGrant);
}));

// Audit, integrity, usage

/**
 * The platform's own trail: what Vantage staff did, sign-ins, and every access request. An organization's internal
 * actions (its units, its roles, its records) stay in its own trail.
 */
/** The platform's own entries: those that name no Unit Instance and no unit. */
const PLATFORM_TRAIL: AuditTrail = { where: 'al.org_id IS NULL AND al.unit_id IS NULL', params: [] };

// The platform trail's newest entries for the home's Recent activity tile (ADR-0054), with every EDIPI left out.
platformRouter.get('/activity', requirePlatform('platform.audit'), wrap((req, res) => {
  res.json({ items: activityFeed(req.ctx, PLATFORM_TRAIL) } satisfies ActivityFeed);
}));

platformRouter.get('/audit', requirePlatform('platform.audit'), wrap((req, res) => {
  const q = parse(auditQuery, req.query);
  const limit = q.limit ?? 200;
  const rows = auditRows(req.ctx, PLATFORM_TRAIL, q, limit + 1);
  const page = rows.slice(0, limit);
  res.json({
    rows: page,
    next: rows.length > limit ? page.at(-1)!.seq : null,
    // The chain's state on the first page only, not on every page back, and from a check at most a minute old: a
    // filter applied again and again is not a walk of the whole log each time. The integrity panel checks afresh.
    chain: q.before ? null : recentTrailCheck(req.ctx),
    // The action list, the whole trail's, on a first page that nothing narrows but one person at most; any other filter
    // keeps the one it was given (carriesActionList).
    actions: carriesActionList(q) ? auditActions(req.ctx, PLATFORM_TRAIL) : null,
  } satisfies PlatformAuditPage);
}));

/**
 * The platform trail as a file, for an assessor or the SIEM team. Downloading it is itself audited. A file is complete
 * or not made: more entries than one file holds are refused with a request to narrow the dates, never cut short.
 */
platformRouter.get('/audit/export', requirePlatform('platform.audit'), wrap(async (req, res) => {
  const format = String(req.query.format || 'csv') === 'json' ? 'json' : 'csv';
  const q = parse(auditQuery.omit({ before: true, limit: true }), req.query);
  // Counted before it waits, so a file too large is refused at once, and counted again at its turn.
  assertAuditExportFits(req.ctx, PLATFORM_TRAIL, q);
  const filter = auditFilterLabel({ action: q.action, category: q.category, q: q.q, from: q.from, to: q.to, person: q.person });
  await sendExport(req, res, {
    authority: { platform: 'platform.audit' },
    draw: async (spool) => {
      // rowsToCsv writes a cell a spreadsheet would run as a formula as text, as every other export does.
      const rows = await drawAuditFile(req.ctx, PLATFORM_TRAIL, q, spool, { format, columns: AUDIT_CSV_COLUMNS, head: { exportedAt: now(), filter: q } });
      return {
        filename: `vantage-platform-audit-${todayOf(req.ctx, req.user)}.${format}`,
        contentType: format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'platform_audit_exported', entity: 'audit_log', detail: `${rows} rows as ${format}${filter ? `; ${filter}` : ''}`, ip: ip(req) }),
      };
    },
  });
}));

/** Who wrote an anchor, by name, for the console; the scheduled one has nobody. */
const anchorView = (ctx: AppContext, anchor: AuditAnchor | null) => {
  if (!anchor) return null;
  const by = anchor.actor_id ? ctx.db.prepare('SELECT first_name, last_name, username FROM users WHERE id = ?').get(anchor.actor_id) as { first_name: string; last_name: string; username: string } | undefined : undefined;
  return { ...anchor, by: by ? `${by.first_name} ${by.last_name}`.trim() || by.username : null };
};

// The integrity panel's check is always a fresh one, as an anchor check's is (verifyAuditAnchor) and the maintenance task's.
platformRouter.get('/integrity', requirePlatform('platform.audit'), wrap((req, res) => res.json({
  audit: verifyAuditTrail(req.ctx), cases: verifyAllCases(req.ctx),
  // The chain's head now, and the last head written into it, for whoever keeps a copy of anchors off the host.
  head: auditHead(req.ctx), lastAnchor: anchorView(req.ctx, lastAuditAnchor(req.ctx)),
} satisfies Integrity)));

platformRouter.post('/integrity/anchor', requirePlatform('platform.settings'), wrap((req, res) => {
  const anchored = anchorCaseHeads(req.ctx);
  audit(req.ctx, { actor_id: req.user.id, action: 'case_history_anchor_requested', entity: 'work_event_heads', detail: `${anchored.cases} documents`, ip: ip(req) });
  // Last, so the audit chain's anchor covers the case histories' anchor and its request.
  const head = anchorAuditChain(req.ctx, req.user.id, ip(req));
  res.json({ ...anchored, audit: head } satisfies Anchored);
}));

/**
 * Checks an anchor kept outside the server against the chain. Each check is audited with its result; one that fails
 * tells every Lead Vantage Administrator, because the trail was rewritten or replaced since that anchor was taken.
 */
platformRouter.post('/integrity/verify', requirePlatform('platform.audit'), wrap((req, res) => {
  const body = parse(z.object({ seq: z.coerce.number().int().min(1), entry_hash: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, 'A hash is 64 hexadecimal characters.') }), req.body);
  const result = verifyAuditAnchor(req.ctx, req.user.id, body, ip(req));
  if (!result.ok) {
    const what = result.entry === 'missing' ? `The chain has no entry ${body.seq}.` : result.entry === 'different' ? `Entry ${body.seq} no longer carries the anchored hash.` : '';
    notifyStaff(req.ctx, 'platform.staff', {
      kind: 'system', title: 'An audit anchor check failed',
      message: `${req.user.first_name} ${req.user.last_name} checked a kept anchor. ${what}${result.chain.ok ? '' : ` The chain is broken: ${result.chain.reason}.`} Compare the copies kept off the host before trusting the trail.`.replace(/\s+/g, ' ').trim(),
      actionUrl: '/admin/audit',
    });
  }
  res.json({ ...result, seq: body.seq, entry_hash: body.entry_hash.toLowerCase(), head: auditHead(req.ctx) } satisfies AnchorCheck);
}));

const usageQuery = z.object({ ...rangeFields, days: z.coerce.number().int().min(1).max(400).optional() });
platformRouter.get('/usage', requirePlatform('platform.usage'), wrap((req, res) => {
  const q = parse(usageQuery, req.query);
  const range = checkRange(q);
  const to = range?.to ?? zonedDay(req.ctx.config.timezone);
  const from = range?.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - ((q.days ?? 30) - 1) * 86_400_000).toISOString().slice(0, 10);
  res.json({ report: usageReport(req.ctx, { from, to }), minimumCohort: MIN_COHORT, catalogSize: Object.keys(EVENTS).length } satisfies PlatformUsage);
}));

platformRouter.get('/privacy/inventory', requirePlatform('platform.audit'), wrap((req, res) => {
  const inventory = buildInventory(req.ctx);
  if (String(req.query.format || '') === 'markdown') { res.type('text/markdown').send(inventoryMarkdown(inventory)); return; }
  res.json(inventory satisfies Inventory);
}));

/** Accounts whose authority crosses a line the role model draws, for review (ADR-0013). Read-only. */
platformRouter.get('/separation-of-duties', requirePlatform('platform.audit'), wrap((req, res) => res.json(separationOfDuties(req.ctx) satisfies SeparationOfDuties)));

// Platform-wide legal holds: a hold on the service itself, over every organization

platformRouter.get('/holds', requirePlatform('platform.data'), wrap((req, res) => {
  res.json({ holds: serviceHolds(req.ctx), holdableTypes: HOLDABLE_TYPES } satisfies PlatformHolds);
}));

platformRouter.post('/holds', requirePlatform('platform.data'), wrap((req, res) => {
  const body = parse(z.object({ scope: z.enum(['instance', 'user', 'record_type']), subject_id: z.string().max(64).nullable().optional(), record_type: z.string().max(40).nullable().optional(), reason: text(1000).min(1) }), req.body);
  res.json(placeHold(req.ctx, null, body, req.user.id) satisfies LegalHold);
}));

platformRouter.delete('/holds/:id', requirePlatform('platform.data'), wrap((req, res) => {
  releaseHold(req.ctx, null, String(req.params.id), req.user.id);
  res.json({ ok: true } satisfies Ok);
}));

// Disaster recovery: the whole service. Lead Vantage Administrators only.

/**
 * The database and the archive hold every Marine's records, password hashes and sealed secrets. On the production
 * host they are taken on the server (docs/operations.md) and VANTAGE_BROWSER_BACKUPS=false closes this door. Where it
 * stays open, every other Lead Vantage Administrator is told each time it is used.
 */
function browserCopy(req: Request, what: string, instead = 'Take it on the server; see Operations in the documentation.') {
  if (!req.ctx.config.security.browserBackups) throw forbidden(`Downloading ${what} through the browser is turned off. ${instead}`, 'browser_backups_off');
  // The others are told once the copy is going out, not before: a copy refused on the way (ADR-0035) was not downloaded.
  return () => {
    const name = `${req.user.first_name} ${req.user.last_name}`.trim() || req.user.username;
    notifyStaff(req.ctx, 'platform.data', { kind: 'system', title: `${name} downloaded ${what}`, message: `From ${clientIp(req) || 'an unknown address'}. If that was not expected, review the platform audit trail.`, actionUrl: '/admin/audit' }, req.user.id);
  };
}

/**
 * Backup and restore: the backups recorded, the restores this database went through (with what each undid), and whether
 * the lineage that tells a database put back behind the service's back is kept (ADR-0014). Restoring is on the host,
 * with the service stopped: node scripts/restore.ts.
 */
platformRouter.get('/recovery', requirePlatform('platform.data'), wrap((req, res) => {
  res.json({ backups: backupStatus(req.ctx), restores: restoreStatus(req.ctx) } satisfies RecoveryReport);
}));

platformRouter.get('/backup', requirePlatform('platform.data'), wrap(async (req, res) => {
  const ctx = req.ctx;
  if (ctx.db.name === ':memory:') throw badRequest('In-memory databases cannot be backed up.');
  const announce = browserCopy(req, 'a full database backup');
  const stamp = now().replace(/[-:]/g, '').slice(0, 13);
  // Written into a directory only this service can open, so no other local account reads the copy while it is drawn.
  const dir = mkdtempSync(join(tmpdir(), 'vantage-backup-'));
  const dest = join(dir, `vantage-backup-${stamp}-${newId().slice(0, 6)}.db`);
  const discard = () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } };
  // Whatever fails before the file leaves, the copy goes with the directory it was drawn in.
  try {
    await backupDatabase(ctx.db, dest);
    // Copying awaits, page by page; the copy leaves only for a session still live, still confirmed and still allowed (ADR-0035).
    freshPlatformAuthority(ctx, req.sessionId, req.user.id, 'platform.data');
    // One self-contained file (ADR-0014).
    try {
      const copy = new Database(dest, { fileMustExist: true });
      try { copy.pragma('journal_mode = DELETE'); } finally { copy.close(); }
    } catch { /* a copy SQLite cannot switch is one the check below names */ }
    // Checked before it leaves (ADR-0041): a copy that is not sound is never sent or recorded. Its trail is the live
    // database's, so a fault there is recorded with the copy and answered by Audit chain on the Overview. It runs on a thread
    // of its own: reading a large copy through would hold every other request meanwhile.
    const check = await checkBackupOffThread(dest, { config: ctx.config });
    const broken = fileFaults(check);
    if (broken.length) throw new HttpError(500, `The copy failed its check, so it was not sent. ${broken.map((f) => f.message).join(' ')} Take the backup again; if it fails again, check the database with node scripts/backup.ts --verify on a server copy.`, 'backup_unsound');
    // The check reads the whole copy, which takes a while on a large database: the session is asked again before it goes.
    freshPlatformAuthority(ctx, req.sessionId, req.user.id, 'platform.data');
    const seq = check.audit?.seq ?? null;
    const bytes = check.bytes ?? statSync(dest).size;
    const trail = check.trail ? (check.trail.ok ? 'verified' : 'broken') : 'not_checked';
    ctx.db.transaction(() => {
      recordBackup(ctx.db, { method: 'browser', bytes, by: `${req.user.first_name} ${req.user.last_name}`.trim() || req.user.username, file: `vantage-backup-${stamp}.db`, seq, audited: true, sha256: check.sha256, verified: true, trail });
      audit(ctx, { actor_id: req.user.id, action: 'backup', entity: 'database', entity_id: `vantage-backup-${stamp}.db`, detail: `${bytes} bytes${seq ? `, through audit entry ${seq}` : ''}; checked, SHA-256 ${check.sha256}${trail === 'broken' ? '; its audit trail does not verify' : ''}`, ip: ip(req) });
    })();
    announce();
    // The receiver can tell the file it saved from the one sent (RFC 9530).
    res.setHeader('Content-Digest', `sha-256=:${Buffer.from(check.sha256!, 'hex').toString('base64')}:`);
  } catch (e) { discard(); throw e; }
  // One copy, whole: no ranges, so the digest is always of what is sent and a resumed download cannot join two copies.
  // It keeps the API's no-store: no cache on the way keeps a copy of the database.
  // Each download is a new copy, so a conditional request has nothing to compare: it gets the copy too, never a 304 or a
  // 412 carrying this copy's digest.
  for (const header of ['if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since', 'if-range']) delete req.headers[header];
  res.download(dest, `vantage-backup-${stamp}.db`, { acceptRanges: false, cacheControl: false, etag: false, lastModified: false, dotfiles: 'allow' }, (error) => {
    discard();
    // A copy that could not be sent is answered, never left hanging, and the answer carries none of the file's headers:
    // no digest, name or type of a copy that was not sent.
    if (error) {
      if (res.headersSent) { res.destroy(); return; }
      for (const header of ['Content-Digest', 'Content-Disposition', 'Content-Type', 'Content-Length', 'ETag', 'Last-Modified', 'Accept-Ranges']) res.removeHeader(header);
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.status(500).json({ error: 'The backup could not be sent. Take it again.', code: 'backup_send_failed' });
    }
  });
}));

platformRouter.get('/export', requirePlatform('platform.data'), wrap(async (req, res) => {
  // No script writes the archive, so its refusal names the setting instead of sending the operator to the server.
  const announce = browserCopy(req, 'the service archive', 'To export the service, set VANTAGE_BROWSER_BACKUPS=true and restart it, then remove the setting afterwards; see Moving the service to another host, under Operations in the documentation.');
  await sendExport(req, res, {
    authority: { platform: 'platform.data' },
    draw: async (spool) => {
      await drawInstanceArchive(req.ctx, spool);
      return {
        filename: `vantage-instance-${todayOf(req.ctx, req.user)}.json`, contentType: 'application/json; charset=utf-8',
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'instance_export', entity: 'platform', ip: ip(req) }),
        sent: announce,
      };
    },
  });
}));

/** Reads an archive of at most this many megabytes, and says the limit when one is larger. */
export const archiveBody = (megabytes: number) => [
  express.json({ limit: `${megabytes}mb` }),
  (error: { type?: string }, _req: Request, _res: Response, next: NextFunction) => next(error.type === 'entity.too.large'
    ? new HttpError(413, `That file is larger than the import takes: a service archive can be at most ${megabytes} MB. A larger service moves as a database backup; see Moving the service to another host, under Operations in the documentation.`, 'too_large')
    : error),
] as const;

// Loading an archive turns foreign keys off, which a transaction would ignore.
platformRouter.post('/import', requirePlatform('platform.data'), ...archiveBody(SERVICE_ARCHIVE_MAX_MB), wrapOutsideTransaction((req, res) => {
  let counts;
  try { counts = importInstance(req.ctx, req.body, req.user.id); } catch (error) { throw badRequest((error as Error).message); }
  res.json({ ok: true, counts, note: 'All sessions were reset. Sign in again.' } satisfies InstanceImported);
}));
