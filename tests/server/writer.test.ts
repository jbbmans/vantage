import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEntry, clauseOf, type AreaNames } from '../../shared/writer/facts.ts';
import { sentenceFor, statesAmount, dollars, finish, connectorFor, plain, printable } from '../../shared/writer/realize.ts';
import { writeNarrative, type WriterOptions } from '../../shared/writer/compose.ts';
import { reviewEdit } from '../../shared/writer/review.ts';
import { ledgerOf } from '../../shared/writer/ledger.ts';
import { composeNarrative } from '../../shared/narrative.ts';
import { PLAIN_FORMS } from '../../shared/plainForms.ts';
import { pdfText } from '../../server/lib/winAnsi.ts';
import { narrativeConfig as configFor } from '../../shared/evaluation.ts';
import { buildPackage } from '../../shared/bullets.ts';
import { WRITER_CORPUS } from './writerCorpus.ts';
import { checkNarrative } from './bulletChecks.ts';

const M = 'MOS / Mission Accomplishment';
const names: AreaNames = { mission: M, leadership: 'Leadership', character: 'Individual Character', intellect: 'Individual Character' };
const areas = ['Individual Character', M, 'Leadership'];
const labels = { 'Individual Character': 'CHARACTER', [M]: 'MISSION', Leadership: 'LEADERSHIP' };
const opts = (over: Partial<WriterOptions> = {}): WriterOptions => ({ areas, labels, names, limit: 1000, ...over });
const read = (title: string, more: Record<string, unknown> = {}) => readEntry({ id: 'x', title, ...more }, { names, areas });

test('the reader puts a title in the past tense, drops the first person and filler, and says what it changed', () => {
  assert.equal(clauseOf(read('Reconciling 30 UMTs in DAI')), 'Reconciled 30 UMTs in DAI');
  assert.equal(clauseOf(read('Trains junior marines on SABRS')), 'Trained junior Marines on SABRS');
  assert.equal(clauseOf(read('Process 40 MIPRs for G-8')), 'Processed 40 MIPRs for G-8');
  assert.equal(clauseOf(read('14 ULOs reconciled in DAI')), 'Reconciled 14 ULOs in DAI');
  const mine = read("I successfully reconciled my section's ULOs");
  assert.equal(clauseOf(mine), "Reconciled the section's ULOs");
  assert.deepEqual(mine.edits, ['first person', 'filler']);
});

test('the reader leaves a noun phrase a noun phrase, and never invents a claim', () => {
  // No verb is added where none was written: "Completed…" would claim something finished that may not be.
  assert.equal(clauseOf(read('Process improvement for DTS')), 'Process improvement for DTS');
  assert.equal(clauseOf(read('Food pantry shift')), 'Food pantry shift');
  // A past tense the lexicon does not list is still the verb.
  assert.equal(clauseOf(read('Licensed 8 Marines on the JLTV')), 'Licensed 8 Marines on the JLTV');
  assert.equal(clauseOf(read('Drove in the convoy to Camp Pendleton')), 'Drove in the convoy to Camp Pendleton');
  assert.equal(clauseOf(read('Earned my associates degree')), 'Earned associates degree');
  assert.equal(clauseOf(read('Brief to the CO on Q4 execution')), 'Delivered brief to the CO on Q4 execution');
  assert.equal(clauseOf(read('Review of FY26 obligations')), 'Conducted review of FY26 obligations');
  assert.equal(clauseOf(read('Training on DTS for the section')), 'Conducted training on DTS for the section');
  // A weak opener is kept as written: changing "helped" to a stronger verb would change the claim.
  assert.equal(clauseOf(read('Was responsible for processing several MIPRs')), 'Was responsible for processing several MIPRs');
  assert.equal(clauseOf(read('Helped the section clear UMTs')), 'Helped the section clear UMTs');
});

test('the reader notes what a reviewer would ask for', () => {
  const codes = (t: string, more = {}) => read(t, more).issues.map((i) => i.code);
  assert.ok(codes('Helped the section with close out').includes('weak_verb'));
  assert.ok(codes('Reviewed several invoices').includes('vague'));
  assert.ok(!codes('Reviewed several invoices', { quantity: 12, unit_label: 'invoices' }).includes('vague'));
  assert.ok(codes('The ledger was reconciled by the section').includes('passive'));
  assert.ok(codes('Food pantry shift').includes('no_verb'));
  assert.ok(codes('Reconciled ULOs').includes('outcome'));
  assert.ok(!codes('Reconciled ULOs', { result: 'all cleared' }).includes('outcome'));
  assert.ok(codes('Reconciled ULOs').includes('unmeasured'));
});

test('an entry with no area is placed by what it says, and says it was', () => {
  const lead = read('Trained 3 junior Marines on DAI', { quantity: 3, unit_label: 'Marines' });
  assert.equal(lead.area, 'Leadership');
  assert.equal(lead.areaInferred, true);
  assert.equal(lead.people, 3);
  assert.equal(read('Volunteered at the food pantry', { category: 'Volunteer Service' }).area, 'Individual Character');
  assert.equal(read('Reconciled 14 ULOs').area, M);
  // A tagged entry stays where it was tagged.
  assert.equal(read('Trained 3 Marines', { eval_area: M }).area, M);
});

test('money is written once, next to its count, the way an evaluation writes it', () => {
  assert.equal(dollars(48250, 'full'), '$48,250');
  assert.equal(dollars(6206.4, 'full'), '$6,206');
  assert.equal(dollars(118.38, 'full'), '$118.38');
  assert.equal(dollars(1_200_000, 'full'), '$1.2M');
  assert.equal(dollars(48250, 'compact'), '$48.3K');
  assert.ok(statesAmount('Deobligated $1.2 million in expired funds', 1_200_000));
  assert.ok(statesAmount('Reconciled 14 ULOs totaling $48,250', 48250));
  assert.ok(!statesAmount('Reviewed a $500 invoice batch', 12000));

  const ulo = read('Reconciled 14 ULOs in DAI', { quantity: 14, unit_label: 'ULOs', dollar_amount: 48250, dollar_type: 'reconciled', result: 'all cleared on the next report' });
  assert.equal(sentenceFor(ulo, 'full', 0), 'Reconciled 14 ULOs totaling $48,250 in DAI; all cleared on the next report.');
  assert.equal(sentenceFor(ulo, 'full', 1), 'Reconciled 14 ULOs worth $48,250 in DAI; all cleared on the next report.');
  assert.equal(sentenceFor(ulo, 'full', 0, 'fitrep'), 'Reconciled 14 ULOs totaling $48.3K in DAI; all cleared on the next report.');
  const umt = read('Cleared 4 2-Way UMTs on the Q4 report', { quantity: 4, unit_label: 'UMTs', dollar_amount: 6206.4, dollar_type: 'reconciled' });
  assert.equal(sentenceFor(umt, 'full', 0), 'Cleared 4 2-Way UMTs totaling $6,206 on the Q4 report.');
  const stated = read('Reconciled 14 ULOs totaling $48,250', { quantity: 14, unit_label: 'ULOs', dollar_amount: 48250 });
  assert.equal(sentenceFor(stated, 'full', 0).match(/48,250/g)?.length, 1);
  const reviewed = read('Reviewed 12 invoices', { quantity: 12, unit_label: 'invoices', dollar_amount: 2875, dollar_type: 'reviewed' });
  assert.match(sentenceFor(reviewed, 'full', 0), /covering \$2,875/);
});

test('a sentence comes out finished: plain characters, one space, punctuation where it belongs', () => {
  assert.equal(finish('reconciled 14 ULOs ;all cleared “on time” \u2014 early'), 'Reconciled 14 ULOs; all cleared "on time" - early.');
  assert.equal(finish('Reconciled $1,118.38 at 14:30'), 'Reconciled $1,118.38 at 14:30.');
  assert.equal(finish('reconciled the the ULOs'), 'Reconciled the ULOs.');
  // One word per kind of dollars, the same for every entry in a text; the seed picks the set, never the entry.
  assert.deepEqual(connectorFor('reconciled', true, 0), { word: 'totaling', tail: false });
  assert.deepEqual(connectorFor('saved', true, 0), { word: 'saving', tail: true });
  assert.deepEqual(connectorFor('reconciled', true, 7), connectorFor('reconciled', true, 1));
  assert.deepEqual(connectorFor('reconciled', true, Number.NaN), connectorFor('reconciled', true, 0));
});

