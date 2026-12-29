import { METHODS, FDE, POET, SLOA, GENERATORS, SHARED_SETUP, SETUP_RULE, METHOD_SETUP, FCCCB, JON, type MethodKey } from '../../../shared/fmra';
import { Bullets, DataTable, Note, Section } from './blocks';

export function DataTab() {
  return (
    <div className="space-y-5">
      <Section title="Financial data elements" lede={`${FDE.definition} ${FDE.why}`} cite={FDE.cite}>
        <p className="eyebrow mb-2">POET: training specimens, not live funding data</p>
        <div className="grid gap-3 md:grid-cols-4">{POET.map((p) => <div key={p.element} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line"><p className="text-sm font-semibold text-ink">{p.element}</p><p className="mt-1 text-xs text-ink-2">{p.meaning}</p><p className="mt-2 break-all font-mono text-2xs text-ink-3">{p.example}</p></div>)}</div>
      </Section>
      <Section title="Standard Line of Accounting" lede={SLOA.definition} cite={SLOA.cite}>
        <div className="flex flex-wrap gap-1.5">{SLOA.namedFields.map((f) => <span key={f} className="chip">{f}</span>)}</div>
        <p className="mt-4 break-all rounded-lg bg-surface-2 px-4 py-3 font-mono text-xs leading-relaxed text-ink-2 ring-1 ring-inset ring-line">{SLOA.specimen}</p>
        <div className="mt-3 space-y-2"><Note tone="warn">{SLOA.limit}</Note><Note>{SLOA.translation}</Note></div>
      </Section>
      <Section title="Identifiers and what generates them" lede={JON} cite={{ chapter: '5.2', pages: '65-68, 78' }}>
        <DataTable label="Identifiers and what generates them" head={['Method', 'Identifier', 'Generator or mapping', 'Owner']} rows={GENERATORS.map((g) => [g.methods.map((k) => METHODS[k as MethodKey].short).join(', '), g.identifier, g.generator, g.owner])} minWidth={720} />
        <p className="mt-3 text-xs text-ink-3">FCCCB: {FCCCB}</p>
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Shared setup before execution" cite={SETUP_RULE.cite}>
          <Bullets ordered items={SHARED_SETUP} />
          <div className="mt-4"><Note tone="warn">{SETUP_RULE.text}</Note></div>
        </Section>
        <Section title="What each method adds">
          <div className="space-y-2.5">{METHOD_SETUP.map((m) => <div key={m.adds} className="flex items-start justify-between gap-3 rounded-xl p-3.5 ring-1 ring-inset ring-line"><span className="text-sm text-ink">{m.adds}</span><span className="flex shrink-0 gap-1">{m.methods.map((k) => <span key={k} className="chip">{METHODS[k as MethodKey].short}</span>)}</span></div>)}</div>
        </Section>
      </div>
    </div>
  );
}
