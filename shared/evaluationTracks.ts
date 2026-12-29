/**
 * The evaluation tracks, their areas and the day count every screen shows, without the writer: the first load of
 * every page reads these, and the writer behind shared/evaluation.ts loads only where a narrative is written.
 */
import { startOfDay } from 'date-fns/startOfDay';
import { JEPES_CORE } from './constants.ts';
import { EVAL_REFERENCES } from './evalRefs.ts';

export type Track = 'jepes' | 'fitrep';

export const TRACKS: Record<Track, { key: Track; name: string; inputName: string; system: string; order: string; narrativeLimit: number; balanceLabel: string; areaLabel: string; readinessTitle: string }> = {
  jepes: {
    key: 'jepes', name: 'JEPES', inputName: 'JEPES input', system: 'Junior Enlisted Performance Evaluation System',
    order: EVAL_REFERENCES.jepes.citation, narrativeLimit: 1000, balanceLabel: 'JEPES balance', areaLabel: 'JEPES area', readinessTitle: 'JEPES readiness',
  },
  fitrep: {
    key: 'fitrep', name: 'FITREP', inputName: 'FITREP input', system: 'Performance Evaluation System (fitness reports)',
    order: EVAL_REFERENCES.fitrep.citation, narrativeLimit: 1232, balanceLabel: 'Evidence strength', areaLabel: 'FITREP section', readinessTitle: 'FITREP readiness',
  },
};

export function trackForGrade(grade?: string | null): Track {
  if (!grade) return 'jepes';
  const match = /^E-(\d+)$/.exec(String(grade).trim());
  if (match) return Number(match[1]) <= 4 ? 'jepes' : 'fitrep';
  return 'fitrep';
}

export const trackMeta = (track?: string | null) => TRACKS[(track as Track) || 'jepes'] || TRACKS.jepes;

/** Sections D to H of NAVMC 10835 and the attributes each marks, by the names the form prints. `key` is the area name entries are tagged with. */
export const FITREP_SECTIONS = [
  { key: 'Mission Accomplishment', title: 'Mission Accomplishment', section: 'D', attributes: ['Performance', 'Proficiency'] },
  { key: 'Individual Character', title: 'Individual Character', section: 'E', attributes: ['Courage', 'Effectiveness Under Stress', 'Initiative'] },
  { key: 'Leadership', title: 'Leadership', section: 'F', attributes: ['Leading Subordinates', 'Developing Subordinates', 'Setting the Example', 'Ensuring Well-Being of Subordinates', 'Communication Skills'] },
  { key: 'Intellect and Wisdom', title: 'Intellect and Wisdom', section: 'G', attributes: ['Professional Military Education (PME)', 'Decision Making Ability', 'Judgment'] },
  { key: 'Evaluation Responsibilities', title: 'Fulfillment of Evaluation Responsibilities', section: 'H', attributes: ['Evaluations'] },
] as const;

export const FITREP_AREA_KEYS: string[] = FITREP_SECTIONS.map((s) => s.key);

export function areasFor(track: Track): readonly string[] {
  return track === 'fitrep' ? FITREP_AREA_KEYS : JEPES_CORE;
}

export function areaOptions(track: Track): Array<{ value: string; label: string }> {
  if (track === 'fitrep') {
    return [{ value: 'Unassigned', label: 'Unassigned' }, ...FITREP_SECTIONS.map((s) => ({ value: s.key, label: `${s.section}: ${s.key}` }))];
  }
  return [{ value: 'Unassigned', label: 'Unassigned' }, ...JEPES_CORE.map((a) => ({ value: a, label: a }))];
}

const JEPES_TO_FITREP: Record<string, string> = { 'Individual Character': 'Individual Character', 'MOS / Mission Accomplishment': 'Mission Accomplishment', Leadership: 'Leadership' };
const FITREP_TO_JEPES: Record<string, string> = {
  'Mission Accomplishment': 'MOS / Mission Accomplishment', 'Individual Character': 'Individual Character', Leadership: 'Leadership',
  'Intellect and Wisdom': 'MOS / Mission Accomplishment', 'Evaluation Responsibilities': 'Leadership',
};

export function mapAreaToTrack(area: string | null | undefined, track: Track): string {
  if (!area || area === 'Unassigned') return area || 'Unassigned';
  const valid = areasFor(track);
  if (valid.includes(area)) return area;
  const mapped = track === 'fitrep' ? JEPES_TO_FITREP[area] : FITREP_TO_JEPES[area];
  return mapped || 'Unassigned';
}

/**
 * The area an entry counts under in a breakdown over `areas`. An entry keeps the name of the track it was logged
 * under, so a Sgt's "MOS / Mission Accomplishment" (the Quick Log default) is FITREP "Mission Accomplishment".
 */
export function areaAmong(area: string | null | undefined, areas: readonly string[]): string {
  if (area && areas.includes(area)) return area;
  for (const track of ['fitrep', 'jepes'] as const) {
    const mapped = mapAreaToTrack(area, track);
    if (areas.includes(mapped)) return mapped;
  }
  return 'Unassigned';
}

/** Calendar days from today to a YYYY-MM-DD where the reader is: 0 on the day itself, whatever the hour. */
export function daysUntil(dateStr?: string | null, now = new Date()): number | null {
  if (!dateStr) return null;
  // new Date('2026-10-31') is UTC midnight, a day early west of Greenwich; read the day as local.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const d = ymd ? new Date(+ymd[1], +ymd[2] - 1, +ymd[3]) : new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  // Round, not ceil: a day across a DST change is 23 or 25 hours.
  return Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86_400_000);
}
