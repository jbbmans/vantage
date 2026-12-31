import { parseMoney, sumCents, formatCents } from './money.ts';
import { diagnose } from './fmra/diagnose.ts';
import type { MethodKey } from './fmra/methods.ts';
import { SME_VALIDATOR, SME_REVIEWED, type Procedure, type ProcedureStep } from './procedureTypes.ts';
import { FMRA_PROCEDURES, RESOLVES_CLEARED } from './fmraProcedures.ts';
import { OBLIGATION_PROCEDURES } from './obligationProcedures.ts';

export * from './procedureTypes.ts';

const umt2wayBase = (version: string): Procedure => ({
  key: 'umt_2way_po_qty',
  version,
  short: '2-Way UMT',
  family: 'umt',
  title: '2-Way UMT: PO open quantity below DCAS quantity',
  trigger: '2WAY PO MATCH PO open Qty [value] is less than the DCAS qty [value]',
  objective: 'Get the award to cover what was invoiced so the unmatched transaction clears, with every figure and decision on the record.',
  authority: 'sme_walkthrough',
  source: 'One SME walkthrough of a synthetic 2-Way UMT (Vantage domain notes). Not an approved SOP.',
  reviewed: null,
  limitations: [
    'Validated against one synthetic single-line document only.',
    'Not validated for multi-line awards, partial invoices, zero or downward adjustments, or other UMT types.',
    'The funding-sufficiency comparison is not encoded; the analyst decides and says why.',
    'System screen paths are not documented until an SME confirms them.',
  ],
  steps: [
    {
      key: 'identify', title: 'Identify the item', kind: 'research',
      fields: [{ key: 'document_number', label: 'Document number' }, { key: 'umt_amount', label: 'UMT source amount', money: true }],
      help: {
        objective: 'Pin down exactly which award and transaction the UMT is about before touching anything.',
        system: 'DAI', what: 'Record the document number and the amount the UMT report shows for this line.',
        meaning: 'The UMT amount is the value the system could not match to the award.',
        done: 'Both identifiers are on the record.', path: null,
      },
    },
    {
      key: 'research_award', title: 'Research the award and invoices', kind: 'research',
      fields: [{ key: 'current_award', label: 'Current award amount', money: true }, { key: 'invoice_amount', label: 'Invoice amount', money: true, multiple: true }],
      help: {
        objective: 'Know what the award currently covers and what has actually been invoiced against it.',
        system: 'DAI', what: 'Record the current award amount, and each invoice amount observed against it, one entry per invoice.',
        meaning: 'Invoices are amounts billed; they are not necessarily posted or paid.',
        done: 'The award amount and every observed invoice are recorded.', path: null,
      },
    },
    {
      key: 'record_funding', title: 'Record requisition funding', kind: 'research',
      fields: [{ key: 'requisition_funding', label: 'Requisition funding available', money: true }],
      help: {
        objective: 'Know whether the requisition behind the award can support a larger award.',
        system: 'DAI', what: 'Record the funding the requisition shows as available.',
        meaning: 'Requisition funding is a commitment, not an obligation.',
        done: 'The funding figure is recorded with where it was read.', path: null,
      },
    },
    {
      key: 'calculate', title: 'Calculate the candidate adjustment', kind: 'calculation', formula: 'umt2way_award_adjustment',
      help: {
        objective: 'See, with every input shown, how far the award is from covering invoices plus the UMT amount.',
        what: 'Vantage adds the recorded invoices and the UMT amount and compares that with the current award.',
        meaning: 'A candidate figure. It does not say the adjustment is allowed or required.',
        done: 'A calculation with its inputs is on the record.', path: null,
      },
    },
    {
      key: 'funding_decision', title: 'Decide on requisition funding', kind: 'decision',
      decision: {
        key: 'funding_decision',
        choices: [
          { key: 'amend_requisition', label: 'Amend the requisition first' },
          { key: 'funding_sufficient', label: 'Funding is sufficient; no amendment' },
          { key: 'refer_for_review', label: 'Refer for review' },
        ],
      },
      help: {
        objective: 'Make the funding call explicitly, with the reason, so a reviewer can follow it.',
        what: 'Compare the requisition funding with the candidate adjustment and choose. Vantage does not make this comparison for you.',
        meaning: 'The exact sufficiency rule is an open SME question.',
        done: 'A decision with a rationale is recorded.', path: null,
      },
    },
    {
      key: 'amend_requisition', title: 'Amend the requisition', kind: 'action',
      onlyWhen: { decision: 'funding_decision', choices: ['amend_requisition'] },
      help: {
        objective: 'Increase the commitment so the award modification can be funded.',
        system: 'DAI', what: 'Prepare and submit the requisition amendment. Record the amendment reference.',
        meaning: 'Increasing a commitment is the business event; the DAI amendment is how it is executed.',
        done: 'The amendment is submitted and its reference recorded.', path: null,
      },
    },
    {
      key: 'amendment_effective', title: 'Amendment approved and effective', kind: 'external', waitsOn: 'approval',
      onlyWhen: { decision: 'funding_decision', choices: ['amend_requisition'] },
      observes: { step: 'amend_requisition', completesOn: 'effective' },
      help: {
        objective: 'Confirm the amendment is in force before building on it.',
        system: 'DAI', what: 'Record when the amendment shows approved, and separately when it shows effective.',
        meaning: 'Approved is not necessarily effective.',
        done: 'The amendment is observed effective.', path: null,
      },
    },
    {
      key: 'award_modification', title: 'Prepare the award modification', kind: 'action', prepareOnly: { submittedAt: 'submit_modification' },
      help: {
        objective: 'Draft the modification that brings the award to the target amount.',
        system: 'DAI', what: 'Prepare the modification and record its reference. Preparing is not submitting.',
        meaning: 'A drafted modification changes nothing yet.',
        done: 'The modification is prepared and its reference recorded.', path: null,
      },
    },
    {
      key: 'funds_check', title: 'Record the funds check', kind: 'control',
      help: {
        objective: 'Know whether the modification can be funded before it is submitted.',
        system: 'DAI', what: 'Run the funds check and record the exact result.',
        meaning: 'A passed funds check does not obligate funds.',
        done: 'A PASSED result is recorded. Any other result stops submission until resolved.', path: null,
      },
    },
    {
      key: 'submit_modification', title: 'Submit the modification', kind: 'action', waitsOn: 'approval', gate: 'funds_check',
      help: {
        objective: 'Send the modification for approval.',
        system: 'DAI', what: 'Submit the prepared modification and record the reference.',
        meaning: 'Submitted is not approved.',
        done: 'The submission is recorded.', path: null,
      },
    },
    {
      key: 'modification_posted', title: 'Modification approved and posted', kind: 'external', waitsOn: 'posting',
      observes: { step: 'submit_modification', completesOn: 'posted' },
      help: {
        objective: 'Confirm the modification took effect in the system of record.',
        system: 'DAI', what: 'Record approval when you see it, and posting separately.',
        meaning: 'Approved is not necessarily posted.',
        done: 'The modification is observed posted.', path: null,
      },
    },
    {
      key: 'verify_invoice', title: 'Verify the invoice posted', kind: 'verification', check: 'invoice_posted', waitsOn: 'invoice',
      help: {
        objective: 'Confirm the invoice that caused the mismatch has now posted against the award.',
        system: 'DAI', what: 'Look up the invoice and record what you saw and where.',
        meaning: 'An expected invoice is not a posted invoice.',
        done: 'A verified result with a reference is recorded.', path: null,
      },
    },
    {
      key: 'verify_cleared', title: 'Verify the UMT cleared', kind: 'verification', check: 'condition_cleared',
      help: {
        objective: 'Confirm the original condition is gone, not just that every step was followed.',
        system: 'DAI', what: 'Check the UMT report for this line and record what it shows.',
        meaning: 'Following the procedure is not the same as the condition clearing.',
        done: 'A verified result with a reference is recorded.', path: null,
      },
    },
    {
      key: 'resolve', title: 'Resolve', kind: 'resolution',
      help: {
        objective: 'Close the document on the evidence.',
        what: 'Resolve once the UMT is verified cleared.',
        done: 'The document is resolved.', path: null,
      },
    },
  ],
});

