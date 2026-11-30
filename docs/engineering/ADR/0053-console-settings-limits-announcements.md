# ADR-0053 · Settings with history, operational limits, timed announcements

**Status:** accepted · **Date:** 2026-11-29 · **Builds on:** [ADR-0010](0010-vantage-administrator-and-unit-manager.md)
(console roles never read records), [ADR-0011](0011-vantage-administrator-console-operations.md) (maintenance mode,
feature flags), [ADR-0013](0013-security-audit-least-privilege.md) (two people for a change to how somebody signs in),
[ADR-0052](0052-console-homes.md) (Waiting on you, background reads) · **Amends:** ADR-0011 §8, for maintenance
scheduled ahead only

## Context

Read on `4e14a97`:

- Platform settings are one JSON blob (`meta.runtime`, `server/runtime.ts`), changed by `PUT /api/platform/runtime`
  (`platform.settings`). Its audit entry, `edit_configuration`, cuts text to 40 characters and names lists and objects
  (AI models, metrics) without their values, so an earlier value could not be read back. Only the five feature flags
  showed who changed them last. A Unit Instance's name, short name and Vantage access policy (`organizations`) and its
  claim expiry and report period (`organizations.settings`) were audited by name or value, and no page showed who changed
  them.
- Every numeric limit was an environment variable read once (`envInt`, `server/config.ts`). The rate limits were baked
  into `Window` objects at startup (`server/auth/limiter.ts`) and each session's deadlines stamped into its row. Nothing
  was editable while the service ran.
- The two-person approval of ADR-0013 (`credential_approvals`) is tied to one account (`target_user_id NOT NULL`, a CHECK
  on three actions), so a limit could not use that table.
- The announcement was one string, `runtime.announcement`, with no start, no end and no Unit Instance form; shown in the
  app and on the sign-in page, in neither console.
- Maintenance started now, by a person (`platform.maintenance`), and ended only when somebody ended it (ADR-0011 §8).

## Decision

### 1. One history of settings

1. A table, `setting_changes`: scope (`platform` or `org`), the Unit Instance for `org`, the setting key, the item a
   change is about (an announcement's or a scheduled window's id; NULL for a setting), the value before and after in full
   as JSON (20,000 characters at most each), who made it (NULL when the service did, or carried it over from an older
   build), and for a security-relevant limit the request and who approved it. A row is written beside the audit entry,
   never instead of it, in the same transaction. A trigger refuses any update; a Unit Instance's rows go with it.
2. What has history (`shared/settings.ts`): the service's display name, organization name and report handling line, the
   five feature flags, the self-service Unit Instance limit, the AI models and default model, the metrics, every
   operational limit (`limits.<key>`), each announcement and each scheduled window. For a Unit Instance: its name, short
   name, Vantage access policy, claim expiry and report period, and its announcements. Catalogues (billets, duty types and
   the rest) keep their own audit entries.
3. A save that changes nothing writes nothing. A change to several settings at once is a row for each.
4. Reads: `GET /api/platform/settings/history` (`platform.view`; by `setting`, a `prefix` such as `limits.`, or an
   `item`; 50 a page, older pages by `before`) and `GET /api/platform/settings/latest` (the newest change of each setting
   named, for the "last changed" lines). A Unit Instance's are `GET /api/orgs/:orgId/settings/history` and `/latest`
   (`org.view`, 404 to anyone without a role there, as every console route). Vantage staff never read a Unit Instance's
   history, and a Unit Instance's rows never appear in the service's.
5. In the consoles, a setting is read and changed in place: its value, **Edit**, then **Save** (disabled while nothing
   changed) or **Cancel** (Escape too), with focus back on Edit; a refusal stays at its field. Under it, "Last changed
   ... by ...", and **History** opens its own changes. Each settings page ends with every change, newest first.

### 2. Operational limits

