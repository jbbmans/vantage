import { Router, type NextFunction, type Request, type Response } from 'express';
import type { SessionUser } from '../context.ts';
import express from 'express';
import { z } from 'zod';
import { wrap, parse, clientIp, requestName } from '../lib/http.ts';
import { HttpError, badRequest, forbidden, notFound, unauthorized } from '../lib/errors.ts';
import { limitConsoleReads, requireAuth, requireSudo } from '../auth/middleware.ts';
import { scopeFor, orgCan, type Scope } from '../authz/scope.ts';
import { ORG_PERMISSION_LIST, ORG_ROLES, ORG_ROLE_KEYS, ROLE_TEMPLATE, type OrgPermission, type OrgRole } from '../../shared/permissions.ts';
import { audit, orgAuditWhere, recentChainCheck } from '../services/audit.ts';
import { canManageRoleDefinition, orgSummaries, type RoleRow } from '../services/org.ts';
import {
  allOrgMembers, exportOrganization, getOrg, grantOrgRole, isOrgMember, orgCounts, orgMembers, ORG_MEMBERS_PAGE, orgRoleHolders, orgUnits, publicOrg, removeFromOrg, revokeOrgRole,
  setUnitLeader, updateOrganization,
} from '../services/organizations.ts';
import { accessForOrg, decideAccess, endAccess } from '../services/access.ts';
import { parseRoster, planSync, holdBackRoleHolders, applySync, divergence, rosterStats, isEdipi, summarizePlan, SOURCED_FIELDS } from '../services/personnel.ts';
import { listSchedules, saveSchedule, openHolds, namedHolds, holdPeople, placeHold, releaseHold, runDisposition, dispositionHistory, RETAINABLE_TYPES, HOLDABLE_TYPES } from '../services/retention.ts';
import { buildInventory, inventoryMarkdown } from '../services/privacyInventory.ts';
import { readRoster, planAccounts, applyAccounts } from '../services/accountImport.ts';
import { signInAudience, sendSignInDetails, MAX_SIGN_IN_BATCH } from '../services/signInMail.ts';
import { explainAccess } from '../services/explain.ts';
import { currentSessionUser, invalidateUserSessions, liveSession } from '../auth/sessions.ts';
import { unlockAccount } from '../auth/lockout.ts';
import { now } from '../lib/ids.ts';
import { isCardUsername } from '../lib/people.ts';
import { todayOf } from '../lib/zone.ts';
import { notify } from '../services/notifications.ts';
import { authorityBeyond, tellOtherInstances } from '../services/identity.ts';
import { membershipHistory } from '../services/membership.ts';
import { latestChanges, settingHistory } from '../services/settingHistory.ts';
import { restoreOrgSetting } from '../services/settingRestore.ts';
import { discardDrafts, listDrafts, publishDrafts, putDraft, seenFrom } from '../services/settingDrafts.ts';
import type { SettingDraft, SettingDrafts, SettingRestored, SettingsPublished } from '../../shared/settings.ts';
import { editAnnouncement, listAnnouncements, postAnnouncement, withdrawAnnouncement } from '../services/announcements.ts';
import { ANNOUNCEMENTS_OPEN_MAX } from '../../shared/announcements.ts';
import { WELCOME_MESSAGE_SENT_MAX } from '../../shared/messages.ts';
import { announcementEditSchema, announcementSchema, latestSettingsQuery, settingHistoryQuery, text } from '../../shared/schemas.ts';
import { AUDIT_CSV_COLUMNS, SUBJECT_NAME, activityFeed, assertAuditExportFits, auditActions, auditDay, auditFilterLabel, auditQuery, auditRows, carriesActionList, drawAuditFile, type AuditTrail } from '../services/auditQuery.ts';
import { sendExport } from '../services/exportLane.ts';
import {
  addStandardDutyTypes, addStandardErrorReportTypes, applyConfigurationImport, exportUnitConfiguration, planConfigurationImport, saveBillet, saveDutyType,
  saveErrorReportType, saveTrainingRequirement, unitConfiguration, updateUnitSettings, type UnitConfigurationFile,
} from '../services/unitConfig.ts';
import { rowsToCsv } from '../../shared/csv.ts';
import { REPORT_PERIODS, UNIT_CONFIG_FORMAT } from '../../shared/unitConfig.ts';
import { SCORING_COMBINE, SCORING_CONDITIONS, SCORING_LIMITS, SCORING_METHODS } from '../../shared/dutyScoring.ts';
import { publishScoringPolicy, withdrawScoringPolicy } from '../services/dutyScoring.ts';
import { addOrgGuidance, orgGuidance, retireOrgGuidance } from '../services/caseGuidance.ts';
import { guidanceInputSchema, retireSchema, type GuidanceInput } from '../../shared/caseGuidance.ts';
import { cachedServiceStatus, instanceOperations } from '../services/instanceOperations.ts';
import { instanceTiles, instanceWaiting } from '../services/consoleHome.ts';
import { instanceTrend, trendQuery } from '../services/dailyCounts.ts';
import { infrastructureBodyProblem, infrastructureFileProblem } from '../../shared/dataTransfer.ts';
import { TRAINING_TYPES } from '../../shared/constants.ts';
import type { PeriodKey } from '../../shared/metrics.ts';
import type {
  AccessGrant, AccountImport, AccountPlan, AccountUnlocked, AddedStandard, AnnouncementAnswer, AnnouncementsResponse, Configuration, ConfigurationImport, DispositionRunResult, HoldPeople, InstanceHome, LegalHold, MemberExplanation,
  LatestChanges, MemberHistory, OrgAccess, OrgCaseGuidance, OrgList, OrgMemberRemoved, OrgOperations, OrgOverview, OrgRetention, OrgRoleHolders, OrgRoles, OrgUnits, PersonnelSync,
  PersonnelSyncSummary, PublicOrg, RetentionSchedule, RosterDivergence, RosterStats, SignInAudience, SignInResults, UnitRoles,
} from '../../shared/api/orgs.ts';
import type { Ok, SessionsRevoked } from '../../shared/api/common.ts';
import type { AuditPage } from '../../shared/auditCatalog.ts';
import type { Inventory } from '../../shared/privacyInventory.ts';
import type { GuidanceRecord } from '../../shared/caseGuidance.ts';
import type { ScoringPolicy } from '../../shared/dutyScoring.ts';
import { MalwareRejected, scanUpload } from '../services/scanner.ts';
import type { ErrorReportType } from '../../shared/errorReports.ts';
import type { ActivityFeed, InstanceDay, Trend } from '../../shared/trends.ts';
import type { Billet, DutyType, TrainingRequirement, UnitSettings } from '../../shared/unitConfig.ts';
import { setWelcomeMessage, welcomeMessageOf } from '../services/welcomeMessages.ts';
import { orgBrand, removeMark, setOrgBrand, uploadMark, uploadedBytes } from '../services/branding.ts';
import { MARK_MAX_BYTES } from '../../shared/branding.ts';
import type { BrandResponse, ModulesResponse, TodayLayoutResponse } from '../../shared/api/orgs.ts';
import { orgModules, setOrgModules } from '../services/modules.ts';
import { orgTodayLayout, setOrgTodayLayout } from '../services/todayLayout.ts';

/**
 * The Unit Manager console's API (ADR-0006, ADR-0010): one Unit Instance, for the people who hold a role in it (Lead Unit
 * Managers, Unit Managers, Records Officers, Unit Auditors) and still belong to it. Every route names the Unit Instance
 * and the granular Unit Instance permission it needs; nothing here reads a Marine's records.
 */
export const orgsRouter = Router();
orgsRouter.use(requireAuth, limitConsoleReads);

/** The caller holds one of these Unit Instance permissions in the Unit Instance the path names, and it is active. */
const inOrg = (...permissions: OrgPermission[]) => (req: Request, _res: Response, next: NextFunction) => {
  const orgId = String(req.params.orgId);
  const org = getOrg(req.ctx, orgId);
  // A Unit Instance the caller holds no role in is not found, rather than forbidden: its existence is not theirs to learn.
  const scope = scopeFor(req.ctx, req.user, req);
  if (!org || !scope.orgs[orgId]) return next(notFound('No such Unit Instance.'));
  if (!permissions.some((p) => orgCan(scope, p, orgId))) return next(forbidden('Your Unit Instance role does not cover that.', 'org_permission'));
  req.org = org;
  next();
};