export const UMT_2WAY_V010: Procedure = umt2wayBase('0.1.0');

export const UMT_2WAY_V020: Procedure = (() => {
  const base = umt2wayBase('0.2.0');
  const steps = [...base.steps];
  const at = steps.findIndex((s) => s.key === 'verify_invoice');
  steps.splice(at, 0, {
    key: 'non1081_match', title: 'Match the payment to the award (NON-1081)', kind: 'action', waitsOn: 'posting',
    responsibility: ['p2p_unmatched_tbo'],
    help: {
      objective: 'Apply the paid transaction to the corrected award, so the payment is accounted for and not just the cause fixed.',
      system: 'DAI', what: 'Perform the NON-1081 correction: match the paid transaction to the PO/document number. Record the reference.',
      meaning: 'The FMRA performs the NON-1081 route. The work is incomplete if the award is fixed but the payment stays unmatched.',
      done: 'The NON-1081 match is recorded as submitted.', path: null, source: 'FMRAC 11.2-11.3 · orig. pp. 115-117',
    },
  });
  return {
    ...base,
    steps: steps.map((s) => (s.key === 'award_modification' || s.key === 'submit_modification' ? { ...s, responsibility: ['p2p_procurement_analyst'] } : s)),
    references: ['FMRAC 10.1 · orig. pp. 109-113 (two-way match)', 'FMRAC 11.2 · orig. pp. 115-117 (Billed AMT > PO line AMT → modify the award, NON-1081)'],
    limitations: [...base.limitations, 'Cross-checked against the FMRAC training reference; that does not validate it as an approved SOP.'],
    changes: ['Adds the NON-1081 match as its own step before verification (FMRAC 11.2-11.3).', 'Names the DAI responsibility each action needs.'],
  };
})();

export { SME_VALIDATOR, SME_REVIEWED };

/**
 * 2-Way UMT 0.3.0: the walkthrough with its open questions answered (docs/domain/SME_QUESTIONS.md). It is the current
 * version. A case pinned to 0.1.0 or 0.2.0 stays as it is until somebody moves it on the record.
 */
