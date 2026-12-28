import type { Visibility } from './constants.ts';
import type { Activity, Project, RecordRows, Task } from './types.ts';

/**
 * The record lists a page at a time (GET /api/record/lists/:table, ADR-0032 §1): what the reader may read is decided in
 * SQL before a page is cut, each page goes on from a cursor on the table's order and its id, and what a page adds up
 * comes from the whole filtered list rather than the rows it has loaded. Types only, so no page carries the server's checks.
 */

export const RECORD_LIST_TABLES = ['activities', 'projects', 'tasks', 'goals', 'trainings', 'awards', 'counselings'] as const;
export type RecordListTable = (typeof RECORD_LIST_TABLES)[number];
export const isRecordListTable = (v: string): v is RecordListTable => (RECORD_LIST_TABLES as readonly string[]).includes(v);

/** Rows on a page unless it asks for fewer, and the most it may ask for. */
export const RECORD_PAGE = 50;
export const RECORD_PAGE_MAX = 100;
/** A list's size is counted up to this; past it the first page says "more than", as the Duty page does. */
export const RECORD_COUNTED = 1000;

export const ACTIVITY_SORTS = ['date', 'value', 'updated', 'strength'] as const;
export type ActivitySort = (typeof ACTIVITY_SORTS)[number];
export const ACTIVITY_QUALITIES = ['needs-detail', 'untagged', 'no-numbers', 'duplicates'] as const;
export type ActivityQuality = (typeof ACTIVITY_QUALITIES)[number];

/** The reader's recycle bin (their own deleted rows) instead of the live list. Every list takes it. */
interface BinFilter { deleted?: boolean }
/** A period, both days included, by the days a record covers (ADR-0018); checked by the one range rule (ADR-0038). */
interface PeriodFilter { from?: string; to?: string }

export interface ActivityListFilters extends BinFilter, PeriodFilter {
  /** Only the reader's own entries, or only everyone else's. */
  owner?: 'mine' | 'others';
  category?: string;
  /** An evaluation area of the reader's track (jepes or fitrep), or `Unassigned`: an entry's area as mapAreaToTrack reads it. */
  area?: string;
  quality?: ActivityQuality;
  /** Text in the title, result, organization, system, notes, category or area. */
  q?: string;
  sort?: ActivitySort;
}
export interface TaskListFilters extends BinFilter, PeriodFilter {
  /** Only what the reader holds: assigned to them, or theirs and assigned to nobody. */
  mine?: boolean;
  status?: 'open' | 'completed';
  project_id?: string;
  /** The reader's today, YYYY-MM-DD, for the summary's overdue and this-week groups. */
  today?: string;
}
export interface GoalListFilters extends BinFilter {
  status?: 'active' | 'all';
  /** Only the reader's own goals: assigned to them, or theirs and assigned to nobody. */
  mine?: boolean;
}
export type ProjectListFilters = BinFilter;
export type CareerListFilters = BinFilter & PeriodFilter;
/** Career's tiles, read without a page: of every row the reader may read, or of their recycle bin, never of a period. */
export type CareerSummaryFilters = BinFilter;
/** The shell's task badge: the one count read without a page, by what the reader holds and whether it is done. */
export type TaskCountFilters = Pick<TaskListFilters, 'mine' | 'status'>;

export interface RecordListFilters {
  activities: ActivityListFilters; projects: ProjectListFilters; tasks: TaskListFilters; goals: GoalListFilters;
  trainings: CareerListFilters; awards: CareerListFilters; counselings: CareerListFilters;
}

/** An activity on a list, with whether another readable entry looks like the same work (shared/duplicates.ts). */
export type ListedActivity = Activity & { duplicate: boolean };
/** A project on a list, with what is filed under it that the reader may read. */
export type ListedProject = Project & { task_count: number; tasks_done: number; activity_count: number };
/** A task on a list, with the name of the project it is filed under, where the reader may read that project. */
export type ListedTask = Task & { project_name?: string };
export interface RecordListRows {
  activities: ListedActivity; projects: ListedProject; tasks: ListedTask; goals: RecordRows['goals'];
  trainings: RecordRows['trainings']; awards: RecordRows['awards']; counselings: RecordRows['counselings'];
}

