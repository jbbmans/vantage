/**
 * Characters outside plain typing that have a plain form: a letter that taking the marks off does not find, and a sign
 * by what is typed for it. One table, read by the PDFs (server/lib/winAnsi.ts) and by the evaluation writer
 * (shared/writer/realize.ts), so "22→3" reads "22->3" in every file and is never "223" in one of them.
 */
export const PLAIN_FORMS: Record<string, string> = {
  ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H', ı: 'i', ŧ: 't', Ŧ: 'T', ŋ: 'n', Ŋ: 'N', ĸ: 'k', ſ: 's', ə: 'e', Ə: 'E', ĳ: 'ij', Ĳ: 'IJ',
  '\u02bc': "'", '\u02bb': "'", '\u2032': "'", '\u2033': '"', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2015': '-', '\u2212': '-',
  '\u2264': '<=', '\u2265': '>=', '\u2260': '!=', '\u2192': '->', '\u2190': '<-',
};

/** Spaces of other widths, as the inside of a character class: each reads as a space. */
export const WIDE_SPACES = String.raw`\u2000-\u200a\u202f\u205f\u3000`;

/** Characters that take no room, as the inside of a character class: each reads as nothing. */
export const NO_ROOM = String.raw`\u200b-\u200d\u2060\ufeff`;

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
