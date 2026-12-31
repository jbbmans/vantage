import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { cn } from '@/lib/utils';
import { EXTERNAL_EVENTS, FUNDS_CHECK_RESULTS } from '../../../shared/caseModel';
import {
  observedStep, stepApplies, isVerified, decisionRule,
  type CaseEvent, type Procedure, type ProcedureStep,
} from '../../../shared/procedures';
import { responsibilityName } from '../../../shared/fmra';
import type { CaseView } from '../../../shared/caseView';
import { newKey } from '@/lib/newKey';
import { GateNotice, actionStepForm, calculationForm, researchForm, resolutionForm, type StepEntry } from './stepForms';

function StepHelp({ step, pathsLeftOut }: { step: ProcedureStep; pathsLeftOut: boolean }) {
  return (
    <details className="mt-4 rounded-xl bg-surface-2/60 text-sm ring-1 ring-inset ring-line">
      <summary className="flex cursor-pointer items-center gap-2 px-3.5 py-2.5 font-medium text-ink-2"><BookOpen className="h-4 w-4 text-ink-3" aria-hidden />How to do this{step.help.system ? ` in ${step.help.system}` : ''}</summary>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 px-3.5 pb-3.5 sm:grid-cols-[8rem_1fr]">
        <dt className="text-xs text-ink-3">Why</dt><dd className="text-ink-2">{step.help.objective}</dd>
        {step.help.meaning && <><dt className="text-xs text-ink-3">What it means</dt><dd className="text-ink-2">{step.help.meaning}</dd></>}
        <dt className="text-xs text-ink-3">Done when</dt><dd className="text-ink-2">{step.help.done}</dd>
        {step.responsibility?.length ? <><dt className="text-xs text-ink-3">Needs</dt><dd className="text-ink-2">{step.responsibility.map(responsibilityName).join(' or ')}, and the authority to use it</dd></> : null}
        <dt className="text-xs text-ink-3">Screen path</dt><dd className="text-ink-3">{step.help.path || (pathsLeftOut ? 'Left out of this procedure on purpose. It says what to confirm, not where to click.' : 'Not documented yet. It will be added once an SME confirms it.')}</dd>
        {step.help.source && <><dt className="text-xs text-ink-3">Source</dt><dd><span className="cite">{step.help.source}</span></dd></>}
      </dl>
    </details>
  );
}

/** Puts the cursor in a step's first field. A step with none, such as Resolve, takes focus on its heading when nothing else has it. */
function putCursorIn(step: HTMLElement) {
  const field = step.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), [role="combobox"]:not(:disabled)');
  if (field) field.focus();
  else if (document.activeElement === document.body) step.querySelector<HTMLElement>('h2')?.focus();
}

