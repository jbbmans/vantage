import { DEFAULT_METRICS, valueType, type MetricsConfig } from '../constants.ts';
import { unitFor } from './units.ts';
import { formatNumber } from '../metrics.ts';
import { clauseOf, readEntry, unitIdentity, type AreaNames, type EntryInput, type Fact } from './facts.ts';
import { BAND, BAND_SPAN, byRank, weigh, type Tier, type Weighed } from './score.ts';
import { markRepeats } from './repeats.ts';
import { VERB_FORMS } from './lexicon.ts';
import { connectorFor, dollars, restSentence, sentenceFor, sentenceForGroup, spellOut, finish, type Density, type Format, type Group, type Track } from './realize.ts';
import { reviewWriting, type Review } from './review.ts';
import { BY_HAND, partSentence, partsOf, proposeThemes, sentenceForTheme, themeOf, type Theme, type ThemePart } from './themes.ts';
import { versionsFrom, wordingOf, type VersionId, type Wording } from './versions.ts';

/** Credit from the case histories: what the Marine researched, verified and resolved in the period. */
export interface CaseWork { researched: number; verified: number; resolved: number; procedures: string[] }

export interface WriterOptions {
  areas: readonly string[];
  labels: Record<string, string>;
  names: AreaNames;
  limit: number;
  periodLabel?: string;
  metrics?: MetricsConfig;
  /** "auto" writes in full and shortens a sentence only when that is what fits it. */
  density?: Density | 'auto';
  seed?: number;
  exclude?: readonly string[];
  pin?: readonly string[];
  /**
   * The groupings the Marine keeps (themes.ts): each names its statements by one entry apiece, joined with "~". Each is
   * written as one statement in place of its parts; an entry is in the first grouping that names it and no other.
   */
  themes?: readonly string[];
  /**
   * The versions the Marine chose (versions.ts): each a statement's key, "~" and the version. The statement is written
   * in those words and stays in the text, as one the Marine keeps does. A version the statement no longer has is
   * passed over, and the writer writes it as it would.
   */
  wording?: readonly string[];
  casework?: CaseWork | null;
  /** Entries on or after this day count as recent. */
  recentFrom?: string | null;
  /** Paragraph ("MISSION: …") or the dash bullets of MCO 1616.1 Appendix E, under a heading per area. */
  format?: Format;
  /** The heading over each area in bullet form. */
  headers?: Record<string, string>;
  /** Whether the text carries a heading (bullets) or label (paragraph) per area. Section C is one list with none. */
  headings?: boolean;
  /** Spell out standard acronyms on their first use. */
  spellOut?: boolean;
  track?: 'jepes' | 'fitrep';
}

/** An entry a rule keeps out of the input, and the rule. */
export interface Held { key: string; area: string; text: string; reason: string; basis: 'order' | 'guidance' | 'style' | 'data'; cite?: string; sources: string[]; route?: 'pme' | 'other' }

/** Why an entry the writer may use is not in the text. */
export const NO_ROOM = 'Did not fit';
export const TOO_LITTLE = 'Says too little to stand as a sentence';
export const ALIKE = 'Reads like a sentence already in the text';

/**
 * Where one entry of the period went, for the studio's list of sources: in a sentence, counted in its area's summary,
 * left out for room, for saying too little or for reading like another, left out by the Marine, or held by a rule.
 */
export interface SourceEntry {
  key: string;
  /** The entry's id, to link to it; null for one that has none. */
  id: string | null;
  area: string;
  date: string | null;
  /** The entry as the writer reads it: "Reconciled 30 ULOs". */
  text: string;
  status: 'written' | 'summed' | 'left' | 'excluded' | 'held';
  /** The sentence that speaks for it (written, summed), or the one that would (left). */
  sentence?: string;
  kind?: SentenceKind;
  /** How many entries that sentence speaks for. */
  of?: number;
  /** Left for want of room: the score of the sentence that waits, which says how near it came. */
  score?: number;
  /** Why it is not written, where the writer decided: no room, too little to say, said already, or the rule that holds it. */
  reason?: string;
  basis?: Held['basis'];
  cite?: string;
  route?: Held['route'];
  /** Left out by the Marine: the key that puts it back, its own or that of the total or group left out with it. */
  via?: string;
}

export type SentenceKind = 'entry' | 'group' | 'theme' | 'summary' | 'casework';

/**
 * A theme (themes.ts), offered by the record or kept by the Marine: what it reads, the statements it stands in place
 * of, and the outcomes among them it leaves out.
 */
export interface ThemeOffer {
  /** Its sentence's key once taken. */
  key: string;
  /** Its statements, each named by one of its entries: what the choices keep to take it. */
  spec: string;
  area: string;
  reason: string;
  text: string;
  /**
   * The statements it stands in place of, in the order the work began. `id` is the entry that names each in `spec`,
   * and `covers` every entry the statement speaks for (a total's entries), so another of them can name it instead.
   */
  parts: Array<{ key: string; id: string; text: string; covers: string[] }>;
  /** Outcomes its statements give that the one statement does not say. */
  unsaid: string[];
  sources: string[];
  /** Every entry it speaks for. */
  covers: string[];
  accepted: boolean;
}

/** A statement a theme can take that is in none: a total, or an entry that opens with what was done. `id` names it in a grouping. */
export interface Groupable { key: string; id: string; area: string; text: string }

