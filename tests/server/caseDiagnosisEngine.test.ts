import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS } from '../../shared/diagnosisTerms.ts';
import {
  DIAGNOSIS_ENGINE, STATEMENT_LABELS, diagnoseCase, diagnosisForBrief, issueReading, orderStatements, recommendationKey, summarize,
  type CaseDiagnosis, type DiagnosisInput, type FeedbackSignal, type GuidanceEntry, type Statement,
} from '../../shared/caseDiagnosis.ts';
import { ACTION_KIND_KEYS, STEP_ACTION } from '../../shared/caseActions.ts';
import { FORMULAS, PROCEDURES, PROCEDURE_VERSIONS } from '../../shared/procedures.ts';
import { PROVENANCE, provenanceOf } from '../../shared/procedureTypes.ts';

/**
 * The automatic financial case diagnoser (ADR-0022), read as a pure function: what it says about a case from
 * the case alone, every statement labelled, every recommendation ranked by its source, and never inference as policy.
 */

let n = 0;
const ev = (kind: string, body: Record<string, unknown>, actor: string | null = 'u1') =>
  ({ id: `e${++n}`, kind, actor_id: actor, occurred_at: `2026-11-01T10:${String(n % 60).padStart(2, '0')}:00Z`, body });
const item = (over: Partial<DiagnosisInput['item']> = {}): DiagnosisInput['item'] =>
  ({ title: 'Open balance', reference: 'SYN-1', due_date: null, created_at: '2026-10-20T00:00:00Z', stage: 'not_started', filename: null, source_row: null, ...over });
const all = (d: CaseDiagnosis) => d.sections.flatMap((s) => s.statements);
const section = (d: CaseDiagnosis, key: string) => d.sections.find((s) => s.key === key)!.statements;
const texts = (list: Statement[]) => list.map((s) => s.text).join('\n');

const sop = (over: Partial<GuidanceEntry> = {}): GuidanceEntry => ({ id: 'g-sop', authority: 'approved_local_sop', issue: 'udou', section: 'research', text: 'Ask the supply chief for the back-order report first.', citation: 'G-8 SOP 7300.2 para 4.b', enterprise: false, effective_on: null, ...over });
const policy = (over: Partial<GuidanceEntry> = {}): GuidanceEntry => ({ id: 'g-pol', authority: 'official_policy', issue: 'udou', section: 'research', text: 'Review each unliquidated obligation for validity.', citation: 'DoD 7000.14-R Vol 3 Ch 8 para 080502', enterprise: true, effective_on: '2026-01-01', ...over });
const example = (over: Partial<GuidanceEntry> = {}): GuidanceEntry => ({ id: 'g-case', authority: 'historical_case', issue: 'udou', section: 'research', text: 'The receipt was signed but never keyed.', citation: 'Document N001, resolved 2026-09-01', enterprise: false, effective_on: '2026-09-02', cause: 'receipt_not_recorded', case: { id: 'w-old', title: 'N001' }, ...over });

/** A UDOU case: imported figures that show it, no procedure applied yet. */
const udouSheet: DiagnosisInput = {
  item: item({ title: 'Undelivered order', reference: 'OB-2', filename: 'balances.csv', source_row: 3 }),
  sheet: [
    { field: 'commitment', column: 'Commitment', value: '100.00' }, { field: 'obligation', column: 'Obligation', value: '100.00' },
    { field: 'delivered', column: 'Delivered', value: '50.00' }, { field: 'paid', column: 'Paid', value: '50.00' },
    { field: 'purchase_method', column: 'Method', value: 'GCSS-MC' },
  ],
  events: [], procedure: null, today: '2026-11-02',
};

test('it answers in the specification’s order, every statement carries one of the five labels, and every recommendation its source and rank', () => {
  const d = diagnoseCase({ ...udouSheet, guidance: [sop(), policy()] });
  assert.deepEqual(d.sections.map((s) => s.key), SECTIONS.map((s) => s.key));
  assert.deepEqual(d.sections.map((s) => s.title), ['Issue type', 'Probable cause', 'Missing information', 'Research needed', 'Systems to inspect', 'Calculations', 'Corrective action', 'Supporting documents', 'Approvals', 'Downstream effects', 'Verification', 'Resolution criteria']);
  for (const s of all(d)) {
    assert.ok((STATEMENT_LABELS as readonly string[]).includes(s.label), s.text);
    if (s.label === 'recommendation') {
      assert.ok(s.basis, `a recommendation names its source: ${s.text}`);
      assert.equal(s.basis!.rank, provenanceOf(s.basis!.authority).rank, 'its rank is its source’s, never raised');
    }
  }
  assert.equal(d.ai, false);
  assert.ok(d.limits.includes('No AI wrote this diagnosis.'));
  assert.deepEqual(d.engine, DIAGNOSIS_ENGINE);
  const counted = Object.fromEntries(STATEMENT_LABELS.map((l) => [l, all(d).filter((s) => s.label === l).length]));
  assert.deepEqual(d.counts, counted, 'the counts are the statements’ own');
});

test('within a section, facts come first, then derived values, then recommendations in provenance order, then unknowns and decisions', () => {
  const d = diagnoseCase({ ...udouSheet, procedure: PROCEDURES.udou_research, events: [ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version }, null)], guidance: [example(), sop(), policy(), sop({ id: 'g-wf', authority: 'validated_sme_workflow', text: 'Workflow step.', citation: 'SME workflow 3' })] });
  const labelOrder = STATEMENT_LABELS as readonly string[];
  for (const s of d.sections) {
    const labels = s.statements.map((x) => labelOrder.indexOf(x.label));
    assert.deepEqual(labels, [...labels].sort((a, b) => a - b), `${s.title} is in label order`);
    const ranks = s.statements.filter((x) => x.label === 'recommendation').map((x) => x.basis!.rank);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `${s.title} weighs its recommendations in provenance order`);
  }
  const research = section(d, 'research').filter((s) => s.label === 'recommendation').map((s) => s.basis!.authority);
  assert.deepEqual(research.slice(0, 3), ['official_policy', 'approved_local_sop', 'validated_sme_workflow'], 'official policy, then the command’s SOP, then a validated workflow');
  assert.equal(research.at(-1), 'historical_case', 'a past document ranks below the training reference');
  const fromCase = section(d, 'research').find((s) => s.basis?.authority === 'historical_case')!;
  assert.equal(fromCase.basis!.case_id, 'w-old', 'a validated example links its own document');
  // orderStatements is the rule itself: a shuffled list comes back in the same label and rank order.
  const key = (s: Statement) => `${s.label}:${s.basis?.rank ?? '-'}`;
  const shuffled = [...section(d, 'research')].reverse();
  assert.deepEqual(orderStatements(shuffled).map(key), section(d, 'research').map(key));
});

