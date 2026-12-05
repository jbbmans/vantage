import { FlaskConical } from 'lucide-react';
import type { DemoStatus } from '../../../shared/api/demo';

export function SyntheticValues({ flagship }: { flagship: DemoStatus['flagship'] }) {
  return (
    <section aria-labelledby="synthetic-values" className="mb-4 rounded-2xl bg-accent-soft/50 p-4 ring-1 ring-inset ring-accent/20">
      <h2 id="synthetic-values" className="flex items-center gap-2 text-sm font-semibold text-ink"><FlaskConical className="h-4 w-4 text-accent" aria-hidden />Synthetic system values for this walkthrough</h2>
      <p className="mt-1 text-xs text-ink-2">{flagship.note} {flagship.scenario}</p>
      <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {flagship.values.map((v) => (
          <div key={v.label} className="rounded-xl bg-surface px-3 py-2 shadow-hairline">
            <dt className="text-xs text-ink-3">{v.label}</dt>
            <dd className="fig mt-0.5 font-semibold text-ink">{v.display}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
