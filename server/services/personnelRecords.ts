import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import { can, PERMISSIONS, positionIn, scopeFor, scopesFor, isUnitOwner, orgOfUnit, detailUnitsFor, subtreeIds, unitTree, seatedLeader, sameInstance, type Scope } from '../authz/scope.ts';
import { badRequest, conflict, forbidden, notFound, HttpError, isBoundaryRefusal } from '../lib/errors.ts';
import { idFor, newId, now } from '../lib/ids.ts';
import { madeBefore } from './madeBefore.ts';
import { chosenUsername, holdsName, namesOf } from '../lib/people.ts';
import { audit } from './audit.ts';
import { notify } from './notifications.ts';
import { getUnit, moveMember, primaryOrgOf, setPrimaryUnit } from './org.ts';
import { membershipHistory, noteMembershipChangesBy } from './membership.ts';
import { sourcedFieldsFor } from './personnel.ts';
import { BULK_PERSONNEL_LIMIT } from '../../shared/bulkWork.ts';
import { isoDate } from '../../shared/schemas.ts';
import { ORG_ROLES, type OrgRole } from '../../shared/permissions.ts';
import { timeframeProblems, type TimeframedTable } from '../../shared/timeframe.ts';
import type {
  AccountStatus, AssignmentPresent, PersonnelAssignment, PersonnelBulkResponse, PersonnelEvent, PersonnelInstance, PersonnelPersonRef, PersonnelRecordResponse,
  PersonnelResponsibility, PersonnelRosterResponse, PersonnelRosterRow,
} from '../../shared/types.ts';
import type { SupervisorCandidates } from '../../shared/api/org.ts';

/**
 * Personnel as a structured record (ADR-0017). A Marine's account carries who they are (rank, grade, MOS, EAS); each
 * membership carries the unit, the billet it fills from the Unit Instance's catalogue and the dates of the assignment;
 * personnel_records carries their supervisor and check-in in each Unit Instance; personnel_responsibilities the duties
 * they hold besides a billet. Database triggers write the history of each (personnel_events); this module names who
 * made each change and why, decides who may read and change what, and applies changes one at a time or in bulk.
 *
 * Nothing here confers authority. A supervisor, a leadership chain or a responsibility is information about the Marine:
 * what a reader may do is still decided by the roles they hold (ADR-0010, ADR-0013).
 */

export type PersonnelSource = 'self' | 'leader' | 'feed' | 'support' | 'departure';

/** The newest history row now. Changes written after it are the ones the caller is about to name. */
export function personnelMark(ctx: AppContext): number {
  return (ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM personnel_events').get() as { id: number }).id;
}

/**
 * Names who made the personnel changes written since `mark`, how and why, and the bulk change they belong to. Only rows
 * nothing has named yet: statements are synchronous and the server single-threaded, so between a mark and its note the
 * only new rows are the caller's own.
 */
export function notePersonnelChanges(ctx: AppContext, mark: number, note: { actorId: string | null; source: PersonnelSource; reason?: string | null; batchId?: string | null }) {
  ctx.db.prepare(`UPDATE personnel_events SET actor_id = COALESCE(actor_id, ?), source = ?, reason = COALESCE(reason, ?), batch_id = COALESCE(batch_id, ?)
                   WHERE id > ? AND source IS NULL`).run(note.actorId, note.source, note.reason ?? null, note.batchId ?? null, mark);
}

export function withPersonnelNote<T>(ctx: AppContext, note: Parameters<typeof notePersonnelChanges>[2], fn: () => T): T {
  const mark = personnelMark(ctx);
  const out = fn();
  notePersonnelChanges(ctx, mark, note);
  return out;
}

// Reading

interface MembershipRow {
  user_id: string; unit_id: string; org_id: string | null; is_primary: number; billet: string | null; billet_id: string | null;
  assignment_start: string | null; assignment_end: string | null; joined_at: string; unit_name: string; unit_short: string | null; echelon: string | null;
}

const MEMBERSHIPS = `SELECT um.user_id, um.unit_id, un.org_id, um.is_primary, um.billet, um.billet_id, um.assignment_start, um.assignment_end, um.joined_at,
                            un.name AS unit_name, un.short_name AS unit_short, un.echelon
                       FROM unit_members um JOIN units un ON un.id = um.unit_id
                      WHERE un.active = 1 AND um.user_id IN (SELECT value FROM json_each(?))`;

function membershipsOf(ctx: AppContext, userIds: string[]): MembershipRow[] {
  return userIds.length ? ctx.db.prepare(MEMBERSHIPS).all(JSON.stringify(userIds)) as MembershipRow[] : [];
}

const PERSON_REF = `SELECT u.id, u.first_name, u.last_name, r.abbr AS rank_abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (SELECT value FROM json_each(?))`;

function peopleById(ctx: AppContext, ids: Array<string | null | undefined>): Map<string, PersonnelPersonRef> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  return new Map((ctx.db.prepare(PERSON_REF).all(JSON.stringify(wanted)) as PersonnelPersonRef[]).map((p) => [p.id, p]));
}

/** A unit's label as menus show it: its short name, else its name. */
function unitLabels(ctx: AppContext, ids: Array<string | null | undefined>): Map<string, string> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  return new Map((ctx.db.prepare('SELECT id, COALESCE(short_name, name) AS label FROM units WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(wanted)) as Array<{ id: string; label: string }>).map((u) => [u.id, u.label]));
}

/** Where a reader stands with one Marine: in which of the Marine's units they see, manage or open records. */
export interface PersonnelAccess {
  self: boolean;
  /** The Marine's units where the reader sees them on a roster: Read records or Manage members there. */
  seeIn: string[];
  /** The Marine's units where the reader may change their assignment: Manage members there, and above them or leading it. */
  manageIn: string[];
  /** The Marine's units where the reader may open their records (ADR-0015's rule). */
  recordsIn: string[];
}

export function personnelAccess(ctx: AppContext, scope: Scope, actorId: string, targetId: string, targetScope = scopeFor(ctx, { id: targetId })): PersonnelAccess {
  const self = actorId === targetId;
  const units = targetScope.unitIds;
  return {
    self,
    seeIn: units.filter((u) => can(scope, PERMISSIONS.VIEW_RECORDS, u) || can(scope, PERMISSIONS.MANAGE_MEMBERS, u)),
    manageIn: self ? [] : units.filter((u) => mayManageIn(ctx, scope, actorId, targetScope, u)),
    recordsIn: self ? [] : detailUnitsFor(ctx, scope, targetId, targetScope),
  };
}

/**
 * Where a leader may correct the Marine's name, rank, MOS and EAS: the units they manage the Marine in, within the Unit
 * Instance that holds the Marine's primary unit (ADR-0009). Leading them in another instance is no claim on the profile
 * every instance reads. The profile route and the record's Edit profile control both ask this.
 */
export function profileUnitsFor(ctx: AppContext, manageIn: string[], userId: string): string[] {
  const home = primaryOrgOf(ctx, userId)?.unitId;
  return home ? manageIn.filter((u) => sameInstance(ctx, u, home)) : manageIn;
}

/**
 * Manage members in the unit, and above the Marine there or its leader: the rule every membership change follows. A list
 * that asks it for every row passes `leads` from ledBy, so whom the reader leads is read once rather than once a row.
 */
function mayManageIn(ctx: AppContext, scope: Scope, actorId: string, targetScope: Scope, unitId: string, leads: (unitId: string) => boolean = (u) => isUnitOwner(ctx, actorId, u)) {
  return can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId) && (leads(unitId) || positionIn(targetScope, unitId) < positionIn(scope, unitId));
}

/** The units this person leads now, by isUnitOwner's own rule (active, and they still belong to it), read in one statement. */
function ledBy(ctx: AppContext, userId: string): (unitId: string) => boolean {
  const led = new Set((ctx.db.prepare(`SELECT u.id FROM units u WHERE u.owner_user_id = ? AND u.active = 1 AND ${seatedLeader('u')}`).all(userId) as Array<{ id: string }>).map((r) => r.id));
  return (unitId) => led.has(unitId);
}

/** Rows grouped by a key, each group in the order the rows came: a lookup per person instead of a search of every row. */
function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row); else out.set(k, [row]);
  }
  return out;
}

