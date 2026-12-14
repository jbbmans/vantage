# ADR-0073 · A diagnosis says how sure it is, names the kind of action, and learns from what people say about it

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0022](0022-case-diagnoser.md) (the case diagnoser),
[ADR-0008](0008-unit-instance-data-isolation.md) (Unit Instance isolation), [ADR-0041](0041-verified-backups-and-safer-upgrades.md)
(frozen databases), [ADR-0069](0069-postgresql-port-measured.md) (the PostgreSQL port, measured)

## Context

The redesign specification's part 4 asks that each issue the diagnoser finds carry the problem, the relevant
information, the root cause, the evidence, a confidence level, the corrective action, the supporting documents it needs,
its downstream financial effects and how it is verified. The action is one of a fixed set: research, reconciliation,
requisition amendment, award modification, document correction, additional documentation, coordination or escalation.
No action is recommended unless the information supports it. The diagnoser should record whether each recommendation
was accepted, rejected or corrected, "without treating unverified user feedback as authoritative policy".

`case_diagnosis 1.0.0` (ADR-0022) had most of that shape: ten fixed sections, five statement labels, a source on every
recommendation and a ladder that keeps inference last. It did not say how sure it was, did not name the kind of an
action, had no place for the documents a correction needs or what a correction reaches downstream, and kept nothing of
what people thought of its recommendations.

## Decision

### 1. The fixed set of actions (`shared/caseActions.ts`)

`ACTION_KINDS` holds the eight kinds, each with a label and a one-line meaning. Every action step of every procedure
maps to exactly one kind in `STEP_ACTION` (33 steps today) and, where the training reference's key supporting documents
apply, to a document group: request, receipt or payment. A test fails when a procedure gains a step with no kind. Each
corrective recommendation carries its kind (`Statement.action`), shown as a badge beside it.

### 2. Two more sections

`Supporting documents` follows Corrective action, and `Downstream effects` follows Approvals, so a diagnosis has twelve
sections. Until the cause is decided, the documents are an unknown: the cause decides the correction, and the correction
decides the documents. Once it is decided, each document group the applicable steps touch is stated with the FMRAC's
evidence rule (12.3), with the method's key supporting documents and with the retention of the correction and its
verification (6.3). Downstream effects are derived: what the condition leaves in the ULO and commitment balances (8.2),
what an abnormal condition costs while it stands (10.1), and, where the correction amends, modifies or corrects a
record, an unknown that names what else the correction reaches. Both sections are written by the engine alone: guidance
on file cannot yet address them (see Limits).

### 3. Confidence, with its reasons

Every diagnosis has a confidence of high, moderate or low, and the reasons for it in words.

- **Low** when nothing names the issue, or only the words on the case suggest it.
- **High** only when the issue was read from an applied procedure or the report's exact error, the cause is decided,
  nothing the diagnosis asks for is unknown, and a source of rank 4 or better (a validated SME workflow, a command SOP,
  official system guidance or official policy) speaks to it.
- **Moderate** otherwise.

The reasons name the reading, the state of the cause (decided, referred, one left by the figures, several possible),
how many things are unknown and the strongest source. Feedback from earlier cases (section 5) never raises confidence.

### 4. The next action

`next` names the kinds of action the evidence supports now, with why: research while the issue is only a lead or the
cause is undecided; escalation when the cause is referred for review; none for a valid open balance, or when every
corrective step is on the record and only verification is left; otherwise the kinds of the open corrective steps. A
closed case has none. This is the "do not recommend an action unless the information supports it" rule in one place.

### 5. Feedback on each recommendation (`diagnosis_feedback`, migration 051)

**Who.** A person who works the case gives it: whoever holds it, or anyone allowed to work its unit's cases, on a case
shared with its unit. A reader who does not work the case is told why (403); anyone who cannot read it is told it does
not exist (404).

**What.** Accepted, rejected or corrected. A rejection may say why; a correction must say what the recommendation should
have said, in up to 1,000 characters. Each recommendation has a stable key, the same on any case: an FNV-1a hash of its
source's authority, any guidance id and its text, under its section. The row keeps the key, the section, the text and
source as they stood, and the engine version. Feedback on a recommendation the diagnosis does not hold now is refused
(409), and so is feedback on the issue type's own lead.

**Kept.** The table is append-only. A trigger refuses any change to what was given; the one column set later is the
guidance a correction was put on file as, and only once. Rows are never deleted outside the demonstration database.
Boundary triggers keep a row, its case and its guidance in one Unit Instance. A person's latest word on a recommendation
of a case is one row: each is recorded later than the one before (a unique index holds it), and giving it again
replaces it in every count.

