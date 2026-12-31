import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll } from './helpers.ts';
import { saveSchedule, placeHold, releaseHold, runDisposition, REDACTED } from '../../server/services/retention.ts';
import { buildInventory, inventoryMarkdown, DECLARATIONS } from '../../server/services/privacyInventory.ts';
import { purgeDeleted } from '../../server/services/records.ts';
import { addMember, removeMember } from '../../server/services/org.ts';
import { pruneSources } from '../../server/services/intake.ts';
import { ORG_ROLES, PLATFORM_ROLES, type OrgPermission } from '../../shared/permissions.ts';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
// Retention is an organization's, over the work shared with its units (ADR-0006); these entries are shared with G8.

async function withOldRecords() {
  const app = await startApp();
  const op = await app.setupOperator();
  const insert = (date: string, title: string) =>
    app.call('POST', '/api/records/activities', { token: op.token, body: { title, date, category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', visibility: 'unit', unit_id: 'G8' } });
  await insert(daysAgo(1200), 'Very old entry');
  await insert(daysAgo(900), 'Old entry');
  await insert(daysAgo(10), 'Recent entry');
  return { app, op };
}

test('nothing is disposed of until somebody enables a schedule', async () => {
  const { app, op } = await withOldRecords();
  try {
    // A schedule that exists but is off does nothing at all.
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'destroy', enabled: false }, op.id);
    const result = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.equal(result.lines.length, 0, 'a disabled schedule is not run');
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 3);
  } finally { await app.close(); }
});

test('a dry run reports what would go without touching anything', async () => {
  const { app, op } = await withOldRecords();
  try {
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'destroy', enabled: true, authority: 'GRS 2.2 item 010' }, op.id);
    const dry = runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id });
    const line = dry.lines.find((l) => l.record_type === 'activities')!;
    assert.equal(line.eligible, 2, 'the two entries older than a year are eligible');
    assert.equal(line.acted, 0, 'a dry run acts on nothing');
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 3);

    const applied = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.equal(applied.lines.find((l) => l.record_type === 'activities')!.acted, 2);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 1, 'only the recent entry survives');
  } finally { await app.close(); }
});

test('an instance-wide legal hold stops everything, and is recorded as having done so', async () => {
  const { app, op } = await withOldRecords();
  try {
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'destroy', enabled: true }, op.id);
    placeHold(app.ctx, 'G8', { scope: 'instance', reason: 'IG inquiry 2026-14' }, op.id);

    const result = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.match(result.blocked || '', /legal hold/i);
    assert.equal(result.lines.length, 0);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 3, 'nothing was removed');

    const run = app.ctx.db.prepare('SELECT * FROM disposition_runs ORDER BY at DESC LIMIT 1').get() as { detail: string };
    assert.match(run.detail, /hold/i, 'the blocked run is still on the record');
  } finally { await app.close(); }
});

test('a hold on one person spares their records and no one else’s', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const other = await app.register('rivera');
    await enroll(app, op.token, 'G8', other.id);
    const insert = (token: string, title: string) =>
      app.call('POST', '/api/records/activities', { token, body: { title, date: daysAgo(900), category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', visibility: 'unit', unit_id: 'G8' } });
    await insert(op.token, 'Operator old entry');
    await insert(other.token, 'Rivera old entry');

    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'destroy', enabled: true }, op.id);
    placeHold(app.ctx, 'G8', { scope: 'user', subject_id: other.id, reason: 'pending board action' }, op.id);

    const result = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    const line = result.lines.find((l) => l.record_type === 'activities')!;
    assert.equal(line.acted, 1, 'only the unheld record went');
    assert.equal(line.held, 1, 'the held one is reported, not silently skipped');

    const remaining = app.ctx.db.prepare('SELECT user_id FROM activities').all() as Array<{ user_id: string }>;
    assert.deepEqual(remaining.map((r) => r.user_id), [other.id], 'the held person keeps their record');
  } finally { await app.close(); }
});

test('anonymize keeps the countable facts and drops the words about a person', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    await app.call('POST', '/api/records/activities', {
      token: op.token,
      body: { title: 'Reconciled 30 ULOs', date: daysAgo(900), category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', visibility: 'unit', unit_id: 'G8', quantity: 30, unit_label: 'ULOs', result: 'cleared the backlog', notes: 'spoke to the vendor' },
    });
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'anonymize', enabled: true }, op.id);
    runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });

    const row = app.ctx.db.prepare('SELECT * FROM activities LIMIT 1').get() as Record<string, unknown>;
    assert.equal(row.title, REDACTED, 'free text is replaced by a marker that says why it is gone');
    assert.equal(row.result, REDACTED);
    assert.equal(row.notes, REDACTED);
    assert.equal(row.quantity, 30, 'the quantity survives, so aggregate history stays true');
    assert.equal(row.date, daysAgo(900), 'and so does the date it is counted in');
  } finally { await app.close(); }
});

test('the disposition log records every run, including the ones that removed nothing', async () => {
  const { app, op } = await withOldRecords();
  try {
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 36_000, disposition: 'destroy', enabled: true }, op.id);
    runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    const runs = app.ctx.db.prepare('SELECT * FROM disposition_runs').all() as Array<{ eligible: number; acted: number }>;
    assert.equal(runs.length, 1);
    assert.equal(runs[0].eligible, 0);
    assert.equal(runs[0].acted, 0, 'a run that did nothing is still a run that happened');
  } finally { await app.close(); }
});

