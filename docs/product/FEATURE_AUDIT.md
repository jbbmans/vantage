# Feature audit: what to keep, merge or remove

**Status:** decided, 2026-12-14 ([ADR-0081](../engineering/ADR/0081-feature-audit-outcome.md)). Part 5 of the
platform redesign (`docs/product/REDESIGN_PLAN.md`). **Nothing is removed by this document.** Each item below set out a
proposal; what was decided is at the end, and nothing was chosen for removal.

## How to read it

For each candidate the plan named: what it is, who can reach it, what it overlaps, everything that depends on it, what
the usage figures say or will say, a proposal, and what the proposal would cost. The dependency lists were read from the
code on `main` at `85a5180`; a removal that skips anything listed would leave a dead link, an orphaned table or a broken
test.

**The figures.** The Vantage Administrator console's Usage page counts page views by **surface**: how many people opened
each one and how often, with any group of fewer than three people withheld. Until this change several candidates shared
a surface with pages nobody proposes to remove, so their counts could not answer the question:

| Candidate | Counted until now as | Counted from this change as |
| --- | --- | --- |
| Statistics | `studio`, with the writing studio and the Report library | `statistics` |
| Report library | `studio` | `library` |
| Unit dashboard | `team`, with the Personnel overview, roster and workload | `unit_dashboard` |
| Invitations, Roles, Units, Access log | `team` | `team_admin` |
| Career plan | `career`, with training, awards and counseling | `career_plan` (and `training`, `awards`, `counseling`) |
| Analysis | `reports` | `reports` (unchanged) |
| Goals | `goals` | `goals` (unchanged) |
| Correspondence | `correspondence` | `correspondence` (unchanged) |

One mapping (`shared/usageSurfaces.ts`) now serves the page views, the errors pages report, and the list the server
accepts. Errors in either console were counted as `dashboard`; they now count as `operator`, as the consoles' page views
already did. Builds before this one keep sending `career` from a tab left open; it is still accepted, and it reads as
"all four career pages" for the days before the release.

**Recommendation:** decide Correspondence, Goals and Analysis now, from the figures already kept; decide the rest after
30 days of the new surfaces.

---

## 1. The unit administration pages: Invitations, Roles, Units, Access log

**What they are.** Four pages under Administration (`/team/invitations`, `/team/roles`, `/team/units`,
`/team/access-log`) that let a unit leader run their own unit: invitation links and join codes, the unit's roles and who
holds them, the units beneath theirs, and who opened which Marine's record.

**Who reaches them.** Anyone holding the unit permission in some unit: Manage members (Invitations), Manage roles or
Manage units (Roles), Manage units (Units), View access log (Access log). The default SNCOIC role and the roles above it
hold the first three; the SNCO role holds View access log. A Unit Manager reaches them too, since `org.members`,
`org.units` and `org.roles` confer the unit permissions in every unit of the Unit Instance.

**What they overlap.** The Unit Manager console's People, Units and teams, Unit roles and Audit trail sections do the
same kinds of thing **for the whole Unit Instance**, and only for holders of a Unit Instance role.

**What depends on them.**

- Pages: `src/pages/team/Invites.tsx`, `JoinCodes.tsx`, `Roles.tsx`, `Units.tsx`, `UnitAudit.tsx`, rendered by
  `src/pages/Team.tsx`; reached from `src/config/nav.ts` and `src/lib/teamAccess.ts`.
- Server: the unit administration routes in `server/routes/org.ts` (invites, join codes, roles, units, the unit access
  log), each in `server/authz/privilegedRoutes.ts`.
- Links from elsewhere: a Marine's page links to their entries in the Access log.
- Tests: `tests/browser/04-team`, `17-navigation`, `19-overlays`, `27-finished-features`, `34-audit-anchors`,
  `39-information-architecture`, `47-duty-review`, `63-member-analysis`, `65-audit-person`, `mobile`; the server suites
  for unit isolation and privileged routes.