/** What the account's state says to someone who manages it: whether it can be used, never a secret. */
function accountStatus(row: { active: number; locked_until: string | null; last_login_at: string | null; must_change_password: number }): AccountStatus {
  if (!row.active) return 'deactivated';
  if (row.locked_until && row.locked_until > now()) return 'locked';
  if (!row.last_login_at) return 'never_signed_in';
  if (row.must_change_password) return 'must_change_password';
  return 'active';
}

/** The deepest of these memberships: the Marine's own team, or their unit when they are in no team beneath it. */
function deepest(rows: MembershipRow[], tree: ReturnType<typeof unitTree>): MembershipRow | undefined {
  const depth = (id: string) => { let d = 0; let p = tree.parent.get(id) ?? null; while (p && d < 50) { d++; p = tree.parent.get(p) ?? null; } return d; };
  return rows.reduce<MembershipRow | undefined>((best, m) => (!best || depth(m.unit_id) > depth(best.unit_id) ? m : best), undefined);
}

/**
 * The supervisors above a Marine in one Unit Instance, nearest first: ten deep for the chain a record shows, the whole
 * way up (`depth` Infinity) when checking for a loop.
 */
export function supervisorChain(ctx: AppContext, orgId: string, userId: string, depth = 10): string[] {
  const out: string[] = [];
  const seen = new Set([userId]);
  let current: string | null = userId;
  const step = ctx.db.prepare('SELECT supervisor_id FROM personnel_records WHERE org_id = ? AND user_id = ?');
  while (current && out.length < depth) {
    const next: string | null = (step.get(orgId, current) as { supervisor_id: string | null } | undefined)?.supervisor_id ?? null;
    if (!next || seen.has(next)) break;
    seen.add(next);
    out.push(next);
    current = next;
  }
  return out;
}

/** The seated leaders of a unit and of every unit above it, nearest first. */
function unitLeaders(ctx: AppContext, unitId: string): Array<{ unit_id: string; leader_id: string }> {
  return ctx.db.prepare(`WITH RECURSIVE up(id, depth) AS (SELECT ?, 0 UNION ALL SELECT u.parent_id, up.depth + 1 FROM units u JOIN up ON u.id = up.id WHERE u.parent_id IS NOT NULL AND up.depth < 50)
    SELECT u.id AS unit_id, u.owner_user_id AS leader_id FROM up JOIN units u ON u.id = up.id WHERE u.active = 1 AND u.owner_user_id IS NOT NULL AND ${seatedLeader('u')} ORDER BY up.depth`).all(unitId) as Array<{ unit_id: string; leader_id: string }>;
}

const RESPONSIBILITIES = `SELECT id, org_id, user_id, unit_id, title, starts_on, ends_on, assigned_by, created_at, ended_at, end_reason FROM personnel_responsibilities`;
interface ResponsibilityRow { id: string; org_id: string; user_id: string; unit_id: string | null; title: string; starts_on: string | null; ends_on: string | null; assigned_by: string | null; created_at: string; ended_at: string | null; end_reason: string | null }

/**
 * One Marine's personnel record as this reader may see it. The Marine sees all of it. Anyone who sees them on a roster
 * (Read records or Manage members in a unit of theirs) sees their assignments, supervisor, leadership chain,
 * responsibilities and roles in the Unit Instances where they do, and only the units there they may see. Account status
 * is for the Marine and those who manage them; history for those and whoever opens their records; counts of records
 * only with the record access Vantage already has (ADR-0015), so a Unit Manager, who never reads records, sees none.
 */
