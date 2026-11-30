/**
 * The performance harness: every scenario in tests/server/perfHarness.ts against its budget in scripts/perf-budget.json,
 * and each built document's first load against its bundle budget. Exits 1 when anything is over.
 *
 *   node scripts/perf.ts                      every scenario, then the bundles (run npm run build first)
 *   node scripts/perf.ts unit-metrics         one scenario by name
 *   node scripts/perf.ts --runs 9             the median of nine runs (default five)
 *   node scripts/perf.ts --json               the figures as JSON
 */
import { SCENARIOS, BUNDLE_DOCUMENTS, built, firstLoad, limitFor, readBudget, type Measurement } from '../tests/server/perfHarness.ts';

process.env.NODE_ENV = 'test';
const args = process.argv.slice(2);
const runsAt = args.indexOf('--runs');
const runs = runsAt >= 0 ? Math.max(1, Number(args[runsAt + 1]) || 5) : 5;
const json = args.includes('--json');
const named = args.filter((a, i) => !a.startsWith('--') && (runsAt < 0 || i !== runsAt + 1));
const budget = readBudget();
const chosen = named.length ? SCENARIOS.filter((s) => named.includes(s.name)) : SCENARIOS;
if (named.length && chosen.length !== named.length) {
  console.error(`Unknown scenario. Known: ${SCENARIOS.map((s) => s.name).join(', ')}`);
  process.exit(2);
}

const results: Record<string, Measurement & { over: string[] }> = {};
let over = 0;
for (const scenario of chosen) {
  const limit = limitFor(budget, scenario);
  if (!limit) { console.error(`${scenario.name} has no budget in scripts/perf-budget.json`); process.exit(2); }
  const m = await scenario.run({ runs });
  const breaches = (['ms', 'statements', 'stallMs'] as const).filter((k) => limit[k] !== undefined && m[k] > limit[k]!);
  results[scenario.name] = { ...m, over: breaches };
  over += breaches.length;
  if (!json) {
    const cell = (k: 'ms' | 'statements' | 'stallMs', unit: string) => `${k} ${m[k]}${unit}${limit[k] !== undefined ? ` / ${limit[k]}${unit}` : ''}${breaches.includes(k) ? ' OVER' : ''}`;
    console.log(`${breaches.length ? '✘' : '✓'} ${scenario.name.padEnd(24)} ${cell('ms', ' ms')}   ${cell('statements', '')}   ${cell('stallMs', ' ms')}   (${scenario.what})`);
  }
}

const bundles: Record<string, { js: number; css: number; over: string[] }> = {};
if (!named.length) {
  if (!built()) { console.error('Run npm run build first: the bundle budget reads dist/.'); process.exit(2); }
  for (const document of BUNDLE_DOCUMENTS) {
    const size = firstLoad(document);
    const limit = budget.bundles[document];
    const breaches = (['js', 'css'] as const).filter((k) => size[k] > limit[k]);
    bundles[document] = { js: size.js, css: size.css, over: breaches };
    over += breaches.length;
    if (!json) {
      const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
      console.log(`${breaches.length ? '✘' : '✓'} bundle ${document.padEnd(17)} js ${kb(size.js)} / ${kb(limit.js)}${breaches.includes('js') ? ' OVER' : ''}   css ${kb(size.css)} / ${kb(limit.css)}${breaches.includes('css') ? ' OVER' : ''}   (gzipped first load, ${size.files.length} files)`);
    }
  }
}

if (json) console.log(JSON.stringify({ runs, scenarios: results, bundles }, null, 2));
process.exit(over ? 1 : 0);
