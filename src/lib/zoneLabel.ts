// "New York · EDT", not "America/New York · EDT": the city is what people recognise, and the menu fits a phone.
// Where Marines are, when the zone's own city is not it: Okinawa keeps Tokyo's time.
const ZONE_PLACES: Record<string, string> = { 'Asia/Tokyo': 'Okinawa / Tokyo', 'Pacific/Honolulu': 'Hawaii', 'UTC': 'UTC' };

/** A time zone in the words Settings uses for it: in Profile's menu, and beside the weekly digest's hour. */
export const zoneLabel = (tz: string) => { const city = ZONE_PLACES[tz] ?? (tz.split('/').pop() || tz).replace(/_/g, ' '); try { const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value; return name && name !== city ? `${city} · ${name}` : city; } catch { return city; } };
