# Procedure model

## Action, procedure, case

- **Action**: a reusable operational mechanism, such as research an award, amend a requisition,
  create an award modification, check funds, or verify an external event.
- **Procedure**: a versioned method. It states what triggers it, its objective, its authority and
  source, its limitations, and ordered steps. Each step has a kind (research, calculation, decision,
  action, external, control, verification, resolution), the fields it asks for, the decision choices,
  a condition for when it applies, the category it waits on, and help text.
- **Case**: one work item's events. The procedure reads them. It never writes them.

Procedures are code (`shared/procedures.ts`), reviewed like code, versioned, and pinned per work item.
There is deliberately no visual workflow designer. Shared actions will be factored out only when two
real SOPs demonstrate the reuse.

## How an SOP becomes a procedure

For each SOP, write down, before any code:

trigger · objective · financial meaning · starting identifiers · authoritative observations ·
derived values · decisions · branches · reusable actions · manual authoritative actions ·
administrative prerequisites · control checks · waiting states · verification events ·
resolution criteria · configurable parameters · human judgment · safe automation · unresolved questions

Record its source, owner, scope, authority level, version, effective date, supersession and review
status. Authority levels, from strongest to weakest:
1. current official DoD/USMC policy
2. official system guidance (for example, DAI)
3. approved local SOP
4. validated SME workflow
5. an SME walkthrough, not yet validated
6. a historical case
7. AI inference

Local or system guidance cannot override governing policy. A historical case or an AI suggestion is
never presented as an approved procedure. Material behind CAC-gated sites that could not be read is
recorded as not reviewed.

## The 2-Way UMT reference (v0.1.0)

| Field | Value |
|---|---|
| Trigger | `2WAY PO MATCH PO open Qty [value] is less than the DCAS qty [value]` |
| Objective | Get the award to cover what was invoiced so the unmatched transaction clears, with every figure and decision on the record |
| Authority | SME walkthrough, not yet validated |
| Source | One SME walkthrough of a synthetic case |
| Limitations | Single-line synthetic case only; not validated for multi-line awards, partial invoices, zero or downward adjustments, or other UMT types; sufficiency comparison not encoded; screen paths undocumented |

Steps:
1. Identify the item: document number and UMT source amount. The amount comes from the imported sheet when present.
2. Research the award and invoices.
3. Record the requisition funding.
4. Calculate the candidate adjustment.
5. Decide on requisition funding: amend first, sufficient, or refer for review. The analyst gives a rationale.
6. Amend the requisition. Only if step 5 chose to amend.
7. Record that the amendment was approved and is effective. Approved and effective are separate observations.
8. Prepare the award modification.
9. Record the funds check. Submission waits on a PASSED result.
10. Submit the modification.
11. Record that the modification was approved and posted.
12. Verify the invoice posted, with a reference.
13. Verify the UMT cleared, with a reference.
14. Resolve.

**Candidate arithmetic:**
- invoice total = sum of the observed invoices. Two observations naming the same invoice reference are
  one invoice, and the later reading is used. Unreferenced observations each count. See Q-15.
- target award = invoice total + UMT amount
- adjustment = target award − current award

Reference check, with synthetic values:
- invoices $45,000.00 + $44,725.00 = $89,725.00
- target award = $89,725.00 + $4,300.00 = $94,025.00
- adjustment = $94,025.00 − $91,250.00 = **+$2,775.00**

This is covered by `tests/server/cases.test.ts` and `tests/browser/22-demo.spec.ts`.

In v0.1.0 and v0.2.0 the funding call is the analyst's own comparison, with a written reason. v0.3.0
makes it on the figures (below).

## The 2-Way UMT as validated (v0.3.0)

The walkthrough with the open questions about it answered (`SME_QUESTIONS.md`, Q-01 to Q-15) by the
product owner, a serving Financial Management Resource Analyst (3451), on 2026-12-08 and 2026-12-09.

| Field | Value |
|---|---|
| Authority | Validated SME workflow. Not an approved command SOP, and not policy: either overrides it |
| Validated by | The product owner, a serving Financial Management Resource Analyst (3451), 2026-12-09 |
| Applies to | Any Marine Corps shop working unmatched transactions in DAI |
| Limitations | One award line to a case. Screen paths are left out on purpose. Which DAI indicator shows an amendment effective or a modification posted is not recorded. Other UMT types have their own procedure |

What changed from v0.2.0, each where the answer is a rule and not only help text:

1. **One line to a case** (Q-03). The PO line the message names, and whether it is a supply line
   (quantities are units) or a service line (quantities are dollars), can be recorded (Q-02).
2. **Every invoice billed counts** (Q-04). An invoice billed and not yet posted is recorded under its
   own field. It is in the invoice total, is named "not yet posted" among the inputs, and the
   calculation carries the pending amount and count. The arithmetic is unchanged.
