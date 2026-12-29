import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enroll, startApp } from './helpers.ts';

/**
 * Every search for a person takes a name the way people write one: as it is said, as a roster prints it, with the rank
 * before it (last year's too), or part of it.
 */
/** A keyboard set to US English has no ñ or Á, so a name is typed without its marks as often as with them. */
const TYPED_ACCENTED = ['Álvarez', 'álvarez', 'ÁNGEL', 'Angel Alvarez', 'SSgt Munoz', 'Alvarez, Angel', 'MUÑOZ', 'angel mun'];
const TYPED = ['Sam Van Dyke', 'Van Dyke, Sam', 'SSgt Van Dyke', 'ssgt sam van dyke', 'Sgt Van Dyke, Sam', 'Sam J. Van Dyke', '  van   dy '];

test('a person is found by their full name, last name first, or with their rank, wherever people are looked for', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const sam = await app.register('savandyke', { first_name: 'Sam', last_name: 'Van Dyke', rank_id: 'SSgt' });
    // Shares a first name with one and a last name with the other, and is neither.
    const others = [await app.register('samavery', { first_name: 'Sam', last_name: 'Avery', rank_id: 'SSgt' }), await app.register('patvandyke', { first_name: 'Pat', last_name: 'Van Dyke', rank_id: 'Cpl' })];
    const angel = await app.register('amunoz', { first_name: 'Ángel', last_name: 'Muñoz-Álvarez', rank_id: 'SSgt' });
    for (const { id } of [sam, angel, ...others]) await enroll(app, op.token, 'G8', id);
    app.ctx.db.prepare("UPDATE users SET middle_initial = 'J' WHERE id = ?").run(sam.id);
    const get = async (path: string) => { const r = await app.call('GET', path, { token: op.token }); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`); return r.body; };
    const made = async (path: string, body: object) => { const r = await app.call('POST', path, { token: op.token, body }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.id as string; };
    const section = await made('/api/org/units', { name: 'Synthetic Section', short_name: 'SYNS', parent_id: 'G8' });
    const task = await made('/api/records/tasks', { title: 'Synthetic task', visibility: 'unit', unit_id: 'G8', assignee_id: sam.id });
    for (const { id } of [sam, angel]) await made('/api/orgs/G8/holds', { scope: 'user', subject_id: id, reason: 'Synthetic inquiry' });
    const searches: Record<string, (q: string) => Promise<string[]>> = {
      'Search': async (q) => (await get(`/api/search?q=${q}`)).results.filter((r: { type: string }) => r.type === 'person').map((r: { id: string }) => r.id),
      'People in the Unit Manager console': async (q) => (await get(`/api/orgs/G8/members?q=${q}`)).members.map((m: { id: string }) => m.id),
      'a supervisor': async (q) => (await get(`/api/org/units/G8/supervisor-candidates?q=${q}`)).results.map((m: { id: string }) => m.id),
      'an account to enroll': async (q) => (await get(`/api/org/directory?unit_id=${section}&q=${q}`)).results.map((m: { id: string }) => m.id),
      'Accounts': async (q) => (await get(`/api/platform/accounts?q=${q}`)).accounts.map((m: { id: string }) => m.id),
      'a hold': async (q) => (await get(`/api/orgs/G8/holds/people?q=${q}`)).people.map((m: { id: string }) => m.id),
      'someone to ask about a record': async (q) => (await get(`/api/records/tasks/${task}/people?q=${q}`)).people.map((m: { id: string }) => m.id),
      'the audit trail': async (q) => (await get(`/api/orgs/G8/audit?q=${q}`)).rows.flatMap((e: { subject_id: string | null }) => (e.subject_id ? [e.subject_id] : [])),
    };
    const missed: string[] = [];
    for (const [where, search] of Object.entries(searches)) {
      for (const typed of TYPED) {
        const found = await search(encodeURIComponent(typed));
        if (!found.includes(sam.id)) missed.push(`${where}: “${typed}”`);
        if (typed.includes('Sam ') || typed.endsWith(', Sam')) assert.deepEqual(found.filter((id) => id !== sam.id), [], `${where}: “${typed}” names one person`);
      }
      for (const typed of TYPED_ACCENTED) if (!(await search(encodeURIComponent(typed))).includes(angel.id)) missed.push(`${where}: “${typed}”`);
      assert.deepEqual(await search(encodeURIComponent('Sam Nobody')), [], where);
      assert.deepEqual(await search(encodeURIComponent(',.')), [], `${where}: marks alone are nobody's name`);
    }
    assert.deepEqual(missed, []);
    for (const where of ['People in the Unit Manager console', 'a supervisor', 'an account to enroll', 'Accounts', 'someone to ask about a record']) {
      assert.deepEqual(await searches[where]('savandyke'), [sam.id], `${where}: the username`);
    }

    // A username made from a card is its number, which these readers are never shown: no guess at it finds anybody.
    app.ctx.db.prepare("UPDATE users SET username = 'edipi-1234567890' WHERE id = ?").run(sam.id);
    for (const where of ['a supervisor', 'an account to enroll', 'someone to ask about a record', 'the audit trail']) {
      for (const typed of ['1234567890', 'edipi-1234567890', 'edipi 12', '1234']) assert.deepEqual(await searches[where](encodeURIComponent(typed)), [], `${where}: “${typed}”`);
      assert.ok((await searches[where](encodeURIComponent('SSgt Van Dyke, Sam'))).includes(sam.id), where);
    }
  } finally { await app.close(); }
});
