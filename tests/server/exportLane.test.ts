import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { scheduledJobs } from '../../server/app.ts';
import { DATA_TRANSFERS, infrastructureFileProblem } from '../../shared/dataTransfer.ts';
import { EXPORTS_PER_PERSON, inExportLine } from '../../server/services/exportLane.ts';
import { UNIT_EXPORT_BATCH, UNIT_EXPORT_TABLES, unitExport } from '../../server/services/unitExport.ts';
import { drawInstanceArchive, exportInstance } from '../../server/services/exports.ts';
import { SPOOL_IN_MEMORY, SPOOL_OWNER, SPOOL_PREFIX, Spool, sweepSpools } from '../../server/lib/spool.ts';
import { todayOf } from '../../server/lib/zone.ts';
import { sessionDigest, currentSessionUser } from '../../server/auth/sessions.ts';
import { scopeFor } from '../../server/authz/scope.ts';
import { hydrate } from '../../server/services/records.ts';
import { audit } from '../../server/services/audit.ts';
import { AUDIT_EXPORT_PAGE } from '../../server/services/auditQuery.ts';
import { newId } from '../../server/lib/ids.ts';

/**
 * The export lane (ADR-0057): every bulk download but the database backup waits its turn in one line, is decided again at
 * its turn and once drawn (ADR-0035), leaves with its length and one audit entry, and is spooled to a private file when
 * large. The unit export, once read whole and sent in one piece, is read in batches into the same JSON.
 */

type Person = { token: string; id: string };
let app: TestApp;
let op: Person;
let marine: Person;
let activityId = '';
let draftId = '';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const login = async (username: string) => (await app.login(username)).body.token as string;
const audited = (action: string) => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action) as { n: number }).n;
const download = (token: string, path: string) => app.call('GET', path, { token, binary: true });

/** Lines a test holds, released after it whether it passed or not, so one failure does not leave the next waiting. */
const heldLines = new Set<() => Promise<void>>();

/** Holds the line: whatever is asked for next waits behind this until `release`. */
function holdLine() {
  let release!: () => void;
  const blocker = new Promise<void>((r) => { release = r; });
  const held = inExportLine(() => blocker);
  const done = async () => { release(); heldLines.delete(done); await held; };
  heldLines.add(done);
  return { release: done };
}
afterEach(async () => { for (const done of [...heldLines]) await done(); });

/** Whether a request is still waiting after a pause many times longer than a small export takes. */
async function waiting(request: Promise<unknown>) {
  let answered = false;
  void request.then(() => { answered = true; }, () => { answered = true; });
  await new Promise((r) => setTimeout(r, 150));
  return !answered;
}

/** Everything a spool holds, as it would be sent. */
async function contents(spool: Spool): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const sink = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
  await spool.send(sink as unknown as ServerResponse);
  await finished(sink);
  return Buffer.concat(chunks);
}

// This file's spools go in a directory of its own, so another process's exports are not counted with them.
const ROOT = mkdtempSync(join(tmpdir(), 'lane-test-'));
process.env.TMPDIR = ROOT;
const spoolsLeft = () => readdirSync(ROOT).filter((n) => n.startsWith(SPOOL_PREFIX)).length;
/** Spools left once the server has finished with them: the reader has the last byte a moment before its spool goes. */
async function spoolsLeftAfter() {
  for (let i = 0; i < 40 && spoolsLeft(); i += 1) await new Promise((r) => setTimeout(r, 25));
  return spoolsLeft();
}

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  const setup = await app.setupOperator();
  op = { id: setup.id, token: await login('bolger') };
  marine = await app.register('lanemarine');
  await enroll(app, op.token, 'G8', marine.id);
  marine.token = await login('lanemarine');
  const entry = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Reconciled thirty obligations', visibility: 'unit', date: day(-5), quantity: 30, unit_label: 'ULOs' } });
  assert.equal(entry.status, 201, JSON.stringify(entry.body));
  activityId = entry.body.id;
  const draft = await app.call('POST', '/api/studio/reports', { token: op.token, body: { title: 'Quarterly input', period_start: day(-30), period_end: day(1) } });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  draftId = draft.body.id;
  const saved = await app.call('POST', `/api/studio/reports/${draftId}/revisions`, { token: op.token, body: { sections: [{ heading: 'Mission', body: 'Reconciled thirty obligations.', source_ids: [] }], sources: [] } });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
});
after(async () => { await app.close(); rmSync(ROOT, { recursive: true, force: true }); });

