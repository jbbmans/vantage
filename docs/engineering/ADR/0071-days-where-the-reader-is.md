# ADR-0071: A person's days are counted where they are

_Status: accepted, 2026-12-14_

## Context

Vantage stores instants in UTC and dates as days. Whatever turns "today", "This quarter" or "the last 30 days" into
days needs a calendar. The page used the device's; the server used the zone the person chose in Settings or, with
none chosen, the instance's (`VANTAGE_TIMEZONE`). Where the device is in neither, the two disagreed for the hours
between their midnights. On an instance on Eastern time, a Marine in Central who had chosen no zone saw work logged
between 11 pm and midnight fall out of a period that ended "today" on their screen, and a report drawn from the same
screen counted it in the next month. The casework fix of #163 named this and left it open. A reserve unit's Marines
live in every US zone, and an instance has one.

## Decision

1. **Whose calendar** (`zoneOf`, `server/lib/zone.ts`): the zone the person chose; else the zone of the device the
   request came from; else the instance's. A scheduled email or a script has no device, and keeps the instance's.
2. **The page names its zone.** Every API request and every file download carries `x-vantage-zone` with the device's
   IANA zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`). `requireAuth` accepts it only as a zone's name
   that exists (letters, digits, `_ + -`, up to three parts; no offsets), so the clocks the server keeps stay the few
   hundred zones there are. A name that is not a zone is ignored.
3. **Never stored.** It is the device's, not the account's: it lives on the request (`SessionUser.deviceZone`), is not
   written anywhere and is not sent back by `/api/me`. A file drawn after a wait (the export lane re-reads the account,
   ADR-0057) keeps the request's zone, so a PDF counts the days of the screen it was asked from.
4. **The page counts on the same calendar.** With a zone chosen, the page counts its today and its periods there
   (`src/lib/calendar.ts`), so a Marine who chose Eastern and travels with a device in Chicago sees one calendar
   everywhere. With none chosen it is the device's, as before.
5. **What follows the reader.** Named and rolling periods in the report library (`periodOf`) and its custom report's
   case days; the Analysis, the JEPES and FITREP input and their PDFs; the Statistics tab; the unit dashboard's
   overdue tasks and counseling due dates; the correspondence list's follow-ups due today; a draft's days from a
   case; and the metrics' default fiscal year.
6. **What stays on the deployment's calendar.** Figures about the service rather than a person's work: AI budgets
   per day, duty scoring, the daily counts and usage figures, the operator's pages, sign-in and maintenance notices
   (written with their zone's name), and the weekly email for a person who chose no zone. The correspondence telemetry
   counts days to a reply on that calendar too, no longer by UTC dates.

## Consequences

- The profile's zone menu offers "Automatic: Chicago · CST on this device" where it said "Unit default", and says
  that emails keep the unit's zone.
- A person on two devices in two zones, with no zone chosen, sees each device's today on that device. That is what
  each screen shows; choosing a zone makes it one.
- The page's part costs about 140 bytes of gzipped script on the first load (the zone each request names, and a chosen
  zone's day read without a formatter of its own, `src/lib/calendar.ts`). Main stood 75 bytes under the app's budget, so
  that budget moves to the next kilobyte, 258,048, as ADR-0056 sets bundle budgets.
- Tests: `tests/server/readerZone.test.ts`, with a case opened at 11:30 pm Central read from a page in Chicago, with
  and without a chosen zone, named periods a day apart in Kiritimati and Honolulu, the input PDF drawn after its wait,
  and `/api/me` never echoing the zone. They fail with the header ignored, and with the export lane dropping it.

## Not done

- The weekly email of a person who chose no zone is still sent by the instance's clock: the server keeps no record of
  where their devices are, by design.
