import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonical, versioned } from '../../shared/versioned.ts';
import {
  JEPES_ARQ_TABLE, JEPES_BONUS, JEPES_MCMAP_TABLES, JEPES_MENTAL_AGILITY, JEPES_SCORE_TABLES, JEPES_TABLES, JEPES_WORKSHEET, MCMAP_CODES, SCORE_SCALE,
} from '../../shared/jepesTables.ts';
import { JEPES_READINESS_COLUMNS, arqClassRange, arqQualification, arqValue, estimateJepes, rifleClassFor, formatMark, jepesGrade, jepesLevers, mcmapCode, openReason, roundHalfUp, totalArithmetic, type JepesEstimate } from '../../shared/jepesEstimate.ts';
import { readinessSchema } from '../../shared/schemas.ts';
import { READINESS_COLUMNS } from '../../shared/recordTransfer.ts';
import { startApp, enroll, type TestApp } from './helpers.ts';

/**
 * The JEPES estimate (ADR-0046). The tables are MCO 1616.1 Appendix B's and the MARADMINs that changed it, each version
 * pinned here as released; the worked examples below are worked by hand from the worksheet (p. B-1) and its instructions
 * (pp. B-2 to B-6), each line from the table the line names.
 */

const TODAY = '2026-11-24';
const pillar = (est: JepesEstimate, key: string) => est.pillars.find((p) => p.key === key)!;
const line = (est: JepesEstimate, key: string) => est.pillars.flatMap((p) => p.lines).find((l) => l.key === key)!;
const exact = (n: number) => ({ low: n, high: n });

/** Each released version as it was released. Changing one is refused here: a change is a new version, never an edit. */
const RELEASED: Record<string, string> = {
  'mco-1616.1-tables-3-4': 'dfadc93b8919e17a282f95e570462185e522bd64b33ef70ec82407e73680a11c',
  'mco-1616.1-tables-3-4-arq': '54bbc6e2defe9336cba08f42de12ddfeb72ee05caffb56ce87a688888495476e',
  'arq-jepes-v27aug21': '70b2af0e3bb067f277de760a3fdc17625c43bc3feb01af4c330a9072114ff599',
  'mco-1616.1-tables-1-2': 'c18526dc453741464b5cf9945362da9acb352a51e6e7e9bf101b90b514a75da1',
  'mco-1616.1-worksheet': 'f899676c00d2cd1990d78493004d93327d2705a766a5f35385d78f2a884adab2',
  'mco-1616.1-line-3': 'f26b0b79ec7a7f1fadc70a1eb0686967159fc7f6b293a769d8aff7b77872d646',
  'maradmin-367-21': '8b89efb17f084bfa15317edee18310a8baee00e70f0a97464e50dd4462c2ac15',
  'mco-1616.1-line-5': '7982901eecf5d8a4f12d42c2c6384a01ec628d58a9b3a907f948e53131457b7e',
  'maradmin-695-21': '3c63babf51ad0bdd4939e24f2ebbdbc15a4e46df80eb11f68cf5f427bf9debf6',
};

test('every released table version keeps the fingerprint it was released with', () => {
  const seen = new Set<string>();
  for (const table of JEPES_TABLES) {
    for (const v of table.versions) {
      seen.add(v.id);
      const fingerprint = createHash('sha256').update(canonical(v)).digest('hex');
      assert.ok(RELEASED[v.id], `${table.name} ${v.id} is new: record its fingerprint here once its numbers are checked against ${v.cites.map((c) => c.source).join(' and ')}`);
      assert.equal(fingerprint, RELEASED[v.id], `${table.name} ${v.id} was edited. A released version is never changed: add a new version with its own effective date and source.`);
    }
  }
  assert.deepEqual([...seen].sort(), Object.keys(RELEASED).sort(), 'a released version is never removed either');
});

