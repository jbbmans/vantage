/**
 * The defects the production readiness gate found, each held by the test that fails without its fix. The
 * register (docs/engineering/readiness-gate.json) cites each test by its title.
 */
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { startApp, enroll, today, mockGenAi, PASSWORD, WHOLE_EDIPI, type TestApp } from './helpers.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';
import { SCHEMA_VERSION, backupDatabase, copyFilePrivate, metaGet, openDatabase } from '../../server/db/index.ts';
import { decryptSecret, encryptSecret } from '../../server/lib/crypto.ts';
import { audit, verifyAuditChain } from '../../server/services/audit.ts';
import { loadConfig } from '../../server/config.ts';
import { createContext } from '../../server/app.ts';
import { PRIVILEGED_ROUTES } from '../../server/authz/privilegedRoutes.ts';
import { pruneSessions } from '../../server/auth/sessions.ts';

const day = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// Reach inside one Unit Instance: a role that does not reach down (position 0) reads its own unit alone

let app: TestApp;
let op: { id: string; token: string };
let kid: { id: string; token: string };
/** G8 holds VIEW_UNIT, VIEW_RECORDS, VIEW_MEMBER_DETAIL and EXPORT_DATA at position 0: G8's own records, not FISCAL's. */
let reader: { id: string; token: string };
/** G8 holds VIEW_UNIT and EXPORT_DATA, and may not view shared records. */
let exporter: { id: string; token: string };
const ids: Record<string, string> = {};

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
  op = await app.setupOperator();
  assert.equal((await post(op.token, '/api/org/units', { name: 'G8 Fiscal', short_name: 'FISCAL', code: 'fiscal', parent_id: 'G8' })).status, 201);
  const k = await app.register('fiscalkid', { last_name: 'Zzbeneath' });
  await enroll(app, op.token, 'FISCAL', k.id);
  kid = { id: k.id, token: (await app.login('fiscalkid')).body.token };
  const entry = await post(kid.token, '/api/records/activities', { title: 'ZZFISCAL obligation', date: day(-2), dollar_amount: 98765.43, dollar_type: 'obligated', visibility: 'unit', unit_id: 'FISCAL' });
  assert.equal(entry.status, 201, JSON.stringify(entry.body));
  ids.fiscalEntry = entry.body.id;
  const own = await post(op.token, '/api/records/activities', { title: 'G8 own entry', date: day(-2), visibility: 'unit', unit_id: 'G8' });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  ids.g8Entry = own.body.id;
  const held = await post(op.token, '/api/work/items', { title: 'ZZFISCAL held case', unit_id: 'FISCAL', visibility: 'unit' });
  assert.equal(held.status, 201, JSON.stringify(held.body));
  assert.equal((await post(kid.token, `/api/work/items/${held.body.id}/claim`)).status, 200);
  assert.equal((await post(op.token, '/api/work/items', { title: 'ZZFISCAL open case', unit_id: 'FISCAL', visibility: 'unit' })).status, 201);
  assert.equal((await post(op.token, '/api/work/items', { title: 'G8 open case', unit_id: 'G8', visibility: 'unit' })).status, 201);

  const role = async (name: string, position: number, permissions: number) => {
    const r = await post(op.token, '/api/org/roles', { unit_id: 'G8', name, position, permissions });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };
  const holder = async (username: string, roleId: string) => {
    const u = await app.register(username);
    await enroll(app, op.token, 'G8', u.id);
    assert.equal((await post(op.token, `/api/org/team/${u.id}/roles`, { role_id: roleId, unit_id: 'G8' })).status, 200);
    return { id: u.id, token: (await app.login(username)).body.token as string };
  };
  reader = await holder('staffreader', await role('Staff Reader', 0, PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.VIEW_MEMBER_DETAIL | PERMISSIONS.EXPORT_DATA));
  exporter = await holder('exportonly', await role('Export Only', 20, PERMISSIONS.VIEW_UNIT | PERMISSIONS.EXPORT_DATA));
});
after(async () => { await app?.close(); });

