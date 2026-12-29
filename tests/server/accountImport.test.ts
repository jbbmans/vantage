import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, PASSWORD, type TestApp } from './helpers.ts';
import { buildZip } from '../../server/lib/zip.ts';
import { writeWorkbook } from '../../server/lib/workbook.ts';
import { readRoster } from '../../server/services/accountImport.ts';
import { PERMISSIONS } from '../../shared/permissions.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };

const CSV = [
  'Rank,First Name,Last Name,L2 Command,Fire Team,Username,Email,Temporary Password,Role,Billet',
  'SSgt,Avery,Stone,Test Command,Alpha Cell,avery.stone,avery.stone@example.mil,QuartzHarborLane4!,Fire Team Leader,Section chief',
  'Cpl,Blake,Rivers,Test Command,Alpha Cell,blake.rivers,blake.rivers@example.mil,CedarMeadowRun7#,Marine,',
  'LCpl,Casey,North,Test Command,Bravo Cell,casey.north,,,Marine,',
  'Cpl,Drew,Bad,Test Command,Bravo Cell,drew bad,,CedarMeadowRun7#,Marine,',
  'Cpl,Emery,Weak,Test Command,Bravo Cell,emery.weak,,password1234567,Marine,',
  'Cpl,Finley,Boss,Test Command,Bravo Cell,finley.boss,,CedarMeadowRun7#,Unit Leader,',
  'Wizard,Harper,Odd,Test Command,Bravo Cell,harper.odd,avery.stone@example.mil,CedarMeadowRun7#,NCO,',
].join('\n');
const LEFT_ALONE = 'An account with this username already exists; it is left as it is. Review its team, billet and role separately.';
const csv = { 'content-type': 'text/csv', 'x-vantage-filename': 'roster.csv' };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
});
after(() => app.close());

