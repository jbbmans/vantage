import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// What a page loads before it draws is every module its entry reaches by static imports: Vite puts each one in the
// entry chunk or a chunk the entry preloads. A lazy route or an import() is fetched later, so it is not followed, and
// neither is an `import type` or `export type`, which the compiler erases. `import { type X }` keeps the module as a
// side-effect import under verbatimModuleSyntax, so it is followed.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FILE_EXTENSIONS = ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx'];

const STATIC_FROM = /^[ \t]*(import|export)\s+(type\s+)?([\w$*{},\s]*?)\s*from\s*['"]([^'"]+)['"]/gm;
const SIDE_EFFECT = /^[ \t]*import\s*['"]([^'"]+)['"]/gm;

function staticImports(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(STATIC_FROM)) if (!m[2]) found.push(m[4]);
  for (const m of source.matchAll(SIDE_EFFECT)) found.push(m[1]);
  return found;
}

/** A project file's path from the repository root, or the package a bare specifier names. */
function resolveSpecifier(from: string, specifier: string): string | null {
  const bare = specifier.split('?')[0];
  let base: string;
  if (bare.startsWith('@/')) base = join(ROOT, 'src', bare.slice(2));
  else if (bare.startsWith('@shared/')) base = join(ROOT, 'shared', bare.slice('@shared/'.length));
  else if (bare.startsWith('.')) base = resolve(dirname(join(ROOT, from)), bare);
  else return bare.startsWith('@') ? bare.split('/').slice(0, 2).join('/') : bare.split('/')[0];
  for (const ext of FILE_EXTENSIONS) {
    const path = base + ext;
    if (existsSync(path) && statSync(path).isFile()) return relative(ROOT, path);
  }
  throw new Error(`${from} imports ${specifier}, which is not a file`);
}

/** Every module the entry loads at startup, each with the chain of imports that reaches it. */
function startupGraph(entry: string): Map<string, string[]> {
  const via = new Map<string, string[]>([[entry, [entry]]]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    if (!/\.(ts|tsx|js)$/.test(file)) continue;
    for (const specifier of staticImports(readFileSync(join(ROOT, file), 'utf8'))) {
      const target = resolveSpecifier(file, specifier);
      if (!target || via.has(target)) continue;
      via.set(target, [...via.get(file)!, target]);
      if (target.includes('/') || target.includes('.')) queue.push(target);
    }
  }
  return via;
}

test('the reader of the startup graph follows value imports and skips the erased ones', () => {
  assert.deepEqual(staticImports([
    "import { a } from './a';",
    "import type { B } from './b';",
    "import { type C } from './c';",
    "export { d } from './d';",
    "export type { E } from './e';",
    "import './f.css';",
    "const g = () => import('./g');",
    "import X, {\n  y,\n  z as w,\n} from 'pkg';",
  ].join('\n')).sort(), ['./a', './c', './d', './f.css', 'pkg']);
});

test('the app and the Unit Manager console draw without the schema library, the list of changes or the tutorials', () => {
  for (const entry of ['src/main.tsx', 'src/console-main.tsx']) {
    const graph = startupGraph(entry);
    assert.ok(graph.has('src/App.tsx') || graph.has('src/console/ConsoleApp.tsx'), `${entry} reaches its app`);
    assert.ok(graph.has('react'), `${entry} reaches react, so the walk followed its imports`);
    for (const late of ['zod', 'src/config/changes.ts', 'src/config/tutorials.ts']) {
      assert.ok(!graph.has(late), `${entry} loads ${late} at startup: ${graph.get(late)?.join(' -> ')}`);
    }
  }
});

test('the Vantage Administrator console draws without the schema library or the list of changes', () => {
  const graph = startupGraph('src/admin-main.tsx');
  assert.ok(graph.has('react'));
  for (const late of ['zod', 'src/config/changes.ts']) {
    assert.ok(!graph.has(late), `${late} loaded at startup: ${graph.get(late)?.join(' -> ')}`);
  }
});

