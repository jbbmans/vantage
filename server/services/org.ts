import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import { ROLE_TEMPLATE, PERMISSIONS, has, ALL_PERMISSIONS, NAMED_ONLY_BITS, RECORD_READING_BITS, ORG_ROLES, type OrgRole } from '../../shared/permissions.ts';
import { assertSameInstance, can, chainBits, isUnitOwner, orgCan, orgOfUnit, positionIn, scopeFor, type Scope } from '../authz/scope.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { parse } from '../lib/http.ts';
import { now, slug } from '../lib/ids.ts';
import { lastDayOf } from '../lib/zone.ts';
import { audit } from './audit.ts';
import { invalidateUserSessions } from '../auth/sessions.ts';
import { RECORD_TABLE_NAMES } from './records.ts';
import { notify, notifyOrg } from './notifications.ts';
import { releaseClaimsOnDeparture } from './work.ts';
import { assertCanFoundUnitInstance } from './deployment.ts';
import { noteMembershipEnd, noteMembershipStart, type EndReason, type StartReason } from './membership.ts';
import { endPersonnelOnDeparture } from './personnelRecords.ts';
import type { OrgSummary, UnitView } from '../../shared/api/me.ts';
import type { LeadershipTransferred, MoveResult } from '../../shared/api/org.ts';

export interface UnitRow { id: string; code: string; name: string; short_name: string | null; echelon: string; location: string | null; parent_id: string | null; owner_user_id: string | null; active: number; created_at: string }

export const getUnit = (ctx: AppContext, id: string) => ctx.db.prepare('SELECT * FROM units WHERE id = ? AND active = 1').get(id) as UnitRow | undefined;

export function ancestorIds(ctx: AppContext, unitIds: string[]): string[] {
  const out = new Set<string>();
  const stmt = ctx.db.prepare('SELECT parent_id FROM units WHERE id = ?');
  for (const start of unitIds) {
    let current: string | null = start;
    let guard = 0;
    while (current && !out.has(current) && guard++ < 50) {
      out.add(current);
      current = (stmt.get(current) as { parent_id: string | null } | undefined)?.parent_id ?? null;
    }
  }
  return [...out];
}

export function wouldCycle(ctx: AppContext, unitId: string, parentId: string): boolean {
  let current: string | null = parentId;
  const stmt = ctx.db.prepare('SELECT parent_id FROM units WHERE id = ?');
  let guard = 0;
  while (current && guard++ < 50) {
    if (current === unitId) return true;
    current = (stmt.get(current) as { parent_id: string | null } | undefined)?.parent_id ?? null;
  }
  return false;
}

export function seedRoles(ctx: AppContext, unitId: string) {
  const existing = (ctx.db.prepare('SELECT COUNT(*) AS n FROM roles WHERE unit_id = ?').get(unitId) as { n: number }).n;
  if (existing) return;
  const insert = ctx.db.prepare('INSERT INTO roles (id, unit_id, key, name, description, color, position, permissions, is_default, is_system, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)');
  for (const r of ROLE_TEMPLATE) insert.run(`${unitId}:${r.key}`.slice(0, 120), unitId, r.key, r.name, r.description, r.color, r.position, r.permissions, r.is_default ? 1 : 0, now());
}

export const ownerRoleId = (unitId: string) => `${unitId}:${ROLE_TEMPLATE.find((r) => r.owner)!.key}`.slice(0, 120);
export const defaultRoleId = (ctx: AppContext, unitId: string) => (ctx.db.prepare('SELECT id FROM roles WHERE unit_id = ? AND is_default = 1 LIMIT 1').get(unitId) as { id: string } | undefined)?.id ?? null;

export function primaryOrgOf(ctx: AppContext, userId: string): { unitId: string; orgId: string | null } | null {
  const row = ctx.db.prepare('SELECT um.unit_id, u.org_id FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? AND um.is_primary = 1 LIMIT 1')
    .get(userId) as { unit_id: string; org_id: string | null } | undefined;
  return row ? { unitId: row.unit_id, orgId: row.org_id } : null;
}

/**
 * Seat a person in a unit. The account is not touched: whoever they were before, they are still (ADR-0009). `reason`
 * is written on the membership period this opens, and only when it opens one: re-seating a member changes no history.
 * Returns whether they joined, which is false for someone already a member of the unit.
 */
export function addMember(ctx: AppContext, userId: string, unitId: string, { invitedBy = null, primary = false, billet = null, reason = null }: { invitedBy?: string | null; primary?: boolean; billet?: string | null; reason?: StartReason | null } = {}): boolean {
  const current = primaryOrgOf(ctx, userId);
  // Enrollment in one Unit Instance never takes the primary unit a person holds in another: that one is theirs to move.
  const isPrimary = !current || (primary && current.orgId === orgOfUnit(ctx, unitId)) ? 1 : 0;
  return ctx.db.transaction(() => {
    const joining = !ctx.db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, unitId);
    if (isPrimary) ctx.db.prepare('UPDATE unit_members SET is_primary = 0 WHERE user_id = ?').run(userId);
    ctx.db.prepare(
      `INSERT INTO unit_members (user_id, unit_id, is_primary, billet, joined_at, invited_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, unit_id) DO UPDATE SET is_primary = MAX(unit_members.is_primary, excluded.is_primary), billet = COALESCE(excluded.billet, unit_members.billet)`
    ).run(userId, unitId, isPrimary, billet, now(), invitedBy);
    if (joining && reason) noteMembershipStart(ctx, userId, unitId, reason, invitedBy);
    const def = defaultRoleId(ctx, unitId);
    // The default role is granted by whoever seats the person, so "Until proven" holds for it as for any role they hand
    // out: one widened to read records waits for an account they opened, as a join code's role does (ADR-0013).
    const role = def && !ctx.db.prepare('SELECT 1 FROM member_roles WHERE user_id = ? AND role_id = ?').get(userId, def)
      ? ctx.db.prepare('SELECT name, permissions FROM roles WHERE id = ?').get(def) as { name: string; permissions: number } | undefined : undefined;
    if (def && role && mayCarryRole(ctx, invitedBy, userId, unitId, role, invitedBy)) ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, def, unitId, invitedBy, now());
    return joining;
  })();
}

/**
 * Make one of a person's units their primary unit. Whether the move is the caller's to make is decided where it is asked
 * for: a leader here cannot take a primary unit held in another Unit Instance (ADR-0008).
 */
