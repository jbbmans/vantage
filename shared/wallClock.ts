/**
 * A zone's wall clock, for the server and the page alike: `zonedNow(zone)` is a Date whose local fields (getFullYear,
 * getDate, getHours...) hold the time in that zone, so isoDay and the period arithmetic in shared/metrics.ts, which read
 * local fields, count that zone's days. A zone that does not exist gives back `at` unchanged.
 */

// Building a formatter costs far more than using one, and a reader has one zone.
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterFor = (timezone: string) => {
  let f = formatters.get(timezone);
  if (!f) formatters.set(timezone, f = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  return f;
};

export function zonedNow(timezone: string, at = new Date()): Date {
  try {
    const parts = formatterFor(timezone).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
    return new Date(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  } catch { return at; }
}