test('a versioned table is frozen, dated in order, cited, and picks the version in force on a day', () => {
  for (const table of JEPES_TABLES) {
    assert.ok(Object.isFrozen(table.versions));
    for (const v of table.versions) {
      assert.ok(Object.isFrozen(v) && Object.isFrozen(v.data) && Object.isFrozen(v.cites), `${v.id} is frozen`);
      assert.ok(v.cites.every((c) => /^https:\/\/www\.([a-z]+\.)?marines\.mil\//.test(c.url)), `${v.id} cites the published source, on a marines.mil site`);
    }
  }
  const rows = JEPES_SCORE_TABLES.versions[0].data.lcpl.pft;
  assert.throws(() => { (rows[0] as unknown as number[])[2] = 5; }, TypeError, 'a released number cannot be changed at run time');
  assert.throws(() => versioned('t', []), /at least one version/);
  const cite = [{ source: 's', where: 'w', url: 'https://www.marines.mil/x' }];
  assert.throws(() => versioned('t', [{ id: 'a', effective_from: '2021-01-01', cites: cite, data: 1 }, { id: 'a', effective_from: '2021-02-01', cites: cite, data: 2 }]), /unique/);
  assert.throws(() => versioned('t', [{ id: 'a', effective_from: '2021-02-01', cites: cite, data: 1 }, { id: 'b', effective_from: '2021-02-01', cites: cite, data: 2 }]), /after a/);
  assert.throws(() => versioned('t', [{ id: 'a', effective_from: '2021-2-1', cites: cite, data: 1 }]), /YYYY-MM-DD/);
  assert.throws(() => versioned('t', [{ id: 'a', effective_from: '2021-02-01', cites: [], data: 1 }]), /cite/);
  // Each table's dates: the order took effect 1 Feb 2021; MARADMIN 367/21 on 29 Jul 2021; 695/21 on 7 Dec 2021.
  assert.equal(JEPES_WORKSHEET.inForce('2021-01-31'), null);
  assert.equal(JEPES_WORKSHEET.inForce('2021-02-01')?.id, 'mco-1616.1-worksheet');
  assert.equal(JEPES_MENTAL_AGILITY.inForce('2021-07-28')?.id, 'mco-1616.1-line-3');
  assert.equal(JEPES_MENTAL_AGILITY.inForce('2021-07-29')?.id, 'maradmin-367-21');
  assert.equal(JEPES_BONUS.inForce('2021-12-06')?.id, 'mco-1616.1-line-5');
  assert.equal(JEPES_BONUS.inForce(TODAY)?.id, 'maradmin-695-21');
  // The ARQ replaced the 350-point course on 1 October 2021 (MARADMIN 082/21).
  assert.equal(JEPES_ARQ_TABLE.inForce('2021-09-30'), null);
  assert.equal(JEPES_ARQ_TABLE.inForce('2021-10-01')?.id, 'arq-jepes-v27aug21');
  assert.equal(JEPES_SCORE_TABLES.inForce('2021-09-30')?.id, 'mco-1616.1-tables-3-4');
  assert.equal(JEPES_SCORE_TABLES.inForce(TODAY)?.id, 'mco-1616.1-tables-3-4-arq');
  assert.deepEqual(JEPES_SCORE_TABLES.versions[1].data, JEPES_SCORE_TABLES.versions[0].data, 'the numbers did not change, only the note on the rifle');
  assert.throws(() => JEPES_BONUS.inForce('24 Nov 2026'), /YYYY-MM-DD/);
  assert.throws(() => estimateJepes({}, { on: '2021-01-31' }), /JEPES began on 2021-02-01/);
});

test('Tables 3 and 4 give every score one value, rising, with the order’s anchors', () => {
  const data = JEPES_SCORE_TABLES.versions[0].data;
  for (const grade of ['lcpl', 'cpl'] as const) {
    for (const key of ['pft', 'cft', 'rifle'] as const) {
      const bands = data[grade][key];
      let next = 0;
      let value = -1;
      for (const [lo, hi, v] of bands) {
        assert.equal(lo, next, `${grade} ${key}: ${lo} follows ${next - 1} with no gap or overlap`);
        assert.ok(hi >= lo && v > value, `${grade} ${key}: values rise band by band (${lo} to ${hi} is ${v})`);
        next = hi + 1;
        value = v;
      }
      assert.equal(next - 1, SCORE_SCALE[key], `${grade} ${key} reaches the top of its scale`);
      assert.equal(bands[0][2], 0);
      assert.equal(bands.at(-1)![2], 100);
      assert.equal(bands[0][1], key === 'rifle' ? 249 : 149, 'below 150 (PFT, CFT) and below 250 (rifle) is 0');
    }
  }
  // Rows read straight off pages B-8 and B-9.
  const at = (grade: 'lcpl' | 'cpl', key: 'pft' | 'cft' | 'rifle', score: number) => data[grade][key].find(([lo, hi]) => score >= lo && score <= hi)![2];
  assert.deepEqual([at('lcpl', 'pft', 250), at('lcpl', 'cft', 280), at('lcpl', 'rifle', 310), at('lcpl', 'pft', 295)], [59, 69, 55, 100]);
  assert.deepEqual([at('cpl', 'pft', 265), at('cpl', 'cft', 290), at('cpl', 'rifle', 300), at('cpl', 'rifle', 310)], [68, 74, 23, 43]);
});

test('Tables 1 and 2 read the MCTFS belt codes, and a belt above a table takes its top row', () => {
  const data = JEPES_MCMAP_TABLES.versions[0].data;
  assert.deepEqual(data.lcpl.map((r) => [r.code, r.value]), [['MMA', 0], ['MMB', 33], ['MMC', 67], ['MMD', 100]]);
  assert.deepEqual(data.cpl.map((r) => [r.code, r.value]), [['MMA', 0], ['MMB', 16], ['MMC', 33], ['MMD', 50], ['MME', 66], ['MMF', 83], ['MMG', 100]]);
  assert.deepEqual(MCMAP_CODES, ['MMA', 'MMB', 'MMC', 'MMD', 'MME', 'MMF', 'MMG', 'MMH']);
  assert.deepEqual(['Unqualified', 'Tan', 'Grey', 'Green', 'Brown', 'Black 1st', 'Black 3rd'].map((b) => mcmapCode(b, 0)), ['MMA', 'MMB', 'MMC', 'MMD', 'MMF', 'MMH', 'MMH']);
  assert.deepEqual([mcmapCode('Green', 1), mcmapCode('Brown', true), mcmapCode('Tan', 1), mcmapCode('', 1), mcmapCode('Purple', 0)], ['MME', 'MMG', 'MMB', null, null]);
  const lcplBrown = line(estimateJepes({ rank_grade: 'E-3', mcmap_belt: 'Brown' }, { on: TODAY }), 'mcmap_belt');
  assert.deepEqual(lcplBrown.value, exact(100));
  assert.match(lcplBrown.reason, /above Table 1's top row, Green, so 100/);
  assert.deepEqual(line(estimateJepes({ rank_grade: 'E-4', mcmap_belt: 'Green', mcmap_instructor: 1 }, { on: TODAY }), 'mcmap_belt').value, exact(66));
  assert.deepEqual(line(estimateJepes({ rank_grade: 'E-4', mcmap_belt: 'Black 1st' }, { on: TODAY }), 'mcmap_belt').value, exact(100));
  // Unqualified is MMA, the first row: entered, worth 0, and its next step is Tan.
  const unqualified = { rank_grade: 'E-3', mcmap_belt: 'Unqualified' };
  const none = line(estimateJepes(unqualified, { on: TODAY }), 'mcmap_belt');
  assert.ok(none.entered);
  assert.deepEqual(none.value, exact(0));
  assert.equal(jepesLevers(unqualified, { on: TODAY }).find((l) => l.id === 'mcmap')!.title, 'Advance to Tan belt');
});

/** A Lance Corporal's figures, worked below by hand. */
const LCPL = {
  rank_grade: 'E-3', rifle_destroys: 30, rifle_drills: 2, mcmap_belt: 'Grey', pft_score: 250, cft_score: 280,
  ceus: 25, degree: 'associate', courses_in_service: 2, courses_in_grade: 3, mos_qual_points: 30,
  cmd_mos: 4.2, cmd_leadership: 4.0, cmd_character: 4.4, recruiting_referrals: 1,
};

test('a Lance Corporal worked through the worksheet line by line', () => {
  const est = estimateJepes(LCPL, { on: TODAY });
  assert.equal(est.grade, 'lcpl');
  assert.ok(est.applies && est.exact);
  assert.deepEqual(est.blanks, []);
  // Line 1: 30 destroys with 2 drill types is 56 on the ARQ table; Grey is 67 on Table 1; 123 x 1.25 = 153.75, 154.
  assert.deepEqual([line(est, 'rifle_destroys').value, line(est, 'mcmap_belt').value], [exact(56), exact(67)]);
  assert.deepEqual(pillar(est, 'warfighting').points, exact(154));
  assert.equal(pillar(est, 'warfighting').arithmetic, 'Line 1c: 56 + 67 = 123. Line 1d: 123 × 1.25 = 153.75, rounded to 154.');
  // Line 2: PFT 250 is 59, CFT 280 is 69; 128 x 1.25 = 160.
  assert.deepEqual(pillar(est, 'physical').points, exact(160));
  // Line 3 under MARADMIN 367/21: MarineNet 25, one associate 10, two courses in service 10, three in grade 15, MOS
  // qualifications 30; 90 x 1.25 = 112.5, rounded up to 113.
  assert.deepEqual(pillar(est, 'mental').lines.map((l) => l.value.low), [25, 10, 10, 15, 30]);
  assert.deepEqual(pillar(est, 'mental').points, exact(113));
  // Line 4: 4.2, 4.0 and 4.4 times 50 are 210, 200 and 220; 630 / 3 = 210.
  assert.deepEqual(pillar(est, 'command').lines.map((l) => l.value.low), [210, 200, 220]);
  assert.deepEqual(pillar(est, 'command').points, exact(210));
  // Line 5: one referral who enlisted, 20.
  assert.deepEqual(pillar(est, 'bonus').points, exact(20));
  // Line 6a: 153 + 160 + 113 + 210 + 20.
  assert.deepEqual(est.total, exact(657));
  assert.equal(totalArithmetic(est), 'Line 6a: 154 + 160 + 113 + 210 + 20 = 657, of 1,000.');
  assert.equal(line(est, 'rifle_destroys').reason, '30 destroys with 2 drill types is Marksman, value 56 on the ARQ table.');
  assert.match(line(est, 'rifle_destroys').cite.source, /ARQ Rifle Score, All Ranks E-4 and Below \(v27Aug21\)/);
  assert.ok(est.versions.some((v) => v.id === 'arq-jepes-v27aug21'), 'the estimate names the ARQ table it read');
  assert.deepEqual(est.versions.map((v) => v.id), ['mco-1616.1-tables-3-4-arq', 'mco-1616.1-tables-1-2', 'mco-1616.1-worksheet', 'maradmin-367-21', 'maradmin-695-21', 'arq-jepes-v27aug21']);
});

test('a Corporal worked through the worksheet, with the bonus held to 100', () => {
  const est = estimateJepes({
    rank_grade: 'E-4', rifle_destroys: 16, rifle_drills: 2, mcmap_belt: 'Brown', pft_score: 265, cft_score: 290,
    ceus: 40, degree: 'bachelor', courses_in_service: 5, courses_in_grade: 1, mos_qual_points: 70,
    cmd_mos: 4.5, cmd_leadership: 4.3, cmd_character: 4.6,
    bonus_security_forces: 1, bonus_reserve_affiliation: 1, recruiting_referrals: 1,
  }, { on: TODAY });
  assert.equal(est.grade, 'cpl');
  // Line 1: 16 destroys with 2 drill types is 23 on the ARQ table, Brown is 83 on Table 2; 106 x 1.25 = 132.5, so 133.
  assert.deepEqual(pillar(est, 'warfighting').points, exact(133));
  // Line 2: PFT 265 is 68, CFT 290 is 74; 142 x 1.25 = 177.5, rounded up to 178.
  assert.deepEqual(pillar(est, 'physical').points, exact(178));
  // Line 3: MarineNet 40, bachelor's 20, five courses in service 25 held to 20, one in grade 5, MOS qualifications 70;
  // 155 x 1.25 = 193.75, rounded to 194.
  assert.deepEqual(pillar(est, 'mental').lines.map((l) => l.value.low), [40, 20, 20, 5, 70]);
  assert.deepEqual(pillar(est, 'mental').points, exact(194));
  // Line 4: 225 + 215 + 230 = 670; 670 / 3 = 223.33, rounded to 223.
  assert.deepEqual(pillar(est, 'command').points, exact(223));
  // Line 5: Security Forces 50, reserve affiliation 50, one referral 20: 120, held to 100.
  assert.deepEqual(pillar(est, 'bonus').sum, exact(120));
  assert.deepEqual(pillar(est, 'bonus').points, exact(100));
  assert.equal(line(est, 'bonus_security_forces').value.low, 50, 'line 5e is 50, as the worksheet prints it');
  assert.deepEqual(est.total, exact(133 + 178 + 194 + 223 + 100));
});

test('before MARADMIN 367/21 the order’s own Mental Agility applies, and before the reserve message there is no affiliation bonus', () => {
  const est = estimateJepes({ ...LCPL, rifle_score: 310 }, { on: '2021-03-01' });
  // Before the ARQ, the rifle line reads the 0 to 350 score: 310 is 55 on Table 3, and Line 1 is 153.
  assert.deepEqual(line(est, 'rifle_score').value, exact(55));
  assert.ok(!est.versions.some((v) => v.id === 'arq-jepes-v27aug21'), 'no ARQ table before 1 October 2021');
  // MarineNet 25, one associate 20, two courses in service 20, three in grade 30; no MOS qualification line yet.
  assert.deepEqual(pillar(est, 'mental').lines.map((l) => [l.key, l.value.low]), [['ceus', 25], ['degree', 20], ['courses_in_service', 20], ['courses_in_grade', 30]]);
  // 95 x 1.25 = 118.75, rounded to 119.
  assert.deepEqual(pillar(est, 'mental').points, exact(119));
  assert.deepEqual(pillar(est, 'bonus').points, exact(20));
  assert.deepEqual(est.total, exact(153 + 160 + 119 + 210 + 20));
  assert.equal(est.versions.find((v) => v.table === 'JEPES Mental Agility')!.id, 'mco-1616.1-line-3');
  const cpl = { rank_grade: 'E-4', bonus_reserve_affiliation: 1 };
  assert.deepEqual(pillar(estimateJepes(cpl, { on: '2021-12-06' }), 'bonus').points, exact(0), 'the reserve affiliation incentive began on 7 Dec 2021');
  assert.deepEqual(pillar(estimateJepes(cpl, { on: '2021-12-07' }), 'bonus').points, exact(50));
});

test('the reserve affiliation incentive is for an eligible Corporal: 50 at E-4, 0 at Lance Corporal, a range with no rank', () => {
  const at = (rank_grade?: string) => line(estimateJepes({ ...(rank_grade ? { rank_grade } : {}), bonus_reserve_affiliation: 1 }, { on: TODAY }), 'bonus_reserve_affiliation');
  assert.deepEqual(at('E-4').value, exact(50));
  assert.deepEqual(at('E-3').value, exact(0));
  assert.match(at('E-3').reason, /for an eligible Corporal only, so 0 at your grade/);
  assert.deepEqual(at().value, { low: 0, high: 50 });
  assert.match(at().reason, /0 to 50 until your rank is set/);
  // The Lance Corporal's 656 is the same whether or not the switch was left on.
  assert.deepEqual(estimateJepes({ ...LCPL, bonus_reserve_affiliation: 1 }, { on: TODAY }).total, exact(657));
});

test('rounding is half up, as the order says 200.5 is 201, and every cap holds', () => {
  assert.deepEqual([roundHalfUp(200.5), roundHalfUp(200.49), roundHalfUp(152.5), roundHalfUp(605 / 3), roundHalfUp(122 * 1.25)], [201, 200, 153, 202, 153]);
  const most = estimateJepes({
    rank_grade: 'E-3', rifle_destroys: 50, rifle_drills: 3, mcmap_belt: 'Black 3rd', pft_score: 300, cft_score: 300,
    ceus: 400, degree: 'master', courses_in_service: 99, courses_in_grade: 99, mos_qual_points: 100,
    cmd_mos: 5, cmd_leadership: 5, cmd_character: 5,
    bonus_di_school: 1, bonus_recruiter_school: 1, bonus_msg_school: 1, bonus_security_forces: 1, recruiting_referrals: 9,
  }, { on: TODAY });
  for (const key of ['warfighting', 'physical', 'mental', 'command']) assert.deepEqual(pillar(most, key).points, exact(250), key);
  assert.deepEqual(pillar(most, 'bonus').points, exact(100));
  assert.equal(line(most, 'recruiting_referrals').value.low, 100, 'command recruiting is held to 100');
  assert.deepEqual(most.total, exact(1000), '1,100 on the lines is held to 1,000');
  assert.match(line(most, 'degree').reason, /counted as a bachelor’s/);
  assert.deepEqual(estimateJepes({ rank_grade: 'E-3', bonus_security_forces: 1 }, { on: TODAY }).pillars.at(-1)!.points, exact(50));
});

test('a blank figure is its line’s whole range, a missing rank reads both tables, and Sergeants are not on JEPES', () => {
  const blank = estimateJepes({}, { on: TODAY });
  assert.equal(blank.grade, null);
  assert.ok(!blank.exact);
  // Every line open: 250 + 250 + (40 + 20 + 20 + 100) x 1.25 + 250, with no degree and no bonus.
  assert.deepEqual(blank.total, { low: 0, high: 975 });
  assert.deepEqual(blank.blanks.sort(), ['ceus', 'cft_score', 'cmd_character', 'cmd_leadership', 'cmd_mos', 'courses_in_grade', 'courses_in_service', 'mcmap_belt', 'mos_qual_points', 'pft_score', 'rifle_destroys', 'rifle_drills']);
  assert.match(totalArithmetic(blank), /0 to 975 of 1,000 until the blank figures are entered/);
  // With every figure entered and no rank, what is left open is the rank, and the words say so.
  const { rank_grade: _rank, ...unranked } = LCPL;
  const open = estimateJepes(unranked, { on: TODAY });
  assert.deepEqual(open.blanks, []);
  assert.ok(!open.exact);
  assert.equal(openReason(open), 'your rank is set');
  assert.match(totalArithmetic(open), /until your rank is set\.?$/);
  assert.match(pillar(open, 'warfighting').arithmetic, /until your rank is set, since the Lance Corporal and Corporal tables differ/);
  assert.doesNotMatch(pillar(open, 'warfighting').arithmetic, /every line is entered/);
  // One ARQ table for every grade: the rifle needs no rank.
  assert.deepEqual(line(estimateJepes({ rifle_destroys: 43, rifle_drills: 2 }, { on: TODAY }), 'rifle_destroys').value, exact(94));
  const noRank = line(estimateJepes({ rifle_score: 310 }, { on: '2021-03-01' }), 'rifle_score');
  assert.deepEqual(noRank.value, { low: 43, high: 55 });
  assert.match(noRank.reason, /55 on Table 3 and 43 on Table 4; your rank picks the table/);
  // Spaces, a stray comma or a blank are nothing typed, never a 0.
  assert.deepEqual(line(estimateJepes({ rank_grade: 'E-3', pft_score: '  ' }, { on: TODAY }), 'pft_score').value, { low: 0, high: 100 });
  assert.deepEqual(line(estimateJepes({ rank_grade: 'E-3', pft_score: '2,50' }, { on: TODAY }), 'pft_score').value, exact(59));
  assert.deepEqual([jepesGrade('E-1'), jepesGrade('E-4'), jepesGrade('E-5'), jepesGrade(null)], [{ grade: 'lcpl', applies: true }, { grade: 'cpl', applies: true }, { grade: null, applies: false }, { grade: null, applies: true }]);
  assert.equal(estimateJepes({ rank_grade: 'E-5' }, { on: TODAY }).applies, false);
  assert.deepEqual(jepesLevers({ rank_grade: 'E-6', pft_score: 200 }, { on: TODAY }), []);
});

test('levers: blank figures first, then each step by the points it adds, and each step is the difference of two estimates', () => {
  const inputs = { rank_grade: 'E-3', rifle_destroys: 15, rifle_drills: 1, mcmap_belt: 'Tan', pft_score: 230, ceus: 10, cmd_mos: 3.8, cmd_leadership: 4.2, cmd_character: 4.0 };
  const levers = jepesLevers(inputs, { on: TODAY });
  const now = estimateJepes(inputs, { on: TODAY }).total.low;
  const order = levers.map((l) => (l.kind === 'data' ? 0 : l.points === null ? 2 : 1));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'blank figures, then steps with points, then steps no table here sizes');
  const steps = levers.filter((l) => l.kind === 'points' && l.points !== null);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i - 1].points! >= steps[i].points!, `${steps[i - 1].id} ranks above ${steps[i].id}`);
  for (const l of steps) {
    assert.ok(l.change, `${l.id} names the figures it changes`);
    assert.equal(estimateJepes({ ...inputs, ...l.change }, { on: TODAY }).total.low - now, l.points, `${l.id}: the what-if of its change adds what it says`);
    assert.ok(l.upTo >= l.points!, `${l.id}: the next step is no more than what is left`);
  }
  assert.deepEqual(new Set(levers.filter((l) => l.kind === 'data').map((l) => l.input)), new Set(['cft_score', 'courses_in_grade', 'courses_in_service', 'mos_qual_points']));
  const belt = levers.find((l) => l.id === 'mcmap')!;
  assert.equal(belt.title, 'Advance to Grey belt');
  // 15 destroys with 1 drill type is 10: (10 + 67) x 1.25 = 96.25 is 96, against (10 + 33) x 1.25 = 53.75, 54.
  assert.equal(belt.points, 96 - 54, 'Tan 33 to Grey 67 on Table 1');
  assert.equal(levers.find((l) => l.id === 'command-input')!.title, 'Raise your MOS / Mission Accomplishment average from 3.8 to 4.3');
  // The table is flat in places: 16 and 17 destroys are still 10, so the step goes to 18, the first that moves the total.
  const rifle = levers.find((l) => l.id === 'rifle')!;
  assert.equal(rifle.title, 'Raise your ARQ destroys from 15 to 18');
  assert.ok((rifle.points ?? 0) > 0, 'the rifle step adds points');
  assert.equal(levers.find((l) => l.id === 'rifle-drills')!.title, 'Pass 2 drill types on your next ARQ');
  // Below 15 destroys every ARQ is unqualified, 0; the step goes to 15, the first that counts.
  assert.match(jepesLevers({ ...inputs, rifle_destroys: 10 }, { on: TODAY }).find((l) => l.id === 'rifle')!.title, /from 10 to 15/);
  assert.equal(jepesLevers({ ...inputs, rifle_destroys: 50, rifle_drills: 3 }, { on: TODAY }).some((l) => l.id.startsWith('rifle')), false, 'nothing above 100');
  const blankRifle = jepesLevers({ ...inputs, rifle_destroys: null, rifle_drills: null }, { on: TODAY }).find((l) => l.input === 'rifle_destroys')!;
  assert.equal(blankRifle.title, 'Enter your ARQ destroys and drill types');
});

