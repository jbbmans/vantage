import type {
  AccessGrant, AccountImport, AccountPlan, AccountUnlocked, AddedStandard, AnnouncementAnswer, AnnouncementsResponse, Configuration, ConfigurationImport, DispositionRunResult, HoldPeople, InstanceHome, LegalHold,
  LatestChanges, MemberExplanation, OrgAccess, OrgCaseGuidance, OrgMemberRemoved, OrgMembersPage, OrgOperations, OrgOverview, OrgRetention, OrgRoleHolders, OrgRoles, OrgUnits, PersonnelSync,
  PublicOrg, RetentionSchedule, RosterDivergence, RosterStats, SignInAudience, SignInResults, UnitRoles, BrandResponse, ModulesResponse, TodayLayoutResponse,
} from '../../../shared/api/orgs';
import type { ModuleChoices } from '../../../shared/modules';
import type { TodayLayout } from '../../../shared/todayLayout';
import type { Ok, SessionsRevoked } from '../../../shared/api/common';
import type { AuditPage } from '../../../shared/auditCatalog';
import type { Inventory } from '../../../shared/privacyInventory';
import type { GuidanceRecord } from '../../../shared/caseGuidance';
import type { ScoringPolicy } from '../../../shared/dutyScoring';
import type { ErrorReportType } from '../../../shared/errorReports';
import type { Billet, DutyType, TrainingRequirement, UnitSettings } from '../../../shared/unitConfig';
import type { SettingDraft, SettingDrafts, SettingHistoryPage, SettingRestored, SettingsPublished } from '../../../shared/settings';
import type { ActivityFeed, InstanceDay, Trend, TrendDays } from '../../../shared/trends';
import { api, enc, homeRead, qs, request } from './client.ts';
import { historyQuery } from './common.ts';
import type { AnnouncementBody, AnnouncementEdit, SettingHistoryFilter } from './common';
import type { PlatformAuditFilter } from './platform';
import type { BrandChoices } from '../../../shared/branding';

