import { ArrowRight, CheckCircle2, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ABNORMAL, MATCHING, MATCHING_NOTE, ERROR_CLASSES, FEEDER_REJECTS, INTERFACE_ERRORS, INVOICE_HOLDS, UMT, UMT_ERRORS, UMT_INSUFFICIENT_FUNDS, UMT_STAGES,
  UMT_RESEARCH_FIELDS, UMT_COMPLETION, ROUTES, ROUTE_LIMIT, CORRECTION_STATES,
} from '../../../shared/fmra';
import { Bullets, DataTable, Note, Section } from './blocks';

export function AbnormalTab() {
  return (
    <div className="space-y-5">
      <Section title="Abnormal conditions" lede={`${ABNORMAL.definition} ${ABNORMAL.consequence}`} cite={ABNORMAL.cite}>
        <div className="mb-4 flex flex-wrap gap-1.5">{ABNORMAL.triggers.map((t) => <span key={t} className="chip">{t}</span>)}</div>
        <DataTable label="Error classes" head={['Error class', 'Where it appears', 'Why that matters']} rows={ERROR_CLASSES.map((e) => [e.label, e.where, e.why])} />
        <div className="mt-4 grid gap-2 sm:grid-cols-2">{MATCHING.map((m) => <div key={m.key} className="rounded-xl bg-surface-2/70 p-3.5 ring-1 ring-inset ring-line"><p className="text-sm font-semibold text-ink">{m.label}</p><p className="text-xs text-ink-2">Compares {m.compares.charAt(0).toLowerCase()}{m.compares.slice(1)}</p></div>)}</div>
        <p className="mt-2 text-xs text-ink-3">{MATCHING_NOTE}</p>
      </Section>

      <Section id="umt" title="Unmatched transactions" lede={UMT.definition} cite={UMT.cite}>
        <Note tone="warn">{UMT.objective}</Note>
        <ol className="mt-5 grid gap-3 md:grid-cols-4">
          {UMT_STAGES.map((st) => (
            <li key={st.stage} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line">
              <p className="fig text-xs font-semibold text-accent">Stage {st.stage}</p>
              <p className="mt-1 text-sm font-semibold text-ink">{st.title}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{st.detail}</p>
            </li>
          ))}
        </ol>
        <h3 className="mb-3 mt-6 text-md font-semibold text-ink">The five error descriptions, and their corrections</h3>
        <DataTable label="The five error descriptions, and their corrections" head={['Report says', 'Correction', 'Route', 'Validate first']} minWidth={760}
          rows={[...UMT_ERRORS.map((e) => [e.label, e.correction, <RouteChip key={e.key} route={e.route} />, e.validate]),
            [UMT_INSUFFICIENT_FUNDS.label, UMT_INSUFFICIENT_FUNDS.correction, <RouteChip key="funds" route="NON-1081" />, 'A source-listed cause outside the five-row p. 117 table.']]} />
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {(Object.keys(ROUTES) as Array<keyof typeof ROUTES>).map((r) => (
            <div key={r} className="rounded-xl p-4 ring-1 ring-inset ring-line"><RouteChip route={r} /><p className="mt-2 text-sm font-medium text-ink">Performed by {ROUTES[r].performer}</p><p className="mt-1 text-xs text-ink-2">{ROUTES[r].purpose}</p></div>
          ))}
        </div>
        <p className="mt-3 text-xs text-ink-3">{ROUTE_LIMIT}</p>
        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          <div><p className="eyebrow mb-2">Common causes</p><Bullets items={UMT.causes} /></div>
          <div><p className="eyebrow mb-2">Research fields</p><div className="flex flex-wrap gap-1.5">{UMT_RESEARCH_FIELDS.map((f) => <span key={f} className="chip">{f}</span>)}</div></div>
          <div><p className="eyebrow mb-2">Done means</p><ul className="space-y-1.5">{UMT_COMPLETION.map((c) => <li key={c} className="flex gap-2 text-sm text-ink-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden />{c}</li>)}</ul></div>
        </div>
        <div className="mt-5"><Note tone="bad">{UMT.warning}</Note></div>
        <div className="mt-5">
          <p className="eyebrow mb-2">Waiting states that keep separate events separate</p>
          <ol className="flex flex-wrap items-center gap-1.5">{CORRECTION_STATES.map((s, i) => <li key={s.key} className="flex items-center gap-1.5"><span className="chip">{s.label}</span>{i < CORRECTION_STATES.length - 1 && <ChevronRight className="h-3 w-3 text-ink-3" aria-hidden />}</li>)}</ol>
        </div>
      </Section>

      <Section id="holds" title="Invoices on hold" lede={INVOICE_HOLDS.meaning} cite={INVOICE_HOLDS.cite}>
        <DataTable label="Invoices on hold" head={['Condition', 'Match', 'Research', 'Correction']} rows={INVOICE_HOLDS.causes.map((c) => [c.label, c.match, c.research, c.correction])} minWidth={720} />
        <div className="mt-4"><Note tone="bad">{INVOICE_HOLDS.guard}</Note></div>
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        {(['dts', 'gcss'] as const).map((k) => (
          <Section key={k} title={`${FEEDER_REJECTS[k].system} rejects`} cite={FEEDER_REJECTS[k].cite}>
            <div className="space-y-3">
              {FEEDER_REJECTS[k].causes.map((c) => (
                <div key={c.key} className="rounded-xl p-4 ring-1 ring-inset ring-line">
                  <p className="text-sm font-semibold text-ink">{c.label}</p>
                  <p className="mt-1 text-sm text-ink-2">{c.research}</p>
                  {c.order && <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-2">{c.order.map((o, i) => <span key={o} className="flex items-center gap-1.5"><span className="chip">{i + 1}. {o}</span>{i < c.order!.length - 1 && <ArrowRight className="h-3 w-3" aria-hidden />}</span>)}</p>}
                  <p className="mt-2 text-xs text-ink-3">{c.correction}</p>
                </div>
              ))}
              <Note>{FEEDER_REJECTS[k].verification}</Note>
            </div>
          </Section>
        ))}
      </div>

      <Section title="ServMart and fuel interface errors" cite={INTERFACE_ERRORS.cite}>
        <div className="grid gap-3 md:grid-cols-3">{INTERFACE_ERRORS.causes.map((c) => <div key={c.key} className="rounded-xl p-4 ring-1 ring-inset ring-line"><p className="text-sm font-semibold text-ink">{c.label}</p><p className="mt-1 text-sm text-ink-2">{c.research}</p><p className="mt-2 text-xs text-ink-3">{c.correction}</p></div>)}</div>
        <div className="mt-4 space-y-2"><Note>{INTERFACE_ERRORS.verification}</Note><Note tone="bad">{INTERFACE_ERRORS.guard}</Note></div>
      </Section>
    </div>
  );
}

const RouteChip = ({ route }: { route: string }) => (
  <span className={cn('inline-flex items-center rounded-md px-2 py-0.5 font-mono text-2xs font-semibold ring-1 ring-inset', route === '1081' ? 'bg-warn/10 text-warn ring-warn/25' : 'bg-accent-soft text-accent ring-accent/20')}>{route}</span>
);