**Proposal: keep the functions, merge the pages.** Taking these away would leave a section leader with no way to invite
a Marine or see who read their Marines' records unless they were made a Unit Manager, which is far broader authority
than the job needs (ADR-0013's least privilege). Instead, each function should be one component, shown in the console
for the Unit Instance and on the unit page for one unit, so the two cannot drift. This is work for the console redesign
(part 1), not a removal.

**Cost of the proposal.** Moderate: four components shared between two shells, with the browser tests above updated.

---

## 2. Analysis, Statistics and the unit dashboard

**What they are.**

- **Analysis** (`/reports/analysis`): what a person's record shows for a period, with the written narrative, the
  takeaways and the analysis PDF (ADR-0070). A leader opens a Marine's from their page (ADR-0050).
- **Statistics** (`/reports/statistics`): one's own record month by month over a range, with the Statistics report
  (ADR-0051). The same view is the Statistics tab on a Marine's page for a leader who manages them.
- **Unit dashboard** (`/team/dashboard`): a unit's output, documents, duty, training and roster in figures that open the
  records they count (ADR-0028).

**What they overlap.** Analysis and Statistics both describe **one person's record over time**: Analysis by period with
words, Statistics by month with counts. The unit dashboard describes **a unit**, a different subject, and overlaps them
only in the charts it shares.

**What depends on them.**

- Analysis: `src/pages/Reports.tsx`; `server/services/analytics.ts` and `analyticsPdf.ts`; the writer; links from Today,
  a Marine's page, the Report library and the help; browser tests `02-records`, `06-a11y`, `17-navigation`, `22-demo`,
  `31-narrative`, `63-member-analysis` and five more; `tests/server/analyticsScope` and the PDF suites.
- Statistics: `src/pages/Statistics.tsx` (a thin page around `src/components/MarineStatistics.tsx`, which the Marine's
  Statistics tab also uses); `server/services/statistics.ts`; the Statistics report in the Report library; browser tests
  `55-a11y-widths`, `66-marine-statistics`; `tests/server/marineStatistics`.
- Unit dashboard: `src/pages/team/UnitDashboard.tsx`; `server/services/unitAnalytics.ts`; the unit report in the Report
  library; browser tests `04-team`, `17-navigation`, `51-analytics`, `58-date-ranges`; `tests/server/unitAnalytics`.

**Proposal: fold Statistics into Analysis; keep the unit dashboard.** One page for one's own record: Analysis gains a
"By month" view that is today's Statistics, and the menu loses an entry. The Statistics report stays in the Report
library, and the Marine's Statistics tab is unchanged, since it serves a leader. `/reports/statistics` should keep working
as a link that opens the new view. The unit dashboard answers a different question and stays.

**Cost of the proposal.** Small: the component already exists and is shared; a tab, a redirect, the menu entry, the help
topic and two browser tests.

---

## 3. Goals beside the career plan

**What they are.**

- **Goals** (`/goals`): targets with measurable progress, typed (increase, decrease, threshold, completion) and counted
  automatically from records where they can be, set by a person for themselves or **assigned by a leader**, private or
  shared with a unit, for a period (a quarter by default).
- **Career plan** (`/career`): one's own next steps toward where one is headed (PME, certifications, education, the next
  evaluation), each planned, in progress, done or dropped, with its source. Private: a leader never sees it.

**What they overlap.** Both are "things to get done, with a date". They differ in who sets them (a leader may assign a
goal; nobody sees another's career plan), in measurement (a goal has a figure; a step is done or not), and in time (a
period against a career).

**What depends on them.**

- Goals are woven through the application: Today's reminders, the weekly digest, notifications, comments, drafts,
  analytics and the analysis PDF, AI drafting, a Marine's personnel record, the personal export, the privacy inventory
  and the console's organization data (`server/services/goals.ts` and fourteen other services); the `goals` table;
  `tests/server/typedGoals` and browser tests `02-records`, `16-usage`, `22-demo`, `39-information-architecture`,
  `53-drafts`, `55-a11y-widths` and two more.
- The career plan: `career_steps` and `career_profiles`, read by the record service, the personal export, record import,
  the privacy inventory, exports and the demo; the Profile page; browser tests `06-a11y`, `17-navigation`, `22-demo`,
  `55-a11y-widths`.

**Proposal: keep both, and say the difference on each page.** Merging the two would either give the career plan a
leader's reach it must not have, or strip goals of the measurement leaders use. The figures should still be read: if
`career_plan` is opened by few people after 30 days, a career step could become a goal without a figure, kept private,
in a later change.

**Cost of the proposal.** Very small: a sentence on each page pointing to the other.

---

## 4. Correspondence

**What it is.** `/work/correspondence`: threads of correspondence with contacts, each moving from draft through sent and
awaiting a reply to resolved, with replies owed counted in the menu; messages imported from `.eml` files; a thread can be
linked to a case as its follow-up record. Mailbox connections to Microsoft 365 (read-only, national clouds named) are
built, with their sign-in and syncing, and **off unless `VANTAGE_M365_CLIENT_ID` is set** (`docs/security.md`); whether
they are wanted on MCEN is open question I-22 in `docs/engineering/INFRASTRUCTURE_QUESTIONS.md`.