export function StepPanel({ itemId, procedure, step, status, caseData, events, canAct, focused, takeFocus = false, onBackToNext, onDone, onFailed, onResolve, onAskCheck, onJump }: {
  itemId: string; procedure: Procedure; step: ProcedureStep; status: { status: string; note: string | null } | null; caseData: CaseView; events: CaseEvent[]; canAct: boolean; focused: boolean;
  /** True once a step has been recorded on this case in this visit: the step that opens next puts the cursor in its first field. */
  takeFocus?: boolean;
  onBackToNext: () => void; onDone: () => void;
  /** An entry was refused or never answered: the case is read again. With `stay`, more was being recorded with it, so this step stays open. */
  onFailed: (stay: boolean) => void;
  onResolve: () => void; onAskCheck?: () => void; onJump: (key: string) => void;
}) {
  const toast = useToast();
  const root = useRef<HTMLElement>(null);
  // A run of steps goes without reaching for the mouse: recording one leaves the cursor in the next one's first field.
  // The first step a page opens on is left alone, so opening a case never moves focus by itself. A step that stays open
  // after its one pick was recorded is picked from again: its button, just pressed, is disabled until then and would drop
  // focus to the page.
  const [pickAgain, setPickAgain] = useState(0);
  useEffect(() => {
    if ((takeFocus || pickAgain) && root.current) putCursorIn(root.current);
  }, [takeFocus, pickAgain]);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [notShown, setNotShown] = useState<Record<string, boolean>>({});
  const [extra, setExtra] = useState<Array<{ amount: string; reference: string }>>([]);
  const set = (k: string, v: string) => setValues((p) => ({ ...p, [k]: v }));
  // The request key of each entry this form sends, by what the entry is. A try that failed goes again under its own key,
  // so one the server did save, its answer lost on the way, is not recorded twice. An entry that was saved is finished
  // with its key: the next one like it is a new entry, unless it is the same press again.
  const [keys, setKeys] = useState<Record<string, { key: string; saved?: string } | undefined>>({});
  const recorded = (field: string) => caseData.events.filter((e) => e.kind === 'observation' && e.body.field === field && !e.superseded);
  const applies = stepApplies(step, events);
  const requiresMet = step.requires ? isVerified(events, step.requires.check) : true;
  const prerequisite = step.requires ? procedure.steps.find((s) => s.kind === 'verification' && s.check === step.requires!.check) : null;

  const submit = async (entries: StepEntry[], message: string) => {
    if (!entries.length) return;
    setBusy(true);
    const pressed = document.activeElement;
    let sending = '';
    const held = { ...keys };
    try {
      for (const { slot, body, clear } of entries) {
        sending = slot ?? String(body.kind);
        const text = JSON.stringify(body);
        const last = held[sending];
        const { key } = held[sending] = last && (!last.saved || last.saved === text) ? last : { key: newKey() };
        await api.recordEntry(itemId, { step: step.key, ...body }, key);
        // Each value leaves the form as it is saved, so a refusal further down never sends it again.
        held[sending] = clear ? undefined : { key, saved: text };
        clear?.();
        // Whoever has moved on to another field while it was sent is left where they are.
        if (clear && !slot && document.activeElement === pressed) setPickAgain((n) => n + 1);
      }
      toast.success(message);
      onDone();
    } catch (e) {
      // The earlier try was saved and this one differs: show the case as it is, and let the change go as a new entry.
      if (e instanceof api.ApiError && e.code === 'idempotency_conflict') held[sending] = undefined;
      toast.error(api.errorText(e));
      onFailed(entries.length > 1);
    }
    finally { setKeys(held); setBusy(false); }
  };

  const heading = (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className={cn('eyebrow', status?.status === 'attention' && 'text-warn', status?.status === 'done' && 'text-good')}>{status?.status === 'done' ? 'Done' : status?.status === 'attention' ? 'Needs attention' : status?.status === 'skipped' ? 'Not needed' : status?.status === 'conditional' ? 'Depends on a decision' : focused ? 'Step' : 'Next step'}</p>
        <h2 tabIndex={-1} className="mt-1.5 text-xl font-semibold tracking-[-0.02em] text-ink">{step.title}</h2>
        {/* What to do, in the step's own sentence, where it is read without opening anything. */}
        <p className="mt-1 max-w-prose text-sm text-ink-2">{step.help.what}{step.help.system ? ` In ${step.help.system}.` : ''}</p>
        {status?.note && status.status !== 'conditional' && <p className="mt-1 text-sm text-warn">{status.note}</p>}
      </div>
      {focused && <Button size="sm" variant="ghost" onClick={onBackToNext}>Back to the next step</Button>}
    </div>
  );

  let form: React.ReactNode = null;
  if (!canAct) {
    form = <p className="mt-4 text-sm text-ink-3">Whoever holds this work records it.</p>;
  } else if (applies === false) {
    form = <p className="mt-4 text-sm text-ink-3">The decision recorded on this document rules this step out.</p>;
  } else if (applies === null) {
    const decision = procedure.steps.find((s) => s.decision?.key === step.onlyWhen?.decision);
    form = <GateNotice message={`This step applies only if the decision is ${step.onlyWhen!.choices.map((ch) => `“${decision?.decision?.choices.find((x) => x.key === ch)?.label || ch}”`).join(' or ')}.`} action={decision ? <Button size="xs" onClick={() => onJump(decision.key)}>Go to the decision</Button> : undefined} />;
  } else if (step.kind === 'research') {
    form = researchForm({ step, values, set, notShown, setNotShown, extra, setExtra, recorded, busy, submit, toast });
  } else if (step.kind === 'calculation') {
    form = calculationForm({ itemId, step, status, values, set, busy, setBusy, toast, onDone });
  } else if (step.kind === 'decision' && step.decision) {
    // A decision the figures settle: the comparison is shown, and a choice the figures do not support cannot be picked.
    const rule = decisionRule(step, events);
    const open = (choice: string) => !rule || rule.allowed.includes(choice);
    const calcStep = procedure.steps.find((s) => s.kind === 'calculation');
    form = (
      <div className="mt-5 space-y-3.5">
        {!requiresMet && step.requires && <GateNotice message={step.requires.message} action={prerequisite ? <Button size="xs" onClick={() => onJump(prerequisite.key)}>{prerequisite.title}</Button> : undefined} />}
        {rule && !rule.ok && <GateNotice message={rule.reason} action={calcStep ? <Button size="xs" onClick={() => onJump(calcStep.key)}>{calcStep.title}</Button> : undefined} />}
        {rule?.ok && <p className="rounded-xl bg-surface-2/60 px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-line" data-testid="decision-rule">{rule.reason}</p>}
        <fieldset disabled={!requiresMet}>
          <legend className="mb-2 text-base font-medium text-ink">Your decision</legend>
          <div className="grid gap-2">
            {step.decision.choices.map((ch) => (
              <label key={ch.key} className={cn('flex items-start gap-3 rounded-xl px-3.5 py-3 text-sm ring-1 ring-inset ring-line transition-colors has-[:checked]:bg-accent-soft/50 has-[:checked]:ring-accent/40', open(ch.key) && 'cursor-pointer hover:bg-surface-2/60')}>
                {/* Only the circle of a closed choice dims: the reason under it stays readable. */}
                <input type="radio" className={cn('mt-0.5', !open(ch.key) && 'opacity-60')} name={`decision-${step.key}`} value={ch.key} disabled={!open(ch.key)} checked={values.choice === ch.key} onChange={() => set('choice', ch.key)} />
                <span className="min-w-0"><span className="block font-medium text-ink">{ch.label}</span>{ch.hint && <span className="mt-0.5 block text-xs leading-relaxed text-ink-3">{ch.hint}</span>}{rule && !open(ch.key) && <span className="mt-0.5 block text-xs leading-relaxed text-ink-3">{rule.ok ? 'The figures on this document do not support it.' : 'Waits on the figures.'}</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Why" required hint="A reviewer reads this later."><Textarea rows={2} value={values.rationale || ''} onChange={(e) => set('rationale', e.target.value)} placeholder="What the evidence showed, and where you saw it." /></Field>
        <div className="flex justify-end"><Button variant="primary" loading={busy} disabled={!requiresMet || !values.choice || !open(values.choice) || !values.rationale?.trim()} onClick={() => submit([{ body: { kind: 'decision', decision: step.decision!.key, choice: values.choice, rationale: values.rationale } }], 'Decision recorded.')}><Check className="h-4 w-4" />Record the decision</Button></div>
      </div>
    );
  } else if (step.kind === 'action') {
    form = actionStepForm({ step, caseData, requiresMet, prerequisite, onJump, values, set, busy, submit });
  } else if (step.kind === 'external' && step.observes) {
    const target = observedStep(procedure, step, events) || step.observes.step || '';
    const targetTitle = procedure.steps.find((s) => s.key === target)?.title;
    form = (
      <div className="mt-5 space-y-3.5">
        {targetTitle && <p className="text-sm text-ink-2">Observing: <span className="font-medium text-ink">{targetTitle}</span></p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="What the system shows"><Select value={values.event || ''} placeholder="Choose" onValueChange={(v) => set('event', v)} options={EXTERNAL_EVENTS.map((e) => ({ value: e, label: e[0].toUpperCase() + e.slice(1) }))} /></Field>
          <Field label="Seen on"><Input type="date" value={values.on || ''} onChange={(e) => set('on', e.target.value)} /></Field>
          <Field label="Reference"><Input value={values.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
        </div>
        <p className="text-xs text-ink-3">Record approval and {step.observes.completesOn} separately, each when you see it.</p>
        <div className="flex justify-end"><Button variant="primary" loading={busy} disabled={!values.event || !target} onClick={() => submit([{ body: { kind: 'external_event', step: target, event: values.event, system: 'DAI', reference: values.reference || null, observed_on: values.on || null }, clear: () => set('event', '') }], 'Recorded what the system shows.')}><Check className="h-4 w-4" />Record it</Button></div>
      </div>
    );
  } else if (step.kind === 'control') {
    form = (
      <div className="mt-5 space-y-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Result"><Select value={values.result || ''} placeholder="Choose the exact result" onValueChange={(v) => set('result', v)} options={FUNDS_CHECK_RESULTS.map((r) => ({ value: r, label: r.replace('_', ' ') }))} /></Field>
          <Field label="Reference"><Input value={values.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
        </div>
        <Field label="What it said"><Input value={values.text || ''} onChange={(e) => set('text', e.target.value)} /></Field>
        <p className="text-xs text-ink-3">A passed funds check does not obligate funds.</p>
        <div className="flex justify-end"><Button variant="primary" loading={busy} disabled={!values.result} onClick={() => submit([{ body: { kind: 'funds_check', result: values.result, system: 'DAI', reference: values.reference || null, text: values.text || null }, clear: () => set('result', '') }], 'Funds check recorded.')}><Check className="h-4 w-4" />Record the check</Button></div>
      </div>
    );
  } else if (step.kind === 'verification' && step.check) {
    form = (
      <div className="mt-5 space-y-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Result"><Select value={values.result || ''} placeholder="Choose" onValueChange={(v) => set('result', v)} options={[{ value: 'verified', label: 'Verified' }, { value: 'not_verified', label: 'Checked, not verified' }]} /></Field>
          <Field label="What you checked" required={values.result === 'verified'} hint="Required to mark it verified"><Input value={values.reference || ''} onChange={(e) => set('reference', e.target.value)} placeholder="Report and date, the record you looked at" /></Field>
        </div>
        <Field label="What it showed"><Input value={values.text || ''} onChange={(e) => set('text', e.target.value)} /></Field>
        <div className="flex justify-end"><Button variant="primary" loading={busy} disabled={!values.result || (values.result === 'verified' && !values.reference?.trim())} onClick={() => submit([{ body: { kind: 'verification', check: step.check, result: values.result, reference: values.reference || null, text: values.text || null }, clear: () => set('result', '') }], 'Verification recorded.')}><Check className="h-4 w-4" />Record the verification</Button></div>
      </div>
    );
  } else if (step.kind === 'resolution') {
    form = resolutionForm({ caseData, onResolve, onJump, onAskCheck, procedure });
  }

  return (
    <section ref={root} className="card p-5 sm:p-6" aria-label={`Step: ${step.title}`}>
      {heading}
      <StepHelp step={step} pathsLeftOut={procedure.screenPaths === 'left_out'} />
      {form}
    </section>
  );
}
