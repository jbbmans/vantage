# ADR-0054 · Saved job runs, daily counts and trends, activity feeds, the Database page

**Status:** accepted · **Date:** 2026-11-30 · **Builds on:** [ADR-0010](0010-vantage-administrator-and-unit-manager.md)
(console roles see counts and dates, never a record), [ADR-0011](0011-vantage-administrator-console-operations.md)
(scheduled jobs, maintenance, the database tasks), [ADR-0014](0014-mcen-operations.md) (no restore in the console),
[ADR-0042](0042-database-tune-up.md) (upkeep), [ADR-0052](0052-console-homes.md) (the homes and their background
reads) · **Amends:** ADR-0011 §5, for what a job keeps

## Context

Read on `713fc8a`:

- Each scheduled job's state was held in memory for the process (`trackedJob`, ADR-0011 §5): runs, failures, the last
  error and how long the last run took. A restart forgot it, nothing said what a run did, and no job could be started
  from the console.
- No count was kept day by day. The homes (ADR-0052) showed each figure as it stood when read, so nobody could see
  whether sign-ins, the trail or storage were rising or falling.
- The audit trails were read only on their own pages.
- The database was shown on four pages: Operations (schema and migrations, backups), Unit Instance operations (schema
  upgrades and Mark reviewed), Maintenance (the database tasks) and Backup and restore (backups, the restore steps and
  the archive). Upkeep (ADR-0042) showed only as a health check.

## Decision

### 1. Every run saved

1. A table, `job_runs`: the job, whether it was started by hand and by whom (only then), when it started and ended, how
   long it took, whether it succeeded, what it did in one sentence (300 characters at most) and why it failed (300
   characters at most). Every run of every scheduled job is saved there, on its schedule or by hand, when it ends. A
   job's work is done whether or not its run can be saved; a save that fails is logged.
2. **Kept:** a job's newest 50 runs, and its failed runs and runs by hand from the last 30 days, 200 of those at most.
   Each save prunes that job's own older runs in the same transaction.
3. Each job returns its sentence ("3 expired sessions removed.", "No damage found. Statistics refreshed for 41 tables.").
4. Job state stays per process (ADR-0011 §5): the Jobs page lists what this process runs. The history is every
   process's that shares the database.
5. A job that runs every six hours or less often is due by its last saved run, and late by it. Its own timer began again
   at every start, so on a service released twice a day a daily job never ran. The service looks a minute after a start
   and each hour, and a look that finds it not due saves no run. A job with no saved run is counted from the first start
   of the scheduled jobs on that database (`long_jobs_since` in `meta`).
6. `job_runs` is not in the service archive: an import empties it. It is the running service's record, as the sessions
   are.

### 2. Run now

1. `POST /api/platform/jobs/:name/run` (`platform.maintenance`, step-up as every platform route) runs the job once, in
   this process, through the same guard as its schedule, and is in the trail as `job_run` (enterprise). It waits up to
   ten seconds and answers the run (200), or that it goes on (202); either way the run ends in the history.
2. **Refused** with 404 for a job this process does not run, and with 409 for a job that runs only on its schedule
   (`job_scheduled_only`), one running now (`job_running`) and one whose own rule refuses now (`job_refused`). A
   refusal starts nothing and writes nothing.
3. **Only on their schedule:** the jobs that remove something kept (the recycle bin purge, the source, import and
   course catalog prunes, saved draft, notice and team message expiry, the product event prune), the digest, which
   mails each person at their own hour, and the demo purge. A record or file goes when its retention says, never when a
   person presses a button.
