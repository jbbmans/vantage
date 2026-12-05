import { ExternalLink } from 'lucide-react';
import { Panel } from '@/components/ui/primitives';
import { EVAL_REFERENCES, EVAL_VERIFIED } from '../../../shared/evalRefs';

export function ReferencesPanel() {
  return (
    <Panel title="The references these rules come from" subtitle="Where the evaluation logic in Vantage is drawn from.">
      <ul className="space-y-3 text-sm text-ink-2">
        {Object.entries(EVAL_REFERENCES).map(([key, ref]) => (
          <li key={key}>
            <a className="link inline-flex items-center gap-1 font-medium" href={ref.url} target="_blank" rel="noreferrer noopener">
              {ref.citation}<ExternalLink className="h-3 w-3" aria-hidden />
            </a>
            {ref.system && <span className="block text-xs text-ink-3">{ref.system}</span>}
            {ref.authoritative && <p className="mt-1 text-xs text-ink-3">{ref.authoritative}</p>}
            {(ref.updates?.length ?? 0) > 0 && (
              <ul className="mt-1.5 space-y-1 border-l border-line pl-3">
                {(ref.updates || []).map((u) => (
                  <li key={u.id} className="text-xs text-ink-3">
                    <a className="link" href={u.url} target="_blank" rel="noreferrer noopener">{u.id}</a>: {u.note}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-3">
        Verified {EVAL_VERIFIED}. Vantage organises source material and drafts; official submissions go through the
        authoritative systems.
      </p>
    </Panel>
  );
}
