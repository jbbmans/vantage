import type { AppContext } from '../context.ts';
import { newId, now } from '../lib/ids.ts';
import { audit } from './audit.ts';
import { notify } from './notifications.ts';
import { badRequest } from '../lib/errors.ts';
import { createHash } from 'node:crypto';
import { addMember, claimUnit, primaryOrgOf, removeMember, setPrimaryUnit } from './org.ts';
import { notePersonnelChanges, personnelMark, supervisorChain } from './personnelRecords.ts';
import { invalidateUserSessions } from '../auth/sessions.ts';
import { RECORD_TABLE_NAMES } from './records.ts';
import { seatedOrgRole } from '../authz/scope.ts';
import { ORG_ROLES, type OrgRole } from '../../shared/permissions.ts';
import { timeframeProblems } from '../../shared/timeframe.ts';
import type { FieldChange, PersonnelSyncRun, RosterDivergence, RosterStats, SourcedField, SyncPlanSummary } from '../../shared/api/orgs.ts';

export const SOURCED_FIELDS = ['first_name', 'last_name', 'middle_initial', 'rank_id', 'mos', 'eas'] as const satisfies readonly SourcedField[];
// The sync copies the fields in the list onto accounts, so a field the shared type names and the list leaves out fails to compile here.
type _EveryField<Unlisted extends never = Exclude<SourcedField, (typeof SOURCED_FIELDS)[number]>> = Unlisted;
export type { FieldChange, SourcedField };

export interface RosterRow {
  edipi: string;
  last_name: string;
  first_name: string;
  middle_initial: string | null;
  rank_id: string | null;
  mos: string | null;
  eas: string | null;
  unit_code: string | null;
  billet: string | null;
  status: 'active' | 'separated';
}

export const isEdipi = (v: unknown): v is string => typeof v === 'string' && /^\d{10}$/.test(v);

const clean = (v: unknown, max = 120): string | null => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};
const rowHash = (row: RosterRow) =>
  createHash('sha256').update(JSON.stringify([row.edipi, row.last_name, row.first_name, row.middle_initial, row.rank_id, row.mos, row.eas, row.unit_code, row.billet, row.status])).digest('hex').slice(0, 32);

const ALIASES: Record<string, string[]> = {
  edipi: ['edipi', 'dodid', 'dod_id', 'dod id', 'edi_pi', 'person_id'],
  last_name: ['last_name', 'last', 'surname', 'lastname'],
  first_name: ['first_name', 'first', 'given_name', 'firstname'],
  middle_initial: ['middle_initial', 'mi', 'middle'],
  rank_id: ['rank_id', 'rank', 'grade', 'pay_grade', 'paygrade'],
  mos: ['mos', 'pmos', 'primary_mos'],
  eas: ['eas', 'eas_date', 'end_of_active_service'],
  unit_code: ['unit_code', 'unit', 'ruc', 'mcc', 'unit_id'],
  billet: ['billet', 'duty', 'billet_title', 'duty_title'],
  status: ['status', 'duty_status', 'personnel_status'],
};

function headerIndex(headers: string[]): Record<string, number> {
  const norm = headers.map((h) => h.replace(/\uFEFF/g, '').trim().toLowerCase());
  const out: Record<string, number> = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    const i = norm.findIndex((h) => names.includes(h));
    if (i >= 0) out[field] = i;
  }
  return out;
}

/** Split a delimited line, honouring quoted fields. */
function splitLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = ''; let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quoted) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false; }
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * A row that could not be read. What it does say of whose it is stays with it (the EDIPI or, where that is what could
 * not be read, the name), so nobody the extract lists is taken for having left it.
 */
export interface RejectedRow { line: number; reason: string; edipi?: string; name?: string }
/** `unknownStatus`: the extract's own word for someone's status, where it is not one Vantage knows. */
export type ExtractRow = RosterRow & { unknownStatus?: string };
export interface ParseResult { rows: ExtractRow[]; rejected: RejectedRow[] }

export function parseRoster(text: string, maxRows = 200_000): ParseResult {
  const rows: ExtractRow[] = [];
  const rejected: RejectedRow[] = [];
  const body = text.trim(); // trim() also drops the byte-order mark Excel puts at the front of a CSV
  if (!body) throw badRequest('The roster file is empty.');

  const take = (get: (field: string) => unknown, line: number) => {
    const edipi = clean(get('edipi'), 32);
    const last = clean(get('last_name'));
    const first = clean(get('first_name'));
    if (!isEdipi(edipi)) { rejected.push({ line, reason: edipi ? `not a ten-digit EDIPI: ${edipi}` : 'no EDIPI column value', ...(last && first ? { name: rosterName({ last_name: last, first_name: first }) } : {}) }); return; }
    if (!last || !first) { rejected.push({ line, reason: 'missing a name', edipi }); return; }
    const said = clean(get('status'), 20) || 'active';
    const separated = /sep|disch|inactive|loss/i.test(said);
    const row: ExtractRow = {
      edipi,
      last_name: last,
      first_name: first,
      middle_initial: clean(get('middle_initial'), 1),
      rank_id: clean(get('rank_id'), 16),
      mos: clean(get('mos'), 16),
      eas: clean(get('eas'), 10),
      unit_code: clean(get('unit_code'), 40),
      billet: clean(get('billet'), 120),
      status: separated ? 'separated' : 'active',
    };
    if (!separated && !/^a(ct|$)/i.test(said)) row.unknownStatus = said;
    rows.push(row);
  };

  if (body.startsWith('[')) {
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { throw badRequest('That JSON roster could not be read.'); }
    if (!Array.isArray(parsed)) throw badRequest('A JSON roster must be an array of rows.');
    if (parsed.length > maxRows) throw badRequest(`That roster has more than ${maxRows.toLocaleString()} rows.`);
    parsed.forEach((entry, i) => {
      const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      // No prototype, so a key named __proto__ is a column like any other, never a source of every field.
      const lower: Record<string, unknown> = Object.create(null);
      for (const [k, v] of Object.entries(obj)) lower[k.trim().toLowerCase()] = v;
      take((field) => { for (const name of ALIASES[field]) if (Object.hasOwn(lower, name)) return lower[name]; return null; }, i + 1);
    });
    return { rows, rejected };
  }

  const lines = body.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > maxRows + 1) throw badRequest(`That roster has more than ${maxRows.toLocaleString()} rows.`);
  const delimiter = (lines[0].match(/\t/g)?.length || 0) > (lines[0].match(/,/g)?.length || 0) ? '\t' : ',';
  const index = headerIndex(splitLine(lines[0], delimiter));
  if (index.edipi == null) throw badRequest('The roster needs an EDIPI column (EDIPI, DODID, or DoD ID).');
  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitLine(lines[i], delimiter);
    take((field) => (index[field] == null ? null : cells[index[field]]), i + 1);
  }
  return { rows, rejected };
}

