/**
 * What the signed-in person's own routes answer (server/routes/me.ts): who they are and what they may do, their
 * settings, sessions and second factors, and their readiness figures. Types only.
 */
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/server';
import type { MetricsConfig } from '../constants.ts';
import type { PeriodKey } from '../metrics.ts';
import type { OrgPermission, OrgRole, PlatformPermission, PlatformRole } from '../permissions.ts';
import type { Prefs } from '../schemas.ts';
import type { Rank } from '../types.ts';
import type { DemoStatus } from './demo.ts';
import type { OrgStatus } from './orgs.ts';
import type { Brand } from '../branding.ts';
import type { MenuGroupId, ModuleChoices, ModuleId } from '../modules.ts';
import type { TodayLayout } from '../todayLayout.ts';

/** A unit a person can switch to (ADR-0006): "full" reads its shared records, "overview" is what a member sees. */
/** org_id: the Unit Instance the unit belongs to, so a page can show that Unit Instance's mark beside it (ADR-0078). */
export interface UnitView { id: string; name: string; short_name: string | null; parent_id: string | null; org_id: string | null; depth: number; level: 'full' | 'overview'; member: boolean; teams: number }

/** A Unit Instance the person belongs to or holds a role in, with what they may do in it (ADR-0006). */
export interface OrgSummary {
  id: string; name: string; short_name: string | null; status: OrgStatus; root_unit_id: string | null;
  roles: OrgRole[]; permissions: OrgPermission[]; expiresAt: string | null; member: boolean;
}

/**
 * The signed-in account as each request holds it, less its stored preferences: never its credentials, lockout or epoch,
 * and with its Vantage staff roles. The server's SessionUser adds the preferences; GET /me sends it as IdentityUser.
 */
export interface SignedInAccount {
  id: string; username: string; email: string | null; first_name: string; last_name: string; middle_initial: string | null;
  rank_id: string | null; mos: string | null; eas: string | null; active: number; must_change_password: number;
  totp_enabled: number; last_login_at: string | null; created_at: string; updated_at: string;
  /** Vantage staff roles (ADR-0006). They run the service and confer nothing inside an organization. */
  platform: PlatformRole[];
  platformPermissions: PlatformPermission[];
  timezone?: string | null;
}

/** The account as the person's own pages read it: never its credentials, its preferences (sent beside it) or a whole EDIPI. */
export interface IdentityUser extends SignedInAccount {
  rank: Rank | null;
  passkeys: number;
  /** The EDIPI the person's counseling worksheets print: proved by their CAC, or typed by them (ADR-0033). Only its last four. */
  edipi_on_file: { source: 'account' | 'typed'; last4: string } | null;
}

/** GET /me: who the person is, what they may do and where, and the instance they are signed in to. */
export interface Identity {
  user: IdentityUser;
  prefs: Prefs;
  /** What the person's own Unit Instance sets where they have not chosen (ADR-0012). */
  unitDefaults: {
    reportPeriod: PeriodKey | null; brand: (Brand & { orgId: string }) | null;
    /** The modules the person's own Unit Instance offers or leaves out (ADR-0079); null when they belong to none. */
    modules: ModuleChoices | null;
    /** Its layout of Today (ADR-0080); null where it follows the service's, or they belong to none. */
    todayLayout: TodayLayout | null;
  };
  memberships: Array<{ unit_id: string; is_primary: number; billet: string | null; joined_at: string; unit_name: string; unit_short: string | null; unit_code: string; parent_id: string | null }>;
  primaryUnitId: string | null; homeUnitId: string | null; unitIds: string[]; readableUnitIds: string[]; ownedUnitIds: string[]; viewableUnitIds: string[];
  views: UnitView[]; defaultViewId: string | null;
  permissions: Record<string, number>; positions: Record<string, number>;
  roles: Array<{ unit_id: string; id: string; name: string; color: string | null; position: number; permissions: number }>;
  /** A team-only console is available without a Unit Instance role. */
  teamConsoleOnly?: boolean;
  canLead: boolean; manageableUnits: string[]; counselUnits: string[]; exportUnits: string[];
  orgs: OrgSummary[];
  platform: { roles: PlatformRole[]; permissions: PlatformPermission[] };
  /** Read-only access an organization approved for this staff member, while it lasts. */
  vantageAccess: Array<{ grantId: string; orgId: string; expiresAt: string; reason: string }>;
  /** stepUp: how this person can confirm it is them; empty means only signing in again does. */
  session: { id: string; method: string; sudoUntil: string | null; stepUp: Array<'password' | 'cac' | 'oidc'> };
  /** The demo and the person's workspace in it, on a demo instance only. */
  demo: DemoStatus | null;
  instance: {
    accessMode: 'accounts' | 'demo'; displayName: string; organizationName: string; reportMarking: string; emailEnabled: boolean;
    attachmentsEnabled: boolean; aiEnabled: boolean; maradminsEnabled: boolean; selfServiceUnits: boolean; metrics: MetricsConfig; timezone: string;
    /** The one sign-in the deployment accepts, the card or the organization's provider: no password or passkey is used there. Null where others are. */
    onlySignIn: 'cac' | 'organization' | null;
    /** The service's brand (ADR-0078): what everyone sees where neither they nor their Unit Instance chose. */
    brand: Brand;
    /** The modules the service leaves out where a Unit Instance has not chosen, and the menu's order, null for Vantage's own (ADR-0079). */
    modulesOff: ModuleId[];
    menuOrder: MenuGroupId[] | null;
    /** Today's layout for everyone who has not arranged their own and whose Unit Instance has not chosen (ADR-0080). */
    todayLayout: TodayLayout | null;
  };
}

