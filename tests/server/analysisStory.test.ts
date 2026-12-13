import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { headlinesOf, monthName, moved, takeawaysOf } from '../../shared/analysisStory.ts';
import { movement } from '../../shared/delta.ts';
import type { renderAnalysisPdf } from '../../server/services/analyticsPdf.ts';

/**
 * What an analysis says in words (ADR-0070): the takeaways the Report analysis page and its PDF lead with, and the
 * headline over each section of the PDF. Every word is drawn from a figure the analysis holds. The input is the frozen
 * analysis the PDF digests use (tests/fixtures/pdf/analysis.json), an invented record.
 */

type AnalysisPdf = Parameters<typeof renderAnalysisPdf>[0];
const { report: r } = JSON.parse(readFileSync(new URL('../fixtures/pdf/analysis.json', import.meta.url), 'utf8')) as AnalysisPdf;

test('the takeaways say, most telling first, what the figures hold and nothing they do not', () => {
  // What the work produced leads; the count of entries comes after it, since a count of entries measures typing
  // (tests/server/invariants.test.ts).
  assert.deepEqual(takeawaysOf(r, r.metricsConfig), [
    { lead: '$241.1K in headline dollars.', text: 'Up 382% on $50.0K in the prior period; a further $5.00M is tracked separately.' },
    { lead: '64 actions counted.', text: 'Up 1,500% on 4 in the prior period.' },
    { lead: '50% state an outcome.', text: '2 of 4 entries say what the work achieved; the average entry scores 3.75 of 5 for strength; 2 missing an outcome; 1 stale goals.' },
    { lead: 'MOS / Mission Accomplishment leads.', text: '75% of entries; none yet under Individual Character.' },
    { lead: '4 entries logged.', text: 'Up 300% on 1 in the prior period; about 0.3 a week.' },
    { lead: 'A gap of 36 days.', text: 'The longest run without an entry; 11 of 14 weeks had none.' },
    { lead: '4 training hours and 1 award.', text: '0 of 1 goal achieved; 1 still active.' },
  ]);
});

test('with no entries the takeaways say so, and say nothing about entries that are not there', () => {
  const zero = r.kpis.map((k) => ({ ...k, value: 0, prior: 0, movement: movement(0, 0) }));
  const none = { ...r, counts: { current: 0, prior: 3 }, kpis: zero, career: { ...r.career, trainingHours: 0, awards: [] }, goals: { ...r.goals, total: 0 } };
  assert.deepEqual(takeawaysOf(none, r.metricsConfig), [{ lead: 'Nothing logged in the period.', text: 'The prior period had 3 entries.' }]);
  assert.deepEqual(takeawaysOf({ ...none, counts: { current: 0, prior: 0 } }, r.metricsConfig), [{ lead: 'Nothing logged in the period.', text: 'Nor in the prior period.' }]);
  assert.equal(headlinesOf(none, r.metricsConfig).summary, 'Nothing logged in the period; the prior period had 3 entries');
  // Entries that carry neither a value nor a count are said as entries, since there is nothing else to say.
  assert.equal(headlinesOf({ ...none, counts: { current: 2, prior: 0 } }, r.metricsConfig).summary, '2 entries logged, none carrying a value or a count');
  // An analysis about another Marine gives no average of them: its takeaways leave the strength out.
  const other = takeawaysOf({ ...r, coverage: { ...r.coverage, avgStrength: null } }, r.metricsConfig);
  assert.ok(other.every((t) => !/strength/.test(`${t.lead} ${t.text}`)));
  // Another currency label and symbol carry through.
  assert.equal(takeawaysOf(r, { currency_label: 'Credits', currency_symbol: '€' })[0].lead, '€241.1K in headline credits.');
});

test('each section of the PDF is headed by the sentence its figures support', () => {
  assert.deepEqual(headlinesOf(r, r.metricsConfig), {
    summary: '$241.1K in headline dollars (up 382%) and 64 actions counted (up 1,500%)',
    activity: 'September 2026 was the busiest month, with 2 entries; 3 of 3 months have entries',
    composition: 'MOS / Mission Accomplishment holds 75% of entries; none yet under Individual Character',
    largest: 'The largest entry is 99.5% of headline dollars',
    completeness: '1 of 7 details are on every entry; 50% state an outcome',
    goals: '1 goal: 0 achieved, 1 active',
    career: '4 training hours, 1 award and 0 counselings in the period',
  });
});

test('a month is written past doubt, and a move in words', () => {
  // "Sep 26" in a sentence reads as a day; the month and year in full do not.
  assert.equal(monthName('2026-09'), 'September 2026');
  assert.equal(monthName('2026-09', 'short'), 'Sep 2026');
  assert.equal(monthName('2026-09', 'axis'), 'Sep ’26');
  assert.equal(monthName('not a month'), 'not a month');
  assert.equal(moved(movement(4, 1)), 'up 300%');
  assert.equal(moved(movement(1, 2)), 'down 50%');
  assert.equal(moved(movement(3, 3)), 'unchanged');
  assert.equal(moved(movement(2, 0)), 'up from none');
  assert.equal(moved(movement(0, 0)), 'unchanged');
});
