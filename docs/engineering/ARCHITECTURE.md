# Architecture

A modular monolith. One Node.js process serves the API and the compiled client. The data layer today
is SQLite. The production target is PostgreSQL (ADR-0003). The tables are defined in `server/db/schema.sql` and the
numbered migrations.

```
browser (React 19, Vite build, Tailwind, TanStack Query, service worker + IndexedDB outbox; every asset served locally)
   │  HTTPS 443 → reverse proxy (TLS) → app
   │  /api/* JSON · cookie session · x-vantage-client CSRF header
   ▼
Node 22 · Express 5 · TypeScript run directly (no server build step)
   ├─ auth/      sessions, TOTP, passkeys, CAC (direct mTLS or trusted proxy), limiter
   ├─ authz/     scope resolved per request from the session; record visibility
   ├─ routes/    auth, me, records, work, record, org, correspondence, support, admin, demo, misc
   ├─ services/  work (queue, claims), cases (history, stages, entries, handoffs, calculation),
   │             record (Record, workload, drafts, career), records, recordMoves (moves and their
   │             lineage), timeline, intake (imports), demo, org, metrics,
   │             reports, correspondence, retention, personnel, audit, telemetry, ai, email,
   │             comments (discussion and requests), notifications
   └─ db/        schema.sql (idempotent), numbered migrations, ranks seed
   ▼
SQLite (better-sqlite3, WAL) on a local volume · attachments and source files as BLOBs today
```

`shared/` holds domain logic used by both sides:
- `caseModel.ts`: stages, event kinds and their zod schemas
- `procedures.ts`: the 2-Way UMT procedure, progress derivation, the candidate calculation
- `money.ts`: exact cents
- `record.ts`: definitions and limits; career schemas
- `recordKindTable.ts`: the registry of record kinds (store, writer, corrector, system of record); `recordKinds.ts`: the
  classifier that reads an activity as an award or training, and what an entry becomes when it moves
- the quick-log parser, metrics, bullet and narrative composition, period comparison, duplicate screening, CSV mapping,
  JEPES and FITREP coaching, and permissions
- the zod schemas that validate every write

## Data model (new in 5.0)

`users`, `ranks`, `sessions`, `tokens`, `passkeys`, `recovery_codes`, `units` (tree), `roles` (per unit, bitmask),
`unit_members`, `member_roles`, seven record tables (`activities`, `projects`, `tasks`, `goals`, `trainings`, `awards`,
`counselings`) sharing `user_id`, `unit_id`, `visibility`, `version`, `frozen_at`, `deleted_at`, plus `readiness`,
`attachments`, `notifications`, `audit_log`, `email_log`, `maradmins`, `maradmin_user_state`, `ai_usage_daily`, `meta`.

Added since: `source_files`, `import_jobs`, `work_items`, `work_actions`, `work_views` (spreadsheet intake and the
workbench); `report_drafts`, `report_revisions` (Report Studio, one revision per save with its own source snapshots);
`contacts`, `threads`, `thread_messages`, `thread_links`, `connectors` (correspondence); `product_events` (usage and
reliability); and `record_lineage` (an entry moved between activities, awards and training, with the row as it stood
before).

## Module boundaries

| Boundary | Owns | Talks to |
|---|---|---|
| Identity and sessions | accounts, sessions, MFA, CAC | authz |
| Organization and authorization | units, memberships, roles, scope | everything, read-only |
| Work | work items, queue, claims | cases, intake, correspondence |
| Cases | `work_events`, stages, research, controls, handoffs | work, procedures |
| Imports | source files, jobs, lineage | work, cases |
| Record and career | projections of events; drafts; career | cases (read), records |
| Records (personal documentation) | activities, training, awards, counseling, goals; moves between activities, awards and training, and their lineage | metrics, reports, the timeline (read-only) |
| Reporting | metrics, reports, analysis, workload | read-only over the above |
| Discussion and notices | `comments` (comments, requests, answers, assignment notes), `notifications`, the notice catalogue | records and work (read), authz |
| Audit and telemetry | audit chain, product events | written by all |
| Administration | runtime settings, governance, exports | operators only |
| Demo | synthetic workspaces | org, work, cases (demo database only) |

## Request path for a case write

route → `scopeFor(session)` → service opens a transaction → reload the row → authorize against the row
→ check the version → validate the body per kind → append an event → update the row and its version
→ commit. The client invalidates the item, the queue, the Record and the workload queries after every
write.

## Configuration

