/**
 * What is left of an obligation: de-obligating an unsupported amount, a payment for less than the obligation, and
 * closing out an award. Drafted from DoD FMR Volume 3, Chapter 8, the FAR and the Marine Corps' travel guidance, and
 * validated by the product owner, a serving Financial Management Resource Analyst (3451), on 2026-12-09
 * (docs/domain/FINANCIAL_LIFECYCLE.md). Validated SME workflows: an approved command SOP, official system guidance
 * or policy overrides them.
 */
import { SME_VALIDATOR, SME_REVIEWED, type Procedure, type ProcedureStep } from './procedureTypes.ts';
import { KSD_FIELDS, REFER, action, observeBalances, posted, residual, resolveStep, verifyStep } from './fmraProcedures.ts';

const FMR_38 = 'DoD FMR Volume 3, Chapter 8 (August 2023)';
const MARADMIN_359 = 'MARADMIN 359/25 (1 August 2025), unsubmitted DTS vouchers';
const VALIDATED = `${SME_VALIDATOR.charAt(0).toLowerCase()}${SME_VALIDATOR.slice(1)}`;

const LIMITS = [
  'Validated by one serving analyst against how the work is done. It is not an approved command SOP, and governing policy overrides it.',
  'System screen paths are left out on purpose.',
  'Each obligation document is worked on its own.',
];

/** A verification with its own meaning or responsibility, where the shared builder's defaults do not say enough. */
const verify = (key: string, check: string, title: string, what: string, source: string, opts: { onlyWhen?: ProcedureStep['onlyWhen']; meaning?: string; responsibility?: ProcedureStep['responsibility'] } = {}): ProcedureStep => {
  const step = verifyStep(key, check, title, what, source, opts.onlyWhen);
  return { ...step, ...(opts.responsibility ? { responsibility: opts.responsibility } : {}), help: { ...step.help, ...(opts.meaning ? { meaning: opts.meaning } : {}) } };
};

const validated = { authority: 'validated_sme_workflow' as const, reviewed: SME_REVIEWED, validated_by: SME_VALIDATOR, screenPaths: 'left_out' as const };

// De-obligating an unsupported amount ---------------------------------------------------------------------------------

const DEOB_SRC = `${FMR_38}, 16.8`;
const DEOB_ROUTES = ['contract', 'intragovernmental', 'travel'];

