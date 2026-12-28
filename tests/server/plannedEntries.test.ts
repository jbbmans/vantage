import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, mockGenAi, today, type TestApp } from './helpers.ts';
import { composeDigest } from '../../server/services/digest.ts';
import { comparePeriods } from '../../shared/delta.ts';
import { rangeOfDays } from '../../shared/dateRange.ts';

/**
 * A planned entry counts once it is done, as Statistics and the analysis PDF say. Two entries shared on the same day,
 * one completed and one planned, read by everything that adds finished work up or writes it up: each gives the
 * completed one alone until the other's Status is changed, and then both.
 */

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let mock: Awaited<ReturnType<typeof mockGenAi>>;
let goalId = '';
let planned: { id: string; version: number };
const D = today();
const window = `from=${D}&to=${D}`;
const PLANNED = 'Reconcile 90 ULOs';

const get = async (path: string) => {
  const res = await app.call('GET', path, { token: op.token });
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
};
const post = async (path: string, body: Record<string, unknown>) => {
  const res = await app.call('POST', path, { token: op.token, body });
  assert.ok(res.status === 200 || res.status === 201, `${path}: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
};

before(async () => {
  mock = await mockGenAi((body) => ({ json: { model: body.model, choices: [{ message: { content: '{"brief":"x"}' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } }));
  app = await startApp({ VANTAGE_AI_ENABLED: 'true', VANTAGE_GENAI_API_KEY: 'test-key-123', VANTAGE_GENAI_BASE_URL: mock.url, VANTAGE_GENAI_MODELS: 'model-fast' });
  op = await app.setupOperator();
  const entry = { date: D, unit_label: 'ULOs', dollar_type: 'obligated', visibility: 'unit', unit_id: op.unitId, category: 'Fiscal & Financial', eval_area: 'MOS / Mission Accomplishment' };
  await post('/api/records/activities', { ...entry, title: 'Reconciled 10 ULOs', quantity: 10, dollar_amount: 100, result: 'cleared the backlog' });
  planned = await post('/api/records/activities', { ...entry, title: PLANNED, quantity: 90, dollar_amount: 900, result: 'clear the rest', status: 'planned' });
  goalId = (await post('/api/records/goals', { title: 'Reconcile 100 ULOs', status: 'active', visibility: 'private', period_start: D, period_end: D, metric_id: 'quantity:ulo', direction: 'increase', baseline_value: 0, target_value: 100, aggregation: 'sum', unit_label: 'ULOs' })).id;
});
after(async () => { await app.close(); mock.close(); });

/** What each reader makes of the two entries, as [entries, ULOs, dollars] where it gives them. */
const READERS: Array<[name: string, read: () => Promise<unknown>, completedOnly: unknown, both: unknown]> = [
  ['a goal', async () => {
    const goals = await get('/api/records/goals');
    const g = (goals.items || goals).find((x: { id: string }) => x.id === goalId);
    return [g.progress.current, g.progress.outcomes];
  }, [10, 1], [100, 2]],
  ['the metrics of the period', async () => {
    const m = await get(`/api/metrics?${window}`);
    const of = (id: string) => [...m.headline, ...m.tracked].find((t: { metricId: string }) => t.metricId === id)?.value;
    return [of('quantity:ulo'), of('money:obligated')];
  }, [10, 100], [100, 1000]],
  ['the unit metrics', async () => {
    const m = await get(`/api/metrics?unit_id=${op.unitId}&${window}`);
    return [...m.headline, ...m.tracked].find((t: { metricId: string }) => t.metricId === 'quantity:ulo')?.value;
  }, 10, 100],
  ['the records behind a figure', async () => (await get(`/api/metrics/contributors?metric_id=quantity:ulo&${window}`)).records.length, 1, 2],
  ['the unit dashboard', async () => {
    const d = await get(`/api/org/units/${op.unitId}/dashboard?${window}`);
    return [d.totals.entries, d.totals.dollars];
  }, [1, 100], [2, 1000]],
  ['the unit overview', async () => {
    const o = await get(`/api/org/units/${op.unitId}/overview?${window}`);
    return [o.totals.entries, o.totals.dollars];
  }, [1, 100], [2, 1000]],
  ['the evaluation input', async () => {
    const r = await get(`/api/reports?${window}`);
    // The list the page's own writer reads, then what the server wrote: the narrative and the package of bullets.
    const says90 = (part: unknown) => /\b90\b/.test(JSON.stringify(part));
    return [r.counts.activities, r.metrics.totalQuantity, r.metrics.totalDollars, says90(r.activities), says90(r.narrative), says90(r.pkg)];
  }, [1, 10, 100, false, false, false], [2, 100, 1000, true, true, true]],
  ['the period comparison', async () => {
    const d = await get(`/api/reports/delta?${window}`);
    return [d.headline.activities.current, d.headline.quantity.current, d.headline.dollars.current];
  }, [1, 10, 100], [2, 100, 1000]],
  ['the analysis', async () => {
    const a = await get(`/api/reports/analysis?${window}`);
    return [a.counts.current, a.kpis.find((k: { key: string }) => k.key === 'value').value];
  }, [1, 100], [2, 1000]],
  ['the Activity report', async () => {
    const r = await get(`/api/report-center/run?type=activity&subject=self&${window}`);
    return [r.summary[0].value, r.summary[1].value, JSON.stringify(r.sections).includes(PLANNED)];
  }, [1, 100, false], [2, 1000, true]],
  ['the unit report', async () => {
    const r = await get(`/api/report-center/run?type=unit&subject=unit&unit_id=${op.unitId}&${window}`);
    return r.summary.find((s: { label: string }) => s.label === 'Entries shared').value;
  }, 1, 2],
  ['the custom report’s totals', async () => {
    const r = await get(`/api/report-center/run?type=custom&dataset=activities&subject=self&columns=title,status,quantity,dollar_amount&${window}`);
    return r.summary.slice(1).map((s: { value: number }) => s.value).sort((a: number, b: number) => a - b);
  }, [10, 100], [100, 1000]],
  ['the weekly digest', async () => {
    const user = app.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(op.id) as Parameters<typeof composeDigest>[1];
    const d = composeDigest(app.ctx, user);
    return [d.stats.activities, d.text.includes(PLANNED)];
  }, [1, false], [2, true]],
  ['the assistant’s entries', async () => {
    await post('/api/ai/assist', { workflow: 'report_narrative', input: { from: D, to: D } });
    return JSON.stringify(mock.calls.at(-1)!.body.messages).includes(PLANNED);
  }, false, true],
  ['the assistant’s unit totals', async () => {
    await post('/api/ai/assist', { workflow: 'command_brief', input: { unit_id: op.unitId, from: D, to: D } });
    const sent = JSON.stringify(mock.calls.at(-1)!.body.messages);
    return Number(/action_amount\\*":\s*(\d+)/.exec(sent)?.[1]);
  }, 10, 100],
  ['the line above the Activities list', async () => {
    const s = (await get('/api/record/lists/activities?limit=1')).summary;
    return [s.summable_dollars, s.with_outcome];
  }, [100, 1], [1000, 2]],
];

for (const [name, read, completedOnly] of READERS) {
  test(`a planned entry is left out of ${name}`, async () => { assert.deepEqual(await read(), completedOnly); });
}

test('a planned entry stays on the lists, and what leaves it out says so', async () => {
  const page = await get('/api/record/lists/activities');
  assert.ok(page.rows.some((r: { title: string }) => r.title === PLANNED), 'the Activities list shows it');
  assert.equal(page.summary.count, 2, 'and counts it among the entries it lists');
  assert.equal(page.summary.planned, 1);
  const notes = async (query: string) => (await get(`/api/report-center/run?${query}&${window}`)).notes as string[];
  assert.ok((await notes('type=activity&subject=self')).includes('1 planned entry left out of every figure.'));
  assert.ok((await notes(`type=unit&subject=unit&unit_id=${op.unitId}`)).includes('1 planned entry left out of every figure.'));
  const custom = await get(`/api/report-center/run?type=custom&dataset=activities&subject=self&columns=title,status&${window}`);
  assert.equal(custom.summary[0].value, 2, 'a custom report lists every record it is asked for');
  assert.ok(custom.notes.includes('Planned entries are listed, and left out of the totals until they are done.'));
});

test('comparePeriods leaves a planned entry out of either period, whoever calls it', () => {
  const range = rangeOfDays('2026-08-01', '2026-08-31');
  const cmp = comparePeriods([
    { date: '2026-08-03', dollar_amount: 100, dollar_type: 'obligated' }, { date: '2026-08-04', dollar_amount: 900, dollar_type: 'obligated', status: 'planned' },
    { date: '2026-07-03', dollar_amount: 40, dollar_type: 'obligated', status: 'completed' }, { date: '2026-07-04', dollar_amount: 60, dollar_type: 'obligated', status: 'planned' },
  ], range);
  assert.deepEqual([cmp.counts.current, cmp.counts.prior, cmp.headline.dollars.current, cmp.headline.dollars.prior], [1, 1, 100, 40]);
});

test('it counts everywhere once its Status is Completed', async () => {
  const res = await app.call('PUT', `/api/records/activities/${planned.id}`, { token: op.token, body: { status: 'completed', version: planned.version } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  for (const [name, read, , both] of READERS) assert.deepEqual(await read(), both, name);
  assert.equal((await get('/api/record/lists/activities')).summary.planned, undefined);
});
