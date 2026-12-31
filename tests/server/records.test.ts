import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, PASSWORD, type TestApp } from './helpers.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let rivera: { token: string; id: string };
let nguyen: { token: string; id: string };
let outsider: { token: string; id: string };
before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  rivera = await app.register('rivera');
  nguyen = await app.register('nguyen', { rank_id: 'Sgt' });
  outsider = await app.register('outsider');
  await enroll(app, op.token, 'G8', rivera.id);
  await enroll(app, op.token, 'G8', nguyen.id, 'snco');
  // Enrollment revokes sessions so the new authority is picked up.
  rivera.token = (await app.login('rivera')).body.token;
  nguyen.token = (await app.login('nguyen')).body.token;
});
after(async () => { await app.close(); });

test('a blank progress or current value saves as 0, not a server error', async () => {
  for (const v of ['', '  ', '$']) {
    const project = await app.call('POST', '/api/records/projects', { token: rivera.token, body: { name: `Blank ${JSON.stringify(v)}`, progress: v } });
    assert.equal(project.status, 201, JSON.stringify(project.body));
    assert.equal(project.body.progress, 0);
    const goal = await app.call('POST', '/api/records/goals', { token: rivera.token, body: { title: `Blank ${JSON.stringify(v)}`, current_value: v } });
    assert.equal(goal.status, 201, JSON.stringify(goal.body));
    assert.equal(goal.body.current_value, 0);
    const put = await app.call('PUT', `/api/records/goals/${goal.body.id}`, { token: rivera.token, body: { current_value: v, version: goal.body.version } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal(put.body.current_value, 0);
    const moved = await app.call('PUT', `/api/records/projects/${project.body.id}`, { token: rivera.token, body: { progress: v, version: project.body.version } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.progress, 0);
  }
});

test('validation rejects bad records with field errors', async () => {
  const res = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: '', date: '2026-13-01', quantity: -1 } });
  assert.equal(res.status, 400);
  assert.ok(res.body.fieldErrors.title && res.body.fieldErrors.date && res.body.fieldErrors.quantity);
  assert.equal((await app.call('POST', '/api/records/nonsense', { token: rivera.token, body: {} })).status, 404);
});

