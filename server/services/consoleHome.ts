import type { AppContext, SessionUser } from '../context.ts';
import { orgCan, seatedOrgRole, type Scope } from '../authz/scope.ts';
import type { PlatformPermission } from '../../shared/permissions.ts';
import { listedUpgrades } from '../db/upgrades.ts';
import { instanceOperations } from './instanceOperations.ts';
import { PENDING_TTL_MS } from './access.ts';
import type { HealthStatus } from './operations.ts';
import { ACTIVE_NOW_MINUTES, ROLE_ENDING_DAYS, type FileCount, type InstanceTile, type WaitingItem } from '../../shared/consoleHome.ts';

/**
 * The console homes' reads (ADR-0052): each Unit Instance as a tile, and what waits on the person reading. Counts and
 * dates only, grouped once for every Unit Instance. Nothing here reads a record, a file's bytes or name, a message, or
 * anything a person wrote (ADR-0010): files are counted by the sizes recorded beside them.
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const RANK: Record<HealthStatus, number> = { fail: 0, warn: 1, info: 2, ok: 3 };

type Counted = { org_id: string; files: number; bytes: number | null };
const byOrg = <T extends { org_id: string }>(rows: T[]) => new Map(rows.map((r) => [r.org_id, r]));
const files = (row: Counted | undefined): FileCount => ({ files: row?.files ?? 0, bytes: row?.bytes ?? 0 });

/** Every Unit Instance's tile, or one's. `service` is the service's health status, read once by the caller. */
export function instanceTiles(ctx: AppContext, { at = Date.now(), service, orgId }: { at?: number; service: HealthStatus; orgId?: string }): InstanceTile[] {
  const operations = instanceOperations(ctx, { at, service, orgId });
  if (!operations.length) return [];
  const { db } = ctx;
  const atIso = new Date(at).toISOString();
  const weekAgo = new Date(at - 7 * 86_400_000).toISOString();
  const activeSince = new Date(at - ACTIVE_NOW_MINUTES * 60_000).toISOString();
  const only = orgId ?? null;

  // Members as orgCounts counts them: active accounts in any unit of the Unit Instance, each once.
  const users = byOrg(db.prepare(`WITH m AS (SELECT DISTINCT un.org_id, um.user_id FROM unit_members um JOIN units un ON un.id = um.unit_id
                                              WHERE un.org_id IS NOT NULL AND (? IS NULL OR un.org_id = ?))
      SELECT m.org_id, COUNT(*) AS members,
             COALESCE(SUM(u.last_login_at >= ?), 0) AS signed_in,
             COALESCE(SUM(u.locked_until IS NOT NULL AND u.locked_until > ?), 0) AS locked,
             COALESCE(SUM(EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id AND s.last_used_at >= ? AND s.expires_at > ? AND s.absolute_expires_at > ?)), 0) AS active_now
        FROM m JOIN users u ON u.id = m.user_id WHERE u.active = 1 GROUP BY m.org_id`)
    .all(only, only, weekAgo, atIso, activeSince, atIso, atIso) as Array<{ org_id: string; members: number; signed_in: number; locked: number; active_now: number }>);
  const leads = byOrg(db.prepare(`SELECT r.org_id, COUNT(DISTINCT r.user_id) AS n FROM org_roles r JOIN users u ON u.id = r.user_id
      WHERE r.role = 'owner' AND u.active = 1 AND (r.expires_at IS NULL OR r.expires_at > ?) AND ${seatedOrgRole('r')} AND (? IS NULL OR r.org_id = ?)
      GROUP BY r.org_id`).all(atIso, only, only) as Array<{ org_id: string; n: number }>);

  // Sizes only, never a file's bytes or name. A file removed from its entry still takes room until it is destroyed; a
  // source file whose bytes were released counts for nothing.
  const evidence = byOrg(db.prepare(`SELECT un.org_id, COUNT(*) AS files, SUM(a.size_bytes) AS bytes FROM attachments a JOIN units un ON un.id = a.unit_id
      WHERE un.org_id IS NOT NULL AND (? IS NULL OR un.org_id = ?) GROUP BY un.org_id`).all(only, only) as Counted[]);
  const sources = byOrg(db.prepare(`SELECT un.org_id, COUNT(*) AS files, SUM(f.byte_size) AS bytes FROM source_files f JOIN units un ON un.id = f.unit_id
      WHERE f.byte_size > 0 AND un.org_id IS NOT NULL AND (? IS NULL OR un.org_id = ?) GROUP BY un.org_id`).all(only, only) as Counted[]);
  const messages = byOrg(db.prepare(`SELECT org_id, COUNT(*) AS files, SUM(size_bytes) AS bytes FROM team_message_files
      WHERE (? IS NULL OR org_id = ?) GROUP BY org_id`).all(only, only) as Counted[]);

  // The newest feed load and the newest applied disposition run of each.
  // When, never the source label a Unit Manager typed for the load.
  const feed = byOrg(db.prepare(`SELECT org_id, MAX(at) AS at FROM personnel_sync_runs
      WHERE dry_run = 0 AND org_id IS NOT NULL AND (? IS NULL OR org_id = ?) GROUP BY org_id`).all(only, only) as Array<{ org_id: string; at: string }>);
  const disposition = byOrg(db.prepare(`SELECT org_id, MAX(at) AS at FROM disposition_runs
      WHERE dry_run = 0 AND org_id IS NOT NULL AND (? IS NULL OR org_id = ?) GROUP BY org_id`).all(only, only) as Array<{ org_id: string; at: string }>);

  return operations.map((o): InstanceTile => {
    const u = users.get(o.id);
    const e = files(evidence.get(o.id)); const s = files(sources.get(o.id)); const m = files(messages.get(o.id));
    const checks = [...o.health.checks].sort((a, b) => RANK[a.status] - RANK[b.status]);
    const f = feed.get(o.id);
    return {
      id: o.id, name: o.name, short_name: o.short_name, status: o.status,
      health: {
        status: o.health.status,
        alerts: checks.filter((c) => c.status === 'fail' || c.status === 'warn'),
        notes: checks.filter((c) => c.status === 'info'),
      },
      users: { members: u?.members ?? 0, activeNow: u?.active_now ?? 0, signedIn7d: u?.signed_in ?? 0, locked: u?.locked ?? 0 },
      leads: leads.get(o.id)?.n ?? 0,
      storage: { files: e.files + s.files + m.files, bytes: e.bytes + s.bytes + m.bytes, evidence: e, sources: s, messages: m },
      jobs: {
        feed: f ? { at: f.at } : null,
        disposition: disposition.get(o.id) ? { at: disposition.get(o.id)!.at } : null,
        backup: { state: o.backup.state, at: o.backup.last?.at ?? null, ageHours: o.backup.last?.ageHours ?? null },
      },
    };
  });
}

