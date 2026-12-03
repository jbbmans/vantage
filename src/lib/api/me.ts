import type { LiveNotices } from '../../../shared/announcements';
import type { Ok } from '../../../shared/api/common';
import type {
  DigestPreview, EmailConfirmed, FormEdipiSaved, Identity, OtherSessionsRevoked, PasskeyAdded, PasskeyRegistrationOptions, PasskeyRemoved, Passkeys,
  PasswordChanged, ProfileSaved, Readiness, ReadinessRead, RecoveryCodes, SessionRevoked, Sessions, TotpSetup,
} from '../../../shared/api/me';
import type { NoticeGroup, NoticesResponse } from '../../../shared/notifications';
import type { ImportPlanBody, ImportReview, ImportSummary } from '../../../shared/recordTransfer';
import type { OrgResponse } from '../../../shared/types';
import type { Prefs } from '../../../shared/schemas';
import type { RequestSummary } from '../../../shared/workflowMessages';
import { api, qs, request } from './client.ts';
import type { AccessLogPage } from './common';

/**
 * What this page shows now (ADR-0053): announcements and maintenance planned ahead, each with its end, and when that
 * next changes. Always a background read: a banner on a page left open never keeps an idle session alive.
 */
export const liveNotices = (where: { org?: string; platform?: boolean } = {}, signal?: AbortSignal) =>
  request<LiveNotices>('GET', `/me/announcements?${qs({ org: where.org, platform: where.platform ? '1' : undefined })}`, undefined, { signal, headers: { 'x-vantage-background': '1' } });

export const me = () => api.get<Identity>('/me');
export const org = () => api.get<OrgResponse>('/me/org');
export const updateProfile = (payload: unknown) => api.put<ProfileSaved>('/me/profile', payload);
/** The EDIPI one's own counseling worksheets print, typed by oneself; null removes it (ADR-0033). */
export const saveFormEdipi = (edipi: string | null) => api.put<FormEdipiSaved>('/me/edipi', { edipi });
export const savePrefs = (patch: Partial<Prefs>) => api.put<Prefs>('/me/prefs', patch);
export const changePassword = (current_password: string, new_password: string) => api.post<PasswordChanged>('/me/password', { current_password, new_password });
export const mySessions = () => api.get<Sessions>('/me/sessions');
export const revokeOtherSessions = () => api.post<OtherSessionsRevoked>('/me/sessions/revoke-others');
export const revokeSession = (id: string) => api.del<SessionRevoked>(`/me/sessions/${encodeURIComponent(id)}`);
export const totpStart = () => api.post<TotpSetup>('/me/mfa/totp/start');
export const totpConfirm = (code: string) => api.post<RecoveryCodes>('/me/mfa/totp/confirm', { code });
export const totpDisable = () => api.post<Ok>('/me/mfa/totp/disable');
export const regenerateRecovery = () => api.post<RecoveryCodes>('/me/mfa/recovery/regenerate');
export const passkeys = () => api.get<Passkeys>('/me/passkeys');
export const passkeyRegisterOptions = () => api.post<PasskeyRegistrationOptions>('/me/passkeys/options');
export const passkeyRegister = (response: unknown, name: string) => api.post<PasskeyAdded>('/me/passkeys', { response, name });
export const passkeyDelete = (id: string) => api.del<PasskeyRemoved>(`/me/passkeys/${encodeURIComponent(id)}`);
export const readiness = () => api.get<ReadinessRead>('/me/readiness');
export const saveReadiness = (payload: unknown) => api.put<Readiness>('/me/readiness', payload);
export const memberReadiness = (id: string) => api.get<ReadinessRead>(`/me/readiness/${encodeURIComponent(id)}`);
/** The fitness reports the person received (ADR-0047): theirs alone, a leader reads only the ones shared. */
export interface FitnessReport {
  id: string; user_id: string; version: number; created_at: string; updated_at: string;
  period_from: string; period_to: string; occasion: string; report_type: string; grade: string; rs_label: string | null;
  marks: string | null; rpt_avg: number | null; rs_avg: number | null; rs_high: number | null;
  reports_at_processing: number | null; reports_cumulative: number | null; rv_at_processing: number | null; cum_rv_printed: number | null; shared: number;
}
export const fitnessReports = () => api.get<{ reports: FitnessReport[] }>('/me/fitness-reports');
export const saveFitnessReport = (id: string | null, body: Record<string, unknown>) => (id
  ? api.put<FitnessReport>(`/me/fitness-reports/${encodeURIComponent(id)}`, body)
  : api.post<FitnessReport>('/me/fitness-reports', body));