test('private records stay owner-only; unit records reach authorized readers', async () => {
  const priv = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Private thing', date: '2026-09-01', visibility: 'private' } });
  const shared = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Shared thing', date: '2026-09-01', visibility: 'unit', quantity: 3, unit_label: 'reports', result: 'on time' } });
  assert.equal(priv.status, 201); assert.equal(shared.status, 201);
  assert.equal(priv.body.unit_id, 'G8');
  const asLeader = await app.call('GET', '/api/records/activities', { token: nguyen.token });
  const titles = asLeader.body.map((r: any) => r.title);
  assert.ok(titles.includes('Shared thing'));
  assert.ok(!titles.includes('Private thing'));
  assert.equal((await app.call('GET', `/api/records/activities/${priv.body.id}`, { token: nguyen.token })).status, 403);
  assert.equal((await app.call('GET', `/api/records/activities/${shared.body.id}`, { token: nguyen.token })).status, 200);
  const asOutsider = await app.call('GET', '/api/records/activities', { token: outsider.token });
  assert.equal(asOutsider.body.length, 0);
  assert.equal((await app.call('GET', `/api/records/activities/${shared.body.id}`, { token: outsider.token })).status, 403);
  // Operators do not get a magic view into private records.
  const asOp = await app.call('GET', '/api/records/activities', { token: op.token });
  assert.ok(!asOp.body.some((r: any) => r.title === 'Private thing'));
  const audit = app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'view_record' AND actor_id = ? AND subject_id = ?`).get(nguyen.id, rivera.id) as { n: number };
  assert.equal(audit.n, 1);
});

test('managers can correct shared content but not change scope or touch private rows', async () => {
  const shared = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Needs fix', date: '2026-09-02', visibility: 'unit' } });
  const fix = await app.call('PUT', `/api/records/activities/${shared.body.id}`, { token: nguyen.token, body: { result: 'corrected outcome', version: shared.body.version } });
  assert.equal(fix.status, 200);
  assert.equal(fix.body.result, 'corrected outcome');
  assert.equal(fix.body.version, 2);
  const scope = await app.call('PUT', `/api/records/activities/${shared.body.id}`, { token: nguyen.token, body: { visibility: 'private' } });
  assert.equal(scope.status, 403);
  assert.equal(scope.body.code, 'scope_owner_only');
  const stale = await app.call('PUT', `/api/records/activities/${shared.body.id}`, { token: rivera.token, body: { title: 'Stale edit', version: 1 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'stale');
  assert.equal(stale.body.current.version, 2);
  const priv = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Mine', visibility: 'private' } });
  assert.equal((await app.call('PUT', `/api/records/activities/${priv.body.id}`, { token: nguyen.token, body: { title: 'Hacked' } })).status, 403);
  assert.equal((await app.call('DELETE', `/api/records/activities/${priv.body.id}`, { token: nguyen.token })).status, 403);
  assert.equal((await app.call('PUT', `/api/records/activities/${shared.body.id}`, { token: outsider.token, body: { title: 'x' } })).status, 403);
});

test('members cannot share into a unit they do not belong to', async () => {
  const res = await app.call('POST', '/api/records/activities', { token: outsider.token, body: { title: 'Sneak', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(res.status, 403);
  const own = await app.call('POST', '/api/records/activities', { token: outsider.token, body: { title: 'Solo', visibility: 'private' } });
  assert.equal(own.status, 201);
  assert.equal(own.body.unit_id, null);
  assert.equal((await app.call('POST', '/api/records/activities', { token: outsider.token, body: { title: 'Nowhere', visibility: 'unit' } })).status, 400);
});

test('delete is soft and restorable by the author', async () => {
  const rec = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Temporary' } });
  assert.equal((await app.call('DELETE', `/api/records/activities/${rec.body.id}`, { token: rivera.token })).status, 200);
  assert.ok(!(await app.call('GET', '/api/records/activities', { token: rivera.token })).body.some((r: any) => r.id === rec.body.id));
  assert.equal((await app.call('POST', `/api/records/activities/${rec.body.id}/restore`, { token: nguyen.token })).status, 403);
  assert.equal((await app.call('POST', `/api/records/activities/${rec.body.id}/restore`, { token: rivera.token })).status, 200);
});

test('identical activity on the same day is rejected as a duplicate', async () => {
  const a = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Processed 12 MIPRs', date: '2026-08-15', quantity: 12 } });
  assert.equal(a.status, 201);
  const b = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'processed 12  MIPRs', date: '2026-08-15', quantity: 12 } });
  assert.equal(b.status, 409);
});

test('tasks and goals: assignment requires shared unit; assignee sees the task', async () => {
  const t = await app.call('POST', '/api/records/tasks', { token: nguyen.token, body: { title: 'Close ULOs', visibility: 'unit', assignee_id: rivera.id, due_date: '2026-09-30' } });
  assert.equal(t.status, 201);
  const mine = await app.call('GET', '/api/records/tasks', { token: rivera.token });
  const row = mine.body.find((r: any) => r.id === t.body.id);
  assert.ok(row);
  // The assignee cannot read the roster, so the row says who set it; their own name is left off.
  const setter = app.ctx.db.prepare('SELECT last_name FROM users WHERE id = ?').get(nguyen.id) as { last_name: string };
  assert.ok(String(row.owner_name).endsWith(setter.last_name), row.owner_name);
  assert.equal(row.assignee_name, undefined);
  const notes = app.ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = ?').get(rivera.id, 'assignment') as { n: number };
  assert.equal(notes.n, 1);
  const bad = await app.call('POST', '/api/records/tasks', { token: nguyen.token, body: { title: 'Nope', visibility: 'unit', assignee_id: outsider.id } });
  assert.equal(bad.status, 400);
  assert.equal((await app.call('POST', '/api/records/tasks', { token: rivera.token, body: { title: 'No permission', visibility: 'unit' } })).status, 403);
  const g = await app.call('POST', '/api/records/goals', { token: rivera.token, body: { title: 'Clear 100 ULOs', metric: 'activity_quantity', category: 'Fiscal & Financial', target_value: 100, period_end: '2026-12-31' } });
  assert.equal(g.status, 201);
  assert.equal(g.body.visibility, 'private');
});

test('a task or an activity sent again under the same name is the one already made, at its limit too', async () => {
  const send = (table: string, name: string, body: Record<string, unknown>) => app.call('POST', `/api/records/${table}`, { token: nguyen.token, headers: { 'idempotency-key': name }, body });
  const count = (table: string, title: string) => (app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE title = ?`).get(title) as { n: number }).n;
  const task = { title: 'Certify the travel vouchers', due_date: '2026-10-02', visibility: 'unit', assignee_id: rivera.id };
  const first = await send('tasks', 'lost-1', task);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal((await send('tasks', 'lost-1', { ...task, title: 'Certify the vouchers' })).body.code, 'idempotency_conflict');
  // Moved on by the Marine it was given to: the same request is answered with the task as it stands now.
  assert.equal((await app.call('PUT', `/api/records/tasks/${first.body.id}`, { token: rivera.token, body: { status: 'completed', version: first.body.version } })).status, 200);
  const limit = app.ctx.config.limits.maxRecordsPerUser;
  app.ctx.config.limits.maxRecordsPerUser = 0;
  const again = await send('tasks', 'lost-1', task);
  app.ctx.config.limits.maxRecordsPerUser = limit;
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.deepEqual([again.body.id, again.body.status], [first.body.id, 'completed']);
  assert.equal(count('tasks', task.title), 1);
  assert.notEqual((await send('tasks', 'lost-2', task)).body.id, first.body.id);
  // An activity is caught by its likeness under any other name, and is the same request under its own.
  const entry = { title: 'Certified the vouchers again', date: '2026-09-04', evidence_links: [{ url: 'https://example.mil/voucher', label: 'Voucher' }] };
  const logged = await send('activities', 'lost-3', entry);
  assert.equal((await send('activities', 'lost-3', entry)).body.id, logged.body.id);
  assert.equal((await send('activities', 'lost-4', entry)).body.code, 'duplicate');
  assert.equal(count('activities', entry.title), 1);
  // Whatever the server settles or stores in a form of its own is no difference: a filter, a course code, a character cut in half.
  const others: Array<[string, Record<string, unknown>]> = [
    ['goals', { title: 'Certify forty vouchers', metric: 'activity_quantity', target_value: '40', filters: { system: 'DTS' }, period_start: '2026-09-01', period_end: '2026-09-30' }],
    ['trainings', { title: ' Voucher course ', date: '2026-09-02', end_date: '2026-09-03', start_time: '800', end_time: '1600', hours: '12.5', course_code: ' marinenet-123 ' }],
    ['tasks', { title: 'Voucher list', notes: 'Cut off here \ud83d', assignee_id: rivera.id, visibility: 'private' }],
  ];
  for (const [table, body] of others) {
    const made = await send(table, 'lost-5', body);
    assert.equal(made.status, 201, `${table} ${JSON.stringify(made.body)}`);
    const repeated = await send(table, 'lost-5', body);
    assert.equal(repeated.status, 201, `${table} ${JSON.stringify(repeated.body)}`);
    assert.equal(repeated.body.id, made.body.id, table);
  }
});

test('projects and trainings and awards follow the same policy', async () => {
  assert.equal((await app.call('POST', '/api/records/projects', { token: rivera.token, body: { name: 'Audit prep', visibility: 'unit' } })).status, 403);
  const p = await app.call('POST', '/api/records/projects', { token: nguyen.token, body: { name: 'Audit prep', visibility: 'unit' } });
  assert.equal(p.status, 201);
  const tr = await app.call('POST', '/api/records/trainings', { token: rivera.token, body: { title: 'MarineNet Cyber', hours: 2, type: 'pme' } });
  assert.equal(tr.status, 201);
  const aw = await app.call('POST', '/api/records/awards', { token: rivera.token, body: { name: 'Navy and Marine Corps Achievement Medal', status: 'recommended', type: 'personal_award' } });
  assert.equal(aw.status, 201);
  assert.ok((await app.call('GET', '/api/records/projects', { token: nguyen.token })).body.some((r: any) => r.id === p.body.id));
  await app.call('DELETE', `/api/records/projects/${p.body.id}`, { token: rivera.token });
});