test('a unit export holds only the units its exporter reads: it needs View shared records, and a role that does not reach down exports its own unit', async () => {
  const mine = await app.call('GET', '/api/org/units/G8/export', { token: reader.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.deepEqual(mine.body.units, ['G8'], 'the units beneath are not the reader’s to export');
  const titles = (mine.body.activities as Array<{ title: string }>).map((a) => a.title);
  assert.ok(titles.includes('G8 own entry'), 'its own unit’s shared entries are');
  assert.ok(!titles.includes('ZZFISCAL obligation'), 'FISCAL’s are not');
  assert.ok(!(mine.body.members as Array<{ id: string }>).some((m) => m.id === kid.id), 'nor FISCAL’s Marines');
  assert.equal((await app.call('GET', `/api/records/activities/${ids.fiscalEntry}`, { token: reader.token })).status, 403, 'as the entry itself is not');

  assert.equal((await app.call('GET', '/api/org/units/G8/export', { token: exporter.token })).status, 403, 'Export data without View shared records exports nothing');

  const full = await app.call('GET', '/api/org/units/G8/export', { token: op.token });
  assert.equal(full.status, 200);
  assert.deepEqual([...full.body.units].sort(), ['FISCAL', 'G8'], 'the unit’s leader exports the units beneath');
  assert.ok((full.body.activities as Array<{ title: string }>).some((a) => a.title === 'ZZFISCAL obligation'));
});

test('team workload, and its report and export, read the units beneath only where the reader does, and name Marines only where they open member records', async () => {
  const has = (text: string) => ({ fiscalWork: /ZZFISCAL/.test(text), fiscalMarine: /Zzbeneath/.test(text) });
  const page = await app.call('GET', '/api/work/workload?unit_id=G8', { token: reader.token });
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.deepEqual(has(page.text), { fiscalWork: false, fiscalMarine: false }, 'no FISCAL work and no FISCAL Marine on the page');
  assert.equal(page.body.rolls_up, 0);
  assert.ok((page.body.unassigned as Array<{ title: string }>).some((i) => i.title === 'G8 open case'), 'G8’s own work is there');
  for (const path of ['/api/report-center/run?type=workload&subject=unit&unit_id=G8', '/api/report-center/export?type=workload&subject=unit&unit_id=G8&format=csv']) {
    const r = await app.call('GET', path, { token: reader.token });
    assert.equal(r.status, 200, `${path}: ${r.text.slice(0, 200)}`);
    assert.deepEqual(has(r.text), { fiscalWork: false, fiscalMarine: false }, path);
  }

  const leader = await app.call('GET', '/api/work/workload?unit_id=G8', { token: op.token });
  assert.equal(leader.status, 200);
  assert.deepEqual(has(leader.text), { fiscalWork: true, fiscalMarine: true }, 'the unit’s leader sees the units beneath, by Marine');
  assert.equal((leader.body.members as Array<{ id: string; assigned: number }>).find((m) => m.id === kid.id)?.assigned, 1);
});

test('each document a leader’s workload lists says whether the leader may open it: a team’s own documents open to that team', async () => {
  // Whoever creates a unit is a member of it, so this leader is another: G8's, with a role that reaches down to FISCAL.
  const role = await app.call('POST', '/api/org/roles', { token: op.token, body: { unit_id: 'G8', name: 'Staff Lead', position: 50, permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const u = await app.register('stafflead');
  await enroll(app, op.token, 'G8', u.id);
  assert.equal((await app.call('POST', `/api/org/team/${u.id}/roles`, { token: op.token, body: { role_id: role.body.id, unit_id: 'G8' } })).status, 200);
  const lead = (await app.login('stafflead')).body.token as string;
  const late = async (unit_id: string) => {
    const made = await app.call('POST', '/api/work/items', { token: op.token, body: { title: `${unit_id} late case`, unit_id, visibility: 'unit', due_date: day(-9) } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.id as string;
  };
  const theirs = await late('FISCAL');
  const ours = await late('G8');

  const read = await app.call('GET', '/api/work/workload?unit_id=G8', { token: lead });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  for (const list of ['unassigned', 'attention'] as const) {
    const rows = read.body[list] as Array<{ id: string; title: string; open?: boolean }>;
    assert.equal(rows.find((r) => r.id === theirs)?.open, false, `${list}: the team’s document is listed, and marked as not the leader’s to open`);
    assert.equal(rows.find((r) => r.id === ours)?.open, true, `${list}: the leader’s own unit’s document opens`);
    for (const r of rows) {
      const page = await app.call('GET', `/api/work/items/${r.id}`, { token: lead });
      assert.equal(page.status, r.open ? 200 : 403, `${list}: ${r.title} answers as it was marked`);
    }
  }
});

test('a unit-measured goal reads the units beneath only where its setter does, and its contributors only where their reader does', async () => {
  const goal = (token: string, visibility: 'private' | 'unit') => app.call('POST', '/api/records/goals', {
    token, body: { title: 'G8 obligations', status: 'active', visibility, unit_id: 'G8', measure_scope: 'unit', metric_id: 'money:obligated', direction: 'increase', target_value: 1, period_start: day(-30), period_end: day(30), filters: { user_id: kid.id } },
  });
  const narrow = await goal(reader.token, 'private');
  assert.equal(narrow.status, 201, JSON.stringify(narrow.body));
  assert.equal(narrow.body.progress.current, 0, 'a FISCAL Marine’s total is not the reader’s to measure');
  assert.deepEqual((await app.call('GET', `/api/records/goals/${narrow.body.id}/contributors`, { token: reader.token })).body, []);

  const wide = await goal(op.token, 'unit');
  assert.equal(wide.status, 201, JSON.stringify(wide.body));
  assert.equal(wide.body.progress.current, 98765.43, 'the unit’s leader measures the units beneath');
  const theirs = await app.call('GET', `/api/records/goals/${wide.body.id}/contributors`, { token: op.token });
  assert.deepEqual((theirs.body as Array<{ title: string }>).map((c) => c.title), ['ZZFISCAL obligation']);
  const shown = await app.call('GET', `/api/records/goals/${wide.body.id}/contributors`, { token: reader.token });
  assert.equal(shown.status, 200, 'the reader may open the leader’s shared goal');
  assert.deepEqual(shown.body, [], 'but not the FISCAL entries behind it, by title and amount');
});

test('a goal assigned in a unit shows its contributors, by title and amount, only to those who may open them: not to its unit’s other Marines', async () => {
  const marine = async (username: string) => {
    const u = await app.register(username);
    await enroll(app, op.token, 'G8', u.id);
    return { id: u.id, token: (await app.login(username)).body.token as string };
  };
  const subject = await marine('goalsubject');
  const peer = await marine('goalpeer');
  const entry = await app.call('POST', '/api/records/activities', { token: subject.token, body: { title: 'ZZSUBJECT shared obligation', date: day(-3), dollar_amount: 4321.09, dollar_type: 'obligated', visibility: 'unit', unit_id: 'G8' } });
  assert.equal(entry.status, 201, JSON.stringify(entry.body));
  const goal = await app.call('POST', '/api/records/goals', {
    token: op.token, body: { title: 'Obligate this quarter', status: 'active', visibility: 'unit', unit_id: 'G8', assignee_id: subject.id, metric_id: 'money:obligated', direction: 'increase', target_value: 10000, period_start: day(-30), period_end: day(30) },
  });
  assert.equal(goal.status, 201, JSON.stringify(goal.body));
  assert.equal(goal.body.progress.current, 4321.09, 'the goal measures its subject’s work');
  const contributors = (token: string) => app.call('GET', `/api/records/goals/${goal.body.id}/contributors`, { token });
  const titles = (r: { body: unknown }) => (r.body as Array<{ title: string }>).map((c) => c.title);

  assert.equal((await app.call('GET', `/api/records/goals/${goal.body.id}`, { token: peer.token })).status, 200, 'a Marine of the unit sees the goal set there');
  const theirs = await contributors(peer.token);
  assert.equal(theirs.status, 200);
  assert.deepEqual(theirs.body, [], 'but not the entries behind its total');
  assert.equal((await app.call('GET', `/api/records/activities/${entry.body.id}`, { token: peer.token })).status, 403, 'as they may not open the entry itself');

  assert.deepEqual(titles(await contributors(subject.token)), ['ZZSUBJECT shared obligation'], 'its subject sees their own');
  assert.deepEqual(titles(await contributors(op.token)), ['ZZSUBJECT shared obligation'], 'the unit’s leader, who reads shared records, sees them');
});

test('the AI command brief totals only the units its reader reads, and needs View shared records as well as Export data', async () => {
  const mock = await mockGenAi(() => ({ json: { model: 'm', choices: [{ message: { content: '{"executive_summary":"x","highlights":[],"watch_items":[],"recommended_questions":[],"caveats":[]}' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } }));
  const local = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100', VANTAGE_AI_ENABLED: 'true', VANTAGE_GENAI_API_KEY: 'test-key-123', VANTAGE_GENAI_BASE_URL: mock.url });
  try {
    const post = (token: string, path: string, body: unknown = {}) => local.call('POST', path, { token, body });
    const lead = await local.setupOperator();
    assert.equal((await post(lead.token, '/api/org/units', { name: 'G8 Fiscal', short_name: 'FISCAL', code: 'fiscal', parent_id: 'G8' })).status, 201);
    const marine = await local.register('fiscalbrief');
    await enroll(local, lead.token, 'FISCAL', marine.id);
    const marineToken = (await local.login('fiscalbrief')).body.token as string;
    assert.equal((await post(marineToken, '/api/records/activities', { title: 'FISCAL entry', date: day(-2), category: 'ZZFISCALCAT', dollar_amount: 98765, dollar_type: 'obligated', visibility: 'unit', unit_id: 'FISCAL' })).status, 201);
    const holder = async (username: string, position: number, permissions: number) => {
      const r = await post(lead.token, '/api/org/roles', { unit_id: 'G8', name: username, position, permissions });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const u = await local.register(username);
      await enroll(local, lead.token, 'G8', u.id);
      assert.equal((await post(lead.token, `/api/org/team/${u.id}/roles`, { role_id: r.body.id, unit_id: 'G8' })).status, 200);
      return (await local.login(username)).body.token as string;
    };
    const brief = (token: string) => post(token, '/api/ai/assist', { workflow: 'command_brief', input: { unit_id: 'G8', from: day(-30), to: day(0) } });
    const sent = async (token: string) => { const before = mock.calls.length; const r = await brief(token); return { status: r.status, sent: mock.calls.slice(before).map((c) => JSON.stringify(c.body.messages)).join(' ') }; };

    const narrow = await sent(await holder('staffbrief', 0, PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.EXPORT_DATA));
    assert.equal(narrow.status, 200);
    assert.ok(!/ZZFISCALCAT|98765/.test(narrow.sent), 'FISCAL’s totals never reach the provider for a reader who does not reach FISCAL');
    assert.equal((await brief(await holder('exportbrief', 20, PERMISSIONS.VIEW_UNIT | PERMISSIONS.EXPORT_DATA))).status, 403, 'Export data alone briefs nothing');
    // Reading FISCAL as its NCO, who may not export there, does not carry FISCAL's totals out under G8's export permission.
    await holder('clerkbrief', 0, PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.EXPORT_DATA);
    const clerk = local.ctx.db.prepare("SELECT id FROM users WHERE username = 'clerkbrief'").get() as { id: string };
    await enroll(local, lead.token, 'FISCAL', clerk.id, 'nco');
    const clerkBrief = await sent((await local.login('clerkbrief')).body.token as string);
    assert.equal(clerkBrief.status, 200);
    assert.ok(!/ZZFISCALCAT|98765/.test(clerkBrief.sent), 'a unit read without its export permission is not briefed');
    const wide = await sent(lead.token);
    assert.equal(wide.status, 200);
    assert.match(wide.sent, /ZZFISCALCAT/, 'the unit’s leader’s brief rolls up the units beneath');
  } finally { await local.close(); mock.close(); }
});

test('a unit report leaves as a file only with the export permission in every unit it reads', async () => {
  const role = await app.call('POST', '/api/org/roles', { token: op.token, body: { unit_id: 'G8', name: 'Staff Exporter', position: 0, permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.EXPORT_DATA } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const u = await app.register('fiscalclerk');
  await enroll(app, op.token, 'G8', u.id);
  assert.equal((await app.call('POST', `/api/org/team/${u.id}/roles`, { token: op.token, body: { role_id: role.body.id, unit_id: 'G8' } })).status, 200);
  await enroll(app, op.token, 'FISCAL', u.id, 'nco');
  const token = (await app.login('fiscalclerk')).body.token as string;
  const report = (unit: string, format?: string) => app.call('GET', `/api/report-center/${format ? 'export' : 'run'}?type=activity&subject=unit&unit_id=${unit}&period=all${format ? `&format=${format}` : ''}`, { token });

  assert.equal((await report('FISCAL', 'csv')).status, 403, 'FISCAL is read as its NCO, who may not export it');
  const run = await report('G8');
  assert.equal(run.status, 200, run.text.slice(0, 200));
  assert.match(run.text, /ZZFISCAL obligation/, 'the report on G8 reads FISCAL, as the clerk does');
  assert.deepEqual(run.body.files, [], 'so it offers no file');
  for (const format of ['csv', 'pdf', 'json']) {
    const file = await report('G8', format);
    assert.equal(file.status, 403, `${format}: ${file.text.slice(0, 120)}`);
    assert.doesNotMatch(file.text, /ZZFISCAL/);
  }

  const narrow = await app.call('GET', '/api/report-center/export?type=activity&subject=unit&unit_id=G8&period=all&format=csv', { token: reader.token });
  assert.equal(narrow.status, 200, 'a reader of G8 alone exports G8');
  assert.doesNotMatch(narrow.text, /ZZFISCAL/);
  const full = await app.call('GET', '/api/report-center/export?type=activity&subject=unit&unit_id=G8&period=all&format=csv', { token: op.token });
  assert.equal(full.status, 200);
  assert.match(full.text, /ZZFISCAL obligation/, 'the unit’s leader exports the units beneath');
});

test('a personal export holds a task someone else owns only while its read rule gives it: assigned, shared, and not in its owner’s bin', async () => {
  const task = async (title: string) => {
    const r = await app.call('POST', '/api/records/tasks', { token: op.token, body: { title, status: 'active', visibility: 'unit', unit_id: 'FISCAL', assignee_id: kid.id } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };
  const live = await task('ZZLIVE assigned task');
  const binned = await task('ZZBINNED assigned task');
  const up = await app.call('POST', `/api/records/tasks/${binned}/attachments`, { token: op.token, raw: Buffer.from('%PDF-1.4\n% the leader’s own file\n%%EOF\n'), headers: { 'content-type': 'application/pdf', 'x-vantage-filename': 'leader-notes.pdf' } });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal((await app.call('DELETE', `/api/records/tasks/${binned}`, { token: op.token })).status, 200);
  assert.equal((await app.call('GET', `/api/records/tasks/${binned}`, { token: kid.token })).status, 404, 'the bin is its owner’s alone');

  const mine = await app.call('GET', '/api/me/export?format=json', { token: kid.token });
  assert.equal(mine.status, 200, mine.text.slice(0, 200));
  const titles = (mine.body.records.tasks as Array<{ title: string }>).map((t) => t.title);
  assert.ok(titles.includes('ZZLIVE assigned task'), 'a task assigned to them is theirs to keep');
  assert.ok(!titles.includes('ZZBINNED assigned task'), 'one its owner binned is not');
  assert.ok(!(mine.body.attachments as Array<{ original_name: string }>).some((a) => a.original_name === 'leader-notes.pdf'), 'nor its owner’s file');
  assert.ok(live);
});

test('a whole task list longer than its cap keeps the reader’s own open work, in the table’s order, and says how many there were', async () => {
  const capped = await startApp({ VANTAGE_MAX_RECORDS_PER_USER: '10' });
  try {
    const lead = await capped.setupOperator();
    const m = await capped.register('capmarine');
    await enroll(capped, lead.token, 'G8', m.id);
    const marine = { id: m.id, token: (await capped.login('capmarine')).body.token as string };
    const assigned = await capped.call('POST', '/api/records/tasks', { token: lead.token, body: { title: 'ZZMINE assigned to me', status: 'active', visibility: 'unit', unit_id: 'G8', assignee_id: marine.id, due_date: day(60) } });
    assert.equal(assigned.status, 201, JSON.stringify(assigned.body));
    const own = await capped.call('POST', '/api/records/tasks', { token: marine.token, body: { title: 'ZZMINE my own', status: 'active', due_date: day(90) } });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    // Twelve of the unit's shared tasks, due sooner: by the table's order alone they would fill the list.
    const at = new Date().toISOString();
    for (let i = 0; i < 12; i++) {
      capped.ctx.db.prepare("INSERT INTO tasks (id, user_id, unit_id, visibility, title, status, due_date, created_at, updated_at) VALUES (?, ?, 'G8', 'unit', ?, ?, ?, ?, ?)")
        .run(`cap-task-${i}`, lead.id, `Unit task ${i}`, i % 2 ? 'completed' : 'active', day(-20 + i), at, at);
    }

    const list = await capped.call('GET', '/api/records/tasks', { token: marine.token });
    assert.equal(list.status, 200);
    const titles = (list.body as Array<{ title: string }>).map((t) => t.title);
    assert.equal(titles.length, 10);
    assert.ok(titles.includes('ZZMINE assigned to me') && titles.includes('ZZMINE my own'), `Today and Work keep the Marine’s own: ${titles.join(', ')}`);
    assert.equal(list.headers.get('x-vantage-rows'), '10/14', 'and the list says it was cut');
    const due = (list.body as Array<{ due_date: string }>).map((t) => t.due_date);
    assert.deepEqual(due, [...due].sort(), 'still in the table’s order');

    const page = await capped.call('GET', '/api/records/tasks?limit=5&offset=0', { token: marine.token });
    assert.deepEqual((page.body as Array<{ title: string }>).map((t) => t.title), ['Unit task 0', 'Unit task 1', 'Unit task 2', 'Unit task 3', 'Unit task 4'], 'a page asked for is a page of the table’s order');
    assert.equal(page.headers.get('x-vantage-rows'), '5/14');
    const whole = await capped.call('GET', '/api/records/tasks', { token: lead.token });
    assert.equal(whole.headers.get('x-vantage-rows'), '10/13', 'the Marine’s private task is not theirs to count');
    assert.ok((whole.body as Array<{ title: string }>).some((t) => t.title === 'ZZMINE assigned to me'), 'the leader keeps what they assigned');
  } finally {
    await capped.close();
  }
});

test('a delimited file longer than the intake reads says it was cut, as a workbook’s sheet does', async () => {
  const capped = await startApp({ VANTAGE_INTAKE_MAX_ROWS: '5' });
  try {
    const lead = await capped.setupOperator();
    const upload = async (rows: number) => {
      const csv = ['Document Number,Amount', ...Array.from({ length: rows }, (_, i) => `M00264-26-RC-${String(i).padStart(4, '0')},${i + 1}.00`)].join('\n');
      const r = await capped.call('POST', '/api/work/sources', { token: lead.token, raw: Buffer.from(csv), headers: { 'content-type': 'text/csv', 'x-filename': `errors-${rows}.csv`, 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const seen = await capped.call('GET', `/api/work/sources/${r.body.id}`, { token: lead.token });
      assert.equal(seen.status, 200);
      return seen.body.sheets[0] as { rows: number; truncated: boolean };
    };
    const cut = await upload(8);
    assert.equal(cut.rows, 5, 'nine lines, five read');
    assert.equal(cut.truncated, true, 'and the page warns that only the first rows are filed');
    const whole = await upload(3);
    assert.equal(whole.rows, 4);
    assert.equal(whole.truncated, false);
  } finally {
    await capped.close();
  }
});

// EDIPIs: a Unit Instance's trail is read by roles that never see one, and a personal export carries only the owner's

test('the Unit Instance audit trail never shows, matches or exports an EDIPI, whether a card was linked or the feed ran', async () => {
  const local = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  try {
    const lead = await local.setupOperator();
    const rivera = await local.register('rivera');
    await enroll(local, lead.token, 'G8', rivera.id);
    const aud = await local.register('auditor');
    await enroll(local, lead.token, 'G8', aud.id);
    assert.equal((await local.call('POST', '/api/orgs/G8/roles', { token: lead.token, body: { user_id: aud.id, role: 'auditor' } })).status, 201);
    const token = (await local.login('auditor')).body.token as string;
    assert.equal((await local.call('POST', '/api/orgs/G8/personnel/link', { token: lead.token, body: { user_id: rivera.id, edipi: '9876543210' } })).status, 200);
    const feed = (rows: string, extra = '') => local.call('POST', `/api/orgs/G8/personnel/sync?source=MCTFS&apply=1${extra}`, { token: lead.token, raw: Buffer.from(`DoD ID,Last,First,Grade,PMOS,Status\n${rows}`), headers: { 'content-type': 'text/plain' } });
    assert.equal((await feed('9876543210,Marine,Rivera,Cpl,0311,Active\n5550001111,Nobody,Pat,LCpl,0311,Active')).status, 200);
    assert.equal((await feed('9876543210,Marine,Rivera,Sgt,0311,Active\n5550001111,Nobody,Pat,LCpl,0311,Separated', '&confirm_separations=1')).status, 200);
    // Words of any other action that carry an EDIPI, as a note someone typed might.
    audit(local.ctx, { actor_id: lead.id, action: 'unit_settings_updated', org_id: 'G8', subject_id: rivera.id, detail: 'Rivera moved; card 9876543210 noted' });

    const page = await local.call('GET', '/api/orgs/G8/audit', { token });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    const rows = page.body.rows as Array<Record<string, unknown>>;
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ['personnel_link', 'personnel_sync_update', 'personnel_separated']) assert.ok(actions.has(a), `the trail holds ${a}`);
    // An entry's id is a record's id, hex that may hold ten digits in a row by chance: ten digits on their own is an EDIPI.
    assert.deepEqual(rows.filter((r) => WHOLE_EDIPI.test(String(r.entity_id ?? '')) || WHOLE_EDIPI.test(String(r.detail ?? ''))).map((r) => r.action), [], 'no entry shows an EDIPI');
    assert.ok(!/9876543210|5550001111/.test(JSON.stringify(rows)), 'and neither card’s number is anywhere in the page');
    assert.match(String(rows.find((r) => r.action === 'personnel_link')!.detail), /••••••3210/, 'a linked card shows as the screen masks it');
    assert.match(String(rows.find((r) => r.action === 'unit_settings_updated')!.detail), /card ••••••3210 noted/);
    // Nor is a whole EDIPI, or part of one, confirmed by which entries a search brings back.
    for (const q of ['9876543210', '5550001111', '98765', '43210']) {
      const search = await local.call('GET', `/api/orgs/G8/audit?q=${q}`, { token });
      assert.equal(search.status, 200);
      assert.deepEqual(search.body.rows, [], `a search for ${q} matches nothing`);
    }
    // The entries are still found by what they are: a card link by the person's name, the note by its action.
    const byName = await local.call('GET', `/api/orgs/G8/audit?q=${encodeURIComponent('rivera')}`, { token });
    assert.ok((byName.body.rows as Array<{ action: string }>).some((r) => r.action === 'personnel_link'), 'a card link is found by the Marine’s name');
    const byAction = await local.call('GET', '/api/orgs/G8/audit?q=unit_settings_updated', { token });
    assert.equal(byAction.body.rows.length, 1);
    const csv = await local.call('GET', '/api/orgs/G8/audit/export?format=csv', { token });
    assert.equal(csv.status, 200);
    assert.ok(!/9876543210|5550001111/.test(csv.text), 'nor does the downloaded trail carry one');
  } finally { await local.close(); }
});

const CAC_SECRET = 'proxy-secret-proxy-secret-proxy-secret';
const CAC_USER = readFileSync(new URL('../fixtures/cac-user.pem', import.meta.url), 'utf8'); // SAN 1234567890@mil (synthetic)

test('a personal export names other people by rank and name where their username is their card’s EDIPI', async () => {
  const local = await startApp({ CAC_MODE: 'proxy', CAC_PROXY_SECRET: CAC_SECRET, CAC_AUTO_PROVISION: 'true', VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  try {
    const lead = await local.setupOperator();
    const sync = await local.call('POST', '/api/orgs/G8/personnel/sync?source=MCTFS&apply=1', { token: lead.token, raw: Buffer.from('DoD ID,Last,First,Grade,RUC,Status\n1234567890,Avery,Jordan,Sgt,G8,Active'), headers: { 'content-type': 'text/plain' } });
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    const card = await local.call('POST', '/api/auth/cac', { headers: { 'x-client-cert': encodeURIComponent(CAC_USER), 'x-client-verify': 'SUCCESS', 'x-cac-proxy-secret': CAC_SECRET } });
    assert.equal(card.status, 200, JSON.stringify(card.body));
    const sergeant = local.ctx.db.prepare("SELECT id, username FROM users WHERE edipi = '1234567890'").get() as { id: string; username: string };
    assert.equal(sergeant.username, 'edipi-1234567890', 'a card-provisioned account is named by its EDIPI');

    const marine = await local.register('plainmarine');
    await enroll(local, lead.token, 'G8', marine.id);
    const marineToken = (await local.login('plainmarine')).body.token as string;
    assert.equal((await local.call('PUT', `/api/org/units/G8/members/${marine.id}`, { token: lead.token, body: { supervisor_id: sergeant.id } })).status, 200);
    assert.equal((await local.call('GET', `/api/org/team/${sergeant.id}/personnel`, { token: lead.token })).status, 200);

    for (const [who, token] of [['the Marine', marineToken], ['their leader', lead.token]] as const) {
      assert.equal((await local.call('POST', '/api/auth/sudo', { token, body: { password: PASSWORD } })).status, 200);
      const exported = await local.call('GET', '/api/me/export?format=json', { token });
      assert.equal(exported.status, 200, exported.text.slice(0, 200));
      assert.ok(!exported.text.includes('1234567890'), `${who}’s export carries no other person’s EDIPI`);
      if (who === 'the Marine') assert.deepEqual(exported.body.personnel.records.map((r: { supervisor: string }) => r.supervisor), ['Sgt Avery, Jordan'], 'the supervisor is named as the screen names them');
    }
  } finally { await local.close(); }
});

test('a personal export gives the Marine where they acted from, never the address of anyone who acted on them', async () => {
  const local = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100', TRUST_PROXY: 'loopback' });
  try {
    const lead = await local.setupOperator();
    const marine = await local.register('ipmarine');
    await enroll(local, lead.token, 'G8', marine.id);
    const marineToken = (await local.login('ipmarine')).body.token as string;
    const entry = await local.call('POST', '/api/records/activities', { token: marineToken, body: { title: 'Shared entry', date: day(-1), visibility: 'unit', unit_id: 'G8' } });
    assert.equal(entry.status, 201);
    const away = { 'x-forwarded-for': '203.0.113.77' };
    assert.equal((await local.call('GET', `/api/records/activities/${entry.body.id}`, { token: lead.token, headers: away })).status, 200);
    assert.equal((await local.call('GET', `/api/org/team/${marine.id}/personnel`, { token: lead.token, headers: away })).status, 200);

    assert.equal((await local.call('POST', '/api/auth/sudo', { token: marineToken, body: { password: PASSWORD } })).status, 200);
    const json = await local.call('GET', '/api/me/export?format=json', { token: marineToken });
    assert.equal(json.status, 200);
    const trail = json.body.audit_trail as Array<{ actor: string; action: string; ip: string | null }>;
    assert.ok(trail.some((e) => e.actor !== 'me' && e.action === 'view_record'), 'the leader’s look at the entry is in the Marine’s trail');
    assert.deepEqual(trail.filter((e) => e.actor !== 'me' && e.ip != null), [], 'with no address');
    assert.ok(trail.some((e) => e.actor === 'me' && e.ip != null), 'the Marine’s own entries keep theirs');
    assert.ok(!json.text.includes('203.0.113.77'));
    const zip = await local.call('GET', '/api/me/export?format=zip', { token: marineToken, binary: true });
    assert.equal(zip.status, 200);
    assert.ok(!zip.buffer!.includes('203.0.113.77'), 'nor its audit-trail.csv');
  } finally { await local.close(); }
});

// The service archive (POST /api/platform/import): only what this build can hold, with the trail it was exported with

test('a service archive from a newer build, or with its audit trail changed, removed or stripped, is refused and nothing is imported', async () => {
  const source = await startApp();
  try {
    const sourceOp = await source.setupOperator();
    assert.equal((await source.call('POST', '/api/records/activities', { token: sourceOp.token, body: { title: 'Kept', date: day(-3) } })).status, 201);
    const archive = (await source.call('GET', '/api/platform/export', { token: sourceOp.token })).body;
    type Archive = { tables: Record<string, Array<Record<string, unknown>>> };
    const variant = (change: (a: Archive) => void) => { const a = structuredClone(archive) as Archive; change(a); return a; };
    const cases: Array<[string, Archive, RegExp]> = [
      ['from a newer build', variant((a) => { a.tables.meta.find((m) => m.key === 'schema_version')!.value = String(SCHEMA_VERSION + 1); }), /newer than this build/],
      ['with one entry changed', variant((a) => { a.tables.audit_log[1].detail = 'rewritten in the file'; }), /audit trail does not verify/],
      ['with one entry removed', variant((a) => { a.tables.audit_log = a.tables.audit_log.filter((r) => r.action !== 'create'); }), /audit trail does not verify/],
      ['with its trail stripped', variant((a) => { a.tables.audit_log = []; a.tables.meta = a.tables.meta.filter((m) => !['audit_head', 'chain_key'].includes(String(m.key))); }), /holds no audit trail/],
    ];
    for (const [what, body, refusal] of cases) {
      const fresh = await startApp();
      try {
        const freshOp = await fresh.setupOperator();
        const res = await fresh.call('POST', '/api/platform/import', { token: freshOp.token, body });
        assert.equal(res.status, 400, `${what}: ${res.text.slice(0, 200)}`);
        assert.match(String(res.body.error), refusal, what);
        assert.equal((fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 0, `${what}: nothing came in`);
        assert.equal(verifyAuditChain(fresh.ctx).ok, true, `${what}: this host's own trail is as it was`);
      } finally { await fresh.close(); }
    }

    const fresh = await startApp();
    try {
      const freshOp = await fresh.setupOperator();
      const res = await fresh.call('POST', '/api/platform/import', { token: freshOp.token, body: archive });
      assert.equal(res.status, 200, res.text.slice(0, 200));
      assert.equal(verifyAuditChain(fresh.ctx).ok, true, 'the archive as exported comes in, and its trail verifies');
    } finally { await fresh.close(); }
  } finally { await source.close(); }
});

test('an archive is taken only by a fresh instance: one account, one Unit Instance and no record of any kind', async () => {
  const source = await startApp();
  try {
    const sourceOp = await source.setupOperator();
    const archive = (await source.call('GET', '/api/platform/export', { token: sourceOp.token })).body;
    for (const [what, prepare] of [
      ['a training on file', async (t: TestApp, token: string) => { assert.equal((await t.call('POST', '/api/records/trainings', { token, body: { title: 'Annual training', date: day(-5) } })).status, 201); }],
      ['a second Unit Instance', async (t: TestApp, token: string) => { assert.equal((await t.call('POST', '/api/platform/orgs', { token, body: { name: 'Example Command G-1', code: 'G1' } })).status, 201); }],
      ['a document in the queue', async (t: TestApp, token: string) => { assert.equal((await t.call('POST', '/api/work/items', { token, body: { unit_id: 'G8', title: 'Unmatched disbursement', reference: 'SYN-FRESH-1' } })).status, 201); }],
      ['a report draft', async (t: TestApp, token: string) => { assert.equal((await t.call('POST', '/api/studio/reports', { token, body: { title: 'Quarterly input', period_start: day(-30), period_end: day(-1) } })).status, 201); }],
    ] as const) {
      const busy = await startApp();
      try {
        const busyOp = await busy.setupOperator();
        await prepare(busy, busyOp.token);
        const before = (busy.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n;
        const work = () => ['work_items', 'work_events', 'report_drafts'].map((table) => (busy.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
        const held = work();
        const res = await busy.call('POST', '/api/platform/import', { token: busyOp.token, body: archive });
        assert.equal(res.status, 400, `${what}: ${res.text.slice(0, 200)}`);
        assert.match(String(res.body.error), /fresh instance/, what);
        assert.ok((busy.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n >= before, `${what}: its trail is kept`);
        assert.deepEqual(work(), held, `${what}: its queue, case history and drafts are kept`);
      } finally { await busy.close(); }
    }
  } finally { await source.close(); }
});

test('an archive sealed under another secret, from before archives said so, is refused before anything is replaced', async () => {
  const source = await startApp({ VANTAGE_SECRET: 'another-secret-another-secret-another-0009' });
  try {
    const sourceOp = await source.setupOperator();
    assert.equal((await source.call('POST', '/api/records/activities', { token: sourceOp.token, body: { title: 'Elsewhere', date: day(-3) } })).status, 201);
    const archive = (await source.call('GET', '/api/platform/export', { token: sourceOp.token })).body;
    delete archive.key_check;
    const fresh = await startApp();
    try {
      const freshOp = await fresh.setupOperator();
      const res = await fresh.call('POST', '/api/platform/import', { token: freshOp.token, body: archive });
      assert.equal(res.status, 400, res.text.slice(0, 200));
      assert.equal((fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities').get() as { n: number }).n, 0, 'nothing came in');
      assert.equal((fresh.ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE username = 'bolger'").get() as { n: number }).n, 1, 'its own account is still there');
      assert.equal((await fresh.call('POST', '/api/records/activities', { token: freshOp.token, body: { title: 'Still running', date: day(-1) } })).status, 201, 'and it carries on');
      assert.equal(verifyAuditChain(fresh.ctx).ok, true, 'with its own trail intact');
    } finally { await fresh.close(); }
  } finally { await source.close(); }
});

test('a settings change refused for its metrics changes nothing else either, so nothing is in force that is neither saved nor in the trail', async () => {
  const local = await startApp();
  try {
    const lead = await local.setupOperator();
    const was = local.ctx.runtime.attachmentsEnabled;
    const edits = () => (local.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'edit_configuration'").get() as { n: number }).n;
    const before = edits();
    const res = await local.call('PUT', '/api/platform/runtime', { token: lead.token, body: { attachmentsEnabled: !was, metrics: { ...local.ctx.runtime.metrics, value_types: [{ key: 'x', label: 'X', summable: false }] } } });
    assert.equal(res.status, 400, res.text.slice(0, 200));
    assert.equal(local.ctx.runtime.attachmentsEnabled, was, 'the setting beside the refused metrics is not in force');
    assert.equal(edits(), before);
  } finally { await local.close(); }
});

test('moving a unit under another parent says where it sat before, in the trail', async () => {
  const local = await startApp();
  try {
    const lead = await local.setupOperator();
    for (const [name, short] of [['Alpha', 'ALPHA'], ['Bravo', 'BRAVO'], ['Team One', 'T1']]) {
      assert.equal((await local.call('POST', '/api/org/units', { token: lead.token, body: { name, short_name: short, parent_id: short === 'T1' ? 'ALPHA' : 'G8' } })).status, 201);
    }
    assert.equal((await local.call('PUT', '/api/org/units/T1', { token: lead.token, body: { parent_id: 'BRAVO' } })).status, 200);
    const entry = local.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'edit_unit' AND entity_id = 'T1' ORDER BY seq DESC LIMIT 1").get() as { detail: string };
    assert.match(entry.detail, /parent_id: ALPHA → BRAVO/);
  } finally { await local.close(); }
});

test('the audit log is append-only from every start, even for a database copied without its triggers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-'));
  try {
    const path = join(dir, 'vantage.db');
    const first = openDatabase(path);
    first.exec('DROP TRIGGER audit_log_no_update; DROP TRIGGER audit_log_no_delete;');
    first.close();
    const again = openDatabase(path);
    try {
      const triggers = (again.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
      assert.deepEqual(triggers, ['audit_log_no_delete', 'audit_log_no_update']);
    } finally { again.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a restore across a secret change seals the stored secrets again, so the service needs no previous secret afterwards', async () => {
  const OLD = 'old-secret-old-secret-old-secret-0001';
  const NEW = 'new-secret-new-secret-new-secret-0002';
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-restore-'));
  try {
    const path = join(dir, 'vantage.db');
    const backupFile = join(dir, 'nightly.db');
    const env = { ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false' };
    const live = await startApp({ VANTAGE_DB: path, VANTAGE_SECRET: OLD });
    const lead = await live.setupOperator();
    live.ctx.db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(encryptSecret(OLD, 'JBSWY3DPEHPK3PXP'), lead.id);
    execFileSync(process.execPath, ['scripts/backup.ts', backupFile], { env: { ...env, VANTAGE_SECRET: OLD }, stdio: 'pipe' });
    await live.close();

    const ran = spawnSync(process.execPath, ['scripts/restore.ts', 'REPLACE-DATABASE', '--from', backupFile, '--by', 'bolger', '--reason', 'Host rebuilt under the new secret'],
      { env: { ...env, VANTAGE_RESTORE: '1', VANTAGE_SECRET: NEW, VANTAGE_SECRET_PREVIOUS: OLD }, encoding: 'utf8' });
    assert.equal(ran.status, 0, ran.stderr);
    const db = new Database(path, { readonly: true });
    try {
      const sealed = (db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(lead.id) as { totp_secret: string }).totp_secret;
      assert.equal(decryptSecret(NEW, sealed), 'JBSWY3DPEHPK3PXP', 'the authenticator opens under the current secret alone');
    } finally { db.close(); }
    // The service starts under the current secret alone, and the trail holds the rotation the restore made.
    const ctx = createContext(loadConfig({ NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_PUBLIC_URL: 'http://localhost:5173', VANTAGE_SECRET: NEW } as NodeJS.ProcessEnv));
    try {
      const rotations = ctx.db.prepare("SELECT actor_id, detail FROM audit_log WHERE action = 'secret_rotated'").all() as Array<{ actor_id: string | null; detail: string }>;
      assert.equal(rotations.length, 1, JSON.stringify(rotations));
      assert.equal(rotations[0].actor_id, lead.id, 'by the Lead Vantage Administrator who authorized the restore');
      assert.match(rotations[0].detail, /^VANTAGE_SECRET changed with the restore: the audit chain key wrapped under it, [1-9]\d* stored secrets? sealed again$/);
      assert.equal(verifyAuditChain(ctx).ok, true);
    } finally { ctx.db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a browser backup that fails before it leaves takes its copy with it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-backup-'));
  const scratch = join(dir, 'tmp');
  mkdirSync(scratch);
  const previous = process.env.TMPDIR;
  const app = await startApp({ VANTAGE_DB: join(dir, 'vantage.db') });
  try {
    const lead = await app.setupOperator();
    process.env.TMPDIR = scratch;
    // The trail refuses the backup's entry, as a locked or full database would, after the copy is drawn.
    app.ctx.db.exec("CREATE TEMP TRIGGER gate_refuse_backup BEFORE INSERT ON audit_log WHEN NEW.action = 'backup' BEGIN SELECT RAISE(ABORT, 'refused for the gate'); END");
    const refused = await app.call('GET', '/api/platform/backup', { token: lead.token, binary: true });
    assert.equal(refused.status, 500);
    assert.deepEqual(readdirSync(scratch), [], 'no copy of the database is left where it was drawn');
    app.ctx.db.exec('DROP TRIGGER gate_refuse_backup');
    assert.equal((await app.call('GET', '/api/platform/backup', { token: lead.token, binary: true })).status, 200, 'and the next one leaves');
  } finally {
    if (previous === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previous;
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the database, its write-ahead log and its directory are the service’s alone, whatever the umask', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-perm-'));
  const previous = process.umask(0o022);
  try {
    const path = join(dir, 'data', 'vantage.db');
    const db = openDatabase(path);
    try {
      db.prepare("INSERT INTO meta (key, value) VALUES ('gate_probe', '1')").run();
      for (const file of [path, `${path}-wal`, `${path}-shm`]) assert.equal(statSync(file).mode & 0o777, 0o600, file);
      assert.equal(statSync(join(dir, 'data')).mode & 0o777, 0o700);
    } finally { db.close(); }
  } finally { process.umask(previous); rmSync(dir, { recursive: true, force: true }); }
});

test('a change of VANTAGE_SECRET is in the trail, once, with what it sealed again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-rotate-'));
  const path = join(dir, 'vantage.db');
  const OLD = 'old-secret-old-secret-old-secret-0001';
  const NEW = 'new-secret-new-secret-new-secret-0002';
  const start = (env: Record<string, string>) => createContext(loadConfig({
    NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: path, VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_PUBLIC_URL: 'http://localhost:5173', ...env,
  } as NodeJS.ProcessEnv));
  const rotations = (ctx: ReturnType<typeof start>) => (ctx.db.prepare("SELECT actor_id, detail FROM audit_log WHERE action = 'secret_rotated'").all() as Array<{ actor_id: string | null; detail: string }>);
  try {
    const first = start({ VANTAGE_SECRET: OLD });
    first.db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, totp_secret, created_at, updated_at) VALUES ('u1', 'avery', '', 'Jordan', 'Avery', ?, '2026-10-01', '2026-10-01')`).run(encryptSecret(OLD, 'JBSWY3DPEHPK3PXP'));
    assert.deepEqual(rotations(first), [], 'a first start rotates nothing');
    first.db.close();
    const rotating = start({ VANTAGE_SECRET: NEW, VANTAGE_SECRET_PREVIOUS: OLD });
    assert.deepEqual(rotations(rotating), [{ actor_id: null, detail: 'VANTAGE_SECRET changed: the audit chain key wrapped under it, 1 stored secret sealed again' }]);
    assert.equal(verifyAuditChain(rotating).ok, true);
    rotating.db.close();
    const again = start({ VANTAGE_SECRET: NEW, VANTAGE_SECRET_PREVIOUS: OLD });
    assert.equal(rotations(again).length, 1, 'a start with nothing left to seal writes nothing');
    again.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Step-up on Unit Instance authority (ADR-0040): the unit routes ask what the Unit Manager console asks

/** A Unit Instance with a Lead Unit Manager who leads it, a Unit Manager who does not, and Marines in DISB beneath G8. */
async function instanceWithUnitManager() {
  const app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
  const lead = await app.setupOperator();
  assert.equal((await post(lead.token, '/api/org/units', { name: 'Disbursing', short_name: 'DISB', code: 'disb', parent_id: 'G8' })).status, 201);
  const manager = await app.register('unitmanager');
  await enroll(app, lead.token, 'G8', manager.id);
  assert.equal((await post(lead.token, '/api/orgs/G8/roles', { user_id: manager.id, role: 'admin' })).status, 201);
  const signedIn = await app.login('unitmanager');
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
  manager.token = signedIn.body.token;
  const marine = await app.register('rifleman');
  await enroll(app, lead.token, 'DISB', marine.id);
  const other = await app.register('newjoin');
  await enroll(app, lead.token, 'G8', other.id);
  /** Every sign-in confirms the person for ten minutes; this ends that window, as time would. */
  const unconfirm = (userId: string) => app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL WHERE user_id = ?').run(userId);
  return { app, post, lead, manager, marine, other, unconfirm };
}

test('a Unit Manager who has not confirmed it is them names no unit leader and removes no Marine through the unit routes, as the console refuses them; a Unit Leader still needs no confirmation', async () => {
  const { app, post, lead, manager, marine, other, unconfirm } = await instanceWithUnitManager();
  try {
    unconfirm(manager.id);
    const named = await post(manager.token, '/api/org/units/DISB/owner', { user_id: marine.id });
    assert.equal(named.status, 403, JSON.stringify(named.body));
    assert.equal(named.body.code, 'sudo_required');
    const removed = await app.call('DELETE', `/api/org/units/DISB/members/${marine.id}`, { token: manager.token });
    assert.equal(removed.status, 403, JSON.stringify(removed.body));
    assert.equal(removed.body.code, 'sudo_required');
    // The console refuses the same person for the same change.
    assert.equal((await app.call('DELETE', `/api/orgs/G8/members/${marine.id}`, { token: manager.token })).body?.code, 'sudo_required');
    const owner = app.ctx.db.prepare("SELECT owner_user_id FROM units WHERE id = 'DISB'").get() as { owner_user_id: string };
    assert.equal(owner.owner_user_id, lead.id, 'nobody new leads DISB');
    assert.ok(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE unit_id = 'DISB' AND user_id = ?").get(marine.id), 'the Marine is still in DISB');

    assert.equal((await post(manager.token, '/api/auth/sudo', { password: PASSWORD })).status, 200);
    assert.equal((await post(manager.token, '/api/org/units/DISB/owner', { user_id: marine.id })).status, 200);
    assert.equal((app.ctx.db.prepare("SELECT owner_user_id FROM units WHERE id = 'DISB'").get() as { owner_user_id: string }).owner_user_id, marine.id);

    // The Unit Leader acts on the chain of command, unconfirmed: enrolling and removing a Marine in the unit they lead.
    // Handing DISB on ended their sessions, so they sign in again first.
    lead.token = (await app.login('bolger')).body.token;
    unconfirm(lead.id);
    const enrolled = await post(lead.token, '/api/org/units/G8/members', { user_id: other.id, role_id: 'G8:nco' });
    assert.ok(enrolled.status === 201 || enrolled.status === 200, JSON.stringify(enrolled.body));
    const gone = await app.call('DELETE', `/api/org/units/G8/members/${other.id}`, { token: lead.token });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
  } finally { await app.close(); }
});

test('every unit change a Unit Manager makes on Unit Instance authority asks them to confirm it is them first, and nothing changes until they do', async () => {
  const { app, post, lead, manager, marine, other, unconfirm } = await instanceWithUnitManager();
  try {
    // What the changes need to find before they ask: a unit to archive, a responsibility, an invitation, a join code, a role.
    assert.equal((await post(lead.token, '/api/org/units', { name: 'Temporary', short_name: 'TMP', code: 'tmp', parent_id: 'G8' })).status, 201);
    const responsibility = await post(lead.token, `/api/org/units/DISB/members/${marine.id}/responsibilities`, { title: 'Safety NCO' });
    assert.equal(responsibility.status, 201, JSON.stringify(responsibility.body));
    const invite = await post(lead.token, '/api/org/units/DISB/invites', { first_name: 'Pending', last_name: 'Invitee' });
    assert.equal(invite.status, 201, JSON.stringify(invite.body));
    const code = await post(lead.token, '/api/org/units/DISB/join-codes', {});
    assert.equal(code.status, 201, JSON.stringify(code.body));
    const role = await post(lead.token, '/api/org/roles', { unit_id: 'DISB', name: 'Paying Agent', position: 1, permissions: PERMISSIONS.VIEW_UNIT });
    assert.equal(role.status, 201, JSON.stringify(role.body));
    assert.equal((await post(lead.token, `/api/org/team/${marine.id}/roles`, { role_id: role.body.id, unit_id: 'DISB' })).status, 200);

    const calls: Array<[string, string, unknown?]> = [
      ['POST', '/api/org/units', { name: 'Sweep Section', short_name: 'SWP', code: 'swp', parent_id: 'DISB' }],
      ['PUT', '/api/org/units/DISB', { name: 'Disbursing Office' }],
      ['DELETE', '/api/org/units/TMP'],
      ['POST', '/api/org/units/DISB/owner', { user_id: marine.id }],
      ['POST', '/api/org/units/DISB/members', { user_id: other.id }],
      ['POST', '/api/org/units/DISB/members/by-username', { username: 'nobody-by-that-name', mode: 'add' }],
      ['PUT', `/api/org/units/DISB/members/${marine.id}`, { billet: 'Clerk' }],
      ['POST', `/api/org/units/DISB/members/${marine.id}/responsibilities`, { title: 'Fire Warden' }],
      ['POST', `/api/org/responsibilities/${responsibility.body.id}/end`, {}],
      ['POST', '/api/org/units/DISB/personnel/bulk', { items: [{ user_id: marine.id, unit_id: 'DISB' }], action: 'checked_in', value: today() }],
      ['POST', '/api/org/units/DISB/message', { subject: 'Formation', body: 'Formation at 0700.' }],
      ['POST', `/api/org/units/DISB/members/${marine.id}/move`, { to: 'G8' }],
      ['DELETE', `/api/org/units/DISB/members/${marine.id}`],
      ['POST', '/api/org/units/DISB/invites', { first_name: 'New', last_name: 'Join' }],
      ['DELETE', `/api/org/invites/${invite.body.id}`],
      ['POST', '/api/org/roles', { unit_id: 'DISB', name: 'Sweep Role', position: 1, permissions: 0 }],
      ['PUT', `/api/org/roles/${role.body.id}`, { name: 'Paying Agent Officer' }],
      ['DELETE', `/api/org/roles/${role.body.id}`],
      ['POST', `/api/org/team/${marine.id}/roles`, { role_id: 'DISB:nco', unit_id: 'DISB' }],
      ['DELETE', `/api/org/team/${marine.id}/roles/${encodeURIComponent(role.body.id)}`],
      ['PUT', `/api/org/team/${marine.id}/profile`, { first_name: 'Changed' }],
      ['POST', '/api/org/units/DISB/join-codes', {}],
      ['DELETE', `/api/org/units/DISB/join-codes/${code.body.id}`],
    ];
    // Every change the route inventory says asks on Unit Instance authority is here.
    const pattern = (path: string) => new RegExp(`^${path.replace(/:\w+/g, '[^/]+')}$`);
    const asking = PRIVILEGED_ROUTES.filter((r) => r.stepUp === 'instance_authority');
    for (const r of asking) assert.ok(calls.some(([m, p]) => m === r.method && pattern(r.path).test(p)), `${r.method} ${r.path} is tried`);
    assert.equal(calls.length, asking.length);

    const tables = (app.ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('audit_log', 'sessions', 'product_events', 'meta') ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const snapshot = () => Object.fromEntries(tables.map((t) => [t, JSON.stringify(app.ctx.db.prepare(`SELECT * FROM "${t}"`).all())]));
    unconfirm(manager.id);
    const before = snapshot();
    for (const [method, path, body] of calls) {
      const res = await app.call(method, path, { token: manager.token, body });
      assert.equal(res.status, 403, `${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
      assert.equal(res.body?.code, 'sudo_required', `${method} ${path}: ${JSON.stringify(res.body)}`);
    }
    const after = snapshot();
    assert.deepEqual(tables.filter((t) => before[t] !== after[t]), [], 'nothing changed');

    // Confirmed, a change goes through; a dry run of a bulk change never asked.
    assert.equal((await post(manager.token, '/api/auth/sudo', { password: PASSWORD })).status, 200);
    assert.equal((await post(manager.token, '/api/org/units/DISB/message', { subject: 'Formation', body: 'Formation at 0700.' })).status, 200);
    unconfirm(manager.id);
    const preview = await post(manager.token, '/api/org/units/DISB/personnel/bulk', { items: [{ user_id: marine.id, unit_id: 'DISB' }], action: 'checked_in', value: today(), dry_run: true });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
  } finally { await app.close(); }
});

test('a Unit Leader is not asked to rename the unit they lead, and is asked to end a Unit Instance role, their own too, or to move their unit under a parent they do not lead', async () => {
  const { app, post, lead, manager, other, unconfirm } = await instanceWithUnitManager();
  try {
    // The founder leads G8 and is its Lead Unit Manager. Taking a Unit Manager out of their last unit ends that role,
    // which rests on the instance, never on leading the unit.
    assert.equal((await post(lead.token, '/api/orgs/G8/roles', { user_id: other.id, role: 'admin' })).status, 201);
    unconfirm(lead.id);
    const removed = await app.call('DELETE', `/api/org/units/G8/members/${other.id}`, { token: lead.token });
    assert.equal(removed.status, 403, JSON.stringify(removed.body));
    assert.equal(removed.body.code, 'sudo_required');
    assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(other.id), 'they are still a Unit Manager');
    assert.equal((await post(lead.token, '/api/auth/sudo', { password: PASSWORD })).status, 200);
    assert.equal((await app.call('DELETE', `/api/org/units/G8/members/${other.id}`, { token: lead.token })).status, 200);
    assert.equal(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(other.id), undefined);

    // A Unit Manager named to lead DISB renames it unasked, though the page sends its parent with the name.
    await enroll(app, lead.token, 'DISB', manager.id);
    assert.equal((await post(lead.token, '/api/org/units/DISB/owner', { user_id: manager.id })).status, 200);
    manager.token = (await app.login('unitmanager')).body.token;
    unconfirm(manager.id);
    const renamed = await app.call('PUT', '/api/org/units/DISB', { token: manager.token, body: { name: 'Disbursing Office', parent_id: 'G8' } });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    // Moving it under a unit they reach only as a Unit Manager asks.
    lead.token = (await app.login('bolger')).body.token;
    const tmp = await post(lead.token, '/api/org/units', { name: 'Temporary', short_name: 'TMP', code: 'tmp', parent_id: 'G8' });
    assert.equal(tmp.status, 201, JSON.stringify(tmp.body));
    const under = await app.call('PUT', '/api/org/units/DISB', { token: manager.token, body: { name: 'Disbursing Office', parent_id: tmp.body.id } });
    assert.equal(under.status, 403, JSON.stringify(under.body));
    assert.equal(under.body.code, 'sudo_required');
    // A parent named any way but by its id is refused before either check, never read as that unit.
    for (const parent_id of [[tmp.body.id], { id: tmp.body.id }, 7]) {
      const odd = await app.call('PUT', '/api/org/units/DISB', { token: manager.token, body: { name: 'Disbursing Office', parent_id } });
      assert.equal(odd.status, 400, JSON.stringify(odd.body));
      const made = await post(manager.token, '/api/org/units', { name: 'Odd Section', short_name: 'ODD', code: 'odd', parent_id });
      assert.equal(made.status, 400, JSON.stringify(made.body));
    }
    assert.equal((app.ctx.db.prepare("SELECT parent_id FROM units WHERE id = 'DISB'").get() as { parent_id: string }).parent_id, 'G8');
    assert.equal(app.ctx.db.prepare("SELECT 1 FROM units WHERE id = 'odd'").get(), undefined);

    // Their own role too: they lead the team they make beneath DISB, and archiving it, the last unit they serve in
    // here, takes them out of the instance and ends their Unit Manager role, which leading a unit never gave.
    const team = await post(manager.token, '/api/org/units', { name: 'Cashiers', short_name: 'CSH', code: 'csh', parent_id: 'DISB' });
    assert.equal(team.status, 201, JSON.stringify(team.body));
    app.ctx.db.prepare("DELETE FROM unit_members WHERE user_id = ? AND unit_id IN ('G8', 'DISB')").run(manager.id);
    manager.token = (await app.login('unitmanager')).body.token;
    unconfirm(manager.id);
    const archived = await app.call('DELETE', `/api/org/units/${team.body.id}`, { token: manager.token });
    assert.equal(archived.status, 403, JSON.stringify(archived.body));
    assert.equal(archived.body.code, 'sudo_required');
    assert.ok(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(manager.id), 'they are still a Unit Manager');
    assert.equal((await post(manager.token, '/api/auth/sudo', { password: PASSWORD })).status, 200);
    assert.equal((await app.call('DELETE', `/api/org/units/${team.body.id}`, { token: manager.token })).status, 200);
    assert.equal(app.ctx.db.prepare("SELECT 1 FROM org_roles WHERE org_id = 'G8' AND user_id = ?").get(manager.id), undefined);
  } finally { await app.close(); }
});

test('full unit authority from a role below a Unit Manager’s place does not stand in for confirming it is them, since whom they outrank comes from the instance', async () => {
  const { app, post, lead, manager, marine, unconfirm } = await instanceWithUnitManager();
  try {
    const role = async (name: string, position: number, permissions: number, userId: string) => {
      const made = await post(lead.token, '/api/org/roles', { unit_id: 'DISB', name, position, permissions });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      assert.equal((await post(lead.token, `/api/org/team/${userId}/roles`, { role_id: made.body.id, unit_id: 'DISB' })).status, 200);
    };
    await enroll(app, lead.token, 'DISB', manager.id);
    await role('Deputy', 50, PERMISSIONS.ADMINISTRATOR, manager.id);
    await role('Senior Clerk', 60, PERMISSIONS.VIEW_UNIT, marine.id);
    manager.token = (await app.login('unitmanager')).body.token;
    unconfirm(manager.id);
    // Removing the Senior Clerk needs a place above 60: the Deputy role alone does not give it, the Unit Manager role does.
    const removed = await app.call('DELETE', `/api/org/units/DISB/members/${marine.id}`, { token: manager.token });
    assert.equal(removed.status, 403, JSON.stringify(removed.body));
    assert.equal(removed.body.code, 'sudo_required');
    assert.ok(app.ctx.db.prepare("SELECT 1 FROM unit_members WHERE unit_id = 'DISB' AND user_id = ?").get(marine.id), 'the Marine is still in DISB');
    assert.equal((await post(manager.token, '/api/auth/sudo', { password: PASSWORD })).status, 200);
    assert.equal((await app.call('DELETE', `/api/org/units/DISB/members/${marine.id}`, { token: manager.token })).status, 200);
  } finally { await app.close(); }
});

// Session ends and password step-up in the audit trail (ADR-0040)

test('confirming it is them with a password is in the audit trail, naming the session it confirmed, and a wrong password is not', async () => {
  const app = await startApp();
  try {
    const lead = await app.setupOperator();
    const entries = () => app.ctx.db.prepare("SELECT actor_id, entity, entity_id, subject_id FROM audit_log WHERE action = 'password_step_up'").all() as Array<Record<string, string>>;
    const wrong = await app.call('POST', '/api/auth/sudo', { token: lead.token, body: { password: 'not-the-password-at-all' } });
    assert.equal(wrong.status, 403);
    assert.deepEqual(entries(), []);
    assert.equal((await app.call('POST', '/api/auth/sudo', { token: lead.token, body: { password: PASSWORD } })).status, 200);
    const current = (await app.call('GET', '/api/me/sessions', { token: lead.token })).body.sessions.find((s: { current: boolean }) => s.current).id;
    assert.deepEqual(entries(), [{ actor_id: lead.id, entity: 'sessions', entity_id: current, subject_id: lead.id }]);
  } finally { await app.close(); }
});

test('signing out one session from the sessions list is in the trail under its id, and signing out this one there is a sign-out', async () => {
  const app = await startApp();
  try {
    const lead = await app.setupOperator();
    const second = (await app.login('bolger')).body.token as string;
    const list = (await app.call('GET', '/api/me/sessions', { token: second })).body.sessions as Array<{ id: string; current: boolean }>;
    const other = list.find((s) => !s.current)!.id;
    const mine = list.find((s) => s.current)!.id;
    // Each sign-in named its session. (Setting the service up writes an entry of its own about the platform.)
    const signIns = (app.ctx.db.prepare("SELECT entity, entity_id, detail FROM audit_log WHERE action IN ('setup', 'login') AND entity IS NOT 'platform' ORDER BY seq").all() as Array<Record<string, string>>);
    assert.deepEqual(signIns.map((e) => [e.entity, e.entity_id]), [['sessions', other], ['sessions', mine]]);
    assert.equal(signIns[1].detail, 'password', 'the sign-in detail is the method alone');

    assert.equal((await app.call('DELETE', `/api/me/sessions/${other}`, { token: second })).status, 200);
    const revoked = app.ctx.db.prepare("SELECT actor_id, entity, entity_id, subject_id FROM audit_log WHERE action = 'session_revoked'").all();
    assert.deepEqual(revoked, [{ actor_id: lead.id, entity: 'sessions', entity_id: other, subject_id: lead.id }]);
    assert.equal((await app.call('GET', '/api/me', { token: lead.token })).status, 401, 'the other session is over');

    const out = await app.call('DELETE', `/api/me/sessions/${mine}`, { token: second });
    assert.equal(out.status, 200);
    assert.equal(out.body.current, true);
    const logout = app.ctx.db.prepare("SELECT actor_id, entity, entity_id, detail FROM audit_log WHERE action = 'logout'").all();
    assert.deepEqual(logout, [{ actor_id: lead.id, entity: 'sessions', entity_id: mine, detail: 'from the sessions list' }]);
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'session_revoked'").get() as { n: number }).n, 1, 'this session is not counted as revoked too');
  } finally { await app.close(); }
});

test('a session the limit pushes out, one that runs out on a request and one the prune finds are each in the trail once, under its id, by the service', async () => {
  const app = await startApp({ VANTAGE_MAX_SESSIONS: '2' });
  try {
    const lead = await app.setupOperator();
    const ids = () => (app.ctx.db.prepare('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at').all(lead.id) as Array<{ id: string }>).map((s) => s.id);
    const first = ids()[0];
    const second = (await app.login('bolger')).body.token as string;
    assert.equal(ids().length, 2);
    const third = (await app.login('bolger')).body.token as string;
    assert.ok(!ids().includes(first), 'the oldest session went');
    const ended = (action: string) => app.ctx.db.prepare('SELECT actor_id, entity, entity_id, subject_id, detail FROM audit_log WHERE action = ? ORDER BY seq').all(action) as Array<Record<string, string | null>>;
    assert.deepEqual(ended('session_evicted'), [{ actor_id: null, entity: 'sessions', entity_id: first.slice(0, 12), subject_id: lead.id, detail: 'limit of 2 sessions' }]);

    // Idle past its deadline: the next request on it finds it over, once.
    const [secondId, thirdId] = ids();
    app.ctx.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), secondId);
    assert.equal((await app.call('GET', '/api/me', { token: second })).status, 401);
    assert.equal((await app.call('GET', '/api/me', { token: second })).status, 401);
    assert.deepEqual(ended('session_expired'), [{ actor_id: null, entity: 'sessions', entity_id: secondId.slice(0, 12), subject_id: lead.id, detail: 'idle' }]);

    // Past its absolute limit and found by the prune.
    app.ctx.db.prepare('UPDATE sessions SET absolute_expires_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), thirdId);
    pruneSessions(app.ctx);
    pruneSessions(app.ctx);
    assert.deepEqual(ended('session_expired').slice(1), [{ actor_id: null, entity: 'sessions', entity_id: thirdId.slice(0, 12), subject_id: lead.id, detail: 'absolute limit reached' }]);
    assert.equal((await app.call('GET', '/api/me', { token: third })).status, 401);
    assert.equal(ended('session_expired').length, 2);
    // Found only after both deadlines passed, it is put down to the one it passed first.
    const fourth = (await app.login('bolger')).body.token as string;
    const fourthId = ids().find((s) => s !== thirdId && s !== secondId)!;
    app.ctx.db.prepare('UPDATE sessions SET expires_at = ?, absolute_expires_at = ? WHERE id = ?').run(new Date(Date.now() - 120_000).toISOString(), new Date(Date.now() - 60_000).toISOString(), fourthId);
    assert.equal((await app.call('GET', '/api/me', { token: fourth })).status, 401);
    assert.deepEqual(ended('session_expired').slice(2).map((e) => [e.entity_id, e.detail]), [[fourthId.slice(0, 12), 'idle']]);
    assert.equal(verifyAuditChain(app.ctx).ok, true);
  } finally { await app.close(); }
});

// Settings in range, and mail to the relay over TLS only (ADR-0040)

const TEST_ENV = { NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: ':memory:', VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_PUBLIC_URL: 'http://localhost:5173' };
const MCEN_ENV = {
  NODE_ENV: 'production', VANTAGE_TEST: '', VANTAGE_SECRET: 's'.repeat(40), VANTAGE_SETUP_TOKEN: 't'.repeat(30), VANTAGE_DEPLOYMENT_PROFILE: 'mcen',
  CAC_MODE: 'proxy', CAC_PROXY_SECRET: 'p'.repeat(40), VANTAGE_AUDIT_SYSLOG: 'tls://siem.example.mil:6514',
  VANTAGE_APP_URL: 'https://vantage.example.mil', VANTAGE_PUBLIC_URL: '', VANTAGE_SITE_URL: '', VANTAGE_CONSOLE_URL: '', VANTAGE_ADMIN_URL: '',
};
const refusal = (env: Record<string, string>) => { try { loadConfig(env as NodeJS.ProcessEnv); return null; } catch (e) { return (e as Error).message; } };

test('a security setting that is negative, a fraction, written as an exponent or hex, or past its range stops the start and names it, on every profile', () => {
  const bad: Array<[string, string]> = [
    ['VANTAGE_IDLE_MINUTES', '-5'], ['VANTAGE_IDLE_MINUTES', '1.5'], ['VANTAGE_IDLE_MINUTES', '1e3'], ['VANTAGE_IDLE_MINUTES', '0x10'], ['VANTAGE_IDLE_MINUTES', '0'],
    ['VANTAGE_SESSION_HOURS', '1e20'], ['VANTAGE_LOCKOUT_MINUTES', '1e20'], ['VANTAGE_LOCKOUT_ATTEMPTS', '2.5'], ['VANTAGE_SUDO_MINUTES', '-10'],
    ['VANTAGE_MAX_SESSIONS', '0'], ['VANTAGE_ATTACHMENT_MAX_BYTES', '-1'], ['VANTAGE_PBKDF2_ITERATIONS', '600000.5'], ['VANTAGE_DEMO_TTL_HOURS', '500'],
    ['VANTAGE_BACKUP_MAX_AGE_HOURS', '0'], ['VANTAGE_MUTATIONS_PER_15_MINUTES', '1e12'], ['VANTAGE_STAFF_IDLE_MINUTES', '-1'],
  ];
  for (const base of [TEST_ENV, MCEN_ENV]) {
    for (const [name, value] of bad) {
      const message = refusal({ ...base, [name]: value });
      assert.ok(message, `${name}=${value} was accepted`);
      assert.match(message!, new RegExp(`^${name} must be a whole number from`), `${name}=${value}: ${message}`);
    }
  }
  const ok = loadConfig({ ...MCEN_ENV, VANTAGE_IDLE_MINUTES: '15', VANTAGE_LOCKOUT_MINUTES: ' 30 ', VANTAGE_LOCKOUT_ATTEMPTS: '5' } as NodeJS.ProcessEnv);
  assert.deepEqual([ok.sessions.idleMinutes, ok.security.lockoutMinutes, ok.security.lockoutAttempts], [15, 30, 5]);
  // An older name is read only when its new name is not set, so a value the new name replaces stops nothing.
  const renamed = loadConfig({ ...MCEN_ENV, VANTAGE_STAFF_IDLE_MINUTES: '5', VANTAGE_OPERATOR_IDLE_MINUTES: '2.5' } as NodeJS.ProcessEnv);
  assert.equal(renamed.sessions.operatorIdleMinutes, 5);
  assert.equal(loadConfig({ ...MCEN_ENV, VANTAGE_OPERATOR_IDLE_MINUTES: '7' } as NodeJS.ProcessEnv).sessions.operatorIdleMinutes, 7);
  assert.match(refusal({ ...MCEN_ENV, VANTAGE_OPERATOR_IDLE_MINUTES: '2.5' }) ?? '', /^VANTAGE_OPERATOR_IDLE_MINUTES must be/);
});

/** A relay that offers no STARTTLS and keeps everything it is sent, in clear text. */
async function plainRelay() {
  const { createServer } = await import('node:net');
  const seen: string[] = [];
  const server = createServer((sock) => {
    let data = false;
    sock.write('220 relay.example.mil ESMTP\r\n');
    sock.on('data', (buf) => {
      const text = buf.toString('utf8');
      seen.push(text);
      if (data) { if (/\r\n\.\r\n$/.test(text)) { data = false; sock.write('250 queued\r\n'); } return; }
      for (const line of text.split('\r\n').filter(Boolean)) {
        if (/^EHLO/i.test(line)) sock.write('250-relay.example.mil\r\n250 SIZE 10000000\r\n');
        else if (/^STARTTLS/i.test(line)) sock.write('454 TLS not available\r\n');
        else if (/^DATA/i.test(line)) { data = true; sock.write('354 go ahead\r\n'); }
        else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as { port: number }).port, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('on MCEN a reset link never goes to a mail relay that will not start TLS, and an SMTP_URL that sets its own TLS terms stops the start', async () => {
  const relay = await plainRelay();
  const app = await startApp({ VANTAGE_DEPLOYMENT_PROFILE: 'mcen', VANTAGE_SELF_REGISTRATION: '', VANTAGE_EMAIL_PROVIDER: 'smtp', SMTP_URL: `smtp://127.0.0.1:${relay.port}`, VANTAGE_EMAIL_ALLOWED_DOMAINS: 'example.mil' });
  try {
    const sent = await app.ctx.mailer.send({ to: 'marine@example.mil', subject: 'Reset your password', text: 'Reset link: https://vantage.example.mil/reset?token=SECRET-RESET-TOKEN', html: '<p>SECRET-RESET-TOKEN</p>', kind: 'reset' });
    assert.equal(sent.ok, false, 'the message is not sent');
    const heard = relay.seen.join('');
    assert.ok(!heard.includes('SECRET-RESET-TOKEN'), 'the relay never received the link');
    assert.ok(!/^(MAIL FROM|RCPT TO|DATA)/im.test(heard), 'nothing past the greeting was sent in the clear');
    assert.equal((app.ctx.db.prepare("SELECT status FROM email_log WHERE kind = 'reset'").get() as { status: string }).status, 'failed');
  } finally { await app.close(); await relay.close(); }

  const smtp = { ...MCEN_ENV, VANTAGE_EMAIL_PROVIDER: 'smtp', VANTAGE_EMAIL_ALLOWED_DOMAINS: 'example.mil' };
  assert.equal(refusal({ ...smtp, SMTP_URL: 'smtp://relay.example.mil:587' }), null);
  assert.equal(refusal({ ...smtp, SMTP_URL: 'smtps://mailer:pa55@relay.example.mil:465' }), null);
  for (const url of ['', 'http://relay.example.mil', 'not a url', 'smtp://relay.example.mil:25?ignoreTLS=true', 'smtp://relay.example.mil?requireTLS=false', 'smtps://relay.example.mil?tls.rejectUnauthorized=false', 'smtp://relay.example.mil?secure=false', 'smtp://relay.example.mil?TLS.minVersion=TLSv1']) {
    const message = refusal({ ...smtp, SMTP_URL: url });
    assert.ok(message?.startsWith('VANTAGE_DEPLOYMENT_PROFILE=mcen refuses:'), `${JSON.stringify(url)} was accepted`);
    assert.match(message!, /SMTP_URL/);
  }
  // Elsewhere the URL is taken as written: the commercial site sends through its provider over HTTPS.
  assert.equal(refusal({ ...TEST_ENV, VANTAGE_EMAIL_PROVIDER: 'smtp', SMTP_URL: 'smtp://relay.example.com:25?ignoreTLS=true' }), null);
});

test('an SMTP_URL whose sign-in holds a % that starts no escape stops the start and says how to write it, and a workbook retention of 0 still keeps them', async () => {
  const { tlsOnlyTransport } = await import('../../server/services/email.ts');
  const smtp = { ...MCEN_ENV, VANTAGE_EMAIL_PROVIDER: 'smtp', VANTAGE_EMAIL_ALLOWED_DOMAINS: 'example.mil' };
  const message = refusal({ ...smtp, SMTP_URL: 'smtps://mailer:50%off@relay.example.mil:465' });
  assert.match(message ?? '', /SMTP_URL has a % in its user name or password/);
  assert.equal(refusal({ ...smtp, SMTP_URL: 'smtps://mailer:50%25off@relay.example.mil:465' }), null);
  assert.deepEqual(tlsOnlyTransport('smtps://mailer:50%25off@relay.example.mil:465').auth, { user: 'mailer', pass: '50%off' });
  assert.doesNotThrow(() => tlsOnlyTransport('smtps://mailer:50%off@relay.example.mil:465'), 'the transport never throws on what the start would refuse');
  // 0 keeps uploaded workbooks for good.
  assert.equal(refusal({ ...MCEN_ENV, VANTAGE_INTAKE_RETAIN_DAYS: '0' }), null);
  assert.equal(loadConfig({ ...TEST_ENV, VANTAGE_INTAKE_RETAIN_DAYS: '0' } as NodeJS.ProcessEnv).intake.retainDays, 0);
});

test('a mail relay that accepts the connection and says nothing is given up on in seconds, and one that greets may be quiet while it scans', async (t) => {
  const { createServer } = await import('node:net');
  const { createMailer, relayTransport, tlsOnlyTransport } = await import('../../server/services/email.ts');
  const limits = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 120_000 };
  const { connectionTimeout, greetingTimeout, socketTimeout } = tlsOnlyTransport('smtp://relay.example.mil:587');
  assert.deepEqual({ connectionTimeout, greetingTimeout, socketTimeout }, limits);
  const outside = (query: string) => {
    const options = relayTransport(`smtp://relay.example.com:25${query}`).options as Partial<typeof limits>;
    return { connectionTimeout: options.connectionTimeout, greetingTimeout: options.greetingTimeout, socketTimeout: options.socketTimeout };
  };
  assert.deepEqual(outside(''), limits);
  assert.deepEqual(outside('?socketTimeout=5000'), { ...limits, socketTimeout: 5000 }, 'one limit in the address leaves the others as they are');
  assert.equal(relayTransport('smtp:relay.example.com').options.host, 'relay.example.com', 'an address the settings take without its slashes names the same relay');
  // The connection limit runs on through the greeting, so an address that names only a longer greeting gets room for it.
  assert.deepEqual(outside('?greetingTimeout=60000'), { ...limits, connectionTimeout: 75_000, greetingTimeout: 60_000 });
  assert.deepEqual(outside('?greetingTimeout=60000&connectionTimeout=20000'), { ...limits, connectionTimeout: 20_000, greetingTimeout: 60_000 }, 'a connection limit in the address wins');
  assert.equal(outside('?greetingTimeout=2147483647').connectionTimeout, 2_147_483_647, 'the longest wait a timer holds; past it a timer fires at once');
  assert.equal(outside('?greetingTimeout=soon').connectionTimeout, 15_000, 'a greeting that is no number adds nothing');
  // An address that names no relay still stops the start, as it did: nothing is guessed from it.
  assert.throws(() => relayTransport('relay.example.com:25'));
  const held: Array<{ destroy: () => void }> = [];
  const silent = createServer((sock) => { held.push(sock); sock.on('error', () => {}); });
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
  const url = `smtp://127.0.0.1:${(silent.address() as { port: number }).port}`;
  const app = await startApp({ VANTAGE_EMAIL_PROVIDER: 'smtp', SMTP_URL: url });
  try {
    // Outside MCEN the address's own settings are kept, and win over these limits.
    assert.deepEqual(relayTransport(`${url}?ignoreTLS=true&connectionTimeout=900&greetingTimeout=400&tls.rejectUnauthorized=false`).options, { ...relayTransport(url).options, ignoreTLS: true, connectionTimeout: 900, greetingTimeout: 400, tls: { rejectUnauthorized: false } });
    // The clock is wound by hand, so fifteen seconds take none: twenty are allowed, and the library's own limit is thirty.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const turn = () => new Promise<void>((r) => { setImmediate(r); });
    const start = async (email: { requireTls: boolean; smtpUrl: string }) => {
      const mailer = createMailer({ ...app.ctx.config, email: { ...app.ctx.config.email, ...email } }, app.ctx.db);
      const before = held.length;
      let sent: { ok: boolean } | null = null;
      void mailer.send({ to: 'pat.example@example.mil', subject: 'Invitation', text: 'Join', html: '<p>Join</p>', kind: 'invite' }).then((r) => { sent = r; });
      while (held.length === before) await turn();
      /** What came of the message once this many more seconds have gone by: null while the relay is still waited for. */
      return async (seconds: number) => {
        for (let second = 0; second < seconds && !sent; second += 1) { for (let i = 0; i < 20; i += 1) await turn(); t.mock.timers.tick(1000); }
        for (let i = 0; i < 20 && !sent; i += 1) await turn();
        return sent as { ok: boolean } | null;
      };
    };
    for (const requireTls of [false, true]) {
      const after = await start({ requireTls, smtpUrl: url });
      assert.equal((await after(20))?.ok, false, `given up on within twenty seconds (TLS required: ${requireTls})`);
    }
    // A relay whose address allows it a minute to greet is given the minute, and no more.
    const after = await start({ requireTls: false, smtpUrl: `${url}?greetingTimeout=60000` });
    assert.equal(await after(50), null, 'still waited for at fifty seconds');
    assert.equal((await after(20))?.ok, false, 'given up on after its minute');
    assert.deepEqual(app.ctx.db.prepare("SELECT status FROM email_log WHERE kind = 'invite'").pluck().all(), ['failed', 'failed', 'failed']);
  } finally {
    t.mock.timers.reset();
    for (const sock of held) sock.destroy();
    await app.close();
    await new Promise<void>((r) => silent.close(() => r()));
  }
});

// Database copies and restores (ADR-0040)

test('every copy of the database is its owner’s alone from its first page, the script’s new directory too, and a copy that fails leaves nothing', async () => {
  const previous = process.umask(0o022);
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-copies-'));
  try {
    const db = openDatabase(join(dir, 'data', 'vantage.db'));
    db.exec('CREATE TABLE gate_filler (b BLOB)');
    const fill = db.prepare('INSERT INTO gate_filler VALUES (randomblob(4000))');
    for (let i = 0; i < 600; i += 1) fill.run();
    // Watched while SQLite writes it, page by page: never readable by anyone else.
    const dest = join(dir, 'copy.db');
    const seen = new Set<string>();
    let done = false;
    const watch = () => { for (const f of [dest, `${dest}-journal`]) if (existsSync(f)) seen.add(`${basename(f)} ${(statSync(f).mode & 0o777).toString(8)}`); if (!done) setImmediate(watch); };
    setImmediate(watch);
    await backupDatabase(db, dest);
    done = true;
    assert.ok([...seen].some((m) => m.startsWith('copy.db ')), 'the copy was watched');
    for (const m of seen) assert.match(m, / 600$/, m);
    const copy = new Database(dest, { readonly: true });
    assert.equal(copy.pragma('quick_check', { simple: true }), 'ok');
    copy.close();
    const failed = join(dir, 'failed.db');
    await assert.rejects(backupDatabase({ backup: async () => { throw new Error('disk full'); } }, failed), /disk full/);
    assert.equal(existsSync(failed), false);
    db.close();

    // A database SQLite cannot read through is copied as its bytes, owner-only before the first, whatever the source's mode.
    const loose = join(dir, 'loose.db');
    writeFileSync(loose, Buffer.alloc(3 << 20, 1), { mode: 0o644 });
    chmodSync(loose, 0o644);
    const bytes = join(dir, 'bytes.db');
    copyFilePrivate(loose, bytes);
    assert.equal((statSync(bytes).mode & 0o777).toString(8), '600', 'copyFile would have given it the source’s 644');
    assert.ok(readFileSync(bytes).equals(readFileSync(loose)), 'every byte came');
    assert.throws(() => copyFilePrivate(join(dir, 'missing.db'), join(dir, 'never.db')));
    assert.equal(existsSync(join(dir, 'never.db')), false, 'a copy that fails leaves nothing');
    // Copied while this process holds the database locked, as a restore does, the lock holds until the caller lets go.
    const locked = join(dir, 'locked.db');
    const holder = new Database(locked);
    holder.exec('CREATE TABLE t (x)');
    holder.pragma('locking_mode = EXCLUSIVE');
    holder.exec('BEGIN EXCLUSIVE');
    holder.exec('COMMIT');
    const write = () => spawnSync(process.execPath, ['-e', `const D = require('better-sqlite3'); try { new D(${JSON.stringify(locked)}, { timeout: 0 }).exec('INSERT INTO t VALUES (1)'); console.log('written'); } catch (e) { console.log(e.code); }`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(write(), 'SQLITE_BUSY', 'locked before the copy');
    const keepOpen: number[] = [];
    copyFilePrivate(locked, join(dir, 'locked-copy.db'), keepOpen);
    assert.equal(keepOpen.length, 1);
    assert.equal(write(), 'SQLITE_BUSY', 'and still locked after it');
    holder.close();
    for (const fd of keepOpen) closeSync(fd);
    assert.equal(write(), 'written', 'until it is let go');

    // The backup script makes the directory it is given the service account’s alone.
    const env = { ...process.env, VANTAGE_DB: join(dir, 'data', 'vantage.db') };
    const nightly = join(dir, 'backups', 'nightly', 'vantage.db');
    execFileSync(process.execPath, ['scripts/backup.ts', nightly], { env, stdio: 'pipe' });
    assert.equal((statSync(nightly).mode & 0o777).toString(8), '600');
    assert.equal((statSync(join(dir, 'backups', 'nightly')).mode & 0o777).toString(8), '700');
  } finally { process.umask(previous); rmSync(dir, { recursive: true, force: true }); }

  // Nothing copies the database any other way.
  const sources = ['server', 'scripts'].flatMap((root) => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith('.ts')).map((f) => join(f.parentPath, f.name)));
  const direct = sources.filter((f) => /\.backup\(|copyFileSync|\bcpSync|VACUUM\s+INTO/i.test(readFileSync(f, 'utf8')
    .replace(/export async function backupDatabase[\s\S]*?\n\}\n/, '').replace(/export function copyDatabaseInto[\s\S]*?\n\}\n/, '')));
  assert.deepEqual(direct, [], 'database copies go through backupDatabase, copyDatabaseInto or copyFilePrivate');
});

test('a backup that names no database is this one’s only when the trail here holds its newest entry, so another database’s is refused and never takes this one’s name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-gate-unnamed-'));
  try {
    const live = join(dir, 'vantage.db');
    const other = join(dir, 'other.db');
    const own = join(dir, 'own.db');
    // Another database with a longer trail, named nothing, as a build before databases were named left it.
    const b = await startApp({ VANTAGE_DB: other });
    const bop = await b.setupOperator();
    for (let i = 0; i < 40; i += 1) audit(b.ctx, { actor_id: bop.id, action: 'backup', entity: 'database', detail: `filler ${i}` });
    b.ctx.db.prepare("DELETE FROM meta WHERE key = 'database_id'").run();
    await b.close();
    // This database, with a shorter trail of its own, and a copy of it named nothing.
    const a = await startApp({ VANTAGE_DB: live });
    await a.setupOperator();
    const liveId = metaGet(a.ctx.db, 'database_id');
    await backupDatabase(a.ctx.db, own);
    await a.close();
    const unnamed = new Database(own);
    unnamed.prepare("DELETE FROM meta WHERE key = 'database_id'").run();
    unnamed.close();

    const env = { ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: live, VANTAGE_SECRET: 'test-secret-test-secret-test-secret-1234', VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false', VANTAGE_RESTORE: '1' };
    const restore = (from: string, ...extra: string[]) => spawnSync(process.execPath, ['scripts/restore.ts', 'REPLACE-DATABASE', '--from', from, '--by', 'bolger', '--reason', 'Checking which database a backup is of', ...extra], { env, encoding: 'utf8' });
    const refused = restore(other);
    assert.notEqual(refused.status, 0, refused.stdout);
    assert.match(refused.stderr, /another Vantage database than the one here/);
    const named = (file: string) => { const d = new Database(file, { readonly: true }); try { return metaGet(d as never, 'database_id'); } finally { d.close(); } };
    assert.equal(named(live), liveId, 'nothing was replaced');

    // Its own unnamed copy is this database's, and keeps its name.
    const back = restore(own);
    assert.equal(back.status, 0, back.stderr);
    assert.equal(named(live), liveId);

    // Another database's, on purpose: it comes in, and does not take this database's name.
    const anyway = restore(other, '--different-database');
    assert.equal(anyway.status, 0, anyway.stderr);
    assert.notEqual(named(live), liveId);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A file keeps what its scan said (ADR-0040)

test('a file keeps what the malware scan said of it, clean or kept without a verdict, in the answer, the list, the trail and the personal export', async () => {
  const { fakeClamd } = await import('./helpers.ts');
  const { buildPersonalExport } = await import('../../server/services/personalExport.ts');
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(40, 7), Buffer.from('0000000049454e44ae426082', 'hex')]);
  const upload = async (app: TestApp, token: string, record: string, name: string, bytes: Buffer) =>
    app.call('POST', `/api/records/activities/${record}/attachments`, { token, raw: bytes, headers: { 'content-type': 'image/png', 'x-vantage-filename': name } });
  const clamd = await fakeClamd();
  const scanned = await startApp({ VANTAGE_CLAMD: clamd.address });
  const unscanned = await startApp();
  const unreachable = await startApp({ VANTAGE_CLAMD: 'tcp://127.0.0.1:1' });
  try {
    for (const [app, expected] of [[scanned, 'clean'], [unscanned, 'skipped'], [unreachable, 'skipped']] as const) {
      const lead = await app.setupOperator();
      const record = await app.call('POST', '/api/records/activities', { token: lead.token, body: { title: 'Reconciled the ULO list', visibility: 'private' } });
      const added = await upload(app, lead.token, record.body.id, 'proof.png', PNG);
      assert.equal(added.status, 201, JSON.stringify(added.body));
      assert.equal(added.body.scan_status, expected, 'the answer says');
      const listed = await app.call('GET', `/api/records/activities/${record.body.id}/attachments`, { token: lead.token });
      assert.equal(listed.body.attachments[0].scan_status, expected, 'the list says');
      const logged = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'upload_attachment' ORDER BY seq DESC").get() as { detail: string };
      assert.ok(logged.detail.endsWith(`; scan ${expected}`), logged.detail);
      const exported = buildPersonalExport(app.ctx, lead.id, { attachments: false }) as unknown as { attachments: Array<{ id: string; scan_status: string }> };
      assert.equal(exported.attachments.find((a) => a.id === added.body.id)?.scan_status, expected, 'the personal export says');
    }
  } finally { await scanned.close(); await unscanned.close(); await unreachable.close(); clamd.close(); }
});

test('a case closed or reopened from its row, or closed with an action, is in the trail as one closed from its stage is, and sending the same state again adds nothing', async () => {
  const made = await app.call('POST', '/api/work/items', { token: op.token, body: { title: 'Close me out from the row', unit_id: 'G8', visibility: 'unit' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id as string;
  const trail = () => app.ctx.db.prepare("SELECT action, actor_id, unit_id, detail FROM audit_log WHERE entity = 'work_items' AND entity_id = ? AND action IN ('work_closed', 'work_reopened') ORDER BY seq").all(id)
    .map((r) => ({ ...(r as object) }));
  const patch = (body: Record<string, unknown>) => app.call('PATCH', `/api/work/items/${id}`, { token: op.token, body });

  assert.equal((await patch({ state: 'resolved' })).status, 200);
  assert.deepEqual(trail(), [{ action: 'work_closed', actor_id: op.id, unit_id: 'G8', detail: 'resolved' }]);
  assert.equal((await patch({ state: 'resolved' })).status, 200);
  assert.equal(trail().length, 1, 'the same closed state again closes nothing');
  assert.equal((await patch({ state: 'in_progress' })).status, 200);
  assert.deepEqual(trail().at(-1), { action: 'work_reopened', actor_id: op.id, unit_id: 'G8', detail: 'researching' });
  assert.equal((await patch({ state: 'not_applicable' })).status, 200);
  assert.deepEqual(trail().at(-1), { action: 'work_closed', actor_id: op.id, unit_id: 'G8', detail: 'not_applicable' });
  assert.equal((await patch({ state: 'open' })).status, 200);
  assert.equal(trail().length, 4);

  const action = await app.call('POST', `/api/work/items/${id}/actions`, { token: op.token, body: { kind: 'worked', note: 'Cleared with the vendor', resolve: true } });
  assert.equal(action.status, 201, JSON.stringify(action.body));
  assert.equal(action.body.item.state, 'resolved');
  assert.deepEqual(trail().at(-1), { action: 'work_closed', actor_id: op.id, unit_id: 'G8', detail: 'resolved' });
  const again = await app.call('POST', `/api/work/items/${id}/actions`, { token: op.token, body: { kind: 'noted', note: 'Filed the receipt', resolve: true } });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(trail().length, 5, 'an action on a case already resolved closes nothing');
  assert.equal(verifyAuditChain(app.ctx).ok, true);
});

test('restoring someone else’s record from the bin names them in the trail, as deleting it does, and the Marine sees it in their own trail', async () => {
  const entry = await app.call('POST', '/api/records/activities', { token: kid.token, body: { title: 'ZZFISCAL restore me', date: day(-1), visibility: 'unit', unit_id: 'FISCAL' } });
  assert.equal(entry.status, 201, JSON.stringify(entry.body));
  const id = entry.body.id as string;
  const row = (action: string) => app.ctx.db.prepare('SELECT actor_id, subject_id FROM audit_log WHERE entity = ? AND entity_id = ? AND action = ? ORDER BY seq DESC LIMIT 1').get('activities', id, action) as { actor_id: string; subject_id: string | null };

  assert.equal((await app.call('DELETE', `/api/records/activities/${id}`, { token: op.token })).status, 200);
  assert.equal((await app.call('POST', `/api/records/activities/${id}/restore`, { token: op.token })).status, 200);
  assert.deepEqual({ ...row('delete') }, { actor_id: op.id, subject_id: kid.id });
  assert.deepEqual({ ...row('restore') }, { actor_id: op.id, subject_id: kid.id }, 'the restore names whose record it was');
  const mine = await app.call('GET', '/api/me/audit', { token: kid.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  const seen = mine.body.rows as Array<{ action: string; entity_id: string }>;
  assert.ok(seen.some((e) => e.action === 'restore' && e.entity_id === id), 'the Marine sees their record was restored');

  // Their own restore names nobody else.
  assert.equal((await app.call('DELETE', `/api/records/activities/${id}`, { token: kid.token })).status, 200);
  assert.equal((await app.call('POST', `/api/records/activities/${id}/restore`, { token: kid.token })).status, 200);
  assert.deepEqual({ ...row('restore') }, { actor_id: kid.id, subject_id: null });
});

test('what a Marine does to a private entry stays out of every unit’s access log, in the Unit Instance trail, and a shared entry’s stays in its unit’s', async () => {
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(40, 7), Buffer.from('0000000049454e44ae426082', 'hex')]);
  const call = (method: string, path: string, body?: unknown, token = kid.token) => app.call(method, path, { token, body });
  const unitLog = async (unit: string) => {
    const log = await app.call('GET', `/api/org/units/${unit}/audit?limit=500`, { token: op.token });
    assert.equal(log.status, 200, JSON.stringify(log.body));
    return log.body.rows as Array<{ action: string; entity: string; entity_id: string; detail: string | null }>;
  };
  const filed = (id: string) => app.ctx.db.prepare('SELECT action, unit_id, org_id FROM audit_log WHERE entity_id = ? ORDER BY seq').all(id).map((r) => ({ ...(r as object) })) as Array<{ action: string; unit_id: string | null; org_id: string | null }>;

  const made = await call('POST', '/api/records/activities', { title: 'ZZPRIVATE counseling notes to self', date: day(-1), visibility: 'private', unit_id: 'FISCAL' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id as string;
  assert.equal(made.body.unit_id, 'FISCAL', 'a private entry still sits in its unit');
  const edited = await call('PUT', `/api/records/activities/${id}`, { ...made.body, title: 'ZZPRIVATE notes, second pass' });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const file = await app.call('POST', `/api/records/activities/${id}/attachments`, { token: kid.token, raw: PNG, headers: { 'content-type': 'image/png', 'x-vantage-filename': 'private.png' } });
  assert.equal(file.status, 201, JSON.stringify(file.body));
  assert.equal((await call('DELETE', `/api/records/activities/${id}/attachments/${file.body.id}`)).status, 200);
  assert.equal((await call('DELETE', `/api/records/activities/${id}`)).status, 200);
  assert.equal((await call('POST', `/api/records/activities/${id}/restore`)).status, 200);
  const moved = await call('POST', `/api/records/activities/${id}/move`, { to: 'trainings', fields: { title: 'ZZPRIVATE course', date: day(-1) } });
  assert.equal(moved.status, 201, JSON.stringify(moved.body));
  const trainingId = moved.body.id as string;

  assert.equal((await app.call('GET', `/api/records/activities/${id}`, { token: op.token })).status, 404, 'the leader cannot open it');
  for (const unit of ['FISCAL', 'G8']) {
    const rows = await unitLog(unit);
    assert.ok(!rows.some((r) => r.entity_id === id || r.entity_id === trainingId || (r.detail || '').includes(id)), `${unit}: nothing about the private entry`);
  }
  const trail = [...filed(id), ...filed(trainingId)];
  assert.deepEqual([...new Set(trail.map((r) => r.action))].sort(), ['create', 'delete', 'delete_attachment', 'edit', 'record_moved', 'restore', 'upload_attachment']);
  assert.ok(trail.every((r) => r.unit_id === null && r.org_id === 'G8'), 'every entry is under its Unit Instance and no unit');

  // A shared entry's are its unit's to read.
  const shared = await call('POST', '/api/records/activities', { title: 'ZZSHARED reconciled the ULO list', date: day(-1), visibility: 'unit', unit_id: 'FISCAL' });
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  assert.ok((await unitLog('FISCAL')).some((r) => r.entity_id === shared.body.id && r.action === 'create'));
  // Made private, what follows is not; what came before stays as it was written.
  assert.equal((await call('PUT', `/api/records/activities/${shared.body.id}`, { ...shared.body, visibility: 'private' })).status, 200);
  assert.equal((await call('DELETE', `/api/records/activities/${shared.body.id}`)).status, 200);
  assert.deepEqual(filed(shared.body.id).map((r) => [r.action, r.unit_id]), [['create', 'FISCAL'], ['edit', null], ['delete', null]]);

  // A counseling a leader writes keeps its unit, as its counselor reads it there; a Marine's own private one does not.
  const { privateEntry } = await import('../../server/services/audit.ts');
  const at = new Date().toISOString();
  const counseling = app.ctx.db.prepare("INSERT INTO counselings (id, user_id, counselor_id, unit_id, visibility, type, date, summary, created_at, updated_at) VALUES (?, ?, ?, 'FISCAL', 'private', 'initial', ?, 'Talked it through.', ?, ?)");
  counseling.run('zz-c-leader', kid.id, op.id, day(-1), at, at);
  counseling.run('zz-c-own', kid.id, null, day(-1), at, at);
  assert.equal(privateEntry(app.ctx, 'counselings', 'zz-c-leader'), false);
  assert.equal(privateEntry(app.ctx, 'counselings', 'zz-c-own'), true);
  assert.equal(privateEntry(app.ctx, 'duties', id), false, 'a duty is always its unit’s');
  assert.equal(privateEntry(app.ctx, '__proto__', id), false);
  assert.equal(verifyAuditChain(app.ctx).ok, true);
});

test('a private contact, thread, workbook, import or report draft stays out of every unit’s access log as a private record does, and so does a duty’s way back to a private activity, which its unit sees leave without its id', async () => {
  const { privateEntry } = await import('../../server/services/audit.ts');
  const call = (method: string, path: string, body?: unknown) => app.call(method, path, { token: kid.token, body });
  const unitLog = async () => {
    const log = await app.call('GET', '/api/org/units/FISCAL/audit?limit=500', { token: op.token });
    assert.equal(log.status, 200, JSON.stringify(log.body));
    return log.body.rows as Array<{ action: string; entity: string; entity_id: string }>;
  };
  const filed = (id: string) => app.ctx.db.prepare('SELECT action, unit_id, detail FROM audit_log WHERE entity_id = ? ORDER BY seq').all(id).map((r) => ({ ...(r as object) })) as Array<{ action: string; unit_id: string | null; detail: string | null }>;

  const contact = await call('POST', '/api/correspondence/contacts', { name: 'ZZ Private Contact', visibility: 'private', unit_id: 'FISCAL' });
  assert.equal(contact.status, 201, JSON.stringify(contact.body));
  const thread = await call('POST', '/api/correspondence/threads', { subject: 'ZZ private follow-up', visibility: 'private', unit_id: 'FISCAL' });
  assert.equal(thread.status, 201, JSON.stringify(thread.body));
  assert.equal((await call('POST', `/api/correspondence/threads/${thread.body.id}/state`, { state: 'resolved' })).status, 200);
  const draft = await call('POST', '/api/studio/reports', { title: 'ZZ private draft', period_start: day(-30), period_end: day(-1), unit_id: 'FISCAL', visibility: 'private' });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const rows = await unitLog();
  for (const r of [contact.body.id, thread.body.id, draft.body.id]) assert.ok(!rows.some((x) => x.entity_id === r), `${r} is not in the unit's log`);
  assert.deepEqual(filed(thread.body.id).map((r) => [r.action, r.unit_id]), [['create_thread', null], ['thread_state', null]]);

  // Every kind of thing a Marine can keep private is decided the same way: a workbook and its import, a message by its
  // thread, a revision by its draft.
  const at = new Date().toISOString();
  const db = app.ctx.db;
  db.prepare("INSERT INTO source_files (id, user_id, unit_id, visibility, filename, content_type, kind, byte_size, sha256, content, created_at) VALUES ('zz-src', ?, 'FISCAL', 'private', 'mine.csv', 'text/csv', 'delimited', 1, 'x', x'00', ?)").run(kid.id, at);
  db.prepare("INSERT INTO import_jobs (id, source_file_id, user_id, unit_id, visibility, sheet_name, created_at, updated_at) VALUES ('zz-job', 'zz-src', ?, 'FISCAL', 'private', 'Sheet1', ?, ?)").run(kid.id, at, at);
  db.prepare("INSERT INTO thread_messages (id, thread_id, direction, created_at) VALUES ('zz-msg', ?, 'inbound', ?)").run(thread.body.id, at);
  db.prepare("INSERT INTO report_revisions (id, report_id, revision, title, period_start, period_end, created_by, created_at) VALUES ('zz-rev', ?, 1, 't', ?, ?, ?, ?)").run(draft.body.id, day(-30), day(-1), kid.id, at);
  for (const [table, id] of [['source_files', 'zz-src'], ['import_jobs', 'zz-job'], ['contacts', contact.body.id], ['threads', thread.body.id], ['thread_messages', 'zz-msg'], ['report_drafts', draft.body.id], ['report_revisions', 'zz-rev']]) {
    assert.equal(privateEntry(app.ctx, table, id), true, `${table} kept private`);
  }
  db.prepare("UPDATE threads SET visibility = 'unit' WHERE id = ?").run(thread.body.id);
  assert.equal(privateEntry(app.ctx, 'thread_messages', 'zz-msg'), false, 'a message in a shared thread is its unit’s');

  // A private activity moved to Duty, which is always its unit's, then undone: each end is filed as its own row was.
  db.prepare("INSERT OR IGNORE INTO duty_types (id, org_id, code, name, description, active, created_at, updated_at) VALUES ('zz-dnco', 'G8', 'ZZDN', 'Duty NCO', NULL, 1, ?, ?)").run(at, at);
  const made = await call('POST', '/api/records/activities', { title: 'ZZPRIVATE stood duty', date: day(-2), visibility: 'private', unit_id: 'FISCAL' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const moved = await call('POST', `/api/records/activities/${made.body.id}/move`, { to: 'duties', fields: { duty_type_id: 'zz-dnco', start_time: '0800', end_time: '1600', unit_id: 'FISCAL' } });
  assert.equal(moved.status, 201, JSON.stringify(moved.body));
  assert.equal((await call('POST', `/api/records/duties/${moved.body.id}/undo-move`)).status, 200);
  assert.deepEqual(filed(moved.body.id).map((r) => [r.action, r.unit_id]), [['record_moved', 'FISCAL'], ['record_move_undone', 'FISCAL']], 'the unit sees the duty come and go');
  assert.ok(filed(made.body.id).every((r) => r.unit_id === null), 'the private activity is in no unit’s log');
  assert.deepEqual(filed(moved.body.id).map((r) => r.detail), ['from activities', 'to activities'], 'nor is its id, in the duty’s entries the unit sees');
  assert.deepEqual(filed(made.body.id).map((r) => r.detail).slice(-2), [`to duties ${moved.body.id}`, `from duties ${moved.body.id}`], 'the instance trail links the two');
  // A shared activity moved to a duty in another of its owner's units is seen leaving its own unit.
  const shared = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'ZZSHARED stood duty', date: day(-2), visibility: 'unit', unit_id: 'FISCAL' } });
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  const across = await app.call('POST', `/api/records/activities/${shared.body.id}/move`, { token: op.token, body: { to: 'duties', fields: { duty_type_id: 'zz-dnco', start_time: '0800', end_time: '1600', unit_id: 'G8' } } });
  assert.equal(across.status, 201, JSON.stringify(across.body));
  assert.deepEqual(filed(shared.body.id).map((r) => [r.action, r.unit_id, r.detail]), [['create', 'FISCAL', null], ['record_moved', 'FISCAL', `to duties ${across.body.id}`]]);
  assert.deepEqual(filed(across.body.id).map((r) => [r.action, r.unit_id, r.detail]), [['record_moved', 'G8', `from activities ${shared.body.id}`]]);
  assert.equal(verifyAuditChain(app.ctx).ok, true);
});

test('when a Marine last signed in is on their page for them and those who manage them, never for a leader who only reads their records', async () => {
  const page = async (token: string, id: string) => {
    const r = await app.call('GET', `/api/org/team/${id}`, { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.person as Record<string, unknown>;
  };
  const m = await app.register('plainmember');
  await enroll(app, op.token, 'G8', m.id);
  const member = { id: m.id, token: (await app.login('plainmember')).body.token as string };
  const signedIn = (app.ctx.db.prepare('SELECT last_login_at FROM users WHERE id = ?').get(member.id) as { last_login_at: string | null }).last_login_at;
  assert.ok(signedIn, 'they have signed in');
  assert.equal((await page(member.token, member.id)).last_login_at, signedIn, 'on their own page');
  assert.equal((await page(op.token, member.id)).last_login_at, signedIn, 'to the leader who manages them');
  // A section leader who reads the Marine's page and records, above them, and manages nobody.
  const role = await app.call('POST', '/api/org/roles', { token: op.token, body: { unit_id: 'G8', name: 'Section Reader', position: 10, permissions: PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.VIEW_MEMBER_DETAIL } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  const r = await app.register('sectionreader');
  await enroll(app, op.token, 'G8', r.id);
  assert.equal((await app.call('POST', `/api/org/team/${r.id}/roles`, { token: op.token, body: { role_id: role.body.id, unit_id: 'G8' } })).status, 200);
  const sectionReader = { id: r.id, token: (await app.login('sectionreader')).body.token as string };
  const read = await page(sectionReader.token, member.id);
  assert.equal(read.id, member.id, 'the reader opens the page');
  assert.ok(!('last_login_at' in read) && !('email' in read), 'but learns neither when they signed in nor their email');
  const roster = await app.call('GET', '/api/org/units/G8/personnel', { token: sectionReader.token });
  assert.equal(roster.status, 200, JSON.stringify(roster.body));
  assert.ok(!JSON.stringify(roster.body).includes(signedIn), 'nor from the roster, as before');
});
