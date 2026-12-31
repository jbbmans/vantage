import { Router, json, type NextFunction, type Response } from 'express';
import type { AppContext } from '../context.ts';
import { z } from 'zod';
import { wrap, parse, clientIp, requestName } from '../lib/http.ts';
import { HttpError, badRequest, conflict, forbidden, notFound, tooMany } from '../lib/errors.ts';
import { requireAuth, stepUpOnInstanceAuthority, assertSudo } from '../auth/middleware.ts';
import { scopeFor, scopesFor, can, has, PERMISSIONS, isUnitOwner, positionIn, visibleUserIds, detailUnitsFor, unitsWith, sameInstance, orgOfUnit, orgCan } from '../authz/scope.ts';
import { createUnit, updateUnit, parentIdIn, archiveUnit, transferOwnership, addMember, removeMember, lastUnitInInstance, getUnit, validateRoleDefinition, validateRoleGrant, canManageRoleDefinition, mayEnrollDirectly, leadsForEnrollment, assertMayGrantRole, moveMember, ancestorIds, guardSelfReach, guardSelfNamed, guardUnprovenOwnAccount, chainBits, orgStaffing, type RoleRow } from '../services/org.ts';
import { explainAccess } from '../services/explain.ts';
import { audit } from '../services/audit.ts';
import { SUBJECT_NAME, auditActions, auditQuery, auditRows, carriesActionList, type AuditTrail } from '../services/auditQuery.ts';
import type { AuditPage } from '../../shared/auditCatalog.ts';
import { notify } from '../services/notifications.ts';
import { invalidateUserSessions } from '../auth/sessions.ts';
import { consumeDraft, draftParam } from '../services/drafts.ts';
import { issueToken, endToken } from '../auth/tokens.ts';
import { notSentMessage } from '../services/email.ts';
import { inviteMessage } from '../services/mailMessages.ts';
import { emailField, optionalText, profileSchema, requiredText, text } from '../../shared/schemas.ts';
import { hydrate, withEvidenceCounts, withGoalProgress } from '../services/records.ts';
import { withCourseDetail } from '../services/courses.ts';
import { canRead, type RecordRow } from '../authz/records.ts';
import { newId, now } from '../lib/ids.ts';
import { chosenUsername, holdsName, namesOf } from '../lib/people.ts';
import { readableSubtree, unitDashboard, unitOverview } from '../services/dashboard.ts';
import { unitAnalytics, unitAnalyticsDrill } from '../services/unitAnalytics.ts';
import { isAnalyticsSection, type AnalyticsSection } from '../../shared/unitAnalytics.ts';
import { listPermissions, NAMED_ONLY_BITS, RECORD_READING_BITS, ROLE_TEMPLATE } from '../../shared/permissions.ts';
import type {
  AccountRef, DirectoryResponse, Goal, MemberActivity, MemberAward, MemberDetailResponse, PersonnelRecordResponse, Role, RolesResponse, Task, TeamPerson, TeamResponse,
  Training, Unit,
} from '../../shared/types.ts';
import { createInvite, listInvites, revokeInvite, peekInvite, redeemInvite, takeRoleOffCodes } from '../services/invites.ts';
import { assertMayEndInstanceRoles } from '../services/organizations.ts';
import { mailAllowance, limiters } from '../auth/limiter.ts';
import { auditTeamMessageRefusal, sendTeamMessage, teamAudience } from '../services/teamMail.ts';
import { TEAM_MESSAGE_MAX_FILES } from '../../shared/teamMessages.ts';
import { formatFileSize } from '../../shared/attachments.ts';
import { zonedDay } from '../lib/clock.ts';
import { checkRange } from '../lib/dateRange.ts';
import type { Request } from 'express';
import { lastDayOf, zoneOf } from '../lib/zone.ts';
import { membershipHistory } from '../services/membership.ts';
import { withDutyNames, type StoredDuty } from '../services/duties.ts';
import { withCounselingDetail, type CounselingRow } from '../services/counselings.ts';
import { addResponsibility, assignmentSchema, bulkPersonnel, bulkSchema, changeAssignment, endResponsibility, personnelAccess, personnelRecord, personnelRoster, profileUnitsFor, responsibilitySchema, supervisorCandidates, withPersonnelNote } from '../services/personnelRecords.ts';
import { sourcedFieldsFor } from '../services/personnel.ts';
import { limitOf } from '../services/limits.ts';
import { sendExport } from '../services/exportLane.ts';
import { unitExport } from '../services/unitExport.ts';
import type { Ok, SessionsRevoked } from '../../shared/api/common.ts';
import type { ProfileSaved } from '../../shared/api/me.ts';
import type {
  InviteCreated, InviteList, InviteListed, JoinCodeCreated, JoinCodeList, JoinCodePeek, JoinedWithCode, MemberMoved, MemberRemoved, MembershipSaved, ResponsibilityAdded, RoleGranted,
  RoleUpdated, UnitDashboard, UnitOverview, WhyCan,
} from '../../shared/api/org.ts';
import type { InvitePayload } from '../../shared/api/auth.ts';

export const orgRouter = Router();
orgRouter.use(requireAuth);

/**
 * The window a caller names, checked by the one range rule (ADR-0038): both days or neither, real ones, in order, two
 * years at most. Neither is the last 90 days on the reader's calendar.
 */
function dashboardWindow(req: Request) {
  return checkRange(req.query) ?? { from: zonedDay(zoneOf(req.ctx, req.user), -89), to: zonedDay(zoneOf(req.ctx, req.user)) };
}

orgRouter.post('/units', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  stepUpOnInstanceAuthority(req, scope, [parentIdIn(req.body || {}) ?? null]);
  res.status(201).json(createUnit(req.ctx, req.user, scope, req.body || {}, clientIp(req)) satisfies Unit);
}));
orgRouter.put('/units/:unitId', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  const unitId = String(req.params.unitId);
  // Moving a unit under another parent needs authority in both; the page sends the parent it has, so the same one is
  // no move.
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  const parentId = parentIdIn(req.body || {});
  if (parentId && parentId !== getUnit(req.ctx, unitId)?.parent_id) stepUpOnInstanceAuthority(req, scope, [parentId]);
  res.json(updateUnit(req.ctx, req.user, scope, unitId, req.body || {}, clientIp(req)) satisfies Unit);
}));
orgRouter.delete('/units/:unitId', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  const scope = scopeFor(req.ctx, req.user, req);
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  // Archiving the last unit you belong to in a Unit Instance takes you out of it, and your Unit Instance roles with you
  // (ADR-0010), so its last Lead Unit Manager cannot. Archiving its top unit closes the instance itself, which is not that.
  const member = req.ctx.db.prepare('SELECT 1 FROM unit_members m JOIN units u ON u.id = m.unit_id WHERE m.user_id = ? AND m.unit_id = ? AND u.parent_id IS NOT NULL').get(req.user.id, unitId);
  if (member && lastUnitInInstance(req.ctx, req.user.id, unitId) && assertMayEndInstanceRoles(req.ctx, req.user, orgOfUnit(req.ctx, unitId), req.user.id).length) assertSudo(req);
  archiveUnit(req.ctx, req.user, scope, unitId, clientIp(req));
  res.json({ ok: true } satisfies Ok);
}));
orgRouter.post('/units/:unitId/owner', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  // The Unit Leader hands leadership on by their own authority; a Unit Manager names one by the instance's (ADR-0040).
  if (!isUnitOwner(req.ctx, req.user.id, unitId) && orgCan(scopeFor(req.ctx, req.user, req), 'org.units', orgOfUnit(req.ctx, unitId))) assertSudo(req);
  res.json(transferOwnership(req.ctx, req.user, unitId, String(req.body?.user_id || ''), clientIp(req)));
}));

orgRouter.get('/units/:unitId/dashboard', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  const scope = scopeFor(req.ctx, req.user, req);
  if (!getUnit(req.ctx, unitId)) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.VIEW_RECORDS, unitId)) throw forbidden('You cannot view that unit dashboard.');
  const { from, to } = dashboardWindow(req);
  // The units beneath are read only where the reader views their records too, and Marines named only where they open
  // member records, as the analytics and /metrics decide.
  const reach = readableSubtree(req.ctx, scope, unitId);
  audit(req.ctx, { actor_id: req.user.id, action: 'view_unit_dashboard', entity: 'unit', entity_id: unitId, unit_id: unitId, detail: `${from}..${to}`, ip: clientIp(req) });
  res.json(unitDashboard(req.ctx, unitId, from, to, reach, { id: req.user.id, scope }, zoneOf(req.ctx, req.user)) satisfies UnitDashboard);
}));

/**
 * A unit's analytics (ADR-0028): one section's figures, and the records behind one of them. Who may read them,
 * and whom they name, is the service's to decide; here the section, the window and the figure asked for are checked.
 */
function analyticsSection(req: Request): AnalyticsSection {
  const section = String(req.params.section);
  if (!isAnalyticsSection(section)) throw notFound('No such analytics section.');
  return section;
}
const drillQuery = z.object({ visual: z.string().trim().min(1).max(40), key: z.string().min(1).max(120), series: z.string().trim().min(1).max(40).optional() });

