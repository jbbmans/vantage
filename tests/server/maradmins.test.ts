import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp } from './helpers.ts';
import { fillMessageText, readMaradminFeed, upsertMaradmins, READING_EDITION, type MaradminRecord } from '../../server/services/maradmins.ts';
import { composeDigest } from '../../server/services/digest.ts';
import { notify } from '../../server/services/notifications.ts';

// Messages written for these tests in the form MARADMINs take; every office, number and address in them is invented.
const message = (number: string, subject: string, remarks: string) =>
  `R 101530Z DEC 26 MARADMIN ${number} MSGID/GENADMIN/CMC WASHINGTON DC MRA MM//SUBJ/${subject}//POC/EXAMPLE BRANCH/TEL: 703-555-0100//GENTEXT/REMARKS/${remarks} 9. Release authorized by BGen Example, Director, Example Division.//`;
const LATERAL = message('612/26', 'FY27 LATERAL MOVE INTO PMOS 3451',
  '1. Purpose. This MARADMIN solicits Corporals and Sergeants to lateral move into PMOS 3451. It supersedes MARADMIN 128/25. 2. Applications must be submitted no later than 15 February 2027.');
const item = (o: { title: string; link: string; description: string; date?: string }) =>
  `<item><title><![CDATA[${o.title}]]></title><link>${o.link}</link><description><![CDATA[${o.description}]]></description><pubDate>${o.date ?? 'Thu, 10 Dec 2026 15:30:00 GMT'}</pubDate></item>`;
const FEED = `<rss><channel>
  ${item({ title: 'FY27 LATERAL MOVE INTO PMOS 3451', link: 'https://www.marines.mil/m/612', description: `<p>${LATERAL}</p>` })}
  ${item({ title: 'FY26 LATERAL MOVE GUIDANCE', link: 'https://www.marines.mil/m/128', description: 'MARADMIN 128/25', date: 'Tue, 11 Mar 2025 12:00:00 GMT' })}
  ${item({ title: 'CANCELLATION OF MARADMIN 128/25', link: 'https://www.marines.mil/m/c26', description: 'MARADMIN CANCELLATION 026/26', date: 'Fri, 11 Dec 2026 12:00:00 GMT' })}
</channel></rss>`;
const titleOnly = (number: string, title: string, url = `https://www.marines.mil/m/${number.slice(0, 3)}`): MaradminRecord =>
  ({ id: `maradmin-${number.replace('/', '-')}`, number, title, summary: 's', url, tags: ['General'], audience: ['All Marines'], published_at: '2026-12-01T00:00:00.000Z', source_hash: 'h' });

const held = (number: string, title: string, remarks: string): MaradminRecord => ({ ...titleOnly(number, title), body: message(number, title, remarks) });

let app: TestApp;
let op: { token: string; id: string; unitId: string };
before(async () => { app = await startApp(); op = await app.setupOperator(); });
after(async () => { await app.close(); });

const stored = (number: string) => app.ctx.db.prepare('SELECT * FROM maradmins WHERE number = ?').get(number) as Record<string, string | null> | undefined;

test('the feed’s messages keep their text and say what they are for in their own words; a cancellation notice is not kept as a message', () => {
  const { records, notices } = readMaradminFeed(FEED);
  assert.deepEqual(records.map((r) => r.number), ['612/26', '128/25']);
  assert.ok(records[0].body?.startsWith('R 101530Z DEC 26 MARADMIN 612/26'));
  assert.equal(records[0].summary, 'This MARADMIN solicits Corporals and Sergeants to lateral move into PMOS 3451. It supersedes MARADMIN 128/25.');
  assert.equal(records[1].body, null, 'a description that only names the message holds no text');
  assert.deepEqual(notices.map((n) => [n.number, n.cancels]), [['026/26', ['128/25']]], 'a notice is numbered in its own series: it takes no message’s place');
});

