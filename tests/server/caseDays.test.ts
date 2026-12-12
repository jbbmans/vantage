import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, type TestApp } from './helpers.ts';
import { caseDay } from '../../server/services/reportCenter.ts';
import { rateOf, type AnalyticsResponse, type DrillResponse } from '../../shared/unitAnalytics.ts';
import type { ReportDocument } from '../../shared/reportCatalog.ts';

/**
 * A case is opened, resolved and closed on the day it was where the reader is. Its times are stored as UTC instants,
 * and the UTC date is already tomorrow every evening in the United States (from 2 pm in Hawaii), so the financial
 * report, the custom report and the casework figures cut a period at instants on the reader's calendar, never at the
 * first ten characters of the stored time. Every case here is invented.
 */

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let unit: string;

// The instance is on Eastern time, which is UTC-4 on every day used here (daylight time ends on 1 November 2026).
const CASES = [
  { ref: 'EVE-SEP-30', opened: '2026-10-01T01:30:00.000Z', resolved: null, amount: null, note: 'opened at 9:30 pm on 30 September' },
  { ref: 'OCT-01', opened: '2026-10-01T04:30:00.000Z', resolved: null, amount: null, note: 'opened at 12:30 am on 1 October' },
  { ref: 'EVE-AUG-31', opened: '2026-09-01T02:00:00.000Z', resolved: null, amount: null, note: 'opened at 10 pm on 31 August' },
  { ref: 'DONE-AUG-31', opened: '2026-08-20T15:00:00.000Z', resolved: '2026-09-01T03:00:00.000Z', amount: 40, note: 'resolved at 11 pm on 31 August' },
  { ref: 'DONE-SEP-30', opened: '2026-09-10T15:00:00.000Z', resolved: '2026-10-01T02:00:00.000Z', amount: 75, note: 'resolved at 10 pm on 30 September' },
  { ref: 'SEP-15', opened: '2026-09-15T16:00:00.000Z', resolved: null, amount: null, note: 'opened at noon on 15 September' },
] as const;
const SEPTEMBER = 'from=2026-09-01&to=2026-09-30';
const OCTOBER = 'from=2026-10-01&to=2026-10-31';