test('Today names draft and request kinds without loading their schemas', () => {
  const graph = startupGraph('src/pages/Dashboard.tsx');
  assert.ok(graph.has('shared/draftKinds.ts') && graph.has('shared/requestKinds.ts'));
  for (const schemas of ['shared/drafts.ts', 'shared/workflowMessages.ts', 'shared/recordTransfer.ts', 'shared/schemas.ts']) {
    assert.ok(!graph.has(schemas), `Today loads ${schemas}: ${graph.get(schemas)?.join(' -> ')}`);
  }
});

test('the app draws without the writer, the command palette, the tutorial panel or the case diagnoser', () => {
  const graph = startupGraph('src/main.tsx');
  assert.ok(graph.has('src/components/AppShell.tsx') && graph.has('src/components/QuickLog.tsx'), 'Log activity still draws with the app, so it opens offline');
  assert.ok(graph.has('shared/evaluationTracks.ts'), 'the tracks and day counts the app shows come from the light module');
  const writer = [...graph.keys()].filter((f) => f.startsWith('shared/writer/') && f !== 'shared/writer/strength.ts');
  assert.deepEqual(writer, [], `the app loads the writer at startup: ${writer.map((f) => graph.get(f)!.join(' -> ')).join('; ')}`);
  for (const late of ['shared/evaluation.ts', 'shared/bullets.ts', 'src/components/CommandPalette.tsx', 'src/components/TutorialPanel.tsx', 'shared/caseDiagnosis.ts']) {
    assert.ok(!graph.has(late), `the app loads ${late} at startup: ${graph.get(late)?.join(' -> ')}`);
  }
});

test('each console draws its home without its other pages or the case diagnoser', () => {
  const consoles: Array<[string, string, string[]]> = [
    ['src/console-main.tsx', 'src/console/home.tsx', ['src/console/sections.tsx', 'src/console/configuration.tsx', 'src/console/caseGuidance.tsx', 'src/components/GovernanceConsole.tsx']],
    ['src/admin-main.tsx', 'src/admin/home.tsx', ['src/admin/sections.tsx', 'src/admin/people.tsx', 'src/admin/operations.tsx', 'src/admin/guidance.tsx', 'src/admin/database.tsx', 'src/admin/jobs.tsx', 'src/admin/limits.tsx', 'src/components/GovernanceConsole.tsx']],
  ];
  for (const [entry, home, pages] of consoles) {
    const graph = startupGraph(entry);
    assert.ok(graph.has(home), `${entry} draws its home`);
    for (const late of [...pages, 'shared/caseDiagnosis.ts', 'shared/evaluation.ts']) {
      assert.ok(!graph.has(late), `${entry} loads ${late} at startup: ${graph.get(late)?.join(' -> ')}`);
    }
  }
  assert.ok(startupGraph('src/admin-main.tsx').has('src/admin/maintenanceBanner.tsx'), 'the maintenance banner shows on every page of the administrator console');
});

test('the guidance pages name the case diagnoser\'s terms without loading the diagnoser', () => {
  for (const page of ['src/console/caseGuidance.tsx', 'src/admin/guidance.tsx', 'src/components/CaseGuidance.tsx']) {
    const graph = startupGraph(page);
    assert.ok(graph.has('shared/diagnosisTerms.ts'), `${page} reads the terms`);
    assert.ok(!graph.has('shared/caseDiagnosis.ts'), `${page} loads the diagnoser: ${graph.get('shared/caseDiagnosis.ts')?.join(' -> ')}`);
  }
});

test('the service starts with the date functions it uses, not the whole of the library', () => {
  // The package's own front page loads every function it has, some three hundred files: half a second of each start of
  // the service, of an operator script and of a test file.
  const graph = startupGraph('server/index.ts');
  assert.ok(graph.has('shared/metrics.ts') && graph.has('date-fns'), 'the walk followed the server to the modules that use it');
  const whole = [...graph.keys()].filter((f) => /^(?:server|shared)\//.test(f) && staticImports(readFileSync(join(ROOT, f), 'utf8')).includes('date-fns'));
  assert.deepEqual(whole, [], `import date-fns/format and the like in ${whole.join(', ')}`);
});