test('a message a later one cancels is marked with what cancelled it, and whoever saved it is told once', async () => {
  upsertMaradmins(app.ctx, [titleOnly('128/25', 'FY26 LATERAL MOVE GUIDANCE'), titleOnly('300/26', 'UNRELATED MESSAGE')]);
  assert.equal((await app.call('PUT', '/api/maradmins/maradmin-128-25/state', { token: op.token, body: { saved: true } })).status, 200);
  const { records, notices } = readMaradminFeed(FEED);
  upsertMaradmins(app.ctx, records, notices);
  // The message that supersedes it is read first, so it is the one named; the notice finds it already marked.
  assert.equal(stored('128/25')?.cancelled_by, 'MARADMIN 612/26');
  assert.equal(stored('300/26')?.cancelled_by, null);
  assert.equal(stored('026/26'), undefined, 'the notice is not a message');
  upsertMaradmins(app.ctx, records, notices);
  const told = app.ctx.db.prepare('SELECT title, message FROM notifications WHERE user_id = ? AND dedupe_key = ?').all(op.id, `maradmin-cancelled:128/25:${READING_EDITION}`) as Array<{ title: string; message: string }>;
  assert.deepEqual(told, [{ title: 'MARADMIN 128/25, which you saved, is cancelled', message: 'Cancelled by MARADMIN 612/26.' }]);
});

test('text once held is kept when a later feed carries only the title', () => {
  const before = stored('612/26');
  assert.ok(before?.body);
  upsertMaradmins(app.ctx, [{ ...titleOnly('612/26', 'FY27 LATERAL MOVE INTO PMOS 3451'), summary: 'made from the title' }]);
  const after = stored('612/26');
  assert.equal(after?.body, before?.body);
  assert.equal(after?.body_source, 'feed');
  assert.equal(after?.summary, before?.summary, 'and so is what was read from it');
  assert.deepEqual(JSON.parse(after?.facts || '{}').mos, ['3451']);
});

test('the list marks a message that names the reader’s pay grade or MOS, without its text; the message opens with its text and what was read from it', async () => {
  const list = await app.call('GET', '/api/maradmins', { token: op.token });
  assert.equal(list.status, 200);
  const row = list.body.rows.find((r: { number: string }) => r.number === '612/26');
  assert.deepEqual(row.for_you, ['grade', 'mos'], 'a Corporal in 3451 is named twice');
  assert.equal(row.has_text, true);
  assert.equal('body' in row, false, 'the list carries no message text');
  assert.deepEqual(row.facts.dates, [{ kind: 'deadline', date: '2027-02-15' }]);
  assert.equal(list.body.rows.find((r: { number: string }) => r.number === '128/25').cancelled_by, 'MARADMIN 612/26');
  assert.deepEqual(list.body.rows.find((r: { number: string }) => r.number === '300/26').for_you, []);

  const other = await app.register('reader', { rank_id: 'LCpl', mos: '0111' });
  const theirs = await app.call('GET', '/api/maradmins', { token: other.token });
  assert.deepEqual(theirs.body.rows.find((r: { number: string }) => r.number === '612/26').for_you, [], 'a Lance Corporal in 0111 is not');

  const opened = await app.call('GET', '/api/maradmins/maradmin-612-26', { token: op.token });
  assert.equal(opened.status, 200);
  assert.ok(opened.body.body.startsWith('R 101530Z DEC 26'));
  assert.deepEqual(opened.body.reading.paragraphs.map((p: { n: number }) => p.n), [1, 2]);
  assert.deepEqual(opened.body.reading.poc, ['EXAMPLE BRANCH · TEL: 703-555-0100']);
  assert.equal(opened.body.reading.dates[0].text, 'Applications must be submitted no later than 15 February 2027.');
  const bare = await app.call('GET', '/api/maradmins/maradmin-300-26', { token: op.token });
  assert.equal(bare.body.body, null);
  assert.deepEqual(bare.body.reading.paragraphs, []);
  assert.equal((await app.call('GET', '/api/maradmins/maradmin-999-99', { token: op.token })).status, 404);
  assert.equal((await app.call('GET', '/api/maradmins/maradmin-612-26')).status, 401, 'signed in only');
});