export function setPrimaryUnit(ctx: AppContext, userId: string, unitId: string) {
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE unit_members SET is_primary = 0 WHERE user_id = ?').run(userId);
    ctx.db.prepare('UPDATE unit_members SET is_primary = 1 WHERE user_id = ? AND unit_id = ?').run(userId, unitId);
  })();
}

/**
 * Unit Instance roles are held by members (ADR-0010). When someone leaves the last unit they had in a Unit Instance, the
 * roles they held there end with it, each on the record. Returns the roles ended.
 */
export function endInstanceRolesOnDeparture(ctx: AppContext, userId: string, orgId: string | null, actorId: string | null, reason: EndReason): OrgRole[] {
  if (!orgId) return [];
  if (ctx.db.prepare('SELECT 1 FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? AND u.org_id = ? LIMIT 1').get(userId, orgId)) return [];
  const held = (ctx.db.prepare('SELECT role FROM org_roles WHERE org_id = ? AND user_id = ?').all(orgId, userId) as Array<{ role: OrgRole }>).map((r) => r.role);
  if (!held.length) return [];
  ctx.db.prepare('DELETE FROM org_roles WHERE org_id = ? AND user_id = ?').run(orgId, userId);
  for (const role of held) {
    audit(ctx, { actor_id: actorId, action: 'org_role_ended', entity: 'organization', entity_id: orgId, org_id: orgId, subject_id: userId, detail: `${role} (${ORG_ROLES[role]?.label ?? role}): left the Unit Instance (${reason})` });
  }
  return held;
}

/**
 * True when `unitId` is the only unit of its Unit Instance this person belongs to, so removing them from it takes them out
 * of the instance, and with it any Unit Instance role they hold there.
 */
export function lastUnitInInstance(ctx: AppContext, userId: string, unitId: string): boolean {
  return !ctx.db.prepare('SELECT 1 FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? AND um.unit_id <> ? AND u.org_id IS (SELECT org_id FROM units WHERE id = ?) LIMIT 1').get(userId, unitId, unitId);
}

/**
 * promote: false leaves the primary unit for the caller to place, as a move does, so it passes straight across.
 * endInstanceRoles: false keeps Unit Instance roles while the person is out of the instance (they confer nothing until
 * they are back): a move between its units, which seats them again at once. Every departure ends them, a roster
 * separation included; the feed keeps what it ended so its restore can give it back (ADR-0010).
 */
export function removeMember(ctx: AppContext, userId: string, unitId: string, actorId: string | null = null, reason: EndReason = 'removed', { promote = true, endInstanceRoles = true }: { promote?: boolean; endInstanceRoles?: boolean } = {}) {
  return ctx.db.transaction(() => {
    const frozenAt = now();
    let recordsFrozen = 0;
    for (const table of RECORD_TABLE_NAMES) {
      recordsFrozen += ctx.db.prepare(`UPDATE ${table} SET frozen_at = ?, updated_at = ?, version = version + 1 WHERE user_id = ? AND unit_id = ? AND visibility = 'unit' AND deleted_at IS NULL AND frozen_at IS NULL`).run(frozenAt, frozenAt, userId, unitId).changes;
    }
    const roles = ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ? AND unit_id = ?').run(userId, unitId).changes;
    for (const table of ['tasks', 'goals']) ctx.db.prepare(`UPDATE ${table} SET assignee_id = NULL, updated_at = ?, version = version + 1 WHERE assignee_id = ? AND unit_id = ? AND deleted_at IS NULL`).run(frozenAt, userId, unitId);
    const claimsReleased = releaseClaimsOnDeparture(ctx, userId, unitId, actorId);
    const wasPrimary = ctx.db.prepare('SELECT is_primary FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, unitId) as { is_primary: number } | undefined;
    // The membership ends; its period stays, saying when, why and by whom (ADR-0009).
    if (ctx.db.prepare('DELETE FROM unit_members WHERE user_id = ? AND unit_id = ?').run(userId, unitId).changes) noteMembershipEnd(ctx, userId, unitId, reason, actorId);
    const leaderEnded = endLeadershipOnDeparture(ctx, userId, unitId, actorId, reason);
    if (wasPrimary?.is_primary && promote) {
      // The primary unit stays in the Unit Instance it was in while the person still belongs to one of its units.
      const next = ctx.db.prepare('SELECT um.unit_id FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? ORDER BY (u.org_id IS ?) DESC, um.joined_at LIMIT 1')
        .get(userId, orgOfUnit(ctx, unitId)) as { unit_id: string } | undefined;
      if (next) ctx.db.prepare('UPDATE unit_members SET is_primary = 1 WHERE user_id = ? AND unit_id = ?').run(userId, next.unit_id);
    }
    const instanceRolesEnded = endInstanceRoles ? endInstanceRolesOnDeparture(ctx, userId, orgOfUnit(ctx, unitId), actorId, reason) : [];
    // So does their personnel record there: supervisor, check-in, responsibilities, and anyone they supervised (ADR-0017).
    const personnel = endInstanceRoles ? endPersonnelOnDeparture(ctx, userId, orgOfUnit(ctx, unitId), actorId) : { responsibilitiesEnded: 0, supervisionsEnded: 0 };
    // frozenAt: the moment its records carry as frozen, for whoever may give the membership back (the personnel feed).
    return { roles, recordsFrozen, frozenAt, claimsReleased, instanceRolesEnded, leaderEnded, ...personnel };
  })();
}

/**
 * A unit is led by a member of it (ADR-0013). Whatever path ends its leader's membership (a removal, a transfer, the
 * personnel feed's separation, removal from the Unit Instance) ends the leadership with it: the unit is led from above
 * until a Unit Manager names a leader, and the Unit Instance's Lead Unit Managers are told. Returns whether it did.
 */
export function endLeadershipOnDeparture(ctx: AppContext, userId: string, unitId: string, actorId: string | null, reason: EndReason): boolean {
  const unit = ctx.db.prepare('SELECT name, short_name, org_id FROM units WHERE id = ? AND owner_user_id = ?').get(unitId, userId) as { name: string; short_name: string | null; org_id: string | null } | undefined;
  if (!unit) return false;
  ctx.db.prepare('UPDATE units SET owner_user_id = NULL WHERE id = ? AND owner_user_id = ?').run(unitId, userId);
  audit(ctx, { actor_id: actorId, action: 'unit_leader_ended', entity: 'unit', entity_id: unitId, unit_id: unitId, subject_id: userId, detail: `${unit.name}: the leader is no longer a member (${reason})` });
  if (unit.org_id) {
    const person = ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(userId) as { first_name: string; last_name: string } | undefined;
    const who = person ? `${person.first_name} ${person.last_name}` : 'Its leader';
    notifyOrg(ctx, unit.org_id, 'org.owners', { kind: 'unit', title: `${unit.short_name || unit.name} has no leader`, message: `${who} no longer belongs to it, so no longer leads it. It is led from above until a Unit Manager names its leader.`, actionUrl: `/console/${unit.org_id}/units` });
  }
  return true;
}

/** Naming a leader signs the one before out and takes the role from them, so they are told why, unless they named the other themselves. */
export function tellFormerLeader(ctx: AppContext, actor: Pick<SessionUser, 'id'>, former: string | null, leaderId: string, unitName: string, orgId: string | null) {
  if (!former || former === leaderId) return;
  notify(ctx, former, { kind: 'unit', title: `You no longer lead ${unitName}`, message: 'Somebody else was named its leader, and what you recorded stays.', actionUrl: '/team', actorId: actor.id, orgId });
}

export function claimUnit(ctx: AppContext, unitId: string, ownerId: string, reason: StartReason = 'leader_assigned') {
  const previous = (ctx.db.prepare('SELECT owner_user_id FROM units WHERE id = ?').get(unitId) as { owner_user_id: string | null } | undefined)?.owner_user_id || null;
  let sessionsRevoked = 0;
  ctx.db.transaction(() => {
    seedRoles(ctx, unitId);
    addMember(ctx, ownerId, unitId, { primary: false, reason });
    ctx.db.prepare('UPDATE units SET owner_user_id = ? WHERE id = ?').run(ownerId, unitId);
    ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(ownerId, ownerRoleId(unitId), unitId, ownerId, now());
    if (previous && previous !== ownerId) {
      ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ? AND unit_id = ? AND role_id IN (SELECT id FROM roles WHERE unit_id = ? AND (permissions & ?) <> 0)').run(previous, unitId, unitId, PERMISSIONS.ADMINISTRATOR);
      sessionsRevoked += invalidateUserSessions(ctx, previous);
    }
  })();
  return { previous, sessionsRevoked };
}

/**
 * The parent a unit change names: a unit's id, null for none, undefined when the change names none. Anything else is
 * refused, so the check on the parent and the change itself always read the same unit.
 */
export function parentIdIn(body: { parent_id?: unknown }): string | null | undefined {
  const value = body.parent_id;
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'string' && value.length <= 120) return value;
  throw badRequest('Choose the parent unit from the list.', { fieldErrors: { parent_id: 'Not a unit.' } });
}

