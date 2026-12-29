import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeNarrative } from '../../shared/narrative.ts';
import { narrativeConfig } from '../../shared/evaluation.ts';
import { ALIKE, NO_ROOM, TOO_LITTLE } from '../../shared/writer/compose.ts';
import { leaveOut } from '../../src/lib/groupings.ts';
import { seededRecord } from './rankingExamples.ts';
import { startApp } from './helpers.ts';

// Sources: every entry of the period is listed once, with where it went: in a sentence, counted in its area's summary,
// left for want of room or for saying too little, left out by the Marine, or held by a rule. Every record is invented.
const M = 'MOS / Mission Accomplishment';
const L = 'Leadership';
const C = 'Individual Character';
const ENTRIES = [
  { id: 'a', title: 'Reconciled 30 ULOs', eval_area: M, quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-20' },
  { id: 'b', title: 'Briefed 14 Marines on the travel policy', eval_area: L, quantity: 14, unit_label: 'Marines', result: 'cut voucher rejects 40 percent', date: '2026-11-21' },
  { id: 'c', title: 'Validated 12 MIPRs', eval_area: M, quantity: 12, unit_label: 'MIPRs', result: 'zero returned for correction', date: '2026-11-09' },
  { id: 'd', title: 'Corrected 9 rejects', eval_area: M, quantity: 9, unit_label: 'rejects', system: 'SABRS', result: null, date: '2026-11-10' },
  { id: 'p1', title: 'Processed 40 vouchers', eval_area: M, quantity: 40, unit_label: 'vouchers', system: 'DTS', result: 'cut the backlog to zero', date: '2026-11-02' },
  { id: 'p2', title: 'Processed 25 vouchers', eval_area: M, quantity: 25, unit_label: 'vouchers', system: 'DTS', result: 'cut the backlog to zero', date: '2026-11-05' },
  { id: 't', title: 'Completed annual Cyber Awareness training', eval_area: C, date: '2026-11-01' },
  { id: 'h', title: 'Helped with the close out', eval_area: M, date: '2026-11-03' },
  { id: 'x', title: 'Filed 6 travel claims', eval_area: M, quantity: 6, unit_label: 'travel claims', date: '2026-11-04' },
  { id: 'y', title: 'Filed 6 travel claims', eval_area: M, quantity: 6, unit_label: 'travel claims', date: '2026-11-04' },
];
const TOTAL = `group:${M}:process:voucher`;
type Options = { exclude?: string[]; pin?: string[]; themes?: string[]; limit?: number; seed?: number; track?: 'jepes' | 'fitrep' };
const write = (entries: unknown[], o: Options = {}) => composeNarrative(entries as never, { limit: 1000, spellOut: false, ...o });
type Written = ReturnType<typeof write>;
const went = (w: Written) => Object.fromEntries(w.entries.map((e) => [e.key, e]));
const statuses = (w: Written) => Object.fromEntries(w.entries.map((e) => [e.key, e.status]));

test('every entry is listed once, in the order given, with the sentence that speaks for it or the reason it has none', () => {
  const w = write(ENTRIES);
  assert.deepEqual(w.entries.map((e) => e.key), ENTRIES.map((e) => e.id));
  const e = went(w);
  // On its own, and in a total of two: each names its sentence and how many entries that sentence speaks for.
  assert.deepEqual({ status: e.a.status, sentence: e.a.sentence, kind: e.a.kind, of: e.a.of }, { status: 'written', sentence: 'a', kind: 'entry', of: 1 });
  for (const key of ['p1', 'p2']) assert.deepEqual({ status: e[key].status, sentence: e[key].sentence, kind: e[key].kind, of: e[key].of }, { status: 'written', sentence: TOTAL, kind: 'group', of: 2 });
  // The entry as the writer reads it, its day, and its id to link to.
  assert.deepEqual({ text: e.a.text, date: e.a.date, id: e.a.id, area: e.a.area }, { text: 'Reconciled 30 ULOs', date: '2026-11-20', id: 'a', area: M });
  // A rule's hold comes with the rule; a copy of the same work with the entry it copies.
  assert.deepEqual({ status: e.t.status, reason: e.t.reason, basis: e.t.basis }, { status: 'held', reason: 'Required annual training is not a billet accomplishment (MCO 1616.1, Appendix E).', basis: 'order' });
  assert.equal(e.y.status, 'held');
  assert.match(e.y.reason!, /^Looks logged twice: the same work and numbers as “Filed 6 travel claims”/);
  assert.equal(e.x.status, 'written');
  // With room to spare, what is left is what says too little to stand as a sentence.
  assert.deepEqual({ status: e.h.status, reason: e.h.reason }, { status: 'left', reason: TOO_LITTLE });
  // What the text does not say is what the header counts as left out.
  assert.equal(w.entries.filter((x) => x.status === 'left' || x.status === 'summed').length, w.omitted);
});

test('short of room, what did not fit says so, and what the area’s summary counts names the summary', () => {
  const tight = write(ENTRIES, { limit: 230 });
  assert.deepEqual(statuses(tight), { a: 'left', b: 'written', c: 'written', d: 'written', p1: 'written', p2: 'written', t: 'held', h: 'left', x: 'left', y: 'held' });
  assert.equal(went(tight).a.reason, NO_ROOM);
  assert.equal(went(tight).h.reason, TOO_LITTLE);
  // What was left carries the score of the sentence that waits: one that had no room scores as a sentence, one that says too little does not.
  for (const key of ['a', 'h', 'x']) assert.equal(went(tight)[key].score, tight.left.find((s) => s.key === went(tight)[key].sentence)!.score);
  assert.ok(went(tight).a.score! >= 1 && went(tight).h.score! < 1);
  assert.ok(tight.entries.every((e) => (e.status === 'left') === (e.score !== undefined)));
  // Three long entries, two of which fit only as one line of counts.
  const long = [
    ENTRIES[0], ENTRIES[2],
    { id: 'd', title: 'Corrected 9 rejects for the Fiscal section during the October close', eval_area: M, quantity: 9, unit_label: 'rejects', system: 'SABRS', date: '2026-11-10' },
    { id: 'x', title: 'Filed 6 travel claims for the detachment returning from the field exercise', eval_area: M, quantity: 6, unit_label: 'travel claims', date: '2026-11-04' },
    { id: 'z', title: 'Routed 14 award packages through the battalion adjutant for signature', eval_area: M, quantity: 14, unit_label: 'award packages', date: '2026-11-06' },
  ];
  const w = write(long, { limit: 270 });
  assert.ok(w.text.endsWith('Routed 14 award packages and filed 6 travel claims.'), w.text);
  for (const key of ['x', 'z']) assert.deepEqual({ status: went(w)[key].status, sentence: went(w)[key].sentence, kind: went(w)[key].kind }, { status: 'summed', sentence: `summary:${M}`, kind: 'summary' });
  assert.equal(w.omitted, 2);
  // Leave one of the two out and there is nothing to sum: the other is left for want of room.
  assert.deepEqual(statuses(write(long, { limit: 270, exclude: ['x'] })), { a: 'written', c: 'written', d: 'written', x: 'excluded', z: 'left' });
});

test('what the Marine left out is listed with the key that puts it back: its own, its total’s, or its group’s', () => {
  const own = write(ENTRIES, { exclude: ['c'] });
  assert.deepEqual({ status: went(own).c.status, via: went(own).c.via }, { status: 'excluded', via: 'c' });
  // A total left out takes its entries with it, and each says so.
  const total = write(ENTRIES, { exclude: [TOTAL] });
  for (const key of ['p1', 'p2']) assert.deepEqual({ status: went(total)[key].status, via: went(total)[key].via }, { status: 'excluded', via: TOTAL });
  // One entry of a total left out: the other is written on its own.
  const one = write(ENTRIES, { exclude: ['p1'] });
  assert.deepEqual({ p1: went(one).p1.status, p2: went(one).p2.status, kind: went(one).p2.kind }, { p1: 'excluded', p2: 'written', kind: 'entry' });
  // A group left out, the same; in the text its entries name the group.
  const grouped = write(ENTRIES, { themes: ['d~x'] });
  for (const key of ['d', 'x']) assert.deepEqual({ status: went(grouped)[key].status, sentence: went(grouped)[key].sentence, kind: went(grouped)[key].kind, of: went(grouped)[key].of }, { status: 'written', sentence: 'theme:d', kind: 'theme', of: 2 });
  const gone = write(ENTRIES, { themes: ['d~x'], exclude: ['theme:d'] });
  for (const key of ['d', 'x']) assert.deepEqual({ status: went(gone)[key].status, via: went(gone)[key].via }, { status: 'excluded', via: 'theme:d' });
  // Taking the named key out of what is left out puts every such entry back where it was.
  const leftOut: { was: typeof own; themes?: string[]; exclude: string[] }[] = [
    { was: own, exclude: ['c'] },
    { was: total, exclude: [TOTAL] },
    { was: gone, themes: ['d~x'], exclude: ['theme:d'] },
  ];
  for (const { was, themes, exclude } of leftOut) {
    const via = was.entries.find((e) => e.status === 'excluded')!.via!;
    const back = write(ENTRIES, { ...(themes ? { themes } : {}), exclude: exclude.filter((k) => k !== via) });
    assert.ok(back.entries.every((e) => e.status !== 'excluded'));
  }
});

test('keeping an entry the writer left, or one a rule holds, puts it in the text', () => {
  const tight = write(ENTRIES, { limit: 230 });
  assert.equal(went(tight).a.status, 'left');
  assert.equal(went(write(ENTRIES, { limit: 230, pin: ['a'] })).a.status, 'written');
  // Says too little, kept all the same; held by a rule, kept on the Marine's word; a copy, kept as separate work.
  assert.equal(went(write(ENTRIES, { pin: ['h'] })).h.status, 'written');
  assert.equal(went(write(ENTRIES, { pin: ['t'] })).t.status, 'written');
  const both = went(write(ENTRIES, { pin: ['y'] }));
  assert.deepEqual([both.x.status, both.y.status, both.x.kind, both.x.of], ['written', 'written', 'group', 2]);
});

test('an entry routed to another block of the MRO worksheet says which', () => {
  const cfg = narrativeConfig('fitrep');
  const w = composeNarrative([
    { id: 'p', title: 'Completed Sergeants Course', eval_area: 'Intellect and Wisdom', category: 'pme', result: 'graduated with a 92 average', date: '2026-11-20' },
    { id: 'r', title: 'Reconciled 30 ULOs', eval_area: 'Mission Accomplishment', quantity: 30, unit_label: 'ULOs', result: 'cleared the aged backlog', date: '2026-11-09' },
  ] as never, { ...cfg, spellOut: false });
  const p = went(w).p;
  assert.deepEqual({ status: p.status, route: p.route, reason: p.reason }, { status: 'held', route: 'pme', reason: 'PME and self-education have a block of their own on the MRO worksheet, so it is listed there.' });
  assert.equal(went(w).r.status, 'written');
});

test('leaving one entry out of a group hands its statement’s name to another entry of the same total', () => {
  // The group is the correction and the total of vouchers, which p1 names.
  const kept = { themes: ['d~p1'], pin: ['theme:d'], exclude: [] as string[] };
  const w = write(ENTRIES, kept);
  assert.deepEqual([went(w).p1.kind, went(w).p2.kind, went(w).d.kind], ['theme', 'theme', 'theme']);
  // Leave p1 out: p2 names the statement now, the group stands, and Always keep stays on it.
  const out = leaveOut(kept, 'p1', w.themes);
  assert.deepEqual(out, { themes: ['d~p2'], pin: ['theme:d'], exclude: ['p1'] });
  const after = write(ENTRIES, out);
  assert.deepEqual([went(after).p1.status, went(after).p2.kind, went(after).d.kind], ['excluded', 'theme', 'theme']);
  // Leave out the entry that names the group itself: the group is named for the next, and Always keep follows.
  const first = { themes: ['p1~d'], pin: ['theme:p1'], exclude: [] as string[] };
  assert.deepEqual(leaveOut(first, 'p1', write(ENTRIES, first).themes), { themes: ['p2~d'], pin: ['theme:p2'], exclude: ['p1'] });
  // An entry that is a statement on its own just goes: the writer passes over its name, and one statement is no group.
  const alone = leaveOut(kept, 'd', w.themes);
  assert.deepEqual(alone, { themes: ['d~p1'], pin: ['theme:d'], exclude: ['d'] });
  assert.equal(write(ENTRIES, alone).themes.filter((t) => t.accepted).length, 0);
  // An entry in no group: left out, and no longer kept.
  assert.deepEqual(leaveOut({ themes: [], pin: ['a', 'b'], exclude: ['c'] }, 'a', []), { themes: [], pin: ['b'], exclude: ['c', 'a'] });
});

test('across seeded records every entry has one answer, and the answers agree with the text', () => {
  let rows = 0;
  for (let seed = 1; seed <= 30; seed += 1) {
    for (const n of [6, 18, 40]) {
      for (const track of ['jepes', 'fitrep'] as const) {
        for (const limit of [300, 1000, 4000]) {
          const record = seededRecord(n, seed);
          const w = write(record, { limit, track, seed });
          assert.equal(w.entries.length, record.length);
          assert.equal(new Set(w.entries.map((e) => e.key)).size, record.length);
          const said = new Set(w.sentences.filter((s) => s.kind !== 'summary').flatMap((s) => s.covers));
          for (const e of w.entries) {
            assert.equal(e.status === 'written', said.has(e.key), `${e.key} ${e.status}`);
            if (e.status === 'written') assert.ok(w.sentences.some((s) => s.key === e.sentence && s.covers.includes(e.key) && s.covers.length === e.of));
            if (e.status === 'left') assert.ok([NO_ROOM, TOO_LITTLE, ALIKE].includes(e.reason!));
          }
          assert.equal(w.entries.filter((e) => e.status === 'left' || e.status === 'summed').length, w.omitted);
          rows += w.entries.length;
        }
      }
    }
  }
  assert.ok(rows > 10_000, String(rows));
});

test('the report carries the list, each entry with its id', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const ids: Record<string, string> = {};
    for (const e of ENTRIES.slice(0, 7)) {
      const { id, date, ...body } = e;
      const made = await app.call('POST', '/api/records/activities', { token: op.token, body: { ...body, date: day(29 - Number(date.slice(8))) } });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      ids[id] = made.body.id;
    }
    const range = `from=${day(30)}&to=${day(0)}&spell=0`;
    type Row = { key: string; id: string | null; status: string; via?: string; reason?: string };
    const read = async (query = '') => {
      const res = await app.call('GET', `/api/reports?${range}${query}`, { token: op.token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.narrative.entries as Row[];
    };
    const listed = await read();
    assert.deepEqual(listed.map((e) => e.id).sort(), Object.values(ids).sort());
    assert.deepEqual(Object.fromEntries(listed.map((e) => [Object.keys(ids).find((k) => ids[k] === e.id), e.status])), { a: 'written', b: 'written', c: 'written', d: 'written', p1: 'written', p2: 'written', t: 'held' });
    const without = await read(`&exclude=${ids.c}`);
    assert.deepEqual(without.find((e) => e.id === ids.c), { ...without.find((e) => e.id === ids.c), status: 'excluded', via: ids.c });
  } finally { await app.close(); }
});

test('a sentence left out because the text already says nearly the same is told so, not that it did not fit', () => {
  const brief = (id: string, who: string, date: string) => ({ id, title: `Briefed the ${who} on Q1 obligations`, result: '98% obligated', eval_area: M, date });
  const pair = [brief('co', 'CO', '2026-11-08'), brief('xo', 'XO', '2026-11-15')];
  const w = write(pair);
  assert.ok(w.text.length < 500, 'there is room for both');
  const left = w.entries.filter((e) => e.status === 'left');
  assert.deepEqual(left.map((e) => e.reason), [ALIKE]);
  assert.ok(!w.review.findings.some((f) => f.id === 'left'), 'nor does the review say it did not fit');
  // Keeping both is the Marine's word that they are two pieces of work, and both are written.
  assert.deepEqual(write(pair, { pin: ['co', 'xo'] }).entries.map((e) => e.status), ['written', 'written']);
});

test('an entry that did not fit is not called a repeat of the area’s summary, which is chosen after it', () => {
  const w = write([
    { id: 'binder', title: 'Rebuilt the turnover binder for the comptroller', result: 'cut check-in from 5 days to 1', eval_area: M, date: '2026-11-20' },
    { id: 'ulos', title: 'Reconciled 30 ULOs', quantity: 30, unit_label: 'ULOs', result: 'every balance matched to its source document before the quarterly certification was signed and sent to the comptroller of the command for review', eval_area: M, date: '2026-11-09' },
    { id: 'rejects', title: 'Corrected 9 rejects', quantity: 9, unit_label: 'rejects', result: 'every one posted on the first attempt after the vendor file was rebuilt from the contract by the section and checked against the receipts of the quarter', eval_area: M, date: '2026-11-10' },
    { id: 'plain', title: 'Reconciled ULOs and corrected rejects Headquarters-wide', eval_area: M, date: '2026-11-03' },
  ], { limit: 140 });
  assert.match(w.text, /Reconciled 30 ULOs and corrected 9 rejects\.$/);
  assert.deepEqual(statuses(w), { binder: 'written', ulos: 'summed', rejects: 'summed', plain: 'left' });
  assert.equal(went(w).plain.reason, NO_ROOM);
  assert.equal(w.left.find((s) => s.key === 'plain')?.alike, undefined);
});