test('the provenance ladder is the specification’s six tiers, with the training reference and an unvalidated walkthrough between them', () => {
  assert.deepEqual(PROVENANCE.map((p) => p.authority), ['official_policy', 'official_system_guidance', 'approved_local_sop', 'validated_sme_workflow', 'training_reference', 'historical_case', 'sme_walkthrough', 'case_feedback', 'vantage_inference', 'ai_inference']);
  assert.deepEqual(PROVENANCE.map((p) => p.tier), [1, 2, 3, 4, null, 5, null, null, 6, 6]);
  const d = diagnoseCase({ ...udouSheet, guidance: [sop(), policy()] });
  assert.deepEqual(d.sources.map((s) => s.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const by = Object.fromEntries(d.sources.map((s) => [s.authority, s]));
  assert.equal(by.official_policy.on_file, 1);
  assert.equal(by.official_system_guidance.on_file, 0, 'a tier with nothing on file says so');
  assert.equal(by.training_reference.on_file, null, 'the training reference ships with Vantage; it is not put on file');
  assert.ok(by.training_reference.used > 0);
  assert.equal(by.ai_inference.used, 0, 'the rule diagnosis never draws on AI');
});

test('figures and an error label read as derived values; words alone read as inference, ranked last, and nothing is built on them', () => {
  const figures = diagnoseCase(udouSheet);
  assert.equal(figures.issue.key, 'udou');
  assert.equal(figures.issue.how, 'figures');
  const read = section(figures, 'issue_type').find((s) => s.label === 'derived_value')!;
  assert.match(read.text, /UDOU \$50\.00 open/);
  assert.equal(read.basis!.authority, 'training_reference');
  assert.ok(section(figures, 'probable_cause').some((s) => /^Possible cause:/.test(s.text)), 'a reading from the figures offers the reference’s causes');
  assert.ok(section(figures, 'issue_type').some((s) => s.label === 'decision_required' && /Apply a procedure/.test(s.text)), 'a person confirms the issue type by applying a procedure');

  const label = diagnoseCase({ item: item({ title: 'Row 7' }), sheet: [{ field: 'error_text', column: 'Error', value: 'Invoice on hold: quantity billed exceeds quantity received' }], events: [], procedure: null, today: '2026-11-02' });
  assert.equal(label.issue.key, 'invoice_hold');
  assert.equal(label.issue.how, 'error_label');

  const words = diagnoseCase({ item: item({ title: 'Outstanding travel order for TAD to Quantico' }), events: [], procedure: null, today: '2026-11-02', guidance: [sop({ issue: 'oto', section: 'probable_cause', text: 'OTO SOP step.' }), policy({ issue: 'any', section: 'resolution_criteria', text: 'Any-issue policy.' })] });
  assert.equal(words.issue.key, 'oto');
  assert.equal(words.issue.how, 'words');
  const lead = section(words, 'issue_type').find((s) => s.label === 'recommendation')!;
  assert.equal(lead.basis!.authority, 'vantage_inference');
  assert.equal(lead.basis!.rank, 9);
  assert.ok(!all(words).some((s) => /^Possible cause:|^If /.test(s.text)), 'no cause or correction is built on a reading from words');
  assert.ok(!texts(all(words)).includes('OTO SOP step.'), 'the issue’s own guidance waits until a person confirms the issue');
  assert.ok(texts(all(words)).includes('Any-issue policy.'), 'guidance for any issue still applies');
  assert.ok(section(words, 'issue_type').some((s) => s.label === 'decision_required'));
  for (const s of all(words)) if (s.basis?.authority === 'vantage_inference') assert.notEqual(s.label, 'known_fact', 'inference is never a fact');

  const nothing = diagnoseCase({ item: item({ title: 'Staff a birthday card' }), events: [], procedure: null, today: '2026-11-02' });
  assert.equal(nothing.issue.key, null);
  assert.ok(section(nothing, 'issue_type').some((s) => s.label === 'unknown'));
  assert.ok(section(nothing, 'issue_type').some((s) => s.label === 'decision_required'));
});

test('a blank or a dash is unknown, never zero, and the figures it would need are named', () => {
  const d = diagnoseCase({
    item: item({ title: 'Open commitment', reference: 'OB-1', filename: 'balances.csv', source_row: 2 }),
    sheet: [{ field: 'commitment', column: 'Commitment', value: '100.00' }, { field: 'obligation', column: 'Obligation', value: '-' }, { field: 'delivered', column: 'Delivered', value: '' }, { field: 'paid', column: 'Paid', value: '\u2014' }],
    events: [], procedure: null, today: '2026-11-02',
  });
  assert.equal(d.issue.key, 'ocmt');
  const missing = section(d, 'missing_information');
  for (const f of ['Obligation', 'Delivered', 'Paid']) assert.ok(missing.some((s) => s.label === 'unknown' && s.text.startsWith(`${f}: not shown`)), f);
  assert.ok(!section(d, 'calculations').some((s) => s.label === 'known_fact' && /^Obligation: \$0\.00/.test(s.text)), 'a dash is not recorded as $0.00');
  assert.ok(section(d, 'calculations').some((s) => s.label === 'known_fact' && s.text === 'Commitment: $100.00.' && /balances\.csv, row 2, column “Commitment”/.test(String(s.from))), 'a fact says where it came from');
});

test('figures that are all zero, cover each other or hold a credit are said as they are, never as an empty sentence or as missing', () => {
  const sheetOf = (c: string, o: string, d: string, p: string): DiagnosisInput => ({
    item: item({ title: 'Balance row', reference: 'OB-9', filename: 'balances.csv', source_row: 9 }),
    sheet: [{ field: 'commitment', column: 'Commitment', value: c }, { field: 'obligation', column: 'Obligation', value: o }, { field: 'delivered', column: 'Delivered', value: d }, { field: 'paid', column: 'Paid', value: p }],
    events: [], procedure: null, today: '2026-11-02',
  });
  const whole = (d: CaseDiagnosis) => all(d).map((s) => `${s.text} ${s.detail || ''}`);
  const issueUnknown = (d: CaseDiagnosis) => section(d, 'issue_type').find((s) => s.label === 'unknown' && s.text === 'The issue type.')?.detail;
  const figuresMissing = (d: CaseDiagnosis) => section(d, 'missing_information').some((s) => s.text.startsWith('The lifecycle figures:'));

  // Every figure read as zero on a document that follows the UDOU procedure, as after an award was recouped.
  const seen = (field: string) => ev('observation', { field, source: 'user', amount_cents: 0 });
  const zero = diagnoseCase({
    item: item(), procedure: PROCEDURES.udou_research, today: '2026-11-02',
    events: [ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version }), seen('commitment_amount'), seen('obligation_amount'), seen('delivered_amount'), seen('paid_amount')],
  });
  for (const line of whole(zero)) assert.doesNotMatch(line, /show \.|show\s*$/, line);
  assert.ok(section(zero, 'issue_type').some((s) => s.label === 'derived_value' && s.text === 'The figures show nothing posted: every figure read is zero.'), texts(section(zero, 'issue_type')));
  assert.ok(section(zero, 'issue_type').some((s) => s.detail === 'The document follows the UDOU procedure, but the figures show nothing posted.'), texts(section(zero, 'issue_type')));

  // A row whose phases cover each other names no issue, and its figures are on the case.
  const covered = diagnoseCase(sheetOf('100.00', '100.00', '100.00', '100.00'));
  assert.equal(covered.issue.key, null);
  assert.equal(issueUnknown(covered), 'Nothing on the document names an error the reference knows, and the figures show nothing open.');
  assert.equal(figuresMissing(covered), false, 'figures that are recorded are not asked for');

  // A credit: the four figures are facts, and they are not compared.
  const credit = diagnoseCase(sheetOf('100.00', '100.00', '100.00', '-50.00'));
  assert.ok(section(credit, 'calculations').some((s) => s.label === 'known_fact' && s.text === 'Paid: \u2212$50.00.'), texts(section(credit, 'calculations')));
  assert.equal(issueUnknown(credit), 'Nothing on the document names an error the reference knows, and the figures are not compared: Paid is a credit.');
  assert.equal(figuresMissing(credit), false, 'figures that are recorded are not asked for');
  assert.ok(section(credit, 'missing_information').some((s) => s.label === 'unknown' && s.text === 'How the phases compare.' && s.detail === 'Paid is a credit (\u2212$50.00). The reference compares what is posted in each phase, so nothing is worked out from these figures.'), texts(section(credit, 'missing_information')));

  // Nothing recorded at all is still said to be so.
  const none = diagnoseCase(sheetOf('-', '-', '', ''));
  assert.equal(issueUnknown(none), 'Nothing on the document names an error the reference knows, and no lifecycle figures are recorded.');
  assert.equal(figuresMissing(none), true);
});