export function personnelRecord(ctx: AppContext, scope: Scope, actorId: string, targetId: string): { body: PersonnelRecordResponse; access: PersonnelAccess } {
  const person = ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, u.middle_initial, u.rank_id, r.abbr AS rank_abbr, r.name AS rank_name, r.grade AS rank_grade, u.mos, u.eas,
      u.active, u.locked_until, u.last_login_at, u.must_change_password, u.totp_enabled, u.edipi_verified_at,
      (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys
      FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?`).get(targetId) as (PersonnelRecordResponse['person'] & { active: number; locked_until: string | null; last_login_at: string | null; must_change_password: number; totp_enabled: number; edipi_verified_at: string | null; passkeys: number }) | undefined;
  if (!person) throw notFound('No such Marine.');
  const targetScope = scopeFor(ctx, { id: targetId });
  const access = personnelAccess(ctx, scope, actorId, targetId, targetScope);
  // A deactivated account keeps its memberships, so those who manage the Marine still keep their record and see it marked
  // Deactivated. To anyone else it is gone, as everywhere a deactivated account is.
  if (!person.active && !access.self && !access.manageIn.length) throw notFound('No such Marine.');
  if (!access.self && !access.seeIn.length) throw forbidden('You cannot see this Marine’s personnel record.');
  const tree = unitTree(ctx);

  const all = membershipsOf(ctx, [targetId]);
  const visible = access.self ? all : all.filter((m) => access.seeIn.includes(m.unit_id));
  const orgIds = [...new Set(visible.map((m) => m.org_id).filter((o): o is string => Boolean(o)))];
  const historyOrgs = access.self ? null : [...new Set([...access.manageIn, ...access.recordsIn].map((u) => orgOfUnit(ctx, u)).filter((o): o is string => Boolean(o)))];
  const json = JSON.stringify(orgIds);

  const records = ctx.db.prepare('SELECT org_id, supervisor_id, checked_in_on FROM personnel_records WHERE user_id = ? AND org_id IN (SELECT value FROM json_each(?))').all(targetId, json) as Array<{ org_id: string; supervisor_id: string | null; checked_in_on: string | null }>;
  const responsibilities = ctx.db.prepare(`${RESPONSIBILITIES} WHERE user_id = ? AND org_id IN (SELECT value FROM json_each(?)) ORDER BY ended_at IS NOT NULL, created_at DESC`).all(targetId, json) as ResponsibilityRow[];
  const supervised = ctx.db.prepare('SELECT pr.org_id, pr.user_id FROM personnel_records pr JOIN users u ON u.id = pr.user_id WHERE pr.supervisor_id = ? AND u.active = 1 AND pr.org_id IN (SELECT value FROM json_each(?))').all(targetId, json) as Array<{ org_id: string; user_id: string }>;
  const roleRows = ctx.db.prepare('SELECT mr.unit_id, r.name, r.color FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND (mr.expires_at IS NULL OR mr.expires_at > ?) ORDER BY r.position DESC').all(targetId, now()) as Array<{ unit_id: string; name: string; color: string | null }>;
  const orgRoles = ctx.db.prepare('SELECT org_id, role FROM org_roles WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)').all(targetId, now()) as Array<{ org_id: string; role: OrgRole }>;
  const orgNames = new Map((ctx.db.prepare('SELECT id, COALESCE(short_name, name) AS name FROM organizations WHERE id IN (SELECT value FROM json_each(?))').all(json) as Array<{ id: string; name: string }>).map((o) => [o.id, o.name]));

  // The chain: the supervisor and theirs, then the leaders of the primary assignment's unit and of those above it.
  const chains = new Map(orgIds.map((o) => {
    const inOrg = visible.filter((m) => m.org_id === o);
    const anchor = inOrg.find((m) => m.is_primary) || deepest(inOrg, tree);
    const leaders = anchor ? unitLeaders(ctx, anchor.unit_id).filter((l) => l.leader_id !== targetId && (access.self || scope.viewableUnitIds.includes(l.unit_id))) : [];
    return [o, { supervisors: supervisorChain(ctx, o, targetId), leaders }];
  }));
  const refs = peopleById(ctx, [...records.map((r) => r.supervisor_id), ...supervised.map((s) => s.user_id), ...responsibilities.map((r) => r.assigned_by),
    ...[...chains.values()].flatMap((c) => [...c.supervisors, ...c.leaders.map((l) => l.leader_id)])]);
  const labels = unitLabels(ctx, [...visible.map((m) => m.unit_id), ...responsibilities.map((r) => r.unit_id), ...roleRows.map((r) => r.unit_id), ...[...chains.values()].flatMap((c) => c.leaders.map((l) => l.unit_id))]);

  const instances: PersonnelInstance[] = orgIds.map((orgId) => {
    const inOrg = visible.filter((m) => m.org_id === orgId);
    const team = deepest(inOrg, tree);
    const rec = records.find((r) => r.org_id === orgId);
    const chain = chains.get(orgId)!;
    const historyHere = access.self || Boolean(historyOrgs?.includes(orgId));
    return {
      org_id: orgId, org_name: orgNames.get(orgId) || orgId,
      assignments: inOrg.map((m) => assignmentOf(m, access.manageIn.includes(m.unit_id))),
      team: team ? { unit_id: team.unit_id, label: labels.get(team.unit_id) || team.unit_name, echelon: team.echelon } : null,
      supervisor: rec?.supervisor_id ? refs.get(rec.supervisor_id) ?? null : null,
      checked_in_on: rec?.checked_in_on ?? null,
      chain: [
        ...chain.supervisors.filter((id) => refs.has(id)).map((id) => ({ ...refs.get(id)!, relation: 'supervisor' as const, unit_label: null })),
        ...chain.leaders.filter((l) => !chain.supervisors.includes(l.leader_id) && refs.has(l.leader_id)).map((l) => ({ ...refs.get(l.leader_id)!, relation: 'leader' as const, unit_label: labels.get(l.unit_id) || null })),
      ],
      supervises: supervised.filter((s) => s.org_id === orgId).map((s) => refs.get(s.user_id)).filter((p): p is PersonnelPersonRef => Boolean(p)),
      responsibilities: responsibilities.filter((r) => r.org_id === orgId && (historyHere || !r.ended_at))
        .map((r) => ({ ...responsibilityOf(r, labels, refs), canEnd: !r.ended_at && endableIn(ctx, targetScope, r).some((u) => access.manageIn.includes(u)) })),
      roles: roleRows.filter((r) => inOrg.some((m) => m.unit_id === r.unit_id)).map((r) => ({ unit_id: r.unit_id, unit_label: labels.get(r.unit_id) || r.unit_id, name: r.name, color: r.color })),
      orgRoles: orgRoles.filter((r) => r.org_id === orgId).map((r) => ORG_ROLES[r.role]?.label ?? r.role),
      canManage: inOrg.some((m) => access.manageIn.includes(m.unit_id)),
      billets: inOrg.some((m) => access.manageIn.includes(m.unit_id))
        ? ctx.db.prepare('SELECT id, title, unit_id, code FROM unit_billets WHERE org_id = ? AND active = 1 AND (unit_id IS NULL OR unit_id IN (SELECT value FROM json_each(?))) ORDER BY title').all(orgId, JSON.stringify(inOrg.map((m) => m.unit_id))) as PersonnelInstance['billets']
        : [],
    };
  });

  const { active, locked_until, last_login_at, must_change_password, totp_enabled, edipi_verified_at, passkeys, ...identity } = person;
  // A deactivated account's records are not opened from here: the records route serves active accounts only.
  const opensRecords = access.self || (Boolean(active) && access.recordsIn.length > 0);
  const body: PersonnelRecordResponse = {
    person: identity,
    sourced: sourcedFieldsFor(ctx, targetId),
    self: access.self,
    canOpenRecords: opensRecords,
    canEditProfile: Boolean(active) && profileUnitsFor(ctx, access.manageIn, targetId).length > 0,
    account: access.self || access.manageIn.length
      ? { status: accountStatus({ active, locked_until, last_login_at, must_change_password }), last_login_at, locked_until: locked_until && locked_until > now() ? locked_until : null, mfa: Boolean(totp_enabled || passkeys), cac: Boolean(edipi_verified_at) }
      : null,
    instances,
    history: access.self || historyOrgs!.length ? historyOf(ctx, targetId, historyOrgs, access.self ? null : scope.viewableUnitIds) : null,
    records: opensRecords ? recordCounts(ctx, targetId, access.self ? null : access.recordsIn, actorId) : null,
  };
  return { body, access };
}

function assignmentOf(m: MembershipRow, canManage: boolean): PersonnelAssignment {
  return {
    unit_id: m.unit_id, unit_name: m.unit_name, unit_short: m.unit_short, echelon: m.echelon, is_primary: m.is_primary, billet: m.billet,
    billet_id: m.billet_id, assignment_start: m.assignment_start, assignment_end: m.assignment_end, joined_at: m.joined_at, canManage,
  };
}

function responsibilityOf(r: ResponsibilityRow, labels: Map<string, string>, refs: Map<string, PersonnelPersonRef>): PersonnelResponsibility {
  return {
    id: r.id, title: r.title, unit_id: r.unit_id, unit_label: r.unit_id ? labels.get(r.unit_id) ?? null : null, starts_on: r.starts_on, ends_on: r.ends_on,
    created_at: r.created_at, ended_at: r.ended_at, end_reason: r.end_reason, assigned_by: r.assigned_by ? refs.get(r.assigned_by) ?? null : null,
  };
}

/**
 * How a history names the two sides of a billet line (field `billet`): each billet of the catalogue by its title and
 * its code, and, where that tells the two apart no better than the title did, by whose billet it is. The line is only
 * written when the title stayed the same, so a side with no billet is that title typed in. Never the catalogue's ids.
 */
export function billetSides(ctx: AppContext, from: string | null, to: string | null): [string, string] {
  const ids = [from, to].filter((v): v is string => Boolean(v));
  const rows = new Map((ids.length ? ctx.db.prepare('SELECT id, title, code, unit_id, active FROM unit_billets WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as Array<{ id: string; title: string; code: string | null; unit_id: string | null; active: number }> : []).map((b) => [b.id, b]));
  const name = (id: string | null) => {
    if (!id) return 'the same title, typed in';
    const b = rows.get(id);
    return b ? `${b.title}${b.code ? ` (${b.code})` : ''}` : 'a billet no longer in the catalogue';
  };
  const whose = (id: string | null) => {
    const b = id ? rows.get(id) : undefined;
    return b ? `${name(id)}, a billet of ${b.unit_id ? 'this unit' : 'every unit'}${b.active ? '' : ', no longer offered'}` : name(id);
  };
  return name(from) === name(to) ? [whose(from), whose(to)] : [name(from), name(to)];
}

/**
 * The history the reader may see: membership periods (ADR-0009) and personnel events. orgIds limits both to those Unit
 * Instances, and units to those the reader can view, so a leader never learns another command's part. A change to the
 * person (rank, MOS, EAS, account) belongs to no instance: a leader sees those made since the Marine first joined the
 * leader's instance, without the name of whoever made it.
 */
function historyOf(ctx: AppContext, userId: string, orgIds: string[] | null, viewable: string[] | null): NonNullable<PersonnelRecordResponse['history']> {
  // What the reader cannot see is left out before each limit, so a busy team elsewhere never pushes their own rows out.
  const periods = membershipHistory(ctx, userId, orgIds, 200, viewable);
  const since = orgIds ? (ctx.db.prepare('SELECT MIN(p.started_at) AS at FROM unit_membership_periods p JOIN units u ON u.id = p.unit_id WHERE p.user_id = ? AND u.org_id IN (SELECT value FROM json_each(?))').get(userId, JSON.stringify(orgIds)) as { at: string | null }).at : null;
  const kept = ctx.db.prepare(`SELECT id, field, from_value, to_value, org_id, unit_id, source, reason, actor_id, batch_id, at FROM personnel_events
      WHERE user_id = ? ${orgIds ? 'AND (org_id IN (SELECT value FROM json_each(?)) OR (org_id IS NULL AND at >= ?))' : ''}
        ${viewable ? 'AND (unit_id IS NULL OR unit_id IN (SELECT value FROM json_each(?)))' : ''} ORDER BY at DESC, id DESC LIMIT 300`)
    .all(...[userId, ...(orgIds ? [JSON.stringify(orgIds), since ?? '9999'] : []), ...(viewable ? [JSON.stringify(viewable)] : [])]) as Array<{ id: number; field: string; from_value: string | null; to_value: string | null; org_id: string | null; unit_id: string | null; source: string | null; reason: string | null; actor_id: string | null; batch_id: string | null; at: string }>;
  const people = peopleById(ctx, [...kept.map((r) => r.actor_id), ...kept.filter((r) => r.field === 'supervisor').flatMap((r) => [r.from_value, r.to_value])]);
  const ranks = new Map((ctx.db.prepare('SELECT id, abbr FROM ranks').all() as Array<{ id: string; abbr: string }>).map((r) => [r.id, r.abbr]));
  const labels = unitLabels(ctx, kept.map((r) => r.unit_id));
  const label = (field: string, v: string | null) => {
    if (v == null) return null;
    if (field === 'supervisor') { const p = people.get(v); return p ? `${p.rank_abbr ? `${p.rank_abbr} ` : ''}${p.first_name} ${p.last_name}` : 'A former member'; }
    if (field === 'rank') return ranks.get(v) || v;
    return v;
  };
  const sides = (r: (typeof kept)[number]): [string | null, string | null] => (r.field === 'billet' ? billetSides(ctx, r.from_value, r.to_value) : [label(r.field, r.from_value), label(r.field, r.to_value)]);
  const events: PersonnelEvent[] = kept.map((r) => ({
    id: r.id, field: r.field, from_value: r.from_value, to_value: r.to_value, from_label: sides(r)[0], to_label: sides(r)[1],
    unit_id: r.unit_id, unit_label: r.unit_id ? labels.get(r.unit_id) ?? null : null, source: r.source, reason: r.reason, batch_id: r.batch_id, at: r.at,
    actor: r.actor_id && (!orgIds || r.org_id) ? people.get(r.actor_id) ?? null : null,
  }));
  return { periods, events };
}

/**
 * How many of each kind of record the reader may open, by the rules the Marine page reads them with (ADR-0015): all of
 * them for the Marine; for anyone else, those shared with a unit the reader may open records in. Duty is its own record
 * (ADR-0023), always shared with the unit it was stood for.
 */
function recordCounts(ctx: AppContext, userId: string, units: string[] | null, readerId: string): NonNullable<PersonnelRecordResponse['records']> {
  const shared = units ? "AND visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))" : '';
  const args = units ? [JSON.stringify(units)] : [];
  const count = (sql: string) => (ctx.db.prepare(sql).get(userId, ...args) as { n: number }).n;
  return {
    trainings: count(`SELECT COUNT(*) AS n FROM trainings WHERE user_id = ? AND deleted_at IS NULL AND type <> 'education' ${shared}`),
    education: count(`SELECT COUNT(*) AS n FROM trainings WHERE user_id = ? AND deleted_at IS NULL AND type = 'education' ${shared}`),
    awards: count(`SELECT COUNT(*) AS n FROM awards WHERE user_id = ? AND deleted_at IS NULL ${shared}`),
    counselings: units
      ? (ctx.db.prepare("SELECT COUNT(*) AS n FROM counselings WHERE user_id = ? AND deleted_at IS NULL AND stage = 'final' AND (counselor_id = ? OR (visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))))").get(userId, readerId, JSON.stringify(units)) as { n: number }).n
      : count("SELECT COUNT(*) AS n FROM counselings WHERE user_id = ? AND deleted_at IS NULL AND stage = 'final'"),
    duty: count(`SELECT COUNT(*) AS n FROM duties WHERE user_id = ? AND deleted_at IS NULL ${shared}`),
    activities: count(`SELECT COUNT(*) AS n FROM activities WHERE user_id = ? AND deleted_at IS NULL ${shared}`),
    goals: (ctx.db.prepare(`SELECT COUNT(*) AS n FROM goals WHERE (user_id = ? OR assignee_id = ?) AND deleted_at IS NULL ${shared}`).get(userId, userId, ...args) as { n: number }).n,
    tasks: (ctx.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE (user_id = ? OR assignee_id = ?) AND deleted_at IS NULL AND status <> 'completed' ${shared}`).get(userId, userId, ...args) as { n: number }).n,
  };
}

