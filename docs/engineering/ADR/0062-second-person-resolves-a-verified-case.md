# ADR-0062 · A second person resolves a verified case, unless the Unit Instance says otherwise

**Status:** accepted · **Date:** 2026-12-09 · **Builds on:** [ADR-0012](0012-unit-manager-console.md) (what a Unit
Instance configures for itself), [ADR-0031](0031-workflow-messages-and-notices.md) (verification required, and return for
correction), [ADR-0040](0040-security-fixes-for-later-features.md) (closing a case is in the audit trail)

## Context

A case that follows a procedure resolves on evidence: its outcome is verified, with a reference, and then it is
resolved. Nothing separated the two. The analyst who recorded "the line is gone from the report" could resolve the case
a second later, and the history showed a verification and a resolution with nothing to say they were one person's word.
The audit of 2026-12 recorded this as FIN-003, and the open question behind it as Q-13 (`docs/domain/SME_QUESTIONS.md`).

DoD FMR Volume 3, Chapter 8 (paragraph 15.4 in the August 2023 edition) separates duties so that no one person controls
every step of a financial transaction. It does not name a research case in a tracking tool, so the rule here is the
product owner's decision, made as a serving Financial Management Resource Analyst (3451) on 2026-12-09: a Unit Instance
setting, a second person by default, and a case resolved by its own verifier always labelled.

## Decision

1. **Whoever verified the outcome does not also resolve it.** The outcome is the check the resolution rests on
   (`resolvesOn`), and its verifier is whoever recorded the verified result that stands: a correction or a later check
   by somebody else makes that person the verifier (`outcomeVerifier`, `shared/procedures.ts`). The verifier's attempt
   to resolve is refused `403 second_person_required`, through the stage change and through the generic edit alike
   (`assertMayResolveCase`). Anyone else who may resolve work in the unit closes it. Two people are therefore always
   involved, and a section of two can work every case.
2. **It is a Unit Instance setting, on by default.** `work.resolveBySecondPerson` (`shared/unitConfig.ts`). Anything but
   a stored `false` is on. A Unit Manager turns it off in the console (Work and reports); the change is in the setting's
   history and in the audit trail (`unit_settings_updated`). A configuration file carries the setting, and a file that
   turns it off says so on a line of its own in the import plan; a file that does not mention it leaves it alone.
3. **A self-resolved case always says so.** Where the same person may resolve, the resolution is written to the case's
   sealed history as `self_resolved`, and the audit entry reads "resolved by the person who verified its outcome".
   The label on the case is read from the history, never from the setting: the case page, the case diagnosis and the
   API (`case.resolution.self_resolved`) say so for a case resolved before this rule existed, and turning the setting
   back on does not unsay it. Reopened and resolved by somebody else, it stops being self-resolved.
4. **Only work a unit shares.** Work on one person's own list cannot be opened by anybody else, so there is no second
   person to ask. Its owner resolves it, and it is labelled as any self-resolved case is.
5. **The case page says it before the click.** The reader who verified the outcome sees why Resolve is not theirs, on
   the resolution step and in the stage dialog (`case.resolution.second_person`).

## Consequences

- The demo's seeded cases are resolved by the section lead, having been verified by the analyst who worked them.
- Credit follows what each person did: the analyst is credited with the verification, the second person with the
  resolution (`shared/record.ts`).
- A unit with one person who may resolve work cannot close a case that person verified. It hands the verification to
  somebody else, gives a second person the permission, or turns the setting off and accepts the label.

## Not done

- Reports and lists do not yet count self-resolved cases. The label is on the case, its history, its diagnosis and the
  audit trail.
- The rule covers the resolution. It does not stop one person from recording every other step of a case.

## Verification

`tests/server/cases.test.ts`: "whoever verified a case’s outcome does not also resolve it: a second person does", "a
Unit Instance may let the same person resolve, and the case then says so for good", "work on one person’s own list has
no second person to ask: its owner resolves it, and it says so". `tests/server/unitManagerConsole.test.ts`: "who
resolves a verified case is a Unit Instance setting: on unless a Unit Manager turns it off, kept in its history, and a
file that turns it off says so".
