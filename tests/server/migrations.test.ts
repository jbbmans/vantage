import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { BUILD_MIGRATIONS, openDatabase, migrationHistory, instanceBoundaryViolations, SCHEMA_VERSION } from '../../server/db/index.ts';
import { upgradeHistory } from '../../server/db/upgrades.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';
import { REDACTED } from '../../shared/constants.ts';
import { hmac } from '../../server/lib/crypto.ts';
import { loadConfig } from '../../server/config.ts';
import { createContext } from '../../server/app.ts';
import { audit, verifyAuditChain } from '../../server/services/audit.ts';
import { liveSession, resolveSession, sessionDigest } from '../../server/auth/sessions.ts';

function atVersion(version: number, seed: (db: Database.Database) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-migrate-'));
  const path = join(dir, 'vantage.db');
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  db.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(version));
  seed(db);
  db.close();
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('034 adds only pending challenges, preserves existing unit rows and is idempotent', () => {
  const { path, cleanup } = atVersion(33, (db) => {
    db.exec('DROP TABLE passkey_challenges');
    db.prepare('INSERT INTO units (id, code, name, created_at) VALUES (?, ?, ?, ?)').run('SYN', 'SYN', 'Synthetic unit preserved by migration', '2026-01-01T00:00:00.000Z');
  });
  try {
    let db = openDatabase(path);
    const row = db.prepare("SELECT * FROM units WHERE id = 'SYN'").get();
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM passkey_challenges').get() as { n: number }).n, 0);
    assert.ok(migrationHistory(db).some((m) => m.id === 34));
    db.close(); db = openDatabase(path);
    assert.deepEqual(db.prepare("SELECT * FROM units WHERE id = 'SYN'").get(), row);
    assert.equal(migrationHistory(db).filter((m) => m.id === 34).length, 1);
    db.close();
  } finally { cleanup(); }
});

