import { groupFor, pageFor } from '@/config/nav';

// A page about one thing (a case, an entry) is named for what it is, under its group, not "Vantage".
const DETAIL_PAGES: Array<[RegExp, string]> = [[/^\/work\/items\/[^/]+/, 'Document'], [/^\/records\/[^/]+\/[^/]+/, 'Item'], [/^\/records\/[^/]+/, 'Entry'], [/^\/support\/[^/]+/, 'Request']];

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

// Where a page view is counted on the Usage page: one mapping with the server's list (shared/usageSurfaces.ts).
export { surfaceOf } from '../../../shared/usageSurfaces';

// The sidebar's quiet grey beside the white page, edged by a hairline.
export const railBackground = 'bg-rail';
