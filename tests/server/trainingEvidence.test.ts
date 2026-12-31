import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, enroll, fakeClamd, unanswered, EICAR, type TestApp } from './helpers.ts';
import { buildZip, readZip } from '../../server/lib/zip.ts';
import { saveSchedule, runDisposition, placeHold, releaseHold, REDACTED } from '../../server/services/retention.ts';
import { cleanFilename, filenameFromHeader, inspectAttachment, attachmentDisposition } from '../../server/services/attachments.ts';
import { EVIDENCE_KINDS, EVIDENCE_KIND_LABELS, ATTACHMENT_LIMITS, cleanDescription, takesEvidenceKind } from '../../shared/attachments.ts';
import { attachmentDetailsSchema } from '../../shared/schemas.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';

/**
 * ADR-0025: a training holds its evidence as files. Each says what it is and what it shows, beside its name,
 * its type, who added it and when; its content and size are checked on the server; it is exactly as reachable as the
 * training it hangs on; and it keeps all of that through an export, an import, a move and an undo.
 */

let app: TestApp;
let op: { token: string; id: string; unitId: string };
/** The Marine whose training it is. */
let diaz: { token: string; id: string };
/** An NCO of the unit: reads shared records, changes nobody's. */
let nguyen: { token: string; id: string };
/** An SNCO of the unit: reads shared records and corrects them. */
let reyes: { token: string; id: string };
/** Signed in, in no unit. */
let outsider: { token: string; id: string };
/** Leads another Unit Instance. */
let g1lead: { token: string; id: string };

const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const del = (token: string, path: string) => app.call('DELETE', path, { token });
const login = async (username: string) => (await app.login(username)).body.token as string;
const entries = (action: string, on: TestApp = app) => on.ctx.db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY seq').all(action) as Array<Record<string, any>>;
const stored = (id: string, on: TestApp = app) => on.ctx.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as Record<string, any> | undefined;

