/**
 * Timed announcements and maintenance planned ahead, as the pages show them (ADR-0053). A service-wide announcement shows
 * in the app, both consoles and on the sign-in page; a Unit Instance's shows in the app to its members and in its
 * console. No schema library here: every page loads this at startup.
 */

/** The longest message an announcement carries. */
export const ANNOUNCEMENT_MAX = 300;
/** How far ahead an announcement may be set to start. */
export const ANNOUNCEMENT_AHEAD_DAYS = 90;
/** How long after its start an announcement may run before it ends on its own; none runs longer than a year. */
export const ANNOUNCEMENT_LONGEST_DAYS = 366;
/** How many announcements may be showing or waiting to show at once, service-wide and in one Unit Instance. */
export const ANNOUNCEMENTS_OPEN_MAX = { platform: 10, org: 5 } as const;

/** How far ahead maintenance may be scheduled, and the longest it may be planned to last (ADR-0011's week). */
export const MAINTENANCE_AHEAD_DAYS = 30;
export const MAINTENANCE_LONGEST_HOURS = 7 * 24;
/** What a window says when it has no message of its own, ahead of its start and while it holds the service closed. */
export const SCHEDULED_MAINTENANCE_MESSAGE = 'Vantage closes for scheduled maintenance.';

export type AnnouncementState = 'scheduled' | 'showing' | 'ended' | 'withdrawn';

/** An announcement as its console lists it. */
export interface Announcement {
  id: string;
  message: string;
  startsAt: string;
  endsAt: string | null;
  state: AnnouncementState;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
  withdrawnBy: string | null;
  withdrawnAt: string | null;
}

/** What a page shows: what is showing now, each with its end, and maintenance planned ahead. */
export interface LiveNotice {
  id: string;
  kind: 'announcement' | 'maintenance';
  /** Service-wide, or one Unit Instance's. */
  orgId: string | null;
  orgName: string | null;
  message: string;
  startsAt: string;
  endsAt: string | null;
}

export interface LiveNotices {
  notices: LiveNotice[];
  /** When what the reader is shown next changes: an announcement starts or ends, or maintenance begins. */
  nextChangeAt: string | null;
  serverTime: string;
}

export type ScheduledMaintenanceState = 'scheduled' | 'started' | 'cancelled' | 'missed';

/** Maintenance planned ahead, as the Maintenance page lists it. */
export interface ScheduledMaintenance {
  id: string;
  reason: string;
  message: string | null;
  startsAt: string;
  endsAt: string;
  status: ScheduledMaintenanceState;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  startedAt: string | null;
}
