# ADR-0052 · Console homes

**Status:** accepted · **Date:** 2026-11-28 · **Builds on:** [ADR-0010](0010-vantage-administrator-and-unit-manager.md)
(consoles get counts and dates, never record content), [ADR-0011](0011-vantage-administrator-console-operations.md) (the service's health,
jobs and backups), [ADR-0014](0014-mcen-operations.md) (each Unit Instance's operations),
[ADR-0040](0040-security-fixes-for-later-features.md) (step-up on Unit Instance authority)

## Context

Read on `7357abd`:

- Both consoles share `ConsoleFrame` and `ConsoleLayout` (`src/components/ConsoleFrame.tsx`). The first page of each,
  Overview, read its figures once on opening: the Vantage Administrator console `GET /api/platform/overview` (a health
  strip, four counts, the service, email, the audit chain and the deployment), the Unit Manager console
  `GET /api/orgs/:orgId/overview` (four counts, the reader's role, records and the feed). Neither showed each Unit
  Instance, neither refreshed, and the Unit Manager's count links dispatched an event only the app listens to, so they
  did nothing in the console.
- Every console read goes through `withSudo`: a `sudo_required` answer opens the "Confirm it is you" dialog. All of
  `/api/platform` and `/api/orgs/:orgId/*` sit behind `requireSudo` (ten minutes) and `limitConsoleReads` (1,800 reads
  in 15 minutes for each person). A poll through `withSudo` would open that dialog by itself once the ten minutes pass.
- The server already knows a background read: `x-vantage-background: 1` makes `resolveSession` leave the session's
  last use where it was (`server/auth/middleware.ts`), so a poll never keeps an idle session alive. The bell and the
  requests list send it.
- Each Unit Instance's health, backup, upgrade and restore were already computed for the operations pages
  (`instanceOperations`, counts and dates only). Members, storage, the last feed load and the last disposition run were
  not on any staff page.
- Preferences are `users.prefs` (`prefsSchema`), merged by `PUT /api/me/prefs` and kept with the account.
  `dashboardLayout` is reserved for Today's layout and unused by the consoles.

## Decision

### 1. The reads

1. `server/services/consoleHome.ts`, counts and dates only, each grouped once for every Unit Instance:
   - `instanceTiles(ctx, { at, service, orgId? })`: for each Unit Instance, from `instanceOperations` and these reads:
     - **users**: active members (each once, as `orgCounts` counts them), members active now (a session used in the
       last 15 minutes and not expired; background reads never touch a session), members signed in within seven days,
       locked accounts;
     - **leads**: Lead Unit Managers who hold the role, are active and still belong to the Unit Instance;
     - **storage**: files and bytes its units hold, by the sizes recorded beside them: evidence files (kept, or removed
       from their entry and not yet destroyed), error report source files whose bytes are kept, team message files.
       Never a file's bytes or name;
     - **jobs**: the newest personnel feed load, the newest disposition run that acted (not a dry run), the backup that
       holds it (state and age);
     - **alerts**: the warn and fail checks of its operations, worst first; info checks as notes.
   - `instanceWaiting(ctx, scope, orgId, tile)`: "Waiting on you" for a Unit Instance role holder, from the permissions
     they hold there. Vantage support asks to look (`org.access`, warn); Vantage support is looking now (`org.access`
     or `org.audit`, with when it ends); fewer than two Lead Unit Managers (`org.owners`); a top unit without a leader
     (`org.units`); locked accounts (`org.members`); active members with no EDIPI, so no CAC sign-in (`org.personnel`
     and `org.members`, which show People where it is linked); a personnel feed never loaded (`org.personnel`); one's
     own Unit Instance role ending within 14 days.
   - `platformWaiting(ctx, user, tiles)`: "Waiting on you" for Vantage staff, from their platform permissions.
     Credential changes waiting for a second member of staff that this reader may answer (`platform.accounts`; never
     one they asked for or one about their own account, and one about staff only with `platform.staff`, as
     `decideApproval` decides); support requests open and not waiting on the person who asked (`platform.support`);
     upgrades to review (`platform.maintenance`); active Unit Instances with no Lead Unit Manager (`platform.orgs` or
     `platform.managers`); one's own Vantage access requests waiting or open (`platform.access`).
   - Each item is a count, a line, when it ends if it does, and the console section that answers it. Every section an
     item names shows to the permissions that raise it.
2. `GET /api/platform/home` (`platform.view`): `{ at, overview, instances, jobs, waiting }`. `overview` is what
   `/overview` answers, now one function both routes call. `jobs` is each scheduled job's state (name, interval,
   running, last run, last success, failures in a row, late, status) without its last error, which stays on Operations.
3. `GET /api/orgs/:orgId/home` (`org.view`): `{ at, overview, tile, waiting }`, `overview` again the `/overview`
   answer. A reader who holds no Unit Instance role there is answered 404, as for every console route.
4. Both stay behind the routers' step-up and read limit. Neither writes to the audit trail: no record is read.

### 2. Background reads and step-up

1. `useLiveHome` (`src/components/ConsoleHome.tsx`): the first read on opening a home is the person's, through
   `withSudo`, as on every console page. Every refresh after it, every 30 seconds while the tab is visible and on
   returning to the window, is a background read (`x-vantage-background: 1`) and never goes through `withSudo`.
2. A refresh the server refuses with `sudo_required` stops the refreshing and says so beside the figures ("Paused.
   Confirm it is you to keep these figures current."), with **Resume**. Resume is the person's own read, which asks.
   Any other failure keeps the last figures and says when it tries again.
3. The server is unchanged: a background read needs step-up like any other. Only the page's handling of the answer is
   new, so a refresh never opens a prompt the person did not ask for.

### 3. The layout

1. `adminHome` and `consoleHome` in `prefsSchema` (`shared/consoleHome.ts` `homeLayoutSchema`): `{ order, hidden,
   pinned }`, lists of tile ids (letters, digits and `:._-`, at most 80 characters, a tile once), at most 40, 100 and
   24. Only the consoles read them. `dashboardLayout` stays Today's.
2. `arrange` puts the pinned tiles first, in the order pinned, then the rest in the saved order; a tile a home no longer
   offers is ignored, and one it has added since takes its standard place after the tile it follows. A saved layout
   never breaks a home.
3. **Arrange** shows on each tile Earlier, Later, Pin or Unpin, and Hide. Hidden tiles are listed to show again;
   **Standard layout** clears the arrangement. Each change saves to the account at once, so the home looks the same on
   any device and after signing out. Focus stays on the control used, and a polite live region says what moved.
4. On the Vantage Administrator home a Unit Instance can be pinned on its own (`instance:<id>`): it leaves the Unit
   Instances tile for its own tile at the top.

### 4. The homes

1. The Vantage Administrator home (`src/admin/home.tsx`): Health, the counts, Waiting on you, Scheduled jobs, the Audit
   chain (with Case histories and the MARADMIN sync), Unit Instances, Service, Email and Deployment. Unit Instances has
   a tile for each: its state and health, people, Lead Unit Managers, storage, the feed, disposition and backup, and its
   alerts; a find box and "Only those needing attention" once there are more than three; Operations opens its full
   operations on the Instance operations page (`/instances?open=<id>`).
2. The Unit Manager home (`src/console/home.tsx`): This Unit Instance (health, people, storage, disposition, backup,
   alerts), Waiting on you, the four counts (each opens its section where the reader's roles show it), Your role here,
   and Records and the feed.
3. Section labels and page titles are unchanged.

## Consequences

- A console home left open reads once every 30 seconds while visible: 30 of the 1,800 reads a person may make in 15
  minutes. A hidden tab reads nothing.
- A home left open past the ten-minute step-up window shows the last figures as paused, never a dialog by itself.
- Storage counts sizes recorded at upload. A file whose bytes are released (a pruned error report source) counts for
  nothing; an evidence file removed from its entry counts until it is destroyed.
- The jobs are this process's. A deployment with more than one process shows the one that answered.
- The tiles show the scheduled jobs and backups as they are; they run nothing.

## Tests

`tests/server/consoleHome.test.ts`: every staff role opens the platform home, a Marine and Unit Instance role holders
are refused with `not_staff`; each Unit Instance role opens its home, a Marine, another Unit Instance's Lead Unit
Manager and staff without a role are answered 404; step-up still holds for a background read and for the person's, a
refused read writes no denial, and a background read leaves the session's last use where it was; each tile's evidence
equals its units' recorded sizes and another Unit Instance's file is never counted, members equal the Overview's,
active now follows the 15 minutes; "Waiting on you" by permission (only a Lead Unit Manager is asked to approve Vantage
support or to name a second Lead Unit Manager, an auditor sees an open look, the requester sees their own request, a
credential change waits on a second member of staff and never on the one who asked, a Unit Instance with no lead waits
on those who name them); a marker in an entry, a private entry, a file name and a team message never appears in either
home; every query in the service names only tables of counts, sizes and dates and no column anyone writes in; the
layout keys are checked, saved, kept across sign-out, and `dashboardLayout` is left alone.

`tests/browser/67-console-homes.spec.ts`: both homes open with no serious accessibility violation, arranging included;
an instance tile opens its operations and a count opens its section; moving, hiding and pinning are saved, said aloud,
keep focus, and hold after a reload and after signing out, and Standard layout restores the order; a member who joins
appears without a reload, read in the background; a refresh refused for step-up pauses the home with no dialog and no
further reads, and Resume asks.
