import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACRONYMS, ACRONYM_INDEX, MANUAL, READER_LABELS, SCREENS, SCREEN_INDEX, WORKFLOW_PARTS,
  acronymsIn, figuresOf, runsOf, screensOf, textsOf, wordsOf, workflowsOf,
} from '../../shared/manual/index.ts';
import { SIMPLE_STAGES, SIMPLE_STAGE_LABEL } from '../../shared/caseModel.ts';
import { ORG_ROLES, PLATFORM_ROLES } from '../../shared/permissions.ts';
import { PROJECT_ROOT } from '../../server/config.ts';
import { jpegSize, renderManualPdf } from '../../server/services/manualPdf.ts';
import { pdfLayout, startApp } from './helpers.ts';

// The manual (ADR-0082) is held to what an enterprise manual promises its reader: every task in the same eight parts,
// no acronym left unexplained, every menu path it names real, every picture present, and the printed book the same as
// the page. The menu and Settings are the web app's files, loaded by a path the type check does not follow.
interface NavPage { label: string }
interface NavGroup { label: string; pages: NavPage[] }
const NAV = '../../src/config/nav.ts';
const SETTINGS = '../../src/config/settingsSections.ts';
const { GROUPS } = await import(NAV) as { GROUPS: NavGroup[] };
const { SETTINGS_SECTIONS } = await import(SETTINGS) as { SETTINGS_SECTIONS: Array<{ label: string }> };

/** A part written as a sentence: words, ending as a sentence ends. */
const sentence = (s: string) => s.trim().length >= 6 && /[.?!]$/.test(s.trim());

test('the manual holds the eighteen chapters the redesign asks for, in its order', () => {
  assert.deepEqual(MANUAL.map((c) => c.title), [
    'Accessing Vantage', 'Understanding the interface', 'Navigating the workspace', 'User roles and permissions',
    'Financial management modules', 'Creating and managing records', 'Working with transactions',
    'Identifying and resolving transaction issues', 'Reporting tools', 'Using JEPES and FITREP assistance',
    'Managing documentation and supporting records', 'Using administrative dashboards', 'Configuring unit settings',
    'Managing users', 'Using the demonstration environment', 'Understanding notifications and announcements',
    'Troubleshooting common problems', 'Following security and data-handling requirements',
  ]);
});

test('the chapters are numbered in order from 1, and every chapter, section and workflow id is used once', () => {
  assert.deepEqual(MANUAL.map((c) => c.number), MANUAL.map((_, i) => i + 1));
  const chapters = MANUAL.map((c) => c.id);
  assert.equal(new Set(chapters).size, chapters.length, 'a chapter id twice');
  for (const c of MANUAL) {
    const sections = c.sections.map((s) => s.id);
    assert.equal(new Set(sections).size, sections.length, `${c.id}: a section id twice`);
    assert.ok(c.readers.length > 0 && c.readers.every((r) => r in READER_LABELS), `${c.id}: whom it is written for`);
    assert.ok(sentence(c.summary), `${c.id}: its summary`);
    for (const s of c.sections) for (const p of [...s.paragraphs, ...(s.points ?? [])]) assert.ok(sentence(p), `${c.id}/${s.id}: "${p}"`);
  }
  const workflows = workflowsOf().map((w) => w.workflow.id);
  assert.equal(new Set(workflows).size, workflows.length, 'a workflow id twice');
});

test('every workflow is written in the eight parts, each of them filled in', () => {
  assert.deepEqual(Object.values(WORKFLOW_PARTS), [
    'Purpose', 'When to use it', 'Required information', 'Step-by-step instructions', 'Expected results', 'Common mistakes', 'Troubleshooting', 'Permissions',
  ]);
  assert.ok(workflowsOf().length > 0);
  for (const { chapter, workflow: w } of workflowsOf()) {
    const at = `${chapter.id}/${w.id}`;
    for (const key of ['purpose', 'when', 'result', 'permissions'] as const) assert.ok(sentence(w[key]), `${at}: ${key}`);
    assert.ok(w.needs.length > 0 && w.needs.every(sentence), `${at}: what it needs`);
    assert.ok(w.steps.length >= 2 && w.steps.every((s) => sentence(s.text)), `${at}: two steps or more`);
    assert.ok(w.mistakes.length > 0 && w.mistakes.every(sentence), `${at}: a common mistake`);
    assert.ok(w.troubleshooting.length > 0 && w.troubleshooting.every((t) => sentence(t.problem) && sentence(t.fix)), `${at}: troubleshooting`);
  }
});

test('every acronym is in the glossary, and each chapter spells one out where it first uses it', () => {
  for (const c of MANUAL) {
    const seen = new Set<string>();
    // A heading may use an acronym, as manuals do; the first sentence that uses it spells it out.
    const headings = new Set([c.title, ...c.sections.map((s) => s.title), ...workflowsOf([c]).map(({ workflow }) => workflow.title)]);
    for (const text of textsOf(c)) {
      const words = wordsOf(text);
      for (const a of acronymsIn(words)) {
        const entry = ACRONYM_INDEX.get(a);
        assert.ok(entry, `${c.id}: "${a}" is not in shared/manual/glossary.ts, in "${text}"`);
        if (seen.has(a) || headings.has(text)) continue;
        seen.add(a);
        assert.ok(words.toLowerCase().includes(entry.expansion!.toLowerCase()), `${c.id}: the first "${a}" is spelled out (${entry.expansion}) in "${text}"`);
      }
    }
  }
  for (const text of [...SCREENS.flatMap((s) => [s.caption, s.alt]), ...Object.values(READER_LABELS)]) {
    for (const a of acronymsIn(wordsOf(text))) assert.ok(ACRONYM_INDEX.has(a), `"${a}" in "${text}" is in the glossary`);
  }
  for (const a of ACRONYMS) assert.ok(a.expansion && sentence(a.meaning), `${a.term}: what it stands for and means`);
  assert.equal(new Set(ACRONYMS.map((a) => a.term)).size, ACRONYMS.length, 'an acronym twice');
});

