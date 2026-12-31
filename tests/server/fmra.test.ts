import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  diagnose, sourceExamples, describeError, ERROR_OPTIONS, METHODS, METHOD_KEYS, routeRequirement, trueAvailableBalance,
  NORMAL_CONDITIONS, UMT_ERRORS, ROUTES, GLOSSARY, searchGlossary, DISCREPANCIES, citeText, cite, PRINTED_THRESHOLDS,
  NORMAL_KEYS, ULO, ULO_KEYS, OPEN_STAGE, REPORT_NOTES, isUlo, MICRO_PURCHASE, THRESHOLD_NOTE, SERVMART_FUEL_RULE,
} from '../../shared/fmra/index.ts';
import { STANDARD_ERROR_REPORT_TYPES } from '../../shared/errorReports.ts';

test('the diagnoser classifies all eight of the reference’s numerical examples', () => {
  const examples = sourceExamples();
  assert.equal(examples.length, 8);
  for (const ex of examples) {
    const d = diagnose(ex.input);
    assert.ok(d.ok, ex.id);
    if (!d.ok) continue;
    assert.equal(d.findings.length, 1, `${ex.id}: ${JSON.stringify(d.findings)}`);
    assert.equal(d.findings[0].condition, ex.condition, ex.id);
    assert.equal(d.findings[0].pattern, ex.pattern, ex.id);
    assert.equal(d.findings[0].residualCents, ex.residualCents, ex.id);
    assert.equal(d.anomalies.length, 0, ex.id);
    assert.equal(d.procedure, `${ex.condition}_research`);
  }
});

test('causes are filtered to the pattern the figures show', () => {
  const full = diagnose({ commitment: 10_000, obligation: 10_000 });
  assert.ok(full.ok);
  if (!full.ok) return;
  const keys = full.causes.map((c) => c.key);
  assert.ok(keys.includes('valid_back_order'));
  assert.ok(keys.includes('erroneous_award'), 'erroneous award is a full-pattern cause');
  assert.ok(!keys.includes('final_price_lower'), 'lower final price is a partial-pattern cause');

  const partial = diagnose({ commitment: 10_000, obligation: 10_000, delivered: 5_000, paid: 5_000 });
  assert.ok(partial.ok);
  if (!partial.ok) return;
  const pk = partial.causes.map((c) => c.key);
  assert.ok(pk.includes('final_price_lower'));
  assert.ok(!pk.includes('erroneous_award'));
});

test('a MIPR cause is only offered when the method could be a MIPR', () => {
  const unknown = diagnose({ commitment: 10_000 });
  const gpc = diagnose({ commitment: 10_000, method: 'gpc' });
  const mipr = diagnose({ commitment: 10_000, method: 'mipr' });
  assert.ok(unknown.ok && gpc.ok && mipr.ok);
  if (!unknown.ok || !gpc.ok || !mipr.ok) return;
  assert.ok(unknown.causes.some((c) => c.key === 'mipr_not_acknowledged'));
  assert.ok(!gpc.causes.some((c) => c.key === 'mipr_not_acknowledged'));
  assert.ok(mipr.causes.some((c) => c.key === 'mipr_not_acknowledged'));
  assert.ok(mipr.limits.some((l) => l.includes('DD 448-2')));
});

test('a figure that is not shown is not treated as a zero balance, and travel carries no commitment', () => {
  const d = diagnose({ method: 'tdy', obligation: 10_000 });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.equal(d.findings[0].condition, 'oto');
  assert.ok(!d.limits.some((l) => l.includes('commitment is shown')));
  const noCommit = diagnose({ obligation: 10_000 });
  assert.ok(noCommit.ok);
  if (!noCommit.ok) return;
  assert.ok(noCommit.limits.some((l) => l.includes('No commitment is shown')), 'a blank commitment is flagged, not assumed missing');
  assert.equal(noCommit.findings[0].condition, 'udou');
});

