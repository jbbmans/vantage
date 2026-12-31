import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { startApp, enroll, fakeClamd, EICAR, type TestApp } from './helpers.ts';
import { buildZip } from '../../server/lib/zip.ts';
import { pruneSources, storedBytesFor } from '../../server/services/intake.ts';
import { exportInstance } from '../../server/services/exports.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let peer: { token: string; id: string };
let outsider: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  peer = await app.register('analyst');
  await enroll(app, op.token, 'G8', peer.id);
  peer = { ...peer, token: (await app.login('analyst')).body.token };
  outsider = await app.register('stranger');
});
after(async () => { await app.close(); });

const H = (filename: string, contentType: string, extra: Record<string, string> = {}) => ({
  'content-type': contentType, 'x-filename': filename, 'x-unit-id': 'G8', 'x-visibility': 'unit', ...extra,
});

const upload = (token: string, filename: string, body: Buffer | string, contentType = 'text/csv', extra: Record<string, string> = {}) =>
  app.call('POST', '/api/work/sources', { token, raw: Buffer.isBuffer(body) ? body : Buffer.from(body), headers: H(filename, contentType, extra) });

const CSV = [
  'Document,Description,Due,Amount,Type,Status',
  'ULO-0264,Clear an unliquidated obligation,2026-06-30,1118.38,deobligated,Open',
  'ULO-0265,Clear another one,2026-07-15,250.00,deobligated,In progress',
  'MIPR-9001,Reconcile a reimbursable,2026-08-01,50000,reconciled,Waiting',
].join('\n');

const PLAN = {
  sheet_name: '', header_row: 1, key_columns: ['Document'], unit_id: 'G8', visibility: 'unit' as const,
  mapping: { Document: 'reference', Description: 'title', Due: 'due_date', Amount: 'amount', Type: 'amount_type', Status: 'state' } as Record<string, string>,
};

async function importCsv(token: string, csv = CSV, planOverrides: Record<string, unknown> = {}, filename = 'work.csv') {
  const source = await upload(token, filename, csv);
  assert.equal(source.status, 201, JSON.stringify(source.body));
  const plan = { ...PLAN, ...planOverrides, source_file_id: source.body.id, sheet_name: filename };
  const job = await app.call('POST', '/api/work/imports', { token, body: plan });
  return { source: source.body, job };
}

test('an upload is quarantined on arrival and the scan verdict is recorded honestly', async () => {
  const res = await upload(op.token, 'work.csv', CSV);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.scan_status, 'skipped');
  assert.match(res.body.scan_detail, /no malware scanner is configured/i);
  assert.equal(res.body.scanner, 'none');
  assert.ok(res.body.sha256.length === 64);
  assert.ok(!('content' in res.body), 'the file bytes never come back in a listing');
});

test('a file whose name lies about its type is refused', async () => {
  const workbookBytes = buildZip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]);
  const lying = await upload(op.token, 'data.csv', workbookBytes, 'text/csv');
  assert.equal(lying.status, 400);
  assert.match(lying.body.error, /actually a workbook/i);

  const notAWorkbook = await upload(op.token, 'data.xlsx', 'just some text', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(notAWorkbook.status, 400);
  assert.match(notAWorkbook.body.error, /not one/i);
});

test('an .xls workbook is named rather than silently rejected', async () => {
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(64)]);
  const res = await upload(op.token, 'legacy.xls', ole, 'application/vnd.ms-excel');
  assert.equal(res.status, 400);
  assert.match(res.body.error, /save it as \.xlsx/i);
});

