import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, type TestApp } from './helpers.ts';
import { syncMailbox, MICROSOFT_CLOUDS, authorizationPlan, type DeltaPage } from '../../server/services/connectors.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let peer: { token: string; id: string };
let outsider: { token: string; id: string };

const H = { 'content-type': 'message/rfc822', 'x-unit-id': 'G8', 'x-visibility': 'unit' };
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const eml = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  peer = await app.register('peer');
  await enroll(app, op.token, 'G8', peer.id);
  peer = { ...peer, token: (await app.login('peer')).body.token };
  outsider = await app.register('outsider');
});
after(async () => { await app.close(); });

const thread = async (token: string, body: Record<string, unknown> = {}) => {
  const res = await app.call('POST', '/api/correspondence/threads', {
    token, body: { subject: 'Supporting documents for the aged obligations', unit_id: 'G8', visibility: 'unit', ...body },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};

const move = (token: string, id: string, state: string, extra: Record<string, unknown> = {}) =>
  app.call('POST', `/api/correspondence/threads/${id}/state`, { token, body: { state, ...extra } });

test('a reply, a document and a resolution are three different facts, each with its own date', async () => {
  const t = await thread(op.token);
  assert.equal(t.state, 'draft');

  assert.equal((await move(op.token, t.id, 'sent')).status, 200);
  assert.equal((await move(op.token, t.id, 'awaiting_reply')).status, 200);

  const replied = await move(op.token, t.id, 'response_received', { at: day(-5) });
  assert.equal(replied.status, 200, JSON.stringify(replied.body));
  assert.equal(replied.body.response_at.slice(0, 10), day(-5));
  assert.equal(replied.body.ksd_at, null, 'a reply is not a document');
  assert.equal(replied.body.resolved_at, null, 'a reply is not a resolution');

  const arrived = await move(op.token, t.id, 'ksd_received', { at: day(-2) });
  assert.equal(arrived.status, 200);
  assert.equal(arrived.body.ksd_at.slice(0, 10), day(-2));
  assert.equal(arrived.body.response_at.slice(0, 10), day(-5), 'the earlier fact keeps its own date');
  assert.equal(arrived.body.resolved_at, null, 'the document arriving does not settle the question');

  const done = await move(op.token, t.id, 'resolved', { at: day(-1) });
  assert.equal(done.body.resolved_at.slice(0, 10), day(-1));
  assert.equal(done.body.ksd_at.slice(0, 10), day(-2));
  assert.equal(done.body.response_at.slice(0, 10), day(-5));
});

test('recording what went out moves a draft to Sent and out of Drafts, and a message received does not', async () => {
  const say = async (id: string, direction: 'outbound' | 'inbound') => assert.equal((await app.call('POST', `/api/correspondence/threads/${id}/messages`, { token: op.token, body: { direction, body_text: 'Please send the receiving report.' } })).status, 201);
  const stateOf = async (id: string) => (await app.call('GET', `/api/correspondence/threads/${id}`, { token: op.token })).body.thread.state;
  const listed = async (id: string) => (await app.call('GET', '/api/drafts', { token: op.token })).body.items.some((d: { id: string }) => d.id === id);
  const moves = (id: string) => app.ctx.db.prepare("SELECT actor_id, detail FROM audit_log WHERE action = 'thread_state' AND entity_id = ? ORDER BY seq").all(id).map((r) => ({ ...(r as object) }));
  const events = () => (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM product_events WHERE name = 'correspondence.state_changed'").get() as { n: number }).n;

  const t = await thread(op.token);
  assert.equal(await listed(t.id), true, 'written, not sent');
  const before = events();
  await say(t.id, 'outbound');
  assert.equal(await stateOf(t.id), 'sent');
  assert.equal(await listed(t.id), false, 'it went out, so it is no longer a draft');
  assert.deepEqual(moves(t.id), [{ actor_id: op.id, detail: 'sent' }], 'on the trail as pressing Sent is');
  assert.equal(events(), before + 1);

  // A later message moves nothing: only a draft has something to leave.
  await move(op.token, t.id, 'awaiting_reply');
  await say(t.id, 'outbound');
  assert.equal(await stateOf(t.id), 'awaiting_reply');

  const received = await thread(op.token);
  await say(received.id, 'inbound');
  assert.equal(await stateOf(received.id), 'draft', 'nothing of theirs went out');
  assert.deepEqual(moves(received.id), []);
});

test('a saved message that went out moves a draft to Sent as recording it by hand does', async () => {
  const add = async (id: string, direction: 'outbound' | 'inbound') => {
    const raw = Buffer.from(['From: a.bolger@example.mil', 'To: vendor@example.com', `Message-ID: <${id}-${direction}@example.mil>`, 'Subject: Receiving report', 'Date: Tue, 01 Dec 2026 12:00:00 +0000', '', 'Please send it.'].join('\r\n'));
    const res = await app.call('POST', '/api/correspondence/messages/import', { token: op.token, raw, headers: { 'content-type': 'message/rfc822', 'x-thread-id': id, 'x-direction': direction } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.thread.state;
  };
  const moves = (id: string) => (app.ctx.db.prepare("SELECT actor_id, detail FROM audit_log WHERE action = 'thread_state' AND entity_id = ? ORDER BY seq").all(id) as object[]).map((r) => ({ ...r }));

  const sent = await thread(op.token);
  assert.equal(await add(sent.id, 'outbound'), 'sent');
  assert.deepEqual(moves(sent.id), [{ actor_id: op.id, detail: 'sent' }], 'on the trail as pressing Sent is');

  const received = await thread(op.token);
  assert.equal(await add(received.id, 'inbound'), 'draft', 'nothing of theirs went out');
  assert.deepEqual(moves(received.id), []);
});

test('a supporting document cannot arrive before anything was sent', async () => {
  const t = await thread(op.token);
  const res = await move(op.token, t.id, 'ksd_received');
  assert.equal(res.status, 400);
  assert.match(res.body.error, /cannot arrive before anything was sent/i);
});

test('a thread that was resolved can be reopened, and reopening clears only that', async () => {
  const t = await thread(op.token);
  await move(op.token, t.id, 'sent');
  await move(op.token, t.id, 'response_received', { at: day(-4) });
  await move(op.token, t.id, 'resolved');
  const reopened = await move(op.token, t.id, 'awaiting_reply');
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
  assert.equal(reopened.body.resolved_at, null);
  assert.equal(reopened.body.response_at.slice(0, 10), day(-4), 'they still replied, whatever happens next');
});

test('a stale version is refused rather than overwriting a state someone else moved', async () => {
  const t = await thread(op.token);
  const sent = await move(op.token, t.id, 'sent', { version: t.version });
  assert.equal(sent.status, 200);
  const stale = await move(op.token, t.id, 'resolved', { version: t.version });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed while you were looking at it/i);
});

async function seedWork(token: string, count: number) {
  const rows = ['Document,Description', ...Array.from({ length: count }, (_, i) => `LINK-${i + 1},Piece of work ${i + 1}`)].join('\n');
  const source = await app.call('POST', '/api/work/sources', {
    token, raw: Buffer.from(rows),
    headers: { 'content-type': 'text/csv', 'x-filename': 'link.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' },
  });
  assert.equal(source.status, 201, JSON.stringify(source.body));
  const job = await app.call('POST', '/api/work/imports', {
    token,
    body: { source_file_id: source.body.id, sheet_name: 'link.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: { Document: 'reference', Description: 'title' } },
  });
  assert.equal(job.status, 201, JSON.stringify(job.body));
  const items = await app.call('GET', '/api/work/items?unit_id=G8&limit=500', { token });
  return items.body.items.filter((i: any) => i.natural_key.startsWith('LINK-'));
}

test('one email about a hundred documents is stored once and counted once', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const rows = ['Document,Description', ...Array.from({ length: 100 }, (_, i) => `MANY-${i + 1},Item ${i + 1}`)].join('\n');
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(rows), headers: { 'content-type': 'text/csv', 'x-filename': 'many.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' } });
    await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { source_file_id: source.body.id, sheet_name: 'many.csv', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit', mapping: { Document: 'reference', Description: 'title' } } });
    const items = (await fresh.call('GET', '/api/work/items?unit_id=G8&limit=500', { token: owner.token })).body.items;
    assert.equal(items.length, 100);

    const t = (await fresh.call('POST', '/api/correspondence/threads', { token: owner.token, body: { subject: 'One request covering everything', unit_id: 'G8', visibility: 'unit' } })).body;
    await fresh.call('POST', `/api/correspondence/threads/${t.id}/messages`, { token: owner.token, body: { direction: 'outbound', body_text: 'Please send the supporting documents for all of the attached.' } });

    const linked = await fresh.call('POST', `/api/correspondence/threads/${t.id}/links`, { token: owner.token, body: { work_item_ids: items.map((i: any) => i.id) } });
    assert.equal(linked.status, 201, JSON.stringify(linked.body));
    assert.equal(linked.body.linked, 100);

    const messages = fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM thread_messages').get() as { n: number };
    assert.equal(messages.n, 1, 'one email, stored once, not copied per document');
    const threads = fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number };
    assert.equal(threads.n, 1);

    // It shows up on each piece of work without becoming a hundred emails.
    for (const item of [items[0], items[42], items[99]]) {
      const forItem = await fresh.call('GET', `/api/correspondence/items/${item.id}/threads`, { token: owner.token });
      assert.equal(forItem.body.length, 1);
      assert.equal(forItem.body[0].id, t.id);
      assert.equal(forItem.body[0].message_count, 1);
      assert.equal(forItem.body[0].linked_items, 100);
    }
  } finally { await fresh.close(); }
});

test('linking the same work twice adds one link, not two', async () => {
  const items = await seedWork(op.token, 2);
  const t = await thread(op.token);
  const first = await app.call('POST', `/api/correspondence/threads/${t.id}/links`, { token: op.token, body: { work_item_id: items[0].id } });
  assert.equal(first.body.linked, 1);
  const again = await app.call('POST', `/api/correspondence/threads/${t.id}/links`, { token: op.token, body: { work_item_id: items[0].id } });
  assert.equal(again.body.linked, 0, 'the link already existed');
  const detail = await app.call('GET', `/api/correspondence/threads/${t.id}`, { token: op.token });
  assert.equal(detail.body.links.length, 1);
});

test('a contact field or a subject that is too long is refused by name, in a plain sentence', async () => {
  const limits = { name: 200, email: 255, organization: 200, role: 120, phone: 60, notes: 4000 };
  const contact = { name: 'Dana Rowe', email: 'dana.rowe@dfas.mil', visibility: 'unit', unit_id: 'G8' };
  const saved = await app.call('POST', '/api/correspondence/contacts', { token: op.token, body: { ...contact, phone: '5'.repeat(60) } });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  for (const [field, max] of Object.entries(limits)) {
    const body = { ...contact, [field]: 'x'.repeat(max + 1) };
    for (const [method, path] of [['POST', '/api/correspondence/contacts'], ['PUT', `/api/correspondence/contacts/${saved.body.id}`]] as const) {
      const res = await app.call(method, path, { token: op.token, body });
      assert.equal(res.status, 400);
      assert.deepEqual(res.body.fieldErrors, { [field]: `Too long (limit ${max} characters).` });
    }
  }
  const subject = await app.call('POST', '/api/correspondence/threads', { token: op.token, body: { subject: 'x'.repeat(501), unit_id: 'G8', visibility: 'unit' } });
  assert.equal(subject.status, 400);
  assert.deepEqual(subject.body.fieldErrors, { subject: 'Too long (limit 500 characters).' });
  assert.equal((await thread(op.token, { subject: 'x'.repeat(500) })).subject.length, 500);

  // The record of what was sent, and the address a mailbox is added under, are refused in the same words.
  const { id } = await thread(op.token);
  const message = await app.call('POST', `/api/correspondence/threads/${id}/messages`, { token: op.token, body: { body_text: 'x'.repeat(100_001) } });
  assert.deepEqual([message.status, message.body.fieldErrors], [400, { body_text: 'Too long (limit 100000 characters).' }]);
  const mailbox = await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: 'usgovdod', account_label: 'x'.repeat(201) } });
  assert.deepEqual([mailbox.status, mailbox.body.fieldErrors], [400, { account_label: 'Too long (limit 200 characters).' }]);
});