orgRouter.get('/units/:unitId/analytics/:section', wrap((req, res) => {
  const section = analyticsSection(req);
  res.json(unitAnalytics(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.unitId), section, dashboardWindow(req), clientIp(req)));
}));

orgRouter.get('/units/:unitId/analytics/:section/drill', wrap((req, res) => {
  const section = analyticsSection(req);
  const ask = parse(drillQuery, { visual: req.query.visual, key: req.query.key, series: req.query.series || undefined });
  res.json(unitAnalyticsDrill(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.unitId), section, dashboardWindow(req), ask, clientIp(req)));
}));

orgRouter.get('/units/:unitId/overview', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  const scope = scopeFor(req.ctx, req.user, req);
  if (!getUnit(req.ctx, unitId)) throw notFound('No such unit.');
  if (!scope.viewableUnitIds.includes(unitId)) throw forbidden('That unit is outside your chain of command.');
  const { from, to } = dashboardWindow(req);
  const goalUnits = [...new Set([...scope.readableUnitIds, ...scope.unitIds, ...ancestorIds(req.ctx, scope.unitIds)])];
  // Full figures unit by unit, where the reader views that unit's shared records; the roster only when asked for.
  const readable = new Set(readableSubtree(req.ctx, scope, unitId).units);
  res.json(unitOverview(req.ctx, unitId, { from, to, readable, goalUnits, roster: req.query.roster === '1' }) satisfies UnitOverview);
}));

/**
 * A unit's access log: its own slice of the audit trail, newest first, a page at a time (ADR-0081). It is read and filtered
 * as the Unit Manager console reads the Unit Instance's (auditQuery), and drawn by the same component; `next` is the
 * `before` of the page after it, null on the last, and `person` narrows it to one person's entries in the unit. Whether
 * the reader may read it is decided before a single entry is read. Its readers hold View access log in the unit, not a
 * Unit Instance role, so no address is carried and no EDIPI is shown. Only entries filed under the unit come in, so one
 * filed under no unit, such as one about a private entry (ADR-0040), never does. At most 500 a page: a page joins two
 * people to every entry.
 */
const unitAuditQuery = auditQuery.extend({ limit: z.coerce.number().int().min(1).max(500).optional() });
const unitTrail = (unitId: string): AuditTrail => ({
  where: 'al.unit_id = ?',
  params: [unitId],
  hideCacUsernames: true,
  hideAddresses: true,
  names: true,
  columns: `u.first_name || ' ' || u.last_name AS actor_name, ${SUBJECT_NAME} AS subject_name, (SELECT 1 FROM platform_roles p WHERE p.user_id = al.actor_id LIMIT 1) AS actor_is_staff`,
});
orgRouter.get('/units/:unitId/audit', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  const scope = scopeFor(req.ctx, req.user, req);
  if (!getUnit(req.ctx, unitId)) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.VIEW_AUDIT, unitId)) throw forbidden('You cannot read the access log for that unit.');
  const q = parse(unitAuditQuery, req.query);
  const limit = q.limit ?? 200;
  const trail = unitTrail(unitId);
  const rows = auditRows(req.ctx, trail, q, limit + 1);
  const page = rows.slice(0, limit);
  res.json({
    unit_id: unitId, rows: page, next: rows.length > limit ? page.at(-1)!.seq : null, chain: null,
    actions: carriesActionList(q) ? auditActions(req.ctx, trail) : null,
  } satisfies AuditPage & { unit_id: string });
}));

orgRouter.get('/units/:unitId/export', wrap(async (req, res) => {
  await sendExport(req, res, unitExport(req.ctx, req.user, scopeFor(req.ctx, req.user, req), String(req.params.unitId), req.query, clientIp(req)));
}));

/** How many people the enroll search offers, how many it reads at a time, and the most it reads before it says there are more. */
const DIRECTORY_PAGE = 10;
const DIRECTORY_BATCH = 50;
const DIRECTORY_SCAN = 500;

orgRouter.get('/directory', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.query.unit_id || '');
  const q = String(req.query.q || '').trim().slice(0, 60);
  const scope = scopeFor(ctx, req.user, req);
  if (!unitId) throw badRequest('A destination unit is required.');
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot enroll members in that unit.');
  if (q.length < 2) throw badRequest('Enter at least two characters.', { fieldErrors: { q: 'Enter at least two characters.' } });
  const named = holdsName(`${namesOf('u')} || ' ' || coalesce(${chosenUsername('u')}, '')`, q, { begins: true });
  // Only units in the destination's Unit Instance: leading people in another organization is no claim on them here.
  const managed = JSON.stringify(unitsWith(scope, PERMISSIONS.MANAGE_MEMBERS).filter((u) => sameInstance(ctx, u, unitId)));
  const destinationOrg = orgOfUnit(ctx, unitId);
  // Only people already in a unit the actor manages: an organization's administrators search their own organization, never
  // the whole service. Anyone else joins by invitation. Who may be enrolled directly is decided for each candidate before
  // the list is cut to its length, a batch at a time in name order, so someone past the first few dozen by name is still
  // offered when those before them are peers or seniors.
  const batch = ctx.db.prepare(`SELECT u.id, ${chosenUsername('u')} AS username, u.first_name, u.last_name, r.abbr AS rank_abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id
    WHERE u.active = 1 AND ${named.sql}
      AND EXISTS (SELECT 1 FROM unit_members lm WHERE lm.user_id = u.id AND lm.unit_id IN (SELECT value FROM json_each(?)))
      AND NOT EXISTS (SELECT 1 FROM unit_members um WHERE um.user_id = u.id AND um.unit_id = ?)
      AND (u.last_name, u.first_name, u.id) > (?, ?, ?)
    ORDER BY u.last_name, u.first_name, u.id LIMIT ?`);
  const results: AccountRef[] = [];
  let after: [string, string, string] = ['', '', ''];
  let scanned = 0;
  let more = false;
  while (!more && scanned < DIRECTORY_SCAN) {
    const rows = batch.all(...named.params, managed, unitId, ...after, Math.min(DIRECTORY_BATCH, DIRECTORY_SCAN - scanned)) as AccountRef[];
    const targets = scopesFor(ctx, rows.map((r) => r.id), req);
    for (const r of rows) {
      const offered = leadsForEnrollment(scope, targets.get(r.id)!, destinationOrg);
      if (offered && results.length === DIRECTORY_PAGE) { more = true; break; }
      scanned++;
      if (offered) results.push(r);
    }
    if (rows.length < DIRECTORY_BATCH) break;
    const last = rows.at(-1)!;
    after = [last.last_name, last.first_name, last.id];
  }
  // Read to the limit: there may be more only if someone is left past it.
  if (!more && scanned >= DIRECTORY_SCAN) more = batch.all(...named.params, managed, unitId, ...after, 1).length > 0;
  res.json({ results, more } satisfies DirectoryResponse);
}));