test('an import creates work items, and importing the identical file again changes nothing', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    // One amount is a zero as an accounting format draws it: no figure, the first time and the next.
    const sheet = CSV.replace('250.00', '$ -');
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(sheet), headers: H('work.csv', 'text/csv') });
    const plan = { ...PLAN, source_file_id: source.body.id, sheet_name: 'work.csv' };
    const first = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: plan });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.inserted_rows, 3);
    assert.equal(first.body.updated_rows, 0);
    assert.equal(first.body.rejected_rows, 0);

    const again = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(sheet), headers: H('work.csv', 'text/csv') });
    const second = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...plan, source_file_id: again.body.id } });
    assert.equal(second.body.inserted_rows, 0, 'an identical reimport creates no duplicate work');
    assert.equal(second.body.updated_rows, 0);
    assert.equal(second.body.unchanged_rows, 3);

    const list = await fresh.call('GET', '/api/work/items', { token: owner.token });
    assert.equal(list.body.total, 3);
    assert.equal(list.body.items.find((i: any) => i.natural_key === 'ULO-0265').amount, null);
  } finally { await fresh.close(); }
});

test('a newer sheet tells whoever is to review a document it changed, and nobody about the rows it left alone', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const reviewer = await fresh.register('reviewer');
    await enroll(fresh, owner.token, 'G8', reviewer.id);
    const bringIn = async (csv: string, filename: string) => {
      const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(csv), headers: H(filename, 'text/csv') });
      return (await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...PLAN, source_file_id: source.body.id, sheet_name: filename } })).body;
    };
    await bringIn(CSV, 'work.csv');
    const { items } = (await fresh.call('GET', '/api/work/items', { token: owner.token })).body;
    const [changes, stays] = ['ULO-0264', 'ULO-0265'].map((key) => items.find((i: any) => i.natural_key === key).id as string);
    for (const id of [changes, stays]) {
      const review = await fresh.call('POST', `/api/work/items/${id}/requests`, { token: owner.token, body: { kind: 'review_request', addressee_id: reviewer.id, body: 'Check the amount.' } });
      assert.equal(review.status, 201, JSON.stringify(review.body));
    }
    const told = (userId: string) => fresh.ctx.db.prepare("SELECT entity_id, title, message FROM notifications WHERE user_id = ? AND title LIKE '%newer sheet%'").all(userId) as Array<{ entity_id: string; title: string; message: string | null }>;

    assert.equal((await bringIn(CSV.replace('1118.38', '2236.76'), 'work-v2.csv')).updated_rows, 1);
    const [notice, ...more] = told(reviewer.id);
    assert.match(notice?.title ?? '', /Bolger brought in a newer sheet that changed work you were asked to review$/);
    assert.equal(notice.entity_id, changes);
    assert.ok(!JSON.stringify(notice).includes('2236'), 'without the figure');
    assert.deepEqual([more, told(owner.id)], [[], []]);

    assert.equal((await bringIn(CSV.replace('1118.38', '3355.14'), 'work-v3.csv')).updated_rows, 1);
    assert.equal(told(reviewer.id).length, 1, 'a second sheet before it is read is still one notice');
  } finally { await fresh.close(); }
});

