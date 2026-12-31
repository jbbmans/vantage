import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesIn, gradesIn, keptInPart, messageTextIn, mosIn, namesReader, readMaradmin } from '../../shared/maradminText.ts';

// A message written for these tests in the form MARADMINs take; every office, number and address in it is invented.
const MESSAGE = [
  'R 101530Z DEC 26 MARADMIN 612/26 MSGID/GENADMIN/CMC WASHINGTON DC MRA MM//',
  'SUBJ/FY27 SOLICITATION FOR LATERAL MOVE INTO PMOS 3451 AND 3441 FOR CORPORALS AND SERGEANTS//',
  'REF/A/MSGID: MARADMIN/20250311// REF/B/MSGID: DOC/MCO 1220.5//',
  'NARR/REF A IS MARADMIN 128/25, FY26 LATERAL MOVE GUIDANCE. REF B IS MCO 1220.5, ENLISTED MOS ASSIGNMENT.//',
  'POC/EXAMPLE BRANCH/TEL: 703-555-0100/EMAIL: SMB_EXAMPLE_BRANCH@USMC.MIL//',
  'GENTEXT/REMARKS/1. Purpose. This MARADMIN solicits qualified Corporals and Sergeants of the Active Component to lateral move into PMOS 3451 and 3441. It supersedes MARADMIN 128/25.',
  '2. Eligibility. a. Marines must hold the grade of Cpl or Sgt as of 1 Jan 2027. b. Marines in MOS 0311 or 0331 may apply.',
  '3. Applications must be submitted no later than 15 February 2027.',
  '4. This MARADMIN is effective upon release and will be cancelled on 30 September 2027.',
  '5. Release authorized by BGen Example, Director, Example Division.//',
].join(' ');

test('a message is read for its subject, references, contact, paragraphs and what it supersedes', () => {
  const r = readMaradmin('FY27 SOLICITATION FOR LATERAL MOVE INTO PMOS 3451 AND 3441', MESSAGE);
  assert.equal(r.subject, 'FY27 SOLICITATION FOR LATERAL MOVE INTO PMOS 3451 AND 3441 FOR CORPORALS AND SERGEANTS');
  assert.deepEqual(r.refs, [
    { id: 'A', text: 'MARADMIN 128/25, FY26 LATERAL MOVE GUIDANCE', maradmins: ['128/25'] },
    { id: 'B', text: 'MCO 1220.5, ENLISTED MOS ASSIGNMENT', maradmins: [] },
  ]);
  assert.deepEqual(r.poc, ['EXAMPLE BRANCH · TEL: 703-555-0100 · EMAIL: SMB_EXAMPLE_BRANCH@USMC.MIL']);
  assert.deepEqual(r.paragraphs.map((p) => p.n), [1, 2, 3, 4, 5], 'a lettered sub-paragraph and a decimal start no paragraph');
  assert.match(r.paragraphs[1].text, /^Eligibility\. a\. Marines must hold/);
  assert.equal(r.purpose, 'This MARADMIN solicits qualified Corporals and Sergeants of the Active Component to lateral move into PMOS 3451 and 3441. It supersedes MARADMIN 128/25.');
  assert.deepEqual(r.cancels, ['128/25']);
  assert.equal(r.releasedBy, 'BGen Example, Director, Example Division');
});

test('a message is read for whom it names: pay grades, MOSs and components', () => {
  const r = readMaradmin('FY27 SOLICITATION FOR LATERAL MOVE', MESSAGE);
  assert.deepEqual(r.grades, ['E4', 'E5']);
  assert.deepEqual(r.mos, ['0311', '0331', '3441', '3451']);
  assert.deepEqual(r.components, ['Active Component']);
  assert.equal(r.allMarines, false);
  assert.deepEqual(namesReader(r, { grade: 'E4', mos: '3451' }), ['grade', 'mos']);
  assert.deepEqual(namesReader(r, { grade: 'E-5', mos: null }), ['grade']);
  assert.deepEqual(namesReader(r, { grade: 'E3', mos: '0111' }), [], 'a Lance Corporal in 0111 is not named');
});