const ip = (req: Request) => clientIp(req);
const orgOf = (req: Request) => req.org!;
/** A data import never takes an infrastructure backup: a database file or the service archive (ADR-0014). */
const refuseBackup = (content: Uint8Array | string) => { const problem = infrastructureFileProblem(content); if (problem) throw badRequest(problem, { code: 'infrastructure_file' }); };

/** The organizations the caller holds a role in, or belongs to. */
orgsRouter.get('/', wrap((req, res) => res.json({ organizations: orgSummaries(req.ctx, scopeFor(req.ctx, req.user, req)) } satisfies OrgList)));

// Everything past the list is the console proper: re-authenticated, as the Vantage Administrator console is.
orgsRouter.use('/:orgId', requireSudo);

/** The Unit Instance at a glance, as the Overview and the console home read it. */
function overviewOf(req: Request, scope: Scope): OrgOverview {
  const org = orgOf(req);
  const lastSync = (req.ctx.db.prepare('SELECT source, at, created, updated, separated FROM personnel_sync_runs WHERE org_id = ? ORDER BY at DESC LIMIT 1').get(org.id) as PersonnelSyncSummary | undefined) ?? null;
  return {
    organization: publicOrg(org),
    counts: orgCounts(req.ctx, org.id),
    mine: scope.orgs[org.id],
    holds: openHolds(req.ctx, org.id).length,
    lastSync,
    catalog: { roles: ORG_ROLES, permissions: ORG_PERMISSION_LIST },
    welcomeMessage: welcomeMessageOf(req.ctx, org.id),
  };
}

orgsRouter.get('/:orgId/overview', inOrg('org.view'), wrap((req, res) => { res.json(overviewOf(req, scopeFor(req.ctx, req.user, req))); }));

// The console home (ADR-0052): the overview, the Unit Instance as a tile and what waits on the reader in it, from the
// reader's own permissions there. Read again every half minute as a background read.
orgsRouter.get('/:orgId/home', inOrg('org.view'), wrap((req, res) => {
  const at = Date.now();
  const scope = scopeFor(req.ctx, req.user, req);
  const orgId = orgOf(req).id;
  const [tile] = instanceTiles(req.ctx, { at, service: cachedServiceStatus(req.ctx, at), orgId });
  if (!tile) throw notFound('No such Unit Instance.');
  res.json({ at: new Date(at).toISOString(), overview: overviewOf(req, scope), tile, waiting: instanceWaiting(req.ctx, req.user, scope, orgId, tile, at) } satisfies InstanceHome);
}));

orgsRouter.patch('/:orgId', inOrg('org.settings', 'org.owners'), wrap((req, res) => {
  const body = parse(z.object({
    name: text(120).optional(),
    short_name: text(40).nullish(),
    settings: z.object({ vantageAccess: z.enum(['approval', 'notify']).optional() }).optional(),
  }), req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  const org = orgOf(req);
  // Whether Vantage support must ask is the Lead Unit Managers' decision; the name and short name are Unit Managers' too.
  if (body.settings && !orgCan(scope, 'org.owners', org.id)) throw forbidden('Only a Lead Unit Manager sets the Vantage access policy.', 'org_permission');
  if ((body.name !== undefined || body.short_name !== undefined) && !orgCan(scope, 'org.settings', org.id)) throw forbidden('Your Unit Instance role does not cover renaming it.', 'org_permission');
  res.json(updateOrganization(req.ctx, req.user, org.id, { name: body.name, short_name: body.short_name, settings: body.settings as { vantageAccess: 'approval' | 'notify' } | undefined }, ip(req)) satisfies PublicOrg);
}));

// Branding (ADR-0078): what its members see where they have not chosen; each null follows the service's. The mark is an
// image, read only once the caller is known to hold the permission, then checked, scanned and kept.
orgsRouter.get('/:orgId/brand', inOrg('org.view'), wrap((req, res) => res.json({ brand: orgBrand(req.ctx, orgOf(req).id) } satisfies BrandResponse)));
orgsRouter.put('/:orgId/brand', inOrg('org.settings'), wrap((req, res) => {
  const body = parse(z.object({ accent: z.unknown().optional(), density: z.unknown().optional(), textSize: z.unknown().optional() }).strict(), req.body);
  res.json({ brand: setOrgBrand(req.ctx, req.user, orgOf(req).id, body, ip(req)) } satisfies BrandResponse);
}));
orgsRouter.put('/:orgId/brand/mark', inOrg('org.settings'), express.raw({ type: () => true, limit: MARK_MAX_BYTES + 1024 }), wrap(async (req, res) => {
  const image = uploadedBytes(req.body);
  res.json({ brand: await uploadMark(req.ctx, req.user, req.sessionId, { scope: 'org', orgId: orgOf(req).id }, image, ip(req)) } satisfies BrandResponse);
}));
orgsRouter.delete('/:orgId/brand/mark', inOrg('org.settings'), wrap((req, res) => {
  res.json({ brand: removeMark(req.ctx, req.user, { scope: 'org', orgId: orgOf(req).id }, ip(req)) } satisfies BrandResponse);
}));

// Modules (ADR-0079): which the Unit Instance offers its people, which it leaves out, and which follow the service. A
// change sends its choices whole; a module it does not name follows the service.
orgsRouter.get('/:orgId/modules', inOrg('org.view'), wrap((req, res) => res.json({ modules: orgModules(req.ctx, orgOf(req).id) } satisfies ModulesResponse)));
orgsRouter.put('/:orgId/modules', inOrg('org.settings'), wrap((req, res) => {
  const body = parse(z.object({ modules: z.unknown() }).strict(), req.body);
  res.json({ modules: setOrgModules(req.ctx, req.user, orgOf(req).id, body.modules, ip(req)) } satisfies ModulesResponse);
}));

// Today's layout (ADR-0080): the panels its people see where they have not arranged their own; null follows the service's.
orgsRouter.get('/:orgId/today-layout', inOrg('org.view'), wrap((req, res) => res.json({ layout: orgTodayLayout(req.ctx, orgOf(req).id) } satisfies TodayLayoutResponse)));
orgsRouter.put('/:orgId/today-layout', inOrg('org.settings'), wrap((req, res) => {
  const body = parse(z.object({ layout: z.unknown() }).strict(), req.body);
  res.json({ layout: setOrgTodayLayout(req.ctx, req.user, orgOf(req).id, body.layout, ip(req)) } satisfies TodayLayoutResponse);
}));

// What the Unit Instance says to its members on Today: plain text, blank for none. Its history is the settings history's.
orgsRouter.put('/:orgId/welcome', inOrg('org.settings'), wrap((req, res) => {
  const body = parse(z.object({ message: text(WELCOME_MESSAGE_SENT_MAX) }), req.body);
  res.json({ message: setWelcomeMessage(req.ctx, req.user, orgOf(req).id, body.message, ip(req)) });
}));

// The Unit Instance's settings history (ADR-0053): who changed its name, its access policy and its work and report
// settings, when, and what each held before and after.
orgsRouter.get('/:orgId/settings/history', inOrg('org.view'), wrap((req, res) => {
  const q = parse(settingHistoryQuery, req.query);
  res.json(settingHistory(req.ctx, 'org', orgOf(req).id, { setting: q.setting, prefix: q.prefix, itemId: q.item, before: q.before }));
}));
orgsRouter.get('/:orgId/settings/latest', inOrg('org.view'), wrap((req, res) => {
  const { settings } = parse(latestSettingsQuery, req.query);
  res.json({ latest: latestChanges(req.ctx, 'org', orgOf(req).id, settings.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 40)) } satisfies LatestChanges);
}));
// A setting put back to what it held before one change in its history (ADR-0074). Who may is the setting's own rule:
// the name for Unit Managers, Vantage access for Lead Unit Managers, work and reports for those who configure them.
orgsRouter.post('/:orgId/settings/restore', inOrg('org.settings', 'org.owners', 'org.config'), wrap((req, res) => {
  const { change_id } = parse(z.object({ change_id: z.number().int().positive() }), req.body);
  const scope = scopeFor(req.ctx, req.user, req);
  const org = orgOf(req);
  res.json(restoreOrgSetting(req.ctx, req.user, org.id, change_id, (p) => orgCan(scope, p as OrgPermission, org.id), ip(req)) satisfies SettingRestored);
}));
// Drafts (ADR-0075): a change kept out of force until someone whose role covers it publishes the drafts together. Every
// member reads them; each setting takes its own permission to draft, publish or discard, as for putting a value back.
const orgHolds = (req: Request) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const org = orgOf(req);
  return (p: string) => orgCan(scope, p as OrgPermission, org.id);
};
orgsRouter.get('/:orgId/settings/drafts', inOrg('org.view'), wrap((req, res) => {
  res.json(listDrafts(req.ctx, 'org', orgOf(req).id, orgHolds(req)) satisfies SettingDrafts);
}));
orgsRouter.put('/:orgId/settings/drafts/:setting', inOrg('org.settings', 'org.owners', 'org.config'), wrap((req, res) => {
  const { value } = parse(z.object({ value: z.unknown() }), req.body ?? {});
  res.json(putDraft(req.ctx, req.user, 'org', orgOf(req).id, String(req.params.setting), value, orgHolds(req), ip(req)) satisfies SettingDraft);
}));
orgsRouter.delete('/:orgId/settings/drafts/:setting', inOrg('org.settings', 'org.owners', 'org.config'), wrap((req, res) => {
  res.json(discardDrafts(req.ctx, req.user, 'org', orgOf(req).id, String(req.params.setting), orgHolds(req), ip(req), seenFrom(req.query.seen)));
}));
orgsRouter.delete('/:orgId/settings/drafts', inOrg('org.settings', 'org.owners', 'org.config'), wrap((req, res) => {
  res.json(discardDrafts(req.ctx, req.user, 'org', orgOf(req).id, null, orgHolds(req), ip(req), seenFrom(req.query.seen)));
}));
orgsRouter.post('/:orgId/settings/drafts/publish', inOrg('org.settings', 'org.owners', 'org.config'), wrap((req, res) => {
  res.json(publishDrafts(req.ctx, req.user, 'org', orgOf(req).id, orgHolds(req), ip(req), seenFrom((req.body as { seen?: unknown } | undefined)?.seen)) satisfies SettingsPublished);
}));