test('a condition that rests on a figure not shown is a candidate, and its arithmetic says the figure is not shown', () => {
  const d = diagnose({ commitment: 10_000, obligation: 10_000 });
  assert.ok(d.ok);
  if (!d.ok) return;
  const udou = d.findings.find((f) => f.condition === 'udou')!;
  assert.equal(udou.laterNotShown, true, 'delivered is not shown, so a full UDOU is not established');
  assert.match(udou.arithmetic, /delivered not shown/);
  assert.doesNotMatch(udou.arithmetic, /\$0\.00/, 'an absent figure is never printed as zero');
  const read = diagnose({ commitment: 10_000, obligation: 10_000, delivered: 0, paid: 0 });
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.findings.find((f) => f.condition === 'udou')!.laterNotShown, undefined, 'an explicit zero is evidence');
  const ocmt = diagnose({ commitment: 10_000 });
  assert.ok(ocmt.ok && ocmt.findings[0].laterNotShown && /obligation not shown/.test(ocmt.findings[0].arithmetic));
  const anomaly = diagnose({ delivered: 5_000 });
  assert.ok(anomaly.ok && anomaly.anomalies.some((a) => a.detail === '$50.00 delivered; no obligation is shown.'), JSON.stringify(anomaly));
});

test('several open phases on one document are all reported, in lifecycle order', () => {
  const d = diagnose({ commitment: 20_000, obligation: 10_000, delivered: 5_000, paid: 0 });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.deepEqual(d.findings.map((f) => [f.condition, f.residualCents]), [['ocmt', 10_000], ['udou', 5_000], ['dou', 5_000]]);
});

test('out-of-order figures are anomalies pointing at the abnormal-condition procedures', () => {
  const overpaid = diagnose({ commitment: 10_000, obligation: 10_000, delivered: 10_000, paid: 12_000 });
  assert.ok(overpaid.ok);
  if (!overpaid.ok) return;
  assert.ok(overpaid.anomalies.some((a) => a.key === 'paid_exceeds_obligation'));
  assert.equal(overpaid.procedure, 'umt_four_stage');

  const homeless = diagnose({ paid: 5_000 });
  assert.ok(homeless.ok);
  if (!homeless.ok) return;
  assert.equal(homeless.anomalies[0].title, 'Payment with no obligation shown');

  const overReceived = diagnose({ commitment: 10_000, obligation: 10_000, delivered: 15_000 });
  assert.ok(overReceived.ok);
  if (!overReceived.ok) return;
  assert.ok(overReceived.anomalies.some((a) => a.key === 'delivered_exceeds_obligation' && a.procedure === 'invoice_hold'));
});

test('a complete lifecycle is recognized and still asks for its evidence', () => {
  const d = diagnose({ commitment: 10_000, obligation: 10_000, delivered: 10_000, paid: 10_000, method: 'gcss' });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.equal(d.complete, true);
  assert.equal(d.findings.length, 0);
  assert.deepEqual(d.evidence.map((e) => e.group), ['Request and order', 'Receipt and acceptance', 'Payment']);
  assert.ok(d.evidence[1].items.includes('DD 1348-1A'));
});

test('invalid input is refused rather than guessed at', () => {
  assert.equal(diagnose({}).ok, false);
  assert.equal(diagnose({ commitment: -100 }).ok, false);
  assert.equal(diagnose({ commitment: 1.5 }).ok, false);
});

test('the guard against a receipt with no delivery travels with every UDOU', () => {
  const d = diagnose({ commitment: 10_000, obligation: 10_000 });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.ok(d.limits.includes(NORMAL_CONDITIONS.udou.guard!));
});

test('age alone never establishes invalidity', () => {
  const d = diagnose({ commitment: 10_000, ageDays: 400 });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.ok(d.limits.some((l) => l.includes('400 days old') && l.includes('age alone does not establish')));
});