test('the day an entry was made, and how long a case has been open, are counted on the reader’s calendar', () => {
  // 0130 UTC on 2 December: still the 1st in Los Angeles, already the 2nd in Tokyo.
  const stamp = '2026-12-02T01:30:00.000Z';
  const events = [
    { id: 'z1', kind: 'procedure_applied', actor_id: 'u1', occurred_at: stamp, body: { procedure: 'udou_research', version: PROCEDURES.udou_research.version } },
    { id: 'z2', kind: 'observation', actor_id: 'u1', occurred_at: stamp, body: { field: 'obligation_amount', source: 'user', system: 'DAI', amount_cents: 10000 } },
  ];
  const read = (zone: string | undefined) => diagnoseCase({ item: item({ created_at: stamp, due_date: '2026-12-31' }), events, procedure: PROCEDURES.udou_research, people: { u1: 'Sgt Vance' }, today: '2026-12-30', zone });
  const says = (d: CaseDiagnosis) => ({
    applied: all(d).find((s) => s.from?.startsWith('Applied by'))?.from,
    recorded: all(d).find((s) => s.from?.startsWith('Recorded by'))?.from,
    open: all(d).find((s) => s.text.startsWith('Open '))?.text,
    due: all(d).find((s) => s.text.startsWith('Due '))?.text,
  });
  assert.deepEqual(says(read('America/Los_Angeles')), { applied: 'Applied by Sgt Vance on 2026-12-01', recorded: 'Recorded by Sgt Vance on 2026-12-01, read in DAI', open: 'Open 29 days in Vantage.', due: 'Due 2026-12-31: 1 day left.' });
  assert.deepEqual(says(read('Asia/Tokyo')), { applied: 'Applied by Sgt Vance on 2026-12-02', recorded: 'Recorded by Sgt Vance on 2026-12-02, read in DAI', open: 'Open 28 days in Vantage.', due: 'Due 2026-12-31: 1 day left.' });
  // With no zone given, or one that does not exist, the day of the stamp itself.
  for (const zone of [undefined, 'Not/AZone']) assert.deepEqual(says(read(zone)), { applied: 'Applied by Sgt Vance on 2026-12-02', recorded: 'Recorded by Sgt Vance on 2026-12-02, read in DAI', open: 'Open 28 days in Vantage.', due: 'Due 2026-12-31: 1 day left.' });
});

test('a cell that holds something nobody can read is said to be unread, not a figure the sheet does not show', () => {
  const at = item({ title: 'Undelivered order', reference: 'OB-2', filename: 'balances.csv', source_row: 3 });
  const sheet: DiagnosisInput['sheet'] = [
    { field: 'commitment', column: 'Commitment', value: '100.00' }, { field: 'obligation', column: 'Obligation', value: '100.00' },
    { field: 'delivered', column: 'Delivered', value: '12,34' }, { field: 'paid', column: 'Paid', value: '-' },
  ];
  const unread = { text: 'Delivered: could not be read from the sheet.', why: /^The cell holds “12,34”, and a figure is never guessed\./ };
  const missingOf = (d: CaseDiagnosis) => section(d, 'missing_information');

  // Read from the sheet alone, before any issue is known.
  const words = diagnoseCase({ item: at, sheet: [sheet![2], sheet![3]], events: [], procedure: null, today: '2026-11-02' });
  const bare = missingOf(words).find((s) => s.text === unread.text);
  assert.match(String(bare?.detail), unread.why);
  assert.ok(missingOf(words).some((s) => s.text === 'Paid: not shown on the sheet.'));
  // The dash a spreadsheet's accounting format draws carries its currency sign, and is read as the import reads it.
  const accounting = diagnoseCase({ item: at, sheet: [{ field: 'paid', column: 'Paid', value: '$ -' }], events: [], procedure: null, today: '2026-11-02' });
  assert.ok(missingOf(accounting).some((s) => s.text === 'Paid: not shown on the sheet.'), texts(missingOf(accounting)));

  // Under a procedure, with the figures the import could read recorded in the history.
  const seen = (field: string, body: Record<string, unknown>, actor: string | null = null) => ev('observation', { field, source: actor ? 'user' : 'source_file', ...body }, actor);
  const applied = ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version });
  const base = [applied, seen('commitment_amount', { amount_cents: 10000 }), seen('obligation_amount', { amount_cents: 10000 }), seen('paid_amount', { not_shown: true })];
  const under = (events: DiagnosisInput['events']) => diagnoseCase({ item: at, sheet, events, procedure: PROCEDURES.udou_research, today: '2026-11-02' });
  const label = PROCEDURES.udou_research.steps.flatMap((s) => s.fields || []).find((f) => f.key === 'delivered_amount')!.label;
  const d = under(base);
  assert.ok(missingOf(d).some((s) => s.text === `${label}: could not be read from the sheet.`), texts(missingOf(d)));
  assert.ok(!missingOf(d).some((s) => s.text.startsWith(`${label}: not shown`)));
  assert.ok(all(d).some((s) => /Not shown: paid\. Could not be read: delivered\. Subtracted as zero/.test(String(s.detail))), 'the arithmetic says which figure was unread');

  // A figure an import recorded stands, and is not said to come from a cell that does not say it.
  const fact = (x: CaseDiagnosis) => section(x, 'calculations').find((s) => s.text === 'Delivered: $50.00.');
  assert.equal(fact(under([...base, seen('delivered_amount', { amount_cents: 5000 })]))?.from, 'Recorded by an import. The Delivered column now holds “12,34”, which could not be read');
  // One a person recorded is theirs, whatever the sheet holds.
  assert.match(String(fact(under([...base, seen('delivered_amount', { amount_cents: 5000 }, 'u1')]))?.from), /^Recorded by A former member/);
});

test('a figure the newest import did not bring in names no file, and one its row still says keeps the file and row', () => {
  const imported = (field: string, body: Record<string, unknown>) => ev('observation', { field, source: 'source_file', system: 'Imported sheet', ...body }, null);
  const first = [
    ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version }),
    imported('commitment_amount', { amount_cents: 10000 }), imported('obligation_amount', { amount_cents: 10000 }),
    imported('delivered_amount', { amount_cents: 5000 }), imported('paid_amount', { amount_cents: 5000 }),
    imported('purchase_method', { value_text: 'gcss' }),
  ];
  const revised = (...changes: string[]) => ev('source_revised', { source_row: 7, changes: changes.map((field) => ({ field, from: 'x', to: 'y' })) });
  const at = item({ title: 'Undelivered order', reference: 'OB-2', filename: 'later.csv', source_row: 7 });
  const read = (events: DiagnosisInput['events'], sheet = udouSheet.sheet!) => {
    const d = diagnoseCase({ item: at, sheet, events, procedure: PROCEDURES.udou_research, today: '2026-11-02' });
    return (figure: string) => section(d, 'calculations').find((s) => s.text.startsWith(`${figure}: $`))?.from;
  };
  const without = (field: string) => udouSheet.sheet!.filter((s) => s.field !== field);

  assert.equal(read(first)('Delivered'), 'Imported from later.csv, row 7', 'imported once, it is the case\u2019s own file');
  const unmapped = read([...first, revised('Note')], without('delivered'));
  assert.equal(unmapped('Delivered'), 'Imported from an earlier sheet', 'the newest import read no Delivered column');
  assert.equal(unmapped('Commitment'), 'Imported from later.csv, row 7', 'its row says the same, so nothing new was recorded');
  const blank = read([...first, revised('Paid')], [...without('paid'), { field: 'paid', column: 'Paid', value: '' }]);
  assert.equal(blank('Paid'), 'Imported from an earlier sheet', 'the cell is blank now');

  const again = { ...imported('delivered_amount', { amount_cents: 8000 }), supersedes_id: first[3].id };
  assert.equal(read([...first, revised('Delivered'), again], without('delivered'))('Delivered'), 'Imported from later.csv, row 7', 'one recorded by the newest import is its own');

  // An unmatched amount is read from the row's own amount, which the history says a reimport changed.
  const umt = PROCEDURES.umt_four_stage;
  const step = umt.steps.find((s) => s.fields?.some((f) => f.key === 'umt_amount'))!.key;
  const brought = [
    ev('procedure_applied', { procedure: umt.key, version: umt.version }),
    imported('error_text', { step, value_text: 'No matching record' }), imported('umt_amount', { step, amount_cents: 2500 }),
  ];
  const doneFrom = (events: DiagnosisInput['events']) => section(diagnoseCase({
    item: at, sheet: [{ field: 'error_text', column: 'Error', value: 'No matching record' }], events, procedure: umt, today: '2026-11-02',
  }), 'research').find((s) => s.text.startsWith('Done: '))?.from;
  assert.equal(doneFrom([...brought, revised('title')]), 'Imported from later.csv, row 7');
  assert.equal(doneFrom([...brought, revised('amount', 'Amount')]), 'Imported from an earlier sheet');
});