export interface Sentence {
  key: string;
  area: string;
  kind: SentenceKind;
  text: string;
  sources: string[];
  /** The fact keys this sentence speaks for. */
  covers: string[];
  score: number;
  /** What its outcome says: 2 measured, 1 stated, 0 none (score.ts). */
  tier: Tier;
  reasons: string[];
  attribute: string | null;
  compact: boolean;
  pinned: boolean;
  hasResult: boolean;
  measured: boolean;
  verb: string | null;
  verbStrength: number | null;
  /**
   * Its versions when it has more than one (versions.ts), each as it would read in this place, acronyms spelled out as
   * the text spells them. `current` is the one written.
   */
  versions?: Array<{ id: VersionId; label: string; text: string; current: boolean }>;
  /** Whether the version written is one the Marine chose, which also keeps the statement in the text. */
  worded?: boolean;
  /** Left out for reading like a sentence of the text, whatever the room: that sentence's key. */
  alike?: string;
}

export interface WrittenNarrative {
  text: string; length: number; limit: number; fits: boolean; periodLabel?: string;
  /** Sentences written, and entries with no sentence of their own. */
  used: number; omitted: number;
  areas: Array<{ area: string; label: string; count: number; included: number; available: number; inferred: number }>;
  sentences: Sentence[];
  /** What was considered and left out, best first, so it can be swapped in. */
  left: Sentence[];
  /** Different work that served one result as one statement: the groupings the Marine keeps, then what the record offers. */
  themes: ThemeOffer[];
  /** The statements in no grouping that one could take. */
  groupable: Groupable[];
  /** Every entry of the period, in the order given, and where it went. */
  entries: SourceEntry[];
  facts: Fact[];
  /**
   * The entries read that the text may not use: those the Marine left out, alone or with a total or a group, and those
   * a rule holds. The ledger reads them, so a figure typed back in from one is known to be in the record.
   */
  setAside: Array<{ fact: Fact; why: 'excluded' | 'held' }>;
  review: Review;
  held: Held[];
  seed: number;
  density: Density | 'auto';
  format: Format;
  spellOut: boolean;
}

export interface Candidate {
  key: string; area: string; kind: SentenceKind; covers: string[]; sources: string[]; weighed: Weighed;
  full: string; compact: string; attribute: string | null; hasResult: boolean; measured: boolean; verb: string | null; verbStrength: number | null;
  /** The work and unit it counts ("reconciled|ulo"), so the rest of the area can say "31 more ULOs". */
  counted?: string | null;
  /** The entries the short form speaks for, when fewer than the full form's (a summary's counts alone). */
  compactSources?: string[];
  /** The entries a summary's figures include, by key, so an entry with no id is known by it too. */
  speaks?: string[];
  /** Every way it can be written (versions.ts), the full one first. A summary and the case histories have one. */
  versions?: Wording[];
  /** The version the Marine chose, once it is applied: `full` and `compact` are then both its words. */
  worded?: VersionId;
}

const wordsIn = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/);
const tokens = (s: string) => new Set(wordsIn(s).filter((w) => w.length > 2));
/** The figures a sentence gives, a quarter or a percentage among them, however short: "q1", "98", "14". */
const figuresIn = (s: string) => wordsIn(s).filter((w) => /\d/.test(w));
/** Each gives a figure the other does not: "Q1" and "98%" against "Q2" and "99%". */
function figuresApart(a: string, b: string): boolean {
  const x = figuresIn(a); const y = figuresIn(b);
  return x.some((w) => !y.includes(w)) && y.some((w) => !x.includes(w));
}
/**
 * Whether two sentences say one thing in nearly the same words. Figures of their own make them two pieces of work,
 * except where both count the same work ("Cleared 96 OCMTs", "Cleared 99 OCMTs"): the rest of a count is the area's
 * summary's to say.
 */
function similar(a: Candidate, b: Candidate): boolean {
  if (!(a.counted && a.counted === b.counted) && figuresApart(a.full, b.full)) return false;
  const x = tokens(a.full); const y = tokens(b.full);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / (x.size + y.size - both) >= 0.7;
}

/**
 * Work a total can add up: a count of things, people or time that the entry's own sentence makes the verb's object
 * ("Reconciled 14 ULOs …", "Trained 3 Marines …", "Volunteered 6 hours …"). Not "Checked on every Marine (6 Marines)"
 * or "Turned in excess equipment (38 items)": "Checked 6 Marines" and "Turned 38 items" would say what the Marine did
 * not.
 */
const objectCounts = new WeakMap<Fact, boolean>();
const countable = (f: Fact, seed: number, track: Track) => {
  if (!f.verb || !f.opener || !f.quantity || f.quantity.kind === 'measure') return false;
  // Where the count goes does not change with the wording or the track; the sentence is read once.
  if (!objectCounts.has(f)) objectCounts.set(f, sentenceFor(f, 'full', seed, track).startsWith(`${f.opener} ${formatNumber(f.quantity.n)} `));
  return objectCounts.get(f)!;
};
export const countedOf = (f: Fact, seed: number, track: Track) => (countable(f, seed, track) ? `${f.verb!.past}|${unitIdentity(f.quantity!.unit)}` : null);

/** The two the planner chooses between: the full version, and the compact one where the statement has one. */
const twoOf = (versions: Wording[]) => ({ full: versions[0].text, compact: versions.find((v) => v.id === 'compact')?.text ?? versions[0].text });

function entryCandidate(f: Fact, w: Weighed, seed: number, track: Track): Candidate {
  // A billet named instead of the work opens as weakly as "Helped" does.
  const opens = { verb: f.verb?.lemma ?? null, verbStrength: f.issues.some((i) => i.code === 'billet') ? 1 : f.verb?.strength ?? null };
  // Work with no outcome has none to lead with.
  const versions = versionsFrom((density, form) => sentenceFor(f, density, seed, track, form), opens, f.result ? undefined : ['action']);
  return {
    key: f.key, area: f.area, kind: 'entry', covers: [f.key], sources: f.sources, weighed: w, ...twoOf(versions), attribute: f.attribute,
    hasResult: Boolean(f.result), measured: !f.issues.some((i) => i.code === 'unmeasured' || i.code === 'vague'),
    ...opens, counted: countedOf(f, seed, track), versions,
  };
}

