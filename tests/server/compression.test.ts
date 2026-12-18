import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { get, type IncomingHttpHeaders } from 'node:http';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { startApp, type TestApp } from './helpers.ts';
import { PROJECT_ROOT } from '../../server/config.ts';

const assets = join(PROJECT_ROOT, 'dist/assets');
// The application's entry script: large, so the build always leaves compressed copies beside it.
const script = existsSync(assets) ? readdirSync(assets).find((name) => /^index-.*\.js$/.test(name)) : undefined;
const built = Boolean(script) && existsSync(join(assets, `${script}.br`)) && existsSync(join(PROJECT_ROOT, 'dist/index.html'));
const needsBuild = !built && 'needs npm run build';

let app: TestApp;
before(async () => { app = await startApp(); });
after(() => app.close());

/** The answer exactly as sent: fetch would decode the body, and what is on the wire is the thing under test. */
function raw(path: string, acceptEncoding?: string): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    get(new URL(path, app.base), { headers: acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

test('a built script goes out compressed to a browser that takes it, and whole to one that does not', { skip: needsBuild }, async () => {
  const original = readFileSync(join(assets, script!));
  const path = `/assets/${script}`;

  const brotli = await raw(path, 'gzip, deflate, br');
  assert.equal(brotli.status, 200);
  assert.equal(brotli.headers['content-encoding'], 'br');
  assert.match(String(brotli.headers['content-type']), /javascript/);
  assert.match(String(brotli.headers.vary), /Accept-Encoding/i);
  assert.match(String(brotli.headers['cache-control']), /immutable/);
  assert.ok(brotli.body.length < original.length / 2, 'the compressed copy is well under half the size');
  assert.deepEqual(brotliDecompressSync(brotli.body), original);

  const gzip = await raw(path, 'gzip');
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.match(String(gzip.headers['content-type']), /javascript/);
  assert.deepEqual(gunzipSync(gzip.body), original);

  // Nothing asked for, or compression refused: the file itself, and a cache is still told the answer depends on it.
  for (const accept of [undefined, 'identity', 'br;q=0, gzip;q=0']) {
    const plain = await raw(path, accept);
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.match(String(plain.headers.vary), /Accept-Encoding/i);
    assert.deepEqual(plain.body, original);
  }
});

test('a document goes out compressed, and reads the same once opened', { skip: needsBuild }, async () => {
  const plain = await raw('/');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.match(plain.body.toString('utf8'), /<div id="root"/);

  const brotli = await raw('/', 'br');
  assert.equal(brotli.headers['content-encoding'], 'br');
  assert.match(String(brotli.headers['content-type']), /text\/html/);
  assert.match(String(brotli.headers.vary), /Accept-Encoding/i);
  assert.equal(brotli.headers['cache-control'], 'no-cache');
  assert.equal(brotliDecompressSync(brotli.body).toString('utf8'), plain.body.toString('utf8'));

  const gzip = await raw('/', 'gzip');
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(gzip.body).toString('utf8'), plain.body.toString('utf8'));
});

test('an answer from the API is never compressed', async () => {
  const res = await raw('/api/health', 'gzip, deflate, br');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], undefined);
  assert.doesNotThrow(() => JSON.parse(res.body.toString('utf8')));
});