/** What a unit is called and where it is: text, no longer than its form takes, or nothing. */
const unitWords = z.object({
  name: z.string().nullish(), short_name: z.string().max(40).nullish(), code: z.string().max(120).nullish(),
  echelon: z.string().max(40).nullish(), location: z.string().max(120).nullish(),
});

export function createUnit(ctx: AppContext, actor: SessionUser, scope: Scope, body: { name?: string; short_name?: string | null; code?: string | null; echelon?: string | null; location?: string | null; parent_id?: string | null }, ip?: string) {
  parse(unitWords, body);
  const name = String(body.name || '').trim();
  if (!name || name.length > 120) throw badRequest('A unit needs a name under 120 characters.', { fieldErrors: { name: 'Required (limit 120 characters).' } });
  const parentId = parentIdIn(body) ?? null;
  if (parentId) {
    if (!getUnit(ctx, parentId)) throw badRequest('No such parent unit.');
    if (!can(scope, PERMISSIONS.MANAGE_UNITS, parentId)) throw forbidden('You cannot create units under that parent.');
  } else {
    // A unit with no parent founds a Unit Instance whose founder becomes its Lead Unit Manager. That is self-service: the
    // platform's policy, the same for everyone, staff included, and always off under MCEN. Vantage Administrators create
    // Unit Instances in their own console instead, which gives them no role inside one (ADR-0010).
    if (!ctx.runtime.selfServiceUnits) throw forbidden('New Unit Instances are set up by Vantage Administrators in the Vantage Administrator console. Ask through Support, or ask to join an existing unit.', 'org_creation_closed');
    const limit = ctx.runtime.selfServiceUnitLimit;
    const mine = (ctx.db.prepare(
            'SELECT COUNT(*) AS n FROM units WHERE owner_user_id = ? AND parent_id IS NULL AND active = 1'
    ).get(actor.id) as { n: number }).n;
    if (mine >= limit) throw forbidden(`You have already created ${mine} ${mine === 1 ? 'Unit Instance' : 'Unit Instances'}. That is the limit.`, 'unit_limit');
  }
  if (!parentId) assertCanFoundUnitInstance(ctx);
  const code = slug(String(body.code || body.short_name || name));
  if (!code) throw badRequest('That name produces an empty unit code.');
  if (ctx.db.prepare('SELECT 1 FROM units WHERE id = ?').get(code)) throw conflict('That unit code already exists.', 'duplicate_code');
  // Whoever creates a unit through the chain of command leads it. Someone who may only through an organization role
  // (its structure, not its records) does not: the unit is led from above until its leader is named.
  const unitBits = parentId ? (scope.sources[parentId] || []).filter((x) => x.kind !== 'org' && x.kind !== 'vantage').reduce((b, x) => b | x.bits, 0) : 0;
  const ledFromAbove = Boolean(parentId) && !has(unitBits, PERMISSIONS.MANAGE_UNITS);
  ctx.db.transaction(() => {
    ctx.db.prepare('INSERT INTO units (id, code, name, short_name, echelon, location, parent_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(code, code, name, body.short_name?.trim() || null, body.echelon || 'section', body.location?.trim() || null, parentId, now());
    if (ledFromAbove) seedRoles(ctx, code);
    else claimUnit(ctx, code, actor.id, 'unit_created');
    // At the top, the person who founded the Unit Instance is its first Lead Unit Manager.
    if (!parentId) {
      ctx.db.prepare('UPDATE organizations SET created_by = ? WHERE id = (SELECT org_id FROM units WHERE id = ?)').run(actor.id, code);
      ctx.db.prepare("INSERT OR IGNORE INTO org_roles (org_id, user_id, role, granted_by, created_at) SELECT org_id, ?, 'owner', ?, ? FROM units WHERE id = ?").run(actor.id, actor.id, now(), code);
    }
  })();
  audit(ctx, { actor_id: actor.id, action: parentId ? 'create_unit' : 'create_organization', entity: 'unit', entity_id: code, unit_id: code, detail: name, ip });
  return getUnit(ctx, code)!;
}

export function updateUnit(ctx: AppContext, actor: SessionUser, scope: Scope, unitId: string, body: Record<string, unknown>, ip?: string) {
  const unit = getUnit(ctx, unitId);
  if (!unit) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.MANAGE_UNITS, unitId)) throw forbidden('You cannot edit that unit.');
  parse(unitWords, body);
  const name = body.name === undefined ? unit.name : String(body.name || '').trim();
  if (!name || name.length > 120) throw badRequest('A unit needs a name under 120 characters.', { fieldErrors: { name: 'Required.' } });
  let parentId = unit.parent_id;
  if (body.parent_id !== undefined) {
    const next = parentIdIn(body) ?? null;
    if (next !== unit.parent_id) {
      if (!next) throw forbidden('A unit stays in its Unit Instance. To split one off into a Unit Instance of its own, ask Vantage support.', 'org_boundary');
      if (next) {
        if (!getUnit(ctx, next)) throw badRequest('No such parent unit.');
        if (orgOfUnit(ctx, next) !== orgOfUnit(ctx, unitId)) throw forbidden('A unit cannot move into another Unit Instance.', 'org_boundary');
        if (!can(scope, PERMISSIONS.MANAGE_UNITS, next)) throw forbidden('You cannot move a unit under a parent you do not manage.');
        if (next === unitId || wouldCycle(ctx, unitId, next)) throw badRequest('A unit cannot be placed beneath itself or one of its descendants.');
      }
      parentId = next;
    }
  }
  const after = {
    name,
    short_name: body.short_name === undefined ? unit.short_name : (String(body.short_name || '').trim() || null),
    echelon: body.echelon === undefined ? unit.echelon : String(body.echelon || 'section'),
    location: body.location === undefined ? unit.location : (String(body.location || '').trim() || null),
    parent_id: parentId,
  };
  ctx.db.prepare('UPDATE units SET name = ?, short_name = ?, echelon = ?, location = ?, parent_id = ? WHERE id = ?').run(after.name, after.short_name, after.echelon, after.location, after.parent_id, unitId);
  // What changed, from and to: where a unit sat in the chain of command is the history of every Marine in it.
  const was = unit as unknown as Record<string, unknown>;
  const changed = (Object.keys(after) as Array<keyof typeof after>).filter((k) => (was[k] ?? null) !== (after[k] ?? null)).map((k) => `${k}: ${was[k] ?? '(none)'} → ${after[k] ?? '(none)'}`);
  audit(ctx, { actor_id: actor.id, action: 'edit_unit', entity: 'unit', entity_id: unitId, unit_id: unitId, detail: changed.length ? changed.join('; ').slice(0, 900) : 'no change', ip });
  return getUnit(ctx, unitId)!;
}