export interface SyncPlan {
  /** The organization the extract is for (ADR-0006): its roster, its memberships. */
  orgId: string;
  source: string;
  rowsSeen: number;
  massSeparation?: { count: number; activeBefore: number; share: number };
  rejected: RejectedRow[];
  creates: RosterRow[];
  updates: Array<{ edipi: string; name: string; changes: FieldChange[] }>;
  /** `listed`: on the extract with a separated status, rather than missing from it. */
  separations: Array<{ edipi: string; name: string; hasAccount: boolean; listed: boolean }>;
  conflicts: Array<{ edipi: string; name?: string; reason: string }>;
  unchanged: number;
}

interface RosterDbRow extends RosterRow { row_hash: string }

interface RemovedOrgRole { role: OrgRole; granted_by: string | null; expires_at: string | null }
/**
 * What a separation took, kept on the roster row so a return gives it back: each membership with its roles. The Unit
 * Instance roles it ended ride on the first one (`orgRoles`), so the list keeps the shape earlier versions read and
 * restore from. `led` marks a unit the person led, whose leadership the separation ended with the membership.
 */
type RemovedMemberships = Array<{
  unit_id: string; is_primary: number; billet: string | null; billet_id?: string | null; assignment_start?: string | null; assignment_end?: string | null;
  roles: Array<{ role_id: string; expires_at: string | null }>; frozen_at: string; led?: boolean; orgRoles?: RemovedOrgRole[];
  /** The supervisor and check-in the separation cleared from their personnel record there, on the first one too (ADR-0017). */
  personnel?: { supervisor_id: string | null; checked_in_on: string | null };
}>;

export const MASS_SEPARATION_SHARE = 0.2;

const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
const rosterName = (row: Pick<RosterRow, 'last_name' | 'first_name'>) => `${row.last_name}, ${row.first_name}`;

/** Extracts write a rank their own way (SGT, Sgt, E5, E-5). Each resolves to a rank Vantage knows, or to nothing. */
function rankResolver(ctx: AppContext) {
  const known = new Map<string, string | null>();
  const add = (key: string, id: string) => { const k = squash(key); known.set(k, known.has(k) && known.get(k) !== id ? null : id); };
  for (const r of ctx.db.prepare('SELECT id, abbr, grade FROM ranks').all() as Array<{ id: string; abbr: string; grade: string }>) {
    add(r.id, r.id); add(r.abbr, r.id); add(r.grade, r.id); // E-8 and E-9 are two ranks each, so a bare grade there resolves to nothing
  }
  return (raw: string) => known.get(squash(raw)) ?? null;
}

/** An EAS as YYYY-MM-DD, from that form, YYYYMMDD or MM/DD/YYYY. */
function rosterDate(raw: string): string | null {
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(raw);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!iso && !us) return null;
  const [y, mo, d] = iso ? [iso[1], iso[2], iso[3]] : [us![3], us![1].padStart(2, '0'), us![2].padStart(2, '0')];
  const date = new Date(Date.UTC(+y, +mo - 1, +d));
  return date.getUTCMonth() === +mo - 1 && date.getUTCDate() === +d ? `${y}-${mo}-${d}` : null;
}

/**
 * Whether an organization's extract speaks for this account: it belongs to one of the organization's units, or to no
 * unit at all. An account that belongs only to other organizations is theirs to separate, not this one's, and an account
 * that runs the service (a platform role) and sits in no unit belongs to no organization's feed (ADR-0008).
 */
function speaksFor(ctx: AppContext, orgId: string, edipi: string, activeOnly: boolean): boolean {
  return Boolean(ctx.db.prepare(
    `SELECT 1 FROM users u WHERE u.edipi = ? ${activeOnly ? 'AND u.active = 1' : ''}
       AND (EXISTS (SELECT 1 FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE um.user_id = u.id AND un.org_id = ?)
            OR (NOT EXISTS (SELECT 1 FROM unit_members um WHERE um.user_id = u.id)
                AND NOT EXISTS (SELECT 1 FROM platform_roles pr WHERE pr.user_id = u.id)))`
  ).get(edipi, orgId));
}

/**
 * Whether this organization's extract keeps the person's profile: it holds their primary unit, or they have none
 * (ADR-0009). Someone who serves in two Unit Instances has one name, rank and MOS; two feeds writing them in turn would
 * flip them back and forth, and the instance they serve in secondarily would be rewriting what the other reads.
 */
function keepsProfile(ctx: AppContext, orgId: string, edipi: string): boolean {
  const home = ctx.db.prepare(`SELECT un.org_id FROM users u JOIN unit_members um ON um.user_id = u.id AND um.is_primary = 1 JOIN units un ON un.id = um.unit_id WHERE u.edipi = ? LIMIT 1`)
    .get(edipi) as { org_id: string | null } | undefined;
  return !home || home.org_id === orgId;
}

