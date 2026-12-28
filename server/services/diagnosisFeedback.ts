/**
 * What people say about a case diagnosis's recommendations (ADR-0073, migration 051).
 *
 * The people who may work a case accept a recommendation, reject it (saying why, if they will), or correct it with the
 * wording they would have given. Feedback is kept as given, and a person's latest word on a recommendation of a case
 * stands. It reaches the next case of the same issue type in the same Unit Instance as a lead: counts beside the same
 * recommendation, and each correction offered just above inference, never higher however often it was written, its words
 * only to a reader who may open the case they were written on, and only from a case shared with its unit. A Unit Manager
 * who puts a correction on file as the command's own guidance links it, and from then on the guidance speaks instead.
 */
import type { AppContext, SessionUser } from '../context.ts';
import type { Scope } from '../authz/scope.ts';
import { can, orgOfUnit, PERMISSIONS } from '../authz/scope.ts';
import { audit } from './audit.ts';
import { badRequest, conflict, forbidden } from '../lib/errors.ts';
import { newId, now } from '../lib/ids.ts';
import { zonedDay } from '../lib/clock.ts';
import { zoneOf } from '../lib/zone.ts';
import { getItem, mayAct, readable, sharedWithUnit, type WorkItemRow } from './work.ts';
import { FEEDBACK_VERDICTS, type CaseDiagnosis, type FeedbackSignal, type FeedbackVerdict } from '../../shared/caseDiagnosis.ts';
import type { IssueKey, SectionKey } from '../../shared/diagnosisTerms.ts';
import { provenanceOf, type Authority } from '../../shared/procedureTypes.ts';
import type { FeedbackGiven, FeedbackState, FeedbackSummary } from '../../shared/diagnosisFeedback.ts';

interface FeedbackRow {
  id: string; org_id: string; unit_id: string; work_item_id: string; issue: IssueKey; section: SectionKey; rec_key: string; rec_text: string;
  authority: string; verdict: FeedbackVerdict; note: string | null; engine_version: string; recorded_by: string; recorded_at: string; guidance_id: string | null;
}

const clean = (s: string | null | undefined) => (s == null ? null : String(s).replace(/\s+/g, ' ').trim() || null);

/** Each person's latest word on each recommendation of each case, as SQL, for one Unit Instance (and one issue type). */
const latest = (issue: boolean) => `
  SELECT f.* FROM diagnosis_feedback f
    JOIN (SELECT work_item_id, rec_key, recorded_by, MAX(recorded_at) AS at FROM diagnosis_feedback
           WHERE org_id = ?${issue ? ' AND issue = ?' : ''} GROUP BY work_item_id, rec_key, recorded_by) l
      ON l.work_item_id = f.work_item_id AND l.rec_key = f.rec_key AND l.recorded_by = f.recorded_by AND l.at = f.recorded_at`;

/** The people who work the case give feedback on its diagnosis, on a case shared with its unit: where it can help the next one. */
export function mayGiveFeedback(scope: Scope, user: SessionUser, row: WorkItemRow): { ok: boolean; reason: string | null } {
  if (!row.unit_id || !sharedWithUnit(row)) return { ok: false, reason: 'Feedback on a diagnosis is kept for a unit’s documents.' };
  if (!mayAct(scope, user, row) && !can(scope, PERMISSIONS.EDIT_WORK, row.unit_id)) return { ok: false, reason: 'The people who work this document give feedback on its diagnosis.' };
  return { ok: true, reason: null };
}

/** The reader's own latest word on each recommendation of this case. */
export function feedbackState(ctx: AppContext, user: SessionUser, scope: Scope, row: WorkItemRow): FeedbackState {
  const may = mayGiveFeedback(scope, user, row);
  const rows = ctx.db.prepare('SELECT rec_key, verdict, note, recorded_at FROM diagnosis_feedback WHERE work_item_id = ? AND recorded_by = ? ORDER BY recorded_at')
    .all(row.id, user.id) as Array<{ rec_key: string; verdict: FeedbackVerdict; note: string | null; recorded_at: string }>;
  const mine: Record<string, FeedbackGiven> = {};
  for (const r of rows) mine[r.rec_key] = { verdict: r.verdict, note: r.note, at: r.recorded_at };
  return { may_give: may.ok, reason: may.reason, mine };
}

