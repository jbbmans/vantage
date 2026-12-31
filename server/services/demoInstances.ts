import { randomBytes } from 'node:crypto';
import type { AppContext, SessionUser } from '../context.ts';
import { audit } from './audit.ts';
import { passphrase } from './accountImport.ts';
import { insertDemoPeople, seedDemoSection } from './demo.ts';
import { notify } from './notifications.ts';
import { addMember, ownerRoleId, removeMember } from './org.ts';
import { createOrganization, getOrg, setOrgStatus } from './organizations.ts';
import { invalidateUserSessions } from '../auth/sessions.ts';
import { zonedDateOf, zonedDay, zonedDayBounds } from '../lib/clock.ts';
import { hashPassword } from '../lib/crypto.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { newId, now } from '../lib/ids.ts';
import { lastDayOf, zoneOf } from '../lib/zone.ts';
import { AUDIT_ACTION_FAMILIES } from '../../shared/auditCatalog.ts';
import { isPlainEmail } from '../../shared/emailAddress.ts';
import {
  DEMO_DEFAULT_DAYS, DEMO_MAX_DAYS, DEMO_MAX_PEOPLE, type DemoAccess, type DemoActivity, type DemoInstance, type DemoInstances, type DemoPeopleAdded, type DemoPerson,
  type DemoPersonInput,
} from '../../shared/demoInstances.ts';

/**
 * Demonstration instances (ADR-0076). A Vantage Administrator makes a Unit Instance of invented people, work and records,
 * and adds ordinary accounts to it, each until a date: a new account with a temporary password shown once, or an
 * account the person already has. The instance is walled off from every other as any Unit Instance is; its invented
 * people never sign in; the people added see it and nothing else through it. Access ends on its date (the expiry sweep)
 * or when the administrator ends it. A fresh copy starts the instance again from its invented data with the same people
 * and archives the old one, so nothing is deleted and every trail stays whole.
 *
 * The rule that keeps a role that reads records from an account its granter made, until that account has signed in as
 * its own (ADR-0013), does not hold here: what the role reads is invented, and the instance holds nothing else.
 */

export const DEMO_DEFAULT_NAME = 'G-8 Budget Execution (demonstration)';
const DAY = 86_400_000;

interface PersonRow {
  user_id: string; first_name: string; last_name: string; username: string; email: string | null; role: 'owner' | 'admin' | null; leads: number;
  until: string | null; added_at: string; added_by: string | null; last_sign_in: string | null;
}

const accessOf = (role: string | null, leads: number): DemoAccess => (role === 'owner' ? (leads ? 'manager_and_leader' : 'manager') : leads ? 'leader' : 'member');
const rootOf = (ctx: AppContext, orgId: string) => getOrg(ctx, orgId)?.root_unit_id ?? orgId;

/** Whether this Unit Instance is a demonstration instance no fresh copy has taken the place of. */
export function isLiveDemoInstance(ctx: AppContext, orgId: string): boolean {
  return Boolean(ctx.db.prepare('SELECT 1 FROM demo_instances WHERE org_id = ? AND replaced_by IS NULL').get(orgId));
}

function liveInstance(ctx: AppContext, orgId: string) {
  const org = isLiveDemoInstance(ctx, orgId) ? getOrg(ctx, orgId) : undefined;
  if (!org || org.status !== 'active') throw notFound('No such demonstration instance.');
  return org;
}

