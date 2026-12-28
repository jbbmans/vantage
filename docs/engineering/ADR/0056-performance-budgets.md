# ADR-0056 · Performance budgets, and four reads that held the server

**Status:** accepted · **Date:** 2026-11-30 · **Builds on:** [ADR-0032](0032-performance-accessibility-responsive.md)
(performance at MCEN scale), [ADR-0035](0035-fresh-authority-across-waits.md) (fresh authority across waits),
[ADR-0042](0042-database-tune-up.md) (window indexes), [ADR-0018](0018-record-timeframes.md) (what a period counts),
[ADR-0025](0025-training-evidence.md) (training measures) · **Closes:** readiness gate defect `unit-metrics-stall`

## Context

Read on `30835d3`. Node runs every request on one event loop, so a request that computes for a second holds every other
request for that second.

- **Handoff candidates** read the case's unit roster, then built each member's scope with `scopeFor`, about eight
  statements a person: 2,120 statements for one case in a unit of 300. The bulk list did that for every selected case,
  reading each case twice and the roster once a case.
- **Goal progress** (`withTypedProgress`, behind every goal list, the member page, analysis, the digest, the report
  center and the personal export) read each goal's entries with their own statements, and for a unit-wide goal built the
  setter's scope twice and read the unit tree: 471 statements and 347 ms for 60 goals.
- **Password hashing** was `pbkdf2Sync`. At 600,000 iterations a hash is about 99 ms of held loop, once for every new
  password, and once a row for an account import: about 50 s of held server for 500 rows.
- **Unit figures** (`GET /api/metrics`) filtered every measure again for each figure, each category and area value, and
  each of up to 240 months of four series: 1.8 s of held loop at All time over 50,000 shared entries.
- Nothing measured any of this, and no budget said how large a page's first load may be.

## Decision

### 1. Budgets first

`tests/server/perfHarness.ts` seeds an in-memory instance per scenario and times a request through its real route,
after one run that is not measured (it prepares the statements and touches the session): the time it took, every
statement run (each `run`, `get`, `all` or `iterate`), and the longest the event loop went without a turn meanwhile
(`monitorEventLoopDelay`). `scripts/perf-budget.json` holds a budget for each scenario and a
first-load budget for each document: the gzipped script and styles of its entry, the chunks it preloads and its
stylesheets, read from `dist/*.html`. `node scripts/perf.ts` (`npm run perf`) prints every figure against its budget
and exits 1 when one is over; `tests/server/perfBudgets.test.ts` runs the same in the server suite. The account import
there makes 40 accounts, not 500: its stall budget is the held loop, not the import's length, and its statement budget,
set for 500 rows, comes down by the 32 statements each row adds, so 40 rows are held to exactly what they run (1,413).

Statement budgets are exact ceilings. Time and stall budgets leave room for a slower machine. Every scenario in the
first table fails on `30835d3` and passes now: one handoff by its statements alone (the old code took 14 ms, inside the
time budget, but ran 2,120 statements), every other by its time or held loop as well. Bundle budgets are today's sizes,
rounded up to the kilobyte; a later change lowers them.

| Scenario | Before | Now | Budget |
|---|---|---|---|
| Hand off one case, unit of 300 | 2,120 statements, 14 ms | 20 statements, 6 ms | 20 statements, 40 ms |
| Hand off 100 cases, unit of 300 | 2,418 statements, 95 ms | 20 statements, 10 ms | 20 statements, 60 ms |
| Goals, 60 over 9,000 entries | 471 statements, 347 ms | 24 statements, 79 ms | 24 statements, 200 ms |
| Unit figures, All time, 50,000 entries | 1,814 ms held | 314 ms held | 900 ms |
| Account import, 500 rows at 600,000 iterations | loop held for the whole import (40 rows 3.1 s) | 16,133 statements, longest hold 75 ms | 16,133 statements (32 a row), 1,000 ms held |
| Password change at 600,000 iterations | 85 ms held | 2 ms held | 40 ms held |

