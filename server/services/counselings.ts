import { z } from 'zod';
import type { AppContext, SessionUser } from '../context.ts';
import { PERMISSIONS, can, detailUnitsFor, orgOfUnit, scopeFor, scopesFor, type Scope } from '../authz/scope.ts';
import { canEdit, canRead, unfinalized, type RecordRow } from '../authz/records.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { parse } from '../lib/http.ts';
import { newId, now } from '../lib/ids.ts';
import { zonedDay } from '../lib/clock.ts';
import { zoneOf } from '../lib/zone.ts';
import { REDACTED } from '../../shared/constants.ts';
import { DEFAULT_REPORT_MARKING } from '../../shared/reportCatalog.ts';
import { counselingSchema } from '../../shared/schemas.ts';
import {
  COUNSELING_CONTENT, COUNSELING_FIELD_LABELS, COUNSELING_LIMITS, EDIPI_PATTERN, counselingDocument, counselingOptions, counselorWritten, maskEdipi,
  type CounselingAuthority, type CounselingDocument, type CounselingEdipi, type EdipiBox, type CounselingField, type CounselingOptions, type CounselingParticulars, type CounselingRevisions, type CounselingStage,
} from '../../shared/counseling.ts';
import type { Counseling } from '../../shared/types.ts';
import { audit } from './audit.ts';
import { notify } from './notifications.ts';

/**
 * Counseling as structured data (ADR-0027): a counseling a leader writes for a Marine is drafted, may be shared
 * with that Marine to review, is finalized, and afterwards changes only by an amendment that keeps what it replaced. The
 * Marine acknowledges the text as it stands, and the acknowledgement is bound to the version they read. Its worksheet
 * (NAVMC 2795 layout) is built here from what is stored, never stored itself.
 *
 * Each action takes the version its asker saw. Who may do what is checked before where the counseling stands, so a
 * refusal tells nobody anything they could not already read; a counseling not yet final answers "no such record" to
 * anyone who may not read it. The change, its history and its audit entry are written together or not at all.
 */

type Row = Record<string, unknown>;
/** A counseling as its table holds it: every column, with who and what it is about as the JSON it was finalized with. */
export type CounselingRow = Row & RecordRow & Omit<Counseling, 'subject_name' | 'counselor_display' | 'workflow'>;

const counselingRow = (ctx: AppContext, id: string) => ctx.db.prepare('SELECT * FROM counselings WHERE id = ?').get(id) as CounselingRow | undefined;
export const isAnonymizedCounseling = (row: Row) => row.summary === REDACTED;
const anonymized = isAnonymizedCounseling;
const rankName = (p: { abbr?: string | null; first_name?: string | null; last_name?: string | null }) =>
  `${p.abbr ? `${p.abbr} ` : ''}${p.last_name ?? ''}${p.first_name ? `, ${p.first_name}` : ''}`.trim();

/**
 * Whether its counselor still counsels the Marine it is about: Counsel members in a unit the Marine serves in, where the
 * counselor may open their record and outranks them. Writing a counseling took exactly this (createRecord); finalizing,
 * sharing and amending one take it again, so a counselor who has moved on does not finalize or amend what they left.
 */
export function stillCounsels(ctx: AppContext, scope: Scope, counselorId: string, row: Pick<RecordRow, 'user_id' | 'counselor_id' | 'unit_id'>): boolean {
  if (!row.counselor_id || row.counselor_id !== counselorId || row.user_id === counselorId) return false;
  // Within the counseling's own Unit Instance: what someone holds in another never moves a record in this one (ADR-0008).
  const instance = row.unit_id ? orgOfUnit(ctx, row.unit_id) : undefined;
  return detailUnitsFor(ctx, scope, row.user_id).some((u) => can(scope, PERMISSIONS.COUNSEL, u) && (instance === undefined || orgOfUnit(ctx, u) === instance));
}

/**
 * The edit rule (canEdit), with a counseling a leader wrote held to what its workflow takes: its counselor edits,
 * deletes or restores it only while they still counsel its Marine, as they share, withdraw and finalize it (ADR-0027
 * §2-3). The generic record routes ask this, so a counselor who has moved on changes nothing they left.
 */
export function mayEditRecord(ctx: AppContext, scope: Scope, userId: string, row: RecordRow): boolean {
  if (!canEdit(scope, userId, row)) return false;
  return !(counselorWritten(row) && row.stage && row.counselor_id === userId) || stillCounsels(ctx, scope, userId, row);
}

/**
 * Why the generic record routes refuse to change a record, or null: a counselor who moved on is told why, and one whose
 * form was open while the counseling became final is told what still changes it.
 */
