import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enroll, mockGenAi, type TestApp, type GenAiAnswer, today } from './helpers.ts';
import { resetAiState } from '../../server/services/ai.ts';
import { zonedDay } from '../../server/lib/clock.ts';
import { SECTIONS } from '../../shared/diagnosisTerms.ts';

let app: TestApp;
let op: { token: string; id: string; unitId: string };
let mock: Awaited<ReturnType<typeof mockGenAi>>;
let mode: 'ok' | 'locked' | 'garbage' | 'rate' | 'blocked' | 'no_schema' | 'busy' | 'spent' | 'retired' | 'retiring' = 'ok';
let busyOnce = false;
before(async () => {
  mock = await mockGenAi((body): GenAiAnswer => {
    if (mode === 'blocked') return { status: 503, html: '<!doctype html><html><head><title>Unauthorized Access - GenAI.mil</title></head><body>You have reached this page because you are not authorized to visit GenAI.mil from outside of DoW networks.</body></html>' };
    if (mode === 'locked') return { status: 401, json: { error: { message: 'locked', unlock_url: 'https://genai.mil/unlock/abc' } } };
    if (mode === 'rate') return { status: 429, json: { error: { retry_after_seconds: 7 } } };
    if (mode === 'no_schema' && body.response_format) return { status: 400, json: { error: { message: 'response_format is not supported' } }, headers: { 'x-request-id': 'req-schema-0001' } };
    if (mode === 'no_schema') return { json: { model: body.model, choices: [{ message: { content: '{"draft":"x","alternatives":[],"facts_used":[],"cautions":[]}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } };
    if (mode === 'busy' && !busyOnce) { busyOnce = true; return { status: 429, headers: { 'retry-after': '1', 'x-ratelimit-limit-concurrent': '20', 'x-ratelimit-remaining-concurrent': '0' }, json: { error: { type: 'too_many_concurrent_requests', code: 'too_many_concurrent_requests', retry_after_seconds: 1 } } }; }
    if (mode === 'busy') return { json: { model: body.model, choices: [{ message: { content: '{"draft":"x","alternatives":[],"facts_used":[],"cautions":[]}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } };
    if (mode === 'spent') return { status: 429, headers: { 'retry-after': '3600', 'x-ratelimit-limit-credits-day': '2000000', 'x-ratelimit-remaining-credits-day': '0', 'x-request-id': 'req-spent-0001' }, json: { error: { type: 'credit_limit_exceeded', code: 'credit_quota_exhausted', retry_after_seconds: 3600 } } };
    if (mode === 'retired') return { status: 410, headers: { link: '</v1/models/model-large>; rel="successor-version"' }, json: { error: { type: 'model_retired_error', code: 'model_retired', details: { deprecated_model: body.model, replacement_model: 'model-large', retired_at: '2026-11-25T00:00:00Z' } } } };
    if (mode === 'retiring') return { headers: { deprecation: 'true', sunset: 'Wed, 25 Nov 2026 00:00:00 GMT', link: '</v1/models/model-large>; rel="successor-version"' }, json: { model: body.model, choices: [{ message: { content: '{"draft":"x","alternatives":[],"facts_used":[],"cautions":[]}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } };
    if (mode === 'garbage') return { json: { choices: [{ message: { content: 'not json at all' } }], usage: { prompt_tokens: 5, completion_tokens: 1 } } };
    return { json: { model: body.model, choices: [{ message: { content: '```json\n{"title":"Reconciled 30 ULOs","action_amount":30,"action_unit":"ULOs","transaction_value":1118.38,"dollar_type":"reconciled","category":"Fiscal & Financial","evaluation_area":"MOS / Mission Accomplishment","confidence":0.9,"warnings":[]}\n```' } }], usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 } } };
  });
  app = await startApp({ VANTAGE_AI_ENABLED: 'true', VANTAGE_GENAI_API_KEY: 'test-key-123', VANTAGE_GENAI_BASE_URL: mock.url, VANTAGE_GENAI_MODELS: 'model-fast,model-large,model-alt' });
  op = await app.setupOperator();
});
after(async () => { await app.close(); mock.close(); });

test('status exposes models and availability without the key', async () => {
  const s = await app.call('GET', '/api/ai/status', { token: op.token });
  assert.equal(s.body.available, true);
  assert.deepEqual(s.body.models, ['model-fast', 'model-large', 'model-alt']);
  assert.ok(!JSON.stringify(s.body).includes('test-key-123'));
});

test('quick log extraction sends only the text, honors model choice, and returns parsed JSON', async () => {
  const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'quick_log', input: { text: 'Reconciled 30 ULOs totaling $1,118.38 in DAI' }, model: 'model-alt' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.model, 'model-alt');
  assert.equal(res.body.output.action_amount, 30);
  assert.equal(res.body.usage.total_tokens, 180);
  const call = mock.calls.at(-1)!;
  assert.equal(call.auth, 'Bearer test-key-123');
  assert.equal(call.body.model, 'model-alt');
  assert.ok(JSON.stringify(call.body.messages[1]).includes('Reconciled 30 ULOs'));
  assert.ok(!JSON.stringify(call.body).includes('bolger'));
  const unknownModel = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'quick_log', input: { text: 'x' }, model: 'not-allowed' } });
  assert.equal(unknownModel.body.model, 'model-fast');
});

test('record-driven workflows exclude names and private fields; command brief needs EXPORT_DATA', async () => {
  await app.call('POST', '/api/records/activities', { token: op.token, body: { title: 'Secret notes test', notes: 'DO NOT SEND', visibility: 'unit', date: today(), evidence_links: [{ url: 'https://secret.example' }] } });
  const review = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'personal_review', input: { days: 30 } } });
  assert.equal(review.status, 200);
  const sent = JSON.stringify(mock.calls.at(-1)!.body);
  assert.ok(sent.includes('Secret notes test'));
  assert.ok(!sent.includes('DO NOT SEND') && !sent.includes('secret.example') && !sent.includes('Bolger'));
  const brief = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'command_brief', input: { unit_id: 'G8' } } });
  assert.equal(brief.status, 200);
  const marine = await app.register('lowly');
  await enroll(app, op.token, 'G8', marine.id);
  const denied = await app.call('POST', '/api/ai/assist', { token: (await app.login('lowly')).body.token, body: { workflow: 'command_brief', input: { unit_id: 'G8' } } });
  assert.equal(denied.status, 403);
  const counsel = await app.call('POST', '/api/ai/assist', { token: (await app.login('lowly')).body.token, body: { workflow: 'counseling_prep', input: { unit_id: 'G8', user_id: op.id } } });
  assert.equal(counsel.status, 403);
});

test('a review is given how far along each goal is, so a number to bring down is not read as passed where it starts', async () => {
  const made = await app.call('POST', '/api/records/goals', { token: op.token, body: { title: 'Aged backlog under fifty', status: 'active', visibility: 'private', metric_id: 'quantity:aged item', direction: 'decrease', baseline_value: 100, target_value: 50, unit_label: 'aged items' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'personal_review', input: { days: 30 } } })).status, 200);
  const sent = (mock.calls.at(-1)!.body.messages as Array<{ content: string }>)[1].content;
  assert.match(sent, /"title":"Aged backlog under fifty","target_value":50,"current_value":100,"percent_complete":0,/);
});

test('upstream failures are translated and the key lock is operator-visible', async () => {
  mode = 'garbage';
  assert.equal((await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } })).body.code, 'invalid_ai_response');
  mode = 'rate';
  const rate = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } });
  assert.equal(rate.status, 429);
  assert.equal(rate.headers.get('retry-after'), '7');
  mode = 'locked';
  const locked = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } });
  assert.equal(locked.status, 503);
  assert.equal(locked.body.code, 'ai_key_locked');
  const status = await app.call('GET', '/api/ai/status', { token: op.token });
  assert.equal(status.body.locked, true);
  assert.ok(!('unlock_url' in status.body));
  const adminStatus = await app.call('GET', '/api/platform/ai', { token: op.token });
  assert.equal(adminStatus.body.unlock_url, 'https://genai.mil/unlock/abc');
  const notified = app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'system'`).get(op.id) as { n: number };
  assert.equal(notified.n, 1);
  mode = 'ok';
  assert.equal((await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } })).body.code, 'ai_key_locked');
  // An unlock whose entry fails as it is committed is not in force: a reference looked at only then stands in for a full disk.
  app.ctx.db.exec("CREATE TABLE synthetic_late (owner TEXT REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED); CREATE TEMP TRIGGER refuse_entry AFTER INSERT ON audit_log WHEN NEW.action = 'ai_unlocked' BEGIN INSERT INTO synthetic_late VALUES ('nobody'); END");
  assert.equal((await app.call('POST', '/api/platform/ai/unlock', { token: op.token })).status, 500);
  app.ctx.db.exec('DROP TRIGGER refuse_entry; DROP TABLE synthetic_late');
  assert.equal((await app.call('GET', '/api/ai/status', { token: op.token })).body.locked, true);
  assert.equal((await app.call('POST', '/api/platform/ai/unlock', { token: op.token })).body.locked, false);
  assert.equal((await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } })).status, 200);
  resetAiState();
});

test('disabling AI at runtime blocks requests and usage is recorded per model', async () => {
  const usage = app.ctx.db.prepare('SELECT model, SUM(requests) AS n FROM ai_usage_daily GROUP BY model').all() as Array<{ model: string; n: number }>;
  assert.ok(usage.find((u) => u.model === 'model-alt')?.n === 1);
  await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { aiEnabled: false } });
  const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } });
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'ai_disabled');
  await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { aiEnabled: true } });
});

test('the GenAI.mil network gate is reported as a hosting problem, for requests and for discovery', async () => {
  mode = 'blocked';
  try {
    const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'quick_log', input: { text: 'Reconciled 30 ULOs' } } });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ai_network_blocked');
    assert.match(res.body.error, /DoD networks/);
    const status = await app.call('GET', '/api/platform/ai', { token: op.token });
    assert.equal(status.body.last_error_code, 'network_blocked');
    assert.equal(status.body.locked, false);
    const discover = await app.call('POST', '/api/platform/ai/discover', { token: op.token });
    assert.equal(discover.status, 503);
    assert.equal(discover.body.code, 'ai_network_blocked');
  } finally { mode = 'ok'; resetAiState(); }
  const ok = await app.call('POST', '/api/platform/ai/discover', { token: op.token });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test('a review window keeps entries dated on a clock that runs ahead of the instance', async () => {
  const far = await startApp({ VANTAGE_TIMEZONE: 'Pacific/Honolulu', VANTAGE_AI_ENABLED: 'true', VANTAGE_GENAI_API_KEY: 'test-key-123', VANTAGE_GENAI_BASE_URL: mock.url });
  try {
    const owner = await far.setupOperator();
    const instanceDay = zonedDay('Pacific/Honolulu');
    const shift = (days: number) => new Date(Date.parse(`${instanceDay}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

    for (const title of ['Logged from a clock ahead of the instance', 'Dated well into the future']) {
      const created = await far.call('POST', '/api/records/activities', { token: owner.token, body: { title, visibility: 'private', date: shift(1) } });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      // A new entry is refused past tomorrow, so the one beyond the window is one saved before that rule.
      if (title.startsWith('Dated')) far.ctx.db.prepare('UPDATE activities SET date = ? WHERE id = ?').run(shift(2), created.body.id);
    }

    const review = await far.call('POST', '/api/ai/assist', { token: owner.token, body: { workflow: 'personal_review', input: { days: 30 } } });
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const sent = JSON.stringify(mock.calls.at(-1)!.body);
    assert.ok(sent.includes('Logged from a clock ahead of the instance'), 'a member whose clock runs ahead still sees their own work');
    assert.ok(!sent.includes('Dated well into the future'), 'and work dated beyond that is still out of the window');
  } finally { await far.close(); }
});