orgRouter.post('/units/:unitId/members', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const scope = scopeFor(ctx, req.user, req);
  const { user_id, role_id, billet, primary } = parse(z.object({ user_id: z.string().max(64), role_id: z.string().max(120).nullish(), billet: text(80).nullish(), primary: z.boolean().optional() }), req.body);
  if (!getUnit(ctx, unitId)) throw notFound('No such unit.');
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot add members to that unit.');
  if (user_id === req.user.id) throw forbidden('A second authorized person must change your own membership.', 'self_membership_change');
  const target = ctx.db.prepare('SELECT id, first_name, last_name FROM users WHERE id = ? AND active = 1').get(user_id) as { id: string; first_name: string; last_name: string } | undefined;
  if (!target) throw badRequest('No such active account.', { fieldErrors: { user_id: 'No such active account.' } });
  if (!mayEnrollDirectly(ctx, req.user, scope, user_id, unitId)) throw forbidden('You can enroll directly only Marines you already lead in this Unit Instance. Send this Marine an invitation or a join code instead; they accept it themselves.', 'invite_required');
  const role = role_id ? (ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(role_id) as RoleRow | undefined) : undefined;
  const joined = ctx.db.transaction(() => {
    const joining = addMember(ctx, user_id, unitId, { invitedBy: req.user.id, primary: Boolean(primary), billet: billet || null, reason: 'enrolled' });
    if (role_id) {
      validateRoleGrant(ctx, req.user, scope, role, unitId, user_id);
      ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(user_id, role_id, unitId, req.user.id, now());
    }
    return joining;
  })();
  // Joining a unit only adds authority, and each request reads memberships afresh, so the person stays signed in (U8).
  const revoked = 0;
  audit(ctx, { actor_id: req.user.id, action: 'add_member', entity: 'unit', entity_id: unitId, subject_id: user_id, unit_id: unitId, detail: `${role?.name || 'default role'}; sessions revoked: ${revoked}`, ip: clientIp(req) });
  // Told only when they join. Enrolling someone already in the unit (a retry, or two leaders at once) is not news. The
  // key is dated, so someone added again after a removal is told again.
  if (joined) notify(ctx, user_id, { kind: 'unit', title: 'Added to a unit', message: `${req.user.first_name} ${req.user.last_name} added you to ${getUnit(ctx, unitId)?.name}. It is on your Today now.`, actionUrl: '/', actorId: req.user.id, orgId: orgOfUnit(ctx, unitId), dedupeKey: `member:${unitId}:${user_id}:${now()}` });
  res.status(201).json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

/**
 * A person who already has an account, named by their exact username, brought into the unit by a leader who may manage
 * its members (owner's decision, 18 December 2026, U9). Two ways, the leader's choice:
 * - invite: the person is sent the same invitation a link carries, in their notices, and joins when they accept it;
 * - add: someone already in this Unit Instance is a member at once, with the role chosen, and told who added them and
 *   whom to ask to be removed. Anyone else can only be invited.
 * A join code still works as before. Either way the person stays signed in: joining only adds authority.
 */
orgRouter.post('/units/:unitId/members/by-username', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const scope = scopeFor(ctx, req.user, req);
  // Who may ask is decided before what they asked is read, so a refusal says nothing about the body.
  const unit = getUnit(ctx, unitId);
  if (!unit) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot add members to that unit.');
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  const { username, mode, role_id, billet } = parse(z.object({ username: requiredText(40), mode: z.enum(['invite', 'add']), role_id: z.string().max(120).nullish(), billet: text(80).nullish() }), req.body);
  const target = ctx.db.prepare('SELECT id, first_name, last_name, email FROM users WHERE lower(username) = ? AND active = 1').get(username.toLowerCase()) as { id: string; first_name: string; last_name: string; email: string | null } | undefined;
  if (!target) throw notFound('No active account has that username. Check it with the person, or send an invitation link instead.');
  if (target.id === req.user.id) throw forbidden('A second authorized person must change your own membership.', 'self_membership_change');
  if (ctx.db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = ?').get(target.id, unitId)) throw conflict(`${target.first_name} ${target.last_name} is already in ${unit.name}.`, 'already_member');
  // Adding skips the person's consent, so it stops at the Unit Instance's edge (docs/security.md): anyone from outside
  // it can only be invited, joins only by accepting, and the leader learns nothing of them but the username given.
  const instance = orgOfUnit(ctx, unitId);
  const inInstance = Boolean(instance && ctx.db.prepare('SELECT 1 FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? AND u.org_id = ? LIMIT 1').get(target.id, instance));
  if (mode === 'add' && !inInstance) throw forbidden('That account is not in this Unit Instance, so it cannot be added directly. Send an invitation instead: they join when they accept it.', 'outside_instance');
  const shown = inInstance ? `${target.first_name} ${target.last_name}` : username;
  const role = role_id ? (ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(role_id) as RoleRow | undefined) : undefined;
  // The role is one the leader may hand out; for an added member it is checked again once they are in the unit.
  if (role_id) { if (!role || role.unit_id !== unitId) throw badRequest('No such role in this unit.'); assertMayGrantRole(ctx, req.user, scope, role, unitId); }
  const leader = `${req.user.first_name} ${req.user.last_name}`;
  if (mode === 'invite') {
    // For this account alone. The unit lists its open invitations, so one to somebody outside the Unit Instance holds no
    // name or address of theirs, only the username it was sent by.
    const { token } = issueToken(ctx, 'invite', { userId: target.id, email: (inInstance && target.email) || null, ttlMinutes: 7 * 24 * 60, createdBy: req.user.id, payload: { unit_id: unitId, role_id: role_id || null, billet: billet || null, username, first_name: inInstance ? target.first_name : null, last_name: inInstance ? target.last_name : null, rank_id: null } });
    notify(ctx, target.id, { kind: 'unit', title: `Invitation to join ${unit.name}`, message: `${leader} invited you to ${unit.name}${role ? ` as ${role.name}` : ''}. Open it to accept or leave it; it lasts 7 days.`, actionUrl: `/invite?token=${encodeURIComponent(token)}`, actorId: req.user.id });
    audit(ctx, { actor_id: req.user.id, action: 'invite_created', entity: 'unit', entity_id: unitId, subject_id: target.id, unit_id: unitId, detail: `in-app, to an existing account${inInstance ? '' : ' outside this Unit Instance'}`, ip: clientIp(req) });
    res.status(201).json({ ok: true, mode, name: shown });
    return;
  }
  ctx.db.transaction(() => {
    addMember(ctx, target.id, unitId, { invitedBy: req.user.id, primary: false, billet: billet || null, reason: 'enrolled' });
    if (role_id) validateRoleGrant(ctx, req.user, scope, role, unitId, target.id);
    if (role_id) ctx.db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, role_id) DO NOTHING').run(target.id, role_id, unitId, req.user.id, now());
  })();
  audit(ctx, { actor_id: req.user.id, action: 'add_member', entity: 'unit', entity_id: unitId, subject_id: target.id, unit_id: unitId, detail: `${role?.name || 'default role'}; added by username; sessions revoked: 0`, ip: clientIp(req) });
  notify(ctx, target.id, { kind: 'unit', title: `Added to ${unit.name}`, message: `${leader} added you to ${unit.name}${role ? ` as ${role.name}` : ''}. If you did not expect this, ask ${leader} or the unit's Unit Manager to remove you.`, actionUrl: '/', actorId: req.user.id });
  res.status(201).json({ ok: true, mode, name: shown });
}));

// One membership and the Marine's personnel record in its Unit Instance: billet (from the catalogue or typed), primary
// unit, assignment dates, supervisor and check-in (ADR-0017). The rules are changeAssignment's.
orgRouter.put('/units/:unitId/members/:userId', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const userId = String(req.params.userId);
  const body = parse(assignmentSchema, req.body);
  const scope = scopeFor(ctx, req.user, req);
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  const change = () => changeAssignment(ctx, { actor: req.user, scope }, unitId, userId, body);
  // A change saved as a draft is made here like any other, and its draft goes with it, in the same transaction (ADR-0030).
  const draftId = draftParam(req.query);
  const changed = draftId ? consumeDraft(ctx, req.user, scope, draftId, { kind: 'personnel_change', subjectId: userId, unitId }, change) : change();
  audit(ctx, { actor_id: req.user.id, action: 'edit_membership', entity: 'unit', entity_id: unitId, subject_id: userId, unit_id: unitId, detail: `${changed.join(', ') || 'no change'}${body.reason ? `; ${body.reason}` : ''}${draftId ? '; from saved form' : ''}`, ip: clientIp(req) });
  res.json({ ok: true, changed } satisfies MembershipSaved);
}));

// Personnel records (ADR-0017)

orgRouter.get('/units/:unitId/personnel', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const body = personnelRoster(ctx, scopeFor(ctx, req.user, req), req.user.id, unitId);
  if (body.rows.length > 1) audit(ctx, { actor_id: req.user.id, action: 'view_roster', entity: 'unit', entity_id: unitId, unit_id: unitId, detail: `personnel: ${body.rows.length} personnel`, ip: clientIp(req) });
  res.json(body);
}));

orgRouter.get('/units/:unitId/supervisor-candidates', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  res.json(supervisorCandidates(req.ctx, scope, String(req.params.unitId), String(req.query.q || ''), req.query.except ? String(req.query.except) : null));
}));

orgRouter.post('/units/:unitId/personnel/bulk', wrap((req, res) => {
  const ctx = req.ctx;
  const body = parse(bulkSchema, req.body);
  const scope = scopeFor(ctx, req.user, req);
  // A dry run changes nothing, so it asks for nothing.
  if (!body.dry_run) stepUpOnInstanceAuthority(req, scope, [String(req.params.unitId)]);
  const out = bulkPersonnel(ctx, { actor: req.user, scope }, String(req.params.unitId), body, clientIp(req));
  res.status(out.dry_run || out.applied ? 200 : 409).json(out.dry_run || out.applied ? out : { ...out, error: `${out.refused} of ${out.results.length} could not be changed, so nothing was.`, code: 'bulk_refused' });
}));

orgRouter.post('/units/:unitId/members/:userId/responsibilities', wrap((req, res) => {
  const ctx = req.ctx;
  const body = parse(responsibilitySchema, req.body);
  const scope = scopeFor(ctx, req.user, req);
  stepUpOnInstanceAuthority(req, scope, [String(req.params.unitId)]);
  const id = addResponsibility(ctx, { actor: req.user, scope }, String(req.params.unitId), String(req.params.userId), body, clientIp(req), requestName(req));
  res.status(201).json({ id } satisfies ResponsibilityAdded);
}));

