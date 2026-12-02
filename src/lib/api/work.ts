import type { BulkWorkInput, BulkWorkResponse, HandoffCandidate } from '../../../shared/bulkWork';
import type { WorkItemDetail, WorkloadResponse } from '../../../shared/caseView';
import { api, qs, request } from './client.ts';

export const uploadSource = (file: File, opts: { unitId: string | null; visibility: 'private' | 'unit' }) =>
  request('POST', '/work/sources', file, {
    headers: {
      'content-type': file.type || 'application/octet-stream',
      'x-filename': file.name.replace(/[^\x20-\x7e]/g, '_').slice(0, 255),
      'x-unit-id': opts.unitId || '',
      'x-visibility': opts.visibility,
    },
  });
export const inspectSource = (id: string) => api.get(`/work/sources/${encodeURIComponent(id)}`);
export const previewImport = (plan: unknown) => api.post('/work/imports/preview', plan);
export const runImport = (plan: unknown, idempotencyKey: string) => request('POST', '/work/imports', plan, { headers: { 'idempotency-key': idempotencyKey } });
export const listWorkItems = (params: Record<string, string | number | undefined | null>, options: { background?: boolean; signal?: AbortSignal } = {}) =>
  request('GET', `/work/items?${qs(params)}`, undefined, { signal: options.signal, ...(options.background ? { headers: { 'x-vantage-background': '1' } } : {}) });
export const workItem = (id: string) => api.get<WorkItemDetail>(`/work/items/${encodeURIComponent(id)}`);
export const claimWorkItem = (id: string, version: number) => api.post(`/work/items/${encodeURIComponent(id)}/claim`, { version });
export const releaseWorkItem = (id: string, version: number) => api.post(`/work/items/${encodeURIComponent(id)}/release`, { version });
export const previewBulkWork = (body: BulkWorkInput) => api.post<BulkWorkResponse>('/work/bulk/preview', body);
export const runBulkWork = (body: BulkWorkInput, key: string) => request<BulkWorkResponse>('POST', '/work/bulk', body, { headers: { 'idempotency-key': key } });
export const bulkHandoffCandidates = (ids: string[]) => api.post<HandoffCandidate[]>('/work/bulk/candidates', { ids });
export const patchWorkItem = (id: string, patch: Record<string, unknown>) => request('PATCH', `/work/items/${encodeURIComponent(id)}`, patch);
export const createWorkItem = (body: Record<string, unknown>) => api.post('/work/items', body);
export const recordWorkAction = (id: string, body: Record<string, unknown>, idempotencyKey: string) =>
  request('POST', `/work/items/${encodeURIComponent(id)}/actions`, body, { headers: { 'idempotency-key': idempotencyKey } });
export const listWorkViews = () => api.get('/work/views');
export const saveWorkView = (body: Record<string, unknown>) => api.post('/work/views', body);
export const deleteWorkView = (id: string) => request('DELETE', `/work/views/${encodeURIComponent(id)}`);

const itemPath = (id: string) => `/work/items/${encodeURIComponent(id)}`;
export const recordEntry = (id: string, body: Record<string, unknown>, idempotencyKey: string) =>
  request('POST', `${itemPath(id)}/entries`, body, { headers: { 'idempotency-key': idempotencyKey } });
export const changeStage = (id: string, body: Record<string, unknown>) => api.post(`${itemPath(id)}/stage`, body);
export const handOffWork = (id: string, body: Record<string, unknown>) => api.post(`${itemPath(id)}/handoff`, body);
export const calculateCase = (id: string, step?: string | null) => api.post(`${itemPath(id)}/calculate`, step ? { step } : {});
export const applyProcedure = (id: string, key: string) => api.post(`${itemPath(id)}/procedure`, { key });
export const validateCaseExample = (id: string, body: { text: string; section?: string | null }) => api.post(`${itemPath(id)}/example`, body);
export const withdrawCaseExample = (id: string, reason: string) => api.post(`${itemPath(id)}/example/withdraw`, { reason });
export const procedureSuggestion = (id: string) => api.get(`${itemPath(id)}/suggestion`);
export const workload = (unitId: string, params: Record<string, string | undefined> = {}) => api.get<WorkloadResponse>(`/work/workload?${qs({ unit_id: unitId, ...params })}`);
export const handoffCandidates = (id: string) => api.get(`${itemPath(id)}/handoff-candidates`);
