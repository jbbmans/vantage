import { useQueryClient } from '@tanstack/react-query';
import { UnitsManager, type ShownUnit } from '@/components/unitAdmin/Units';
import { keys, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import type { TeamPerson, Unit } from '../../../shared/types';

/**
 * The units of the reader's organization, with the ones they manage open to change, and the leader of each. The Unit
 * Manager console draws them with the same component (ADR-0081); here a leader, or a Unit Manager, hands a unit to one of
 * its members, and Vantage staff may found an organization.
 */
export function Units({ units, manageUnits, orgAdmin, roster }: { units: Unit[]; manageUnits: string[]; orgAdmin: boolean; roster: TeamPerson[] }) {
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const me = identity?.user.id;
  // A unit with no parent founds an organization: Vantage staff set those up.
  const foundsOrgs = Boolean(identity?.platform?.permissions.includes('platform.orgs'));
  const refresh = () => { qc.invalidateQueries({ queryKey: keys.org }); qc.invalidateQueries({ queryKey: keys.me }); qc.invalidateQueries({ queryKey: keys.team }); };
  const nameOf = (id: string | null) => {
    if (!id) return null;
    if (id === me) return 'You';
    const p = roster.find((x) => x.id === id);
    return p ? `${p.rank_abbr || ''} ${p.last_name}`.trim() : null;
  };
  const shown: ShownUnit[] = units.map((u) => ({ ...u, leader: nameOf(u.owner_user_id) }));
  const manages = (u: ShownUnit) => manageUnits.includes(u.id);
  return (
    <UnitsManager
      units={shown}
      manages={manages}
      canCreate={manageUnits.length > 0}
      parents={shown.filter(manages)}
      leader={{
        kind: 'transfer',
        may: (u) => u.owner_user_id === me || orgAdmin,
        candidates: (unitId) => roster.filter((p) => p.id !== me && p.memberships.some((m) => m.unit_id === unitId)).map((p) => ({ id: p.id, name: `${p.rank_abbr || ''} ${p.last_name}, ${p.first_name}`.trim() })),
        transfer: (unitId, userId) => api.transferOwnership(unitId, userId),
      }}
      refresh={refresh}
      foundsOrgs={foundsOrgs}
      note="Authority flows down: leading a command reaches every team beneath it, and leading a team reaches nothing above it."
    />
  );
}
