/** What feedback on a diagnosis's recommendations accepts from a request, and how it is shown (ADR-0073). Kept apart from
    caseDiagnosis.ts, whose labels the browser imports, so the browser bundle does not carry the validation library. */
import { z } from 'zod';
import { optionalText } from './schemas.ts';
import { FEEDBACK_VERDICTS, type FeedbackVerdict } from './caseDiagnosis.ts';
import type { IssueKey, SectionKey } from './diagnosisTerms.ts';

export const feedbackInputSchema = z.object({
  key: z.string().min(1).max(80),
  verdict: z.enum(FEEDBACK_VERDICTS),
  note: optionalText(1000),
});

export interface FeedbackGiven { verdict: FeedbackVerdict; note: string | null; at: string }

/** On the case page: the reader's own latest word on each recommendation, and whether they may give it. */
export interface FeedbackState { may_give: boolean; reason: string | null; mine: Record<string, FeedbackGiven> }

export interface DiagnosisFeedbackResponse { given: FeedbackGiven; feedback: FeedbackState }

/** In the Unit Manager's console: what people said about one recommendation across the Unit Instance's cases. */
export interface FeedbackSummary {
  issue: IssueKey;
  section: SectionKey;
  key: string;
  /** The recommendation as it read when the feedback was last given. */
  text: string;
  authority: string;
  accepted: number;
  rejected: number;
  corrected: number;
  /** What people wrote, newest first: each correction and each reason for a rejection. */
  notes: Array<{
    id: string;
    verdict: 'rejected' | 'corrected';
    note: string;
    at: string;
    /** The case, for a reader who may open it. */
    case: { id: string; title: string } | null;
    /** The guidance a Unit Manager put on file from this correction. */
    on_file: string | null;
  }>;
}
