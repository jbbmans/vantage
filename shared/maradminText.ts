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
// "6 June 2025", "06 JUN 25", "6 Jun. 2025", and "June 6, 2025".
const DAY_MONTH_YEAR = new RegExp(`\\b(\\d{1,2})\\s+${MONTH}\\.?,?\\s+(\\d{4}|\\d{2})\\b`, 'gi');
const MONTH_DAY_YEAR = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'gi');

const iso = (y: number, m: number, d: number) => {
  const year = y < 100 ? 2000 + y : y;
  const day = new Date(Date.UTC(year, m - 1, d));
  if (day.getUTCFullYear() !== year || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) return null;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Every calendar day a sentence names, in the order it names them. */
export function daysIn(sentence: string): string[] {
  const found: Array<{ at: number; day: string }> = [];
  for (const m of sentence.matchAll(DAY_MONTH_YEAR)) {
    const day = iso(Number(m[3]), MONTHS[m[2].slice(0, 3).toUpperCase()], Number(m[1]));
    if (day) found.push({ at: m.index ?? 0, day });
  }
  for (const m of sentence.matchAll(MONTH_DAY_YEAR)) {
    const day = iso(Number(m[3]), MONTHS[m[1].slice(0, 3).toUpperCase()], Number(m[2]));
    if (day) found.push({ at: m.index ?? 0, day });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.day);
}

const DEADLINE = /\b(?:no later than|NLT|deadline|due (?:by|on|no later than|NLT)|must be (?:submitted|received|completed|postmarked)|submit(?:ted)? (?:by|no later than|NLT)|closes? (?:on|at)|close of business)\b/i;
const EFFECTIVE = /\beffective(?: date)?\b/i;
const ENDS = /\b(?:(?:is|will be) cancell?ed|cancell?ation date|expires? (?:on|at)?|remains? in effect until|self[- ]cancel)/i;

/** The message split into sentences, so a day is read with the words around it and no others. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.;])\s+(?=[A-Z0-9(])|\s(?=\d{1,2}\.[a-z]?\.?\s)/).map((s) => s.trim()).filter(Boolean);
}

/** Days a deadline, an effective date or an end is set for, each with its sentence; soonest first, each day once per kind. */
export function datesIn(text: string): MaradminDate[] {
  const out: MaradminDate[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences(text)) {
    const kind: MaradminDateKind | null = DEADLINE.test(sentence) ? 'deadline' : ENDS.test(sentence) ? 'ends' : EFFECTIVE.test(sentence) ? 'effective' : null;
    if (!kind) continue;
    for (const date of daysIn(sentence)) {
      const key = `${kind}:${date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind, date, text: sentence.length > 240 ? `${sentence.slice(0, 237).trimEnd()}…` : sentence });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Longest first, and each match is blanked once read, so "Staff Sergeant" is not read again as "Sergeant".
const GRADE_WORDS: Array<[RegExp, string[]]> = [
  [/\bMASTER GUNNERY SERGEANTS?\b|\bMGYSGTS?\b/gi, ['E9']],
  [/\bSERGEANTS? MAJOR\b|\bSGTMAJS?\b/gi, ['E9']],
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
  [/\bCOMPANY GRADE OFFICERS?\b/gi, ['O1', 'O2', 'O3']],
  [/\bFIELD GRADE OFFICERS?\b/gi, ['O4', 'O5', 'O6']],
  [/\bCAPTAINS?\b|\bCAPTS?\b/gi, ['O3']],
  [/\bMAJORS\b|\bMAJ\b/gi, ['O4']],
  [/\bCOLONELS?\b/gi, ['O6']],
  [/\b([EOW])-([1-9])\b/gi, []],
];
const GRADE_ORDER = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'W1', 'W2', 'W3', 'W4', 'W5', 'O1', 'O2', 'O3', 'O4', 'O5', 'O6'];

/** The pay grades a message names, by rank, by plural, by grade (E-5) or by kind (NCOs), lowest first. */
export function gradesIn(text: string): string[] {
  let rest = ` ${text} `;
  const found = new Set<string>();
  for (const [pattern, grades] of GRADE_WORDS) {
    rest = rest.replace(pattern, (match: string, a?: string, b?: string) => {
      if (grades.length) grades.forEach((g) => found.add(g));
      else if (/^CWO/i.test(match) && a) found.add(`W${a}`);
      else if (a && b) found.add(`${a.toUpperCase()}${b}`);
      return ' '.repeat(match.length);
    });
  }
  return GRADE_ORDER.filter((g) => found.has(g));
}

/** The MOSs a message names: four-digit codes listed after MOS, PMOS, BMOS or "military occupational specialty". */
export function mosIn(text: string): string[] {
  const found = new Set<string>();
  const lists = /\b(?:[PBAFN]?MOS\(S\)|[PBAFN]?MOS(?:S|'S)?\b|MILITARY OCCUPATIONAL SPECIALT(?:Y|IES)\b)[\s:(]*((?:\d{4}[A-Z]?\)?(?:(?:\s*(?:[,/&-]|\bAND\b|\bOR\b|\bTHROUGH\b))+\s*|\s+)?)+)/gi;
  for (const m of text.matchAll(lists)) for (const code of m[1].matchAll(/\b(\d{4})[A-Z]?\b/g)) found.add(code[1]);
  return [...found].sort();
}

const COMPONENTS: Array<[RegExp, string]> = [
  [/\bACTIVE COMPONENT\b/i, 'Active Component'],
  [/\bACTIVE RESERVE\b|\(AR\)/i, 'Active Reserve'],
  [/\bSELECTED MARINE CORPS RESERVE\b|\bSMCR\b/i, 'Selected Marine Corps Reserve'],
  [/\bINDIVIDUAL MOBILIZATION AUGMENTEES?\b|\bIMA\b/i, 'Individual Mobilization Augmentee'],
  [/\bINDIVIDUAL READY RESERVE\b|\bIRR\b/i, 'Individual Ready Reserve'],
];

/** MARADMIN numbers a passage names, as 123/25. */
export const maradminsIn = (text: string) => [...new Set([...text.matchAll(/\bMARADMINS?\s+(?:NO\.?\s*)?(\d{3})[/-](\d{2})\b/gi)].map((m) => `${m[1]}/${m[2]}`))];

const between = (text: string, open: RegExp) => {
  const m = open.exec(text);
  if (!m) return null;
  const from = m.index + m[0].length;
  const end = text.indexOf('//', from);
  return text.slice(from, end < 0 ? undefined : end).trim();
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

const NUMBER = /(\d{3})[/-](\d{2})/g;
const numbersIn = (text: string) => [...text.matchAll(NUMBER)].map((m) => `${m[1]}/${m[2]}`);

/**
 * The MARADMINs a message's text says it cancels. Only a plain statement counts, since a message marked cancelled may
 * be set aside by its reader: "cancels (supersedes, rescinds) MARADMIN 128/25", "MARADMIN 128/25 is hereby cancelled",
 * or "cancels reference (a)" where that reference is one MARADMIN. A MARADMIN merely mentioned in the same sentence is
 * not one it cancels.
 */
function cancelledIn(remarks: string, refs: MaradminReading['refs']): string[] {
  const found: string[] = [];
  const list = '((?:(?:NO\\.?\\s*)?\\d{3}[/-]\\d{2}(?:\\s*(?:,|AND|&)\\s*(?:MARADMINS?\\s+)?)?)+)';
  for (const m of remarks.matchAll(new RegExp(`\\b(?:CANCELS|SUPERSEDES|RESCINDS)\\s+(?:AND\\s+(?:CANCELS|SUPERSEDES|REPLACES)\\s+)?MARADMINS?\\s+${list}`, 'gi'))) found.push(...numbersIn(m[1]));
  for (const m of remarks.matchAll(new RegExp(`\\bMARADMINS?\\s+${list}\\s*(?:IS|ARE)\\s+(?:HEREBY\\s+)?(?:CANCELL?ED|SUPERSEDED|RESCINDED)\\b`, 'gi'))) found.push(...numbersIn(m[1]));
  for (const m of remarks.matchAll(/\b(?:CANCELS|SUPERSEDES|RESCINDS)\s+REF(?:ERENCE)?S?\s+\(?([A-Z])\)?(?![A-Z])/gi)) {
    const ref = refs.find((r) => r.id === m[1].toUpperCase());
    if (ref?.maradmins.length === 1) found.push(ref.maradmins[0]);
  }
  return found;
}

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
  const releasedBy = remarks.match(/\bRELEASE AUTHORIZED BY\s+([^.\n/]+)/i)?.[1]?.trim() || null;
  return {
    subject,
    purpose: purposeOf(paragraphs),
    refs,
    poc: [...header.matchAll(/\bPOC\/([\s\S]*?)\/\//gi)].map((m) => m[1].replace(/\s*\/\s*/g, ' · ').replace(/\s+/g, ' ').trim()).filter(Boolean),
    paragraphs,
    cancels: [...new Set([...cancelsByTitle, ...cancelledIn(remarks, refs)])],
    changes: [...new Set([...`${title} ${subject ?? ''}`.matchAll(/\bCHANGE\s+\d+\s+TO\s+(?:THE\s+)?MARADMIN\s+(\d{3})[/-](\d{2})/gi)].map((m) => `${m[1]}/${m[2]}`))],
    dates: datesIn(remarks),
    grades: gradesIn(words),
    mos: mosIn(words),
    components: COMPONENTS.filter(([p]) => p.test(words)).map(([, label]) => label),
    allMarines: /\bALL MARINES\b|\bALL COMMANDS\b|\bTHE TOTAL FORCE\b/i.test(words),
    releasedBy,
  };
}

/**
 * The message text within a page or a feed's description: from its date-time group or first message set to the line
 * that releases it. Null when the text holds no naval message, as a feed's one-line description does not.
 */
export function messageTextIn(text: string): string | null {
  const start = text.search(/\b[RPOZ]\s?\d{6}Z\b|\bMSGID\/|\bSUBJ\//i);
  if (start < 0 || !/\bGENTEXT\/|\bRMKS\//i.test(text.slice(start))) return null;
  const released = /\bRELEASE AUTHORIZED BY[^.\n]*\.?(?:\s*\/\/)?/i.exec(text.slice(start));
  const end = released ? start + released.index + released[0].length : text.length;
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return body.length > 60_000 ? body.slice(0, 60_000) : body;
}

/** Why a message is about a reader: it names their pay grade, or their MOS. Empty when it names neither. */
export function namesReader(reading: Pick<MaradminReading, 'grades' | 'mos'>, reader: { grade: string | null; mos: string | null }): Array<'grade' | 'mos'> {
  const why: Array<'grade' | 'mos'> = [];
  if (reader.grade && reading.grades.includes(reader.grade.toUpperCase().replace('-', ''))) why.push('grade');
  if (reader.mos && reading.mos.includes(reader.mos.trim().slice(0, 4))) why.push('mos');
  return why;
}
