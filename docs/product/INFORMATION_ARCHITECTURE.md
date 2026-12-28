# Information architecture

The menu is Vantage's top-level structure, defined once in `src/config/nav.ts` and decided in
[ADR-0016](../engineering/ADR/0016-information-architecture.md). The rail, the phone drawer, the tab bar, ⌘K, the
G-key shortcuts, the shortcuts dialog, the header, the document title, each page's eyebrow and every sentence that
names a place read it from there.

| Destination | Question it answers | Pages | Route |
|---|---|---|---|
| **Today** (D) | What do I need to do, what am I waiting on, what changed, what can I quickly record? | Leader: your section (unassigned, overdue, blocked, waiting; needs a decision; who holds what). Everyone: your work with next steps, and what is asked of you; waiting on someone else, and what you asked; open to claim; quick capture; since you last looked; record and development; outcomes you logged | `/` |
| **Work** (W) | What work exists, what is mine, what can I claim, where does it stand? | Queue, Tasks, Projects, Error reports (for those who read the unit's shared records), Correspondence, Reference (F) | `/work/…`, `/reference` |
| Work item | What is this, what happened, what comes next? | Header with stage and holder; next step with help and a form for that step; candidate calculation; add any entry; history; procedure checklist; who worked this; source; correspondence | `/work/items/:id` |
| **Records** (R) | What have I done, and what backs it up? | Overview (with its tabs Timeline, Drafts and Contributions, ADR-0067), Activities, Awards, Counseling, Duty | `/record/…`, `/career/awards`, `/career/counseling`, `/records/:id` |
| **Personnel** (T, leaders) | Who is in my units, and what do they hold? | Overview, Roster, Workload; a member's page, on their personnel record | `/team`, `/team/roster`, `/team/workload`, `/team/:id` |
| **Training & Development** (C) | Where am I headed, and what have I completed toward it? | Training, Career plan, Goals (G), Readiness, MARADMINs (M, when enabled) | `/career/…`, `/goals`, `/maradmins` |
| **Evaluations & Reports** (P) | What evaluation input do the records give, and what do they show? | Write a JEPES or FITREP report, Analysis, Report library, Unit dashboard (leaders) | `/reports`, `/reports/analysis`, `/reports/library`, `/team/dashboard` |
| **Administration** (A) | Who may do what, and who opened what? | Invitations, Roles, Units, Access log, Unit Manager console (O), Vantage Administrator console | `/team/…`, `/console`, `/admin` |
| Notifications (B, from the header's bell; not in the rail) | What changed on what I am part of, and what is asked of me? | Notices (unread or all, by group, each with its Unit Instance's name); Asked of you / You asked. The bell previews the newest and links here | `/notifications` |
| Help (H, at the foot) | How does Vantage work, and who can I ask? | Field guide (opens with Find your way), Manual, Support | `/help`, `/help/manual`, `/support` |
| Profile (from the account menu and ⌘K; not in the rail) | Who am I on my record? | Rank, billet, unit and MOS; EAS; readiness; open career steps; recent record (ADR-0067) | `/profile` |
| Settings (S, at the foot) | My profile, security, appearance, notices and data | Profile, Security, Appearance, Notifications (with the weekly digest), Your data | `/settings` |

A group appears only with a page the person may open; the server authorizes every page's data regardless.

## Placement rules

- **A page sits in the group that answers its question, and keeps its address when it moves** (ADR-0016). The
  header, the eyebrow and the title say where it is.
- **A page is headed with its menu label**, or that label made specific to the person ("Your record", "JEPES
  readiness"), never a slogan. Its eyebrow is its group, with the unit or view on unit pages.
- **A sentence that names a place uses `placeName()`**, never a hand-written "under Career".
- **Records are what happened; Training & Development is where you are headed.** Awards and counseling are records;
  training sits with the career plan, goals and readiness it feeds.
- **Administration holds who may do what**, both consoles included. A leader's view of people and workload lives in
  Personnel and on their Today, never only in a console.
- Research belongs inside the work item, not in a separate research area.
- **Import belongs beside what it fills** (Import activities on Activities, Import work on the Queue), and export
  beside what it takes out. Both are in ⌘K too.
- Procedure help sits under the step it explains, behind "How to do this".
- Quick capture ("Log activity") is available from every screen (header pill, tab bar and `N`); Today does not repeat it.
- **Secondary controls fold.** On Activities, search, period and layout stay; the other filters fold behind
  "Filters" with a count, and open when a link sets one.

## Where a new user finds each thing

Help → Field guide opens with these answers, linked to the pages this person may open.

| Question | Answer |
|---|---|
| What is Vantage? | One place for your work, records and training, turned into evaluation input you can cite |
| What to do today | Today |
| Where work lives | Work → Queue, Work → Tasks |
| Where records live | Records → Overview, Records → Timeline |
| Where training lives | Training & Development → Training, and → Readiness |
| Where personnel live | Personnel → Overview for any member of a unit; Personnel → Roster, and → Workload, when the person leads a unit or holds a role that sees its members; Roster alone for one who manages its members without reading records, such as a Unit Manager (ADR-0017). A member's page opens on their personnel record |
| How to record | N or Log activity anywhere; New award, New training and New counseling on their pages |
| How to import | Import activities (Records → Activities); Import work (Work → Queue) |
| How to export | Export activities; Export analysis PDF and Export JEPES input PDF (Evaluations & Reports → Analysis); Settings → Your data |
| How to view performance | Evaluations & Reports → Analysis; Training & Development → Readiness; the Unit dashboard for leaders |
| How to view duty | Records → Duty: each duty stood, its hours and points, and where its review stands; a reviewer's queue is its To review tab (ADR-0023, ADR-0024); the Timeline too |
| Where notices and questions are | The bell and Notifications; what is asked of you, and what you asked, on Today too; the Discussion on each record |
| How to find help | Help → Field guide, ⌘K or /, ? for shortcuts, Help → Support |
| How to learn a task | The line under a page's title names its tutorial; Help → Field guide lists every tutorial, and ⌘K finds them (ADR-0034) |

## Audit (2026-10-19, desktop 1440px and phone 390px, every page in the menu)

| Area | Found | Done with the menu (ADR-0016) | Left, and the ADR that took it |
|---|---|---|---|
| Navigation | Seven groups unlike the menu above; awards and counseling under Career; Goals under Record; Team mixing people, figures and administration; Knowledge a catch-all; consoles in the footer; a console's name cut off in the rail | The menu's groups; pages placed by question; consoles under Administration with an outward arrow; long labels wrap | None |
| Naming | Headings unlike the menu: "Targets", a slogan on Reference, every Team page headed "G8", "How Vantage works", "Ask a person" | Heading = menu label, eyebrow = group | None |
| Common actions | Five names for the quick capture; "New entry" opening "New activity"; "Log training", "Track an award", "Record counseling"; "CSV", "Import CSV", "Import a spreadsheet", "Analysis PDF", "Export PDF" | Log activity; New …; Import … and Export … naming what moves; all in ⌘K | Import and export themselves: ADR-0019 |
| Copy | "Under Career" six times; Help's keys listed J, which no longer existed | `placeName()`; Help's keys and the shortcuts dialog read from the menu the person has | None |
| Filters | Six controls in a row on Activities on a desk | Folded behind Filters with a count | None |
| Forms and modals | A create dialog titled differently from the button that opened it | Button and dialog share the "New …" name | The NAVMC 2795 counseling worksheet: done (ADR-0027); the counseling form saves a draft, shares it or finalizes it |
| Cards and dashboards | Today and the Records overview each answer one question; the writing page and Analysis overlap (both read the record for evaluation input) | Left in place, named consistently | Reports and printable output: ADR-0020; unified analytics: ADR-0028 |
| Tables | Wide tables scroll inside their card; no page scrolled sideways at 390px except Help, after its keyboard line grew | Help's keyboard line fixed | Personnel tables: done (ADR-0017; the roster is a list on a phone); performance and responsive pass: ADR-0032 |
| Duplicate workflows | Two ways in for awards and training (an activity, or its own record) | Settled by the move suggestions (ADR-0015); Find your way points to the right place | None |
| Discoverability | Nothing told a new user where things are, how to import or export, or where duty is | Find your way; Getting started links to it | Tutorials: done (ADR-0034), twelve short ones offered under the titles of the pages they are about; duty records: ADR-0023 |
| Drafts | Records → Drafts held only entries drawn from work; a goal, award, training entry, task or billet change had no draft, and closing its form lost the text | Each form saves a draft in context and asks before closing with unsaved text; each page lists its own drafts; Records → Drafts lists every kind, each opening where it is finished, and says who else can read it; Today shows the newest; the menu counts what waits on you | Done (ADR-0030) |
| Messages and notices | Comments on records only, written by anyone who could read the record; a review request, a question or an assignment note had nowhere to go; the bell was the only list of notices, with no groups and no way to turn any off | Discussion on each record and requests on a work case, to one named person; a Notifications page with Notices and Asked of you / You asked; Today shows both; Settings → Notifications turns off Discussion, Work updates and Announcements | ADR-0031 |

## Retired paths

`/queue`, `/correspondence`, `/studio`, `/activities`, `/records`, `/readiness`, `/assist`, and the old `?tab=` forms
of `/work`, `/record`, `/career`, `/reports` and `/team` redirect to their current pages and keep their query string
(`MOVED`, `TABS` and `movedTo` in `src/config/nav.ts`). The menu change in ADR-0016 moved no address.
