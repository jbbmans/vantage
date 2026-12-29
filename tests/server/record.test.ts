import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { UMT_2WAY } from '../../shared/procedures.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let avery: { token: string; id: string };
let chen: { token: string; id: string };
let nco: { token: string; id: string };
let ftl: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  avery = await app.register('avery');
  chen = await app.register('chen');
  nco = await app.register('nco');
  ftl = await app.register('ftl');
  await enroll(app, op.token, 'G8', avery.id);
  await enroll(app, op.token, 'G8', chen.id);
  await enroll(app, op.token, 'G8', nco.id, 'nco');
  await enroll(app, op.token, 'G8', ftl.id, 'fire-team-leader');
  for (const p of [avery, chen, nco, ftl]) p.token = (await app.login(p === avery ? 'avery' : p === chen ? 'chen' : p === nco ? 'nco' : 'ftl')).body.token;
});
after(async () => { await app.close(); });

const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const get = (token: string, path: string) => app.call('GET', path, { token });

async function item(reference: string) {
  const made = await post(op.token, '/api/work/items', { unit_id: 'G8', title: '2-Way UMT', reference });
  await post(op.token, `/api/work/items/${made.body.id}/procedure`, { key: UMT_2WAY.key });
  return made.body.id as string;
}

test('claiming shows up in assigned work immediately and earns no contribution credit', async () => {
  const id = await item('SYN-R-1');
  await post(avery.token, `/api/work/items/${id}/claim`);
  const assigned = await get(avery.token, '/api/record/assigned');
  assert.ok(assigned.body.some((a: any) => a.id === id), 'claimed work is on the assigned list');
  const mine = assigned.body.find((a: any) => a.id === id);
  assert.equal(mine.next_step.key, 'identify', 'the next step comes from the procedure');
  const summary = await get(avery.token, '/api/record/summary');
  assert.equal(summary.body.contributions.documents_researched, 0);
  assert.equal(summary.body.contributions.resolved_work, 0);
  assert.ok(summary.body.definitions.documents_researched);
});

test('assigned work and the Record summary run the same statements for five documents held as for forty', async () => {
  await app.register('delacruz');
  const db = app.ctx.db;
  const holder = (db.prepare("SELECT id FROM users WHERE username = 'delacruz'").get() as { id: string }).id;
  await enroll(app, op.token, 'G8', holder);
  const token = (await app.login('delacruz')).body.token as string;
  const held: string[] = [];
  const hold = async (count: number) => {
    while (held.length < count) {
      const id = await item(`SYN-A-${held.length}`);
      assert.equal((await post(token, `/api/work/items/${id}/claim`)).status, 200);
      // Every third is a step further along, so a reading that mixed up whose entries are whose would show.
      if (held.length % 3 === 0) {
        assert.equal((await post(token, `/api/work/items/${id}/entries`, { kind: 'observation', field: 'document_number', value_text: `SYN-A-${held.length}` })).status, 201);
        assert.equal((await post(token, `/api/work/items/${id}/entries`, { kind: 'observation', field: 'umt_amount', amount: '100' })).status, 201);
      }
      held.push(id);
    }
  };
  const prepare = db.prepare;
  const count = async (path: string) => {
    await get(token, path);
    let n = 0;
    db.prepare = ((sql: string) => { n += 1; return prepare.call(db, sql); }) as typeof db.prepare;
    try {
      const res = await get(token, path);
      assert.equal(res.status, 200);
      return { n, body: res.body };
    } finally { db.prepare = prepare; }
  };
  await hold(5);
  const few = [await count('/api/record/assigned'), await count('/api/record/summary')];
  await hold(40);
  const many = [await count('/api/record/assigned'), await count('/api/record/summary')];
  assert.deepEqual([few[0].body.length, many[0].body.length, many[1].body.assigned.total], [5, 40, 40]);
  assert.equal(new Set(many[0].body.map((a: any) => a.next_step?.key)).size, 2, 'documents at two different steps');
  for (const id of held.slice(0, 6)) {
    const page = (await get(token, `/api/work/items/${id}`)).body;
    assert.equal(many[0].body.find((a: any) => a.id === id).next_step.key, page.case.progress.next, 'the next step the document itself shows');
  }
  assert.equal(many[0].n, few[0].n, `forty documents read ${many[0].n} statements, five read ${few[0].n}`);
  assert.equal(many[1].n, few[1].n, `the summary over forty read ${many[1].n} statements, over five ${few[1].n}`);
});