export const deleteFitnessReport = (id: string) => api.del<Ok>(`/me/fitness-reports/${encodeURIComponent(id)}`);
export const memberFitnessReports = (id: string) => api.get<{ reports: FitnessReport[]; shared_only: boolean }>(`/me/readiness/${encodeURIComponent(id)}/fitness-reports`);
/**
 * Notices (ADR-0031), newest first, `limit` at a time; `cursor` is the previous page's `next_cursor`. Polled in the
 * background, so it is marked as such: a poll must not keep an idle session alive.
 */
export interface NoticeQuery { limit?: number; cursor?: string | null; filter?: 'all' | 'unread'; group?: NoticeGroup | null }
export const notifications = (q: NoticeQuery | number = {}) => {
  const o: NoticeQuery = typeof q === 'number' ? { limit: q } : q;
  const qs = new URLSearchParams({ limit: String(o.limit ?? 40) });
  if (o.cursor) qs.set('cursor', o.cursor);
  if (o.filter === 'unread') qs.set('filter', 'unread');
  if (o.group) qs.set('group', o.group);
  return request<NoticesResponse>('GET', `/me/notifications?${qs}`, undefined, { headers: { 'x-vantage-background': '1' } });
};
export const markRead = (id: string) => api.put<Ok>(`/me/notifications/${encodeURIComponent(id)}/read`);
export const markAllRead = (group?: NoticeGroup | null) => api.post<{ ok: true; updated: number }>('/me/notifications/read-all', group ? { group } : {});
/** Questions and review requests asked of the reader, and those they asked (ADR-0031). */
export const myRequests = () => request<{ asked_of_you: RequestSummary[]; you_asked: RequestSummary[] }>('GET', '/me/requests', undefined, { headers: { 'x-vantage-background': '1' } });
export interface MyAccessRow { seq: number; id: string; action: string; entity: string | null; entity_id: string | null; detail: string | null; at: string; first_name: string | null; last_name: string | null; rank_abbr: string | null }
export const myAudit = (before?: number | null) => api.get<AccessLogPage<MyAccessRow>>(`/me/audit${before ? `?before=${before}` : ''}`);
/**
 * The reader's own activity: what they did, and what happened on their account with nobody signed in (`by: 'account'`).
 * Filtered by category, action and UTC days as the audit trails are. No address, no unit or Unit Instance field and no
 * id of anyone is in it; an entry's words may still name a unit.
 */
export interface MyActivityRow { seq: number; id: string; at: string; action: string; category: string | null; entity: string | null; detail: string | null; by: 'you' | 'account' }
export interface MyActivityFilter { category?: string; action?: string; from?: string; to?: string }
export const myActivity = (filter: MyActivityFilter = {}, before?: number | null) => {
  const qs = new URLSearchParams(Object.entries(filter).filter((e): e is [string, string] => Boolean(e[1])));
  if (before) qs.set('before', String(before));
  const query = qs.toString();
  return api.get<AccessLogPage<MyActivityRow>>(`/me/activity${query ? `?${query}` : ''}`);
};
export const digestPreview = () => api.get<DigestPreview>('/me/digest/preview');
export const digestSendNow = () => api.post<Ok>('/me/digest/send-now');
export const emailVerify = (email: string) => api.post<Ok>('/me/email/verify', { email });
export const emailConfirm = (token: string) => api.post<EmailConfirmed>('/me/email/confirm', { token });
export const myExportUrl = (format: 'zip' | 'json' | 'xlsx' | 'csv', sections?: string[]) => `/api/me/export?format=${format}${sections?.length ? `&sections=${sections.map(encodeURIComponent).join(',')}` : ''}`;
// Importing records (ADR-0019): staged, reviewed and corrected, then written in one go, and undone once.
export const stageRecordImport = (file: File) =>
  request<ImportReview>('POST', '/me/imports', file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-filename': file.name.replace(/[^\x20-\x7e]/g, '_').slice(0, 255) } });
export const recordImports = () => api.get<{ imports: ImportSummary[] }>('/me/imports');
export const planRecordImport = (id: string, plan: ImportPlanBody) => api.put<ImportReview>(`/me/imports/${encodeURIComponent(id)}`, plan);
export const commitRecordImport = (id: string, plan: ImportPlanBody & { expected?: { new: number; update: number } }) => api.post<ImportReview>(`/me/imports/${encodeURIComponent(id)}/commit`, plan);
export const undoRecordImport = (id: string) => api.post<ImportReview>(`/me/imports/${encodeURIComponent(id)}/undo`);
export const cancelRecordImport = (id: string) => request<Ok>('DELETE', `/me/imports/${encodeURIComponent(id)}`);