test('a preview reports every row and writes nothing', async () => {
  const users = (app.ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  const r = await app.call('POST', '/api/orgs/G8/accounts/import', { token: op.token, raw: Buffer.from(CSV), headers: csv });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.counts, { create: 4, exists: 0, error: 3, new_units: 3 });
  const byUser = Object.fromEntries(r.body.accounts.map((a: { username: string }) => [a.username, a]));
  assert.equal(byUser['drew bad'].status, 'error');
  assert.match(byUser['emery.weak'].problems.join(' '), /Temporary password/);
  assert.match(byUser['finley.boss'].problems.join(' '), /Unit Leader/);
  assert.equal(byUser['harper.odd'].status, 'create');
  assert.match(byUser['harper.odd'].warnings.join(' '), /not a rank/);
  assert.match(byUser['harper.odd'].warnings.join(' '), /email already belongs/);
  assert.equal(byUser['casey.north'].generated_password, true);
  assert.equal((app.ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, users);
});

test('applying creates the accounts, their units, ranks, roles and billets, all on temporary passwords', async () => {
  const r = await app.call('POST', '/api/orgs/G8/accounts/import?apply=1', { token: op.token, raw: Buffer.from(CSV), headers: csv });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created, 4);
  assert.deepEqual(r.body.generated.map((g: { username: string }) => g.username), ['casey.north']);

  const avery = app.ctx.db.prepare(`SELECT u.rank_id, u.email, u.must_change_password FROM users u WHERE u.username = 'avery.stone'`).get() as Record<string, unknown>;
  assert.deepEqual(avery, { rank_id: 'SSgt', email: 'avery.stone@example.mil', must_change_password: 1 });
  const memberships = app.ctx.db.prepare(`SELECT m.unit_id, m.is_primary, m.billet, un.parent_id FROM unit_members m JOIN units un ON un.id = m.unit_id JOIN users u ON u.id = m.user_id WHERE u.username = 'avery.stone' ORDER BY m.is_primary DESC`).all();
  assert.deepEqual(memberships, [
    { unit_id: 'TEST-COMMAND', is_primary: 1, billet: null, parent_id: 'G8' },
    { unit_id: 'ALPHA-CELL', is_primary: 0, billet: 'Section chief', parent_id: 'TEST-COMMAND' },
  ], 'the command is their primary unit, inside the organization; the team carries their billet');
  const roles = app.ctx.db.prepare(`SELECT mr.unit_id || ':' || r.key AS k FROM member_roles mr JOIN roles r ON r.id = mr.role_id JOIN users u ON u.id = mr.user_id WHERE u.username = 'avery.stone' ORDER BY k`).all().map((x) => (x as { k: string }).k);
  assert.deepEqual(roles, ['ALPHA-CELL:fire-team-leader', 'ALPHA-CELL:marine', 'TEST-COMMAND:marine'], 'a leader role sits on the team they lead, not the whole command');
  const owners = Object.fromEntries((app.ctx.db.prepare(`SELECT id, owner_user_id FROM units WHERE id IN ('TEST-COMMAND', 'ALPHA-CELL', 'BRAVO-CELL')`).all() as Array<{ id: string; owner_user_id: string | null }>).map((o) => [o.id, o.owner_user_id]));
  assert.deepEqual(owners, { 'TEST-COMMAND': null, 'ALPHA-CELL': null, 'BRAVO-CELL': null }, 'new units sit inside the organization and are governed from above');
  assert.equal((app.ctx.db.prepare("SELECT org_id FROM units WHERE id = 'BRAVO-CELL'").get() as { org_id: string }).org_id, 'G8');
  const me = await app.call('GET', '/api/me', { token: op.token });
  assert.ok(me.body.permissions['ALPHA-CELL'] & PERMISSIONS.ADMINISTRATOR);
  assert.ok(!me.body.unitIds.includes('ALPHA-CELL'), 'without joining the team roster');

  const login = await app.login('avery.stone', 'QuartzHarborLane4!');
  assert.equal(login.status, 200);
  assert.equal(login.body.mustChangePassword, true);
  const generated = r.body.generated[0].password as string;
  assert.equal((await app.login('casey.north', generated)).status, 200);

  const again = await app.call('POST', '/api/orgs/G8/accounts/import?apply=1', { token: op.token, raw: Buffer.from(CSV), headers: csv });
  assert.equal(again.body.created, 0, 'importing the same roster twice changes nothing');
  assert.equal(again.body.counts.exists, 4);
  const [first] = again.body.accounts as Array<{ username: string; warnings: string[] }>;
  assert.equal(first.username, 'avery.stone');
  assert.deepEqual(first.warnings, [LEFT_ALONE], 'and says nothing of their own email belonging to another account');
});

test('a row for an account that exists, or one that is skipped, promises no unit, role or email', async () => {
  const head = 'Rank,First Name,Last Name,Command,Team,Username,Email,Role,Billet';
  const send = (line: string, apply = '') => app.call('POST', `/api/orgs/G8/accounts/import${apply}`, { token: op.token, raw: Buffer.from(`${head}\n${line}`), headers: csv });

  const r = await send('SSgt,Avery,Stone,Test Command,Delta Cell,avery.stone,avery.stone@example.mil,,Fire Team Leader', '?apply=1');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.counts, { create: 0, exists: 1, error: 0, new_units: 0 });
  assert.deepEqual(r.body.units, []);
  assert.deepEqual(r.body.accounts[0].warnings, [LEFT_ALONE]);
  assert.equal(app.ctx.db.prepare("SELECT 1 FROM units WHERE name = 'Delta Cell'").get(), undefined);
  const { detail } = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'accounts_imported' ORDER BY rowid DESC LIMIT 1").get() as { detail: string };
  assert.match(detail, /^0 created; 1 already existed; 0 skipped; 0 new units;/, 'the trail records no unit that was never made');

  const unplaced = await send('Wizard,Avery,Stone,,,avery.stone,not-an-address,,');
  assert.deepEqual(unplaced.body.accounts[0].warnings, [LEFT_ALONE], 'nor where the account joins, nor what it is made without');

  const skipped = await send('Cpl,Drew,Bad,Test Command,Charlie Cell,drew bad,,Marine,');
  assert.deepEqual(skipped.body.counts, { create: 0, exists: 0, error: 1, new_units: 0 });
  const made = await send('Cpl,Drew,Bad,Test Command,Charlie Cell,drew.bad,,Marine,');
  assert.deepEqual(made.body.counts, { create: 1, exists: 0, error: 0, new_units: 1 }, 'a row that makes the account still names its new unit');
});

