import { randomInt } from 'node:crypto';
import type { AppContext, SessionUser } from '../context.ts';
import { readWorkbook, readDelimited, sniffDelimiter, WorkbookError, ZipError } from '../lib/workbook.ts';
import { badRequest, conflict } from '../lib/errors.ts';
import { hashPasswords } from '../lib/crypto.ts';
import { newId, now, slug } from '../lib/ids.ts';
import { passwordProblem } from '../../shared/password.ts';
import { ROLE_TEMPLATE } from '../../shared/permissions.ts';
import { addMember, mayCarryRole, seedRoles } from './org.ts';
import { audit } from './audit.ts';
import { isPlainEmail } from '../../shared/emailAddress.ts';
import type { AccountImport, AccountPlan, PlannedAccount } from '../../shared/api/orgs.ts';

import { isFireTeamLeaderBillet } from '../../shared/teamConsole.ts';

export const MAX_ACCOUNT_ROWS = 500;
/** How far down a workbook's sheet the roster is read. The limit is on people; blank and title rows only take room. */
const MAX_SHEET_ROWS = 5_000;

type Field = 'rank' | 'first_name' | 'last_name' | 'command' | 'team' | 'username' | 'email' | 'password' | 'role' | 'billet';

const HEADERS: Record<Field, string[]> = {
  rank: ['rank', 'grade', 'payGrade'],
  first_name: ['firstName', 'first', 'givenName'],
  last_name: ['lastName', 'last', 'surname', 'familyName'],
  command: ['l2Command', 'command', 'parentUnit', 'organization', 'l2'],
  team: ['fireTeam', 'team', 'unit', 'section', 'subUnit', 'shop', 'l3'],
  username: ['username', 'userName', 'login', 'user'],
  email: ['email', 'emailAddress', 'mail'],
  password: ['temporaryPassword', 'tempPassword', 'initialPassword', 'password'],
  role: ['role', 'vantageRole'],
  billet: ['billet', 'position', 'jobTitle', 'title'],
};

const key = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export interface RosterRow { line: number; values: Record<Field, string> }

export function readRoster(buffer: Buffer, filename: string): RosterRow[] {
  let matrix: string[][];
  let leftOut = false;
  const isWorkbook = /\.xlsx$/i.test(filename) || buffer.subarray(0, 2).toString('latin1') === 'PK';
  try {
    if (isWorkbook) {
      const sheet = readWorkbook(buffer, { maxRows: MAX_SHEET_ROWS }).sheets.find((s) => s.rows.some((r) => r.some((c) => key(c) === 'username')));
      if (!sheet) throw badRequest('No sheet in this workbook has a Username column.');
      matrix = sheet.rows;
      leftOut = sheet.valuesLeftOut;
    } else {
      const text = buffer.toString('utf8');
      matrix = readDelimited(text, sniffDelimiter(text));
    }
  } catch (error) {
    if (error instanceof WorkbookError || error instanceof ZipError) throw badRequest(error.message);
    throw error;
  }

  const headerAt = matrix.findIndex((r) => r.some((c) => key(c) === 'username'));
  if (headerAt < 0) throw badRequest('The roster needs a header row with at least Username, First Name and Last Name.');
  const header = matrix[headerAt].map(key);
  const column = {} as Record<Field, number>;
  for (const field of Object.keys(HEADERS) as Field[]) column[field] = header.findIndex((h) => HEADERS[field].some((name) => key(name) === h));
  for (const field of ['username', 'first_name', 'last_name'] as const) {
    if (column[field] < 0) throw badRequest(`The roster has no ${field.replace('_', ' ')} column.`);
  }

  const rows: RosterRow[] = [];
  for (let i = headerAt + 1; i < matrix.length; i += 1) {
    const cells = matrix[i];
    if (!cells.some((c) => String(c || '').trim())) continue;
    const values = {} as Record<Field, string>;
    for (const field of Object.keys(HEADERS) as Field[]) values[field] = column[field] < 0 ? '' : String(cells[column[field]] ?? '').trim();
    rows.push({ line: i + 1, values });
  }
  if (rows.length > MAX_ACCOUNT_ROWS) throw badRequest(`Import at most ${MAX_ACCOUNT_ROWS} accounts at a time.`);
  // Somebody the import never reached would get no account and no mention, so the whole file waits.
  if (leftOut) throw badRequest(`The import reads the first ${MAX_SHEET_ROWS.toLocaleString('en-US')} rows of a sheet, and this one goes on past them. Remove the empty rows and anything that is not part of the roster, then import it again.`);
  if (!rows.length) throw badRequest('The roster has a header but no people under it.');
  return rows;
}

interface UnitRef { name: string; parent: string | null; id: string | null }

