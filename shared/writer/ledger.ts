import type { CaseWork, Sentence } from './compose.ts';
import { unitIdentity, type Fact } from './facts.ts';
import { LEADING_MARKER, NAMED_BY_NUMBER } from './lexicon.ts';

/**
 * The ledger of figures (docs/product/REDESIGN_PLAN.md, part 3): every figure a text states, each with the entries it
 * comes from, or marked as one nothing in the record supports. It reads the text as written, so it serves the writer's
 * own text, a hand edit and a draft from anywhere else alike. Pure: no clock, no database.
 *
 * A figure is supported when an entry states it (its quantity, its dollars, its people, or a figure in its own words);
 * when the writer wrote it in a sentence of its own, which says which entries it added up; when entries of one kind
 * add up to it (the same unit, or the same kind of dollars: all of them, one area's, or one verb's); or when it is one
 * of the case-history counts. A figure the text rounds ("$48.3K") is held to its own rounding and no looser.
 */
export type FigureKind = 'money' | 'percent' | 'count';

/** A figure as a text states it. `slack` is how far a source may stand from it: what the text's own rounding hides. */
export interface Figure { text: string; at: number; kind: FigureKind; value: number; slack: number }

export interface LedgerLine extends Figure {
  how: 'entry' | 'total' | 'casework' | 'none';
  /** The entries it comes from; none for a case-history count or a figure nothing supports. */
  sources: string[];
  /** For a total, what adds up to it: "ULOs across 3 entries". */
  of?: string;
  /** Its entry, or each entry of its total, is in the record but not in the text: the Marine left it out, or a rule holds it. */
  apart?: 'excluded' | 'held';
}

export interface Ledger { lines: LedgerLine[]; unsupported: LedgerLine[] }

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, billion: 1e9 };
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const INTEGER = '(\\d{1,3}(?:,\\d{3})+|\\d+)';
const MONEY = new RegExp(`\\$\\s?${INTEGER}(\\.\\d+)?(?:\\s?(k|mm|m|b|thousand|million|billion)\\b)?`, 'gi');
// A hyphen before a number joins it to what stands before ("F-18", "3-5 days", "-5"). The hyphen that closes a sign the
// evaluation text prints does not: the tolerance "+/-5%" and the arrow that points back, "3<-22".
const JOINED_BEFORE = '(?<!\\+/|<)-';
const PERCENT = new RegExp(`(?<![\\w$.,/:]|${JOINED_BEFORE})${INTEGER}(\\.\\d+)?\\s?(?:%|percent\\b)`, 'gi');
// A colon shuts a number out only inside a time ("08:30"): "including 30: cleared the backlog" states a count.
// A hyphen after a number joins it to a word or a score ("14-day", "22-3"); the arrow the evaluation text prints ("22->3") does not.
const NUMBER = new RegExp(`(?<![\\w$.,/]|${JOINED_BEFORE})(?<!\\d:)${INTEGER}(\\.\\d+)?(?![\\w/]|-(?!>)|:\\d|,\\d|\\.\\d|\\s?%|\\s?percent\\b)`, 'g');
const ONES: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS: Record<string, number> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
// A number in words counts something only when a word follows it: "thirty ULOs", not "one-on-one" or "two-way".
// From one hundred up a number in words is not read at all: "two hundred", "two hundred and five", "one thousand twenty".
const LARGE = '(?:hundred|thousand|million|billion)';
const LARGE_AFTER = new RegExp(`^\\s+${LARGE}\\b`, 'i');
// After digits the scale word ends a figure in digits ("$3 million and twelve Marines"): what follows is read.
const LARGE_BEFORE = new RegExp(`(?<![\\d.]\\s?)\\b${LARGE}(?:\\s+and)?\\s+$`, 'i');
// Tens and ones typed with a space are one number, as with a hyphen, and the writer sets them as one (TENS_AND_ONES in
// facts.ts). Where the pair counts nothing ("closed all twenty five."), its tens word is no count of its own; a ones
// word joined to the next word by a hyphen belongs to that word ("twenty five-mile hikes" is 20 hikes).
const ONES_WORDS = Object.keys(ONES).join('|');
const WORDS = new RegExp(`\\b(?:(${Object.keys(TENS).join('|')})(?:[- ](${ONES_WORDS})|(?! (?:${ONES_WORDS})\\b(?!-)))|(${Object.keys(ONES).slice(1).join('|')}|${Object.keys(TEENS).join('|')}))(?=\\s+[A-Za-z])`, 'gi');
/**
 * A number after one of these names something (a year, an MOS, a room, an order, a day of the month): it is not a count.
 * The name stands on the number's own line, and a full stop between them is an abbreviation's ("para. 3", "Dec. 11"):
 * "Closed the lot. 3 audits passed." ends a sentence and counts audits.
 */
