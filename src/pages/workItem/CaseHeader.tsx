import { Hand, OctagonAlert, UserRoundPlus } from 'lucide-react';
import { Badge, Button, Select } from '@/components/ui/primitives';
import { DateText } from '@/components/common';
import { StageBadge, elapsed, personName } from '@/components/work';
import TutorialPrompt from '@/components/TutorialPrompt';
import * as api from '@/lib/api';
import { todayIso } from '@/lib/utils';
import { STAGE_LABEL, type Stage } from '../../../shared/caseModel';
import { formatCents } from '../../../shared/money';
import type { CasePerson, CaseView, WorkItemDetail, WorkItemView } from '../../../shared/caseView';
import { IntegrityBadge } from './IntegrityBadge';
import type { useWorkItemPage } from './useWorkItemPage';

export function CaseHeader({ project, item, procedure, c, id, closed, holding, holder, busy, run, setHandoffOpen, stageOpen, setStageOpen }: {
  project: WorkItemDetail['project']; item: WorkItemView; procedure: CaseView['procedure']; c: CaseView; id: string; closed: boolean; holding: boolean;
  holder: CasePerson | null; busy: boolean; run: ReturnType<typeof useWorkItemPage>['run']; setHandoffOpen: (open: boolean) => void;
  stageOpen: Stage | null; setStageOpen: (stage: Stage | null) => void;
}) {
  return (
    <header className="mb-6">
      <p className="eyebrow mb-2.5 flex flex-wrap items-center gap-x-2">
        {project ? <span>{project.name}</span> : null}
        {project ? <span aria-hidden>·</span> : null}
        <span className="fig">{item.reference || item.natural_key}</span>
        {procedure && <><span aria-hidden>·</span><span className="text-accent">{procedure.short}</span></>}
      </p>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <h1 className="min-w-0 flex-1 basis-[28rem] text-[28px] leading-tight tracking-[-0.012em] text-ink">{item.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {!item.claimed_by && !closed && c.permissions.claim && (
            <Button variant="primary" loading={busy} onClick={() => run(() => api.claimWorkItem(id, item.version), 'It is yours. It is on your assigned list now.')}><Hand className="h-4 w-4" />Claim</Button>
          )}
          {!closed && c.permissions.hand_off && <Button onClick={() => setHandoffOpen(true)}><UserRoundPlus className="h-4 w-4" />{item.claimed_by ? 'Hand off' : 'Assign'}</Button>}
          {holding && !closed && <Button variant="ghost" loading={busy} onClick={() => run(() => api.releaseWorkItem(id, item.version), 'Released back to the queue.')}>Release</Button>}
          {(c.permissions.progress || c.permissions.resolve) && (
            <Select
              key={stageOpen || 'closed'}
              aria-label="Move to stage" placeholder="Move to…" className="w-48" value=""
              onValueChange={(v) => { if (v) setStageOpen(v as Stage); }}
              options={(['researching', 'ready_for_action', 'waiting', 'blocked', 'verification_required', 'resolved', 'not_applicable'] as Stage[])
                .filter((s) => s !== c.stage || s === 'waiting')
                .map((s) => ({ value: s, label: STAGE_LABEL[s] }))}
            />
          )}
        </div>
      </div>
      {procedure && <p className="mt-3 rounded-md border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2">Record evidence here. Submit financial actions in the source system. Vantage cannot post or approve a DAI transaction.</p>}
      <dl className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <div className="flex items-center gap-2"><dt className="sr-only">Stage</dt><dd className="flex flex-wrap items-center gap-2"><StageBadge stage={c.stage} waiting={c.waiting?.category} />{c.stage === 'resolved' && c.resolution?.self_resolved && <Badge tone="warn" title="Resolved by the person who verified its outcome. No second person checked it.">Self-resolved</Badge>}</dd></div>
        {c.waiting?.since && <div className="text-ink-3"><dt className="sr-only">Waiting</dt><dd>Waiting {elapsed(c.waiting.since)} (elapsed, not work)</dd></div>}
        {c.blocked_reason && <div className="text-bad"><dt className="sr-only">Blocked</dt><dd className="flex items-center gap-1.5"><OctagonAlert className="h-4 w-4" aria-hidden />{c.blocked_reason}</dd></div>}
        <div className="text-ink-2"><dt className="inline text-ink-3">Held by </dt><dd className="inline font-medium text-ink">{holding ? 'You' : holder ? personName(holder) : 'Nobody yet'}</dd></div>
        {item.due_date && <div className="text-ink-2"><dt className="inline text-ink-3">Due </dt><dd className="inline"><DateText value={item.due_date} />{item.due_date < todayIso() && !['resolved', 'not_applicable'].includes(item.state) && <Badge tone="bad" className="ml-2">Overdue</Badge>}</dd></div>}
        {item.amount != null && <div className="text-ink-2"><dt className="inline text-ink-3">Amount on the sheet </dt><dd className="fig inline font-medium text-ink">{formatCents(Math.round(Number(item.amount) * 100))}</dd></div>}
        {c.integrity?.count ? <div><dt className="sr-only">History</dt><dd><IntegrityBadge integrity={c.integrity} /></dd></div> : null}
      </dl>
      {/* A case draws its own header, not PageHeader, so it offers its tutorials itself (ADR-0034). */}
      <TutorialPrompt />
    </header>
  );
}
