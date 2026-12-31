import type { AppContext } from '../context.ts';
import { RANKS } from '../db/ranks.ts';
import { isCardUsername } from '../../shared/cardUsername.ts';
import { plainName, searchWords } from '../../shared/nameSearch.ts';

export { isCardUsername };

/** How a person is named to others, and found by name, in one place. */

const RANK_WORDS = new Set(RANKS.map((r) => r.abbr.toLowerCase()));
/** The most words of one search that are looked for. */
const WORDS_MAX = 8;

/** The words of a typed name to look for. A rank written before it is left out: the one in mind may be last year's. */
export function nameWords(typed: string): string[] {
  const words = searchWords(typed);
  return (words.length > 1 && RANK_WORDS.has(words[0]) ? words.slice(1) : words).slice(0, WORDS_MAX);
}

/**
 * SQL over a users alias: the username, or null where it is the card's number. Those who are not shown an EDIPI neither
 * see that one nor find anybody by it.
 */
export const chosenUsername = (p: string) => `CASE WHEN ${p}.username GLOB 'edipi-[0-9]*' THEN NULL ELSE ${p}.username END`;

type Named = { first_name: string; last_name: string };
/** A first and last name run together, as it is written after an @: no space, full stop or apostrophe. */
export const runTogether = (u: Named) => `${u.first_name}${u.last_name}`.replace(/[\s.'’]/g, '');
/** A name as it is compared with another, or with what was typed after an @: run together, by the one rule for names (plainName). */
export const nameKey = (u: Named) => plainName(`${u.first_name}${u.last_name}`).replace(/[\s.']/g, '');
/** The same as SQL over a users alias. */
export const nameKeySql = (p: string) => `replace(replace(replace(fold(${p}.first_name || ${p}.last_name, 'name'), ' ', ''), '.', ''), '''', '')`;
/** A letter without its accent, by the same rule, in the case it was written in. */
const plainLetter = (c: string) => { const plain = plainName(c); return c === c.toLowerCase() ? plain : plain.charAt(0).toUpperCase() + plain.slice(1); };
/** As much of a name run together as can follow an @, which takes plain letters, digits and dashes: accents are left off. */
export const plainRunTogether = (u: Named) => [...runTogether(u).normalize('NFC')].map(plainLetter).join('').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 50) || 'Marine';

/** What a file of somebody's records is named for: their username, or their name where that is a card's number. */
export const nameForFile = (u: Named & { username: string }) => (isCardUsername(u.username) ? plainRunTogether(u) : u.username);

/**
 * A comment as it is read. The comment box once wrote a username made from a card after an @, which put the card's number
 * in front of everyone who reads the record: the person's name stands there instead.
 */
export function withoutCardNumbers(db: AppContext['db'], text: string): string {
  return text.replace(/@(edipi-\d{10})(?!\d)/gi, (_, username: string) => {
    const person = db.prepare('SELECT first_name, last_name FROM users WHERE username = ?').get(username) as Named | undefined;
    return `@${person ? plainRunTogether(person) : 'Marine'}`;
  });
}

/** SQL over a users alias: what a person is found by, their first name, middle initial and last. */
export const namesOf = (p: string) => `${p}.first_name || ' ' || coalesce(${p}.middle_initial, '') || ' ' || ${p}.last_name`;

/**
 * SQL that is true where every word of a typed name (nameWords) is in `text`, itself SQL, in any order; with `begins`,
 * only where a word of it starts so. Nothing typed matches everyone, and only marks match nobody. Both sides are folded
 * by one rule (plainName), so a name is found with its accents, without them, and in capitals.
 */
export function holdsName(text: string, typed: string, { begins = false } = {}): { sql: string; params: string[] } {
  if (!typed.trim()) return { sql: '1 = 1', params: [] };
  const words = nameWords(typed);
  if (!words.length) return { sql: '1 = 0', params: [] };
  const plain = `fold(${text}, 'name')`;
  const apart = begins ? `' ' || replace(replace(replace(${plain}, '-', ' '), '.', ' '), '_', ' ')` : plain;
  return {
    sql: `(${words.map(() => `${apart} LIKE ? ESCAPE '\\'`).join(' AND ')})`,
    params: words.map((word) => `${begins ? '% ' : '%'}${word.replace(/[\\%_]/g, '\\$&')}%`),
  };
}