test('a message’s page is read for its text only where the deployment allows it, only on the feed’s host, and a page that holds none is not asked again for a week', async () => {
  const asked: string[] = [];
  const page = (async (url: string | URL | Request) => {
    asked.push(String(url));
    const html = String(url).endsWith('/m/700') ? `<html><body><nav>Home News</nav><div>${message('700/26', 'ANNUAL TRAINING', '1. Purpose. This MARADMIN announces annual training for all Marines. 2. Training is effective 1 March 2027.')}</div><footer>Contact Us</footer></body></html>` : '<html><body>No message here.</body></html>';
    return new Response(html, { status: 200 });
  }) as typeof fetch;

  assert.equal(await fillMessageText(app.ctx, page), 0, 'off unless the deployment turns it on');
  assert.deepEqual(asked, []);

  const allowed = await startApp({ VANTAGE_MARADMIN_FETCH_PAGES: 'true', VANTAGE_MARADMIN_SOURCE: 'https://www.marines.mil/feed' });
  try {
    await allowed.setupOperator();
    upsertMaradmins(allowed.ctx, [
      titleOnly('700/26', 'ANNUAL TRAINING'), titleOnly('701/26', 'A PAGE WITH NO MESSAGE'),
      titleOnly('702/26', 'A LINK ELSEWHERE', 'https://elsewhere.example.com/m/702'), titleOnly('703/26', 'NOT OVER TLS', 'http://www.marines.mil/m/703'),
    ]);
    assert.equal(await fillMessageText(allowed.ctx, page), 1);
    assert.deepEqual(asked.sort(), ['https://www.marines.mil/m/700', 'https://www.marines.mil/m/701'], 'a link in the feed sends Vantage to no other host, and never over plain http');
    const got = (n: string) => allowed.ctx.db.prepare('SELECT body, body_source, summary, facts, text_checked_at FROM maradmins WHERE number = ?').get(n) as Record<string, string | null>;
    assert.ok(got('700/26').body?.startsWith('R 101530Z DEC 26 MARADMIN 700/26'));
    assert.ok(got('700/26').body?.endsWith('Release authorized by BGen Example, Director, Example Division.//'), 'the page around the message is not kept');
    assert.equal(got('700/26').body_source, 'page');
    assert.equal(got('700/26').summary, 'This MARADMIN announces annual training for all Marines.');
    assert.deepEqual(JSON.parse(got('700/26').facts || '{}').dates, [{ kind: 'effective', date: '2027-03-01' }]);
    for (const n of ['701/26', '702/26', '703/26']) { assert.equal(got(n).body, null); assert.ok(got(n).text_checked_at, `${n} is marked as looked at`); }
    asked.length = 0;
    assert.equal(await fillMessageText(allowed.ctx, page), 0);
    assert.deepEqual(asked, [], 'nothing is asked again within the week');
  } finally { await allowed.close(); }
});

