import { useEffect, useRef } from 'react';
import { DEFAULT_METRICS, type MetricsConfig } from '../../shared/constants';
import { setCurrencySymbol } from '../../shared/metrics';
import { setCalendarZone } from './calendar';
import { QueryClient, keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as api from './api.ts';
import type { Store } from './api.ts';
import type { Prefs } from '../../shared/schemas.ts';
import type { Identity } from '../../shared/api/me';
import { applyAccent, applyDensity, applyTheme } from './theme.ts';
import { trackForGrade, type Track } from '../../shared/evaluationTracks.ts';
import { has } from '../../shared/permissions.ts';
import type { MetricPoint } from '../../shared/metricEngine.ts';
import type { AssignedItem } from '../../shared/caseView';
import type { LineageResponse, LineageTable, MovableTable, MoveCandidatesResponse, TimelineResponse } from '../../shared/recordKinds';
import { mayBinDuty, mayCorrectDuty, type DutyCandidatesResponse, type DutyOptionsResponse } from '../../shared/duty';
// Types only: the import registry reads its goal options from the record schemas, which would put zod in every page's first load.
import type { ImportTable } from '../../shared/recordTransfer';
import type { ImportScreenRow, RecordListFilters, RecordListPage, RecordListTable, TaskCountFilters } from '../../shared/recordLists';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', staleTime: 30_000, gcTime: 10 * 60_000, retry: (count, error) => (error as api.ApiError)?.status === 0 ? count < 1 : false, refetchOnWindowFocus: true },
    mutations: { retry: false, networkMode: 'always' },
  },
});
// Where someone was in the queue is kept until they sign out, which clears this cache, and not for the usual ten minutes:
// a document often takes longer than that to work, and there is nowhere to read it from again.
queryClient.setQueryDefaults(['queue-return'], { gcTime: Infinity });
// So is whether the whole of Today's list was open, for the same reason.
queryClient.setQueryDefaults(['today-return'], { gcTime: Infinity });

export type { Identity, UnitView } from '../../shared/api/me';

export type MetricSeriesPoint = MetricPoint;
export type { MetricContributor, MetricContributorList, MetricsReport } from '../../shared/api/misc';

export const keys = {
  me: ['me'] as const,
  org: ['org'] as const,
  record: (store: Store, id: string) => ['record', store, id] as const,
  team: ['team'] as const,
  member: (id: string) => ['member', id] as const,
  /** A unit's personnel roster, and one Marine's personnel record (ADR-0017). Invalidate ['personnel'] after any change. */
  personnelRoster: (unitId: string) => ['personnel', 'roster', unitId] as const,
  personnel: (id: string) => ['personnel', 'record', id] as const,
  roles: ['roles'] as const,
  notifications: ['notifications'] as const,
  /** Under ['notifications'], so whatever refreshes the notices refreshes the requests too. */
  myRequests: ['notifications', 'requests'] as const,
  readiness: ['readiness'] as const,
  /** The person's own fitness reports, and a Marine's shared ones as a leader reads them (ADR-0047). */
  fitnessReports: ['fitness-reports'] as const,
  memberFitnessReports: (id: string) => ['fitness-reports', 'member', id] as const,
  aiStatus: ['ai-status'] as const,
  maradmins: ['maradmins'] as const,
  report: (params: Record<string, unknown>) => ['report', params] as const,
  delta: (params: Record<string, unknown>) => ['delta', params] as const,
  analysis: (params: Record<string, unknown>) => ['analysis', params] as const,
  statistics: (params: Record<string, unknown>) => ['statistics', params] as const,
  dashboard: (unitId: string, from?: string, to?: string) => ['dashboard', unitId, from, to] as const,
  unitAnalytics: (unitId: string, section: string, from: string, to: string) => ['unit-analytics', unitId, section, from, to] as const,
  unitAnalyticsDrill: (params: Record<string, unknown>) => ['unit-analytics-drill', params] as const,
  metrics: (params: Record<string, unknown>) => ['metrics', params] as const,
  metricContributors: (params: Record<string, unknown>) => ['metric-contributors', params] as const,
  goalContributors: (id: string) => ['goal-contributors', id] as const,
  reportDrafts: ['report-drafts'] as const,
  reportDraft: (id: string) => ['report-draft', id] as const,
  // Every draft of the person's, wherever it is kept, and one saved form (ADR-0030).
  drafts: ['drafts'] as const,
  formDraft: (id: string) => ['form-draft', id] as const,
};