export type { AccountPlan, PlannedAccount };

const USERNAME = /^[a-z0-9._-]{3,40}$/;

/**
 * A unit of the organization by name. A command is a unit directly under the organization's top unit (or the top unit
 * itself); a team is a unit under that command. Units of other organizations are never matched.
 */
function findUnit(ctx: AppContext, orgId: string, rootId: string, name: string, parentId: string | null): string | null {
  const wanted = key(name);
  const candidates = ctx.db.prepare(`SELECT id, name, short_name, code FROM units WHERE active = 1 AND org_id = ? AND ${parentId ? 'parent_id = ?' : '(parent_id = ? OR id = ?)'}`)
    .all(orgId, ...(parentId ? [parentId] : [rootId, rootId])) as Array<{ id: string; name: string; short_name: string | null; code: string }>;
  return candidates.find((u) => [u.name, u.short_name, u.code].some((v) => v && key(v) === wanted))?.id ?? null;
}

const rootOf = (ctx: AppContext, orgId: string) => {
  const org = ctx.db.prepare("SELECT root_unit_id FROM organizations WHERE id = ? AND status = 'active'").get(orgId) as { root_unit_id: string | null } | undefined;
  if (!org?.root_unit_id) throw badRequest('That Unit Instance has no top unit to import into.');
  return org.root_unit_id;
};

function roleFor(name: string): { key: string; label: string } | null {
  const wanted = key(name || 'Marine');
  const role = ROLE_TEMPLATE.find((r) => key(r.name) === wanted || key(r.key) === wanted);
  return role ? { key: role.key, label: role.name } : null;
}

function rankFor(ctx: AppContext, value: string): string | null {
  if (!value) return null;
  const wanted = key(value);
  const rows = ctx.db.prepare('SELECT id, abbr, name, grade FROM ranks').all() as Array<{ id: string; abbr: string; name: string; grade: string }>;
  return rows.find((r) => [r.id, r.abbr, r.name, r.grade].some((v) => key(v) === wanted))?.id ?? null;
}

/** A unit's own copy of one of the standard roles, unless the unit has deleted it. */
const unitRole = (ctx: AppContext, unitId: string, roleKey: string) =>
  ctx.db.prepare('SELECT id, name, permissions FROM roles WHERE id = ?').get(`${unitId}:${roleKey}`.slice(0, 120)) as { id: string; name: string; permissions: number } | undefined;