**Audited.** `diagnosis_feedback` names the verdict, the section and the source. The person's words stay on the record,
not in the trail.

**Reaching the next case.** The next case of the same issue type in the same Unit Instance is drawn with what people
said on the others: shared unit cases, not deleted, whose feedback is not on file. The counts sit beside the
recommendation ("On earlier cases like this one: 2 accepted, 1 corrected."). The two most recent corrections are added
as recommendations of their own, with the source **Feedback on an earlier case, not validated**, rank 8: below the
SME walkthrough (7) and above inference, which moves to 9 (the AI draft to 10). A correction's words reach only a
reader who may open the case it was given on, and cite that case with a link; from any other case only the counts
arrive. A lead from feedback cannot itself be answered.

**Never policy.** Repetition does not raise the rank: a hundred people saying the same thing is still rank 8, with the
caution "What a person said on one earlier case. A lead to check, never policy, however often it is said." The only way
up is section 6.

### 6. A Unit Manager puts a correction on file

The console's Case guidance page gains **What people said about the diagnosis**: each recommendation with its counts and
what people wrote, newest first, with the case's title where the manager may open it. **Put on file** opens the existing
guidance dialog filled in as an approved command SOP (rank 3) for that issue type and section, with the correction's
words. The manager adds the citation and who approved it and confirms it as any guidance is confirmed; in one
transaction the guidance is written and the feedback linked to it. Linked feedback stops reaching cases, and the SOP
speaks instead, with its own rank. A note already on file cannot be put on file again (409).

### 7. The AI brief carries both

The `case_brief` evidence now includes the confidence with its reasons and the next action, so a draft claims no more
than the rules do.

### 8. The queue, from the financial workflow review

Three pieces of the November review (pull request 87) that main still lacked:

- The Stage column sorts in the lifecycle's order (not started, researching, ready for action, submitted, waiting,
  blocked, verification required, resolved, not applicable), not the alphabet's. A case recorded before stages were
  kept sorts by the stage its state stands for.
- "You hold N" in the queue's heading is counted by the server across every case the filters find, not only the page
  on screen (`held_by_me`).
- The queue's diagnosis summaries look up their source files and imports in one query each, not one per row.

## Consequences

- The engine is `case_diagnosis 1.1.0`. Its sections, labels and ladder are listed in `shared/diagnosisTerms.ts` and
  `shared/procedureTypes.ts`; the case page, the console and the AI brief read them from there.
- `diagnosis_feedback` is declared in the privacy inventory, the record kinds and the export lane, and its audit action
  in the catalog. A database frozen from main before migration 051 (`main-77ba4e8.db`) joins the fixtures, and schema 51
  is recorded in the ledger.
- Two trigger raises join the SQLite-only count (ADR-0069): the guard on what was given and the guard on removal, as
  every append-only table has. The budget rises from 41 to 43 for them, on purpose.

## Limits

- Guidance on file cannot yet address Supporting documents or Downstream effects: the `case_guidance` table's check
  lists the ten older sections, and widening it means rebuilding the table in a migration of its own.
- The documents section says what a correction needs. It does not check what is attached to the case.
- Feedback is kept for cases shared with a unit; a private case cannot give it.
- A recommendation whose wording changes starts a new key, so feedback given on the old wording stops reaching cases.
- Counts are by Unit Instance and issue type, and are not weighed by who gave them. A Unit Manager's decision to put a
  correction on file is the only weight a person's word carries.

## Verification

- `tests/server/caseDiagnosisEngine.test.ts`: every action step has a kind; confidence and the next action across
  issue readings and causes; the high-confidence rule; the documents and downstream sections; feedback signals as
  counts and leads.
- `tests/server/caseDiagnosis.test.ts`: who may give feedback and who is told the case does not exist; stale keys and
  empty corrections refused; the audit entry without the words; the next case's counts and its rank-8 lead; the
  console's summary; putting a correction on file, once, and the SOP replacing the lead; the triggers; no boundary
  violation; a second word recorded after the first.
- `tests/server/workbench.test.ts`: the Stage column's order, and the held count across pages and filters.
- `tests/browser/45-case-diagnosis.spec.ts`: confidence and next action on the case; accept, correct and reject; the
  lead on the next case and its link; putting the correction on file from the console; accessibility and a phone's
  width.
