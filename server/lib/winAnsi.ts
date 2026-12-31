import { NO_ROOM, PLAIN_FORMS, WIDE_SPACES } from '../../shared/plainForms.ts';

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

const WIDE_SPACE = new RegExp(`^[${WIDE_SPACES}]$`, 'u');
// A mark left on its own, or a character that takes no room, prints as nothing.
const NOTHING = new RegExp(String.raw`^[\p{M}${NO_ROOM}]$`, 'u');
const plain = (ch: string): string => {
  const known = PLAIN_FORMS[ch];
  if (known !== undefined) return known;
  if (WIDE_SPACE.test(ch)) return ' ';
  if (NOTHING.test(ch)) return '';
  const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
  return base && base !== ch && [...base].every(pdfDraws) ? base : '?';
};

/**
 * A text as the standard PDF fonts print it: a tab or carriage return as a space, a character they cannot draw by its
 * plain form, and '?' for one that has none. Composed first, so a letter typed as a base letter and a mark is the one
 * letter it is.
 */
export const pdfText = (text: string) => text.normalize('NFC').replace(/[\r\t]/g, ' ').replace(/[^\n\x20-\x7e\xa0-\xff]/gu, (ch) => (WIN_ANSI_EXTRA.has(ch) ? ch : plain(ch)));
