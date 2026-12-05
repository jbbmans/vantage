import { groupFor, pageFor } from '@/config/nav';

/** What the header says about where you are: the group and the page, or a page and what it is for. */
// A page about one thing (a case, an entry) is named for what it is, under its group, not "Vantage".
const DETAIL_PAGES: Array<[RegExp, string]> = [[/^\/work\/items\/[^/]+/, 'Case'], [/^\/records\/[^/]+\/[^/]+/, 'Item'], [/^\/records\/[^/]+/, 'Entry'], [/^\/support\/[^/]+/, 'Request']];

export function placeOf(pathname: string): { title: string; detail: string; group?: string } {
  const page = pageFor(pathname);
  const group = groupFor(pathname);
  const detail = DETAIL_PAGES.find(([re]) => re.test(pathname));
  if (detail) return { title: detail[1], detail: '', group: group?.label };
  if (page && group && group.pages.length > 1) return { title: page.label, detail: page.hint, group: group.label };
  if (page) return { title: page.label, detail: page.hint };
  if (group) return { title: group.label, detail: group.hint };
  return { title: 'Vantage', detail: '' };
}

/** A plain click follows a link here; a click that opens a new tab or window leaves this page as it is. */
export const plainClick = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function surfaceOf(pathname: string, search: string): string {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (under('/work/correspondence')) return 'correspondence';
  if (under('/work/tasks') || under('/work/projects')) return 'tasks';
  if (under('/work')) return 'queue';
  if (under('/reports/analysis')) return 'reports';
  if (under('/reports')) return 'studio';
  if (under('/career/readiness')) return 'readiness';
  if (under('/reference')) { const tab = new URLSearchParams(search).get('tab'); return tab === 'diagnose' || !tab ? 'diagnose' : 'reference'; }
  const map: Record<string, string> = {
    '': 'dashboard', records: 'records', record: 'records', goals: 'goals', career: 'career',
    maradmins: 'maradmins', team: 'team', settings: 'settings', operator: 'operator', console: 'operator', admin: 'operator', help: 'help', support: 'help',
    notifications: 'notifications',
  };
  return map[pathname.split('/')[1] || ''] || 'dashboard';
}

// The coat's navy, plain: no glow, no gradient. The top bar and the masthead stand on the same colour.
export const railBackground = 'bg-frame';
