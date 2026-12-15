import { Badge } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import type { OrgMember, OrgSummary, OrgUnit } from '@/lib/tenancy';
import { useOrg } from '../sections';

export const useConfiguration = (orgId: string) => useOrg(orgId, 'configuration', () => api.orgConfiguration(orgId));
export const useUnits = (orgId: string) => useOrg(orgId, 'units', () => api.orgUnits(orgId));
/**
 * The members of one unit of the Unit Instance, every page of them, for the roles that may list them; nobody else asks.
 * A unit's people are read whole, so a list of whom to choose never stops silently at a page.
 */
export const useUnitMembers = (org: OrgSummary, unitId: string) => {
  const may = Boolean(unitId) && (['org.members', 'org.owners', 'org.roles'] as const).some((p) => org.permissions.includes(p));
  return useOrg<{ members: OrgMember[] }>(org.id, may ? `members-of:${unitId}` : 'members-none', async () => {
    if (!may) return { members: [] };
    const members: OrgMember[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = await api.orgMembers(org.id, { unit: unitId, cursor });
      members.push(...page.members);
      if (!page.more || !page.next) return { members };
      cursor = page.next;
    }
  });
};
const unitLabel = (u: Pick<OrgUnit, 'name' | 'short_name'>) => u.short_name || u.name;
export const unitName = (units: OrgUnit[], id: string) => { const u = units.find((x) => x.id === id); return u ? `${unitLabel(u)}${u.active ? '' : ' (archived)'}` : id; };
export const NONE = '__none';

/** Units in tree order, and as choices for a select: shared with the unit pages (ADR-0081). */
export { treeOf, unitOptions } from '@/lib/unitTree';

export const StatusBadge = ({ active }: { active: number }) => (active ? <Badge tone="good">In use</Badge> : <Badge tone="neutral">Retired</Badge>);
