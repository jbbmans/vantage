import { useId, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, GraduationCap, Hand, History, Inbox, Target, TrendingUp, Users } from 'lucide-react';
import { Badge, Button, EmptyState, PageHeader, Panel, Progress, Skeleton, type Tone } from '@/components/ui/primitives';
import { BarChart, FigureFrame, FigureTable, clientVisual } from '@/components/analytics';
import { AiAction, AiResult } from '@/components/AiPanel';
import { DateText, DueText } from '@/components/common';
import DateRangePicker from '@/components/DateRangePicker';
import { usePeriodParam } from '@/lib/usePeriodParam';
import { metricsPeriod } from '@/lib/periodParams';
import { CUSTOM_PERIOD, rangeLabel } from '../../shared/dateRange';
import { MetricTotalsGrid } from '@/components/MetricTotals';
import { QueryFailure } from '@/components/QueryFailure';
import { WorkRow } from '@/components/work';
import {
  keys, useAssignedWork, useCareer, useDrafts, useDutySummary, useIdentity, useMetricsReport, useMyRequests, usePrefs, useReadiness,
  useRecordFirstPage, useRecordSummary, useSavePrefs, useTrack, useUnreadNotices, useWorkload,
} from '@/lib/queries';
import * as api from '@/lib/api';
import { WAITING_LABEL, type Stage, type WaitingCategory } from '../../shared/caseModel';
import { DRAFT_KIND_LABELS } from '../../shared/draftKinds';
import { NOTICE_KINDS, isNoticeKind, type NoticeRow } from '../../shared/notifications';
import { REQUEST_KIND_LABELS } from '../../shared/requestKinds';
import type { RecordSummary } from '../../shared/api/record';
import { RECORD_COUNTED, RECORD_PAGE_MAX, type GoalListFilters, type TaskListFilters } from '../../shared/recordLists';
import type { RecordRows } from '../../shared/types';
import type { RequestSummary } from '../../shared/workflowMessages';
import { DEFAULT_PERIOD, rangeForPeriod, formatDate, formatNumber } from '../../shared/metrics';
import { todayActions } from '../../shared/health';
import { todayList, needsLede, waitingCount, type Need, type NeedStep, type NeedTier, type TodayList } from '../../shared/today';
import { goalPace } from '../../shared/metricEngine';
import { cn, timeAgo, todayIso } from '@/lib/utils';
import { useView } from '@/lib/view';
import { UnitPulse, TeamStrip, useUnitOverview } from '@/components/UnitOverview';
import GettingStarted from '@/components/GettingStarted';
import { CountUp } from '@/components/ui/motion';
import { recentVisits } from '@/lib/recent';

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
        <Button onClick={() => navigate('/work/queue')}><Inbox className="h-4 w-4" />Find work</Button>
      </PageHeader>

      {/* A leader's Today opens on their section's figures; what needs them comes straight after. */}
      {view && leader && <SectionFigures key={view.id} unitId={view.id} />}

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

/** How many of the list Today shows before Show all. */
const NEEDS_SHOWN = 8;
const TIER_HEADING: Record<NeedTier, string> = {
  overdue: 'Overdue',
  asked: 'Questions and reviews',
  soon: 'Due soon',
  holding: 'In your hands',
  upkeep: 'Started, not finished',
};

/** Own open tasks or goals past the page Today reads: how many there are, counted up to RECORD_COUNTED. */
interface Cut { tasks: { total: number; more: boolean } | null; goals: { total: number; more: boolean } | null }
const howManyHeld = (c: { total: number; more: boolean }) => (c.more ? `more than ${formatNumber(RECORD_COUNTED)}` : formatNumber(c.total));

/** Says that Today reads only the first page of the person's tasks or goals, and links to where they all are. */
function CutNote({ cut }: { cut: Cut }) {
  if (!cut.tasks && !cut.goals) return null;
  return (
    <div className="space-y-1 border-t border-line px-4 py-2 text-xs text-ink-3">
      {cut.tasks && <p>You hold {howManyHeld(cut.tasks)} open tasks. Today reads the {formatNumber(RECORD_PAGE_MAX)} due soonest. <Link to="/work/tasks" className="text-accent hover:underline">See them all on Tasks</Link></p>}
      {cut.goals && <p>You have {howManyHeld(cut.goals)} active goals. Today reads the {formatNumber(RECORD_PAGE_MAX)} ending soonest. <Link to="/goals" className="text-accent hover:underline">See them all on Goals</Link></p>}
    </div>
  );
}