test('one document is one document, however many entries and stage changes it has', async () => {
  const id = await item('SYN-R-2');
  await post(avery.token, `/api/work/items/${id}/claim`);
  for (const field of ['umt_amount', 'current_award', 'invoice_amount']) {
    await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'observation', field, amount: '100' });
  }
  await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'ready_for_action' });
  await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'waiting', waiting_category: 'approval' });
  await post(avery.token, `/api/work/items/${id}/stage`, { stage: 'researching' });
  const s = (await get(avery.token, '/api/record/summary')).body.contributions;
  assert.equal(s.documents_researched, 1);
  assert.equal(s.research_actions, 3);
  const history = (await get(avery.token, '/api/record/contributions')).body.rows;
  const row = history.find((h: any) => h.item.id === id);
  assert.equal(row.research, 3);
  assert.equal(row.item.open, true);
});

test('after a handoff each person keeps their own count; the section counts the document once', async () => {
  const id = await item('SYN-R-3');
  await post(avery.token, `/api/work/items/${id}/claim`);
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'Invoice B is on the wrong line.' });
  await post(avery.token, `/api/work/items/${id}/handoff`, { to_user_id: chen.id, note: 'Finding recorded; needs the funding decision.' });
  await post(chen.token, `/api/work/items/${id}/entries`, { kind: 'decision', decision: 'funding_decision', choice: 'refer_for_review', rationale: 'Sufficiency rule unclear.' });

  const averyHistory = (await get(avery.token, '/api/record/contributions')).body.rows.find((h: any) => h.item.id === id);
  assert.ok(averyHistory, 'Avery keeps the work in her history after handing it off');
  assert.equal((await get(avery.token, '/api/record/assigned')).body.some((a: any) => a.id === id), false, 'but no longer holds it');
  assert.equal((await get(chen.token, '/api/record/assigned')).body.some((a: any) => a.id === id), true);

  const workload = await get(ftl.token, '/api/work/workload?unit_id=G8');
  assert.equal(workload.status, 200, JSON.stringify(workload.body));
  const byId = Object.fromEntries(workload.body.members.map((m: any) => [m.id, m]));
  assert.ok(byId[avery.id].documents_researched >= 1);
  assert.ok(byId[chen.id].documents_researched >= 1);
  const sumOfPeople = workload.body.members.reduce((n: number, m: any) => n + m.documents_researched, 0);
  assert.ok(workload.body.section.documents_researched < sumOfPeople, 'a shared document is counted once for the section');
  assert.ok(workload.body.limitations.some((l: string) => /not evidence of zero work/.test(l)));
});

test('workload needs VIEW_RECORDS, and names people only for those who may open member detail', async () => {
  assert.equal((await get(avery.token, '/api/work/workload?unit_id=G8')).status, 403, 'a Marine does not see the section breakdown');
  const ncoView = await get(nco.token, '/api/work/workload?unit_id=G8');
  assert.equal(ncoView.status, 200);
  assert.equal(ncoView.body.members_visible, false);
  assert.deepEqual(ncoView.body.members, []);
  const ftlView = await get(ftl.token, '/api/work/workload?unit_id=G8');
  assert.equal(ftlView.body.members_visible, true);
  const logged = app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'view_team_workload' AND actor_id = ?").get(ftl.id) as { n: number };
  assert.ok(logged.n >= 1, 'opening the per-person breakdown is logged');
  assert.equal((await get(ftl.token, '/api/work/workload?unit_id=NOPE')).status, 403);
});

