import { randomUUID } from 'node:crypto';
import { metaGet, metaSet } from './upgrades.ts';
import { type Db, columnsOf } from './common.ts';
import { SCHEMA } from './baseSchema.ts';

/**
 * What a migration fills in or carries over in rows already written, and an archive from before it gets when it loads.
 */

/**
 * The announcement an older build kept among the platform settings, as an announcement of its own: service-wide, shown
 * from now until somebody withdraws it, in its history as carried over by the service. Run by migration 047 and by an
 * archive import, so an archive from before it brings its announcement too. A rerun finds nothing left to carry.
 */
export function carryLegacyAnnouncement(db: Db) {
  let runtime: Record<string, unknown>;
  try { runtime = JSON.parse(metaGet(db, 'runtime') || '{}') as Record<string, unknown>; } catch { return; }
  if (!runtime || typeof runtime !== 'object' || !Object.hasOwn(runtime, 'announcement')) return;
  const message = typeof runtime.announcement === 'string' ? runtime.announcement.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  if (message) {
    const id = randomUUID();
    const at = new Date().toISOString();
    db.prepare('INSERT INTO announcements (id, org_id, message, starts_at, ends_at, created_by, created_at) VALUES (?, NULL, ?, ?, NULL, NULL, ?)').run(id, message, at, at);
    db.prepare(`INSERT INTO setting_changes (scope, org_id, setting, item_id, before_value, after_value, actor_id, at) VALUES ('platform', NULL, 'announcement', ?, 'null', ?, NULL, ?)`)
      .run(id, JSON.stringify({ message, startsAt: at, endsAt: null }), at);
  }
  delete runtime.announcement;
  metaSet(db, 'runtime', JSON.stringify(runtime));
}

/**
 * The standard SNCO and SNCOIC roles gain what the role template gives them from migration 032 on (ADR-0024 §2): Review
 * duty for both, Override duty points for the SNCOIC as well. Only the roles Vantage seeded (is_system, by key) and only
 * bits added: a role a unit defined is left as it is, and one a unit takes the permission out of afterwards is not
 * touched again, because this runs once. As migration 007 hands a permission only to a role that could already do the
 * work, a standard role its unit has cut back gains nothing it was cut back from: reviewing takes a role that still reads
 * shared records and counsels members, and overriding one that still corrects others' records too. The bits are written
 * out, as 007's are, so a later change to the template does not change what this migration did. An archive from before
 * 032 gets the same when it is imported (importInstance).
 */
export function grantDutyReviewToStandardRoles(db: Db) {
  const VIEW_RECORDS = 1 << 1, MANAGE_RECORDS = 1 << 3, COUNSEL = 1 << 11;
  const REVIEW_DUTY = 1 << 18, OVERRIDE_DUTY_POINTS = 1 << 19;
  const add = db.prepare('UPDATE roles SET permissions = permissions | ? WHERE is_system = 1 AND key = ? AND permissions & ? = ?');
  const leads = VIEW_RECORDS | COUNSEL;
  add.run(REVIEW_DUTY, 'snco', leads, leads);
  add.run(REVIEW_DUTY, 'sncoic', leads, leads);
  add.run(OVERRIDE_DUTY_POINTS, 'sncoic', leads | MANAGE_RECORDS, leads | MANAGE_RECORDS);
}

