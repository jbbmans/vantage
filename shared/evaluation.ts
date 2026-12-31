import { JEPES_CORE } from './constants.ts';
import { shareOf } from './share.ts';
import { readEntry, type EntryInput } from './writer/facts.ts';
import { ATTRIBUTE_PROMPTS, FITREP_NAMES, type Attribute } from './writer/attributes.ts';
import { missingText, strengthOf, STRENGTH_MAX } from './writer/strength.ts';
import { markRepeats } from './writer/repeats.ts';
import { inPeriod as covers } from './timeframe.ts';

import { FITREP_AREA_KEYS, FITREP_SECTIONS, TRACKS, mapAreaToTrack, type Track } from './evaluationTracks.ts';

/**
 * How each track's input is written. JEPES: accomplishments under the three command input lines, by the names MCO
 * 1616.1 gives them, as Appendix E's dash bullets. The order sets no length; 1,000 keeps it readable. FITREP: billet
 * accomplishments for the MRO worksheet, by section, at Section C's 1,232 characters (NPS FITREP bulletin, 2025).
 */
export function narrativeConfig(track: Track) {
  if (track === 'fitrep') {
    return {
      areas: FITREP_AREA_KEYS,
      labels: { 'Mission Accomplishment': 'MISSION', 'Individual Character': 'CHARACTER', Leadership: 'LEADERSHIP', 'Intellect and Wisdom': 'INTELLECT', 'Evaluation Responsibilities': 'EVALUATIONS' } as Record<string, string>,
      headers: { 'Mission Accomplishment': 'Mission Accomplishment', 'Individual Character': 'Individual Character', Leadership: 'Leadership', 'Intellect and Wisdom': 'Intellect and Wisdom', 'Evaluation Responsibilities': 'Fulfillment of Evaluation Responsibilities' } as Record<string, string>,
      names: FITREP_NAMES,
      fallbackArea: 'Mission Accomplishment',
      // Section C is one list of dash bullets: no headings to spend characters on.
      headings: false,
      limit: TRACKS.fitrep.narrativeLimit,
      track: 'fitrep' as const,
    };
  }
  return {
    areas: [...JEPES_CORE],
    labels: { 'Individual Character': 'CHARACTER', 'MOS / Mission Accomplishment': 'MISSION', Leadership: 'LEADERSHIP' } as Record<string, string>,
    headers: { 'Individual Character': 'Individual Character', 'MOS / Mission Accomplishment': 'MOS and/or Mission Accomplishment', Leadership: 'Leadership' } as Record<string, string>,
    // Courses and PME count toward a JEPES line, not a line of their own; they read as character, the Marine's own effort.
    names: { mission: 'MOS / Mission Accomplishment', leadership: 'Leadership', character: 'Individual Character', intellect: 'Individual Character' },
    fallbackArea: 'MOS / Mission Accomplishment',
    headings: true,
    limit: TRACKS.jepes.narrativeLimit,
    track: 'jepes' as const,
  };
}

interface EvalActivity extends EntryInput { notes?: string | null; end_date?: string | null; ongoing?: number | boolean | null }

/** How well an attribute is evidenced for the coming report, read from the strength of the entries that speak to it. */
export type EvidenceLevel = 'strong' | 'some' | 'thin' | 'none';
export const EVIDENCE_LEVELS: Record<EvidenceLevel, { label: string; tone: 'good' | 'accent' | 'warn' | 'bad' }> = {
  strong: { label: 'Strong', tone: 'good' }, some: { label: 'Some', tone: 'accent' }, thin: { label: 'Thin', tone: 'warn' }, none: { label: 'None', tone: 'bad' },
};
/** An entry is strong evidence at this many of the writer's five strength points (shared/writer/strength.ts). */
export const STRONG_ENTRY = 4;

export interface AttributeEvidence {
  attribute: string;
  level: EvidenceLevel;
  /** Entries in the period that speak to the attribute, and how many of them are strong. */
  entries: number;
  strong: number;
  /** The strongest entry, its points, and what it lacks. */
  best: { title: string; points: number; of: number; missing: string[] } | null;
  reason: string;
}

export interface SectionEvidence {
  key: string; title: string; section: string;
  /** Entries in the period tagged to the section by the Marine, work logged twice counted once. */
  tagged: number;
  /** Entries in the period that speak to any of the section's attributes. */
  entries: number;
  attributes: AttributeEvidence[];
  /** Attributes with no entry at all. */
  uncovered: string[];
  counts: Record<EvidenceLevel, number>;
}

const levelOf = (entries: number, strong: number): EvidenceLevel => (strong >= 2 ? 'strong' : strong === 1 ? 'some' : entries > 0 ? 'thin' : 'none');