orgRouter.post('/responsibilities/:id/end', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  // Authority first: someone who manages no members anywhere learns nothing about which responsibilities exist.
  if (!unitsWith(scope, PERMISSIONS.MANAGE_MEMBERS).length) throw forbidden('You cannot manage members.');
  const { reason } = parse(z.object({ reason: optionalText(200) }), req.body || {});
  endResponsibility(ctx, { actor: req.user, scope, stepUp: (units) => stepUpOnInstanceAuthority(req, scope, units) }, String(req.params.id), reason || null, clientIp(req));
  res.json({ ok: true } satisfies Ok);
}));

orgRouter.get('/team/:userId/personnel', wrap((req, res) => {
  const ctx = req.ctx;
  const id = String(req.params.userId);
  const scope = scopeFor(ctx, req.user, req);
  const { body, access } = personnelRecord(ctx, scope, req.user.id, id);
  if (!access.self) audit(ctx, { actor_id: req.user.id, action: 'view_personnel', entity: 'user', entity_id: id, subject_id: id, unit_id: access.seeIn[0], ip: clientIp(req) });
  res.json(body satisfies PersonnelRecordResponse);
}));

orgRouter.get('/units/:unitId/message', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  if (!getUnit(req.ctx, unitId)) throw notFound('No such unit.');
  if (!can(scopeFor(req.ctx, req.user, req), PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('Only a leader who manages this unit’s members can message it.');
  res.json(teamAudience(req.ctx, unitId, req.user.id));
}));

// A message to a unit may carry files (ADR-0049), sent in the one request as base64. Who is sending, their step-up and
// their hourly count are settled before the body is read, so a caller who may not send is refused without the server
// taking in a body up to the size limit; the body has a parser of its own, sized for the files.
function teamMessageScope(req: Request) {
  const unitId = String(req.params.unitId);
  if (!getUnit(req.ctx, unitId)) throw notFound('No such unit.');
  const scope = scopeFor(req.ctx, req.user, req);
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('Only a leader who manages this unit’s members can message it.');
  return scope;
}
function teamMessageAllowance(req: Request) {
  const limited = limiters.teamMail.limited(req.user.id);
  if (limited) throw tooMany('You have sent five team messages in the last hour. Try again later.', limited.retryAfter);
}
// A body larger than files within the limit can be is refused as too large, with the reason and its entry in the trail,
// as the service refuses files too large together; the files in it are never read.
const teamMessageBody = (req: Request, res: Response, next: NextFunction) => {
  const maxBytes = limitOf(req.ctx, 'attachmentMaxBytes');
  json({ limit: Math.ceil(maxBytes / 3) * 4 + TEAM_MESSAGE_MAX_FILES * 2048 + 64 * 1024 })(req, res, (error?: unknown) => {
    if ((error as { type?: string } | undefined)?.type !== 'entity.too.large') { next(error); return; }
    // This runs after the parser's callback, outside Express's own catch: a failed write goes to the error handler.
    try {
      auditTeamMessageRefusal(req.ctx, { senderId: req.user.id, unitId: String(req.params.unitId), code: 'files_too_large', detail: `a request of ${String(req.headers['content-length'] ?? 'unknown')} bytes, more than files within the limit make`, files: null, ip: clientIp(req) });
    } catch (failed) { next(failed); return; }
    next(new HttpError(413, `Together the files are more than a message carries, ${formatFileSize(maxBytes)} at most. Remove some and send again.`, 'files_too_large'));
  });
};
// How many files, and whether each decodes, are the service's to refuse, with a reason and an entry in the trail.
const teamMessageSchema = z.object({
  subject: requiredText(120),
  body: requiredText(5000),
  files: z.array(z.object({ name: z.string().max(1000), type: z.string().max(200), content: z.string() })).optional(),
  confirmFiles: z.boolean().optional(),
});

orgRouter.post('/units/:unitId/message', wrap((req, _res, next) => { stepUpOnInstanceAuthority(req, teamMessageScope(req), [String(req.params.unitId)]); teamMessageAllowance(req); next(); }), teamMessageBody, wrap(async (req, res) => {
  stepUpOnInstanceAuthority(req, teamMessageScope(req), [String(req.params.unitId)]);
  teamMessageAllowance(req);
  const body = parse(teamMessageSchema, req.body);
  const result = await sendTeamMessage(req.ctx, req.user, String(req.params.unitId), body, {
    sessionId: req.sessionId,
    ip: clientIp(req),
    // The hourly count is used only once every check has passed, and asked again then: two sends at once cannot both
    // take the last of it while their files are scanned.
    beforeKeep: () => { teamMessageAllowance(req); limiters.teamMail.bump(req.user.id); },
  });
  res.json(result);
}));

orgRouter.post('/units/:unitId/members/:userId/move', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const userId = String(req.params.userId);
  const body = parse(z.object({ to: z.string().max(64), entries: z.enum(['stay', 'move']).optional(), billet: text(80).nullish() }), req.body);
  const scope = scopeFor(ctx, req.user, req);
  // A move needs authority in both teams; resting on the instance's in either asks.
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  stepUpOnInstanceAuthority(req, scope, [body.to]);
  const moved = moveMember(ctx, req.user, scope, userId, unitId, body.to, { entries: body.entries, billet: body.billet });
  const from = getUnit(ctx, unitId)!;
  const to = getUnit(ctx, body.to)!;
  audit(ctx, { actor_id: req.user.id, action: 'move_member', entity: 'unit', entity_id: body.to, subject_id: userId, unit_id: unitId, detail: `from ${from.short_name || from.name} to ${to.short_name || to.name}; roles kept: ${moved.roles.join(', ') || 'none'}; not carried: ${moved.rolesSkipped.join(', ') || 'none'}; entries ${body.entries === 'move' ? `moved: ${moved.entriesMoved}` : `stayed (frozen: ${moved.recordsFrozen})`}; sessions revoked: ${moved.sessionsRevoked}`, ip: clientIp(req) });
  notify(ctx, userId, { kind: 'unit', title: 'Moved to a new team', message: `${req.user.first_name} ${req.user.last_name} moved you from ${from.name} to ${to.name}. Sign in again to see it.`, actionUrl: '/team', actorId: req.user.id, orgId: orgOfUnit(ctx, body.to), dedupeKey: `move:${body.to}:${userId}:${now()}` });
  res.json({ ok: true, ...moved } satisfies MemberMoved);
}));

orgRouter.delete('/units/:unitId/members/:userId', wrap((req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const userId = String(req.params.userId);
  const scope = scopeFor(ctx, req.user, req);
  if (!getUnit(ctx, unitId)) throw notFound('No such unit.');
  // Authority first: who serves in a unit is told only to someone who manages its members. Asked the other way round,
  // anyone signed in learned of any account whether it was in any unit, by a 404 or a 403.
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot remove members from that unit.');
  if (!ctx.db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, unitId)) throw notFound('That Marine is not a member of this unit.');
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  if (isUnitOwner(ctx, userId, unitId)) throw badRequest('That Marine leads this unit. Transfer ownership first.', { code: 'last_owner' });
  if (userId !== req.user.id && !isUnitOwner(ctx, req.user.id, unitId) && positionIn(scopeFor(ctx, { id: userId }), unitId) >= positionIn(scope, unitId)) throw forbidden('You cannot remove a Marine whose role is at or above your own.', 'hierarchy');
  // Their last unit in the Unit Instance takes them out of it, and ends any Unit Instance role they hold there (ADR-0010).
  // Ending one rests on the instance's own authority, never the unit's, so it asks as the console does (ADR-0040), one's
  // own included.
  if (lastUnitInInstance(ctx, userId, unitId) && assertMayEndInstanceRoles(ctx, req.user, orgOfUnit(ctx, unitId), userId).length) assertSudo(req);
  const removed = removeMember(ctx, userId, unitId, req.user.id);
  const revoked = invalidateUserSessions(ctx, userId);
  // Leaving a unit is among the notices that always arrive (shared/notifications.ts): someone removed by somebody else is
  // told who did it. Leaving on one's own tells nobody, as notify() tells no one of what they did themselves.
  const leader = `${req.user.first_name} ${req.user.last_name}`;
  notify(ctx, userId, { kind: 'unit', title: `Removed from ${getUnit(ctx, unitId)?.name ?? 'a unit'}`, message: `${leader} removed you from ${getUnit(ctx, unitId)?.name ?? 'a unit'}. If you did not expect this, ask ${leader} or the unit's Unit Manager why.`, actionUrl: '/team', actorId: req.user.id, orgId: orgOfUnit(ctx, unitId) });
  audit(ctx, { actor_id: req.user.id, action: 'remove_member', entity: 'unit', entity_id: unitId, subject_id: userId, unit_id: unitId, detail: `roles: ${removed.roles}; records frozen: ${removed.recordsFrozen}; work released: ${removed.claimsReleased}; responsibilities ended: ${removed.responsibilitiesEnded}; supervisions ended: ${removed.supervisionsEnded}; sessions revoked: ${revoked}`, ip: clientIp(req) });
  res.json({ ok: true, ...removed, sessionsRevoked: revoked } satisfies MemberRemoved);
}));