test('a case brief reads only what stands on a case the person can open, under the financial rules', async () => {
  const made = await app.call('POST', '/api/work/items', { token: op.token, body: { unit_id: 'G8', title: 'OCMT on a MIPR', reference: 'SYN-AI-OB-1' } });
  const id = made.body.id as string;
  await app.call('POST', `/api/work/items/${id}/procedure`, { token: op.token, body: { key: 'ocmt_research' } });
  await app.call('POST', `/api/work/items/${id}/claim`, { token: op.token, body: {} });
  const post = (body: unknown) => app.call('POST', `/api/work/items/${id}/entries`, { token: op.token, body });
  await post({ kind: 'observation', field: 'purchase_method', value_text: 'mipr', system: 'OAS' });
  const wrong = await post({ kind: 'observation', field: 'commitment_amount', amount: '99,999.00', system: 'OAS' });
  await post({ kind: 'observation', field: 'commitment_amount', amount: '32,000.00', system: 'OAS', supersedes: wrong.body.event.id });
  for (const field of ['obligation_amount', 'delivered_amount', 'paid_amount']) await post({ kind: 'observation', field, not_shown: true, system: 'OAS' });
  await post({ kind: 'observation', field: 'other', label: 'Observation', amount: '75.00', text: 'Restocking charge on the vendor letter.', system: 'OAS' });

  const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'case_brief', input: { item_id: id } } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const sent = mock.calls.at(-1)!.body;
  const evidence = JSON.parse(sent.messages[1].content).evidence;
  assert.equal(evidence.case.reference, 'SYN-AI-OB-1');
  assert.ok(!JSON.stringify(evidence).includes('99,999.00'), 'a corrected figure is not sent as if it stood');
  assert.equal(evidence.reference_reading.findings[0].condition, 'OCMT', 'the reference’s own reading goes with the facts');
  assert.ok(evidence.observed.some((o: any) => o.field === 'obligation_amount' && o.not_shown), 'not shown is sent as its own fact');
  assert.equal(evidence.observed.find((o: any) => o.field === 'other').words, 'Restocking charge on the vendor letter.', 'a value under no field goes with the words that say what it is');
  assert.match(sent.messages[0].content, /Never present a classroom example as a confirmed live balance/);
  assert.match(sent.messages[0].content, /possible_causes/);
  assert.equal(evidence.rule_diagnosis.sections.length, SECTIONS.length, 'the rule diagnosis goes with the facts, every section of it');
  assert.ok(['high', 'moderate', 'low'].includes(evidence.rule_diagnosis.confidence.level), 'with how far the reading goes');
  assert.ok(evidence.rule_diagnosis.confidence.reasons.length > 0, 'and why');
  assert.match(evidence.rule_diagnosis.issue, /OCMT/);
  assert.ok(!JSON.stringify(evidence.rule_diagnosis).includes('99,999.00'), 'and it too reads only what stands');
  assert.match(sent.messages[0].content, /rule_diagnosis/);
  assert.match(sent.messages[0].content, /never present a training reference, a past document or an inference as policy/);

  await app.register('outsider');
  const denied = await app.call('POST', '/api/ai/assist', { token: (await app.login('outsider')).body.token, body: { workflow: 'case_brief', input: { item_id: id } } });
  assert.equal(denied.status, 403, 'nobody is briefed on a document they could not open');
});

