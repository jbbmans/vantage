import type { Analysis } from '../analytics.ts';
import type { MetricsConfig } from '../constants.ts';
import type { Track } from '../evaluationTracks.ts';
import type { MaradminDateKind, MaradminReading } from '../maradminText.ts';
import type { CatalogEntry, MetricFigure, MetricPoint } from '../metricEngine.ts';
import type { Metrics } from '../metrics.ts';
import type { Narrative } from '../narrative.ts';
import type { RecordTable } from '../schemas.ts';
import type { Activity, Timeframed } from '../types.ts';
import type { CaseWork } from '../writer/compose.ts';
import type { PackageGroup } from '../writer/package.ts';
import type { WorksheetBlocks } from '../writer/worksheet.ts';

/**
 * What the general router (server/routes/misc.ts) answers, where another shared module does not already say: the report
 * studio, figures, reports, AI assistance, MARADMINs, search and product events. The server checks what it sends
 * against these.
 */

// The report studio (server/services/reportStudio.ts)

/** A report package as stored. */
export interface ReportDraft {
  id: string; user_id: string; subject_id: string; unit_id: string | null; visibility: string;
  title: string; period_start: string; period_end: string; track: string;
  latest_revision: number; version: number; deleted_at: string | null; created_at: string; updated_at: string;
}

/** One page of the packages one may open, newest first; next_cursor names the page after it, or null on the last. */
export interface ReportDraftPage { drafts: ReportDraft[]; next_cursor: string | null }

/** A section as a save sends it. */
export interface Section { heading: string; body: string; source_ids?: string[] }

/** What a written report's own text takes at most, in characters: its title, each section's heading and text, and a revision's note. */
export const REPORT_LIMITS = { title: 200, heading: 200, body: 20_000, note: 500 } as const;

/** A section as saved: the save always writes the records it cites, an empty list when it cites none. */
export interface SavedSection extends Section { source_ids: string[] }

export interface SourceRef { table: RecordTable; id: string; version: number }

export interface SourceSnapshot extends SourceRef {
  title: string; date: string | null; user_id: string;
  quantity: number | null; unit_label: string | null;
  dollar_amount: number | null; dollar_type: string | null; result: string | null;
}

export interface StaleSource { table: string; id: string; title: string; expected_version: number; actual_version: number | null; reason: string }

/** A saved revision, its sections and the records it cited read back. */
export interface ReportRevision {
  id: string; report_id: string; revision: number; title: string; period_start: string; period_end: string;
  sections: SavedSection[]; source_snapshots: SourceSnapshot[]; note: string | null; created_by: string; created_at: string;
}

/** A revision as a package's history lists it, with who saved it. */
export interface RevisionListing {
  revision: number; title: string; period_start: string; period_end: string; note: string | null; created_at: string; created_by: string;
  first_name: string; last_name: string;
}

/** GET /api/studio/reports/:id: the package, its revisions, the newest one, what it may cite, what it cites as that stands now, and what changed since. */
export interface ReportDraftView {
  draft: ReportDraft;
  revisions: RevisionListing[];
  latest: ReportRevision | null;
  sources: SourceSnapshot[];
  cited: SourceSnapshot[];
  drift: StaleSource[];
}

/** POST /api/studio/reports/:id/revisions: the package after the save, and the revision saved. */
export interface SavedRevision { draft: ReportDraft; revision: ReportRevision }

/** GET /api/studio/reports/:id/revisions/:revision: the package, one saved revision, and what changed since it was saved. */
export interface RevisionRead { draft: ReportDraft; revision: ReportRevision; drift: StaleSource[] }

// Figures (server/services/metrics.ts)

export interface MetricBreakdown { dimension: string; value: string; totals: MetricFigure[] }

/**
 * The report as /metrics answers it: every figure without the outcome ids behind it. The page opens a figure's outcomes
 * through /metrics/contributors, a page at a time, so the report stays the size of its figures however many records
 * they count.
 */