/**
 * Entries of the same work and unit, compiled: two or more "Reconciled … ULOs" are one total, always, never a sentence
 * each. A total that would add unlike dollars (obligated beside saved, or a kind that does not sum) is not built, and
 * each entry keeps its own figure.
 */
export function compileGroups(facts: Fact[], seed: number, track: Track): Group[] {
  const by = new Map<string, Fact[]>();
  for (const f of facts) {
    if (!countable(f, seed, track)) continue;
    const key = `group:${f.area}:${f.verb!.lemma}:${unitIdentity(f.quantity!.unit)}`;
    by.set(key, [...(by.get(key) || []), f]);
  }
  const out: Group[] = [];
  for (const [key, members] of by) {
    if (members.length < 2) continue;
    const paid = members.filter((m) => m.money?.summable);
    const types = new Set(paid.map((m) => m.money!.type));
    if (types.size > 1 || members.some((m) => m.money && !m.money.summable)) continue;
    const systems = new Set(members.map((m) => m.system));
    // The plural a person typed most often names the unit: "ULOs", not "ulos".
    const unitNames = members.map((m) => m.quantity!.unit);
    const unit = unitNames.sort((a, b) => unitNames.filter((u) => u === b).length - unitNames.filter((u) => u === a).length)[0];
    out.push({
      key, members, verbPast: members[0].verb!.past, unit, n: members.reduce((n, m) => n + m.quantity!.n, 0),
      money: types.size === 1 ? paid.reduce((n, m) => n + m.money!.amount, 0) : 0,
      paidN: types.size === 1 ? paid.reduce((n, m) => n + m.quantity!.n, 0) : 0,
      moneyType: types.size === 1 ? [...types][0] : null,
      system: systems.size === 1 ? [...systems][0] : null,
    });
  }
  return out;
}

function groupCandidate(g: Group, weights: Map<string, Weighed>, seed: number, track: Track): Candidate {
  const members = g.members.map((m) => weights.get(m.key)!);
  // The best member and a little for each more, never above its band: a total of work with no outcome stays below a
  // measured outcome, however many entries it adds up.
  const best = [...members].sort(byRank)[0];
  const score = Math.round(Math.min(best.score + 0.5 * (members.length - 1), BAND[best.tier] + BAND_SPAN) * 10) / 10;
  const first = g.members[0];
  const opens = { verb: first.verb?.lemma ?? null, verbStrength: first.verb?.strength ?? null };
  const versions = versionsFrom((density, form) => sentenceForGroup(g, density, seed, track, form), opens, g.members.some((m) => m.result) ? undefined : ['action']);
  return {
    key: g.key, area: first.area, kind: 'group', covers: g.members.map((m) => m.key), sources: g.members.flatMap((m) => m.sources),
    weighed: { score, tier: best.tier, reasons: [`${g.members.length} entries of the same work, compiled`, ...new Set(members.flatMap((w) => w.reasons).filter((r) => /outcome/.test(r) && r !== 'no outcome'))] },
    ...twoOf(versions), attribute: first.attribute, hasResult: g.members.some((m) => m.result), measured: true, ...opens,
    counted: countedOf(first, seed, track), versions,
  };
}

export interface RestContext { facts: Fact[]; metrics: MetricsConfig; seed: number; track: Track; exclude: Set<string> }

/**
 * The rest of an area: counted work and money that has no sentence of its own, once two or more entries are left, said
 * in one sentence that opens with a verb. Only what no chosen sentence says, so no figure is claimed twice; "more" when
 * a sentence already counts the same work ("Reconciled 31 more ULOs"). Only work a total can add up (`countable`) and
 * dollars that sum; the sentence names only the entries a figure in it comes from, and none is written for one entry.
 */
