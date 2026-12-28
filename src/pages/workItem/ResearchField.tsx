import { FileCheck2 } from 'lucide-react';
import { Button, Field, Input, NumberInput, Select } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import type { ProcedureField } from '../../../shared/procedures';
import type { CaseEventView } from '../../../shared/caseView';

/** A field that takes more than one value keeps its place on the form once one is recorded. */
export const repeats = (f: ProcedureField) => Boolean(f.multiple || f.again);

export function ResearchField({ f, have, value, reference, notShown, onValue, onReference, onNotShown, extra, setExtra }: {
  f: ProcedureField; have: CaseEventView[]; value: string; reference: string; notShown: boolean;
  onValue: (v: string) => void; onReference: (v: string) => void; onNotShown: (v: boolean) => void;
  extra?: Array<{ amount: string; reference: string }>; setExtra?: (fn: (p: Array<{ amount: string; reference: string }>) => Array<{ amount: string; reference: string }>) => void;
}) {
  const more = repeats(f);
  const label = have.length && more ? `Another ${f.label.toLowerCase()}` : f.label;
  const showInput = !have.length || more;
  return (
    <div>
      {have.length > 0 && (
        <p className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
          <FileCheck2 className="h-3.5 w-3.5 text-good" aria-hidden /><span className="font-medium text-ink-2">{f.label}:</span>
          {have.map((e) => `${e.body.display}${e.body.reference ? ` (${e.body.reference})` : ''}`).join(', ')}
          {have[0].body.source === 'source_file' ? <span className="chip">from the imported sheet</span> : null}
        </p>
      )}
      {showInput && (
        <div className={cn('grid grid-cols-1 gap-2', more && 'sm:grid-cols-[1fr_12rem]', f.allowNotShown && 'sm:grid-cols-[1fr_auto]')}>
          <Field label={<>{label}{f.optional && <span className="ml-1.5 text-xs font-normal text-ink-3">optional</span>}</>} hint={f.hint || (f.money ? 'As shown, e.g. 45,000.00' : undefined)}>
            {f.options
              ? <Select value={value} onValueChange={onValue} placeholder="Choose" options={f.options.map((o) => ({ value: o.key, label: o.label }))} />
              : f.money || f.quantity
                ? <NumberInput value={notShown ? '' : value} disabled={notShown} onChange={(e) => onValue(e.target.value)} placeholder={notShown ? 'Not shown' : f.quantity ? '0' : '0.00'} />
                : <Input value={value} onChange={(e) => onValue(e.target.value)} />}
          </Field>
          {more && <Field label={f.referenceLabel || 'Reference'}><Input value={reference} onChange={(e) => onReference(e.target.value)} placeholder="Invoice number" /></Field>}
          {f.allowNotShown && (
            <label className="flex cursor-pointer items-center gap-1.5 self-end pb-2.5 text-xs text-ink-3" title="The report shows a dash. That is recorded as its own fact, not as zero.">
              <input type="checkbox" checked={notShown} onChange={(e) => onNotShown(e.target.checked)} /><span>Not shown<span className="sr-only"> ({label})</span></span>
            </label>
          )}
        </div>
      )}
      {extra && setExtra && extra.map((inv, i) => (
        <div key={i} className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_12rem]">
          <Field label={`${f.label.replace(/ amount$/i, '')} ${have.length + i + 2}`}><NumberInput value={inv.amount} onChange={(e) => setExtra((p) => p.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} placeholder="0.00" /></Field>
          <Field label="Reference"><Input value={inv.reference} onChange={(e) => setExtra((p) => p.map((x, j) => (j === i ? { ...x, reference: e.target.value } : x)))} /></Field>
        </div>
      ))}
      {extra && setExtra && <Button size="xs" variant="ghost" className="mt-1" onClick={() => setExtra((p) => [...p, { amount: '', reference: '' }])}>+ Add another</Button>}
    </div>
  );
}