/**
 * Everyone in a unit and the units beneath it, one row each, with what a personnel roster shows: the assignment the row
 * stands for (their own team beneath the unit, else the unit), billet, supervisor, check-in, responsibilities and roles.
 * Account status only for those the reader manages. Read records or Manage members in the unit is required: a Unit
 * Manager sees the roster they run, and no records through it.
 */
export function personnelRoster(ctx: AppContext, scope: Scope, actorId: string, unitId: string): PersonnelRosterResponse {
  if (!getUnit(ctx, unitId)) throw notFound('No such unit.');
  const sees = (u: string) => can(scope, PERMISSIONS.VIEW_RECORDS, u) || can(scope, PERMISSIONS.MANAGE_MEMBERS, u);
  if (!sees(unitId)) throw forbidden('You cannot see this unit’s roster.');
  const orgId = orgOfUnit(ctx, unitId);
  const tree = unitTree(ctx);
  const subtree = subtreeIds(ctx, unitId, tree).filter(sees);
  const inView = new Set(subtree);
  const people = ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, u.mos, u.eas, u.active, u.locked_until, u.last_login_at, u.must_change_password,
        r.abbr AS rank_abbr, r.grade AS rank_grade, r.sort AS rank_sort
      FROM users u LEFT JOIN ranks r ON r.id = u.rank_id
     WHERE u.id IN (SELECT um.user_id FROM unit_members um WHERE um.unit_id IN (SELECT value FROM json_each(?)))
     ORDER BY r.sort DESC, u.last_name, u.first_name`).all(JSON.stringify(subtree)) as Array<{ id: string; first_name: string; last_name: string; mos: string | null; eas: string | null; active: number; locked_until: string | null; last_login_at: string | null; must_change_password: number; rank_abbr: string | null; rank_grade: string | null; rank_sort: number | null }>;
  const userIds = people.map((p) => p.id);
  const ids = JSON.stringify(userIds);
  const all = membershipsOf(ctx, userIds);
  const memberships = all.filter((m) => inView.has(m.unit_id));
  const records = orgId ? ctx.db.prepare('SELECT user_id, supervisor_id, checked_in_on FROM personnel_records WHERE org_id = ? AND user_id IN (SELECT value FROM json_each(?))').all(orgId, ids) as Array<{ user_id: string; supervisor_id: string | null; checked_in_on: string | null }> : [];
  const duties = orgId ? ctx.db.prepare('SELECT user_id, title FROM personnel_responsibilities WHERE org_id = ? AND ended_at IS NULL AND user_id IN (SELECT value FROM json_each(?)) ORDER BY title').all(orgId, ids) as Array<{ user_id: string; title: string }> : [];
  const roles = ctx.db.prepare(`SELECT mr.user_id, mr.unit_id, r.id, r.name, r.color FROM member_roles mr JOIN roles r ON r.id = mr.role_id
      WHERE mr.user_id IN (SELECT value FROM json_each(?)) AND mr.unit_id IN (SELECT value FROM json_each(?)) AND (mr.expires_at IS NULL OR mr.expires_at > ?) ORDER BY r.position DESC`)
    .all(ids, JSON.stringify(subtree), now()) as Array<{ user_id: string; unit_id: string; id: string; name: string; color: string | null }>;
  const refs = peopleById(ctx, records.map((r) => r.supervisor_id));
  const labels = unitLabels(ctx, memberships.map((m) => m.unit_id));
  const manages = can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId);
  // Each row is decided one Marine at a time, from scopes and rows read once for the whole roster: a command of
  // thousands costs the same handful of statements as a team.
  const membershipsBy = groupBy(memberships, (m) => m.user_id);
  const seenBy = groupBy(all.filter((m) => m.org_id === orgId && sees(m.unit_id)), (m) => m.user_id);
  const recordBy = new Map(records.map((r) => [r.user_id, r]));
  const dutiesBy = groupBy(duties, (d) => d.user_id);
  const rolesBy = groupBy(roles, (r) => `${r.user_id}/${r.unit_id}`);
  const targets = scopesFor(ctx, userIds);
  const leads = ledBy(ctx, actorId);

  // A membership only in an archived unit puts nobody on the roster. A deactivated account keeps its memberships: it is
  // on the roster, marked Deactivated, for those who manage it, and on nobody else's.
  const rows: PersonnelRosterRow[] = people.flatMap((p) => {
    const mine = membershipsBy.get(p.id);
    if (!mine) return [];
    const row = deepest(mine, tree)!;
    const self = p.id === actorId;
    const target = targets.get(p.id)!;
    const canManage = !self && mayManageIn(ctx, scope, actorId, target, row.unit_id, leads);
    if (!p.active && !canManage) return [];
    const rec = recordBy.get(p.id);
    return [{
      id: p.id, first_name: p.first_name, last_name: p.last_name, rank_abbr: p.rank_abbr, rank_grade: p.rank_grade, rank_sort: p.rank_sort, mos: p.mos, eas: p.eas,
      assignment: assignmentOf(row, canManage),
      team_label: labels.get(row.unit_id) || row.unit_name,
      supervisor: rec?.supervisor_id ? refs.get(rec.supervisor_id) ?? null : null,
      checked_in_on: rec?.checked_in_on ?? null,
      responsibilities: (dutiesBy.get(p.id) ?? []).map((d) => d.title),
      roles: (rolesBy.get(`${p.id}/${row.unit_id}`) ?? []).map((r) => ({ id: r.id, name: r.name, color: r.color })),
      unit_ids: (seenBy.get(p.id) ?? []).map((m) => m.unit_id),
      ...(canManage || self ? { status: accountStatus(p), last_login_at: p.last_login_at } : {}),
      self, canManage,
      canOpenRecords: self || (Boolean(p.active) && detailUnitsFor(ctx, scope, p.id, target).length > 0),
    }];
  });
  const billets = manages && orgId
    ? ctx.db.prepare('SELECT id, title, unit_id, code FROM unit_billets WHERE org_id = ? AND active = 1 AND (unit_id IS NULL OR unit_id IN (SELECT value FROM json_each(?))) ORDER BY title').all(orgId, JSON.stringify(subtree)) as PersonnelRosterResponse['billets']
    : [];
  return { unit_id: unitId, org_id: orgId, rows, billets, canManage: manages };
}

/** How many people the supervisor search offers at once. */
const SUPERVISOR_CHOICES = 10;

/**
 * Members of this unit's Unit Instance the reader can see, to choose a supervisor from. Never the Marine themselves.
 * `more` says the search stopped at its limit with others still matching, so typing more of the name finds them.
 */
export function supervisorCandidates(ctx: AppContext, scope: Scope, unitId: string, q: string, exceptId: string | null): SupervisorCandidates {
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot manage members in that unit.');
  const orgId = orgOfUnit(ctx, unitId);
  const typed = q.trim().slice(0, 60);
  if (!orgId || typed.length < 2) return { results: [], more: false };
  const named = holdsName(`${namesOf('u')} || ' ' || coalesce(${chosenUsername('u')}, '')`, typed, { begins: true });
  const units = scope.viewableUnitIds.filter((u) => scope.unitOrg[u] === orgId);
  const found = ctx.db.prepare(`SELECT DISTINCT u.id, u.first_name, u.last_name, r.abbr AS rank_abbr, r.sort
       FROM users u LEFT JOIN ranks r ON r.id = u.rank_id
      JOIN unit_members um ON um.user_id = u.id
     WHERE u.active = 1 AND um.unit_id IN (SELECT value FROM json_each(?)) AND u.id IS NOT ?
       AND ${named.sql}
     ORDER BY r.sort DESC, u.last_name, u.first_name, u.id LIMIT ?`).all(JSON.stringify(units), exceptId, ...named.params, SUPERVISOR_CHOICES + 1) as Array<PersonnelPersonRef & { sort: number | null }>;
  // Each with the unit the roster names them by: the deepest one the reader sees them in, and of two side by side their
  // own (primary) one, then the first by name. Two of one name and rank are told apart by it, whichever unit they joined first.
  const inView = new Set(units);
  const tree = unitTree(ctx);
  const seenIn = groupBy(membershipsOf(ctx, found.map((p) => p.id)).filter((m) => inView.has(m.unit_id)), (m) => m.user_id);
  const rows = found.map(({ sort: _sort, ...ref }) => {
    const mine = [...(seenIn.get(ref.id) ?? [])].sort((a, b) => b.is_primary - a.is_primary || a.unit_name.localeCompare(b.unit_name));
    const own = deepest(mine, tree);
    return { ...ref, unit: own ? own.unit_short || own.unit_name : null };
  });
  return { results: rows.slice(0, SUPERVISOR_CHOICES), more: rows.length > SUPERVISOR_CHOICES };
}

// Changing

const day = isoDate.nullable();
export const assignmentSchema = z.object({
  billet: z.string().trim().max(80).nullish(),
  billet_id: z.string().max(64).nullish(),
  primary: z.boolean().optional(),
  assignment_start: day.optional(),
  assignment_end: day.optional(),
  supervisor_id: z.string().max(64).nullish(),
  checked_in_on: day.optional(),
  reason: z.string().trim().max(200).nullish(),
  /** What the form showed for the fields it changes, when it says: one that has moved since is refused, not replaced. */
  was: z.object({
    billet: z.string().max(200).nullable(), billet_id: z.string().max(64).nullable(), assignment_start: day, assignment_end: day,
    supervisor_id: z.string().max(64).nullable(), checked_in_on: day,
  }).partial().optional(),
});
export type AssignmentChange = z.infer<typeof assignmentSchema>;

type AssignmentValues = Record<keyof NonNullable<AssignmentChange['was']>, string | null>;
/** What is compared as one: a billet is its title and its place on the unit's list together. */
const COMPARED: ReadonlyArray<ReadonlyArray<keyof AssignmentValues>> = [['billet', 'billet_id'], ['assignment_start'], ['assignment_end'], ['supervisor_id'], ['checked_in_on']];
/**
 * The fields this change sets that someone else changed after its form was opened (ADR-0017 §5): the second of two
 * leaders is told what the first set and decides again, rather than replacing it unseen. A field that already holds
 * what is asked for is no conflict, so a request sent again after a lost answer goes through.
 */
function movedSince(was: Partial<AssignmentValues>, current: AssignmentValues, wanted: { [K in keyof AssignmentValues]: string | null | undefined }): Array<keyof AssignmentValues> {
  const differs = (said: string | null | undefined, f: keyof AssignmentValues) => said !== undefined && (said || null) !== (current[f] || null);
  return COMPARED.filter((group) => group.some((f) => differs(wanted[f], f)) && group.some((f) => wanted[f] !== undefined && differs(was[f], f))).flat();
}

/** Fields only someone else may change: one's own billet and primary unit stay one's own to correct. */
const OTHERS_ONLY = ['billet_id', 'assignment_start', 'assignment_end', 'supervisor_id', 'checked_in_on'] as const;

interface ChangeContext {
  actor: SessionUser; scope: Scope; batchId?: string | null;
  /** Asks for step-up when the change rests on Unit Instance authority in these units (ADR-0040): the route's check. */
  stepUp?: (unitIds: string[]) => void;
}

/**
 * Changes one membership and the Marine's personnel record in its Unit Instance. Manage members in the unit, and above
 * the Marine there unless the actor leads it. The Marine may still set their own billet and primary unit; anything else
 * about them is a second person's to change. Returns what changed. The caller audits it as edit_membership; the history
 * rows the triggers write are named here with the actor, the source and the reason.
 */
export function changeAssignment(ctx: AppContext, c: ChangeContext, unitId: string, userId: string, body: AssignmentChange): string[] {
  const { actor, scope } = c;
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot manage members in that unit.');
  const current = ctx.db.prepare('SELECT billet, billet_id, is_primary, assignment_start, assignment_end FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, unitId) as { billet: string | null; billet_id: string | null; is_primary: number; assignment_start: string | null; assignment_end: string | null } | undefined;
  if (!current) throw notFound('That Marine is not a member of this unit.');
  const self = userId === actor.id;
  if (self && OTHERS_ONLY.some((f) => body[f] !== undefined)) throw forbidden('A second authorized person must change your own assignment.', 'self_membership_change');
  if (!self && !isUnitOwner(ctx, actor.id, unitId) && positionIn(scopeFor(ctx, { id: userId }), unitId) >= positionIn(scope, unitId)) throw forbidden('You cannot change the membership of a Marine at or above your own position.', 'hierarchy');
  const orgId = orgOfUnit(ctx, unitId);
  // A primary unit in another Unit Instance is not a leader's here to take (ADR-0008). The refusal does not say where it
  // is: which other commands a Marine serves in is not this leader's to learn.
  const heldIn = primaryOrgOf(ctx, userId)?.orgId;
  if (body.primary && !self && heldIn && heldIn !== orgId) throw forbidden('You cannot make this their primary unit.');

  // A billet from the catalogue is one of this Unit Instance's, active, for this unit or for every unit, and sets the
  // membership's title too. A title typed in instead leaves the catalogue.
  let billet: string | null | undefined = body.billet === undefined ? undefined : body.billet || null;
  const billetId: string | null | undefined = body.billet_id !== undefined ? body.billet_id || null : body.billet !== undefined ? null : undefined;
  if (billetId) {
    const b = ctx.db.prepare('SELECT title, org_id, unit_id, active FROM unit_billets WHERE id = ?').get(billetId) as { title: string; org_id: string; unit_id: string | null; active: number } | undefined;
    if (!b || b.org_id !== orgId || !b.active || (b.unit_id && b.unit_id !== unitId)) throw badRequest('Choose a billet this unit staffs.', { fieldErrors: { billet_id: 'Choose a billet this unit staffs.' } });
    billet = b.title;
  }
  const start = body.assignment_start === undefined ? current.assignment_start : body.assignment_start;
  const end = body.assignment_end === undefined ? current.assignment_end : body.assignment_end;
  inOrder('unit_members', { assignment_start: start, assignment_end: end });
  const supervisor = body.supervisor_id === undefined ? undefined : body.supervisor_id || null;
  if ((supervisor !== undefined || body.checked_in_on !== undefined) && !orgId) throw badRequest('This unit belongs to no Unit Instance.');
  if (supervisor) assertSupervisor(ctx, scope, orgId!, userId, supervisor);

  const changed: string[] = [];
  const mark = personnelMark(ctx);
  const since = now();
  ctx.db.transaction(() => {
    const rec = orgId && (supervisor !== undefined || body.checked_in_on !== undefined)
      ? ctx.db.prepare('SELECT supervisor_id, checked_in_on FROM personnel_records WHERE org_id = ? AND user_id = ?').get(orgId, userId) as { supervisor_id: string | null; checked_in_on: string | null } | undefined
      : undefined;
    if (body.was) {
      const fields = movedSince(body.was, { ...current, supervisor_id: rec?.supervisor_id ?? null, checked_in_on: rec?.checked_in_on ?? null },
        { billet, billet_id: billetId, assignment_start: body.assignment_start, assignment_end: body.assignment_end, supervisor_id: supervisor, checked_in_on: body.checked_in_on });
      if (fields.length) {
        const present: AssignmentPresent = {};
        for (const f of fields) {
          if (f === 'supervisor_id') present.supervisor = peopleById(ctx, [rec?.supervisor_id]).get(rec?.supervisor_id ?? '') ?? null;
          else if (f === 'checked_in_on') present.checked_in_on = rec?.checked_in_on ?? null;
          else present[f] = current[f];
        }
        throw conflict('Someone changed this assignment after you opened it, so nothing was saved. Open it again to see what it says now.', 'assignment_changed', { current: present });
      }
    }
    const sets: string[] = []; const vals: unknown[] = [];
    const put = (column: string, value: unknown, was: unknown) => { if (value !== undefined && value !== was) { sets.push(`${column} = ?`); vals.push(value); changed.push(column); } };
    put('billet', billet, current.billet);
    put('billet_id', billetId, current.billet_id);
    put('assignment_start', body.assignment_start, current.assignment_start);
    put('assignment_end', body.assignment_end, current.assignment_end);
    if (sets.length) ctx.db.prepare(`UPDATE unit_members SET ${sets.join(', ')} WHERE user_id = ? AND unit_id = ?`).run(...vals, userId, unitId);
    // The database closes a membership period when a billet's title changes (unit_membership_changed). Another billet
    // of the catalogue under the same title changes no title, and neither does a title typed in again in the same
    // words: which billet the Marine holds changed with nothing to say so. That is written here, as a line of their
    // history in this unit; who, how and why are named below with the rest.
    if (changed.includes('billet_id') && !changed.includes('billet')) {
      ctx.db.prepare("INSERT INTO personnel_events (user_id, org_id, unit_id, field, from_value, to_value, at) VALUES (?, ?, ?, 'billet', ?, ?, ?)")
        .run(userId, orgId, unitId, current.billet_id, billetId ?? null, now());
    }
    if (body.primary && !current.is_primary) { setPrimaryUnit(ctx, userId, unitId); changed.push('primary'); }
    if (orgId && (supervisor !== undefined || body.checked_in_on !== undefined)) {
      const next = {
        supervisor_id: supervisor === undefined ? rec?.supervisor_id ?? null : supervisor,
        checked_in_on: body.checked_in_on === undefined ? rec?.checked_in_on ?? null : body.checked_in_on,
      };
      if (next.supervisor_id !== (rec?.supervisor_id ?? null)) changed.push('supervisor');
      if (next.checked_in_on !== (rec?.checked_in_on ?? null)) changed.push('checked_in');
      if (changed.includes('supervisor') || changed.includes('checked_in')) {
        ctx.db.prepare(`INSERT INTO personnel_records (org_id, user_id, supervisor_id, checked_in_on, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(org_id, user_id) DO UPDATE SET supervisor_id = excluded.supervisor_id, checked_in_on = excluded.checked_in_on, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
          .run(orgId, userId, next.supervisor_id, next.checked_in_on, now(), actor.id);
      }
    }
    noteMembershipChangesBy(ctx, userId, actor.id, since);
    notePersonnelChanges(ctx, mark, { actorId: actor.id, source: self ? 'self' : 'leader', reason: body.reason, batchId: c.batchId });
  })();
  return changed;
}