test('a changed row updates in place and keeps the claim on it', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(CSV), headers: H('work.csv', 'text/csv') });
    const plan = { ...PLAN, source_file_id: source.body.id, sheet_name: 'work.csv' };
    await fresh.call('POST', '/api/work/imports', { token: owner.token, body: plan });

    const items = await fresh.call('GET', '/api/work/items', { token: owner.token });
    const target = items.body.items.find((i: any) => i.natural_key === 'ULO-0264');
    const claimed = await fresh.call('POST', `/api/work/items/${target.id}/claim`, { token: owner.token, body: { version: target.version } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));

    const revised = CSV.replace('1118.38', '2236.76');
    const source2 = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(revised), headers: H('work-v2.csv', 'text/csv') });
    const preview = await fresh.call('POST', '/api/work/imports/preview', { token: owner.token, body: { ...plan, source_file_id: source2.body.id, sheet_name: 'work-v2.csv' } });
    assert.deepEqual(preview.body.will_update.map((r: any) => r.changes), [['amount']], 'picking the document up is not a change the sheet made');
    const job = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...plan, source_file_id: source2.body.id, sheet_name: 'work-v2.csv' } });
    assert.equal(job.body.updated_rows, 1);
    assert.equal(job.body.unchanged_rows, 2);
    assert.equal(job.body.inserted_rows, 0);

    const after = await fresh.call('GET', `/api/work/items/${target.id}`, { token: owner.token });
    assert.equal(after.body.item.amount, 2236.76);
    assert.equal(after.body.item.claimed_by, owner.id, 'a reimport describes the work, not who is doing it');
    assert.ok(after.body.item.source_changed_at, 'the person holding it is told the source moved under them');
    const changesIn = (events: any[]) => events.filter((e) => e.kind === 'source_revised').at(-1).body.changes.map((c: any) => [c.field, c.from, c.to]);
    assert.deepEqual(changesIn(after.body.case.events), [['amount', '1118.38', '2236.76'], ['Amount', '1118.38', '2236.76']], 'the history holds what the sheet changed and nothing else');

    // A Status the sheet did change is kept under its own column: it does not move the case, so it is not a change of state.
    const closed = revised.replace('deobligated,Open', 'deobligated,Closed');
    const source3 = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(closed), headers: H('work-v3.csv', 'text/csv') });
    const previewed = await fresh.call('POST', '/api/work/imports/preview', { token: owner.token, body: { ...plan, source_file_id: source3.body.id, sheet_name: 'work-v3.csv' } });
    assert.deepEqual(previewed.body.will_update.map((r: any) => r.changes), [['Status']], 'the preview names the column that changed');
    const third = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: { ...plan, source_file_id: source3.body.id, sheet_name: 'work-v3.csv' } });
    assert.equal(third.body.updated_rows, 1);
    const last = await fresh.call('GET', `/api/work/items/${target.id}`, { token: owner.token });
    assert.deepEqual(changesIn(last.body.case.events), [['Status', 'Open', 'Closed']]);
    assert.equal(last.body.item.state, 'in_progress');
  } finally { await fresh.close(); }
});

test('a reimport of the same values, read another way or with its columns moved, changes nothing and tells nobody the source changed', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const bring = async (csv: string, status: string) => {
      const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(csv), headers: H('work.csv', 'text/csv') });
      const plan = { ...PLAN, mapping: { ...PLAN.mapping, Status: status }, source_file_id: source.body.id, sheet_name: 'work.csv' };
      const job = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: plan });
      assert.equal(job.status, 201, JSON.stringify(job.body));
      return [job.body.inserted_rows, job.body.updated_rows, job.body.unchanged_rows];
    };
    assert.deepEqual(await bring(CSV, 'keep'), [3, 0, 0]);
    const target = (await fresh.call('GET', '/api/work/items', { token: owner.token })).body.items.find((i: any) => i.natural_key === 'ULO-0265');
    const claimed = await fresh.call('POST', `/api/work/items/${target.id}/claim`, { token: owner.token, body: { version: target.version } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    const held = (await fresh.call('GET', `/api/work/items/${target.id}`, { token: owner.token })).body;

    const same = async (why: string) => {
      const now = (await fresh.call('GET', `/api/work/items/${target.id}`, { token: owner.token })).body;
      assert.equal(now.item.source_changed_at, null, why);
      assert.equal(now.item.version, held.item.version, why);
      assert.equal(now.case.events.length, held.case.events.length, why);
    };
    assert.deepEqual(await bring(CSV, 'state'), [0, 0, 3], 'the same file with Status read as the state');
    await same('nothing on the sheet changed');
    const moved = CSV.split('\n').map((line) => { const [document, description, ...rest] = line.split(','); return [description, document, ...rest].join(','); }).join('\n');
    assert.deepEqual(await bring(moved, 'keep'), [0, 0, 3], 'the same rows with two columns the other way round');
    await same('only the order of the columns changed');
  } finally { await fresh.close(); }
});

