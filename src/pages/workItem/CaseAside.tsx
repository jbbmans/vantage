import type { QueryClient } from '@tanstack/react-query';
import type { NavigateFunction } from 'react-router-dom';
import { FileSpreadsheet, PenLine } from 'lucide-react';
import { Button, Panel } from '@/components/ui/primitives';
import type { useToast } from '@/components/ui/toast';
import { ThreadsForItem } from '../Workbench';
import { invalidateDomains } from '@/lib/queries';
import * as api from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import type { CaseEvent } from '../../../shared/procedures';
import type { CaseView, WorkItemDetail, WorkItemView } from '../../../shared/caseView';
import { NO_VALUE } from '../../../shared/metrics';
import { EvidencePanel } from './lifecycle';
import { ProcedurePanel } from './ProcedurePanel';

export function CaseAside({ procedure, progress, activeKey, c, setFocusStep, lifecycle, caseEvents, me, iContributed, id, qc, toast, navigate, source, item, extended = true }: {
  procedure: CaseView['procedure'];
  progress: { steps: Array<{ key: string; status: string; note: string | null; evidence: string[] }>; next: string | null } | null;
  activeKey: string | null; c: CaseView; setFocusStep: (key: string | null) => void; lifecycle: boolean; caseEvents: CaseEvent[]; me: string | undefined;
  iContributed: boolean; id: string; qc: QueryClient; toast: ReturnType<typeof useToast>; navigate: NavigateFunction; source: WorkItemDetail['source'];
  item: WorkItemView;
  /** False on the short view: the checklist only, since the key facts above already show the sheet row. */
  extended?: boolean;
}) {
  return (
    <aside className="space-y-5" aria-label="About this work">
      {procedure && progress && (
        <ProcedurePanel procedure={procedure} progress={progress} active={activeKey} resolution={c.resolution} simple={!extended} onPick={(k) => setFocusStep(k === progress.next ? null : k)} />
      )}

      {lifecycle && <EvidencePanel events={caseEvents} />}

      {extended && <Panel title="Who worked this" subtitle="Each person’s own entries. Nobody is credited with anyone else’s.">
        {c.contributors.length === 0 ? <p className="text-sm text-ink-3">Nobody has recorded anything on this yet.</p> : (
          <ul className="space-y-3">
            {c.contributors.map((p) => (
              <li key={p.user_id} className="flex items-start gap-3 text-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-surface-2 text-2xs font-semibold text-ink-2 ring-1 ring-inset ring-line">{(p.name || '?').split(' ').map((w: string) => w[0]).join('').slice(0, 2)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-ink">{p.user_id === me ? 'You' : [p.rank, p.name].filter(Boolean).join(' ')}</span>
                    <span className="text-2xs text-ink-3">{timeAgo(p.last_at)}</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-3">
                    {[p.research && `${p.research} research`, p.submitted && `${p.submitted} submitted`, p.verified && `${p.verified} verified`, p.handoffs && `${p.handoffs} handed on`, p.resolved && 'resolved'].filter(Boolean).join(' · ') || 'recorded activity'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {iContributed && (
          <Button size="sm" className="mt-4 w-full" onClick={async () => {
            try { const d = await api.draftFromWork(id); invalidateDomains(qc, 'draft'); toast.success(d.updated ? 'You already started a draft from this document. Its facts now have what you recorded since.' : d.existing ? 'You already started a draft from this document. Here it is.' : 'A private draft is ready in your Record.'); navigate(`/record/drafts?open=${d.id}`); }
            catch (e) { toast.error(api.errorText(e)); }
          }}><PenLine className="h-4 w-4" />Prepare a private draft from my work</Button>
        )}
      </Panel>}

      {extended && source && (
        <Panel title="Where this came from">
          <p className="flex items-start gap-2.5 text-sm text-ink-2"><FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden /><span className="min-w-0 break-words"><span className="font-medium text-ink">{source.filename}</span>, row {item.source_row}. The original file is kept unchanged.</span></p>
          {Object.keys(item.data || {}).length > 0 && (
            <details className="mt-3 rounded-xl ring-1 ring-inset ring-line">
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink">Everything the source said</summary>
              <dl className="px-3 pb-2">
                {Object.entries(item.data as Record<string, string>).map(([k, v]) => (
                  // A value too long to sit beside its heading goes under it, so neither is squeezed to a few letters a line.
                  <div key={k} className="flex flex-wrap justify-between gap-x-3 border-b border-line py-1.5 text-xs last:border-0"><dt className="min-w-0 text-ink-3 [overflow-wrap:anywhere]">{k}</dt><dd className="ml-auto min-w-0 text-right text-ink [overflow-wrap:anywhere]">{v || NO_VALUE}</dd></div>
                ))}
              </dl>
            </details>
          )}
        </Panel>
      )}

      {extended && <div className="card p-5"><ThreadsForItem itemId={id} /></div>}
    </aside>
  );
}
