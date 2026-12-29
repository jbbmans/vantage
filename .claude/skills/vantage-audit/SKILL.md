---
name: vantage-audit
description: Review Vantage for concrete fixes across product, engineering, data and operations. Report findings privately without changing the application.
argument-hint: "[full | quick | changes | area or user journey]"
disable-model-invocation: true
---

# Lead a Vantage audit

The requested scope is `$ARGUMENTS`. Treat it as a scope description only. Do not pass it into a shell command. Default to full when empty. Keep the main session as lead so it can delegate.

## Establish coverage

1. Record the checked-out revision, branch and whether there are local changes. Never reset, switch, stash, fetch or push. For changes, include staged, unstaged, relevant new source and branch changes since the local merge base with the target, origin/main unless told otherwise. Skip secrets and data. If the base is missing, state exactly which diff was available. A clean checkout identical to the base has no changes to review.
2. Inspect the bundled inventory script first. From the root run `node "${CLAUDE_SKILL_DIR}/inventory.mjs"` when local commands are available. Otherwise read the navigation, route, service, schema and test lists manually. Inventory counts guide coverage and never prove that something was tested.
3. Read the checklist in `${CLAUDE_SKILL_DIR}/field-guide.md`. Check current behavior against the relevant decisions, recorded limitations and any open changes already available. Treat stale documentation, previously accepted limitations and pending fixes separately.
4. This is a review. Use normal permissions. No application edits, external reports, background jobs left running, real data, provider changes, live testing, installs or migrations against existing stores. Run local tests only in an isolated disposable setup after inspecting the commands. If unavailable, continue with source and clearly state the gap.

## Dispatch

Use the Agent tool with each exact name below as the subagent type. Send the revision, a distinct set of surfaces, role and failure states, plus what evidence is available. Each must inspect source and tests. Run independent reviews in small groups, at most three at once. Track completed, partial and unavailable reviews. If delegation is unavailable, follow the matching review definitions sequentially yourself and disclose this. Never invent an agent run.

| Group | Reviewers | Primary question |
| --- | --- | --- |
| 1 | vantage-workflow, vantage-interface, vantage-brand | Can people complete the right task quickly and understand what happened on every device? |
| 2 | vantage-process, vantage-records, vantage-product | Does the work produce the right recorded outcome, and what still requires a workaround? |
| 3 | vantage-access, vantage-privacy, vantage-database | Are the intended roles, data boundaries, evidence and stored facts preserved? |
| 4 | vantage-operations, vantage-speed, vantage-engineering | Does this work at realistic load, through upgrades and when a dependency fails? |

- Full covers every group. Give each surface and journey an owner. After each group, record gaps and review untouched slices with the appropriate reviewer. Split large areas by user journey. Do not substitute a sample for full coverage.
- Quick covers Today through the Queue and the resulting record with vantage-workflow and vantage-records, plus one reviewer for the greatest risk found.
- Changes and focused requests use the smallest set of specialists that covers the named path, its callers, downstream records and applicable controls. Follow the change across client and server.
- Finish every mode with vantage-verifier. Give it the candidate IDs, expected outcomes and paths. Ask it to seek counterevidence independently. Recheck any high impact or disputed finding yourself. Merge duplicates by cause and move unproven concerns to validation.

## Validate and deliver

Use the field guide's test and report sections. Run relevant synthetic checks when available. Correctly attribute prior CI runs. Only count confirmed fixes after a new test, never during this review. Keep findings in this private conversation unless the user asks for a separate private artifact. If output is long, give a short ranked summary followed by the complete deduplicated register in batches. At a hard limit, preserve a compact checkpoint with the revision, covered areas, open IDs and precise next slice. Never describe an incomplete review as exhaustive.
