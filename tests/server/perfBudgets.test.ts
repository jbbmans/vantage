/**
 * The performance budgets (ADR-0056), in the server suite: every scenario of the harness within its budget in
 * scripts/perf-budget.json, and every document's first load within its bundle budget. `node scripts/perf.ts` prints the
 * same figures against the same budgets. Statement budgets are exact ceilings; time and stall budgets leave room for a
 * slower machine and still sit far below what the code did before.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, accountImport, sheetImport, BUNDLE_DOCUMENTS, built, firstLoad, limitFor, readBudget } from './perfHarness.ts';

const budget = readBudget();

test('every scenario has a budget, and every budget a scenario', () => {
  assert.deepEqual(Object.keys(budget.scenarios).sort(), SCENARIOS.map((s) => s.name).sort());
  assert.deepEqual(Object.keys(budget.bundles).sort(), [...BUNDLE_DOCUMENTS].sort());
});

for (const scenario of SCENARIOS) {
  // Five hundred accounts are half a minute of hashing; the suite imports forty, against the same stall budget (how long
  // the loop is held, not how long the import takes) and the statements the budget allows forty rows.
  // The largest sheet holds the loop for some ten seconds; the suite imports three hundred rows of it, held to exactly
  // the statements three hundred rows run. How long the full sheet holds the loop is measured by scripts/perf.ts alone.
  const run = scenario.name === 'account-import' ? accountImport(40) : scenario.name === 'sheet-import' ? sheetImport(300) : scenario;
  test(`${scenario.name} stays within its budget: ${run.what}`, async () => {
    const limit = limitFor(budget, run)!;
    const measured = await run.run({ runs: 3 });
    for (const key of ['statements', 'stallMs', 'ms'] as const) {
      if (limit[key] !== undefined) assert.ok(measured[key] <= limit[key]!, `${key} was ${measured[key]}, over its budget of ${limit[key]}`);
    }
  });
}

test('every document\'s first load stays within its bundle budget', { skip: !built() && 'needs npm run build' }, () => {
  for (const document of BUNDLE_DOCUMENTS) {
    const size = firstLoad(document);
    const limit = budget.bundles[document];
    assert.ok(size.js <= limit.js, `${document}: ${size.js} bytes of gzipped script, over its budget of ${limit.js}`);
    assert.ok(size.css <= limit.css, `${document}: ${size.css} bytes of gzipped styles, over its budget of ${limit.css}`);
  }
});