function peopleOf(ctx: AppContext, orgId: string): DemoPerson[] {
  const signIns = AUDIT_ACTION_FAMILIES.sign_in;
  const rows = ctx.db.prepare(`SELECT p.user_id, u.first_name, u.last_name, u.username, u.email, p.role, p.leads, p.until, p.added_at,
        NULLIF(TRIM(a.first_name || ' ' || a.last_name), '') AS added_by,
        (SELECT MAX(l.at) FROM audit_log l WHERE l.actor_id = p.user_id AND l.action IN (${signIns.map(() => '?').join(',')}) AND l.at >= p.added_at) AS last_sign_in
      FROM demo_people p JOIN users u ON u.id = p.user_id LEFT JOIN users a ON a.id = p.added_by
      WHERE p.org_id = ? AND p.kind = 'added' AND p.ended_at IS NULL ORDER BY p.added_at, u.last_name`)
    .all(...signIns, orgId) as PersonRow[];
  return rows.map((r) => ({
    userId: r.user_id, name: `${r.first_name} ${r.last_name}`.trim() || r.username, username: r.username, email: r.email, access: accessOf(r.role, r.leads),
    until: r.until, addedAt: r.added_at, addedBy: r.added_by, lastSignIn: r.last_sign_in,
  }));
}

function viewOf(ctx: AppContext, orgId: string): DemoInstance {
  const row = ctx.db.prepare(`SELECT d.org_id, o.name, d.created_at, NULLIF(TRIM(u.first_name || ' ' || u.last_name), '') AS created_by,
        (SELECT COUNT(*) FROM demo_people p WHERE p.org_id = d.org_id AND p.kind = 'invented') AS invented
      FROM demo_instances d JOIN organizations o ON o.id = d.org_id LEFT JOIN users u ON u.id = d.created_by WHERE d.org_id = ?`)
    .get(orgId) as { org_id: string; name: string; created_at: string; created_by: string | null; invented: number };
  return { orgId: row.org_id, name: row.name, createdAt: row.created_at, createdBy: row.created_by, people: peopleOf(ctx, orgId), invented: row.invented };
}

/** The demonstration instances in use, newest first. */
export function listDemoInstances(ctx: AppContext): DemoInstances {
  const ids = ctx.db.prepare(`SELECT d.org_id FROM demo_instances d JOIN organizations o ON o.id = d.org_id
      WHERE d.replaced_by IS NULL AND o.status = 'active' ORDER BY d.created_at DESC`).all() as Array<{ org_id: string }>;
  return { instances: ids.map((r) => viewOf(ctx, r.org_id)) };
}

/** A new demonstration instance with its invented people and data. Runs inside the caller's transaction when there is one. */
function makeInstance(ctx: AppContext, actor: SessionUser, name: string, ip?: string): string {
  const code = `DEMO-${randomBytes(3).toString('hex').toUpperCase()}`;
  let orgId = '';
  ctx.db.transaction(() => {
    orgId = createOrganization(ctx, actor, { name, code, owner_user_id: null }, ip).id;
    const at = now();
    ctx.db.prepare('INSERT INTO demo_instances (org_id, created_by, created_at) VALUES (?, ?, ?)').run(orgId, actor.id, at);
    const ids = insertDemoPeople(ctx, `invented-${code.slice(5).toLowerCase()}`, null);
    seedDemoSection(ctx, rootOf(ctx, orgId), ids);
    const invented = ctx.db.prepare("INSERT INTO demo_people (org_id, user_id, kind, added_at) VALUES (?, ?, 'invented', ?)");
    for (const id of Object.values(ids)) invented.run(orgId, id, at);
    audit(ctx, { actor_id: actor.id, action: 'demo_instance_created', category: 'enterprise', entity: 'organization', entity_id: orgId, org_id: orgId, detail: `${name}; ${Object.keys(ids).length} invented people`, ip });
  })();
  return orgId;
}

export function createDemoInstance(ctx: AppContext, actor: SessionUser, input: { name?: string | null }, ip?: string): DemoInstance {
  const name = (input.name ?? '').trim() || DEMO_DEFAULT_NAME;
  if (name.length > 120) throw badRequest('A name under 120 characters.', { fieldErrors: { name: '120 characters at most.' } });
  return viewOf(ctx, makeInstance(ctx, actor, name, ip));
}

const USERNAME_SAFE = /[^a-z0-9._-]+/g;

