import type { Announcement } from '../../../shared/announcements';

/** Which changes a history page reads: one setting, those under a prefix, one announcement or window, and from where. */
export interface SettingHistoryFilter { setting?: string; prefix?: string; item?: string; before?: number | null }
export const historyQuery = (q: SettingHistoryFilter) => ({ setting: q.setting, prefix: q.prefix, item: q.item, before: q.before ?? undefined });
export interface AnnouncementsResponse { announcements: Announcement[]; most: number }
export interface AnnouncementBody { message: string; startsAt?: string | null; endsAt?: string | null }
/** An access log a page at a time, newest first: `next` is the `before` of the page after it, null on the last. */
export interface AccessLogPage<Row> { rows: Row[]; next: number | null }
