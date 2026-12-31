import { NO_ROOM, PLAIN_FORMS, STRUCK_SIGN, WIDE_SPACES, figuresApart, struckSign } from '../../shared/plainForms.ts';

/**
 * What the standard PDF fonts draw (ADR-0020): WinAnsi, which is Latin-1 and the punctuation Windows adds to it. A
 * character outside it is printed by its plain form where it has one: an accented letter by its base letter (Kovač as
 * Kovac, Nguyễn as Nguyen), and a few signs by what is typed for them. A name then reads as it is written without its
 * marks, where a '?' said nothing. A character that writes plain ones another way prints as those: a letter that joins
 * two ("fi" copied out of a PDF), a wide digit, a fraction, a raised letter. Any other character, such as a letter of
 * another script, still prints as '?', so a text that must read the same in every file is held to this set. So does a
 * sign struck through, which says the opposite of the sign: "not less than" never prints as "<".
 */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–\u2014˜™š›œžŸ');

/** Whether the standard PDF fonts draw a character as itself; a line break is drawn as one. */
// The fonts draw a soft hyphen as a hyphen wherever it stands, so it is not among these: it prints as nothing.
export const pdfDraws = (ch: string) => ch === '\n' || /^[\x20-\x7e\xa0-\xac\xae-\xff]$/u.test(ch) || WIN_ANSI_EXTRA.has(ch);

/** The raised figures the fonts draw raised. */
const DRAWN_RAISED = '\u00b9\u00b2\u00b3';
const WIDE_SPACE = new RegExp(`^[${WIDE_SPACES}]$`, 'u');
// A mark left on its own, or a character that takes no room, prints as nothing.
const NOTHING = new RegExp(String.raw`^[\p{M}\u00ad${NO_ROOM}]$`, 'u');
// The mark another program drew before each line of a list, Word's own among them: the fonts hold one bullet.
const BULLETS = new Set('\u25cf\u25e6\u25aa\u25a0\u2023\u2043\u2219\u27a2\uf0b7\uf0a7\uf0d8');
const drawn = (text: string, from: string) => (text && text !== from && [...text].every(pdfDraws) ? text : null);
const plain = (ch: string): string => {
  const known = PLAIN_FORMS[ch];
  if (known !== undefined) return known;
  if (WIDE_SPACE.test(ch)) return ' ';
  if (NOTHING.test(ch)) return '';
  if (BULLETS.has(ch)) return '\u2022';
  if (struckSign(ch)) return '?';
  // The base letter of an accented one, or the plain characters this one writes another way.
  return drawn(ch.normalize('NFD').replace(/\p{M}/gu, ''), ch)
    ?? drawn([...ch.normalize('NFKD')].map((part) => PLAIN_FORMS[part] ?? part).join('').replace(/\p{M}/gu, ''), ch) ?? '?';
};

/**
 * A text as the standard PDF fonts print it: a tab or carriage return as a space, a character they cannot draw by its
 * plain form, and '?' for one that has none. Composed first, so a letter typed as a base letter and a mark is the one
 * letter it is. A figure never joins the one beside it: a fraction after a whole number is set off ("1 1/3"), and
 * figures raised after one are marked ("10^4", "10^-4") unless the fonts draw every one of them raised ("10\u00b2").
 */
export const pdfText = (text: string) => figuresApart(text.normalize('NFC').replace(/[\r\t]/g, ' ').replace(/(\d)(?=[\u2150-\u215e])/g, '$1 '), DRAWN_RAISED)
  .replace(STRUCK_SIGN, '?')
  .replace(/[^\n\x20-\x7e\xa0-\xac\xae-\xff]/gu, (ch) => (WIN_ANSI_EXTRA.has(ch) ? ch : plain(ch)));
