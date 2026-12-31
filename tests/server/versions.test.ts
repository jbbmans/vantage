import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeNarrative } from '../../shared/narrative.ts';
import { figuresIn, ledgerOf } from '../../shared/writer/ledger.ts';
import { reworded, wordingOf } from '../../shared/writer/versions.ts';
import { seededRecord } from './rankingExamples.ts';
import { pdfLayout, startApp } from './helpers.ts';

// Versions: one statement written more than one way, the same work and figures in each, and the one the Marine chooses
// kept in the text in those words. Every record is invented.
const M = 'MOS / Mission Accomplishment';
const L = 'Leadership';
const ENTRIES = [
  { id: 'a', title: 'Reconciled 30 ULOs', eval_area: M, quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-20' },
  { id: 'b', title: 'Briefed 14 Marines on the travel policy', eval_area: L, quantity: 14, unit_label: 'Marines', result: 'cut voucher rejects 40 percent', date: '2026-11-21' },
  { id: 'c', title: 'Validated 12 MIPRs', eval_area: M, quantity: 12, unit_label: 'MIPRs', result: 'zero returned for correction', date: '2026-11-09' },
  { id: 'd', title: 'Corrected 9 rejects', eval_area: M, quantity: 9, unit_label: 'rejects', system: 'SABRS', result: null, date: '2026-11-10' },
  { id: 'p1', title: 'Processed 40 vouchers', eval_area: M, quantity: 40, unit_label: 'vouchers', system: 'DTS', result: 'cut the backlog to zero', date: '2026-11-02' },
  { id: 'p2', title: 'Processed 25 vouchers', eval_area: M, quantity: 25, unit_label: 'vouchers', system: 'DTS', result: 'cut the backlog to zero', date: '2026-11-05' },
];
const A = {
  full: 'Reconciled 30 ULOs totaling $41,806 in SABRS, clearing the aged backlog.',
  compact: 'Reconciled 30 ULOs totaling $41.8K, clearing the aged backlog.',
  outcome: 'Cleared the aged backlog by reconciling 30 ULOs totaling $41,806 in SABRS.',
  'outcome-compact': 'Cleared the aged backlog by reconciling 30 ULOs totaling $41.8K.',
};
const TOTAL = `group:${M}:process:voucher`;
type Options = { wording?: string[]; themes?: string[]; exclude?: string[]; pin?: string[]; limit?: number; track?: 'jepes' | 'fitrep'; density?: 'auto' | 'full' | 'compact'; seed?: number };
// Acronyms as typed, so a version's words here are its words in the text.
const write = (entries: unknown[], o: Options = {}) => composeNarrative(entries as never, { limit: 1500, spellOut: false, ...o });
type Written = ReturnType<typeof write>;
const said = (w: Written, key: string) => w.sentences.find((s) => s.key === key);
const versionsOf = (w: Written, key: string) => Object.fromEntries((said(w, key)?.versions || []).map((v) => [v.id, v.text]));
const clean = (w: Written) => assert.deepEqual(ledgerOf(w.text, w.facts, [...w.sentences, ...w.left]).unsupported.map((l) => l.text), [], w.text);
const one = (title: string, more: Record<string, unknown> = {}, o: Options = {}) => write([{ id: 'x', title, eval_area: M, date: '2026-11-20', ...more }], o);

test('a statement whose outcome is one thing the Marine did has four versions: full or compact, what was done first or what came of it', () => {
  const w = write(ENTRIES);
  assert.deepEqual(versionsOf(w, 'a'), A);
  assert.deepEqual(said(w, 'a')!.versions!.map((v) => [v.label, v.current]), [['Full', true], ['Compact', false], ['Outcome first', false], ['Outcome first, compact', false]]);
  assert.equal(said(w, 'a')!.worded, undefined);
  // A total every entry of which gives the one outcome can lead with it too.
  assert.deepEqual(versionsOf(w, TOTAL), {
    full: 'Processed 65 vouchers in DTS, cutting the backlog to zero.',
    compact: 'Processed 65 vouchers, cutting the backlog to zero.',
    outcome: 'Cut the backlog to zero by processing 65 vouchers in DTS.',
    'outcome-compact': 'Cut the backlog to zero by processing 65 vouchers.',
  });
  // Work with no outcome has none to lead with: full or compact.
  assert.deepEqual(versionsOf(w, 'd'), { full: 'Corrected 9 rejects in SABRS.', compact: 'Corrected 9 rejects.' });
  // An outcome that is a clause of its own, with nothing to shorten: one version, and no list.
  assert.equal(said(w, 'c')!.text, 'Validated 12 MIPRs; zero returned for correction.');
  assert.equal(said(w, 'c')!.versions, undefined);
  // What is left out carries no list: a version is chosen for a statement in the text.
  assert.ok(write(ENTRIES, { limit: 120 }).left.every((s) => s.versions === undefined));
});

test('each version is listed as it would read in its place: an acronym is spelled out where the text first uses it', () => {
  const spelled = (wording: string[] = []) => composeNarrative(ENTRIES as never, { limit: 1500, spellOut: true, wording });
  const SABRS = 'the Standard Accounting, Budgeting and Reporting System (SABRS)';
  const w = spelled();
  // The version written reads in the list as it reads in the text.
  for (const s of w.sentences) for (const v of s.versions || []) if (v.current) assert.equal(v.text, s.text);
  assert.ok(w.sentences.filter((s) => s.versions).length >= 4);
  // The reconciliation comes before the correction, so SABRS is spelled out there, in each version that names it.
  const keys = w.sentences.map((s) => s.key);
  assert.ok(keys.indexOf('a') < keys.indexOf('d'), keys.join());
  assert.deepEqual(versionsOf(w, 'a'), {
    full: `Reconciled 30 unliquidated obligations (ULOs) totaling $41,806 in ${SABRS}, clearing the aged backlog.`,
    compact: 'Reconciled 30 unliquidated obligations (ULOs) totaling $41.8K, clearing the aged backlog.',
    outcome: `Cleared the aged backlog by reconciling 30 unliquidated obligations (ULOs) totaling $41,806 in ${SABRS}.`,
    'outcome-compact': 'Cleared the aged backlog by reconciling 30 unliquidated obligations (ULOs) totaling $41.8K.',
  });
  assert.deepEqual(versionsOf(w, 'd'), { full: 'Corrected 9 rejects in SABRS.', compact: 'Corrected 9 rejects.' });
  // Choose the compact reconciliation, which does not name the system: the correction is now its first use, in the
  // text and in the list alike.
  const chosen = spelled(['a~compact']);
  assert.equal(said(chosen, 'd')!.text, `Corrected 9 rejects in ${SABRS}.`);
  assert.deepEqual(versionsOf(chosen, 'd'), { full: `Corrected 9 rejects in ${SABRS}.`, compact: 'Corrected 9 rejects.' });
  // A length shown beside a version is the length of these words.
  assert.equal(versionsOf(chosen, 'a').compact.length, said(chosen, 'a')!.text.length);
});

test('the outcome leads only where it is the one thing done and the work is how: every other statement keeps its usual form', () => {
  const leads = (w: Written) => versionsOf(w, 'x').outcome;
  // It leads: a figure with a comma in it, two verbs on one object, a two-word verb, verbs with a past of their own, and
  // one the lexicon does not list.
  const yes: Array<[string, Record<string, unknown>, string]> = [
    ['Closed out 14 cases in DTS', { result: 'returned $9,400 to the command' }, 'Returned $9,400 to the command by closing out 14 cases in DTS.'],
    ['Wrote the desktop procedure for MIPR acceptance', { result: 'found and fixed 3 gaps in the checklist' }, 'Found and fixed 3 gaps in the checklist by writing the desktop procedure for MIPR acceptance.'],
    ['Cut 14 sets of orders', { result: 'moved the detachment 2 days early' }, 'Moved the detachment 2 days early by cutting 14 sets of orders.'],
    ['Supplied 12 units with fuel cards', { result: 'kept every convoy on schedule' }, 'Kept every convoy on schedule by supplying 12 units with fuel cards.'],
    ['Reconciled', { dollar_amount: 441300, dollar_type: 'reconciled', result: 'closed the quarter 2 days early' }, 'Closed the quarter 2 days early by reconciling $441,300.'],
  ];
  for (const [title, more, text] of yes) assert.equal(leads(one(title, more)), text, title);
  // It does not: each for the reason named.
  const no: Array<[string, string, Record<string, unknown>]> = [
    ['the outcome is a measure, not something done', 'Processed 40 vouchers in DTS', { result: '100% paid within 5 days' }],
    ['the outcome is a grade', 'Completed the Financial Management course', { result: 'graduated with a 92 average' }],
    ['the outcome has a subject of its own', 'Corrected 9 rejects in SABRS', { result: 'the battalion passed the inspection' }],
    ['the outcome says how already', 'Built a tracker for open travel claims', { result: 'cut the weekly review from 3 hours to 1 hour by automating the pull' }],
    ['the work says how already', 'Reconciled 30 ULOs by hand', { result: 'cleared the queue' }],
    ['the outcome is two things done', 'Audited 20 OMPFs', { result: 'identified 4 errors and replaced the pages' }],
    ['the outcome has a break in it', 'Briefed 14 Marines on the travel policy', { result: 'cut voucher rejects 40 percent, a first for the section' }],
    ['the outcome points back at the work', 'Researched 12 UMTs', { result: 'cleared all of them' }],
    ['the work opens with two verbs', 'Led and trained 6 Marines on DTS', { result: 'cut voucher rejects 40 percent' }],
    ['the work has a second verb later', 'Researched 12 UMTs and briefed the comptroller', { result: 'closed the quarter clean' }],
    ['the work ends on its dollars, which would read as the outcome’s', 'Reviewed 6 MIPRs', { dollar_amount: 18250, dollar_type: 'saved', result: 'cut processing time 20 percent' }],
    ['the outcome was typed as an "-ing" phrase', 'Briefed the comptroller on the backlog', { result: 'saving the command 40 hours' }],
    ['the work does not open with what was done', 'Responsible for the unit travel program', { result: 'cut late vouchers 40 percent' }],
  ];
  for (const [why, title, more] of no) {
    const w = one(title, more);
    assert.equal(leads(w), undefined, `${why}: ${said(w, 'x')?.text}`);
    assert.equal(versionsOf(w, 'x')['outcome-compact'], undefined, why);
  }
  // What the work supported follows it in the JEPES form; the FITREP form says it as an "-ing" phrase, so there the outcome does not lead.
  const close = { quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', result: 'cleared the aged backlog' };
  assert.equal(leads(one('FY26 year-end close', close)), 'Cleared the aged backlog by reconciling 30 ULOs totaling $41,806, in support of the FY26 year-end close.');
  assert.equal(leads(one('FY26 year-end close', close, { track: 'fitrep' })), undefined);
  // A total leads with an outcome only when every entry gives it; one that some give is said with those entries.
  const some = write([...ENTRIES, { id: 'p3', title: 'Processed 10 vouchers', eval_area: M, quantity: 10, unit_label: 'vouchers', system: 'DTS', result: null, date: '2026-11-06' }]);
  assert.match(said(some, TOTAL)!.text, /^Processed 75 vouchers in DTS, including /);
  assert.deepEqual(Object.keys(versionsOf(some, TOTAL)), ['full', 'compact']);
});

test('a group of different work is written full or compact, and no other way', () => {
  const entries = [
    { id: 'r', title: 'Researched 12 ULOs', eval_area: M, quantity: 12, unit_label: 'ULOs', system: 'DAI', result: null, date: '2026-11-03' },
    { id: 's', title: 'Corrected 9 ULOs', eval_area: M, quantity: 9, unit_label: 'ULOs', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-10' },
  ];
  const w = write(entries, { themes: ['r~s'] });
  assert.deepEqual(versionsOf(w, 'theme:r'), {
    full: 'Researched 12 ULOs in DAI and corrected 9 in SABRS, clearing the aged backlog.',
    compact: 'Researched 12 ULOs and corrected 9, clearing the aged backlog.',
  });
  const chosen = write(entries, { themes: ['r~s'], wording: ['theme:r~compact'] });
  assert.equal(said(chosen, 'theme:r')!.text, 'Researched 12 ULOs and corrected 9, clearing the aged backlog.');
  assert.equal(said(chosen, 'theme:r')!.worded, true);
});

test('the version chosen is the one written, word for word, and the statement stays in the text while the rest changes around it', () => {
  const w = write(ENTRIES, { wording: ['a~outcome', `${TOTAL}~outcome-compact`] });
  const a = said(w, 'a')!;
  assert.equal(a.text, A.outcome);
  assert.equal(a.worded, true);
  assert.equal(a.compact, false);
  assert.deepEqual(a.versions!.filter((v) => v.current).map((v) => v.id), ['outcome']);
  assert.equal(said(w, TOTAL)!.text, 'Cut the backlog to zero by processing 65 vouchers.');
  // The others are written as they were.
  const plain = write(ENTRIES);
  for (const key of ['b', 'c', 'd']) assert.equal(said(w, key)!.text, said(plain, key)!.text);
  for (const key of ['b', 'c', 'd']) assert.equal(said(w, key)!.worded, undefined);
  clean(w);
  // It opens with the outcome's verb now, which is what the review and the order of sentences read.
  assert.equal(said(plain, 'a')!.verb, 'reconcile');
  assert.equal(a.verb, 'clear');
  // Short of room it is the last to go, in the words chosen: the writer shortens or leaves out the rest.
  const room = write(ENTRIES, { limit: 150 });
  assert.equal(said(room, 'a'), undefined, room.text);
  const tight = write(ENTRIES, { limit: 150, wording: ['a~full'] });
  assert.equal(said(tight, 'a')!.text, A.full);
  assert.ok(tight.fits, tight.text);
  // "Always keep" is still its own: a chosen version is marked as chosen, not as pinned.
  assert.equal(said(tight, 'a')!.pinned, false);
  assert.equal(said(write(ENTRIES, { wording: ['a~full'], pin: ['a'] }), 'a')!.pinned, true);
  // The text-wide density does not change it, and another wording seed changes only what it changes everywhere.
  assert.equal(said(write(ENTRIES, { density: 'compact', wording: ['a~outcome'] }), 'a')!.text, A.outcome);
  assert.equal(said(write(ENTRIES, { density: 'full', wording: ['a~compact'] }), 'a')!.text, A.compact);
  assert.equal(said(write(ENTRIES, { seed: 1, wording: ['a~outcome'] }), 'a')!.text, 'Cleared the aged backlog by reconciling 30 ULOs worth $41,806 in SABRS.');
  // Left out is left out, whatever was chosen for it.
  assert.equal(said(write(ENTRIES, { exclude: ['a'], wording: ['a~outcome'] }), 'a'), undefined);
});

test('a choice the statement does not have is passed over, and the writer writes it as it would', () => {
  const plain = write(ENTRIES);
  // A version it has not got, a version that is none, a statement that is not there, and a statement with one version.
  for (const wording of [['d~outcome'], ['a~shortest'], ['zzz~full'], ['c~full'], ['~full'], ['a']]) {
    const w = write(ENTRIES, { wording });
    assert.equal(w.text, plain.text, wording.join());
    assert.ok(w.sentences.every((s) => !s.worded), wording.join());
  }
  // The later of two choices for one statement stands.
  assert.equal(said(write(ENTRIES, { wording: ['a~compact', 'a~outcome'] }), 'a')!.text, A.outcome);
  // The record changes under a choice: the outcome goes, the version goes with it, and the statement is the writer's again.
  const without = ENTRIES.map((e) => (e.id === 'a' ? { ...e, result: null } : e));
  const w = write(without, { wording: ['a~outcome'] });
  assert.equal(said(w, 'a')!.text, 'Reconciled 30 ULOs totaling $41,806 in SABRS.');
  assert.equal(said(w, 'a')!.worded, undefined);
});

test('three statements that open with the same verb are a finding; leading one with its outcome answers it', () => {
  const same = [
    { id: 'u', title: 'Reconciled 30 ULOs', eval_area: M, quantity: 30, unit_label: 'ULOs', result: 'cleared the aged backlog', date: '2026-11-20' },
    { id: 'v', title: 'Reconciled 12 MIPRs', eval_area: M, quantity: 12, unit_label: 'MIPRs', result: 'closed the quarter clean', date: '2026-11-12' },
    { id: 'y', title: 'Reconciled 9 UMTs', eval_area: M, quantity: 9, unit_label: 'UMTs', result: 'recovered $2,100 for the command', date: '2026-11-04' },
  ];
  const repeat = (w: Written) => w.review.findings.filter((f) => f.id.startsWith('repeat:')).map((f) => f.id);
  assert.deepEqual(repeat(write(same)), ['repeat:reconcile']);
  const led = write(same, { wording: ['y~outcome'] });
  assert.equal(said(led, 'y')!.text, 'Recovered $2,100 for the command by reconciling 9 UMTs.');
  assert.deepEqual(repeat(led), []);
});

test('across seeded records every version, chosen, is written word for word, says the figures its usual form says, and states none the ledger cannot trace', () => {
  const counts: Record<string, number> = { compact: 0, outcome: 0, 'outcome-compact': 0 };
  const figures = (text: string) => figuresIn(text).map((f) => `${f.kind}:${f.value}`).sort();
  for (let seed = 1; seed <= 30; seed += 1) {
    for (const n of [6, 18, 40]) {
      for (const track of ['jepes', 'fitrep'] as const) {
        const options = { limit: 6000, track, seed };
        const plain = write(seededRecord(n, seed), options);
        for (const s of plain.sentences) {
          const v = Object.fromEntries((s.versions || []).map((x) => [x.id, x.text]));
          // The outcome first moves words; it adds and drops none, so the figures are the usual form's.
          if (v.outcome) assert.deepEqual(figures(v.outcome), figures(v.full), v.outcome);
          if (v['outcome-compact'] && v.compact) assert.deepEqual(figures(v['outcome-compact']), figures(v.compact), v['outcome-compact']);
        }
        // Every statement that has the version, all at once.
        for (const id of ['compact', 'outcome', 'outcome-compact'] as const) {
          const having = plain.sentences.filter((s) => s.versions?.some((v) => v.id === id));
          if (!having.length) continue;
          const w = write(seededRecord(n, seed), { ...options, wording: having.map((s) => `${s.key}~${id}`) });
          for (const s of having) {
            const now = said(w, s.key);
            assert.ok(now?.worded, `${s.key} is not kept: ${w.text}`);
            assert.equal(now.text, s.versions!.find((v) => v.id === id)!.text);
            counts[id] += 1;
          }
          const covered = w.sentences.filter((x) => x.kind !== 'summary').flatMap((x) => x.covers);
          assert.equal(new Set(covered).size, covered.length, `an entry has two sentences: ${w.text}`);
          clean(w);
        }
      }
    }
  }
  assert.ok(counts.compact > 300 && counts.outcome > 300 && counts['outcome-compact'] > 20, JSON.stringify(counts));
});

test('the compact version cuts no figure from an outcome: its figures are the full version’s, rounding aside', () => {
  // Each figure of one text is in the other, a short figure ("$41.8K") standing for the one it rounds.
  const sameFigures = (compact: string, full: string) => {
    const c = figuresIn(compact);
    const f = figuresIn(full);
    const held = (x: (typeof c)[number], by: typeof c) => by.some((y) => y.kind === x.kind && Math.abs(y.value - x.value) <= y.slack + x.slack + 1e-9);
    assert.deepEqual(f.filter((x) => !held(x, c)).map((x) => x.text), [], `figures cut from: ${compact}`);
    assert.deepEqual(c.filter((x) => !held(x, f)).map((x) => x.text), [], `figures added to: ${compact}`);
    assert.equal(c.length, f.length, compact);
  };
  const long = [
    { ...ENTRIES[0], result: 'cleared the aged backlog before the quarter closed, returning $48,250 to the G-8 for the range upgrade' },
    { ...ENTRIES[1], result: 'cut late vouchers from 22 to 3 in the first month, saving the section about 40 hours a week' },
    // What follows the break holds no figure: the compact version still ends there.
    { ...ENTRIES[2], result: 'closed every open item the inspection had named, with the comptroller signing the same day' },
  ];
  const w = write(long);
  const of = (id: string) => Object.fromEntries((said(w, id)!.versions || []).map((v) => [v.id, v.text]));
  assert.equal(of('a').compact, 'Reconciled 30 ULOs totaling $41.8K; cleared the aged backlog before the quarter closed, returning $48,250 to the G-8 for the range upgrade.');
  // With nothing else to leave out, compact reads as full does and the statement has one version.
  assert.equal(said(w, 'b')!.text, 'Briefed 14 Marines on the travel policy; cut late vouchers from 22 to 3 in the first month, saving the section about 40 hours a week.');
  assert.equal(said(w, 'b')!.versions, undefined);
  assert.equal(said(write(long, { density: 'compact' }), 'b')!.text, said(w, 'b')!.text);
  assert.equal(of('c').compact, 'Validated 12 MIPRs; closed every open item the inspection had named.');
  for (const id of ['a', 'c']) for (const v of said(w, id)!.versions!) sameFigures(v.text, of(id).full);
  // Short of room the writer goes compact on its own: the outcome it writes still holds the hours, or the statement is left out whole.
  for (const limit of [340, 300, 260, 220]) {
    const tight = write(long.slice(0, 2), { limit });
    assert.ok(tight.fits, tight.text);
    assert.ok(!tight.text.includes('first month') || tight.text.includes('about 40 hours a week'), tight.text);
    assert.ok(!tight.text.includes('quarter closed') || tight.text.includes('$48,250'), tight.text);
  }
  // Across seeded records, every version of every statement.
  let compared = 0;
  for (let seed = 1; seed <= 30; seed += 1) {
    for (const n of [6, 18, 40]) {
      for (const track of ['jepes', 'fitrep'] as const) {
        for (const s of write(seededRecord(n, seed), { limit: 6000, track, seed }).sentences) {
          const full = s.versions?.find((v) => v.id === 'full');
          for (const v of s.versions || []) if (full && v.id !== 'full') { sameFigures(v.text, full.text); compared += 1; }
        }
      }
    }
  }
  assert.ok(compared > 600, `${compared} versions compared`);
});

test('the studio’s choices: a version set, changed, and given back to the writer', () => {
  assert.deepEqual(reworded([], 'a', 'outcome'), ['a~outcome']);
  // One choice a statement: a new one takes the old one's place, and the others stay.
  assert.deepEqual(reworded(['a~outcome', 'b~compact'], 'a', 'compact'), ['b~compact', 'a~compact']);
  assert.deepEqual(reworded(['a~outcome', 'b~compact'], 'a', null), ['b~compact']);
  assert.deepEqual(reworded(['b~compact'], 'a', null), ['b~compact']);
  // A total's key has the area's name in it; a group's key names an entry. The version is what follows the last "~".
  assert.deepEqual(reworded([`${TOTAL}~full`], TOTAL, 'outcome-compact'), [`${TOTAL}~outcome-compact`]);
  assert.deepEqual([...wordingOf([`${TOTAL}~outcome-compact`, 'theme:r~compact', 'a~b~full', 'a~nothing', 'full', '~full'])], [[TOTAL, 'outcome-compact'], ['theme:r', 'compact'], ['a~b', 'full']]);
  assert.deepEqual([...wordingOf(undefined)], []);
  // What the studio keeps is what the writer reads.
  assert.equal(said(write(ENTRIES, { wording: reworded([], 'a', 'outcome') }), 'a')!.text, A.outcome);
});

test('the report and its PDFs write the version the request names', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const ids: Record<string, string> = {};
    for (const e of ENTRIES) {
      // The same days apart as the record above, counted back from yesterday.
      const { id, date, ...body } = e;
      const made = await app.call('POST', '/api/records/activities', { token: op.token, body: { ...body, date: day(29 - Number(date.slice(8))) } });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      ids[id] = made.body.id;
    }
    const range = `from=${day(30)}&to=${day(0)}&spell=0`;
    type Row = { key: string; text: string; worded?: boolean; versions?: Array<{ id: string; text: string; current: boolean }> };
    const read = async (query = '') => {
      const res = await app.call('GET', `/api/reports?${range}${query}`, { token: op.token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.narrative.sentences as Row[];
    };
    const plain = (await read()).find((s) => s.key === ids.a)!;
    assert.equal(plain.text, A.full);
    assert.deepEqual(plain.versions!.map((v) => [v.id, v.text, v.current]), [['full', A.full, true], ['compact', A.compact, false], ['outcome', A.outcome, false], ['outcome-compact', A['outcome-compact'], false]]);
    // One statement by its entry and the total by its key, whose area has a space and a slash in it.
    const asked = `&wording=${encodeURIComponent([`${ids.a}~outcome`, `${TOTAL}~outcome-compact`].join(','))}`;
    const chosen = await read(asked);
    assert.deepEqual(chosen.filter((s) => s.worded).map((s) => s.text).sort(), [A.outcome, 'Cut the backlog to zero by processing 65 vouchers.']);
    // A choice for nothing in the record changes nothing; one too long to be a list of choices is refused.
    assert.deepEqual((await read(`&wording=${encodeURIComponent('nothing~outcome')}`)).map((s) => s.text), (await read()).map((s) => s.text));
    const long = await app.call('GET', `/api/reports?${range}&wording=${'a'.repeat(4001)}`, { token: op.token });
    assert.equal(long.status, 400);
    // Each PDF's narrative prints the version when the request names it, and not otherwise. A PDF's text is read a line
    // at a time, so the lines are joined. (The list of bullets a PDF also prints is the record's own and takes none of
    // the studio's choices, so the usual form is on the page either way.)
    const printedBy = async (address: string) => {
      const pdf = await app.call('GET', address, { token: op.token, binary: true });
      assert.equal(pdf.status, 200, address);
      return pdfLayout(pdf.buffer!).flatMap((page) => page.runs.map((run) => run.text)).join(' ').replace(/\s+/g, ' ');
    };
    for (const path of ['/api/reports/pdf', '/api/reports/analysis.pdf']) {
      assert.ok((await printedBy(`${path}?${range}${asked}`)).includes(A.outcome), `${path} prints the version`);
      assert.ok(!(await printedBy(`${path}?${range}`)).includes(A.outcome), `${path} without the choice does not`);
    }
  } finally { await app.close(); }
});