test('every menu path the manual names leads to a page, and its table of the menu lists every page there is', () => {
  const places = new Map<string, Set<string>>(GROUPS.map((g) => [g.label, new Set(g.pages.map((p) => p.label))]));
  places.set('Settings', new Set(SETTINGS_SECTIONS.map((s) => s.label)));
  const leads = (path: string, where: string) => {
    const [first, ...rest] = path.split(' → ');
    assert.ok(places.has(first), `${where}: "${first}" is a group of the menu, or Settings`);
    assert.equal(rest.length, 1, `${where}: "${path}" names a group and one page`);
    assert.ok(places.get(first)!.has(rest[0]), `${where}: "${rest[0]}" is under ${first}`);
  };
  let named = 0;
  for (const c of MANUAL) for (const text of textsOf(c)) for (const r of runsOf(text)) if (r.strong && r.text.includes(' → ')) { leads(r.text, c.id); named += 1; }
  assert.ok(named > 0);
  const listed = new Set<string>();
  for (const c of MANUAL) for (const s of c.sections) {
    if (s.table?.columns[0] !== 'Group' || s.table.columns[1] !== 'Page') continue;
    for (const [group, page] of s.table.rows) { leads(`${group} → ${page}`, `${c.id}/${s.id}`); listed.add(`${group} → ${page}`); }
  }
  for (const g of GROUPS) for (const p of g.pages) assert.ok(listed.has(`${g.label} → ${p.label}`), `the manual's table of the menu lists ${g.label} → ${p.label}`);
});

