import type { AssignedItem } from '../../../shared/caseView';
import type { DutyCandidatesResponse, DutyOptionsResponse, DutyStatus } from '../../../shared/duty';
import type { DutyReviewQueueResponse } from '../../../shared/dutyReview';
import type { MoveCandidatesResponse, TimelineResponse } from '../../../shared/recordKinds';
import type {
  ActivityImportScreen, CareerSummaryFilters, CareerTable, ImportScreenRow, OwnActivities, ProjectChoices, RecordListCount, RecordListFilters, RecordListPage, RecordListSummaries, RecordListTable,
  TaskCountFilters,
} from '../../../shared/recordLists';
import type { RecordRows } from '../../../shared/types';
import type { CareerOverview, CareerStep, Contribution, DraftFromWork, RecordDraft, RecordPractice, RecordSummary, SavedDraft } from '../../../shared/api/record';
import { api, qs, request } from './client.ts';

export const recordPractice = () => api.get<RecordPractice>('/record/practice');
export const recordSummary = (params: Record<string, string | undefined> = {}) => api.get<RecordSummary>(`/record/summary?${qs(params)}`);
export const assignedWork = (options: { background?: boolean; signal?: AbortSignal } = {}) =>
  request<AssignedItem[]>('GET', '/record/assigned', undefined, { signal: options.signal, ...(options.background ? { headers: { 'x-vantage-background': '1' } } : {}) });
export const contributions = (params: Record<string, string | undefined> = {}) => api.get<Contribution[]>(`/record/contributions?${qs(params)}`);
export const recordTimeline = (params: Record<string, string | undefined> = {}) => api.get<TimelineResponse>(`/record/timeline?${qs(params)}`);
export const moveCandidates = () => api.get<MoveCandidatesResponse>('/record/move-candidates');
// Duty (ADR-0023): what the form records it with, for oneself or a Marine one may record it for, and the activities that read like duty.
export const dutyOptions = (forId?: string | null) => api.get<DutyOptionsResponse>(`/record/duty/options${forId ? `?for=${encodeURIComponent(forId)}` : ''}`);
export const dutyCandidates = () => api.get<DutyCandidatesResponse>('/record/duty/candidates');
/** A tab of the Duty page: one's own duty, the duty one recorded for one's Marines, or what one's units hold besides one's own. */
export type DutyTab = 'mine' | 'recorded' | 'units';
/** What narrows a tab. The server ANDs each with what the reader may read, so none of them widens it. */
export interface DutyListFilters { unit_id?: string; from?: string; to?: string; status?: DutyStatus }
/**
 * One page of a tab, newest first; `next` asks for the page after it and is null on the last. The first page also says
 * how many the tab holds with its filters, counted up to a thousand (`total_more` past that).
 */
export interface DutyPage { duties: Array<RecordRows['duties']>; next: string | null; total?: number; total_more?: boolean }
/** What the Duty page adds up from all of the reader's duty, and how many each tab holds, whatever page is open. */
export interface DutySummary {
  mine: { duties: number; hours: number; calculated_points: number; approved_points: number; pending: number; returned: number };
  tabs: { mine: number; recorded: number; units: number; units_more: boolean };
  /** The units a tab may be narrowed to: those whose shared records the reader views, and their own. */
  units: Array<{ id: string; name: string }>;
}
export const dutyList = (who: DutyTab, filters: DutyListFilters, cursor?: string | null) => api.get<DutyPage>(`/record/duty/list?${qs({ who, ...filters, cursor })}`);
export const dutySummary = () => api.get<DutySummary>('/record/duty/summary');
export type DutyReviewQueue = DutyReviewQueueResponse<RecordRows['duties']>;
/** The duty waiting for the reader's decision, in one unit they review it in or all of them. */
export const dutyReviewQueue = (unitId?: string | null) => api.get<DutyReviewQueue>(`/record/duty/review-queue${unitId ? `?unit_id=${encodeURIComponent(unitId)}` : ''}`);

// The record lists a page at a time (ADR-0032 §1): what the reader may read is decided on the server before a page is
// cut, so the filters only narrow it; the first page says how many the list holds and what it adds up.
/** A list's filters as its query: a flag that is set as 1, one that is not left out. */
const listQuery = (filters: object, more: Record<string, string | number | null | undefined> = {}) =>
  qs({ ...Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? '1' : undefined) : (v as string | number | null | undefined)])), ...more });
/** One page of a list in its order; `next` asks for the page after it and is null on the last. */
export const recordListPage = <T extends RecordListTable>(table: T, filters: RecordListFilters[T], cursor?: string | null, limit?: number) =>
  api.get<RecordListPage<T>>(`/record/lists/${table}?${listQuery(filters, { cursor, limit })}`);
/** What a Career list adds up, without reading a page of it. Every other list's summary comes with its first page. */
export const recordListSummary = <T extends CareerTable>(table: T, filters: CareerSummaryFilters) =>
  api.get<RecordListSummaries[T]>(`/record/lists/${table}/summary?${listQuery(filters)}`);
/** How many tasks the reader may read with these filters, counted up to a thousand: the shell's task badge. */
export const recordListCount = (table: 'tasks', filters: TaskCountFilters) =>
  api.get<RecordListCount>(`/record/lists/${table}/count?${listQuery(filters)}`);
/** The projects the reader may file an entry or a task under, with the one a form already holds when they may read it. */
export const projectChoices = (include?: string | null) => api.get<ProjectChoices>(`/record/lists/projects/choices${include ? `?include=${encodeURIComponent(include)}` : ''}`);
/** The reader's own activities, whole, with how many there are: more than the rows only if a lowered limit cut them. */
export const ownActivities = () => api.get<OwnActivities>('/record/lists/activities/own');
/** A CSV file's rows screened against the reader's own activities: which update one, and which repeat one. */
export const screenActivityImport = (rows: ImportScreenRow[]) => api.post<ActivityImportScreen>('/record/lists/activities/screen', { rows });

export const recordDrafts = () => api.get<RecordDraft[]>('/record/drafts');
export const draftFromWork = (workItemId: string) => api.post<DraftFromWork>('/record/drafts/from-work', { work_item_id: workItemId });
export const updateDraft = (id: string, body: Record<string, unknown>) => api.put<RecordDraft>(`/record/drafts/${encodeURIComponent(id)}`, body);
export const saveDraftToRecord = (id: string) => api.post<SavedDraft>(`/record/drafts/${encodeURIComponent(id)}/save`);
export const deleteDraft = (id: string) => api.del<void>(`/record/drafts/${encodeURIComponent(id)}`);
export const career = () => api.get<CareerOverview>('/record/career');
export const saveCareerProfile = (body: Record<string, unknown>) => api.put<CareerOverview>('/record/career/profile', body);
export const createCareerStep = (body: Record<string, unknown>) => api.post<CareerStep>('/record/career/steps', body);
export const updateCareerStep = (id: string, body: Record<string, unknown>) => api.put<CareerStep>(`/record/career/steps/${encodeURIComponent(id)}`, body);
export const deleteCareerStep = (id: string) => api.del<void>(`/record/career/steps/${encodeURIComponent(id)}`);