export function useIdentity() {
  return useQuery({ queryKey: keys.me, queryFn: async () => { const id = await api.me(); setCurrencySymbol(id.instance?.metrics?.currency_symbol || '$'); setCalendarZone(id.user?.timezone); return id; }, staleTime: 60_000, enabled: api.hasSession(), retry: false });
}
export function useMetrics(): MetricsConfig {
  const { data } = useIdentity();
  return data?.instance.metrics || DEFAULT_METRICS;
}
export function useOrg() {
  return useQuery({ queryKey: keys.org, queryFn: api.org, staleTime: 5 * 60_000 });
}
/** A counseling's amendment history (ADR-0027): what it said before each amendment, who amended it and why. */
export const useCounselingRevisions = (id: string | null, enabled = true) => useQuery({ queryKey: ['counseling-revisions', id], queryFn: () => api.counselingRevisions(id!), enabled: Boolean(id) && enabled });
/**
 * One step of a counseling's workflow, or an amendment. The counseling as it now stands replaces the one the lists hold
 * (a whole list or a list's pages) before they are read again; whatever the answer, they are read again, since a
 * refusal usually means it changed.
 */
export function useCounselingStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; step: api.CounselingStep; version: number } | { id: string; step: 'amend'; body: api.CounselingAmendment }) =>
      (v.step === 'amend' ? api.amendCounseling(v.id, v.body) : api.counselingStep(v.id, v.step, v.version)),
    onSuccess: (saved) => {
      qc.setQueriesData({ queryKey: ['records', 'counselings'] }, (data: unknown) => withSaved(data, saved));
      // A counseling opened by its id, off the loaded pages, shows the step at once too.
      qc.setQueryData(keys.record('counselings', saved.id), (old: unknown) => (old ? saved : old));
    },
    onSettled: () => invalidateDomains(qc, 'counseling'),
  });
}
export const useDutyOptions = (forId?: string | null, enabled = true) => useQuery<DutyOptionsResponse>({ queryKey: ['duty-options', forId || null], queryFn: () => api.dutyOptions(forId), staleTime: 60_000, enabled });
export const useDutyCandidates = (enabled = true) => useQuery<DutyCandidatesResponse>({ queryKey: ['duty-candidates'], queryFn: api.dutyCandidates, staleTime: 30_000, enabled });
/**
 * A tab of the Duty page a page at a time, newest first (ADR-0023). Under ['records', 'duties'], so whatever refreshes
 * duty refreshes it; `enabled` is off while the page shows the review queue instead, so a decision there reads no list.
 */
export const useDutyPages = (who: api.DutyTab, filters: api.DutyListFilters, enabled = true) => useInfiniteQuery({
  queryKey: ['records', 'duties', 'page', who, filters],
  queryFn: ({ pageParam }) => api.dutyList(who, filters, pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last: api.DutyPage) => last.next,
  enabled,
});
/**
 * A record list a page at a time (ADR-0032 §1), in its table's order or the Activities page's sort. Under
 * ['records', table], so whatever refreshes the table refreshes its pages; the first page says how many the list holds
 * (`total`, `total_more`) and what it adds up (`summary`). `keepPrevious` keeps the last list on screen while one with
 * other filters is read, as a search does as it is typed.
 */
export const useRecordPages = <T extends RecordListTable>(table: T, filters: RecordListFilters[T], enabled = true, keepPrevious = false) => useInfiniteQuery({
  queryKey: ['records', table, 'page', filters],
  queryFn: ({ pageParam }) => api.recordListPage(table, filters, pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last: RecordListPage<T>) => last.next,
  enabled,
  placeholderData: keepPrevious ? keepPreviousData : undefined,
});
/**
 * The first page of a list alone, `limit` rows long (at most RECORD_PAGE_MAX): Today's own open tasks and goals. Its
 * `next` says the list holds more than the page. Under ['records', table], so whatever refreshes the table refreshes it.
 */
export const useRecordFirstPage = <T extends RecordListTable>(table: T, filters: RecordListFilters[T], limit: number, enabled = true) =>
  useQuery({ queryKey: ['records', table, 'first', filters, limit], queryFn: () => api.recordListPage(table, filters, null, limit), enabled });
/** How many tasks the reader may read with these filters, counted up to a thousand. */
export const useRecordCount = (table: 'tasks', filters: TaskCountFilters, enabled = true) =>
  useQuery({ queryKey: ['records', table, 'count', filters], queryFn: () => api.recordListCount(table, filters), enabled });
/** The shell's task badge: every open task the reader may read. */
export const useOpenTaskCount = (enabled = true) => useRecordCount('tasks', { status: 'open' }, enabled);
/**
 * The projects a form offers to file under, with the one it already holds. The choices stay on screen while those for
 * another project are read, so picking one never empties the list it was picked from.
 */
export const useProjectChoices = (include?: string | null, enabled = true) =>
  useQuery({ queryKey: ['records', 'projects', 'choices', include ?? null], queryFn: () => api.projectChoices(include), enabled, placeholderData: keepPreviousData });