test('a draft is asked for in a strict schema, with room to answer, and without the schema from a model that refuses one', async () => {
  resetAiState();
  const ask = () => app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' }, model: 'model-large' } });
  assert.equal((await ask()).status, 200);
  const sent = mock.calls.at(-1)!.body;
  assert.equal(sent.response_format.type, 'json_schema');
  assert.equal(sent.response_format.json_schema.strict, true);
  assert.deepEqual(sent.response_format.json_schema.schema.required, ['draft', 'alternatives', 'facts_used', 'cautions']);
  assert.equal(sent.response_format.json_schema.schema.additionalProperties, false);
  assert.ok(sent.max_tokens >= 1000, 'the gateway asks for 500 to 1,000 tokens of room at the least');
  assert.equal(sent.messages[0].role, 'system', 'the drafting rules go as the system message');

  mode = 'no_schema';
  try {
    const before = mock.calls.length;
    const first = await ask();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(mock.calls.length - before, 2, 'refused with the schema, asked again without it');
    assert.ok(!mock.calls.at(-1)!.body.response_format);
    assert.equal((await ask()).status, 200);
    assert.equal(mock.calls.length - before, 3, 'and that model is asked plainly from then on');
  } finally { mode = 'ok'; resetAiState(); }
});

test('a brief throttle is waited out once; a spent credit allowance is said as that, with the gateway request id for staff', async () => {
  mode = 'busy'; busyOnce = false;
  try {
    const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    mode = 'spent';
    const spent = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } });
    assert.equal(spent.status, 429);
    assert.equal(spent.body.code, 'upstream_credit_limit');
    assert.equal(spent.headers.get('retry-after'), '3600');
    const status = await app.call('GET', '/api/platform/ai', { token: op.token });
    assert.equal(status.body.last_error_code, 'credit_quota_exhausted');
    assert.equal(status.body.last_error_request_id, 'req-spent-0001');
    assert.deepEqual({ limit: status.body.gateway_credits.limit, remaining: status.body.gateway_credits.remaining }, { limit: 2_000_000, remaining: 0 });
    assert.ok(!('gateway_credits' in (await app.call('GET', '/api/ai/status', { token: op.token })).body), 'the allowance is staff’s to see');
  } finally { mode = 'ok'; resetAiState(); }
});

