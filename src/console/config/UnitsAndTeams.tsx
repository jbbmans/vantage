import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/primitives';
import { withSudo } from '@/components/SudoDialog';
import type { PersonSearch } from '@/components/PersonPicker';
import { UnitsManager, type ShownUnit } from '@/components/unitAdmin/Units';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { personName, type OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import { Failed } from '../sections';
import { useUnits } from './common';

/**
 * Every unit and team of the Unit Instance, with its members and leader. A unit's Units page draws them with the same
 * component (ADR-0081); here a Unit Manager who manages units names any active member to lead one, and the top unit,
 * which carries the Unit Instance's name, is changed in Settings.
 */
export function UnitsAndTeams({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const { data, isPending, error, refetch } = useUnits(org.id);
  // Any active member of the Unit Instance may be named, found by name rather than from a list of the first page. Only
  // the roles that may list members search them.
  const listsMembers = (['org.members', 'org.owners', 'org.roles'] as const).some(can);
  const search = useMemo<PersonSearch>(() => ({
    key: ['org', org.id, 'leaders'],
    load: async (q) => {
      if (!listsMembers) return { people: [], more: false };
      const page = await withSudo(() => api.orgMembers(org.id, { q, limit: 20 }));
      return { people: page.members.filter((m) => m.active).map((m) => ({ id: m.id, username: m.username, name: personName(m), rank: m.rank_abbr })), more: page.more };
    },
    none: listsMembers ? 'No active member by that name.' : 'Your Unit Instance role does not list its members.',
  }), [org.id, listsMembers]);
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  const units: ShownUnit[] = data.units.map((u) => ({ ...u, leader: u.owner_user_id ? `${u.owner_first ?? ''} ${u.owner_last ?? ''}`.trim() : null }));
  return (
    <UnitsManager
      units={units}
      manages={() => can('org.units')}
      canCreate={can('org.units')}
      parents={units.filter((u) => u.active)}
      fixed={(u) => u.id === org.root_unit_id || !u.parent_id}
      leader={{ kind: 'set', search, set: (unitId, userId) => withSudo(() => api.orgSetLeader(org.id, unitId, userId)) }}
      refresh={() => qc.invalidateQueries({ queryKey: ['org', org.id] })}
      note="A unit you create as a Unit Manager is led from above until you name its leader; one you create where you lead through the chain of command is yours to lead. A leader holds every permission in their unit and the units beneath it. The top unit carries the Unit Instance’s name, which changes in Settings."
    />
  );
}
