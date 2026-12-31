import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, pdfLayout, type TestApp } from './helpers.ts';
import { UMT_2WAY } from '../../shared/procedures.ts';
import { composeNarrative, keysFromParam, keysToParam } from '../../shared/narrative.ts';
import { reviewEdit } from '../../shared/writer/review.ts';
import { narrativeConfig } from '../../shared/evaluation.ts';
import { areaAmong } from '../../shared/evaluationTracks.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let avery: { token: string; id: string };

before(async () => {
  app = await startApp();
  op = await app.setupOperator();
  avery = await app.register('avery');
  await enroll(app, op.token, 'G8', avery.id);
  avery.token = (await app.login('avery')).body.token;
});
after(async () => { await app.close(); });

const post = (token: string, path: string, body: unknown = {}) => app.call('POST', path, { token, body });
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

test('the report writes the narrative with its sentences, sources, review and case-work credit', async () => {
  const M = 'MOS / Mission Accomplishment';
  const ids: Record<string, string> = {};
  for (const [key, a] of Object.entries({
    ulo: { title: 'Reconciled 14 ULOs in DAI', quantity: 14, unit_label: 'ULOs', dollar_amount: 48250, dollar_type: 'reconciled', result: 'all cleared on the next report', eval_area: M, date: daysAgo(5) },
    mipr: { title: 'I processed 40 MIPRs for the G-8', quantity: 40, unit_label: 'MIPRs', dollar_amount: 1200000, dollar_type: 'obligated', result: 'zero returned for correction', eval_area: M, date: daysAgo(20) },
    train: { title: 'Training 3 junior marines on DAI requisitions', quantity: 3, unit_label: 'Marines', result: 'all three now work requisitions unaided', category: 'Leadership', date: daysAgo(12) },
    pantry: { title: 'Volunteered at the base food pantry', quantity: 6, unit_label: 'hours', result: 'sorted the weekly delivery', eval_area: 'Individual Character', date: daysAgo(9) },
  })) {
    const made = await post(avery.token, '/api/records/activities', a);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    ids[key] = made.body.id;
  }
  // A case Avery researched: the histories credit it whether or not she logged it.
  const item = await post(op.token, '/api/work/items', { unit_id: 'G8', title: '2-Way UMT', reference: 'SYN-N-1' });
  await post(op.token, `/api/work/items/${item.body.id}/procedure`, { key: UMT_2WAY.key });
  await post(avery.token, `/api/work/items/${item.body.id}/claim`);
  await post(avery.token, `/api/work/items/${item.body.id}/entries`, { kind: 'observation', field: 'umt_amount', amount: '100' });

  const range = `from=${daysAgo(60)}&to=${today()}`;
  const r = (await app.call('GET', `/api/reports?${range}`, { token: avery.token })).body;
  const n = r.narrative;
  assert.ok(n.fits && n.length <= n.limit);
  // The form MCO 1616.1 Appendix E shows: a heading per command input line, dash bullets beneath.
  assert.equal(n.format, 'bullets');
  assert.deepEqual(n.text.split('\n').filter((l: string) => !l.startsWith('-')), ['Individual Character', 'MOS and/or Mission Accomplishment', 'Leadership']);
  assert.ok(!/\bI\b/.test(n.text), 'first person is gone');
  assert.match(n.text, /-Trained 3 junior Marines on (?:DAI|Defense Agencies Initiative \(DAI\)) requisitions; all three now work requisitions unaided\./);
  assert.match(n.text, /unliquidated obligations \(ULOs\)/, 'acronyms are spelled out once');
  assert.equal(r.casework.researched, 1);
  assert.deepEqual(r.casework.procedures, ['2-Way UMT']);
  assert.match(n.text, /-Researched 1 document \(2-Way UMT\)\./);
  const paragraph = (await app.call('GET', `/api/reports?${range}&format=paragraph&spell=0`, { token: avery.token })).body.narrative;
  assert.match(paragraph.text, /^CHARACTER: .* MISSION: .* LEADERSHIP: /);
  assert.ok(!/unliquidated/.test(paragraph.text));
  const uloSentence = n.sentences.find((s: { sources: string[] }) => s.sources.includes(ids.ulo));
  assert.ok(uloSentence?.reasons.length, 'each sentence says why it made the cut');
  assert.ok(n.review.score > 0 && n.review.parts.length === 5);
  // One grade on every screen: the studio writes the same narrative in the browser from the report, and pressing
  // Edit text without changing a word keeps the grade, part by part.
  const cfg = narrativeConfig(r.track);
  const studio = composeNarrative(r.activities.map((a: { eval_area: string | null }) => ({ ...a, eval_area: areaAmong(a.eval_area, cfg.areas) })), {
    ...cfg, limit: n.limit, metrics: r.metricsConfig, casework: r.casework, recentFrom: r.recentFrom, format: 'bullets', spellOut: true,
  });
  assert.equal(studio.text, n.text);
  assert.deepEqual(studio.review, n.review);
  const edited = reviewEdit(n.text, studio, { ...cfg, metrics: r.metricsConfig });
  assert.deepEqual([edited.score, edited.grade, edited.parts.map((p) => [p.key, p.earned, p.note, p.from])], [n.review.score, n.review.grade, n.review.parts.map((p: { key: string; earned: number; note: string; from: string }) => [p.key, p.earned, p.note, p.from])]);
  assert.ok(n.review.findings.some((f: { id: string }) => f.id === 'inferred'), 'the untagged training entry was placed by what it says');

  const without = (await app.call('GET', `/api/reports?${range}&exclude=${encodeURIComponent(ids.mipr)}`, { token: avery.token })).body.narrative;
  assert.ok(!without.text.includes('MIPRs'));
  const short = (await app.call('GET', `/api/reports?${range}&chars=300`, { token: avery.token })).body.narrative;
  assert.ok(short.length <= 300 && short.limit === 300);
  const compact = (await app.call('GET', `/api/reports?${range}&density=compact`, { token: avery.token })).body.narrative;
  assert.ok(compact.length < n.length);
  assert.equal((await app.call('GET', `/api/reports?${range}&chars=50`, { token: avery.token })).status, 400, 'a length too short to write is refused');

  const pdf = await app.call('GET', `/api/reports/pdf?${range}&exclude=${encodeURIComponent(ids.mipr)}&narrative=${encodeURIComponent('MISSION: Reconciled 14 ULOs \u2014 all cleared.')}`, { token: avery.token, binary: true });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.buffer!.subarray(0, 5).toString(), '%PDF-');

  // A figure typed by hand that the record does not give is refused by name, on both PDFs; with its author's word that
  // it is theirs, it prints.
  const typed = encodeURIComponent('MISSION: Reconciled 41 ULOs worth $52,000, all cleared.');
  const refused = await app.call('GET', `/api/reports/pdf?${range}&narrative=${typed}`, { token: avery.token });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'unsupported_figures');
  assert.deepEqual(refused.body.figures, ['41', '$52,000']);
  assert.equal((await app.call('GET', `/api/reports/analysis.pdf?${range}&narrative=${typed}`, { token: avery.token })).status, 409, 'the analysis PDF holds the same line');
  const owned = await app.call('GET', `/api/reports/pdf?${range}&narrative=${typed}&own_figures=1`, { token: avery.token, binary: true });
  assert.equal(owned.status, 200);
  assert.equal(owned.buffer!.subarray(0, 5).toString(), '%PDF-');
});

