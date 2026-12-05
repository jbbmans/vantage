// The names the Activities page and its parts share.
import type { ActivitySort } from '../../../shared/recordLists';

/** Each sort as the Sort choice names it, and as the line under the list says the order it is in. */
export const SORTS: Record<ActivitySort, { label: string; order: string }> = {
  date: { label: 'Newest first', order: 'newest first' },
  value: { label: 'Highest value', order: 'highest value first' },
  strength: { label: 'Strongest', order: 'strongest first' },
  updated: { label: 'Recently edited', order: 'most recently edited first' },
};
export const rowTitleId = (id: string) => `activity-row-${id}`;