test('command marks read as typed, to the places the Marine gave, and the step never passes 5.0', () => {
  assert.deepEqual([formatMark(4), formatMark(4.25), formatMark(4.333), formatMark(5)], ['4.0', '4.25', '4.333', '5.0']);
  const marks = (cmd_mos: number) => ({ rank_grade: 'E-3', cmd_mos, cmd_leadership: 5, cmd_character: 5 });
  assert.equal(jepesLevers(marks(4.96), { on: TODAY }).find((l) => l.id === 'command-input')!.title, 'Raise your MOS / Mission Accomplishment average from 4.96 to 5.0');
  assert.equal(jepesLevers(marks(4.25), { on: TODAY }).find((l) => l.id === 'command-input')!.title, 'Raise your MOS / Mission Accomplishment average from 4.25 to 4.75');
  assert.match(line(estimateJepes(marks(4.333), { on: TODAY }), 'cmd_mos').reason, /Average 4\.333 × 50 = 216\.65/);
});

test('the ARQ table: every destroy count from 15 to 50 for each drill type, with its printed rows, and the class by MCO 3574.2M', () => {
  const t = JEPES_ARQ_TABLE.versions[0].data;
  for (const k of [1, 2, 3] as const) {
    assert.equal(t.values[k].length, t.maxDestroys - t.minDestroys + 1, `${k} drill types: one value per destroy count`);
    for (let i = 1; i < t.values[k].length; i++) assert.ok(t.values[k][i] >= t.values[k][i - 1], `${k} drill types: never falls with more destroys`);
  }
  // Rows read straight off the table: (destroys, drill types) value.
  const rows: Array<[number, number, number, string]> = [
    [15, 1, 10, 'Marksman'], [25, 1, 16, 'Marksman'], [43, 1, 54, 'Marksman'], [50, 1, 57, 'Marksman'], [30, 2, 56, 'Marksman'], [31, 2, 59, 'Sharpshooter'],
    [43, 2, 94, 'Sharpshooter'], [50, 2, 94, 'Sharpshooter'], [23, 3, 40, 'Marksman'], [26, 3, 48, 'Marksman'], [30, 3, 57, 'Marksman'],
    [42, 3, 93, 'Sharpshooter'], [43, 3, 96, 'Expert'], [44, 3, 97, 'Expert'], [48, 3, 100, 'Expert'], [50, 3, 100, 'Expert'],
  ];
  for (const [d, k, value, qual] of rows) assert.deepEqual([arqValue(d, k), arqQualification(d, k)], [value, qual], `(${d},${k})`);
  // (0,0) to (50,0), and (0,1) to (14,3): unqualified, 0.
  for (const [d, k] of [[0, 0], [50, 0], [14, 1], [14, 3], [0, 3]]) assert.deepEqual([arqValue(d, k), arqQualification(d, k)], [0, 'Unqualified'], `(${d},${k})`);
  // A class alone spans its rows: Marksman 10 to 57, Sharpshooter 59 to 94, Expert 96 to 100.
  assert.deepEqual(['Unqualified', 'Marksman', 'Sharpshooter', 'Expert', 'Purple'].map((q) => arqClassRange(q)), [exact(0), { low: 10, high: 57 }, { low: 59, high: 94 }, { low: 96, high: 100 }, null]);
  assert.deepEqual([rifleClassFor(43, 3), rifleClassFor('31', '2'), rifleClassFor(43, null), rifleClassFor('', 2)], ['Expert', 'Sharpshooter', null, null]);

  const at = (inputs: Record<string, unknown>) => line(estimateJepes({ rank_grade: 'E-3', ...inputs }, { on: TODAY }), 'rifle_destroys');
  assert.deepEqual(at({ rifle_qual: 'Sharpshooter' }).value, { low: 59, high: 94 }, 'the class alone narrows the line');
  assert.equal(at({ rifle_qual: 'Sharpshooter' }).entered, false);
  assert.deepEqual(at({ rifle_destroys: 43 }).value, { low: 0, high: 96 }, 'destroys alone span the drill types');
  assert.deepEqual(at({ rifle_drills: 2 }).value, { low: 0, high: 94 }, 'drill types alone span the destroys');
  assert.deepEqual(at({ rifle_destroys: 60, rifle_drills: 5 }).value, exact(100), 'a figure past the table reads its top');
});

