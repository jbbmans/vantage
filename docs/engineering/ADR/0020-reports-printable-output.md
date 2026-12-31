# ADR-0020 · Reports and printable output: one document, drawn for the screen, the page and every file

**Status:** accepted · **Date:** 2026-10-29 · **Builds on:** [ADR-0008](0008-unit-instance-data-isolation.md),
[ADR-0012](0012-unit-manager-console.md), [ADR-0013](0013-security-audit-least-privilege.md),
[ADR-0016](0016-information-architecture.md), [ADR-0017](0017-personnel-records.md),
[ADR-0018](0018-record-timeframes.md), [ADR-0019](0019-import-export-restore.md)

## Context

Vantage's reports are to be rebuilt: Individual Performance, Unit Performance, Personnel, Duty, Training, Financial
KPI, Error Report, Workload, Activity, Leadership and Custom, with filters, and PDF, Print, CSV, XLSX and JSON where
useful. They use real printable layouts, never print the normal browser UI, and reuse the PDFKit infrastructure. Every
report carries a title, the unit, the date or reporting period, the generated date and the active filters. Its pages
break where they are meant to, repeat table headers on each page, clip nothing, show clear charts and hide screen-only
controls. A PDF is never a screenshot.

What main held before this decision (at `f6f5aa9`):

- **Packages** (`/reports`): JEPES and FITREP drafts with cited, versioned sources (ADR-0015).
- **Analysis** (`/reports/analysis`): one Marine's record, period against period, with a PDF of the evaluation input
  (`server/services/pdf.ts`), an analysis PDF (`server/services/analyticsPdf.ts`) and an activities CSV.
- **The unit dashboard, workload and roster**: screens only. Nothing printed or filed them.
- **Financial cases** (`work_items`, ADR-0011) with procedure, stage, amount and holder: no report.
- **Training requirements, duty types and duty scoring versions** (ADR-0012): configuration nothing read.
- **`@media print`** hid `.no-print` and flattened cards, so printing a page printed the app around it.

## Decision

### 1. One catalog and one document

`shared/reportCatalog.ts` lists the eleven reports: the question each answers, whom it may be about (yourself, a
Marine you lead, a unit and the units beneath it), its filters, the period it starts on, and who may run it, in words
the library shows. It also defines the query (`reportQuerySchema`) and **one document**, `vantage-report/1`:

| Part | Holds |
| --- | --- |
| `title`, `about`, `unit` | What the report is and whom it is about ("G-8 Comptroller and 1 unit beneath it") |
| `period` | Its label and days, or none for a report that stands on one day |
| `generated` | When and by whom |
| `filters` | Every filter in force, the period first |
| `marking` | The handling line (§6) |
| `summary`, `sections` | Figures; sections of figures, bar charts and tables with typed columns |
| `notes` | What the figures rest on and what they leave out |
| `primary` | The table a CSV holds |

The screen, the print page, the PDF, the CSV, the workbook and the JSON are all drawn from that one document, so they
never say different things.

### 2. Each report is built from the code that already computes it

`server/services/reportCenter.ts`:

| Report | Drawn from | About |
| --- | --- | --- |
| Individual performance | `buildAnalysisReport` (the Analysis page) | yourself, a Marine |
| Activity | the activity ledger, by `periodClause` (ADR-0018) | yourself, a Marine, a unit |
| Training | courses, and **standing against the unit's training requirements** (new) | yourself, a Marine, a unit |
| Unit performance, Leadership | `unitDashboard` | a unit |
| Personnel | `personnelRoster` (ADR-0017), with its own read rule | a unit |
| Workload | `teamWorkload` | a unit |
| Duty | duty stood in the period (ADR-0023), duty types and the scoring version in force (`policyOn`) | oneself, a Marine, a unit |
| Financial KPI, Error report | the unit's shared cases | a unit |
| Custom | a dataset, its columns, grouping and order | yourself, a Marine, a unit |

- **Training against requirements.** A requirement is met by a completed course whose title is the requirement's, or
  holds its course code. A recurring one falls due its interval after the last completion: past due before the day the
  report stands on, due soon within 60 days of it, met otherwise. No completed course is "No record", since only what a
  Marine shared is read for anyone but themselves. A requirement for a unit applies to that unit and the units beneath
  it. The Unit Manager console's training requirements now say the report checks them.