/**
 * Every bulk download in the lane, as a request the operator may make, and the audit action it leaves. The database
 * backup has its own streamed, checked path (ADR-0041); a personal import's GET routes list imports, not files.
 */
const LANE: Record<string, { path: () => string; action: string }> = {
  'GET /api/platform/export': { path: () => '/api/platform/export', action: 'instance_export' },
  'GET /api/orgs/:orgId/export': { path: () => '/api/orgs/G8/export', action: 'organization_export' },
  'GET /api/orgs/:orgId/roster.csv': { path: () => '/api/orgs/G8/roster.csv', action: 'organization_roster_exported' },
  'GET /api/orgs/:orgId/configuration/export': { path: () => '/api/orgs/G8/configuration/export', action: 'unit_configuration_exported' },
  'GET /api/orgs/:orgId/audit/export': { path: () => '/api/orgs/G8/audit/export?format=json', action: 'organization_audit_exported' },
  'GET /api/platform/audit/export': { path: () => '/api/platform/audit/export', action: 'platform_audit_exported' },
  'GET /api/org/units/:unitId/export': { path: () => '/api/org/units/G8/export', action: 'export' },
  'GET /api/me/export': { path: () => '/api/me/export?format=json', action: 'export_personal' },
  'GET /api/records/:table/:id/export': { path: () => `/api/records/activities/${activityId}/export?format=csv`, action: 'export_record' },
  'GET /api/reports/csv': { path: () => '/api/reports/csv?period=all', action: 'export_csv' },
  'GET /api/reports/pdf': { path: () => '/api/reports/pdf?period=all', action: 'export_pdf' },
  'GET /api/reports/analysis.pdf': { path: () => '/api/reports/analysis.pdf?period=all', action: 'export_pdf' },
  'GET /api/studio/reports/:id/revisions/:revision/export.txt': { path: () => `/api/studio/reports/${draftId}/revisions/1/export.txt`, action: 'export_report_revision' },
  'GET /api/report-center/export': { path: () => `/api/report-center/export?${new URLSearchParams({ type: 'unit', unit_id: 'G8', format: 'csv' })}`, action: 'export_report' },
};
const NOT_IN_LANE = ['GET /api/platform/backup', 'GET /api/me/imports', 'GET /api/me/imports/:id'];

test('every bulk download waits its turn in the one export line, and leaves with its length and one audit entry', async () => {
  const listed = DATA_TRANSFERS.flatMap((t) => t.routes).filter((r) => r.startsWith('GET ') && !NOT_IN_LANE.includes(r));
  assert.deepEqual(Object.keys(LANE).sort(), listed.sort(), 'every GET route the data transfers list, but the backup, goes through the lane');
  for (const [route, { path, action }] of Object.entries(LANE)) {
    const before = audited(action);
    const line = holdLine();
    const asked = download(op.token, path());
    assert.equal(await waiting(asked), true, `${route} waits its turn`);
    assert.equal(audited(action), before, `${route}: nothing audited while it waits`);
    await line.release();
    const file = await asked;
    assert.equal(file.status, 200, `${route}: ${file.buffer!.toString('utf8').slice(0, 200)}`);
    assert.match(file.headers.get('content-disposition') || '', /^attachment; filename="vantage-[^"]+"$/, route);
    assert.equal(Number(file.headers.get('content-length')), file.buffer!.length, `${route} states its length`);
    assert.ok(file.buffer!.length > 0, route);
    assert.equal(audited(action), before + 1, `${route} is audited once`);
  }
  assert.equal(await spoolsLeftAfter(), 0, 'no spool is left behind');
});

