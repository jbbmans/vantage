import type { TimelineItem } from '../../shared/recordKinds';
import { humanize } from '@/lib/utils';

/**
 * An entry of the record timeline in words: its title, and the line under it that says what its own record holds
 * beside the title. The Timeline and the Profile's recent record both read it, so neither shows a stored code
 * ("semi_annual", "loa") where the other shows words.
 */
export function describeTimelineItem(item: TimelineItem): { title: string; detail: string | null } {
  if (item.table === 'counselings') return { title: `${humanize(item.title)} counseling`, detail: item.detail ? `by ${item.detail}` : null };
  if (item.table === 'awards') {
    const type = item.detail === 'loa' ? 'Letter of appreciation' : item.detail ? humanize(item.detail) : null;
    return { title: item.title, detail: type && type.toLowerCase() !== item.title.trim().toLowerCase() ? type : null };
  }
  // Duty is named by its title, else its type; the type goes beneath a title that is not it.
  if (item.table === 'duties') return { title: item.title, detail: item.detail && item.detail !== item.title ? item.detail : null };
  return { title: item.title, detail: item.detail };
}