test('finding and claiming a document names the queue’s filters, and the messages a claim gives, as the screens do', () => {
  const source = (file: string) => readFileSync(join(PROJECT_ROOT, 'src', 'pages', file), 'utf8');
  const w = workflowsOf().find(({ workflow }) => workflow.id === 'find-claim-case')!.workflow;
  const strong = (text: string) => runsOf(text).filter((r) => r.strong).map((r) => r.text);

  const controls = source('workbench/QueueControls.tsx');
  const step = w.steps.map((s) => strong(s.text)).find((names) => names.includes('Filter'))!;
  const filters = step.slice(step.indexOf('Filter') + 1);
  assert.ok(filters.length > 0);
  for (const name of filters) assert.ok(controls.includes(`aria-label="${name}"`), `"${name}" is a filter of the queue`);

  // The queue and Today name the document they claimed; its own page has no need to.
  const messages = strong(w.result);
  for (const file of ['workbench/useQueue.ts', 'dashboard/useTodayMoves.ts']) {
    const [, opens, closes] = source(file).match(/`(You picked up) \$\{[^}]+\}\. ([^`]+)`/)!;
    assert.ok(messages.includes(opens) && messages.includes(closes), `${file}: "${opens} … ${closes}"`);
  }
  const [, own] = source('workItem/CaseHeader.tsx').match(/claimWorkItem\(id, item\.version\), '([^']+)'/)!;
  assert.ok(messages.includes(own), `the document’s page: "${own}"`);
});

test('starting a correspondence thread names the fields New thread has, and says who reads a shared thread', () => {
  const source = (file: string) => readFileSync(join(PROJECT_ROOT, 'src', 'pages', file), 'utf8');
  const w = workflowsOf().find(({ workflow }) => workflow.id === 'start-thread')!.workflow;
  const compose = source('correspondence/ComposeThread.tsx');
  const thread = source('correspondence/ThreadDetail.tsx');
  const named = w.steps.slice(1).flatMap((s) => runsOf(s.text).filter((r) => r.strong).map((r) => r.text));
  assert.ok(named.length > 0);
  for (const name of named) assert.ok(compose.includes(`label="${name}"`) || compose.includes(`>${name}</Button>`), `"${name}" is a field or a button of New thread`);

  // Every member of the unit reads a shared thread, whatever their role carries.
  assert.doesNotMatch(w.permissions, /View shared records/);
  assert.match(w.permissions, /every member of that unit/);

  // A saved email is imported from an open thread, so neither the manual nor the empty list offers it anywhere else.
  assert.ok(thread.includes('Import .eml</Button>') && !compose.includes('.eml'));
  assert.ok(!w.needs.some((n) => n.includes('.eml')), 'starting a thread takes no file');
  assert.match(w.result, /\*\*Import \.eml\*\*/);
  // One the mailbox brings in is sent, or answered, already (server/services/connectors.ts).
  assert.match(w.result, /A thread you start begins as Draft\./);
  const page = source('Correspondence.tsx');
  assert.match(page, /title="No correspondence yet"\s+description="[^"]*Open it to import the \.eml file\./);
});

test('loading the personnel feed names what is on its page, and says who an extract separates as the page does', () => {
  const page = readFileSync(join(PROJECT_ROOT, 'src', 'components', 'GovernanceConsole.tsx'), 'utf8');
  const w = workflowsOf().find(({ workflow }) => workflow.id === 'personnel-feed')!.workflow;
  const told = [...w.steps.map((s) => s.text), ...w.mistakes];
  const named = told.slice(1).flatMap((text) => runsOf(text).filter((r) => r.strong).map((r) => r.text));
  for (const name of named) assert.ok(page.includes(name), `"${name}" is on the Personnel feed page`);
  // Applying separates everyone the extract leaves out. The page asks first only where that is a large share of the
  // roster, with a button; there is no box to tick that keeps a partial extract from separating anybody.
  for (const name of ['Would be separated', 'Apply this roster', 'The extract really is the whole Unit Instance: separate them']) assert.ok(named.includes(name), `the manual names "${name}"`);
  assert.deepEqual(told.filter((text) => /tick/i.test(text)), []);
});

test('importing work says the rows to check are listed again after the import, on the step that shows them', () => {
  const read = (file: string) => readFileSync(join(PROJECT_ROOT, 'src/components', file), 'utf8');
  // The last step draws the same list as the preview. Once the window closes, only reading the file again shows it.
  assert.match(read('importWizard/DoneStep.tsx'), /<RowsToCheck /);
  assert.match(read('importWizard/RowsToCheck.tsx'), />Rows to check</);
  const done = /done: '([^']+)'/.exec(read('ImportWizard.tsx'))![1];
  const { steps, troubleshooting } = workflowsOf().find(({ workflow }) => workflow.id === 'import-work')!.workflow;
  const imports = steps.findIndex((s) => s.text.includes('select the **Import** button'));
  assert.ok(imports >= 0);
  const after = steps.slice(imports + 1).map((s) => s.text);
  const listed = after.find((t) => t.includes(`**${done}**`) && t.includes('**Rows to check**'));
  assert.ok(listed, after.join(' '));
  assert.match(read('importWizard/PreviewStep.tsx'), /<RowsToCheck /);
  assert.match(listed, /same file in \*\*Import work\*\*/, 'and says how to see the list again');
  const blank = troubleshooting.find((t) => t.problem.includes('came in blank'))!;
  assert.ok(blank.fix.includes(`**${done}**`), 'and so does the row about a value that came in blank');
});

/** One workflow of the manual by its id, the names a sentence of it gives in bold, and a file under src/ to look for them in. */
const workflowOf = (id: string) => workflowsOf().find(({ workflow }) => workflow.id === id)!.workflow;
const boldIn = (text: string) => runsOf(text).filter((r) => r.strong).map((r) => r.text);
const screenFile = (file: string) => readFileSync(join(PROJECT_ROOT, 'src', file), 'utf8');

test('a step that needs more of a document than its short view shows says to turn on Extended view', () => {
  // A document opens short, and these are left out of it. The switch is in its heading, on every document.
  const page = screenFile('pages/WorkItemPage.tsx');
  assert.match(page, /\{extended && <CaseDiagnosisPanel /);
  assert.match(page, /<ApplyProcedure [^>]*simple=\{!extended\}/);
  assert.match(screenFile('pages/workItem/CaseAside.tsx'), /\{extended && <div className="card p-5"><ThreadsForItem /);
  assert.ok(screenFile('pages/workItem/KeyFacts.tsx').includes('>Extended view</span>'));
  for (const id of ['read-diagnosis', 'answer-recommendation', 'validate-example', 'apply-procedure', 'correct-case-value', 'link-thread']) {
    assert.ok(workflowOf(id).steps.some((s) => boldIn(s.text).includes('Extended view')), `${id}: a step names Extended view`);
  }
  // The short view offers the procedure the row points to; the chooser and the confirmation are the extended view's.
  const applying = screenFile('pages/workItem/ApplyProcedure.tsx');
  const named = workflowOf('apply-procedure').steps.flatMap((s) => boldIn(s.text)).filter((name) => name !== 'Extended view');
  for (const name of ['This looks like', 'Use it', 'Work this under a procedure', 'Apply', 'Confirm the issue type', 'Confirm']) assert.ok(named.includes(name), `the steps name "${name}"`);
  for (const name of named) assert.ok(applying.includes(name), `"${name}" is where a procedure is chosen`);
});

test('adding a task names what its form has, and assigning one is choosing whom it is For', () => {
  const page = screenFile('pages/Work.tsx');
  const form = page.slice(page.indexOf('<RecordDialog<TaskDraft>'), page.indexOf('<RecordDialog<ProjectDraft>'));
  const [first, more] = form.split('<MoreOptions ');
  const w = workflowOf('add-task');
  const optional = w.steps.find((s) => s.text.includes('**More options**'))?.text ?? '';
  for (const name of ['Title', 'Due', 'For', 'Notes']) assert.ok(first.includes(`label="${name}"`) && w.steps.some((s) => s.text !== optional && boldIn(s.text).includes(name)), `"${name}" is on the form as it opens`);
  for (const name of ['Status', 'Priority', 'Project']) assert.ok(more.includes(`label="${name}"`) && boldIn(optional).includes(name), `"${name}" is under More options`);
  assert.ok(!form.includes('Assign to'));
  assert.doesNotMatch([...w.steps.map((s) => s.text), ...w.troubleshooting.map((t) => t.problem)].join(' '), /Assign to/);
});

test('the bullets section says an entry with no result or number can still be printed, as the writer does', () => {
  // The writer ranks such an entry last and leaves nothing out for it (tests/server/writer.test.ts).
  const w = workflowOf('copy-bullets');
  const section = MANUAL.flatMap((c) => c.sections).find((s) => s.id === 'bullets')!;
  const said = [...section.paragraphs, ...w.needs, ...w.mistakes, ...w.troubleshooting.map((t) => t.fix)].join(' ');
  assert.doesNotMatch(said, /each entry that has a result and a number|entries are held back|No entry in the period has a result/);
  assert.match(said, /no result or number can still get one/);
  // Work only planned is left out of the page, so a period holding nothing else has no finished work, not no entries.
  const empty = /title="Nothing to package" description="([^"]+)"/.exec(screenFile('pages/reports/BulletPackage.tsx'))![1];
  assert.match(empty, /^No finished work in this period\./);
});

test('grouping statements, moving an award along and marking closed statuses are each told where the control is', () => {
  // Group is on the card of the sentence selected; Group them is only on a group Vantage offers.
  const themes = screenFile('components/narrativeStudio/ThemesPanel.tsx');
  assert.match(themes, /summary="Group with another statement" verb="Group"/);
  const grouping = workflowOf('draft-narrative').steps.find((s) => s.text.includes('**Group with another statement**'))!.text;
  assert.match(grouping, /select one in the text, open \*\*Group with another statement\*\*, and select \*\*Group\*\*/);

  // An award's card has Edit. The award opened with View has none.
  const career = screenFile('pages/Career.tsx');
  assert.match(career.slice(career.indexOf('{awardRows.map('), career.indexOf('<PagedFooter list={awardList}')), />Edit<\/Button>/);
  assert.match(workflowOf('track-award').steps.at(-1)!.text, /select \*\*Edit\*\* on its card/);

  // Which statuses mean closed is asked on the preview, not beside the columns.
  assert.ok(screenFile('pages/errorReports/PreviewStep.tsx').includes('<legend className="mb-1 text-base font-medium text-ink">Which statuses mean closed</legend>'));
  const filing = workflowOf('file-error-report').steps.map((s) => s.text);
  const preview = filing.findIndex((t) => t.includes('select **Preview**'));
  assert.equal(filing.findIndex((t) => /statuses mean closed/.test(t)), preview + 1);
});

test('recording work on a document names the form its procedure’s step has, and apart from it the form with no procedure', () => {
  const w = workflowOf('record-step');
  const steps = screenFile('pages/workItem/StepPanel.tsx') + screenFile('pages/workItem/stepForms.tsx');
  const plain = screenFile('pages/workItem/ActionForm.tsx');
  assert.match(screenFile('pages/WorkItemPage.tsx'), /\{!procedure && holding && !closed && <ActionForm /);
  const under = w.steps.find((s) => s.text.includes('**Record what you found**'));
  const without = w.steps.find((s) => s.text.includes('no procedure'));
  assert.ok(under && without, w.steps.map((s) => s.text).join(' '));
  const buttons = ['Record what you found', 'Record the decision', 'Record as prepared', 'Record as submitted', 'Record the check', 'Record the verification', 'Record it'];
  // The last step has a button of its own, which closes the document.
  assert.deepEqual(boldIn(under.text), [...buttons, 'Resolve']);
  for (const name of [...buttons, 'Resolve']) assert.match(steps, new RegExp(`>${name}\\s*</Button>`), `"${name}" is a button of a step`);
  assert.deepEqual(boldIn(without.text), ['What did you do?', 'What happened', 'Also add this to my own record', 'This closes it out', 'Record what you did']);
  for (const name of boldIn(without.text)) assert.ok(plain.includes(name), `"${name}" is on the form with no procedure`);
  // Its box is ticked to start with, so the reader is told to clear it, not to tick it.
  assert.match(plain, /const blank = \(\) => \(\{[^}]*\bdraftRecord: true\b/);
  assert.match(plain, /checked=\{draftRecord\}[^>]*>?[^/]*\/>Also add this to my own record/);
  assert.match(without.text, /clear \*\*Also add this to my own record\*\*/);
});

test('reviewing duty names the tab it waits under, and opens a duty by its name', () => {
  const page = screenFile('pages/Duty.tsx');
  assert.match(page, /value: 'review' as Who, label: `To review \(/);
  const review = page.slice(page.indexOf('<Table label="Duty waiting for your review"'), page.indexOf('longest-waiting of'));
  assert.ok(review.includes('<DutyReviewActions ') && !review.includes('>View</Button>'), 'a waiting duty has its decisions, and no View');
  const named = workflowOf('review-duty').steps.flatMap((s) => boldIn(s.text));
  assert.ok(named.includes('To review'), named.join(', '));
  assert.deepEqual(named.filter((name) => ['View', 'Duty waiting for your review'].includes(name)), []);
  const actions = screenFile('components/DutyReview.tsx');
  for (const name of ['Approve with a note…', 'Different points…', 'Return…', 'Reject…']) assert.ok(named.includes(name) && actions.includes(`/>${name}</Button>`), `"${name}" is a decision on a duty`);
});