test('a download whose session ended while it waited is refused as a new request would be, and nothing is audited', async () => {
  for (const [route, { path, action }] of Object.entries(LANE)) {
    const before = audited(action);
    const line = holdLine();
    const asked = download(op.token, path());
    assert.equal(await waiting(asked), true, route);
    app.ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionDigest(op.token));
    await line.release();
    const refused = await asked;
    assert.equal(refused.status, 401, route);
    assert.equal(refused.headers.get('content-disposition'), null, `${route} carries no file`);
    assert.equal(audited(action), before, `${route}: nothing audited as exported`);
    op.token = await login('bolger');
  }
});

test('a confirmation that lapsed, or a console permission taken away, while a download waits ends it before it is drawn', async () => {
  // Behind a step-up: the personal export and both consoles' files ask for the confirmation again at their turn.
  for (const path of ['/api/me/export?format=json', '/api/orgs/G8/roster.csv', '/api/platform/audit/export']) {
    const line = holdLine();
    const asked = download(op.token, path);
    assert.equal(await waiting(asked), true, path);
    app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL WHERE id = ?').run(sessionDigest(op.token));
    await line.release();
    const refused = await asked;
    assert.equal(refused.status, 403, path);
    assert.equal(JSON.parse(refused.buffer!.toString('utf8')).code, 'sudo_required', path);
    op.token = await login('bolger');
  }

  // A Unit Manager whose Unit Instance role ends while the roster waits: no roster.
  const manager = await app.register('lanemanager');
  await enroll(app, op.token, 'G8', manager.id);
  assert.equal((await app.call('POST', '/api/orgs/G8/roles', { token: op.token, body: { user_id: manager.id, role: 'admin' } })).status, 201);
  manager.token = await login('lanemanager');
  const exported = audited('organization_roster_exported');
  const line = holdLine();
  const asked = download(manager.token, '/api/orgs/G8/roster.csv');
  assert.equal(await waiting(asked), true);
  app.ctx.db.prepare('DELETE FROM org_roles WHERE user_id = ?').run(manager.id);
  await line.release();
  const refused = await asked;
  assert.equal(refused.status, 403);
  assert.equal(JSON.parse(refused.buffer!.toString('utf8')).code, 'access_changed');
  assert.equal(audited('organization_roster_exported'), exported);

  // An SNCO whose unit role ends while their unit export waits: refused, as a new request would be.
  const snco = await app.register('lanesnco', { rank_id: 'SSgt' });
  await enroll(app, op.token, 'G8', snco.id, 'snco');
  snco.token = await login('lanesnco');
  const grants = app.ctx.db.prepare('SELECT * FROM member_roles WHERE user_id = ?').all(snco.id) as Array<Record<string, unknown>>;
  assert.ok(grants.length, 'they hold a role to take away');
  assert.equal((await download(snco.token, '/api/org/units/G8/export')).status, 200, 'the control: with their role, the unit exports');
  const unitBefore = audited('export');
  const held = holdLine();
  const unit = download(snco.token, '/api/org/units/G8/export');
  assert.equal(await waiting(unit), true);
  app.ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ?').run(snco.id);
  await held.release();
  assert.equal((await unit).status, 403);
  assert.equal(audited('export'), unitBefore, 'nothing audited as exported');
  for (const g of grants) app.ctx.db.prepare(`INSERT INTO member_roles (${Object.keys(g).join(', ')}) VALUES (${Object.keys(g).map(() => '?').join(', ')})`).run(...Object.values(g) as never[]);
});

const lastSeq = () => (app.ctx.db.prepare('SELECT MAX(seq) AS seq FROM audit_log').get() as { seq: number }).seq;
const putBack = (table: string, rows: Array<Record<string, unknown>>) => {
  for (const r of rows) app.ctx.db.prepare(`INSERT INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`).run(...Object.values(r) as never[]);
};

/**
 * Asks for a file and, once its turn has come and it is being drawn, ends what `end` ends: queued before its turn, `end`
 * runs at the first turn the drawing gives way, after the check at its turn has passed.
 */
async function endedWhileDrawn(token: string, path: string, end: () => void) {
  const line = holdLine();
  const asked = download(token, path);
  assert.equal(await waiting(asked), true, `${path} waits its turn`);
  let ended = false;
  setImmediate(() => { end(); ended = true; });
  await line.release();
  const answer = await asked;
  assert.equal(ended, true, `${path}: it ended while the file was drawn`);
  return answer;
}