test('a saved email imports into a thread and is sanitized before it is stored', async () => {
  const message = eml([
    'Message-ID: <import-1@vendor.example>',
    'Date: Mon, 01 Jun 2026 09:00:00 -0400',
    'From: "Vendor Support" <support@vendor.example>',
    'To: analyst@example.mil',
    'Subject: Re: Supporting document',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p onclick="steal()">Attached is the receiving report.</p><img src="https://tracker.example/p.gif"><script>steal()</script>',
  ]);
  const res = await app.call('POST', '/api/correspondence/messages/import', { token: op.token, raw: message, headers: H });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.created, true);
  assert.equal(res.body.thread.subject, 'Re: Supporting document');

  const stored = String(res.body.message.body_html);
  assert.ok(!stored.includes('steal'), 'the script never reaches the database, let alone the page');
  assert.ok(!stored.includes('tracker.example'));
  assert.equal(res.body.message.blocked_remote_images, 1);
  assert.equal(res.body.message.blocked_active_content, 1);
  assert.match(String(res.body.message.body_text), /receiving report/);
});

test('importing the same saved email twice does not store it twice', async () => {
  const message = eml(['Message-ID: <once@vendor.example>', 'From: a@vendor.example', 'Subject: Only once', 'Date: Mon, 01 Jun 2026 09:00:00 -0400', '', 'body']);
  const first = await app.call('POST', '/api/correspondence/messages/import', { token: op.token, raw: message, headers: H });
  assert.equal(first.status, 201);
  const again = await app.call('POST', '/api/correspondence/messages/import', { token: op.token, raw: message, headers: { ...H, 'x-thread-id': first.body.thread.id } });
  assert.equal(again.status, 200);
  assert.equal(again.body.replayed, true);
  assert.equal(again.body.message.id, first.body.message.id);
});

