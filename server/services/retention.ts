import type { AppContext } from '../context.ts';
import { newId, now } from '../lib/ids.ts';
import { nameWords } from '../lib/people.ts';
import { holdsWords } from '../../shared/nameSearch.ts';
import { audit } from './audit.ts';
import { RECORD_TABLE_NAMES, destroyLineage, destroyRecords, forgetImportSnapshots, forgetImportedFiles, lineageHeld } from './records.ts';
import type { RecordTable } from '../../shared/schemas.ts';
import type { Disposition, DispositionLine, DispositionRun, HoldPeople, HoldPerson, LegalHold, OrgHold, RetentionSchedule } from '../../shared/api/orgs.ts';
import { badRequest } from '../lib/errors.ts';
import { heldRecordsClause, heldWritingClause, holdState } from './holds.ts';
import { REDACTED } from '../../shared/constants.ts';
import { forgetNotices } from './notifications.ts';

export type { Disposition, DispositionLine, LegalHold, RetentionSchedule };

/**
 * The date that starts the retention clock for each kind of record. An activity or course is kept from the day it
 * ended, and one still going on is never due (ADR-0018); an award from its award date, the end of what it recognizes;
 * a duty from the day it ended (ADR-0023).
 */
const ENDED = '(CASE WHEN ongoing = 1 THEN NULL ELSE COALESCE(end_date, date) END)';
const CLOCK: Record<string, string> = {
  activities: ENDED, trainings: ENDED, awards: 'date', counselings: 'date',
  goals: 'period_end', tasks: 'updated_at', projects: 'updated_at', duties: 'end_date',
};

export { REDACTED };

const IDENTIFYING: Record<string, string[]> = {
  activities: ['title', 'result', 'notes'],
  trainings: ['title', 'provider', 'notes'],
  awards: ['citation', 'notes', 'recommending_official', 'approving_authority'],
  // Its particulars name the Marine and the counselor as they stood when it was finalized (ADR-0027).
  counselings: ['summary', 'strengths', 'improvements', 'goals_set', 'counselor_name', 'particulars'],
  goals: ['title', 'description'],
  tasks: ['title', 'notes'],
  projects: ['name', 'description'],
  // Its type, times, length and score stay: what the unit's duty totals are counted from (ADR-0023). The reason its points
  // were set apart and the reasons in its review history go too, where the duty is anonymized below (ADR-0024): not listed
  // here, because a duty with no override has none to redact and this list is also what says a row is already done.
  duties: ['title', 'location', 'notes', 'review_reason'],
};

function identifyingColumns(ctx: AppContext, table: RecordTable): string[] {
  const live = new Set((ctx.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name));
  return (IDENTIFYING[table] || []).filter((c) => live.has(c));
}

export const RETAINABLE_TYPES = RECORD_TABLE_NAMES.filter((t) => CLOCK[t]);

// Saved forms (ADR-0030) are not records and no schedule disposes of them, but a hold can keep every one of them. Team
// messages (ADR-0049) are removed after 180 days, and a hold on them keeps every one.
export const HOLDABLE_TYPES = [...RECORD_TABLE_NAMES, 'work_items', 'source_files', 'form_drafts', 'team_messages'] as const;

/**
 * An organization's schedules govern what it holds: the records shared with its units. A Marine's private entries are
 * theirs, not the organization's, and no organization's schedule reaches them (ADR-0006).
 */
export function listSchedules(ctx: AppContext, orgId: string): RetentionSchedule[] {
  return ctx.db.prepare('SELECT * FROM retention_schedules WHERE org_id = ? ORDER BY record_type').all(orgId) as RetentionSchedule[];
}