/**
 * A supervisor is another active member of the same Unit Instance whom the actor can see, and supervising cannot loop:
 * the Marine is nowhere in the chain above the supervisor.
 */
function assertSupervisor(ctx: AppContext, scope: Scope, orgId: string, userId: string, supervisorId: string) {
  if (supervisorId === userId) throw badRequest('A Marine cannot supervise themselves.', { code: 'supervisor_self', fieldErrors: { supervisor_id: 'Choose someone else.' } });
  const units = scope.viewableUnitIds.filter((u) => scope.unitOrg[u] === orgId);
  const seen = ctx.db.prepare('SELECT 1 FROM unit_members um JOIN users u ON u.id = um.user_id WHERE um.user_id = ? AND u.active = 1 AND um.unit_id IN (SELECT value FROM json_each(?)) LIMIT 1').get(supervisorId, JSON.stringify(units));
  if (!seen) throw badRequest('Choose a supervisor who serves in this Unit Instance.', { code: 'supervisor_outside', fieldErrors: { supervisor_id: 'Choose a supervisor who serves in this Unit Instance.' } });
  if (supervisorChain(ctx, orgId, supervisorId, Infinity).includes(userId)) throw badRequest('That would make a loop: this Marine already supervises that one, directly or through others.', { code: 'supervisor_cycle', fieldErrors: { supervisor_id: 'They answer to this Marine already.' } });
}

