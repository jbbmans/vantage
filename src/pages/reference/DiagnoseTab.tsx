import Diagnoser from '@/components/fmra/Diagnoser';
import { PROCEDURE_LIST, AUTHORITY_LABEL } from '../../../shared/procedures';
import { Section } from './blocks';

export function DiagnoseTab() {
  return (
    <div className="space-y-5">
      <Diagnoser />
      <Section title="Procedures that work these conditions" lede="Apply one to a work item and the case follows its steps, with the book’s evidence rules enforced as controls.">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {PROCEDURE_LIST.map((p) => (
            <div key={p.key} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-md bg-surface px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-2 ring-1 ring-inset ring-line">{p.short}</span>
                <span className="fig text-2xs text-ink-3">v{p.version} · {p.steps.length} steps</span>
              </div>
              <p className="mt-2.5 text-sm font-semibold leading-snug text-ink">{p.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-3">{p.trigger}</p>
              <p className="mt-2 text-2xs text-ink-3">{AUTHORITY_LABEL[p.authority]}</p>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
