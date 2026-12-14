import { zonedNow } from '../../shared/wallClock.ts';

/**
 * Whose calendar the page counts days on. The zone a person chose (Settings, Profile) is set when who they are is read
 * (useIdentity); with none chosen it is this device's own, and the server counts their days there too, from the zone
 * each request names (server/lib/zone.ts). Either way the page and the server agree on what today is.
 */
let calendarZone: string | null = null;

export const setCalendarZone = (zone: string | null | undefined) => { calendarZone = zone || null; };

/** Now, as a Date whose local fields hold the person's calendar: what their today and their periods are counted on. */
export const calendarNow = (): Date => (calendarZone ? zonedNow(calendarZone) : new Date());
