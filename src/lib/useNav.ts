import { useCallback, useMemo } from 'react';
import { FOOTER, GROUPS, HEADER_PAGES, HOME, type NavGroup, type NavPage, type Requirement } from '@/config/nav';
import { teamSections, type TeamSection } from '@/lib/teamAccess';
import { useIdentity } from '@/lib/queries';
import { useView } from '@/lib/view';
import { teamConsoleUnits } from '../../shared/teamConsole';
import { MENU_GROUP_IDS, modulesOffFor, type MenuGroupId, type ModuleId } from '../../shared/modules';

/** The modules left out for this person (ADR-0079): their own Unit Instance's choice where it made one, else the service's. */
export function useModulesOff(): ReadonlySet<ModuleId> {
  const { data: identity } = useIdentity();
  const unit = identity?.unitDefaults?.modules;
  const service = identity?.instance?.modulesOff;
  return useMemo(() => new Set(modulesOffFor(unit, service ?? [])), [unit, service]);
}

/** Where a group stands in the menu: in the service's order where it chose one, otherwise Vantage's; Help stays last. */
const placeIn = (order: readonly MenuGroupId[] | null | undefined) => (group: NavGroup): number => {
  if (group.id === 'help') return MENU_GROUP_IDS.length;
  const at = order ? order.indexOf(group.id) : -1;
  return at >= 0 ? at : MENU_GROUP_IDS.indexOf(group.id);
};

/**
 * The menu as this person may use it: the groups and pages they may open, for the rail, the drawer, ⌘K, the shortcuts
 * and Help's map of where things are. Every one of them reads it here, so none offers a page another hides. The pages
 * the header opens (Notifications) are offered by ⌘K and the shortcuts, though the rail does not list them.
 */
export function useNav(): { groups: NavGroup[]; footer: NavPage[]; visibleNav: NavPage[]; allowed: (when?: Requirement) => boolean; teams: Set<TeamSection> } {
  const { data: identity } = useIdentity();
  const { view } = useView(identity);
  const teams = useMemo(() => teamSections(identity, view), [identity, view]);
  const off = useModulesOff();
  const order = identity?.instance?.menuOrder;
  const allowed = useCallback((when?: Requirement) => {
    if (!when) return true;
    if (when.module && off.has(when.module)) return false;
    if (when.notDemo && identity?.demo) return false;
    if (when.demo && !identity?.demo) return false;
    if (when.unit && !identity?.views?.length) return false;
    if (when.orgRole && !(identity && (identity.orgs.some((o) => o.status === 'active' && o.permissions.includes('org.view')) || teamConsoleUnits(identity).length))) return false;
    if (when.staff && !identity?.platform?.roles.length) return false;
    if (when.maradmins && !identity?.instance.maradminsEnabled) return false;
    if (when.team && !teams.has(when.team)) return false;
    if (when.unitRecords && view?.level !== 'full') return false;
    return true;
  }, [identity, teams, view, off]);
  // The groups in the service's order (ADR-0079); a sort that keeps ties as they were, so Vantage's order is the default.
  const groups = useMemo(() => {
    const place = placeIn(order);
    return [...GROUPS].sort((a, b) => place(a) - place(b))
      .filter((g) => allowed(g.when)).map((g) => ({ ...g, pages: g.pages.filter((p) => allowed(p.when)).map((p) => p.to === '/console' && identity && !identity.orgs.some((o) => o.status === 'active' && o.permissions.includes('org.view')) ? { ...p, label: 'Team console', hint: 'Manage your assigned fire team' } : p) })).filter((g) => g.pages.length);
  }, [allowed, order, identity]);
  const footer = useMemo(() => FOOTER.filter((p) => allowed(p.when)), [allowed]);
  const header = useMemo(() => HEADER_PAGES.filter((p) => allowed(p.when)), [allowed]);
  /** Every page offered, titled with its group where the label alone is ambiguous ("Overview"). */
  const visibleNav = useMemo(() => [
    HOME,
    ...header,
    ...groups.flatMap((g) => g.pages.map((p) => ({ ...p, label: g.pages.length > 1 && !p.key ? `${g.label}: ${p.label}` : p.label }))),
    ...footer,
  ], [groups, footer, header]);
  return { groups, footer, visibleNav, allowed, teams };
}
