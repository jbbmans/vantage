import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../shared/metrics.ts';
import { rateOf, summaryOf, visualOf } from '../../shared/unitAnalytics.ts';
import { shareOf } from '../../shared/share.ts';
import { INSTANCE_METRICS, SERVICE_METRICS } from '../../shared/trends.ts';
import * as B from '../../shared/bullets.ts';
import * as N from '../../shared/narrative.ts';
import * as Q from '../../shared/quickLog.ts';
import * as C from '../../shared/csv.ts';
import * as D from '../../shared/duplicates.ts';
import * as E from '../../shared/evaluation.ts';
import { mapAreaToTrack, trackForGrade } from '../../shared/evaluationTracks.ts';
import * as J from '../../shared/jepes.ts';
import { estimateJepes } from '../../shared/jepesEstimate.ts';
import { recordHealth, todayActions } from '../../shared/health.ts';
import { typedNumber } from '../../shared/typedNumber.ts';
import { passwordProblem, passwordStrength } from '../../shared/password.ts';
import { activitySchema, fieldErrors, goalSchema, projectSchema, readinessSchema, registrationSchema } from '../../shared/schemas.ts';
import { totpCode, verifyTotp, base32Encode, base32Decode, generateTotpSecret } from '../../server/auth/totp.ts';
import { parseMaradminFeed } from '../../server/services/maradmins.ts';
import { encryptSecret, decryptSecret, hashPassword, verifyPassword } from '../../server/lib/crypto.ts';
import { comparePeriods, comparisonToText } from '../../shared/delta.ts';
import { rangeOfDays } from '../../shared/dateRange.ts';
import { buildAnalysis } from '../../shared/analytics.ts';
import { JEPES_CORE } from '../../shared/constants.ts';
import { localClock } from '../../server/services/digest.ts';
import { isValid, parse, startOfDay } from 'date-fns';

test('fiscal year starts 1 October and quarters map correctly', () => {
  assert.equal(M.fiscalYearOf(new Date(2025, 8, 30)), 2025);
  assert.equal(M.fiscalYearOf(new Date(2025, 9, 1)), 2026);
  const r = M.fiscalYearRange(new Date(2026, 1, 15));
  assert.equal(r.label, 'FY26');
  assert.equal(r.start.getMonth(), 9);
  assert.equal(r.end.getMonth(), 8);
  assert.equal(M.fiscalQuarterOf(new Date(2025, 9, 5)), 1);
  assert.equal(M.fiscalQuarterOf(new Date(2026, 6, 5)), 4);
  assert.equal(M.fiscalQuarterRange(new Date(2026, 7, 19)).label, 'FY26 Q4');
});

test('a typed number: commas, spaces and a dollar sign are set aside, a blank is no figure, and anything else is refused', () => {
  for (const [typed, value] of [['1,200', 1200], [' 1 200 ', 1200], ['$1,118.385', 1118.385], ['-5', -5], ['0', 0], [30, 30], [0, 0]] as const) {
    assert.deepEqual(typedNumber(typed), { ok: true, value }, JSON.stringify(typed));
  }
  for (const blank of ['', '  ', '$', ' $ ', null, undefined]) assert.deepEqual(typedNumber(blank), { ok: true, value: null }, JSON.stringify(blank));
  for (const typed of ['30 ULOs', '12 months', 'forty', '1.2.3', '-', 'Infinity', NaN]) {
    assert.deepEqual(typedNumber(typed), { ok: false, error: 'That is not a number.' }, String(typed));
  }
});

