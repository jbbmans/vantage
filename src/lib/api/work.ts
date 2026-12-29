import type { BulkWorkInput, BulkWorkResponse, HandoffCandidate } from '../../../shared/bulkWork';
import type { WorkItemDetail, WorkItemRow, WorkItemView, WorkloadResponse } from '../../../shared/caseView';
import type { GuidanceRecord } from '../../../shared/caseGuidance';
import type { FeedbackVerdict } from '../../../shared/caseDiagnosis';
import type { DiagnosisFeedbackResponse } from '../../../shared/diagnosisFeedback';
import type {
  CaseEntryResult, ClearQueuePreview, DeletedWork, DeleteWorkResult, RestoreWorkResult, ImportJobResult, PreviewResult, ProcedureSuggestion, SourceFileRow, SourceInspection, WorkActionResult, WorkEventRow,
  WorkItemList, WorkView, WorkViewRow,
} from '../../../shared/api/work';
import { BULK_DELETE_LIMIT } from '../../../shared/bulkWork.ts';
import { api, errorText, qs, request } from './client.ts';

export const uploadSource = (file: File, opts: { unitId: string | null; visibility: 'private' | 'unit' }) =>
  request<SourceFileRow>('POST', '/work/sources', file, {
    headers: {
      'content-type': file.type || 'application/octet-stream',
      'x-filename': file.name.replace(/[^\x20-\x7e]/g, '_').slice(0, 255),
      'x-unit-id': opts.unitId || '',
      'x-visibility': opts.visibility,
    },
  });
export const inspectSource = (id: string) => api.get<SourceInspection>(`/work/sources/${encodeURIComponent(id)}`);
export const previewImport = (plan: unknown) => api.post<PreviewResult>('/work/imports/preview', plan);
export const runImport = (plan: unknown, idempotencyKey: string) => request<ImportJobResult>('POST', '/work/imports', plan, { headers: { 'idempotency-key': idempotencyKey } });
export const listWorkItems = (params: Record<string, string | number | undefined | null>, options: { background?: boolean; signal?: AbortSignal } = {}) =>
  request<WorkItemList>('GET', `/work/items?${qs(params)}`, undefined, { signal: options.signal, ...(options.background ? { headers: { 'x-vantage-background': '1' } } : {}) });
export const workItem = (id: string) => api.get<WorkItemDetail>(`/work/items/${encodeURIComponent(id)}`);
export const claimWorkItem = (id: string, version: number) => api.post<WorkItemView>(`/work/items/${encodeURIComponent(id)}/claim`, { version });
export const releaseWorkItem = (id: string, version: number) => api.post<WorkItemView>(`/work/items/${encodeURIComponent(id)}/release`, { version });
export const previewBulkWork = (body: BulkWorkInput) => api.post<BulkWorkResponse>('/work/bulk/preview', body);
export const runBulkWork = (body: BulkWorkInput, key: string) => request<BulkWorkResponse>('POST', '/work/bulk', body, { headers: { 'idempotency-key': key } });
export const bulkHandoffCandidates = (ids: string[]) => api.post<HandoffCandidate[]>('/work/bulk/candidates', { ids });
export const patchWorkItem = (id: string, patch: Record<string, unknown>) => request<WorkItemView>('PATCH', `/work/items/${encodeURIComponent(id)}`, patch);
export const createWorkItem = (body: Record<string, unknown>) => api.post<WorkItemView>('/work/items', body);
export const recordWorkAction = (id: string, body: Record<string, unknown>, idempotencyKey: string) =>
  request<WorkActionResult>('POST', `/work/items/${encodeURIComponent(id)}/actions`, body, { headers: { 'idempotency-key': idempotencyKey } });
export const listWorkViews = () => api.get<WorkView[]>('/work/views');
export const saveWorkView = (body: Record<string, unknown>) => api.post<WorkViewRow>('/work/views', body);
export const deleteWorkView = (id: string) => request<void>('DELETE', `/work/views/${encodeURIComponent(id)}`);

const itemPath = (id: string) => `/work/items/${encodeURIComponent(id)}`;
export const recordEntry = (id: string, body: Record<string, unknown>, idempotencyKey: string) =>
  request<CaseEntryResult>('POST', `${itemPath(id)}/entries`, body, { headers: { 'idempotency-key': idempotencyKey } });