// The Unit Instance's own announcements (ADR-0053): shown in the app to its members and in this console, from a start
// to an end. Lead Unit Managers and Unit Managers post them.
orgsRouter.get('/:orgId/announcements', inOrg('org.view'), wrap((req, res) => {
  res.json({ announcements: listAnnouncements(req.ctx, orgOf(req).id), most: ANNOUNCEMENTS_OPEN_MAX.org } satisfies AnnouncementsResponse);
}));
orgsRouter.post('/:orgId/announcements', inOrg('org.settings'), wrap((req, res) => {
  res.status(201).json({ announcement: postAnnouncement(req.ctx, req.user, orgOf(req).id, parse(announcementSchema, req.body), ip(req), requestName(req)) } satisfies AnnouncementAnswer);
}));
orgsRouter.patch('/:orgId/announcements/:id', inOrg('org.settings'), wrap((req, res) => {
  res.json({ announcement: editAnnouncement(req.ctx, req.user, orgOf(req).id, String(req.params.id), parse(announcementEditSchema, req.body ?? {}), ip(req)) } satisfies AnnouncementAnswer);
}));
orgsRouter.post('/:orgId/announcements/:id/withdraw', inOrg('org.settings'), wrap((req, res) => {
  res.json({ announcement: withdrawAnnouncement(req.ctx, req.user, orgOf(req).id, String(req.params.id), ip(req)) } satisfies AnnouncementAnswer);
}));

// Unit Instance roles: Lead Unit Managers assign them, never their own (ADR-0010)

/**
 * The Unit Instance's operations for its Unit Managers (ADR-0014): the version it runs, its last upgrade, its health, the
 * backup that holds it, its last restore, and what Vantage turned off for it. The service's own checks are Vantage
 * staff's: here they are one status.
 */
orgsRouter.get('/:orgId/operations', inOrg('org.view'), wrap((req, res) => {
  const [operations] = instanceOperations(req.ctx, { service: cachedServiceStatus(req.ctx), orgId: orgOf(req).id });
  if (!operations) throw notFound('No such Unit Instance.');
  // Vantage staff by name, as everywhere in this console; never their account ids. A failed migration by name, without
  // the database's error, which is the service's to read.
  const { reviewed, failed } = operations.upgrade.record ?? {};
  res.json({
    ...operations,
    upgrade: { ...operations.upgrade, record: operations.upgrade.record && { ...operations.upgrade.record, failed: failed ? { id: failed.id, name: failed.name } : null, reviewed: reviewed ? { at: reviewed.at, byName: reviewed.byName, note: reviewed.note } : null } },
    flags: operations.flags.map(({ set_by: _id, ...flag }) => flag),
  } satisfies OrgOperations);
}));

orgsRouter.get('/:orgId/roles', inOrg('org.view'), wrap((req, res) => {
  res.json({ holders: orgRoleHolders(req.ctx, orgOf(req).id), catalog: { roles: ORG_ROLES, permissions: ORG_PERMISSION_LIST } } satisfies OrgRoles);
}));

orgsRouter.post('/:orgId/roles', inOrg('org.owners'), wrap((req, res) => {
  const body = parse(z.object({ user_id: z.string().max(64), role: z.enum(ORG_ROLE_KEYS as [OrgRole, ...OrgRole[]]), expires_at: z.string().max(40).nullish() }), req.body);
  res.status(201).json({ holders: grantOrgRole(req.ctx, req.user, orgOf(req).id, body, ip(req)) } satisfies OrgRoleHolders);
}));

orgsRouter.delete('/:orgId/roles/:userId/:role', inOrg('org.owners'), wrap((req, res) => {
  res.json({ holders: revokeOrgRole(req.ctx, req.user, orgOf(req).id, String(req.params.userId), String(req.params.role), ip(req)) } satisfies OrgRoleHolders);
}));

// Members

const membersQuery = z.object({
  q: z.string().optional(),
  unit: z.string().max(64).optional(),
  cursor: z.string().max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(ORG_MEMBERS_PAGE).optional(),
});

/** The members, a page at a time: `more` and `next` say whether another page follows and where it starts. */
orgsRouter.get('/:orgId/members', inOrg('org.members', 'org.owners', 'org.roles'), wrap((req, res) => {
  const q = parse(membersQuery, req.query);
  res.json(orgMembers(req.ctx, orgOf(req).id, { q: (q.q ?? '').slice(0, 60), unitId: q.unit || null, cursor: q.cursor || null, limit: q.limit }));
}));

const memberOf = (req: Request) => {
  const userId = String(req.params.userId);
  if (!isOrgMember(req.ctx, orgOf(req).id, userId)) throw notFound('No such member of this Unit Instance.');
  return userId;
};

/** "Why can they?": every grant behind what a member can do in the organization's units. */
orgsRouter.get('/:orgId/members/:userId/why', inOrg('org.members', 'org.owners', 'org.roles', 'org.audit'), wrap((req, res) => {
  const org = orgOf(req);
  const userId = memberOf(req);
  const units = (req.ctx.db.prepare('SELECT id FROM units WHERE org_id = ?').all(org.id) as Array<{ id: string }>).map((u) => u.id);
  const orgRoles = orgRoleHolders(req.ctx, org.id).filter((h) => h.user_id === userId).map((h) => ({ role: h.role, label: ORG_ROLES[h.role].label, expires_at: h.expires_at, granted_by_name: h.granted_by_name }));
  res.json({ units: explainAccess(req.ctx, userId, units), orgRoles } satisfies MemberExplanation);
}));

/**
 * Where a member has served in this Unit Instance, and when (ADR-0009): its own units only. A former member's history
 * is still this instance's to read; which other commands they served in is not.
 */