test('a session, confirmation or console permission that ends while a file is drawn ends it before any of it leaves, and nothing is audited', async () => {
  // Enough entries in the service's trail and in G-8's that each trail file is read in several pages, a turn between each.
  app.ctx.db.transaction(() => {
    for (let i = 0; i < AUDIT_EXPORT_PAGE * 2 + 50; i += 1) {
      audit(app.ctx, { actor_id: op.id, action: 'login', ip: '127.0.0.1' });
      audit(app.ctx, { actor_id: op.id, action: 'login', unit_id: 'G8', ip: '127.0.0.1' });
    }
  })();

  // The control: with nothing ended, the file is drawn across its pages and leaves.
  const sent = audited('platform_audit_exported');
  const whole = await endedWhileDrawn(op.token, '/api/platform/audit/export?format=json', () => undefined);
  assert.equal(whole.status, 200);
  assert.ok(JSON.parse(whole.buffer!.toString('utf8')).rows.length > AUDIT_EXPORT_PAGE * 2, 'it was read in several pages');
  assert.equal(audited('platform_audit_exported'), sent + 1);

  const ends: Array<[string, () => void, number, string]> = [
    ['the session ended', () => app.ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionDigest(op.token)), 401, 'unauthenticated'],
    ['the confirmation lapsed', () => app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL WHERE id = ?').run(sessionDigest(op.token)), 403, 'sudo_required'],
  ];
  for (const [what, end, status, code] of ends) {
    const before = audited('platform_audit_exported');
    const refused = await endedWhileDrawn(op.token, '/api/platform/audit/export?format=json', end);
    assert.equal(refused.status, status, what);
    assert.equal(JSON.parse(refused.buffer!.toString('utf8')).code, code, what);
    assert.equal(refused.headers.get('content-disposition'), null, `${what}: no file`);
    assert.equal(audited('platform_audit_exported'), before, `${what}: nothing audited as exported`);
    op.token = await login('bolger');
  }

  // A Unit Manager whose Unit Instance role ends while the trail is drawn: no trail.
  const manager = await app.register('lanetrailmanager');
  await enroll(app, op.token, 'G8', manager.id);
  assert.equal((await app.call('POST', '/api/orgs/G8/roles', { token: op.token, body: { user_id: manager.id, role: 'admin' } })).status, 201);
  manager.token = await login('lanetrailmanager');
  const roles = app.ctx.db.prepare('SELECT * FROM org_roles WHERE user_id = ?').all(manager.id) as Array<Record<string, unknown>>;
  const before = audited('organization_audit_exported');
  const refused = await endedWhileDrawn(manager.token, '/api/orgs/G8/audit/export?format=json', () => app.ctx.db.prepare('DELETE FROM org_roles WHERE user_id = ?').run(manager.id));
  assert.equal(refused.status, 403);
  assert.equal(JSON.parse(refused.buffer!.toString('utf8')).code, 'access_changed');
  assert.equal(audited('organization_audit_exported'), before, 'nothing audited as exported');
  putBack('org_roles', roles);
  const kept = await download(manager.token, '/api/orgs/G8/audit/export?format=json');
  assert.equal(kept.status, 200, 'the control: with their role, the trail exports');
});