test('a decided cause and a verified resolution become known facts, with who recorded them', () => {
  const events = [
    ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version }, null),
    ev('observation', { field: 'commitment_amount', amount_cents: 10000, source: 'source_file' }, null),
    ev('observation', { field: 'obligation_amount', amount_cents: 10000, source: 'source_file' }, null),
    ev('observation', { field: 'delivered_amount', amount_cents: 0, source: 'source_file' }, null),
    ev('observation', { field: 'paid_amount', amount_cents: 0, source: 'source_file' }, null),
  ];
  const causeStep = PROCEDURES.udou_research.steps.find((s) => s.kind === 'decision' && s.key === 'cause')!;
  const choice = causeStep.decision!.choices.find((c) => c.key !== 'refer_for_review')!;
  const decided = diagnoseCase({ item: item({ stage: 'researching' }), events: [...events, ev('decision', { decision: causeStep.decision!.key, choice: choice.key, rationale: 'Signed receipt on file.' })], procedure: PROCEDURES.udou_research, today: '2026-11-02', people: { u1: 'Sgt Avery' } });
  const cause = section(decided, 'probable_cause');
  assert.ok(cause.some((s) => s.label === 'known_fact' && s.text.includes(choice.label) && /Sgt Avery/.test(String(s.from))), texts(cause));
  assert.ok(!cause.some((s) => /^Possible cause:/.test(s.text)), 'once decided, the other possibilities are not offered as open');
  assert.ok(!cause.some((s) => s.label === 'decision_required'));

  const resolution = PROCEDURES.udou_research.resolvesOn![0];
  const resolved = diagnoseCase({ item: item({ stage: 'resolved' }), events: [...events, ev('decision', { decision: causeStep.decision!.key, choice: choice.key }), ev('verification', { check: resolution.check, result: 'verified', reference: 'OAS 11/02' }), ev('resolved', {}, 'u2')], procedure: PROCEDURES.udou_research, today: '2026-11-02', people: { u1: 'Sgt Avery', u2: 'GySgt Chen' } });
  const criteria = section(resolved, 'resolution_criteria');
  assert.ok(criteria.some((s) => s.label === 'known_fact'), texts(criteria));
  assert.ok(!criteria.some((s) => s.label === 'decision_required'), 'nothing is left for a person to decide about resolving it');
});

test('guidance not yet in effect is not given, and what the error reports say is a fact or a lead, never proof', () => {
  const d = diagnoseCase({
    ...udouSheet,
    guidance: [sop({ text: 'Future SOP.', effective_on: '2027-01-01' })],
    reports: [
      { report: 'Unliquidated obligations', latest_as_of: '2026-11-01', on_latest: true, listed_as_of: '2026-11-01', source_row: 7, status: 'Open', closed: false, amount_cents: 5000, age_days: 40 },
      { report: 'Open commitments', latest_as_of: '2026-11-01', on_latest: false, listed_as_of: '2026-10-15', source_row: 3, status: 'Open', closed: false, amount_cents: 5000, age_days: 20 },
    ],
  });
  assert.ok(!texts(all(d)).includes('Future SOP.'));
  assert.ok(section(d, 'issue_type').some((s) => s.label === 'known_fact' && s.text.startsWith('Listed on the Unliquidated obligations report as of 2026-11-01')));
  const verify = section(d, 'verification');
  assert.ok(verify.some((s) => s.label === 'derived_value' && s.text.startsWith('Still open on the latest Unliquidated obligations report')));
  const gone = verify.find((s) => s.text.startsWith('Not on the latest Open commitments report'))!;
  assert.equal(gone.label, 'derived_value');
  assert.match(String(gone.detail), /not proof it cleared/);
});

test('the same case, guidance and day give the same diagnosis; the summary, the preview reading and the AI brief are drawn from it', () => {
  const input: DiagnosisInput = { ...udouSheet, guidance: [sop(), policy()] };
  const a = diagnoseCase(input);
  const b = diagnoseCase(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(a, b, 'deterministic: no clock, no randomness, no AI');
  assert.deepEqual(summarize(a), { issue: 'UDOU', headline: a.headline, unknown: a.counts.unknown, decisions: a.counts.decision_required });
  assert.deepEqual(issueReading(input), { key: 'udou', short: 'UDOU', how: 'figures' });
  const brief = diagnosisForBrief(a);
  assert.equal(brief.engine, `${DIAGNOSIS_ENGINE.key} ${DIAGNOSIS_ENGINE.version}`);
  const statements = brief.sections.flatMap((s) => s.statements);
  assert.equal(statements.length, all(a).length, 'every statement goes to the brief');
  assert.ok(statements.every((s) => typeof s.label === 'string' && s.label.length > 0), 'with its label');
  assert.ok(statements.some((s) => /Official policy/.test(String(s.source))), 'and its source');
});

test('a procedure an import chose from the words alone stays a lead until a person confirms it, unless the case’s evidence names the same issue', () => {
  const words: DiagnosisInput = { item: item({ title: 'Outstanding travel order', reference: 'TO-9', filename: 'travel.csv', source_row: 2 }), events: [], procedure: null, today: '2026-11-02' };
  const lead = diagnoseCase(words);
  assert.equal(lead.issue.key, 'oto');
  assert.equal(lead.issue.how, 'words');

  // The import ran by u1 put it under the OTO procedure from the words alone: still a lead, nothing built on it.
  const picked = ev('procedure_applied', { procedure: 'oto_research', version: PROCEDURES.oto_research.version, authority: PROCEDURES.oto_research.authority, picked: 'words' });
  const d = diagnoseCase({ ...words, procedure: PROCEDURES.oto_research, events: [picked], people: { u1: 'Sgt Importer' } });
  assert.equal(d.issue.how, 'words', 'an import’s word pick is inference, not a procedure a person applied');
  assert.equal(d.issue.applied, true);
  assert.equal(d.issue.confirmed, false);
  assert.match(d.headline, /a lead, not confirmed/);
  assert.match(texts(section(d, 'issue_type')), /The document follows .* v/);
  const follows = section(d, 'issue_type').find((s) => s.text.startsWith('The document follows'))!;
  assert.match(follows.from || '', /Applied by the import Sgt Importer ran on 2026-11-01, from the words on the row alone/);
  assert.ok(section(d, 'issue_type').some((s) => s.label === 'decision_required' && s.text === 'Confirm the issue type.'));
  assert.ok(section(d, 'issue_type').some((s) => s.basis?.authority === 'vantage_inference'), 'the lead is labelled inference');
  assert.ok(section(d, 'probable_cause').every((s) => s.label !== 'recommendation'), 'no causes are offered on a lead');
  assert.equal(section(d, 'corrective_action').filter((s) => s.label === 'recommendation').length, 0, 'no corrective action is built on a lead');
  assert.ok(d.limits.some((l) => l.includes('until a person confirms it or applies the procedure that fits')));
  const issueGuidance = diagnoseCase({ ...words, procedure: PROCEDURES.oto_research, events: [picked], guidance: [sop({ issue: 'oto' })] });
  assert.ok(!all(issueGuidance).some((s) => s.basis?.guidance_id === 'g-sop'), 'guidance for the issue waits for confirmation');

  const confirmed = diagnoseCase({ ...words, procedure: PROCEDURES.oto_research, events: [picked, ev('procedure_applied', { procedure: 'oto_research', version: PROCEDURES.oto_research.version, confirms: true }, 'u2')], people: { u1: 'Sgt Importer', u2: 'SSgt Lead' } });
  assert.equal(confirmed.issue.how, 'procedure');
  assert.equal(confirmed.issue.confirmed, true);
  assert.doesNotMatch(confirmed.headline, /a lead/);
  assert.match(section(confirmed, 'issue_type').find((s) => s.text.startsWith('The document follows'))!.from || '', /Confirmed by SSgt Lead/);
  assert.ok(!section(confirmed, 'issue_type').some((s) => s.text === 'Confirm the issue type.'));
  assert.ok(section(confirmed, 'probable_cause').some((s) => s.label === 'recommendation'), 'causes are offered once it is confirmed');

  // Figures that show the same condition confirm it without a person; figures or a pick by the plan are never a lead.
  const withFigures: DiagnosisInput = { ...udouSheet, procedure: PROCEDURES.udou_research, events: [ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version, picked: 'words' })] };
  assert.equal(diagnoseCase(withFigures).issue.confirmed, true, 'the figures agree with the pick');
  assert.equal(diagnoseCase(withFigures).issue.how, 'procedure');
  for (const how of ['figures', 'plan']) {
    const other = diagnoseCase({ ...words, procedure: PROCEDURES.oto_research, events: [ev('procedure_applied', { procedure: 'oto_research', version: PROCEDURES.oto_research.version, picked: how })] });
    assert.equal(other.issue.confirmed, true, `a pick by the ${how} is not a lead`);
  }
});

