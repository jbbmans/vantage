import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { Button, Field, Input, NumberInput, Select, Textarea } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { emptied } from '@/lib/useAct';
import { useKept } from '@/lib/useKept';
import type { Procedure } from '../../../shared/procedures';
import { newKey, renewed } from '@/lib/newKey';

const FREE_KINDS = [
  { value: 'question', label: 'Question' },
  { value: 'finding', label: 'Finding' },
  { value: 'note', label: 'Note' },
  { value: 'observation', label: 'Observation (a value you read)' },
] as const;

/** The name the entry is sent under goes with its words: pressed again after an answer that was lost, it is the same entry. */
const blank = () => ({ open: false, kind: 'finding' as string, text: '', amount: '', field: 'other', system: 'DAI', key: newKey() });
const worded = (f: ReturnType<typeof blank>) => Boolean(f.text || f.amount);

export function EntryComposer({ itemId, procedure, onDone }: { itemId: string; procedure: Procedure | null; onDone: () => void }) {
  const toast = useToast();
  const [{ open, kind, text, amount, field, system, key }, set] = useKept('entry', itemId, blank, worded);
  const [busy, setBusy] = useState(false);
  const fieldOptions = useMemo(() => [{ value: 'other', label: 'Something else', count: false, money: false }, ...(procedure?.steps.flatMap((s) => (s.fields || []).filter((f) => !f.options)) || []).map((f) => ({ value: f.key, label: f.label, count: Boolean(f.quantity), money: Boolean(f.money) }))], [procedure]);
  const isCount = (value: string) => fieldOptions.some((f) => f.value === value && f.count);
  const count = isCount(field);
  /** A count or an amount of money is recorded as that figure: words alone are refused for it. */
  const needsFigure = count || fieldOptions.some((f) => f.value === field && f.money);
  /** Dollars and a count are not the same figure, so one typed for the other goes. */
  const chooseField = (next: string) => set({ field: next, ...(isCount(next) !== count ? { amount: '' } : {}) });

  const figure = amount.trim();
  const submit = async () => {
    setBusy(true);
    try {
      const body = kind === 'observation'
        // With a figure, the words go beside it; without one, they are the value. "Something else" has no name to show, and
        // the words are not one: cut to fit a label, they would be said twice. A count is a value and never an amount.
        ? { kind, field, label: field === 'other' ? 'Observation' : null, ...(figure ? { ...(count ? { value_text: figure } : { amount: figure }), text } : { value_text: text }), system }
        : { kind, text };
      await api.recordEntry(itemId, body, key);
      toast.success('Added to the history.');
      // What was typed since stays, in the form it is in, and what was sent does not stay beside it to be sent again.
      set((now) => ({
        key: renewed(key)(now.key), text: emptied(text)(now.text), amount: emptied(amount)(now.amount),
        ...(now.text === text && now.amount === amount && now.system === system ? { system: 'DAI', open: false } : {}),
      }));
      onDone();
    } catch (e) {
      // The earlier try was saved and this one differs: show the case as it is, and let the change go as a new entry.
      if (e instanceof api.ApiError && e.code === 'idempotency_conflict') { set((now) => ({ key: renewed(key)(now.key) })); onDone(); }
      toast.error(api.errorText(e));
    }
    finally { setBusy(false); }
  };

  if (!open) {
    return (
      <div className="flex flex-wrap gap-2">
        {FREE_KINDS.map((k) => (
          <Button key={k.value} size="sm" onClick={() => set({ kind: k.value, open: true })}>{k.value === 'observation' ? 'Record a value' : `Add a ${k.label.toLowerCase()}`}</Button>
        ))}
      </div>
    );
  }
  return (
    <section className="card p-5" aria-label="Add to the history">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[14rem_1fr]">
        <Field label="Kind"><Select value={kind} onValueChange={(v) => set({ kind: v })} options={FREE_KINDS.map((k) => ({ value: k.value, label: k.label }))} /></Field>
        {kind === 'observation' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Which value"><Select value={field} onValueChange={chooseField} options={fieldOptions} /></Field>
            <Field label={count ? 'How many' : 'Amount'} hint={count ? 'A count, not dollars' : needsFigure ? 'Dollars and cents' : 'Leave blank to describe it instead'}><NumberInput value={amount} onChange={(e) => set({ amount: e.target.value })} placeholder={count ? '0' : '0.00'} /></Field>
          </div>
        ) : <span />}
      </div>
      <Field label={kind === 'observation' ? 'What you saw' : kind === 'question' ? 'What you need to find out' : 'What you found'} className="mt-3">
        <Textarea rows={3} value={text} onChange={(e) => set({ text: e.target.value })} />
      </Field>
      {kind === 'observation' && <Field label="Where you read it" hint="The system of record, or the report" className="mt-3"><Input value={system} onChange={(e) => set({ system: e.target.value })} /></Field>}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => set(blank())}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={kind === 'observation' ? !figure && (needsFigure || !text.trim()) : !text.trim()} onClick={submit}><Check className="h-4 w-4" />Add</Button>
      </div>
    </section>
  );
}
