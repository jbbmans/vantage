import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, mockGenAi, today, type TestApp } from './helpers.ts';
import { composeDigest } from '../../server/services/digest.ts';
import { hasOutcome } from '../../shared/writer/facts.ts';
import { recordHealth, todayActions } from '../../shared/health.ts';
import { areaBalance } from '../../shared/narrative.ts';

/**
 * "N/A", "TBD" and a lone dash hold the Result field's place and are no outcome (hasOutcome). Every figure that says
 * how many entries state an outcome is read here over the same entries, so no two of them can give different answers.
 */

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let mock: Awaited<ReturnType<typeof mockGenAi>>;
const D = today();
const window = `from=${D}&to=${D}`;
const HELD = ['N/A', 'n/a', 'tbd', 'Pending.', '\u2014', '...', 'None!!', 'UNKNOWN', '\u672a\u5b9a'];
// Words that begin as a placeholder does, or hold none of the letters most outcomes do.
const SAID = ['cleared the backlog', 'None denied', 'N/A until May, then paid', 'all 40 paid', '0', '100%'];
const ALL = [...HELD, ...SAID];
const TENTHS = Math.round((SAID.length / (ALL.length + 1)) * 1000) / 10;
const MISSING = HELD.length + 1;

const get = async (path: string) => {
  const res = await app.call('GET', path, { token: op.token });
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body;
};

before(async () => {
  mock = await mockGenAi((body) => ({ json: { model: body.model, choices: [{ message: { content: '{"brief":"x"}' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } }));
  app = await startApp({ VANTAGE_AI_ENABLED: 'true', VANTAGE_GENAI_API_KEY: 'test-key-123', VANTAGE_GENAI_BASE_URL: mock.url, VANTAGE_GENAI_MODELS: 'model-fast' });
  op = await app.setupOperator();
  for (const [i, result] of [...ALL, undefined].entries()) {
    const res = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: `Reconciled file ${i + 1}`, date: D, result, visibility: 'unit', unit_id: op.unitId, category: 'Leadership', eval_area: 'Leadership' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
});
after(async () => { await app.close(); mock.close(); });

test('the rule: what holds the field\u2019s place, and what says something', () => {
  for (const r of [...HELD, '', '   ', null, undefined]) assert.equal(hasOutcome(r), false, String(r));
  for (const r of SAID) assert.equal(hasOutcome(r), true, r);
});

const READERS: Array<[name: string, read: () => Promise<unknown>, expected: unknown]> = [
  ['the unit dashboard', async () => (await get(`/api/org/units/${op.unitId}/dashboard?${window}`)).totals.completeness, Math.round(TENTHS)],
  ['the analysis', async () => {
    const a = await get(`/api/reports/analysis?${window}`);
    const field = a.coverage.fields.find((f: { key: string }) => f.key === 'outcome');
    return [field.count, a.monthly.reduce((n: number, m: { withOutcome: number }) => n + m.withOutcome, 0), a.byArea.find((x: { name: string }) => x.name === 'Leadership').outcomeRate, a.quality.find((h: { key: string }) => h.key === 'outcomes').count];
  }, [SAID.length, SAID.length, TENTHS, MISSING]],
  ['the period comparison', async () => (await get(`/api/reports/delta?${window}`)).headline.withOutcome.current, SAID.length],
  ['the Activity report', async () => (await get(`/api/report-center/run?type=activity&subject=self&${window}`)).summary.find((s: { label: string }) => s.label === 'With an outcome').value, TENTHS],
  ['the line above the Activities list', async () => (await get('/api/record/lists/activities?limit=1')).summary.with_outcome, SAID.length],
  ['Missing an outcome, on the Activities list', async () => {
    const page = await get('/api/record/lists/activities?quality=needs-detail');
    return [page.rows.length, page.summary.count, page.summary.with_outcome, page.rows.filter((r: { result: string | null }) => hasOutcome(r.result)).length];
  }, [MISSING, MISSING, 0, 0]],
  ['the weekly digest', async () => {
    const user = app.ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(op.id) as Parameters<typeof composeDigest>[1];
    return composeDigest(app.ctx, user).text.includes(`${MISSING} recent entries are missing an outcome`);
  }, true],
  ['the assistant\u2019s unit totals', async () => {
    const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'command_brief', input: { unit_id: op.unitId, from: D, to: D } } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return Number(/with_result\\*":\s*(\d+)/.exec(JSON.stringify(mock.calls.at(-1)!.body.messages))?.[1]);
  }, SAID.length],
  ['the checks of the record, and the readiness page\u2019s areas', async () => {
    const activities = [...ALL, null].map((result, i) => ({ title: `Reconciled file ${i + 1}`, date: D, result, eval_area: 'Leadership' }));
    return [
      recordHealth({ activities }).find((h) => h.key === 'outcomes')?.count, todayActions({ activities }).find((a) => a.key === 'recent-outcomes')?.count,
      areaBalance(activities, ['Leadership'])[0].withOutcome,
    ];
  }, [MISSING, MISSING, SAID.length]],
];

for (const [name, read, expected] of READERS) {
  test(`a placeholder is no outcome in ${name}`, async () => { assert.deepEqual(await read(), expected); });
}

test('a planned entry whose result is a placeholder is listed as missing one, and takes nothing off the count', async () => {
  const res = await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Reconcile the last file', date: D, result: 'TBD', status: 'planned', visibility: 'private' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal((await get('/api/record/lists/activities?limit=1')).summary.with_outcome, SAID.length);
  assert.equal((await get('/api/record/lists/activities?quality=needs-detail')).summary.count, MISSING + 1);
});