/** Readiness: the reader's own activities, whole, and how many there are (more than the rows only if a lowered limit cut them). */
export const useOwnActivities = (enabled = true) => useQuery({ queryKey: ['records', 'activities', 'own'], queryFn: api.ownActivities, enabled });
/** A CSV import's rows screened on the server against the reader's own activities, before anything is imported. */
export const useActivityImportScreen = () => useMutation({ mutationFn: (rows: ImportScreenRow[]) => api.screenActivityImport(rows) });
/** What the Duty page adds up from all of the reader's duty, and how many each tab holds. */
export const useDutySummary = () => useQuery({ queryKey: ['records', 'duties', 'summary'], queryFn: api.dutySummary });
/** Duty waiting for the reader's decision (ADR-0024), in one unit or all they review it in, and whether they review duty at all. */
export const useDutyReviewQueue = (unitId: string | null = null, enabled = true) => useQuery({ queryKey: ['duty-review-queue', unitId], queryFn: () => api.dutyReviewQueue(unitId), enabled });
export const useDutyReviews = (id: string | null, enabled = true) => useQuery({ queryKey: ['duty-reviews', id], queryFn: () => api.dutyReviews(id!), enabled: Boolean(id) && enabled });

type ListPage<R> = { duties?: R[]; rows?: R[] };
const isListPages = <R>(data: unknown): data is InfiniteData<ListPage<R>> => typeof data === 'object' && data !== null && Array.isArray((data as { pages?: unknown }).pages);
/**
 * A record list as it is cached, a plain list or its pages (a Duty tab's duties, or a list's rows), with one row in it
 * replaced by the row as it now stands. A count or summary under the same key is left for the read that follows.
 */
function withSaved<R extends { id: string }>(data: unknown, saved: R): unknown {
  const swap = (rows: R[]) => (rows.some((r) => r.id === saved.id) ? rows.map((r) => (r.id === saved.id ? saved : r)) : rows);
  if (Array.isArray(data)) return swap(data as R[]);
  if (isListPages<R>(data)) {
    return { ...data, pages: data.pages.map((p) => (Array.isArray(p?.duties) ? { ...p, duties: swap(p.duties) } : Array.isArray(p?.rows) ? { ...p, rows: swap(p.rows) } : p)) };
  }
  return data;
}

/** One decision on one duty. Whatever the answer, the duty's lists are read again: a refusal usually means it changed. */
export function useReviewDuty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & api.DutyReviewBody) => api.reviewDuty(id, body),
    // The duty as decided replaces the one the lists hold (a plain list or a tab's pages; the totals beside them are left
    // for the read that follows), and leaves each queue once it no longer waits, before they are read again.
    onSuccess: (saved) => {
      qc.setQueriesData({ queryKey: ['records', 'duties'] }, (data: unknown) => withSaved(data, saved));
      qc.setQueriesData<api.DutyReviewQueue>({ queryKey: ['duty-review-queue'] }, (q) => (q && saved.approval_status !== 'pending' && q.items.some((i) => i.id === saved.id)
        ? { ...q, items: q.items.filter((i) => i.id !== saved.id), total: Math.max(0, q.total - 1), units: q.units.map((u) => (u.id === saved.unit_id ? { ...u, count: Math.max(0, u.count - 1) } : u)) } : q));
    },
    // A decision closes the duty's open review requests, so its Discussion is read again too. By what was asked, not by
    // what came back: a refusal brings nothing back, and usually means someone else decided it first.
    onSettled: (_saved, _error, v) => {
      invalidateDomains(qc, 'duty');
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: discussionKey({ kind: 'record', table: 'duties', id: v.id }) });
      // A decision refused because the duty moved on may have been refused for its files (ADR-0024 §3): they are read
      // again, so the reviewer looks at what is on it now.
      qc.invalidateQueries({ queryKey: ['attachments', 'duties', v.id] });
    },
  });
}

export type Domain = 'activity' | 'training' | 'award' | 'counseling' | 'duty' | 'goal' | 'task' | 'project' | 'work' | 'draft' | 'career' | 'correspondence' | 'report';

const FIGURES: ReadonlyArray<readonly unknown[]> = [
  ['report'], ['delta'], ['analysis'], ['statistics'], ['dashboard'], ['unit-analytics'], ['metrics'], ['metric-contributors'],
  ['goal-contributors'], ['records', 'goals'], ['record', 'goals'], ['record-summary'],
];

