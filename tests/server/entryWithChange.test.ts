import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, today, type TestApp } from './helpers.ts';
import { limiters } from '../../server/auth/limiter.ts';
import { localClock, runDigestTick } from '../../server/services/digest.ts';
import { zoneOf } from '../../server/lib/zone.ts';
import { loadRuntime } from '../../server/runtime.ts';
import { scheduleMaintenance, sweepScheduledMaintenance } from '../../server/services/maintenanceSchedule.ts';

/**
 * A handler that waits (on a scan, on password hashes, on the mail provider) runs outside the request's transaction, so
 * it keeps its change and the audit entry that records it together itself. Here the entry cannot be written: nothing of
 * the change may be left, and the same request then goes through as if the first had never been sent.
 */
test('what is sent in is kept with its audit entry or not at all', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const marine = await app.register('reyes', { email: 'reyes@example.mil' });
    const second = await app.register('park', { email: 'park@example.mil' });
    const { db } = app.ctx;
    const activity = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Range detail', date: today(), category: 'training', unit_id: 'G8', visibility: 'unit' } });
    assert.equal(activity.status, 201, JSON.stringify(activity.body));
    const send = (path: string, raw: string, headers: Record<string, string>) => app.call('POST', path, { token: op.token, raw: Buffer.from(raw), headers });
    const post = (path: string, body: unknown) => app.call('POST', path, { token: op.token, body });

    const cases: Array<{ action: string; kept: string; answer: () => ReturnType<TestApp['call']>; status: number }> = [
      { action: 'upload_attachment', kept: 'attachments', status: 201,
        answer: () => send(`/api/records/activities/${activity.body.id}/attachments`, '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', { 'content-type': 'application/pdf', 'x-vantage-filename': 'range.pdf' }) },
      { action: 'upload_source', kept: 'source_files', status: 201,
        answer: () => send('/api/work/sources', 'Document,Amount\nULO-0264,1118.38\n', { 'content-type': 'text/csv', 'x-filename': 'work.csv', 'x-unit-id': 'G8', 'x-visibility': 'unit' }) },
      { action: 'import_email', kept: 'thread_messages', status: 201,
        answer: () => send('/api/correspondence/messages/import', 'From: "Vendor" <ap@vendor.example>\r\nTo: bolger@example.mil\r\nSubject: Invoice 4471\r\nMessage-ID: <inv4471@vendor.example>\r\nDate: Fri, 2 Oct 2026 10:00:00 -0400\r\n\r\nPlease see attached.', { 'content-type': 'message/rfc822', 'x-unit-id': 'G8', 'x-visibility': 'unit' }) },
      { action: 'record_import_staged', kept: 'record_imports', status: 201,
        answer: () => send('/api/me/imports', 'Title,Date\nStood duty,2026-05-01\n', { 'content-type': 'text/csv', 'x-filename': 'activities.csv' }) },
      { action: 'accounts_imported', kept: 'users', status: 200,
        answer: () => send('/api/orgs/G8/accounts/import?apply=1', 'Rank,First Name,Last Name,L2 Command,Fire Team,Username,Email,Temporary Password,Role\nCpl,Blake,Rivers,Test Command,Alpha Cell,blake.rivers,,,Marine\n', { 'content-type': 'text/csv', 'x-vantage-filename': 'roster.csv' }) },
      { action: 'invite_created', kept: 'tokens WHERE used_at IS NULL', status: 201, answer: () => post('/api/org/units/G8/invites', {}) },
      { action: 'invite_created', kept: 'tokens WHERE used_at IS NULL', status: 201, answer: () => post('/api/org/units/G8/invites', { email: 'newguy@example.mil' }) },
      { action: 'sign_in_details_sent', kept: 'tokens WHERE used_at IS NULL', status: 200, answer: () => post('/api/platform/accounts/sign-in-details', { userIds: [marine.id] }) },
      // The mailer writes what it did before the entry is written, and that can fail as well: no link is left either.
      { action: 'the mail log', kept: "tokens WHERE used_at IS NULL AND kind = 'invite'", status: 201, answer: () => post('/api/org/units/G8/invites', { email: 'next@example.mil' }) },
      { action: 'the mail log', kept: "tokens WHERE used_at IS NULL AND kind = 'reset' AND user_id <> ''", status: 200, answer: () => post('/api/platform/accounts/sign-in-details', { userIds: [second.id] }) },
      // Handlers that do not wait, for the same reason.
      { action: 'create', kept: 'goals', status: 201, answer: () => post('/api/records/goals', { title: 'Clear ten ULOs', unit_id: 'G8', visibility: 'unit' }) },
      { action: 'unit_invite_created', kept: 'unit_invites', status: 201, answer: () => post('/api/org/units/G8/join-codes', {}) },
    ];
    const seen: string[] = [];
    for (const { action, kept, answer } of cases) {
      const count = () => (db.prepare(`SELECT COUNT(*) AS n FROM ${kept}`).get() as { n: number }).n;
      const before = count();
      const refuse = action === 'the mail log' ? "BEFORE INSERT ON email_log BEGIN" : `BEFORE INSERT ON audit_log WHEN NEW.action = '${action}' BEGIN`;
      db.exec(`CREATE TEMP TRIGGER refuse_entry ${refuse} SELECT RAISE(ABORT, 'synthetic write failure'); END`);
      const refused = (await answer()).status;
      db.exec('DROP TRIGGER refuse_entry');
      const left = count() - before;
      const again = (await answer()).status;
      seen.push(`${action}: ${refused}, ${left} left; again ${again}, ${count() - before} kept`);
    }
    assert.deepEqual(seen, cases.map(({ action, status }) => `${action}: 500, 0 left; again ${status}, 1 kept`));

    // The two the trail could not name are closed as revoked: nobody accepted them.
    const closed = db.prepare("SELECT payload FROM tokens WHERE kind = 'invite' AND used_at IS NOT NULL").all() as Array<{ payload: string }>;
    assert.deepEqual(closed.map((t) => (JSON.parse(t.payload) as { revoked?: boolean }).revoked), [true, true, true]);

    // A leader who has sent all the email an account may is told so, and no invitation nobody was given is left open.
    const open = async () => ((await app.call('GET', '/api/org/units/G8/invites', { token: op.token })).body.invites as Array<{ used_at: string | null }>).filter((i) => i.used_at === null).length;
    const before = await open();
    assert.ok(before > 0, 'the invitations made above are listed, so the count is a real one');
    while (!limiters.mailUser.limited(op.id)) limiters.mailUser.bump(op.id);
    assert.equal((await post('/api/org/units/G8/invites', { email: 'another@example.mil' })).status, 429);
    assert.equal(await open(), before);
  } finally { await app.close(); }
});

