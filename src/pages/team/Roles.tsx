import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { UnitRolesManager, type ShownRole } from '@/components/unitAdmin/UnitRoles';
import { can, keys, useIdentity, useRoles, useTeam } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';

/**
 * The roles of the unit in view and who holds each, as the roster says, for a unit leader who manages them. The Unit
 * Manager console draws them with the same component (ADR-0081), for any unit of the Unit Instance. Roles are granted
 * here from a Marine's row on the roster, as before.
 */
export function Roles({ unitId, unitLabel }: { unitId: string; unitLabel: (id: string) => string }) {
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const { data, isPending, error, refetch } = useRoles();
  const team = useTeam();
  const roles = useMemo<ShownRole[]>(() => (data?.roles ?? []).map((r) => ({
    ...r,
    holders: team.data ? team.data.roster.filter((p) => p.roles.some((h) => h.id === r.id)).map((p) => ({ user_id: p.id, first_name: p.first_name, last_name: p.last_name, rank_abbr: p.rank_abbr })) : undefined,
  })), [data, team.data]);
  if (isPending) return <Skeleton className="h-40" />;
  if (error && !data) return <QueryFailure error={error} onRetry={() => refetch()} what="The roles" />;
  const position = data?.positions?.[unitId] ?? 0;
  return (
    <UnitRolesManager
      roles={roles}
      unitId={unitId}
      refresh={() => { qc.invalidateQueries({ queryKey: keys.roles }); qc.invalidateQueries({ queryKey: keys.team }); }}
      canCreate={can(identity, PERMISSIONS.MANAGE_ROLES, unitId)}
      position={position}
      note={<>These are the roles of <strong className="text-ink">{unitLabel(unitId)}</strong>; you manage those below your own position, {position}.</>}
    />
  );
}