- **Financial cases.** A case is in a period when it was open on any day of it. It closes when it is resolved or found
  not to apply (that closure records no resolution time, so its stage change dates it). Open now, the amount open, overdue,
  unassigned and age are as of today; opened, resolved, the resolution rate and days to resolve are for the period.
  A day is a day where the reader is. A case's times are stored as UTC instants, so each end of the period is turned
  into an instant on the reader's calendar before it is compared, and a case is listed under the day it was there
  (`caseDay`, `server/services/reportCenter/caseReads.ts`); the custom report, which is built without a reader, uses
  the instance's calendar. Until December 2026 the UTC date of the instant was compared, which filed a case opened
  or resolved in the evening (from 2 pm in Hawaii) under the next day: out of a period ending that day, and into the
  next month at a month's end. The casework figures of [ADR-0028](0028-unified-analytics.md) read cases the same way.
  The error report lists each case by its error type (its procedure), reference, stage, amount, holder, due date and
  age, open by default, with state, procedure and overdue filters. Amounts are added as each case records them; a
  case does not say what kind of amount it holds, and the report says so.
- **Duty** shows the duty types and how duty is scored on a given day, every version with its status. Since ADR-0023 it
  also lists the duty stood in the period, with hours, calculated points, version and status, about oneself, a Marine
  or a unit, by Marine where the reader may see figures by Marine. Since ADR-0024 it shows approved points beside
  calculated ones and whether they are an override, counts approved duty and its points in the summary, and ranks the
  by-Marine tally by what counts.
- **Custom** reads activities, training, awards, counselings, goals, tasks, or (for a unit) its financial cases, with
  the columns, grouping (by a column or by month, with totals of its measures) and order chosen. Its value totals add
  only the value types that count toward a total, as the activity report does; each row keeps its own. A counseling is listed
  by its date, type, counselor and follow-up, **never its words**.

### 3. Who may see what (server side, every format)

`resolveTarget` decides before anything is read:

- **Yourself:** always, private records included, every format.
- **A Marine:** where the reader may open that Marine's records (`detailUnitsFor`: `VIEW_MEMBER_DETAIL` and a higher
  position, as the Analysis page). The report holds only what the Marine shared with that unit. Named in a unit the
  reader cannot open them in, it falls back to one they can **in the same Unit Instance**; named in another Unit
  Instance it is refused (`cross_instance`). A PDF and the print page are allowed; a CSV, workbook or JSON needs
  `EXPORT_DATA` in that unit, as the activities CSV does.
- **A unit:** `VIEW_RECORDS` there (Personnel also takes `MANAGE_MEMBERS`, as the roster does). It reads the unit and
  the units beneath it, only what is shared with them. **Figures by Marine** (the member tables of Unit performance,
  Workload and Training, the counseling and readiness lists of Leadership) need `VIEW_MEMBER_DETAIL`; without it they
  are left out and the report says so. A custom report of a unit's counselings needs it outright. **Any file** of a
  unit's report needs `EXPORT_DATA` there; viewing and printing do not.
- A unit that does not exist is 404 and one the reader may not read is 403, as the unit dashboard answers.
- Each response says which files the reader may take (`files`), and the library offers only those.

### 4. Audit

| Action | When |
| --- | --- |
| `view_report` | A report about anyone but the reader, on screen |
| `print_report` | Every print page, about anyone |
| `export_report` | Every file, about anyone |
| `report_definition_saved`, `report_definition_deleted` | A saved report changes |

Each names the report, the format, the period and the row count, with the Marine as subject for a member report and
the unit for a unit's. A refusal writes only the usual `access_denied`. A unit report's workload part also writes
`view_team_workload`, as the page does. `GET /api/report-center/export` is listed as a bulk route in
`server/authz/privilegedRoutes.ts`, so the sweep proves an ordinary member and a Unit Auditor are refused.

### 5. Formats

`GET /api/report-center/run` answers the document (`purpose=print` for the print page); `GET /api/report-center/export`
draws a file:

