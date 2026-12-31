import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enroll, startApp } from './helpers.ts';
import { plainRunTogether } from '../../server/lib/people.ts';
import { withoutCardNumber } from '../../shared/cardUsername.ts';

/** An account made from a card is `edipi-` and the card's number (server/auth/cac.ts): the person's DoD ID. */
const CARD = { sam: '1234567890', twin: '1234567891', jose: '1234567892' };
const NUMBER = /edipi-|\b\d{10}\b/;

test('someone who signs in with a card is named to the people they work with by name, never by the card’s number', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const people = {
      sam: await app.register('savandyke', { first_name: 'Sam', last_name: 'Van Dyke', rank_id: 'SSgt' }),
      jose: await app.register('jmunoz', { first_name: 'José', last_name: 'Muñoz', rank_id: 'Cpl' }),
      twin: await app.register('samtwo', { first_name: 'Sam', last_name: 'Van Dyke', rank_id: 'Cpl' }),
      mate: await app.register('pmate', { first_name: 'Pat', last_name: 'O’Brien', rank_id: 'LCpl' }),
    };
    for (const key of ['sam', 'jose', 'mate'] as const) await enroll(app, op.token, 'G8', people[key].id);
    for (const [key, number] of Object.entries(CARD)) app.ctx.db.prepare('UPDATE users SET username = ?, edipi = ? WHERE id = ?').run(`edipi-${number}`, number, people[key as keyof typeof CARD].id);
    const as = async (token: string, method: string, path: string, body?: object) => { const r = await app.call(method, path, { token, body }); assert.ok(r.status < 300, `${method} ${path}: ${JSON.stringify(r.body)}`); return r.body; };
    const task = (await as(op.token, 'POST', '/api/records/tasks', { title: 'Synthetic task', visibility: 'unit', unit_id: 'G8', assignee_id: people.sam.id })).id as string;
    const on = `/api/records/tasks/${task}`;
    const offered = async (q: string) => (await as(people.mate.token, 'GET', `${on}/people?q=${encodeURIComponent(q)}`)).people as Array<{ id: string; username: string; name: string }>;
    const says = (body: string) => as(people.mate.token, 'POST', `${on}/comments`, { body });
    const told = (r: { told: Array<{ id: string }> }) => r.told.map((t) => t.id);

    // The comment box writes what the picker gives it after the @, and that names the person.
    const [sam] = await offered('SSgt Van Dyke');
    assert.deepEqual([sam.name, sam.username], ['SSgt Sam Van Dyke', 'SamVanDyke']);
    assert.deepEqual(told(await says(`@${sam.username} please look.`)), [people.sam.id]);
    assert.deepEqual(told(await as(op.token, 'POST', `${on}/comments`, { body: '@PatOBrien, and @SamVanDyke.' })), [people.mate.id, people.sam.id], 'a double name and an apostrophe are run together too');
    const [jose] = await offered('Muñoz');
    assert.match(jose.username, /^JoseMunoz\.[0-9a-f]{4}$/, 'an @ is followed by plain letters: a mark of their own tells who it is');
    assert.deepEqual(told(await says(`@${jose.username} as well`)), [people.jose.id]);

    // Two people of one name are told apart, and the name alone names neither.
    await enroll(app, op.token, 'G8', people.twin.id);
    const twins = await offered('Sam Van Dyke');
    assert.deepEqual(twins.map((t) => t.id).sort(), [people.sam.id, people.twin.id].sort());
    assert.notEqual(twins[0].username, twins[1].username);
    for (const t of twins) assert.deepEqual(told(await says(`@${t.username} please look.`)), [t.id]);
    assert.deepEqual((await says('@SamVanDyke please look.')).not_told, ['@samvandyke']);
    // No guess at a number is told whose it is.
    const guess = await says(`@edipi-${CARD.jose} is this you?`);
    assert.deepEqual([guess.told, guess.not_told.length], [[], 1]);
    await as(people.mate.token, 'DELETE', `${on}/comments/${guess.id}`);

    // A comment from when the picker still offered the number reads as the name, and stays one that names them when it is edited.
    const old = (await says('Who has this?')).id as string;
    app.ctx.db.prepare('UPDATE comments SET body = ?, mentions = ? WHERE id = ?').run(`@edipi-${CARD.sam} has this.`, JSON.stringify([people.sam.id]), old);
    await as(people.sam.token, 'POST', `${on}/comments`, { body: 'On it.' });
    const asked = await as(people.mate.token, 'POST', `${on}/requests`, { kind: 'clarification_request', addressee_id: people.sam.id, body: 'By when?' });
    const read = (await as(people.mate.token, 'GET', `${on}/comments`)).comments as Array<{ id: string; body: string; author_username: string | null }>;
    assert.equal(read.find((c) => c.id === old)!.body, '@SamVanDyke has this.');
    const taken = await as(people.mate.token, 'GET', '/api/me/export?format=json');
    assert.deepEqual(taken.comments.filter((c: { id: string }) => c.id === old).map((c: { body: string }) => c.body), ['@SamVanDyke has this.']);
    const edited = await as(people.mate.token, 'PUT', `${on}/comments/${old}`, { body: '@SamVanDyke has this now.' });
    assert.deepEqual([edited.mentions, edited.not_told], [[people.sam.id], []]);

    // An accent left off after the @ is no reason to lose whom a comment had named.
    app.ctx.db.prepare('UPDATE comments SET body = ?, mentions = ? WHERE id = ?').run(`@edipi-${CARD.jose} too.`, JSON.stringify([people.jose.id]), old);
    const again = ((await as(people.mate.token, 'GET', `${on}/comments`)).comments as Array<{ id: string; body: string }>).find((c) => c.id === old)!.body;
    assert.equal(again, '@JoseMunoz too.');
    assert.deepEqual((await as(people.mate.token, 'PUT', `${on}/comments/${old}`, { body: `${again} Please.` })).mentions, [people.jose.id]);

    const auditor = await app.register('uauditor');
    await enroll(app, op.token, 'G8', auditor.id);
    await as(op.token, 'POST', '/api/orgs/G8/roles', { user_id: auditor.id, role: 'auditor' });
    await as(op.token, 'POST', '/api/orgs/G8/roles', { user_id: people.sam.id, role: 'records' });
    const section = (await as(op.token, 'POST', '/api/org/units', { name: 'Synthetic Section', short_name: 'SYNS', parent_id: 'G8' })).id as string;
    app.ctx.db.prepare('INSERT INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, ?, NULL, ?)').run(people.sam.id, 'support', new Date().toISOString());
    const ticket = (await as(people.mate.token, 'POST', '/api/support/tickets', { subject: 'Synthetic question', body: 'How does this work?', category: 'other' })).id as string;
    app.ctx.db.prepare("INSERT INTO support_messages (id, ticket_id, author_id, body, internal, created_at) VALUES ('m1', ?, ?, 'Like this.', 0, ?)").run(ticket, people.sam.id, new Date().toISOString());
    const auditorToken = (await app.login('uauditor')).body.token as string;
    const seen: Record<string, unknown> = {
      'the discussion': read,
      'a request': [asked, await as(people.mate.token, 'GET', '/api/me/requests')],
      'who may be named': twins,
      'who may be enrolled': await as(op.token, 'GET', `/api/org/directory?unit_id=${section}&q=van`),
      'an answer from support': await as(people.mate.token, 'GET', `/api/support/tickets/${ticket}`),
      'who holds a role in the Unit Instance': await as(auditorToken, 'GET', '/api/orgs/G8/roles'),
      'the Unit Instance’s file': await as(op.token, 'GET', '/api/orgs/G8/export'),
      'what the person who wrote it exports': taken,
    };
    assert.deepEqual(Object.entries(seen).filter(([, body]) => NUMBER.test(JSON.stringify(body))).map(([where]) => where), []);
    for (const [where, body] of Object.entries(seen)) assert.match(JSON.stringify(body), /Van ?Dyke/, `${where} still names them`);
  } finally { await app.close(); }
});