/**
 * The entries that fall in the coming report's period: any day of the entry in it, so work begun before the period and
 * still going, or running across its start, counts (ADR-0018). An undated entry counts. A period end before its start
 * says nothing about the end, so only the start holds then.
 */
export function inPeriod<T extends { date?: string | null; end_date?: string | null; ongoing?: number | boolean | null }>(activities: T[], window: { from?: string | null; to?: string | null } = {}): T[] {
  const from = window.from || null;
  const to = window.to && (!from || window.to >= from) ? window.to : null;
  return activities.filter((a) => !a.date || covers('activities', a, from, to));
}

/**
 * Evidence strength for each attribute the Reporting Senior marks (ADR-0047), for the coming report: the entries in its
 * period that the narrative writer (shared/writer/attributes.ts) reads as speaking to the attribute, each graded by the
 * writer's own five strength points, so Readiness, the badge and the Section C draft agree. Strong takes two entries
 * at four or five points, Some one, Thin has entries below four, None has none. An entry held back from the input (an
 * award for an earlier period, say) counts for none, and work logged twice counts once, by the draft's own rule.
 */
export function fitrepEvidence(activities: EvalActivity[] = [], window: { from?: string | null; to?: string | null } = {}): SectionEvidence[] {
  const cfg = narrativeConfig('fitrep');
  const period = inPeriod(activities, window);
  const facts = period.map((a) => ({ a, f: readEntry({ ...a, eval_area: mapAreaToTrack(a.eval_area, 'fitrep') }, { names: cfg.names, areas: cfg.areas, track: 'fitrep' }) }));
  // Routed to another block of the worksheet (PME, community involvement) is still evidence, not held by a rule.
  const evidence = ({ f }: { f: ReturnType<typeof readEntry> }) => !f.held || Boolean(f.held.route);
  const ruled = new Set(facts.filter((x) => !evidence(x)).map(({ f }) => f));
  markRepeats(facts.map(({ f }) => f), new Set());
  // Work logged twice is one entry in every count here.
  const once = facts.filter((x) => evidence(x) || ruled.has(x.f));
  const read = facts
    .filter(evidence)
    .map((x) => ({ ...x, s: strengthOf(x.f) }));
  return FITREP_SECTIONS.map((section) => {
    const tagged = once.filter(({ a }) => mapAreaToTrack(a.eval_area, 'fitrep') === section.key).length;
    const attributes = section.attributes.map((attr): AttributeEvidence => {
      const hits = read.filter(({ f }) => f.attributes.includes(attr)).sort((x, y) => y.s.points - x.s.points);
      const strong = hits.filter((h) => h.s.points >= STRONG_ENTRY).length;
      const level = levelOf(hits.length, strong);
      const top = hits[0];
      const best = top ? { title: top.a.title || '', points: top.s.points, of: top.s.of, missing: missingText(top.s) } : null;
      const reason = !hits.length ? 'Nothing logged in the period speaks to it.'
        : strong ? `${strong} of ${hits.length} ${hits.length === 1 ? 'entry is' : 'entries are'} at ${STRONG_ENTRY} or more of ${STRENGTH_MAX}.`
          : `${hits.length} ${hits.length === 1 ? 'entry' : 'entries'}, none yet at ${STRONG_ENTRY} of ${STRENGTH_MAX}.`;
      return { attribute: attr, level, entries: hits.length, strong, best, reason };
    });
    const entries = read.filter(({ f }) => f.attributes.some((a) => (section.attributes as readonly string[]).includes(a))).length;
    const counts: Record<EvidenceLevel, number> = { strong: 0, some: 0, thin: 0, none: 0 };
    for (const a of attributes) counts[a.level] += 1;
    return { key: section.key, title: section.title, section: section.section, tagged, entries, attributes, uncovered: attributes.filter((a) => a.entries === 0).map((a) => a.attribute), counts };
  });
}

export interface Recommendation {
  id: string; title: string; detail: string; effort: 'trivial' | 'low' | 'medium' | 'high'; category: string; kind: 'data' | 'heuristic' | 'official' | 'estimate'; priority: number;
  /** On the JEPES track (ADR-0046): what the next step adds to the estimate, or null when no table Vantage holds says. */
  points?: number | null;
  /** What is left on the step's line, at most. */
  upTo?: number;
  /** The figures the next step sets, for the what-if. */
  change?: Record<string, unknown>;
}
const rec = (o: Partial<Recommendation> & { id: string; title: string; detail: string; priority: number }): Recommendation => ({ effort: 'medium', category: 'FITREP', kind: 'heuristic', ...o });

const SECTION_A_SCORES = 'Section A, item 8 carries your PFT and CFT scores. MCO 1610.7B attaches no point value to them, but a low score is one more thing the rest of the report has to carry. That is coaching, not a policy rule.';