const sample = [
  { date: '2026-08-01', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', quantity: 30, unit_label: 'ULOs', dollar_amount: 1118.38, dollar_type: 'reconciled', result: 'cleared backlog' },
  { date: '2026-08-02', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', quantity: 5, unit_label: 'UMTs', dollar_amount: 4000000, dollar_type: 'reviewed' },
  { date: '2026-08-03', category: 'Leadership', eval_area: 'Leadership', quantity: 22, unit_label: 'Marines' },
  { date: '2026-08-03', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', quantity: 10, unit_label: 'ULOs', dollar_amount: 500, dollar_type: 'saved' },
];

test('metrics separate reviewed dollars and roll quantities per unit', () => {
  const m = M.aggregateMetrics(sample);
  assert.equal(m.totalDollars, 1618.38);
  assert.equal(m.reviewedDollars, 4000000);
  assert.equal(m.byUnit.find((u) => u.unit === 'ulos')?.total, 40);
  assert.equal(m.totalQuantity, 67);
  assert.equal(m.withOutcome, 1);
  assert.deepEqual(M.aggregateMetrics([]).byUnit, []);
});

test('one unit typed in the singular and the plural is one figure, within a period and between two', () => {
  const m = M.aggregateMetrics([{ quantity: 4, unit_label: 'ULO' }, { quantity: 6, unit_label: 'ULOs' }, { quantity: 1, unit_label: 'discrepancies' }]);
  assert.deepEqual(m.byUnit.map((u) => [u.unit, u.total, u.count]), [['ulo', 10, 2], ['discrepancies', 1, 1]]);

  const period = { from: '2026-08-01', to: '2026-08-31', label: 'Aug' }; const prior = { from: '2026-07-01', to: '2026-07-31', label: 'Jul' };
  const activities = [
    { id: 'now', title: 'Reconciled', date: '2026-08-10', quantity: 4, unit_label: 'ULO' }, { id: 'before', title: 'Reconciled', date: '2026-07-10', quantity: 6, unit_label: 'ULOs' },
    { id: 'gone', title: 'Closed', date: '2026-07-11', quantity: 2, unit_label: 'UMTs' }, { id: 'new', title: 'Trained', date: '2026-08-11', quantity: 3, unit_label: 'Marines' },
  ];
  const cmp = comparePeriods(activities, rangeOfDays(period.from, period.to));
  assert.deepEqual(cmp.byUnit.map((u) => [u.unit, u.current, u.prior, u.isNew, u.lapsed]), [['ulo', 4, 6, false, false], ['marines', 3, 0, true, false], ['umts', 0, 2, false, true]]);
  assert.ok(cmp.notes.includes('New this period: marines.') && cmp.notes.includes('Nothing logged this period for umts.'), JSON.stringify(cmp.notes));

  const a = buildAnalysis({ activities, period, prior, today: '2026-08-31', areas: JEPES_CORE, track: 'jepes' });
  assert.deepEqual(a.byUnitLabel.map((u) => [u.unit, u.total, u.prior]), [['ulo', 4, 6], ['marines', 3, 0]]);
});

test('a unit or a category named like a built-in property is a name like any other', () => {
  const before = Object.getOwnPropertyNames(Object.prototype).length;
  const names = ['__proto__', 'constructor', 'toString'];
  try {
    const m = M.aggregateMetrics(names.flatMap((name) => [{ quantity: 2, unit_label: name, category: name }, { quantity: 1, unit_label: name, category: name }]));
    assert.deepEqual(m.byUnit.map((u) => [u.unit, u.total, u.count]), names.map((n) => [n.toLowerCase(), 3, 2]));
    assert.deepEqual(Object.entries(m.byCategory).map(([name, b]) => [name, b.count, b.quantity]), names.map((n) => [n, 2, 3]));
    assert.equal(Object.getOwnPropertyNames(Object.prototype).length, before, 'and nothing else is changed by adding it up');
  } finally {
    for (const key of ['total', 'count', 'dollars', 'quantity']) for (const o of [Object.prototype, Object, Object.prototype.toString]) Reflect.deleteProperty(o, key);
  }
});

test('formatters', () => {
  assert.equal(M.formatDollars(18600), '$18.6K');
  assert.equal(M.formatDollars(1240000), '$1.24M');
  assert.equal(M.formatDollars(-500), '-$500');
  assert.equal(M.formatDollarsExact(1118.38), '$1,118.38');
  assert.equal(M.formatDate('not-a-date'), 'None');
  assert.equal(M.delta(5, 0), null);
  assert.equal(M.delta(150, 100), 50);
});

test('bullets fold figures into one defensible line', () => {
  const text = B.composeBullet({ title: 'FY26 year-end close', category: 'Fiscal & Financial', quantity: 30, unit_label: 'ULOs', dollar_amount: 1118.38, dollar_type: 'reconciled', system: 'DAI', organization: 'G-8', result: 'cleared the section backlog' });
  // The writer's bullet: the Marine's own classification ("reconciled") supplies the verb a bare title lacks.
  assert.equal(text, 'Reconciled 30 ULOs totaling $1,118 in DAI for G-8, in support of the FY26 year-end close, clearing the section backlog.');
  // Section C's shorthand: short dollars, "supporting", and no second "-ing" phrase after it.
  const fitrep = B.composeBullet({ title: 'FY26 year-end close', category: 'Fiscal & Financial', quantity: 30, unit_label: 'ULOs', dollar_amount: 48250, dollar_type: 'reconciled', system: 'DAI', organization: 'G-8', result: 'cleared the section backlog' }, { style: 'fitrep' });
  assert.equal(fitrep, 'Reconciled 30 ULOs totaling $48.3K in DAI for G-8, supporting the FY26 year-end close; cleared the section backlog.');
  assert.ok(B.composeBullet({ title: 'ULO reconciliation drill', category: 'Fiscal & Financial' }).includes('ULO'));
  const resume = B.composeBullet({ title: 'Processed 12 MIPRs', category: 'Fiscal & Financial' }, { style: 'resume' });
  assert.ok(resume.includes('military interdepartmental purchase requests'), resume);
  // Five points: opens with what was done, a number, an outcome, a measured one, an area. Dollars alone are one point.
  assert.equal(B.strength({ title: 'Reconciled 14 ULOs in DAI', quantity: 14, unit_label: 'ULOs', result: 'all cleared on the next report', eval_area: 'MOS / Mission Accomplishment' }), 5);
  assert.equal(B.strength({ title: 'did a thing', dollar_amount: 100 }), 1);
  assert.equal(B.STRENGTH_MAX, 5);
  assert.equal(B.unitFor('ULOs', 1), 'ULO');
  assert.equal(B.unitFor('entries', 1), 'entry');
});

test('package and narrative respect limits and group by area', () => {
  const pkg = B.buildPackage(sample, { limitPerArea: 1 });
  const mission = pkg.find((g) => g.area === 'MOS / Mission Accomplishment')!;
  assert.equal(mission.count, 3);
  assert.equal(mission.bullets.length, 1);
  assert.equal(mission.withheld, 2);
  assert.ok(B.packageToText(pkg, 'Test').includes('MOS / MISSION ACCOMPLISHMENT'));
  const n = N.composeNarrative(sample, { limit: 400 });
  assert.ok(n.text.startsWith('MISSION:'));
  assert.ok(n.length <= 400 && n.fits);
  assert.ok(n.areas.length >= 2);
  assert.equal(N.composeNarrative([]).text, '');
});

test('quick log parser extracts money, quantities, dates, systems', () => {
  const p = Q.parseQuickLog('Reconciled 30 ULOs totaling $1,118.38 in DAI yesterday for G-8', new Date(2026, 8, 3));
  assert.equal(p.dollar_amount, 1118.38);
  assert.equal(p.dollar_type, 'reconciled');
  assert.equal(p.system, 'DAI');
  assert.equal(p.category, 'Fiscal & Financial');
  assert.equal(p.eval_area, 'MOS / Mission Accomplishment');
  assert.equal(p.date.getDate(), 2);
  assert.deepEqual(Q.primaryQuantity(p.quantities), { quantity: 30, unit: 'ULOs' });
  assert.ok(!p.title.includes('yesterday'));
  assert.ok(p.inferred.includes('30 ULOs'), 'the chip says what was read, not how many things were');
  const k = Q.parseQuickLog('Saved $2.5k across 4 contracts');
  assert.equal(k.dollar_amount, 2500);
  assert.equal(k.dollar_type, 'saved');
});

test('quick log reads a written day and month as date-fns parse did, without loading it', () => {
  // The reading Quick Log used before: date-fns parse of "d MMM yyyy", no date when the month has no such day.
  const now = new Date(2026, 9, 3, 14, 30);
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const months = ['Jan', 'FEB', 'march', 'Apr', 'May', 'June', 'July', 'aug', 'Sept', 'Oct', 'November', 'Dec'];
  let compared = 0;
  for (const year of ['2024', '2025']) {
    for (const month of months) {
      for (let day = 0; day <= 32; day += 1) {
        const old = parse(`${day} ${month.slice(0, 3)} ${year}`, 'd MMM yyyy', new Date());
        const expected = isValid(old) ? ymd(startOfDay(old)) : ymd(startOfDay(now));
        assert.equal(ymd(Q.parseQuickLog(`Closed 14 UDOs on ${day} ${month} ${year}`, now).date), expected, `${day} ${month} ${year}`);
        compared += 1;
      }
    }
  }
  assert.equal(compared, 2 * 12 * 33);
  assert.equal(ymd(Q.parseQuickLog('Closed 14 UDOs on 29 Feb 2024', now).date), '2024-02-29', 'a leap day in a leap year');
  assert.equal(ymd(Q.parseQuickLog('Closed 14 UDOs on 29 Feb 2025', now).date), '2026-10-03', 'and not in another year');
});

test('csv parse, mapping, and export round-trip', () => {
  const rows = [{ id: 'abc', title: 'Led 22 Marines', date: '2026-08-03', category: 'Leadership', eval_area: 'Leadership', quantity: 22, unit_label: 'Marines', dollar_amount: null, dollar_type: null, result: 'all graduated, "top" class', organization: null, system: null, status: 'completed', visibility: 'unit', notes: '=SUM(1)', evidence_links: [{ label: 'Roster', url: 'https://example.mil/r' }] }];
  const csv = C.rowsToCsv(rows.map(C.activityToCsvRow), C.ACTIVITY_CSV_COLUMNS.map((c) => c.header));
  const parsed = C.parseCsvText(csv);
  assert.deepEqual(parsed.columns, C.ACTIVITY_CSV_COLUMNS.map((c) => c.header));
  const mapping = C.guessMapping(parsed.columns);
  assert.equal(mapping.title, 'Title');
  assert.equal(mapping.eval_area, 'Evaluation Area');
  const { records, problems } = C.applyMapping(parsed.rows, mapping);
  assert.equal(problems.length, 0);
  assert.equal(records[0].id, 'abc');
  assert.equal(records[0].quantity, 22);
  assert.equal(records[0].result, 'all graduated, "top" class');
  assert.equal(records[0].notes, "=SUM(1)");
  assert.deepEqual(records[0].evidence_links, [{ label: 'Roster', url: 'https://example.mil/r' }]);
  assert.equal(C.guessMapping(['Quantity', 'Dollar Amount', 'JEPES Area']).quantity, 'Quantity');
  assert.throws(() => C.parseDelimited('"a,b', ','));
});

test('duplicate screening', () => {
  const existing = [{ title: 'Reconciled 30 ULOs', date: '2026-08-01', dollar_amount: 100, quantity: 30 }];
  const r = D.screenImport([{ title: 'reconciled 30 ULOs', date: '2026-08-01', dollar_amount: 100, quantity: 30 }, { title: 'Reconciled thirty ULOs quickly', date: '2026-08-01', dollar_amount: 200, quantity: 30 }], existing);
  assert.equal(r.exact.length, 1);
  assert.equal(r.fresh.length, 1);
  assert.equal(D.findDuplicates([...existing, ...existing]).length, 1);
});

test('evaluation track mapping and coaching', () => {
  assert.equal(trackForGrade('E-4'), 'jepes');
  assert.equal(trackForGrade('E-5'), 'fitrep');
  assert.equal(trackForGrade('O-3'), 'fitrep');
  assert.equal(mapAreaToTrack('MOS / Mission Accomplishment', 'fitrep'), 'Mission Accomplishment');
  assert.equal(mapAreaToTrack('Intellect and Wisdom', 'jepes'), 'MOS / Mission Accomplishment');
  const on = '2026-11-24';
  const recs = J.recommend({ rank_grade: 'E-4', pft_score: 220, mcmap_belt: 'Tan', rifle_qual: 'Marksman', ceus: 5, pme_complete: 'distance', cmd_character: 3.2 }, { total: 10, withOutcome: 2 }, { on });
  const pft = recs.find((r) => r.id === 'pft')!;
  assert.equal(pft.kind, 'estimate');
  assert.ok((pft.points ?? 0) > 0 && (pft.upTo ?? 0) >= (pft.points ?? 0), 'a step says what it adds and what is left on its line');
  assert.ok(recs.find((r) => r.id === 'outcomes'));
  // The estimator's levers come first, blank figures before steps, and the coaching no table scores after them.
  const kinds = recs.map((r) => (r.kind === 'data' && r.upTo !== undefined ? 0 : r.kind === 'estimate' ? 1 : 2));
  assert.deepEqual(kinds, [...kinds].sort((a, b) => a - b));
  const est = estimateJepes({ pft_score: 290, rank_grade: 'E-3' }, { on });
  assert.equal(est.pillars.find((p) => p.key === 'physical')!.lines[0].entered, true);
  // Only the marks entered are compared: a blank one is never a 0.0, and spaces are blank.
  const weakest = recs.find((r) => r.id === 'command-input')!;
  assert.equal(weakest.title, 'Raise your Individual Character average from 3.2 to 3.7');
  assert.doesNotMatch(weakest.detail, /quarter|only part someone else controls/);
  const blank = J.recommend({ cmd_character: '4.5', cmd_mos: '  ', cmd_leadership: null }, {}, { on });
  assert.equal(blank.find((r) => r.id === 'command-input')?.title, 'Raise your Individual Character average from 4.5 to 5.0', 'the one mark entered is the weakest, the blanks are not 0.0');
  assert.ok(blank.some((r) => r.id === 'enter-cmd_mos') && blank.some((r) => r.id === 'enter-cmd_leadership'), 'a blank mark asks to be entered');
  const spaced = estimateJepes({ cmd_mos: '  ' }, { on }).pillars.find((p) => p.key === 'command')!.lines[0];
  assert.deepEqual([spaced.entered, spaced.shown, spaced.value], [false, null, { low: 0, high: 250 }]);
  // Saved, spaces are blank too, not a 0.
  assert.deepEqual(readinessSchema.parse({ cmd_character: '3.5', cmd_mos: '  ', cmd_leadership: '$' }), { cmd_character: 3.5, cmd_mos: null, cmd_leadership: null });
  // A PFT or CFT of spaces is no score: no class under the field, and no "PFT 0" on the FITREP track.
  assert.equal(J.fitnessClass('  '), null);
  assert.equal(J.fitnessClass(240), '1st class');
  assert.ok(!E.recommendFitrep({ pft_score: '  ', cft_score: ' ' }).some((r) => /fitness/.test(r.id)));
  assert.ok(E.recommendFitrep({ pft_score: 180 }).some((r) => r.id === 'fitness'));
  // A CFT with no PFT entered is compared with nothing; beside a higher PFT it is the weaker of the two.
  const cftStep = (profile: Record<string, unknown>) => E.recommendFitrep(profile).find((r) => r.id === 'fitness-cft')!;
  assert.equal(cftStep({ cft_score: 240 }).title, 'CFT 240 prints in Section A of the report');
  assert.doesNotMatch(cftStep({ cft_score: 240 }).detail, /as the PFT/);
  assert.equal(cftStep({ pft_score: 280, cft_score: 240 }).title, 'CFT 240 is the weaker of your two recorded scores');
  // A number the record always has is 0 when left blank, never a missing value the database refuses.
  for (const v of ['', '  ', '$']) {
    assert.equal(projectSchema.parse({ name: 'P', progress: v }).progress, 0, JSON.stringify(v));
    assert.equal(goalSchema.parse({ title: 'G', current_value: v }).current_value, 0, JSON.stringify(v));
  }
  // "None" is an answer, not a blank: no degree reads 0, exactly.
  const none = estimateJepes({ degree: '' }, { on }).pillars.find((p) => p.key === 'mental')!.lines.find((l) => l.key === 'degree')!;
  assert.deepEqual([none.shown, none.value], ['None', { low: 0, high: 0 }]);
  const pme = (profile: Record<string, unknown>) => J.recommend(profile, {}, { on }).filter((r) => r.id.startsWith('pme')).map((r) => r.title);
  assert.deepEqual(pme({ pme_complete: 'none' }), ['Complete the PME for your grade']);
  assert.deepEqual(pme({ pme_complete: 'distance' }), ['Complete the resident PME for your grade']);
  assert.deepEqual(pme({ pme_complete: 'resident' }), []);
  assert.deepEqual(pme({ ceus: 12 }), ['Enter your PME status']);
  const cov = E.fitrepEvidence([{ title: 'Mentored 3 Marines', eval_area: 'Leadership' }]);
  assert.ok(cov.find((s) => s.key === 'Leadership')!.attributes.find((a) => a.attribute === 'Developing Subordinates')!.entries >= 1);
  const frecs = E.recommendFitrep({ pft_score: 240 }, { total: 6, withOutcome: 2 }, { evidence: cov, daysToEnd: 10 });
  assert.equal(frecs[0].id, 'period-end');
});

test('health and today actions', () => {
  const issues = recordHealth({ activities: [{ title: 'x', eval_area: 'Unassigned', date: null }], goals: [{ status: 'active', period_end: '2020-01-01' }], profile: { pft_score: null }, track: 'jepes' });
  assert.ok(issues.find((i) => i.key === 'untagged') && issues.find((i) => i.key === 'dates') && issues.find((i) => i.key === 'goals') && issues.find((i) => i.key === 'readiness'));
  const actions = todayActions({ tasks: [{ status: 'planned', due_date: '2020-01-01', title: 'late' }], track: 'fitrep', fitrepPeriodEnd: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) });
  assert.equal(actions[0].key, 'overdue');
  assert.ok(actions.find((a) => a.key === 'fitrep-period'));
});

test('delta compares against the prior equivalent window', () => {
  const range = { start: new Date(2026, 7, 1), end: new Date(2026, 7, 31, 23, 59, 59), label: 'Aug' };
  const cmp = comparePeriods([...sample, { date: '2026-07-10', category: 'Operations', eval_area: 'Leadership', quantity: 1 }], range);
  assert.equal(cmp.headline.activities.current, 4);
  assert.equal(cmp.headline.activities.prior, 1);
  assert.ok(cmp.notes.length);
});

test('the comparison copied as text writes money as the files do, in the symbol this Vantage uses', () => {
  const range = { start: new Date(2026, 7, 1), end: new Date(2026, 7, 31, 23, 59, 59), label: 'Aug' };
  const cmp = comparePeriods([{ date: '2026-08-10', dollar_amount: 1118.4, dollar_type: 'obligated' }, { date: '2026-07-10', dollar_amount: 1618.9, dollar_type: 'obligated' }], range);
  const text = comparisonToText(cmp);
  for (const amount of ['$1,118.40', '$1,618.90', '-$500.50']) assert.ok(text.includes(amount), `${amount} in\n${text}`);
  assert.ok(!text.includes('$-'), 'the sign comes before the symbol');
  const rise = comparisonToText({ ...cmp, headline: { ...cmp.headline, dollars: { ...cmp.headline.dollars, current: 1618.9, prior: 1118.4, diff: 500.5 } } });
  assert.ok(rise.includes('+$500.50'));
  try {
    M.setCurrencySymbol('€');
    const euros = comparisonToText(cmp);
    assert.ok(euros.includes('-€500.50') && !euros.includes('$'), euros);
  } finally { M.setCurrencySymbol('$'); }
});

test('password policy and strength', () => {
  assert.equal(passwordProblem('short'), 'At least 15 characters.');
  assert.ok(passwordProblem('passwordpassword2024'));
  assert.ok(passwordProblem('semperfi-semperfi'));
  assert.equal(passwordProblem('cobalt-orbit-velvet-anchor-927'), null);
  assert.ok(passwordStrength('cobalt-orbit-velvet-anchor-927').score >= 3);
  assert.equal(passwordStrength('abc').score, 0);
  assert.ok(passwordProblem('Admin2026!!!!!!!!'), 'a predictable term with a year and symbols is still predictable');
  assert.ok(passwordProblem('1234567890admin1234'), 'digits on both sides of a predictable term');
});

test('the password policy answers in linear time, whatever is typed', () => {
  // A long run of digits after a predictable term, ending in a letter, once backtracked exponentially: 34
  // characters held the event loop for seconds, unauthenticated, on every route that checks a password.
  for (const value of ['admin' + '1'.repeat(240) + 'x', 'password' + '9'.repeat(240) + '!a', 'x'.repeat(256)]) {
    const started = performance.now();
    passwordProblem(value);
    passwordStrength(value);
    // Generous for a loaded machine; the old pattern never finished on 240 digits.
    assert.ok(performance.now() - started < 500, `${value.slice(0, 12)}… took ${Math.round(performance.now() - started)} ms`);
  }
});

test('schemas coerce and validate', () => {
  const r = activitySchema.safeParse({ title: '  Did work ', quantity: '30', dollar_amount: '$1,118.38', date: '2026-02-30', eval_area: 'Nope' });
  assert.ok(!r.success);
  assert.ok(fieldErrors(r.error!).date);
  const ok = activitySchema.parse({ title: 'Did work', quantity: '30', dollar_amount: '$1,118.38', date: '2026-02-28', eval_area: 'Nope', category: '' });
  assert.equal(ok.quantity, 30);
  assert.equal(ok.dollar_amount, 1118.38);
  assert.equal(ok.eval_area, 'Unassigned');
  assert.equal(ok.category, null);
  const reg = registrationSchema.safeParse({ username: 'Bad Name!', password: 'x', first_name: '', last_name: 'M' });
  assert.ok(!reg.success);
  const errs = fieldErrors(reg.error!);
  assert.ok(errs.username && errs.password && errs.first_name);
});

test('TOTP follows RFC 6238 vectors and tolerates one step of drift', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(totpCode(secret, 1, 8), '94287082');
  assert.equal(totpCode(secret, 37037036, 8), '07081804');
  const now = Date.now();
  const code = totpCode(secret, Math.floor(now / 30000));
  assert.ok(verifyTotp(secret, code, { nowMs: now }));
  assert.ok(verifyTotp(secret, code, { nowMs: now + 30_000 }));
  assert.ok(!verifyTotp(secret, code, { nowMs: now + 90_000 }));
  assert.ok(!verifyTotp(secret, '000000', { nowMs: now }) || code === '000000');
  assert.equal(generateTotpSecret().length, 32);
});

test('secret encryption and password hashing round-trip', async () => {
  const key = 'k'.repeat(40);
  const enc = encryptSecret(key, 'JBSWY3DPEHPK3PXP');
  assert.equal(decryptSecret(key, enc), 'JBSWY3DPEHPK3PXP');
  assert.equal(decryptSecret('wrong'.repeat(8), enc), null);
  const hash = await hashPassword('cobalt-orbit-velvet-anchor-927');
  assert.ok(await verifyPassword('cobalt-orbit-velvet-anchor-927', hash));
  assert.ok(!(await verifyPassword('nope', hash)));
  assert.match(hash, /^pbkdf2-sha256\$/, 'new hashes are PBKDF2, the FIPS-approved choice');
});

test('MARADMIN feed parser', () => {
  const xml = `<rss><channel><item><title><![CDATA[FY27 SERGEANT PROMOTION SELECTIONS]]></title><link>https://www.marines.mil/x/1</link><description><![CDATA[<p>MARADMIN 412/26 announces...</p>]]></description><pubDate>Tue, 01 Sep 2026 10:00:00 GMT</pubDate></item>
  <item><title>Broken</title><link>https://x</link><description>no number</description><pubDate>bad</pubDate></item></channel></rss>`;
  const rows = parseMaradminFeed(xml);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].number, '412/26');
  assert.ok(rows[0].tags.includes('Promotions'));
  assert.equal(rows[0].id, 'maradmin-412-26');
});

