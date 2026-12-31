import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeNarrative } from '../../shared/narrative.ts';
import { figuresIn, ledgerOf } from '../../shared/writer/ledger.ts';
import { seededRecord } from './rankingExamples.ts';

// The ledger of figures: every figure a text states, traced to the entries it comes from. The record here is invented.
const ENTRIES = [
  { id: 'a', title: 'Reconciled 30 ULOs totaling $41,806.12 in SABRS', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', quantity: 30, unit_label: 'ULOs', dollar_amount: 41806.12, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-03' },
  { id: 'b', title: 'Reconciled 20 ULOs totaling $6,443.88 in SABRS', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', quantity: 20, unit_label: 'ULOs', dollar_amount: 6443.88, dollar_type: 'reconciled', system: 'SABRS', result: null, date: '2026-11-10' },
  { id: 'c', title: 'Researched 12 ULOs in DAI', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', quantity: 12, unit_label: 'ULOs', system: 'DAI', result: 'found the missing receiving reports', date: '2026-11-12' },
  { id: 'd', title: 'Briefed 14 Marines on the travel policy', category: 'Leadership', eval_area: 'Leadership', quantity: 14, unit_label: 'Marines', result: 'cut voucher rejects 40 percent', date: '2026-11-20' },
];
const CASEWORK = { researched: 39, verified: 99, resolved: 0, procedures: [] };
const written = () => composeNarrative(ENTRIES as never, { limit: 1500, casework: CASEWORK });
const ledger = (text: string) => { const n = written(); return ledgerOf(text, n.facts, [...n.sentences, ...n.left], CASEWORK); };
const said = (text: string) => figuresIn(text).map((f) => [f.text, f.kind, f.value]);

test('a text’s figures are its dollars, percentages and counts, and not its dates, years, times, codes or references', () => {
  assert.deepEqual(
    said('Reconciled 30 ULOs totaling $41,806.12 in SABRS on 11 DEC 26, saving $48.3K (15%) for FY26; MOS 3451 Marines briefed twelve analysts at 0800 in Bldg 601 under MCO 1610.7B, 2-Way UMT, 1,200 lines.'),
    [['30', 'count', 30], ['$41,806.12', 'money', 41806.12], ['$48.3K', 'money', 48300], ['15%', 'percent', 15], ['twelve', 'count', 12], ['1,200', 'count', 1200]],
  );
  assert.deepEqual(said('From 1 Jun to 30 Nov 2026, between 08:30 and 1600, on the 3rd floor, S-4 and G-8 closed SYN-26-P-0047.'), []);
  // A count before a colon is a count; a number in words is one only when it counts something.
  assert.deepEqual(said('Closed 50 ULOs, including 30: one-on-one, two-way, and three audits.'), [['50', 'count', 50], ['30', 'count', 30], ['three', 'count', 3]]);
  assert.deepEqual(said('Obligated $1.2M and returned $5 million; 12.5 percent under plan.'), [['$1.2M', 'money', 1_200_000], ['$5 million', 'money', 5_000_000], ['12.5 percent', 'percent', 12.5]]);
});

test('every figure the writer writes is in the ledger with where it came from: an entry, entries added up, or the case histories', () => {
  const n = written();
  const { lines, unsupported } = ledgerOf(n.text, n.facts, [...n.sentences, ...n.left], CASEWORK);
  assert.deepEqual(unsupported, [], n.text);
  const by = Object.fromEntries(lines.map((l) => [l.text, l]));
  // Two entries of the same work are one total, credited to both.
  assert.equal(by['50'].how, 'total');
  assert.deepEqual(by['50'].sources.sort(), ['a', 'b']);
  assert.equal(by['$48,250'].how, 'total');
  assert.deepEqual([by['12'].how, by['12'].sources], ['entry', ['c']]);
  assert.deepEqual([by['40 percent'].how, by['40 percent'].sources], ['entry', ['d']], 'a figure in an entry’s own words is the entry’s');
  assert.equal(by['39'].how, 'casework');
});

test('across 240 texts from seeded records, in both formats and densities, the writer states no figure the ledger cannot trace', () => {
  let figures = 0;
  let onItsOwn = 0;
  for (let seed = 1; seed <= 20; seed += 1) {
    for (const n of [6, 18, 40]) {
      for (const density of ['full', 'compact'] as const) {
        for (const track of ['jepes', 'fitrep'] as const) {
          const w = composeNarrative(seededRecord(n, seed) as never, { limit: track === 'fitrep' ? 1232 : 1000, density, track, seed });
          const traced = ledgerOf(w.text, w.facts, [...w.sentences, ...w.left]);
          assert.deepEqual(traced.unsupported.map((l) => l.text), [], w.text);
          figures += traced.lines.length;
          // Without the writer's word for what it added up: straight from the entries and their plain totals.
          onItsOwn += traced.lines.length - ledgerOf(w.text, w.facts).unsupported.length;
        }
      }
    }
  }
  assert.ok(figures > 4000, `${figures} figures checked`);
  // The rest are totals of part of a group ("113 of them valued at $2.3M"), which only the sentence's own entries explain.
  assert.ok(onItsOwn / figures > 0.99, `${onItsOwn} of ${figures} figures trace to the entries without the writer's sentences`);
});

test('a figure typed by hand that nothing in the record gives is named, and one the record gives is not', () => {
  const edited = 'Reconciled 55 ULOs totaling $52,000 in SABRS and briefed 14 Marines, cutting voucher rejects 45 percent.';
  assert.deepEqual(ledger(edited).unsupported.map((l) => l.text), ['55', '$52,000', '45 percent']);
  // The same sentence with the record's own figures.
  assert.deepEqual(ledger('Reconciled 50 ULOs totaling $48,250 in SABRS and briefed 14 Marines, cutting voucher rejects 40 percent.').unsupported, []);
});

test('a rounded figure is held to its own rounding, and entries of one kind may be added up by hand', () => {
  // $41,806.12 may be written to the dollar or as $41.8K; $41.9K is another figure.
  assert.deepEqual(ledger('Reconciled 30 ULOs totaling $41,806 in SABRS.').unsupported, []);
  assert.deepEqual(ledger('Reconciled 30 ULOs totaling $41.8K in SABRS.').unsupported, []);
  assert.deepEqual(ledger('Reconciled 30 ULOs totaling $41.9K in SABRS.').unsupported.map((l) => l.text), ['$41.9K']);
  // Every ULO in the record, whatever was done to it: 30 + 20 + 12. The writer did not write this total; the record supports it.
  const all = ledger('Worked 62 ULOs across SABRS and DAI.').lines[0];
  assert.deepEqual([all.how, all.sources.sort(), all.of], ['total', ['a', 'b', 'c'], 'ULOs across 3 entries']);
  assert.deepEqual(ledger('Worked 63 ULOs across SABRS and DAI.').unsupported.map((l) => l.text), ['63']);
});

test('a list number is no figure, and a figure that opens a line without a marker stays one', () => {
  const entries = [
    { id: 'a', title: 'Reconciled 14 ULOs in DAI', eval_area: 'MOS / Mission Accomplishment', quantity: 14, unit_label: 'ULOs', result: 'cleared the aged backlog', date: '2026-11-20' },
    { id: 'b', title: 'Trained 2 Marines on DTS', eval_area: 'Leadership', quantity: 2, unit_label: 'Marines', date: '2026-11-21' },
    { id: 'c', title: 'Processed 9 MIPRs for the G-8', eval_area: 'MOS / Mission Accomplishment', quantity: 9, unit_label: 'MIPRs', date: '2026-11-23' },
  ];
  const w = composeNarrative(entries as never, { limit: 1000, spellOut: false });
  const figures = w.sentences.flatMap((s) => figuresIn(s.text).map((f) => f.text));
  assert.deepEqual([...figures].sort(), ['14', '2', '9']);
  // The writer's own sentences with nothing changed but a number before each: "1. ", "1) " and "(1) ".
  for (const mark of [(n: number) => `${n}. `, (n: number) => `${n}) `, (n: number) => `(${n}) `, (n: number) => `  ${n}.\t`]) {
    const numbered = w.sentences.map((s, i) => `${mark(i + 1)}${s.text}`).join('\n');
    const traced = ledgerOf(numbered, w.facts, [...w.sentences, ...w.left]);
    assert.deepEqual(traced.lines.map((l) => l.text), figures, numbered);
    assert.deepEqual(traced.unsupported, [], numbered);
  }
  assert.deepEqual(said('1. Reconciled 14 ULOs.\n2. Trained 2 Marines.\n10) Closed 3 audits.'), [['14', 'count', 14], ['2', 'count', 2], ['3', 'count', 3]]);
  // No marker: the number counts what follows it, at the start of a line as anywhere else.
  assert.deepEqual(said('14 ULOs reconciled in DAI.\n2 Marines trained.'), [['14', 'count', 14], ['2', 'count', 2]]);
  assert.deepEqual(said('Closed every audit.\n3 audits passed.'), [['3', 'count', 3]]);
});

test('a number in words from one hundred up is left unchecked, whole', () => {
  assert.deepEqual(said('Reconciled two hundred ULOs in SABRS.'), []);
  assert.deepEqual(said('Obligated five thousand dollars and reconciled 200 ULOs.'), [['200', 'count', 200]]);
  assert.deepEqual(said('Counted two hundred and five rifles, one thousand twenty rounds and twenty-five hundred targets.'), []);
  // Under one hundred a number in words is still read.
  assert.deepEqual(said('Trained twenty-five Marines and five hundred more by video.'), [['twenty-five', 'count', 25]]);
  // A scale word after digits ends a figure in digits: the number in words after it is one of its own.
  assert.deepEqual(said('Managed $3 million and twelve Marines.'), [['$3 million', 'money', 3_000_000], ['twelve', 'count', 12]]);
  assert.deepEqual(said('Returned $1.5 million and trained thirty Marines; obligated $5 thousand and twelve MIPRs.').map((f) => f[0]), ['$1.5 million', 'thirty', '$5 thousand', 'twelve']);
  const record = composeNarrative([{ id: 'x', title: 'Reconciled 200 ULOs', eval_area: 'MOS / Mission Accomplishment', quantity: 200, unit_label: 'ULOs', date: '2026-11-20' }] as never, { limit: 1000, spellOut: false });
  assert.deepEqual(ledgerOf('Reconciled two hundred ULOs in SABRS.', record.facts, [...record.sentences, ...record.left]).unsupported, []);
});

test('a count that could be a year or a time of day is checked when it counts something', () => {
  const record = composeNarrative([{ id: 'x', title: 'Fired 1,800 rounds at the range', eval_area: 'MOS / Mission Accomplishment', quantity: 1800, unit_label: 'rounds', date: '2026-11-20' }] as never, { limit: 1000, spellOut: false });
  const refused = (text: string) => ledgerOf(text, record.facts, [...record.sentences, ...record.left]).unsupported.map((l) => l.text);
  assert.deepEqual(refused('Issued 2000 rounds at the range.'), ['2000']);
  assert.deepEqual(refused('Issued 2050 rounds at the range.'), ['2050']);
  assert.deepEqual(refused('Reduced the queue by 1200 documents.'), ['1200']);
  assert.deepEqual(refused('Cut the backlog from 1200 to 300 vouchers.'), ['1200', '300']);
  assert.deepEqual(refused('Cut the backlog from 300 to 1200 vouchers.'), ['300', '1200']);
  assert.deepEqual(refused('Issued 2,000 rounds at the range.'), ['2,000']);
  assert.deepEqual(refused('Issued 1800 rounds at the range.'), [], 'the record’s own count, typed without its comma');
  // A year and a time of day name when, and stay out.
  assert.deepEqual(said('In 2026 and through 2027, formed at 0730, secured by 1600 and stood duty from 1200 to 1600, then from 1200 until relieved.'), []);
  assert.deepEqual(said('Since 2024 the section has closed every audit; the 2026 plan was approved by 1500.'), []);
  // The hour of a time of day is not hours counted, and a time written with a colon opens a pair as well.
  assert.deepEqual(said('Formed between 8:30 and 1600, secured at 1600 hours, stood duty from 0800 to 1600 hours and from 1200 to 1600 hours, until 2000 hours.'), []);
  assert.deepEqual(refused('Cut processing time by 1200 hours.'), ['1200'], 'hours that are counted');
  // "and" joins the two ends of a range only after "between"; anywhere else it starts something new.
  assert.deepEqual(said('Secured by 1600 and 12 Marines stayed.'), [['12', 'count', 12]]);
  assert.deepEqual(refused('Kept the backlog between 1200 and 300 vouchers.'), ['1200', '300']);
  // Both ends are counts when the far end counts something, though each could be a time of day.
  assert.deepEqual(refused('Cut the queue from 1200 to 1000 documents.'), ['1200', '1000']);
});

test('a figure in one of the writer’s own sentences names that sentence’s entries, and a sum says that it adds them up', () => {
  const writtenFrom = (n: number, seed: number, track: 'jepes' | 'fitrep', format: 'paragraph' | 'bullets' = 'paragraph') => {
    const w = composeNarrative(seededRecord(n, seed) as never, { limit: track === 'fitrep' ? 1232 : 1000, track, seed, format });
    const spans = w.sentences.map((s) => ({ s, at: w.text.indexOf(s.text) }));
    const lines = ledgerOf(w.text, w.facts, [...w.sentences, ...w.left]).lines.map((line) => ({ line, sentence: spans.find((p) => p.at >= 0 && line.at >= p.at && line.at < p.at + p.s.text.length)?.s }));
    return { w, lines };
  };
  let figures = 0;
  for (let seed = 1; seed <= 20; seed += 1) {
    for (const n of [6, 18, 30, 40]) {
      for (const track of ['jepes', 'fitrep'] as const) {
        for (const { line, sentence } of writtenFrom(n, seed, track, seed % 2 ? 'paragraph' : 'bullets').lines) {
          assert.ok(sentence, `${line.text} stands in a sentence the writer wrote`);
          if (sentence.kind === 'casework') continue;
          figures += 1;
          assert.deepEqual(line.sources.filter((id) => !sentence.sources.includes(id)), [], `“${sentence.text}”: ${line.text} names an entry the sentence does not come from`);
        }
      }
    }
  }
  assert.ok(figures > 2500, `${figures} figures checked`);

  const find = (n: number, seed: number, track: 'jepes' | 'fitrep', sentence: string, figure: string) => {
    const hit = writtenFrom(n, seed, track).lines.find((x) => x.sentence?.text === sentence && x.line.text === figure);
    assert.ok(hit, `${sentence}: ${figure}`);
    return [hit.line.how, [...hit.line.sources].sort()];
  };
  // Another entry of the record holds the same number: the sentence's own entry is the one named.
  assert.deepEqual(find(30, 1, 'jepes', 'Helped with 3 inventories, resulting in 14 may PCS.', '3'), ['entry', ['s29']]);
  // 26 and 123 vehicles: no entry says 149, though "Cleared 149 OCMTs" is in the record.
  assert.deepEqual(find(30, 5, 'jepes', 'Inspected 149 vehicles, including 26 saving $2M: zero findings.', '149'), ['total', ['s19', 's20']]);
  assert.deepEqual(find(30, 5, 'jepes', 'Inspected 149 vehicles, including 26 saving $2M: zero findings.', '26')[0], 'entry');
  // A summary of 195 and 102 MIPRs adds them up; neither entry gives 297.
  assert.deepEqual(find(30, 15, 'fitrep', 'Processed 297 MIPRs valued at $1.6M.', '297'), ['total', ['s21', 's6']]);

  // Words typed by hand are still looked up over the whole record.
  const { w } = writtenFrom(30, 5, 'jepes');
  const typed = ledgerOf(`${w.text} Closed out 149 lines by hand.`, w.facts, [...w.sentences, ...w.left]).lines.at(-1)!;
  assert.deepEqual([typed.text, typed.how, typed.sources], ['149', 'entry', ['s1']]);
});

test('a figure from an entry left out of the text, or held by a rule, is found and marked as such', () => {
  const M = 'MOS / Mission Accomplishment';
  const entries = [
    { id: 'a', title: 'Reconciled 30 ULOs', eval_area: M, quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-20' },
    { id: 'v', title: 'Volunteered at the base food pantry', category: 'Volunteer Service', eval_area: 'Individual Character', quantity: 12, unit_label: 'hours', date: '2026-11-21' },
    { id: 'c', title: 'Processed 17 MIPRs', eval_area: M, quantity: 17, unit_label: 'MIPRs', date: '2026-11-22' },
  ];
  // A FITREP holds volunteer work for the worksheet's Other block; the Marine left the MIPRs out.
  const w = composeNarrative(entries as never, { track: 'fitrep', limit: 1232, spellOut: false, exclude: ['c'] });
  assert.deepEqual(w.setAside.map((x) => [x.fact.sources[0], x.why]), [['v', 'held'], ['c', 'excluded']]);
  assert.doesNotMatch(w.text, /pantry|MIPRs/);
  const read = (text: string) => ledgerOf(text, w.facts, [...w.sentences, ...w.left], null, w.setAside);
  const typed = read(`${w.text} Volunteered 12 hours at the base food pantry. Processed 17 MIPRs.`);
  assert.deepEqual(typed.unsupported, []);
  assert.deepEqual(typed.lines.filter((l) => l.apart).map((l) => [l.text, l.how, l.sources, l.apart]), [['12', 'entry', ['v'], 'held'], ['17', 'entry', ['c'], 'excluded']]);
  // A figure the text's own entries give is theirs, with no mark, and one nothing gives is still named.
  assert.deepEqual(read('Reconciled 30 ULOs and 18 MIPRs.').lines.map((l) => [l.text, l.how, l.apart]), [['30', 'entry', undefined], ['18', 'none', undefined]]);
  // Without the entries set aside, as before: nothing the text may use gives them.
  assert.deepEqual(ledgerOf('Volunteered 12 hours. Processed 17 MIPRs.', w.facts, [...w.sentences, ...w.left]).unsupported.map((l) => l.text), ['12', '17']);
});

test('a total the Marine left out is found when it is typed back in, as the entries left out added up', () => {
  const M = 'MOS / Mission Accomplishment';
  const entries = [
    { id: 'a', title: 'Reconciled 30 ULOs', eval_area: M, quantity: 30, unit_label: 'ULOs', system: 'SABRS', result: 'cleared the aged backlog', date: '2026-11-20' },
    { id: 'p', title: 'Issued 14 cards', eval_area: M, quantity: 14, unit_label: 'cards', date: '2026-11-21' },
    { id: 'q', title: 'Issued 9 cards', eval_area: M, quantity: 9, unit_label: 'cards', date: '2026-11-22' },
    { id: 'r', title: 'Counted 6 cards', eval_area: M, quantity: 6, unit_label: 'cards', date: '2026-11-23' },
    { id: 'v', title: 'Volunteered at the base food pantry', category: 'Volunteer Service', eval_area: 'Individual Character', quantity: 14, unit_label: 'hours', date: '2026-11-24' },
    { id: 'w', title: 'Volunteered at the youth center', category: 'Volunteer Service', eval_area: 'Individual Character', quantity: 5, unit_label: 'hours', date: '2026-11-25' },
  ];
  const options = { track: 'fitrep', limit: 1232, spellOut: false } as const;
  const total = composeNarrative(entries as never, options).sentences.find((s) => s.text === 'Issued 23 cards.');
  assert.ok(total, 'the two issues are one total');
  // Leaving the total out leaves both its entries out; the count of cards stays in the text.
  const w = composeNarrative(entries as never, { ...options, exclude: [total.key] });
  assert.deepEqual(w.setAside.map((x) => [x.fact.sources[0], x.why]), [['p', 'excluded'], ['q', 'excluded'], ['v', 'held'], ['w', 'held']]);
  assert.doesNotMatch(w.text, /Issued/);
  const read = (text: string) => ledgerOf(text, w.facts, [...w.sentences, ...w.left], null, w.setAside);
  const typed = read(`${w.text} Issued 23 cards.`);
  assert.deepEqual(typed.unsupported, []);
  const line = typed.lines.at(-1)!;
  assert.deepEqual([line.text, line.how, [...line.sources].sort(), line.of, line.apart], ['23', 'total', ['p', 'q'], 'cards across 2 entries', 'excluded']);
  // A figure a left-out entry and a held one both give names the left-out entry alone, as the line says.
  const one = read('Issued 14 cards.').lines[0];
  assert.deepEqual([one.how, one.sources, one.apart], ['entry', ['p'], 'excluded']);
  // Entries a rule holds are added to nothing, and entries left out are not added to those the text uses.
  assert.deepEqual(read('Volunteered 19 hours.').unsupported.map((l) => l.text), ['19']);
  assert.deepEqual(read('Handled 29 cards.').unsupported.map((l) => l.text), ['29']);
  assert.deepEqual(read('Issued 24 cards.').unsupported.map((l) => l.text), ['24']);
});

test('a number that opens a sentence or a line is a figure, whatever word came before the break', () => {
  assert.deepEqual(said('Closed the lot.\n3 audits passed.'), [['3', 'count', 3]]);
  assert.deepEqual(said('Reviewed every line. 14 errors corrected.'), [['14', 'count', 14]]);
  assert.deepEqual(said('Briefed the whole group. 12 Marines qualified in June. 9 more followed.'), [['12', 'count', 12], ['9', 'count', 9]]);
  assert.deepEqual(said('Finished the order\n12 Marines trained.'), [['12', 'count', 12]]);
  // A name with its number still counts nothing, with the full stop of an abbreviation or without one.
  assert.deepEqual(said('See para. 3 and encl. 2 in Bldg. 601, Rm. 204, on Dec. 11 and June 14; MOS 3451, FY 26, line 14, page 3, step 2, # 7.'), []);
});

test('both ends of "22->3" are figures, and a hyphen alone still joins a word or a score', () => {
  const read = (text: string) => figuresIn(text).map((f) => f.text);
  // "22->3" is how the evaluation text prints "22\u21923".
  assert.deepEqual(read('cut late vouchers from 22->3 a week'), ['22', '3']);
  assert.deepEqual(read('the 14-day report, 22-3 on the range'), []);
  // The whole way: an arrow typed in an entry, and its first figure changed by hand in the evaluation text.
  const entry = { id: 'a', title: 'Trained 6 Marines on DTS', eval_area: 'Leadership', quantity: 6, unit_label: 'Marines', result: 'cut late vouchers from 22\u21923 a week', date: '2026-11-21' };
  const w = composeNarrative([entry] as never, { limit: 1000, spellOut: false });
  const lines = (text: string) => ledgerOf(text, w.facts, [...w.sentences, ...w.left]).lines.map((l) => `${l.text}: ${l.how}`);
  assert.deepEqual(lines(w.text), ['6: entry', '22: entry', '3: entry']);
  assert.deepEqual(lines(w.text.replace('22->3', '99->3')), ['6: entry', '99: none', '3: entry']);
});