test('retention is reachable only by an operator who has re-confirmed', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const member = await app.register('member');
    const forbidden = await app.call('GET', '/api/orgs/G8/retention', { token: member.token });
    assert.ok(forbidden.status === 403 || forbidden.status === 404, `a member cannot read retention (got ${forbidden.status})`);

    const run = await app.call('POST', '/api/orgs/G8/retention/run?apply=1', { token: member.token });
    assert.ok(run.status === 403 || run.status === 404, 'and certainly cannot run disposition');
  } finally { await app.close(); }
});

test('the inventory is built from the live schema and names its own gaps', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    saveSchedule(app.ctx, 'G8', { record_type: 'counselings', retain_days: 1825, disposition: 'review', enabled: true, authority: 'SSIC 1610' }, op.id);

    const inv = buildInventory(app.ctx, 'G8');
    const users = inv.tables.find((t) => t.table === 'users')!;
    assert.ok(users.purpose, 'a declared table carries its purpose');
    assert.equal(users.columns.find((c) => c.column === 'edipi')?.category, 'identifier');
    assert.equal(users.columns.find((c) => c.column === 'password_hash')?.category, 'authentication');

    const counselings = inv.tables.find((t) => t.table === 'counselings')!;
    assert.equal(counselings.retention?.retain_days, 1825, 'the schedule shows up against the table it governs');
    assert.equal(counselings.retention?.authority, 'SSIC 1610');

    assert.equal(users.stale.length, 0, 'the users declaration matches the live schema');
    assert.ok(Array.isArray(inv.summary.undeclared));
    assert.equal(typeof inv.summary.unclassifiedColumns, 'number');
  } finally { await app.close(); }
});

test('the inventory names, by role, everyone who can read the schedules, the holds, the runs, the roster loads and the trail', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const inv = buildInventory(app.ctx, 'G8');
    const access = (table: string) => inv.tables.find((t) => t.table === table)!.access!;
    const holders = (permission: OrgPermission) => Object.values(ORG_ROLES).filter((r) => r.permissions.includes(permission)).map((r) => `${r.label}s`);
    const readers: Array<[string, string[]]> = [
      ['retention_schedules', holders('org.retention')], ['legal_holds', holders('org.holds')], ['disposition_runs', holders('org.retention')],
      ['personnel_sync_runs', holders('org.personnel')],
      ['audit_log', [...holders('org.audit'), ...Object.values(PLATFORM_ROLES).filter((r) => r.permissions.includes('platform.audit')).map((r) => `${r.label}s`)]],
    ];
    for (const [table, roles] of readers) {
      assert.doesNotMatch(access(table), /The owner/, table);
      // A Lead Unit Manager named is not a Unit Manager named.
      for (const role of roles) assert.ok(access(table).replaceAll(`Lead ${role}`, '').includes(role), `${table} names ${role}: ${access(table)}`);
    }
    assert.match(access('legal_holds'), /Lead Vantage Administrators/, 'who hold the service-wide holds');
  } finally { await app.close(); }
});

test('a column added to the schema and not to the declaration is reported, not ignored', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    app.ctx.db.exec('ALTER TABLE users ADD COLUMN home_phone TEXT');
    const inv = buildInventory(app.ctx);
    const users = inv.tables.find((t) => t.table === 'users')!;
    assert.ok(users.unclassified.includes('home_phone'), 'an unclassified column is surfaced as a gap');
    assert.ok(inv.summary.unclassifiedColumns > 0);
    assert.match(inventoryMarkdown(inv), /unclassified/i);
  } finally { await app.close(); }
});

test('no declared column has drifted away from the schema', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const inv = buildInventory(app.ctx);
    const drifted = inv.tables.filter((t) => t.stale.length).map((t) => `${t.table}: ${t.stale.join(', ')}`);
    assert.deepEqual(drifted, [], `the shipped declaration names columns that do not exist:\n${drifted.join('\n')}`);
  } finally { await app.close(); }
});

test('every table in a fresh schema is declared, and every column in it classified', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const inv = buildInventory(app.ctx);
    assert.deepEqual(inv.summary.undeclared, [], 'declare each new table in server/services/privacyInventory.ts, with its purpose and authority');
    const unclassified = inv.tables.filter((t) => t.unclassified.length).map((t) => `${t.table}: ${t.unclassified.join(', ')}`);
    assert.deepEqual(unclassified, [], `classify each new column in its table's declaration:\n${unclassified.join('\n')}`);
  } finally { await app.close(); }
});

test('every table the inventory declares still exists', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const live = new Set((app.ctx.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((t) => t.name));
    for (const table of Object.keys(DECLARATIONS)) {
      assert.ok(live.has(table), `the inventory declares ${table}, which no longer exists`);
    }
  } finally { await app.close(); }
});

const longAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

