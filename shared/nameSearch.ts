/**
 * Looking for a person by name, typed the way people write one: "Sam Van Dyke", "Van Dyke, Sam", "SSgt Van Dyke", or part
 * of one. Every word typed has to be there, in any order. A phone's curly apostrophe is the straight one, and the marks on
 * a letter are left off both sides: "Munoz" is how Muñoz is typed on most keyboards here, and how some systems print it.
 */
const WITHOUT_A_BASE: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe' };
/** A name as it is looked for: lower case, its letters plain. The searches in the database use it too, as fold(…, 'name'). */
export const plainName = (text: string): string => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[øłđßæœ]/g, (c) => WITHOUT_A_BASE[c]).replace(/[‘’]/g, "'");

/** The words of what was typed. A username or a double name is written with marks between its parts, which are words too. */
export const searchWords = (typed: string): string[] => plainName(typed).split(/[\s,.@_-]+/).filter(Boolean);

/** Is every word in this text? */
export function holdsWords(text: string, words: string[]): boolean {
  const all = plainName(text);
  return words.every((word) => all.includes(word));
}
