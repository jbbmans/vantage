import { REPORT_LIMITS, type SavedSection as Section } from '../../../shared/api/misc';
import { newKey } from '../workItem/newKey';

/** A section on screen. Its key, which is never saved, tells it from the others when one above it is added or removed. */
export type EditedSection = Section & { key: string };
export const edited = (sections: Section[]): EditedSection[] => sections.map((s) => ({ ...s, key: newKey() }));

export const BLANK_SECTIONS: Section[] = [
  { heading: 'Mission accomplishment', body: '', source_ids: [] },
  { heading: 'Leadership', body: '', source_ids: [] },
  { heading: 'Individual character', body: '', source_ids: [] },
];

/** What each JEPES or FITREP section asks for, as the empty section's prompt. A section someone named themselves gets the general one. */
const SECTION_PROMPTS: Array<[RegExp, string]> = [
  [/mission|\bmos\b/i, 'What changed because of the work, in the units it was measured in: how many, how much, by when.'],
  [/leader/i, 'Who you led, trained or mentored, and what they could do afterward that they could not before.'],
  [/character|conduct|integrity/i, 'A specific act of integrity, initiative or bearing and what came of it: an instance, not an adjective.'],
  [/intellect|wisdom|education|pme/i, 'What you studied or taught, and where you put it to use.'],
  [/evaluation|fulfillment/i, 'Reports you wrote or reviewed: on time, accurate, and what they said about your Marines.'],
];
export const sectionPrompt = (heading: string) => SECTION_PROMPTS.find(([re]) => re.test(heading))?.[1] ?? 'Write what changed because of the work, in the units it was measured in.';

/** Why a section cannot be saved as it stands, naming it: the server's own refusal says the limit and not which section. */
export const sectionTooLong = ({ heading, body }: Section) => (body.length > REPORT_LIMITS.body
  ? `${heading || 'A section'} takes ${REPORT_LIMITS.body.toLocaleString()} characters at most. Shorten it, then save.` : undefined);
