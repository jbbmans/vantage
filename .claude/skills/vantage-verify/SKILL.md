---
name: vantage-verify
description: Recheck a Vantage finding or proposed fix with independent evidence and a regression test plan.
argument-hint: "[finding ID, change, or behavior to verify]"
disable-model-invocation: true
---

# Recheck a finding

Use `$ARGUMENTS` as a description, never as a command. Resolve the finding from this conversation, the supplied patch or the current diff. If an ID has no supporting text, request the original finding and avoid guessing. Record the revision and pre-existing changes. Leave files and remote systems alone.

1. State the expected behavior and an input that would expose a regression. Verify the intended rule against current decisions. Identify the changed path and an adjacent path that should stay unchanged.
2. Ask vantage-verifier to trace the claim independently and one relevant specialist to review side effects. Use the exact names in the Agent tool. When unavailable, perform a separate manual pass, reporting that limitation.
3. Review the nearest test and its fixture. In an isolated checkout with dependencies ready, run the narrowest existing test with synthetic data. Inspect scripts first. For a UI change check both phone and desktop, focus and error recovery. For records compare dates, amounts, attribution and visibility on reload. For database changes require isolated new and upgrade evidence. Do not switch revisions, use real stores or run maintenance. Use available prior output for the baseline or mark it missing.
4. Report one verdict per ID with evidence, tests actually run and missing checks. Use verified fixed only with a reproduced baseline or equivalent failing regression evidence, a passing current run and preserved adjacent behavior. Other verdicts are still present, partial, unverified, duplicate or by design. Give a decisive next test for each open item. No automatic edits, publication, merge or deployment.
