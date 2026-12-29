import type { AppContext, SessionUser } from '../context.ts';
import { now } from '../lib/ids.ts';
import { audit } from './audit.ts';
import { notifyOrg } from './notifications.ts';
import type { AccessGrant } from '../../shared/api/orgs.ts';

/**
 * How an ending of Vantage access is recorded and told (ADR-0006). It is apart from access.ts because a suspended Unit
 * Instance ends access too, and access.ts reads organizations.ts.
 */

type Grant = Pick<AccessGrant, 'id' | 'org_id' | 'staff_user_id'>;

/** Audit an access event twice: once in the organization's trail, once in the platform's. */
export function recordAccess(ctx: AppContext, actorId: string | null, g: Grant, action: string, detail: string | null, ip?: string) {
  audit(ctx, { actor_id: actorId, action, entity: 'access_grant', entity_id: g.id, org_id: g.org_id, subject_id: g.staff_user_id, detail, ip });
  audit(ctx, { actor_id: actorId, action, entity: 'access_grant', entity_id: g.id, subject_id: g.staff_user_id, detail: `${g.org_id}${detail ? `: ${detail}` : ''}`, ip });
}

/** What staff's own ending of a grant is called: a request nobody has answered is withdrawn, open access is ended. */
export const staffEnding = (status: AccessGrant['status']) => (status === 'pending' ? 'withdrawn' : 'ended');

export function tellStaffEnded(ctx: AppContext, g: Grant & Pick<AccessGrant, 'staff_name'>, status: 'withdrawn' | 'ended') {
  notifyOrg(ctx, g.org_id, 'org.access', { kind: 'system', title: `Vantage support ${status === 'withdrawn' ? 'withdrew its request' : 'finished looking'}`, message: `${g.staff_name}.`, actionUrl: `/console/${g.org_id}/access` });
}

/**
 * Ends every open request and access of a staff member who holds no Vantage role any more, or into a Unit Instance that
 * was suspended or archived. Each is in both trails, so a reader can tell when support stopped being able to look. The
 * Unit Instance is told of the first; a suspension has its own notice, which goes to everyone who would hear this one.
 */
export function endOpenAccess(ctx: AppContext, actor: SessionUser, whose: { staffId: string } | { orgId: string }, detail: string, ip?: string) {
  const [column, id] = 'staffId' in whose ? ['staff_user_id', whose.staffId] : ['org_id', whose.orgId];
  ctx.db.transaction(() => {
    const open = ctx.db.prepare(`SELECT g.id, g.org_id, g.staff_user_id, g.status, s.first_name || ' ' || s.last_name AS staff_name
      FROM access_grants g JOIN users s ON s.id = g.staff_user_id WHERE g.${column} = ? AND g.status IN ('pending', 'active')`).all(id) as Array<Grant & Pick<AccessGrant, 'status' | 'staff_name'>>;
    for (const g of open) {
      const status = staffEnding(g.status);
      ctx.db.prepare('UPDATE access_grants SET status = ?, ended_at = ?, ended_by = ? WHERE id = ?').run(status, now(), actor.id, g.id);
      recordAccess(ctx, actor.id, g, `vantage_access_${status}`, detail, ip);
      if ('staffId' in whose) tellStaffEnded(ctx, g, status);
    }
  })();
}
