import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp, today } from './helpers.ts';
import { runDigestTick, localClock } from '../../server/services/digest.ts';
import { upsertMaradmins } from '../../server/services/maradmins.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
before(async () => { app = await startApp(); op = await app.setupOperator(); });
after(async () => { await app.close(); });

test('digest preview composes the week and sends on the configured slot only', async () => {
  await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Closed 12 UMTs', date: today(), dollar_amount: 500, dollar_type: 'saved' } });
  await app.call('POST', '/api/records/tasks', { token: op.token, body: { title: 'Late task', due_date: '2020-01-01' } });
  upsertMaradmins(app.ctx, [{ id: 'maradmin-001-26', number: '001/26', title: 'TEST MESSAGE', summary: 's', url: 'https://x', tags: ['General'], audience: ['All Marines'], published_at: new Date().toISOString(), source_hash: 'h' }]);
  const preview = await app.call('GET', '/api/me/digest/preview', { token: op.token });
  assert.equal(preview.status, 200);
  assert.ok(preview.body.text.includes('Closed 12 UMTs'));
  assert.ok(preview.body.text.includes('Overdue: Late task'));
  assert.ok(preview.body.text.includes('001/26'));
  assert.equal(preview.body.stats.overdue, 1);

  const clock = localClock(app.ctx.config.timezone);
  await app.call('PUT', '/api/me/prefs', { token: op.token, body: { digest: { enabled: true, weekday: (clock.weekday + 1) % 7, hour: clock.hour } } });
  assert.equal((await runDigestTick(app.ctx)).sent, 0);
  await app.call('PUT', '/api/me/prefs', { token: op.token, body: { digest: { enabled: true, weekday: clock.weekday, hour: clock.hour } } });
  const before = app.ctx.mailer.outbox.length;
  assert.equal((await runDigestTick(app.ctx)).sent, 1);
  assert.equal(app.ctx.mailer.outbox.length, before + 1);
  assert.ok(app.ctx.mailer.outbox.at(-1)!.subject.startsWith('Vantage weekly'));
  assert.equal((await runDigestTick(app.ctx)).sent, 0, 'does not resend within the week');
  const now = await app.call('POST', '/api/me/digest/send-now', { token: op.token });
  assert.equal(now.status, 200);
});

test('the week ends on the reader’s own today, in the preview, the one they send themselves and the weekly run alike', async (t) => {
  // 19:00 UTC on 14 October 2026 is 15:00 that day on the instance's clock in New York, and 04:00 on the 15th in Tokyo.
  const at = new Date('2026-10-14T19:00:00.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: at });
  try {
    assert.equal(app.ctx.config.timezone, 'America/New_York');
    const far = await app.register('okinawa');
    const clock = localClock('Asia/Tokyo', at);
    app.ctx.db.prepare('UPDATE users SET email = ?, timezone = ?, prefs = ? WHERE id = ?')
      .run('okinawa@example.mil', 'Asia/Tokyo', JSON.stringify({ digest: { enabled: true, weekday: clock.weekday, hour: clock.hour } }), far.id);
    const add = async (entity: string, body: Record<string, unknown>) => {
      const res = await app.call('POST', `/api/records/${entity}`, { token: far.token, body });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    };
    const entry = (title: string, date: string, more: Record<string, unknown> = {}) => add('activities', { title, date, result: 'Done.', dollar_amount: 100, dollar_type: 'saved', ...more });
    await entry('Entry of a week ago in Tokyo', '2026-10-08');
    await entry('Entry of today in Tokyo', '2026-10-15');
    await entry('Entry of eight days ago in Tokyo', '2026-10-07');
    await entry('Course that began before the week', '2026-10-01', { end_date: '2026-11-01' });
    // Completed, and dated after the reader's today: not this week's work, and no outcome to ask for yet.
    await entry('Entry of tomorrow in Tokyo', '2026-10-16', { result: null, dollar_amount: 5000 });
    // Due on the instance's today, which is over in Tokyo.
    await add('tasks', { title: 'Turn in the ledger', due_date: '2026-10-14' });

    const sent = () => app.ctx.mailer.outbox.filter((m) => m.to === 'okinawa@example.mil').map((m) => ({ subject: m.subject, text: m.text }));
    assert.equal((await runDigestTick(app.ctx, at)).sent, 1);
    const preview = await app.call('GET', '/api/me/digest/preview', { token: far.token });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal((await app.call('POST', '/api/me/digest/send-now', { token: far.token })).status, 200);
    const [weekly, now] = sent();

    for (const [name, digest] of Object.entries({ weekly: weekly!, preview: preview.body as { subject: string; text: string }, 'send one now': now! })) {
      assert.match(digest.subject, /: 3 logged, 1 overdue$/, `${name}: ${digest.subject}`);
      for (const title of ['Entry of a week ago in Tokyo', 'Entry of today in Tokyo', 'Course that began before the week', 'Overdue: Turn in the ledger']) assert.ok(digest.text.includes(title), `${name} has "${title}"`);
      for (const other of ['Entry of tomorrow in Tokyo', 'Entry of eight days ago in Tokyo', 'missing an outcome', '5,']) assert.ok(!digest.text.includes(other), `${name} leaves out "${other}"`);
    }
  } finally { t.mock.timers.reset(); }
});

test('a digest someone sends themselves does not take the place of their next weekly one', async () => {
  const reader = await app.register('sampler');
  const clock = localClock(app.ctx.config.timezone);
  app.ctx.db.prepare('UPDATE users SET email = ?, prefs = ? WHERE id = ?')
    .run('sampler@example.mil', JSON.stringify({ digest: { enabled: true, weekday: clock.weekday, hour: clock.hour } }), reader.id);
  const got = () => app.ctx.mailer.outbox.filter((m) => m.to === 'sampler@example.mil').length;
  // Asked for first, as the manual suggests once the day and hour are chosen.
  assert.equal((await app.call('POST', '/api/me/digest/send-now', { token: reader.token })).status, 200);
  assert.equal(got(), 1);
  await runDigestTick(app.ctx);
  assert.equal(got(), 2, 'the weekly digest still arrives at its hour');
  await runDigestTick(app.ctx);
  assert.equal(got(), 2, 'and only once');
});

test('the operator can send themselves a test email', async () => {
  const t = await app.call('POST', '/api/platform/email/test', { token: op.token, body: {} });
  assert.equal(t.status, 200);
  assert.equal(app.ctx.mailer.outbox.at(-1)!.subject, 'Vantage email test');
});

test('MARADMIN listing and per-user state', async () => {
  app.ctx.runtime.maradminsEnabled = false;
  const list = await app.call('GET', '/api/maradmins', { token: op.token });
  assert.equal(list.status, 200);
  assert.equal(list.body.rows.length, 1);
  const st = await app.call('PUT', '/api/maradmins/maradmin-001-26/state', { token: op.token, body: { read: true, saved: true } });
  assert.ok(st.body.read_at && st.body.saved_at);
  assert.ok((await app.call('GET', '/api/maradmins', { token: op.token })).body.rows[0].saved_at);
  assert.equal((await app.call('PUT', '/api/maradmins/nope/state', { token: op.token, body: { read: true } })).status, 404);
});
