import { CheckCircle2, Circle, CircleDot, GitBranch, OctagonAlert, SkipForward } from 'lucide-react';
import { Panel } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { AUTHORITY_LABEL, type Procedure } from '../../../shared/procedures';
import type { CaseView } from '../../../shared/caseView';

const STATUS_ICON: Record<string, React.ReactNode> = {
  done: <CheckCircle2 className="h-4 w-4 text-good" aria-hidden />,
  current: <CircleDot className="h-4 w-4 text-accent" aria-hidden />,
  attention: <OctagonAlert className="h-4 w-4 text-warn" aria-hidden />,
  skipped: <SkipForward className="h-4 w-4 text-ink-3" aria-hidden />,
  conditional: <GitBranch className="h-4 w-4 text-ink-3/70" aria-hidden />,
  upcoming: <Circle className="h-4 w-4 text-line-strong" aria-hidden />,
};
const STATUS_TEXT: Record<string, string> = { done: 'done', current: 'next', attention: 'needs attention', skipped: 'not needed', upcoming: 'to do', conditional: 'depends on a decision' };

export function ProcedurePanel({ procedure, progress, active, resolution, onPick, simple = false }: { simple?: boolean; procedure: Procedure & { pinned_version: string }; progress: { steps: Array<{ key: string; status: string; note: string | null }>; next: string | null }; active: string | null; resolution: CaseView['resolution']; onPick: (key: string) => void }) {
  const done = progress.steps.filter((s) => s.status === 'done').length;
  const counted = progress.steps.filter((s) => s.status !== 'skipped' && s.status !== 'conditional').length;
  return (
    <Panel title={simple ? 'Checklist' : 'Procedure'} subtitle={simple ? procedure.title : `${procedure.title} · v${procedure.pinned_version}`} bodyClassName="p-0">
      <div className="px-5 pb-1 pt-3">
        <div className="flex items-center justify-between text-2xs text-ink-3"><span>{done} of {counted} applicable steps done</span>{resolution?.met?.ok && <span className="font-medium text-good">Resolution condition met</span>}</div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-accent transition-[width] duration-700 [transition-timing-function:var(--ease-spring)]" style={{ width: `${counted ? (done / counted) * 100 : 0}%` }} /></div>
      </div>
      <ol className="py-2">
        {procedure.steps.map((step) => {
          const st = progress.steps.find((s) => s.key === step.key);
          const status = st?.status || 'upcoming';
          return (
            <li key={step.key}>
              <button type="button" onClick={() => onPick(step.key)} aria-current={active === step.key ? 'step' : undefined}
                className={cn('flex w-full items-start gap-2.5 px-5 py-2 text-left text-sm transition-colors hover:bg-surface-2', active === step.key && 'bg-accent-soft/60', status === 'conditional' && 'opacity-70')}>
                <span className="mt-0.5 shrink-0">{STATUS_ICON[status]}</span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-ink', status === 'skipped' && 'text-ink-3 line-through')}>{step.title}</span>
                  {st?.note && status !== 'skipped' && status !== 'conditional' && <span className="block text-xs text-ink-3">{st.note}</span>}
                </span>
                <span className="sr-only">{STATUS_TEXT[status]}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {!simple && <details className="border-t border-line px-5 py-3 text-xs text-ink-3">
        <summary className="cursor-pointer font-medium text-ink-2">Source: {AUTHORITY_LABEL[procedure.authority]}</summary>
        <p className="mt-2">{procedure.source}</p>
        {procedure.validated_by && <p className="mt-2">Validated by {procedure.validated_by.charAt(0).toLowerCase() + procedure.validated_by.slice(1)}{procedure.reviewed ? `, ${procedure.reviewed}` : ''}.</p>}
        {procedure.applies && <p className="mt-2">Applies to: {procedure.applies.charAt(0).toLowerCase() + procedure.applies.slice(1)}</p>}
        {procedure.references?.length ? <div className="mt-2 flex flex-wrap gap-1">{procedure.references.map((r) => <span key={r} className="cite">{r}</span>)}</div> : null}
        <ul className="mt-2 list-disc space-y-1 pl-4">{procedure.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
      </details>}
    </Panel>
  );
}
