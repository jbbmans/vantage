import { parseSheetMoney } from './money.ts';

/**
 * What a cell of an imported sheet says, read exactly or not at all. A sheet comes from a ledger, an export or
 * somebody's own spreadsheet, and writes the same date or figure in a dozen ways. Each reader here takes the ways that
 * mean one thing only, and refuses the rest, so that a value Vantage shows is the value the sheet held: a refusal is said
 * beside its row, and a wrong guess never would be.
 */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function calendarDay(year: number, month: number, day: number): string | null {
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() + 1 !== month || at.getUTCDate() !== day || year < 1940 || year > 2100) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/** A year of two digits is this century's, as a sheet of open work means it. */
const fullYear = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text));

/** A time written after a date: an exported date cell often carries midnight, and the day is what is asked for. */
const TIME_AFTER = /(?:T|\s+)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[AP]M)?\s*(?:Z|[+-]\d{2}:?\d{2})?$/i;
/** A spreadsheet's own number for a day, read for this century only: 1 January 2000 to 31 December 2099. */
const SERIAL_FIRST = 36526;
const SERIAL_LAST = 73050;
/** The spreadsheet's number for 1 January 1970. */
const SERIAL_EPOCH = 25569;

/**
 * A date as sheets and reports write one, as yyyy-MM-dd, or null. In a date of numbers the month comes first
 * (12/30/2026), as it does in the United States. A date that only reads day first (30/12/2026) is not turned round:
 * the rows beside it (01/02/2026) would then be read wrong with nothing to show for it. A month written as a word
 * settles which is which, so 30-DEC-2026, 30 Dec 26, 30DEC2026 and December 30, 2026 are read. Year first is read with
 * dashes, slashes or nothing between (2026-12-30, 2026/12/30, 20261230). A time after the date is dropped.
 */
export function readSheetDate(value: string): string | null {
  const text = value.trim().replace(TIME_AFTER, '').trim();
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (yearFirst) return calendarDay(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
  const monthFirst = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(text);
  if (monthFirst) return calendarDay(fullYear(monthFirst[3]), Number(monthFirst[1]), Number(monthFirst[2]));
  const dayMonthName = /^(\d{1,2})[\s.-]*([a-z]{3,9})\.?[\s.,-]*(\d{2}|\d{4})$/i.exec(text);
  if (dayMonthName) { const month = MONTHS[dayMonthName[2].toLowerCase()]; return month ? calendarDay(fullYear(dayMonthName[3]), month, Number(dayMonthName[1])) : null; }
  const monthNameDay = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2}|\d{4})$/i.exec(text);
  if (monthNameDay) { const month = MONTHS[monthNameDay[1].toLowerCase()]; return month ? calendarDay(fullYear(monthNameDay[3]), month, Number(monthNameDay[2])) : null; }
  const serial = /^(\d{5})(?:\.\d+)?$/.exec(text);
  if (serial) {
    const days = Number(serial[1]);
    return days >= SERIAL_FIRST && days <= SERIAL_LAST ? new Date((days - SERIAL_EPOCH) * 86_400_000).toISOString().slice(0, 10) : null;
  }
  return null;
}

/** True for a date of numbers that only reads with its day first (30/12/2026): the one case worth saying by name. */
export function isDayFirstDate(value: string): boolean {
  const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(value.trim().replace(TIME_AFTER, '').trim());
  if (!parts) return false;
  const first = Number(parts[1]); const second = Number(parts[2]);
  return first > 12 && second >= 1 && second <= 12 && calendarDay(fullYear(parts[3]), second, first) !== null;
}

/**
 * A blank cell or a lone dash is the sheet showing no figure, which is not a zero and not a figure that cannot be read.
 * A spreadsheet's accounting format draws the dash with its currency sign ($ -). A dash in a column of dates or times
 * says the same: there is none.
 */
export const showsNoFigure = (value: string) => /^(?:(?:US\$|USD|\$)?\s*[-–\u2014])?$/i.test(value.trim());

/** Why a figure was not read. */
export type FigureProblem = 'unreadable' | 'commas' | 'decimals' | 'large';

/**
 * A figure below one that a workbook stores with an exponent (5.0000000000000003E-2 behind a cell that shows 0.05, or
 * 1.4551915228366852E-11 where a formula nets to nothing), with its digits written out. Only the point moves, so it is
 * the same figure. An exponent that makes a figure larger is left as it is, and so refused: a sheet that writes one may
 * have dropped digits.
 */