orgsRouter.get('/:orgId/members/:userId/history', inOrg('org.members', 'org.audit'), wrap((req, res) => {
  const org = orgOf(req);
  const userId = String(req.params.userId);
  const history = membershipHistory(req.ctx, userId, [org.id]);
  if (!history.length && !isOrgMember(req.ctx, org.id, userId)) throw notFound('No such member of this Unit Instance.');
  res.json({ history } satisfies MemberHistory);
}));

orgsRouter.post('/:orgId/members/:userId/unlock', inOrg('org.members'), wrap((req, res) => {
  const userId = memberOf(req);
  // An unlock lets guessing start again. On an account that also serves in another Unit Instance, or runs the service,
  // that is not this Unit Instance's to allow: the lock lapses on its own, a reset link lifts it, or Vantage support does.
  if (userId !== req.user.id && authorityBeyond(req.ctx, userId, orgOf(req).id)) throw forbidden('This account also holds authority outside this Unit Instance. Its lock lifts by itself, with a password reset link, or through Vantage support.', 'cross_instance');
  res.json({ ok: true, unlocked: unlockAccount(req.ctx, userId, req.user.id, ip(req)) } satisfies AccountUnlocked);
}));

orgsRouter.post('/:orgId/members/:userId/logout', inOrg('org.members'), wrap((req, res) => {
  const userId = memberOf(req);
  const org = orgOf(req);
  // Ending sessions only ever protects an account, so any Unit Instance the person serves in may do it. They are told,
  // and so is every other instance they serve in, since the sessions it ended were theirs too.
  const revoked = invalidateUserSessions(req.ctx, userId);
  audit(req.ctx, { actor_id: req.user.id, action: 'force_logout', entity: 'user', entity_id: userId, subject_id: userId, org_id: org.id, detail: `sessions revoked: ${revoked}`, ip: ip(req) });
  tellOtherInstances(req.ctx, userId, org.id, `ended this account's sessions (${revoked})`);
  if (userId !== req.user.id) notify(req.ctx, userId, { kind: 'security', orgId: org.id, title: `${org.name} signed you out everywhere`, message: 'Sign in again to carry on. If you did not expect this, ask your Unit Manager why.', actionUrl: '/settings' });
  res.json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

orgsRouter.delete('/:orgId/members/:userId', inOrg('org.members'), wrap((req, res) => {
  res.json(removeFromOrg(req.ctx, req.user, orgOf(req).id, memberOf(req), ip(req)) satisfies OrgMemberRemoved);
}));

const accountRoster = express.raw({ type: () => true, limit: '5mb' });
/**
 * inOrg and the console's confirmation asked again after a wait (ADR-0035): the session still live and confirmed, the
 * Unit Instance still there, and the caller still holding one of the permissions in it. The caller as they stand now.
 */
function stillInOrg(req: Request, ...permissions: OrgPermission[]): SessionUser {
  const live = liveSession(req.ctx, req.sessionId, req.user.id);
  const user = live ? currentSessionUser(req.ctx, req.user.id) : null;
  if (!live || !user) throw unauthorized();
  if (!live.sudoUntil || new Date(live.sudoUntil).getTime() < Date.now()) throw new HttpError(403, 'Confirm your password to continue.', 'sudo_required');
  const orgId = String(req.params.orgId);
  const scope = scopeFor(req.ctx, user);
  if (!getOrg(req.ctx, orgId) || !scope.orgs[orgId]) throw notFound('No such Unit Instance.');
  if (!permissions.some((p) => orgCan(scope, p, orgId))) throw forbidden('Your access changed while this was being prepared. Try again.', 'access_changed');
  return user;
}

/**
 * A roster somebody uploads is a file like any other: it is scanned before anything reads it, and where the instance
 * accepts only scanned files (VANTAGE_SCAN_REQUIRED) one that could not be scanned is refused (register:
 * c13-roster-import-skips-required-scan). The scan awaits, so the caller is checked again as they stand afterwards.
 */
const scanRoster = (name: (req: Request) => string, ...permissions: OrgPermission[]) => wrap(async (req, _res, next) => {
  const body = Buffer.isBuffer(req.body) ? req.body : typeof req.body === 'string' ? Buffer.from(req.body, 'utf8') : Buffer.alloc(0);
  if (!body.length) return next();
  try { await scanUpload(req.ctx.config.intake, body, name(req)); }
  catch (e) {
    if (e instanceof MalwareRejected) audit(req.ctx, { actor_id: req.user.id, action: 'upload_rejected', entity: 'organization', entity_id: orgOf(req).id, org_id: orgOf(req).id, detail: `roster rejected by the malware scanner: ${e.finding}`.slice(0, 300), ip: ip(req) });
    throw e;
  }
  const live = liveSession(req.ctx, req.sessionId, req.user.id);
  const user = live ? currentSessionUser(req.ctx, req.user.id) : null;
  if (!live || !user) throw unauthorized();
  const scope = scopeFor(req.ctx, user);
  const orgId = String(req.params.orgId);
  if (!getOrg(req.ctx, orgId) || !scope.orgs[orgId]) throw notFound('No such Unit Instance.');
  if (!permissions.some((p) => orgCan(scope, p, orgId))) throw forbidden('Your access changed while this was being prepared. Try again.', 'access_changed');
  next();
});
const uploadName = (req: Request, fallback: string) => { let name = String(req.get('x-vantage-filename') || fallback); try { name = decodeURIComponent(name); } catch {} return name.slice(0, 200); };

orgsRouter.post('/:orgId/accounts/import', inOrg('org.members'), accountRoster, scanRoster((req) => uploadName(req, 'roster.xlsx'), 'org.members'), wrap(async (req, res) => {
  const org = orgOf(req);
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buffer.length) throw badRequest('Choose a roster file.');
  refuseBackup(buffer);
  let filename = String(req.get('x-vantage-filename') || 'roster.xlsx');
  try { filename = decodeURIComponent(filename); } catch {}
  const rows = readRoster(buffer, filename.slice(0, 200));
  if (req.query.apply !== '1') return res.json(planAccounts(req.ctx, org.id, rows) satisfies AccountPlan);
  const result = await applyAccounts(req.ctx, req.user, org.id, rows, ip(req), {
    stillAllowed: () => stillInOrg(req, 'org.members'),
    recorded: (made) => {
      audit(req.ctx, { actor_id: req.user.id, action: 'accounts_imported', entity: 'organization', entity_id: org.id, org_id: org.id, detail: `${made.created} created; ${made.counts.exists} already existed; ${made.counts.error} skipped; ${made.counts.new_units} new units; ${made.withheld.length} roles held back until the account signs in as its own`, ip: ip(req) });
    },
  });
  res.json(result satisfies AccountImport);
}));

orgsRouter.get('/:orgId/accounts/sign-in-details', inOrg('org.members'), wrap((req, res) => res.json(signInAudience(req.ctx, req.user.id, orgOf(req).id) satisfies SignInAudience)));

orgsRouter.post('/:orgId/accounts/sign-in-details', inOrg('org.members'), wrap(async (req, res) => {
  const ctx = req.ctx;
  const { userIds } = parse(z.object({ userIds: z.array(z.string().max(64)).min(1).max(MAX_SIGN_IN_BATCH) }), req.body);
  if (!ctx.mailer.enabled) throw badRequest('Email is not set up on Vantage right now. Contact Vantage support.');
  const results = [];
  for (const id of [...new Set(userIds)]) results.push(await sendSignInDetails(ctx, req.user, id, orgOf(req).id, ip(req)));
  res.json({ results } satisfies SignInResults);
}));

// Units

orgsRouter.get('/:orgId/units', inOrg('org.view'), wrap((req, res) => res.json({ units: orgUnits(req.ctx, orgOf(req).id) } satisfies OrgUnits)));

orgsRouter.post('/:orgId/units/:unitId/leader', inOrg('org.units'), wrap((req, res) => {
  const { user_id } = parse(z.object({ user_id: z.string().max(64) }), req.body);
  res.json(setUnitLeader(req.ctx, req.user, orgOf(req).id, String(req.params.unitId), user_id, ip(req)) satisfies SessionsRevoked);
}));

// Personnel feed

const rosterBody = express.text({ type: ['text/*', 'application/json'], limit: '32mb' });

orgsRouter.get('/:orgId/personnel', inOrg('org.personnel'), wrap((req, res) => res.json({ ...rosterStats(req.ctx, orgOf(req).id), sourcedFields: SOURCED_FIELDS } satisfies RosterStats)));
orgsRouter.get('/:orgId/personnel/divergence', inOrg('org.personnel'), wrap((req, res) => res.json(divergence(req.ctx, orgOf(req).id) satisfies RosterDivergence)));

orgsRouter.post('/:orgId/personnel/sync', inOrg('org.personnel'), rosterBody, scanRoster(() => 'roster.csv', 'org.personnel'), wrap((req, res) => {
  const ctx = req.ctx;
  const org = orgOf(req);
  const apply = String(req.query.apply || '') === '1';
  const source = String(req.query.source || 'roster').slice(0, 60).trim() || 'roster';
  const text = typeof req.body === 'string' ? req.body : '';
  if (!text.trim()) throw badRequest('Post the roster extract as the request body.');
  refuseBackup(text);
  const confirmSeparations = apply && String(req.query.confirm_separations || '') === '1';
  const parsed = parseRoster(text);
  const plan = holdBackRoleHolders(ctx, planSync(ctx, org.id, parsed.rows, source, parsed.rejected, confirmSeparations), orgCan(scopeFor(ctx, req.user, req), 'org.owners', org.id));
  if (!apply) {
    audit(ctx, { actor_id: req.user.id, action: 'personnel_sync_planned', org_id: org.id, detail: `${source}: ${plan.rowsSeen} rows`, ip: ip(req) });
    return res.json({ applied: false, plan: summarizePlan(plan) } satisfies PersonnelSync);
  }
  if (plan.massSeparation) {
    throw badRequest(
      `That extract would separate ${plan.massSeparation.count} of ${plan.massSeparation.activeBefore} people on the roster. If the extract really is the whole Unit Instance, re-send it with confirm_separations=1.`,
      { code: 'mass_separation', massSeparation: plan.massSeparation },
    );
  }
  const { runId } = applySync(ctx, plan, req.user.id);
  res.json({ applied: true, runId, plan: summarizePlan(plan) } satisfies PersonnelSync);
}));

orgsRouter.post('/:orgId/personnel/link', inOrg('org.personnel'), wrap((req, res) => {
  const ctx = req.ctx;
  const org = orgOf(req);
  const { user_id, edipi } = parse(z.object({ user_id: z.string().max(64), edipi: z.string().max(32).nullable() }), req.body);
  if (!isOrgMember(ctx, org.id, user_id)) throw badRequest('Link only members of this Unit Instance.');
  // The EDIPI is how an account signs in with a CAC. Somebody else's account that also serves in another Unit Instance,
  // or that runs the service, carries authority beyond this one: re-keying its sign-in is not this organization's to do,
  // or one Unit Instance's Unit Manager could sign in as a leader of another (ADR-0008).
  if (user_id !== req.user.id && authorityBeyond(ctx, user_id, org.id)) throw forbidden('This account also holds authority outside this Unit Instance, so its EDIPI cannot be changed from here.', 'cross_instance');
  // A Unit Instance role is authority over this instance itself. Re-keying the sign-in of someone who holds one is the
  // Lead Unit Managers' call, or a Unit Manager could link their own card to a Lead Unit Manager's account (ADR-0010).
  if (user_id !== req.user.id && !orgCan(scopeFor(ctx, req.user, req), 'org.owners', org.id)
    && ctx.db.prepare('SELECT 1 FROM org_roles WHERE org_id = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?)').get(org.id, user_id, now())) {
    throw forbidden('This person holds a Unit Instance role. Only a Lead Unit Manager links or changes their CAC.', 'org_permission');
  }
  const current = ctx.db.prepare('SELECT edipi, edipi_verified_at FROM users WHERE id = ?').get(user_id) as { edipi: string | null; edipi_verified_at: string | null } | undefined;
  const before = current?.edipi ?? null;
  // Once the person's own card has proven an EDIPI, it is their sign-in key: no Unit Manager moves it, not even their
  // own, or one could free their card's EDIPI and link it to somebody else's account to sign in as them (ADR-0009).
  // Vantage support corrects a proven EDIPI, on the record.
  if (before && current?.edipi_verified_at && edipi !== before) throw forbidden('This EDIPI was proven by the person’s own card. Only Vantage support changes it.', 'edipi_verified');
  if (edipi !== null) {
    if (!isEdipi(edipi)) throw badRequest('An EDIPI is exactly ten digits.', { fieldErrors: { edipi: 'Ten digits.' } });
    const taken = ctx.db.prepare('SELECT id FROM users WHERE edipi = ? AND id <> ?').get(edipi, user_id) as { id: string } | undefined;
    if (taken) throw badRequest('Another account already carries that EDIPI.', { fieldErrors: { edipi: 'Already linked to another account.' } });
  }
  ctx.db.prepare("UPDATE users SET edipi = ?, edipi_verified_at = CASE WHEN edipi IS ? THEN edipi_verified_at END, identity_source = CASE WHEN ? IS NULL THEN 'local' ELSE identity_source END, updated_at = ? WHERE id = ?").run(edipi, edipi, edipi, now(), user_id);
  // Somebody else's changed sign-in key ends the sessions opened under the old one, and they are told: a card they do not
  // hold now signing in as them is something only they would notice.
  const revoked = edipi !== before && user_id !== req.user.id ? invalidateUserSessions(ctx, user_id) : 0;
  audit(ctx, { actor_id: req.user.id, action: edipi ? 'personnel_link' : 'personnel_unlink', entity: 'users', entity_id: user_id, subject_id: user_id, org_id: org.id, detail: `${edipi ? `EDIPI ${edipi}` : 'EDIPI cleared'}; sessions revoked: ${revoked}`, ip: ip(req) });
  if (edipi !== before && user_id !== req.user.id) {
    notify(ctx, user_id, { kind: 'security', orgId: org.id, title: edipi ? 'A CAC was linked to your account' : 'The CAC link on your account was removed', message: `${org.name} ${edipi ? `linked the card with DoD ID ending ${edipi.slice(-4)}` : 'removed the card link'}. If that is not your card, contact your Unit Manager or Vantage support.`, actionUrl: '/settings' });
  }
  res.json({ ok: true } satisfies Ok);
}));

// Retention and holds

orgsRouter.get('/:orgId/retention', inOrg('org.retention', 'org.holds'), wrap((req, res) => {
  const org = orgOf(req);
  res.json({ schedules: listSchedules(req.ctx, org.id), retainableTypes: RETAINABLE_TYPES, holdableTypes: HOLDABLE_TYPES, holds: namedHolds(req.ctx, org.id), history: dispositionHistory(req.ctx, org.id, 50) } satisfies OrgRetention);
}));

orgsRouter.put('/:orgId/retention/schedule', inOrg('org.retention'), wrap((req, res) => {
  const body = parse(z.object({
    record_type: z.string().max(40),
    retain_days: z.coerce.number().int().min(1).max(36_500),
    disposition: z.enum(['destroy', 'anonymize', 'review']),
    authority: text(300).nullable().optional(),
    notes: text(1000).nullable().optional(),
    enabled: z.boolean().optional(),
  }), req.body);
  res.json(saveSchedule(req.ctx, orgOf(req).id, body, req.user.id) satisfies RetentionSchedule);
}));

orgsRouter.post('/:orgId/retention/run', inOrg('org.retention'), wrap((req, res) => {
  const apply = String(req.query.apply || '') === '1';
  const result = runDisposition(req.ctx, { orgId: orgOf(req).id, dryRun: !apply, actorId: req.user.id });
  res.json({ applied: apply && !result.blocked, ...result } satisfies DispositionRunResult);
}));

/** Whom a hold may name, by name, whoever has left among them: a Records Officer places holds and does not hold the member list. */
orgsRouter.get('/:orgId/holds/people', inOrg('org.holds'), wrap((req, res) => {
  const { q } = parse(z.object({ q: z.string().max(120).optional() }), req.query);
  res.json(holdPeople(req.ctx, orgOf(req).id, q ?? '') satisfies HoldPeople);
}));

orgsRouter.post('/:orgId/holds', inOrg('org.holds'), wrap((req, res) => {
  const body = parse(z.object({
    scope: z.enum(['instance', 'user', 'record_type']),
    subject_id: z.string().max(64).nullable().optional(),
    record_type: z.string().max(40).nullable().optional(),
    reason: text(1000).min(1),
  }), req.body);
  res.json(placeHold(req.ctx, orgOf(req).id, body, req.user.id) satisfies LegalHold);
}));

orgsRouter.delete('/:orgId/holds/:id', inOrg('org.holds'), wrap((req, res) => {
  releaseHold(req.ctx, orgOf(req).id, String(req.params.id), req.user.id);
  res.json({ ok: true } satisfies Ok);
}));

// Privacy, audit, export

orgsRouter.get('/:orgId/privacy/inventory', inOrg('org.privacy'), wrap((req, res) => {
  const inventory = buildInventory(req.ctx, orgOf(req).id);
  if (String(req.query.format || '') === 'markdown') { res.type('text/markdown').send(inventoryMarkdown(inventory)); return; }
  res.json(inventory satisfies Inventory);
}));

/**
 * The Unit Instance's trail (ADR-0012): its own entries and its units', filtered and paged on the server like the
 * platform's, so nothing older than a page is out of reach. A unit filter names one of its own units. A person filter
 * only narrows the trail: an id it holds nothing for, whoever's, is the same empty page, so its body tells nobody where
 * else a person is (how long it takes is not hidden, ADR-0050).
 */
const orgAuditQuery = auditQuery.extend({ unit: z.string().trim().max(64).optional() });

function orgTrail(req: Request, unit?: string): AuditTrail {
  const org = orgOf(req);
  if (unit && !req.ctx.db.prepare('SELECT 1 FROM units WHERE id = ? AND org_id = ?').get(unit, org.id)) throw notFound('No such unit in this Unit Instance.');
  const own = orgAuditWhere(req.ctx, org.id);
  return {
    where: `${own.where}${unit ? ' AND al.unit_id = ?' : ''}`,
    params: [...own.params, ...(unit ? [unit] : [])],
    hideCacUsernames: true,
    hideOthersAddresses: true,
    columns: `u.first_name || ' ' || u.last_name AS actor_name, ${SUBJECT_NAME} AS subject_name, (SELECT 1 FROM platform_roles p WHERE p.user_id = al.actor_id LIMIT 1) AS actor_is_staff`,
    names: true,
  };
}

/**
 * Verifying the chain reads the whole service's trail, so an instance's page reuses the service's answer for a minute
 * (recentChainCheck): a filter applied again and again is not a full verification each time.
 */
function instanceChain(req: Request, trail: AuditTrail) {
  const { ok } = recentChainCheck(req.ctx);
  const { n } = req.ctx.db.prepare(`SELECT COUNT(*) AS n FROM audit_log al WHERE ${trail.where}`).get(...trail.params) as { n: number };
  return { ok, count: n, ...(ok ? {} : { reason: 'An entry in the audit trail does not match the chain' }) };
}

// The Unit Instance's newest trail entries for the home's Recent activity tile (ADR-0054): no EDIPI, no address.
orgsRouter.get('/:orgId/activity', inOrg('org.audit'), wrap((req, res) => {
  const own = orgAuditWhere(req.ctx, orgOf(req).id);
  res.json({ items: activityFeed(req.ctx, own) } satisfies ActivityFeed);
}));

// The Unit Instance's counts day by day for the home's Trends tile (ADR-0054). Counts and dates only.
orgsRouter.get('/:orgId/trends', inOrg('org.view'), wrap((req, res) => {
  res.json(instanceTrend(req.ctx, orgOf(req).id, parse(trendQuery, req.query).days) satisfies Trend<InstanceDay>);
}));

orgsRouter.get('/:orgId/audit', inOrg('org.audit'), wrap((req, res) => {
  const q = parse(orgAuditQuery, req.query);
  const limit = q.limit ?? 200;
  const trail = orgTrail(req, q.unit);
  const rows = auditRows(req.ctx, trail, q, limit + 1);
  const page = rows.slice(0, limit);
  const whole = q.before ? null : q.unit ? orgTrail(req) : trail;
  res.json({
    rows: page,
    next: rows.length > limit ? page.at(-1)!.seq : null,
    // The chain's state on the first page only, not on every page back. The chain is the whole service's, so a Unit
    // Instance is told whether it holds and how many of the entries are its own, never the service's count or which
    // entry broke it, which may be another instance's. The action list, the whole trail's, comes with a first page that
    // nothing narrows but one person at most (carriesActionList).
    chain: whole ? instanceChain(req, whole) : null,
    actions: whole && carriesActionList(q) ? auditActions(req.ctx, whole) : null,
  } satisfies AuditPage);
}));

const ORG_AUDIT_CSV_COLUMNS = AUDIT_CSV_COLUMNS.flatMap((c) => (c === 'entity_id' ? [c, 'unit_id'] : [c]));
/** The Unit Instance's trail as a file, for its commander or an inspector. Downloading it is itself in the trail. */
orgsRouter.get('/:orgId/audit/export', inOrg('org.audit'), wrap(async (req, res) => {
  const org = orgOf(req);
  const format = String(req.query.format || 'csv') === 'json' ? 'json' : 'csv';
  const q = parse(orgAuditQuery.omit({ before: true, limit: true }), req.query);
  const trail = orgTrail(req, q.unit);
  // Counted before it waits, so a file too large is refused at once, and counted again at its turn.
  assertAuditExportFits(req.ctx, trail, q);
  // One person is named by their id, never a name or a username: a username Vantage made from a card is an EDIPI.
  const filter = auditFilterLabel({ action: q.action, category: q.category, q: q.q, from: q.from, to: q.to, unit: q.unit, person: q.person });
  await sendExport(req, res, {
    authority: { org: org.id, permissions: ['org.audit'] },
    draw: async (spool) => {
      const rows = await drawAuditFile(req.ctx, trail, q, spool, { format, columns: ORG_AUDIT_CSV_COLUMNS, head: { exportedAt: now(), organization: { id: org.id, name: org.name }, filter: q } });
      return {
        filename: `vantage-${org.slug.toLowerCase()}-audit-${todayOf(req.ctx, req.user)}.${format}`,
        contentType: format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'organization_audit_exported', entity: 'audit_log', org_id: org.id, detail: `${rows} rows as ${format}${filter ? `; ${filter}` : ''}`, ip: ip(req) }),
      };
    },
  });
}));

