import { useEffect, useRef } from 'react';
import { DEFAULT_METRICS, type MetricsConfig } from '../../shared/constants';
import { setCurrencySymbol, type PeriodKey } from '../../shared/metrics';
import { QueryClient, keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as api from './api.ts';
import type { Store } from './api.ts';
import type { Prefs } from '../../shared/schemas.ts';
import { applyAccent, applyDensity, applyTheme } from './theme.ts';
import { trackForGrade, type Track } from '../../shared/evaluationTracks.ts';
import { has } from '../../shared/permissions.ts';
import type { MetricFigure, MetricPoint } from '../../shared/metricEngine.ts';
import type { OrgSummary } from './tenancy.ts';
import type { AssignedItem, WorkItemDetail, WorkloadResponse } from '../../shared/caseView';
import type { RecordRows } from '../../shared/types';
import type { LineageResponse, LineageTable, MovableTable, MoveCandidatesResponse, TimelineResponse } from '../../shared/recordKinds';
import { mayCorrectDuty, type DutyCandidatesResponse, type DutyOptionsResponse } from '../../shared/duty';
// Types only: the import registry reads its goal options from the record schemas, which would put zod in every page's first load.
import type { ImportTable } from '../../shared/recordTransfer';
import type { CareerSummaryFilters, CareerTable, ImportScreenRow, RecordListFilters, RecordListPage, RecordListTable, TaskCountFilters } from '../../shared/recordLists';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', staleTime: 30_000, gcTime: 10 * 60_000, retry: (count, error) => (error as api.ApiError)?.status === 0 ? count < 1 : false, refetchOnWindowFocus: true },
    mutations: { retry: false, networkMode: 'always' },
  },
});

export interface UnitView { id: string; name: string; short_name: string | null; parent_id: string | null; depth: number; level: 'full' | 'overview'; member: boolean; teams: number }

export interface Identity {
  user: { id: string; username: string; email: string | null; first_name: string; last_name: string; middle_initial: string | null; rank_id: string | null; mos: string | null; eas: string | null; totp_enabled: number; must_change_password: number; last_login_at: string | null; created_at: string; passkeys: number; rank: { id: string; grade: string; abbr: string; name: string } | null;
    /** The EDIPI the person's counseling worksheets print: proved by their CAC, or typed by them (ADR-0033). Only its last four. */
    edipi_on_file?: { source: 'account' | 'typed'; last4: string } | null };
  prefs: Prefs;
  /** What the person's own Unit Instance sets where they have not chosen (ADR-0012). */
  unitDefaults?: { reportPeriod: PeriodKey | null };
  memberships: Array<{ unit_id: string; is_primary: number; billet: string | null; joined_at: string; unit_name: string; unit_short: string | null; unit_code: string; parent_id: string | null }>;
  primaryUnitId: string | null; homeUnitId: string | null; unitIds: string[]; readableUnitIds: string[]; ownedUnitIds: string[]; viewableUnitIds: string[];
  views: UnitView[]; defaultViewId: string | null;
  permissions: Record<string, number>; positions: Record<string, number>;
  roles: Array<{ unit_id: string; id: string; name: string; color: string | null; position: number; permissions: number }>;
  canLead: boolean; manageableUnits: string[]; counselUnits: string[]; exportUnits: string[];
  /** Organizations the person belongs to or holds a role in (ADR-0006). */
  orgs: OrgSummary[];
  /** Vantage staff roles: they run the service and confer nothing inside an organization. */
  platform: { roles: string[]; permissions: string[] };
  /** Read-only access an organization approved for this staff member, while it lasts. */
  vantageAccess: Array<{ grantId: string; orgId: string; expiresAt: string; reason: string }>;
  /** stepUp: how this person can confirm it is them; empty means only signing in again does. */
  session: { id: string; method: string; sudoUntil: string | null; stepUp?: Array<'password' | 'cac'> };
  demo: null | { mode: 'demo'; ttl_hours: number; workspace: { expires_at: string; persona: 'marine' | 'leader' | null } | null; personas: Record<string, { label: string; description: string }>; flagship: { reference: string; note: string; values: Array<{ field: string; label: string; display: string; reference?: string }>; scenario: string } };
  instance: { accessMode?: 'accounts' | 'demo'; displayName: string; organizationName: string; reportMarking?: string; emailEnabled: boolean; attachmentsEnabled: boolean; aiEnabled: boolean; maradminsEnabled: boolean; metrics: MetricsConfig; timezone?: string };
}