// A project on its list counts the tasks and activities filed under it (ADR-0032 §1): a change to either reads it again.
// A unit's overview counts shared activities and lists unit goals, so those two read it again; a roster change does
// too, through invalidateRoster. Who can take a document leaves out whoever holds it, so claiming, assigning or
// releasing one reads those names again. A Marine's page lists what they shared of every kind but projects, and its
// Records panel counts them from the personnel record, so a change to any of those reads both again; each read is
// logged, so the page asks for none of its own after such a change. An entry changes nothing on the roster itself, so
// most name the personnel record alone and leave an open roster as it is.
const AFFECTS: Record<Domain, ReadonlyArray<readonly unknown[]>> = {
  activity: [['records', 'activities'], ['record', 'activities'], ['records', 'projects'], ...FIGURES, ['unit-overview'], ['record-timeline'], ['member'], ['personnel', 'record'], ['move-candidates'], ['duty-candidates']],
  training: [['records', 'trainings'], ['record', 'trainings'], ...FIGURES, ['career'], ['readiness'], ['record-timeline'], ['member'], ['personnel', 'record'], ['drafts']],
  award: [['records', 'awards'], ['record', 'awards'], ['report'], ['delta'], ['analysis'], ['statistics'], ['dashboard'], ['career'], ['record-timeline'], ['member'], ['personnel', 'record'], ['drafts']],
  counseling: [['records', 'counselings'], ['record', 'counselings'], ['report'], ['delta'], ['analysis'], ['statistics'], ['dashboard'], ['career'], ['record-timeline'], ['member'], ['personnel'], ['notifications'], ['counseling-revisions'], ['counseling-worksheet'], ['drafts'], ['record-summary']],
  duty: [['records', 'duties'], ['record', 'duties'], ['report'], ['statistics'], ['unit-analytics'], ['record-timeline'], ['member'], ['personnel'], ['duty-review-queue'], ['duty-reviews']],
  goal: [['records', 'goals'], ['record', 'goals'], ['goal-contributors'], ['dashboard'], ['unit-overview'], ['report'], ['statistics'], ['delta'], ['record-timeline'], ['member'], ['personnel', 'record'], ['drafts']],
  task: [['records', 'tasks'], ['record', 'tasks'], ['records', 'projects'], ['dashboard'], ['member'], ['personnel', 'record'], ['project-work'], ['drafts']],
  project: [['records', 'projects'], ['record', 'projects'], ['records', 'tasks'], ['records', 'activities'], ['project-work'], ['work-items'], ['dashboard']],
  work: [['work-item'], ['work-items'], ['unit-analytics'], ['record-summary'], ['record-assigned'], ['record-contributions'], ['record-drafts'], ['workload'], ['notifications'], ['project-work'], ['item-threads'], ['bulk-candidates'], ['handoff-candidates']],
  draft: [['record-drafts'], ['drafts'], ['form-draft'], ['record-summary']],
  career: [['career']],
  correspondence: [['threads'], ['item-threads'], ['connectors'], ['drafts'], ['record-summary']],
  report: [['report-drafts'], ['report-draft'], ['drafts'], ['record-summary']],
};

export function invalidateDomains(qc: QueryClient, ...domains: Domain[]) {
  const seen = new Set<string>();
  for (const d of domains) for (const key of AFFECTS[d]) {
    const id = JSON.stringify(key);
    if (seen.has(id)) continue;
    seen.add(id);
    qc.invalidateQueries({ queryKey: key as unknown[] });
  }
}

/**
 * After someone joins, moves, leaves or changes on a unit's roster. Leaving gives the documents they held back to the
 * queue, so what counts or lists the unit's work is read again with the roster itself, wherever it is next opened.
 */
export function invalidateRoster(qc: QueryClient) {
  invalidateDomains(qc, 'work');
  for (const key of [['personnel'], ['member'], keys.team, ['unit-overview'], ['dashboard']]) qc.invalidateQueries({ queryKey: key });
}

const STORE_DOMAIN: Record<Store, Domain> = {
  activities: 'activity', trainings: 'training', awards: 'award', counselings: 'counseling', goals: 'goal', tasks: 'task', projects: 'project', duties: 'duty',
};

export function invalidateRecords(qc: QueryClient, store: Store) {
  invalidateDomains(qc, STORE_DOMAIN[store]);
}

// Typed by every table an import writes, so a table added there needs its domain here.
const IMPORT_DOMAIN: Record<ImportTable, Domain> = { ...STORE_DOMAIN, career_steps: 'career' };

/** After an import, or its undo: everything an import can add or change, so a kind it gains is never left stale. */
export function invalidateImported(qc: QueryClient) {
  invalidateDomains(qc, ...Object.values(IMPORT_DOMAIN));
  qc.invalidateQueries({ queryKey: keys.me });
  qc.invalidateQueries({ queryKey: ['record-imports'] });
}