export function archiveUnit(ctx: AppContext, actor: SessionUser, scope: Scope, unitId: string, ip?: string) {
  const unit = getUnit(ctx, unitId);
  if (!unit) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.MANAGE_UNITS, unitId)) throw forbidden('You cannot archive that unit.');
  const children = (ctx.db.prepare('SELECT COUNT(*) AS n FROM units WHERE parent_id = ? AND active = 1').get(unitId) as { n: number }).n;
  if (children) throw badRequest('That unit still has sub-units. Move or archive those first.');
  const members = ctx.db.prepare('SELECT user_id FROM unit_members WHERE unit_id = ?').all(unitId) as Array<{ user_id: string }>;
  const onlyOwner = members.length === 1 && members[0].user_id === actor.id && unit.owner_user_id === actor.id;
  if (members.length && !onlyOwner) throw badRequest('Marines still belong to that unit. Remove or transfer them first.');
  ctx.db.transaction(() => {
    // The unit closes with its leader's departure rather than losing its leader, so nobody is asked to name one.
    if (onlyOwner) {
      ctx.db.prepare('UPDATE units SET owner_user_id = NULL WHERE id = ?').run(unitId);
      removeMember(ctx, actor.id, unitId, actor.id, 'left');
    }
    ctx.db.prepare('UPDATE units SET active = 0, owner_user_id = NULL WHERE id = ?').run(unitId);
  })();
  // The entry names who led it, so the two-person rule counts the leadership given up with it (ADR-0013).
  audit(ctx, { actor_id: actor.id, action: 'archive_unit', entity: 'unit', entity_id: unitId, unit_id: unitId, subject_id: unit.owner_user_id || null, ip });
}