test('a page that could not be reached is asked for again in about an hour, and one that always fails holds up no other message', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  // Two pages a read, and two newer messages whose pages fail every time: one answers 503, one cannot be reached.
  const allowed = await startApp({ VANTAGE_MARADMIN_FETCH_PAGES: 'true', VANTAGE_MARADMIN_SOURCE: 'https://www.marines.mil/feed', VANTAGE_MARADMIN_PAGES_PER_SYNC: '2' });
  try {
    await allowed.setupOperator();
    upsertMaradmins(allowed.ctx, [
      { ...titleOnly('710/26', 'ANSWERS 503'), published_at: '2026-12-05T00:00:00.000Z' }, { ...titleOnly('711/26', 'TIMES OUT'), published_at: '2026-12-04T00:00:00.000Z' },
      { ...titleOnly('712/26', 'ANNUAL TRAINING'), published_at: '2026-12-03T00:00:00.000Z' }, { ...titleOnly('713/26', 'TAKEN DOWN'), published_at: '2026-12-02T00:00:00.000Z' },
    ]);
    let down = true;
    let asked: string[] = [];
    const page = (async (url: string | URL | Request) => {
      const n = String(url).slice(-3);
      asked.push(n);
      if (n === '713') return new Response('Not found', { status: 404 });
      if (down && n === '710') return new Response('Service unavailable', { status: 503 });
      if (down && n === '711') throw new Error('the page took too long');
      return new Response(`<html><body>${message(`${n}/26`, 'ANNUAL TRAINING', '1. Purpose. This MARADMIN announces annual training for all Marines.')}</body></html>`, { status: 200 });
    }) as typeof fetch;
    const read = async () => { asked = []; const filled = await fillMessageText(allowed.ctx, page); return [filled, asked]; };
    // Stands in for time passing: every page is as if it had been looked at that much earlier.
    const later = (minutes: number) => {
      for (const r of allowed.ctx.db.prepare('SELECT id, text_checked_at AS at FROM maradmins WHERE text_checked_at IS NOT NULL').all() as Array<{ id: string; at: string }>) {
        allowed.ctx.db.prepare('UPDATE maradmins SET text_checked_at = ? WHERE id = ?').run(new Date(Date.parse(r.at) - minutes * 60_000).toISOString(), r.id);
      }
    };

    assert.deepEqual(await read(), [0, ['710', '711']]);
    later(70);
    assert.deepEqual(await read(), [1, ['712', '713']], 'the older messages have their turn before the failed ones are asked for again');
    assert.deepEqual(await read(), [0, ['710', '711']], 'asked for again once the hour is up');
    assert.deepEqual(await read(), [0, []], 'and not before the next one is');
    down = false;
    later(70);
    assert.deepEqual(await read(), [2, ['710', '711']], 'their text arrives once the source answers; the page that is gone waits out its week');
    const said = warn.mock.calls.map((c) => c.arguments.join(' ')).filter((line) => line.includes('MARADMIN'));
    assert.equal(said.length, 2, 'one line for each read that failed, however many pages did');
    assert.match(said[0], /^2 MARADMIN pages could not be read.*710\/26: the page answered 503/);
  } finally { await allowed.close(); }
});

test('the weekly digest sets apart the week’s messages that name the reader, leaves out a cancelled one, and gives the dates ahead in a message they saved', async () => {
  upsertMaradmins(app.ctx,
    [{ ...titleOnly('650/26', 'INTERIM TRAVEL GUIDANCE'), published_at: '2026-12-02T00:00:00.000Z' }, { ...titleOnly('651/26', 'TRAVEL GUIDANCE'), published_at: '2026-12-03T00:00:00.000Z' }],
    [{ number: '027/26', cancels: ['650/26'], url: 'https://www.marines.mil/m/c27', published_at: '2026-12-04T00:00:00.000Z' }]);
  const reader = app.ctx.db.prepare('SELECT id, email, first_name, last_name, prefs, digest_last_sent_at, timezone FROM users WHERE id = ?').get(op.id) as Parameters<typeof composeDigest>[1];

  // The lateral move message, last seen in a feed dated 1 December, is four days old on the 5th.
  const week = composeDigest(app.ctx, reader, new Date('2026-12-05T12:00:00Z')).text;
  // The plain-text message writes a section's heading in capitals.
  const [NAMED, OTHER, DATES] = ['MARADMINS THAT NAME YOU', 'OTHER NEW MARADMINS', 'DATES IN MARADMINS YOU SAVED'];
  assert.ok(week.includes(NAMED));
  assert.ok(week.includes('612/26: FY27 LATERAL MOVE INTO PMOS 3451 (names your grade and MOS)'));
  assert.ok(week.includes(OTHER));
  assert.ok(week.includes('651/26: TRAVEL GUIDANCE'));
  assert.ok(!week.includes('650/26'), 'a cancelled message is not the week’s news');
  assert.ok(!week.includes(DATES), 'its deadline is two months off');

  // Saved, its deadline is in the digest once it is within two weeks, and not after the day has passed.
  assert.equal((await app.call('PUT', '/api/maradmins/maradmin-612-26/state', { token: op.token, body: { saved: true } })).status, 200);
  const near = composeDigest(app.ctx, reader, new Date('2027-02-05T12:00:00Z')).text;
  assert.ok(near.includes(DATES));
  assert.ok(near.includes('Due 2027-02-15: 612/26 FY27 LATERAL MOVE INTO PMOS 3451'));
  assert.ok(!near.includes(NAMED), 'by then it is not the week’s news');
  assert.ok(!composeDigest(app.ctx, reader, new Date('2027-02-20T12:00:00Z')).text.includes(DATES));
});

