/**
 * Whether an entry's Result says anything. In a file of its own because the browser's first load counts outcomes too,
 * and the writer that tidies them for print (shared/writer/facts.ts) carries a large word list.
 */
const PLACEHOLDER_WORDS = /^(?:n\.?\s?\/?\s?a\.?|tbd|tbc|none|nil|null|pending|unknown)$/i;
/** Letters or digits a plain-character form keeps: a lone dash, an ellipsis, an arrow or a script the writer cannot print say nothing. */
export const speaks = (s: string) => /[a-z0-9]/i.test(s.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));

/** Whether a typed outcome says anything: "N/A", "TBD!" and a lone dash hold the field's place and are no outcome. */
export function hasOutcome(result: unknown): boolean {
  const text = String(result ?? '').replace(/\p{Extended_Pictographic}|\uFE0F|!/gu, '').replace(/\s+/g, ' ').trim().replace(/[\s.;,:]+$/, '');
  return speaks(text) && !PLACEHOLDER_WORDS.test(text);
}