const NAMED = new RegExp(`(?:\\b(?:${NAMED_BY_NUMBER}|${MONTH})[^\\S\\n]*|\\b(?:bldg|rm|para|encl|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.[^\\S\\n]*|#\\s*)$`, 'i');
const DATE_AFTER = new RegExp(`^\\s*${MONTH}\\b`, 'i');
const CLOCK = /^(?:[01]\d|2[0-3])[0-5]\d$/;
const TIME = '(?:(?:[01]?\\d|2[0-3]):[0-5]\\d|(?:[01]\\d|2[0-3])[0-5]\\d)';
// The second time of a pair follows a first that is itself a time of day: "0800 to 1600", "8:30 and 1600", not "300 to 1200".
const PAIRED = `\\b${TIME}\\s+(?:and|to)\\s+`;
const TIME_BEFORE = new RegExp(`(?:\\b(?:at|by|from|until|till|before|after|between|through|thru)\\s+|${PAIRED})$`, 'i');
/** Words that end in "s" and are no plural noun, as the writer's own reading of an outcome has them (lexicon.ts). */
const NOT_PLURAL = '(?:as|is|was|has|its|this|thus|plus|us|his|yes|does|unless|always|perhaps|whereas|besides|towards|afterwards|sometimes|status|bonus|focus|basis)';
const PLURAL = `(?!${NOT_PLURAL}\\b)[a-z]*[a-rt-z]s\\b`;
// A plural noun straight after a number is the thing it counts: "2000 rounds", "1200 documents".
const COUNTED = new RegExp(`^\\s+${PLURAL}`, 'i');
// The hour of a time of day is not hours counted: "at 1600 hours", "0800 to 1600 hours". "By 1200 hours" may be either, and is checked.
const HOURS = '(?:hours|hrs)\\b';
const HOUR_AFTER = new RegExp(`^\\s+${HOURS}`, 'i');
const HOUR_BEFORE = new RegExp(`(?:\\b(?:at|until|till)\\s+|${PAIRED})$`, 'i');
// The far end of a range makes it a range of counts when it is no time of day ("from 1200 to 300") or counts something
// itself ("from 1200 to 1000 documents"). "And" joins two ends only after "between": "by 1600 and 12 Marines" is no range.
const FAR_END = `\\s+(?:(?!${TIME}\\b)\\d|\\d[\\d,]*\\s+(?!${HOURS})${PLURAL})`;
const TO_A_COUNT = new RegExp(`^\\s+to${FAR_END}`, 'i');
const AND_A_COUNT = new RegExp(`^\\s+and${FAR_END}`, 'i');
const BETWEEN = /\bbetween\s+$/i;

const numberOf = (int: string, frac?: string) => Number(int.replace(/,/g, '') + (frac || ''));
const half = (frac?: string) => 0.5 * 10 ** -(frac ? frac.length - 1 : 0);