export type MetricSeriesPoint = MetricPoint;
/** The figures, without the outcome ids behind them: a figure's outcomes are read from /metrics/contributors. */
export interface MetricsReport {
  period: { from: string; to: string };
  prior: { from: string; to: string };
  headline: MetricFigure[];
  tracked: MetricFigure[];
  priorHeadline: MetricFigure[];
  monthly: Array<{ metricId: string; metricLabel: string; unit: string; points: MetricSeriesPoint[] }>;
  byCategory: Array<{ dimension: string; value: string; totals: MetricFigure[] }>;
  byArea: Array<{ dimension: string; value: string; totals: MetricFigure[] }>;
  catalog: Array<{ metricId: string; metricLabel: string; kind: string; unit: string; headline: boolean }>;
  outcomesWithMeasures: number;
}
export interface MetricContributor { id: string; table: 'activities' | 'trainings'; date: string; end_date: string | null; ongoing: boolean; title: string; user_id: string; unit_id: string | null; value: number; unit: string }
/** The outcomes behind one figure: how many in all, what they add to, and the first of them. */
export interface MetricContributorList { count: number; value: number; records: MetricContributor[] }

export const keys = {
  me: ['me'] as const,
  org: ['org'] as const,
  records: (store: Store, params?: Record<string, unknown>) => ['records', store, params || {}] as const,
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
  return useQuery<Identity>({ queryKey: keys.me, queryFn: async () => { const id = await api.me() as Identity; setCurrencySymbol(id.instance?.metrics?.currency_symbol || '$'); return id; }, staleTime: 60_000, enabled: api.hasSession(), retry: false });
}
export function useMetrics(): MetricsConfig {
  const { data } = useIdentity();
  return data?.instance.metrics || DEFAULT_METRICS;
}
export function useOrg() {
  return useQuery({ queryKey: keys.org, queryFn: api.org, staleTime: 5 * 60_000 });
}
export function useRecords<S extends Store>(store: S, params?: Record<string, string | undefined>, enabled = true) {
  return useQuery<Array<RecordRows[S]>>({ queryKey: keys.records(store, params), queryFn: () => api.listRecords(store, params), enabled });
}
export const useActivities = () => useRecords('activities');
export const useTasks = (enabled = true) => useRecords('tasks', undefined, enabled);
export const useProjects = () => useRecords('projects');
export const useGoals = () => useRecords('goals');
export const useTrainings = () => useRecords('trainings');
export const useAwards = () => useRecords('awards');
export const useCounselings = () => useRecords('counselings');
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
 * (`total`, `total_more`) and what it adds up (`summary`).
 */
export const useRecordPages = <T extends RecordListTable>(table: T, filters: RecordListFilters[T], enabled = true) => useInfiniteQuery({
  queryKey: ['records', table, 'page', filters],
  queryFn: ({ pageParam }) => api.recordListPage(table, filters, pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last: RecordListPage<T>) => last.next,
  enabled,
});
/** What a Career list adds up, without a page of it: Career's tiles for the sections it does not have open. */
export const useRecordListSummary = <T extends CareerTable>(table: T, filters: CareerSummaryFilters, enabled = true) =>
  useQuery({ queryKey: ['records', table, 'summary', filters], queryFn: () => api.recordListSummary(table, filters), enabled });
/** How many tasks the reader may read with these filters, counted up to a thousand. */
export const useRecordCount = (table: 'tasks', filters: TaskCountFilters, enabled = true) =>
  useQuery({ queryKey: ['records', table, 'count', filters], queryFn: () => api.recordListCount(table, filters), enabled });
/** The shell's task badge: every open task the reader may read, as it has always counted them. */
export const useOpenTaskCount = (enabled = true) => useRecordCount('tasks', { status: 'open' }, enabled);
/** The projects a form offers to file under, with the one it already holds. */
export const useProjectChoices = (include?: string | null, enabled = true) =>
  useQuery({ queryKey: ['records', 'projects', 'choices', include ?? null], queryFn: () => api.projectChoices(include), enabled });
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
    },
  });
}

export type Domain = 'activity' | 'training' | 'award' | 'counseling' | 'duty' | 'goal' | 'task' | 'project' | 'work' | 'draft' | 'career' | 'correspondence' | 'report';

const FIGURES: ReadonlyArray<readonly unknown[]> = [
  ['report'], ['delta'], ['analysis'], ['statistics'], ['dashboard'], ['unit-analytics'], ['metrics'], ['metric-contributors'],
  ['goal-contributors'], ['records', 'goals'], ['record', 'goals'], ['record-summary'],
];