export function transferOwnership(ctx: AppContext, actor: SessionUser, unitId: string, successorId: string, ip?: string): LeadershipTransferred {
  const unit = getUnit(ctx, unitId);
  if (!unit) throw notFound('No such unit.');
  if (!isUnitOwner(ctx, actor.id, unitId) && !orgCan(scopeFor(ctx, actor), 'org.units', orgOfUnit(ctx, unitId))) throw forbidden('Only the current Unit Leader or a Unit Manager of the Unit Instance can transfer leadership.');
  const successor = ctx.db.prepare('SELECT u.id, u.first_name, u.last_name FROM users u JOIN unit_members um ON um.user_id = u.id WHERE u.id = ? AND u.active = 1 AND um.unit_id = ?').get(successorId, unitId) as { id: string; first_name: string; last_name: string } | undefined;
  if (!successor) throw badRequest('Choose an active current member of this unit.', { fieldErrors: { user_id: 'Not a member of this unit.' } });
  if (successor.id === unit.owner_user_id) return { ok: true, already: true };
  if (!isUnitOwner(ctx, actor.id, unitId)) {
    const scope = scopeFor(ctx, actor);
    guardSelfReach(ctx, actor, scope, unitId, PERMISSIONS.ADMINISTRATOR, successor.id, `Making yourself leader of ${unit.name}`);
    guardUnprovenOwnAccount(ctx, actor, successor.id, { scope, unitId, bits: PERMISSIONS.ADMINISTRATOR });
  }
  let sessionsRevoked = 0;
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE units SET owner_user_id = ? WHERE id = ?').run(successor.id, unitId);
    ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)').run(successor.id, ownerRoleId(unitId), unitId, actor.id, now());
    if (unit.owner_user_id) {
      ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ? AND unit_id = ? AND role_id IN (SELECT id FROM roles WHERE unit_id = ? AND (permissions & ?) <> 0)').run(unit.owner_user_id, unitId, unitId, PERMISSIONS.ADMINISTRATOR);
      if (unit.owner_user_id !== actor.id) sessionsRevoked += invalidateUserSessions(ctx, unit.owner_user_id);
    }
    sessionsRevoked += invalidateUserSessions(ctx, successor.id);
  })();
  audit(ctx, { actor_id: actor.id, action: 'transfer_ownership', entity: 'unit', entity_id: unitId, subject_id: successor.id, unit_id: unitId, detail: `${unit.owner_user_id || 'unowned'} -> ${successor.id}`, ip });
  notify(ctx, successor.id, { kind: 'unit', title: `You now lead ${unit.short_name || unit.name}`, message: 'Sign in again to pick up the new authority.', actionUrl: '/team', orgId: orgOfUnit(ctx, unitId), dedupeKey: `owner:${unitId}:${successor.id}:${now()}` });
  tellFormerLeader(ctx, actor, unit.owner_user_id, successor.id, unit.short_name || unit.name, orgOfUnit(ctx, unitId));
  return { ok: true, sessionsRevoked };
}

export interface RoleRow { id: string; unit_id: string; key: string | null; name: string; description: string | null; color: string | null; position: number; permissions: number; is_default: number; is_system: number }

/**
 * Unit Managers staff every unit of their Unit Instance: they define and grant its roles below the Unit Leader, whatever
 * those roles carry, without holding them. That is what running a command's access means (ADR-0006). It is the
 * granular permission that decides, `org.roles`, never the role's name (ADR-0010). Giving such a role to yourself is
 * another matter: see guardSelfReach.
 */
export function orgStaffing(ctx: AppContext, scope: Scope, unitId: string): boolean {
  return orgCan(scope, 'org.roles', orgOfUnit(ctx, unitId));
}

export { chainBits };

/**
 * Authority a person would give themselves through Unit Instance authority: by granting themselves a role, leading a
 * unit, redeeming their own join code or invitation, or widening a role they hold. What they already hold in the unit
 * through the chain of command is not new, and seeing the unit is what Unit Instance authority already gives. Anything
 * else is, whether it reads records or only leads to them (managing units, then leading the one you make): nobody
 * elevates themselves (ADR-0010). A Lead Unit Manager is refused as a Unit Manager is; another Unit Manager, or the
 * unit's chain of command, grants it instead.
 */
export function guardSelfReach(_ctx: AppContext, actor: SessionUser, scope: Scope, unitId: string, bits: number, targetId: string, act: string): void {
  if (targetId !== actor.id) return;
  guardSelfNamed(actor, bits, targetId, act);
  const fromUnit = chainBits(scope, unitId);
  const added = bits & ~fromUnit & ~PERMISSIONS.VIEW_UNIT;
  if (has(fromUnit, PERMISSIONS.ADMINISTRATOR) || !added) return;
  const what = added & RECORD_READING_BITS ? 'a role that reads Marines’ records' : 'unit authority the chain of command has not given you';
  throw forbidden(`${act} would give you ${what}. Another Unit Manager, or the unit’s chain of command, does that for you.`, 'self_grant');
}

/**
 * Authority a role must name (approving one's own duty, ADR-0024 §2) is never taken by one's own hand: not by granting
 * oneself a role that names it, redeeming one's own join code or invitation for one, or widening a role one holds. That
 * holds for a Unit Leader and for full unit authority as it does for a Unit Manager: neither includes it, so it would be
 * new to whoever took it. Someone else with authority over the unit's roles grants it, and the trail names them.
 */
export function guardSelfNamed(actor: Pick<SessionUser, 'id'>, bits: number, targetId: string, act: string): void {
  if (targetId !== actor.id || !(bits & NAMED_ONLY_BITS)) return;
  throw forbidden(`${act} would let you approve your own duty. Someone else with authority over the unit’s roles grants that.`, 'self_grant');
}

/** How an account comes to exist at someone else's hand: they imported it, or it answered their invitation or join code. */
const OPENED_FOR = ['account_import', 'invitation', 'join_code'] as const;

/**
 * Who created or invited this account: the person who opened its first unit membership by an account import, an
 * invitation or a join code. Null for an account that came some other way (its own sign-up, a CAC or the organization's
 * sign-in, the personnel feed), or whose first membership names nobody. A unit the account founded is not counted:
 * founding one first is no way round the rule for the code or invitation it answers next.
 */
export function accountOpenedBy(ctx: AppContext, userId: string): string | null {
  const first = ctx.db.prepare("SELECT start_reason, started_by FROM unit_membership_periods WHERE user_id = ? AND start_reason IS NOT 'unit_created' ORDER BY started_at, id LIMIT 1")
    .get(userId) as { start_reason: string | null; started_by: string | null } | undefined;
  return first && (OPENED_FOR as readonly string[]).includes(first.start_reason ?? '') ? first.started_by : null;
}

/** Has the account shown who holds it: signed in with its own CAC, or with the organization's sign-in? */
export function isProvenAccount(ctx: AppContext, userId: string): boolean {
  return Boolean(ctx.db.prepare('SELECT 1 FROM users WHERE id = ? AND (edipi_verified_at IS NOT NULL OR oidc_subject IS NOT NULL)').get(userId));
}

/** An account this person created or invited that has not yet shown who holds it (ADR-0013). */
export function isUnprovenOwnAccount(ctx: AppContext, actorId: string, targetId: string): boolean {
  return targetId !== actorId && accountOpenedBy(ctx, targetId) === actorId && !isProvenAccount(ctx, targetId);
}

/**
 * Would this grant reach records through an account the grantor made? `chain` is the unit and the bits for a unit role
 * or unit leadership: what the grantor already holds there through the chain of command is theirs to hand on, as with
 * guardSelfReach, and a role that reads no records is not in question. Without `chain` (a Unit Instance role) any grant
 * to such an account is. True means refuse.
 */
