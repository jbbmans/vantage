# ADR-0019 · Import, export, download and restore: every record keeps its type on the way out and on the way back in

**Status:** accepted · **Date:** 2026-10-28 · **Builds on:** [ADR-0008](0008-unit-instance-data-isolation.md),
[ADR-0013](0013-security-audit-least-privilege.md), [ADR-0014](0014-mcen-operations.md),
[ADR-0015](0015-core-record-architecture.md), [ADR-0018](0018-record-timeframes.md)

## Context

Import, export, download and restore are P0: "Implement semantic import/export. Do not flatten everything into
Activities." The requirement covers:

- the categories: profile and personal data, activities, awards, training, education, certifications, qualifications,
  counselings, duty, goals, PME, volunteer, FM work, personnel history and attachments;
- the workflow: Upload, Detect, Map, Validate, Duplicate Check, Preview, Correct, Import, Results, Audit;
- the formats: Vantage JSON, CSV, XLSX and ZIP;
- full and selective import and export, a single record's download and a category's export, transactions where
  possible, and a mandatory round trip;
- the boundaries: an export never holds another unit's data, a download enforces record and unit authorization, an
  import never writes into another Unit Instance, and ids cannot be manipulated to cross a boundary.

What main held before this decision (at `048dfc9`):

- **A personal export** (`GET /api/me/export`, ZIP or JSON, `vantage-personal/1`) of everything tied to the account,
  password confirmed. Nothing read it back.
- **An activity CSV import** (`POST /api/records/activities/import`, `CsvImportDialog`): activities only, mapped in the
  browser. A spreadsheet of awards or courses came in as activities.
- **Work intake** (`ImportWizard`, ADR-0011): taskers and cases from a spreadsheet into the queue. Not records.
- **A workbook reader** (`server/lib/workbook.ts`) with limits, and no writer.
- **A unit configuration file** (ADR-0012) without the duty scoring versions ADR-0012 added.
- **Infrastructure backups and service archives** (ADR-0014), which no data import may take.

## Decision

### 1. One registry for what goes out and comes back

`shared/recordTransfer.ts` lists every category listed above, the store it lives in, whether an import writes it and,
when not, why not, and the spreadsheet columns of each record type (`RECORD_COLUMNS`). The export, the import, a
record's download and the Your data page all read it, so a column the export writes is one the import reads.

| Category | Store | Import |
| --- | --- | --- |
| Profile and readiness | `users`, `readiness`, preferences | ✓ field by field (§4) |
| Activities, volunteer service, FM work | `activities` (by category; FM work by its `work:` fingerprint) | ✓ |
| Awards and recognition | `awards` | ✓ |
| Training, PME, education, certifications, qualifications | `trainings` (by `type`) | ✓ |
| Counselings, goals, projects, tasks, career plan | their own tables; a counseling's amendment history in `counseling_revisions` ([ADR-0027](0027-counseling-workflow-navmc-2795.md)) | ✓; a counseling as the Marine's own notes, as it reads now, its history left in the file |
| Attachments | `attachments`, in a ZIP | ✓ onto the record they came with |
| Duty | `duties` (ADR-0023) | ✓ as duty, the type matched in the importer's Unit Instance; review, points and length never from a file |
| Duty review history | `duty_reviews` (ADR-0024) | kept in the file, people by name; never imported, and an import's undo never restores a review |
| Personnel history | memberships, billets, responsibilities | kept in the file; the people who manage membership write it |
| Account history | trail, notifications, comments, drafts, moves, AI and email logs | kept in the file; the record of what happened, never written back |

### 2. Export: everything, or what the person chooses

- `GET /api/me/export?format=json|xlsx|csv|zip&sections=…` (password confirmed, as before). `sections` names categories
  from the registry; none is everything. A category that is one kind of a table (education, PME, volunteer) exports
  only those rows unless the broader one is chosen too.
- **XLSX** is new: a sheet per record type under the import's own headers, plus a profile sheet. `writeWorkbook` writes
  inline strings, so a cell starting with `=` is text and never runs as a formula.