Environment variables, validated at startup (`server/config.ts`). Dangerous combinations are refused:
- production without a 32+ character secret, a setup token, or an HTTPS public URL;
- CAC proxy mode without a shared secret;
- demo mode in production or alongside CAC, email, AI or the MARADMIN feed;
- under `VANTAGE_DEPLOYMENT_PROFILE=mcen`, any public-internet service of the legacy site (IndexNow,
  search verification, Cloudflare client addresses, Resend or direct mail, self-registration, no consent
  banner, a separate public-site address);
- `VANTAGE_TOPOLOGY=dedicated` on a database that already holds more than one Unit Instance;
- `VANTAGE_TEST=1` without `NODE_ENV=test`, and `VANTAGE_DEPLOYMENT_PROFILE=mcen` without
  `NODE_ENV=production` outside the test suite.

Deployment profiles, topology and the three configuration boundaries (infrastructure, enterprise, Unit
Instance) are in [ADR-0007](ADR/0007-mcen-enterprise-deployment-and-unit-instances.md). See `.env.example`.

The Unit Instance is a security boundary in the backend, not only a label: operations naming two units,
and references carried by id, are checked for the instance they belong to, and migration 016 keeps the
same rules in the database. See [ADR-0008](ADR/0008-unit-instance-data-isolation.md), which also records
why PostgreSQL row-level security waits for the PostgreSQL adapter.

An account is the person for a whole career; memberships change around it and are kept as history
(`unit_membership_periods`, written by triggers from migration 018). A transfer accepts an invitation into
the existing account, a proven EDIPI is changed only by Vantage support, and an account shared by two
Unit Instances is governed once. See [ADR-0009](ADR/0009-identity-and-unit-membership.md).

Authority has three tiers with explicit names: Vantage Administrators and other Vantage staff run the
service (`platform_roles`), Unit Managers run one Unit Instance's structure (`org_roles`, only while they
belong to it), and unit roles in the chain of command read what is shared with their units. Checks ask for
permissions, never role names, and no one at either upper tier can widen their own reach. See
[ADR-0010](ADR/0010-vantage-administrator-and-unit-manager.md).

## Records

Each kind of record keeps its own store, named in `shared/recordKindTable.ts` with who writes it, who may correct it and
which outside system holds the official copy. An Activity is work a person did, and never stands in for an award, a
course, a counseling or a duty. An entry already in Activities that reads like an award, training or duty stays there
until its owner moves it. `activities.kind_confirmed_at` records when its owner said such an entry is work they did.
- **Award.** An award keeps who recorded it (`awards.recorded_by`). A leader's recommendation is never its subject's to
  change, and an award a leader recorded for a Marine is the leader's and the chain's to change, not the Marine's.
- **Files.** A record's files live in `attachments` and are reached only through the record: `canRead` to list and
  download, `canEdit` to add, correct and remove.
- **Timeline.** The person's timeline (`GET /api/record/timeline`) is read from each store on request and never stored.
- **Moves.** An owner moves an entry between activities, awards and training, or from an activity to duty, in one
  transaction that carries its files and comments. The move keeps the row as it stood in `record_lineage`, is audited at
  both ends and can be undone. Nothing moves on its own, and migration 023 moved nothing. See
  [ADR-0015](ADR/0015-core-record-architecture.md).

### Duty

A duty (`duties`, migration 031) is scored on the server under the version in force on its first day and keeps that
score ([ADR-0023](ADR/0023-duty-records.md)).
- It counts only once a reviewer in its unit approves it, at approved points kept apart from the calculated ones.
- One rule (`dutyReviewOptions` in `shared/dutyReview.ts`) says who may approve, return, reject, reopen or set points.
  The server enforces it and sends its answer with every duty it reads.
- Each decision is a row of `duty_reviews` (migration 032) and an audit entry.
- Nobody decides their own duty unless a role someone else gave them names Approve own duty.

See [ADR-0024](ADR/0024-duty-review-permissions-scoring.md).

### Training evidence

A training's files are its evidence. Each says what it is (`kind`) and what it shows (`description`), both from
migration 033, is validated by content on the server with `inspectAttachment`, and is exactly as reachable as the
training it hangs on ([ADR-0025](ADR/0025-training-evidence.md)).

### Counseling

- A counseling a leader writes is a draft only they read. It may be shared with its Marine for review, and it is
  finalized.
- Once final it changes only by amendment, which keeps what it replaced in `counseling_revisions` (migration 035).
- One rule (`counselingOptions` in `shared/counseling.ts`) says who may share, finalize, amend or acknowledge.
- Its worksheet is one structured document that the preview, the print page and `server/lib/pdfCounseling.ts` all
  draw. The PDF is never stored.

See [ADR-0027](ADR/0027-counseling-workflow-navmc-2795.md).