orgsRouter.get('/:orgId/export', inOrg('org.export'), wrap(async (req, res) => {
  const org = orgOf(req);
  await sendExport(req, res, {
    authority: { org: org.id, permissions: ['org.export'] },
    draw: async (spool) => {
      await spool.write(JSON.stringify(exportOrganization(req.ctx, org.id)));
      return {
        filename: `vantage-${org.slug.toLowerCase()}-${todayOf(req.ctx, req.user)}.json`, contentType: 'application/json; charset=utf-8',
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'organization_export', entity: 'organization', entity_id: org.id, org_id: org.id, ip: ip(req) }),
      };
    },
  });
}));

/**
 * The Unit Instance's roster as a spreadsheet, for its S-1: who serves where, in which billet and with which roles. No
 * EDIPI, no email address, and nothing anyone recorded. Downloading it is in the trail.
 */
orgsRouter.get('/:orgId/roster.csv', inOrg('org.export'), wrap(async (req, res) => {
  const org = orgOf(req);
  await sendExport(req, res, {
    authority: { org: org.id, permissions: ['org.export'] },
    draw: async (spool) => {
      const holders = orgRoleHolders(req.ctx, org.id);
      const rows = allOrgMembers(req.ctx, org.id).flatMap((m) => {
        const person = m as unknown as { username: string; first_name: string; last_name: string; rank_abbr: string | null; active: number; units: Array<{ unit_id: string; unit: string; billet: string | null; is_primary: number; roles: string | null }> };
        const instanceRoles = holders.filter((h) => h.user_id === m.id).map((h) => ORG_ROLES[h.role].label).join('; ');
        const base = { last_name: person.last_name, first_name: person.first_name, rank: person.rank_abbr ?? '', username: isCardUsername(person.username) ? '' : person.username, status: person.active ? 'active' : 'off', unit_instance_roles: instanceRoles };
        return person.units.length
          ? person.units.map((u) => ({ ...base, unit_id: u.unit_id, unit: u.unit, billet: u.billet ?? '', primary: u.is_primary ? 'yes' : '', unit_roles: u.roles ?? '' }))
          : [{ ...base, unit_id: '', unit: '', billet: '', primary: '', unit_roles: '' }];
      });
      await spool.write(rowsToCsv(rows, ['last_name', 'first_name', 'rank', 'username', 'status', 'unit_id', 'unit', 'billet', 'primary', 'unit_roles', 'unit_instance_roles']));
      return {
        filename: `vantage-${org.slug.toLowerCase()}-roster-${todayOf(req.ctx, req.user)}.csv`, contentType: 'text/csv; charset=utf-8',
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'organization_roster_exported', entity: 'organization', entity_id: org.id, org_id: org.id, detail: `${rows.length} rows`, ip: ip(req) }),
      };
    },
  });
}));

