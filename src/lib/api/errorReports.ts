import type {
  ComparisonResult, Drill, DrillGroup, DrillResult, ErrorReportChoices, ErrorReportPreview, ErrorReportsOverview, FiledSnapshot, FilingPlan, LastLayout, RefusedRows, SeriesHistory, SnapshotSummary,
} from '../../../shared/errorReports';
import { api, qs } from './client.ts';

// Financial error reports (ADR-0021): filed from an uploaded report, kept as filed, compared report to report.
export type { FilingPlan as ErrorFilingPlan } from '../../../shared/errorReports';
export interface ErrorComparisonQuery { unit_id: string; type_id: string; snapshot?: string; against?: string }
export const errorReports = (unitId: string) => api.get<ErrorReportsOverview>(`/error-reports?${qs({ unit_id: unitId })}`);
export const errorReportChoices = (unitId: string) => api.get<ErrorReportChoices>(`/error-reports/choices?${qs({ unit_id: unitId })}`);
export const errorReportLayout = (unitId: string, typeId: string) => api.get<LastLayout>(`/error-reports/layout?${qs({ unit_id: unitId, type_id: typeId })}`);
export const previewErrorReport = (plan: FilingPlan) => api.post<ErrorReportPreview>('/error-reports/preview', plan);
export const fileErrorReport = (plan: FilingPlan) => api.post<FiledSnapshot>('/error-reports/snapshots', plan);
export const errorReportRefused = (id: string) => api.get<RefusedRows>(`/error-reports/snapshots/${encodeURIComponent(id)}/refused`);
export const withdrawErrorReport = (id: string, reason: string) => api.post<SnapshotSummary>(`/error-reports/snapshots/${encodeURIComponent(id)}/withdraw`, { reason });
export const errorComparison = (q: ErrorComparisonQuery) => api.get<ComparisonResult | SeriesHistory>(`/error-reports/series?${qs({ ...q })}`);
export const errorDrill = (q: ErrorComparisonQuery & { drill: Drill; group?: DrillGroup; value?: string; offset?: number; limit?: number }) => api.get<DrillResult>(`/error-reports/rows?${qs({ ...q })}`);