test('a model the gateway is retiring, or has retired, is named to staff with its successor', async () => {
  const ask = () => app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' }, model: 'model-alt' } });
  const notices = async () => (await app.call('GET', '/api/platform/ai', { token: op.token })).body.model_notices;
  try {
    mode = 'retiring';
    assert.equal((await ask()).status, 200);
    assert.deepEqual((await notices()).map((n: any) => [n.model, n.status, n.successor]), [['model-alt', 'deprecated', 'model-large']]);
    mode = 'retired';
    const gone = await ask();
    assert.equal(gone.status, 503);
    assert.equal(gone.body.code, 'ai_model_retired');
    assert.deepEqual((await notices()).map((n: any) => [n.model, n.status, n.successor, n.sunset]), [['model-alt', 'retired', 'model-large', '2026-11-25T00:00:00Z']]);
  } finally { mode = 'ok'; resetAiState(); }
});

test('an assist-lane or embedding model is never drafted with: it drops the rules a draft is written under', async () => {
  for (const id of ['gemini-4-argon', 'gemini-3.8-flash', 'gemini-embedding-2']) {
    const refused = await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { aiModels: ['model-fast', id] } });
    assert.equal(refused.status, 400, id);
    assert.equal(refused.body.code, 'ai_model_lane');
  }
  assert.equal((await app.call('PUT', '/api/platform/runtime', { token: op.token, body: { aiModels: ['model-fast', 'gemini-4-argon-withtools'] } })).status, 200);
  const saved = [...app.ctx.runtime.aiModels];
  try {
    // A list saved before the gateway had lanes, or set in the environment.
    app.ctx.runtime.aiModels = ['gemini-2.5-flash', 'gemini-4-argon-withtools'];
    const status = await app.call('GET', '/api/ai/status', { token: op.token });
    assert.deepEqual(status.body.models, ['gemini-4-argon-withtools'], 'a reader is offered only what drafts');
    assert.deepEqual((await app.call('GET', '/api/platform/ai', { token: op.token })).body.models, ['gemini-2.5-flash', 'gemini-4-argon-withtools'], 'staff see the whole list');
    const res = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' }, model: 'gemini-2.5-flash' } });
    assert.equal(res.body.model, 'gemini-4-argon-withtools');
    app.ctx.runtime.aiModels = ['gemini-2.5-flash'];
    const before = mock.calls.length;
    const none = await app.call('POST', '/api/ai/assist', { token: op.token, body: { workflow: 'writing', input: { source: 'facts' } } });
    assert.equal(none.status, 503);
    assert.equal(none.body.code, 'ai_no_model');
    assert.equal(mock.calls.length, before, 'nothing is sent');
    assert.equal((await app.call('GET', '/api/ai/status', { token: op.token })).body.available, false);
  } finally { app.ctx.runtime.aiModels = saved; }
});
