import { areaAmong } from '../evaluationTracks.ts';
import { readEntry, type EntryInput } from './facts.ts';
import { finish, sentenceFor } from './realize.ts';
import { FITREP_AREAS, FITREP_NAMES } from './attributes.ts';
import { markRepeats } from './repeats.ts';
import type { SourceEntry } from './compose.ts';
import type { MetricsConfig } from '../constants.ts';

/**
 * The MRO worksheet's blocks beside Section C. The worksheet (MROW, in A-PES) asks for "Major Accomplishments During
 * This Period", which the Section C draft fills, then "PME/Self Education" and "Other (i.e. Awards, Commendatory
 * Correspondence, Community Involvement)". These are those two blocks, from the period's training, awards and the
 * entries the writer routed to them. An entry logged twice is listed once, by the rule Section C has (repeats.ts), and
 * one the Marine keeps in Section C is there and not here.
 */
export interface WorksheetBlocks { pme: string[]; other: string[] }

/** The entries a narrative speaks for, in a sentence or counted in a summary. */
export const entriesInText = (narrative: { entries: readonly SourceEntry[] }): ReadonlySet<string> =>
  new Set(narrative.entries.filter((e) => e.status === 'written' || e.status === 'summed').map((e) => e.key));

const AWARD_STATE: Record<string, string> = { planned: 'planned', recommended: 'recommended', submitted: 'submitted', approved: 'approved', declined: '' };
const TRAINING_STATE: Record<string, string> = { in_progress: 'in progress', scheduled: 'scheduled' };
const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');

export function worksheetBlocks(input: {
  activities: EntryInput[];
  trainings?: Array<{ title: string; hours?: number | null; status?: string | null }>;
  awards?: Array<{ name: string; status?: string | null }>;
  metrics?: MetricsConfig;
  /** The entries Section C already speaks for (entriesInText). */
  inText?: ReadonlySet<string>;
}): WorksheetBlocks {
  const inText = input.inText ?? new Set<string>();
  const courses = (input.trainings || []).map((t) => {
    const state = TRAINING_STATE[String(t.status)] || '';
    return { title: t.title, own: true, lines: [finish(`${t.title}${t.hours ? `, ${t.hours} hours` : ''}${state ? ` (${state})` : ''}`)] };
  });
  const extra: string[] = [];
  const other: string[] = [];
  for (const a of input.awards || []) {
    if (a.status === 'declined') continue;
    const state = AWARD_STATE[String(a.status)] || '';
    other.push(finish(`${a.name}${state ? ` (${state})` : ''}`));
  }
  // Areas are read by their FITREP names, as the Section C draft reads them: a tag is part of which copy of an entry
  // logged twice leads, so the page, which has the areas as stored, and the PDF list the same one.
  const read = input.activities.map((entry) => ({ title: String(entry.title || ''), f: readEntry({ ...entry, eval_area: areaAmong(entry.eval_area, FITREP_AREAS) }, { names: FITREP_NAMES, areas: FITREP_AREAS, metrics: input.metrics, track: 'fitrep' }) }));
  markRepeats(read.map(({ f }) => f), inText);
  for (const { title, f } of read) {
    if (!f.held?.route) continue;
    const line = inText.has(f.key) ? null : sentenceFor(f, 'full', 0, 'fitrep');
    if (f.held.route === 'other') { if (line) other.push(line); continue; }
    // A course logged both as training and as an entry is listed once, from the entry, which says more. Another entry
    // about the same course (its next phase) is a line of its own.
    const course = courses.find((c) => same(c.title, title) || title.toLowerCase().includes(c.title.toLowerCase()));
    if (course?.own) { course.own = false; course.lines = []; }
    if (line) (course?.lines ?? extra).push(line);
  }
  const pme = [...courses.flatMap((c) => c.lines), ...extra];
  return { pme, other };
}
