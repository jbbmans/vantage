import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { writeWorkbook, readWorkbook } from '../../server/lib/workbook.ts';
import { listZip, readZip } from '../../server/lib/zip.ts';
import { pruneStagedImports } from '../../server/services/recordImport.ts';
import { forgetImportSnapshots, purgeDeleted } from '../../server/services/records.ts';
import { removeMember } from '../../server/services/org.ts';
import { runDisposition, saveSchedule } from '../../server/services/retention.ts';
import { DECLARATIONS } from '../../server/services/privacyInventory.ts';
import { ACTIVITY_CSV_COLUMNS } from '../../shared/csv.ts';

/**
 * ADR-0019: a person's records go out and come back by what they are. An award stays an award, a course a
 * course, a counseling a counseling, duty duty (ADR-0023), never turned into Activities; nothing a file says
 * places a record in another Unit Instance or names a record here that is not the importer's own.
 */

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let marine: { token: string; id: string };
let other: { token: string; id: string };
let g1lead: { token: string; id: string };

const get = (token: string, path: string) => app.call('GET', path, { token });
const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const put = (token: string, path: string, body: unknown = {}) => app.call('PUT', path, { token, body });
const upload = (token: string, data: Buffer | string, filename: string, type = 'application/octet-stream') =>
  app.call('POST', '/api/me/imports', { token, raw: Buffer.from(data), headers: { 'content-type': type, 'x-filename': filename } });
const commit = (token: string, id: string, body: unknown = {}) => post(token, `/api/me/imports/${id}/commit`, body);
const login = async (username: string) => (await app.login(username)).body.token as string;
const rows = (userId: string, table: string) => app.ctx.db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at, rowid`).all(userId) as Array<Record<string, any>>;
const entries = (action: string) => app.ctx.db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY seq').all(action) as Array<Record<string, any>>;
/** What the page sends with an import: what the review on screen says it would do, and which review that is. */
const expected = (review: { counts: { new: number; update: number }; stamp?: string }) => ({ expected: { new: review.counts.new, update: review.counts.update, stamp: review.stamp } });
const status = (id: string) => (app.ctx.db.prepare('SELECT status FROM record_imports WHERE id = ?').get(id) as { status: string }).status;

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  marine = await app.register('mercer');
  await enroll(app, op.token, 'G8', marine.id);
  marine.token = await login('mercer');
  other = await app.register('okafor');
  await enroll(app, op.token, 'G8', other.id);
  other.token = await login('okafor');
  g1lead = await app.register('g1lead');
  assert.equal((await post(op.token, '/api/platform/orgs', { name: 'Example Command G-1', code: 'G1', owner_user_id: g1lead.id })).status, 201);
  g1lead.token = await login('g1lead');
});
after(async () => { await app.close(); });

test('a workbook comes in by record type: awards stay awards, courses training, duty is duty and never becomes an Activity', async () => {
  const book = writeWorkbook([
    { name: 'Awards', rows: [['Name', 'Type', 'Status', 'Date', 'Approved'], ['Navy and Marine Corps Achievement Medal', 'Personal', 'approved', '2026-05-01', '05/20/2026']] },
    { name: 'Education', rows: [['Title', 'Date', 'Provider'], ['Bachelor of Science, Accounting', '2025-12-15', 'UMGC']] },
    { name: 'Certifications', rows: [['Title', 'Date'], ['Network+', '2026-02-01']] },
    { name: 'Volunteer', rows: [['Title', 'Date', 'Quantity', 'Unit'], ['Food bank shift', '2026-04-12', 4, 'hours']] },
    { name: 'Duty', rows: [['Date', 'Duty', 'Hours'], ['2026-03-01', 'Officer of the Day', 24], ['2026-03-08', 'Staff Duty NCO', 24]] },
    { name: 'Log', rows: [['Title', 'Date'], ['Received the Navy Achievement Medal at formation', '2026-06-02'], ['Reconciled 40 ULOs', '2026-06-01']] },
    { name: 'Everything else', rows: [['Record Type', 'Title', 'Name', 'Date'], ['Award', '', 'Certificate of Commendation', '2026-01-10'], ['Course', 'Fiscal Law', '', '2026-01-20'], ['Activity', 'Closed out FY25', '', '2025-10-01'], ['Watch', 'Barracks duty', '', '2026-02-02'], ['Spaceship', 'Nothing', '', '2026-01-01']] },
  ]);
  const staged = await upload(marine.token, book, 'my records.xlsx');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 400));
  const review = staged.body;
  assert.equal(review.source, 'xlsx');
  const sheet = (name: string) => review.sheets.find((s: { name: string }) => s.name === name);
  assert.deepEqual([sheet('Awards').table, sheet('Education').table, sheet('Volunteer').table, sheet('Duty').table, sheet('Log').table, sheet('Everything else').table], ['awards', 'trainings', 'activities', 'duties', 'activities', 'record_type']);
  assert.equal(review.counts.not_imported, 0);
  assert.deepEqual(review.notImported, []);
  // Duty is read as duty (ADR-0023): these rows name no duty type of G8's and no times, so each is a problem to correct,
  // never an Activity.
  const problems = review.rows.filter((r: { outcome: string }) => r.outcome === 'problem');
  assert.equal(problems.length, 4, JSON.stringify(problems.map((r: { reason: string }) => r.reason)));
  assert.ok(problems.some((r: { reason: string }) => /Spaceship/.test(r.reason)));
  assert.deepEqual(problems.filter((r: { as: string }) => r.as === 'duties').map((r: { title: string }) => r.title).sort(), ['Barracks duty', 'Officer of the Day', 'Staff Duty NCO']);
  // The log entry that reads like an award is offered as one and stays an Activity until its owner says so (ADR-0015).
  const medal = review.rows.find((r: { title: string }) => r.title.startsWith('Received the Navy'));
  assert.equal(medal.as, 'activities');
  assert.equal(medal.suggestion?.to, 'awards');
  assert.equal(entries('create').filter((e) => e.actor_id === marine.id).length, 0, 'the review wrote nothing');
  assert.equal(rows(marine.id, 'awards').length, 0);

  const done = await commit(marine.token, review.id, expected(review));
  assert.equal(done.status, 200, JSON.stringify(done.body).slice(0, 400));
  assert.equal(done.body.status, 'imported');
  const awards = rows(marine.id, 'awards');
  assert.deepEqual(awards.map((a) => a.name).sort(), ['Certificate of Commendation', 'Navy and Marine Corps Achievement Medal']);
  const nam = awards.find((a) => a.name.startsWith('Navy'))!;
  assert.deepEqual([nam.type, nam.status, nam.approved_at], ['personal_award', 'approved', '2026-05-20']);
  const trainings = rows(marine.id, 'trainings');
  assert.equal(trainings.find((t) => t.title.startsWith('Bachelor'))?.type, 'education');
  assert.equal(trainings.find((t) => t.title === 'Network+')?.type, 'certification', 'the sheet says what it is when the title does not');
  assert.ok(trainings.some((t) => t.title === 'Fiscal Law'));
  const activities = rows(marine.id, 'activities');
  assert.deepEqual(activities.map((a) => a.title).sort(), ['Closed out FY25', 'Food bank shift', 'Received the Navy Achievement Medal at formation', 'Reconciled 40 ULOs']);
  assert.equal(activities.find((a) => a.title === 'Food bank shift')?.category, 'Volunteer Service');
  assert.ok(!activities.some((a) => /duty|watch/i.test(a.title)), 'duty never becomes an Activity');
  const trail = entries('record_import_committed').at(-1)!;
  assert.equal(trail.actor_id, marine.id);
  assert.match(trail.detail, /2 awards/);
  assert.equal(entries('create').filter((e) => e.actor_id === marine.id && e.detail === `import ${review.id}`).length, 9);

  const again = await upload(marine.token, book, 'my records.xlsx');
  assert.equal(again.body.counts.new, 0, JSON.stringify(again.body.rows.filter((r: { outcome: string }) => r.outcome === 'new').map((r: { title: string }) => r.title)));
  assert.equal(again.body.counts.duplicate, 9);
  // A Record Type Vantage does not know is read as what the person says the row is.
  const unknown = again.body.rows.find((r: { outcome: string; reason: string }) => r.outcome === 'problem' && /Spaceship/.test(r.reason));
  const said = await put(marine.token, `/api/me/imports/${again.body.id}`, { rows: { [unknown.ref]: { as: 'tasks' } } });
  assert.equal(said.status, 200, JSON.stringify(said.body).slice(0, 300));
  assert.equal(said.body.counts.problem, 3, 'the duty rows still need a type and times');
  assert.deepEqual(said.body.rows.filter((r: { outcome: string }) => r.outcome === 'new').map((r: { as: string; title: string }) => [r.as, r.title]), [['tasks', 'Nothing']]);
  assert.equal((await app.call('DELETE', `/api/me/imports/${again.body.id}`, { token: marine.token })).status, 200);
  assert.equal(status(again.body.id), 'cancelled');
});

test('a CSV routes by its name or its headers, takes corrections and "import as", and a review that changed stops the import', async () => {
  const awardsCsv = 'Award Name,Award Type,Date Awarded,Status\nLetter of Appreciation,loa,2026-03-03,presented\nGood Conduct Medal,personal,03/32/2026,presented\n';
  const staged = await upload(other.token, awardsCsv, 'vantage-okafor-awards-2026-10-28.csv', 'text/csv');
  assert.equal(staged.status, 201, JSON.stringify(staged.body));
  assert.equal(staged.body.sheets[0].table, 'awards');
  const bad = staged.body.rows.find((r: { outcome: string }) => r.outcome === 'problem');
  assert.match(bad.reason, /Date/);
  const fix = { rows: { [bad.ref]: { fix: { date: '2026-03-31' } } } };
  const fixed = await put(other.token, `/api/me/imports/${staged.body.id}`, fix);
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal(fixed.body.counts.new, 2);
  // What the person confirmed is what goes in: a count that no longer matches stops it, and nothing is written.
  const stale = await commit(other.token, staged.body.id, { ...fix, expected: { new: 5, update: 0 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'import_changed');
  assert.equal(rows(other.id, 'awards').length, 0);
  assert.equal(status(staged.body.id), 'staged', 'still waiting');
  const ok = await commit(other.token, staged.body.id, { ...fix, expected: { new: 2, update: 0 } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(rows(other.id, 'awards').map((a) => [a.name, a.type, a.date]), [['Letter of Appreciation', 'loa', '2026-03-03'], ['Good Conduct Medal', 'personal_award', '2026-03-31']]);

  // Headers alone: a sheet of courses with no telling name.
  const courses = await upload(other.token, 'Course Title,Training Type,Credit Hours,Provider,Date\nMarineNet Fiscal Law,course,8,MarineNet,2026-02-02\n', 'export (3).csv', 'text/csv');
  assert.equal(courses.body.sheets[0].table, 'trainings');
  assert.equal(courses.body.sheets[0].routedBy, 'headers');
  // The person says a row is something else: it goes in as that, carried across as a move would carry it.
  const row = courses.body.rows[0];
  const moved = await commit(other.token, courses.body.id, { rows: { [row.ref]: { as: 'activities' } } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(rows(other.id, 'trainings').length, 0);
  assert.equal(rows(other.id, 'activities').find((a) => a.title === 'MarineNet Fiscal Law')?.date, '2026-02-02');
});

test('a spreadsheet Vantage ID updates only the importer’s own record, and undo puts it back', async () => {
  const mine = (await post(marine.token, '/api/records/trainings', { title: 'Cyber Awareness', date: '2026-01-05', hours: 1 })).body;
  const theirs = (await post(other.token, '/api/records/trainings', { title: 'Their course', date: '2026-01-06', hours: 2 })).body;
  const csv = `Vantage ID,Title,Date,Hours\n${mine.id},Cyber Awareness Challenge,2026-01-05,2\n${theirs.id},Their course (mine now),2026-01-06,9\n`;
  const staged = await upload(marine.token, csv, 'training.csv', 'text/csv');
  const [update, cross] = staged.body.rows;
  assert.equal(update.outcome, 'update', JSON.stringify(update));
  assert.match(update.reason, /title, hours/);
  assert.equal(cross.outcome, 'new', 'another Marine’s id names nothing of the importer’s: it is a new record of theirs');
  const done = await commit(marine.token, staged.body.id, expected(staged.body));
  assert.equal(done.status, 200);
  assert.deepEqual({ ...app.ctx.db.prepare('SELECT title, hours FROM trainings WHERE id = ?').get(mine.id) as object }, { title: 'Cyber Awareness Challenge', hours: 2 });
  assert.deepEqual({ ...app.ctx.db.prepare('SELECT title, hours, user_id FROM trainings WHERE id = ?').get(theirs.id) as object }, { title: 'Their course', hours: 2, user_id: other.id });
  const copy = rows(marine.id, 'trainings').find((t) => t.title === 'Their course (mine now)')!;
  assert.notEqual(copy.id, theirs.id, 'an id in a file is never the id a record takes');

  const undone = await post(marine.token, `/api/me/imports/${staged.body.id}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.body.status, 'undone');
  assert.deepEqual(undone.body.results.undone, { removed: 1, restored: 1, kept: 0 });
  assert.equal((app.ctx.db.prepare('SELECT title FROM trainings WHERE id = ?').get(mine.id) as { title: string }).title, 'Cyber Awareness');
  assert.ok((app.ctx.db.prepare('SELECT deleted_at FROM trainings WHERE id = ?').get(copy.id) as { deleted_at: string | null }).deleted_at, 'what it created is in the recycle bin');
  assert.equal((await post(marine.token, `/api/me/imports/${staged.body.id}/undo`)).status, 409, 'once');
  assert.equal(entries('record_import_undone').length, 1);
});

test('a blank progress or current value cell over a 0 changes nothing, and over another value saves 0', async () => {
  const idle = (await post(marine.token, '/api/records/projects', { name: 'Not started' })).body;
  const going = (await post(marine.token, '/api/records/projects', { name: 'Under way', progress: 60 })).body;
  const goal = (await post(marine.token, '/api/records/goals', { title: 'Fresh goal', target_value: 40 })).body;
  const book = writeWorkbook([
    { name: 'Projects', rows: [['Vantage ID', 'Name', 'Progress'], [idle.id, 'Not started', ''], [going.id, 'Under way', '']] },
    { name: 'Goals', rows: [['Vantage ID', 'Title', 'Current Value', 'Target Value'], [goal.id, 'Fresh goal', '', 40]] },
  ]);
  const staged = await upload(marine.token, book, 'records.xlsx');
  const outcome = (id: string) => staged.body.rows.find((r: { duplicateOf?: { id: string } }) => r.duplicateOf?.id === id)?.outcome;
  assert.equal(outcome(idle.id), 'unchanged', JSON.stringify(staged.body.rows));
  assert.equal(outcome(goal.id), 'unchanged');
  assert.equal(outcome(going.id), 'update');
  assert.equal((await commit(marine.token, staged.body.id, expected(staged.body))).status, 200);
  const now = (table: string, id: string) => ({ ...app.ctx.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown> });
  assert.deepEqual([now('projects', idle.id).progress, now('projects', idle.id).version], [0, idle.version]);
  assert.deepEqual([now('goals', goal.id).current_value, now('goals', goal.id).version], [0, goal.version]);
  assert.equal(now('projects', going.id).progress, 0);
});