orgRouter.post('/units/:unitId/invites', wrap(async (req, res) => {
  const ctx = req.ctx;
  const unitId = String(req.params.unitId);
  const scope = scopeFor(ctx, req.user, req);
  const body = parse(z.object({ email: emailField.optional(), first_name: text(80).optional(), last_name: text(80).optional(), rank_id: z.string().max(12).nullish(), billet: text(80).nullish(), role_id: z.string().max(120).nullish() }), req.body);
  const unit = getUnit(ctx, unitId);
  if (!unit) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot invite members to that unit.');
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  // An address that already has an account is invited all the same, and its holder accepts with that account, so a
  // Marine who transfers keeps one record (ADR-0009).
  if (body.role_id) {
    const role = ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(body.role_id) as RoleRow | undefined;
    if (!role || role.unit_id !== unitId) throw badRequest('No such role in this unit.');
    assertMayGrantRole(ctx, req.user, scope, role, unitId);
  }
  // Asked before the invitation exists, so a leader past the allowance leaves none open that nobody was given.
  const emailing = Boolean(body.email && ctx.mailer.enabled);
  if (emailing) mailAllowance(req.user.id);
  const { token, id } = issueToken(ctx, 'invite', { email: body.email || null, ttlMinutes: 7 * 24 * 60, createdBy: req.user.id, payload: { unit_id: unitId, role_id: body.role_id || null, billet: body.billet || null, first_name: body.first_name || null, last_name: body.last_name || null, rank_id: body.rank_id || null } });
  const url = `${ctx.config.urls.app}/invite?token=${encodeURIComponent(token)}`;
  let emailed = false;
  // Why it was not emailed, when it was meant to be: the leader still has the link to hand over.
  let emailError: string | null = null;
  // The entry says whether the mail went, so it follows it. An invitation the mail log or the trail cannot name opens
  // nothing.
  try {
    if (body.email && emailing) {
      const inviter = [req.user.rank_id, req.user.first_name, req.user.last_name].filter(Boolean).join(' ');
      const mail = inviteMessage({ inviter, unitName: unit.name, unitShortName: unit.short_name, url, origin: ctx.config.urls.app });
      const sent = await ctx.mailer.send({ to: body.email, subject: mail.subject, text: mail.text, html: mail.html, kind: 'invite', orgId: orgOfUnit(ctx, unitId), actorId: req.user.id });
      emailed = sent.ok;
      // The allow-list's reason is meant for the leader; a provider's own error stays in the mail log.
      emailError = sent.ok ? null : sent.refused ? sent.error! : `${notSentMessage(sent, 'The invitation')} Copy the link and send it yourself.`;
    }
    audit(ctx, { actor_id: req.user.id, action: 'invite_created', entity: 'unit', entity_id: unitId, unit_id: unitId, detail: `${body.email || 'link'}; emailed: ${emailed}`, ip: clientIp(req) });
  } catch (error) { endToken(ctx, id); throw error; }
  res.status(201).json({ ok: true, id, url, emailed, ...(emailError ? { emailError } : {}), expiresInDays: 7 } satisfies InviteCreated);
}));

orgRouter.get('/units/:unitId/invites', wrap((req, res) => {
  const unitId = String(req.params.unitId);
  const scope = scopeFor(req.ctx, req.user, req);
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot view invitations for that unit.');
  const rows = req.ctx.db.prepare(`SELECT t.id, t.email, t.payload, t.expires_at, t.used_at, t.created_at, u.first_name AS by_first, u.last_name AS by_last FROM tokens t LEFT JOIN users u ON u.id = t.created_by WHERE t.kind = 'invite' AND json_extract(t.payload, '$.unit_id') = ? AND t.expires_at > ? ORDER BY t.created_at DESC LIMIT 50`).all(unitId, now()) as Array<Omit<InviteListed, 'payload'> & { payload: string }>;
  res.json({ invites: rows.map((r) => ({ ...r, payload: JSON.parse(String(r.payload || '{}')) as InvitePayload })) } satisfies InviteList);
}));

orgRouter.delete('/invites/:id', wrap((req, res) => {
  const row = req.ctx.db.prepare(`SELECT id, payload FROM tokens WHERE id = ? AND kind = 'invite' AND used_at IS NULL`).get(String(req.params.id)) as { id: string; payload: string } | undefined;
  if (!row) throw notFound('No such invitation.');
  const unitId = String(JSON.parse(row.payload || '{}').unit_id || '');
  const scope = scopeFor(req.ctx, req.user, req);
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot revoke that invitation.');
  stepUpOnInstanceAuthority(req, scope, [unitId]);
  endToken(req.ctx, row.id);
  audit(req.ctx, { actor_id: req.user.id, action: 'invite_revoked', entity: 'invite', entity_id: row.id, unit_id: unitId || null, ip: clientIp(req) });
  res.json({ ok: true } satisfies Ok);
}));

orgRouter.get('/roles', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  // The roles of the reader's own units, and of every unit where they place people or set what a role allows: giving a
  // role, inviting with one and making a join code all follow that authority, which reaches units they never joined.
  const unitIds = [...new Set([...scope.unitIds, ...unitsWith(scope, PERMISSIONS.MANAGE_MEMBERS), ...unitsWith(scope, PERMISSIONS.MANAGE_ROLES)])];
  const roles = unitIds.length ? (req.ctx.db.prepare(`SELECT * FROM roles WHERE unit_id IN (${unitIds.map(() => '?').join(',')}) ORDER BY unit_id, position DESC`).all(...unitIds) as Array<RoleRow & Pick<Role, 'created_at'>>) : [];
  const body: RolesResponse = { roles: roles.map((r) => ({ ...r, editable: canManageRoleDefinition(req.ctx, req.user, scope, r) })), positions: scope.positions, template: ROLE_TEMPLATE };
  res.json(body);
}));

const roleBody = z.object({ unit_id: z.string().max(64), name: text(60), description: text(300).nullish(), color: z.string().max(20).nullish(), position: z.coerce.number().int(), permissions: z.coerce.number().int() });

orgRouter.post('/roles', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const body = parse(roleBody, req.body);
  stepUpOnInstanceAuthority(req, scope, [body.unit_id]);
  const { name } = validateRoleDefinition(ctx, req.user, scope, body);
  const id = `${body.unit_id}:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${newId().slice(0, 6)}`.slice(0, 120);
  ctx.db.prepare('INSERT INTO roles (id, unit_id, name, description, color, position, permissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, body.unit_id, name, body.description || null, body.color || '#6b7a8f', body.position, body.permissions, now());
  audit(ctx, { actor_id: req.user.id, action: 'create_role', entity: 'role', entity_id: id, unit_id: body.unit_id, detail: `${name}; position ${body.position}; permissions: ${listPermissions(body.permissions).join(', ') || 'none'}`, ip: clientIp(req) });
  res.status(201).json((ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as RoleRow & Pick<Role, 'created_at'>) satisfies Role);
}));

