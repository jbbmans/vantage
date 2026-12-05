/** What a change saved, in the words a toast uses, in the order the dialog asks. */
const CHANGE_WORDS: Record<string, string> = { billet: 'billet', billet_id: 'billet', primary: 'primary unit', assignment_start: 'assignment start', assignment_end: 'assignment end', supervisor: 'supervisor', checked_in: 'check-in' };

/** "Billet and supervisor saved for LCpl Okafor." from what the server says it changed. */
export function savedSentence(changed: string[], name: string): string {
  const words = [...new Set(changed.map((c) => CHANGE_WORDS[c]).filter(Boolean))];
  if (!words.length) return 'Nothing changed.';
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} saved for ${name}.`;
}