export interface MetricsReport {
  period: { from: string; to: string };
  prior: { from: string; to: string };
  headline: MetricFigure[];
  tracked: MetricFigure[];
  priorHeadline: MetricFigure[];
  monthly: Array<{ metricId: string; metricLabel: string; unit: string; points: MetricPoint[] }>;
  byCategory: MetricBreakdown[];
  byArea: MetricBreakdown[];
  catalog: CatalogEntry[];
  outcomesWithMeasures: number;
}

export interface MetricContributor {
  id: string; table: 'activities' | 'trainings'; date: string; end_date: string | null; ongoing: boolean; title: string;
  user_id: string; unit_id: string | null; value: number; unit: string;
}

/** The outcomes behind one figure: how many, what they add to, and the first DRILL_LIMIT of them, newest first. */
export interface MetricContributorList { count: number; value: number; records: MetricContributor[] }

// Reports (server/services/reports.ts, server/services/analytics.ts)

/** A unit a report about another Marine was drawn from. */
export interface ReportUnit { id: string; name: string; short_name: string | null }

export interface ReportPerson { first_name: string; last_name: string; mos: string | null; rank_abbr: string | null; rank_grade: string | null }

/**
 * An entry as a report reads it: what the narrative, the package, the worksheet and the measures use, and nothing else.
 * The whole timeframe is selected, so each part of it is there, null at most.
 */
export type ReportActivity = Pick<Activity,
  'id' | 'unit_id' | 'visibility' | 'date' | 'title' | 'category' | 'eval_area'
  | 'quantity' | 'unit_label' | 'dollar_amount' | 'dollar_type' | 'result' | 'organization' | 'system' | 'status'>
  & Required<Pick<Timeframed, 'end_date' | 'start_time' | 'end_time' | 'ongoing'>>;

/** GET /api/reports: a Marine's evaluation input for a period, written as the narrative, the package and the worksheet. */
export interface Report {
  from: string; to: string; label: string; track: Track;
  /** Left out when the account is gone. */
  person?: ReportPerson;
  /** About another Marine, the unit it was built for, and every unit it was drawn from, that one first. */
  unit?: ReportUnit;
  units: ReportUnit[];
  subject: string;
  narrative: Narrative;
  casework: CaseWork;
  recentFrom: string | null;
  pkg: PackageGroup[];
  metrics: Metrics;
  metricsConfig: MetricsConfig;
  activities: ReportActivity[];
  awards: Array<{ name: string; period_start: string | null; date: string | null; status: string }>;
  trainings: Array<{ title: string; date: string | null; end_date: string | null; start_time: string | null; end_time: string | null; ongoing: number; hours: number | null; status: string | null }>;
  /** The MRO worksheet's PME and Other blocks, for FITREP input only. */
  worksheet: WorksheetBlocks | null;
  counts: { activities: number; awards: number; trainingHours: number };
  generatedAt: string;
}

/** GET /api/reports/analysis: the full analysis of a period against the one before it. */
export interface AnalysisReport extends Analysis {
  subject: string;
  /** Left out when the account is gone. */
  person?: ReportPerson;
  /** About another Marine, the unit it was drawn for (the anchor), and every unit it was drawn from, that one first. */
  unit?: ReportUnit;
  units: ReportUnit[];
  track: Track; generatedAt: string; label: string; metricsConfig: MetricsConfig;
}

// AI assistance (server/services/ai.ts)

export interface AiWorkflow { id: string; label: string; data: string }

/** GET /api/ai/status: whether assistance is on, the models, the workflows, and the reader's own use today. */
export interface AiStatus {
  enabled: boolean; configured: boolean; available: boolean; locked: boolean;
  provider: string; models: string[]; default_model: string; workflows: readonly AiWorkflow[];
  /** The reader's tokens and requests today, against their daily limit; left out when no reader is named. */
  daily?: { used_tokens: number; requests: number; limit_tokens: number };
  notice: string;
}