- **CSV** holds one table: exactly one category (or the profile), else 400 `csv_one_category`.
- **A spreadsheet holds only the exporter's own records,** since an import reads every row back as its reader's.
  Counselings they recorded about another Marine and tasks or goals someone else set them stay in the JSON (and the
  ZIP's JSON), where an import knows them for what they are; the workbook's About sheet says how many.
- **A record's download** (`GET /api/records/:table/:id/export?format=json|csv|zip`, `vantage-record/1`): the record, a
  CSV row that imports back, or a ZIP with its files. It uses `readableRecord`, the same rule as the record's page, so
  a reader downloads only what they may already open; the download is audited as `export_record` with the record's
  subject. It is not a bulk route (`NOT_BULK` in `server/authz/privilegedRoutes.ts`).
- Training, Awards and Counseling each export their own category (CSV, workbook or JSON) and open the import.

The export still holds only the exporter's own data: their records, and the names (never ids) of people on them.

### 3. Import: staged, reviewed, then written once

`server/services/recordImport.ts`, under `/api/me/imports`:

1. **Upload** (`POST`, raw body, `x-filename`). Up to `VANTAGE_RECORD_IMPORT_MAX_BYTES` (50 MB). The file is scanned as
   any upload is, and each file inside a Vantage ZIP on its own; a rejected file is audited as `upload_rejected` and
   never kept. Infrastructure backups, service archives, unit configuration files and Unit Instance structure files are
   refused by their format, each with where it does belong. One
   import waits per person; a new upload cancels the one before. One left unreviewed for
   `VANTAGE_RECORD_IMPORT_STAGED_HOURS` (24) loses its bytes to the hourly prune. An import cancelled, replaced or left
   also loses its review and what was chosen and typed on it.
2. **Detect.** A Vantage export (JSON or ZIP, personal or one record), an Excel workbook, or a CSV.
3. **Map.** A Vantage export maps itself. A spreadsheet's sheet is routed by its name ("Awards", "PME", "Volunteer"),
   a CSV by its file name ("vantage-bolger-awards-….csv"), else by a Record Type column per row, else by its headers;
   the person can change any of it, and each column. A sheet named for a kind (Education, Certifications, PME,
   Volunteer, Duty) presets that kind.
4. **Validate.** Every row runs through the same `createRecord` and `updateRecord` a form uses, inside a transaction
   that is rolled back: the same schemas, timeframe rules (ADR-0018), placement rules and refusals. What the review says
   is what the import does.
5. **Duplicate check.** A Vantage export's record already here (same id, the importer's own) is **left as it is**,
   never overwritten; one that was deleted is held back, and the review offers **Restore** on its row, since only
   activities have a recycle bin on screen (a career step has no restore, and its row says so). A spreadsheet's Vantage
   ID updates the importer's own record and nobody else's. A record imported before, or the same thing already here (an
   activity by its fingerprint; the others by what they are called and when), or twice in one file, is held back; the
   person may include any of them but an activity. An entry that has moved to another record type since the file was made
   (ADR-0015), or that an earlier import read as another type, is found where it is now, says so, and is left as it is;
   the files that came with it go on it there. An id in a spreadsheet is that sheet's own, so such a row is matched to an
   earlier import only under the type it is read as. A row that is already here, or twice in the file, is not offered as
   another type; one the person gave it before can be taken back. What a file holds under a project comes in under the
   project that is here for it, and without one when that project came in as something else or has been deleted.
6. **Preview and correct.** Each row shows what it is read as, where it goes and why. The person leaves rows out,
   corrects a field the review could not read, says what a row really is ("import as"), chooses who sees the records
   ("as the file says" or "only me"), how the profile is treated, and whether files come in. Each choice re-runs the
   review.
7. **Import** (`POST …/commit`). The run again, kept, in one transaction; each row in its own savepoint, so a row the
   server refuses is reported and the rest go in. The commit carries the counts the person saw and the stamp of the
   review they were shown: if the account changed in between, a record it updates or the profile it fills was edited
   since the review, a later review was made whose answer never reached the page, or a choice was made that no review
   has taken in, nothing is written (409 `import_changed`). The record limit is checked once for all it adds (507).
8. **Results** per record type, files and profile fields, kept on the import.
9. **Audit.** `record_import_staged`, `…_committed`, `…_undone`, `…_cancelled`; each record created carries `import <id>`
   in its own trail. Each record an import wrote is listed in `record_import_origins`, so its page says "imported …
   from <file>".