test('digest local clock resolves weekday and hour in a timezone', () => {
  const c = localClock('America/New_York', new Date('2026-09-07T10:30:00Z'));
  assert.equal(c.weekday, 1);
  assert.equal(c.hour, 6);
});

test('quick log does not read "14 Marines" as a March date', async () => {
  const { parseQuickLog } = await import('../../shared/quickLog.ts');
  const now = new Date('2026-09-03T12:00:00');
  const parsed = parseQuickLog('Briefed 14 Marines on the new travel policy', now);
  assert.equal(parsed.date.getMonth(), 8);
  assert.equal(parsed.date.getDate(), 3);
  const dated = parseQuickLog('Briefed 14 Marines on 12 Mar', now);
  assert.equal(dated.date.getMonth(), 2);
  assert.equal(dated.date.getDate(), 12);
});

test('Log activity keeps a battalion written 3/5 in the title, and still reads a month and day as a date', () => {
  const now = new Date(2026, 11, 28, 9);
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const read = (text: string) => { const p = Q.parseQuickLog(text, now); return [p.title, ymd(p.date)]; };
  for (const said of ['Processed 14 MIPRs for 3/5', 'Trained with 1/6', 'Fixed the DTS accounts at 2/7', 'Delivered 9 radios to 3/5, 1/6 and 2/7', 'Processed 14 MIPRs in support of 3/5', 'Processed 14 MIPRs supporting 3/5']) assert.deepEqual(read(said), [said, '2026-12-28']);
  const p = Q.parseQuickLog('Processed 14 MIPRs for 3/5 Marines', now);
  assert.deepEqual(p.quantities, [{ value: 14, unit: 'MIPRs' }], 'its number is not a count');
  assert.ok(!p.inferred.some((chip) => chip.startsWith('date:')));
  // The date is the next pair, where the sentence has one.
  assert.deepEqual(read('Processed 14 MIPRs for 3/5 on 12/1'), ['Processed 14 MIPRs for 3/5', '2026-12-01']);
  // The battalion and the day in the same digits: the day leaves the title, from where it stands.
  assert.deepEqual(read('Processed 14 MIPRs for 3/5 on 3/5'), ['Processed 14 MIPRs for 3/5', '2026-03-05']);
  assert.equal(read('Ran the report as of 3/5')[1], '2026-03-05');
  for (const said of ['Processed 14 MIPRs on 3/5', 'Reconciled 14 ULOs 3/5', 'Worked 14 ULOs from 3/5 to 3/9', 'Worked the watch bill for 3/5 to 3/9', 'Ran the report for 3/5/26', 'Ran the report for 03/05']) assert.equal(read(said)[1], '2026-03-05', said);
  // No battalion is a 9/30 or a 3/31: a report for the end of a month keeps its date.
  assert.equal(read('Ran the report for 9/30')[1], '2026-09-30');
  assert.equal(read('Ran the report for 3/31')[1], '2026-03-31');
});

