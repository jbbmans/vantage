import { useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import { Badge, Button, Field, Input, NumberInput, Panel, Select, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { personName } from '@/components/work';
import { useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import { cn, formatStamp, timeAgo } from '@/lib/utils';
import { describeEvent } from '../../../shared/caseModel';
import { fieldsOf, stepObject, actedOn, midSentence, type Procedure } from '../../../shared/procedures';
import { parseMoney } from '../../../shared/money';
import type { CaseEventView, CaseIntegrity, EventBody } from '../../../shared/caseView';
import { NO_VALUE } from '../../../shared/metrics';
import { IntegrityBadge } from './IntegrityBadge';
import { newKey } from '@/lib/newKey';

const QUIET = new Set(['created', 'procedure_applied']);

export function HistoryPanel({ itemId, events, people, procedure, canCorrect, onDone, integrity }: { itemId: string; events: CaseEventView[]; people: Record<string, { name: string; rank: string | null }>; procedure: Procedure | null; canCorrect: boolean; onDone: () => void; integrity: CaseIntegrity }) {
  const [showAll, setShowAll] = useState(false);
  const [correcting, setCorrecting] = useState<CaseEventView | null>(null);
  const { data: identity } = useIdentity();
  const ordered = [...events].reverse();
  const visible = showAll ? ordered : ordered.filter((e) => !QUIET.has(e.kind)).slice(0, 25);
  const stepTitle = (k: string | null) => procedure?.steps.find((s) => s.key === k)?.title;
  const who = (id: string | null) => (id === identity?.user.id ? 'You' : id ? personName(people[id]) : 'Vantage');
  const sentence = (e: CaseEventView) => historySentence(e, procedure);

  return (
    <Panel title="History" subtitle="Every change, who made it, and where each value came from. Nothing is edited; corrections are added." action={<span className="flex items-center gap-2"><IntegrityBadge integrity={integrity} /><History className="h-4 w-4 text-ink-3" aria-hidden /></span>} bodyClassName="p-0">
      <ol className="divide-y divide-line">
        {visible.map((e) => (
          <li key={e.id} className="group flex gap-3 px-5 py-3 text-sm">
            <span className="w-24 shrink-0 text-xs text-ink-3"><time dateTime={e.created_at} className="block">{timeAgo(e.created_at)}</time><span className="fig block text-2xs">{formatStamp(e.created_at)}</span></span>
            <span className="min-w-0 flex-1">
              <span className="text-ink">
                <span className="font-medium">{who(e.actor_id)}</span>{' '}
                {e.kind === 'handed_off' ? <>handed this to <span className="font-medium">{who(e.subject_id)}</span></>
                  : e.kind === 'assigned' ? <>assigned this to <span className="font-medium">{who(e.subject_id)}</span></>
                  : e.kind === 'claim_expired' ? (e.body.reason === 'left_unit' ? <>released {who(e.subject_id)}’s claim when they left the unit</> : <>released {who(e.subject_id)}’s claim after it sat untouched</>)
                  : <span className={cn(e.superseded && 'line-through')}>{sentence(e)}</span>}
              </span>
              {e.kind === 'source_revised' && Array.isArray(e.body.changes) && (
                <span className="mt-1.5 block space-y-0.5 rounded-lg bg-surface-2/70 px-3 py-2 text-xs ring-1 ring-inset ring-line">
                  {(e.body.changes as Array<{ field: string; from: string | null; to: string | null }>).slice(0, 8).map((ch) => <span key={ch.field} className="block text-ink-2"><span className="font-medium text-ink">{ch.field}</span>: <span className="line-through">{ch.from ?? NO_VALUE}</span> → {ch.to ?? NO_VALUE}</span>)}
                </span>
              )}
              {Boolean(e.body.note || e.body.rationale || (e.body.text && !['note', 'finding', 'question'].includes(e.kind)) || e.body.reason) && (
                <span className="mt-0.5 block text-ink-2">“{String(e.body.note || e.body.rationale || e.body.text || e.body.reason)}”</span>
              )}
              {/* The note on a hand-off is optional, so its absence is said where the reason would stand. */}
              {e.kind === 'handed_off' && !String(e.body.note ?? '').trim() && <span className="mt-0.5 block text-xs italic text-ink-3">No reason given</span>}
              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                {Boolean(e.body.source) && e.kind === 'observation' && <Badge tone={e.body.source === 'source_file' ? 'neutral' : 'info'}>{e.body.source === 'source_file' ? 'From the imported sheet' : 'Read by hand'}</Badge>}
                {typeof e.body.reference === 'string' && e.body.reference && <Badge>{e.body.reference}</Badge>}
                {e.step && stepTitle(e.step) && <span className="text-xs text-ink-3">{stepTitle(e.step)}</span>}
                {e.superseded && <Badge tone="warn">{e.kind === 'resolved' ? 'Undone' : 'Corrected later'}</Badge>}
                {e.supersedes_id && e.kind !== 'reopened' && <Badge tone="info">Correction</Badge>}
                {e.body.backfilled ? <span className="text-xs text-ink-3">(from before history was kept)</span> : null}
                {/* At a desk it waits for the pointer to reach the row. A touch screen has no pointer to wait for, so it is always drawn there. */}
                {canCorrect && e.kind === 'observation' && !e.superseded && (
                  <button type="button" onClick={() => setCorrecting(e)} className="ml-1 text-xs font-medium text-accent transition-opacity hover:underline focus:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0">Correct</button>
                )}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {(ordered.length > visible.length || showAll) && (
        <div className="border-t border-line px-5 py-2 text-right">
          <Button size="xs" variant="ghost" onClick={() => setShowAll((v) => !v)}><ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showAll && 'rotate-180')} />{showAll ? 'Show less' : `Show all ${ordered.length}`}</Button>
        </div>
      )}
      {correcting && <CorrectDialog itemId={itemId} entry={correcting} events={events} procedure={procedure} onRefresh={onDone} onClose={() => setCorrecting(null)} />}
    </Panel>
  );
}

function historySentence(e: CaseEventView, procedure: Procedure | null): string {
  const b = e.body || {};
  const step = procedure?.steps.find((s) => s.key === (b.step || e.step));
  const stepName = step ? midSentence(step.title) : midSentence(String(b.step || e.step || 'the step').replace(/_/g, ' '));
  switch (e.kind) {
    case 'observation': return `recorded ${midSentence(describeEvent(e.kind, b))}`;
    case 'decision': {
      const d = procedure?.steps.find((s) => s.decision?.key === b.decision)?.decision;
      const choice = d?.choices.find((c) => c.key === b.choice)?.label;
      return `decided: ${choice ? midSentence(choice) : midSentence(describeEvent(e.kind, b))}`;
    }
    case 'calculation': return `calculated ${midSentence(describeEvent(e.kind, b))}`;
    case 'funds_check': return `recorded a funds check: ${b.result}${b.system ? ` in ${b.system}` : ''}`;
    case 'verification': return `${b.result === 'verified' ? 'verified' : 'checked, and could not verify,'} ${step && step.kind === 'verification' ? stepName.replace(/^verify (that )?/, '') : midSentence(String(b.check || '').replace(/_/g, ' '))}`;
    case 'external_event': return `saw ${midSentence(stepObject(step?.title || String(b.step || e.step || 'the step').replace(/_/g, ' ')))} ${b.event}${b.system ? ` in ${b.system}` : ''}`;
    case 'action_prepared': return `${actedOn('prepared', step?.title || stepName)}, not submitted yet`;
    case 'action_submitted': return actedOn('submitted', step?.title || stepName);
    case 'question': return `asked: ${b.text || ''}`;
    case 'finding': return `found: ${b.text || ''}`;
    case 'note': return `noted: ${b.text || ''}`;
    case 'action_recorded': return `recorded work: ${String(b.action || 'worked')}${b.quantity != null ? `, ${b.quantity} ${b.unit_label || ''}`.trimEnd() : ''}`;
    case 'claimed': return 'claimed this';
    case 'released': return 'released this';
    case 'resolved': return b.self_resolved ? 'resolved this, having verified its outcome themselves' : 'resolved this';
    case 'reopened': return e.supersedes_id ? 'undid the close and reopened this' : 'reopened this';
    case 'created': return 'brought this in';
    case 'source_revised': return `saw the source sheet change${Array.isArray(b.changes) ? ` (${b.changes.length} value${b.changes.length === 1 ? '' : 's'})` : ''}`;
    case 'procedure_applied': return b.confirms ? `confirmed ${procedure?.title || b.procedure} v${b.version}, which the import chose from the words on the row` : b.from_version ? `moved this to procedure v${b.version} from v${b.from_version}` : `put this under ${procedure?.title || b.procedure} v${b.version}`;
    default: return midSentence(describeEvent(e.kind, b));
  }
}

function CorrectDialog({ itemId, entry, events, procedure, onRefresh, onClose }: { itemId: string; entry: CaseEventView; events: CaseEventView[]; procedure: Procedure | null; onRefresh: () => void; onClose: () => void }) {
  const toast = useToast();
  // The field as the research step offers it: a chosen value is corrected from the same list, as the server takes nothing
  // else, and a quantity as a count. A value under no field of this procedure keeps the plain box.
  const field = fieldsOf(procedure).find((f) => f.key === entry.body.field);
  const money = !field?.quantity && (Number.isSafeInteger(entry.body.amount_cents) || entry.body.not_shown);
  const [value, setValue] = useState('');
  const [notShown, setNotShown] = useState(false);
  // A correction is read by hand, so it does not carry over that the value it replaces came from the sheet. One recorded
  // with no source starts with none: what is corrected may be something else.
  const [system, setSystem] = useState(() => (entry.body.source === 'source_file' ? 'DAI' : String(entry.body.system ?? '')));
  const [reason, setReason] = useState('');
  const [during, busy] = usePending();
  // The value and the reason are two requests, each with its own key. A try that failed goes again under the same key, so
  // one the server did save, its answer lost on the way, is not recorded twice.
  const [key, setKey] = useState(newKey);
  const [whyKey, setWhyKey] = useState(newKey);
  // What stands recorded: the entry, or the correction this dialog has saved. An entry is corrected once, so a value
  // changed after that corrects the correction. One saved without an answer is found on the case once it is read again.
  const [target, setTarget] = useState(entry);
  const [unheard, setUnheard] = useState(false);
  const current = (unheard && events.find((e) => e.supersedes_id === target.id)) || target;

  /** True when the correction already saved says what the form says, so only the reason is left to send. */
  const saved = () => {
    if (current.id === entry.id || String(current.body.system ?? '') !== system.trim()) return false;
    if (notShown) return current.body.not_shown === true;
    if (!money) return String(current.body.value_text ?? '').trim() === value.trim();
    const amount = parseMoney(value);
    return amount.ok && amount.cents === current.body.amount_cents;
  };

  const submit = () => during(async (here) => {
    let sending: 'value' | 'reason' = 'value';
    try {
      if (!saved()) {
        const { event } = await api.recordEntry(itemId, {
          kind: 'observation', field: entry.body.field, label: entry.body.label, step: entry.step ?? null, supersedes: current.id,
          ...(notShown ? { not_shown: true } : money ? { amount: value } : { value_text: value }),
          // The words beside a value under no field are what names it, so they go with the correction. A named value's words
          // describe the reading being replaced, and stay with that.
          ...(entry.body.field === 'other' && entry.body.text ? { text: entry.body.text } : {}),
          system, reference: entry.body.reference || null, observed_on: null,
        }, key);
        setTarget({ ...current, id: event.id, supersedes_id: event.supersedes_id, body: JSON.parse(event.body) as EventBody });
        setUnheard(false); setKey(newKey());
      }
      sending = 'reason';
      await api.recordEntry(itemId, { kind: 'note', text: `Corrected ${String(entry.body.label || entry.body.field).toLowerCase()}: ${reason}`, step: entry.step ?? null }, whyKey);
      toast.success('Corrected. The original is kept.');
      onRefresh();
      if (here()) onClose();
    } catch (e) {
      // The earlier try was saved and this one differs: show the case as it is, and let the change go as a new entry.
      if (e instanceof api.ApiError && e.code === 'idempotency_conflict') {
        if (sending === 'reason') setWhyKey(newKey());
        else { setTarget(current); setUnheard(true); setKey(newKey()); }
        // Only after an answer: with the connection down the read fails too, and the page would give way to its error
        // screen, taking this dialog and the reason typed in it.
        onRefresh();
      } else if (sending === 'reason' && !here()) onRefresh(); // Closed meanwhile: the history behind has yet to show the correction.
      toast.error(api.errorText(e));
    }
  });

  /** Closed with the correction saved and its reason not: the history behind still has to show the correction. */
  const close = () => { if (target.id !== entry.id) onRefresh(); onClose(); };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={`Correct: ${entry.body.label || entry.body.field}`} size="sm"
      description="The original stays in the history, marked as corrected. Calculations that used it will show as stale."
      footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" loading={busy} disabled={(!value.trim() && !notShown) || !reason.trim()} onClick={submit}>Record the correction</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-ink-2">Recorded: <span className="fig font-medium text-ink">{String(current.body.display ?? '')}</span></p>
        <Field label="Correct value" hint={field?.quantity ? 'A count, not dollars' : undefined}>
          {field?.options
            ? <Select value={value} onValueChange={setValue} placeholder="Choose" options={field.options.map((o) => ({ value: o.key, label: o.label }))} />
            : money || field?.quantity
              ? <NumberInput value={value} disabled={notShown} onChange={(e) => setValue(e.target.value)} placeholder={field?.quantity ? '0' : '0.00'} />
              : <Input value={value} onChange={(e) => setValue(e.target.value)} />}
        </Field>
        {typeof entry.body.field === 'string' && entry.body.field.endsWith('_amount') && <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={notShown} onChange={(e) => setNotShown(e.target.checked)} />The source shows no amount</label>}
        <Field label="Where you read it" hint="The system of record, or the report"><Input value={system} onChange={(e) => setSystem(e.target.value)} /></Field>
        <Field label="Why" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Read the wrong line; the award is 91,000.00." /></Field>
      </div>
    </Dialog>
  );
}
