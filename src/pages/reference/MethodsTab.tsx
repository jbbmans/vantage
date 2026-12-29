import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronRight, FileCheck2, Split } from 'lucide-react';
import { Segmented, Field, NumberInput } from '@/components/ui/primitives';
import { useParam } from '@/components/common';
import { cn } from '@/lib/utils';
import {
  METHODS, METHOD_LIST, PAYMENT_TIMING, REQUIREMENT_ELEMENTS, ROUTING, ROUTING_NOTES, PRINTED_THRESHOLDS, THRESHOLD_NOTE, routeRequirement, APPROVAL_CHAIN,
  KSD_GROUPS, type MethodKey,
} from '../../../shared/fmra';
import { formatCents, parseMoney } from '../../../shared/money';
import { CiteChip, DataTable, Note, Section } from './blocks';

export function MethodsTab() {
  const [key, setKey] = useParam('method', 'servmart');
  const m = METHODS[(METHODS[key as MethodKey] ? key : 'servmart') as MethodKey];
  return (
    <div className="space-y-5">
      <Router />
      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav aria-label="Purchase methods" className="card self-start p-2 lg:sticky lg:top-24">
          {METHOD_LIST.map((x) => (
            <button key={x.key} type="button" onClick={() => setKey(x.key)} aria-current={x.key === m.key ? 'true' : undefined}
              className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors', x.key === m.key ? 'bg-accent-soft text-ink' : 'text-ink-2 hover:bg-surface-2')}>
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-2xs font-bold', x.key === m.key ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-3 ring-1 ring-inset ring-line')}>{x.short.slice(0, 3).toUpperCase()}</span>
              <span className="min-w-0"><span className="block truncate text-sm font-medium">{x.name}</span><span className="block truncate text-2xs text-ink-3">{x.tool}</span></span>
            </button>
          ))}
        </nav>
        <article className="min-w-0 space-y-5">
          <section className="card p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="eyebrow">Purchase method</p>
                <h2 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em] text-ink">{m.name}</h2>
                <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-2">{m.use}</p>
              </div>
              <CiteChip c={m.cite} />
            </div>
            <dl className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Fact label="Systems" value={m.systems.join(' · ')} />
              <Fact label="Tool" value={m.tool} />
              <Fact label="Accounting link" value={m.keyLink} />
              <Fact label="Identifier" value={`${m.identifier.id}, from the ${m.identifier.generator}`} hint={m.identifier.owner} />
            </dl>
            {m.critical && <div className="mt-4"><Note tone="warn">{m.critical}</Note></div>}
          </section>

          <section className="card p-5 sm:p-6" aria-label="Procedure">
            <h3 className="text-md font-semibold text-ink">The procedure</h3>
            <p className="mt-0.5 text-xs text-ink-3">Adds to the shared setup: {m.setup}</p>
            <div className="mt-5 space-y-6">
              {m.phases.map((phase) => (
                <div key={phase.title}>
                  <p className="eyebrow mb-3">{phase.title}</p>
                  <ol className="relative space-y-3 border-l border-line pl-5">
                    {phase.steps.map((st) => (
                      <li key={st.text} className="relative">
                        <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-surface ring-2 ring-line-strong" aria-hidden />
                        <p className="text-sm leading-relaxed text-ink">{st.text}</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {st.actor && <span className="chip">{st.actor}</span>}
                          {st.evidence && <span className="chip bg-good/10 text-good ring-1 ring-inset ring-good/20"><FileCheck2 className="h-3 w-3" />{st.evidence}</span>}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </section>

          <section className="card p-5 sm:p-6" aria-label="Key supporting documentation">
            <h3 className="text-md font-semibold text-ink">Key supporting documentation</h3>
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              {(['request', 'receipt', 'payment'] as const).map((g) => (
                <div key={g} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line">
                  <p className="eyebrow">{KSD_GROUPS.find((x) => x.key === g)!.label}</p>
                  <ul className="mt-2 space-y-1.5">{m.ksd[g].map((i) => <li key={i} className="flex gap-2 text-sm text-ink"><FileCheck2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden />{i}</li>)}</ul>
                </div>
              ))}
            </div>
            {m.ksd.note && <div className="mt-3"><Note tone="warn">{m.ksd.note}</Note></div>}
          </section>

          <section className="card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2"><h3 className="text-md font-semibold text-ink">Verification</h3><span className="cite bg-info/10 text-info">editorial</span></div>
            <p className="mt-2 text-sm leading-relaxed text-ink-2">{m.verification}</p>
            {(m.limits?.length || m.discrepancies.length) ? (
              <div className="mt-4 space-y-2">
                {m.limits?.map((l) => <Note key={l} tone="bad">{l}</Note>)}
                {m.discrepancies.map((d) => <Note key={d.text} tone="warn">{d.text} <CiteChip c={d.cite} /></Note>)}
              </div>
            ) : null}
            <p className="mt-4 text-xs text-ink-3">{PAYMENT_TIMING.text}</p>
          </section>
        </article>
      </div>
    </div>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-surface-2/70 p-3.5 ring-1 ring-inset ring-line">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-sm leading-snug text-ink">{value}</dd>
      {hint && <dd className="mt-1 text-2xs leading-snug text-ink-3">{hint}</dd>}
    </div>
  );
}

function Router() {
  const [kind, setKind] = useState<'good' | 'service' | 'fuel' | 'travel'>('good');
  const [nsn, setNsn] = useState<'yes' | 'no'>('no');
  const [use, setUse] = useState<'office' | 'maintenance'>('office');
  const [dod, setDod] = useState(false);
  const [complex, setComplex] = useState(false);
  const [amount, setAmount] = useState('');
  const parsed = amount.trim() ? parseMoney(amount) : null;
  const answer = routeRequirement({ kind, hasNsn: nsn === 'yes', nsnUse: use, fromDodComponent: dod, complex, amountCents: parsed?.ok ? parsed.cents : null });
  return (
    <Section title="Which method?" lede={`A useful requirement states: ${REQUIREMENT_ELEMENTS.join(', ').toLowerCase()}. This walks the book’s teaching router; it narrows the choice, it never decides.`} cite={ROUTING_NOTES[0].cite}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Segmented label="Kind of requirement" value={kind} onChange={setKind} options={[{ value: 'good', label: 'Good' }, { value: 'service', label: 'Service' }, { value: 'fuel', label: 'Fuel' }, { value: 'travel', label: 'Travel' }]} />
          {(kind === 'good' || kind === 'service') && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
              {kind === 'good' && <label className="flex items-center gap-2"><input type="checkbox" checked={nsn === 'yes'} onChange={(e) => setNsn(e.target.checked ? 'yes' : 'no')} />Has an NSN</label>}
              {kind === 'good' && nsn === 'yes' && <Segmented size="sm" label="Use" value={use} onChange={setUse} options={[{ value: 'office', label: 'Office supplies' }, { value: 'maintenance', label: 'Maintenance parts' }]} />}
              <label className="flex items-center gap-2"><input type="checkbox" checked={dod} onChange={(e) => setDod(e.target.checked)} />From another DoD component</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={complex} onChange={(e) => setComplex(e.target.checked)} />Complex requirement</label>
            </div>
          )}
          {(kind === 'good' || kind === 'service') && <Field label="Amount" hint="Optional"><NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></Field>}
        </div>
        <div className="rounded-2xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line">
          <p className="eyebrow">Candidates</p>
          <div className="mt-2 flex flex-wrap gap-2">{answer.methods.map((k) => <Link key={k} to={`/reference?tab=methods&method=${k}`} className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-sm font-semibold text-ink shadow-card hover:shadow-lift"><Split className="h-3.5 w-3.5 text-accent" />{METHODS[k].name}</Link>)}</div>
          <ul className="mt-3 space-y-1 text-sm text-ink-2">{answer.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <ul className="mt-2 space-y-1 text-xs text-warn">{answer.cautions.map((c) => <li key={c} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />{c}</li>)}</ul>
        </div>
      </div>
      <details className="mt-5 rounded-xl ring-1 ring-inset ring-line">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink">The routing table, printed thresholds and approval chain</summary>
        <div className="space-y-4 px-4 pb-4">
          <DataTable label="The routing table" head={['Requirement', 'Method', 'Key condition']} rows={ROUTING.map((r) => [r.requirement, r.methods.map((k) => METHODS[k].short).join(' or '), r.condition])} />
          <DataTable label="Printed thresholds" head={['Kind', 'The book', 'Now', 'Source']} rows={PRINTED_THRESHOLDS.map((t) => [t.category, formatCents(t.cents), t.current.text, t.current.source])} />
          <Note tone="warn">{THRESHOLD_NOTE}</Note>
          {ROUTING_NOTES.slice(1).map((n) => <Note key={n.text}>{n.text}</Note>)}
          <ol className="flex flex-wrap items-center gap-2 text-sm">{APPROVAL_CHAIN.map((a, i) => <li key={a.who} className="flex items-center gap-2"><span className="rounded-lg bg-surface-2 px-2.5 py-1 ring-1 ring-inset ring-line"><span className="font-medium text-ink">{a.who}</span> <span className="text-ink-3">{a.does.toLowerCase()}</span></span>{i < APPROVAL_CHAIN.length - 1 && <ChevronRight className="h-3.5 w-3.5 text-ink-3" aria-hidden />}</li>)}</ol>
          <p className="text-xs text-ink-3">Travel uses its own DTS routing and Approving Official.</p>
        </div>
      </details>
    </Section>
  );
}
