import type { AssignedItem } from '../../../shared/caseView';
import type { DutyCandidatesResponse, DutyOptionsResponse, DutyStatus } from '../../../shared/duty';
import type { DutyReviewQueueResponse } from '../../../shared/dutyReview';
import type { MoveCandidatesResponse, TimelineResponse } from '../../../shared/recordKinds';
import type { RecordRows } from '../../../shared/types';
import { api, qs, request } from './client.ts';

export const recordPractice = () => api.get('/record/practice');
export const recordSummary = (params: Record<string, string | undefined> = {}) => api.get(`/record/summary?${qs(params)}`);
export const assignedWork = (options: { background?: boolean; signal?: AbortSignal } = {}) =>
  request<AssignedItem[]>('GET', '/record/assigned', undefined, { signal: options.signal, ...(options.background ? { headers: { 'x-vantage-background': '1' } } : {}) });
export const contributions = (params: Record<string, string | undefined> = {}) => api.get(`/record/contributions?${qs(params)}`);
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
export const recordDrafts = () => api.get('/record/drafts');
export const draftFromWork = (workItemId: string) => api.post('/record/drafts/from-work', { work_item_id: workItemId });
export const updateDraft = (id: string, body: Record<string, unknown>) => api.put(`/record/drafts/${encodeURIComponent(id)}`, body);
export const saveDraftToRecord = (id: string) => api.post(`/record/drafts/${encodeURIComponent(id)}/save`);
export const deleteDraft = (id: string) => api.del(`/record/drafts/${encodeURIComponent(id)}`);
export const career = () => api.get('/record/career');
export const saveCareerProfile = (body: Record<string, unknown>) => api.put('/record/career/profile', body);
export const createCareerStep = (body: Record<string, unknown>) => api.post('/record/career/steps', body);
export const updateCareerStep = (id: string, body: Record<string, unknown>) => api.put(`/record/career/steps/${encodeURIComponent(id)}`, body);
export const deleteCareerStep = (id: string) => api.del(`/record/career/steps/${encodeURIComponent(id)}`);