test('the recycle-bin purge keeps what a hold covers, and leaves disposition evidence', async () => {
  const { app, op } = await withOldRecords();
  try {
    app.ctx.db.prepare('UPDATE activities SET deleted_at = ?').run(longAgo(40));
    const instance = placeHold(app.ctx, 'G8', { scope: 'instance', reason: 'IG inquiry 2026-14' }, op.id);
    const blocked = purgeDeleted(app.ctx);
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.records, 0);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 3, 'an instance hold stops the purge');
    app.ctx.db.prepare('UPDATE legal_holds SET released_at = ?, released_by = ? WHERE id = ?').run(new Date().toISOString(), op.id, instance.id);

    placeHold(app.ctx, 'G8', { scope: 'record_type', record_type: 'activities', reason: 'Awards board review' }, op.id);
    assert.equal(purgeDeleted(app.ctx).records, 0);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 3, 'a record-type hold keeps that type');
    app.ctx.db.prepare("UPDATE legal_holds SET released_at = ?, released_by = ? WHERE scope = 'record_type'").run(new Date().toISOString(), op.id);

    placeHold(app.ctx, 'G8', { scope: 'user', subject_id: op.id, reason: 'Personnel action' }, op.id);
    const personHeld = purgeDeleted(app.ctx);
    assert.equal(personHeld.records, 0, 'a person hold keeps that person’s rows');
    assert.equal(personHeld.held, 3);
    const evidence = app.ctx.db.prepare("SELECT record_type, held, acted, detail FROM disposition_runs WHERE detail LIKE 'recycle-bin purge%' OR record_type = '(recycle bin)'").all() as any[];
    assert.ok(evidence.length >= 3, 'every held-back purge is recorded as disposition evidence');
    assert.ok(evidence.every((r) => r.acted === 0));
    app.ctx.db.prepare("UPDATE legal_holds SET released_at = ?, released_by = ? WHERE scope = 'user'").run(new Date().toISOString(), op.id);

    const done = purgeDeleted(app.ctx);
    assert.equal(done.records, 3, 'with every hold released, the purge proceeds');
    const last = app.ctx.db.prepare("SELECT eligible, acted FROM disposition_runs WHERE record_type = 'activities' ORDER BY at DESC, rowid DESC LIMIT 1").get() as any;
    assert.deepEqual({ ...last }, { eligible: 3, acted: 3 });
  } finally { await app.close(); }
});

test('source bytes past the intake window are kept under a hold and released without one', async () => {
  const app = await startApp({ VANTAGE_INTAKE_RETAIN_DAYS: '30' });
  const op = await app.setupOperator();
  try {
    if (!app.ctx.config.intake.retainDays) app.ctx.config.intake.retainDays = 30;
    const insert = app.ctx.db.prepare(`INSERT INTO source_files (id, user_id, unit_id, visibility, filename, content_type, kind, byte_size, sha256, scan_status, content, created_at) VALUES (?, ?, NULL, 'private', 'old.csv', 'text/csv', 'delimited', 3, 'x', 'clean', ?, ?)`);
    insert.run('src-old', op.id, Buffer.from('a,b'), longAgo(60));
    placeHold(app.ctx, 'G8', { scope: 'record_type', record_type: 'work_items', reason: 'Audit of FY26 corrections' }, op.id);
    assert.equal(pruneSources(app.ctx), 0);
    assert.equal((app.ctx.db.prepare("SELECT byte_size FROM source_files WHERE id = 'src-old'").get() as any).byte_size, 3, 'a hold on imported work keeps its sources');
    app.ctx.db.prepare('UPDATE legal_holds SET released_at = ?, released_by = ?').run(new Date().toISOString(), op.id);
    placeHold(app.ctx, 'G8', { scope: 'user', subject_id: op.id, reason: 'Personnel action' }, op.id);
    assert.equal(pruneSources(app.ctx), 0, 'the uploader is under hold');
    app.ctx.db.prepare('UPDATE legal_holds SET released_at = ?, released_by = ?').run(new Date().toISOString(), op.id);
    assert.equal(pruneSources(app.ctx), 1);
    const kinds = app.ctx.db.prepare("SELECT held, acted FROM disposition_runs WHERE record_type = 'source_files' ORDER BY rowid").all() as any[];
    assert.deepEqual(kinds.map((k) => [k.held, k.acted]), [[1, 0], [1, 0], [0, 1]]);
    assert.throws(() => placeHold(app.ctx, 'G8', { scope: 'record_type', record_type: 'nonsense', reason: 'x' }, op.id), /cannot name/);
  } finally { await app.close(); }
});

test('an entry drafted from work can be purged and destroyed: its links are let go, its files and draft go with it', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const entryFromWork = async (title: string) => {
      const item = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title } });
      await app.call('POST', `/api/work/items/${item.body.id}/claim`, { token: op.token, body: {} });
      const action = await app.call('POST', `/api/work/items/${item.body.id}/actions`, { token: op.token, body: { kind: 'worked', note: 'cleared', draft_record: true } });
      assert.equal(action.status, 201, JSON.stringify(action.body));
      return { activityId: action.body.activity_id as string, actionId: action.body.action.id as string };
    };
    const attach = (recordId: string) => app.ctx.db.prepare(`INSERT INTO attachments (id, record_table, record_id, uploaded_by, original_name, mime_type, size_bytes, sha256, content, created_at)
      VALUES (?, 'activities', ?, ?, 'memo.txt', 'text/plain', 4, 'x', ?, ?)`).run(`att-${recordId}`, recordId, op.id, Buffer.from('memo'), new Date().toISOString());

    // The recycle bin: one such entry used to fail the whole purge on a foreign key, every six hours, for good.
    const binned = await entryFromWork('Clear ULO 1');
    app.ctx.db.prepare('INSERT INTO record_drafts (id, user_id, title, activity_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('draft-1', op.id, 'Clear ULO 1', binned.activityId, new Date().toISOString(), new Date().toISOString());
    attach(binned.activityId);
    assert.equal((await app.call('DELETE', `/api/records/activities/${binned.activityId}`, { token: op.token })).status, 200);
    // A second ago, so the purge's cutoff (strictly earlier than now) cannot fall in the same millisecond as the delete.
    app.ctx.db.prepare('UPDATE activities SET deleted_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), binned.activityId);
    const purged = purgeDeleted(app.ctx, 0);
    assert.equal(purged.records, 1);
    assert.equal(purged.attachments, 1);
    const action = app.ctx.db.prepare('SELECT activity_id FROM work_actions WHERE id = ?').get(binned.actionId) as { activity_id: string | null };
    assert.equal(action.activity_id, null, 'the work history keeps its entry, without the link');
    assert.equal(app.ctx.db.prepare('SELECT 1 FROM record_drafts WHERE id = ?').get('draft-1'), undefined, 'the saved draft goes with its entry');

    // A retention schedule that destroys entries takes their attached files too.
    const kept = await entryFromWork('Clear ULO 2');
    attach(kept.activityId);
    app.ctx.db.prepare('UPDATE activities SET date = ? WHERE id = ?').run(daysAgo(900), kept.activityId);
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'destroy', enabled: true }, op.id);
    const result = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.equal(result.lines.find((l) => l.record_type === 'activities')!.acted, 1);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM attachments').get() as { n: number }).n, 0, 'destroyed entries used to leave their files behind');
  } finally { await app.close(); }
});

