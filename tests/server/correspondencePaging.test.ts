import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { scopeFor } from '../../server/authz/scope.ts';
import { zonedDay } from '../../server/lib/clock.ts';
import { threadListQuery } from '../../server/services/correspondence.ts';
import { ITEM_THREADS_SHOWN, type ThreadPage, type ThreadRow } from '../../shared/api/correspondence.ts';

/**
 * Work, Correspondence a page at a time. The list holds only threads its reader may read, decided in SQL before a page is
 * cut, and goes on from a cursor with nothing left out or shown twice, in the order it always had: the earliest follow-up
 * first, threads with none last, then the latest changed. The first page says how many there are and how many have a
 * follow-up due by the Unit Instance's day, whatever the page holds. A reader finds their own threads among the unit's,
 * by paging or by asking for only theirs.
 */

/** Kiritimati is a day ahead of most of the world, so its day is not the server's UTC day for most of every day. */
const TZ = 'Pacific/Kiritimati';
let app: TestApp;
/** Leads G8. */
let op: { token: string; id: string };
/** A member of G8. */
let peer: { token: string; id: string };
/** In no unit. */
let outsider: { token: string; id: string };
/** Leads another Unit Instance. */
let g1: { token: string; id: string };

const get = (token: string, path: string) => app.call('GET', path, { token });
const at = '2026-01-05T00:00:00.000Z';
let seq = 0;
const day = (offset: number) => zonedDay(TZ, offset);