export function restCandidate(area: string, rest: Fact[], said: Set<string>, ctx: RestContext): Candidate | null {
  if (rest.length < 2) return null;
  const counts = new Map<string, { past: string; unit: string; n: number; facts: Fact[] }>();
  const money = new Map<string, { amount: number; facts: Fact[] }>();
  const addMoney = (f: Fact) => {
    const type = f.money!.type || '';
    const was = money.get(type) ?? { amount: 0, facts: [] };
    money.set(type, { amount: was.amount + f.money!.amount, facts: [...was.facts, f] });
  };
  for (const f of rest) {
    const key = countedOf(f, ctx.seed, ctx.track);
    if (key) {
      const was = counts.get(key) ?? { past: f.verb!.past, unit: f.quantity!.unit, n: 0, facts: [] };
      was.n += f.quantity!.n;
      was.facts.push(f);
      counts.set(key, was);
    } else if (f.money?.summable) addMoney(f);
  }
  const parts: string[] = [];
  const counted: string[] = [];
  // The entries a figure comes from, for each form; the studio's card lists them.
  const from = new Set<Fact>();
  const fromCounted = new Set<Fact>();
  for (const [key, c] of [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 3)) {
    const part = `${c.past} ${formatNumber(c.n)} ${said.has(key) ? 'more ' : ''}${unitFor(c.unit, c.n)}`;
    counted.push(part);
    for (const f of c.facts) { from.add(f); fromCounted.add(f); }
    // Dollars of one kind ride on their count, in the word every sentence of that kind uses; the rest by kind below.
    const paid = c.facts.filter((f) => f.money?.summable);
    const types = new Set(paid.map((f) => f.money!.type));
    const joint = paid.length && types.size === 1 ? connectorFor([...types][0], true, ctx.seed, c.facts[0].verb) : null;
    if (joint && !joint.tail) { parts.push(`${part} ${joint.word} ${dollars(paid.reduce((n, f) => n + f.money!.amount, 0), 'full', ctx.track)}`); continue; }
    for (const f of paid) addMoney(f);
    parts.push(part);
  }
  // Money by its kind's own verb ("obligated $40K"); a kind with no verb of its own is not said.
  for (const [type, m] of [...money.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 2)) {
    const verb = String(valueType(type, ctx.metrics)?.verb || '').toLowerCase();
    if (VERB_FORMS.get(verb)?.form !== 'past') continue;
    parts.push(`${verb} ${dollars(m.amount, 'full', ctx.track)}`);
    for (const f of m.facts) from.add(f);
  }
  if (from.size < 2) return null;
  const full = restSentence(parts);
  if (!full) return null;
  // Short of room, the counts alone ("Reconciled 14 ULOs and corrected 6 rejects."), when they still speak for two.
  const short = fromCounted.size >= 2 ? restSentence(counted) : null;
  return {
    key: `summary:${area}`, area, kind: 'summary', covers: [], sources: [...from].flatMap((f) => f.sources), weighed: { score: 0.5, tier: 0, reasons: ['the rest of this area, said once'] },
    full, compact: short ?? full, attribute: null, hasResult: false, measured: true, verb: null, verbStrength: null,
    compactSources: short ? [...fromCounted].flatMap((f) => f.sources) : undefined,
    speaks: [...from].map((f) => f.key),
  };
}

function caseworkCandidate(c: CaseWork, area: string): Candidate | null {
  if (!c.researched && !c.verified && !c.resolved) return null;
  const procs = c.procedures.length ? ` (${c.procedures.slice(0, 3).join(', ')})` : '';
  const after: string[] = [];
  if (c.verified) after.push(`recorded ${formatNumber(c.verified)} verified ${c.verified === 1 ? 'outcome' : 'outcomes'}`);
  if (c.resolved) after.push(`resolved ${formatNumber(c.resolved)} ${c.resolved === 1 ? 'document' : 'documents'}`);
  const lead = c.researched ? `Researched ${formatNumber(c.researched)} ${c.researched === 1 ? 'document' : 'documents'}${procs}` : `Worked documents${procs}`;
  const text = finish(after.length ? `${lead}; ${after.join(' and ')}` : lead);
  // Verified and resolved cases are measured outcomes; research alone is work with no outcome yet.
  const tier: Tier = c.verified || c.resolved ? 2 : 0;
  const score = Math.round((BAND[tier] + Math.min(2, Math.log10(c.researched + 1))) * 10) / 10;
  return {
    key: 'casework', area, kind: 'casework', covers: ['casework'], sources: ['casework'],
    weighed: { score, tier, reasons: ['from your document histories', ...(c.verified ? [`${c.verified} verified outcomes`] : [])] },
    full: text, compact: text, attribute: 'Performance', hasResult: Boolean(c.verified || c.resolved), measured: true, verb: 'research', verbStrength: 2,
  };
}

interface Chosen { c: Candidate; compact: boolean; pinned: boolean }

interface Layout { areas: readonly string[]; labels: Record<string, string>; headers: Record<string, string>; headings: boolean; format: Format; spell: boolean }

function assemble(chosen: Chosen[], layout: Layout): { text: string; ordered: Chosen[]; texts: Map<string, string> } {
  const { areas } = layout;
  const ordered: Chosen[] = [];
  for (const area of areas) {
    let mine = chosen.filter((x) => x.c.area === area);
    if (!mine.length) continue;
    const rank = (x: Chosen) => (x.c.kind === 'casework' ? 0 : x.c.kind === 'summary' ? 2 : 1);
    mine = mine.sort((a, b) => rank(a) - rank(b) || byRank(a.c.weighed, b.c.weighed));
    // Two sentences in a row that open with the same verb read as a list; the next one with a different verb goes between.
    for (let i = 1; i < mine.length; i += 1) {
      if (mine[i].c.verb && mine[i].c.verb === mine[i - 1].c.verb) {
        const j = mine.findIndex((x, k) => k > i && x.c.verb !== mine[i - 1].c.verb && x.c.kind !== 'summary');
        if (j > 0) [mine[i], mine[j]] = [mine[j], mine[i]];
      }
    }
    ordered.push(...mine);
  }
  // Acronyms are spelled out once, in reading order, so the text that is measured is the text that is shown.
  const base = ordered.map((x) => (x.compact ? x.c.compact : x.c.full));
  const final = layout.spell ? spellOut(base) : base;
  const texts = new Map(ordered.map((x, i) => [x.c.key, final[i]]));
  const blocks: string[] = [];
  for (const area of areas) {
    const mine = ordered.filter((x) => x.c.area === area).map((x) => texts.get(x.c.key)!);
    if (!mine.length) continue;
    const lines = mine.map((t) => `-${t}`).join('\n');
    blocks.push(layout.format === 'bullets'
      ? (layout.headings ? `${layout.headers[area] || area}\n${lines}` : lines)
      : (layout.headings ? `${layout.labels[area] || area.toUpperCase()}: ${mine.join(' ')}` : mine.join(' ')));
  }
  const text = layout.format === 'bullets' ? blocks.join('\n').trim() : blocks.join(' ').replace(/\s{2,}/g, ' ').trim();
  return { text, ordered, texts };
}

type Strategy = 'value' | 'density';