test('an exact UMT error label maps to its correction and posting route', () => {
  const mismatch = describeError('umt', 'data_elements_mismatch');
  assert.equal(mismatch?.route, '1081');
  assert.match(mismatch!.correction, /DFAS/);
  for (const e of UMT_ERRORS.filter((x) => x.key !== 'data_elements_mismatch')) assert.equal(e.route, 'NON-1081', e.key);
  assert.equal(ROUTES['1081'].performer, 'DFAS-Cleveland');
  assert.equal(ROUTES['NON-1081'].performer, 'FMRA');

  const d = diagnose({ paid: 5_000, error: { kind: 'umt', key: 'no_matching_record' } });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.equal(d.procedure, 'umt_four_stage');
  assert.ok(d.research[0].includes('mismatched identifier'), 'no matching record is validated before anything is posted');
  assert.ok(d.next[0].includes('NON-1081'));
});

test('every error option resolves to a description', () => {
  for (const group of ERROR_OPTIONS) for (const o of group.options) assert.ok(describeError(group.kind, o.key), `${group.kind}:${o.key}`);
  assert.equal(describeError('umt', 'nonsense'), null);
});

test('every method carries the three evidence groups and a verification', () => {
  assert.equal(METHOD_KEYS.length, 7);
  for (const key of METHOD_KEYS) {
    const m = METHODS[key];
    assert.ok(m.ksd.request.length && m.ksd.receipt.length && m.ksd.payment.length, key);
    assert.ok(m.verification.length > 40, key);
    assert.ok(m.phases[0].steps[0].text.includes('POET'), `${key} starts from the shared POET setup`);
  }
  assert.ok(METHODS.fuel.ksd.note?.includes('never permission to omit'));
});

test('the router narrows the method and never presents a printed threshold as a rule', () => {
  assert.deepEqual(routeRequirement({ kind: 'travel' }).methods, ['tdy']);
  assert.deepEqual(routeRequirement({ kind: 'good', hasNsn: true, nsnUse: 'maintenance' }).methods, ['gcss']);
  assert.deepEqual(routeRequirement({ kind: 'good', hasNsn: true }).methods, ['servmart']);
  const big = routeRequirement({ kind: 'service', amountCents: 500_000 });
  assert.deepEqual(big.methods, ['contract']);
  assert.ok(big.cautions.some((c) => c.startsWith('The book’s printed threshold.') && c.endsWith('Confirm the applicable authority.')));
  const small = routeRequirement({ kind: 'good', amountCents: 999_999 });
  assert.deepEqual(small.methods, ['gpc', 'contract']);
  assert.ok(small.cautions.some((c) => c.includes('does not by itself authorize')));
  assert.equal(PRINTED_THRESHOLDS.find((t) => t.category === 'Services')?.cents, 350_000);
});

test('true available balance never deducts a posted item twice', () => {
  const r = trueAvailableBalance({ displayedAvailableCents: 100_000, pendingNotReflected: [{ label: 'toner', cents: 15_000 }, { label: 'paper', cents: 5_000, posted: true }] });
  assert.equal(r.adjustedCents, 85_000);
  assert.equal(r.ignored.length, 1);
});

test('the glossary and the discrepancy register are searchable and cited', () => {
  assert.ok(GLOSSARY.length > 50);
  assert.ok(searchGlossary('1081').some((t) => t.term.includes('1081')));
  assert.ok(DISCREPANCIES.length >= 17);
  assert.equal(citeText(cite('8.3', '100-102')), 'FMRAC 8.3 · orig. pp. 100-102');
  assert.equal(citeText(cite('11.3', '117')), 'FMRAC 11.3 · orig. p. 117');
});

