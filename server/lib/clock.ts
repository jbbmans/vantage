import { isoDay } from '../../shared/metrics.ts';
import { zonedNow } from '../../shared/wallClock.ts';

// isoDay reads a date's local fields; pair it with zonedNow, whose local fields hold the instance's wall clock.
export { isoDay };

/** The calendar day in the instance's timezone, not UTC: after 7pm Central the UTC date is already tomorrow. */
export function zonedDay(timezone: string, offsetDays = 0, at = new Date()): string {
  const d = zonedNow(timezone, at);
  d.setDate(d.getDate() + offsetDays);
  return isoDay(d);
}

// The page reads the same wall clock for the zone a person chose (src/lib/utils.ts).
export { zonedNow };

/**
 * The UTC instant a calendar day begins in the instance's timezone. Stored timestamps are UTC, so a window of local
 * days has to be turned into UTC instants before comparing: treating "2026-10-01" as midnight UTC would drop
 * everything done after 8pm Eastern from that day.
 */
export function zonedDayStart(timezone: string, day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  let t = target;
  // Two passes settle the offset even on a day the clocks change.
  for (let i = 0; i < 2; i += 1) {
    const local = zonedNow(timezone, new Date(t));
    const wall = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds());
    t = target - (wall - t);
  }
  return new Date(t);
}

export const zonedDateOf = (timezone: string, instant: string | Date): string => isoDay(zonedNow(timezone, new Date(instant)));

/**
 * The calendar day after a YYYY-MM-DD day. Not shiftDay, which throws on a day off the calendar ("2026-13-01"): this rolls
 * it over as zonedDayStart does, and the usage report passes days checked only for their shape.
 */
const dayAfter = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

/** [first instant, last instant] of a run of local days, as UTC ISO strings for comparing with stored timestamps. */
export function zonedDayBounds(timezone: string, from: string, to: string): [string, string] {
  return [zonedDayStart(timezone, from).toISOString(), new Date(zonedDayStart(timezone, dayAfter(to)).getTime() - 1).toISOString()];
}
