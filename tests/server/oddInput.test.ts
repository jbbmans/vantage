import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, today } from './helpers.ts';

/**
 * A value nobody meant to send is the request's fault, never the server's: it is refused in words, or read as the nearest
 * thing it can mean. Each of these was once answered "The server could not complete that request" and logged as a failure.
 */

/** Names every object in JavaScript has, which a list read by name must not take for an entry of its own. */
const NOT_OURS = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];

test('an address, a sort or a page nobody meant is answered in words, and nothing is logged as a failure', async (t) => {
  const app = await startApp();
  const logged: unknown[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { logged.push(args); });
  try {
    const op = await app.setupOperator();
    const get = (path: string, token?: string) => app.call('GET', path, { token });
    for (const path of ['/api/work/items/%E0%A4%A', '/api/work/items/100%', '/api/records/activities/%']) {
      const broken = await get(path, op.token);
      assert.equal(broken.status, 400, `${path}: ${broken.text}`);
      assert.deepEqual(broken.body, { error: 'That address cannot be read. Check the link.', code: 'bad_address' });
    }
    for (const path of ['/%E0%A4%A', '/api/brand/%E0%A4%A', '/api/public-support/%', '/api/orgs/%E0%A4%A']) assert.ok((await get(path)).status < 500, path);

    for (const sort of NOT_OURS) assert.equal((await get(`/api/work/items?sort=${sort}`, op.token)).status, 200, `sort=${sort}`);
    for (const table of ['activities', 'tasks', 'goals', 'duties']) {
      for (const q of ['offset=1e308', 'offset=1.5', 'limit=1.5', 'limit=1e308', 'limit=-3&offset=-1', 'limit=NaN']) assert.equal((await get(`/api/records/${table}?${q}`, op.token)).status, 200, `${table}?${q}`);
    }
    for (const q of ['to=text', 'from=9999-99-99&to=2026-01-01', 'to=2026-01-01', 'from=2026-02-01&to=2026-01-01']) {
      const usage = await get(`/api/platform/usage?${q}`, op.token);
      assert.equal(usage.status, 400, `usage?${q}: ${usage.text}`);
      assert.ok(usage.body.fieldErrors, usage.text);
    }
    assert.equal((await get('/api/platform/usage?from=2026-01-01&to=2026-02-01', op.token)).status, 200);
    assert.deepEqual(logged, []);
  } finally { await app.close(); }
});

test('a unit named by a word every list has is no unit, and a short name that is not text is refused at its field', async (t) => {
  const app = await startApp();
  const logged: unknown[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { logged.push(args); });
  try {
    const op = await app.setupOperator();
    const send = (method: string, path: string, body?: unknown) => app.call(method, path, { token: op.token, body });
    for (const name of NOT_OURS) {
      const asked = [
        await send('POST', '/api/org/units', { name: 'Audit Section', parent_id: name }),
        await send('POST', '/api/org/roles', { unit_id: name, name: 'Clerk', permissions: 0 }),
        await send('POST', `/api/org/team/${op.id}/roles`, { unit_id: name, role_id: 'G8:sncoic' }),
        await send('POST', `/api/org/units/${name}/join-codes`, { max_uses: 1 }),
        await send('PUT', `/api/org/units/${name}`, { name: 'Audit Section' }),
        await send('PUT', `/api/org/units/${name}/members/${op.id}`, { position: 'Clerk' }),
        await send('DELETE', `/api/org/units/${name}`),
      ];
      for (const [i, r] of asked.entries()) assert.ok(r.status >= 400 && r.status < 500, `${name} ${i}: ${r.status} ${r.text}`);
    }
    for (const [field, values] of Object.entries({ short_name: [true, 7, ['A'], { a: 1 }], location: [7, { a: 1 }], name: [7, { a: 1 }], code: [{ a: 1 }], echelon: [{ a: 1 }] })) {
      for (const value of values) {
        const made = await send('POST', '/api/org/units', { name: 'Audit Section', parent_id: 'G8', [field]: value });
        assert.equal(made.status, 400, `new unit, ${field}: ${JSON.stringify(value)}: ${made.text}`);
        assert.ok(made.body.fieldErrors?.[field], made.text);
        const changed = await send('PUT', '/api/org/units/G8', { [field]: value });
        if (field !== 'code') assert.equal(changed.status, 400, `the unit, ${field}: ${JSON.stringify(value)}: ${changed.text}`);
      }
    }
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM units').get() as { n: number }).n, 1, 'no unit was made');
    assert.deepEqual(logged, []);
  } finally { await app.close(); }
});

