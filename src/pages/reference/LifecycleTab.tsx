import { useState } from 'react';
import { ArrowRight, CircleDot } from 'lucide-react';
import { Field, NumberInput } from '@/components/ui/primitives';
import {
  PHASES, PHASE_INFO, GL_NOTE, ACCOUNTING_STATUSES, PENDING_FILE, trueAvailableBalance, TRUE_AVAILABLE_EXAMPLE, BUDGET_SEQUENCE, BUDGET_NOTES, FUNDING_LEVELS,
  DAI, FEEDERS, FEEDER_NOTES, METHODS, KSD_GROUPS, AUDIT_READINESS, RECONCILIATION_CHECKPOINTS, RECEIPT_STATES, SERVMART_FUEL_RULE, EVIDENCE_RULES,
  type MethodKey,
} from '../../../shared/fmra';
import { formatCents, parseMoney } from '../../../shared/money';
import { NO_VALUE } from '../../../shared/metrics';
import { Bullets, DataTable, Note, Section } from './blocks';

export function LifecycleTab() {
  return (
    <div className="space-y-5">
      <Section title="Four phases, four separate facts" lede="Procurement acquires the good or service; the financial lifecycle records what those events mean in money. A receipt does not prove the DAI receipt posted, and a payment does not prove it matched the intended award." cite={PHASE_INFO.commitment.cite}>
        <ol className="grid gap-3 md:grid-cols-4">
          {PHASES.map((key, i) => {
            const p = PHASE_INFO[key];
            return (
              <li key={key} className="relative rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line">
                <p className="fig text-2xs font-semibold text-ink-3">0{i + 1}</p>
                <p className="mt-1 text-md font-semibold text-ink">{p.label}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-2">{p.meaning}</p>
                <dl className="mt-3 space-y-1 border-t border-line pt-3 text-xs">
                  <div className="flex justify-between gap-2"><dt className="text-ink-3">In DAI</dt><dd className="text-right text-ink">{p.dai}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-ink-3">GL example</dt><dd className="fig text-right text-ink">{p.gl.account} {p.gl.title}</dd></div>
                </dl>
                {i < 3 && <ArrowRight className="absolute -right-3 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-ink-3 md:block" aria-hidden />}
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-xs text-ink-3">{GL_NOTE}</p>
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Pending, posted, completed" cite={PENDING_FILE.cite}>
          <div className="space-y-3">
            {ACCOUNTING_STATUSES.map((s) => (
              <div key={s.key} className="flex gap-3">
                <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                <div><p className="text-sm font-semibold text-ink">{s.label}</p><p className="text-sm text-ink-2">{s.meaning}</p><p className="mt-0.5 text-xs text-ink-3">{s.practice}</p></div>
              </div>
            ))}
            <Note>{PENDING_FILE.meaning} {PENDING_FILE.rule}</Note>
          </div>
        </Section>
        <TrueBalance />
      </div>

      <Section title="Where the money comes from" lede="The book’s simplified budget sequence. Classroom timing labels, not guaranteed enactment dates." cite={BUDGET_NOTES[0].cite}>
        <ol className="relative space-y-3 border-l border-line pl-5">
          {BUDGET_SEQUENCE.map((b, i) => (
            <li key={b.step} className="relative">
              <span className="absolute -left-[26px] top-1 flex h-3 w-3 items-center justify-center rounded-full bg-surface ring-2 ring-accent/60" aria-hidden />
              <p className="text-sm text-ink"><span className="fig mr-2 text-ink-3">{i + 1}</span>{b.step}</p>
              {b.timing && <p className="text-xs text-ink-3">{b.timing}</p>}
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">{FUNDING_LEVELS.map((l) => <span key={l.level} className="chip"><span className="font-semibold text-ink">{l.level}</span>{l.organization}</span>)}</div>
        <div className="mt-4 space-y-2">{BUDGET_NOTES.map((n) => <Note key={n.text} tone={n.cite.kind === 'discrepancy' ? 'warn' : 'info'}>{n.text}</Note>)}</div>
      </Section>

      <Section title={DAI.name} lede={DAI.summary} cite={DAI.cite}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DAI.modules.map((m) => <div key={m.key} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line"><p className="font-mono text-xs font-semibold text-accent">{m.key}</p><p className="mt-1 text-sm font-semibold text-ink">{m.name}</p><p className="mt-1 text-xs leading-relaxed text-ink-2">{m.does}</p></div>)}
        </div>
      </Section>

      <Section title="Business feeder systems" lede="Where each method’s data originates, and how it reaches DAI." cite={FEEDER_NOTES[0].cite}>
        <DataTable label="Business feeder systems" head={['Method', 'Source system', 'Tool', 'Posting pattern']} rows={FEEDERS.map((f) => [METHODS[f.method as MethodKey].short, f.source, f.tool, f.posting])} minWidth={760} />
        <div className="mt-4 space-y-2">{FEEDER_NOTES.map((n) => <Note key={n.text}>{n.text}</Note>)}</div>
      </Section>

      <Section title="Evidence and audit readiness" lede={AUDIT_READINESS.definition} cite={AUDIT_READINESS.cite}>
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <p className="eyebrow mb-2.5">Reconciliation checkpoints</p>
            <Bullets ordered items={RECONCILIATION_CHECKPOINTS} />
          </div>
          <div>
            <p className="eyebrow mb-2.5">Keep these states apart</p>
            <ol className="space-y-2">{RECEIPT_STATES.map((r, i) => <li key={r.key} className="flex gap-3 text-sm"><span className="fig w-4 shrink-0 text-ink-3">{i + 1}</span><span><span className="font-medium text-ink">{r.label}.</span> <span className="text-ink-2">{r.meaning}</span></span></li>)}</ol>
            <p className="mt-3 text-xs text-ink-3">Combining these into a single “done” removes the evidence needed to explain an open balance.</p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 md:grid-cols-3">{KSD_GROUPS.map((g) => <div key={g.key} className="rounded-xl bg-surface-2/70 p-3.5 ring-1 ring-inset ring-line"><p className="text-sm font-semibold text-ink">{g.label}</p><p className="mt-0.5 text-xs text-ink-2">{g.proves}</p></div>)}</div>
        <div className="mt-4 space-y-2">
          {EVIDENCE_RULES.map((r) => <Note key={r.text}>{r.text}</Note>)}
          <Note tone="warn">{SERVMART_FUEL_RULE.text}</Note>
        </div>
      </Section>
    </div>
  );
}

function TrueBalance() {
  const [displayed, setDisplayed] = useState('1000.00');
  const [pending, setPending] = useState('150.00');
  const [posted, setPosted] = useState(false);
  const d = parseMoney(displayed); const p = parseMoney(pending);
  const r = d.ok && p.ok ? trueAvailableBalance({ displayedAvailableCents: d.cents, pendingNotReflected: [{ label: 'Pending purchase', cents: p.cents, posted }] }) : null;
  return (
    <Section title="True available balance" lede="What is left after valid execution, including pending items the displayed balance does not show yet." cite={TRUE_AVAILABLE_EXAMPLE.cite}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Displayed available"><NumberInput value={displayed} onChange={(e) => setDisplayed(e.target.value)} /></Field>
        <Field label="Valid pending, not yet reflected"><NumberInput value={pending} onChange={(e) => setPending(e.target.value)} /></Field>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={posted} onChange={(e) => setPosted(e.target.checked)} />It has since posted</label>
      <div className="mt-4 flex items-baseline justify-between rounded-xl bg-surface-2/70 px-4 py-3 ring-1 ring-inset ring-line">
        <span className="text-sm text-ink-2">Adjusted view</span>
        <span className="stat-value text-[1.625rem]">{r ? formatCents(r.adjustedCents) : NO_VALUE}</span>
      </div>
      {r?.ignored[0] && <p className="mt-2 text-xs text-ink-3">{r.ignored[0].reason}</p>}
      <p className="mt-3 text-xs leading-relaxed text-ink-3">Use non-overlapping balances: never subtract commitment, obligation, delivery and payment as four separate purchases of the same item.</p>
    </Section>
  );
}
