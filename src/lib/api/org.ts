import type { Ok, SessionsRevoked } from '../../../shared/api/common';
import type { ProfileSaved } from '../../../shared/api/me';
import type {
  InviteCreated, InviteList, JoinCodeCreated, JoinCodeList, JoinCodePeek, JoinedWithCode, LeadershipTransferred, MemberMoved, MemberRemoved,
  RoleGranted, RoleUpdated, UnitDashboard, UnitOverview, WhyCan,
} from '../../../shared/api/org';
import type { TeamAudience, TeamMessageFileUpload, TeamMessageResult } from '../../../shared/teamMessages';
import type { DirectoryResponse, MemberDetailResponse, PersonnelBulkResponse, PersonnelPersonRef, PersonnelRecordResponse, PersonnelRosterResponse, Role, RolesResponse, TeamResponse, Unit } from '../../../shared/types';
import type { AnalyticsResponse, AnalyticsSection, DrillResponse } from '../../../shared/unitAnalytics';
import { withSudo } from '../sudo.ts';
import { api, qs } from './client.ts';
import type { AccessLogPage } from './common';
import { fromDraft } from './records.ts';
import type { DraftRef } from './records';

export const team = () => api.get<TeamResponse>('/org/team');
// A unit change made on Unit Instance authority asks the person to confirm it is them, as the console does (ADR-0040).
export const member = (id: string) => api.get<MemberDetailResponse>(`/org/team/${encodeURIComponent(id)}`);
export const updateMemberProfile = (id: string, payload: unknown) => withSudo(() => api.put<ProfileSaved>(`/org/team/${encodeURIComponent(id)}/profile`, payload));
export const directory = (unitId: string, q: string) => api.get<DirectoryResponse>(`/org/directory?unit_id=${encodeURIComponent(unitId)}&q=${encodeURIComponent(q)}`);
export const addMember = (unitId: string, payload: unknown) => withSudo(() => api.post<SessionsRevoked>(`/org/units/${encodeURIComponent(unitId)}/members`, payload));
export const updateMembership = (unitId: string, userId: string, payload: unknown, draft?: DraftRef | null) => withSudo(() => api.put<{ ok: boolean; changed: string[] }>(`/org/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(userId)}${fromDraft(draft)}`, payload));
// Personnel records (ADR-0017).
export const personnelRoster = (unitId: string) => api.get<PersonnelRosterResponse>(`/org/units/${encodeURIComponent(unitId)}/personnel`);
export const personnelRecord = (userId: string) => api.get<PersonnelRecordResponse>(`/org/team/${encodeURIComponent(userId)}/personnel`);
export const supervisorCandidates = (unitId: string, q: string, except?: string) => api.get<{ results: PersonnelPersonRef[]; more: boolean }>(`/org/units/${encodeURIComponent(unitId)}/supervisor-candidates?q=${encodeURIComponent(q)}${except ? `&except=${encodeURIComponent(except)}` : ''}`);
export const addResponsibility = (unitId: string, userId: string, payload: { title: string; starts_on?: string | null; ends_on?: string | null; reason?: string | null }) => withSudo(() => api.post<{ id: string }>(`/org/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(userId)}/responsibilities`, payload));
export const endResponsibility = (id: string, reason?: string | null) => withSudo(() => api.post<Ok>(`/org/responsibilities/${encodeURIComponent(id)}/end`, { reason: reason || null }));
export const personnelBulk = (unitId: string, payload: { items: Array<{ user_id: string; unit_id: string }>; action: string; value: string | null; reason?: string | null; dry_run?: boolean }) => withSudo(() => api.post<PersonnelBulkResponse>(`/org/units/${encodeURIComponent(unitId)}/personnel/bulk`, payload));
export const teamAudience = (unitId: string) => api.get<TeamAudience>(`/org/units/${encodeURIComponent(unitId)}/message`);
export const messageTeam = (unitId: string, payload: { subject: string; body: string; files?: TeamMessageFileUpload[]; confirmFiles?: boolean }) => withSudo(() => api.post<TeamMessageResult>(`/org/units/${encodeURIComponent(unitId)}/message`, payload));
export const moveMember = (unitId: string, userId: string, payload: { to: string; entries?: 'stay' | 'move' }) => withSudo(() => api.post<MemberMoved>(`/org/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(userId)}/move`, payload));
export const removeMember = (unitId: string, userId: string) => withSudo(() => api.del<MemberRemoved>(`/org/units/${encodeURIComponent(unitId)}/members/${encodeURIComponent(userId)}`));
export const createInvite = (unitId: string, payload: unknown) => withSudo(() => api.post<InviteCreated>(`/org/units/${encodeURIComponent(unitId)}/invites`, payload));
export const listInvites = (unitId: string) => api.get<InviteList>(`/org/units/${encodeURIComponent(unitId)}/invites`);
export const revokeInvite = (id: string) => withSudo(() => api.del<Ok>(`/org/invites/${encodeURIComponent(id)}`));
export const createJoinCode = (unitId: string, payload: { role_id?: string | null; note?: string | null; max_uses?: number | null; expires_in_hours?: number | null }) => withSudo(() => api.post<JoinCodeCreated>(`/org/units/${encodeURIComponent(unitId)}/join-codes`, payload));
export const listJoinCodes = (unitId: string) => api.get<JoinCodeList>(`/org/units/${encodeURIComponent(unitId)}/join-codes`);
export const revokeJoinCode = (unitId: string, id: string) => withSudo(() => api.del<Ok>(`/org/units/${encodeURIComponent(unitId)}/join-codes/${encodeURIComponent(id)}`));
export const peekJoinCode = (code: string) => api.get<JoinCodePeek>(`/org/join-codes/${encodeURIComponent(code)}`);
export const joinWithCode = (code: string) => api.post<JoinedWithCode>(`/org/join-codes/${encodeURIComponent(code)}/join`);
export const roles = () => api.get<RolesResponse>('/org/roles');
export const createRole = (payload: unknown) => withSudo(() => api.post<Role>('/org/roles', payload));
export const updateRole = (id: string, payload: unknown) => withSudo(() => api.put<RoleUpdated>(`/org/roles/${encodeURIComponent(id)}`, payload));
export const deleteRole = (id: string) => withSudo(() => api.del<SessionsRevoked>(`/org/roles/${encodeURIComponent(id)}`));
export const grantRole = (userId: string, payload: unknown) => withSudo(() => api.post<RoleGranted>(`/org/team/${encodeURIComponent(userId)}/roles`, payload));
export const revokeRole = (userId: string, roleId: string) => withSudo(() => api.del<SessionsRevoked>(`/org/team/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleId)}`));
export const createUnit = (payload: unknown) => withSudo(() => api.post<Unit>('/org/units', payload));
export const updateUnit = (id: string, payload: unknown) => withSudo(() => api.put<Unit>(`/org/units/${encodeURIComponent(id)}`, payload));
export const archiveUnit = (id: string) => withSudo(() => api.del<Ok>(`/org/units/${encodeURIComponent(id)}`));
export const transferOwnership = (id: string, userId: string) => withSudo(() => api.post<LeadershipTransferred>(`/org/units/${encodeURIComponent(id)}/owner`, { user_id: userId }));
export const unitOverview = (id: string, opts: { roster?: boolean } = {}) => api.get<UnitOverview>(`/org/units/${encodeURIComponent(id)}/overview${opts.roster ? '?roster=1' : ''}`);
export const unitDashboard = (id: string, from?: string, to?: string) => api.get<UnitDashboard>(`/org/units/${encodeURIComponent(id)}/dashboard${from && to ? `?from=${from}&to=${to}` : ''}`);
/** The unit's analytics: one section's figures over a window, and the records behind one of them. */
export const unitAnalytics = (id: string, section: AnalyticsSection, from: string, to: string) =>
  api.get<AnalyticsResponse>(`/org/units/${encodeURIComponent(id)}/analytics/${section}?${qs({ from, to })}`);