test('an imported reply records that they replied, and nothing more', async () => {
  const t = await thread(op.token);
  await move(op.token, t.id, 'sent');
  const message = eml(['Message-ID: <reply@vendor.example>', 'From: vendor@vendor.example', 'Subject: Re: looking into it', 'Date: Mon, 01 Jun 2026 09:00:00 -0400', '', 'We are looking into it and will get back to you.']);
  const res = await app.call('POST', '/api/correspondence/messages/import', { token: op.token, raw: message, headers: { ...H, 'x-thread-id': t.id } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.thread.state, 'response_received');
  assert.equal(res.body.thread.ksd_at, null, 'a reply saying they are looking into it is not a document arriving');
  assert.equal(res.body.thread.resolved_at, null);
});

test('an Outlook .msg is refused with the step that would fix it', async () => {
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
  const res = await app.call('POST', '/api/correspondence/messages/import', { token: op.token, raw: ole, headers: H });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Save As and choose the \.eml format/i);
});

test('correspondence never reaches someone outside its unit', async () => {
  const t = await thread(op.token);
  assert.equal((await app.call('GET', `/api/correspondence/threads/${t.id}`, { token: outsider.token })).status, 403);
  assert.equal((await move(outsider.token, t.id, 'resolved')).status, 403);
  const theirList = await app.call('GET', '/api/correspondence/threads', { token: outsider.token });
  assert.deepEqual(theirList.body.threads, []);
  assert.equal(theirList.body.total, 0);
});