/** What waits on a Unit Instance role holder in this Unit Instance, from the permissions they hold in it. */
export function instanceWaiting(ctx: AppContext, reader: Pick<SessionUser, 'id'>, scope: Scope, orgId: string, tile: InstanceTile, at = Date.now()): WaitingItem[] {
  const { db } = ctx;
  const can = (p: Parameters<typeof orgCan>[1]) => orgCan(scope, p, orgId);
  const atIso = new Date(at).toISOString();
  const one = (sql: string, ...params: unknown[]) => (db.prepare(sql).get(...params) as { n: number }).n;
  const items: WaitingItem[] = [];

  if (can('org.access')) {
    // Those this reader may answer: never their own request (decideAccess refuses it), never one that has lapsed.
    const asked = one("SELECT COUNT(*) AS n FROM access_grants WHERE org_id = ? AND status = 'pending' AND staff_user_id <> ? AND requested_at > ?",
      orgId, reader.id, new Date(at - PENDING_TTL_MS).toISOString());
    if (asked) items.push({ id: 'access_asked', tone: 'warn', count: asked, title: asked === 1 ? 'Vantage support asks to look' : `${asked} requests from Vantage support to look`, detail: 'Read-only and for a set time, once you approve. Approve or deny under Vantage access.', section: 'access' });
  }
  if (can('org.access') || can('org.audit')) {
    const open = db.prepare("SELECT COUNT(*) AS n, MIN(expires_at) AS until FROM access_grants WHERE org_id = ? AND status = 'active' AND expires_at > ?").get(orgId, atIso) as { n: number; until: string | null };
    if (open.n) items.push({ id: 'access_open', tone: 'info', count: open.n, title: 'Vantage support is looking now', detail: 'Read-only, and it ends on its own.', until: open.until ?? undefined, section: 'access' });
  }
  if (can('org.owners') && tile.leads < 2) {
    items.push({ id: 'leads', tone: 'warn', count: tile.leads, title: tile.leads ? 'Only one Lead Unit Manager' : 'No Lead Unit Manager', detail: 'A second one covers leave and moves. Name one under People.', section: 'people' });
  }
  if (can('org.units')) {
    const unled = one('SELECT COUNT(*) AS n FROM units WHERE org_id = ? AND parent_id IS NULL AND active = 1 AND owner_user_id IS NULL', orgId);
    if (unled) items.push({ id: 'unled', tone: 'warn', count: unled, title: unled === 1 ? 'The top unit has no leader' : `${unled} top units have no leader`, detail: 'Name a leader under Units and teams.', section: 'units' });
  }
  if (can('org.members') && tile.users.locked) {
    items.push({ id: 'locked', tone: 'warn', count: tile.users.locked, title: `${plural(tile.users.locked, 'account')} locked`, detail: 'Locked after failed sign-ins. Unlock one under People once you know it was them.', section: 'people' });
  }
  // CAC sign-in finds an account by its EDIPI alone, so an account made by invitation or registration needs one linked,
  // from People, which shows to those who manage members.
  if (can('org.personnel') && can('org.members')) {
    const noCard = one('SELECT COUNT(*) AS n FROM users WHERE active = 1 AND edipi IS NULL AND id IN (SELECT um.user_id FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE un.org_id = ?)', orgId);
    if (noCard) items.push({ id: 'no_edipi', tone: 'info', count: noCard, title: `${plural(noCard, 'member')} with no EDIPI`, detail: 'CAC sign-in finds an account by its EDIPI, so they cannot use a card yet. Link one from People.', section: 'people' });
  }
  if (can('org.personnel') && !tile.jobs.feed && tile.users.members) {
    items.push({ id: 'feed_never', tone: 'info', count: null, title: 'The personnel feed was never loaded', detail: 'The roster extract keeps names, ranks and EAS dates current. Load it under Personnel feed.', section: 'personnel' });
  }
  const until = scope.orgs[orgId]?.expiresAt;
  if (until && Date.parse(until) - at < ROLE_ENDING_DAYS * 86_400_000) {
    const several = (scope.orgs[orgId]?.roles.length ?? 0) > 1;
    items.push({ id: 'role_ending', tone: 'info', count: null, title: several ? 'One of your Unit Instance roles ends soon' : 'Your Unit Instance role ends soon', detail: 'A Lead Unit Manager can give it again before it ends.', until });
  }
  return items;
}

