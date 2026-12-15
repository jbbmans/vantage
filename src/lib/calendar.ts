import { isoDay } from '../../shared/metrics.ts';

/**
 * Whose calendar the page counts days on. The zone a person chose (Settings, Profile) is set when who they are is read
 * (useIdentity); with none chosen it is this device's own, and the server counts their days there too, from the zone
 * each request names (server/lib/zone.ts). Either way the page and the server agree on what today is.
 */
let calendarZone: string | null = null;

export const setCalendarZone = (zone: string | null | undefined) => { calendarZone = zone || null; };

/**
 * Now, as a Date whose local fields hold the person's calendar day: their today, at noon. The page counts days with it
 * (today, a period's days), never hours, so noon keeps it clear of any midnight a clock change moves. The day is read
 * in the chosen zone as "2026-12-14" (en-CA writes the year first), and a day-and-time with no offset is read as local.
 * A zone this browser does not know leaves it on its own calendar, as with none chosen.
 */
export const calendarNow = (): Date => {
  try {
    const day = calendarZone && new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: calendarZone })}T12:00`);
    if (day && day.getTime()) return day;
  } catch { /* an unknown zone */ }
  return new Date();
};

/** Tomorrow on the person's calendar: the earliest day a grant can end. */
export const localTomorrow = (): string => { const d = calendarNow(); d.setDate(d.getDate() + 1); return isoDay(d); };