export function planAccounts(ctx: AppContext, orgId: string, rows: RosterRow[]): AccountPlan {
  const rootId = rootOf(ctx, orgId);
  const seenUsers = new Set<string>();
  const seenEmails = new Set<string>();
  const units = new Map<string, UnitRef & { exists: boolean }>();
  const accounts: PlannedAccount[] = [];

  const unitKey = (name: string, parent: string | null) => `${parent ? key(parent) : ''}/${key(name)}`;
  const noteUnit = (name: string, parent: string | null) => {
    const k = unitKey(name, parent);
    if (units.has(k)) return;
    const parentId = parent ? units.get(unitKey(parent, null))?.id ?? null : null;
    const id = parent && !parentId ? null : findUnit(ctx, orgId, rootId, name, parentId);
    units.set(k, { name, parent, id, exists: Boolean(id) });
  };

  for (const { line, values: v } of rows) {
    const problems: string[] = [];
    const warnings: string[] = [];
    const username = v.username.toLowerCase();
    if (!USERNAME.test(username)) problems.push('Usernames are 3 to 40 letters, numbers, dots, dashes or underscores.');
    else if (seenUsers.has(username)) problems.push('This username appears earlier in the roster.');
    seenUsers.add(username);
    if (!v.first_name || !v.last_name) problems.push('First and last name are both required.');

    // An account that exists is left as it is, so its row is told nothing about how an account would be made.
    const exists = USERNAME.test(username) && Boolean(ctx.db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username));

    let email: string | null = v.email && !exists ? v.email.toLowerCase() : null;
    if (email && !isPlainEmail(email)) { warnings.push('The email address is not valid, so the account is created without one.'); email = null; }
    if (email && (seenEmails.has(email) || ctx.db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(email))) {
      warnings.push('That email already belongs to another account, so this one is created without it.');
      email = null;
    }

    const rankId = rankFor(ctx, v.rank);
    if (v.rank && !rankId && !exists) warnings.push(`“${v.rank}” is not a rank Vantage knows, so none is set.`);

    const inferredLeader = !v.role && Boolean(v.team) && isFireTeamLeaderBillet(v.billet);
    const role = roleFor(inferredLeader ? 'Fire Team Leader' : v.role);
    if (inferredLeader && !exists) warnings.push('Fire Team Leader role proposed from billet; the approved import grants it only in the named team, subject to normal authorization checks.');
    if (isFireTeamLeaderBillet(v.billet) && (!v.team || !role || !['fire-team-leader', 'snco', 'sncoic'].includes(role.key))) warnings.push('Fire Team Leader billet requires a named team and a matching leadership role before team console access is available.');
    if (!role) problems.push(`“${v.role}” is not a role. Use one of: ${ROLE_TEMPLATE.filter((r) => !r.owner).map((r) => r.name).join(', ')}.`);
    else if (role.key === 'unit-leader') problems.push('Unit Leader goes with ownership of the unit and cannot be imported.');

    if (v.password) {
      const weak = passwordProblem(v.password);
      if (weak) problems.push(`Temporary password: ${weak}`);
    }

    const command = v.command || null;
    const team = v.team || null;
    const status = problems.length ? 'error' : exists ? 'exists' : 'create';
    // Only a row that makes an account takes its email address and makes the units it names.
    if (status === 'create' && email) seenEmails.add(email);
    if (status === 'create' && command) noteUnit(command, null);
    if (status === 'create' && team) noteUnit(team, command);
    if (!command && !team && !exists) warnings.push('No unit is named, so the account joins the Unit Instance’s top unit.');
    // A unit keeps the roles it has: one deleted since is not put back, so the row says the account goes without it. A
    // unit this import makes has them all.
    const unitId = team ? units.get(unitKey(team, command))?.id : command ? units.get(unitKey(command, null))?.id : rootId;
    if (status === 'create' && role && role.key !== 'marine' && unitId && !unitRole(ctx, unitId, role.key)) {
      warnings.push(`${team || command || 'The Unit Instance’s top unit'} has no ${role.label} role, so the account is created without it.`);
    }

    accounts.push({
      line, username, name: `${v.last_name}, ${v.first_name}`.trim(), rank_id: rankId, email, command, team,
      role: role?.label || v.role, billet: v.billet || null,
      status,
      problems, warnings: status === 'exists' ? [...warnings, 'An account with this username already exists; it is left as it is. Review its team, billet and role separately.'] : warnings,
      generated_password: !v.password,
    });
  }

  const unitList = [...units.values()].map((u) => ({ name: u.name, parent: u.parent, exists: u.exists }));
  return {
    accounts,
    units: unitList,
    counts: {
      create: accounts.filter((a) => a.status === 'create').length,
      exists: accounts.filter((a) => a.status === 'exists').length,
      error: accounts.filter((a) => a.status === 'error').length,
      new_units: unitList.filter((u) => !u.exists).length,
    },
  };
}

export const PASSPHRASE_WORDS: readonly string[] = ['anchor', 'basalt', 'cedar', 'delta', 'ember', 'falcon', 'granite', 'harbor', 'island', 'juniper', 'kestrel', 'lantern', 'meadow', 'north', 'orchard', 'prairie', 'quartz', 'ridge', 'summit', 'timber', 'valley', 'willow'];

/**
 * A temporary passphrase: three words and four digits. Each is drawn uniformly: `draw(n)` returns a whole number from 0
 * up to but not including n, and the default, crypto.randomInt, rejects the leftover values that taking a random byte
 * modulo n would fold onto the first few choices (register: codeql-biased-random-passphrase).
 */
export const passphrase = (draw: (n: number) => number = randomInt): string => {
  const pick = () => PASSPHRASE_WORDS[draw(PASSPHRASE_WORDS.length)];
  return `${pick()}-${pick()}-${pick()}-${1000 + draw(9000)}`;
};

/**
 * Creates every account the plan marks for creation in the organization, the units they name (under its top unit,
 * governed from above), their rank, role and billet. Everyone signs in with a temporary password and must set their
 * own. Rows with a problem are skipped; nothing is written unless the whole batch succeeds. A role that reads records
 * is held back (`withheld`) unless the importer could give it through the chain of command: these are accounts the
 * importer created, and none of them has signed in as its own yet (ADR-0013).
 */