export const UMT_2WAY: Procedure = (() => {
  const base = UMT_2WAY_V020;
  const SRC = 'SME answers of 2026-12-08 and 2026-12-09 (docs/domain/SME_QUESTIONS.md)';
  const edit = (key: string, change: (s: ProcedureStep) => ProcedureStep) => (s: ProcedureStep) => (s.key === key ? change(s) : s);
  const help = (s: ProcedureStep, h: Partial<ProcedureStep['help']>): ProcedureStep => ({ ...s, help: { ...s.help, ...h } });
  let steps = base.steps
    .map(edit('identify', (s) => help({
      ...s,
      fields: [
        ...(s.fields ?? []),
        { key: 'po_line', label: 'PO line the message names', optional: true, hint: 'When the award has more than one line. This document is that line and no other.' },
        { key: 'line_type', label: 'Kind of line', optional: true, options: [{ key: 'supply', label: 'Supply line (quantities are units)' }, { key: 'service', label: 'Service line (quantities are dollars)' }], hint: 'Says how to read the two quantities in the message.' },
      ],
    }, {
      what: 'Record the document number, the PO line the message names, and the amount the UMT report shows for that line. A multi-line award is worked line by line: one document, one line.',
      meaning: 'The UMT amount is the value the system could not match to the award. In the message, "PO open Qty" and "DCAS qty" count units on a supply line and dollars on a service line.',
      source: `${SRC}: Q-02, Q-03`,
    })))
    .map(edit('research_award', (s) => help({
      ...s,
      fields: [
        { key: 'current_award', label: 'Current award amount', money: true, hint: 'For this line, as shown, e.g. 45,000.00' },
        { key: 'invoice_amount', label: 'Invoice amount', money: true, multiple: true, alsoMetBy: ['pending_invoice_amount'], hint: 'A posted invoice. One entry an invoice, with its number.' },
        { key: 'pending_invoice_amount', label: 'Pending invoice', money: true, optional: true, again: true, referenceLabel: 'Pending invoice number', hint: 'Billed, not yet posted. It counts in the total and is flagged pending.' },
      ],
    }, {
      what: 'Record what the line is awarded for now, and every invoice billed against it, one entry an invoice with its number: posted ones, and separately any billed but not yet posted.',
      meaning: 'Every invoice billed counts, posted or not; one not yet posted is flagged pending. An invoice number names an invoice only together with its award: within this document, the same number read twice is one invoice, and the later reading stands.',
      done: 'The award amount and every invoice billed against the line are recorded.',
      source: `${SRC}: Q-04, Q-15`,
    })))
    .map(edit('record_funding', (s) => help({ ...s, fields: [{ key: 'requisition_funding', label: 'Unobligated requisition balance', money: true }] }, {
      objective: 'Know whether the requisition behind the award can carry the increase as it stands.',
      what: 'Record what the requisition still has that no award has obligated.',
      meaning: 'This balance is commitment not yet obligated. It is what the increase is tested against.',
      done: 'The unobligated balance is recorded with where it was read.',
      source: `${SRC}: Q-01`,
    })))
    .map(edit('funding_decision', (s) => help({ ...s, rule: 'umt2way_funding' as const }, {
      objective: 'Make the funding call on the figures, with the reason, so a reviewer can follow it.',
      what: 'The unobligated requisition balance is set against the increase. If it covers the increase, the funding is sufficient. If it does not, amend the requisition first. If the adjustment is zero or downward, stop and refer it for review.',
      meaning: 'The figures decide between sufficient and amend. Referring for review is always open.',
      source: `${SRC}: Q-01, Q-05`,
    })))
    .map(edit('amendment_effective', (s) => help(s, {
      what: 'Record when the amendment shows approved, and separately when it shows effective.',
      meaning: 'A requisition amendment can be approved without being effective: verify its effective status separately before building on it.',
      source: `${SRC}: Q-07`,
    })))
    .map(edit('award_modification', (s) => help(s, {
      what: 'Prepare the modification and record its number. Preparing is not submitting.',
      meaning: 'The contracting office assigns the modification number: record the one it issued. A drafted modification changes nothing yet.',
      source: `${SRC}: Q-06`,
    })))
    .map(edit('funds_check', (s) => help(s, {
      done: 'A PASSED result is recorded. Nothing else permits submission: a warning is resolved and the check run again.',
      source: `${SRC}: Q-11`,
    })))
    .map(edit('submit_modification', (s) => ({ ...s, gate: 'funds_check_passed' as const })))
    .map(edit('modification_posted', (s) => help(s, {
      meaning: 'An award modification can be approved without being posted: verify that it has posted before treating the change as complete.',
      source: `${SRC}: Q-08`,
    })))
    .map(edit('verify_invoice', (s) => help(s, {
      what: 'Look up each invoice of the line, the pending ones first, and record what you saw and where.',
      meaning: 'An expected invoice is not a posted invoice. This is checked on every document, whether or not an invoice was pending.',
      source: `${SRC}: Q-09`,
    })))
    .map(edit('verify_cleared', (s) => help({ ...s, title: 'Verify the line is gone from the next UMT report' }, {
      what: 'Read the next UMT report and confirm this line is no longer on it. Name the report and its date.',
      meaning: 'The UMT is cleared when the payment shows matched in DAI and the line is gone from the next UMT report. Either alone is not enough.',
      source: `${SRC}: Q-10`,
    })))
    .map(edit('resolve', (s) => help(s, {
      what: 'Resolve once the invoice is verified posted, the payment shows matched in DAI and the line is gone from the next UMT report.',
      meaning: 'Unless the Unit Instance has set otherwise, someone other than whoever verified the line gone resolves the document.',
      source: `${SRC}: Q-09, Q-10, Q-13`,
    })));
  const at = steps.findIndex((s) => s.key === 'verify_cleared');
  steps = [
    ...steps.slice(0, at),
    {
      key: 'verify_matched', title: 'Verify the payment shows matched in DAI', kind: 'verification', check: 'payment_matched', waitsOn: 'posting',
      help: {
        objective: 'Confirm the payment is accounted for against the award, not only that the award was corrected.',
        system: 'DAI', what: 'Look up the payment and record that it shows matched to the award, and where you saw it.',
        meaning: 'The first half of "cleared". The second is the next UMT report.',
        done: 'A verified result with a reference is recorded.', path: null, source: `${SRC}: Q-10`,
      },
    } satisfies ProcedureStep,
    ...steps.slice(at),
  ];
  return {
    ...base,
    version: '0.3.0',
    applies: 'Any Marine Corps shop working unmatched transactions in DAI.',
    authority: 'validated_sme_workflow',
    source: `The 2-Way UMT walkthrough, with the open questions about it answered by ${SME_VALIDATOR.charAt(0).toLowerCase()}${SME_VALIDATOR.slice(1)} (docs/domain/SME_QUESTIONS.md). A validated workflow, not an approved command SOP and not policy.`,
    reviewed: SME_REVIEWED,
    validated_by: SME_VALIDATOR,
    limitations: [
      'One award line to a document. A multi-line award is worked line by line.',
      'Validated by one serving analyst against how the work is done in DAI. It is not an approved command SOP, and governing policy overrides it.',
      'System screen paths are left out on purpose.',
      'Which DAI indicator shows an amendment effective, or a modification posted, is not recorded: the steps say what to confirm, not where it shows.',
      'Other UMT types have their own procedure.',
    ],
    references: [...(base.references ?? []), 'DoD FMR Volume 3, Chapter 8 (commitments and obligations; reviewed August 2023 edition)', 'DCMA-MAN 4301-05, Volume 2 (DAI Procure to Pay: funds check, two-way match)'],
    resolvesOn: [{ check: 'condition_cleared', label: 'The line is gone from the next UMT report' }],
    resolveNeeds: [{ check: 'invoice_posted', label: 'The invoice is verified posted' }, { check: 'payment_matched', label: 'The payment shows matched in DAI' }],
    screenPaths: 'left_out',
    changes: [
      'Funding is tested against the requisition’s unobligated balance: sufficient when it covers the increase, amended first when it does not.',
      'A zero or downward adjustment stops and is referred for review.',
      'One award line to a document; an invoice not yet posted counts and is flagged pending.',
      'Only a PASSED funds check permits submission. A warning no longer can be acknowledged.',
      'The UMT is cleared when the payment shows matched in DAI and the line is gone from the next UMT report: two verifications, after the invoice is verified posted on every document.',
      'Says how to read the quantities on a supply line and on a service line, and that the contracting office assigns modification numbers.',
    ],
    steps,
  };
})();

const ALL: Procedure[] = [UMT_2WAY_V010, UMT_2WAY_V020, UMT_2WAY, ...FMRA_PROCEDURES, ...OBLIGATION_PROCEDURES];

const registry = <T,>(entries: Iterable<readonly [string, T]> = []): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries));

export const PROCEDURE_VERSIONS: Record<string, Record<string, Procedure>> = registry();
for (const p of ALL) (PROCEDURE_VERSIONS[p.key] ||= registry<Procedure>())[p.version] = p;

const semver = (v: string) => v.split('.').map((n) => Number(n) || 0);
const newer = (a: string, b: string) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

export const PROCEDURES: Record<string, Procedure> = registry(
  Object.entries(PROCEDURE_VERSIONS).map(([key, versions]) => [key, Object.values(versions).reduce((a, b) => (newer(b.version, a.version) ? b : a))] as const),
);

export const PROCEDURE_LIST: Procedure[] = Object.values(PROCEDURES);

export function procedureFor(key: string | null | undefined, version?: string | null): Procedure | null {
  if (!key) return null;
  if (version) return PROCEDURE_VERSIONS[key]?.[version] || null;
  return PROCEDURES[key] || null;
}

export interface PinnedProcedure {
  procedure: Procedure | null;
  /** The version the case is pinned to. */
  pinned: string | null;
  /** The key is known but this build lacks the pinned version. */
  unavailable: boolean;
  /** A newer published version exists; migrating is an explicit act. */
  newer: string | null;
}

export function pinnedProcedure(key: string | null | undefined, version: string | null | undefined): PinnedProcedure {
  if (!key) return { procedure: null, pinned: null, unavailable: false, newer: null };
  const pinned = version || PROCEDURES[key]?.version || null;
  const procedure = pinned ? procedureFor(key, pinned) : null;
  const current = PROCEDURES[key];
  return {
    procedure,
    pinned,
    unavailable: Boolean(current) && !procedure,
    newer: current && procedure && newer(current.version, procedure.version) ? current.version : null,
  };
}

/** The checks any one of which permits resolution. */
export const resolutionChecks = (p: Procedure | null) => (p?.resolvesOn?.length ? p.resolvesOn : [RESOLVES_CLEARED]);