/** What waits on a member of Vantage staff, from the platform permissions they hold. */
export function platformWaiting(ctx: AppContext, user: Pick<SessionUser, 'id' | 'platformPermissions'>, tiles: InstanceTile[], at = Date.now()): WaitingItem[] {
  const { db } = ctx;
  const can = (p: PlatformPermission) => user.platformPermissions.includes(p);
  const atIso = new Date(at).toISOString();
  const items: WaitingItem[] = [];

  if (can('platform.accounts')) {
    // Those this person may answer: never one they asked for or one about their own account, and one about a member of
    // Vantage staff only with Vantage staff as well (credentialApprovals.ts approversFor).
    const asked = (db.prepare(`SELECT COUNT(*) AS n FROM credential_approvals a WHERE a.status = 'pending' AND a.expires_at > ?
        AND a.requested_by <> ? AND a.target_user_id <> ?
        AND (? OR NOT EXISTS (SELECT 1 FROM platform_roles p WHERE p.user_id = a.target_user_id))`).get(atIso, user.id, user.id, can('platform.staff') ? 1 : 0) as { n: number }).n;
    if (asked) items.push({ id: 'approvals', tone: 'warn', count: asked, title: asked === 1 ? 'A credential change waits for a second staff member' : `${asked} credential changes wait for a second staff member`, detail: 'Approve or deny each under Accounts.', section: 'accounts' });
  }
  if (can('platform.settings')) {
    // A change to a security-relevant limit another Vantage Administrator asked for (ADR-0053). Never their own.
    const limits = (db.prepare("SELECT COUNT(*) AS n FROM limit_approvals WHERE status = 'pending' AND expires_at > ? AND requested_by <> ?").get(atIso, user.id) as { n: number }).n;
    if (limits) items.push({ id: 'limit_approvals', tone: 'warn', count: limits, title: limits === 1 ? 'A limit change waits for a second Vantage Administrator' : `${limits} limit changes wait for a second Vantage Administrator`, detail: 'Approve or deny each under Limits.', section: 'limits' });
  }
  if (can('platform.support')) {
    // Never one the reader raised themselves, which waits on someone else; one raised without signing in counts.
    const open = (db.prepare(`SELECT COUNT(*) AS n FROM support_tickets WHERE state IN ('open', 'in_progress') AND unit_id IS NULL AND deleted_at IS NULL
        AND (requester_id IS NULL OR requester_id <> ?)`).get(user.id) as { n: number }).n;
    if (open) items.push({ id: 'support', tone: 'warn', count: open, title: `${plural(open, 'support request')} open`, detail: 'In the support queue, in the app.', app: '/support' });
  }
  if (can('platform.maintenance')) {
    // Only those Instance operations lists, where each is marked reviewed.
    const review = listedUpgrades(db).filter((u) => u.status !== 'verified' && !u.reviewed).length;
    if (review) items.push({ id: 'upgrades', tone: 'warn', count: review, title: `${plural(review, 'upgrade')} to review`, detail: 'Failed, or left fewer rows. Mark each reviewed under Instance operations.', section: 'instances' });
  }
  if (can('platform.orgs') || can('platform.managers')) {
    const leaderless = tiles.filter((t) => t.status === 'active' && t.leads === 0).length;
    if (leaderless) items.push({ id: 'leaderless', tone: 'warn', count: leaderless, title: `${plural(leaderless, 'Unit Instance')} with no Lead Unit Manager`, detail: 'Name one under Unit Instances.', section: 'orgs' });
  }
  if (can('platform.access')) {
    const mine = db.prepare(`SELECT SUM(status = 'pending') AS pending, SUM(status = 'active' AND expires_at > ?) AS open, MIN(CASE WHEN status = 'active' AND expires_at > ? THEN expires_at END) AS until
        FROM access_grants WHERE staff_user_id = ?`).get(atIso, atIso, user.id) as { pending: number | null; open: number | null; until: string | null };
    if (mine.pending) items.push({ id: 'access_asked', tone: 'info', count: mine.pending, title: mine.pending === 1 ? 'Your access request waits on a Unit Instance' : `${mine.pending} of your access requests wait on Unit Instances`, detail: 'Its Lead Unit Managers decide.', section: 'access' });
    if (mine.open) items.push({ id: 'access_open', tone: 'info', count: mine.open, title: mine.open === 1 ? 'You hold Vantage access now' : `You hold Vantage access to ${mine.open} Unit Instances now`, detail: 'Read-only, and it ends on its own.', until: mine.until ?? undefined, section: 'access' });
  }
  return items;
}

