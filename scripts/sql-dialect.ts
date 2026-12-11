/**
 * What stands between Vantage and PostgreSQL (ADR-0069). The server speaks SQLite: this counts, in the SQL the server
 * runs and in the driver calls it makes, every construct PostgreSQL does not take as written, and fails when a kind
 * holds more than its budget in scripts/sql-dialect-budget.json. The port lowers the budget kind by kind; nothing new
 * may raise it without saying so there.
 *
 * SQL is read from the string and template literals of server/ (the TypeScript syntax tree, so prose and comments do
 * not count) and from server/db/schema.sql. The migrations and backfills are SQLite's own history: a PostgreSQL
 * database starts from the schema as it stands and never runs them, so they are not counted.
 *
 *   node scripts/sql-dialect.ts           check, and print the counts
 *   node scripts/sql-dialect.ts --update  set each budget to today's count
 *   node scripts/sql-dialect.ts --where <kind>  list the places a kind is found
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const ROOT = join(import.meta.dirname, '..');
const BUDGET_FILE = join(ROOT, 'scripts', 'sql-dialect-budget.json');
/** SQLite's own history: a PostgreSQL database never runs it. */
const HISTORY = ['server/db/migrations.ts', 'server/db/backfills.ts'];

/** A construct of SQLite's SQL, and what PostgreSQL has in its place. */
const SQL_KINDS: Array<{ kind: string; pattern: RegExp; postgres: string }> = [
  { kind: 'datetime()', pattern: /\bdatetime\s*\(/gi, postgres: 'now(), timestamps, or to_char()' },
  { kind: 'date() with a modifier', pattern: /\bdate\s*\([^()]*,\s*'[^']*'/gi, postgres: 'date arithmetic with intervals' },
  { kind: 'strftime()', pattern: /\bstrftime\s*\(/gi, postgres: 'to_char() or date_trunc()' },
  { kind: 'julianday()', pattern: /\bjulianday\s*\(/gi, postgres: 'date subtraction' },
  { kind: 'unixepoch()', pattern: /\bunixepoch\s*\(/gi, postgres: 'extract(epoch from …)' },
  { kind: 'json_extract()', pattern: /\bjson_extract\s*\(/gi, postgres: 'the -> and ->> operators' },
  { kind: 'json_each()', pattern: /\bjson_each\s*\(/gi, postgres: 'json_array_elements() or jsonb_each()' },
  { kind: 'json_group_array() / json_group_object()', pattern: /\bjson_group_(?:array|object)\s*\(/gi, postgres: 'json_agg() or json_object_agg()' },
  { kind: 'json_object() / json_array() / json_valid() / json()', pattern: /\bjson(?:_object|_array|_valid|_patch|_remove|_set|_insert|_type|_quote)?\s*\((?!\s*\))/gi, postgres: 'json_build_object(), json_build_array(), casts' },
  { kind: 'group_concat()', pattern: /\bgroup_concat\s*\(/gi, postgres: 'string_agg()' },
  { kind: 'IFNULL()', pattern: /\bifnull\s*\(/gi, postgres: 'COALESCE()' },
  { kind: 'iif()', pattern: /\biif\s*\(/gi, postgres: 'CASE' },
  { kind: 'total()', pattern: /\btotal\s*\(/gi, postgres: 'COALESCE(SUM(), 0)' },
  { kind: 'printf()', pattern: /\bprintf\s*\(/gi, postgres: 'format() or to_char()' },
  { kind: 'instr()', pattern: /\binstr\s*\(/gi, postgres: 'strpos()' },
  { kind: 'hex() / randomblob() / zeroblob()', pattern: /\b(?:hex|randomblob|zeroblob|unhex)\s*\(/gi, postgres: 'encode(), gen_random_bytes()' },
  { kind: 'typeof()', pattern: /\btypeof\s*\(/gi, postgres: 'pg_typeof(), or a typed column' },
  { kind: 'scalar MAX(a, b) / MIN(a, b)', pattern: /\b(?:max|min)\s*\(\s*[^(),]+(?:\([^()]*\))?\s*,\s*[^()]+(?:\([^()]*\))?\s*\)/gi, postgres: 'GREATEST() / LEAST()' },
  { kind: 'ROUND(x, places)', pattern: /\bround\s*\([^()]*(?:\([^()]*\)[^()]*)*,\s*\d+\s*\)/gi, postgres: 'ROUND() of a numeric (a cast)' },
  { kind: 'GLOB', pattern: /\bGLOB\b/g, postgres: 'a regular expression (~) or SIMILAR TO' },
  { kind: 'LIKE (case rule differs)', pattern: /\bLIKE\b/g, postgres: 'ILIKE where the match ignores case' },
  { kind: 'COLLATE NOCASE', pattern: /\bCOLLATE\s+NOCASE\b/gi, postgres: 'lower(), ILIKE or citext' },
  { kind: 'INSERT OR … / REPLACE INTO', pattern: /\bINSERT\s+OR\s+(?:IGNORE|REPLACE|ABORT|ROLLBACK|FAIL)\b|\bREPLACE\s+INTO\b/gi, postgres: 'ON CONFLICT … DO NOTHING / DO UPDATE' },
  { kind: 'rowid', pattern: /\browid\b/gi, postgres: 'an identity column' },
  { kind: 'AUTOINCREMENT', pattern: /\bAUTOINCREMENT\b/gi, postgres: 'GENERATED ALWAYS AS IDENTITY' },
  { kind: 'WITHOUT ROWID', pattern: /\bWITHOUT\s+ROWID\b/gi, postgres: 'nothing: drop it' },
  { kind: 'PRAGMA', pattern: /\bPRAGMA\b/g, postgres: 'information_schema, settings, or nothing' },
  { kind: 'sqlite_master / sqlite_schema / sqlite_sequence', pattern: /\bsqlite_(?:master|schema|sequence|temp_master)\b/gi, postgres: 'information_schema and pg_catalog' },
  { kind: 'VACUUM as written', pattern: /\bVACUUM\b/gi, postgres: 'autovacuum, VACUUM (ANALYZE)' },
  { kind: 'last_insert_rowid() / changes()', pattern: /\blast_insert_rowid\s*\(|\bchanges\s*\(\s*\)/gi, postgres: 'RETURNING, the command tag' },
  { kind: 'RAISE() in a trigger', pattern: /\bRAISE\s*\(\s*(?:ABORT|FAIL|ROLLBACK|IGNORE)\b/gi, postgres: 'a PL/pgSQL trigger function that raises' },
];

/** A call on the SQLite driver that a PostgreSQL driver has no like for, counted where the server's code makes it. */
const DRIVER_KINDS: Array<{ kind: string; pattern: RegExp; postgres: string }> = [
  { kind: 'driver: .pragma()', pattern: /\.pragma\s*\(/g, postgres: 'settings, or nothing' },
  // Named without the leading dot: the test that nothing copies the database outside its helpers reads this file too.
  { kind: 'driver: backup() / serialize()', pattern: /\.(?:backup|serialize)\s*\(/g, postgres: 'pg_dump, or a base backup' },
  { kind: 'driver: .function() / .aggregate() / .loadExtension()', pattern: /\bdb\.(?:function|aggregate|loadExtension)\s*\(/g, postgres: 'a function in the database' },
  { kind: 'driver: .pluck() / .raw() / .iterate() / .expand()', pattern: /\)\s*\.(?:pluck|raw|iterate|expand)\s*\(/g, postgres: 'shaping the rows in code' },
];

/** How much of the server reaches the database at all: what a second engine has to stand behind. Reported, not capped. */
const SEAM: Array<{ kind: string; pattern: RegExp }> = [
  { kind: 'statements prepared (.prepare)', pattern: /\.prepare\s*\(/g },
  { kind: 'scripts run (.exec)', pattern: /\bdb\.exec\s*\(/g },
  { kind: 'transactions (.transaction)', pattern: /\.transaction\s*\(/g },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.ts$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const looksLikeSql = (text: string) => /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|PRAGMA|VACUUM|WHERE|ORDER BY|GROUP BY|VALUES|COLLATE|GLOB)\b/.test(text);

/** The text of every string and template literal in a file that reads as SQL, with the line each starts on. */
function sqlIn(source: ts.SourceFile): Array<{ text: string; line: number }> {
  const found: Array<{ text: string; line: number }> = [];
  const visit = (node: ts.Node) => {
    let text: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    // A template's pieces, with a placeholder where each expression stands, so a pattern never joins words across one.
    else if (ts.isTemplateExpression(node)) text = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' x ');
    if (text !== null && looksLikeSql(text)) found.push({ text, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    // A template's expressions may hold SQL of their own (a fragment built apart): look inside them too.
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The code of a file with its strings, templates and comments blanked, so a driver call is counted where it is made. */
function codeOf(source: ts.SourceFile, text: string): string {
  const out = text.split('');
  const blank = (from: number, to: number) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = ' '; };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) blank(node.getStart() + 1, node.getEnd() - 1);
    else if (ts.isTemplateExpression(node)) { blank(node.head.getStart() + 1, node.head.getEnd() - 2); for (const s of node.templateSpans) blank(s.literal.getStart() + 1, s.literal.getEnd() - 1); }
    for (const range of ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []) blank(range.pos, range.end);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out.join('');
}

type Place = { file: string; line: number };
const places = new Map<string, Place[]>();
const note = (kind: string, file: string, line: number) => { places.set(kind, [...(places.get(kind) ?? []), { file, line }]); };
const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

for (const path of files(join(ROOT, 'server'))) {
  const file = relative(ROOT, path);
  if (HISTORY.includes(file)) continue;
  const text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const sql of sqlIn(source)) {
    for (const { kind, pattern } of SQL_KINDS) for (const m of sql.text.matchAll(pattern)) note(kind, file, sql.line + lineAt(sql.text, m.index!) - 1);
  }
  const code = codeOf(source, text);
  for (const { kind, pattern } of [...DRIVER_KINDS, ...SEAM]) for (const m of code.matchAll(pattern)) note(kind, file, lineAt(code, m.index!));
}
const schemaFile = 'server/db/schema.sql';
const schema = readFileSync(join(ROOT, schemaFile), 'utf8').replace(/--[^\n]*/g, (c) => ' '.repeat(c.length));
for (const { kind, pattern } of SQL_KINDS) for (const m of schema.matchAll(pattern)) note(kind, schemaFile, lineAt(schema, m.index!));

const kinds = [...SQL_KINDS, ...DRIVER_KINDS];
const counts: Record<string, number> = Object.fromEntries(kinds.map((k) => [k.kind, places.get(k.kind)?.length ?? 0]));
const seam: Record<string, number> = Object.fromEntries(SEAM.map((k) => [k.kind, places.get(k.kind)?.length ?? 0]));
const total = Object.values(counts).reduce((a, b) => a + b, 0);

const where = process.argv.indexOf('--where');
if (where > 0) {
  const kind = process.argv[where + 1];
  const found = places.get(kind);
  if (!found) { console.error(`No such kind, or none found: ${kind}\nKinds: ${kinds.map((k) => k.kind).join(' | ')}`); process.exit(1); }
  for (const p of found) console.log(`${p.file}:${p.line}`);
  process.exit(0);
}

if (process.argv.includes('--update')) {
  writeFileSync(BUDGET_FILE, `${JSON.stringify({ sqlite_only: counts }, null, 2)}\n`);
  console.log(`sql dialect: budgets set. ${total} SQLite-only constructs in ${Object.values(counts).filter(Boolean).length} kinds.`);
  process.exit(0);
}

const budget = JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as { sqlite_only: Record<string, number> };
const allowed = Object.values(budget.sqlite_only).reduce((a, b) => a + b, 0);
let failed = false;
for (const { kind, postgres } of kinds) {
  const n = counts[kind];
  const max = budget.sqlite_only[kind] ?? 0;
  if (n > max) {
    failed = true;
    console.error(`sql dialect: ${kind}: ${n}, over its budget of ${max}. PostgreSQL has ${postgres}. See them with: node scripts/sql-dialect.ts --where "${kind}"`);
  } else if (n < max) console.log(`sql dialect: ${kind}: ${n}, under its budget of ${max}. Lower it: node scripts/sql-dialect.ts --update`);
}
if (process.argv.includes('--report')) {
  for (const { kind, postgres } of kinds) if (counts[kind]) console.log(`${String(counts[kind]).padStart(5)}  ${kind}  →  ${postgres}`);
  for (const { kind } of SEAM) console.log(`${String(seam[kind]).padStart(5)}  ${kind}`);
}
console.log(`sql dialect: ${total} SQLite-only constructs (budget ${allowed}) behind ${seam['statements prepared (.prepare)']} prepared statements.`);
if (failed) {
  console.error('The port to PostgreSQL (ADR-0069) lowers these counts. Write the statement so both engines take it, or raise the budget on purpose in scripts/sql-dialect-budget.json.');
  process.exit(1);
}
