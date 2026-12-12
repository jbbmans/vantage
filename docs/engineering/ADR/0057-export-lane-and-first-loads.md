# ADR-0057 · One export lane, first loads that hold only what they draw, one PDF kit

**Status:** accepted · **Date:** 2026-12-01 · **Builds on:** [ADR-0056](0056-performance-budgets.md) (performance
budgets), [ADR-0035](0035-fresh-authority-across-waits.md) (fresh authority across waits),
[ADR-0020](0020-reports-printable-output.md) (reports and the export line), [ADR-0014](0014-mcen-operations.md)
(backups and data exports), [ADR-0039](0039-window-ranges-and-export-dates.md) (the unit export's days) · **Closes:**
readiness gate defect `unit-export-unbounded`

## Context

Read on `0d3bd6f`.

- **Downloads.** Fifteen GET routes write a file (`DATA_TRANSFERS` in `shared/dataTransfer.ts`). Only the database
  backup streamed. Every other route built its whole file in memory and sent it in one piece, and wrote its own
  Content-Disposition. Only the report center's file waited in a line (`inExportLine`: one drawn at a time, eight waiting,
  then 429 `exports_busy`) and was decided again at its turn and once drawn (ADR-0035 §3).
- **The unit export** (`GET /api/org/units/:unitId/export`) read seven tables whole and answered with one `res.json`,
  outside the line and with no decision after its reads. At 50,000 shared activities it was 34.08 MB and held the event
  loop 358 to 433 ms (100,000: 68 MB, 860 ms). The client parsed it and indented it again to save it.
- **The audit exports** read up to 50,000 entries at once (ADR-0032 listed "not streamed" as not done). **The service
  archive** read every table and became one `JSON.stringify` of the whole service.
- **First loads** (gzipped script): the app 285.6 KB, the Unit Manager console 308.4 KB, the Vantage Administrator
  console 336.5 KB, the public page 104.8 KB. The app loaded the writer through `shared/evaluation.ts` (for the tracks
  and a day count), the command palette, the tutorial panel and date-fns `parse`; both consoles loaded every section,
  and through the guidance pages the whole case diagnoser, to draw a home page.
- **PDFs.** Four builders (`server/services/pdf.ts`, `server/services/analyticsPdf.ts`, `server/lib/pdfReport.ts`,
  `server/lib/pdfCounseling.ts`) each set up the document, collected its bytes, kept a palette and drew page furniture
  in their own copy.
- **Dead code.** 21 exported values, a dozen re-exports and 13 types nothing used; about twenty helpers written more
  than once with the same behaviour.

## Decision

### 1. One export lane

`server/services/exportLane.ts` is the one way a data export or the service archive leaves. A route decides on the
request whether its reader may ask (as before, so a refusal comes at once), then hands `sendExport` a job: the kind of
authority it needs, and the drawing done at its turn.

- **The line.** `inExportLine` moves here unchanged in behaviour: one file drawn at a time in a process, eight waiting,
  then 429 `exports_busy`, thrown at once so nothing is queued for it. It now also holds at most two of one person's
  files (`EXPORTS_PER_PERSON`); one more is refused the same way. The wording names no report, since every export uses
  it.
- **At its turn** the lane asks for the reader's authority as it stands: `freshAuthority` for a session,
  `freshConfirmedAuthority` for a route behind a step-up (the personal export), `freshPlatformAuthority` for the
  Vantage Administrator console, and the new `freshOrgAuthority` for the Unit Manager console (live, still confirmed,
  still holding the Unit Instance permission its route named). The job then decides its route's own rule again on that
  authority: the record or counseling is still the reader's to open, the Marine still theirs to report on (and to export,
  for a spreadsheet), the draft still readable, the unit still theirs to export.
- **Drawing** goes into a spool (`server/lib/spool.ts`): memory up to 8 MB, then a file in a `vantage-export-*`
  directory only the service can open (0700, the file 0600). Long reads give way between pages.
- **Once drawn** the lane asks again for that authority, for every export, and the job checks that the reader still
  holds everything the file holds. A reader who left is skipped at their turn, or their file dropped. Either refusal
  sends no file and audits nothing.
- **Leaving.** The file's audit entry is written once, just before it leaves, and before any of its headers is set,
  so an entry that cannot be written answers as a plain error and no file leaves; then anything else it does (the
  archive tells the other Lead Vantage Administrators). A report about another Marine enters each unit's access log
  (`build_report`) here too, so a file that waited, was refused or was left behind is no read. It is sent with
  `Content-Length` and one Content-Disposition rule (the plain form for the names Vantage makes, the RFC 8187 form
  otherwise), from memory or streamed from disk with backpressure.
- **Spools left behind.** The spool is removed once sent, refused or dropped. Its directory is named for the process and
  the run of the service that drew it, so a spool a stopped run left (a crash, or a stop that did not wait for a
  download) is removed when the server starts and by the hourly Export file sweep; any other spool older than an hour
  goes too, unless this process is drawing or sending it. A crash does not leave someone's records in the temporary
  directory for longer than that. The sweep removes only what a spool is, a directory of the service's account that no
  other account may open: a link, a file or another account's directory with the name is left alone, so another account
  on the host cannot steer the removal at the service's own files.

Every route keeps its file name, type, body, audit action and detail. The database backup keeps its own streamed and
checked path ([ADR-0041](0041-verified-backups-and-safer-upgrades.md)): it is drawn from a page copy, checked on its own thread and must not hold the line for minutes.