test('anonymized entries are done: the next run neither counts nor touches them again', async () => {
  const { app, op } = await withOldRecords();
  try {
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'anonymize', enabled: true }, op.id);
    const first = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([first.eligible, first.acted], [2, 2]);
    const second = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([second.eligible, second.acted], [0, 0], 'the same two rows used to be reported and rewritten at every run');
  } finally { await app.close(); }
});

test('an anonymize run keeps what a person under a legal hold said, as it keeps their files, and takes it once the hold is released', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const sato = await app.register('sato');
    await enroll(app, op.token, 'G8', sato.id, 'sncoic');
    sato.token = (await app.login('sato')).body.token;
    const entry = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Reconciled the ledger', date: daysAgo(900), category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', visibility: 'unit', unit_id: 'G8' } });
    const base = `/api/records/activities/${entry.body.id}`;
    const said = await app.call('POST', `${base}/comments`, { token: sato.token, body: { body: 'Evidence: the ledger was altered on 3 May.' } });
    assert.equal(said.status, 201, JSON.stringify(said.body));
    const noted = await app.call('POST', `${base}/comments`, { token: op.token, body: { body: 'Noted, @sato.' } });
    assert.equal(noted.status, 201, JSON.stringify(noted.body));
    assert.deepEqual(noted.body.mentions, [sato.id]);
    const asked = await app.call('POST', `${base}/requests`, { token: op.token, body: { kind: 'clarification_request', addressee_id: sato.id, body: 'Which ledger?' } });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));

    placeHold(app.ctx, 'G8', { scope: 'user', subject_id: sato.id, reason: 'IG inquiry 2026-14' }, op.id);
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'anonymize', enabled: true }, op.id);
    const line = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.equal(line.acted, 1, 'the entry is anonymized: its owner is not under the hold');
    const comment = (id: string) => ({ ...(app.ctx.db.prepare('SELECT body, mentions, state FROM comments WHERE id = ?').get(id) as { body: string; mentions: string; state: string | null }) });
    assert.deepEqual(comment(said.body.id), { body: 'Evidence: the ledger was altered on 3 May.', mentions: '[]', state: null }, 'the hold keeps what Sato said; it used to be redacted');
    assert.deepEqual(comment(noted.body.id), { body: REDACTED, mentions: '[]', state: null }, 'what the operator said goes with the entry’s words');
    assert.deepEqual(comment(asked.body.id), { body: REDACTED, mentions: '[]', state: 'closed' });

    // Released, the hold keeps it no longer: the next run takes it, though the entry itself is done.
    app.ctx.db.prepare('UPDATE legal_holds SET released_at = ?, released_by = ?').run(new Date().toISOString(), op.id);
    const next = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([next.eligible, next.acted, next.discussions], [0, 0, 1]);
    assert.equal(comment(said.body.id).body, REDACTED);
  } finally { await app.close(); }
});