export const fieldsOf = (p: Procedure | null) => (p ? p.steps.flatMap((s) => s.fields || []) : []);

export interface CaseEvent {
  id: string;
  kind: string;
  actor_id: string | null;
  occurred_at: string;
  body: Record<string, any>;
  supersedes_id?: string | null;
  /** Insertion order on the server. Later events have a larger number. */
  seq?: number;
}

const order = (events: CaseEvent[]) => events.map((e, i) => ({ ...e, seq: e.seq ?? i }));

/** Events still standing: anything a later correction superseded drops out. */
export function standing(events: CaseEvent[]): CaseEvent[] {
  const superseded = new Set(events.map((e) => e.supersedes_id).filter(Boolean) as string[]);
  return events.filter((e) => !superseded.has(e.id));
}

export type StepStatus = 'done' | 'current' | 'upcoming' | 'skipped' | 'attention' | 'conditional';

export interface StepProgress {
  key: string;
  status: StepStatus;
  /** Plain-language reason for the status, when it is not obvious. */
  note: string | null;
  evidence: string[];
}

const latest = (events: CaseEvent[]) => events.reduce<CaseEvent | null>((a, e) => (!a || e.occurred_at >= a.occurred_at ? e : a), null);
const latestBySeq = (events: CaseEvent[]) => events.reduce<CaseEvent | null>((a, e) => (!a || (e.seq ?? 0) >= (a.seq ?? 0) ? e : a), null);

export function decisionOf(events: CaseEvent[], decisionKey: string): CaseEvent | null {
  return latest(standing(events).filter((e) => e.kind === 'decision' && e.body.decision === decisionKey));
}

export function latestFundsCheck(events: CaseEvent[]): CaseEvent | null {
  return latest(standing(events).filter((e) => e.kind === 'funds_check'));
}

export function latestVerification(events: CaseEvent[], check: string): CaseEvent | null {
  return latest(standing(events).filter((e) => e.kind === 'verification' && e.body.check === check));
}

export const isVerified = (events: CaseEvent[], check: string) => latestVerification(events, check)?.body.result === 'verified';

export function stepApplies(step: ProcedureStep, events: CaseEvent[]): boolean | null {
  if (!step.onlyWhen) return true;
  const d = decisionOf(events, step.onlyWhen.decision);
  if (!d) return null;
  return step.onlyWhen.choices.includes(String(d.body.choice));
}

export function observedStep(procedure: Procedure, step: ProcedureStep, events: CaseEvent[]): string | null {
  const keys = step.observes?.steps || (step.observes?.step ? [step.observes.step] : []);
  for (const key of keys) {
    const target = procedure.steps.find((s) => s.key === key);
    if (target && stepApplies(target, events) !== false) return key;
  }
  return keys[0] || null;
}

/**
 * Whether the case may resolve: one of the procedure's resolving checks is verified, and so is every check it also
 * needs (`resolveNeeds`). `check` is the resolving check that is verified, met or not; `missing` what is still needed.
 */
export function resolutionMet(procedure: Procedure | null, events: CaseEvent[]): { ok: boolean; check: string | null; missing: Array<{ check: string; label: string }> } {
  const missing = (procedure?.resolveNeeds ?? []).filter((r) => !isVerified(events, r.check));
  for (const r of resolutionChecks(procedure)) if (isVerified(events, r.check)) return { ok: missing.length === 0, check: r.check, missing };
  return { ok: false, check: null, missing };
}

/**
 * Who verified the outcome a resolution rests on: whoever recorded the standing verified result of the resolving
 * check. A resolution by that same person is the analyst closing their own verification (resolverIsVerifier).
 */
export function outcomeVerifier(procedure: Procedure | null, events: CaseEvent[]): string | null {
  const met = resolutionMet(procedure, events);
  return met.check ? latestVerification(events, met.check)?.actor_id ?? null : null;
}

/**
 * Whether the resolution a case stands on was made by the person who had verified its outcome: the last time it was
 * resolved and not reopened since, against the verified result standing at that moment. Read from the history, so a
 * case resolved before the rule existed says so as well. Null while the case is not resolved.
 */
export function selfResolved(procedure: Procedure | null, allEvents: CaseEvent[]): { resolver: string | null; verifier: string | null; self: boolean } | null {
  const events = order(allEvents);
  let resolved: CaseEvent | null = null;
  for (const e of events) {
    if (e.kind === 'resolved') resolved = e;
    else if (e.kind === 'reopened') resolved = null;
  }
  if (!resolved) return null;
  const at = resolved.seq ?? 0;
  const verifier = outcomeVerifier(procedure, events.filter((e) => (e.seq ?? 0) < at));
  return { resolver: resolved.actor_id, verifier, self: Boolean(verifier) && verifier === resolved.actor_id };
}