export function editRefusal(ctx: AppContext, scope: Scope, userId: string, row: RecordRow, verb: 'edit' | 'delete' | 'restore'): HttpError | null {
  if (mayEditRecord(ctx, scope, userId, row)) return null;
  if (canEdit(scope, userId, row)) return forbidden(`Only its counselor, who still counsels this Marine, may ${verb} a counseling draft.`, 'counseling_counselor_only');
  if (verb === 'edit' && row.counselor_id === userId && optionsFor(ctx, scope, userId, row as CounselingRow).amend) {
    return forbidden('This counseling is final. Amend it to change what it says.', 'counseling_final');
  }
  if (verb === 'edit') return forbidden(row.frozen_at ? 'That record is frozen because the author left the unit.' : 'That record is not yours to edit.');
  return forbidden(`That record is not yours to ${verb}.`);
}

/**
 * Who takes a counseling out of Vantage as a document: its worksheet in print, its PDF, its export as a file, and the
 * files kept with it, a signed copy of that worksheet among them (ADR-0027 §6a). Its Marine, its counselor, and
 * whoever may open that Marine's records: Open member records in a unit the Marine serves in, above them there, in the
 * counseling's own Unit Instance. That is what every other document about one Marine takes (the input, the analysis, a
 * report about them). Reading a final counseling shared with the unit takes only View shared records, so before this any
 * such reader, Vantage support on read-only access among them, could draw the whole worksheet with its particulars and
 * signature blocks, and keep it.
 */
export function takesOutCounseling(ctx: AppContext, scope: Scope, userId: string, row: Pick<RecordRow, 'user_id' | 'counselor_id' | 'unit_id'>, subjectScope?: Scope): boolean {
  if (row.user_id === userId || (row.counselor_id && row.counselor_id === userId)) return true;
  const instance = row.unit_id ? orgOfUnit(ctx, row.unit_id) : undefined;
  return detailUnitsFor(ctx, scope, row.user_id, subjectScope).some((u) => instance === undefined || orgOfUnit(ctx, u) === instance);
}
const noDocument = () => forbidden('Printing or downloading a counseling, or opening its files, takes the right to open that Marine’s records. You can read it here.', 'counseling_document');

/** What the reader holds over one counseling (shared/counseling.ts CounselingAuthority). */
export function counselingAuthority(ctx: AppContext, scope: Scope, userId: string, row: RecordRow): CounselingAuthority {
  return {
    counselor: stillCounsels(ctx, scope, userId, row),
    // A records manager corrected a unit-shared counseling before 035; they amend one now. Never one about themselves.
    manager: row.user_id !== userId && row.visibility === 'unit' && Boolean(row.unit_id) && can(scope, PERMISSIONS.MANAGE_RECORDS, row.unit_id),
    subject: row.user_id === userId,
  };
}

/** Both answers about one counseling: what the reader holds over it, and whether they may edit it. */
const standingOn = (ctx: AppContext, scope: Scope, userId: string, row: RecordRow) => ({
  authority: counselorWritten(row) ? counselingAuthority(ctx, scope, userId, row) : { counselor: false, manager: false, subject: row.user_id === userId },
  edit: mayEditRecord(ctx, scope, userId, row),
});

export function optionsFor(ctx: AppContext, scope: Scope, userId: string, row: CounselingRow, { authority, edit } = standingOn(ctx, scope, userId, row)): CounselingOptions {
  return counselingOptions(authority, { ...row, anonymized: anonymized(row) }, edit);
}

/**
 * Whether the reader may add, describe and remove files on a counseling: whoever may edit it, and on a final one its
 * counselor, who still counsels the Marine, so a signed copy of the worksheet can be kept with it. Its words stay as
 * they are; a file is not its text.
 */
export function mayManageCounselingFiles(ctx: AppContext, scope: Scope, userId: string, row: RecordRow, { authority, edit } = standingOn(ctx, scope, userId, row)): boolean {
  return edit || (authority.counselor && row.stage === 'final' && !row.frozen_at && !anonymized(row as unknown as Row));
}

/**
 * A counseling as its reader is given it: whom it is about (to its counselor), who counseled (to its Marine), and what
 * the reader may do with it. One lookup for the names, one answer per Marine on the page to who takes it out, and one
 * per counseling to what the reader holds over it.
 */