const get = (path: string) => app.call('GET', path, { token: op.token });
const analytics = async (window: string) => {
  const res = await get(`/api/org/units/${unit}/analytics/work?${window}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as AnalyticsResponse;
};
const visualOf = (r: AnalyticsResponse, id: string) => { const v = r.visuals.find((x) => x.id === id); assert.ok(v, `visual ${id}`); return v!; };
/** The cases a figure counts, by reference. A bar with nothing in it has no list to open. */
const counted = async (window: string, ask: Record<string, string>) => {
  const res = await get(`/api/org/units/${unit}/analytics/work/drill?${window}&${new URLSearchParams(ask)}`);
  if (res.status === 404) return [];
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const refs = new Map(CASES.map((c) => [`Case ${c.ref}`, c.ref]));
  return (res.body as DrillResponse).records.map((r) => refs.get(r.title) ?? r.title).sort();
};
const financial = async (window: string) => {
  const res = await get(`/api/report-center/run?type=financial&subject=unit&unit_id=${unit}&period=last90&${window}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const doc = res.body as ReportDocument;
  const figure = (label: string) => doc.summary.find((f) => f.label === label)?.value;
  return { opened: figure('Opened in the period'), resolved: figure('Resolved in the period'), rate: figure('Resolution rate') };
};
const listed = async (window: string) => {
  const res = await get(`/api/report-center/run?type=custom&dataset=work&subject=unit&unit_id=${unit}&columns=reference,opened,resolved_on&${window}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = (res.body as ReportDocument).sections.flatMap((s) => s.tables).find((t) => t.id === 'rows')!.rows;
  return Object.fromEntries(rows.map((r) => [String(r.reference), [r.opened, r.resolved_on ?? null]]).sort(([a], [b]) => String(a).localeCompare(String(b))));
};

before(async () => {
  app = await startApp({ VANTAGE_TIMEZONE: 'America/New_York' });
  op = await app.setupOperator();
  unit = op.unitId;
  const set = app.ctx.db.prepare('UPDATE work_items SET created_at = ?, updated_at = ?, resolved_at = ?, stage = ?, state = ?, amount = ? WHERE id = ?');
  for (const c of CASES) {
    const made = await app.call('POST', '/api/work/items', { token: op.token, body: { title: `Case ${c.ref}`, reference: c.ref, unit_id: unit, visibility: 'unit' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    set.run(c.opened, c.resolved ?? c.opened, c.resolved, c.resolved ? 'resolved' : 'not_started', c.resolved ? 'resolved' : 'open', c.amount, made.body.id);
  }
});
after(async () => { await app.close(); });

test('the day of an instant is read on the calendar asked for, and is the same however often it is asked', () => {
  const at = '2026-10-01T04:30:00.000Z';
  assert.equal(caseDay('America/New_York', at), '2026-10-01');
  assert.equal(caseDay('Pacific/Honolulu', at), '2026-09-30');
  assert.equal(caseDay('Asia/Tokyo', at), '2026-10-01');
  // Midnight Eastern is 04:00 UTC while daylight time holds.
  assert.equal(caseDay('America/New_York', '2026-10-01T03:59:59.999Z'), '2026-09-30');
  assert.equal(caseDay('America/New_York', '2026-10-01T04:00:00.000Z'), '2026-10-01');
  // Asked again, after the same instant was asked about on another calendar.
  assert.equal(caseDay('America/New_York', at), '2026-10-01');
  assert.equal(caseDay('Pacific/Honolulu', at), '2026-09-30');
  // The clocks go back on 1 November 2026: that day is 25 hours long and still one day.
  assert.equal(caseDay('America/New_York', '2026-11-02T04:59:59.999Z'), '2026-11-01');
  assert.equal(caseDay('America/New_York', '2026-11-02T05:00:00.000Z'), '2026-11-02');
  assert.equal(caseDay('America/New_York', null), null);
});

test('the casework figures count a case in the month it was opened, closed and resolved where the reader is', async () => {
  const september = await analytics(SEPTEMBER);
  // Opened that evening is opened in September; opened after midnight is October's; opened the evening before is August's.
  assert.deepEqual(await counted(SEPTEMBER, { visual: 'work_flow', key: '2026-09', series: 'opened' }), ['DONE-SEP-30', 'EVE-SEP-30', 'SEP-15']);
  assert.deepEqual(await counted(SEPTEMBER, { visual: 'work_flow', key: '2026-09', series: 'closed' }), ['DONE-SEP-30']);
  // Open on some day of September: not the case opened on 1 October, and not the one resolved on 31 August.
  assert.deepEqual(await counted(SEPTEMBER, { visual: 'work_rate', key: 'resolved' }), ['DONE-SEP-30']);
  assert.deepEqual(await counted(SEPTEMBER, { visual: 'work_rate', key: 'not_resolved' }), ['EVE-AUG-31', 'EVE-SEP-30', 'SEP-15']);
  assert.deepEqual(rateOf(visualOf(september, 'work_rate')), { done: 1, of: 4, percent: 25 });
  assert.equal(visualOf(september, 'work_dollars').value, 75, 'the amount resolved in September');

  // October: the one case opened in it, nothing resolved in it, and the case resolved on 30 September is not in it.
  const october = await analytics(OCTOBER);
  assert.deepEqual(await counted(OCTOBER, { visual: 'work_flow', key: '2026-10', series: 'opened' }), ['OCT-01']);
  assert.deepEqual(await counted(OCTOBER, { visual: 'work_flow', key: '2026-10', series: 'closed' }), []);
  assert.deepEqual(await counted(OCTOBER, { visual: 'work_rate', key: 'not_resolved' }), ['EVE-AUG-31', 'EVE-SEP-30', 'OCT-01', 'SEP-15']);
  assert.deepEqual(rateOf(visualOf(october, 'work_rate')), { done: 0, of: 4, percent: 0 });
  assert.equal(visualOf(october, 'work_dollars').value, 0);
});

test('the financial report prints the same counts, and the custom report lists each case under the day it was', async () => {
  assert.deepEqual(await financial(SEPTEMBER), { opened: 3, resolved: 1, rate: 25 });
  assert.deepEqual(await financial(OCTOBER), { opened: 1, resolved: 0, rate: 0 });
  assert.deepEqual(await listed(SEPTEMBER), {
    'DONE-SEP-30': ['2026-09-10', '2026-09-30'],
    'EVE-AUG-31': ['2026-08-31', null],
    'EVE-SEP-30': ['2026-09-30', null],
    'SEP-15': ['2026-09-15', null],
  });
  assert.deepEqual(Object.keys(await listed(OCTOBER)), ['EVE-AUG-31', 'EVE-SEP-30', 'OCT-01', 'SEP-15']);
  assert.deepEqual((await listed(OCTOBER))['OCT-01'], ['2026-10-01', null]);
});

test('a reader who keeps another calendar reads the same cases by their own days', async () => {
  // In Honolulu (UTC-10) the case opened at 12:30 am Eastern on 1 October was opened at 6:30 pm on 30 September.
  const zone = (timezone: string | null) => app.call('PUT', '/api/me/profile', { token: op.token, body: { timezone } });
  assert.equal((await zone('Pacific/Honolulu')).status, 200);
  try {
    assert.deepEqual(await counted(SEPTEMBER, { visual: 'work_flow', key: '2026-09', series: 'opened' }), ['DONE-SEP-30', 'EVE-SEP-30', 'OCT-01', 'SEP-15']);
    assert.deepEqual(await counted(OCTOBER, { visual: 'work_flow', key: '2026-10', series: 'opened' }), []);
    // What the screen counts is what the financial report prints for the same reader.
    assert.deepEqual(await financial(SEPTEMBER), { opened: 4, resolved: 1, rate: 20 });
    assert.deepEqual(rateOf(visualOf(await analytics(SEPTEMBER), 'work_rate')), { done: 1, of: 5, percent: 20 });
  } finally { assert.equal((await zone(null)).status, 200); }
  assert.deepEqual(await financial(SEPTEMBER), { opened: 3, resolved: 1, rate: 25 });
});