export function recommendFitrep(profile: Record<string, unknown> = {}, activityStats: { total?: number; withOutcome?: number } = {}, opts: { evidence?: SectionEvidence[]; daysToEnd?: number | null } = {}): Recommendation[] {
  const out: Recommendation[] = [];
  const { total = 0, withOutcome = 0 } = activityStats;
  const coverage = opts.evidence || [];
  const daysToEnd = opts.daysToEnd ?? null;

  if (daysToEnd !== null && daysToEnd <= 45 && daysToEnd >= 0) {
    out.push(rec({ id: 'period-end', kind: 'data', title: `Reporting period ends in ${daysToEnd} day${daysToEnd === 1 ? '' : 's'}`,
      detail: 'Your input reaches your reporting senior on the MRO worksheet (MROW). Copy the Section C draft from Analysis into its major accomplishments block, and the PME and other blocks beside it, before your RS sits down to write. An RS drafting from memory writes a weaker report than one drafting from your input.', effort: 'low', priority: 100 }));
  } else if (daysToEnd === null && profile.fitrep_period_end == null) {
    const annual = annualEnd(String(profile.rank_grade || ''));
    out.push(rec({ id: 'period-unset', kind: annual ? 'official' : 'data', title: 'Set when your reporting period ends',
      detail: `${annual ? `${annual.text} ` : 'Annual reports end on a date MCO 1610.7B, Appendix A, sets by grade; your admin section can confirm yours. '}A change of reporting senior or a transfer ends a period sooner. With the date set, Vantage counts down to it and reminds you on Today.`, effort: 'trivial', priority: 78 }));
  }
  // A section has evidence when anything logged speaks to one of its attributes, tagged there or not. Section H is
  // only marked for a Marine with evaluation duties, so an empty H is a question, not a gap.
  const evidenced = (s: SectionEvidence) => s.attributes.some((a) => a.entries > 0);
  const empty = coverage.filter((s) => s.section !== 'H' && !evidenced(s));
  if (total === 0 && coverage.length) {
    out.push(rec({ id: 'nothing-logged', kind: 'data', title: 'Nothing logged for this report yet',
      detail: 'Your RS marks fourteen attributes across Sections D to H. Log what you did as it happens, with the count and what came of it, and Vantage shows which attributes it gives evidence for.', effort: 'low', priority: 92 }));
  } else if (empty.length) {
    const list = empty.map((s) => `Section ${s.section}`);
    const named = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
    out.push(rec({ id: 'empty-sections', kind: 'data', title: `No evidence yet under ${named}`,
      detail: `${empty.map((s) => `${s.title}: ${s.attributes.map((a) => a.attribute).join(', ')}`).join('. ')}. A section with no evidence gets marked from impression, and impression regresses to the middle.`, effort: 'low', priority: 90 }));
  }
  const h = coverage.find((s) => s.section === 'H');
  if (total > 0 && h && !evidenced(h)) {
    out.push(rec({ id: 'section-H', kind: 'official', title: 'Section H: log the evaluations you were responsible for',
      detail: 'NAVMC 10835 marks “the extent to which this officer serving as a reporting official conducted, or required others to conduct, accurate, uninflated, and timely evaluations.” If you wrote FITREPs as reporting senior or reviewing officer, or conducted your Marines’ evaluations, log how many and whether they were on time. If you served in no such role, there is nothing to log here.', effort: 'trivial', priority: 72 }));
  }
  // Attributes still without evidence in sections that have some: the gaps an RS would notice.
  const thinAttrs = coverage.filter((s) => s.section !== 'H' && evidenced(s)).flatMap((s) => s.uncovered);
  if (total > 0 && thinAttrs.length) {
    const asks = thinAttrs.slice(0, 3).map((a) => `${a}: ${ATTRIBUTE_PROMPTS[a as Attribute]}`);
    out.push(rec({ id: 'thin-attributes', kind: 'data', title: `${thinAttrs.length} attribute${thinAttrs.length === 1 ? ' has' : 's have'} no supporting entry`,
      detail: `Nothing logged gives evidence for ${thinAttrs.join(', ')}. Worth logging, if you did it: ${asks.join('; ')}.`, effort: 'low', priority: 84 }));
  }
  // Attributes with entries, none of them strong yet: evidence an RS can see but not cite.
  const weak = coverage.flatMap((s) => s.attributes.filter((a) => a.level === 'thin').map((a) => a.attribute));
  if (total > 0 && weak.length) {
    const named = weak.length > 4 ? `${weak.slice(0, 4).join(', ')} and ${weak.length - 4} more` : weak.join(', ');
    out.push(rec({ id: 'thin-evidence', kind: 'data', title: `${weak.length} attribute${weak.length === 1 ? ' rests' : 's rest'} on thin evidence`,
      detail: `${named} ${weak.length === 1 ? 'has' : 'have'} entries, none at ${STRONG_ENTRY} of ${STRENGTH_MAX} strength points. Add the count and what came of it to the strongest, so your RS can cite it.`, effort: 'low', priority: 83 }));
  }
  if (total >= 5 && withOutcome / total < 0.7) {
    out.push(rec({ id: 'outcomes', kind: 'data', title: `Only ${shareOf(withOutcome, total, 0)}% of entries state an outcome`,
      detail: 'Section C lists results, not duties. "Managed the budget" is a billet description; "Closed the fiscal year with zero unresolved ULOs across $4.6M" is an accomplishment your RS can cite.', effort: 'low', priority: 82 }));
  }
  const pme = profile.pme_complete;
  if (pme == null || pme === '') {
    out.push(rec({ id: 'pme-unknown', kind: 'data', title: 'Enter your PME status',
      detail: 'Professional Military Education is one of the attributes in Section G. Enter where you stand for your grade so Vantage can plan around it.', effort: 'trivial', priority: 79 }));
  } else if (pme === 'none') {
    out.push(rec({ id: 'pme', kind: 'official', title: 'Complete or enroll in PME for your grade',
      detail: 'The PME attribute’s baseline on NAVMC 10835 includes having “completed or is enrolled in appropriate level of PME for grade and level of experience.” It also counts nonresident courses, civilian coursework and a personal reading program, so log what you study.', effort: 'high', priority: 80 }));
  } else if (pme === 'distance' && profile.rank_grade === 'E-5') {
    out.push(rec({ id: 'pme-sgt', kind: 'official', title: 'Sergeants: the distance program is part of PME for grade, not all of it',
      detail: 'MARADMIN 630/24: a Sergeant completes the Sergeants School Distance Education Program and either Sergeants School or the Sergeants School Seminar. Check that your record shows both.', effort: 'high', priority: 80 }));
  }
  const pft = Number(profile.pft_score) || 0;
  const cft = Number(profile.cft_score) || 0;
  // A score of spaces is no score (ADR-0045).
  const scored = (v: unknown) => v != null && String(v).trim() !== '';
  if (scored(profile.pft_score) && pft < 250) {
    out.push(rec({ id: 'fitness', title: `PFT ${pft} prints in Section A of the report`,
      detail: SECTION_A_SCORES, effort: 'high', priority: 76 }));
  } else if (scored(profile.cft_score) && cft < 250) {
    // With no PFT entered there is one score, and nothing to call it the weaker of.
    const both = scored(profile.pft_score);
    out.push(rec({ id: 'fitness-cft', title: both ? `CFT ${cft} is the weaker of your two recorded scores` : `CFT ${cft} prints in Section A of the report`,
      detail: `${both ? 'Same coaching logic as the PFT.' : SECTION_A_SCORES} Sprint work and course rehearsal move it fastest.`, effort: 'medium', priority: 74 }));
  }
  out.push(rec({ id: 'brief-rs', title: 'Book fifteen minutes with your RS before drafting starts',
    detail: 'The mark that matters is relative to every Marine your RS has ever reported on. The highest-leverage thing you control is what is in front of them when they write: your quantified input, early.', effort: 'trivial', priority: 70 }));
  return out.sort((a, b) => b.priority - a.priority);
}