test('who may delete, attach to or amend a shared record names a leader who may edit others’ records, and moving one does not', () => {
  for (const id of ['edit-entry', 'delete-entry', 'add-evidence', 'amend-counseling']) assert.match(workflowOf(id).permissions, /Edit others’ records/, id);
  assert.doesNotMatch(workflowOf('move-entry').permissions, /Edit others’ records/, 'an entry is moved by its owner alone');
  // Such a leader takes back a delete with Undo: the recycle bin lists only its owner's entries.
  assert.match(workflowOf('delete-entry').permissions, /only with \*\*Undo\*\*[^.]*recycle bin is its owner’s/);
  // The step restores from the list, whose message names the entry; the page of one entry says only "Restored."
  assert.match(screenFile('pages/records/useRecordsPage.ts'), /const restoreRow = [^\n]*toast\.success\('Entry restored\.'\)/);
  assert.match(workflowOf('delete-entry').result, /\*\*Entry restored\.\*\*/);
});

test('the manual says which drafts somebody else can read, and leaves a report to its row', () => {
  const section = MANUAL.flatMap((c) => c.sections).find((s) => s.id === 'drafts')!;
  const who = workflowOf('finish-draft').permissions;
  assert.doesNotMatch([...section.paragraphs, who].join(' '), /A draft is yours alone|Nobody else can read a draft/);
  // The page lists these beside the saved forms, each with its readers on its row (server/services/drafts.ts).
  for (const shared of [/counseling shared for review/, /thread shared with a unit/, /written report/]) assert.match(who, shared);
  assert.match(who, /its row/);
  assert.match(screenFile('pages/RecordHub.tsx'), /\{d\.readers\}<\/span>/);
});

test('the manual separates a resolved request from a closed one, and says what a search with no match shows', () => {
  const support = workflowOf('ask-support').troubleshooting;
  const reopens = support.filter((t) => /replying reopens it/.test(t.fix));
  assert.deepEqual(reopens.map((t) => t.problem), ['A resolved request needs more.']);
  assert.match(reopens[0].fix, /closed request takes no reply/);
  const page = screenFile('pages/Support.tsx');
  assert.match(page, /ticket\.state === 'closed' && !works \? <p[^>]*>This request is closed\./);
  assert.match(page, /ticket\.state === 'resolved' && <p[^>]*>Replying reopens it\./);

  // Log activity is offered for whatever is typed, so the list is never empty.
  assert.match(screenFile('components/CommandPalette.tsx'), /: \[log\]\) : \[log\];/);
  const search = workflowOf('find-with-search').troubleshooting[0];
  assert.match(search.problem, /only result is \*\*Log activity\*\*/);
  assert.doesNotMatch(`${search.problem} ${search.fix}`, /Nothing matches/);
});

