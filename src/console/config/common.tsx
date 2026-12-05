import { Badge } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { isoDay } from '@/lib/utils';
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
/** A unit's name for a row that names it, archived or not. */
export const unitName = (units: OrgUnit[], id: string) => { const u = units.find((x) => x.id === id); return u ? `${unitLabel(u)}${u.active ? '' : ' (archived)'}` : id; };
/** Tomorrow on the viewer's own calendar: the earliest day a grant can end. */
export const localTomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return isoDay(d); };
export const NONE = '__none';

/** Units in tree order, each with its depth: a command, then the units beneath it. */
export function treeOf(units: OrgUnit[]): Array<OrgUnit & { depth: number }> {
  const known = new Set(units.map((u) => u.id));
  const out: Array<OrgUnit & { depth: number }> = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    units.filter((u) => (parent === null ? !u.parent_id || !known.has(u.parent_id) : u.parent_id === parent)).sort((a, b) => a.name.localeCompare(b.name))
      .forEach((u) => { if (!seen.has(u.id)) { seen.add(u.id); out.push({ ...u, depth }); walk(u.id, depth + 1); } });
  };
  walk(null, 0);
  return out;
}
export const unitOptions = (units: OrgUnit[]) => treeOf(units).map((u) => ({ value: u.id, label: `${'· '.repeat(u.depth)}${unitLabel(u)}` }));

export const StatusBadge = ({ active }: { active: number }) => (active ? <Badge tone="good">In use</Badge> : <Badge tone="neutral">Retired</Badge>);