orgRouter.put('/roles/:roleId', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const role = ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(String(req.params.roleId)) as RoleRow | undefined;
  if (!role) throw notFound('No such role.');
  const body = parse(roleBody.partial().omit({ unit_id: true }), req.body);
  stepUpOnInstanceAuthority(req, scope, [role.unit_id]);
  const def = { name: body.name ?? role.name, position: body.position ?? role.position, permissions: body.permissions ?? role.permissions, unit_id: role.unit_id };
  const { name } = validateRoleDefinition(ctx, req.user, scope, def, role);
  // Widening a role you hold is giving it to yourself.
  const holds = Boolean(ctx.db.prepare('SELECT 1 FROM member_roles WHERE user_id = ? AND role_id = ?').get(req.user.id, role.id));
  if (holds && !isUnitOwner(ctx, req.user.id, role.unit_id)) guardSelfReach(ctx, req.user, scope, role.unit_id, def.permissions & ~role.permissions, req.user.id, `Widening ${role.name}, which you hold,`);
  // Approving your own duty is never yours to add to a role you hold, the Unit Leader's included, nor to carry into the
  // units beneath by raising such a role off position 0, where it starts to reach them (ADR-0024 §2).
  if (holds) {
    guardSelfNamed(req.user, def.permissions & ~role.permissions, req.user.id, `Widening ${role.name}, which you hold,`);
    if (role.position === 0 && def.position > 0) guardSelfNamed(req.user, def.permissions, req.user.id, `Raising ${role.name}, which you hold, so that it reaches the units beneath`);
  }
  // Nor anybody's to add to a role that exists. A role names it when it is made, so whoever holds the role, or is handed
  // it later by a join code, an invitation, a move or by joining the unit, was given it as it stood: nobody who can edit
  // a role turns one they may yet be handed into approving their own duty, and no standard role ever names it. A role
  // can lose it, and does not get it back.
  if (def.permissions & ~role.permissions & NAMED_ONLY_BITS) {
    throw forbidden('Approve own duty is named when a role is made, never added to one that exists. Make a new role that names it; someone else grants it to each Marine who needs it.', 'named_when_made');
  }
  // So is widening one that an account you created or invited holds, before it has signed in as its own (ADR-0013).
  const widened = def.permissions & ~role.permissions & RECORD_READING_BITS;
  if (widened && !isUnitOwner(ctx, req.user.id, role.unit_id)) {
    for (const h of ctx.db.prepare('SELECT DISTINCT user_id FROM member_roles WHERE role_id = ?').all(role.id) as Array<{ user_id: string }>) {
      guardUnprovenOwnAccount(ctx, req.user, h.user_id, { scope, unitId: role.unit_id, bits: widened });
    }
    // The default role goes to every member to come, accounts the editor opens among them, so widening it to read records
    // is judged as giving that reach to yourself: theirs only when the chain of command already gives it to them.
    if (role.is_default) guardSelfReach(ctx, req.user, scope, role.unit_id, widened, req.user.id, `Widening ${role.name}, which every new member of the unit receives,`);
  }
  let revoked = 0;
  const description = body.description === undefined ? role.description : body.description || null;
  const color = body.color === undefined ? role.color : body.color || null;
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE roles SET name = ?, description = ?, color = ?, position = ?, permissions = ? WHERE id = ?').run(name, description, color, def.position, def.permissions, role.id);
    if (def.permissions !== role.permissions || def.position !== role.position) {
      for (const h of ctx.db.prepare('SELECT DISTINCT user_id FROM member_roles WHERE role_id = ?').all(role.id) as Array<{ user_id: string }>) revoked += invalidateUserSessions(ctx, h.user_id);
    }
  })();
  // What changed, so the trail answers who widened a role and with what (ADR-0013): permissions by key, the rest by name.
  const added = listPermissions(def.permissions & ~role.permissions);
  const removed = listPermissions(role.permissions & ~def.permissions);
  const fields = [
    name !== role.name && `name (was ${role.name})`, description !== role.description && 'description', color !== role.color && 'color',
    def.position !== role.position && `position ${role.position} to ${def.position}`,
  ].filter(Boolean);
  const detail = `${name}; permissions added: ${added.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'}; other changes: ${fields.join(', ') || 'none'}; sessions revoked: ${revoked}`;
  audit(ctx, { actor_id: req.user.id, action: 'edit_role', entity: 'role', entity_id: role.id, unit_id: role.unit_id, detail, ip: clientIp(req) });
  res.json({ ...(ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(role.id) as Role), sessionsRevoked: revoked } satisfies RoleUpdated);
}));

orgRouter.delete('/roles/:roleId', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const role = ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(String(req.params.roleId)) as RoleRow | undefined;
  if (!role) throw notFound('No such role.');
  if (!canManageRoleDefinition(ctx, req.user, scope, role)) throw forbidden('That role is outside your authority.');
  if (role.is_default || role.key === 'unit-leader') throw badRequest('The default and Unit Leader roles cannot be deleted.');
  stepUpOnInstanceAuthority(req, scope, [role.unit_id]);
  let revoked = 0;
  ctx.db.transaction(() => {
    for (const h of ctx.db.prepare('SELECT DISTINCT user_id FROM member_roles WHERE role_id = ?').all(role.id) as Array<{ user_id: string }>) revoked += invalidateUserSessions(ctx, h.user_id);
    takeRoleOffCodes(ctx, req.user.id, role);
    ctx.db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
  })();
  audit(ctx, { actor_id: req.user.id, action: 'delete_role', entity: 'role', entity_id: role.id, unit_id: role.unit_id, detail: `${role.name}; sessions revoked: ${revoked}`, ip: clientIp(req) });
  res.json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

orgRouter.post('/team/:userId/roles', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const { role_id, unit_id, expires_at } = parse(z.object({ role_id: z.string().max(120), unit_id: z.string().max(64), expires_at: z.string().max(40).nullish() }), req.body);
  const userId = String(req.params.userId);
  const role = ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(role_id) as RoleRow | undefined;
  stepUpOnInstanceAuthority(req, scope, [unit_id]);
  validateRoleGrant(ctx, req.user, scope, role, unit_id, userId);
  // validateRoleGrant refuses granting yourself authority the chain of command has not given you (ADR-0010). Nor is a new end date on a role you hold: making your own acting billet permanent is another person's call.
  if (userId === req.user.id && !has(chainBits(scope, unit_id), PERMISSIONS.ADMINISTRATOR) && ctx.db.prepare('SELECT 1 FROM member_roles WHERE user_id = ? AND role_id = ?').get(userId, role_id)) {
    throw forbidden(`You already hold ${role!.name}. Another Unit Manager, or the unit’s chain of command, changes its end date.`, 'self_grant');
  }
  // Until a date: an acting billet, a leave period. An expired grant confers nothing; the sweep removes it.
  const until = expires_at ? new Date(expires_at) : null;
  if (until && (Number.isNaN(until.getTime()) || until.getTime() <= Date.now())) throw badRequest('An end date must be in the future.', { fieldErrors: { expires_at: 'Must be in the future.' } });
  if (until && until.getTime() > Date.now() + 366 * 86_400_000) throw badRequest('A time-bound role lasts a year at most. Grant it without an end date instead.', { fieldErrors: { expires_at: 'Within a year.' } });
  ctx.db.prepare(`INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)
                  ON CONFLICT(user_id, role_id) DO UPDATE SET granted_by = excluded.granted_by, expires_at = excluded.expires_at`)
    .run(userId, role_id, unit_id, req.user.id, now(), until ? until.toISOString() : null);
  // A role given adds authority, and each request reads the person's roles afresh (scopeFor), so it applies at once and
  // they stay signed in (owner's decision, 18 December 2026, U8). A role taken away, ended or changed still ends their
  // sessions (ADR-0035): there the danger is a session that keeps what it no longer has.
  const revoked = 0;
  audit(ctx, { actor_id: req.user.id, action: 'grant_role', entity: 'role', entity_id: role_id, subject_id: userId, unit_id, detail: `${role!.name}${until ? ` until ${lastDayOf(ctx, req.user, until)}` : ''}; sessions revoked: ${revoked}`, ip: clientIp(req) });
  res.json({ ok: true, sessionsRevoked: revoked, expires_at: until ? until.toISOString() : null } satisfies RoleGranted);
}));

/** "Why can they?": every grant behind what a member can do, in the units the caller manages roles or reads detail in. */
orgRouter.get('/team/:userId/why', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const userId = String(req.params.userId);
  const units = userId === req.user.id
    ? undefined
    : [...new Set([...unitsWith(scope, PERMISSIONS.MANAGE_ROLES), ...unitsWith(scope, PERMISSIONS.VIEW_MEMBER_DETAIL)])];
  if (units && !units.length) throw forbidden('You do not manage roles anywhere.');
  res.json({ units: explainAccess(ctx, userId, units) } satisfies WhyCan);
}));

orgRouter.delete('/team/:userId/roles/:roleId', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const userId = String(req.params.userId);
  const role = ctx.db.prepare('SELECT * FROM roles WHERE id = ?').get(String(req.params.roleId)) as RoleRow | undefined;
  if (!role) throw notFound('No such role.');
  if (role.is_default || role.key === 'unit-leader') throw badRequest('That role is tied to membership or ownership.');
  stepUpOnInstanceAuthority(req, scope, [role.unit_id]);
  // Whoever may give the role may take it back. A Unit Manager gives one whatever the holder's own position is
  // (validateRoleGrant), so one given by mistake to another Unit Manager or to the unit's leader is theirs to end too.
  if (!isUnitOwner(ctx, req.user.id, role.unit_id) && !orgStaffing(ctx, scope, role.unit_id)) {
    if (!can(scope, PERMISSIONS.MANAGE_ROLES, role.unit_id)) throw forbidden('You cannot manage roles there.');
    if (role.position >= positionIn(scope, role.unit_id)) throw forbidden('That role is at or above your own.', 'hierarchy');
    if (positionIn(scopeFor(ctx, { id: userId }), role.unit_id) >= positionIn(scope, role.unit_id)) throw forbidden('You cannot change roles for a Marine at or above your own position.', 'hierarchy');
  }
  const r = ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ? AND role_id = ?').run(userId, role.id);
  if (!r.changes) throw notFound('That Marine does not hold that role.');
  const revoked = invalidateUserSessions(ctx, userId);
  audit(ctx, { actor_id: req.user.id, action: 'revoke_role', entity: 'role', entity_id: role.id, subject_id: userId, unit_id: role.unit_id, detail: `${role.name}; sessions revoked: ${revoked}`, ip: clientIp(req) });
  res.json({ ok: true, sessionsRevoked: revoked } satisfies SessionsRevoked);
}));

