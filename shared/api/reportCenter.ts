import type { ReportDocument, ReportFileFormat, ReportQuery, ReportType } from '../reportCatalog.ts';

/** What the report center router (server/routes/reportCenter.ts) answers. The server checks what it sends against these. */

/** GET /api/report-center/run: the report as one document, and the files it may be drawn into. */
export type ReportRun = ReportDocument & { files: ReportFileFormat[] };

/** A saved report as the library lists it: its name and choices, never data, whose it is, and where it is shared. */
export interface ReportDefinition {
  id: string; user_id: string; unit_id: string | null; visibility: 'private' | 'unit'; name: string; type: ReportType;
  params: Partial<ReportQuery>; created_at: string; updated_at: string; mine: boolean; owner_name: string | null;
}
