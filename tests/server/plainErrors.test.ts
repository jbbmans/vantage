import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from '../../server/lib/http.ts';
import { startApp } from './helpers.ts';

const H = { 'x-vantage-client': '1' };
/** The validator's own English, written for whoever wrote the schema. */
const STOCK = /: expected|received|^Invalid|Too (big|small)|Unrecognized/;

test('no form is refused in the validator’s own English, whatever is sent for a field', async () => {
  const root = new URL('../../', import.meta.url);
  const files = ['shared', 'server/services'].flatMap((dir) => readdirSync(new URL(`${dir}/`, root)).filter((name) => name.endsWith('.ts')).map((name) => `${dir}/${name}`))
    .filter((file) => /^import .*from 'zod';$/m.test(readFileSync(new URL(file, root), 'utf8')));
  assert.ok(files.length > 15, `${files.length} files with schemas`);
  const values: unknown[] = [undefined, null, '', 'x', 'x'.repeat(100_001), -1, 1.5, Number.NaN, 1e12, true, {}, [], [1], ['x'], Array(5000).fill('x')];
  const told = new Map<string, string>();
  let schemas = 0;
  for (const file of files) {
    const module = (await import(new URL(file, root).href)) as Record<string, { safeParse?: unknown; shape?: Record<string, unknown> }>;
    for (const [name, schema] of Object.entries(module)) {
      if (!schema || typeof schema.safeParse !== 'function') continue;
      schemas += 1;
      const bodies = schema.shape ? Object.keys(schema.shape).flatMap((key) => values.map((value) => ({ [key]: value }))) : values;
      for (const body of bodies) {
        try { parse(schema as never, body); } catch (error) {
          for (const [field, words] of Object.entries((error as { extra: { fieldErrors: Record<string, string> } }).extra.fieldErrors)) if (STOCK.test(words)) told.set(words, `${file} ${name}.${field}`);
        }
      }
    }
  }
  assert.ok(schemas > 50, `${schemas} schemas read`);
  assert.deepEqual([...told].slice(0, 12), []);
});

test('an entry draft says what is wrong with its title and its wording at the field', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const change = async (body: Record<string, unknown>) => {
      const res = await app.call('PUT', '/api/record/drafts/none', { token: op.token, headers: H, body });
      assert.equal(res.status, 400);
      return res.body.fieldErrors;
    };
    assert.deepEqual(await change({ title: ' ' }), { title: 'Required.' });
    assert.deepEqual(await change({ title: null }), { title: 'Required.' });
    assert.deepEqual(await change({ wording: 'x'.repeat(4001) }), { wording: 'Too long (limit 4000 characters).' });
  } finally { await app.close(); }
});
