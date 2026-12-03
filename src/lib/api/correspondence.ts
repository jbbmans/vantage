import { api, qs, request } from './client.ts';
import type {
  AuthorizationStart, ConnectorAuthorization, ConnectorDisconnected, ConnectorsResponse, ConnectorView, ContactRow, ImportResult,
  SyncResult, ThreadDetail, ThreadLinkResult, ThreadMessageRow, ThreadPage, ThreadRow, ThreadSummary,
} from '../../../shared/api/correspondence';

export type { AuthorizationPlan, ContactRow, ThreadMessage, ThreadPage, ThreadSummary } from '../../../shared/api/correspondence';

/** What narrows the thread list. The server ANDs each with what the reader may read, so none of them widens it. */
export interface ThreadListFilters {
  state?: string; due?: '1'; mine?: '1'; q?: string;
  unit_id?: string; contact_id?: string; work_item_id?: string; exclude_item?: string;
  /** How many a page holds: 50 unless asked for fewer, 100 at most. */
  limit?: number;
}

export const listContacts = () => api.get<ContactRow[]>('/correspondence/contacts');
export const createContact = (body: Record<string, unknown>) => api.post<ContactRow>('/correspondence/contacts', body);
export const updateContact = (id: string, body: Record<string, unknown>) => api.put<ContactRow>(`/correspondence/contacts/${encodeURIComponent(id)}`, body);
/** One page of the threads the reader may read; `cursor` is the `next` of the page before. */
export const listThreads = (filters: ThreadListFilters = {}, cursor?: string | null) => api.get<ThreadPage>(`/correspondence/threads?${qs({ ...filters, cursor })}`);
export const createThread = (body: Record<string, unknown>) => api.post<ThreadRow>('/correspondence/threads', body);
export const threadDetail = (id: string) => api.get<ThreadDetail>(`/correspondence/threads/${encodeURIComponent(id)}`);
export const setThreadState = (id: string, body: Record<string, unknown>) => api.post<ThreadRow>(`/correspondence/threads/${encodeURIComponent(id)}/state`, body);
export const addThreadMessage = (id: string, body: Record<string, unknown>) => api.post<ThreadMessageRow>(`/correspondence/threads/${encodeURIComponent(id)}/messages`, body);
export const linkThreadWork = (id: string, workItemIds: string[]) => api.post<ThreadLinkResult>(`/correspondence/threads/${encodeURIComponent(id)}/links`, { work_item_ids: workItemIds });
export const unlinkThreadWork = (id: string, workItemId: string) => request<void>('DELETE', `/correspondence/threads/${encodeURIComponent(id)}/links/${encodeURIComponent(workItemId)}`);
/** A piece of work's threads, as one list of at most ITEM_THREADS_SHOWN. */
export const threadsForItem = (workItemId: string) => api.get<ThreadSummary[]>(`/correspondence/items/${encodeURIComponent(workItemId)}/threads`);
export const importEmail = (file: File, opts: { threadId?: string | null; unitId: string | null; visibility: 'private' | 'unit'; contactId?: string | null; direction?: 'inbound' | 'outbound' }) =>
  request<ImportResult>('POST', '/correspondence/messages/import', file, {
    headers: {
      'content-type': 'message/rfc822',
      'x-thread-id': opts.threadId || '',
      'x-unit-id': opts.unitId || '',
      'x-visibility': opts.visibility,
      'x-contact-id': opts.contactId || '',
      'x-direction': opts.direction || 'inbound',
    },
  });
export const listConnectors = () => api.get<ConnectorsResponse>('/correspondence/connectors');
export const createConnector = (body: Record<string, unknown>) => api.post<ConnectorView>('/correspondence/connectors', body);
export const connectorAuthorization = (id: string) => api.get<ConnectorAuthorization>(`/correspondence/connectors/${encodeURIComponent(id)}/authorization`);
export const deleteConnector = (id: string) => request<void>('DELETE', `/correspondence/connectors/${encodeURIComponent(id)}`);
export const authorizeConnector = (id: string) => api.post<AuthorizationStart>(`/correspondence/connectors/${encodeURIComponent(id)}/authorize`, {});
export const disconnectConnector = (id: string) => api.post<ConnectorDisconnected>(`/correspondence/connectors/${encodeURIComponent(id)}/disconnect`, {});
export const syncConnector = (id: string, body: Record<string, unknown> = {}) => api.post<SyncResult>(`/correspondence/connectors/${encodeURIComponent(id)}/sync`, body);