test('a record anonymized before its discussion went with its words has the discussion taken at the next run, and a run with nothing left changes nothing', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const rivera = await app.register('rivera');
    await enroll(app, op.token, 'G8', rivera.id);
    const db = app.ctx.db;
    const at = longAgo(800);
    // As a run before migration 038 left them: the entries anonymized, what was said on them as it was said.
    const anonymized = db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, date, title, result, notes, created_at, updated_at) VALUES (?, ?, 'G8', 'unit', ?, ?, ?, ?, ?, ?)");
    anonymized.run('a-op', op.id, daysAgo(900), REDACTED, REDACTED, REDACTED, at, at);
    anonymized.run('a-rivera', rivera.id, daysAgo(900), REDACTED, REDACTED, REDACTED, at, at);
    const say = db.prepare("INSERT INTO comments (id, record_table, record_id, author_id, unit_id, body, mentions, kind, addressee_id, state, created_at) VALUES (?, 'activities', ?, ?, 'G8', ?, ?, ?, ?, ?, ?)");
    say.run('k-op', 'a-op', op.id, 'Words said before the upgrade, @rivera.', JSON.stringify([rivera.id]), 'comment', null, null, at);
    say.run('k-ask', 'a-op', op.id, 'Which vendor was it?', '[]', 'clarification_request', rivera.id, 'open', at);
    say.run('k-on-rivera', 'a-rivera', op.id, 'Words on an entry whose Marine is under a hold.', '[]', 'comment', null, null, at);
    db.prepare("INSERT INTO notifications (id, user_id, kind, title, org_id, entity, entity_id, created_at) VALUES ('n-ask', ?, 'clarification_request', 'A question for you', 'G8', 'activities', 'a-op', ?)").run(rivera.id, at);
    placeHold(app.ctx, 'G8', { scope: 'user', subject_id: rivera.id, reason: 'Personnel action' }, op.id);
    // What the held person said on an entry that is not theirs is kept by the hold, and is no work left for a run.
    say.run('k-rivera', 'a-op', rivera.id, 'What the held Marine said.', '[]', 'comment', null, null, at);
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'anonymize', enabled: true }, op.id);
    const comments = () => db.prepare('SELECT id, body, mentions, state FROM comments ORDER BY id').all().map((r) => ({ ...(r as object) }));
    const runs = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'disposition_run'").get() as { n: number }).n;
    const before = comments();

    const preview = runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([preview.eligible, preview.acted, preview.discussions], [0, 0, 1], 'a preview names the discussion it would take');
    assert.deepEqual(comments(), before, 'and takes nothing');
    // The console asks for its preview over the route, and offers a run only when the preview names work for one.
    const shown = await app.call('POST', '/api/orgs/G8/retention/run', { token: op.token });
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    assert.equal(shown.body.lines.find((l: { record_type: string }) => l.record_type === 'activities').discussions, 1);
    assert.deepEqual(comments(), before);

    const applied = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([applied.eligible, applied.acted, applied.held, applied.discussions], [0, 0, 1, 1]);
    assert.deepEqual(comments(), [
      { id: 'k-ask', body: REDACTED, mentions: '[]', state: 'closed' },
      { id: 'k-on-rivera', body: 'Words on an entry whose Marine is under a hold.', mentions: '[]', state: null },
      { id: 'k-op', body: REDACTED, mentions: '[]', state: null },
      { id: 'k-rivera', body: 'What the held Marine said.', mentions: '[]', state: null },
    ], 'words said before the upgrade used to stay for good');
    assert.equal(db.prepare("SELECT 1 FROM notifications WHERE id = 'n-ask'").get(), undefined, 'its notices go');
    assert.equal(runs(), 1, 'the run is audited');
    assert.match((db.prepare("SELECT detail FROM disposition_runs WHERE record_type = 'activities' AND dry_run = 0").get() as { detail: string }).detail, /discussion on 1 record anonymized earlier redacted/);

    const after = comments();
    const again = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([again.eligible, again.acted, again.discussions], [0, 0, undefined]);
    assert.deepEqual(comments(), after);
    assert.equal(runs(), 1);
  } finally { await app.close(); }
});