export async function applyAccounts(ctx: AppContext, importer: SessionUser, orgId: string, rows: RosterRow[], ip?: string, opts: {
  /**
   * Asked once the passwords are hashed, which takes a while for a long roster (ADR-0035): the importer as they stand
   * now, or an error that stops the import with nothing written.
   */
  stillAllowed?: () => SessionUser;
  /** Writes the import's own audit entry, kept with the accounts it made or neither is. */
  recorded?: (result: AccountImport) => void;
} = {}): Promise<AccountImport> {
  const byLine = new Map(rows.map((r) => [r.line, r.values]));
  const passwords = new Map<number, { username: string; password: string; given: boolean }>();
  for (const a of planAccounts(ctx, orgId, rows).accounts) {
    if (a.status !== 'create') continue;
    const given = byLine.get(a.line)!.password;
    passwords.set(a.line, { username: a.username, password: given || passphrase(), given: Boolean(given) });
  }
  // Off the event loop, two at a time: a roster of 500 takes about half a minute to hash, and nobody else waits it out.
  const hashed = await hashPasswords([...passwords.values()].map((p) => p.password));
  const hashes = new Map([...passwords.keys()].map((line, i) => [line, hashed[i]]));

  // Everything from here is decided as things stand once the hashes are ready, and written without another wait.
  const actor = opts.stillAllowed ? opts.stillAllowed() : importer;
  const rootId = rootOf(ctx, orgId);
  const plan = planAccounts(ctx, orgId, rows);
  // A row that would now be created was not hashed (an account named in it was removed meanwhile): import again.
  if (plan.accounts.some((a) => a.status === 'create' && !hashes.has(a.line))) {
    throw conflict('The accounts in this Unit Instance changed while the import ran. Import the file again.', 'import_changed');
  }
  const creating = new Set(plan.accounts.filter((a) => a.status === 'create').map((a) => a.line));
  const generated = [...passwords].filter(([line, p]) => creating.has(line) && !p.given).map(([, p]) => ({ username: p.username, password: p.password }));
  const unitIds = new Map<string, string>();

  const ensureUnit = (name: string, parentId: string | null): string => {
    const cacheKey = `${parentId || ''}/${key(name)}`;
    const cached = unitIds.get(cacheKey);
    if (cached) return cached;
    let id = findUnit(ctx, orgId, rootId, name, parentId);
    if (!id) {
      const base = slug(name) || 'UNIT';
      id = base;
      for (let n = 2; ctx.db.prepare('SELECT 1 FROM units WHERE id = ?').get(id); n += 1) id = `${base}-${n}`.slice(0, 40);
      const short = name.length <= 16 ? name : null;
      // A new unit sits inside the organization, governed from above: by its top unit's leader and its administrators.
      ctx.db.prepare('INSERT INTO units (id, code, name, short_name, echelon, parent_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, id, name.slice(0, 120), short, parentId ? 'section' : 'command', parentId ?? rootId, now());
      seedRoles(ctx, id);
      audit(ctx, { actor_id: actor.id, action: 'create_unit', entity: 'unit', entity_id: id, unit_id: id, detail: `${name}; account import`, ip });
    }
    unitIds.set(cacheKey, id);
    return id;
  };

  let created = 0;
  const withheld: Array<{ username: string; role: string }> = [];
  return ctx.db.transaction(() => {
    for (const a of plan.accounts) {
      if (a.status !== 'create') continue;
      const v = byLine.get(a.line)!;
      const commandId = a.command ? ensureUnit(a.command, null) : null;
      const teamId = a.team ? ensureUnit(a.team, commandId) : null;
      const unitId = teamId || commandId || rootId;
      const id = newId();
      ctx.db.prepare(`INSERT INTO users (id, username, email, password_hash, first_name, last_name, rank_id, must_change_password, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
        .run(id, a.username, a.email, hashes.get(a.line), v.first_name, v.last_name, a.rank_id, now(), now());
      if (commandId) addMember(ctx, id, commandId, { invitedBy: actor.id, primary: true, billet: teamId ? null : a.billet, reason: 'account_import' });
      if (teamId) addMember(ctx, id, teamId, { invitedBy: actor.id, primary: !commandId, billet: a.billet, reason: 'account_import' });
      if (!commandId && !teamId) addMember(ctx, id, rootId, { invitedBy: actor.id, primary: true, billet: a.billet, reason: 'account_import' });
      // The trail names the role the account holds, and why it is not the one the roster asked for.
      let given = a.role;
      const wanted = roleFor(a.role);
      if (wanted && wanted.key !== 'marine') {
        const role = unitRole(ctx, unitId, wanted.key);
        // The importer created this account: a role that reads records waits until it signs in as its own (ADR-0013).
        if (role && mayCarryRole(ctx, actor.id, id, unitId, role, actor.id, { ip, tell: false })) {
          ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(id, role.id, unitId, actor.id, now());
        } else {
          if (role) withheld.push({ username: a.username, role: role.name });
          given = `Marine; ${role ? `${role.name} held back` : `the unit has no ${wanted.label} role`}`;
        }
      }
      audit(ctx, { actor_id: actor.id, action: 'account_imported', entity: 'user', entity_id: id, subject_id: id, unit_id: unitId, detail: `${a.username}; ${given}`, ip });
      created += 1;
    }
    const result: AccountImport = { ...plan, created, generated, withheld };
    opts.recorded?.(result);
    return result;
  }).immediate();
}