/** Records one person's word on one recommendation of the case's diagnosis as it stands for them now. */
export function recordFeedback(ctx: AppContext, user: SessionUser, scope: Scope, row: WorkItemRow, diagnosis: CaseDiagnosis, input: { key: string; verdict: string; note?: string | null }, ip?: string): FeedbackGiven {
  const may = mayGiveFeedback(scope, user, row);
  if (!may.ok) throw forbidden(may.reason!, 'feedback_refused');
  const verdict = FEEDBACK_VERDICTS.find((v) => v === input.verdict);
  if (!verdict) throw badRequest('Say whether the recommendation was accepted, rejected or corrected.', { fieldErrors: { verdict: 'Required.' } });
  const section = diagnosis.sections.find((s) => s.key !== 'issue_type' && s.statements.some((st) => st.key === input.key));
  const statement = section?.statements.find((st) => st.key === input.key);
  if (!section || !statement) throw conflict('That recommendation is not in this case’s diagnosis now. Open the document again to see it as it stands.', 'stale_recommendation');
  if (!diagnosis.issue.key) throw badRequest('Feedback is given once the document has an issue type.');
  const note = verdict === 'accepted' ? null : clean(input.note);
  if (verdict === 'corrected' && !note) throw badRequest('Write what it should have said.', { fieldErrors: { note: 'Required.' } });
  if (note && note.length > 1000) throw badRequest('Keep it to 1,000 characters.', { fieldErrors: { note: 'Too long.' } });
  const orgId = orgOfUnit(ctx, row.unit_id!);
  if (!orgId) throw badRequest('This document’s unit is not in a Unit Instance.');
  // Later than the person's last word on this recommendation, so the latest is one row (idx_diagnosis_feedback_latest).
  const last = (ctx.db.prepare('SELECT MAX(recorded_at) AS at FROM diagnosis_feedback WHERE work_item_id = ? AND rec_key = ? AND recorded_by = ?')
    .get(row.id, statement.key, user.id) as { at: string | null }).at;
  const stamp = now();
  const at = last && last >= stamp ? new Date(Date.parse(last) + 1).toISOString() : stamp;
  ctx.db.prepare(
    `INSERT INTO diagnosis_feedback (id, org_id, unit_id, work_item_id, issue, section, rec_key, rec_text, authority, verdict, note, engine_version, recorded_by, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(newId(), orgId, row.unit_id, row.id, diagnosis.issue.key, section.key, statement.key, statement.text.slice(0, 2000), statement.basis?.authority ?? 'none', verdict, note, diagnosis.engine.version, user.id, at);
  const source = statement.basis ? provenanceOf(statement.basis.authority as Authority).label : 'no source';
  audit(ctx, { actor_id: user.id, action: 'diagnosis_feedback', entity: 'work_item', entity_id: row.id, org_id: orgId, unit_id: row.unit_id, detail: `${verdict}: a recommendation under “${section.title}” (${source})`, ip });
  return { verdict, note, at };
}

/**
 * What people said about each recommendation on the Unit Instance's other cases of this issue type, shared with their
 * units: the counts for anyone the diagnosis is drawn for, and a correction's words only where the reader may open its case.
 */
export function feedbackSignals(ctx: AppContext, user: SessionUser, scope: Scope, row: WorkItemRow, issue: IssueKey | null): FeedbackSignal[] {
  if (!row.unit_id || !issue) return [];
  const orgId = orgOfUnit(ctx, row.unit_id);
  if (!orgId) return [];
  const rows = ctx.db.prepare(
    `${latest(true)} JOIN work_items w ON w.id = f.work_item_id
      WHERE f.org_id = ? AND f.issue = ? AND f.work_item_id <> ? AND f.guidance_id IS NULL AND w.deleted_at IS NULL AND w.visibility = 'unit'
      ORDER BY f.recorded_at DESC`
  ).all(orgId, issue, orgId, issue, row.id) as FeedbackRow[];
  const zone = zoneOf(ctx, user);
  const cases = new Map<string, WorkItemRow | null>();
  const open = (id: string) => {
    if (!cases.has(id)) { const w = getItem(ctx, id); cases.set(id, w && readable(scope, user, w) ? w : null); }
    return cases.get(id) ?? null;
  };
  const byKey = new Map<string, FeedbackSignal>();
  for (const r of rows) {
    const signal = byKey.get(r.rec_key) ?? { key: r.rec_key, accepted: 0, rejected: 0, corrected: 0, corrections: [] };
    signal[r.verdict] += 1;
    const w = r.verdict === 'corrected' && r.note && signal.corrections.length < 5 ? open(r.work_item_id) : null;
    if (w) signal.corrections.push({ text: r.note!, citation: `Feedback on document ${w.reference || w.title}, ${zonedDay(zone, 0, new Date(r.recorded_at))}`.slice(0, 300), case_id: w.id });
    byKey.set(r.rec_key, signal);
  }
  return [...byKey.values()];
}

/**
 * For the Unit Manager's console: what people said about each recommendation across the Unit Instance's cases, shared with
 * their units. One since cleared from the queue still counts: its correction may be waiting for the Unit Manager.
 */
export function feedbackForInstance(ctx: AppContext, user: SessionUser, scope: Scope, orgId: string): FeedbackSummary[] {
  const rows = ctx.db.prepare(`${latest(false)} JOIN work_items w ON w.id = f.work_item_id WHERE f.org_id = ? AND w.visibility = 'unit' ORDER BY f.recorded_at DESC`).all(orgId, orgId) as FeedbackRow[];
  const cases = new Map<string, { id: string; title: string } | null>();
  const caseOf = (id: string) => {
    if (!cases.has(id)) { const w = getItem(ctx, id); cases.set(id, w && readable(scope, user, w) ? { id: w.id, title: w.title } : null); }
    return cases.get(id) ?? null;
  };
  const byKey = new Map<string, FeedbackSummary>();
  for (const r of rows) {
    const id = `${r.issue}|${r.rec_key}`;
    const s = byKey.get(id) ?? { issue: r.issue, section: r.section, key: r.rec_key, text: r.rec_text, authority: r.authority, accepted: 0, rejected: 0, corrected: 0, notes: [] };
    s[r.verdict] += 1;
    if (r.verdict !== 'accepted' && r.note && s.notes.length < 10) s.notes.push({ id: r.id, verdict: r.verdict, note: r.note, at: r.recorded_at, case: caseOf(r.work_item_id), on_file: r.guidance_id });
    byKey.set(id, s);
  }
  return [...byKey.values()].sort((a, b) => b.corrected - a.corrected || b.rejected - a.rejected || b.accepted - a.accepted);
}

/** A correction a Unit Manager may put on file as the command's guidance: one of their own instance's, from a case shared with its unit, not yet on file. */
export function feedbackToPutOnFile(ctx: AppContext, orgId: string, id: string): FeedbackRow {
  const row = ctx.db.prepare("SELECT f.* FROM diagnosis_feedback f JOIN work_items w ON w.id = f.work_item_id WHERE f.id = ? AND f.org_id = ? AND w.visibility = 'unit'").get(id, orgId) as FeedbackRow | undefined;
  if (!row || row.verdict !== 'corrected') throw badRequest('That is not a correction given in this Unit Instance.', { fieldErrors: { from_feedback: 'Not a correction.' } });
  if (row.guidance_id) throw conflict('That correction is on file already.', 'feedback_on_file');
  return row;
}

/** Links a correction to the guidance put on file from it: the guidance then speaks for it, with its own rank. */
export function linkFeedback(ctx: AppContext, id: string, guidanceId: string) {
  ctx.db.prepare('UPDATE diagnosis_feedback SET guidance_id = ? WHERE id = ? AND guidance_id IS NULL').run(guidanceId, id);
}
