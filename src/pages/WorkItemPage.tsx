import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, GitBranch, Info, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { personName } from '@/components/work';
import CaseDiagnosisPanel from '@/components/CaseDiagnosisPanel';
import { Discussion } from '@/components/Comments';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import type { Stage } from '../../shared/caseModel';
import { PROCEDURES, type CaseEvent, type Procedure } from '../../shared/procedures';
import type { CaseEventView } from '../../shared/caseView';
import { useAskedHere, useWorkItemPage } from './workItem/useWorkItemPage';
import { CaseHeader } from './workItem/CaseHeader';
import { SyntheticValues } from './workItem/SyntheticValues';
import { CaseAside } from './workItem/CaseAside';
import { ApplyProcedure } from './workItem/ApplyProcedure';
import { BalanceReading } from './workItem/lifecycle';
import { StepPanel } from './workItem/StepPanel';
import { CalculationPanel } from './workItem/CalculationPanel';
import { CaseBrief } from './workItem/CaseBrief';
import { ActionForm } from './workItem/ActionForm';
import { EntryComposer } from './workItem/EntryComposer';
import { HistoryPanel } from './workItem/HistoryPanel';
import { HandoffDialog } from './workItem/HandoffDialog';
import { StageDialog, isReturn } from './workItem/StageDialog';
import { CaseKeyFacts, HandoffNote, ShortViewNote, useCaseView } from './workItem/KeyFacts';

/** The case's events in the shape the shared procedure rules read. */
const toCaseEvents = (events: CaseEventView[]): CaseEvent[] => events.map((e, i) => ({ id: e.id, kind: e.kind, actor_id: e.actor_id, occurred_at: e.occurred_at, supersedes_id: e.supersedes_id, seq: i, body: { ...e.body, step: e.step ?? undefined } }));