export function saveSchedule(
  ctx: AppContext,
  orgId: string,
  input: { record_type: string; retain_days: number; disposition: Disposition; authority?: string | null; notes?: string | null; enabled?: boolean },
  actorId: string,
): RetentionSchedule {
  if (!RETAINABLE_TYPES.includes(input.record_type as RecordTable)) throw badRequest(`No retention clock is defined for ${input.record_type}.`);
  if (!Number.isInteger(input.retain_days) || input.retain_days < 1) throw badRequest('Retention has to be at least one day.');
  const at = now();
  const existing = ctx.db.prepare('SELECT * FROM retention_schedules WHERE org_id = ? AND record_type = ?').get(orgId, input.record_type) as RetentionSchedule | undefined;
  const id = existing?.id || newId();
  ctx.db.prepare(`
    INSERT INTO retention_schedules (id, org_id, record_type, retain_days, disposition, authority, notes, enabled, created_at, updated_at)
    VALUES (@id, @org_id, @record_type, @retain_days, @disposition, @authority, @notes, @enabled, @at, @at)
    ON CONFLICT(org_id, record_type) DO UPDATE SET
      retain_days = excluded.retain_days, disposition = excluded.disposition, authority = excluded.authority,
      notes = excluded.notes, enabled = excluded.enabled, updated_at = excluded.updated_at`)
    .run({ id, org_id: orgId, record_type: input.record_type, retain_days: input.retain_days, disposition: input.disposition,
           authority: input.authority ?? null, notes: input.notes ?? null, enabled: input.enabled ? 1 : 0, at });
  audit(ctx, {
    actor_id: actorId, action: 'retention_schedule_saved', entity: 'retention_schedules', entity_id: id, org_id: orgId,
    detail: `${input.record_type}: ${input.retain_days}d ${input.disposition}${input.enabled ? ' enabled' : ' disabled'}${input.authority ? ` (${input.authority})` : ''}`,
  });
  return ctx.db.prepare('SELECT * FROM retention_schedules WHERE id = ?').get(id) as RetentionSchedule;
}

/** The open holds that bind an organization: its own, and any platform-wide hold. With no organization, every open hold. */
export function openHolds(ctx: AppContext, orgId?: string | null): LegalHold[] {
  if (orgId === undefined) return ctx.db.prepare('SELECT * FROM legal_holds WHERE released_at IS NULL ORDER BY placed_at DESC').all() as LegalHold[];
  return ctx.db.prepare('SELECT * FROM legal_holds WHERE released_at IS NULL AND (org_id IS ? OR org_id IS NULL) ORDER BY placed_at DESC').all(orgId) as LegalHold[];
}

const MEMBER_OF = 'IN (SELECT um.user_id FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE un.org_id = ?)';

/**
 * Whom an organization may hold: its members, whoever was one, and whoever owns a record shared with it. A Marine who
 * leaves takes neither their shared records nor its schedules' reach over them with them (ADR-0006), so a hold has to
 * reach them too. The records are asked for as well because a membership that had ended before its history was kept
 * (migration 018) has no period to show.
 */
const HOLDABLE_IN = `IN (WITH here AS (SELECT id FROM units WHERE org_id = ?)
  SELECT user_id FROM unit_members WHERE unit_id IN (SELECT id FROM here)
  UNION SELECT user_id FROM unit_membership_periods WHERE unit_id IN (SELECT id FROM here)
  ${RECORD_TABLE_NAMES.map((t) => `UNION SELECT user_id FROM ${t} WHERE visibility = 'unit' AND unit_id IN (SELECT id FROM here)`).join(' ')})`;

const NAME_OF = `SELECT rk.abbr AS rank, u.first_name || ' ' || u.last_name AS name FROM users u LEFT JOIN ranks rk ON rk.id = u.rank_id WHERE u.id = ?`;
const named = (hold: LegalHold, found: unknown): OrgHold => {
  const person = found as Omit<HoldPerson, 'id'> | null | undefined;
  return { ...hold, subject_name: person ? `${person.rank ? `${person.rank} ` : ''}${person.name}` : null };
};

/** Whom a hold is on. One stored on a record type may still carry the person chosen before its form was changed. */
const heldPerson = (hold: LegalHold) => (hold.scope === 'user' ? hold.subject_id : null);

/**
 * The open holds that bind an organization, its own over one person with their rank and name, whether or not they have
 * left since. A platform-wide hold can cover somebody who serves elsewhere: it names only a member, since who else is
 * held is not this one's to learn.
 */
export function namedHolds(ctx: AppContext, orgId: string): OrgHold[] {
  const ours = ctx.db.prepare(`${NAME_OF} AND u.id ${HOLDABLE_IN}`);
  const member = ctx.db.prepare(`${NAME_OF} AND u.id ${MEMBER_OF}`);
  return openHolds(ctx, orgId).map((h) => { const who = heldPerson(h); return named(h, who ? (h.org_id ? ours : member).get(who, orgId) : null); });
}

/**
 * The open holds over the whole service, each over one person with their rank and name: whoever places these chooses
 * from every account.
 */