test('a newer or malformed schema is refused before base DDL mutates the database', () => {
  for (const version of [String(SCHEMA_VERSION + 1), 'not-a-schema']) {
    const { path, cleanup } = atVersion(33, (db) => {
      db.exec('DROP TABLE passkey_challenges');
      db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(version);
    });
    try {
      assert.throws(() => openDatabase(path), /invalid or newer/);
      const db = new Database(path, { readonly: true });
      assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'passkey_challenges'").get(), undefined);
      assert.equal((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value, version);
      db.close();
    } finally { cleanup(); }
  }
});

test('007 grants the split work verbs to roles that could already do that work', () => {
  const { path, cleanup } = atVersion(6, (db) => {
    db.prepare('INSERT INTO units (id, code, name, created_at) VALUES (?, ?, ?, ?)').run('G8', 'G8', 'G-8', new Date().toISOString());
    const role = (id: string, name: string, permissions: number) =>
      db.prepare('INSERT INTO roles (id, unit_id, key, name, permissions, position, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
        .run(id, 'G8', name.toLowerCase(), name, permissions, new Date().toISOString());
    // A plain member: view only. An SNCO: can correct shared records.
    role('r-marine', 'Marine', PERMISSIONS.VIEW_UNIT);
    role('r-snco', 'SNCO', PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.MANAGE_RECORDS);
    // A role with nothing at all stays with nothing at all.
    role('r-empty', 'Suspended', 0);
  });

  try {
    const db = openDatabase(path);
    const bits = (id: string) => (db.prepare('SELECT permissions FROM roles WHERE id = ?').get(id) as { permissions: number }).permissions;

    for (const verb of ['CLAIM_WORK', 'RESOLVE_WORK'] as const) {
      assert.ok(bits('r-marine') & PERMISSIONS[verb], `a Marine keeps ${verb}`);
      assert.ok(bits('r-snco') & PERMISSIONS[verb], `an SNCO keeps ${verb}`);
    }

    for (const verb of ['EDIT_WORK', 'REASSIGN_WORK'] as const) {
      assert.ok(bits('r-snco') & PERMISSIONS[verb], `SNCO gains ${verb}`);
      assert.equal(bits('r-marine') & PERMISSIONS[verb], 0, `a Marine does not silently gain ${verb}`);
    }

    assert.equal(bits('r-empty'), 0, 'a role with no permissions gains none');

    const work = (db.prepare('PRAGMA table_info(work_items)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.ok(work.includes('project_id'), 'a queue row can belong to a project');
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>).map((i) => i.name);
    for (const idx of ['idx_work_items_project', 'idx_tasks_project', 'idx_activities_project']) {
      assert.ok(indexes.includes(idx), `${idx} exists`);
    }
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('running the migration twice changes nothing the second time', () => {
  const { path, cleanup } = atVersion(6, (db) => {
    db.prepare('INSERT INTO units (id, code, name, created_at) VALUES (?, ?, ?, ?)').run('G8', 'G8', 'G-8', new Date().toISOString());
    db.prepare('INSERT INTO roles (id, unit_id, key, name, permissions, position, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run('r-snco', 'G8', 'snco', 'SNCO', PERMISSIONS.VIEW_UNIT | PERMISSIONS.MANAGE_RECORDS, new Date().toISOString());
  });
  try {
    const first = openDatabase(path);
    const after = (first.prepare('SELECT permissions FROM roles WHERE id = ?').get('r-snco') as { permissions: number }).permissions;
    first.close();
    const second = openDatabase(path);
    const again = (second.prepare('SELECT permissions FROM roles WHERE id = ?').get('r-snco') as { permissions: number }).permissions;
    second.close();
    assert.equal(again, after, 'a second boot does not keep widening permissions');
  } finally { cleanup(); }
});

test('008 gives every work item a stage from its state and carries existing actions and claims into the history', () => {
  const at = '2026-08-01T12:00:00.000Z';
  const { path, cleanup } = atVersion(7, (db) => {
    db.prepare('INSERT INTO units (id, code, name, created_at) VALUES (?, ?, ?, ?)').run('G8', 'G8', 'G-8', at);
    db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'avery', 'x', 'Jordan', 'Avery', ?, ?)").run(at, at);
    // A v7 work_items row has project_id (from 007) but no stage.
    db.exec('ALTER TABLE work_items ADD COLUMN project_id TEXT REFERENCES projects(id)');
    const item = db.prepare(`INSERT INTO work_items (id, unit_id, owner_id, natural_key, row_hash, title, state, claimed_by, claimed_at, created_at, updated_at)
                             VALUES (?, 'G8', 'u1', ?, '', ?, ?, ?, ?, ?, ?)`);
    item.run('w-open', 'k1', 'Open item', 'open', null, null, at, at);
    item.run('w-held', 'k2', 'Held item', 'in_progress', 'u1', at, at, at);
    item.run('w-done', 'k3', 'Done item', 'resolved', null, null, at, at);
    db.prepare(`INSERT INTO work_actions (id, work_item_id, user_id, unit_id, kind, note, occurred_at, created_at) VALUES ('a1', 'w-done', 'u1', 'G8', 'reconciled', 'Cleared', '2026-07-30', ?)`).run(at);
  });
  try {
    const db = openDatabase(path);
    const stage = (id: string) => (db.prepare('SELECT stage FROM work_items WHERE id = ?').get(id) as { stage: string }).stage;
    assert.equal(stage('w-open'), 'not_started');
    assert.equal(stage('w-held'), 'researching');
    assert.equal(stage('w-done'), 'resolved');
    const events = db.prepare('SELECT work_item_id, actor_id, kind FROM work_events ORDER BY kind').all() as Array<{ work_item_id: string; actor_id: string; kind: string }>;
    assert.deepEqual(events, [
      { work_item_id: 'w-done', actor_id: 'u1', kind: 'action_recorded' },
      { work_item_id: 'w-held', actor_id: 'u1', kind: 'claimed' },
    ], 'a contribution made before the upgrade still counts after it');
    const users = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.ok(users.includes('demo_workspace_id'));
    db.close();
    // A second boot adds nothing.
    const again = openDatabase(path);
    assert.equal((again.prepare('SELECT COUNT(*) AS n FROM work_events').get() as { n: number }).n, 2);
    again.close();
  } finally { cleanup(); }
});

test('015 turns a single-instance database into organizations: top units found them, operators run the platform, leaders own them', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(14, (db) => {
    // The shape before organizations: no org columns, an instance-wide roster and schedules.
    for (const [table, column] of [['units', 'org_id'], ['member_roles', 'expires_at'], ['audit_log', 'org_id'], ['legal_holds', 'org_id'], ['disposition_runs', 'org_id'], ['personnel_sync_runs', 'org_id']]) {
      db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
    db.exec('DROP TABLE personnel_roster');
    db.exec(`CREATE TABLE personnel_roster (edipi TEXT PRIMARY KEY, last_name TEXT NOT NULL, first_name TEXT NOT NULL, middle_initial TEXT, rank_id TEXT, mos TEXT, eas TEXT,
      unit_code TEXT, billet TEXT, status TEXT NOT NULL DEFAULT 'active', source TEXT NOT NULL, row_hash TEXT NOT NULL, synced_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_units TEXT)`);
    db.exec('DROP TABLE retention_schedules');
    db.exec(`CREATE TABLE retention_schedules (id TEXT PRIMARY KEY, record_type TEXT NOT NULL UNIQUE, retain_days INTEGER NOT NULL, disposition TEXT NOT NULL,
      authority TEXT, notes TEXT, enabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    const user = db.prepare('INSERT INTO users (id, username, password_hash, first_name, last_name, is_operator, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    user.run('u-op', 'operator', 'x', 'Op', 'Erator', 1, at, at);
    user.run('u-lead', 'leader', 'x', 'Lea', 'Der', 0, at, at);
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    unit.run('G8', 'G8', 'G-8 Comptroller', null, 'u-lead', at);
    unit.run('T1', 'T1', 'Budget', 'G8', null, at);
    unit.run('OTHER', 'OTHER', 'Another command', null, null, '2026-02-01T00:00:00.000Z');
    db.prepare("INSERT INTO personnel_roster (edipi, last_name, first_name, status, source, row_hash, synced_at, created_at, updated_at) VALUES ('1234567890', 'Doe', 'Pat', 'active', 'MCTFS', 'h', ?, ?, ?)").run(at, at, at);
    db.prepare("INSERT INTO retention_schedules (id, record_type, retain_days, disposition, created_at, updated_at) VALUES ('s1', 'activities', 365, 'destroy', ?, ?)").run(at, at);
    db.prepare("INSERT INTO legal_holds (id, scope, reason, placed_by, placed_at) VALUES ('h1', 'instance', 'IG inquiry', 'u-op', ?)").run(at);
  });
  try {
    const db = openDatabase(path);
    const orgs = db.prepare('SELECT id, slug, root_unit_id, status FROM organizations ORDER BY id').all();
    assert.deepEqual(orgs.map((o) => ({ ...(o as object) })), [
      { id: 'G8', slug: 'G8', root_unit_id: 'G8', status: 'active' },
      { id: 'OTHER', slug: 'OTHER', root_unit_id: 'OTHER', status: 'active' },
    ]);
    const orgOf = (id: string) => (db.prepare('SELECT org_id FROM units WHERE id = ?').get(id) as { org_id: string }).org_id;
    assert.equal(orgOf('T1'), 'G8', 'a unit belongs to the organization at the top of its tree');
    assert.deepEqual(db.prepare('SELECT user_id, role FROM platform_roles').all().map((r) => ({ ...(r as object) })), [{ user_id: 'u-op', role: 'owner' }], 'the operator runs the platform');
    const owners = db.prepare("SELECT org_id, user_id FROM org_roles WHERE role = 'owner' ORDER BY org_id").all().map((r) => ({ ...(r as object) }));
    assert.deepEqual(owners, [{ org_id: 'G8', user_id: 'u-lead' }, { org_id: 'OTHER', user_id: 'u-op' }], 'a led command is owned by its leader; an unled one by the former operator, so none is left without');
    assert.equal((db.prepare("SELECT org_id FROM personnel_roster WHERE edipi = '1234567890'").get() as { org_id: string }).org_id, 'G8', 'the instance roster becomes the oldest organization’s');
    assert.equal((db.prepare("SELECT org_id FROM retention_schedules WHERE id = 's1'").get() as { org_id: string }).org_id, 'G8');
    assert.equal((db.prepare("SELECT org_id FROM legal_holds WHERE id = 'h1'").get() as { org_id: string }).org_id, 'G8');

    // From now on the database keeps it so on its own.
    db.prepare("INSERT INTO units (id, code, name, parent_id, created_at) VALUES ('T2', 'T2', 'Disbursing', 'T1', ?)").run(at);
    assert.equal(orgOf('T2'), 'G8', 'a new unit joins its parent’s organization');
    db.prepare("INSERT INTO units (id, code, name, created_at) VALUES ('NEW', 'NEW', 'New command', ?)").run(at);
    assert.equal(orgOf('NEW'), 'NEW', 'a new top unit founds its own');
    assert.ok(db.prepare("SELECT 1 FROM organizations WHERE id = 'NEW'").get());
    assert.throws(() => db.prepare("UPDATE units SET parent_id = 'OTHER' WHERE id = 'T1'").run(), /another organization/, 'and no unit moves between organizations');
    db.close();

    // A second boot changes nothing.
    const again = openDatabase(path);
    assert.equal((again.prepare('SELECT COUNT(*) AS n FROM org_roles').get() as { n: number }).n, 2);
    again.close();
  } finally { cleanup(); }
});

test('017 gives each file the unit its record sits in, keeps every file, and leaves one on an unplaced record without', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(16, (db) => {
    // The shape before 017: files that do not say where they were added. An organization and its top unit name each other.
    db.pragma('foreign_keys = OFF');
    db.exec('DROP TABLE attachments');
    db.exec(`CREATE TABLE attachments (id TEXT PRIMARY KEY, record_table TEXT NOT NULL, record_id TEXT NOT NULL, uploaded_by TEXT NOT NULL REFERENCES users(id),
      original_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, content BLOB NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT)`);
    const user = db.prepare('INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    user.run('u-marine', 'marine', 'x', 'Pat', 'Doe', at, at);
    user.run('u-lead', 'leader', 'x', 'Lea', 'Der', at, at);
    db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES ('G8', 'G8', 'G-8', 'active', 'G8', '{}', ?, ?)").run(at, at);
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    unit.run('G8', 'G8', 'G-8 Comptroller', null, 'G8', at);
    unit.run('T1', 'T1', 'Budget', 'G8', 'G8', at);
    const entry = db.prepare('INSERT INTO activities (id, user_id, unit_id, visibility, date, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    entry.run('shared', 'u-marine', 'T1', 'unit', '2026-01-01', 'Shared entry', at, at);
    entry.run('unplaced', 'u-marine', null, 'private', '2026-01-01', 'Private entry', at, at);
    const file = db.prepare("INSERT INTO attachments (id, record_table, record_id, uploaded_by, original_name, mime_type, size_bytes, sha256, content, created_at) VALUES (?, 'activities', ?, 'u-lead', ?, 'text/plain', 1, ?, x'00', ?)");
    file.run('f-shared', 'shared', 'evidence.txt', 'h1', at);
    file.run('f-unplaced', 'unplaced', 'note.txt', 'h2', at);
  });
  try {
    const db = openDatabase(path);
    const files = db.prepare('SELECT id, unit_id FROM attachments ORDER BY id').all().map((r) => ({ ...(r as object) }));
    assert.deepEqual(files, [{ id: 'f-shared', unit_id: 'T1' }, { id: 'f-unplaced', unit_id: null }], 'every file is kept; one on a placed record takes its unit');
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();

    // A second boot changes nothing.
    const again = openDatabase(path);
    assert.deepEqual(again.prepare('SELECT id, unit_id FROM attachments ORDER BY id').all().map((r) => ({ ...(r as object) })), files);
    again.close();
  } finally { cleanup(); }
});

test('020 keeps a Unit Instance’s billets and training requirements inside it, on a database from before them', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(19, (db) => {
    // Two Unit Instances, each with its top unit; the configuration tables come from schema.sql, without their triggers.
    // An organization and its top unit name each other.
    db.pragma('foreign_keys = OFF');
    const org = db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, '{}', ?, ?)");
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES (?, ?, ?, NULL, ?, ?)');
    for (const id of ['G8', 'G1']) { org.run(id, id, id, id, at, at); unit.run(id, id, id, id, at); }
  });
  try {
    const db = openDatabase(path);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    const triggers = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%_unit_same_org_%'").all() as Array<{ name: string }>).map((t) => t.name).sort();
    // 024 adds the responsibilities table to the same rule.
    assert.deepEqual(triggers, ['personnel_responsibilities_unit_same_org_insert', 'personnel_responsibilities_unit_same_org_update', 'training_requirements_unit_same_org_insert', 'training_requirements_unit_same_org_update', 'unit_billets_unit_same_org_insert', 'unit_billets_unit_same_org_update']);
    const billet = db.prepare("INSERT INTO unit_billets (id, org_id, unit_id, title, active, created_at, updated_at) VALUES (?, 'G8', ?, ?, 1, ?, ?)");
    billet.run('b-own', 'G8', 'Comptroller', at, at);
    assert.throws(() => billet.run('b-across', 'G1', 'Disbursing Officer', at, at), /cross_instance/, 'a billet never names another Unit Instance’s unit');
    assert.throws(() => db.prepare("UPDATE unit_billets SET unit_id = 'G1' WHERE id = 'b-own'").run(), /cross_instance/);
    assert.throws(() => db.prepare("INSERT INTO training_requirements (id, org_id, unit_id, title, type, active, created_at, updated_at) VALUES ('t-across', 'G8', 'G1', 'Fiscal Law', 'training', 1, ?, ?)").run(at, at), /cross_instance/);
    db.close();
    // A second boot changes nothing.
    const again = openDatabase(path);
    assert.equal((again.prepare('SELECT COUNT(*) AS n FROM unit_billets').get() as { n: number }).n, 1);
    again.close();
  } finally { cleanup(); }
});

test('021 gives each new audit entry a sealed category and makes the log append-only, leaving older entries as they verify', () => {
  const SECRET = 'test-secret-test-secret-test-secret-1234';
  const at = '2026-09-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(20, (db) => {
    // The shape at 20: no category, no append-only triggers, no credential approvals, no Unit Instance on mail.
    db.exec('DROP TABLE credential_approvals');
    db.exec('ALTER TABLE audit_log DROP COLUMN category');
    db.exec('ALTER TABLE email_log DROP COLUMN org_id');
    db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'avery', 'x', 'Jordan', 'Avery', ?, ?)").run(at, at);
    // A chain written by a build before categories, under the secret (before the chain key, as loadChainKey reads it):
    // an entry without an organization, and one with.
    let previous = '';
    const insert = db.prepare('INSERT INTO audit_log (id, actor_id, action, entity, detail, at, prev_hash, entry_hash, org_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const rows: Array<[string, string, string | null]> = [['a1', 'login', null], ['a2', 'grant_role', 'G8'], ['a3', 'edit_configuration', null]];
    for (const [id, action, org] of rows) {
      const hash = hmac(SECRET, JSON.stringify([previous, id, 'u1', action, 'probe', null, null, null, 'old', at, null, ...(org ? [org] : [])]));
      insert.run(id, 'u1', action, 'probe', 'old', at, previous || null, hash, org);
      previous = hash;
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('audit_head', ?)").run(JSON.stringify({ hash: previous, count: rows.length, mac: hmac(SECRET, `audit-head:${previous}:${rows.length}`) }));
  });
  const env = {
    ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false',
    VANTAGE_SECRET: SECRET, VANTAGE_PUBLIC_URL: 'http://localhost:5173', VANTAGE_OPERATOR: '',
  } as NodeJS.ProcessEnv;
  try {
    const ctx = createContext(loadConfig(env));
    const { db } = ctx;
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    const column = (db.prepare('PRAGMA table_info(audit_log)').all() as Array<{ name: string }>).find((c) => c.name === 'category');
    assert.ok(column, 'audit_log has a category');
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_audit_category'").get(), 'and an index to filter by it');
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credential_approvals'").get());
    assert.ok((db.prepare('PRAGMA table_info(email_log)').all() as Array<{ name: string }>).some((c) => c.name === 'org_id'), 'mail names the Unit Instance it was sent for');
    const triggers = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit_log_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    assert.deepEqual(triggers, ['audit_log_no_delete', 'audit_log_no_update']);
    assert.ok(migrationHistory(db).some((m) => m.id === 21 && m.name === '021_audit_categories_and_append_only'), 'the migration is in the history');

    // Older entries are not backfilled: their hashes never sealed a category, and they still verify.
    assert.deepEqual(db.prepare("SELECT category FROM audit_log WHERE id IN ('a1', 'a2', 'a3')").all().map((r) => (r as { category: null }).category), [null, null, null]);
    assert.equal(verifyAuditChain(ctx).ok, true, JSON.stringify(verifyAuditChain(ctx)));
    // New entries seal theirs and chain on from the old head.
    audit(ctx, { actor_id: 'u1', action: 'grant_role', org_id: 'G8', detail: 'new' });
    audit(ctx, { actor_id: 'u1', action: 'temporary_password', subject_id: 'u1' });
    assert.deepEqual(db.prepare("SELECT category FROM audit_log WHERE id NOT IN ('a1', 'a2', 'a3') ORDER BY seq DESC LIMIT 2").all().map((r) => (r as { category: string }).category), ['enterprise', 'unit']);
    assert.equal(verifyAuditChain(ctx).ok, true);
    assert.throws(() => db.prepare("UPDATE audit_log SET category = 'user' WHERE id = 'a1'").run(), /audit_append_only/, 'nor can an old entry be given one afterwards');
    const count = (db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n;
    db.close();

    // Starting again runs nothing twice.
    const again = createContext(loadConfig(env));
    assert.equal(migrationHistory(again.db).filter((m) => m.id === 21).length, 1);
    assert.equal((again.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n >= count, true);
    assert.equal(verifyAuditChain(again).ok, true);
    assert.deepEqual((again.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit_log_%' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name), triggers);
    again.db.close();
  } finally { cleanup(); }
});

test('024 links each membership to the one billet its title names, dates assignments, and writes personnel history from then on', () => {
  const at = '2026-09-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(23, (db) => {
    // The shape at 23: memberships carry a billet title only, and there is no personnel record or history.
    db.pragma('foreign_keys = OFF');
    db.exec('DROP TABLE personnel_events; DROP TABLE personnel_responsibilities; DROP TABLE personnel_records; DROP TABLE unit_members');
    db.exec(`CREATE TABLE unit_members (user_id TEXT NOT NULL REFERENCES users(id), unit_id TEXT NOT NULL REFERENCES units(id), is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
      billet TEXT, joined_at TEXT NOT NULL, invited_by TEXT REFERENCES users(id), PRIMARY KEY (user_id, unit_id))`);
    const org = db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, '{}', ?, ?)");
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const id of ['G8', 'G1']) { org.run(id, id, id, id, at, at); unit.run(id, id, id, null, id, at); }
    unit.run('BUD', 'BUD', 'Budget', 'G8', 'G8', at);
    const user = db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, created_at, updated_at) VALUES (?, ?, 'x', 'Sam', ?, 'LCpl', ?, ?)");
    for (const id of ['u1', 'u2', 'u3', 'u4', 'u5']) user.run(id, id, id, at, at);
    const billet = db.prepare("INSERT INTO unit_billets (id, org_id, unit_id, title, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    billet.run('b-bud', 'G8', 'BUD', 'Budget Analyst', 1, at, at);
    billet.run('b-any', 'G8', null, 'Budget Analyst', 1, at, at);
    billet.run('b-clerk', 'G8', null, 'Disbursing Clerk', 1, at, at);
    billet.run('b-old', 'G8', null, 'Fiscal Chief', 0, at, at);
    const member = db.prepare('INSERT INTO unit_members (user_id, unit_id, is_primary, billet, joined_at) VALUES (?, ?, 1, ?, ?)');
    member.run('u1', 'BUD', ' budget analyst ', at); // its own unit's billet first
    member.run('u2', 'G8', 'Disbursing Clerk', at); // one for every unit
    member.run('u3', 'G8', 'Admin Clerk', at); // on no list: kept as typed
    member.run('u4', 'G8', 'Fiscal Chief', at); // retired: not linked
    member.run('u5', 'G1', 'Disbursing Clerk', at); // another Unit Instance's list: not linked
  });
  try {
    const db = openDatabase(path);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    assert.ok(migrationHistory(db).some((m) => m.id === 24 && m.name === '024_personnel_records'));
    const columns = (db.prepare('PRAGMA table_info(unit_members)').all() as Array<{ name: string }>).map((c) => c.name);
    for (const c of ['billet_id', 'assignment_start', 'assignment_end']) assert.ok(columns.includes(c), c);
    const links = Object.fromEntries((db.prepare('SELECT user_id, billet_id FROM unit_members ORDER BY user_id').all() as Array<{ user_id: string; billet_id: string | null }>).map((r) => [r.user_id, r.billet_id]));
    assert.deepEqual(links, { u1: 'b-bud', u2: 'b-clerk', u3: null, u4: null, u5: null });
    assert.equal((db.prepare("SELECT billet FROM unit_members WHERE user_id = 'u1'").get() as { billet: string }).billet, ' budget analyst ', 'no title is rewritten');
    for (const t of ['personnel_profile_changed', 'personnel_record_opened', 'personnel_record_changed', 'personnel_assignment_dated', 'unit_members_billet_same_org_insert', 'personnel_records_supervisor_same_org_insert']) {
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(t), t);
    }
    assert.deepEqual(Object.fromEntries(Object.entries(instanceBoundaryViolations(db)).filter(([, n]) => n)), {});
    // History is written from now on, by whatever writes.
    db.prepare("UPDATE users SET rank_id = 'Cpl' WHERE id = 'u1'").run();
    db.prepare("UPDATE unit_members SET assignment_end = '2027-06-30' WHERE user_id = 'u1'").run();
    db.prepare("INSERT INTO personnel_records (org_id, user_id, supervisor_id, checked_in_on, updated_at) VALUES ('G8', 'u1', 'u2', '2026-09-02', ?)").run(at);
    const written = (db.prepare("SELECT field, from_value, to_value, org_id, unit_id FROM personnel_events WHERE user_id = 'u1' ORDER BY id").all() as Array<Record<string, unknown>>).map((r) => ({ ...r }));
    assert.deepEqual(written, [
      { field: 'rank', from_value: 'LCpl', to_value: 'Cpl', org_id: null, unit_id: null },
      { field: 'assignment_end', from_value: null, to_value: '2027-06-30', org_id: 'G8', unit_id: 'BUD' },
      { field: 'supervisor', from_value: null, to_value: 'u2', org_id: 'G8', unit_id: null },
      { field: 'checked_in', from_value: null, to_value: '2026-09-02', org_id: 'G8', unit_id: null },
    ]);
    assert.throws(() => db.prepare("UPDATE unit_members SET billet_id = 'b-clerk' WHERE user_id = 'u5'").run(), /cross_instance/);
    db.close();
    // A second boot changes nothing.
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 24).length, 1);
    assert.equal((again.prepare('SELECT COUNT(*) AS n FROM personnel_events').get() as { n: number }).n, 4);
    again.close();
  } finally { cleanup(); }
});

test('025 records the dates a membership starts with, and keeps a billet from being narrowed under its holders', () => {
  const at = '2026-10-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(24, (db) => {
    db.pragma('foreign_keys = OFF');
    const org = db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, '{}', ?, ?)");
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    org.run('G8', 'G8', 'G8', 'G8', at, at); unit.run('G8', 'G8', 'G8', null, 'G8', at);
    unit.run('BUD', 'BUD', 'Budget', 'G8', 'G8', at); unit.run('DSB', 'DSB', 'Disbursing', 'G8', 'G8', at);
    const user = db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, ?, 'x', 'Sam', ?, ?, ?)");
    for (const id of ['u1', 'u2']) user.run(id, id, id, at, at);
    db.prepare("INSERT INTO unit_billets (id, org_id, unit_id, title, active, created_at, updated_at) VALUES ('b-clerk', 'G8', NULL, 'Clerk', 1, ?, ?)").run(at, at);
    db.prepare("INSERT INTO unit_members (user_id, unit_id, is_primary, billet, billet_id, joined_at) VALUES ('u1', 'BUD', 1, 'Clerk', 'b-clerk', ?)").run(at);
  });
  try {
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 25 && m.name === '025_personnel_guards'));
    for (const t of ['personnel_assignment_opened', 'unit_billets_holders_fit']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(t), t);
    // A membership a script creates with its dates leaves them in the history; one without dates leaves nothing.
    db.prepare("INSERT INTO unit_members (user_id, unit_id, is_primary, assignment_start, assignment_end, joined_at) VALUES ('u2', 'DSB', 1, '2026-10-01', '2029-09-30', ?)").run(at);
    db.prepare("INSERT INTO unit_members (user_id, unit_id, is_primary, joined_at) VALUES ('u2', 'BUD', 0, ?)").run(at);
    assert.deepEqual((db.prepare("SELECT field, from_value, to_value, org_id, unit_id FROM personnel_events WHERE user_id = 'u2' ORDER BY id").all() as Array<Record<string, unknown>>).map((r) => ({ ...r })), [
      { field: 'assignment_start', from_value: null, to_value: '2026-10-01', org_id: 'G8', unit_id: 'DSB' },
      { field: 'assignment_end', from_value: null, to_value: '2029-09-30', org_id: 'G8', unit_id: 'DSB' },
    ]);
    // The clerk billet is held in Budget: it can be narrowed to Budget, not to Disbursing, and widened again.
    assert.throws(() => db.prepare("UPDATE unit_billets SET unit_id = 'DSB' WHERE id = 'b-clerk'").run(), /billet_held/);
    db.prepare("UPDATE unit_billets SET unit_id = 'BUD' WHERE id = 'b-clerk'").run();
    assert.throws(() => db.prepare("UPDATE unit_billets SET unit_id = 'DSB' WHERE id = 'b-clerk'").run(), /billet_held/);
    db.prepare("UPDATE unit_billets SET unit_id = NULL WHERE id = 'b-clerk'").run();
    db.close();
  } finally { cleanup(); }
});

test('026 gives activities and training an end, times and ongoing, keeps what was out of order and counts it, and refuses more', () => {
  const at = '2026-10-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(25, (db) => {
    // The tables as they were before 026.
    for (const table of ['activities', 'trainings']) for (const column of ['end_date', 'start_time', 'end_time', 'ongoing']) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    db.exec('ALTER TABLE awards DROP COLUMN period_start');
    db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'x', 'Sam', 'Marine', ?, ?)").run(at, at);
    db.prepare("INSERT INTO activities (id, user_id, title, date, created_at, updated_at) VALUES ('a1', 'u1', 'Reconciled ULOs', '2026-05-01', ?, ?)").run(at, at);
    db.prepare("INSERT INTO trainings (id, user_id, title, date, created_at, updated_at) VALUES ('t1', 'u1', 'Corporals Course', '2026-03-13', ?, ?)").run(at, at);
    db.prepare("INSERT INTO awards (id, user_id, name, date, created_at, updated_at) VALUES ('w1', 'u1', 'NAM', '2026-06-30', ?, ?)").run(at, at);
    // A goal whose deadline was typed before its start, and a project in order.
    db.prepare("INSERT INTO goals (id, user_id, title, period_start, period_end, created_at, updated_at) VALUES ('g1', 'u1', 'PFT 270', '2026-09-01', '2026-06-30', ?, ?)").run(at, at);
    db.prepare("INSERT INTO projects (id, user_id, name, start_date, target_date, created_at, updated_at) VALUES ('p1', 'u1', 'Q4 UMT', '2026-10-01', '2026-12-31', ?, ?)").run(at, at);
  });
  try {
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 26 && m.name === '026_record_timeframes'));
    const columns = (table: string) => (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>).map((c) => c.name);
    for (const table of ['activities', 'trainings']) for (const column of ['end_date', 'start_time', 'end_time', 'ongoing']) assert.ok(columns(table).includes(column), `${table}.${column}`);
    assert.ok(columns('awards').includes('period_start'));
    // Every entry already written is the single day it was, not going on, an award its date alone.
    assert.deepEqual({ ...(db.prepare("SELECT date, end_date, start_time, end_time, ongoing FROM activities WHERE id = 'a1'").get() as object) }, { date: '2026-05-01', end_date: null, start_time: null, end_time: null, ongoing: 0 });
    assert.deepEqual({ ...(db.prepare("SELECT date, ongoing FROM trainings WHERE id = 't1'").get() as object) }, { date: '2026-03-13', ongoing: 0 });
    assert.deepEqual({ ...(db.prepare("SELECT period_start, date FROM awards WHERE id = 'w1'").get() as object) }, { period_start: null, date: '2026-06-30' });
    // The goal out of order is kept as it was, and counted.
    assert.deepEqual({ ...(db.prepare("SELECT period_start, period_end FROM goals WHERE id = 'g1'").get() as object) }, { period_start: '2026-09-01', period_end: '2026-06-30' });
    const counted = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'timeframe_violations'").get() as { value: string }).value);
    assert.deepEqual(counted.found, { goals: 1 });
    // From here, nothing is written out of order, on any record type; a change that leaves the dates alone still is.
    const triggers = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%_timeframe_%'").all() as Array<{ name: string }>).map((t) => t.name);
    // 031 adds duty to the same rule (ADR-0023).
    assert.equal(triggers.length, 16, triggers.join(', '));
    assert.ok(triggers.includes('duties_timeframe_written') && triggers.includes('duties_timeframe_changed'));
    db.prepare("UPDATE goals SET title = 'PFT 275' WHERE id = 'g1'").run();
    assert.throws(() => db.prepare("UPDATE goals SET period_end = '2026-07-31' WHERE id = 'g1'").run(), /timeframe: a record in goals/);
    db.prepare("UPDATE goals SET period_end = '2026-12-31' WHERE id = 'g1'").run();
    assert.throws(() => db.prepare("UPDATE projects SET target_date = '2026-09-30' WHERE id = 'p1'").run(), /timeframe:/);
    assert.throws(() => db.prepare("UPDATE activities SET end_date = '2026-04-30' WHERE id = 'a1'").run(), /timeframe:/);
    assert.throws(() => db.prepare("UPDATE trainings SET start_time = '7:30' WHERE id = 't1'").run(), /CHECK constraint/, 'a time is kept as HH:MM');
    db.prepare("UPDATE trainings SET start_time = '07:30', end_date = '2026-03-14' WHERE id = 't1'").run();
    db.close();
  } finally { cleanup(); }
});

test('029 adds error reports, empty, and keeps a report, its type and its file in one Unit Instance from the start', () => {
  const { path, cleanup } = atVersion(28, (db) => {
    // The database as it was before 029: no error report tables.
    for (const table of ['error_snapshot_rows', 'error_snapshots', 'error_report_types']) db.exec(`DROP TABLE ${table}`);
  });
  try {
    let db = openDatabase(path);
    const trail = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND (tbl_name LIKE 'error_%' OR name LIKE '%snapshots%') ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    assert.ok(migrationHistory(db).some((m) => m.id === 29 && m.name === '029_error_report_snapshots'));
    for (const table of ['error_report_types', 'error_snapshots', 'error_snapshot_rows']) {
      assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0, `${table} starts empty: the standard types are given when a Unit Instance first opens its error reports`);
    }
    const triggers = trail();
    for (const name of ['error_snapshots_same_org', 'error_report_types_snapshots_same_org', 'source_files_snapshots_same_org', 'error_snapshots_filed', 'error_snapshots_withdrawn', 'error_snapshots_append_only_delete']) {
      assert.ok(triggers.includes(name), name);
    }
    assert.deepEqual(instanceBoundaryViolations(db), {});
    db.close();
    // A second boot changes nothing.
    db = openDatabase(path);
    assert.deepEqual(trail(), triggers);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('030 adds guidance on file for the case diagnoser, empty, kept in one Unit Instance and never edited or removed', () => {
  const { path, cleanup } = atVersion(29, (db) => {
    // The database as it was before 030: no guidance on file.
    db.exec('DROP TABLE case_guidance');
  });
  try {
    let db = openDatabase(path);
    const trail = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND (tbl_name = 'case_guidance' OR name LIKE '%guidance%') ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    assert.ok(migrationHistory(db).some((m) => m.id === 30 && m.name === '030_case_guidance'));
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM case_guidance').get() as { n: number }).n, 0, 'nothing is on file until somebody puts it there: Vantage keeps no policy of its own');
    const triggers = trail();
    for (const name of ['case_guidance_same_org', 'work_items_guidance_same_org', 'case_guidance_recorded', 'case_guidance_retired', 'case_guidance_append_only_delete']) {
      assert.ok(triggers.includes(name), name);
    }
    assert.deepEqual(instanceBoundaryViolations(db), {});
    db.close();
    // A second boot changes nothing.
    db = openDatabase(path);
    assert.deepEqual(trail(), triggers);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('031 adds duty records, empty, widens the move history to name duty with every row kept in order, and keeps duty in one Unit Instance', () => {
  const at = '2026-10-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(30, (db) => {
    // The database as it was before 031: no duty records, and a move history that names three record types.
    db.exec('DROP TABLE duties');
    const lineage = /CREATE TABLE IF NOT EXISTS record_lineage \([\s\S]*?\n\);/.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'))![0];
    db.exec('DROP TABLE record_lineage');
    db.exec(lineage.replaceAll(", 'duties')", ')'));
    assert.ok(!(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'record_lineage'").get() as { sql: string }).sql.includes('duties'));
    for (const index of ['CREATE INDEX idx_record_lineage_to ON record_lineage(to_table, to_id, at)', 'CREATE INDEX idx_record_lineage_from ON record_lineage(from_table, from_id)']) db.exec(index);
    // Two Unit Instances, each with its top unit; an organization and its top unit name each other.
    db.pragma('foreign_keys = OFF');
    const org = db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, '{}', ?, ?)");
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES (?, ?, ?, NULL, ?, ?)');
    for (const id of ['G8', 'G1']) { org.run(id, id, id, id, at, at); unit.run(id, id, id, id, at); }
    db.pragma('foreign_keys = ON');
    db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'x', 'Sam', 'Marine', ?, ?)").run(at, at);
    const move = db.prepare("INSERT INTO record_lineage (rowid, id, user_id, unit_id, from_table, from_id, to_table, to_id, snapshot, method, moved_by, at) VALUES (?, ?, 'u1', 'G8', ?, ?, ?, ?, '{}', ?, 'u1', ?)");
    move.run(7, 'l1', 'activities', 'a1', 'awards', 'w1', 'move', at);
    move.run(3, 'l2', 'awards', 'w1', 'activities', 'a1', 'undo', at);
    db.prepare("INSERT INTO duty_types (id, org_id, code, name, active, created_at, updated_at) VALUES ('t8', 'G8', 'DNCO', 'Duty NCO', 1, ?, ?), ('t1', 'G1', 'DNCO', 'Duty NCO', 1, ?, ?)").run(at, at, at, at);
  });
  try {
    let db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 31 && m.name === '031_duty_records'));
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM duties').get() as { n: number }).n, 0, 'nothing moves to duty on an upgrade');
    const lineageSql = () => (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'record_lineage'").get() as { sql: string }).sql;
    assert.match(lineageSql(), /'duties'/);
    assert.deepEqual(db.prepare('SELECT rowid AS r, id, from_table, to_table, method FROM record_lineage ORDER BY rowid').all().map((r) => ({ ...(r as object) })),
      [{ r: 3, id: 'l2', from_table: 'awards', to_table: 'activities', method: 'undo' }, { r: 7, id: 'l1', from_table: 'activities', to_table: 'awards', method: 'move' }], 'every row, with its order');
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'record_lineage' AND name LIKE 'idx_%' ORDER BY name").all() as Array<{ name: string }>).map((i) => i.name);
    assert.deepEqual(indexes, ['idx_record_lineage_from', 'idx_record_lineage_to', 'idx_record_lineage_user']);
    db.prepare("INSERT INTO record_lineage (id, user_id, unit_id, from_table, from_id, to_table, to_id, snapshot, method, moved_by, at) VALUES ('l3', 'u1', 'G8', 'activities', 'a2', 'duties', 'd1', '{}', 'move', 'u1', ?)").run(at);
    assert.throws(() => db.prepare("INSERT INTO record_lineage (id, user_id, from_table, from_id, to_table, to_id, snapshot, method, moved_by, at) VALUES ('l4', 'u1', 'activities', 'a3', 'tasks', 't9', '{}', 'move', 'u1', ?)").run(at), /CHECK constraint/);

    const triggers = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND (tbl_name = 'duties' OR name LIKE 'duty_types_duties%') ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const found = triggers();
    for (const name of ['duties_same_org_insert', 'duties_same_org_update', 'duty_types_duties_same_org', 'duties_timeframe_written', 'duties_timeframe_changed']) assert.ok(found.includes(name), name);
    const duty = db.prepare("INSERT INTO duties (id, user_id, unit_id, duty_type_id, date, start_time, end_date, end_time, hours, days, submitted_at, created_at, updated_at) VALUES (?, 'u1', 'G8', ?, '2026-09-01', '08:00', ?, '16:00', 8, 1, ?, ?, ?)");
    duty.run('d1', 't8', '2026-09-01', at, at, at);
    assert.throws(() => duty.run('d2', 't1', '2026-09-01', at, at, at), /cross_instance/, 'a G-1 type on G-8 duty');
    assert.throws(() => duty.run('d3', 't8', '2026-08-31', at, at, at), /timeframe:/, 'it ends after it begins');
    assert.deepEqual(instanceBoundaryViolations(db), {});
    db.close();
    // A second boot changes nothing.
    db = openDatabase(path);
    assert.deepEqual(triggers(), found);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM record_lineage').get() as { n: number }).n, 3);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('032 gives duty its override columns and review history, hands the standard SNCO and SNCOIC roles the review permissions they could already use, and changes no duty', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const WAS = { snco: 0, sncoic: 0 };
  const { path, cleanup } = atVersion(31, (db) => {
    // The database as it was before 032: duty with no override columns, no review history and no index for the queue.
    db.exec('DROP TABLE duty_reviews');
    db.exec('DROP INDEX idx_duties_review');
    for (const column of ['points_overridden_at', 'points_overridden_by', 'points_override_reason']) db.exec(`ALTER TABLE duties DROP COLUMN ${column}`);
    assert.ok(!(db.prepare('PRAGMA table_info(duties)').all() as Array<{ name: string }>).some((c) => c.name.startsWith('points_over')));
    db.pragma('foreign_keys = OFF');
    const org = db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, '{}', ?, ?)");
    const unit = db.prepare('INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES (?, ?, ?, NULL, ?, ?)');
    for (const id of ['G8', 'G1']) { org.run(id, id, id, id, at, at); unit.run(id, id, id, id, at); }
    db.pragma('foreign_keys = ON');
    db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'x', 'Sam', 'Marine', ?, ?), ('u2', 'u2', 'x', 'Lee', 'Reviewer', ?, ?)").run(at, at, at, at);
    // The standard roles as Vantage seeded them before 032, and what units have made of them since.
    const P = PERMISSIONS;
    const fire = P.VIEW_UNIT | P.VIEW_RECORDS | P.VIEW_MEMBER_DETAIL | P.COUNSEL | P.EDIT_WORK;
    WAS.snco = fire | P.MANAGE_RECORDS | P.VIEW_AUDIT | P.EXPORT_DATA | P.REASSIGN_WORK;
    WAS.sncoic = WAS.snco | P.MANAGE_MEMBERS | P.MANAGE_ROLES | P.MANAGE_UNITS;
    const role = db.prepare('INSERT INTO roles (id, unit_id, key, name, permissions, position, is_system, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    role.run('g8-marine', 'G8', 'marine', 'Marine', P.VIEW_UNIT, 0, 1, at);
    role.run('g8-ftl', 'G8', 'fire-team-leader', 'Fire Team Leader', fire, 30, 1, at);
    role.run('g8-snco', 'G8', 'snco', 'SNCO', WAS.snco, 40, 1, at);
    role.run('g8-sncoic', 'G8', 'sncoic', 'SNCOIC', WAS.sncoic, 60, 1, at);
    role.run('g8-leader', 'G8', 'unit-leader', 'Unit Leader', P.ADMINISTRATOR, 100, 1, at);
    // G-1 cut its standard roles back: its SNCO no longer counsels, and its SNCOIC no longer corrects others' records.
    role.run('g1-snco', 'G1', 'snco', 'SNCO', WAS.snco & ~P.COUNSEL, 40, 1, at);
    role.run('g1-sncoic', 'G1', 'sncoic', 'SNCOIC', WAS.sncoic & ~P.MANAGE_RECORDS, 60, 1, at);
    // A role a unit made itself, with everything an SNCO has: it is the unit's to change.
    role.run('g8-own', 'G8', null, 'Admin Chief', WAS.sncoic, 50, 0, at);
    role.run('g8-own-keyed', 'G8', 'snco', 'A copy somebody named snco', WAS.snco, 45, 0, at);
    db.prepare("INSERT INTO duty_types (id, org_id, code, name, active, created_at, updated_at) VALUES ('t8', 'G8', 'DNCO', 'Duty NCO', 1, ?, ?)").run(at, at);
    db.prepare("INSERT INTO duty_scoring_policies (id, org_id, version, effective_from, policy, note, created_by, created_at) VALUES ('p8', 'G8', 1, '2026-01-01', '{}', 'First', 'u2', ?)").run(at);
    const duty = db.prepare(`INSERT INTO duties (id, user_id, unit_id, duty_type_id, date, start_time, end_date, end_time, hours, days, submitted_at, approval_status, reviewed_by, reviewed_at, review_reason, approved_points,
      scoring_policy_id, scoring_version, calculated_points, version, created_at, updated_at) VALUES (?, 'u1', 'G8', 't8', ?, '08:00', ?, '16:00', 8, 1, ?, ?, ?, ?, ?, ?, 'p8', 1, 3, ?, ?, ?)`);
    duty.run('d-wait', '2026-09-01', '2026-09-01', at, 'pending', null, null, null, null, 1, at, at);
    // Decided by hand before there was a review: it stays exactly as it was.
    duty.run('d-ok', '2026-09-02', '2026-09-02', at, 'approved', 'u2', at, null, 7, 4, at, at);
    duty.run('d-no', '2026-09-03', '2026-09-03', at, 'rejected', 'u2', at, 'Not on the roster.', null, 2, at, at);
  });
  try {
    let db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 32 && m.name === '032_duty_review'));
    const columns = (db.prepare('PRAGMA table_info(duties)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(columns.slice(-3), ['points_override_reason', 'points_overridden_by', 'points_overridden_at'], 'added last, in the order a new database has them');
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
    assert.deepEqual(columns, (fresh.prepare('PRAGMA table_info(duties)').all() as Array<{ name: string }>).map((c) => c.name), 'an upgraded database and a new one have the same duty columns in the same order');
    fresh.close();
    assert.ok((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_duties_review'").get()));

    // No duty is changed: not its status, its points, the version it was scored under, or its edit version.
    const duties = db.prepare('SELECT id, approval_status, approved_points, calculated_points, scoring_version, scoring_policy_id, reviewed_by, review_reason, version, points_override_reason, points_overridden_by, points_overridden_at FROM duties ORDER BY id').all().map((r) => ({ ...(r as object) }));
    const untouched = { calculated_points: 3, scoring_version: 1, scoring_policy_id: 'p8', points_override_reason: null, points_overridden_by: null, points_overridden_at: null };
    assert.deepEqual(duties, [
      { id: 'd-no', approval_status: 'rejected', approved_points: null, reviewed_by: 'u2', review_reason: 'Not on the roster.', version: 2, ...untouched },
      { id: 'd-ok', approval_status: 'approved', approved_points: 7, reviewed_by: 'u2', review_reason: null, version: 4, ...untouched },
      { id: 'd-wait', approval_status: 'pending', approved_points: null, reviewed_by: null, review_reason: null, version: 1, ...untouched },
    ].map((d) => Object.fromEntries(Object.keys(duties[0]).map((k) => [k, (d as Record<string, unknown>)[k]]))));
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM duty_reviews').get() as { n: number }).n, 0, 'no history is made up for what was decided before');

    // The standard roles: what the template now gives them, and only where the role could already do that work.
    const bits = (id: string) => (db.prepare('SELECT permissions FROM roles WHERE id = ?').get(id) as { permissions: number }).permissions;
    const P = PERMISSIONS;
    assert.equal(bits('g8-snco'), WAS.snco | P.REVIEW_DUTY, 'the SNCO reviews duty');
    assert.equal(bits('g8-sncoic'), WAS.sncoic | P.REVIEW_DUTY | P.OVERRIDE_DUTY_POINTS, 'the SNCOIC reviews it and may set its points');
    assert.equal(bits('g1-snco'), WAS.snco & ~P.COUNSEL, 'an SNCO role cut back from counseling gains nothing');
    assert.equal(bits('g1-sncoic'), (WAS.sncoic & ~P.MANAGE_RECORDS) | P.REVIEW_DUTY, 'an SNCOIC role that no longer corrects records reviews, and does not override');
    assert.equal(bits('g8-own'), WAS.sncoic, 'a role the unit made is the unit’s to change');
    assert.equal(bits('g8-own-keyed'), WAS.snco, 'whatever it is called');
    assert.equal(bits('g8-marine'), P.VIEW_UNIT);
    assert.equal(bits('g8-ftl') & (P.REVIEW_DUTY | P.OVERRIDE_DUTY_POINTS), 0, 'a fire team leader does not review');
    assert.equal(bits('g8-leader'), P.ADMINISTRATOR);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM roles WHERE permissions & ? != 0').get(P.APPROVE_OWN_DUTY) as { n: number }).n, 0, 'no role is given approval of one’s own duty');

    // The check a new database has is on the upgraded one: an override is whole, and only on approved duty.
    const now = '2026-11-02T00:00:00.000Z';
    assert.throws(() => db.prepare("UPDATE duties SET points_overridden_at = ? WHERE id = 'd-ok'").run(now), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE duties SET points_overridden_at = ?, points_overridden_by = 'u2', points_override_reason = 'x' WHERE id = 'd-wait'").run(now), /CHECK constraint/);
    db.prepare("UPDATE duties SET approved_points = 5, points_overridden_at = ?, points_overridden_by = 'u2', points_override_reason = 'Short notice.' WHERE id = 'd-ok'").run(now);

    // The review history, kept as written and inside its duty's Unit Instance.
    const triggers = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND (tbl_name = 'duty_reviews' OR name = 'duties_reviews_same_org') ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const found = triggers();
    assert.deepEqual(found, ['duties_reviews_same_org', 'duty_reviews_reason_kept', 'duty_reviews_recorded', 'duty_reviews_same_org_insert']);
    const line = db.prepare("INSERT INTO duty_reviews (id, duty_id, unit_id, actor_id, event, from_status, to_status, reason, calculated_points, approved_points, scoring_version, override, by_owner, created_at) VALUES (?, 'd-ok', ?, 'u2', 'points_changed', 'approved', 'approved', 'Short notice.', 3, 5, 1, 1, 0, ?)");
    line.run('v1', 'G8', now);
    assert.throws(() => line.run('v2', 'G1', now), /cross_instance/, 'a review in another Unit Instance than its duty');
    assert.throws(() => db.prepare("UPDATE duty_reviews SET approved_points = 9 WHERE id = 'v1'").run(), /kept as it was written/);
    assert.throws(() => db.prepare("UPDATE duties SET unit_id = 'G1' WHERE id = 'd-ok'").run(), /cross_instance/, 'reviewed duty stays in its Unit Instance');
    assert.deepEqual(instanceBoundaryViolations(db), {});
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    // A unit that takes the permission out of its SNCO role afterwards is not handed it again: the migration runs once.
    db.prepare("UPDATE roles SET permissions = permissions & ? WHERE id = 'g8-snco'").run(~P.REVIEW_DUTY);
    db.close();

    db = openDatabase(path);
    assert.equal(bits('g8-snco'), WAS.snco, 'a second boot does not hand it back');
    assert.equal(bits('g8-sncoic'), WAS.sncoic | P.REVIEW_DUTY | P.OVERRIDE_DUTY_POINTS);
    assert.deepEqual(triggers(), found);
    assert.deepEqual((db.prepare('PRAGMA table_info(duties)').all() as Array<{ name: string }>).map((c) => c.name), columns);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM duty_reviews').get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT approved_points FROM duties WHERE id = 'd-ok'").get() as { approved_points: number }).approved_points, 5);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('033 gives a file its evidence type and description, empty on every file already attached, and changes no file', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const KEPT = 'id, record_table, record_id, uploaded_by, unit_id, original_name, mime_type, size_bytes, sha256, hex(content) AS content, created_at, deleted_at';
  let before: unknown[] = [];
  const { path, cleanup } = atVersion(32, (db) => {
    // The database as it was before 033: files that do not say what they are evidence of, nor what a scan said of them.
    for (const column of ['scan_status', 'description', 'kind']) db.exec(`ALTER TABLE attachments DROP COLUMN ${column}`);
    const had = (db.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.ok(!had.includes('kind') && !had.includes('description'));
    db.pragma('foreign_keys = OFF');
    db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES ('G8', 'G8', 'G-8', 'active', 'G8', '{}', ?, ?)").run(at, at);
    db.prepare("INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES ('G8', 'G8', 'G-8 Comptroller', NULL, 'G8', ?)").run(at);
    db.pragma('foreign_keys = ON');
    db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'x', 'Ana', 'Diaz', ?, ?)").run(at, at);
    db.prepare("INSERT INTO trainings (id, user_id, unit_id, visibility, date, title, created_at, updated_at) VALUES ('t1', 'u1', 'G8', 'unit', '2026-05-01', 'Corporals Course', ?, ?)").run(at, at);
    db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, date, title, created_at, updated_at) VALUES ('a1', 'u1', NULL, 'private', '2026-05-02', 'Private entry', ?, ?)").run(at, at);
    const file = db.prepare('INSERT INTO attachments (id, record_table, record_id, uploaded_by, unit_id, original_name, mime_type, size_bytes, sha256, content, created_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    // A certificate whose name says so: its type is still not guessed.
    file.run('f-cert', 'trainings', 't1', 'u1', 'G8', 'certificate.pdf', 'application/pdf', 9, 'h1', Buffer.from('%PDF-1.7\n'), at, null);
    file.run('f-note', 'activities', 'a1', 'u1', null, 'roster.txt', 'text/plain', 4, 'h2', Buffer.from('note'), at, null);
    // One in the recycle bin keeps its place there.
    file.run('f-gone', 'trainings', 't1', 'u1', 'G8', 'transcript.pdf', 'application/pdf', 9, 'h3', Buffer.from('%PDF-1.4\n'), at, at);
    before = db.prepare(`SELECT ${KEPT} FROM attachments ORDER BY id`).all().map((r) => ({ ...(r as object) }));
  });
  try {
    let db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 33 && m.name === '033_attachment_evidence'));
    const columns = (db.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(columns.slice(-3), ['kind', 'description', 'scan_status'], 'added last, in the order a new database has them');
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
    assert.deepEqual(columns, (fresh.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>).map((c) => c.name), 'an upgraded database and a new one have the same file columns in the same order');
    fresh.close();

    // Every file is kept exactly as it was, and none is given a type or a description it never had.
    assert.deepEqual(db.prepare(`SELECT ${KEPT} FROM attachments ORDER BY id`).all().map((r) => ({ ...(r as object) })), before);
    assert.equal(before.length, 3);
    assert.deepEqual(db.prepare('SELECT id, kind, description FROM attachments ORDER BY id').all().map((r) => ({ ...(r as object) })),
      ['f-cert', 'f-gone', 'f-note'].map((id) => ({ id, kind: null, description: null })));

    // The checks a new database has are on the upgraded one.
    assert.throws(() => db.prepare("UPDATE attachments SET kind = 'diploma' WHERE id = 'f-cert'").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE attachments SET description = ? WHERE id = 'f-cert'").run('x'.repeat(501)), /CHECK constraint/);
    db.prepare("UPDATE attachments SET kind = 'certificate', description = ? WHERE id = 'f-cert'").run('x'.repeat(500));
    // The type is not tied to the record type: a file follows an entry that moves to another one (ADR-0015).
    db.prepare("UPDATE attachments SET kind = 'roster' WHERE id = 'f-note'").run();
    assert.deepEqual(instanceBoundaryViolations(db), {});
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();

    // A second boot adds nothing and clears nothing.
    db = openDatabase(path);
    assert.equal(migrationHistory(db).filter((m) => m.id === 33).length, 1);
    assert.deepEqual((db.prepare('PRAGMA table_info(attachments)').all() as Array<{ name: string }>).map((c) => c.name), columns);
    assert.deepEqual(db.prepare("SELECT kind, length(description) AS n FROM attachments WHERE id = 'f-cert'").get(), { kind: 'certificate', n: 500 });
    assert.equal((db.prepare("SELECT kind FROM attachments WHERE id = 'f-note'").get() as { kind: string }).kind, 'roster');
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('035 makes every counseling already written final at revision 1, adds its amendment history, and changes no counseling', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const KEPT = 'id, user_id, counselor_id, counselor_name, unit_id, visibility, date, type, summary, strengths, improvements, goals_set, follow_up_date, acknowledged_at, version, frozen_at, deleted_at, created_at, updated_at';
  let before: unknown[] = [];
  const { path, cleanup } = atVersion(34, (db) => {
    // The database as it was before 035: counselings with no stage, revision or finalization, and no amendment history.
    db.exec('DROP TABLE counseling_revisions');
    db.pragma('foreign_keys = OFF');
    db.exec(`CREATE TABLE counselings_pre (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), counselor_id TEXT REFERENCES users(id), counselor_name TEXT,
      unit_id TEXT REFERENCES units(id), visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')), date TEXT,
      type TEXT NOT NULL DEFAULT 'monthly', summary TEXT NOT NULL, strengths TEXT, improvements TEXT, goals_set TEXT, follow_up_date TEXT,
      acknowledged_at TEXT, version INTEGER NOT NULL DEFAULT 1, frozen_at TEXT, deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    db.exec('DROP TABLE counselings');
    db.exec('ALTER TABLE counselings_pre RENAME TO counselings');
    db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES ('G8', 'G8', 'G-8', 'active', 'G8', '{}', ?, ?)").run(at, at);
    db.prepare("INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES ('G8', 'G8', 'G-8 Comptroller', NULL, 'G8', ?)").run(at);
    db.pragma('foreign_keys = ON');
    const user = db.prepare('INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    user.run('u1', 'u1', 'x', 'Ana', 'Diaz', at, at);
    user.run('u2', 'u2', 'x', 'Ben', 'Cole', at, at);
    const c = db.prepare('INSERT INTO counselings (id, user_id, counselor_id, unit_id, visibility, date, type, summary, acknowledged_at, version, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    // A leader's counseling the Marine acknowledged, one not yet acknowledged, the Marine's own notes, and one in the bin.
    c.run('c-ack', 'u1', 'u2', 'G8', 'unit', '2026-09-01', 'quarterly', 'Read and acknowledged.', at, 2, null, at, at);
    c.run('c-open', 'u1', 'u2', 'G8', 'unit', '2026-10-01', 'monthly', 'Not yet acknowledged.', null, 1, null, at, at);
    c.run('c-own', 'u1', null, null, 'private', '2026-10-02', 'event', 'My own notes.', null, 1, null, at, at);
    c.run('c-gone', 'u1', 'u2', 'G8', 'unit', '2026-08-01', 'monthly', 'Deleted.', null, 1, at, at, at);
    // And one a retention schedule had already anonymized.
    c.run('c-anon', 'u1', 'u2', 'G8', 'unit', '2010-01-04', 'monthly', REDACTED, null, 2, null, at, at);
    db.prepare("UPDATE counselings SET strengths = ?, improvements = ?, goals_set = ?, counselor_name = ? WHERE id = 'c-anon'").run(REDACTED, REDACTED, REDACTED, REDACTED);
    before = db.prepare(`SELECT ${KEPT} FROM counselings ORDER BY id`).all().map((r) => ({ ...(r as object) }));
  });
  try {
    let db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 35 && m.name === '035_counseling_workflow'));
    const columns = (db.prepare('PRAGMA table_info(counselings)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(columns.slice(-5), ['stage', 'revision', 'finalized_at', 'finalized_by', 'particulars'], 'added last, in the order a new database has them');
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
    assert.deepEqual(columns, (fresh.prepare('PRAGMA table_info(counselings)').all() as Array<{ name: string }>).map((c) => c.name), 'an upgraded database and a new one have the same counseling columns in the same order');
    fresh.close();

    // Every counseling is kept exactly as it was: final at revision 1, with no stamp or particulars nobody recorded.
    assert.deepEqual(db.prepare(`SELECT ${KEPT} FROM counselings ORDER BY id`).all().map((r) => ({ ...(r as object) })), before);
    assert.equal(before.length, 5);
    // One already anonymized has its new particulars redacted too, so a retention run counts it as done, not due again.
    assert.deepEqual(db.prepare('SELECT id, stage, revision, finalized_at, finalized_by, particulars FROM counselings ORDER BY id').all().map((r) => ({ ...(r as object) })),
      ['c-ack', 'c-anon', 'c-gone', 'c-open', 'c-own'].map((id) => ({ id, stage: 'final', revision: 1, finalized_at: null, finalized_by: null, particulars: id === 'c-anon' ? REDACTED : null })));
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_counselings_stage'").get());

    // The checks a new database has are on the upgraded one.
    assert.throws(() => db.prepare("UPDATE counselings SET stage = 'pending' WHERE id = 'c-open'").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE counselings SET revision = 0 WHERE id = 'c-open'").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE counselings SET finalized_by = 'nobody' WHERE id = 'c-open'").run(), /FOREIGN KEY/);

    // Its amendment history is append-only: what it kept is never rewritten, only redacted under the retention schedule.
    const kept = db.prepare('INSERT INTO counseling_revisions (id, counseling_id, unit_id, revision, content, finalized_at, acknowledged_at, amended_by, reason, changed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    kept.run('r1', 'c-ack', 'G8', 1, '{"fields":{}}', null, at, 'u2', 'Wrong date', 'date', at);
    assert.throws(() => kept.run('r1b', 'c-ack', 'G8', 1, '{"fields":{}}', null, null, 'u2', 'Twice', 'date', at), /UNIQUE/);
    assert.throws(() => db.prepare("UPDATE counseling_revisions SET reason = 'Rewritten' WHERE id = 'r1'").run(), /kept|amendment|append/i);
    assert.throws(() => db.prepare("UPDATE counseling_revisions SET changed = 'summary' WHERE id = 'r1'").run(), /kept|amendment|append/i);
    db.prepare('UPDATE counseling_revisions SET content = ?, reason = ? WHERE id = ?').run('[redacted under retention schedule]', '[redacted under retention schedule]', 'r1');
    assert.deepEqual(instanceBoundaryViolations(db), {});
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();

    // A second boot adds nothing and clears nothing.
    db = openDatabase(path);
    assert.equal(migrationHistory(db).filter((m) => m.id === 35).length, 1);
    assert.deepEqual((db.prepare('PRAGMA table_info(counselings)').all() as Array<{ name: string }>).map((c) => c.name), columns);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM counseling_revisions').get() as { n: number }).n, 1);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('036 adds a course code, CEUs and what an approved catalog verified to trainings, and the course sources, and changes no training', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const KEPT = 'id, user_id, unit_id, visibility, date, end_date, start_time, end_time, ongoing, title, type, hours, provider, status, notes, version, frozen_at, deleted_at, created_at, updated_at';
  let before: unknown[] = [];
  const { path, cleanup } = atVersion(35, (db) => {
    // The database as it was before 036: trainings with no course code, CEUs or provenance, and no course sources.
    db.pragma('foreign_keys = OFF');
    db.exec('DROP TABLE course_catalog_entries; DROP TABLE course_catalog_loads; DROP TABLE course_sources;');
    db.exec(`CREATE TABLE trainings_pre (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), unit_id TEXT REFERENCES units(id),
      visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')), date TEXT, end_date TEXT,
      start_time TEXT CHECK (start_time IS NULL OR start_time GLOB '[01][0-9]:[0-5][0-9]' OR start_time GLOB '2[0-3]:[0-5][0-9]'),
      end_time TEXT CHECK (end_time IS NULL OR end_time GLOB '[01][0-9]:[0-5][0-9]' OR end_time GLOB '2[0-3]:[0-5][0-9]'),
      ongoing INTEGER NOT NULL DEFAULT 0 CHECK (ongoing IN (0, 1)), title TEXT NOT NULL, type TEXT, hours REAL, provider TEXT,
      status TEXT NOT NULL DEFAULT 'completed', notes TEXT, version INTEGER NOT NULL DEFAULT 1, frozen_at TEXT, deleted_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    db.exec('DROP TABLE trainings');
    db.exec('ALTER TABLE trainings_pre RENAME TO trainings');
    db.pragma('foreign_keys = ON');
    db.prepare('INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', 'u1', 'x', 'Ana', 'Diaz', at, at);
    const t = db.prepare('INSERT INTO trainings (id, user_id, visibility, date, title, type, hours, provider, status, notes, version, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    t.run('t-pme', 'u1', 'private', '2026-03-01', 'Sergeants Course (CDET 8010)', 'pme', 40, 'MarineNet', 'completed', null, 3, null, at, at);
    t.run('t-cert', 'u1', 'private', '2026-04-01', 'Security+', 'certification', null, 'CompTIA', 'completed', 'Renewed.', 1, null, at, at);
    t.run('t-gone', 'u1', 'private', '2026-05-01', 'Deleted course', null, 2, null, 'completed', null, 1, at, at, at);
    before = db.prepare(`SELECT ${KEPT} FROM trainings ORDER BY id`).all().map((r) => ({ ...(r as object) }));
  });
  try {
    let db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 36 && m.name === '036_course_lookup'));
    const columns = (db.prepare('PRAGMA table_info(trainings)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(columns.slice(-5), ['course_code', 'ceus', 'course_entry_id', 'course_verified', 'course_verified_at'], 'added last, in the order a new database has them');
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
    assert.deepEqual(columns, (fresh.prepare('PRAGMA table_info(trainings)').all() as Array<{ name: string }>).map((c) => c.name), 'an upgraded database and a new one have the same training columns in the same order');
    fresh.close();

    // Every training is kept exactly as it was, with no course code, CEUs or verification nobody recorded.
    assert.deepEqual(db.prepare(`SELECT ${KEPT} FROM trainings ORDER BY id`).all().map((r) => ({ ...(r as object) })), before);
    assert.equal(before.length, 3);
    assert.deepEqual(db.prepare('SELECT DISTINCT course_code, ceus, course_entry_id, course_verified, course_verified_at FROM trainings').all().map((r) => ({ ...(r as object) })),
      [{ course_code: null, ceus: null, course_entry_id: null, course_verified: null, course_verified_at: null }]);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_trainings_course_entry'").get());
    for (const table of ['course_sources', 'course_catalog_loads', 'course_catalog_entries']) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0, table);

    // The checks a new database has are on the upgraded one.
    assert.throws(() => db.prepare(`UPDATE trainings SET course_code = '${'X'.repeat(41)}' WHERE id = 't-pme'`).run(), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE trainings SET ceus = -1 WHERE id = 't-pme'").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE trainings SET course_verified = '{}' WHERE id = 't-pme'").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("UPDATE trainings SET course_entry_id = 'nothing', course_verified = '[]', course_verified_at = ? WHERE id = 't-pme'").run(at), /FOREIGN KEY/);
    // Provenance is all or none: an entry, the list and the time together.
    db.prepare("INSERT INTO course_sources (id, name, authority, approval_reference, approved_by, approved_on, recorded_by, recorded_at) VALUES ('s1', 'MarineNet', 'TECOM', 'Memo 1', 'Director', '2026-10-01', 'u1', ?)").run(at);
    db.prepare("INSERT INTO course_catalog_loads (id, source_id, status, as_of, file_name, file_sha256, byte_size, entry_count, preview, staged_by, staged_at, applied_by, applied_at) VALUES ('l1', 's1', 'current', '2026-10-01', 'c.csv', ?, 10, 1, '{}', 'u1', ?, 'u1', ?)").run('a'.repeat(64), at, at);
    db.prepare("INSERT INTO course_catalog_entries (id, load_id, line, code, code_key, name, hours) VALUES ('e1', 'l1', 2, 'CDET 8010', 'CDET8010', 'Sergeants Course', 40)").run();
    assert.throws(() => db.prepare("UPDATE trainings SET course_entry_id = 'e1' WHERE id = 't-pme'").run(), /CHECK constraint/);
    db.prepare(`UPDATE trainings SET course_code = 'CDET 8010', course_entry_id = 'e1', course_verified = '["code","hours"]', course_verified_at = ? WHERE id = 't-pme'`).run(at);
    // What a catalog listed is never changed, and an applied one is never removed.
    assert.throws(() => db.prepare("UPDATE course_catalog_entries SET name = 'Other' WHERE id = 'e1'").run(), /never changed/);
    assert.throws(() => db.prepare("DELETE FROM course_catalog_entries WHERE id = 'e1'").run(), /kept/);
    assert.throws(() => db.prepare("UPDATE course_catalog_loads SET status = 'staged' WHERE id = 'l1'").run(), /never back/);
    assert.throws(() => db.prepare("UPDATE course_sources SET authority = 'Other' WHERE id = 's1'").run(), /never changed/);
    assert.throws(() => db.prepare("DELETE FROM course_sources WHERE id = 's1'").run(), /never removed/);
    assert.deepEqual(instanceBoundaryViolations(db), {});
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();

    // A second boot adds nothing and clears nothing.
    db = openDatabase(path);
    assert.equal(migrationHistory(db).filter((m) => m.id === 36).length, 1);
    assert.deepEqual((db.prepare('PRAGMA table_info(trainings)').all() as Array<{ name: string }>).map((c) => c.name), columns);
    assert.equal((db.prepare("SELECT course_entry_id FROM trainings WHERE id = 't-pme'").get() as { course_entry_id: string }).course_entry_id, 'e1');
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('037 adds the saved forms table, empty, and changes no draft that was already kept anywhere', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(36, (db) => {
    db.exec('DROP TABLE form_drafts');
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u2', 'u2', 'u2@example.mil', 'x', 'Dos', 'Two', ?, ?)").run(at, at);
    db.prepare("INSERT INTO record_drafts (id, user_id, title, facts, wording, created_at, updated_at) VALUES ('rd1', 'u1', 'From a case', '[]', 'Worded', ?, ?)").run(at, at);
    db.prepare("INSERT INTO counselings (id, user_id, counselor_id, stage, date, type, summary, visibility, created_at, updated_at) VALUES ('c1', 'u2', 'u1', 'draft', '2026-10-01', 'event', 'Not final', 'private', ?, ?)").run(at, at);
    db.prepare("INSERT INTO report_drafts (id, user_id, subject_id, title, period_start, period_end, created_at, updated_at) VALUES ('r1', 'u1', 'u1', 'Q3', '2026-07-01', '2026-09-30', ?, ?)").run(at, at);
    db.prepare("INSERT INTO threads (id, owner_id, subject, state, created_at, updated_at) VALUES ('t1', 'u1', 'Unsent', 'draft', ?, ?)").run(at, at);
  });
  try {
    const KEPT = ['record_drafts', 'counselings', 'report_drafts', 'threads'];
    const raw = new Database(path, { readonly: true });
    const kept = KEPT.map((t) => raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all());
    raw.close();
    let db = openDatabase(path);
    assert.deepEqual(KEPT.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()), kept, 'every draft kept elsewhere is byte for byte as it was');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM form_drafts').get() as { n: number }).n, 0);
    assert.ok(migrationHistory(db).some((m) => m.id === 37 && m.name === '037_form_drafts'));
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
    const columns = (d: Database.Database) => (d.prepare('PRAGMA table_info(form_drafts)').all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(columns(db), columns(fresh), 'the same columns, in the same order, as a new database');
    fresh.close();
    // The checks hold: an object payload, a Marine and a unit together, only for the two kinds about someone else.
    const insert = (id: string, kind: string, subject: string | null, unit: string | null, payload = '{}') =>
      db.prepare('INSERT INTO form_drafts (id, user_id, kind, subject_id, unit_id, title, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, 'u1', kind, subject, unit, 'A draft', payload, at, at);
    insert('f1', 'goal', null, null);
    assert.throws(() => insert('f2', 'goal', null, null, '[]'), /CHECK/);
    assert.throws(() => insert('f3', 'goal', 'u2', 'G8'), /CHECK/);
    assert.throws(() => insert('f4', 'personnel_change', null, null), /CHECK/);
    assert.throws(() => insert('f5', 'counseling', null, null), /CHECK/);
    db.prepare('DELETE FROM form_drafts').run();
    assert.deepEqual(instanceBoundaryViolations(db), {});
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();

    db = openDatabase(path);
    assert.equal(migrationHistory(db).filter((m) => m.id === 37).length, 1, 'a second boot runs it once');
    assert.deepEqual(KEPT.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()), kept, 'and after a second boot');
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    assert.ok(SCHEMA_VERSION >= 37);
    db.close();
  } finally { cleanup(); }
});

test('038 types every comment, gives every notice its record and Unit Instance, clears the words old notices quoted, keeps what was said on a counseling before it was final between its two people, and removes no row', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const finalizedAt = '2026-10-15T00:00:00.000Z';
  const { path, cleanup } = atVersion(37, (db) => {
    // The database as it was before 038: notices with no Unit Instance, record, actor or count, and comments with no kind,
    // addressee, state, request, closing or privacy.
    db.exec('DROP TABLE notifications; DROP TABLE comments;');
    db.exec(`CREATE TABLE notifications (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, message TEXT,
      action_url TEXT, dedupe_key TEXT, read_at TEXT, created_at TEXT NOT NULL)`);
    db.exec('CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC)');
    db.exec('CREATE UNIQUE INDEX idx_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL');
    db.exec(`CREATE TABLE comments (
      id TEXT PRIMARY KEY, record_table TEXT NOT NULL, record_id TEXT NOT NULL, author_id TEXT NOT NULL REFERENCES users(id),
      unit_id TEXT REFERENCES units(id), body TEXT NOT NULL, mentions TEXT NOT NULL DEFAULT '[]', edited_at TEXT, deleted_at TEXT,
      created_at TEXT NOT NULL)`);
    db.exec('CREATE INDEX idx_comments_record ON comments(record_table, record_id, created_at)');
    db.exec('CREATE INDEX idx_comments_author ON comments(author_id, created_at DESC)');
    db.pragma('foreign_keys = OFF');
    db.prepare("INSERT INTO organizations (id, slug, name, status, root_unit_id, settings, created_at, updated_at) VALUES ('G8', 'G8', 'G-8', 'active', 'G8', '{}', ?, ?)").run(at, at);
    db.prepare("INSERT INTO units (id, code, name, parent_id, org_id, created_at) VALUES ('G8', 'G8', 'G-8 Comptroller', NULL, 'G8', ?)").run(at);
    db.pragma('foreign_keys = ON');
    const user = db.prepare('INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    user.run('u1', 'u1', 'x', 'Ana', 'Diaz', at, at); // the Marine
    user.run('u2', 'u2', 'x', 'Ben', 'Cole', at, at); // the leader who counsels her
    db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, date, title, created_at, updated_at) VALUES ('a1', 'u1', 'G8', 'unit', '2026-10-01', 'Reconciled the UMT list', ?, ?)").run(at, at);
    db.prepare("INSERT INTO trainings (id, user_id, unit_id, visibility, date, title, created_at, updated_at) VALUES ('t1', 'u1', 'G8', 'unit', '2026-10-02', 'Fiscal law', ?, ?)").run(at, at);
    db.prepare("INSERT INTO work_items (id, unit_id, owner_id, natural_key, row_hash, title, created_at, updated_at) VALUES ('w1', 'G8', 'u2', 'k1', 'h1', 'UMT 1', ?, ?)").run(at, at);
    const counseling = db.prepare("INSERT INTO counselings (id, user_id, counselor_id, unit_id, visibility, date, type, summary, stage, finalized_at, finalized_by, created_at, updated_at) VALUES (?, 'u1', 'u2', 'G8', 'unit', '2026-10-01', 'monthly', ?, ?, ?, ?, ?, ?)");
    counseling.run('c-final', 'Final.', 'final', finalizedAt, 'u2', at, at);
    counseling.run('c-draft', 'Still a draft.', 'draft', null, null, at, at);
    const comment = db.prepare('INSERT INTO comments (id, record_table, record_id, author_id, unit_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    comment.run('k-act', 'activities', 'a1', 'u2', 'G8', 'Good work, @u1.', '2026-10-05T00:00:00.000Z');
    // Said on a counseling shared for review, before it was final; after it was final; and on one still a draft.
    comment.run('k-before', 'counselings', 'c-final', 'u1', 'G8', 'Can we change the date?', '2026-10-10T00:00:00.000Z');
    comment.run('k-after', 'counselings', 'c-final', 'u1', 'G8', 'Read and understood.', '2026-10-20T00:00:00.000Z');
    comment.run('k-draft', 'counselings', 'c-draft', 'u2', 'G8', 'A note while I write it.', '2026-10-21T00:00:00.000Z');
    const notice = db.prepare('INSERT INTO notifications (id, user_id, kind, title, message, action_url, dedupe_key, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    notice.run('n-comment', 'u1', 'comment_added', 'Ben Cole commented on your record', 'Good work, @u1.', '/records/a1', 'comment-owner:k-act:u1', null, at);
    notice.run('n-mention', 'u1', 'comment_mention', 'Ben Cole mentioned you', 'See the fiscal law notes, @u1.', '/records/trainings/t1', 'comment-mention:k-t:u1', at, at);
    notice.run('n-duty', 'u1', 'duty', 'Duty recorded for you', 'Ben Cole recorded Guard on 2026-10-01 for you.', '/record/duty?open=d1', 'duty:d1', null, at);
    notice.run('n-counseling', 'u1', 'counseling', 'A counseling is ready for you', null, '/career/counseling?open=c-final', null, null, at);
    notice.run('n-handoff', 'u2', 'work_assigned', 'A case was handed to you', 'Please finish this by Friday.', '/work/items/w1', null, null, at);
    // The demonstration's old notice about work, and a leader's message to the unit, which may keep its words.
    notice.run('n-demo', 'u1', 'work', 'Twelve UMTs are waiting to be claimed', 'FY26 Q4 2-Way UMT review', '/work', null, null, at);
    notice.run('n-unit', 'u1', 'unit', 'A message from your leader', 'Formation at 0700.', '/org', null, null, at);
  });
  try {
    const OLD_COMMENT = 'id, record_table, record_id, author_id, unit_id, body, mentions, edited_at, deleted_at, created_at';
    const OLD_NOTICE = 'id, user_id, title, dedupe_key, read_at, created_at';
    const rows = (d: Database.Database, sql: string) => d.prepare(sql).all().map((r) => ({ ...(r as object) }));
    const raw = new Database(path, { readonly: true });
    const commentsBefore = rows(raw, `SELECT ${OLD_COMMENT} FROM comments ORDER BY id`);
    const noticesBefore = rows(raw, `SELECT ${OLD_NOTICE} FROM notifications ORDER BY id`);
    raw.close();
    assert.equal(commentsBefore.length, 4);
    assert.equal(noticesBefore.length, 7);

    let db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 38 && m.name === '038_workflow_messages'));
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    assert.ok(SCHEMA_VERSION >= 38);
    const columns = (d: Database.Database, table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(columns(db, 'comments').slice(-7), ['kind', 'addressee_id', 'state', 'reply_to', 'closed_by', 'closed_at', 'private'], 'added last, in the order a new database has them');
    assert.deepEqual(columns(db, 'notifications').slice(-5), ['org_id', 'entity', 'entity_id', 'actor_id', 'count'], 'added last, in the order a new database has them');
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8'));
    for (const table of ['comments', 'notifications']) assert.deepEqual(columns(db, table), columns(fresh, table), `an upgraded database and a new one have the same ${table} columns in the same order`);
    fresh.close();
    for (const index of ['idx_notifications_coalesce', 'idx_notifications_entity', 'idx_notifications_created', 'idx_comments_addressee']) {
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(index), index);
    }

    // No row is removed, and what was said is kept as it was said.
    assert.deepEqual(rows(db, `SELECT ${OLD_COMMENT} FROM comments ORDER BY id`), commentsBefore);
    assert.deepEqual(rows(db, `SELECT ${OLD_NOTICE} FROM notifications ORDER BY id`), noticesBefore);
    // Every comment already written is a comment. One said on a counseling before it was final, or on one still a draft, is
    // between its counselor and its Marine; one said after it was final, and one on any other record, is not.
    const plain = { kind: 'comment', addressee_id: null, state: null, reply_to: null, closed_by: null, closed_at: null };
    assert.deepEqual(rows(db, 'SELECT id, kind, addressee_id, state, reply_to, closed_by, closed_at, private FROM comments ORDER BY id'), [
      { id: 'k-act', ...plain, private: 0 },
      { id: 'k-after', ...plain, private: 0 },
      { id: 'k-before', ...plain, private: 1 },
      { id: 'k-draft', ...plain, private: 1 },
    ]);

    // Every notice that links to a record or a work case is given it, with its Unit Instance, so it is checked again when
    // read. The words quoted from a comment or a hand-off are cleared; a training's link opens it where it lives; the
    // demonstration's "work" is work that moved. A notice about no record keeps what it said.
    const notices = Object.fromEntries(rows(db, 'SELECT id, kind, message, action_url, org_id, entity, entity_id, actor_id, count FROM notifications')
      .map((r) => [(r as { id: string }).id, r]));
    const none = { actor_id: null, count: null };
    assert.deepEqual(notices, {
      'n-comment': { id: 'n-comment', kind: 'comment_added', message: null, action_url: '/records/a1', org_id: 'G8', entity: 'activities', entity_id: 'a1', ...none },
      'n-mention': { id: 'n-mention', kind: 'comment_mention', message: null, action_url: '/career/training?open=t1', org_id: 'G8', entity: 'trainings', entity_id: 't1', ...none },
      // A duty this database does not hold is named, so the notice is hidden when read, but has no unit to give it an instance.
      'n-duty': { id: 'n-duty', kind: 'duty', message: 'Ben Cole recorded Guard on 2026-10-01 for you.', action_url: '/record/duty?open=d1', org_id: null, entity: 'duties', entity_id: 'd1', ...none },
      'n-counseling': { id: 'n-counseling', kind: 'counseling', message: null, action_url: '/career/counseling?open=c-final', org_id: 'G8', entity: 'counselings', entity_id: 'c-final', ...none },
      'n-handoff': { id: 'n-handoff', kind: 'work_assigned', message: null, action_url: '/work/items/w1', org_id: 'G8', entity: 'work_items', entity_id: 'w1', ...none },
      'n-demo': { id: 'n-demo', kind: 'work_moved', message: 'FY26 Q4 2-Way UMT review', action_url: '/work', org_id: null, entity: null, entity_id: null, ...none },
      'n-unit': { id: 'n-unit', kind: 'unit', message: 'Formation at 0700.', action_url: '/org', org_id: null, entity: null, entity_id: null, ...none },
    });

    // One unread notice per person, kind and record while it coalesces; one already read does not hold the place, and a
    // coalescing notice names a record.
    const coalesced = db.prepare("INSERT INTO notifications (id, user_id, kind, title, org_id, entity, entity_id, count, read_at, created_at) VALUES (?, 'u1', 'comment_added', 'New comments', 'G8', 'activities', 'a1', ?, ?, ?)");
    coalesced.run('n-new', 1, null, at);
    assert.throws(() => coalesced.run('n-new-again', 1, null, at), /UNIQUE/);
    coalesced.run('n-read', 3, at, at);
    assert.throws(() => db.prepare("INSERT INTO notifications (id, user_id, kind, title, count, created_at) VALUES ('n-loose', 'u1', 'comment_added', 'New comments', 1, ?)").run(at), /CHECK/);
    db.prepare("DELETE FROM notifications WHERE id IN ('n-new', 'n-read')").run();

    // An answer is on its request's record, and a request or an answer is kept as it was said. A plain comment can still
    // be edited, and a retention schedule's redaction still reaches a request.
    const say = db.prepare('INSERT INTO comments (id, record_table, record_id, author_id, unit_id, body, kind, addressee_id, state, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    say.run('q1', 'activities', 'a1', 'u2', 'G8', 'Which UMT list?', 'clarification_request', 'u1', 'open', null, at);
    assert.throws(() => say.run('q1-elsewhere', 'counselings', 'c-final', 'u1', 'G8', 'The Q4 list.', 'answer', null, null, 'q1', at), /an answer belongs to its request/);
    say.run('q1-answer', 'activities', 'a1', 'u1', 'G8', 'The Q4 list.', 'answer', null, null, 'q1', at);
    assert.throws(() => db.prepare("UPDATE comments SET body = 'Which list, again?' WHERE id = 'q1'").run(), /kept as it was said/);
    assert.throws(() => db.prepare("UPDATE comments SET body = 'The Q3 list.' WHERE id = 'q1-answer'").run(), /kept as it was said/);
    db.prepare("UPDATE comments SET body = 'Good work.', edited_at = ? WHERE id = 'k-act'").run(at);
    db.prepare("UPDATE comments SET body = ? WHERE id = 'q1'").run(REDACTED);
    assert.deepEqual(instanceBoundaryViolations(db), {});
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    const commentsAfter = rows(db, 'SELECT * FROM comments ORDER BY id');
    const noticesAfter = rows(db, 'SELECT * FROM notifications ORDER BY id');
    db.close();

    // A second boot runs it once, and adds, clears or rewrites nothing.
    db = openDatabase(path);
    assert.equal(migrationHistory(db).filter((m) => m.id === 38).length, 1, 'a second boot runs it once');
    assert.deepEqual(rows(db, 'SELECT * FROM comments ORDER BY id'), commentsAfter);
    assert.deepEqual(rows(db, 'SELECT * FROM notifications ORDER BY id'), noticesAfter);
    assert.equal(Number((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    db.close();
  } finally { cleanup(); }
});

test('038 clears the words old help desk, Vantage access and sign-in change notices quoted, and keeps what the notices beside them said', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const { path, cleanup } = atVersion(37, (db) => {
    db.exec('DROP TABLE notifications;');
    db.exec(`CREATE TABLE notifications (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, message TEXT,
      action_url TEXT, dedupe_key TEXT, read_at TEXT, created_at TEXT NOT NULL)`);
    const user = db.prepare('INSERT INTO users (id, username, password_hash, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    user.run('u1', 'u1', 'x', 'Ana', 'Diaz', at, at); // a Marine who asked for help, and a Lead Unit Manager of G-8
    user.run('u2', 'u2', 'x', 'Ben', 'Cole', at, at); // Vantage staff
    const notice = db.prepare('INSERT INTO notifications (id, user_id, kind, title, message, action_url, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    // As each was sent before 038: the help desk quoted a request's subject or a reply.
    notice.run('n-ticket', 'u2', 'support_ticket', 'A new help request', 'My pay is wrong since my SSN changed', '/support/t1', 'ticket:t1:u2', at);
    notice.run('n-reply', 'u1', 'support_reply', 'A reply on your help request', 'Send your old SSN so we can match it.', '/support/t1', `ticket-reply:t1:${at}:u1`, at);
    notice.run('n-assigned', 'u2', 'support_assigned', 'A help request was assigned to you', 'My pay is wrong since my SSN changed', '/support/t1', `ticket-assign:t1:${at}`, at);
    // A request to look at a Unit Instance quoted its reason; its answer quoted the note, or on a denial was the note.
    notice.run('n-asks', 'u1', 'system', 'Vantage support asks to look at G-8', 'Ben Cole, for 2 hours: “Diaz says her pay sync failed.” Approve or deny it in the Unit Manager console.', '/console/access', 'access:g1', at);
    notice.run('n-approved', 'u2', 'system', 'Access to G-8 approved', 'Read-only, until 14:00Z. “Only the pay tables.”', '/admin/access', null, at);
    notice.run('n-denied', 'u2', 'system', 'Access to G-8 denied', 'Not during the IG inspection.', '/admin/access', null, at);
    // A request to change a sign-in quoted its reason; its answer quoted the note.
    notice.run('n-credential', 'u2', 'security', 'Cal Reyes asks to reset the second factor for Ana Diaz', '“She lost her phone on leave.” They hold authority, so a second member of Vantage staff approves first. Answer it under Accounts.', '/admin/accounts', 'credential_approval:ca1:u2', at);
    notice.run('n-credential-denied', 'u2', 'security', 'Cal Reyes denied your request to reset the second factor for Ana Diaz', '“Ask her to come to the S-6 in person.”', '/admin/accounts', 'credential_approval:ca1:decided', at);
    // Sent beside them, these quote nobody: who finished looking, when access ends. Nor do a suspension, a withheld
    // feature or a sign-out, which link elsewhere.
    notice.run('n-finished', 'u1', 'system', 'Vantage support finished looking', 'Ben Cole.', '/console/access', null, at);
    notice.run('n-ending', 'u2', 'system', 'Access to G-8 ends soon', 'At 14:00Z.', '/admin/access', 'access-ending:g1', at);
    notice.run('n-suspended', 'u1', 'system', 'G-8 was suspended by Vantage', 'The Unit Instance is under review.', '/console', null, at);
    notice.run('n-withheld', 'u1', 'system', 'Vantage turned AI assistance off for G-8', 'Paused while the key is rotated.', '/console/operations', null, at);
    notice.run('n-signout', 'u1', 'security', 'G-8 signed you out everywhere', 'Sign in again to carry on.', '/settings', null, at);
  });
  try {
    const db = openDatabase(path);
    const notices = Object.fromEntries((db.prepare('SELECT id, message, entity FROM notifications').all() as Array<{ id: string; message: string | null; entity: string | null }>)
      .map((n) => [n.id, n.message]));
    assert.deepEqual(notices, {
      'n-ticket': null,
      'n-reply': null,
      'n-assigned': null,
      'n-asks': null,
      'n-approved': null,
      'n-denied': null,
      'n-credential': null,
      'n-credential-denied': null,
      'n-finished': 'Ben Cole.',
      'n-ending': 'At 14:00Z.',
      'n-suspended': 'The Unit Instance is under review.',
      'n-withheld': 'Paused while the key is rotated.',
      'n-signout': 'Sign in again to carry on.',
    }, 'their words used to stay, and the bell and the personal export showed them');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE entity IS NOT NULL').get() as { n: number }).n, 0, 'none of them is about a record');
    db.close();
  } finally { cleanup(); }
});

test('041 gives accounts and sessions an authentication epoch of 0, so every session open before it still stands, and changes no row', () => {
  const at = '2026-11-17T12:00:00.000Z';
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const TOKEN = 'a-session-token-from-before-the-upgrade';
  const { path, cleanup } = atVersion(40, (db) => {
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare('INSERT INTO sessions (id, user_id, created_at, last_used_at, expires_at, absolute_expires_at, method) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(sessionDigest(TOKEN), 'u1', at, new Date().toISOString(), later, later, 'password');
    db.prepare("INSERT INTO oidc_states (state_hash, nonce_hash, verifier_enc, face, created_at, expires_at) VALUES ('s1', 'n1', 'v1', 'app', ?, ?)").run(at, later);
  });
  const env = {
    ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false',
    VANTAGE_SECRET: 'test-secret-test-secret-test-secret-1234', VANTAGE_PUBLIC_URL: 'http://localhost:5173', VANTAGE_OPERATOR: '',
  } as NodeJS.ProcessEnv;
  try {
    const KEPT = ['users', 'sessions', 'oidc_states'];
    const raw = new Database(path, { readonly: true });
    const kept = KEPT.map((t) => raw.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
    raw.close();
    const ctx = createContext(loadConfig(env));
    const { db } = ctx;
    assert.ok(migrationHistory(db).some((m) => m.id === 41 && m.name === '041_auth_epoch'));
    // Every row as it was, with the new column beside it.
    const without = (rows: unknown[], column: string) => rows.map((r) => { const { [column]: _, ...rest } = r as Record<string, unknown>; return rest; });
    assert.deepEqual(without(db.prepare('SELECT * FROM users ORDER BY 1').all(), 'auth_epoch'), kept[0]);
    assert.deepEqual(without(db.prepare('SELECT * FROM oidc_states ORDER BY 1').all(), 'browser_hash'), kept[2]);
    assert.deepEqual((db.prepare('SELECT auth_epoch FROM users').all() as Array<{ auth_epoch: number }>).map((r) => r.auth_epoch), [0]);
    assert.deepEqual((db.prepare('SELECT auth_epoch FROM sessions').all() as Array<{ auth_epoch: number }>).map((r) => r.auth_epoch), [0]);
    assert.equal((db.prepare('SELECT browser_hash FROM oidc_states').get() as { browser_hash: string | null }).browser_hash, null, 'a sign-in begun before has no binding');
    assert.throws(() => db.prepare('UPDATE users SET auth_epoch = -1').run(), /CHECK/);
    assert.throws(() => db.prepare('UPDATE sessions SET auth_epoch = -1').run(), /CHECK/);
    // The session open before the upgrade still stands, so nobody is signed out by it.
    const resolved = resolveSession(ctx, TOKEN, { touch: false });
    assert.equal(resolved?.user.id, 'u1');
    assert.ok(liveSession(ctx, sessionDigest(TOKEN), 'u1'));
    assert.deepEqual(without(db.prepare('SELECT * FROM sessions ORDER BY 1').all(), 'auth_epoch'), kept[1], 'and is not changed by being read');
    db.close();

    const again = createContext(loadConfig(env));
    assert.equal(migrationHistory(again.db).filter((m) => m.id === 41).length, 1, 'a second boot runs it once');
    assert.equal(Number((again.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), SCHEMA_VERSION);
    again.db.close();
  } finally { cleanup(); }
});

test('042 gives every file kept before it a scan status of unrecorded, takes only the three statuses, and changes no other value', () => {
  const at = '2026-11-20T12:00:00.000Z';
  const { path, cleanup } = atVersion(41, (db) => {
    // The table as 041 left it: no verdict column.
    db.exec('ALTER TABLE attachments DROP COLUMN scan_status');
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO attachments (id, record_table, record_id, uploaded_by, original_name, mime_type, size_bytes, sha256, content, created_at, kind) VALUES ('f1', 'trainings', 't1', 'u1', 'cert.pdf', 'application/pdf', 4, 'abcd', x'25504446', ?, 'certificate')").run(at);
  });
  try {
    const raw = new Database(path, { readonly: true });
    const before = raw.prepare('SELECT * FROM attachments ORDER BY id').all();
    raw.close();
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 42 && m.name === '042_attachment_scan'));
    const after = db.prepare('SELECT * FROM attachments ORDER BY id').all() as Array<Record<string, unknown>>;
    assert.deepEqual(after.map(({ scan_status: _, ...rest }) => rest), before, 'every other value as it was');
    assert.deepEqual(after.map((r) => r.scan_status), ['unrecorded'], 'no file kept before is said to have been scanned');
    assert.throws(() => db.prepare("UPDATE attachments SET scan_status = 'rejected'").run(), /CHECK/);
    assert.throws(() => db.prepare('UPDATE attachments SET scan_status = NULL').run(), /NOT NULL/);
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 42).length, 1, 'a second boot runs it once');
    again.close();
  } finally { cleanup(); }
});

test('043 adds the indexes the reads that scanned a table need, rebuilds the unit window indexes to end in the date, and changes no row', () => {
  const at = '2026-11-22T12:00:00.000Z';
  const { path, cleanup } = atVersion(42, (db) => {
    // The unit window indexes as 039 wrote them: the last day each record covers, without the first.
    db.exec("CREATE INDEX idx_activities_unit_last ON activities(unit_id, visibility, (CASE WHEN ongoing = 1 THEN '9999-12-31' ELSE COALESCE(end_date, date) END)) WHERE deleted_at IS NULL");
    db.exec("CREATE INDEX idx_trainings_unit_last ON trainings(unit_id, visibility, (CASE WHEN ongoing = 1 THEN '9999-12-31' ELSE COALESCE(end_date, date) END)) WHERE deleted_at IS NULL");
    db.exec('CREATE INDEX idx_duties_unit_last ON duties(unit_id, (COALESCE(end_date, date)))');
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO units (id, code, name, created_at) VALUES ('U1', 'U1', 'Unit one', ?)").run(at);
    db.prepare("INSERT INTO activities (id, user_id, unit_id, date, title, visibility, created_at, updated_at) VALUES ('a1', 'u1', 'U1', '2026-11-01', 'Reconciled', 'unit', ?, ?)").run(at, at);
    db.prepare("INSERT INTO goals (id, user_id, assignee_id, title, created_at, updated_at, deleted_at) VALUES ('g1', 'u1', 'u1', 'Close it out', ?, ?, ?)").run(at, at, at);
  });
  try {
    const raw = new Database(path, { readonly: true });
    const rows = (d: Database.Database) => Object.fromEntries(['users', 'units', 'activities', 'goals'].map((t) => [t, d.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()]));
    const before = rows(raw);
    raw.close();
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 43 && m.name === '043_tune_up_indexes'));
    assert.deepEqual(rows(db), before, 'every row as it was');
    const keys = (index: string) => (db.prepare('SELECT name FROM pragma_index_xinfo(?) WHERE key = 1 ORDER BY seqno').all(index) as Array<{ name: string | null }>).map((k) => k.name);
    assert.deepEqual(keys('idx_goals_assignee'), ['assignee_id']);
    assert.deepEqual(keys('idx_work_items_owner'), ['owner_id', 'visibility', 'unit_id']);
    assert.deepEqual(keys('idx_contacts_owner'), ['owner_id']);
    assert.deepEqual(keys('idx_tokens_user'), ['user_id', 'kind']);
    assert.deepEqual(keys('idx_support_unit'), ['unit_id', 'state']);
    for (const table of ['activities', 'projects', 'tasks', 'goals', 'trainings', 'awards', 'counselings', 'duties', 'attachments', 'comments']) {
      assert.deepEqual(keys(`idx_${table}_deleted`), ['deleted_at'], table);
      assert.match((db.prepare('SELECT sql FROM sqlite_schema WHERE name = ?').get(`idx_${table}_deleted`) as { sql: string }).sql, /WHERE deleted_at IS NOT NULL$/, `${table}: only what is in the bin`);
    }
    assert.deepEqual(keys('idx_activities_unit_last'), ['unit_id', 'visibility', null, 'date']);
    assert.deepEqual(keys('idx_trainings_unit_last'), ['unit_id', 'visibility', null, 'date']);
    assert.deepEqual(keys('idx_duties_unit_last'), ['unit_id', null, 'date']);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    // Run again, it changes nothing in the schema: the window indexes already end in the date. A dropped index's root
    // page is taken back by the index created after it, so only the schema's version counter shows a rebuild.
    const version = () => Number(db.pragma('schema_version', { simple: true }));
    const was = version();
    db.transaction(() => BUILD_MIGRATIONS.find((m) => m.id === 43)!.run(db))();
    assert.equal(version(), was, 'nothing dropped or created');
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 43).length, 1, 'a second boot runs it once');
    again.close();
  } finally { cleanup(); }
});

test('044 adds the JEPES estimate’s figures to readiness, empty, each held to its range, and changes no row', () => {
  const at = '2026-11-24T12:00:00.000Z';
  const added = ['rifle_score', 'mcmap_instructor', 'associate_degrees', 'courses_in_service', 'courses_in_grade', 'mos_qual_points', 'bonus_di_school', 'bonus_recruiter_school', 'bonus_msg_school', 'bonus_combat_instructor', 'bonus_security_forces', 'bonus_reserve_affiliation', 'recruiting_referrals'];
  const { path, cleanup } = atVersion(43, (db) => {
    // Readiness as 043 left it: none of the estimate's own figures.
    for (const column of added) db.exec(`ALTER TABLE readiness DROP COLUMN ${column}`);
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO readiness (user_id, pft_score, cft_score, rifle_qual, mcmap_belt, ceus, degree, cmd_mos, updated_at) VALUES ('u1', 250, 280, 'Expert', 'Grey', 25, 'associate', 4.2, ?)").run(at);
  });
  try {
    const raw = new Database(path, { readonly: true });
    const before = raw.prepare('SELECT * FROM readiness ORDER BY user_id').all();
    raw.close();
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 44 && m.name === '044_jepes_inputs'));
    const after = db.prepare('SELECT * FROM readiness ORDER BY user_id').all() as Array<Record<string, unknown>>;
    assert.deepEqual(after.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !added.includes(k)))), before, 'every value already kept, as it was');
    assert.deepEqual(added.map((k) => after[0][k]), added.map(() => null), 'each new figure starts blank: nothing is guessed for a Marine');
    for (const [column, bad] of [['rifle_score', 351], ['mcmap_instructor', 2], ['associate_degrees', 10], ['courses_in_grade', -1], ['mos_qual_points', 101], ['bonus_security_forces', 2], ['recruiting_referrals', 100]] as const) {
      assert.throws(() => db.prepare(`UPDATE readiness SET ${column} = ? WHERE user_id = 'u1'`).run(bad), /CHECK/, `${column} refuses ${bad}`);
    }
    db.prepare("UPDATE readiness SET rifle_score = 310, mcmap_instructor = 1, recruiting_referrals = 2 WHERE user_id = 'u1'").run();
    // Run again, it adds nothing: every column is already there.
    const version = () => Number(db.pragma('schema_version', { simple: true }));
    const was = version();
    db.transaction(() => BUILD_MIGRATIONS.find((m) => m.id === 44)!.run(db))();
    assert.equal(version(), was, 'nothing added the second time');
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 44).length, 1, 'a second boot runs it once');
    again.close();
  } finally { cleanup(); }
});

test('045 adds the fitness reports a Marine received, empty, private by default, each figure held to its range', () => {
  const at = '2026-11-24T12:00:00.000Z';
  const { path, cleanup } = atVersion(44, (db) => {
    // The database as 044 left it: no fitness reports.
    db.exec('DROP TABLE fitness_reports');
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO readiness (user_id, pft_score, fitrep_period_end, updated_at) VALUES ('u1', 280, '2027-05-31', ?)").run(at);
  });
  try {
    const raw = new Database(path, { readonly: true });
    const before = raw.prepare('SELECT * FROM readiness').all();
    raw.close();
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 45 && m.name === '045_fitness_reports'));
    assert.deepEqual(db.prepare('SELECT * FROM readiness').all(), before, 'readiness is as it was');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM fitness_reports').get() as { n: number }).n, 0, 'nothing is guessed for a Marine');
    const insert = (over: Record<string, unknown> = {}) => {
      const row = { id: `r${Math.random()}`, user_id: 'u1', period_from: '2025-06-01', period_to: '2026-05-31', occasion: 'AN', grade: 'E-6', marks: 'DDCDCDCCDCCDCH', rs_avg: 3.3, rs_high: 3.85, reports_at_processing: 6, reports_cumulative: 11, created_at: at, updated_at: at, ...over };
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO fitness_reports (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(row));
      return row.id;
    };
    const ok = insert();
    const kept = db.prepare('SELECT shared, report_type, version FROM fitness_reports WHERE id = ?').get(ok) as { shared: number; report_type: string; version: number };
    assert.deepEqual({ ...kept }, { shared: 0, report_type: 'observed', version: 1 }, 'a report is the Marine’s own until they share it');
    for (const [bad, why] of [
      [{ period_to: '2025-05-31' }, 'ends before it begins'], [{ period_from: '2025-6-01' }, 'not written YYYY-MM-DD'], [{ occasion: 'XX' }, 'no such occasion'],
      [{ report_type: 'draft' }, 'no such type'], [{ grade: 'E-4' }, 'below the grades with a fitness report'], [{ marks: 'DDCD' }, 'not fourteen marks'],
      [{ marks: 'DDCDCDCCDCCDCZ' }, 'a mark that is not A to H'], [{ rs_avg: 7.5 }, 'an average above G'], [{ rs_avg: 3.9, rs_high: 3.8 }, 'a high below the average'],
      [{ reports_at_processing: 12 }, 'more reports at processing than now'], [{ rv_at_processing: 79.99 }, 'a value below the floor'], [{ cum_rv_printed: 100.01 }, 'a value above 100'],
      [{ shared: 2 }, 'shared is yes or no'], [{ rs_label: 'x'.repeat(81) }, 'an RS name past 80 characters'],
    ] as const) {
      assert.throws(() => insert(bad), /CHECK/, `refused: ${why}`);
    }
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 45).length, 1, 'a second boot runs it once');
    again.close();
  } finally { cleanup(); }
});

test('056 adds the ARQ destroys and drill types to readiness, empty, each held to its range, and changes no row', () => {
  const at = '2026-12-15T12:00:00.000Z';
  const added = ['rifle_destroys', 'rifle_drills'];
  const { path, cleanup } = atVersion(55, (db) => {
    for (const column of added) db.exec(`ALTER TABLE readiness DROP COLUMN ${column}`);
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO readiness (user_id, rifle_qual, rifle_score, updated_at) VALUES ('u1', 'Expert', 320, ?)").run(at);
  });
  try {
    const raw = new Database(path, { readonly: true });
    const before = raw.prepare('SELECT * FROM readiness ORDER BY user_id').all();
    raw.close();
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 56 && m.name === '056_arq_rifle'));
    const after = db.prepare('SELECT * FROM readiness ORDER BY user_id').all() as Array<Record<string, unknown>>;
    assert.deepEqual(after.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !added.includes(k)))), before, 'every value already kept, the 0 to 350 score with them');
    assert.deepEqual(added.map((k) => after[0][k]), [null, null], 'nothing is guessed from the old score');
    for (const [column, bad] of [['rifle_destroys', 51], ['rifle_destroys', -1], ['rifle_drills', 4]] as const) {
      assert.throws(() => db.prepare(`UPDATE readiness SET ${column} = ? WHERE user_id = 'u1'`).run(bad), /CHECK/, `${column} refuses ${bad}`);
    }
    const version = () => Number(db.pragma('schema_version', { simple: true }));
    const was = version();
    db.transaction(() => BUILD_MIGRATIONS.find((m) => m.id === 56)!.run(db))();
    assert.equal(version(), was, 'nothing added the second time');
    db.close();
  } finally { cleanup(); }
});

test('046 adds the kept team messages, empty, each held as it was sent, removed with what it carried', () => {
  const at = '2026-11-26T12:00:00.000Z';
  const { path, cleanup } = atVersion(45, (db) => {
    // The database as 045 left it: a team message was sent and not kept.
    db.exec('DROP TABLE team_message_files; DROP TABLE team_message_recipients; DROP TABLE team_messages');
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO organizations (id, slug, name, created_at, updated_at) VALUES ('o1', 'org-one', 'Org One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO units (id, code, name, created_at, org_id) VALUES ('U1', 'U1', 'Unit One', ?, 'o1')").run(at);
    db.prepare("INSERT INTO notifications (id, user_id, kind, title, message, action_url, created_at) VALUES ('n1', 'u1', 'unit', 'U1: Formation', 'At 0700.', '/team', ?)").run(at);
  });
  try {
    const raw = new Database(path, { readonly: true });
    const before = raw.prepare('SELECT * FROM notifications').all();
    raw.close();
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 46 && m.name === '046_team_messages'));
    assert.deepEqual(db.prepare('SELECT * FROM notifications').all(), before, 'a notice sent before keeps its words and its link');
    for (const t of ['team_messages', 'team_message_recipients', 'team_message_files']) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0, `${t} starts empty: nothing sent before is invented`);
    db.prepare("INSERT INTO team_messages (id, org_id, unit_id, sender_id, sender_name, unit_label, unit_name, subject, body, marking, created_at) VALUES ('m1', 'o1', 'U1', 'u1', 'Una One', 'U1', 'Unit One', 'Formation', 'At 0700.', 'CUI', ?)").run(at);
    db.prepare("INSERT INTO team_message_recipients (message_id, user_id, org_id, delivery) VALUES ('m1', 'u1', 'o1', 'emailed')").run();
    db.prepare("INSERT INTO team_message_files (id, message_id, org_id, position, original_name, mime_type, size_bytes, sha256, scan_status, scanner, content, created_at) VALUES ('f1', 'm1', 'o1', 1, 'a.csv', 'text/csv', 3, ?, 'clean', 'clamd', ?, ?)").run('a'.repeat(64), Buffer.from('a,b'), at);
    assert.throws(() => db.prepare("UPDATE team_messages SET body = 'changed' WHERE id = 'm1'").run(), /kept as it was sent/);
    assert.throws(() => db.prepare("UPDATE team_message_files SET content = X'00' WHERE id = 'f1'").run(), /kept as it was sent/);
    for (const [sql, why] of [
      ["INSERT INTO team_message_files (id, message_id, org_id, position, original_name, mime_type, size_bytes, sha256, scan_status, scanner, content, created_at) VALUES ('f2', 'm1', 'o1', 2, 'b.csv', 'text/csv', 3, 'aaaa', 'clean', 'clamd', X'00', 'x')", 'a digest that is not SHA-256'],
      ["INSERT INTO team_message_files (id, message_id, org_id, position, original_name, mime_type, size_bytes, sha256, scan_status, scanner, content, created_at) VALUES ('f3', 'm1', 'o1', 3, 'c.csv', 'text/csv', 3, '" + 'b'.repeat(64) + "', 'skipped', 'none', X'00', 'x')", 'a file not scanned clean'],
      ["INSERT INTO team_message_files (id, message_id, org_id, position, original_name, mime_type, size_bytes, sha256, scan_status, scanner, content, created_at) VALUES ('f4', 'm1', 'o1', 6, 'd.csv', 'text/csv', 3, '" + 'c'.repeat(64) + "', 'clean', 'clamd', X'00', 'x')", 'a sixth file'],
      ["INSERT INTO team_message_recipients (message_id, user_id, org_id, delivery) VALUES ('m1', 'u1', 'o1', 'lost')", 'a delivery that is not one'],
      ["INSERT INTO team_messages (id, org_id, unit_id, sender_id, sender_name, unit_label, unit_name, subject, body, marking, created_at) VALUES ('m2', 'o1', 'U1', 'u1', 'Una', 'U1', 'Unit One', '', 'x', 'CUI', 'x')", 'an empty subject'],
    ] as const) assert.throws(() => db.prepare(sql).run(), /CHECK|UNIQUE|PRIMARY/, `refused: ${why}`);
    db.prepare("DELETE FROM team_messages WHERE id = 'm1'").run();
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM team_message_files').get() as { n: number }).n, 0, 'its files go with it');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM team_message_recipients').get() as { n: number }).n, 0, 'and who it went to');
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 46).length, 1, 'a second boot runs it once');
    again.close();
  } finally { cleanup(); }
});

test('047 adds the settings history, limit requests, announcements and planned maintenance, and carries the one announcement the settings held', () => {
  const at = '2026-11-29T12:00:00.000Z';
  const runtime = { maintenance: false, displayName: 'G-8 Vantage', announcement: '  Formation   at 0700  ', flags: { ai: true } };
  const { path, cleanup } = atVersion(46, (db) => {
    // The database as 046 left it: the announcement lived among the platform settings, and nothing else here existed.
    db.exec('DROP TABLE setting_changes; DROP TABLE limit_approvals; DROP TABLE announcements; DROP TABLE scheduled_maintenance');
    db.prepare("INSERT INTO meta (key, value) VALUES ('runtime', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(runtime));
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
  });
  try {
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 47 && m.name === '047_console_settings'));
    const kept = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'runtime'").get() as { value: string }).value) as Record<string, unknown>;
    assert.equal(Object.hasOwn(kept, 'announcement'), false, 'the announcement leaves the settings');
    assert.deepEqual([kept.displayName, kept.flags], ['G-8 Vantage', { ai: true }], 'and every other setting stays as it was');
    const rows = db.prepare('SELECT org_id, message, ends_at, created_by FROM announcements').all();
    assert.deepEqual(rows, [{ org_id: null, message: 'Formation at 0700', ends_at: null, created_by: null }], 'shown to everyone until withdrawn, carried over by the service');
    const history = db.prepare('SELECT scope, setting, before_value, actor_id FROM setting_changes').all();
    assert.deepEqual(history, [{ scope: 'platform', setting: 'announcement', before_value: 'null', actor_id: null }]);
    for (const t of ['limit_approvals', 'scheduled_maintenance']) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0, `${t} starts empty`);
    assert.throws(() => db.prepare("UPDATE setting_changes SET after_value = 'null'").run(), /kept as it was made/);
    for (const [sql, why] of [
      ["INSERT INTO setting_changes (scope, org_id, setting, before_value, after_value, at) VALUES ('platform', NULL, 'x', 'not json', 'null', 'x')", 'a value that is not JSON'],
      ["INSERT INTO setting_changes (scope, org_id, setting, before_value, after_value, at) VALUES ('org', NULL, 'x', 'null', 'null', 'x')", 'a Unit Instance change with no Unit Instance'],
      ["INSERT INTO limit_approvals (id, setting, value, reason, requested_by, requested_at, status, expires_at) VALUES ('a1', 'idleMinutes', 10, 'short', 'u1', 'x', 'pending', 'y')", 'a reason under ten characters'],
      ["INSERT INTO limit_approvals (id, setting, value, reason, requested_by, requested_at, status, expires_at) VALUES ('a2', 'idleMinutes', 10, 'Matching the policy', 'u1', 'x', 'granted', 'y')", 'a status that is not one'],
      ["INSERT INTO announcements (id, message, starts_at, ends_at, created_at) VALUES ('n1', 'Ends first', '2026-12-02', '2026-12-01', 'x')", 'an end before the start'],
      ["INSERT INTO announcements (id, message, starts_at, created_at) VALUES ('n2', '', '2026-12-01', 'x')", 'an empty message'],
      ["INSERT INTO scheduled_maintenance (id, reason, starts_at, ends_at, created_by, created_at) VALUES ('s1', 'Upgrading the engine', '2026-12-02', '2026-12-01', 'u1', 'x')", 'a window that ends before it starts'],
    ] as const) assert.throws(() => db.prepare(sql).run(), /CHECK/, `refused: ${why}`);
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 47).length, 1, 'a second boot runs it once');
    assert.equal((again.prepare('SELECT COUNT(*) AS n FROM announcements').get() as { n: number }).n, 1, 'and carries nothing twice');
    again.close();
  } finally { cleanup(); }
});

test('048 adds the saved job runs and the daily counts, empty, and the index the daily count reads the trail by', () => {
  const at = '2026-11-30T12:00:00.000Z';
  const { path, cleanup } = atVersion(47, (db) => {
    // The database as 047 left it: no run was saved and nothing was counted day by day.
    db.exec('DROP TABLE job_runs; DROP TABLE instance_daily_counts; DROP TABLE service_daily_counts; DROP INDEX IF EXISTS idx_audit_at');
    db.prepare("INSERT INTO users (id, username, email, password_hash, first_name, last_name, created_at, updated_at) VALUES ('u1', 'u1', 'u1@example.mil', 'x', 'Una', 'One', ?, ?)").run(at, at);
    db.prepare("INSERT INTO organizations (id, slug, name, created_at, updated_at) VALUES ('o1', 'org-one', 'Org One', ?, ?)").run(at, at);
  });
  try {
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 48 && m.name === '048_jobs_and_daily_counts'));
    for (const t of ['job_runs', 'instance_daily_counts', 'service_daily_counts']) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0, `${t} starts empty: no run or count is invented`);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_audit_at'").get());
    const plan = (db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) FROM audit_log al WHERE al.at >= ? AND al.at <= ?').all('a', 'b') as Array<{ detail: string }>).map((r) => r.detail).join(' | ');
    assert.match(plan, /idx_audit_at/, 'a day of the trail is read by its time, not by walking the whole log');
    db.prepare("INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok, summary) VALUES ('r1', 'sessions', 1, 'u1', ?, ?, 4, 1, 'Done.')").run(at, at);
    db.prepare("INSERT INTO instance_daily_counts (org_id, day, signed_in, audit_entries, counted_at) VALUES ('o1', '2026-11-30', 1, 5, ?)").run(at);
    db.prepare("INSERT INTO service_daily_counts (day, signed_in, audit_entries, counted_at) VALUES ('2026-11-30', 1, 5, ?)").run(at);
    for (const [sql, why] of [
      ["INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok) VALUES ('r2', 'sessions', 0, 'u1', 'x', 'x', 1, 1)", 'a scheduled run that names a person'],
      ["INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok) VALUES ('r3', '', 0, NULL, 'x', 'x', 1, 1)", 'a run of no job'],
      ["INSERT INTO job_runs (id, job, by_hand, actor_id, started_at, finished_at, ms, ok) VALUES ('r4', 'sessions', 0, NULL, 'x', 'x', -1, 1)", 'a run that took less than nothing'],
      ["INSERT INTO instance_daily_counts (org_id, day, signed_in, audit_entries, counted_at) VALUES ('o1', '30 Nov', 1, 5, 'x')", 'a day that is not a calendar day'],
      ["INSERT INTO service_daily_counts (day, signed_in, audit_entries, counted_at) VALUES ('2026-11-29', -1, 5, 'x')", 'a count below zero'],
    ] as const) assert.throws(() => db.prepare(sql).run(), /CHECK/, `refused: ${why}`);
    db.prepare("DELETE FROM organizations WHERE id = 'o1'").run();
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM instance_daily_counts').get() as { n: number }).n, 0, "a Unit Instance's counts go with it");
    db.close();
    const again = openDatabase(path);
    assert.equal(migrationHistory(again).filter((m) => m.id === 48).length, 1, 'a second boot runs it once');
    again.close();
  } finally { cleanup(); }
});

test('049 rounds every stored dollar figure to the cent and leaves whole cents alone', () => {
  const { path, cleanup } = atVersion(48, (db) => {
    db.pragma('foreign_keys = OFF');
    for (const [id, amount] of [['a1', 10.125], ['a2', 0.3], ['a3', null]] as const) {
      db.prepare("INSERT INTO activities (id, user_id, title, date, dollar_amount, created_at, updated_at) VALUES (?, 'u1', 't', '2026-11-01', ?, 'x', 'x')").run(id, amount);
    }
  });
  try {
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 49 && m.name === '049_money_to_the_cent'));
    const got = Object.fromEntries((db.prepare('SELECT id, dollar_amount FROM activities ORDER BY id').all() as Array<{ id: string; dollar_amount: number | null }>).map((r) => [r.id, r.dollar_amount]));
    assert.deepEqual(got, { a1: 10.13, a2: 0.3, a3: null });
    db.close();
  } finally { cleanup(); }
});

test('050 adds a MARADMIN’s text and what cancelled it, and removes the cancellation notices kept as messages, with who read them', () => {
  const added = ['body', 'body_source', 'facts', 'cancelled_by', 'cancelled_at', 'text_checked_at'];
  const { path, cleanup } = atVersion(49, (db) => {
    db.pragma('foreign_keys = OFF');
    for (const column of added) db.exec(`ALTER TABLE maradmins DROP COLUMN ${column}`);
    const put = db.prepare("INSERT INTO maradmins (id, number, title, summary, url, published_at, fetched_at) VALUES (?, ?, ?, 's', 'https://x', '2026-12-01T00:00:00Z', 'x')");
    put.run('maradmin-612-26', '612/26', 'FY27 LATERAL MOVE');
    // A notice numbered 026/26 had taken the number of the MARADMIN 026/26 of January.
    put.run('maradmin-026-26', '026/26', 'CANCELLATION OF MARADMIN 431/25');
    put.run('maradmin-015-15', '015/15', 'CANCELLATION IS ISSUED TO CANCEL MARADMIN 219/15');
    for (const id of ['maradmin-612-26', 'maradmin-026-26']) db.prepare("INSERT INTO maradmin_user_state (user_id, maradmin_id, read_at) VALUES ('u1', ?, 'x')").run(id);
  });
  try {
    const db = openDatabase(path);
    assert.ok(migrationHistory(db).some((m) => m.id === 50 && m.name === '050_maradmin_text'));
    const columns = new Set((db.prepare('PRAGMA table_info(maradmins)').all() as Array<{ name: string }>).map((c) => c.name));
    for (const column of added) assert.ok(columns.has(column), column);
    assert.deepEqual((db.prepare('SELECT number, body, cancelled_by FROM maradmins ORDER BY number').all()), [{ number: '612/26', body: null, cancelled_by: null }]);
    assert.deepEqual((db.prepare('SELECT maradmin_id FROM maradmin_user_state').all()), [{ maradmin_id: 'maradmin-612-26' }]);
    assert.throws(() => db.prepare("UPDATE maradmins SET body_source = 'elsewhere'").run(), /CHECK/, 'the text’s source is the feed or the page');
    const upgrade = upgradeHistory(db).at(-1)!;
    assert.equal(upgrade.status, 'verified', 'the notices were removed on purpose, so the upgrade did not lose rows');
    assert.deepEqual(upgrade.service, [{ table: 'maradmin_user_state', before: 2, after: 1, intended: true }, { table: 'maradmins', before: 3, after: 1, intended: true }]);
    db.close();
  } finally { cleanup(); }
});

test('the migration plan has a row for every migration from 035 on, under its own name', () => {
  // 001 to 034 are grouped there and point at the code.
  const plan = readFileSync(new URL('../../docs/engineering/MIGRATION_PLAN.md', import.meta.url), 'utf8');
  const missing = BUILD_MIGRATIONS.filter((m) => m.id >= 35 && !plan.includes(`\n| ${String(m.id).padStart(3, '0')} | \`${m.name}\` | `)).map((m) => m.name);
  assert.deepEqual(missing, []);
});
