# ADR-0058 · One typed contract for the API, the report center and database split by concern, record lists and correspondence a page at a time

**Status:** accepted · **Date:** 2026-12-03 · **Builds on:** [ADR-0023](0023-duty-records.md) and
[ADR-0024](0024-duty-review-permissions-scoring.md) (the duty list's pages),
[ADR-0032](0032-performance-accessibility-responsive.md) (authorization before the cut, a cut list says so),
[ADR-0018](0018-record-timeframes.md) (the days a record covers), [ADR-0038](0038-custom-date-ranges.md) (one range
rule), [ADR-0041](0041-verified-backups-and-safer-upgrades.md) (the schema fingerprint) · **Closes:** readiness gate
defects `record-lists-silent-cut-own-entries` and `correspondence-threads-cut-300`

## Context

Read on `7e98382`.

- **The client's calls.** `src/lib/api.ts` was one 791-line file of 404 calls. `request<T = any>` and
  `api.get/post/put/patch/del<T = any>` meant a call without a type argument answered `any`: 260 of the 404 did, and query
  hooks in `src/lib/queries.ts` passed it on. Pages re-typed results by hand in 85 places (`useQuery<T>`,
  `as T`, an annotated `const`) and read 1,416 properties off `any`. Several payloads had a type on the server and
  another, hand-copied, in a page. Nothing on the server checked what a route sent (Express's `Response<any>`).
- **The `any` budget** (`scripts/any-budget.ts`) counted explicit `any`: src 165, server 4, shared 3, each at budget;
  95 of the 165 annotated an untyped API result.
- **`server/services/reportCenter.ts`** was 1,797 lines: target resolution, the scan cap, 13 report builders, case
  reads shared with unit analytics, the document, rendering, the run and the export lane's job, saved definitions. It
  and `statistics.ts` imported each other.
- **`server/db/index.ts`** was 1,735 lines: the 48 migrations and their catalog, backfills, the Unit Instance boundary
  triggers, the audit and history triggers, the runner, opening and caching, private copies. 52 modules import it.
- **Record lists.** `GET /api/records/:table` answered a whole list: every readable row, the reader's own kept first,
  cut at `maxRecordsPerUser` (20,000) with `X-Vantage-Rows: shown/total`, which no page read. Activities, Readiness,
  Career, Goals, Today, Work, the shell's task badge, the activity form's project list and the CSV import each loaded a
  whole list and counted, filtered, sorted and found duplicates in the browser. An Activities load of a large unit was
  about 15 MB and audited every other Marine's row it carried; Readiness and the Projects tab audited rows they never
  showed.
- **Correspondence.** `GET /api/correspondence/threads` stopped at `LIMIT 300` in follow-up order and said nothing. The
  page's "Follow-up due (N)", the shell's mail badge and the work item's link picker counted what had loaded, so a
  reader's own threads could sit unseen behind a unit's 300.

## Decision

### 1. The client's calls by router

`src/lib/api.ts` is a barrel over `src/lib/api/<router>.ts`, one module per server router, beside `client.ts` (the
transport, the session marker, errors, `downloadFile`) and `common.ts`. It exported exactly the names it exported
before, with the same types (compared with the compiler), so no page changed its import. `listRecords` went later, once
no page read a whole record list (decision 6).

### 2. One typed contract

- Each response body has one type, defined once in `shared/`: in `shared/api/<router>.ts`, or in the shared module that
  already described it (`shared/types.ts`, `caseView.ts`, `unitConfig.ts`, `consoleHome.ts`, `auditCatalog.ts`,
  `settings.ts`, `trends.ts`, `privacyInventory.ts` and others). A payload two routers send is defined once and
  imported by both. A server-local or page-local copy moved there and both sides import it, so a field added on the
  server is a type error in the page that does not expect it.
- On the server every route's success body (418 of them) is checked against its type, `res.json(body satisfies T)`,
  or the service it sends declares `T` as its return type. `satisfies` is erased: the emitted JavaScript of every route
  and service touched only for its types was compared before and after and is the same. Error bodies are left as they
  were. Where a payload is free-form by design (a spreadsheet's columns, a moved record's snapshot, a setting's earlier
  value, a saved view, a form draft, an assistant's answer), its type says `unknown` for that field, never `any`.
- A row read from the database is cast to its stored type where it is read, and the compiler cannot see a column that
  type does not name. A probe read every record store as its owner and as a second reader and found four fields sent
  but not declared (when an activity was kept as one, the catalog entry a course was checked against, a counseling's
  stored particulars, and a task's setter and holder names in a list); each is now declared as sent.
- On the client every call names its type, and the transport's default is `unknown`, so a call without one cannot be
  read without a type error. The hand casts, `useQuery<T>` re-typings and `any` annotations the typed calls made
  redundant are gone.
- Typing found pages reading fields no route sends. Each was fixed so the page shows what it showed (or what it meant
  to show): an attachment's name (`filename`), the mailbox plan's link, the MARADMIN sync's three answers, a staff
  account action's temporary password. An activity's own page read its owner's and its project's names, which no route
  sends, so it never showed them; those two reads are gone.

### 3. The guard

`scripts/any-budget.ts` also builds the client's API module and query hooks with the compiler and counts every call or
hook whose result holds `any` anywhere in its type (budget `api`, now 0), and names the first 20 over budget. The explicit
`any` budgets drop to what is left: src 165 to 52, server 4 to 1, shared 3 to 2.

### 4. The report center by concern

`server/services/reportCenter/`: `helpers.ts` (with the scan cap), `target.ts` (with the built-section notes),
`standings.ts`, `caseReads.ts`, the builders by report family (`recordReports.ts`, `trainingReport.ts`,
`unitReports.ts`, `dutyReport.ts`, `caseReports.ts`, `comparisonReport.ts`, `customReport.ts`), `document.ts`, `run.ts`
and `definitions.ts`. `reportCenter.ts` stays as the entry file with the same 35 names. `statistics.ts` reads `words`
from the helpers, which ends the import cycle. Code moved verbatim.

### 5. The database module by concern

`server/db/`: `common.ts` (types), `baseSchema.ts`, `boundary.ts` (the Unit Instance triggers), `triggers.ts` (audit
and history), `backfills.ts`, `migrations.ts` (the 48 migrations and their catalog), `migrate.ts` (the runner),
`open.ts` (opening and caching) and `privateCopy.ts`. `index.ts` stays as the entry file with the same 41 names.
Migration ids, names, order and SQL text moved byte for byte; the version 48 schema fingerprint is unchanged
(`tests/fixtures/databases/fingerprints.json`).

### 6. Record lists a page at a time

A new `GET /api/record/lists/:table` beside the duty list, for activities, projects, tasks, goals, trainings, awards and
counselings (`server/services/recordLists.ts`, types in `shared/recordLists.ts`).

- **What may be read is decided in SQL first** (or, with `deleted=1`, the reader's own recycle bin), then the filters,
  then the cursor, then `LIMIT`. An outsider gets no rows and a total of 0.
- **Pages.** 50 rows a page, at most 100. The cursor is a base64url keyset on the table's order with `id` last, so rows
  that tie (imports share a `created_at`) are neither skipped nor repeated; a cursor that does not fit the list's order
  is a 400. The first page carries `total`, counted to 1,000 (`total_more` past it), and the summary the page shows.
  Only the rows on the page are audited.
- **Filters on the server.** Activities: owner (mine or others), category, evaluation area of the reader's track or
  Unassigned, quality (needs detail, untagged, no numbers, possible duplicates), search over the seven text fields with
  LIKE wildcards escaped, the period by the days a record covers, the recycle bin, and every sort (date, value, updated,
  strongest). Tasks: mine, open or completed, project, the reader's today. Goals: active or all, mine.
- **Summaries cover the whole filtered list**, never the rows loaded: Activities count, summable dollars, entries with
  an outcome, possible duplicates and whether any entry is someone else's (those two over every readable entry of the
  live list or the bin, as the page always counted them); training count, hours and CEUs; awards in progress and
  presented; counselings awaiting acknowledgement and the reader's own drafts; tasks overdue, this week, later and done.
- **Two reads come without a page**, and so are not audited: Career's tiles (`/lists/{trainings,awards,counselings}/summary`,
  over every readable row or the bin) and the shell's task badge (`/lists/tasks/count`, every open task the reader may
  read, or with `mine` what they hold). Neither takes a filter that picks out entries by what they say, whose they are
  or when they were. Every other summary and count comes with its list's first page. A first page's total and summary
  count only rows the reader may read and name no one, so, as with the duty list's total, the audit records the rows on
  the page and not the rows counted.
- **The strongest sort** ranks the filtered list on the server, at most the per-person record limit (20,000) of it; past
  that it is refused with a 400 that asks the reader to narrow the list, where the page ranked the 20,000 rows it kept.
- **Lighter reads**: project choices (id and name, the selected one always included), the reader's own activities for
  Readiness (`/lists/activities/own`, with a total that says if a lowered per-person limit cut them), and the CSV import
  screened on the server against the reader's own live entries instead of loading every readable activity.
- **A task names its project** (`project_name`) where the reader may read that project, from one read for the page;
  the projects named are audited as their choices are. Tasks named a task's project from the whole projects list before.
- `GET /api/records/:table` keeps its whole-list contract for the tests, scripts and the performance harness that use
  it. The client's whole-list read and the hooks over it are gone.

**The pages.** Activities sends its filters, search (after a 250 ms pause), sorts and the recycle bin to the server and
reads its header figures and its duplicates count from the summary. Readiness grades the reader's own activities. The
CSV import is screened on the server. The activity and task forms' project selects read the choices. Career loads only
its open section's list, takes its tiles from the summaries and opens a linked record by id when no loaded page holds
it. Goals pages with the active or all filter. Today reads the reader's own open tasks and active goals, a page of 100,
and when they hold more says so with a link to the whole list, its counts reading "or more". Work pages tasks with the
done, project and today filters and its group counts from the summary, and projects with their counts. The menu's task
badge reads the count ("1000+" past it, as the mail badge does). Every paged record list follows the Duty page through one helper
(`src/components/PagedList.tsx`): each row once, "Showing N of M, ..." as a status line, Show more that turns into Try
again, focus on the first new row, a skeleton while the first page loads, and a line when reading the loaded pages
again failed. A Career tile whose figures could not load says so and offers to read them again.

### 7. Correspondence a page at a time

`GET /api/correspondence/threads` answers `{threads, next, total, total_more, due, due_more, today}`: a keyset on the
follow-up date (none last), `updated_at` and `id`, 50 a page (at most 100); `total` and `due` counted on the first page
to 1,000, `due` by the Unit Instance's day; a `mine` filter so a reader finds their own threads among the unit's. The
order is kept (resolved threads with old follow-up dates still sort by them). The page says "Showing N of M, earliest
follow-up first." with Show more and a Mine toggle; "Follow-up due (N)" and the shell's mail badge read the server's
counts ("1,000+" and "1000+" past the cap); the work item's link picker searches the server instead of showing the first 12 of 300,
and a work item's own thread list says so in words when it is cut (and that it shows the first 300 while it is
being counted, or if it cannot be).

`work_item_id` and the new `exclude_item` now refuse a work item the reader cannot open (403 or 404). Before,
`work_item_id` only filtered, so the list showed which readable threads were linked to work the reader could not open,
which the thread's own page hides and `GET /items/:id/threads` already refused.

## Consequences

- A route whose body changes without its type changing, or a page reading a field no route sends, no longer compiles,
  except a column a database row carries that its stored type does not name (decision 2).
  A new call must name its type (the transport answers `unknown`), and the `api` guard fails the lint for a call or
  hook whose result holds `any`.
- Two entry files (`reportCenter.ts`, `db/index.ts`) only gather; new code goes in the module of its concern.
- Record pages no longer hold whole lists. A list past 1,000 says "Showing N of more than 1,000", as the Duty page
  does, and a menu badge reads "1000+". A row's duplicate mark is worked out on the server over every readable entry.
- Search on the server folds case as the page did. A search of plain letters folds through SQLite's `lower()`; one with
  any other letter folds both sides through `fold()`, JavaScript's lower case, which `server/db/open.ts` registers on
  the connection, since SQLite's `lower()` folds A to Z alone. A person's name is looked for through
  `fold(text, 'name')`, which also leaves the marks off its letters (`plainName` in `shared/nameSearch.ts`), so "Munoz"
  finds Muñoz.
- `record-lists-silent-cut-own-entries` and `correspondence-threads-cut-300` are closed, each with a probe test: a
  leader's own activities among a unit's 1,200 entries past where the whole list is cut, and a reader's own thread past the old 300-thread cut,
  each reached by paging and with the mine filter, and counted.
