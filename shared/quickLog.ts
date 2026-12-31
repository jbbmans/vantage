import { suggestCategory, suggestEvalArea, UNIT_SUGGESTIONS } from './constants.ts';
import { subDays } from 'date-fns/subDays';
import { startOfDay } from 'date-fns/startOfDay';

const STOPWORDS = new Set([
  'and', 'or', 'the', 'a', 'an', 'of', 'to', 'for', 'with', 'in', 'on', 'at', 'by', 'from', 'totaling', 'totalling', 'worth',
  'amounting', 'across', 'over', 'via', 'plus', 'about', 'approximately', 'roughly', 'per', 'each', 'more', 'than',
  'after', 'before', 'during', 'through', 'while', 'last', 'this', 'next',
]);
const SYSTEMS = ['DAI', 'ADVANA', 'SABRS', 'GCSS-MC', 'DTS', 'WAWF', 'iRAPT', 'PRISM', 'MCTFS', 'FMS', 'GFEBS', 'CDD', 'EDA', 'SAM', 'MOCAS', 'IPAC', 'MarineNet', 'MCTIMS', 'MOL'];

/** A date written without a year is the latest one not yet to come: Quick Log records work already done. */
function latest(d: Date, now: Date, yearGiven: boolean): Date {
  if (yearGiven || d <= now) return d;
  const prior = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate());
  return prior.getMonth() === d.getMonth() ? prior : d;
}

