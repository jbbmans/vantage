import { COUNSELING_STAGES } from './counseling.ts';
import { z } from 'zod';
import {
  EVAL_AREAS, ACTIVITY_STATUS, WORK_STATUS, PRIORITIES, GOAL_TYPES, GOAL_STATUS, GOAL_METRICS, GOAL_DIRECTIONS, GOAL_AGGREGATIONS, GOAL_MEASURED_FOR,
  TRAINING_TYPES, TRAINING_STATUS, AWARD_TYPES, AWARD_STATUS, COUNSELING_TYPES, VISIBILITIES, DEGREES, PME_STATUS, MCMAP_BELTS, RIFLE_QUALS, ACCENTS,
} from './constants.ts';
import { passwordProblem } from './password.ts';
import { parseTime, TIME_HINT } from './timeframe.ts';
import { isRangeDay } from './dateRange.ts';
import { SCORING_CONDITIONS } from './dutyScoring.ts';
import { cleanDescription, isEvidenceKind, type EvidenceKind } from './attachments.ts';
import { CEUS_MAX, COURSE_CODE_MAX, cleanCourseCode, courseKey } from './courses.ts';
import { MUTABLE_GROUPS } from './notifications.ts';
import { LAYOUT_MAX, TILE_ID, type HomeLayout } from './consoleHome.ts';
import { TUTORIAL_IDS } from './tutorials.ts';
import { TODAY_PANEL_IDS } from './todayLayout.ts';
import { OCCASIONS, REPORT_TYPES } from './fitrepMethod.ts';
import { isPlainEmail } from './emailAddress.ts';
import { isCardUsername } from './cardUsername.ts';
import { roundMoney } from './money.ts';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUL = '\u0000';

export const isoDate = z.string().regex(ISO_DATE, 'Must be a date (YYYY-MM-DD).').refine(isRangeDay, 'Not a real calendar date.');