export const ULO_DEOBLIGATION: Procedure = {
  key: 'ulo_deobligation', version: '1.0.0', short: 'De-obligation', family: 'obligation_lifecycle',
  title: 'De-obligate an unsupported amount',
  trigger: 'Research shows part or all of an unliquidated obligation is no longer needed: excess funds, a cancelled requirement, a closed-out award, or a travel obligation that will not be paid.',
  objective: 'Take off only the amount that is not needed, never below what is still owed, through the document the kind of obligation needs, with the substantiation on the record.',
  ...validated,
  source: `${FMR_38}, section 16.8 (de-obligation), with ${MARADMIN_359} for travel. Drafted from them and confirmed by ${VALIDATED}. A validated workflow, not an approved command SOP and not policy.`,
  limitations: [
    ...LIMITS,
    'The FMR gives 10 days from identifying the amount to start and substantiate the de-obligation, and 10 days from receiving the documentation to record it. Vantage states them and does not track them: set the document’s due date from them.',
  ],
  references: [`${FMR_38}, 16.8, 16.8.2 (contracts), 16.8.3 (travel), 16.8.5 (intragovernmental)`, MARADMIN_359],
  resolvesOn: [{ check: 'condition_cleared', label: 'The obligation shows reduced by the amount de-obligated' }],
  resolveNeeds: [{ check: 'deobligation_substantiated', label: 'The amount de-obligated is substantiated' }],
  steps: [
    observeBalances(`${FMR_38}, 16`),
    residual(`${FMR_38}, 16`),
    {
      key: 'amount', title: 'Record the amount to de-obligate', kind: 'research',
      fields: [
        { key: 'deobligation_amount', label: 'Amount to de-obligate', money: true },
        { key: 'identified_on', label: 'Day the unsupported amount was identified', hint: 'As YYYY-MM-DD. The FMR’s 10 days to start and substantiate the de-obligation run from this day.' },
      ],
      responsibility: ['p2p_inquiry'],
      help: {
        objective: 'Say how much comes off and when it was found, so the clock and the amount are on the record.',
        system: 'DAI', what: 'Record the amount no longer needed, and the day research identified it.',
        meaning: 'Unsupported obligations are de-obligated. Supported ones are not, however old they are.',
        done: 'The amount and the day are recorded.', path: null, source: DEOB_SRC,
      },
    },
    verify('substantiate', 'deobligation_substantiated', 'Substantiate the amount',
      'Record the evidence that the amount is no longer needed (final delivery and payment, a cancellation, the contracting officer’s determination, the traveler’s status) and that what stays obligated still covers everything owed.',
      DEOB_SRC, { meaning: 'An obligation is never reduced below what is still owed.' }),
    {
      key: 'route', title: 'Decide which document takes it off', kind: 'decision',
      decision: {
        key: 'deobligation_route',
        choices: [
          { key: 'contract', label: 'Contract or order: the contracting officer’s modification', hint: 'A unilateral modification removes excess funds, a cancellation or the balance at final closure (16.8.2).' },
          { key: 'intragovernmental', label: 'MIPR or other agreement: the performing agency’s amended acceptance', hint: 'A new DD 448-2, FS 7600B or other key supporting document for the lower amount (16.8.5).' },
          { key: 'travel', label: 'Travel order: through DTS, or by hand only case by case', hint: 'After documented attempts to reach the traveler, or written consent (16.8.3).' },
          REFER,
        ],
      },
      help: {
        objective: 'Choose the route the kind of obligation takes, and say why.',
        what: 'An award comes off by the contracting officer’s modification, an agreement by the performing agency’s amended acceptance, a travel order through DTS.',
        meaning: 'Choosing the route changes nothing in DAI yet.',
        done: 'A decision with its reason is recorded.', path: null, source: DEOB_SRC,
      },
    },
    action('request_modification', 'Ask contracting for the modification that removes the amount',
      'Send the contracting officer the substantiation and ask for the unilateral modification. Record the modification number the contracting office issues.',
      { onlyWhen: { decision: 'deobligation_route', choices: ['contract'] }, requires: { check: 'deobligation_substantiated', message: 'Substantiate the amount before asking for the modification.' }, waitsOn: 'external_response', source: `${FMR_38}, 16.8.2` }),
    action('obtain_amended_acceptance', 'Obtain the performing agency’s amended acceptance',
      'Ask the performing agency for an amended acceptance for the lower amount (a new DD 448-2 or FS 7600B), then reduce the obligation to it.',
      { onlyWhen: { decision: 'deobligation_route', choices: ['intragovernmental'] }, requires: { check: 'deobligation_substantiated', message: 'Substantiate the amount before asking the performing agency.' }, waitsOn: 'external_response', responsibility: ['p2p_mipr_ack'], source: `${FMR_38}, 16.8.5` }),
    verify('travel_authorized', 'travel_deobligation_authorized', 'Document the attempts to reach the traveler, or the written consent',
      'Record the documented attempts to reach the traveler, or the written consent of the approving official or funds holder.',
      `${FMR_38}, 16.8.3`, { onlyWhen: { decision: 'deobligation_route', choices: ['travel'] } }),
    action('clear_travel', 'Clear the travel obligation',
      'Clear it through the voucher where DTS can. Change it by hand in DAI only case by case, after research: a manual change disrupts the DTS-to-DAI interface. Check first whether the order is already on its way to a zero-dollar voucher.',
      { onlyWhen: { decision: 'deobligation_route', choices: ['travel'] }, requires: { check: 'travel_deobligation_authorized', message: 'Document the attempts to reach the traveler, or the written consent, first.' }, waitsOn: 'posting', responsibility: ['p2p_dts_axol'], source: `${FMR_38}, 16.8.3; ${MARADMIN_359}` }),
    posted(['request_modification', 'obtain_amended_acceptance', 'clear_travel'], { decision: 'deobligation_route', choices: DEOB_ROUTES }, DEOB_SRC, 'posted', 'De-obligation approved and posted'),
    verify('verify_cleared', 'condition_cleared', 'Verify the obligation is reduced',
      'Confirm the obligation now shows reduced by the amount de-obligated, and that what is still owed stayed obligated. Record where you saw it.',
      DEOB_SRC, { onlyWhen: { decision: 'deobligation_route', choices: DEOB_ROUTES } }),
    resolveStep('Resolve once the amount is substantiated and the obligation is verified reduced by it.'),
  ],
};

