import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';
import { REDACTED } from '../../shared/constants.ts';
import { hasOutcome } from '../../shared/writer/facts.ts';
import { aggregateMetrics } from '../../shared/metrics.ts';
import { findDuplicates } from '../../shared/duplicates.ts';
import { strength } from '../../shared/bullets.ts';
import { areasFor, mapAreaToTrack } from '../../shared/evaluationTracks.ts';
import { RECORD_COUNTED, RECORD_LIST_TABLES, type RecordListTable } from '../../shared/recordLists.ts';
import { scopeFor } from '../../server/authz/scope.ts';
import { recordListQuery, recordListWhere, recordPageSql, listOrder, LIST_ORDERS, afterCursor } from '../../server/services/recordLists.ts';

/**
 * The record lists a page at a time (ADR-0032 §1). Each list holds only what its reader may read, decided in SQL before
 * a page is cut; a walk of its pages, in each of its orders, gives every row once, ties and empty dates included; the
 * first page counts the whole filtered list and adds it up as the page always has; and only the page is audited.
 */

type Person = { token: string; id: string };
type R = Record<string, any>;
let app: TestApp;
let op: Person;
/** Reads and counsels section Alpha's Marines; a sergeant, so their entries read in FITREP areas. */
let sgt: Person;
const a: Person[] = [];
/** A Marine of section Bravo, which the sergeant does not read. */
let b: Person;
/** Leads another Unit Instance. */
let g1: Person;

const get = (token: string, path: string) => app.call('GET', path, { token });
const at = '2026-01-05T00:00:00.000Z';
let seq = 0;
const nextId = (prefix: string) => `${prefix}-${String(seq++).padStart(4, '0')}`;

/** A record as the database holds it, put there directly so a test says exactly when it was made and what it says. */
function put(table: RecordListTable, row: R): string {
  const full: R = { id: nextId(table.slice(0, 3)), visibility: 'unit', created_at: at, updated_at: at, ...row };
  const cols = Object.keys(full);
  app.ctx.db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => full[c]));
  return full.id;
}

