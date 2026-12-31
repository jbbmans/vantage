import type { TimelineItem } from '../../shared/recordKinds';
import { RECORD_KINDS } from '../../shared/recordKindTable';
import { humanize } from '@/lib/utils';

/** A kind of timeline entry: what one of them is called, and what several are. */
export interface TimelineKind { key: string; one: string; many: string }

/**
 * The kinds the Timeline shows, in the order their filters are offered. The Timeline and the Profile's recent record
 * both name an entry's kind from here, so a PME course is "PME" and a reached goal "Goal reached" on both.
 */
export const TIMELINE_KINDS: readonly TimelineKind[] = [
  { key: 'activity', one: 'Activity', many: 'Activities' },
  { key: 'training', one: 'Training', many: 'Training' },
  { key: 'pme', one: 'PME', many: 'PME' },
  { key: 'education', one: 'Education', many: 'Education' },
  { key: 'certification', one: 'Certification', many: 'Certifications' },
  { key: 'qualification', one: 'Qualification', many: 'Qualifications' },
  { key: 'award', one: 'Award', many: 'Awards' },
  { key: 'recognition', one: 'Recognition', many: 'Recognition' },
  { key: 'counseling', one: 'Counseling', many: 'Counselings' },
  { key: 'duty', one: 'Duty', many: 'Duty' },
  { key: 'goal', one: 'Goal reached', many: 'Goals reached' },
];

/** A kind's names: the Timeline's own, else the record kind's label, else its key in words. */
export function timelineKind(key: string): TimelineKind {
  const known = TIMELINE_KINDS.find((k) => k.key === key);
  if (known) return known;
  const label = RECORD_KINDS.find((k) => k.key === key)?.label ?? humanize(key);
  return { key, one: label, many: label };
}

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
