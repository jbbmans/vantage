# Financial lifecycle

What Vantage models, what it deliberately does not, and the distinctions it enforces. Terminology
here is the conceptual shape used by the product. Current official terminology and system-specific
behavior must be verified against governing policy (DoD FMR, USMC guidance, DAI desk guides) before
any rule depends on it. See `SME_QUESTIONS.md`.

## Conceptual stages of a dollar

commitment → obligation → expense/accrual → invoice/expenditure → payment/liquidation

These are separate facts. Vantage never treats them as interchangeable and never assumes that every
transaction follows this line in order. A work item can concern any one of them. Its observations say
which.

## Business events and execution procedures are different things

- *Increasing a commitment* is a business event.
- *Amending a requisition in DAI* is one execution procedure that realizes it.

The 2-Way UMT procedure records both. The funding decision is the business decision, and the
amendment step is its execution.

## Distinctions the product enforces

| Not the same as | Enforced by |
|---|---|
| Drafted ≠ submitted | `action_prepared` and `action_submitted` are separate kinds. "Record as prepared" says nothing was submitted. |
| Submitted ≠ approved | Approval is an `external_event` recorded when it is observed. |
| Approved ≠ effective or posted | `external_event` kinds are separate. A step that completes on `posted` stays open after `approved`, with the note "Approved, not yet posted". |
| Funds checked ≠ funds obligated | A funds check is a control (`funds_check`) with one of PASSED, FAILED, WARNING, NOT_RUN, UNKNOWN. It never changes an obligation. |
| Invoice expected ≠ invoice posted | Posting is a verification (`verification: invoice_posted`) that needs a reference. |
| Response received ≠ matter resolved | Correspondence keeps reply, knowledge-received and resolved as three dates. |
| Procedure followed ≠ condition verified | A procedure case resolves only after its outcome is verified with a reference, and every check the procedure also needs (`resolveNeeds`). |
| Verified ≠ resolved by a second person | Where the Unit Instance keeps the default, whoever verified the outcome does not also resolve it (ADR-0062). A case resolved by its own verifier says so. |
| Committed ≠ unliquidated | An open commitment is never a ULO (below). |

## Controls

- Submission of the award modification is refused when the latest funds check is FAILED, NOT_RUN,
  UNKNOWN or absent. Under the 2-Way UMT as validated (v0.3.0) a WARNING is refused too: only PASSED
  permits submission. Under v0.1.0 and v0.2.0 a WARNING needs a written acknowledgement. Either way the
  submission stores the id and result of the check it relied on.
- The 2-Way UMT's funding decision is made on the figures: funding is sufficient only when the
  requisition's unobligated balance covers the increase (`PROCEDURE_MODEL.md`).
- A verified result needs a reference.
- A decision needs a rationale and one of the procedure's choices.

## Value handling

- Exact integer cents, with the currency stated, parsed from text. More than two decimals is refused,
  not rounded.
- Sign and meaning are kept: an adjustment carries its direction, and a direction is not a permission.
- Transaction value, commitment change, obligation change and verified financial effect are separate
  fields where they are recorded. A total document value is never labelled savings, and credit is never
  multiplied by stage changes.

## The four phases, as the FMRA reference teaches them

The FMRAC training reference reads one document through four phases, each with its own general-ledger
anchor, and names the gap between two adjacent phases (`shared/fmra/lifecycle.ts`, `conditions.ts`):

| Gap | Condition | What is open |
|---|---|---|
| commitment − obligation | **OCMT**, open commitment | a requirement not yet covered by an award |
| obligation − delivered | **UDOU**, undelivered order | an award whose goods or services are not yet received |
| delivered − paid | **DOU**, delivered order unpaid | a receipt not yet paid |
| travel obligation − paid | **OTO**, open travel obligation | a TDY obligation not yet liquidated |

### An open commitment is not an unliquidated obligation

They are two stages and never overlap. A commitment is an administrative reservation of allotted funds
in anticipation of an obligation, and an obligation is a legally binding agreement or action that will
result in outlays (DoD FMR Volume 3, Chapter 8, August 2023, paragraphs 2.1 and 3.1). An unliquidated
obligation (ULO) is the part of an obligation that disbursements have not yet paid off (DoD FMR
Glossary, September 2021, "Unliquidated Obligation Balance"). An amount is either committed and not yet
obligated, or obligated and not yet paid, never both. So:

- an **OCMT** is committed and not yet obligated, and is never a ULO;
- **UDOU**, **DOU** and **OTO** are the kinds of ULO the reference teaches, told apart by what is still
  missing: the delivery, the payment, the travel settlement.

`shared/fmra/conditions.ts` holds this as `ULO_KEYS`, `isUlo` and `OPEN_STAGE`, and the glossary, the
Conditions page of the Reference and the standard ULO report type say the same. Confirmed as the
working definition by the product owner, a serving Financial Management Resource Analyst (3451), on
2026-12-09 (audit finding FIN-001, which had asked whether every ULO is an OCMT: it is not). A Unit
Instance that already had its report types keeps the description it was given for its ULO report; it
is its own to edit.

The diagnoser (`shared/fmra/diagnose.ts`, and Reference → Diagnose in the app) classifies the figures as
the reference's eight classroom examples do (full or partial), flags abnormal shapes (a later phase
larger than an earlier one, payment without delivery), and answers in the reference's order: observed
condition, financial meaning, possible causes, research, responsible role, next action, wait and
verification, references and limits. Causes are possibilities to research, never findings; the purchase
method narrows them (a MIPR's open commitment points at the DD 448-2; GPC payments settle through the
bank). The arithmetic is the reference's editorial example, not a rule for live balances, and the
figures must share one document, line and scope.

**Not shown is not zero.** A report cell with a dash is recorded as `not_shown`, drawn as an empty
outline, and never printed as $0.00. A balance whose later figure is not shown is counted as if nothing
later were posted, and is marked a candidate until that figure is read.

The "true available balance" the reference describes (available funds less pending file items not yet
posted) is shown as a teaching aid in the Reference, never computed against a live ledger.

## What is left of an obligation

De-obligating an unsupported amount, a payment for less than the obligation, and closing out an award
are procedures of their own, validated SME workflows of 2026-12-09 (`PROCEDURE_MODEL.md`). At
closeout, obligated minus paid is the excess, once everything is delivered and accepted and the final
invoice is paid; before then the difference is not yet excess. More paid than obligated stops for
review as an overpayment or a misposted payment.

## Not yet modeled

Funding changes across fiscal years, and an award worked as one case across several lines (the 2-Way
UMT is worked line by line, and the other procedures take one document to a case). Each needs its own
procedure, validated as these were.
