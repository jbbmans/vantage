import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Field, Select, Skeleton } from '@/components/ui/primitives';
import { UnitRolesManager } from '@/components/unitAdmin/UnitRoles';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import type { OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import { Failed, useOrg } from '../sections';
import { unitOptions, useUnitMembers, useUnits } from './common';

/**
 * The Unit Instance's unit roles: any unit's, chosen above them, with who holds each. A unit's Roles page draws them with
 * the same component (ADR-0081); here the roles come with their holders, and a Unit Manager who manages roles grants them.
 */
export function UnitRoles({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const { data, isPending, error, refetch } = useOrg(org.id, 'unit-roles', () => api.orgUnitRoles(org.id));
  const units = useUnits(org.id);
  const [unitId, setUnitId] = useState('');
  const active = (units.data?.units ?? []).filter((u) => u.active);
  const shownUnit = unitId || org.root_unit_id || active[0]?.id || '';
  const members = useUnitMembers(org, shownUnit);
  if (isPending || units.isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  if (readFailed(units) || !units.data) return <Failed error={units.error} retry={() => units.refetch()} />;
  return (
    <UnitRolesManager
      roles={data.roles}
      unitId={shownUnit}
      refresh={() => qc.invalidateQueries({ queryKey: ['org', org.id] })}
      canCreate={can('org.roles')}
      canGrant={can('org.roles')}
      candidates={(members.data?.members ?? []).filter((m) => m.active && m.units.some((u) => u.unit_id === shownUnit))}
      candidatesRead={members}
      picker={<Field label="Unit" className="w-64"><Select aria-label="Unit" value={shownUnit} onValueChange={setUnitId} options={unitOptions(active)} /></Field>}
      note="A Unit Instance role never reads records, so granting yourself a role that reads them, or reaches further than the chain of command gave you, is refused: another Unit Manager does that."
    />
  );
}