### Analytics

A unit's analytics (`GET /api/org/units/:unitId/analytics/:section` and `.../drill`) are built in
`server/services/unitAnalytics.ts` from the report center's readers. Each source record says which bar of which visual
it counts in, and `shared/unitAnalytics.ts` adds them into figures and filters them for a drill, so a drill lists
exactly what its figure counts. `src/components/analytics/` draws every chart, with its table and its drill
([ADR-0028](ADR/0028-unified-analytics.md)).

### Drafts

A draft lives with its kind: a goal, award, training entry, task or personnel change saved to finish later is a row of
`form_drafts` (migration 037). It is its author's alone and is read by nothing that counts or lists records.
- It is sent through its kind's own route with `?draft=`, which checks it as any new record and removes it in the same
  transaction (`consumeDraft` in `server/services/drafts.ts`).
- `GET /api/drafts` reads every kind of draft from where each is kept, on request, and stores nothing.

See [ADR-0030](ADR/0030-drafts-in-context.md).

## Discussion and notices

What is said is said on the record or work case it is about, never in a chat
([ADR-0031](ADR/0031-workflow-messages-and-notices.md), migration 038).

**Discussion.** Its Discussion is the `comments` table, whose `kind` is one of:
- a comment;
- a question or a review request to one named person (open until answered, withdrawn or closed by its workflow);
- the answer to one;
- the note a task or goal assignment carries.

A work case takes requests but no free comments. One rule, `speaks()` in `server/services/comments.ts`, says who may
write, be asked, be named, be offered in the picker or be told of a comment: someone who reads the record by their own
access (`ownScope` in `server/authz/scope.ts` leaves out Vantage access) and belongs to its Unit Instance, or is its
Marine on a record that is private or in no unit.

**Notices.**
- Every notice is of a kind named in `shared/notifications.ts`, which puts it in a group. `notify()` refuses any other
  kind.
- `notify()` never tells someone about their own action or tells an inactive person, and skips a group its person
  turned off (only Discussion, Work updates and Announcements may be).
- A notice names its Unit Instance, the record or case it is about (`entity`, `entity_id`) and who acted. One about a
  record never carries what anybody wrote.
- A kind that coalesces (`comment_added`, `counseling_comment`) keeps one unread notice per person, kind and record and
  counts what it stands for (`count`, under a partial unique index). Every other kind is sent at most once per dedupe
  key.
- `GET /api/me/notifications` checks each notice again as it is read (`readableEntity`, batched, at most 2,000 scanned
  per page), hides one whose record its reader can no longer open, counts unread the same way, and reads the record's
  name only then.
- A destroyed or anonymized record takes its notices with it (`forgetNotices`), and a moved one takes them along
  (`moveNotices`).
- The `notifications_expire` job runs every six hours and removes notices older than 180 days, except those a person's
  or a Unit Instance's legal hold keeps. A hold on every Unit Instance stops it. A run that finds any due is recorded
  as a disposition run.

## Lists and permissions

A list that is limited decides which rows its reader may see before it cuts, and says when it is cut
([ADR-0032](ADR/0032-performance-accessibility-responsive.md)).
- Many people's permissions are built at once by `scopesFor` in `server/authz/scope.ts`, from five statements and the
  same builder as `scopeFor`.
- Migration 039 adds indexes only. The period indexes are on the exact expression `periodClause` writes, and the
  analytics reads name them (`INDEXED BY`).
- In the browser, `Table` requires a caption, `Dialog` gives focus back, `Tabs` pairs with `TabPanel`, and
  `keepFocusClear` in `src/lib/keyboard.ts` keeps keyboard focus out from under the sticky header and the tab bar.

## Correspondence

A thread carries three separate dates, not one: `response_at` when somebody replied, `ksd_at` when the knowledge that
was asked for arrived, and `resolved_at` when the matter closed. They move independently, because a reply that answers
nothing is still a reply. Links between a thread and the work it is about live in `thread_links`, so one email about a
hundred documents is stored once and counted once.

Imported HTML is sanitized on the server before it is stored, from an allowlist. Remote images are removed rather than
fetched, and the reader is told. Mailbox connectors record which Microsoft national cloud they belong to. It is never
inferred from an address, because a US-Gov tenant answers on different hosts and asking the commercial ones reads
nothing while looking like success.

## Product events

`server/services/telemetry.ts` holds a closed catalog: every event name and every property is declared there, and
anything undeclared is dropped with a reason rather than stored. A property may be a number, a boolean, or one of a
fixed set of words, so there is nowhere for a draft, a workbook cell, an email body, or a keystroke to go. Outcome
events (rows committed, a thread moved, a revision saved) are raised by the server, where the count is exact. Intent,
timing and abandonment are raised by the client, because a form somebody closed never reached the server. Nothing is
raised twice.