test('zonedNow reports the wall clock of the configured timezone', async () => {
  const { zonedNow } = await import('../../server/lib/clock.ts');
  const at = new Date('2026-10-01T02:30:00Z');
  const ny = zonedNow('America/New_York', at);
  assert.equal(ny.getMonth(), 8);
  assert.equal(ny.getDate(), 30);
  assert.equal(ny.getHours(), 22);
  const tokyo = zonedNow('Asia/Tokyo', at);
  assert.equal(tokyo.getDate(), 1);
  assert.equal(tokyo.getHours(), 11);
});

test('csv import rejects impossible slash dates instead of rolling them forward', () => {
  const parsed = C.parseCsvText('Date,Title\n02/30/2026,Rolled\n2/28/26,Fine\n13/01/2026,Bad month\n');
  const { records, problems } = C.applyMapping(parsed.rows, C.guessMapping(parsed.columns));
  assert.deepEqual(records.map((r) => r.date), ['2026-02-28']);
  assert.deepEqual(problems.map((p) => p.row), [2, 4]);
  assert.ok(problems.every((p) => p.issue === 'unreadable date'));
});

test('csv formula protection is added on export and removed again on import', () => {
  assert.equal(C.safeCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(C.unprotectCell("'=SUM(A1)"), '=SUM(A1)');
  assert.equal(C.unprotectCell("'-5 ULOs"), '-5 ULOs');
  assert.equal(C.unprotectCell("'Tis the season"), "'Tis the season");
  const csv = C.rowsToCsv([{ Title: '-40 ULOs deobligated', Date: '2026-08-01' }]);
  const parsed = C.parseCsvText(csv);
  const { records } = C.applyMapping(parsed.rows, C.guessMapping(parsed.columns));
  assert.equal(records[0].title, '-40 ULOs deobligated');
});

test('a message on the screen is never printed with the page under it', async () => {
  // register: toast-prints. The messages float over every page, the print pages included: one still up when a
  // worksheet or a report was printed (the counseling print page says "Downloaded ..." after its PDF) went on the paper.
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../src/styles/index.css', import.meta.url), 'utf8');
  const toast = readFileSync(new URL('../../src/components/ui/toast.tsx', import.meta.url), 'utf8');
  // What prints is decided in the print rules: there, .no-print is taken off the page, and nothing puts it back.
  const printRules = [...css.matchAll(/@media print\s*\{/g)].map((m) => {
    let depth = 1; let i = m.index + m[0].length;
    for (; i < css.length && depth; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; }
    return css.slice(m.index + m[0].length, i - 1);
  });
  assert.ok(printRules.some((r) => /(^|[\s}])\.no-print\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(r)), 'print takes .no-print off the page');
  assert.ok(!printRules.some((r) => /\.no-print[^{}]*\{[^}]*display:\s*(?!none)\S/.test(r)), 'and no print rule shows it again');
  // The one place every message is drawn carries that class on its container, so none of them can print.
  const containers = [...toast.matchAll(/<div[^>]*aria-live="polite"[^>]*>/g)].map((m) => m[0]);
  assert.equal(containers.length, 1, 'the messages have one container');
  assert.match(containers[0], /className="(?:[^"]* )?no-print(?: [^"]*)?"/, 'and it is not printed');
  assert.match(containers[0], /fixed/, 'it floats over the page, which is why it would print on it');
  // Nothing else in the app draws a message of its own.
  assert.equal([...toast.matchAll(/role=\{t\.kind === 'error' \? 'alert' : 'status'\}/g)].length, 1);
});

test('a rule for a screen narrower than a layout switch is written as the switch\u2019s own condition', async () => {
  // A window zoomed to 125% is 1023.2 pixels wide when it is 1279 across: narrower than (min-width: 1024px), where the
  // pages change to cards and the tab bar comes up, and not within (max-width: 1023px). A rule written the second way
  // leaves the phone layout without what goes with it there. Both ways read the same at every whole width, which is all
  // a browser test can set, so the rules are read here.
  const { readFileSync, readdirSync } = await import('node:fs');
  const under = (dir: URL): URL[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dir);
    return entry.isDirectory() ? under(at) : /\.(css|ts|tsx)$/.test(entry.name) ? [at] : [];
  });
  const src = new URL('../../src/', import.meta.url);
  const tailwind = readFileSync(new URL('../../tailwind.config.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(tailwind, /\bscreens\b/, 'the switches are Tailwind\u2019s own: 640, 768, 1024, 1280 and 1536');
  const gaps: string[] = [];
  for (const file of under(src)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/max-width:\s*(639|767|1023|1279|1535)px|max-\[(639|767|1023|1279|1535)px\]:/g)) {
      gaps.push(`${file.pathname.slice(src.pathname.length)}: ${m[0]}`);
    }
  }
  assert.deepEqual(gaps, [], 'written as "not all and (min-width: ...)", or with a max- class of the switch');
  const css = readFileSync(new URL('styles/index.css', src), 'utf8');
  for (const rule of ['.selection-bar { position: sticky;', 'html.has-tabbar { --tabbar:']) {
    const before = css.slice(0, css.indexOf(rule));
    assert.ok(css.includes(rule), rule);
    assert.match(before.slice(before.lastIndexOf('@media')), /^@media not all and \(min-width: 1024px\)\s*\{\s*$/, `${rule} is under the complement of the switch at 1024`);
  }
});

