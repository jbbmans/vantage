import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateWork } from '@/lib/queries';
import { useLocation, useNavigate } from 'react-router-dom';
import { Hand, OctagonAlert, Trash2, UserRoundPlus } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { Badge, Button } from '@/components/ui/primitives';
import { DateText } from '@/components/common';
import { StageBadge, elapsed, personName } from '@/components/work';
import TutorialPrompt from '@/components/TutorialPrompt';
import * as api from '@/lib/api';
import { useFocusHandoff } from '@/lib/focusHandoff';
import { todayIso } from '@/lib/utils';
import { documentName, documentNumber } from '../../../shared/documentName';
import { SIMPLE_STAGES, SIMPLE_STAGE_LABEL, SIMPLE_TO_STAGE, simpleStageOf, type SimpleStage, type Stage } from '../../../shared/caseModel';
import { formatCents } from '../../../shared/money';
import type { CasePerson, CaseView, WorkItemDetail, WorkItemView } from '../../../shared/caseView';
import { IntegrityBadge } from './IntegrityBadge';
import { CopyReference, ExtendedViewSwitch } from './KeyFacts';
import type { useWorkItemPage } from './useWorkItemPage';

export function CaseHeader({ project, item, procedure, c, id, closed, holding, holder, busy, run, setHandoffOpen, stageOpen, setStageOpen, extended, setExtended }: {
  project: WorkItemDetail['project']; item: WorkItemView; procedure: CaseView['procedure']; c: CaseView; id: string; closed: boolean; holding: boolean;
  holder: CasePerson | null; busy: boolean; run: ReturnType<typeof useWorkItemPage>['run']; setHandoffOpen: (open: boolean) => void;
  stageOpen: Stage | null; setStageOpen: (stage: Stage | null) => void; extended: boolean; setExtended: (on: boolean) => void;
}) {
  const reference = documentNumber(item);
  // Claim and Release go once they have worked: focus moves to the stage the document is at now.
  const header = useRef<HTMLElement>(null);
  useFocusHandoff(header, () => header.current?.querySelector<HTMLElement>('[role="group"] [aria-pressed="true"]'));
  return (
    <header ref={header} className="mb-5">
      <p className="eyebrow mb-2.5 flex flex-wrap items-center gap-x-2 empty:hidden">
        {project ? <span>{project.name}</span> : null}
        {project && reference ? <span aria-hidden>·</span> : null}
        {/* Looking the document up in the system of record is the first thing done with a case, so its number copies from here. */}
        {reference && <><span className="fig min-w-0 break-all">{reference}</span><CopyReference reference={reference} /></>}
        {procedure && <>{(project || reference) && <span aria-hidden>·</span>}<span className="text-accent">{procedure.short}</span></>}
      </p>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <h1 className="min-w-0 flex-1 basis-[28rem] break-words text-[1.75rem] leading-tight tracking-[-0.012em] text-ink">{item.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {!item.claimed_by && !closed && c.permissions.claim && (
            <Button variant="primary" loading={busy} onClick={() => run(() => api.claimWorkItem(id, item.version), 'It is yours. It is on your assigned list now.')}><Hand className="h-4 w-4" />Claim</Button>
          )}
          {!closed && c.permissions.hand_off && <Button onClick={() => setHandoffOpen(true)}><UserRoundPlus className="h-4 w-4" />{item.claimed_by ? 'Hand off' : 'Assign'}</Button>}
          {holding && !closed && <Button variant="ghost" loading={busy} onClick={() => run(() => api.releaseWorkItem(id, item.version), 'Released back to the queue.')}>Release</Button>}
          {c.permissions.reassign && <DeleteCaseButton id={id} name={documentName(item)} />}
          {(c.permissions.progress || c.permissions.resolve || c.permissions.claim) && (
            <StageButtons holding={holding} item={item} c={c} id={id} closed={closed} procedure={procedure} busy={busy || Boolean(stageOpen)} run={run} setStageOpen={setStageOpen} />
          )}
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <dl className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <div className="flex items-center gap-2"><dt className="sr-only">Stage</dt><dd className="flex flex-wrap items-center gap-2"><StageBadge stage={c.stage} waiting={c.waiting?.category} />{c.stage === 'resolved' && c.resolution?.self_resolved && <Badge tone="warn" title="Resolved by the person who verified its outcome. No second person checked it.">Self-resolved</Badge>}</dd></div>
          {c.waiting?.since && <div className="text-ink-3"><dt className="sr-only">Waiting</dt><dd>Waiting {elapsed(c.waiting.since)} (elapsed, not work)</dd></div>}
          {c.blocked_reason && <div className="text-bad"><dt className="sr-only">Blocked</dt><dd className="flex items-center gap-1.5"><OctagonAlert className="h-4 w-4" aria-hidden />{c.blocked_reason}</dd></div>}
          <div className="text-ink-2"><dt className="inline text-ink-3">Held by </dt><dd className="inline font-medium text-ink">{holding ? 'You' : holder ? personName(holder) : 'Nobody yet'}</dd></div>
          {item.due_date && <div className="text-ink-2"><dt className="inline text-ink-3">Due </dt><dd className="inline"><DateText value={item.due_date} />{item.due_date < todayIso() && !['resolved', 'not_applicable'].includes(item.state) && <Badge tone="bad" className="ml-2">Overdue</Badge>}</dd></div>}
          {item.amount != null && <div className="text-ink-2"><dt className="inline text-ink-3">Amount on the sheet </dt><dd className="fig inline font-medium text-ink">{formatCents(Math.round(Number(item.amount) * 100))}</dd></div>}
          {c.integrity?.count ? <div><dt className="sr-only">History</dt><dd><IntegrityBadge integrity={c.integrity} /></dd></div> : null}
        </dl>
        <ExtendedViewSwitch extended={extended} setExtended={setExtended} />
      </div>
      {/* A case draws its own header, not PageHeader, so it offers its tutorials itself (ADR-0034). */}
      <TutorialPrompt />
    </header>
  );
}

/**
 * Open, Working, Done: the three stages a person moves a case through, one click each. Working on a case is holding it,
 * so an unclaimed case is claimed in the same click. Procedure work still closes on evidence, so Done on it opens the
 * dialog that says what is left to verify.
 */
function StageButtons({ item, c, id, closed, holding, procedure, busy, run, setStageOpen }: {
  holding: boolean; item: WorkItemView; c: CaseView; id: string; closed: boolean; procedure: CaseView['procedure']; busy: boolean;
  run: ReturnType<typeof useWorkItemPage>['run']; setStageOpen: (stage: Stage | null) => void;
}) {
  const current = simpleStageOf(c.stage);
  const allowed = (to: SimpleStage) => {
    if (to === 'done' || closed) return c.permissions.resolve;
    if (to === 'working') return c.permissions.progress || (c.permissions.claim && !item.claimed_by);
    return c.permissions.progress;
  };
  const canMove = (to: SimpleStage) => !busy && allowed(to) && (to !== current || (to === 'working' && !item.claimed_by && c.permissions.claim));
  const move = (to: SimpleStage) => {
    if (!canMove(to)) return;
    if (c.stage === 'verification_required' && to === 'open' && !holding) { setStageOpen('not_started'); return; }
    // Procedure work that must close on evidence opens the dialog that says what is left; otherwise Done is one click.
    if (to === 'done' && procedure && c.resolution?.proof_required !== false) { setStageOpen('resolved'); return; }
    void run(async () => {
      let version = item.version;
      const take = to === 'working' && !item.claimed_by && c.permissions.claim;
      if (take && !closed) {
        // Claiming starts the work: an open case is Working the moment it is held, with nothing more to move.
        const claimed = await api.claimWorkItem(id, version);
        if (simpleStageOf(claimed.stage || claimed.state) === 'working') return;
        version = claimed.version;
      }
      const moved = await api.changeStage(id, { stage: SIMPLE_TO_STAGE[to], version, waiting_category: null, reason: null });
      // A closed case cannot be claimed until it has reopened. A competing claim still fails the version check.
      if (take && closed) await api.claimWorkItem(id, moved.version);
    }, `Moved to ${SIMPLE_STAGE_LABEL[to]}.`);
  };
  return (
    <div role="group" aria-label="Stage" className="inline-flex gap-1">
      {SIMPLE_STAGES.map((s) => (
        <Button key={s} size="sm" variant={s === current ? 'primary' : 'default'} aria-pressed={s === current}
          // The stage it is at and a stage at work keep focus and do nothing when pressed: the button pressed becomes the
          // stage, so disabled it would drop focus to the page. Its focus outline is never dimmed with it.
          disabled={!allowed(s) && s !== current} aria-disabled={!canMove(s) || undefined} onClick={() => move(s)}
          className="aria-disabled:pointer-events-none aria-disabled:opacity-45 aria-disabled:focus-visible:opacity-100">
          {SIMPLE_STAGE_LABEL[s]}
        </Button>
      ))}
    </div>
  );
}

/** Deletes the case and goes back to the queue; the notice offers Undo, and Deleted keeps it restorable for 30 days. */
function DeleteCaseButton({ id, name }: { id: string; name: string }) {
  const toast = useToast();
  const navigate = useNavigate();
  const fromQueue = (useLocation().state as { fromQueue?: boolean } | null)?.fromQueue;
  const qc = useQueryClient();
  const refresh = () => {
    invalidateWork(qc, id);
    void qc.invalidateQueries({ queryKey: ['work-deleted'] });
  };
  const [busy, setBusy] = useState(false);
  const undo = () => {
    void api.restoreWorkItems([id])
      .then((r) => { if (r.restored.length) { refresh(); toast.success('Restored.'); navigate(`/work/items/${id}`); } else toast.error(r.refused[0]?.reason || 'It could not be restored.'); })
      .catch((e) => toast.error(api.errorText(e)));
  };
  return (
    <Button variant="ghost" loading={busy} title="Delete (restorable for 30 days)" onClick={async () => {
      setBusy(true);
      try {
        const r = await api.deleteWorkItems({ ids: [id] });
        if (!r.deleted.length) { toast.error(r.refused[0]?.reason || 'It was not deleted.'); setBusy(false); return; }
        toast.success(`Deleted ${name}.`, { label: 'Undo', onClick: undo });
        if (fromQueue) navigate(-1);
        else navigate('/work/queue', { replace: true });
        refresh();
      } catch (e) { toast.error(api.errorText(e)); setBusy(false); }
    }}><Trash2 className="h-4 w-4" />Delete</Button>
  );
}