// A project on its list counts the tasks and activities filed under it (ADR-0032 §1): a change to either reads it again.
const AFFECTS: Record<Domain, ReadonlyArray<readonly unknown[]>> = {
  activity: [['records', 'activities'], ['record', 'activities'], ['records', 'projects'], ...FIGURES, ['record-timeline'], ['move-candidates'], ['duty-candidates']],
  training: [['records', 'trainings'], ['record', 'trainings'], ...FIGURES, ['career'], ['readiness'], ['record-timeline'], ['drafts']],
  award: [['records', 'awards'], ['record', 'awards'], ['report'], ['delta'], ['analysis'], ['statistics'], ['dashboard'], ['career'], ['record-timeline'], ['drafts']],
  counseling: [['records', 'counselings'], ['record', 'counselings'], ['report'], ['delta'], ['analysis'], ['statistics'], ['dashboard'], ['career'], ['record-timeline'], ['member'], ['personnel'], ['notifications'], ['counseling-revisions'], ['counseling-worksheet'], ['drafts'], ['record-summary']],
  duty: [['records', 'duties'], ['record', 'duties'], ['report'], ['statistics'], ['unit-analytics'], ['record-timeline'], ['member'], ['personnel'], ['duty-review-queue'], ['duty-reviews']],
  goal: [['records', 'goals'], ['record', 'goals'], ['goal-contributors'], ['dashboard'], ['report'], ['statistics'], ['delta'], ['record-timeline'], ['drafts']],
  task: [['records', 'tasks'], ['record', 'tasks'], ['records', 'projects'], ['dashboard'], ['project-work'], ['drafts']],
  project: [['records', 'projects'], ['record', 'projects'], ['records', 'tasks'], ['records', 'activities'], ['project-work'], ['work-items'], ['dashboard']],
  work: [['work-items'], ['unit-analytics'], ['record-summary'], ['record-assigned'], ['record-contributions'], ['workload'], ['notifications'], ['project-work'], ['item-threads']],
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
  return useMutation({ mutationFn: ({ id, patch }: { id: string; patch: unknown }) => api.updateRecord(store, id, patch), onSuccess: () => invalidateRecords(qc, store) });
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

export function useSavePrefs() {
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
    onError: (_e, _p, ctx) => { if (ctx?.previous && qc.getQueryData<Identity>(keys.me)?.user.id === ctx.previous.user.id) qc.setQueryData(keys.me, ctx.previous); },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.me }),
  });
}

export function useTrack(): Track {
  const { data } = useIdentity();
  return trackForGrade(data?.user.rank?.grade);
}

export function useMetricsReport(params: Record<string, string | undefined>, enabled = true, options: { staleTime?: number; refetchOnWindowFocus?: boolean; retry?: boolean } = {}) {
  return useQuery<MetricsReport>({ queryKey: keys.metrics(params), queryFn: () => api.metrics(params) as Promise<MetricsReport>, enabled, staleTime: 30_000, ...options });
}
/** The outcomes behind one figure, so every number on screen can be opened. */
export function useMetricContributors(params: Record<string, string | undefined> | null) {
  return useQuery<MetricContributorList>({ queryKey: keys.metricContributors(params || {}), queryFn: () => api.metricContributors(params!) as Promise<MetricContributorList>, enabled: Boolean(params) });
}

/** The outcomes that counted toward one goal. */
export function useGoalContributors(id: string | null) {
  return useQuery({ queryKey: keys.goalContributors(id || ''), queryFn: () => api.goalContributors(id!), enabled: Boolean(id) });
}
/** The packages one may open, a page at a time: the next page carries on from the last package of the one before. */
export const useReportDrafts = () => useInfiniteQuery({
  queryKey: keys.reportDrafts, queryFn: ({ pageParam }) => api.listReportDrafts(pageParam),
  initialPageParam: null as string | null, getNextPageParam: (last: api.ReportDraftPage) => last.next_cursor, staleTime: 30_000,
});
export const useReportDraft = (id: string | null) => useQuery({ queryKey: keys.reportDraft(id || ''), queryFn: () => api.reportDraft(id!), enabled: Boolean(id) });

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
export const unitsWith = (identity: Identity | undefined, flag: number) => identity ? Object.keys(identity.permissions).filter((id) => can(identity, flag, id)) : [];

