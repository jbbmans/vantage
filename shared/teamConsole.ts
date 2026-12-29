import { PERMISSIONS, has, type PermissionKey } from './permissions.ts';

/** Console admission only; this never grants a role or changes effective permissions. */
export function isFireTeamLeaderBillet(billet: string | null | undefined): boolean {
  return (billet ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') === 'fireteamleader';
}
interface TeamConsoleScope {
  memberships: readonly { unit_id: string; parent_id: string | null; billet: string | null; unit_name: string; unit_short: string | null }[];
  roles: readonly { unit_id: string; permissions: number; position: number }[];
  ownedUnitIds: readonly string[];
}
/** What the roles held in the team itself must carry between them, for someone who does not lead the unit outright. */
export const TEAM_CONSOLE_PERMISSIONS = ['VIEW_RECORDS', 'VIEW_MEMBER_DETAIL', 'COUNSEL', 'CREATE_SHARED_WORK'] as const satisfies readonly PermissionKey[];
/** Only a live, directly assigned operational role alongside the billet, or seated leadership. */
export function teamConsoleUnits(scope: TeamConsoleScope) {
  return scope.memberships.filter((m) => {
    if (!m.parent_id || !isFireTeamLeaderBillet(m.billet)) return false;
    if (scope.ownedUnitIds.includes(m.unit_id)) return true;
    const bits = scope.roles.filter((r) => r.unit_id === m.unit_id && r.position > 0).reduce((b, r) => b | r.permissions, 0);
    return TEAM_CONSOLE_PERMISSIONS.every((key) => has(bits, PERMISSIONS[key]));
  });
}