test('counselings: leaders with COUNSEL record for members; members acknowledge', async () => {
  const c = await app.call('POST', '/api/records/counselings', { token: nguyen.token, body: { user_id: rivera.id, type: 'monthly', date: '2026-09-01', summary: 'Solid month. Push outcomes on every entry.', follow_up_date: '2026-10-01', visibility: 'unit' } });
  assert.equal(c.status, 201);
  assert.equal(c.body.user_id, rivera.id);
  assert.equal(c.body.counselor_id, nguyen.id);
  const mine = await app.call('GET', '/api/records/counselings', { token: rivera.token });
  assert.equal(mine.body.find((r: any) => r.id === c.body.id).subject_name, undefined, 'the person counseled is not told their own name');
  const recorded = (await app.call('GET', '/api/records/counselings', { token: nguyen.token })).body.find((r: any) => r.id === c.body.id);
  assert.match(recorded.subject_name, /Rivera/, 'the counselor sees whom it was for');
  assert.equal((await app.call('GET', '/api/records/counselings', { token: outsider.token })).body.length, 0);
  assert.equal((await app.call('POST', `/api/records/counselings/${c.body.id}/acknowledge`, { token: nguyen.token, body: { version: c.body.version } })).status, 403);
  const ack = await app.call('POST', `/api/records/counselings/${c.body.id}/acknowledge`, { token: rivera.token, body: { version: c.body.version } });
  assert.equal(ack.status, 200);
  assert.ok(ack.body.acknowledged_at);
  const denied = await app.call('POST', '/api/records/counselings', { token: rivera.token, body: { user_id: nguyen.id, summary: 'Reverse counseling' } });
  assert.equal(denied.status, 403);
  const self = await app.call('POST', '/api/records/counselings', { token: rivera.token, body: { summary: 'Notes from my own counseling' } });
  assert.equal(self.status, 201);
  assert.equal(self.body.counselor_id, null);
});

test('CSV export round-trips through import with id-based updates', async () => {
  const csv = await fetch(`${app.base}/api/reports/csv?period=all`, { headers: { authorization: `Bearer ${rivera.token}` } });
  assert.equal(csv.status, 200);
  const text = await csv.text();
  const { parseCsvText, guessMapping, applyMapping } = await import('../../shared/csv.ts');
  const parsed = parseCsvText(text);
  const { records } = applyMapping(parsed.rows, guessMapping(parsed.columns));
  assert.ok(records.length >= 3);
  const target = records.find((r) => r.title === 'Shared thing')!;
  target.result = 'updated via csv';
  const res = await app.call('POST', '/api/records/activities/import', { token: rivera.token, body: { rows: [...records, { title: 'Brand new from CSV', date: '2026-07-04' }] } });
  assert.equal(res.status, 200);
  assert.equal(res.body.created, 1);
  assert.ok(res.body.updated >= 3);
  const after = await app.call('GET', '/api/records/activities', { token: rivera.token });
  assert.equal(after.body.find((r: any) => r.title === 'Shared thing').result, 'updated via csv');
  const dup = await app.call('POST', '/api/records/activities/import', { token: rivera.token, body: { rows: [{ title: 'Brand new from CSV', date: '2026-07-04' }] } });
  assert.equal(dup.body.duplicates, 1);
  const foreignId = await app.call('POST', '/api/records/activities/import', { token: outsider.token, body: { rows: [{ id: target.id, title: 'Steal', date: '2026-07-05' }] } });
  assert.equal(foreignId.status, 200);
  assert.equal(foreignId.body.created, 1);
  assert.equal(foreignId.body.updated, 0);
});

test('attachments validate content, enforce ownership, and download', async () => {
  const rec = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'With file', visibility: 'unit' } });
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(40, 1), Buffer.from('0000000049454e44ae426082', 'hex')]);
  const up = await app.call('POST', `/api/records/activities/${rec.body.id}/attachments`, { token: rivera.token, raw: png, headers: { 'content-type': 'image/png', 'x-vantage-filename': 'proof.png' } });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  const badExt = await app.call('POST', `/api/records/activities/${rec.body.id}/attachments`, { token: rivera.token, raw: png, headers: { 'content-type': 'image/png', 'x-vantage-filename': 'proof.exe' } });
  assert.equal(badExt.status, 400);
  const fake = await app.call('POST', `/api/records/activities/${rec.body.id}/attachments`, { token: rivera.token, raw: Buffer.from('not a pdf'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'x.pdf' } });
  assert.equal(fake.status, 400);
  const dupe = await app.call('POST', `/api/records/activities/${rec.body.id}/attachments`, { token: rivera.token, raw: png, headers: { 'content-type': 'image/png', 'x-vantage-filename': 'again.png' } });
  assert.equal(dupe.status, 409);
  const list = await app.call('GET', `/api/records/activities/${rec.body.id}/attachments`, { token: nguyen.token });
  assert.equal(list.body.attachments.length, 1);
  const dl = await fetch(`${app.base}/api/records/activities/${rec.body.id}/attachments/${up.body.id}`, { headers: { authorization: `Bearer ${nguyen.token}` } });
  assert.equal(dl.status, 200);
  assert.ok(dl.headers.get('content-disposition')!.startsWith('attachment'));
  assert.equal((await dl.arrayBuffer()).byteLength, png.length);
  assert.equal((await app.call('GET', `/api/records/activities/${rec.body.id}/attachments`, { token: outsider.token })).status, 403);
  assert.equal((await app.call('DELETE', `/api/records/activities/${rec.body.id}/attachments/${up.body.id}`, { token: outsider.token })).status, 403);
  assert.equal((await app.call('DELETE', `/api/records/activities/${rec.body.id}/attachments/${up.body.id}`, { token: rivera.token })).status, 200);
});

test('readiness is self-editable and leader-readable within detail units', async () => {
  const save = await app.call('PUT', '/api/me/readiness', { token: rivera.token, body: { pft_score: 265, cft_score: '280', rifle_qual: 'Expert', mcmap_belt: 'Grey', pme_complete: 'distance' } });
  assert.equal(save.status, 200);
  assert.equal(save.body.pft_score, 265);
  assert.equal(save.body.cft_score, 280);
  assert.equal((await app.call('PUT', '/api/me/readiness', { token: rivera.token, body: { pft_score: 400 } })).status, 400);
  const asLeader = await app.call('GET', `/api/me/readiness/${rivera.id}`, { token: nguyen.token });
  assert.equal(asLeader.status, 200);
  assert.equal(asLeader.body.rifle_qual, 'Expert');
  assert.equal((await app.call('GET', `/api/me/readiness/${rivera.id}`, { token: outsider.token })).status, 403);
  assert.equal((await app.call('GET', `/api/me/readiness/${nguyen.id}`, { token: rivera.token })).status, 403);
});

