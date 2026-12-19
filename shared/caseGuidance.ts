/** What guidance on file accepts from a request, and how it is shown (ADR-0022). Kept apart from caseDiagnosis.ts, whose
    labels the browser imports, so the browser bundle does not carry the validation library it never runs. */
import { z } from 'zod';
import { optionalText, requiredText } from './schemas.ts';
import { GUIDANCE_SECTIONS, ISSUE_KEYS, type GuidanceAuthority, type GuidanceSection, type IssueKey } from './diagnosisTerms.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

export const guidanceInputSchema = z.object({
  authority: z.enum(['official_policy', 'official_system_guidance', 'approved_local_sop', 'validated_sme_workflow']),
  issue: z.enum(['any', ...ISSUE_KEYS] as [string, ...string[]]),
  section: z.enum(GUIDANCE_SECTIONS as unknown as [string, ...string[]]),
  text: requiredText(1000, 'Say what the source says to do.'),
  citation: requiredText(300, 'Cite the document and paragraph.'),
  approved_by: optionalText(200),
  effective_on: isoDate.nullish().transform((v) => v || null),
  supersedes_id: z.string().max(64).nullish().transform((v) => v || null),
  /** The correction people gave on a case that this entry puts on file (ADR-0073). */
  from_feedback: z.string().max(64).nullish().transform((v) => v || null),
});

export type GuidanceInput = {
  authority: GuidanceAuthority; issue: IssueKey | 'any'; section: GuidanceSection; text: string; citation: string;
  approved_by?: string | null; effective_on?: string | null; supersedes_id?: string | null; from_feedback?: string | null;
};

export const retireSchema = z.object({ reason: requiredText(500, 'Say why.') });

export const exampleSchema = z.object({
  text: requiredText(1000, 'Say what this document shows the next person.'),
  section: z.enum(GUIDANCE_SECTIONS as unknown as [string, ...string[]]).nullish(),
});

export interface GuidanceRecord {
  id: string;
  authority: GuidanceAuthority;
  issue: IssueKey | 'any';
  section: GuidanceSection;
  text: string;
  citation: string;
  approved_by: string | null;
  effective_on: string | null;
  /** The service's (official policy or system guidance), not one Unit Instance's. */
  enterprise: boolean;
  /** For a validated example: the cause its case was decided on, and its unit. */
  cause: string | null;
  unit: string | null;
  /** For a validated example the reader may open. */
  case: { id: string; title: string; reference: string | null } | null;
  supersedes_id: string | null;
  recorded_by: string;
  recorded_at: string;
  retired_at: string | null;
  retired_by: string | null;
  retired_reason: string | null;
}

/** A case's standing as a validated example, for the case page. */
export interface ExampleState {
  current: GuidanceRecord | null;
  may_validate: boolean;
  /** Why the reader may not mark it, when they may not. */
  reason: string | null;
  may_withdraw: boolean;
}
