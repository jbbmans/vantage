import type { AppContext } from '../context.ts';

/**
 * A stored moment as a sentence gives it: "Dec 30, 1:00 AM EST", in the deployment's zone with the zone named. One
 * sentence is read by people in several zones, so the name says whose hour it is. The audit trail keeps the moment as
 * stored, in UTC.
 */
export const momentInWords = (ctx: AppContext, at: string): string =>
  new Date(at).toLocaleString('en-US', { timeZone: ctx.config.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