test('reports, PDF, delta, and leader-built reports honor detail authority', async () => {
  const mine = await app.call('GET', '/api/reports?period=all', { token: rivera.token });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.narrative.text.length > 20);
  assert.equal(mine.body.track, 'jepes');
  const leaderView = await app.call('GET', `/api/reports?period=all&user_id=${rivera.id}`, { token: nguyen.token });
  assert.equal(leaderView.status, 200);
  assert.ok(leaderView.body.activities.every((a: any) => a.visibility === 'unit'));
  assert.equal((await app.call('GET', `/api/reports?period=all&user_id=${rivera.id}`, { token: outsider.token })).status, 403);
  const pdf = await fetch(`${app.base}/api/reports/pdf?period=all`, { headers: { authorization: `Bearer ${rivera.token}` } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.ok(bytes.subarray(0, 5).toString() === '%PDF-');
  assert.ok(bytes.length > 1500);
  const delta = await app.call('GET', '/api/reports/delta?period=month', { token: rivera.token });
  assert.equal(delta.status, 200);
  assert.ok('headline' in delta.body);
  const fitrep = await app.call('GET', '/api/reports?period=all', { token: nguyen.token });
  assert.equal(fitrep.body.track, 'fitrep');
});

test('search returns only what the caller may see', async () => {
  const res = await app.call('GET', '/api/search?q=shared', { token: nguyen.token });
  assert.equal(res.status, 200);
  assert.ok(!res.body.results.some((r: any) => r.title === 'Private thing'));
  const people = await app.call('GET', '/api/search?q=rivera', { token: nguyen.token });
  assert.ok(people.body.results.some((r: any) => r.type === 'person'));
  assert.equal((await app.call('GET', '/api/search?q=rivera', { token: outsider.token })).body.results.length, 0);
});

test('a search result opens the record it names, not the list the record is in', async () => {
  const made: Record<string, string> = {};
  for (const [table, body] of [
    ['activities', { title: 'Findable entry', date: '2026-09-01' }], ['tasks', { title: 'Findable task' }],
    ['projects', { name: 'Findable project' }], ['goals', { title: 'Findable goal' }],
    ['awards', { name: 'Findable award', type: 'loa', status: 'presented', date: '2026-09-01' }], ['trainings', { title: 'Findable course', type: 'pme', date: '2026-09-01' }],
  ] as const) {
    const res = await app.call('POST', `/api/records/${table}`, { token: rivera.token, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    made[table] = res.body.id;
  }
  const res = await app.call('GET', '/api/search?q=findable', { token: rivera.token });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.fromEntries(res.body.results.map((r: { type: string; to: string }) => [r.type, r.to])), {
    activity: `/records/${made.activities}`,
    task: `/records/tasks/${made.tasks}`,
    project: `/records/projects/${made.projects}`,
    goal: `/records/goals/${made.goals}`,
    award: `/career/awards?open=${made.awards}`,
    training: `/career/training?open=${made.trainings}`,
  });
});

test('preferences validate and persist; profile email change needs sudo', async () => {
  const bad = await app.call('PUT', '/api/me/prefs', { token: rivera.token, body: { theme: 'purple' } });
  assert.equal(bad.status, 400);
  const ok = await app.call('PUT', '/api/me/prefs', { token: rivera.token, body: { theme: 'dark', accent: 'ocean', digest: { enabled: true, weekday: 1, hour: 6 } } });
  assert.equal(ok.status, 200);
  assert.equal((await app.call('GET', '/api/me', { token: rivera.token })).body.prefs.accent, 'ocean');
  app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL').run();
  const email = await app.call('PUT', '/api/me/profile', { token: rivera.token, body: { email: 'rivera@example.mil' } });
  assert.equal(email.status, 403);
  await app.call('POST', '/api/auth/sudo', { token: rivera.token, body: { password: PASSWORD } });
  const direct = await app.call('PUT', '/api/me/profile', { token: rivera.token, body: { email: 'rivera@example.mil', mos: '3451' } });
  assert.equal(direct.status, 400);
  assert.equal((await app.call('PUT', '/api/me/profile', { token: rivera.token, body: { mos: '3451' } })).status, 200);
  assert.equal((await app.call('POST', '/api/me/email/verify', { token: rivera.token, body: { email: 'rivera@example.mil' } })).status, 200);
  const mail = app.ctx.mailer.outbox.at(-1)!;
  const verifyToken = decodeURIComponent(mail.text.match(/verify=([^\s]+)/)![1]);
  assert.equal((await app.call('POST', '/api/me/email/confirm', { token: rivera.token, body: { token: verifyToken } })).status, 200);
  assert.equal((await app.call('GET', '/api/me', { token: rivera.token })).body.user.email, 'rivera@example.mil');
  await app.call('POST', '/api/auth/sudo', { token: nguyen.token, body: { password: PASSWORD } });
  assert.equal((await app.call('PUT', '/api/me/profile', { token: nguyen.token, body: { email: 'rivera@example.mil' } })).status, 400);
});

test('the recycle bin purges records deleted more than 30 days ago and keeps the rest', async () => {
  const { purgeDeleted } = await import('../../server/services/records.ts');
  const old = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Old deleted thing', date: '2026-01-05' } });
  const fresh = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Recently deleted thing', date: '2026-01-06' } });
  await app.call('DELETE', `/api/records/activities/${old.body.id}`, { token: rivera.token });
  await app.call('DELETE', `/api/records/activities/${fresh.body.id}`, { token: rivera.token });
  app.ctx.db.prepare('UPDATE activities SET deleted_at = ? WHERE id = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString(), old.body.id);
  const result = purgeDeleted(app.ctx);
  assert.equal(result.records, 1);
  assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities WHERE id = ?').get(old.body.id) as { n: number }).n, 0);
  assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities WHERE id = ?').get(fresh.body.id) as { n: number }).n, 1);
  assert.equal((await app.call('POST', `/api/records/activities/${fresh.body.id}/restore`, { token: rivera.token })).status, 200);
});

test('a leader’s award recommendation is owned by the Marine it is for', async () => {
  const res = await app.call('POST', '/api/records/awards', { token: nguyen.token, body: { name: 'Navy and Marine Corps Achievement Medal', user_id: rivera.id, status: 'recommended', date: '2026-08-01' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.user_id, rivera.id);
  assert.equal(res.body.visibility, 'unit');
  assert.equal(res.body.unit_id, 'G8');
  const mine = await app.call('GET', '/api/records/awards', { token: rivera.token });
  assert.ok(mine.body.some((a: any) => a.id === res.body.id));
  const denied = await app.call('POST', '/api/records/awards', { token: outsider.token, body: { name: 'Coin', user_id: rivera.id } });
  assert.equal(denied.status, 403);
});

test('making an assigned task private drops the assignee and hides it from them', async () => {
  const created = await app.call('POST', '/api/records/tasks', { token: nguyen.token, body: { title: 'Pull the Q4 numbers', visibility: 'unit', unit_id: 'G8', assignee_id: rivera.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.ok((await app.call('GET', '/api/records/tasks', { token: rivera.token })).body.some((t: any) => t.id === created.body.id));
  const hidden = await app.call('PUT', `/api/records/tasks/${created.body.id}`, { token: nguyen.token, body: { visibility: 'private', version: created.body.version } });
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
  assert.equal(hidden.body.assignee_id, null);
  assert.ok(!(await app.call('GET', '/api/records/tasks', { token: rivera.token })).body.some((t: any) => t.id === created.body.id));
  assert.equal((await app.call('GET', `/api/records/tasks/${created.body.id}`, { token: rivera.token })).status, 403);
  const privateWithAssignee = await app.call('POST', '/api/records/tasks', { token: nguyen.token, body: { title: 'Private but assigned', visibility: 'private', unit_id: 'G8', assignee_id: rivera.id } });
  assert.equal(privateWithAssignee.body.assignee_id, null);
});

test('deleted records stay reachable by their owner for the retention window', async () => {
  const created = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Binned entry', date: '2026-02-02', visibility: 'unit', unit_id: 'G8' } });
  await app.call('DELETE', `/api/records/activities/${created.body.id}`, { token: rivera.token });
  const bin = await app.call('GET', '/api/records/activities?deleted=1', { token: rivera.token });
  assert.ok(bin.body.some((a: any) => a.id === created.body.id && a.deleted_at));
  assert.ok(!bin.body.some((a: any) => a.user_id !== rivera.id));
  const detail = await app.call('GET', `/api/records/activities/${created.body.id}`, { token: rivera.token });
  assert.equal(detail.status, 200);
  assert.ok(detail.body.deleted_at);
  assert.equal((await app.call('GET', `/api/records/activities/${created.body.id}`, { token: nguyen.token })).status, 404);
  assert.ok(!(await app.call('GET', '/api/records/activities?deleted=1', { token: nguyen.token })).body.some((a: any) => a.id === created.body.id));
});

test('auto-tracked goal progress is computed on the server from logged work', async () => {
  const goal = await app.call('POST', '/api/records/goals', { token: rivera.token, body: { title: 'Reconcile 100 ULOs', metric: 'activity_quantity', category: 'Fiscal & Financial', target_value: 100, period_start: '2026-03-01', period_end: '2026-03-31' } });
  assert.equal(goal.status, 201, JSON.stringify(goal.body));
  await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Reconciled 40 ULOs', date: '2026-03-10', quantity: 40, category: 'Fiscal & Financial' } });
  await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Reconciled 25 ULOs', date: '2026-03-20', quantity: 25, category: 'Fiscal & Financial' } });
  await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Outside the window', date: '2026-04-02', quantity: 99, category: 'Fiscal & Financial' } });
  const list = await app.call('GET', '/api/records/goals', { token: rivera.token });
  assert.equal(list.body.find((g: any) => g.id === goal.body.id).current_value, 65);
  assert.equal((await app.call('GET', `/api/records/goals/${goal.body.id}`, { token: rivera.token })).body.current_value, 65);
  const preview = await app.call('GET', '/api/me/digest/preview', { token: rivera.token });
  assert.equal(preview.status, 200);
});

test('csv import keeps an updated row in its original unit', async () => {
  const created = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Scoped entry', date: '2026-05-05', visibility: 'unit', unit_id: 'G8' } });
  const res = await app.call('POST', '/api/records/activities/import', { token: rivera.token, body: { rows: [{ id: created.body.id, title: 'Scoped entry (edited)', date: '2026-05-05' }] } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.updated, 1);
  const after = await app.call('GET', `/api/records/activities/${created.body.id}`, { token: rivera.token });
  assert.equal(after.body.unit_id, 'G8');
  assert.equal(after.body.visibility, 'unit');
  assert.equal(after.body.title, 'Scoped entry (edited)');
});

test('a plain member can share personal records but not post governed work without the permission', async () => {
  const activity = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Shared by a Marine', date: '2026-08-02', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(activity.status, 201);
  const task = await app.call('POST', '/api/records/tasks', { token: rivera.token, body: { title: 'Unit tasking from a Marine', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(task.status, 403);
  const own = await app.call('POST', '/api/records/tasks', { token: rivera.token, body: { title: 'My own task', visibility: 'private' } });
  assert.equal(own.status, 201);
  const leader = await app.call('POST', '/api/records/tasks', { token: nguyen.token, body: { title: 'SNCO tasking', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(leader.status, 201);
});

test('shared goals count only unit-visible work; private goals see everything', async () => {
  await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Private ULO work', date: '2026-08-03', quantity: 7, unit_label: 'ULOs', category: 'Fiscal & Financial', visibility: 'private' } });
  await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Shared ULO work', date: '2026-08-04', quantity: 3, unit_label: 'ULOs', category: 'Fiscal & Financial', visibility: 'unit', unit_id: 'G8' } });
  const shared = await app.call('POST', '/api/records/goals', { token: nguyen.token, body: { title: 'Rivera ULOs', metric: 'activity_quantity', unit_label: 'ULOs', category: 'Fiscal & Financial', target_value: 100, period_start: '2026-08-01', period_end: '2026-08-31', assignee_id: rivera.id, visibility: 'unit', unit_id: 'G8' } });
  assert.equal(shared.status, 201);
  const seen = await app.call('GET', `/api/records/goals/${shared.body.id}`, { token: nguyen.token });
  assert.equal(seen.body.current_value, 3);
  const mine = await app.call('POST', '/api/records/goals', { token: rivera.token, body: { title: 'All my ULOs', metric: 'activity_quantity', unit_label: 'ULOs', category: 'Fiscal & Financial', target_value: 100, period_start: '2026-08-01', period_end: '2026-08-31', visibility: 'private' } });
  assert.equal((await app.call('GET', `/api/records/goals/${mine.body.id}`, { token: rivera.token })).body.current_value, 10);

  const unlabelled = await app.call('POST', '/api/records/goals', { token: rivera.token, body: { title: 'Some number of things', metric: 'activity_quantity', category: 'Fiscal & Financial', target_value: 100, period_start: '2026-08-01', period_end: '2026-08-31', visibility: 'private' } });
  const read = await app.call('GET', `/api/records/goals/${unlabelled.body.id}`, { token: rivera.token });
  assert.equal(read.body.current_value, 0);
  assert.match(read.body.progress.basis, /measured in ULOs rather than items/i);
});

test('the counseled Marine can acknowledge a leader-recorded counseling but not rewrite or delete it', async () => {
  // Its counselor corrects it while it is a draft (ADR-0027), then finalizes it.
  const c = await app.call('POST', '/api/records/counselings', { token: nguyen.token, body: { user_id: rivera.id, type: 'monthly', date: '2026-09-02', summary: 'Recorded by the SNCO.', visibility: 'unit', stage: 'draft' } });
  assert.equal(c.status, 201);
  const corrected = await app.call('PUT', `/api/records/counselings/${c.body.id}`, { token: nguyen.token, body: { summary: 'Corrected by the counselor before it was final', version: c.body.version } });
  assert.equal(corrected.status, 200);
  const final = await app.call('POST', `/api/records/counselings/${c.body.id}/finalize`, { token: nguyen.token, body: { version: corrected.body.version } });
  assert.equal(final.status, 200, JSON.stringify(final.body));
  assert.equal((await app.call('PUT', `/api/records/counselings/${c.body.id}`, { token: rivera.token, body: { summary: 'Rewritten by the subject', version: final.body.version } })).status, 403);
  assert.equal((await app.call('DELETE', `/api/records/counselings/${c.body.id}`, { token: rivera.token })).status, 403);
  // Final, it is not rewritten in place or deleted, even by its counselor: it is amended.
  assert.equal((await app.call('PUT', `/api/records/counselings/${c.body.id}`, { token: nguyen.token, body: { summary: 'Rewritten once final', version: final.body.version } })).status, 403);
  assert.equal((await app.call('DELETE', `/api/records/counselings/${c.body.id}`, { token: nguyen.token })).status, 403);
  assert.equal((await app.call('POST', `/api/records/counselings/${c.body.id}/acknowledge`, { token: rivera.token, body: { version: final.body.version } })).status, 200);
  assert.equal((await app.call('PUT', `/api/records/counselings/${c.body.id}`, { token: nguyen.token, body: { summary: 'Rewritten after acknowledgement', version: final.body.version + 1 } })).status, 403);
  assert.equal((await app.call('DELETE', `/api/records/counselings/${c.body.id}`, { token: nguyen.token })).status, 403);
});

test('restoring an activity whose identical twin is live is a conflict, not a crash', async () => {
  const first = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Twin entry', date: '2026-02-02', quantity: 4, unit_label: 'MIPRs' } });
  assert.equal(first.status, 201);
  assert.equal((await app.call('DELETE', `/api/records/activities/${first.body.id}`, { token: rivera.token })).status, 200);
  const second = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Twin entry', date: '2026-02-02', quantity: 4, unit_label: 'MIPRs' } });
  assert.equal(second.status, 201);
  const restore = await app.call('POST', `/api/records/activities/${first.body.id}/restore`, { token: rivera.token });
  assert.equal(restore.status, 409);
  assert.equal(restore.body.code, 'duplicate');
  assert.equal(restore.body.duplicate_id, second.body.id);
  assert.equal((await app.call('DELETE', `/api/records/activities/${second.body.id}`, { token: rivera.token })).status, 200);
  assert.equal((await app.call('POST', `/api/records/activities/${first.body.id}/restore`, { token: rivera.token })).status, 200);
});

test('a leader refused a restore is told which entry is in the way only where they may read it', async () => {
  const work = { title: 'Twin a leader deleted', date: '2026-02-03', quantity: 5, unit_label: 'MIPRs' };
  const log = async (visibility: string) => {
    const made = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { ...work, visibility } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id as string;
  };
  const first = await log('unit');
  assert.equal((await app.call('DELETE', `/api/records/activities/${first}`, { token: nguyen.token })).status, 200);
  const kept = await log('private');
  // Named as its Marine has since renamed it, so its words cannot come from the entry the leader deleted.
  app.ctx.db.prepare('UPDATE activities SET title = ? WHERE id = ?').run('Renamed by its Marine', kept);
  const refused = await app.call('POST', `/api/records/activities/${first}/restore`, { token: nguyen.token });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'duplicate');
  assert.ok(!('duplicate_id' in refused.body), 'the entry they may not open is not pointed at');
  assert.doesNotMatch(refused.text, new RegExp(`${kept}|Renamed by its Marine|private`, 'i'));
  const owner = await app.call('POST', `/api/records/activities/${first}/restore`, { token: rivera.token });
  assert.equal(owner.body.duplicate_id, kept, 'its own Marine is told which');

  // Shared, it is one the leader reads, and they need to know which it is to resolve it.
  assert.equal((await app.call('DELETE', `/api/records/activities/${kept}`, { token: rivera.token })).status, 200);
  const shared = await log('unit');
  const named = await app.call('POST', `/api/records/activities/${first}/restore`, { token: nguyen.token });
  assert.equal(named.status, 409);
  assert.equal(named.body.duplicate_id, shared);
  assert.match(named.body.error, /Twin a leader deleted/);
});

test('a soft-deleted project keeps its task links so a restore brings it back whole', async () => {
  const p = await app.call('POST', '/api/records/projects', { token: rivera.token, body: { name: 'Recoverable project' } });
  const t = await app.call('POST', '/api/records/tasks', { token: rivera.token, body: { title: 'Linked task', project_id: p.body.id } });
  assert.equal(t.body.project_id, p.body.id);
  assert.equal((await app.call('DELETE', `/api/records/projects/${p.body.id}`, { token: rivera.token })).status, 200);
  assert.equal((await app.call('GET', `/api/records/tasks/${t.body.id}`, { token: rivera.token })).body.project_id, p.body.id);
  assert.equal((await app.call('POST', `/api/records/projects/${p.body.id}/restore`, { token: rivera.token })).status, 200);
  assert.equal((await app.call('GET', `/api/records/tasks/${t.body.id}`, { token: rivera.token })).body.project_id, p.body.id);
});

test('deleting a shared project counts only the shared, live entries under it in the unit’s access log', async () => {
  const make = async (token: string, table: string, body: Record<string, unknown>) => {
    const made = await app.call('POST', `/api/records/${table}`, { token, body });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id as string;
  };
  const detail = (id: string) => (app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'delete' AND entity = 'projects' AND entity_id = ?").get(id) as { detail: string }).detail;
  const shared = await make(nguyen.token, 'projects', { name: 'Shared project with linked work', visibility: 'unit', unit_id: 'G8' });
  await make(nguyen.token, 'tasks', { title: 'Shared linked task', visibility: 'unit', unit_id: 'G8', project_id: shared });
  const gone = await make(nguyen.token, 'tasks', { title: 'Deleted linked task', visibility: 'unit', unit_id: 'G8', project_id: shared });
  assert.equal((await app.call('DELETE', `/api/records/tasks/${gone}`, { token: nguyen.token })).status, 200);
  const own = await make(rivera.token, 'activities', { title: 'Private linked activity', date: '2026-08-11', project_id: shared });
  assert.equal((await app.call('DELETE', `/api/records/projects/${shared}`, { token: nguyen.token })).status, 200);
  assert.equal(detail(shared), '1 tasks, 0 activities still linked');
  assert.equal((app.ctx.db.prepare('SELECT project_id FROM activities WHERE id = ?').get(own) as { project_id: string }).project_id, shared, 'the link itself stays, for a restore');

  // A private project is no unit's to read about: its owner's own entries are counted as they are.
  const mine = await make(rivera.token, 'projects', { name: 'Private project with linked work' });
  await make(rivera.token, 'activities', { title: 'Private activity under my own project', date: '2026-08-12', project_id: mine });
  assert.equal((await app.call('DELETE', `/api/records/projects/${mine}`, { token: rivera.token })).status, 200);
  assert.equal(detail(mine), '0 tasks, 1 activities still linked');
});

test('import quota counts only rows that create records', async () => {
  const existing = await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Quota update target', date: '2026-08-09' } });
  const original = app.ctx.config.limits.maxRecordsPerUser;
  const held = (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities WHERE user_id = ?').get(rivera.id) as { n: number }).n
    + ['projects', 'tasks', 'goals', 'trainings', 'awards', 'counselings'].reduce((n, t) => n + (app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`).get(rivera.id) as { n: number }).n, 0);
  (app.ctx.config.limits as { maxRecordsPerUser: number }).maxRecordsPerUser = held;
  try {
    const update = await app.call('POST', '/api/records/activities/import', { token: rivera.token, body: { rows: [{ id: existing.body.id, title: 'Quota update target (edited)', date: '2026-08-09' }] } });
    assert.equal(update.status, 200);
    assert.equal(update.body.updated, 1);
    const create = await app.call('POST', '/api/records/activities/import', { token: rivera.token, body: { rows: [{ title: 'One too many', date: '2026-08-10' }] } });
    assert.equal(create.status, 507);
  } finally { (app.ctx.config.limits as { maxRecordsPerUser: number }).maxRecordsPerUser = original; }
});

test('listing another Marine’s shared records lands in that unit’s access log', async () => {
  await app.call('GET', '/api/records/activities', { token: nguyen.token });
  const row = app.ctx.db.prepare(`SELECT unit_id FROM audit_log WHERE actor_id = ? AND action = 'list_records' AND subject_id = ? ORDER BY seq DESC LIMIT 1`).get(nguyen.id, rivera.id) as { unit_id: string | null } | undefined;
  assert.ok(row, 'list audit written');
  assert.equal(row!.unit_id, 'G8');
});

test('an assignee can complete the task assigned to them but cannot retitle or reassign it', async () => {
  const t = await app.call('POST', '/api/records/tasks', { token: nguyen.token, body: { title: 'Reconcile the aged ULOs', visibility: 'unit', unit_id: 'G8', assignee_id: rivera.id } });
  assert.equal(t.status, 201);
  const done = await app.call('PUT', `/api/records/tasks/${t.body.id}`, { token: rivera.token, body: { status: 'completed', version: t.body.version } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'completed');
  const retitle = await app.call('PUT', `/api/records/tasks/${t.body.id}`, { token: rivera.token, body: { title: 'Mine now', version: done.body.version } });
  assert.equal(retitle.status, 403);
  assert.equal(retitle.body.code, 'assignee_fields_only');
  const reassign = await app.call('PUT', `/api/records/tasks/${t.body.id}`, { token: rivera.token, body: { assignee_id: null, version: done.body.version } });
  assert.equal(reassign.status, 403);
  const g = await app.call('POST', '/api/records/goals', { token: nguyen.token, body: { title: 'Manual goal for Rivera', metric: 'manual', target_value: 10, visibility: 'unit', unit_id: 'G8', assignee_id: rivera.id } });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  const progress = await app.call('PUT', `/api/records/goals/${g.body.id}`, { token: rivera.token, body: { current_value: 4, version: g.body.version } });
  assert.equal(progress.status, 200, JSON.stringify(progress.body));
  assert.equal(progress.body.current_value, 4);
});

test('exporting another Marine’s CSV needs the unit export permission, not just member detail', async () => {
  const ftl = await app.register('ftlead', { rank_id: 'Cpl' });
  await enroll(app, op.token, 'G8', ftl.id, 'fire-team-leader');
  const ftlToken = (await app.login('ftlead')).body.token;
  await app.call('POST', '/api/records/activities', { token: rivera.token, body: { title: 'Shared for export', date: '2026-09-03', visibility: 'unit', unit_id: 'G8' } });
  const denied = await app.call('GET', `/api/reports/csv?user_id=${rivera.id}&period=all`, { token: ftlToken });
  assert.equal(denied.status, 403);
  const allowed = await app.call('GET', `/api/reports/csv?user_id=${rivera.id}&period=all`, { token: nguyen.token });
  assert.equal(allowed.status, 200);
  assert.match(allowed.text, /Shared for export/);
});

test('tasks, projects and goals take files, and the file is exactly as reachable as its host', async () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(40, 2), Buffer.from('0000000049454e44ae426082', 'hex')]);
  const put = (table: string, id: string, token: string, name: string) =>
    app.call('POST', `/api/records/${table}/${id}/attachments`, { token, raw: png, headers: { 'content-type': 'image/png', 'x-vantage-filename': name } });

  for (const [table, body] of [
    ['tasks', { title: 'Reconcile the October sheet', visibility: 'unit' }],
    ['projects', { name: 'October reconciliation', visibility: 'unit' }],
    ['goals', { title: 'Close every October case', visibility: 'unit' }],
  ] as const) {
    // nguyen is the SNCO; posting shared tasking is theirs to do.
    const rec = await app.call('POST', `/api/records/${table}`, { token: nguyen.token, body });
    assert.equal(rec.status, 201, `${table}: ${JSON.stringify(rec.body)}`);
    const up = await put(table, rec.body.id, nguyen.token, 'sheet.png');
    assert.equal(up.status, 201, `${table} should take a file: ${JSON.stringify(up.body)}`);

    const reader = await app.call('GET', `/api/records/${table}/${rec.body.id}/attachments`, { token: op.token });
    assert.equal(reader.status, 200, `${table}: a reader of the record lists the file`);
    assert.equal(reader.body.attachments.length, 1, `${table}: and sees exactly the one file`);

    assert.equal((await app.call('GET', `/api/records/${table}/${rec.body.id}/attachments`, { token: rivera.token })).status, 403,
      `${table}: a file does not widen who can see the record`);

    assert.equal((await app.call('GET', `/api/records/${table}/${rec.body.id}/attachments`, { token: outsider.token })).status, 403);
    assert.equal((await app.call('DELETE', `/api/records/${table}/${rec.body.id}/attachments/${up.body.id}`, { token: outsider.token })).status, 403);
  }

  const secret = await app.call('POST', '/api/records/tasks', { token: rivera.token, body: { title: 'Private tasking', visibility: 'private' } });
  assert.equal(secret.status, 201, JSON.stringify(secret.body));
  const hidden = await put('tasks', secret.body.id, rivera.token, 'private.png');
  assert.equal(hidden.status, 201, JSON.stringify(hidden.body));
  assert.equal((await app.call('GET', `/api/records/tasks/${secret.body.id}/attachments`, { token: nguyen.token })).status, 403,
    'a file on a private task is not readable by a unit peer, even an SNCO');
  assert.equal((await app.call('GET', `/api/records/tasks/${secret.body.id}/attachments`, { token: rivera.token })).body.attachments.length, 1);
});

test('whatever else a request makes is made once when it is sent again under the same name', async () => {
  const send = (path: string, body: unknown, name?: string, token: string | undefined = op.token) => app.call('POST', path, { token, headers: { 'x-vantage-client': '1', ...(name ? { 'idempotency-key': name } : {}) }, body });
  const id = async (path: string, body: unknown) => { const made = await send(path, body); assert.equal(made.status, 201, JSON.stringify(made.body)); return made.body.id as string; };
  assert.equal((await send('/api/auth/sudo', { password: PASSWORD })).status, 200);
  const org = (app.ctx.db.prepare("SELECT org_id FROM units WHERE id = 'G8'").get() as { org_id: string }).org_id;
  const task = await id('/api/records/tasks', { title: 'Reconcile the travel ledger', visibility: 'unit', unit_id: 'G8', assignee_id: rivera.id });
  const thread = await id('/api/correspondence/threads', { subject: 'Ledger question', visibility: 'unit', unit_id: 'G8' });
  const ticket = await id('/api/support/tickets', { subject: 'Ledger page', body: 'It does not load.', unit_id: 'G8' });
  const makes: Array<[table: string, path: string, body: Record<string, unknown>, other?: Record<string, unknown>]> = [
    ['comments', `/api/records/tasks/${task}/comments`, { body: 'Two vouchers are left.' }],
    ['contacts', '/api/correspondence/contacts', { name: 'Travel office', visibility: 'unit', unit_id: 'G8' }],
    ['threads', '/api/correspondence/threads', { subject: 'Voucher question', visibility: 'unit', unit_id: 'G8' }],
    ['thread_messages', `/api/correspondence/threads/${thread}/messages`, { body_text: 'Please send the voucher.' }],
    ['support_tickets', '/api/support/tickets', { subject: 'A voucher', body: 'It does not open.', unit_id: 'G8' }],
    ['support_messages', `/api/support/tickets/${ticket}/messages`, { body: 'It still does not load.' }],
    ['work_items', '/api/work/items', { title: 'Aged voucher', visibility: 'unit', unit_id: 'G8' }],
    ['announcements', '/api/platform/announcements', { message: 'The ledger closes on Friday.' }],
    ['announcements', `/api/orgs/${org}/announcements`, { message: 'The ledger closes on Friday.' }],
    ['personnel_responsibilities', `/api/org/units/G8/members/${rivera.id}/responsibilities`, { title: 'Voucher examiner' }, { title: 'Ledger clerk' }],
    ['career_steps', '/api/record/career/steps', { title: 'Ledger course' }],
  ];
  const count = (table: string) => (app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  for (const [table, path, body, other] of makes) {
    const before = count(table);
    const first = await send(path, body, 'lost');
    assert.equal(first.status, 201, `${path} ${JSON.stringify(first.body)}`);
    assert.equal(count(table), before + 1, path);
    const told = [count('audit_log'), count('notifications')];
    const again = await send(path, body, 'lost');
    assert.equal(again.status, 201, `${path} ${JSON.stringify(again.body)}`);
    assert.deepEqual(again.body, first.body, path);
    assert.equal(count(table), before + 1, `${path} once`);
    assert.deepEqual([count('audit_log'), count('notifications')], told, `${path} said once`);
    assert.equal((await send(path, other ?? body, 'meant')).status, 201, path);
    assert.equal(count(table), before + 2, `${path} under another name`);
  }
  // Nobody is signed in where a request for help is sent from the sign-in page, and it is one request all the same.
  const asked = { subject: 'I cannot sign in', body: 'My code is refused.', requester_email: 'marine@example.mil' };
  const outside = await app.call('POST', '/api/public-support/tickets', { headers: { 'x-vantage-client': '1', 'idempotency-key': 'lost' }, body: asked });
  assert.equal(outside.status, 201, JSON.stringify(outside.body));
  assert.deepEqual((await app.call('POST', '/api/public-support/tickets', { headers: { 'x-vantage-client': '1', 'idempotency-key': 'lost' }, body: asked })).body, outside.body);
  // The name is good for the place it was sent to: the same words on another record are another remark.
  const elsewhere = await send(`/api/records/tasks/${await id('/api/records/tasks', { title: 'Reconcile the card ledger' })}/comments`, { body: 'Two vouchers are left.' }, 'lost');
  assert.equal(elsewhere.status, 201, JSON.stringify(elsewhere.body));
  // Taken away since: it is not made anew.
  const remark = (await send(`/api/records/tasks/${task}/comments`, { body: 'Three are left.' }, 'taken')).body.id as string;
  assert.equal((await app.call('DELETE', `/api/records/tasks/${task}/comments/${remark}`, { token: op.token })).status, 200);
  assert.equal((await send(`/api/records/tasks/${task}/comments`, { body: 'Three are left.' }, 'taken')).status, 409);
});