// Unit Manager console (/api/orgs/:orgId): one Unit Instance, for the people who hold its roles
const orgPath = (orgId: string, path = '') => `/orgs/${enc(orgId)}${path}`;
export const orgOverview = (orgId: string) => api.get<OrgOverview>(orgPath(orgId, '/overview'));
export const orgHome = (orgId: string, background = false, signal?: AbortSignal) => homeRead<InstanceHome>(orgPath(orgId, '/home'), background, signal);
export const orgOperations = (orgId: string) => api.get<OrgOperations>(orgPath(orgId, '/operations'));
export const orgTrends = (orgId: string, days: TrendDays, background = false, signal?: AbortSignal) => homeRead<Trend<InstanceDay>>(orgPath(orgId, `/trends?days=${days}`), background, signal);
export const orgActivity = (orgId: string, background = false, signal?: AbortSignal) => homeRead<ActivityFeed>(orgPath(orgId, '/activity'), background, signal);
export const orgUpdate = (orgId: string, body: unknown) => api.patch<PublicOrg>(orgPath(orgId), body);
/** What the Unit Instance says to its members on Today; blank removes it. Answers it as kept. */
export const orgSetWelcome = (orgId: string, message: string) => api.put<{ message: string }>(orgPath(orgId, '/welcome'), { message });
/** The Unit Instance's brand (ADR-0078): its choices, each null to follow the service's, and its mark. */
export const orgBrand = (orgId: string) => api.get<BrandResponse>(orgPath(orgId, '/brand'));
export const orgSetBrand = (orgId: string, patch: Partial<BrandChoices>) => api.put<BrandResponse>(orgPath(orgId, '/brand'), patch);
export const orgUploadMark = (orgId: string, file: Blob) => request<BrandResponse>('PUT', orgPath(orgId, '/brand/mark'), file, { headers: { 'content-type': 'image/png' } });
export const orgRemoveMark = (orgId: string) => api.del<BrandResponse>(orgPath(orgId, '/brand/mark'));
/** The modules a Unit Instance offers its people (ADR-0079), sent whole; one it does not name follows the service. */
export const orgModules = (orgId: string) => api.get<ModulesResponse>(orgPath(orgId, '/modules'));
export const orgSetModules = (orgId: string, modules: ModuleChoices) => api.put<ModulesResponse>(orgPath(orgId, '/modules'), { modules });
/** A Unit Instance's layout of Today (ADR-0080); null follows the service's. */
export const orgTodayLayout = (orgId: string) => api.get<TodayLayoutResponse>(orgPath(orgId, '/today-layout'));
export const orgSetTodayLayout = (orgId: string, layout: TodayLayout | null) => api.put<TodayLayoutResponse>(orgPath(orgId, '/today-layout'), { layout });
export const orgRoles = (orgId: string) => api.get<OrgRoles>(orgPath(orgId, '/roles'));
export const orgGrantRole = (orgId: string, body: { user_id: string; role: string; expires_at?: string | null }) => api.post<OrgRoleHolders>(orgPath(orgId, '/roles'), body);
export const orgRevokeRole = (orgId: string, userId: string, role: string) => api.del<OrgRoleHolders>(orgPath(orgId, `/roles/${enc(userId)}/${enc(role)}`));
/** One page of a Unit Instance's members: `next` (from the page before) starts the one after; `unit` keeps one unit's. */
export const orgMembers = (orgId: string, o: { q?: string; unit?: string | null; cursor?: string | null; limit?: number } = {}) => api.get<OrgMembersPage>(orgPath(orgId, `/members?${qs({ q: o.q, unit: o.unit, cursor: o.cursor, limit: o.limit })}`));
export const orgWhy = (orgId: string, userId: string) => api.get<MemberExplanation>(orgPath(orgId, `/members/${enc(userId)}/why`));
interface MemberActionAnswers { unlock: AccountUnlocked; logout: SessionsRevoked }
export const orgMemberAction = <A extends keyof MemberActionAnswers>(orgId: string, userId: string, action: A) => api.post<MemberActionAnswers[A]>(orgPath(orgId, `/members/${enc(userId)}/${action}`));
export const orgRemoveMember = (orgId: string, userId: string) => api.del<OrgMemberRemoved>(orgPath(orgId, `/members/${enc(userId)}`));
export const orgUnits = (orgId: string) => api.get<OrgUnits>(orgPath(orgId, '/units'));
export const orgSetLeader = (orgId: string, unitId: string, userId: string) => api.post<SessionsRevoked>(orgPath(orgId, `/units/${enc(unitId)}/leader`), { user_id: userId });
/** A roster of accounts: what it would do, or, applied, what it did. */
export const orgImportAccounts = <Apply extends boolean>(orgId: string, file: File, apply: Apply) =>
  request<Apply extends true ? AccountImport : AccountPlan>('POST', orgPath(orgId, `/accounts/import${apply ? '?apply=1' : ''}`), file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-vantage-filename': enc(file.name) } });
export const orgSignInAudience = (orgId: string) => api.get<SignInAudience>(orgPath(orgId, '/accounts/sign-in-details'));
export const orgSendSignInDetails = (orgId: string, userIds: string[]) => api.post<SignInResults>(orgPath(orgId, '/accounts/sign-in-details'), { userIds });
export const orgPersonnel = (orgId: string) => api.get<RosterStats>(orgPath(orgId, '/personnel'));
export const orgPersonnelDivergence = (orgId: string) => api.get<RosterDivergence>(orgPath(orgId, '/personnel/divergence'));
export const orgPersonnelSync = (orgId: string, text: string, source: string, opts: { apply?: boolean; confirmSeparations?: boolean } = {}) =>
  request<PersonnelSync>('POST', orgPath(orgId, `/personnel/sync?source=${enc(source)}${opts.apply ? '&apply=1' : ''}${opts.confirmSeparations ? '&confirm_separations=1' : ''}`),
    new Blob([text], { type: 'text/plain' }), { headers: { 'content-type': 'text/plain' } });
export const orgPersonnelLink = (orgId: string, userId: string, edipi: string | null) => api.post<Ok>(orgPath(orgId, '/personnel/link'), { user_id: userId, edipi });
export const orgRetention = (orgId: string) => api.get<OrgRetention>(orgPath(orgId, '/retention'));
export const orgSaveSchedule = (orgId: string, body: unknown) => api.put<RetentionSchedule>(orgPath(orgId, '/retention/schedule'), body);
export const orgRunDisposition = (orgId: string, apply: boolean) => api.post<DispositionRunResult>(orgPath(orgId, `/retention/run${apply ? '?apply=1' : ''}`));
export const orgHoldPeople = (orgId: string, q: string) => api.get<HoldPeople>(orgPath(orgId, `/holds/people?${qs({ q })}`));
export const orgPlaceHold = (orgId: string, body: unknown) => api.post<LegalHold>(orgPath(orgId, '/holds'), body);
export const orgReleaseHold = (orgId: string, id: string) => api.del<Ok>(orgPath(orgId, `/holds/${enc(id)}`));
export const orgPrivacyInventory = (orgId: string) => api.get<Inventory>(orgPath(orgId, '/privacy/inventory'));
export const orgPrivacyInventoryUrl = (orgId: string) => `/api${orgPath(orgId, '/privacy/inventory?format=markdown')}`;
export interface OrgAuditFilter extends PlatformAuditFilter { unit?: string }
export const orgAudit = (orgId: string, filter: OrgAuditFilter = {}) => api.get<AuditPage>(orgPath(orgId, `/audit?${qs({ ...filter })}`));
/** The filtered Unit Instance trail as a file; the server records the download. */
export const orgAuditExportUrl = (orgId: string, filter: Omit<OrgAuditFilter, 'before' | 'limit'>, format: 'csv' | 'json') => `/api${orgPath(orgId, `/audit/export?${qs({ ...filter, format })}`)}`;
export const orgExportUrl = (orgId: string) => `/api${orgPath(orgId, '/export')}`;
export const orgRosterUrl = (orgId: string) => `/api${orgPath(orgId, '/roster.csv')}`;
export const orgUnitRoles = (orgId: string) => api.get<UnitRoles>(orgPath(orgId, '/unit-roles'));
// Unit configuration (ADR-0012): billets, duty types, training requirements, work and report settings.
export const orgConfiguration = (orgId: string) => api.get<Configuration>(orgPath(orgId, '/configuration'));
export const orgSaveBillet = (orgId: string, body: unknown, id?: string) => (id ? api.patch<Billet>(orgPath(orgId, `/billets/${enc(id)}`), body) : api.post<Billet>(orgPath(orgId, '/billets'), body));
export const orgSaveDutyType = (orgId: string, body: unknown, id?: string) => (id ? api.patch<DutyType>(orgPath(orgId, `/duty-types/${enc(id)}`), body) : api.post<DutyType>(orgPath(orgId, '/duty-types'), body));
export const orgAddStandardDutyTypes = (orgId: string) => api.post<AddedStandard>(orgPath(orgId, '/duty-types/standard'));
export const orgSaveErrorReportType = (orgId: string, body: unknown, id?: string) => (id ? api.patch<ErrorReportType>(orgPath(orgId, `/error-report-types/${enc(id)}`), body) : api.post<ErrorReportType>(orgPath(orgId, '/error-report-types'), body));
export const orgAddStandardErrorReportTypes = (orgId: string) => api.post<AddedStandard>(orgPath(orgId, '/error-report-types/standard'));
export const orgSaveTrainingRequirement = (orgId: string, body: unknown, id?: string) => (id ? api.patch<TrainingRequirement>(orgPath(orgId, `/training-requirements/${enc(id)}`), body) : api.post<TrainingRequirement>(orgPath(orgId, '/training-requirements'), body));
export const orgSaveUnitSettings = (orgId: string, body: unknown) => api.patch<UnitSettings>(orgPath(orgId, '/configuration/settings'), body);
// The Unit Instance's settings history and its own announcements (ADR-0053).
export const orgSettingHistory = (orgId: string, q: SettingHistoryFilter = {}) => api.get<SettingHistoryPage>(orgPath(orgId, `/settings/history?${qs(historyQuery(q))}`));
export const orgLatestChanges = (orgId: string, settings: readonly string[]) => api.get<LatestChanges>(orgPath(orgId, `/settings/latest?${qs({ settings: settings.join(',') })}`));
/** Puts a setting back to what it held before this change in its history (ADR-0074). */
export const orgRestoreSetting = (orgId: string, changeId: number) => api.post<SettingRestored>(orgPath(orgId, '/settings/restore'), { change_id: changeId });
/** Drafts (ADR-0075): a change kept out of force until the drafts are published together. `seen` is the mark of what was read, sent back with a publish or a discard. */
export const orgSettingDrafts = (orgId: string) => api.get<SettingDrafts>(orgPath(orgId, '/settings/drafts'));
export const orgDraftSetting = (orgId: string, setting: string, value: unknown) => api.put<SettingDraft>(orgPath(orgId, `/settings/drafts/${enc(setting)}`), { value });
export const orgDiscardDrafts = (orgId: string, seen: string, setting?: string) => api.del<{ discarded: number }>(orgPath(orgId, `/settings/drafts${setting ? `/${enc(setting)}` : ''}?seen=${enc(seen)}`));
export const orgPublishDrafts = (orgId: string, seen: string) => api.post<SettingsPublished>(orgPath(orgId, '/settings/drafts/publish'), { seen });
export const orgAnnouncements = (orgId: string) => api.get<AnnouncementsResponse>(orgPath(orgId, '/announcements'));
export const orgPostAnnouncement = (orgId: string, body: AnnouncementBody) => api.post<AnnouncementAnswer>(orgPath(orgId, '/announcements'), body);
export const orgEditAnnouncement = (orgId: string, id: string, body: AnnouncementEdit) => api.patch<AnnouncementAnswer>(orgPath(orgId, `/announcements/${enc(id)}`), body);
export const orgWithdrawAnnouncement = (orgId: string, id: string) => api.post<AnnouncementAnswer>(orgPath(orgId, `/announcements/${enc(id)}/withdraw`));
export const orgConfigurationExportUrl = (orgId: string) => `/api${orgPath(orgId, '/configuration/export')}`;
export const orgImportConfiguration = (orgId: string, file: unknown, apply: boolean) => api.post<ConfigurationImport>(orgPath(orgId, `/configuration/import${apply ? '?apply=1' : ''}`), file);
// Duty scoring versions (ADR-0012): published once, withdrawn only before they take effect.
export const orgPublishScoringPolicy = (orgId: string, body: unknown) => api.post<ScoringPolicy>(orgPath(orgId, '/duty-scoring'), body);
export const orgWithdrawScoringPolicy = (orgId: string, id: string) => api.post<ScoringPolicy>(orgPath(orgId, `/duty-scoring/${enc(id)}/withdraw`));
// Guidance on file for the case diagnoser (ADR-0022): the command's SOPs and SME workflows, and its validated examples.
export const orgCaseGuidance = (orgId: string) => api.get<OrgCaseGuidance>(orgPath(orgId, '/case-guidance'));
export const orgAddCaseGuidance = (orgId: string, body: unknown) => api.post<GuidanceRecord>(orgPath(orgId, '/case-guidance'), body);
export const orgRetireCaseGuidance = (orgId: string, id: string, reason: string) => api.post<GuidanceRecord>(orgPath(orgId, `/case-guidance/${enc(id)}/retire`), { reason });
export const orgAccess = (orgId: string) => api.get<OrgAccess>(orgPath(orgId, '/access'));
export const orgDecideAccess = (orgId: string, id: string, approve: boolean, note?: string) => api.post<AccessGrant>(orgPath(orgId, `/access/${enc(id)}/${approve ? 'approve' : 'deny'}`), { note });
export const orgRevokeAccess = (orgId: string, id: string) => api.post<AccessGrant>(orgPath(orgId, `/access/${enc(id)}/revoke`));