/** Every figure a text states: dollars, percentages and counts. Dates, years, times, codes, references and list numbers are not figures. */
export function figuresIn(text: string): Figure[] {
  const out: Figure[] = [];
  const taken: Array<[number, number]> = [];
  for (const m of text.matchAll(MONEY)) {
    const scale = m[3] ? SCALE[m[3].toLowerCase()] : 1;
    // Whole dollars may stand for cents rounded away; a scaled figure for everything under its last place.
    out.push({ text: m[0], at: m.index, kind: 'money', value: numberOf(m[1], m[2]) * scale, slack: half(m[2]) * scale });
    taken.push([m.index, m.index + m[0].length]);
  }
  for (const m of text.matchAll(PERCENT)) {
    out.push({ text: m[0], at: m.index, kind: 'percent', value: numberOf(m[1], m[2]), slack: half(m[2]) });
    taken.push([m.index, m.index + m[0].length]);
  }
  for (const m of text.matchAll(NUMBER)) {
    const at = m.index;
    const end = at + m[0].length;
    if (taken.some(([a, b]) => at < b && end > a)) continue;
    // The number of a list item ("1.", "2)", "(3)") opens its line and counts nothing; "14 ULOs reconciled" has no marker.
    const line = text.lastIndexOf('\n', at - 1) + 1;
    if (at < line + (LEADING_MARKER.exec(text.slice(line, end + 2))?.[0].length ?? 0)) continue;
    // A time or a code ("0800"), a year, a name ("MOS 3451", "FY 26", "Dec 11") or a day before its month ("11 DEC").
    if (m[1].length > 1 && m[1].startsWith('0')) continue;
    const after = text.slice(end, end + 48);
    const before = text.slice(Math.max(0, at - 24), at);
    const hour = !m[2] && CLOCK.test(m[1]);
    // A year or a time is skipped only where it counts nothing: "in 2026" and "at 1600 hours", not "2000 rounds".
    const counts = COUNTED.test(after) && !(hour && HOUR_AFTER.test(after) && HOUR_BEFORE.test(before));
    if (!m[2] && /^(?:19|20)\d\d$/.test(m[1]) && !counts) continue;
    if (NAMED.test(before) || DATE_AFTER.test(after)) continue;
    // A time of day written as four digits: "by 1600", "0800 to 1600".
    if (hour && TIME_BEFORE.test(before) && !counts && !(BETWEEN.test(before) ? AND_A_COUNT : TO_A_COUNT).test(after)) continue;
    out.push({ text: m[0], at, kind: 'count', value: numberOf(m[1], m[2]), slack: m[2] ? half(m[2]) : 0 });
  }
  for (const m of text.matchAll(WORDS)) {
    if (LARGE_AFTER.test(text.slice(m.index + m[0].length, m.index + m[0].length + 12)) || LARGE_BEFORE.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
    const value = m[1] ? TENS[m[1].toLowerCase()] + (m[2] ? ONES[m[2].toLowerCase()] : 0) : (ONES[m[3].toLowerCase()] ?? TEENS[m[3].toLowerCase()]);
    out.push({ text: m[0], at: m.index, kind: 'count', value, slack: 0 });
  }
  return out.sort((a, b) => a.at - b.at);
}

const IN_WORDS_LARGE = new RegExp(`\\b(?:${[ONES, TEENS, TENS].flatMap(Object.keys).join('|')})\\s+${LARGE}\\b`, 'i');
/**
 * Whether words state a figure at all, checked or not. A number in words from one hundred up ("saved two hundred
 * hours") is left out of the ledger, and is still a figure to a writer that must not drop one.
 */
export const statesFigure = (text: string): boolean => figuresIn(text).length > 0 || IN_WORDS_LARGE.test(text);

/** A figure the record states, and under what it may be added to others of its kind. */
interface Stated { kind: FigureKind; value: number; sources: string[]; area: string; verb: string | null; sum?: string; label?: string }

function statedBy(f: Fact): Stated[] {
  const base = { sources: f.sources, area: f.area, verb: f.verb?.lemma ?? null };
  const out: Stated[] = [];
  if (f.quantity) {
    const percent = /^%|^percent/i.test(f.quantity.unit);
    out.push({ ...base, kind: percent ? 'percent' : 'count', value: f.quantity.n, ...(percent ? {} : { sum: `unit:${unitIdentity(f.quantity.unit)}`, label: f.quantity.unit }) });
  }
  if (f.money) out.push({ ...base, kind: 'money', value: f.money.amount, ...(f.money.summable && f.money.type ? { sum: `money:${f.money.type}`, label: 'dollars' } : {}) });
  if (f.people) out.push({ ...base, kind: 'count', value: f.people });
  // What the entry says in its own words: "cut processing time 40 percent", "briefed 14 Marines".
  for (const words of [f.rest, f.result, f.purpose]) for (const g of figuresIn(words || '')) out.push({ ...base, kind: g.kind, value: g.value });
  return out;
}

interface Total { kind: FigureKind; value: number; sources: string[]; of: string }

/** The totals the record supports: like figures across every entry, across one area, and across one verb. */
function totalsOf(stated: Stated[]): Total[] {
  const sets = new Map<string, Stated[]>();
  for (const s of stated) {
    if (!s.sum) continue;
    for (const key of [s.sum, `${s.sum}|area:${s.area}`, ...(s.verb ? [`${s.sum}|verb:${s.verb}`] : [])]) sets.set(key, [...(sets.get(key) || []), s]);
  }
  const out: Total[] = [];
  for (const members of sets.values()) {
    if (members.length < 2) continue;
    const value = Math.round(members.reduce((n, m) => n + m.value, 0) * 100) / 100;
    out.push({ kind: members[0].kind, value, sources: [...new Set(members.flatMap((m) => m.sources))], of: `${members[0].label} across ${members.length} entries` });
  }
  // The narrowest first, so a figure is credited to the fewest entries that add up to it.
  return out.sort((a, b) => a.sources.length - b.sources.length);
}

/** What the writer itself wrote: a figure in one of its sentences comes from that sentence's entries. */
type Written = Pick<Sentence, 'text' | 'sources' | 'covers' | 'kind'>;

/**
 * The ledger of a text against the record it was written from. `written` is the writer's own sentences, those it used
 * and those it left out, so a total the writer added up is credited to the entries it added.
 *
 * A figure inside a sentence that stands in the text as the writer wrote it comes from that sentence's entries and no
 * others, whatever else in the record holds the same number. Only words typed by hand are looked up over the whole
 * record.
 *
 * `setAside` is the entries read that the text may not use (left out by the Marine, or held by a rule). A typed figure
 * that only one of them states, or that only the entries left out add up to, is in the record, and is marked with why
 * its entries are not in the text.
 */
export function ledgerOf(text: string, facts: readonly Fact[], written: readonly Written[] = [], casework?: CaseWork | null, setAside: ReadonlyArray<{ fact: Fact; why: 'excluded' | 'held' }> = []): Ledger {
  const stated = facts.flatMap(statedBy);
  const apart = setAside.flatMap((x) => statedBy(x.fact).map((s) => ({ ...s, why: x.why })));
  const totals = totalsOf(stated);
  // A total left out leaves its entries out, and typed back in it is still what they add up to. Left-out entries are
  // added to each other only: never to an entry the text uses, and an entry a rule holds (work logged twice) to nothing.
  const leftOut = totalsOf(apart.filter((s) => s.why === 'excluded'));
  const wrote = written.flatMap((s) => figuresIn(s.text).map((f) => ({ ...f, sentence: s })));
  const near = (f: Figure, value: number) => Math.abs(f.value - value) <= f.slack + 1e-9;
  const cases = casework ? [casework.researched, casework.verified, casework.resolved].filter((n) => n > 0) : [];
  // Where each written sentence stands unchanged, those the text uses before those it left out.
  const standing = written.filter((s) => s.text).flatMap((s) => {
    const spans: Array<{ at: number; end: number; sentence: Written }> = [];
    for (let at = text.indexOf(s.text); at !== -1; at = text.indexOf(s.text, at + s.text.length)) spans.push({ at, end: at + s.text.length, sentence: s });
    return spans;
  });
  /** A figure of a standing sentence: an entry of the sentence states it, or its entries add up to it. */
  const inSentence = (f: Figure, s: Written): LedgerLine => {
    if (s.kind === 'casework') return { ...f, how: 'casework', sources: [] };
    const mine = (ids: readonly string[]) => [...new Set(ids)].filter((id) => s.sources.includes(id));
    const ofSentence = stated.filter((x) => x.sources.some((id) => s.sources.includes(id)));
    const own = ofSentence.filter((x) => x.kind === f.kind && near(f, x.value));
    if (own.length) return { ...f, how: 'entry', sources: mine(own.flatMap((x) => x.sources)) };
    const total = totalsOf(ofSentence).find((t) => t.kind === f.kind && near(f, t.value));
    if (total) return { ...f, how: 'total', sources: mine(total.sources), of: total.of };
    // A total of part of a group ("113 of them valued at $2.3M"), or a figure in the writer's words for one entry.
    return s.sources.length > 1 ? { ...f, how: 'total', sources: s.sources, of: `${s.sources.length} entries` } : { ...f, how: 'entry', sources: s.sources };
  };
  const lines = figuresIn(text).map((f): LedgerLine => {
    const here = standing.find((p) => f.at >= p.at && f.at + f.text.length <= p.end);
    if (here) return inSentence(f, here.sentence);
    const own = stated.filter((s) => s.kind === f.kind && near(f, s.value));
    if (own.length) return { ...f, how: 'entry', sources: [...new Set(own.flatMap((s) => s.sources))] };
    // The writer's own figure, as rounded as the writer wrote it or more: "$48,300" does not pass for its "$48.3K".
    const mine = wrote.find((w) => w.kind === f.kind && near(f, w.value) && f.slack >= w.slack - 1e-9);
    if (mine?.sentence.kind === 'casework') return { ...f, how: 'casework', sources: [] };
    if (mine) return mine.sentence.covers.length > 1
      ? { ...f, how: 'total', sources: mine.sentence.sources, of: `${mine.sentence.covers.length} entries the writer added up` }
      : { ...f, how: 'entry', sources: mine.sentence.sources };
    const total = totals.find((t) => t.kind === f.kind && near(f, t.value));
    if (total) return { ...f, how: 'total', sources: total.sources, of: total.of };
    if (f.kind === 'count' && cases.some((n) => near(f, n))) return { ...f, how: 'casework', sources: [] };
    const aside = apart.filter((s) => s.kind === f.kind && near(f, s.value));
    if (aside.length) {
      // The entries of the reason the line gives, and no others: a left-out entry before one a rule holds.
      const why = aside.some((s) => s.why === 'excluded') ? 'excluded' : 'held';
      return { ...f, how: 'entry', sources: [...new Set(aside.filter((s) => s.why === why).flatMap((s) => s.sources))], apart: why };
    }
    const sum = leftOut.find((t) => t.kind === f.kind && near(f, t.value));
    if (sum) return { ...f, how: 'total', sources: sum.sources, of: sum.of, apart: 'excluded' };
    return { ...f, how: 'none', sources: [] };
  });
  return { lines, unsupported: lines.filter((l) => l.how === 'none') };
}