/** Text of `max` characters at most, refused past that in a plain sentence. */
export const text = (max: number) => z.string().max(max, `Too long (limit ${max} characters).`).refine((v) => !v.includes(NUL), 'Contains a null byte.');
const optText = (max: number) => text(max).nullish().transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v));
const optDate = isoDate.nullish().or(z.literal('')).transform((v) => (v === undefined ? undefined : v ? v : null));
/** Text a case or its guidance takes: trimmed, and refused past `max` characters. A blank optional one is stored as null. */
const trimmedText = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters.`);
export const requiredText = (max: number, message = 'Required.') => trimmedText(max).min(1, message);
export const optionalText = (max: number) => trimmedText(max).nullish().transform((v) => (v ? v : null));
/** The most an activity, or an action on a document, says was done or what it was worth. */
export const QUANTITY_MAX = 1_000_000_000;
export const AMOUNT_MAX = 1_000_000_000_000;
const optNumber = (lo: number, hi: number, integer = false) =>
  z.union([z.number(), z.string(), z.null()]).optional().transform((v, ctx) => {
    if (v === undefined) return undefined;
    // Spaces, or a bare "$", are nothing typed: blank, not 0.
    if (v === null || (typeof v === 'string' && v.replace(/[$,\s]/g, '') === '')) return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
    if (!Number.isFinite(n)) { ctx.addIssue({ code: 'custom', message: 'Must be a number.' }); return z.NEVER; }
    if (integer && !Number.isInteger(n)) { ctx.addIssue({ code: 'custom', message: 'Must be a whole number.' }); return z.NEVER; }
    if (n < lo) { ctx.addIssue({ code: 'custom', message: `Must be at least ${lo}.` }); return z.NEVER; }
    if (n > hi) { ctx.addIssue({ code: 'custom', message: `Must be at most ${hi}.` }); return z.NEVER; }
    return n;
  });
// A number the record always has (a project's progress, a goal's current value): left blank, it is 0.
const numberOr0 = (lo: number, hi: number) => optNumber(lo, hi).transform((v) => (v === null ? 0 : v));
/** The fields `numberOr0` reads, by table: a blank there says 0, so an import comparing a blank cell compares 0. */
export const BLANK_IS_ZERO: Record<string, readonly string[]> = { projects: ['progress'], goals: ['current_value'] };
/** A time of day as Marines write it, "0800" or "08:00" (24-hour), kept as HH:MM (ADR-0018). */
export const optTime = z.string().max(8).nullish().or(z.literal('')).transform((v, ctx) => {
  if (v === undefined) return undefined;
  if (!v || !v.trim()) return null;
  const time = parseTime(v);
  if (!time) { ctx.addIssue({ code: 'custom', message: TIME_HINT }); return z.NEVER; }
  return time;
});
/** Yes or no, kept as 1 or 0. */
const optFlag = z.union([z.boolean(), z.literal(0), z.literal(1), z.null()]).optional().transform((v) => (v === undefined ? undefined : v ? 1 : 0));
/** A start and end date, with a time at each end and "ongoing": what an activity and a course take (ADR-0018). */
const timeframeFields = { end_date: optDate, start_time: optTime, end_time: optTime, ongoing: optFlag };
const optEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.enum(values).nullish().or(z.literal('')).transform((v) => (v === undefined ? undefined : v ? v : null));
/**
 * A choice its record always has. Sent empty it was not made: a new record starts with the usual one, and one that is
 * here keeps its own.
 */
const choice = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).nullish().or(z.literal('')).transform((v) => v || undefined);

/** A browser ignores control characters and whitespace when it reads a scheme, so the check does too. */
const printable = (s: string) => Array.from(s).filter((c) => c.charCodeAt(0) > 0x20 && c.charCodeAt(0) !== 0x7f).join('');
const linkScheme = (s: string) => /^([a-z][a-z0-9+.-]*):/i.exec(printable(s))?.[1].toLowerCase() ?? null;
export const safeLink = (s: string) => { const scheme = linkScheme(s); return scheme === null || scheme === 'http' || scheme === 'https' || scheme === 'mailto'; };
export const evidenceLink = z.object({
  label: z.string().max(200).nullish(),
  url: z.string().max(500).nullish().refine((u) => !u || safeLink(u), 'Use a web address (http or https) or a mailto link.'),
});
const evidenceLinks = z.array(evidenceLink).max(20).optional();

export const visibilityField = z.enum(VISIBILITIES).optional();
export const unitIdField = z.string().max(64).nullish();

/** How long an entry's outcome can be. */
export const RESULT_MAX = 2000;

export const activitySchema = z.object({
  title: text(300).trim().min(1, 'Required.'),
  date: optDate,
  ...timeframeFields,
  category: optText(80),
  eval_area: z.string().max(80).nullish().or(z.literal('')).transform((v) => (v === undefined ? undefined : v && EVAL_AREAS.includes(v) ? v : v ? 'Unassigned' : null)),
  quantity: optNumber(0, QUANTITY_MAX),
  unit_label: optText(60),
  // Kept to the cent (VANTAGE-REP-001).
  dollar_amount: optNumber(0, AMOUNT_MAX).transform((v) => roundMoney(v)),
  dollar_type: optText(40).transform((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)),
  result: optText(RESULT_MAX),
  organization: optText(200),
  system: optText(120),
  project_id: optText(64),
  status: choice(ACTIVITY_STATUS),
  notes: optText(8000),
  evidence_links: evidenceLinks,
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
  /** Saved by someone told it reads like an award or training, who kept it as an activity: not offered for a move (ADR-0015). */
  kind_confirmed: z.boolean().optional(),
});

export const projectSchema = z.object({
  name: text(200).trim().min(1, 'Required.'),
  description: optText(4000),
  status: choice(WORK_STATUS),
  priority: choice(PRIORITIES),
  progress: numberOr0(0, 100),
  start_date: optDate,
  target_date: optDate,
  organization: optText(200),
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
});

export const taskSchema = z.object({
  title: text(300).trim().min(1, 'Required.'),
  notes: optText(4000),
  status: choice(WORK_STATUS),
  priority: choice(PRIORITIES),
  due_date: optDate,
  project_id: optText(64),
  assignee_id: optText(64),
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
});

export const goalSchema = z.object({
  title: text(300).trim().min(1, 'Required.'),
  description: optText(4000),
  type: choice(GOAL_TYPES),
  category: optText(80),
  metric: choice(GOAL_METRICS),
  current_value: numberOr0(-1_000_000_000, 1_000_000_000_000),
  target_value: optNumber(-1_000_000_000, 1_000_000_000_000),
  unit_label: optText(60),
  status: choice(GOAL_STATUS),
  period_start: optDate,
  period_end: optDate,
  assignee_id: optText(64),
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
  metric_id: optText(120),
  direction: choice(GOAL_DIRECTIONS),
  baseline_value: optNumber(-1_000_000_000, 1_000_000_000_000),
  aggregation: choice(GOAL_AGGREGATIONS),
  filters: z.record(z.string().max(40), z.string().max(200).nullable()).optional(),
  measure_scope: choice(GOAL_MEASURED_FOR),
  completed_at: optDate,
});

/**
 * A course code as a person enters it (ADR-0029): kept cleaned and in upper case. What of the training it verifies is the
 * server's to work out against an approved source's catalog, never a request's: nothing here says verified or manual.
 */
const courseCode = z.string().max(COURSE_CODE_MAX * 4).nullish().transform((v, ctx) => {
  if (v === undefined) return undefined;
  const code = cleanCourseCode(v ?? '');
  if (!code) return null;
  if (code.length > COURSE_CODE_MAX) { ctx.addIssue({ code: 'custom', message: `Keep it under ${COURSE_CODE_MAX} characters.` }); return z.NEVER; }
  if (!courseKey(code)) { ctx.addIssue({ code: 'custom', message: 'A course code has letters or digits.' }); return z.NEVER; }
  return code;
});

export const trainingSchema = z.object({
  title: text(300).trim().min(1, 'Required.'),
  date: optDate,
  ...timeframeFields,
  type: optEnum(TRAINING_TYPES),
  hours: optNumber(0, 10_000),
  provider: optText(200),
  status: choice(TRAINING_STATUS),
  notes: optText(4000),
  course_code: courseCode,
  ceus: optNumber(0, CEUS_MAX),
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
});

/**
 * What may be said about a file on a record (ADR-0025): what it is evidence of, and a line on what it shows. A key left
 * out is left as it is; null, or an empty description, clears it. Which record types take an evidence type is the
 * route's to decide (takesEvidenceKind), since this reads only the body.
 */
export const attachmentDetailsSchema = z.object({
  kind: z.unknown().optional().transform((v, ctx): EvidenceKind | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    if (!isEvidenceKind(v)) { ctx.addIssue({ code: 'custom', message: 'Choose what this file is.' }); return z.NEVER; }
    return v;
  }),
  description: z.unknown().optional().transform((v, ctx): string | null | undefined => {
    if (v === undefined) return undefined;
    const cleaned = cleanDescription(v);
    if (!cleaned.ok) { ctx.addIssue({ code: 'custom', message: cleaned.error }); return z.NEVER; }
    return cleaned.value;
  }),
});

export const awardSchema = z.object({
  name: text(200).trim().min(1, 'Required.'),
  user_id: optText(64),
  /** The first day of the period the award recognizes; `date` is its last, or the award date (ADR-0018). */
  period_start: optDate,
  date: optDate,
  type: choice(AWARD_TYPES),
  status: choice(AWARD_STATUS),
  recommending_official: optText(200),
  approving_authority: optText(200),
  citation: optText(6000),
  notes: optText(4000),
  submitted_at: optDate,
  approved_at: optDate,
  presented_at: optDate,
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
});

export const counselingSchema = z.object({
  summary: text(6000).trim().min(1, 'Required.'),
  date: optDate,
  type: choice(COUNSELING_TYPES),
  user_id: optText(64),
  counselor_name: optText(160),
  strengths: optText(4000),
  improvements: optText(4000),
  goals_set: optText(4000),
  follow_up_date: optDate,
  visibility: visibilityField,
  unit_id: unitIdField,
  version: z.number().int().optional(),
  /**
   * Where a counseling a leader writes for a Marine starts (ADR-0027): a draft, shared with the Marine for review, or
   * final. Read only when it is written; afterwards its workflow moves it. A Marine's own notes are always final.
   */
  stage: z.enum(COUNSELING_STAGES, { error: 'Choose draft, review or final.' }).optional(),
});

/** A time of day a record must have: a duty's start and end (ADR-0023). */
const requiredTime = z.string({ error: 'Required.' }).max(8).transform((v, ctx) => {
  const time = parseTime(v);
  if (!time) { ctx.addIssue({ code: 'custom', message: v.trim() ? TIME_HINT : 'Required.' }); return z.NEVER; }
  return time;
});

/**
 * A duty a Marine stood (ADR-0023). Its hours, duty days, overnight, multi-day and weekend are worked out by the
 * server from its start and end; its points, scoring version and review are never taken from the request.
 */
export const dutySchema = z.object({
  duty_type_id: z.string({ error: 'Choose the duty type.' }).trim().min(1, 'Choose the duty type.').max(64),
  /** The Marine it is for, when a leader records it on their behalf. */
  user_id: optText(64),
  title: optText(200),
  location: optText(200),
  date: isoDate,
  start_time: requiredTime,
  end_date: isoDate,
  end_time: requiredTime,
  /** What only whoever records it can say (holiday, short notice, extended, consecutive); weekend and overnight are worked out. */
  conditions: z.array(z.enum(SCORING_CONDITIONS.map((c) => c.key) as [string, ...string[]])).max(SCORING_CONDITIONS.length).optional(),
  notes: optText(4000),
  /** Duty is stood for a unit: never a private note. */
  visibility: z.literal('unit', { error: 'Duty is recorded for a unit, never as a private note.' }).optional(),
  unit_id: unitIdField,
  version: z.number().int().optional(),
});

export const RECORD_SCHEMAS = {
  activities: activitySchema,
  projects: projectSchema,
  tasks: taskSchema,
  goals: goalSchema,
  trainings: trainingSchema,
  awards: awardSchema,
  counselings: counselingSchema,
  duties: dutySchema,
} as const;
export type RecordTable = keyof typeof RECORD_SCHEMAS;
/** Whether a field is one `choice` reads: empty there is not made, so an import leaves out an empty cell over it. */
export const isChoice = (table: RecordTable, field: string): boolean => {
  const shape: Record<string, z.ZodType> = RECORD_SCHEMAS[table].shape;
  const empty = shape[field]?.safeParse('');
  return Boolean(empty?.success && empty.data === undefined);
};

export const readinessSchema = z.object({
  pft_score: optNumber(0, 300, true),
  cft_score: optNumber(0, 300, true),
  rifle_qual: optEnum(RIFLE_QUALS),
  mcmap_belt: optEnum(MCMAP_BELTS),
  ceus: optNumber(0, 10_000),
  college_credits: optNumber(0, 1_000),
  degree: optEnum(DEGREES),
  pme_complete: optEnum(PME_STATUS),
  cmd_character: optNumber(0, 5),
  cmd_mos: optNumber(0, 5),
  cmd_leadership: optNumber(0, 5),
  fitrep_period_end: optDate,
  // What a JEPES estimate reads beyond the figures above (ADR-0046), each as MOL or MCTIMS shows it.
  // The rifle is an ARQ: its destroys and the drill types passed. Its class follows from them (MCO 3574.2M).
  rifle_destroys: optNumber(0, 50, true),
  rifle_drills: optNumber(0, 3, true),
  mcmap_instructor: optFlag,
  associate_degrees: optNumber(0, 9, true),
  courses_in_service: optNumber(0, 99, true),
  courses_in_grade: optNumber(0, 99, true),
  mos_qual_points: optNumber(0, 100, true),
  bonus_di_school: optFlag,
  bonus_recruiter_school: optFlag,
  bonus_msg_school: optFlag,
  bonus_combat_instructor: optFlag,
  bonus_security_forces: optFlag,
  bonus_reserve_affiliation: optFlag,
  recruiting_referrals: optNumber(0, 99, true),
});

/** A fitness report the Marine received, as their Master Brief Sheet prints it (ADR-0047). */
export const fitnessReportSchema = z.object({
  period_from: isoDate,
  period_to: isoDate,
  occasion: z.enum(OCCASIONS),
  report_type: z.enum(REPORT_TYPES).default('observed'),
  grade: z.string().regex(/^(E-[5-9]|W-[1-5]|O-([1-9]|10))$/, 'A grade from Sergeant (E-5) up, as E-5, W-2 or O-3.'),
  rs_label: optText(80),
  marks: z.string().trim().toUpperCase().nullish().or(z.literal('')).transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (!v) return null;
    if (!/^[A-H]{14}$/.test(v)) { ctx.addIssue({ code: 'custom', message: 'Fourteen marks, A to G, or H where not observed, in the order the form prints them.' }); return z.NEVER; }
    return v;
  }),
  rpt_avg: optNumber(1, 7),
  rs_avg: optNumber(1, 7),
  rs_high: optNumber(1, 7),
  reports_at_processing: optNumber(1, 9999, true),
  reports_cumulative: optNumber(1, 9999, true),
  rv_at_processing: optNumber(80, 100),
  cum_rv_printed: optNumber(80, 100),
  shared: optFlag,
  version: z.number().int().positive().optional(),
}).superRefine((v, ctx) => {
  if (v.period_to < v.period_from) ctx.addIssue({ code: 'custom', path: ['period_to'], message: 'The period ends on or after it begins.' });
  if (v.rs_avg != null && v.rs_high != null && v.rs_high < v.rs_avg) ctx.addIssue({ code: 'custom', path: ['rs_high'], message: 'The RS High is at or above the RS Avg.' });
  if (v.reports_at_processing != null && v.reports_cumulative != null && v.reports_cumulative < v.reports_at_processing) ctx.addIssue({ code: 'custom', path: ['reports_cumulative'], message: 'The profile holds at least as many reports now as when this one was processed.' });
});
export type FitnessReportBody = z.infer<typeof fitnessReportSchema>;

/** A username a person chooses for their own account. The names Vantage gives accounts made from a card are kept for it. */
export const usernameField = z.string().trim().min(3, '3 to 40 characters.').max(40, '3 to 40 characters.')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Letters, numbers, dot, dash and underscore only.')
  .refine((v) => !isCardUsername(v), 'That form is kept for accounts made from a card. Choose another.').transform((v) => v.toLowerCase());
export const passwordField = z.string().superRefine((v, ctx) => { const p = passwordProblem(v); if (p) ctx.addIssue({ code: 'custom', message: p }); });
export const optEmail = z.string().trim().max(254).toLowerCase().nullish().or(z.literal('')).transform((v, ctx) => {
  if (v === undefined) return undefined;
  if (!v) return null;
  if (!isPlainEmail(v)) { ctx.addIssue({ code: 'custom', message: 'Not a valid email.' }); return z.NEVER; }
  return v;
});
export const emailField = z.string().trim().max(254).toLowerCase().refine((v) => isPlainEmail(v), 'Not a valid email.');

export const profileSchema = z.object({
  first_name: text(80).trim().min(1, 'Required.').optional(),
  last_name: text(80).trim().min(1, 'Required.').optional(),
  middle_initial: optText(4),
  rank_id: optText(12),
  mos: optText(12),
  eas: optDate,
  email: optEmail,
  /** The person's own IANA timezone ("America/Los_Angeles"), or null to use the instance's. */
  timezone: z.string().trim().max(64).refine((tz) => !tz || isTimeZone(tz), 'Choose a timezone from the list.').nullable().optional(),
});

/**
 * The EDIPI a person types for their own counseling worksheets (ADR-0033), or null to remove it. Ten digits, the DoD ID
 * on the back of a CAC. It prints in the form's EDIPI box and is never used to sign in.
 */
export const formEdipiSchema = z.object({
  edipi: z.string().trim().regex(/^\d{10}$/, 'An EDIPI is ten digits.').nullable(),
});

export function isTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

export const registrationSchema = z.object({
  username: usernameField,
  password: passwordField,
  first_name: text(80).trim().min(1, 'Required.'),
  last_name: text(80).trim().min(1, 'Required.'),
  middle_initial: optText(4),
  rank_id: optText(12),
  mos: optText(12),
  email: optEmail,
});

export const setupSchema = registrationSchema.extend({
  unit_name: text(120).trim().min(1, 'Required.'),
  unit_short_name: optText(40),
  setup_token: z.string().optional(),
});

// A console home's layout (ADR-0052): tile ids only, each once, bounded in number and length.
const tileIds = (max: number) => z.array(z.string().regex(TILE_ID, 'Not a tile on this home.')).max(max).transform((ids) => [...new Set(ids)]);
// Console settings (ADR-0053): an operational limit, a request to change a security-relevant one, an announcement, and
// maintenance planned ahead. The services check each value against its bounds and say which it crossed.
const isoInput = z.string().trim().max(40);
export const limitChangeSchema = z.object({
  // null gives the limit the deployment's value back.
  value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  approvalId: z.string().trim().min(1).max(64).optional(),
});
export const limitApprovalSchema = z.object({ value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(), reason: z.string().max(600) });
export const approvalNoteSchema = z.object({ note: z.string().trim().max(300).optional() });
export const announcementSchema = z.object({ message: z.string().max(2000), startsAt: isoInput.nullish(), endsAt: isoInput.nullish() });
const announcementParts = { message: z.string().max(2000).optional(), startsAt: isoInput.nullish(), endsAt: isoInput.nullish() };
/** An edit sends the parts it changes and, in `was`, what its author read of each: a part someone changed since is not replaced unseen. */
export const announcementEditSchema = z.object({ ...announcementParts, was: z.object(announcementParts).optional() });
export const scheduledMaintenanceSchema = z.object({ reason: z.string().max(600), message: z.string().max(600).nullish(), startsAt: isoInput, endsAt: isoInput });
export const scheduledMaintenanceEditSchema = z.object({ reason: z.string().max(600).optional(), message: z.string().max(600).nullish(), startsAt: isoInput.optional(), endsAt: isoInput.optional() });
export const settingHistoryQuery = z.object({
  setting: z.string().trim().min(1).max(80).optional(),
  prefix: z.string().trim().min(1).max(80).optional(),
  item: z.string().trim().min(1).max(64).optional(),
  before: z.coerce.number().int().positive().optional(),
});
export const latestSettingsQuery = z.object({ settings: z.string().max(2000) });

export const homeLayoutSchema: z.ZodType<HomeLayout, unknown> = z.object({
  order: tileIds(LAYOUT_MAX.order),
  hidden: tileIds(LAYOUT_MAX.hidden),
  pinned: tileIds(LAYOUT_MAX.pinned),
});

export const prefsSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']).optional(),
  // A person's own appearance; null follows their Unit Instance's, then the service's (ADR-0078).
  accent: z.enum(ACCENTS.map((a) => a.id) as unknown as readonly [string, ...string[]]).nullable().optional(),
  density: z.enum(['comfortable', 'compact']).nullable().optional(),
  textSize: z.enum(['standard', 'large']).nullable().optional(),
  dashboardPeriod: z.string().max(20).optional(),
  reportPeriod: z.string().max(20).optional(),
  reportView: z.string().max(20).optional(),
  quickLogExpanded: z.boolean().optional(),
  // Single-key shortcuts (N, /, G then a letter, the queue's j, k and c), on unless turned off (WCAG 2.1.4).
  shortcuts: z.boolean().optional(),
  defaultVisibility: z.enum(VISIBILITIES).optional(),
  aiModel: z.string().max(100).optional(),
  // Today as its person arranged it (ADR-0080): the panels hidden and their order; null follows their Unit Instance's, then the service's.
  dashboardLayout: z.object({ hidden: z.array(z.enum(TODAY_PANEL_IDS)).max(20), order: z.array(z.enum(TODAY_PANEL_IDS)).max(20) }).nullable().optional(),
  // Each console's home as its person arranged it (ADR-0052). Only the consoles read these; dashboardLayout is Today's.
  adminHome: homeLayoutSchema.optional(),
  consoleHome: homeLayoutSchema.optional(),
  digest: z.object({ enabled: z.boolean(), weekday: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23) }).optional(),
  onboardingDone: z.boolean().optional(),
  // The tutorials a person finished (ADR-0034), so a finished one is marked wherever it is offered, on every device.
  tutorials: z.object({ done: z.array(z.enum(TUTORIAL_IDS)).max(TUTORIAL_IDS.length).transform((ids) => [...new Set(ids)]) }).optional(),
  // The "Tutorial" line under a page's title, on unless turned off in Settings → Appearance (ADR-0034).
  tutorialPrompts: z.boolean().optional(),
  // What a person turned off (ADR-0031): only the groups that may be; everything else always arrives.
  notifications: z.object({ muted: z.array(z.enum(MUTABLE_GROUPS)).max(MUTABLE_GROUPS.length) }).optional(),
  // The welcome messages a person hid on Today, each as its Unit Instance and when it was last changed, so a changed one shows again.
  welcomeHidden: z.array(z.string().max(120)).max(20).optional(),
});
export type Prefs = z.infer<typeof prefsSchema>;

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    // A malformed imported collection can contain thousands of failing elements. Keep a useful, bounded response
    // instead of echoing the whole invalid request back as validation text.
    if (Object.keys(out).length >= 25) break;
    const key = issue.path.length ? issue.path.map(String).join('.').slice(0, 160) : '_';
    if (!Object.hasOwn(out, key)) Object.defineProperty(out, key, { value: issue.message.slice(0, 400), enumerable: true });
  }
  return out;
}