/**
 * What the Activities page adds up from the whole filtered list: how many, the dollars that add up (aggregateMetrics),
 * how many say an outcome. A planned entry is listed and counted, and adds nothing to the other two until it is done, as
 * the Analysis has it; `planned` says how many wait, where any do. The possible duplicates, whether any entry is someone else's and whether there is any entry
 * at all are of every entry the reader may read in the live list (or the bin), as the page has always counted them,
 * whatever the filters: an empty list then says whether nothing is logged yet or nothing matches.
 */
export interface ActivityListSummary {
  count: number; summable_dollars: number; with_outcome: number; duplicates: number; has_shared: boolean; has_entries: boolean;
  /** The entries listed that are planned and not yet done. Left out when there are none. */
  planned?: number;
  /** The duplicate screen reads at most the per-person record limit, the reader's own first; set when there were more. */
  duplicates_more?: boolean;
}
/** Every training the reader may read with the filters: hours and CEUs added up. */
export interface TrainingListSummary { count: number; hours: number; ceus: number }
export interface AwardListSummary { count: number; in_progress: number; presented: number }
/** Counselings waiting for the reader's acknowledgement, and those they wrote that are not final yet (shared/counseling.ts). */
export interface CounselingListSummary { count: number; awaiting_ack: number; own_drafts: number }
/** The Tasks page's groups, by the reader's `today`, over the list with every filter but its status. */
export interface TaskListSummary { overdue: number; this_week: number; later: number; done: number; open: number }

export interface RecordListSummaries {
  activities: ActivityListSummary; tasks: TaskListSummary; trainings: TrainingListSummary; awards: AwardListSummary; counselings: CounselingListSummary;
}
export type SummarizedTable = keyof RecordListSummaries;
/**
 * The lists whose summary is also read without a page (Career's tiles for the sections it does not have open), by the
 * bin alone. Every other list's summary comes with its first page.
 */
export const CAREER_TABLES = ['trainings', 'awards', 'counselings'] as const;
export type CareerTable = (typeof CAREER_TABLES)[number];
export const isCareerTable = (v: string): v is CareerTable => (CAREER_TABLES as readonly string[]).includes(v);

/**
 * One page of a list. `next` asks for the page after it and is null on the last. The first page also says how many the
 * list holds with its filters, counted up to RECORD_COUNTED, and what the page shows added up (`summary`, where the
 * table has one).
 */
export interface RecordListPage<T extends RecordListTable> {
  rows: Array<RecordListRows[T]>;
  next: string | null;
  total?: number;
  total_more?: boolean;
  summary?: T extends SummarizedTable ? RecordListSummaries[T] : never;
}

/**
 * The reader's own live activities, whole, as Readiness reads them (GET /api/record/lists/activities/own): nobody else's,
 * so the unit's entries never crowd them out. Own entries cannot pass the per-person record limit, which is the whole
 * list's cap; should a lowered limit leave someone holding more, `total` is more than the rows given, and the page says so.
 */
export interface OwnActivities { rows: Array<RecordRows['activities']>; total: number }

/** How many rows a list holds with its filters, counted up to RECORD_COUNTED: a badge's figure. */
export interface RecordListCount { total: number; total_more: boolean }

/** A project the reader may file an entry or a task under, by name. */
export interface ProjectChoice { id: string; name: string }
export interface ProjectChoices {
  projects: ProjectChoice[];
  /** Set when there were more than RECORD_COUNTED; the one asked for by `include` is always there when the reader may read it. */
  more: boolean;
}

/** One row of a CSV file, as the import dialog screens it: its position in the file, its id if it names one, and what a duplicate is judged by. */
export interface ImportScreenRow { index: number; id?: string | null; title?: string | null; date?: string | null; start_time?: string | null; dollar_amount?: number | null; quantity?: number | null }
/**
 * What the server found against the reader's own live activities (screenImport, as the record import screens): the rows
 * that update one of them, with where it stands now, and of the rest, the exact and near duplicates by their index.
 */
export interface ActivityImportScreen {
  updates: Array<{ index: number; id: string; visibility: Visibility; unit_id: string | null }>;
  exact: number[];
  near: Array<{ index: number; match: { id: string; title: string | null; date: string | null }; score: number }>;
}
