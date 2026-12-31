/**
 * What the unit routes answer (server/routes/org.ts) beyond the team, member and personnel reads in shared/types.ts:
 * membership changes, invitations and join codes, roles, units, a unit's overview and output, and "why can they?".
 * Types only.
 */
import type { OrgRole } from '../permissions.ts';
import type { GoalProgress, PersonnelPersonRef, Role } from '../types.ts';
import type { InvitePayload } from './auth.ts';
import type { UnitExplanation } from './common.ts';

/** A Marine moved from one team to another: the roles carried and those that could not be, and what happened to their entries. */
export interface MoveResult { roles: string[]; rolesSkipped: string[]; entriesMoved: number; recordsFrozen: number; claimsReleased: number; sessionsRevoked: number }
export type MemberMoved = { ok: true } & MoveResult;

/** A Marine taken out of a unit, and everything that ended with the membership (ADR-0009, ADR-0010, ADR-0017). */
export interface MemberRemoved {
  ok: true;
  /** How many role grants in the unit ended. */
  roles: number;
  recordsFrozen: number; claimsReleased: number;
  /** The Unit Instance roles that ended because this was their last unit in it. */
  instanceRolesEnded: OrgRole[];
  /** Whether they led the unit, which ends with the membership (ADR-0013). */
  leaderEnded: boolean;
  responsibilitiesEnded: number; supervisionsEnded: number;
  sessionsRevoked: number;
}

/** An invitation made: its link, and whether it was emailed (and why not, when it was meant to be). */
export interface InviteCreated { ok: true; id: string; url: string; emailed: boolean; emailError?: string; expiresInDays: number }

/** An invitation still open, used or revoked, as the unit's list shows it, with who sent it. */
export interface InviteListed {
  id: string; email: string | null; payload: InvitePayload; expires_at: string; used_at: string | null; created_at: string;
  by_first: string | null; by_last: string | null;
}
export interface InviteList { invites: InviteListed[] }

/** A join code as its unit lists it: never the code itself, only its first five characters. */
export interface JoinCode {
  id: string; unit_id: string; code_hint: string; note: string | null; max_uses: number | null; uses: number;
  expires_at: string | null; revoked_at: string | null; created_at: string; role_id: string | null;
}
/** A join code made: the code, shown this once. */
export type JoinCodeCreated = JoinCode & { code: string };
export interface JoinCodeList { invites: JoinCode[] }
/** What a live join code leads to, before it is used. */
export interface JoinCodePeek { unit_id: string; unit_name: string; note: string | null }
export interface JoinedWithCode { unit_id: string; unit_name: string }

/** A role saved, and how many sessions ended so its holders pick it up. */
export type RoleUpdated = Role & { sessionsRevoked: number };
export interface RoleGranted { ok: true; sessionsRevoked: number; expires_at: string | null }

/** Leadership handed on, or nothing to do when the successor already leads the unit. */
export type LeadershipTransferred = { ok: true; already: true } | { ok: true; sessionsRevoked: number };

export interface WhyCan { units: UnitExplanation[] }

/** Figures a reader who cannot read the records sees only when enough people are behind them; otherwise null and withheld. */
export interface OverviewFigures { entries: number | null; contributors: number | null; dollars: number | null; withheld: boolean }

/** What a unit looks like from inside it (GET /org/units/:unitId/overview): its teams, totals and goals. */
export interface UnitOverview {
  unit: { id: string; name: string; short_name: string | null };
  parent: { id: string; name: string } | null;
  level: 'full' | 'overview';
  window: { from: string; to: string };
  totals: { members: number; teams: number } & OverviewFigures;
  teams: Array<{ unit_id: string; name: string; full_name: string; parent_id: string | null; members: number } & OverviewFigures>;
  /** Sent only when asked for: the pulse on Today shows totals, teams and goals, and the roster grows with the unit. */
  roster?: Array<{ id: string; name: string; rank_abbr: string | null; billet: string | null; team: string; unit_id: string }>;
  goals: Array<{ id: string; title: string; status: string; unit_id: string; period_end: string | null; unit_label: string | null; target_value: number | null; current_value: number; progress: GoalProgress }>;
  minimum_contributors: number;
}

/** What a unit produced in a window (GET /org/units/:unitId/dashboard), with each Marine the reader sees by Marine. */
export interface UnitDashboard {
  unit_id: string; from: string; to: string;
  /** How many units beneath it are counted in. */
  rolls_up: number;
  totals: {
    members: number; entries: number; contributors: number; dollars: number; reviewed: number; completeness: number;
    /** Entries shared in the window that are planned and not yet done: in none of the other figures. */
    planned: number;
    open_tasks: number; overdue_tasks: number; active_goals: number; goals_achieved: number; awards_in_progress: number;
    counseling_due: number;
    /** Counted from Marines whose records the reader may open (readiness_members of them); null when there are none. */
    avg_pft: number | null; avg_cft: number | null; readiness_reported: number | null; readiness_members: number;
  };
  by_category: Array<{ category: string; entries: number; dollars: number }>;
  by_area: Array<{ area: string; entries: number }>;
  weekly: Array<{ week: string; entries: number; dollars: number }>;
  by_team: Array<{ unit_id: string; name: string; members: number; entries: number; dollars: number; contributors: number }>;
  members: Array<{
    id: string; name: string; rank_abbr: string | null; billet: string | null; mos: string | null; team: string | null;
    entries: number; dollars: number; quantity: number; completeness: number | null; last_entry: string | null;
    open_tasks: number; overdue_tasks: number; last_counseling: string | null; counseling_due: boolean; readiness_complete: number;
  }>;
  awards_pipeline: Array<{ status: string; n: number }>;
}


/** PUT /org/units/:unitId/members/:userId: the fields the change saved. */
export interface MembershipSaved { ok: true; changed: string[] }
export interface ResponsibilityAdded { id: string }
/** Who may be named someone's supervisor in a unit, matching a search; `more` when the search stopped at its limit. */
/** `unit`: the unit the reader sees the person in (their own first), so two of one name and rank can be told apart. */
export interface SupervisorCandidates { results: Array<PersonnelPersonRef & { unit: string | null }>; more: boolean }