test('a deadline, an effective date and an end are each read with their sentence; a day with no such word is not', () => {
  const r = readMaradmin('X', MESSAGE);
  assert.deepEqual(r.dates.map((d) => [d.kind, d.date]), [['deadline', '2027-02-15'], ['ends', '2027-09-30']]);
  assert.match(r.dates[0].text, /^Applications must be submitted no later than 15 February 2027\.$/);
  assert.deepEqual(datesIn('Packages are due by June 6, 2027. Submit NLT 06 JUN 27. The policy is effective 1 Oct 2027.').map((d) => [d.kind, d.date]),
    [['deadline', '2027-06-06'], ['effective', '2027-10-01']], 'one day is read once per kind, in any of its spellings');
  assert.deepEqual(datesIn('Applications are due no later than 31 February 2027.'), [], 'a day that does not exist is not one');
});

test('a cancellation or a change is read from the title, with no text held', () => {
  assert.deepEqual(readMaradmin('CANCELLATION OF MARADMIN 431/25', null).cancels, ['431/25']);
  assert.deepEqual(readMaradmin('CANCELLATION IS ISSUED TO CANCEL MARADMIN 219/15', null).cancels, ['219/15']);
  assert.deepEqual(readMaradmin('CHANGE 1 TO THE MARADMIN 185/24 FOR THE PHASEOUT OF FOAM', null).changes, ['185/24']);
  const bare = readMaradmin('2027 HOLIDAY OBSERVANCE', null);
  assert.equal(bare.purpose, null);
  assert.deepEqual([bare.cancels, bare.dates, bare.paragraphs], [[], [], []]);
});

test('only a plain statement cancels a message: one merely mentioned beside it is not cancelled', () => {
  const read = (remarks: string, narr = '') => readMaradmin('X', `MSGID/GENADMIN/CMC// SUBJ/X// ${narr} GENTEXT/REMARKS/${remarks}`).cancels;
  assert.deepEqual(read('1. This MARADMIN supersedes MARADMIN 128/25 and is read with MARADMIN 200/26.'), ['128/25']);
  assert.deepEqual(read('1. This message cancels MARADMINs 128/25 and 129/25.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. MARADMIN 128/25 is hereby cancelled.'), ['128/25']);
  assert.deepEqual(read('1. This MARADMIN cancels reference (a).', 'NARR/REF A IS MARADMIN 128/25, OLD GUIDANCE. REF B IS MARADMIN 200/26, OTHER.//'), ['128/25']);
  assert.deepEqual(read('1. This MARADMIN cancels reference (a).', 'NARR/REF A IS MCO 1220.5, AN ORDER.//'), [], 'a reference that is no MARADMIN');
  assert.deepEqual(read('1. See MARADMIN 128/25. This MARADMIN is cancelled on 30 September 2027.'), [], 'its own end is not another message’s');
});

test('ranks are read longest first, so a Staff Sergeant is not also a Sergeant, and kinds of Marine name their grades', () => {
  assert.deepEqual(gradesIn('STAFF SERGEANTS AND SERGEANTS MAJOR'), ['E6', 'E9']);
  assert.deepEqual(gradesIn('Lance Corporals and Privates First Class'), ['E2', 'E3']);
  assert.deepEqual(gradesIn('SNCOs, and Marines in the grade of E-5'), ['E5', 'E6', 'E7', 'E8', 'E9']);
  assert.deepEqual(gradesIn('CWO3 and First Lieutenants'), ['W3', 'O2']);
  assert.deepEqual(gradesIn('This is a major change to the order of march.'), [], 'an adjective is not a rank');
});

test('an MOS is read only where the message lists one, never from a year or a count', () => {
  assert.deepEqual(mosIn('PMOS 0311, 0331, AND 0341'), ['0311', '0331', '0341']);
  assert.deepEqual(mosIn('MARINES IN MOS 3451/3441 DURING FY2027'), ['3441', '3451']);
  assert.deepEqual(mosIn('THE 2027 BOARD SELECTED 1500 MARINES'), []);
});