test('an identifier the spreadsheet destroyed is refused rather than reconstructed', async () => {
  const damaged = [
    'Document,Description',
    '1.23457E+14,A contract number Excel turned into a float',
    '9007199254740993456,A number too long to hold exactly',
    '#REF!,A cell holding an error',
    'GOOD-1,A row that is fine',
  ].join('\n');
  const { job } = await importCsv(op.token, damaged, { mapping: { Document: 'reference', Description: 'title' } }, 'damaged.csv');
  assert.equal(job.status, 201, JSON.stringify(job.body));
  assert.equal(job.body.inserted_rows, 1, 'only the intact row is imported');
  assert.equal(job.body.rejected_rows, 3);
  const reasons = JSON.parse(job.body.rejections).map((r: any) => r.reason).join(' ');
  assert.match(reasons, /scientific notation/i);
  assert.match(reasons, /rounded/i);
  assert.match(reasons, /spreadsheet error/i);
  assert.ok(!/1234570000000/.test(JSON.stringify(job.body)), 'no expanded guess at the real number appears anywhere');
});

test('two rows sharing an identifier import once, and the second says which row it clashed with', async () => {
  const dupes = ['Document,Description', 'DUP-1,First', 'DUP-1,Second'].join('\n');
  const { job } = await importCsv(op.token, dupes, { mapping: { Document: 'reference', Description: 'title' } }, 'dupes.csv');
  assert.equal(job.body.inserted_rows, 1);
  assert.equal(job.body.rejected_rows, 1);
  assert.match(JSON.parse(job.body.rejections)[0].reason, /row 2 of this sheet/i);
});

test('a retried import with the same idempotency key does not import twice', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(CSV), headers: H('work.csv', 'text/csv') });
    const plan = { ...PLAN, source_file_id: source.body.id, sheet_name: 'work.csv' };
    const key = { 'idempotency-key': 'retry-me-once' };
    const first = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: plan, headers: key });
    const second = await fresh.call('POST', '/api/work/imports', { token: owner.token, body: plan, headers: key });
    assert.equal(first.body.id, second.body.id, 'the retry returns the original job');
    const list = await fresh.call('GET', '/api/work/imports', { token: owner.token });
    assert.equal(list.body.length, 1);
  } finally { await fresh.close(); }
});

test('a preview says exactly what an import would do, without doing it', async () => {
  const fresh = await startApp();
  try {
    const owner = await fresh.setupOperator();
    const source = await fresh.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(CSV), headers: H('work.csv', 'text/csv') });
    const plan = { ...PLAN, source_file_id: source.body.id, sheet_name: 'work.csv' };
    const preview = await fresh.call('POST', '/api/work/imports/preview', { token: owner.token, body: plan });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.will_insert.length, 3);
    assert.equal(preview.body.will_update.length, 0);
    const after = await fresh.call('GET', '/api/work/items', { token: owner.token });
    assert.equal(after.body.total, 0, 'a preview writes nothing');
  } finally { await fresh.close(); }
});

test('a member cannot bring shared work into a unit they cannot post work to', async () => {
  const denied = await app.call('POST', '/api/work/sources', { token: outsider.token, raw: Buffer.from(CSV), headers: H('work.csv', 'text/csv') });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));

  const own = await app.call('POST', '/api/work/sources', { token: peer.token, raw: Buffer.from(CSV), headers: H('work.csv', 'text/csv') });
  assert.equal(own.status, 201);
  const asMember = await app.call('POST', '/api/work/imports', { token: peer.token, body: { ...PLAN, source_file_id: own.body.id, sheet_name: 'work.csv' } });
  assert.equal(asMember.status, 403, 'membership alone does not let someone post work for the whole unit');
  assert.match(asMember.body.error, /cannot bring shared work/i);
});

test('an upload is not readable by someone outside its unit', async () => {
  const mine = await upload(op.token, 'private.csv', CSV, 'text/csv', { 'x-visibility': 'private', 'x-unit-id': '' });
  assert.equal(mine.status, 201);
  const peek = await app.call('GET', `/api/work/sources/${mine.body.id}`, { token: peer.token });
  assert.equal(peek.status, 403);
});

