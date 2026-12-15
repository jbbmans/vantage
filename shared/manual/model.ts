/**
 * The Vantage manual (ADR-0082): one manual, written here, drawn in the application under Help and as a PDF by the
 * server. Every chapter is data of this shape, so both draw the same words in the same order and the tests can hold
 * each workflow to the parts it must have.
 */

/** Whom a chapter is written for. */
export type ManualReader = 'marine' | 'nco' | 'snco' | 'unitOwner' | 'administrator' | 'leader';
export const READER_LABELS: Record<ManualReader, string> = {
  marine: 'Junior 3451 Marines',
  nco: 'Noncommissioned officers (NCOs)',
  snco: 'Staff noncommissioned officers (SNCOs)',
  unitOwner: 'Unit Owners',
  administrator: 'Vantage Administrators',
  leader: 'Leaders and supervisors',
};
export const EVERY_READER: readonly ManualReader[] = ['marine', 'nco', 'snco', 'unitOwner', 'administrator', 'leader'];

/** One step of a workflow, with the screen it shows where a picture helps. */
export interface ManualStep { text: string; screen?: string }

/**
 * One task, written the same way every time: why and when, what to have ready, the steps, what you should then see, the
 * mistakes people make, what to do when it does not work, and who may do it.
 */
export interface ManualWorkflow {
  id: string;
  title: string;
  purpose: string;
  when: string;
  needs: string[];
  steps: ManualStep[];
  result: string;
  mistakes: string[];
  troubleshooting: Array<{ problem: string; fix: string }>;
  permissions: string;
}

/** A table in a section, such as who may do what. */
export interface ManualTable { caption: string; columns: string[]; rows: string[][] }

/** Part of a chapter: what something is, then the tasks it involves. */
export interface ManualSection {
  id: string;
  title: string;
  paragraphs: string[];
  /** Points that read better as a list. */
  points?: string[];
  table?: ManualTable;
  /** A picture of the application, by its id in SCREENS. */
  screen?: string;
  workflows?: ManualWorkflow[];
}

export interface ManualChapter {
  id: string;
  /** Its place in the manual, as the specification orders the subjects. */
  number: number;
  title: string;
  readers: readonly ManualReader[];
  summary: string;
  sections: ManualSection[];
}

/**
 * A picture of the application, taken from a demonstration instance by scripts/manual-screens.ts so it follows the
 * build: every person and figure in it is invented. `file` is under public/manual/.
 */
export interface ManualScreen { id: string; file: string; caption: string; alt: string }

/**
 * A run of a sentence: plain; the name of something on the screen, written **like this** in the manual's text; or a
 * value as it is typed or shown, written `like this`, such as a join code.
 */
export interface Run { text: string; strong: boolean; code: boolean }

export function runsOf(text: string): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const m of text.matchAll(/\*\*(.+?)\*\*|`([^`]+)`/g)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), strong: false, code: false });
    out.push(m[1] !== undefined ? { text: m[1], strong: true, code: false } : { text: m[2], strong: false, code: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), strong: false, code: false });
  return out;
}

/** The text without its marks, for search and for a screen reader's alternative text. */
export const plainOf = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');

/** The text without the values it quotes, which are not words: the acronym check reads this. */
export const wordsOf = (text: string) => plainOf(text.replace(/`[^`]+`/g, ' '));

/** The names the manual gives to the parts of a workflow, in their order: the eight every workflow must have. */
export const WORKFLOW_PARTS = {
  purpose: 'Purpose',
  when: 'When to use it',
  needs: 'Required information',
  steps: 'Step-by-step instructions',
  result: 'Expected results',
  mistakes: 'Common mistakes',
  troubleshooting: 'Troubleshooting',
  permissions: 'Permissions',
} as const;
