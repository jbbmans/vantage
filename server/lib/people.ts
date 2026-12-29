import { RANKS } from '../db/ranks.ts';
import { searchWords } from '../../shared/nameSearch.ts';

const RANK_WORDS = new Set(RANKS.map((r) => r.abbr.toLowerCase()));
/** The most words of one search that are looked for. */
const WORDS_MAX = 8;

/** The words of a typed name to look for. A rank written before it is left out: the one in mind may be last year's. */
export function nameWords(typed: string): string[] {
  const words = searchWords(typed);
  return (words.length > 1 && RANK_WORDS.has(words[0]) ? words.slice(1) : words).slice(0, WORDS_MAX);
}

/** A username Vantage made from a card is the card's number, the person's EDIPI (server/auth/cac.ts). */
export const isCardUsername = (username: string) => /^edipi-\d+$/i.test(username);

/**
 * SQL over a users alias: the username, or null where it is the card's number. Those who are not shown an EDIPI neither
 * see that one nor find anybody by it.
 */
export const chosenUsername = (p: string) => `CASE WHEN ${p}.username GLOB 'edipi-[0-9]*' THEN NULL ELSE ${p}.username END`;

/** SQL over a users alias: what a person is found by, their first name, middle initial and last. */
export const namesOf = (p: string) => `${p}.first_name || ' ' || coalesce(${p}.middle_initial, '') || ' ' || ${p}.last_name`;

/**
 * SQL that is true where every word of a typed name (nameWords) is in `text`, itself SQL, in any order; with `begins`,
 * only where a word of it starts so. Nothing typed matches everyone, and only marks match nobody. Both sides are lower
 * case, so either database reads it alike (ADR-0069).
 */
export function holdsName(text: string, typed: string, { begins = false } = {}): { sql: string; params: string[] } {
  if (!typed.trim()) return { sql: '1 = 1', params: [] };
  const words = nameWords(typed);
  if (!words.length) return { sql: '1 = 0', params: [] };
  const straight = `replace(replace(lower(${text}), '’', ''''), '‘', '''')`;
  const apart = begins ? `' ' || replace(replace(replace(${straight}, '-', ' '), '.', ' '), '_', ' ')` : straight;
  return {
    sql: `(${words.map(() => `${apart} LIKE ? ESCAPE '\\'`).join(' AND ')})`,
    params: words.map((word) => `${begins ? '% ' : '%'}${word.replace(/[\\%_]/g, '\\$&')}%`),
  };
}