Three durations are kept in three columns of `product_events` and never added: how long a form was open (`form_ms`), an
estimate of active editing (`active_editor_ms`), and the work duration a person confirmed
(`confirmed_work_minutes`). `server/services/usage.ts` reports them side by side, and withholds any breakdown fewer
than three people produced.

## Offline

The service worker (`public/sw.js`) caches the app shell and hashed assets. Its install keeps the application's document
with every script and stylesheet that document names, or fails and leaves the last release's worker and files in place.
API calls never touch the cache, so Vantage opened without a connection does not reach the signed-in app: it shows
sign-in with the connection error where that page's code is on the device, and otherwise says the page could not load
offline. A page already open keeps working. Quick Log saves that fail with a network error go to an IndexedDB outbox
(`src/lib/outbox.ts`) and replay when the shell opens, when `online` fires or when the user presses Try again now behind
the queued badge. The browser fires `online` only when it saw the connection go, so while entries wait that the server
has not refused, the shell also tries when the page is come back to and on a timer, after a minute at first and then
twice as long each time up to 15 minutes (`useOutboxFlush` in `src/components/shell/hooks.ts`). Those tries are
background requests, which never keep an idle session alive. Nor does what follows a try by the timer: the usage figures
go in the background, and the lists the entry changed are read again at the person's next input or return. A 502 to 504
is no answer, so the entry waits on; any other refusal is kept with the entry until its person tries again or discards
it. Duplicate replays are absorbed by the fingerprint unique index (`idx_activities_fingerprint`): the entry leaves the
queue, and the notice counts it apart from those that synced. A queued entry outlasts a session that ends by itself; the
next sign-out the server answers in that browser empties the queue (VANTAGE-SEC-007).

## Client conventions

- Pages are under `src/pages`, shared UI in `src/components/ui`, and API and query hooks in `src/lib`.
- The menu is defined once in `src/config/nav.ts` ([ADR-0016](ADR/0016-information-architecture.md)): Today
  and Settings, and six groups (Work, Records, Personnel, Training & Development, Evaluations & Reports,
  Administration), with Help at the foot. A page keeps its address when it moves between groups.
- A screen that is a tab and a screen that is a destination are the same component. A page rendered inside a tab takes
  `embedded`, and `PageShell` in `src/components/common.tsx` is what `embedded` switches: the tab already names the
  section, and the page keeps its own line and actions.
- `movedTo` and `MOVED` in `src/config/nav.ts` send every retired path (`/queue`, `/studio`, `/correspondence`,
  `/activities`, `/records`, `/readiness`, `/assist`, and the old `?tab=` addresses of `/work`, `/record`, `/career`,
  `/reports` and `/team`) to the page that absorbed it.
- Theme tokens are CSS variables (`--canvas`, `--surface`, `--ink`, `--accent`, semantic colors) on `:root`, switched by
  `data-theme` and `data-accent`. Tailwind maps them with alpha support. Every muted tone is chosen to clear WCAG AA
  against the darkest surface it can land on, which the axe spec checks in both themes.
- Forms use a generic `RecordDialog` that handles validation errors, version conflicts, and toasts.

## Scale

One instance is comfortable to roughly 1,000–1,500 people. `scripts/scale-check.ts` measures it, and
`docs/deployment-scale.md` records the numbers and why the deployment federates on the command boundary rather than
centralizing.

## Tests

- `tests/server/`: node:test, HTTP level, in-memory SQLite. They cover the case model, Record,
  permission boundaries, MFA, passkeys (mocked), imports, digests, the AI mock, instance export and import, the
  typed metric engine, workbook parsing, the workbench, typed goals, report provenance, correspondence and connectors,
  the analytics catalog, demo isolation, and migrations from a v7 database.
- `tests/browser/`: Playwright on the built client:
  - they cover setup, sign-in, quick log, CSV round-trip, PDF, TOTP, passkeys (CDP virtual authenticator), invites,
    the unit dashboard, counseling, the offline queue, phone layout, metric drill-down, the workbench, Report Studio,
    correspondence and the usage console;
  - `server.ts` runs an accounts-mode instance;
  - `demo-server.ts` runs a demo instance for `22-demo.spec.ts`, which automates the synthetic demo's main path;
  - axe runs in both themes;
  - four viewports are checked for sideways scrolling;
  - every destination opens and every retired path still redirects (`17-navigation.spec.ts`).

SQLite passing is not proof of PostgreSQL behavior (ADR-0003).
