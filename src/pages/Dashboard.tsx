import { useMemo } from 'react';
import { FinanceDesk } from './dashboard/FinanceDesk';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { Button, PageHeader, Panel } from '@/components/ui/primitives';
import { WorkRow } from '@/components/work';
import {
  useAssignedWork, useCareer, useDrafts, useDutySummary, useIdentity, useMyRequests, useReadiness, useRecordFirstPage, useRecordSummary, useTrack,
} from '@/lib/queries';
import { RECORD_PAGE_MAX, type GoalListFilters, type TaskListFilters } from '../../shared/recordLists';
import { todayActions } from '../../shared/health';
import { todayList, needsLede, waitingCount, type NeedStep } from '../../shared/today';
import { todayIso } from '@/lib/utils';
import { useView } from '@/lib/view';
import { UnitPulse } from '@/components/UnitOverview';
import GettingStarted from '@/components/GettingStarted';
import { Welcome } from './dashboard/Welcome';
import { NeedsYou, type Cut } from './dashboard/NeedsYou';
import { NeedItem } from './dashboard/NeedItem';
import { REQUESTS_LISTED, RequestGroup, SubHead } from './dashboard/RequestGroup';
import { AvailableWork } from './dashboard/AvailableWork';
import { PickUp } from './dashboard/PickUp';
import { Changes } from './dashboard/Changes';
import { PersonalPanel } from './dashboard/PersonalPanel';
import { SectionDetail, SectionFigures } from './dashboard/SectionFigures';
import { Outcomes } from './dashboard/Outcomes';

/**
 * What Today reads of the lists: the person's own open tasks and own active goals, as many as one page holds. Both come
 * soonest due first, so a cut leaves out only what is furthest off, and Today says so (CutNote).
 */
const OWN_OPEN_TASKS: TaskListFilters = { mine: true, status: 'open' };
const OWN_ACTIVE_GOALS: GoalListFilters = { mine: true, status: 'active' };

/**
 * Today (ADR-0055): one list of what needs the person, in the order to take it, then what waits on someone else. A leader's
 * Today opens on their section's figures. Log activity is in the header on a desk and in the tab bar on a phone, so the page
 * itself does not repeat it.
 */
export default function Dashboard() {
  const [params] = useSearchParams();
  const { data: identity } = useIdentity();
  const { view } = useView(identity);
  if (identity && view && params.get('view') !== 'personal') {
    return <FinanceDesk key={identity.user.id + view.id} identity={identity} view={view} />;
  }
  return <PersonalToday />;
}