// Unit roles: defined and granted through /api/org, listed here across the whole Unit Instance

/**
 * Every unit role in the Unit Instance's units, who holds it, and whether the caller may change it. The roles are
 * defined, granted and revoked through the same calls the app's Team page makes (/api/org), which decide each one.
 */
orgsRouter.get('/:orgId/unit-roles', inOrg('org.roles', 'org.members', 'org.owners'), wrap((req, res) => {
  const ctx = req.ctx;
  const org = orgOf(req);
  const scope = scopeFor(ctx, req.user, req);
  const roles = ctx.db.prepare('SELECT r.* FROM roles r JOIN units u ON u.id = r.unit_id WHERE u.org_id = ? AND u.active = 1 ORDER BY r.unit_id, r.position DESC, r.name').all(org.id) as Array<RoleRow & { created_at: string }>;
  const holders = ctx.db.prepare(`SELECT mr.role_id, mr.user_id, mr.expires_at, us.username, us.first_name, us.last_name, rk.abbr AS rank_abbr
      FROM member_roles mr JOIN roles r ON r.id = mr.role_id JOIN units u ON u.id = r.unit_id JOIN users us ON us.id = mr.user_id LEFT JOIN ranks rk ON rk.id = us.rank_id
     WHERE u.org_id = ? AND u.active = 1 AND us.active = 1 AND (mr.expires_at IS NULL OR mr.expires_at > ?) ORDER BY us.last_name, us.first_name`).all(org.id, now()) as Array<{ role_id: string; user_id: string; expires_at: string | null; username: string; first_name: string; last_name: string; rank_abbr: string | null }>;
  const byRole = new Map<string, typeof holders>();
  for (const h of holders) byRole.set(h.role_id, [...(byRole.get(h.role_id) || []), h]);
  res.json({
    roles: roles.map((r) => ({ ...r, editable: canManageRoleDefinition(ctx, req.user, scope, r), holders: (byRole.get(r.id) || []).map(({ role_id: _r, ...h }) => h) })),
    template: ROLE_TEMPLATE,
  } satisfies UnitRoles);
}));

