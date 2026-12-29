/**
 * Looking for a person by name, typed the way people write one: "Sam Van Dyke", "Van Dyke, Sam", "SSgt Van Dyke", or part
 * of one. Every word typed has to be there, in any order. A phone's curly apostrophe is the straight one.
 */
const straight = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'");

/** The words of what was typed. A username or a double name is written with marks between its parts, which are words too. */
export const searchWords = (typed: string): string[] => straight(typed).split(/[\s,.@_-]+/).filter(Boolean);

/** Is every word in this text? */
export function holdsWords(text: string, words: string[]): boolean {
  const all = straight(text);
  return words.every((word) => all.includes(word));
}
