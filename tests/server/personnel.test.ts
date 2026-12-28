import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enroll, startApp } from './helpers.ts';
import { parseRoster } from '../../server/services/personnel.ts';

const ROSTER = `DoD ID,Last,First,MI,Grade,PMOS,EAS,RUC,Status
1234567890,Bolger,Evan,B,Sgt,3451,2027-06-30,G8,Active
9876543210,Rivera,Ana,,LCpl,0311,2026-11-01,G8,Active`;

const post = (app: any, token: string, body: string, qs = '') =>
  app.call('POST', `/api/orgs/G8/personnel/sync?source=MCTFS${qs}`, { token, raw: Buffer.from(body), headers: { 'content-type': 'text/plain' } });

test('a roster plan reports what it would do and changes nothing', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const planned = await post(app, op.token, ROSTER);
    assert.equal(planned.status, 200);
    assert.equal(planned.body.applied, false);
    assert.equal(planned.body.plan.counts.creates, 2);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM personnel_roster').get() as { n: number }).n, 0, 'a plan writes nothing');

    const applied = await post(app, op.token, ROSTER, '&apply=1');
    assert.equal(applied.body.applied, true);
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM personnel_roster').get() as { n: number }).n, 2);
  } finally { await app.close(); }
});

test('the feed takes over the fields it owns, and the person can no longer edit them', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890' WHERE id = ?").run(op.id);
    await post(app, op.token, ROSTER, '&apply=1');

    const me = await app.call('GET', '/api/me', { token: op.token });
    assert.equal(me.body.user.rank_id, 'Sgt', 'the roster rank is now the account rank');

    const edit = await app.call('PUT', '/api/me/profile', { token: op.token, body: { rank_id: 'MSgt' } });
    assert.equal(edit.status, 400);
    assert.equal(edit.body.code, 'field_is_sourced', 'refused by the server, not merely hidden in the client');

    // A field the roster does not carry stays the person's own.
    const ok = await app.call('PUT', '/api/me/profile', { token: op.token, body: { middle_initial: 'B' } });
    assert.equal(ok.status, 200);
  } finally { await app.close(); }
});

test('a changed rank is audited with where it came from and what it was', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890', rank_id = 'Cpl' WHERE id = ?").run(op.id);
    await post(app, op.token, ROSTER, '&apply=1');
    const entry = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'personnel_profile_updated' ORDER BY seq DESC LIMIT 1").get() as { detail: string } | undefined;
    assert.ok(entry, 'the profile change is on the audit trail');
    assert.match(entry!.detail, /MCTFS/);
    assert.match(entry!.detail, /rank_id Cpl → Sgt/);
  } finally { await app.close(); }
});

test('an extract that would empty the roster is refused until it is confirmed', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    await post(app, op.token, ROSTER, '&apply=1');

    const shrunk = 'DoD ID,Last,First,Grade\n1234567890,Bolger,Evan,Sgt';
    const refused = await post(app, op.token, shrunk, '&apply=1');
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'mass_separation');
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM personnel_roster WHERE status = 'active'").get() as { n: number }).n, 2, 'nobody was separated');

    const confirmed = await post(app, op.token, shrunk, '&apply=1&confirm_separations=1');
    assert.equal(confirmed.status, 200);
    assert.equal((app.ctx.db.prepare("SELECT COUNT(*) AS n FROM personnel_roster WHERE status = 'separated'").get() as { n: number }).n, 1);
  } finally { await app.close(); }
});

test('separation deactivates the account but never deletes the record', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const member = await app.register('rivera');
    app.ctx.db.prepare("UPDATE users SET edipi = '9876543210' WHERE id = ?").run(member.id);
    await app.call('POST', '/api/records/activities', { token: member.token, body: { title: 'Their work', date: '2026-09-01', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment' } });
    await post(app, op.token, ROSTER, '&apply=1');

    await post(app, op.token, 'DoD ID,Last,First,Grade\n1234567890,Bolger,Evan,Sgt', '&apply=1&confirm_separations=1');
    const user = app.ctx.db.prepare('SELECT active FROM users WHERE id = ?').get(member.id) as { active: number };
    assert.equal(user.active, 0, 'the account is deactivated');
    assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM activities WHERE user_id = ?').get(member.id) as { n: number }).n, 1, 'their record survives');
  } finally { await app.close(); }
});

test('a row without a usable EDIPI is rejected with its line, never guessed at', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const res = await post(app, op.token, 'DoD ID,Last,First\n123,Short,Id\n1234567890,Good,Row');
    assert.equal(res.body.plan.counts.rejected, 1);
    assert.equal(res.body.plan.counts.creates, 1);
    assert.match(res.body.plan.rejected[0].reason, /ten-digit/);
  } finally { await app.close(); }
});