const corpus = WRITER_CORPUS;

test('a number written out from one hundred up stays in words: "two hundred accounts" is never "2 hundred accounts"', () => {
  const text = (title: string) => composeNarrative([{ id: 'a', title, eval_area: M, date: '2026-11-21' }] as never, { limit: 1000, spellOut: false }).text;
  assert.equal(text('Corrected 9 ULOs across two hundred accounts'), 'MISSION: Corrected 9 ULOs across two hundred accounts.');
  assert.equal(text('Audited two hundred and five accounts'), 'MISSION: Audited two hundred and five accounts.');
  assert.equal(text('Issued twenty-five hundred rounds'), 'MISSION: Issued twenty-five hundred rounds.');
  assert.equal(text('Trained one thousand twenty Marines'), 'MISSION: Trained one thousand twenty Marines.');
  assert.equal(text('Counted forty thousand rounds'), 'MISSION: Counted forty thousand rounds.');
  assert.equal(text('Wrote two hundred-page guides'), 'MISSION: Wrote two hundred-page guides.');
  // Under one hundred a number in words is still a numeral, also after a figure in digits that ends in such a word.
  assert.equal(text('Briefed twelve analysts'), 'MISSION: Briefed 12 analysts.');
  assert.equal(text('Closed ninety-nine tickets'), 'MISSION: Closed 99 tickets.');
  assert.equal(text('Managed $3 million and twelve Marines'), 'MISSION: Managed $3 million and 12 Marines.');
  // The figures list traces no "2" the entry never said.
  const w = composeNarrative([{ id: 'a', title: 'Corrected 9 ULOs across two hundred accounts', eval_area: M, date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
  assert.deepEqual(ledgerOf(w.text, w.facts, [...w.sentences, ...w.left]).lines.map((l) => `${l.text}: ${l.how}`), ['9: entry']);
  // Tens and ones typed with a space are one number, as with a hyphen. Beside a scale word they stay in words: "two
  // hundred and twenty five" read "two hundred and twenty 5", and "twenty five hundred" read "20 five hundred".
  const figures = (title: string) => {
    const n = composeNarrative([{ id: 'a', title, eval_area: M, date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
    return [n.text, ...ledgerOf(n.text, n.facts, [...n.sentences, ...n.left]).lines.map((l) => `${l.text}: ${l.how}`)];
  };
  assert.deepEqual(figures('Audited two hundred and twenty five accounts'), ['MISSION: Audited two hundred and twenty five accounts.']);
  assert.deepEqual(figures('Issued twenty five hundred rounds'), ['MISSION: Issued twenty five hundred rounds.']);
  assert.deepEqual(figures('Counted twenty five thousand rounds'), ['MISSION: Counted twenty five thousand rounds.']);
  assert.deepEqual(figures('Trained one thousand twenty five Marines'), ['MISSION: Trained one thousand twenty five Marines.']);
  // Under one hundred they are one numeral: "twenty five tickets" read "20 5 tickets", and the list traced a 20 and a 5.
  assert.deepEqual(figures('Closed twenty five tickets'), ['MISSION: Closed 25 tickets.', '25: entry']);
  assert.deepEqual(figures('Briefed twenty one analysts'), ['MISSION: Briefed 21 analysts.', '21: entry']);
  assert.deepEqual(figures('Managed $3 million and twenty five Marines'), ['MISSION: Managed $3 million and 25 Marines.', '$3 million: entry', '25: entry']);
  // A ones word joined to the next word by a hyphen belongs to that word: twenty hikes of five miles.
  assert.deepEqual(figures('Ran twenty five-mile hikes'), ['MISSION: Ran 20 five-mile hikes.', '20: entry']);
  // With no word after it a number in words counts nothing, and is not cut in two.
  assert.deepEqual(figures('Closed all twenty five'), ['MISSION: Closed all twenty five.']);
});

test('an untagged entry is placed by its verb: work done for Marines is the billet\'s work, and Marines led or trained are led', () => {
  const placed = (title: string) => {
    const w = composeNarrative([{ id: 'a', title, date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
    return `${w.text.slice(0, w.text.indexOf(':'))}${w.facts[0].areaInferred ? '' : ', not inferred'}`;
  };
  // The people the work was done for were not led (the ranking says the same: "40 people", not "led or trained").
  for (const title of ['Processed travel claims for 40 Marines', 'Paid 212 Marines on time', 'Issued gear to 120 Marines', 'Coordinated transport for 85 Marines', 'Assisted 12 Marines with travel claims']) {
    assert.equal(placed(title), 'MISSION', title);
  }
  // A verb that leads, develops, cares for or addresses people points to Leadership, with or without a count.
  for (const title of ['Trained 6 Marines on DTS', 'Supervised 4 Marines during the audit', 'Mentored 2 junior Marines', 'Briefed 14 Marines on DTS', 'Counseled 3 Marines on their budgets']) {
    assert.equal(placed(title), 'LEADERSHIP', title);
  }
  // With no verb the writer knows, a count of people is all the words point to.
  assert.equal(placed('Range day for 40 Marines'), 'LEADERSHIP');
  // The same holds for a verb the lexicon does not list, which says nothing the writer can read, and for one the writer
  // supplies for a noun ("Brief to" is written "Delivered a brief to"), which is not the Marine's. Any verb placed
  // these under the billet's work.
  for (const title of ['Tutored 6 Marines for the ASVAB', 'Tutoring 6 Marines for the ASVAB', 'Brief to 14 Marines on DTS', 'Inventory for 40 Marines']) {
    assert.equal(placed(title), 'LEADERSHIP', title);
  }
  // Without a count of people such work is the billet's, and a verb the Marine wrote in another tense is still theirs.
  for (const title of ['Tutored for the ASVAB', 'Brief to the CO on DTS', 'Reconciling claims for 40 Marines']) assert.equal(placed(title), 'MISSION', title);
  // The attributes follow the same reading: Marines paid or issued gear are no evidence of leading subordinates, and
  // Marines counted after a verb the writer cannot read still are.
  const attributes = (title: string) => composeNarrative([{ id: 'a', title, date: '2026-11-21' }] as never, { limit: 1000, spellOut: false, track: 'fitrep' }).facts[0].attributes;
  for (const title of ['Paid 212 Marines on time', 'Processed travel claims for 40 Marines', 'Issued gear to 120 Marines']) assert.deepEqual(attributes(title), ['Performance'], title);
  for (const title of ['Tutored 6 Marines for the ASVAB', 'Brief to 14 Marines on DTS', 'Range day for 40 Marines']) assert.deepEqual(attributes(title), ['Performance', 'Leading Subordinates'], title);
  // A tag the Marine chose is never overruled.
  const tagged = composeNarrative([{ id: 'a', title: 'Processed travel claims for 40 Marines', eval_area: 'Leadership', date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
  assert.equal(tagged.text, 'LEADERSHIP: Processed travel claims for 40 Marines.');
  assert.equal(tagged.facts[0].areaInferred, false);
});

test('a sign before a figure keeps its meaning in the evaluation text: an amount in euros or pounds, a tolerance', () => {
  // "\u20ac1,200" read "1,200", a bare count, and "\u00b1$500" read "$500", an amount.
  assert.equal(plain('saved \u20ac1,200 and \u00a340 within \u00b1$500, \u00b15%'), 'saved EUR 1,200 and GBP 40 within +/-$500, +/-5%');
  assert.equal(plain('\u20ac 1,200'), 'EUR 1,200');
  assert.equal(plain(plain('\u20ac1,200 \u00b15')), plain('\u20ac1,200 \u00b15'));
  const w = composeNarrative([{ id: 'a', title: 'Reconciled 14 hotel folios', eval_area: M, quantity: 14, unit_label: 'folios', result: 'recovered \u20ac1,200 for the detachment', date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
  assert.equal(w.text, 'MISSION: Reconciled 14 hotel folios, recovering EUR 1,200 for the detachment.');
  // The PDF fonts draw these signs as themselves, so the other PDFs keep them.
  assert.equal(pdfText('\u20ac1,200 \u00a340 \u00b15'), '\u20ac1,200 \u00a340 \u00b15');
  // A sign typed after its figure keeps the figure apart from the code: "40\u20ac" read "40EUR", which is no figure.
  assert.equal(plain('recovered 40\u20ac.'), 'recovered 40 EUR.');
  assert.equal(plain('40\u20ac and 15 \u00a3 more, 3\u20ac50'), '40 EUR and 15 GBP more, 3 EUR 50');
  assert.equal(plain(plain('40\u20ac, 15 \u00a3.')), plain('40\u20ac, 15 \u00a3.'));
  // The figures list reads what the text now holds. A figure straight after "+/-" was skipped, and so was one before
  // its code: changed by hand, neither was traced to the entry nor named as not in the record.
  const t = composeNarrative([{ id: 'a', title: 'Reconciled 14 hotel folios', eval_area: M, quantity: 14, unit_label: 'folios', result: 'held variance within \u00b15% and recovered 40\u20ac', date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
  assert.equal(t.text, 'MISSION: Reconciled 14 hotel folios, holding variance within +/-5% and recovering 40 EUR.');
  const figures = (text: string) => ledgerOf(text, t.facts, [...t.sentences, ...t.left]).lines.map((l) => `${l.text}: ${l.how}`);
  assert.deepEqual(figures(t.text), ['14: entry', '5%: entry', '40: entry']);
  assert.deepEqual(figures(t.text.replace('+/-5%', '+/-9%').replace('40 EUR', '90 EUR')), ['14: entry', '9%: none', '90: none']);
  // The page reads an edit as typed and the server as it prints: both find the same figures.
  const typed = 'MISSION: Reconciled 14 hotel folios, holding variance within \u00b19% and recovering 90\u20ac.';
  assert.deepEqual(figures(typed), ['14: entry', '9%: none', '90: none']);
  assert.deepEqual(figures(printable(typed)), figures(typed));
  // A count after "+/-", and the second figure of an arrow that points back ("3<-22"), are read as the first is.
  const c = composeNarrative([{ id: 'a', title: 'Reconciled 14 hotel folios', eval_area: M, quantity: 14, unit_label: 'folios', result: 'cut errors to 5\u00b11 a week, from 3\u219022', date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
  assert.match(c.text, /5\+\/-1 a week, from 3<-22\.$/);
  assert.deepEqual(ledgerOf(c.text, c.facts, [...c.sentences, ...c.left]).lines.map((l) => `${l.text}: ${l.how}`), ['14: entry', '5: entry', '1: entry', '3: entry', '22: entry']);
  // A hyphen before a figure still joins it to what stands before: a range, a name, a negative.
  assert.deepEqual(ledgerOf('MISSION: Flew the F-18 for 3-5 days at -5 degrees.', [], []).lines.map((l) => l.text), []);
});

test('words pasted from a PDF keep their letters: a letter that joins two reads as both, in the evaluation and in every PDF', () => {
  // "fi", "ffi", "fl" and "ff" arrive as one letter each when copied out of a PDF. The opening verb lost it ("Veried 40
  // travel vouchers"), and the other PDFs printed a '?' in its place.
  const pasted = [
    { id: 'a', title: 'Veri\ufb01ed 40 travel vouchers and corrected 12', eval_area: M, result: 'no \ufb01ndings at the quarterly review', date: '2026-12-02' },
    { id: 'b', title: 'Certi\ufb01ed 22 invoices for the sta\ufb00 section', eval_area: M, quantity: 22, unit_label: 'certi\ufb01ed invoices', date: '2026-12-04' },
  ];
  const w = composeNarrative(pasted as never, { limit: 1000, spellOut: false });
  assert.match(w.text, /Verified 40 travel vouchers and corrected 12/);
  assert.match(w.text, /no findings at the quarterly review/);
  assert.match(w.text, /Certified 22 invoices for the staff section/);
  assert.equal(readEntry(pasted[0], { names: { mission: M, leadership: 'Leadership', character: 'Character', intellect: 'Intellect' }, areas: [M] }).verb?.past, 'verified');
  assert.equal(plain('Veri\ufb01ed the o\ufb03ce\u2019s \ufb01scal work\ufb02ow'), "Verified the office's fiscal workflow");
  assert.equal(pdfText('Veri\ufb01ed the o\ufb03ce\u2019s \ufb01scal work\ufb02ow; sta\ufb00 ba\ufb04ed'), 'Verified the office\u2019s fiscal workflow; staff baffled');
});

test('a character that sets words or figures apart is never dropped to nothing: an arrow, a tab, a special hyphen, a multiplication sign', () => {
  // A sign reads as the other PDFs print it. "22→3" was "223", and the figures list vouched for 223.
  assert.equal(plain('cut late vouchers from 22\u21923 a week'), 'cut late vouchers from 22->3 a week');
  assert.equal(plain('Briefed the S\u20114 on the year\u2011end 14\u2011day report'), 'Briefed the S-4 on the year-end 14-day report');
  assert.equal(plain('G\u20108 within the 14\u2212day window'), 'G-8 within the 14-day window');
  assert.equal(plain('\u226595% on time'), '>=95% on time');
  assert.equal(plain('Processed 3\u00d75 MIPRs and 4 \u00d7 6 cards'), 'Processed 3x5 MIPRs and 4 x 6 cards');
  // A tab and the other spaces are a space; a line break stays one, however it was typed.
  assert.equal(plain('Processed\t97\tMIPRs\t$1,250\tDAI'), 'Processed 97 MIPRs $1,250 DAI');
  assert.equal(plain('a\u2003b 40\u202fhours\r\nnext\rlast'), 'a b 40 hours\nnext\nlast');
  // Anything else that goes leaves a space between the letters or digits it stood between. A footnote mark is set off
  // from its figure, a character that takes no room leaves none, and a bullet glyph takes its spacing with it.
  assert.equal(plain('done\u2705now 22\u21d23 14\u00b9 ULOs'), 'done now 22 3 14^1 ULOs');
  assert.equal(plain('re\u200bconciled re\u00adconciled'), 'reconciled reconciled');
  assert.equal(plain('\u2022\tReconciled 14 ULOs\n\u2022\tTrained 6 Marines'), 'Reconciled 14 ULOs\nTrained 6 Marines');
  // A letter with a plain form takes it, so a name is not cut in two.
  assert.equal(plain('S\u00f8ren Stra\u00dfe \u0141ukasz'), 'Soren Strasse Lukasz');
  // A sign struck through never reads as the sign it negates: "\u226e" read "<", and "=" struck through read "=".
  assert.equal(plain('a \u226e b \u226f c \u2270 d, e =\u0338 f \u2260 g, h <\u0338 i, a\u0338, 10\u03380'), 'a b c d, e != f != g, h i, a, 100');
  // A raised minus stays the sign of the figure raised after it ("10\u207b\u2074" read "10 4"), and a figure written
  // below the line after a figure is set off from it ("1010\u2082" read "10102").
  assert.equal(plain('10\u207b\u2074 and 10\u207b\u00b9, m s\u207b\u00b9, 1010\u2082, H\u2082O'), '10^-4 and 10^-1, m s^-1, 1010_2, H2O');
  for (const text of ['a \u226e b', '10\u207b\u2074', '1010\u2082', 'e =\u0338 f']) assert.equal(plain(plain(text)), plain(text));
  // What read right before still does, and reading a plain text again changes nothing.
  assert.equal(plain('r\u00e9sum\u00e9 1\u00bd \u201cquoted\u201d \u2013 \u2026 40\u00a0hours'), 'resume 1 1/2 "quoted" - ... 40 hours');
  for (const text of ['22\u21923', 'a\tb', '\u2022\tx', '3\u00d75', '14\u00b9']) assert.equal(plain(plain(text)), plain(text));
  // One table: a character with a plain form reads the same here and in the other PDFs.
  for (const [ch, as] of Object.entries(PLAIN_FORMS)) {
    assert.equal(plain(`a${ch}b`), `a${as}b`, `U+${ch.codePointAt(0)!.toString(16)} in the evaluation`);
    assert.equal(pdfText(`a${ch}b`), `a${as}b`, `U+${ch.codePointAt(0)!.toString(16)} in a PDF`);
  }

  // The whole way: the sentence keeps both figures apart, the ledger vouches for no joined one, and the limit is
  // counted on the plain text.
  const entry = { id: 'a', title: 'Trained 6 Marines on DTS', eval_area: 'Leadership', quantity: 6, unit_label: 'Marines', result: 'cut late vouchers from 22\u21923 a week', date: '2026-11-21' };
  const w = composeNarrative([entry] as never, { limit: 1000, spellOut: false });
  assert.equal(w.text, 'LEADERSHIP: Trained 6 Marines on DTS, cutting late vouchers from 22->3 a week.');
  assert.equal(w.length, w.text.length);
  const figures = (text: string) => ledgerOf(text, w.facts, [...w.sentences, ...w.left]).lines.map((l) => `${l.text}: ${l.how}`);
  assert.ok(!figures(w.text).some((f) => f.startsWith('223')), figures(w.text).join(', '));
  const titled = composeNarrative([{ id: 'b', title: 'Briefed the S\u20114 on the year\u2011end 14\u2011day report', eval_area: M, date: '2026-11-21' }] as never, { limit: 1000, spellOut: false });
  assert.equal(titled.text, 'MISSION: Briefed the S-4 on the year-end 14-day report.');
  // An edit pasted from a spreadsheet: the page reads the text as typed and the server reads it as it prints, and
  // both find the same figures.
  const paste = '1.\tTrained 6 Marines on DTS.\nProcessed\t97\tMIPRs\t$1,250\tDAI';
  assert.equal(printable(paste), '1. Trained 6 Marines on DTS.\nProcessed 97 MIPRs $1,250 DAI');
  assert.deepEqual(figures(printable(paste)), figures(paste));
  // The number of the list item is no figure.
  assert.deepEqual(figures(paste), ['6: entry', '97: none', '$1,250: none']);
});

test('the narrative covers every area before any gets a second sentence, and stays inside the limit', () => {
  for (const limit of [300, 500, 1000, 2000]) {
    const n = writeNarrative(corpus, opts({ limit }));
    assert.ok(n.fits && n.length <= limit, `${limit}: ${n.length}`);
    assert.equal(n.text.length, n.length);
    for (const label of ['CHARACTER:', 'MISSION:', 'LEADERSHIP:']) if (limit >= 500) assert.ok(n.text.includes(label), `${limit} lacks ${label}`);
    assert.ok(!/\bI\b|\bmy\b/i.test(n.text), 'no first person');
    assert.ok(!/\s{2}|\.\.|;\s*\./.test(n.text), n.text);
    // Every sentence names the entries it came from, and every entry is either written, totalled or offered back.
    for (const s of n.sentences) assert.ok(s.kind === 'summary' || s.sources.length, s.text);
    const accounted = new Set([...n.sentences.flatMap((s) => s.covers), ...n.left.flatMap((s) => s.covers)]);
    for (const e of corpus) assert.ok(accounted.has(e.id), `${e.id} lost at ${limit}`);
  }
});

test('the same work is always one total, said once, and the outcome it keeps is one that was stated', () => {
  const n = writeNarrative(corpus, opts({ limit: 1000 }));
  const total = n.sentences.find((s) => s.kind === 'group');
  assert.ok(total, n.text);
  assert.match(total!.text, /^Reconciled 45 ULOs (worth|totaling|valued at) \$90,750, including 14 in DAI: all cleared on the next report\.$/);
  assert.doesNotMatch(n.text, /across \d+ actions/);
  assert.deepEqual([...total!.sources].sort(), ['a2', 'a3', 'a8']);
});

test('case work from the histories is credited in the mission area', () => {
  const n = writeNarrative(corpus, opts({ casework: { researched: 39, verified: 66, resolved: 33, procedures: ['2-Way UMT', 'OCMT'] } }));
  const credit = n.sentences.find((s) => s.kind === 'casework');
  assert.equal(credit?.text, 'Researched 39 documents (2-Way UMT, OCMT); recorded 66 verified outcomes and resolved 33 documents.');
  assert.equal(credit?.area, M);
});

test('a pinned sentence is kept and an excluded one is not, and another seed rewords without changing a fact', () => {
  const base = writeNarrative(corpus, opts({ limit: 400 }));
  const left = base.left[0];
  assert.ok(left);
  const pinned = writeNarrative(corpus, opts({ limit: 400, pin: [left.key] }));
  assert.ok(pinned.sentences.some((s) => s.key === left.key && s.pinned));
  const first = base.sentences.find((s) => s.kind === 'entry')!;
  const without = writeNarrative(corpus, opts({ limit: 400, exclude: [first.key] }));
  assert.ok(!without.sentences.some((s) => s.covers.includes(first.key)));
  const figures = (t: string) => (t.match(/\$?[\d,.]+[KMB]?/g) || []).sort();
  const a = writeNarrative(corpus, opts({ seed: 1 }));
  const b = writeNarrative(corpus, opts({ seed: 2 }));
  assert.deepEqual(figures(a.text), figures(b.text));
  assert.deepEqual(writeNarrative(corpus, opts({ seed: 1 })).text, a.text, 'the same seed writes the same text');
});

test('work that differs only by a quarter or a percentage is written twice, and what the Marine keeps is always written', () => {
  const brief = (id: string, who: string, quarter: string, pct: string, date: string) => ({ id, title: `Briefed the ${who} on ${quarter} obligations`, result: `${pct}% obligated`, eval_area: M, date });
  const quarters = writeNarrative([brief('q1', 'CO', 'Q1', '98', '2026-01-08'), brief('q2', 'CO', 'Q2', '99', '2026-04-08')], opts());
  assert.match(quarters.text, /Q1 obligations/);
  assert.match(quarters.text, /Q2 obligations/);
  assert.deepEqual(quarters.left, []);
  // The same words and the same figures are still one sentence, said once: the briefing to the XO reads as the CO's.
  const pair = [brief('co', 'CO', 'Q1', '98', '2026-01-08'), brief('xo', 'XO', 'Q1', '98', '2026-01-15')];
  assert.equal(writeNarrative(pair, opts()).sentences.length, 1);
  // Until the Marine keeps both. One kept beside one that is not leaves the kept one in.
  assert.deepEqual(writeNarrative(pair, opts({ pin: ['co', 'xo'] })).sentences.map((s) => s.key).sort(), ['co', 'xo']);
  for (const id of ['co', 'xo']) assert.deepEqual(writeNarrative(pair, opts({ pin: [id] })).sentences.map((s) => s.key), [id]);
});

test('the review grades the writing and names the entries that would fix it', () => {
  const n = writeNarrative(corpus, opts());
  assert.ok(n.review.score > 0 && n.review.score <= 100);
  assert.equal(n.review.parts.reduce((t, p) => t + p.of, 0), 100);
  const outcome = n.review.findings.find((f) => f.id.startsWith('outcome:'));
  assert.ok(outcome?.sources?.length, 'a missing outcome points at its entry');
  assert.ok(n.review.findings.some((f) => f.id.startsWith('weak_verb:') && f.sources?.includes('a9')));
  const thin = writeNarrative([{ id: 'z', title: 'Reconciled 4 ULOs', quantity: 4, unit_label: 'ULOs', eval_area: M }], opts());
  assert.ok(thin.review.findings.some((f) => f.id === 'empty:Leadership' && f.action?.kind === 'log'));
  assert.ok(thin.review.score < n.review.score);
  assert.equal(writeNarrative([], opts()).review.grade, 'Empty');
});

const typedOnly = { sentences: [], facts: [], limit: 1000 };
const jepesEdit = configFor('jepes');

test('text edited by hand is reviewed from its words', () => {
  const r = reviewEdit('MISSION: I helped reconcile several ULOs. The ledger was reconciled on time.', typedOnly, jepesEdit);
  const ids = r.findings.map((f) => f.id);
  assert.ok(ids.includes('first') && ids.some((id) => id.startsWith('vague:')) && ids.some((id) => id.startsWith('passive:')), ids.join(', '));
  assert.ok(reviewEdit('x'.repeat(1100), typedOnly, jepesEdit).findings.some((f) => f.id === 'over'));
});

test('whatever is logged, the narrative is well-formed text inside its limit', () => {
  let state = 7;
  const rand = () => { state = (state * 1103515245 + 12345) % 2 ** 31; return state / 2 ** 31; };
  const words = ['reconciled', 'Processing', 'I', 'my', 'several', 'ULOs', 'Marines', '$4,000', '14', 'in', 'DAI', 'the', 'was', 'helped', 'brief', 'of', '\u2014', '“quoted”', 'km', '', '  ', ';', 'résumé'];
  const units = ['ULOs', 'Marines', 'hours', 'km', '%', '', 'points', 'MIPRs'];
  for (let run = 0; run < 150; run += 1) {
    const entries = Array.from({ length: Math.floor(rand() * 25) }, (_, i) => ({
      id: `e${i}`,
      title: Array.from({ length: Math.floor(rand() * 12) }, () => words[Math.floor(rand() * words.length)]).join(' '),
      quantity: rand() < 0.6 ? Math.floor(rand() * 500) : null,
      unit_label: units[Math.floor(rand() * units.length)],
      dollar_amount: rand() < 0.4 ? Math.round(rand() * 2e6 * 100) / 100 : null,
      dollar_type: rand() < 0.5 ? 'reconciled' : 'reviewed',
      result: rand() < 0.5 ? 'which resulted in zero errors' : null,
      eval_area: [M, 'Leadership', 'Individual Character', null, 'Unassigned'][Math.floor(rand() * 5)],
    }));
    const limit = [200, 500, 1000][run % 3];
    const n = writeNarrative(entries, opts({ limit, seed: run }));
    assert.ok(n.length <= limit, `run ${run}: ${n.length} > ${limit}`);
    assert.ok(!/undefined|null|NaN|\[object/.test(n.text), n.text);
    assert.ok(!/\s{2}/.test(n.text), n.text);
    assert.ok(/^[\x20-\x7e]*$/.test(n.text.replace(/é/g, 'e')), `plain characters: ${n.text}`);
    for (const s of n.sentences) assert.match(s.text, /[.!?]$/);
    // The bullet checks that hold whatever the words: parentheses, joins, figures, the period, plain text. Words with
    // no verb are the review's to flag, so the opener is not held here; the limit is the text's, above.
    const structural = checkNarrative(n, entries).filter((b) => !/past-tense opener|: limit/.test(b));
    assert.deepEqual(structural, [], `run ${run}: ${n.text}`);
  }
});

test('bullets follow MCO 1616.1 Appendix E: a heading per command input line, a dash, a verb, the result', async () => {
  const { narrativeConfig } = await import('../../shared/evaluation.ts');
  const cfg = narrativeConfig('jepes');
  const n = writeNarrative(corpus, { ...cfg, format: 'bullets', spellOut: false });
  const lines = n.text.split('\n');
  assert.deepEqual(lines.filter((l) => !l.startsWith('-')), ['Individual Character', 'MOS and/or Mission Accomplishment', 'Leadership']);
  for (const l of lines.filter((x) => x.startsWith('-'))) assert.match(l, /^-[A-Z][a-z]+ .*\.$/, l);
  assert.ok(n.length <= cfg.limit);
  // A measured outcome reads as the order's examples do: "…, resulting in 100% mission readiness."
  const m = writeNarrative([{ id: 'r', title: 'Performed corrective maintenance on 75 aircraft', quantity: 75, unit_label: 'aircraft', result: '100% mission readiness', eval_area: M }], { ...cfg, format: 'bullets' });
  assert.match(m.text, /-Performed corrective maintenance on 75 aircraft, resulting in 100% mission readiness\./);
});

test('acronyms are spelled out once, where they first appear outside parentheses', async () => {
  const { spellOut } = await import('../../shared/writer/realize.ts');
  assert.deepEqual(spellOut(['Researched 3 documents (2-Way UMT).', 'Reconciled 14 ULOs in DAI.', 'Cleared 4 UMTs and 2 ULOs.']), [
    'Researched 3 documents (2-Way UMT).',
    'Reconciled 14 unliquidated obligations (ULOs) in the Defense Agencies Initiative (DAI).',
    'Cleared 4 unmatched transactions (UMTs) and 2 ULOs.',
  ]);
  // The article goes with the words read; a name keeps the acronym; a possessive is a first use like any other.
  assert.deepEqual(spellOut(['Built a UMT tracker in Excel.', 'Mentored an NCO through the course.', 'Studied for the Staff SNCO Career Course.', 'Counseled the MIPR\'s owner.']), [
    'Built an unmatched transaction (UMT) tracker in Excel.',
    'Mentored a noncommissioned officer (NCO) through the course.',
    'Studied for the Staff SNCO Career Course.',
    'Counseled the military interdepartmental purchase request\'s (MIPR\'s) owner.',
  ]);
  // Spelling out costs characters, and the plan pays for them inside the limit.
  const n = writeNarrative(corpus, opts({ limit: 600, spellOut: true }));
  assert.ok(n.length <= 600 && /unliquidated obligations \(ULOs\)/.test(n.text), n.text);
  const off = writeNarrative(corpus, opts({ spellOut: false }));
  assert.ok(off.review.findings.some((f) => f.id === 'acronyms' && f.cite === 'MCO 1616.1, App. E'));
});

test('required annual training is held back with the rule, and can still be kept', () => {
  const entries = [...corpus, { id: 'cyber', title: 'Completed annual Cyber Awareness training', eval_area: 'Individual Character' }];
  const n = writeNarrative(entries, opts());
  assert.ok(!/Cyber Awareness/.test(n.text));
  assert.equal(n.held[0]?.key, 'cyber');
  assert.match(n.held[0].reason, /MCO 1616\.1, Appendix E/);
  assert.ok(n.review.findings.some((f) => f.id === 'held:cyber' && f.basis === 'order'));
  const kept = writeNarrative(entries, opts({ pin: ['cyber'] }));
  assert.match(kept.text, /Cyber Awareness/);
  assert.equal(kept.held.length, 0);
});

test('only completing required training is held: the reserve’s Annual Training, and training run for others, are billet work', () => {
  const heldOf = (title: string, result?: string) => read(title, result ? { result } : {}).held?.reason ?? null;
  // Meeting the requirement: held, with the order.
  for (const title of ['Completed annual Cyber Awareness training', 'Completed annual SAPR training', 'Remained current on all annual training', 'Completed Annual Training Requirements', 'Completed Antiterrorism Level I awareness training']) {
    assert.match(heldOf(title) ?? '', /Appendix E/, title);
  }
  // The two weeks a reserve unit trains together, and what was done in them.
  for (const title of ['Planned the battalion’s Annual Training exercise at Camp Lejeune for 400 Marines', 'Managed the $1.2M Annual Training budget', 'During Annual Training, reconciled 40 ULOs in DAI', 'Reconciled 30 ULOs during the AT period', 'Completed Annual Training at Camp Pendleton with the battalion']) {
    assert.equal(heldOf(title), null, title);
  }
  // Training delivered, run or tracked for others, and the duties held for it.
  for (const title of ['Delivered OPSEC training to 120 Marines', 'Served as SAPR Victim Advocate for 300 Marines', 'Antiterrorism Officer: inspected 12 sites', 'Led a suicide prevention stand-down for 300 Marines', 'Tracked required training for 40 Marines']) {
    assert.equal(heldOf(title), null, title);
  }
  assert.equal(heldOf('Built a training schedule in MCTIMS', 'every Marine current on annual training'), null);
  // In the text, the Annual Training work is written; the course completed is not.
  const n = writeNarrative([...corpus,
    { id: 'at', title: 'Managed the $1.2M Annual Training budget', quantity: 1, eval_area: M, result: 'closed with $40K returned' },
    { id: 'cyber', title: 'Completed annual Cyber Awareness training', eval_area: 'Individual Character' },
  ], opts());
  assert.match(n.text, /Annual Training budget/);
  assert.deepEqual(n.held.map((h) => h.key), ['cyber']);
});

test('an outcome dated in May is not a prediction, and one that may come is', () => {
  const predicted = (result: string) => read('Reconciled 14 ULOs', { result }).issues.some((i) => i.code === 'speculative');
  for (const r of ['all cleared by 31 May', 'May 31 deadline met', 'cleared in May 2026', 'every voucher paid in May', 'closed on 4 may', 'ALL CLEARED BY 31 MAY', 'EVERY VOUCHER PAID IN MAY']) assert.equal(predicted(r), false, r);
  for (const r of ['may save hours next year', 'May save hours next year', 'the other 12 may clear next month', 'the tracker we put in may save a day', 'all cleared by 31 May; the rest may clear in June', 'Will cut the review in May', 'the report COULD close by 31 May']) assert.equal(predicted(r), true, r);
});

test('ratings, clichés, predictions and the reporting senior’s judgments are flagged, with what each rests on', () => {
  const entries = [
    { id: 's', title: 'Outstanding work reconciling 12 ULOs', quantity: 12, unit_label: 'ULOs', result: 'which will save hours next year', eval_area: M },
    { id: 'c', title: 'Served as a team player on the FY close', eval_area: M },
    { id: 'j', title: 'Ranked #1 of 12 LCpls in the section', eval_area: M },
    { id: 'h', title: 'Helped the section clear UMTs', eval_area: M },
  ];
  const fitrep = writeNarrative(entries, opts({ track: 'fitrep' }));
  const f = (id: string) => fitrep.review.findings.find((x) => x.id === id);
  assert.equal(f('superlative:s')?.basis, 'order');
  assert.equal(f('speculative:s')?.cite, 'FITREP Section C');
  assert.equal(f('cliche:c')?.cite, 'Marine Corps Gazette');
  assert.ok(f('rs_judgment:j'));
  // "Helped" is a preference, and says so.
  assert.equal(f('weak_verb:h')?.basis, 'style');
  assert.match(f('weak_verb:h')!.detail!, /not a rule/);
  // Praise adverbs go like other filler; the claim stays.
  assert.equal(clauseOf(read('Meticulously reconciled 14 ULOs')), 'Reconciled 14 ULOs');
  const typed = reviewEdit('Promote ahead of peers. Outstanding Marine and a valued asset.', typedOnly, jepesEdit);
  assert.ok(['rs_judgment:', 'superlative:', 'cliche:'].every((id) => typed.findings.some((x) => x.id.startsWith(id))), typed.findings.map((x) => x.id).join(', '));
});

test('FITREP input is drafted as Section C reads: one list of dash bullets, section by section, at 1,232 characters', async () => {
  const { narrativeConfig } = await import('../../shared/evaluation.ts');
  const cfg = narrativeConfig('fitrep');
  assert.equal(cfg.limit, 1232);
  const n = writeNarrative(corpus.map((e) => ({ ...e, eval_area: e.eval_area === M ? 'Mission Accomplishment' : e.eval_area })), { ...cfg, format: 'bullets' });
  assert.ok(n.length <= 1232);
  // No headings to spend characters on: every line is a bullet, Mission Accomplishment's first.
  assert.ok(n.text.split('\n').every((line) => line.startsWith('-')), n.text);
  assert.equal(n.sentences[0].area, 'Mission Accomplishment');
  const para = writeNarrative(corpus.map((e) => ({ ...e, eval_area: e.eval_area === M ? 'Mission Accomplishment' : e.eval_area })), { ...cfg, format: 'paragraph' });
  assert.doesNotMatch(para.text, /MISSION:|LEADERSHIP:/);

  // PME and community involvement have blocks of their own on the MRO worksheet; they are routed there, not faulted.
  const routed = writeNarrative([
    { id: 'p', title: 'Completed the SNCO Academy Advanced Course DEP', category: 'Training & PME', result: 'Graduated with a 92 average.' },
    { id: 'v', title: 'Volunteered 12 hours at the base food pantry', category: 'Volunteer Service', quantity: 12, unit_label: 'hours' },
    { id: 'r', title: 'Reconciled 30 ULOs in DAI', quantity: 30, unit_label: 'ULOs', result: 'All cleared on the next report.' },
  ], { ...cfg, format: 'bullets' });
  assert.deepEqual(routed.held.map((h) => [h.key, h.route]), [['p', 'pme'], ['v', 'other']]);
  assert.ok(!routed.review.findings.some((f) => f.id.startsWith('held:')), 'a routed entry is not a finding');
  // The JEPES order is not cited on FITREP input.
  const annual = readEntry({ id: 'a', title: 'Completed annual Cyber Awareness training' }, { names: cfg.names, areas: cfg.areas, track: 'fitrep' });
  assert.equal(annual.held?.basis, 'style');
  assert.equal(annual.held?.cite, undefined);
});

test('what real entries throw at it: work in progress, a first person it cannot remove, an outcome that repeats the title', () => {
  const entries = [
    { id: 'wip', title: 'working on getting my license for the 7 ton', eval_area: M },
    { id: 'me', title: 'Outstanding performance during the field op', result: 'my squad leader said I was a valued asset', eval_area: M },
    { id: 'cert', title: 'Hazmat certification', result: 'certified', eval_area: M },
    { id: 'gpa', title: 'Earned my associates degree in business', result: '3.8 GPA', eval_area: 'Individual Character' },
    { id: 'pfc', title: 'Trained the new PFC on unit diary entries', quantity: 1, unit_label: 'Marines', eval_area: 'Leadership' },
    { id: 'keys', title: 'Responsible for the armory keys', eval_area: 'Individual Character' },
    { id: 'phase', title: 'Completed Corporals Course Phase I', result: 'graduated in the top third', eval_area: 'Individual Character' },
  ];
  const n = writeNarrative(entries, opts({ format: 'bullets' }));
  const held = Object.fromEntries(n.held.map((h) => [h.key, h]));
  assert.match(held.wip.reason, /in progress/);
  assert.equal(held.wip.basis, 'style');
  assert.match(held.me.reason, /“I”/);
  assert.ok(!held.phase, '"Phase I" is not a first person');
  assert.ok(!/Completed (?:working|outstanding|hazmat)/i.test(n.text), 'no verb is invented');
  assert.match(n.text, /-Earned associates degree in business, with a 3\.8 GPA\./);
  assert.match(n.text, /-Trained the new PFC on unit diary entries\./);
  assert.ok(!/certified\./.test(n.text), 'an outcome that only repeats the title is dropped');
  assert.ok(!/armory keys/.test(n.text), 'a billet statement does not fill a line on its own');
  assert.match(n.text, /-Completed Corporals Course Phase I; graduated in the top third\./);
});

test('"I MEF" is a command and "mine" can be a thing in the ground: neither is the first person', () => {
  const ulos = { quantity: 14, unit_label: 'ULOs', dollar_amount: 48250, dollar_type: 'reconciled', eval_area: M };
  for (const entry of [{ id: 'm', title: 'Reconciled 14 ULOs for I MEF', ...ulos }, { id: 'm', title: 'Reconciled 14 ULOs', organization: 'I MEF', ...ulos }]) {
    assert.equal(readEntry(entry, { names, areas }).held, null, entry.title);
    const n = writeNarrative([entry], opts({ format: 'bullets' }));
    assert.match(n.text, /-Reconciled 14 ULOs totaling \$48,250 for I MEF\./);
    // The same words typed by hand are not the first person either.
    assert.ok(!reviewEdit(`${n.text}\n-Sent the closeout to I MHG.`, n, configFor('jepes')).findings.some((f) => f.id === 'first'));
  }
  assert.equal(clauseOf(read('I MEF ULO report delivered')), 'I MEF ULO report delivered');
  assert.equal(read('Briefed the G-8', { result: 'adopted by I Marine Expeditionary Force' }).held, null);
  assert.ok(!read('Briefed the G-8', { result: 'adopted by I MEF' }).issues.some((i) => i.code === 'first_person'));
  for (const t of ['Taught mine detection to 12 Marines', 'Taught 6 hours of mine detection', 'Located 1 mine on the route']) assert.equal(read(t).held, null, t);
  // The Marine speaking is still held, or taken out, wherever the "I" or the "mine" stands.
  for (const [t, result] of [['Cleared the backlog', 'the CO said I met the deadline'], ['Rebuilt a tracker of mine', ''], ['Fixed the tracker', 'the design was mine']]) assert.match(read(t, { result }).held?.reason ?? '', /“I”/, `${t}; ${result}`);
  assert.equal(clauseOf(read('I reconciled 14 ULOs')), 'Reconciled 14 ULOs');
  assert.ok(reviewEdit('-I reconciled 14 ULOs for I MEF.', { sentences: [], facts: [], limit: 1000 }, configFor('jepes')).findings.some((f) => f.id === 'first'));
});

test('typing as it comes: capitals, a second sentence, symbols, number words, the same entry twice, an old award', async () => {
  const { tidy } = await import('../../shared/writer/facts.ts');
  assert.equal(tidy('RECONCILED 40 ULOS IN DAI').text, 'Reconciled 40 ULOs in DAI');
  // A Roman numeral keeps its capitals, and so does the Marine speaking, which the writer then takes out or holds.
  assert.equal(tidy('COMPLETED PHASE II OF THE MOVE TO III MEF').text, 'Completed Phase II of the move to III MEF');
  assert.equal(tidy('LED PHASE IV PLANNING FOR I MEF').text, 'Led Phase IV planning for I MEF');
  assert.equal(tidy('PASSED THE LEVEL I-B INSPECTION IN THE FIRST PHASE').text, 'Passed the Level I-B inspection in the first phase');
  assert.equal(tidy('YESTERDAY I BRIEFED THE CO').text, 'Yesterday I briefed the CO');
  // The "I" that numbers a name is not the Marine, so the entry is written as it would be from ordinary case.
  const heldFor = (title: string) => writeNarrative([{ id: 'one', title, eval_area: M, date: '2026-09-01' }], opts({ format: 'bullets' }));
  for (const [title, written] of [
    ['COMPLETED PHASE I OF THE MOVE', 'Completed Phase I of the move'],
    ['BRIEFED THE I MARINE EXPEDITIONARY FORCE STAFF', 'Briefed the I Marine Expeditionary Force staff'],
    ['DELIVERED THE REPORT TO I MHG', 'Delivered the report to I MHG'],
    ['PASSED THE LEVEL I INSPECTION', 'Passed the Level I inspection'],
    ['COMPLETED THE MIGRATION (PHASE I) ON TIME', 'Completed the migration (Phase I) on time'],
    ['COMPLETED PHASE I, TRAINED 12 MARINES', 'Completed Phase I, trained 12 Marines'],
    ['CLOSED THE MOVE. PHASE I DONE EARLY', 'Closed the move; Phase I done early'],
    ['BALANCED THE CLASS I ACCOUNT', 'Balanced the Class I account'],
    ['BRIEFED THE PHASE I LEAD', 'Briefed the Phase I lead'],
    ['BRIEFED THE PHASE I UPDATE', 'Briefed the Phase I update'],
    ['COMPLETED THE PHASE I LAUNCH ON TIME', 'Completed the Phase I launch on time'],
    ['COORDINATED CLASS I SUPPORT FOR 200 MARINES', 'Coordinated Class I support for 200 Marines'],
    ['BALANCED THE CLASS I SUPPLY ACCOUNT', 'Balanced the Class I supply account'],
    ['SUBMITTED THE CLASS I WEEKLY REPORT', 'Submitted the Class I weekly report'],
    ['COMPLETED PHASE I EARLY', 'Completed Phase I early'],
  ]) {
    const draft = heldFor(title);
    assert.deepEqual([draft.held.map((h) => h.reason), draft.text.includes(`-${written}`)], [[], true], `${title}: ${draft.text}`);
    assert.ok(!reviewEdit(`-${written}.`, { sentences: [], facts: [], limit: 1000 }, configFor('jepes')).findings.some((f) => f.id === 'first'), `${written}: not taken for first person when it is edited`);
  }
  for (const title of ['CLEARED THE BACKLOG AND THE CO SAID I MET THE DEADLINE', 'IMPROVED THE CLASS I TAUGHT', 'REWROTE THE COURSE I THEN RAN FOR 12 MARINES', 'UPDATED THE SECTION I PERSONALLY MANAGED',
    'TRAINED THE SECTION I LEAD ON DTS', 'IMPROVED THE CLASS I TEACH', 'UPDATED THE COURSE I RUN', 'REORGANIZED THE PHASE I MANAGE', 'TRAINED THE SECTION I BELONG TO',
    'TRAINED THE SECTION I SUPPORT', 'TRAINED THE SECTION I SUPPLY', 'IMPROVED THE COURSE I LAUNCH', 'REORGANIZED THE ECHELON I COMMAND']) {
    assert.match(heldFor(title).held[0]?.reason ?? '', /^Still says “I” or “me”/, `${title}: the Marine speaking is still held`);
  }
  // Typed in ordinary case, the word has its capital from opening the sentence or the outcome: it says nothing of a number.
  const outcome = (result: string) => writeNarrative([{ id: 'one', title: 'Trained 12 Marines', result, eval_area: M, date: '2026-09-01' }], opts({ format: 'bullets' }));
  const flagged = (text: string) => reviewEdit(`-${text}.`, { sentences: [], facts: [], limit: 1000 }, configFor('jepes')).findings.find((f) => f.id === 'first')?.title;
  for (const result of ['Class I taught passed at 96 percent', 'Section I lead cleared 40 ULOs', 'Section I was leading cleared 40 ULOs']) {
    assert.match(outcome(result).held[0]?.reason ?? '', /^Still says “I” or “me”/, result);
  }
  assert.match(heldFor('Built the lesson plan. Class I taught passed at 96 percent').held[0]?.reason ?? '', /^Still says “I” or “me”/);
  assert.equal(flagged('Trained 12 Marines; Class I taught passed at 96 percent'), '“Class I taught”: evaluation writing leaves out the first person');
  for (const result of ['Class I arrived on time', 'Class I was issued to 400 Marines', 'Section I met every deadline', 'Class I support began on time', 'Phase I ran on time']) {
    const draft = outcome(result);
    assert.deepEqual([draft.held.map((h) => h.reason), draft.text.includes(result), flagged(`Trained 12 Marines; ${result}`)], [[], true, undefined], `${result}: ${draft.text}`);
  }
  assert.match(writeNarrative([{ id: 'one', title: 'Completed Section I', result: 'Cleared 40 ULOs', eval_area: M, date: '2026-09-01' }], opts({ format: 'bullets' })).text, /-Completed Section I, clearing 40 ULOs\./);
  assert.equal(tidy('Built the tracker. Also trained the section on it.').text, 'Built the tracker; also trained the section on it.');
  assert.equal(tidy('Deobligated $2.5M in expired funds!!! 🚚').text, 'Deobligated $2.5M in expired funds');
  assert.equal(tidy('processed twelve MIPRs for the G-8', { numerals: true }).text, 'processed 12 MIPRs for the G-8');
  assert.equal(tidy('zero rejects', { numerals: true }).text, 'zero rejects');
  const entries = [
    { id: 'caps', title: 'RECONCILED 40 ULOS IN DAI', quantity: 40, unit_label: 'ULOS', result: 'ALL CLEARED', eval_area: M, date: '2026-09-01' },
    { id: 'same', title: 'Reconciled 40 ULOs in DAI', quantity: 40, unit_label: 'ULOs', result: 'all cleared', eval_area: M, date: '2026-09-01' },
    { id: 'award', title: "Received a Certificate of Commendation for actions during last year's deployment", eval_area: 'Individual Character' },
    { id: 'bare', title: 'Mentored', quantity: 2, unit_label: 'Marines', eval_area: 'Leadership' },
    { id: 'cents', title: 'Corrected 150.25 in misposted charges', dollar_amount: 150.25, dollar_type: 'reconciled', eval_area: M },
  ];
  const n = writeNarrative(entries, opts({ format: 'bullets' }));
  assert.match(n.text, /-Reconciled 40 ULOs in DAI; all cleared\./);
  assert.ok(!/80 ULOs|across 2 actions/.test(n.text), 'a duplicate is not counted twice');
  assert.match(n.held.find((h) => h.key === 'same')!.reason, /logged twice/);
  assert.match(n.held.find((h) => h.key === 'award')!.reason, /previous reporting period/);
  assert.match(n.text, /-Mentored 2 Marines\./);
  assert.equal(n.text.match(/150\.25/g)?.length, 1, 'an amount typed bare is not written again');
  assert.ok(/^[\x20-\x7e\n]*$/.test(n.text));
});

test('an entry is coached while it is typed with the reviewer’s own notes, most useful first', async () => {
  const { coachEntry } = await import('../../shared/writer/coach.ts');
  const weak = coachEntry({ title: 'I helped the section with several ULOs' });
  assert.equal(weak.bullet, 'Helped the section with several ULOs.');
  assert.deepEqual(weak.notes.map((n) => n.code), ['outcome', 'vague', 'weak_verb']);
  const annual = coachEntry({ title: 'Completed annual SAPR training' });
  assert.match(annual.held!, /Appendix E/);
  const strong = coachEntry({ title: 'Reconciled 14 ULOs in DAI', quantity: 14, unit_label: 'ULOs', result: 'all cleared on the next report', eval_area: M });
  assert.deepEqual(strong.notes, []);
});

test('a FITREP entry is read for the attribute it evidences, and an untagged one sits in that attribute’s section', async () => {
  const { narrativeConfig, fitrepEvidence } = await import('../../shared/evaluation.ts');
  const cfg = narrativeConfig('fitrep');
  const fit = (title: string, more: Record<string, unknown> = {}) => readEntry({ id: 'x', title, ...more }, { names: cfg.names, areas: cfg.areas, track: 'fitrep' });
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ['Submitted JEPES command input for 5 section Marines', { result: 'All on time.' }, 'Evaluations', 'Evaluation Responsibilities'],
    ['Completed the SNCO Academy Advanced Course DEP', { category: 'Training & PME' }, 'Professional Military Education (PME)', 'Intellect and Wisdom'],
    ['Checked on every section Marine during the barracks move', { quantity: 6, unit_label: 'Marines' }, 'Ensuring Well-Being of Subordinates', 'Leadership'],
    ['Recommended moving UMT research to a daily triage', { result: 'Overdue documents fell from 11 to 2.' }, 'Judgment', 'Intellect and Wisdom'],
    ['Prioritized the Q4 UMT backlog by dollar value', {}, 'Decision Making Ability', 'Intellect and Wisdom'],
    ['Trained 5 Marines on the DAI course material', {}, 'Developing Subordinates', 'Leadership'],
    ['Volunteered for the no-notice audit response team', {}, 'Initiative', 'Individual Character'],
    ['Reported a safety hazard on the flight line', {}, 'Courage', 'Individual Character'],
    ['Built a UMT aging tracker', { result: 'Research time fell by half.' }, 'Initiative', 'Mission Accomplishment'],
    ['Reconciled 30 ULOs in DAI', {}, 'Performance', 'Mission Accomplishment'],
  ];
  for (const [title, more, attribute, area] of cases) {
    const f = fit(title, more);
    assert.equal(f.attribute, attribute, title);
    assert.equal(f.area, area, title);
    assert.ok(!f.issues.some((i) => i.code === 'no_verb'), title);
  }
  // A credit, a certificate and correspondence are finance and admin work too. They name study only beside a verb that
  // gains one, the Marine's own category or a word that says so; otherwise the work is Section C's.
  for (const [title, more] of [
    ['Processed 14 credits totaling $9,400 in DAI', { category: 'Fiscal & Financial' }], ['Processed 14 travel credits', {}], ['Processed 40 pieces of correspondence', { category: 'Administration' }],
    ['Received 40 pieces of correspondence', {}], ['Submitted 12 funding certifications', {}], ['Cleared 9 credits', {}], ['Keyed 30 credits in SABRS', {}],
  ] as Array<[string, Record<string, unknown>]>) {
    const f = fit(title, more);
    assert.equal(f.held, null, title);
    assert.equal(f.attribute, 'Performance', title);
  }
  for (const [title, more] of [
    ['Completed 6 college credits', {}], ['Completed 6 credits', {}], ['Completed a certification', {}], ['Received a certificate in Lean Six Sigma', {}], ['Obtained 3 credits', {}], ['Earned a CompTIA certification', {}],
    ['Hazmat certification', {}], ['Finished the MOS correspondence course', {}], ['Processed 3 credits', { category: 'Training & PME' }], ['Completed the SNCO Academy Advanced Course DEP', {}],
  ] as Array<[string, Record<string, unknown>]>) assert.equal(fit(title, more).held?.route, 'pme', title);
  // Stress shows as a second attribute; it does not take the sentence away from what the verb says.
  assert.ok(fit('Volunteered for the no-notice audit response team').attributes.includes('Effectiveness Under Stress'));
  // Tagged by the Marine, Section H is theirs to choose and is not reported as untagged.
  const tagged = fit('Wrote 3 FITREPs as reporting senior', { eval_area: 'Evaluation Responsibilities' });
  assert.equal(tagged.areaInferred, false);
  assert.equal(tagged.area, 'Evaluation Responsibilities');
  // On the JEPES lines, evaluation duty is leadership.
  assert.equal(read('Submitted JEPES command input for 5 section Marines').area, 'Leadership');

  // Readiness grades what the writer reads, so the evidence and the draft agree.
  const cov = fitrepEvidence([
    { title: 'Checked on every section Marine during the barracks move', quantity: 6, unit_label: 'Marines' },
    { title: 'Submitted JEPES command input for 5 section Marines' },
    { title: 'Received a Navy and Marine Corps Achievement Medal for actions in a previous period' },
  ]);
  const attr = (section: string, name: string) => cov.find((s) => s.section === section)!.attributes.find((a) => a.attribute === name)!.entries;
  assert.equal(attr('F', 'Ensuring Well-Being of Subordinates'), 1);
  assert.equal(attr('H', 'Evaluations'), 1);
  assert.equal(cov.find((s) => s.section === 'H')!.entries, 1);
  assert.equal(cov.reduce((n, s) => n + s.entries, 0), 2, 'an award for an earlier period is not evidence');
});

test('an entry with neither a result nor a number still gets a bullet, below the ones that have them, and is not held back', () => {
  // The manual tells the reader so (shared/manual/chapters/evaluations.ts).
  const [mission] = buildPackage([
    { id: 'plain', title: 'Attended the section meeting', eval_area: M },
    { id: 'strong', title: 'Reconciled 14 ULOs', quantity: 14, unit_label: 'ULOs', result: 'all 14 cleared on the next report', eval_area: M },
  ], { areas: [M], names, limitPerArea: 8 });
  assert.deepEqual(mission.bullets.map((b) => b.id), ['strong', 'plain']);
  assert.deepEqual(mission.held, []);
});