/** A username for a new account: the email's name before the @, made unique with a number when taken. */
function usernameFor(ctx: AppContext, email: string, first: string, last: string): string {
  const base = (email.split('@')[0] || `${first}.${last}`).toLowerCase().replace(USERNAME_SAFE, '.').replace(/^[._-]+|[._-]+$/g, '').slice(0, 32) || 'demo.user';
  const padded = base.length >= 3 ? base : `${base}.demo`;
  let name = padded;
  for (let n = 2; ctx.db.prepare('SELECT 1 FROM users WHERE username = ?').get(name); n += 1) name = `${padded}${n}`.slice(0, 40);
  return name;
}

const rankFor = (ctx: AppContext, value?: string | null) => {
  const v = (value ?? '').trim();
  if (!v) return null;
  const row = ctx.db.prepare('SELECT id FROM ranks WHERE lower(id) = lower(?) OR lower(abbr) = lower(?) LIMIT 1').get(v, v) as { id: string } | undefined;
  if (!row) throw badRequest(`“${v}” is not a rank Vantage knows.`, { fieldErrors: { rank: 'Not a rank.' } });
  return row.id;
};


/**
 * Adds people to a demonstration instance: an account each, made now with a temporary password unless one already has
 * that email, a membership of its top unit, and the access chosen until the date given.
 */