test('saving destroys and drill types sets the class from them, and a class alone stays as entered', async () => {
  const me = await app.register('arqclass');
  const put = (body: Record<string, unknown>) => app.call('PUT', '/api/me/readiness', { token: me.token, body });
  assert.equal((await put({ rifle_qual: 'Expert' })).body.rifle_qual, 'Expert', 'a class alone is the Marine’s word');
  assert.equal((await put({ rifle_destroys: 33 })).body.rifle_qual, 'Expert', 'one figure is not enough to change it');
  const both = await put({ rifle_drills: 2, rifle_qual: 'Expert' });
  assert.deepEqual([both.body.rifle_destroys, both.body.rifle_drills, both.body.rifle_qual], [33, 2, 'Sharpshooter'], 'with both figures the class follows them, whatever was sent');
  assert.equal((await put({ rifle_drills: 3, rifle_destroys: 43 })).body.rifle_qual, 'Expert');
});

test('the readiness record, the import columns and the schema carry every figure the estimate reads', () => {
  const shape = Object.keys(readinessSchema.shape);
  const columns = READINESS_COLUMNS.map((c) => c.key);
  for (const key of JEPES_READINESS_COLUMNS) {
    assert.ok(shape.includes(key), `${key} is saved`);
    assert.ok(columns.includes(key), `${key} is in the spreadsheet columns`);
  }
  assert.deepEqual(readinessSchema.parse({ rifle_destroys: '43', rifle_drills: '2', mcmap_instructor: true, bonus_msg_school: 0, courses_in_grade: ' ' }), { rifle_destroys: 43, rifle_drills: 2, mcmap_instructor: 1, bonus_msg_school: 0, courses_in_grade: null });
  for (const bad of [{ rifle_destroys: 51 }, { rifle_destroys: 43.5 }, { rifle_drills: 4 }, { rifle_drills: -1 }, { mos_qual_points: 101 }, { associate_degrees: -1 }, { bonus_di_school: 2 }]) assert.throws(() => readinessSchema.parse(bad), JSON.stringify(bad));
  assert.equal(Object.hasOwn(readinessSchema.shape, 'rifle_score'), false, 'the 0 to 350 score is no longer asked for');
});

