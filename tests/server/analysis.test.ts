import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { startApp, type TestApp } from './helpers.ts';
import { buildAnalysis } from '../../shared/analytics.ts';
import { JEPES_CORE } from '../../shared/constants.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
before(async () => { app = await startApp(); op = await app.setupOperator(); });
after(async () => { await app.close(); });

test('the analysis compares the period with the prior one and breaks the record down every way an evaluator reads it', async () => {
  const post = (body: Record<string, unknown>) => app.call('POST', '/api/records/activities', { token: op.token, body });
  // Current window: 1 Jul to 30 Sep 2026. Prior window: April to June.
  for (const a of [
    { title: 'Reconciled 30 ULOs in DAI', date: '2026-07-06', quantity: 30, unit_label: 'ULOs', dollar_amount: 1118.38, dollar_type: 'reconciled', result: 'cleared the backlog', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', system: 'DAI', organization: 'G-8', evidence_links: [{ url: 'https://example.mil/1' }] },
    { title: 'Processed 12 MIPRs', date: '2026-08-11', quantity: 12, unit_label: 'MIPRs', dollar_amount: 240000, dollar_type: 'obligated', result: 'zero returns', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment', system: 'DAI' },
    { title: 'Reviewed the FY close package', date: '2026-09-01', dollar_amount: 5000000, dollar_type: 'reviewed', category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Led PT for 22 Marines', date: '2026-09-02', quantity: 22, unit_label: 'Marines', category: 'Leadership', eval_area: 'Leadership' },
    { title: 'Planned brief', date: '2026-09-20', status: 'planned', category: 'Communications' },
    { title: 'Prior period MIPRs', date: '2026-05-03', quantity: 4, unit_label: 'MIPRs', dollar_amount: 50000, dollar_type: 'obligated', result: 'done', eval_area: 'MOS / Mission Accomplishment' },
  ]) assert.equal((await post(a)).status, 201);
  await app.call('POST', '/api/records/trainings', { token: op.token, body: { title: 'Fiscal law', date: '2026-08-01', hours: 4, type: 'course' } });
  await app.call('POST', '/api/records/awards', { token: op.token, body: { name: 'Certificate of Commendation', status: 'presented', date: '2026-08-15' } });
  await app.call('POST', '/api/records/goals', { token: op.token, body: { title: 'Reconcile 100 ULOs', metric: 'activity_quantity', target_value: 100, unit_label: 'ULOs', period_start: '2026-07-01', period_end: '2026-09-30', status: 'active' } });

  const res = await app.call('GET', '/api/reports/analysis?from=2026-07-01&to=2026-09-30', { token: op.token });
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  const a = res.body;
  assert.equal(a.counts.current, 4, 'planned entries are excluded');
  assert.equal(a.counts.prior, 1);
  const kpi = (k: string) => a.kpis.find((x: { key: string }) => x.key === k);
  assert.equal(kpi('entries').movement.diff, 3);
  assert.equal(Math.round(kpi('value').value), 241118);
  assert.equal(kpi('reviewed').value, 5000000);
  assert.equal(kpi('training').value, 4);
  assert.equal(kpi('awards').value, 1);
  assert.equal(a.monthly.length, 3);
  assert.deepEqual(a.monthly.map((m: { entries: number }) => m.entries), [1, 1, 2]);
  // All time starts at the first month with an entry, not in January 1970, and ends at the period's end.
  const all = (await app.call('GET', '/api/reports/analysis?period=all', { token: op.token })).body;
  assert.equal(all.monthly[0].month, '2026-05', 'the first month with an entry');
  assert.ok(all.monthly.some((m: { month: string; entries: number }) => m.month === '2026-09' && m.entries === 2));
  assert.equal(all.monthly.reduce((n: number, m: { entries: number }) => n + m.entries, 0), all.counts.current, 'every entry is in a month');
  assert.equal(a.byArea.find((x: { name: string }) => x.name === 'Leadership').entries, 1);
  assert.ok(a.coverage.emptyAreas.includes('Individual Character'));
  const obligated = a.byValueType.find((t: { key: string }) => t.key === 'obligated');
  assert.equal(obligated.amount, 240000);
  assert.equal(obligated.movement.prior, 50000);
  assert.equal(a.byValueType.find((t: { key: string }) => t.key === 'reviewed').summable, false);
  assert.equal(a.bySystem[0].name, 'DAI');
  assert.equal(a.concentration.topByValue[0].title, 'Processed 12 MIPRs');
  assert.ok(a.concentration.top3ValueShare === 100);
  assert.equal(a.coverage.fields.find((f: { key: string }) => f.key === 'evidence').count, 1);
  assert.equal(a.consistency.activeDays, 4);
  assert.equal(a.goals.items[0].current, 30);
  assert.equal(a.career.hoursByType[0].type, 'course');
  // What the work produced leads the summary; the count of entries is said after it (tests/server/invariants.test.ts).
  assert.ok(a.summary.length >= 3 && a.summary.some((s: string) => s.includes('4 entries')));
  // The page and the PDF lead with the same takeaways; the summary is each read as one line (ADR-0070).
  assert.deepEqual(a.summary, a.takeaways.map((t: { lead: string; text: string }) => `${t.lead} ${t.text}`));
  assert.equal(a.appendix.length, 4);
  assert.ok(a.appendix.every((e: { strength: number }) => e.strength >= 1 && e.strength <= 5));

  const pdf = await app.call('GET', '/api/reports/analysis.pdf?from=2026-07-01&to=2026-09-30', { token: op.token, binary: true });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.buffer!.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.buffer!.length > 8000, `pdf is only ${pdf.buffer!.length} bytes`);
  if (process.env.VANTAGE_SAVE_PDF) writeFileSync(process.env.VANTAGE_SAVE_PDF, pdf.buffer!);
  const audit = app.ctx.db.prepare("SELECT detail FROM audit_log WHERE action = 'export_pdf' AND actor_id = ? ORDER BY seq DESC LIMIT 1").get(op.id) as { detail: string };
  assert.match(audit.detail, /^analysis;/);
});

test('a goal to bring a number down reads 0% in the analysis until something is logged toward it, and moves with what is', async () => {
  const made = await app.call('POST', '/api/records/goals', { token: op.token, body: { title: 'Aged backlog under fifty', metric_id: 'quantity:aged item', direction: 'decrease', baseline_value: 100, target_value: 50, aggregation: 'latest', unit_label: 'aged items', period_start: '2026-07-01', period_end: '2026-09-30', status: 'active' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const item = async () => {
    const res = await app.call('GET', '/api/reports/analysis?from=2026-07-01&to=2026-09-30', { token: op.token });
    assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
    const g = res.body.goals.items.find((x: { title: string }) => x.title === 'Aged backlog under fifty');
    return { current: g.current, target: g.target, pct: g.pct };
  };
  assert.deepEqual(await item(), { current: 100, target: 50, pct: 0 }, 'where it starts is not progress');
  assert.equal((await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Counted the aged backlog', date: '2026-08-20', quantity: 60, unit_label: 'aged items' } })).status, 201);
  assert.deepEqual(await item(), { current: 60, target: 50, pct: 80 }, 'the share of the way down, as the goal card gives it');
});

test('the weekly rate of a period still running is over the days gone, and is the one rate the analysis gives', () => {
  // Ten entries in the first fifteen days of a quarter of 92, against a quarter of 92 before it with 23.
  const entry = (date: string, i: number) => ({ id: `${date}-${i}`, date, title: 'Reconciled ULOs', dollar_amount: 70, dollar_type: 'obligated' });
  const activities = [
    ...Array.from({ length: 10 }, (_, i) => entry(`2026-10-${String(i + 5).padStart(2, '0')}`, i)),
    ...Array.from({ length: 23 }, (_, i) => entry(`2026-07-${String(i + 1).padStart(2, '0')}`, i)),
  ];
  const on = (today: string) => buildAnalysis({
    activities, today, areas: JEPES_CORE, track: 'jepes',
    period: { from: '2026-10-01', to: '2026-12-31', label: 'This quarter' }, prior: { from: '2026-07-01', to: '2026-09-30', label: 'Last quarter' },
  });
  const rate = (n: number, days: number) => Math.round((n / (days / 7)) * 100) / 100;

  const running = on('2026-10-15');
  assert.equal(running.runRate.entriesPerWeek, rate(10, 15), 'about 4.67 a week, not 0.76');
  assert.equal(running.runRate.valuePerWeek, rate(700, 15));
  assert.equal(running.runRate.weeks, 2.14, 'the weeks shown are the weeks divided by');
  assert.equal(running.runRate.priorEntriesPerWeek, rate(23, 92), 'the period before ran its whole length');
  assert.equal(running.runRate.projectedEntries, 67);
  assert.equal(running.consistency.meanPerWeek, running.runRate.entriesPerWeek, 'the cadence gives the same mean');
  assert.ok(running.takeaways.some((t) => t.text.includes('about 4.67 a week')), JSON.stringify(running.takeaways));

  // A period begun a day or two ago is measured over one week, so a busy first day is not read as a week of them.
  assert.deepEqual([on('2026-10-02').runRate.weeks, on('2026-10-02').runRate.entriesPerWeek], [1, 10]);
  assert.equal(on('2026-09-20').runRate.weeks, 1, 'nor is one that has not begun');
  // Once it is over, it is measured over its whole length.
  for (const today of ['2026-12-31', '2027-02-01']) {
    const over = on(today);
    assert.deepEqual([over.runRate.weeks, over.runRate.entriesPerWeek, over.consistency.meanPerWeek], [13.14, rate(10, 92), rate(10, 92)], today);
  }
});