test('the reading of the figures is one sentence with one full stop', () => {
  const one = diagnose({ commitment: 3_200_000 });
  assert.ok(one.ok);
  if (!one.ok) return;
  assert.match(one.meaning, /^OCMT \(full\), \$32,000\.00 open: a requisition amount not yet covered by an obligation\.$/);
  const two = diagnose({ commitment: 10_000, obligation: 8_000, delivered: 5_000 });
  assert.ok(two.ok);
  if (!two.ok) return;
  assert.ok(!/\.\.|\.;/.test(two.meaning), two.meaning);
  // Figures that show nothing, and an error label with no figures, still get a sentence.
  const zero = diagnose({ commitment: 0, obligation: 0, delivered: 0, paid: 0 });
  const partlyRead = diagnose({ commitment: 0, obligation: null, delivered: null, paid: null });
  const labelOnly = diagnose({ commitment: null, obligation: null, delivered: null, paid: null, error: { kind: 'umt', key: 'no_matching_record' } });
  const unknownLabel = diagnose({ commitment: null, obligation: null, delivered: null, paid: null, error: { kind: 'umt', key: 'not_a_label' } });
  assert.ok(zero.ok && partlyRead.ok && labelOnly.ok && unknownLabel.ok);
  if (!zero.ok || !partlyRead.ok || !labelOnly.ok || !unknownLabel.ok) return;
  assert.equal(zero.meaning, 'Nothing is posted in any phase shown: every figure read is zero, so there is no balance to compare.');
  assert.equal(partlyRead.meaning, zero.meaning);
  assert.equal(labelOnly.meaning, 'No figures are shown, so nothing is compared: the reading rests on the report’s error label alone.');
  assert.equal(unknownLabel.meaning, 'No figures are shown, so nothing is compared.');
});

test('an open commitment and an unliquidated obligation are two stages: UDOU, DOU and OTO are ULOs, and an OCMT never is', () => {
  assert.deepEqual([...ULO_KEYS], ['udou', 'dou', 'oto']);
  assert.deepEqual(NORMAL_KEYS.filter(isUlo), ['udou', 'dou', 'oto'], 'every condition after the obligation');
  assert.equal(isUlo('ocmt'), false);
  // They never overlap: what an OCMT leaves open is committed and not obligated, what a ULO leaves open is obligated.
  assert.deepEqual(OPEN_STAGE, { ocmt: 'commitment', udou: 'obligation', dou: 'obligation', oto: 'obligation' });
  for (const key of NORMAL_KEYS) assert.equal(isUlo(key), OPEN_STAGE[key] === 'obligation', key);
  assert.equal(NORMAL_CONDITIONS.ocmt.formula, 'commitment − obligation', 'an OCMT is measured before any obligation');

  // Said the same way wherever a reader meets the word.
  const ulo = GLOSSARY.find((t) => t.term === 'ULO')!;
  assert.match(ulo.meaning, /^Unliquidated obligation: the part of an obligation that disbursements have not yet paid off\./);
  assert.match(ulo.meaning, /UDOU, DOU and OTO are its kinds/);
  assert.match(ulo.meaning, /An open commitment \(OCMT\) is not a ULO/);
  assert.doesNotMatch(ulo.meaning, /as the term is (often )?used at work/, 'no longer a hedge on usage: a definition with its source');
  assert.deepEqual(ulo.see, ['UDOU', 'DOU', 'OTO', 'OCMT']);
  assert.ok(searchGlossary('unliquidated').some((t) => t.term === 'ULO'));
  const note = REPORT_NOTES.find((n) => n.text.includes('"ULO"'))!;
  assert.match(note.text, /every one of them is a ULO/);
  assert.match(note.text, /An open commitment \(OCMT\) is the stage before, and is never a ULO\./);
  const report = STANDARD_ERROR_REPORT_TYPES.find((t) => t.code === 'ULO')!;
  assert.match(report.description, /\(UDOU\).*\(DOU\).*\(OTO\)/);
  assert.match(report.description, /An open commitment is not one, and has its own report\./);
  assert.ok(STANDARD_ERROR_REPORT_TYPES.some((t) => t.code === 'OCMT'), 'which is that report');

  // Where the definition comes from, and who confirmed it, by role and never by name.
  assert.ok(ULO.sources.some((s) => /DoD FMR Volume 3, Chapter 8/.test(s)));
  assert.ok(ULO.sources.some((s) => /DoD FMR Glossary/.test(s)));
  assert.match(ULO.confirmed, /serving Financial Management Resource Analyst \(3451\), 2026-12-09/);
  for (const key of NORMAL_KEYS) assert.match(ULO.standing[key], isUlo(key) ? /^A kind of ULO: / : /^Not a ULO: /, key);
});