export function writtenOut(text: string): string {
  const small = /^(-?)(\d)(?:\.(\d+))?e-(\d{1,3})$/i.exec(text.trim());
  if (!small || Number(small[4]) === 0) return text;
  return `${small[1]}0.${'0'.repeat(Number(small[4]) - 1)}${small[2]}${small[3] ?? ''}`;
}

/**
 * The digits and the sign of a figure as sheets and ledgers write one. A comma is a thousands separator and nothing else
 * (1,234.56): a figure whose commas sit anywhere else (1.234,56 or 1,23) is another country's way of writing it or a slip
 * of the hand, and either way is not guessed. A minus leads or trails (1,234.56-), parentheses mean less than nothing,
 * and CR after a figure is a credit, which a ledger counts as negative, where DR is a debit. $ or USD may lead, inside
 * the parentheses or before them, where a spreadsheet's accounting format puts it: $(1,234.56). One sign at most: a
 * figure marked negative twice is refused, not turned positive.
 */
function readFigure(value: string): { ok: true; negative: boolean; digits: string } | { ok: false; why: FigureProblem } {
  let text = value.trim();
  let minus = 0;
  const take = (pattern: RegExp) => {
    const found = pattern.exec(text);
    if (!found) return null;
    text = (text.slice(0, found.index) + text.slice(found.index + found[0].length)).trim();
    return found;
  };
  const parentheses = () => { if (/^\(.*\)$/.test(text)) { minus += 1; text = text.slice(1, -1).trim(); } };
  const side = take(/\s*(CR|DR)$/i);
  if (side?.[1].toUpperCase() === 'CR') minus += 1;
  parentheses();
  if (take(/^[-\u2212]/)) minus += 1; else take(/^\+/);
  if (take(/^(?:US\$|USD|\$)/i)) parentheses();
  if (take(/^[-\u2212]/)) minus += 1;
  if (take(/[-\u2212]$/)) minus += 1;
  text = writtenOut(text);
  if (minus > 1 || !text || /[\se]/i.test(text)) return { ok: false, why: 'unreadable' };
  if (text.includes(',')) {
    if (!/^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(text)) return { ok: false, why: /^[\d.,]+$/.test(text) ? 'commas' : 'unreadable' };
    text = text.replace(/,/g, '');
  }
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return { ok: false, why: 'unreadable' };
  return { ok: true, negative: minus === 1, digits: text.startsWith('.') ? `0${text}` : text };
}

/** The most an imported amount can be and still be kept to the cent: under a trillion dollars. */
const MOST_CENTS = 99_999_999_999_999;

/**
 * A dollar amount from a sheet, in dollars to the cent. It is never rounded: a third decimal that is a real digit
 * (10.005) is refused, while the noise a spreadsheet's arithmetic leaves beyond the cent (1234.5600000001) is the cent
 * it stands for (parseSheetMoney).
 */
export function readSheetAmount(value: string): { ok: true; amount: number } | { ok: false; why: FigureProblem } {
  const figure = readFigure(value);
  if (!figure.ok) return figure;
  const money = parseSheetMoney(figure.digits);
  if (!money.ok) return { ok: false, why: 'decimals' in money && money.decimals ? 'decimals' : /large/.test(money.error) ? 'large' : 'unreadable' };
  if (money.cents > MOST_CENTS) return { ok: false, why: 'large' };
  return { ok: true, amount: (figure.negative && money.cents !== 0 ? -money.cents : money.cents) / 100 };
}

/** A count or a measure from a sheet: the same figures, with as many decimals as it has. */
export function readSheetQuantity(value: string): number | null {
  const figure = readFigure(value);
  if (!figure.ok) return null;
  const n = Number(figure.digits);
  if (!Number.isFinite(n)) return null;
  return figure.negative && n !== 0 ? -n : n;
}

/** What the sheet says where a row is its total and not one of its lines. */
export const isTotalsLabel = (value: string) => /^(?:grand\s+|sub-?\s*|report\s+|sheet\s+)?totals?\s*:?$/i.test(value.trim());

/**
 * What a sheet's total may be called when it says more than that: "Total UMT". A vendor's name can begin the same way
 * ("Total Wine Co"), so this alone decides nothing: its amount has to be the sum of the rows above it as well.
 */
export const beginsAsTotal = (value: string) => /^(?:grand\s+|sub-?\s*)?totals?(?=[\s:])/i.test(value.trim());
