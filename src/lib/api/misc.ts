import type { CourseLookup } from '../../../shared/courses';
import type { Comparison } from '../../../shared/delta';
import type { MarineStatistics } from '../../../shared/marineStatistics';
import type {
  AiAssistResult, AiStatus, AnalysisReport, IngestResult, MaradminDetail, MaradminList, MaradminMark, MetricContributorList, MetricsReport, Report, ReportDraft,
  ReportDraftPage, ReportDraftView, SavedRevision, SearchResults,
} from '../../../shared/api/misc';
import { api, qs, request } from './client.ts';

export type { ReportDraft as ReportDraftRow, ReportDraftPage } from '../../../shared/api/misc';
export const listReportDrafts = (before?: string | null) => api.get<ReportDraftPage>(`/studio/reports${before ? `?${qs({ before })}` : ''}`);
export const createReportDraft = (body: Record<string, unknown>) => api.post<ReportDraft>('/studio/reports', body);
export const reportDraft = (id: string) => api.get<ReportDraftView>(`/studio/reports/${encodeURIComponent(id)}`);
export const saveReportRevision = (id: string, body: Record<string, unknown>) => api.post<SavedRevision>(`/studio/reports/${encodeURIComponent(id)}/revisions`, body);
export const reportRevisionExportUrl = (id: string, revision: number) => `/api/studio/reports/${encodeURIComponent(id)}/revisions/${revision}/export.txt`;

export const metrics = (params: Record<string, string | number | undefined | null>) => api.get<MetricsReport>(`/metrics?${qs(params)}`);
export const metricContributors = (params: Record<string, string | number | undefined | null>) => api.get<MetricContributorList>(`/metrics/contributors?${qs(params)}`);
export const report = (params: Record<string, string | number | undefined | null>) => api.get<Report>(`/reports?${qs(params)}`);
export const reportAnalysis = (params: Record<string, string | number | undefined | null>) => api.get<AnalysisReport>(`/reports/analysis?${qs(params)}`);
// A Marine's statistics over a range (ADR-0051): one's own with no user_id, or another Marine's through one unit.
export const marineStatistics = (params: Record<string, string | undefined>) => api.get<MarineStatistics>(`/statistics?${qs(params)}`);
export const analysisPdfUrl = (params: Record<string, string | number | undefined | null>) => `/api/reports/analysis.pdf?${qs(params)}`;
export const reportDelta = (params: Record<string, string | number | undefined | null>) => api.get<Comparison>(`/reports/delta?${qs(params)}`);
export const reportPdfUrl = (params: Record<string, string | number | undefined | null>) => `/api/reports/pdf?${qs(params)}`;
export const reportCsvUrl = (params: Record<string, string | number | undefined | null>) => `/api/reports/csv?${qs(params)}`;
export const aiStatus = () => api.get<AiStatus>('/ai/status');
export const aiAssist = (workflow: string, input: unknown, model?: string) => api.post<AiAssistResult>('/ai/assist', { workflow, input, model });
export const maradmins = (wait = false) => api.get<MaradminList>(`/maradmins${wait ? '?wait=1' : ''}`);
export const maradmin = (id: string) => api.get<MaradminDetail>(`/maradmins/${encodeURIComponent(id)}`);
export const maradminState = (id: string, payload: unknown) => api.put<MaradminMark>(`/maradmins/${encodeURIComponent(id)}/state`, payload);
export const search = (q: string) => api.get<SearchResults>(`/search?q=${encodeURIComponent(q)}`);
/** What a course code is listed as in the approved catalogs in use. Vantage fetches nothing to answer. */
export const lookupCourse = (code: string, signal?: AbortSignal) => request<CourseLookup>('GET', `/courses/lookup?${qs({ code })}`, undefined, { signal });

/**
 * Fire-and-forget. keepalive lets a batch finish after the page is gone. A batch goes by the clock, and can count what
 * the page did with nobody there, so it never keeps an idle session alive: IdleGuard reports the person's own input.
 */
export const sendEvents = (events: unknown[], keepalive = false) =>
  request<IngestResult>('POST', '/events', { events }, { keepalive, headers: { 'x-vantage-background': '1' } });