4. **By hand:** the session prune, the expiry sweep, scheduled maintenance, the stale claim sweep, the case history and
   audit chain anchors, the backup audit, the lineage file, mail retry, the MARADMIN refresh (which fetches whether or
   not the last fetch is fresh, as Settings' refresh does), the daily counts and upkeep. Upkeep by hand runs whether due
   or not, never during maintenance and never beside a run already going.

### 3. Daily counts

1. Two tables: `instance_daily_counts` (a Unit Instance and a day) and `service_daily_counts` (a day). A day is the
   deployment's calendar day (`VANTAGE_TIMEZONE`). Counts only: no name, no entry's words.
2. **From the trail, exact for any day:** who signed in (each person once, from the service's sign-in entries; for a
   Unit Instance, those who are its active members, as its tile counts them) and how many entries its trail gained (the
   entries its audit trail shows, its units' older entries included).
3. **As the tile counts them, only for the day counted:** a Unit Instance's members, files and the room they take
   (`instanceTiles`, ADR-0052), and the service's active accounts, active Unit Instances and the database's size. A day
   before the counting began has none, and neither has a later day on which the count did not run; the graph leaves
   both out. A trend names the first day each kind of figure was kept for its scope (`began`: what happened on a day
   reaches back before the first count, a standing figure begins with it), so the graph's note tells the two apart
   however far the window has moved.
4. **The hourly job** (`daily_counts`, first run 20 seconds after a start) counts today and yesterday again, any of the
   last 30 days not counted since it ended (a day counted while it was still going, before the service stopped for a
   day or more, is counted again), and today's standing figures, in one transaction. So the first run after this
   upgrade fills the last 30 days from the trail. Rows older than two years (731 days) go. A Unit Instance's rows go with it.
5. **Today is counted as the page reads it**, through the same functions, so a graph's last column is the tile's own
   figure. Earlier days are read as stored.
6. Reading a day of the trail by time takes an index on `audit_log(at, org_id, unit_id)` (migration 048).
7. The counts are in the service archive.

### 4. Trends

1. `GET /api/platform/trends` and `GET /api/platform/orgs/:orgId/trends` (`platform.view`), and
   `GET /api/orgs/:orgId/trends` (`org.view`, 404 to anyone without a role there). `days` is 30 (the default) or 90;
   anything else is refused. Every day of the window is listed, oldest first, with null where nothing was counted.
2. A **Trends** tile on each home: which figure, 30 or 90 days, a column chart and the same figures as a table, every
   day listed and a day not counted said so. The Vantage Administrator home reads the service's counts or any Unit
   Instance's. A tile reads as its home does (ADR-0052): first as the person, then in the background while the tab is
   visible; switching the figure or the window keeps what it shows until the new answer comes.

### 5. Activity feeds

1. `GET /api/platform/activity` (`platform.audit`) and `GET /api/orgs/:orgId/activity` (`org.audit`): a trail's twelve
   newest entries. Each is its position, time, action, category, the actor's name, the entity's kind and its words, cut
   to 200 characters. Never the address, an account id, the entity's id or a seal.
2. **No EDIPI**, whoever reads it: a username Vantage made from a card is never shown, and an EDIPI in a name or the
   words is masked to its last four digits as the screen masks one.
3. A **Recent activity** tile on each home, offered only to those who hold the permission, so nobody's home makes a read
   that would be refused (and audited as `access_denied`). The full trail is a link away.

### 6. The Jobs page

1. `GET /api/platform/jobs` (`platform.view`): each job of this process with its state, whether it may be started by
   hand, and what the history keeps. `GET /api/platform/jobs/:name/runs` (`platform.view`): its saved runs, newest first.
2. Who started a run by hand is named to holders of `platform.data` or `platform.audit`, as who took a backup is
   (ADR-0011 §4); others see that it was by hand. For them a failure's words name a path on the host by its file name.
3. **Run now** shows for holders of `platform.maintenance`, on the jobs that allow it, and answers in place.

### 7. The Database page

1. `GET /api/platform/database` (`platform.view`): the database's size against its threshold and the last 90 days of
   it, the database health checks, the backups and restore drills (named as on Operations), upkeep with its last result
   and runs and **Run upkeep now**, the database tasks, the schema and migrations, and each schema upgrade with
   **Mark reviewed**.
2. **Nothing here restores, imports, downloads or takes SQL.** A restore is run on the host (ADR-0014). Each task is one
   of the fixed list (`MAINTENANCE_TASKS`) and runs through its own route, as before; upkeep runs through Run now and
   Mark reviewed through its own. `/api/platform/database` only reads.
3. **Moved here:** Operations' schema and backup panels, Unit Instance operations' schema upgrades, and Maintenance's
   database tasks. Each of those pages links here. Backup and restore keeps its own panels (downloading a backup,
   restoring on the host, the archive, the data exports) and links here.

## Consequences

- A restart keeps every job's history. The Jobs page's counts (runs, failures here) are still this process's.
- `job_runs` holds at most 250 runs a job.
- The hourly count reads two days of the trail by time. The first run after an upgrade reads 30.
- The members, files and storage of a day before this upgrade are not known; their graphs start at the upgrade.
- A restored database brings back the counts of its backup; the next hourly count recounts today and yesterday.
- Four pages lost a panel each; each says where it went.

## Tests

`tests/server/consoleJobs.test.ts`: every staff role reads the jobs and runs, only holders of `platform.maintenance`
start one and nothing under a Unit Instance does; a run by hand answers its result, heads the history and is in the
trail as `job_run`, named only to those who read the trail; Run now refuses a job not run here, one only on its
schedule, one running and one its rule refuses, writing nothing; a run past the wait is answered as running and saved
when it ends; a daily job runs by its last saved run and not by the last start; a failed run keeps its reason, path-cut for the unnamed; the history keeps its bounds per job; today's
trend equals the trail's entries and sign-ins and the tile's members and storage, for each Unit Instance and no other;
a stored day reads back as the trail counts it, the first count fills 30 days and two years are kept; a window is 30 or
90 days; a Unit Instance's counts go with it; each feed keeps to its own trail with no EDIPI and no address; the
Database page has no restore, import, download or SQL and nothing at its address changes anything; upkeep by hand runs
when not due and is refused during maintenance. `tests/server/migrations.test.ts`: 048 on a database from 047.

`tests/browser/69-console-jobs-database.spec.ts`: Run now answers in place and heads the history with who started it;
a purge offers no Run now; the Database page has every panel, runs a task and offers no restore, import, download or
SQL; each home's trend shows the figure its tile counts, over 30 or 90 days; the pages read cleanly and fit tablet and
phone widths.