test('a private thread stays with its author even inside the unit', async () => {
  const mine = await thread(op.token, { visibility: 'private', unit_id: null, subject: 'Something I am handling alone' });
  const peerList = await app.call('GET', '/api/correspondence/threads', { token: peer.token });
  assert.ok(!peerList.body.threads.some((x: any) => x.id === mine.id));
  assert.equal((await app.call('GET', `/api/correspondence/threads/${mine.id}`, { token: peer.token })).status, 403);
});

test('a member can read shared correspondence but not move someone else’s thread', async () => {
  const t = await thread(op.token);
  const read = await app.call('GET', `/api/correspondence/threads/${t.id}`, { token: peer.token });
  assert.equal(read.status, 200);
  const moved = await move(peer.token, t.id, 'resolved');
  assert.equal(moved.status, 403);
  assert.match(moved.body.error, /owns this thread/i);
});

test('a thread says whether its reader may change it: its owner and a leader who manages records may, a member may not', async () => {
  const canEdit = async (token: string, id: string) => (await app.call('GET', `/api/correspondence/threads/${id}`, { token })).body.can_edit;
  const theirs = await thread(peer.token);
  assert.equal(await canEdit(peer.token, theirs.id), true, 'its owner');
  assert.equal(await canEdit(op.token, theirs.id), true, 'a leader who manages the unit’s records');
  const shared = await thread(op.token);
  assert.equal(await canEdit(peer.token, shared.id), false, 'a member who only reads it');
});

test('a mailbox connector must state which Microsoft cloud it is in', async () => {
  const guess = await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: '', account_label: 'analyst@example.mil' } });
  assert.equal(guess.status, 400);
  assert.match(guess.body.error, /will not guess this from an email address/i);

  const made = await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: 'usgovdod', account_label: 'analyst@example.mil' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.cloud, 'usgovdod');
  assert.equal(made.body.status, 'needs_authorization');
  assert.equal(made.body.access, 'read_only');
});

test('each national cloud has its own endpoints, and the DoD one is not the commercial one', async () => {
  assert.notEqual(MICROSOFT_CLOUDS.usgovdod.graph, MICROSOFT_CLOUDS.global.graph);
  assert.notEqual(MICROSOFT_CLOUDS.usgov.graph, MICROSOFT_CLOUDS.global.graph);
  assert.match(MICROSOFT_CLOUDS.usgovdod.graph, /dod-graph\.microsoft\.us/);
  assert.match(MICROSOFT_CLOUDS.usgov.authority, /login\.microsoftonline\.us/);

  const plan = authorizationPlan({ cloud: 'usgovdod', scopes: JSON.stringify(['offline_access', 'Mail.Read']), access: 'read_only' } as never);
  assert.match(plan.delta_url, /dod-graph\.microsoft\.us/);
  assert.ok(plan.scopes.includes('https://dod-graph.microsoft.us/Mail.Read'));
  assert.ok(!plan.scopes.some((s: string) => /Mail\.Send|Mail\.ReadWrite/.test(s)), 'Vantage never asks for permission to send');
});

