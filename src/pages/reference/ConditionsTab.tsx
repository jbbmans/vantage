import LifecycleBars from '@/components/fmra/LifecycleBars';
import { NORMAL_LIST, REPORT_NOTES, KPI, OAS, RESEARCH_FACTORS, RESEARCH_SEQUENCE, ANALYSIS_TYPES, ULO, isUlo } from '../../../shared/fmra';
import { Bullets, Note, Section } from './blocks';

export function ConditionsTab() {
  return (
    <div className="space-y-5">
      <Note>A report identifies a condition, not its cause. An open balance may be valid while the next lifecycle event is pending. Age, amount, method, documents and system status decide whether an item needs corrective action. Age alone never does.</Note>
      {NORMAL_LIST.map((c) => (
        <Section key={c.key} id={c.key} title={`${c.abbr}: ${c.name}`} lede={c.whatIsOpen} cite={c.cite}>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <div className="space-y-4">
              <div className="rounded-xl bg-accent-soft/60 px-4 py-3 ring-1 ring-inset ring-accent/15"><p className="eyebrow text-accent">First question</p><p className="mt-1 text-sm font-medium text-ink">{c.firstQuestion}</p></div>
              {(['full', 'partial'] as const).map((pattern) => {
                const ex = c.examples[pattern];
                return (
                  <div key={pattern} className="rounded-xl bg-surface-2/60 p-4 ring-1 ring-inset ring-line">
                    <p className="mb-3 flex items-center justify-between text-xs"><span className="font-semibold uppercase tracking-wider text-ink-2">{pattern} pattern</span><span className="text-ink-3">classroom example</span></p>
                    <LifecycleBars compact travel={c.key === 'oto'} figures={{ commitment: ex.commitment == null ? null : ex.commitment * 100, obligation: ex.obligation == null ? null : ex.obligation * 100, delivered: ex.delivered == null ? null : ex.delivered * 100, paid: ex.paid == null ? null : ex.paid * 100 }} />
                    <p className="mt-3 text-xs text-ink-2">{ex.explanation}</p>
                  </div>
                );
              })}
              <p className="font-mono text-2xs text-ink-3">{c.abbr} = {c.formula}</p>
              <p className="text-xs text-ink-2"><span className={isUlo(c.key) ? 'chip mr-1.5' : 'chip mr-1.5 bg-surface-3'}>{isUlo(c.key) ? ULO.abbr : `Not a ${ULO.abbr}`}</span>{ULO.standing[c.key].replace(/^(A kind of ULO|Not a ULO): /, '')}</p>
            </div>
            <div>
              <p className="eyebrow mb-2.5">Causes, what tells them apart, and the supported path</p>
              <ul className="space-y-2.5">
                {c.causes.map((cause) => (
                  <li key={cause.key} className="rounded-xl p-4 ring-1 ring-inset ring-line">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">{cause.label}
                      <span className="chip">{cause.pattern === 'both' ? 'full or partial' : cause.pattern}</span>
                      {cause.valid && <span className="chip bg-good/10 text-good ring-1 ring-inset ring-good/20">valid: monitor</span>}
                    </p>
                    <p className="mt-1.5 text-sm text-ink-2"><span className="text-ink-3">Research: </span>{cause.research}</p>
                    <p className="mt-1 text-sm text-ink-2"><span className="text-ink-3">Path: </span>{cause.correction}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-4 space-y-2">
                <Note><span className="font-medium text-ink">Verification.</span> {c.verification}</Note>
                {c.guard && <Note tone="bad">{c.guard}</Note>}
              </div>
            </div>
          </div>
        </Section>
      ))}
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Research before action" cite={{ chapter: '9.1', pages: '103-108' }}>
          <p className="eyebrow mb-2">Review</p>
          <div className="mb-4 flex flex-wrap gap-1.5">{RESEARCH_FACTORS.map((f) => <span key={f} className="chip">{f}</span>)}</div>
          <p className="eyebrow mb-2">Sequence</p>
          <Bullets ordered items={RESEARCH_SEQUENCE} />
          <p className="mt-3 text-xs text-ink-3">{ANALYSIS_TYPES.trend} {ANALYSIS_TYPES.rootCause}</p>
        </Section>
        <Section title="Reading a report" cite={KPI.cite}>
          <p className="text-sm leading-relaxed text-ink-2">{KPI.definition}</p>
          <div className="my-3 flex flex-wrap gap-1.5">{KPI.kinds.map((k) => <span key={k.key} className="chip">{k.label}</span>)}</div>
          <p className="text-xs text-ink-3">{KPI.kindsNote}</p>
          <p className="mt-4 text-sm text-ink-2">{OAS.summary}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">{OAS.categories.map((c) => <div key={c.key} className="rounded-lg bg-surface-2/70 px-3 py-2 ring-1 ring-inset ring-line"><span className="font-mono text-xs font-semibold text-accent">{c.key}</span> <span className="text-xs text-ink-2">{c.use}</span></div>)}</div>
          <div className="mt-3"><Note>{OAS.practice}</Note></div>
        </Section>
      </div>
      <Section id="ulo" title={`${ULO.abbr}: ${ULO.name}`} lede={ULO.definition}>
        <p className="text-sm leading-relaxed text-ink-2">{NORMAL_LIST.filter((c) => isUlo(c.key)).map((c) => c.abbr).join(', ').replace(/, ([^,]*)$/, ' and $1')} are its kinds, told apart by what is still missing. {ULO.not}</p>
        <p className="mt-2 text-xs text-ink-3">{ULO.sources.join('; ')}. {ULO.confirmed}</p>
      </Section>
      <Section title="Before you subtract anything">
        <div className="space-y-2">{REPORT_NOTES.map((n) => <Note key={n.text} tone={n.cite.kind === 'discrepancy' ? 'warn' : 'info'}>{n.text}</Note>)}</div>
      </Section>
    </div>
  );
}