test('what was read of a kept message is read again once when the reading rules change, and never changes its text', () => {
  upsertMaradmins(app.ctx, [
    held('701/26', 'EXAMPLE BOARD', '1. Purpose. This MARADMIN cancels MARADMINs 701/25, 702/25, and 703/25. 2. Packages are due NLT 15 Feb 27. Late packages are not considered.'),
    titleOnly('703/25', 'EARLIER EXAMPLE BOARD'), titleOnly('704/25', 'CANCELLATION OF MARADMINS 705/25 AND 706/25'), titleOnly('706/25', 'OLDER GUIDANCE'),
  ]);
  const text = stored('701/26')?.body;
  // As an earlier edition of the rules left them: no deadline read, the last message of each list not cancelled.
  const stale = JSON.stringify({ grades: [], mos: [], components: [], allMarines: false, dates: [], cancels: ['701/25', '702/25'], changes: [] });
  const asLeft = () => {
    app.ctx.db.prepare("UPDATE maradmins SET facts = ? WHERE number IN ('701/26', '704/25')").run(stale);
    app.ctx.db.prepare("UPDATE maradmins SET cancelled_by = NULL, cancelled_at = NULL WHERE number IN ('703/25', '706/25')").run();
  };
  asLeft();
  app.ctx.db.prepare("DELETE FROM meta WHERE key = 'maradmin_reading'").run();

  // The next read of the feed carries one by its title alone and the other not at all: both are read again from what Vantage holds.
  upsertMaradmins(app.ctx, [titleOnly('701/26', 'EXAMPLE BOARD'), titleOnly('710/26', 'UNRELATED MESSAGE')]);
  const facts = (number: string) => JSON.parse(stored(number)?.facts || '{}') as { dates: unknown[]; cancels: string[] };
  assert.deepEqual(facts('701/26').dates, [{ kind: 'deadline', date: '2027-02-15' }]);
  assert.deepEqual(facts('701/26').cancels, ['701/25', '702/25', '703/25']);
  assert.equal(stored('703/25')?.cancelled_by, 'MARADMIN 701/26');
  assert.deepEqual(facts('704/25').cancels, ['705/25', '706/25'], 'a message held by its title alone is read again too');
  assert.equal(stored('706/25')?.cancelled_by, 'MARADMIN 704/25');
  assert.equal(stored('701/26')?.body, text, 'the text is as it was kept');

  // Once: a later read of the feed does not read every held message again.
  asLeft();
  upsertMaradmins(app.ctx, [titleOnly('710/26', 'UNRELATED MESSAGE')]);
  assert.deepEqual(facts('701/26').dates, []);
  assert.equal(stored('703/25')?.cancelled_by, null);
});

test('a message kept in part says so when it is opened', async () => {
  const long = message('720/26', 'EXAMPLE SELECTIONS', `1. Purpose. The following are selected. ${'SGT EXAMPLE JORDAN A 3451. '.repeat(2600)}`);
  const { records } = readMaradminFeed(`<rss><channel>${item({ title: 'EXAMPLE SELECTIONS', link: 'https://www.marines.mil/m/720', description: long })}${item({ title: 'FY27 LATERAL MOVE INTO PMOS 3451', link: 'https://www.marines.mil/m/612', description: LATERAL })}</channel></rss>`);
  upsertMaradmins(app.ctx, records);
  const cut = await app.call('GET', '/api/maradmins/maradmin-720-26', { token: op.token });
  assert.equal(cut.status, 200);
  assert.equal(cut.body.text_cut, true);
  assert.ok(cut.body.body.length <= 60_000 && cut.body.body.endsWith(' …'));
  assert.equal((await app.call('GET', '/api/maradmins/maradmin-612-26', { token: op.token })).body.text_cut, false);
  assert.equal((await app.call('GET', '/api/maradmins/maradmin-300-26', { token: op.token })).body.text_cut, false, 'held by its title alone');
});