test('columns that were not mapped are still kept, so nothing in the source is lost', async () => {
  const { job } = await importCsv(op.token, CSV, {}, 'kept.csv');
  assert.equal(job.status, 201);
  const items = await app.call('GET', '/api/work/items?q=reimbursable', { token: op.token });
  const row = items.body.items[0];
  assert.ok(row, 'the item was found');
  assert.equal(row.data.Document, 'MIPR-9001');
  assert.equal(row.data.Status, 'Waiting');
});

test('status words in the source map onto the states Vantage uses', async () => {
  const items = await app.call('GET', '/api/work/items?unit_id=G8', { token: op.token });
  const byKey = new Map(items.body.items.map((i: any) => [i.natural_key, i.state]));
  assert.equal(byKey.get('ULO-0264'), 'open');
  assert.equal(byKey.get('ULO-0265'), 'in_progress');
  assert.equal(byKey.get('MIPR-9001'), 'waiting');
});

test('a workbook the malware scanner rejects is recorded with its verdict, and its bytes are not kept', async () => {
  // register: intake-keeps-rejected-malware-bytes. The row, its hash and what the scanner found stay; the bytes do not
  // wait out the retention window, count against nobody's storage and are in no archive.
  const clamd = await fakeClamd();
  const scanned = await startApp({ VANTAGE_CLAMD: clamd.address });
  try {
    const owner = await scanned.setupOperator();
    const send = (name: string, body: Buffer | string) => scanned.call('POST', '/api/work/sources', { token: owner.token, raw: Buffer.from(body), headers: H(name, 'text/csv') });
    const held = (id: string) => scanned.ctx.db.prepare('SELECT length(content) AS bytes, byte_size, sha256, scan_status, scan_detail FROM source_files WHERE id = ?').get(id) as Record<string, any>;

    const bad = await send('ledger.csv', EICAR);
    assert.equal(bad.status, 201, JSON.stringify(bad.body));
    assert.equal(bad.body.scan_status, 'rejected');
    const row = held(bad.body.id);
    assert.deepEqual([row.bytes, row.byte_size, row.scan_status], [0, 0, 'rejected'], 'the rejected bytes are gone at once');
    assert.equal(row.sha256, createHash('sha256').update(EICAR).digest('hex'), 'its hash says which file it was');
    assert.match(row.scan_detail, /EICAR/, 'and what the scanner found');
    assert.equal(storedBytesFor(scanned.ctx, owner.id), 0, 'it holds none of its sender’s storage');
    const trail = scanned.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'upload_source' AND entity_id = ?").get(bad.body.id) as { detail: string };
    assert.match(trail.detail, new RegExp(`\\(${EICAR.length} bytes, scan rejected\\)`), 'the trail still says how large the file was');
    // It is still listed as rejected, and still never opened.
    const listed = await scanned.call('GET', '/api/work/sources', { token: owner.token });
    assert.equal(listed.body.find((s: { id: string }) => s.id === bad.body.id).scan_status, 'rejected');
    assert.equal((await scanned.call('GET', `/api/work/sources/${bad.body.id}`, { token: owner.token })).status, 403);

    // A clean file keeps its bytes for its import, and the service archive carries them. It carries no rejected bytes.
    const good = await send('work.csv', CSV);
    assert.equal(good.status, 201, JSON.stringify(good.body));
    assert.deepEqual([held(good.body.id).bytes, held(good.body.id).scan_status], [Buffer.byteLength(CSV), 'clean']);
    const archive = JSON.stringify(exportInstance(scanned.ctx));
    assert.ok(archive.includes(Buffer.from(CSV).toString('base64')), 'the archive holds a source’s bytes as base64');
    assert.ok(!archive.includes(EICAR.toString('base64')), 'and none that the scanner rejected');

    // One rejected before this was kept whole: the sweep releases it whatever its age, and leaves clean files alone.
    scanned.ctx.db.prepare(`INSERT INTO source_files (id, user_id, unit_id, visibility, filename, content_type, kind, byte_size, sha256, scan_status, scan_detail, scanner, scanned_at, content, created_at)
      VALUES ('legacy-rejected', ?, 'G8', 'unit', 'old.csv', 'text/csv', 'delimited', ?, ?, 'rejected', 'Win.Test.EICAR_HDB-1', 'clamd', ?, ?, ?)`)
      .run(owner.id, EICAR.length, createHash('sha256').update(EICAR).digest('hex'), new Date().toISOString(), EICAR, new Date().toISOString());
    assert.equal(held('legacy-rejected').bytes, EICAR.length);
    pruneSources(scanned.ctx);
    assert.deepEqual([held('legacy-rejected').bytes, held('legacy-rejected').byte_size, held('legacy-rejected').scan_status], [0, 0, 'rejected']);
    assert.equal(held(good.body.id).bytes, Buffer.byteLength(CSV));
    // Past the retention window a rejected file's row leaves the source list, as a released source's does. Until then it shows.
    const isListed = async (id: string) => (await scanned.call('GET', '/api/work/sources', { token: owner.token })).body.some((s: { id: string }) => s.id === id);
    assert.deepEqual([await isListed('legacy-rejected'), await isListed(bad.body.id)], [true, true]);
    scanned.ctx.db.prepare("UPDATE source_files SET created_at = ? WHERE id = 'legacy-rejected'").run(new Date(Date.now() - (scanned.ctx.config.intake.retainDays + 1) * 86_400_000).toISOString());
    pruneSources(scanned.ctx);
    assert.deepEqual([await isListed('legacy-rejected'), await isListed(bad.body.id)], [false, true]);
  } finally { clamd.close(); await scanned.close(); }
});

