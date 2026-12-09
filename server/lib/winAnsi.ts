/**
 * What the standard PDF fonts draw (ADR-0020): WinAnsi, which is Latin-1 and the punctuation Windows adds to it. A
 * character outside it is printed by its plain form where it has one: an accented letter by its base letter (Kovač as
 * Kovac, Nguyễn as Nguyen), and a few signs by what is typed for them. A name then reads as it is written without its
 * marks, where a '?' said nothing. Any other character, such as a letter of another script, still prints as '?', so a
 * text that must read the same in every file is held to this set.
 */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–\u2014˜™š›œžŸ');

/** Whether the standard PDF fonts draw a character as itself; a line break is drawn as one. */
export const pdfDraws = (ch: string) => ch === '\n' || /^[\x20-\x7e\xa0-\xff]$/u.test(ch) || WIN_ANSI_EXTRA.has(ch);

/** Letters and signs with a plain form that taking the marks off a letter does not find. */
const PLAIN: Record<string, string> = {
  ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H', ı: 'i', ŧ: 't', Ŧ: 'T', ŋ: 'n', Ŋ: 'N', ĸ: 'k', ſ: 's', ə: 'e', Ə: 'E', ĳ: 'ij', Ĳ: 'IJ',
  '\u02bc': "'", '\u02bb': "'", '\u2032': "'", '\u2033': '"', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2015': '-', '\u2212': '-',
  '\u2264': '<=', '\u2265': '>=', '\u2260': '!=', '\u2192': '->', '\u2190': '<-',
};
const plain = (ch: string): string => {
  const known = PLAIN[ch];
  if (known !== undefined) return known;
  if (/^[\u2000-\u200a\u202f\u205f\u3000]$/u.test(ch)) return ' ';
  // A mark left on its own, or a character that takes no room, prints as nothing.
  if (/^[\p{M}\u200b-\u200d\u2060\ufeff]$/u.test(ch)) return '';
  const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
  return base && base !== ch && [...base].every(pdfDraws) ? base : '?';
};

/**
 * A text as the standard PDF fonts print it: a tab or carriage return as a space, a character they cannot draw by its
 * plain form, and '?' for one that has none. Composed first, so a letter typed as a base letter and a mark is the one
 * letter it is.
 */
export const pdfText = (text: string) => text.normalize('NFC').replace(/[\r\t]/g, ' ').replace(/[^\n\x20-\x7e\xa0-\xff]/gu, (ch) => (WIN_ANSI_EXTRA.has(ch) ? ch : plain(ch)));