function select(cands: Candidate[], opts: WriterOptions, layout: Layout, strategy: Strategy, ctx: RestContext): Chosen[] {
  const density = opts.density ?? 'auto';
  const pin = new Set(opts.pin || []);
  const chosen: Chosen[] = [];
  const covered = new Set<string>();
  const length = () => assemble(chosen, layout).text.length;
  // A sentence the Marine keeps is never refused for reading like another: keeping it says it is work of its own.
  const overlaps = (c: Candidate, pinned: boolean) => c.covers.some((k) => covered.has(k)) || chosen.some((x) => x.c.key === c.key || (!pinned && c.kind !== 'summary' && similar(x.c, c)));
  const tryAdd = (c: Candidate, pinned = false): boolean => {
    if (overlaps(c, pinned)) return false;
    // A version the Marine chose is the one form the statement has; the text-wide density does not change it.
    const forms: boolean[] = c.worded ? [false] : density === 'compact' ? [true] : density === 'full' && !pinned ? [false] : [false, true];
    for (const compact of forms) {
      chosen.push({ c, compact, pinned });
      if (length() <= opts.limit || pinned) { for (const k of c.covers) covered.add(k); return true; }
      chosen.pop();
    }
    return false;
  };

  // What the Marine keeps goes in first, whatever the room: a pinned statement, and one whose version they chose.
  for (const c of cands) if (pin.has(c.key) || c.worded) tryAdd(c, true);
  // Every area with work in it gets its best sentence before any area gets a second.
  for (const area of opts.areas) {
    const best = cands.filter((c) => c.area === area && c.kind !== 'summary').sort((a, b) => byRank(a.weighed, b.weighed));
    // Not with a line that says next to nothing: an empty area is a finding the Marine can act on, filler is not.
    for (const c of best) if ((c.weighed.score >= 1 || pin.has(c.key)) && tryAdd(c)) break;
  }
  // Then what says the most: for the space it takes, or outright. writeNarrative tries both and keeps the better.
  const rank = strategy === 'density' ? (c: Candidate) => c.weighed.score / c.full.length : (c: Candidate) => c.weighed.score;
  // A sentence that says next to nothing ("Helped with the close out") is offered back rather than used as filler.
  // An outcome first, whatever the strategy: a short line with no outcome never takes the place of one with one.
  const rest = cands.filter((c) => c.kind !== 'summary' && (c.weighed.score >= 1 || pin.has(c.key))).sort((a, b) => b.weighed.tier - a.weighed.tier || rank(b) - rank(a));
  for (const c of rest) tryAdd(c);
  // What is counted or paid and still has no sentence is said once, per area; what a sentence says is never said again.
  for (const area of opts.areas) {
    if (ctx.exclude.has(`summary:${area}`)) continue;
    const rest = ctx.facts.filter((f) => f.area === area && !covered.has(f.key) && (countable(f, ctx.seed, ctx.track) || f.money?.summable));
    const said = new Set(chosen.filter((x) => x.c.area === area && x.c.counted).map((x) => x.c.counted!));
    const c = restCandidate(area, rest, said, ctx);
    // "Always keep" holds for the summary as for any sentence.
    if (c) tryAdd(c, pin.has(c.key));
  }
  // Pinned sentences can push the text over; what is not pinned goes first, weakest first.
  while (length() > opts.limit) {
    const drop = chosen.filter((x) => !x.pinned).sort((a, b) => byRank(b.c.weighed, a.c.weighed))[0];
    if (!drop) break;
    chosen.splice(chosen.indexOf(drop), 1);
  }
  return chosen;
}

const toSentence = (c: Candidate, compact: boolean, pinned: boolean, text?: string): Sentence => ({
  key: c.key, area: c.area, kind: c.kind, text: text ?? (compact ? c.compact : c.full), sources: [...new Set(compact && c.compactSources ? c.compactSources : c.sources)], covers: c.covers,
  score: c.weighed.score, tier: c.weighed.tier, reasons: c.weighed.reasons, attribute: c.attribute, compact, pinned, hasResult: c.hasResult, measured: c.measured,
  verb: c.verb, verbStrength: c.verbStrength, ...(c.worded ? { worded: true } : {}),
});

/**
 * What every output starts from: the entries read, the same work logged twice held once, the rules' holds, and each
 * weight. `every` is each entry given, in the order given, those the Marine left out among them.
 */
export interface Prepared { read: Fact[]; facts: Fact[]; held: Held[]; weights: Map<string, Weighed>; every: Fact[] }

/**
 * Reads the entries the one way every output uses (the narrative, the package, the record's bullet and badge): each is
 * read and cleaned, work logged twice is held once (repeats.ts), what a rule keeps out is held with the rule, and the
 * rest are weighed against each other. A kept (pinned) entry is never held.
 */