test('the authorization plan is shown before anything is authorized, and holds no secret', async () => {
  const connector = (await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: 'usgov', account_label: 'gcc@example.mil' } })).body;
  const res = await app.call('GET', `/api/correspondence/connectors/${connector.id}/authorization`, { token: op.token });
  assert.equal(res.status, 200);
  assert.match(res.body.plan.authorize_url, /login\.microsoftonline\.us/);
  assert.equal(res.body.connector.has_delta_cursor, false);
  assert.ok(!JSON.stringify(res.body).includes('delta_token'));
  assert.ok(!JSON.stringify(res.body).toLowerCase().includes('access_token'));
});

test('a mailbox connection belongs to one person and is not readable by another', async () => {
  const connector = (await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: 'global', account_label: 'shared@example.mil' } })).body;
  const theirs = await app.call('GET', `/api/correspondence/connectors/${connector.id}/authorization`, { token: peer.token });
  assert.equal(theirs.status, 403);
  const theirList = await app.call('GET', '/api/correspondence/connectors', { token: peer.token });
  assert.deepEqual(theirList.body.connectors, []);
});

test('syncing an unauthorized mailbox says so rather than reporting an empty inbox', async () => {
  const connector = (await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: 'usgov', account_label: 'not-yet@example.mil' } })).body;
  const res = await app.call('POST', `/api/correspondence/connectors/${connector.id}/sync`, { token: op.token, body: {} });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'connector_not_authorized');
  assert.match(res.body.error, /no sign-in for it/i);
});

test('a sync threads on provider ids, imports each message once, and resumes where it stopped', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const created = await fresh.call('POST', '/api/correspondence/connectors', { token: owner.token, body: { cloud: 'usgovdod', account_label: 'analyst@example.mil' } });
    const connectorId = created.body.id;
    // Standing in for the authorization this build does not yet perform.
    fresh.ctx.db.prepare("UPDATE connectors SET status = 'connected' WHERE id = ?").run(connectorId);
    const user = fresh.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id) as never;

    const page = (messages: unknown[], extra: Record<string, unknown> = {}): DeltaPage => ({ value: messages as never, ...extra });
    const message = (id: string, conversationId: string, subject: string) => ({
      id, conversationId, internetMessageId: `<${id}@vendor.example>`, subject,
      receivedDateTime: '2026-06-01T13:00:00Z',
      from: { emailAddress: { name: 'Vendor', address: 'vendor@vendor.example' } },
      toRecipients: [{ emailAddress: { address: 'analyst@example.mil' } }],
      body: { contentType: 'html', content: '<p>Body text</p><img src="https://tracker.example/x.gif">' },
    });

    // Two messages in one conversation, one in another, then a delta cursor.
    const pages = [
      page([message('m1', 'c1', 'Aged obligations'), message('m2', 'c1', 'Re: Aged obligations')], { '@odata.nextLink': `${MICROSOFT_CLOUDS.usgovdod.graph}/v1.0/me/messages/delta?$skiptoken=2` }),
      page([message('m3', 'c2', 'A separate question')], { '@odata.deltaLink': `${MICROSOFT_CLOUDS.usgovdod.graph}/v1.0/me/messages/delta?$deltatoken=abc` }),
    ];
    let call = 0;
    const first = await syncMailbox(fresh.ctx, user, connectorId, async () => pages[call++], { visibility: 'private' });
    assert.equal(first.fetched, 3);
    assert.equal(first.stored, 3);
    assert.equal(first.threadsCreated, 2, 'the conversation id groups a thread, not the subject line');
    assert.equal(first.deltaStored, true);

    const blocked = fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM thread_messages WHERE blocked_remote_images = 1').get() as { n: number };
    assert.equal(blocked.n, 3);
    assert.ok(!JSON.stringify(fresh.ctx.db.prepare('SELECT body_html FROM thread_messages').all()).includes('tracker.example'));

    call = 0;
    const second = await syncMailbox(fresh.ctx, user, connectorId, async () => pages[call++], { visibility: 'private' });
    assert.equal(second.stored, 0);
    assert.equal(second.skipped, 3);
    assert.equal(second.threadsCreated, 0);

    const threads = fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number };
    assert.equal(threads.n, 2);
  } finally { await fresh.close(); }
});