test('a cancelled mark the rules no longer support is withdrawn when messages are read again, and whoever saved the message hears that it stands', async () => {
  upsertMaradmins(app.ctx, [
    held('730/26', 'EXAMPLE POLICY', '1. Purpose. Per MARADMIN 731/25, MARADMIN 732/25 is hereby cancelled.'),
    titleOnly('731/25', 'STANDING GUIDANCE'), titleOnly('732/25', 'OLD GUIDANCE'), titleOnly('733/25', 'GUIDANCE A NOTICE CANCELLED'),
  ], [{ number: '031/26', cancels: ['733/25'], url: 'https://www.marines.mil/m/c31', published_at: '2026-12-04T00:00:00.000Z' }]);
  assert.equal(stored('731/25')?.cancelled_by, null, 'a message only cited is not marked');
  // As an earlier edition left it: the cited message marked cancelled with the one the sentence cancels.
  app.ctx.db.prepare("UPDATE maradmins SET cancelled_by = 'MARADMIN 730/26', cancelled_at = '2026-12-01T00:00:00.000Z' WHERE number = '731/25'").run();
  assert.equal((await app.call('PUT', '/api/maradmins/maradmin-731-25/state', { token: op.token, body: { saved: true } })).status, 200);
  app.ctx.db.prepare("DELETE FROM meta WHERE key = 'maradmin_reading'").run();

  upsertMaradmins(app.ctx, [titleOnly('710/26', 'UNRELATED MESSAGE')]);
  assert.equal(stored('731/25')?.cancelled_by, null);
  assert.equal(stored('731/25')?.cancelled_at, null);
  assert.equal(stored('732/25')?.cancelled_by, 'MARADMIN 730/26', 'the one it does cancel stays marked');
  assert.equal(stored('733/25')?.cancelled_by, 'cancellation notice 031/26', 'a notice’s mark is no reading of a kept message, and stays');
  const told = app.ctx.db.prepare('SELECT title, message FROM notifications WHERE user_id = ? AND dedupe_key = ?').all(op.id, `maradmin-standing:731/25:${READING_EDITION}`) as Array<{ title: string; message: string }>;
  assert.deepEqual(told, [{ title: 'MARADMIN 731/25, which you saved, is no longer marked cancelled', message: 'Vantage had read MARADMIN 730/26 as cancelling it, and no longer reads it so.' }]);
});