/** The profile fields a save changed; none when nothing differed. */
export interface ProfileSaved { ok: true; changed: string[] }

/** The EDIPI one's own worksheets print, typed by oneself (ADR-0033): whether it changed, and whether one is on file. */
export interface FormEdipiSaved { ok: true; changed: boolean; on_file: boolean }

export interface PasswordChanged { ok: true; otherSessionsRevoked: number }

/** One of the person's sessions, by the short id its list shows. */
export interface SessionView {
  id: string; current: boolean; created_at: string; last_used_at: string; expires_at: string; absolute_expires_at: string;
  method: string; ip: string | null; user_agent: string | null;
}
export interface Sessions { sessions: SessionView[] }
export interface OtherSessionsRevoked { ok: true; revoked: number }
/** Signing out one session; `current` when it was the one asking, which is signing out. */
export interface SessionRevoked { ok: true; current: boolean }

/** An authenticator app being set up: the secret, as a link and as a QR code image. */
export interface TotpSetup { secret: string; otpauth: string; qr: string }
/** Recovery codes, shown once. */
export interface RecoveryCodes { ok: true; recoveryCodes: string[] }

export interface PasskeyView { id: string; name: string; device_type: string | null; backed_up: number; created_at: string; last_used_at: string | null; transports: string[] }
export interface Passkeys { passkeys: PasskeyView[]; rpId: string }
export type PasskeyRegistrationOptions = PublicKeyCredentialCreationOptionsJSON;
export interface PasskeyAdded { ok: true; passkey: { id: string; name: string }; passkeys: PasskeyView[] }
export interface PasskeyRemoved { ok: true; passkeys: PasskeyView[] }

/**
 * The readiness figures a Marine keeps, and their rank's grade and abbreviation. A figure not entered is null. Declared
 * as a type, not an interface, so it can be passed where the estimators take a record of figures.
 */
export type Readiness = {
  pft_score: number | null; cft_score: number | null; rifle_qual: string | null; mcmap_belt: string | null;
  ceus: number | null; college_credits: number | null; degree: string | null; pme_complete: string | null;
  cmd_character: number | null; cmd_mos: number | null; cmd_leadership: number | null; fitrep_period_end: string | null;
  /** What a JEPES estimate reads beyond the figures above (ADR-0046). */
  rifle_destroys: number | null; rifle_drills: number | null; mcmap_instructor: number | null; associate_degrees: number | null; courses_in_service: number | null;
  courses_in_grade: number | null; mos_qual_points: number | null; bonus_di_school: number | null; bonus_recruiter_school: number | null;
  bonus_msg_school: number | null; bonus_combat_instructor: number | null; bonus_security_forces: number | null;
  bonus_reserve_affiliation: number | null; recruiting_referrals: number | null;
  rank_grade: string | null; rank_abbr: string | null;
};
/** A readiness read: the figures, or an empty object for an account that is not there. */
export type ReadinessRead = Partial<Readiness>;

/** The weekly digest as it would go out now, and whether it can be sent. */
export interface DigestPreview { subject: string; text: string; stats: { activities: number; overdue: number }; emailEnabled: boolean; hasEmail: boolean }

export interface EmailConfirmed { ok: true; email: string }

/** A fitness report the person received (ADR-0047), as its columns are stored: theirs alone, a leader reads only the ones shared. */
export interface FitnessReport {
  id: string; user_id: string; version: number; created_at: string; updated_at: string;
  period_from: string; period_to: string; occasion: string; report_type: string; grade: string; rs_label: string | null;
  marks: string | null; rpt_avg: number | null; rs_avg: number | null; rs_high: number | null;
  reports_at_processing: number | null; reports_cumulative: number | null; rv_at_processing: number | null; cum_rv_printed: number | null; shared: number;
}
/** GET /me/fitness-reports: the person's own reports, newest period first. */
export interface FitnessReports { reports: FitnessReport[] }
/** GET /me/readiness/:id/fitness-reports: one's own, or only the ones a Marine shares with the leaders who see their readiness. */
export interface MemberFitnessReports { reports: FitnessReport[]; shared_only: boolean }

/** GET /me/audit: an entry about the reader that someone else wrote, and who did. An EDIPI in its words goes out masked. */
export interface MyAccessRow { seq: number; id: string; action: string; entity: string | null; entity_id: string | null; detail: string | null; at: string; first_name: string | null; last_name: string | null; rank_abbr: string | null }
/**
 * GET /me/activity: the reader's own activity, what they did and what happened on their account with nobody signed in
 * (`by: 'account'`). No address, no unit or Unit Instance field and no id of anyone is in it; an entry's words may still
 * name a unit.
 */
export interface MyActivityRow { seq: number; id: string; at: string; action: string; category: string | null; entity: string | null; detail: string | null; by: 'you' | 'account' }