// Unit configuration (ADR-0012): billets, duty types, training requirements, error report types, work and report settings

orgsRouter.get('/:orgId/configuration', inOrg('org.view'), wrap((req, res) => res.json(unitConfiguration(req.ctx, orgOf(req).id) satisfies Configuration)));

const billetBody = z.object({ unit_id: z.string().max(64).nullish(), title: text(80).optional(), code: text(20).nullish(), description: text(300).nullish(), active: z.boolean().optional() });
const dutyTypeBody = z.object({ code: text(20).optional(), name: text(60).optional(), description: text(300).nullish(), active: z.boolean().optional() });
const errorTypeBody = z.object({ code: text(20).optional(), name: text(80).optional(), description: text(300).nullish(), active: z.boolean().optional() });
const trainingTypes = TRAINING_TYPES as unknown as [(typeof TRAINING_TYPES)[number], ...Array<(typeof TRAINING_TYPES)[number]>];
// Said in the words saveTrainingRequirement uses for the same limit, since a value past it is refused here first.
const MONTHS = '1 to 120 months.';
const intervalMonths = z.number().int(MONTHS).min(1, MONTHS).max(120, MONTHS).nullish();
const requirementBody = z.object({
  unit_id: z.string().max(64).nullish(), title: text(120).optional(), type: z.enum(trainingTypes).optional(), course_code: text(40).nullish(),
  interval_months: intervalMonths, description: text(300).nullish(), active: z.boolean().optional(),
});

orgsRouter.post('/:orgId/billets', inOrg('org.config'), wrap((req, res) => {
  res.status(201).json(saveBillet(req.ctx, req.user, orgOf(req).id, parse(billetBody.required({ title: true }), req.body), undefined, ip(req)) satisfies Billet);
}));
orgsRouter.patch('/:orgId/billets/:id', inOrg('org.config'), wrap((req, res) => {
  res.json(saveBillet(req.ctx, req.user, orgOf(req).id, parse(billetBody, req.body), String(req.params.id), ip(req)) satisfies Billet);
}));

orgsRouter.post('/:orgId/duty-types', inOrg('org.config'), wrap((req, res) => {
  res.status(201).json(saveDutyType(req.ctx, req.user, orgOf(req).id, parse(dutyTypeBody.required({ name: true }), req.body), undefined, ip(req)) satisfies DutyType);
}));
orgsRouter.post('/:orgId/duty-types/standard', inOrg('org.config'), wrap((req, res) => res.json(addStandardDutyTypes(req.ctx, req.user, orgOf(req).id, ip(req)) satisfies AddedStandard)));
orgsRouter.patch('/:orgId/duty-types/:id', inOrg('org.config'), wrap((req, res) => {
  res.json(saveDutyType(req.ctx, req.user, orgOf(req).id, parse(dutyTypeBody, req.body), String(req.params.id), ip(req)) satisfies DutyType);
}));

/** The financial error reports the Unit Instance files (ADR-0021). */
orgsRouter.post('/:orgId/error-report-types', inOrg('org.config'), wrap((req, res) => {
  res.status(201).json(saveErrorReportType(req.ctx, req.user, orgOf(req).id, parse(errorTypeBody.required({ name: true }), req.body), undefined, ip(req)) satisfies ErrorReportType);
}));
orgsRouter.post('/:orgId/error-report-types/standard', inOrg('org.config'), wrap((req, res) => res.json(addStandardErrorReportTypes(req.ctx, req.user, orgOf(req).id, ip(req)) satisfies AddedStandard)));
orgsRouter.patch('/:orgId/error-report-types/:id', inOrg('org.config'), wrap((req, res) => {
  res.json(saveErrorReportType(req.ctx, req.user, orgOf(req).id, parse(errorTypeBody, req.body), String(req.params.id), ip(req)) satisfies ErrorReportType);
}));

orgsRouter.post('/:orgId/training-requirements', inOrg('org.config'), wrap((req, res) => {
  res.status(201).json(saveTrainingRequirement(req.ctx, req.user, orgOf(req).id, parse(requirementBody.required({ title: true }), req.body), undefined, ip(req)) satisfies TrainingRequirement);
}));
orgsRouter.patch('/:orgId/training-requirements/:id', inOrg('org.config'), wrap((req, res) => {
  res.json(saveTrainingRequirement(req.ctx, req.user, orgOf(req).id, parse(requirementBody, req.body), String(req.params.id), ip(req)) satisfies TrainingRequirement);
}));

const periods = REPORT_PERIODS as unknown as [PeriodKey, ...PeriodKey[]];
orgsRouter.patch('/:orgId/configuration/settings', inOrg('org.config'), wrap((req, res) => {
  const body = parse(z.object({
    work: z.object({ claimExpiryHours: z.number().int(), resolveBySecondPerson: z.boolean() }).partial().optional(),
    reports: z.object({ defaultPeriod: z.enum(periods) }).partial().optional(),
  }), req.body);
  res.json(updateUnitSettings(req.ctx, req.user, orgOf(req).id, body, ip(req)) satisfies UnitSettings);
}));

