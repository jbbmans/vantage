import { Layers, ScrollText, ShieldAlert } from 'lucide-react';
import {
  FMRAC_SOURCE, STATEMENT_LABEL, DISCREPANCIES, NOT_TAUGHT, STATEMENT_TYPES, INFERENCE_RULE, CASE_RECORD, ANSWER_FORMAT, NEVER,
} from '../../../shared/fmra';
import { AUTHORITY_LABEL } from '../../../shared/procedures';
import { Bullets, CiteChip, DataTable, Section } from './blocks';

export function LimitsTab() {
  return (
    <div className="space-y-5">
      <section className="card overflow-hidden">
        <div className="relative bg-deep px-6 py-7 text-white">
          <div className="pointer-events-none absolute inset-0 [background:radial-gradient(80%_120%_at_100%_0%,rgb(var(--accent)/.35),transparent_60%)]" aria-hidden />
          <p className="relative text-2xs font-semibold uppercase tracking-[0.14em] text-white/60">Source</p>
          <h2 className="relative mt-2 text-2xl font-semibold tracking-[-0.025em]">{FMRAC_SOURCE.title}</h2>
          <p className="relative mt-1 text-sm text-white/70">{FMRAC_SOURCE.subtitle}. {FMRAC_SOURCE.basis} {FMRAC_SOURCE.edition}.</p>
          <p className="relative mt-3 inline-flex rounded-full bg-white/10 px-3 py-1 text-xs text-white/80 ring-1 ring-white/15">{FMRAC_SOURCE.marking}</p>
        </div>
        <div className="p-6">
          <p className="text-sm leading-relaxed text-ink-2">{FMRAC_SOURCE.scope}</p>
          <div className="mt-4"><Bullets items={FMRAC_SOURCE.limits} /></div>
          <div className="mt-5 flex flex-wrap gap-2">
            <CiteChip c={{ chapter: '8.3', pages: '100-102' }} /><CiteChip c={{ chapter: '6.3', kind: 'editorial' }} /><CiteChip c={{ chapter: '7.1', pages: '39, 70, 79', kind: 'discrepancy' }} />
          </div>
          <p className="mt-2 text-xs text-ink-3">How a citation reads: the rewritten reference’s chapter, the original guide’s pages, and whether it restates the source, is editorial guidance, or records a discrepancy.</p>
        </div>
      </section>

      <Section title="Discrepancy register" lede="Where the book conflicts with itself or is incomplete, and how Vantage treats it. Kept visible, so a cleaner presentation never looks more certain than its source." cite={{ chapter: '13' }}>
        <DataTable head={['Original pages', 'Issue', 'Treatment']} rows={DISCREPANCIES.map((d) => [<span key={d.pages} className="fig">{d.pages}</span>, d.issue, d.treatment])} minWidth={720} />
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Not taught, and not invented" lede="The book does not fully teach these. Vantage does not fill the gaps with guessed steps.">
          <Bullets items={NOT_TAUGHT} />
        </Section>
        <Section title="Never" lede="What an answer must never do, whether it is a person’s, Vantage’s or an AI’s." cite={{ chapter: '12.4', kind: 'editorial' }}>
          <ul className="space-y-2">{NEVER.map((n) => <li key={n} className="flex gap-2.5 text-sm text-ink"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-hidden />{n}</li>)}</ul>
        </Section>
      </div>

      <Section title="Keep facts, observations and inferences distinct" lede={INFERENCE_RULE} cite={{ chapter: '12.1', kind: 'editorial' }}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{STATEMENT_TYPES.map((t) => <div key={t.key} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line"><p className="text-sm font-semibold text-ink">{t.label}</p><p className="mt-1 text-xs text-ink-2">{t.meaning}</p><p className="mt-2 text-2xs italic text-ink-3">“{t.example}”</p></div>)}</div>
      </Section>

      <Section title="The case record, and where Vantage keeps it" cite={{ chapter: '12.2', kind: 'editorial' }}>
        <DataTable head={['Field', 'What to capture', 'In Vantage']} rows={CASE_RECORD.map((c) => [c.field, c.capture, c.vantage])} minWidth={760} />
      </Section>

      <Section title="The answer format" lede="Condition and evidence first, then the supported next action. The diagnoser answers in this order." cite={{ chapter: '12.4', kind: 'editorial' }}>
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{ANSWER_FORMAT.map((a, i) => <li key={a.key} className="rounded-xl p-3.5 ring-1 ring-inset ring-line"><p className="fig text-2xs font-semibold text-accent">{i + 1}</p><p className="text-sm font-semibold text-ink">{a.label}</p><p className="mt-0.5 text-xs text-ink-2">{a.question}</p></li>)}</ol>
      </Section>

      <p className="flex items-center gap-2 text-xs text-ink-3"><ScrollText className="h-3.5 w-3.5" aria-hidden />{STATEMENT_LABEL.source}, {STATEMENT_LABEL.editorial.toLowerCase()} and {STATEMENT_LABEL.discrepancy.toLowerCase()} are labelled throughout. <Layers className="h-3.5 w-3.5" aria-hidden />Procedures built from this reference carry the authority “{AUTHORITY_LABEL.training_reference}”.</p>
    </div>
  );
}