test('the manual says which notices have Mark read, and that a request you can no longer answer is still open', () => {
  const page = screenFile('pages/Notifications.tsx');
  const w = workflowOf('work-notices');
  assert.match(page, /\{!to && unread && \(\s*<Button [^\n]*>Mark read<\/Button>/);
  const marking = w.steps.find((s) => boldIn(s.text).includes('Mark read'))!.text;
  assert.match(marking, /Opening a notice marks it read\. One with nothing to open has \*\*Mark read\*\*/);
  // The message shows only on an open request, and says who can withdraw it.
  assert.match(page, /\{open && !r\.can_answer && \(/);
  const stuck = w.troubleshooting.find((t) => t.problem === 'A request says you can no longer answer it.')!.fix;
  assert.match(stuck, /still open/);
  assert.match(stuck, /Ask whoever sent it to withdraw it/);
});

test('the account of Today names the tiles above everything else, and says Arrange leaves them alone', () => {
  const tiles = [...screenFile('pages/dashboard/StartHere.tsx').matchAll(/<Words [^>]*title="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(tiles.length, 4);
  const today = MANUAL.flatMap((c) => c.sections).find((s) => s.id === 'today')!;
  const told = today.paragraphs.find((p) => tiles.every((name) => boldIn(p).includes(name)));
  assert.ok(told, `one paragraph names ${tiles.join(', ')}`);
  assert.match(told, /for a leader, \*\*Hand out work\*\*/);
  assert.match(told, /\*\*Arrange\*\* does not/);
  assert.doesNotMatch(workflowOf('join-with-code').steps[0].text, /\*\*Join your unit\*\* first/, 'it follows the tiles');
});

test('importing work names the second identifier by its label, and says how many rows to check are listed', () => {
  const mapping = screenFile('components/importWizard/MappingStep.tsx');
  const { steps, result } = workflowOf('import-work');
  const identifying = steps.find((s) => s.text.includes('**Which column identifies each row**'))!.text;
  for (const name of boldIn(identifying)) assert.ok(mapping.includes(`<Field label="${name}"`), `"${name}" is a label the page shows`);
  assert.equal(boldIn(identifying).length, 2);
  // The list shows only so many rows, before the import and after it, so neither place promises them all.
  const listed = /const LISTED = (\d+);/.exec(screenFile('components/importWizard/RowsToCheck.tsx'))![1];
  const after = steps.find((s) => s.text.startsWith('Under **Imported**'))!.text;
  for (const text of [after, result]) assert.ok(text.includes(`the first ${listed}`), text);
});

test('the chapter on documents names the three buttons that move one, as its heading does', () => {
  const heading = screenFile('pages/workItem/CaseHeader.tsx');
  assert.match(heading, /\{SIMPLE_STAGE_LABEL\[s\]\}/);
  const cases = MANUAL.flatMap((c) => c.sections).find((s) => s.id === 'cases')!;
  const names = SIMPLE_STAGES.map((s) => SIMPLE_STAGE_LABEL[s]);
  assert.ok(cases.paragraphs.some((p) => names.every((name) => boldIn(p).includes(name))), `a paragraph names ${names.join(', ')}`);
});

/** The part of a page from one phrase to the next, so a control of the same name elsewhere on it is not taken for this one. */
const partOf = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `the page holds "${from}", then "${to}"`);
  return source.slice(start, end);
};

test('helping a person sign in names the button each confirmation has, and asks a second staff member before Carry out', () => {
  const w = workflowOf('admin-sign-in-help');
  const steps = w.steps.map((s) => s.text);
  const copy = partOf(screenFile('admin/accounts/useAccounts.ts'), 'ACTION_COPY', 'APPROVAL_STATUS');
  const confirms = steps.find((t) => t.startsWith('Read the confirmation')) ?? '';
  for (const kind of ['unlock', 'logout', "'temporary-password'", "'reset-mfa'", "'sign-in'"]) {
    const [, label] = partOf(copy, `  ${kind}: {`, '},').match(/confirm: '([^']+)'/)!;
    assert.ok(boldIn(confirms).includes(label), `the step on the confirmation names "${label}"`);
  }
  // Only the CAC change, and a change that waits for approval, has a field for the reason.
  const page = screenFile('admin/people.tsx');
  const card = partOf(page, 'title={`CAC link for', '</Dialog>');
  assert.ok(card.includes('label="Why"') && card.includes('>Save</Button>'));
  assert.ok(steps.some((t) => boldIn(t).includes('CAC link') && boldIn(t).includes('Why') && boldIn(t).includes('Save')));
  const approval = steps.filter((t) => boldIn(t).includes('Carry out'));
  assert.equal(approval.length, 1, 'one step names Carry out');
  assert.ok(boldIn(approval[0]).includes('Ask for approval') && approval[0].indexOf('Ask for approval') < approval[0].indexOf('Carry out'));
  assert.match(approval[0], /temporary password, a second-factor reset or a CAC change/, 'and says which changes wait');
  assert.match(w.result, /reason where one was asked/);
});

test('enrolling a formation makes every choice before Create join code, which makes the code at once', () => {
  const steps = workflowOf('create-join-code').steps.map((s) => s.text);
  const makes = steps.findIndex((t) => t.includes('**Create join code**'));
  const chooses = steps.findIndex((t) => ['Role on arrival', 'Uses', 'Works for'].every((name) => boldIn(t).includes(name)));
  assert.match(screenFile('components/unitAdmin/JoinCodes.tsx'), /onClick=\{create\}[^>]*>(<[^>]+>)?Create join code</, 'the button makes the code without asking');
  assert.ok(chooses >= 0 && makes > chooses, steps.join(' '));
});

test('granting a Unit Instance role names the fields of its dialog, and no other', () => {
  const dialog = partOf(screenFile('console/sections.tsx'), 'title="Grant a Unit Instance role"', '</Dialog>');
  const fields = [...dialog.matchAll(/ label="([^"]+)"/g)].map((m) => m[1]);
  const step = workflowOf('grant-instance-role').steps.map((s) => boldIn(s.text)).find((names) => names.includes('Person'))!;
  assert.deepEqual(step, fields);
});

test('changing an assignment says how to find the roster’s button, which shows no word', () => {
  assert.match(screenFile('pages/team/Roster.tsx'), /aria-label=\{`Change \$\{p\.last_name\}’s billet`\}[^>]*><PenLine /);
  const step = workflowOf('change-assignment').steps.find((s) => s.text.includes('beside the Marine'))!;
  assert.match(step.text, /shows a pen/);
  assert.deepEqual(boldIn(step.text), [], 'no name in bold that the row does not show');
});

test('setting up a Unit Instance names every field its forms require, and the button on the row it starts from', () => {
  const duty = workflowOf('duty-config').steps.flatMap((s) => boldIn(s.text));
  const version = partOf(screenFile('console/config/DutyScoring.tsx'), 'title="New scoring version"', '</Dialog>');
  const required = [...version.matchAll(/<Field label="([^"]+)" required/g)].map((m) => m[1]);
  assert.deepEqual(required, ['Takes effect', 'Why it changes']);
  for (const name of required) assert.ok(duty.includes(name), `the scoring steps name "${name}"`);

  const guidance = workflowOf('case-guidance');
  const told = guidance.steps.flatMap((s) => boldIn(s.text));
  const form = partOf(screenFile('components/CaseGuidance.tsx'), 'export function GuidanceDialog', '</Dialog>');
  const [, validated, approved] = form.match(/<Field label=\{draft\.authority === 'validated_sme_workflow' \? '([^']+)' : '([^']+)'\} required>/)!;
  for (const name of [...[...form.matchAll(/<Field label="([^"]+)" required/g)].map((m) => m[1]), validated, approved]) assert.ok(told.includes(name), `the guidance steps name "${name}"`);
  assert.match(form, /<Field label="Effective" hint/, 'the day it starts is not required');
  assert.match(guidance.needs.join(' '), /starts later/, 'and the manual does not ask for one');
  // The row's button first, then the dialog's.
  assert.deepEqual(boldIn(guidance.troubleshooting[0].fix), ['Retire', 'Retire it', 'New wording']);
});

test('creating a unit gives each button the page it stands on', () => {
  assert.match(screenFile('console/config/UnitsAndTeams.tsx'), /kind: 'set'/);
  assert.match(screenFile('pages/team/Units.tsx'), /kind: 'transfer'/);
  const steps = workflowOf('manage-units').steps.map((s) => s.text);
  const leads = steps.filter((t) => t.includes('**Set leader**'));
  const hands = steps.filter((t) => t.includes('**Transfer**'));
  assert.ok(leads.length === 1 && hands.length === 1 && leads[0] !== hands[0], steps.join(' '));
  assert.match(leads[0], /^In the console, /);
  assert.match(hands[0], /^On \*\*Administration → Units\*\*, /);
});

test('the Work and reports steps name its panels and fields as the page draws them', () => {
  const page = screenFile('console/config/WorkAndReports.tsx');
  const drawn = [...page.matchAll(/<(?:Panel title|Field label)="([^"]+)"|<Switch[^>]* label="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
  for (const s of workflowOf('work-settings').steps.slice(1, -1)) {
    for (const name of boldIn(s.text)) assert.ok(drawn.includes(name), `"${name}" is a panel or a field of the page, of ${drawn.join(', ')}`);
  }
});

test('putting a value back says which column holds it, as the button restores what stood before the change', () => {
  assert.match(screenFile('components/SettingHistory.tsx'), /Put back<span className="sr-only"> [^<]*describeValue\(c\.setting, c\.before\)/);
  const first = workflowOf('put-back').steps.find((s) => s.text.includes('**Put back**'))!;
  assert.ok(boldIn(first.text).includes('Before'), first.text);
});

test('the Vantage access switch is described as taking effect when it is turned, with nothing to save', () => {
  assert.match(screenFile('console/sections.tsx'), /onChange=\{\(v\) => void setVantageAccess\(/);
  const steps = workflowOf('support-access-setting').steps.map((s) => s.text);
  assert.deepEqual(steps.filter((t) => /\bsave\b/i.test(t)), []);
  assert.ok(steps.some((t) => t.includes('as soon as you turn it')), steps.join(' '));
});

test('creating a role names the fold that holds Position and Color, and both pictures of Roles say what they show', () => {
  const page = screenFile('components/unitAdmin/UnitRoles.tsx');
  const [, fold] = page.match(/<summary [^>]*>([^<]+)<\/summary>/)!;
  const folded = [...partOf(page, `>${fold}</summary>`, '</details>').matchAll(/<Field label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(folded, ['Position', 'Color']);
  for (const s of workflowOf('create-role').steps) {
    if (folded.some((name) => boldIn(s.text).includes(name))) assert.ok(boldIn(s.text).includes(fold), `"${s.text}" opens ${fold} first`);
  }
  assert.ok(workflowOf('create-role').steps.some((s) => boldIn(s.text).includes(fold)));
  // The range is under Position, and Color is named between the two, so the sentence says which field it means.
  assert.match(page, /<Field label="Position" hint=\{`0 to \$\{highest\}`\}/);
  assert.ok(workflowOf('create-role').steps.some((s) => /The \*\*Position\*\* field shows the range you may use\./.test(s.text)));
  // The form as pictured, with the fold closed; and the button each role has.
  const editor = SCREEN_INDEX.get('role-editor')!;
  assert.ok(editor.alt.includes(fold) && editor.caption.toLowerCase().includes(fold.toLowerCase()), editor.alt);
  assert.match(page, /<UserPlus [^>]*\/>Add person</);
  assert.match(SCREEN_INDEX.get('roles-page')!.alt, /Add person/);
  assert.doesNotMatch(SCREEN_INDEX.get('roles-page')!.alt, /Grant/);
});

/** The names of the roles that carry a permission, in the plural, and of the ones that do not. */
const holders = <R extends { label: string; permissions: readonly string[] }>(roles: Record<string, R>, permission: string) => {
  const plural = (r: R) => (/Support$/.test(r.label) ? r.label : `${r.label}s`);
  const all = Object.values(roles);
  return { held: all.filter((r) => r.permissions.includes(permission)).map(plural), not: all.filter((r) => !r.permissions.includes(permission)).map(plural) };
};
/** Whether a passage names a role: "Unit Managers" inside "Lead Unit Managers" is another role. */
const namesRole = (text: string, role: string) => new RegExp(`(?<!Lead )${role}\\b`).test(text);

test('the manual says who reads the audit trail, who answers a Vantage access request and who helps with sign-in as the roles do', () => {
  const trail = holders(ORG_ROLES, 'org.audit');
  const access = holders(ORG_ROLES, 'org.access');
  assert.ok(trail.held.length > access.held.length && access.held.length > 0);
  const reads = workflowOf('read-audit-trail').permissions;
  for (const role of trail.held) assert.ok(namesRole(reads, role), `reading the audit trail: ${role}`);
  // The request and its history show to whoever reads the audit trail; the answer is the narrower permission's.
  const [decides, ...sees] = workflowOf('approve-support').permissions.split('. ');
  for (const role of access.held) assert.ok(namesRole(decides, role), `deciding: ${role}`);
  for (const role of access.not) assert.ok(!namesRole(decides, role) && namesRole(sees.join('. '), role) === trail.held.includes(role), `seeing: ${role}`);
  const looking = workflowOf('service-overview').mistakes.find((m) => m.includes('approve or refuse'))!;
  assert.ok(access.held.every((role) => namesRole(looking, role)) && !access.not.some((role) => namesRole(looking, role)), looking);
  // The role as the console describes it, and as the manual's table does.
  const row = MANUAL.flatMap((c) => c.sections).find((s) => s.id === 'unit-instance-roles')!.table!.rows.find(([role]) => role === ORG_ROLES.admin.label)!;
  for (const text of [ORG_ROLES.admin.description, row[1]]) assert.match(text, /[Rr]eads the audit trail/);

  const help = workflowOf('admin-sign-in-help').permissions;
  for (const role of holders(PLATFORM_ROLES, 'platform.accounts').held) assert.ok(namesRole(help, role), `helping with sign-in: ${role}`);
  // Whoever helps with sign-in issues what the first chapter's reader signs in with. It names one of each, not several.
  for (const id of ['first-sign-in', 'sign-in-link']) {
    for (const role of ['Unit Manager', 'Vantage Administrator', 'Vantage Support']) assert.ok(workflowOf(id).permissions.includes(role), `${id}: ${role}`);
  }
  // A second step reached without the phone: the link under its field, by its words.
  const lost = MANUAL.flatMap((c) => c.sections).flatMap((s) => s.table?.rows ?? []).find(([problem]) => problem === 'The device with your second factor is lost')!;
  assert.ok(screenFile('pages/login/SignInForms.tsx').includes("'Use a recovery code'") && lost[2].includes('Use a recovery code'), lost[2]);
});

test('the manual gives the Vantage Administrator console to everyone who holds a Vantage role, as the menu does', () => {
  assert.match(screenFile('lib/useNav.ts'), /when\.staff && !identity\?\.platform\?\.roles\.length/);
  const shows = [
    ...MANUAL.flatMap((c) => c.sections).flatMap((s) => s.table?.rows ?? []).filter((r) => r.some((cell) => /Vantage Administrator console$/.test(cell))).map((r) => r.at(-1)!).filter((cell) => cell !== 'Running the service.'),
    workflowOf('service-overview').permissions,
    workflowOf('service-overview').troubleshooting.find((t) => t.problem.includes('not in the menu'))!.fix,
    ...MANUAL.flatMap((c) => textsOf(c)).filter((t) => t.includes('opens the account menu') && t.includes('**Vantage Administrator console**')),
  ];
  assert.equal(shows.length, 5, shows.join(' '));
  for (const text of shows) {
    assert.match(text, /Vantage role/, text);
    assert.doesNotMatch(text, /Vantage Administrators/, text);
  }
});

test('checking the service names the panels of the console’s home, and no other', () => {
  const tiles = [...partOf(screenFile('admin/home.tsx'), 'const tiles: HomeTile[]', '];').matchAll(/ title: '([^']+)'/g)].map((m) => m[1]);
  const step = workflowOf('service-overview').steps.find((s) => boldIn(s.text).includes('Health'))!;
  for (const name of boldIn(step.text)) assert.ok(tiles.includes(name), `"${name}" is a panel of the console’s home, of ${tiles.join(', ')}`);
});

test('setting a retention schedule names the button for a first schedule and for one that exists', () => {
  const [, exists, first] = screenFile('components/GovernanceConsole.tsx').match(/\{s \? '([^']+)' : '([^']+)'\}<\/Button>/)!;
  const step = workflowOf('run-retention').steps.map((s) => boldIn(s.text)).find((names) => names.includes('Keep for'))!;
  assert.ok(step.includes(first) && step.includes(exists), `${step.join(', ')}: "${first}" and "${exists}"`);
});

test('denying a Vantage access request offers a note, and asks for no reason', () => {
  const dialog = partOf(screenFile('console/sections.tsx'), "'Deny this request?'", '</Dialog>');
  assert.match(dialog, /<Field label="Note" hint="optional;/);
  const step = workflowOf('approve-support').steps.find((s) => boldIn(s.text).includes('Deny'))!;
  assert.ok(boldIn(step.text).includes('Note'), step.text);
  assert.doesNotMatch(step.text, /reason/);
});

test('the access log is said to show what its table shows, which has no column for the unit', () => {
  assert.match(screenFile('components/unitAdmin/AccessLog.tsx'), /^ +oneUnit$/m, 'the page leaves the unit column out');
  assert.doesNotMatch(workflowOf('read-access-log').result, /the unit/);
});

/**
 * Names in the manual that no file holds whole, because the page builds them, each with the code that does. A name goes
 * here only when it cannot be written as one: a name the screens no longer show is corrected in the manual instead.
 */
const BUILT: Record<string, [file: string, code: RegExp]> = {
  ...Object.fromEntries(['Add task', 'Add project', 'Add training', 'Add award'].map((name) => [name, ['components/RecordDialog.tsx', /`Add \$\{noun\.toLowerCase\(\)\}`/]])),
  'Activity updated': ['components/recordDialog/useRecordDialog.ts', /`\$\{noun\} \$\{draft\.id \? 'updated' : 'added'\}\.`/],
  'It is on your assigned list now': ['pages/workbench/useQueue.ts', /\. It is on your assigned list now\.`/],
  'Change all': ['pages/team/Roster.tsx', />Change \{chosen\.length === 1 \? 'one' : `all \$\{/],
  'Keep the first 100': ['pages/workbench/QueueControls.tsx', />Keep the first \{BULK_WORK_LIMIT\}</],
  'Export JEPES input PDF': ['pages/Reports.tsx', />Export \{meta\.inputName\} PDF</],
  'Export FITREP input PDF': ['pages/Reports.tsx', />Export \{meta\.inputName\} PDF</],
  'History sealed': ['pages/workItem/IntegrityBadge.tsx', /`History sealed · \$\{/],
};
/** Parts of every screen that carry no label, which the chapter on the interface names to describe them. */
const PARTS = ['The menu', 'The top bar', 'The page'];

test('every name the manual puts in bold is one the app shows', () => {
  const sources = ['src', 'shared'].flatMap((dir) => readdirSync(join(PROJECT_ROOT, dir), { recursive: dir === 'src', withFileTypes: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name)).map((f) => join(f.parentPath, f.name)));
  // Help, the tutorials and the list of changes write about the screens as the manual does, so they prove nothing.
  const app = sources.filter((f) => !/src\/config\/(?:help|tutorials|changes)\.ts$/.test(f.replaceAll('\\', '/')));
  assert.equal(sources.length - app.length, 3);
  const plain = (text: string) => text.replace(/\\?[’‘']/g, "'");
  const code = plain(app.map((f) => readFileSync(f, 'utf8')).join('\n'));
  // A label begins where a string or an element's text does and ends with it, or before a value or a full stop. A phrase
  // from the middle of a sentence, or from a comment, is not a name on the screen.
  const shown = (name: string) => {
    for (let i = code.indexOf(name); i >= 0; i = code.indexOf(name, i + 1)) {
      if (/[>"'`}]\s*$/.test(code.slice(Math.max(0, i - 24), i)) && /^(?:[<"'`{.:,?]|\s*[<$({·])/.test(code.slice(i + name.length, i + name.length + 24))) return true;
    }
    return false;
  };
  const names = new Map<string, string>();
  for (const c of MANUAL) for (const text of textsOf(c)) for (const name of boldIn(text)) if (!name.includes(' → ')) names.set(name.replace(/[.:]$/, ''), c.id);
  assert.ok(names.size > 500, `${names.size} names`);
  // The check itself: a name nothing shows, and a phrase found only inside a sentence, are both refused.
  assert.ok(shown('Create join code') && !shown('Create a muster code') && !shown('claim lapses'));
  const unknown = [...names].filter(([name]) => !(name in BUILT) && !PARTS.includes(name) && !shown(plain(name))).map(([name, chapter]) => `${chapter}: ${name}`);
  assert.deepEqual(unknown, [], 'a bold name is what its screen shows');
  for (const [name, [file, built]] of Object.entries(BUILT)) {
    assert.ok(names.has(name), `the manual still names "${name}"`);
    assert.match(screenFile(file), built, `${file} builds "${name}"`);
  }
});

test('every picture the manual shows is taken, the size of the screen it was taken on, and every picture taken is shown', () => {
  const shown = MANUAL.flatMap(screensOf);
  for (const id of shown) assert.ok(SCREEN_INDEX.has(id), `${id} is in shared/manual/screens.ts`);
  assert.deepEqual([...new Set(shown)].sort(), SCREENS.map((s) => s.id).sort(), 'every screen is shown somewhere');
  assert.equal(new Set(SCREENS.map((s) => s.file)).size, SCREENS.length, 'a file twice');
  for (const s of SCREENS) {
    const file = join(PROJECT_ROOT, 'public', 'manual', s.file);
    assert.ok(existsSync(file), `${s.file} is taken: npm run manual:screens`);
    assert.deepEqual(jpegSize(readFileSync(file)), { width: 1280, height: 800 }, `${s.file} is a JPEG of the 1280 by 800 screen`);
    assert.ok(statSync(file).size < 300_000, `${s.file} is under 300 KB`);
    assert.ok(sentence(s.caption) && sentence(s.alt), `${s.id}: its caption and alternative text`);
  }
  for (const c of MANUAL) {
    const numbers = [...figuresOf(c).values()];
    assert.deepEqual(numbers, numbers.map((_, i) => `${c.number}-${i + 1}`), `${c.id}: its figures are numbered in order`);
  }
});

test('the printed manual holds every chapter and every part of every workflow, the pictures and the glossary, under the handling line', async () => {
  const pdf = await renderManualPdf({ marking: 'HANDLING LINE FOR THE TEST', version: '9.9.9' });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const pages = pdfLayout(pdf);
  const text = pages.map((p) => p.runs.map((r) => r.text).join(' ')).join('\n');
  const squeezed = text.replace(/\s+/g, ' ');
  for (const c of MANUAL) assert.ok(squeezed.includes(c.title), c.title);
  for (const { workflow } of workflowsOf()) assert.ok(squeezed.includes(workflow.title), workflow.title);
  for (const name of Object.values(WORKFLOW_PARTS)) assert.ok(squeezed.includes(name.toUpperCase()), name);
  assert.ok(squeezed.includes('Glossary') && squeezed.includes('Stands for'));
  for (const [i, p] of pages.entries()) assert.equal(p.runs.filter((r) => r.text === 'HANDLING LINE FOR THE TEST').length, 2, `page ${i + 1}: the handling line at its top and foot`);
  const pictures = pdf.toString('latin1').match(/\/Subtype \/Image/g) ?? [];
  assert.ok(pictures.length >= SCREENS.length, `${pictures.length} pictures drawn`);
  assert.ok(squeezed.includes('Settings › Security'), 'a path through the menu, with a mark the fonts print');
});

test('anyone signed in downloads the manual, and nobody signed out does', async () => {
  const app = await startApp();
  try {
    assert.equal((await app.call('GET', '/api/manual.pdf', { binary: true })).status, 401);
    await app.setupOperator();
    const marine = await app.register('manualreader');
    const res = await app.call('GET', '/api/manual.pdf', { token: marine.token, binary: true });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="vantage-manual.pdf"');
    assert.equal(res.buffer!.subarray(0, 5).toString(), '%PDF-');
    const again = await app.call('GET', '/api/manual.pdf', { token: marine.token, binary: true });
    assert.ok(again.buffer!.equals(res.buffer!), 'drawn once, then the same book again');
  } finally {
    await app.close();
  }
});
