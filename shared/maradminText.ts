/**
 * Reading a MARADMIN (ADR-0068). A message is naval message text: a header of slash-separated sets (MSGID, SUBJ, REF,
 * AMPN or NARR, POC) each ended by "//", then GENTEXT/REMARKS with numbered paragraphs. Nothing here is authoritative:
 * it finds what the message says so a reader can see whether it is about them, and the message itself is one press away.
 * Every function is pure and takes the message's plain text.
 */

export type MaradminDateKind = 'deadline' | 'effective' | 'ends';
export interface MaradminDate { kind: MaradminDateKind; date: string; text: string }
export interface MaradminReading {
  subject: string | null;
  /** The message's first numbered paragraph, its first sentence or two: in the message's words, not a summary of them. */
  purpose: string | null;
  refs: Array<{ id: string; text: string; maradmins: string[] }>;
  poc: string[];
  paragraphs: Array<{ n: number; text: string }>;
  /** MARADMINs this one cancels, or changes. */
  cancels: string[];
  changes: string[];
  /** Days the message sets, each with the sentence that sets it, soonest first. */
  dates: MaradminDate[];
  /** Pay grades it names (E1–E9, W1–W5, O1–O6), MOSs, and components; and whether it is addressed to every Marine. */
  grades: string[];
  mos: string[];
  components: string[];
  allMarines: boolean;
  releasedBy: string | null;
}

