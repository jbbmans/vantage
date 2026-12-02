import type { Announcement, ScheduledMaintenance } from '../../../shared/announcements';
import type { CourseEntry, CourseSourceRecord } from '../../../shared/courses';
import type { LimitGroup, LimitUnit } from '../../../shared/limits';
import type { UnitManagerRole } from '../../../shared/permissions';
import type { SettingChange, SettingHistoryPage } from '../../../shared/settings';
import type { ActivityItem, InstanceDay, ServiceDay, Trend, TrendDays } from '../../../shared/trends';
import { api, enc, homeRead, qs, request } from './client.ts';
import { historyQuery } from './common.ts';
import type { AnnouncementBody, AnnouncementsResponse, SettingHistoryFilter } from './common';

/** One operational limit as the Limits page shows it (ADR-0053). */
export interface LimitRow {
  key: string; group: LimitGroup; label: string; hint: string; unit: LimitUnit; env: string; security: boolean; lowering: string | null;
  floor: number; ceiling: number; set: number | null; value: number; held: boolean; lastChange: SettingChange | null;
}
export interface LimitApprovalRow {
  id: string; setting: string; value: number | null; reason: string; requested_by: string; requested_by_name: string; requested_at: string;
  status: 'pending' | 'approved' | 'denied' | 'used' | 'expired' | 'cancelled';
  decided_by: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null; used_at: string | null; expires_at: string;
}
export interface LimitsResponse { limits: LimitRow[]; approvals: LimitApprovalRow[]; approvers: number; approvalHours: number }
export const platformOverview = () => api.get('/platform/overview');
export const platformHome = (background = false, signal?: AbortSignal) => homeRead('/platform/home', background, signal);
export const platformRuntime = (patch: unknown) => api.put('/platform/runtime', patch);
/** Controlled maintenance (ADR-0011): starting takes a reason for the audit trail; ending may leave a note. */
export type MaintenanceRequest = { enabled: true; reason: string; message?: string | null; until?: string | null } | { enabled: false; note?: string | null };
export const platformMaintenance = (body: MaintenanceRequest) => api.post('/platform/maintenance', body);
export const platformMaintenanceState = () => api.get('/platform/maintenance');
/** The same, read in the background at the moment scheduled maintenance starts or ends (ADR-0053). */
export const platformMaintenanceStateBackground = () => request('GET', '/platform/maintenance', undefined, { headers: { 'x-vantage-background': '1' } });
export const platformMaintenanceTask = (task: string) => api.post(`/platform/maintenance/tasks/${encodeURIComponent(task)}`);
export const platformOperations = () => api.get('/platform/operations');
// Scheduled jobs, the Database page, trends and the activity feed (ADR-0054). A home tile's refresh is a background read.
export const platformJobs = () => api.get('/platform/jobs');
export const platformJobRuns = (name: string) => api.get(`/platform/jobs/${enc(name)}/runs`);
export const platformRunJob = (name: string) => api.post(`/platform/jobs/${enc(name)}/run`);
export const platformDatabase = () => api.get('/platform/database');
export const platformTrends = (days: TrendDays, background = false, signal?: AbortSignal) => homeRead(`/platform/trends?days=${days}`, background, signal) as Promise<Trend<ServiceDay>>;
export const platformInstanceTrends = (orgId: string, days: TrendDays, background = false, signal?: AbortSignal) => homeRead(`/platform/orgs/${enc(orgId)}/trends?days=${days}`, background, signal) as Promise<Trend<InstanceDay>>;
export const platformActivity = (background = false, signal?: AbortSignal) => homeRead('/platform/activity', background, signal) as Promise<{ items: ActivityItem[] }>;
export const platformSignInHealth = () => api.get('/platform/sign-in-health');
export const platformOidcCheck = () => api.post('/platform/sign-in-health/oidc-check');
export const platformFlags = () => api.get('/platform/flags');
// Each setting's history, operational limits, announcements and maintenance planned ahead (ADR-0053).
export const platformSettingHistory = (q: SettingHistoryFilter = {}) => api.get<SettingHistoryPage>(`/platform/settings/history?${qs(historyQuery(q))}`);
export const platformLatestChanges = (settings: readonly string[]) => api.get<{ latest: Record<string, SettingChange> }>(`/platform/settings/latest?${qs({ settings: settings.join(',') })}`);
export const platformLimits = () => api.get<LimitsResponse>('/platform/limits');
export const platformSetLimit = (key: string, value: number | null, approvalId?: string) => api.put<LimitsResponse & { changed: boolean; sessions: number }>(`/platform/limits/${enc(key)}`, { value, ...(approvalId ? { approvalId } : {}) });
export const platformAskLimit = (key: string, value: number | null, reason: string) => api.post<{ approval: LimitApprovalRow }>(`/platform/limits/${enc(key)}/approvals`, { value, reason });
export const platformAnswerLimit = (id: string, approve: boolean, note?: string) => api.post<{ approval: LimitApprovalRow }>(`/platform/limit-approvals/${enc(id)}/${approve ? 'approve' : 'deny'}`, note ? { note } : {});
export const platformCancelLimit = (id: string) => api.post<{ approval: LimitApprovalRow }>(`/platform/limit-approvals/${enc(id)}/cancel`);
export const platformAnnouncements = () => api.get<AnnouncementsResponse>('/platform/announcements');
export const platformPostAnnouncement = (body: AnnouncementBody) => api.post<{ announcement: Announcement }>('/platform/announcements', body);
export const platformEditAnnouncement = (id: string, body: Partial<AnnouncementBody>) => api.patch<{ announcement: Announcement }>(`/platform/announcements/${enc(id)}`, body);
export const platformWithdrawAnnouncement = (id: string) => api.post<{ announcement: Announcement }>(`/platform/announcements/${enc(id)}/withdraw`);
export const platformScheduleMaintenance = (body: { reason: string; message?: string | null; startsAt: string; endsAt: string }) => api.post<{ scheduled: ScheduledMaintenance }>('/platform/maintenance/schedule', body);
export const platformRescheduleMaintenance = (id: string, body: { reason?: string; message?: string | null; startsAt?: string; endsAt?: string }) => api.patch<{ scheduled: ScheduledMaintenance }>(`/platform/maintenance/schedule/${enc(id)}`, body);
export const platformCancelMaintenance = (id: string, note?: string) => api.post<{ scheduled: ScheduledMaintenance }>(`/platform/maintenance/schedule/${enc(id)}/cancel`, note ? { note } : {});
// Official policy and official system guidance the case diagnoser cites for every Unit Instance (ADR-0022).
export const platformCaseGuidance = () => api.get('/platform/case-guidance');
export const platformAddCaseGuidance = (body: unknown) => api.post('/platform/case-guidance', body);
export const platformRetireCaseGuidance = (id: string, reason: string) => api.post(`/platform/case-guidance/${enc(id)}/retire`, { reason });
// Approved course sources and their catalogs (ADR-0029): registered with their authorization, staged, looked at, applied.
export const platformCourseSources = () => api.get<{ sources: CourseSourceRecord[] }>('/platform/course-sources');
export const platformRegisterCourseSource = (body: unknown) => api.post<CourseSourceRecord>('/platform/course-sources', body);
export const platformWithdrawCourseSource = (id: string, reason: string) => api.post<CourseSourceRecord>(`/platform/course-sources/${enc(id)}/withdraw`, { reason });
export const platformStageCatalog = (id: string, file: File, asOf: string) =>
  request<CourseSourceRecord>('POST', `/platform/course-sources/${enc(id)}/import?${qs({ as_of: asOf })}`, file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-filename': file.name.replace(/[^\x20-\x7e]/g, '_').slice(0, 255) } });
export const platformApplyCatalog = (id: string, loadId: string, fileSha: string) => api.post<CourseSourceRecord>(`/platform/course-sources/${enc(id)}/loads/${enc(loadId)}/apply`, { file_sha256: fileSha });
export const platformDiscardCatalog = (id: string, loadId: string) => api.post<CourseSourceRecord>(`/platform/course-sources/${enc(id)}/loads/${enc(loadId)}/discard`);
export const platformCatalogEntries = (id: string, loadId: string, q: string, offset = 0) =>
  api.get<{ entries: CourseEntry[]; total: number; offset: number; limit: number }>(`/platform/course-sources/${enc(id)}/loads/${enc(loadId)}/entries?${qs({ q, offset })}`);
/** Each Unit Instance's version, schema, last upgrade, health, backup and restore (ADR-0014). */
export const platformInstanceOperations = () => api.get('/platform/instances/operations');
export const platformReviewUpgrade = (id: string, note: string) => api.post(`/platform/upgrades/${enc(id)}/review`, { note });
export const platformInstanceFeature = (orgId: string, flag: string, body: { withheld: boolean; reason?: string | null }) => api.put(`/platform/orgs/${enc(orgId)}/features/${enc(flag)}`, body);
export const platformRecovery = () => api.get('/platform/recovery');
export const platformAi = () => api.get('/platform/ai');
export const platformAiDiscover = () => api.post('/platform/ai/discover');
export const platformAiUnlock = () => api.post('/platform/ai/unlock');
export const platformSyncMaradmins = () => api.post('/platform/maradmins/sync');
export const platformIntegrity = () => api.get('/platform/integrity');
/** Accounts whose authority crosses a line the role model draws (ADR-0013). Read-only. */
export const platformSeparationOfDuties = () => api.get('/platform/separation-of-duties');
/** Anchors the case histories and the audit chain's head, written into the chain and so copied off the host. */
export const platformAnchorCases = () => api.post('/platform/integrity/anchor');
/** Checks an anchor kept off the host against the chain (ADR-0013). */
export const platformVerifyAnchor = (body: { seq: number; entry_hash: string }) => api.post('/platform/integrity/verify', body);
export const platformEmail = () => api.get('/platform/email');
export const platformEmailCheck = () => api.post('/platform/email/check', {});
export const platformEmailTest = (to?: string) => api.post('/platform/email/test', { to });
export const platformOrgs = () => api.get('/platform/orgs');
export const platformOrg = (orgId: string) => api.get(`/platform/orgs/${enc(orgId)}`);
export const platformCreateOrg = (body: unknown) => api.post('/platform/orgs', body);
export const platformOrgStatus = (orgId: string, status: string, reason?: string) => api.post(`/platform/orgs/${enc(orgId)}/status`, { status, reason });
export const platformNameOwner = (orgId: string, userId: string) => api.post(`/platform/orgs/${enc(orgId)}/owner`, { user_id: userId });
export const platformAssignManager = (orgId: string, userId: string, role: UnitManagerRole) => api.post(`/platform/orgs/${enc(orgId)}/managers`, { user_id: userId, role });
export const platformRemoveManager = (orgId: string, userId: string, role: UnitManagerRole) => api.del(`/platform/orgs/${enc(orgId)}/managers/${enc(userId)}/${role}`);
export const platformAccounts = (q = '', filter = '') => api.get(`/platform/accounts?${qs({ q, filter })}`);
export const platformAccountAction = (userId: string, action: 'unlock' | 'logout' | 'temporary-password' | 'reset-mfa' | 'deactivate' | 'reactivate', body: unknown = {}) =>
  api.post(`/platform/accounts/${enc(userId)}/${action}`, body);
export const platformSendSignInDetails = (userIds: string[]) => api.post('/platform/accounts/sign-in-details', { userIds });
/** Vantage support corrects the EDIPI a CAC signs in with, saying why (ADR-0009). */
export const platformCorrectEdipi = (userId: string, body: { edipi: string | null; reason: string; approvalId?: string }) => api.post(`/platform/accounts/${enc(userId)}/edipi`, body);
/** A second staff member approves a credential change to an account that holds authority (ADR-0013). */
export const platformCredentialApprovals = () => api.get('/platform/credential-approvals');
export const platformRequestCredentialApproval = (userId: string, body: { action: 'temporary_password' | 'reset_mfa' | 'edipi'; reason: string; edipi?: string | null }) =>
  api.post(`/platform/accounts/${enc(userId)}/credential-approvals`, body);
export const platformDecideCredentialApproval = (id: string, decision: 'approve' | 'deny', note?: string) => api.post(`/platform/credential-approvals/${enc(id)}/${decision}`, { note: note || undefined });
export const platformCancelCredentialApproval = (id: string) => api.post(`/platform/credential-approvals/${enc(id)}/cancel`);
export const platformStaff = () => api.get('/platform/staff');
export const platformGrantStaff = (body: { user_id?: string; username?: string; role: string }) => api.post('/platform/staff', body);
export const platformRevokeStaff = (userId: string, role: string) => api.del(`/platform/staff/${enc(userId)}/${enc(role)}`);
export const platformAccess = (status = '') => api.get(`/platform/access?${qs({ status })}`);
export const platformRequestAccess = (body: { org_id: string; reason: string; minutes?: number }) => api.post('/platform/access', body);
export const platformEndAccess = (id: string) => api.post(`/platform/access/${enc(id)}/end`);
/** `person` is one person's id: the entries they wrote and those about them. */
export interface PlatformAuditFilter { q?: string; action?: string; category?: string; from?: string; to?: string; person?: string; before?: number | null; limit?: number }
export const platformAudit = (filter: PlatformAuditFilter = {}) => api.get(`/platform/audit?${qs({ ...filter })}`);
/** The filtered platform trail as a file; the server records the download. */
export const platformAuditExportUrl = (filter: Omit<PlatformAuditFilter, 'before' | 'limit'>, format: 'csv' | 'json') => `/api/platform/audit/export?${qs({ ...filter, format })}`;
export const platformUsage = (params: Record<string, string | number | undefined | null>) => api.get(`/platform/usage?${qs(params)}`);
export const platformPrivacyInventory = () => api.get('/platform/privacy/inventory');
export const platformHolds = () => api.get('/platform/holds');
export const platformPlaceHold = (body: unknown) => api.post('/platform/holds', body);
export const platformReleaseHold = (id: string) => api.del(`/platform/holds/${enc(id)}`);
export const platformImport = (archive: unknown) => api.post('/platform/import', archive);
