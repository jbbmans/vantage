import type { AppContext } from '../context.ts';
import { isTimeZone } from '../../shared/schemas.ts';
import { zonedDateOf, zonedDay } from './clock.ts';

/**
 * Whose calendar decides "today". A person may set their own timezone; a reserve unit's Marines live in every US
 * zone, and an instance has one. Without a setting, the zone of the device the request came from: the page counts its
 * days there, so the server counts the same ones. With neither (a scheduled email, a script), the instance's.
 */
export const zoneOf = (ctx: AppContext, user?: { timezone?: string | null; deviceZone?: string | null } | null): string =>
  user?.timezone && isTimeZone(user.timezone) ? user.timezone
    : user?.deviceZone && isTimeZone(user.deviceZone) ? user.deviceZone
      : ctx.config.timezone;

/**
 * Today as the person asking counts it. A file they download is named for this day: from seven in the evening Central
 * the UTC date is already tomorrow, and a file named for tomorrow is filed under the wrong day.
 */
export const todayOf = (ctx: AppContext, user?: { timezone?: string | null; deviceZone?: string | null } | null): string => zonedDay(zoneOf(ctx, user));

/**
 * The last day of a role given until a moment, as the person who gave it chose it. The page sends the end of that day on
 * its device's calendar, which west of UTC is already the next day there, so the device's zone names it even for someone
 * who saved another; without a device's, the person's own zone, then the instance's.
 */
export const lastDayOf = (ctx: AppContext, user: { timezone?: string | null; deviceZone?: string | null }, until: string | Date): string =>
  zonedDateOf(zoneOf(ctx, { ...user, timezone: user.deviceZone ?? user.timezone }), until);

// A zone's name as the IANA database writes it ("America/Chicago", "Etc/GMT+5", "UTC"): no offsets, nothing longer.
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+-]{0,30}(?:\/[A-Za-z0-9_+-]{1,30}){0,2}$/;
const checked = new Map<string, boolean>();

/**
 * The zone a request says its page is in (the x-vantage-zone header), when it names one that exists; otherwise null.
 * Names only, so the zones the server keeps a clock for stay the few hundred the database has.
 */
export function requestZone(header: string | undefined): string | null {
  if (!header || !ZONE_NAME.test(header)) return null;
  let ok = checked.get(header);
  if (ok === undefined) {
    ok = isTimeZone(header);
    if (checked.size < 2000) checked.set(header, ok);
  }
  return ok ? header : null;
}