1. Seventeen limits (`shared/limits.ts`), each with the deployment variable that sets it, which is its ceiling, and a
   floor below which the service would stop working:
   - **One Vantage Administrator** (`platform.settings`): largest attachment, files per record, largest spreadsheet
     upload, uploaded sheets per person, largest record import, AI tokens a day for the service and for each person, AI
     requests a minute for the service and for each person.
   - **Two people** (security controls): idle sign-out, idle sign-out for Vantage staff, the longest session, the step-up
     window, sessions per person, failed sign-ins before a lock, changes per person in 15 minutes, console reads per
     person in 15 minutes.
   - **Not offered:** lockout minutes and password iterations (higher is stricter, so the deployment's value would be a
     floor, not a ceiling); the database size cap (it pauses every write); records per person (it also cuts lists);
     retention days (it destroys data); scanner settings, ports, paths and keys (not runtime values).
2. The value in force is `limitOf(ctx, key)`: the one set here, held between the floor and the deployment's value. A
   value above the deployment's is refused (`above_ceiling`), and one below the floor (`below_floor`), each at its
   field, and nothing changes. A deployment that later allows less wins at once, and the page says the limit is held at
   the deployment's value. **Follow the deployment** removes the value set here.
3. Every reader of a limit reads `limitOf` when it acts. A rate limit reads its maximum through a function, so a change
   applies to the next request and the counts of a flood in progress are kept.
4. Lowering idle sign-out, the longest session or the step-up window shortens the open sessions' stored deadlines in the
   same transaction (`tightenSessions`); raising one changes nothing already open. Vantage staff's idle sign-out is never
   longer than anyone else's.
5. **A security control changes only with a second Vantage Administrator's approval** (`limit_approvals`, following
   ADR-0013): one holder of `platform.settings` asks for one value with a reason of at least ten characters; another
   holder approves, or denies with a note; never the one who asked. One open request per limit and person; it lapses 24
   hours after it was asked. The ceiling and floor are checked when it is asked and again when it is carried out. Only the
   one who asked carries it out, for exactly the value approved, once: the approval is used up inside the transaction
   that saves the limit, so the two commit or roll back together. The holders who may answer are told without the
   reason, and it waits for them under Waiting on you. On the Limits page only holders of `platform.settings` read why
   somebody asked; the reason is also kept in the audit trail, as a credential change's is (ADR-0013). Every step is audited as enterprise (`limit_change_requested`, `_approved`, `_denied`, `_cancelled`,
   `limit_changed`), and the change's history row names the approver.
6. `PUT /api/platform/runtime` refuses `limits` (`use_limits`) and `announcement` (`use_announcements`).

### 3. Announcements

1. A table, `announcements`: the message (300 characters at most), a start (now, or up to 90 days ahead), an end (or
   none: shown until withdrawn; never more than 366 days after the start), and who posted, edited and withdrew it. Never
   deleted: it is withdrawn, and its history still reads.
2. **The service's** (`platform.settings`, `POST /api/platform/announcements`): shown in the app, in both consoles and on
   the sign-in page; ten at most showing or waiting to.
3. **A Unit Instance's** (`org.settings`: Lead Unit Managers and Unit Managers, `POST /api/orgs/:orgId/announcements`):
   shown in the app to the Unit Instance's members (with its name), and in its console header to its members and the
   holders of a role there that has not lapsed; five at most showing or waiting to. Never on the sign-in page, never in
   another Unit Instance's console, never to Vantage staff outside it. The service's page cannot reach one. Audited in
   the Unit Instance's own trail as `instance_announcement_posted`, `_edited` and `_withdrawn`.
4. Editing one that is showing keeps its start (`already_showing`); one that has ended or been withdrawn is closed
   (`announcement_closed`).
5. **On time without a reload.** `GET /api/me/announcements` (any signed-in person; `org` for a console's own Unit
   Instance, `platform=1` for the service's alone) and `GET /api/auth/setup` (the sign-in page, the service's only) send
   what is showing now, each with its end, maintenance planned ahead, the next moment any of that changes
   (`nextChangeAt`) and the server's time. The page reckons the time by the server's clock, hides each announcement at its
   end, reads again at the next change, and reads quietly every 60 seconds while it is visible. These are background reads
   (`x-vantage-background: 1`): they never keep an idle session alive. The route stays open during maintenance, as
   `/api/me` does.
6. The one announcement an older build kept among the settings becomes the first announcement, shown from the upgrade
   until withdrawn, with a history row by the service; an archive import from before this build carries its announcement
   the same way (`carryLegacyAnnouncement`).

### 4. Maintenance planned ahead

