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
type Words = Pick<StepFields, 'values' | 'notShown' | 'extra'>;
/** Everything a person put on the form, part by part. */
const partsOf = (f: Words) => [
  Object.entries(f.values).filter(([, value]) => value).sort(),
  Object.keys(f.notShown).filter((field) => f.notShown[field]).sort(),
  f.extra.filter((row) => row.amount || row.reference),
] as const;
export type StepWords = ReturnType<typeof partsOf>;
/** The same, as one text: the same text again is the same form. */
const wordsOf = (f: Words) => JSON.stringify(partsOf(f));
const NOTHING = wordsOf(blank());
/** Whether everything on the form now was on it then: what was recorded may have left it, and nothing was typed since. */
const nothingNew = (then: StepWords, now: StepWords) => now.every((part, i) => {
  const had = new Set(then[i].map((item) => JSON.stringify(item)));
  return part.every((item) => had.has(JSON.stringify(item)));
});
/**
 * Words that were recorded stay on the form for the entry that follows, and are not kept once the step is off the screen.
 * An entry that was sent and not yet answered is kept with its key whatever the form holds, words or none: pressed again
 * after a look at another page it is the same entry, where a new key would record it twice.
 */
const worded = (f: StepFields) => {
  const words = wordsOf(f);
  return (words !== NOTHING && words !== f.sent) || Object.values(f.keys).some((entry) => entry && !entry.saved);
};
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
    /** What the form holds as a button is pressed, for `setSent` once the answers are in. */
    pressed: (): StepWords => partsOf({ values, notShown, extra }),
    /**
     * Everything on the form at the press was recorded. What is on it now counts as recorded too, unless something was
     * typed while the entries were on their way: that was never sent, so it stays words to keep.
     */
    setSent: (atPress: StepWords) => hold((now) => (nothingNew(atPress, partsOf(now)) ? { sent: wordsOf(now) } : {})),
  };
}
