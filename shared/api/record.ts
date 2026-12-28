import type { ContributionCounts } from '../caseView.ts';
import type { Stage } from '../caseModel.ts';
import type { CAREER_CATEGORIES, CAREER_STATUSES, CONTRIBUTION_DEFINITIONS } from '../record.ts';
import type { Duty } from '../types.ts';

/**
 * What the record router (/api/record) answers for the Record and Career pages, each defined once for the server that
 * sends it and the client that reads it. The record lists a page at a time are in shared/recordLists.ts.
 */

/** A run of local days, and the timezone whose days they are. */
export interface RecordWindow { from: string; to: string; timezone: string }

/** A procedure a person has worked (GET /api/record/practice): how many cases, how many reached a verified outcome. */
export interface ProcedurePracticed { key: string; worked: number; verified: number; last: string; title: string; short: string }
export interface RecordPractice { procedures: ProcedurePracticed[] }

/** GET /api/record/summary: the Record page's overview of the window, and what the person holds now. */
export interface RecordSummary {
  window: RecordWindow;
  assigned: { total: number; waiting: number; blocked: number };
  contributions: ContributionCounts;
  personal: { activities: number; trainings: number; open_drafts: number; any_activity: boolean };
  definitions: typeof CONTRIBUTION_DEFINITIONS;
}

/** One work item a person contributed to in the window, with their latest entries on it and how many they made. */
export interface Contribution {
  /** The work item's, which `item` carries too: a list read a page at a time tells its rows apart by it. */
  id: string;
  item: { id: string; title: string; reference: string | null; stage: Stage; open: boolean; procedure_key: string | null };
  research: number; submitted: number; verified: number; resolved: boolean; last_at: string;
  events: Array<{ id: string; kind: string; step: string | null; occurred_at: string; summary: string }>;
  events_total: number;
}
/** GET /api/record/contributions: a page of them, newest first, how many there are in all, and where the next page starts. */
export interface ContributionPage { rows: Contribution[]; total: number; next: number | null }

/** A fact an entry drafted from work stands on: what the person recorded, on which day, and the case entry it came from. */
export interface DraftFact { text: string; date: string; source: { kind: string; event_id: string } }
/** An entry drafted from the person's own work on a case (ADR-0030), theirs alone; `activity_id` once kept in the record. */
export interface RecordDraft {
  id: string; user_id: string; work_item_id: string | null; title: string; facts: DraftFact[]; wording: string;
  wording_source: 'template' | 'ai' | 'person'; activity_id: string | null; version: number; created_at: string; updated_at: string;
}
/** POST /api/record/drafts/from-work: the draft, the others who worked the case, whether it was already started, and whether it now has facts recorded since. */
export type DraftFromWork = RecordDraft & { collaborators: string[]; existing?: true; updated?: true };
/** POST /api/record/drafts/:id/save: the draft as kept, and the private entry it became. */
export interface SavedDraft { draft: RecordDraft; activity_id: string }

export type CareerCategory = (typeof CAREER_CATEGORIES)[number];
export type CareerStatus = (typeof CAREER_STATUSES)[number];
export interface CareerStep {
  id: string; user_id: string; title: string; category: CareerCategory; status: CareerStatus; due_date: string | null; notes: string | null;
  source_label: string | null; source_url: string | null; source_checked_on: string | null;
  version: number; deleted_at: string | null; created_at: string; updated_at: string;
}
/** GET /api/record/career: who the person is now, their plan, readiness inputs, steps and completed training. */
export interface CareerOverview {
  profile: {
    first_name: string; last_name: string; rank_id: string | null; rank_name: string | null; grade: string | null; mos: string | null; eas: string | null;
    billet: string | null; unit_name: string | null;
  };
  plan: { military_goal: string | null; civilian_interests: string | null; updated_at: string } | null;
  readiness: {
    pme_complete: string | null; degree: string | null; college_credits: number | null; ceus: number | null;
    rifle_qual: string | null; mcmap_belt: string | null; pft_score: number | null; cft_score: number | null;
  } | null;
  steps: CareerStep[];
  training: { n: number; hours: number };
}

/**
 * One page of a tab of the Duty page (GET /api/record/duty/list), newest first; `next` asks for the page after it and is
 * null on the last. The first page also says how many the tab holds with its filters, counted up to a thousand
 * (`total_more` past that).
 */
export interface DutyPage { duties: Duty[]; next: string | null; total?: number; total_more?: boolean }
/** What the Duty page adds up from all of the reader's duty, and how many each tab holds, whatever page is open. */
export interface DutySummary {
  mine: { duties: number; hours: number; calculated_points: number; approved_points: number; pending: number; returned: number };
  tabs: { mine: number; recorded: number; units: number; units_more: boolean };
  /** The units a tab may be narrowed to: those whose shared records the reader views, and their own. */
  units: Array<{ id: string; name: string }>;
}
