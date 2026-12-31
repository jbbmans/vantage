import type { AttachmentDetails, AttachmentRow, AttachmentsResponse } from '../../../shared/attachments';
import type { CounselingDocument, CounselingField, CounselingRevisions } from '../../../shared/counseling';
import type { DutyReviewAction, DutyReviewHistory } from '../../../shared/dutyReview';
import type { LineageResponse, LineageTable, MovableTable, MoveUndone, RecordMoved } from '../../../shared/recordKinds';
import type { RecordRows } from '../../../shared/types';
import type { Ok } from '../../../shared/api/common';
import type { ActivityImportResult, GoalContributor, OkId, RecordRead } from '../../../shared/api/records';
import type { Discussion, DiscussionEntry, RequestAnswered, RequestKind, SpeakersResponse, Told } from '../../../shared/workflowMessages';
import { api, request } from './client.ts';

export const STORES = ['activities', 'projects', 'tasks', 'goals', 'trainings', 'awards', 'counselings', 'duties'] as const;
export type Store = (typeof STORES)[number];
export const getRecord = <S extends Store>(store: S, id: string) => api.get<RecordRead<S>>(`/records/${store}/${encodeURIComponent(id)}`);
/** A form sent from its saved draft names it, and the version its sender read, so its route removes it (ADR-0030). */
export type DraftRef = { id: string; version: number };
export const fromDraft = (d?: DraftRef | null) => (d ? `?draft=${encodeURIComponent(d.id)}&draft_version=${d.version}` : '');
/** `name` is the one its form sends every try under, where the form keeps one (ADR-0026); otherwise the same words sent again are known for it. */
export const createRecord = <S extends Store>(store: S, data: unknown, draft?: DraftRef | null, name?: string) =>
  request<RecordRows[S]>('POST', `/records/${store}${fromDraft(draft)}`, data ?? {}, name ? { headers: { 'idempotency-key': name } } : {});
/** An entry that waited on this device. Sent in the background, it never keeps an idle session alive. */
export const sendQueuedActivity = (data: unknown, background: boolean) => request<RecordRows['activities']>('POST', '/records/activities', data, background ? { headers: { 'x-vantage-background': '1' } } : {});
export const updateRecord = <S extends Store>(store: S, id: string, patch: unknown) => api.put<RecordRows[S]>(`/records/${store}/${encodeURIComponent(id)}`, patch);
export const deleteRecord = (store: Store, id: string) => api.del<OkId>(`/records/${store}/${encodeURIComponent(id)}`);
export const restoreRecord = <S extends Store>(store: S, id: string) => api.post<RecordRows[S]>(`/records/${store}/${encodeURIComponent(id)}/restore`);
export const importActivities = (rows: unknown[]) => api.post<ActivityImportResult>('/records/activities/import', { rows });
// A counseling's workflow (ADR-0027): each step against the version its reader saw. The Marine acknowledges the text they
// read; an amendment says why; its history and worksheet are read from what is stored, and the PDF is drawn from it.
export type CounselingStep = 'share' | 'withdraw' | 'finalize' | 'acknowledge';
export const counselingStep = (id: string, step: CounselingStep, version: number) => api.post<RecordRows['counselings']>(`/records/counselings/${encodeURIComponent(id)}/${step}`, { version });
export type CounselingAmendment = Partial<Record<CounselingField, string | null>> & { version: number; reason: string };
export const amendCounseling = (id: string, body: CounselingAmendment) => api.post<RecordRows['counselings']>(`/records/counselings/${encodeURIComponent(id)}/amend`, body);
export const counselingRevisions = (id: string) => api.get<CounselingRevisions>(`/records/counselings/${encodeURIComponent(id)}/revisions`);
export const counselingWorksheet = (id: string, opts: { revision?: number | null; purpose?: 'view' | 'print' } = {}) =>
  api.get<CounselingDocument>(`/records/counselings/${encodeURIComponent(id)}/worksheet${opts.revision || opts.purpose === 'print' ? `?${[opts.revision ? `revision=${opts.revision}` : '', opts.purpose === 'print' ? 'purpose=print' : ''].filter(Boolean).join('&')}` : ''}`);
export const counselingPdfUrl = (id: string, revision?: number | null) => `/api/records/counselings/${encodeURIComponent(id)}/export?format=pdf${revision ? `&revision=${revision}` : ''}`;
export const counselingPrintUrl = (id: string, opts: { revision?: number | null; autoprint?: boolean } = {}) =>
  `/career/counseling/${encodeURIComponent(id)}/print${opts.revision || opts.autoprint ? `?${[opts.revision ? `revision=${opts.revision}` : '', opts.autoprint ? 'autoprint=1' : ''].filter(Boolean).join('&')}` : ''}`;