test('the message is found within a page and ends where it is released; a one-line description holds none', () => {
  const page = `Home News Messages MARADMINS Display ${MESSAGE} Contact Us FAQs Accessibility`;
  const text = messageTextIn(page);
  assert.ok(text?.startsWith('R 101530Z DEC 26 MARADMIN 612/26'));
  assert.ok(text?.endsWith('Release authorized by BGen Example, Director, Example Division.//'));
  assert.equal(messageTextIn('MARADMIN 612/26 FY27 SOLICITATION FOR LATERAL MOVE'), null);
});

const days = (text: string) => datesIn(text).map((d) => [d.kind, d.date]);

test('a day keeps its year where the sentence ends on it, and is read in the forms a message writes it', () => {
  assert.deepEqual(days('Requests are due NLT 15 Feb 27. Late requests will not be considered.'), [['deadline', '2027-02-15']]);
  assert.deepEqual(days('SUBMIT PACKAGES NO LATER THAN 15 FEB 27. LATE PACKAGES WILL NOT BE CONSIDERED.'), [['deadline', '2027-02-15']]);
  assert.deepEqual(days('1. Purpose. This MARADMIN is effective 1 Oct 26. It applies to the Total Force. 2. Action. Submit NLT 15 Nov 26. 3. Release.'),
    [['effective', '2026-10-01'], ['deadline', '2026-11-15']]);
  assert.deepEqual(days('Packages are due by 6 Jun. 2027.'), [['deadline', '2027-06-06']], 'a month shortened with a full stop');
  assert.deepEqual(days('Packages are due by Dec. 1, 2026.'), [['deadline', '2026-12-01']]);
  assert.deepEqual(days('Submit no later than 2359 E.S.T. 15 February 2027.'), [['deadline', '2027-02-15']], 'a time zone written with full stops');
  assert.deepEqual(days('SUBMIT NLT 15FEB27.'), [['deadline', '2027-02-15']], 'written without spaces');
  assert.deepEqual(days('SUBMIT NLT 152359Z FEB 27.'), [['deadline', '2027-02-15']], 'a date-time group');
  assert.deepEqual(days('Submit NLT 20270215.'), [['deadline', '2027-02-15']], 'eight digits');
  // A paragraph's own number after a day without a year is still that paragraph's number, never a year.
  const eleven = Array.from({ length: 10 }, (_, i) => `${i + 1}. A paragraph.`).join(' ');
  assert.deepEqual(days(`${eleven} 11. Submit requests no later than 15 Feb. 12. This MARADMIN is effective 1 Oct 2026.`), [['effective', '2026-10-01']]);
});

test('each day is read with the words that govern it, not with every word of its sentence', () => {
  assert.deepEqual(days('The board convenes on 12 January 2027; packages are due NLT 1 December 2026.'), [['deadline', '2026-12-01']]);
  assert.deepEqual(days('The board convenes on 12 January 2027, and packages are due NLT 1 December 2026.'), [['deadline', '2026-12-01']]);
  assert.deepEqual(days('Packages are due NLT 1 December 2026 and the board convenes on 12 January 2027.'), [['deadline', '2026-12-01']]);
  assert.deepEqual(days('Marines who reenlisted between 1 October 2025 and 30 September 2026 must submit packages no later than 15 November 2026.'),
    [['deadline', '2026-11-15']], 'the days that say who is eligible set nothing');
  assert.deepEqual(days('This policy is effective 1 October 2026 and applications are due no later than 15 November 2026.'),
    [['effective', '2026-10-01'], ['deadline', '2026-11-15']]);
  assert.deepEqual(days('This policy is effective 1 Oct 2026 through 30 Sep 2027.'), [['effective', '2026-10-01'], ['ends', '2027-09-30']]);
  assert.deepEqual(days('MARADMIN 128/25 is cancelled effective 1 October 2026.'), [['ends', '2026-10-01']]);
  assert.deepEqual(days('On 1 October 2026, this policy becomes effective.'), [['effective', '2026-10-01']], 'the word may follow its day');
  assert.deepEqual(days('Packages are due NLT 1 Dec 2026 for the first board, 15 Jan 2027 for the second.'), [['deadline', '2026-12-01'], ['deadline', '2027-01-15']],
    'a day that follows a comma or a joining word continues the one before it');
  assert.deepEqual(days('Packages must be submitted between 1 Nov 2026 and 15 Nov 2026.'), [['deadline', '2026-11-15']], 'a window closes on its last day');
});

