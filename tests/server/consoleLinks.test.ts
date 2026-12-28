import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../../server/config.ts';

/**
 * Where a console has a host of its own (server/lib/hosts.ts), a bare path to one of the application's pages stays on
 * that host, which answers every path with the console. A link from a console into the application goes through appHref.
 */

const FOLDERS = ['src/admin', 'src/console', 'src/components/unitAdmin'];
const BARE = /href=(?:\{\s*)?["'`]\/(?:work|team|record|records|career|reports|settings|help)\b/;

test('a link from a console into the application carries the application’s own address', () => {
  const bare: string[] = [];
  let read = 0;
  for (const folder of FOLDERS) {
    for (const name of readdirSync(join(PROJECT_ROOT, folder), { recursive: true }) as string[]) {
      if (!name.endsWith('.tsx')) continue;
      read += 1;
      const lines = readFileSync(join(PROJECT_ROOT, folder, name), 'utf8').split('\n');
      for (const [i, line] of lines.entries()) if (BARE.test(line)) bare.push(`${folder}/${name}:${i + 1}`);
    }
  }
  assert.ok(read > 20, `${read} files read`);
  assert.deepEqual(bare, []);
});