- **PDF**, by PDFKit (`server/lib/pdfReport.ts`), in the design every report shares since ADR-0070: a title block with
  the title, whom it is about, unit, period and who prepared it; the scope (every filter); the key figures; charts with
  their labels and figures; tables whose cells wrap, never cut, with the header again after each page break and
  "(continued)"; the handling line at the top and foot of every page; "Page n of m". Landscape when a table is wider
  than eight columns (`LANDSCAPE_COLUMNS`). A cell over 600 characters, or taller than half a page, is shortened in
  print so a row never splits, and the PDF says so.
  - **The scope is as tall as its text.** A long value (a list of names, a search) wraps in its own column and its row
    grows to hold every line; a value over 240 characters is shortened and says so. Before, the filters box was drawn
    for one line a filter and a second line was printed over the next filter.
  - **A column is never narrower than what must stay whole in it** (`columnFloors`, `server/lib/pdfDocument.ts`): the
    longest word of its header, and its widest date or figure. The room left over is shared by weight as before. So a
    wide table no longer prints "2026-11-" over "02" or a header one letter to a line. The analysis PDF's tables use
    the same rule and wrap their cells too; they cut an entry's title and text to one line before.
  - **Letters the standard fonts cannot draw print by their plain form** (`server/lib/winAnsi.ts`): an accented letter
    by its base letter (Kovač as Kovac, Nguyễn as Nguyen), and a few signs by what is typed for them. Text pasted from
    another program prints as it reads: a letter that joins two ("fi" copied out of a PDF) by both, a wide digit, a
    fraction or a raised letter by its plain characters, the mark another program drew before a list's lines as a
    bullet, and a mark that takes no room (one that sets a pasted number's direction, a hyphen that shows only where a
    line ends) as nothing. A fraction after a whole number is set off, figures raised after one are marked unless
    the fonts draw every one of them raised ("10^4", "10^14", and "10^-4" with its raised minus, never the "10-4" of
    a range) and a figure below the line after one is marked too ("1010_2"), so two figures are never read as one. A
    letter of another script, and a symbol with no plain form, still print as "?". So does a sign struck through,
    which says the opposite of the sign: "not less than" never prints as "<". Every string a builder draws or measures goes through this, in the document itself (`newPdf`), so no builder
    can forget it; the analysis and input PDFs did.
  - **One line means one line.** Text drawn with a width and `lineBreak: false` is cut to that one line with an
    ellipsis. PDFKit wraps such text unless it is also given a height, which `newPdf` now gives.
- **CSV:** the report's main table, raw values (amounts as numbers, a flag as Yes or No), formula-like cells written as
  text (`shared/csv.ts`), with a byte-order mark for Excel.
- **XLSX:** an About sheet (title, handling line, about, unit, period, generated, filters, summary, notes) and a sheet
  per table, by `writeWorkbook` (ADR-0019), which writes inline strings so nothing runs as a formula.
- **JSON:** the document itself.
- Files are named for what they are, whom they are about and the day: `vantage-error-report-g-8-comptroller-…-2026-10-29.pdf`.

### 5a. Every PDF is tagged

The four PDFs (a report, the analysis, the JEPES and FITREP input, the counseling worksheet) are tagged PDFs, made so
in the one place they share (`newPdf`, `server/lib/pdfDocument.ts`):

- **The file says what it is:** tagged, in English (`en-US`), PDF 1.7, with its title shown by a reader in place of the
  file's name. A file past PDF 1.3 also carries XMP metadata, which repeats the Info dictionary and nothing more.
- **Every text is part of the structure.** `newPdf` puts each text a builder draws under the Document: as the content
  of the heading or cell being drawn (`block`), or as a paragraph of its own. A builder cannot draw text outside it.
- **Headings.** The title is the first heading; a section's, and a part's such as SCOPE, the second; a table's, a
  chart's or an area's the third. On the worksheet the bars A to G are second headings. A chart is a figure, read by its
  alternative text, and the analysis's contents a table of contents (ADR-0070).
- **Tables** (`tableParts`): a row of header cells, each naming its column, then a row a record and a cell a value. A
  table is one table however many pages it runs: the header drawn again after a page break is that page's furniture.
  **A table of more than 500 rows is read a line a row** under a line of its headers. A part of the file for every
  cell made a report of 5,000 rows and eleven columns 7.4 MB where it had been under 1; read a line a row it is 1.4 MB.
  The CSV and the workbook hold the same rows as a table.