// A payment for less than the obligation ------------------------------------------------------------------------------

const PARTIAL_SRC = `${FMR_38}, 8.3.2 and 16`;
const PARTIAL_CORRECTIVE = ['excess', 'misposted'];

export const PARTIAL_LIQUIDATION: Procedure = {
  key: 'partial_liquidation', version: '1.0.0', short: 'Partial liquidation', family: 'obligation_lifecycle',
  title: 'Partly liquidated obligation: decide what the balance is',
  trigger: 'A payment posted for less than the obligation, and a balance remains.',
  objective: 'Establish whether the remaining balance is still owed, is excess, or is a payment that posted somewhere else, and take that path.',
  ...validated,
  source: `Drafted from ${FMR_38}, which has unliquidated obligations reviewed and unsupported amounts de-obligated, and confirmed by ${VALIDATED}. A validated workflow, not an approved command SOP and not policy.`,
  limitations: [...LIMITS, 'An excess is de-obligated, and a misposted payment worked, as documents of their own: this one records them and resolves when the balance clears.'],
  references: [`${FMR_38}, 8.3.2, 16`],
  resolvesOn: [
    { check: 'condition_cleared', label: 'The remaining balance cleared' },
    { check: 'balance_validated', label: 'The remaining balance was validated as still owed' },
  ],
  steps: [
    observeBalances(`${FMR_38}, 16`),
    residual(`${FMR_38}, 16`),
    {
      key: 'research', title: 'Research the payment and what is still expected', kind: 'research',
      fields: [
        { key: 'final_invoice', label: 'Was the payment on the final invoice?', options: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }, { key: 'unknown', label: 'Not yet known' }] },
        ...KSD_FIELDS,
      ],
      responsibility: ['p2p_inquiry'],
      help: {
        objective: 'Know what the payment was and what is still to come before deciding what the balance is.',
        system: 'DAI', what: 'Check the invoice and payment records: whether the payment was on the final invoice, whether more deliveries or bills are expected, and whether any payment for this document posted somewhere else.',
        meaning: 'A payment for less than the obligation is not by itself an error: more may still be owed.',
        done: 'Whether the invoice was final is recorded, with the evidence you examined.', path: null, source: PARTIAL_SRC,
      },
    },
    {
      key: 'balance', title: 'Decide what the remaining balance is', kind: 'decision',
      decision: {
        key: 'remaining_balance',
        choices: [
          { key: 'more_expected', label: 'Still owed: more deliveries or invoices are expected', hint: 'The balance stays obligated. Validate it and say when you will look again.' },
          { key: 'excess', label: 'Excess: the final invoice is paid and nothing more is owed', hint: 'De-obligate the excess.' },
          { key: 'misposted', label: 'A payment for this document posted somewhere else', hint: 'Work it as an unmatched transaction.' },
          REFER,
        ],
      },
      help: {
        objective: 'Choose what the evidence shows the balance to be, and say why.',
        what: 'Is the balance still owed, excess, or a payment that went to another document or line?',
        meaning: 'A likely explanation is not a proven fact. Choose the one your evidence shows.',
        done: 'A decision with its reason is recorded.', path: null, source: PARTIAL_SRC,
      },
    },
    verify('verify_valid', 'balance_validated', 'Validate the remaining balance',
      'Show what is still owed with its supporting documents (the open delivery, the expected invoice), and record when you will look again.',
      PARTIAL_SRC, { onlyWhen: { decision: 'remaining_balance', choices: ['more_expected'] } }),
    verify('confirm_final', 'final_payment_confirmed', 'Confirm nothing more will be billed',
      'Confirm the final invoice is paid and nothing more is owed: the vendor’s final invoice, the contracting officer, or for a MIPR the performing agency’s final bill.',
      PARTIAL_SRC, { onlyWhen: { decision: 'remaining_balance', choices: ['excess'] }, meaning: 'Before the final invoice is paid, the balance is not yet excess.' }),
    action('start_deobligation', 'Start the de-obligation of the excess',
      'Work the excess under the procedure that de-obligates an unsupported amount, as a document of its own, and record that document here.',
      { onlyWhen: { decision: 'remaining_balance', choices: ['excess'] }, requires: { check: 'final_payment_confirmed', message: 'Confirm nothing more will be billed before de-obligating the excess.' }, waitsOn: 'posting', source: `${FMR_38}, 16.8` }),
    action('route_unmatched', 'Work the misposted payment as an unmatched transaction',
      'The payment exists and did not apply to this document. Work it under the UMT procedure, as a document of its own, and record it here.',
      { onlyWhen: { decision: 'remaining_balance', choices: ['misposted'] }, waitsOn: 'posting', responsibility: ['p2p_unmatched_tbo'], source: PARTIAL_SRC }),
    posted(['start_deobligation', 'route_unmatched'], { decision: 'remaining_balance', choices: PARTIAL_CORRECTIVE }, PARTIAL_SRC, 'posted', 'De-obligation or correction posted'),
    verify('verify_cleared', 'condition_cleared', 'Verify the balance cleared',
      'Confirm the obligation now equals what was paid, or that the payment now shows against this document. Record where you saw it.',
      PARTIAL_SRC, { onlyWhen: { decision: 'remaining_balance', choices: PARTIAL_CORRECTIVE } }),
    resolveStep('Resolve once the balance is verified cleared, or validated as still owed.'),
  ],
};