export const unitAnalyticsDrill = (id: string, section: AnalyticsSection, q: { from: string; to: string; visual: string; key: string; series?: string | null }) =>
  api.get<DrillResponse>(`/org/units/${encodeURIComponent(id)}/analytics/${section}/drill?${qs({ from: q.from, to: q.to, visual: q.visual, key: q.key, series: q.series || undefined })}`);
export interface UnitAccessRow { seq: number; id: string; action: string; entity: string | null; entity_id: string | null; detail: string | null; at: string; actor_id: string | null; subject_id: string | null; actor_first: string | null; actor_last: string | null; actor_rank: string | null; subject_first: string | null; subject_last: string | null }
/** A unit's access log a page at a time; `person` narrows it to one person's entries in the unit, by their id. */
export const unitAudit = (id: string, before?: number | null, person?: string) => {
  const query = qs({ before: before || undefined, person });
  return api.get<AccessLogPage<UnitAccessRow> & { unit_id: string }>(`/org/units/${encodeURIComponent(id)}/audit${query ? `?${query}` : ''}`);
};
/** A unit's shared work: the records in two days, or every date with none (ADR-0039). */
/** A unit's shared records as one JSON file, the dates given or every date (ADR-0039), downloaded with downloadFile. */
export const unitExportUrl = (id: string, range?: { from: string; to: string }) => `/api/org/units/${encodeURIComponent(id)}/export${range ? `?${qs(range)}` : ''}`;
/** "Why can they?": every grant behind someone's authority, in the units the caller manages. */
export const whyCan = (userId: string) => api.get<WhyCan>(`/org/team/${encodeURIComponent(userId)}/why`);
