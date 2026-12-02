import type { ReportDocument, ReportFileFormat } from '../../../shared/reportCatalog';
import { api, qs } from './client.ts';

/** A saved report as the library lists it: its name and choices, whose it is, and where it is shared. */
export interface ReportDefinitionRow { id: string; user_id: string; name: string; type: string; params: Record<string, string>; visibility: 'private' | 'unit'; unit_id: string | null; owner_name: string | null; mine: boolean; created_at: string; updated_at: string }
// The report center (ADR-0020): one document for the screen, the print page and every file; saved choices, never data.
export const runReport = (params: Record<string, string | undefined>, purpose: 'view' | 'print' = 'view') =>
  api.get<ReportDocument & { files: ReportFileFormat[] }>(`/report-center/run?${qs({ ...params, purpose })}`);
export const reportFileUrl = (params: Record<string, string | undefined>, format: ReportFileFormat) => `/api/report-center/export?${qs({ ...params, format })}`;
export const reportDefinitions = () => api.get<ReportDefinitionRow[]>('/report-center/definitions');
export const saveReportDefinition = (body: { name: string; type: string; params: Record<string, string>; visibility?: 'private' | 'unit'; unit_id?: string | null }, id?: string) =>
  id ? api.put<ReportDefinitionRow>(`/report-center/definitions/${encodeURIComponent(id)}`, body) : api.post<ReportDefinitionRow>('/report-center/definitions', body);
export const deleteReportDefinition = (id: string) => api.del(`/report-center/definitions/${encodeURIComponent(id)}`);