3. **An invoice is identified by its number within one award** (Q-15). On a case, two readings with
   the same number are one invoice and the later stands, so a pending invoice read again as posted
   counts once, as posted.
4. **The funding decision is made on the figures** (Q-01, Q-05; `fundingTest`). It reads the newest
   calculation that still stands and the latest reading of the requisition's unobligated balance:
   - adjustment zero or downward: only "refer for review" can be recorded;
   - balance at least the increase: "funding is sufficient" is open;
   - balance short of the increase: "sufficient" is refused, and the requisition is amended first.

   Referring for review is always open, figures or none. Amending is open on any increase. The decision
   stores the figures it rested on, and one the figures later stop supporting shows as needing
   attention.
5. **Only a PASSED funds check permits submission** (Q-11). `gate: 'funds_check_passed'`: a WARNING is
   refused as a failure is, with or without an acknowledgement.
6. **Approved is not effective, and approved is not posted** (Q-07, Q-08). As before: separate
   observations, and the step is done only on the second.
7. **Cleared is two things, after a third** (Q-09, Q-10). The case resolves when the line is verified
   gone from the next UMT report (`resolvesOn`), the payment is verified matched in DAI and the invoice
   is verified posted (`resolveNeeds`). Each takes a reference.
8. **The contracting office assigns modification numbers** (Q-06). Help text; the reference stays free.

Steps: identify, research the award and invoices, record the unobligated requisition balance,
calculate, decide on funding, amend the requisition and see it effective (only when amending), prepare
the modification, record the funds check, submit, see it posted, match the payment (NON-1081), verify
the invoice posted, verify the payment shows matched, verify the line is gone from the next UMT
report, resolve. By default a second person resolves (ADR-0062).

Reference check, with the synthetic values above and a balance of $1,500.00: the increase is $2,775.00,
the balance is $1,275.00 short, so "sufficient" is refused and the requisition is amended first. With a
balance of $2,775.00 it is sufficient to the cent. Covered by `tests/server/cases.test.ts`.

## Versions, pinning and migration

A case is pinned to the procedure version current when it was applied (`work_items.procedure_version`).
A newer published version never silently changes a case in progress: the case page offers "Move this
case to vX", and the move is an attributed `procedure_applied` event with `from_version`. A case pinned
to a version the running build does not have is shown as such and refuses procedure writes (questions,
findings and notes are still accepted) until somebody moves it on the record.

The 2-Way UMT procedure is at **v0.3.0**. v0.2.0 added "Match the payment to the award (NON-1081)"
before the invoice verification, following the reference's rule that NON-1081 UMTs are the FMRA's to
research and correct while 1081 UMTs belong to DFAS-Cleveland. v0.3.0 is the validated workflow above.
All three versions stay published: a case on v0.1.0 or v0.2.0 keeps that version's steps, its gate
(which takes an acknowledged WARNING) and its own funding call until it is moved, and moving it is an
attributed event, never automatic.

## Step mechanics added for the FMRA procedures

- **Conditional steps.** `onlyWhen: { decision, choices }` keeps a branch out of the way until its
  decision is made; the checklist shows it as "depends on a decision" rather than "to do".
- **Evidence gates.** `requires: { check, message }` on a decision or action: the server answers 409
  `evidence_required` until that check is verified, and the case page shows the gate, with a link to the
  step that satisfies it, before anybody tries. `gate: 'funds_check'` does the same for a PASSED funds
  check.
- **Prepare-only actions.** `prepareOnly` actions are recorded as prepared; submission happens in the
  authoritative system and is observed by a later external step.
- **Observing several steps.** An external step can observe whichever of several prepared actions was
  actually taken (`observes.steps`).
- **Fields.** `options` (a closed list, validated on the server), `quantity`, `optional`, and
  `allowNotShown`, which records "the report shows a dash" as its own fact rather than as zero.
- **Responsibility.** Each step can name the role that performs it (P2P Inquiry, Funds Manager,
  Financial Manager, …) from `shared/fmra/roles.ts`; research access never implies the authority to
  create an award, a receipt or a payment correction.
- **Resolution.** `resolvesOn` lists the verifications any one of which resolves the case; resolving
  without one is refused. `resolveNeeds` lists verifications that must every one stand as well. Where a
  second person resolves (ADR-0062), whoever verified the `resolvesOn` check is refused.
- **A strict control.** `gate: 'funds_check_passed'` takes a PASSED funds check and nothing else.
  `gate: 'funds_check'` also lets a WARNING through with a written acknowledgement.