export function unprovenReach(ctx: AppContext, grantorId: string, targetId: string, chain?: { scope: Scope; unitId: string; bits: number }): boolean {
  if (chain) {
    const fromUnit = chainBits(chain.scope, chain.unitId);
    if (has(fromUnit, PERMISSIONS.ADMINISTRATOR) || !(chain.bits & RECORD_READING_BITS & ~fromUnit)) return false;
  }
  return isUnprovenOwnAccount(ctx, grantorId, targetId);
}

export const UNPROVEN_MESSAGE = 'You created or invited this account, and it hasn’t signed in with its own CAC or the organization’s sign-in yet. Another Unit Manager or the chain of command can grant this.';

/**
 * A Unit Manager who creates or invites an account gives it no role that reads records, no Unit Instance role and no
 * unit to lead until it has signed in with its own CAC or the organization's sign-in (ADR-0013).
 * Otherwise one person could open an account they hold themselves and read through it. Another Unit Manager, or the
 * unit's chain of command, can grant it all the same. Refused as unproven_own_account, written to the trail as any
 * refusal at the administration routes is.
 */
export function guardUnprovenOwnAccount(ctx: AppContext, actor: Pick<SessionUser, 'id'>, targetId: string, chain?: { scope: Scope; unitId: string; bits: number }): void {
  if (unprovenReach(ctx, actor.id, targetId, chain)) throw forbidden(UNPROVEN_MESSAGE, 'unproven_own_account');
}

const nameOf = (ctx: AppContext, id: string) => {
  const u = ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(id) as { first_name: string; last_name: string } | undefined;
  return u ? `${u.first_name} ${u.last_name}` : null;
};

/** Tells whoever handed out a role that somebody joined without it, and why. */
function tellJoinedWithout(ctx: AppContext, grantorId: string, targetId: string, unitId: string, role: string, message: string): void {
  const unit = getUnit(ctx, unitId);
  notify(ctx, grantorId, {
    kind: 'unit', title: `${nameOf(ctx, targetId) ?? 'A new member'} joined ${unit?.short_name || unit?.name || 'the unit'} without ${role}`,
    message, actionUrl: '/team', orgId: orgOfUnit(ctx, unitId),
  });
}

/**
 * A role that an invitation, a join code or an account import hands out is granted by whoever made it, to an account
 * that answered it or that they created. The same rule holds there: one that reads records waits until the account has
 * signed in as its own. The person still joins; only the role is held back, on the record, and its grantor is told
 * (an import says so in its result instead). Returns whether the role may be granted now.
 */
export function mayCarryRole(ctx: AppContext, grantorId: string | null, targetId: string, unitId: string, role: { name: string; permissions: number }, actorId: string | null, { ip, tell = true }: { ip?: string; tell?: boolean } = {}): boolean {
  if (!grantorId || !(role.permissions & RECORD_READING_BITS)) return true;
  if (!unprovenReach(ctx, grantorId, targetId, { scope: scopeFor(ctx, { id: grantorId }), unitId, bits: role.permissions })) return true;
  audit(ctx, { actor_id: actorId, action: 'unit_role_withheld', entity: 'role', subject_id: targetId, unit_id: unitId, detail: `${role.name}, from ${nameOf(ctx, grantorId) ?? grantorId}, who created or invited the account: it has not signed in with its own CAC or the organization’s sign-in`, ip });
  if (tell) tellJoinedWithout(ctx, grantorId, targetId, unitId, role.name, 'You created or invited this account, and it hasn’t signed in with its own CAC or the organization’s sign-in yet, so a role that reads records waits. Another Unit Manager or the chain of command can grant it.');
  return false;
}

/** An invitation answered after its role was deleted: the person joins without it, on the record, and its sender is told. */
export function noteRoleGone(ctx: AppContext, grantorId: string | null, targetId: string, unitId: string, { ip }: { ip?: string } = {}): void {
  audit(ctx, { actor_id: targetId, action: 'unit_role_withheld', entity: 'role', subject_id: targetId, unit_id: unitId, detail: 'the role in the invitation was deleted before it was accepted', ip });
  if (grantorId) tellJoinedWithout(ctx, grantorId, targetId, unitId, 'the role in the invitation', 'That role was deleted after the invitation was sent. Give them another role if they need one.');
}

export function canManageRoleDefinition(ctx: AppContext, actor: SessionUser, scope: Scope, role: RoleRow): boolean {
  if (isUnitOwner(ctx, actor.id, role.unit_id)) return true;
  if (orgStaffing(ctx, scope, role.unit_id)) return role.key !== 'unit-leader';
  if (!can(scope, PERMISSIONS.MANAGE_ROLES, role.unit_id)) return false;
  return role.position < positionIn(scope, role.unit_id);
}

export function validateRoleDefinition(ctx: AppContext, actor: SessionUser, scope: Scope, def: { name: string; position: number; permissions: number; unit_id: string }, existing?: RoleRow) {
  const name = String(def.name || '').trim();
  if (!name || name.length > 60) throw badRequest('A role needs a name under 60 characters.', { fieldErrors: { name: 'Required (limit 60 characters).' } });
  if (!Number.isInteger(def.position) || def.position < 0 || def.position > 99) throw badRequest('Position must be a whole number from 0 to 99.', { fieldErrors: { position: '0 to 99.' } });
  if (!Number.isInteger(def.permissions) || def.permissions < 0 || (def.permissions & ~ALL_PERMISSIONS) !== 0) throw badRequest('Unknown permission bits.');
  if (!getUnit(ctx, def.unit_id)) throw notFound('No such unit.');
  const owner = isUnitOwner(ctx, actor.id, def.unit_id) || orgStaffing(ctx, scope, def.unit_id);
  if (!owner) {
    if (!can(scope, PERMISSIONS.MANAGE_ROLES, def.unit_id)) throw forbidden('You cannot manage roles in that unit.');
    const myPosition = positionIn(scope, def.unit_id);
    const myBits = scope.permissions[def.unit_id] || 0;
    if (def.position >= myPosition) throw forbidden('You cannot create or edit a role at or above your own position.', 'hierarchy');
    if (!has(myBits, PERMISSIONS.ADMINISTRATOR) && (def.permissions & ~myBits) !== 0) throw forbidden('You cannot grant a permission you do not hold.', 'delegation');
    if (existing && existing.position >= myPosition) throw forbidden('That role is at or above your own.', 'hierarchy');
  }
  if (existing?.is_system && existing.key === 'unit-leader') throw badRequest('The Unit Leader role is fixed.');
  return { name };
}

