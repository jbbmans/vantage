/**
 * The standing messages: the service's sign-in message and each Unit Instance's welcome message. Plain text only, shown
 * as text, never as markup; line breaks are kept. The server keeps a message as `tidyMessage` answers it and refuses one
 * `messageProblem` names; the consoles use the same rules, so what is typed is what is kept. Timed announcements have
 * rules of their own (shared/announcements.ts).
 */

export const SIGN_IN_MESSAGE_MAX = 500;
export const WELCOME_MESSAGE_MAX = 800;
/** The most characters a welcome message may arrive with, blanks and all. More is refused as it arrived, before it is tidied. */
export const WELCOME_MESSAGE_SENT_MAX = 4000;
export const MESSAGE_MAX_LINES = 12;

/**
 * As it is kept: line endings as \n, no space at a line's end, at most one blank line in a row, trimmed. A line's end
 * is trimmed in one pass: a pattern for the spaces at its end read a long run of them once for every space in it.
 */
export function tidyMessage(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** A control character other than the line break, or a Unicode line or paragraph separator: each prints as nothing or moves the text about. */
function hasControl(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0x0a) continue;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

/** Why a tidied message cannot be kept, in a few words for the field, or null. */
export function messageProblem(text: string, max: number): string | null {
  if (text.length > max) return `At most ${max} characters.`;
  if (text.split('\n').length > MESSAGE_MAX_LINES) return `At most ${MESSAGE_MAX_LINES} lines.`;
  if (hasControl(text)) return 'Plain text only: letters, numbers, punctuation and line breaks.';
  return null;
}