export function serviceHolds(ctx: AppContext): OrgHold[] {
  const anyone = ctx.db.prepare(NAME_OF);
  return openHolds(ctx).filter((h) => !h.org_id).map((h) => { const who = heldPerson(h); return named(h, who ? anyone.get(who) : null); });
}

/** The most people one search for a hold answers with. */
const HOLD_PEOPLE = 20;

/**
 * The people an organization may hold, by name, its members first and whoever has left marked so. Whoever places holds
 * need not hold the member list, so this says only what choosing takes: an id, a rank and a name, never an EDIPI, an
 * address or a sign-in state. Where two people found share a rank and name, each comes with their unit here too: a hold on
 * the wrong one keeps the wrong records and lets the right ones go.
 * The name is matched here rather than in the statement, so either database reads it alike (ADR-0069).
 */
export function holdPeople(ctx: AppContext, orgId: string, q: string): HoldPeople {
  const words = nameWords(q);
  const everyone = ctx.db.prepare(`SELECT u.id, rk.abbr AS rank, u.first_name, u.middle_initial, u.last_name, CASE WHEN u.id ${MEMBER_OF} THEN 0 ELSE 1 END AS gone FROM users u LEFT JOIN ranks rk ON rk.id = u.rank_id
     WHERE u.id ${HOLDABLE_IN} ORDER BY gone, lower(u.last_name), lower(u.first_name), u.id`).all(orgId, orgId) as Array<{ id: string; rank: string | null; first_name: string; middle_initial: string | null; last_name: string; gone: number }>;
  const found = q.trim() && !words.length ? [] : everyone.filter((m) => holdsWords(`${m.first_name} ${m.middle_initial ?? ''} ${m.last_name}`, words));
  const called = (m: (typeof everyone)[number]) => `${m.rank ?? ''} ${m.first_name} ${m.last_name}`.toLowerCase();
  const times = new Map<string, number>();
  for (const m of found) times.set(called(m), (times.get(called(m)) ?? 0) + 1);
  const serves = ctx.db.prepare('SELECT COALESCE(un.short_name, un.name) AS unit FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE um.user_id = ? AND un.org_id = ? ORDER BY um.is_primary DESC, um.joined_at, um.unit_id LIMIT 1');
  const served = ctx.db.prepare('SELECT COALESCE(un.short_name, un.name) AS unit FROM unit_membership_periods p JOIN units un ON un.id = p.unit_id WHERE p.user_id = ? AND un.org_id = ? ORDER BY p.ended_at DESC, p.is_primary DESC, p.id DESC LIMIT 1');
  const unitOf = (m: (typeof everyone)[number]) => (times.get(called(m))! > 1 ? ((m.gone ? served : serves).get(m.id, orgId) as { unit: string } | undefined)?.unit : undefined);
  return { people: found.slice(0, HOLD_PEOPLE).map((m) => { const unit = unitOf(m); return { id: m.id, rank: m.rank, name: `${m.first_name} ${m.last_name}`, ...(m.gone ? { left: true as const } : {}), ...(unit ? { unit } : {}) }; }), more: found.length > HOLD_PEOPLE };
}