test('every colour choice has a palette for light and dark, and every palette is offered', async () => {
  const { readFileSync } = await import('node:fs');
  const { ACCENTS } = await import('../../shared/constants.ts');
  const css = readFileSync(new URL('../../src/styles/index.css', import.meta.url), 'utf8');
  const inCss = new Set([...css.matchAll(/\[data-accent='([a-z]+)'\]/g)].map((m) => m[1]));
  for (const a of ACCENTS) {
    assert.ok(css.includes(`[data-accent='${a.id}'] {`) || css.includes(`[data-accent='${a.id}']`), `${a.id} has no light palette`);
    assert.ok(css.includes(`[data-theme='dark'][data-accent='${a.id}']`), `${a.id} has no dark palette`);
    inCss.delete(a.id);
  }
  assert.deepEqual([...inCss], [], 'a palette in the stylesheet that the setting does not offer');
  for (const a of ACCENTS) {
    const block = css.split(`[data-accent='${a.id}']`)[1]?.split('}')[0] ?? '';
    assert.match(block, /--marker:/, `${a.id} sets no marker`);
  }
});

test('a share says 100% only of the whole and 0% only of none', () => {
  // 1,999 of 2,000 documents resolved read "100%" with one still open, and 1 of 2,001 read "0%".
  assert.deepEqual([[1999, 2000], [1, 2001], [2000, 2000], [0, 5], [1, 3], [0, 0]].map(([part, whole]) => shareOf(part, whole)), [99.9, 0.1, 100, 0, 33.3, 0]);
  assert.deepEqual([[199, 200], [1, 201], [200, 200], [0, 200], [1, 2]].map(([part, whole]) => shareOf(part, whole, 0)), [99, 1, 100, 0, 50]);
  // What is no part of a whole is rounded as it is: more than the whole stays more than it.
  assert.equal(shareOf(3, 2, 0), 150);
  const rate = (done: number, rest: number) => visualOf({
    id: 'r', question: 'How many were resolved?', kind: 'rate', format: 'number', noun: 'document',
    buckets: [{ key: 'done', label: 'Resolved in the window', values: [done], counts: [done] }, { key: 'rest', label: 'Not resolved in it', values: [rest], counts: [rest] }],
  });
  assert.equal(summaryOf(rate(1999, 1)), '99.9%: 1,999 of 2,000 documents resolved in the window.');
  assert.equal(rateOf(rate(1, 2000)).percent, 0.1);
  assert.equal(summaryOf(rate(2000, 0)), '100%: 2,000 of 2,000 documents resolved in the window.');
  assert.equal(summaryOf(rate(0, 3)), '0%: 0 of 3 documents resolved in the window.');
});