export function withCounselingDetail<T extends Row>(ctx: AppContext, viewerId: string, rows: T[], scope: Scope = scopeFor(ctx, { id: viewerId })): Array<T & { subject_name?: string; counselor_display?: string; workflow: CounselingOptions; takes_out: boolean; manage_files: boolean }> {
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((r) => [String(r.user_id), r.counselor_id ? String(r.counselor_id) : '']).filter((id) => id && id !== viewerId))];
  const names = new Map(ids.length ? (ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(ids)) as Array<{ id: string; first_name: string; last_name: string; abbr: string | null }>).map((u) => [u.id, rankName(u)]) : []);
  // One answer a Marine and unit on the page, however many of their counselings it lists, from every Marine's place
  // in their units read at once (scopesFor).
  const others = [...new Set(rows.filter((r) => r.user_id !== viewerId && r.counselor_id !== viewerId).map((r) => String(r.user_id)))];
  const places = others.length ? scopesFor(ctx, others) : new Map<string, Scope>();
  const takesOut = new Map<string, boolean>();
  const takes = (row: CounselingRow) => {
    if (row.user_id === viewerId || row.counselor_id === viewerId) return true;
    const key = `${row.user_id}:${row.unit_id ?? ''}`;
    if (!takesOut.has(key)) takesOut.set(key, takesOutCounseling(ctx, scope, viewerId, row, places.get(row.user_id)));
    return takesOut.get(key)!;
  };
  return rows.map((r) => {
    const row = r as unknown as CounselingRow;
    const takes_out = takes(row);
    const standing = standingOn(ctx, scope, viewerId, row);
    const out: T & { subject_name?: string; counselor_display?: string; workflow: CounselingOptions; takes_out: boolean; manage_files: boolean } = {
      ...r, workflow: optionsFor(ctx, scope, viewerId, row, standing), takes_out, manage_files: takes_out && mayManageCounselingFiles(ctx, scope, viewerId, row, standing),
    };
    if (r.user_id !== viewerId && names.has(String(r.user_id))) out.subject_name = names.get(String(r.user_id));
    if (counselorWritten(row) && row.counselor_id !== viewerId && !anonymized(r) && names.has(String(row.counselor_id))) out.counselor_display = names.get(String(row.counselor_id));
    return out;
  });
}

/** Who a counseling is about and who counseled, as they are now: what finalizing it keeps, and what a draft prints. */
export function particularsNow(ctx: AppContext, row: Pick<CounselingRow, 'user_id' | 'unit_id' | 'counselor_id'> & { counselor_name?: unknown }): CounselingParticulars {
  const personOf = (id: string) => ctx.db.prepare(`SELECT u.first_name, u.last_name, u.middle_initial, u.mos, r.abbr, r.grade FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?`).get(id) as
    { first_name: string; last_name: string; middle_initial: string | null; mos: string | null; abbr: string | null; grade: string | null } | undefined;
  // A billet is held in a unit: the counseling's, else the person's primary unit, else any unit they hold one in.
  const billetOf = (id: string) => (ctx.db.prepare(`SELECT billet FROM unit_members WHERE user_id = ? AND billet IS NOT NULL AND billet <> ''
      ORDER BY (unit_id = ?) DESC, is_primary DESC, unit_id LIMIT 1`).get(id, row.unit_id ?? '') as { billet: string | null } | undefined)?.billet ?? null;
  const person = personOf(row.user_id);
  const unit = row.unit_id ? ctx.db.prepare('SELECT name FROM units WHERE id = ?').get(row.unit_id) as { name: string } | undefined : undefined;
  const billet = row.unit_id ? (ctx.db.prepare('SELECT billet FROM unit_members WHERE user_id = ? AND unit_id = ?').get(row.user_id, row.unit_id) as { billet: string | null } | undefined)?.billet ?? null : null;
  const counselor = row.counselor_id && row.counselor_id !== row.user_id ? personOf(row.counselor_id) : undefined;
  const named = typeof row.counselor_name === 'string' && row.counselor_name.trim() ? row.counselor_name.trim() : null;
  return {
    subject: {
      name: person ? `${person.last_name}, ${person.first_name}${person.middle_initial ? ` ${person.middle_initial}` : ''}` : 'Unknown',
      rank: person?.abbr ?? null, grade: person?.grade ?? null, mos: person?.mos ?? null, billet, unit: unit?.name ?? null,
      last_name: person?.last_name ?? null, first_name: person?.first_name ?? null, middle_initial: person?.middle_initial ?? null,
    },
    counselor: counselor
      ? { name: `${counselor.last_name}, ${counselor.first_name}`, rank: counselor.abbr, last_name: counselor.last_name, first_name: counselor.first_name, middle_initial: counselor.middle_initial, billet: billetOf(row.counselor_id!) }
      : named ? { name: named, rank: null } : null,
  };
}

/**
 * The EDIPI each box of a counseling's worksheet prints, from each person's own profile: the one their CAC proved, else the
 * one they typed for their forms. Only the Marine and the counselor are given them (the paper is theirs alone, NAVMC 2795
 * para 3005.1.i), and nobody is on an anonymized one. On screen they are masked; whole only on the print page and the PDF.
 */
export function worksheetEdipi(ctx: AppContext, reader: SessionUser, row: Pick<CounselingRow, 'user_id' | 'counselor_id'>, opts: { hidden: boolean; whole: boolean }): CounselingEdipi {
  const counselorId = counselorWritten(row) ? row.counselor_id! : null;
  const yours: EdipiBox | null = reader.id === row.user_id ? 'reported' : counselorId && reader.id === counselorId ? 'senior' : null;
  if (opts.hidden || !yours) return { reported: null, senior: null, yours: opts.hidden ? null : yours };
  const of = (id: string | null) => {
    if (!id) return null;
    const v = (ctx.db.prepare('SELECT COALESCE(edipi, form_edipi) AS v FROM users WHERE id = ?').get(id) as { v: string | null } | undefined)?.v ?? null;
    return v && EDIPI_PATTERN.test(v) ? (opts.whole ? v : maskEdipi(v)) : null;
  };
  return { reported: of(row.user_id), senior: of(counselorId), yours };
}