orgRouter.get('/team', wrap((req, res) => {
  const ctx = req.ctx;
  const scope = scopeFor(ctx, req.user, req);
  const ids = JSON.stringify(visibleUserIds(ctx, scope, req.user.id));
  const allowed = new Set(scope.readableUnitIds);
  // Id lists go in as one JSON value, so the query plans as a search by person however many there are, and no list is
  // ever too long for SQLite's limit on bound values.
  const people = ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, u.middle_initial, u.mos, u.rank_id, r.abbr AS rank_abbr, r.grade AS rank_grade, r.sort AS rank_sort FROM users u LEFT JOIN ranks r ON r.id = u.rank_id
      WHERE u.active = 1 AND u.id IN (SELECT value FROM json_each(?)) ORDER BY r.sort DESC, u.last_name, u.first_name, u.id`).all(ids) as Array<Omit<TeamPerson, 'memberships' | 'roles' | 'canOpen'>>;
  const memberships = ctx.db.prepare(`SELECT um.user_id, um.unit_id, um.is_primary, um.billet, u.name AS unit_name, u.short_name AS unit_short FROM unit_members um JOIN units u ON u.id = um.unit_id
      WHERE um.user_id IN (SELECT value FROM json_each(?)) AND u.active = 1 ORDER BY um.user_id, um.is_primary DESC, um.unit_id`).all(ids) as Array<{ user_id: string; unit_id: string; is_primary: number; billet: string | null; unit_name: string; unit_short: string | null }>;
  const roleRows = scope.readableUnitIds.length ? ctx.db.prepare(`SELECT mr.user_id, mr.unit_id, r.id, r.name, r.color, r.position, r.key FROM member_roles mr JOIN roles r ON r.id = mr.role_id
      WHERE mr.user_id IN (SELECT value FROM json_each(?)) AND mr.unit_id IN (SELECT value FROM json_each(?)) AND (mr.expires_at IS NULL OR mr.expires_at > ?) ORDER BY r.position DESC, mr.unit_id, r.id`)
    .all(ids, JSON.stringify(scope.readableUnitIds), now()) as Array<{ user_id: string; unit_id: string; id: string; name: string; color: string | null; position: number; key: string | null }> : [];
  const membershipsBy = new Map<string, typeof memberships>();
  for (const m of memberships) {
    if (m.user_id !== req.user.id && !allowed.has(m.unit_id)) continue;
    const list = membershipsBy.get(m.user_id);
    if (list) list.push(m); else membershipsBy.set(m.user_id, [m]);
  }
  const rolesBy = new Map<string, typeof roleRows>();
  for (const r of roleRows) {
    const list = rolesBy.get(r.user_id);
    if (list) list.push(r); else rolesBy.set(r.user_id, [r]);
  }
  // Whether the reader may open each person's page, from everyone's scope read at once rather than one person at a time.
  const targets = scopesFor(ctx, people.map((p) => p.id), req);
  const roster = people.map((p): TeamPerson => ({
    ...p,
    memberships: membershipsBy.get(p.id) ?? [],
    roles: rolesBy.get(p.id) ?? [],
    canOpen: p.id === req.user.id || detailUnitsFor(ctx, scope, p.id, targets.get(p.id)).length > 0,
  }));
  if (roster.length > 1) audit(ctx, { actor_id: req.user.id, action: 'view_roster', detail: `${roster.length} personnel`, ip: clientIp(req) });
  const body: TeamResponse = { roster, readableUnitIds: scope.readableUnitIds, manageMembers: unitsWith(scope, PERMISSIONS.MANAGE_MEMBERS), manageRoles: unitsWith(scope, PERMISSIONS.MANAGE_ROLES), counsel: unitsWith(scope, PERMISSIONS.COUNSEL), exportUnits: unitsWith(scope, PERMISSIONS.EXPORT_DATA) };
  res.json(body);
}));

/** The most of each kind of record the Marine page lists. A longer list is cut (dated records to their newest), and its count says how many. */
const MEMBER_LIST_LIMIT = 500;
// What the page's lists of activities and awards show, and the balance by area adds up: not notes, links, citations or
// evidence, which open from the record itself. The other kinds go whole, because the page opens and edits them in place.
const MEMBER_ACTIVITY = 'id, user_id, unit_id, visibility, version, frozen_at, created_at, updated_at, date, end_date, start_time, end_time, ongoing, title, category, eval_area, quantity, unit_label, dollar_amount, dollar_type, result, status';
const MEMBER_AWARD = 'id, user_id, unit_id, visibility, version, frozen_at, created_at, updated_at, period_start, date, name, type, status';

/**
 * The units a Marine's page lists, by Unit Instance, in the page's order: a report or an analysis about them reads one
 * instance's units together (subjectUnits), so the page offers one for each. A unit in no instance stands alone.
 */
function detailInstancesOf(ctx: AppContext, unitIds: string[]): MemberDetailResponse['detailInstances'] {
  const rows = ctx.db.prepare(
    `SELECT u.id, u.name, u.short_name, u.org_id, o.name AS org_name, o.short_name AS org_short FROM units u LEFT JOIN organizations o ON o.id = u.org_id
      WHERE u.id IN (SELECT value FROM json_each(?))`
  ).all(JSON.stringify(unitIds)) as Array<{ id: string; name: string; short_name: string | null; org_id: string | null; org_name: string | null; org_short: string | null }>;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: MemberDetailResponse['detailInstances'] = [];
  const byOrg = new Map<string, MemberDetailResponse['detailInstances'][number]>();
  for (const id of unitIds) {
    const u = byId.get(id);
    if (!u) continue;
    const unit = { id: u.id, name: u.name, short_name: u.short_name };
    const group = u.org_id ? byOrg.get(u.org_id) : undefined;
    if (group) { group.units.push(unit); continue; }
    const made = { org_id: u.org_id, org_name: u.org_id ? u.org_short || u.org_name : null, units: [unit] };
    if (u.org_id) byOrg.set(u.org_id, made);
    out.push(made);
  }
  return out;
}

orgRouter.get('/team/:userId', wrap((req, res) => {
  const ctx = req.ctx;
  const id = String(req.params.userId);
  const isSelf = id === req.user.id;
  const scope = scopeFor(ctx, req.user, req);
  const units = isSelf ? scope.unitIds : detailUnitsFor(ctx, scope, id);
  if (!isSelf && !units.length) throw forbidden('You can see this Marine on a roster but cannot open their record in any shared unit.');
  const person = ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, u.middle_initial, u.mos, u.eas, u.rank_id, u.email, u.last_login_at, r.abbr AS rank_abbr, r.grade AS rank_grade, r.name AS rank_name FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ? AND u.active = 1`).get(id) as MemberDetailResponse['person'] | undefined;
  if (!person) throw notFound('No such Marine.');
  if (!isSelf) {
    delete person.email;
    // When they last signed in is account status: the Marine's, and theirs who manage the Marine, as the roster and the
    // personnel record give it. Reading the Marine's records is not managing them (ADR-0040).
    if (!personnelAccess(ctx, scope, req.user.id, id).manageIn.length) delete person.last_login_at;
    // The page lists what the Marine shared with every unit here, so each of those units keeps the read in its own access
    // log, and each Unit Instance in its trail, as a report about them is filed (build_report).
    for (const unit of units) audit(ctx, { actor_id: req.user.id, action: 'view_member', entity: 'user', entity_id: id, subject_id: id, unit_id: unit, ip: clientIp(req) });
  }
  const shared = JSON.stringify(units);
  const unitClause = isSelf ? '' : "AND visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))";
  const unitArgs = isSelf ? [] : [shared];
  // Each list and its count read the same rows, so a list cut to its newest says truly how many there are.
  const listed = (from: string, where: string, args: unknown[], order: string, columns = '*') => ({
    rows: ctx.db.prepare(`SELECT ${columns} FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ?`).all(...args, MEMBER_LIST_LIMIT) as Array<Record<string, unknown>>,
    count: (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where}`).get(...args) as { n: number }).n,
  });
  const scoped = (table: 'activities' | 'trainings' | 'awards' | 'duties', columns = '*') => {
    const l = listed(table, `user_id = ? AND deleted_at IS NULL ${unitClause}`, [id, ...unitArgs], `date DESC${table === 'duties' ? ', start_time DESC' : ''}`, columns);
    return { rows: l.rows.map((r) => hydrate(r, table)!), count: l.count };
  };
  const activities = scoped('activities', MEMBER_ACTIVITY);
  const awards = scoped('awards', MEMBER_AWARD);
  const dutyList = scoped('duties');
  const duties = withDutyNames(ctx, req.user.id, dutyList.rows as StoredDuty[], scope);
  // How much evidence each training holds (ADR-0025), where this reader could open it: the files are theirs to list and
  // open by the same rule (canRead), so a count is never given for a training whose files would be refused.
  // Each says what its course values were verified against (ADR-0029): catalog entries name no one.
  const trainingList = scoped('trainings');
  const trainings = withCourseDetail(ctx, trainingList.rows as Array<Training & Record<string, unknown>>);
  const evidence = new Map(withEvidenceCounts(ctx, trainings.filter((t) => canRead(scope, req.user.id, t as unknown as RecordRow)) as unknown as Array<Record<string, unknown>>).map((t) => [String(t.id), t.evidence_count]));
  // A counseling still in draft is its counselor's alone; one shared for review is the Marine's to read too; the unit
  // reads a counseling once it is final (ADR-0027).
  const counselingList = isSelf
    ? listed('counselings', "user_id = ? AND deleted_at IS NULL AND (stage <> 'draft' OR counselor_id = user_id OR counselor_id IS NULL)", [id], 'date DESC')
    : listed('counselings', "user_id = ? AND deleted_at IS NULL AND (counselor_id = ? OR (visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?)) AND stage = 'final'))", [id, req.user.id, shared], 'date DESC');
  const counselings = withCounselingDetail(ctx, req.user.id, counselingList.rows as CounselingRow[], scope);
  // Goals and open tasks in the order they were set, as the page has always listed them: read newest first, so a cut
  // list keeps its newest like every other list here, then put back in that order.
  const goalList = listed('goals', `(user_id = ? OR assignee_id = ?) AND deleted_at IS NULL ${unitClause}`, [id, id, ...unitArgs], 'created_at DESC, id DESC');
  goalList.rows.reverse();
  // Read as stored, so their filters are JSON until withGoalProgress parses them.
  const goals = withGoalProgress(ctx, goalList.rows as Array<Omit<Goal, 'filters'> & { filters: string } & Record<string, unknown>>);
  const taskList = listed('tasks', `(user_id = ? OR assignee_id = ?) AND deleted_at IS NULL AND status <> 'completed' ${unitClause}`, [id, id, ...unitArgs], 'created_at DESC, id DESC');
  taskList.rows.reverse();
  const body: MemberDetailResponse = {
    person,
    memberships: ctx.db.prepare(`SELECT um.unit_id, um.is_primary, um.billet, um.joined_at, u.name AS unit_name, u.short_name AS unit_short FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? AND u.active = 1 ${isSelf ? '' : 'AND um.unit_id IN (SELECT value FROM json_each(?))'}`).all(id, ...unitArgs) as MemberDetailResponse['memberships'],
    roles: ctx.db.prepare(`SELECT mr.unit_id, r.id, r.name, r.color, r.position, r.permissions, r.key, mr.expires_at FROM member_roles mr JOIN roles r ON r.id = mr.role_id
                           WHERE mr.user_id = ? AND (mr.expires_at IS NULL OR mr.expires_at > ?) ${isSelf ? '' : 'AND mr.unit_id IN (SELECT value FROM json_each(?))'} ORDER BY r.position DESC`).all(id, now(), ...unitArgs) as MemberDetailResponse['roles'],
    // Where they have served (ADR-0009): all of it on one's own page; for a leader, the units of the leader's own Unit
    // Instance that the leader can open, so neither another command nor a sibling team's roster is learned from it.
    history: isSelf ? membershipHistory(ctx, id, null) : membershipHistory(ctx, id, [...new Set(units.map((u) => orgOfUnit(ctx, u)).filter((o): o is string => Boolean(o)))], 200, scope.viewableUnitIds),
    detailUnits: units,
    detailInstances: detailInstancesOf(ctx, units),
    canCounsel: units.filter((u) => can(scope, PERMISSIONS.COUNSEL, u)),
    canManageMembers: units.filter((u) => can(scope, PERMISSIONS.MANAGE_MEMBERS, u)),
    activities: activities.rows as unknown as MemberActivity[], trainings: trainings.map((t) => (evidence.has(t.id) ? { ...t, evidence_count: evidence.get(t.id) } : t)), awards: awards.rows as unknown as MemberAward[], duties, counselings, goals, tasks: taskList.rows as unknown as Task[],
    counts: { activities: activities.count, trainings: trainingList.count, awards: awards.count, duties: dutyList.count, counselings: counselingList.count, goals: goalList.count, tasks: taskList.count },
    listLimit: MEMBER_LIST_LIMIT,
  };
  res.json(body);
}));

orgRouter.put('/team/:userId/profile', wrap((req, res) => {
  const ctx = req.ctx;
  const id = String(req.params.userId);
  const scope = scopeFor(ctx, req.user, req);
  const target = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(id) as Record<string, unknown> | undefined;
  if (!target) throw notFound('No such Marine.');
  // Those who manage the Marine's membership keep their personnel facts: Manage members, above them (ADR-0017). Reading
  // their records is not needed, so a Unit Manager corrects a rank without opening anything the Marine wrote.
  const managed = personnelAccess(ctx, scope, req.user.id, id).manageIn;
  if (!managed.length) throw forbidden('You cannot edit that Marine’s profile.');
  // One person, one profile, kept by one command: the Unit Instance that holds their primary unit (ADR-0009). Leading them
  // in another instance is no claim on the name and rank every instance they serve in reads. The refusal does not say where.
  const units = profileUnitsFor(ctx, managed, id);
  if (!units.length) throw forbidden('Their profile is kept by the command that holds their primary unit.', 'cross_instance');
  stepUpOnInstanceAuthority(req, scope, units);
  // Their timezone is how their own dates and times are shown to them: a setting, not a personnel fact, and theirs alone
  // to change (Settings). Asked for here it is refused whole, so nothing sent beside it is saved by half.
  if (req.body && typeof req.body === 'object' && 'timezone' in req.body) throw forbidden('A timezone is that Marine’s own to set, in their settings.', 'own_setting');
  const body = parse(profileSchema.omit({ email: true, timezone: true }), req.body);
  if (body.rank_id && !ctx.db.prepare('SELECT 1 FROM ranks WHERE id = ?').get(body.rank_id)) throw badRequest('No such rank.', { fieldErrors: { rank_id: 'No such rank.' } });
  // What the personnel feed sets, only the feed changes, for a leader as for the Marine (ADR-0009).
  const attempted = sourcedFieldsFor(ctx, id).filter((f) => (body as Record<string, unknown>)[f] !== undefined && (body as Record<string, unknown>)[f] !== target[f]);
  if (attempted.length) {
    throw badRequest(`${attempted.length === 1 ? 'That field comes' : 'Those fields come'} from the personnel feed and cannot be edited here. Correct it in the personnel system the feed mirrors.`,
      { code: 'field_is_sourced', fieldErrors: Object.fromEntries(attempted.map((f) => [f, 'Set by the personnel feed.'])) });
  }
  const entries = Object.entries(body).filter(([, v]) => v !== undefined);
  if (!entries.length) return res.json({ ok: true, changed: [] } satisfies ProfileSaved);
  withPersonnelNote(ctx, { actorId: req.user.id, source: 'leader' }, () =>
    ctx.db.prepare(`UPDATE users SET ${entries.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...entries.map(([, v]) => v), now(), id));
  audit(ctx, { actor_id: req.user.id, action: 'edit_member_profile', entity: 'user', entity_id: id, subject_id: id, unit_id: units[0] || null, detail: entries.map(([k]) => k).join(', '), ip: clientIp(req) });
  // Told only when the rank really changed (ADR-0031): saving the same rank, or a name alone, is not news to them.
  if (entries.some(([k, v]) => k === 'rank_id' && v !== target.rank_id)) notify(ctx, id, { kind: 'profile', title: 'Profile updated by your leadership', message: `${req.user.first_name} ${req.user.last_name} updated: ${entries.map(([k]) => k).join(', ')}.`, actionUrl: '/settings', actorId: req.user.id, orgId: orgOfUnit(ctx, units[0]) });
  res.json({ ok: true, changed: entries.map(([k]) => k) } satisfies ProfileSaved);
}));