Added since, for the reads people use most:

| Scenario | Before | Now | Budget |
|---|---|---|---|
| Team workload, unit of 300, 5,000 open documents | 2,453 statements, 391 ms | 28 statements, 128 ms | 28 statements, 300 ms |
| Queue page, 200 rows of 5,000 | not measured before | 15 statements, 198 ms | 15 statements, 500 ms |
| Clear queue, 20,000 documents | not measured before | 216,175 statements, longest hold 1.3 to 1.9 s | 216,175 statements (10.8 a row), 4,000 ms held |
| Sheet import, 19,999 rows with a procedure and four figures each | not measured before | 739,995 statements, longest hold 9.0 to 12.1 s | 739,995 statements (37 a row), 25,000 ms held |

Clearing a queue deletes every document, and writes each one to the audit trail, in one transaction, so everyone else
waits until it is done: about a tenth of a second for each thousand documents. That is longer than the second an account
import is held to. It stands as it is until the owner decides otherwise, because splitting it would lose two things: the
deletion happens whole or not at all, and each holder gets one notice for it. The budget keeps the wait from growing
unseen.

The sheet import was first measured on 2026-12-28, on a 4-core Intel Xeon at 2.10 GHz with Node 22.24.0 and an in-memory
database, while other work kept every core busy: five imports held the loop between 9.0 and 12.1 s, of which about 8 s was
the import's own processor time. 19,999 rows is the largest sheet an import reads, because its limit of 20,000 counts the
heading row. A row under a procedure with four figures runs 37 statements. Without a procedure a row runs 7, and the same
sheet held the loop for 2.5 s. One to two seconds of either is reading, checking and diagnosing the rows before anything
is written. The rest is one transaction, which is what keeps a failed import from leaving half a sheet, so everyone else
waits until it is done. Whether a wait that long is acceptable is the owner's decision, and the import writes as it did.
The suite imports 300 rows and holds them to their statements (11,132). At that size the time budget says nothing, so the
held loop is checked at the full size by `node scripts/perf.ts sheet-import`.

### 2. Handoff candidates

`handoffCandidatesFor` reads each unit's roster once and builds every scope on it at once with `scopesFor`, which is
parity-tested against `scopeFor`. The bulk list reads the selected cases in one statement. Who may be handed a case is
still decided case by case, by the same `readable` and `mayClaim`. The roster's order now names every key: rank, last
name, first name, then the order people joined the unit. The old statement sorted by rank and last name only, so people
who shared both came in whatever order the plan gave (the order their accounts were made once the database had
statistics, the order they joined before); they now go by first name. The bulk list was sorted by full name, which is by
first name, and this change first left it so. It has since taken the roster's own keys as well, across every unit in the
selection, so a leader finds the same person in the same place from the queue and from a document's page.

### 3. Goal progress