test('a weekly digest that has gone is not sent again within the hour because its entry could not be written', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const reader = await app.register('weekly', { email: 'weekly@example.mil' });
    const at = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 60_000);
    const clock = localClock(zoneOf(app.ctx, null), at);
    app.ctx.db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ digest: { enabled: true, weekday: clock.weekday, hour: clock.hour } }), reader.id);
    const sent = () => app.ctx.mailer.outbox.filter((m) => m.kind === 'digest').length;
    app.ctx.db.exec("CREATE TEMP TRIGGER refuse_entry BEFORE INSERT ON audit_log WHEN NEW.action = 'digest_sent' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
    await assert.rejects(runDigestTick(app.ctx, at), /synthetic write failure/, 'the job says so');
    app.ctx.db.exec('DROP TRIGGER refuse_entry');
    assert.equal(sent(), 1);
    await runDigestTick(app.ctx, new Date(at.getTime() + 15 * 60_000));
    assert.equal(sent(), 1, 'the next tick of the same hour leaves them alone');
  } finally { await app.close(); }
});

test('one person’s weekly digest that fails holds up nobody after them, and the job still says that it failed', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const at = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 60_000);
    const clock = localClock(zoneOf(app.ctx, null), at);
    const ids: string[] = [];
    for (const name of ['firstinline', 'secondinline', 'thirdinline']) {
      const { id } = await app.register(name, { email: `${name}@example.mil` });
      app.ctx.db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ digest: { enabled: true, weekday: clock.weekday, hour: clock.hour } }), id);
      ids.push(id);
    }
    const sentTo = () => app.ctx.mailer.outbox.filter((m) => m.kind === 'digest').map((m) => m.to).sort();
    app.ctx.db.exec(`CREATE TEMP TRIGGER refuse_mail BEFORE INSERT ON email_log WHEN NEW.kind = 'digest' AND NEW.user_id = '${ids[1]}' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
    await assert.rejects(runDigestTick(app.ctx, at), /synthetic write failure/, 'the job says so');
    assert.ok(sentTo().includes('firstinline@example.mil') && sentTo().includes('thirdinline@example.mil'), `${sentTo()}`);
    app.ctx.db.exec('DROP TRIGGER refuse_mail');
    const before = sentTo().length;
    await runDigestTick(app.ctx, new Date(at.getTime() + 15 * 60_000));
    assert.ok(sentTo().length <= before + 1, 'the next tick is for the one it failed for alone');
  } finally { await app.close(); }
});

test('a database that takes no writes in somebody’s hour gets nobody the same weekly digest twice', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const at = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 60_000);
    const clock = localClock(zoneOf(app.ctx, null), at);
    const reader = async (name: string) => {
      const { id } = await app.register(name, { email: `${name}@example.mil` });
      app.ctx.db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify({ digest: { enabled: true, weekday: clock.weekday, hour: clock.hour } }), id);
      return id;
    };
    for (const name of ['firstinline', 'secondinline']) await reader(name);
    const sentTo = () => app.ctx.mailer.outbox.filter((m) => m.kind === 'digest').map((m) => m.to).sort();

    // What says that a digest went cannot be written, so none goes.
    app.ctx.db.exec("CREATE TEMP TRIGGER refuse_stamp BEFORE UPDATE OF digest_last_sent_at ON users BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
    const failed = await runDigestTick(app.ctx, at).then(() => null, (e: Error) => e);
    assert.deepEqual(sentTo(), []);
    assert.equal(failed?.message, '2 of 2 digests could not be sent. The first: synthetic write failure');
    assert.equal((failed?.cause as Error).message, 'synthetic write failure', 'the first failure is kept as the cause');
    app.ctx.db.exec('DROP TRIGGER refuse_stamp');

    // The mail log cannot be written once the mail has gone, for anybody.
    app.ctx.db.exec("CREATE TEMP TRIGGER refuse_mail BEFORE INSERT ON email_log WHEN NEW.kind = 'digest' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
    await assert.rejects(runDigestTick(app.ctx, at), /synthetic write failure/);
    await runDigestTick(app.ctx, new Date(at.getTime() + 15 * 60_000));
    assert.deepEqual(sentTo(), ['firstinline@example.mil', 'secondinline@example.mil'], 'one each');
    app.ctx.db.exec('DROP TRIGGER refuse_mail');

    // The log would take a failure and not that it went: the mail is neither called failed nor sent again.
    const third = await reader('thirdinline');
    app.ctx.db.exec("CREATE TEMP TRIGGER refuse_sent BEFORE INSERT ON email_log WHEN NEW.status = 'sent' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END");
    await assert.rejects(runDigestTick(app.ctx, at), /synthetic write failure/);
    await runDigestTick(app.ctx, new Date(at.getTime() + 15 * 60_000));
    assert.deepEqual(sentTo(), ['firstinline@example.mil', 'secondinline@example.mil', 'thirdinline@example.mil'], 'one each');
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE user_id = ? AND status = 'failed'").get(third) as { n: number }).n, 0);
  } finally { await app.close(); }
});

/**
 * Settings are held in memory as well as stored, and only the stored ones go back with a transaction. Where the entry
 * cannot be written, or the commit itself fails, the ones in memory have to go back too: maintenance that was never kept
 * would otherwise lock everyone out until the next start, with nothing on the trail to say why.
 */
test('maintenance that could not be kept is not in force either, whichever part of it failed', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const { db } = app.ctx;
    // A reference looked at only when the change is committed stands in for a disk that fills up at that moment.
    db.exec('CREATE TABLE synthetic_late (owner TEXT REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED)');
    const failures = {
      entry: "SELECT RAISE(ABORT, 'synthetic write failure');",
      commit: "INSERT INTO synthetic_late VALUES ('nobody');",
    };
    const press = (enabled: boolean) => app.call('POST', '/api/platform/maintenance', { token: op.token, body: enabled ? { enabled, reason: 'Replacing the relay host' } : { enabled } });
    const now = () => ({ inForce: app.ctx.runtime.maintenance, window: Boolean(app.ctx.runtime.maintenanceWindow), stored: loadRuntime(db, app.ctx.config).maintenance });
    const seen: unknown[] = [];
    for (const enabled of [true, false]) {
      for (const [part, statement] of Object.entries(failures)) {
        db.exec(`CREATE TEMP TRIGGER refuse_entry AFTER INSERT ON audit_log WHEN NEW.action = '${enabled ? 'maintenance_on' : 'maintenance_off'}' BEGIN ${statement} END`);
        const { status } = await press(enabled);
        db.exec('DROP TRIGGER refuse_entry');
        seen.push([part, status, now()]);
      }
      seen.push(['kept', (await press(enabled)).status, now()]);
    }
    const open = { inForce: false, window: false, stored: false }, closed = { inForce: true, window: true, stored: true };
    assert.deepEqual(seen, [['entry', 500, open], ['commit', 500, open], ['kept', 200, closed], ['entry', 500, closed], ['commit', 500, closed], ['kept', 200, open]]);
  } finally { await app.close(); }
});

test('scheduled maintenance whose start or end could not be recorded is started or ended at the next look', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const { db } = app.ctx;
    const actor = { id: op.id, first_name: 'Jordan', last_name: 'Bolger', username: 'bolger' } as Parameters<typeof scheduleMaintenance>[1];
    const startsAt = Date.now() + 2 * 3_600_000, endsAt = startsAt + 3_600_000;
    scheduleMaintenance(app.ctx, actor, { reason: 'Moving to the new disk', startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() });
    const status = () => (db.prepare('SELECT status, reopened_at FROM scheduled_maintenance').get() as { status: string; reopened_at: string | null });
    for (const [action, at, before] of [['maintenance_on', startsAt, { status: 'scheduled', reopened_at: null }], ['maintenance_off', endsAt, { status: 'started', reopened_at: null }]] as const) {
      const closed = app.ctx.runtime.maintenance;
      db.exec(`CREATE TEMP TRIGGER refuse_entry BEFORE INSERT ON audit_log WHEN NEW.action = '${action}' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
      assert.throws(() => sweepScheduledMaintenance(app.ctx, at + 1000), /synthetic write failure/, 'the job says so');
      db.exec('DROP TRIGGER refuse_entry');
      assert.deepEqual([action, app.ctx.runtime.maintenance, loadRuntime(db, app.ctx.config).maintenance, status()], [action, closed, closed, before]);
      sweepScheduledMaintenance(app.ctx, at + 61_000);
      assert.equal(app.ctx.runtime.maintenance, !closed, action);
    }
    assert.ok(status().reopened_at);
  } finally { await app.close(); }
});