export function progress(procedure: Procedure, allEvents: CaseEvent[], item: { reference?: string | null; stage?: string | null }): { steps: StepProgress[]; next: string | null } {
  const events = standing(order(allEvents));
  const obs = (field: string) => events.filter((e) => e.kind === 'observation' && e.body.field === field);
  const out: StepProgress[] = [];
  let next: string | null = null;

  for (const step of procedure.steps) {
    let status: StepStatus = 'upcoming';
    let note: string | null = null;
    let evidence: string[] = [];

    if (step.onlyWhen) {
      const applies = stepApplies(step, events);
      const d = decisionOf(events, step.onlyWhen.decision);
      if (applies === false) {
        out.push({ key: step.key, status: 'skipped', note: 'Not needed under the recorded decision.', evidence: d ? [d.id] : [] });
        continue;
      }
      if (applies === null) {
        out.push({ key: step.key, status: 'conditional', note: 'Depends on a decision not made yet.', evidence: [] });
        continue;
      }
    }

    switch (step.kind) {
      case 'research': {
        const fields = step.fields || [];
        const required = fields.filter((f) => !f.optional);
        const hits = fields.map((f) => obs(f.key));
        evidence = hits.flat().map((e) => e.id);
        const stepNotes = events.filter((e) => (e.kind === 'finding' || e.kind === 'note') && e.body.step === step.key);
        const complete = required.length
          ? required.every((f) => obs(f.key).length > 0 || (f.alsoMetBy ?? []).some((k) => obs(k).length > 0) || (f.key === 'document_number' && Boolean(item.reference)))
          : evidence.length > 0 || stepNotes.length > 0;
        evidence.push(...stepNotes.map((e) => e.id));
        if (complete) status = 'done';
        break;
      }
      case 'calculation': {
        const formula = step.formula || UMT_FORMULA.key;
        const calc = latestBySeq(events.filter((e) => e.kind === 'calculation' && e.body.formula === formula));
        if (calc) {
          evidence = [calc.id];
          const state = calculationState(calc, events);
          if (state.stale) { status = 'attention'; note = `Inputs changed since this calculation: ${state.reasons.join('; ')}. Calculate again.`; }
          else status = 'done';
        }
        break;
      }
      case 'decision': {
        const d = step.decision ? decisionOf(events, step.decision.key) : null;
        if (d) {
          evidence = [d.id];
          const rule = decisionRule(step, allEvents);
          if (d.body.choice === 'refer_for_review') { status = 'attention'; note = 'Referred for review.'; }
          // The figures moved after the decision: one they no longer support is not done, whatever was recorded.
          else if (rule?.ok && !rule.allowed.includes(String(d.body.choice))) { status = 'attention'; note = `The figures no longer support this decision. ${rule.reason} Decide again.`; }
          else status = 'done';
        }
        break;
      }
      case 'action': {
        const submitted = events.filter((e) => e.kind === 'action_submitted' && e.body.step === step.key);
        const prepared = events.filter((e) => e.kind === 'action_prepared' && e.body.step === step.key);
        if (step.prepareOnly) {
          // Preparing is this step; submitting is the next one.
          const anySubmit = events.some((e) => e.kind === 'action_submitted' && e.body.step === step.prepareOnly!.submittedAt);
          if (prepared.length || anySubmit) { status = 'done'; evidence = prepared.map((e) => e.id); }
        } else if (submitted.length) { status = 'done'; evidence = submitted.map((e) => e.id); }
        else if (prepared.length) { note = 'Prepared, not submitted.'; evidence = prepared.map((e) => e.id); }
        break;
      }
      case 'external': {
        const target = observedStep(procedure, step, events);
        const observed = events.filter((e) => e.kind === 'external_event' && e.body.step === target);
        evidence = observed.map((e) => e.id);
        const bad = observed.find((e) => e.body.event === 'rejected' || e.body.event === 'returned');
        if (observed.some((e) => e.body.event === step.observes?.completesOn)) status = 'done';
        else if (bad) { status = 'attention'; note = `Reported ${bad.body.event}.`; }
        else if (observed.some((e) => e.body.event === 'approved')) note = `Approved, not yet ${step.observes?.completesOn}.`;
        break;
      }
      case 'control': {
        const check = latestFundsCheck(events);
        if (check) {
          evidence = [check.id];
          if (check.body.result === 'PASSED') status = 'done';
          else { status = 'attention'; note = `Latest result ${check.body.result}. Submission waits on a PASSED check.`; }
        }
        break;
      }
      case 'verification': {
        const v = step.check ? latestVerification(events, step.check) : null;
        if (v) {
          evidence = [v.id];
          if (v.body.result === 'verified') status = 'done';
          else { status = 'attention'; note = 'Checked and not verified.'; }
        }
        break;
      }
      case 'resolution': {
        const r = latest(events.filter((e) => e.kind === 'resolved'));
        if (r && item.stage === 'resolved') { status = 'done'; evidence = [r.id]; }
        break;
      }
    }
    if ((status === 'upcoming' || status === 'attention') && !next) { next = step.key; if (status === 'upcoming') status = 'current'; }
    out.push({ key: step.key, status, note, evidence });
  }
  return { steps: out, next };
}

/** A lifecycle finding and anomaly as a calculation stores them. */
export interface StoredFinding { condition: string; abbr: string; name: string; pattern: string; residual_cents: number; arithmetic: string }
export interface StoredAnomaly { key: string; title: string; detail: string }

export interface CalcInput { event_id: string; field: string; label: string; cents: number | null; source: 'manual_observation' | 'source_file' | 'user_entry'; not_shown?: boolean }

export interface Formula {
  key: string;
  version: string;
  title: string;
  text: string;
  applicability: string;
  inputs: string[];
  compute: (events: CaseEvent[]) => ({ ok: true; inputs: CalcInput[]; display: string; requires_review: boolean } & Record<string, unknown>) | { ok: false; missing: string[] };
}

export const UMT_FORMULA = {
  key: 'umt2way_award_adjustment',
  version: '0.1.0',
  title: 'Candidate award adjustment',
  text: 'invoice total = sum of observed invoices; target award = invoice total + UMT amount; adjustment = target award − current award',
  applicability: 'Candidate only. Applicability to this document is not validated; the direction of the result does not authorize any action.',
} as const;

export interface CandidateCalculation {
  ok: true;
  formula: typeof UMT_FORMULA.key;
  version: string;
  inputs: CalcInput[];
  invoice_total_cents: number;
  umt_amount_cents: number;
  current_award_cents: number;
  target_award_cents: number;
  adjustment_cents: number;
  /** Which way the arithmetic points. A description, never a permission. */
  direction: 'upward' | 'zero' | 'downward';
  /** Zero and downward results are not validated and always need review. */
  requires_review: boolean;
  display: string;
  /**
   * Of the invoice total, what is billed but not yet posted, and how many invoices that is. They count in the total
   * and are flagged pending; absent when none is. A procedure before 0.3.0 has no field to record one.
   */
  pending_invoice_cents?: number;
  pending_invoices?: number;
}

const sourceOf = (e: CaseEvent): CalcInput['source'] => (e.body.source === 'source_file' ? 'source_file' : e.body.source === 'user_entry' ? 'user_entry' : 'manual_observation');

export function candidateAdjustment(allEvents: CaseEvent[]): CandidateCalculation | { ok: false; missing: string[] } {
  const events = standing(allEvents);
  const obs = (field: string) => events.filter((e) => e.kind === 'observation' && e.body.field === field && Number.isSafeInteger(e.body.amount_cents));
  const latestOf = (field: string) => latest(obs(field));
  // An invoice is the same invoice wherever it is read on this case: the case is one award (and one line of it), and
  // within one award its invoice number names it. A number alone, across awards, does not. The later reading stands,
  // so an invoice first recorded as billed and not yet posted, then read again as posted, counts once, as posted.
  const byReference = new Map<string, CaseEvent>();
  const unreferenced: CaseEvent[] = [];
  for (const e of [...obs('invoice_amount'), ...obs('pending_invoice_amount')]) {
    const ref = String(e.body.reference || '').trim().toUpperCase();
    if (!ref) { unreferenced.push(e); continue; }
    const prior = byReference.get(ref);
    if (!prior || e.occurred_at >= prior.occurred_at) byReference.set(ref, e);
  }
  const invoices = [...byReference.values(), ...unreferenced];
  const pending = invoices.filter((e) => e.body.field === 'pending_invoice_amount');
  const award = latestOf('current_award');
  const umt = latestOf('umt_amount');
  const missing = [
    !award && 'current award amount',
    !invoices.length && 'at least one invoice amount',
    !umt && 'UMT source amount',
  ].filter(Boolean) as string[];
  if (missing.length) return { ok: false, missing };

  const input = (e: CaseEvent, label: string): CalcInput => ({ event_id: e.id, field: String(e.body.field), label, cents: e.body.amount_cents, source: sourceOf(e) });
  const inputs = [
    input(award!, 'Current award'),
    ...invoices.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)).map((e, i) => input(e, `Invoice ${i + 1}${e.body.reference ? ` (${e.body.reference})` : ''}${e.body.field === 'pending_invoice_amount' ? ', not yet posted' : ''}`)),
    input(umt!, 'UMT source amount'),
  ];
  const invoiceTotal = sumCents(invoices.map((e) => e.body.amount_cents));
  const target = sumCents([invoiceTotal, umt!.body.amount_cents]);
  const adjustment = sumCents([target, -award!.body.amount_cents]);
  const direction = adjustment > 0 ? 'upward' : adjustment === 0 ? 'zero' : 'downward';
  return {
    ok: true,
    formula: UMT_FORMULA.key,
    version: UMT_FORMULA.version,
    inputs,
    invoice_total_cents: invoiceTotal,
    umt_amount_cents: umt!.body.amount_cents,
    current_award_cents: award!.body.amount_cents,
    target_award_cents: target,
    adjustment_cents: adjustment,
    direction,
    requires_review: direction !== 'upward',
    display: `${formatCents(adjustment, { signed: true })} (target ${formatCents(target)})`,
    ...(pending.length ? { pending_invoice_cents: sumCents(pending.map((e) => e.body.amount_cents)), pending_invoices: pending.length } : {}),
  };
}

