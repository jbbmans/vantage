import type { Announcement } from '../../../shared/announcements';
import type { SettingChange, SettingHistoryPage } from '../../../shared/settings';
import type { ActivityItem, InstanceDay, Trend, TrendDays } from '../../../shared/trends';
import type { OrgMembersPage } from '../tenancy';
import { api, enc, homeRead, qs, request } from './client.ts';
import { historyQuery } from './common.ts';
import type { AnnouncementBody, AnnouncementsResponse, SettingHistoryFilter } from './common';
import type { PlatformAuditFilter } from './platform';

// Unit Manager console (/api/orgs/:orgId): one Unit Instance, for the people who hold its roles
const orgPath = (orgId: string, path = '') => `/orgs/${enc(orgId)}${path}`;
export const orgOverview = (orgId: string) => api.get(orgPath(orgId, '/overview'));
export const orgHome = (orgId: string, background = false, signal?: AbortSignal) => homeRead(orgPath(orgId, '/home'), background, signal);
export const orgOperations = (orgId: string) => api.get(orgPath(orgId, '/operations'));
export const orgTrends = (orgId: string, days: TrendDays, background = false, signal?: AbortSignal) => homeRead(orgPath(orgId, `/trends?days=${days}`), background, signal) as Promise<Trend<InstanceDay>>;
export const orgActivity = (orgId: string, background = false, signal?: AbortSignal) => homeRead(orgPath(orgId, '/activity'), background, signal) as Promise<{ items: ActivityItem[] }>;
export const orgUpdate = (orgId: string, body: unknown) => api.patch(orgPath(orgId), body);
export const orgRoles = (orgId: string) => api.get(orgPath(orgId, '/roles'));
export const orgGrantRole = (orgId: string, body: { user_id: string; role: string; expires_at?: string | null }) => api.post(orgPath(orgId, '/roles'), body);
export const orgRevokeRole = (orgId: string, userId: string, role: string) => api.del(orgPath(orgId, `/roles/${enc(userId)}/${enc(role)}`));
/** One page of a Unit Instance's members: `next` (from the page before) starts the one after; `unit` keeps one unit's. */
export const orgMembers = (orgId: string, o: { q?: string; unit?: string | null; cursor?: string | null; limit?: number } = {}) => api.get<OrgMembersPage>(orgPath(orgId, `/members?${qs({ q: o.q, unit: o.unit, cursor: o.cursor, limit: o.limit })}`));
export const orgWhy = (orgId: string, userId: string) => api.get(orgPath(orgId, `/members/${enc(userId)}/why`));
export const orgMemberAction = (orgId: string, userId: string, action: 'unlock' | 'logout') => api.post(orgPath(orgId, `/members/${enc(userId)}/${action}`));
export const orgRemoveMember = (orgId: string, userId: string) => api.del(orgPath(orgId, `/members/${enc(userId)}`));
export const orgUnits = (orgId: string) => api.get(orgPath(orgId, '/units'));
export const orgSetLeader = (orgId: string, unitId: string, userId: string) => api.post(orgPath(orgId, `/units/${enc(unitId)}/leader`), { user_id: userId });
export const orgImportAccounts = (orgId: string, file: File, apply: boolean) =>
  request('POST', orgPath(orgId, `/accounts/import${apply ? '?apply=1' : ''}`), file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-vantage-filename': enc(file.name) } });
export const orgSignInAudience = (orgId: string) => api.get(orgPath(orgId, '/accounts/sign-in-details'));
export const orgSendSignInDetails = (orgId: string, userIds: string[]) => api.post(orgPath(orgId, '/accounts/sign-in-details'), { userIds });
export const orgPersonnel = (orgId: string) => api.get(orgPath(orgId, '/personnel'));
export const orgPersonnelDivergence = (orgId: string) => api.get(orgPath(orgId, '/personnel/divergence'));
export const orgPersonnelSync = (orgId: string, text: string, source: string, opts: { apply?: boolean; confirmSeparations?: boolean } = {}) =>
  request<any>('POST', orgPath(orgId, `/personnel/sync?source=${enc(source)}${opts.apply ? '&apply=1' : ''}${opts.confirmSeparations ? '&confirm_separations=1' : ''}`),
    new Blob([text], { type: 'text/plain' }), { headers: { 'content-type': 'text/plain' } });
export const orgPersonnelLink = (orgId: string, userId: string, edipi: string | null) => api.post(orgPath(orgId, '/personnel/link'), { user_id: userId, edipi });
export const orgRetention = (orgId: string) => api.get(orgPath(orgId, '/retention'));
export const orgSaveSchedule = (orgId: string, body: unknown) => api.put(orgPath(orgId, '/retention/schedule'), body);
export const orgRunDisposition = (orgId: string, apply: boolean) => api.post(orgPath(orgId, `/retention/run${apply ? '?apply=1' : ''}`));
export const orgPlaceHold = (orgId: string, body: unknown) => api.post(orgPath(orgId, '/holds'), body);
export const orgReleaseHold = (orgId: string, id: string) => api.del(orgPath(orgId, `/holds/${enc(id)}`));
export const orgPrivacyInventory = (orgId: string) => api.get(orgPath(orgId, '/privacy/inventory'));
export const orgPrivacyInventoryUrl = (orgId: string) => `/api${orgPath(orgId, '/privacy/inventory?format=markdown')}`;
export interface OrgAuditFilter extends PlatformAuditFilter { unit?: string }
export const orgAudit = (orgId: string, filter: OrgAuditFilter = {}) => api.get(orgPath(orgId, `/audit?${qs({ ...filter })}`));
/** The filtered Unit Instance trail as a file; the server records the download. */
export const orgAuditExportUrl = (orgId: string, filter: Omit<OrgAuditFilter, 'before' | 'limit'>, format: 'csv' | 'json') => `/api${orgPath(orgId, `/audit/export?${qs({ ...filter, format })}`)}`;
export const orgExportUrl = (orgId: string) => `/api${orgPath(orgId, '/export')}`;
export const orgRosterUrl = (orgId: string) => `/api${orgPath(orgId, '/roster.csv')}`;
export const orgUnitRoles = (orgId: string) => api.get(orgPath(orgId, '/unit-roles'));
// Unit configuration (ADR-0012): billets, duty types, training requirements, work and report settings.
export const orgConfiguration = (orgId: string) => api.get(orgPath(orgId, '/configuration'));
export const orgSaveBillet = (orgId: string, body: unknown, id?: string) => (id ? api.patch(orgPath(orgId, `/billets/${enc(id)}`), body) : api.post(orgPath(orgId, '/billets'), body));
export const orgSaveDutyType = (orgId: string, body: unknown, id?: string) => (id ? api.patch(orgPath(orgId, `/duty-types/${enc(id)}`), body) : api.post(orgPath(orgId, '/duty-types'), body));
export const orgAddStandardDutyTypes = (orgId: string) => api.post(orgPath(orgId, '/duty-types/standard'));
export const orgSaveErrorReportType = (orgId: string, body: unknown, id?: string) => (id ? api.patch(orgPath(orgId, `/error-report-types/${enc(id)}`), body) : api.post(orgPath(orgId, '/error-report-types'), body));
export const orgAddStandardErrorReportTypes = (orgId: string) => api.post(orgPath(orgId, '/error-report-types/standard'));
export const orgSaveTrainingRequirement = (orgId: string, body: unknown, id?: string) => (id ? api.patch(orgPath(orgId, `/training-requirements/${enc(id)}`), body) : api.post(orgPath(orgId, '/training-requirements'), body));
export const orgSaveUnitSettings = (orgId: string, body: unknown) => api.patch(orgPath(orgId, '/configuration/settings'), body);
// The Unit Instance's settings history and its own announcements (ADR-0053).
export const orgSettingHistory = (orgId: string, q: SettingHistoryFilter = {}) => api.get<SettingHistoryPage>(orgPath(orgId, `/settings/history?${qs(historyQuery(q))}`));
export const orgLatestChanges = (orgId: string, settings: readonly string[]) => api.get<{ latest: Record<string, SettingChange> }>(orgPath(orgId, `/settings/latest?${qs({ settings: settings.join(',') })}`));
export const orgAnnouncements = (orgId: string) => api.get<AnnouncementsResponse>(orgPath(orgId, '/announcements'));
export const orgPostAnnouncement = (orgId: string, body: AnnouncementBody) => api.post<{ announcement: Announcement }>(orgPath(orgId, '/announcements'), body);
export const orgEditAnnouncement = (orgId: string, id: string, body: Partial<AnnouncementBody>) => api.patch<{ announcement: Announcement }>(orgPath(orgId, `/announcements/${enc(id)}`), body);
export const orgWithdrawAnnouncement = (orgId: string, id: string) => api.post<{ announcement: Announcement }>(orgPath(orgId, `/announcements/${enc(id)}/withdraw`));
export const orgConfigurationExportUrl = (orgId: string) => `/api${orgPath(orgId, '/configuration/export')}`;
export const orgImportConfiguration = (orgId: string, file: unknown, apply: boolean) => api.post(orgPath(orgId, `/configuration/import${apply ? '?apply=1' : ''}`), file);
// Duty scoring versions (ADR-0012): published once, withdrawn only before they take effect.
export const orgPublishScoringPolicy = (orgId: string, body: unknown) => api.post(orgPath(orgId, '/duty-scoring'), body);
export const orgWithdrawScoringPolicy = (orgId: string, id: string) => api.post(orgPath(orgId, `/duty-scoring/${enc(id)}/withdraw`));
// Guidance on file for the case diagnoser (ADR-0022): the command's SOPs and SME workflows, and its validated examples.
export const orgCaseGuidance = (orgId: string) => api.get(orgPath(orgId, '/case-guidance'));
export const orgAddCaseGuidance = (orgId: string, body: unknown) => api.post(orgPath(orgId, '/case-guidance'), body);
export const orgRetireCaseGuidance = (orgId: string, id: string, reason: string) => api.post(orgPath(orgId, `/case-guidance/${enc(id)}/retire`), { reason });
export const orgAccess = (orgId: string) => api.get(orgPath(orgId, '/access'));
export const orgDecideAccess = (orgId: string, id: string, approve: boolean, note?: string) => api.post(orgPath(orgId, `/access/${enc(id)}/${approve ? 'approve' : 'deny'}`), { note });
export const orgRevokeAccess = (orgId: string, id: string) => api.post(orgPath(orgId, `/access/${enc(id)}/revoke`));