const parseParticulars = (raw: unknown): CounselingParticulars | null => {
  if (typeof raw !== 'string' || !raw || raw === REDACTED) return null;
  try {
    const p = JSON.parse(raw) as CounselingParticulars;
    return p && typeof p === 'object' && p.subject ? p : null;
  } catch { return null; }
};

/** The columns a counseling takes as it is finalized: who and when, and its particulars as they stand now. */
export function finalizedColumns(ctx: AppContext, row: Pick<CounselingRow, 'user_id' | 'unit_id' | 'counselor_id'> & { counselor_name?: unknown }, by: string, at: string) {
  return { finalized_at: at, finalized_by: by, particulars: JSON.stringify(particularsNow(ctx, row)) };
}

export const assertFinalizable = (date: unknown) => {
  if (typeof date !== 'string' || !date) throw badRequest('Give the date of the counseling session before finalizing it.', { fieldErrors: { date: 'Required to finalize.' } });
};

const versionField = z.coerce.number({ error: 'Reload this counseling, then try again.' }).int().min(1);
const actionBody = z.object({ version: versionField });
const CONTENT_SHAPE = Object.fromEntries(COUNSELING_CONTENT.map((f) => [f, true])) as { [K in CounselingField]: true };
const amendBody = counselingSchema.pick(CONTENT_SHAPE).partial().extend({
  version: versionField,
  reason: z.string({ error: 'Say why the counseling is amended.' }).trim().min(1, 'Say why the counseling is amended.').max(COUNSELING_LIMITS.reason, `Keep it under ${COUNSELING_LIMITS.reason} characters.`),
});

const who = (u: SessionUser) => `${u.first_name} ${u.last_name}`;
const openUrl = (id: string) => `/career/counseling?open=${encodeURIComponent(id)}`;

/** Loads a counseling for a workflow action: one the reader may not read is no such record to them. */
function loadForAction(ctx: AppContext, user: SessionUser, id: string, reqKey: object) {
  const row = counselingRow(ctx, id);
  const scope = scopeFor(ctx, user, reqKey);
  if (!row || row.deleted_at || !canRead(scope, user.id, row)) {
    if (row && !row.deleted_at && !unfinalized(row)) throw forbidden('You cannot open that record.');
    throw notFound('No such counseling.');
  }
  if (!counselorWritten(row)) throw new HttpError(400, 'These are your own counseling notes. They are always final: edit them instead.', 'own_notes');
  return { row, scope };
}

const stale = (ctx: AppContext, id: string) => conflict('This counseling changed since you opened it. Reload it to see where it stands.', 'stale', { current: counselingRow(ctx, id) });

/** The counseling as its reader is given it after an action. */
export function counselingBack(ctx: AppContext, user: SessionUser, id: string, scope?: Scope): Counseling {
  return withCounselingDetail(ctx, user.id, [counselingRow(ctx, id) as CounselingRow], scope ?? scopeFor(ctx, user))[0];
}

/** Moves a counseling from one stage to another, against the version and stage its asker saw. */
function move(ctx: AppContext, id: string, version: number, from: CounselingStage[], sets: string[], vals: unknown[]) {
  const result = ctx.db.prepare(`UPDATE counselings SET ${sets.join(', ')}, version = version + 1 WHERE id = ? AND version = ? AND stage IN (${from.map(() => '?').join(',')})`)
    .run(...vals, id, version, ...from);
  if (result.changes === 0) throw stale(ctx, id);
}

/** Shares a draft with the Marine it is about, to read and answer in its comments (POST .../share). */
export function shareCounseling(ctx: AppContext, user: SessionUser, id: string, body: unknown, reqKey: object, ip?: string): Counseling {
  const { row, scope } = loadForAction(ctx, user, id, reqKey);
  if (!counselingAuthority(ctx, scope, user.id, row).counselor) throw forbidden('Only its counselor, who still counsels this Marine, shares a counseling draft.', 'counseling_counselor_only');
  const input = parse(actionBody, body);
  if (row.frozen_at || anonymized(row)) throw forbidden('This counseling is frozen and stays as it is.', 'counseling_frozen');
  if (row.stage !== 'draft') throw conflict(row.stage === 'review' ? 'This counseling is already shared with the Marine.' : 'This counseling is final.', 'counseling_stage', { current: row });
  if (row.version !== input.version) throw stale(ctx, id);
  const at = now();
  ctx.db.transaction(() => {
    move(ctx, id, input.version, ['draft'], ["stage = 'review'", 'updated_at = ?'], [at]);
    audit(ctx, { actor_id: user.id, action: 'counseling_shared', entity: 'counselings', entity_id: id, subject_id: row.user_id, unit_id: row.unit_id, detail: 'draft shared with the Marine for review', ip });
  })();
  notify(ctx, row.user_id, { kind: 'counseling', title: `${who(user)} shared a counseling draft for you to review`, actionUrl: openUrl(id), entity: 'counselings', entityId: id, actorId: user.id, dedupeKey: `counseling:${id}:review:${input.version}` });
  return counselingBack(ctx, user, id, scope);
}

