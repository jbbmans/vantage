/**
 * Characters outside plain typing that have a plain form: a letter that taking the marks off does not find, and a sign
 * by what is typed for it. One table, read by the PDFs (server/lib/winAnsi.ts) and by the evaluation writer
 * (shared/writer/realize.ts), so "22→3" reads "22->3" in every file and is never "223" in one of them.
 */
export const PLAIN_FORMS: Record<string, string> = {
  ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H', ı: 'i', ŧ: 't', Ŧ: 'T', ŋ: 'n', Ŋ: 'N', ĸ: 'k', ſ: 's', ə: 'e', Ə: 'E', ĳ: 'ij', Ĳ: 'IJ',
  '\u02bc': "'", '\u02bb': "'", '\u2032': "'", '\u2033': '"', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2015': '-', '\u2212': '-',
  '\u2264': '<=', '\u2265': '>=', '\u2260': '!=', '\u2192': '->', '\u2190': '<-', '\u2044': '/',
  // A letter that joins two or three, as a PDF writes "fi", "fl" and "ff".
  '\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\ufb05': 'st', '\ufb06': 'st',
};

const JOINED = /[\ufb00-\ufb06]/g;
/** A text with each joined letter as the letters it joins: "Veri\ufb01ed", copied out of a PDF, is "Verified". */
export const lettersApart = (text: string) => text.replace(JOINED, (ch) => PLAIN_FORMS[ch]);

const RAISED_FIGURES = String.raw`\u00b2\u00b3\u00b9\u2070\u2074-\u2079`;
const SIGNED_RAISED = new RegExp(`([\\u207a\\u207b])([${RAISED_FIGURES}]+)`, 'g');
const RAISED_AFTER_FIGURE = new RegExp(`(?<=\\d)[${RAISED_FIGURES}]+`, 'g');
const RAISED = new RegExp(`[${RAISED_FIGURES}]+`, 'g');
const LOWERED_AFTER_FIGURE = /(?<=\d)[\u2080-\u2089]+/g;
const onTheLine = (figures: string) => figures.normalize('NFKD');

/**
 * A text whose raised and lowered figures stay apart from the figure before them, in plain typing: "10\u2074" is
 * "10^4" and "1010\u2082" is "1010_2", so two figures are never read as one. A raised minus stays the sign of the
 * figure raised after it: "10\u207b\u2074" is "10^-4", never the "10-4" of a range. `drawn` names the raised figures
 * the reader's font draws raised: figures made of those alone are left as they are, and any other run is written on
 * the line as a whole, never half of it raised.
 */
export const figuresApart = (text: string, drawn = '') => {
  const whole = (figures: string) => [...figures].every((ch) => drawn.includes(ch));
  return text
    .replace(SIGNED_RAISED, (_all, sign: string, figures: string) => `^${sign === '\u207b' ? '-' : '+'}${onTheLine(figures)}`)
    .replace(RAISED_AFTER_FIGURE, (figures) => (whole(figures) ? figures : `^${onTheLine(figures)}`))
    .replace(RAISED, (figures) => (whole(figures) ? figures : onTheLine(figures)))
    .replace(LOWERED_AFTER_FIGURE, (figures) => `_${onTheLine(figures)}`);
};

/**
 * A stroke drawn through a sign, which then says the opposite: "<" struck through is "not less than". The sign without
 * its stroke is therefore no plain form of it. Only a struck sign the table knows has one ("\u2260" is "!="). A letter
 * or a figure struck through is still that letter or figure (a zero written with a slash).
 */
const STRUCK = String.raw`\u0337\u0338`;
/** A sign and the stroke through it, typed as two characters. */
export const STRUCK_SIGN = new RegExp(String.raw`\p{Sm}[${STRUCK}]`, 'gu');
const STRUCK_WHOLE = new RegExp(String.raw`^\p{Sm}\p{M}*[${STRUCK}]`, 'u');
/** Whether a character is a sign struck through that this table gives no plain form. */
export const struckSign = (ch: string) => PLAIN_FORMS[ch] === undefined && STRUCK_WHOLE.test(ch.normalize('NFD'));

/** Spaces of other widths, and a line break as a slide or a web page writes it, as the inside of a character class: each reads as a space. */
export const WIDE_SPACES = String.raw`\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;

/** Characters that take no room, a mark that sets the direction of a pasted number among them, as the inside of a character class: each reads as nothing. */
export const NO_ROOM = String.raw`\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff`;

/**
 * Letters the PDF fonts draw as themselves and plain typing does not hold, by what is typed for them. Only the
 * evaluation text reads these: it is pasted into forms that take plain characters alone.
 */
export const TYPED_LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'OE', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th' };

/**
 * Signs before a figure that the PDF fonts draw as themselves and plain typing does not hold, by what is typed for
 * them. Only the evaluation text reads these: without its sign an amount in euros reads as a bare count, and a
 * tolerance as an amount.
 */
export const TYPED_SIGNS: Record<string, string> = { '\u20ac': 'EUR ', '\u00a3': 'GBP ', '\u00b1': '+/-' };