/**
 * The funding test of the 2-Way UMT (0.3.0): the requisition's unobligated balance against the increase the award needs.
 * It reads the newest calculation of the candidate adjustment, which must still stand, and the newest reading of the
 * balance. It leaves open the choices the figures support:
 *
 * - an adjustment of zero or less is not an increase: stop and refer it for review;
 * - "funding is sufficient" is open only when the balance covers the increase;
 * - a balance that does not cover it is amended first.
 *
 * Referring for review is always open, figures or none, and so is amending on any increase: the answer says when
 * funding is sufficient, not that an amendment is ever forbidden. Validated by the product owner, a serving Financial
 * Management Resource Analyst (docs/domain/SME_QUESTIONS.md, Q-01 and Q-05).
 */
export type FundingTest =
  | { ok: true; adjustment_cents: number; unobligated_cents: number; covers: boolean; shortfall_cents: number; allowed: string[]; reason: string; calculation_id: string; funding_id: string }
  | { ok: false; missing: string[]; allowed: string[]; reason: string };

export function fundingTest(allEvents: CaseEvent[]): FundingTest {
  const events = standing(order(allEvents));
  const calc = latestBySeq(events.filter((e) => e.kind === 'calculation' && e.body.formula === UMT_FORMULA.key));
  const current = calc && !calculationState(calc, allEvents).stale && Number.isSafeInteger(calc.body.adjustment_cents) ? calc : null;
  // The balance as it was last observed, as the calculation reads the award and the UMT amount.
  const funding = latest(events.filter((e) => e.kind === 'observation' && e.body.field === 'requisition_funding' && Number.isSafeInteger(e.body.amount_cents)));
  const missing = [!current && (calc ? 'a calculation made since its figures last changed' : 'the candidate adjustment'), !funding && 'the unobligated requisition balance'].filter(Boolean) as string[];
  if (missing.length) {
    return { ok: false, missing, allowed: ['refer_for_review'], reason: `Record ${missing.join(' and ')} first: this decision is made on those figures. Referring it for review is open without them.` };
  }
  const adjustment = current!.body.adjustment_cents as number;
  const unobligated = funding!.body.amount_cents as number;
  const base = { ok: true as const, adjustment_cents: adjustment, unobligated_cents: unobligated, calculation_id: current!.id, funding_id: funding!.id };
  if (adjustment <= 0) {
    return { ...base, covers: false, shortfall_cents: 0, allowed: ['refer_for_review'], reason: `The candidate adjustment is ${adjustment === 0 ? 'zero' : `downward (${formatCents(adjustment, { signed: true })})`}, which is not an increase to fund. Stop and refer it for review.` };
  }
  const covers = unobligated >= adjustment;
  const shortfall = covers ? 0 : sumCents([adjustment, -unobligated]);
  return {
    ...base, covers, shortfall_cents: shortfall,
    allowed: [...(covers ? ['funding_sufficient'] : []), 'amend_requisition', 'refer_for_review'],
    reason: covers
      ? `The unobligated requisition balance (${formatCents(unobligated)}) covers the increase (${formatCents(adjustment)}): no amendment is needed.`
      : `The unobligated requisition balance (${formatCents(unobligated)}) is ${formatCents(shortfall)} short of the increase (${formatCents(adjustment)}): amend the requisition first.`,
  };
}

/** What a decision step's rule makes of the figures on the case, or null for a decision with no rule. */
export const decisionRule = (step: ProcedureStep | null | undefined, events: CaseEvent[]): FundingTest | null => (step?.rule === 'umt2way_funding' ? fundingTest(events) : null);

const LIFECYCLE = [
  ['commitment_amount', 'Commitment'], ['obligation_amount', 'Obligation'], ['delivered_amount', 'Delivered'], ['paid_amount', 'Paid'],
] as const;

/** What lifecycleResidual works out: the residual left open between lifecycle phases, and anything odd in the figures. */
export interface LifecycleCalculation {
  ok: true;
  inputs: CalcInput[];
  method: MethodKey | null;
  findings: StoredFinding[];
  anomalies: StoredAnomaly[];
  complete: boolean;
  display: string;
  requires_review: boolean;
}

export function lifecycleResidual(allEvents: CaseEvent[]): LifecycleCalculation | { ok: false; missing: string[] } {
  const events = standing(order(allEvents));
  const latestOf = (field: string) => latestBySeq(events.filter((e) => e.kind === 'observation' && e.body.field === field));
  const missing: string[] = [];
  const inputs: CalcInput[] = [];
  const cents: Record<string, number | null> = {};
  for (const [field, label] of LIFECYCLE) {
    const e = latestOf(field);
    if (!e) { missing.push(label.toLowerCase()); continue; }
    const notShown = Boolean(e.body.not_shown);
    cents[field] = notShown ? null : Number.isSafeInteger(e.body.amount_cents) ? e.body.amount_cents : null;
    inputs.push({ event_id: e.id, field, label, cents: cents[field], source: sourceOf(e), not_shown: notShown || undefined });
  }
  if (missing.length) return { ok: false as const, missing };
  const methodEvent = latestOf('purchase_method');
  const method = (methodEvent?.body.value_text || null) as MethodKey | null;
  const d = diagnose({ method, commitment: cents.commitment_amount, obligation: cents.obligation_amount, delivered: cents.delivered_amount, paid: cents.paid_amount });
  if (!d.ok) return { ok: false as const, missing: [d.error] };
  const headline = d.findings.map((f) => `${f.abbr} ${formatCents(f.residualCents)} open (${f.laterNotShown ? 'candidate, later figure not shown' : f.pattern})`);
  const odd = d.anomalies.map((a) => a.title);
  return {
    ok: true as const,
    inputs: methodEvent ? [...inputs, { event_id: methodEvent.id, field: 'purchase_method', label: 'Purchase method', cents: null, source: sourceOf(methodEvent) }] : inputs,
    method,
    findings: d.findings.map((f): StoredFinding => ({ condition: f.condition, abbr: f.abbr, name: f.name, pattern: f.pattern, residual_cents: f.residualCents, arithmetic: f.arithmetic })),
    anomalies: d.anomalies.map((a): StoredAnomaly => ({ key: a.key, title: a.title, detail: a.detail })),
    complete: d.complete,
    display: d.complete ? 'Nothing open between phases' : [...headline, ...odd].join('; ') || 'No residual',
    requires_review: d.anomalies.length > 0,
  };
}