test('a JSON roster reads each row from its own columns; a key named __proto__ supplies nothing', () => {
  const parsed = parseRoster(JSON.stringify([
    { 'DoD ID': '1234567890', Last: 'Bolger', First: 'Evan', Grade: 'Sgt' },
    JSON.parse('{"__proto__": {"edipi": "9876543210", "last": "Hidden", "first": "Row"}}'),
  ]));
  assert.deepEqual(parsed.rows.map((r) => [r.edipi, r.last_name, r.rank_id]), [['1234567890', 'Bolger', 'Sgt']]);
  assert.deepEqual(parsed.rejected, [{ line: 2, reason: 'no EDIPI column value' }]);
});

test('two accounts cannot claim one EDIPI', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const member = await app.register('rivera');
    const first = await app.call('POST', '/api/orgs/G8/personnel/link', { token: op.token, body: { user_id: op.id, edipi: '1234567890' } });
    assert.equal(first.status, 200);
    const second = await app.call('POST', '/api/orgs/G8/personnel/link', { token: op.token, body: { user_id: member.id, edipi: '1234567890' } });
    assert.equal(second.status, 400, 'the second link is refused');
  } finally { await app.close(); }
});

test('the lists of accounts and roster lines that do not match say how many there are, past the most a list carries', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const people = Array.from({ length: 510 }, (_, i) => `${5000000000 + i},Synthetic${i},Avery,,LCpl,3451,2027-06-30,G8,Active`);
    const applied = await post(app, op.token, [ROSTER.split('\n')[0], ...people].join('\n'), '&apply=1');
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    const { body } = await app.call('GET', '/api/orgs/G8/personnel/divergence', { token: op.token });
    assert.equal(body.rosterWithoutAccount.length, 500);
    assert.deepEqual(body.counts, { accountsWithoutRoster: 0, accountsWithoutEdipi: body.accountsWithoutEdipi.length, rosterWithoutAccount: 510 });
  } finally { await app.close(); }
});

test('the personnel feed is operator-only', async () => {
  const app = await startApp();
  try {
    await app.setupOperator();
    const member = await app.register('member');
    const res = await post(app, member.token, ROSTER, '&apply=1');
    assert.ok(res.status === 403 || res.status === 404, `a member cannot run a sync (got ${res.status})`);
  } finally { await app.close(); }
});

test('an extract that writes ranks and dates its own way updates the account instead of failing the sync', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    app.ctx.db.prepare("UPDATE users SET edipi = '1234567890', rank_id = 'Cpl' WHERE id = ?").run(op.id);
    const extract = `EDIPI,Last,First,Rank,EAS\n1234567890,Bolger,Evan,SGT,06/30/2027\n9876543210,Rivera,Ana,E-8,someday\n`;
    const applied = await post(app, op.token, extract, '&apply=1');
    assert.equal(applied.status, 200, `an upper-case rank used to fail the whole sync with ${applied.status}`);
    const me = (await app.call('GET', '/api/me', { token: op.token })).body.user;
    assert.equal(me.rank_id, 'Sgt');
    assert.equal(me.eas, '2027-06-30');
    const reasons = applied.body.plan.conflicts.map((c: { reason: string }) => c.reason).join(' | ');
    assert.match(reasons, /rank “E-8” is not one Vantage knows/, 'E-8 is two ranks, so it is not guessed');
    assert.match(reasons, /EAS “someday” is not a date/);
  } finally { await app.close(); }
});

// Six invented Marines, one of them with an account: one person is under a fifth of the roster, so the guard for a mass
// separation says nothing and what happens to that one is the plan's alone.
const PEOPLE = [
  ['4100000001', 'Avery', 'Noor'], ['4100000002', 'Banks', 'Theo'], ['4100000003', 'Reyes', 'Pat'],
  ['4100000004', 'Cole', 'Mina'], ['4100000005', 'Dunn', 'Iris'], ['4100000006', 'Ellis', 'Juno'],
];
const extract = (change: (row: string[]) => string[] | null = (row) => row, head = 'EDIPI,Last,First,Rank,EAS,Status') =>
  [head, ...PEOPLE.map(([edipi, last, first]) => change([edipi, last, first, 'SGT', '06/30/2027', 'Active'])).filter((r): r is string[] => r !== null).map((r) => r.join(','))].join('\n');