test('a case marked resolved without a resolution in Vantage is not asked to be resolved, and its resolution is never shown as verified', () => {
  const closed: DiagnosisInput = { ...udouSheet, item: { ...udouSheet.item, stage: 'resolved' } };
  const d = diagnoseCase(closed);
  const resolution = section(d, 'resolution_criteria');
  assert.ok(!resolution.some((s) => s.text === 'Resolve the document.'), 'a closed document is not asked to be resolved again');
  const marked = resolution.find((s) => s.text === 'The document is marked resolved.')!;
  assert.equal(marked.label, 'known_fact');
  assert.match(marked.from || '', /Imported from balances\.csv, row 3, which marked it resolved/);
  assert.ok(resolution.some((s) => s.label === 'unknown' && s.text === 'Whether its resolution was verified.'));
  assert.ok(!resolution.some((s) => s.text === 'The document is resolved.'), 'only a recorded resolution reads as resolved');
  assert.ok(!all(d).some((s) => s.label === 'decision_required' && /^Apply a procedure/.test(s.text)), 'a closed document is not asked to take a procedure it cannot');
  // Imported again since: the file named is the newest one, which did not close it.
  const again = diagnoseCase({ ...closed, item: { ...closed.item, filename: 'balances-dec.csv', source_row: 9 }, events: [ev('source_revised', { source_row: 9, changes: [{ field: 'title', label: 'Title', from: 'Open balance', to: 'Open balance, one line' }] }, null)] });
  assert.equal(section(again, 'resolution_criteria').find((s) => s.text === 'The document is marked resolved.')!.from, 'Imported from an earlier sheet, which marked it resolved');
  // Closed by a stage change rather than the import: who closed it is the source.
  const moved = diagnoseCase({ ...closed, events: [ev('stage_changed', { from: 'researching', to: 'resolved' }, 'u2')], people: { u2: 'SSgt Lead' } });
  assert.match(section(moved, 'resolution_criteria').find((s) => s.text === 'The document is marked resolved.')!.from || '', /Recorded by SSgt Lead/);
  assert.ok(section(diagnoseCase(udouSheet), 'resolution_criteria').some((s) => s.text === 'Resolve the document.'));
});

test('a calculation the decided cause rules out is neither worked out nor asked to be reviewed', () => {
  const umt = PROCEDURES.umt_four_stage;
  const base = [
    ev('procedure_applied', { procedure: umt.key, version: umt.version, authority: umt.authority }),
    ev('observation', { field: 'po_line_amount', amount_cents: 10000, step: 'research' }),
    ev('observation', { field: 'billed_amount', amount_cents: 10000, step: 'research' }),
  ];
  const input: DiagnosisInput = { item: item({ title: 'Unmatched transaction', reference: 'UMT-4' }), events: base, procedure: umt, today: '2026-11-02' };
  const undecided = section(diagnoseCase(input), 'calculations');
  assert.ok(undecided.some((s) => /Award shortfall/.test(s.text)), 'before a cause is decided the shortfall is shown');

  const approval = diagnoseCase({ ...input, events: [...base, ev('decision', { decision: 'umt_cause', choice: 'award_not_approved', step: 'cause' })] });
  const calc = section(approval, 'calculations');
  assert.ok(!calc.some((s) => /Award shortfall/.test(s.text)), 'an approval-only correction gets no shortfall');
  assert.ok(!all(approval).some((s) => s.text === 'Review the zero or downward result before anything changes.'), 'and no review of it');

  const billed = diagnoseCase({ ...input, events: [...base, ev('decision', { decision: 'umt_cause', choice: 'billed_exceeds_po_line', step: 'cause' })] });
  assert.ok(section(billed, 'calculations').some((s) => /Award shortfall/.test(s.text)), 'the cause that calls for it still gets it');

  // A shortfall recorded before the cause ruled it out stays on the record as a fact, without a call to calculate again.
  const recorded = ev('calculation', { formula: 'umt_award_shortfall', display: '$0.00', inputs: [], step: 'shortfall' });
  const later = diagnoseCase({ ...input, events: [...base, recorded, ev('observation', { field: 'billed_amount', amount_cents: 12000, step: 'research' }), ev('decision', { decision: 'umt_cause', choice: 'award_not_approved', step: 'cause' })] });
  const kept = section(later, 'calculations').find((s) => s.evidence?.includes(recorded.id))!;
  assert.equal(kept.label, 'known_fact');
  assert.match(kept.detail || '', /cause decided since skips this step/);
  assert.ok(!section(later, 'calculations').some((s) => s.text.startsWith('Calculate again')));
});

test('the funds check reads as Vantage enforces it: a warning goes ahead only with an acknowledgement, and one given at submission is a fact', () => {
  // 0.2.0 is the version whose gate takes an acknowledged warning; the current one takes PASSED alone (next test).
  const p = PROCEDURE_VERSIONS.umt_2way_po_qty['0.2.0'];
  const applied = ev('procedure_applied', { procedure: p.key, version: p.version, authority: p.authority });
  const input: DiagnosisInput = { item: item({ title: '2-Way UMT', reference: 'UMT-2W' }), events: [applied], procedure: p, today: '2026-11-02' };
  const approvals = (events: ReturnType<typeof ev>[]) => section(diagnoseCase({ ...input, events: [applied, ...events] }), 'approvals');

  const none = approvals([]);
  assert.match(none.find((s) => s.text.startsWith('Record the funds check'))!.detail || '', /until a check is on the record/);
  const failed = approvals([ev('funds_check', { result: 'FAILED', system: 'DAI' })]);
  assert.match(failed.find((s) => s.text.startsWith('Record the funds check'))!.detail || '', /while the latest check is FAILED/);
  const passed = approvals([ev('funds_check', { result: 'PASSED', system: 'DAI' })]);
  assert.ok(!passed.some((s) => s.text.startsWith('Record the funds check')), 'a passed check asks for nothing more');

  const warning = ev('funds_check', { result: 'WARNING', system: 'DAI' });
  const pending = approvals([warning]);
  assert.ok(!pending.some((s) => /until a PASSED|refuses/.test(`${s.text} ${s.detail || ''}`) && s.label === 'recommendation'), 'a warning is not told it needs a PASSED check');
  const ask = pending.find((s) => s.text === 'Whether to submit against the funds check’s warning.')!;
  assert.equal(ask.label, 'decision_required');
  assert.match(ask.detail || '', /only with an acknowledgement/);

  const submitted = ev('action_submitted', { step: 'submit_modification', reference: 'P00001', funds_check_id: warning.id, funds_check_result: 'WARNING', control_acknowledgement: 'Warning concerned a closed line; confirmed with the budget officer.' });
  const done = approvals([warning, submitted]);
  assert.ok(!done.some((s) => s.text === 'Whether to submit against the funds check’s warning.'), 'an acknowledged warning is not asked again');
  const ack = done.find((s) => s.text.startsWith('The warning was acknowledged at submission'))!;
  assert.equal(ack.label, 'known_fact');
  assert.match(ack.text, /closed line/);
  assert.deepEqual(ack.evidence, [submitted.id]);
});