test('a decimal before a month, and the verb "may", are not days', () => {
  assert.deepEqual(days('Per MCO 1610.7 May 2020 edition, this policy is effective upon release.'), []);
  assert.deepEqual(days('Effective immediately, a Marine assigned to 1 may 25 percent of the time work elsewhere.'), []);
  assert.deepEqual(days('This policy is effective 1 May 2027.'), [['effective', '2027-05-01']]);
});

test('the line that releases a message is read whole: an initial or a web address does not end it', () => {
  const named = MESSAGE.replace('BGen Example, Director, Example Division', 'Major General Jordan Q. Example, Director, Example Management Division');
  const text = messageTextIn(`Home News ${named} Contact Us FAQs`);
  assert.ok(text?.endsWith('Release authorized by Major General Jordan Q. Example, Director, Example Management Division.//'), text?.slice(-120));
  assert.equal(readMaradmin('X', named).releasedBy, 'Major General Jordan Q. Example, Director, Example Management Division');
  assert.equal(readMaradmin('X', MESSAGE.replace('BGen Example', 'Colonel J. Example')).releasedBy, 'Colonel J. Example, Director, Example Division');
  // With no end mark the line ends at its sentence, and the page after it stays out.
  const unmarked = messageTextIn(`${named.slice(0, -2)} Contact Us FAQs`);
  assert.ok(unmarked?.endsWith('Example Management Division.'), unmarked?.slice(-120));
});

test('a web address in a reference does not end the references', () => {
  const linked = MESSAGE.replace('FY26 LATERAL MOVE GUIDANCE.', 'FY26 LATERAL MOVE GUIDANCE, AVAILABLE AT HTTPS://WWW.EXAMPLE.MIL/ORDERS.');
  const r = readMaradmin('X', linked);
  assert.deepEqual(r.refs.map((ref) => ref.id), ['A', 'B']);
  assert.equal(r.refs[0].text, 'MARADMIN 128/25, FY26 LATERAL MOVE GUIDANCE, AVAILABLE AT HTTPS://WWW.EXAMPLE.MIL/ORDERS');
  assert.deepEqual(r.cancels, ['128/25']);
});

test('a span of grades names every grade in it, and a contact or the releasing officer is not whom the message names', () => {
  assert.deepEqual(gradesIn('Marines in the grades of E-1 through E-5'), ['E1', 'E2', 'E3', 'E4', 'E5']);
  assert.deepEqual(gradesIn('E5 and below'), ['E1', 'E2', 'E3', 'E4', 'E5']);
  assert.deepEqual(gradesIn('Sergeants and below'), ['E1', 'E2', 'E3', 'E4', 'E5']);
  assert.deepEqual(gradesIn('Staff Sergeants and above'), ['E6', 'E7', 'E8', 'E9']);
  assert.deepEqual(gradesIn('Corporals through Staff Sergeants'), ['E4', 'E5', 'E6']);
  assert.deepEqual(gradesIn('Captains and below'), ['O1', 'O2', 'O3']);
  assert.deepEqual(gradesIn('IRS Form W-2 is available on MyPay.'), [], 'a tax form is not a warrant officer');
  const r = readMaradmin('X', 'MSGID/GENADMIN/CMC// SUBJ/X// GENTEXT/REMARKS/1. All Lance Corporals must complete the course. 2. Point of contact is Capt J. Example at 703-555-0100. 3. Release authorized by Colonel J. Example, Director.//');
  assert.deepEqual(r.grades, ['E3']);
  assert.deepEqual(readMaradmin('X', 'MSGID/GENADMIN/CMC// SUBJ/X// GENTEXT/REMARKS/1. Sergeants and below contact the POC. 2. Release authorized by Col Example.//').grades, ['E1', 'E2', 'E3', 'E4', 'E5']);
});