test('a role the unit no longer has is said in the preview, and the trail records what was given', async () => {
  const lines = ['First Name,Last Name,Command,Team,Username,Role', 'Emery,North,Test Command,Alpha Cell,emery.north,NCO', 'Finley,North,Test Command,Echo Cell,finley.north,NCO', 'Avery,Stone,Test Command,Alpha Cell,avery.stone,NCO'];
  const send = (apply = '') => app.call('POST', `/api/orgs/G8/accounts/import${apply}`, { token: op.token, raw: Buffer.from(lines.join('\n')), headers: csv });
  const warnings = (r: { body: { accounts: Array<{ username: string; warnings: string[] }> } }) => Object.fromEntries(r.body.accounts.map((a) => [a.username, a.warnings]));
  assert.deepEqual(warnings(await send())['emery.north'], [], 'nothing to say while the unit has the role');
  assert.equal((await app.call('DELETE', '/api/org/roles/ALPHA-CELL:nco', { token: op.token })).status, 200);

  const missing = 'Alpha Cell has no NCO role, so the account is created without it.';
  assert.deepEqual(warnings(await send()), { 'emery.north': [missing], 'finley.north': [], 'avery.stone': [LEFT_ALONE] }, 'a unit the import makes has every role, and an account that exists is left as it is');
  const done = await send('?apply=1');
  assert.deepEqual([done.body.created, warnings(done)['emery.north'], done.body.withheld], [2, [missing], []]);
  const entry = (username: string) => (app.ctx.db.prepare("SELECT l.detail FROM audit_log l JOIN users u ON u.id = l.subject_id WHERE l.action = 'account_imported' AND u.username = ?").get(username) as { detail: string }).detail;
  assert.equal(entry('emery.north'), 'emery.north; Marine; the unit has no NCO role');
  assert.equal(entry('finley.north'), 'finley.north; NCO');
});

test('a skipped row does not keep its email address from a later row', async () => {
  const send = (apply: string, ...lines: string[]) => app.call('POST', `/api/orgs/G8/accounts/import${apply}`, {
    token: op.token, raw: Buffer.from(['First Name,Last Name,Command,Username,Email', ...lines].join('\n')), headers: csv,
  });
  const skipped = 'Casey,North,Test Command,casey north,casey.stone@example.mil';
  const valid = 'Casey,Stone,Test Command,casey.stone,casey.stone@example.mil';
  const third = 'Casey,Rivers,Test Command,casey.rivers,casey.stone@example.mil';

  const r = await send('?apply=1', skipped, valid, third);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.accounts.map((a: { status: string }) => a.status), ['error', 'create', 'create']);
  assert.deepEqual([r.body.accounts[1].email, r.body.accounts[1].warnings], ['casey.stone@example.mil', []]);
  assert.match(r.body.accounts[2].warnings.join(' '), /email already belongs/, 'a row that takes the address still keeps it from the next');
  const emails = app.ctx.db.prepare("SELECT username, email FROM users WHERE username IN ('casey.stone', 'casey.rivers') ORDER BY username").all();
  assert.deepEqual(emails, [{ username: 'casey.rivers', email: null }, { username: 'casey.stone', email: 'casey.stone@example.mil' }]);
});