/**
 * Enrolling an existing account directly skips that person's consent, so it is limited to people the actor
 * already leads: someone below them in a unit where they manage members. Everyone else joins by invitation.
 * Leading someone in one Unit Instance is no claim on them in another (ADR-0008): the unit where the actor leads
 * them must sit in the same organization as the unit they are being enrolled in.
 */
export function mayEnrollDirectly(ctx: AppContext, _actor: SessionUser, scope: Scope, targetId: string, destinationUnitId: string): boolean {
  return leadsForEnrollment(scope, scopeFor(ctx, { id: targetId }), orgOfUnit(ctx, destinationUnitId));
}

/**
 * mayEnrollDirectly's rule from what it is decided on: the target's scope and the destination's Unit Instance. A search
 * that checks many candidates reads their scopes together (scopesFor) and the destination once.
 */
export function leadsForEnrollment(scope: Scope, target: Scope, destinationOrg: string | null): boolean {
  if (!destinationOrg) return false;
  return target.unitIds.some((u) => target.unitOrg[u] === destinationOrg && can(scope, PERMISSIONS.MANAGE_MEMBERS, u) && positionIn(scope, u) > positionIn(target, u));
}

/** A role may be handed out only by someone who could have defined it: below their position, within their own permissions. */
export function assertMayGrantRole(ctx: AppContext, actor: SessionUser, scope: Scope, role: RoleRow, unitId: string) {
  if (role.unit_id !== unitId) throw forbidden('That role belongs to another unit.', 'scope');
  if (role.key === 'unit-leader') throw badRequest('Unit Leader is granted by ownership transfer, not by invitation.');
  if (isUnitOwner(ctx, actor.id, unitId) || orgStaffing(ctx, scope, unitId)) return;
  if (!can(scope, PERMISSIONS.MANAGE_ROLES, unitId)) throw forbidden('You cannot grant roles in that unit.');
  if (role.position >= positionIn(scope, unitId)) throw forbidden('You cannot grant a role at or above your own.', 'hierarchy');
  const mine = scope.permissions[unitId] || 0;
  if (!has(mine, PERMISSIONS.ADMINISTRATOR) && (role.permissions & ~mine) !== 0) throw forbidden('That role carries permissions you do not hold yourself.', 'delegation');
}

export function validateRoleGrant(ctx: AppContext, actor: SessionUser, scope: Scope, role: RoleRow | undefined, unitId: string, targetId: string) {
  if (!role) throw notFound('No such role.');
  if (role.unit_id !== unitId) throw forbidden('That role belongs to another unit.', 'scope');
  // Authority first: who serves in a unit, and who leads it, is told only to someone who may grant roles there. Asked
  // the other way round, anyone signed in learned of any account whether it was in any unit, by a 400 or a 403.
  const leads = isUnitOwner(ctx, actor.id, unitId);
  const staffing = !leads && orgStaffing(ctx, scope, unitId);
  if (!leads && !staffing && !can(scope, PERMISSIONS.MANAGE_ROLES, unitId)) throw forbidden('You cannot manage roles in that unit.');
  if (role.key === 'unit-leader' && !isUnitOwner(ctx, targetId, unitId)) throw badRequest('Transfer unit ownership to grant the Unit Leader role.');
  const targetScope = scopeFor(ctx, { id: targetId });
  if (!targetScope.unitIds.includes(unitId)) throw badRequest('That Marine is not a member of this unit.');
  // Whoever the grantor is, the Unit Leader included: approving your own duty is granted by someone else (ADR-0024 §2).
  guardSelfNamed(actor, role.permissions, targetId, `Granting yourself ${role.name}`);
  if (leads) return;
  if (staffing) {
    guardSelfReach(ctx, actor, scope, unitId, role.permissions, targetId, `Granting yourself ${role.name}`);
    guardUnprovenOwnAccount(ctx, actor, targetId, { scope, unitId, bits: role.permissions });
    return;
  }
  if (role.position >= positionIn(scope, unitId)) throw forbidden('You cannot grant a role at or above your own.', 'hierarchy');
  const mine = scope.permissions[unitId] || 0;
  if (!has(mine, PERMISSIONS.ADMINISTRATOR) && (role.permissions & ~mine) !== 0) throw forbidden('That role carries permissions you do not hold yourself.', 'delegation');
  if (targetId !== actor.id && positionIn(targetScope, unitId) >= positionIn(scope, unitId)) throw forbidden('You cannot change roles for a Marine at or above your position.', 'hierarchy');
}

/** The entries a Marine logs about their own work. Team tasks, projects and goals stay with the team; awards and counselings are written by leaders. */
const OWN_ENTRY_TABLES = ['activities', 'trainings'] as const;

/**
 * Moving a Marine between teams is a removal and an enrollment in one step: the actor must manage members of
 * both teams and outrank the Marine in each. Shared entries stay with the team the work was done for (frozen,
 * as on any departure) unless the actor asks for them to move too. Roles carry over where the new team has a
 * role with the same key that the actor may grant, each until the date it was given until.
 */