test('a name written by hand without its accents names the one person it can mean, and nobody where it can mean two', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const jose = await app.register('jmunoz', { first_name: 'José', last_name: 'Muñoz', rank_id: 'Cpl' });
    const mate = await app.register('pmate', { first_name: 'Pat', last_name: 'O’Brien', rank_id: 'LCpl' });
    for (const { id } of [jose, mate]) await enroll(app, op.token, 'G8', id);
    const task = await app.call('POST', '/api/records/tasks', { token: op.token, body: { title: 'Synthetic task', visibility: 'unit', unit_id: 'G8', assignee_id: jose.id } });
    const on = `/api/records/tasks/${task.body.id}`;
    const says = async (body: string) => {
      const r = await app.call('POST', `${on}/comments`, { token: mate.token, body: { body } });
      return [(r.body.told as Array<{ id: string }>).map((t) => t.id), r.body.not_told];
    };
    assert.deepEqual(await says('@JoseMunoz please look.'), [[jose.id], []]);

    // Someone else’s name is the same without the accents: the name alone now names neither, and what tells them apart does.
    const twin = await app.register('jtwo', { first_name: 'Jose', last_name: 'Munoz', rank_id: 'Cpl' });
    await enroll(app, op.token, 'G8', twin.id);
    app.ctx.db.prepare('UPDATE users SET username = ?, edipi = ? WHERE id = ?').run(`edipi-${CARD.twin}`, CARD.twin, twin.id);
    assert.deepEqual(await says('@JoseMunoz please look.'), [[], ['@josemunoz']]);
    assert.deepEqual(await says('@jmunoz please look.'), [[jose.id], []]);
    const offered = (await app.call('GET', `${on}/people?q=munoz`, { token: mate.token })).body.people as Array<{ id: string; username: string }>;
    const word = offered.find((p) => p.id === twin.id)!.username;
    assert.match(word, /^JoseMunoz\.[0-9a-f]{4}$/, 'the picker says which of the two');
    assert.deepEqual(await says(`@${word} please look.`), [[twin.id], []]);
    // A letter that is not an accented one is written as it is looked for.
    assert.equal(plainRunTogether({ first_name: 'Łukasz', last_name: 'Kovač' }), 'LukaszKovac');
  } finally { await app.close(); }
});