1. A table, `scheduled_maintenance` (`platform.maintenance`, `POST /api/platform/maintenance/schedule`): a reason for the
   staff and the trail (at least ten characters), a message for everyone (or the standard notice), a start at least a
   minute and at most 30 days ahead, and a planned end within a week of the start; never two overlapping.
2. Everyone is told in advance, on every page and on the sign-in page, without the reason. Before it starts it may be
   moved or cancelled (with a note), each in its history. Once it has closed the service, a signed-in page keeps it, with
   its planned end as it stands, until the service opens again; the sign-in page and the Vantage Administrator console
   say maintenance is on in their own words instead.
3. **At its start the service closes on its own**, as a person would close it (ADR-0011): `maintenance_on` in the trail
   by the service, naming who scheduled it and why. A timer set to the second, with the one-minute sweep as a net, does
   it. If maintenance is on already, the window is marked started and the service stays as it was closed. A start that
   passed while the service was down closes late if its planned end is still ahead; otherwise the window is marked missed
   and the staff are told it never started.
4. **At its planned end the service opens again on its own** (decided 2026-11-29, "Reopen on time"):
   `maintenance_off` in the trail by the service, with how long it lasted, and the staff are told. Maintenance a person
   started still ends only when somebody ends it, as ADR-0011 has it, and a window that found the service already closed
   never opens it. While a scheduled window holds the service closed, the staff may move its planned end (more than a
   minute ahead, within a week of its start; nothing else about it changes) or end it sooner from Maintenance.

### 5. The pages

1. Vantage Administrator console: **Settings** (the three names in place, links to the other settings pages, every
   change), **Announcements**, **Limits** (by group, each with its value, the deployment's value and variable, the
   floor, the last change, open requests with Apply, Approve, Deny and Withdraw, and its history), **Feature flags**,
   **Metrics** and **AI** each with history, and **Maintenance** with the schedule, its last 30 days and its history.
2. Unit Manager console: **Settings** (name and short name in place, the Vantage access switch, every change), **Work
   and reports** with "last changed" and history for claim expiry and report period, and **Announcements**.
3. One banner for the app, both consoles and the sign-in page (`src/components/AnnouncementBanner.tsx`), light enough
   for the pages every session loads first. Its region is on the page before anything shows, so a screen reader hears
   one that appears later.

## Consequences

- A setting's value is recoverable from its history even where its audit entry was cut short.
- A limit can only be lowered from the console. Raising one past what the deployment allows takes a new deployment
  value.
- A page left open reads the announcements once a minute while visible, and at each start and end.
- Scheduled maintenance that runs long needs its end moved before the planned end passes; otherwise the service opens
  on time.
- Changing a security control takes two holders of `platform.settings`. With only one, the console cannot change it,
  and the Limits page says so.

## Tests

`tests/server/consoleSettings.test.ts`: a change keeps who, when and the whole value before and after, an unchanged one
nothing, a history row cannot be changed and older ones are paged; a Unit Instance's history is read only by its console
roles; `PUT /runtime` refuses announcements and limits; every limit shows its ceiling, and a value above it or below the
floor is refused with nothing changed; a lowered limit applies to the next request, is held when the deployment allows
less, and follows the deployment again; a security control needs a second Vantage Administrator, for exactly the value,
carried out once by the one who asked, shortening idle sessions, lapsing after its time, and a denial needs a note; an
announcement appears at its start and goes at its end, on the sign-in page and in each console; a background read
leaves the session alone and is open during maintenance; a Unit Instance's reaches its members and role holders only;
announcements and windows are checked; maintenance scheduled ahead is told without its reason, closes the service at its
start, stays on a signed-in page until it opens again, opens it at its planned end, keeps it closed when its end is moved, and never ends maintenance a person started;
the old announcement is carried over. `tests/server/migrations.test.ts`: 047 on a database from 046.

`tests/browser/68-console-settings.spec.ts`: the pages open with no serious accessibility violation; a setting changed
in place shows who and the value before and after; a limit above the deployment's value is refused at its field and a
lower one applies; an announcement appears and goes on time on a page already open, and shows on the sign-in page; a
Unit Instance's reaches a member and not an outsider; scheduled maintenance shows on the sign-in page without its reason
and goes when cancelled.
