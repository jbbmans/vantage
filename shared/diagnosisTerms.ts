/** The diagnoser's fixed terms: its sections, issue types and guidance authorities, light enough for any screen. */
export const SECTIONS = [
  { key: 'issue_type', title: 'Issue type' },
  { key: 'probable_cause', title: 'Probable cause' },
  { key: 'missing_information', title: 'Missing information' },
  { key: 'research', title: 'Research needed' },
  { key: 'systems', title: 'Systems to inspect' },
  { key: 'calculations', title: 'Calculations' },
  { key: 'corrective_action', title: 'Corrective action' },
  { key: 'documents', title: 'Supporting documents' },
  { key: 'approvals', title: 'Approvals' },
  { key: 'downstream', title: 'Downstream effects' },
  { key: 'verification', title: 'Verification' },
  { key: 'resolution_criteria', title: 'Resolution criteria' },
] as const;
export type SectionKey = (typeof SECTIONS)[number]['key'];

/**
 * The sections only the engine writes. The issue type is read from the case, never from guidance; the supporting documents
 * and downstream effects (ADR-0073) are not yet sections guidance on file may speak to, as migration 030's CHECK lists them.
 */
type EngineOnly = 'issue_type' | 'documents' | 'downstream';
const ENGINE_ONLY = new Set<string>(['issue_type', 'documents', 'downstream']);

/** The sections guidance on file may speak to. */
export const GUIDANCE_SECTIONS = SECTIONS.filter((s) => !ENGINE_ONLY.has(s.key)).map((s) => s.key) as Array<Exclude<SectionKey, EngineOnly>>;
export type GuidanceSection = Exclude<SectionKey, EngineOnly>;

export const ISSUE_TYPES = [
  { key: 'umt', label: 'Unmatched transaction (UMT)', short: 'UMT', procedure: 'umt_four_stage', family: 'umt' },
  { key: 'umt_2way', label: '2-Way UMT: PO open quantity below DCAS quantity', short: '2-Way UMT', procedure: 'umt_2way_po_qty', family: 'umt' },
  { key: 'invoice_hold', label: 'Invoice on hold', short: 'Hold', procedure: 'invoice_hold', family: 'invoice_hold' },
  { key: 'feeder_reject', label: 'Feeder-system reject (DTS or GCSS-MC)', short: 'Reject', procedure: 'feeder_reject', family: 'feeder_reject' },
  { key: 'interface_error', label: 'Interface error (ServMart or fuel)', short: 'Interface', procedure: 'interface_error', family: 'interface_error' },
  { key: 'ocmt', label: 'Open commitment (OCMT)', short: 'OCMT', procedure: 'ocmt_research', family: 'ocmt' },
  { key: 'udou', label: 'Undelivered order, unpaid (UDOU)', short: 'UDOU', procedure: 'udou_research', family: 'udou' },
  { key: 'dou', label: 'Delivered order, unpaid (DOU)', short: 'DOU', procedure: 'dou_research', family: 'dou' },
  { key: 'oto', label: 'Outstanding travel order (OTO)', short: 'OTO', procedure: 'oto_research', family: 'oto' },
] as const;
export type IssueKey = (typeof ISSUE_TYPES)[number]['key'];
export const ISSUE_KEYS = ISSUE_TYPES.map((i) => i.key) as IssueKey[];
export const issueType = (key: string | null | undefined) => ISSUE_TYPES.find((i) => i.key === key) || null;
const ISSUE_FOR_PROCEDURE: Record<string, IssueKey> = Object.fromEntries(ISSUE_TYPES.map((i) => [i.procedure, i.key]));
export const issueForProcedure = (key: string | null | undefined): IssueKey | null => (key ? ISSUE_FOR_PROCEDURE[key] ?? null : null);

/** The kinds of source a person can put on file (migration 030). FMRAC, SME walkthroughs and inference are not. */
export const GUIDANCE_AUTHORITIES = ['official_policy', 'official_system_guidance', 'approved_local_sop', 'validated_sme_workflow', 'historical_case'] as const;
export type GuidanceAuthority = (typeof GUIDANCE_AUTHORITIES)[number];
/** What a Unit Manager may put on file for their Unit Instance. */
export const UNIT_GUIDANCE_AUTHORITIES: readonly GuidanceAuthority[] = ['approved_local_sop', 'validated_sme_workflow'];
/** What a Vantage Administrator may put on file for the whole service. */
export const ENTERPRISE_GUIDANCE_AUTHORITIES: readonly GuidanceAuthority[] = ['official_policy', 'official_system_guidance'];