async function sixOnTheRoster(app: any) {
  const op = await app.setupOperator();
  const reyes = await app.register('reyes');
  await enroll(app, op.token, 'G8', reyes.id);
  app.ctx.db.prepare("UPDATE users SET edipi = '4100000003' WHERE id = ?").run(reyes.id);
  const first = await post(app, op.token, extract(), '&apply=1');
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const seat = () => (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM unit_members WHERE user_id = ?').get(reyes.id) as { n: number }).n;
  const active = () => (app.ctx.db.prepare('SELECT active FROM users WHERE id = ?').get(reyes.id) as { active: number }).active;
  const onRoster = (edipi: string) => (app.ctx.db.prepare('SELECT status FROM personnel_roster WHERE edipi = ?').get(edipi) as { status: string }).status;
  assert.equal(seat(), 1);
  return { op, seat, active, onRoster };
}

test('a person whose row in the extract cannot be read is held for somebody to look at, and keeps their units and account', async () => {
  const app = await startApp();
  try {
    const { op, seat, active, onRoster } = await sixOnTheRoster(app);
    // Their EDIPI is on the extract, with no first name beside it.
    const blank = extract((r) => (r[0] === '4100000003' ? [r[0], r[1], '', r[3], r[4], r[5]] : r));
    // Their name is on the extract, beside an EDIPI a spreadsheet rounded.
    const garbled = extract((r) => (r[0] === '4100000003' ? ['4.1E+09', ...r.slice(1)] : r));
    for (const [sent, line] of [[blank, /line 4 of the extract could not be read/], [garbled, /line 4 of the extract has their name beside an EDIPI that could not be read/]] as const) {
      const applied = await post(app, op.token, sent, '&apply=1');
      assert.equal(applied.status, 200, JSON.stringify(applied.body));
      assert.equal(applied.body.plan.counts.separations, 0, 'nobody left');
      assert.equal(applied.body.plan.counts.rejected, 1);
      assert.deepEqual(Object.keys(applied.body.plan.rejected[0]).sort(), ['line', 'reason'], 'a rejected row is told by its line and the reason alone');
      const held = applied.body.plan.conflicts.filter((c: { edipi: string }) => c.edipi === '4100000003');
      assert.equal(held.length, 1, 'held for a person to look at');
      assert.match(held[0].reason, line);
      assert.equal(held[0].name, 'Reyes, Pat');
      assert.deepEqual([seat(), active(), onRoster('4100000003')], [1, 1, 'active']);
    }

    // A row that says nothing about who it is holds nobody back: someone left off the extract is still separated.
    const total = `${extract((r) => (r[0] === '4100000003' ? null : r))}\nTotal,5,,,,`;
    const left = await post(app, op.token, total, '&apply=1');
    assert.equal(left.body.plan.counts.separations, 1);
    assert.deepEqual(left.body.plan.separations.map((s: { name: string; listed: boolean }) => [s.name, s.listed]), [['Reyes, Pat', false]]);
    assert.deepEqual([seat(), active(), onRoster('4100000003')], [0, 0, 'separated']);
  } finally { await app.close(); }
});

test('a status word Vantage does not know changes nobody’s standing, and the plan says which word it was', async () => {
  const app = await startApp();
  try {
    const { op, seat, active, onRoster } = await sixOnTheRoster(app);
    const retired = (who: string[]) => extract((r) => (who.includes(r[0]) ? [...r.slice(0, 5), 'Retired'] : r));
    const planned = await post(app, op.token, retired(['4100000001', '4100000003']));
    assert.equal(planned.body.plan.counts.separations, 0);
    const said = planned.body.plan.conflicts.filter((c: { reason: string }) => /Retired/.test(c.reason));
    assert.equal(said.length, 1, 'one line for a word, however many rows carry it');
    assert.match(said[0].reason, /status “Retired” is not one Vantage knows, so nobody was separated for it; 1 more row says the same/);

    // Separated by an earlier extract, then listed with that word: it is no word that they are back.
    await post(app, op.token, extract((r) => (r[0] === '4100000003' ? null : r)), '&apply=1');
    assert.deepEqual([seat(), active(), onRoster('4100000003')], [0, 0, 'separated']);
    const listed = await post(app, op.token, retired(['4100000003']), '&apply=1');
    assert.match(listed.body.plan.conflicts.find((c: { edipi: string }) => c.edipi === '4100000003').reason, /status “Retired” is not one Vantage knows, so they stay separated/);
    assert.deepEqual([seat(), active(), onRoster('4100000003')], [0, 0, 'separated']);

    // Listed as active, they are back with what the separation took.
    await post(app, op.token, extract(), '&apply=1');
    assert.deepEqual([seat(), active(), onRoster('4100000003')], [1, 1, 'active']);
  } finally { await app.close(); }
});

test('the same extract applied again changes nobody, before and after somebody has left', async () => {
  const app = await startApp();
  try {
    const { op } = await sixOnTheRoster(app);
    const trail = () => (app.ctx.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'personnel%' ORDER BY seq").all() as Array<{ action: string }>).map((r) => r.action);
    for (const [sent, rows] of [[extract(), 6], [extract((r) => (r[0] === '4100000003' ? null : r)), 5]] as const) {
      await post(app, op.token, sent, '&apply=1');
      const before = trail();
      const again = await post(app, op.token, sent, '&apply=1');
      assert.deepEqual(again.body.plan.counts, { creates: 0, updates: 0, separations: 0, conflicts: 0, rejected: 0 });
      assert.equal(again.body.plan.unchanged, rows);
      assert.deepEqual(trail().slice(before.length), ['personnel_sync'], 'the run is on the trail and nothing else is');
    }
  } finally { await app.close(); }
});