export function useCreateRecord<S extends Store>(store: S) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (data: unknown) => api.createRecord(store, data), onSuccess: () => invalidateRecords(qc, store) });
}
export function useUpdateRecord<S extends Store>(store: S) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: unknown }) => api.updateRecord(store, id, patch),
    onSuccess: () => invalidateRecords(qc, store),
    // Refused because someone saved first: the lists hold the version just refused, and the next edit would start from it.
    onError: (e) => { if (e instanceof api.ApiError && e.code === 'stale') invalidateRecords(qc, store); },
  });
}
export function useDeleteRecord(store: Store) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.deleteRecord(store, id), onSuccess: () => invalidateRecords(qc, store) });
}
export function useRestoreRecord<S extends Store>(store: S) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.restoreRecord(store, id), onSuccess: () => invalidateRecords(qc, store) });
}

// Moving an entry between record types (ADR-0015): both ends, and the entry's history, change.
const invalidateMove = (qc: QueryClient, from: LineageTable, id: string, to: LineageTable) => {
  // The entry it was is gone: drop it rather than ask for it again.
  qc.removeQueries({ queryKey: keys.record(from, id) });
  qc.removeQueries({ queryKey: ['record-lineage', from, id] });
  invalidateDomains(qc, STORE_DOMAIN[from], STORE_DOMAIN[to]);
  qc.invalidateQueries({ queryKey: ['record-lineage'] });
  qc.invalidateQueries({ queryKey: ['move-candidates'] });
  qc.invalidateQueries({ queryKey: ['duty-candidates'] });
};
export function useMoveRecord(store: MovableTable) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, ...body }: { id: string; to: LineageTable; fields?: Record<string, unknown>; reason?: string | null; version?: number }) => api.moveRecord(store, id, body), onSuccess: (r, v) => invalidateMove(qc, store, v.id, r.table) });
}
export function useUndoMove(store: LineageTable) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.undoMove(store, id), onSuccess: (r, id) => invalidateMove(qc, store, id, r.table) });
}
export function useKeepAsActivity() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.keepAsActivity(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ['move-candidates'] }); qc.invalidateQueries({ queryKey: ['duty-candidates'] }); } });
}
export const useRecordLineage = (store: LineageTable, id: string | null, enabled = true) =>
  useQuery<LineageResponse>({ queryKey: ['record-lineage', store, id], queryFn: () => api.recordLineage(store, id!), enabled: Boolean(id) && enabled });
export const useMoveCandidates = (enabled = true) => useQuery<MoveCandidatesResponse>({ queryKey: ['move-candidates'], queryFn: api.moveCandidates, staleTime: 30_000, enabled });
export const useRecordTimeline = (params: Record<string, string | undefined> = {}) => useQuery<TimelineResponse>({ queryKey: ['record-timeline', params], queryFn: () => api.recordTimeline(params), placeholderData: keepPreviousData });

export function usePrefs(): Prefs {
  const { data } = useIdentity();
  return data?.prefs || {};
}

/**
 * Saves a preference and shows it at once; one the server does not take goes back to what it was. `onRefused` is for a
 * screen where the person set it on purpose, to say so. It belongs to the hook and not to each `mutate`, whose own
 * callbacks are dropped when another change follows or the screen closes. A save made in passing stays quiet.
 */
export function useSavePrefs({ onRefused }: { onRefused?: (error: unknown) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Prefs>) => api.savePrefs(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: keys.me });
      const previous = qc.getQueryData<Identity>(keys.me);
      if (previous) qc.setQueryData<Identity>(keys.me, { ...previous, prefs: { ...previous.prefs, ...patch } });
      if (patch.theme) applyTheme(patch.theme);
      if (patch.accent) applyAccent(patch.accent);
      if (patch.density) applyDensity(patch.density);
      return { previous };
    },
    // Put back only over the same person: after a sign-out the cache holds nobody, or the next person to sign in.
    onError: (error, _p, ctx) => {
      if (ctx?.previous && qc.getQueryData<Identity>(keys.me)?.user.id === ctx.previous.user.id) qc.setQueryData(keys.me, ctx.previous);
      onRefused?.(error);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.me }),
  });
}

export function useTrack(): Track {
  const { data } = useIdentity();
  return trackForGrade(data?.user.rank?.grade);
}

export function useMetricsReport(params: Record<string, string | undefined>, enabled = true, options: { staleTime?: number; refetchOnWindowFocus?: boolean; retry?: boolean } = {}) {
  return useQuery({ queryKey: keys.metrics(params), queryFn: () => api.metrics(params), enabled, staleTime: 30_000, ...options });
}
/** The outcomes behind one figure, so every number on screen can be opened. */
export function useMetricContributors(params: Record<string, string | undefined> | null) {
  return useQuery({ queryKey: keys.metricContributors(params || {}), queryFn: () => api.metricContributors(params!), enabled: Boolean(params) });
}