test('a source’s filename is cleaned before it is stored, listed or written to the trail', async () => {
  // register: intake-filename-not-cleaned. A header's bytes arrive as Latin-1, so C1 control characters (U+0080 to U+009F)
  // could be sent in a name, kept as sent, shown in the source list and written to the append-only trail.
  const sent = await upload(op.token, 'q3\u0085 led\u009bger\u0090.csv', CSV);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.filename, 'q3 ledger.csv');
  // eslint-disable-next-line no-control-regex
  const control = /[\u0000-\u001f\u007f-\u009f]/;
  const stored = app.ctx.db.prepare('SELECT filename FROM source_files WHERE id = ?').get(sent.body.id) as { filename: string };
  assert.ok(!control.test(stored.filename), JSON.stringify(stored.filename));
  const trail = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'upload_source' AND entity_id = ?").get(sent.body.id) as { detail: string };
  assert.ok(!control.test(trail.detail), JSON.stringify(trail.detail));
  assert.match(trail.detail, /^q3 ledger\.csv \(/);
  const listed = await app.call('GET', '/api/work/sources', { token: op.token });
  assert.ok(!control.test(JSON.stringify(listed.body.map((s: { filename: string }) => s.filename))));
  // A path is not a name, and a name of nothing but what is taken out still has one.
  assert.equal((await upload(op.token, '../../etc/passwd.csv', CSV)).body.filename, 'passwd.csv');
  const bare = await upload(op.token, '\u0085\u009b', CSV);
  assert.equal(bare.status, 201, JSON.stringify(bare.body));
  assert.equal(bare.body.filename, 'upload');
  // A personal import and a course catalog import take their names the same way.
  const personal = await app.call('POST', '/api/me/imports', { token: op.token, raw: Buffer.from('Title,Date\nStood duty,2026-05-01\n'), headers: { 'content-type': 'text/csv', 'x-filename': 'acti\u0085vities\u009b.csv' } });
  assert.equal(personal.status, 201, JSON.stringify(personal.body).slice(0, 300));
  const kept = app.ctx.db.prepare('SELECT filename FROM record_imports WHERE id = ?').get(personal.body.id) as { filename: string };
  assert.equal(kept.filename, 'activities.csv');
});


