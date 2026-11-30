/**
 * How GenAI.mil routes a model, read from its id as the gateway's API documentation gives it ("Model Identifier
 * Taxonomy", Phase 0 open beta):
 *
 * - **standard**: metered inference that keeps the system message and honors a JSON schema. A Gemini model on this
 *   lane carries the `-withtools` suffix; another provider's model goes by its vendor's own id.
 * - **assist**: a plain Gemini id. Grounded in the gateway's enterprise search, free of credits, and it drops the
 *   system message and ignores schemas. Vantage's rules for a draft are its system message, so nothing is drafted here.
 * - **embedding**: vectors, not text.
 *
 * The documentation says a plain Gemini id may one day name the standard lane (a "canonical alias cutover"). Until the
 * gateway schedules one, the suffix is the only sign of the lane there is.
 */
export type AiModelLane = 'standard' | 'assist' | 'embedding';

/** The model a new deployment drafts with: the one the gateway's own examples use. */
export const AI_DEFAULT_MODEL = 'gemini-3.8-flash-withtools';

export function aiModelLane(id: string): AiModelLane {
  const model = id.trim().toLowerCase();
  if (model.includes('embedding')) return 'embedding';
  if (model.startsWith('gemini-') && !model.endsWith('-withtools')) return 'assist';
  return 'standard';
}

/** Whether Vantage drafts with this model: only one that will read its rules. */
export const draftsWith = (id: string): boolean => aiModelLane(id) === 'standard';

/** Why a model is not drafted with, for the person choosing models. */
export function laneRefusal(id: string): string | null {
  const lane = aiModelLane(id);
  if (lane === 'assist') return `${id} is on the gateway's assist lane, which drops Vantage's drafting rules. Use its -withtools model.`;
  if (lane === 'embedding') return `${id} is an embedding model and drafts nothing.`;
  return null;
}