test('each printed threshold is shown with the current figure and its source, and the routing says where an amount falls now', () => {
  // The book's values stay what the book printed.
  assert.deepEqual(PRINTED_THRESHOLDS.map((t) => [t.category, t.cents]), [['Services', 350_000], ['Goods', 1_000_000], ['Training', 2_500_000]]);
  for (const t of PRINTED_THRESHOLDS) {
    assert.ok(t.current.text && t.current.source, `${t.category}: a current figure and where it is written`);
    assert.ok(Number.isSafeInteger(t.current.cents));
  }
  // The micro-purchase threshold: $15,000 since 1 October 2025, and $2,500 for services under the Service Contract Labor Standards.
  assert.deepEqual([MICRO_PURCHASE.cents, MICRO_PURCHASE.servicesUnderSclsCents, MICRO_PURCHASE.since], [1_500_000, 250_000, '2025-10-01']);
  assert.match(MICRO_PURCHASE.source, /^FAR 2\.101, as adjusted by FAC 2025-06 \(FAR Case 2024-001\), effective 1 October 2025\./);
  const goods = PRINTED_THRESHOLDS.find((t) => t.category === 'Goods')!;
  assert.equal(goods.current.cents, 1_500_000);
  assert.match(PRINTED_THRESHOLDS.find((t) => t.category === 'Services')!.current.text, /\$2,500 for services under the Service Contract Labor Standards/);
  assert.match(PRINTED_THRESHOLDS.find((t) => t.category === 'Training')!.current.source, /^DoDI 1400\.25, Volume 410/);
  assert.match(THRESHOLD_NOTE, /The current figure and its source are shown beside each/);
  assert.doesNotMatch(THRESHOLD_NOTE, /printed training values, not verified current limits/);

  // A $12,000 item: above the book's $10,000, so its diagram routes to contracting; below today's $15,000, and it says so.
  const item = routeRequirement({ kind: 'good', amountCents: 1_200_000 });
  assert.deepEqual(item.methods, ['contract'], 'the book’s route is the book’s');
  assert.ok(item.cautions.some((c) => c === 'The book’s printed threshold. Against the current micro-purchase threshold of $15,000 (FAR 2.101, since 1 October 2025) it is at or below it. Confirm the applicable authority.'), item.cautions.join(' | '));
  const service = routeRequirement({ kind: 'service', amountCents: 300_000 });
  assert.deepEqual(service.methods, ['gpc', 'contract']);
  assert.ok(service.cautions.some((c) => /a service under the Service Contract Labor Standards has a threshold of \$2,500\..*does not by itself authorize a card purchase/.test(c)), service.cautions.join(' | '));
  assert.ok(routeRequirement({ kind: 'good', amountCents: 1_600_000 }).cautions.some((c) => /it is above it\./.test(c)));
});

test('the DTR is the Daily Transaction Report, with the message that names it', () => {
  const dtr = GLOSSARY.find((t) => t.term === 'DTR')!;
  assert.match(dtr.meaning, /^Daily Transaction Report\. MARADMIN 272\/25 \(Requisition Accounting Requirements, June 2025\) requires it to be reconciled for Procure to Pay\./);
  assert.doesNotMatch(dtr.meaning, /Not expanded/);
  assert.match(SERVMART_FUEL_RULE.text, /reconciles the DTR \(Daily Transaction Report\)/);
  assert.ok(searchGlossary('daily transaction').some((t) => t.term === 'DTR'));
});
