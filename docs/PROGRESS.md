# Progress

_Updated 2026-12-05_

## What changed (2026-12-05: comments pruned)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `ed7e0f9`. No migration and no code change: only comments. The output of `tsc --removeComments` for the
server, client, browser test and film projects, and the production build, are byte for byte the same as on `main`.

- **Comments that repeated a name or narrated the next line are gone:** 1,080 of 10,208 comments (1,205 of 16,937
  comment lines) in 394 files, most of them step narration in the tests, docs that echo a field or function name,
  section labels in short files, repeats and notes on how the code got here.
- **Kept:** every comment that gives a reason, a rule the line does not show (authorization, the Unit Instance
  boundary, audit, retention), a promise about data already stored, the meaning of a value, an example that makes a
  word list or pattern readable, and every ADR, order, table and standard citation. Lint and type directives and
  licence notes are untouched.
- **`server/db/schema.sql` is untouched:** its comments are part of the schema text every new database stores.

## What changed (2026-12-05: structure, part 2)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `16332cf` ([ADR-0059](engineering/ADR/0059-client-component-size-limit.md)). No migration and no server
change. Nothing a person sees or does changes: 298 pages and opened dialogs render the same HTML as on `main`.

- **A size limit for client code.** No function in `src/` over 150 code lines and no component file over 400, counted
  without blank lines and comments, held by ESLint (`max-lines-per-function`, `max-lines`) in `npm run lint`. On
  `16332cf` 30 functions and 16 files were over it.
- **The large components split into parts**, each beside its entry file in a folder named for it (`shell/`,
  `workItem/`, `workbench/`, `login/`, `console/config/` and the others), the entry keeping its path and its exports.
  Logic moved into hooks called from the same component, in the same order; markup into child components with no state
  of their own. The shell, the work queue, the work item page, the sign-in screen, Report Studio, the error report
  filing dialog, the record pages, the record dialogs and the console sections are each now under the limit.
- **First load** about 1 KB larger gzipped (251.6 of 253.0 KB): prop names and hook results are not shortened by the
  minifier.

## What changed (2026-12-03: structure, part 1)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `35c073b` ([ADR-0058](engineering/ADR/0058-typed-api-split-modules-paged-lists.md)). No migration. The
schema fingerprint and every route's answer are unchanged, but for three things. The record lists and the
correspondence list come a page at a time. A task names its project. A correspondence list asked for a work item the
reader cannot open is refused. What a reader may notice: "Showing N of M" with Show more under Activities, Career's
lists, Goals, Tasks, Projects and Correspondence; a list past 1,000 says "more than 1,000" and a menu badge "1000+";
Today says when the reader holds more open tasks or goals than it lists; sorting Activities by Strongest past 20,000
entries asks the reader to narrow the list.

- **One typed contract.** `src/lib/api.ts` is one module per server router. Every response body has one type in
  `shared/`, which the route checks (`satisfies`, so the emitted JavaScript is unchanged) and the page reads: all 418
  success bodies are checked. A call without a type answers `unknown`. Typing found pages reading fields no route
  sends (an attachment's name, the mailbox plan's link, the MARADMIN sync's answers, a staff account action's temporary
  password), each now read as sent.
- **The `any` budget** also counts API calls and hooks whose answer holds `any`: 260 of 404 calls did, none do now.
  Explicit `any`: client 165 to 52, server 4 to 1, shared 3 to 2.
- **Split by concern.** `server/services/reportCenter.ts` (1,797 lines) is 14 modules under `reportCenter/` with a
  31-line entry file and the same 35 names, which ends its import cycle with `statistics.ts`. `server/db/index.ts`
  (1,735 lines) is the base schema, the Unit Instance triggers, the audit and history triggers, the backfills, the 48
  migrations, the runner, opening and private copies, with a 22-line entry file and the same 41 names. Code moved
  verbatim; migrations byte for byte.
- **Record lists a page at a time** (`GET /api/record/lists/:table`, `server/services/recordLists.ts`): what may be
  read decided in SQL before the cut, 50 rows a page, a keyset cursor, the filters, search and sorts on the server,
  totals and summaries over the whole filtered list, and only the rows on a page audited. An Activities load of a large
  unit was about 15 MB and audited every row it carried. The readiness gate's `record-lists-silent-cut-own-entries` is
  closed.
- **Correspondence a page at a time**: a total, the follow-up due count by the Unit Instance's day and a Mine filter
  from the server; the shell's mail badge and the work item's link picker read them. `correspondence-threads-cut-300`
  is closed.
- **Tests:** `tests/server/recordLists.test.ts` (every list and order paged once, outsiders, filters, search with
  accents, summaries, the bin, bounds, statements per page, page-only audit, the import screen, Readiness, a task's
  project name, the defect probe), `tests/server/correspondencePaging.test.ts` (paging, counts, the Mine filter, the
  work item refusal, the defect probe), and browser coverage of "Showing N of M", Show more and the server filters in
  specs 02, 14, 15, 39 and 48; specs 49 and 53 wait for the paged Career lists before saying a record is not there.

## What changed (2026-12-01: speed, part 2)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `af84e48` ([ADR-0057](engineering/ADR/0057-export-lane-and-first-loads.md)). No migration. Every file and
PDF holds what it did. What a reader may notice: the unit export downloads as the server's compact JSON (no longer
indented again in the browser, and named by the server's day for every date), a busy export line says "Vantage is
preparing other files", a person's third file is refused while two of theirs wait, and every download now waits its
turn and can be refused at it, as the report center's always could.

- **One export lane** (`server/services/exportLane.ts`, `server/lib/spool.ts`): every bulk download but the database
  backup waits its turn in one line, is decided again at its turn and once drawn on the session, confirmation and
  permissions as they are then (`freshConfirmedAuthority`, `freshOrgAuthority` beside the existing two), is audited
  once just before it leaves, and is sent with its length from a spool that moves to a private file past 8 MB. A reader
  who left is skipped or their file dropped. A report about another Marine enters the units' access logs only when its
  file leaves. Spools a stopped run left are swept at start and by the hourly Export file sweep.
- **The unit export bounded** (`server/services/unitExport.ts`): each table's ids taken once, then 500 records at a
  time, into the same JSON. At 50,000 shared entries it holds the server about 65 ms instead of about 400 ms; the
  readiness gate's `unit-export-unbounded` is closed. The audit exports page back from the newest entry at their turn;
  the service archive is written table by table.
- **First loads** (gzipped): the app 286 KB to 253 KB, the Unit Manager console 308 KB to 203 KB, the Vantage
  Administrator console 337 KB to 207 KB. Console sections, the command palette, the tutorial panel, the writer and the
  case diagnoser load when needed; Log activity still opens offline. A console page whose code will not load is tried
  once more, says so (offline, when it is), and leaves the other pages working; the bullet preview is tried again each
  time Log activity opens. Budgets lowered to the new sizes.
- **One PDF kit** (`server/lib/pdfDocument.ts`): the four PDF builders share their setup, palette, bytes, page furniture,
  handling line, mark and text fitting. Twelve PDFs are held to digests taken on the old builders, and draw the same.