test('a draft is built only from the person’s own facts, cites them, and is invisible to everyone else', async () => {
  const id = await item('SYN-R-4');
  await post(avery.token, `/api/work/items/${id}/claim`);
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'observation', field: 'current_award', amount: '91250', system: 'DAI' });
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'funds_check', result: 'PASSED', system: 'DAI' });
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'action_submitted', step: 'submit_modification', reference: 'P00002' });
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report line cleared' });

  assert.equal((await post(chen.token, '/api/record/drafts/from-work', { work_item_id: id })).status, 403, 'no facts of your own, no draft');
  const draft = await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  assert.equal(draft.body.wording_source, 'template');
  assert.ok(draft.body.facts.length >= 3);
  const eventIds = new Set(app.ctx.db.prepare('SELECT id FROM work_events WHERE work_item_id = ? AND actor_id = ?').all(id, avery.id).map((r: any) => r.id));
  assert.ok(draft.body.facts.every((f: any) => eventIds.has(f.source.event_id)), 'every fact names one of her own events');
  assert.match(draft.body.wording, /SYN-R-4/);

  for (const who of [op, ftl, chen]) {
    assert.equal((await app.call('PUT', `/api/record/drafts/${draft.body.id}`, { token: who.token, body: { wording: 'mine now' } })).status, 404);
    assert.equal((await post(who.token, `/api/record/drafts/${draft.body.id}/save`)).status, 404);
    const theirs = (await get(who.token, '/api/record/drafts')).body;
    assert.ok(!theirs.some((d: any) => d.id === draft.body.id), 'drafts list only the caller’s own');
  }

  const edited = await app.call('PUT', `/api/record/drafts/${draft.body.id}`, { token: avery.token, body: { wording: 'Researched and cleared a 2-Way UMT.', version: draft.body.version } });
  assert.equal(edited.body.wording_source, 'person', 'edited wording is marked as the person’s own');
  const saved = await post(avery.token, `/api/record/drafts/${draft.body.id}/save`);
  assert.equal(saved.status, 201);
  const activity = app.ctx.db.prepare('SELECT visibility, user_id FROM activities WHERE id = ?').get(saved.body.activity_id) as { visibility: string; user_id: string };
  assert.equal(activity.visibility, 'private');
  assert.equal(activity.user_id, avery.id);
  assert.equal((await post(avery.token, `/api/record/drafts/${draft.body.id}/save`)).status, 409, 'saved once');

  const practice = await get(avery.token, '/api/record/practice');
  assert.equal(practice.status, 200);
  const umt = practice.body.procedures.find((p: any) => p.key === UMT_2WAY.key);
  assert.ok(umt && umt.worked >= 1 && umt.verified >= 1, 'the procedure she worked, and that it reached a verified outcome');
  assert.equal(umt.short, UMT_2WAY.short);
  const newcomer = await app.register('practicenew');
  assert.deepEqual((await get(newcomer.token, '/api/record/practice')).body.procedures, [], 'read from the caller’s own case history alone');
});

test('a draft worded longer than an entry holds is refused by name, not cut on its way into the record', async () => {
  const id = await item('SYN-R-LONG');
  await post(avery.token, `/api/work/items/${id}/claim`);
  await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'observation', field: 'current_award', amount: '91250', system: 'DAI' });
  const draft = (await post(avery.token, '/api/record/drafts/from-work', { work_item_id: id })).body;
  const worded = (n: number) => app.call('PUT', `/api/record/drafts/${draft.id}`, { token: avery.token, body: { wording: `${'a'.repeat(n - 4)} end` } });
  assert.equal((await worded(2001)).status, 200, 'the draft itself keeps longer words');
  const refused = await post(avery.token, `/api/record/drafts/${draft.id}/save`);
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /2,000 characters.*2,001/);
  assert.ok(refused.body.fieldErrors.wording);
  assert.equal((await worded(2000)).status, 200);
  const saved = await post(avery.token, `/api/record/drafts/${draft.id}/save`);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const kept = app.ctx.db.prepare('SELECT result FROM activities WHERE id = ?').get(saved.body.activity_id) as { result: string };
  assert.ok(kept.result.length === 2000 && kept.result.endsWith(' end'), 'every word of it');
});