test('an .xlsx roster works, and only an organization administrator who recently confirmed their password may import', async () => {
  const shared = ['Username', 'First Name', 'Last Name', 'Rank', 'jordan.lee', 'Jordan', 'Lee', 'Cpl'];
  const row = (n: number, cells: number[]) => `<row r="${n}">${cells.map((s, i) => `<c r="${'ABCD'[i]}${n}" t="s"><v>${s}</v></c>`).join('')}</row>`;
  const book = buildZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'xl/workbook.xml', data: '<workbook xmlns:r="r"><sheets><sheet name="People" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>` },
    { name: 'xl/worksheets/sheet1.xml', data: `<worksheet><sheetData>${row(1, [0, 1, 2, 3])}${row(2, [4, 5, 6, 7])}</sheetData></worksheet>` },
  ]);
  const xlsx = { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x-vantage-filename': 'people.xlsx' };

  const marine = await app.register('plainmarine');
  await enroll(app, op.token, 'G8', marine.id);
  const denied = await app.call('POST', '/api/orgs/G8/accounts/import', { token: (await app.login('plainmarine')).body.token, raw: book, headers: xlsx });
  assert.equal(denied.status, 404, 'an organization they hold no role in is not theirs to see');

  app.ctx.db.prepare('UPDATE sessions SET sudo_until = NULL').run();
  const stale = await app.call('POST', '/api/orgs/G8/accounts/import', { token: op.token, raw: book, headers: xlsx });
  assert.equal(stale.body.code, 'sudo_required');
  await app.call('POST', '/api/auth/sudo', { token: op.token, body: { password: PASSWORD } });

  const r = await app.call('POST', '/api/orgs/G8/accounts/import?apply=1', { token: op.token, raw: book, headers: xlsx });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created, 1);
  assert.equal(r.body.generated.length, 1);
  assert.equal((app.ctx.db.prepare(`SELECT rank_id FROM users WHERE username = 'jordan.lee'`).get() as { rank_id: string }).rank_id, 'Cpl');
});

/** A roster sheet: the header, then `people` numbered from `first`. */
const HEADER = ['Username', 'First Name', 'Last Name'];
const people = (count: number, first = 1) => Array.from({ length: count }, (_, i) => [`avery.stone${first + i}`, 'Avery', 'Stone']);
const blank = (count: number) => Array.from({ length: count }, (): string[] => []);
const roster = (rows: string[][]) => readRoster(writeWorkbook([{ name: 'People', rows }]), 'people.xlsx');

test('blank rows in a workbook roster do not cost the people under them their accounts', () => {
  const rows = roster([HEADER, ...people(250), ...blank(25), ...people(250, 251)]);
  assert.equal(rows.length, 500);
  assert.deepEqual([rows[499].values.username, rows[499].line], ['avery.stone500', 526], 'down to the last person, at their own row of the sheet');
  assert.throws(() => roster([HEADER, ...people(250), ...blank(25), ...people(251, 251)]), /Import at most 500 accounts at a time/, 'the limit is still on people');
  assert.throws(() => roster([HEADER, ...people(6000)]), /Import at most 500 accounts at a time/);
});

test('a workbook roster is refused when somebody sits below the rows the import reads, and not for empty rows there', () => {
  assert.deepEqual(roster([HEADER, ...people(3), ...blank(6000)]).map((r) => r.values.username), ['avery.stone1', 'avery.stone2', 'avery.stone3'], 'formatting down the sheet is not a person');
  assert.deepEqual(roster([HEADER, ...people(3), ...blank(6000), [' ']]).length, 3, 'nor is a space');
  assert.equal(roster([HEADER, ...people(2), ...blank(4996), ...people(1, 3)])[2].line, 5000, 'the last row read is row 5,000');
  assert.throws(() => roster([HEADER, ...people(3), ...blank(6000), ...people(1, 4)]), /first 5,000 rows/);

  // Excel leaves out the rows nobody touched, so the next row it writes can be far below the one before.
  const cells = (n: number, values: string[]) => `<row r="${n}">${values.map((v, i) => `<c r="${'ABC'[i]}${n}" t="str"><v>${v}</v></c>`).join('')}</row>`;
  const sparse = (last: string) => readRoster(buildZip([
    { name: 'xl/workbook.xml', data: '<workbook xmlns:r="r"><sheets><sheet name="People" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', data: `<worksheet><sheetData>${cells(1, HEADER)}${cells(2, people(1)[0])}${last}</sheetData></worksheet>` },
  ]), 'people.xlsx');
  assert.equal(sparse('<row r="1048576" ht="15"/>').length, 1);
  assert.throws(() => sparse(cells(9000, people(1, 2)[0])), /first 5,000 rows/);
});

