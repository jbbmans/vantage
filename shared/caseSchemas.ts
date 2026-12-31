/** What a case accepts from a request. Kept apart from caseModel.ts, whose labels the browser imports, so the
    browser bundle does not carry the validation library it never runs. */
import { z } from 'zod';
import { STAGES, WAITING_CATEGORIES, EXTERNAL_EVENTS, FUNDS_CHECK_RESULTS } from './caseModel.ts';
import { isoDate, optionalText, requiredText } from './schemas.ts';

const key = z.string().trim().regex(/^[a-z][a-z0-9_]{0,59}$/, 'Use a short lowercase key.');

const base = {
  supersedes: z.string().max(64).nullish().transform((v) => v || null),
  /** Which procedure step this entry belongs to, when the work follows one. */
  step: key.nullish(),
};

export const entrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('question'), text: requiredText(2000), ...base }),
  z.object({ kind: z.literal('finding'), text: requiredText(4000), ...base }),
  z.object({ kind: z.literal('note'), text: requiredText(4000), ...base }),
  z.object({
    kind: z.literal('observation'),
    /** A procedure field key ("current_award", "invoice_amount") or "other". */
    field: key,
    label: optionalText(120),
    /** Money as typed. Parsed to cents on the server; never stored as a float. */
    amount: z.union([z.string().max(40), z.number()]).nullish(),
    value_text: optionalText(500),
    /** What was typed beside a figure: where it was read, or what it is. Without a figure the words are the value. */
    text: optionalText(2000),
    not_shown: z.boolean().nullish(),
    system: optionalText(60),
    reference: optionalText(160),
    observed_on: isoDate.nullish(),
    ...base,
  }),
  z.object({
    kind: z.literal('decision'),
    decision: key,
    choice: key,
    rationale: requiredText(2000, 'Say why.'),
    ...base,
  }),
  z.object({ kind: z.literal('action_prepared'), step: key, reference: optionalText(160), text: optionalText(2000), supersedes: base.supersedes }),
  z.object({
    kind: z.literal('action_submitted'),
    step: key,
    reference: optionalText(160),
    text: optionalText(2000),
    control_acknowledgement: optionalText(1000),
    /** Mark the work as waiting on this category in the same step. */
    then_wait: z.enum(WAITING_CATEGORIES).nullish(),
    supersedes: base.supersedes,
  }),
  z.object({
    kind: z.literal('external_event'),
    step: key,
    event: z.enum(EXTERNAL_EVENTS),
    system: optionalText(60),
    reference: optionalText(160),
    observed_on: isoDate.nullish(),
    text: optionalText(2000),
    supersedes: base.supersedes,
  }),
  z.object({
    kind: z.literal('funds_check'),
    result: z.enum(FUNDS_CHECK_RESULTS),
    system: optionalText(60),
    reference: optionalText(160),
    text: optionalText(2000),
    ...base,
  }),
  z.object({
    kind: z.literal('verification'),
    check: key,
    result: z.enum(['verified', 'not_verified']),
    reference: optionalText(160),
    text: optionalText(2000),
    ...base,
  }),
]);
export type EntryInput = z.infer<typeof entrySchema>;

export const stageChangeSchema = z.object({
  stage: z.enum(STAGES),
  reason: optionalText(1000),
  waiting_category: z.enum(WAITING_CATEGORIES).nullish(),
  expected_by: isoDate.nullish(),
  version: z.number().int().nullish(),
  /**
   * With a stage that reopens a closed case: this is the Undo of the close the same person made moments ago, back to the
   * stage it was closed from. What that close closed comes back with the case (takeBackClose).
   */
  undo: z.literal(true).optional(),
});

export const handoffSchema = z.object({
  to_user_id: z.string().min(1).max(64),
  /** What the next person needs to know. Worth writing when work changes hands part-done; never required, so a leader
      handing out thirty new cases is not made to type thirty notes. */
  note: optionalText(1000),
  version: z.number().int().nullish(),
});