- **Decisions the figures settle.** `rule` on a decision names a rule (`umt2way_funding`) that says
  which choices the figures on the case leave open. The server refuses the others (`409
  decision_not_supported`, or `evidence_required` while a figure is missing) and the case page shows the
  comparison before anybody chooses.
- **Fields that repeat or stand in.** `again` keeps a field open for another reading with its own
  reference; `alsoMetBy` lets a reading under one field meet another (an invoice is recorded as posted
  or as pending).
- **What a procedure says about itself.** `validated_by` and `reviewed` (who validated it, by role, and
  when), `applies` (whose work it describes) and `screenPaths: 'left_out'` (paths omitted on purpose).
- **Formulas.** Calculations name their formula (`umt2way_award_adjustment`, `lifecycle_residual`,
  `umt_award_shortfall`). A calculation is a snapshot: once an input is corrected or a newer reading of
  one is recorded, the server marks it stale with the reason.

## The FMRA procedures (v1.0.0, training reference)

Authority level: the FMRAC training reference, recorded as `training_reference` and labelled "formal
training reference, not verified against current policy" wherever it shows. Screen paths are left
undocumented until an SME confirms them.

| Key | Short | Trigger | Resolves on |
|---|---|---|---|
| `ocmt_research` | OCMT | Commitment exceeds obligation | condition cleared, or requirement shown valid |
| `udou_research` | UDOU | Obligation exceeds delivered | condition cleared, or balance validated |
| `dou_research` | DOU | Delivered exceeds paid | condition cleared, or balance validated |
| `oto_research` | OTO | Travel obligated but not paid | condition cleared, or balance validated |
| `umt_four_stage` | UMT | An unmatched transaction on the UMT report | transaction posted |
| `invoice_hold` | Hold | An invoice held in a 2- or 3-way match | condition cleared |
| `feeder_reject` | Reject | A BFS reject of a DTS or GCSS-MC transaction | condition cleared |
| `interface_error` | Interface | A transaction that did not cross an interface | condition cleared |

Each begins with research (the lifecycle figures, seeded from an import when mapped), a decision on the
cause the evidence supports (with the reference's cause list as choices), the correction for that
cause, and a verification with a reference. The decision on a DOU cause, for example, requires the
payment evidence to have been reviewed first.

Covered by `tests/server/fmraProcedures.test.ts` and `tests/server/fmra.test.ts`.

## What is left of an obligation (v1.0.0, validated SME workflows)

Three procedures the reference does not teach, drafted from DoD FMR Volume 3, Chapter 8 (August
2023), the FAR and MARADMIN 359/25, and validated by the product owner, a serving Financial Management
Resource Analyst (3451), on 2026-12-09 (`shared/obligationProcedures.ts`, family
`obligation_lifecycle`). Screen paths are left out on purpose. Each starts from the lifecycle figures.

| Key | Short | Trigger | Resolves on |
|---|---|---|---|
| `ulo_deobligation` | De-obligation | Part or all of an unliquidated obligation is no longer needed | the obligation verified reduced, with the amount substantiated |
| `partial_liquidation` | Partial liquidation | A payment for less than the obligation | the balance cleared, or validated as still owed |
| `award_closeout` | Closeout | Everything on an award is delivered and paid | nothing still open, with delivery and payment, no open exceptions and the requisition released each verified |

- **De-obligation** (FMR 3-8, 16.8). The amount and the day it was identified are recorded, the amount
  is substantiated (never below what is still owed), and the route follows the kind of obligation: the
  contracting officer's modification (16.8.2), the performing agency's amended acceptance (16.8.5), or
  for travel, after documented attempts to reach the traveler or written consent (16.8.3), through DTS
  and by hand in DAI only case by case (MARADMIN 359/25). Each route's submission is refused until its
  prerequisite is verified. The FMR's two 10-day clocks are stated in the help, not tracked.
- **Partial liquidation** (FMR 3-8, 8.3.2 and 16). The balance is still owed (validated, with a date to
  look again), excess (de-obligated once nothing more will be billed, as a case of its own), or a
  payment that posted elsewhere (worked as a UMT, as a case of its own).
- **Award closeout**, the product owner's six steps: everything delivered, accepted and paid;
  obligated minus paid is the excess (formula `closeout_excess`, which also shows what the requisition
  holds above the obligation); UMTs, invoice holds and claims cleared; contracting closes out and
  de-obligates the excess, or for a MIPR the performing agency's final bill (FAR 4.804-1, 4.804-5,
  DFARS PGI 204.804); what is left on the requisition released; nothing still open. Closeout is refused
  until no exception is open, and the case resolves only when each of those is verified.

Every procedure version is checked whole by one test: a condition names a real decision and choice, a
prerequisite and a resolution name a check some step verifies, and a validated workflow names its
validator by role (`tests/server/fmraProcedures.test.ts`).