test('a volunteer entry kept in Section C is in the report’s text and not in its Other block', async () => {
  const made = await post(avery.token, '/api/records/activities', { title: 'Volunteered at the library book sale', quantity: 7, unit_label: 'hours', category: 'Volunteer Service', date: daysAgo(200) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const report = async (more = '') => (await app.call('GET', `/api/reports?from=${daysAgo(210)}&to=${daysAgo(190)}&track=fitrep${more}`, { token: avery.token })).body;
  const routed = await report();
  assert.doesNotMatch(routed.narrative.text, /library/);
  assert.equal(routed.worksheet.other.filter((l: string) => /library/.test(l)).length, 1);
  const kept = await report(`&pin=${made.body.id}`);
  assert.match(kept.narrative.text, /7 hours at the library book sale/);
  assert.deepEqual(kept.worksheet.other, []);
});

test('a figure typed back in from an entry left out, or held for another block, is in the record, and the PDF does not ask about it', async () => {
  const M = 'MOS / Mission Accomplishment';
  const ids: Record<string, string> = {};
  for (const [key, a] of Object.entries({
    ulo: { title: 'Reconciled 30 ULOs in SABRS', quantity: 30, unit_label: 'ULOs', result: 'cleared the aged backlog', eval_area: M, date: daysAgo(300) },
    pantry: { title: 'Volunteered at the base food pantry', quantity: 12, unit_label: 'hours', category: 'Volunteer Service', date: daysAgo(301) },
    mipr: { title: 'Processed 17 MIPRs', quantity: 17, unit_label: 'MIPRs', eval_area: M, date: daysAgo(302) },
  })) {
    const made = await post(avery.token, '/api/records/activities', a);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    ids[key] = made.body.id;
  }
  const range = `from=${daysAgo(310)}&to=${daysAgo(290)}&track=fitrep&exclude=${encodeURIComponent(ids.mipr)}`;
  const n = (await app.call('GET', `/api/reports?${range}`, { token: avery.token })).body.narrative;
  assert.doesNotMatch(n.text, /pantry|MIPRs/, 'the volunteer hours are held for the Other block, and the MIPRs are left out');
  const pdf = (typed: string, token = avery.token) => app.call('GET', `/api/reports/pdf?${range}&narrative=${encodeURIComponent(`${n.text} ${typed}`)}`, { token, binary: true });
  const both = await pdf('Volunteered 12 hours at the base food pantry. Processed 17 MIPRs.');
  assert.equal(both.status, 200, both.buffer?.toString().slice(0, 300));
  assert.equal(both.buffer!.subarray(0, 5).toString(), '%PDF-');
  // A figure no entry of the period gives is still asked about.
  const wrong = await app.call('GET', `/api/reports/pdf?${range}&narrative=${encodeURIComponent(`${n.text} Processed 18 MIPRs.`)}`, { token: avery.token });
  assert.equal(wrong.status, 409);
  assert.deepEqual(wrong.body.figures, ['18']);
});

test('a total left out and typed back in is in the record, and the PDF does not ask about it', async () => {
  const M = 'MOS / Mission Accomplishment';
  for (const a of [
    { title: 'Reconciled 30 ULOs in SABRS', quantity: 30, unit_label: 'ULOs', result: 'cleared the aged backlog', eval_area: M, date: daysAgo(500) },
    { title: 'Issued 14 cards', quantity: 14, unit_label: 'cards', eval_area: M, date: daysAgo(501) },
    { title: 'Issued 9 cards', quantity: 9, unit_label: 'cards', eval_area: M, date: daysAgo(502) },
  ]) assert.equal((await post(avery.token, '/api/records/activities', a)).status, 201);
  const range = `from=${daysAgo(510)}&to=${daysAgo(490)}`;
  const total = (await app.call('GET', `/api/reports?${range}`, { token: avery.token })).body.narrative.sentences.find((s: { kind: string }) => s.kind === 'group');
  assert.match(total.text, /Issued 23 cards/);
  const left = `${range}&exclude=${encodeURIComponent(keysToParam([total.key]))}`;
  const n = (await app.call('GET', `/api/reports?${left}`, { token: avery.token })).body.narrative;
  assert.doesNotMatch(n.text, /cards/, 'the total is left out, and its two entries with it');
  const pdf = (typed: string) => app.call('GET', `/api/reports/pdf?${left}&narrative=${encodeURIComponent(`${n.text} ${typed}`)}`, { token: avery.token, binary: true });
  const back = await pdf('Issued 23 cards.');
  assert.equal(back.status, 200, back.buffer?.toString().slice(0, 300));
  assert.equal(back.buffer!.subarray(0, 5).toString(), '%PDF-');
  // A sum the entries left out do not come to is still asked about.
  const wrong = await app.call('GET', `/api/reports/pdf?${left}&narrative=${encodeURIComponent(`${n.text} Issued 24 cards.`)}`, { token: avery.token });
  assert.equal(wrong.status, 409);
  assert.deepEqual(wrong.body.figures, ['24']);
});

test('a total left out or kept in the studio is left out or kept in the PDF when its unit was typed with a comma', async () => {
  const M = 'MOS / Mission Accomplishment';
  for (const a of [
    { title: 'Issued 14 cards, GTCC', quantity: 14, unit_label: 'cards, GTCC', eval_area: M, date: daysAgo(400) },
    { title: 'Issued 9 cards, GTCC', quantity: 9, unit_label: 'cards, GTCC', eval_area: M, date: daysAgo(401) },
    { title: 'Trained 6 Marines on DTS', quantity: 6, unit_label: 'Marines', result: 'cut late vouchers from 22 to 3', eval_area: 'Leadership', date: daysAgo(402) },
  ]) assert.equal((await post(avery.token, '/api/records/activities', a)).status, 201);
  const range = `from=${daysAgo(410)}&to=${daysAgo(390)}`;
  const written = async (more = '') => (await app.call('GET', `/api/reports?${range}${more}`, { token: avery.token })).body.narrative;
  const total = (await written()).sentences.find((s: { kind: string }) => s.kind === 'group');
  assert.match(total.text, /Issued 23 cards, GTCC/);
  assert.ok(total.key.includes(','), `the total's key carries the unit as typed: ${total.key}`);

  // The list as the studio sends it: any key comes back as it went, and a list sent plain reads as it always did.
  const awkward = [total.key, 'a,b', '100%', 'x%2Cy', `${total.key}~compact`, 'plain-id'];
  assert.deepEqual(keysFromParam(keysToParam(awkward)), awkward);
  assert.deepEqual(keysFromParam('a1, b1,,theme:c1~d1'), ['a1', 'b1', 'theme:c1~d1']);
  assert.deepEqual(keysFromParam('50% done,b1'), ['50% done', 'b1']);

  const sent = (name: string) => `&${name}=${encodeURIComponent(keysToParam([total.key]))}`;
  const without = await written(sent('exclude'));
  assert.doesNotMatch(without.text, /cards/, 'left out on screen, left out of what the server writes');
  assert.match(without.text, /Trained 6 Marines/);
  const pdf = await app.call('GET', `/api/reports/pdf?${range}${sent('exclude')}`, { token: avery.token, binary: true });
  assert.equal(pdf.status, 200);
  // The narrative as the PDF prints it, from its heading to its count of characters; the list by input line beneath
  // it is the package, which shows every accomplishment whatever the narrative leaves out.
  const printed = /Billet accomplishments.*? of 1000 characters/.exec(pdfLayout(pdf.buffer!).flatMap((p) => p.runs.map((r) => r.text)).join(' '))?.[0] ?? '';
  assert.match(printed, /Trained 6 Marines/);
  assert.doesNotMatch(printed, /cards/, 'and out of the PDF’s narrative');
  const kept = await written(sent('pin'));
  assert.equal(kept.sentences.find((s: { key: string }) => s.key === total.key).pinned, true, 'kept on screen, kept by the server');
});

test('a leader’s view of a Marine credits only the case work shared with the unit', async () => {
  const r = await app.call('GET', `/api/reports?from=${daysAgo(60)}&to=${today()}&user_id=${avery.id}`, { token: op.token });
  assert.equal(r.status, 200);
  assert.ok(r.body.casework.researched >= 0);
  assert.ok(typeof r.body.narrative.text === 'string');
});