export function unitName(identity: Identity | undefined, unitId?: string | null, org?: { units?: Array<{ id: string; name: string; short_name: string | null }> }) {
  if (!unitId) return '';
  const m = identity?.memberships?.find((x) => x.unit_id === unitId);
  if (m) return m.unit_short || m.unit_name;
  const u = org?.units?.find((x) => x.id === unitId);
  return u ? u.short_name || u.name : unitId;
}

export async function signOutEverywhere() {
  try { await api.revokeOtherSessions(); } catch {}
  try { await api.logout(); } catch {}
  queryClient.clear();
  window.dispatchEvent(new CustomEvent('vantage:signed-out'));
}

export interface ThreadSummary {
  id: string; subject: string; state: string; unit_id: string | null; visibility: string;
  contact_id: string | null; contact_name: string | null; contact_organization: string | null;
  /** The thread has a contact this reader may not see (ADR-0035). */
  contact_hidden: boolean;
  follow_up_at: string | null; last_message_at: string | null; response_at: string | null;
  ksd_at: string | null; resolved_at: string | null; message_count: number; linked_items: number;
  provider: string | null; version: number; updated_at: string;
}

export const correspondenceKeys = {
  contacts: ['contacts'] as const,
  threads: (params: Record<string, unknown>) => ['threads', params] as const,
  thread: (id: string) => ['thread', id] as const,
  itemThreads: (id: string) => ['item-threads', id] as const,
  connectors: ['connectors'] as const,
};

export const useContacts = (enabled = true) => useQuery<Array<Record<string, any>>>({ queryKey: correspondenceKeys.contacts, queryFn: api.listContacts, staleTime: 60_000, enabled });
export const useThreads = (params: Record<string, string | undefined> = {}, enabled = true) =>
  useQuery<ThreadSummary[]>({ queryKey: correspondenceKeys.threads(params), queryFn: () => api.listThreads(params), staleTime: 15_000, enabled });
export const useThread = (id: string | null) =>
  useQuery<{ thread: any; messages: any[]; links: any[]; contact: any; contact_hidden: boolean }>({ queryKey: correspondenceKeys.thread(id || ''), queryFn: () => api.threadDetail(id!), enabled: Boolean(id) });
export const useItemThreads = (workItemId: string | null) =>
  useQuery<ThreadSummary[]>({ queryKey: correspondenceKeys.itemThreads(workItemId || ''), queryFn: () => api.threadsForItem(workItemId!), enabled: Boolean(workItemId) });
export const useConnectors = (enabled = true) =>
  useQuery<{ connectors: any[]; clouds: Array<{ value: string; label: string; graph: string; authority: string }>; scopes: string[]; availability?: { available: boolean; reason: string | null } }>({ queryKey: correspondenceKeys.connectors, queryFn: api.listConnectors, staleTime: 60_000, enabled });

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

export const useWorkItem = (id: string | null) => useQuery<WorkItemDetail>({ queryKey: caseKeys.item(id || ''), queryFn: () => api.workItem(id!), enabled: Boolean(id) });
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
export const useContributions = (params: Record<string, string | undefined> = {}) => useQuery({ queryKey: caseKeys.contributions(params), queryFn: () => api.contributions(params) });
export const useRecordDrafts = (enabled = true) => useQuery({ queryKey: caseKeys.drafts, queryFn: api.recordDrafts, enabled });
/** Every draft of the person's, wherever its kind keeps it (ADR-0030). */
export const useDrafts = (enabled = true) => useQuery({ queryKey: keys.drafts, queryFn: api.allDrafts, enabled, staleTime: 15_000 });
/** One saved form, to finish it. */
export const useFormDraft = (id: string | null | undefined) => useQuery({ queryKey: keys.formDraft(id || ''), queryFn: () => api.formDraft(id!), enabled: Boolean(id), retry: false, staleTime: 0 });
export const useCareer = () => useQuery({ queryKey: caseKeys.career, queryFn: api.career, staleTime: 30_000 });
export const useWorkload = (unitId: string | null, params: Record<string, string | undefined> = {}) =>
  useQuery<WorkloadResponse>({ queryKey: caseKeys.workload(unitId || '', params), queryFn: () => api.workload(unitId!, params), enabled: Boolean(unitId), retry: false });

export function invalidateWork(qc: QueryClient, itemId?: string, ...also: Domain[]) {
  if (itemId) qc.invalidateQueries({ queryKey: caseKeys.item(itemId) });
  invalidateDomains(qc, 'work', ...also);
}