test('where only a PASSED funds check permits submission, a warning is told so and nobody is asked to decide', () => {
  const p = PROCEDURES.umt_2way_po_qty;
  assert.equal(p.steps.find((s) => s.key === 'submit_modification')!.gate, 'funds_check_passed');
  const applied = ev('procedure_applied', { procedure: p.key, version: p.version, authority: p.authority });
  const input: DiagnosisInput = { item: item({ title: '2-Way UMT', reference: 'UMT-2W-3' }), events: [applied], procedure: p, today: '2026-12-09' };
  const approvals = section(diagnoseCase({ ...input, events: [applied, ev('funds_check', { result: 'WARNING', system: 'DAI' })] }), 'approvals');
  assert.ok(!approvals.some((s) => s.text === 'Whether to submit against the funds check’s warning.'), 'there is no such decision to make');
  const told = approvals.find((s) => s.text.startsWith('Record the funds check'))!;
  assert.equal(told.label, 'recommendation');
  assert.match(told.detail || '', /only a PASSED check permits it\. Resolve the warning and record a new check\./);
  assert.equal(told.basis?.authority, 'validated_sme_workflow');
});

test('the diagnosis works the funding comparison from the figures, and says what a resolution still needs', () => {
  const p = PROCEDURES.umt_2way_po_qty;
  const applied = ev('procedure_applied', { procedure: p.key, version: p.version, authority: p.authority });
  const input: DiagnosisInput = { item: item({ title: '2-Way UMT', reference: 'UMT-2W-4' }), events: [applied], procedure: p, today: '2026-12-09' };
  const figures = [
    ev('observation', { field: 'requisition_funding', amount_cents: 150_000 }),
    ev('calculation', { formula: 'umt2way_award_adjustment', adjustment_cents: 277_500, inputs: [], display: '+$2,775.00 (target $94,025.00)' }),
  ];
  const action = section(diagnoseCase({ ...input, events: [applied, ...figures] }), 'corrective_action');
  const compared = action.find((s) => /is \$1,275\.00 short of the increase \(\$2,775\.00\): amend the requisition first/.test(s.text))!;
  assert.equal(compared.label, 'derived_value', 'arithmetic Vantage did, shown as that');
  assert.deepEqual(compared.evidence, figures.map((e) => e.id));

  const wrong = ev('decision', { decision: 'funding_decision', choice: 'funding_sufficient', rationale: 'Looked ample.' });
  const again = section(diagnoseCase({ ...input, events: [applied, ...figures, wrong] }), 'corrective_action');
  assert.ok(again.some((s) => s.label === 'decision_required' && s.text === 'Decide on requisition funding again.'), 'a decision the figures do not support is asked again');

  const cleared = ev('verification', { check: 'condition_cleared', result: 'verified', reference: 'UMT report 12-08' });
  const criteria = section(diagnoseCase({ ...input, events: [applied, cleared] }), 'resolution_criteria');
  assert.ok(criteria.some((s) => s.label === 'known_fact' && s.text === 'Met: the line is gone from the next UMT report.'));
  assert.deepEqual(criteria.filter((s) => s.text.startsWith('Resolve only when, as well:')).map((s) => s.text), [
    'Resolve only when, as well: the invoice is verified posted.',
    'Resolve only when, as well: the payment shows matched in DAI.',
  ]);

  // Resolved by the person who verified it: the diagnosis says so beside the resolution.
  const closed: DiagnosisInput = { ...input, item: { ...input.item, stage: 'resolved' } };
  const mine = [cleared, ev('verification', { check: 'invoice_posted', result: 'verified', reference: 'DAI' }), ev('verification', { check: 'payment_matched', result: 'verified', reference: 'DAI' }), ev('resolved', { reason: 'Cleared.', self_resolved: true })];
  const said = section(diagnoseCase({ ...closed, events: [applied, ...mine] }), 'resolution_criteria');
  assert.ok(said.some((s) => s.label === 'derived_value' && s.text === 'The person who verified the outcome also resolved the document. No second person checked it.'));
});

test('a correction to the imported error text replaces the sheet’s words, which are not read again', () => {
  const umt = PROCEDURES.umt_four_stage;
  const input: DiagnosisInput = {
    item: item({ title: 'Unmatched transaction', reference: 'UMT-9', filename: 'umt.csv', source_row: 4 }),
    sheet: [{ field: 'error_text', column: 'Error', value: 'No matching record' }],
    events: [ev('procedure_applied', { procedure: umt.key, version: umt.version, authority: umt.authority })], procedure: umt, today: '2026-11-02',
  };
  const fromSheet = diagnoseCase(input);
  assert.match(texts(section(fromSheet, 'issue_type')), /No matching record/i, 'the sheet’s error text is read while it stands');

  const corrected = diagnoseCase({ ...input, events: [...input.events, ev('observation', { field: 'error_text', value_text: 'PO line is closed; referred to support', step: 'identify' })] });
  assert.doesNotMatch(texts(section(corrected, 'issue_type')), /matches “No matching record/i, 'the corrected words replace the sheet’s');
  assert.ok(!all(corrected).some((s) => s.label === 'derived_value' && /No matching record/i.test(s.text)), 'nothing is derived from the superseded text');
});

test('a recorded zero or downward result still asks for review until a person makes the next call, unless the cause skips the step', () => {
  const p = PROCEDURES.umt_2way_po_qty;
  const base = [
    ev('procedure_applied', { procedure: p.key, version: p.version, authority: p.authority }),
    ev('observation', { field: 'current_award', amount_cents: 20000, step: 'record_award' }),
    ev('observation', { field: 'invoice_amount', amount_cents: 10000, reference: 'INV-1', step: 'record_invoices' }),
    ev('observation', { field: 'umt_amount', amount_cents: 10000, step: 'identify' }),
  ];
  const input: DiagnosisInput = { item: item({ title: '2-Way UMT', reference: 'UMT-2W' }), events: base, procedure: p, today: '2026-11-02' };
  const review = 'Review the zero or downward result before anything changes.';
  const live = diagnoseCase(input);
  assert.ok(all(live).some((s) => s.text === review), 'the live $0 adjustment asks for review');

  const result = FORMULAS.umt2way_award_adjustment.compute(base);
  assert.ok(result.ok && result.requires_review);
  const recorded = ev('calculation', { ...result, formula: 'umt2way_award_adjustment', step: 'calculate' });
  const after = diagnoseCase({ ...input, events: [...base, recorded] });
  const ask = all(after).find((s) => s.text === review)!;
  assert.ok(ask, 'recording the result does not clear the review');
  assert.equal(ask.label, 'decision_required');
  assert.deepEqual(ask.evidence, [recorded.id]);
  assert.equal(after.counts.decision_required, live.counts.decision_required, 'and the pending-decision count does not drop');

  const decided = diagnoseCase({ ...input, events: [...base, recorded, ev('decision', { decision: 'funding_decision', choice: 'funding_sufficient', step: 'funding_decision' })] });
  assert.ok(!all(decided).some((s) => s.text === review), 'the next call, made after it, is the review');
  const referred = diagnoseCase({ ...input, events: [...base, recorded, ev('decision', { decision: 'funding_decision', choice: 'refer_for_review', step: 'funding_decision' })] });
  assert.ok(all(referred).some((s) => s.text === review), 'referring it on is not reviewing it');
  const closed = diagnoseCase({ ...input, item: { ...input.item, stage: 'resolved' }, events: [...base, recorded] });
  assert.ok(!all(closed).some((s) => s.text === review), 'a closed document is not asked');
});