export function moveMember(ctx: AppContext, actor: SessionUser, scope: Scope, userId: string, fromId: string, toId: string, { entries = 'stay', billet }: { entries?: 'stay' | 'move'; billet?: string | null } = {}): MoveResult {
  if (fromId === toId) throw badRequest('Pick a different team.');
  if (userId === actor.id) throw forbidden('A second authorized person must change your own membership.', 'self_membership_change');
  // Authority first: someone who manages neither team learns nothing here about which units exist or belong together.
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, fromId) || !can(scope, PERMISSIONS.MANAGE_MEMBERS, toId)) throw forbidden('You need to manage members of both teams to move a Marine between them.');
  if (!getUnit(ctx, fromId) || !getUnit(ctx, toId)) throw notFound('No such unit.');
  // A move carries the Marine's roles and, when asked, their entries: never into another Unit Instance (ADR-0008).
  assertSameInstance(ctx, fromId, toId, 'A Marine cannot be moved into another Unit Instance. That organization enrolls them by invitation; their records here stay here.');
  const membership = ctx.db.prepare('SELECT is_primary, billet FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, fromId) as { is_primary: number; billet: string | null } | undefined;
  if (!membership) throw notFound('That Marine is not a member of this unit.');
  if (ctx.db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, toId)) throw conflict('That Marine is already on the other team.', 'already_member');
  if (isUnitOwner(ctx, userId, fromId)) throw badRequest('That Marine leads this unit. Transfer ownership first.', { code: 'last_owner' });
  const target = scopeFor(ctx, { id: userId });
  for (const unit of [fromId, toId]) {
    if (!isUnitOwner(ctx, actor.id, unit) && positionIn(target, unit) >= positionIn(scope, unit)) throw forbidden('You cannot move a Marine at or above your own position.', 'hierarchy');
  }
  const held = ctx.db.prepare('SELECT r.key, r.name, mr.expires_at FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND mr.unit_id = ? AND r.is_default = 0').all(userId, fromId) as Array<{ key: string; name: string; expires_at: string | null }>;
  const roles: string[] = [];
  const rolesSkipped: string[] = [];
  const result = ctx.db.transaction(() => {
    let entriesMoved = 0;
    if (entries === 'move') {
      const at = now();
      for (const table of OWN_ENTRY_TABLES) {
        entriesMoved += ctx.db.prepare(`UPDATE ${table} SET unit_id = ?, updated_at = ?, version = version + 1 WHERE user_id = ? AND unit_id = ? AND deleted_at IS NULL AND frozen_at IS NULL`).run(toId, at, userId, fromId).changes;
      }
    }
    // Out of the old team with its primary unit left unplaced, then seated in the new one, which takes it: the primary unit
    // passes straight across, never to another instance, and each team's history shows one move rather than a re-shuffle.
    const removed = removeMember(ctx, userId, fromId, actor.id, 'transfer', { promote: false, endInstanceRoles: false });
    addMember(ctx, userId, toId, { invitedBy: actor.id, primary: Boolean(membership.is_primary), billet: billet === undefined ? membership.billet : billet, reason: 'transfer' });
    for (const h of held) {
      const role = ctx.db.prepare('SELECT * FROM roles WHERE unit_id = ? AND key = ?').get(toId, h.key) as RoleRow | undefined;
      try {
        // An acting billet or a leave period ends when it was said to, in the new team too: a move is not the decision to
        // make it a standing one. One whose date has passed already confers nothing, whether or not the sweep has run.
        if (h.expires_at && h.expires_at <= now()) throw notFound('That role has ended.');
        if (!role) throw notFound('No such role.');
        assertMayGrantRole(ctx, actor, scope, role, toId);
        // Carrying a role over is granting it in the new team: not one that reads records to an account the actor opened
        // that has not signed in as its own, whatever it held in the old one (ADR-0013).
        guardUnprovenOwnAccount(ctx, actor, userId, { scope, unitId: toId, bits: role.permissions });
        ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(userId, role.id, toId, actor.id, now(), h.expires_at);
        roles.push(h.expires_at ? `${role.name} until ${lastDayOf(ctx, actor, h.expires_at)}` : role.name);
      } catch { rolesSkipped.push(h.name); }
    }
    return { entriesMoved, recordsFrozen: removed.recordsFrozen, claimsReleased: removed.claimsReleased };
  })();
  return { roles, rolesSkipped, ...result, sessionsRevoked: invalidateUserSessions(ctx, userId) };
}

/**
 * The views a person can switch between, in tree order: a command, then the teams beneath it. "full" means they
 * can read the unit's shared records; "overview" is the roster, goals and aggregate totals a member sees.
 */
export function viewsFor(ctx: AppContext, scope: Scope): { views: UnitView[]; defaultViewId: string | null } {
  const all = ctx.db.prepare('SELECT id, name, short_name, parent_id, org_id FROM units WHERE active = 1 ORDER BY name').all() as Array<{ id: string; name: string; short_name: string | null; parent_id: string | null; org_id: string | null }>;
  const allowed = new Set(scope.viewableUnitIds);
  const byParent = new Map<string | null, typeof all>();
  const known = new Set(all.map((u) => u.id));
  for (const u of all) {
    const key = u.parent_id && known.has(u.parent_id) ? u.parent_id : null;
    byParent.set(key, [...(byParent.get(key) || []), u]);
  }
  const views: UnitView[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const u of byParent.get(parentId) || []) {
      if (allowed.has(u.id)) views.push({ id: u.id, name: u.name, short_name: u.short_name, parent_id: u.parent_id, org_id: u.org_id, depth, level: can(scope, PERMISSIONS.VIEW_RECORDS, u.id) ? 'full' : 'overview', member: scope.unitIds.includes(u.id), teams: (byParent.get(u.id) || []).length });
      walk(u.id, allowed.has(u.id) ? depth + 1 : depth);
    }
  };
  walk(null, 0);
  const led = views.filter((v) => v.level === 'full').sort((a, b) => a.depth - b.depth)[0];
  // Someone who leads nothing starts on their own team, the deepest unit they belong to, even when the command is their primary unit.
  const own = views.filter((v) => v.member).sort((a, b) => b.depth - a.depth)[0];
  return { views, defaultViewId: led?.id ?? own?.id ?? (scope.primaryUnitId && allowed.has(scope.primaryUnitId) ? scope.primaryUnitId : views[0]?.id ?? null) };
}

/** The organizations a person belongs to or holds a role in, with what they may do in each (ADR-0006). */
export function orgSummaries(ctx: AppContext, scope: Scope): OrgSummary[] {
  const ids = [...new Set([...scope.orgIds, ...Object.keys(scope.orgs)])];
  if (!ids.length) return [];
  const rows = ctx.db.prepare('SELECT id, name, short_name, status, root_unit_id FROM organizations WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name')
    .all(JSON.stringify(ids)) as Array<Pick<OrgSummary, 'id' | 'name' | 'short_name' | 'status' | 'root_unit_id'>>;
  return rows.map((o) => ({
    ...o,
    roles: scope.orgs[o.id]?.roles ?? [],
    permissions: scope.orgs[o.id]?.permissions ?? [],
    expiresAt: scope.orgs[o.id]?.expiresAt ?? null,
    member: scope.orgIds.includes(o.id),
  }));
}
