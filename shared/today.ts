import type { AssignedItem } from './caseView.ts';
import type { DraftItem } from './drafts.ts';
import type { TodayAction } from './health.ts';
import type { RequestSummary } from './workflowMessages.ts';

/**
 * Today's one list (ADR-0055): everything that needs the person, in one order, built from what Today already reads.
 * Nothing here reads a record; it orders what the person's own lists returned. The order is:
 *
 *   1. overdue: work in their hands, their tasks and their career steps past due, the oldest due first;
 *   2. asked: questions and review requests they can answer (oldest first), duty returned to them, and requests of
 *      theirs nobody can answer any more, which only they can withdraw;
 *   3. soon: the same kinds due within SOON_DAYS, soonest first, then goals closing and the FITREP period ending;
 *   4. holding: the rest of the work in their hands (a step that needs attention first, then by due date), then their
 *      tasks (high and critical first);
 *   5. upkeep: drafts they started and have not finished (newest first), then readiness fields left empty.
 *
 * What waits on someone else (a request they asked that can still be answered, work waiting or blocked, work at
 * verification with a review they asked for, and their own tasks marked waiting) is kept apart: none of it needs them
 * until it moves.
 */

export type NeedTier = 'overdue' | 'asked' | 'soon' | 'holding' | 'upkeep';
export const NEED_TIERS: readonly NeedTier[] = ['overdue', 'asked', 'soon', 'holding', 'upkeep'];
/** Due within this many days, counting today, is soon. */
export const SOON_DAYS = 14;

export interface NeedTask { id: string; title: string; notes?: string | null; status: string; priority?: string | null; due_date: string | null; user_id?: string | null; assignee_id?: string | null }
export interface NeedStep { id: string; title: string; status: string; due_date: string | null }

interface Base { key: string; tier: NeedTier }
export type Need = Base & (
  | { kind: 'request'; request: RequestSummary }
  | { kind: 'withdraw'; request: RequestSummary }
  | { kind: 'work'; item: AssignedItem }
  | { kind: 'task'; task: NeedTask }
  | { kind: 'step'; step: NeedStep }
  | { kind: 'draft'; draft: DraftItem }
  | { kind: 'duty'; count: number }
  | { kind: 'reminder'; action: TodayAction }
);

export interface TodayInput {
  /** The person's own calendar day, yyyy-MM-dd. */
  today: string;
  me: string | null | undefined;
  requests?: { asked_of_you: RequestSummary[]; you_asked: RequestSummary[] } | null;
  assigned?: AssignedItem[] | null;
  tasks?: NeedTask[] | null;
  steps?: NeedStep[] | null;
  drafts?: DraftItem[] | null;
  /** Duty of theirs a reviewer returned for correction. */
  dutyReturned?: number | null;
  /** From todayActions, given only the person's own goals. */
  actions?: TodayAction[] | null;
}

export interface TodayList {
  needs: Need[];
  /** What waits on someone else: their open requests still answerable, work waiting, blocked or out for review, and their own tasks marked waiting. */
  waiting: { requests: RequestSummary[]; work: AssignedItem[]; tasks: NeedTask[] };
  /** How many needs are past due. */
  overdue: number;
}

const DAY = 86_400_000;
/** Whole days from one yyyy-MM-dd to another; null when either is not a date. */
export function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? null : Math.round((b - a) / DAY);
}

/** Where a dated thing falls: past due, due soon, or neither. */
function dueTier(due: string | null | undefined, today: string): 'overdue' | 'soon' | null {
  if (!due) return null;
  const d = daysBetween(today, due);
  if (d === null) return null;
  return d < 0 ? 'overdue' : d <= SOON_DAYS ? 'soon' : null;
}

const KIND_ORDER: Record<Need['kind'], number> = { work: 0, task: 1, step: 2, request: 3, duty: 4, withdraw: 5, reminder: 6, draft: 7 };
const HIGH = new Set(['high', 'critical']);
const byText = (a: string, b: string) => a.localeCompare(b);
/** A need's due date, when it has one. */
export function needDue(n: Need): string | null {
  return n.kind === 'work' ? n.item.due_date : n.kind === 'task' ? n.task.due_date : n.kind === 'step' ? n.step.due_date : null;
}
const titleOf = (n: Need): string => {
  switch (n.kind) {
    case 'work': return n.item.title;
    case 'task': return n.task.title;
    case 'step': return n.step.title;
    case 'request': case 'withdraw': return n.request.label;
    case 'draft': return n.draft.title;
    case 'reminder': return n.action.label;
    case 'duty': return 'duty';
  }
};
/** Dated first, the earliest due first; then by kind, then by title. */
const byDue = (a: Need, b: Need) => {
  const da = needDue(a), db = needDue(b);
  if (da !== db) return da === null ? 1 : db === null ? -1 : da < db ? -1 : 1;
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byText(titleOf(a), titleOf(b));
};

/** Whether a case at verification is out with a reviewer the person asked, so it waits on them rather than on the holder. */
const outForReview = (item: AssignedItem, asked: RequestSummary[]) => item.stage === 'verification_required'
  && asked.some((r) => r.state === 'open' && r.kind === 'review_request' && r.record_table === 'work_items' && r.record_id === item.id);

