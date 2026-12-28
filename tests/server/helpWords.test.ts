import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANUAL, textsOf, wordsOf } from '../../shared/manual/index.ts';
import { PROJECT_ROOT } from '../../server/config.ts';
import { PROVENANCE } from '../../shared/procedureTypes.ts';

// Help and the manual send a reader to a place by its name, so the name has to be the one on the screen. A page renamed
// in the menu leaves the old name behind in prose, where nothing else looks for it. The menu, Settings and Help are the
// web app's files, loaded by a path the type check does not follow.
interface NavGroup { label: string; pages: Array<{ label: string }> }
const NAV = '../../src/config/nav.ts';
const SETTINGS = '../../src/config/settingsSections.ts';
const ANSWERS = '../../src/config/help.ts';
const { GROUPS } = await import(NAV) as { GROUPS: NavGroup[] };
const { SETTINGS_SECTIONS } = await import(SETTINGS) as { SETTINGS_SECTIONS: Array<{ label: string }> };
interface Answer { id: string; q: string; a: string[] }
const { ALL_ANSWERS, searchHelp } = await import(ANSWERS) as { ALL_ANSWERS: Answer[]; searchHelp(query: string): Answer[] };

test('Help sends nobody to a page by a name the menu no longer has', () => {
  // The words people still type to find an answer (its `also` list) may keep an old name; what they read may not.
  const retired = /\bOn (?:Statistics|Packages|Team)\b|\bReport Studio\b/;
  for (const { id, q, a } of ALL_ANSWERS) for (const text of [q, ...a]) assert.doesNotMatch(text, retired, id);
});

test('a search by a name the report page used to have finds the answer on writing a report', () => {
  for (const query of ['report studio', 'Report Studio', 'packages', 'package']) {
    assert.ok(searchHelp(query).some((a) => a.id === 'report-kinds'), query);
  }
});

test('the manual sends nobody to a list of reports by a name its page does not show', () => {
  for (const c of MANUAL) for (const text of textsOf(c)) assert.doesNotMatch(wordsOf(text), /Your reports/, c.id);
});

test('a page Help names under a group of the menu, or under Settings, is there', () => {
  const places = [...GROUPS.map((g) => ({ label: g.label, pages: g.pages.map((p) => p.label) })), { label: 'Settings', pages: SETTINGS_SECTIONS.map((s) => s.label) }];
  let named = 0;
  for (const { id, a } of ALL_ANSWERS) for (const text of a) for (const { label, pages } of places) {
    for (const after of text.split(`${label} → `).slice(1)) {
      assert.ok(pages.some((p) => after.startsWith(p)), `${id}: "${after.slice(0, 40)}" is under ${label}`);
      named += 1;
    }
  }
  assert.ok(named > 0);
});

test('Help and the manual call a document a document, as the screens do', () => {
  const old = /(?<!\bin which )\bcases?\b/i;
  for (const { id, q, a } of ALL_ANSWERS) for (const text of [q, ...a]) assert.doesNotMatch(text, old, id);
  for (const c of MANUAL) for (const text of textsOf(c)) assert.doesNotMatch(wordsOf(text), old, c.id);
});

test('Help says that signing out clears what still waits on the device, not only that nobody else gets it', () => {
  const offline = ALL_ANSWERS.find((a) => a.id === 'offline')!;
  assert.match(offline.a.join(' '), /signing out clears them/i);
});

test('Help, the manual and Find your way call the unit dashboard’s Documents tab by its name', () => {
  const screen = (file: string) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
  assert.match(screen('pages/team/UnitDashboard.tsx'), /value: 'work', label: 'Documents'/);
  const old = /\bcasework\b/i;
  for (const { id, q, a } of ALL_ANSWERS) for (const text of [q, ...a]) assert.doesNotMatch(text, old, id);
  for (const c of MANUAL) for (const text of textsOf(c)) assert.doesNotMatch(wordsOf(text), old, c.id);
  assert.doesNotMatch(screen('components/FindYourWay.tsx'), old);
});

test('Help and the manual name every source a diagnosis weighs, by its name and in the order the document lists them', () => {
  // How each reads in a sentence. The two kinds of inference are one there, and the acronyms may be spelled out.
  const said: Record<string, RegExp> = {
    official_policy: /official policy first/, official_system_guidance: /official system guidance/, approved_local_sop: /an approved command /,
    validated_sme_workflow: /a validated (?:SME|subject matter expert \(SME\)) workflow/, training_reference: /training reference/, historical_case: /a validated historical document/,
    sme_walkthrough: /an SME walkthrough not yet validated/, case_feedback: /feedback someone gave on an earlier document/, vantage_inference: /inference last/, ai_inference: /inference last/,
  };
  const manual = MANUAL.flatMap((c) => c.sections).find((s) => s.id === 'how-a-case-is-diagnosed')!.paragraphs.find((p) => p.includes('in this order'))!;
  const help = ALL_ANSWERS.find((a) => a.id === 'case-diagnosis')!.a.find((p) => p.includes('in order'))!;
  for (const [where, text] of [['the manual', manual], ['Help', help]]) {
    let after = 0;
    for (const { authority, label } of PROVENANCE) {
      const at = text.search(said[authority]);
      assert.ok(at >= after, `${where} names "${label}" in its place`);
      after = at;
    }
  }
});

test('Help sends a question about what is measured to the console that sets it', () => {
  const read = (file: string) => readFileSync(join(PROJECT_ROOT, 'src', file), 'utf8');
  assert.match(read('admin/AdminApp.tsx'), /label: 'Metrics'.*hidden: !can\('platform\.settings'\)/);
  assert.doesNotMatch(read('console/ConsoleApp.tsx'), /label: 'Metrics'/);
  const answer = ALL_ANSWERS.find((a) => a.id === 'metrics-config')!.a.join(' ');
  assert.match(answer, /on Metrics in the Vantage Administrator console/);
  assert.doesNotMatch(answer, /Unit Manager console/);
});