const MONTH = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
// Only a written-out year, or '26: "On 30 Sep 14 UDOs closed" is fourteen UDOs, not 2014.
const YEAR = `(?:,?\\s+((?:19|20)\\d{2})|\\s*['’](\\d{2}))?\\b`;
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})\\s+(${MONTH})\\b\\.?${YEAR}`, 'i');
const MONTH_FIRST = new RegExp(`\\b(${MONTH})\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b${YEAR}`, 'i');
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY = new RegExp(`\\b(?:last\\s+)?(${WEEKDAYS.join('|')})\\b`, 'i');

const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function dayMonth(day: string, month: string, year4: string | undefined, year2: string | undefined, now: Date): Date | null {
  const year = Number(year4 || (year2 ? `20${year2}` : now.getFullYear()));
  const m = MONTH_KEYS.indexOf(month.slice(0, 3).toLowerCase());
  const n = Number(day);
  const d = new Date(year, m, n);
  // A day the month does not have ("31 Feb", "0 Mar") is no date at all, not a day in the next or last month.
  if (m < 0 || d.getMonth() !== m || d.getDate() !== n) return null;
  return startOfDay(latest(d, now, Boolean(year4 || year2)));
}

/**
 * "30 Nov 26": a year of two digits and no apostrophe, straight after a day and month. It is read as a year only where
 * it closes its clause and names one of the last few years. Before a word it is a count ("on 30 Sep 14 UDOs closed"),
 * and an older or later number is not a year an entry for work already done would carry.
 */
function bareYear(rest: string, now: Date): { year: string; text: string } | null {
  const found = /^(\s+(\d{2}))(?=\s*(?:[.,;:)]|$))/.exec(rest);
  if (!found) return null;
  const year = 2000 + Number(found[2]);
  return year <= now.getFullYear() && year >= now.getFullYear() - 3 ? { year: found[2], text: found[1] } : null;
}

/** "3/5", "3/5/26". "3/4 of the backlog" is a fraction. */
const SLASH_PAIR = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b(?!\s+of\b)/g;
/** A battalion as Marines write one: 1st to 4th Battalion of a regiment, none of which is numbered above 25. */
const BATTALION = /^[1-4]\/(?:[1-9]|1\d|2[0-5])$/;

/**
 * The battalions a sentence names, "for 3/5" or "with 1/6 and 2/7", each of which would otherwise read as a month and
 * day. Only the word before one tells the two apart, so a pair counts after for, with, at, to, supporting or in support
 * of, or next in a list that began with one. The start of a period ("for 3/5 to 3/9") is a date.
 */
function battalions(text: string): RegExpExecArray[] {
  const found: RegExpExecArray[] = [];
  let end: number | null = null;
  for (const pair of text.matchAll(SLASH_PAIR)) {
    const after = pair.index + pair[0].length;
    const led: boolean = /\b(?:for|with|at|to|supporting|support\s+of)\s+$/i.test(text.slice(Math.max(0, pair.index - 16), pair.index))
      || (end != null && /^\s*(?:,|&|,?\s*(?:and|or)\b)\s*$/i.test(text.slice(end, pair.index)));
    const period = /^\s*(?:to|through|thru|until|[-–\u2014])\s*\d{1,2}\/\d/i.test(text.slice(after, after + 20));
    end = led && !period && BATTALION.test(pair[0]) ? after : null;
    if (end != null) found.push(pair);
  }
  return found;
}

/** `at`: where the words of the date stand, since a battalion before them can be written in the same digits. */
function parseWhen(text: string, now: Date, units: RegExpExecArray[]): { date: Date; matched: string | null; at: number } {
  for (const [word, back] of [[/\byesterday\b/i, 1], [/\btoday\b/i, 0], [/\blast week\b/i, 7]] as const) {
    const said = word.exec(text);
    if (said) return { date: startOfDay(subDays(now, back)), matched: said[0].toLowerCase(), at: said.index };
  }
  const daysAgo = /\b(\d{1,2})\s+days?\s+ago\b/i.exec(text);
  if (daysAgo) return { date: startOfDay(subDays(now, parseInt(daysAgo[1], 10))), matched: daysAgo[0].toLowerCase(), at: daysAgo.index };
  const dmy = text.match(DAY_FIRST);
  const bare = dmy && !dmy[3] && !dmy[4] ? bareYear(text.slice((dmy.index ?? 0) + dmy[0].length), now) : null;
  const dmyDate = dmy && dayMonth(dmy[1], dmy[2], dmy[3], dmy[4] ?? bare?.year, now);
  if (dmy && dmyDate) return { date: dmyDate, matched: dmy[0] + (bare?.text ?? ''), at: dmy.index! };
  // "Sep 30", "September 30", "Sept. 30, 2026": how most US users write a date.
  const mdy = text.match(MONTH_FIRST);
  // Lowercase "march" and "may" are words before they are months: "led a road march 2 hours" is two hours, not March 2.
  const word = mdy && /^(?:march|may)$/.test(mdy[1]);
  const mdyDate = mdy && !word && dayMonth(mdy[2], mdy[1], mdy[3], mdy[4], now);
  if (mdy && mdyDate) return { date: mdyDate, matched: mdy[0], at: mdy.index! };
  const named = new Set(units.map((u) => u.index));
  const slash = [...text.matchAll(SLASH_PAIR)].find((pair) => !named.has(pair.index));
  if (slash) {
    const y = slash[3] ? (slash[3].length === 2 ? 2000 + +slash[3] : +slash[3]) : now.getFullYear();
    const [month, day] = [+slash[1], +slash[2]];
    const d = new Date(y, month - 1, day);
    // 13/45 is not a date; JavaScript would roll it over into one.
    if (d.getMonth() === month - 1 && d.getDate() === day) return { date: startOfDay(latest(d, now, Boolean(slash[3]))), matched: slash[0], at: slash.index };
  }
  // "Friday", "on Friday", "last Friday": the most recent one before today, since the work is already done.
  const weekday = text.match(WEEKDAY);
  if (weekday) {
    const back = (now.getDay() - WEEKDAYS.indexOf(weekday[1].toLowerCase()) + 7) % 7 || 7;
    return { date: startOfDay(subDays(now, back)), matched: weekday[0], at: weekday.index! };
  }
  return { date: startOfDay(now), matched: null, at: 0 };
}

export interface ParsedQuickLog {
  title: string; quantities: Array<{ value: number; unit: string }>; dollar_amount: number | null; dollar_type: string;
  category: string; eval_area: string; system: string | null; date: Date; inferred: string[];
  /** What came of it, when the sentence ends by saying so ("…, all cleared on the next report"). */
  result: string | null;
}

// A trailing clause that says what came of the work, after a comma, semicolon or dash. Only words that open an outcome
// count, so "for G-8, S-4 and S-1" stays in the title. The lead-in that only links the clause is dropped.
const RESULT_CLAUSE = /\s*(?:[,;]|\s[-–\u2014])\s*((?:resulting in|which|so that|so|leading to|saving|clearing|cutting|reducing|all|each|every one|zero|no)\b.+)$/i;
const RESULT_LINK = /^(?:resulting in|leading to|which|so that|so)\s+/i;

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mil: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

export function parseQuickLog(text = '', now = new Date()): ParsedQuickLog {
  const raw = text.trim();
  const inferred: string[] = [];
  let dollar_amount: number | null = null;
  // "$1.2 million", "$3M", "$1.234M", "$10.999": the whole figure, scaled, then to the cent.
  const dollarMatches = [...raw.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)\s?(thousand|million|billion|mil|mm|bn|k|m|b)?\b/gi)];
  if (dollarMatches.length) {
    let total = 0;
    for (const m of dollarMatches) {
      const v = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isNaN(v)) continue;
      total += v * (SCALE[(m[2] || '').toLowerCase()] || 1);
    }
    dollar_amount = Math.round(total * 100) / 100;
    inferred.push(dollarMatches.length > 1 ? `summed ${dollarMatches.length} dollar figures` : 'dollar figure');
  }
  const lower = raw.toLowerCase();
  let dollar_type = 'impact';
  if (/reconcil/.test(lower)) dollar_type = 'reconciled';
  else if (/deobligat|recover|saved|savings|avoided/.test(lower)) dollar_type = 'saved';
  else if (/obligat|committed/.test(lower)) dollar_type = 'obligated';
  else if (/review|validat|audit/.test(lower)) dollar_type = 'reviewed';
  if (dollar_amount) inferred.push(`type: ${dollar_type}`);

  const units = battalions(raw);
  const when = parseWhen(raw, now, units);
  if (when.matched) inferred.push(`date: ${when.matched}`);

  // Blank the dollar figures in one pass; a replace per figure is quadratic on a pasted ledger. A battalion goes with
  // them: "for 3/5 Marines" is not five Marines.
  let scan = '';
  let at = 0;
  for (const dm of [...dollarMatches, ...units].sort((a, b) => a.index - b.index)) { scan += raw.slice(at, dm.index) + ' '.repeat(dm[0].length); at = dm.index + dm[0].length; }
  scan += raw.slice(at);
  const past = when.at + (when.matched?.length ?? 0);
  scan = scan.slice(0, when.at) + ' '.repeat(past - when.at) + scan.slice(past);
  // "3 of 5 NULOs", "2 out of the 9 claims": the first figure is what was done, the second out of how many.
  scan = scan.replace(/\b(\d+(?:,\d{3})*(?:\.\d+)?)(\s+(?:out\s+)?of\s+(?:the\s+)?\d+(?:,\d{3})*(?:\.\d+)?)(?=\s+[A-Za-z])/gi, (_whole, done: string, outOf: string) => done + ' '.repeat(outOf.length));

  const quantities: Array<{ value: number; unit: string }> = [];
  const pattern = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s+([A-Za-z][A-Za-z-]*(?:\s+[A-Za-z][A-Za-z-]*)?)/g;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(scan)) !== null) {
    const value = parseFloat(m[1].replace(/,/g, ''));
    if (Number.isNaN(value)) continue;
    const words = m[2].trim().split(/\s+/).filter((w) => !STOPWORDS.has(w.toLowerCase()));
    if (!words.length) continue;
    // A plural is the whole unit ("7 MIPRs after lunch"); a modifier needs its noun ("9 travel claims", "4 DTS vouchers", "5 status reports").
    const unit = /[^isu]s$/.test(words[0]) ? words[0] : words.join(' ');
    if (STOPWORDS.has(unit.toLowerCase())) continue;
    if (/^(days?|weeks?|months?|years?)\b/i.test(unit)) continue;
    const known = UNIT_SUGGESTIONS.find((u) => u.toLowerCase() === unit.toLowerCase());
    quantities.push({ value, unit: known || unit });
  }
  const byUnit: Record<string, { value: number; unit: string }> = {};
  for (const q of quantities) {
    const k = q.unit.toLowerCase();
    if (!byUnit[k] || q.value > byUnit[k].value) byUnit[k] = q;
  }
  const deduped = Object.values(byUnit);
  if (deduped.length === 1) inferred.push(`${deduped[0].value.toLocaleString('en-US')} ${deduped[0].unit}`);
  else if (deduped.length > 1) inferred.push(`${deduped.length} quantities`);

  const system = SYSTEMS.find((s) => new RegExp(`\\b${s.replace(/[-/]/g, '[-/]')}\\b`, 'i').test(raw)) || null;
  if (system) inferred.push(`system: ${system}`);

  const category = suggestCategory(raw);
  const eval_area = suggestEvalArea(raw, category);
  inferred.push(`category: ${category}`);

  let title = raw;
  // The date leaves the title with the word that introduced it: "…in DAI on Sep 30" is "…in DAI", not "…in DAI on".
  if (when.matched) title = `${raw.slice(0, when.at).replace(/\b(?:on|dated|as of)\s+$/i, '')} ${raw.slice(past)}`.trim();
  // The date's place is closed up, so "…the colonel on 3 Dec." is "…the colonel." and not "…the colonel ."
  title = title.replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/[,;]\s*$/, '');
  let result: string | null = null;
  const outcome = RESULT_CLAUSE.exec(title);
  if (outcome && outcome.index >= 8) {
    const said = outcome[1].replace(RESULT_LINK, '').replace(/[.;,]\s*$/, '').trim();
    if (said.length >= 6) { result = said; title = title.slice(0, outcome.index).trim(); inferred.push('outcome'); }
  }

  return { title: title || raw, quantities: deduped, dollar_amount, dollar_type, category, eval_area, system, date: when.date, inferred, result };
}

export function primaryQuantity(quantities: Array<{ value: number; unit: string }> = []): { quantity: number | null; unit: string } {
  if (!quantities.length) return { quantity: null, unit: '' };
  const primary = [...quantities].sort((a, b) => b.value - a.value)[0];
  return { quantity: primary.value, unit: primary.unit };
}
