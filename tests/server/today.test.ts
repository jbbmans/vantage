import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayList, needsLede, daysBetween, SOON_DAYS, NEED_TIERS, type NeedTask, type NeedStep } from '../../shared/today.ts';
import type { AssignedItem } from '../../shared/caseView.ts';
import type { DraftItem } from '../../shared/drafts.ts';
import type { RequestSummary } from '../../shared/workflowMessages.ts';
import type { TodayAction } from '../../shared/health.ts';

// Today's one list (ADR-0055). The tests pin the order a person reads it in, and what is kept out of it.
const TODAY = '2026-11-30';
const ME = 'u-me';

function work(id: string, over: Partial<AssignedItem> = {}): AssignedItem {
  return {
    id, title: `Case ${id}`, reference: null, natural_key: id, due_date: null, stage: 'in_progress' as AssignedItem['stage'], state: 'open',
    waiting_category: null, waiting_since: null, blocked_reason: null, claimed_at: '2026-11-01T00:00:00Z', unit_id: 'unit', project_id: null,
    project_name: null, amount: null, amount_type: null, procedure_key: null, procedure_short: null, next_step: null, version: 1, ...over,
  };
}
const task = (id: string, over: Partial<NeedTask> = {}): NeedTask => ({ id, title: `Task ${id}`, status: 'open', priority: 'medium', due_date: null, user_id: ME, assignee_id: null, ...over });
const step = (id: string, over: Partial<NeedStep> = {}): NeedStep => ({ id, title: `Step ${id}`, status: 'planned', due_date: null, ...over });
function request(id: string, over: Partial<RequestSummary> = {}): RequestSummary {
  return {
    id, kind: 'clarification_request', state: 'open', body: 'Which line?', record_table: 'activities', record_id: `rec-${id}`, label: `Request ${id}`,
    url: `/record/activities/rec-${id}`, author_name: 'LCpl Asker', addressee_name: 'Sgt Answer', can_answer: true, created_at: '2026-11-20T10:00:00Z',
    closed_at: null, ...over,
  };
}
function draft(key: string, over: Partial<DraftItem> = {}): DraftItem {
  return {
    key, id: key, source: 'form' as DraftItem['source'], kind: 'counseling' as DraftItem['kind'], title: `Draft ${key}`, about: null, subject_id: null,
    place: 'Counselings', href: '/career/counselings', readers: 'Only you', updated_at: '2026-11-29T10:00:00Z', kept_until: null, can_submit: true,
    blocked: null, discardable: true, waiting: true, ...over,
  };
}
const action = (key: string): TodayAction => ({ key, count: 2, label: key, detail: '', to: '/' });
const keysOf = (list: ReturnType<typeof todayList>) => list.needs.map((n) => n.key);

test('one list, in one order: overdue, then questions and reviews, then due soon, then what is held, then what was started', () => {
  const list = todayList({
    today: TODAY, me: ME,
    requests: { asked_of_you: [request('q1')], you_asked: [] },
    assigned: [work('held'), work('late', { due_date: '2026-11-25' }), work('soon', { due_date: '2026-12-05' })],
    tasks: [task('t-late', { due_date: '2026-11-29' }), task('t-held')],
    steps: [step('s-soon', { due_date: '2026-12-10' })],
    drafts: [draft('d1')],
    dutyReturned: 1,
    actions: [action('readiness'), action('goals-due')],
  });
  assert.deepEqual(keysOf(list), [
    'work:late', 'task:t-late',
    'request:q1', 'duty:returned',
    'work:soon', 'step:s-soon', 'reminder:goals-due',
    'work:held', 'task:t-held',
    'draft:d1', 'reminder:readiness',
  ]);
  assert.equal(list.overdue, 2);
  // The tiers come in the declared order and never interleave.
  const tiers = list.needs.map((n) => NEED_TIERS.indexOf(n.tier));
  assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));
});

test('overdue and due-soon items run earliest due first, whatever their kind', () => {
  const list = todayList({
    today: TODAY, me: ME,
    assigned: [work('b', { due_date: '2026-11-28' }), work('d', { due_date: '2026-12-03' })],
    tasks: [task('a', { due_date: '2026-11-20' }), task('c', { due_date: '2026-12-01' })],
    steps: [step('e', { due_date: '2026-11-29' })],
  });
  assert.deepEqual(keysOf(list), ['task:a', 'work:b', 'step:e', 'task:c', 'work:d']);
  assert.deepEqual(list.needs.map((n) => n.tier), ['overdue', 'overdue', 'overdue', 'soon', 'soon']);
});

