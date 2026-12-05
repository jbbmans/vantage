/**
 * Explicit `any` is a hole in the typecheck. This counts every `any` written in the client and the server (the
 * TypeScript syntax tree, not a text search, so prose and identifiers do not count) and fails when a directory
 * holds more than its budget. When the count drops, lower the budget in scripts/any-budget.json so it stays down.
 *
 * An `any` nobody wrote is a hole too: a call to the API, or a query hook, whose result is `any` because its type was
 * never named. The checker counts those under `api` (the calls in src/lib/api.ts and the hooks in src/lib/queries.ts
 * whose result holds `any` anywhere in its shape), against the same file.
 *
 *   node scripts/any-budget.ts           check
 *   node scripts/any-budget.ts --update  set each budget to today's count
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const ROOT = join(import.meta.dirname, '..');
const BUDGET_FILE = join(ROOT, 'scripts', 'any-budget.json');
const DIRS = ['src', 'server', 'shared'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

function anysIn(path: string): number {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, false, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let n = 0;
  const visit = (node: ts.Node) => { if (node.kind === ts.SyntaxKind.AnyKeyword) n += 1; ts.forEachChild(node, visit); };
  visit(source);
  return n;
}

/** The calls and hooks whose result holds `any`, by name, worked out by the type checker over the client's settings. */
function untypedResults(): string[] {
  const read = ts.readConfigFile(join(ROOT, 'tsconfig.web.json'), ts.sys.readFile);
  const options = ts.parseJsonConfigFileContent(read.config, ts.sys, ROOT).options;
  const entries = ['src/lib/api.ts', 'src/lib/queries.ts'].map((f) => join(ROOT, f));
  const program = ts.createProgram(entries, options);
  const checker = program.getTypeChecker();
  const ours = (t: ts.Type) => (t.aliasSymbol ?? t.symbol)?.declarations?.some((d) => !d.getSourceFile().fileName.includes('node_modules')) ?? false;
  // Library types (Promise, a query result) are looked into through their type arguments only; the project's own
  // types and anonymous shapes through their properties too.
  const holdsAny = (t: ts.Type, seen: Set<ts.Type>, depth: number): boolean => {
    if (t.flags & ts.TypeFlags.Any) return true;
    if (depth > 8 || seen.has(t)) return false;
    seen.add(t);
    if (t.isUnionOrIntersection()) return t.types.some((x) => holdsAny(x, seen, depth + 1));
    const args = t.aliasTypeArguments ?? ((t.flags & ts.TypeFlags.Object) && ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) ? checker.getTypeArguments(t as ts.TypeReference) : []);
    if (args.some((x) => holdsAny(x, seen, depth + 1))) return true;
    if (!(t.flags & ts.TypeFlags.Object) || (t.symbol && !ours(t) && !(t.symbol.flags & ts.SymbolFlags.TypeLiteral))) return false;
    for (const info of checker.getIndexInfosOfType(t)) if (holdsAny(info.type, seen, depth + 1)) return true;
    return checker.getPropertiesOfType(t).some((p) => p.valueDeclaration && holdsAny(checker.getTypeOfSymbolAtLocation(p, p.valueDeclaration), seen, depth + 1));
  };
  const found: string[] = [];
  for (const entry of entries) {
    const module = checker.getSymbolAtLocation(program.getSourceFile(entry)!);
    for (const exported of module ? checker.getExportsOfModule(module) : []) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      if (!symbol.valueDeclaration) continue;
      const signatures = checker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration).getCallSignatures();
      if (signatures.some((s) => holdsAny(checker.getReturnTypeOfSignature(s), new Set(), 0))) found.push(`${relative(ROOT, entry)}: ${exported.name}`);
    }
  }
  return found;
}

const counts: Record<string, number> = {};
const worst: Array<[string, number]> = [];
for (const dir of DIRS) {
  counts[dir] = 0;
  for (const file of files(join(ROOT, dir))) {
    const n = anysIn(file);
    counts[dir] += n;
    if (n) worst.push([relative(ROOT, file), n]);
  }
}

const untyped = untypedResults();
counts.api = untyped.length;

if (process.argv.includes('--update')) {
  writeFileSync(BUDGET_FILE, `${JSON.stringify(counts, null, 2)}\n`);
  console.log('any budget set:', counts);
  process.exit(0);
}

const budget = JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as Record<string, number>;
let failed = false;
let dirsOver = false;
for (const dir of DIRS) {
  const over = counts[dir] - (budget[dir] ?? 0);
  if (over > 0) {
    failed = true;
    dirsOver = true;
    console.error(`${dir}: ${counts[dir]} explicit any, budget ${budget[dir] ?? 0}. Type the ${over} new one${over === 1 ? '' : 's'} instead.`);
  } else if (over < 0) {
    console.log(`${dir}: ${counts[dir]} explicit any, ${-over} under budget. Run \`node scripts/any-budget.ts --update\` to lock that in.`);
  } else {
    console.log(`${dir}: ${counts[dir]} explicit any, at budget.`);
  }
}
const apiOver = counts.api - (budget.api ?? 0);
if (apiOver > 0) {
  failed = true;
  console.error(`api: ${counts.api} calls or hooks return a result holding any, budget ${budget.api ?? 0}. Name the type of each:`);
  for (const name of untyped.slice(0, 20)) console.error(`  ${name}`);
} else {
  console.log(`api: ${counts.api} calls or hooks return a result holding any${apiOver < 0 ? `, ${-apiOver} under budget. Run \`node scripts/any-budget.ts --update\` to lock that in.` : ', at budget.'}`);
}
if (dirsOver) {
  console.error('\nMost explicit any, by file:');
  for (const [file, n] of worst.sort((a, b) => b[1] - a[1]).slice(0, 10)) console.error(`  ${String(n).padStart(4)}  ${file}`);
}
if (failed) process.exit(1);
