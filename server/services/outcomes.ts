import type { AppContext } from '../context.ts';
import { hasOutcome } from '../../shared/outcome.ts';

/**
 * hasOutcome (shared/outcome.ts) for the readers that count in SQL. The rule is not one SQL can state, so the few
 * results that may hold the field's place are read once each and judged by the rule itself. A result with an "s" or an
 * "r" in it always says something, since no placeholder word has either, which leaves nearly every real outcome unread.
 */
const MAY_HOLD_PLACE = "REPLACE(REPLACE(LOWER(t.result), 's', ''), 'r', '') = LOWER(t.result)";

/**
 * The results that are no outcome among the activities `where` keeps (SQL over `t`), blank ones with them, and how many
 * rows hold each, apart for each value of `by`. An entry with no result at all (NULL) is not among them.
 */
export function placeholderResults(ctx: AppContext, where: string, params: readonly unknown[], by = "''"): Array<{ result: string; by: string; n: number }> {
  return (ctx.db.prepare(`SELECT t.result AS result, ${by} AS by_value, COUNT(*) AS n FROM activities t WHERE ${where} AND ${MAY_HOLD_PLACE} GROUP BY 1, 2`).all(...params) as Array<{ result: string; by_value: string; n: number }>)
    .filter((r) => !hasOutcome(r.result)).map((r) => ({ result: r.result, by: r.by_value, n: r.n }));
}