export function placeHold(ctx: AppContext, orgId: string | null, input: { scope: LegalHold['scope']; subject_id?: string | null; record_type?: string | null; reason: string }, actorId: string): LegalHold {
  if (!input.reason?.trim()) throw badRequest('A hold needs a reason.');
  if (input.scope === 'user' && !input.subject_id) throw badRequest('A user hold needs the person it covers.');
  if (input.scope === 'record_type' && !input.record_type) throw badRequest('A record-type hold needs the record type it covers.');
  if (input.scope === 'record_type' && !(HOLDABLE_TYPES as readonly string[]).includes(String(input.record_type))) throw badRequest(`A hold cannot name ${input.record_type}: nothing by that name is kept here.`);
  const id = newId(); const at = now();
  // Only a hold on a person names one, and only one on a record type names a type: the form may still hold the other.
  const subject = input.scope === 'user' ? input.subject_id! : null;
  const recordType = input.scope === 'record_type' ? input.record_type! : null;
  if (subject && orgId && !ctx.db.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND u.id ${HOLDABLE_IN}`).get(subject, orgId)) {
    throw badRequest('A hold can name only a person in this Unit Instance.');
  }
  if (subject && !orgId && !ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(subject)) throw badRequest('A hold can name only a person who has an account.');
  ctx.db.prepare(`INSERT INTO legal_holds (id, scope, subject_id, record_type, reason, placed_by, placed_at, org_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, input.scope, subject, recordType, input.reason.trim().slice(0, 1000), actorId, at, orgId);
  // A platform-wide hold (no organization) is enterprise administration; a Unit Instance's own, unit administration.
  audit(ctx, { actor_id: actorId, action: 'legal_hold_placed', category: orgId ? undefined : 'enterprise', entity: 'legal_holds', entity_id: id, subject_id: subject, org_id: orgId, detail: `${input.scope}: ${input.reason.slice(0, 200)}` });
  return ctx.db.prepare('SELECT * FROM legal_holds WHERE id = ?').get(id) as LegalHold;
}

export function releaseHold(ctx: AppContext, orgId: string | null, id: string, actorId: string): void {
  // An organization releases only its own holds; a platform-wide hold is the platform's to release.
  const hold = ctx.db.prepare('SELECT * FROM legal_holds WHERE id = ? AND released_at IS NULL AND org_id IS ?').get(id, orgId) as LegalHold | undefined;
  if (!hold) throw badRequest('No open hold with that id.');
  ctx.db.prepare('UPDATE legal_holds SET released_by = ?, released_at = ? WHERE id = ?').run(actorId, now(), id);
  audit(ctx, { actor_id: actorId, action: 'legal_hold_released', category: orgId ? undefined : 'enterprise', entity: 'legal_holds', entity_id: id, subject_id: heldPerson(hold), org_id: orgId, detail: hold.reason.slice(0, 200) });
}

export function runDisposition(ctx: AppContext, opts: { orgId: string; dryRun: boolean; actorId: string | null; at?: Date }): { lines: DispositionLine[]; blocked: string | null } {
  const at = opts.at ?? new Date();
  const holds = holdState(ctx, opts.orgId);
  const stamp = now();

  if (holds.instance) {
    ctx.db.prepare(`INSERT INTO disposition_runs (id, actor_id, dry_run, record_type, disposition, eligible, acted, held, detail, at, org_id)
                    VALUES (?, ?, ?, '(all)', 'review', 0, 0, 0, ?, ?, ?)`)
      .run(newId(), opts.actorId, opts.dryRun ? 1 : 0, 'an organization-wide legal hold is open', stamp, opts.orgId);
    return { lines: [], blocked: 'A legal hold over the whole Unit Instance is open. Nothing is disposed of while it stands.' };
  }

  // Only what the organization holds: records shared with its units.
  const orgUnits = JSON.stringify((ctx.db.prepare('SELECT id FROM units WHERE org_id = ?').all(opts.orgId) as Array<{ id: string }>).map((u) => u.id));
  const lines: DispositionLine[] = [];
  for (const schedule of listSchedules(ctx, opts.orgId)) {
    if (!schedule.enabled) continue;
    const clock = CLOCK[schedule.record_type];
    if (!clock) continue;
    const cutoff = new Date(at.getTime() - schedule.retain_days * 86_400_000).toISOString().slice(0, 10);

    if (holds.types.has(schedule.record_type)) {
      lines.push({ record_type: schedule.record_type, disposition: schedule.disposition, retain_days: schedule.retain_days, cutoff, eligible: 0, held: 0, acted: 0, skipped: 'a hold covers this record type' });
      continue;
    }

    const table = schedule.record_type as RecordTable;
    const heldUsers = [...holds.users];
    // A hold on a person keeps what they wrote, on anyone's record: the files they added and what they said.
    const authored = heldUsers.length ? ` AND author_id NOT IN (${heldUsers.map(() => '?').join(',')})` : '';
    // A record a held person owns or wrote is passed over whole and counted as held, whatever the schedule does. So is one
    // they only commented on or added a file to, where the schedule destroys, since that would take both with it;
    // anonymizing it leaves theirs on it.
    const kept = schedule.disposition === 'destroy' ? heldRecordsClause(holds, table) : heldWritingClause(holds, table);
    // An anonymized row stays past the cutoff for good. It is done, not due again at every run.
    const columns = schedule.disposition === 'anonymize' ? identifyingColumns(ctx, table) : [];
    const anonymized = columns.map((c) => `${c} IS ?`).join(' AND ');
    const done = columns.length ? ` AND NOT (${anonymized})` : '';
    const owned = ` AND visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))`;
    const due = `${clock} IS NOT NULL AND ${clock} < ?${owned}${kept.sql}${done}`;
    const params = [cutoff, orgUnits, ...kept.params, ...columns.map(() => REDACTED)];

    const eligible = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${due}`).get(...params) as { n: number }).n;
    const held = heldUsers.length
      ? (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${clock} IS NOT NULL AND ${clock} < ?${owned}${kept.onlySql}`).get(cutoff, orgUnits, ...kept.params) as { n: number }).n
      : 0;

    // An anonymized record holds no files (ADR-0025): a certificate, a transcript or a roster names the Marine in its
    // content, its filename and its description. So a run takes the files of the records it anonymizes and of the ones
    // already anonymized: a record an earlier run anonymized, or one given a file since, is done as a record and still
    // has files to go. Which files is settled here, before any word is written, so a preview and a run agree, and so a
    // task or a project, whose clock is its last change, does not slip past the cutoff by being anonymized.
    const anonymizes = schedule.disposition === 'anonymize' && columns.length > 0;
    let fileIds: string[] = [];
    if (anonymizes) {
      const records = `SELECT id FROM ${table} WHERE visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?))${kept.sql} AND ((${clock} IS NOT NULL AND ${clock} < ?) OR (${anonymized}))`;
      // A hold on a person keeps the files they added, on anyone's record, as the recycle-bin purge does.
      const uploader = heldUsers.length ? ` AND a.uploaded_by NOT IN (${heldUsers.map(() => '?').join(',')})` : '';
      const onFile = ctx.db.prepare(`SELECT a.id, a.record_id FROM attachments a WHERE a.record_table = ? AND a.record_id IN (${records})${uploader}`)
        .all(table, orgUnits, ...kept.params, cutoff, ...columns.map(() => REDACTED), ...heldUsers) as Array<{ id: string; record_id: string }>;
      // A hold over a record type the entry has been keeps its lineage as evidence (destroyLineage). Its files stay with it.
      const evidence = lineageHeld(ctx, table, [...new Set(onFile.map((f) => f.record_id))], holds);
      fileIds = onFile.filter((f) => !evidence.has(f.record_id)).map((f) => f.id);
    }
    let files = fileIds.length;

    // What was said on a record goes with its words (ADR-0031): every comment, request, answer and assignment note on it
    // keeps who said what kind of thing and when, and loses what it said, except what a person under a hold said. Its
    // notices go; open requests close.
    const silence = (list: string[]) => {
      if (!list.length) return;
      const json = JSON.stringify(list);
      ctx.db.prepare(`UPDATE comments SET body = ?, mentions = '[]' WHERE record_table = ? AND record_id IN (SELECT value FROM json_each(?)) AND body IS NOT ?${authored}`).run(REDACTED, table, json, REDACTED, ...heldUsers);
      ctx.db.prepare(`UPDATE comments SET state = 'closed', closed_at = ? WHERE record_table = ? AND state = 'open' AND record_id IN (SELECT value FROM json_each(?))`).run(stamp, table, json);
      forgetNotices(ctx, table, list);
    };
    // A record anonymized earlier can still have words on it: what was said before migration 038, and what a hold kept
    // until it was released. A run takes them, as it takes the files of records anonymized earlier: only the ones with
    // something left to take, so a run with nothing left changes nothing.
    let earlier: string[] = [];
    if (anonymizes) {
      const json = JSON.stringify((ctx.db.prepare(`SELECT id FROM ${table} WHERE ${anonymized}${owned}${kept.sql}`)
        .all(...columns.map(() => REDACTED), orgUnits, ...kept.params) as Array<{ id: string }>).map((r) => r.id));
      earlier = (ctx.db.prepare(`SELECT record_id AS id FROM comments WHERE record_table = ? AND record_id IN (SELECT value FROM json_each(?)) AND ((body IS NOT ?${authored}) OR state = 'open')
        UNION SELECT entity_id FROM notifications WHERE entity = ? AND entity_id IN (SELECT value FROM json_each(?))`)
        .all(table, json, REDACTED, ...heldUsers, table, json) as Array<{ id: string }>).map((r) => r.id);
    }
    const discussions = earlier.length;

    let acted = 0;
    if (!opts.dryRun && (eligible > 0 || files > 0 || discussions > 0)) {
      ctx.db.transaction(() => {
        if (eligible === 0) { /* nothing to anonymize or destroy; only files or discussion left on records already anonymized */ }
        else if (schedule.disposition === 'destroy') {
          const ids = (ctx.db.prepare(`SELECT id FROM ${table} WHERE ${due}`).all(...params) as Array<{ id: string }>).map((r) => r.id);
          acted = destroyRecords(ctx, table, ids, holds).records;
        } else if (columns.length) {
          const ids = (ctx.db.prepare(`SELECT id FROM ${table} WHERE ${due}`).all(...params) as Array<{ id: string }>).map((r) => r.id);
          acted = ctx.db.prepare(`UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE ${due}`)
            .run(...columns.map(() => REDACTED), stamp, ...params).changes;
          // What an anonymized entry said before it was moved is in its lineage: that goes too, and the move with it
          // (ADR-0015); so does what an import says about it, and what it said before an import changed it (ADR-0019).
          destroyLineage(ctx, table, ids, holds);
          forgetImportSnapshots(ctx, table, ids);
          silence(ids);
          // A duty's reviewers' words go with its own (ADR-0024): the reason its points were set apart, and every reason
          // in its review history. Who decided, when, and the points stay, as its score does.
          if (table === 'duties') {
            const list = JSON.stringify(ids);
            ctx.db.prepare('UPDATE duties SET points_override_reason = ? WHERE points_override_reason IS NOT NULL AND id IN (SELECT value FROM json_each(?))').run(REDACTED, list);
            ctx.db.prepare('UPDATE duty_reviews SET reason = ? WHERE reason IS NOT NULL AND duty_id IN (SELECT value FROM json_each(?))').run(REDACTED, list);
          }
          // A training's title and provider are gone, so it no longer says what a catalog verified, nor points to the
          // catalog's listing, whose name and provider would show beside them what they said (ADR-0029). Its course code,
          // hours and CEUs stay, as its type does: they count a course, not a Marine.
          if (table === 'trainings') {
            ctx.db.prepare(`UPDATE trainings SET course_entry_id = NULL, course_verified = NULL, course_verified_at = NULL
              WHERE course_entry_id IS NOT NULL AND id IN (SELECT value FROM json_each(?))`).run(JSON.stringify(ids));
          }
          // What a counseling said before each amendment, and why it was amended, go with its words (ADR-0027). Which
          // revision, who amended it, when and which fields stay.
          if (table === 'counselings') {
            ctx.db.prepare('UPDATE counseling_revisions SET content = ?, reason = ? WHERE counseling_id IN (SELECT value FROM json_each(?))').run(REDACTED, REDACTED, JSON.stringify(ids));
          }
        }
        silence(earlier);
        forgetImportedFiles(ctx, fileIds);
        if (fileIds.length) files = ctx.db.prepare('DELETE FROM attachments WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(fileIds)).changes;
      })();
    }

    lines.push({ record_type: schedule.record_type, disposition: schedule.disposition, retain_days: schedule.retain_days, cutoff, eligible, held, acted, ...(files ? { files } : {}), ...(discussions ? { discussions } : {}) });
    ctx.db.prepare(`INSERT INTO disposition_runs (id, actor_id, dry_run, record_type, disposition, eligible, acted, held, detail, at, org_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId(), opts.actorId, opts.dryRun ? 1 : 0, schedule.record_type, schedule.disposition, eligible, acted, held, `cutoff ${cutoff}${schedule.authority ? `; ${schedule.authority}` : ''}${files ? `; ${files} attached file${files === 1 ? '' : 's'} ${opts.dryRun ? 'to remove' : 'removed'}` : ''}${discussions ? `; the discussion on ${discussions} record${discussions === 1 ? '' : 's'} anonymized earlier ${opts.dryRun ? 'to redact' : 'redacted'}` : ''}`, stamp, opts.orgId);
  }

  if (!opts.dryRun && lines.some((l) => l.acted > 0 || l.files || l.discussions)) {
    audit(ctx, { actor_id: opts.actorId, action: 'disposition_run', org_id: opts.orgId, detail: lines.filter((l) => l.acted || l.files || l.discussions).map((l) => `${l.record_type}: ${l.disposition} ${l.acted}${l.files ? `, ${l.files} files` : ''}${l.discussions ? `, ${l.discussions} earlier discussions` : ''}`).join('; ') });
  }
  return { lines, blocked: null };
}

export function dispositionHistory(ctx: AppContext, orgId: string, limit = 100): DispositionRun[] {
  return ctx.db.prepare('SELECT * FROM disposition_runs WHERE org_id = ? ORDER BY at DESC LIMIT ?').all(orgId, limit) as DispositionRun[];
}