test('a report about another Marine is in the access log of the units it read once its file leaves, and not for a file refused or still waiting', async () => {
  const reader = await app.register('lanereader', { rank_id: 'SSgt' });
  await enroll(app, op.token, 'G8', reader.id, 'snco');
  reader.token = await login('lanereader');
  const reads = () => (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'build_report' AND actor_id = ?").get(reader.id) as { n: number }).n;
  const about = `user_id=${marine.id}&period=all`;
  const files: Array<[string, string]> = [[`/api/reports/pdf?${about}`, 'export_pdf'], [`/api/reports/analysis.pdf?${about}`, 'export_pdf'], [`/api/reports/csv?${about}`, 'export_csv']];

  const line = holdLine();
  const waitingFiles = files.slice(0, EXPORTS_PER_PERSON).map(([path]) => download(reader.token, path));
  for (const asked of waitingFiles) assert.equal(await waiting(asked), true);
  assert.equal((await download(reader.token, files[EXPORTS_PER_PERSON][0])).status, 429, 'one more is refused at once');
  assert.equal(reads(), 0, 'no read is logged for a file waiting, or for one refused at once');
  const grants = app.ctx.db.prepare('SELECT * FROM member_roles WHERE user_id = ?').all(reader.id) as Array<Record<string, unknown>>;
  app.ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ?').run(reader.id);
  await line.release();
  for (const asked of waitingFiles) assert.equal((await asked).status, 403);
  assert.equal(reads(), 0, 'nor for one refused at its turn');
  putBack('member_roles', grants);

  // A file that leaves logs the read in the unit it read, then its own export entry.
  for (const [path, action] of files) {
    const from = lastSeq();
    const file = await download(reader.token, path);
    assert.equal(file.status, 200, path);
    const entries = app.ctx.db.prepare('SELECT action, unit_id, subject_id FROM audit_log WHERE actor_id = ? AND seq > ? ORDER BY seq').all(reader.id, from) as Array<{ action: string; unit_id: string | null; subject_id: string | null }>;
    assert.deepEqual(entries.map((e) => e.action), ['build_report', action], path);
    assert.deepEqual([entries[0].unit_id, entries[0].subject_id], ['G8', marine.id], path);
  }
  // A report answered now logs the read as it is made.
  const from = lastSeq();
  assert.equal((await app.call('GET', `/api/reports?${about}`, { token: reader.token })).status, 200);
  assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'build_report' AND actor_id = ? AND seq > ?").get(reader.id, from) as { n: number }).n, 1);
});

test('a file whose audit entry cannot be written is not sent, and its error carries none of the file\'s headers', async () => {
  app.ctx.db.exec("CREATE TEMP TRIGGER lane_audit_down BEFORE INSERT ON audit_log WHEN NEW.action = 'export_record' BEGIN SELECT RAISE(ABORT, 'the audit trail cannot be written'); END");
  try {
    const failed = await download(op.token, `/api/records/activities/${activityId}/export?format=csv`);
    assert.equal(failed.status, 500);
    assert.equal(failed.headers.get('content-disposition'), null, 'no file name');
    assert.match(failed.headers.get('content-type') || '', /^application\/json/);
    assert.equal(failed.headers.get('x-content-type-options'), 'nosniff', 'the header every answer carries is kept');
    assert.ok(JSON.parse(failed.buffer!.toString('utf8')).error, 'an error, not the file');
  } finally {
    app.ctx.db.exec('DROP TRIGGER lane_audit_down');
  }
  assert.equal((await download(op.token, `/api/records/activities/${activityId}/export?format=csv`)).status, 200, 'the control: once the trail is written, the file leaves');
});

test(`a person has at most ${EXPORTS_PER_PERSON} files in the line: one more is refused at once, and another person still queues`, async () => {
  const line = holdLine();
  const mine = Array.from({ length: EXPORTS_PER_PERSON }, () => download(op.token, '/api/orgs/G8/roster.csv'));
  for (const asked of mine) assert.equal(await waiting(asked), true);
  const third = await download(op.token, '/api/orgs/G8/configuration/export');
  assert.equal(third.status, 429);
  const refusal = JSON.parse(third.buffer!.toString('utf8'));
  assert.equal(refusal.code, 'exports_busy');
  assert.match(refusal.error, /Try again/);
  assert.equal(third.headers.get('retry-after'), '5');
  const theirs = download(marine.token, '/api/reports/csv?period=all');
  assert.equal(await waiting(theirs), true, 'another person’s file waits its turn');
  await line.release();
  for (const asked of [...mine, theirs]) assert.equal((await asked).status, 200);
  assert.equal((await download(op.token, '/api/orgs/G8/configuration/export')).status, 200, 'once theirs are drawn, the next is taken');
});

/** The unit export as it was read before the lane: every table whole, newest first. */
function unitExportBefore(unitIds: string[]) {
  const out: Record<string, unknown[]> = {};
  for (const table of UNIT_EXPORT_TABLES) {
    out[table] = (app.ctx.db.prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL AND visibility = 'unit' AND unit_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC`).all(JSON.stringify(unitIds)) as Array<Record<string, unknown>>).map((r) => hydrate(r, table));
  }
  return out;
}

test('a unit export is read in batches into the same JSON it always was, and a record made private after its ids were taken is left out', async () => {
  // More shared entries than three batches, each made a moment apart so their order is the file's.
  const count = UNIT_EXPORT_BATCH * 3 + 17;
  const start = Date.parse('2024-01-01T00:00:00.000Z');
  const entry = app.ctx.db.prepare(`INSERT INTO activities (id, user_id, unit_id, date, title, category, quantity, unit_label, status, visibility, created_at, updated_at, version)
                                    VALUES (?, ?, 'G8', ?, ?, 'Fiscal & Financial', ?, 'ULOs', 'completed', 'unit', ?, ?, 1)`);
  app.ctx.db.transaction(() => {
    for (let i = 0; i < count; i += 1) {
      const at = new Date(start + i * 1000).toISOString();
      entry.run(newId(), i % 2 ? op.id : marine.id, at.slice(0, 10), `Batch entry ${i}`, i + 1, at, at);
    }
  })();

  const exported = audited('export');
  const file = await download(op.token, '/api/org/units/G8/export');
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.match(file.headers.get('content-disposition')!, new RegExp(`^attachment; filename="vantage-G8-${todayOf(app.ctx)}\\.json"$`), 'named for the local day');
  const body = JSON.parse(file.buffer!.toString('utf8'));
  assert.deepEqual(Object.keys(body), ['unit', 'units', 'range', 'generated_at', 'members', ...UNIT_EXPORT_TABLES], 'the same keys, in the same order');
  assert.equal(body.range, null);
  const { generated_at: generatedAt, unit, units, members, range, ...tables } = body;
  void generatedAt; void members; void range;
  assert.deepEqual(unit, { id: 'G8', name: 'G-8 Comptroller' });
  assert.deepEqual(tables, unitExportBefore(units), 'every table holds what it held when it was read whole');
  assert.ok(tables.activities.length > count);
  assert.equal(audited('export'), exported + 1);
  const entryOf = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'export' ORDER BY seq DESC LIMIT 1").get() as { detail: string };
  assert.match(entryOf.detail, new RegExp(`^every date; ${tables.activities.length} activities, `));

  // A record made private once its ids are taken, before its batch is read, is not in the file.
  const user = currentSessionUser(app.ctx, op.id)!;
  const scope = scopeFor(app.ctx, user);
  const job = unitExport(app.ctx, user, scope, 'G8', {});
  const ids = (app.ctx.db.prepare("SELECT id FROM activities WHERE unit_id = 'G8' AND visibility = 'unit' AND deleted_at IS NULL ORDER BY created_at DESC").pluck().all()) as string[];
  const late = ids[UNIT_EXPORT_BATCH * 2 + 3];
  const spool = new Spool();
  try {
    const drawing = job.draw(spool, { user, scope });
    // Runs at the first turn the export gives way, after the first batch: the ids were taken, the third batch not yet read.
    setImmediate(() => { app.ctx.db.prepare("UPDATE activities SET visibility = 'private' WHERE id = ?").run(late); });
    const drawn = await drawing;
    const again = JSON.parse((await contents(spool)).toString('utf8'));
    assert.equal(again.activities.length, ids.length - 1, 'the record made private is left out');
    assert.ok(!again.activities.some((a: { id: string }) => a.id === late));
    assert.deepEqual(again.activities.map((a: { id: string }) => a.id), ids.filter((id) => id !== late), 'the rest in the order their ids were taken');
    assert.equal(drawn.filename, `vantage-G8-${todayOf(app.ctx)}.json`);
  } finally {
    await spool.discard();
    app.ctx.db.prepare("UPDATE activities SET visibility = 'unit' WHERE id = ?").run(late);
  }
});

test('a file past what a spool holds in memory is written to a private file, streamed from it, and removed once sent', async () => {
  const spool = new Spool();
  const piece = 'x'.repeat(1024 * 1024);
  for (let i = 0; i * piece.length <= SPOOL_IN_MEMORY; i += 1) await spool.write(piece);
  assert.equal(spool.onDisk, true);
  const dirs = readdirSync(ROOT).filter((n) => n.startsWith(SPOOL_PREFIX));
  assert.equal(dirs.length, 1);
  const dir = join(ROOT, dirs[0]);
  assert.equal(statSync(dir).mode & 0o777, 0o700, 'only this service opens its directory');
  assert.equal(statSync(join(dir, 'file')).mode & 0o777, 0o600, 'or reads its file');
  await spool.write('end');
  const sent = await contents(spool);
  assert.equal(sent.length, spool.bytes);
  assert.equal(sent.subarray(-3).toString(), 'end');
  await spool.discard();
  assert.equal(existsSync(dir), false, 'discarding it removes its directory');

  const extra = app.ctx.db.prepare(`INSERT INTO activities (id, user_id, unit_id, date, title, category, quantity, unit_label, status, visibility, notes, created_at, updated_at, version)
                                    VALUES (?, ?, 'G8', ?, ?, 'Fiscal & Financial', 1, 'ULOs', 'completed', 'unit', ?, ?, ?, 1)`);
  const at = new Date().toISOString();
  app.ctx.db.transaction(() => { for (let i = 0; i < 6_000; i += 1) extra.run(newId(), op.id, day(-1), `Large export ${i}`, 'n'.repeat(1500), at, at); })();
  const file = await download(op.token, '/api/org/units/G8/export');
  assert.equal(file.status, 200);
  assert.ok(file.buffer!.length > SPOOL_IN_MEMORY, `${file.buffer!.length} bytes`);
  assert.equal(Number(file.headers.get('content-length')), file.buffer!.length);
  assert.ok(JSON.parse(file.buffer!.toString('utf8')).activities.length >= 6_000);
  assert.equal(await spoolsLeftAfter(), 0, 'its spool is gone once it is sent');
  app.ctx.db.prepare("DELETE FROM activities WHERE title LIKE 'Large export %'").run();
});

test('spools a stopped process left behind are swept, and one being drawn now is kept', async () => {
  const root = join(ROOT, 'sweep');
  mkdirSync(root);
  const of = (owner: string) => join(root, `${SPOOL_PREFIX}${owner}-Ab12Cd`);
  const stale = join(root, `${SPOOL_PREFIX}stale`);
  const fresh = join(root, `${SPOOL_PREFIX}fresh`);
  // An earlier run of the service under this process's number (its mark is longer than any run's), a process no longer
  // running (past the largest process number Linux gives), a process running now, and this run.
  const earlierRun = of(`${process.pid}-ffffffffff`);
  const stopped = of('4194305-0a0b0c0d');
  const running = of(`${process.ppid}-0a0b0c0d`);
  const thisRun = of(SPOOL_OWNER);
  const other = join(root, 'vantage-backup-keep');
  // A spool is a directory of this account's that no other account may open, as mkdtemp makes it.
  for (const dir of [stale, fresh, earlierRun, stopped, running, thisRun, other]) { mkdirSync(dir); chmodSync(dir, 0o700); }
  // Named as a stopped run's spool but not one: a directory others may open, a link to a directory, a plain file.
  const open = of('4194306-0a0b0c0d');
  mkdirSync(open);
  chmodSync(open, 0o755);
  const target = join(ROOT, 'not-a-spool');
  mkdirSync(target);
  chmodSync(target, 0o700);
  writeFileSync(join(target, 'kept'), 'kept');
  const link = of('4194307-0a0b0c0d');
  symlinkSync(target, link);
  const plain = of('4194308-0a0b0c0d');
  writeFileSync(plain, 'kept', { mode: 0o600 });
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000);
  for (const path of [stale, other, open, target]) utimesSync(path, twoHoursAgo, twoHoursAgo);
  assert.equal(sweepSpools(60 * 60_000, root), 3);
  assert.equal(existsSync(stale), false, 'one older than an hour goes');
  assert.equal(existsSync(earlierRun), false, 'one an earlier run left goes at once');
  assert.equal(existsSync(stopped), false, 'as does one whose process has stopped');
  assert.equal(existsSync(fresh), true);
  assert.equal(existsSync(running), true, 'one a running process may be drawing stays until it is old');
  assert.equal(existsSync(thisRun), true, 'as does a new one of this run');
  assert.equal(existsSync(other), true, 'nothing but a spool is touched');
  assert.equal(existsSync(open), true, 'a directory others may open is not a spool');
  assert.equal(lstatSync(link).isSymbolicLink(), true, 'a link is left as it is');
  assert.equal(existsSync(join(target, 'kept')), true, 'and what it points at is never reached');
  assert.equal(existsSync(plain), true, 'a plain file is left as it is');

  // One this process is drawing stays, however old.
  const spool = new Spool();
  try {
    const piece = 'x'.repeat(1024 * 1024);
    for (let i = 0; i * piece.length <= SPOOL_IN_MEMORY; i += 1) await spool.write(piece);
    const [name] = readdirSync(ROOT).filter((n) => n.startsWith(SPOOL_PREFIX));
    assert.ok(name.startsWith(`${SPOOL_PREFIX}${SPOOL_OWNER}-`), `${name} is named for this run`);
    utimesSync(join(ROOT, name), twoHoursAgo, twoHoursAgo);
    assert.equal(sweepSpools(60 * 60_000, ROOT), 0);
    assert.equal(existsSync(join(ROOT, name)), true, 'the spool being drawn is kept');
  } finally {
    await spool.discard();
  }

  // The hourly job sweeps the same way, on its schedule alone.
  const job = scheduledJobs(app.ctx).find((j) => j.name === 'export_spools')!;
  assert.deepEqual([job.everyMs, job.byHand], [60 * 60_000, undefined]);
  mkdirSync(join(ROOT, `${SPOOL_PREFIX}4194305-0a0b0c0d-Ab12Cd`), { mode: 0o700 });
  assert.equal(job.run(), '1 export file a stopped process left removed.');
  assert.equal(spoolsLeft(), 0);
});

test('the service archive is written table by table into the same value, its format mark first, and imports back', async () => {
  const spool = new Spool();
  try {
    await drawInstanceArchive(app.ctx, spool);
    const expected = exportInstance(app.ctx);
    const bytes = await contents(spool);
    assert.ok(infrastructureFileProblem(bytes.subarray(0, 512)), 'its first bytes still say it is the service archive');
    const archive = JSON.parse(bytes.toString('utf8'));
    assert.deepEqual(Object.keys(archive), ['format', 'version', 'exported_at', 'key_check', 'tables']);
    assert.deepEqual({ ...archive, exported_at: expected.exported_at }, expected);
  } finally { await spool.discard(); }

  // A move is exported in maintenance (docs/operations.md), and the new host stays closed until somebody ends it.
  const maintenance = (enabled: boolean) => app.call('POST', '/api/platform/maintenance', { token: op.token, body: enabled ? { enabled, reason: 'Moving to another host' } : { enabled } });
  assert.equal((await maintenance(true)).status, 200);
  const file = await download(op.token, '/api/platform/export');
  assert.equal((await maintenance(false)).status, 200);
  assert.equal(file.status, 200);
  const fresh = await startApp();
  try {
    const freshOp = await fresh.setupOperator();
    const imported = await fresh.call('POST', '/api/platform/import', { token: freshOp.token, raw: file.buffer!, headers: { 'content-type': 'application/json' } });
    assert.equal(imported.status, 200, JSON.stringify(imported.body).slice(0, 300));
    const verified = fresh.ctx.db.prepare("SELECT COUNT(*) AS n FROM activities WHERE title = 'Reconciled thirty obligations'").get() as { n: number };
    assert.equal(verified.n, 1, 'the records came with it');
    assert.equal(fresh.ctx.runtime.maintenance, true, 'and the maintenance it was exported in');
  } finally { await fresh.close(); }
});