export function prepareEntries(entries: EntryInput[], o: { names: AreaNames; areas: readonly string[]; metrics?: MetricsConfig; track?: Track; pin?: readonly string[]; exclude?: readonly string[]; recentFrom?: string | null; seed?: number }): Prepared {
  const metrics = o.metrics ?? DEFAULT_METRICS;
  const track: Track = o.track ?? 'jepes';
  const exclude = new Set(o.exclude || []);
  const pins = new Set(o.pin || []);
  // An entry with no id is known by its title; two such entries with the same title are told apart by their order,
  // so neither takes the other's place (weights, areas and what is covered are all kept by key).
  const used = new Set<string>();
  const every = entries.map((e) => {
    const f = readEntry(e, { names: o.names, areas: o.areas, metrics, track });
    let key = f.key;
    if (!e.id) for (let n = 2; used.has(key); n += 1) key = `${f.key}#${n}`;
    used.add(key);
    return key === f.key ? f : { ...f, key };
  });
  const read = every.filter((f) => !exclude.has(f.key));
  markRepeats(read, pins);
  // What a rule keeps out (required annual training) is set aside with the rule, never written and never lost.
  const held: Held[] = read.filter((f) => f.held && !pins.has(f.key)).map((f) => ({ key: f.key, area: f.area, text: sentenceFor(f, 'full', o.seed ?? 0, track), reason: f.held!.reason, basis: f.held!.basis, cite: f.held!.cite, sources: f.sources, route: f.held!.route }));
  const facts = read.filter((f) => !f.held || pins.has(f.key));
  const peakByUnit = new Map<string, number>();
  for (const f of facts) if (f.quantity?.kind === 'item') peakByUnit.set(f.quantity.unit.toLowerCase(), Math.max(peakByUnit.get(f.quantity.unit.toLowerCase()) || 0, f.quantity.n));
  const weights = new Map(facts.map((f) => [f.key, weigh(f, { peakByUnit, recentFrom: o.recentFrom })]));
  return { read, facts, held, weights, every };
}

/**
 * A grouping the Marine keeps as a candidate: weighed as a compiled total is, by its best member and a little for each
 * more, never above that member's band. It speaks for every entry in it, so none of them is written again.
 */
function themeCandidate(t: Theme, weights: Map<string, Weighed>, seed: number, track: Track): Candidate {
  const members = t.members.map((m) => weights.get(m.key)!);
  const best = [...members].sort(byRank)[0];
  const score = Math.round(Math.min(best.score + 0.5 * (members.length - 1), BAND[best.tier] + BAND_SPAN) * 10) / 10;
  const first = t.members[0];
  const opens = { verb: first.verb?.lemma ?? null, verbStrength: first.verb?.strength ?? null };
  // A group is its parts in the order the work began, the outcome with the part that gives it: full or compact, no more.
  const versions = versionsFrom((density) => sentenceForTheme(t, density, seed, track), opens, ['action']);
  return {
    key: t.key, area: t.area, kind: 'theme', covers: t.members.map((m) => m.key), sources: t.members.flatMap((m) => m.sources),
    weighed: { score, tier: best.tier, reasons: [`${t.parts.length} statements grouped by you${t.reason === BY_HAND ? '' : `: ${t.reason.charAt(0).toLowerCase()}${t.reason.slice(1)}`}`] },
    ...twoOf(versions), attribute: first.attribute, hasResult: Boolean(t.closing), measured: t.members.some((m) => Boolean(m.quantity || m.money)), ...opens, versions,
  };
}

/**
 * The groupings the Marine keeps, read against the record as it is: a statement is in the first that names it and no
 * other, and one that still holds two statements is a theme. One the record would offer keeps the record's reason.
 */
function takeThemes(specs: readonly string[], parts: ThemePart[]): Theme[] {
  const offers = specs.length ? proposeThemes(parts) : [];
  const free = new Set(parts);
  const out: Theme[] = [];
  for (const spec of specs) {
    const t = themeOf(spec, parts.filter((p) => free.has(p)));
    if (!t) continue;
    for (const p of t.parts) free.delete(p);
    const offered = offers.find((o) => o.parts.length === t.parts.length && o.parts.every((p) => t.parts.includes(p)));
    out.push(offered ? { ...t, reason: offered.reason } : t);
  }
  return out;
}

/** What the list of sources is read from: the text as written, what was left, the holds, and what the Marine left out. */
interface Went {
  written: Sentence[]; left: Sentence[]; held: Held[];
  /** The entries each summary written speaks for, by entry key. */
  summed: ReadonlyMap<string, string>;
  /** The keys the Marine left out, and the entries that went with a total or a group left out, each with that key. */
  excluded: ReadonlySet<string>; leftWith: ReadonlyMap<string, string>;
}

/**
 * Where every entry went, in the order the entries were given. One entry has one answer: left out by the Marine first,
 * then a rule's hold, then the sentence that speaks for it, then the summary that counts it, then what was left.
 */
function entriesOf(every: Fact[], w: Went): SourceEntry[] {
  const said = new Map<string, Sentence>();
  for (const s of w.written) if (s.kind !== 'summary') for (const k of s.covers) said.set(k, s);
  const waiting = new Map<string, Sentence>();
  for (const s of w.left) for (const k of s.covers) if (!waiting.has(k)) waiting.set(k, s);
  const heldBy = new Map(w.held.map((h) => [h.key, h]));
  return every.map((f): SourceEntry => {
    const base = { key: f.key, id: f.sources[0] ?? null, area: f.area, date: f.date ?? null, text: clauseOf(f) };
    if (w.excluded.has(f.key)) return { ...base, status: 'excluded', via: f.key };
    const withIt = w.leftWith.get(f.key);
    if (withIt) return { ...base, status: 'excluded', via: withIt };
    const h = heldBy.get(f.key);
    if (h) return { ...base, status: 'held', reason: h.reason, basis: h.basis, ...(h.cite ? { cite: h.cite } : {}), ...(h.route ? { route: h.route } : {}) };
    const s = said.get(f.key);
    if (s) return { ...base, status: 'written', sentence: s.key, kind: s.kind, of: s.covers.length };
    const sum = w.summed.get(f.key);
    if (sum) return { ...base, status: 'summed', sentence: sum, kind: 'summary' };
    const next = waiting.get(f.key);
    // A sentence the writer would not use as filler says too little, and one like another is said once; the rest had no room.
    const reason = next && next.score < 1 ? TOO_LITTLE : next?.alike ? ALIKE : NO_ROOM;
    return { ...base, status: 'left', ...(next ? { sentence: next.key, kind: next.kind, of: next.covers.length, score: next.score } : {}), reason };
  });
}