test('error text the import brought in is on the case, not missing, until someone records the field', () => {
  const input: DiagnosisInput = {
    item: item({ title: 'Unmatched transaction', reference: 'UMT-11', filename: 'umt.csv', source_row: 6 }),
    sheet: [{ field: 'error_text', column: 'Error', value: 'No matching record' }],
    events: [], procedure: null, today: '2026-11-02',
  };
  const d = diagnoseCase(input);
  assert.equal(d.issue.how, 'error_label', 'the diagnosis reads the issue from the mapped error text');
  assert.ok(!section(d, 'missing_information').some((s) => /^Exact error description from the report/.test(s.text)), 'so it does not ask for that text again');

  const dash = diagnoseCase({ ...input, sheet: [{ field: 'error_text', column: 'Error', value: '\u2014' }], item: { ...input.item, title: 'Unmatched transaction: no matching record' } });
  assert.ok(section(dash, 'missing_information').some((s) => /^Exact error description from the report: not recorded/.test(s.text)), 'a dash is not the error text');
});

// \u2500\u2500 Diagnosis 1.1 (ADR-0073): confidence, the next action, action kinds, documents, downstream effects and feedback \u2500\u2500

const UDOU_CAUSE = PROCEDURES.udou_research.steps.find((s) => s.key === 'cause')!.decision!.key;
/** The UDOU case under its procedure, applied by a person, with the sheet's figures and purchase method. */
const udouWorked = (more: Array<ReturnType<typeof ev>> = [], stage = 'researching'): DiagnosisInput => ({
  ...udouSheet, item: { ...udouSheet.item, stage }, procedure: PROCEDURES.udou_research, people: { u1: 'Sgt Avery' },
  events: [ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version }), ...more],
});
const decided = (choice: string) => ev('decision', { decision: UDOU_CAUSE, choice, rationale: 'On the evidence.' });

test('every action step of every procedure version names its kind of action, from the fixed set', () => {
  const steps = Object.values(PROCEDURE_VERSIONS).flatMap((versions) => Object.values(versions)).flatMap((p) => p.steps.filter((s) => s.kind === 'action'));
  for (const s of steps) assert.ok(STEP_ACTION[s.key], `${s.key} has a kind of action`);
  for (const [key, a] of Object.entries(STEP_ACTION)) {
    assert.ok(ACTION_KIND_KEYS.includes(a.kind), `${key}: ${a.kind} is in the fixed set`);
    assert.ok(steps.some((s) => s.key === key), `${key} is a step a procedure has`);
  }
});

test('confidence says how far the reading goes and why, and the next action is research until a person decides the cause', () => {
  const nothing = diagnoseCase({ item: item({ title: 'Staff a birthday card' }), events: [], procedure: null, today: '2026-11-02' });
  assert.equal(nothing.confidence.level, 'low');
  assert.match(nothing.confidence.reasons[0], /Nothing on the document names the issue/);
  assert.deepEqual(nothing.next!.kinds, ['research']);

  const words = diagnoseCase({ item: item({ title: 'Outstanding travel order for TAD to Quantico' }), events: [], procedure: null, today: '2026-11-02' });
  assert.equal(words.confidence.level, 'low', 'a lead from words is never more than low');
  assert.match(words.confidence.reasons[0], /a lead, not a reading/);

  const figures = diagnoseCase(udouSheet);
  assert.equal(figures.confidence.level, 'moderate');
  assert.match(figures.confidence.reasons.join(' '), /lifecycle figures show the condition/);
  assert.match(figures.confidence.reasons.join(' '), /causes remain possible|one possible cause/);
  assert.match(figures.confidence.reasons.join(' '), /training reference \(fmrac\) \(rank 5\)/i, 'the strongest source is named with its rank');
  assert.deepEqual(figures.next!.kinds, ['research']);
  assert.match(figures.next!.why, /cause decides the correction/);

  const referred = diagnoseCase(udouWorked([decided('refer_for_review')]));
  assert.deepEqual(referred.next!.kinds, ['escalation']);
  assert.match(referred.confidence.reasons.join(' '), /referred for review/);

  const award = diagnoseCase(udouWorked([decided('final_price_lower')]));
  assert.deepEqual(award.next!.kinds, ['award_modification'], 'once the cause is decided, the correction names its kind');
  assert.match(award.next!.why, /^Next: adjust the award and requisition to the final cost\.$/);
  assert.match(award.confidence.reasons.join(' '), /A person put the document under its procedure\. The cause is decided: lower final price\./);
  assert.notEqual(award.confidence.level, 'high', 'the training reference alone never makes it high');

  const valid = diagnoseCase(udouWorked([decided('valid_back_order')]));
  assert.deepEqual(valid.next!.kinds, [], 'a valid open balance has nothing to correct');
  assert.match(valid.next!.why, /valid open balance/);

  assert.equal(diagnoseCase(udouWorked([], 'resolved')).next, null, 'a closed document asks for no action');
});

test('a high confidence needs a person behind the issue, a decided cause, nothing unknown and the command\u2019s or higher guidance', () => {
  const base = udouWorked([decided('final_price_lower')]);
  const d = diagnoseCase({ ...base, guidance: [sop({ section: 'corrective_action' })] });
  // Whatever stays unknown keeps it moderate, and says so.
  if (d.counts.unknown) {
    assert.equal(d.confidence.level, 'moderate');
    assert.match(d.confidence.reasons.join(' '), /still unknown/);
  } else {
    assert.equal(d.confidence.level, 'high');
  }
  assert.match(d.confidence.reasons.join(' '), /approved command sop \(rank 3\)/i);
});

test('each correction names its kind of action, and the documents and effects follow the decided cause, all from cited sources', () => {
  const open = diagnoseCase(udouWorked());
  const options = section(open, 'corrective_action').filter((s) => /^If /.test(s.text));
  assert.ok(options.length >= 2, texts(section(open, 'corrective_action')));
  assert.ok(options.some((s) => /^If lower final price:/.test(s.text) && s.action === 'award_modification'), 'a possible correction carries the kind of its step');
  assert.ok(options.some((s) => /^If receipt not recorded:/.test(s.text) && s.action === 'document_correction'));
  assert.ok(options.some((s) => /^If valid back-order:/.test(s.text) && s.action === undefined), 'a valid balance asks for no action');
  assert.deepEqual(section(open, 'documents').map((s) => s.label), ['unknown'], 'before the cause, the documents are unknown, not guessed');

  const award = diagnoseCase(udouWorked([decided('final_price_lower')]));
  const step = section(award, 'corrective_action').find((s) => /^Adjust the award and requisition to the final cost/.test(s.text))!;
  assert.equal(step.action, 'award_modification');
  const docs = section(award, 'documents');
  assert.ok(docs.some((s) => /^For the commitment or the obligation: the approved request/.test(s.text) && s.action === 'award_modification'), texts(docs));
  assert.ok(docs.some((s) => /^GCSS-MC: GCSS-MC approved-status print screen\.$/.test(s.text)), 'the method\u2019s own key supporting documents');
  assert.ok(docs.some((s) => s.text === 'Retain the correction and the verification record.'));
  for (const s of docs) assert.equal(s.basis?.authority, 'training_reference', `${s.text} cites the training reference`);

  const effects = section(award, 'downstream');
  assert.ok(effects.some((s) => s.label === 'derived_value' && /\$50\.00 is open as UDOU, an unliquidated obligation \(ULO\)/.test(s.text) && /FMRAC 8\.2/.test(String(s.basis?.citation))), texts(effects));
  assert.ok(effects.some((s) => s.label === 'unknown' && /What else the correction reaches/.test(s.text)), 'what the document cannot show is said, not assumed');
  assert.deepEqual(section(diagnoseCase(udouWorked([decided('valid_back_order')])), 'documents').filter((s) => s.label === 'recommendation'), [], 'no correction, no documents asked for');
});

test('an unmatched transaction\u2019s effects are the reference\u2019s, and a reading from words alone gives none', () => {
  const umt = diagnoseCase({ item: item({ title: 'Unmatched transaction: no matching record' }), events: [], procedure: null, today: '2026-11-02' });
  const effects = section(umt, 'downstream');
  assert.ok(effects.some((s) => /^While it stands: payment occurred but has not been properly applied or accounted for\./.test(s.text)), texts(effects));
  assert.ok(effects.some((s) => /actual execution uncaptured/.test(s.text) && /FMRAC 10\.1/.test(String(s.basis?.citation))));
  const words = diagnoseCase({ item: item({ title: 'Outstanding travel order for TAD to Quantico' }), events: [], procedure: null, today: '2026-11-02' });
  assert.deepEqual(section(words, 'downstream'), []);
  assert.deepEqual(section(words, 'documents'), []);
});