test('a withdrawn mark stays where another kept message cancels the same message, and a cancellation after a withdrawal is told', async () => {
  upsertMaradmins(app.ctx, [
    held('750/26', 'EXAMPLE POLICY TWO', '1. Purpose. Per MARADMIN 751/25, MARADMIN 752/25 is hereby cancelled.'),
    held('755/26', 'EXAMPLE POLICY THREE', '1. Purpose. Per MARADMIN 753/25, MARADMIN 752/25 is hereby cancelled.'),
    held('760/26', 'EXAMPLE POLICY FOUR', '1. Purpose. This MARADMIN cancels MARADMIN 751/25.'),
    titleOnly('751/25', 'GUIDANCE TWO MESSAGES NAME'), titleOnly('752/25', 'OLD GUIDANCE TWO'), titleOnly('753/25', 'GUIDANCE ONLY CITED'),
  ]);
  // As an earlier edition left them: each cited message marked by the message that only cited it, and its saver told so.
  const falsely = app.ctx.db.prepare("UPDATE maradmins SET cancelled_by = ?, cancelled_at = '2026-12-01T00:00:00.000Z' WHERE number = ?");
  falsely.run('MARADMIN 750/26', '751/25');
  falsely.run('MARADMIN 755/26', '753/25');
  for (const n of ['751-25', '753-25']) assert.equal((await app.call('PUT', `/api/maradmins/maradmin-${n}/state`, { token: op.token, body: { saved: true } })).status, 200);
  for (const [n, by] of [['751/25', '750/26'], ['753/25', '755/26']]) {
    notify(app.ctx, op.id, { kind: 'maradmin', title: `MARADMIN ${n}, which you saved, is cancelled`, message: `Cancelled by MARADMIN ${by}.`, dedupeKey: `maradmin-cancelled:${n}` });
  }
  app.ctx.db.prepare("DELETE FROM meta WHERE key = 'maradmin_reading'").run();
  const told = () => (app.ctx.db.prepare("SELECT title, message FROM notifications WHERE user_id = ? AND kind = 'maradmin'").all(op.id) as Array<{ title: string; message: string }>)
    .filter((r) => /75[13]\/25, which you saved/.test(r.title)).map((r) => `${r.title}. ${r.message}`).sort();

  upsertMaradmins(app.ctx, [titleOnly('711/26', 'UNRELATED MESSAGE TWO')]);
  assert.equal(stored('751/25')?.cancelled_by, 'MARADMIN 760/26', 'still cancelled, now by the message that does cancel it');
  assert.equal(stored('753/25')?.cancelled_by, null);
  assert.deepEqual(told(), [
    'MARADMIN 751/25, which you saved, is cancelled. Cancelled by MARADMIN 750/26.',
    'MARADMIN 753/25, which you saved, is cancelled. Cancelled by MARADMIN 755/26.',
    'MARADMIN 753/25, which you saved, is no longer marked cancelled. Vantage had read MARADMIN 755/26 as cancelling it, and no longer reads it so.',
  ], 'nobody is told that a message stands while another message cancels it');

  // A message that does cancel it arrives later: what was said before does not stand in the way of saying this.
  upsertMaradmins(app.ctx, [held('770/27', 'EXAMPLE POLICY FIVE', '1. Purpose. This MARADMIN cancels MARADMIN 753/25.')]);
  assert.equal(stored('753/25')?.cancelled_by, 'MARADMIN 770/27');
  assert.ok(told().includes('MARADMIN 753/25, which you saved, is cancelled. Cancelled by MARADMIN 770/27.'), told().join(' | '));
});

test('a notice that cancels several messages is a notice and no message, though its title is plural and its description one line', () => {
  const { records, notices } = readMaradminFeed(`<rss><channel>${item({ title: 'CANCELLATION OF MARADMINS 431/25 AND 432/25', link: 'https://www.marines.mil/m/c45', description: 'MARADMIN 045/27' })}</channel></rss>`);
  assert.deepEqual(records, []);
  assert.deepEqual(notices.map((n) => [n.number, n.cancels]), [['045/27', ['431/25', '432/25']]]);
});

test('kept messages are read again when the rules change though no feed is read: the list is served from what is kept', async () => {
  upsertMaradmins(app.ctx, [
    held('780/26', 'EXAMPLE POLICY SIX', '1. Purpose. Per MARADMIN 781/25, MARADMIN 782/25 is hereby cancelled.'),
    titleOnly('781/25', 'GUIDANCE CITED ONCE'), titleOnly('782/25', 'OLD GUIDANCE THREE'),
  ]);
  app.ctx.db.prepare("UPDATE maradmins SET cancelled_by = 'MARADMIN 780/26', cancelled_at = '2026-12-01T00:00:00.000Z' WHERE number = '781/25'").run();
  app.ctx.db.prepare("DELETE FROM meta WHERE key = 'maradmin_reading'").run();
  assert.equal(app.ctx.runtime.maradminsEnabled, false, 'the feed is off in this test');
  const list = await app.call('GET', '/api/maradmins', { token: op.token });
  assert.equal(list.status, 200);
  assert.equal(list.body.rows.find((r: { number: string }) => r.number === '781/25').cancelled_by, null);
  assert.equal(list.body.rows.find((r: { number: string }) => r.number === '782/25').cancelled_by, 'MARADMIN 780/26');
});