- **Dead code** gone (21 exported values, 13 types and the re-exports nobody used) and about twenty helpers kept once.
- **Tests:** `tests/server/exportLane.test.ts` (every download in the line, refusals after a wait and while drawn, the
  per-person bound, reads logged only when a report's file leaves, an audit entry that cannot be written, the unit
  export's batches and a record made private mid-export, the spool on disk and the sweep, the archive's value and
  import), `tests/browser/71-loaded-later.spec.ts` (a page's code that will not load),
  `tests/server/pdfParity.test.ts`, `tests/server/pdfDocument.test.ts`, `tests/server/helpers.test.ts`, the
  `unit-export` scenario in `npm run perf`, and new startup-graph checks in `tests/server/startupBundle.test.ts`.

## What changed (2026-11-30: speed, part 1)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `c9bedc6` ([ADR-0056](engineering/ADR/0056-performance-budgets.md)). No migration. Nothing on screen
changes. Every figure and list is what it was, and so is every order but two that used to follow the query plan:
people who share a rank and last name on a handoff list now go by first name, and a person's goal over entries counted
on one day takes them by the last day each covers, as one unit's entries go (the one that runs latest is the latest).

- **Budgets** (`tests/server/perfHarness.ts`, `scripts/perf.ts`, `scripts/perf-budget.json`, `npm run perf`): six
  scenarios timed through their real routes, with the statements they run and the longest the event loop was held, and
  a gzipped first-load budget for each page. Every scenario fails on `c9bedc6` and passes now; the import's statement
  budget scales with its rows, 32 a row.
- **Handoff candidates** (`server/services/cases.ts`, `bulkWork.ts`): one roster read a unit and every scope built at
  once. One case in a unit of 300 went from 2,120 statements to 20; a bulk selection of 100 from 2,418 to 20.
- **Goal progress** (`server/services/goals.ts`, `server/services/metrics.ts`): each source of entries read once for
  all the goals that use it, in an order the statement names. Sixty goals went from 471 statements and 347 ms to 24
  statements and about 80 ms.
- **Password hashing off the event loop** (`server/lib/crypto.ts`): every hash runs on the thread pool, two at a time
  for an import. Each route that now waits decides again after the hash: setup, registration, an invitation, a reset,
  the rehash at sign-in and step-up, a temporary password from support and the account import (`import_changed`
  when the Unit Instance's accounts changed meanwhile). An invitation answer that cannot succeed (an address or
  username in use, an unknown rank) is refused before the hash, and a reset or invitation link costs at most one hash
  at a time however often it is sent. A password change
  holds the server 2 ms instead of 85 ms.
- **Unit figures in one pass** (`shared/metricEngine.ts`, `metricsReport`): the readiness gate's
  `unit-metrics-stall` is closed; All time over 50,000 entries went from 1.8 s of held server to about 0.3 s. The
  largest and smallest of a long series no longer throw past a hundred thousand values.
- **Tests:** `tests/server/perfBudgets.test.ts`, `tests/server/speedParity.test.ts` (the replaced code kept as the
  reference: measures, totals, series, progress, the unit report, goals and handoff lists on random entries; named
  orders checked with SQLite reversing every order left to the plan; and the routes that wait on a hash, sent several
  times at once or changed while they wait, at the production cost where the timing is the point).

## What changed (2026-11-30: a new home page, Today and the public page)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `3892579` ([ADR-0055](engineering/ADR/0055-today-and-public-page.md)). No migration.

- **Needs you** (`shared/today.ts`, `src/pages/Dashboard.tsx`): Today's one list of what needs the person, in the order
  to take it: overdue, questions and reviews (with duty returned to them and requests nobody can answer any more), due
  within 14 days, held work and tasks, then drafts and readiness gaps. What waits on someone else (including the
  person's own tasks marked waiting) stays apart. The list
  waits for every read it uses and says when one failed. A leader's section figures come first; Needs a decision and
  Who holds what follow the list. Today no longer repeats Log activity; Quick capture is gone.
- **The public page** (`src/pages/PublicSite.tsx`, `PublicSite.css`, `src/config/site.ts`): an information page in dress
  blues following the device's light or dark setting: what Vantage is, who uses it, how to get access through one's
  command, the films with their words, the trust pages and questions. No sign-up, pricing, trial or approval wording.
  `OFFICIAL.statement` and `OFFICIAL.contact` stay empty until their words are supplied. The live parser demo is gone.
  Where there is no public page (MCEN), the trust pages hide their links into it (`unpublished`, `data-public-site`).
- **Accessibility page:** the films have no caption track yet; it now says so.
- **Tests:** `tests/server/today.test.ts`, `tests/server/landingPage.test.ts`, `tests/browser/70-home-pages.spec.ts`
  (the order, eight rows and Show all, axe at 320, 390, 768 and 1280 px, light and dark, for the public page, the trust
  pages and Today); specs 06, 20, 22 and 54, `publicSeo` and `deployment` follow.

## What changed (2026-11-30: owner and admin dashboard, part 3, jobs, graphs and the Database page)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `88b6c12` ([ADR-0054](engineering/ADR/0054-jobs-trends-database-page.md)). Migration
`048_jobs_and_daily_counts`.

- **Saved job runs** (`server/services/operations.ts`, `job_runs`): every run of every scheduled job, on its schedule
  or by hand, with its result in a sentence, how long it took and why it failed; the newest 50 a job, and failures and
  runs by hand from 30 days. `GET /api/platform/jobs` and `/jobs/:name/runs` (`platform.view`).
- **Run now** (`POST /api/platform/jobs/:name/run`, `platform.maintenance`, audited `job_run`): once, as the schedule
  would, answered within ten seconds or as still running; refused for a job not run here (404), one only on its schedule,
  one running and one its rule refuses (409). Jobs that remove something kept, the digest and the demo purge run only on
  their schedules. Upkeep by hand runs whether due or not, never during maintenance.
- **Daily counts and trends** (`server/services/dailyCounts.ts`, `instance_daily_counts`, `service_daily_counts`,
  `idx_audit_at`): an hourly job counts today and yesterday per Unit Instance and for the service, from the trail and as
  the tiles count, filling the last 30 days on its first run and keeping two years. `GET /api/platform/trends`,
  `/api/platform/orgs/:orgId/trends` (`platform.view`) and `/api/orgs/:orgId/trends` (`org.view`), 30 or 90 days, today
  counted live. A Trends tile on both homes (`src/components/HomeTrends.tsx`).
- **Activity feeds** (`activityFeed`, `server/services/auditQuery.ts`): `GET /api/platform/activity` (`platform.audit`)
  and `/api/orgs/:orgId/activity` (`org.audit`), a trail's twelve newest entries with no EDIPI, address or id. A Recent
  activity tile on both homes, for those who hold the permission.
- **Jobs and Database pages** (`src/admin/jobs.tsx`, `src/admin/database.tsx`, `GET /api/platform/database`): the
  Database page gathers size and its graph, checks, backups and drills, upkeep, the tasks, schema and migrations and the
  upgrades, from Operations, Unit Instance operations and Maintenance, each of which links there. No restore, import,
  download or SQL.
- **Tests:** `tests/server/consoleJobs.test.ts`, the 048 migration test, `tests/browser/69-console-jobs-database.spec.ts`;
  specs 32, 37 and 55 follow the panels that moved.

## What changed (2026-11-29: owner and admin dashboard, part 2, settings, limits and announcements)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `4e14a97` ([ADR-0053](engineering/ADR/0053-console-settings-limits-announcements.md)). Migration
`047_console_settings`.

- **History** (`server/services/settingHistory.ts`, `setting_changes`): each change to a platform or Unit Instance
  setting, limit, announcement or scheduled window keeps the value before and after whole, who, when and the approver,
  beside its audit entry; a trigger refuses an update. `GET /api/platform/settings/history` and `/latest`
  (`platform.view`), `GET /api/orgs/:orgId/settings/history` and `/latest` (`org.view`). Settings, Feature flags,
  Metrics, AI, Limits, Maintenance and the Unit Manager's Settings and Work and reports show "last changed" and
  history; names are edited in place (`InlineSetting`).
- **Limits** (`server/services/limits.ts`, `shared/limits.ts`): 17 operational limits, each held between a floor and its
  deployment variable, read live by every consumer (`limitOf`), rate limits included. Eight session and sign-in
  controls change only with a second Vantage Administrator's approval of the exact value (`limit_approvals`), carried
  out once by the one who asked within 24 hours; lowering a session limit shortens open sessions. Waiting on you counts
  requests for those who may answer. `PUT /api/platform/runtime` refuses `limits` and `announcement`.
- **Announcements** (`server/services/announcements.ts`): the service's (`platform.settings`) in the app, both
  consoles and the sign-in page; a Unit Instance's (`org.settings`) to its members and console roles only. A start, an
  end or none, edits and withdrawals with history. `GET /api/me/announcements` and `/api/auth/setup` send what shows now
  and the next change; the banner (`src/components/AnnouncementBanner.tsx`) hides each at its end and reads at each
  start by the server's clock, as a background read, open during maintenance. The old single announcement is carried
  over by the migration.
- **Maintenance planned ahead** (`server/services/maintenanceSchedule.ts`): scheduled with a reason and a message,
  told to everyone in advance without the reason, closes the service at its start and opens it at its planned end
  ("Reopen on time", 2026-11-29), each in the trail as the service; its end can be moved while it runs. Maintenance
  started by hand still ends by hand.
- **Tests:** `tests/server/consoleSettings.test.ts`, the 047 migration test, `tests/browser/68-console-settings.spec.ts`.

## What changed (2026-11-28: owner and admin dashboard, part 1, console homes)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `7357abd` ([ADR-0052](engineering/ADR/0052-console-homes.md)). No migration (preferences only).

- **The reads** (`server/services/consoleHome.ts`): each Unit Instance as a tile, grouped once for all of them: members,
  active now (a session past neither end), signed in this week, locked; Lead Unit Managers; storage by recorded sizes
  (evidence, uploaded sheets, team message files); when the last feed load ran (not its label), the last disposition run that acted, the
  backup that holds it; the warn and fail checks of its operations. "Waiting on you" from the reader's own permissions,
  each item with the section that answers it. On a Unit Instance's home, never the reader's own Vantage access request
  or a lapsed one (the Counts tile's "waiting on your answer" follows it); on the Vantage Administrator home, upgrades
  to review only among those Instance operations lists (`listedUpgrades`) and support requests never one the reader
  raised. Counts and dates only.
- **The routes**: `GET /api/platform/home` (`platform.view`: the overview, the tiles, the scheduled jobs without their
  last errors, and what waits on the reader) and `GET /api/orgs/:orgId/home` (`org.view`: the overview, the tile and
  what waits on the reader there). The overview of each is now one function its `/overview` route also calls. Both
  behind the routers' step-up and read limit; nothing audited, no record read.
- **Background reads**: `useLiveHome` (`src/components/ConsoleHome.tsx`) reads as the person first, then every 30
  seconds while the tab is visible as a background read that never opens the step-up prompt; one refused for step-up
  pauses the home with **Resume**, which asks. Opening a home is always the person's read, cached figures or not, and
  each Unit Instance's home is its own.
- **The layout**: `adminHome` and `consoleHome` preference keys (`shared/consoleHome.ts`), each `{ order, hidden,
  pinned }`, bounded and pattern-checked; **Arrange** moves, pins (up to 24) and hides tiles, saved to the account at
  once, one save at a time on a line that outlasts leaving the home, focus kept, each change said aloud once saved
  (several made during one save too, and one that settles while no home is open by the next home to open), and one the
  account refuses undone and shown with what was kept and what was undone; Standard layout clears it. `PUT /api/me/prefs` merges with what the account holds as it writes, so
  two tabs saving at once both hold. A Unit Instance pins on its own on the Vantage Administrator
  home. `dashboardLayout` stays Today's.
- **The homes**: `src/admin/home.tsx` and `src/console/home.tsx` render the Overview sections. The panels the Overview
  had stay as they were; the Unit Manager's counts now open their sections. The Instance operations page opens one Unit
  Instance from `?open=`.
- **Tests:** `tests/server/consoleHome.test.ts`, `tests/browser/67-console-homes.spec.ts`.

## What changed (2026-11-27: statistics, part 2, one Statistics tab per Marine)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `d2ef1ba` ([ADR-0051](engineering/ADR/0051-marine-statistics.md)). No migration.

- **One read** (`server/services/statistics.ts`, `GET /api/statistics`): a Marine's entries and outcomes, coverage by
  area, months, duty, training and awards, counseling, and what they added in Vantage, over a range under the one range
  rule. Entries, training and counseling are `buildAnalysisReport` with the Analysis page's arguments; duty is counted
  as the Duty report counts it. About oneself every record, private included; about another Marine what they shared
  with one Unit Instance's units, through `subjectUnits` (403 `forbidden`, 403 `cross_instance`). `view_statistics` in
  each unit read. The last sign-in only to a leader who manages the Marine. Own history only: no ranking or score.
- **The export**: a Report library type `statistics` built from the same read, its month by month table the CSV, with
  the library's file checks and per-unit entries.
- **The Privacy Act statement**: `VANTAGE_PRIVACY_ACT_STATEMENT` (`server/config.ts`), shown on the tab and the own view
  and carried by the report (screen, print, PDF, workbook About sheet, JSON) when set; nothing when unset (I-39).
- **The pages**: `src/components/MarineStatistics.tsx`; a Statistics tab on the member page, read only while open; and
  Reports & Analytics → Statistics (`/reports/statistics`). The kit's `visualOf` (`shared/unitAnalytics.ts`) now builds
  a visual on the server and the client alike; the file labels moved to `shared/reportCatalog.ts`.
- **From the review:** the tab reads again when a record it counts is saved, as the Analysis does; an old `quarter`
  link is read as the page's own period, so its export runs; an empty fact says what was read ("None in the range",
  "None shared with these units"); a range longer than the 121 months drawn says where they start; the statement
  refuses a C1 control, markup or a character the PDF cannot print, naming what and where, and takes an e-mail address
  or a web link in angle brackets.
- **Tests:** `tests/server/marineStatistics.test.ts`, `tests/browser/66-marine-statistics.spec.ts`; the navigation and
  width specs list the new page.

## What changed (2026-11-26: statistics, part 1, the reachable pieces)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `cf82fa9` ([ADR-0050](engineering/ADR/0050-reachable-statistics.md)). No migration.

- **A Marine's Analysis from their page** (`src/pages/MemberDetail.tsx`): Analysis, one per Unit Instance where the
  reader opens them, and Access log with `VIEW_AUDIT`. One subject rule (`subjectUnits`, `server/authz/scope.ts`)
  reads, about another Marine, what they shared with every unit of one Unit Instance where the reader opens them, in
  the six `/api/reports*` routes, `/api/metrics` and its contributors, and the Report library, so the grid and the
  Analysis count what the page lists for that instance, over the period they read. The CSV and the library's data files need `EXPORT_DATA` in every
  unit read; a PDF is sent only while the reader still opens the Marine in each. `build_report`, the library's entries
  and the page's `view_member` are written in each unit read; a drill into their figures writes `list_records`. Answers carry
  `units`; another Marine's average entry strength is left out. The Reports page takes `?view=`, names the Marine from
  the report and says which units it was drawn from. The grid is headed for the last 12 months it reads.
- **Your activity** (`GET /api/me/activity`, Settings → Your activity): what the person did and what happened on their
  account that nobody did, newest first, filtered by category, action and UTC days, through the actor and subject
  indexes. No address, no unit or Unit Instance field and no id of anyone; EDIPIs masked (an entry's words may still
  name a unit, as the personal export's do). `GET /api/me/audit` masks EDIPIs now too.
- **One person's trail** (`person` in `server/services/auditQuery.ts`): the Unit Instance and platform trails, their
  exports and a unit's access log, read as two indexed branches inside the trail. The same empty page for an id the
  trail holds nothing for; the chain count and action list stay the trail's, and a page filtered by person alone still
  lists the trail's actions; exports name it by id. A name in a trail
  or the Team access log narrows it ("Show only"), a chip clears it, and the console's People and the admin's Accounts
  link to it.
- **Tests:** `tests/server/memberAnalysis.test.ts`, `ownActivity.test.ts`, `auditPerson.test.ts`, `auditScale.test.ts`
  (the person plans, AUD-2), `tests/browser/63-member-analysis.spec.ts`, `64-own-activity.spec.ts`,
  `65-audit-person.spec.ts`.

## What changed (2026-11-26: better email, part 2, team messages and their files)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `4594c2b` ([ADR-0049](engineering/ADR/0049-team-messages-and-real-attachments.md)). Migration
`046_team_messages`.

- **Kept in Vantage** (`server/services/teamMail.ts`, `server/services/teamMessages.ts`): every team message, the
  Marines it went to and how each was reached, and its files, as sent; the database refuses an update to a message or
  a file. The page `/team/messages/:id` (`src/pages/TeamMessage.tsx`, `server/routes/teamMessages.ts`, application
  host only) opens for the sender and the Marines it went to while members of the Unit Instance; everyone else gets
  the same 404. The notice and the email's "Read it in Vantage" open it; the sender sees how the Marines were reached.
- **Files as real email attachments**: up to five, within `VANTAGE_ATTACHMENT_MAX_BYTES` together, in the send itself,
  checked as a record's file is. They go only when each is scanned clean now, every recipient is inside the allowed
  domains, the SMTP relay is proven TLS by opening a connection first, and the sender confirms they cannot be
  withdrawn. Any of those missing refuses the send with a reason and a `team_message_refused` entry that names no file;
  nothing is kept, notified or emailed, and the hourly count is not used. The email carries the files as MIME parts,
  lists them with type and size in both parts, and says they were scanned.
- **The trail**: `team_message_file` per file (name, size, type, SHA-256, verdict) and `team_message_recipient` per
  Marine (domain only), written with the message before the first email, then `team_message` with the counts. A file's
  name in the trail departs from ADR-0025 §5, because a file sent by email cannot be called back.
- **Kept 180 days**, then removed by `team_messages_expire` every six hours unless a legal hold keeps it (the Unit
  Instance, every instance, the `team_messages` record type, the sender or any Marine on it); `team_messages` is a
  type a hold can name. In the instance archive and the privacy inventory.
- **The dialog** (`src/pages/Team.tsx`): files with their limits, the confirmation before Send, a refusal shown in
  place with what was written kept, and the toast's Open. I-38 asks MCEN the relay's largest message.
- **Tests:** `tests/server/teamMessages.test.ts` (a real STARTTLS relay with a test CA among them),
  `tests/server/migrations.test.ts` (046), `tests/browser/62-team-messages.spec.ts`; `directMail.test.ts`,
  `emailDomains.test.ts`, `mailSamples.ts` and the database fixtures updated.

## What changed (2026-11-24: better email, part 1, the look)

**In review.** HawkScan runs from the pushed branch; the findings are read in the PR. CI results not acted on.

Round 2, from `25e7b51` ([ADR-0048](engineering/ADR/0048-email-look-and-allowed-domains.md)). No migration.

- **One look** (`server/services/mailLayout.ts`): dress blues for all seven messages, HTML and plain text. A navy
  masthead with the wordmark as text and the gold and scarlet piping, a white card on warm paper, a cobalt button, the
  book serif title. Nothing is fetched: the mark is gone from mail. Every coloured element has a class the dark rules
  map, for `prefers-color-scheme` and for Outlook.com, so the digest's red and amber figures stay red and amber (they
  turned white before) and the footer links read in dark. Accessible structure, every colour pair at 4.5:1 or better,
  light and dark. Team messages and the digest print the deployment's handling marking top and foot.
- **The seven in one module** (`server/services/mailMessages.ts`): the four messages written inside routes moved out,
  words unchanged, so tests render all seven.
- **Who mail may go to** (`VANTAGE_EMAIL_ALLOWED_DOMAINS`, `server/lib/recipientDomains.ts`): exact domains and
  `*.` subdomain trees; required on MCEN with the relay. The mailer refuses anything else before a provider sees it,
  at send and at retry, and a list, display name or a domain not exactly as written always. A refusal is logged
  (`refused`) and audited (`email_refused`, enterprise) with the domain only. The reset, email change and sign-in
  details make no link they cannot deliver. The email-change field, the invitation, sign-in details, the team
  message's counts and the Email tab say so. I-37 asks MCEN which domains.
- **Tests:** `tests/server/mailLook.test.ts`, `tests/server/emailDomains.test.ts`, `tests/server/mailSamples.ts`,
  `tests/browser/61-email-look.spec.ts`; `signInMail.test.ts`, `directMail.test.ts`, `deployment.test.ts` and
  `readinessGateDefects.test.ts` updated for the look and the MCEN list.

## What changed (2026-11-24: better grading, part 3, FITREP standing)

**In review.** HawkScan runs from every pushed branch (a new workflow) and passes at the high threshold; the findings
are read in the PR. CI results not acted on.

Round 2, from `7be00d3` ([ADR-0047](engineering/ADR/0047-fitrep-standing.md)). Migration `045_fitness_reports`.

- **The method** (`shared/fitrepMethod.ts`): the report average, the relative value (RS High 100, RS Avg 90, floor
  80), the three-report minimum, the reports with no value, and the thirds, as a versioned table, frozen, fingerprinted
  and cited (MCO 1610.7B, The Basic School, MMOA-4, CNA). The ADR lists the five readings the sources leave open;
  three are notes on the method.
- **The standing** (`shared/fitrepStanding.ts`): each report's average, position, cumulative value with its working,
  third, the value at processing as printed and a check against the MBS; the coming report in a profile, counted in
  it, with the average each third needs. Pure, so the page and a leader's view work it alike.
- **The record:** `fitness_reports`, the Marine's own, private unless shared; owner routes; a leader who may open
  the Marine's readiness reads shared ones only, audited as `view_fitness_reports`. Personal export, instance move,
  privacy inventory, record kinds, privacy page, Help and What's new. A fixture frozen from `7be00d3` for schema 44;
  ledger entry 45.
- **Evidence strength** replaces attribute coverage: each attribute Strong, Some, Thin or None by the writer's
  strength points, for the coming report's period, with its strongest entry. The coaching reads it.
- **Pages:** Readiness (FITREP) shows the reports, the count by third, the coming report and evidence strength; the
  member page shows the shared reports. The demo's section lead has three reports.
- **Tests:** `tests/server/fitrepStanding.test.ts`, `migrations.test.ts` (045), `databaseFixtures.test.ts`,
  `writer.test.ts`, `shared.test.ts`, and `60-fitrep-standing.spec.ts`. HawkScan: `.github/workflows/hawkscan.yml`,
  `stackhawk.yml`, `scripts/scan-server.ts`, `scripts/openapi.ts`.

## What changed (2026-11-24: better grading, part 2, the JEPES estimate)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2, from `eb0f5ca` ([ADR-0046](engineering/ADR/0046-jepes-estimate.md)). Migration `044_jepes_inputs`.

- **Versioned tables** (`shared/versioned.ts`, `shared/jepesTables.ts`): MCO 1616.1 Appendix B's worksheet and
  Tables 1 to 4, MARADMIN 367/21's Mental Agility (with 046/24) and 695/21's reserve affiliation bonus, each version
  dated, cited to its page or paragraph and frozen; a released version's fingerprint is pinned, so a change is a new
  version. The readings the sources leave open are notes on the versions and in the ADR, for review.
- **A pure estimator** (`shared/jepesEstimate.ts`): the worksheet line by line for the Marine's grade, each line with
  its value, reason and citation, blanks as ranges, no rank as both tables, the reserve affiliation incentive for
  Corporals only, an Unqualified belt as MMA, nothing read from any other Marine.
- **Readiness:** the estimate out of 1,000 with each pillar's lines and arithmetic and the tables it read; the figures
  grouped by pillar with the new ones; a what-if that is never saved; levers ranked by the points the estimator says
  each adds, blank figures first, then the coaching no table scores. "Vantage never computes a JEPES score" is gone;
  "Your score of record is the one on MOL" stays.
- **Leaders:** the same estimate on the Marine's page, read through the audited readiness route; nothing ranks or
  lists Marines by it. The privacy page and the vision say so: the one score is this estimate, never used to compare
  Marines.
- **Data:** thirteen nullable readiness columns with range checks, in the schema, import columns, personal export and
  privacy inventory; a fixture frozen from `eb0f5ca` for schema 43; ledger entry 44.
- **Tests:** `tests/server/jepesEstimate.test.ts` (fingerprints, versions, tables, a Lance Corporal and a Corporal
  worked by hand, the order's Mental Agility before 367/21, rounding and caps, ranges, levers, route and audit),
  `migrations.test.ts` (044), `databaseFixtures.test.ts`, `shared.test.ts`, and `59-jepes-estimate.spec.ts`.

## What changed (2026-11-23: better grading, part 1, one grade for the written input)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2, from `4503096` ([ADR-0045](engineering/ADR/0045-one-grade-for-written-input.md)). No migration.

- **One scale:** the written narrative and an edit of it are graded on the same five parts (areas 25, outcomes 25,
  numbers 20, openings 15, length 15; Strong from 85, Solid 70, Needs work 50). Before, pressing Edit text switched to
  another scale, and the same text went from 95 to 65. `reviewText` is gone.
- **Read from the entries:** each sentence is read as the strength badge reads its entry. In an edit, a sentence left
  as written keeps that reading; one typed or changed is read from its words by the same reader, which agrees with
  the entry reading on all 146 fixed bullets.
- **Reasons:** each part names the field it read and what would raise it, with the points; the panel says how the
  number is made.
- **Edits read as the text puts them:** list markers, headings named another way ("MOS", "MOS & Mission
  Accomplishment"), labels at a line's end, titles and record lines, lines wrapped anywhere and abbreviated dates
  change nothing; an area named inside a sentence is not a label; every other line is read, end mark or not; a
  sentence counts for the heading it sits under; the summary reworded claims no work. Density and Length wait while
  an edit stands, as Format and Spell out do.
- **Readiness and records:** a blank command mark is no longer 0.0, and a mark of spaces is saved blank, not 0; a
  PFT or CFT of spaces has no class and no "PFT 0" advice; a blank project progress or goal current value saves as 0
  instead of failing; PME "None" reads
  None and is told to finish or enroll in the PME for grade; a blank PME asks for the status; the unsourced "a
  quarter of the score" line is gone.
- **Tests:** `tests/server/grade.test.ts` and `gradeExamples.ts` (fixed examples and edits worked out by hand, the
  same grade written and edited on both tracks and forms, the words reader on every fixed bullet), the report and the
  studio carrying one review (`narrativeReport.test.ts`), Readiness (`shared.test.ts`), a blank progress
  (`records.test.ts`), and the ring before and after Edit text (`31-narrative.spec.ts`).

## What changed (2026-11-23: better bullets, part 2, ranking and one generator)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2, from `9770155` ([ADR-0044](engineering/ADR/0044-ranking-and-one-generator.md)). No migration: edited
narratives stay in the browser.

- **Ranking:** a measured outcome outranks any dollar figure, a stated outcome outranks none; tiers decide first in
  the narrative, what is left out and the package. "Measured" no longer reads a date, a fiscal year, a quarter or
  "S-4" as a number; "all cleared", "none returned" and "on time" are measures, and "12 Marines" or "2000 rounds"
  still count.
- **Billets:** "Served as the S-4 chief" and a duty verb with nothing to show ("Supervised the motor pool") are
  flagged, ranked lower and never held, with Appendix E or Section C cited.
- **The same work logged twice** (the same verb, figures, system and organization, a day apart, the same words) is
  held once with the reason, the fuller copy leading; look-alikes a week apart or with other numbers still add up.
- **Compiled:** the same work is always one total, said once: ten OCMT entries are "Cleared 100 OCMTs totaling
  $111,250 in DAI." No "across N actions". The words, system and organization every entry shares stay, only as a
  whole phrase ("for the S-4", never "for 1st" or "the Department"); dollars only some entries carry are said of
  those, and a figure the outcome already states is said once.
- **One generator:** the package, the record bullet, Quick Log, the résumé and the badge read each entry the way the
  narrative does. The package is compiled and ranked, lists held entries with their reason, and says what its cap
  leaves out once after the bullets. What it holds follows the report's track, whatever the bullet style. The
  résumé is the JEPES sentence with acronyms spelled out.
- **The badge:** five points (opens with what you did, a number, an outcome, a measured outcome, an area), "N/5"
  everywhere with one tooltip; the analysis counts 0 to 5. The team dashboard's "Complete entries" means an outcome.
- **One glossary:** the old résumé glossary is gone; LOA is no longer spelled out as a guess.
- **Edited narratives:** a note says when the record changed after the edit (entries changed, added or gone), or that
  it cannot tell for an edit kept from before, with "Keep my text" or "Use the written version"; the other report
  views say so too, since the PDFs use the edit. The edit is kept in the tab, like unsaved Quick Log text, until it
  closes or the Marine signs out; a rolling period keeps it past midnight. Format and Spell out wait while an edit
  stands. An emptied box is no edit: Copy and the PDF use the written version.
- **The package says what it leaves out:** a count of the entries its cap and rollup do not speak for, and held
  entries with their reason, on screen, in the copied text and in both PDFs.
- **Tests:** `tests/server/bulletRanking.test.ts` and `rankingExamples.ts` (ranking pairs, 600 seeded entries,
  measured, billets, repeats, the 100-OCMT case, the four outputs on all 81 fixed examples on both tracks, held
  entries, the badge, the glossary, the basis); `tests/browser/31-narrative.spec.ts` (the banner) and
  `02-records.spec.ts` (5 of 5).

## What changed (2026-11-23: better bullets, part 1)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2, the bullet writer, from `3cb06ef` ([ADR-0043](engineering/ADR/0043-bullet-writer-rules.md)). No migration.

- **Count placement:** the count goes in front of its noun ("Processed 22 MIPRs for the G-8", "Processed 25 leave and
  liberty requests"), in place of a vague count ("a few", "several", "hundreds of", "20+"), or as the verb's object
  before a preposition ("Volunteered 6 hours at the base food pantry"), else in parentheses. The "4" of "Q4" is not a
  count; a distance the title does not state is written.
- **One money word per kind of dollars** in a whole text, from the command's own value types on the record page and
  Quick Log too; never the opening verb again ("Obligated 12 MIPRs totaling"), never dollars the outcome states.
  "Another wording" switches the whole set. "Funds" or "money" after a money verb is the amount ("Obligated $45,000
  for the range upgrade", "Saved the battalion $12,000"). FITREP writes "$1M", never "$1000K".
- **Outcomes join by kind:** a grade, a participle (", cutting the weekly review to 1 hour", ", identifying 4 errors
  and replacing the pages"), a measure (", resulting in" on JEPES), or a semicolon when the outcome has a second verb
  or a subject of its own.
- **The summary** totals only the entries with no sentence of their own, and only work their own bullets count as the
  verb's object; it opens with a verb and repeats no figure. The studio's card lists its entries.
- **Reports page:** the bullet style follows the report's track until one is picked.
- **FITREP form:** short dollars of $10K or more (typed ones too), "supporting", a measure after a semicolon, in the
  record, the package, the coach, the worksheet and Section C.
- **Tests:** 60 fixed examples with exact JEPES and FITREP text and 21 edge cases from an independent review
  (`tests/server/bulletExamples.ts`), the bullet checks (`tests/server/bulletChecks.ts`), each with a case it must
  catch, over the examples, the edge cases, the writer corpus, the
  narrative spec's entries, the demo seed and random entries (`tests/server/bulletExamples.test.ts`,
  `writer.test.ts`).

## What changed (2026-11-23: database tune-up)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2, the database's second part, from `8b18a31`
([ADR-0042](engineering/ADR/0042-database-tune-up.md)). Migration 043.

- **Indexes:** `goals.assignee_id`, `work_items.owner_id`, `contacts.owner_id`, `tokens.user_id`,
  `support_tickets.unit_id`, and a `deleted_at` index for each table the recycle bin purges. The three unit window
  indexes end in the date, so both ends of a window are tested on the index. The work list reads by its indexes.
- **One size measure:** `databaseSize` counts every page, what is still in the log included, for the threshold, the
  health check, the Overview, Compact and the copy before an upgrade. Every refusal at the threshold is
  `database_capacity`.
- **Scheduled upkeep:** every `VANTAGE_DB_UPKEEP_HOURS` (24), the integrity check on a thread of its own, then the
  stale statistics and the write-ahead log on the service's own connection. Audited as `database_upkeep` and shown as
  the **Database upkeep** health check.
- **Deleted text:** `secure_delete` on every connection the service opens, and on the restore's working copy.
- **Tests:** `tests/server/databaseTuneUp.test.ts` (query plans captured from the code that runs them, the size
  measure, the upkeep, secure_delete), the 043 test in `tests/server/migrations.test.ts`, and every frozen fixture
  upgraded to 43 in `tests/server/databaseFixtures.test.ts`.

## What changed (2026-11-22: security fixes the later features need)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2, the open register defects that statistics, the console, email and the database work build on, from `ffa63d2`
([ADR-0040](engineering/ADR/0040-security-fixes-for-later-features.md)). Migration 042.

- **Step-up on Unit Instance authority:** an `/api/org` change asks for step-up when it rests on a Unit Instance role
  rather than the chain of command, as `/api/orgs` does; a Unit Leader is not asked, unless the change ends a Unit
  Instance role, their own too, or moves the unit under a parent they do not lead. Full authority from a role placed below a
  Unit Instance role asks. The route inventory marks these routes `instance_authority`. The app's `/api/org` writes
  go through `withSudo` (`src/lib/sudo.ts`).
- **Session ends and step-ups in the trail:** `password_step_up`, `session_revoked`, `session_evicted` and
  `session_expired`, each once, under the session's 12-character id; sign-in and sign-out name it too. Sessions ended
  together stay in the entry for the change that ended them.
- **Settings and mail:** every numeric setting is a whole number in its range or the start names it; on MCEN, mail to
  the relay is TLS 1.2 or later with a checked certificate, and an `SMTP_URL` that sets its own TLS terms, or whose
  sign-in holds a `%` that starts no escape, is refused. `VANTAGE_INTAKE_RETAIN_DAYS=0` still means never.
- **Copies and restore:** `backupDatabase` makes every copy owner-only before it is written, and `copyFilePrivate`
  the byte copy a restore keeps of a database SQLite cannot read, its files held open until the restore's lock goes; a backup that names no database is this one's only
  when this trail holds its newest entry.
- **Scan verdicts:** `attachments.scan_status` (042); the file lists mark Not scanned or No scan on record.
- **Audits:** case closes and reopens from the row or an action; a restore names whose record it was.
- **Two leaks:** last sign-in on a Marine's page only for those who manage them; entries about a private entry
  (records, cases, workbooks, imports, contacts, threads, report drafts, saved reports) are filed under the Unit
  Instance and no unit, so no unit's access log shows them; each end of a move as its own row was, under its own
  unit, naming a private other end by its type alone; an edit into another Unit Instance as the entry was where it left.
- **Register:** 11 entries fixed, 3 found on the way added as fixed; `c08-mcen-weak-postures-not-refused` stays open
  for the ISSM.
- **Tests:** `tests/server/readinessGateDefects.test.ts` (one test per defect, each failing without its fix),
  `tests/server/migrations.test.ts` (042), `tests/server/privilegedRoutes.test.ts` (the inventory reads the new check).

## What changed (2026-11-22: custom date ranges, part 2)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2 item 12, part 2, from `d48bf78` ([ADR-0039](engineering/ADR/0039-window-ranges-and-export-dates.md)). No
migration.

- **One window shape in the address:** a preset under the page's own key (`days` on the Unit dashboard, `window` on
  Your record and Workload), custom dates as `period=custom&from&to`, as on a Period page. "Last year" and
  `?window=365` keep their 365 days ending today. A window nobody offers is the default, never a failure.
- **Unit dashboard:** Window has Custom dates; Print or file sends them by name; "Export unit data" offers These dates
  or Every date (Personnel keeps one button). The Command brief follows the range rule.
- **Workload:** the window is in the address, has Custom dates and stays on screen while another loads; Print or file
  carries it.
- **Your record:** Reporting window is the picker; the tiles to Contributions keep the window, and the Timeline link
  opens on the window's days.
- **Timeline:** the standard Period choice, All time by default; old `?from&to` links open as custom dates.
- **Report Studio:** the New report dialog has Custom dates, sent exactly as shown; the server applies the rule to
  `period_start` and `period_end` and names the field. A stored longer package still saves.
- **Unit export:** two days hold only the shared records in them (by the days each covers, a task by its due day);
  no days hold everything, as before. The file and the audit entry name the range. `recordPeriodClause` is the one
  branch the export, records lists and the report center's custom rows use.
- **Tests:** `tests/server/dateRanges.test.ts` (window helpers, the unit export in the endpoint table, export and
  report-center file contents, the Command brief), `tests/server/reportStudio.test.ts` (the rule at its field, an
  older package), `tests/browser/58-date-ranges.spec.ts` (each surface, the Report library's Download, window pages
  in the axe loop) and spec 38's Timeline steps.
- **Unit Instance export:** left a structure snapshot, as designed.

## What changed (2026-11-20: custom date ranges, part 1)

**Partial.** In review; HawkScan not run (no key); CI results not acted on.

Round 2 item 12, part 1, from `9ab75ae` ([ADR-0038](engineering/ADR/0038-custom-date-ranges.md)). No migration.

- **One range rule** (`shared/dateRange.ts`): two real days from 1940 to 2100, both or neither, in order, at most 731
  days with both ends counted. The server's 400 and the picker use the same words.
- **Every records endpoint checks it** (`server/lib/dateRange.ts`): the `/reports` family, `/metrics` and its
  contributors, record summary, contributions, workload, timeline, the duty list, records lists, the report center,
  both audit trails and their exports, and the unit dashboard, overview, analytics and drill. A bad day, a backwards
  range, a single day and 732 days are a 400 naming the field; `2026-02-30` no longer rolls into March and a word for a
  day no longer gives a 500.
- **Fixed in the family:** `/reports/delta` reads the days given, `/reports/csv` honours them with All time, and a
  single day is refused rather than dropped. `/metrics` takes `period`, so All time is asked for by name.
- **Custom dates on five pages:** Records, Analysis, the Report library, Duty and Today's outcomes, through
  `DateRangePicker` and `usePeriodParam` (period, from and to written in one URL change). The range reaches every
  request, export, PDF and Print or file on those pages and survives a reload. Presets still save as preferences; a
  custom range never does. Links with days that break the rule show the usual period and say why.
- **Callers fixed:** Timeline and the audit trails send a window only with both days; Getting started reads
  `personal.any_activity` instead of a 26-year summary.
- **Review fixes:** All time on `/metrics` runs through tomorrow on the reader's zone, as the rolling periods do; a
  day field says what is wrong once it is left, not at each keystroke of a date being typed; Duty shows its filters
  when a link's days were not used, so it can say why.
- **Tests:** `tests/server/dateRanges.test.ts` (the rule, the URL helpers, every endpoint in one table, delta and CSV,
  saved definitions) and `tests/browser/58-date-ranges.spec.ts` (each page, reload, requests and files, keyboard only,
  axe at 320, 768 and 1280 px in light and dark). Specs 32 and 38 now set both days.
- **Next:** part 2, the window selectors and the export dates (done 2026-11-22, above).

## What changed (2026-11-19: Task 28, the final production readiness gate)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word. Engineering gate and operational
release as `docs/engineering/READINESS_GATE.md` states them.

Task 28 of the specification, from `5a80959` ([ADR-0037](engineering/ADR/0037-production-readiness-gate.md)). No
migration.

- **The gate is a register** (`docs/engineering/readiness-gate.json`): each requirement with the tests that show it,
  each defect found with its severity and the test that fails without its fix, what only an owner outside the code can
  close, and each check with the commit it ran on. `scripts/readiness-gate.ts` checks it and draws
  `READINESS_GATE.md`; the engineering verdict is computed (no open critical or high defect, no open item, every
  required check passed) and operational release is never decided there.
- **The six roles side by side** (`tests/server/readinessGate.test.ts`): Marine, supervisor, NCO/SNCO, Unit Leader,
  Unit Manager and Vantage Administrator, in one Unit Instance with another beside it, against records, personnel, the
  consoles, escalation, another instance's ids, duty, the counseling worksheet, exports, attachments and the report PDF.
- **Reach.** A unit export, team workload and its report, a unit-measured goal and the AI command brief read the units
  beneath only where the reader reads them in their own right. A unit export needs View shared records; a unit report
  or brief leaves as a file only with the export permission in every unit it reads.
- **EDIPIs and addresses.** A Unit Instance's audit trail never shows, matches or exports an EDIPI. A personal export
  names others by rank and name where their username is a card's EDIPI, holds only the Marine's own sign-in addresses,
  and leaves out a task its owner binned. A counseling copy that prints an EDIPI always carries the PII notice.
- **Archives and recovery.** A service archive from a newer build, with no trail, or with a trail that does not verify,
  is refused, and only a fresh instance takes one. The audit log's append-only triggers are put in place on every
  start. A restore across a secret change seals stored secrets again, and a rotation is in the trail. A settings change
  refused for its metrics changes nothing. The database directory is `0700` and its files `0600`; browser backups are
  drawn in a private directory. Moving a unit says where it sat before. Signing out forgets recent visits.
- **Organization sign-in found by address or EDIPI** (the one critical). A first sign-in that links to an account by
  its address or EDIPI now ends every other way into it first: its password, passkeys, second factor, unused links and
  sessions, each counted in the `oidc_linked` audit entry. Before, someone who put another person's address on an
  account kept a way into the account that person then used, and a Unit Manager's own import counted as "proven".
  **Behaviour change:** someone who had a password and links this way sets a new one by reset, where the instance
  still takes passwords. Where cards sign in too, an account that carries an EDIPI is linked only when the provider
  asserts the same EDIPI (`VANTAGE_OIDC_EDIPI_CLAIM`); otherwise the sign-in is refused and the person uses their card.
- **Within a unit.** A goal's contributors are listed only to those who may open them. A counselor who no longer
  counsels the Marine can no longer edit, bin or restore a counseling draft (ADR-0027 §2-3).
- **Lists cut at their cap.** A whole record list keeps the reader's own entries first (for tasks, their open work
  first), in the table's order, and answers `X-Vantage-Rows: shown/total`. A CSV says it was cut, as a workbook's sheet
  does, so intake warns before a report is filed. The pages do not yet say so in words.
- **Access log.** After Load older, focus waits for the first new row instead of a fixed frame.
- **Found by the review of this diff.** A Unit Instance trail's search does not look in the words of an entry that
  carries ten digits in a row. A restore that moves the backup's keys to the current secret is in the trail as a
  rotation. A browser backup that fails before it leaves takes its copy with it.
- **Found by the browser suite.** A page load sent under a session that had just ended, and answered after the person
  signed in again, no longer signs them straight back out: a document never clears the session cookie now. A dead one
  opens nothing and the next sign-in replaces it. The service worker keeps only the application as its offline copy,
  never the public page a signed-out browser is given at `/` on a host shared with the site.
- **Tests.** `tests/server/readinessGateDefects.test.ts` holds one test per fixed defect, each seen to fail on the code
  before its fix; `readinessGate.test.ts` also holds the register to the suite.

## What changed (2026-11-18: Task 27, the trailer)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Task 27 of the specification, from `634598a` ([ADR-0036](engineering/ADR/0036-trailer-ten-outcomes.md), PD-019). No
migration.

- **The trailer** (`trailer`, 101 s, 1080p, no narration): a cold open, the mark, then one take per outcome in the
  specification's order (Marine dashboard, Personnel, Records, Duty, Training, FM workflows, Error analysis, Case
  guidance, Reports, Analytics) and a close on who governs a Unit Instance. Every take is the application in the
  synthetic demo, in dress blues; "Demo data" stays on screen while the application is, and the end card says
  "Synthetic demo data." No address, price or sign-up.
- **The ad and the tour are retired** (code, captures and files, about 74 MB): earlier look, earlier product, and a
  public-site pitch. The trailer leads Help → Field guide → Starting out and is the legacy public page's film. The
  thirteen chapters are unchanged.
- **A text alternative beside the player.** Publishing writes each text-only film's cards as `transcript` (the
  chapters' from the same, unchanged script); the Field guide card and the public page list them under "What the film
  says".
- **The demo scores duty:** each workspace gets the standard duty types and one scoring version (the specification's
  worked examples) from 120 days back, recorded as the section lead's, held to the console's rules.
- **Capture** (`film/tools/shots.mjs` `trailer`) makes what the demo does not seed through the product's API first:
  two duties as the Marine, last week's and this week's ULO reports as the section lead.
- **Tests.** `tests/server/trailer.test.ts` (the ten outcomes in order; no public-SaaS wording in the script or the
  composition; the published file's hash, poster, length and transcript; the ad and tour gone), a demo test that a
  Marine's duty is scored at 5 and approved at 5, purge covering duty types and scoring, and the Field guide and public
  page specs (`24-views`, `20-public-site`).
- **Help's search no longer overtakes Other tutorials.** The full browser suite caught a race from Task 26. Help writes
  its search into the address 250 ms after typing, and React Router lands a navigation in a transition. So a write
  falling due just after Other tutorials replaced the `/help#tutorials` entry, and the search stayed. The write now
  waits until the history entry in the address is the one Help holds, checked by its key, and it is skipped when the
  address already says it, so `#tutorials` stays. Spec 57 makes the write fall due at exact moments around the press.

## What changed (2026-11-18: the security review's six findings, F01 to F06)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Stage 1 of `Vantage_MCEN_Security_Review_and_Coding_Plan.pdf` (C01 to C05 and C26), before Task 27, on John's choice
"Security fixes first" ([ADR-0035](engineering/ADR/0035-fresh-authority-across-waits.md)). Migration **041**
(`041_auth_epoch`, additive: `users.auth_epoch`, `sessions.auth_epoch`, `oidc_states.browser_hash`).

- **Contacts (F01, F02).** One rule for reading a contact and one for changing it. A thread no longer shows a contact
  its reader may not read; it says "Contact not shared with you". Only a contact's owner makes it private; a manager
  edits a shared one against the version they read, and moves it only to a unit where they manage records. Every
  create and change is audited without the contact's words.
- **Organization sign-in (F03)** completes only in the browser, and on the console, that began it (a host-only binding
  cookie, its hash stored with the state, checked before anything is spent). A sign-in started under another name for
  the server first moves, once, to the configured address, so the cookie lands where the provider returns; a late
  return is told it was late.
- **Proofs across a reset (F04).** An authentication epoch, advanced with every session wipe: a password, a code
  challenge or a passkey answer checked across a reset, a sign-out everywhere or a deactivation opens no session and
  confirms no step-up; a password change is a conditional update.
- **Exports and drawn PDFs (F05)** decide access again when their turn in the export line comes and before the file
  leaves; a refusal sends nothing and audits nothing as exported. The FITREP/JEPES input, analysis and counseling
  worksheet PDFs check at delivery too. An export whose reader has gone is not drawn or audited.
- **Other waits, found in review.** A full database backup, a course catalog import, an AI assist answer and each page
  of a mailbox sync also ask again after their wait (a refused backup copy is deleted, and other administrators hear
  only of a copy handed over; a refused mailbox page is not stored, the mailbox keeps its place, and a mailbox
  disconnected meanwhile stays disconnected). Adding a passkey commits only on a session still confirmed. A contact
  edit refused as stale closes its dialog and reloads the list.
- **Uploads after a scan (F06).** Attachments, saved messages, record imports and intake uploads are kept only if their
  session is still live by the same idle and absolute deadlines a request meets, asked without renewing it.
- **Not in this change:** C06 (one sign-in method policy; needs the identity owner's choice) and the review's later
  stages (C07 onwards).
- **Tests.** `tests/server/securityStage1.test.ts` (each race held open: a password check, the export line, a drawn
  PDF, the scanner, a backup copy, a course catalog scan, the AI provider, a passkey's verification), four new
  organization sign-in tests in `oidc.test.ts`, held mailbox pages in `mailboxAuthorization.test.ts` and
  `correspondence.test.ts`, the 041 upgrade in `migrations.test.ts`, and a stale contact edit in the
  `27-finished-features` browser spec; see the handoff (`security-stage1/HANDOFF.md`).

## What changed (2026-11-18: Task 26, short task-based tutorials)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Twelve short tutorials, one task each, offered where the task is done and followed in the application itself
([ADR-0034](engineering/ADR/0034-task-based-tutorials.md), PD-018). No migration, no server change.

- **The specification's twelve.** Getting started, Logging work, Personnel, Import and export, Error reports, Case
  diagnosis, Duty, Training, Certificates, Counselings, Reports and Analytics (`src/config/tutorials.ts`), three to six
  steps each, every claim checked against the page, the server rule and the permission behind it.
- **Offered in context, never opened by itself.** A line under the title of each page a tutorial is about ("Tutorial ·
  Duty, 6 steps", marked once finished; it can be turned off in Settings → Appearance), Help → Field guide (list and
  search by the words of the steps), the command palette ("Tutorial: …") and Today's Getting started card.
- **A panel beside the page, not a dialog.** Every step listed and openable; Go to opens the step's page and shows its
  control; Show me outlines the control and gives it focus; it stays open from page to page and across a reload for this
  tab and person; it folds down on a phone, on a short screen and wherever it would cover the control; it says it waits
  while a window or menu is open. Focus: its heading on opening and after Go to, untouched after a reload, back to what
  opened it on closing, and to Help's list from Other tutorials.
- **Who is offered what** follows the menu's own rule plus a permission held in at least one unit; the server decides
  every action as before. The client's `can()` now uses the shared `has()` rule (ADMINISTRATOR never implies Approve
  own duty).
- **Progress is a setting** (`prefs.tutorials.done`, `prefs.tutorialPrompts`), validated and merged by `PUT
  /api/me/prefs`; finishing reads the saved list first, so a tutorial finished in another tab is kept.
- **Corrected on the way.** Field guide answers and page hints that described the application before Tasks 13 to 25;
  Import work and the diagnoser list only units with Create shared work; the Report studio's "I have read the updated
  facts" now stops citing a record that was deleted or moved and reads the rest at the version the refusal names,
  so the save goes through instead of being refused again.
- **Tests.** See the handoff (`task26/HANDOFF.md`): server suite, browser spec 57 (walks every step offered to a unit
  leader), spec 14's new deleted-source case, and the full browser suite in the cloud container (GitHub's browser job
  stops at its 25-minute limit).

## What changed (2026-11-17: the counseling worksheet form, EDIPI from the profile, and a redesign)

**In review.** HawkScan not run (no key); CI disregarded on John's word.

An edit John asked for between Task 25 and Task 26 ([ADR-0033](engineering/ADR/0033-counseling-worksheet-form-and-edipi.md),
migration 040).

- **The counseling worksheet is the form in use.** Print, the PDF and the preview draw the one-page COUNSELING
  WORKSHEET from John's photograph (references NAVMC 2795, MCI 8002, MCI 7104, IRAM, MCO P1610.7E; sections A to G;
  upright white-on-black bars), not Appendix A's figures. Each Vantage field sits in its box; long text shrinks to 7pt
  and then runs on with "(CONTINUED)" bars.
- **Fillable PDF.** Every box Vantage leaves blank is a form field named for it, with a tooltip and a length limit; the
  signature boxes are signature fields. No JavaScript in the file.
- **EDIPI, not SSN, from each person's own profile.** The account's EDIPI, else one the person typed once
  (`users.form_edipi`, never used to sign in). Download asks for it first; the print page asks inline; Settings →
  Profile holds it. Only its own person sets it ("Each person types their own"). Masked on screen, whole on paper, only
  for the Marine and the counselor; `/api/me` sends only its last four digits; the audit trail never holds the number.
- **A typed counselor's rank** goes in the Rank box ("Sgt Juandiego, Luis").
- **A new look: dress blues** ([DESIGN_SYSTEM.md](design/DESIGN_SYSTEM.md#dress-blues-2026-11-17)). Chosen from two
  directions John was shown (A "Refined command", B "Dress blues", recommended); B shipped while he decides. A navy
  frame (rail, top bar, each page's masthead, the phone's tab bar) over warm paper; page titles in a book serif at
  regular weight; square-cut, flat cards and buttons; gold marks the page you are on and key figures; scarlet only for
  Log activity, the phone's centre button and unread badges; the masthead's piping (gold over scarlet) once per page.
  Every colour setting keeps its own hue. No text, roles, names, routes or behaviour changed; the counseling worksheet
  keeps paper's colours and fonts in every theme. Also fixed: the console's Unit Instance name was white on white on a
  phone.
- **Tests.** Server suite 1243/1243. Browser: spec 49 (counseling) asserts the form, the EDIPI flow and axe; spec 18's
  privacy check names `edipi` exactly now that `form_edipi` sits beside it; Settings' EDIPI button is "Save EDIPI" so
  spec 06's profile Save stays unique. Specs 06, 18, 30, 40, 49, 55 and 56 run in the cloud container; GitHub's
  browser job stops at its 25-minute limit before the end of the 28-minute suite.

## What changed (2026-11-16: performance, accessibility and responsive layout)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Vantage holds up at MCEN scale and meets WCAG 2.2 AA at every width people use it at
([ADR-0032](engineering/ADR/0032-performance-accessibility-responsive.md), migration 039, indexes only).

- **No list is cut before it is checked.** Report Studio and the people directory decide what the reader may see before
  they limit; a list or file that stops at a bound says how many there were. The dashboard, overview and report center
  read only units the reader may read, so a position-0 role at a parent no longer shows child units there.
- **Faster where it was slow.** The roster reads a constant number of statements for any size of command; the audit
  trail's first page no longer recomputes the whole chain (its status may be up to 60 s old); duty, report drafts, the
  personal and unit audit logs, error snapshot drills and Unit Instance members page; totals come from SQL; reads by
  period use indexes on both bounds.
- **Keyboard and screen readers.** Focus is always visible and never hidden under the header or the phone tab bar;
  dialogs and the phone menu give focus back; tables have captions and scroll by keyboard; tabs move with the arrow
  keys; a busy button keeps focus; a refused save puts its message on the field and focus on it; single-key shortcuts
  can be turned off in Settings, Appearance.
- **Every width.** Pages reflow at 320 px, targets are at least 24 px, the warning colour is darker. Browser spec 55 runs
  axe on every core page, both consoles and the main dialogs at 320, 390, 768 and 1280 px; spec 56 walks the keyboard.

## What changed (2026-11-15: workflow messages and notices)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

What is said in Vantage is said on the record or work case it is about, to people who already read it, and every
notice knows which record it is about ([ADR-0031](engineering/ADR/0031-workflow-messages-and-notices.md), migration 038).

- **No chat.** A record's Discussion (activity, project, task, goal, training, award, counseling, duty) holds comments,
  questions and review requests to one named person, their answers, and the note a task or goal assignment carries. A
  request stays open until it is answered (a review: "Looks right", or "Needs changes" with what), withdrawn by its
  author, or closed by its workflow. Requests, answers and assignment notes are kept as said, by the server and by a
  trigger. One request is open at a time per author, addressee, kind and record (409 `request_open`), and a person
  sends at most 30 an hour. A comment cannot be edited while a legal hold covers its record type, its Marine, its
  author or the instance.
- **One rule for who may speak** (`speaks()` in `server/services/comments.ts`): an active person who reads the record
  by their own access, never through Vantage access, on a record neither frozen nor anonymized, who belongs to its Unit
  Instance or is its Marine on a record that is private or in no unit. The same rule decides who may be asked, named,
  offered in the person picker or told of a new comment. Mentions are looked up only among the record's Marine and its
  Unit Instance's members. A message names at most 10 people (400, never cut), an e-mail address is no mention, and the
  answer says who was told and which names were not.
- **Where each kind lives.** A duty is asked for review only of someone who may decide it, never its Marine, and
  approving, returning or rejecting it closes the review requests still open on it. A counseling takes no review
  request (sharing it is the review); comments between its counselor and its Marine while it is a draft or in review
  stay theirs alone, after it is final too. A work case takes questions and review requests, never free comments.
  Moving it out of "Verification required" to a working stage is a return for correction: whoever does it says what
  needs correcting, unless its holder does it, and its holder and whoever asked for it to be verified are told. A state
  PATCH or a recorded action that would return it, by anyone but its holder, is refused (409 `reason_required`), since
  neither carries a reason. Closing a case closes its open requests. A task or goal assigned to someone else may carry
  a note of up to 1000 characters, written in the assignment's transaction and kept in its saved draft.
- **Notices know what they are about.** Each names its Unit Instance, its record or work case, who acted and how many
  events it stands for. `shared/notifications.ts` names every kind and its group, and `notify()` refuses any other. It
  never tells someone about their own action or tells an inactive person, and it skips a group its person turned off:
  Discussion, Work updates and Announcements can be turned off, and the rest always arrive.
- **No words in a notice.** One about a record names the event and who; the record's own name is read when the notice
  is read. Support, access and credential notices no longer quote a subject, a reply, a reason or a note, and
  migration 038 clears the words old notices quoted. The stated exceptions are notices about no record: a leader's team
  message, a MARADMIN's number and title, a suspension or withheld-feature reason, and operations notes.
- **Checked again when read.** `GET /api/me/notifications` hides a notice whose record or case its reader can no longer
  open and counts unread the same way. A moved record's notices follow it to where it is now. Each row carries its Unit
  Instance's name; paging is by cursor, with `filter=unread`, `group=` and an integer `limit` from 1 to 100.
  `GET /api/me/requests` gives Asked of you (open) and You asked (open, and closed in the last 14 days).
- **Less noise.** A new comment coalesces into one unread notice per person, kind and record ("3 new comments"). A
  bulk hand-off or release sends one notice per person. Handing work to oneself tells nobody. Dedupe keys are dated
  where the event can happen again, a leader's profile save tells the Marine only when the rank changed, and a person
  given a Unit Instance role is told once.
- **New notices:** a question or review request asked of you and its answer; work returned for correction; a claim
  that lapsed or that someone else released; work you held handed to someone else or closed by someone else; a task you
  set done; a task or goal reassigned away from you (naming no record); your help request resolved; your award's status
  changed by someone else.
- **Lifecycle.** Notices are kept 180 days and swept every six hours (`notifications_expire`), except a held person's
  and a held Unit Instance's; a hold on every instance stops the sweep. A run that finds notices due is recorded as a
  disposition run, and audited (`notifications_expired`) when it removes anything. A destroyed or anonymized record
  takes its notices with it, and anonymizing redacts every comment, request and answer on it and closes its open
  requests, except what a person under a legal hold said, which goes at the next run after the hold is released. A
  record anonymized before migration 038 has its discussion redacted at the next run of its schedule, which the
  Governance console counts in its preview. Deleting a record closes its requests. A withdrawn or closed request takes back its unread notice.
  Soft-deleted comments go with the recycle bin after 30 days unless a hold keeps them.
- **Unit Instance boundary.** A trigger refuses a comment whose unit is in another Unit Instance than its record's
  (`comments_same_org_insert`), and `instanceBoundaryViolations` counts any left by someone other than the record's
  Marine. A record with a question or review request still open with someone other than its Marine does not move to
  another instance.
- **Audit and data.** `request_sent` and `request_closed` name the request by id; comment audits name the comment by
  id. The privacy inventory declares every new column. A person's export checks notices as the list does and leaves out
  others' removed comments on their records. An instance archive from before 038 is backfilled as it loads.
- **In the app:** a Notifications page (`/notifications`, G then B, in ⌘K) with Notices (unread or all, by group, with
  the Unit Instance's name, mark read, mark all read, more) and Asked of you / You asked; the bell as a preview with See
  all; Today's Asked of you and You asked; Settings → Notifications with the weekly digest folded in; the Discussion
  panel with Ask a question, Ask for review, answer, withdraw, who was told, and a person picker (an ARIA 1.2 combobox);
  a case's requests, its return for correction and "Ask someone to verify it"; the assignment note on task and goal
  forms (the goal form gains Assign to, as the task form has); approving duty with a note. The weekly digest counts the
  questions and reviews waiting on its reader and their unread notices.
- **Defaults John can change** are in PD-016: notices never quote what was written; three groups can be turned off;
  notices are kept 180 days; a counseling's comments before final stay between its counselor and its Marine; at most 10
  people in one message; a work case takes requests but no free comments.
- **Not done:** direct messages, channels or a free-text inbox; per-event e-mail; a notice to duty reviewers on every
  submission; a per-record mute; a required note on an access-request denial.

## What changed (2026-11-14: drafts in context)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

A draft lives with its own kind, and Records → Drafts reads every kind from where it is kept and stores nothing
([ADR-0030](engineering/ADR/0030-drafts-in-context.md), migration 037).

- **Save draft** on a new goal, award, training entry or task, on an award recommendation from a Marine's page, and on a
  billet or assignment change. A saved form is its author's alone: nothing counts or lists it, its Marine is not told,
  and anyone else gets 404. Sent through its kind's own route (`?draft=`), it is checked as any new record and removed
  in the same transaction, so the record is then the only copy.
- **Authority** for a recommendation or personnel change is checked when it is saved, read and sent. One its author can
  no longer act on stays theirs to read and discard. Kind, Marine and unit never change after it is created. A
  recommendation goes to the unit it was drafted in or nowhere.
- **Closing a form with unsaved text asks first.** A draft sent or discarded in another window, or saved again there, is
  said so, and what was typed stays. A drafted billet change says what someone else changed since it was saved.
- **Each page lists its own drafts**; Drafts lists all of them with who else can read each; Today shows the newest; the
  menu counts what waits on you (a counseling shared for review waits on its Marine, and a report package idle 30 days
  is not counted).
- **Kept 90 days** after the last save, swept every six hours. Any legal hold that covers its author, its Marine, the
  instance or `form_drafts` keeps it, and every run is recorded as a disposition run.
- **Exports** include `form_drafts` in the instance archive and a person's own saved forms in their export. A drafted
  recommendation is never in its Marine's.
- **Entries from work:** one case gives one open draft, drawn only from a case the person can still open (someone who
  has left its unit gets 404). A kept entry is changed in the record, not in its draft.
- **Fixed on the way** (Codex P2 on PR #77): a one-character course code now looks itself up in the training form.
- **Also:** a dialog opened by state (every confirm, and the leave check) puts focus back where it was when it closes.

## What changed (2026-11-14: course lookup)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word. No approved MCeLE source has been
named, so none is registered: every course value stays manual until a Vantage Administrator registers one.

A training's course code is looked up only in the catalog of a source approved for Vantage, and each value says whether it
is verified or manual ([ADR-0029](engineering/ADR/0029-course-lookup.md), migration 036).

- **Vantage fetches nothing and scrapes nothing.** A Vantage Administrator with Platform settings registers an approved
  source with the reference of its approval, who approved it and when, then loads the catalog file it publishes (.xlsx,
  .csv or .tsv) with the day it is as of. Sources are never edited; they are withdrawn with a reason.
- **A catalog is staged first.** It is scanned and read by column name. Every row it leaves out is listed with a reason.
  It is compared with the catalog in use (added, changed, unchanged, no longer listed) and answers nothing until it is
  applied. Only the file that was shown can be applied, and only within 24 hours. A replaced catalog is kept.
- **The server decides what is verified**, on every write: create, edit, a move into Training, and an import. A value is
  verified when it is what the current catalog lists for the code. Anything else filled in is manual. Nothing a request
  or a file sends can mark a value verified.
- **The training form** opens on Course code. It shows the catalog's listing, fills the form from it on request, and
  marks each field Verified or Manual. A training shows which values were verified, against which catalog and when.
  It also shows what the catalog says of the course: description, category, requirements, ranks and MOS.
- **CEUs** are recorded on a training, and the training page sums them beside the hours.
- **Requirements** are also met by a training with the requirement's course code.
- **Exports** carry Course Code, CEUs, Verified and Verified Against.
- **Retention**: an anonymized training no longer says what a catalog verified, and no longer links to the listing.
- **Fixed on the way**: an instance archive could not be restored into a fresh host whose operator had put case guidance
  on file. The triggers that keep rows are now lifted for the restore and put back exactly as they were.
- **Admin console**: a new Course sources section lets a Vantage Administrator register a source, load and apply a
  catalog, browse it, and withdraw a source. Every step is audited, and the other administrators who hold Service
  settings are told.

## What changed (2026-11-14: unified analytics)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Every chart answers a question, opens the records it counts, and has a table that prints
([ADR-0028](engineering/ADR/0028-unified-analytics.md), no migration).

- **The Unit dashboard has five parts**: Output (what it had), Casework, Duty, Training and Personnel, kept in the
  address (`?show=`). Each figure is headed by the question it answers (how old the open cases are, whether cases close
  as fast as they arrive, who carries the duty load, which requirements fall behind, where the roster has gaps).
- **Every bar opens its records.** `GET /api/org/units/:unitId/analytics/:section` and `.../drill` build the figures and
  the drill from one list of source records (`shared/unitAnalytics.ts`), so a drill lists exactly what its figure
  counts and adds up to it (tested for every figure of every section). Casework, training standing and the roster are
  read through the report center's own readers, so the figures match the printed reports (tested).
- **Who reads what**: `VIEW_RECORDS` in the unit, and in each unit beneath it that is read; names only with
  `VIEW_MEMBER_DETAIL` in the record's unit; links only where the reader may open the record. Reads and drills are
  audited (`view_unit_analytics`, `drill_unit_analytics`, and `list_records` for named duty or training).
- **One chart kit** (`src/components/analytics/`) replaces `AreaChart` and `BarList`: KPI tiles, bars, columns over
  time, a rate, each with a Chart/Table switch, keyboard drill, a summary sentence and print rules. The personal
  analysis, the error report series and the home dashboard moved onto it; the analysis's bars open their entries.
- **Fixed on the way**: the dashboard's outcomes by category counted an outcome once per metric it carried; a training
  contributor linked to one's own training page whoever's it was; the analysis tables nested a row inside a row.
- **Reports**: every chart names its table and column ("From the table X, column Y"), time series print as columns,
  a PDF chart stays on one page, and four reports gained a chart (financial aging, training requirements met, duty
  hours by type with a new table, personnel by unit with a new table).
- **No chart library added.** The charts are HTML on the design tokens.

## What changed (2026-11-13: counseling and NAVMC 2795)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word. The worksheet's layout has not been
checked against the printed NAVMC 2795 figures.

Counseling is structured data with a lifecycle
([ADR-0027](engineering/ADR/0027-counseling-workflow-navmc-2795.md), migration 035).

- **Draft, review, final.** A counseling a leader writes for a Marine is a draft only they see. They may share it with
  the Marine for review (the Marine reads it and answers in its comments) and take it back, and they finalize it, which
  needs the session's date, stamps who and when, and keeps the particulars its worksheet prints. The Marine is told when
  it is shared and when it is final. A Marine's own notes, and every counseling written before 035, are final.
- **Drafts are no such record to anyone else**, on every path: lists, the record, its comments, its worksheet, its PDF,
  the timeline, the dashboard, the digest, analysis, reports, AI input, the member page and exports.
- **Amendment history.** A final counseling changes only by amendment: its counselor (who still counsels the Marine) or
  a records manager of its unit says what changed and why. What it said before is kept, append-only, in
  `counseling_revisions`, readable and printable; the Marine acknowledges the amended text.
- **Acknowledgement is bound to the text read**, and its counselor is told.
- **Preview, print, PDF.** One structured worksheet, in the layout of NAVMC 2795 Appendix A (Figure A-1 for E-1 to E-3,
  A-2 for the rest), drawn three ways: in the counseling's dialog, on a print page without the app around it, and as a
  PDF drawn on demand with the report PDF's pieces. Never stored, never an SSN, with
  the instance's handling line on every page. Earlier revisions print with a band that says they were replaced.
- **Who may do what** is one rule (`counselingOptions`), sent with each counseling, checked before a request's body is
  read.
- **Audit:** `counseling_shared`, `counseling_withdrawn`, `counseling_finalized` and `print_counseling` are new; an
  amendment names the fields it changed, never their words; the PDF is an `export_record`.
- **Exports:** the personal export carries each counseling's amendment history (`counseling-revisions.csv` in the ZIP);
  the instance export carries `counseling_revisions`; retention anonymizes the history's words and the particulars.

## What changed (2026-11-11: training evidence)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

A training holds its evidence as files that say what they are
([ADR-0025](engineering/ADR/0025-training-evidence.md), migration 033).

- **A file says what it is.** On a training, each file is a certificate, a transcript, a completion document, a
  qualification document, a roster or other evidence, and carries one line on what it shows. Adding one asks for its
  type. Files on the other record types take a description and no type. Nothing already attached is given a type by the
  upgrade: it shows as "Type not set" until whoever may edit the training sets it.
- **What is tracked and shown:** filename, format, size, evidence type, description, who added it (rank and name) and
  when. The type and description are corrected in place; the file itself never changes.
- **As reachable as its training, and no further.** Listing and opening take the right to read the training; adding,
  correcting and removing take the right to edit it. There is no permission for files alone, a file's id under another
  record is not found, and who may add a file is decided before its body is read (whatever type the body is declared
  as) and again after the malware scan: the session that sent it must still stand and the caller's roles are read
  afresh, so a sign-out, a deactivation or a role removed while the scanner has the file leaves nothing stored. A
  saved message brought into correspondence is now placed by the same two rules. Withholding attachments from a Unit
  Instance (John's "Per instance") still stops new files only.
- **Validation on the server:** size and count limits; the type must be allowed, the filename's extension must agree
  and the content must prove it. PDF 2.0 is accepted; a CSV that a machine with a spreadsheet program sends under that
  program's type is accepted as the CSV it is; text holding control characters (C0 or C1) is refused; a filename loses
  hidden and direction-override characters, keeps its extension when shortened, and is decoded once, so a name with a
  literal `%20` keeps it. Downloads are always downloads, with `nosniff` and a sandboxed content policy.
- **Audit:** adding, correcting (`update_attachment`, new), removing and anyone else's opening of a file are recorded
  by the file's id, with the Marine as subject; never the filename or description. A file the malware scanner rejects
  is recorded by what the scanner found, not by its name, on a record, in an import (a file inside an archive by its
  position and the import's id) and, new here, for a saved message.
- **Exports and imports:** the personal export, `attachments.csv` and the single-record export carry type, description
  and who added a file by name. An import brings type and description back where they are valid; the importer is the
  uploader. A file keeps both when its entry moves to another record type and back. A person's export still carries
  every file they added; for one on somebody else's record it says what the file is only while they can open that
  record.
- **Retention:** anonymizing a record now deletes its files, which would otherwise still name the Marine. That
  includes files left on records an earlier run anonymized, and files on tasks and projects, whose clock anonymizing
  restarts: the next anonymize run a Unit Manager applies removes them, the preview counts them first, and the run's
  line in Disposition history and its audit entry state the count. Holds still win: a held Marine's records and files, the files a held person
  added to anyone's record, and the files of an entry whose history a hold keeps all stay until the hold is released.
- **In the app:** the training dialog's panel is Evidence, with Add evidence, Edit details and a confirmed Remove; the
  training list has an Evidence column; a leader opens a Marine's shared training, and its evidence, from the Marine's
  page. The other record types keep the Files panel and gain who added each file, when, and the confirmation.
- **Defaults John can change** are listed in ADR-0025: whoever can open a training can open its evidence; whoever may
  edit it changes its evidence; file types stay PDF, JPEG, PNG, TXT and CSV; evidence types are training's only; the
  importer becomes the uploader; anonymizing removes files.
- **Not done:** Office formats; a separate permission to view evidence; descriptions on the activity page's own
  attachment panel; training requirements and compliance reporting. The destroy disposition is unchanged and removes
  every file with its record, a held uploader's included.

## What changed (2026-11-10: duty review, permissions and approved points)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Duty is reviewed, and counts only once approved, at its approved points
([ADR-0024](engineering/ADR/0024-duty-review-permissions-scoring.md), migration 032).

- **Submit, then approve, return or reject.** Recording a duty submits it. A reviewer in its unit approves it, returns
  it for correction with a reason, or rejects it with a reason. A returned duty is corrected by whoever may correct it,
  and saving the correction sends it back; it can also be sent back as it is. A reviewer reopens a decision with a
  reason, which is how a wrong one is corrected: a decided duty is still refused every edit. Each decision is for the
  duty as the reviewer saw it (its version), so two reviewers never decide the same duty twice.
- **Calculated points and approved points are apart.** Calculated points are what the duty's scoring version gave it
  and are never changed by a review. Approved points are what count. Approval at the calculated points copies them;
  anything else is an override, at approval or afterwards, and takes its own permission and a reason, kept on the duty
  with who set it and when. Setting them back withdraws the override.
- **Three permissions.** Review duty (approve, return, reject, reopen), Override duty points, and Approve own duty.
  Each works only with View shared records in the duty's unit, held through the chain of command: a Vantage
  Administrator or a Unit Manager reviews nothing by that office. The standard SNCO and SNCOIC roles review, and the
  SNCOIC may override; migration 032 gives the same to the standard roles already in each unit that could already do
  that work, and to no role a unit made itself. Viewing, recording for others, duty types, scoring and export keep the
  permissions they had.
- **Nobody decides their own duty, and self-approval is by named role only** (John, 2026-11-10: "role only"). Nobody
  returns, rejects, reopens or sets the points of their own duty, whatever they hold. Approving one's own duty, at its
  calculated points, takes a role that names Approve own duty. No standard role does, not even Unit Leader; full unit
  authority does not include it; and nobody gives it to themselves by any path (a role granted to oneself, a
  permission added to a role one holds, a role raised to reach the units beneath, one's own join code or invitation).
  A role names it when the role is made and never afterwards, and it counts only from a role someone else granted,
  never the default or Unit Leader role.
- **No review ever rescores.** Approval copies the stored score. A scoring version published later changes nothing
  already recorded, calculated or approved, and the upgrade changes no duty.
- **Every decision is kept.** `duty_reviews` holds each decision, change of points and resubmission with who, when,
  the reason and the points, and is never rewritten. Each is audited without its reason, and the Marine, whoever
  recorded the duty and the reviewer it concerns are told by its type and day only.
- **Where it shows.** Records → Duty shows calculated and approved points side by side and totals what counts; To
  review lists the duty waiting for the reader, longest-waiting first, never their own. A duty opens with the
  decisions open to its reader and its review history; a Marine's page offers the same. The Duty report gains Approved
  points and an Override column, and ranks the by-Marine tally by what counts. The role editors list the three
  permissions under Duty.
- **Imports, exports, moves and retention.** A file never brings a review in, and an import's undo never puts one
  back. Exports carry approved points beside calculated ones, and one's own copy carries the review history by name. A
  reviewed duty does not leave its Unit Instance and cannot be moved back to an activity. Anonymizing a duty redacts
  every reason and closes it to review; destroying it destroys its history.
- **Found in review and fixed, each with a test that fails without the fix.** A leader above a unit who was not a
  member of it could add Approve own duty to its default role and then join by their own join code; closed by the two
  rules above. The retention notice typed as a duty's words closed that duty to review; it is now refused. The history
  line of a correction held the score from before the correction. An approved duty with a reviewer's note was labelled
  as rejected. Enter pressed twice in a decision's dialog sent it twice.

## What changed (2026-11-09: duty records)

**Partial.** Merged in #67; HawkScan not run (no key); CI disregarded on John's word.

Duty is a record of its own ([ADR-0023](engineering/ADR/0023-duty-records.md), migration 031).

- **Records → Duty** (`/record/duty`). A Marine records each duty they stood: the unit, one of its Unit Instance's
  duty types, an optional title and location, the start and end day and time, the conditions only they can say
  (holiday, short notice, extended, consecutive), and notes. Before anything is sent the form shows what Vantage will
  record: hours, duty days, overnight, more than a day, weekend, and the points under the version of its first day.
  Files, comments, lineage, a record download, import and export work as they do for every record.
- **Worked out and scored by the server.** Length, conditions, scoring version, calculated points and how they were
  worked out are the server's, never the request's or a file's. A duty is scored once, under the version in force on
  its first day, and keeps it; it is scored again only when its days, times, type, claimed conditions or unit
  change. With no version in force it has no points and says so, and a configuration file cannot load versions that
  would reach back over it.
- **Submitted for review.** Every duty starts submitted (pending). Approving, returning, rejecting and approved points
  came with Task 18 (above); the review columns are in place, held together by CHECKs, and an approved or rejected duty
  is refused any change, delete, move or undo.
- **Recorded for a Marine.** A leader who counsels a Marine records duty for them from the Marine's page (Record duty,
  and a Duty tab). The Marine is told, sees who recorded it, and cannot change it; the leader and a records manager
  can.
- **Always shared with its unit, inside its Unit Instance.** Duty has no private form. One's own duty goes in a unit
  one serves in. Triggers keep a duty, its type and its scoring version in one Unit Instance; the form offers only
  the caller's own instance's types; a move carries nobody else's comments or files into another instance.
- **Activities that were duty.** Records → Duty lists the person's activities that read like duty they stood (DNCO,
  SAF, fire watch, working party…, not building a roster). Record as duty opens the form filled from the activity and
  moves it, with its files, comments and lineage, and Undo puts it back. Keep as activity stops the suggestion.
  Nothing moves on its own (John's Task 9 decision).
- **Where it shows.** The timeline has a Duty source; the personnel record counts duty records (no longer Operations
  activities); the Duty report lists the duty stood in the period with hours, points, version and status, and by
  Marine where the reader may see that; the retention clock starts at its end day and anonymizing keeps its type,
  times, length and score; every column is in the privacy inventory. A Duty sheet or CSV imports as duty, its type
  matched by code or name in the importer's own instance.
- **Fixed on the way:** a sheet with an Hours column no longer reads as both training and duty and falls back to
  Activities (export-only columns never count when a sheet is routed by its headers).
- **Found in review and fixed:** a form save of a weekend or overnight duty no longer scores it again; own duty in a
  unit only inherited Counsel reaches is refused; an activity in no unit no longer carries others' comments into
  another instance's duty; the Duty report about oneself or a Marine leaves out why a version changed and who
  published it; an import refreshes the Duty page; a duty row with a retired type is corrected at its Duty Type; the
  form keeps the unit read-only for anyone but its Marine; Edit shows only where a save can succeed; an emptied view
  of the Duty page falls back to one's own duty. A second check of those fixes found five more, also fixed: an
  import's undo keeps one's own duty in a unit one serves in; a sheet updating a duty compares its conditions as
  claims, reports a retired type at its Duty Type, and finds the type in the instance it moves to; and the Duty report
  about oneself gives each Unit Instance's own scoring. A third check found four gaps in those, also fixed: a sheet
  row naming a unit one does not serve in never searches that instance's types; the report shows only the scoring of
  instances one serves in now, and none to someone who serves in none; and another instance's workbook sheets name
  it. An automated review then found four more, also fixed: a list holding an anonymized duty named its Marine when a
  later duty of theirs was on the same list, and so did the unit's Duty report and its by-Marine tally, and an export
  named its recorder and reviewer; and conditions cleared on an import's review blocked the row. A fourth check found
  two more, also fixed: a row for a duty in an instance one has left still searched that instance's types, and a
  suspended instance counted as one served in. A fifth found two more, also fixed: a correction on the review that
  still did not read was dropped, so the row read as unchanged or gave the schema's words, where it now names the bad
  value at its field; and a unit report whose duty in the period was all anonymized showed an empty tally saying no
  duty was stood, where it now shows none. A sixth found one more, also fixed: an imported copy of a duty a leader
  recorded still named that leader as its source once anonymized.
- **Tests:** `tests/server/dutyRecords.test.ts` (21), a migration 031 test, `tests/browser/46-duty.spec.ts` (2), and
  the record architecture, import and information architecture tests updated for duty's own store.
- **Left to other Tasks:** approvals, approved points, overrides and duty permissions (18); duty swaps and
  availability; a duty dataset in the Custom report; demo duty.

## What changed (2026-11-02: the automatic case diagnoser)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

Every financial case is diagnosed by rules, with no AI, the moment it is imported, and again each time it is read
([ADR-0022](engineering/ADR/0022-case-diagnoser.md), migration 030).

- **The diagnosis** (the case page, under the figures): issue type, probable cause, missing information, research
  needed, systems to inspect, calculations, corrective action, approvals, verification and resolution criteria, in
  that order. Every statement is a Known fact (with the file, row and column, or who recorded it), a Derived value
  (with the arithmetic), a Recommendation (with its source, rank and citation), an Unknown (a blank or a dash is never
  zero) or a Human decision required.
- **Sources in order.** Official policy, official system guidance, the command's approved SOP, a validated SME
  workflow, the FMRAC training reference, a validated past case, the unvalidated SME walkthrough, then inference. Each
  diagnosis lists them, says which it used, and says when nothing is on file. A reading from words alone is inference,
  and nothing else is built on it.
- **Guidance on file.** Unit Managers put the command's approved SOPs and validated SME workflows on file (console →
  Case guidance); Vantage Administrators put official policy and system guidance on file for every Unit Instance (admin
  console → Official guidance). Each is cited, never edited (a new wording retires the old), retired with a reason,
  and audited.
- **Validated examples.** A unit leader who did not resolve a resolved, verified case, with a decided cause, holds it up
  as an example. The next case of the same kind offers it, only to readers who may open it. It is withdrawn with a
  reason.
- **Everywhere a case is read.** The queue says what a case without a procedure reads as. The import preview says what
  the new rows read as before anything is written. The unit's error reports add what they say about the case, for
  readers of those reports.
- **AI stays optional.** The case brief is given the rule diagnosis and told to keep every label and source and to call
  anything it adds inference; the page says the brief ranks last.
- **Review fixes.** A procedure an import chose from the words on a row alone is a lead until a person confirms it on the
  case (Confirm the issue type) or applies another. A case marked resolved without a resolution in Vantage is not asked
  to be resolved again, and nothing shows its resolution as verified. A calculation the decided cause rules out is not
  offered. A new wording of guidance takes effect no later than the one it replaces would. An import with a procedure
  no longer fails on a row that comes in closed: that row takes no procedure.
- **Decided by John (2026-11-02):** Vantage Administrators put official policy and system guidance on file, service-wide.

## What changed (2026-10-29: financial error reports)

**Partial.** In review; HawkScan not run (no key); CI disregarded on John's word.

A unit files the ULO, OCMT, UMT, invoices-on-hold and sync-error reports it is sent, each kept as it stood on its day,
and compares them report to report ([ADR-0021](engineering/ADR/0021-financial-error-reports.md), migration 029).

- **Kinds of report.** Each Unit Instance keeps its own in the Unit Manager console (Error reports): the standard five
  are given the first time, and Unit Managers add, retire and restore their own. They travel in the configuration file.
- **Filing** (Work → Error reports → File a report). Upload a CSV or workbook through the intake's own checks, choose
  the sheet, the column that identifies an error (or two), what each other column holds, and which statuses mean
  closed. A preview shows what will be filed and what changed since the report before; nothing is written until it is
  filed. The next report of the kind starts set up as the last one was. The same file twice, or two reports for one
  day, is refused.
- **Kept as filed.** A filed report and its rows never change and are never deleted, in the database itself. One filed
  in error is withdrawn with a reason: kept, shown as withdrawn, and in no comparison.
- **The comparison.** Any two reports of a series: new, still open, reopened, resolved; amount, owner and status
  changed; open count and value, resolution rate, value resolved, resolved a week, days to resolve, average age,
  oldest, recurring and persistent; by error type, by unit or office, and by Marine; and the trend of the series.
- **Every figure opens its rows**, and so does every line of a group: the file and row each came from, every column it
  carried, its amount then and now, its age and how it was found, and its case in the queue when there is one.
- **Printing and files.** The report library's Error report comparison (Financial work) prints it and takes it as
  PDF, CSV, workbook or JSON, under Task 14's rules.
- **Who may do what.** Reading needs the unit's shared records; filing and withdrawing also need posting its work, and
  stop where Vantage has withheld intake from the Unit Instance; figures by Marine need member detail; files need the
  export permission. Every read, filing and withdrawal is audited. Filing never creates or changes a case.
- **From the review.** A leader can file for a team beneath theirs that they do not belong to. The overview lists only
  the units beneath whose records the reader may see. A row links only to a case from the same report. No response
  names the Marine an owner matched to a reader who may not see it. A series whose every report was withdrawn still
  shows its history. The heading row is chosen from the rows shown.

## What changed (2026-10-29: reports and printable output)

**Partial.** Merged in #62, with the fixes from its review in a second PR; HawkScan not run (no key); CI disregarded
on John's word.

Eleven reports, each one document drawn the same way on screen, on paper and in every file
([ADR-0020](engineering/ADR/0020-reports-printable-output.md)).

- **The reports.** Individual performance, Activity, Training, Unit performance, Leadership, Personnel, Workload, Duty,
  Financial KPI, Error report and Custom, each built from the code that already computes its figures. Training now
  reads the unit's training requirements: met, due soon, past due or no record, from shared records only. Financial
  KPI and the error report read the unit's shared cases. Duty shows the duty types and the scoring version in force,
  and says duty records begin with Task 17. Custom picks a dataset, its columns, grouping and order; a counseling is
  listed by its date, type and counselor, never its words.
- **The document.** Every report carries its title, whom it is about, the unit, the period, when and by whom it was
  generated, every filter in force and the handling line. A rolling period shows it ending today.
- **Who sees what.** Yourself always; a Marine where you may open their records, only what they shared, never across
  Unit Instances; a unit with its shared-records role there. Figures by Marine need member detail, and any file of
  someone else's report needs the export permission. Every report about someone else is audited when it is viewed,
  printed or filed.
- **Formats.** PDF by PDFKit (the handling line on every page, table headers again after each break, cells that wrap
  and are never cut, landscape past eight columns), CSV, an Excel workbook with an About sheet, and the JSON document.
- **Printing.** `/reports/print` prints the report without the app around it: Letter paper, the handling line and
  report name on every page, table headers repeated, rows never split, landscape for a wide table, the buttons never
  printed.
- **Report library** (Reports & Analytics). Choose a report, whom it is about and its filters; print it, take the files
  you may, and save the choices (migration 028, `report_definitions`: choices, never data; private or shared with a
  unit, and a shared one names no Marine). The unit dashboard, workload, roster and Analysis link to their report.
- **Handling line.** Vantage Administrators set it in the console's Identity panel; it defaults to "Working paper".
  The wording MCEN requires is MCEN's to give.
- **Fixed after review.** A report run again reads afresh; a Marine's report keeps the unit it was opened for; custom
  totals count only value types that count toward a total; a case found not to apply is closed from that day; a very
  tall PDF cell is shortened rather than split over pages; grouping a large report is linear.
- **Left to other Tasks:** duty records (17) and scoring (18) fill the Duty report; financial error snapshots (15);
  one set of analytics components (21).

## What changed (2026-10-28: import, export, download and restore)

**Partial.** Not merged; HawkScan not run (no key); CI disregarded on John's word.

Every category of a person's record goes out and comes back as what it is, through a review that writes nothing until
the person imports ([ADR-0019](engineering/ADR/0019-import-export-restore.md)).

- **Export.** Your data exports everything (ZIP, JSON, now Excel) or the categories chosen (Excel with a sheet each,
  JSON, ZIP, or one category as CSV). Training, Awards and Counseling export their own. A record downloads from its page
  as JSON, a CSV row that imports back, or a ZIP with its files, under the same read rule as the page, audited.
- **Import** (`/api/me/imports`, migration 027). A Vantage export (JSON or ZIP, personal or one record), an Excel
  workbook or a CSV. Each sheet is routed by its name, a CSV by its file name, else a Record Type column, else its
  headers; the person can change the type and each column. The review is the import run through the form's own writes
  and rolled back: each row shows what it is, where it goes, duplicates and problems. Corrections, "import as", rows
  left out, who sees them, the profile (fill, replace, leave) and files are the person's. The import is one
  transaction, stopped if the counts changed since the review; results are kept; undo once.
- **Never flattened.** Awards stay awards, courses training, counselings counselings. A log entry that reads like an
  award is offered as one, never moved for its owner. Duty rows are listed and never become Activities.
- **Boundaries.** Only the importer's account is written; ids in a file never name a record here; a record the
  importer may not place in a unit comes in private; a Vantage export already here is never overwritten; another
  person's import is 404; backups and other Vantage files are refused. Files are scanned one by one.
- **Restore.** A person restores by importing their own export, here or in another Vantage. The unit configuration
  file now carries duty scoring versions, loaded only into a Unit Instance without its own.
- **Proven.** A representative account (readiness, career plan and steps, every record type, a ranged FM work activity
  with its file, evidence link and project, PME with its dates, an ongoing certification, an award in submission with
  its period, a leader's recommendation and counseling) exported and imported into a clean Vantage comes back the same,
  types, dates, approval states and links intact, and a second import adds nothing. Duty scoring versions round-trip
  through the unit configuration file. Workbook routing, volunteer service and duty rows are tested on their own.
- **Decided:** counselings and award recommendations others wrote come in as the Marine's own copies, labelled with
  their author. John chose "Marine's own copies" on the decision card (2026-10-28), over read-only copies or leaving
  them out. Duty records are Task 17's.

## What changed (2026-10-24: record timeframes)

**Partial.** Not merged; HawkScan not run (no key); CI disregarded on John's word.

Records have a start, an end, optional times and "ongoing", and every report reads ranges by one rule
([ADR-0018](engineering/ADR/0018-record-timeframes.md)).

- **The fields.** Activities and training gain an end date, a start and end time (24-hour, shown as "0800") and
  Ongoing. Awards gain the start of the period they recognize; the award date stays the day it was given. Goals,
  projects, assignments and responsibilities keep the two days they had. Counselings and tasks keep one date.
- **Never ends before it starts.** The forms mark the field, the server refuses with 400 and an error per field, and
  database triggers (migration 026) refuse every other writer on all seven record types. Rows already out of order are
  kept, counted in `meta.timeframe_violations` and shown in the console's migration status; changing their dates asks
  for them in order.
- **One rule for periods.** A record is in a period when any day of it is (an award by its date), counted once per
  report, in the first month of the window it touches. Record lists, JEPES and FITREP inputs, analysis and its PDF,
  metrics, the dashboard, the progress delta, the digest, the AI context, the timeline and the CSV export all use it.
  John chose "every period it touches" on the decision card (2026-10-24), over counting by start or by end.
- **Around it.** Retention runs from a record's end and never for an ongoing one. Moves carry the range. CSV import
  and export of activities have End Date, Start Time, End Time and Ongoing ("Present"). Archives from before 026 load
  with the new columns at their defaults.
- **Pages.** Activity and training forms have start and end dates, "Add times" and an Ongoing switch; the award form a
  period start. Lists, cards, detail pages, the timeline, metric contributors and the import preview show the range.
- **Left to other Tasks:** duty records take the same registry (17); an index for overlap queries (25).

## What changed (2026-10-22: personnel management)

**Partial.** Not merged; HawkScan not run (no key); CI disregarded on John's word.

Personnel is a structured record per Marine, its history kept by the database whoever changes it, changed one Marine
at a time or many at once ([ADR-0017](engineering/ADR/0017-personnel-records.md)).

- **The record.** Rank, grade, MOS and EAS from the account; each assignment's unit, primary or secondary, billet,
  and start and end dates; their team (the deepest unit they belong to); supervisor and check-in date per Unit
  Instance; the leadership chain (supervisors upward, then the seated leaders of their unit and above); functional
  responsibilities; Vantage roles; account status; and counts of training, education, awards, counseling, duty,
  activities, goals and open tasks, linked to the tabs that show them.
- **Migration 024.** `unit_members` gains `billet_id`, `assignment_start` and `assignment_end`; new tables
  `personnel_records`, `personnel_responsibilities` and `personnel_events`. Memberships whose billet title names
  exactly one active billet of their Unit Instance are linked to it. Triggers write personnel history; boundary
  triggers keep billets, responsibilities and supervisors inside their Unit Instance. The instance archive carries
  the new tables.
- **Who reads what.** Anyone who sees a Marine on a roster opens their personnel record; account status and history
  go to those who manage them and the Marine; record counts only with record access. A Unit Manager now has the
  roster and corrects a rank without opening any record. Opening another Marine's record is audited
  (`view_personnel`).
- **Who changes what.** Manage members in the Marine's unit, above them there; never one's own. The leader's profile
  correction honours the personnel feed's fields, as the Marine's own edit does.
- **Bulk.** Supervisor, check-in, assignment start or end, billet, a responsibility, or a move, for up to 200 Marines:
  previewed, then all or nothing, each row audited as its single change and the whole as `personnel_bulk`.
- **Pages.** Personnel → Roster rebuilt (filters, search, selection, bulk bar, a list on phones); a Marine's page
  opens on a Personnel tab; Settings links to your own record.
- **Leaving.** The last membership in a Unit Instance ending ends the record there: supervisor, check-in,
  responsibilities, and the supervision of others.
- **Left to other Tasks:** personnel CSV import and export (13), duty records (17), role-change history beyond the
  audit trail.

## What changed (2026-10-19: information architecture)

**Partial.** Merged in #55 (`65ed79c`), with a follow-up for what the last review found; HawkScan not run (no key);
CI disregarded on John's word.

The menu is the specification's top-level structure, every page is named as the menu names it, one action has one
name, and Help answers where everything is
([ADR-0016](engineering/ADR/0016-information-architecture.md), [IA](product/INFORMATION_ARCHITECTURE.md)).

- **Menu.** Today, Work, Records, Personnel, Training & Development, Reports & Analytics and Administration, with
  Help and Settings at the foot. Awards and Counseling are under Records; Training, the career plan, Goals,
  Readiness and MARADMINs under Training & Development; Reference under Work; the unit dashboard under Reports &
  Analytics; invitations, roles, units, the access log and both consoles under Administration. Knowledge is gone.
- **Addresses did not move.** `groupFor` resolves by page, so `/career/awards` is Records → Awards. Old addresses
  redirect as before. Shortcuts keep their letters; C opens Training & Development → Training (it opened the
  career plan), A is new (Administration) and K is retired.
- **Names.** A page's heading is its menu label and its eyebrow its group (`usePlace`). Sentences that name a place
  use `placeName` ("Records → Awards") instead of "under Career".
- **Actions.** Log activity; New activity, New award, New training, New counseling, New goal, New report; Import
  activities, Import work; Export activities, Export analysis PDF, Export JEPES input PDF, and Export CSV and JSON on
  the audit trail. ⌘K carries the imports and exports.
- **Help.** The field guide opens with Find your way: the twelve questions of the UX definition of done, each linked
  to the pages that answer it for this person. Duty is answered as an activity filed under Operations until Task 17.
  Help's keyboard line and the shortcuts dialog list only the pages this person can open.
- **Activities.** Search, period and layout stay; the other filters fold behind Filters with a count, and open
  when a link sets one.
- **Rail.** Long labels wrap instead of being cut short; a console link carries an outward arrow, in the rail and in
  a group's strip. One item is marked as the page you are on; a collapsed rail's group icon is marked as the group
  you are in. A goal, task or project opened from a notification sits with its list.
- **No server, API, permission or schema change; no migration.**
- **Left to other Tasks:** Personnel pages (11), import and export (13), reports (14), duty (17), Packages and
  Analysis overlap (14, 21), drafts (23), performance and responsive pass (25), tutorials (26).

## What changed (2026-10-18: core record architecture)

**Partial.** Not merged; HawkScan not run; CI not considered.

Each kind of record keeps its own store, named in one registry. Quick Log steers awards and training to their own
records, and a Marine moves a misfiled entry there with its lineage, and back
([ADR-0015](engineering/ADR/0015-core-record-architecture.md)).

- **Record kinds.** `shared/recordKinds.ts` names, for every concept in the specification's domain model, its
  store, who writes it, who may correct it and which outside system holds the official copy. Duty (Task 17) and
  financial error snapshots (Task 15) are listed with no store yet.
- **Activities are work.** A conservative reading of an entry's words says when it reads like an award received or
  training completed, and leaves alone work done for others, such as drafting awards or teaching a class. Quick Log
  and the New entry form offer to save such an entry as an award or training, "Keep as activity" is remembered, and
  the CSV import counts the rows it put in that read that way.
- **Moving an entry.** Its owner moves an entry between Activities, Awards and Training, and back. One transaction
  carries its files and comments and keeps the row as it stood in `record_lineage`. The move is audited at both
  ends (`record_moved`, `record_move_undone`) and can be undone. Among the refusals: someone else's entry, a frozen
  one, an activity drawn from a financial case, an award a leader recorded, and one a legal hold covers. Readers of
  an entry see that it moved; what it said before is its owner's. Career shows the files an award or a course holds.
- **Entries that may belong elsewhere.** Activities lists the person's entries that read like an award or training.
  Each is moved or kept as an activity, and a kept one is not suggested again.
- **Award ownership.** An award keeps who recorded it. A leader's recommendation is no longer its subject's to edit,
  delete or move: its recorder changes it while it is shared with its unit and they hold Counsel members there, as
  do holders of Edit others' records. The Marine sees who recorded it, until a retention schedule anonymizes it.
- **Timeline.** **Record → Timeline** shows the person's activities, training, awards, counselings and goals reached,
  newest first, each opening its own record. It is read from each table when asked for and never stored.
- **Migration 023** adds `record_lineage`, `awards.recorded_by` (filled for older awards from their create entries)
  and `activities.kind_confirmed_at`. It moves nothing: John chose "Marine confirms" on the decision card
  (2026-10-17). Lineage is in the instance archive and the personal export, and goes with a destroyed or anonymized
  record unless a legal hold covers it.
- **Left to other Tasks:** duty records (17), financial error snapshots (15), semantic import (13).

## What changed (2026-10-15: MCEN operations)

Each Unit Instance's version, upgrades, health, backups and restores are tracked and shown, backups are kept
apart from data exports, and a restore is privileged and audited
([ADR-0014](engineering/ADR/0014-mcen-operations.md)).

- **Per Unit Instance.** **Instance operations** in the Vantage Administrator console lists every Unit Instance
  with its app and schema version, last upgrade and whether it kept its rows, health, backup freshness, last
  restore and any feature withheld from it. Its Unit Managers see theirs under **Operations** in the Unit Manager
  console, with the service's own checks as one status. `npm run operations-report` prints the same as JSON on
  the host (I-34).
- **Upgrades checked.** A start that migrates counts every table's rows, and each Unit Instance's, before and
  after. Rows lost that no migration declared, or a migration that fails, are recorded, audited in the platform
  trail and each affected Unit Instance's, and told to staff and the Lead Unit Managers. A Vantage Administrator
  marks one reviewed with a note. **Migration 022** adds `instance_feature_flags`; the upgrade, backup and
  restore histories live in `meta`.
- **Backups.** Each backup is recorded with the newest audit entry it holds and audited, and each Unit Instance
  shows whether the newest backup holds it and how much changed since.
- **Restore.** `npm run restore` is the only supported way: an active Lead Vantage Administrator authorizes it by
  username with a reason and an optional change record, the backup is checked, the replaced database is kept,
  everyone is signed out, and the restore is audited in every Unit Instance and told to its Lead Unit Managers.
  **Backup and restore → Restores** lists the account, authority and hold changes it undid. A database replaced by
  hand is detected at the next start from the lineage beside it, audited and shown on every Unit Instance's health
  (I-35, I-36).
- **Backups are not exports.** `shared/dataTransfer.ts` lists every data export and import, held to the routers by
  a test. **Backup and restore → Not backups: data exports** shows them; each import refuses a database file or the
  service archive, and the archive import refuses a data export.
- **Feature flags per Unit Instance.** Vantage Administrators can withhold file attachments or spreadsheet intake
  from one Unit Instance with a reason its Lead Unit Managers are told, and give it back. John chose "Per
  instance" on the decision card (2026-10-15); AI stays service-wide.

## What changed (2026-10-10: security, audit and least privilege)

The audit trail is categorised, append-only and anchored outside the server, and the findings Tasks 2 and 4 left
for this Task are closed ([ADR-0013](engineering/ADR/0013-security-audit-least-privilege.md)).

- **Audit categories.** Every action is user activity, unit administration or enterprise administration
  (`shared/auditCatalog.ts`), sealed into each entry's hash. Both audit trails filter by category, show it and
  export it. A test fails if anything writes an action the catalogue does not name.
- **Append-only.** The database refuses changing or removing an audit entry. Only the demo purge, an instance
  archive load into a fresh instance and `scripts/start-over.ts` lift the guard, each inside one transaction
  that restores it. **Migration 021** adds the category, the triggers, `email_log.org_id` and the
  `credential_approvals` table.
- **External anchor.** The chain's head goes into the trail, and so off the host, every day something was
  written. The platform audit page shows the head and the last anchor and checks a kept one; a failed check
  tells the Lead Vantage Administrators.
- **Coverage.** Failed sign-ins, refusals at the administration routes, counseling amendments by field,
  unit role edits by permission, new releases, schema migrations, owners named in configuration, revoked
  invitations and the person who restored an archive are now audited. Duty approvals and point overrides
  arrive with Tasks 17 and 18.
- **Second staff member for a takeover.** A temporary password, second-factor reset or CAC change on an account
  that holds authority needs another member of Vantage staff to approve it, used once within 24 hours. This is
  the recommended option on John's open decision card (INFRASTRUCTURE_QUESTIONS I-31).
- **Delivery log.** A unit's support queue sees only the account's own sign-in, reset and address-confirmation
  mail, with status and time.
- **Least privilege.** A unit's leader leads it only while a member, and leaving ends it. "Until proven" (John,
  2026-10-09): an account a Unit Manager created or invited gets no role that reads records, Unit Instance role
  or leadership from them until it signs in with its own CAC or the organization's sign-in. A **Separation of
  duties** page lists dual-hatted accounts. Console reads are limited per person.
- **Inventory and matrix.** `server/authz/privilegedRoutes.ts` lists every privileged route, held to the routers
  by a test that also refuses an ordinary member on each. [docs/security/ASVS.md](security/ASVS.md) maps Vantage
  to OWASP ASVS 5.0.0: V8 and V16 by requirement, the rest by section, with the gaps.
- **After review (2026-10-11).** Authority given up in the last 30 days counts for the two-person rule. A block
  on the staff member who changed an account's sign-in then giving it authority was built and removed on John's
  decision: reset-then-promote is audited and the Lead Unit Managers are told. "Until proven" covers the unit's
  default role and roles a move carries, and a unit the account founded first does not hide who opened it.
  Made-up addresses under a console's guard are one refusal in the trail. Every migration this build runs is audited. A roster restore gives back a
  leadership while the unit is unled. The ASVS matrix now counts a Level 3 shortfall against its section.
- **Open questions** I-30 (who keeps and compares the off-host copy), I-31 (whether MCEN names an approver for
  credential resets), I-32 (audit retention under append-only) and I-33 (the host's time source) are added to
  INFRASTRUCTURE_QUESTIONS.md.
- **Tests:** `tests/server/auditCatalog.test.ts`, `auditAppendOnly.test.ts`, `auditCoverage.test.ts`,
  `credentialApprovals.test.ts`, `leastPrivilege.test.ts`, `privilegedRoutes.test.ts`, a migration 021 test, and
  `tests/browser/34-audit-anchors.spec.ts`, `35-credential-approvals.spec.ts`, `36-separation-of-duties.spec.ts`.

## What changed (2026-10-09: Unit Manager console)

Unit Managers run their Unit Instance's structure and configuration from the console, within limits Vantage
sets for everyone ([ADR-0012](engineering/ADR/0012-unit-manager-console.md)).

- **Units and teams.** The units as a tree, teams (squads and fire teams) on their own, new units and teams,
  moving, archiving and naming leaders.
- **Billets.** A billet catalogue per unit or for the whole instance, and a roster of who fills each billet
  and which are vacant; assigning one updates the membership.
- **Unit roles.** Every unit's roles and holders in one place, with grants that may end on a date.
- **Duty.** Duty types, starting from the specification's list, and **versioned duty scoring**: fixed, per
  day, per hour or by length, with multipliers, published with the day it takes effect and a reason, never
  changed after, and withdrawable only before it takes effect (brought forward from Task 18 on John's
  decision). A calculator in the console shows what a version gives before it is published.
- **Training.** Requirements with a kind, course code, how often they recur and where they apply.
- **Work and reports.** How long a claim on the unit's work holds (now per Unit Instance) and the period
  reports open on (now used by Reports and Records when a person has not chosen one).
- **Imports and exports.** A roster CSV, the structure export, and a configuration file that exports and
  imports billets, duty types, requirements and settings, with a plan shown before anything changes.
- **Audit trail.** Filtered by words, action, unit and dates on the server, paged, and exported as CSV or
  JSON; each export is audited. The platform's trail and the instance's now share one query and one page.
- **Set by Vantage.** Settings shows the enterprise controls a Unit Manager cannot change.
- **New permission `org.config`**, held by Lead Unit Managers and Unit Managers. **Migration 020** adds the
  boundary triggers for the new configuration tables.
- **Tests:** `tests/server/unitManagerConsole.test.ts` (16), `tests/server/dutyScoring.test.ts` (6), a migration 020 test and
  `tests/browser/33-unit-manager-console.spec.ts` (axe on every new page, billets, duty and scoring,
  training, work settings, teams, the audit filter, a read-only Unit Auditor, tablet and phone widths).

## What changed (2026-10-08: Vantage Administrator console)

The Vantage Administrator console runs the service as an enterprise operation
([ADR-0011](engineering/ADR/0011-vantage-administrator-console-operations.md)).

- **Operations.** One health report, worst first: database size, free disk, schema, the audit chain and
  forwarding, backups, email, scheduled jobs, sign-in, maintenance and Unit Instances without a Lead
  Unit Manager. The Overview shows its worst. The same page shows the build and its release history,
  every migration with when it ran and under which version (migration history is now recorded), the
  backups and the scheduled jobs (each now tracked: runs, failures, the last error).
- **Backups are recorded.** A console download and `npm run backup` each record themselves in the
  database they copied. One older than `VANTAGE_BACKUP_MAX_AGE_HOURS` (a week) needs attention.
- **Sign-in health.** Each CRL's issuer and next update, each trusted CA's expiry, a live check of the
  organization sign-in provider, the lockout policy, second-factor coverage and the last day's sign-ins
  and refusals, as counts.
- **Feature flags.** The runtime switches with what the profile locks, what they need, the connection they
  open and who last changed them; the deployment's own flags beside them. Configuration changes are
  audited as before and after.
- **Controlled maintenance.** Its own permission (`platform.maintenance`), a reason to start, a message
  and expected end for everyone else (on every refused request and the sign-in page), a note to end,
  staff told each time, a banner on every console page, and a fixed list of audited database tasks.
  Compacting runs only during maintenance. Settings no longer switches maintenance.
- **Enterprise audit.** The platform trail is filtered and paged on the server and exported as CSV or
  JSON; each export is audited.
- **Visibility.** Recent email names recipients only to `platform.email`; who took a backup only to
  `platform.data` and `platform.audit`. No new read touches a record, and a test checks it.
- **Migration 019** indexes the audit trail by action.
- **`tests/server/adminConsole.test.ts`** (14 tests) and **`tests/browser/32-admin-console.spec.ts`**
  (axe on every new page, the maintenance flow as a Marine sees it, the audit filter and export).

## What changed (2026-10-08: Vantage Administrator and Unit Manager)

The roles are explicit and nobody elevates themselves ([ADR-0010](engineering/ADR/0010-vantage-administrator-and-unit-manager.md)).

- **Names.** Platform roles read Lead Vantage Administrator, Vantage Administrator, Vantage Support and
  Vantage Auditor. Unit Instance roles read Lead Unit Manager, Unit Manager, Records Officer and Unit
  Auditor. The unit permission `ADMINISTRATOR` reads "Full unit authority". The consoles are the Unit
  Manager console and the Vantage Administrator console. Stored keys, permission keys and paths are
  unchanged. `UNIT_MANAGER_ROLES`, `VANTAGE_ADMINISTRATOR_ROLES` and `ORG_STRUCTURE_GRANTS` in
  `shared/permissions.ts` name them for code.
- **Permissions decide.** What a Unit Instance permission confers in units is mapped one to one
  (`org.members`, `org.units`, `org.roles`), and removing a role holder asks for `org.owners`.
- **Scoped to membership.** A Unit Instance role confers nothing while its holder belongs to no unit of the
  instance (`seatedOrgRole`), and ends when they leave their last unit (audited `org_role_ended`), a
  roster separation included. The feed keeps the ended roles with the separated memberships and gives
  them back on restore (`org_role_restored`). Counts, notices and console sign-in count only members.
- **No self-elevation.** Nobody gives themselves, through Unit Instance authority, unit authority the
  chain of command has not given them: a role that reads records, or one that only makes units or
  manages members. Lead Unit Managers included (ADR-0006 allowed it with a notice). Nobody extends a
  unit role they hold. A Unit Manager cannot link a CAC to another role holder's account. A Vantage
  Administrator cannot name themselves a Lead Unit Manager, and `platform.orgs` no longer skips the
  self-service switch or its limit.
- **Removing role holders.** Taking someone else who holds a Unit Instance role out of their last unit
  needs a Lead Unit Manager, by removal or through the roster feed, which holds such separations back
  when someone else runs it. Nothing takes out the last Lead Unit Manager.
- **Unit Manager assignment** (John, 2026-10-08, answering I-27). Vantage Administrators add and remove
  Lead Unit Managers and Unit Managers in any Unit Instance, never themselves, members only, never the
  last Lead Unit Manager (`platform.managers`; **Unit Managers** on each Unit Instance in the Vantage
  Administrator console). The person and the instance's Lead Unit Managers are told; both audit trails
  record it.
- **Vantage support visibility.** A temporary password, second-factor reset, EDIPI correction,
  deactivation or reactivation is recorded in every Unit Instance the person belongs to, and told to its
  Lead Unit Managers when the person holds authority there. Preventing it with a second person is Task 7.
- **`tests/server/roleModel.test.ts`**: the role matrix for both catalogues, every self-elevation door,
  membership scoping, the roster feed's ending and restoring of roles, Unit Manager assignment, CAC
  links, account-support visibility and the last Lead Unit Manager.

## What changed (2026-10-08: one identity, unit membership history, CAC step-up)

Identity is separated from unit membership ([ADR-0009](engineering/ADR/0009-identity-and-unit-membership.md)).

- **One account for a whole career.** A Marine who transfers accepts the new command's invitation into
  the account they have (`POST /api/auth/invite/claim`, and an acceptance page at `/invite` for someone
  signed in). Their id, EDIPI and records stay put. Making a second account for an address that already
  has one is refused (`account_exists`). Leaders can now invite such an address.
- **Membership history.** Migration 018 adds `unit_membership_periods`, written by triggers on every
  membership change, with the reason and the actor added by the server. Each existing membership starts
  with one period. A move inside an instance reads as one transfer. The person sees all of their
  history; a leader sees the part in units of their own instance they can open, and the instance's managers
  its whole part (`GET /api/orgs/:orgId/members/:userId/history`).
  The history is in instance archives and in the personal export.
- **EDIPI proof.** Migration 018 adds `users.edipi_verified_at`, backfilled from card sign-ins under the
  EDIPI each account carries now, and set by card sign-in, card step-up, roster provisioning and a
  provider EDIPI claim. A proven EDIPI is changed only by Vantage support
  (`POST /api/platform/accounts/:userId/edipi`, and **CAC link** in the admin dashboard), with a reason.
  Every change ends the account's sessions and tells the person.
- **CAC step-up.** `POST /api/auth/cac/step-up` confirms a sensitive change with the card the account
  carries. The confirmation dialog offers password, card, or signing in again, according to
  `session.stepUp` on `/api/me`.
- **Card-only and provider-only deployments** now also refuse password resets, account creation from an
  invitation and the emailed sign-in details; card-only refuses the password step-up.
- **Shared accounts.** A Unit Instance can no longer unlock an account that serves elsewhere or runs the
  service, and only the instance holding a Marine's primary unit edits their profile, by hand or through
  its personnel feed. Signing an account out everywhere tells the person and leaves a
  `shared_account_notice` in every other instance's audit trail.
- **Test sign-in.** `VANTAGE_TEST=1` needs `NODE_ENV=test`, and the MCEN profile needs
  `NODE_ENV=production`. The admin dashboard's deployment posture lists the sign-in methods in force.
- **`tests/server/identityMembership.test.ts`**: 10 cases. The OIDC tests also check that a provider
  EDIPI claim proves the EDIPI.
- Open questions I-23 to I-26 are added to INFRASTRUCTURE_QUESTIONS.md. The residual risk is that the
  first link of a never-proven EDIPI is trusted to the person's own Unit Instance (I-25).

## What changed (2026-10-07: Unit Instance data isolation)

The Unit Instance is enforced as a backend security boundary ([ADR-0008](engineering/ADR/0008-unit-instance-data-isolation.md)).

- **Where two units meet, both must be in one Unit Instance.** Member moves, direct enrollment and the
  enrollment directory, the primary unit, project links on entries, tasks and queue items, re-placing
  another Marine's record, thread contacts and thread links, importing a shared upload, a report
  revision's citations, a report or export asked for against another Marine's unit, and linking an
  EDIPI. Refusals carry the code `cross_instance`. A comment or file goes with its record only within
  the instance it was added in.
- **Someone who serves in two Unit Instances** works in each with the authority they hold there, and
  carries nothing, and no reference to anything, from one into the other.
- **Migration 016** adds triggers that refuse, in the database, a change to a unit's organization and a
  cross-instance project link, thread contact or thread link, from both ends. It changes no row; links
  already across are counted into `meta.instance_boundary_violations`. An engine refusal reaches the
  client as a 403 `cross_instance` and is written to the audit trail. An instance archive restores the
  same way: links it brings across are kept and counted.
- **Migration 017** records on each attachment the unit its record sat in when it was added, as comments
  already do, and fills it for existing files from their record's unit. It changes no other row.
- **PostgreSQL row-level security** is evaluated and deferred to the PostgreSQL adapter, with the policy
  written down in ADR-0008 (SQLite has no RLS; triggers are the equivalent here).
- **`tests/server/unitIsolation.test.ts`** proves it: two Unit Instances, a Marine in each, a leader with
  authority in both, and 23 cases across personnel, records and ids, attachments, reports, exports,
  metrics, imports, correspondence, Report Studio, membership, identity, archives, the audit trail and
  the triggers. Ten of them prove the ways across that the code and security reviews found.
- Two behaviors changed: a leader who founds a top-level unit of their own can no longer enrol a Marine
  they lead elsewhere into it directly (that Marine joins by invitation or join code), and an
  organization can no longer link the EDIPI of an account that also serves in another Unit Instance or
  runs the service (it links its own with its CAC).
- Left for later Tasks, as ADR-0008 records: shared-account governance (Task 3), and append-only audit
  with an external anchor (Task 7).

## What changed (2026-10-07: MCEN target, Unit Instances, deployment profiles)

Production targets MCEN, not the public internet ([ADR-0007](engineering/ADR/0007-mcen-enterprise-deployment-and-unit-instances.md), [deploy-mcen.md](deploy-mcen.md)).

- **Deployment profiles.** `VANTAGE_DEPLOYMENT_PROFILE` is `mcen`, `legacy-public` or `development`.
  - `mcen` refuses the legacy site's public-internet services and serves no public site.
  - `mcen` defaults to the DoD consent banner, with self-registration and browser backups off.
  - `mcen` holds self-registration and self-service Unit Instances off at runtime.
  - Unset in production means `legacy-public`, with a warning, so the Render site keeps running.
- **Topology.** `VANTAGE_TOPOLOGY=dedicated` limits a deployment to one Unit Instance, enforced by a
  temporary trigger on the database connection.
- **Provisioning.** `npm run provision-instance` provisions a Unit Instance and its first Unit Manager
  from a manifest. It runs as a named Vantage Administrator, is idempotent, and is audited.
- **Outbound connections.** Every outbound connection is listed in the admin dashboard's overview, with
  how MCEN treats it.
- **Naming.** The admin dashboard, the owner console, server messages and permission labels say Unit
  Instance. API paths, tables, audit action names and the export format are unchanged.
- **Open questions.** I-13 to I-22 are added to INFRASTRUCTURE_QUESTIONS.md.

## What changed (2026-10-07: one central service, three tiers of authority, two consoles)

Vantage is no longer installed per command. It runs as one service for many commands ([ADR-0006](engineering/ADR/0006-centralized-tenancy-and-authority.md)).

**Tenancy.**
- Organizations are tenants (`organizations`, `units.org_id`). Triggers keep every new unit in its parent's organization, make a top-level unit found one, and refuse a move between organizations.
- The roster feed, retention schedules, holds, disposition runs and the audit trail carry their organization. Audit entries seal it into the hash only when set, so older entries still verify.
- Migration `015_organizations` converts a single-instance database in place: each top-level unit becomes an organization, former operators become platform owners, and each organization's owner is its top unit's leader (the former operators where it had none). An instance archive from before organizations is adopted the same way on import.

**Authority** (`shared/permissions.ts`, `server/authz/scope.ts`).
- Platform roles (owner, admin, support, auditor) replace the Instance Operator flag, which is no longer read.
- Organization roles (owner, admin, records, auditor) hold only the structural unit bits, never record reading. Organization owners and admins staff any role below Unit Leader. An admin cannot give themselves a role that reads records; an owner who does is reported to the other owners.
- Vantage access (`server/services/access.ts`) is the only way staff see inside an organization: requested with a reason, approved by an owner (or notify-only, by the organization's choice), read-only, at most 24 hours, revocable, audited in both trails.
- Unit and organization roles can end on a date. Scope ignores an expired grant at once; a sweep every minute removes it and audits the end.
- "Why can they?" (`server/services/explain.ts`) lists every source of a person's permissions in each unit.
- One organization's roster extract cannot change or separate an account that belongs only to another. Separation ends that organization's memberships (restorable on return) and deactivates the account only when it belongs nowhere else.
- Direct enrollment of an account the enroller does not already lead is refused for everyone; people join by invitation or join code.
- CAC and OIDC roster provisioning seat the new account in the organization whose roster lists it.

**Two consoles, two APIs.**
- The admin dashboard (`admin.html`, `/admin`, `/api/platform`) is for Vantage staff. The owner console (`/console/:orgId`, `/api/orgs/:orgId`) is for an organization's owners, administrators, records officers and auditors.
- Each API answers only on its own face's host. `VANTAGE_ADMIN_URL` gives the dashboard a host of its own, and old `/operator?tab=` links land on whichever console now holds the tab.
- `/api/admin` and the account actions under `/api/org/team` are gone. Account resets moved to `/api/platform/accounts`.

**Tests.**
- `tests/server/tenancy.test.ts` covers tenant isolation, the access flow (approve, revoke, notify mode, expiry), organization-role staffing and self-grants, time-bound roles, the explainer, a roster scoped to its own people, and support's limits.
- The 015 migration is tested from a legacy-shaped database.
- `hosts.test.ts` covers an admin dashboard with a host of its own.
- Browser specs cover both consoles and the redirects between them.
- Existing tests now seat people through join codes or the service layer, since direct enrollment needs consent.


## What changed (2026-10-05: cradle to grave)

**One Marine through the whole lifecycle** (`tests/server/lifecycle.test.ts`). The test takes one Marine through eight stages in the real application, each building on the last:
1. joins by code, and the personnel feed sets their rank;
2. claims and verifies a case and keeps the draft, and Quick Logs;
3. the lead sees the counts, not the private entry;
4. JEPES input is written in Appendix E's form;
5. the feed promotes them to Sgt, and the same entries become MRO worksheet input;
6. they leave the unit: held work is released, and the record stays theirs;
7. they export their record, and the feed separates them;
8. nothing is disposed of by default, and the audit chain verifies.

Writing it confirmed two behaviours:
- the Marine who verifies is credited with the verification, and whoever resolves is credited with the resolution;
- leaving a unit ends the Marine's sessions.

## What changed (2026-10-05: FITREP, and the two open data bugs)

**FITREP input, checked against the form and the MARADMINs.** marines.mil refused this environment, so MCO 1610.7B was not read directly. The form (NAVMC 10835), the A-PES MRO worksheet as reproduced in an NPS thesis, the NPS FITREP bulletin and MARADMINs 308/23, 634/23, 575/24, 630/24, 066/26 and 209/26 (on a verbatim mirror) were. What changed:
- **The worksheet's form.** FITREP input is the MRO worksheet's: a Section C draft for its major accomplishments block, and its PME/self-education and Other blocks beside it (`shared/writer/worksheet.ts`, on Analysis and in the PDF).
  - **Section C** is one list of dash bullets with no headings, as the NPS bulletin writes it. It is ordered by the section each line gives evidence for, D to H. The studio shows the section beside each group; Copy and the PDF leave it out.
  - **Routing.** On FITREP, PME completions and Volunteer Service entries go to their own blocks instead of spending Section C's characters. They can still be kept in Section C.
- **One reading of the fourteen attributes** (`shared/writer/attributes.ts`), from the verb and then the words that name an attribute:
  - JEPES command input or FITREPs written are Evaluations, so Section H;
  - a course is PME;
  - "checked on", welfare and barracks are Ensuring Well-Being;
  - decisions are Decision Making Ability; recommendations are Judgment;
  - "no-notice" and "48-hour window" add Effectiveness Under Stress.
  An untagged FITREP entry sits in its attribute's section. Readiness coverage is counted from the same reading, replacing a keyword list that disagreed with the draft. Attribute names are as the form prints them ("Ensuring Well-Being of Subordinates", "Professional Military Education (PME)").
- **Section H.** It was missing from the writer: a Sgt's entry tagged Evaluation Responsibilities was reported as untagged and filed by its verb. It is now an area of its own. Readiness quotes the form ("serving as a reporting official") and treats H as applying only then.
- **Advice corrected:**
  - **PME.** "Complete resident PME for your grade" was shown to everyone, including Marines whose distance PME was complete. Readiness now asks for PME status when it is blank. When status is none, it quotes the PME attribute's baseline from the form. For a Sgt with distance PME, it cites MARADMIN 630/24: the distance program plus Sergeants School or its seminar.
  - **Section references.** The outcome advice named Section I (the reporting senior's comments); it now names Section C.
  - **Fitness.** Fitness scores are placed in Section A, item 8.
  - **Empty sections.** Five near-identical "nothing tagged" cards became one. Missing attributes come with what evidence for each looks like (labelled coaching).
- **Reporting period end.** When it is blank, Readiness says how annual periods end. It offers the date only where a MARADMIN confirms it (active Capt, Maj, LtCol, E-9: 634/23). The other grades follow MCO 1610.7B Appendix A, which was seen only in an excerpt.
- **JEPES citations kept to JEPES.** On FITREP input, holds for annual training and earlier awards no longer cite MCO 1616.1. The AI draft prompt follows the same form.
- **The demo's section lead (SSgt Diaz) has a FITREP record**, so the FITREP side can be explored.
- **Smaller fixes.** Today's readiness reminders link straight to `/career/readiness`. The PDF names its sections in each order's terms.

**The two open data bugs from the audit, fixed** (`docs/AUDIT-2026-10-03.md`):
- **Separated on first sighting.** A personnel extract that lists someone for the first time, already Separated, now turns off the active account their EDIPI is on, within the mass-separation guard. Those accounts count as active before the extract, and a held row is not written, so the next extract raises it again.
- **One document number, two reports.** An import row whose report shares under half its columns with the matched case's report is refused, not written over that case. The preview says how to bring both in. A re-export of the same report with a column added still updates. The import wizard can now key a sheet by a second column.

**Types.** The import wizard and the roster console are typed; explicit `any` in the client went from 212 to 186. Typing the wizard found telemetry that always reported 0 unmapped columns (it read `.length` off a number).

## What changed (2026-10-04: the narrative writer)

The JEPES and FITREP narrative is written by a new engine, `shared/writer/` (design and sources: `docs/product/NARRATIVE_WRITER.md`). The old builder headlined each area with a generic "Processed N things", pasted titles in strength order and cut what did not fit. The writer:

- **Writes in the order's own form.** JEPES input is MCO 1616.1 Appendix E's billet accomplishments: under the three command input lines (Individual Character; MOS and/or Mission Accomplishment; Leadership), a dash, a past-tense verb, the number and the result, acronyms spelled out once. FITREP input is a Section C draft by section, at Section C's 1,232 characters (NPS bulletin), objective and without superlatives. Paragraph form stays one click away.
- **Reads each entry.**
  - Tense ("Reconciling" becomes "Reconciled") and word order ("14 ULOs reconciled" becomes "Reconciled 14 ULOs") are put right.
  - First person, filler and praise adverbs go.
  - A noun phrase gets a plain verb ("Brief to the CO" becomes "Delivered brief to the CO").
  - "Helped" stays "Helped": a stronger verb would change the claim.
  - The entries themselves are untouched.
- **Weighs, groups and plans.**
  - Each entry is scored, with reasons.
  - Every area with work gets its best sentence first.
  - Several plans are tried, and the one that says the most within the limit is kept.
  - The same work is totalled when it would not all fit, or would repeat.
  - Totals account for counted work left out.
  - Case-history credit appears in its own sentence: "Researched 39 documents (2-Way UMT); recorded 66 verified outcomes and resolved 33 cases."
- **Holds back what the order excludes.** Required annual training is set aside with the rule, and can be kept anyway.
- **Never writes the reporting chain's judgments.** It writes no rankings, recommendations or word pictures. The reviewer flags them if typed.
- **Reviews its own writing.** A 100-point grade (areas, outcomes, numbers, openings, length) and findings, each naming the entries that would fix it and what it rests on: an order (MCO 1616.1, NAVMC 10835), guidance (NPS bulletin, Marine Corps Gazette) or style. "Helped" is marked as a preference, because no order forbids it.

**Tested against real typing.** Messy entries from four MOSs (motor transport, admin, infantry, supply) and a harsher batch found real faults, all now fixed and covered by tests:
- **No invented claims.**
  - A title with no verb is never given one ("Completed working on…" claimed something unfinished).
  - Work in progress is held until it is done.
  - Unknown past tenses read as verbs ("Licensed 8 Marines", "Drove in the convoy").
  - A verbless title with the Marine's own classification becomes "Reconciled 30 ULOs … in support of FY26 year-end close".
- **No double counting.** The same entry logged twice (same words, numbers and day) counts once and is held as "looks logged twice".
- **Held back by rule.** Awards for a previous period are held (Appendix E). So are entries still saying "I" or ranking the Marine.
- **Weak lines don't fill a slot.** A line like "Responsible for the armory keys" no longer fills an area just to fill it; the reviewer asks for real work instead.
- **Typing cleaned up:**
  - shouting capitals are set in sentence case, keeping acronyms ("ULOs");
  - a second sentence is joined to the first;
  - "!!!" and emoji are removed; output is plain ASCII;
  - number words become numerals ("twelve MIPRs" → "12 MIPRs");
  - "my degree" reads "degree";
  - "with a 3.8 GPA";
  - an outcome that only repeats the title is dropped;
  - no "(1 Marine)".

**One phrasing everywhere.** Quick Log's preview, an entry's page and the Bullets tab now use the writer, and Quick Log coaches with the reviewer's own notes as you type. The notes come most useful first: what is held back and why, then the outcome, a vague word, a weak opening.

The **narrative studio** on Analysis writes live in the browser:
- **Explains every sentence:** select one to see its sources, score, attribute and why it made the cut.
- **Lets the Marine shape it:** Always keep or Leave out, Another wording (never changes a figure), Best fit/Full/Compact, Bullets/Paragraph, length, and spell-out.
- **Edits by hand,** with a live review as you type.
- **Keeps what was left out** in a Left out list, held entries included.
- **The PDF takes the same choices,** or the edited text.

The optional AI draft is instructed with the same rules.

## What changed (2026-10-04: everyday use)

- **No empty October.** Activities, the JEPES/FITREP input page, Today's outcomes, a Marine's page and the goal metric list opened on the fiscal year, so on 1 October every one of them read as if nobody had done anything. They open on a rolling twelve months ("Last 12 months", a new period everywhere), and a saved choice still wins.
- **A tab bar on phones.** Today, Work, a log button and the Record sit at the bottom where a thumb reaches, with everything else behind More. It steps aside while someone types and while the drawer is open, and toasts and the footer clear it. The header's log button is for wider screens now.
- **Filters that fold.** On a phone the Activities filters sit behind one Filters button with a count, instead of six menus before the first entry. "JEPES" and "FITREP" keep their capitals in every label.
- **Due dates in words.** "Due 07 Oct 26 · tomorrow", "1 day overdue", "in 4 days" on Today, the queue and every case row.
- **⌘K does things.** Switch theme, keyboard shortcuts, import activities from a CSV, and download your record as a PDF, ranked above the catch-all "log this" when they match what was typed.
- **Undo after delete.** Tasks, projects, goals, training, awards, counselings and an entry's own page offer Undo, as the activity list already did.
- **Smaller things.** A case page is titled "Work / Case" (it said "Vantage"), and Quick Log drops the word that introduced a date ("…in DAI on Sep 30" no longer leaves "…in DAI on").
- **The bar follows the role.** Somebody who leads a team gets Team in the tab bar where a Marine gets the Record; the Record stays under More.
- **Titles read whole on a phone.** Case and task rows put the due date under the title instead of beside it, and a title may take two lines before it is cut. The queue's "All open work · Open to claim · Mine · Overdue · Resolved" is one row that scrolls sideways.
- **The demo banner is one line on a phone** ("Demo · Marine | Section lead · Start over"), giving back about half the first screen it took on every page.
- **Packages explain themselves.** Beside the list, four steps say what a package is (choose the period, write against the records, save a revision that re-reads them, export what was reviewed), and each package says when it last changed.
- **Undo after logging.** "Activity logged." carries Undo for the slip of a thumb; the entry goes to the recycle bin like any other delete.
- **Cards that read like headings.** Today's outcome cards say "Dollars reconciled" and "Hours logged" instead of "Dollars, Reconciled" and "hours". A unit or value type an owner named keeps its own wording and case.
- **Reminders that say how many.** The record card read "readiness fields incomplete"; it now reads "3 readiness fields incomplete · rifle qualification · MCMAP belt · PFT".
- **Time zones by place.** Settings lists "New York · EDT" and "Okinawa / Tokyo · GMT+9" instead of raw zone names.
- **What's new, in the app and on the site.** The user menu, ⌘K and the version in the footer open a dated list of the changes a Marine would notice (`src/config/changes.ts`). A small dot on the avatar marks it until it has been read, for people who were here before the latest change. The same list is a public page, `/changes`, prerendered, in the sitemap, and linked from the site's menu and footer.
- **⌘K forgives apostrophes.** "what's new" typed with a straight apostrophe finds "What’s new".
- **The plain-language pages are checked like the rest.** Security, privacy, accessibility and what's new now run through axe in the browser suite, and their bulleted lists show their bullets again (the CSS reset had removed them).
- **Goals know their pace.** A goal that builds over its period (increase or decrease) says "Ahead of pace", "On pace" or "Behind pace" against the share of its period gone, within ten points, with a tick on its bar where an even pace would be; a behind goal's bar turns amber, on the Goals page and on Today. It says nothing in the first tenth of a period, after it ends, once it is met, or for a threshold (a PFT score) or a completion goal (`goalPace` in `shared/metricEngine.ts`). The countdown reads "30 days left" rather than "(30d left)", and the figures read "21 of 30 UMTs" and "60 of 100% complete" instead of repeating the unit.
- **Tasks say who.** A Marine without the roster saw "→ Assigned from Assigned" on a task their section lead set. Task rows now carry the setter's and holder's names (only on rows the reader can already open, and never their own), so it reads "from SSgt Diaz". Titles take two lines on a phone and due dates say "tomorrow" or "in 3 days".
- **Projects and stat cards.** A project opens from its title (the stray "Open" link is gone), counts read "2 of 5 tasks done" or "No tasks yet", and its due date says how close it is. Stat cards let a label and a hint take two lines, so three across a phone read "Training hours" and "Awards in progress" instead of "Training ho…".
- **Steadier timing tests.** One full server run failed once, straight after a production build, and did not fail again in five more full runs. The likeliest cause was the speed tests added in the audit, whose budgets (50–400 ms) were tight for a busy machine. Each now has 10–30 times its usual time and still fails on the slowdowns it guards against: the Quick Log test uses 20,000 figures (30 ms linear, seconds if quadratic).
- **The roster fits a phone.** On a phone the six-column table left a name two words wide and the controls off the screen; it is a list now (name, billet · MOS · team, roles, and the same controls). Each "Open" names whom it opens, for a screen reader.
- **Each Team page says what it is for.** Workload, Roster, Unit dashboard, Roles, Units and Access log each have their own one-line lede instead of the overview's paragraph; the privacy promise stays on the overview and the roster.
- **Age of open work, said exactly.** "One to four weeks" counted 7 to 30 days; the rows now read "Under 7 days", "7 to 30 days" and "Over 30 days", each with a bar for its share, over 30 days in amber.
- **One way to write a date.** Today's "Who holds what" read "since 2026-09-05", a package's heading "2026-07-07 to 2026-10-04", and award, counseling, access-log, conflict and entry-history times used the browser's own format ("9/18/2026, 9:31:02 AM"). All now read the way the rest of Vantage does ("05 Sep 26", "28 Sep 26 1432").
- **Smaller things.** Drafts with nothing in them use the full width and offer "Open my work"; the unit dashboard no longer says "the rest need a result written" at 100%.
- **Quick Log hears the outcome.** "…in DAI on Sep 30, all cleared on the next report" used to leave Result empty and the preview asking "so what?". A closing clause that says what came of the work (after a comma, semicolon or dash, opening with "resulting in", "which", "so", "saving", "clearing", "all", "each", "zero", "no" and the like) fills Result and leaves the title, while a list such as "for G-8, S-4 and S-1" stays put (`parseQuickLog`'s `result`).
- **A bullet says a figure once.** A title that already named its amount ("$48,250", "$1.2 million") got it again at the end ("…, $48,250.00."); the bullet now compares the title's figures by value.
- **An entry's gaps are one tap from the fix.** On an entry's page each gap ("No quantity (how many?)") opens Edit, and a missing area reads "Untagged" there as it does in the list (it said "Unassigned" on one and "Untagged" on the other).
- **Smaller things.** Activities' delete is a trash icon named for its entry ("Delete Cleared 4 2-Way UMTs…") instead of an anonymous "×", and the Career cards (training hours, awards, counselings) open their tabs.
- **The narrative's opening line makes sense.** The JEPES/FITREP narrative opened "MISSION: Processed 10 km, 6 hours and 4 UMTs valued at $6K." Its headline now counts work products only ("Processed 4 UMTs valued at $6K."); a hike's kilometres, points and percentages are left to the sentences about those entries, and hours appear only when nothing countable was logged ("Completed 3 documented actions over 22 hours."). The PDF uses the same text.
- **Each package section says what it wants.** Every section's empty box said "Write what changed because of the work, in the units it was measured in.", Leadership and Individual character included. Mission, Leadership, Character, Intellect and Wisdom, and Evaluation responsibilities each have their own prompt.
- **⌘K's search box has no stray outline.** The global focus ring drew a hard rectangle into the palette's top edge; the caret and the highlighted result already show where focus is.

## What changed (2026-10-03 audit and upgrade)

A second outside review, of the live site and the code, found two high-severity security problems and fixed them:
an unauthenticated request that could freeze the server (an exponential password-policy pattern), and a goal "measured
across the unit" that let a member read entries they could not open. It also fixed four denial-of-service and
disclosure issues (workbook reader, email sanitizer, lockout name disclosure, rate limits behind Cloudflare), more
than twenty correctness bugs (among them FITREP packages losing every Quick Log entry, roster sync deactivating people
for good, Quick Log dating "Sep 30" as today), and the live site's broken pages. The public site gained security,
privacy and accessibility pages, `security.txt`, a hero and a "built for your role" section aimed at the Marines it is
for, and a real footer. Details, verification and what is left for the owner: `docs/AUDIT-2026-10-03.md`.

## What changed (2026-10-02 audit)

An outside review of the code, the running demo and the security model found the issues below; each is fixed
with a test unless noted.

**Bugs.** A workbook that understated its sizes expanded past its limit (239 KB to 240 MB); the real expanded
size is now charged. A case history whose seals were removed read as "unsealed" and passed the check; it now reads
as broken, and the check covers every case. The Record, contribution history and team workload treated local days
as UTC days, so work done after 8pm Eastern dropped out of today (and the test suite failed every evening); windows
now span the instants their days really cover. nodemailer carried five high-severity advisories; it is on 10.0.13.

**Accreditation controls.** 15-minute idle sessions (10 for owners) that a background poll cannot keep alive, with a
warning before sign-out; a lockout after three failures kept in the database; PBKDF2-HMAC-SHA256 password hashing
with scrypt hashes replaced at sign-in; the DoD Notice and Consent Banner, enforced on the server
(`VANTAGE_CONSENT_BANNER=dod`); CRL checking for direct-mode CAC, failing closed; clamd scanning of every upload
(attachments and email too), optionally refusing what could not be scanned; audit records sent off the host to a
syslog collector as they are committed; a rotatable `VANTAGE_SECRET`; browser backups that can be turned off and
that notify every other owner, plus `npm run backup` on the server; direct mail never connecting to private
addresses. See `docs/security.md` and `docs/operations.md`.

**Daily use.** ⌘K finds cases by document number; a Marine's Today opens on their own work; the queue shows cents,
whole titles, and overdue items with an Overdue filter; one date style throughout, with full timestamps in case
history; per-person time zones; the theme follows the device; shorter page headers; scroll cues on tab strips; and a
demo whose team view, Reports and Owner console show something.

**Engineering.** CI gates on `npm audit`, publishes a CycloneDX SBOM, scans the image with Trivy and runs CodeQL;
the base image is pinned by digest; versions are tagged on main; the hand-written parsers are fuzzed.

**Organization sign-in.** Entra ID (commercial, GCC High, DoD) or any OpenID Connect provider can sign people in:
code flow with PKCE, single-use hashed state and nonce, the ID token verified against the provider's keys, and the
account bound to the provider's subject. It can link by verified email or an EDIPI claim, create accounts for active
roster members, and be the only way in (`VANTAGE_OIDC_EXCLUSIVE`). See `docs/cac-and-records.md`.

**Types.** The case page, assigned work, team workload, the record stores, the roster, a member's page, the org and
roles now have one shared response type each, which the server's builders are checked against, so a change on one
side the other does not expect fails the typecheck. Doing so found a counseling list that offered "for <name>" from a
field the server never sent (it sends it now). Explicit `any` went from 323 to 221 (186 in the client by 2026-10-05) and cannot grow: `npm run lint`
fails when a directory holds more than its budget in `scripts/any-budget.json`.

**Still open.** PostgreSQL (and with it running more than one server process), SAML, and the remaining `any` in the
owner console's retention and privacy panels. Owner decisions outside the code are unchanged (below).

## Earlier (2026-09-25)

**The FMRA knowledge, in the product.** The FMRAC reference (the 3451 Financial Management Resource
Analyst course material) is encoded as a typed, cited knowledge base in `shared/fmra/`: the four
lifecycle phases, the seven purchase methods with their supporting documents, the normal conditions
(OCMT, UDOU, DOU, OTO) and their causes, abnormal conditions (feeder rejects, interface errors, invoice
holds, UMTs and their error classes), roles and separation of duties, the data elements, the glossary,
the discrepancies found in the source, and the answer format and "never" rules. Every statement is
cited and labelled source, editorial or discrepancy. It powers:

- **Reference** (a new destination): the desk reference, searchable from ⌘K, and a balance diagnoser
  that opens a case with the figures already recorded.
- **Eight FMRA procedures** alongside the 2-Way UMT (now v0.2.0 with the NON-1081 match step), on a
  generalized procedure engine: pinned versions with explicit, attributed migration; conditional
  branches; evidence gates shown before they refuse; not-shown figures; stale calculations; resolution
  only on a verified outcome.
- **The case page**, rebuilt around that engine: a lifecycle reading with the method's supporting
  documents, the procedure checklist, the current step's form, corrections that keep the original, the
  history's seal status, and (where AI is enabled) a case brief in the reference's answer order.
- **Imports** that apply a procedure (one, or chosen per row from the figures) and map the lifecycle
  columns; a queue filter and chip by procedure; Today's count of open work by procedure.
- **Tamper evidence**: every case history is sealed in a per-case HMAC chain with a signed head, and the
  day's heads are anchored in the audit chain. The Owner console's integrity check covers both.

**The interface, rebuilt on one design system.** Geist type, navy-tinted depth tokens, a navy rail,
spring motion, restyled primitives, dialogs, toasts, menus and command palette (six overlapping
stylesheets folded into one). A new public landing page and a split sign-in page. An update banner when
a newer build is published. See `docs/design/DESIGN_SYSTEM.md`.

**All sixteen recorded defects (F01–F16) closed**, each with a test:

| | Defect | Now |
|---|---|---|
| F01 | Legacy resolution bypassed the verification gate | Every path that resolves a procedure case answers to its resolution condition |
| F06 | Correcting an input left the old calculation standing | A calculation is marked stale, with the reason, once an input is corrected or re-read |
| F12 | Append-only history was not tamper evidence | Per-case HMAC chain with signed heads, anchored daily in the audit chain |
| F13 | The stored procedure version did not select the definition run | A case runs the version it is pinned to; moving it is explicit and attributed |
| F14 | Reimported source changes did not reach the case history | A `source_revised` event records what changed; seeded values are superseded, research is untouched |
| F16 | The service worker's version was maintained by hand | The build stamps its own hash into the worker and `/api/health` |
| F02 | Leaving a unit left claimed-work access | Access to shared work follows current membership only; leaving releases held work, with the reason in each case's history |
| F03 | Private case activity in shared totals | Every unit total and member breakdown counts only live, unit-visible work of that unit |
| F04 | Corrected verifications still counted | A verified outcome counts only while it stands and is not overtaken; verification actions are counted separately |
| F05 | A claim alone could become an accomplishment | A draft needs substantive facts; an empty draft cannot be saved |
| F07 | Automatic cleanup bypassed legal holds | The recycle-bin purge and source pruning read the same holds and write disposition evidence |
| F08 | Mailbox sign-in stopped before a token | OAuth code flow with PKCE per national cloud, bound to the person and the mailbox, read-only enforced, tokens encrypted and renewed, failures visible, and an honest notice when unconfigured |
| F09 | Case facts did not feed metrics | A saved draft links its case, cites each fact, counts once, and credits money only for a resolved outcome the person verified |
| F10 | Mutations left views stale | One invalidation map by kind of change |
| F11 | Failures looked like emptiness or denial | Offline, signed out, denied, missing and server errors are told apart, with retry |
| F15 | A red commit could deploy | `autoDeployTrigger: checksPass`, and the browser suite passes |

**The films, made in code** (`film/`, `npm run film`). A 90-second hero film for the public page and
six narrated chapters for the field guide (Quick Log, working a case, reading a balance, the Record,
Report Studio, leading a section), recorded on the real application in the synthetic demo. One script
drives the narration (ElevenLabs, cached), the timing, the captions, the capture (Playwright on a
virtual clock, synced to the narrator's words), the picture (Remotion) and an original synthesised
score, mixed to −14 LUFS. A film is published to the landing page and field guide only when all its
narration is recorded voice. Making them surfaced and fixed four product defects: the case history's
doubled verbs, a doubled full stop in the figures' reading, "1 quantity" where Quick Log had read "30
ULOs", and a case opened from the diagnoser that its opener did not hold.

**Hardening.** CORP, Origin-Agent-Cluster and related headers; `upgrade-insecure-requests` in
production; null-prototype registries for anything looked up by a request's key; every table declared
in the privacy inventory; the financial answering rules on every AI prompt.

## Verification

| Check | Result |
|---|---|
| `npm run lint` | clean |
| `npm run typecheck` (server, web, browser tests) | clean |
| `npm test` (server suite, in-memory SQLite) | **774 / 774 pass** (2026-10-11) |
| `npm run test:browser` (Playwright, Chromium, built client) | **123 / 123 pass** (2026-10-11; 122 desktop, 1 phone) |
| Accessibility | axe: no serious or critical violations in either theme on every core page, the case page, the Reference, the public page and the security, privacy, accessibility and changes pages |
| `npm audit` | 0 vulnerabilities |

### Not verified

- A live Microsoft tenant. The mailbox flow and organization sign-in are tested end to end against local stand-ins
  for Microsoft and an OIDC provider; a real Entra registration in GCC High or DoD has not been exercised.
- The FMRA procedures against a current SOP or an SME. They are labelled "formal training reference,
  not verified against current policy", and screen paths are left undocumented until confirmed.
- PostgreSQL, Windows Server, a real CAC (revocation is tested with a fixture CA and CRL), a real clamd (tested against
  a stand-in speaking its protocol), a real SIEM, a restricted-network host, backup and restore drills.

## Owner decisions

1. The FMRAC reference content is committed to this public repository at the owner's instruction,
   although the source is marked for the DoD community. The public landing page describes the FMRA
   features at feature level only; the reference itself is inside the signed-in application.
2. The old walkthrough recordings stay unpublished (`91566f1`). They are replaced by the films above,
   which publish only once narrated; until then the landing page shows no player, and its test checks
   that no empty player is shown (and, once published, that every film loads).
3. "Until proven" (2026-10-09): an account a Unit Manager created or invited gets from that same person no
   role that reads records, no Unit Instance role and no unit to lead until it signs in with its own CAC or the
   organization's sign-in (ADR-0013 §8).
4. Vantage Administrators add and remove Unit Managers in any Unit Instance at any time, never themselves, and
   that instance's Lead Unit Managers are told each time (2026-10-08, ADR-0010 §5; unchanged by Task 7).
5. No block on reset-then-promote (2026-10-11, "Remove it"): the staff member who changed an account's sign-in
   may then give it authority. Both steps are audited and the instance's Lead Unit Managers are told of a new
   Unit Manager. The 30-day lookback for the two-person rule stays (ADR-0013 §5, Alternatives considered).
6. "Marine confirms" (2026-10-17): nothing moves out of Activities when Vantage upgrades. Each Marine sees the
   entries that read like awards or training and moves the ones that really are; a move keeps its lineage and can
   be undone (ADR-0015 §6).

## Next actions

1. Walk an FMRA through the diagnoser and one procedure of each family, and correct the step wording
   and screen paths from what they say.
2. Register a Microsoft Entra application in the target cloud and run one real mailbox sign-in and one real
   organization sign-in (`VANTAGE_OIDC_ISSUER`).
3. The films are published without narration, at the owner's request (score, sound and captions,
   which play by default; `voiced: false` in `src/config/films.generated.json`). To add the voice: put
   `ELEVENLABS_API_KEY` in the environment's settings and run `npm run film`, which voices the script,
   re-times and re-captures every scene to the real delivery, and republishes (film/README.md).
4. Protect `main` in GitHub with the three CI checks required (see `docs/deploy-render.md`).
5. Answer the open decision card on who approves a support takeover. Until then the recommended "Second staff
   member" is built (ADR-0013 §5, INFRASTRUCTURE_QUESTIONS I-31).
6. Name who keeps the off-host audit copy and how often it is compared with the anchors (I-30), and the audit
   trail's retention (I-32).
