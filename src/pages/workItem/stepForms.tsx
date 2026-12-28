import { Calculator, Check, CheckCircle2, CircleDashed, Lock, Send } from 'lucide-react';
import { Button, Field, Input, NumberInput, Textarea } from '@/components/ui/primitives';
import type { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { WAITING_LABEL } from '../../../shared/caseModel';
import { FORMULAS, type Procedure, type ProcedureStep } from '../../../shared/procedures';
import { formatCents, parseMoney } from '../../../shared/money';
import type { CalculationBody, CaseEventView, CaseView } from '../../../shared/caseView';
import { ResearchField, repeats } from './ResearchField';

/** The one figure each calculation produces, so a Marine's own answer can be checked against it. */
const HEADLINE_FIGURE: Record<string, (body: CalculationBody) => number | null> = {
  umt2way_award_adjustment: (b) => (b.formula === 'umt2way_award_adjustment' ? b.adjustment_cents : null),
  umt_award_shortfall: (b) => (b.formula === 'umt_award_shortfall' ? b.shortfall_cents : null),
  lifecycle_residual: (b) => (b.formula === 'lifecycle_residual' ? b.findings[0]?.residual_cents ?? null : null),
  closeout_excess: (b) => (b.formula === 'closeout_excess' ? b.excess_cents : null),
};

const CALCULATE_LABEL: Record<string, string> = {
  umt2way_award_adjustment: 'Calculate the candidate',
  umt_award_shortfall: 'Calculate the shortfall',
  lifecycle_residual: 'Calculate the open residual',
};

/**
 * One entry a step's form sends. `slot` names the place on the form it came from, where a form sends several; `clear`
 * takes it off the form once it is saved.
 */
export type StepEntry = { slot?: string; body: Record<string, unknown>; clear?: () => void };

export function GateNotice({ message, action }: { message: string; action?: React.ReactNode }) {
  return (
    <div className="mt-4 flex flex-wrap items-start gap-2.5 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25">
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0 flex-1">{message}</span>{action}
    </div>
  );
}

// The step panel calls these as functions rather than rendering them as components, so a step whose kind changes under
// the same key keeps the element tree it had when the forms were written inline.
export function researchForm({ step, values, set, notShown, setNotShown, extra, setExtra, recorded, busy, submit, toast }: {
  step: ProcedureStep; values: Record<string, string>; set: (k: string, v: string) => void;
  notShown: Record<string, boolean>; setNotShown: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  extra: Array<{ amount: string; reference: string }>; setExtra: React.Dispatch<React.SetStateAction<Array<{ amount: string; reference: string }>>>;
  recorded: (field: string) => CaseEventView[]; busy: boolean; submit: (entries: StepEntry[], message: string) => Promise<void>;
  toast: ReturnType<typeof useToast>;
}) {
  const fields = step.fields || [];
  const entries = (): StepEntry[] => {
    const out: StepEntry[] = [];
    for (const f of fields) {
      // A value on the record already has no field on the form, so nothing typed before it was recorded goes with the rest.
      if (recorded(f.key).length && !repeats(f)) continue;
      const v = (values[f.key] || '').trim();
      const clear = () => { set(f.key, ''); set(`${f.key}:ref`, ''); setNotShown((p) => ({ ...p, [f.key]: false })); };
      if (notShown[f.key]) { out.push({ slot: f.key, clear, body: { kind: 'observation', field: f.key, label: f.label, not_shown: true, system: values.system ?? 'DAI' } }); continue; }
      if (v) out.push({ slot: f.key, clear, body: { kind: 'observation', field: f.key, label: f.label, ...(f.money ? { amount: v } : { value_text: v }), reference: values[`${f.key}:ref`] || null, system: values.system ?? 'DAI' } });
      // Emptied where it stands, so the ones after it keep their places.
      if (f.multiple) extra.forEach((inv, i) => {
        if (inv.amount.trim()) out.push({ slot: `${f.key}:${i}`, clear: () => setExtra((p) => p.map((x, j) => (j === i ? { amount: '', reference: '' } : x))), body: { kind: 'observation', field: f.key, label: f.label, amount: inv.amount.trim(), reference: inv.reference || null, system: values.system ?? 'DAI' } });
      });
    }
    return out;
  };
  return (
    <div className="mt-5 space-y-3.5">
      {fields.map((f) => <ResearchField key={f.key} f={f} have={recorded(f.key)} value={values[f.key] || ''} reference={values[`${f.key}:ref`] || ''} notShown={Boolean(notShown[f.key])}
        onValue={(v) => set(f.key, v)} onReference={(v) => set(`${f.key}:ref`, v)} onNotShown={(v) => setNotShown((p) => ({ ...p, [f.key]: v }))}
        extra={f.multiple ? extra : undefined} setExtra={f.multiple ? setExtra : undefined} />)}
      <Field label="Where you read it" hint="The system of record, or the report"><Input value={values.system ?? 'DAI'} onChange={(e) => set('system', e.target.value)} /></Field>
      <div className="flex justify-end">
        <Button variant="primary" loading={busy} onClick={() => {
          const found = entries();
          if (!found.length) { toast.error('Enter at least one value.'); return; }
          void submit(found, found.length === 1 ? 'Recorded.' : `${found.length} values recorded.`);
        }}><Check className="h-4 w-4" />Record what you found</Button>
      </div>
    </div>
  );
}

export function calculationForm({ itemId, step, status, values, set, busy, setBusy, toast, onDone }: {
  itemId: string; step: ProcedureStep; status: { status: string; note: string | null } | null;
  values: Record<string, string>; set: (k: string, v: string) => void;
  busy: boolean; setBusy: (busy: boolean) => void; toast: ReturnType<typeof useToast>; onDone: () => void;
}) {
  const formula = FORMULAS[step.formula || 'umt2way_award_adjustment'];
  const mine = values.mine?.trim() ? parseMoney(values.mine) : null;
  return (
    <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 max-w-xl">
        <p className="text-sm text-ink-2">{formula?.text}</p>
        <p className="mt-1 text-xs text-ink-3">Every input is cited with where it came from. {formula?.applicability}</p>
        {formula && HEADLINE_FIGURE[formula.key] && (
          <Field label="Your figure first" hint="optional; work it out before Vantage does" error={mine && !mine.ok ? mine.error : undefined} className="mt-3 max-w-[16rem]">
            <NumberInput value={values.mine || ''} onChange={(e) => set('mine', e.target.value)} placeholder="0.00" />
          </Field>
        )}
      </div>
      <Button variant="primary" loading={busy} onClick={async () => {
        setBusy(true);
        try {
          // The entry comes back as stored, its body JSON text.
          const event = await api.calculateCase(itemId, step.key);
          const figure = formula && event?.body ? HEADLINE_FIGURE[formula.key]?.(JSON.parse(event.body) as CalculationBody) ?? null : null;
          if (mine?.ok && figure != null) {
            if (mine.cents === figure) toast.success(`Calculated. Your figure matched: ${formatCents(figure)}.`);
            else toast.info(`Calculated: ${formatCents(figure)}. You had ${formatCents(mine.cents)}; the cited inputs below show the difference.`);
          } else toast.success('Calculated.');
          onDone();
        }
        catch (e) { toast.error(api.errorText(e)); }
        finally { setBusy(false); }
      }}><Calculator className="h-4 w-4" />{status?.status === 'attention' ? 'Calculate again' : CALCULATE_LABEL[formula?.key || ''] || 'Calculate'}</Button>
    </div>
  );
}

export function actionStepForm({ step, caseData, requiresMet, prerequisite, onJump, values, set, busy, submit }: {
  step: ProcedureStep; caseData: CaseView; requiresMet: boolean; prerequisite: ProcedureStep | null | undefined; onJump: (key: string) => void;
  values: Record<string, string>; set: (k: string, v: string) => void;
  busy: boolean; submit: (entries: StepEntry[], message: string) => Promise<void>;
}) {
  const prepareOnly = Boolean(step.prepareOnly);
  const gated = Boolean(step.gate);
  // The strict gate takes PASSED and nothing else: a warning is resolved and the check run again, never acknowledged.
  const strict = step.gate === 'funds_check_passed';
  const needsAck = gated && !strict && caseData.latest_funds_check?.result === 'WARNING';
  const fundsBlocked = gated && (!caseData.latest_funds_check || [...(strict ? ['WARNING'] : []), 'FAILED', 'NOT_RUN', 'UNKNOWN'].includes(caseData.latest_funds_check.result));
  const blocked = fundsBlocked || !requiresMet;
  return (
    <div className="mt-5 space-y-3.5">
      {fundsBlocked && <GateNotice message={caseData.latest_funds_check ? `The latest funds check is ${caseData.latest_funds_check.result.replace('_', ' ')}. ${strict ? 'Only a PASSED check permits submission: resolve it and record a new check.' : 'Submission waits on a PASSED check.'}` : 'Record the funds check first. Submission waits on a PASSED check.'} />}
      {!requiresMet && step.requires && <GateNotice message={step.requires.message} action={prerequisite ? <Button size="xs" onClick={() => onJump(prerequisite.key)}>{prerequisite.title}</Button> : undefined} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Reference" hint="The document, modification or request number"><Input value={values.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
        <Field label="Note"><Input value={values.text || ''} onChange={(e) => set('text', e.target.value)} /></Field>
      </div>
      {needsAck && <Field label="The funds check warned. Why is submitting still right?" required><Textarea rows={2} value={values.ack || ''} onChange={(e) => set('ack', e.target.value)} /></Field>}
      {!prepareOnly && step.waitsOn && (
        <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={values.wait !== 'no'} onChange={(e) => set('wait', e.target.checked ? 'yes' : 'no')} />Then wait on {WAITING_LABEL[step.waitsOn].toLowerCase()}</label>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button loading={busy} onClick={() => submit([{ body: { kind: 'action_prepared', reference: values.reference || null, text: values.text || null } }], 'Recorded as prepared. Nothing is submitted yet.')}>Record as prepared</Button>
        {!prepareOnly && (
          <Button variant="primary" loading={busy} disabled={blocked} onClick={() => submit([{ body: { kind: 'action_submitted', reference: values.reference || null, text: values.text || null, control_acknowledgement: values.ack || null, then_wait: step.waitsOn && values.wait !== 'no' ? step.waitsOn : null } }], 'Recorded as submitted. Submitted is not approved.')}>
            <Send className="h-4 w-4" />Record as submitted
          </Button>
        )}
      </div>
    </div>
  );
}

/** Why a second person resolves, in the words the case page uses wherever it says so. */
export const SECOND_PERSON_NOTICE = 'You verified this outcome, so someone else resolves it. Ask another analyst who may resolve work to check it and close it.';

export function resolutionForm({ caseData, onResolve, onJump, onAskCheck, procedure }: { caseData: CaseView; onResolve: () => void; onJump?: (key: string) => void; onAskCheck?: () => void; procedure?: Procedure }) {
  const r = caseData.resolution;
  const checks = r?.checks || [];
  const needs = r?.needs || [];
  const met = r?.met;
  const missing = new Set((met?.missing || []).map((m) => m.check));
  const secondPerson = Boolean(met?.ok && r?.second_person.required && r.second_person.you_verified);
  const line = (check: string, label: string, done: boolean) => {
    const step = !done && onJump ? procedure?.steps.find((s) => s.kind === 'verification' && s.check === check) : null;
    return (
      <li key={check} className="flex flex-wrap items-center gap-2 text-sm">{done ? <CheckCircle2 className="h-4 w-4 text-good" aria-hidden /> : <CircleDashed className="h-4 w-4 text-ink-3" aria-hidden />}<span className={done ? 'text-ink' : 'text-ink-2'}>{label}</span><span className="sr-only">{done ? ', verified' : ', not verified yet'}</span>{step && <Button size="xs" variant="ghost" onClick={() => onJump!(step.key)}>Go to it</Button>}</li>
    );
  };
  const waiting = !met?.check ? `Resolves once ${checks.length > 1 ? 'one of these is' : 'this is'} verified${needs.length ? ', with every check beneath it' : ''}.` : 'Resolves once every check here is verified.';
  return (
    <div className="mt-5 space-y-3">
      <ul className="space-y-1.5">
        {checks.map((c) => line(c.check, c.label, met?.check === c.check))}
        {needs.map((c) => line(c.check, c.label, !missing.has(c.check)))}
      </ul>
      {secondPerson && <GateNotice message={SECOND_PERSON_NOTICE} action={onAskCheck && caseData.stage !== 'verification_required' && caseData.permissions.progress ? <Button size="xs" onClick={onAskCheck}>Ask someone to check it</Button> : undefined} />}
      {caseData.stage === 'resolved' && r?.self_resolved && <p className="text-sm text-warn" data-testid="self-resolved">Resolved by the person who verified its outcome. No second person checked it.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-2">{met?.ok ? (r?.second_person.required ? 'The resolution condition is met. A second person resolves it.' : 'The resolution condition is met.') : waiting}</p>
        <Button variant="primary" disabled={!met?.ok || secondPerson} onClick={onResolve}><CheckCircle2 className="h-4 w-4" />Resolve</Button>
      </div>
    </div>
  );
}
