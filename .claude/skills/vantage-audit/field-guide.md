# Vantage field guide

## Cover the work

Build a coverage table by surface, role, path or state, reviewer and evidence level. Use the current inventory as the starting list. Include screens off the menu, direct links, notifications, dialogs, import and export paths, empty cases, interrupted work and recovery.

| Journey | Synthetic scenario | Check the outcome |
| --- | --- | --- |
| Arrival | New and returning user, setup, sign-in, idle expiry, update in progress | Correct audience and return path, intelligible retry, clear pending work |
| Today | Overdue, review requested, waiting, due soon and missing data | Counts match the opened list in the reader's calendar and selected unit |
| Spreadsheet | Blank or duplicate headings, signed dollars, dates, a totals row, reimport and a corrected row | Preview agrees with import. Source survives. No duplicate work or credit |
| Queue | More than 200 rows, keyboard claim, phone preview, filters, back, bulk partial result | Focus and scope survive. No stale action. Rejected rows remain actionable |
| Financial case | UMT or OCMT, two analysts, handoff, wait, corrected evidence, verification | History, ownership, the calculation and resulting record agree |
| Log activity | One offline entry, a retry, a conflicting change, reconnect and user switch | No loss or double count. Show the difference between saved, pending and refused |
| Personnel | Roster change, billet assignment, move or transfer, expiry and separate instances | Role, menu, console and data agree. Use written policy and local tests |
| Career and duty | Duty review, policy date, training evidence, award, goal and counseling | Correct historical version, acknowledgement, visibility and effective date |
| Reporting | JEPES or FITREP draft, edited evidence, Analysis, PDF and CSV | Source and export agree by period, cents, authorship and sharing |
| Communication | Correspondence, task question, notification, help and search | One clear action, correct return destination and no duplicate work |
| Operations | Draft settings, branding, module switch, local restart, failed job or interrupted upgrade | Clear recovery, intact data and observable status on both deployment profiles |

For visual work request synthetic renders of the specific issue. Inspect 320 and 390 px phones, 768 px tablet, 1280 px desktop and 1366 px laptop where relevant. Compare light and dark, zoom, keyboard, reduced motion and narrow tables. A source trace cannot establish the rendered result.

## Tests for the lead

Verify package.json and the test setup before executing. Use a disposable checkout with the documented Node version, installed dependencies, synthetic data, no live integrations and no secrets. Skip commands that could touch personal or shared systems. No raw database reads or operator scripts. Build output, local test databases and screenshots stay in the disposable workspace.

- For a fast starting point use `node --test tests/server/today.test.ts tests/server/workColumns.test.ts tests/server/teamConsole.test.ts`. Select other suites by the finding.
- For the queue use `npm run test:browser -- tests/browser/85-queue-flow.spec.ts tests/browser/86-speed-and-assign.spec.ts`. Check the build step and Playwright projects. The mobile project selects mobile.spec.ts. A desktop project can also run a phone-sized viewport.
- For broad validation use `npm run check` and `npm run test:browser` if resources permit. Keep the full browser run separate from the server checks. Read the current budgets in scripts/perf-budget.json before drawing speed conclusions.
- For failed setup, distinguish a missing dependency or browser from a failing assertion. Record the revision, check name, run or skip, evidence and remaining uncertainty. Never relax a gate to make it pass.

## Deliver a fix list

Lead with the most consequential example for a Marine and the three best next changes, or fewer when justified. State which agents ran, actual test outcomes and coverage gaps. Keep a separate table for documented controls and missing assurance evidence. Handle sensitive details privately per SECURITY.md.

| ID | Priority | Role and trigger | Expected vs observed | File and line | Cause and smallest fix | Regression check | Effort and confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |

Use P0 for confirmed immediate release blockers such as widespread irreversible loss. P1 means a core job fails or produces wrong records. P2 covers recoverable friction or a frequent workaround. P3 covers limited polish. Weigh reach, frequency, severity, evidence and reversibility. Estimate effort by scope. Small means a local change with a test, medium crosses a boundary, large affects a migration or several workflows. Do not manufacture numerical savings.

Keep supported defects, unverified risks, intentional decisions, pending work and opportunities in separate lists. For features include the present workaround, user value, smallest useful version and success measure. Preserve IDs when reviewing again. End with a sequenced plan that groups related fixes, identifies prerequisites, names the acceptance check and flags any decision requiring an owner. Show both reviewed and unreviewed scope, including paths skipped for missing evidence.