test('a file with no usable header is refused plainly', async () => {
  const r = await app.call('POST', '/api/orgs/G8/accounts/import', { token: op.token, raw: Buffer.from('Name,Rank\nSmith,Cpl'), headers: csv });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Username/);
});

test('where only scanned files are accepted and no scanner answers, neither roster upload is read or applied', async () => {
  // register: c13-roster-import-skips-required-scan
  const strict = await startApp({ VANTAGE_SCAN_REQUIRED: 'true', VANTAGE_CLAMD: 'tcp://127.0.0.1:1' });
  try {
    const owner = await strict.setupOperator();
    const users = () => (strict.ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    const before = users();
    for (const path of ['/api/orgs/G8/accounts/import', '/api/orgs/G8/accounts/import?apply=1']) {
      const r = await strict.call('POST', path, { token: owner.token, raw: Buffer.from(CSV), headers: csv });
      assert.deepEqual([r.status, r.body.code], [503, 'scan_unavailable'], path);
    }
    const feed = 'EDIPI,Last Name,First Name,Rank\n1234567890,Stone,Avery,SSgt\n';
    for (const path of ['/api/orgs/G8/personnel/sync?source=MCTFS', '/api/orgs/G8/personnel/sync?source=MCTFS&apply=1']) {
      const r = await strict.call('POST', path, { token: owner.token, raw: Buffer.from(feed), headers: { 'content-type': 'text/csv' } });
      assert.deepEqual([r.status, r.body.code], [503, 'scan_unavailable'], path);
    }
    assert.equal(users(), before, 'no account was made');
    assert.equal(strict.ctx.db.prepare("SELECT 1 FROM audit_log WHERE action IN ('accounts_imported', 'personnel_sync_planned')").get(), undefined, 'nothing was read');
  } finally { await strict.close(); }
});

test('a generated passphrase draws each word and its digits uniformly: every draw maps to exactly one outcome', async () => {
  // register: codeql-biased-random-passphrase
  const { passphrase, PASSPHRASE_WORDS } = await import('../../server/services/accountImport.ts');
  const first = PASSPHRASE_WORDS[0], last = PASSPHRASE_WORDS[PASSPHRASE_WORDS.length - 1];
  assert.equal(passphrase(() => 0), `${first}-${first}-${first}-1000`);
  assert.equal(passphrase((n) => n - 1), `${last}-${last}-${last}-9999`);
  // Asked for a number below the count of choices, never for a byte to fold: nothing is left over to favor the first few.
  const asked: number[] = [];
  passphrase((n) => { asked.push(n); return 0; });
  assert.deepEqual(asked, [PASSPHRASE_WORDS.length, PASSPHRASE_WORDS.length, PASSPHRASE_WORDS.length, 9000]);
  assert.equal(new Set(PASSPHRASE_WORDS).size, PASSPHRASE_WORDS.length);
  for (let i = 0; i < 50; i++) assert.match(passphrase(), /^[a-z]+-[a-z]+-[a-z]+-[1-9]\d{3}$/);
});

test('a named team leader with a blank role gets a visible proposed team role', async () => {
  const sample = 'Rank,First Name,Last Name,Command,Team,Username,Role,Billet\nCpl,Team,Leader,Test Command,Alpha Cell,lead.preview,,Fire Team Leader';
  const r = await app.call('POST', '/api/orgs/G8/accounts/import', { token: op.token, raw: Buffer.from(sample), headers: csv });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.accounts[0].role, 'Fire Team Leader');
  assert.match(r.body.accounts[0].warnings.join(' '), /proposed from billet/);
});