/** Takes a counseling shared for review back to a draft, its counselor's alone again (POST .../withdraw). */
export function withdrawCounseling(ctx: AppContext, user: SessionUser, id: string, body: unknown, reqKey: object, ip?: string): Counseling {
  const { row, scope } = loadForAction(ctx, user, id, reqKey);
  if (!counselingAuthority(ctx, scope, user.id, row).counselor) throw forbidden('Only its counselor, who still counsels this Marine, takes a shared draft back.', 'counseling_counselor_only');
  const input = parse(actionBody, body);
  if (row.frozen_at || anonymized(row)) throw forbidden('This counseling is frozen and stays as it is.', 'counseling_frozen');
  if (row.stage !== 'review') throw conflict(row.stage === 'draft' ? 'This counseling draft is not shared.' : 'This counseling is final.', 'counseling_stage', { current: row });
  if (row.version !== input.version) throw stale(ctx, id);
  ctx.db.transaction(() => {
    move(ctx, id, input.version, ['review'], ["stage = 'draft'", 'updated_at = ?'], [now()]);
    audit(ctx, { actor_id: user.id, action: 'counseling_withdrawn', entity: 'counselings', entity_id: id, subject_id: row.user_id, unit_id: row.unit_id, detail: 'back to draft', ip });
  })();
  return counselingBack(ctx, user, id, scope);
}

/** Finalizes a draft, or one shared for review: its Marine is told and may acknowledge it (POST .../finalize). */
export function finalizeCounseling(ctx: AppContext, user: SessionUser, id: string, body: unknown, reqKey: object, ip?: string): Counseling {
  const { row, scope } = loadForAction(ctx, user, id, reqKey);
  if (!counselingAuthority(ctx, scope, user.id, row).counselor) throw forbidden('Only its counselor, who still counsels this Marine, finalizes a counseling.', 'counseling_counselor_only');
  const input = parse(actionBody, body);
  if (row.frozen_at || anonymized(row)) throw forbidden('This counseling is frozen and stays as it is.', 'counseling_frozen');
  if (row.stage === 'final') throw conflict('This counseling is already final.', 'counseling_stage', { current: row });
  if (row.version !== input.version) throw stale(ctx, id);
  assertFinalizable(row.date);
  const at = now();
  const stamp = finalizedColumns(ctx, row, user.id, at);
  ctx.db.transaction(() => {
    move(ctx, id, input.version, ['draft', 'review'], ["stage = 'final'", 'revision = 1', 'finalized_at = ?', 'finalized_by = ?', 'particulars = ?', 'updated_at = ?'], [stamp.finalized_at, stamp.finalized_by, stamp.particulars, at]);
    audit(ctx, { actor_id: user.id, action: 'counseling_finalized', entity: 'counselings', entity_id: id, subject_id: row.user_id, unit_id: row.unit_id, detail: `from ${row.stage}; revision 1`, ip });
  })();
  tellFinal(ctx, user, row.user_id, id);
  return counselingBack(ctx, user, id, scope);
}

/** Tells a Marine a counseling about them is final: the notice it was given as it was written before 035. */
export function tellFinal(ctx: AppContext, user: SessionUser, subjectId: string, id: string) {
  notify(ctx, subjectId, { kind: 'counseling', title: `${who(user)} recorded a counseling for you`, actionUrl: openUrl(id), entity: 'counselings', entityId: id, actorId: user.id, dedupeKey: `counseling:${id}` });
}

const contentOf = (row: Row) => Object.fromEntries(COUNSELING_CONTENT.map((f) => [f, (row[f] as string | null | undefined) ?? null])) as Record<CounselingField, string | null>;

/**
 * Amends a final counseling (POST .../amend): a reason, at least one changed field, against the version the amender saw.
 * What it replaces is kept as it read, with whether its Marine had acknowledged it; the Marine acknowledges the amended
 * text afresh. Its counselor, who still counsels the Marine, amends it; so does a records manager of the unit it is
 * shared with, as they could correct it before. Never its Marine.
 */