test('a message deleted in the mailbox does not delete the record of the work', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const connectorId = (await fresh.call('POST', '/api/correspondence/connectors', { token: owner.token, body: { cloud: 'global', account_label: 'a@b.mil' } })).body.id;
    fresh.ctx.db.prepare("UPDATE connectors SET status = 'connected' WHERE id = ?").run(connectorId);
    const user = fresh.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id) as never;

    const base = MICROSOFT_CLOUDS.global.graph;
    await syncMailbox(fresh.ctx, user, connectorId, async () => ({
      value: [{ id: 'k1', conversationId: 'c1', subject: 'Kept', receivedDateTime: '2026-06-01T00:00:00Z', body: { contentType: 'text', content: 'hello' } }],
      '@odata.deltaLink': `${base}/v1.0/me/messages/delta?$deltatoken=1`,
    }), { visibility: 'private' });

    const removal = await syncMailbox(fresh.ctx, user, connectorId, async () => ({
      value: [{ id: 'k1', '@removed': { reason: 'deleted' } } as never],
      '@odata.deltaLink': `${base}/v1.0/me/messages/delta?$deltatoken=2`,
    }), { visibility: 'private' });
    assert.equal(removal.removed, 1);

    const kept = fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM thread_messages').get() as { n: number };
    assert.equal(kept.n, 1, 'the message stays: it is a record of work that happened');
  } finally { await fresh.close(); }
});

test('removing a connector keeps the correspondence it brought in', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const connectorId = (await fresh.call('POST', '/api/correspondence/connectors', { token: owner.token, body: { cloud: 'global', account_label: 'a@b.mil' } })).body.id;
    fresh.ctx.db.prepare("UPDATE connectors SET status = 'connected' WHERE id = ?").run(connectorId);
    const user = fresh.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id) as never;
    await syncMailbox(fresh.ctx, user, connectorId, async () => ({
      value: [{ id: 'x1', conversationId: 'cx', subject: 'Work happened', receivedDateTime: '2026-06-01T00:00:00Z', body: { contentType: 'text', content: 'hello' } }],
      '@odata.deltaLink': `${MICROSOFT_CLOUDS.global.graph}/v1.0/me/messages/delta?$deltatoken=1`,
    }), { visibility: 'private' });

    const gone = await fresh.call('DELETE', `/api/correspondence/connectors/${connectorId}`, { token: owner.token });
    assert.equal(gone.status, 204);
    const messages = fresh.ctx.db.prepare('SELECT COUNT(*) AS n FROM thread_messages').get() as { n: number };
    assert.equal(messages.n, 1);
    const threads = fresh.ctx.db.prepare('SELECT connector_id FROM threads').all() as Array<{ connector_id: string | null }>;
    assert.deepEqual(threads.map((t) => t.connector_id), [null], 'the thread survives, detached from the connection');
  } finally { await fresh.close(); }
});