test('a choice sent empty is no choice: a new record starts with the usual one, and one that is here keeps its own', async (t) => {
  const app = await startApp();
  const logged: unknown[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { logged.push(args); });
  try {
    const op = await app.setupOperator();
    const date = today();
    const records: Array<[table: string, fields: Record<string, unknown>, usual: Record<string, string>, other: Record<string, string>]> = [
      ['activities', { title: 'Reconciled the account', date }, { status: 'completed' }, { status: 'planned' }],
      ['projects', { name: 'Year-end close' }, { status: 'active', priority: 'medium' }, { status: 'completed', priority: 'high' }],
      ['tasks', { title: 'Send the forms' }, { status: 'planned', priority: 'medium' }, { status: 'active', priority: 'high' }],
      ['goals', { title: 'Close ten documents', target_value: 10 }, { type: 'quarterly', metric: 'manual', status: 'active' }, { type: 'annual', status: 'achieved' }],
      ['trainings', { title: 'Fiscal law', date }, { status: 'completed' }, { status: 'in_progress' }],
      ['awards', { name: 'Certificate of commendation', date }, { type: 'personal_award', status: 'planned' }, { status: 'submitted' }],
      ['counselings', { summary: 'Went over the month', date }, { type: 'monthly' }, { type: 'initial' }],
    ];
    for (const [table, fields, usual, other] of records) {
      for (const empty of [null, '']) {
        const emptied = Object.fromEntries(Object.keys(usual).map((k) => [k, empty]));
        const made = await app.call('POST', `/api/records/${table}`, { token: op.token, body: { ...fields, ...emptied, unit_id: empty } });
        assert.equal(made.status, 201, `${table} with ${JSON.stringify(emptied)}: ${made.text}`);
        for (const [k, v] of Object.entries(usual)) assert.equal(made.body[k], v, `${table}.${k}`);
        const set = await app.call('PUT', `/api/records/${table}/${made.body.id}`, { token: op.token, body: { ...other, version: made.body.version } });
        assert.equal(set.status, 200, `${table}: ${set.text}`);
        const kept = await app.call('PUT', `/api/records/${table}/${made.body.id}`, { token: op.token, body: { ...emptied, version: set.body.version } });
        assert.equal(kept.status, 200, `${table}: ${kept.text}`);
        for (const [k, v] of Object.entries(other)) assert.equal(kept.body[k], v, `${table}.${k} kept`);
        await app.call('DELETE', `/api/records/${table}/${made.body.id}`, { token: op.token });
      }
    }
    assert.deepEqual(logged, []);
  } finally { await app.close(); }
});

test('a case entry that names no earlier entry to correct is an entry of its own', async (t) => {
  const app = await startApp();
  const logged: unknown[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { logged.push(args); });
  try {
    const op = await app.setupOperator();
    const item = await app.call('POST', '/api/work/items', { token: op.token, body: { title: 'Synthetic order', reference: 'SYN-26-P-0001', unit_id: 'G8' } });
    for (const supersedes of ['', null, undefined]) {
      const added = await app.call('POST', `/api/work/items/${item.body.id}/entries`, { token: op.token, body: { kind: 'note', text: 'Called the vendor', supersedes } });
      assert.equal(added.status, 201, added.text);
    }
    assert.deepEqual(logged, []);
  } finally { await app.close(); }
});

test('a unit or a person nobody knows is refused in words wherever something is filed under one', async (t) => {
  const app = await startApp();
  const logged: unknown[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { logged.push(args); });
  try {
    const op = await app.setupOperator();
    const send = (method: string, path: string, body: unknown) => app.call(method, path, { token: op.token, body });
    const date = today();
    const entry = await send('POST', '/api/records/activities', { title: 'Reconciled the account', date });
    for (const unit_id of ['no-such-unit', '__proto__', 'G8\u0000']) {
      const moved = await send('PUT', `/api/records/activities/${entry.body.id}`, { unit_id });
      assert.deepEqual([moved.status, moved.body.fieldErrors], [400, { unit_id: 'No such unit.' }], `moving one: ${moved.text}`);
      for (const [path, body] of [
        ['/api/correspondence/contacts', { name: 'Example Vendor', visibility: 'private' }],
        ['/api/correspondence/threads', { subject: 'Synthetic thread', visibility: 'private' }],
        ['/api/studio/reports', { title: 'Synthetic report', period_start: date, period_end: date }],
        ['/api/records/activities', { title: 'Reconciled the account', date }],
      ] as Array<[string, object]>) {
        const refused = await send('POST', path, { ...body, unit_id });
        assert.equal(refused.status, 400, `${path} ${JSON.stringify(unit_id)}: ${refused.text}`);
        assert.deepEqual(refused.body.fieldErrors, { unit_id: 'No such unit.' }, path);
      }
    }
    // The same places take a private one in a unit there is, and one that is in none.
    for (const unit_id of ['G8', null, '']) {
      const kept = await send('POST', '/api/correspondence/contacts', { name: 'Example Vendor', visibility: 'private', unit_id });
      assert.ok(kept.status < 300, kept.text);
    }

    const nobody = await send('POST', '/api/platform/holds', { scope: 'user', subject_id: 'no-such-person', reason: 'Synthetic inquiry' });
    assert.equal(nobody.status, 400, nobody.text);
    assert.equal(nobody.body.error, 'A hold can name only a person who has an account.');
    // Somebody chosen before the form was turned to a record type is not named on that hold, nor in the trail.
    for (const path of ['/api/platform/holds', '/api/orgs/G8/holds']) {
      const typed = await send('POST', path, { scope: 'record_type', record_type: 'activities', subject_id: op.id, reason: 'Synthetic inquiry' });
      assert.ok(typed.status < 300, typed.text);
      assert.equal(typed.body.subject_id, null, path);
      const entry = app.ctx.db.prepare("SELECT subject_id FROM audit_log WHERE action = 'legal_hold_placed' AND entity_id = ?").get(typed.body.id) as { subject_id: string | null };
      assert.equal(entry.subject_id, null, path);
    }
    assert.deepEqual(logged, []);
  } finally { await app.close(); }
});