### 2. The unit export, bounded

The unit export is drawn in the lane. For each table it takes the ids of the records it holds once, in the file's order
(newest first), then reads them 500 at a time with the export's rule applied again, a turn of the event loop between
reads. A record deleted or made private after its id was taken is left out; one added after is in the next export. The
file is the same JSON value it always was, with the same keys in the same order, written straight into the spool.
At 50,000 shared entries it holds the loop about 65 ms instead of about 400 (`unit-export` in `npm run perf`, budget
150 ms). The client downloads it as the server's file: compact JSON rather than indented again, named by the server, and
for every date by the server's day (UTC) rather than the browser's. ADR-0039 §9 is unchanged: with neither day it holds
every shared record.

The audit exports are counted again at their turn and read a thousand entries at a time, back from the newest entry
there was when the turn came, so an entry written while the file is drawn (its own audit entry among them) is in the
next file. The service archive is still read as one snapshot, since it is imported back and a read across turns would
not be one; it is then written table by table with turns between, its format mark first, instead of as one string.
`exportInstance()` returns the same value for its callers.

### 3. First loads hold only what they draw

- Each console draws its home and the maintenance banner with the page; every other section loads its code when it is
  opened, under the placeholder `ConsoleFrame` already shows. A load that fails is tried once more; if it fails again
  the page says so (that it could not load offline, when the browser was offline as it first failed), and every other
  page still opens.

  (Amended 2026-12-11: the second try names the code by its address with a mark after it, `…/sections-1a2b.js?again=1`.
  A browser may remember an import that failed for as long as the page is open and refuse the same address without
  asking the network again: Chrome 151, which the browser tests run on in CI, does, and Chrome 158 does not. Importing
  the same address twice therefore did nothing there, and the same held for the bullet preview's later tries. The
  address is the one the browser's error names, taken only on this origin; where the error names none, the second try
  is the same import again. A module that other code imports too is built into a file that exports it under a short
  name, so the loader says which export it needs and the module that has it is the one used (`loadTwice` in
  `src/lib/later.ts`). A page that statically imports code whose own load failed still needs a reload. The fix is about
  250 bytes in each first load; the Unit Manager console's budget moved from 203.5 KB to 204.0 KB for it.)
- The guidance pages read the diagnoser's sections, issue types and authorities from `shared/diagnosisTerms.ts`, so the
  diagnoser loads only where a case is diagnosed.
- The tracks, their areas and the day count move to `shared/evaluationTracks.ts`, so no first load pulls in the writer.
- In the app, the command palette and the tutorial panel load right after the page has drawn and are kept, so they open
  at once and are in the offline cache; a load that fails says so and closes.
- Log activity still draws with the page, so it opens offline; its bullet preview (the writer) loads after it, is
  tried again each time Log activity opens and when the browser is back online, and while it is missing the dialog
  says so. Its day reading no longer needs
  date-fns `parse`. A test compares every day of every month in two years with the old
  reading.

| Page | Before | Now | Budget |
|---|---|---|---|
| App | 285.6 KB | 252.6 KB | 253.0 KB |
| Unit Manager console | 308.4 KB | 202.7 KB | 203.5 KB |
| Vantage Administrator console | 336.5 KB | 207.1 KB | 208.0 KB |
| Public page | 104.8 KB | 104.8 KB | 105.0 KB |

`tests/server/startupBundle.test.ts` holds each page to what it may load: the app without the writer, the palette, the
tutorial panel or the diagnoser; each console's home without its other pages or the diagnoser.

### 4. One PDF kit

`server/lib/pdfDocument.ts` holds what the four builders each wrote for themselves: the palette, the document and its
properties, collecting its bytes, the room and page-bottom checks, the rule, column widths, the pass over every page with
its number, the handling line, the mark and text fitting. `pdfText` moves beside `pdfDraws` in `winAnsi.ts`, with no
PDFKit import. Each builder keeps only its content and what is its own (margins, layout, the worksheet's black and grey).

Proof first: twelve frozen inputs draw the four PDFs, each read as text (every object, each stream inflated, the clock's
two values fixed) and held to a sha256 in `tests/fixtures/pdf/digests.json`, stored on the old builders. All twelve draw
to the same digests after.

### 5. Dead code and duplicate helpers

The unused values, re-exports and types are removed, with what only they used. Each helper written several times now
has one home, already on the first-load path where the client uses it (`shared/metrics.ts`, `shared/dateRange.ts`,
`shared/schemas.ts`, `server/lib/json.ts` and others), checked to give the same output for every input its callers pass;
no message text changes. Pairs that only look alike, or could be shared only through a new import cycle, are left.

## Consequences

- A new bulk download goes through `sendExport`; `tests/server/exportLane.test.ts` reads `DATA_TRANSFERS` and fails for
  a GET route the lane does not cover.
- Every export now waits behind the one being drawn, so under load more readers see "try again"; a person's third file
  is refused while two wait.
- A file's first byte leaves once it is drawn and decided, so a very large service archive is drawn whole before any of
  it leaves.
- The browser still holds a downloaded file in memory (`downloadFile` reads it whole) so a refusal can still show its
  message.
- The service archive's read still holds the loop for as long as one snapshot of the service takes.
- `unit-export-unbounded` is closed, and ADR-0032's "a 50,000-row audit export is built in memory, not streamed" is
  answered.