test('a mailbox too big for one sync picks up where the last one stopped, and an expired place starts over', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const connectorId = (await fresh.call('POST', '/api/correspondence/connectors', { token: owner.token, body: { cloud: 'global', account_label: 'a@b.mil' } })).body.id;
    fresh.ctx.db.prepare("UPDATE connectors SET status = 'connected' WHERE id = ?").run(connectorId);
    const user = fresh.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id) as never;
    const base = `${MICROSOFT_CLOUDS.global.graph}/v1.0/me/messages/delta`;
    const msg = (id: string) => ({ id, conversationId: id, subject: id, receivedDateTime: '2026-06-01T00:00:00Z', body: { contentType: 'text', content: id } });

    const asked: string[] = [];
    const first = await syncMailbox(fresh.ctx, user, connectorId, async (url) => { asked.push(url); return { value: [msg('p1')], '@odata.nextLink': `${base}?$skiptoken=2` }; }, { visibility: 'private', maxPages: 1 });
    assert.equal(first.stored, 1);
    const second = await syncMailbox(fresh.ctx, user, connectorId, async (url) => { asked.push(url); return { value: [msg('p2')], '@odata.deltaLink': `${base}?$deltatoken=done` }; }, { visibility: 'private', maxPages: 1 });
    assert.equal(asked[1], `${base}?$skiptoken=2`, 'the second sync used to start from the top and re-read the same first pages');
    assert.equal(second.stored, 1);

    await assert.rejects(syncMailbox(fresh.ctx, user, connectorId, async () => { throw Object.assign(new Error('gone'), { restart: true }); }, { visibility: 'private' }));
    const after = fresh.ctx.db.prepare('SELECT delta_token FROM connectors WHERE id = ?').get(connectorId) as { delta_token: string | null };
    assert.equal(after.delta_token, null, 'an expired place used to be retried, and refused, at every sync');

    // The failed mailbox syncs again as it is, from the start, and is connected once it has. So it is after a page that
    // carries no link to go on from.
    const standing = () => ({ ...(fresh.ctx.db.prepare('SELECT status, last_error FROM connectors WHERE id = ?').get(connectorId) as object) });
    assert.deepEqual(standing(), { status: 'error', last_error: 'gone' });
    const third = await syncMailbox(fresh.ctx, user, connectorId, async (url) => { asked.push(url); return { value: [msg('p1'), msg('p3')], '@odata.deltaLink': `${base}?$deltatoken=again` }; }, { visibility: 'private' });
    assert.equal(asked[2], base);
    assert.deepEqual({ stored: third.stored, skipped: third.skipped }, { stored: 1, skipped: 1 });
    assert.deepEqual(standing(), { status: 'connected', last_error: null });
    // One that stops after storing a page says what it stored, as one that finishes does; one that stored nothing has nothing to say.
    const said: Array<{ stored: number; finished: boolean }> = [];
    const recorded = (r: { stored: number }, finished: boolean) => { said.push({ stored: r.stored, finished }); };
    await assert.rejects(syncMailbox(fresh.ctx, user, connectorId, async () => { throw new Error('away'); }, { visibility: 'private', recorded }));
    assert.deepEqual(standing(), { status: 'error', last_error: 'away' });
    const pages = [{ value: [msg('p4')], '@odata.nextLink': `${base}?$skiptoken=3` }];
    await assert.rejects(syncMailbox(fresh.ctx, user, connectorId, async () => pages.shift() ?? Promise.reject(new Error('away')), { visibility: 'private', recorded }));
    assert.deepEqual(said, [{ stored: 1, finished: false }]);
    // Its entry cannot be written either: the mailbox still says what stopped it, and lets go of a place Microsoft no longer
    // knows. What stopped it is also what is answered: by it the mailbox is marked for signing in again.
    const more = [{ value: [msg('p5')], '@odata.nextLink': `${base}?$skiptoken=4` }];
    await assert.rejects(syncMailbox(fresh.ctx, user, connectorId, async () => more.shift() ?? Promise.reject(Object.assign(new Error('gone'), { restart: true, reauthorize: true })),
      { visibility: 'private', recorded: () => { throw new Error('no entry'); } }), { message: 'gone', reauthorize: true });
    assert.deepEqual(standing(), { status: 'error', last_error: 'gone' });
    await syncMailbox(fresh.ctx, user, connectorId, async () => ({ value: [] }), { visibility: 'private' });
    assert.deepEqual(standing(), { status: 'connected', last_error: null });

    const elsewhere = await fresh.call('POST', `/api/correspondence/connectors/${connectorId}/sync`, { token: owner.token, body: { visibility: 'unit', unit_id: 'SOMEONE-ELSES-UNIT' } });
    assert.equal(elsewhere.status, 403, 'synced mail could be filed as shared correspondence of a unit the Marine is not in');
  } finally { await fresh.close(); }
});

test('a sync refused part way stores the pages before the refusal and none after, and the mailbox keeps the place it had (ADR-0035)', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const connectorId = (await fresh.call('POST', '/api/correspondence/connectors', { token: owner.token, body: { cloud: 'global', account_label: 'a@b.mil' } })).body.id;
    const base = MICROSOFT_CLOUDS.global.graph;
    const place = `${base}/v1.0/me/messages/delta?$deltatoken=before`;
    fresh.ctx.db.prepare("UPDATE connectors SET status = 'connected', delta_token = ? WHERE id = ?").run(place, connectorId);
    const user = fresh.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id) as never;
    const message = (id: string) => ({ id, conversationId: `c-${id}`, subject: `Page ${id}`, receivedDateTime: '2026-06-01T00:00:00Z', body: { contentType: 'text', content: 'hello' } });
    const pages: DeltaPage[] = [
      { value: [message('p1')] as never, '@odata.nextLink': `${base}/v1.0/me/messages/delta?$skiptoken=2` },
      { value: [message('p2')] as never, '@odata.deltaLink': `${base}/v1.0/me/messages/delta?$deltatoken=after` },
    ];
    let call = 0;
    let asked = 0;
    // Allowed when the first page comes back, refused when the second does.
    const stillAllowed = () => { asked += 1; if (asked > 1) throw Object.assign(new Error('Your access changed.'), { status: 403, code: 'access_changed' }); };
    await assert.rejects(syncMailbox(fresh.ctx, user, connectorId, async () => pages[call++], { visibility: 'private', stillAllowed }), /Your access changed/);
    assert.equal(asked, 2, 'asked after each page');
    const subjects = (fresh.ctx.db.prepare('SELECT subject FROM threads ORDER BY subject').all() as Array<{ subject: string }>).map((t) => t.subject);
    assert.deepEqual(subjects, ['Page p1'], 'the first page stays, the second is not stored');
    const row = fresh.ctx.db.prepare('SELECT status, delta_token, last_error FROM connectors WHERE id = ?').get(connectorId) as Record<string, unknown>;
    assert.deepEqual({ ...row }, { status: 'connected', delta_token: place, last_error: null }, 'not marked failing, and the next sync reads from where this one began');

    // The next sync, allowed throughout, reads from there: the first page is already held, the second is stored.
    call = 0;
    const again = await syncMailbox(fresh.ctx, user, connectorId, async () => pages[call++], { visibility: 'private', stillAllowed: () => {} });
    assert.deepEqual({ stored: again.stored, skipped: again.skipped }, { stored: 1, skipped: 1 });
  } finally { await fresh.close(); }
});