/**
 * When an active-component annual report ends, for the grades a MARADMIN has confirmed since MCO 1610.7B. Other grades
 * follow Appendix A, which Vantage does not repeat until it is confirmed; the period ends on the month's last day.
 */
const ANNUAL_END: Record<string, { month: number; who: string; cite: string }> = {
  'E-9': { month: 6, who: 'Sergeants Major and Master Gunnery Sergeants', cite: 'MARADMIN 634/23' },
  'O-3': { month: 3, who: 'Captains', cite: 'MARADMIN 634/23' },
  'O-4': { month: 2, who: 'Majors', cite: 'MARADMIN 634/23' },
  'O-5': { month: 2, who: 'Lieutenant Colonels', cite: 'MARADMIN 634/23' },
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The next annual end date for a grade, when it is a confirmed one: the date, and the sentence that says where it is from. */
export function annualEnd(grade: string, now = new Date()): { date: string; text: string } | null {
  const rule = ANNUAL_END[grade];
  if (!rule) return null;
  let year = now.getFullYear();
  const last = (y: number) => new Date(y, rule.month, 0);
  if (last(year) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) year += 1;
  const d = last(year);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { date, text: `Annual reports for active-component ${rule.who} end on the last day of ${MONTHS[rule.month - 1]} (${rule.cite}); the next is ${date}.` };
}
