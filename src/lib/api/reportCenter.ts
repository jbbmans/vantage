import type { ReportFileFormat } from '../../../shared/reportCatalog';
import type { ReportDefinition, ReportRun } from '../../../shared/api/reportCenter';
import { api, qs } from './client.ts';

export type { ReportDefinition as ReportDefinitionRow } from '../../../shared/api/reportCenter';
// The report center (ADR-0020): one document for the screen, the print page and every file; saved choices, never data.
export const runReport = (params: Record<string, string | undefined>, purpose: 'view' | 'print' = 'view') =>
  api.get<ReportRun>(`/report-center/run?${qs({ ...params, purpose })}`);
export const reportFileUrl = (params: Record<string, string | undefined>, format: ReportFileFormat) => `/api/report-center/export?${qs({ ...params, format })}`;
export const reportDefinitions = () => api.get<ReportDefinition[]>('/report-center/definitions');
export const saveReportDefinition = (body: { name: string; type: string; params: Record<string, string>; visibility?: 'private' | 'unit'; unit_id?: string | null }, id?: string) =>
  id ? api.put<ReportDefinition>(`/report-center/definitions/${encodeURIComponent(id)}`, body) : api.post<ReportDefinition>('/report-center/definitions', body);
export const deleteReportDefinition = (id: string) => api.del<void>(`/report-center/definitions/${encodeURIComponent(id)}`);
