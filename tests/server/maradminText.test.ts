import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesIn, gradesIn, messageTextIn, mosIn, namesReader, readMaradmin } from '../../shared/maradminText.ts';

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