const joinCodeSchema = z.object({
  role_id: z.string().max(120).nullish(),
  note: text(200).nullish(),
  max_uses: z.number().int().min(1).max(1000).nullish(),
  expires_in_hours: z.number().int().min(1).max(24 * 365).nullish(),
});

orgRouter.post('/units/:unitId/join-codes', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  stepUpOnInstanceAuthority(req, scope, [String(req.params.unitId)]);
  res.status(201).json(createInvite(req.ctx, req.user, scope, String(req.params.unitId), parse(joinCodeSchema, req.body), clientIp(req)) satisfies JoinCodeCreated);
}));

orgRouter.get('/units/:unitId/join-codes', wrap((req, res) => {
  res.json({ invites: listInvites(req.ctx, scopeFor(req.ctx, req.user, req), String(req.params.unitId)) } satisfies JoinCodeList);
}));

orgRouter.delete('/units/:unitId/join-codes/:inviteId', wrap((req, res) => {
  const scope = scopeFor(req.ctx, req.user, req);
  stepUpOnInstanceAuthority(req, scope, [String(req.params.unitId)]);
  res.json(revokeInvite(req.ctx, req.user, scope, String(req.params.unitId), String(req.params.inviteId), clientIp(req)) satisfies Ok);
}));

orgRouter.get('/join-codes/:code', wrap((req, res) => {
  const found = peekInvite(req.ctx, String(req.params.code));
  if (!found) throw notFound('That invite code is not valid.');
  res.json(found satisfies JoinCodePeek);
}));

orgRouter.post('/join-codes/:code/join', wrap((req, res) => {
  res.json(redeemInvite(req.ctx, req.user, String(req.params.code), clientIp(req)) satisfies JoinedWithCode);
}));