// Closing out an award ------------------------------------------------------------------------------------------------

const OWNER = `${SME_VALIDATOR}, 2026-12-09`;
const FAR_CLOSEOUT = 'FAR 4.804-1 and 4.804-5; DFARS PGI 204.804';
const CLOSEOUT_ROUTES = ['contract', 'mipr'];

export const AWARD_CLOSEOUT: Procedure = {
  key: 'award_closeout', version: '1.0.0', short: 'Closeout', family: 'obligation_lifecycle',
  title: 'Close out an award',
  trigger: 'Everything on an award is delivered and the final invoice is paid, or should be.',
  objective: 'Take the award to closed: the excess de-obligated, what is left on the requisition released, and nothing left open.',
  ...validated,
  source: `The product owner’s six steps, as ${VALIDATED} wrote them on 2026-12-09, with ${FAR_CLOSEOUT} for contracting’s part. A validated workflow, not an approved command SOP and not policy.`,
  limitations: [
    ...LIMITS,
    'Practice can differ by command and contracting office, and an approved local SOP overrides these steps.',
    'Contracting’s closeout of the contract file (FAR 4.804) is contracting’s, and is recorded here as something observed.',
  ],
  references: [FAR_CLOSEOUT, `${FMR_38}, 16.8.2 (de-obligation at final closure)`],
  resolvesOn: [{ check: 'condition_cleared', label: 'Nothing is still open on the award or its requisition' }],
  resolveNeeds: [
    { check: 'delivery_and_final_payment', label: 'Everything is delivered, accepted and paid' },
    { check: 'no_open_exceptions', label: 'No UMT, invoice hold or claim is open' },
    { check: 'requisition_released', label: 'What was left on the requisition is released' },
  ],
  steps: [
    observeBalances(OWNER),
    verify('confirm_complete', 'delivery_and_final_payment', 'Confirm everything is delivered, accepted and paid',
      'Confirm everything is delivered and accepted, and the final invoice is paid. Record where you saw each.',
      `${OWNER}, step 1; FAR 4.804-1`, { meaning: 'Until then, the difference between what is obligated and what is paid is not yet excess.' }),
    {
      key: 'calculate', title: 'Work out the excess', kind: 'calculation', formula: 'closeout_excess',
      help: {
        objective: 'Know exactly what comes off the award, and what the requisition still holds.',
        what: 'Obligated minus paid is the excess. Vantage also shows what the requisition holds above the obligation, which is released once the award closes.',
        meaning: 'A figure not shown is not zero: read the obligation and the amount paid as amounts.',
        done: 'A calculation citing its inputs is on the record, and nothing has changed since.', path: null, source: `${OWNER}, step 2`,
      },
    },
    verify('clear_exceptions', 'no_open_exceptions', 'Clear any UMTs, invoice holds or claims',
      'Check the award for unmatched transactions, invoices on hold and open claims. Work any you find under its own procedure first, then record that none is open, and where you looked.',
      `${OWNER}, step 3`, { meaning: 'An award with an open payment problem is not ready to close.' }),
    {
      key: 'route', title: 'Decide who closes it out', kind: 'decision',
      decision: {
        key: 'closeout_route',
        choices: [
          { key: 'contract', label: 'Contract or order: contracting closes it out', hint: 'Contracting closes the file and de-obligates the excess.' },
          { key: 'mipr', label: 'MIPR: the performing agency’s final bill', hint: 'Get the final bill from the performing agency, then reduce the obligation to it.' },
          REFER,
        ],
      },
      help: {
        objective: 'Choose who takes the excess off, and say why.',
        what: 'Contracting closes out an award it made. For a MIPR, the performing agency’s final bill says what was used.',
        done: 'A decision with its reason is recorded.', path: null, source: `${OWNER}, step 4`,
      },
    },
    action('request_closeout', 'Ask contracting to close out and de-obligate the excess',
      'Send contracting the closeout request with the excess. Contracting closes the file, de-obligates the excess by modification and prepares the contract completion statement. Record the modification number it issues.',
      { onlyWhen: { decision: 'closeout_route', choices: ['contract'] }, requires: { check: 'no_open_exceptions', message: 'Clear any UMTs, invoice holds or claims before asking for closeout.' }, waitsOn: 'external_response', source: `${OWNER}, step 4; FAR 4.804-5` }),
    action('obtain_final_bill', 'Get the performing agency’s final bill',
      'Ask the performing agency for its final bill, then reduce the MIPR obligation to the billed amount with its amended acceptance.',
      { onlyWhen: { decision: 'closeout_route', choices: ['mipr'] }, requires: { check: 'no_open_exceptions', message: 'Clear any UMTs, invoice holds or claims before closing out the MIPR.' }, waitsOn: 'external_response', responsibility: ['p2p_mipr_ack'], source: `${OWNER}, step 4; ${FMR_38}, 16.8.5` }),
    posted(['request_closeout', 'obtain_final_bill'], { decision: 'closeout_route', choices: CLOSEOUT_ROUTES }, `${OWNER}, step 4`, 'posted', 'Excess de-obligated and posted'),
    verify('release_requisition', 'requisition_released', 'Release what is left on the requisition',
      'Amend or close the requisition so it no longer holds funds the award will not use, and record the amendment once it is effective. If nothing was left, record where you checked.',
      `${OWNER}, step 5`, { responsibility: ['iproc_requisitions'], meaning: 'An amendment approved is not yet effective.' }),
    verify('verify_cleared', 'condition_cleared', 'Check that nothing is still open',
      'Confirm no unliquidated obligation, open commitment, UMT or invoice hold remains on the award or its requisition. Record the report or screen and its date.',
      `${OWNER}, step 6`),
    resolveStep('Resolve once everything is delivered and paid, nothing is open against the award, the requisition is released and nothing is still open.'),
  ],
};

export const OBLIGATION_PROCEDURES: Procedure[] = [ULO_DEOBLIGATION, PARTIAL_LIQUIDATION, AWARD_CLOSEOUT];