test('career steps and plans belong to their owner alone', async () => {
  const step = await post(avery.token, '/api/record/career/steps', { title: 'Complete Corporals Course DEP', category: 'pme', status: 'in_progress', source_label: 'MarineNet catalog', source_url: 'https://www.marinenet.usmc.mil' });
  assert.equal(step.status, 201, JSON.stringify(step.body));
  assert.equal(step.body.source_checked_on, null, 'an unchecked source is recorded as unverified');
  assert.equal((await post(avery.token, '/api/record/career/steps', { title: 'x', source_url: 'javascript:alert(1)' })).status, 400);
  await app.call('PUT', '/api/record/career/profile', { token: avery.token, body: { military_goal: 'Sergeant by 2028', civilian_interests: 'Financial analysis' } });

  for (const who of [op, ftl]) {
    assert.equal((await app.call('PUT', `/api/record/career/steps/${step.body.id}`, { token: who.token, body: { title: 'hijack' } })).status, 404);
    assert.equal((await app.call('DELETE', `/api/record/career/steps/${step.body.id}`, { token: who.token })).status, 404);
    const theirs = (await get(who.token, '/api/record/career')).body;
    assert.ok(!theirs.steps.some((s: any) => s.id === step.body.id));
    assert.notEqual(theirs.plan?.military_goal, 'Sergeant by 2028');
  }
  const mine = (await get(avery.token, '/api/record/career')).body;
  assert.equal(mine.plan.military_goal, 'Sergeant by 2028');
  assert.equal(mine.steps[0].title, 'Complete Corporals Course DEP');
});

test('the Record refuses a window that does not parse', async () => {
  assert.equal((await get(avery.token, '/api/record/summary?from=2026-09-30&to=2026-09-01')).status, 400);
  assert.equal((await get(avery.token, '/api/record/summary?from=yesterday')).status, 400);
});