test('a record a person under a legal hold wrote on, or added a file to, is destroyed by neither a schedule nor the recycle bin until the hold is released', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const rivera = await app.register('rivera');
    await enroll(app, op.token, 'G8', rivera.id, 'sncoic');
    rivera.token = (await app.login('rivera')).body.token;
    const db = app.ctx.db;
    const entry = async (title: string) => {
      const made = await app.call('POST', '/api/records/activities', { token: op.token, body: { title, date: daysAgo(900), category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', visibility: 'unit', unit_id: 'G8' } });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      return made.body.id as string;
    };
    const attach = (id: string, recordId: string, deletedAt: string | null = null) => db.prepare(`INSERT INTO attachments (id, record_table, record_id, uploaded_by, unit_id, original_name, mime_type, size_bytes, sha256, content, created_at, deleted_at)
      VALUES (?, 'activities', ?, ?, 'G8', 'memo.txt', 'text/plain', 4, ?, ?, ?, ?)`).run(id, recordId, rivera.id, id, Buffer.from('memo'), longAgo(800), deletedAt);
    // None of these is Rivera's: one Rivera commented on, one Rivera added a file to, one whose file Rivera has since
    // taken off again, which the bin keeps for the hold too, and one Rivera never touched.
    const commented = await entry('Commented on by Rivera');
    const said = await app.call('POST', `/api/records/activities/${commented}/comments`, { token: rivera.token, body: { body: 'The ledger was altered on 3 May.' } });
    assert.equal(said.status, 201, JSON.stringify(said.body));
    const filed = await entry('Holds a file from Rivera');
    attach('file-rivera', filed);
    const removed = await entry('Held a file from Rivera');
    attach('file-removed', removed, longAgo(40));
    const untouched = await entry('Nothing from Rivera');
    const rows = () => (db.prepare('SELECT id FROM activities ORDER BY title').all() as Array<{ id: string }>).map((r) => r.id);
    const words = () => (db.prepare('SELECT id FROM comments UNION ALL SELECT id FROM attachments ORDER BY 1').all() as Array<{ id: string }>).map((r) => r.id);
    const all = [said.body.id as string, 'file-rivera', 'file-removed'].sort();

    placeHold(app.ctx, 'G8', { scope: 'user', subject_id: rivera.id, reason: 'IG inquiry 2026-14' }, op.id);
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'destroy', enabled: true }, op.id);
    const run = (dryRun: boolean) => runDisposition(app.ctx, { orgId: 'G8', dryRun, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    const preview = run(true);
    assert.deepEqual([preview.eligible, preview.held], [1, 3], 'a preview counts what the hold keeps as held, not as due');
    const applied = run(false);
    assert.deepEqual([applied.eligible, applied.acted, applied.held], [1, 1, 3], 'and the run does what the preview said');
    assert.deepEqual(rows(), [commented, removed, filed], 'only the entry with nothing from Rivera went');
    assert.deepEqual(words(), all, 'what Rivera said and filed is still there');

    // The same three in the recycle bin, past its thirty days.
    db.prepare('UPDATE activities SET deleted_at = ?').run(longAgo(40));
    const purge = purgeDeleted(app.ctx);
    assert.deepEqual([purge.records, purge.attachments, purge.comments, purge.held], [0, 0, 0, 3]);
    assert.deepEqual(rows(), [commented, removed, filed]);
    assert.deepEqual(words(), all);

    db.prepare('UPDATE legal_holds SET released_at = ?, released_by = ?').run(new Date().toISOString(), op.id);
    const released = purgeDeleted(app.ctx);
    assert.deepEqual([released.records, released.attachments, released.comments, released.held], [3, 2, 1, 0], 'released, they go');
    assert.deepEqual([rows(), words()], [[], []]);
    assert.equal(rows().includes(untouched), false);
  } finally { await app.close(); }
});

test('a hold on a leader keeps whole what they wrote, recorded, amended or reviewed on anyone’s record: no schedule and no purge takes it until the release', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const rivera = await app.register('rivera');
    await enroll(app, op.token, 'G8', rivera.id, 'sncoic');
    const db = app.ctx.db;
    const at = longAgo(900); const day = daysAgo(900);
    // Every record is the operator's. For each kind: what Rivera wrote on it, and one nobody is named on, whose empty author
    // column must leave it neither held nor passed over.
    const counseling = db.prepare("INSERT INTO counselings (id, user_id, counselor_id, unit_id, visibility, date, summary, created_at, updated_at) VALUES (?, ?, ?, 'G8', 'unit', ?, ?, ?, ?)");
    counseling.run('c-wrote', op.id, rivera.id, day, 'What Rivera counseled.', at, at);
    counseling.run('c-amended', op.id, null, day, 'What Rivera corrected.', at, at);
    counseling.run('c-nobody', op.id, null, day, 'The operator’s own notes.', at, at);
    db.prepare(`INSERT INTO counseling_revisions (id, counseling_id, unit_id, revision, content, amended_by, reason, changed, created_at) VALUES ('r-1', 'c-amended', 'G8', 1, '{"summary":"Before"}', ?, 'Rivera’s reason.', 'summary', ?)`).run(rivera.id, at);
    const award = db.prepare("INSERT INTO awards (id, user_id, recorded_by, unit_id, visibility, date, name, citation, created_at, updated_at) VALUES (?, ?, ?, 'G8', 'unit', ?, 'Certificate of Commendation', ?, ?, ?)");
    award.run('a-recorded', op.id, rivera.id, day, 'What Rivera recommended.', at, at);
    award.run('a-nobody', op.id, null, day, 'Copied from the certificate.', at, at);
    db.prepare("INSERT INTO duty_types (id, org_id, code, name, created_at, updated_at) VALUES ('dt-1', 'G8', 'WATCH', 'Section watch', ?, ?)").run(at, at);
    const duty = db.prepare("INSERT INTO duties (id, user_id, recorded_by, unit_id, duty_type_id, title, date, start_time, end_date, end_time, hours, days, submitted_at, created_at, updated_at) VALUES (?, ?, ?, 'G8', 'dt-1', ?, ?, '08:00', ?, '16:00', 8, 1, ?, ?, ?)");
    duty.run('d-recorded', op.id, rivera.id, 'What Rivera recorded.', day, day, at, at, at);
    duty.run('d-reviewed', op.id, null, 'What Rivera sent back.', day, day, at, at, at);
    duty.run('d-nobody', op.id, null, 'Stood without a recorder.', day, day, at, at, at);
    db.prepare("INSERT INTO duty_reviews (id, duty_id, unit_id, actor_id, event, from_status, to_status, reason, created_at) VALUES ('v-1', 'd-reviewed', 'G8', ?, 'returned', 'pending', 'returned', 'Rivera’s review.', ?)").run(rivera.id, at);
    // An earlier run anonymized this one, before the hold. A comment and a file have been added to it since.
    counseling.run('c-done', op.id, rivera.id, day, REDACTED, at, at);
    db.prepare("UPDATE counselings SET strengths = @r, improvements = @r, goals_set = @r, counselor_name = @r, particulars = @r WHERE id = 'c-done'").run({ r: REDACTED });
    const say = db.prepare("INSERT INTO comments (id, record_table, record_id, author_id, unit_id, body, mentions, kind, created_at, deleted_at) VALUES (?, 'counselings', ?, ?, 'G8', 'Said by the operator.', '[]', 'comment', ?, ?)");
    const attach = db.prepare(`INSERT INTO attachments (id, record_table, record_id, uploaded_by, unit_id, original_name, mime_type, size_bytes, sha256, content, created_at, deleted_at)
      VALUES (?, 'counselings', ?, ?, 'G8', 'memo.txt', 'text/plain', 4, ?, ?, ?, ?)`);
    for (const [on, gone] of [['c-done', null], ['c-wrote', longAgo(40)]] as const) {
      say.run(`k-${on}`, on, op.id, at, gone);
      attach.run(`f-${on}`, on, op.id, on, Buffer.from('memo'), at, gone);
    }

    const kinds = ['counselings', 'awards', 'duties'] as const;
    const everything = () => ['counselings', 'counseling_revisions', 'awards', 'duties', 'duty_reviews', 'comments', 'attachments']
      .flatMap((t) => (db.prepare(`SELECT * FROM ${t} ORDER BY id`).all() as Array<Record<string, unknown>>).map((r) => ({ ...r })));
    const written = () => everything().filter((r) => !String(r.id).endsWith('-nobody'));
    const ids = (table: string) => (db.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as Array<{ id: string }>).map((r) => r.id);
    const schedule = (disposition: 'anonymize' | 'destroy') => kinds.forEach((record_type) => saveSchedule(app.ctx, 'G8', { record_type, retain_days: 365, disposition, enabled: true }, op.id));
    const run = (dryRun: boolean) => { const { lines } = runDisposition(app.ctx, { orgId: 'G8', dryRun, actorId: op.id }); return kinds.map((k) => { const l = lines.find((x) => x.record_type === k)!; return [l.eligible, l.acted, l.held, l.files ?? 0, l.discussions ?? 0]; }); };

    const hold = placeHold(app.ctx, 'G8', { scope: 'user', subject_id: rivera.id, reason: 'IG inquiry 2026-14' }, op.id);
    const before = written();
    schedule('anonymize');
    assert.deepEqual(run(true), [[1, 0, 3, 0, 0], [1, 0, 1, 0, 0], [1, 0, 2, 0, 0]], 'a preview counts what Rivera wrote as held');
    assert.deepEqual(run(false), [[1, 1, 3, 0, 0], [1, 1, 1, 0, 0], [1, 1, 2, 0, 0]], 'and the run does what the preview said');
    assert.deepEqual(written(), before, 'nothing on a record Rivera wrote is redacted or removed');
    assert.equal((db.prepare("SELECT summary FROM counselings WHERE id = 'c-nobody'").get() as { summary: string }).summary, REDACTED);

    schedule('destroy');
    assert.deepEqual(run(false), [[1, 1, 3, 0, 0], [1, 1, 1, 0, 0], [1, 1, 2, 0, 0]]);
    assert.deepEqual(everything(), before, 'only the records with no word of Rivera’s went');

    for (const k of kinds) db.prepare(`UPDATE ${k} SET deleted_at = ?`).run(longAgo(40));
    const kept = purgeDeleted(app.ctx);
    assert.deepEqual([kept.records, kept.attachments, kept.comments, kept.held], [0, 0, 0, 6], 'nor does the recycle bin, or anything taken off such a record');
    assert.deepEqual(kinds.map(ids), [['c-amended', 'c-done', 'c-wrote'], ['a-recorded'], ['d-recorded', 'd-reviewed']]);
    assert.equal(ids('comments').length + ids('attachments').length, 4);

    releaseHold(app.ctx, 'G8', hold.id, op.id);
    const released = purgeDeleted(app.ctx);
    assert.deepEqual([released.records, released.held], [6, 0], 'released, they go');
    assert.deepEqual(everything(), []);
  } finally { await app.close(); }
});

