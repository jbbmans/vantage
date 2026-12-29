import type { AppContext } from '../context.ts';
import { setCurrencySymbol } from '../../shared/metrics.ts';

/**
 * Makes a change in one transaction. The settings are held in memory as well as stored, and only the stored ones go back
 * with a transaction, so where any of it fails, the commit included, the ones in memory are put back as they were: what
 * was not kept is not in force either.
 */
export function inOneChange<T>(ctx: AppContext, change: () => T): T {
  const before = structuredClone(ctx.runtime);
  // Immediate: the write lock is taken at the start, so a read made first cannot be overtaken by another connection.
  try { return ctx.db.transaction(change).immediate(); } catch (error) {
    if (before) { Object.assign(ctx.runtime, before); setCurrencySymbol(before.metrics.currency_symbol); }
    throw error;
  }
}
