/** Which changes a history page reads: one setting, those under a prefix, one announcement or window, and from where. */
export interface SettingHistoryFilter { setting?: string; prefix?: string; item?: string; before?: number | null }
export const historyQuery = (q: SettingHistoryFilter) => ({ setting: q.setting, prefix: q.prefix, item: q.item, before: q.before ?? undefined });
export type { AnnouncementsResponse } from '../../../shared/api/orgs';
export interface AnnouncementBody { message: string; startsAt?: string | null; endsAt?: string | null }
export type { AccessLogPage } from '../../../shared/api/common';
