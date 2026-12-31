import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { gzipSync } from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { startApp, type TestApp } from './helpers.ts';
import { createApp } from '../../server/app.ts';
import { archiveBody } from '../../server/routes/platform.ts';
import { SERVICE_ARCHIVE_MAX_MB } from '../../shared/dataTransfer.ts';
import { fieldErrors } from '../../shared/schemas.ts';
import { entrySchema, stageChangeSchema } from '../../shared/caseSchemas.ts';

let app: TestApp;
let token: string;
before(async () => { app = await startApp(); token = (await app.setupOperator()).token; });
after(async () => { await app.close(); });

test('large platform imports reach the privileged route parser; they do not fall into the ordinary 4 MB parser', async () => {
  const body = { format: 'invalid-test-archive', padding: 'x'.repeat(4 * 1024 * 1024 + 100) };
  const result = await app.call('POST', '/api/platform/import', { token, body });
  assert.equal(result.status, 400, result.text.slice(0, 500));
  assert.match(result.body.error, /not a Vantage instance archive/i);
  const anonymous = await app.call('POST', '/api/platform/import', { body: { format: 'invalid' } });
  assert.equal(anonymous.status, 401);
});

test('a service archive larger than the import takes is refused with the size it does take', async () => {
  // The route's own parser with a limit small enough to send past.
  const small = express();
  small.post('/import', ...archiveBody(1), (_req: Request, res: Response) => { res.json({ ok: true }); });
  small.use((err: { status: number; code?: string; message: string }, _req: Request, res: Response, _next: NextFunction) => { res.status(err.status).json({ code: err.code, error: err.message }); });
  const server = small.listen(0, '127.0.0.1');
  await new Promise((up) => server.once('listening', up));
  const send = (body: string) => fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  try {
    assert.equal((await send('{}')).status, 200);
    const refused = await send(JSON.stringify({ padding: 'x'.repeat(1024 * 1024) }));
    assert.equal(refused.status, 413);
    const body = await refused.json() as { code: string; error: string };
    assert.equal(body.code, 'too_large');
    assert.match(body.error, /at most 1 MB/);
    assert.equal((await send('{')).status, 400, 'any other fault in the body is answered as before');
  } finally { server.close(); }

  // The import's own limit. The parser goes by the size a request states, so the whole app is asked with a stated size
  // and a few bytes, not with half a gigabyte.
  let stated = 0;
  const whole = express();
  whole.use((req: Request, _res: Response, next: NextFunction) => { req.headers['content-length'] = String(stated); next(); });
  whole.use(createApp(app.ctx));
  const real = whole.listen(0, '127.0.0.1');
  await new Promise((up) => real.once('listening', up));
  const importOf = async (bytes: number) => {
    stated = bytes;
    const answer = await fetch(`http://127.0.0.1:${(real.address() as { port: number }).port}/api/platform/import`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' });
    return { status: answer.status, body: await answer.json() as { code?: string; error: string } };
  };
  try {
    const limit = SERVICE_ARCHIVE_MAX_MB * 1024 * 1024;
    const over = await importOf(limit + 1);
    assert.equal(over.status, 413, over.body.error);
    assert.equal(over.body.code, 'too_large');
    assert.ok(over.body.error.includes(`at most ${SERVICE_ARCHIVE_MAX_MB} MB`), `the import states the limit the console and the run book give: ${over.body.error}`);
    assert.equal((await importOf(limit)).status, 400, 'a file of exactly that size is read, and found shorter than it was said to be');
  } finally { real.close(); }
});

test('ordinary requests retain size limits and useful 400/415 errors; valid gzip still works', async () => {
  const tooLarge = await app.call('POST', '/api/auth/login', { body: { padding: 'x'.repeat(4 * 1024 * 1024 + 100) } });
  assert.equal(tooLarge.status, 413);
  const invalid = await app.call('POST', '/api/auth/login', { raw: Buffer.from('{'), headers: { 'content-type': 'application/json' } });
  assert.equal(invalid.status, 400);
  const charset = await app.call('POST', '/api/auth/login', { raw: Buffer.from('{}'), headers: { 'content-type': 'application/json; charset=iso-8859-1' } });
  assert.equal(charset.status, 415); assert.equal(charset.body.code, 'unsupported_charset');
  const encoding = await app.call('POST', '/api/auth/login', { raw: Buffer.from('{}'), headers: { 'content-type': 'application/json', 'content-encoding': 'unsupported' } });
  assert.equal(encoding.status, 415); assert.equal(encoding.body.code, 'unsupported_encoding');
  const zipped = await app.call('POST', '/api/auth/login', { raw: gzipSync(Buffer.from('{}')), headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } });
  assert.equal(zipped.status, 400, 'decompression succeeds and login validation rejects missing fields');
  assert.equal((await app.call('GET', '/api/health')).status, 200);
});

test('a request that stops before all of it arrived is not counted as a failure of Vantage', async () => {
  const failures = () => (app.ctx.db.prepare("SELECT COUNT(*) AS n FROM product_events WHERE name = 'reliability.request_failed'").get() as { n: number }).n;
  const counted = failures();
  // A page lets go of a file its person has left: the request says how much is coming, sends part of it and closes.
  const socket = connect(Number(new URL(app.base).port), '127.0.0.1');
  await once(socket, 'connect');
  socket.write('POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"username":');
  await new Promise((resolve) => setTimeout(resolve, 100));
  socket.destroy();
  await once(socket, 'close');
  // The server sees the line close a moment later; whatever it answers, nobody reads it.
  for (let waited = 0; waited < 20 && failures() === counted; waited += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(failures(), counted);
  assert.equal((await app.call('GET', '/api/health')).status, 200);
});

test('case dates reject impossible calendar days and accept leap days', () => {
  for (const date of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10']) {
    assert.equal(entrySchema.safeParse({ kind: 'observation', field: 'other', observed_on: date }).success, false, date);
    assert.equal(stageChangeSchema.safeParse({ stage: 'waiting', expected_by: date }).success, false, date);
  }
  assert.equal(entrySchema.safeParse({ kind: 'observation', field: 'other', observed_on: '2028-02-29' }).success, true);
});

test('validation output is bounded and represents reserved property names without changing the object prototype', () => {
  const error = new z.ZodError(Array.from({ length: 2000 }, (_, i) => ({ code: 'custom', path: [i === 0 ? '__proto__' : `field-${i}-${'x'.repeat(200)}`], message: 'm'.repeat(1000) })));
  const fields = fieldErrors(error);
  assert.equal(Object.getPrototypeOf(fields), Object.prototype);
  assert.equal(Object.keys(fields).length, 25);
  assert.ok(Object.hasOwn(fields, '__proto__'));
  assert.ok(Object.keys(fields).every((k) => k.length <= 160));
  assert.ok(Object.values(fields).every((message) => message.length <= 400));
  assert.ok(JSON.stringify(fields).length < 15000);
});