test('an empty cell for a choice its record always has changes nothing, however often the sheet comes in', async () => {
  const { token } = await app.register('emptychoice');
  const course = (await post(token, '/api/records/trainings', { title: 'Anti-terrorism level one', date: '2026-02-05', status: 'in_progress' })).body;
  const second = (await post(token, '/api/records/trainings', { title: 'Operations security', date: '2026-02-06', status: 'in_progress' })).body;
  const goal = (await post(token, '/api/records/goals', { title: 'Close twelve documents', target_value: 12, type: 'annual' })).body;
  const step = (await post(token, '/api/record/career/steps', { title: 'Submit the transcript', category: 'education', status: 'done' })).body;
  const entry = (await post(token, '/api/records/activities', { title: 'Brief the new clerks', date: '2026-02-07', status: 'planned' })).body;
  const book = writeWorkbook([
    { name: 'Activities', rows: [['Vantage ID', 'Title', 'Date', 'Status'], [entry.id, 'Brief the new clerks', '2026-02-07', '']] },
    { name: 'Training', rows: [['Vantage ID', 'Title', 'Status', 'Provider'], [course.id, 'Anti-terrorism level one', '', ''], [second.id, 'Operations security', '', 'MarineNet']] },
    { name: 'Goals', rows: [['Vantage ID', 'Title', 'Target Value', 'Type', 'Metric', 'Status', 'Direction', 'Aggregation', 'Measured For'],
      [goal.id, 'Close twelve documents', 12, '', '', '', '', '', ''], ['', 'Close thirty documents', 30, '', '', '', '', '', '']] },
    { name: 'Career steps', rows: [['Vantage ID', 'Title', 'Category', 'Status'], [step.id, 'Submit the transcript', '', '']] },
  ]);
  const staged = await upload(token, book, 'records.xlsx');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
  assert.deepEqual(staged.body.rows.map((r: { title: string; outcome: string }) => [r.title, r.outcome]).sort(), [
    ['Anti-terrorism level one', 'unchanged'], ['Brief the new clerks', 'unchanged'], ['Close thirty documents', 'new'], ['Close twelve documents', 'unchanged'], ['Operations security', 'update'], ['Submit the transcript', 'unchanged'],
  ]);
  assert.equal(staged.body.rows.find((r: { outcome: string }) => r.outcome === 'update').reason, 'Updates your training: provider.');
  assert.equal((await commit(token, staged.body.id, expected(staged.body))).status, 200);
  const kept = (table: string, id: string) => app.ctx.db.prepare(`SELECT status, version FROM ${table} WHERE id = ?`).get(id) as { status: string; version: number };
  assert.deepEqual({ ...kept('trainings', course.id) }, { status: 'in_progress', version: course.version });
  assert.deepEqual({ ...kept('goals', goal.id) }, { status: 'active', version: goal.version });
  assert.deepEqual({ ...kept('career_steps', step.id) }, { status: 'done', version: step.version });
  assert.deepEqual({ ...kept('activities', entry.id) }, { status: 'planned', version: entry.version });
  assert.equal(entries('update').filter((e) => e.entity_id === course.id).length, 0, 'and no edit is on its trail');
  const added = app.ctx.db.prepare("SELECT type, metric, status, direction, aggregation, measure_scope FROM goals WHERE title = 'Close thirty documents'").get() as Record<string, string>;
  assert.deepEqual({ ...added }, { type: 'quarterly', metric: 'manual', status: 'active', direction: 'increase', aggregation: 'sum', measure_scope: 'subject' }, 'a new one starts with the usual choices');
  const again = (await upload(token, book, 'records.xlsx')).body.counts;
  assert.deepEqual([again.unchanged, again.duplicate, again.new], [5, 1, 0]);
});

test('an import never reaches another person’s import, another Unit Instance, or a backup', async () => {
  const staged = await upload(marine.token, 'Title,Date\nShared entry,2026-07-01\n', 'mine.csv', 'text/csv');
  assert.equal((await get(other.token, `/api/me/imports/${staged.body.id}`)).status, 404);
  assert.equal((await put(other.token, `/api/me/imports/${staged.body.id}`, {})).status, 404);
  assert.equal((await commit(other.token, staged.body.id)).status, 404);
  assert.equal((await app.call('DELETE', `/api/me/imports/${staged.body.id}`, { token: other.token })).status, 404);
  assert.ok(!(await get(other.token, '/api/me/imports')).body.imports.some((i: { id: string }) => i.id === staged.body.id));
  await app.call('DELETE', `/api/me/imports/${staged.body.id}`, { token: marine.token });

  // A file names its own keys: one readiness has not is listed as nothing, and never reaches the database.
  const odd = await upload(marine.token, JSON.stringify({ format: 'vantage-personal/1', readiness: { constructor: 1, toString: 'x', pft_score: 250 }, records: {} }), 'odd.json', 'application/json');
  assert.equal(odd.status, 201, JSON.stringify(odd.body).slice(0, 300));
  assert.deepEqual(odd.body.profile.changes.map((c: { field: string }) => c.field), ['pft_score']);
  await app.call('DELETE', `/api/me/imports/${odd.body.id}`, { token: marine.token });

  // A record placed in another Unit Instance's unit comes in private, in the importer's own unit.
  const csv = 'Title,Date,Visibility,Unit ID\nInto G1,2026-07-02,unit,G1\nInto nowhere,2026-07-03,unit,NOPE\nIn G8,2026-07-04,unit,G8\n';
  const placed = await upload(marine.token, csv, 'placement.csv', 'text/csv');
  const by = (title: string) => placed.body.rows.find((r: { title: string }) => r.title === title);
  assert.equal(by('Into G1').placement, 'private', JSON.stringify(by('Into G1')));
  assert.equal(by('Into nowhere').placement, 'private');
  assert.equal(by('In G8').placement, 'kept');
  assert.equal((await commit(marine.token, placed.body.id, expected(placed.body))).status, 200);
  const landed = Object.fromEntries(rows(marine.id, 'activities').filter((a) => /^In/.test(a.title)).map((a) => [a.title, [a.visibility, a.unit_id]]));
  assert.deepEqual(landed, { 'Into G1': ['private', 'G8'], 'Into nowhere': ['private', 'G8'], 'In G8': ['unit', 'G8'] });
  assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM activities WHERE unit_id = 'G1'").get() as { n: number }).n, 0, 'nothing reached G1');

  const privately = await upload(marine.token, 'Title,Date,Visibility,Unit ID\nKept to myself,2026-07-05,unit,G8\n', 'private.csv', 'text/csv');
  assert.equal((await put(marine.token, `/api/me/imports/${privately.body.id}`, { placement: 'private' })).body.placement, 'private');
  assert.equal((await commit(marine.token, privately.body.id, { placement: 'private' })).status, 200);
  assert.equal(rows(marine.id, 'activities').find((a) => a.title === 'Kept to myself')?.visibility, 'private');

  // Backups and the other exports are refused for what they are, before anything is kept.
  const count = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM record_imports').get() as { n: number }).n;
  const kept = count();
  const sqlite = Buffer.concat([Buffer.from('SQLite format 3\u0000'), Buffer.alloc(200)]);
  for (const [data, code] of [
    [sqlite, 'infrastructure_file'],
    [JSON.stringify({ format: 'vantage-instance/1', tables: {} }), 'infrastructure_file'],
    [JSON.stringify({ format: 'vantage-unit-configuration/1', billets: [] }), 'wrong_export'],
    [JSON.stringify({ format: 'vantage-organization/1' }), 'wrong_export'],
  ] as Array<[Buffer | string, string]>) {
    const res = await upload(marine.token, data, 'backup.db', 'application/json');
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, code);
  }
  assert.equal((await upload(marine.token, '', 'empty.csv')).status, 400);
  assert.equal(count(), kept, 'nothing refused is kept');
});

test('a Profile sheet’s cell that cannot be read is listed as not changed, with what it holds and why', async () => {
  const review = async (header: string[], cells: Array<string | number>) => {
    const staged = await upload(other.token, writeWorkbook([{ name: 'Profile', rows: [header, cells] }]), 'profile.xlsx');
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    await app.call('DELETE', `/api/me/imports/${staged.body.id}`, { token: other.token });
    return Object.fromEntries((staged.body.profile?.changes ?? []).map((c: Record<string, string>) => [c.field, [c.action, c.incoming, c.reason]])) as Record<string, unknown[]>;
  };
  const read = await review(['PFT Score', 'CFT Score', 'MCMAP Belt', 'FITREP Period End', 'EAS', 'Rifle Qualification', 'CEUs'], ['285 pts', 290, 'Plaid', 'soon', '30/12/2030', 'Laser', '1.234,56']);
  assert.deepEqual(read.pft_score, ['refused', '285 pts', 'Not a number.']);
  assert.deepEqual(read.cft_score, ['fill', '290', undefined], 'the figure beside it still comes in');
  assert.deepEqual(read.ceus, ['refused', '1.234,56', 'Not a number.'], 'another country’s figure is not read as a smaller one');
  assert.deepEqual(read.fitrep_period_end, ['refused', 'soon', 'Not a date this reads (use YYYY-MM-DD or MM/DD/YYYY).']);
  assert.deepEqual(read.eas, ['refused', '30/12/2030', 'Not a date this reads (use YYYY-MM-DD or MM/DD/YYYY).']);
  assert.equal(read.mcmap_belt[0], 'refused');
  assert.match(String(read.mcmap_belt[2]), /^“Plaid” is not one of: /);
  assert.equal(read.rifle_qual[0], 'refused');
  // The class the destroys and drill types give is the one that comes in, whatever its own cell said.
  const worked = await review(['Rifle Qualification', 'Rifle Destroys', 'Rifle Drill Types'], ['Laser', 40, 3]);
  assert.equal(worked.rifle_qual[0], 'fill', JSON.stringify(worked));
  assert.equal(worked.rifle_qual[2], 'From the destroys and drill types.');
  assert.deepEqual(await review(['PFT Score', 'CFT Score'], ['', '']), {}, 'an empty cell is nothing to say');

  // Finishing the import writes what was read and leaves the rest alone.
  const staged = await upload(other.token, writeWorkbook([{ name: 'Profile', rows: [['PFT Score', 'CFT Score'], ['285 pts', 290]] }]), 'profile.xlsx');
  assert.equal((await commit(other.token, staged.body.id, expected(staged.body))).status, 200);
  assert.deepEqual({ ...(app.ctx.db.prepare('SELECT pft_score, cft_score FROM readiness WHERE user_id = ?').get(other.id) as object) }, { pft_score: null, cft_score: 290 });
});

test('a record imported before says so under the day it was imported where its owner is', async () => {
  const file = JSON.stringify({ format: 'vantage-personal/1', records: { awards: [{ id: 'award-from-elsewhere', name: 'Letter of Appreciation', type: 'other', status: 'approved', date: '2026-02-03' }] } });
  const first = await upload(other.token, file, 'mine.json', 'application/json');
  assert.equal(first.status, 201, JSON.stringify(first.body).slice(0, 300));
  assert.equal((await commit(other.token, first.body.id, expected(first.body))).status, 200);
  // Imported at half past eight in the evening of 27 December, Eastern time.
  assert.equal(app.ctx.db.prepare("UPDATE record_import_origins SET created_at = '2026-12-28T01:30:00.000Z' WHERE source_id = 'award-from-elsewhere'").run().changes, 1);
  assert.equal((await put(other.token, '/api/me/profile', { timezone: 'America/New_York' })).status, 200);
  const again = await upload(other.token, file, 'mine.json', 'application/json');
  assert.deepEqual(again.body.rows.map((r: { outcome: string; reason: string }) => [r.outcome, r.reason]), [['duplicate', 'Imported before, on 2026-12-27.']]);
  await app.call('DELETE', `/api/me/imports/${again.body.id}`, { token: other.token });
  assert.equal((await put(other.token, '/api/me/profile', { timezone: null })).status, 200);
});

