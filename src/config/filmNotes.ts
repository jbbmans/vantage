import type { VideoSlot } from './videos.ts';

// What the Field guide says beside a film that shows Vantage as it was. It has a module of its own because the public
// page loads the films and shows neither note.

/**
 * The day the current look arrived (Paper, ADR-0064, docs/design/DESIGN_SYSTEM.md). A film published before it shows
 * the screens as they were, so the Field guide says so beside it; the tutorials always follow the build (ADR-0034).
 */
export const LOOK_SINCE = '2026-12-10';
export const olderThanLook = (slot: VideoSlot) => Boolean(slot.src && slot.published && slot.published < LOOK_SINCE);

/**
 * Names the screens have changed since the films were recorded, each with the pattern that finds the earlier one in what
 * a film says. The words are drawn into the film, so the Field guide says beside it what each is called now. The day is
 * the later of the two renames; a film published from then on uses the names it finds on the screens.
 */
const NAMES_SINCE = '2026-12-18';
const EARLIER_NAMES: { said: RegExp; now: string }[] = [
  { said: /\bcases?\b/i, now: 'a case is now a document' },
  { said: /\bReport Studio\b/, now: 'Report Studio is now Write a JEPES or FITREP report' },
];
export function earlierNames(slot: VideoSlot): string[] {
  if (!slot.src || !slot.published || slot.published >= NAMES_SINCE) return [];
  return EARLIER_NAMES.filter(({ said }) => slot.transcript?.some((line) => said.test(line))).map(({ now }) => now);
}
