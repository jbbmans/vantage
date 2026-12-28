import type { DraftsResponse, FormDraft, FormDraftKind } from '../../../shared/drafts';
import { api } from './client.ts';

// Every draft of the person's, wherever it is kept, and the forms they save to finish later (ADR-0030).
export const allDrafts = () => api.get<DraftsResponse>('/drafts');
export const formDraft = (id: string) => api.get<FormDraft>(`/drafts/forms/${encodeURIComponent(id)}`);
export const createFormDraft = (body: { kind: FormDraftKind; subject_id?: string | null; unit_id?: string | null; payload: Record<string, unknown> }) => api.post<FormDraft>('/drafts/forms', body);
export const updateFormDraft = (id: string, body: { payload: Record<string, unknown>; version: number }) => api.put<FormDraft>(`/drafts/forms/${encodeURIComponent(id)}`, body);
/** `version` is the one the page asking has read: a newer one saved in another window is then not discarded with it. */
export const discardFormDraft = (id: string, version?: number) => api.del<void>(`/drafts/forms/${encodeURIComponent(id)}${version ? `?draft_version=${version}` : ''}`);