export function planSync(
  ctx: AppContext,
  orgId: string,
  rows: ExtractRow[],
  source: string,
  rejected: RejectedRow[] = [],
  allowMassSeparation = false,
): SyncPlan {
  const { db } = ctx;
  const existing = new Map<string, RosterDbRow>();
  for (const r of db.prepare('SELECT * FROM personnel_roster WHERE org_id = ?').all(orgId) as RosterDbRow[]) existing.set(r.edipi, r);

  const plan: SyncPlan = { orgId, source, rowsSeen: rows.length, rejected, creates: [], updates: [], separations: [], conflicts: [], unchanged: 0 };
  // The lines that could not be read, by the EDIPI on them and by the name.
  const unreadEdipi = new Map(rejected.flatMap((r) => (r.edipi ? [[r.edipi, r.line] as const] : [])));
  const unreadName = new Map(rejected.flatMap((r) => (r.name ? [[squash(r.name), r.line] as const] : [])));
  // Each status word Vantage does not know, with the first person listed with it and how many are.
  const unknownWords = new Map<string, { first: ExtractRow; rows: number }>();
  const seen = new Set<string>();
  const rank = rankResolver(ctx);
  const hasAccount = (edipi: string) => speaksFor(ctx, orgId, edipi, false);
  const activeAccount = (edipi: string) => speaksFor(ctx, orgId, edipi, true);
  const marked: SyncPlan['separations'] = [];
  // People new to the roster whose EDIPI is already on an active account. The guard counts them as active before
  // this extract, as it does a roster row; those the extract marks separated wait on the guard before being written.
  let firstSeenActive = 0;
  const firstSeen: Array<{ row: RosterRow; sep: SyncPlan['separations'][number] }> = [];

  for (const { unknownStatus, ...raw } of rows) {
    // A value Vantage cannot place is left as it is on the account, and said so, rather than failing the whole sync.
    const row: RosterRow = { ...raw, rank_id: raw.rank_id && rank(raw.rank_id), eas: raw.eas && rosterDate(raw.eas) };
    const held = (reason: string) => plan.conflicts.push({ edipi: raw.edipi, name: rosterName(raw), reason });
    if (raw.rank_id && !row.rank_id) held(`rank “${raw.rank_id}” is not one Vantage knows, so the rank was left as it is`);
    if (raw.eas && !row.eas) held(`EAS “${raw.eas}” is not a date, so it was left as it is`);
    if (seen.has(row.edipi)) { held('the extract lists this EDIPI more than once'); continue; }
    seen.add(row.edipi);
    const prior = existing.get(row.edipi);
    // A status word Vantage does not know neither separates anyone nor brings back someone who was separated.
    if (unknownStatus && prior?.status === 'separated') {
      row.status = 'separated';
      held(`status “${unknownStatus}” is not one Vantage knows, so they stay separated`);
    } else if (unknownStatus) {
      const word = unknownWords.get(squash(unknownStatus));
      if (word) word.rows += 1; else unknownWords.set(squash(unknownStatus), { first: { ...raw, unknownStatus }, rows: 1 });
    }
    if (!prior) {
      if (activeAccount(row.edipi)) {
        firstSeenActive += 1;
        // First on the roster already separated: the account it matches is turned off, as it would be had an earlier
        // extract listed them active.
        if (row.status === 'separated') { firstSeen.push({ row, sep: { edipi: row.edipi, name: rosterName(row), hasAccount: true, listed: true } }); continue; }
      }
      plan.creates.push(row);
      continue;
    }
    // Rows separated before the hash was cleared on separation still carry their last active hash.
    if (prior.row_hash === rowHash(row) && prior.status === row.status) { plan.unchanged += 1; continue; }
    const changes: FieldChange[] = [];
    for (const field of ['last_name', 'first_name', 'middle_initial', 'rank_id', 'mos', 'eas', 'unit_code', 'billet', 'status'] as const) {
      const from = (prior[field] ?? null) as string | null;
      const to = (row[field] ?? null) as string | null;
      if (from !== to) changes.push({ field, from, to });
    }
    if (changes.length) plan.updates.push({ edipi: row.edipi, name: rosterName(row), changes });
    else plan.unchanged += 1;
    // An extract that marks someone separated separates them as surely as leaving them off it does.
    if (prior.status === 'active' && row.status === 'separated') marked.push({ edipi: row.edipi, name: rosterName(row), hasAccount: hasAccount(row.edipi), listed: true });
  }

  for (const { first, rows: n } of unknownWords.values()) {
    plan.conflicts.push({ edipi: first.edipi, name: rosterName(first), reason: `status “${first.unknownStatus}” is not one Vantage knows, so nobody was separated for it${n > 1 ? `; ${n - 1} more ${n === 2 ? 'row says' : 'rows say'} the same` : ''}` });
  }

  const activeBefore = [...existing.values()].filter((r) => r.status === 'active').length + firstSeenActive;
  const missing: SyncPlan['separations'] = [];
  for (const [edipi, prior] of existing) {
    if (seen.has(edipi) || prior.status === 'separated') continue;
    const name = rosterName(prior);
    // On the extract in a line nobody could read is not off it: held for a person to look at, never separated.
    const line = unreadEdipi.get(edipi); const named = unreadName.get(squash(name));
    if (line !== undefined) { plan.conflicts.push({ edipi, name, reason: `line ${line} of the extract could not be read, so nothing about them was changed` }); continue; }
    if (named !== undefined) { plan.conflicts.push({ edipi, name, reason: `line ${named} of the extract has their name beside an EDIPI that could not be read, so nothing about them was changed` }); continue; }
    missing.push({ edipi, name, hasAccount: hasAccount(edipi), listed: false });
  }
  const leaving = [...missing, ...marked, ...firstSeen.map((f) => f.sep)];
  const share = activeBefore ? leaving.length / activeBefore : 0;
  if (leaving.length && share > MASS_SEPARATION_SHARE && !allowMassSeparation) {
    plan.massSeparation = { count: leaving.length, activeBefore, share };
    for (const m of missing) plan.conflicts.push({ edipi: m.edipi, name: m.name, reason: 'missing from the extract, held back pending confirmation' });
    for (const m of marked) {
      plan.conflicts.push({ edipi: m.edipi, name: m.name, reason: 'marked separated in the extract, held back pending confirmation' });
      // Held back means still active on the roster too, so the next extract raises it again.
      const update = plan.updates.find((u) => u.edipi === m.edipi)!;
      update.changes = update.changes.filter((c) => c.field !== 'status');
      if (!update.changes.length) plan.updates.splice(plan.updates.indexOf(update), 1);
    }
    // Not written at all, so the next extract that lists them raises it again.
    for (const f of firstSeen) plan.conflicts.push({ edipi: f.row.edipi, name: f.sep.name, reason: 'new to the roster, marked separated and matching an active account; held back pending confirmation' });
  } else {
    plan.creates.push(...firstSeen.map((f) => f.row));
    plan.separations.push(...leaving);
  }

  for (const dup of db.prepare(`SELECT edipi, COUNT(*) AS n FROM users WHERE edipi IN (SELECT edipi FROM personnel_roster WHERE org_id = ?) GROUP BY edipi HAVING n > 1`).all(orgId) as Array<{ edipi: string; n: number }>) {
    plan.conflicts.push({ edipi: dup.edipi, reason: `${dup.n} accounts claim this EDIPI` });
  }
  return plan;
}