export const attachments = (store: Store, id: string) => api.get<AttachmentsResponse>(`/records/${store}/${encodeURIComponent(id)}/attachments`);
/** What a file is and what it shows travel beside its name, as headers: the body is the file itself (ADR-0025). */
export const uploadAttachment = (store: Store, id: string, file: File, details: AttachmentDetails = {}) => request<AttachmentRow>('POST', `/records/${store}/${encodeURIComponent(id)}/attachments`, file, {
  headers: {
    'content-type': file.type || 'application/octet-stream', 'x-vantage-filename': encodeURIComponent(file.name),
    ...(details.kind ? { 'x-vantage-evidence-kind': details.kind } : {}),
    ...(details.description ? { 'x-vantage-description': encodeURIComponent(details.description) } : {}),
  },
});
export const updateAttachment = (store: Store, id: string, attachmentId: string, details: AttachmentDetails) => api.put<AttachmentRow>(`/records/${store}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`, details);
export const deleteAttachment = (store: Store, id: string, attachmentId: string) => api.del<Ok>(`/records/${store}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`);
export const attachmentUrl = (store: Store, id: string, attachmentId: string) => `/api/records/${store}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`;

// Moving an entry to the record type it belongs in, and back (ADR-0015). Its owner's alone.
export const moveRecord = (store: MovableTable, id: string, body: { to: LineageTable; fields?: Record<string, unknown>; reason?: string | null; version?: number }) =>
  api.post<RecordMoved>(`/records/${store}/${encodeURIComponent(id)}/move`, body);
export const undoMove = (store: LineageTable, id: string) => api.post<MoveUndone>(`/records/${store}/${encodeURIComponent(id)}/undo-move`);
export const recordLineage = (store: LineageTable, id: string) => api.get<LineageResponse>(`/records/${store}/${encodeURIComponent(id)}/lineage`);
export const keepAsActivity = (id: string) => api.post<OkId>(`/records/activities/${encodeURIComponent(id)}/keep`);
export const addComment = (store: Store, id: string, body: string) => api.post<DiscussionEntry & Told>(`/records/${store}/${encodeURIComponent(id)}/comments`, { body });

/**
 * A discussion's home (ADR-0031): a record, or a work case. A case takes questions and review requests, never free
 * comments; its notes are its own sealed history.
 */
export type DiscussionHost = { kind: 'record'; table: Store; id: string } | { kind: 'work'; id: string };
const discussionBase = (h: DiscussionHost) => (h.kind === 'work' ? `/work/items/${encodeURIComponent(h.id)}` : `/records/${h.table}/${encodeURIComponent(h.id)}`);
export const discussion = (h: DiscussionHost) => api.get<Discussion>(`${discussionBase(h)}/comments`);
export const askRequest = (h: DiscussionHost, body: { kind: RequestKind; addressee_id: string; body: string }) => api.post<DiscussionEntry>(`${discussionBase(h)}/requests`, body);
export const answerRequest = (h: DiscussionHost, requestId: string, body: { outcome?: 'looks_right' | 'needs_changes'; body?: string }) =>
  api.post<RequestAnswered>(`${discussionBase(h)}/requests/${encodeURIComponent(requestId)}/answer`, body);
export const withdrawRequest = (h: DiscussionHost, requestId: string) => api.post<DiscussionEntry>(`${discussionBase(h)}/requests/${encodeURIComponent(requestId)}/withdraw`);
/**
 * Who may be named or asked on it: up to ten, by rank and name, matching `q`. With a request kind, only those who may be
 * asked that: on a duty, a review goes only to someone who may decide it, never its Marine.
 */
export const discussionPeople = (h: DiscussionHost, q: string, kind?: RequestKind) =>
  api.get<SpeakersResponse>(`${discussionBase(h)}/people?q=${encodeURIComponent(q)}${kind ? `&kind=${encodeURIComponent(kind)}` : ''}`);
export const editComment = (store: Store, id: string, commentId: string, body: string) => api.put<DiscussionEntry & Told>(`/records/${store}/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`, { body });
export const deleteComment = (store: Store, id: string, commentId: string) => api.del<Ok>(`/records/${store}/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`);
export const goalContributors = (id: string) => api.get<GoalContributor[]>(`/records/goals/${encodeURIComponent(id)}/contributors`);
export const recordExportUrl = (table: string, id: string, format: 'json' | 'csv' | 'zip') => `/api/records/${encodeURIComponent(table)}/${encodeURIComponent(id)}/export?format=${format}`;
// Reviewing duty (ADR-0024): one decision on one duty as the reader saw it, its review history, and the duty waiting for the reader's decision.
export interface DutyReviewBody { action: DutyReviewAction; version: number; reason?: string | null; points?: number | string | null }
export const reviewDuty = (id: string, body: DutyReviewBody) => api.post<RecordRows['duties']>(`/records/duties/${encodeURIComponent(id)}/review`, body);
export const dutyReviews = (id: string) => api.get<DutyReviewHistory>(`/records/duties/${encodeURIComponent(id)}/reviews`);
