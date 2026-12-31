/**
 * The consoles' trend graphs and activity feeds (ADR-0054): a Unit Instance's and the service's counts day by day, and
 * the newest entries of an audit trail with every EDIPI left out. Counts and dates, never a record (ADR-0010).
 */

/** The windows a trend graph offers, in days, today last. */
export const TREND_DAYS = [30, 90] as const;
export type TrendDays = (typeof TREND_DAYS)[number];

/** One day of a Unit Instance. Null where nothing was counted for that day: before the count began, or before it was founded. */
export interface InstanceDay {
  day: string;
  signedIn: number | null;
  auditEntries: number | null;
  members: number | null;
  files: number | null;
  bytes: number | null;
}

export interface ServiceDay {
  day: string;
  signedIn: number | null;
  auditEntries: number | null;
  accounts: number | null;
  instances: number | null;
  databaseBytes: number | null;
}

/**
 * The first day a figure of each kind was kept for the scope, and today where none is kept yet, since today is counted
 * as a trend is read. `happened` is for what happened on a day: it is read back from the audit trail, so it reaches
 * the days before the first count. `standing` is for a day's standing figures, which are taken only on the day
 * itself. A day without a figure before that day is one the counting had not reached; a later one is a day the count
 * did not run.
 */
export interface TrendBegan { happened: string; standing: string }

export interface Trend<D> { timezone: string; from: string; to: string; began: TrendBegan; days: D[] }

export type TrendFormat = 'number' | 'bytes';
export interface TrendMetric<K extends string> {
  key: K; label: string; question: string; format: TrendFormat; level: boolean;
  /** A day's count of people, each once: the days are never added up, as one person can sign in on many of them. */
  apart?: boolean;
}

/** What a Unit Instance's graph can show. A level is the day's standing figure; the others are what happened that day. */
export const INSTANCE_METRICS: ReadonlyArray<TrendMetric<Exclude<keyof InstanceDay, 'day'>>> = [
  { key: 'signedIn', label: 'Members who signed in', question: 'How many members signed in each day?', format: 'number', level: false, apart: true },
  { key: 'auditEntries', label: 'Audit trail entries', question: 'How many entries did the audit trail gain each day?', format: 'number', level: false },
  { key: 'members', label: 'Members', question: 'How many members did it have each day?', format: 'number', level: true },
  { key: 'files', label: 'Files kept', question: 'How many files did it keep each day?', format: 'number', level: true },
  { key: 'bytes', label: 'Storage', question: 'How much room did its files take each day?', format: 'bytes', level: true },
];

export const SERVICE_METRICS: ReadonlyArray<TrendMetric<Exclude<keyof ServiceDay, 'day'>>> = [
  { key: 'signedIn', label: 'People who signed in', question: 'How many people signed in each day?', format: 'number', level: false, apart: true },
  { key: 'auditEntries', label: 'Audit trail entries', question: 'How many audit trail entries were written each day?', format: 'number', level: false },
  { key: 'accounts', label: 'Active accounts', question: 'How many active accounts were there each day?', format: 'number', level: true },
  { key: 'instances', label: 'Active Unit Instances', question: 'How many Unit Instances were active each day?', format: 'number', level: true },
  { key: 'databaseBytes', label: 'Database size', question: 'How large was the database each day?', format: 'bytes', level: true },
];

export const ACTIVITY_FEED_SIZE = 12;

/** One entry of an activity feed: who, what and when, with no address, no account id and no EDIPI. */
export interface ActivityItem {
  seq: number;
  at: string;
  action: string;
  category: string | null;
  /** The person's name, or their username when it is not one Vantage made from a card; null for the service. */
  actor: string | null;
  entity: string | null;
  /** The entry's words, cut short, with every EDIPI masked to its last four digits. */
  detail: string | null;
  /**
   * How many entries in a row this line stands for: the same action by the same actor in the same words, such as the
   * sessions one prune ended. `seq` and `at` are the newest of them. `times_more` says the count stopped at the read's end.
   */
  times: number;
  times_more: boolean;
}
/** A console's Recent activity tile: the trail's newest entries. */
export interface ActivityFeed { items: ActivityItem[] }