test('a Unit Instance can hold somebody who has left it, whose shared records it still keeps, and nobody who never served there', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const rivera = await app.register('rivera');
    const sato = await app.register('sato');
    await enroll(app, op.token, 'G8', rivera.id);
    const token = (await app.login('rivera')).body.token as string;
    const made = await app.call('POST', '/api/records/activities', { token, body: { title: 'Reconciled the ledger', date: daysAgo(900), category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', visibility: 'unit', unit_id: 'G8' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    removeMember(app.ctx, rivera.id, 'G8', op.id);
    const people = async (q: string) => (await app.call('GET', `/api/orgs/G8/holds/people?q=${q}`, { token: op.token })).body.people;
    const hold = () => placeHold(app.ctx, 'G8', { scope: 'user', subject_id: rivera.id, reason: 'IG inquiry 2026-14' }, op.id);
    const open = async () => ((await app.call('GET', '/api/orgs/G8/retention', { token: op.token })).body.holds as Array<{ id: string; subject_name: string | null }>).map((h) => [h.id, h.subject_name]);

    const placed = hold();
    const [found] = await people('rivera');
    assert.deepEqual([found.id, found.left], [rivera.id, true], 'the form offers them, marked as having left');
    assert.deepEqual(await open(), [[placed.id, `${found.rank} ${found.name}`]], 'and the open hold says who it covers');
    saveSchedule(app.ctx, 'G8', { record_type: 'activities', retain_days: 365, disposition: 'anonymize', enabled: true }, op.id);
    const line = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }).lines.find((l) => l.record_type === 'activities')!;
    assert.deepEqual([line.eligible, line.acted, line.held], [0, 0, 1]);
    releaseHold(app.ctx, 'G8', placed.id, op.id);

    // Memberships that ended before their history was kept have no period: what they shared there still says they served.
    app.ctx.db.prepare('DELETE FROM unit_membership_periods WHERE user_id = ?').run(rivera.id);
    assert.equal((await people('rivera')).length, 1);
    releaseHold(app.ctx, 'G8', hold().id, op.id);
    app.ctx.db.prepare("UPDATE activities SET visibility = 'private'").run();
    assert.throws(hold, /A hold can name only a person in this Unit Instance\./, 'a private entry is no tie to the Unit Instance');

    assert.throws(() => placeHold(app.ctx, 'G8', { scope: 'user', subject_id: sato.id, reason: 'IG inquiry 2026-14' }, op.id), /A hold can name only a person in this Unit Instance\./);
    assert.deepEqual(await people('sato'), []);
    // Vantage staff may hold them everywhere. That is listed here without a name, as it was.
    const everywhere = placeHold(app.ctx, null, { scope: 'user', subject_id: rivera.id, reason: 'IG inquiry 2026-15' }, op.id);
    app.ctx.db.prepare("UPDATE activities SET visibility = 'unit'").run();
    assert.deepEqual(await open(), [[everywhere.id, null]]);

    // Two people of one rank and name are told apart by the unit each serves in here, and one who has left by their last.
    // Nobody else's unit is sent: whoever places holds need not hold the member list.
    for (const unit of ['Budget', 'Travel']) {
      const cell = await app.call('POST', '/api/org/units', { token: op.token, body: { name: `${unit} Cell`, short_name: unit, parent_id: 'G8' } });
      assert.equal(cell.status, 201, JSON.stringify(cell.body));
      app.ctx.db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, active, created_at, updated_at) VALUES (?, ?, 'x', 'Casey', 'Reed', 'Sgt', 1, '2026-01-01', '2026-01-01')").run(unit, unit.toLowerCase());
      addMember(app.ctx, unit, cell.body.id, { primary: true });
    }
    const units = async (q: string) => (await people(q)).map((p: { name: string; unit?: string; left?: true }) => [p.name, p.unit, p.left]);
    assert.deepEqual(await units('reed'), [['Casey Reed', 'Budget', undefined], ['Casey Reed', 'Travel', undefined]]);
    removeMember(app.ctx, 'Travel', (app.ctx.db.prepare("SELECT unit_id FROM unit_members WHERE user_id = 'Travel'").get() as { unit_id: string }).unit_id, op.id);
    assert.deepEqual(await units('reed'), [['Casey Reed', 'Budget', undefined], ['Casey Reed', 'Travel', true]]);
    assert.equal((await units('')).filter(([, unit]: unknown[]) => unit).length, 2);
    app.ctx.db.prepare("UPDATE users SET rank_id = 'Cpl' WHERE id = 'Travel'").run();
    assert.deepEqual((await units('reed')).map(([, unit]: unknown[]) => unit), [undefined, undefined], 'another rank tells them apart');

    // A name that many people have: twenty are offered, and the form is told when there are more.
    const at = new Date().toISOString();
    const search = async (n: number) => {
      app.ctx.db.prepare("INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, active, created_at, updated_at) VALUES (?, ?, 'x', 'Jordan', 'Adams', 'Sgt', 1, ?, ?)").run(`many-${n}`, `many.${n}`, at, at);
      addMember(app.ctx, `many-${n}`, 'G8', { primary: true });
      const { body } = await app.call('GET', '/api/orgs/G8/holds/people?q=adams', { token: op.token });
      return [body.people.length, body.more];
    };
    for (let n = 1; n < 20; n++) await search(n);
    assert.deepEqual([await search(20), await search(21)], [[20, false], [20, true]]);
  } finally { await app.close(); }
});