/** Everything that needs the person, in one order (shared/today.ts), under a heading for each stretch of it. */
function NeedsYou({ list, loading, failed, capped, cut, onRetry }: { list: TodayList; loading: boolean; failed: boolean; capped: boolean; cut: Cut; onRetry: () => void }) {
  const [all, setAll] = useState(false);
  const listId = useId();
  const shown = all ? list.needs : list.needs.slice(0, NEEDS_SHOWN);
  const groups: Array<{ tier: NeedTier; needs: Need[] }> = [];
  for (const need of shown) {
    const last = groups[groups.length - 1];
    if (last && last.tier === need.tier) last.needs.push(need);
    else groups.push({ tier: need.tier, needs: [need] });
  }
  const more = list.needs.length - NEEDS_SHOWN;
  return (
    <section aria-labelledby="needs-you" data-tutorial="today-needs-you" className="card min-w-0 scroll-mt-24">
      <header className="panel-head flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-3.5">
        <div className="min-w-0 flex-1 basis-32">
          <div className="flex items-baseline gap-2">
            <h2 id="needs-you" className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink">Needs you</h2>
            {!loading && list.needs.length > 0 && <span className="fig text-xs text-ink-3">{formatNumber(list.needs.length)}{capped ? ' or more' : ''}</span>}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">In the order to take it: what is overdue, what you are asked, what is due soon, what you hold, then what you started.</p>
        </div>
      </header>
      <div className="card-body" id={listId}>
        {failed && <NeedsFailed onRetry={onRetry} />}
        {loading ? <Skeleton className="m-4 h-24" /> : list.needs.length === 0 ? failed ? null : (
          <p className="px-4 py-3 text-sm text-ink-2">Nothing needs you right now. When work comes to you, someone asks you something, or something you hold falls due, it is listed here first.</p>
        ) : groups.map((g, i) => (
          <div key={`${g.tier}-${i}`} className="border-line [&:not(:last-child)]:border-b">
            <SubHead>{TIER_HEADING[g.tier]}</SubHead>
            <ol className="divide-y divide-line">{g.needs.map((n) => <NeedItem key={n.key} need={n} />)}</ol>
          </div>
        ))}
        {!loading && more > 0 && (
          <div className="border-t border-line px-4 py-2">
            <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} aria-controls={listId} className="tap inline-flex items-center text-xs font-medium text-accent hover:underline">
              {all ? 'Show fewer' : `Show all ${formatNumber(list.needs.length)}`}
            </button>
          </div>
        )}
        {!loading && <CutNote cut={cut} />}
      </div>
    </section>
  );
}

const REMINDER_BADGE: Record<string, string> = { 'goals-due': 'Goals', 'fitrep-period': 'FITREP', readiness: 'Readiness' };
const HIGH = new Set(['high', 'critical']);

function NeedItem({ need }: { need: Need }) {
  const overdue = need.tier === 'overdue';
  switch (need.kind) {
    case 'work':
      return <WorkRow item={need.item} />;
    case 'task': {
      const t = need.task;
      return (
        <NeedRow to={`/records/tasks/${t.id}`} badge="Task" tone={HIGH.has(String(t.priority)) ? 'warn' : 'neutral'} overdue={overdue} title={t.title} detail={t.notes}
          meta={t.due_date && <span className={cn(overdue && 'text-bad')}><DueText value={t.due_date} /></span>} />
      );
    }
    case 'step': {
      const s = need.step;
      return (
        <NeedRow to="/career" badge="Career step" overdue={overdue} title={s.title}
          meta={s.due_date && <span className={cn(overdue && 'text-bad')}><DueText value={s.due_date} prefix="By " /></span>} />
      );
    }
    case 'request': {
      const r = need.request;
      return <NeedRow to={r.url} badge={REQUEST_KIND_LABELS[r.kind]} tone={r.kind === 'review_request' ? 'info' : 'neutral'} title={r.label} detail={`Asked by ${r.author_name}`} meta={timeAgo(r.created_at)} />;
    }
    case 'withdraw': {
      const r = need.request;
      return (
        <NeedRow to={r.url} badge={REQUEST_KIND_LABELS[r.kind]} title={r.label}
          detail={`You asked ${r.addressee_name}, who can no longer answer it. You can withdraw it on the record.`} meta={timeAgo(r.created_at)} />
      );
    }
    case 'duty':
      return <NeedRow to="/record/duty?status=returned" badge="Duty" tone="warn" title={`${formatNumber(need.count)} returned to you to correct`} detail="A reviewer sent it back. Correct it and it goes for review again." />;
    case 'draft': {
      const d = need.draft;
      return (
        <NeedRow to={d.source === 'form' && !d.can_submit ? `/record/drafts?read=${encodeURIComponent(d.id)}` : d.href} badge="Draft" title={d.title}
          detail={`${DRAFT_KIND_LABELS[d.kind].one}${d.about ? ` · for ${d.about}` : ''}`} meta={`saved ${timeAgo(d.updated_at)}`} />
      );
    }
    case 'reminder': {
      const a = need.action;
      return <NeedRow to={a.to} badge={REMINDER_BADGE[a.key] ?? 'Reminder'} title={`${a.count === null ? '' : `${formatNumber(a.count)} `}${a.label}`} detail={a.detail} />;
    }
  }
}