**What it overlaps.** Nothing else in Vantage tracks correspondence. Outside Vantage, Outlook does most of it.

**What depends on it.**

- Pages: `src/pages/Correspondence.tsx` and seven components in `src/pages/correspondence/` (about 720 lines).
- Server: `server/routes/correspondence.ts`, `server/services/correspondence.ts` and `connectors.ts` (about 1,300
  lines), with the HTML sanitizer and the import parser.
- Data: `contacts`, `threads`, `thread_messages`, `thread_links`, `connectors`, `connector_auth_states`, with their
  boundary triggers, privacy inventory entries, export lanes and retention.
- **Cases:** `thread_links` ties threads to cases, and the case page lists them (`ThreadsForItem` in
  `src/pages/Workbench.tsx`). Removing Correspondence removes that link.
- The Usage page's Correspondence block (threads started, messages imported, days to a reply), the menu count, and the
  sample screens on the public site.
- Tests: `tests/server/correspondence`, `correspondencePaging`, `correspondenceParsing`; browser tests
  `15-correspondence`, `06-a11y`, `17-navigation`, `27-finished-features`, `55-a11y-widths`.

**Proposal: decide from the figures already kept.** Read the Usage page's `correspondence` surface and its
Correspondence block for the last 90 days. If threads are being started and linked to cases, keep it and settle I-22.
If not, remove it in one change that takes the pages, routes, services and connectors, keeps the tables read-only for
one retention cycle so nothing kept is lost, drops the case link, and updates the tests above.

**Cost of removal.** Large but clean: about 2,000 lines out, a migration that retires six tables after the retention
cycle, and the case page losing its threads.

---

## 5. The résumé form

**What it is.** The writer's third form beside JEPES and FITREP: an entry written as a résumé line, with the JEPES
sentence spelled out and no date. It is offered as a bullet style on the Analysis page and on an entry's page, and the
report query and the writer's package accept it.

**What depends on it.** `'resume'` in `shared/bullets.ts`, `shared/writer/package.ts`, `lexicon.ts`, `realize.ts` and
`coach.ts`; the style choice in `src/pages/Reports.tsx` and `src/pages/RecordDetail.tsx`; the `style` field of the report
query (`server/routes/misc.ts`); `tests/server/bulletRanking` and `shared`, and browser test `53-drafts`.

**The figures.** None: no usage event records which bullet style is chosen.

**Proposal: keep it.** It costs little, it is the only output written for a Marine leaving service, and nothing measures
it to argue otherwise. If it is to be weighed later, the style chosen should be counted first.

---

## Words

Places where the same thing is called two names, to settle in the same pass:

- The writing page is **Packages** in the menu and "Write a JEPES or FITREP report" in its own description.
- **Personnel** in the menu is `/team` in the address, and the **Unit dashboard** sits under Reports & Analytics in the
  menu but at `/team/dashboard`.
- The Analysis page's component and its PDF are "Reports" and the "performance analysis" in the code; only the user
  sees "Analysis". Nothing user-facing is wrong here; it is noted so a later change does not introduce a third name.

## What is asked

1. **Unit administration pages:** approve "keep the functions, merge the pages into one component each" as part of the
   console redesign.
2. **Statistics:** approve folding it into Analysis as "By month", keeping the report and the Marine's tab.
3. **Goals and the career plan:** approve keeping both, with a sentence on each, and reading `career_plan` after 30
   days.
4. **Correspondence:** read the last 90 days of its figures and choose keep (and answer I-22) or remove.
5. **Résumé form:** approve keeping it.
6. **Words:** approve renaming the writing page's menu entry to match its description, or leave it.

## What was decided

On 2026-12-14, recorded in [ADR-0081](../engineering/ADR/0081-feature-audit-outcome.md):

1. **Unit administration pages:** approved. Each function becomes one component, shown in the console and on the unit's
   pages.
2. **Statistics:** approved. It folds into Analysis as "By month"; the report and the Marine's tab stay.
3. **Goals and the career plan:** approved. Both stay, each page says how it differs from the other and links to it, and
   `career_plan` is read once it has counted for 30 days.
4. **Correspondence:** kept. A Unit Instance can turn it off (ADR-0079); I-22 stays open.
5. **Résumé form:** kept.
6. **Words:** approved. The writing page is "Write a JEPES or FITREP report" in the menu and at the top of the page,
   and what it holds is a report throughout. The other two notes under Words are left as they are.

The specification's "films" name no feature chosen for removal, and the application does not show the word, so nothing
changes for it.