export const responsibilitySchema = z.object({
  title: z.string().trim().min(1, 'Required.').max(80),
  starts_on: day.optional(),
  ends_on: day.optional(),
  reason: z.string().trim().max(200).nullish(),
});
const RESPONSIBILITY_LIMIT = 20;

/** Dates in order, as every record with a timeframe keeps them (ADR-0018); the database refuses any other writer. */
function inOrder(table: TimeframedTable, row: object) {
  const problem = timeframeProblems(table, row);
  if (problem) throw badRequest(problem.message, { fieldErrors: problem.fieldErrors });
}

/** Gives the Marine a functional responsibility in this unit, under the same rule as any other change to their assignment. */
export function addResponsibility(ctx: AppContext, c: ChangeContext, unitId: string, userId: string, body: z.infer<typeof responsibilitySchema>, ip: string | null = null, name?: string | null): string {
  const { actor, scope } = c;
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId)) throw forbidden('You cannot manage members in that unit.');
  if (!ctx.db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? AND unit_id = ?').get(userId, unitId)) throw notFound('That Marine is not a member of this unit.');
  if (userId === actor.id) throw forbidden('A second authorized person must change your own assignment.', 'self_membership_change');
  if (!isUnitOwner(ctx, actor.id, unitId) && positionIn(scopeFor(ctx, { id: userId }), unitId) >= positionIn(scope, unitId)) throw forbidden('You cannot change the assignment of a Marine at or above your own position.', 'hierarchy');
  const orgId = orgOfUnit(ctx, unitId);
  if (!orgId) throw badRequest('This unit belongs to no Unit Instance.');
  const id = idFor(actor.id, `responsibility of ${userId} in ${unitId}`, name);
  if (madeBefore(ctx, 'personnel_responsibilities', id)) return id;
  inOrder('personnel_responsibilities', body);
  const held = ctx.db.prepare('SELECT title FROM personnel_responsibilities WHERE org_id = ? AND user_id = ? AND ended_at IS NULL').all(orgId, userId) as Array<{ title: string }>;
  if (held.some((h) => h.title.toLowerCase() === body.title.toLowerCase())) throw conflict('They already hold that responsibility.', 'duplicate_responsibility');
  if (held.length >= RESPONSIBILITY_LIMIT) throw badRequest(`A Marine holds at most ${RESPONSIBILITY_LIMIT} responsibilities at once. End one first.`, { code: 'too_many_responsibilities' });
  ctx.db.prepare('INSERT INTO personnel_responsibilities (id, org_id, user_id, unit_id, title, starts_on, ends_on, assigned_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, orgId, userId, unitId, body.title, body.starts_on ?? null, body.ends_on ?? null, actor.id, now());
  audit(ctx, { actor_id: actor.id, action: 'add_responsibility', entity: 'personnel_responsibility', entity_id: id, subject_id: userId, unit_id: unitId, detail: `${body.title}${c.batchId ? `; bulk ${c.batchId}` : ''}${body.reason ? `; ${body.reason}` : ''}`, ip });
  return id;
}

/**
 * The Marine's units whose managers may end a responsibility: its own unit while they still serve there, otherwise (it
 * names none, or they have moved to another team since) any of theirs in its Unit Instance.
 */
function endableIn(ctx: AppContext, targetScope: Scope, r: Pick<ResponsibilityRow, 'org_id' | 'unit_id'>): string[] {
  return targetScope.unitIds.filter((u) => orgOfUnit(ctx, u) === r.org_id && (!r.unit_id || u === r.unit_id || !targetScope.unitIds.includes(r.unit_id)));
}

/** Ends a responsibility. It stays on the record with when, by whom and why. */
export function endResponsibility(ctx: AppContext, c: ChangeContext, id: string, reason: string | null, ip: string | null = null) {
  const { actor, scope } = c;
  const r = ctx.db.prepare(`${RESPONSIBILITIES} WHERE id = ?`).get(id) as ResponsibilityRow | undefined;
  // Someone who may manage none of the Marine's units there learns nothing about the row, not even that it exists.
  const targetScope = r ? scopeFor(ctx, { id: r.user_id }) : null;
  const units = r && targetScope ? endableIn(ctx, targetScope, r) : [];
  if (!r || !units.some((u) => can(scope, PERMISSIONS.MANAGE_MEMBERS, u))) throw notFound('No such responsibility.');
  if (r.user_id === actor.id) throw forbidden('A second authorized person must change your own assignment.', 'self_membership_change');
  const manageable = units.filter((u) => mayManageIn(ctx, scope, actor.id, targetScope!, u));
  if (!manageable.length) throw forbidden('You cannot change the assignment of a Marine at or above your own position.', 'hierarchy');
  c.stepUp?.(manageable);
  if (r.ended_at) throw conflict('That responsibility has already ended.', 'already_ended');
  ctx.db.prepare('UPDATE personnel_responsibilities SET ended_at = ?, ended_by = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL').run(now(), actor.id, reason || 'ended', id);
  audit(ctx, { actor_id: actor.id, action: 'end_responsibility', entity: 'personnel_responsibility', entity_id: id, subject_id: r.user_id, unit_id: r.unit_id, org_id: r.org_id, detail: `${r.title}${reason ? `; ${reason}` : ''}`, ip });
  return r;
}

/**
 * Leaving a Unit Instance takes the personnel record there with it (ADR-0017): no supervisor and no check-in there, the
 * responsibilities held there ended, and nobody there supervised by them any longer. All of it stays in the history.
 * Called when the last membership in the instance ends; a move between its units never calls it.
 */
export function endPersonnelOnDeparture(ctx: AppContext, userId: string, orgId: string | null, actorId: string | null) {
  const none = { responsibilitiesEnded: 0, supervisionsEnded: 0 };
  if (!orgId) return none;
  if (ctx.db.prepare('SELECT 1 FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = ? AND u.org_id = ? LIMIT 1').get(userId, orgId)) return none;
  const at = now();
  withPersonnelNote(ctx, { actorId, source: 'departure', reason: 'Left the Unit Instance' }, () =>
    ctx.db.prepare('UPDATE personnel_records SET supervisor_id = NULL, checked_in_on = NULL, updated_at = ?, updated_by = ? WHERE org_id = ? AND user_id = ?').run(at, actorId, orgId, userId));
  const responsibilitiesEnded = ctx.db.prepare("UPDATE personnel_responsibilities SET ended_at = ?, ended_by = ?, end_reason = 'left' WHERE org_id = ? AND user_id = ? AND ended_at IS NULL").run(at, actorId, orgId, userId).changes;
  const supervisionsEnded = withPersonnelNote(ctx, { actorId, source: 'departure', reason: 'Their supervisor left the Unit Instance' }, () =>
    ctx.db.prepare('UPDATE personnel_records SET supervisor_id = NULL, updated_at = ?, updated_by = ? WHERE org_id = ? AND supervisor_id = ?').run(at, actorId, orgId, userId).changes);
  return { responsibilitiesEnded, supervisionsEnded };
}

/**
 * A deactivated account supervises nobody (ADR-0017). Every Marine it supervised, in any Unit Instance, is left without a
 * supervisor, and their history names who did it. Reactivating the account does not restore the links.
 */
export function endSupervisionsOf(ctx: AppContext, userId: string, actorId: string | null, source: PersonnelSource): number {
  return withPersonnelNote(ctx, { actorId, source, reason: 'Their supervisor’s account was deactivated' }, () =>
    ctx.db.prepare('UPDATE personnel_records SET supervisor_id = NULL, updated_at = ?, updated_by = ? WHERE supervisor_id = ?').run(now(), actorId, userId).changes);
}

// Bulk

export const BULK_ACTIONS = ['supervisor', 'checked_in', 'assignment_start', 'assignment_end', 'billet', 'responsibility', 'move'] as const;
export const bulkSchema = z.object({
  items: z.array(z.object({ user_id: z.string().max(64), unit_id: z.string().max(64) })).min(1, 'Choose at least one Marine.').max(BULK_PERSONNEL_LIMIT, `At most ${BULK_PERSONNEL_LIMIT} Marines at once.`),
  action: z.enum(BULK_ACTIONS),
  /** A user id (supervisor), a date (checked_in, assignment_start, assignment_end), a billet id, a responsibility's title or a unit id (move); null clears. */
  value: z.string().trim().max(80).nullable(),
  reason: z.string().trim().max(200).nullish(),
  dry_run: z.boolean().optional(),
});
export type BulkRequest = z.infer<typeof bulkSchema>;
const MEMBERSHIP_ACTIONS = new Set<BulkRequest['action']>(['supervisor', 'checked_in', 'assignment_start', 'assignment_end', 'billet']);

class Rollback extends Error {}

/**
 * One change to many Marines at once, from a roster view (ADR-0017). Every row is decided exactly as it would be alone,
 * inside one transaction: a preview (dry_run) and any refused row roll all of it back, so a bulk change lands whole or
 * not at all, and the caller sees row by row what would happen and why a row is refused. Each row is audited as its
 * single change would be, and the whole as personnel_bulk with the batch that names every row in the history.
 */
export function bulkPersonnel(ctx: AppContext, c: Omit<ChangeContext, 'batchId'>, viewUnitId: string, req: BulkRequest, ip: string | null): PersonnelBulkResponse {
  const { actor, scope } = c;
  if (!getUnit(ctx, viewUnitId)) throw notFound('No such unit.');
  if (!can(scope, PERMISSIONS.MANAGE_MEMBERS, viewUnitId)) throw forbidden('You cannot manage members in that unit.');
  const subtree = new Set(subtreeIds(ctx, viewUnitId));
  const keys = new Set(req.items.map((i) => i.user_id));
  if (keys.size !== req.items.length) throw badRequest('Each Marine appears once.', { code: 'duplicate_row' });
  const value = req.value || null;
  if (['checked_in', 'assignment_start', 'assignment_end'].includes(req.action) && value && !isoDate.safeParse(value).success) throw badRequest('Enter a date (YYYY-MM-DD).', { fieldErrors: { value: 'Enter a date.' } });
  if (['responsibility', 'move'].includes(req.action) && !value) throw badRequest(req.action === 'move' ? 'Choose the team to move them to.' : 'Name the responsibility.', { fieldErrors: { value: 'Required.' } });
  if (req.action === 'move' && !subtree.has(value!)) throw forbidden('Move them to a team in this view.', 'outside_view');

  const batchId = newId();
  const results: PersonnelBulkResponse['results'] = [];
  const moved: string[] = [];
  const cc: ChangeContext = { actor, scope, batchId };
  const apply = (item: BulkRequest['items'][number]): string[] => {
    if (!subtree.has(item.unit_id)) throw forbidden('That Marine is not in this view.', 'outside_view');
    if (item.user_id === actor.id) throw forbidden('A second authorized person must change your own assignment.', 'self_membership_change');
    switch (req.action) {
      case 'supervisor': return changeAssignment(ctx, cc, item.unit_id, item.user_id, { supervisor_id: value, reason: req.reason });
      case 'checked_in': return changeAssignment(ctx, cc, item.unit_id, item.user_id, { checked_in_on: value, reason: req.reason });
      case 'assignment_start': return changeAssignment(ctx, cc, item.unit_id, item.user_id, { assignment_start: value, reason: req.reason });
      case 'assignment_end': return changeAssignment(ctx, cc, item.unit_id, item.user_id, { assignment_end: value, reason: req.reason });
      case 'billet': return changeAssignment(ctx, cc, item.unit_id, item.user_id, value ? { billet_id: value, reason: req.reason } : { billet: null, reason: req.reason });
      case 'responsibility': addResponsibility(ctx, cc, item.unit_id, item.user_id, { title: value!, reason: req.reason }, ip); return ['responsibility'];
      case 'move': {
        const r = moveMember(ctx, actor, scope, item.user_id, item.unit_id, value!, {});
        audit(ctx, { actor_id: actor.id, action: 'move_member', entity: 'unit', entity_id: value!, subject_id: item.user_id, unit_id: item.unit_id, detail: `bulk ${batchId}; roles kept: ${r.roles.join(', ') || 'none'}; not carried: ${r.rolesSkipped.join(', ') || 'none'}; entries stayed (frozen: ${r.recordsFrozen}); sessions revoked: ${r.sessionsRevoked}`, ip });
        moved.push(item.user_id);
        return ['unit'];
      }
    }
  };
  try {
    ctx.db.transaction(() => {
      for (const item of req.items) {
        try {
          const changed = ctx.db.transaction(() => apply(item))();
          if (changed.length && MEMBERSHIP_ACTIONS.has(req.action)) {
            audit(ctx, { actor_id: actor.id, action: 'edit_membership', entity: 'unit', entity_id: item.unit_id, subject_id: item.user_id, unit_id: item.unit_id, detail: `bulk ${batchId}: ${changed.join(', ')}${req.reason ? `; ${req.reason}` : ''}`, ip });
          }
          results.push({ user_id: item.user_id, unit_id: item.unit_id, ok: true, changed });
        } catch (e) {
          if (!(e instanceof HttpError) && !isBoundaryRefusal(e)) throw e;
          results.push({ user_id: item.user_id, unit_id: item.unit_id, ok: false, changed: [], code: e instanceof HttpError ? e.code : 'cross_instance', error: e instanceof HttpError ? e.message : 'That would join records from two Unit Instances.' });
        }
      }
      if (req.dry_run || results.some((r) => !r.ok)) throw new Rollback();
    })();
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  const refused = results.filter((r) => !r.ok).length;
  const applied = !req.dry_run && !refused;
  if (applied) {
    audit(ctx, { actor_id: actor.id, action: 'personnel_bulk', entity: 'unit', entity_id: viewUnitId, unit_id: viewUnitId, detail: `${req.action} for ${results.length} Marine${results.length === 1 ? '' : 's'}; batch ${batchId}${req.reason ? `; ${req.reason}` : ''}`, ip });
    for (const id of moved) notify(ctx, id, { kind: 'unit', title: 'Moved to a new team', message: `${actor.first_name} ${actor.last_name} moved you to ${getUnit(ctx, value!)?.name}. Sign in again to see it.`, actionUrl: '/team', actorId: actor.id, orgId: orgOfUnit(ctx, value), dedupeKey: `move:${value}:${id}:${batchId}` });
  }
  return { batch_id: applied ? batchId : null, applied, dry_run: Boolean(req.dry_run), results, refused };
}