/** A thread as the database holds it, put there directly so a test can say exactly when it falls due and last changed. */
function put(ctx: TestApp['ctx'], ownerId: string, over: { unit?: string | null; visibility?: 'unit' | 'private'; follow?: string | null; updated?: string; state?: string; id?: string; deleted?: boolean; subject?: string } = {}) {
  const id = over.id ?? `cp-${String(seq++).padStart(5, '0')}`;
  ctx.db.prepare(`INSERT INTO threads (id, owner_id, unit_id, visibility, subject, state, follow_up_at, deleted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, ownerId, over.unit === undefined ? 'G8' : over.unit, over.visibility ?? 'unit', over.subject ?? `Thread ${id}`, over.state ?? 'awaiting_reply',
      over.follow ?? null, over.deleted ? at : null, at, over.updated ?? at);
  return id;
}

const threadRows = () => app.ctx.db.prepare('SELECT * FROM threads WHERE deleted_at IS NULL').all() as ThreadRow[];
/** The list's order, spelt out: the earliest follow-up first and none last, then the latest changed, then the id. */
function listOrder(x: ThreadRow, y: ThreadRow) {
  if ((x.follow_up_at === null) !== (y.follow_up_at === null)) return x.follow_up_at === null ? 1 : -1;
  if (x.follow_up_at !== y.follow_up_at) return x.follow_up_at! < y.follow_up_at! ? -1 : 1;
  if (x.updated_at !== y.updated_at) return x.updated_at > y.updated_at ? -1 : 1;
  return x.id > y.id ? -1 : 1;
}
/** What a reader's list should hold, worked out from every row by the reading rule: their own, or shared with a unit of theirs. */
function truth(userId: string, keep: (r: ThreadRow) => boolean = () => true) {
  const units = scopeFor(app.ctx, { id: userId }).unitIds;
  return threadRows().filter((r) => (r.owner_id === userId || (r.visibility === 'unit' && r.unit_id !== null && units.includes(r.unit_id))) && keep(r))
    .sort(listOrder).map((r) => r.id);
}
const isDue = (r: ThreadRow) => r.follow_up_at !== null && r.follow_up_at <= day(0) && r.state !== 'resolved' && r.state !== 'ksd_received';

/** Every page of a list, following `next` until it is null. */
async function walk(on: TestApp, token: string, query = '') {
  const pages: ThreadPage[] = [];
  let cursor: string | null = null;
  do {
    const res = await on.call('GET', `/api/correspondence/threads?${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    pages.push(res.body);
    cursor = res.body.next;
    assert.ok(pages.length < 400, 'the walk ends');
  } while (cursor);
  return pages;
}
const ids = (pages: ThreadPage[]) => pages.flatMap((p) => p.threads.map((t) => t.id));

before(async () => {
  app = await startApp({ VANTAGE_TIMEZONE: TZ, VANTAGE_REGISTRATIONS_PER_15_MINUTES: '100' });
  const setup = await app.setupOperator();
  op = { token: setup.token, id: setup.id };
  const p = await app.register('cppeer');
  await enroll(app, op.token, 'G8', p.id);
  peer = { id: p.id, token: (await app.login('cppeer')).body.token };
  outsider = await app.register('cpoutsider');
  const lead = await app.register('cpg1lead');
  assert.equal((await app.call('POST', '/api/platform/orgs', { token: op.token, body: { name: 'MARFORRES G-1', code: 'G1', owner_user_id: lead.id } })).status, 201);
  g1 = { id: lead.id, token: (await app.login('cpg1lead')).body.token };

  const ctx = app.ctx;
  // Follow-ups spread either side of the Unit Instance's day, and the states that are never due.
  put(ctx, op.id, { follow: day(-3), updated: '2026-01-02T00:00:00.000Z' });
  put(ctx, op.id, { follow: day(-1), updated: '2026-01-04T00:00:00.000Z', state: 'sent' });
  put(ctx, op.id, { follow: day(0), updated: '2026-01-01T00:00:00.000Z', id: 'cp-due-today' });
  put(ctx, op.id, { follow: day(1), updated: '2026-01-03T00:00:00.000Z', id: 'cp-due-tomorrow' });
  put(ctx, op.id, { follow: day(5), updated: '2026-01-03T00:00:00.000Z' });
  put(ctx, op.id, { follow: day(-10), state: 'resolved', updated: '2026-01-06T00:00:00.000Z' });
  put(ctx, op.id, { follow: day(-4), state: 'ksd_received', updated: '2026-01-06T00:00:00.000Z' });
  // Alike in follow-up and last change: the id breaks the tie, so a page boundary between them neither skips nor repeats one.
  put(ctx, op.id, { follow: day(-2), updated: '2026-01-02T12:00:00.000Z', id: 'cp-tie-a' });
  put(ctx, op.id, { follow: day(-2), updated: '2026-01-02T12:00:00.000Z', id: 'cp-tie-b' });
  // No follow-up: last, the latest changed first, two of them alike.
  put(ctx, op.id, { updated: '2026-01-07T00:00:00.000Z' });
  put(ctx, op.id, { updated: '2026-01-01T00:00:00.000Z', id: 'cp-null-tie-a' });
  put(ctx, op.id, { updated: '2026-01-01T00:00:00.000Z', id: 'cp-null-tie-b' });
  put(ctx, peer.id, { follow: day(2), updated: '2026-01-05T00:00:00.000Z', state: 'draft' });
  // Subjects whose LIKE wildcards are meant literally.
  put(ctx, peer.id, { subject: 'Budget 100% reconciled', id: 'cp-percent' });
  put(ctx, peer.id, { subject: 'Budget 1000 reconciled', id: 'cp-percent-not' });
  put(ctx, peer.id, { subject: 'Ledger file_a', id: 'cp-underscore' });
  put(ctx, peer.id, { subject: 'Ledger fileXa', id: 'cp-underscore-not' });
  // Each person's private thread, another Unit Instance's thread, and a removed one.
  put(ctx, op.id, { unit: null, visibility: 'private', follow: day(0), id: 'cp-op-private' });
  put(ctx, peer.id, { unit: null, visibility: 'private', follow: day(-1), id: 'cp-peer-private' });
  put(ctx, peer.id, { unit: 'G8', visibility: 'private', id: 'cp-peer-private-g8' });
  put(ctx, g1.id, { unit: 'G1', follow: day(-1), id: 'cp-g1' });
  put(ctx, op.id, { follow: day(-6), deleted: true, id: 'cp-deleted' });
});
after(async () => { await app.close(); });

test('the pages walk every thread the reader may read once, in the list’s order, with ties and threads with no follow-up', async () => {
  const expected = truth(op.id);
  assert.ok(expected.length >= 15, 'enough to page');
  const pages = await walk(app, op.token, 'limit=2');
  for (const page of pages.slice(0, -1)) assert.equal(page.threads.length, 2, 'every page but the last is full');
  assert.equal(pages.at(-1)!.next, null);
  const walked = ids(pages);
  assert.deepEqual(walked, expected, 'in order, nothing left out, nothing twice');
  assert.equal(new Set(walked).size, walked.length);
  assert.equal(walked.indexOf('cp-tie-a'), walked.indexOf('cp-tie-b') + 1, 'a tie is broken by id, the later first');
  assert.equal(walked.indexOf('cp-null-tie-a'), walked.indexOf('cp-null-tie-b') + 1);
  assert.ok(walked.indexOf('cp-null-tie-b') > walked.indexOf('cp-due-tomorrow'), 'a thread with no follow-up comes after every one with one');
  for (const gone of ['cp-deleted', 'cp-peer-private', 'cp-peer-private-g8', 'cp-g1']) assert.ok(!walked.includes(gone), gone);
  assert.ok(walked.includes('cp-op-private'), 'their own private thread');
  // The first page says how many; later pages do not count again. Every page says what day it is.
  assert.deepEqual([pages[0].total, pages[0].total_more], [expected.length, false]);
  assert.equal(pages[1].total, undefined);
  assert.equal(pages[1].due, undefined);
  for (const page of pages) assert.equal(page.today, day(0));
  // Each row carries what the list shows beside it.
  const first = pages[0].threads[0];
  for (const key of ['contact_name', 'contact_hidden', 'message_count', 'linked_items', 'follow_up_at', 'version']) assert.ok(key in first, key);
  // A page of fifty unless asked for fewer.
  assert.equal(threadListQuery.parse({}).limit, 50);
  const whole = await get(op.token, '/api/correspondence/threads');
  assert.deepEqual(whole.body.threads.map((t: { id: string }) => t.id), expected.slice(0, 50));
});

test('readable rows are decided before the cut: an outsider gets none and a total of 0, and a private thread is never counted for a peer', async () => {
  const none = await get(outsider.token, '/api/correspondence/threads');
  assert.deepEqual([none.body.threads, none.body.total, none.body.due, none.body.next], [[], 0, 0, null]);
  const peers = ids(await walk(app, peer.token, 'limit=3'));
  assert.deepEqual(peers, truth(peer.id));
  assert.ok(!peers.includes('cp-op-private'), 'another’s private thread');
  assert.ok(peers.includes('cp-peer-private') && peers.includes('cp-peer-private-g8'), 'their own private threads');
  const first = await get(peer.token, '/api/correspondence/threads?limit=1');
  assert.equal(first.body.total, truth(peer.id).length);
  assert.equal(first.body.due, truth(peer.id, isDue).length);
  // Another Unit Instance's lead reads only their own; asking for a unit one is not in gives nothing of it.
  assert.deepEqual(ids(await walk(app, g1.token)), ['cp-g1']);
  const across = await get(g1.token, '/api/correspondence/threads?unit_id=G8');
  assert.deepEqual([across.body.threads, across.body.total], [[], 0]);
  const asked = await get(op.token, '/api/correspondence/threads?unit_id=G1');
  assert.deepEqual([asked.body.threads, asked.body.total], [[], 0]);
});

test('the total and the follow-ups due are of every thread the reader may read, not the page, by the Unit Instance’s day', async () => {
  const page = await get(op.token, '/api/correspondence/threads?limit=1');
  assert.equal(page.body.threads.length, 1);
  assert.equal(page.body.total, truth(op.id).length);
  const due = truth(op.id, isDue);
  assert.ok(due.includes('cp-due-today') && due.includes('cp-op-private'), 'due on the Unit Instance’s day');
  assert.ok(!due.includes('cp-due-tomorrow'));
  assert.deepEqual([page.body.due, page.body.due_more, page.body.today], [due.length, false, day(0)]);
  // The follow-up filter shows exactly what the count said, a page at a time.
  const dueWalk = await walk(app, op.token, 'due=1&limit=2');
  assert.deepEqual(ids(dueWalk), due);
  assert.deepEqual([dueWalk[0].total, dueWalk[0].due], [due.length, due.length]);
  // The count goes with the other filters, as the button does.
  const waiting = await get(op.token, '/api/correspondence/threads?state=awaiting_reply&limit=1');
  assert.equal(waiting.body.total, truth(op.id, (r) => r.state === 'awaiting_reply').length);
  assert.equal(waiting.body.due, truth(op.id, (r) => r.state === 'awaiting_reply' && isDue(r)).length);

  // The same follow-up day, on an instance whose day is still behind it, is not due there.
  const behind = await startApp({ VANTAGE_TIMEZONE: 'Pacific/Pago_Pago' });
  try {
    const lead = await behind.setupOperator();
    put(behind.ctx, lead.id, { follow: day(0) });
    const there = await behind.call('GET', '/api/correspondence/threads', { token: lead.token });
    assert.deepEqual([there.body.total, there.body.due, there.body.today], [1, 0, zonedDay('Pacific/Pago_Pago')]);
    assert.ok(there.body.today < day(0));
  } finally { await behind.close(); }
});

test('mine, a state and a search narrow the list and never widen it', async () => {
  const mine = ids(await walk(app, peer.token, 'mine=1&limit=4'));
  assert.deepEqual(mine, truth(peer.id, (r) => r.owner_id === peer.id));
  assert.ok(mine.length >= 6);
  const first = await get(peer.token, '/api/correspondence/threads?mine=1');
  assert.equal(first.body.total, mine.length);
  assert.deepEqual(ids(await walk(app, op.token, 'state=resolved')), truth(op.id, (r) => r.state === 'resolved'));
  // A search's wildcards are the characters themselves.
  assert.deepEqual(ids(await walk(app, op.token, `q=${encodeURIComponent('100%')}`)), ['cp-percent']);
  assert.deepEqual(ids(await walk(app, op.token, 'q=file_a')), ['cp-underscore']);
  assert.deepEqual(ids(await walk(app, outsider.token, 'q=budget')), []);
});

test('a list asks within bounds: its size, its filters and its cursor', async () => {
  for (const q of ['limit=0', 'limit=101', 'limit=abc', 'mine=2', 'due=yes', 'state=lost', `cursor=${'x'.repeat(401)}`, `q=${'x'.repeat(201)}`]) {
    const res = await get(op.token, `/api/correspondence/threads?${q}`);
    assert.equal(res.status, 400, `${q}: ${JSON.stringify(res.body)}`);
  }
  for (const torn of [Buffer.from('["2026-01-01"]').toString('base64url'), Buffer.from('not json').toString('base64url'), Buffer.from('[1,"x","y"]').toString('base64url'), 'x']) {
    const res = await get(op.token, `/api/correspondence/threads?cursor=${torn}`);
    assert.equal(res.status, 400, torn);
    assert.ok(res.body.fieldErrors.cursor);
  }
  assert.equal((await get(op.token, '/api/correspondence/threads?limit=100')).status, 200);
  assert.equal((await app.call('GET', '/api/correspondence/threads')).status, 401);
});

test('a page reads a fixed number of statements however many threads are on it, and writes nothing to the audit trail', async () => {
  for (let i = 0; i < 45; i++) put(app.ctx, op.id, { follow: day(20 + (i % 9)), updated: `2026-02-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z` });
  const db = app.ctx.db;
  const prepare = db.prepare;
  const count = async (query: string) => {
    await get(op.token, `/api/correspondence/threads?${query}`);
    let n = 0;
    db.prepare = ((sql: string) => { n += 1; return prepare.call(db, sql); }) as typeof db.prepare;
    try { await get(op.token, `/api/correspondence/threads?${query}`); } finally { db.prepare = prepare; }
    return n;
  };
  const few = await count('limit=5');
  const many = await count('limit=60');
  assert.ok(few >= 3, `counted ${few}`);
  assert.equal(many, few, `a page of 60 read ${many} statements, a page of 5 read ${few}`);
  assert.ok(many <= 25, `a page read ${many} statements`);
  const cursor = (await get(op.token, '/api/correspondence/threads?limit=5')).body.next;
  assert.ok(await count(`limit=60&cursor=${encodeURIComponent(cursor)}`) < few, 'a later page counts nothing again');

  const audited = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ?').get(op.id) as { n: number }).n;
  const before = audited();
  await walk(app, op.token, 'limit=10');
  assert.equal(audited(), before, 'reading threads is not audited, as it never was');
});

test('a reader’s own thread past the first 300 of a unit’s is reachable and counted', async () => {
  const on = await startApp({ VANTAGE_TIMEZONE: TZ });
  try {
    const lead = await on.setupOperator();
    const marine = await on.register('cpmarine');
    await enroll(on, lead.token, 'G8', marine.id);
    const reader = { id: marine.id, token: (await on.login('cpmarine')).body.token };
    // 320 of the unit's threads with follow-ups, a third of them long since resolved: every one sorts before a thread
    // with none. The old list stopped at 300 of them and never reached the reader's own.
    on.ctx.db.transaction(() => {
      for (let i = 0; i < 320; i++) put(on.ctx, lead.id, { follow: day(-400 + i), state: i % 3 ? 'awaiting_reply' : 'resolved', updated: `2026-03-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z` });
    })();
    const own = put(on.ctx, marine.id, { subject: 'My own claim, with nothing owed back yet', id: 'cp-own' });

    const first = await on.call('GET', '/api/correspondence/threads', { token: reader.token });
    assert.equal(first.status, 200);
    assert.equal(first.body.threads.length, 50);
    assert.ok(!first.body.threads.some((t: { id: string }) => t.id === own), 'not on the first page');
    assert.deepEqual([first.body.total, first.body.total_more], [321, false], 'the total counts it');
    assert.equal(first.body.due, 320 - Math.ceil(320 / 3), 'every open follow-up, none resolved');

    const walked = ids(await walk(on, reader.token));
    assert.equal(walked.length, 321);
    assert.equal(new Set(walked).size, 321);
    assert.equal(walked.indexOf(own), 320, 'reached by paging, past where the old list stopped');

    const mine = await on.call('GET', '/api/correspondence/threads?mine=1', { token: reader.token });
    assert.deepEqual(mine.body.threads.map((t: { id: string }) => t.id), [own], 'and found at once among the unit’s by asking for only theirs');
    assert.deepEqual([mine.body.total, mine.body.next], [1, null]);
  } finally { await on.close(); }
});

test('a piece of work’s own thread list says how many it holds when it is cut, and its picker leaves out what is linked', async () => {
  const item = await app.call('POST', '/api/work/items', { token: op.token, body: { title: 'Aged obligation 4410', unit_id: 'G8', visibility: 'unit' } });
  assert.equal(item.status, 201, JSON.stringify(item.body));
  const itemId = item.body.id as string;
  const db = app.ctx.db;
  const link = db.prepare('INSERT INTO thread_links (id, thread_id, work_item_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)');
  const linked: string[] = [];
  db.transaction(() => {
    for (let i = 0; i < ITEM_THREADS_SHOWN; i++) {
      const id = put(app.ctx, op.id, { follow: day(30 + (i % 50)), subject: `Linked ${i}` });
      link.run(`cp-link-${i}`, id, itemId, op.id, at);
      linked.push(id);
    }
  })();

  // Full and not cut: no word of a cut.
  const full = await get(op.token, `/api/correspondence/items/${itemId}/threads`);
  assert.equal(full.status, 200);
  assert.equal(full.body.length, ITEM_THREADS_SHOWN);
  assert.equal(full.headers.get('x-vantage-rows'), null);

  // Two more, and it says what it shows of how many.
  for (const n of [0, 1]) { const id = put(app.ctx, op.id, { subject: `Linked late ${n}` }); link.run(`cp-link-late-${n}`, id, itemId, op.id, at); linked.push(id); }
  const cut = await get(op.token, `/api/correspondence/items/${itemId}/threads`);
  assert.equal(cut.body.length, ITEM_THREADS_SHOWN);
  assert.equal(cut.headers.get('x-vantage-rows'), `${ITEM_THREADS_SHOWN}/${ITEM_THREADS_SHOWN + 2}`);
  const counted = await get(op.token, `/api/correspondence/threads?work_item_id=${itemId}&limit=1`);
  assert.equal(counted.body.total, ITEM_THREADS_SHOWN + 2, 'what the work’s page reads to say so');
  assert.deepEqual(ids(await walk(app, op.token, `work_item_id=${itemId}&limit=100`)).sort(), [...linked].sort());

  // The picker: what matches, not linked here yet, a few at a time with how many there are.
  const offered = await get(op.token, `/api/correspondence/threads?exclude_item=${itemId}&limit=12`);
  assert.equal(offered.body.threads.length, 12);
  assert.ok(!offered.body.threads.some((t: { id: string }) => linked.includes(t.id)));
  assert.equal(offered.body.total, truth(op.id).length - linked.length);
  const searched = await get(op.token, `/api/correspondence/threads?exclude_item=${itemId}&q=${encodeURIComponent('100%')}&limit=12`);
  assert.deepEqual(searched.body.threads.map((t: { id: string }) => t.id), ['cp-percent']);

  // A piece of work the reader may not open narrows nothing for them: it is refused, not answered.
  const hidden = await app.call('POST', '/api/work/items', { token: op.token, body: { title: 'Only mine', visibility: 'private' } });
  assert.equal(hidden.status, 201, JSON.stringify(hidden.body));
  for (const q of [`work_item_id=${hidden.body.id}`, `exclude_item=${hidden.body.id}`]) {
    assert.ok([403, 404].includes((await get(peer.token, `/api/correspondence/threads?${q}`)).status), q);
    assert.ok([403, 404].includes((await get(g1.token, `/api/correspondence/threads?${q.replace(hidden.body.id, itemId)}`)).status), q);
  }
  assert.ok([403, 404].includes((await get(g1.token, `/api/correspondence/items/${itemId}/threads`)).status));
});