/**
 * The organization roster row that vouches for an EDIPI, for signing in with a card or the organization's provider:
 * the most recently synced active row, if any organization lists them.
 */
export function rosterVouching(ctx: AppContext, edipi: string): (Record<string, string | null> & { org_id: string }) | undefined {
  return ctx.db.prepare(`SELECT r.* FROM personnel_roster r JOIN organizations o ON o.id = r.org_id
                          WHERE r.edipi = ? AND r.status = 'active' AND o.status = 'active' ORDER BY r.synced_at DESC LIMIT 1`).get(edipi) as (Record<string, string | null> & { org_id: string }) | undefined;
}

/** An account provisioned from an organization's roster joins it: the unit its row names, or the organization's top unit. */
export function seatFromRoster(ctx: AppContext, userId: string, row: { org_id: string; unit_code?: string | null }) {
  const unit = (row.unit_code
    ? ctx.db.prepare('SELECT id FROM units WHERE org_id = ? AND active = 1 AND (code = ? COLLATE NOCASE OR short_name = ? COLLATE NOCASE) LIMIT 1').get(row.org_id, row.unit_code, row.unit_code) as { id: string } | undefined
    : undefined) ?? ctx.db.prepare('SELECT root_unit_id AS id FROM organizations WHERE id = ?').get(row.org_id) as { id: string | null } | undefined;
  if (unit?.id) addMember(ctx, userId, unit.id, { primary: true, reason: 'roster' });
  audit(ctx, { actor_id: null, action: 'personnel_provisioned', entity: 'users', entity_id: userId, subject_id: userId, org_id: row.org_id, unit_id: unit?.id ?? null, detail: 'account created from the roster at first sign-in' });
}

/**
 * A separation that would end someone's Unit Instance role is a Lead Unit Manager's to run, and never leaves the Unit
 * Instance without one (ADR-0010). Otherwise it is held back, as a mass separation is, so the next extract raises it again.
 */
export function holdBackRoleHolders(ctx: AppContext, plan: SyncPlan, mayEndRoles: boolean) {
  const rolesOf = (edipi: string) => (ctx.db.prepare('SELECT r.role FROM org_roles r JOIN users u ON u.id = r.user_id WHERE u.edipi = ? AND r.org_id = ?')
    .all(edipi, plan.orgId) as Array<{ role: string }>).map((r) => r.role);
  const leads = (ctx.db.prepare(`SELECT u.edipi FROM org_roles r JOIN users u ON u.id = r.user_id WHERE r.org_id = ? AND r.role = 'owner' AND u.active = 1
                                  AND (r.expires_at IS NULL OR r.expires_at > ?) AND ${seatedOrgRole('r')}`).all(plan.orgId, now()) as Array<{ edipi: string | null }>).map((r) => r.edipi);
  const leaving = new Set(plan.separations.map((s) => s.edipi));
  const lastLeads = leads.every((e) => e !== null && leaving.has(e));
  for (const sep of [...plan.separations]) {
    const roles = rolesOf(sep.edipi);
    if (!roles.length) continue;
    const reason = !mayEndRoles ? 'holds a Unit Instance role, which a separation ends; held back for a Lead Unit Manager to run the extract'
      : roles.includes('owner') && lastLeads ? 'the Unit Instance’s last Lead Unit Manager; held back until another is named' : null;
    if (!reason) continue;
    plan.separations.splice(plan.separations.indexOf(sep), 1);
    plan.conflicts.push({ edipi: sep.edipi, name: sep.name, reason });
    const update = plan.updates.find((u) => u.edipi === sep.edipi);
    if (update) {
      update.changes = update.changes.filter((c) => c.field !== 'status');
      if (!update.changes.length) plan.updates.splice(plan.updates.indexOf(update), 1);
    }
    const created = plan.creates.findIndex((c) => c.edipi === sep.edipi && c.status === 'separated');
    if (created >= 0) plan.creates.splice(created, 1);
  }
  return plan;
}

/** A plan as the console shows it: counts, and the first hundred of each kind of change. */
export function summarizePlan(plan: SyncPlan): SyncPlanSummary {
  return {
    source: plan.source,
    rowsSeen: plan.rowsSeen,
    massSeparation: plan.massSeparation ?? null,
    unchanged: plan.unchanged,
    counts: { creates: plan.creates.length, updates: plan.updates.length, separations: plan.separations.length, conflicts: plan.conflicts.length, rejected: plan.rejected.length },
    creates: plan.creates.slice(0, 100).map((c) => ({ edipi: c.edipi, name: rosterName(c), rank_id: c.rank_id, unit_code: c.unit_code })),
    updates: plan.updates.slice(0, 100),
    separations: plan.separations.slice(0, 100),
    conflicts: plan.conflicts.slice(0, 100),
    rejected: plan.rejected.slice(0, 100).map(({ line, reason }) => ({ line, reason })),
  };
}