- **Passed over** (`artifact`): rules, bands, a takeaway's number and the lockup as layout; the handling line, the
  page's number, the running head and foot and a repeated header as pagination. A screen reader reads none of them.
- **The worksheet's boxes** are read a box at a time, a label and then its value (`openBlock`), though the form draws a
  row's labels and then its values. A blank box is its label and then its field (`formField`): each field has its place
  in the structure, is named by its tooltip, and is reached by Tab in reading order. A section that runs on to a
  second page is one run of text under one heading; its "(CONTINUED)" bar is furniture.
- **Reading order is drawing order**, which is top to bottom and across a row.

What this is not: a PDF/UA file. PDF/UA requires every font to be embedded, and the standard fonts are not; embedding
one is the same decision as printing a name in another script (`winAnsi.ts`). The structure is read back by
`tests/server/pdfLayout.test.ts` and by poppler (`pdfinfo -struct-text`); it has not been checked with veraPDF, PAC or
a screen reader.

### 6. The handling line

A Vantage Administrator sets one line printed on every report, on screen, at the top and foot of every printed and PDF
page, and in every file (runtime `reportMarking`, Identity panel of the Vantage Administrator console, one line, never
blank). It defaults to "Working paper", what the analysis PDF already said, and the analysis PDF now prints the line
set. The counseling worksheet ([ADR-0027](0027-counseling-workflow-navmc-2795.md)) prints it too, on its print page and its PDF,
which reuse this ADR's print page frame and PDF pieces. The JEPES and FITREP input PDF prints it as well, at the top
and foot of every page with "Page n of m" (it printed neither before). **The wording MCEN requires for these reports
(for example a CUI marking) is MCEN's to give;** Vantage only prints what is set.

### 7. Printing

`/reports/print` renders the document **outside the app's frame**: no menu, header, footer or tab bar, and its two
buttons never print. Its stylesheet lays the page out for Letter paper: the handling line and the report's name head
and foot every page (a presentational frame table whose header and footer repeat); each table's header repeats on every
page it reaches; a row never splits between pages; a table's title, header and first row go to the next page together;
figures and charts are kept whole; dates and figures stay on one line, and only a run of text with no space long enough
to push a table off the page may break mid-word. A report with a table wider than eight columns prints landscape, by a
named page, as the PDF does. The library's Print opens it in a new tab and opens the print dialog; opening it is
audited as `print_report`.

### 8. Saved reports (migration 028)

`report_definitions` keeps a report's **choices, never its data**: its type and filters, under a name, private or
shared with one unit. Only the keys a report takes are kept, and they are checked as a run checks them. A report is
shared only with a unit the person belongs to and whose shared records they view, and a shared one **names no Marine**
(its `user_id` is dropped). Whoever opens one runs it with their own authority. Only its owner changes or deletes it.
At most 100 per person. The table is in the infrastructure backup and the privacy inventory; like saved work views it
is not in the personal export. Migration 028 adds nothing to read or reshape; the table comes from the schema, as
027's did.

### 9. The app

Reports & Analytics → **Report library** (`/reports/library`): the eleven reports by group, whom each is about, its
filters, the document as it prints, Print, the files the reader may take, and saved reports. The unit dashboard,
Workload, Roster and Analysis link to their report. Packages and Analysis, and their exports, are unchanged.

## Consequences

- A leader prints or files any report with its title, unit, period, filters, date and handling line, and what goes on
  paper is what was on screen.
- Every report about someone else is in the audit trail when it is read, printed or filed.
- The training requirements the Unit Manager console sets are now read, from shared records only: a Marine who did not
  share a course shows "No record" for it.
- Rolling periods are read through tomorrow (`shared/metrics.ts`) so work dated a day ahead east of the server counts;
  a report shows them ending today.
- Browser printing is tested in Chromium (the browser test prints the page to PDF). Which browsers MCEN fields is not
  recorded here; one that does not repeat a table's header and footer on every printed page loses the running handling
  line after the first page, and the PDF carries it everywhere.
- Not done here: duty records (done in [ADR-0023](0023-duty-records.md)) and their review (done in
  [ADR-0024](0024-duty-review-permissions-scoring.md)), which fill the Duty report; financial error snapshots and
  comparison ([ADR-0021](0021-financial-error-reports.md)); one set of analytics components
  ([ADR-0028](0028-unified-analytics.md)).