test('money keeps its unit and its sign as it is rounded', () => {
  // The unit is chosen after rounding: $999,999.50 read "$1000.0K".
  assert.deepEqual([9_999.5, 999_949, 999_950, 999_999.5, 999_994_999, 999_995_000].map((n) => M.formatDollars(n)), ['$10,000', '$999.9K', '$1.00M', '$1.00M', '$999.99M', '$1.00B']);
  assert.deepEqual([-999_999.5, -18_600].map((n) => M.formatDollars(n)), ['-$1.00M', '-$18.6K']);
  // A figure that rounds to nothing carries no sign: what adding credits and debits leaves behind read "-$0.00".
  assert.deepEqual([M.formatDollars(-0.4), M.formatDollarsExact(-0.004), M.formatDollarsExact(-0.1 - 0.2 + 0.3), M.formatDollarsExact(-0.006), M.formatDollars(-0.6)], ['$0', '$0.00', '$0.00', '-$0.01', '-$1']);
});

test('people counted once a day are never added up across the days', () => {
  // A unit of six members, four or five signing in a day, read "118 from 2 Dec to 31 Dec": member-days, said as members.
  const bars = [{ key: 'a', label: '29 Dec', values: [5] }, { key: 'b', label: '30 Dec', values: [3] }, { key: 'c', label: '31 Dec', values: [4] }];
  const figure = { id: 't', kind: 'columns' as const, format: 'number' as const, noun: 'count', buckets: bars };
  assert.equal(summaryOf(visualOf({ ...figure, question: 'How many members signed in each day?', apart: true })), 'The most was 29 Dec, at 5, from 29 Dec to 31 Dec.');
  assert.equal(summaryOf(visualOf({ ...figure, question: 'How many members signed in each day?', apart: true, buckets: bars.slice(0, 1) })), 'The most was 29 Dec, at 5.');
  // What happened on each day still adds up.
  assert.equal(summaryOf(visualOf({ ...figure, question: 'How many entries did the audit trail gain each day?' })), '12 from 29 Dec to 31 Dec; the most was 29 Dec, at 5.');
  // The two graphs that count people by the day say so.
  assert.deepEqual([...INSTANCE_METRICS, ...SERVICE_METRICS].filter((m) => m.apart).map((m) => m.label), ['Members who signed in', 'People who signed in']);
});