test('the plain ways a message sets a deadline are each read, and a day named beside one is not', () => {
  assert.deepEqual(days('Commands will submit nominations not later than 15 January 2027.'), [['deadline', '2027-01-15']]);
  assert.deepEqual(days('Nominations are due to this office by COB 15 January 2027.'), [['deadline', '2027-01-15']]);
  assert.deepEqual(days('Units will submit rosters to this office by 15 January 2027.'), [['deadline', '2027-01-15']]);
  assert.deepEqual(days('Rosters will be forwarded on or before 15 January 2027.'), [['deadline', '2027-01-15']]);
  assert.deepEqual(days('Applications must be received no later than 11:59 p.m. EST on 31 January 2027.'), [['deadline', '2027-01-31']]);
  assert.deepEqual(days('Packages are due NLT 2359 U.S. Eastern Time, 31 January 2027.'), [['deadline', '2027-01-31']]);
  assert.deepEqual(days('The board will convene on 14 October 2026 and packages must be received no later than 1 September 2026.'), [['deadline', '2026-09-01']]);
  assert.deepEqual(days('Per MARADMIN 128/25 dated 14 March 2025, applications must be submitted no later than 15 February 2027.'), [['deadline', '2027-02-15']]);
  assert.deepEqual(days('This order, effective upon release, requires units to report by 1 March 2027.'), [['deadline', '2027-03-01']]);
  assert.deepEqual(days('The deadline is extended, and the new policy is effective 1 October 2026.'), [['effective', '2026-10-01']], 'the nearer word governs');
  assert.deepEqual(days('The board is held at 5 p.m. 3. Uniform is the uniform of the day. 4. Reply NLT 1 Mar 2027.'.replace(/^/, '1. First. 2. ')), [['deadline', '2027-03-01']]);
});

test('every message of a list is cancelled, and a year after an MOS is not an MOS', () => {
  const read = (remarks: string, narr = '') => readMaradmin('X', `MSGID/GENADMIN/CMC// SUBJ/X// ${narr} GENTEXT/REMARKS/${remarks}`).cancels;
  assert.deepEqual(read('1. This message cancels MARADMINs 128/25, 129/25, and 130/25.'), ['128/25', '129/25', '130/25']);
  assert.deepEqual(read('1. MARADMINs 128/25, 129/25, and 130/25 are hereby cancelled.'), ['128/25', '129/25', '130/25']);
  const narr = 'NARR/REF A IS MARADMIN 128/25, OLD GUIDANCE. REF B IS MARADMIN 129/25, OTHER. REF C IS MARADMIN 130/25, KEPT.//';
  assert.deepEqual(read('1. This MARADMIN cancels references (a) and (b).', narr), ['128/25', '129/25']);
  assert.deepEqual(read('1. THIS MARADMIN CANCELS REFS A AND B.', narr), ['128/25', '129/25']);
  assert.deepEqual(read('1. This MARADMIN cancels reference (b) and a new policy follows.', narr), ['129/25'], 'a word is not a reference');
  assert.deepEqual(readMaradmin('CANCELLATION OF MARADMINS 431/25 AND 432/25', null).cancels, ['431/25', '432/25']);
  assert.deepEqual(mosIn('MARINES HOLDING PMOS 3451 2027 BOARD'), ['3451']);
  assert.deepEqual(mosIn('MOS 3451 AND 2027 BOARD'), ['3451']);
  assert.deepEqual(gradesIn('SGT MAJ Example and the Lieutenants'), ['E9', 'O1', 'O2']);
});

test('a day named for what it is directly after it is read so, and those words are no other day’s', () => {
  assert.deepEqual(days('1 October 2026 is the effective date and 15 November 2026 is the deadline.'), [['effective', '2026-10-01'], ['deadline', '2026-11-15']]);
  assert.deepEqual(days('15 November 2026 is the final deadline for submissions; the board convenes 12 January 2027.'), [['deadline', '2026-11-15']]);
  assert.deepEqual(days('1 October 2026 is the effective date and applications are taken through 15 November 2026.'), [['effective', '2026-10-01'], ['ends', '2026-11-15']]);
  assert.deepEqual(days('The policy effective 1 October 2026 is cancelled 30 September 2027.'), [['effective', '2026-10-01'], ['ends', '2027-09-30']]);
});