export function applySync(ctx: AppContext, plan: SyncPlan, actorId: string | null): { runId: string } {
  // Every personnel fact the extract changes is named as the feed's in the history (ADR-0017); a departure it causes is
  // named as one by removeMember first.
  const mark = personnelMark(ctx);
  const { db } = ctx;
  const at = now();
  const runId = newId();
  // Whose units this extract ended or gave back, for the notices written once all of it is kept.
  const moved: Array<{ userId: string; units: number; how: 'unlisted' | 'separated' | 'back' }> = [];

  db.transaction(() => {
    const upsert = db.prepare(`
      INSERT INTO personnel_roster (org_id, edipi, last_name, first_name, middle_initial, rank_id, mos, eas, unit_code, billet, status, source, row_hash, synced_at, created_at, updated_at)
      VALUES (@org_id, @edipi, @last_name, @first_name, @middle_initial, @rank_id, @mos, @eas, @unit_code, @billet, @status, @source, @row_hash, @at, @at, @at)
      ON CONFLICT(org_id, edipi) DO UPDATE SET
        last_name = excluded.last_name, first_name = excluded.first_name, middle_initial = excluded.middle_initial,
        rank_id = excluded.rank_id, mos = excluded.mos, eas = excluded.eas, unit_code = excluded.unit_code,
        billet = excluded.billet, status = excluded.status, source = excluded.source,
        row_hash = excluded.row_hash, synced_at = excluded.synced_at, updated_at = excluded.updated_at`);

    // What the feed takes away it can give back: memberships it ended, with their billets and roles, restored if a later
    // extract lists the person as active again. Records frozen on the way out are thawed with them.
    const endMemberships = (userId: string, edipi: string): number => {
      const held = db.prepare(`SELECT um.unit_id, um.is_primary, um.billet, um.billet_id, um.assignment_start, um.assignment_end FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE um.user_id = ? AND un.org_id = ?`)
        .all(userId, plan.orgId) as Array<{ unit_id: string; is_primary: number; billet: string | null; billet_id: string | null; assignment_start: string | null; assignment_end: string | null }>;
      if (!held.length) return 0;
      const units = held.map((m) => ({
        ...m,
        roles: (db.prepare('SELECT role_id, expires_at FROM member_roles WHERE user_id = ? AND unit_id = ?').all(userId, m.unit_id) as Array<{ role_id: string; expires_at: string | null }>),
        frozen_at: at,
        ...(db.prepare('SELECT 1 FROM units WHERE id = ? AND owner_user_id = ?').get(m.unit_id, userId) ? { led: true } : {}),
      }));
      // Leaving the last unit ends their Unit Instance roles as any departure does (ADR-0010). They are kept with the
      // memberships, so the restore below gives them back if the separation was the extract's mistake.
      const orgRoles = db.prepare('SELECT role, granted_by, expires_at FROM org_roles WHERE org_id = ? AND user_id = ?').all(plan.orgId, userId) as RemovedOrgRole[];
      // So does their personnel record there (ADR-0017): its supervisor and check-in are kept for the same restore.
      const record = db.prepare('SELECT supervisor_id, checked_in_on FROM personnel_records WHERE org_id = ? AND user_id = ?').get(plan.orgId, userId) as { supervisor_id: string | null; checked_in_on: string | null } | undefined;
      const personnel = record && (record.supervisor_id || record.checked_in_on) ? record : null;
      // Each unit's records are frozen at the moment its removal gives them, which is what the restore thaws by: kept
      // as this run's own time, it matched only when the two fell in the same millisecond.
      const frozenAt = new Map(held.map((m) => [m.unit_id, removeMember(ctx, userId, m.unit_id, actorId, 'roster_separation').frozenAt]));
      const kept: RemovedMemberships = units.map((m, i) => ({ ...m, frozen_at: frozenAt.get(m.unit_id) ?? m.frozen_at, ...(i === 0 ? { ...(orgRoles.length ? { orgRoles } : {}), ...(personnel ? { personnel } : {}) } : {}) }));
      db.prepare('UPDATE personnel_roster SET removed_units = ? WHERE org_id = ? AND edipi = ?').run(JSON.stringify(kept), plan.orgId, edipi);
      return held.length;
    };
    const restoreMemberships = (edipi: string, userId: string) => {
      const row = db.prepare('SELECT removed_units FROM personnel_roster WHERE org_id = ? AND edipi = ?').get(plan.orgId, edipi) as { removed_units: string | null } | undefined;
      if (!row?.removed_units) return;
      let removed: RemovedMemberships = [];
      try { const parsed = JSON.parse(row.removed_units); if (Array.isArray(parsed)) removed = parsed; } catch { /* nothing to restore */ }
      // What a person has decided since the separation stands. A Marine a leader has seated again holds a seat with the
      // billet, dates, primary unit and roles that leader gave: the restore once wrote the old ones over all of them, and
      // gave back roles nobody had given again. So a unit they are in again is left exactly as it is; one they are not in
      // comes back as it was; and with any seat of theirs already in the Unit Instance, neither the primary unit nor a
      // Unit Instance role moves, and a supervisor or check-in named since is kept.
      const heldAgain = new Set((db.prepare('SELECT um.unit_id FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE um.user_id = ? AND un.org_id = ?').all(userId, plan.orgId) as Array<{ unit_id: string }>).map((r) => r.unit_id));
      const seatedAgain = heldAgain.size > 0;
      let restored = 0; let left = 0;
      for (const m of removed) {
        if (!db.prepare('SELECT 1 FROM units WHERE id = ? AND org_id = ? AND active = 1').get(m.unit_id, plan.orgId)) continue;
        if (heldAgain.has(m.unit_id)) {
          left += 1;
          // Their own records there, frozen as they left, are theirs to edit again: nobody decides that by seating them.
          for (const table of RECORD_TABLE_NAMES) db.prepare(`UPDATE ${table} SET frozen_at = NULL, updated_at = ? WHERE user_id = ? AND unit_id = ? AND frozen_at = ?`).run(at, userId, m.unit_id, m.frozen_at);
          continue;
        }
        restored += 1;
        addMember(ctx, userId, m.unit_id, { primary: Boolean(m.is_primary) && !seatedAgain, billet: m.billet, reason: 'roster_restored' });
        // The billet from the list, while the unit still staffs it, and the assignment dates come back with the membership.
        const billetId = m.billet_id && db.prepare('SELECT 1 FROM unit_billets WHERE id = ? AND org_id = ? AND active = 1 AND (unit_id IS NULL OR unit_id = ?)').get(m.billet_id, plan.orgId, m.unit_id) ? m.billet_id : null;
        // Dates kept out of order before 026 are not given back, which the database would refuse for the whole extract
        // (ADR-0018): the membership returns undated, for a leader to date.
        const dated = timeframeProblems('unit_members', m) ? { assignment_start: null, assignment_end: null } : m;
        if (billetId || dated.assignment_start || dated.assignment_end) {
          db.prepare('UPDATE unit_members SET billet_id = ?, assignment_start = ?, assignment_end = ? WHERE user_id = ? AND unit_id = ?').run(billetId, dated.assignment_start ?? null, dated.assignment_end ?? null, userId, m.unit_id);
        }
        // The primary unit this organization's own extract moved away goes back with the rest, even when it went to another
        // Unit Instance meanwhile: giving back what the same feed took is not taking from another instance (ADR-0008).
        if (m.is_primary && !seatedAgain) setPrimaryUnit(ctx, userId, m.unit_id);
        // The leadership the separation ended comes back while nobody has been named in their place. Otherwise the Unit
        // Leader role stays with whoever leads it now: it goes only with leading the unit.
        const unled = db.prepare('SELECT 1 FROM units WHERE id = ? AND owner_user_id IS NULL').get(m.unit_id);
        if (m.led && unled) {
          claimUnit(ctx, m.unit_id, userId, 'roster_restored');
          audit(ctx, { actor_id: actorId, action: 'unit_leader_set', entity: 'unit', entity_id: m.unit_id, unit_id: m.unit_id, org_id: plan.orgId, subject_id: userId, detail: `unled -> ${userId}; ${plan.source}: back on the roster` });
        }
        const leads = Boolean(db.prepare('SELECT 1 FROM units WHERE id = ? AND owner_user_id = ?').get(m.unit_id, userId));
        // A role that ran out while they were away stays ended. Given back, it conferred nothing and the next sweep told
        // them that it had ended that day.
        for (const r of m.roles) {
          if (r.expires_at && r.expires_at <= at) continue;
          db.prepare("INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at, expires_at) SELECT ?, id, unit_id, NULL, ?, ? FROM roles WHERE id = ? AND unit_id = ? AND (key IS NOT 'unit-leader' OR ?)").run(userId, at, r.expires_at, r.role_id, m.unit_id, leads ? 1 : 0);
        }
        for (const table of RECORD_TABLE_NAMES) db.prepare(`UPDATE ${table} SET frozen_at = NULL, updated_at = ? WHERE user_id = ? AND unit_id = ? AND frozen_at = ?`).run(at, userId, m.unit_id, m.frozen_at);
      }
      // Back in a unit of the Unit Instance, the roles the separation ended come back with them, unless one has run out,
      // or a leader seated them first: a Unit Instance role is then that Unit Instance's to give again.
      if (db.prepare('SELECT 1 FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE um.user_id = ? AND un.org_id = ? LIMIT 1').get(userId, plan.orgId)) {
        for (const r of seatedAgain ? [] : removed.flatMap((m) => m.orgRoles ?? [])) {
          if (r.expires_at && r.expires_at <= at) continue;
          const back = db.prepare('INSERT OR IGNORE INTO org_roles (org_id, user_id, role, granted_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(plan.orgId, userId, r.role, r.granted_by, r.expires_at, at).changes;
          if (back) audit(ctx, { actor_id: actorId, action: 'org_role_restored', entity: 'organization', entity_id: plan.orgId, org_id: plan.orgId, subject_id: userId, detail: `${r.role} (${ORG_ROLES[r.role]?.label ?? r.role}): ${plan.source}: back on the roster` });
        }
        // And their supervisor and check-in there, the supervisor while they still serve in the Unit Instance. Nobody can
        // have named the returning Marine as a supervisor while they were away, so this makes no loop.
        const personnel = removed.find((m) => m.personnel)?.personnel;
        if (personnel) {
          const now_ = db.prepare('SELECT supervisor_id, checked_in_on FROM personnel_records WHERE org_id = ? AND user_id = ?').get(plan.orgId, userId) as { supervisor_id: string | null; checked_in_on: string | null } | undefined;
          const was = personnel.supervisor_id && db.prepare('SELECT 1 FROM unit_members um JOIN units un ON un.id = um.unit_id JOIN users u ON u.id = um.user_id WHERE um.user_id = ? AND un.org_id = ? AND u.active = 1 LIMIT 1').get(personnel.supervisor_id, plan.orgId) ? personnel.supervisor_id : null;
          // One named since the separation stands; the one kept from before fills only what is still empty. The
          // supervisor kept is never the Marine's own subordinate by now: supervisorChain is asked again.
          const supervisorId = now_?.supervisor_id ?? (was && !supervisorChain(ctx, plan.orgId, was, Infinity).includes(userId) ? was : null);
          const checkedIn = now_?.checked_in_on ?? personnel.checked_in_on;
          if (supervisorId !== (now_?.supervisor_id ?? null) || checkedIn !== (now_?.checked_in_on ?? null)) {
            db.prepare(`INSERT INTO personnel_records (org_id, user_id, supervisor_id, checked_in_on, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(org_id, user_id) DO UPDATE SET supervisor_id = excluded.supervisor_id, checked_in_on = excluded.checked_in_on, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
              .run(plan.orgId, userId, supervisorId, checkedIn, at, actorId);
          }
        }
      }
      db.prepare('UPDATE personnel_roster SET removed_units = NULL WHERE org_id = ? AND edipi = ?').run(plan.orgId, edipi);
      audit(ctx, { actor_id: actorId, action: 'personnel_restored', entity: 'personnel_roster', entity_id: edipi, subject_id: userId, org_id: plan.orgId, detail: `${plan.source}: back on the roster; ${restored} membership${restored === 1 ? '' : 's'} restored${left ? `; ${left} held again and left as set` : ''}` });
      if (restored) moved.push({ userId, units: restored, how: 'back' });
    };

    const write = (row: RosterRow) => upsert.run({ ...row, org_id: plan.orgId, source: plan.source, row_hash: rowHash(row), at });

    // Back on the extract as active. Undo a deactivation the roster made, and only that: if an operator
    // deactivated the account since (or before), that decision stands.
    const reactivate = (edipi: string) => {
      const account = db.prepare('SELECT id, active FROM users WHERE edipi = ?').get(edipi) as { id: string; active: number } | undefined;
      if (!account) return;
      restoreMemberships(edipi, account.id);
      if (account.active) return;
      const last = db.prepare(`SELECT action, detail, org_id FROM audit_log WHERE subject_id = ? AND action IN ('personnel_separated', 'deactivate_member', 'reactivate_member', 'deactivate_account', 'reactivate_account')
                                ORDER BY seq DESC LIMIT 1`).get(account.id) as { action: string; detail: string | null; org_id: string | null } | undefined;
      // Only this organization's own separation is this organization's to undo.
      if (last?.action !== 'personnel_separated' || !last.detail?.endsWith('; account deactivated') || (last.org_id && last.org_id !== plan.orgId)) return;
      db.prepare('UPDATE users SET active = 1, updated_at = ? WHERE id = ?').run(at, account.id);
      audit(ctx, {
        actor_id: actorId, action: 'personnel_reactivated', entity: 'personnel_roster', entity_id: edipi, org_id: plan.orgId,
        subject_id: account.id, detail: `${plan.source}: back on the roster as active; account reactivated`,
      });
    };
    for (const row of plan.creates) write(row);

    const byEdipi = new Map<string, RosterRow>();
    for (const row of [...plan.creates]) byEdipi.set(row.edipi, row);

    for (const update of plan.updates) {
      const merged = Object.fromEntries(update.changes.map((c) => [c.field, c.to]));
      const prior = db.prepare('SELECT * FROM personnel_roster WHERE org_id = ? AND edipi = ?').get(plan.orgId, update.edipi) as RosterDbRow;
      const row: RosterRow = { ...prior, ...merged } as RosterRow;
      write(row);
      byEdipi.set(update.edipi, row);
      audit(ctx, {
        actor_id: actorId, action: 'personnel_sync_update', entity: 'personnel_roster', entity_id: update.edipi, org_id: plan.orgId,
        detail: `${plan.source}: ${update.changes.map((c) => `${c.field} ${c.from ?? '(none)'} → ${c.to ?? '(none)'}`).join('; ')}`,
      });
      if (update.changes.some((c) => c.field === 'status' && c.from === 'separated' && c.to === 'active')) reactivate(update.edipi);
    }

    const applyToAccount = (row: RosterRow) => {
      if (!speaksFor(ctx, plan.orgId, row.edipi, false) || !keepsProfile(ctx, plan.orgId, row.edipi)) return;
      const account = db.prepare('SELECT * FROM users WHERE edipi = ?').get(row.edipi) as Record<string, unknown> | undefined;
      if (!account) return;
      const changes: FieldChange[] = [];
      for (const field of SOURCED_FIELDS) {
        const to = (row[field] ?? null) as string | null;
        const from = (account[field] ?? null) as string | null;
        if (to !== null && from !== to) changes.push({ field, from, to });
      }
      if (!changes.length) return;
      const sets = changes.map((c) => `${c.field} = ?`).join(', ');
      db.prepare(`UPDATE users SET ${sets}, identity_source = 'roster', identity_synced_at = ?, updated_at = ? WHERE id = ?`)
        .run(...changes.map((c) => c.to), at, at, account.id as string);
      audit(ctx, {
        actor_id: actorId, action: 'personnel_profile_updated', entity: 'users', entity_id: account.id as string,
        subject_id: account.id as string, org_id: plan.orgId,
        detail: `${plan.source}: ${changes.map((c) => `${c.field} ${c.from ?? '(none)'} → ${c.to ?? '(none)'}`).join('; ')}`,
      });
    };
    for (const row of byEdipi.values()) applyToAccount(row);

    for (const sep of plan.separations) {
      // A listed row was written with its separated status above. A missing one keeps no hash, so the next
      // extract that lists them reads as a change (a return), not as unchanged.
      if (!sep.listed) db.prepare("UPDATE personnel_roster SET status = 'separated', row_hash = '', synced_at = ?, updated_at = ? WHERE org_id = ? AND edipi = ?").run(at, at, plan.orgId, sep.edipi);
      const account = db.prepare('SELECT id FROM users WHERE edipi = ?').get(sep.edipi) as { id: string } | undefined;
      // Leaving this organization ends the memberships in it, kept so a return can restore them. The account itself is
      // turned off only when the person belongs to no other organization (ADR-0006).
      const left = account ? endMemberships(account.id, sep.edipi) : 0;
      // Nor is an account that runs the service turned off by one organization's extract.
      const elsewhere = account ? Boolean(db.prepare('SELECT 1 FROM unit_members WHERE user_id = ? UNION ALL SELECT 1 FROM platform_roles WHERE user_id = ? LIMIT 1').get(account.id, account.id)) : false;
      const deactivated = account && !elsewhere ? db.prepare('UPDATE users SET active = 0, updated_at = ? WHERE id = ? AND active = 1').run(at, account.id).changes > 0 : false;
      if (deactivated) invalidateUserSessions(ctx, account!.id);
      audit(ctx, {
        actor_id: actorId, action: 'personnel_separated', entity: 'personnel_roster', entity_id: sep.edipi, org_id: plan.orgId,
        subject_id: account?.id ?? null, detail: `${plan.source}: ${sep.listed ? 'marked separated in the extract' : 'no longer on the roster'}${left ? `; left ${left} unit${left === 1 ? '' : 's'}` : ''}${deactivated ? '; account deactivated' : ''}`,
      });
      if (account && left) moved.push({ userId: account.id, units: left, how: sep.listed ? 'separated' : 'unlisted' });
    }

    db.prepare(`INSERT INTO personnel_sync_runs (id, org_id, source, actor_id, dry_run, rows_seen, created, updated, separated, conflicts, detail, at)
                VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`)
      .run(runId, plan.orgId, plan.source, actorId, plan.rowsSeen, plan.creates.length, plan.updates.length, plan.separations.length, plan.conflicts.length,
           JSON.stringify({ unchanged: plan.unchanged, rejected: plan.rejected.length }), at);
    notePersonnelChanges(ctx, mark, { actorId, source: 'feed', reason: `${plan.source} personnel feed` });
  })();

  audit(ctx, { actor_id: actorId, action: 'personnel_sync', org_id: plan.orgId, detail: `${plan.source}: +${plan.creates.length} ~${plan.updates.length} -${plan.separations.length}` });
  tellOfMemberships(ctx, plan.orgId, actorId, moved);
  return { runId };
}

/**
 * Tells each person whose units an extract ended or gave back, as leaving and joining a unit are told (shared/
 * notifications.ts): which extract, and whom to ask. Someone the extract left with no unit anywhere has an account that is
 * turned off and is told nothing they cannot read (notify), and nobody is told of an extract they applied themselves.
 */
function tellOfMemberships(ctx: AppContext, orgId: string, actorId: string | null, moved: Array<{ userId: string; units: number; how: 'unlisted' | 'separated' | 'back' }>): void {
  if (!moved.length) return;
  const orgName = (ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgId) as { name: string } | undefined)?.name ?? 'a Unit Instance';
  const actor = actorId ? ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(actorId) as { first_name: string; last_name: string } | undefined : undefined;
  const by = actor ? `${actor.first_name} ${actor.last_name}` : null;
  const extract = (does: string) => (by ? `${by} applied a roster extract that ${does}` : `A roster extract applied to ${orgName} ${does}`);
  for (const m of moved) {
    const units = m.units === 1 ? 'your unit' : `your ${m.units} units`;
    if (m.how === 'back') {
      notify(ctx, m.userId, { kind: 'unit', title: `Back in ${orgName}`, message: `${extract('lists you again')}, so you are back in ${units} in ${orgName}.`, actionUrl: '/', actorId, orgId });
      continue;
    }
    notify(ctx, m.userId, {
      kind: 'unit', title: `Removed from ${orgName}`,
      message: `${extract(m.how === 'separated' ? 'marks you as separated' : 'does not list you')}, so you left ${units} in ${orgName}. Your account stays yours. If you did not expect this, ask ${by ?? `a Unit Manager of ${orgName}`} why.`,
      actionUrl: '/team', actorId, orgId,
    });
  }
}

/** Accounts and roster entries that do not line up, for one organization: none of it is resolved automatically. */
export function divergence(ctx: AppContext, orgId: string): RosterDivergence {
  const { db } = ctx;
  const members = `SELECT um.user_id FROM unit_members um JOIN units un ON un.id = um.unit_id WHERE un.org_id = ?`;
  // Each list and its count read the same rows: a list carries the first five hundred, by name.
  const gap = <T>(columns: string, rows: string, ...params: string[]) => ({
    rows: db.prepare(`SELECT ${columns} ${rows} ORDER BY last_name LIMIT 500`).all(...params) as T,
    count: (db.prepare(`SELECT COUNT(*) AS n ${rows}`).get(...params) as { n: number }).n,
  });
  const noRoster = gap<RosterDivergence['accountsWithoutRoster']>('u.id, u.username, u.edipi, u.first_name, u.last_name', `FROM users u
    WHERE u.id IN (${members}) AND u.edipi IS NOT NULL AND NOT EXISTS (SELECT 1 FROM personnel_roster r WHERE r.org_id = ? AND r.edipi = u.edipi)`, orgId, orgId);
  const noEdipi = gap<RosterDivergence['accountsWithoutEdipi']>('id, username, first_name, last_name', `FROM users
    WHERE id IN (${members}) AND edipi IS NULL AND active = 1`, orgId);
  const noAccount = gap<RosterDivergence['rosterWithoutAccount']>('r.edipi, r.last_name, r.first_name, r.rank_id, r.unit_code', `FROM personnel_roster r
    WHERE r.org_id = ? AND r.status = 'active' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.edipi = r.edipi)`, orgId);
  return {
    accountsWithoutRoster: noRoster.rows, accountsWithoutEdipi: noEdipi.rows, rosterWithoutAccount: noAccount.rows,
    counts: { accountsWithoutRoster: noRoster.count, accountsWithoutEdipi: noEdipi.count, rosterWithoutAccount: noAccount.count },
  };
}

export function rosterStats(ctx: AppContext, orgId: string): Omit<RosterStats, 'sourcedFields'> {
  const { db } = ctx;
  const counts = db.prepare('SELECT status, COUNT(*) AS n FROM personnel_roster WHERE org_id = ? GROUP BY status').all(orgId) as Array<{ status: string; n: number }>;
  const last = db.prepare('SELECT * FROM personnel_sync_runs WHERE org_id = ? ORDER BY at DESC LIMIT 1').get(orgId) as PersonnelSyncRun | undefined;
  return {
    active: counts.find((c) => c.status === 'active')?.n || 0,
    separated: counts.find((c) => c.status === 'separated')?.n || 0,
    linkedAccounts: (db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.identity_source = 'roster' AND EXISTS (SELECT 1 FROM personnel_roster r WHERE r.org_id = ? AND r.edipi = u.edipi)`).get(orgId) as { n: number }).n,
    lastSync: last || null,
  };
}

export function sourcedFieldsFor(ctx: AppContext, userId: string): SourcedField[] {
  const row = ctx.db.prepare('SELECT identity_source, edipi FROM users WHERE id = ?').get(userId) as { identity_source?: string; edipi?: string | null } | undefined;
  if (!row || row.identity_source !== 'roster' || !row.edipi) return [];
  // The feed of the Unit Instance that holds their primary unit, the only one that writes their profile (ADR-0009); for
  // someone in no unit, whichever organization's feed spoke for them last.
  const home = primaryOrgOf(ctx, userId)?.orgId;
  const roster = (home
    ? ctx.db.prepare('SELECT * FROM personnel_roster WHERE edipi = ? AND org_id = ?').get(row.edipi, home)
    : ctx.db.prepare('SELECT * FROM personnel_roster WHERE edipi = ? ORDER BY synced_at DESC LIMIT 1').get(row.edipi)) as Record<string, unknown> | undefined;
  if (!roster) return [];
  return SOURCED_FIELDS.filter((f) => roster[f] != null && roster[f] !== '');
}