export function amendCounseling(ctx: AppContext, user: SessionUser, id: string, body: unknown, reqKey: object, ip?: string): Counseling {
  const { row, scope } = loadForAction(ctx, user, id, reqKey);
  const authority = counselingAuthority(ctx, scope, user.id, row);
  if (row.user_id === user.id) throw forbidden('You cannot amend a counseling about you. Answer it in its comments, or ask your counselor.', 'counseling_subject');
  if (!authority.counselor && !authority.manager) throw forbidden('Only its counselor, who still counsels this Marine, or a records manager of the unit it is shared with amends a counseling.', 'counseling_counselor_only');
  const input = parse(amendBody, body) as Partial<Record<CounselingField, string | null>> & { version: number; reason: string };
  if (row.frozen_at || anonymized(row)) throw forbidden('This counseling is frozen and stays as it is.', 'counseling_frozen');
  if (row.stage !== 'final') throw conflict('This counseling is not final yet. Edit the draft instead.', 'counseling_stage', { current: row });
  if (row.version !== input.version) throw stale(ctx, id);
  const before = contentOf(row);
  const changed = COUNSELING_CONTENT.filter((f) => input[f] !== undefined && (input[f] ?? null) !== (before[f] ?? null));
  if (!changed.length) throw badRequest('Nothing in the counseling changed. Change what needs amending, then say why.');
  if (input.date !== undefined) assertFinalizable(input.date);
  const at = now();
  const previous = row.revision > 1
    ? (ctx.db.prepare('SELECT created_at FROM counseling_revisions WHERE counseling_id = ? AND revision = ?').get(id, row.revision - 1) as { created_at: string } | undefined)?.created_at ?? null
    : row.finalized_at;
  const sets = ['revision = revision + 1', 'acknowledged_at = NULL', 'updated_at = ?'];
  const vals: unknown[] = [at];
  for (const f of changed) { sets.push(`${f} = ?`); vals.push(input[f] ?? null); }
  const how = authority.counselor ? 'counselor amendment' : 'manager amendment';
  ctx.db.transaction(() => {
    move(ctx, id, input.version, ['final'], sets, vals);
    ctx.db.prepare(`INSERT INTO counseling_revisions (id, counseling_id, unit_id, revision, content, finalized_at, acknowledged_at, amended_by, reason, changed, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId(), id, row.unit_id, row.revision, JSON.stringify({ fields: before, particulars: parseParticulars(row.particulars) }), previous, row.acknowledged_at, user.id, input.reason, changed.join(','), at);
    audit(ctx, { actor_id: user.id, action: 'counseling_amended', entity: 'counselings', entity_id: id, subject_id: row.user_id, unit_id: row.unit_id,
      detail: `${how}; revision ${row.revision + 1}; changed: ${changed.join(', ')}${row.acknowledged_at ? '; acknowledgement cleared' : ''}`, ip });
  })();
  notify(ctx, row.user_id, { kind: 'counseling', title: `${who(user)} amended a counseling; read it and acknowledge it`, actionUrl: openUrl(id), entity: 'counselings', entityId: id, actorId: user.id, dedupeKey: `counseling:${id}:r${row.revision + 1}` });
  if (!authority.counselor && row.counselor_id && row.counselor_id !== user.id && canRead(scopeFor(ctx, { id: row.counselor_id }), row.counselor_id, row)) {
    notify(ctx, row.counselor_id, { kind: 'counseling', title: `${who(user)} amended a counseling you wrote`, actionUrl: openUrl(id), entity: 'counselings', entityId: id, actorId: user.id, dedupeKey: `counseling:${id}:r${row.revision + 1}:counselor` });
  }
  return counselingBack(ctx, user, id, scope);
}

/**
 * Its Marine says they read a final counseling (POST .../acknowledge): reading, not agreeing. Bound to the version they
 * read, so an amendment that lands meanwhile is not acknowledged unread. Saying it again changes nothing.
 */
export function acknowledgeCounseling(ctx: AppContext, user: SessionUser, id: string, body: unknown, reqKey: object, ip?: string): Counseling {
  const { row, scope } = loadForAction(ctx, user, id, reqKey);
  if (row.user_id !== user.id) throw forbidden('Only the counseled Marine can acknowledge.');
  const input = parse(actionBody, body);
  if (row.stage !== 'final') throw conflict('This counseling is not final yet. You acknowledge it once your counselor finalizes it.', 'counseling_stage', { current: row });
  if (row.acknowledged_at) return counselingBack(ctx, user, id, scope);
  if (row.version !== input.version) throw stale(ctx, id);
  const at = now();
  ctx.db.transaction(() => {
    move(ctx, id, input.version, ['final'], ['acknowledged_at = ?', 'updated_at = ?'], [at, at]);
    audit(ctx, { actor_id: user.id, action: 'acknowledge_counseling', entity: 'counselings', entity_id: row.id, unit_id: row.unit_id, detail: `revision ${row.revision}`, ip });
  })();
  if (row.counselor_id && canRead(scopeFor(ctx, { id: row.counselor_id }), row.counselor_id, row)) {
    notify(ctx, row.counselor_id, { kind: 'counseling', title: `${who(user)} acknowledged a counseling you wrote${row.revision > 1 ? ` (revision ${row.revision})` : ''}`, actionUrl: openUrl(id), entity: 'counselings', entityId: id, actorId: user.id, dedupeKey: `counseling:${id}:ack:${row.revision}` });
  }
  return counselingBack(ctx, user, id, scope);
}

/** Reads one counseling for its history or worksheet: whoever may read it; a draft is no such record to anyone else. */
function readableCounseling(ctx: AppContext, user: SessionUser, id: string, reqKey: object) {
  const row = counselingRow(ctx, id);
  const scope = scopeFor(ctx, user, reqKey);
  if (!row || (row.deleted_at && row.user_id !== user.id && row.counselor_id !== user.id)) throw notFound('No such counseling.');
  if (!canRead(scope, user.id, row)) {
    if (unfinalized(row)) throw notFound('No such counseling.');
    throw forbidden('You cannot open that record.');
  }
  return { row, scope };
}

/**
 * Whether the reader may still open this counseling and take it out as a document, decided on a scope read afresh
 * rather than the request's (ADR-0035): what a worksheet's PDF asks once it is drawn and before it is sent. Throws as
 * drawing it would.
 */
export function assertCounselingStillReadable(ctx: AppContext, user: SessionUser, id: string) {
  const { row, scope } = readableCounseling(ctx, user, id, {});
  if (!takesOutCounseling(ctx, scope, user.id, row)) throw noDocument();
}

/**
 * A counseling its reader may open, refused unless they may also take it out as a file (its export and its own files,
 * ADR-0027 §6a).
 */
export function assertTakesOutCounseling(ctx: AppContext, user: SessionUser, row: RecordRow, reqKey: object) {
  if (!takesOutCounseling(ctx, scopeFor(ctx, user, reqKey), user.id, row)) throw noDocument();
}

interface RevisionRow { revision: number; content: string; finalized_at: string | null; acknowledged_at: string | null; amended_by: string; reason: string; changed: string; created_at: string; last_name: string | null; first_name: string | null; abbr: string | null }

function revisionRows(ctx: AppContext, id: string) {
  return ctx.db.prepare(`SELECT v.*, u.last_name, u.first_name, r.abbr FROM counseling_revisions v LEFT JOIN users u ON u.id = v.amended_by LEFT JOIN ranks r ON r.id = u.rank_id
                         WHERE v.counseling_id = ? ORDER BY v.revision DESC`).all(id) as RevisionRow[];
}

/**
 * What an earlier revision said. Anonymized, its words are gone but not what kind of session it was or when: those it
 * shares with the counseling as it stands, which keeps them (ADR-0027 §8).
 */
const revisionContent = (raw: string, row?: Row): { fields: Partial<Record<CounselingField, string | null>>; particulars: CounselingParticulars | null } => {
  if (raw === REDACTED) {
    const kept = row ? { type: (row.type as string | null) ?? null, date: (row.date as string | null) ?? null, follow_up_date: (row.follow_up_date as string | null) ?? null } : {};
    return { fields: { ...kept, ...Object.fromEntries(['summary', 'strengths', 'improvements', 'goals_set', 'counselor_name'].map((f) => [f, REDACTED])) }, particulars: null };
  }
  try {
    const parsed = JSON.parse(raw) as { fields?: Record<string, string | null>; particulars?: CounselingParticulars | null };
    return { fields: parsed.fields ?? {}, particulars: parsed.particulars ?? null };
  } catch { return { fields: {}, particulars: null }; }
};

const changedOf = (raw: string) => raw.split(',').filter((f): f is CounselingField => (COUNSELING_CONTENT as readonly string[]).includes(f));

/**
 * A counseling's amendment history, newest first (GET .../revisions): what it said before each amendment, who amended it
 * and why. For whoever may read the counseling; read by anyone but its Marine, it is a read of their record.
 */
export function counselingRevisions(ctx: AppContext, user: SessionUser, id: string, reqKey: object, ip?: string): CounselingRevisions {
  const { row } = readableCounseling(ctx, user, id, reqKey);
  const rows = revisionRows(ctx, id);
  if (row.user_id !== user.id && rows.length) audit(ctx, { actor_id: user.id, action: 'view_record', entity: 'counselings', entity_id: id, subject_id: row.user_id, unit_id: row.unit_id, detail: 'amendment history', ip });
  const hidden = anonymized(row);
  return {
    revision: row.revision,
    revisions: rows.map((v) => ({
      revision: v.revision, content: revisionContent(v.content).fields, finalized_at: v.finalized_at, acknowledged_at: v.acknowledged_at,
      amended_by_name: hidden ? null : v.amended_by === user.id ? 'You' : v.last_name ? rankName({ abbr: v.abbr, last_name: v.last_name }) : null,
      amended_at: v.created_at, reason: hidden ? REDACTED : v.reason, changed: changedOf(v.changed),
    })),
  };
}

/**
 * The worksheet a counseling prints as (GET .../worksheet, and the PDF): the current text, or an earlier revision from
 * what its amendment kept. Built from what is stored, for whoever may read the counseling; read by anyone but its Marine
 * it is a read of their record, and printing it is said so in the trail.
 */
export function counselingWorksheet(ctx: AppContext, user: SessionUser, id: string, opts: { revision?: number | null; purpose?: 'view' | 'print' | 'pdf' }, reqKey: object, ip?: string): CounselingDocument {
  const { row, scope } = readableCounseling(ctx, user, id, reqKey);
  // On screen it is read by the record's rule. On paper or as a file it is a document about one Marine (§6a).
  if ((opts.purpose ?? 'view') !== 'view' && !takesOutCounseling(ctx, scope, user.id, row)) throw noDocument();
  const history = revisionRows(ctx, id);
  const wanted = opts.revision == null ? row.revision : Number(opts.revision);
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > row.revision) throw notFound(`This counseling has no revision ${opts.revision}.`);
  const earlier = wanted < row.revision ? history.find((v) => v.revision === wanted) : undefined;
  if (wanted < row.revision && !earlier) throw notFound(`This counseling has no revision ${opts.revision}.`);
  const kept = earlier ? revisionContent(earlier.content, row) : null;
  const stored = parseParticulars(row.particulars);
  const particulars = kept?.particulars ?? stored ?? particularsNow(ctx, row);
  const hidden = anonymized(row);
  const nameOf = (id: string | null) => {
    if (!id || hidden) return null;
    const p = ctx.db.prepare('SELECT u.last_name, u.first_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?').get(id) as { last_name: string; first_name: string; abbr: string | null } | undefined;
    return p ? rankName(p) : null;
  };
  const reader = ctx.db.prepare('SELECT u.last_name, u.first_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?').get(user.id) as { last_name: string; first_name: string; abbr: string | null } | undefined;
  const purpose = opts.purpose ?? 'view';
  const edipi = worksheetEdipi(ctx, user, row, { hidden, whole: purpose !== 'view' });
  const doc = counselingDocument({
    id: row.id, version: row.version, stage: row.stage, revision: wanted, current_revision: row.revision, own_notes: !counselorWritten(row),
    content: kept ? kept.fields : contentOf(row),
    // Anonymized under its retention schedule: nobody is named on it, not even as they are now.
    particulars: hidden ? { subject: { name: REDACTED, rank: null, grade: null, mos: null, billet: null, unit: null }, counselor: null } : particulars,
    particulars_as_of: hidden || kept?.particulars || stored ? 'finalized' : 'now',
    edipi,
    // When and by whom the counseling was finalized, on every revision: who amended it, and when, is in its amendments,
    // so a revision's worksheet says the same once a later amendment replaces it.
    finalized: { at: row.finalized_at, by: nameOf(row.finalized_by) },
    acknowledged_at: earlier ? earlier.acknowledged_at : row.acknowledged_at,
    amendments: history.map((v) => ({
      revision: v.revision + 1, at: v.created_at, by: hidden ? null : v.last_name ? rankName({ abbr: v.abbr, last_name: v.last_name }) : null,
      reason: hidden ? REDACTED : v.reason, changed: changedOf(v.changed).map((f) => COUNSELING_FIELD_LABELS[f]), acknowledged_at: v.acknowledged_at,
    })),
    amendments_total: history.length,
    superseded_at: earlier?.created_at ?? null,
    marking: ctx.runtime.reportMarking || DEFAULT_REPORT_MARKING,
    generated: { on: zonedDay(zoneOf(ctx, user)), by: reader ? rankName(reader) : user.username, zone: zoneOf(ctx, user) },
  });
  const printed = [edipi.reported && 'Marine', edipi.senior && 'counselor'].filter(Boolean);
  if (purpose === 'print') audit(ctx, { actor_id: user.id, action: 'print_counseling', entity: 'counselings', entity_id: id, subject_id: row.user_id !== user.id ? row.user_id : null, unit_id: row.unit_id, detail: `revision ${wanted}${row.stage === 'final' ? '' : `; ${row.stage}`}${printed.length ? `; EDIPI of ${printed.join(' and ')}` : ''}`, ip });
  else if (purpose === 'view' && row.user_id !== user.id) audit(ctx, { actor_id: user.id, action: 'view_record', entity: 'counselings', entity_id: id, subject_id: row.user_id, unit_id: row.unit_id, detail: `worksheet; revision ${wanted}`, ip });
  return doc;
}

/** The PDF's file name: the record, its revision and its stage, never the Marine's name. */
export const worksheetFileName = (doc: CounselingDocument) => `vantage-counseling-${doc.id.slice(0, 8)}-r${doc.revision}${doc.stage === 'final' ? '' : `-${doc.stage}`}.pdf`;
