import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeNarrative } from '../../shared/narrative.ts';
import { ledgerOf } from '../../shared/writer/ledger.ts';
import { regroup } from '../../src/lib/groupings.ts';
import { seededRecord } from './rankingExamples.ts';
import { pdfLayout, startApp } from './helpers.ts';

// Themes: different work that served one result, said as one statement once the Marine says so. Every record is invented.
const M = 'MOS / Mission Accomplishment';
const L = 'Leadership';
const ENTRIES = [
  { id: 'a', title: 'Reconciled 30 ULOs totaling $41,806.12 in SABRS', eval_area: M, quantity: 30, unit_label: 'ULOs', dollar_amount: 41806.12, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-20' },
  { id: 'b', title: 'Reconciled 20 ULOs totaling $6,443.88 in SABRS', eval_area: M, quantity: 20, unit_label: 'ULOs', dollar_amount: 6443.88, dollar_type: 'reconciled', system: 'SABRS', result: null, date: '2026-11-24' },
  { id: 'c', title: 'Researched 12 ULOs in DAI', eval_area: M, quantity: 12, unit_label: 'ULOs', system: 'DAI', result: 'found the missing receiving reports', date: '2026-11-03' },
  { id: 'e', title: 'Corrected 9 ULOs in SABRS', eval_area: M, quantity: 9, unit_label: 'ULOs', system: 'SABRS', result: null, date: '2026-11-10' },
  { id: 'd', title: 'Briefed 14 Marines on the travel policy', eval_area: L, quantity: 14, unit_label: 'Marines', result: 'cut voucher rejects 40 percent', date: '2026-11-21' },
  { id: 'f', title: 'Briefed the comptroller on the reconciliation', eval_area: M, result: null, date: '2026-11-28' },
];
// Only 30 of the 50 state the outcome, so the group says it of those, as the total does on its own.
const ONE = 'Researched 12 ULOs in DAI; corrected 9 in SABRS; and reconciled 50 totaling $48,250 in SABRS, including 30: cleared the aged backlog.';
type Options = { themes?: string[]; exclude?: string[]; pin?: string[]; limit?: number; track?: 'jepes' | 'fitrep' };
const write = (entries: unknown[], o: Options = {}) => composeNarrative(entries as never, { limit: 1500, ...o });
const themeIn = (w: ReturnType<typeof write>) => w.sentences.find((s) => s.kind === 'theme');
const clean = (w: ReturnType<typeof write>) => assert.deepEqual(ledgerOf(w.text, w.facts, [...w.sentences, ...w.left]).unsupported.map((l) => l.text), [], w.text);

test('different work on the same kind of thing is offered as one statement, in the order it was done, and nothing is grouped unasked', () => {
  const plain = write(ENTRIES);
  assert.equal(plain.themes.length, 1);
  const offer = plain.themes[0];
  assert.equal(offer.reason, 'Different work on ULOs');
  assert.equal(offer.accepted, false);
  // The unit is said once and carried; the statement closes on the outcome of the last work in it, said of the entries that state it.
  assert.equal(offer.text, ONE);
  assert.deepEqual(offer.parts.map((p) => [p.id, p.text]), [
    ['c', 'Researched 12 ULOs in DAI, finding the missing receiving reports.'],
    ['e', 'Corrected 9 ULOs in SABRS.'],
    ['a', 'Reconciled 50 ULOs totaling $48,250 in SABRS, including 30: cleared the aged backlog.'],
  ]);
  // The earlier outcome is not said, and the offer says so.
  assert.deepEqual(offer.unsaid, ['found the missing receiving reports']);
  assert.equal(offer.spec, 'c~e~a');
  assert.deepEqual([...offer.covers].sort(), ['a', 'b', 'c', 'e']);
  // Offered only: the text still says each on its own.
  assert.ok(plain.text.includes('Corrected 9 ULOs in SABRS.'));
  assert.equal(themeIn(plain), undefined);
  // Every statement a group could take is listed, a total once.
  assert.deepEqual(plain.groupable.map((g) => g.id).sort(), ['a', 'c', 'd', 'e', 'f']);
});

test('a group taken is written once in place of its statements, speaks for every entry in them, and states no figure the ledger cannot trace', () => {
  const taken = write(ENTRIES, { themes: ['c~e~a'] });
  const theme = themeIn(taken);
  assert.ok(theme, taken.text);
  assert.equal(theme.text, ONE);
  assert.equal(theme.key, 'theme:c');
  assert.deepEqual(taken.themes.map((t) => [t.accepted, t.reason]), [[true, 'Different work on ULOs']]);
  // Its statements are neither written again nor offered as left out, nor to another group.
  for (const gone of ['Corrected 9 ULOs in SABRS.', 'Reconciled 50 ULOs totaling $48,250 in SABRS, including 30']) assert.ok(!taken.text.includes(gone), gone);
  assert.ok(![...taken.sentences, ...taken.left].some((s) => s.kind !== 'theme' && s.sources.some((id) => ['a', 'b', 'c', 'e'].includes(id))));
  assert.deepEqual(taken.groupable.map((g) => g.id).sort(), ['d', 'f']);
  assert.deepEqual([...theme.sources].sort(), ['a', 'b', 'c', 'e']);
  // The work it does not hold is as it was.
  assert.ok(taken.text.includes('Briefed 14 Marines on the travel policy, cutting voucher rejects 40 percent.'));
  clean(taken);
  // The reviewer reads a group as a sentence that states work: one with no outcome keeps "every sentence states an outcome" from being said.
  const bare = [ENTRIES[3], { id: 'v', title: 'Validated 4 ULOs in SABRS', eval_area: M, quantity: 4, unit_label: 'ULOs', system: 'SABRS', result: null, date: '2026-11-12' }, ENTRIES[4]];
  const plainly = write(bare, { themes: ['e~v'] });
  assert.equal(themeIn(plainly)!.text, 'Corrected 9 ULOs in SABRS and validated 4 in SABRS.');
  assert.ok(!plainly.review.findings.some((f) => f.id === 'good:outcomes'));
  // One entry of a total brings the total whole; an entry that names nothing changes nothing.
  assert.equal(themeIn(write(ENTRIES, { themes: ['c~e~b'] }))!.text, ONE);
  assert.equal(write(ENTRIES, { themes: ['nothing~here'] }).text, write(ENTRIES).text);
  assert.equal(write(ENTRIES, { themes: ['c'] }).text, write(ENTRIES).text);
  // Section C writes its dollars short, in a group as anywhere.
  assert.equal(themeIn(write(ENTRIES, { themes: ['c~e~a'], track: 'fitrep' }))!.text, ONE.replace('$48,250', '$48.3K'));
});

test('a group closes on the outcome of the last work that states one, and never says an outcome of work done after it', () => {
  // The briefing came after the backlog was cleared: the outcome stays with the reconciling.
  const after = themeIn(write(ENTRIES, { themes: ['a~f'] }))!;
  assert.equal(after.text, 'Reconciled 50 ULOs totaling $48,250 in SABRS, including 30: cleared the aged backlog; and briefed the comptroller on the reconciliation.');
  const four = themeIn(write(ENTRIES, { themes: ['c~e~a~f'] }))!;
  assert.equal(four.text, 'Researched 12 ULOs in DAI; corrected 9 in SABRS; reconciled 50 totaling $48,250 in SABRS, including 30: cleared the aged backlog; and briefed the comptroller on the reconciliation.');
  // An earlier outcome that carries a figure stays with its own statement: no figure is ever left out.
  const figured = ENTRIES.map((e) => (e.id === 'c' ? { ...e, result: 'found 3 missing receiving reports' } : e));
  const kept = write(figured, { themes: ['c~e~a'] });
  assert.equal(themeIn(kept)!.text, 'Researched 12 ULOs in DAI, finding 3 missing receiving reports; corrected 9 in SABRS; and reconciled 50 totaling $48,250 in SABRS, including 30: cleared the aged backlog.');
  assert.deepEqual(kept.themes[0].unsaid, []);
  clean(kept);
  // So does one whose figure is in words from one hundred up, which the ledger leaves unchecked.
  const inWords = write(ENTRIES.map((e) => (e.id === 'c' ? { ...e, result: 'saved two hundred hours' } : e)), { themes: ['c~e~a'] });
  assert.equal(themeIn(inWords)!.text, 'Researched 12 ULOs in DAI, saving two hundred hours; corrected 9 in SABRS; and reconciled 50 totaling $48,250 in SABRS, including 30: cleared the aged backlog.');
  assert.deepEqual(inWords.themes[0].unsaid, []);
  clean(inWords);
  // An outcome two statements give is said once, with the last of them.
  const twice = [
    { id: 't1', title: 'Researched 12 ULOs in DAI', eval_area: M, quantity: 12, unit_label: 'ULOs', system: 'DAI', result: 'found 3 duplicate obligations', date: '2026-11-03' },
    { id: 't2', title: 'Corrected 9 ULOs in SABRS', eval_area: M, quantity: 9, unit_label: 'ULOs', system: 'SABRS', result: 'found 3 duplicate obligations', date: '2026-11-10' },
    { id: 't3', title: 'Reconciled 30 ULOs in SABRS', eval_area: M, quantity: 30, unit_label: 'ULOs', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-20' },
  ];
  assert.deepEqual(write(twice).themes.map((t) => t.text), [
    'Researched 12 ULOs in DAI; corrected 9 in SABRS, finding 3 duplicate obligations; and reconciled 30 in SABRS, clearing the aged backlog.',
    'Researched 12 ULOs in DAI and corrected 9 in SABRS, finding 3 duplicate obligations.',
  ]);
});

test('a total in a group says its outcome of the entries that state it, as it does on its own, and of the whole total only when every entry states it', () => {
  const corrected = { id: 'u', title: 'Corrected 12 UMTs in SABRS', eval_area: M, quantity: 12, unit_label: 'UMTs', system: 'SABRS', result: null, date: '2026-10-02' };
  const researched = { id: 'r', title: 'Researched 12 ULOs in DAI', eval_area: M, quantity: 12, unit_label: 'ULOs', system: 'DAI', result: null, date: '2026-10-02' };
  const reconciled = (result: string | null) => [
    { id: 'b1', title: 'Reconciled 14 ULOs in DAI', eval_area: M, quantity: 14, unit_label: 'ULOs', system: 'DAI', result: 'all cleared on the next report', date: '2026-10-09' },
    { id: 'b2', title: 'Reconciled 9 ULOs in SABRS', eval_area: M, quantity: 9, unit_label: 'ULOs', system: 'SABRS', result, date: '2026-10-12' },
    { id: 'b3', title: 'Reconciled 27 ULOs in SABRS', eval_area: M, quantity: 27, unit_label: 'ULOs', system: 'SABRS', result, date: '2026-10-16' },
  ];
  // On its own the total says the outcome of the 14 that state it.
  const some = [corrected, ...reconciled(null)];
  assert.ok(write(some).text.includes('Reconciled 50 ULOs, including 14 in DAI: all cleared on the next report.'), write(some).text);
  // Grouped by hand it says the same: the outcome is never said of the 36 that do not state it.
  const taken = write(some, { themes: ['u~b1'] });
  assert.equal(themeIn(taken)!.text, 'Corrected 12 UMTs in SABRS and reconciled 50 ULOs, including 14 in DAI: all cleared on the next report.');
  assert.deepEqual(taken.themes[0].unsaid, []);
  clean(taken);
  // An outcome with a figure, or one that is a clause of its own, stays with the 14 too.
  const withResult = (result: string) => some.map((e) => (e.id === 'b1' ? { ...e, result } : e));
  assert.equal(themeIn(write(withResult('recovered $4,120 for the command'), { themes: ['u~b1'] }))!.text, 'Corrected 12 UMTs in SABRS and reconciled 50 ULOs, including 14 in DAI: recovered $4,120 for the command.');
  assert.equal(themeIn(write(withResult('zero returned for correction'), { themes: ['u~b1'] }))!.text, 'Corrected 12 UMTs in SABRS and reconciled 50 ULOs, including 14 in DAI: zero returned for correction.');
  // The group the record offers reads as the group taken does.
  const offered = write([researched, ...reconciled(null)]);
  assert.deepEqual(offered.themes.map((t) => [t.reason, t.text, t.unsaid]), [['Different work on ULOs', 'Researched 12 ULOs in DAI and reconciled 50, including 14 in DAI: all cleared on the next report.', []]]);
  assert.equal(themeIn(write([researched, ...reconciled(null)], { themes: [offered.themes[0].spec] }))!.text, offered.themes[0].text);
  // With more work after it, the total's own break sets the parts off with semicolons.
  const briefed = { id: 'f2', title: 'Briefed the comptroller on the reconciliation', eval_area: M, result: null, date: '2026-10-20' };
  assert.equal(themeIn(write([...some, briefed], { themes: ['u~b1~f2'] }))!.text, 'Corrected 12 UMTs in SABRS; reconciled 50 ULOs, including 14 in DAI: all cleared on the next report; and briefed the comptroller on the reconciliation.');
  // Every entry of the total states the outcome: it is said once, of the whole total.
  const every = [corrected, ...reconciled('all cleared on the next report')];
  assert.ok(write(every).text.includes('Reconciled 50 ULOs; all cleared on the next report.'), write(every).text);
  assert.equal(themeIn(write(every, { themes: ['u~b1'] }))!.text, 'Corrected 12 UMTs in SABRS and reconciled 50 ULOs; all cleared on the next report.');
});

test('an outcome that is a clause of its own stays with its statement, in parentheses where a semicolon would read as one more', () => {
  const miprs = [
    { id: 'm1', title: 'Processed 40 MIPRs for the G-8', eval_area: M, quantity: 40, unit_label: 'MIPRs', dollar_amount: 1200000, dollar_type: 'obligated', date: '2026-10-02' },
    { id: 'm2', title: 'Validated 12 MIPRs', eval_area: M, quantity: 12, unit_label: 'MIPRs', result: 'zero returned for correction', date: '2026-10-09' },
    { id: 'm3', title: 'Reviewed 6 MIPRs', eval_area: M, quantity: 6, unit_label: 'MIPRs', dollar_amount: 18250, dollar_type: 'saved', date: '2026-10-12' },
  ];
  const offered = write(miprs).themes;
  assert.deepEqual(offered.map((t) => [t.reason, t.text]), [['Different work on MIPRs', 'Processed 40 MIPRs obligating $1.2M for the G-8; validated 12 (zero returned for correction); and reviewed 6, saving $18,250.']]);
  clean(write(miprs, { themes: [offered[0].spec] }));
  const people = [
    { id: 'p1', title: 'Trained 3 Marines on DAI requisitions', eval_area: L, quantity: 3, unit_label: 'Marines', result: 'all three now work requisitions unaided', date: '2026-09-02' },
    { id: 'p2', title: 'Counseled 5 Marines', eval_area: L, quantity: 5, unit_label: 'Marines', date: '2026-09-12' },
    { id: 'p3', title: 'Mentored 2 Marines through the corporals course', eval_area: L, quantity: 2, unit_label: 'Marines', result: 'both graduated', date: '2026-09-20' },
  ];
  // At the end of a comma list the outcome follows its semicolon, as in any sentence.
  assert.deepEqual(write(people).themes.map((t) => [t.reason, t.text]), [['Different work with Marines', 'Trained 3 Marines on DAI requisitions (all three now work requisitions unaided), counseled 5 and mentored 2 through the corporals course; both graduated.']]);
  // A unit is carried only from the statement just before it: after MIPRs, "9" alone would read as MIPRs.
  const mixed = [
    { id: 'x1', title: 'Researched 12 ULOs in DAI', eval_area: M, quantity: 12, unit_label: 'ULOs', date: '2026-11-03' },
    { id: 'x2', title: 'Processed 5 MIPRs', eval_area: M, quantity: 5, unit_label: 'MIPRs', date: '2026-11-05' },
    { id: 'x3', title: 'Corrected 9 ULOs in SABRS', eval_area: M, quantity: 9, unit_label: 'ULOs', result: 'cleared the aged backlog', date: '2026-11-10' },
  ];
  assert.equal(write(mixed).themes[0].text, 'Researched 12 ULOs in DAI and corrected 9 in SABRS, clearing the aged backlog.');
  assert.equal(themeIn(write(mixed, { themes: ['x1~x2~x3'] }))!.text, 'Researched 12 ULOs in DAI, processed 5 MIPRs and corrected 9 ULOs in SABRS, clearing the aged backlog.');
});

test('statements of different work that state the same outcome are offered together; the same work, hours and other areas are not', () => {
  const shared = [
    { id: 'p', title: 'Processed 18 MIPRs for the G-8', eval_area: M, quantity: 18, unit_label: 'MIPRs', result: 'closed the quarter on time', date: '2026-10-02' },
    { id: 'q', title: 'Validated 40 travel claims in DTS', eval_area: M, quantity: 40, unit_label: 'claims', system: 'DTS', result: 'Closed the quarter on time.', date: '2026-10-09' },
    { id: 'r', title: 'Trained 4 Marines on requisitions', eval_area: L, quantity: 4, unit_label: 'Marines', result: 'closed the quarter on time', date: '2026-10-11' },
  ];
  // The Leadership entry states the same outcome and is not joined: a group is of one area.
  assert.deepEqual(write(shared).themes.map((t) => [t.reason, t.spec, t.text]), [['Different work with the same outcome', 'p~q', 'Processed 18 MIPRs for the G-8 and validated 40 travel claims in DTS, closing the quarter on time.']]);
  assert.equal(themeIn(write(shared, { themes: ['p~r'] })), undefined);
  // The same work twice is one total already.
  assert.deepEqual(write(ENTRIES.filter((e) => ['a', 'b', 'd'].includes(e.id))).themes, []);
  // Hours name no thing: duty and classes are not the same work on "hours". The Marine may still put them together.
  const hours = [
    { id: 'h1', title: 'Stood 24 hours of duty', eval_area: M, quantity: 24, unit_label: 'hours', date: '2026-11-03' },
    { id: 'h2', title: 'Instructed 6 hours of classes', eval_area: M, quantity: 6, unit_label: 'hours', date: '2026-11-10' },
  ];
  assert.deepEqual(write(hours).themes, []);
  assert.equal(themeIn(write(hours, { themes: ['h2~h1'] }))!.text, 'Stood 24 hours of duty and instructed 6 hours of classes.');
});

test('the Marine splits a group, adds to one and leaves one out; a statement is in one group at most', () => {
  // Split: two of the three, and the third is written on its own again.
  const two = write(ENTRIES, { themes: ['c~e'] });
  assert.equal(themeIn(two)!.text, 'Researched 12 ULOs in DAI, finding the missing receiving reports, and corrected 9 in SABRS.');
  assert.equal(two.themes[0].reason, 'Grouped by you');
  assert.ok(two.text.includes('Reconciled 50 ULOs totaling $48,250 in SABRS, including 30: cleared the aged backlog.'));
  // The key is named for the first entry put in, so adding to a group keeps what was kept.
  assert.equal(themeIn(write(ENTRIES, { themes: ['e~c'] }))!.key, 'theme:e');
  assert.equal(themeIn(write(ENTRIES, { themes: ['e~c~a'] }))!.key, 'theme:e');
  assert.equal(themeIn(write(ENTRIES, { themes: ['e~c~a'] }))!.text, ONE);
  // The first group that names a statement holds it; the next is made of what is left, or is no group.
  const both = write(ENTRIES, { themes: ['c~e', 'e~a~f'] });
  assert.deepEqual(both.themes.filter((t) => t.accepted).map((t) => t.spec), ['c~e', 'a~f']);
  assert.equal(write(ENTRIES, { themes: ['c~e~a', 'a~f'] }).themes.filter((t) => t.accepted).length, 1);
  const said = both.sentences.filter((s) => s.kind !== 'summary').flatMap((s) => s.covers);
  assert.equal(new Set(said).size, said.length);
  // Leaving a group out leaves its work out, as with a total; keeping one of its entries keeps it when space is short.
  const out = write(ENTRIES, { themes: ['c~e~a'], exclude: ['theme:c'] });
  assert.ok(!/ULOs/.test(out.text), out.text);
  assert.deepEqual(out.themes, []);
  const tight = write(ENTRIES, { themes: ['c~e~a'], pin: ['e'], limit: 200 });
  assert.ok(themeIn(tight)?.pinned, tight.text);
});

test('across seeded records, with every offer taken and with statements grouped by hand, no entry is said twice and no figure is one the ledger cannot trace', () => {
  let taken = 0;
  let byHand = 0;
  const check = (w: ReturnType<typeof write>) => {
    const said = w.sentences.filter((s) => s.kind !== 'summary').flatMap((s) => s.covers);
    assert.equal(new Set(said).size, said.length, `an entry has two sentences: ${w.text}`);
    const held = w.themes.filter((t) => t.accepted).flatMap((t) => t.covers);
    assert.equal(new Set(held).size, held.length, 'an entry is in two groups');
    clean(w);
  };
  for (let seed = 1; seed <= 30; seed += 1) {
    for (const n of [6, 18, 40]) {
      for (const track of ['jepes', 'fitrep'] as const) {
        const options = { limit: 4000, track, seed };
        const plain = composeNarrative(seededRecord(n, seed) as never, options);
        if (plain.themes.length) {
          const w = composeNarrative(seededRecord(n, seed) as never, { ...options, themes: plain.themes.map((t) => t.spec) });
          taken += w.themes.filter((t) => t.accepted).length;
          check(w);
        }
        // By hand: each area's statements in threes, whatever they are.
        const areas = new Map<string, string[]>();
        for (const g of plain.groupable) areas.set(g.area, [...(areas.get(g.area) || []), g.id]);
        const specs = [...areas.values()].flatMap((ids) => Array.from({ length: Math.floor(ids.length / 3) }, (_, i) => ids.slice(i * 3, i * 3 + 3).join('~')));
        if (!specs.length) continue;
        const w = composeNarrative(seededRecord(n, seed) as never, { ...options, themes: specs });
        assert.equal(w.themes.filter((t) => t.accepted).length, specs.length);
        byHand += specs.length;
        check(w);
      }
    }
  }
  assert.ok(taken > 50 && byHand > 200, `${taken} offers taken, ${byHand} grouped by hand`);
});

test('the studio’s changes to the groups kept: take, undo, take a statement out, add one, move one, and Always keep follows', () => {
  const none = { themes: [] as string[], pin: [] as string[] };
  const taken = regroup(none, [{ covers: ['a', 'b', 'c', 'e'], ids: ['c', 'e', 'a'] }]);
  assert.deepEqual(taken, { themes: ['c~e~a'], pin: [] });
  // Undo: the group goes, and the keep that was on it goes with it.
  assert.deepEqual(regroup({ themes: ['c~e~a'], pin: ['theme:c', 'd'] }, [{ covers: ['a', 'b', 'c', 'e'], key: 'theme:c', ids: [] }]), { themes: [], pin: ['d'] });
  // Take the first statement out: the group is named for the next, and the keep follows it.
  assert.deepEqual(regroup({ themes: ['c~e~a'], pin: ['theme:c'] }, [{ covers: ['a', 'b', 'c', 'e'], key: 'theme:c', ids: ['e', 'a'] }]), { themes: ['e~a'], pin: ['theme:e'] });
  // Add one: the key holds. A stale grouping that named the statement added goes, so nothing is named twice.
  assert.deepEqual(regroup({ themes: ['f~gone', 'c~e'], pin: ['theme:c'] }, [{ covers: ['c', 'e'], key: 'theme:c', ids: ['c', 'e', 'f'] }]), { themes: ['c~e~f'], pin: ['theme:c'] });
  // Move one from another group: that group keeps the rest, or is put back apart when one statement is left.
  const moved = regroup({ themes: ['c~e~a', 'f~g'], pin: [] }, [{ covers: ['a', 'b', 'c', 'e'], key: 'theme:c', ids: ['c', 'e'] }, { covers: ['f', 'g'], key: 'theme:f', ids: ['f', 'g', 'a'] }]);
  assert.deepEqual(moved, { themes: ['c~e', 'f~g~a'], pin: [] });
  assert.deepEqual(regroup({ themes: ['c~e', 'f~g'], pin: ['theme:c'] }, [{ covers: ['c', 'e'], key: 'theme:c', ids: ['c'] }, { covers: ['f', 'g'], key: 'theme:f', ids: ['f', 'g', 'e'] }]), { themes: ['f~g~e'], pin: [] });
  // What the studio keeps is what the writer reads.
  assert.equal(themeIn(write(ENTRIES, taken))!.text, ONE);
});

test('the report and its PDFs write the groups the request names', async () => {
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
    const range = `from=${day(30)}&to=${day(0)}`;
    const plain = await app.call('GET', `/api/reports?${range}`, { token: op.token });
    assert.equal(plain.status, 200, JSON.stringify(plain.body));
    assert.equal(plain.body.narrative.themes.length, 1);
    const spec = plain.body.narrative.themes[0].spec as string;
    // Each statement is named by one of its entries: the research, the correction, and either entry of the total.
    const named = spec.split('~');
    assert.deepEqual(named.slice(0, 2), [ids.c, ids.e]);
    assert.ok(named.length === 3 && [ids.a, ids.b].includes(named[2]), spec);
    const asked = `themes=${encodeURIComponent(spec)}`;
    const taken = await app.call('GET', `/api/reports?${range}&${asked}`, { token: op.token });
    assert.ok(taken.body.narrative.sentences.some((s: { kind: string }) => s.kind === 'theme'));
    assert.equal(taken.body.narrative.themes[0].accepted, true);
    // Each PDF's narrative prints the group as one statement when the request names it, and not otherwise. Acronyms as
    // typed, so the words are the ones above; a PDF's text is read a line at a time, so the lines are joined. (The
    // list of bullets a PDF also prints is the record's own and takes none of the studio's choices.)
    const one = 'corrected 9 in SABRS; and reconciled 50 totaling $48,250 in SABRS, including 30: cleared the aged backlog.';
    const printedBy = async (address: string) => {
      const pdf = await app.call('GET', address, { token: op.token, binary: true });
      assert.equal(pdf.status, 200, address);
      return pdfLayout(pdf.buffer!).flatMap((page) => page.runs.map((run) => run.text)).join(' ').replace(/\s+/g, ' ');
    };
    for (const path of ['/api/reports/pdf', '/api/reports/analysis.pdf']) {
      assert.ok((await printedBy(`${path}?${range}&spell=0&${asked}`)).includes(one), `${path} prints the group`);
      assert.ok(!(await printedBy(`${path}?${range}&spell=0`)).includes(one), `${path} without the group does not`);
    }
  } finally { await app.close(); }
});
