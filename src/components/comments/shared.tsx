import { cn } from '@/lib/utils';
import type { RequestKind, Told } from '../../../shared/workflowMessages';

export type Mode = 'comment' | RequestKind;
export type Refresh = (requests?: boolean) => void;
export type Say = (text: string) => void;

/** "A", "A and B", "A, B and C". */
const joinNames = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** What a comment did, in words: who it told, and which @names reached nobody who can see the record. */
export function toldLine(done: string, told: Told) {
  const parts = [done];
  if (told.told.length) parts.push(`${joinNames(told.told.map((t) => t.name))} ${told.told.length === 1 ? 'was' : 'were'} told you named them.`);
  if (told.not_told.length) parts.push(`${joinNames(told.not_told)} did not reach anyone who can see this record, so nobody was told.`);
  return parts.join(' ');
}

/** How much is written, against the most a message may hold. */
export function Count({ id, length, max }: { id: string; length: number; max: number }) {
  const over = length > max;
  return (
    <span id={id} className={cn('fig text-2xs', over ? 'font-medium text-bad' : 'text-ink-3')}>
      {over ? `Keep it under ${max.toLocaleString()} characters: ${(length - max).toLocaleString()} too many.` : (
        <><span aria-hidden>{length.toLocaleString()}/{max.toLocaleString()}</span><span className="sr-only">{length.toLocaleString()} of {max.toLocaleString()} characters</span></>
      )}
    </span>
  );
}

export const sendKey = (e: React.KeyboardEvent, send: () => void) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
};
