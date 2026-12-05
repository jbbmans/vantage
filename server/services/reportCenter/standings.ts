import type { AppContext } from '../../context.ts';
import { membersAcross, orgOfUnit, subtreeIds, unitTree } from '../../authz/scope.ts';
import { primaryOrgOf } from '../org.ts';
import { listTrainingRequirements } from '../unitConfig.ts';
import { shiftDay } from '../../../shared/dateRange.ts';
import { courseKey } from '../../../shared/courses.ts';
import { DUE_SOON_DAYS } from '../../../shared/reportCatalog.ts';
import { addTo, personName, namesOf } from './helpers.ts';
import { type ReportTarget, ownership } from './target.ts';

/**
 * Where each Marine stands on the training requirements of their Unit Instance, on a day.
 */

export interface Requirement { id: string; title: string; type: string; course_code: string | null; interval_months: number | null; unit_id: string | null }
export interface TrainingRow { user_id: string; title: string; status: string | null; date: string | null; end_date: string | null; course_code?: string | null }

const norm = (s: string | null | undefined) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** The day `months` after an ISO day, clamped to the month's end: 31 Jan and a month is 28 or 29 Feb. */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Where one Marine stands on one requirement on a day: the latest completed course that is it (by title, by the course
 * code the training names, or by the course code in its title) on or before the day, and when it is due again. Course
 * codes match as letters and digits, so "CDET 8010" is "cdet-8010" (ADR-0029). Only training the report may read counts,
 * so "No record" means none was shared, never that the Marine did not train.
 */
export function standing(req: Requirement, trainings: readonly TrainingRow[], asOf: string): { last: string | null; due: string | null; status: 'met' | 'due_soon' | 'overdue' | 'missing' } {
  const title = norm(req.title);
  const code = norm(req.course_code);
  const key = courseKey(req.course_code);
  const done = trainings
    .filter((x) => (x.status || 'completed') === 'completed' && (norm(x.title) === title || (code && norm(x.title).includes(code)) || (key && courseKey(x.course_code) === key)))
    .map((x) => x.end_date || x.date).filter((d): d is string => Boolean(d) && d! <= asOf).sort();
  const last = done.at(-1) ?? null;
  if (!last) return { last: null, due: null, status: 'missing' };
  if (!req.interval_months) return { last, due: null, status: 'met' };
  const due = addMonths(last, req.interval_months);
  if (due < asOf) return { last, due, status: 'overdue' };
  if (due <= shiftDay(asOf, DUE_SOON_DAYS)) return { last, due, status: 'due_soon' };
  return { last, due, status: 'met' };
}

/** How many people's training one read of requirementStandings takes. A person's records are bounded by the record limit. */
const STANDING_BATCH = 500;

/** One Marine a requirement standing is about: their name, the team they are on, and every unit they serve in. */
export interface StandingPerson { id: string; name: string; team: string | null; units: string[] }
export interface RequirementStanding { r: Requirement; p: StandingPerson; s: ReturnType<typeof standing> }

/**
 * Where everyone a report is about stands on each requirement of its Unit Instance that applies to them, on a day. The
 * training report and the unit's training analytics (ADR-0028) both read it, so a standing is the same on screen and
 * on paper. Only the training the target may read counts.
 */
export function requirementStandings(ctx: AppContext, t: ReportTarget, asOf: string, kind?: string | null): { orgId: string | null; requirements: Requirement[]; people: StandingPerson[]; standings: RequirementStanding[] } {
  const own = ownership(t, 'trainings');
  // The requirements of the Unit Instance the report is in, each where it applies to the Marines it is about.
  const orgId = t.subject === 'self' ? primaryOrgOf(ctx, t.userId!)?.orgId ?? null : orgOfUnit(ctx, t.unitId);
  const tree = unitTree(ctx);
  const requirements = (orgId ? listTrainingRequirements(ctx, orgId) : []).filter((r) => r.active && (!kind || r.type === kind)) as Requirement[];
  const reach = new Map(requirements.map((r) => [r.id, r.unit_id ? new Set(subtreeIds(ctx, r.unit_id, tree)) : null]));
  const people: StandingPerson[] = [];
  if (t.subject === 'unit') {
    const members = membersAcross(ctx, t.unitIds);
    const unitsOf = new Map<string, string[]>();
    for (const x of ctx.db.prepare('SELECT user_id, unit_id FROM unit_members WHERE user_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(members.map((m) => m.id))) as Array<{ user_id: string; unit_id: string }>) addTo(unitsOf, x.user_id, x.unit_id);
    for (const m of members) people.push({ id: m.id, name: personName(m), team: t.unitIds.length > 1 ? m.team : null, units: unitsOf.get(m.id) || [] });
  } else {
    const units = (ctx.db.prepare('SELECT unit_id FROM unit_members WHERE user_id = ?').all(t.userId) as Array<{ unit_id: string }>).map((x) => x.unit_id);
    people.push({ id: t.userId!, name: namesOf(ctx, [t.userId]).get(t.userId!) || '', team: null, units });
  }
  // Every completed course the report may read, whenever it was: a requirement met two years ago is met. Only what
  // standing() counts is read (a course with no status is a completed one), for the people it is about, a batch of
  // them at a time and never cut across them: whose training may be read stays in the WHERE of every batch. The batch
  // leads the join (CROSS JOIN keeps that order), so each person's courses are found by their own index and a batch
  // never reads the whole unit's history.
  const byPerson = new Map<string, TrainingRow[]>();
  const history = ctx.db.prepare(`SELECT t.user_id, t.title, t.status, t.date, t.end_date, t.course_code
      FROM json_each(?) p CROSS JOIN trainings t ON t.user_id = p.value
     WHERE ${own.sql} AND t.deleted_at IS NULL AND COALESCE(NULLIF(t.status, ''), 'completed') = 'completed'`);
  for (let i = 0; i < people.length; i += STANDING_BATCH) {
    const ids = JSON.stringify(people.slice(i, i + STANDING_BATCH).map((p) => p.id));
    for (const h of history.all(ids, ...own.params) as TrainingRow[]) addTo(byPerson, h.user_id, h);
  }
  const applies = (r: Requirement, p: StandingPerson) => { const set = reach.get(r.id); return !set || p.units.some((u) => set.has(u)); };
  const standings = requirements.flatMap((r) => people.filter((p) => applies(r, p)).map((p) => ({ r, p, s: standing(r, byPerson.get(p.id) || [], asOf) })));
  return { orgId, requirements, people, standings };
}