export function todayList(input: TodayInput): TodayList {
  const { today, me } = input;
  const askedOfYou = (input.requests?.asked_of_you || []).filter((r) => r.state === 'open');
  const youAsked = (input.requests?.you_asked || []).filter((r) => r.state === 'open');
  const assigned = input.assigned || [];
  const waitingWork = assigned.filter((a) => a.stage === 'waiting' || a.stage === 'blocked' || outForReview(a, youAsked));
  const holding = assigned.filter((a) => !waitingWork.includes(a));
  const ownTasks = (input.tasks || []).filter((t) => me && (t.assignee_id || t.user_id) === me && t.status !== 'completed');
  const tasks = ownTasks.filter((t) => t.status !== 'waiting');
  // A task its owner marked waiting waits on someone else, the earliest due first.
  const waitingTasks = ownTasks.filter((t) => t.status === 'waiting')
    .sort((a, b) => (a.due_date === b.due_date ? byText(a.title, b.title) : !a.due_date ? 1 : !b.due_date ? -1 : a.due_date < b.due_date ? -1 : 1));
  const steps = (input.steps || []).filter((s) => s.status === 'in_progress' || s.status === 'planned');

  const dated: Need[] = [];
  const later: { work: Need[]; tasks: Need[] } = { work: [], tasks: [] };
  for (const item of holding) {
    const tier = dueTier(item.due_date, today);
    const need: Need = { key: `work:${item.id}`, tier: tier ?? 'holding', kind: 'work', item };
    (tier ? dated : later.work).push(need);
  }
  for (const task of tasks) {
    const tier = dueTier(task.due_date, today);
    const need: Need = { key: `task:${task.id}`, tier: tier ?? 'holding', kind: 'task', task };
    (tier ? dated : later.tasks).push(need);
  }
  // A career step is a plan, not a duty: it needs the person only once its date is near or gone.
  for (const step of steps) {
    const tier = dueTier(step.due_date, today);
    if (tier) dated.push({ key: `step:${step.id}`, tier, kind: 'step', step });
  }

  const overdue = dated.filter((n) => n.tier === 'overdue').sort(byDue);
  const soon = dated.filter((n) => n.tier === 'soon').sort(byDue);
  const oldestFirst = (a: RequestSummary, b: RequestSummary) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : byText(a.id, b.id));
  const asked: Need[] = [
    ...askedOfYou.filter((r) => r.can_answer).sort(oldestFirst).map((request): Need => ({ key: `request:${request.id}`, tier: 'asked', kind: 'request', request })),
    ...(input.dutyReturned ? [{ key: 'duty:returned', tier: 'asked', kind: 'duty', count: input.dutyReturned } as Need] : []),
    ...youAsked.filter((r) => !r.can_answer).sort(oldestFirst).map((request): Need => ({ key: `withdraw:${request.id}`, tier: 'asked', kind: 'withdraw', request })),
  ];
  const actions = input.actions || [];
  const reminders = (keys: string[], tier: NeedTier): Need[] => actions.filter((a) => keys.includes(a.key)).map((action) => ({ key: `reminder:${action.key}`, tier, kind: 'reminder', action }));
  const attention = (n: Need) => (n.kind === 'work' && n.item.next_step?.status === 'attention' ? 0 : 1);
  const claimedAt = (n: Need) => (n.kind === 'work' ? n.item.claimed_at || '' : '');
  const heldWork = later.work.sort((a, b) => attention(a) - attention(b) || byDue(a, b) || byText(claimedAt(a), claimedAt(b)));
  const priority = (n: Need) => (n.kind === 'task' && HIGH.has(String(n.task.priority)) ? 0 : 1);
  const heldTasks = later.tasks.sort((a, b) => priority(a) - priority(b) || byDue(a, b));
  const drafts = (input.drafts || []).filter((d) => d.waiting)
    .sort((a, b) => (a.updated_at > b.updated_at ? -1 : a.updated_at < b.updated_at ? 1 : byText(a.key, b.key)))
    .map((draft): Need => ({ key: `draft:${draft.key}`, tier: 'upkeep', kind: 'draft', draft }));

  const needs = [
    ...overdue,
    ...asked,
    ...soon,
    ...reminders(['goals-due', 'fitrep-period'], 'soon'),
    ...heldWork,
    ...heldTasks,
    ...drafts,
    ...reminders(['readiness'], 'upkeep'),
  ];
  return { needs, waiting: { requests: youAsked.filter((r) => r.can_answer), work: waitingWork, tasks: waitingTasks }, overdue: overdue.length };
}

/**
 * "3 things need you, 1 of them overdue." for the masthead; the count is what the list holds. `capped` says the list may
 * hold fewer than there are (a request list came back at its length), `overdueCapped` says the same of what is overdue,
 * and `waitingCapped` the same of what waits.
 */
export function needsLede(list: TodayList, { capped = false, overdueCapped = false, waitingCapped = false }: { capped?: boolean; overdueCapped?: boolean; waitingCapped?: boolean } = {}): string {
  const n = list.needs.length;
  const waiting = waitingCount(list);
  const first = n
    ? `${capped ? `${n} or more` : n} ${n === 1 && !capped ? 'thing needs' : 'things need'} you${list.overdue ? `, ${list.overdue}${overdueCapped ? ' or more' : ''} of them overdue` : ''}.`
    : 'Nothing needs you right now.';
  if (!waiting) return first;
  return waitingCapped ? `${first} ${waiting} or more are waiting on someone else.` : `${first} ${waiting} ${waiting === 1 ? 'is' : 'are'} waiting on someone else.`;
}

/** How many things wait on someone else. */
export const waitingCount = (list: TodayList) => list.waiting.requests.length + list.waiting.work.length + list.waiting.tasks.length;