const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const MONTH = '(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)';
const SHORT_MONTH = '(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)';
// "6 June 2025", "06 JUN 25", "6 Jun. 2025", and "June 6, 2025". The decimals of a number are no day ("MCO 1610.7 May 2020").
const DAY_MONTH_YEAR = new RegExp(`(?<!\\d[.,])\\b(\\d{1,2})\\s+${MONTH}\\.?,?\\s+(\\d{4}|\\d{2})\\b`, 'gi');
const MONTH_DAY_YEAR = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'gi');
// As messages also write a day: "15FEB27", within a date-time group ("152359Z FEB 27"), and as eight digits ("20270215").
const GLUED = new RegExp(`\\b(\\d{1,2})${SHORT_MONTH}(\\d{4}|\\d{2})\\b`, 'gi');
const DATE_TIME_GROUP = new RegExp(`\\b(\\d{2})\\d{4}[A-Z]\\s+${SHORT_MONTH}\\s+(\\d{4}|\\d{2})\\b`, 'gi');
const EIGHT_DIGITS = /\b(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/g;

const iso = (y: number, m: number, d: number) => {
  const year = y < 100 ? 2000 + y : y;
  const day = new Date(Date.UTC(year, m - 1, d));
  if (day.getUTCFullYear() !== year || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) return null;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

interface DayAt { at: number; end: number; day: string }

/** Every calendar day a sentence names, with where it stands, in the order the sentence names them. */
function daysAt(sentence: string): DayAt[] {
  const found: DayAt[] = [];
  const add = (m: RegExpMatchArray, day: number, month: string, year: number) => {
    // In lower case "may" is the verb ("assigned to 1 may 25 percent of the time").
    if (month === 'may') return;
    const read = iso(year, MONTHS[month.slice(0, 3).toUpperCase()], day);
    if (read) found.push({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, day: read });
  };
  for (const m of sentence.matchAll(DAY_MONTH_YEAR)) add(m, Number(m[1]), m[2], Number(m[3]));
  for (const m of sentence.matchAll(MONTH_DAY_YEAR)) add(m, Number(m[2]), m[1], Number(m[3]));
  for (const m of sentence.matchAll(GLUED)) add(m, Number(m[1]), m[2], Number(m[3]));
  for (const m of sentence.matchAll(DATE_TIME_GROUP)) add(m, Number(m[1]), m[2], Number(m[3]));
  for (const m of sentence.matchAll(EIGHT_DIGITS)) {
    const read = iso(Number(m[1]), Number(m[2]), Number(m[3]));
    if (read) found.push({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, day: read });
  }
  // One stretch of text is one day: the first form to read it keeps it.
  const kept: DayAt[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!kept.length || f.at >= kept[kept.length - 1].end) kept.push(f);
  return kept;
}

/** Every calendar day a sentence names, in the order it names them. */
export const daysIn = (sentence: string): string[] => daysAt(sentence).map((f) => f.day);

const DEADLINE = /\b(?:not? later than|NLT|deadline|due (?:by|on|no later than|NLT)|must be (?:submitted|received|completed|postmarked)|submit(?:ted)? (?:by|no later than|NLT)|closes? (?:on|at)|close of business|COB|on or before)\b/i;
// "by 15 January 2027": the word directly before a day sets a deadline too.
const BY_THE_DAY = /\bby\s+(?:the\s+)?$/i;
const EFFECTIVE = /\beffective(?: date)?\b/i;
const ENDS = /\b(?:(?:is|will be) cancell?ed|cancell?ation date|expires? (?:on|at)?|remains? in effect until|self[- ]cancel)/i;

const BREAK = /(?<=[.;])\s+(?=[A-Z0-9(])|\s(?=\d{1,2}\.[a-z]?\.?\s)/g;
const DAY_AND_MONTH_BEFORE = new RegExp(`\\b\\d{1,2}\\s+${MONTH}\\.?,?$`, 'i');
const SHORT_MONTH_BEFORE = new RegExp(`\\b(?:${SHORT_MONTH}|SEPT)\\.$`, 'i');
const INITIALS_BEFORE = /(?:\b[A-Za-z]\.){2,}$/;
// A time of day ("8 a.m.") often ends a sentence. It does not where its zone, its day, or a word that ties one on follows; a
// tying word counts in capitals only, since "On" or "To" with one capital begins a sentence of its own.
const TIME_BEFORE = /\b[ap]\.m\.$/i;
const ZONE_AFTER = /^(?:[ECMP][SD]T\b|E\.S\.T\.|HST\b|AK[SD]T\b|UTC\b|GMT\b|Z(?:ULU)?\b|LOCAL\b|EASTERN\b|CENTRAL\b|MOUNTAIN\b|PACIFIC\b|U\.S\.|\(|\d)/i;
const TIE_AFTER = /^(?:ON|AT|OF|TO|UNTIL|THROUGH|AND|OR)\b/;

/**
 * The message split into sentences, so a day is read with the words around it and no others. A full stop inside a day is
 * no sentence end: the year that ends a sentence ("NLT 15 Feb 27. Late requests ..."), a shortened month ("6 Jun. 2027",
 * "Dec. 1, 2026"), nor are letters written with full stops ("11:59 p.m. EST on", "U.S. Eastern Time"), except a time
 * of day that nothing ties to what follows ("at 8 a.m. Submit packages ..."). A number after a day and month is that
 * day's year unless it is the next paragraph's own number.
 */
function sentences(text: string): string[] {
  const paragraphs = new Set<number>();
  let next = 1;
  for (const m of text.matchAll(/(?:^|\s)(\d{1,2})\.(?=\s+\S)/g)) {
    if (Number(m[1]) !== next) continue;
    paragraphs.add((m.index ?? 0) + m[0].length - m[1].length - 1);
    next += 1;
  }
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(BREAK)) {
    const at = m.index ?? 0;
    const after = at + m[0].length;
    const before = text.slice(Math.max(from, at - 40), at);
    const rest = text.slice(after, after + 40);
    const year = DAY_AND_MONTH_BEFORE.test(before) && /^(?:\d{4}|\d{2})\b/.test(rest) && !paragraphs.has(after);
    const monthDay = SHORT_MONTH_BEFORE.test(before) && /^\d{1,2},?\s+\d{4}\b/.test(rest);
    const timeEnds = TIME_BEFORE.test(before) && !ZONE_AFTER.test(rest) && !TIE_AFTER.test(rest);
    const initials = INITIALS_BEFORE.test(before) && !paragraphs.has(after) && !timeEnds;
    if (year || monthDay || initials) continue;
    out.push(text.slice(from, at));
    from = after;
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

const CUES: Array<[MaradminDateKind, RegExp]> = [['deadline', DEADLINE], ['ends', ENDS], ['effective', EFFECTIVE]];
const every = (cue: RegExp) => new RegExp(cue.source, 'gi');

/**
 * The kind the words before a day set, and where the first word of that kind stands. The word nearest the day governs,
 * except that an end outranks an effective date ("is cancelled effective 1 October 2026").
 */
function cueBefore(words: string): { kind: MaradminDateKind; at: number; end: number } | null {
  const all: Array<{ kind: MaradminDateKind; at: number; end: number }> = [];
  for (const [kind, cue] of CUES) for (const m of words.matchAll(every(cue))) all.push({ kind, at: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  const by = BY_THE_DAY.exec(words);
  if (by) all.push({ kind: 'deadline', at: by.index, end: words.length });
  if (!all.length) return null;
  const nearest = all.reduce((a, b) => (b.end > a.end ? b : a));
  const kind = nearest.kind === 'effective' && all.some((c) => c.kind === 'ends') ? 'ends' : nearest.kind;
  return { kind, at: Math.min(...all.filter((c) => c.kind === kind).map((c) => c.at)), end: nearest.end };
}

// What may stand between a word and the day it governs without parting them: a time and its zone ("NLT 2359 EST on"),
// and small words. What the word is said of may stand there too ("the deadline for submission is"), within one part of
// the sentence.
const TIME_WORDS = /\b\d{4}Z?\b|\b\d{1,2}:\d{2}\b|\b[ap]\.?m\.?(?=[\s,]|$)|\b(?:[ECMP][SD]T|E\.S\.T\.|HST|AK[SD]T|UTC|GMT|ZULU|LOCAL|EASTERN|CENTRAL|MOUNTAIN|PACIFIC|STANDARD|DAYLIGHT|TIME|HOURS?|HRS|U\.S\.)(?=[\s,.]|$)/gi;
const TIES = /^[\s,.:(-]*(?:(?:on|of|is|are|the|at|by|a|this|until)\b[\s,:-]*){0,3}$/i;
const SAID_OF = /\b(?:is|are|was|will be|shall be|of)\s*:?\s*$/i;
const NEW_PART = /[,;:]|\b(?:and|but|or)\b/i;
const bound = (between: string) => {
  const rest = between.replace(TIME_WORDS, ' ');
  return TIES.test(rest) || (SAID_OF.test(rest) && !NEW_PART.test(rest));
};

/** The first such word after a day, within its own clause. */
function cueAfter(words: string): MaradminDateKind | null {
  const clause = words.split(';')[0];
  let first: { kind: MaradminDateKind; at: number } | null = null;
  for (const [kind, cue] of CUES) {
    const at = clause.search(cue);
    if (at >= 0 && (!first || at < first.at)) first = { kind, at };
  }
  return first?.kind ?? null;
}

// A day that directly follows a comma or a joining word continues the day before it; "through" and its like close a span.
const JOINED = /(?:,|\b(?:and|or)\b)\s*$/i;
const SPAN_END = /(?:\b(?:through|thru|until|to)\b|[-\u2013])\s*$/i;
const SPAN_START = /\b(?:between|from)\s*$/i;

// "15 November 2026 is the deadline": words that name what a day is, directly after it, are that day's and no other's.
const NAMED_AFTER = /^\s*(?:is|are|was|will be|shall be)\s+(?:the|a|an)\s+(?:\w+\s+){0,2}?(deadline|due date|suspense date|effective date|cancell?ation date|expiration date)\b/i;
const kindNamed = (words: string): MaradminDateKind => (/effective/i.test(words) ? 'effective' : /cancel|expir/i.test(words) ? 'ends' : 'deadline');

/**
 * The kind each day of a sentence sets, read from the words that govern that day: those that name it directly after it
 * ("is the deadline"); failing those, the words between the day before it and itself; failing those, the day before it
 * where a comma or a joining word joins the two; failing that, the first such word after it that the next day does not
 * take. So "the board convenes on 12 January; packages are due NLT 1 December" sets one deadline, and the days that
 * say who is eligible set nothing. A word the next day takes is this day's as well where it does not stand with that
 * day and no new part of the sentence begins before it: "received after 15 January will not meet the deadline for the
 * board convening 1 February" cannot be told apart from its mirror image, so both days are read and the sooner is listed first.
 */
function kindsOf(sentence: string, found: DayAt[]): Array<MaradminDateKind | null> {
  const named = found.map((f, i) => NAMED_AFTER.exec(sentence.slice(f.end, found[i + 1]?.at ?? sentence.length)));
  const lead = found.map((f, i) => {
    const words = sentence.slice(i ? found[i - 1].end : 0, f.at);
    const taken = i ? named[i - 1]?.[0].length ?? 0 : 0;
    return taken ? `${' '.repeat(taken)}${words.slice(taken)}` : words;
  });
  const before = lead.map((words) => cueBefore(words));
  const governed: Array<MaradminDateKind | null> = [];
  found.forEach((f, i) => {
    const own = named[i];
    if (own) { governed.push(kindNamed(own[1])); return; }
    const mine = before[i];
    if (mine) { governed.push(mine.kind); return; }
    if (i && (JOINED.test(lead[i]) || SPAN_END.test(lead[i]))) {
      const last = governed[i - 1];
      governed.push(last === 'effective' && SPAN_END.test(lead[i]) ? 'ends' : last);
      return;
    }
    const next = before[i + 1];
    const shared = next && !bound(lead[i + 1].slice(next.end)) && !NEW_PART.test(lead[i + 1].slice(0, next.at));
    const upTo = next && !shared ? found[i].end + next.at : found[i + 1]?.at ?? sentence.length;
    governed.push(cueAfter(sentence.slice(f.end, upTo)));
  });
  // A window ("submitted between 1 Nov and 15 Nov") closes on its last day: the day it opens is no deadline.
  return governed.map((kind, i) => (kind === 'deadline' && SPAN_START.test(lead[i]) && i + 1 < found.length && !before[i + 1]
    && (JOINED.test(lead[i + 1]) || SPAN_END.test(lead[i + 1])) ? null : kind));
}

/** Days a deadline, an effective date or an end is set for, each with its sentence; soonest first, each day once per kind. */
export function datesIn(text: string): MaradminDate[] {
  const out: MaradminDate[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences(text)) {
    const found = daysAt(sentence);
    if (!found.length) continue;
    const kinds = kindsOf(sentence, found);
    found.forEach((f, i) => {
      const kind = kinds[i];
      if (!kind) return;
      const key = `${kind}:${f.day}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind, date: f.day, text: sentence.length > 240 ? `${sentence.slice(0, 237).trimEnd()}…` : sentence });
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Longest first, and each match is blanked once read, so "Staff Sergeant" is not read again as "Sergeant".
const GRADE_WORDS: Array<[RegExp, string[]]> = [
  [/\bMASTER GUNNERY SERGEANTS?\b|\bMGYSGTS?\b/gi, ['E9']],
  [/\bSERGEANTS? MAJOR\b|\bSGT\s?MAJS?\b/gi, ['E9']],
  [/\bFIRST SERGEANTS?\b|\b1STSGTS?\b/gi, ['E8']],
  [/\bMASTER SERGEANTS?\b|\bMSGTS?\b/gi, ['E8']],
  [/\bGUNNERY SERGEANTS?\b|\bGYSGTS?\b/gi, ['E7']],
  [/\bSTAFF SERGEANTS?\b|\bSSGTS?\b/gi, ['E6']],
  [/\bLANCE CORPORALS?\b|\bLCPLS?\b/gi, ['E3']],
  [/\bPRIVATES? FIRST CLASS\b|\bPFCS?\b/gi, ['E2']],
  [/\bSTAFF NONCOMMISSIONED OFFICERS?\b|\bSNCOS?\b/gi, ['E6', 'E7', 'E8', 'E9']],
  [/\bNONCOMMISSIONED OFFICERS?\b|\bNCOS?\b/gi, ['E4', 'E5']],
  [/\bSERGEANTS\b|\bSERGEANT\b(?! MAJOR)|\bSGTS?\b/gi, ['E5']],
  [/\bCORPORALS?\b|\bCPLS?\b/gi, ['E4']],
  [/\bPRIVATES\b|\bPVTS?\b/gi, ['E1']],
  [/\bCHIEF WARRANT OFFICERS?\b/gi, ['W2', 'W3', 'W4', 'W5']],
  [/\bCWO-?([2-5])S?\b/gi, []],
  [/\bWARRANT OFFICERS?\b/gi, ['W1']],
  [/\bLIEUTENANT COLONELS?\b|\bLTCOLS?\b/gi, ['O5']],
  [/\bSECOND LIEUTENANTS?\b|\b2NDLTS?\b/gi, ['O1']],
  [/\bFIRST LIEUTENANTS?\b|\b1STLTS?\b/gi, ['O2']],
  [/\bLIEUTENANTS\b/gi, ['O1', 'O2']],
  [/\bCOMPANY GRADE OFFICERS?\b/gi, ['O1', 'O2', 'O3']],
  [/\bFIELD GRADE OFFICERS?\b/gi, ['O4', 'O5', 'O6']],
  [/\bCAPTAINS?\b|\bCAPTS?\b/gi, ['O3']],
  [/\bMAJORS\b|\bMAJ\b/gi, ['O4']],
  [/\bCOLONELS?\b/gi, ['O6']],
  [/\b([EOW])-?([1-9])\b/gi, []],
];
const GRADE_ORDER = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'W1', 'W2', 'W3', 'W4', 'W5', 'O1', 'O2', 'O3', 'O4', 'O5', 'O6'];
// A wage statement is no warrant officer: "Form W-2", "W-2 statements", and a W-2 or W-4 where the words around it are of pay and tax.
const TAX_FORM = /\bFORMS?\s+W-?\d[A-Z]?\b|\bW-?\d[A-Z]?\s+(?:FORMS?|STATEMENTS?)\b/gi;
const W2 = /\bW-?[24][CS]?\b/gi;
const OF_PAY = /\b(?:TAX(?:ES)?|WAGES?|IRS|MYPAY|WITHHOLDING)\b/i;

/**
 * The pay grades a message names, by rank, by plural, by grade (E-5, E5) or by kind (NCOs), lowest first. A span names
 * every grade in it: "E-1 through E-5", "Corporals through Staff Sergeants", "Sergeants and below", "E6 and above".
 */
export function gradesIn(text: string): string[] {
  const whole = ` ${text} `.replace(TAX_FORM, (m) => ' '.repeat(m.length))
    .replace(W2, (m, at: number, all: string) => (OF_PAY.test(all.slice(Math.max(0, at - 60), at + m.length + 60)) ? ' '.repeat(m.length) : m));
  let rest = whole;
  const named: Array<{ at: number; end: number; grades: string[] }> = [];
  for (const [pattern, grades] of GRADE_WORDS) {
    rest = rest.replace(pattern, (match: string, ...more: unknown[]) => {
      const [a, b] = more as Array<string | undefined>;
      const at = more.find((v) => typeof v === 'number') as number;
      const read = grades.length ? grades : /^CWO/i.test(match) && a ? [`W${a}`] : typeof a === 'string' && typeof b === 'string' ? [`${a.toUpperCase()}${b}`] : [];
      if (read.length) named.push({ at, end: at + match.length, grades: read });
      return ' '.repeat(match.length);
    });
  }
  named.sort((x, y) => x.at - y.at);
  const found = new Set<string>();
  const place = (g: string) => GRADE_ORDER.indexOf(g);
  const span = (from: number, to: number) => { for (let i = from; i <= to; i += 1) if (GRADE_ORDER[i][0] === GRADE_ORDER[from][0]) found.add(GRADE_ORDER[i]); };
  named.forEach((n, i) => {
    const places = n.grades.map(place).filter((at) => at >= 0);
    n.grades.forEach((g) => found.add(g));
    if (!places.length) return;
    const [low, high] = [Math.min(...places), Math.max(...places)];
    const kind = GRADE_ORDER[low][0];
    const beyond = /^\s+(?:and|or)\s+(below|junior|lower|above|senior|higher)\b/i.exec(whole.slice(n.end))?.[1].toLowerCase();
    if (beyond) {
      if (/below|junior|lower/.test(beyond)) span(GRADE_ORDER.findIndex((g) => g[0] === kind), high);
      else span(low, GRADE_ORDER.length - 1);
    }
    const to = named[i + 1];
    const upTo = to ? to.grades.map(place).filter((at) => at >= 0) : [];
    if (to && upTo.length && /^\s*(?:through|thru|to|[-\u2013])\s*$/i.test(whole.slice(n.end, to.at)) && GRADE_ORDER[Math.max(...upTo)][0] === kind) span(low, Math.max(...upTo));
  });
  return GRADE_ORDER.filter((g) => found.has(g));
}

/** The MOSs a message names: four-digit codes listed after MOS, PMOS, BMOS or "military occupational specialty". */
export function mosIn(text: string): string[] {
  const found = new Set<string>();
  const lists = /\b(?:[PBAFN]?MOS\(S\)|[PBAFN]?MOS(?:S|'S)?\b|MILITARY OCCUPATIONAL SPECIALT(?:Y|IES)\b)[\s:(]*((?:\d{4}[A-Z]?\)?(?:(?:\s*(?:[,/&-]|\bAND\b|\bOR\b|\bTHROUGH\b))+\s*|\s+)?)+)/gi;
  // No occupational field begins with 20: such a number after a list is a year ("PMOS 3451 2027 BOARD").
  for (const m of text.matchAll(lists)) for (const code of m[1].matchAll(/\b(\d{4})[A-Z]?\b/g)) if (!code[1].startsWith('20')) found.add(code[1]);
  return [...found].sort();
}

const COMPONENTS: Array<[RegExp, string]> = [
  [/\bACTIVE COMPONENT\b/i, 'Active Component'],
  [/\bACTIVE RESERVE\b|\(AR\)/i, 'Active Reserve'],
  [/\bSELECTED MARINE CORPS RESERVE\b|\bSMCR\b/i, 'Selected Marine Corps Reserve'],
  [/\bINDIVIDUAL MOBILIZATION AUGMENTEES?\b|\bIMA\b/i, 'Individual Mobilization Augmentee'],
  [/\bINDIVIDUAL READY RESERVE\b|\bIRR\b/i, 'Individual Ready Reserve'],
];

// What joins the items of a list: a comma, "and", "&", or a comma and then one of those. Written so that it reads a
// stretch of text one way only: a long list is then read in one pass.
const JOIN = String.raw`\s*(?:,\s*(?:(?:AND\b|&)\s*)?|(?:\bAND\b|&)\s*)`;
// Numbers listed one after another: "128/25, 129/25, and 130/25", "128/25 AND MARADMIN 129/25".
const ONE_NUMBER = String.raw`(?:NO\.?\s*)?\d{3}[/-]\d{2}(?![/-]?\d|[A-Z])`;
const NUMBER_LIST = `(${ONE_NUMBER}(?:${JOIN}(?:MARADMINS?\\s+)?${ONE_NUMBER})*)`;
const numbersOf = (list: string) => [...list.matchAll(/(\d{3})[/-](\d{2})/g)].map((m) => `${m[1]}/${m[2]}`);
// Each message of a list: whether "and" joins it to the one before, and whether it carries its own "MARADMIN".
interface Member { number: string; and: boolean; own: boolean }
const MEMBER = new RegExp(`(?:^|(${JOIN}))(MARADMINS?\\s+)?${ONE_NUMBER}`, 'gi');
const membersOf = (list: string): Member[] => [...list.matchAll(MEMBER)].map((m, i) => ({ number: numbersOf(m[0])[0], and: /AND\b|&/i.test(m[1] ?? ''), own: !i || Boolean(m[2]) }));

/** MARADMIN numbers a passage names, as 123/25: the one after the word, and those listed with it. */
export const maradminsIn = (text: string) => [...new Set([...text.matchAll(new RegExp(`\\bMARADMINS?\\s+${NUMBER_LIST}`, 'gi'))].flatMap((m) => numbersOf(m[1])))];

// A set ends at "//". The two slashes of a web address ("HTTPS://") end nothing.
const END_MARK = /(?<!:)\/\//;

const between = (text: string, open: RegExp) => {
  const m = open.exec(text);
  if (!m) return null;
  const from = m.index + m[0].length;
  const end = text.slice(from).search(END_MARK);
  return text.slice(from, end < 0 ? undefined : from + end).trim();
};

function refsIn(header: string): MaradminReading['refs'] {
  // AMPN or NARR spells the references out: "REF A IS MARADMIN 229/24, CALENDAR YEAR ... REF B IS ...".
  const narr = between(header, /\b(?:AMPN|NARR)\//i);
  if (!narr) return [];
  const parts = narr.split(/\bREF(?:ERENCE)?\s+\(?([A-Z])\)?\s+(?:IS|ARE)\s+/i);
  const refs: MaradminReading['refs'] = [];
  for (let i = 1; i + 1 < parts.length; i += 2) {
    const text = parts[i + 1].replace(/[.,;\s]+$/, '').trim();
    refs.push({ id: parts[i].toUpperCase(), text, maradmins: maradminsIn(text) });
  }
  return refs;
}

/** The numbered paragraphs of the remarks: a number starts one only when it is the next number, so "2.a." and decimals do not. */
function paragraphsIn(remarks: string): MaradminReading['paragraphs'] {
  const starts: Array<{ n: number; at: number; body: number }> = [];
  let next = 1;
  for (const m of remarks.matchAll(/(?:^|\s)(\d{1,2})\.(?=\s+\S)/g)) {
    if (Number(m[1]) !== next) continue;
    starts.push({ n: next, at: m.index ?? 0, body: (m.index ?? 0) + m[0].length });
    next += 1;
  }
  if (!starts.length) return remarks.trim() ? [{ n: 1, text: remarks.trim() }] : [];
  return starts.map((s, i) => ({ n: s.n, text: remarks.slice(s.body, starts[i + 1]?.at ?? undefined).replace(/\s*\/\/\s*$/, '').trim() }));
}

/** The first sentence or two of paragraph 1, without its "Purpose." label. */
function purposeOf(paragraphs: MaradminReading['paragraphs']): string | null {
  const first = paragraphs[0]?.text.replace(/^(?:PURPOSE|SITUATION|BACKGROUND|GENERAL)\s*[.:]\s*/i, '').trim();
  if (!first) return null;
  let said = '';
  for (const s of first.split(/(?<=\.)\s+(?=[A-Z(])/)) { if (said.length >= 160) break; said = said ? `${said} ${s}` : s; }
  return said.length > 400 ? `${said.slice(0, 397).trimEnd()}…` : said;
}

// After a list, a verb makes its last message the subject of what follows: "cancels MARADMIN 128/25 and MARADMIN 200/26 remains in effect".
const NEW_CLAUSE = /^\s+(?:REMAINS?|IS|ARE|WILL|SHALL|STAYS?|CONTINUES?|WAS|WERE|HAS|HAVE|DOES|APPLIES|APPLY|PROVIDES?)\b/i;
// Before a list, a word that cites: "Per MARADMIN 200/26, MARADMIN 128/25 is hereby cancelled".
const CITED = /\b(?:PER|IAW|WITH|SEE|TO|BY|IN|UNDER|FROM)\s+$/i;
const NEXT_NAMED = /,\s*MARADMINS?\s+/i;
// Where a list is seen to end: at a stop or a comma, or at words that say when or how the cancelling is done.
const LIST_ENDS = /^\s*(?:$|[.;:)\]]|\/\/|,|\(|(?:EFFECTIVE|AS OF|DATED|IN (?:ITS|THEIR) ENTIRETY|IN (?:WHOLE|FULL)|IMMEDIATELY|UPON|ON|AND|OR|WHICH|BOTH|WITH|FOR|PER|DUE)\b)/i;

/**
 * The messages "is cancelled" or "are cancelled" is said of. A message that carries its own word begins a subject of
 * its own, and "is" has one subject: "amplifies MARADMIN 200/26, and MARADMIN 128/25 is hereby cancelled" cancels the
 * second only. A list has "and" before its last member only, so with "are" a second "and" earlier is where the subject
 * begins: "amplifies MARADMIN 200/26, and MARADMINs 128/25 and 129/25 are hereby cancelled".
 */
function subjectOf(members: Member[], singular: boolean): Member[] {
  if (singular) return members.slice(members.map((x) => x.own).lastIndexOf(true));
  const ands = members.flatMap((x, i) => (x.and ? [i] : []));
  return ands.length > 1 ? members.slice(ands[ands.length - 2]) : members;
}

/**
 * The MARADMINs a message's text says it cancels. Only a plain statement counts, since a message marked cancelled may
 * be set aside by its reader: "cancels (supersedes, rescinds) MARADMIN 128/25", every message of a list ("MARADMINs
 * 128/25, 129/25, and 130/25"), "MARADMIN 128/25 is hereby cancelled", or "cancels reference (a)" where that reference
 * is one MARADMIN. A MARADMIN merely mentioned in the same sentence is not one it cancels: not the one a new clause
 * begins with, and not the one a sentence cites or acts on before it names what is cancelled. Where the text does not
 * show which is meant, the message is left unmarked.
 */
function cancelledIn(remarks: string, refs: MaradminReading['refs']): string[] {
  const found: string[] = [];
  for (const m of remarks.matchAll(new RegExp(`\\b(?:CANCELS|SUPERSEDES|RESCINDS)\\s+(?:AND\\s+(?:CANCELS|SUPERSEDES|REPLACES)\\s+)?MARADMINS?\\s+${NUMBER_LIST}`, 'gi'))) {
    const members = membersOf(m[1]);
    const after = remarks.slice((m.index ?? 0) + m[0].length);
    // The last message begins what follows where a verb follows it, or, carrying its own word, where the list is not seen to end.
    const subjectOfNext = members.length > 1 && (NEW_CLAUSE.test(after) || (members[members.length - 1].own && !LIST_ENDS.test(after)));
    found.push(...(subjectOfNext ? members.slice(0, -1) : members).map((x) => x.number));
  }
  for (const m of remarks.matchAll(new RegExp(`\\bMARADMINS?\\s+${NUMBER_LIST}\\s*(IS|ARE)\\s+(?:HEREBY\\s+)?(?:CANCELL?ED|SUPERSEDED|RESCINDED)\\b`, 'gi'))) {
    const cited = CITED.test(remarks.slice(Math.max(0, (m.index ?? 0) - 12), m.index)) ? NEXT_NAMED.exec(m[1]) : null;
    found.push(...subjectOf(membersOf(cited ? m[1].slice(cited.index) : m[1]), /^is$/i.test(m[2])).map((x) => x.number));
  }
  // "cancels reference (a)", "references (a) and (b)", "REFS A AND B": each letter written as the first is, so a word after "and" is none.
  const letters = new RegExp(String.raw`\b(?:CANCELS|SUPERSEDES|RESCINDS)\s+REF(?:ERENCE)?S?\s+(?:(\([A-Z]\)(?:${JOIN}\([A-Z]\))*)|([A-Z](?![A-Z])(?:${JOIN}[A-Z](?=\s*(?:[.,;]|AND\b|&|$)))*))`, 'gi');
  for (const m of remarks.matchAll(letters)) {
    for (const letter of (m[1] ?? m[2]).matchAll(m[1] ? /\(([A-Z])\)/gi : /\b([A-Z])\b(?!\w)/gi)) {
      if (!m[1] && /^(?:AND)$/i.test(letter[1])) continue;
      const ref = refs.find((r) => r.id === letter[1].toUpperCase());
      if (ref?.maradmins.length === 1) found.push(ref.maradmins[0]);
    }
  }
  return found;
}

const RELEASED = /\bRELEASE AUTHORIZED BY\b/i;
// The rest of that line: an initial's full stop ("Jordan Q.") and a title's ("Lt.") do not end it, and its end mark does.
const RELEASE_LINE = /(?:[^.\n/]|\/(?!\/)|(?<=\b[A-Z])\.(?=\s)|(?<=\b(?:Gen|GEN|Lt|LT|Col|COL|Maj|MAJ|Brig|BRIG|Sgt|SGT|Capt|CAPT|Mr|MR|Ms|MS|Dr|DR|Jr|JR|Sr|SR))\.(?=\s)){0,240}\.?(?:\s*\/\/)?/y;

/** The line that releases a message: where it starts and ends in the text, and who it names. */
function releaseIn(text: string): { at: number; end: number; by: string } | null {
  const m = RELEASED.exec(text);
  if (!m) return null;
  RELEASE_LINE.lastIndex = m.index + m[0].length;
  const line = RELEASE_LINE.exec(text)?.[0] ?? '';
  return { at: m.index, end: m.index + m[0].length + line.length, by: line.replace(/\.?\s*(?:\/\/)?$/, '').trim() };
}

/** A point of contact named in a sentence is not whom the message names: from the words that say so to that sentence's end. */
const CONTACT = /\b(?:POINTS? OF CONTACT|POCS?)\b(?:[^.;]|(?<=\b[A-Z])\.)*/gi;
const CONTACT_PARAGRAPH = /^(?:POINTS? OF CONTACT|POCS?)\s*[.:]/i;

/** Reads a message: its title and, when Vantage holds it, its text. A message with no text is read from its title alone. */
export function readMaradmin(title: string, body: string | null): MaradminReading {
  const text = body || '';
  const remarksAt = text.search(/\b(?:GENTEXT\/REMARKS|RMKS)\//i);
  const header = remarksAt < 0 ? text : text.slice(0, remarksAt);
  const remarks = remarksAt < 0 ? '' : text.slice(remarksAt).replace(/^\s*(?:GENTEXT\/REMARKS|RMKS)\/\s*/i, '');
  const paragraphs = paragraphsIn(remarks);
  const subject = between(header, /\bSUBJ\//i) || null;
  const words = `${title} ${subject ?? ''} ${remarks}`;
  const refs = refsIn(header);
  const cancelsByTitle = /\bCANCEL+ATION OF\b|\bCANCEL+ATION IS ISSUED TO CANCEL\b/i.test(title) ? maradminsIn(title) : [];
  const release = releaseIn(remarks);
  // Whom the message names is read without its contacts and without the officer who released it.
  const named = paragraphs.reduce((kept, p) => (CONTACT_PARAGRAPH.test(p.text) ? kept.replace(p.text, () => ' ') : kept), remarks);
  const released = releaseIn(named);
  const naming = (released ? `${named.slice(0, released.at)} ${named.slice(released.end)}` : named).replace(CONTACT, (m) => ' '.repeat(m.length));
  return {
    subject,
    purpose: purposeOf(paragraphs),
    refs,
    poc: [...header.matchAll(/\bPOC\/([\s\S]*?)(?<!:)\/\//gi)].map((m) => m[1].replace(/\s*\/\s*/g, ' · ').replace(/\s+/g, ' ').trim()).filter(Boolean),
    paragraphs,
    cancels: [...new Set([...cancelsByTitle, ...cancelledIn(remarks, refs)])],
    changes: [...new Set([...`${title} ${subject ?? ''}`.matchAll(/\bCHANGE\s+\d+\s+TO\s+(?:THE\s+)?MARADMIN\s+(\d{3})[/-](\d{2})/gi)].map((m) => `${m[1]}/${m[2]}`))],
    dates: datesIn(remarks),
    grades: gradesIn(`${title} ${subject ?? ''} ${naming}`),
    mos: mosIn(words),
    components: COMPONENTS.filter(([p]) => p.test(words)).map(([, label]) => label),
    allMarines: /\bALL MARINES\b|\bALL COMMANDS\b|\bTHE TOTAL FORCE\b/i.test(words),
    releasedBy: release?.by || null,
  };
}

/**
 * The message text within a page or a feed's description: from its date-time group or first message set to the line
 * that releases it. Null when the text holds no naval message, as a feed's one-line description does not.
 */
export function messageTextIn(text: string): string | null {
  const start = text.search(/\b[RPOZ]\s?\d{6}Z\b|\bMSGID\/|\bSUBJ\//i);
  if (start < 0 || !/\bGENTEXT\/|\bRMKS\//i.test(text.slice(start))) return null;
  const released = releaseIn(text.slice(start));
  const end = released ? start + released.end : text.length;
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  // A message longer than is kept ends on a whole word and says that it is cut.
  return body.length > 60_000 ? `${body.slice(0, 59_998).replace(/\s+\S*$/, '')} …` : body;
}

/** Whether a kept text is the start of a longer message: it ends with the mark of the cut, or, kept by an earlier edition, stands at the limit. */
export const keptInPart = (body: string | null): boolean => body != null && (body.length >= 60_000 || body.endsWith(' …'));

/** Why a message is about a reader: it names their pay grade, or their MOS. Empty when it names neither. */
export function namesReader(reading: Pick<MaradminReading, 'grades' | 'mos'>, reader: { grade: string | null; mos: string | null }): Array<'grade' | 'mos'> {
  const why: Array<'grade' | 'mos'> = [];
  if (reader.grade && reading.grades.includes(reader.grade.toUpperCase().replace('-', ''))) why.push('grade');
  if (reader.mos && reading.mos.includes(reader.mos.trim().slice(0, 4))) why.push('mos');
  return why;
}