test('a message cited beside a cancelled one is not cancelled with it', () => {
  const read = (remarks: string) => readMaradmin('X', `MSGID/GENADMIN/CMC// SUBJ/X// GENTEXT/REMARKS/${remarks}`).cancels;
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25 and MARADMIN 200/26 remains in effect.'), ['128/25']);
  assert.deepEqual(read('1. This MARADMIN supersedes MARADMINs 128/25 and 129/25, and MARADMIN 200/26 will be updated.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. Per MARADMIN 200/26, MARADMIN 128/25 is hereby cancelled.'), ['128/25']);
  assert.deepEqual(read('1. As announced in MARADMIN 200/26, MARADMINs 128/25 and 129/25 are hereby cancelled.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. MARADMIN 128/25, MARADMIN 129/25, and MARADMIN 130/25 are hereby cancelled.'), ['128/25', '129/25', '130/25']);
  assert.deepEqual(read('1. The guidance in MARADMIN 128/25 is hereby cancelled.'), ['128/25']);
});

test('a wage statement is not a warrant officer, and words before the first paragraph still name whom the message is for', () => {
  assert.deepEqual(gradesIn('Your W-2 is available on MyPay for tax year 2026.'), []);
  assert.deepEqual(gradesIn('Wage and tax statements (W2s) are mailed in January.'), []);
  assert.deepEqual(gradesIn('Marines in the grades of W-2 and W-3 are eligible.'), ['W2', 'W3']);
  const read = readMaradmin('X', 'MSGID/GENADMIN/CMC// SUBJ/X// GENTEXT/REMARKS/Sergeants and below are advised of the following. 1. Purpose. This is it. 2. POC. Capt J. Example.');
  assert.deepEqual(read.grades, ['E1', 'E2', 'E3', 'E4', 'E5']);
});

test('a message longer than is kept ends on a whole word and says it is cut', () => {
  const long = `${MESSAGE.slice(0, MESSAGE.indexOf('5. Release'))}${'6. The roster names EXAMPLE and SAMPLE again. '.repeat(1500)}`;
  const kept = messageTextIn(long)!;
  assert.ok(kept.length <= 60_000, String(kept.length));
  assert.ok(kept.endsWith(' …'), kept.slice(-30));
  assert.match(kept.slice(-12), /(?:^|\s)(?:6\.|The|roster|names|EXAMPLE|and|SAMPLE|again\.) …$/, 'no word is cut in two');
  assert.equal(keptInPart(kept), true);
  assert.equal(keptInPart('x'.repeat(60_000)), true, 'as an earlier edition cut it: at the limit, with no mark');
  assert.equal(keptInPart(messageTextIn(MESSAGE)), false);
  assert.equal(keptInPart(null), false);
});

test('a long message is read in one pass, whatever it repeats', () => {
  const remarks = [
    `This message cancels MARADMINs ${'128/25, 129/25, and 130/25, '.repeat(2000)}131/25.`,
    `This MARADMIN cancels references ${'(a), (b) and '.repeat(4000)}(c).`,
    `${'A. B. C. D. E. F. G. H. '.repeat(2400)} 2. Release authorized by ${'J. '.repeat(100)}Example.//`,
    `Due NLT ${', and, or, through, by the, '.repeat(2000)}15 Feb 27.`,
    'Packages are due NLT 15 Feb 27, 16 Feb 27 and 17 Feb 27 through 1 Mar 2027 or by 20270315. '.repeat(700),
    'POC POC POINT OF CONTACT A. SGT EXAMPLE and below, E-5 and above. '.repeat(900),
  ];
  const started = performance.now();
  const read = remarks.map((r) => readMaradmin('X', `MSGID/GENADMIN/CMC// SUBJ/X// GENTEXT/REMARKS/1. Purpose. ${r}`.slice(0, 60_000)));
  const took = performance.now() - started;
  assert.deepEqual(read[0].cancels, ['128/25', '129/25', '130/25', '131/25']);
  assert.deepEqual(read[3].dates.map((d) => d.date), ['2027-02-15']);
  assert.ok(took < 5000, `six messages of 60,000 characters took ${Math.round(took)} ms`);
});