export async function addDemoPeople(ctx: AppContext, actor: SessionUser, orgId: string, input: { people: DemoPersonInput[]; access: DemoAccess; days?: number | null }, ip?: string): Promise<DemoPeopleAdded> {
  liveInstance(ctx, orgId);
  const people = input.people.map((p) => ({ rank: p.rank ?? null, first: p.first_name.trim(), last: p.last_name.trim(), email: p.email.trim().toLowerCase() }));
  if (!people.length) throw badRequest('Add at least one person.');
  if (people.length > DEMO_MAX_PEOPLE) throw badRequest(`At most ${DEMO_MAX_PEOPLE} people at once.`);
  const days = input.days ?? DEMO_DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > DEMO_MAX_DAYS) throw badRequest(`Access lasts 1 to ${DEMO_MAX_DAYS} days.`, { fieldErrors: { days: `1 to ${DEMO_MAX_DAYS} days.` } });
  const seen = new Set<string>();
  for (const p of people) {
    if (!p.first || !p.last || p.first.length > 60 || p.last.length > 60) throw badRequest('Each person needs a first and a last name.', { fieldErrors: { name: 'Required.' } });
    // The rule every address field reads (shared/emailAddress.ts), so an account is never made under an address the
    // mailer then refuses: one with a comma or a full stop after it, in angle brackets, quoted.
    if (!isPlainEmail(p.email) || p.email.length > 254) throw badRequest(`“${p.email || 'A blank email'}” is not an email address.`, { fieldErrors: { email: 'An email address.' } });
    if (seen.has(p.email)) throw badRequest(`${p.email} is listed twice.`, { fieldErrors: { email: 'Listed twice.' } });
    seen.add(p.email);
  }
  const ranks = people.map((p) => rankFor(ctx, p.rank));
  const existing = people.map((p) => ctx.db.prepare('SELECT id, active, username, timezone FROM users WHERE lower(email) = ?').get(p.email) as { id: string; active: number; username: string; timezone: string | null } | undefined);
  for (const [i, e] of existing.entries()) if (e && !e.active) throw conflict(`The account for ${people[i].email} is deactivated. Reactivate it under Accounts first.`, 'account_inactive');
  // Passwords for the accounts to make, hashed before anything is written: hashing takes a moment each.
  const passwords = people.map((_, i) => (existing[i] ? null : passphrase()));
  const hashes = await Promise.all(passwords.map((p) => (p ? hashPassword(p) : Promise.resolve(null))));

  const org = liveInstance(ctx, orgId);
  const root = rootOf(ctx, orgId);
  const role = input.access === 'manager_and_leader' || input.access === 'manager' ? 'owner' : null;
  const leads = input.access === 'manager_and_leader' || input.access === 'leader';
  const at = now();
  const until = new Date(Date.now() + days * DAY).toISOString();
  const added: DemoPeopleAdded['added'] = [];
  ctx.db.transaction(() => {
    for (const [i, p] of people.entries()) {
      const had = existing[i];
      // Someone may have made an account with this email while the passwords were hashed.
      if (!had && ctx.db.prepare('SELECT 1 FROM users WHERE lower(email) = ?').get(p.email)) throw conflict(`An account for ${p.email} was made meanwhile. Add the people again.`, 'account_changed');
      let userId = had?.id ?? '';
      let username = had?.username ?? '';
      if (!had) {
        userId = newId();
        username = usernameFor(ctx, p.email, p.first, p.last);
        ctx.db.prepare(`INSERT INTO users (id, username, email, password_hash, first_name, last_name, rank_id, must_change_password, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(userId, username, p.email, hashes[i], p.first, p.last, ranks[i], at, at);
      }
      addMember(ctx, userId, root, { invitedBy: actor.id, primary: true, reason: 'demo' });
      // Whatever this form gave them before goes first, so someone added again with less holds less. A role given inside
      // the demonstration by someone else is not this form's to take.
      ctx.db.prepare("DELETE FROM org_roles WHERE org_id = ? AND user_id = ? AND role = 'owner'").run(orgId, userId);
      ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ? AND role_id = ? AND unit_id = ?').run(userId, ownerRoleId(root), root);
      if (role) {
        ctx.db.prepare('INSERT INTO org_roles (org_id, user_id, role, granted_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(orgId, userId, role, actor.id, until, at);
      }
      if (leads) {
        ctx.db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(userId, ownerRoleId(root), root, actor.id, until, at);
      }
      // Added again while their access still runs, they keep the day they were first added: the sign-ins they made with
      // access since then still count on their days. Access that had ended starts anew from today.
      const running = ctx.db.prepare("SELECT added_at FROM demo_people WHERE org_id = ? AND user_id = ? AND kind = 'added' AND ended_at IS NULL").get(orgId, userId) as { added_at: string } | undefined;
      ctx.db.prepare('DELETE FROM demo_people WHERE org_id = ? AND user_id = ?').run(orgId, userId);
      ctx.db.prepare("INSERT INTO demo_people (org_id, user_id, kind, role, leads, added_by, added_at, until) VALUES (?, ?, 'added', ?, ?, ?, ?, ?)")
        .run(orgId, userId, role, leads ? 1 : 0, actor.id, running?.added_at ?? at, until);
      audit(ctx, {
        actor_id: actor.id, action: 'demo_person_added', category: 'enterprise', entity: 'user', entity_id: userId, subject_id: userId, org_id: orgId,
        detail: `${had ? 'existing account' : 'new account'} ${username}; ${input.access} until ${lastDayOf(ctx, actor, until)}`, ip,
      });
      added.push({ userId, name: `${p.first} ${p.last}`, username, existed: Boolean(had), password: passwords[i] });
    }
  })();
  // An account that was already signed in picks the new access up when it signs in again.
  for (const had of existing) {
    if (!had) continue;
    invalidateUserSessions(ctx, had.id);
    notify(ctx, had.id, { kind: 'unit', title: `You were added to ${org.name}`, message: `A demonstration of Vantage with invented people and work, until ${zonedDateOf(zoneOf(ctx, had), until)}. Sign in again to open it.`, actionUrl: '/', orgId });
  }
  return { added, instance: viewOf(ctx, orgId) };
}

function endAccess(ctx: AppContext, orgId: string, userId: string, actorId: string | null) {
  // Every unit of the demonstration, archived ones too: whoever made a team in it, or was moved into one, is in more than
  // the top unit they were added to.
  const units = ctx.db.prepare('SELECT um.unit_id FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE u.org_id = ? AND um.user_id = ?').all(orgId, userId) as Array<{ unit_id: string }>;
  for (const u of units) removeMember(ctx, userId, u.unit_id, actorId, 'removed_from_instance');
  // Whatever role the instance still holds for them goes with the membership.
  ctx.db.prepare('DELETE FROM org_roles WHERE org_id = ? AND user_id = ?').run(orgId, userId);
  // Access that had ended before keeps the day it ended.
  ctx.db.prepare('UPDATE demo_people SET ended_at = COALESCE(ended_at, ?) WHERE org_id = ? AND user_id = ?').run(now(), orgId, userId);
  invalidateUserSessions(ctx, userId);
}

/** Ends one person's access to a demonstration instance now. Their account stays theirs. */
export function endDemoAccess(ctx: AppContext, actor: SessionUser, orgId: string, userId: string, ip?: string): DemoInstance {
  const org = liveInstance(ctx, orgId);
  const row = ctx.db.prepare("SELECT 1 FROM demo_people WHERE org_id = ? AND user_id = ? AND kind = 'added' AND ended_at IS NULL").get(orgId, userId);
  if (!row) throw notFound('They are not in this demonstration instance.');
  ctx.db.transaction(() => {
    endAccess(ctx, orgId, userId, actor.id);
    audit(ctx, { actor_id: actor.id, action: 'demo_access_ended', category: 'enterprise', entity: 'user', entity_id: userId, subject_id: userId, org_id: orgId, ip });
  })();
  // The page that ends it says they are told when they next sign in.
  notify(ctx, userId, { kind: 'unit', title: `Your access to ${org.name} ended`, message: 'A Vantage Administrator ended it. Your account stays yours.', actionUrl: '/', actorId: actor.id, orgId });
  return viewOf(ctx, orgId);
}

/**
 * Whether this person's access to this demonstration ends on its date in the sweep at `at`, with the one notice
 * endExpiredDemoAccess writes for it: the roles the form gave them until that date end in the same sweep, and are not told
 * one by one beside it.
 */
export function demoAccessEndsNow(ctx: AppContext, orgId: string | null, userId: string, at: string): boolean {
  return Boolean(orgId && ctx.db.prepare("SELECT 1 FROM demo_people WHERE org_id = ? AND user_id = ? AND kind = 'added' AND ended_at IS NULL AND until IS NOT NULL AND until <= ?").get(orgId, userId, at));
}

/**
 * Ends the access whose date has come: run by the expiry sweep. Someone whose access ended while a team of the
 * demonstration still held them is finished here too; a membership begun since then was given to them anew, and stays.
 */
export function endExpiredDemoAccess(ctx: AppContext, at = now()): number {
  const due = ctx.db.prepare(`SELECT p.org_id, p.user_id, p.ended_at, p.until FROM demo_people p WHERE p.kind = 'added' AND (
        (p.ended_at IS NULL AND p.until IS NOT NULL AND p.until <= ?)
        OR EXISTS (SELECT 1 FROM unit_members um JOIN units u ON u.id = um.unit_id WHERE um.user_id = p.user_id AND u.org_id = p.org_id AND um.joined_at <= p.ended_at))`)
    .all(at) as Array<{ org_id: string; user_id: string; ended_at: string | null; until: string | null }>;
  for (const d of due) {
    ctx.db.transaction(() => {
      endAccess(ctx, d.org_id, d.user_id, null);
      audit(ctx, { actor_id: null, action: 'demo_access_expired', category: 'enterprise', entity: 'user', entity_id: d.user_id, subject_id: d.user_id, org_id: d.org_id });
    })();
    // Access whose date came tells its person once, with the day they were given on being added. Someone only finished
    // here was told when their access ended.
    if (d.ended_at || !d.until) continue;
    const person = ctx.db.prepare('SELECT timezone FROM users WHERE id = ?').get(d.user_id) as { timezone: string | null } | undefined;
    notify(ctx, d.user_id, { kind: 'unit', title: `Your access to ${getOrg(ctx, d.org_id)?.name ?? 'the demonstration'} ended`, message: `It was given until ${zonedDateOf(zoneOf(ctx, person), d.until)}. Your account stays yours.`, actionUrl: '/', orgId: d.org_id });
  }
  return due.length;
}

/**
 * Starts the demonstration again from its invented data: a new instance with the same name and the same people, each
 * with the access and the date they had, and the old instance archived with everything done in it. All or nothing.
 */
export function freshDemoCopy(ctx: AppContext, actor: SessionUser, orgId: string, ip?: string): DemoInstance {
  const old = liveInstance(ctx, orgId);
  const people = ctx.db.prepare("SELECT user_id, role, leads, until FROM demo_people WHERE org_id = ? AND kind = 'added' AND ended_at IS NULL")
    .all(orgId) as Array<{ user_id: string; role: 'owner' | null; leads: number; until: string | null }>;
  let fresh = '';
  ctx.db.transaction(() => {
    fresh = makeInstance(ctx, actor, old.name, ip);
    const root = rootOf(ctx, fresh);
    const at = now();
    for (const p of people) {
      endAccess(ctx, orgId, p.user_id, actor.id);
      addMember(ctx, p.user_id, root, { invitedBy: actor.id, primary: true, reason: 'demo' });
      if (p.role) ctx.db.prepare('INSERT INTO org_roles (org_id, user_id, role, granted_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(fresh, p.user_id, p.role, actor.id, p.until, at);
      if (p.leads) ctx.db.prepare('INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(p.user_id, ownerRoleId(root), root, actor.id, p.until, at);
      ctx.db.prepare("INSERT INTO demo_people (org_id, user_id, kind, role, leads, added_by, added_at, until) VALUES (?, ?, 'added', ?, ?, ?, ?, ?)")
        .run(fresh, p.user_id, p.role, p.leads, actor.id, at, p.until);
    }
    ctx.db.prepare('UPDATE demo_instances SET replaced_by = ?, replaced_at = ? WHERE org_id = ?').run(fresh, at, orgId);
    audit(ctx, { actor_id: actor.id, action: 'demo_instance_refreshed', category: 'enterprise', entity: 'organization', entity_id: orgId, org_id: orgId, detail: `fresh copy ${fresh}; ${people.length} people moved`, ip });
    setOrgStatus(ctx, actor, orgId, 'archived', `A fresh copy of the demonstration took its place (${fresh}).`, ip);
  })();
  return viewOf(ctx, fresh);
}

/**
 * What has happened in a demonstration instance over the last 14 days, as counts: nothing anyone wrote. A day is the
 * deployment's calendar day, as in the consoles' other day-by-day counts (ADR-0054), so an evening's work is not shown
 * under the next day's date. A person's sign-ins count from when they were added until their access ended, as the
 * People list reads their last one: an account that was there before keeps its earlier sign-ins to itself.
 */
export function demoActivity(ctx: AppContext, orgId: string): DemoActivity {
  liveInstance(ctx, orgId);
  const signIns = AUDIT_ACTION_FAMILIES.sign_in;
  const actionsIn = ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE org_id = ? AND at >= ? AND at <= ?');
  const signInsIn = ctx.db.prepare(`SELECT COUNT(*) AS n FROM audit_log l
      JOIN demo_people p ON p.user_id = l.actor_id AND p.org_id = ? AND p.kind = 'added'
     WHERE l.at >= ? AND l.at <= ? AND l.action IN (${signIns.map(() => '?').join(',')})
       AND l.at >= p.added_at AND (p.ended_at IS NULL OR l.at <= p.ended_at)`);
  const days: DemoActivity['days'] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const day = zonedDay(ctx.config.timezone, -i);
    const [from, to] = zonedDayBounds(ctx.config.timezone, day, day);
    days.push({
      day,
      actions: (actionsIn.get(orgId, from, to) as { n: number }).n,
      signIns: (signInsIn.get(orgId, from, to, ...signIns) as { n: number }).n,
    });
  }
  return { orgId, days };
}