test('the holds over the whole service say whom each covers, to those who may place them', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const [rivera, sato] = [await app.register('rivera', { rank_id: 'SSgt' }), await app.register('sato', { rank_id: 'Cpl' })];
    const place = (body: Record<string, unknown>) => placeHold(app.ctx, null, { reason: 'IG inquiry 2026-15', ...body } as Parameters<typeof placeHold>[2], op.id).id;
    const [one, two, kind] = [place({ scope: 'user', subject_id: rivera.id }), place({ scope: 'user', subject_id: sato.id }), place({ scope: 'record_type', record_type: 'awards' })];
    // One stored when the form still sent the person chosen before the kind of hold was changed: it is on nobody.
    app.ctx.db.prepare('UPDATE legal_holds SET subject_id = ? WHERE id = ?').run(op.id, kind);
    const listed = await app.call('GET', '/api/platform/holds', { token: op.token });
    assert.equal(listed.status, 200);
    const names = new Map((listed.body.holds as Array<{ id: string; subject_name: string | null }>).map((h) => [h.id, h.subject_name]));
    const name = (id: string) => { const u = app.ctx.db.prepare('SELECT rank_id, first_name, last_name FROM users WHERE id = ?').get(id) as { rank_id: string; first_name: string; last_name: string }; return `${u.rank_id} ${u.first_name} ${u.last_name}`; };
    assert.deepEqual([one, two, kind].map((id) => names.get(id)), [name(rivera.id), name(sato.id), null]);
    const inUnit = await app.call('GET', '/api/orgs/G8/retention', { token: op.token });
    assert.equal((inUnit.body.holds as Array<{ id: string; subject_name: string | null }>).find((h) => h.id === kind)!.subject_name, null);
    assert.equal((await app.call('GET', '/api/platform/holds', { token: rivera.token })).status, 403);
    // Nor does the trail say that the hold on a kind of record was on that person when it is released.
    releaseHold(app.ctx, null, kind, op.id);
    releaseHold(app.ctx, null, one, op.id);
    const released = (id: string) => (app.ctx.db.prepare("SELECT subject_id FROM audit_log WHERE action = 'legal_hold_released' AND entity_id = ?").get(id) as { subject_id: string | null }).subject_id;
    assert.deepEqual([kind, one].map(released), [null, rivera.id]);
  } finally { await app.close(); }
});