function PersonalToday() {
  const navigate = useNavigate();
  const { data: identity } = useIdentity();
  const { view } = useView(identity);
  const first = identity?.user.first_name;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const me = identity?.user.id;

  const assigned = useAssignedWork();
  const taskList = useRecordFirstPage('tasks', OWN_OPEN_TASKS, RECORD_PAGE_MAX);
  const tasks = taskList.data?.rows;
  const requests = useMyRequests();
  const drafts = useDrafts();
  const career = useCareer();
  const duty = useDutySummary();
  const goalList = useRecordFirstPage('goals', OWN_ACTIVE_GOALS, RECORD_PAGE_MAX);
  const readinessRead = useReadiness();
  const readiness = readinessRead.data;
  const track = useTrack();
  const summary = useRecordSummary({});

  // Only the person's own goals remind them: the server reads those alone, never the goals a leader set for others.
  const ownGoals = useMemo(() => goalList.data?.rows ?? [], [goalList.data]);
  // More than a page holds: Today says how many there are and where they all are, rather than showing part of them as all.
  const cut: Cut = {
    tasks: taskList.data?.next ? { total: taskList.data.total ?? 0, more: Boolean(taskList.data.total_more) } : null,
    goals: goalList.data?.next ? { total: goalList.data.total ?? 0, more: Boolean(goalList.data.total_more) } : null,
  };
  const goalsCut = Boolean(cut.goals);
  const today = todayIso();
  const list = useMemo(() => todayList({
    today, me,
    requests: requests.data,
    assigned: assigned.data,
    tasks,
    steps: career.data?.steps,
    drafts: drafts.data?.items,
    dutyReturned: duty.data?.mine.returned,
    actions: todayActions({ goals: ownGoals, profile: readiness || null, track, fitrepPeriodEnd: readiness?.fitrep_period_end })
      // Counted from a page of more goals that all close soon, the reminder may be short of them all, and says so.
      .map((a) => (a.key === 'goals-due' && goalsCut && a.count === ownGoals.length ? { ...a, label: `or more ${a.label}` } : a)),
  }), [today, me, requests.data, assigned.data, tasks, career.data, drafts.data, duty.data, ownGoals, goalsCut, readiness, track]);
  // A request list that came back at its length may have more. "You asked" lists open requests first, so only its open
  // ones count; they feed both what needs the person (to withdraw) and what waits on others.
  const openAsked = (requests.data?.you_asked || []).filter((r) => r.state === 'open').length;
  // A task left off Today's page may be one that needs the person or one that waits, so both counts are "or more" then.
  const waitingCapped = openAsked >= REQUESTS_LISTED || Boolean(cut.tasks);
  const capped = (requests.data?.asked_of_you.length ?? 0) >= REQUESTS_LISTED || waitingCapped;
  // Soonest due first, a cut page whose last task is overdue is overdue throughout, and those past it may be too.
  const lastTask = tasks?.at(-1);
  const overdueCapped = Boolean(cut.tasks && lastTask?.due_date && lastTask.due_date < today);
  // The list waits for every read it is built from, so it does not settle in one order and then move. A read that fails
  // is said, and the list never claims nothing needs the person while part of it is missing.
  const sources = [assigned, requests, taskList, drafts, career, duty, goalList, readinessRead];
  const loading = sources.some((q) => q.isPending);
  const failed = sources.some((q) => q.isError && !q.data);
  const retry = () => { for (const q of sources) if (q.isError) q.refetch(); };
  const lede = loading ? '' : failed && !list.needs.length ? 'Part of what needs you could not load.' : needsLede(list, { capped, overdueCapped, waitingCapped });
  const leader = view?.level === 'full';
  const holding = list.needs.some((n) => n.kind === 'work') || list.waiting.work.length > 0;
  // The next career step is in "Your record and development" unless that same step is in the list.
  const nextStep: NeedStep | null = (career.data?.steps || []).find((s: NeedStep) => s.status === 'in_progress' || s.status === 'planned') ?? null;
  const stepListed = Boolean(nextStep && list.needs.some((n) => n.kind === 'step' && n.step.id === nextStep.id));
  const waitingAny = waitingCount(list) > 0;

  return (
    <div className="page">
      <PageHeader eyebrow={`${greeting}, ${first ?? ''}`} title="Today" lede={lede}>
        {view && <Link className="link" to="/">Financial cases</Link>}
        <Button onClick={() => navigate('/work/queue')}><Inbox className="h-4 w-4" />Find work</Button>
      </PageHeader>

      {view && leader && <SectionFigures key={view.id} unitId={view.id} />}

      <Welcome />
      <GettingStarted />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <NeedsYou list={list} loading={loading} failed={failed} capped={capped} cut={cut} onRetry={retry} />

          {waitingAny && (
            <Panel title="Waiting on someone else" subtitle="Elapsed time, shown separately from work. Nothing here needs you until it moves." padded={false}>
              {list.waiting.requests.length > 0 && <RequestGroup title="You asked" rows={list.waiting.requests} />}
              {list.waiting.work.length > 0 && (<>
                {list.waiting.requests.length > 0 && <SubHead>Work</SubHead>}
                <ul className="divide-y divide-line">{list.waiting.work.map((item) => <WorkRow key={item.id} item={item} />)}</ul>
              </>)}
              {list.waiting.tasks.length > 0 && (<>
                {(list.waiting.requests.length > 0 || list.waiting.work.length > 0) && <SubHead>Tasks</SubHead>}
                <ul className="divide-y divide-line">{list.waiting.tasks.map((task) => <NeedItem key={task.id} need={{ key: `task:${task.id}`, tier: 'holding', kind: 'task', task }} />)}</ul>
              </>)}
            </Panel>
          )}

          {!assigned.isPending && <AvailableWork holding={holding} />}
        </div>

        <div className="space-y-4">
          <Changes />
          <PersonalPanel summary={summary.data} goals={ownGoals} nextStep={nextStep} stepListed={stepListed} />
          <PickUp />
        </div>
      </div>

      {view && leader && <SectionDetail key={view.id} unitId={view.id} />}
      {view && !leader && <div className="mt-6"><UnitPulse key={view.id} unitId={view.id} /></div>}

      <Outcomes />
    </div>
  );
}