test('a record deleted here is flagged in the review with a way back that its type has, and its files wait for it', async () => {
  const course = (await post(marine.token, '/api/records/trainings', { title: 'Fiscal law refresher', date: '2026-03-04', hours: 4 })).body;
  const file = await app.call('POST', `/api/records/trainings/${course.id}/attachments`, { token: marine.token, raw: Buffer.from('%PDF-1.4\n% the certificate\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'certificate.pdf', 'x-vantage-evidence-kind': 'certificate' } });
  assert.equal(file.status, 201, JSON.stringify(file.body));
  const step = (await post(marine.token, '/api/record/career/steps', { title: 'Apply for the resident course', category: 'education', status: 'in_progress' })).body;
  const zip = await app.call('GET', '/api/me/export?format=zip&sections=trainings,career,attachments', { token: marine.token, binary: true });
  assert.equal((await app.call('DELETE', `/api/records/trainings/${course.id}`, { token: marine.token })).status, 200);
  assert.equal((await app.call('DELETE', `/api/record/career/steps/${step.id}`, { token: marine.token })).status, 204);

  const staged = await upload(marine.token, zip.buffer!, 'mine.zip', 'application/zip');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
  const row = (body: { rows: Array<Record<string, any>> }, id: string) => body.rows.find((r) => r.duplicateOf?.id === id)!;
  const held = row(staged.body, course.id);
  assert.deepEqual([held.outcome, held.include, held.toggle], ['present', false, false], JSON.stringify(held));
  assert.doesNotMatch(held.reason, /recycle bin/, 'only activities have one on screen');
  assert.equal(held.deleted, true);
  const gone = row(staged.body, step.id);
  assert.equal(gone.reason, 'You deleted it here, so it is not brought in again.');
  // Whatever it is asked to come in as: what has no way back is the step that is here.
  const asked = await put(marine.token, `/api/me/imports/${staged.body.id}`, { rows: { [gone.ref]: { as: 'trainings' } } });
  assert.equal(row(asked.body, step.id).reason, 'You deleted it here, so it is not brought in again.');
  await put(marine.token, `/api/me/imports/${staged.body.id}`, {});
  assert.deepEqual(staged.body.attachments.problems, [], 'its file is not aimed at a deleted record');

  // Restored, it reads as any record already here.
  assert.equal((await post(marine.token, `/api/records/trainings/${course.id}/restore`)).status, 200);
  const again = row((await put(marine.token, `/api/me/imports/${staged.body.id}`, {})).body, course.id);
  assert.deepEqual([again.outcome, again.deleted], ['present', undefined]);
  await app.call('DELETE', `/api/me/imports/${staged.body.id}`, { token: marine.token });
});

test('exports: selective, workbook and one category, and a record download keeps the record’s read rule', async () => {
  const sel = await get(marine.token, '/api/me/export?format=json&sections=awards,trainings');
  assert.equal(sel.status, 200, JSON.stringify(sel.body).slice(0, 300));
  assert.deepEqual(Object.keys(sel.body.records).sort(), ['awards', 'trainings']);
  assert.ok(!('audit_trail' in sel.body) && !('profile' in sel.body), 'only what was chosen');
  assert.equal(sel.body.owner.username, 'mercer');
  assert.equal((await get(marine.token, '/api/me/export?format=json&sections=awards,nope')).body.code, 'unknown_section');

  const education = await get(marine.token, '/api/me/export?format=json&sections=education');
  assert.ok(education.body.records.trainings.length && education.body.records.trainings.every((t: { type: string }) => t.type === 'education'), 'a category is its kind of training only');

  const book = await app.call('GET', '/api/me/export?format=xlsx', { token: marine.token, binary: true });
  assert.equal(book.status, 200);
  assert.match(book.headers.get('content-type') ?? '', /spreadsheetml/);
  const sheets = readWorkbook(book.buffer!).sheets;
  for (const name of ['Profile', 'Activities', 'Awards', 'Training', 'About']) assert.ok(sheets.some((s) => s.name === name), `workbook lacks ${name}: ${sheets.map((s) => s.name).join(', ')}`);
  assert.ok(sheets.find((s) => s.name === 'Awards')!.rows.some((r) => r.includes('Navy and Marine Corps Achievement Medal')));

  const csv = await get(marine.token, '/api/me/export?format=csv&sections=awards');
  assert.equal(csv.status, 200);
  assert.match(csv.text, /^\uFEFF?"Vantage ID","Name","Type","Status"/);
  assert.equal((await get(marine.token, '/api/me/export?format=csv&sections=awards,trainings')).body.code, 'csv_one_category');
  assert.ok(entries('export_personal').some((e) => e.actor_id === marine.id && /^xlsx;/.test(e.detail)));

  // An export holds only the exporter's own records, never a shared one of someone else's they can read.
  await post(other.token, '/api/records/activities', { title: 'Okafor shared entry', date: '2026-07-10', visibility: 'unit', unit_id: 'G8' });
  const opExport = await get(op.token, '/api/me/export?format=json');
  assert.equal(opExport.status, 200);
  assert.ok(!JSON.stringify(opExport.body.records).includes('Okafor shared entry'));

  const award = rows(marine.id, 'awards')[0];
  const privateOne = (await post(marine.token, '/api/records/activities', { title: 'Private note to self', date: '2026-07-11' })).body;
  const json = await get(marine.token, `/api/records/awards/${award.id}/export`);
  assert.equal(json.status, 200);
  assert.equal(json.body.format, 'vantage-record/1');
  assert.equal(json.body.record.name, award.name);
  const zip = await app.call('GET', `/api/records/awards/${award.id}/export?format=zip`, { token: marine.token, binary: true });
  assert.deepEqual(listZip(zip.buffer!).sort(), ['record.csv', 'record.json']);
  assert.notEqual((await get(other.token, `/api/records/activities/${privateOne.id}/export`)).status, 200, 'a private record is its owner’s');
  assert.notEqual((await get(g1lead.token, `/api/records/awards/${award.id}/export`)).status, 200, 'another Unit Instance never reads it');
  const shared = rows(other.id, 'activities').find((a) => a.title === 'Okafor shared entry')!;
  assert.equal((await get(op.token, `/api/records/activities/${shared.id}/export?format=csv`)).status, 200, 'their leader reads a shared one, so may download it');
  assert.ok(entries('export_record').some((e) => e.actor_id === op.id && e.subject_id === other.id));
  // A record download comes back in as one record of the importer's own.
  const back = await upload(other.token, JSON.stringify(json.body), 'vantage-award.json', 'application/json');
  assert.equal(back.status, 201, JSON.stringify(back.body));
  assert.deepEqual(back.body.rows.map((r: { as: string; outcome: string }) => [r.as, r.outcome]), [['awards', 'new']]);
  assert.ok(back.body.notes.some((n: string) => /not yours/.test(n)) || back.body.exported?.username == null);
  await app.call('DELETE', `/api/me/imports/${back.body.id}`, { token: other.token });
});

test('a waiting import is released after its time, and one waits at a time', async () => {
  const first = await upload(other.token, 'Title,Date\nOne,2026-07-01\n', 'one.csv', 'text/csv');
  const second = await upload(other.token, 'Title,Date\nTwo,2026-07-01\n', 'two.csv', 'text/csv');
  assert.equal(status(first.body.id), 'cancelled');
  app.ctx.db.prepare("UPDATE record_imports SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(second.body.id);
  assert.equal(pruneStagedImports(app.ctx), 1);
  assert.deepEqual({ ...app.ctx.db.prepare('SELECT status, content FROM record_imports WHERE id = ?').get(second.body.id) as object }, { status: 'expired', content: null });
  assert.equal((await commit(other.token, second.body.id)).status, 409);
});

test('§14 round trip: a representative account, exported and imported into a clean Vantage, comes back as it was', async () => {
  // A leader records a counseling and recommends an award for the Marine, so both carry someone else's word.
  const project = (await post(marine.token, '/api/records/projects', { name: 'FY26 close-out', start_date: '2026-08-01', status: 'active' })).body;
  assert.ok(project.id, JSON.stringify(project));
  await post(marine.token, '/api/records/tasks', { title: 'Reconcile obligations', due_date: '2026-09-15', project_id: project.id });
  const linked = (await post(marine.token, '/api/records/activities', { title: 'Cleared 30 ULOs', date: '2026-08-20', end_date: '2026-08-22', quantity: 30, unit_label: 'ULOs', dollar_amount: 1118.38, dollar_type: 'reconciled', project_id: project.id, visibility: 'unit', unit_id: 'G8', evidence_links: [{ label: 'ticket', url: 'https://example.mil/t/1' }] })).body;
  assert.ok(linked.id, JSON.stringify(linked));
  assert.equal((await post(marine.token, '/api/records/trainings', { title: 'Sergeants Course', type: 'pme', date: '2026-03-01', end_date: '2026-04-15', status: 'completed', hours: 240 })).status, 201);
  assert.equal((await post(marine.token, '/api/records/trainings', { title: 'CDFM', type: 'certification', date: '2026-05-01', ongoing: true, status: 'in_progress' })).status, 201);
  assert.equal((await post(marine.token, '/api/records/awards', { name: 'Navy Commendation Medal', type: 'personal_award', status: 'submitted', period_start: '2025-01-01', date: '2026-06-30', submitted_at: '2026-07-01' })).status, 201);
  const rec = await post(op.token, '/api/records/awards', { name: 'Meritorious Mast', type: 'meritorious_mast', status: 'recommended', user_id: marine.id, date: '2026-07-15' });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  const counsel = await post(op.token, '/api/records/counselings', { user_id: marine.id, summary: 'Quarterly: strong fiscal work', type: 'quarterly', date: '2026-07-01', strengths: 'Accuracy', follow_up_date: '2026-10-01' });
  assert.equal(counsel.status, 201, JSON.stringify(counsel.body));
  assert.equal((await post(marine.token, '/api/records/goals', { title: 'Reconcile 100 ULOs', metric: 'manual', target_value: 100, current_value: 30, unit_label: 'ULOs', period_end: '2026-12-31' })).status, 201);
  assert.equal((await post(marine.token, '/api/record/career/steps', { title: 'Complete Associate degree', category: 'education', status: 'in_progress', due_date: '2027-05-01' })).status, 201);
  assert.equal((await put(marine.token, '/api/record/career/profile', { military_goal: 'Make SSgt', civilian_interests: 'Federal budget analyst' })).status, 200);
  assert.equal((await put(marine.token, '/api/me/readiness', { pft_score: 270, cft_score: 285, rifle_qual: 'Expert' })).status, 200);
  const attached = await app.call('POST', `/api/records/activities/${linked.id}/attachments`, { token: marine.token, raw: Buffer.from('%PDF-1.4\n% proof of work\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'proof.pdf' } });
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  // An FM work entry drawn from a financial case keeps saying so.
  app.ctx.db.prepare("UPDATE activities SET fingerprint = 'work:case-123:close' WHERE id = ?").run(linked.id);

  const exported = await app.call('GET', '/api/me/export?format=zip', { token: marine.token, binary: true });
  assert.equal(exported.status, 200);
  const original = JSON.parse(readZip(exported.buffer!).get('vantage-export.json')!.toString('utf8'));

  // A clean Vantage: a new service, the same person signing up again.
  const clean = await startApp();
  try {
    const cop = await clean.setupOperator();
    const me = await clean.register('mercer', { first_name: 'Mercer', last_name: 'Marine' });
    await enroll(clean, cop.token, 'G8', me.id);
    const token = (await clean.login('mercer')).body.token as string;
    const staged = await clean.call('POST', '/api/me/imports', { token, raw: exported.buffer!, headers: { 'content-type': 'application/zip', 'x-filename': 'vantage-mercer.zip' } });
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 500));
    assert.equal(staged.body.source, 'vantage_zip');
    assert.equal(staged.body.counts.problem, 0, JSON.stringify(staged.body.rows.filter((x: { outcome: string }) => x.outcome === 'problem')));
    assert.ok(staged.body.notImported.some((n: { key: string }) => n.key === 'memberships'), JSON.stringify(staged.body.notImported));
    const done = await clean.call('POST', `/api/me/imports/${staged.body.id}/commit`, { token, body: { profile: 'fill', ...expected(staged.body) } });
    assert.equal(done.status, 200, JSON.stringify(done.body).slice(0, 500));

    const there = (table: string) => clean.ctx.db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND deleted_at IS NULL`).all(me.id) as Array<Record<string, any>>;
    const live = (table: string) => (original.records[table] as Array<Record<string, any>>).filter((x) => !x.deleted_at && x.user_id === original.profile.id);
    for (const table of ['activities', 'awards', 'trainings', 'counselings', 'goals', 'projects', 'tasks']) assert.equal(there(table).length, live(table).length, `${table}: ${there(table).length} came back of ${live(table).length}`);
    // No record changed type, and nothing became an extra Activity.
    assert.deepEqual(there('activities').map((x) => x.title).sort(), live('activities').map((x) => x.title).sort());
    const award = there('awards').find((x) => x.name === 'Navy Commendation Medal')!;
    assert.deepEqual([award.status, award.period_start, award.date, award.submitted_at], ['submitted', '2025-01-01', '2026-06-30', '2026-07-01'], 'approval state and period');
    const mast = there('awards').find((x) => x.name === 'Meritorious Mast')!;
    assert.equal(mast.status, 'recommended');
    assert.match(mast.recommending_official, /Bolger/, 'who recommended it, by name');
    const pme = there('trainings').find((x) => x.title === 'Sergeants Course')!;
    assert.deepEqual([pme.type, pme.date, pme.end_date, pme.hours], ['pme', '2026-03-01', '2026-04-15', 240]);
    const cert = there('trainings').find((x) => x.title === 'CDFM')!;
    assert.deepEqual([cert.ongoing, cert.end_date, cert.status], [1, null, 'in_progress'], 'still going');
    const c = there('counselings')[0];
    assert.deepEqual([c.type, c.date, c.follow_up_date, c.strengths], ['quarterly', '2026-07-01', '2026-10-01', 'Accuracy']);
    assert.match(c.counselor_name, /Bolger/, 'the counselor, by name, as the file says');
    const cleared = there('activities').find((x) => x.title === 'Cleared 30 ULOs')!;
    assert.deepEqual([cleared.date, cleared.end_date, cleared.quantity, cleared.dollar_amount], ['2026-08-20', '2026-08-22', 30, 1118.38]);
    assert.match(cleared.fingerprint, /^work:import:/, 'still FM work drawn from a case, under its own mark');
    assert.equal(JSON.parse(cleared.evidence_links)[0].url, 'https://example.mil/t/1');
    const back = there('projects')[0];
    assert.equal(cleared.project_id, back.id, 'its project link comes back to the project that came back');
    assert.equal(there('tasks')[0].project_id, back.id);
    assert.deepEqual([cleared.visibility, cleared.unit_id], ['unit', 'G8'], 'shared where it was, in the unit the person serves in here');
    const files = clean.ctx.db.prepare('SELECT * FROM attachments WHERE record_id = ? AND deleted_at IS NULL').all(cleared.id) as Array<Record<string, any>>;
    assert.equal(files.length, 1, JSON.stringify(done.body.attachments));
    assert.equal(files[0].original_name, 'proof.pdf');
    assert.equal(files[0].sha256, original.attachments.find((a: { original_name: string }) => a.original_name === 'proof.pdf').sha256);
    const steps = clean.ctx.db.prepare('SELECT * FROM career_steps WHERE user_id = ?').all(me.id) as Array<Record<string, any>>;
    assert.deepEqual(steps.map((s) => [s.title, s.category, s.status, s.due_date]), [['Complete Associate degree', 'education', 'in_progress', '2027-05-01']]);
    assert.equal((clean.ctx.db.prepare('SELECT military_goal FROM career_profiles WHERE user_id = ?').get(me.id) as { military_goal: string }).military_goal, 'Make SSgt');
    assert.deepEqual({ ...clean.ctx.db.prepare('SELECT pft_score, cft_score, rifle_qual FROM readiness WHERE user_id = ?').get(me.id) as object }, { pft_score: 270, cft_score: 285, rifle_qual: 'Expert' });
    const page = await clean.call('GET', `/api/records/counselings/${c.id}`, { token });
    assert.match(page.body.imported?.author ?? '', /Bolger/);

    const twice = await clean.call('POST', '/api/me/imports', { token, raw: exported.buffer!, headers: { 'content-type': 'application/zip', 'x-filename': 'vantage-mercer.zip' } });
    assert.equal(twice.body.counts.new, 0, JSON.stringify(twice.body.rows.filter((x: { outcome: string }) => x.outcome === 'new').map((x: { title: string; as: string }) => `${x.as}:${x.title}`)));
  } finally { await clean.close(); }
});

test('an undo puts back links and preferences, "Only me" holds for updates, a ZIP after its JSON brings the files, and a typed goal survives a spreadsheet', async () => {
  const me = await app.register('reyes');
  await enroll(app, op.token, 'G8', me.id);
  me.token = await login('reyes');

  // A spreadsheet changes a shared entry's links, brought in "only me"; the undo puts both back as they were.
  const entry = (await post(me.token, '/api/records/activities', { title: 'Audit prep', date: '2026-05-05', visibility: 'unit', unit_id: 'G8', evidence_links: [{ label: 'ticket', url: 'https://example.mil/t/9' }] })).body;
  assert.ok(entry.id, JSON.stringify(entry));
  const staged = await upload(me.token, `Vantage ID,Title,Date,Evidence Links\n${entry.id},Audit prep,2026-05-05,https://example.mil/t/10\n`, 'links.csv', 'text/csv');
  assert.equal(staged.body.rows[0].outcome, 'update', JSON.stringify(staged.body.rows[0]));
  const privately = await put(me.token, `/api/me/imports/${staged.body.id}`, { placement: 'private' });
  assert.match(privately.body.rows[0].reason, /visibility/, 'the review says it stops being shared');
  assert.equal((await commit(me.token, staged.body.id, { placement: 'private', ...expected(privately.body) })).status, 200);
  const stored = () => app.ctx.db.prepare('SELECT visibility, evidence_links FROM activities WHERE id = ?').get(entry.id) as { visibility: string; evidence_links: string };
  assert.equal(stored().visibility, 'private');
  assert.match(stored().evidence_links, /t\/10/);
  const undone = await post(me.token, `/api/me/imports/${staged.body.id}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body).slice(0, 300));
  assert.deepEqual(undone.body.results.undone, { removed: 0, restored: 1, kept: 0 });
  assert.equal(stored().visibility, 'unit');
  assert.equal(JSON.parse(stored().evidence_links)[0].url, 'https://example.mil/t/9');

  // Preferences a file fills go back on undo.
  const prefs = () => String((app.ctx.db.prepare('SELECT prefs FROM users WHERE id = ?').get(me.id) as { prefs: string | null }).prefs ?? '');
  const was = prefs();
  const file = await upload(me.token, JSON.stringify({ format: 'vantage-personal/1', profile: { id: me.id, username: 'reyes', prefs: { theme: 'dark', density: 'compact' } }, records: {} }), 'prefs.json', 'application/json');
  assert.ok(file.body.profile.changes.some((c: { field: string }) => c.field === 'prefs'), JSON.stringify(file.body.profile));
  assert.equal((await commit(me.token, file.body.id, expected(file.body))).status, 200);
  assert.match(prefs(), /"theme":"dark"/);
  assert.equal((await post(me.token, `/api/me/imports/${file.body.id}/undo`)).status, 200);
  assert.equal(prefs(), was);

  // A typed goal keeps how it measures progress through a spreadsheet.
  const goal = await post(me.token, '/api/records/goals', { title: 'Fewer open discrepancies', status: 'active', visibility: 'private', period_start: '2026-01-01', period_end: '2026-12-31', metric_id: 'quantity:discrepancy', direction: 'decrease', baseline_value: 40, target_value: 10, aggregation: 'latest', filters: { category: 'Audit' }, unit_label: 'discrepancies' });
  assert.equal(goal.status, 201, JSON.stringify(goal.body));
  const sheet = await get(me.token, '/api/me/export?format=csv&sections=goals');
  assert.equal(sheet.status, 200);
  const goals = await upload(other.token, sheet.text, 'vantage-reyes-goals-2026-10-28.csv', 'text/csv');
  assert.equal(goals.body.counts.problem, 0, JSON.stringify(goals.body.rows.filter((r: { outcome: string }) => r.outcome === 'problem')));
  assert.equal((await commit(other.token, goals.body.id, expected(goals.body))).status, 200);
  const copy = rows(other.id, 'goals').find((g) => g.title === 'Fewer open discrepancies')!;
  assert.deepEqual([copy.metric_id, copy.direction, copy.baseline_value, copy.aggregation, JSON.parse(copy.filters).category], ['quantity:discrepancy', 'decrease', 40, 'latest', 'Audit']);

  // A JSON restore first, its ZIP after: the files go onto the records the JSON brought in, not into new ones.
  const award = (await post(me.token, '/api/records/awards', { name: 'Certificate of Appreciation', type: 'certificate', status: 'presented', date: '2026-04-04' })).body;
  const attached = await app.call('POST', `/api/records/awards/${award.id}/attachments`, { token: me.token, raw: Buffer.from('%PDF-1.4\n% the certificate\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'certificate.pdf' } });
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  const json = await get(me.token, '/api/me/export?format=json&sections=awards');
  const zip = await app.call('GET', '/api/me/export?format=zip&sections=awards,attachments', { token: me.token, binary: true });
  const first = await upload(other.token, JSON.stringify(json.body), 'reyes.json', 'application/json');
  assert.equal((await commit(other.token, first.body.id, expected(first.body))).status, 200);
  const restored = rows(other.id, 'awards').find((a) => a.name === 'Certificate of Appreciation')!;
  const then = await upload(other.token, zip.buffer!, 'reyes.zip', 'application/zip');
  assert.equal(then.body.counts.new, 0, 'nothing comes in twice');
  assert.equal(then.body.attachments.included, 1, JSON.stringify(then.body.attachments));
  assert.equal((await commit(other.token, then.body.id, expected(then.body))).status, 200);
  const files = app.ctx.db.prepare("SELECT original_name FROM attachments WHERE record_table = 'awards' AND record_id = ? AND deleted_at IS NULL").all(restored.id) as Array<{ original_name: string }>;
  assert.deepEqual(files.map((f) => f.original_name), ['certificate.pdf']);
});

test('an undo puts back an assignment a private update let go, keeps what disposition took, and a named sheet keeps its kind when its columns change', async () => {
  // A leader's shared task, assigned to a Marine, made private by an "Only me" import: the assignment goes with it, and
  // the undo puts both back.
  const task = (await post(op.token, '/api/records/tasks', { title: 'Close out the FY25 binder', due_date: '2026-11-30', visibility: 'unit', unit_id: 'G8', assignee_id: marine.id })).body;
  assert.equal(task.assignee_id, marine.id, JSON.stringify(task));
  const staged = await upload(op.token, `Vantage ID,Title,Due Date\n${task.id},Close out the FY25 binder,2026-11-30\n`, 'vantage-op-tasks-2026-10-28.csv', 'text/csv');
  const privately = await put(op.token, `/api/me/imports/${staged.body.id}`, { placement: 'private' });
  assert.equal(privately.body.rows[0].outcome, 'update', JSON.stringify(privately.body.rows[0]));
  assert.equal((await commit(op.token, staged.body.id, { placement: 'private', ...expected(privately.body) })).status, 200);
  const stored = () => ({ ...app.ctx.db.prepare('SELECT visibility, assignee_id FROM tasks WHERE id = ?').get(task.id) as object });
  assert.deepEqual(stored(), { visibility: 'private', assignee_id: null });
  assert.equal((await post(op.token, `/api/me/imports/${staged.body.id}/undo`)).status, 200);
  assert.deepEqual(stored(), { visibility: 'unit', assignee_id: marine.id });

  // What a record said before an import is let go when disposition anonymizes or destroys it: the undo keeps it as it is.
  const again = await upload(op.token, `Vantage ID,Title,Due Date\n${task.id},Close out the FY25 binder (signed),2026-11-30\n`, 'tasks.csv', 'text/csv');
  assert.equal((await commit(op.token, again.body.id, expected(again.body))).status, 200);
  assert.equal(forgetImportSnapshots(app.ctx, 'tasks', [task.id]), 2, 'both imports that updated it');
  const undone = await post(op.token, `/api/me/imports/${again.body.id}/undo`);
  assert.deepEqual(undone.body.results.undone, { removed: 0, restored: 0, kept: 1 });
  assert.equal((app.ctx.db.prepare('SELECT title FROM tasks WHERE id = ?').get(task.id) as { title: string }).title, 'Close out the FY25 binder (signed)');

  // A Certifications sheet whose columns the person maps keeps reading its rows as certifications.
  const book = writeWorkbook([{ name: 'Certifications', rows: [['Course', 'Earned'], ['Network+', '2026-03-03']] }]);
  const certs = await upload(op.token, book, 'certs.xlsx');
  const mapped = await put(op.token, `/api/me/imports/${certs.body.id}`, { sheets: { Certifications: { table: 'trainings', mapping: { title: 'Course', date: 'Earned' } } } });
  assert.equal(mapped.status, 200, JSON.stringify(mapped.body).slice(0, 300));
  assert.equal((await commit(op.token, certs.body.id, { sheets: { Certifications: { table: 'trainings', mapping: { title: 'Course', date: 'Earned' } } }, ...expected(mapped.body) })).status, 200);
  assert.equal(rows(op.id, 'trainings').find((t) => t.title === 'Network+')?.type, 'certification');
});

test('what an import says about a record goes when a schedule anonymizes or destroys the record, and its counts and its undo stay', async () => {
  // A leader's recommendation with a file on it, and a course, both long past and shared: exported by their Marine, then
  // brought in by another, who corrects each on the way.
  const rec = await post(op.token, '/api/records/awards', { user_id: marine.id, name: 'Letter of Appreciation', type: 'certificate', status: 'presented', date: '2009-04-04', citation: 'As first written.' });
  assert.equal(rec.status, 201, JSON.stringify(rec.body));
  const course = await post(marine.token, '/api/records/trainings', { title: 'Invented course for J. Doe', date: '2009-05-05', visibility: 'unit', unit_id: 'G8' });
  assert.equal(course.status, 201, JSON.stringify(course.body));
  const attached = await app.call('POST', `/api/records/trainings/${course.body.id}/attachments`, { token: marine.token, raw: Buffer.from('%PDF-1.4\n% J. Doe\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'roster-of-j-doe.pdf', 'x-vantage-evidence-kind': 'roster' } });
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  const zip = await app.call('GET', '/api/me/export?format=zip&sections=awards,trainings,attachments', { token: marine.token, binary: true });
  const words = /Invented course|Corrected|roster-of-j-doe|Bolger/;
  const kept = () => JSON.stringify([app.ctx.db.prepare('SELECT id, plan, review, results FROM record_imports WHERE user_id = ?').all(other.id), app.ctx.db.prepare("SELECT record_table, action, source_ref, author, before FROM record_import_origins WHERE user_id = ?").all(other.id)]);
  const others = kept();
  assert.doesNotMatch(others, words);
  const bringIn = async () => {
    const staged = await upload(other.token, zip.buffer!, 'mercer.zip', 'application/zip');
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    const wanted = (r: { title: string }) => r.title === 'Letter of Appreciation' || r.title === 'Invented course for J. Doe';
    const plan = { rows: Object.fromEntries(staged.body.rows.map((r: { ref: string; title: string; as: string }) => [r.ref, wanted(r) ? { fix: r.as === 'awards' ? { citation: 'Corrected citation.' } : { notes: 'Corrected notes.' } } : { include: false }])) };
    const read = await put(other.token, `/api/me/imports/${staged.body.id}`, plan);
    assert.equal(read.body.counts.new, 2, JSON.stringify(read.body.rows).slice(0, 600));
    const done = await commit(other.token, staged.body.id, { ...plan, ...expected(read.body) });
    assert.equal(done.status, 200, JSON.stringify(done.body).slice(0, 300));
    assert.ok(done.body.rows.some((r: { title: string }) => r.title === 'Invented course for J. Doe'), 'the answer still carries its rows, for the page that shows what went in');
    const row = app.ctx.db.prepare('SELECT review, plan FROM record_imports WHERE id = ?').get(staged.body.id) as { review: string; plan: string };
    assert.doesNotMatch(row.review + row.plan, words, 'what is kept of a finished import says nothing of any one record');
    assert.deepEqual([JSON.parse(row.review).counts.new, done.body.results.attachments], [2, 1]);
    return { id: staged.body.id as string, plan, review: done.body };
  };
  const copy = (table: string) => (app.ctx.db.prepare(`SELECT id FROM ${table} WHERE user_id = ? AND date < '2010-01-01' ORDER BY created_at DESC, rowid DESC`).get(other.id) as { id: string }).id;
  const run = (disposition: 'anonymize' | 'destroy') => {
    const types = ['awards', 'trainings', 'activities'];
    for (const record_type of types) saveSchedule(app.ctx, 'G8', { record_type, retain_days: 5000, disposition, enabled: true }, op.id);
    try { runDisposition(app.ctx, { orgId: 'G8', dryRun: false, actorId: op.id }); }
    finally { for (const record_type of types) saveSchedule(app.ctx, 'G8', { record_type, retain_days: 5000, disposition, enabled: false }, op.id); }
  };

  // An anonymized copy still stands, so the same file would find it was imported before.
  const startOver = () => { for (const table of ['awards', 'trainings']) app.ctx.db.prepare(`DELETE FROM ${table} WHERE user_id = ? AND date < '2010-01-01'`).run(other.id); };

  const first = await bringIn();
  const award = copy('awards');
  assert.match(String((await get(other.token, `/api/records/awards/${award}`)).body.imported.author), /Bolger/, 'while it stands, the record says by whose word it came in');
  assert.match(kept(), /roster-of-j-doe/);
  run('anonymize');
  assert.doesNotMatch(kept(), words);
  const page = (await get(other.token, `/api/records/awards/${award}`)).body;
  assert.deepEqual([page.imported.author, Boolean(page.imported.at)], [null, true], 'it was imported, and nobody is named');
  const undone = await post(other.token, `/api/me/imports/${first.id}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body).slice(0, 300));
  assert.deepEqual(undone.body.results.undone, { removed: 2, restored: 0, kept: 0 }, 'both records go to the recycle bin; the file went with the run');
  assert.deepEqual(undone.body.results.created, { awards: 1, trainings: 1 });

  // An import finished before its rows were left out is emptied with the record it brought in.
  startOver();
  const second = await bringIn();
  app.ctx.db.prepare('UPDATE record_imports SET review = ?, plan = ? WHERE id = ?').run(JSON.stringify(second.review), JSON.stringify(second.plan), second.id);
  assert.match(kept(), /Invented course for J\. Doe/);
  run('destroy');
  for (const table of ['awards', 'trainings']) assert.deepEqual(rows(other.id, table).filter((r) => r.date < '2010-01-01'), []);
  assert.doesNotMatch(kept(), words);
  const after = await get(other.token, `/api/me/imports/${second.id}`);
  assert.deepEqual([after.status, after.body.rows, after.body.counts.new, after.body.results.created], [200, [], 2, { awards: 1, trainings: 1 }]);

  // An imported award its owner has since moved to Activities is still known to the import as the award it was.
  for (const disposition of ['destroy', 'anonymize'] as const) {
    await bringIn();
    const moved = await post(other.token, `/api/records/awards/${copy('awards')}/move`, { to: 'activities' });
    assert.equal(moved.status, 201, JSON.stringify(moved.body));
    run(disposition);
    assert.equal(Boolean(app.ctx.db.prepare('SELECT 1 FROM activities WHERE id = ?').get(moved.body.id)), disposition === 'anonymize');
    assert.doesNotMatch(kept(), words);
  }

  // An imported file its owner takes off a record that stays is let go by the recycle-bin purge, and its name with it.
  startOver();
  await bringIn();
  const standing = copy('trainings');
  const file = (app.ctx.db.prepare("SELECT id FROM attachments WHERE record_table = 'trainings' AND record_id = ?").get(standing) as { id: string }).id;
  assert.equal((await app.call('DELETE', `/api/records/trainings/${standing}/attachments/${file}`, { token: other.token })).status, 200);
  purgeDeleted(app.ctx);
  assert.match(kept(), /roster-of-j-doe/, 'while the file is in the recycle bin, so is where it came from');
  app.ctx.db.prepare('UPDATE attachments SET deleted_at = ? WHERE id = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString(), file);
  assert.equal(purgeDeleted(app.ctx).attachments, 1);
  assert.doesNotMatch(kept(), /roster-of-j-doe/);
  assert.equal(rows(other.id, 'trainings').find((r) => r.id === standing)?.title, 'Invented course for J. Doe', 'the record itself stays');
});

test('an undo never takes back across an instance what others added since, two rows of one record undo as one, and undated entries and goals without filters round-trip', async () => {
  // A Marine in both Unit Instances moves a shared entry from G8 into G1 by spreadsheet; a G1 leader comments on it there.
  // The undo would carry that comment back into G8, so the entry stays where it is.
  const dual = await app.register('ibarra');
  await enroll(app, op.token, 'G8', dual.id);
  await enroll(app, g1lead.token, 'G1', dual.id);
  dual.token = await login('ibarra');
  const entry = (await post(dual.token, '/api/records/activities', { title: 'Inventory reconciliation', date: '2026-08-01', visibility: 'unit', unit_id: 'G8' })).body;
  assert.ok(entry.id, JSON.stringify(entry));
  const moved = await upload(dual.token, `Vantage ID,Title,Date,Visibility,Unit ID\n${entry.id},Inventory reconciliation,2026-08-01,unit,G1\n`, 'move.csv', 'text/csv');
  assert.equal(moved.body.rows[0].outcome, 'update', JSON.stringify(moved.body.rows[0]));
  assert.equal((await commit(dual.token, moved.body.id, expected(moved.body))).status, 200);
  const placement = () => ({ ...app.ctx.db.prepare('SELECT visibility, unit_id FROM activities WHERE id = ?').get(entry.id) as object });
  assert.deepEqual(placement(), { visibility: 'unit', unit_id: 'G1' });
  const note = await post(g1lead.token, `/api/records/activities/${entry.id}/comments`, { body: 'G1 note on the reconciliation.' });
  assert.equal(note.status, 201, JSON.stringify(note.body));
  const kept = await post(dual.token, `/api/me/imports/${moved.body.id}/undo`);
  assert.equal(kept.status, 200, JSON.stringify(kept.body).slice(0, 300));
  assert.deepEqual(kept.body.results.undone, { removed: 0, restored: 0, kept: 1 });
  assert.deepEqual(placement(), { visibility: 'unit', unit_id: 'G1' }, 'the G1 comment never reaches G8');

  // Two rows of one file name the same record: the undo goes back to what it said before the first.
  const course = (await post(dual.token, '/api/records/trainings', { title: 'Title A', date: '2026-08-02', hours: 1 })).body;
  const twice = await upload(dual.token, `Vantage ID,Title,Date,Hours\n${course.id},Title B,2026-08-02,2\n${course.id},Title C,2026-08-02,2\n`, 'twice.csv', 'text/csv');
  assert.deepEqual(twice.body.rows.map((r: { outcome: string }) => r.outcome), ['update', 'update'], JSON.stringify(twice.body.rows));
  const done = await commit(dual.token, twice.body.id, expected(twice.body));
  assert.equal(done.status, 200);
  assert.deepEqual(done.body.results.updated, { trainings: 1 }, 'one record updated');
  assert.equal((app.ctx.db.prepare('SELECT title FROM trainings WHERE id = ?').get(course.id) as { title: string }).title, 'Title C');
  const back = await post(dual.token, `/api/me/imports/${twice.body.id}/undo`);
  assert.deepEqual(back.body.results.undone, { removed: 0, restored: 1, kept: 0 });
  assert.deepEqual({ ...app.ctx.db.prepare('SELECT title, hours FROM trainings WHERE id = ?').get(course.id) as object }, { title: 'Title A', hours: 1 });

  // An undated entry and a goal without filters go out in a spreadsheet and come back in another account.
  const undated = await post(dual.token, '/api/records/activities', { title: 'Undated reference note' });
  assert.equal(undated.status, 201, JSON.stringify(undated.body));
  const plain = await post(dual.token, '/api/records/goals', { title: 'Read the FMR chapter 3', status: 'active', visibility: 'private', period_end: '2026-12-31' });
  assert.equal(plain.status, 201, JSON.stringify(plain.body));
  for (const section of ['activities', 'goals']) {
    const sheet = await get(dual.token, `/api/me/export?format=csv&sections=${section}`);
    assert.equal(sheet.status, 200);
    const staged = await upload(other.token, sheet.text, `vantage-ibarra-${section}-2026-10-28.csv`, 'text/csv');
    assert.equal(staged.body.counts.problem, 0, JSON.stringify(staged.body.rows.filter((r: { outcome: string }) => r.outcome === 'problem')));
    assert.equal((await commit(other.token, staged.body.id, expected(staged.body))).status, 200);
  }
  assert.equal(rows(other.id, 'activities').find((a) => a.title === 'Undated reference note')?.date, null);
  assert.equal(rows(other.id, 'goals').find((g) => g.title === 'Read the FMR chapter 3')?.filters, '{}');
});

test('an entry whose end date came without its date is corrected on the review by adding the date, whatever other columns its file has', async () => {
  // Every column an export has, and one row with a title and an end date written as a spreadsheet writes it.
  const said: Record<string, string> = { Title: 'Reconciled the travel vouchers', 'End Date': '5/4/2026' };
  const csv = `${ACTIVITY_CSV_COLUMNS.map((c) => c.header).join(',')}\n${ACTIVITY_CSV_COLUMNS.map((c) => said[c.header] ?? '').join(',')}\n`;
  const staged = await upload(other.token, csv, 'log.csv', 'text/csv');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
  const [row] = staged.body.rows;
  assert.equal(row.outcome, 'problem', JSON.stringify(row));
  assert.ok(row.fieldErrors.date, JSON.stringify(row));
  const plan = { rows: { [row.ref]: { fix: { date: '2026-05-01' } } } };
  const fixed = await put(other.token, `/api/me/imports/${staged.body.id}`, plan);
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body).slice(0, 300));
  assert.equal(fixed.body.rows[0].outcome, 'new', JSON.stringify(fixed.body.rows[0]));
  assert.equal((await commit(other.token, staged.body.id, { ...plan, ...expected(fixed.body) })).status, 200);
  const saved = rows(other.id, 'activities').find((a) => a.title === 'Reconciled the travel vouchers');
  assert.deepEqual([saved?.date, saved?.end_date], ['2026-05-01', '2026-05-04']);
});

test('an entry refused for one cell is corrected on the review by that cell alone, and the rest of the row is read as it is on any other', async () => {
  // Every column an export has, most of them empty, the end date as a spreadsheet writes it, and one cell that stops the row.
  const cases: Array<{ said: Record<string, string>; wrong: string; fix: Record<string, unknown>; title: string; saved: [string, string, number | null] }> = [
    { said: { Title: 'Unreadable day', Date: '13/45/2026', 'End Date': '5/4/2026', 'Transaction Value': '$1,200.50' }, wrong: 'date', fix: { date: '2026-05-01' }, title: 'Unreadable day', saved: ['2026-05-01', '2026-05-04', 1200.5] },
    { said: { Title: '', Date: '5/1/2026', 'End Date': '5/4/2026' }, wrong: 'title', fix: { title: 'Title left empty' }, title: 'Title left empty', saved: ['2026-05-01', '2026-05-04', null] },
    { said: { Title: 'Unreadable value', Date: '5/1/2026', 'End Date': '5/4/2026', 'Transaction Value': '12abc' }, wrong: 'dollar_amount', fix: { dollar_amount: 12 }, title: 'Unreadable value', saved: ['2026-05-01', '2026-05-04', 12] },
    { said: { Title: 'Unreadable end', Date: '5/1/2026', 'End Date': 'the fourth' }, wrong: 'end_date', fix: { end_date: '2026-05-04' }, title: 'Unreadable end', saved: ['2026-05-01', '2026-05-04', null] },
    { said: { Title: 'Ends before it starts', Date: '5/9/2026', 'End Date': '5/4/2026' }, wrong: 'end_date', fix: { end_date: '2026-05-11' }, title: 'Ends before it starts', saved: ['2026-05-09', '2026-05-11', null] },
  ];
  for (const { said, wrong, fix, title, saved } of cases) {
    const csv = `${ACTIVITY_CSV_COLUMNS.map((c) => c.header).join(',')}\n${ACTIVITY_CSV_COLUMNS.map((c) => (said[c.header]?.includes(',') ? `"${said[c.header]}"` : said[c.header] ?? '')).join(',')}\n`;
    const staged = await upload(other.token, csv, 'log.csv', 'text/csv');
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    const [row] = staged.body.rows;
    assert.equal(row.outcome, 'problem', `${title}: ${JSON.stringify(row)}`);
    assert.deepEqual(Object.keys(row.fieldErrors), [wrong], `${title}: the review names the field to correct`);
    const plan = { rows: { [row.ref]: { fix } } };
    const fixed = await put(other.token, `/api/me/imports/${staged.body.id}`, plan);
    assert.equal(fixed.body.rows[0].outcome, 'new', `${title}: ${JSON.stringify(fixed.body.rows[0])}`);
    assert.equal((await commit(other.token, staged.body.id, { ...plan, ...expected(fixed.body) })).status, 200);
    const stored = rows(other.id, 'activities').find((a) => a.title === title);
    assert.deepEqual([stored?.date, stored?.end_date, stored?.dollar_amount], saved, title);
  }
});

test('an import goes by the review its person was shown: one made and never seen stops it, and the review asked for next lets it in', async () => {
  const me = await app.register('reviewer');
  await enroll(app, op.token, 'G8', me.id);
  me.token = await login('reviewer');
  const task = (await post(me.token, '/api/records/tasks', { title: 'Close out the IDIQ' })).body;
  const shown = await upload(me.token, `Vantage ID,Title\n${task.id},Close out the BPA\n`, 'vantage-reviewer-tasks-2026-10-28.csv', 'text/csv');
  assert.equal(shown.body.rows[0].outcome, 'update', JSON.stringify(shown.body.rows[0]));
  assert.ok(shown.body.stamp, 'the review says which one it is');
  // The task is edited in another tab. Then a choice is changed on the review, the server reviews the import again, with
  // the edit in it, and the connection drops before the answer: the page still shows the first review.
  assert.equal((await put(me.token, `/api/records/tasks/${task.id}`, { title: 'Close out the IDIQ and file it' })).status, 200);
  const unseen = await put(me.token, `/api/me/imports/${shown.body.id}`, { placement: 'private' });
  assert.equal(unseen.status, 200);
  assert.notEqual(unseen.body.stamp, shown.body.stamp);
  const refused = await commit(me.token, shown.body.id, { placement: 'private', ...expected(shown.body) });
  assert.equal(refused.status, 409, JSON.stringify(refused.body).slice(0, 300));
  assert.equal(refused.body.code, 'import_changed');
  assert.match(refused.body.error, /^Nothing was imported: this page shows an earlier review than the last one made\. Review it again\.$/);
  const title = () => (app.ctx.db.prepare('SELECT title FROM tasks WHERE id = ?').get(task.id) as { title: string }).title;
  assert.equal(title(), 'Close out the IDIQ and file it', 'nothing written over the edit');
  assert.equal(status(shown.body.id), 'staged');
  // Reading the import, as the page does for an answer it lost, makes no review: it is still held to the one last shown.
  assert.equal((await get(me.token, `/api/me/imports/${shown.body.id}`)).body.stamp, unseen.body.stamp);
  // The page asks for the review again and shows it: now the person has seen what it would write over.
  const again = await put(me.token, `/api/me/imports/${shown.body.id}`, { placement: 'private' });
  assert.equal((await commit(me.token, shown.body.id, { placement: 'private', ...expected(again.body) })).status, 200);
  assert.equal(title(), 'Close out the BPA');
});

test('a choice the server never heard of stops the import, and goes in once it has been reviewed', async () => {
  const author = await app.register('planauthor');
  assert.equal((await put(author.token, '/api/me/profile', { mos: '3451' })).status, 200);
  const file = JSON.stringify((await get(author.token, '/api/me/export?format=json')).body);
  const reader = await app.register('planreader');
  assert.equal((await put(reader.token, '/api/me/profile', { mos: '0111' })).status, 200);
  const mos = () => (app.ctx.db.prepare('SELECT mos FROM users WHERE id = ?').get(reader.id) as { mos: string }).mos;
  const shown = await upload(reader.token, file, 'my-record.json');
  assert.equal(shown.status, 201, JSON.stringify(shown.body).slice(0, 300));
  // The person asks for the file's profile, and the request is lost on the way: the review still says it stays as it is.
  const refused = await commit(reader.token, shown.body.id, { profile: 'replace', ...expected(shown.body) });
  assert.equal(refused.status, 409, JSON.stringify(refused.body).slice(0, 300));
  assert.equal(refused.body.code, 'import_changed');
  assert.match(refused.body.error, /^Nothing was imported: your last choice was not in the review you were shown\. Review it again\.$/);
  assert.equal(mos(), '0111');
  assert.equal(status(shown.body.id), 'staged');
  const again = await put(reader.token, `/api/me/imports/${shown.body.id}`, { profile: 'replace' });
  assert.equal((await commit(reader.token, shown.body.id, { profile: 'replace', ...expected(again.body) })).status, 200);
  assert.equal(mos(), '3451');
});

test('a refused row never hides a valid twin, an export’s own name says its category, a read-in type never overwrites, an edit after the review stops the import, and a frozen record keeps its files', async () => {
  const me = await app.register('castillo');
  await enroll(app, op.token, 'G8', me.id);
  me.token = await login('castillo');

  // Two rows for one award: the first refused (its citation is too long), the second goes in.
  const twins = await upload(me.token, `Name,Date,Citation\nGood Conduct Medal,2026-02-02,${'x'.repeat(6001)}\nGood Conduct Medal,2026-02-02,For good conduct.\n`, 'awards.csv', 'text/csv');
  assert.deepEqual(twins.body.rows.map((r: { outcome: string }) => r.outcome), ['problem', 'new'], JSON.stringify(twins.body.rows.map((r: { outcome: string; reason: string }) => [r.outcome, r.reason])));
  await app.call('DELETE', `/api/me/imports/${twins.body.id}`, { token: me.token });

  // An export's own name is read for its category before the username in it ("awards" holding tasks).
  const tasks = await upload(me.token, 'Title,Due Date\nTurn in the GTCC log,2026-11-15\n', 'vantage-awards-tasks-2026-10-28.csv', 'text/csv');
  assert.equal(tasks.body.rows[0].as, 'tasks', JSON.stringify(tasks.body.sheets));
  await app.call('DELETE', `/api/me/imports/${tasks.body.id}`, { token: me.token });

  // A file without a Type column updates a certification's hours and leaves it a certification.
  const cert = (await post(me.token, '/api/records/trainings', { title: 'Network+', type: 'certification', date: '2026-01-15', hours: 1 })).body;
  const hours = await upload(me.token, `Vantage ID,Title,Hours\n${cert.id},Network+,40\n`, 'hours.csv', 'text/csv');
  assert.match(hours.body.rows[0].reason, /hours/);
  assert.doesNotMatch(hours.body.rows[0].reason, /type/);
  assert.equal((await commit(me.token, hours.body.id, expected(hours.body))).status, 200);
  assert.deepEqual({ ...app.ctx.db.prepare('SELECT type, hours FROM trainings WHERE id = ?').get(cert.id) as object }, { type: 'certification', hours: 40 });

  // A record edited after the review stops the import: nothing written over what was saved since.
  const task = (await post(me.token, '/api/records/tasks', { title: 'Draft the SOP' })).body;
  const retitle = await upload(me.token, `Vantage ID,Title\n${task.id},Draft the fiscal SOP\n`, 'vantage-castillo-tasks-2026-10-28.csv', 'text/csv');
  assert.equal(retitle.body.rows[0].outcome, 'update', JSON.stringify(retitle.body.rows[0]));
  assert.equal((await put(me.token, `/api/records/tasks/${task.id}`, { title: 'Draft the G8 SOP' })).status, 200);
  // Reading it again, as the page does when an import's answer is lost, is not reviewing it: the edit still stops it.
  assert.equal((await get(me.token, `/api/me/imports/${retitle.body.id}`)).status, 200);
  const refused = await commit(me.token, retitle.body.id, expected(retitle.body));
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'import_changed');
  assert.equal((app.ctx.db.prepare('SELECT title FROM tasks WHERE id = ?').get(task.id) as { title: string }).title, 'Draft the G8 SOP');
  assert.equal(status(retitle.body.id), 'staged', 'it waits to be reviewed again');
  await app.call('DELETE', `/api/me/imports/${retitle.body.id}`, { token: me.token });

  // A shared entry with its file, imported; its owner then leaves the unit and it is frozen: the undo leaves the file on it.
  const vance = await app.register('vance');
  await enroll(app, op.token, 'G8', vance.id);
  vance.token = await login('vance');
  const range = (await post(vance.token, '/api/records/activities', { title: 'Range card qualification', date: '2026-07-07', visibility: 'unit', unit_id: 'G8' })).body;
  assert.equal((await app.call('POST', `/api/records/activities/${range.id}/attachments`, { token: vance.token, raw: Buffer.from('%PDF-1.4\n% the range card\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'range-card.pdf' } })).status, 201);
  const zip = await app.call('GET', '/api/me/export?format=zip&sections=activities,attachments', { token: vance.token, binary: true });
  const staged = await upload(me.token, zip.buffer!, 'vance.zip', 'application/zip');
  assert.equal(staged.body.attachments.included, 1, JSON.stringify(staged.body.attachments));
  assert.equal((await commit(me.token, staged.body.id, expected(staged.body))).status, 200);
  const copy = rows(me.id, 'activities').find((a) => a.title === 'Range card qualification')!;
  assert.deepEqual([copy.visibility, copy.unit_id], ['unit', 'G8']);
  removeMember(app.ctx, me.id, 'G8');
  assert.ok((app.ctx.db.prepare('SELECT frozen_at FROM activities WHERE id = ?').get(copy.id) as { frozen_at: string | null }).frozen_at, 'frozen when its owner left');
  const undone = await post(me.token, `/api/me/imports/${staged.body.id}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body).slice(0, 300));
  assert.deepEqual(undone.body.results.undone, { removed: 0, restored: 0, kept: 2 });
  const files = app.ctx.db.prepare("SELECT original_name FROM attachments WHERE record_table = 'activities' AND record_id = ? AND deleted_at IS NULL").all(copy.id) as Array<{ original_name: string }>;
  assert.deepEqual(files.map((f) => f.original_name), ['range-card.pdf']);
});

test('an undone import leaves its files on the records it takes away, so a restore brings them back, and takes them off the records that stay', async () => {
  const giver = await app.register('rangefrom');
  await enroll(app, op.token, 'G8', giver.id);
  giver.token = await login('rangefrom');
  const titles = ['Range card, removed', 'Range card, edited since'];
  for (const title of titles) {
    const entry = (await post(giver.token, '/api/records/activities', { title, date: '2026-07-08' })).body;
    assert.equal((await app.call('POST', `/api/records/activities/${entry.id}/attachments`, { token: giver.token, raw: Buffer.from(`%PDF-1.4\n% ${title}\n%%EOF\n`), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'range-card.pdf' } })).status, 201);
  }
  const bring = async (data: Buffer, name: string) => {
    const staged = await upload(marine.token, data, name);
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    assert.equal((await commit(marine.token, staged.body.id, expected(staged.body))).status, 200);
    return staged.body.id as string;
  };
  const zip = (await app.call('GET', '/api/me/export?format=zip&sections=activities,attachments', { token: giver.token, binary: true })).buffer!;
  const here = (title: string) => rows(marine.id, 'activities').find((a) => a.title === title)!;
  const files = async (id: string) => (await get(marine.token, `/api/records/activities/${id}/attachments`)).body.attachments.map((f: { original_name: string }) => f.original_name);

  // Both records came with the import. One is edited since, so it stays, without the file the import put on it.
  const first = await bring(zip, 'range-cards.zip');
  const [gone, stays] = titles.map((t) => here(t).id as string);
  assert.equal((await put(marine.token, `/api/records/activities/${stays}`, { notes: 'Checked against the roster.' })).status, 200);
  const undone = await post(marine.token, `/api/me/imports/${first}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body).slice(0, 300));
  assert.deepEqual(undone.body.results.undone, { removed: 1, restored: 0, kept: 1, files: 1 });
  assert.deepEqual(await files(stays), []);
  assert.equal((await post(marine.token, `/api/records/activities/${gone}/restore`)).status, 200);
  assert.deepEqual(await files(gone), ['range-card.pdf'], 'back with its file, as after an ordinary delete');

  // Imported again, the ZIP's file goes onto the record that stayed. That record is not this import's, so the file comes off it.
  const second = await bring(zip, 'range-cards.zip');
  assert.deepEqual(await files(stays), ['range-card.pdf']);
  assert.deepEqual((await post(marine.token, `/api/me/imports/${second}/undo`)).body.results.undone, { removed: 0, restored: 0, kept: 0, files: 1 });
  assert.deepEqual(await files(stays), []);
});

test('an entry moved to another record type since the file was made is not brought in again, and still says it was imported', async () => {
  const marineIn = await app.register('movedsince');
  await enroll(app, op.token, 'G8', marineIn.id);
  const token = await login('movedsince');
  const title = 'Received the Navy Achievement Medal at formation';
  const entry = (await post(token, '/api/records/activities', { title, date: '2026-06-02' })).body;
  assert.equal((await app.call('POST', `/api/records/activities/${entry.id}/attachments`, { token, raw: Buffer.from('%PDF-1.4\n% citation\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'citation.pdf' } })).status, 201);
  const file = JSON.stringify((await get(token, '/api/me/export?format=json&sections=activities')).body);
  const zip = (await app.call('GET', '/api/me/export?format=zip&sections=activities,attachments', { token, binary: true })).buffer!;
  const review = async (as: string, data: string | Buffer = file) => {
    const staged = await upload(as, data, data === file ? 'my-record.json' : 'my-record.zip');
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    return staged.body;
  };
  const toAwards = async (as: string, id: string) => {
    const res = await post(as, `/api/records/activities/${id}/move`, { to: 'awards' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as string;
  };
  const found = (r: { outcome: string; duplicateOf?: { table: string; id: string } | null }) => [r.outcome, r.duplicateOf?.table, r.duplicateOf?.id];

  // While it is here as an activity it does not come in, so it is not offered as an award either: that would be a second copy.
  const [plain] = (await review(token)).rows;
  assert.deepEqual([plain.outcome, plain.suggestion], ['present', null]);

  // Written here, exported, then moved to Awards: the file's row, or a sheet's row with its id, is the award already here.
  const award = await toAwards(token, entry.id);
  const [row] = (await review(token)).rows;
  assert.deepEqual(found(row), ['present', 'awards', award], JSON.stringify(row));
  assert.equal(row.reason, 'Already in Vantage, under Awards. This row does not change it.');
  const sheet = await upload(token, `Vantage ID,Title,Date\n${entry.id},${title},2026-06-02\n`, 'activities.csv', 'text/csv');
  assert.deepEqual(found(sheet.body.rows[0]), ['present', 'awards', award], JSON.stringify(sheet.body.rows[0]));

  // Imported into an account that never held it, then moved: the export again finds it, its file goes on it where it is
  // now, and its page still says where it came from.
  const { token: elsewhere, id: otherId } = await app.register('movedthere');
  const first = await review(elsewhere);
  assert.equal((await commit(elsewhere, first.id, expected(first))).status, 200);
  const moved = await toAwards(elsewhere, rows(otherId, 'activities')[0].id);
  const again = await review(elsewhere, zip);
  assert.deepEqual(found(again.rows[0]), ['duplicate', 'awards', moved], JSON.stringify(again.rows[0]));
  assert.match(again.rows[0].reason, /^Imported before, on .*\. It is under Awards now\.$/);
  assert.equal((await commit(elsewhere, again.id, expected(again))).body.results.attachments, 1);
  assert.deepEqual((await get(elsewhere, `/api/records/awards/${moved}/attachments`)).body.attachments.map((f: { original_name: string }) => f.original_name), ['citation.pdf']);
  assert.deepEqual([rows(otherId, 'activities').length, rows(otherId, 'awards').length], [0, 1], 'one record of it');
  assert.equal((await get(elsewhere, `/api/records/awards/${moved}`)).body.imported?.filename, 'my-record.json');

  // Read as an award the first time, the same file finds that award the next time.
  const { token: third, id: thirdId } = await app.register('readasaward');
  const asked = await review(third);
  const chosen = await put(third, `/api/me/imports/${asked.id}`, { rows: { [asked.rows[0].ref]: { as: 'awards' } } });
  assert.equal((await commit(third, asked.id, { rows: { [asked.rows[0].ref]: { as: 'awards' } }, ...expected(chosen.body) })).status, 200);
  const [kept] = rows(thirdId, 'awards');
  assert.deepEqual(found((await review(third)).rows[0]), ['duplicate', 'awards', kept.id]);

  // Deleted since, it is still not brought in again: the review offers it back from where it is.
  assert.equal((await app.call('DELETE', `/api/records/awards/${award}`, { token })).status, 200);
  const [binned] = (await review(token)).rows;
  assert.deepEqual([...found(binned), binned.deleted], ['present', 'awards', award, true], JSON.stringify(binned));
});

test('a row that is already an activity here is offered as nothing else, and a project that came in as a task holds nothing up', async () => {
  const marineIn = await app.register('sheettwice');
  await enroll(app, op.token, 'G8', marineIn.id);
  const token = await login('sheettwice');
  const title = 'Received the Navy Achievement Medal at formation';
  const review = async (data: string, name: string, type = 'text/csv') => {
    const staged = await upload(token, data, name, type);
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    return staged.body;
  };

  // The same sheet twice, and the same row twice in one sheet: read as an award it would be a second record of one thing.
  const sheet = `Title,Date\n${title},2026-06-02\n${title},2026-06-02\n`;
  const first = await review(sheet, 'activities.csv');
  assert.deepEqual(first.rows.map((r: { outcome: string; suggestion: { to: string } | null }) => [r.outcome, r.suggestion?.to ?? null]), [['new', 'awards'], ['duplicate', null]]);
  assert.equal((await commit(token, first.id, expected(first))).status, 200);
  const again = await review(sheet, 'activities.csv');
  assert.deepEqual(again.rows.map((r: { outcome: string; suggestion: unknown }) => [r.outcome, r.suggestion]), [['duplicate', null], ['duplicate', null]]);

  // A row that corrects an activity by its Vantage ID corrects it: read as an award it would change nothing.
  const id = rows(marineIn.id, 'activities')[0].id as string;
  const fix = await review(`Vantage ID,Title,Date,Result\n${id},${title},2026-06-02,Presented by the G-8\n`, 'activities.csv');
  assert.deepEqual(fix.rows.map((r: { outcome: string; suggestion: unknown }) => [r.outcome, r.suggestion]), [['update', null]]);
  // Nor is one with a cell that cannot be read: it still names the activity, and is that activity once the cell is right.
  const unread = await review(`Vantage ID,Title,Date,Result\n${id},${title},13/45/2026,Presented by the G-8\n`, 'activities.csv');
  assert.deepEqual(unread.rows.map((r: { outcome: string; suggestion: unknown }) => [r.outcome, r.suggestion]), [['problem', null]]);
  // Nor is one an earlier import brought in under an ID that is not this account's: it is that activity too.
  const foreign = (date: string) => `Vantage ID,Title,Date\nfrom-another-account,${title} again,${date}\n`;
  const brought = await review(foreign('2026-06-04'), 'activities.csv');
  assert.equal((await commit(token, brought.id, expected(brought))).status, 200);
  const damaged = await review(foreign('13/45/2026'), 'activities.csv');
  assert.deepEqual(damaged.rows.map((r: { outcome: string; suggestion: unknown }) => [r.outcome, r.suggestion]), [['problem', null]]);

  // A project the person brought in as a task, or has deleted since, is no project here, so what a later export files
  // under it comes in without one instead of being refused.
  const author = await app.register('projectowner');
  const project = (await post(author.token, '/api/records/projects', { name: 'Close out FY25' })).body;
  const exported = async () => JSON.stringify((await get(author.token, '/api/me/export?format=json&sections=projects,activities')).body);
  const before = await exported();
  assert.equal((await post(author.token, '/api/records/activities', { title: 'Reconciled 14 ULOs', date: '2026-06-03', project_id: project.id })).status, 201);
  const after = await exported();
  for (const [name, as] of [['projecttask', 'tasks'], ['projectgone', 'projects']] as const) {
    const reader = await app.register(name);
    const asked = (await upload(reader.token, before, 'my-record.json')).body;
    const chosen = { rows: { [asked.rows[0].ref]: { as } } };
    const planned = await put(reader.token, `/api/me/imports/${asked.id}`, chosen);
    assert.equal((await commit(reader.token, asked.id, { ...chosen, ...expected(planned.body) })).status, 200);
    if (as === 'projects') assert.equal((await app.call('DELETE', `/api/records/projects/${rows(reader.id, 'projects')[0].id}`, { token: reader.token })).status, 200);
    const later = (await upload(reader.token, after, 'my-record.json')).body;
    const entry = later.rows.find((r: { from: string }) => r.from === 'activities');
    assert.deepEqual([entry.outcome, entry.reason], ['new', null], `${name}: ${JSON.stringify(later.rows)}`);
  }
  // Nor does the project's own author find it, once it is deleted here: it is the one the file means, and it is gone.
  assert.equal((await app.call('DELETE', `/api/records/projects/${project.id}`, { token: author.token })).status, 200);
  const file = JSON.parse(after) as { records: { activities: Array<Record<string, unknown>> } };
  file.records.activities = file.records.activities.map((a) => ({ ...a, id: 'from-another-account', title: 'Reconciled 3 ULOs' }));
  const own = (await upload(author.token, JSON.stringify(file), 'my-record.json')).body;
  const entry = own.rows.find((r: { from: string }) => r.from === 'activities');
  assert.deepEqual([entry.outcome, entry.reason], ['new', null], JSON.stringify(own.rows));
});

test('undoing an import closes the open requests on what it takes away, as a delete does, and a restore opens them again', async () => {
  const staged = await upload(marine.token, 'Title,Date,Visibility,Unit ID\nWalked the ULO listing with the comptroller,2026-07-09,unit,G8\n', 'shared log.csv', 'text/csv');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
  assert.equal((await commit(marine.token, staged.body.id, expected(staged.body))).status, 200);
  const entry = rows(marine.id, 'activities').find((a) => a.title === 'Walked the ULO listing with the comptroller')!;
  assert.deepEqual([entry.visibility, entry.unit_id], ['unit', 'G8'], 'shared with the unit, as its file says');
  const asked = await post(marine.token, `/api/records/activities/${entry.id}/requests`, { kind: 'clarification_request', addressee_id: op.id, body: 'Is this the listing from June?' });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  const request = () => (app.ctx.db.prepare('SELECT state FROM comments WHERE id = ?').get(asked.body.id) as { state: string }).state;
  const told = () => app.ctx.db.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?').get(op.id, `request:${asked.body.id}`);
  assert.equal(request(), 'open');
  assert.ok(told(), 'the person asked is told');

  assert.equal((await post(marine.token, `/api/me/imports/${staged.body.id}/undo`)).body.results.undone.removed, 1);
  assert.equal(request(), 'closed', 'nobody can answer on a record in the bin');
  assert.equal(told(), undefined, 'and its unread notice is taken back');

  assert.equal((await post(marine.token, `/api/records/activities/${entry.id}/restore`)).status, 200);
  assert.equal(request(), 'open');
  assert.ok(told());
});

test('what a person chose and typed on the review goes with an import cancelled, replaced or left waiting', async () => {
  const plan = (id: string) => (app.ctx.db.prepare('SELECT plan FROM record_imports WHERE id = ?').get(id) as { plan: string }).plan;
  const waiting = async (name: string) => {
    const staged = await upload(other.token, 'Title,Date\nCounted the vault,07/99/2026\n', name, 'text/csv');
    assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
    const ref = staged.body.rows[0].ref as string;
    assert.equal((await put(other.token, `/api/me/imports/${staged.body.id}`, { rows: { [ref]: { fix: { title: 'Counted the vault with the relief', date: '2026-07-09' } } } })).status, 200);
    assert.match(plan(staged.body.id), /with the relief/);
    return staged.body.id as string;
  };
  const cancelled = await waiting('cancelled.csv');
  assert.equal((await app.call('DELETE', `/api/me/imports/${cancelled}`, { token: other.token })).status, 200);
  assert.equal(plan(cancelled), '{}', 'cancelled');
  const replaced = await waiting('replaced.csv');
  const left = await waiting('left.csv');
  assert.equal(status(replaced), 'cancelled');
  assert.equal(plan(replaced), '{}', 'replaced by a new upload');
  app.ctx.db.prepare("UPDATE record_imports SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(left);
  assert.equal(pruneStagedImports(app.ctx), 1);
  assert.equal(plan(left), '{}', 'left past its time');

  // One cancelled or lapsed before this was so still held them, and so did the name of a file purged since: the prune lets both go.
  const typed = JSON.stringify({ rows: { a: { fix: { title: 'Counted the vault with the relief' } } } });
  const open = await waiting('open.csv');
  const finished = app.ctx.db.prepare("SELECT id, plan FROM record_imports WHERE status = 'imported' AND user_id = ? LIMIT 1").get(other.id) as { id: string; plan: string };
  for (const id of [cancelled, left, finished.id]) app.ctx.db.prepare('UPDATE record_imports SET plan = ? WHERE id = ?').run(typed, id);
  const origin = app.ctx.db.prepare("INSERT INTO record_import_origins (id, import_id, user_id, record_table, record_id, action, source_ref, created_at) VALUES (?, ?, ?, ?, ?, 'attached', 'relief-roster.pdf', '2026-01-01T00:00:00.000Z')");
  const kept = (app.ctx.db.prepare('SELECT id FROM attachments LIMIT 1').get() as { id: string }).id;
  for (const [id, table, record] of [['ref-gone', 'attachments', 'purged'], ['ref-kept', 'attachments', kept], ['ref-record', 'activities', 'purged']]) origin.run(id, finished.id, other.id, table, record);
  assert.equal(pruneStagedImports(app.ctx), 0, 'none of them was waiting');
  assert.deepEqual([cancelled, left].map(plan), ['{}', '{}']);
  assert.deepEqual([plan(finished.id), /with the relief/.test(plan(open)), status(open)], [typed, true, 'staged'], 'a finished one and an open one keep theirs');
  const refs = app.ctx.db.prepare("SELECT id, source_ref FROM record_import_origins WHERE id LIKE 'ref-%' ORDER BY id").all() as Array<{ id: string; source_ref: string | null }>;
  assert.deepEqual(refs.map((r) => [r.id, r.source_ref]), [['ref-gone', null], ['ref-kept', 'relief-roster.pdf'], ['ref-record', 'relief-roster.pdf']]);
  app.ctx.db.prepare("DELETE FROM record_import_origins WHERE id LIKE 'ref-%'").run();
  app.ctx.db.prepare('UPDATE record_imports SET plan = ? WHERE id = ?').run(finished.plan, finished.id);
  assert.equal((await app.call('DELETE', `/api/me/imports/${open}`, { token: other.token })).status, 200);
});

test('a profile edited after the review stops the import, the feed’s fields stay on undo, a counselor’s spreadsheets hold only their own records, and a file named with two dots restores', async () => {
  const me = await app.register('navarro');
  await enroll(app, op.token, 'G8', me.id);
  me.token = await login('navarro');
  const mos = () => (app.ctx.db.prepare('SELECT mos FROM users WHERE id = ?').get(me.id) as { mos: string | null }).mos;
  const file = (value: string) => JSON.stringify({ format: 'vantage-personal/1', profile: { username: 'navarro', mos: value }, records: {} });

  // Replace: the MOS is edited after the review; the commit writes nothing over it.
  assert.equal((await put(me.token, '/api/me/profile', { mos: '0111' })).status, 200);
  const staged = await upload(me.token, file('3451'), 'profile.json', 'application/json');
  const replacing = await put(me.token, `/api/me/imports/${staged.body.id}`, { profile: 'replace' });
  assert.equal(replacing.body.profile.changes.find((c: { field: string }) => c.field === 'mos')?.action, 'replace', JSON.stringify(replacing.body.profile));
  assert.equal((await put(me.token, '/api/me/profile', { mos: '9999' })).status, 200);
  const refused = await commit(me.token, staged.body.id, { profile: 'replace', ...expected(replacing.body) });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'import_changed');
  assert.equal(mos(), '9999');

  // Reviewed again, it goes in; then the personnel feed takes the MOS, and the undo leaves it to the feed.
  const again = await put(me.token, `/api/me/imports/${staged.body.id}`, { profile: 'replace' });
  assert.equal((await commit(me.token, staged.body.id, { profile: 'replace', ...expected(again.body) })).status, 200);
  assert.equal(mos(), '3451');
  // The finished import still holds the MOS the file gave and the one it replaced, and the data inventory says so.
  const held = JSON.parse((app.ctx.db.prepare('SELECT review FROM record_imports WHERE id = ?').get(staged.body.id) as { review: string }).review);
  assert.deepEqual(held.profile.changes.map((c: { field: string; current: string; incoming: string }) => [c.field, c.current, c.incoming]), [['mos', '9999', '3451']]);
  assert.match(DECLARATIONS.record_imports.access, /The import keeps .*the profile fields the file held, each with what the profile said then\./);
  const org = (app.ctx.db.prepare("SELECT org_id FROM units WHERE id = 'G8'").get() as { org_id: string }).org_id;
  const at = new Date().toISOString();
  app.ctx.db.prepare("UPDATE users SET identity_source = 'roster', edipi = '1234509876' WHERE id = ?").run(me.id);
  app.ctx.db.prepare(`INSERT INTO personnel_roster (org_id, edipi, last_name, first_name, mos, status, source, row_hash, synced_at, created_at, updated_at)
    VALUES (?, '1234509876', 'Navarro', 'Ana', '3451', 'active', 'test', 'h', ?, ?, ?)`).run(org, at, at, at);
  const undone = await post(me.token, `/api/me/imports/${staged.body.id}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body).slice(0, 300));
  assert.deepEqual(undone.body.results.undone, { removed: 0, restored: 0, kept: 1 });
  assert.equal(mos(), '3451', 'the feed keeps it');

  // A leader's counseling of another Marine is in their JSON, and never in their spreadsheets, where it would come back as theirs.
  const counseled = await post(op.token, '/api/records/counselings', { user_id: me.id, date: '2026-09-09', type: 'quarterly', summary: 'Quarterly counseling for Navarro.' });
  assert.equal(counseled.status, 201, JSON.stringify(counseled.body));
  const json = await get(op.token, '/api/me/export?format=json&sections=counselings');
  assert.ok(json.body.records.counselings.some((c: { summary: string }) => c.summary === 'Quarterly counseling for Navarro.'));
  const csv = await get(op.token, '/api/me/export?format=csv&sections=counselings');
  assert.equal(csv.status, 200);
  assert.doesNotMatch(csv.text, /Quarterly counseling for Navarro/);
  const book = await app.call('GET', '/api/me/export?format=xlsx&sections=counselings', { token: op.token, binary: true });
  const sheets = readWorkbook(book.buffer!, {}).sheets;
  assert.doesNotMatch(JSON.stringify(sheets.find((s) => s.name === 'Counselings')?.rows ?? []), /Quarterly counseling for Navarro/);
  assert.match(JSON.stringify(sheets.find((s) => s.name === 'About')?.rows ?? []), /other Marines/);

  // A file named "proof..pdf" goes out in a ZIP and the ZIP comes back in whole.
  const entry = (await post(me.token, '/api/records/activities', { title: 'Inspection prep', date: '2026-09-10' })).body;
  assert.equal((await app.call('POST', `/api/records/activities/${entry.id}/attachments`, { token: me.token, raw: Buffer.from('%PDF-1.4\n% proof\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'proof..pdf' } })).status, 201);
  const zip = await app.call('GET', '/api/me/export?format=zip&sections=activities,attachments', { token: me.token, binary: true });
  const restored = await upload(other.token, zip.buffer!, 'navarro.zip', 'application/zip');
  assert.equal(restored.status, 201, JSON.stringify(restored.body).slice(0, 300));
  assert.equal(restored.body.attachments.included, 1, JSON.stringify(restored.body.attachments));
  await app.call('DELETE', `/api/me/imports/${restored.body.id}`, { token: other.token });
});

test('a unit configuration carries its duty scoring versions, with their dates and withdrawals, into a Unit Instance that has none', async () => {
  assert.equal((await post(op.token, '/api/orgs/G8/duty-types/standard')).status, 200);
  const types = (await get(op.token, '/api/orgs/G8/configuration')).body.dutyTypes as Array<{ id: string; code: string; active: number | boolean }>;
  const [first, second] = types.filter((d) => d.active);
  assert.ok(first && second, JSON.stringify(types).slice(0, 200));
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const v1 = await post(op.token, '/api/orgs/G8/duty-scoring', { effective_from: day(2), note: 'First policy', rules: [{ duty_type_id: first.id, method: 'fixed', points: 2 }], multipliers: [], combine: 'highest' });
  assert.equal(v1.status, 201, JSON.stringify(v1.body));
  const v2 = await post(op.token, '/api/orgs/G8/duty-scoring', { effective_from: day(9), note: 'Longer duty counts more', rules: [{ duty_type_id: first.id, method: 'fixed', points: 3 }, { duty_type_id: second.id, method: 'bands', bands: [{ from_hours: 0, points: 1 }, { from_hours: 8, points: 2 }] }], multipliers: [], combine: 'highest' });
  assert.equal(v2.status, 201, JSON.stringify(v2.body));
  assert.equal((await post(op.token, `/api/orgs/G8/duty-scoring/${v2.body.id}/withdraw`)).status, 200);

  const file = (await get(op.token, '/api/orgs/G8/configuration/export')).body;
  assert.deepEqual(file.scoringPolicies.map((p: { version: number; withdrawn_at: string | null }) => [p.version, Boolean(p.withdrawn_at)]), [[1, false], [2, true]]);
  assert.equal(file.scoringPolicies[1].rules[1].duty_code, second.code);

  const plan = await post(g1lead.token, '/api/orgs/G1/configuration/import', file);
  assert.equal(plan.status, 200, JSON.stringify(plan.body).slice(0, 300));
  assert.deepEqual(plan.body.lines.filter((l: { kind: string }) => l.kind === 'scoring_policy').map((l: { outcome: string }) => l.outcome), ['add', 'add']);
  assert.equal((await post(g1lead.token, '/api/orgs/G1/configuration/import?apply=1', file)).status, 200);
  const versions = (await get(g1lead.token, '/api/orgs/G1/configuration')).body.scoring.policies as Array<Record<string, any>>;
  assert.deepEqual(versions.map((p) => [p.version, p.effective_from, Boolean(p.withdrawn_at), p.note]).sort(), [[1, day(2), false, 'First policy'], [2, day(9), true, 'Longer duty counts more']]);
  const g1types = new Map((app.ctx.db.prepare("SELECT id, code FROM duty_types WHERE org_id = 'G1'").all() as Array<{ id: string; code: string }>).map((d) => [d.id, d.code]));
  const loaded = versions.find((p) => p.version === 2)!;
  assert.deepEqual(loaded.rules.map((x: { duty_type_id: string }) => g1types.get(x.duty_type_id)), [first.code, second.code], 'rules name G1’s own duty types, never G8’s');
  // Loaded once: an instance with its own history keeps it.
  const again = await post(g1lead.token, '/api/orgs/G1/configuration/import', file);
  assert.ok(again.body.lines.filter((l: { kind: string }) => l.kind === 'scoring_policy').every((l: { outcome: string; reason: string }) => l.outcome === 'skip' && /own scoring versions/.test(l.reason)));
});

test('a workbook or CSV round trip keeps who wrote a record and what is financial work, reads only the sheets that hold records, and names people, never ids', async () => {
  // register: spreadsheet-drops-author, fm-work-lost-in-spreadsheet, personnel-sheet-misrouted, personnel-history-raw-ids.
  const from = await app.register('sheetfrom', { rank_id: 'Cpl', first_name: 'Ana', last_name: 'Ibarra' });
  await enroll(app, op.token, 'G8', from.id);
  from.token = await login('sheetfrom');
  const to = await app.register('sheetto', { rank_id: 'Cpl', first_name: 'Lee', last_name: 'Jensen' });
  await enroll(app, op.token, 'G8', to.id);
  to.token = await login('sheetto');
  const leader = app.ctx.db.prepare('SELECT u.first_name, u.last_name, r.abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id = ?').get(op.id) as { first_name: string; last_name: string; abbr: string | null };
  const leaderLabel = `${leader.abbr ? `${leader.abbr} ` : ''}${leader.last_name}, ${leader.first_name}`;

  // A leader writes a counseling and recommends an award; the Marine has work drawn from a financial case, and a supervisor.
  assert.equal((await post(op.token, '/api/records/counselings', { user_id: from.id, summary: 'Initial: sets the standard for the section', type: 'initial', date: '2026-08-03' })).status, 201);
  assert.equal((await post(op.token, '/api/records/awards', { name: 'Certificate of Commendation', type: 'certificate', status: 'recommended', user_id: from.id, date: '2026-08-10' })).status, 201);
  const drawn = (await post(from.token, '/api/records/activities', { title: 'Cleared 12 UMTs', date: '2026-08-18', quantity: 12, unit_label: 'UMTs', dollar_amount: 5400.25, dollar_type: 'reconciled', visibility: 'unit', unit_id: 'G8' })).body;
  assert.ok(drawn.id, JSON.stringify(drawn));
  app.ctx.db.prepare("UPDATE activities SET fingerprint = 'work:case-77:close' WHERE id = ?").run(drawn.id);
  assert.equal((await post(from.token, '/api/records/activities', { title: 'Taught the fiscal class', date: '2026-08-19', visibility: 'unit', unit_id: 'G8' })).status, 201);
  assert.equal((await put(op.token, `/api/org/units/G8/members/${from.id}`, { supervisor_id: op.id })).status, 200);

  // Names, never ids: the supervisor in personnel history is a person's rank and name in every form of the export.
  const everything = await get(from.token, '/api/me/export?format=json');
  assert.equal(everything.status, 200);
  const moved = (everything.body.personnel.history as Array<Record<string, any>>).find((e) => e.field === 'supervisor')!;
  assert.ok(moved, 'the supervisor change is in the history');
  assert.equal(moved.to_value, leaderLabel);
  assert.ok(!JSON.stringify(everything.body.personnel.history).includes(op.id), 'no internal id of another person');

  const book = await app.call('GET', '/api/me/export?format=xlsx', { token: from.token, binary: true });
  assert.equal(book.status, 200);
  const staged = await upload(to.token, book.buffer!, 'vantage-sheetfrom.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 400));
  const sheet = (name: string) => staged.body.sheets.find((x: { name: string }) => x.name === name) as { table: string; routedBy: string } | undefined;
  const rowOf = (title: string) => staged.body.rows.find((r: { title: string }) => r.title === title) as { outcome: string; reason: string | null; author: string | null; as: string } | undefined;

  // Only sheets that hold records are read as records. Personnel history is the unit's to keep and is not imported:
  // it was being read as Career plan rows, each one a problem.
  assert.equal(sheet('Personnel history')?.table, 'skip', JSON.stringify(staged.body.sheets.map((x: { name: string; table: string }) => [x.name, x.table])));
  assert.equal(sheet('About')?.table ?? 'skip', 'skip');
  assert.equal(staged.body.counts.problem, 0, JSON.stringify(staged.body.rows.filter((r: { outcome: string }) => r.outcome === 'problem')).slice(0, 600));
  assert.ok((staged.body.notImported as Array<{ label: string }>).some((n) => n.label === 'Personnel history'), JSON.stringify(staged.body.notImported));

  // Who wrote it. The workbook says so in Recorded By, and the review reads it back as a Vantage file's author is read.
  assert.equal(rowOf('Initial: sets the standard for the section')?.author, leaderLabel);
  assert.match(String(rowOf('Initial: sets the standard for the section')?.reason), new RegExp(`Written by ${leaderLabel}; it comes in as your own copy`));
  assert.equal(rowOf('Certificate of Commendation')?.author, leaderLabel);

  const done = await commit(to.token, staged.body.id, expected(staged.body));
  assert.equal(done.status, 200, JSON.stringify(done.body).slice(0, 400));
  const counseling = rows(to.id, 'counselings').find((c) => c.summary === 'Initial: sets the standard for the section')!;
  assert.equal(counseling.counselor_name, leaderLabel, 'the counseling still says who gave it');
  const award = rows(to.id, 'awards').find((a) => a.name === 'Certificate of Commendation')!;
  assert.equal(award.recommending_official, leaderLabel, 'the recommendation still says who made it');
  const origins = app.ctx.db.prepare("SELECT record_table, author FROM record_import_origins WHERE import_id = ? AND author IS NOT NULL ORDER BY record_table").all(staged.body.id) as Array<{ record_table: string; author: string }>;
  assert.deepEqual(origins, [{ record_table: 'awards', author: leaderLabel }, { record_table: 'counselings', author: leaderLabel }]);

  // What is financial work. The entry drawn from a case comes back as financial work, and the other as an ordinary activity.
  const acts = Object.fromEntries(rows(to.id, 'activities').map((a) => [a.title, String(a.fingerprint)]));
  assert.match(acts['Cleared 12 UMTs'], /^work:import:/, 'still financial management work');
  assert.doesNotMatch(acts['Taught the fiscal class'], /^work:/);
  const fm = await get(to.token, '/api/me/export?format=csv&sections=fm_work');
  assert.equal(fm.status, 200);
  assert.ok(String(fm.text).includes('Cleared 12 UMTs') && !String(fm.text).includes('Taught the fiscal class'), 'and its own category holds it again');

  // The category's own CSV says the same, for a third account that never saw the workbook.
  const third = await app.register('sheetthird', { rank_id: 'Cpl', first_name: 'Sam', last_name: 'Novak' });
  await enroll(app, op.token, 'G8', third.id);
  third.token = await login('sheetthird');
  const fmFrom = await get(from.token, '/api/me/export?format=csv&sections=fm_work');
  const stagedCsv = await upload(third.token, String(fmFrom.text), 'vantage-sheetfrom-fm-work-2026-12-09.csv', 'text/csv');
  assert.equal(stagedCsv.status, 201, JSON.stringify(stagedCsv.body).slice(0, 400));
  assert.equal((await commit(third.token, stagedCsv.body.id, expected(stagedCsv.body))).status, 200);
  assert.match(String(rows(third.id, 'activities').find((a) => a.title === 'Cleared 12 UMTs')!.fingerprint), /^work:import:/);
  const counselCsv = await get(from.token, '/api/me/export?format=csv&sections=counselings');
  const stagedCounsel = await upload(third.token, String(counselCsv.text), 'vantage-sheetfrom-counselings-2026-12-09.csv', 'text/csv');
  assert.equal(stagedCounsel.body.rows[0].author, leaderLabel, JSON.stringify(stagedCounsel.body.rows[0]));
});


test('a personal export that arrived damaged is called what it is, with what to do about it, and a damaged workbook still reads as one', async () => {
  const zip = await app.call('GET', '/api/me/export?format=zip', { token: marine.token, binary: true });
  assert.equal(zip.status, 200);
  const whole = zip.buffer!;
  const part = listZip(whole)[0];
  assert.ok(part, 'the export holds files');
  // A download cut short, and one with a byte changed on the way. Both were refused in a workbook's words: "This is
  // not a readable workbook", "Save it again from Excel and upload that."
  const short = await upload(marine.token, whole.subarray(0, whole.length - 200), 'vantage-mercer.zip', 'application/zip');
  assert.equal(short.status, 400);
  assert.equal(short.body.error, 'This is not a readable ZIP. The archive has no directory. Get the file again and upload that.');
  const changed = Buffer.from(whole);
  changed[30 + Buffer.byteLength(part) + 4] ^= 0xff;
  const damaged = await upload(marine.token, changed, 'vantage-mercer.zip', 'application/zip');
  assert.equal(damaged.status, 400);
  assert.match(damaged.body.error, /^This ZIP (is damaged|could not be read)\. /);
  assert.match(damaged.body.error, / Get the file again and upload that\.$/);
  assert.doesNotMatch(damaged.body.error, /workbook|Excel/i);

  // A workbook keeps its own words, read as one or chosen here.
  assert.throws(() => readZip(whole.subarray(0, whole.length - 200)), /^ZipError: This is not a readable workbook\. The archive has no directory\.$/);
  assert.throws(() => readZip(changed), /workbook/);
  const book = Buffer.from(writeWorkbook([{ name: 'Awards', rows: [['Award', 'Date'], ['Navy and Marine Corps Achievement Medal', '2026-11-03']] }]));
  const sheet = listZip(book).find((name) => name.startsWith('xl/worksheets/'))!;
  const at = book.indexOf(Buffer.from(sheet)) + Buffer.byteLength(sheet) + 6;
  book[at] ^= 0xff;
  const badBook = await upload(marine.token, book, 'awards.xlsx');
  assert.equal(badBook.status, 400);
  assert.match(badBook.body.error, /^This workbook (is damaged|could not be read)\. /, badBook.body.error);
  assert.doesNotMatch(badBook.body.error, /ZIP/);
});

test('a workbook cut short is still called a workbook where its owner imports it, and is told to get the file again', async () => {
  const whole = Buffer.from(writeWorkbook([{ name: 'Awards', rows: [['Award', 'Date'], ['Navy and Marine Corps Achievement Medal', '2026-11-03']] }]));
  // A download that stopped short has lost the end of the archive, where its directory is found. Nothing in the file
  // says "workbook" any more, so the name it was chosen under does.
  for (const lost of [60, 21, Math.floor(whole.length / 2), 2, 1]) {
    const short = whole.subarray(0, whole.length - lost);
    for (const name of ['awards.xlsx', 'AWARDS.XLSM']) {
      const cut = await upload(marine.token, short, name);
      assert.equal(cut.status, 400, `${name}, ${lost} bytes short`);
      assert.equal(cut.body.error, 'This is not a readable workbook. The archive has no directory. Get the file again and upload that.', `${name}, ${lost} bytes short`);
    }
    // Under a name that says nothing it is a ZIP, as a personal export cut short is.
    const unnamed = await upload(marine.token, short, 'awards');
    assert.equal(unnamed.body.error, 'This is not a readable ZIP. The archive has no directory. Get the file again and upload that.', `no ending, ${lost} bytes short`);
  }
  // A workbook whose directory is no longer where the file says it is lists nothing either.
  const adrift = Buffer.from(whole);
  adrift.writeUInt32LE(4, adrift.length - 6);
  assert.deepEqual(listZip(adrift), []);
  const lostDirectory = await upload(marine.token, adrift, 'awards.xlsx');
  assert.equal(lostDirectory.status, 400);
  assert.equal(lostDirectory.body.error, 'This workbook is damaged. Its directory does not line up. Get the file again and upload that.');

  // A personal export under a workbook's name still lists what it holds, so it stays a ZIP; and the workbook whole comes in.
  const zip = await app.call('GET', '/api/me/export?format=zip', { token: marine.token, binary: true });
  const changed = Buffer.from(zip.buffer!);
  changed[30 + Buffer.byteLength(listZip(changed)[0]) + 4] ^= 0xff;
  const renamed = await upload(marine.token, changed, 'vantage-mercer.xlsx');
  assert.equal(renamed.status, 400);
  assert.match(renamed.body.error, /^This ZIP (is damaged|could not be read)\. .* Get the file again and upload that\.$/, renamed.body.error);
  const staged = await upload(marine.token, whole, 'awards.xlsx');
  assert.equal(staged.status, 201, JSON.stringify(staged.body).slice(0, 300));
  assert.equal(staged.body.source, 'xlsx');
});