/** What awardShortfall works out: how far the billed amount is over the PO line. */
export interface ShortfallCalculation {
  ok: true;
  inputs: CalcInput[];
  po_line_cents: number;
  billed_cents: number;
  shortfall_cents: number;
  direction: 'upward' | 'zero' | 'downward';
  display: string;
  requires_review: boolean;
}

export function awardShortfall(allEvents: CaseEvent[]): ShortfallCalculation | { ok: false; missing: string[] } {
  const events = standing(order(allEvents));
  const latestOf = (field: string) => latestBySeq(events.filter((e) => e.kind === 'observation' && e.body.field === field && Number.isSafeInteger(e.body.amount_cents)));
  const po = latestOf('po_line_amount');
  const billed = latestOf('billed_amount');
  const missing = [!po && 'PO line amount', !billed && 'billed amount'].filter(Boolean) as string[];
  if (missing.length) return { ok: false as const, missing };
  const shortfall = sumCents([billed!.body.amount_cents, -po!.body.amount_cents]);
  return {
    ok: true as const,
    inputs: [
      { event_id: po!.id, field: 'po_line_amount', label: 'PO line amount', cents: po!.body.amount_cents, source: sourceOf(po!) },
      { event_id: billed!.id, field: 'billed_amount', label: 'Billed amount', cents: billed!.body.amount_cents, source: sourceOf(billed!) },
    ],
    po_line_cents: po!.body.amount_cents,
    billed_cents: billed!.body.amount_cents,
    shortfall_cents: shortfall,
    direction: shortfall > 0 ? 'upward' : shortfall === 0 ? 'zero' : 'downward',
    display: `${formatCents(shortfall, { signed: true })} (billed ${formatCents(billed!.body.amount_cents)})`,
    requires_review: shortfall <= 0,
  };
}

/** What closeoutExcess works out: the excess to de-obligate at closeout, and what the requisition still holds. */
export interface CloseoutCalculation {
  ok: true;
  inputs: CalcInput[];
  obligation_cents: number;
  paid_cents: number;
  /** Obligated minus paid. Negative when more was paid than obligated, which stops for review. */
  excess_cents: number;
  /** Committed minus obligated: what the requisition holds above the award, released once it closes. Null when the commitment is not read. */
  commitment_cents: number | null;
  requisition_left_cents: number | null;
  display: string;
  requires_review: boolean;
  /** Why a person reviews it before anything changes, when one does. */
  review: string | null;
}

/**
 * Award closeout's arithmetic as the product owner stated it (2026-12-09): obligated minus paid is the excess. It is
 * excess only once everything is delivered and accepted and the final invoice is paid, which the procedure verifies
 * first. What the requisition holds above the obligation is shown too, since it is released once the award closes.
 * A figure not shown is not zero, so the obligation and the amount paid must both be read. More paid than obligated,
 * or more obligated than committed, stops for a person's review.
 */
export function closeoutExcess(allEvents: CaseEvent[]): CloseoutCalculation | { ok: false; missing: string[] } {
  const events = standing(order(allEvents));
  const latestOf = (field: string) => latestBySeq(events.filter((e) => e.kind === 'observation' && e.body.field === field));
  const shown = (e: CaseEvent | null): e is CaseEvent => Boolean(e) && !e!.body.not_shown && Number.isSafeInteger(e!.body.amount_cents);
  const obligation = latestOf('obligation_amount');
  const paid = latestOf('paid_amount');
  const commitment = latestOf('commitment_amount');
  // Read as "Record the … first": a figure recorded as not shown is named as such, since it is on the case already.
  const need = (e: CaseEvent | null, name: string) => (!e ? name : !shown(e) ? `${name} as an amount (it is recorded as not shown)` : null);
  const missing = [need(obligation, 'obligation'), need(paid, 'amount paid')].filter(Boolean) as string[];
  if (missing.length || !shown(obligation) || !shown(paid)) return { ok: false as const, missing };
  const ob = obligation.body.amount_cents as number;
  const pd = paid.body.amount_cents as number;
  const excess = sumCents([ob, -pd]);
  const committed = shown(commitment) ? (commitment.body.amount_cents as number) : null;
  const left = committed == null ? null : sumCents([committed, -ob]);
  const review = excess < 0
    ? `More was paid (${formatCents(pd)}) than obligated (${formatCents(ob)}): an overpayment, or a payment that posted to the wrong document. Stop and refer it for review.`
    : left != null && left < 0
      ? `More is obligated (${formatCents(ob)}) than committed (${formatCents(committed!)}): check the figures come from one document before anything is released.`
      : null;
  return {
    ok: true as const,
    inputs: [
      ...(commitment ? [{ event_id: commitment.id, field: 'commitment_amount', label: 'Commitment', cents: committed, source: sourceOf(commitment), ...(commitment.body.not_shown ? { not_shown: true } : {}) }] : []),
      { event_id: obligation.id, field: 'obligation_amount', label: 'Obligation', cents: ob, source: sourceOf(obligation) },
      { event_id: paid.id, field: 'paid_amount', label: 'Paid', cents: pd, source: sourceOf(paid) },
    ],
    obligation_cents: ob,
    paid_cents: pd,
    excess_cents: excess,
    commitment_cents: committed,
    requisition_left_cents: left,
    display: excess < 0
      ? `Paid exceeds the obligation by ${formatCents(-excess)}`
      : `${formatCents(excess)} excess to de-obligate${left == null ? '' : `; ${formatCents(left)} left on the requisition`}`,
    requires_review: review != null,
    review,
  };
}

export const FORMULAS: Record<string, Formula> = registry<Formula>(Object.entries({
  [UMT_FORMULA.key]: { ...UMT_FORMULA, inputs: ['current_award', 'invoice_amount', 'pending_invoice_amount', 'umt_amount'], compute: (e) => candidateAdjustment(e) as never },
  lifecycle_residual: {
    key: 'lifecycle_residual', version: '1.0.0', title: 'Open residual between lifecycle phases',
    text: 'OCMT = commitment − obligation; UDOU = obligation − delivered; DOU = delivered − paid; OTO = travel obligation − paid',
    applicability: 'The FMRAC’s editorial arithmetic for its examples. It names the gap; it never diagnoses the cause. Figures must share one document, line and scope.',
    inputs: ['commitment_amount', 'obligation_amount', 'delivered_amount', 'paid_amount', 'purchase_method'],
    compute: (e) => lifecycleResidual(e) as never,
  },
  umt_award_shortfall: {
    key: 'umt_award_shortfall', version: '1.0.0', title: 'Award shortfall against the bill',
    text: 'shortfall = billed amount − PO line amount',
    applicability: 'A candidate. Validate the billed amount before modifying the award (FMRAC 11.2). A negative or zero result needs review.',
    inputs: ['po_line_amount', 'billed_amount'],
    compute: (e) => awardShortfall(e) as never,
  },
  closeout_excess: {
    key: 'closeout_excess', version: '1.0.0', title: 'Excess at closeout',
    text: 'excess = obligation − paid; left on the requisition = commitment − obligation',
    applicability: 'Excess only once everything is delivered and accepted and the final invoice is paid. Validated by the product owner, a serving Financial Management Resource Analyst (3451). It shows what to de-obligate; contracting or the performing agency de-obligates it.',
    inputs: ['commitment_amount', 'obligation_amount', 'paid_amount'],
    compute: (e) => closeoutExcess(e) as never,
  },
}));