let n = 0;
/** A new PDF each time: the same file twice on a record is refused as a duplicate. */
const pdf = () => Buffer.from(`%PDF-1.7\n% evidence ${(n += 1)}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
const png = () => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(40, (n += 1) % 250), Buffer.from('0000000049454e44ae426082', 'hex')]);

interface Upload { kind?: string; description?: string; name?: string; type?: string; body?: Buffer; on?: TestApp; rawDescription?: string }
const attach = (token: string, table: string, id: string, { kind, description, name = 'certificate.pdf', type = 'application/pdf', body, on = app, rawDescription }: Upload = {}) =>
  on.call('POST', `/api/records/${table}/${id}/attachments`, {
    token, raw: body ?? pdf(),
    headers: {
      'content-type': type, 'x-vantage-filename': encodeURIComponent(name),
      ...(kind !== undefined ? { 'x-vantage-evidence-kind': kind } : {}),
      ...(rawDescription !== undefined ? { 'x-vantage-description': rawDescription } : description !== undefined ? { 'x-vantage-description': encodeURIComponent(description) } : {}),
    },
  });
const training = async (token: string, body: Record<string, unknown> = {}, on: TestApp = app) => {
  const res = await on.call('POST', '/api/records/trainings', { token, body: { title: 'Corporals Course', type: 'pme', status: 'completed', date: '2026-05-01', ...body } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id as string;
};
const files = (token: string, table: string, id: string, on: TestApp = app) => on.call('GET', `/api/records/${table}/${id}/attachments`, { token });

/**
 * Retention in these tests: ten years, and a record aged past it on purpose. Nothing else this file makes is that old,
 * whenever the suite runs, so a run acts only on what its test aged.
 */
const KEEP_DAYS = 3650;
const longAgo = () => new Date(Date.now() - (KEEP_DAYS + 450) * 86_400_000).toISOString().slice(0, 10);
const anonymizeAfterTenYears = (recordType: string, enabled: boolean) => saveSchedule(app.ctx, 'G8', { record_type: recordType, retain_days: KEEP_DAYS, disposition: 'anonymize', enabled, authority: 'Unit SOP' }, op.id);
const lineOf = (run: ReturnType<typeof runDisposition>, recordType: string) => run.lines.find((l) => l.record_type === recordType)!;
const lastRun = (recordType: string) => app.ctx.db.prepare("SELECT * FROM disposition_runs WHERE org_id = 'G8' AND record_type = ? ORDER BY rowid DESC LIMIT 1").get(recordType) as Record<string, any>;
const titleOf = (table: string, id: string, column = 'title') => (app.ctx.db.prepare(`SELECT ${column} AS t FROM ${table} WHERE id = ?`).get(id) as { t: string }).t;


/** A Vantage whose uploads are scanned by the stand-in: a Marine with a shared training, and an SNCO who may add to it. */
async function scannedUnit() {
  const clamd = await fakeClamd();
  const on = await startApp({ VANTAGE_CLAMD: clamd.address });
  try {
    const lead = await on.setupOperator();
    const marine = await on.register('diaz', { last_name: 'Diaz', first_name: 'Ana', rank_id: 'Cpl' });
    const snco = await on.register('reyes', { last_name: 'Reyes', first_name: 'Sam', rank_id: 'SSgt' });
    await enroll(on, lead.token, 'G8', marine.id);
    await enroll(on, lead.token, 'G8', snco.id, 'snco');
    marine.token = (await on.login('diaz')).body.token;
    snco.token = (await on.login('reyes')).body.token;
    const id = await training(marine.token, { visibility: 'unit', unit_id: 'G8' }, on);
    // The stand-in first: it answers whatever it still holds, and only then can the application finish its requests.
    return { clamd, on, lead, marine, snco, id, close: async () => { clamd.close(); await on.close(); } };
  } catch (e) { await on.close(); clamd.close(); throw e; }
}

/** A clean Vantage: the same person signing up again and bringing a personal export in. */
async function bringIn(zip: Buffer) {
  const clean = await startApp();
  try {
    const cop = await clean.setupOperator();
    const me = await clean.register('diaz', { last_name: 'Diaz', first_name: 'Ana', rank_id: 'Cpl' });
    await enroll(clean, cop.token, 'G8', me.id);
    const token = (await clean.login('diaz')).body.token as string;
    const staged = await clean.call('POST', '/api/me/imports', { token, raw: zip, headers: { 'content-type': 'application/zip', 'x-filename': 'vantage-diaz.zip' } });
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 500));
    const done = await clean.call('POST', `/api/me/imports/${staged.body.id}/commit`, { token, body: { profile: 'fill', expected: { new: staged.body.counts.new, update: staged.body.counts.update } } });
    assert.equal(done.status, 200, JSON.stringify(done.body).slice(0, 500));
    return { clean, me, token, staged: staged.body, done: done.body };
  } catch (e) { await clean.close(); throw e; }
}

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  diaz = await app.register('diaz', { last_name: 'Diaz', first_name: 'Ana', rank_id: 'Cpl' });
  nguyen = await app.register('nguyen', { last_name: 'Nguyen', first_name: 'Tri', rank_id: 'Sgt' });
  reyes = await app.register('reyes', { last_name: 'Reyes', first_name: 'Sam', rank_id: 'SSgt' });
  outsider = await app.register('outsider');
  await enroll(app, op.token, 'G8', diaz.id);
  await enroll(app, op.token, 'G8', nguyen.id, 'nco');
  await enroll(app, op.token, 'G8', reyes.id, 'snco');
  g1lead = await app.register('g1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  // Enrollment revokes sessions so the new authority is picked up.
  diaz.token = await login('diaz');
  nguyen.token = await login('nguyen');
  reyes.token = await login('reyes');
  g1lead.token = await login('g1lead');
});
after(async () => { await app.close(); });

test('the evidence types the database accepts are the ones shared code names, and a description has one limit', () => {
  const schema = readFileSync(new URL('../../server/db/schema.sql', import.meta.url), 'utf8');
  const check = /kind\s+TEXT CHECK \(kind IS NULL OR kind IN \(([^)]+)\)\)/.exec(schema);
  assert.ok(check, 'schema.sql checks attachments.kind');
  assert.deepEqual(check![1].split(',').map((k) => k.trim().replace(/'/g, '')), [...EVIDENCE_KINDS]);
  assert.match(schema, new RegExp(`description\\s+TEXT CHECK \\(description IS NULL OR length\\(description\\) <= ${ATTACHMENT_LIMITS.description}\\)`));
  for (const kind of EVIDENCE_KINDS) assert.ok(EVIDENCE_KIND_LABELS[kind], `${kind} has a label`);
  assert.equal(takesEvidenceKind('trainings'), true);
  assert.equal(takesEvidenceKind('activities'), false);

  // The database refuses what the server would, should anything else ever write the table.
  const insert = (id: string, kind: string | null, description: string | null) => app.ctx.db.prepare(`INSERT INTO attachments (id, record_table, record_id, uploaded_by, original_name, mime_type, size_bytes, sha256, content, created_at, kind, description)
    VALUES (?, 'trainings', 'none', ?, 'x.txt', 'text/plain', 1, ?, ?, ?, ?, ?)`).run(id, op.id, id, Buffer.from('x'), new Date().toISOString(), kind, description);
  assert.throws(() => insert('bad-kind', 'diploma', null), /CHECK/);
  assert.throws(() => insert('bad-desc', 'roster', 'x'.repeat(ATTACHMENT_LIMITS.description + 1)), /CHECK/);
  insert('good', 'roster', 'x'.repeat(ATTACHMENT_LIMITS.description));
  app.ctx.db.prepare("DELETE FROM attachments WHERE id = 'good'").run();
});

test('what may be said about a file: a known type, and one line of plain text', () => {
  const parsed = (v: unknown) => { const r = attachmentDetailsSchema.safeParse(v); return r.success ? r.data : r.error.issues.map((i) => i.path.join('.')); };
  assert.deepEqual(parsed({}), {}, 'a key left out is left as it is');
  assert.deepEqual(parsed({ kind: 'roster', description: '  Class 3-26\r\n graduation   roster ' }), { kind: 'roster', description: 'Class 3-26 graduation roster' });
  assert.deepEqual(parsed({ kind: '', description: '' }), { kind: null, description: null });
  assert.deepEqual(parsed({ kind: 'diploma' }), ['kind']);
  assert.deepEqual(parsed({ kind: 7 }), ['kind']);
  assert.deepEqual(parsed({ description: 'x'.repeat(ATTACHMENT_LIMITS.description + 1) }), ['description']);
  assert.deepEqual(parsed({ description: 'bell\u0007' }), ['description']);
  assert.deepEqual(parsed({ description: ['a'] }), ['description']);
  // Characters that hide or reorder text are dropped, so a description reads as it was typed.
  assert.deepEqual(cleanDescription('Signed\u202E copy\u200B'), { ok: true, value: 'Signed copy' });
  assert.deepEqual(cleanDescription('   '), { ok: true, value: null });
  // What is sent may be longer than what is kept, since runs of space come out first. Past eight times the limit it is
  // refused before it is cleaned.
  const spaced = (spaces: number) => cleanDescription(`Roster${' '.repeat(spaces)}signed`);
  assert.deepEqual(spaced(ATTACHMENT_LIMITS.description * 8 - 12), { ok: true, value: 'Roster signed' });
  assert.deepEqual(spaced(ATTACHMENT_LIMITS.description * 8 - 11), { ok: false, error: `Too long (limit ${ATTACHMENT_LIMITS.description} characters).` });
});

test('a training’s file says what it is, and the list shows its type, description, who added it and when', async () => {
  const id = await training(diaz.token);
  const untyped = await attach(diaz.token, 'trainings', id);
  assert.equal(untyped.status, 400, 'a file on a training says what it is');
  assert.equal(untyped.body.fieldErrors.kind, 'Choose what this file is.');
  assert.match(untyped.body.error, /certificate, transcript, completion document, qualification document, roster, other evidence/);
  assert.equal((await attach(diaz.token, 'trainings', id, { kind: 'diploma' })).status, 400);
  assert.equal((await attach(diaz.token, 'trainings', id, { kind: 'certificate', description: 'x'.repeat(ATTACHMENT_LIMITS.description + 1) })).body.fieldErrors.description, `Too long (limit ${ATTACHMENT_LIMITS.description} characters).`);
  assert.equal((await attach(diaz.token, 'trainings', id, { kind: 'certificate', description: 'tab\u0001' })).status, 400);
  assert.equal((await attach(diaz.token, 'trainings', id, { kind: 'certificate', rawDescription: '%E0%A4%A' })).status, 400, 'a description that cannot be decoded is refused, not kept as it came');
  assert.equal((await files(diaz.token, 'trainings', id)).body.attachments.length, 0, 'nothing refused was kept');

  const before = Date.now();
  const up = await attach(diaz.token, 'trainings', id, { kind: 'Certificate', description: 'Signed by the director, Corporals Course 3-26, honor graduate (café)', name: 'Corporals Course 3-26.pdf' });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.kind, 'certificate');
  assert.equal(up.body.description, 'Signed by the director, Corporals Course 3-26, honor graduate (café)');
  assert.equal(up.body.original_name, 'Corporals Course 3-26.pdf');
  assert.equal(up.body.mime_type, 'application/pdf');
  assert.equal(up.body.uploaded_by, diaz.id);
  assert.equal(up.body.uploader_name, 'Cpl Diaz');
  assert.ok(Date.parse(up.body.created_at) >= before - 1000);
  assert.equal('content' in up.body, false, 'the list never carries the file');

  const listed = await files(diaz.token, 'trainings', id);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.attachments.map((a: any) => [a.id, a.kind, a.description, a.uploader_name, a.size_bytes, a.sha256.length]), [[up.body.id, 'certificate', up.body.description, 'Cpl Diaz', up.body.size_bytes, 64]]);
  assert.equal(listed.body.enabled, true);
  assert.equal(listed.body.maxPerRecord, 10);
  assert.deepEqual(listed.body.allowedTypes, ['application/pdf', 'image/jpeg', 'image/png', 'text/plain', 'text/csv']);

  const mine = await get(diaz.token, '/api/records/trainings');
  assert.equal(mine.body.find((t: any) => t.id === id).evidence_count, 1);
  const bare = await training(diaz.token, { title: 'No evidence yet' });
  assert.equal((await get(diaz.token, '/api/records/trainings')).body.find((t: any) => t.id === bare).evidence_count, 0);

  // The trail names the file and what it is, never its name or what was written about it.
  const logged = entries('upload_attachment').at(-1)!;
  assert.equal(logged.entity, 'trainings');
  assert.equal(logged.entity_id, id);
  assert.equal(logged.detail, `attachment ${up.body.id}; ${up.body.size_bytes} bytes; application/pdf; certificate; scan skipped`);
  assert.doesNotMatch(logged.detail, /Signed|Corporals/);

  // Any other record type takes a description, and no evidence type.
  const activity = await post(diaz.token, '/api/records/activities', { title: 'Reconciled the ULO list' });
  assert.equal((await attach(diaz.token, 'activities', activity.body.id, { kind: 'certificate' })).body.fieldErrors.kind, 'Only a training’s files take an evidence type.');
  const plain = await attach(diaz.token, 'activities', activity.body.id, { description: 'The signed sheet' });
  assert.equal(plain.status, 201, JSON.stringify(plain.body));
  assert.equal(plain.body.kind, null);
  assert.equal(plain.body.description, 'The signed sheet');
});

test('evidence is exactly as reachable as its training: its owner, the unit’s readers, and nobody else', async () => {
  const mine = await training(diaz.token, { title: 'Private course' });
  const kept = await attach(diaz.token, 'trainings', mine, { kind: 'transcript' });
  assert.equal(kept.status, 201);
  const at = (id: string, file: string) => `/api/records/trainings/${id}/attachments/${file}`;

  // A private training's evidence is its owner's alone, whatever anyone leads.
  for (const who of [nguyen, reyes, op, outsider, g1lead]) {
    assert.equal((await files(who.token, 'trainings', mine)).status, 403);
    assert.equal((await get(who.token, at(mine, kept.body.id))).status, 403);
    assert.equal((await put(who.token, at(mine, kept.body.id), { description: 'Mine now' })).status, 403);
    assert.equal((await del(who.token, at(mine, kept.body.id))).status, 403);
    assert.equal((await attach(who.token, 'trainings', mine, { kind: 'roster' })).status, 403);
  }
  assert.equal((await app.call('GET', at(mine, kept.body.id))).status, 401, 'never without a session');
  assert.equal((await app.call('GET', `/api/records/trainings/${mine}/attachments`)).status, 401);

  // Shared with the unit: those who read its shared records read the evidence; those who correct them change it.
  const shared = await training(diaz.token, { title: 'Shared course', visibility: 'unit', unit_id: 'G8' });
  const cert = await attach(diaz.token, 'trainings', shared, { kind: 'certificate', description: 'Completion certificate' });
  assert.equal(cert.status, 201);
  const downloads = entries('download_attachment').length;
  assert.equal((await files(nguyen.token, 'trainings', shared)).body.attachments.length, 1);
  const read = await app.call('GET', at(shared, cert.body.id), { token: nguyen.token, binary: true });
  assert.equal(read.status, 200);
  assert.equal(read.buffer!.length, cert.body.size_bytes);
  // A read of somebody else's evidence is logged against the Marine, and names the file.
  const logged = entries('download_attachment');
  assert.equal(logged.length, downloads + 1);
  assert.deepEqual([logged.at(-1)!.actor_id, logged.at(-1)!.subject_id, logged.at(-1)!.entity_id, logged.at(-1)!.detail], [nguyen.id, diaz.id, shared, `attachment ${cert.body.id}`]);
  assert.equal((await app.call('GET', at(shared, cert.body.id), { token: diaz.token, binary: true })).status, 200);
  assert.equal(entries('download_attachment').length, downloads + 1, 'opening one’s own evidence is not a read of somebody else’s');

  // An NCO reads; only someone who may correct the record adds to it, describes it or removes from it.
  assert.equal((await attach(nguyen.token, 'trainings', shared, { kind: 'roster' })).status, 403);
  assert.equal((await put(nguyen.token, at(shared, cert.body.id), { kind: 'roster' })).status, 403);
  assert.equal((await del(nguyen.token, at(shared, cert.body.id))).status, 403);
  const roster = await attach(reyes.token, 'trainings', shared, { kind: 'roster', description: 'Class roster', name: 'roster.csv', type: 'text/csv', body: Buffer.from('Name,Rank\nDiaz,Cpl\n') });
  assert.equal(roster.status, 201, JSON.stringify(roster.body));
  assert.equal(roster.body.uploader_name, 'SSgt Reyes');
  assert.equal(entries('upload_attachment').at(-1)!.subject_id, diaz.id, 'a leader adding to a Marine’s training is logged against the Marine');
  assert.equal((await put(reyes.token, at(shared, roster.body.id), { description: 'Graduation roster' })).status, 200);
  assert.equal(entries('update_attachment').at(-1)!.subject_id, diaz.id);

  // Nobody outside the unit, and nobody from another Unit Instance, whatever they lead there.
  for (const who of [outsider, g1lead]) {
    assert.equal((await files(who.token, 'trainings', shared)).status, 403);
    assert.equal((await get(who.token, at(shared, cert.body.id))).status, 403);
    assert.equal((await put(who.token, at(shared, cert.body.id), { kind: 'other' })).status, 403);
    assert.equal((await del(who.token, at(shared, cert.body.id))).status, 403);
    assert.equal((await attach(who.token, 'trainings', shared, { kind: 'other' })).status, 403);
  }
  // Refused before the file is read: a caller who may not add one is not made to wait for a large body to be taken in.
  const big = await attach(outsider.token, 'trainings', shared, { kind: 'other', body: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(6 * 1024 * 1024, 0x20), Buffer.from('\n%%EOF\n')]) });
  assert.equal(big.status, 403);
  // Whatever the file is declared to be, and however the path is spelled: a body declared as JSON is not taken in by
  // the JSON reader first (which would answer 413 for its own limit, or 400 for what it could not parse).
  for (const path of [`/api/records/trainings/${shared}/attachments`, `/api/records/trainings/${shared}/attachments/`, `/API/Records/trainings/${shared}/Attachments`]) {
    for (const raw of [Buffer.alloc(6 * 1024 * 1024, 0x20), Buffer.from('{"not": "json')]) {
      const declared = await app.call('POST', path, { token: outsider.token, raw, headers: { 'content-type': 'application/json', 'x-vantage-filename': 'notes.json', 'x-vantage-evidence-kind': 'other' } });
      assert.equal(declared.status, 403, `${path}: ${JSON.stringify(declared.body)}`);
    }
  }
  // And from someone who may add a file, such a body is weighed as a file like any other: it is not one Vantage keeps.
  const asJson = await app.call('POST', `/api/records/trainings/${shared}/attachments`, { token: diaz.token, raw: Buffer.from('{"a": 1}'), headers: { 'content-type': 'application/json', 'x-vantage-filename': 'notes.json', 'x-vantage-evidence-kind': 'other' } });
  assert.equal(asJson.status, 400, JSON.stringify(asJson.body));
  assert.match(asJson.body.error, /file type is not allowed/);

  // A file is reached only through the record it hangs on: its id under another record, or another record type, is nothing.
  for (const [table, record] of [['trainings', mine], ['awards', shared], ['activities', shared]] as const) {
    const path = `/api/records/${table}/${record}/attachments/${cert.body.id}`;
    assert.equal((await get(diaz.token, path)).status, 404, `${table}/${record}`);
    assert.equal((await put(diaz.token, path, { description: 'Elsewhere' })).status, 404);
    assert.equal((await del(diaz.token, path)).status, 404);
  }
  assert.equal(stored(cert.body.id)!.description, 'Completion certificate');
  assert.equal(stored(cert.body.id)!.deleted_at, null);

  // Removing one is logged against the Marine and names the file; a removed file is gone from every route.
  assert.equal((await del(reyes.token, at(shared, roster.body.id))).status, 200);
  const removed = entries('delete_attachment').at(-1)!;
  assert.deepEqual([removed.actor_id, removed.subject_id, removed.detail], [reyes.id, diaz.id, `attachment ${roster.body.id}`]);
  assert.equal((await get(diaz.token, at(shared, roster.body.id))).status, 404);
  assert.equal((await put(diaz.token, at(shared, roster.body.id), { description: 'Back?' })).status, 404);
  assert.equal((await del(diaz.token, at(shared, roster.body.id))).status, 404);
  assert.equal((await files(diaz.token, 'trainings', shared)).body.attachments.length, 1);

  // A training in the recycle bin shows no evidence; one frozen when its Marine left the unit keeps it readable and unchanged.
  const frozen = await training(diaz.token, { title: 'Frozen course', visibility: 'unit', unit_id: 'G8' });
  const held = await attach(diaz.token, 'trainings', frozen, { kind: 'qualification' });
  app.ctx.db.prepare('UPDATE trainings SET frozen_at = ? WHERE id = ?').run(new Date().toISOString(), frozen);
  assert.equal((await files(diaz.token, 'trainings', frozen)).body.attachments.length, 1);
  assert.equal((await get(diaz.token, at(frozen, held.body.id))).status, 200);
  for (const who of [diaz, reyes, op]) {
    assert.equal((await attach(who.token, 'trainings', frozen, { kind: 'other' })).status, 403);
    assert.equal((await put(who.token, at(frozen, held.body.id), { kind: 'other' })).status, 403);
    assert.equal((await del(who.token, at(frozen, held.body.id))).status, 403);
  }
  assert.equal((await del(diaz.token, `/api/records/trainings/${mine}`)).status, 200);
  assert.equal((await files(diaz.token, 'trainings', mine)).status, 404);
  assert.equal((await get(diaz.token, at(mine, kept.body.id))).status, 404);
  assert.equal((await put(diaz.token, at(mine, kept.body.id), { kind: 'other' })).status, 404);
});

test('what is said about a file is corrected in place, the file never changes, and the trail says which details changed', async () => {
  const id = await training(diaz.token, { title: 'Details course' });
  const up = await attach(diaz.token, 'trainings', id, { kind: 'certificate', description: 'First wording' });
  const path = `/api/records/trainings/${id}/attachments/${up.body.id}`;
  const was = stored(up.body.id)!;
  const logged = entries('update_attachment').length;

  const changed = await put(diaz.token, path, { kind: 'transcript', description: 'Official transcript, sealed' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.deepEqual([changed.body.kind, changed.body.description, changed.body.uploader_name], ['transcript', 'Official transcript, sealed', 'Cpl Diaz']);
  const now = stored(up.body.id)!;
  for (const column of ['original_name', 'mime_type', 'size_bytes', 'sha256', 'uploaded_by', 'unit_id', 'created_at', 'record_table', 'record_id']) assert.equal(now[column], was[column], column);
  assert.ok(Buffer.compare(now.content, was.content) === 0, 'the file itself never changes');
  const entry = entries('update_attachment').at(-1)!;
  assert.equal(entry.detail, `attachment ${up.body.id}; changed kind, description; certificate to transcript`);
  assert.doesNotMatch(entry.detail, /Official|sealed|First/);
  assert.equal(entry.subject_id, null, 'one’s own training');

  // The same details again change nothing and log nothing; one key leaves the other as it is.
  assert.equal((await put(diaz.token, path, { kind: 'transcript', description: 'Official transcript, sealed' })).status, 200);
  assert.equal(entries('update_attachment').length, logged + 1);
  assert.equal((await put(diaz.token, path, { description: '' })).body.description, null);
  assert.equal(stored(up.body.id)!.kind, 'transcript');
  assert.equal(entries('update_attachment').at(-1)!.detail, `attachment ${up.body.id}; changed description`);
  assert.equal((await put(diaz.token, path, { kind: 'roster' })).body.description, null);

  // A training's file keeps a type once it has one; nothing else is taken.
  assert.equal((await put(diaz.token, path, { kind: null })).body.fieldErrors.kind, 'Choose what this file is.');
  assert.equal((await put(diaz.token, path, { kind: 'diploma' })).status, 400);
  assert.equal((await put(diaz.token, path, { description: 'x'.repeat(ATTACHMENT_LIMITS.description + 1) })).status, 400);
  assert.equal((await put(diaz.token, path, { description: ' x'.repeat(500_000) })).body.fieldErrors.description, `Too long (limit ${ATTACHMENT_LIMITS.description} characters).`, 'a megabyte of it is refused the same way');
  assert.equal((await put(diaz.token, path, { original_name: 'renamed.exe', sha256: 'x', uploaded_by: op.id, record_id: 'elsewhere', content: 'x' })).status, 200, 'anything else in the body is not read');
  assert.equal(stored(up.body.id)!.original_name, was.original_name);
  assert.equal(stored(up.body.id)!.uploaded_by, diaz.id);
  assert.equal(stored(up.body.id)!.kind, 'roster');
  assert.equal((await put(diaz.token, `/api/records/trainings/${id}/attachments/no-such-file`, { kind: 'other' })).status, 404);

  // A file on another record type has a description to correct, and no type to be given.
  const activity = await post(diaz.token, '/api/records/activities', { title: 'Briefed the section' });
  const sheet = await attach(diaz.token, 'activities', activity.body.id);
  const sheetPath = `/api/records/activities/${activity.body.id}/attachments/${sheet.body.id}`;
  assert.equal((await put(diaz.token, sheetPath, { kind: 'certificate' })).body.fieldErrors.kind, 'Only a training’s files take an evidence type.');
  assert.equal((await put(diaz.token, sheetPath, { description: 'Sign-in sheet' })).body.description, 'Sign-in sheet');
});

test('a file’s content, type, size and name are checked on the server, and a download is only ever a download', async () => {
  const id = await training(diaz.token, { title: 'Checks course' });
  const up = (o: Upload) => attach(diaz.token, 'trainings', id, { kind: 'other', ...o });

  // The content is the proof of the type, whatever the upload says it is.
  assert.equal((await up({ body: Buffer.from('MZ\u0090\u0000 not a pdf') })).status, 400);
  assert.equal((await up({ body: png(), name: 'scan.pdf' })).status, 400, 'a PNG named and sent as a PDF');
  assert.equal((await up({ body: pdf(), name: 'scan.png', type: 'image/png' })).status, 400);
  assert.equal((await up({ body: pdf(), name: 'tool.exe' })).status, 400);
  assert.equal((await up({ body: pdf(), name: 'page.html', type: 'text/html' })).status, 400);
  assert.equal((await up({ body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), name: 'x.svg', type: 'image/svg+xml' })).status, 400);
  assert.equal((await up({ body: Buffer.alloc(0) })).status, 400);
  assert.equal((await up({ body: Buffer.from([0xff, 0xfe, 0x41, 0x00]), name: 'notes.txt', type: 'text/plain' })).status, 400, 'text that is not UTF-8');
  assert.match((await up({ body: Buffer.from('col\u001b[2Jumn'), name: 'notes.txt', type: 'text/plain' })).body.error, /plain text/);
  // The one-character forms of the same terminal controls (C1) are refused as the escape sequences are.
  assert.match((await up({ body: Buffer.from('col\u009b2Jumn\u009d0;title\u009c'), name: 'notes.txt', type: 'text/plain' })).body.error, /plain text/);
  assert.equal((await up({ body: Buffer.from('Name,Rank\r\nDiaz\u0085Ana,Cpl\r\n'), name: 'roster.csv', type: 'text/csv' })).status, 400);
  assert.equal((await files(diaz.token, 'trainings', id)).body.attachments.length, 0);

  // PDF 2.0 is a PDF; a CSV from a machine whose spreadsheet program names the type is still a CSV; a file the browser
  // could not name is read by its filename and then proven the same way.
  const two = await up({ body: Buffer.from('%PDF-2.0\n% transcript\n%%EOF\n'), name: 'transcript.pdf' });
  assert.equal(two.status, 201, JSON.stringify(two.body));
  const accented = await up({ body: Buffer.from('Peña, José\tSgt\r\nNguyễn, Trí\tCpl\n\fpage two \u2014 “complete” ✓\n'), name: 'names.txt', type: 'text/plain' });
  assert.equal(accented.status, 201, JSON.stringify(accented.body));
  const csv = await up({ body: Buffer.from('\uFEFFName,Rank\r\nDiaz,Cpl\r\n'), name: 'roster.csv', type: 'application/vnd.ms-excel', kind: 'roster' });
  assert.equal(csv.status, 201, JSON.stringify(csv.body));
  assert.equal(csv.body.mime_type, 'text/csv');
  const unnamed = await up({ body: Buffer.from('Completed 12 May.\fPage two.\n'), name: 'memo.txt', type: 'application/octet-stream' });
  assert.equal(unnamed.status, 201, JSON.stringify(unnamed.body));
  assert.equal(unnamed.body.mime_type, 'text/plain');
  assert.equal((await up({ body: Buffer.from('PK\u0003\u0004 workbook'), name: 'roster.xlsx', type: 'application/vnd.ms-excel' })).status, 400, 'the spreadsheet program’s type is taken for a CSV only');
  assert.equal((await up({ body: Buffer.from('not a pdf at all'), name: 'x.pdf', type: 'application/octet-stream' })).status, 400);
  // A name or a type that is a word every object answers to is refused as any unknown type is.
  for (const name of ['a.constructor', 'a.__proto__']) assert.match((await up({ name, type: 'application/octet-stream' })).body.error, /file type is not allowed/, name);
  for (const type of ['constructor', '__proto__']) assert.match((await up({ type })).body.error, /file type is not allowed/, type);
  assert.equal((await up({ body: Buffer.from('%PDF-2.0\n% transcript\n%%EOF\n'), name: 'again.pdf' })).body.code, 'duplicate_attachment');

  // A name is kept as it reads: nothing hidden in it, nothing that reorders it, its extension kept when it is shortened.
  const named = await up({ name: `Corporals\u202E Course\u200B ${'long name '.repeat(20)}.PDF` });
  assert.equal(named.status, 201, JSON.stringify(named.body));
  assert.ok(named.body.original_name.startsWith('Corporals Course long name'));
  assert.ok(named.body.original_name.endsWith('.PDF'));
  assert.ok(named.body.original_name.length <= ATTACHMENT_LIMITS.filename);
  assert.equal(cleanFilename('../../etc/passwd'), 'passwd');
  assert.equal(cleanFilename('a<b>:c?.pdf'), 'a-b--c-.pdf');
  assert.equal(cleanFilename('half\ud83d.pdf'), 'half.pdf');
  const emoji = cleanFilename(`${'😀'.repeat(100)}.png`);
  assert.ok(emoji.endsWith('.png') && emoji.length <= ATTACHMENT_LIMITS.filename);
  assert.doesNotThrow(() => encodeURIComponent(emoji), 'never half a character');
  // A percent sign in a name is a percent sign. The header is decoded once, and a stored name never again: not on its
  // way out as a download's name, and not on its way in through an import.
  const literal = await attach(diaz.token, 'trainings', await training(diaz.token), { kind: 'certificate', name: 'Q1%20report%2Ffinal.pdf' });
  assert.equal(literal.status, 201, JSON.stringify(literal.body));
  assert.equal(literal.body.original_name, 'Q1%20report%2Ffinal.pdf');
  const sent = await app.call('GET', `/api/records/trainings/${literal.body.record_id}/attachments/${literal.body.id}`, { token: diaz.token, binary: true });
  assert.equal(sent.headers.get('content-disposition'), `attachment; filename="Q1%20report%2Ffinal.pdf"; filename*=UTF-8''Q1%2520report%252Ffinal.pdf`);
  assert.equal(cleanFilename('Certificate%20of%20Completion%2F2026.pdf'), 'Certificate%20of%20Completion%2F2026.pdf');
  assert.equal(filenameFromHeader('Sergeants%20Course%2Froster.pdf'), 'Sergeants Course/roster.pdf');
  assert.equal(filenameFromHeader('100%.pdf'), '100%.pdf', 'a name that does not decode is taken as written');
  // The name a download carries: quoted for old clients, and encoded as RFC 8187 asks for the rest.
  assert.equal(attachmentDisposition("Diaz's roster (final).pdf"), `attachment; filename="Diaz's roster (final).pdf"; filename*=UTF-8''Diaz%27s%20roster%20%28final%29.pdf`);
  assert.doesNotThrow(() => attachmentDisposition('half\ud83d name.pdf'));
  const inspect = (body: string, filename: string, contentType: string) => inspectAttachment({ body: Buffer.from(body), filename, contentType, allowedTypes: ['application/pdf', 'text/plain'], maxBytes: 64 });
  assert.equal(inspect('x'.repeat(65), 'a.txt', 'text/plain').ok, false, 'over the size limit');
  // The limit is said as it is. One under a megabyte, which a deployment may set, read "Files are limited to 0 MB."
  const over = (maxBytes: number) => { const r = inspectAttachment({ body: Buffer.alloc(maxBytes + 1), filename: 'a.txt', contentType: 'text/plain', allowedTypes: ['text/plain'], maxBytes }); return r.ok ? 'kept' : r.error; };
  assert.deepEqual([256 * 1024, 1_572_864, 10 * 1_048_576].map(over), ['Files are limited to 256 KB.', 'Files are limited to 1.5 MB.', 'Files are limited to 10 MB.']);
  // Never more than the limit: under a kilobyte, which only the deployment's own setting allows, it read "1 KB".
  assert.deepEqual([1, 512, 1023, 1024, 1535, 1_048_575, 1_048_576, 1_677_721].map(over), [
    'Files are limited to 1 byte.', 'Files are limited to 512 bytes.', 'Files are limited to 1023 bytes.', 'Files are limited to 1 KB.', 'Files are limited to 1 KB.',
    'Files are limited to 1023 KB.', 'Files are limited to 1 MB.', 'Files are limited to 1.5 MB.',
  ]);
  const kept = inspect('Completed.', 'Certificate%20of%20Completion.txt', 'text/plain');
  assert.equal(kept.ok && kept.filename, 'Certificate%20of%20Completion.txt', 'an import checks a stored name without decoding it again');
  assert.equal(inspect('a,b', 'a.csv', 'text/csv').ok, false, 'a type the service does not allow');
  assert.equal(inspect('a,b', 'a.csv', '').ok, false, 'nor by its filename');

  // A download is saved, never shown: its own name, its checked type, and nothing a browser could run as Vantage.
  const text = await app.call('GET', `/api/records/trainings/${id}/attachments/${unnamed.body.id}`, { token: diaz.token, binary: true });
  assert.equal(text.status, 200);
  assert.equal(text.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(text.headers.get('content-disposition'), `attachment; filename="memo.txt"; filename*=UTF-8''memo.txt`);
  assert.equal(text.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(text.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  assert.match(text.headers.get('cache-control')!, /no-store/);
  assert.equal(text.buffer!.toString('utf8'), 'Completed 12 May.\fPage two.\n');
  const doc = await app.call('GET', `/api/records/trainings/${id}/attachments/${two.body.id}`, { token: diaz.token, binary: true });
  assert.equal(doc.headers.get('content-type'), 'application/pdf');
  assert.equal(Number(doc.headers.get('content-length')), two.body.size_bytes);
});

test('limits, and attachments turned off for the service or withheld from a Unit Instance', async () => {
  const small = await startApp({ VANTAGE_ATTACHMENT_MAX_BYTES: '4096', VANTAGE_ATTACHMENTS_PER_RECORD: '2' });
  try {
    const owner = await small.setupOperator();
    const id = await training(owner.token, { title: 'Limits course', visibility: 'unit', unit_id: 'G8' }, small);
    const over = await attach(owner.token, 'trainings', id, { kind: 'certificate', on: small, body: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(8192, 0x20), Buffer.from('\n%%EOF\n')]) });
    assert.equal(over.status, 413);
    assert.equal(over.body.code, 'too_large');
    // Refused by its size before anything reads it, and told the limit: it read "Request body is too large."
    assert.equal(over.body.error, 'Files are limited to 4 KB.');
    // Who may not add a file is told so before the body is read: the same oversized file from someone outside the unit
    // is refused for who they are (403), never measured (413).
    const stranger = await small.register('stranger');
    const unread = await attach(stranger.token, 'trainings', id, { kind: 'certificate', on: small, body: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(8192, 0x20), Buffer.from('\n%%EOF\n')]) });
    assert.equal(unread.status, 403, JSON.stringify(unread.body));
    const first = await attach(owner.token, 'trainings', id, { kind: 'certificate', on: small });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await attach(owner.token, 'trainings', id, { kind: 'transcript', on: small })).status, 201);
    const third = await attach(owner.token, 'trainings', id, { kind: 'roster', on: small });
    assert.equal(third.status, 409);
    assert.equal(third.body.code, 'attachment_limit');
    assert.equal((await files(owner.token, 'trainings', id, small)).body.maxPerRecord, 2);

    // Withheld from this Unit Instance (ADR-0014): nothing new is added; what is there stays readable, can be described
    // and can be removed.
    small.ctx.db.prepare("INSERT INTO instance_feature_flags (org_id, flag, reason, set_by, set_at) VALUES ('G8', 'attachments', 'Paused for a records review', ?, ?)").run(owner.id, new Date().toISOString());
    const path = `/api/records/trainings/${id}/attachments/${first.body.id}`;
    const listed = await files(owner.token, 'trainings', id, small);
    assert.equal(listed.body.enabled, false);
    assert.equal(listed.body.attachments.length, 2);
    assert.equal((await small.call('GET', path, { token: owner.token, binary: true })).status, 200);
    assert.equal((await small.call('PUT', path, { token: owner.token, body: { description: 'Still correctable' } })).status, 200);
    assert.equal((await small.call('DELETE', path, { token: owner.token })).status, 200);
    const refused = await attach(owner.token, 'trainings', id, { kind: 'roster', on: small });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'feature_withheld');
  } finally { await small.close(); }

  const off = await startApp({ VANTAGE_ATTACHMENTS_ENABLED: 'false' });
  try {
    const owner = await off.setupOperator();
    const id = await training(owner.token, {}, off);
    assert.equal((await attach(owner.token, 'trainings', id, { kind: 'certificate', on: off })).status, 404);
    assert.equal((await files(owner.token, 'trainings', id, off)).body.enabled, false);
  } finally { await off.close(); }
});

test('evidence keeps its type, description and uploader’s name in exports, and an import brings type and description back', async () => {
  const id = await training(diaz.token, { title: 'Sergeants Course', visibility: 'unit', unit_id: 'G8', date: '2026-03-01' });
  const cert = await attach(diaz.token, 'trainings', id, { kind: 'certificate', description: 'Completion certificate, signed', name: 'sgts-course.pdf' });
  const roster = await attach(reyes.token, 'trainings', id, { kind: 'roster', description: 'Graduation roster', name: 'roster.csv', type: 'text/csv', body: Buffer.from('Name,Rank\nDiaz,Cpl\n') });
  assert.equal(cert.status, 201); assert.equal(roster.status, 201);
  const activity = await post(diaz.token, '/api/records/activities', { title: 'Taught the fiscal class', date: '2026-03-02' });
  const sheet = await attach(diaz.token, 'activities', activity.body.id, { description: 'Sign-in sheet', name: 'sign-in.pdf' });
  assert.equal(sheet.status, 201);
  const byFile = (a: any, b: any) => String(a.original_name).localeCompare(String(b.original_name));

  // One record, by anyone who may read it: each file with what it is, what was written about it and who added it by name.
  const one = await get(nguyen.token, `/api/records/trainings/${id}/export?format=json`);
  assert.equal(one.status, 200);
  assert.deepEqual([...one.body.attachments].sort(byFile).map((a: any) => [a.original_name, a.kind, a.description, a.uploader_label]), [['roster.csv', 'roster', 'Graduation roster', 'SSgt Reyes, Sam'], ['sgts-course.pdf', 'certificate', 'Completion certificate, signed', 'Cpl Diaz, Ana']]);
  assert.equal(one.body.attachments.some((a: any) => 'uploaded_by' in a || 'content' in a), false, 'by name, never by this instance’s id, and never the file in the JSON');
  const zipped = await app.call('GET', `/api/records/trainings/${id}/export?format=zip`, { token: diaz.token, binary: true });
  const inZip = readZip(zipped.buffer!);
  assert.equal(JSON.parse(inZip.get('record.json')!.toString('utf8')).attachments.length, 2);
  assert.equal([...inZip.keys()].filter((k) => k.startsWith('attachments/')).length, 2);

  // Everything one keeps: the JSON and attachments.csv both say what each file is.
  const exported = await app.call('GET', '/api/me/export?format=zip', { token: diaz.token, binary: true });
  assert.equal(exported.status, 200);
  const zip = readZip(exported.buffer!);
  const doc = JSON.parse(zip.get('vantage-export.json')!.toString('utf8'));
  const named = (name: string, recordId: string) => doc.attachments.find((a: any) => a.original_name === name && a.record_id === recordId);
  assert.deepEqual([named('sgts-course.pdf', id).kind, named('sgts-course.pdf', id).description, named('sgts-course.pdf', id).uploader_label], ['certificate', 'Completion certificate, signed', null]);
  assert.deepEqual([named('roster.csv', id).kind, named('roster.csv', id).uploader_label], ['roster', 'SSgt Reyes, Sam']);
  assert.deepEqual([named('sign-in.pdf', activity.body.id).kind, named('sign-in.pdf', activity.body.id).description], [null, 'Sign-in sheet']);
  const sheetCsv = zip.get('attachments.csv')!.toString('utf8');
  for (const column of ['kind', 'description', 'uploader_label', 'original_name', 'mime_type', 'created_at']) assert.ok(sheetCsv.split('\r\n')[0].includes(`"${column}"`), `attachments.csv has ${column}`);
  assert.match(sheetCsv, /Completion certificate, signed/);

  const first = await bringIn(exported.buffer!);
  try {
    const back = first.clean.ctx.db.prepare(`SELECT a.* FROM attachments a JOIN trainings t ON t.id = a.record_id WHERE a.record_table = 'trainings' AND t.title = 'Sergeants Course' ORDER BY a.original_name`).all() as Array<Record<string, any>>;
    assert.deepEqual(back.map((a) => [a.original_name, a.kind, a.description]), [['roster.csv', 'roster', 'Graduation roster'], ['sgts-course.pdf', 'certificate', 'Completion certificate, signed']]);
    assert.ok(back.every((a) => a.uploaded_by === first.me.id), 'the importer is the uploader here; the export keeps who it first came from');
    const plain = first.clean.ctx.db.prepare(`SELECT kind, description FROM attachments WHERE record_table = 'activities' AND original_name = 'sign-in.pdf'`).get() as Record<string, any>;
    assert.deepEqual([plain.kind, plain.description], [null, 'Sign-in sheet']);
    const listed = await files(first.token, 'trainings', back[0].record_id, first.clean);
    assert.deepEqual(listed.body.attachments.map((a: any) => a.kind).sort(), ['certificate', 'roster']);
  } finally { await first.clean.close(); }

  // A file edited by hand: a type Vantage does not know, a type on a record that takes none, and a description nobody
  // could have typed here are left out. The files still come in.
  named('roster.csv', id).kind = 'diploma';
  named('sgts-course.pdf', id).description = 'x'.repeat(ATTACHMENT_LIMITS.description + 50);
  named('sign-in.pdf', activity.body.id).kind = 'certificate';
  const edited = buildZip([...zip].map(([name, data]) => ({ name, data: name === 'vantage-export.json' ? JSON.stringify(doc) : data })));
  const second = await bringIn(edited);
  try {
    const back = second.clean.ctx.db.prepare(`SELECT a.original_name, a.kind, a.description FROM attachments a WHERE a.original_name IN ('roster.csv', 'sgts-course.pdf', 'sign-in.pdf') AND a.deleted_at IS NULL
      AND a.record_id IN (SELECT id FROM trainings WHERE title = 'Sergeants Course' UNION SELECT id FROM activities WHERE title = 'Taught the fiscal class') ORDER BY a.original_name`).all() as Array<Record<string, any>>;
    assert.deepEqual(back.map((a) => [a.original_name, a.kind, a.description]), [['roster.csv', null, 'Graduation roster'], ['sgts-course.pdf', 'certificate', null], ['sign-in.pdf', null, 'Sign-in sheet']]);
  } finally { await second.clean.close(); }
});

test('an imported file said to be kept under a name every object answers to is left out, for a reason a person can read', async () => {
  const id = await training(diaz.token, { title: 'Edited-file course', date: '2026-04-01' });
  for (const name of ['kept.pdf', 'elsewhere.pdf', 'nowhere.pdf']) assert.equal((await attach(diaz.token, 'trainings', id, { kind: 'certificate', name })).status, 201);
  const exported = await app.call('GET', '/api/me/export?format=zip', { token: diaz.token, binary: true });
  const zip = readZip(exported.buffer!);
  const doc = JSON.parse(zip.get('vantage-export.json')!.toString('utf8'));
  const entry = (name: string) => doc.attachments.find((a: any) => a.original_name === name && a.record_id === id);
  // A file edited by hand: two files are said to be kept under paths that are not where an export keeps files, and the
  // ZIP holds something at each. Neither was scanned at upload, so neither comes in.
  entry('elsewhere.pdf').file = '__proto__';
  entry('nowhere.pdf').file = 'constructor';
  const edited = buildZip([...[...zip].map(([name, data]) => ({ name, data: name === 'vantage-export.json' ? Buffer.from(JSON.stringify(doc)) : data })), { name: '__proto__', data: pdf() }, { name: 'constructor', data: pdf() }]);
  const brought = await bringIn(edited);
  try {
    const back = brought.clean.ctx.db.prepare("SELECT a.original_name FROM attachments a JOIN trainings t ON t.id = a.record_id WHERE t.title = 'Edited-file course'").all();
    assert.deepEqual(back.map((a: any) => a.original_name), ['kept.pdf']);
    for (const review of [brought.staged, brought.done]) {
      const problems = review.attachments.problems as Array<{ name: unknown; reason: unknown }>;
      assert.ok(problems.every((p) => typeof p.name === 'string' && typeof p.reason === 'string'), JSON.stringify(problems));
      for (const name of ['elsewhere.pdf', 'nowhere.pdf']) assert.equal(problems.find((p) => p.name === name)?.reason, 'It is not where a Vantage export keeps files, so it was not scanned.', name);
    }
  } finally { await brought.clean.close(); }
});

test('an export says what a file is only while the one exporting can still open its record', async () => {
  const id = await training(diaz.token, { title: 'Range coach course', visibility: 'unit', unit_id: 'G8' });
  const roster = await attach(reyes.token, 'trainings', id, { kind: 'roster', description: 'Class roster', name: 'range-roster.pdf' });
  assert.equal(roster.status, 201, JSON.stringify(roster.body));
  const exportOf = async (token: string) => {
    const res = await app.call('GET', '/api/me/export?format=zip', { token, binary: true });
    assert.equal(res.status, 200);
    const zip = readZip(res.buffer!);
    const doc = JSON.parse(zip.get('vantage-export.json')!.toString('utf8'));
    return { zip, doc, csv: zip.get('attachments.csv')!.toString('utf8'), row: doc.attachments.find((a: any) => a.id === roster.body.id) };
  };

  // While Reyes reads the unit's shared records, his export has the file he added and says what it is.
  const reading = await exportOf(reyes.token);
  assert.deepEqual([reading.row.kind, reading.row.description], ['roster', 'Class roster']);

  // Diaz takes the training back and rewrites what the file is said to be. Reyes can open neither any more.
  const taken = await put(diaz.token, `/api/records/trainings/${id}`, { title: 'Range coach course', type: 'pme', status: 'completed', date: '2026-05-01', visibility: 'private' });
  assert.equal(taken.status, 200, JSON.stringify(taken.body));
  const words = 'A note Diaz wrote once the training was private';
  assert.equal((await put(diaz.token, `/api/records/trainings/${id}/attachments/${roster.body.id}`, { kind: 'other', description: words })).status, 200);
  assert.equal((await files(reyes.token, 'trainings', id)).status, 403);
  assert.equal((await get(reyes.token, `/api/records/trainings/${id}/attachments/${roster.body.id}`)).status, 403);

  // The file Reyes supplied, and its name, are still his to take. What is said about it now is not.
  const shut = await exportOf(reyes.token);
  assert.ok(shut.row, 'the file he added is in his export');
  assert.deepEqual([shut.row.original_name, shut.row.kind, shut.row.description], ['range-roster.pdf', null, null]);
  assert.ok([...shut.zip.keys()].some((k) => k.startsWith('attachments/') && k.endsWith('range-roster.pdf')));
  assert.doesNotMatch(JSON.stringify(shut.doc), /A note Diaz wrote/);
  assert.doesNotMatch(shut.csv, /A note Diaz wrote/);

  const own = await exportOf(diaz.token);
  assert.deepEqual([own.row.kind, own.row.description, own.row.uploader_label], ['other', words, 'SSgt Reyes, Sam']);
});

test('a file keeps what is said about it when its entry moves to Training and back', async () => {
  const activity = await post(diaz.token, '/api/records/activities', { title: 'Completed Corporals Course', date: '2026-04-01' });
  const file = await attach(diaz.token, 'activities', activity.body.id, { description: 'Course certificate', name: 'course.pdf' });
  assert.equal(file.status, 201);
  const moved = await post(diaz.token, `/api/records/activities/${activity.body.id}/move`, { to: 'trainings' });
  assert.equal(moved.status, 201, JSON.stringify(moved.body));
  const there = await files(diaz.token, 'trainings', moved.body.id);
  // It arrives with its description and no type yet: nothing is guessed from a filename.
  assert.deepEqual(there.body.attachments.map((a: any) => [a.id, a.kind, a.description]), [[file.body.id, null, 'Course certificate']]);
  const path = `/api/records/trainings/${moved.body.id}/attachments/${file.body.id}`;
  assert.equal((await put(diaz.token, path, { description: 'Course certificate, signed' })).status, 200, 'its description is corrected without being made to type it first');
  assert.equal((await put(diaz.token, path, { kind: 'certificate' })).body.kind, 'certificate');
  const undone = await post(diaz.token, `/api/records/trainings/${moved.body.id}/undo-move`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual([stored(file.body.id)!.record_table, stored(file.body.id)!.record_id, stored(file.body.id)!.kind, stored(file.body.id)!.description], ['activities', activity.body.id, 'certificate', 'Course certificate, signed']);
  // Back on an activity it may lose the type it carried, and take no other.
  const back = `/api/records/activities/${activity.body.id}/attachments/${file.body.id}`;
  assert.equal((await put(diaz.token, back, { kind: 'roster' })).status, 400);
  assert.equal((await put(diaz.token, back, { kind: null })).body.kind, null);
});

test('anonymizing a training under a retention schedule removes its evidence, and a dry run removes nothing', async () => {
  const aged = await training(diaz.token, { title: 'Old shared course', visibility: 'unit', unit_id: 'G8', date: longAgo() });
  const recent = await training(diaz.token, { title: 'Recent shared course', visibility: 'unit', unit_id: 'G8', date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) });
  const gone = await attach(diaz.token, 'trainings', aged, { kind: 'certificate', description: 'Names the Marine', name: 'Diaz Ana certificate.pdf' });
  const stays = await attach(diaz.token, 'trainings', recent, { kind: 'certificate' });
  assert.equal(gone.status, 201); assert.equal(stays.status, 201);
  anonymizeAfterTenYears('trainings', true);
  try {
    const preview = runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id });
    assert.ok(stored(gone.body.id), 'a dry run touches nothing');
    assert.equal(preview.lines.find((l) => l.record_type === 'trainings')!.files, 1, 'and says how many files a run would remove');
    const applied = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.ok(applied.lines.find((l) => l.record_type === 'trainings')!.acted >= 1);
    assert.equal(applied.lines.find((l) => l.record_type === 'trainings')!.files, 1);
    assert.equal((app.ctx.db.prepare('SELECT title FROM trainings WHERE id = ?').get(aged) as { title: string }).title, REDACTED);
    assert.equal(stored(gone.body.id), undefined, 'the certificate that names the Marine goes with the words that did');
    assert.ok(stored(stays.body.id), 'evidence on a training inside its retention period is kept');
    assert.equal((await files(diaz.token, 'trainings', aged)).body.attachments.length, 0);
  } finally {
    anonymizeAfterTenYears('trainings', false);
  }
});

test('a training anonymized by an earlier run loses a file it still holds at the next run; a preview counts it and a hold keeps it', async () => {
  const aged = await training(diaz.token, { title: 'Course an earlier run anonymized', visibility: 'unit', unit_id: 'G8', date: longAgo() });
  const trainingsLine = (run: ReturnType<typeof runDisposition>) => lineOf(run, 'trainings');
  anonymizeAfterTenYears('trainings', true);
  let hold: { id: string } | null = null;
  try {
    // Anonymized with no file on it. Every run before this release left a record's files in place, and a file can be
    // added to an anonymized record afterwards: either way the record is done and a file is still there.
    runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.equal((app.ctx.db.prepare('SELECT title FROM trainings WHERE id = ?').get(aged) as { title: string }).title, REDACTED);
    const late = await attach(diaz.token, 'trainings', aged, { kind: 'certificate', description: 'Names the Marine', name: 'Diaz Ana certificate.pdf' });
    assert.equal(late.status, 201, JSON.stringify(late.body));

    const preview = trainingsLine(runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id }));
    assert.deepEqual([preview.eligible, preview.acted, preview.files], [0, 0, 1]);
    assert.match(lastRun('trainings').detail, /; 1 attached file to remove$/);
    assert.ok(stored(late.body.id));

    // A hold on the Marine wins over the schedule for their files as it does for their records.
    hold = placeHold(app.ctx, 'G8', { scope: 'user', subject_id: diaz.id, reason: 'Open inquiry' }, op.id);
    const held = trainingsLine(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }));
    assert.equal(held.files, undefined);
    assert.ok(stored(late.body.id), 'a held Marine’s file is not touched');
    releaseHold(app.ctx, 'G8', hold.id, op.id);
    hold = null;

    const logged = entries('disposition_run').length;
    const applied = trainingsLine(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }));
    assert.deepEqual([applied.eligible, applied.acted, applied.files], [0, 0, 1]);
    assert.equal(stored(late.body.id), undefined, 'the file goes, though the record was anonymized before');
    assert.match(lastRun('trainings').detail, /; 1 attached file removed$/);
    assert.equal(entries('disposition_run').length, logged + 1, 'a run that removed only files is on the trail');
    assert.match(entries('disposition_run').at(-1)!.detail, /trainings: anonymize 0, 1 files/);

    // Nothing is left for the next run, and a run that does nothing writes no trail entry.
    const again = trainingsLine(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }));
    assert.deepEqual([again.eligible, again.acted, again.files], [0, 0, undefined]);
    assert.equal(entries('disposition_run').length, logged + 1);
  } finally {
    if (hold) releaseHold(app.ctx, 'G8', hold.id, op.id);
    anonymizeAfterTenYears('trainings', false);
  }
});

test('a task and a project lose their files with their words, though anonymizing them restarts their clock', async () => {
  // Their retention clock is their last change, and anonymizing is a change: the files are chosen before the words go.
  const task = await post(nguyen.token, '/api/records/tasks', { title: 'Reconcile the travel claims of Cpl Diaz', visibility: 'unit', unit_id: 'G8' });
  const project = await post(nguyen.token, '/api/records/projects', { name: 'Audit of Cpl Diaz’s travel', visibility: 'unit', unit_id: 'G8' });
  assert.equal(task.status, 201, JSON.stringify(task.body)); assert.equal(project.status, 201, JSON.stringify(project.body));
  const onTask = await attach(nguyen.token, 'tasks', task.body.id, { name: 'Diaz Ana claim.pdf' });
  const onProject = await attach(nguyen.token, 'projects', project.body.id, { name: 'Diaz Ana audit.pdf' });
  assert.equal(onTask.status, 201, JSON.stringify(onTask.body)); assert.equal(onProject.status, 201, JSON.stringify(onProject.body));
  const untouchedSince = `${longAgo()}T00:00:00.000Z`;
  app.ctx.db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(untouchedSince, task.body.id);
  app.ctx.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(untouchedSince, project.body.id);
  anonymizeAfterTenYears('tasks', true);
  anonymizeAfterTenYears('projects', true);
  try {
    const preview = runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id });
    assert.deepEqual([lineOf(preview, 'tasks').eligible, lineOf(preview, 'tasks').files], [1, 1]);
    assert.deepEqual([lineOf(preview, 'projects').eligible, lineOf(preview, 'projects').files], [1, 1]);
    const applied = runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id });
    assert.deepEqual([lineOf(applied, 'tasks').acted, lineOf(applied, 'tasks').files], [1, 1], 'what the preview said, the run did');
    assert.deepEqual([lineOf(applied, 'projects').acted, lineOf(applied, 'projects').files], [1, 1]);
    assert.equal(titleOf('tasks', task.body.id), REDACTED);
    assert.equal(titleOf('projects', project.body.id, 'name'), REDACTED);
    assert.equal(stored(onTask.body.id), undefined, 'the file that names the Marine goes with the task’s words');
    assert.equal(stored(onProject.body.id), undefined);
    assert.match(lastRun('tasks').detail, /; 1 attached file removed$/);

    // Anonymized a moment ago, so no longer past the cutoff by its clock: a file it holds still goes at the next run.
    const late = await attach(nguyen.token, 'tasks', task.body.id, { name: 'Diaz Ana claim, signed.pdf' });
    assert.equal(late.status, 201, JSON.stringify(late.body));
    const next = lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id }), 'tasks');
    assert.deepEqual([next.eligible, next.files], [0, 1]);
    assert.equal(lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }), 'tasks').files, 1);
    assert.equal(stored(late.body.id), undefined);
  } finally {
    anonymizeAfterTenYears('tasks', false);
    anonymizeAfterTenYears('projects', false);
  }
});

test('a hold keeps the files a held person added to someone else’s record, and the files of an entry whose history it keeps', async () => {
  // A file somebody under hold added, on a record that is not theirs.
  const course = await training(diaz.token, { title: 'Course with a leader’s roster', visibility: 'unit', unit_id: 'G8', date: longAgo() });
  const own = await attach(diaz.token, 'trainings', course, { kind: 'certificate' });
  const theirs = await attach(reyes.token, 'trainings', course, { kind: 'roster', name: 'roster kept by SSgt Reyes.pdf' });
  assert.equal(own.status, 201, JSON.stringify(own.body)); assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
  let hold: { id: string } | null = placeHold(app.ctx, 'G8', { scope: 'user', subject_id: reyes.id, reason: 'Inquiry into what SSgt Reyes filed' }, op.id);
  anonymizeAfterTenYears('trainings', true);
  try {
    const preview = lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: true, actorId: op.id }), 'trainings');
    assert.equal(preview.files, 1, 'the preview counts only what a run would take');
    const applied = lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }), 'trainings');
    assert.equal(applied.files, 1);
    assert.equal(titleOf('trainings', course), REDACTED, 'the record is Cpl Diaz’s, who is under no hold');
    assert.equal(stored(own.body.id), undefined);
    assert.ok(stored(theirs.body.id), 'what a held person added is kept, as the recycle-bin purge keeps it');
    releaseHold(app.ctx, 'G8', hold.id, op.id);
    hold = null;
    assert.equal(lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }), 'trainings').files, 1);
    assert.equal(stored(theirs.body.id), undefined, 'and goes at the first run after the hold is released');
  } finally {
    if (hold) releaseHold(app.ctx, 'G8', hold.id, op.id);
    anonymizeAfterTenYears('trainings', false);
  }

  // An entry that was a training, now an activity, with trainings under hold: its lineage is kept, and its file with it.
  const was = await training(diaz.token, { title: 'Course moved to Activities', visibility: 'unit', unit_id: 'G8', date: longAgo() });
  const cert = await attach(diaz.token, 'trainings', was, { kind: 'certificate' });
  assert.equal(cert.status, 201, JSON.stringify(cert.body));
  const moved = await post(diaz.token, `/api/records/trainings/${was}/move`, { to: 'activities' });
  assert.equal(moved.status, 201, JSON.stringify(moved.body));
  assert.equal(stored(cert.body.id)!.record_table, 'activities');
  hold = placeHold(app.ctx, 'G8', { scope: 'record_type', record_type: 'trainings', reason: 'Review of training records' }, op.id);
  anonymizeAfterTenYears('activities', true);
  try {
    const applied = lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }), 'activities');
    assert.deepEqual([applied.acted, applied.files], [1, undefined]);
    assert.equal(titleOf('activities', moved.body.id), REDACTED);
    assert.ok((app.ctx.db.prepare("SELECT kept_for_hold_at FROM record_lineage WHERE to_table = 'activities' AND to_id = ?").get(moved.body.id) as { kept_for_hold_at: string | null }).kept_for_hold_at, 'what it said as a training is kept for the hold');
    assert.ok(stored(cert.body.id), 'and so is the certificate it carried as one');
    releaseHold(app.ctx, 'G8', hold.id, op.id);
    hold = null;
    assert.equal(lineOf(runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }), 'activities').files, 1);
    assert.equal(stored(cert.body.id), undefined);
  } finally {
    if (hold) releaseHold(app.ctx, 'G8', hold.id, op.id);
    anonymizeAfterTenYears('activities', false);
  }
});

test('a leader opening a Marine’s page sees how much evidence each shared training holds, where they could open it', async () => {
  const shared = await training(diaz.token, { title: 'Counted course', visibility: 'unit', unit_id: 'G8' });
  assert.equal((await attach(diaz.token, 'trainings', shared, { kind: 'certificate' })).status, 201);
  assert.equal((await attach(diaz.token, 'trainings', shared, { kind: 'transcript' })).status, 201);
  const page = await get(reyes.token, `/api/org/team/${diaz.id}`);
  assert.equal(page.status, 200, JSON.stringify(page.body).slice(0, 300));
  assert.equal(page.body.trainings.find((t: any) => t.id === shared).evidence_count, 2);
  assert.ok(page.body.trainings.every((t: any) => t.visibility === 'unit'), 'only what the Marine shared');

  // Someone who keeps the roster and may open a Marine's page, without reading the unit's shared records, sees the
  // training listed and no count: its files would be refused them, and the page takes the missing count as the word not
  // to offer them.
  const role = await post(op.token, '/api/org/roles', { unit_id: 'G8', name: 'Roster keeper', position: 10, permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_MEMBER_DETAIL | PERMISSIONS.MANAGE_MEMBERS });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const clerk = await app.register('clerk');
  await enroll(app, op.token, 'G8', clerk.id);
  assert.equal((await post(op.token, `/api/org/team/${clerk.id}/roles`, { role_id: role.body.id, unit_id: 'G8' })).status, 200);
  clerk.token = await login('clerk');
  const theirs = await get(clerk.token, `/api/org/team/${diaz.id}`);
  assert.equal(theirs.status, 200, JSON.stringify(theirs.body).slice(0, 300));
  const listedForThem = theirs.body.trainings.find((t: any) => t.id === shared);
  assert.ok(listedForThem, 'the training is on the page');
  assert.equal('evidence_count' in listedForThem, false);
  assert.equal((await files(clerk.token, 'trainings', shared)).status, 403);
});

test('the trail says what the scanner found in a rejected file and never the file’s name, on a record and in an import', async () => {
  const unit = await scannedUnit();
  try {
    const { on, marine, snco, id } = unit;
    const bad = await attach(snco.token, 'trainings', id, { kind: 'certificate', name: 'Diaz Ana 123-45-6789 certificate.txt', type: 'text/plain', body: EICAR, on });
    assert.equal(bad.status, 422, JSON.stringify(bad.body));
    assert.equal(bad.body.code, 'malware_rejected');
    assert.match(bad.body.error, /^Diaz Ana 123-45-6789 certificate\.txt was rejected by the malware scanner: Win\.Test\.EICAR_HDB-1$/, 'whoever sent it is told which file');
    const [entry] = entries('upload_rejected', on);
    assert.equal(entry.detail, 'rejected by the malware scanner: Win.Test.EICAR_HDB-1');
    assert.deepEqual([entry.entity, entry.entity_id, entry.actor_id, entry.subject_id, entry.unit_id], ['trainings', id, snco.id, marine.id, 'G8']);
    assert.equal((await files(marine.token, 'trainings', id, on)).body.attachments.length, 0, 'a rejected file is never stored');

    const whole = await on.call('POST', '/api/me/imports', { token: marine.token, raw: EICAR, headers: { 'content-type': 'text/csv', 'x-filename': 'Diaz Ana records.csv' } });
    assert.equal(whole.status, 422, JSON.stringify(whole.body));
    const note = await attach(marine.token, 'trainings', id, { kind: 'other', name: 'Diaz Ana notes.txt', type: 'text/plain', body: Buffer.from('Completed 1 May.'), on });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    const exported = await on.call('GET', '/api/me/export?format=zip', { token: marine.token, binary: true });
    const tampered = buildZip([...readZip(exported.buffer!)].map(([name, data]) => ({ name, data: name.startsWith('attachments/') ? EICAR : data })));
    const staged = await on.call('POST', '/api/me/imports', { token: marine.token, raw: tampered, headers: { 'content-type': 'application/zip', 'x-filename': 'Diaz Ana export.zip' } });
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 400));

    // A saved message is scanned too, and its rejection is recorded the same way.
    const mail = await on.call('POST', '/api/correspondence/messages/import', { token: marine.token, raw: EICAR, headers: { 'content-type': 'message/rfc822', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    assert.equal(mail.status, 422, JSON.stringify(mail.body));

    const all = entries('upload_rejected', on);
    assert.deepEqual(all.map((e) => e.detail), [
      'rejected by the malware scanner: Win.Test.EICAR_HDB-1',
      'import file rejected by the malware scanner: Win.Test.EICAR_HDB-1',
      'attached file 1 of 1 in an import rejected by the malware scanner: Win.Test.EICAR_HDB-1',
      'saved message rejected by the malware scanner: Win.Test.EICAR_HDB-1',
    ]);
    for (const e of all) assert.doesNotMatch(String(e.detail), /Diaz|Ana|notes|records|export|\.txt|\.csv|\.zip|6789/);
    // The file left out of an import points at that import; the import that was refused whole was never kept.
    assert.deepEqual(all.map((e) => [e.entity, e.entity_id]), [['trainings', id], ['record_imports', null], ['record_imports', staged.body.id], ['thread_messages', null]]);
  } finally { await unit.close(); }
});

const savedMessage = (n: number) => Buffer.from(`From: Vendor <vendor@example.com>\r\nTo: g8@example.mil\r\nSubject: Invoice ${n}\r\nMessage-ID: <m${n}@example.com>\r\nDate: Mon, 02 Nov 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlease see the invoice.\r\n`);

test('a role taken away, or an account closed, while the scanner holds a file leaves nothing stored', async () => {
  const unit = await scannedUnit();
  try {
    const { on, clamd, lead, marine, snco, id } = unit;
    const onRecord = () => (on.ctx.db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE record_table = 'trainings' AND record_id = ?").get(id) as { n: number }).n;

    // Nothing changes while the file is scanned: it is kept.
    const kept = await attach(snco.token, 'trainings', id, { kind: 'roster', name: 'roster.pdf', on });
    assert.equal(kept.status, 201, JSON.stringify(kept.body));

    // The scanner has the next file when the SNCO role is gone, by whatever path leaves their session standing. The
    // answer comes back clean, and their authority, read again, no longer covers the record.
    const role = on.ctx.db.prepare("SELECT mr.role_id FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND r.key = 'snco'").get(snco.id) as { role_id: string };
    const grants = on.ctx.db.prepare('SELECT * FROM member_roles WHERE user_id = ? AND role_id = ?').all(snco.id, role.role_id) as Array<Record<string, unknown>>;
    const quiet = clamd.gate();
    const unnoticed = attach(snco.token, 'trainings', id, { kind: 'roster', name: 'second-roster.pdf', on });
    await quiet.seen;
    assert.equal(await unanswered(unnoticed), true, 'the scanner holds the file');
    on.ctx.db.prepare('DELETE FROM member_roles WHERE user_id = ? AND role_id = ?').run(snco.id, role.role_id);
    quiet.release();
    const uncovered = await unnoticed;
    assert.equal(uncovered.status, 403, JSON.stringify(uncovered.body));
    assert.equal(onRecord(), 1, 'the second file never landed');
    for (const g of grants) on.ctx.db.prepare(`INSERT INTO member_roles (${Object.keys(g).join(', ')}) VALUES (${Object.keys(g).map(() => '?').join(', ')})`).run(...Object.values(g) as never[]);
    assert.equal((await attach(snco.token, 'trainings', id, { kind: 'roster', name: 'second-roster.pdf', on })).status, 201, 'the role back, the file is kept');

    // The unit's leader takes the role away while the scanner has the next file: that ends the SNCO's sessions, and a
    // session that has ended stores nothing.
    const gate = clamd.gate();
    const sending = attach(snco.token, 'trainings', id, { kind: 'roster', name: 'third-roster.pdf', on });
    await gate.seen;
    assert.equal(await unanswered(sending), true, 'the scanner holds the file');
    const removed = await on.call('DELETE', `/api/org/team/${snco.id}/roles/${role.role_id}`, { token: lead.token });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    gate.release();
    const refused = await sending;
    assert.equal(refused.status, 401, JSON.stringify(refused.body));
    assert.equal(onRecord(), 2, 'the third file never landed');
    assert.equal(entries('upload_attachment', on).length, 2);

    // A saved message is placed by the same two rules. The sender is no longer in the unit when the scanner answers,
    // their session still standing: where the message may go is decided on their memberships as they are then.
    const send = (token: string, n: number) => on.call('POST', '/api/correspondence/messages/import', { token, raw: savedMessage(n), headers: { 'content-type': 'message/rfc822', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    const threads = () => (on.ctx.db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number }).n;
    assert.equal((await send(marine.token, 1)).status, 201);
    assert.equal(threads(), 1);
    const membership = on.ctx.db.prepare("SELECT * FROM unit_members WHERE user_id = ? AND unit_id = 'G8'").get(marine.id) as Record<string, unknown>;
    const mailGate = clamd.gate();
    const mailing = send(marine.token, 2);
    await mailGate.seen;
    assert.equal(await unanswered(mailing), true, 'the scanner holds the message');
    on.ctx.db.prepare("DELETE FROM unit_members WHERE user_id = ? AND unit_id = 'G8'").run(marine.id);
    mailGate.release();
    const unplaced = await mailing;
    assert.equal(unplaced.status, 403, JSON.stringify(unplaced.body));
    assert.equal(threads(), 1, 'the second message was not filed in the unit');
    on.ctx.db.prepare(`INSERT INTO unit_members (${Object.keys(membership).join(', ')}) VALUES (${Object.keys(membership).map(() => '?').join(', ')})`).run(...Object.values(membership) as never[]);
    // The unit's leader removes the sender while the scanner has the next message: their sessions end with the
    // membership, and nothing is filed for a session that has ended.
    const outGate = clamd.gate();
    const leaving = send(marine.token, 3);
    await outGate.seen;
    assert.equal(await unanswered(leaving), true, 'the scanner holds the message');
    assert.equal((await on.call('DELETE', `/api/org/units/G8/members/${marine.id}`, { token: lead.token })).status, 200);
    outGate.release();
    assert.equal((await leaving).status, 401);
    assert.equal(threads(), 1, 'nothing is filed for a session that has ended');

    // The training is still the Marine's own, so their authority over it stands. Their account is closed while the
    // scanner has their file: the session that sent it has ended, and the file is not kept.
    const mine = await training((await on.login('diaz')).body.token, { title: 'Own course' }, on);
    const token = (await on.login('diaz')).body.token as string;
    // Closed by whatever path leaves the session's own row in place, the account is still closed: its session no longer
    // stands. Opened again, the same session is good again.
    const shutGate = clamd.gate();
    const shut = attach(token, 'trainings', mine, { kind: 'certificate', name: 'shut.pdf', on });
    await shutGate.seen;
    assert.equal(await unanswered(shut), true, 'the scanner holds the file');
    on.ctx.db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(marine.id);
    shutGate.release();
    assert.equal((await shut).status, 401);
    on.ctx.db.prepare('UPDATE users SET active = 1 WHERE id = ?').run(marine.id);
    const ownGate = clamd.gate();
    const own = attach(token, 'trainings', mine, { kind: 'certificate', name: 'own.pdf', on });
    await ownGate.seen;
    assert.equal(await unanswered(own), true, 'the scanner holds the file');
    const closed = await on.call('POST', `/api/platform/accounts/${marine.id}/deactivate`, { token: lead.token, body: { reason: 'left the service' } });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    ownGate.release();
    assert.equal((await own).status, 401);
    assert.equal((on.ctx.db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE record_table = 'trainings' AND record_id = ?").get(mine) as { n: number }).n, 0);
  } finally { await unit.close(); }
});

test('where a saved message may go is settled before its file is read or scanned', async () => {
  // register: eml-scan-before-authorization. The route took in the whole body and sent it to the scanner before it asked
  // whether the caller could place it. The scanner's gate is shut here: a request that reaches it gets no answer.
  const unit = await scannedUnit();
  try {
    const { on, clamd, lead, marine } = unit;
    const stranger = await on.register('stranger', { last_name: 'Vance', first_name: 'Lee', rank_id: 'Cpl' });
    const send = (token: string, n: number, headers: Record<string, string>) => on.call('POST', '/api/correspondence/messages/import', { token, raw: savedMessage(n), headers: { 'content-type': 'message/rfc822', ...headers } });
    const filed = await send(lead.token, 41, { 'x-unit-id': 'G8', 'x-visibility': 'unit' });
    assert.equal(filed.status, 201, JSON.stringify(filed.body));
    const mine = await send(marine.token, 42, { 'x-visibility': 'private' });
    assert.equal(mine.status, 201, JSON.stringify(mine.body));
    const scans = { seen: 0 };
    const threads = () => (on.ctx.db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number }).n;
    const before = threads();

    const gate = clamd.gate();
    void gate.seen.then(() => { scans.seen += 1; });
    try {
      // Not a member of the unit named, no unit named for a shared message, and a conversation that is not theirs to
      // add to or even to read: each is answered without the scanner, which would hold the request.
      const refusals: Array<[string, Promise<{ status: number; body: any }>, number]> = [
        ['a unit they do not serve in', send(stranger.token, 43, { 'x-unit-id': 'G8', 'x-visibility': 'unit' }), 403],
        ['no unit for a shared message', send(marine.token, 44, { 'x-visibility': 'unit' }), 400],
        ['a conversation they cannot read', send(stranger.token, 45, { 'x-thread-id': filed.body.thread.id }), 403],
        ['a conversation that is another Marine’s own', send(lead.token, 46, { 'x-thread-id': mine.body.thread.id }), 403],
        ['a conversation that is not there', send(marine.token, 47, { 'x-thread-id': 'no-such-thread' }), 404],
      ];
      for (const [what, sending, status] of refusals) {
        assert.equal(await unanswered(sending), false, `${what}: answered without waiting on the scanner`);
        assert.equal((await sending).status, status, `${what}: ${JSON.stringify((await sending).body)}`);
      }
      assert.equal(scans.seen, 0, 'the scanner never saw a file nobody could place');
      assert.equal(threads(), before);

      // Someone who may place it is scanned as before, and waits on the scanner.
      const allowed = send(marine.token, 48, { 'x-unit-id': 'G8', 'x-visibility': 'unit' });
      await gate.seen;
      assert.equal(await unanswered(allowed), true, 'the scanner holds the message');
      gate.release();
      assert.equal((await allowed).status, 201);
      assert.equal(threads(), before + 1);
    } finally { gate.release(); }
  } finally { await unit.close(); }
});

test('a binned training shows no evidence anywhere: its own export says and carries none, and restoring it brings the files back', async () => {
  // register: binned-record-zip-carries-evidence. In the recycle bin a record's files are not listed or opened, yet its
  // record ZIP still carried them, and its JSON still described them.
  const id = await training(diaz.token, { visibility: 'unit', unit_id: 'G8' });
  assert.equal((await attach(diaz.token, 'trainings', id, { kind: 'certificate', description: 'Completion certificate', name: 'binned-course.pdf' })).status, 201);
  const zipOf = async () => {
    const res = await app.call('GET', `/api/records/trainings/${id}/export?format=zip`, { token: diaz.token, binary: true });
    assert.equal(res.status, 200);
    const zip = readZip(res.buffer!);
    return { listed: JSON.parse(zip.get('record.json')!.toString('utf8')).attachments.length as number, carried: [...zip.keys()].filter((k) => k.startsWith('attachments/')).length };
  };
  assert.deepEqual(await zipOf(), { listed: 1, carried: 1 });

  assert.equal((await del(diaz.token, `/api/records/trainings/${id}`)).status, 200);
  assert.equal((await files(diaz.token, 'trainings', id)).status, 404, 'in the bin, its files are not listed');
  assert.deepEqual(await zipOf(), { listed: 0, carried: 0 }, 'and its own export agrees');
  const json = await get(diaz.token, `/api/records/trainings/${id}/export?format=json`);
  assert.equal(json.status, 200);
  assert.deepEqual(json.body.attachments, []);
  assert.ok(json.body.record.deleted_at, 'the export says the record is in the recycle bin');
  const trail = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'export_record' AND entity_id = ? ORDER BY seq").all(id) as Array<{ detail: string }>;
  assert.deepEqual(trail.map((t) => t.detail), ['zip; 1 files', 'zip', 'json'], 'and the trail counts only files that were sent');

  // The files were never removed: restored, the record shows and carries them again.
  assert.equal((await post(diaz.token, `/api/records/trainings/${id}/restore`)).status, 200);
  assert.equal((await files(diaz.token, 'trainings', id)).body.attachments.length, 1);
  assert.deepEqual(await zipOf(), { listed: 1, carried: 1 });
});