test('feedback from earlier cases sits beside the same recommendation, a correction ranks just above inference, and repetition never raises it', () => {
  const first = diagnoseCase(udouWorked());
  const target = section(first, 'research').find((s) => s.label === 'recommendation' && s.basis?.authority === 'training_reference')!;
  assert.ok(target.key, 'every recommendation has a key');
  const second = diagnoseCase({ ...udouWorked(), item: { ...udouSheet.item, title: 'Another undelivered order', reference: 'OB-9' } });
  assert.equal(section(second, 'research').find((s) => s.text === target.text)!.key, target.key, 'the same recommendation has the same key on another document');
  assert.equal(recommendationKey('research', target), target.key);

  const signal: FeedbackSignal = {
    key: target.key!, accepted: 3, rejected: 1, corrected: 50,
    corrections: [1, 2, 3].map((i) => ({ text: `Call the supply chief first (${i}).`, citation: `Document OB-${i}, 2026-11-0${i}`, case_id: `w${i}` })),
  };
  const withFeedback = diagnoseCase({ ...udouWorked(), feedback: [signal] });
  const research = section(withFeedback, 'research');
  const same = research.find((s) => s.text === target.text)!;
  assert.deepEqual(same.feedback, { accepted: 3, rejected: 1, corrected: 50 });
  assert.equal(same.basis!.rank, target.basis!.rank, 'feedback never changes the recommendation\u2019s own rank');
  const offered = research.filter((s) => s.basis?.authority === 'case_feedback');
  assert.equal(offered.length, 2, 'two corrections at most, however many were written');
  for (const s of offered) {
    assert.equal(s.label, 'recommendation');
    assert.equal(s.basis!.rank, provenanceOf('case_feedback').rank);
    assert.ok(s.basis!.rank > provenanceOf('sme_walkthrough').rank && s.basis!.rank < provenanceOf('vantage_inference').rank, 'just above inference');
    assert.match(s.text, /^On an earlier document like this one, a person corrected it to: \u201cCall the supply chief first/);
    assert.match(String(s.detail), /^What it corrected:/);
    assert.equal(s.key, undefined, 'feedback on feedback is not asked for');
  }
  assert.ok(research.indexOf(offered[0]) > research.indexOf(same), 'it sorts below every better-ranked recommendation');
  assert.equal(diagnoseCase({ ...udouWorked(), feedback: [{ ...signal, key: 'research:nothing' }] }).sections.flatMap((s) => s.statements).some((s) => s.basis?.authority === 'case_feedback'), false, 'a key no recommendation has reaches nothing');
});

test('a day somebody typed for an entry is printed as typed, wherever its reader is', () => {
  // "Seen on 30 November" is kept at noon UTC of that day, which is already 1 December on Kiritimati and in Auckland.
  const events = [
    { id: 'k1', kind: 'observation', actor_id: 'u1', occurred_at: '2026-11-30T12:00:00.000Z', body: { field: 'obligation_amount', source: 'user', system: 'DAI', amount_cents: 10000, observed_on: '2026-11-30' } },
  ];
  for (const zone of ['Pacific/Kiritimati', 'Pacific/Auckland', 'America/Los_Angeles', 'UTC', undefined]) {
    const d = diagnoseCase({ item: item({ created_at: '2026-11-30T12:00:00.000Z' }), events, procedure: PROCEDURES.udou_research, people: { u1: 'SSgt Okafor' }, today: '2026-12-30', zone });
    assert.equal(all(d).find((s) => s.from?.startsWith('Recorded by'))?.from, 'Recorded by SSgt Okafor on 2026-11-30, read in DAI', String(zone));
  }
});

test('with a zone that does not exist, a stamp is dated by its own day whatever zone the server keeps', () => {
  const stamp = '2026-12-02T01:30:00.000Z';
  const events = [{ id: 'w1', kind: 'observation', actor_id: 'u1', occurred_at: stamp, body: { field: 'obligation_amount', source: 'user', system: 'DAI', amount_cents: 10000 } }];
  const before = process.env.TZ;
  try {
    // 0130 UTC on the 2nd is still the 1st in Chicago and already the 2nd in Tokyo: neither is the reader's zone.
    for (const serverZone of ['America/Chicago', 'Asia/Tokyo', 'UTC']) {
      process.env.TZ = serverZone;
      const d = diagnoseCase({ item: item({ created_at: stamp }), events, procedure: PROCEDURES.udou_research, people: { u1: 'Sgt Vance' }, today: '2026-12-30', zone: 'Not/AZone' });
      assert.equal(all(d).find((s) => s.from?.startsWith('Recorded by'))?.from, 'Recorded by Sgt Vance on 2026-12-02, read in DAI', serverZone);
      assert.equal(all(d).find((s) => s.text.startsWith('Open '))?.text, 'Open 28 days in Vantage.', serverZone);
    }
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});

test('figures out of order in two ways deny no procedure, and every figure that is a credit is named', () => {
  const sheetOf = (c: string, o: string, d: string, p: string): DiagnosisInput => ({
    item: item({ title: 'Balance row', reference: 'OB-9', filename: 'balances.csv', source_row: 9 }),
    sheet: [{ field: 'commitment', column: 'Commitment', value: c }, { field: 'obligation', column: 'Obligation', value: o }, { field: 'delivered', column: 'Delivered', value: d }, { field: 'paid', column: 'Paid', value: p }],
    events: [], procedure: null, today: '2026-11-02',
  });
  const issueUnknown = (d: CaseDiagnosis) => section(d, 'issue_type').find((s) => s.label === 'unknown' && s.text === 'The issue type.')?.detail;

  // Obligation above commitment has no procedure of its own; paid above the obligation has one. The row is given neither,
  // and the sentence that says so denies nothing about either.
  const both = diagnoseCase(sheetOf('100.00', '150.00', '150.00', '200.00'));
  assert.equal(both.issue.key, null);
  assert.ok(section(both, 'issue_type').some((s) => s.text === 'The figures show obligation exceeds commitment and paid exceeds the obligation.'), texts(section(both, 'issue_type')));
  assert.equal(issueUnknown(both), 'Nothing on the document names an error the reference knows, and the figures show obligation exceeds commitment and paid exceeds the obligation, which points to no single issue type.');
  // One figure out of order that has no procedure reads the same way.
  assert.equal(issueUnknown(diagnoseCase(sheetOf('100.00', '150.00', '150.00', '150.00'))), 'Nothing on the document names an error the reference knows, and the figures show obligation exceeds commitment, which points to no single issue type.');

  // Two credits: both are named, wherever a credit is spoken of.
  const credits = diagnoseCase(sheetOf('100.00', '100.00', '-20.00', '-50.00'));
  assert.equal(issueUnknown(credits), 'Nothing on the document names an error the reference knows, and the figures are not compared: Delivered and Paid are credits.');
  assert.ok(section(credits, 'missing_information').some((s) => s.label === 'unknown' && s.text === 'How the phases compare.'
    && s.detail === 'Delivered and Paid are credits (\u2212$20.00 and \u2212$50.00). The reference compares what is posted in each phase, so nothing is worked out from these figures.'), texts(section(credits, 'missing_information')));
  const seen = (field: string, amount_cents: number) => ev('observation', { field, source: 'user', amount_cents });
  const applied = diagnoseCase({
    item: item(), procedure: PROCEDURES.udou_research, today: '2026-11-02',
    events: [ev('procedure_applied', { procedure: 'udou_research', version: PROCEDURES.udou_research.version }), seen('commitment_amount', 10000), seen('obligation_amount', 10000), seen('delivered_amount', -2000), seen('paid_amount', -5000)],
  });
  assert.ok(all(applied).some((s) => /: not worked out, because delivered and paid are credits\.$/.test(s.text)), all(applied).filter((s) => /not worked out/.test(s.text)).map((s) => s.text).join(' | ') || 'no such line');
});