export default function WorkItemPage() {
  const {
    id, navigate, toast, qc, identity, detail, focusStep, setFocusStep, handoffOpen, setHandoffOpen, stageOpen, setStageOpen, busy, refresh, run, refused, recordedOn, setRecordedOn,
  } = useWorkItemPage();
  // Short by default: what to do next, the sheet row and the work itself. Extended view adds everything else.
  const fromQueue = (useLocation().state as { fromQueue?: boolean } | null)?.fromQueue;
  const [extended, setExtended] = useCaseView();
  // A question's notice, and its answer's, open this page too: the short view keeps the discussion while there is one to read.
  const asked = useAskedHere(id, !extended);

  if (detail.isPending) {
    return <div className="page space-y-3"><Skeleton className="h-6 w-40" /><Skeleton className="h-12 w-2/3" /><div className="grid gap-4 xl:grid-cols-[1fr_360px]"><Skeleton className="h-96" /><Skeleton className="h-96" /></div></div>;
  }
  if (readFailed(detail) || !detail.data) {
    const status = (detail.error as { status?: number } | null)?.status;
    return (
      <div className="page"><div className="card"><EmptyState
        page
        icon={status === 403 ? Lock : Info}
        title={status === 403 ? 'This work is not yours to open' : status === 404 ? 'This document is not here' : 'This document could not load'}
        description={status === 403 ? 'It belongs to a unit you are not in, or it was never shared with you.' : api.errorText(detail.error)}
        action={<><Button onClick={() => fromQueue ? navigate(-1) : navigate('/work')}>Back to Work</Button>{status !== 403 && status !== 404 && <Button variant="primary" onClick={() => detail.refetch()}>Try again</Button>}</>}
      /></div></div>
    );
  }

  const { item, case: c, source, project } = detail.data;
  const me = identity?.user.id;
  const holding = item.claimed_by === me;
  const holder = item.claimed_by ? c.people[item.claimed_by] : null;
  const closed = c.stage === 'resolved' || c.stage === 'not_applicable';
  const procedure: (Procedure & { pinned_version: string; newer_version: string | null }) | null = c.procedure;
  const steps = procedure?.steps || [];
  const progress = c.progress as { steps: Array<{ key: string; status: string; note: string | null; evidence: string[] }>; next: string | null } | null;
  const activeKey = focusStep || progress?.next || null;
  const activeStep = steps.find((s) => s.key === activeKey) || null;
  const activeStatus = progress?.steps.find((s) => s.key === activeKey) || null;
  const flagship = identity?.demo && identity.demo.flagship.reference === item.reference ? identity.demo.flagship : null;
  const iContributed = c.contributors.some((p) => p.user_id === me);
  const caseEvents = toCaseEvents(c.events);
  // The lifecycle figures belong on every case read from them: a condition, and what is done with what is left of an obligation.
  const lifecycle = procedure?.family === 'normal_condition' || procedure?.family === 'obligation_lifecycle';
  const unavailable = c.procedure_unavailable;
  // A notice brings the person asked to verify a case to the request on it, and its holder to why it came back. Both are
  // kept in the history and the discussion, so the short view keeps those two while either is what there is to read. A
  // return is read until the case is sent to be verified again or closed: starting it, or waiting on somebody, leaves the
  // correction still to make.
  const lastMove = [...c.events].reverse().find((e) => e.kind === 'stage_changed'
    && (e.body.from === 'verification_required' || ['verification_required', 'resolved', 'not_applicable'].includes(String(e.body.to))))?.body;
  const sentBack = Boolean(lastMove?.reason) && isReturn(lastMove?.from as Stage, lastMove?.to as Stage);
  const told = extended || c.stage === 'verification_required' || sentBack;
  // The short view's side column is the checklist (and a lifecycle's evidence); with neither, the page is one column.
  const showAside = extended || Boolean(procedure && progress) || lifecycle;
  const stepPanel = procedure && activeStep ? (
    <StepPanel
      key={activeStep.key}
      itemId={id}
      procedure={procedure}
      step={activeStep}
      status={activeStatus}
      caseData={c}
      events={caseEvents}
      canAct={c.permissions.act && !closed}
      focused={Boolean(focusStep)}
      takeFocus={recordedOn === id}
      onBackToNext={() => setFocusStep(null)}
      onDone={() => { setFocusStep(null); setRecordedOn(id); refresh(); }}
      onFailed={(stay) => { if (stay) setFocusStep(activeStep.key); refresh(); }}
      onResolve={() => setStageOpen('resolved')}
      onAskCheck={() => setStageOpen('verification_required')}
      onJump={(k) => setFocusStep(k)}
    />
  ) : null;
  const composer = c.permissions.act && !closed ? <EntryComposer itemId={id} procedure={procedure} onDone={refresh} /> : null;
  const balance = lifecycle ? <BalanceReading events={caseEvents} /> : null;
  // A calculation, once there is one, is the case's result, so the short view keeps it too.
  const calculation = c.latest_calculation ? <CalculationPanel calc={c.latest_calculation} /> : null;
  // Whoever holds a case with a step to record gets that step's form first, straight under the heading, then the figures
  // the step is decided on, then the sheet row. Anyone else is reading the case, so what to do next and the sheet row
  // come first.
  const stepping = holding && !closed && Boolean(stepPanel);

  return (
    <div className="page">
      <Link to={fromQueue ? '/work/queue' : '/work'} onClick={(e) => {
        if (fromQueue && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); navigate(-1); }
      }} className="mb-4 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-ink-3 ring-1 ring-line transition-colors hover:bg-surface hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />{fromQueue ? 'Back to queue' : 'Work'}</Link>

      <CaseHeader project={project} item={item} procedure={procedure} c={c} id={id} closed={closed} holding={holding} holder={holder} busy={busy} run={run}
        setHandoffOpen={setHandoffOpen} stageOpen={stageOpen} setStageOpen={setStageOpen} extended={extended} setExtended={setExtended} />

      {detail.isRefetchError && <p className="mb-4 text-xs text-warn" role="alert">The last refresh failed, so this document may be out of date. {api.errorText(detail.error)}</p>}
      {holding && !closed && !told && <HandoffNote c={c} me={me} />}

      {item.source_changed_at && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-warn/[.07] px-4 py-3 text-sm ring-1 ring-inset ring-warn/25">
          <RefreshCw className="h-4 w-4 shrink-0 text-warn" aria-hidden />
          <span className="min-w-0 flex-1 text-ink">The source sheet changed after this was picked up. The changed values are in the history; anything seeded from the sheet was superseded, and research you recorded was not touched.</span>
          {(c.permissions.progress || c.permissions.act) && <Button size="sm" onClick={() => run(() => api.patchWorkItem(id, { acknowledge_source_change: true, version: item.version }), 'Noted.')}>I have reviewed it</Button>}
        </div>
      )}

      {flagship && <SyntheticValues flagship={flagship} />}

      {!stepping && <CaseKeyFacts detail={detail.data} me={me} copy={false} />}

      <div className={showAside ? 'grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_380px]' : 'grid grid-cols-1 gap-5'}>
        <div className="min-w-0 space-y-5">
          {stepping && <>{stepPanel}{composer}{balance}{calculation}<CaseKeyFacts detail={detail.data} me={me} next={false} copy={false} className="" /></>}

          {extended && !holding && !closed && (
            <div className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm text-ink-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/10 text-accent"><Info className="h-4 w-4" aria-hidden /></span>
              <span className="flex-1">{item.claimed_by ? `${personName(holder)} is working this. You can read everything; recording on it is theirs to do.` : 'Claim this to work it. It goes on your assigned list at once; claiming alone is not credit for anything.'}</span>
            </div>
          )}

          {unavailable && (
            <div className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <ShieldAlert className="h-4 w-4 shrink-0 text-warn" aria-hidden />
              <span className="min-w-0 flex-1 text-ink">This document is pinned to procedure version {unavailable.version}, which this build does not have. It will not be run under a different version without somebody saying so.</span>
              {c.permissions.apply_procedure && !closed && unavailable.current && <Button size="sm" onClick={() => run(() => api.applyProcedure(id, unavailable.key), `Moved to v${unavailable.current}.`)}>Move to v{unavailable.current}</Button>}
            </div>
          )}

          {!procedure && !c.procedure_unavailable && !closed && c.permissions.apply_procedure && <ApplyProcedure itemId={id} onDone={refresh} simple={!extended} />}
          {extended && procedure && !closed && c.permissions.apply_procedure && c.diagnosis?.issue.applied && !c.diagnosis.issue.confirmed && <ApplyProcedure itemId={id} current={procedure.key} onDone={refresh} />}

          {extended && procedure?.newer_version && !closed && c.permissions.apply_procedure && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface-2/70 px-4 py-2.5 text-xs text-ink-2 ring-1 ring-inset ring-line">
              <GitBranch className="h-3.5 w-3.5 text-ink-3" aria-hidden />
              <span className="flex-1">This document runs v{procedure.pinned_version}, the version it began under. v{procedure.newer_version} is published{PROCEDURES[procedure.key]?.changes?.length ? `: ${PROCEDURES[procedure.key].changes!.join(' ')}` : '.'}</span>
              <Button size="xs" variant="ghost" onClick={() => run(() => api.applyProcedure(id, procedure.key), `Moved to v${procedure.newer_version}. The history records who moved it.`)}>Move this document to v{procedure.newer_version}</Button>
            </div>
          )}

          {!stepping && <>{balance}{stepPanel}{calculation}</>}

          {extended && <CaseDiagnosisPanel itemId={id} diagnosis={c.diagnosis} example={c.example} feedback={c.feedback} onChanged={refresh} />}

          {extended && procedure && <CaseBrief itemId={id} />}

          {!procedure && holding && !closed && <ActionForm key={id} canResolve={c.permissions.resolve} itemId={id} item={item} onDone={refresh} />}

          {!stepping && composer}

          {told && <HistoryPanel itemId={id} events={c.events} people={c.people} procedure={procedure} canCorrect={c.permissions.act && !closed} onDone={refresh} integrity={c.integrity} />}

          {(told || asked) && <Discussion host={{ kind: 'work', id }} />}

          {!extended && <ShortViewNote told={told} asked={asked} setExtended={setExtended} />}
        </div>

        {showAside && <CaseAside procedure={procedure} progress={progress} activeKey={activeKey} c={c} setFocusStep={setFocusStep} lifecycle={lifecycle} caseEvents={caseEvents}
          me={me} iContributed={iContributed} id={id} qc={qc} toast={toast} navigate={navigate} source={source} item={item} extended={extended} />}
      </div>

      {handoffOpen && <HandoffDialog itemId={id} version={item.version} assigning={!item.claimed_by} onRefused={refused} onClose={() => setHandoffOpen(false)} onDone={() => { setHandoffOpen(false); refresh(); }} />}
      {stageOpen && <StageDialog itemId={id} version={item.version} from={c.stage} stage={stageOpen} holding={holding} procedure={procedure} resolution={c.resolution} onRefused={refused} onClose={() => setStageOpen(null)} onDone={() => { setStageOpen(null); refresh(); }} />}
    </div>
  );
}