export const changeStage = (id: string, body: Record<string, unknown>) => api.post<WorkItemRow>(`${itemPath(id)}/stage`, body);
/** A case as it stood before it was closed: what the Undo on "is done" puts back. */
export interface BeforeClose { stage?: string | null; waiting_category?: string | null; blocked_reason?: string | null }
/** Whether a close can be undone from its notice: the case was open, at a stage the list knows. */
export const canUndoClose = (before: BeforeClose) => Boolean(before.stage) && before.stage !== 'resolved' && before.stage !== 'not_applicable';
/**
 * Takes back a close the same person made moments ago. The case returns to the stage it was closed from, and what the
 * close closed (questions still open on it, the notice to its holder) comes back with it. `version` is the case's
 * version after the close.
 */
export const undoClose = (id: string, version: number, before: BeforeClose) => changeStage(id, {
  stage: before.stage, version, undo: true,
  waiting_category: before.stage === 'waiting' ? before.waiting_category ?? null : null,
  reason: before.stage === 'blocked' ? before.blocked_reason ?? null : null,
});
/** Deletes the named cases, or every case in the reader's queue they may delete; each can be restored for 30 days. */
export const deleteWorkItems = (body: { ids: string[] } | { all: true }) => api.post<DeleteWorkResult>('/work/items/delete', body);
/** What deleting every case in the reader's queue would take: asked before the question that confirms it. */
export const clearQueuePreview = () => api.get<ClearQueuePreview>('/work/clearable');
export const restoreWorkItem = (id: string) => api.post<WorkItemRow>(`${itemPath(id)}/restore`, {});
/**
 * Restores deleted cases, however many are named: clearing a queue has no limit and one restore request does, so they go
 * a request at a time and the answers are added together. When a later request fails, what came back before it is still
 * reported, and the cases it left deleted are refused with its reason.
 */
export async function restoreWorkItems(ids: string[]): Promise<RestoreWorkResult> {
  const result: RestoreWorkResult = { restored: [], refused: [] };
  for (let from = 0; from < ids.length; from += BULK_DELETE_LIMIT) {
    try {
      const part = await api.post<RestoreWorkResult>('/work/items/restore', { ids: ids.slice(from, from + BULK_DELETE_LIMIT) });
      result.restored = result.restored.concat(part.restored);
      result.refused = result.refused.concat(part.refused);
    } catch (e) {
      if (!from) throw e;
      const reason = errorText(e);
      result.refused = result.refused.concat(ids.slice(from).map((id) => ({ id, reason })));
      break;
    }
  }
  return result;
}
export const listDeletedWork = () => api.get<DeletedWork>('/work/deleted');
export const handOffWork = (id: string, body: Record<string, unknown>) => api.post<WorkItemRow>(`${itemPath(id)}/handoff`, body);
export const calculateCase = (id: string, step?: string | null) => api.post<WorkEventRow>(`${itemPath(id)}/calculate`, step ? { step } : {});
export const applyProcedure = (id: string, key: string) => api.post<WorkItemRow>(`${itemPath(id)}/procedure`, { key });
export const validateCaseExample = (id: string, body: { text: string; section?: string | null }) => api.post<GuidanceRecord>(`${itemPath(id)}/example`, body);
export const withdrawCaseExample = (id: string, reason: string) => api.post<GuidanceRecord>(`${itemPath(id)}/example/withdraw`, { reason });
export const giveDiagnosisFeedback = (id: string, body: { key: string; verdict: FeedbackVerdict; note?: string | null }) =>
  api.post<DiagnosisFeedbackResponse>(`${itemPath(id)}/diagnosis-feedback`, body);
export const procedureSuggestion = (id: string) => api.get<ProcedureSuggestion>(`${itemPath(id)}/suggestion`);
export const workload = (unitId: string, params: Record<string, string | undefined> = {}) => api.get<WorkloadResponse>(`/work/workload?${qs({ unit_id: unitId, ...params })}`);
export const handoffCandidates = (id: string) => api.get<HandoffCandidate[]>(`${itemPath(id)}/handoff-candidates`);
