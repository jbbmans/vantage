import { useMemo } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/primitives';
import { useParam } from '@/components/common';
import { searchGlossary } from '../../../shared/fmra';

export function GlossaryTab() {
  const [q, setQ] = useParam('q', '');
  const terms = useMemo(() => searchGlossary(q), [q]);
  return (
    <div className="card p-5 sm:p-6">
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search terms: UMT, KSD, POET…" className="pl-9" aria-label="Search the glossary" />
      </div>
      <p className="mt-2 text-xs text-ink-3">{terms.length} {terms.length === 1 ? 'term' : 'terms'}</p>
      <dl className="mt-4 grid gap-x-8 md:grid-cols-2">
        {terms.map((t) => (
          <div key={t.term} className="border-b border-line py-3">
            <dt className="text-sm font-semibold text-ink">{t.term}</dt>
            <dd className="mt-0.5 text-sm leading-relaxed text-ink-2">{t.meaning}</dd>
          </div>
        ))}
      </dl>
      {!terms.length && <p className="py-10 text-center text-sm text-ink-3">No term matches “{q}”.</p>}
    </div>
  );
}