test('importing a sheet again credits nothing on the documents it changed to whoever imported it', async () => {
  const sheet = async (token: string, amount: string) => {
    const source = await app.call('POST', '/api/work/sources', { token, raw: Buffer.from(`Document Number,Condition,UMT Amount\r\nSYN-RE-1,UMT open,${amount}\r\n`), headers: { 'content-type': 'text/csv', 'x-filename': 'umt.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    assert.equal(source.status, 201, JSON.stringify(source.body));
    const done = await post(token, '/api/work/imports', {
      source_file_id: source.body.id, sheet_name: '', header_row: 1, key_columns: ['Document Number'],
      mapping: { 'Document Number': 'reference', Condition: 'title', 'UMT Amount': 'amount' }, unit_id: 'G8', visibility: 'unit',
    });
    assert.equal(done.status, 201, JSON.stringify(done.body));
  };
  await sheet(op.token, '100.00');
  const { id } = app.ctx.db.prepare("SELECT id FROM work_items WHERE reference = 'SYN-RE-1'").get() as { id: string };
  await post(op.token, `/api/work/items/${id}/procedure`, { key: UMT_2WAY.key });
  await post(avery.token, `/api/work/items/${id}/claim`);
  assert.equal((await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'finding', text: 'The award line is short.' })).status, 201);
  assert.equal((await post(avery.token, `/api/work/items/${id}/entries`, { kind: 'verification', check: 'condition_cleared', result: 'verified', reference: 'UMT report line cleared' })).status, 201);
  // The leader's only act on the document is passing it on, which stays theirs to see.
  assert.equal((await post(op.token, `/api/work/items/${id}/handoff`, { to_user_id: chen.id, note: 'Please check the total.' })).status, 200);

  const practiced = async (token: string) => (await get(token, '/api/record/practice')).body.procedures.find((p: any) => p.key === UMT_2WAY.key);
  const listed = async (token: string) => (await get(token, '/api/record/contributions')).body.rows.find((h: any) => h.item.id === id);
  const before = [await practiced(avery.token), await listed(avery.token)];
  await sheet(nco.token, '140.00');
  const revised = app.ctx.db.prepare("SELECT actor_id FROM work_events WHERE work_item_id = ? AND kind = 'source_revised'").all(id) as Array<{ actor_id: string }>;
  assert.deepEqual(revised.map((e) => e.actor_id), [nco.id], 'the import changed the document');

  assert.equal(await practiced(nco.token), undefined, 'whoever imported the sheet has not worked the procedure');
  assert.equal(await listed(nco.token), undefined, 'and has no contribution on the document');
  assert.deepEqual([await practiced(avery.token), await listed(avery.token)], before, 'the person who did the work has what they had');
  assert.ok(await listed(op.token), 'a hand-off is still listed for whoever made it');
  assert.equal(await practiced(op.token), undefined, 'and is not practice');
});

test('work that needs a decision comes soonest due first, says how much there is, and keeps a place for stuck work with no due date', async () => {
  assert.equal((await post(op.token, '/api/org/units', { name: 'G8 Fiscal', short_name: 'FISCAL', code: 'fiscal', parent_id: 'G8' })).status, 201);
  const add = async (reference: string, stage: string, state: string, due: string | null) => {
    const made = await post(op.token, '/api/work/items', { unit_id: 'FISCAL', title: 'Synthetic aged obligation', reference });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    app.ctx.db.prepare('UPDATE work_items SET stage = ?, state = ?, due_date = ? WHERE id = ?').run(stage, state, due, made.body.id);
  };
  for (let n = 1; n <= 12; n += 1) await add(`SYN-D-${String(n).padStart(2, '0')}`, 'researching', 'in_progress', `2026-02-${String(n).padStart(2, '0')}`);
  await add('SYN-D-BLOCKED', 'blocked', 'in_progress', null);
  await add('SYN-D-BLOCKED-2', 'blocked', 'in_progress', null);
  await add('SYN-D-BLOCKED-3', 'blocked', 'in_progress', null);
  await add('SYN-D-OPEN', 'researching', 'in_progress', null);
  // The one that has waited longest was brought in last, and stands at another stage than the rest.
  await add('SYN-D-ZZ', 'waiting', 'waiting', '2025-06-01');

  const read = (await get(op.token, '/api/work/workload?unit_id=FISCAL')).body;
  const listed = read.attention.map((i: any) => i.reference);
  assert.deepEqual(listed.slice(0, 4), ['SYN-D-ZZ', 'SYN-D-01', 'SYN-D-02', 'SYN-D-03']);
  assert.equal(listed.length, 6);
  assert.equal(listed.filter((r: string) => r.startsWith('SYN-D-BLOCKED')).length, 2, 'overdue work does not push all of it off the list, nor does it take more than its two places');
  assert.equal(read.attention_total, 16, 'and the count is of all of it');
});

test('the workload reads the open documents alone, however many the unit has closed, and answers the same', async () => {
  assert.equal((await post(op.token, '/api/org/units', { name: 'G8 Archive', short_name: 'ARCHIVE', code: 'archive', parent_id: 'G8' })).status, 201);
  const db = app.ctx.db;
  const at = '2026-09-01T12:00:00.000Z';
  const document = db.prepare(`INSERT INTO work_items (id, unit_id, owner_id, visibility, natural_key, row_hash, source_row, title, due_date, state, stage, data, created_at, updated_at)
                               VALUES (?, 'ARCHIVE', ?, 'unit', ?, 'x', 0, 'Synthetic aged obligation', ?, ?, ?, '{}', ?, ?)`);
  const add = db.transaction((prefix: string, count: number, stands: ReadonlyArray<readonly [string, string]>) => {
    for (let n = 0; n < count; n += 1) document.run(`${prefix}-${n}`, op.id, `${prefix}-${n}`, `2026-10-${String(1 + (n % 28)).padStart(2, '0')}`, ...stands[n % stands.length], at, at);
  });
  const prepare = db.prepare;
  const read = async () => {
    let rows = 0;
    db.prepare = ((sql: string) => {
      const statement = prepare.call(db, sql);
      if (!/FROM work_items w LEFT JOIN projects/.test(sql)) return statement;
      return { all: (...args: unknown[]) => { const got = Reflect.apply(statement.all, statement, args) as unknown[]; rows += got.length; return got; } };
    }) as typeof db.prepare;
    try {
      const res = await get(op.token, '/api/work/workload?unit_id=ARCHIVE');
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { rows, body: res.body };
    } finally { db.prepare = prepare; }
  };
  add('GROW-OPEN', 50, [['open', 'not_started'], ['in_progress', 'researching'], ['waiting', 'waiting'], ['in_progress', 'blocked'], ['in_progress', 'verification_required']]);
  const few = await read();
  add('GROW-DONE', 500, [['resolved', 'resolved'], ['not_applicable', 'not_applicable']]);
  const many = await read();
  assert.deepEqual([few.rows, few.body.section.open], [50, 50]);
  assert.equal(many.rows, 50, 'the closed documents are not read');
  assert.deepEqual(many.body, few.body);
});

test('Contributions says how many documents it holds and gives them all, a page at a time', async () => {
  const db = app.ctx.db;
  const worker = await app.register('okafor');
  const now = () => new Date().toISOString();
  const made = db.transaction(() => {
    const document = db.prepare(`INSERT INTO work_items (id, owner_id, visibility, natural_key, row_hash, source_row, title, reference, data, created_at, updated_at)
                                 VALUES (?, ?, 'private', ?, 'x', 0, 'Synthetic aged obligation', ?, '{}', ?, ?)`);
    const event = db.prepare("INSERT INTO work_events (id, work_item_id, actor_id, kind, body, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    // SYN-C-1 was worked first, and SYN-C-61 last. The first has more entries than its card lists.
    for (let n = 1; n <= 61; n += 1) {
      const at = new Date(Date.now() - (62 - n) * 60_000).toISOString();
      document.run(`page-${n}`, worker.id, `SYN-C-${n}`, `SYN-C-${n}`, at, at);
      for (let e = 0; e < (n === 1 ? 14 : 1); e += 1) event.run(`page-${n}-${e}`, `page-${n}`, worker.id, 'finding', '{"text":"Paid twice."}', at, at);
    }
    // Holding a document is on none of these lists, so it is not counted either.
    document.run('page-held', worker.id, 'SYN-C-HELD', 'SYN-C-HELD', now(), now());
    event.run('page-held-0', 'page-held', worker.id, 'claimed', '{}', now(), now());
  });
  made();
  const first = (await get(worker.token, '/api/record/contributions')).body;
  assert.equal(first.total, 61);
  assert.equal(first.rows.length, 60);
  assert.equal(first.rows[0].item.reference, 'SYN-C-61', 'the newest first');
  const second = (await get(worker.token, `/api/record/contributions?offset=${first.next}`)).body;
  assert.deepEqual([second.total, second.next, second.rows.map((r: any) => r.item.reference)], [61, null, ['SYN-C-1']]);
  assert.deepEqual([second.rows[0].research, second.rows[0].events_total], [14, 14], 'and how many entries each document has');
  assert.equal((await get(worker.token, '/api/record/summary')).body.contributions.documents_researched, 61, 'the figure that opens the list');
  assert.equal((await get(worker.token, '/api/record/contributions?offset=-1')).status, 400);
});