test('due today and due on the last soon day are both due soon; one day later is simply held', () => {
  const last = new Date(Date.parse(`${TODAY}T00:00:00Z`) + SOON_DAYS * 86_400_000).toISOString().slice(0, 10);
  const after = new Date(Date.parse(`${TODAY}T00:00:00Z`) + (SOON_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
  const list = todayList({ today: TODAY, me: ME, assigned: [work('today', { due_date: TODAY }), work('last', { due_date: last }), work('after', { due_date: after })] });
  assert.deepEqual(list.needs.map((n) => [n.key, n.tier]), [['work:today', 'soon'], ['work:last', 'soon'], ['work:after', 'holding']]);
  assert.equal(daysBetween(TODAY, last), SOON_DAYS);
});

test('what waits on someone else stays out of the list', () => {
  const asked = request('mine', { kind: 'review_request', record_table: 'work_items', record_id: 'review' });
  const list = todayList({
    today: TODAY, me: ME,
    requests: { asked_of_you: [], you_asked: [asked] },
    assigned: [
      work('waiting', { stage: 'waiting' as AssignedItem['stage'], due_date: '2026-11-01' }),
      work('blocked', { stage: 'blocked' as AssignedItem['stage'] }),
      work('review', { stage: 'verification_required' as AssignedItem['stage'] }),
      work('verify', { stage: 'verification_required' as AssignedItem['stage'] }),
    ],
  });
  // Only the case at verification nobody was asked to review still needs its holder.
  assert.deepEqual(keysOf(list), ['work:verify']);
  assert.deepEqual(list.waiting.work.map((w) => w.id), ['waiting', 'blocked', 'review']);
  assert.deepEqual(list.waiting.requests.map((r) => r.id), ['mine']);
  assert.equal(list.overdue, 0, 'work waiting on someone else is not counted overdue against its holder');
});

test('a request of theirs nobody can answer any more needs them, to withdraw it; one they can no longer answer does not', () => {
  const list = todayList({
    today: TODAY, me: ME,
    requests: {
      asked_of_you: [request('cannot', { can_answer: false }), request('new', { created_at: '2026-11-29T00:00:00Z' }), request('old', { created_at: '2026-11-01T00:00:00Z' }), request('done', { state: 'answered' })],
      you_asked: [request('stuck', { can_answer: false })],
    },
  });
  assert.deepEqual(keysOf(list), ['request:old', 'request:new', 'withdraw:stuck']);
  assert.equal(list.waiting.requests.length, 0);
});

test('only their own open tasks are listed; completed ones are not, and waiting ones wait on someone else', () => {
  const list = todayList({
    today: TODAY, me: ME,
    tasks: [
      task('mine'), task('theirs', { user_id: ME, assignee_id: 'u-other' }), task('assigned', { user_id: 'u-lead', assignee_id: ME }), task('done', { status: 'completed' }),
      task('paused', { status: 'waiting' }), task('late pause', { status: 'waiting', due_date: '2026-11-01' }), task('their pause', { status: 'waiting', user_id: 'u-other', assignee_id: 'u-other' }),
    ],
  });
  assert.deepEqual(keysOf(list), ['task:assigned', 'task:mine']);
  assert.deepEqual(list.waiting.tasks.map((t) => t.id), ['late pause', 'paused'], 'their own waiting tasks, dated first, and nobody else\'s');
  assert.equal(list.overdue, 0, 'a task waiting on someone else is not counted overdue');
  assert.deepEqual(keysOf(todayList({ today: TODAY, me: null, tasks: [task('mine')] })), [], 'nobody signed in, no tasks');
});

test('held work puts a step that needs attention first; held tasks put high and critical first', () => {
  const list = todayList({
    today: TODAY, me: ME,
    assigned: [work('plain'), work('attention', { next_step: { key: 'k', title: 'Fix it', status: 'attention', note: null } })],
    tasks: [task('low', { priority: 'low' }), task('crit', { priority: 'critical' })],
  });
  assert.deepEqual(keysOf(list), ['work:attention', 'work:plain', 'task:crit', 'task:low']);
});

test('a career step with no date, or one far off, is a plan and stays off the list; drafts not waiting on their author do too', () => {
  const list = todayList({
    today: TODAY, me: ME,
    steps: [step('undated'), step('far', { due_date: '2027-06-01' }), step('done', { status: 'completed', due_date: '2026-11-01' })],
    drafts: [draft('shared', { waiting: false }), draft('older', { updated_at: '2026-11-01T00:00:00Z' }), draft('newer')],
  });
  assert.deepEqual(keysOf(list), ['draft:newer', 'draft:older']);
});

test('the masthead says how many things need the person, how many are overdue, and what waits on others', () => {
  const empty = todayList({ today: TODAY, me: ME });
  assert.equal(needsLede(empty), 'Nothing needs you right now.');
  const one = todayList({ today: TODAY, me: ME, tasks: [task('a', { due_date: '2026-11-01' })] });
  assert.equal(needsLede(one), '1 thing needs you, 1 of them overdue.');
  const more = todayList({
    today: TODAY, me: ME, tasks: [task('a'), task('b')],
    assigned: [work('w', { stage: 'waiting' as AssignedItem['stage'] })],
  });
  assert.equal(needsLede(more), '2 things need you. 1 is waiting on someone else.');
  assert.equal(needsLede(more, { capped: true }), '2 or more things need you. 1 is waiting on someone else.');
  assert.equal(needsLede(more, { waitingCapped: true }), '2 things need you. 1 or more are waiting on someone else.');
  const paused = todayList({ today: TODAY, me: ME, tasks: [task('p', { status: 'waiting' })] });
  assert.equal(needsLede(paused), 'Nothing needs you right now. 1 is waiting on someone else.', 'a waiting task is counted as waiting');
  assert.equal(needsLede(one, { capped: true }), '1 or more things need you, 1 of them overdue.');
  assert.equal(needsLede(one, { capped: true, overdueCapped: true }), '1 or more things need you, 1 or more of them overdue.');
  assert.equal(needsLede(empty, { overdueCapped: true }), 'Nothing needs you right now.', 'nothing overdue is said of nothing');
});