10. **Undo** (`POST …/undo`, once): what it created goes to the recycle bin, and its open requests close as a delete
    closes them; what it updated is put back, files it attached to records that stay come off, profile fields it set go
    back. A file on a record the undo takes away stays on it, so restoring the record brings both back; files taken off
    are counted apart from records. Only where nothing changed since; a record edited after the import is kept as it is
    and counted. A record goes back where it was only where an edit could put it now (its placement, assignee, and
    nothing others added since crossing an instance's edge), else it is kept. Two rows of one file that update one record
    are one change to undo. A file comes off only a record its owner may still edit, and a profile field the personnel
    feed has taken since stays the feed's.

**Records keep their type.** An award comes back an award, a course training, a counseling a counseling. A row in
Activities that only reads like an award or a course is offered to its owner as that type and goes in as one only when
they say so (ADR-0015, "Marine confirms", 2026-10-17). Duty rows were listed and left out until duty records existed; they
now import as duty (ADR-0023).

### 4. Boundaries: ids are never trusted

- **Only the importer's account is written.** `id`, `user_id`, `assignee_id`, `counselor_id`, `recorded_by`,
  `fingerprint`, `kind_confirmed_at`, `frozen_at`, `deleted_at` and `version` are never taken from a file. A project link
  is kept only to the project the same import brings in (or finds as the importer's).
- **Placement.** A record keeps its file's visibility and unit only when the importer may place a record there now
  (`canPlace`) and the unit is active; otherwise it comes in private in their home unit. A file can never put a record
  in a Unit Instance its importer does not serve in. "Only me" brings everything in private, and makes private a record
  of theirs that a spreadsheet updates.
- **Another person's import** is 404 to everyone else; a Vantage export of another account comes in only as the
  importer's own copy, with a note.
- **Records others wrote.** Counselings and award recommendations someone else recorded about the importer come in as
  the importer's own copies, labelled as imported with the author's name from the file. Records the importer wrote
  about other Marines, and tasks or goals others set them, stay in the file.
  **Decided 2026-10-28 05:38 UTC: "Marine's own copies"**, over "Read-only copies" and "Leave them out".
- **Profile.** Field by field against the profile, readiness and career schemas: fill what is empty (default), replace,
  or leave it. Fields the personnel feed keeps (ADR-0017) are refused. Changes go through the same personnel note and
  are audited as `edit_profile`.
- **FM work** keeps its tie to financial work as a new fingerprint, `work:import:<hash of the person and the old one>`,
  so it reads as drawn from work but never claims a case here.
- **Files** come in only when attachments are on for the record's Unit Instance, the record takes files, the importer
  may edit it, the type and size pass, the scan passed and the same file is not already on it.

### 4a. What a spreadsheet keeps, and what the review says

A workbook or CSV is read back by its columns, so what a Vantage file keeps beside a record is written as a column and
read back from it:

- **Who wrote it.** A counseling a leader gave, and an award or duty somebody recorded for the Marine, name that person
  in **Recorded By**. The import reads it as it reads a Vantage file's author: the record comes in as the importer's own
  copy, the review says who wrote it, and a counseling's counselor or an award's recommending official is filled from it.
- **Financial management work.** An activity drawn from a financial case says **Yes** in **From Financial Work**, on any
  activity sheet; a sheet or file of that category says so by its name. Either way it comes in as financial work, under a
  mark of its own, never tied to a case here.
- **Reference sheets.** Personnel history, Fitness reports and About hold no records an import reads. They are left
  alone by their names and listed as not imported, with why, instead of being read by their headers as the nearest
  record type.
- **Names, never ids.** A supervisor in exported personnel history is a rank and name, as on the app's own page.

The review says where a duty really goes: `kept` where the file put it, `own_unit` when the unit it names is not one the
importer serves in (duty is never private). It also says when a duty will come in with no points because no scoring
version covers its day, on the row and once at the top, with what to do: bring in the unit's configuration first. A duty
is scored when it is recorded, and a version added afterwards does not score it (ADR-0023, ADR-0024 section 6).

### 5. Restore, and the unit configuration file

A person's restore is this import of their own export, into the same Vantage or another. An infrastructure restore
stays ADR-0014's. The unit configuration file now carries **duty scoring versions** (ADR-0012) with their
dates, withdrawals and rules keyed by duty code and name. They load only into a Unit Instance that has none; a duty
type a version names and the instance lacks is created retired. An instance with its own versions keeps them.

### 6. Migration 027

`record_imports` (the staged file, the plan, the review and the results) and `record_import_origins` (what each import
wrote). Both are in the infrastructure backup and the privacy inventory. Nothing already stored is read or reshaped.

Once an import has gone in, its review and plan are kept without their rows, corrections or the names of attached
files: its counts, sheets, notes, choices and results stay, with whose export it was and the profile fields the file
held, each beside what the profile said then. When a record it wrote is anonymized or destroyed, who the file said wrote
it and where its files were found go too. An import that went in before this was so is emptied of its rows at the same
time. Where a file was found also goes when the recycle-bin purge takes a file removed from a record that stays. The
hourly prune does the same for what was left from before: the choices of an import cancelled or lapsed, and where a file
since purged was found.

## Consequences

- A Marine can take their record to another Vantage and bring it back without retyping or flattening it, and see
  before anything is written what will happen to each row.
- The review costs one rolled-back run per change. Files are bounded (50 MB, 5,000 spreadsheet rows, 20,000 records of a Vantage
  file, 10,000 ZIP entries).
- Undo is once, and partial where the person changed things after.
- Duty rows waited for duty records; the registry's `duty` category is now the `duties` table and imports (ADR-0023).
- The activity CSV import and work intake are unchanged.