test('bars that count the same records more than once are read against how many records there are', () => {
  // Five entries, each carrying several parts, read "States an outcome is the largest, at 5 of 15": the bars added up.
  const parts = [{ key: 'outcome', label: 'States an outcome', values: [5] }, { key: 'quantity', label: 'Carries a quantity', values: [5] }, { key: 'system', label: 'Names the system', values: [3] }, { key: 'evidence', label: 'Links evidence', values: [2] }];
  const figure = { id: 'c', question: 'What do the entries carry?', kind: 'bars' as const, format: 'number' as const, noun: 'entry', buckets: parts };
  assert.equal(summaryOf(visualOf({ ...figure, whole: 5 })), 'States an outcome is the largest, at 5 of 5 entries.');
  assert.equal(summaryOf(visualOf({ ...figure, whole: 1, buckets: [{ key: 'outcome', label: 'States an outcome', values: [1] }, { key: 'quantity', label: 'Carries a quantity', values: [1] }] })), 'States an outcome is the largest, at 1 of 1 entry.');
  // Bars that split the records still read against their sum.
  assert.equal(summaryOf(visualOf({ ...figure, question: 'What kind of work was it?', buckets: [{ key: 'a', label: 'Travel', values: [3] }, { key: 'b', label: 'Other', values: [2] }] })), 'Travel is the largest, at 3 of 5.');
});