export function calculationState(calc: CaseEvent, allEvents: CaseEvent[]): { stale: boolean; reasons: string[] } {
  const events = order(allEvents);
  const calcSeq = events.find((e) => e.id === calc.id)?.seq ?? calc.seq ?? Infinity;
  const superseded = new Set(events.map((e) => e.supersedes_id).filter(Boolean) as string[]);
  const inputs: CalcInput[] = Array.isArray(calc.body.inputs) ? calc.body.inputs : [];
  const inputIds = new Set(inputs.map((i) => i.event_id));
  const formula = FORMULAS[String(calc.body.formula)];
  const fields = new Set(formula?.inputs || inputs.map((i) => i.field));
  const reasons: string[] = [];
  const corrected = inputs.filter((i) => superseded.has(i.event_id));
  if (corrected.length) reasons.push(`${corrected.map((i) => i.label).join(', ')} ${corrected.length === 1 ? 'was' : 'were'} corrected`);
  const newer = standing(events).filter((e) => e.kind === 'observation' && fields.has(String(e.body.field)) && (e.seq ?? 0) > calcSeq && !inputIds.has(e.id));
  if (newer.length) reasons.push(`${newer.length} newer ${newer.length === 1 ? 'reading was' : 'readings were'} recorded`);
  return { stale: reasons.length > 0, reasons };
}

export function observationCents(amount: unknown): { ok: true; cents: number } | { ok: false; error: string } | null {
  if (amount === null || amount === undefined || amount === '') return null;
  return parseMoney(amount);
}

/** What names a procedure in a work's words: one pattern, or patterns that stand in this order in one cell with anything between. */
const SUGGESTIONS: Array<{ key: string; test: RegExp | RegExp[]; why: string }> = [
  // The hyphen and the spaces after it are one optional group: two runs of spaces with only an optional hyphen between
  // them would be tried at every split of a long run.
  { key: 'umt_2way_po_qty', test: [/2\s*(?:-\s*)?WAY\s+PO\s+MATCH/i, /open\s+qty/i, /less\s+than/i, /DCAS\s+qty/i], why: 'The trigger text is the 2-Way UMT: PO open quantity below DCAS quantity.' },
  // What is to be done to an obligation comes before the condition it was found in: "de-obligate the UDOU's excess"
  // is a de-obligation, and "clear the UMTs before closeout" is a closeout.
  { key: 'award_closeout', test: /\bclose-?\s?out\b/i, why: 'The text names an award closeout.' },
  { key: 'ulo_deobligation', test: /\bde-?obligat/i, why: 'The text names a de-obligation.' },
  { key: 'partial_liquidation', test: /partial(ly)?\s+(liquidat|paid|payment)/i, why: 'The text names a partly liquidated obligation.' },
  { key: 'umt_four_stage', test: /no matching record|billed\s*am(ou)?n?t\s+is\s+greater|not enough qty received|not in approved status|data elements do not match|unmatched|\bUMT\b|1081/i, why: 'The text names an unmatched-transaction error.' },
  { key: 'invoice_hold', test: /invoices?\s+on\s+hold|quantity billed exceeds/i, why: 'The text names an invoice hold.' },
  { key: 'invoice_hold', test: [/\bhold\b/i, /invoice/i], why: 'The text names an invoice hold.' },
  { key: 'feeder_reject', test: /\breject(ed)?\b|budget journal|costjon|BFS error/i, why: 'The text names a feeder-system reject.' },
  { key: 'feeder_reject', test: [/\bLOA\b/i, /mismatch/i], why: 'The text names a feeder-system reject.' },
  { key: 'interface_error', test: /interface error|alias table|alias not loaded|fuel key|servmart/i, why: 'The text names an interface error on an alias-mapped feed.' },
  { key: 'oto_research', test: /\bOTO\b|outstanding travel/i, why: 'The text names an outstanding travel order.' },
  { key: 'dou_research', test: /\bDOU\b|delivered order,?\s+unpaid/i, why: 'The text names a delivered order, unpaid.' },
  { key: 'udou_research', test: /\bUDOU\b|undelivered order/i, why: 'The text names an undelivered order, unpaid.' },
  { key: 'ocmt_research', test: /\bOCMT\b|open commitment|outstanding commitment|mipr acknowledg/i, why: 'The text names an open commitment.' },
];

/**
 * Whether the patterns stand in this order in one cell. Each is looked for once, after the one before it, and none
 * holds two runs of spaces side by side, so a cell is read in a pass or two however long it is: one that an import
 * carries can run to thousands of characters.
 */
function inOrder(cells: string[], parts: RegExp[]): boolean {
  return cells.some((line) => {
    let from = 0;
    for (const part of parts) {
      const next = new RegExp(part.source, 'gi');
      next.lastIndex = from;
      const found = next.exec(line);
      if (!found) return false;
      from = found.index + found[0].length;
    }
    return true;
  });
}

export function suggestProcedure(...texts: Array<string | null | undefined>): { key: string; why: string } | null {
  const given = texts.filter((t): t is string => Boolean(t));
  const text = given.join(' \n ');
  if (!text.trim()) return null;
  // A trigger's words stand in one cell, never put together from two. A line break inside a cell is a space there, as
  // a sheet wraps its text.
  const cells = given.map((t) => t.replace(/[\r\n]+/g, ' '));
  for (const s of SUGGESTIONS) if (Array.isArray(s.test) ? inOrder(cells, s.test) : s.test.test(text)) return { key: s.key, why: s.why };
  return null;
}

const LEADING_VERB = /^(submit|prepare|record|amend|verify|calculate|research|decide on|decide|match|identify|confirm|recoup|correct|validate|process|route|resolve)\s+/i;
export function stepObject(title: string): string {
  const rest = title.replace(LEADING_VERB, '');
  return rest === title ? title : rest;
}
/** Text as it reads mid-sentence: a leading capitalized word is lowered ("Verify" to "verify"), an acronym ("OCMT") is kept. */
export const midSentence = (t: string) => (/^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
export function actedOn(verb: 'prepared' | 'submitted', title: string): string {
  const expected = verb === 'prepared' ? /^prepare\s+/i : /^submit\s+/i;
  return expected.test(title) ? `${verb} ${midSentence(title.replace(expected, ''))}` : `${verb}: ${midSentence(title)}`;
}