test('deleting a mailbox connection and unlinking correspondence from work are on the trail, as making and linking are', async () => {
  // register: unaudited-connector-delete-and-unlink. Making a connection, starting its authorization, disconnecting it
  // and linking a thread to work were each audited. Deleting the connection, which detaches every thread it brought
  // in, and unlinking a thread from a piece of work were not: the two that take something away left no trace.
  const trail = (action: string) => app.ctx.db.prepare('SELECT actor_id, entity, entity_id, unit_id, detail FROM audit_log WHERE action = ? ORDER BY seq').all(action) as Array<{ actor_id: string; entity: string; entity_id: string; unit_id: string | null; detail: string | null }>;

  const items = await seedWork(op.token, 2);
  const t = await thread(op.token);
  assert.equal((await app.call('POST', `/api/correspondence/threads/${t.id}/links`, { token: op.token, body: { work_item_ids: items.map((i: { id: string }) => i.id) } })).body.linked, 2);
  const unlinks = trail('unlink_thread').length;
  // Someone who may not unlink it leaves nothing: refused, and not recorded as done.
  assert.equal((await app.call('DELETE', `/api/correspondence/threads/${t.id}/links/${items[0].id}`, { token: peer.token })).status, 403);
  assert.equal(trail('unlink_thread').length, unlinks);
  const unlinked = await app.call('DELETE', `/api/correspondence/threads/${t.id}/links/${items[0].id}`, { token: op.token });
  assert.equal(unlinked.status, 204);
  assert.deepEqual(trail('unlink_thread').at(-1), { actor_id: op.id, entity: 'threads', entity_id: t.id, unit_id: null, detail: `work ${items[0].id}` }, 'who, which thread, which work, filed as a link is');
  assert.equal(trail('link_thread').at(-1)!.unit_id, null);
  // Asked again there is nothing to unlink, and nothing more is written: the trail says what happened.
  assert.equal((await app.call('DELETE', `/api/correspondence/threads/${t.id}/links/${items[0].id}`, { token: op.token })).status, 204);
  assert.equal(trail('unlink_thread').length, unlinks + 1);
  assert.equal((await app.call('GET', `/api/correspondence/threads/${t.id}`, { token: op.token })).body.links.length, 1);

  const made = await app.call('POST', '/api/correspondence/connectors', { token: op.token, body: { cloud: 'usgovdod', account_label: 'fiscal@usmc.mil' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const connectorId = made.body.id as string;
  app.ctx.db.prepare('UPDATE threads SET connector_id = ? WHERE id = ?').run(connectorId, t.id);
  const deletes = trail('delete_connector').length;
  assert.equal((await app.call('DELETE', `/api/correspondence/connectors/${connectorId}`, { token: peer.token })).status, 403, 'another person’s connection is not theirs to delete');
  assert.equal(trail('delete_connector').length, deletes);
  assert.equal((await app.call('DELETE', `/api/correspondence/connectors/${connectorId}`, { token: op.token })).status, 204);
  const entry = trail('delete_connector').at(-1)!;
  assert.deepEqual([entry.actor_id, entry.entity, entry.entity_id], [op.id, 'connectors', connectorId]);
  assert.match(entry.detail ?? '', /^\w+ \(usgovdod\); 1 thread kept, detached$/, 'which service and cloud it was, and what became of what it brought in');
  assert.ok(!(entry.detail ?? '').includes('fiscal@usmc.mil'), 'never the mailbox’s address');
  assert.equal((app.ctx.db.prepare('SELECT connector_id FROM threads WHERE id = ?').get(t.id) as { connector_id: string | null }).connector_id, null);
});