let app: TestApp;
let marine: { token: string; id: string };
let leader: { token: string; id: string };
let outsider: { token: string; id: string };

before(async () => {
  app = await startApp();
  const op = await app.setupOperator();
  marine = await app.register('lcpljepes', { rank_id: 'LCpl' });
  leader = await app.register('sgtjepes', { rank_id: 'Sgt' });
  outsider = await app.register('elsewhere');
  await enroll(app, op.token, 'G8', marine.id);
  await enroll(app, op.token, 'G8', leader.id, 'snco');
});
after(() => app?.close());

test('the Marine saves the figures; a leader who sees their readiness reads them, audited; no one else does', async () => {
  const { rank_grade: _rank, ...figures } = LCPL;
  void _rank;
  const saved = await app.call('PUT', '/api/me/readiness', { token: marine.token, body: { ...figures, mcmap_instructor: 0, bonus_security_forces: 0 } });
  assert.equal(saved.status, 200);
  for (const [key, value] of Object.entries(figures)) assert.equal(saved.body[key], value, key);
  assert.equal(saved.body.rank_grade, 'E-3');
  // The same estimate on the server's figures as on the page.
  assert.deepEqual(estimateJepes(saved.body, { on: TODAY }).total, exact(657));
  assert.equal(saved.body.rifle_qual, 'Marksman', 'the class follows from 30 destroys and 2 drill types');
  assert.equal((await app.call('PUT', '/api/me/readiness', { token: marine.token, body: { rifle_destroys: 51 } })).status, 400);
  assert.equal((await app.call('PUT', '/api/me/readiness', { token: marine.token, body: { rifle_drills: 4 } })).status, 400);
  assert.equal((await app.call('PUT', '/api/me/readiness', { token: marine.token, body: { bonus_di_school: 'yes' } })).status, 400);

  const before = (app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'view_readiness' AND actor_id = ? AND subject_id = ?`).get(leader.id, marine.id) as { n: number }).n;
  const read = await app.call('GET', `/api/me/readiness/${marine.id}`, { token: leader.token });
  assert.equal(read.status, 200);
  assert.deepEqual([read.body.rifle_destroys, read.body.rifle_drills, read.body.rifle_qual], [30, 2, 'Marksman']);
  assert.equal(read.body.mos_qual_points, 30);
  const after = (app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'view_readiness' AND actor_id = ? AND subject_id = ?`).get(leader.id, marine.id) as { n: number }).n;
  assert.equal(after, before + 1, 'a leader’s read is audited');
  assert.equal((await app.call('GET', `/api/me/readiness/${marine.id}`, { token: outsider.token })).status, 403);
  assert.equal((await app.call('GET', `/api/me/readiness/${leader.id}`, { token: marine.token })).status, 403);
});