/** Duty scoring: a new version, checked again in the service against the duty types in use. */
const keysOf = <T extends ReadonlyArray<{ key: string }>>(list: T) => list.map((x) => x.key) as unknown as [T[number]['key'], ...Array<T[number]['key']>];
const scoringBody = z.object({
  effective_from: auditDay,
  note: z.string().max(SCORING_LIMITS.note),
  rules: z.array(z.object({
    duty_type_id: z.string().max(64),
    method: z.enum(keysOf(SCORING_METHODS)),
    points: z.number().nullish().transform((v) => v ?? null),
    bands: z.array(z.object({ from_hours: z.number(), points: z.number() })).max(SCORING_LIMITS.bands).nullish().transform((v) => v ?? null),
  })).max(SCORING_LIMITS.rules),
  multipliers: z.array(z.object({ condition: z.enum(keysOf(SCORING_CONDITIONS)), factor: z.number() })).max(SCORING_CONDITIONS.length),
  combine: z.enum(keysOf(SCORING_COMBINE)),
});
orgsRouter.post('/:orgId/duty-scoring', inOrg('org.config'), wrap((req, res) => {
  res.status(201).json(publishScoringPolicy(req.ctx, req.user, orgOf(req).id, parse(scoringBody, req.body), ip(req)) satisfies ScoringPolicy);
}));
orgsRouter.post('/:orgId/duty-scoring/:id/withdraw', inOrg('org.config'), wrap((req, res) => {
  res.json(withdrawScoringPolicy(req.ctx, req.user, orgOf(req).id, String(req.params.id), ip(req)) satisfies ScoringPolicy);
}));

// Guidance on file for the case diagnoser (ADR-0022): the command's approved SOPs and validated SME workflows, the examples
// its unit leaders validated, and, read-only, the official guidance the service keeps for everyone.
orgsRouter.get('/:orgId/case-guidance', inOrg('org.view'), wrap((req, res) => {
  res.json(orgGuidance(req.ctx, req.user, scopeFor(req.ctx, req.user, req), orgOf(req).id) satisfies OrgCaseGuidance);
}));
orgsRouter.post('/:orgId/case-guidance', inOrg('org.config'), wrap((req, res) => {
  res.status(201).json(addOrgGuidance(req.ctx, req.user, orgOf(req).id, parse(guidanceInputSchema, req.body) as GuidanceInput, ip(req)) satisfies GuidanceRecord);
}));
orgsRouter.post('/:orgId/case-guidance/:id/retire', inOrg('org.config'), wrap((req, res) => {
  res.json(retireOrgGuidance(req.ctx, req.user, orgOf(req).id, String(req.params.id), parse(retireSchema, req.body).reason, ip(req)) satisfies GuidanceRecord);
}));

orgsRouter.get('/:orgId/configuration/export', inOrg('org.export'), wrap(async (req, res) => {
  const org = orgOf(req);
  await sendExport(req, res, {
    authority: { org: org.id, permissions: ['org.export'] },
    draw: async (spool) => {
      const out = exportUnitConfiguration(req.ctx, org.id);
      await spool.write(JSON.stringify(out));
      return {
        filename: `vantage-${org.slug.toLowerCase()}-configuration-${todayOf(req.ctx, req.user)}.json`, contentType: 'application/json; charset=utf-8',
        audit: () => audit(req.ctx, { actor_id: req.user.id, action: 'unit_configuration_exported', entity: 'organization', entity_id: org.id, org_id: org.id, detail: `${out.billets.length} billets, ${out.dutyTypes.length} duty types, ${out.trainingRequirements.length} training requirements, ${out.errorReportTypes?.length ?? 0} error report types, ${out.scoringPolicies?.length ?? 0} duty scoring versions`, ip: ip(req) }),
      };
    },
  });
}));

/** A configuration file, as exported here or from another Unit Instance: read, bounded, and nothing else trusted. */
const configurationFile = z.object({
  format: z.literal(UNIT_CONFIG_FORMAT),
  generated_at: z.string().max(40).optional(),
  organization: z.object({ id: z.string().max(64), name: text(120) }).optional(),
  billets: z.array(z.object({ unit_id: z.string().max(64).nullish(), title: text(80).trim().min(1), code: text(20).nullish(), description: text(300).nullish() })).max(2000).default([]),
  dutyTypes: z.array(z.object({ code: text(20).default(''), name: text(60).trim().min(1), description: text(300).nullish() })).max(500).default([]),
  trainingRequirements: z.array(z.object({
    unit_id: z.string().max(64).nullish(), title: text(120).trim().min(1), type: z.enum(trainingTypes), course_code: text(40).nullish(),
    interval_months: intervalMonths, description: text(300).nullish(),
  })).max(2000).default([]),
  errorReportTypes: z.array(z.object({ code: text(20).default(''), name: text(80).trim().min(1), description: text(300).nullish() })).max(500).default([]),
  settings: z.object({
    work: z.object({ claimExpiryHours: z.number(), resolveBySecondPerson: z.boolean() }).partial().optional(),
    reports: z.object({ defaultPeriod: z.enum(periods) }).partial().optional(),
  }).optional(),
  scoringPolicies: z.array(z.object({
    version: z.number().int().min(1).max(100_000),
    effective_from: auditDay,
    note: z.string().max(SCORING_LIMITS.note).default(''),
    withdrawn_at: z.string().max(40).nullish().transform((v) => v ?? null),
    rules: z.array(z.object({
      duty_code: text(20).default(''), duty_name: text(60).trim().min(1),
      method: z.enum(keysOf(SCORING_METHODS)),
      points: z.number().nullish().transform((v) => v ?? null),
      bands: z.array(z.object({ from_hours: z.number(), points: z.number() })).max(SCORING_LIMITS.bands).nullish().transform((v) => v ?? null),
    })).max(SCORING_LIMITS.rules),
    multipliers: z.array(z.object({ condition: z.enum(keysOf(SCORING_CONDITIONS)), factor: z.number() })).max(SCORING_CONDITIONS.length),
    combine: z.enum(keysOf(SCORING_COMBINE)),
  })).max(500).default([]),
});

orgsRouter.post('/:orgId/configuration/import', inOrg('org.config'), wrap((req, res) => {
  const org = orgOf(req);
  const archive = infrastructureBodyProblem(req.body);
  if (archive) throw badRequest(archive, { code: 'infrastructure_file' });
  const file = parse(configurationFile, req.body) as UnitConfigurationFile;
  if (req.query.apply !== '1') return res.json({ applied: false, ...planConfigurationImport(req.ctx, org.id, file) } satisfies ConfigurationImport);
  res.json({ applied: true, ...applyConfigurationImport(req.ctx, req.user, org.id, file, ip(req)) } satisfies ConfigurationImport);
}));

// Vantage access requests

orgsRouter.get('/:orgId/access', inOrg('org.access', 'org.audit'), wrap((req, res) => res.json({ grants: accessForOrg(req.ctx, orgOf(req).id) } satisfies OrgAccess)));

orgsRouter.post('/:orgId/access/:id/approve', inOrg('org.access'), wrap((req, res) => {
  const { note } = parse(z.object({ note: text(500).nullish() }), req.body ?? {});
  res.json(decideAccess(req.ctx, req.user, orgOf(req).id, String(req.params.id), true, note ?? null, ip(req)) satisfies AccessGrant);
}));

orgsRouter.post('/:orgId/access/:id/deny', inOrg('org.access'), wrap((req, res) => {
  const { note } = parse(z.object({ note: text(500).nullish() }), req.body ?? {});
  res.json(decideAccess(req.ctx, req.user, orgOf(req).id, String(req.params.id), false, note ?? null, ip(req)) satisfies AccessGrant);
}));

orgsRouter.post('/:orgId/access/:id/revoke', inOrg('org.access'), wrap((req, res) => {
  res.json(endAccess(req.ctx, req.user, String(req.params.id), 'org', orgOf(req).id, ip(req)) satisfies AccessGrant);
}));