`goalsProgress` builds the scopes of everyone who set a unit-wide goal at once, reads the unit tree once, and reads each
source once (one person's own entries, what one person shared in a unit, or one set of units) over the widest window
any of its goals asks for, with the first and last day each entry covers as the statement computes them. Each goal then
keeps the entries its own period clause would have kept, compared in SQLite's order for text, each counted from the
goal's first day as before. `goalProgressFor` is the batch of one. A goal's unit is taken from its own metric's figure,
and every metric is totalled only for the message that says why nothing was counted.

Every read names its order, since the order of entries counted on one day decides a "latest" figure, the order of
contributors and the last digits of a sum, and one read for many windows needs it fixed. A unit's entries come as its
window index keeps them, as before: by unit, the last day each covers, its first day, then the order they were made.
The statement now says so, and the index gives that order without a sort. A person's entries are found by their own
date index and put in the same order without the unit. Left to choose, the planner read a person's wide window by a
scan and a narrow one, or one with statistics, by one index or another, so their order followed the window and the
statistics: on `30835d3` a person's goal over two courses on one day could show either course's hours, by the plan. It
now shows the course that runs latest, as a unit's goal over the same two courses filed in one unit always did (a
unit's goal over several units takes them unit by unit).

### 4. Password hashing off the event loop

`hashPassword` is asynchronous (`crypto.pbkdf2`, on the libuv thread pool), and `hashPasswords` hashes a list two at a
time, so an import leaves the rest of the pool to sign-ins and file reads. Nothing in `server/` or `scripts/` derives a
key synchronously, and a test holds that. Because the request now waits, each route decides after the hash, as
ADR-0035 asks of every wait:

- **Setup** counts accounts again with its write, so two set-ups sent together make one owner.
- **Registration** asks again whether registration is open and checks the address after the hash.
- **An invitation** checks the address, the username and the rank before the hash (an answer that cannot succeed costs
  nothing) and again after it, and is spent with the write.
- **A reset** looks at its link before hashing (a link that is no good costs nothing) and spends it after.
- **An invitation link sent to no address** takes the address its holder gives; one another account has is refused
  before the hash, with the answer the write would have given after it.
- **One link, one hash at a time.** While a reset or invitation link's password is being hashed, another answer with
  the same link is refused at once (a reset as no good, since the first spends it; an invitation with "being accepted
  right now, try again"), so sending one link many times together costs the server one hash, not one each. The server
  process keeps the links being hashed.
- **The rehash at sign-in and step-up** is made before the account is read again, and written only while the stored
  hash is the one the password was checked against.
- **A password change** was already written only under the epoch it was checked in.
- **A temporary password from support** asks `freshPlatformAuthority` after the hash and reads the account again.
- **An account import** hashes every new account's password, then asks again for the session, its confirmation and the
  Unit Manager's permission, plans again against the accounts as they stand, and writes in one transaction. A row it
  did not hash that would now be created stops the import with nothing written (`import_changed`); a row created
  meanwhile is left as it is and its password is not handed out.

### 5. Unit figures in one pass

The report chooses its measures once and puts them in date order once (a stable sort, so one day's measures keep their
order). Each measure then goes to its figure, its category's and area's figures, and its month of a series, which
`bucketMeasures` finds by binary search when the buckets are months. Outcome ids are not gathered for figures the
response does not send. The engine's `totals`, `totalFor` and `series` use the same single pass, so every caller gains.
A measure's metric, label and key are worked out once for each value type and unit name in a read. The largest and
smallest of a series are taken pairwise, since `Math.max(...values)` throws past about a hundred thousand values.

### 6. Parity

`tests/server/speedParity.test.ts` keeps the replaced code as its reference and compares on random entries (spans,
ongoing, undated, deleted, private and shared, four units, all six aggregations, filters, windows that cut a span):
measures, totals, series, progress and the whole unit report for six scopes and five windows; 160 goals against one read
per goal; and handoff lists for one case and bulk selections against one `scopeFor` per person. Where an order is now
named, the same file checks it with SQLite told to reverse every order a statement leaves to the plan
(`reverse_unordered_selects`): a person's and a unit's goal entries, two spans and two courses counted on one day, and
people of the same rank and name on a handoff list. It also holds each route that now waits on a hash to what it decides
afterwards (setup, reset, invitation, account import), at the production cost where the timing is the point.

## Consequences

- `npm run perf` is the place to look before and after a change to a hot read. A new scenario needs a budget, and the
  suite fails until it has one.
- The bundle budgets are where they stand today; the next speed change lowers them.
- A 500-row import still takes about 20 s of hashing at 600,000 iterations, now without holding anyone else.
- Two orders differ from `30835d3` where the old one followed the plan: people who share a rank and last name on a
  handoff list go by first name, and a person's goal over entries counted on one day takes them by the last day each
  covers, as one unit's entries go.
  Every other figure, list and order is what it was.
- `unit-metrics-stall` is closed. The unit figures still read the window and the window before it into memory; a
  window of several hundred thousand entries would want an aggregate read in SQL.