test('queue stage totals include waiting and N/A, and pasted amounts stay inside the readable scope', async () => {
  const { job } = await importCsv(op.token, [
    'Document,Description,Due,Amount,Type,Status',
    'QS-3451-A,First,,1234.50,saved,Waiting',
    'QS-3451-B,Second,,1234.51,saved,In progress',
    'QS-3451-C,Third,,,,Resolved',
    'QS-3451-D,Fourth,,,,N/A',
    'QS-3451-E,Fifth,,,,Open',
  ].join('\n'), {}, 'queue-stages.csv');
  assert.equal(job.status, 201, JSON.stringify(job.body));
  const list = async (query: string, token = op.token) => {
    const result = await app.call('GET', '/api/work/items?' + query, { token });
    assert.equal(result.status, 200);
    return result.body;
  };
  const working = await list('q=QS-3451&simple_stage=working');
  assert.equal(working.total, 2);
  assert.equal(working.held_by_me, 0);
  assert.deepEqual(working.items.map((r: { state: string }) => r.state).sort(), ['in_progress', 'waiting']);
  assert.equal((await list('q=QS-3451&simple_stage=done')).total, 2);
  assert.equal((await list('q=QS-3451&simple_stage=open')).total, 1);
  assert.equal((await list('q=QS-3451&state=resolved')).total, 1);
  assert.equal((await list('q=QS-3451&active=1')).total, 3);
  const amount = 'q=' + encodeURIComponent('$1,234.50');
  const match = await list(amount);
  assert.equal(match.total, 1);
  assert.equal(match.items[0].reference, 'QS-3451-A');
  assert.equal((await list(amount, outsider.token)).total, 0);
});

test('a document a sheet knows by two columns is found by the number the queue shows for it', async () => {
  const { job } = await importCsv(op.token, [
    'Document,Line,Description', 'N0012,1,Match the receipt', 'N0012,2,Match the invoice', 'N0013,1,Another document',
  ].join('\n'), { key_columns: ['Document', 'Line'], mapping: { Document: 'keep', Line: 'keep', Description: 'title' } }, 'two-columns.csv');
  assert.equal(job.status, 201, JSON.stringify(job.body));
  const find = async (q: string) => (await app.call('GET', `/api/work/items?q=${encodeURIComponent(q)}`, { token: op.token })).body.items.map((i: { title: string }) => i.title).sort();
  // As the queue, the case and the import preview print it, and as Copy puts it on the clipboard.
  assert.deepEqual(await find('N0012 / 1'), ['Match the receipt']);
  assert.deepEqual(await find('n0012 /'), ['Match the invoice', 'Match the receipt'], 'part of it is enough');
  assert.deepEqual(await find('N0012'), ['Match the invoice', 'Match the receipt']);
  const all = await app.call('GET', `/api/search?q=${encodeURIComponent('N0012 / 1')}`, { token: op.token });
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.match(JSON.stringify(all.body), /Match the receipt/, 'the search over everything finds it too');
});

test('duplicate source headings stop import and bad field values are warnings on retained rows', async () => {
  const bad = await importCsv(op.token, 'Document,Amount, Amount \nQS-3452-A,25,10', {}, 'duplicate.csv');
  assert.equal(bad.job.status, 400);
  const { job } = await importCsv(op.token, 'Document,Amount,Due\nQS-3452-B,oops,no-date\nQS-3452-B,25,2026-05-10', {}, 'warnings.csv');
  assert.equal(job.status, 201);
  assert.equal(job.body.inserted_rows, 1);
  const issues: { field_warning?: boolean }[] = JSON.parse(job.body.rejections);
  assert.equal(issues.filter((i) => i.field_warning).length, 2);
  assert.equal(issues.filter((i) => !i.field_warning).length, 1);
});