async function walk(token: string, table: RecordListTable, query = '', limit = 3) {
  const pages: Array<{ rows: R[]; next: string | null; total?: number; total_more?: boolean; summary?: R }> = [];
  let cursor: string | null = null;
  do {
    const res = await get(token, `/api/record/lists/${table}?limit=${limit}${query ? `&${query}` : ''}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    pages.push(res.body);
    cursor = res.body.next;
    assert.ok(pages.length < 500, 'the walk ends');
  } while (cursor);
  return pages;
}
const rowsOf = (pages: Array<{ rows: R[] }>) => pages.flatMap((p) => p.rows);
const idsOf = (pages: Array<{ rows: R[] }>) => rowsOf(pages).map((r) => r.id as string);

/** What the reader may read, by the whole list's contract (GET /api/records/:table), which the paged lists must agree with. */
async function readable(token: string, table: RecordListTable, query = ''): Promise<R[]> {
  const res = await get(token, `/api/records/${table}${query ? `?${query}` : ''}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers.get('x-vantage-rows'), null, 'the oracle is the whole list');
  return res.body;
}

const cmp = (x: unknown, y: unknown) => (x === y ? 0 : (x as string) < (y as string) ? -1 : 1);
type Key = [(r: R) => string | number, 'asc' | 'desc'];
const by = (...keys: Key[]) => (x: R, y: R) => { for (const [f, d] of keys) { const c = cmp(f(x), f(y)); if (c) return d === 'asc' ? c : -c; } return 0; };
const newest: Key[] = [[(r) => r.date ?? '', 'desc'], [(r) => r.created_at, 'desc'], [(r) => r.id, 'desc']];
const ORDER: Record<string, (x: R, y: R) => number> = {
  date: by(...newest),
  value: by([(r) => Number(r.dollar_amount) || 0, 'desc'], ...newest),
  updated: by([(r) => r.updated_at, 'desc'], ...newest),
  project: by([(r) => r.updated_at, 'desc'], [(r) => r.id, 'desc']),
  due: by([(r) => (r.due_date == null ? 1 : 0), 'asc'], [(r) => r.due_date ?? '', 'asc'], [(r) => r.created_at, 'desc'], [(r) => r.id, 'desc']),
  ending: by([(r) => (r.period_end == null ? 1 : 0), 'asc'], [(r) => r.period_end ?? '', 'asc'], [(r) => r.created_at, 'desc'], [(r) => r.id, 'desc']),
};
const orderOf: Record<RecordListTable, string> = { activities: 'date', projects: 'project', tasks: 'due', goals: 'ending', trainings: 'date', awards: 'date', counselings: 'date' };
const sorted = (rows: R[], order: string) => [...rows].sort(ORDER[order]).map((r) => r.id as string);
const auditCount = (actor: string, entity: string) => (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'list_records' AND entity = ?").get(actor, entity) as { n: number }).n;

before(async () => {
  app = await startApp({ VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  op = await app.setupOperator();
  const db = app.ctx.db;
  const unit = db.prepare(`INSERT INTO units (id, code, name, short_name, parent_id, active, created_at) VALUES (?, ?, ?, ?, 'G8', 1, ?)`);
  unit.run('RLA', 'RLA', 'Section Alpha', 'Alpha', at);
  unit.run('RLB', 'RLB', 'Section Bravo', 'Bravo', at);
  sgt = await app.register('rlsgt', { rank_id: 'Sgt', last_name: 'Reyes' });
  await enroll(app, op.token, 'RLA', sgt.id);
  db.prepare(`INSERT INTO roles (id, unit_id, key, name, permissions, position, created_at) VALUES ('RLA:reader', 'RLA', 'reader', 'Section reader', ?, 5, ?)`).run(PERMISSIONS.VIEW_UNIT | PERMISSIONS.VIEW_RECORDS | PERMISSIONS.COUNSEL, at);
  db.prepare(`INSERT INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, 'RLA:reader', 'RLA', ?, ?)`).run(sgt.id, op.id, at);
  for (let i = 0; i < 3; i++) { const m = await app.register(`rla${i}`, { last_name: `Alpha${i}` }); await enroll(app, op.token, 'RLA', m.id); a.push(m); }
  b = await app.register('rlb0', { last_name: 'Bravo' });
  await enroll(app, op.token, 'RLB', b.id);
  const lead = await app.register('rlg1lead');
  assert.equal((await app.call('POST', '/api/platform/orgs', { token: op.token, body: { name: 'Example Command G-1', code: 'G1', owner_user_id: lead.id } })).status, 201);
  g1 = { id: lead.id, token: (await app.login('rlg1lead')).body.token };

  // Activities: section Alpha's shared entries, newest first with ties on the day and the moment, entries with no day,
  // equal and missing amounts; private ones the sergeant may not read; the sergeant's own; Bravo's and another instance's.
  const act = (userId: string, unitId: string, row: R) => put('activities', { user_id: userId, unit_id: unitId, title: 'Reconciled travel claims', ...row });
  for (let i = 0; i < 12; i++) {
    act(a[i % 3].id, 'RLA', {
      date: i % 5 === 4 ? null : `2026-03-${String(20 - (i % 6)).padStart(2, '0')}`, created_at: `2026-03-01T0${i % 3}:00:00.000Z`, updated_at: `2026-04-${String(10 + (i % 4)).padStart(2, '0')}T00:00:00.000Z`,
      title: `Reconciled ${i} travel claims for the battalion`, dollar_amount: i % 4 === 0 ? null : (i % 3) * 1000, dollar_type: i === 7 ? 'reviewed' : null,
      quantity: i % 4 === 0 ? null : 3, result: i % 2 ? 'Closed 3 discrepancies' : (i === 2 ? '   ' : null), category: i % 2 ? 'Finance' : 'Admin',
      eval_area: ['MOS / Mission Accomplishment', 'Leadership', 'Intellect and Wisdom', null, 'Unassigned', 'Basket weaving', ''][i % 7],
    });
  }
  act(a[0].id, 'RLA', { id: 'act-tie-1', date: '2026-03-10', created_at: '2026-03-10T13:00:00.000Z', title: 'Tied entry one' });
  act(a[1].id, 'RLA', { id: 'act-tie-2', date: '2026-03-10', created_at: '2026-03-10T13:00:00.000Z', title: 'Tied entry two' });
  // Two entries that read as the same work, by two Marines; and one 100%_sure of its search.
  act(a[0].id, 'RLA', { id: 'act-dup-1', date: '2026-02-02', title: 'Audited the GTCC accounts', dollar_amount: 250, quantity: 4, created_at: '2026-02-02T01:00:00.000Z' });
  act(a[1].id, 'RLA', { id: 'act-dup-2', date: '2026-02-02', title: 'The GTCC accounts audited', dollar_amount: 250, quantity: 4, created_at: '2026-02-02T02:00:00.000Z' });
  act(a[2].id, 'RLA', { id: 'act-wild', date: '2026-02-03', title: 'Closed 100%_sure items', result: 'All of them' });
  act(a[2].id, 'RLA', { id: 'act-plain', date: '2026-02-04', title: 'Closed 1000 sure items' });
  // Outcomes that hold the field's place, and a short one that says something.
  for (const [i, result] of ['N/A', 'TBD!', '\u2014', 'None denied'].entries()) act(a[i % 3].id, 'RLA', { id: `act-held-${i}`, date: '2026-02-05', title: `Filed ${i + 20} vouchers`, result, category: 'Admin' });
  act(a[0].id, 'RLA', { id: 'act-private', visibility: 'private', date: '2026-03-25', title: 'A private entry' });
  act(sgt.id, 'RLA', { id: 'act-sgt-1', date: '2025-06-01', title: 'Led the audit of 40 files', result: 'Saved $2,000', dollar_amount: 2000, quantity: 40, eval_area: 'Leadership' });
  act(sgt.id, 'RLA', { id: 'act-sgt-2', visibility: 'private', date: '2025-06-02', title: 'Reviewed GTCC accounts', dollar_amount: 100 });
  act(sgt.id, 'RLA', { id: 'act-sgt-dup', date: '2026-02-02', title: 'audited the accounts, GTCC', dollar_amount: 250, quantity: 4, created_at: '2026-02-02T03:00:00.000Z' });
  act(sgt.id, 'RLA', { id: 'act-sgt-binned', visibility: 'private', date: '2025-06-03', title: 'A binned entry', deleted_at: at });
  act(a[0].id, 'RLA', { id: 'act-a0-binned', date: '2025-06-04', title: 'Their binned entry', deleted_at: at });
  act(b.id, 'RLB', { id: 'act-bravo', date: '2026-03-30', title: 'Bravo entry' });
  act(g1.id, 'G1', { id: 'act-g1', date: '2026-03-30', title: 'Another instance entry' });

  put('projects', { id: 'prj-alpha', user_id: a[0].id, unit_id: 'RLA', name: 'Alpha cleanup', updated_at: '2026-03-01T00:00:00.000Z' });
  put('projects', { id: 'prj-tie-1', user_id: a[1].id, unit_id: 'RLA', name: 'Tie one', updated_at: '2026-02-01T00:00:00.000Z' });
  put('projects', { id: 'prj-tie-2', user_id: a[1].id, unit_id: 'RLA', name: 'Tie two', updated_at: '2026-02-01T00:00:00.000Z' });
  put('projects', { id: 'prj-sgt', user_id: sgt.id, unit_id: 'RLA', visibility: 'private', name: 'My own', updated_at: '2026-01-01T00:00:00.000Z' });
  put('projects', { id: 'prj-private', user_id: a[2].id, unit_id: 'RLA', visibility: 'private', name: 'Not theirs', updated_at: '2026-04-01T00:00:00.000Z' });
  put('projects', { id: 'prj-bravo', user_id: b.id, unit_id: 'RLB', name: 'Bravo project', updated_at: '2026-04-01T00:00:00.000Z' });
  app.ctx.db.prepare("UPDATE activities SET project_id = 'prj-alpha' WHERE id IN ('act-dup-1', 'act-dup-2', 'act-private')").run();

  // Tasks: due days, none, ties; open and done; one assigned to the sergeant; filed under a project.
  const task = (userId: string, row: R) => put('tasks', { user_id: userId, unit_id: 'RLA', title: 'A task', status: 'active', priority: 'medium', ...row });
  for (let i = 0; i < 9; i++) task(a[i % 3].id, { due_date: i % 4 === 3 ? null : `2026-05-${String(10 + (i % 3)).padStart(2, '0')}`, created_at: `2026-04-0${(i % 2) + 1}T00:00:00.000Z`, status: i % 3 === 2 ? 'completed' : 'active', project_id: i < 4 ? 'prj-alpha' : null });
  task(a[0].id, { id: 'tsk-to-sgt', assignee_id: sgt.id, due_date: '2026-05-01' });
  task(sgt.id, { id: 'tsk-sgt', visibility: 'private', due_date: '2026-06-01' });
  task(sgt.id, { id: 'tsk-sgt-given', assignee_id: a[0].id, due_date: '2026-06-02' });
  task(a[1].id, { id: 'tsk-private', visibility: 'private', due_date: '2026-05-05' });
  task(b.id, { id: 'tsk-bravo', unit_id: 'RLB', due_date: '2026-05-05' });
  // Shared with the section, filed under a project private to another Marine.
  task(a[1].id, { id: 'tsk-filed-private', project_id: 'prj-private', due_date: '2026-05-06' });

  // Goals: an end or none, ties, active and done.
  const goal = (userId: string, row: R) => put('goals', { user_id: userId, unit_id: 'RLA', title: 'A goal', status: 'active', ...row });
  for (let i = 0; i < 7; i++) goal(a[i % 3].id, { period_end: i % 3 === 0 ? null : `2026-09-${String(10 + (i % 2)).padStart(2, '0')}`, created_at: `2026-01-0${(i % 2) + 1}T00:00:00.000Z`, status: i === 4 ? 'completed' : 'active' });
  goal(sgt.id, { id: 'gol-sgt', visibility: 'private', period_end: '2026-12-31' });
  goal(a[0].id, { id: 'gol-to-sgt', assignee_id: sgt.id, period_end: '2026-07-01' });

  for (let i = 0; i < 6; i++) put('trainings', { user_id: a[i % 3].id, unit_id: 'RLA', title: `Course ${i}`, status: 'completed', date: i === 5 ? null : `2026-02-1${i % 3}`, hours: i * 1.5, ceus: i % 2 ? 0.5 : null, created_at: `2026-02-0${(i % 2) + 1}T00:00:00.000Z` });
  put('trainings', { user_id: sgt.id, unit_id: 'RLA', visibility: 'private', title: 'My course', status: 'completed', date: '2026-01-15', hours: 8, ceus: 1 });
  put('trainings', { user_id: b.id, unit_id: 'RLB', title: 'Bravo course', status: 'completed', date: '2026-01-15', hours: 99 });
  const statuses = ['recommended', 'submitted', 'approved', 'presented', 'presented', 'declined'];
  for (let i = 0; i < 6; i++) put('awards', { user_id: a[i % 3].id, unit_id: 'RLA', name: `Award ${i}`, type: 'loa', status: statuses[i], date: i === 0 ? null : `2026-01-1${i % 2}`, created_at: `2026-01-0${(i % 2) + 1}T00:00:00.000Z` });
  put('awards', { user_id: b.id, unit_id: 'RLB', name: 'Bravo award', type: 'loa', status: 'presented', date: '2026-01-10' });
  const counsel = (row: R) => put('counselings', { unit_id: 'RLA', type: 'performance', summary: 'Talked it through', stage: 'final', ...row });
  counsel({ id: 'cns-for-a0', user_id: a[0].id, counselor_id: sgt.id, date: '2026-02-10' });
  counsel({ id: 'cns-to-sgt', user_id: sgt.id, counselor_id: op.id, date: '2026-02-11' });
  counsel({ id: 'cns-to-sgt-acked', user_id: sgt.id, counselor_id: op.id, date: '2026-02-12', acknowledged_at: at });
  counsel({ id: 'cns-to-sgt-redacted', user_id: sgt.id, counselor_id: op.id, date: '2026-02-12', summary: REDACTED });
  counsel({ id: 'cns-draft', user_id: a[1].id, counselor_id: sgt.id, stage: 'draft', date: null });
  counsel({ id: 'cns-review', user_id: a[2].id, counselor_id: sgt.id, stage: 'review', date: '2026-02-13' });
  counsel({ id: 'cns-own-notes', user_id: a[1].id, counselor_id: null, date: '2026-02-14' });
  counsel({ id: 'cns-others-draft', user_id: a[1].id, counselor_id: op.id, stage: 'draft', date: '2026-02-15' });
  counsel({ id: 'cns-binned-draft', user_id: a[2].id, counselor_id: sgt.id, stage: 'draft', date: '2026-02-16', deleted_at: at });
  counsel({ id: 'cns-bravo', user_id: b.id, unit_id: 'RLB', date: '2026-02-16' });
});
after(async () => { await app.close(); });

test('every list, in each of its orders, holds only what its reader may read, and its pages give each row once', async () => {
  for (const table of RECORD_LIST_TABLES) {
    const expected = sorted(await readable(sgt.token, table), orderOf[table]);
    assert.ok(expected.length >= 4, `${table}: enough to page`);
    const pages = await walk(sgt.token, table, '', 2);
    for (const page of pages.slice(0, -1)) assert.equal(page.rows.length, 2, `${table}: every page but the last is full`);
    assert.equal(pages.at(-1)!.next, null);
    assert.deepEqual(idsOf(pages), expected, `${table}: in the table's order, nothing left out, nothing twice`);
    assert.deepEqual([pages[0].total, pages[0].total_more], [expected.length, false], `${table}: the first page counts the list`);
    if (pages.length > 1) assert.equal(pages[1].total, undefined, `${table}: later pages do not count again`);
  }
  const activities = await readable(sgt.token, 'activities');
  for (const sort of ['value', 'updated', 'date']) assert.deepEqual(idsOf(await walk(sgt.token, 'activities', `sort=${sort}`, 3)), sorted(activities, sort), sort);
  const ids = idsOf(await walk(sgt.token, 'activities', '', 2));
  assert.equal(ids.indexOf('act-tie-2'), ids.indexOf('act-tie-1') - 1, 'a tie is broken by id');
  assert.ok(!ids.includes('act-private') && !ids.includes('act-bravo') && !ids.includes('act-g1'), 'nobody’s private entry, nor a section or instance not theirs');
  assert.ok(ids.includes('act-sgt-2'), 'their own private entry');
  // Each row carries what the whole list gives beside it.
  const tasks = rowsOf(await walk(sgt.token, 'tasks', '', 50));
  assert.equal(tasks.find((t) => t.id === 'tsk-to-sgt')!.owner_name, 'LCpl Alpha0');
  assert.ok(rowsOf(await walk(sgt.token, 'activities', '', 50)).every((r) => !('owner_name' in r)), 'an entry names nobody, as the whole list gives it');
  const counselings = rowsOf(await walk(sgt.token, 'counselings', '', 50));
  assert.ok(counselings.find((c) => c.id === 'cns-for-a0')!.workflow, 'a counseling’s workflow');
  assert.ok(!counselings.some((c) => c.id === 'cns-others-draft'), 'another counselor’s draft is nobody else’s');
  const trainings = rowsOf(await walk(sgt.token, 'trainings', '', 50));
  assert.ok(trainings.every((t) => typeof t.evidence_count === 'number'));
  const goals = rowsOf(await walk(sgt.token, 'goals', '', 50));
  assert.ok(goals.every((g) => g.progress), 'each goal’s progress');
});

test('an outsider reads none of it and counts none of it, and a Marine of another section only their own', async () => {
  for (const table of RECORD_LIST_TABLES) {
    const across = await get(g1.token, `/api/record/lists/${table}`);
    assert.equal(across.status, 200);
    assert.ok(!across.body.rows.some((r: R) => r.unit_id !== 'G1'), `${table}: only their own instance’s`);
    assert.equal(across.body.total, across.body.rows.length);
  }
  const bravo = await walk(b.token, 'activities');
  assert.deepEqual(idsOf(bravo), ['act-bravo']);
  assert.equal(bravo[0].total, 1);
  // A peer's private entry is never counted for the sergeant, whatever the filter.
  const all = await get(sgt.token, '/api/record/lists/activities?owner=others');
  assert.equal(all.body.total, (await readable(sgt.token, 'activities')).filter((r) => r.user_id !== sgt.id).length);
  const count = await get(sgt.token, '/api/record/lists/activities?limit=1');
  assert.deepEqual([count.body.total, count.body.total_more], [(await readable(sgt.token, 'activities')).length, false]);
  assert.equal((await app.call('GET', '/api/record/lists/activities')).status, 401);
});

test('the Activities page’s filters narrow the list on the server as the page did, and never widen it', async () => {
  const all = await readable(sgt.token, 'activities');
  const track = 'fitrep';
  const check = async (query: string, keep: (r: R) => boolean, label = query) => {
    const pages = await walk(sgt.token, 'activities', query, 4);
    assert.deepEqual(idsOf(pages), sorted(all.filter(keep), 'date'), label);
    assert.equal(pages[0].total, all.filter(keep).length, `${label}: counted`);
  };
  await check('owner=mine', (r) => r.user_id === sgt.id);
  await check('owner=others', (r) => r.user_id !== sgt.id);
  await check('category=Finance', (r) => r.category === 'Finance');
  for (const area of [...areasFor(track), 'Unassigned']) await check(`area=${encodeURIComponent(area)}`, (r) => mapAreaToTrack(r.eval_area, track) === area, area);
  await check('area=Basket%20weaving', () => false, 'an area of no track holds nothing');
  await check('quality=needs-detail', (r) => !hasOutcome(r.result));
  await check('quality=needs-detail&owner=mine&category=Admin', (r) => !hasOutcome(r.result) && r.user_id === sgt.id && r.category === 'Admin');
  await check('quality=needs-detail&owner=others&category=Admin', (r) => !hasOutcome(r.result) && r.user_id !== sgt.id && r.category === 'Admin');
  await check('quality=untagged', (r) => !r.eval_area || r.eval_area === 'Unassigned');
  await check('quality=no-numbers', (r) => r.quantity == null && r.dollar_amount == null);
  const dupIds = new Set(findDuplicates(all).flatMap((g) => g.records.map((r) => r.id)));
  assert.deepEqual([...dupIds].sort(), ['act-dup-1', 'act-dup-2', 'act-sgt-dup'], 'the fixture’s duplicates, across owners');
  await check('quality=duplicates', (r) => dupIds.has(r.id));
  await check('quality=duplicates&owner=mine', (r) => dupIds.has(r.id) && r.user_id === sgt.id);
  await check('from=2026-03-01&to=2026-03-31', (r) => Boolean(r.date) && r.date >= '2026-03-01' && r.date <= '2026-03-31');
  // Search: the seven fields, case aside, and its wildcards taken as written.
  const needle = (n: string) => (r: R) => ['title', 'result', 'organization', 'system', 'notes', 'category', 'eval_area'].some((f) => String(r[f] || '').toLowerCase().includes(n));
  await check('q=GTCC', needle('gtcc'));
  await check('q=closed', needle('closed'));
  await check(`q=${encodeURIComponent('100%_sure')}`, (r) => r.id === 'act-wild', 'a % and an _ are themselves');
  await check(`q=${encodeURIComponent('1_0')}`, () => false, 'an _ is not any character');
  await check('q=%25', needle('%'));
  await check(`q=${encodeURIComponent('  ')}`, () => true, 'a blank search is no search');
  // Each row says whether it looks like another the reader may read.
  const flagged = rowsOf(await walk(sgt.token, 'activities', '', 5)).filter((r) => r.duplicate).map((r) => r.id).sort();
  assert.deepEqual(flagged, [...dupIds].sort());
  const mine = rowsOf(await walk(sgt.token, 'activities', 'owner=mine', 5));
  assert.equal(mine.find((r) => r.id === 'act-sgt-dup')!.duplicate, true, 'a duplicate of someone else’s entry is flagged on one’s own list');
});

test('the strongest first: every entry the filters hold ranked by the writer, then newest first, each once', async () => {
  const all = await readable(sgt.token, 'activities');
  const metrics = app.ctx.runtime.metrics;
  const ranked = (rows: R[]) => [...rows].sort((x, y) => (strength(y, 'fitrep', metrics) - strength(x, 'fitrep', metrics)) || ORDER.date(x, y)).map((r) => r.id);
  assert.ok(new Set(all.map((r) => strength(r, 'fitrep', metrics))).size >= 3, 'the fixture has strengths to rank');
  assert.deepEqual(idsOf(await walk(sgt.token, 'activities', 'sort=strength', 4)), ranked(all));
  assert.deepEqual(idsOf(await walk(sgt.token, 'activities', 'sort=strength&category=Finance', 2)), ranked(all.filter((r) => r.category === 'Finance')));
  const page = await get(sgt.token, '/api/record/lists/activities?sort=strength&limit=2');
  const crossed = await get(sgt.token, `/api/record/lists/activities?sort=value&cursor=${encodeURIComponent(page.body.next)}`);
  assert.equal(crossed.status, 400);
  assert.ok(crossed.body.fieldErrors.cursor);
});

test('the first page adds up the whole filtered list as the page did, and Career’s summaries read alone', async () => {
  const all = await readable(sgt.token, 'activities');
  const metrics = app.ctx.runtime.metrics;
  const sum = (rows: R[]) => { const m = aggregateMetrics(rows, metrics); return { count: rows.length, summable_dollars: m.totalDollars, with_outcome: m.withOutcome }; };
  const first = await get(sgt.token, '/api/record/lists/activities?limit=1');
  assert.deepEqual(first.body.summary, { ...sum(all), duplicates: 3, has_shared: true, has_entries: true });
  assert.ok(first.body.summary.summable_dollars > 0 && first.body.summary.summable_dollars < sum(all.map((r) => ({ ...r, dollar_type: null }))).summable_dollars, 'a reviewed amount does not add up');
  // Filtered: the count and the dollars follow the filters; the duplicates and whether any are shared do not.
  const mine = await get(sgt.token, '/api/record/lists/activities?owner=mine&limit=1');
  assert.deepEqual(mine.body.summary, { ...sum(all.filter((r) => r.user_id === sgt.id)), duplicates: 3, has_shared: true, has_entries: true });
  // The duplicates kept are the screen's, counted and added up as the rows the pages give.
  const dups = await walk(sgt.token, 'activities', 'quality=duplicates', 1);
  assert.deepEqual(idsOf(dups).sort(), ['act-dup-1', 'act-dup-2', 'act-sgt-dup']);
  assert.deepEqual(dups[0].summary, { ...sum(all.filter((r) => idsOf(dups).includes(r.id))), duplicates: 3, has_shared: true, has_entries: true });
  assert.deepEqual((await get(b.token, '/api/record/lists/activities?limit=1')).body.summary, { count: 1, summable_dollars: 0, with_outcome: 0, duplicates: 0, has_shared: false, has_entries: true });
  // Nothing matching is not nothing logged: whether there is any entry at all goes by the live list (or the bin), not the filters.
  const none = (await get(b.token, '/api/record/lists/activities?q=no%20such%20entry')).body;
  assert.deepEqual([none.rows.length, none.summary.count, none.summary.has_entries], [0, 0, true]);
  assert.equal((await get(b.token, '/api/record/lists/activities?deleted=1')).body.summary.has_entries, false, 'an empty recycle bin');
  const fresh = await app.register('rlfresh');
  assert.equal((await get(fresh.token, '/api/record/lists/activities?q=no%20such%20entry')).body.summary.has_entries, false, 'nothing logged yet');
  const later = await get(sgt.token, `/api/record/lists/activities?limit=1&cursor=${encodeURIComponent(first.body.next)}`);
  assert.equal(later.body.summary, undefined);

  // Career's tiles, of every training, award and counseling the reader may read.
  const trainings = await readable(sgt.token, 'trainings');
  const tsum = (await get(sgt.token, '/api/record/lists/trainings/summary')).body;
  assert.deepEqual(tsum, { count: trainings.length, hours: trainings.reduce((n, t) => n + (Number(t.hours) || 0), 0), ceus: trainings.reduce((n, t) => n + (Number(t.ceus) || 0), 0) });
  assert.equal(tsum.hours, 1.5 + 3 + 4.5 + 6 + 7.5 + 8, 'Bravo’s 99 hours are not theirs to count');
  const awards = await readable(sgt.token, 'awards');
  assert.deepEqual((await get(sgt.token, '/api/record/lists/awards/summary')).body, {
    count: awards.length, in_progress: awards.filter((x) => ['recommended', 'submitted', 'approved'].includes(x.status)).length, presented: awards.filter((x) => x.status === 'presented').length,
  });
  const counselings = await readable(sgt.token, 'counselings');
  const csum = (await get(sgt.token, '/api/record/lists/counselings/summary')).body;
  assert.deepEqual(csum, {
    count: counselings.length,
    awaiting_ack: counselings.filter((c) => c.workflow?.acknowledge).length,
    own_drafts: counselings.filter((c) => c.counselor_id && c.counselor_id !== c.user_id && c.counselor_id === sgt.id && c.stage !== 'final').length,
  });
  assert.deepEqual([csum.awaiting_ack, csum.own_drafts], [1, 2], 'acknowledged and anonymized ones wait for nothing');
  const binned = (await get(sgt.token, '/api/record/lists/counselings/summary?deleted=1')).body;
  assert.deepEqual(binned, (await get(sgt.token, '/api/record/lists/counselings?deleted=1&limit=1')).body.summary);
  assert.equal(binned.count, 1, 'their recycle bin, as its page');

  // Read alone, unaudited, a summary is Career's and a count the task badge's, by what those send: never by what an
  // entry says, whose it is or when it was. Every other list's come with its first page, audited as the rows it gives.
  for (const path of ['activities/summary', 'tasks/summary', 'projects/summary', 'goals/summary', 'activities/count', 'trainings/count', 'goals/count']) {
    assert.equal((await get(sgt.token, `/api/record/lists/${path}?owner=others&q=closed`)).status, 404, path);
    assert.equal((await get(sgt.token, `/api/record/lists/${path}`)).status, 404, path);
  }
  for (const path of ['trainings/summary?q=x', 'awards/summary?owner=others', 'counselings/summary?limit=1', 'trainings/summary?from=2026-01-01',
    'trainings/summary?from=2026-03-11&to=2026-03-11', 'counselings/summary?from=2026-03-10&to=2026-03-10', 'awards/summary?to=2026-12-31',
    'tasks/count?project_id=prj-alpha', 'tasks/count?today=2026-05-08', 'tasks/count?deleted=1', 'tasks/count?status=waiting']) {
    assert.equal((await get(sgt.token, `/api/record/lists/${path}`)).status, 400, path);
  }
});

test('tasks and goals narrow to what Today and Work ask for, and the task groups are counted by the reader’s today', async () => {
  const tasks = await readable(sgt.token, 'tasks');
  const check = async (query: string, keep: (r: R) => boolean) => assert.deepEqual(idsOf(await walk(sgt.token, 'tasks', query, 3)), sorted(tasks.filter(keep), 'due'), query);
  const held = (r: R) => (r.assignee_id || r.user_id) === sgt.id;
  await check('mine=1', held);
  await check('mine=1&status=open', (r) => held(r) && r.status !== 'completed');
  await check('status=completed', (r) => r.status === 'completed');
  await check('project_id=prj-alpha', (r) => r.project_id === 'prj-alpha');
  await check('from=2026-05-01&to=2026-05-10', (r) => r.due_date >= '2026-05-01' && r.due_date <= '2026-05-10');
  const today = '2026-05-08';
  const week = '2026-05-15';
  const group = (rows: R[]) => {
    const open = rows.filter((t) => t.status !== 'completed');
    const overdue = open.filter((t) => t.due_date && t.due_date < today);
    const thisWeek = open.filter((t) => !overdue.includes(t) && t.due_date && t.due_date <= week);
    return { overdue: overdue.length, this_week: thisWeek.length, later: open.length - overdue.length - thisWeek.length, done: rows.length - open.length, open: open.length };
  };
  const first = await get(sgt.token, `/api/record/lists/tasks?status=open&today=${today}&limit=1`);
  assert.deepEqual(first.body.summary, group(tasks), 'every status, whatever the page shows');
  assert.ok(first.body.summary.overdue && first.body.summary.this_week && first.body.summary.later && first.body.summary.done);
  assert.deepEqual((await get(sgt.token, `/api/record/lists/tasks?project_id=prj-alpha&today=${today}&limit=1`)).body.summary, group(tasks.filter((t) => t.project_id === 'prj-alpha')));
  // The shell's badge: every open task the reader may read.
  assert.deepEqual((await get(sgt.token, '/api/record/lists/tasks/count?status=open')).body, { total: tasks.filter((t) => t.status !== 'completed').length, total_more: false });
  assert.deepEqual((await get(sgt.token, '/api/record/lists/tasks/count?status=open&mine=1')).body, { total: tasks.filter((t) => t.status !== 'completed' && held(t)).length, total_more: false });

  const goals = await readable(sgt.token, 'goals');
  assert.deepEqual(idsOf(await walk(sgt.token, 'goals', 'status=active', 2)), sorted(goals.filter((g) => g.status === 'active'), 'ending'));
  assert.deepEqual(idsOf(await walk(sgt.token, 'goals', 'mine=1', 2)), sorted(goals.filter(held), 'ending'));
  assert.deepEqual(idsOf(await walk(sgt.token, 'goals', 'mine=1', 2)), ['gol-to-sgt', 'gol-sgt']);
});

test('a task names the project it is filed under where the reader may read that project, and those named are audited', async () => {
  const named = async (who: Person) => new Map(rowsOf(await walk(who.token, 'tasks', '', 50)).map((t) => [t.id as string, t.project_name as string | undefined]));
  const forSgt = await named(sgt);
  const tasks = await readable(sgt.token, 'tasks');
  assert.ok(tasks.some((t) => t.id === 'tsk-filed-private') && tasks.some((t) => t.project_id === 'prj-alpha'));
  for (const t of tasks) assert.equal(forSgt.get(t.id), t.project_id === 'prj-alpha' ? 'Alpha cleanup' : undefined, t.id);
  assert.equal((await named(a[2])).get('tsk-filed-private'), 'Not theirs', 'their own private project, by name');
  // A Marine who has listed no projects: the one named to them is audited, as its choices would be, and no other.
  assert.equal(auditCount(a[1].id, 'projects'), 0);
  assert.equal((await named(a[1])).get('tsk-filed-private'), undefined);
  const audited = app.ctx.db.prepare("SELECT subject_id, unit_id FROM audit_log WHERE actor_id = ? AND action = 'list_records' AND entity = 'projects'").all(a[1].id) as R[];
  assert.deepEqual(audited.map((r) => [r.subject_id, r.unit_id]), [[a[0].id, 'RLA']]);
});

test('projects carry what is filed under them that the reader may read, and the choices a form offers', async () => {
  const projects = rowsOf(await walk(sgt.token, 'projects', '', 2));
  const alpha = projects.find((p) => p.id === 'prj-alpha')!;
  const tasks = await readable(sgt.token, 'tasks');
  assert.deepEqual([alpha.task_count, alpha.tasks_done, alpha.activity_count], [tasks.filter((t) => t.project_id === 'prj-alpha').length, tasks.filter((t) => t.project_id === 'prj-alpha' && t.status === 'completed').length, 2], 'the private entry filed under it is not counted');
  assert.ok(projects.every((p) => typeof p.task_count === 'number'));
  const choices = await get(sgt.token, '/api/record/lists/projects/choices');
  assert.deepEqual(choices.body, { projects: sorted(await readable(sgt.token, 'projects'), 'project').map((id) => ({ id, name: projects.find((p) => p.id === id)!.name })), more: false });
  // Asking for one the reader may not read gives nothing of it.
  for (const include of ['prj-private', 'prj-bravo', 'nowhere']) {
    const asked = await get(sgt.token, `/api/record/lists/projects/choices?include=${include}`);
    assert.ok(!asked.body.projects.some((p: R) => p.id === include), include);
  }
  assert.deepEqual((await get(b.token, '/api/record/lists/projects/choices?include=prj-alpha')).body.projects.map((p: R) => p.id), ['prj-bravo']);
});

test('the recycle bin is the reader’s own, a counseling draft its counselor’s', async () => {
  assert.deepEqual(idsOf(await walk(sgt.token, 'activities', 'deleted=1')), ['act-sgt-binned']);
  assert.deepEqual(idsOf(await walk(a[0].token, 'activities', 'deleted=1')), ['act-a0-binned']);
  assert.deepEqual(idsOf(await walk(sgt.token, 'counselings', 'deleted=1')), ['cns-binned-draft']);
  assert.deepEqual(idsOf(await walk(a[2].token, 'counselings', 'deleted=1')), [], 'not its Marine’s');
  const bin = await get(sgt.token, '/api/record/lists/activities?deleted=1');
  assert.deepEqual([bin.body.total, bin.body.summary.has_shared, bin.body.summary.has_entries], [1, false, true]);
});

test('a page asks within bounds: its list, its size, its filters, its dates and its cursor', async () => {
  const bad = [
    'activities?limit=0', 'activities?limit=101', 'activities?limit=abc', 'activities?sort=random', 'activities?quality=lost', 'activities?owner=everyone',
    'activities?from=2026-02-30&to=2026-03-01', 'activities?from=2026-01-01', 'activities?mine=1', 'trainings?owner=mine', 'tasks?today=tomorrow', 'tasks?status=waiting',
    'goals?status=done', `activities?cursor=${'x'.repeat(500)}`, `activities?cursor=${Buffer.from('not json').toString('base64url')}`,
    `activities?cursor=${Buffer.from(JSON.stringify(['date', '2026-01-01'])).toString('base64url')}`, `activities?cursor=${Buffer.from(JSON.stringify(['date', 5, 'x', 'y'])).toString('base64url')}`,
    `tasks?cursor=${Buffer.from(JSON.stringify(['date', '2026-01-01', at, 'x'])).toString('base64url')}`,
  ];
  for (const q of bad) {
    const res = await get(sgt.token, `/api/record/lists/${q}`);
    assert.equal(res.status, 400, `${q}: ${JSON.stringify(res.body)}`);
  }
  assert.equal((await get(sgt.token, '/api/record/lists/duties')).status, 404, 'duty pages on its own list');
  assert.equal((await get(sgt.token, '/api/record/lists/nothing')).status, 404);
  assert.equal((await get(sgt.token, '/api/record/lists/activities?limit=100')).status, 200);
  assert.equal(recordListQuery('activities', {}).limit, 50, 'fifty unless asked for fewer');
  // The lighter reads take only what their pages send, too.
  for (const q of ['projects/choices?unit_id=RLA', `projects/choices?include=${'p'.repeat(101)}`, 'activities/own?owner=others']) {
    assert.equal((await get(sgt.token, `/api/record/lists/${q}`)).status, 400, q);
  }
  const screen = await app.call('POST', '/api/record/lists/activities/screen', { token: sgt.token, body: { rows: [{ index: 0, title: 'A', user_id: a[2].id }] } });
  assert.equal(screen.status, 400, 'a screened row names no owner');
});

test('a search folds case as the page did, letters outside A to Z included', async () => {
  const id = put('activities', { user_id: sgt.id, unit_id: 'RLA', date: '2026-04-09', title: 'Mentored Cpl ÁNGEL Peña on the Élite course' });
  for (const q of ['Ángel', 'ángel', 'ÁNGEL', 'élite', 'ÉLITE', 'PEÑA', 'peña', 'mentored cpl']) {
    const pages = await walk(sgt.token, 'activities', `owner=mine&q=${encodeURIComponent(q)}`, 50);
    assert.ok(idsOf(pages).includes(id), q);
  }
  assert.ok(!idsOf(await walk(sgt.token, 'activities', `owner=mine&q=${encodeURIComponent('Angel')}`, 50)).includes(id), 'an accent is a letter of its own, as on the page');
  app.ctx.db.prepare('DELETE FROM activities WHERE id = ?').run(id);
});

test('a page reads a fixed number of statements however many Marines are on it, and is audited as them alone', async () => {
  const db = app.ctx.db;
  for (let i = 0; i < 40; i++) {
    const id = `rl-user-${i}`;
    db.prepare(`INSERT INTO users (id, username, password_hash, first_name, last_name, rank_id, created_at, updated_at) VALUES (?, ?, 'x', 'Delta', ?, 'LCpl', ?, ?)`).run(id, `rld${i}`, `Delta${i}`, at, at);
    db.prepare('INSERT INTO unit_members (user_id, unit_id, is_primary, joined_at) VALUES (?, ?, 1, ?)').run(id, 'RLB', at);
    put('activities', { user_id: id, unit_id: 'RLB', title: `Delta entry ${i}`, date: `2027-01-${String((i % 28) + 1).padStart(2, '0')}` });
  }
  const prepare = db.prepare;
  const count = async (query: string) => {
    await get(op.token, `/api/record/lists/activities?${query}`);
    let n = 0;
    db.prepare = ((sql: string) => { n += 1; return prepare.call(db, sql); }) as typeof db.prepare;
    try { assert.equal((await get(op.token, `/api/record/lists/activities?${query}`)).status, 200); } finally { db.prepare = prepare; }
    return n;
  };
  for (const sort of ['date', 'strength']) {
    const few = await count(`sort=${sort}&limit=5`);
    const many = await count(`sort=${sort}&limit=40`);
    assert.equal(many, few, `${sort}: a page of 40 read ${many} statements, a page of 5 read ${few}`);
    assert.ok(many <= 30, `${sort}: a page read ${many} statements`);
  }

  // Audited as the Marines on the page: Delta's newest five are five Marines, never the forty behind them.
  const before = auditCount(op.id, 'activities');
  const first = await get(op.token, '/api/record/lists/activities?limit=5');
  assert.ok(first.body.rows.every((r: R) => String(r.user_id).startsWith('rl-user-')));
  assert.equal(auditCount(op.id, 'activities') - before, 0, 'read once already, within five minutes');
  const fresh = await get(sgt.token, '/api/record/lists/activities?owner=others&limit=2');
  const subjects = new Set(fresh.body.rows.map((r: R) => `${r.user_id}|${r.unit_id}`));
  const listed = app.ctx.db.prepare("SELECT subject_id, unit_id FROM audit_log WHERE actor_id = ? AND action = 'list_records' AND entity = 'activities'").all(sgt.id) as R[];
  assert.ok(listed.length >= subjects.size);
  // A summary and a count read alone are totals: a fresh reader's audit nothing.
  const quiet = () => ['activities', 'trainings', 'tasks'].map((entity) => auditCount(a[0].id, entity));
  const still = quiet();
  await get(a[0].token, '/api/record/lists/trainings/summary');
  await get(a[0].token, '/api/record/lists/tasks/count?status=open');
  assert.deepEqual(quiet(), still);
  await get(a[0].token, '/api/record/lists/activities?limit=1&owner=mine');
  assert.deepEqual(quiet(), still, 'their own entries are no one else’s read');
});

test('a CSV import is screened against the reader’s own entries, never another Marine’s', async () => {
  const rows = [
    { index: 0, id: 'act-sgt-1', title: 'Led the audit of 40 files', date: '2025-06-01' },
    { index: 1, id: 'act-dup-1', title: 'Someone else’s id', date: '2026-02-02' },
    { index: 2, title: 'GTCC accounts audited', date: '2026-02-02', dollar_amount: 250, quantity: 4 },
    { index: 3, title: 'Reviewed the GTCC accounts again', date: '2025-06-02' },
    { index: 4, title: 'Something new', date: '2025-06-05' },
    { index: 5, title: 'Something new', date: '2025-06-05' },
  ];
  const res = await app.call('POST', '/api/record/lists/activities/screen', { token: sgt.token, body: { rows } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.updates, [{ index: 0, id: 'act-sgt-1', visibility: 'unit', unit_id: 'RLA' }], 'another Marine’s id updates nothing');
  assert.deepEqual(res.body.exact, [2, 5], 'an exact copy of their own entry, and a row twice in the file');
  assert.deepEqual(res.body.near.map((n: R) => [n.index, n.match.id]), [[3, 'act-sgt-2']]);
  // A Marine whose unit-mates logged the same work is not told it is theirs.
  const other = await app.call('POST', '/api/record/lists/activities/screen', { token: a[2].token, body: { rows: [rows[2]] } });
  assert.deepEqual(other.body, { updates: [], exact: [], near: [] });
  assert.equal((await app.call('POST', '/api/record/lists/activities/screen', { token: sgt.token, body: { rows: [{ index: -1 }] } })).status, 400);
  assert.equal((await app.call('POST', '/api/record/lists/activities/screen', { token: sgt.token, body: { rows: Array.from({ length: 1001 }, (_, index) => ({ index })) } })).status, 400);
});

test('a day watch and a night watch of one title on one day are two entries: to a CSV import’s screen, and to the list', async () => {
  const screen = async (rows: R[]) => {
    const res = await app.call('POST', '/api/record/lists/activities/screen', { token: a[2].token, body: { rows: rows.map((r, index) => ({ index, title: 'Barracks duty', ...r })) } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body as { exact: number[]; near: Array<{ index: number; match: { id: string } }> };
  };
  assert.deepEqual((await screen([{ date: '2025-12-01', start_time: '08:00' }, { date: '2025-12-01', start_time: '20:00' }])).exact, [], 'told apart by their start, as saving them does');
  assert.deepEqual((await screen([{ date: '2025-12-01', start_time: '08:00' }, { date: '2025-12-01', start_time: '08:00' }])).exact, [1], 'one watch twice in the file');
  assert.deepEqual((await screen([{ date: '2025-12-01' }, { date: '2025-12-01' }])).exact, [1], 'with no time, as before');

  // The day watch logged already: the night one is new beside it, and named as looking like it.
  put('activities', { user_id: a[2].id, unit_id: 'RLA', id: 'act-watch-day', date: '2025-12-01', start_time: '08:00', title: 'Barracks duty', visibility: 'private' });
  const against = await screen([{ date: '2025-12-01', start_time: '08:00' }, { date: '2025-12-01', start_time: '20:00' }]);
  assert.deepEqual(against.exact, [0]);
  assert.deepEqual(against.near.map((n) => [n.index, n.match.id]), [[1, 'act-watch-day']]);
  put('activities', { user_id: a[2].id, unit_id: 'RLA', id: 'act-watch-night', date: '2025-12-01', start_time: '20:00', title: 'Barracks duty', visibility: 'private' });
  assert.deepEqual((await get(a[2].token, '/api/record/lists/activities?owner=mine&quality=duplicates')).body.rows.map((r: R) => r.id), [], 'the list does not pair them either');
});

test('Readiness reads only the reader’s own activities, and a cut of them would say so', async () => {
  const own = await get(sgt.token, '/api/records/activities?owner=mine');
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.map((r: R) => r.id).sort(), ['act-sgt-1', 'act-sgt-2', 'act-sgt-dup']);
  // The read Readiness makes: the same rows, and how many there are, which a page can read where it cannot read a header.
  const before = auditCount(sgt.id, 'activities');
  const whole = await get(sgt.token, '/api/record/lists/activities/own');
  assert.equal(whole.status, 200);
  assert.deepEqual([whole.body.rows.map((r: R) => r.id), whole.body.total], [own.body.map((r: R) => r.id), 3]);
  assert.equal(auditCount(sgt.id, 'activities'), before, 'their own entries are no one else’s read');
  assert.deepEqual((await get(b.token, '/api/record/lists/activities/own')).body.rows.map((r: R) => r.id), ['act-bravo']);
  const capped = await startApp({ VANTAGE_MAX_RECORDS_PER_USER: '3' });
  try {
    const lead = await capped.setupOperator();
    for (let i = 0; i < 5; i++) capped.ctx.db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, title, date, created_at, updated_at) VALUES (?, ?, 'G8', 'private', ?, ?, ?, ?)").run(`own-${i}`, lead.id, `Own ${i}`, `2026-01-0${i + 1}`, at, at);
    const cut = await capped.call('GET', '/api/records/activities?owner=mine', { token: lead.token });
    assert.equal(cut.body.length, 3);
    assert.equal(cut.headers.get('x-vantage-rows'), '3/5', 'a lowered limit that leaves someone holding more says so');
    const told = await capped.call('GET', '/api/record/lists/activities/own', { token: lead.token });
    assert.deepEqual([told.body.rows.length, told.body.total], [3, 5], 'and so does the read a page makes');
  } finally { await capped.close(); }
});

test('a leader’s own activities among a unit’s entries past the list cap are reached by paging and counted, and only the page is audited', async () => {
  // The cap stands in for 20,000: the whole list is cut at it; the pages are not.
  const capped = await startApp({ VANTAGE_MAX_RECORDS_PER_USER: '40', VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  try {
    const lead = await capped.setupOperator();
    const db = capped.ctx.db;
    const marines: string[] = [];
    for (let i = 0; i < 4; i++) { const m = await capped.register(`probe${i}`); await enroll(capped, lead.token, 'G8', m.id); marines.push(m.id); }
    db.transaction(() => {
      // Their own five, the oldest; the unit's 1,200, newer.
      for (let i = 0; i < 5; i++) db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, title, date, created_at, updated_at) VALUES (?, ?, 'G8', 'unit', ?, ?, ?, ?)").run(`lead-${i}`, lead.id, `Leader entry ${i}`, `2024-01-0${i + 1}`, at, at);
      for (let i = 0; i < 1200; i++) db.prepare("INSERT INTO activities (id, user_id, unit_id, visibility, title, date, created_at, updated_at) VALUES (?, ?, 'G8', 'unit', ?, ?, ?, ?)").run(`unit-${String(i).padStart(4, '0')}`, marines[i % 4], `Unit entry ${i}`, `2026-0${(i % 9) + 1}-${String((i % 27) + 1).padStart(2, '0')}`, at, at);
    })();
    const audited = () => (db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(CAST(detail AS INTEGER)), 0) AS rows FROM audit_log WHERE actor_id = ? AND action = 'list_records'").get(lead.id) as { n: number; rows: number });
    const first = await capped.call('GET', '/api/record/lists/activities', { token: lead.token });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.rows.length, first.body.total, first.body.total_more], [50, RECORD_COUNTED, true], 'counted to a thousand, and said to be more');
    assert.equal(audited().rows, 50, 'the fifty on the page, not the 1,205 behind it');
    assert.ok(audited().n <= 4);
    const whole = await capped.call('GET', '/api/records/activities', { token: lead.token });
    assert.equal(whole.headers.get('x-vantage-rows'), '40/1205', 'the whole list is cut at its cap, their own kept');
    assert.equal(whole.body.filter((r: R) => r.user_id === lead.id).length, 5);
    let cursor: string | null = first.body.next;
    const seen: string[] = first.body.rows.map((r: R) => r.id);
    while (cursor) {
      const page = await capped.call('GET', `/api/record/lists/activities?limit=100&cursor=${encodeURIComponent(cursor)}`, { token: lead.token });
      assert.equal(page.status, 200);
      seen.push(...page.body.rows.map((r: R) => r.id));
      cursor = page.body.next;
    }
    assert.equal(seen.length, 1205);
    assert.equal(new Set(seen).size, 1205);
    assert.deepEqual(seen.slice(-5), ['lead-4', 'lead-3', 'lead-2', 'lead-1', 'lead-0']);
    const mine = await capped.call('GET', '/api/record/lists/activities?owner=mine', { token: lead.token });
    assert.deepEqual([mine.body.rows.length, mine.body.total, mine.body.total_more, mine.body.summary.count], [5, 5, false, 5]);
    // Strength reads every entry the filters hold; past the per-person limit it says so rather than rank a part.
    const strongest = await capped.call('GET', '/api/record/lists/activities?sort=strength', { token: lead.token });
    assert.equal(strongest.status, 400);
    assert.ok(strongest.body.fieldErrors.sort);
    assert.equal((await capped.call('GET', '/api/record/lists/activities?sort=strength&owner=mine', { token: lead.token })).body.rows.length, 5);
    // The duplicate screen reads at most the limit, and says it read only part.
    assert.equal(first.body.summary.duplicates_more, true);
  } finally { await capped.close(); }
});

test('an order read through its cursor gives the same rows as the order read whole, by the SQL the page runs', async () => {
  // The cursor's condition for an order of mixed directions, spelled out step by step.
  const after = afterCursor(LIST_ORDERS.due.keys, [0, '2026-05-10', at, 'x']);
  assert.equal(after.params.length, 1 + 2 + 3 + 4);
  assert.match(after.sql, /^\(\(\(t\.due_date IS NULL\) > \?\) OR/);
  const uniform = afterCursor(LIST_ORDERS.date.keys, ['2026-01-01', at, 'x']);
  assert.match(uniform.sql, /^\(COALESCE\(t\.date, ''\), t\.created_at, t\.id\) < \(\?, \?, \?\)$/);
  // Every order's page SQL runs and pages a table whole.
  const scope = scopeFor(app.ctx, { id: sgt.id });
  const user = { id: sgt.id } as never;
  for (const table of RECORD_LIST_TABLES) {
    const q = recordListQuery(table, { limit: '2' });
    const w = recordListWhere(app.ctx, user, scope, table, q);
    const page = recordPageSql(table, w, listOrder(table, q.sort)!, q);
    assert.ok((app.ctx.db.prepare(page.sql).all(...page.params) as R[]).length <= 3, table);
  }
});

test('the client asks for a page, a summary, a count, the choices and the import screen as the server reads them', async () => {
  type Answer = Promise<R>;
  const client = await import(new URL('../../src/lib/api.ts', import.meta.url).href) as {
    recordListPage: (table: string, filters: object, cursor?: string | null, limit?: number) => Answer;
    recordListSummary: (table: string, filters: object) => Answer;
    recordListCount: (table: string, filters: object) => Answer;
    projectChoices: (include?: string | null) => Answer;
    screenActivityImport: (rows: R[]) => Answer;
    ownActivities: () => Answer;
  };
  const real = globalThis.fetch;
  const asked: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  const fetch = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    asked.push(`${init.method} ${url}`);
    return real(app.base + url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${sgt.token}` } });
  });
  try {
    const first = await client.recordListPage('tasks', { mine: true, status: 'open', deleted: false, project_id: undefined }, null, 1);
    const second = await client.recordListPage('tasks', { mine: true, status: 'open' }, first.next as string, 1);
    assert.ok([...first.rows, ...second.rows].every((t: R) => (t.assignee_id || t.user_id) === sgt.id && t.status !== 'completed'));
    assert.deepEqual([first.total, second.next, [...first.rows, ...second.rows].map((t: R) => t.id)], [2, null, ['tsk-to-sgt', 'tsk-sgt']]);
    const hours = await client.recordListSummary('trainings', {});
    assert.equal(typeof hours.hours, 'number');
    assert.equal((await client.recordListCount('tasks', { status: 'open' })).total_more, false);
    assert.ok((await client.projectChoices('prj-sgt')).projects.some((p: R) => p.id === 'prj-sgt'));
    assert.deepEqual((await client.screenActivityImport([{ index: 0, title: 'Something new', date: '2025-06-05' }])).exact, []);
    assert.ok((await client.ownActivities()).rows.every((r: R) => r.user_id === sgt.id));
  } finally {
    fetch.mock.restore();
    if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window;
  }
  assert.deepEqual(asked, [
    'GET /api/record/lists/tasks?mine=1&status=open&limit=1',
    `GET /api/record/lists/tasks?mine=1&status=open&cursor=${asked[1].split('cursor=')[1].split('&')[0]}&limit=1`,
    'GET /api/record/lists/trainings/summary?',
    'GET /api/record/lists/tasks/count?status=open',
    'GET /api/record/lists/projects/choices?include=prj-sgt',
    'POST /api/record/lists/activities/screen',
    'GET /api/record/lists/activities/own',
  ]);
});