export function useGoalContributors(id: string | null) {
  return useQuery({ queryKey: keys.goalContributors(id || ''), queryFn: () => api.goalContributors(id!), enabled: Boolean(id) });
}
/** The packages one may open, a page at a time: the next page carries on from the last package of the one before. */
export const useReportDrafts = () => useInfiniteQuery({
  queryKey: keys.reportDrafts, queryFn: ({ pageParam }) => api.listReportDrafts(pageParam),
  initialPageParam: null as string | null, getNextPageParam: (last: api.ReportDraftPage) => last.next_cursor, staleTime: 30_000,
});
/** A written report, read again each time it is opened: it may have been saved on another device since it was last open here. */
export const useReportDraft = (id: string | null) => useQuery({ queryKey: keys.reportDraft(id || ''), queryFn: () => api.reportDraft(id!), enabled: Boolean(id), refetchOnMount: 'always' });

export const useReadiness = () => useQuery({ queryKey: keys.readiness, queryFn: api.readiness, staleTime: 60_000 });
export const useFitnessReports = (enabled = true) => useQuery({ queryKey: keys.fitnessReports, queryFn: api.fitnessReports, staleTime: 60_000, enabled });
export const useMemberFitnessReports = (id: string) => useQuery({ queryKey: keys.memberFitnessReports(id), queryFn: () => api.memberFitnessReports(id), staleTime: 60_000, enabled: Boolean(id) });
export const useAiStatus = () => useQuery({ queryKey: keys.aiStatus, queryFn: api.aiStatus, staleTime: 5 * 60_000 });
/** The newest notices, for the bell and Today: polled each minute. The notifications page pages its own (ADR-0031). */
export const useNotifications = (enabled = true) => useQuery({ queryKey: keys.notifications, queryFn: () => api.notifications({ limit: 20 }), refetchInterval: 60_000, enabled });
/** The newest unread notices, picked by the server past any read ones, for Today. Under the notices key, so what refreshes them refreshes these. */
export const useUnreadNotices = (limit: number) => useQuery({ queryKey: [...keys.notifications, 'unread', limit], queryFn: () => api.notifications({ limit, filter: 'unread' }), refetchInterval: 60_000 });
/** Questions and review requests asked of you, and those you asked: polled with the notices. */
export const useMyRequests = (enabled = true) => useQuery({ queryKey: keys.myRequests, queryFn: api.myRequests, refetchInterval: 60_000, enabled });
/** A record's or a case's discussion (ADR-0031). */
export const discussionKey = (h: api.DiscussionHost) => (h.kind === 'work' ? ['comments', 'work_items', h.id] as const : ['comments', h.table, h.id] as const);
export const useDiscussion = (h: api.DiscussionHost, enabled = true) => useQuery({ queryKey: discussionKey(h), queryFn: () => api.discussion(h), enabled: enabled && Boolean(h.id) });
/** The team list is an audited read (each fetch is logged), so it is not fetched again on returning to the window. */
export const useTeam = (enabled = true) => useQuery({ queryKey: keys.team, queryFn: api.team, enabled, staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
export const useRoles = (enabled = true) => useQuery({ queryKey: keys.roles, queryFn: api.roles, enabled });

/**
 * Whether the person holds `flag` in the unit, by the server's own rule (shared has()): ADMINISTRATOR holds every
 * permission except those a role must name, so leading a unit is never approving one's own duty (ADR-0024).
 */
export function can(identity: Identity | undefined, flag: number, unitId?: string | null): boolean {
  if (!identity || !unitId) return false;
  return has(identity.permissions[unitId] || 0, flag);
}
/** Whether the reader may correct this duty, as the server decides (ADR-0023 §4): the same rule on every page. */
export const canCorrectDuty = (identity: Identity | undefined, r: Parameters<typeof mayCorrectDuty>[0]) =>
  mayCorrectDuty(r, identity?.user.id, (p, u) => can(identity, p, u), (u) => Boolean(identity?.memberships?.some((m) => m.unit_id === u)));
/** Whether the reader may bin this duty, as the server decides (ADR-0024 §3): whoever recorded it, never a reviewer. */
export const canBinDuty = (identity: Identity | undefined, r: Parameters<typeof mayBinDuty>[0]) =>
  mayBinDuty(r, identity?.user.id, (p, u) => can(identity, p, u), (u) => Boolean(identity?.memberships?.some((m) => m.unit_id === u)));
export const unitsWith = (identity: Identity | undefined, flag: number) => identity ? Object.keys(identity.permissions).filter((id) => can(identity, flag, id)) : [];

export function unitName(identity: Identity | undefined, unitId?: string | null, org?: { units?: Array<{ id: string; name: string; short_name: string | null }> }) {
  if (!unitId) return '';
  const m = identity?.memberships?.find((x) => x.unit_id === unitId);
  if (m) return m.unit_short || m.unit_name;
  const u = org?.units?.find((x) => x.id === unitId);
  return u ? u.short_name || u.name : unitId;
}

export async function signOutEverywhere() {
  // Signing out goes ahead even when the server cannot be reached; what failed is said in the console, not hidden.
  try { await api.revokeOtherSessions(); } catch (e) { console.warn('Other sessions were not ended; they end at their own time limit:', (e as Error).message); }
  try { await api.logout(); } catch (e) { console.warn('The server did not confirm the sign-out; this browser is signed out:', (e as Error).message); }
  queryClient.clear();
  api.announceSignedOut('chosen');
}

export const correspondenceKeys = {
  contacts: ['contacts'] as const,
  /**
   * The Correspondence page's list, a page at a time. Its own 'page' segment keeps it apart from the other reads of the
   * same route (the menu's count and the work's link picker), whose filters could otherwise hash alike; all stay under
   * ['threads'], so whatever refreshes threads refreshes each.
   */
  threadPages: (filters: api.ThreadListFilters) => ['threads', 'page', filters] as const,
  threadCount: (filters: api.ThreadListFilters) => ['threads', 'count', filters] as const,
  threadChoices: (itemId: string, q: string) => ['threads', 'choices', itemId, q] as const,
  thread: (id: string) => ['thread', id] as const,
  itemThreads: (id: string) => ['item-threads', id] as const,
  itemThreadCount: (id: string) => ['item-threads', id, 'count'] as const,
  connectors: ['connectors'] as const,
};

export const useContacts = (enabled = true) => useQuery({ queryKey: correspondenceKeys.contacts, queryFn: api.listContacts, staleTime: 60_000, enabled });
/** The threads the reader may read, a page at a time, with the first page's counts. The last list stays while one with other filters is read. */
export const useThreadPages = (filters: api.ThreadListFilters) => useInfiniteQuery({
  queryKey: correspondenceKeys.threadPages(filters),
  queryFn: ({ pageParam }) => api.listThreads(filters, pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last: api.ThreadPage) => last.next,
  staleTime: 15_000,
  placeholderData: keepPreviousData,
});
/** How many threads the reader may read match `filters`, counted by the server: a page of one, for its `total`. */
export const useThreadCount = (filters: api.ThreadListFilters, enabled = true) =>
  useQuery({ queryKey: correspondenceKeys.threadCount(filters), queryFn: () => api.listThreads({ ...filters, limit: 1 }), staleTime: 15_000, enabled });
/** How many threads the link picker offers at once. */
export const THREAD_CHOICES = 12;
/** Threads a piece of work could be linked to: those matching `q` that are not linked to it yet, a few at a time. */
export const useThreadChoices = (itemId: string, q: string, enabled = true) =>
  useQuery({ queryKey: correspondenceKeys.threadChoices(itemId, q), queryFn: () => api.listThreads({ exclude_item: itemId, q: q || undefined, limit: THREAD_CHOICES }), staleTime: 15_000, enabled, placeholderData: keepPreviousData });
export const useThread = (id: string | null) =>
  useQuery({ queryKey: correspondenceKeys.thread(id || ''), queryFn: () => api.threadDetail(id!), enabled: Boolean(id) });
export const useItemThreads = (workItemId: string | null) =>
  useQuery({ queryKey: correspondenceKeys.itemThreads(workItemId || ''), queryFn: () => api.threadsForItem(workItemId!), enabled: Boolean(workItemId) });
/** How many threads a piece of work has, read when its own list is full, so a cut list can say how many it holds. */
export const useItemThreadCount = (workItemId: string, enabled: boolean) =>
  useQuery({ queryKey: correspondenceKeys.itemThreadCount(workItemId), queryFn: () => api.listThreads({ work_item_id: workItemId, limit: 1 }), enabled });
export const useConnectors = (enabled = true) =>
  useQuery({ queryKey: correspondenceKeys.connectors, queryFn: api.listConnectors, staleTime: 60_000, enabled });

/** Everything that could have changed when a thread moves. */
export function invalidateCorrespondence(qc: QueryClient, threadId?: string) {
  qc.invalidateQueries({ queryKey: ['threads'] });
  qc.invalidateQueries({ queryKey: ['item-threads'] });
  // Written and not sent, a thread is a draft (ADR-0030): Drafts, the menu count and the record overview list it.
  qc.invalidateQueries({ queryKey: ['drafts'] });
  qc.invalidateQueries({ queryKey: ['record-summary'] });
  if (threadId) qc.invalidateQueries({ queryKey: correspondenceKeys.thread(threadId) });
}

export const caseKeys = {
  item: (id: string) => ['work-item', id] as const,
  summary: (params: Record<string, unknown>) => ['record-summary', params] as const,
  assigned: ['record-assigned'] as const,
  contributions: (params: Record<string, unknown>) => ['record-contributions', params] as const,
  drafts: ['record-drafts'] as const,
  career: ['career'] as const,
  workload: (unitId: string, params: Record<string, unknown>) => ['workload', unitId, params] as const,
  demo: ['demo-status'] as const,
};

export const useWorkItem = (id: string | null) => useQuery({ queryKey: caseKeys.item(id || ''), queryFn: () => api.workItem(id!), enabled: Boolean(id) });
export const useRecordSummary = (params: Record<string, string | undefined> = {}, enabled = true) => useQuery({ queryKey: caseKeys.summary(params), queryFn: () => api.recordSummary(params), staleTime: 15_000, enabled });
/**
 * Keeps a query fresh while the page is visible: once its data is `everyMs` old, it is read again. Only these timed reads
 * are marked as background, so a page left open never keeps an idle session alive, while the reads a person causes
 * (opening the page, changing a filter, coming back to the tab) still count as activity. The answer is written into the
 * page's cache entry with setQueryData, so the query's own fetcher, which invalidations and refetches use, stays the
 * foreground one. A timed read is skipped while another read of the key is under way, and its answer is dropped if the
 * entry changed meanwhile (newer data, a read in progress, or an invalidation after a change). A failed read is not
 * tried again for another `everyMs`.
 */
export function useBackgroundRefresh<T>(queryKey: readonly unknown[], fetchQuietly: (signal: AbortSignal) => Promise<T>, everyMs = 30_000) {
  const qc = useQueryClient();
  const latest = useRef({ queryKey, fetchQuietly });
  useEffect(() => { latest.current = { queryKey, fetchQuietly }; });
  useEffect(() => {
    let inflight: AbortController | null = null;
    let lastTry = 0;
    const tick = () => {
      if (inflight || document.visibilityState !== 'visible') return;
      const { queryKey: key, fetchQuietly: fetcher } = latest.current;
      const state = qc.getQueryState(key);
      if (!state || state.fetchStatus !== 'idle') return;
      if (Date.now() - Math.max(state.dataUpdatedAt, state.errorUpdatedAt, lastTry) < everyMs) return;
      lastTry = Date.now();
      const controller = new AbortController();
      inflight = controller;
      fetcher(controller.signal)
        .then((data) => {
          const now = qc.getQueryState(key);
          if (controller.signal.aborted || !now || now.fetchStatus !== 'idle' || now.dataUpdateCount !== state.dataUpdateCount) return;
          if (now.isInvalidated && !state.isInvalidated) return;
          qc.setQueryData(key, data);
        })
        // A failed timed read changes nothing; the page's own reads report their errors.
        .catch(() => undefined)
        .finally(() => { if (inflight === controller) inflight = null; });
    };
    const timer = window.setInterval(tick, Math.max(1_000, Math.min(5_000, Math.floor(everyMs / 6))));
    return () => { window.clearInterval(timer); inflight?.abort(); };
  }, [qc, everyMs]);
}

export const useAssignedWork = () => {
  useBackgroundRefresh(caseKeys.assigned, (signal) => api.assignedWork({ signal, background: true }));
  return useQuery<AssignedItem[]>({ queryKey: caseKeys.assigned, queryFn: ({ signal }) => api.assignedWork({ signal }), staleTime: 10_000 });
};
/** What the reader contributed to in the window, a page of documents at a time; each page says how many there are. */
export const useContributions = (params: Record<string, string | undefined> = {}) => useInfiniteQuery({
  queryKey: caseKeys.contributions(params),
  queryFn: ({ pageParam }) => api.contributions(params, pageParam),
  initialPageParam: 0,
  getNextPageParam: (last) => last.next,
});
export const useRecordDrafts = (enabled = true) => useQuery({ queryKey: caseKeys.drafts, queryFn: api.recordDrafts, enabled });
export const useDrafts = (enabled = true) => useQuery({ queryKey: keys.drafts, queryFn: api.allDrafts, enabled, staleTime: 15_000 });
export const useFormDraft = (id: string | null | undefined) => useQuery({ queryKey: keys.formDraft(id || ''), queryFn: () => api.formDraft(id!), enabled: Boolean(id), retry: false, staleTime: 0 });
export const useCareer = () => useQuery({ queryKey: caseKeys.career, queryFn: api.career, staleTime: 30_000 });
/** A section's workload is an audited read, as the team list is: kept a minute, and not read again on returning to the window. */
export const useWorkload = (unitId: string | null, params: Record<string, string | undefined> = {}) =>
  useQuery({ queryKey: caseKeys.workload(unitId || '', params), queryFn: () => api.workload(unitId!, params), enabled: Boolean(unitId), staleTime: 60_000, refetchOnWindowFocus: false, retry: false });

/** After a change to a document, made anywhere: its own page, if it was open, is read again with the lists. */
export const invalidateWork = (qc: QueryClient) => invalidateDomains(qc, 'work');