export interface AiModelUsage { model: string; requests: number; total_tokens: number; failures: number }

/** What the Vantage Administrator console is told: every reader's use today, and the provider's standing. */
export interface AiOperatorStatus extends Omit<AiStatus, 'daily'> {
  daily: { requests: number; total_tokens: number; failures: number; budget_tokens: number };
  by_model_30d: AiModelUsage[];
  locked_at: string | null; unlock_url: string | null; last_error_at: string | null; last_error_code: string | number | null;
  /** The gateway's x-request-id on the last failure, for its support desk. */
  last_error_request_id: string | null;
  /** The gateway's 24-hour credit window, as its last answer reported it. */
  gateway_credits: { limit: number | null; remaining: number; at: string } | null;
  /** Listed models the gateway is retiring (Deprecation and Sunset headers) or has retired (410), with the successor. */
  model_notices: Array<{ model: string; status: 'deprecated' | 'retired'; successor: string | null; sunset: string | null; at: string }>;
  key_fingerprint: string | null; base_url: string;
}

/** POST /api/ai/assist: a suggestion only, as JSON the workflow asked for, and what it cost. */
export interface AiAssistResult {
  request_id: string; workflow: string; model: string;
  output: Record<string, unknown>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

// MARADMINs (server/services/maradmins.ts)

/**
 * What is read from a MARADMIN's text and kept for its line in the list (ADR-0068): the pay grades, MOSs and components
 * it names, whether it is addressed to every Marine, the days it sets, and the MARADMINs it cancels or changes.
 */
export interface MaradminFacts {
  grades: string[]; mos: string[]; components: string[]; allMarines: boolean;
  dates: Array<{ kind: MaradminDateKind; date: string }>; cancels: string[]; changes: string[];
}

/** A MARADMIN as listed, with whether the reader has read or saved it, and whether it names the reader. */
export interface Maradmin {
  id: string; number: string; title: string; summary: string; url: string; tags: string[]; audience: string[];
  published_at: string; source_hash: string | null; fetched_at: string;
  read_at: string | null; saved_at: string | null;
  /** Whether Vantage holds its text, and where it came from. */
  has_text: boolean; body_source: 'feed' | 'page' | null;
  /** What cancelled it ("MARADMIN 612/26", "cancellation notice 026/26"), and when; null while it stands. */
  cancelled_by: string | null; cancelled_at: string | null;
  facts: MaradminFacts | null;
  /** It names the reader's pay grade, their MOS, or both. */
  for_you: Array<'grade' | 'mos'>;
}

/** GET /api/maradmins/:id: one message, its text and everything read from it. `text_cut` when the message is longer than the text Vantage keeps. */
export type MaradminDetail = Maradmin & { body: string | null; text_cut: boolean; reading: MaradminReading };

export interface MaradminSyncState { enabled: boolean; source: string; lastSuccess: string | null; lastError: string | null; count: number; withText: number }

/** GET /api/maradmins: the newest MARADMINs and the feed's standing. */
export interface MaradminList {
  rows: Maradmin[];
  /** Where the list came from and how fresh it is; `error` is what a sync this request waited for ran into. */
  sync: MaradminSyncState & { error: string | null };
}

/** PUT /api/maradmins/:id/state: when the reader read and saved it, now. */
export interface MaradminMark { ok: boolean; read_at: string | null; saved_at: string | null }

// Search and product events

/** One thing the command palette found: what kind it is, what to call it, and where it opens. */
export interface SearchResult { type: string; id: string; title: string; subtitle: string | null; to: string }

/** GET /api/search: at most 30 things the reader may open whose names match. */
export interface SearchResults { results: SearchResult[] }

export interface RejectedEvent { name: string; reason: string }

/** POST /api/events: how many events were kept, and why each other one was not. */
export interface IngestResult { accepted: number; rejected: RejectedEvent[] }