function NeedRow({ to, badge, tone = 'neutral', overdue = false, title, detail, meta }: {
  to: string; badge: string; tone?: Tone; overdue?: boolean; title: string; detail?: string | null; meta?: React.ReactNode;
}) {
  return (
    <li>
      <Link to={to} className="flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-surface-2 sm:flex-row sm:items-start sm:gap-3">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <Badge tone={tone} className="shrink-0">{badge}</Badge>
            {overdue && <Badge tone="bad" className="shrink-0">Overdue</Badge>}
            <span className="line-clamp-2 min-w-0 text-sm font-medium text-ink sm:line-clamp-1" title={title}>{title}</span>
          </span>
          {detail && <span className="mt-0.5 line-clamp-2 break-words text-xs text-ink-3">{detail}</span>}
        </span>
        {meta && <span className="shrink-0 text-xs text-ink-3">{meta}</span>}
      </Link>
    </li>
  );
}

/** Work nobody holds yet. Someone who holds nothing is told where to start; someone who does sees it only when there is some. */
function AvailableWork({ holding }: { holding: boolean }) {
  const list = useQuery({ queryKey: ['work-items', { claimed: 'nobody', state: 'open', limit: 5 }], queryFn: () => api.listWorkItems({ claimed: 'nobody', state: 'open', sort: 'due_date', limit: 5 }), staleTime: 15_000 });
  const rows = list.data?.items || [];
  if (holding && !rows.length) return null;
  return (
    <Panel title="Open to claim" subtitle="Unassigned work in your units, soonest due first" padded={false}
      action={<Link to="/work/queue?claimed=nobody" className="text-xs text-accent hover:underline">All open work</Link>}>
      {!holding && rows.length > 0 && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">You are not holding anything. Claiming one of these puts it on your list at once.</p>}
      {list.isPending ? <Skeleton className="m-4 h-16" /> : rows.length ? (
        <ul className="divide-y divide-line">{rows.map((r) => <WorkRow key={r.id} item={{ ...r, stage: r.stage as Stage }} trailing={<span className="flex items-center gap-1 text-accent"><Hand className="h-3 w-3" aria-hidden />Open to claim</span>} />)}</ul>
      ) : <EmptyState title="Nothing waiting to be claimed" description="When a leader brings in a tasker, its items appear here." />}
    </Panel>
  );
}

/** Where this person left off, on this device: the last few entries, cases and Marines they opened. */
function PickUp() {
  const { data: identity } = useIdentity();
  const items = recentVisits(identity?.user.id).slice(0, 4);
  if (!items.length) return null;
  return (
    <Panel title="Pick up where you left off" padded={false}>
      <ul className="stagger divide-y divide-line">
        {items.map((r, i) => (
          <li key={r.to} style={{ '--i': i } as React.CSSProperties}>
            <Link to={r.to} className="group flex items-center gap-2.5 px-4 py-2.5 text-sm transition-colors hover:bg-surface-2">
              <History className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink">{r.title}</span>
              <span className="shrink-0 text-2xs text-ink-3">{r.kind === 'case' ? 'case' : r.kind === 'marine' ? 'Marine' : 'entry'}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The server lists at most this many requests each way, so a list this long may have more than it shows. */
const REQUESTS_LISTED = 100;
/** How many requests Today shows in a list; the rest are on the notifications page. */
const REQUESTS_SHOWN = 5;
const howMany = (n: number) => (n >= REQUESTS_LISTED ? `${REQUESTS_LISTED} or more` : String(n));

function SubHead({ id, children }: { id?: string; children: React.ReactNode }) {
  return <h3 id={id} className="px-4 pb-1 pt-3 text-2xs font-semibold uppercase tracking-[0.12em] text-ink-3">{children}</h3>;
}

/** The questions and review requests the person asked that can still be answered: they wait on someone else. */
function RequestGroup({ title, rows }: { title: string; rows: RequestSummary[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-line [&:not(:last-child)]:border-b">
      <div className="flex items-baseline gap-2 pr-4">
        <SubHead id={id}>{title}</SubHead>
        <span className="fig text-2xs text-ink-3">{howMany(rows.length)} open</span>
        {rows.length > REQUESTS_SHOWN && (
          <Link to="/notifications?tab=asked" className="tap ml-auto inline-flex items-center text-xs text-accent hover:underline">All {howMany(rows.length)} you asked</Link>
        )}
      </div>
      <ul className="divide-y divide-line">
        {rows.slice(0, REQUESTS_SHOWN).map((r) => (
          <li key={r.id}>
            <Link to={r.url} className="flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-surface-2 sm:flex-row sm:items-start sm:gap-3">
              <span className="min-w-0 flex-1">
                <span className="flex items-start gap-2">
                  <Badge tone={r.kind === 'review_request' ? 'info' : 'neutral'} className="shrink-0">{REQUEST_KIND_LABELS[r.kind]}</Badge>
                  <span className="line-clamp-2 text-sm font-medium text-ink sm:line-clamp-1" title={r.label}>{r.label}</span>
                </span>
                <span className="mt-0.5 block text-xs text-ink-3">You asked {r.addressee_name}</span>
              </span>
              <span className="shrink-0 text-xs text-ink-3">{timeAgo(r.created_at)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NeedsFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 border-b border-line px-4 py-3 text-sm text-ink-2 [&:last-child]:border-b-0">
      Part of what needs you could not load, so this list may be missing something.
      <button type="button" onClick={onRetry} className="tap inline-flex items-center text-sm font-medium text-accent hover:underline">Try again</button>
    </p>
  );
}

/** What a notice that stands for several events adds ("3 new comments"), unless its title already says so. */
function noticeCount(n: NoticeRow): string | null {
  if (!n.count || n.count < 2 || !isNoticeKind(n.kind)) return null;
  const spec = NOTICE_KINDS[n.kind];
  if (!('many' in spec)) return null;
  const text = `${n.count} ${spec.many}`;
  return n.title === text ? null : text;
}

/** Where a notice opens: its own link when it is one of ours, otherwise the notifications page, where it is listed. */
const noticeHref = (n: NoticeRow) => (n.action_url && n.action_url.startsWith('/') && !n.action_url.startsWith('//') ? n.action_url : '/notifications');

function Changes() {
  // Its own unread ones: the bell's newest notices may all be read while older unread ones wait.
  const notices = useUnreadNotices(4);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const rows = notices.data?.rows ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: keys.notifications });
  // Following a notice marks it read first, then goes there. A click that opens a new tab leaves this page as it is.
  const follow = async (e: React.MouseEvent<HTMLAnchorElement>, n: NoticeRow, to: string) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) { api.markRead(n.id).then(refresh, () => undefined); return; }
    e.preventDefault();
    await api.markRead(n.id).catch(() => undefined);
    refresh();
    navigate(to);
  };
  return (
    <Panel title="Since you last looked" padded={false}
      action={<Link to="/notifications" className="tap inline-flex items-center text-xs text-accent hover:underline">See all<span className="sr-only"> notifications</span></Link>}>
      {notices.isPending ? <Skeleton className="m-4 h-16" />
        : !notices.data && notices.isError ? (
          <p className="flex flex-wrap items-center gap-x-2 px-4 py-3 text-sm text-ink-2">
            Your notifications could not load.
            <button type="button" onClick={() => notices.refetch()} className="tap inline-flex items-center text-sm font-medium text-accent hover:underline">Try again</button>
          </p>
        )
        : rows.length === 0 ? <p className="px-4 py-3 text-sm text-ink-3">Nothing new.</p> : (
          <ul className="divide-y divide-line">
            {rows.map((n) => {
              const to = noticeHref(n);
              const count = noticeCount(n);
              return (
                <li key={n.id}>
                  <Link to={to} onClick={(e) => follow(e, n, to)} className="block px-4 py-2.5 transition-colors hover:bg-surface-2">
                    <span className="block text-sm text-ink">{n.title}</span>
                    {n.label && <span className="block truncate text-sm text-ink-2">{n.label}</span>}
                    {n.message && <span className="block text-xs leading-snug text-ink-2">{n.message}</span>}
                    <span className="block text-xs text-ink-3">
                      {count && `${count} · `}
                      {n.org_name && <><span className="sr-only">Unit Instance: </span>{n.org_name} · </>}
                      <time dateTime={n.created_at}>{timeAgo(n.created_at)}</time>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
    </Panel>
  );
}

/** The person's own figures and where their goals stand. Reminders with a date are in Needs you, so they are not here too. */
type Goals = Array<RecordRows['goals']>;

function PersonalPanel({ summary, goals, nextStep, stepListed }: { summary: RecordSummary | undefined; goals: Goals; nextStep: NeedStep | null; stepListed: boolean }) {
  const active = goals.filter((g) => g.status === 'active').slice(0, 2);
  const step = stepListed ? null : nextStep;
  return (
    // The ledger line opens the record, so the panel needs no second link to it.
    <Panel title="Your record and development">
      {summary && (
        // A ledger line across the panel's head, not a box in the box: three figures between hairline rules.
        <Link to="/record" className="-mx-5 -mt-5 mb-4 grid grid-cols-3 divide-x divide-line border-b border-line text-center transition-colors hover:bg-surface-2">
          <span className="px-2 py-3"><span className="fig block text-xl font-semibold text-ink">{summary.contributions.documents_researched}</span><span className="text-2xs text-ink-3">documents researched</span></span>
          <span className="px-2 py-3"><span className="fig block text-xl font-semibold text-ink">{summary.contributions.verified_outcomes}</span><span className="text-2xs text-ink-3">verified</span></span>
          <span className="px-2 py-3"><span className="fig block text-xl font-semibold text-ink">{summary.personal.activities}</span><span className="text-2xs text-ink-3">own entries</span></span>
        </Link>
      )}
      <ul className="space-y-3 text-sm">
        {active.map((g) => {
          const pct = g.progress?.percent ?? (g.target_value ? Math.min(100, (Number(g.current_value) / Number(g.target_value)) * 100) : 0);
          const pace = goalPace(g, { percent: pct, met: g.progress?.met ?? pct >= 100 });
          return (
            <li key={g.id}>
              <Link to="/goals" className="flex items-baseline justify-between gap-2 hover:underline"><span className="flex items-center gap-1.5 truncate text-ink"><Target className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />{g.title}</span><span className="fig shrink-0 text-xs text-ink-3">{pace?.pace === 'behind' && <span className="font-medium text-warn">Behind pace · </span>}{formatNumber(Number(g.current_value))}{g.target_value ? ` / ${formatNumber(Number(g.target_value))}` : ''}</span></Link>
              <div className="relative mt-1">
                <Progress value={pct} tone={pct >= 100 ? 'good' : pace?.pace === 'behind' ? 'warn' : 'accent'} label={`${g.title} progress`} />
                {pace && <span className="absolute -top-[3px] h-3 w-0.5 -translate-x-1/2 rounded-full bg-ink-3/70" style={{ left: `${pace.expected}%` }} aria-hidden />}
              </div>
            </li>
          );
        })}
        {step && (
          <li>
            <Link to="/career" className="flex items-start gap-1.5 text-ink hover:underline"><GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden /><span>Next career step: {step.title}{step.due_date ? <span className="text-ink-3"> · by <DateText value={step.due_date} /></span> : null}</span></Link>
          </li>
        )}
        {!active.length && !nextStep && <li className="text-ink-3">Set a goal or a career step and it shows here.</li>}
      </ul>
    </Panel>
  );
}

/** The figures a leader opens Today on: what their section holds, by state and by procedure, and its teams. */
function SectionFigures({ unitId }: { unitId: string }) {
  const w = useWorkload(unitId);
  if (w.isPending) return <Skeleton className="mb-6 h-40" />;
  if (w.isError || !w.data) return null;
  const s = w.data.section;
  const unitLabel: string = w.data.unit_name || 'Your section';
  const teams: number = w.data.rolls_up || 0;
  const waitingBits = Object.entries(s.by_waiting as Record<string, { count: number; oldest_hours: number }>);
  return (
    <section aria-labelledby="section-heading" className="mb-6">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="section-heading" className="flex items-center gap-2 text-md font-semibold text-ink">{teams ? <Building2 className="h-4 w-4 text-accent" aria-hidden /> : <Users className="h-4 w-4 text-accent" aria-hidden />}{unitLabel}{teams ? <span className="text-sm font-normal text-ink-3">· whole command, {teams} {teams === 1 ? 'team' : 'teams'}</span> : null}</h2>
        <Link to="/team/workload" className="text-xs text-accent hover:underline">Full workload</Link>
      </div>
      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Unassigned" value={s.unassigned} hint="open to claim or assign" to="/work?claimed=nobody" tone={s.unassigned ? 'accent' : undefined} />
        <Tile label="Overdue" value={s.overdue} hint="past due and still open" to="/team/workload" tone={s.overdue ? 'bad' : undefined} />
        <Tile label="Blocked" value={s.blocked} hint="something is in the way" to="/team/workload" tone={s.blocked ? 'warn' : undefined} />
        <Tile label="Waiting" value={s.waiting} hint={waitingBits.map(([k, v]) => `${v.count} ${WAITING_LABEL[k as WaitingCategory]?.toLowerCase() || k}`).join(', ') || 'on approvals or posting'} to="/team/workload" />
      </div>
      {Array.isArray(s.by_procedure) && s.by_procedure.some((p) => p.key !== 'none') && <ProcedureLedger rows={s.by_procedure} />}
      {teams > 0 && <CommandTeams unitId={unitId} />}
    </section>
  );
}

/** Below a leader's own list: the section's stuck work and who holds what. The same workload read as the figures. */
function SectionDetail({ unitId }: { unitId: string }) {
  const w = useWorkload(unitId);
  if (w.isPending || w.isError || !w.data) return null;
  // The same figure as a chart and as a table, so it can be read either way and prints with its numbers.
  const holders = clientVisual({
    id: 'holders', kind: 'bars', format: 'number', noun: 'item', question: 'Who holds what',
    buckets: (w.data.members_visible ? w.data.members : []).filter((m) => m.assigned || m.documents_researched).map((m) => ({
      key: m.id, label: `${m.rank_abbr ? `${m.rank_abbr} ` : ''}${m.name}`, values: [m.assigned], counts: [m.assigned],
      hint: `${m.assigned} held · ${m.documents_researched} documents researched${m.waiting ? `, ${m.waiting} waiting` : ''}${m.blocked ? `, ${m.blocked} blocked` : ''}`,
    })),
  });
  return (
    <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Needs a decision" subtitle="Blocked, overdue, or waiting on verification in your section" padded={false}>
        {w.data.attention.length === 0 ? <p className="px-4 py-3 text-sm text-ink-3">Nothing is stuck.</p> : (
          <ul className="divide-y divide-line">{w.data.attention.slice(0, 5).map((item) => <WorkRow key={item.id} item={item} />)}</ul>
        )}
      </Panel>
      <FigureFrame
        question="Who holds what"
        summary={`Open work held now, with documents researched since ${formatDate(w.data.window.from)}`}
        note="Counts show what was recorded. They do not measure effort or quality, and zero recorded is not zero work."
        chart={<BarChart visual={holders} />}
        table={<FigureTable visual={holders} first="Marine" />}
        empty={!w.data.members_visible ? <p className="text-sm text-ink-3">Your role shows section totals only.</p>
          : !holders.buckets.length ? <p className="text-sm text-ink-3">Nobody holds open work, and nothing has been researched in this window.</p>
          : undefined}
      />
    </div>
  );
}

function CommandTeams({ unitId }: { unitId: string }) {
  const { data } = useUnitOverview(unitId);
  if (!data?.teams.length) return null;
  return <div className="mt-4"><TeamStrip data={data} /></div>;
}

function ProcedureLedger({ rows }: { rows: Array<{ key: string; short: string; title: string; open: number; unassigned: number; blocked: number; overdue: number }> }) {
  return (
    <div className="card mt-4 overflow-hidden p-0">
      <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h3 className="text-sm font-semibold text-ink">Open work by procedure</h3>
        <Link to="/reference?tab=conditions" className="text-xs text-accent hover:underline">What each condition means</Link>
      </div>
      <ul className="-mb-px -mr-px grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] [&>li]:border-b [&>li]:border-r [&>li]:border-line">
        {rows.map((r) => (
          <li key={r.key}>
            <Link to={`/work?procedure=${encodeURIComponent(r.key)}`} title={r.title} className="group block h-full px-4 py-3 transition-colors hover:bg-surface-2">
              <span className="block truncate text-xs font-semibold uppercase tracking-wider text-ink-3 group-hover:text-accent">{r.short}</span>
              <span className="stat-value mt-1 block text-[26px]"><CountUp value={r.open} /></span>
              <span className="mt-0.5 block text-2xs leading-snug text-ink-3">
                {[r.unassigned && `${r.unassigned} unclaimed`, r.blocked && `${r.blocked} blocked`, r.overdue && `${r.overdue} overdue`].filter(Boolean).join(' · ') || 'all in hand'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tile({ label, value, hint, to, tone }: { label: string; value: number; hint: string; to: string; tone?: 'accent' | 'bad' | 'warn' }) {
  return (
    <Link to={to} className="card card-hover stat block p-4">
      <p className="stat-label">{label}</p>
      <p className={cn('stat-value mt-2', tone === 'accent' && 'text-accent', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}><CountUp value={value} /></p>
      <p className="mt-1 truncate text-xs text-ink-3">{hint}</p>
    </Link>
  );
}

function Outcomes() {
  const prefs = usePrefs();
  const savePrefs = useSavePrefs();
  const [review, setReview] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  const { data: identity } = useIdentity();
  // A preset is kept in preferences, so Today opens on it; custom dates are kept only in the address (ADR-0038).
  const range = usePeriodParam(prefs.dashboardPeriod || DEFAULT_PERIOD, { presetsInUrl: false });
  const { period, from, to, custom } = range;
  const label = useMemo(() => {
    if (custom) return rangeLabel(from, to);
    const named = rangeForPeriod(period).label;
    return /^FY/.test(named) ? named : named.toLowerCase();
  }, [period, from, to, custom]);
  const params = useMemo(() => ({ ...metricsPeriod({ period, from, to, custom }), scope: 'me' }), [period, from, to, custom]);
  const report = useMetricsReport(params);
  return (
    <section aria-labelledby="outcomes-heading" className="mt-8">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="outcomes-heading" className="flex items-center gap-2 text-md font-semibold text-ink"><TrendingUp className="h-4 w-4 text-accent" aria-hidden />Outcomes you logged, {label}</h2>
        <div className="flex flex-wrap items-start gap-2">
          <DateRangePicker value={range} ignored={range.ignored} className="w-44" onChange={(next) => { range.set(next); if (next.period !== CUSTOM_PERIOD) savePrefs.mutate({ dashboardPeriod: next.period }); }} />
        </div>
      </div>
      {report.isPending ? <Skeleton className="h-28" /> : report.isError ? (
        <QueryFailure error={report.error} onRetry={() => report.refetch()} what="Your outcomes" />
      ) : (
        <MetricTotalsGrid
          headline={report.data.headline}
          tracked={report.data.tracked}
          prior={report.data.priorHeadline}
          params={params}
          emptyTitle="No measured outcome in this period"
          emptyDescription="Log activity takes what you did, written the way you would say it, and pulls out the date, the quantity, the value and the evaluation area."
        />
      )}
      {identity?.instance.aiEnabled && (
        <Panel className="mt-4" title="Where do I stand?" subtitle="Reads your own entries, goals and open tasks; nobody else’s"
          action={<AiAction workflow="personal_review" surface="dashboard" input={{ days: 90 }} label="Review my record" onResult={(output, meta) => setReview({ output, meta })} />}>
          {review ? <AiResult output={review.output} meta={review.meta} /> : <p className="flex items-center gap-2 text-sm text-ink-3"><CheckCircle2 className="h-4 w-4" />A read of the last 90 days. A draft, never a rating.</p>}
        </Panel>
      )}
    </section>
  );
}
