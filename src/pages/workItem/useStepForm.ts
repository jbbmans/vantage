import type { SetStateAction } from 'react';
import { useKept } from '@/lib/useKept';

type Extra = Array<{ amount: string; reference: string }>;
/**
 * The request key of each entry a step's form sends, by what the entry is. A try that failed goes again under its own key,
 * so one the server did save, its answer lost on the way, is not recorded twice. An entry that was saved is finished
 * with its key: the next one like it is a new entry, unless it is the same press again.
 */
export type StepKeys = Record<string, { key: string; saved?: string } | undefined>;

const blank = () => ({ values: {} as Record<string, string>, notShown: {} as Record<string, boolean>, extra: [] as Extra, keys: {} as StepKeys, sent: '' });
type StepFields = ReturnType<typeof blank>;
/** Everything a person put on the form, as one text: the same text again is the same form. */
const wordsOf = (f: StepFields) => JSON.stringify([
  Object.entries(f.values).filter(([, value]) => value).sort(),
  Object.keys(f.notShown).filter((field) => f.notShown[field]).sort(),
  f.extra.filter((row) => row.amount || row.reference),
]);
const NOTHING = wordsOf(blank());
/** Words that were recorded stay on the form for the entry that follows, and are not kept once the step is off the screen. */
const worded = (f: StepFields) => { const words = wordsOf(f); return words !== NOTHING && words !== f.sent; };
const after = <T,>(change: SetStateAction<T>, now: T) => (typeof change === 'function' ? (change as (now: T) => T)(now) : change);

/**
 * What a step's form holds, there again when the person leaves the document to look something up and comes back
 * (useKept.ts). The request keys go with the words: pressed again after an answer that was lost, it is the same entry.
 */
export function useStepForm(itemId: string, step: string) {
  const [{ values, notShown, extra, keys }, hold] = useKept('step', `${itemId}.${step}`, blank, worded);
  return {
    values, notShown, extra, keys,
    set: (field: string, value: string) => hold((now) => ({ values: { ...now.values, [field]: value } })),
    setNotShown: (change: SetStateAction<Record<string, boolean>>) => hold((now) => ({ notShown: after(change, now.notShown) })),
    setExtra: (change: SetStateAction<Extra>) => hold((now) => ({ extra: after(change, now.extra) })),
    setKeys: (next: StepKeys) => hold({ keys: next }),
    /** Everything on the form now was recorded. */
    setSent: () => hold((now) => ({ sent: wordsOf(now) })),
  };
}
