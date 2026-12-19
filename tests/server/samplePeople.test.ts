import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');
/**
 * Where the author is named as the author: the copyright notice, the provenance record, the package's author, and the
 * site statement that says who runs this copy and how to reach him.
 */
const AUTHORSHIP = new Set(['NOTICE', 'PROVENANCE.json', 'package.json', 'src/config/site.ts']);
const SKIP = new Set(['node_modules', 'dist', '.git', 'test-results', 'playwright-report', 'coverage']);
const TEXT = new Set(['', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml', '.html', '.css', '.sql', '.txt', '.csv', '.svg', '.xml', '.sh']);

function* textFiles(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) yield* textFiles(join(dir, e.name));
    } else if (TEXT.has(extname(e.name))) yield join(dir, e.name);
  }
}

// The repository is public. A sample, fixture, placeholder or example names an invented person, never a real one, and
// the author is the one person whose name is certain to be real. The frozen database fixtures are not text: earlier
// builds wrote them, and they are never written again (ADR-0041).
test('the author is named only as the author: samples, fixtures, placeholders and examples use invented people', () => {
  const author = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { author: string }).author;
  const surname = author.trim().split(/\s+/).at(-1) ?? '';
  assert.ok(surname.length > 2, 'package.json names its author');
  const word = new RegExp(`\\b${surname}\\b`, 'i');
  const named = [...textFiles(ROOT)].map((f) => relative(ROOT, f)).filter((f) => !AUTHORSHIP.has(f) && word.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(named, [], 'name an invented person in these files instead');
});
