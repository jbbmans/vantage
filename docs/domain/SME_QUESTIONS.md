# Questions for subject-matter experts

Financial behavior Vantage does not encode until an expert answers. Until then the product asks the
analyst to decide, requires a reason, and labels its own figures as candidates.

## The 2-Way UMT: answered

The fifteen questions about the 2-Way UMT were answered on 2026-12-08 and 2026-12-09 by the product owner,
a serving Financial Management Resource Analyst (3451), from how the work is done in DAI. Together the
answers are a **validated SME workflow**: weightier than a walkthrough, and below an approved command SOP,
official system guidance and policy, each of which overrides them (`PROCEDURE_MODEL.md`, authority
levels). They were not checked against a written DAI procedure, because none was supplied.

What each answer changed is in the 2-Way UMT procedure **v0.3.0** (`shared/procedures.ts`, `UMT_2WAY`).
A case begun under v0.1.0 or v0.2.0 keeps that version, with that version's rules, until somebody moves
it on the record.

| ID | Question | Answer | What Vantage does with it |
|---|---|---|---|
| Q-01 | What exact comparison decides whether requisition funding is sufficient for the award modification? | The requisition's unobligated balance against the increase. Funding is sufficient when the balance covers the increase; when it does not, the requisition is amended first. | The funding decision reads the latest unobligated balance and the candidate adjustment (`fundingTest`). "Funding is sufficient" can be recorded only when the balance is at least the increase, and the decision stores both figures. Amending stays open on any increase: the answer says when funding is sufficient, not that an amendment is forbidden. A decision the figures later stop supporting is shown as needing attention. |
| Q-02 | What do DAI's "PO open Qty" and "DCAS qty" measure for a service line versus a supply line? | Units on a supply line. Dollars on a service line. | The step help says how to read them, and the kind of line can be recorded on the case. No arithmetic depends on it. |
| Q-03 | How does the procedure change for multi-line awards? | It is worked line by line. The message names one PO line, and the invoices, the UMT amount and the adjustment are that line's. | One case is one line. The PO line can be recorded on the case. A multi-line award is several cases. |
| Q-04 | How are partial invoices treated? Should an invoice that is not yet posted be counted? | Every invoice billed counts. One not yet posted counts too, and is flagged pending. | A pending invoice has its own field. It is in the invoice total, is named "not yet posted" among the calculation's inputs, and the calculation is flagged with the pending amount. Read again as posted under the same number, it counts once, as posted. |
| Q-05 | What should happen when the candidate adjustment is zero or negative? | Stop and refer it for review. | With a zero or downward adjustment the funding decision takes "refer for review" and nothing else. |
| Q-06 | How are award modification numbers assigned? | The contracting office assigns them. | The reference stays free text, and the help says to record the number the contracting office issued. No format is checked. |
| Q-07 | What shows a requisition amendment is approved, and what separately shows it is effective? | An amendment can be approved without being effective, so its effective status is verified separately. | Approved and effective are separate observations, and the amendment step is done only on "effective". |
| Q-08 | What shows the modification is approved, and then posted? | A modification can be approved without being posted, so that it has posted is verified before the change is treated as complete. | Approved and posted are separate observations, and the modification step is done only on "posted". |
| Q-09 | Is verifying invoice posting always required before resolution? | Always. | The invoice must be verified posted before the case resolves, on every case, whether or not an invoice was pending. |
| Q-10 | What is the authoritative way to confirm the UMT condition cleared? | Both: the payment shows matched in DAI, and the line is gone from the next UMT report. | Two verifications, each with a reference. The case resolves only when both are verified, with the invoice posting (Q-09). |
| Q-11 | Should a funds check WARNING ever permit submission? | No. Only PASSED may be submitted. | A WARNING stops submission as a failure does. Nobody can acknowledge past it. |
| Q-12 | What are the DAI screen paths for each step? | Leave them out. | No screen path is published. The step help says that is on purpose: a step says what to confirm, not where to click. |
| Q-13 | Who may resolve a financial case: the analyst, a reviewer, or both? | A setting of the Unit Instance. By default a second person: whoever verified the outcome does not also resolve it. Where a unit lets the same person resolve, the case always says so. | ADR-0062. The rule is on unless a Unit Manager turns it off. A case resolved by the person who verified it is labelled on the case, in its history and in the audit trail. |
| Q-14 | Which offices use this procedure? | Any Marine Corps shop working unmatched transactions in DAI. | Recorded as the procedure's applicability. No difference between commands is encoded. |
| Q-15 | Is the invoice number a reliable identity for an invoice across DAI screens? | Only together with the award or PO number. | Within a case, which is one award line, the same invoice number is one invoice and the later reading stands. Nothing matches invoices across cases by number alone. |

## Still open

Nothing below is encoded. Where one of these matters, the step says what to confirm and leaves the rest to
the analyst.

| ID | Question | Where it matters |
|---|---|---|
| Q-16 | Which indicator in DAI shows an amendment approved, and which shows it effective? Which shows a modification approved, and which posted? The answers to Q-07 and Q-08 give the principle and not the indicator. | Amendment and modification steps |
| Q-17 | Does modification numbering differ by contracting office or DODAAC? | Action steps. The reference is free text |
| Q-18 | What is the UMT report's name and run schedule, so that "the next UMT report" can be named exactly? | Final verification. A reference is required, and the analyst names the report and its date |
| Q-19 | Is there a command SOP for the 2-Way UMT that this workflow should give way to? | Authority. An approved command SOP outranks a validated SME workflow |