/** The record tables a comment may hang on, and the work case: what a notice's link is read back to (migration 038). */
const NOTICE_LINKS: ReadonlyArray<[RegExp, string]> = [
  [/^\/records\/(activities|awards|trainings|counselings|tasks|projects|goals|duties)\/([^/?#]+)$/, '$1'],
  [/^\/records\/([^/?#]+)$/, 'activities'],
  [/^\/career\/awards\?open=([^&#]+)$/, 'awards'],
  [/^\/career\/training\?open=([^&#]+)$/, 'trainings'],
  [/^\/career\/counseling\?open=([^&#]+)$/, 'counselings'],
  [/^\/record\/duty\?open=([^&#]+)$/, 'duties'],
  [/^\/work\/items\/([^/?#]+)$/, 'work_items'],
];

/**
 * What migration 038 does to rows written before it, and what an instance archive from before it gets when it is loaded
 * (importInstance). A comment said on a counseling before it was final is private to its counselor and its Marine, as it
 * was when it was said: while it is still a draft or in review, or before the moment it was finalized. A notice that
 * links to a record or a work case is given it, with its Unit Instance, so it is checked again when read; one whose kind
 * quoted what somebody wrote (a comment, a hand-off's note, a task's title, a help request or a reply on it, a reason or a
 * note given about Vantage access or a sign-in change) keeps its title and loses the words. Safe to run again: it only
 * fills what is empty and clears what a notice must not hold.
 */
export function backfillWorkflowMessages(db: Db) {
  if (columnsOf(db, 'comments').has('private') && columnsOf(db, 'counselings').has('stage')) {
    db.exec(`UPDATE comments SET private = 1 WHERE private = 0 AND record_table = 'counselings' AND EXISTS (
      SELECT 1 FROM counselings c WHERE c.id = comments.record_id
        AND (c.stage IN ('draft', 'review') OR (c.finalized_at IS NOT NULL AND comments.created_at < c.finalized_at)))`);
  }
  if (!columnsOf(db, 'notifications').has('entity')) return;
  const linked = db.prepare(`SELECT id, action_url FROM notifications WHERE entity IS NULL AND action_url IS NOT NULL
    AND kind IN ('comment_added', 'comment_mention', 'counseling', 'award', 'duty', 'assignment', 'work_assigned', 'work')`).all() as Array<{ id: string; action_url: string }>;
  const give = db.prepare('UPDATE notifications SET entity = ?, entity_id = ?, org_id = COALESCE(org_id, (SELECT u.org_id FROM units u WHERE u.id = ?)) WHERE id = ?');
  const unitOf = (table: string, id: string) => {
    if (!/^[a-z_]+$/.test(table) || !columnsOf(db, table).has('unit_id')) return null;
    return (db.prepare(`SELECT unit_id FROM ${table} WHERE id = ?`).get(id) as { unit_id: string | null } | undefined)?.unit_id ?? null;
  };
  for (const n of linked) {
    for (const [pattern, table] of NOTICE_LINKS) {
      const m = pattern.exec(n.action_url);
      if (!m) continue;
      const entity = table.startsWith('$') ? m[1] : table;
      const entityId = decodeURIComponent(table.startsWith('$') ? m[2] : m[1]);
      give.run(entity, entityId, unitOf(entity, entityId), n.id);
      break;
    }
  }
  db.exec(`UPDATE notifications SET message = NULL WHERE message IS NOT NULL AND kind IN ('comment_added', 'comment_mention', 'work_assigned', 'assignment')`);
  // So do the notices that quoted a help request's subject or a reply on it, the reason Vantage support gave for asking
  // to look at a Unit Instance or the note it was answered with (a denial was the note alone, with no quotation marks),
  // and the reason for a change to a sign-in or the note it was answered with. The ones sent beside them quote nobody,
  // and keep what they said: who finished looking or withdrew the request, and when access ends.
  db.exec(`UPDATE notifications SET message = NULL WHERE message IS NOT NULL AND (
    kind IN ('support_ticket', 'support_reply', 'support_assigned')
    OR (kind = 'system' AND action_url = '/console/access' AND dedupe_key LIKE 'access:%')
    OR (kind = 'system' AND action_url = '/admin/access' AND (dedupe_key IS NULL OR dedupe_key NOT LIKE 'access-ending:%'))
    OR (kind = 'security' AND action_url = '/admin/accounts'))`);
  // The demonstration's old "work" notices were about work that moved; the catalogue names that kind now.
  db.exec(`UPDATE notifications SET kind = 'work_moved' WHERE kind = 'work'`);
  // A training has no page of its own under /records: its notices open it where it lives.
  db.exec(`UPDATE notifications SET action_url = '/career/training?open=' || substr(action_url, 20) WHERE action_url LIKE '/records/trainings/%'`);
}

/**
 * Every unit without an organization joins the one at the top of its tree, which is founded if it does not exist; the
 * triggers keep it so from then on. Former operators become platform owners, and each new organization's owner is its
 * top unit's leader (the former operators where it had none). Safe to run again: it only fills what is missing. The
 * migration runs it once; importing an archive from before organizations runs it on what the archive brought.
 */
export function foundOrganizations(db: Db, at = new Date().toISOString()) {
  // Organizations from the top of each unit tree. A unit whose parent is gone is the top of its own tree.
  const units = db.prepare('SELECT id, code, name, short_name, parent_id, owner_user_id, active, created_at FROM units').all() as Array<{ id: string; code: string; name: string; short_name: string | null; parent_id: string | null; owner_user_id: string | null; active: number; created_at: string }>;
  const byId = new Map(units.map((u) => [u.id, u]));
  const rootOf = (id: string) => {
    let current = byId.get(id)!;
    const seen = new Set<string>();
    while (current.parent_id && byId.has(current.parent_id) && !seen.has(current.parent_id)) { seen.add(current.id); current = byId.get(current.parent_id)!; }
    return current;
  };
  const insertOrg = db.prepare(`INSERT OR IGNORE INTO organizations (id, slug, name, short_name, status, root_unit_id, settings, created_at, updated_at)
                                VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?)`);
  const setOrg = db.prepare('UPDATE units SET org_id = ? WHERE id = ? AND org_id IS NULL');
  const roots = new Map<string, (typeof units)[number]>();
  for (const u of units) {
    const root = rootOf(u.id);
    roots.set(root.id, root);
    setOrg.run(root.id, u.id);
  }
  for (const root of roots.values()) insertOrg.run(root.id, root.code, root.name, root.short_name, root.active ? 'active' : 'archived', root.id, root.created_at, at);

  // Every unit belongs to an organization from now on: beneath a parent, the parent's; at the top, one it founds.
  db.exec(`CREATE TRIGGER IF NOT EXISTS units_inherit_org AFTER INSERT ON units FOR EACH ROW WHEN NEW.org_id IS NULL AND NEW.parent_id IS NOT NULL
    BEGIN UPDATE units SET org_id = (SELECT org_id FROM units WHERE id = NEW.parent_id) WHERE id = NEW.id; END`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS units_found_org AFTER INSERT ON units FOR EACH ROW WHEN NEW.org_id IS NULL AND NEW.parent_id IS NULL
    BEGIN
      INSERT OR IGNORE INTO organizations (id, slug, name, short_name, status, root_unit_id, settings, created_at, updated_at)
        VALUES (NEW.id, NEW.code, NEW.name, NEW.short_name, 'active', NEW.id, '{}', NEW.created_at, NEW.created_at);
      UPDATE units SET org_id = NEW.id WHERE id = NEW.id;
    END`);
  // A unit never changes organization by being moved: a parent in another organization is refused here as well as in code.
  db.exec(`CREATE TRIGGER IF NOT EXISTS units_stay_in_org BEFORE UPDATE OF parent_id ON units FOR EACH ROW
    WHEN NEW.parent_id IS NOT NULL AND NEW.org_id IS NOT NULL AND (SELECT org_id FROM units WHERE id = NEW.parent_id) IS NOT NEW.org_id
    BEGIN SELECT RAISE(ABORT, 'a unit cannot move into another organization'); END`);

  // Former operators run the platform now; organizations get owners of their own.
  const operators = columnsOf(db, 'users').has('is_operator')
    ? (db.prepare('SELECT id FROM users WHERE is_operator = 1').all() as Array<{ id: string }>).map((r) => r.id)
    : [];
  const platform = db.prepare("INSERT OR IGNORE INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, 'owner', NULL, ?)");
  for (const id of operators) platform.run(id, at);
  const owner = db.prepare("INSERT OR IGNORE INTO org_roles (org_id, user_id, role, granted_by, created_at) VALUES (?, ?, 'owner', NULL, ?)");
  // Only an organization with no owner gets them here: one that has owners keeps the ones it has.
  const hasOwner = db.prepare("SELECT 1 FROM org_roles WHERE org_id = ? AND role = 'owner'");
  for (const root of roots.values()) {
    if (hasOwner.get(root.id)) continue;
    const owners = root.owner_user_id ? [root.owner_user_id] : operators;
    for (const id of owners) owner.run(root.id, id, at);
  }

  return { roots, operators };
}

/** Every current membership with no open period gets one from its joined date: memberships older than the history. */
export function openMissingMembershipPeriods(db: Db): number {
  return db.prepare(`INSERT INTO unit_membership_periods (user_id, unit_id, billet, is_primary, started_at, start_reason, started_by)
    SELECT um.user_id, um.unit_id, um.billet, um.is_primary, um.joined_at, 'recorded', um.invited_by FROM unit_members um
     WHERE NOT EXISTS (SELECT 1 FROM unit_membership_periods p WHERE p.user_id = um.user_id AND p.unit_id = um.unit_id AND p.ended_at IS NULL)`).run().changes;
}

/**
 * The move history names duty once there is a duty record (migration 031, ADR-0023). SQLite cannot widen a CHECK in
 * place, so a history from before it is copied into the table as schema.sql defines it now, every row and its order
 * (rowid) kept, and the old one dropped. A history that already names duty is left as it is.
 */
export function widenRecordLineage(db: Db) {
  const current = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'record_lineage'").get() as { sql: string } | undefined)?.sql;
  if (!current || current.includes("'duties'")) return;
  const definition = /CREATE TABLE IF NOT EXISTS record_lineage \([\s\S]*?\n\);/.exec(SCHEMA)?.[0];
  if (!definition) throw new Error('schema.sql does not define record_lineage');
  db.exec(definition.replace('CREATE TABLE IF NOT EXISTS record_lineage (', 'CREATE TABLE record_lineage_031 ('));
  const kept = [...columnsOf(db, 'record_lineage')].filter((c) => columnsOf(db, 'record_lineage_031').has(c));
  db.exec(`INSERT INTO record_lineage_031 (rowid, ${kept.join(', ')}) SELECT rowid, ${kept.join(', ')} FROM record_lineage ORDER BY rowid`);
  db.exec('DROP TABLE record_lineage');
  db.exec('ALTER TABLE record_lineage_031 RENAME TO record_lineage');
  for (const index of SCHEMA.match(/CREATE INDEX IF NOT EXISTS idx_record_lineage_\w+ ON record_lineage\([^)]*\);/g) ?? []) db.exec(index);
}

/**
 * Links each membership whose billet reads as exactly one active billet of its Unit Instance (one of its own unit's
 * first, then one for every unit) to that billet, as the Unit Manager console has matched them by title until now. Any
 * other keeps its title and no link. Run by migration 024 and by an archive import from before it.
 */
export function linkBilletsByTitle(db: Db): number {
  const match = (select: string, unitClause: string) => `SELECT ${select} FROM unit_billets b JOIN units un ON un.id = unit_members.unit_id
     WHERE b.active = 1 AND b.org_id = un.org_id AND ${unitClause} AND lower(b.title) = lower(trim(unit_members.billet))`;
  const link = (unitClause: string) => db.prepare(`UPDATE unit_members SET billet_id = (${match('b.id', unitClause)})
     WHERE billet_id IS NULL AND billet IS NOT NULL AND (${match('COUNT(*)', unitClause)}) = 1`).run().changes;
  return link('b.unit_id = unit_members.unit_id') + link('b.unit_id IS NULL');
}

/**
 * Who entered each award that does not say yet: the actor of its create entry in the audit trail, which for a leader's
 * recommendation is the leader (subject_id names the Marine). An award no entry names, seeded or imported without one,
 * is taken as its owner's own (ADR-0015). So is one its owner has since made private: before 023 they could, and a
 * leader is never handed a Marine's private entry. Run by migration 023 and by an archive import from before it.
 *
 * The trail is read once, joined to the awards, rather than asked once per award: it has no index by entity, and the
 * per-award question grows with both.
 */
export function backfillAwardRecorders(db: Db) {
  const named = db.prepare(`UPDATE awards SET recorded_by = CASE WHEN awards.visibility = 'unit' THEN first.actor_id ELSE awards.user_id END
      FROM (SELECT entity_id AS award_id, actor_id FROM (
              SELECT a.entity_id, a.actor_id, ROW_NUMBER() OVER (PARTITION BY a.entity_id ORDER BY a.seq) AS n
                FROM audit_log a JOIN users u ON u.id = a.actor_id
               WHERE a.action = 'create' AND a.entity = 'awards' AND a.entity_id IS NOT NULL)
             WHERE n = 1) AS first
     WHERE first.award_id = awards.id AND awards.recorded_by IS NULL`).run().changes;
  return named + db.prepare('UPDATE awards SET recorded_by = user_id WHERE recorded_by IS NULL').run().changes;
}

/** The record types that take attachments, each with the unit its row sits in. */
const ATTACHMENT_HOSTS = ['activities', 'awards', 'counselings', 'trainings', 'tasks', 'projects', 'goals', 'duties'] as const;

/**
 * Files attached before they kept a unit take the one their record sits in now. For a record moved before the boundary
 * was kept that is where the file is already read, so nothing new crosses; one in no unit keeps none, and a move is then
 * judged by whether its uploader serves where it goes (ADR-0008).
 */
export function stampAttachmentUnits(db: Db) {
  for (const table of ATTACHMENT_HOSTS) {
    db.prepare(`UPDATE attachments SET unit_id = (SELECT r.unit_id FROM ${table} r WHERE r.id = attachments.record_id) WHERE record_table = ? AND unit_id IS NULL`).run(table);
  }
}
