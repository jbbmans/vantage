/**
 * Where a page view, or an error on a page, is counted on the Usage page: one list for the client that reports and the
 * server that accepts, so a page is counted under the same name wherever it is counted. Each page the feature audit
 * weighs (docs/product/FEATURE_AUDIT.md) has a surface of its own, so its count answers the question asked of it:
 * Statistics apart from the writing studio, the unit dashboard and the unit administration pages apart from the rest of
 * Personnel, and the career plan apart from training, awards and counseling. Statistics is now Analysis's By month view
 * (ADR-0081): the page counts it under `statistics` when it is shown, and its old address only redirects there.
 *
 * No schema library here: the app loads this with every page.
 */

export const SURFACES = [
  'dashboard', 'records', 'queue', 'tasks', 'goals', 'correspondence', 'studio', 'reports', 'statistics', 'library',
  'career_plan', 'training', 'awards', 'counseling', 'readiness', 'maradmins', 'team', 'unit_dashboard', 'team_admin',
  'settings', 'operator', 'help', 'reference', 'diagnose', 'notifications',
  // Sent by builds before the audit, which counted the career plan, training, awards and counseling as one page. A tab
  // left open across a release still sends it, so it is still accepted.
  'career',
] as const;

export type Surface = (typeof SURFACES)[number];

/**
 * A page and everything under it, first match wins, so the more specific address comes first. The unit administration
 * pages (invitations, roles, units, access log) are each a unit leader's own form of a Unit Manager console section.
 */
const UNDER: ReadonlyArray<readonly [string, Surface]> = [
  ['/work/correspondence', 'correspondence'], ['/work/tasks', 'tasks'], ['/work/projects', 'tasks'], ['/work', 'queue'],
  ['/reports/analysis', 'reports'], ['/reports/statistics', 'statistics'], ['/reports/library', 'library'], ['/reports', 'studio'],
  ['/career/readiness', 'readiness'], ['/career/training', 'training'], ['/career/awards', 'awards'],
  ['/career/counseling', 'counseling'], ['/career', 'career_plan'], ['/team/dashboard', 'unit_dashboard'],
  ['/team/invitations', 'team_admin'], ['/team/roles', 'team_admin'], ['/team/units', 'team_admin'], ['/team/access-log', 'team_admin'],
];

const BY_SEGMENT: Record<string, Surface> = {
  '': 'dashboard', records: 'records', record: 'records', goals: 'goals', maradmins: 'maradmins', team: 'team',
  settings: 'settings', operator: 'operator', console: 'operator', admin: 'operator', help: 'help', support: 'help',
  notifications: 'notifications',
};

/** The surface a page is counted under, from its address. */
export function surfaceOf(pathname: string, search = ''): Surface {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  const hit = UNDER.find(([prefix]) => under(prefix));
  if (hit) return hit[1];
  if (under('/reference')) {
    const tab = new URLSearchParams(search).get('tab');
    return tab === 'diagnose' || !tab ? 'diagnose' : 'reference';
  }
  return BY_SEGMENT[pathname.split('/')[1] || ''] || 'dashboard';
}
