import type { CourseLookup } from '../../../shared/courses';
import type { MarineStatistics } from '../../../shared/marineStatistics';
import { api, qs, request } from './client.ts';

/** One page of the packages one may open, newest first; next_cursor names the page after it, or null on the last. */
export interface ReportDraftRow { id: string; title: string; period_start: string; period_end: string; subject_id: string | null; updated_at: string | null; latest_revision: number | null }
export interface ReportDraftPage { drafts: ReportDraftRow[]; next_cursor: string | null }
export const listReportDrafts = (before?: string | null) => api.get<ReportDraftPage>(`/studio/reports${before ? `?${qs({ before })}` : ''}`);
export const createReportDraft = (body: Record<string, unknown>) => api.post('/studio/reports', body);
export const reportDraft = (id: string) => api.get(`/studio/reports/${encodeURIComponent(id)}`);
export const saveReportRevision = (id: string, body: Record<string, unknown>) => api.post(`/studio/reports/${encodeURIComponent(id)}/revisions`, body);
export const reportRevisionExportUrl = (id: string, revision: number) => `/api/studio/reports/${encodeURIComponent(id)}/revisions/${revision}/export.txt`;

export const metrics = (params: Record<string, string | number | undefined | null>) => api.get(`/metrics?${qs(params)}`);
export const metricContributors = (params: Record<string, string | number | undefined | null>) => api.get(`/metrics/contributors?${qs(params)}`);
export const report = (params: Record<string, string | number | undefined | null>) => api.get(`/reports?${qs(params)}`);
export const reportAnalysis = (params: Record<string, string | number | undefined | null>) => api.get(`/reports/analysis?${qs(params)}`);
// A Marine's statistics over a range (ADR-0051): one's own with no user_id, or another Marine's through one unit.
export const marineStatistics = (params: Record<string, string | undefined>) => api.get<MarineStatistics>(`/statistics?${qs(params)}`);
export const analysisPdfUrl = (params: Record<string, string | number | undefined | null>) => `/api/reports/analysis.pdf?${qs(params)}`;
export const reportDelta = (params: Record<string, string | number | undefined | null>) => api.get(`/reports/delta?${qs(params)}`);
export const reportPdfUrl = (params: Record<string, string | number | undefined | null>) => `/api/reports/pdf?${qs(params)}`;
export const reportCsvUrl = (params: Record<string, string | number | undefined | null>) => `/api/reports/csv?${qs(params)}`;
export const aiStatus = () => api.get('/ai/status');
export const aiAssist = (workflow: string, input: unknown, model?: string) => api.post('/ai/assist', { workflow, input, model });
export const maradmins = (wait = false) => api.get(`/maradmins${wait ? '?wait=1' : ''}`);
export const maradminState = (id: string, payload: unknown) => api.put(`/maradmins/${encodeURIComponent(id)}/state`, payload);
export const search = (q: string) => api.get(`/search?q=${encodeURIComponent(q)}`);
/** What a course code is listed as in the approved catalogs in use. Vantage fetches nothing to answer. */
export const lookupCourse = (code: string, signal?: AbortSignal) => request<CourseLookup>('GET', `/courses/lookup?${qs({ code })}`, undefined, { signal });

/** Fire-and-forget. keepalive lets a batch finish after the page is gone. */
export const sendEvents = (events: unknown[], keepalive = false) =>
  request('POST', '/events', { events }, keepalive ? { keepalive: true } : {});
