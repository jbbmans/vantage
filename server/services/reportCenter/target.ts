import type { AppContext, SessionUser } from '../../context.ts';
import { badRequest, forbidden, notFound } from '../../lib/errors.ts';
import { zonedDay } from '../../lib/clock.ts';
import { zoneOf } from '../../lib/zone.ts';
import { PERMISSIONS, can, subjectUnits, subtreeIds, type Scope } from '../../authz/scope.ts';
import { getUnit } from '../org.ts';
import { periodBounds } from '../reports.ts';
import { pluralFormatted } from '../../../shared/metrics.ts';
import {
  REPORT_FILE_FORMATS, REPORT_SPECS, type ReportFigure, type ReportFileFormat, type ReportQuery, type ReportSection, type ReportSubject,
  type ReportType,
} from '../../../shared/reportCatalog.ts';
import { unitLabel, unitsLabel } from './helpers.ts';

/**
 * Whom a report is about and what the reader may see of it (ReportTarget), the period it covers, and what each builder
 * answers (Built) with the notes they share.
 */

export interface ReportTarget {
  type: ReportType;
  subject: ReportSubject;
  /** The Marine it is about: the reader, or one they lead. None for a unit. */
  userId: string | null;
  /** For a Marine one leads, the unit asked for or chosen, which picks the Unit Instance read; for a unit, the unit. */
  unitId: string | null;
  /** The unit and every unit beneath it; empty unless the report is about a unit. */
  unitIds: string[];
  /** May see figures by Marine in every unit read. */
  detail: boolean;
  /**
   * The units read where the reader may see figures by Marine. The reports built on the unit dashboard name Marines from
   * these alone, as the Output tab does; the others name Marines only when this is every unit read (`detail`). For a
   * Marine one leads, every unit their shared records are read in (subjectUnits), the anchor first.
   */
  detailUnits: string[];
  /** The files the reader may take it away as. */
  files: ReportFileFormat[];
  /** Whose calendar the report's days are days of: the reader's (zoneOf), as on their screen. */
  zone: string;
}

/**
 * The units an entry about this report is filed under: for another Marine, every unit read, so each unit's access log
 * shows the read, as build_report is filed (reportTarget); for oneself or a unit, the one unit the report names.
 */
export const auditUnits = (t: ReportTarget): Array<string | null> => (t.subject === 'member' && t.detailUnits.length ? t.detailUnits : [t.unitId]);

/**
 * Decides whom the report is about and what the reader may see and take away, or refuses. Nothing is read or written
 * before it answers, so a refusal leaves only the access_denied entry the app writes.
 */
export function resolveTarget(ctx: AppContext, user: SessionUser, scope: Scope, q: ReportQuery): ReportTarget {
  const spec = REPORT_SPECS[q.type];
  const other = q.user_id && q.user_id !== user.id ? q.user_id : null;
  let subject: ReportSubject = q.subject ?? (other ? 'member' : spec.subjects[0]);
  if (subject === 'member' && !other) {
    if (q.user_id === user.id) subject = 'self';
    else throw badRequest('Choose the Marine the report is about.', { fieldErrors: { user_id: 'Required.' } });
  }
  if (subject !== 'member' && other) throw badRequest('A report about a unit or yourself does not name a Marine.', { fieldErrors: { user_id: 'Leave it out.' } });
  if (!spec.subjects.includes(subject)) {
    const about = spec.subjects.map((s) => (s === 'self' ? 'yourself' : s === 'member' ? 'a Marine you lead' : 'a unit')).join(' or ');
    throw badRequest(`The ${spec.title} report is about ${about}.`, { fieldErrors: { subject: 'Not for this report.' } });
  }
  const all = [...REPORT_FILE_FORMATS];
  const zone = zoneOf(ctx, user);
  if (subject === 'self') return { type: q.type, subject, userId: user.id, unitId: null, unitIds: [], detail: true, detailUnits: [], files: all, zone };

  if (subject === 'member') {
    // As the analysis does (subjectUnits): every unit of one Unit Instance where the reader opens this Marine's record,
    // the unit asked for choosing the instance. A unit in another instance is refused rather than answered from it.
    const { unitId, unitIds } = subjectUnits(ctx, scope, other!, q.unit_id, 'You cannot build a report for that Marine.');
    // A spreadsheet or data file holds every unit read, so it leaves only with the export permission in each of them.
    return { type: q.type, subject, userId: other, unitId, unitIds: [], detail: true, detailUnits: unitIds, files: unitIds.every((u) => can(scope, PERMISSIONS.EXPORT_DATA, u)) ? all : ['pdf'], zone };
  }

  if (!q.unit_id) throw badRequest('Choose the unit the report is about.', { fieldErrors: { unit_id: 'Required.' } });
  if (!getUnit(ctx, q.unit_id)) throw notFound('No such unit.');
  const reads = (unitId: string) => can(scope, PERMISSIONS.VIEW_RECORDS, unitId) || (q.type === 'personnel' && can(scope, PERMISSIONS.MANAGE_MEMBERS, unitId));
  if (!reads(q.unit_id)) throw forbidden(`You cannot run the ${spec.title} report for that unit.`);
  // A comparison is of one unit's series; every other unit report reads the units beneath it too, but only those the
  // reader reads in their own right: a role that does not reach down (position 0) reports on its own unit, as the
  // dashboard and the analytics do. Figures by Marine need opening member records in every unit read, so a report never
  // names a Marine of a unit where the reader may not.
  const unitIds = q.type === 'comparison' ? [q.unit_id] : subtreeIds(ctx, q.unit_id).filter(reads);
  const detailUnits = unitIds.filter((u) => can(scope, PERMISSIONS.VIEW_MEMBER_DETAIL, u));
  // A file holds every unit the report reads, so it leaves only with the export permission in each of them: export
  // authority at the top of a subtree does not carry a sub-unit read through another role out as a file.
  return {
    type: q.type, subject, userId: null, unitId: q.unit_id, unitIds,
    detail: detailUnits.length === unitIds.length, detailUnits, files: unitIds.every((u) => can(scope, PERMISSIONS.EXPORT_DATA, u)) ? all : [], zone,
  };
}