/** The candidates an area offers, compiled: a total for each kind of work done more than once, a sentence for the rest. */
export function candidatesOf(facts: Fact[], weights: Map<string, Weighed>, groups: Group[], seed: number, track: Track): Candidate[] {
  const grouped = new Set(groups.flatMap((g) => g.members.map((m) => m.key)));
  return [
    ...facts.filter((f) => !grouped.has(f.key)).map((f) => entryCandidate(f, weights.get(f.key)!, seed, track)),
    ...groups.map((g) => groupCandidate(g, weights, seed, track)),
  ];
}

/**
 * Writes the narrative: reads every entry, weighs it, and fills the character limit with what says the most about the
 * work, area by area. The same work is one total, said once (compileGroups); the rest of an area is summed in one
 * sentence when it does not fit. Each sentence keeps the entries it came from, its score and the reasons for it.
 */
export function writeNarrative(entries: EntryInput[], opts: WriterOptions): WrittenNarrative {
  const metrics = opts.metrics ?? DEFAULT_METRICS;
  const seed = opts.seed ?? 0;
  const exclude = new Set(opts.exclude || []);
  const format: Format = opts.format ?? 'paragraph';
  const track: Track = opts.track ?? 'jepes';
  const prepared = prepareEntries(entries, { names: opts.names, areas: opts.areas, metrics, track, pin: opts.pin, exclude: opts.exclude, recentFrom: opts.recentFrom, seed });
  const { read, held, weights } = prepared;
  let facts = prepared.facts;
  // Leaving a total out leaves its work out; keeping one of its entries keeps the total.
  let groups = compileGroups(facts, seed, track);
  const dropped = new Set(groups.filter((g) => exclude.has(g.key)).flatMap((g) => g.members.map((m) => m.key)));
  // Each entry that went with a total or a group left out, and the key that would put it back (the list of sources).
  const leftWith = new Map(groups.filter((g) => exclude.has(g.key)).flatMap((g) => g.members.map((m): [string, string] => [m.key, g.key])));
  if (dropped.size) { facts = facts.filter((f) => !dropped.has(f.key)); groups = groups.filter((g) => !exclude.has(g.key)); }
  const pin = new Set(opts.pin || []);
  for (const g of groups) if (g.members.some((m) => pin.has(m.key))) pin.add(g.key);
  const areas = [...opts.areas];
  for (const f of facts) if (!areas.includes(f.area)) areas.push(f.area);
  const o: WriterOptions = { ...opts, areas, pin: [...pin] };
  const layout: Layout = { areas, labels: opts.labels, headers: opts.headers || {}, headings: opts.headings ?? true, format, spell: Boolean(opts.spellOut) };

  // Themes: different work that served one result. A grouping the Marine keeps is written as one statement in place
  // of its parts. Leaving one out leaves its work out, as with a total; keeping one of its entries keeps it.
  let parts = partsOf(facts, groups);
  const kept = takeThemes(opts.themes || [], parts);
  const gone = new Set(kept.filter((t) => exclude.has(t.key)).flatMap((t) => t.members.map((m) => m.key)));
  for (const t of kept) if (exclude.has(t.key)) for (const m of t.members) leftWith.set(m.key, t.key);
  if (gone.size) {
    facts = facts.filter((f) => !gone.has(f.key));
    groups = groups.filter((g) => !g.members.some((m) => gone.has(m.key)));
    parts = parts.filter((p) => !p.members.some((m) => gone.has(m.key)));
  }
  const accepted = kept.filter((t) => !exclude.has(t.key));
  const themed = new Set(accepted.flatMap((t) => t.members.map((m) => m.key)));
  for (const t of accepted) if (t.members.some((m) => pin.has(m.key)) || t.parts.some((p) => pin.has(p.key))) pin.add(t.key);
  o.pin = [...pin];
  const cands = [
    ...candidatesOf(facts, weights, groups, seed, track).filter((c) => !c.covers.every((k) => themed.has(k))),
    ...accepted.map((t) => themeCandidate(t, weights, seed, track)),
  ];
  const casework = opts.casework ? caseworkCandidate(opts.casework, opts.names.mission) : null;
  if (casework && !exclude.has(casework.key)) cands.push(casework);
  // The versions the Marine chose. Such a statement has the one form, in those words, and opens with that form's verb.
  // A statement with one version has nothing to choose, so a choice left from when it had more is passed over.
  const chose = wordingOf(opts.wording);
  for (const c of cands) {
    const v = c.versions && c.versions.length > 1 ? c.versions.find((x) => x.id === chose.get(c.key)) : undefined;
    if (v) Object.assign(c, { full: v.text, compact: v.text, verb: v.verb, verbStrength: v.verbStrength, worded: v.id });
  }

  // Two plans, kept by what they say: each entry's weight counts once if a sentence speaks for it. Picked by what says
  // the most for its space, or by what says the most outright.
  const rest: RestContext = { facts, metrics, seed, track, exclude };
  const plans = (['density', 'value'] as const).map((strategy) => select(cands, o, layout, strategy, rest));
  const value = (chosen: Chosen[]) => {
    const covered = new Set(chosen.flatMap((x) => x.c.covers));
    let v = 0;
    for (const f of facts) if (covered.has(f.key)) v += weights.get(f.key)!.score;
    if (casework && covered.has('casework')) v += casework.weighed.score;
    // Three sentences in one area opening with the same verb read as a list.
    const openers = new Map<string, number>();
    for (const x of chosen) if (x.c.verb && x.c.kind !== 'summary') openers.set(`${x.c.area}|${x.c.verb}`, (openers.get(`${x.c.area}|${x.c.verb}`) || 0) + 1);
    const repeats = [...openers.values()].reduce((t, k) => t + Math.max(0, k - 2), 0);
    // A full sentence says a little more than its compact form; a fuller page a little more than a sparse one.
    return v - repeats * 0.6 - chosen.filter((x) => x.compact).length * 0.15 + assemble(chosen, layout).text.length / 10000;
  };
  const chosen = plans.reduce((a, b) => (value(b) > value(a) + 1e-9 ? b : a));

  const { text, ordered, texts } = assemble(chosen, layout);
  // Each statement's versions as they would read in its place: an acronym spelled out where the text first uses it,
  // which the sentences before it decide.
  const base = ordered.map((x) => (x.compact ? x.c.compact : x.c.full));
  const inPlace = (i: number, words: string) => (layout.spell ? spellOut([...base.slice(0, i), words])[i] : words);
  const sentences = ordered.map((x, i): Sentence => {
    // "Always keep" is the pin's alone; a chosen version holds its statement too and is marked as its own (`worded`).
    const s = toSentence(x.c, x.compact, pin.has(x.c.key), texts.get(x.c.key));
    const versions = x.c.versions && x.c.versions.length > 1 ? x.c.versions : null;
    return versions ? { ...s, versions: versions.map((v) => ({ id: v.id, label: v.label, text: inPlace(i, v.text), current: v.text === base[i] })) } : s;
  });
  const coveredKeys = new Set(sentences.flatMap((s) => s.covers));
  // What was considered and did not fit, best first. A total's entries are never offered on their own: the work is said once.
  const left = cands
    .filter((c) => c.kind !== 'summary' && !chosen.some((x) => x.c.key === c.key) && c.covers.some((k) => !coveredKeys.has(k)))
    .sort((a, b) => byRank(a.weighed, b.weighed))
    .map((c): Sentence => {
      // An area's summary is chosen once its entries were passed over, so none was passed over for reading like it.
      const like = chosen.find((x) => x.c.kind !== 'summary' && similar(x.c, c));
      return { ...toSentence(c, false, false), ...(like ? { alike: like.c.key } : {}) };
    });

  const omitted = facts.filter((f) => !coveredKeys.has(f.key)).length;
  const areaRows = areas
    .map((area) => {
      const mine = facts.filter((f) => f.area === area);
      return {
        area, label: opts.labels[area] || area.toUpperCase(), count: mine.length,
        included: sentences.filter((s) => s.area === area && s.kind !== 'summary').length,
        available: cands.filter((c) => c.area === area && c.kind !== 'summary').length,
        inferred: mine.filter((f) => f.areaInferred).length,
      };
    })
    .filter((a) => a.count || sentences.some((s) => s.area === a.area));

  // The groupings kept, then what the record offers among the statements in none, each with what it stands in place
  // of. Both in the order of the areas, then of the work.
  const free = parts.filter((p) => !themed.has(p.members[0].key));
  const began = (t: Theme) => t.members.map((m) => m.date || '').sort()[0] || '';
  const inOrder = (a: Theme, b: Theme) => areas.indexOf(a.area) - areas.indexOf(b.area) || began(a).localeCompare(began(b)) || a.key.localeCompare(b.key);
  const offer = (t: Theme, taken: boolean): ThemeOffer => ({
    key: t.key, spec: t.spec, area: t.area, reason: t.reason, text: sentenceForTheme(t, 'full', seed, track),
    parts: t.parts.map((p) => ({ key: p.key, id: t.named.get(p.key)!, text: partSentence(p, seed, track), covers: p.members.map((m) => m.key) })),
    unsaid: t.unsaid, sources: [...new Set(t.members.flatMap((m) => m.sources))], covers: t.members.map((m) => m.key), accepted: taken,
  });
  const themes = [...[...accepted].sort(inOrder).map((t) => offer(t, true)), ...proposeThemes(free).sort(inOrder).map((t) => offer(t, false))];
  const groupable: Groupable[] = free.map((p) => ({ key: p.key, id: p.members[0].key, area: p.members[0].area, text: partSentence(p, seed, track) }));

  // Where every entry went. A summary speaks for the entries its figures add up: fewer of them in its short form.
  const summed = new Map<string, string>();
  for (const x of ordered) {
    if (x.c.kind !== 'summary') continue;
    const short = x.compact ? x.c.compactSources : undefined;
    const keys = short ? facts.filter((f) => f.area === x.c.area && f.sources.some((id) => short.includes(id))).map((f) => f.key) : x.c.speaks || [];
    for (const k of keys) summed.set(k, x.c.key);
  }
  const entriesWent = entriesOf(prepared.every, { written: sentences, left, held, summed, excluded: exclude, leftWith });
  const went = new Map(entriesWent.map((e) => [e.key, e.status]));
  const setAside = prepared.every.flatMap((fact) => { const why = went.get(fact.key); return why === 'excluded' || why === 'held' ? [{ fact, why }] : []; });

  const written = {
    text, length: text.length, limit: opts.limit, fits: text.length <= opts.limit, periodLabel: opts.periodLabel, used: sentences.length, omitted,
    areas: areaRows, sentences, left, themes, groupable, entries: entriesWent, facts, setAside, held, seed, density: opts.density ?? 'auto', format, spellOut: Boolean(opts.spellOut),
  };
  return { ...written, review: reviewWriting(written, { areas: opts.areas, labels: opts.labels, names: opts.names, track: opts.track ?? 'jepes', facts: read }) };
}
