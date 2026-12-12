import { VERB_FORMS } from './lexicon.ts';
import type { Density, Form } from './realize.ts';

/**
 * The versions of one statement. The record gives a statement its work, its figures and its outcome; what can differ
 * is how much of the setting it carries (full or compact) and which comes first, what was done or what came of it
 * (realize.ts, Form). Every version says the same work and the same figures, so the Marine chooses between them by
 * how they read. The one chosen is written in those words, and the statement stays in the text, until the Marine
 * gives it back to the writer.
 */
export type VersionId = 'full' | 'compact' | 'outcome' | 'outcome-compact';

/** In the order they are listed. The names are the Density control's, so one word means one thing on the screen. */
export const VERSIONS: ReadonlyArray<{ id: VersionId; label: string; density: Density; form: Form }> = [
  { id: 'full', label: 'Full', density: 'full', form: 'action' },
  { id: 'compact', label: 'Compact', density: 'compact', form: 'action' },
  { id: 'outcome', label: 'Outcome first', density: 'full', form: 'outcome' },
  { id: 'outcome-compact', label: 'Outcome first, compact', density: 'compact', form: 'outcome' },
];

/** The verb a sentence opens with and how strongly (lexicon.ts), which the review and the order of sentences read. */
export interface Opens { verb: string | null; verbStrength: number | null }

/** One version: its words, and the verb they open with (the outcome's, when the outcome comes first). */
export interface Wording extends Opens { id: VersionId; label: string; text: string }

/** The verb a text opens with, named as the reader of entries names one: the lexicon's, or the stem of an "-ed" word. */
function openingVerb(text: string): Opens {
  const first = (text.split(' ')[0] || '').toLowerCase().replace(/[^a-z-]/g, '');
  const hit = VERB_FORMS.get(first);
  if (hit) return { verb: hit.entry.lemma, verbStrength: hit.entry.strength };
  return /^[a-z]{3,}ed$/.test(first) ? { verb: first.replace(/ed$/, ''), verbStrength: 2 } : { verb: null, verbStrength: null };
}

/**
 * The distinct versions of a statement, the full one first. `write` writes it in one density and form; a form the
 * statement cannot take comes back as its usual one and is listed once. `opens` is the verb its work opens with.
 */
export function versionsFrom(write: (density: Density, form: Form) => string, opens: Opens, forms: readonly Form[] = ['action', 'outcome']): Wording[] {
  const out: Wording[] = [];
  for (const v of VERSIONS) {
    if (!forms.includes(v.form)) continue;
    const text = write(v.density, v.form);
    if (out.some((x) => x.text === text)) continue;
    out.push({ id: v.id, label: v.label, text, ...(v.form === 'outcome' ? openingVerb(text) : opens) });
  }
  return out;
}

/** A choice as the studio and the report keep it: the statement's key, "~", the version. */
export const WORDING_SEP = '~';
const IDS = new Set<string>(VERSIONS.map((v) => v.id));
const keyOf = (spec: string) => spec.slice(0, Math.max(0, spec.lastIndexOf(WORDING_SEP)));

/** The version chosen for each statement, by its key. A later choice for the same statement stands; anything else is passed over. */
export function wordingOf(specs: readonly string[] | undefined): Map<string, VersionId> {
  const out = new Map<string, VersionId>();
  for (const spec of specs || []) {
    const key = keyOf(spec);
    const id = spec.slice(key.length + 1);
    if (key && IDS.has(id)) out.set(key, id as VersionId);
  }
  return out;
}

/** The choices with one statement's changed: its version set, or (null) the statement given back to the writer. */
export function reworded(specs: readonly string[], key: string, id: VersionId | null): string[] {
  const rest = specs.filter((s) => keyOf(s) !== key);
  return id ? [...rest, `${key}${WORDING_SEP}${id}`] : rest;
}