/** The records a report on this target reads, as a WHERE fragment on alias t. Goals and tasks also reach their assignee. */
export function ownership(t: ReportTarget, table: string): { sql: string; params: unknown[] } {
  const assigned = table === 'goals' || table === 'tasks';
  if (t.subject === 'self') {
    return assigned ? { sql: `(t.user_id = ? OR (t.assignee_id = ? AND t.visibility = 'unit'))`, params: [t.userId, t.userId] } : { sql: 't.user_id = ?', params: [t.userId] };
  }
  if (t.subject === 'member') {
    // What the Marine shared with the units read, never a private entry.
    const units = JSON.stringify(t.detailUnits);
    return assigned
      ? { sql: `(t.user_id = ? OR t.assignee_id = ?) AND t.unit_id IN (SELECT value FROM json_each(?)) AND t.visibility = 'unit'`, params: [t.userId, t.userId, units] }
      : { sql: `t.user_id = ? AND t.unit_id IN (SELECT value FROM json_each(?)) AND t.visibility = 'unit'`, params: [t.userId, units] };
  }
  return { sql: `t.unit_id IN (SELECT value FROM json_each(?)) AND t.visibility = 'unit'`, params: [JSON.stringify(t.unitIds)] };
}

export interface Period { from: string | null; to: string | null; label: string }

/** The report's period, its named ones ("This quarter") counted on the reader's calendar, as their screen counts them. */
export function periodOf(q: ReportQuery, zone: string): Period | null {
  const fallback = REPORT_SPECS[q.type].period;
  if (!fallback) return null;
  const key = q.period || fallback;
  if (key === 'all' && !(q.from && q.to)) return { from: null, to: null, label: 'All time' };
  const b = periodBounds(key, q.from, q.to, zone);
  return { from: b.from, to: b.to, label: b.label };
}

/** The day a point-in-time report stands on: the one asked for, or today where the reader is. */
export const asOfDay = (ctx: AppContext, user: SessionUser, q: ReportQuery) => q.as_of || zonedDay(zoneOf(ctx, user));

/** What the reader does not see, in a line, when the report leaves out figures by Marine. */
export const NO_DETAIL = 'Figures by Marine are left out: they need opening member records in this unit.';
const SOME_DETAIL = 'Marines are named, and counted by Marine, only from the units where you may open member records.';
/** What a report built on the unit dashboard says about the Marines it names. */
export const detailNotes = (t: ReportTarget) => (t.detail ? [] : t.detailUnits.length ? [SOME_DETAIL] : [NO_DETAIL]);

export interface Built {
  summary: ReportFigure[];
  sections: ReportSection[];
  notes: string[];
  primary: string | null;
  filters?: Array<{ label: string; value: string }>;
  period?: Period | null;
  /** The deployment's Privacy Act statement, for a report that carries it (ADR-0051). */
  privacy?: string | null;
}

export const sourceNote = (ctx: AppContext, t: ReportTarget) => {
  if (t.subject === 'self') return 'Drawn from your own records, private ones included.';
  if (t.subject === 'member') return `Drawn from what the Marine shared with ${unitsLabel(ctx, t.detailUnits) || 'the unit'}. Private entries are never included.`;
  const beneath = t.unitIds.length - 1;
  return `Drawn from what is shared with ${unitLabel(ctx, t.unitId) || 'the unit'}${beneath ? ` and the ${beneath} unit${beneath === 1 ? '' : 's'} beneath it` : ''}. Private entries are never included.`;
};

/** What a report of finished work says about the planned entries in its period: how many it leaves out, or nothing. */
export const plannedNotes = (n: number) => (n ? [`${pluralFormatted(n, 'planned entry', 'planned entries')} left out of every figure.`] : []);

export const SPAN_NOTE = 'An entry that spans more than one period counts in each period it touches (ADR-0018).';