test('a file someone takes of their own records is named for them, not for their card’s number', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const sam = await app.register('savandyke', { first_name: 'Sam', last_name: 'Van Dyke', rank_id: 'SSgt' });
    const mate = await app.register('pmate', { first_name: 'Pat', last_name: 'O’Brien', rank_id: 'LCpl' });
    app.ctx.db.prepare('UPDATE users SET username = ?, edipi = ? WHERE id = ?').run(`edipi-${CARD.sam}`, CARD.sam, sam.id);
    assert.equal((await app.call('POST', '/api/records/activities', { token: sam.token, body: { title: 'Synthetic entry', date: '2026-12-01' } })).status, 201);
    const take = async (query: string) => {
      const r = await app.call('GET', `/api/me/export?${query}`, { token: sam.token, binary: true }) as unknown as { status: number; headers: Headers; buffer: Buffer };
      assert.equal(r.status, 200, query);
      return { name: r.headers.get('content-disposition') ?? '', data: r.buffer };
    };
    for (const query of ['format=json', 'format=zip', 'format=xlsx', 'format=csv&sections=activities', 'format=csv&sections=profile', 'format=json&sections=activities']) {
      assert.match((await take(query)).name, /vantage-SamVanDyke-/, query);
    }
    // Some of one's records may be handed to somebody else, and the file still says whose they are.
    const some = (await take('format=json&sections=activities')).data;
    assert.doesNotMatch(some.toString(), NUMBER);
    const read = async (token: string) => {
      const r = await app.call('POST', '/api/me/imports', { token, raw: some, headers: { 'content-type': 'application/json', 'x-filename': 'vantage.json' } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return (r.body.notes as string[]).filter((n) => n.includes('not yours'));
    };
    assert.deepEqual(await read(mate.token), ['This export is of the account “Sam Van Dyke”, not yours. What it holds comes in as your own records.']);
    assert.deepEqual(await read(sam.token), []);
    app.ctx.db.prepare("UPDATE users SET last_name = 'Reyes' WHERE id = ?").run(sam.id);
    assert.deepEqual(await read(sam.token), [], 'nor is their own file somebody else’s once their name has changed');
  } finally { await app.close(); }
});

test('an export named for a card before that was changed is shown without the card’s number', () => {
  for (const [name, shown] of [
    [`vantage-edipi-${CARD.sam}-2026-11-02.json`, 'vantage-2026-11-02.json'],
    [`vantage-EDIPI-${CARD.sam}-awards-2026-11-02.csv`, 'vantage-awards-2026-11-02.csv'],
    [`edipi-${CARD.sam}-2026-11-02.zip`, '2026-11-02.zip'],
    ['vantage-okafor-awards-2026-11-02.csv', 'vantage-okafor-awards-2026-11-02.csv'],
  ]) assert.equal(withoutCardNumber(name), shown);
});
