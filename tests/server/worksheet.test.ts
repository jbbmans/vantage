import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worksheetBlocks, entriesInText } from '../../shared/writer/worksheet.ts';
import { composeNarrative } from '../../shared/narrative.ts';
import { narrativeConfig } from '../../shared/evaluation.ts';
import { areaAmong } from '../../shared/evaluationTracks.ts';
import type { EntryInput } from '../../shared/writer/facts.ts';

/** The MRO worksheet's PME and Other blocks beside Section C: what is listed there, once, and what is not. */
const cfg = narrativeConfig('fitrep');
const write = (activities: EntryInput[], over: { pin?: string[]; exclude?: string[] } = {}) => composeNarrative(activities as never, { ...cfg, ...over });
const blocks = (activities: EntryInput[], over: { pin?: string[]; exclude?: string[]; trainings?: Array<{ title: string; hours?: number }> } = {}) =>
  worksheetBlocks({ activities, trainings: over.trainings, inText: entriesInText(write(activities, over)) });

const DEP = { title: 'Sergeants School DEP', hours: 40 };
const phase = (id: string, n: number, average: number, date: string): EntryInput => ({ id, title: `Completed Sergeants School DEP phase ${n}`, result: `${average} average`, category: 'Training & PME', date });
const pantry = (id: string, more: Partial<EntryInput> = {}): EntryInput => ({ id, title: 'Volunteered at the base food pantry', quantity: 12, unit_label: 'hours', category: 'Volunteer Service', date: '2026-05-04', ...more });

test('two entries about one course are both in the PME block, and the course is listed once, through them', () => {
  const two = blocks([phase('p2', 2, 96, '2026-06-01'), phase('p1', 1, 92, '2026-03-01')], { trainings: [DEP] }).pme;
  assert.equal(two.length, 2, two.join('\n'));
  assert.ok(two.some((l) => /phase 1\b.*92/.test(l)) && two.some((l) => /phase 2\b.*96/.test(l)), two.join('\n'));
  // One entry and its course are one line, from the entry; a course with no entry keeps its own.
  assert.deepEqual(blocks([phase('p1', 1, 92, '2026-03-01')], { trainings: [DEP] }).pme.map((l) => /92/.test(l)), [true]);
  assert.deepEqual(blocks([], { trainings: [DEP] }).pme, ['Sergeants School DEP, 40 hours.']);
});

test('an entry logged twice is in its block once, and one the Marine keeps in Section C is there only', () => {
  const work: EntryInput = { id: 'u', title: 'Reconciled 14 ULOs in DAI', quantity: 14, unit_label: 'ULOs', result: 'all cleared', date: '2026-05-01' };
  const twice = [work, pantry('v1'), pantry('v2', { title: 'Volunteered at the food pantry' })];
  assert.equal(blocks(twice).other.length, 1);
  assert.equal(write(twice).held.filter((h) => /^Looks logged twice/.test(h.reason)).length, 1, 'and Sources says why');
  // A week later it is another shift.
  assert.equal(blocks([pantry('v1'), pantry('v2', { date: '2026-05-11' })]).other.length, 2);

  const once = [work, pantry('v1')];
  assert.match(write(once, { pin: ['v1'] }).text, /12 hours/);
  assert.deepEqual(blocks(once, { pin: ['v1'] }).other, []);
  // Left out of the text, it is still the worksheet's: that is how a kept entry is sent back to its block.
  assert.equal(blocks(once, { exclude: ['v1'] }).other.length, 1);
  assert.equal(blocks(once, { exclude: ['v1'], pin: ['v1'] }).other.length, 1);
  // A course kept in Section C is not listed again from its training record; the other phase of it still is.
  const phases = [phase('p1', 1, 92, '2026-03-01'), phase('p2', 2, 96, '2026-06-01')];
  assert.deepEqual(blocks(phases.slice(0, 1), { pin: ['p1'], trainings: [DEP] }).pme, []);
  assert.deepEqual(blocks(phases, { pin: ['p1'], trainings: [DEP] }).pme.map((l) => /96/.test(l)), [true]);
});

test('an entry tagged under its JEPES name reads the same in the blocks on screen and in the PDF', () => {
  // The page has the entries as they are stored; the server reads them by their FITREP names. Both are tagged, so the
  // earlier one leads.
  const stored = [
    pantry('v1', { title: 'Volunteered at the food pantry', eval_area: 'MOS / Mission Accomplishment', date: '2026-05-01' }),
    pantry('v2', { eval_area: 'Individual Character', date: '2026-05-02' }),
  ];
  const mapped = stored.map((e) => ({ ...e, eval_area: areaAmong(e.eval_area, cfg.areas) }));
  assert.notDeepEqual(mapped, stored);
  for (const inText of [new Set<string>(), new Set(['v2'])]) {
    const onScreen = worksheetBlocks({ activities: stored, inText }).other;
    assert.deepEqual(onScreen, worksheetBlocks({ activities: mapped, inText }).other, `kept in Section C: ${[...inText].join() || 'none'}`);
    assert.equal(onScreen.length, 1);
    assert.doesNotMatch(onScreen[0], /base/);
  }
});
