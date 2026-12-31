import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Button, Field, Input, NumberInput, Select, Textarea } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { useMetrics, invalidateDomains } from '@/lib/queries';
import * as api from '@/lib/api';
import { emptied } from '@/lib/useAct';
import { todayIso } from '@/lib/utils';
import { formatCents, parseMoney } from '../../../shared/money';
import { ACTION_LIMITS, actionNoteProblem } from '../../../shared/api/work';
import type { WorkItemView } from '../../../shared/caseView';
import { newKey } from '@/lib/newKey';

export function ActionForm({ itemId, item, canResolve, onDone }: { canResolve: boolean; itemId: string; item: WorkItemView; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const cfg = useMetrics();
  const [kind, setKind] = useState('worked');
  const [quantity, setQuantity] = useState('');
  const [unitLabel, setUnitLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [amountType, setAmountType] = useState('');
  const [note, setNote] = useState('');
  const [draftRecord, setDraftRecord] = useState(true);
  const [resolve, setResolve] = useState(false);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);
  // Read figures the way Quick Log does ("1,118.38", "$1,118.38"). Number() alone gives NaN, which
  // JSON sends as null, so the amount vanished while the toast said it was recorded.
  const count = quantity.trim() ? Number(quantity.replace(/[$,\s]/g, '')) : null;
  const countError = count != null && !Number.isFinite(count) ? 'That is not a number.' : undefined;
  const money = amount.trim() ? parseMoney(amount) : null;
  const amountError = money && !money.ok ? money.error : undefined;
  const noteLimit = draftRecord ? ACTION_LIMITS.entry : ACTION_LIMITS.note;
  const noteError = actionNoteProblem(note.length, draftRecord);
  const submit = async () => {
    if (busy || (kind === 'resolved' && !canResolve)) return;
    if (countError || amountError) { toast.error(countError ? `How many: ${countError}` : `${cfg.currency_label} moved: ${amountError}`); return; }
    if (noteError) { toast.error(noteError); return; }
    setBusy(true);
    try {
      const res = await api.recordWorkAction(itemId, {
        kind, note: note || null, occurred_at: todayIso(),
        quantity: count, unit_label: unitLabel || null,
        dollar_amount: money?.ok ? money.cents / 100 : null, dollar_type: money?.ok ? amountType || null : null,
        draft_record: draftRecord, resolve: canResolve && (resolve || kind === 'resolved'),
      }, key);
      toast.success(res.activity_id ? 'Recorded, and added to your own record.' : 'Recorded.');
      setKey(newKey()); setNote(emptied(note)); setQuantity(emptied(quantity)); setAmount(emptied(amount));
      if (res.activity_id) invalidateDomains(qc, 'activity');
      onDone();
    } catch (e) {
      // The earlier attempt was saved and this one differs: show the case as it is, and let the change go as a new action.
      if (e instanceof api.ApiError && e.code === 'idempotency_conflict') { setKey(newKey()); onDone(); }
      toast.error(api.errorText(e));
    }
    finally { setBusy(false); }
  };
  return (
    <section className="card space-y-3.5 p-5 sm:p-6" aria-label="What did you do?">
      <h2 className="text-lg font-semibold tracking-[-0.015em] text-ink">What did you do?</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <Select value={kind} onValueChange={setKind} options={['worked', 'contacted', 'escalated', 'corrected', 'reconciled', 'validated', 'resolved', 'noted'].filter((k) => canResolve || k !== 'resolved').map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1) }))} />
        </Field>
        <Field label="How many" hint="Leave blank if this did not move a countable amount." error={countError}><NumberInput value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="30" /></Field>
        <Field label="Of what"><Input value={unitLabel} maxLength={ACTION_LIMITS.unit_label} onChange={(e) => setUnitLabel(e.target.value)} placeholder={item.unit_label || 'ULOs'} list="work-units" /></Field>
        <datalist id="work-units">{cfg.unit_suggestions.map((u) => <option key={u} value={u} />)}</datalist>
        <div><Field label={`${cfg.currency_label} moved`} error={amountError}><NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1118.38" /></Field>
          {item.source_file_id && item.amount != null && !amount && (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => setAmount(item.amount!.toFixed(2))}>
              Use sheet amount {formatCents(Math.round(item.amount * 100))}
            </Button>
          )}
        </div>
        <Field label="Which kind of value" hint="An amount with no type cannot be counted toward anything.">
          <Select value={amountType} placeholder="Choose a type" onValueChange={setAmountType} disabled={amount === ''} options={cfg.value_types.map((t) => ({ value: t.key, label: t.summable ? t.label : `${t.label} (tracked separately)` }))} />
        </Field>
      </div>
      <Field label="What happened" hint={`${note.length.toLocaleString()} of ${noteLimit.toLocaleString()} characters`} error={noteError}><Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Confirmed the supporting document with the vendor and released the balance." /></Field>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={draftRecord} onChange={(e) => setDraftRecord(e.target.checked)} />Also add this to my own record</label>
        {canResolve && <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" disabled={kind === 'resolved'} checked={resolve || kind === 'resolved'} onChange={(e) => setResolve(e.target.checked)} />This closes it out</label>}
      </div>
      <div className="flex justify-end"><Button variant="primary" loading={busy} onClick={submit}><Check className="h-4 w-4" />Record what you did</Button></div>
    </section>
  );
}