test('a message named in the same sentence as the cancelled one is not cancelled with it, whichever comes first', () => {
  const read = (remarks: string) => readMaradmin('X', `MSGID/GENADMIN/CMC// SUBJ/X// GENTEXT/REMARKS/${remarks}`).cancels;
  // "is" has one subject: the message that carries its own word last.
  assert.deepEqual(read('1. This MARADMIN amplifies MARADMIN 200/26, and MARADMIN 128/25 is hereby cancelled.'), ['128/25']);
  assert.deepEqual(read('1. This MARADMIN amplifies MARADMIN 200/26 and MARADMIN 128/25 is hereby cancelled.'), ['128/25']);
  // A list has "and" before its last member only: a second "and" earlier is where the subject begins.
  assert.deepEqual(read('1. This MARADMIN amplifies MARADMIN 200/26, and MARADMINs 128/25 and 129/25 are hereby cancelled.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. This MARADMIN amplifies MARADMIN 200/26, and MARADMIN 128/25 and MARADMIN 129/25 are hereby cancelled.'), ['128/25', '129/25']);
  // After "cancels", a message that carries its own word begins what follows unless the list is seen to end there.
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25, and MARADMIN 200/26 now governs lateral moves.'), ['128/25']);
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25 and MARADMIN 200/26 still applies.'), ['128/25']);
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25, and MARADMIN 200/26 is hereby superseded.'), ['128/25', '200/26'], 'each statement is read');
  // What a list plainly holds is still read whole.
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25 and MARADMIN 129/25.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25 and MARADMIN 129/25 effective 1 October 2026.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. This MARADMIN cancels MARADMIN 128/25 and MARADMIN 129/25, which it replaces.'), ['128/25', '129/25']);
  assert.deepEqual(read('1. MARADMIN 128/25 and MARADMIN 129/25 are hereby cancelled.'), ['128/25', '129/25']);
});

test('a word between two days governs the earlier day too, unless it stands with the later one or in another part of the sentence', () => {
  assert.deepEqual(days('Packages received after 15 January 2027 will not meet the deadline for the board convening 1 February 2027.'),
    [['deadline', '2027-01-15'], ['deadline', '2027-02-01']], 'the day the packages are held to is read, and read first');
  assert.deepEqual(days('The board convenes 12 January 2027 and the deadline for submission is 1 December 2026.'), [['deadline', '2026-12-01']], 'what the word is said of may stand between it and its day');
  assert.deepEqual(days('The board convenes 12 January 2027, and packages must be submitted through the chain of command for arrival 1 December 2026.'),
    [['deadline', '2026-12-01']], 'a new part of the sentence keeps its words');
  assert.deepEqual(days('The board convenes 14 February 2027 and packages are due NLT 2359 U.S. Eastern Time, 31 January 2027.'), [['deadline', '2027-01-31']], 'a time and its zone tie a word to its day');
});

test('a time written with full stops ends its sentence, unless its zone, its day or a word that ties one on follows', () => {
  assert.deepEqual(days('The board convenes 12 January 2027 at 8 a.m. Submit packages by close of business.'), []);
  assert.deepEqual(days('THE BOARD CONVENES 12 JANUARY 2027 AT 8 A.M. SUBMIT PACKAGES BY CLOSE OF BUSINESS.'), []);
  assert.deepEqual(days('The board convenes 12 January 2027 at 8 a.m. Late packages are due NLT 1 March 2027.'), [['deadline', '2027-03-01']]);
  assert.deepEqual(days('APPLICATIONS MUST BE RECEIVED NO LATER THAN 11:59 P.M. EST ON 31 JANUARY 2027.'), [['deadline', '2027-01-31']]);
  assert.deepEqual(days('APPLICATIONS ARE TAKEN FROM 8 A.M. TO 5 P.M. AND ARE DUE NLT 31 JANUARY 2027.'), [['deadline', '2027-01-31']]);
  assert.deepEqual(days('Applications must be received no later than 5 p.m. Eastern Time, 31 January 2027.'), [['deadline', '2027-01-31']]);
});
