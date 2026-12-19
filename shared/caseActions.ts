/**
 * What kind of action a recommendation asks for, from a fixed set (ADR-0073), and the supporting documents that action's
 * event needs. The diagnoser names the kind beside every corrective step it recommends, and names an action for the case
 * as a whole only when the evidence on the case supports one: research until the cause is decided, escalation while it is
 * referred for review, and the correction's own kind once a person has decided the cause.
 *
 * Every action step of every procedure has a kind here (a test refuses a new step without one). The kinds are Vantage's
 * words for grouping the work. The documents an action needs come from the training reference's rule that evidence belongs
 * to its event (shared/fmra/evidence.ts) and from each purchase method's key supporting documents (shared/fmra/methods.ts).
 */

export const ACTION_KINDS = [
  { key: 'research', label: 'Research', meaning: 'Find out what happened before anything on the record is changed.' },
  { key: 'reconciliation', label: 'Reconciliation', meaning: 'Make the record match the supported event: a payment, a receipt or an award matched to what the evidence shows.' },
  { key: 'requisition_amendment', label: 'Requisition amendment', meaning: 'Amend or cancel the requisition that holds the commitment.' },
  { key: 'award_modification', label: 'Award modification', meaning: 'Modify the award, order or acceptance that holds the obligation.' },
  { key: 'document_correction', label: 'Document correction', meaning: 'Correct a receipt, the financial data or a travel document through the process that owns it.' },
  { key: 'documentation', label: 'More supporting documentation', meaning: 'Obtain the supporting document it needs before it can be corrected or closed.' },
  { key: 'coordination', label: 'Coordination with another office', meaning: 'Another office does the work: DFAS, contracting, the performing agency, the traveler or HQMC.' },
  { key: 'escalation', label: 'Escalation', meaning: 'Someone with the authority approves it or decides it.' },
] as const;

export type ActionKind = (typeof ACTION_KINDS)[number]['key'];
export const ACTION_KIND_KEYS = ACTION_KINDS.map((k) => k.key) as ActionKind[];
export const actionKind = (key: ActionKind) => ACTION_KINDS.find((k) => k.key === key)!;

/** The training reference's groups of key supporting documents (shared/fmra/evidence.ts KSD_GROUPS). */
export type KsdGroup = 'request' | 'receipt' | 'payment';

/** Each action step's kind, and the group of key supporting documents its event needs, where one does. */
export const STEP_ACTION: Readonly<Record<string, { kind: ActionKind; ksd?: KsdGroup }>> = {
  // The commitment: the requisition.
  amend_requisition: { kind: 'requisition_amendment', ksd: 'request' },
  recoup_commitment: { kind: 'requisition_amendment', ksd: 'request' },
  // The obligation: the award, order or acceptance.
  award_modification: { kind: 'award_modification', ksd: 'request' },
  submit_modification: { kind: 'award_modification', ksd: 'request' },
  process_award: { kind: 'award_modification', ksd: 'request' },
  recoup_award: { kind: 'award_modification', ksd: 'request' },
  adjust_award: { kind: 'award_modification', ksd: 'request' },
  modify_award: { kind: 'award_modification', ksd: 'request' },
  request_modification: { kind: 'award_modification', ksd: 'request' },
  obtain_amended_acceptance: { kind: 'award_modification', ksd: 'request' },
  start_deobligation: { kind: 'award_modification', ksd: 'request' },
  request_closeout: { kind: 'award_modification', ksd: 'request' },
  // A receipt, the financial data or a travel document, corrected where it lives.
  record_receipt: { kind: 'document_correction', ksd: 'receipt' },
  correct_receipt: { kind: 'document_correction', ksd: 'receipt' },
  correct_interface: { kind: 'document_correction' },
  correct_data: { kind: 'document_correction' },
  resolve_bfs: { kind: 'document_correction' },
  cancel_or_adjust: { kind: 'document_correction' },
  clear_travel: { kind: 'document_correction' },
  // The record matched to the supported event.
  non1081_match: { kind: 'reconciliation', ksd: 'payment' },
  non1081: { kind: 'reconciliation', ksd: 'payment' },
  correct_hold: { kind: 'reconciliation', ksd: 'payment' },
  reconcile_award: { kind: 'reconciliation', ksd: 'payment' },
  route_unmatched: { kind: 'reconciliation', ksd: 'payment' },
  post_award: { kind: 'reconciliation', ksd: 'request' },
  // Another office does it.
  process_acknowledgement: { kind: 'coordination', ksd: 'request' },
  notify_traveler: { kind: 'coordination' },
  submit_1081: { kind: 'coordination', ksd: 'payment' },
  bill_correction: { kind: 'coordination' },
  alias_request: { kind: 'coordination' },
  // Someone with the authority decides or approves it.
  route_approval: { kind: 'escalation' },
  request_funding: { kind: 'escalation' },
  // A document the case needs first.
  obtain_final_bill: { kind: 'documentation' },
};

/** What each group of key supporting documents proves, as the training reference maps documents to events. */
export const KSD_FOR_EVENT: Readonly<Record<KsdGroup, { event: string; documents: string }>> = {
  request: { event: 'the commitment or the obligation', documents: 'the approved request for the requisition, and the award or acceptance for the obligation' },
  receipt: { event: 'the receipt', documents: 'the receiving evidence: the signed receiving record, such as a DD 250, a DD 1348-1A or the vendor’s receipt' },
  payment: { event: 'the match and the reconciliation', documents: 'the payment evidence, and the award it is matched to' },
};
