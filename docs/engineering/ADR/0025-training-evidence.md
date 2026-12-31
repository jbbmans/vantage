# ADR-0025 · Training evidence: a training's files say what they are, and are as reachable as the training

**Status:** accepted · **Date:** 2026-11-11 · **Builds on:** [ADR-0008](0008-unit-instance-data-isolation.md),
[ADR-0013](0013-security-audit-least-privilege.md), [ADR-0014](0014-mcen-operations.md),
[ADR-0015](0015-core-record-architecture.md), [ADR-0019](0019-import-export-restore.md)

## Context

Training records need attachments:

- "Training records support secure evidence: certificates, transcripts, completion documents, qualification documents,
  rosters."
- "Track: filename, type, upload date, uploader, description."
- "Validate file content and size server-side. Authorize download."
- "Preserve attachment relationships in supported exports/imports."

What main held before this decision (at `a97a87b`):

- **Files on records.** One `attachments` table for the eight record types, the file kept as a BLOB with its name, MIME
  type, size, SHA-256, uploader, the unit its record sat in (ADR-0008) and its date. Routes under
  `/api/records/:table/:id/attachments`. Reading a record's files took `canRead` on the record; adding or removing one
  took `canEdit`. Uploads were gated by the service switch and by the per-Unit-Instance withhold (the "Per
  instance" decision, ADR-0014), size-limited, type-checked by signature, hashed, scanned when a scanner is configured,
  and served as downloads. Since [ADR-0040](0040-security-fixes-for-later-features.md) each file keeps what the scan
  said of it (`scan_status`), and the file lists mark one that was not scanned clean. Files follow an entry that moves to another record type (ADR-0015) and travel in the
  personal export, the single-record export and the import (ADR-0019).
- **Training** already showed a generic Files panel in its dialog.

Against that requirement, seven things were missing:

1. A file did not say what it was. Nothing told a certificate from a roster.
2. A file had no description.
3. The list returned the uploader's id and no name, and the page showed neither who added a file nor when.
4. What was said about a file could not be corrected; only the file could be removed.
5. Authorization and header checks ran after the server had read the whole body, so a caller with no right to add a file
   could still make the server take in a body up to the size limit.
6. Validation had gaps: PDF 2.0 was refused; a CSV chosen on a machine with a spreadsheet program arrives as
   `application/vnd.ms-excel` and was refused; a text file could hold terminal control characters; a filename could
   carry direction-override characters that make `fdp.exe` read as `exe.pdf`, and clipping a long name cut its
   extension off.
7. The audit entries for a file did not say which file, and anonymizing a record under a retention schedule left its
   files, names and all, in place.

## Decision

### 1. A training's file says what it is

`attachments` gains `kind` and `description` (migration 033). `kind` is one of certificate, transcript, completion,
qualification, roster, other (`shared/attachments.ts`, `EVIDENCE_KINDS`), held to that list by a CHECK. `description`
is one line of plain text, at most 500 characters, held by a CHECK and cleaned by one function
(`cleanDescription`) that the upload, the correction and the import all use. Hidden characters and runs of space come
out before the limit is applied, so what is sent may be longer than what is kept; past eight times the limit it is
refused before it is cleaned, so a description of megabytes costs no more than the request that carried it.

- An upload to a training must say what the file is. An upload to any other record type must not: evidence types are
  training's (`takesEvidenceKind`). Every record type's files take a description.
- The CHECK on `kind` is not tied to the record type. A file follows an entry that moves to Training and back
  (ADR-0015), and its type goes with it. So a training can hold a file with no type yet (it arrived by a move, an
  import, or was attached before this decision). It shows as "Type not set" and whoever may edit the training sets it.
  Nothing is guessed from a filename, by the migration or afterwards.
- The file itself never changes. Its name, content and hash stay as they were added. To replace a file, remove it and
  add the new one.

### 2. What is tracked, and what a reader sees

Each file in the list carries its name, MIME type, size, hash, upload date, evidence type, description, uploader id and
the uploader's rank and last name (`uploader_name`). The name is shown to anyone who may read the record; they could
already see who owns it and who commented on it. The list never carries the content.

### 3. Authorization: a file is exactly as reachable as its record

No new permission. The record decides (`server/authz/records.ts`):

| Action | Rule |
|---|---|
| List, download | `canRead` on the record |
| Add | `canRead` and `canEdit`, attachments on for the service, not withheld from the record's Unit Instance |
| Correct type or description | `canRead` and `canEdit` |
| Remove | `canRead` and `canEdit` |

- A file is reached only through the record it hangs on. Its id under another record or another record type is 404.
- A counseling's files are the exception ([ADR-0027](0027-counseling-workflow-navmc-2795.md) §6a, decided later): listing,
  opening, adding, describing and removing them also take the right to take the counseling out as a document
  (`assertTakesOutCounseling`), which is narrower than reading it. A final one's counselor, while they still counsel the
  Marine, manages its files though its words no longer change (`mayManageCounselingFiles`).
- One export differs, as it did before this decision (ADR-0019): a person's own export carries every file they added,
  wherever it hangs, because they supplied it. For a file on somebody else's record it says what the file is (its type
  and description) only while that person can still open the record. Whoever keeps the record can rewrite those words,
  so they are not handed to someone the record is now closed to.
- **Decided before the body is read.** A middleware runs the upload's authorization and reads its type and description
  before `express.raw` takes the body, whatever the file is declared to be: the upload path is kept out of the
  application's JSON reader (`RAW_BODY_PATHS` in `server/app.ts`), so a body declared as JSON is not read first. The
  handler decides again once it has the file, and a third time after the awaited malware scan.
- **Decided again after the scan.** The session that sent the file must still stand (`sessionStands`): a caller who
  signed out, was reset or was deactivated while the scanner had the file is answered 401. Then the caller's roles and
  memberships are read afresh, not as the request first found them (403). Nothing is awaited between those decisions
  and the insert. So a file never lands on an entry that moved, was deleted, was frozen or filled up meanwhile, or that
  the caller lost the right to add to while the scanner had it. A saved message (`.eml`, the correspondence import) is
  now placed by the same two rules: it used to be placed by the memberships read before its scan.
- Withholding attachments from a Unit Instance stops new files only. What is there stays readable, correctable and
  removable.
- The type and description of an upload travel as headers beside the filename (`x-vantage-evidence-kind`,
  `x-vantage-description`, the description percent-encoded), because the body is the file. The filename header is
  percent-decoded once, where the header is read (`filenameFromHeader`). A stored name is never decoded again, so a
  name that holds a literal `%20` keeps it on download and through an import.

### 4. Validation

`inspectAttachment` (`server/services/attachments.ts`), on the server, for every upload:

- Size against the configured limit; the count per record against its limit.
- The type must be one the service allows, the filename's extension must be that type's, and the content must prove it:
  a signature for PDF (1.0 to 1.7 and 2.0), PNG and JPEG; valid UTF-8 with no control characters, C0 or C1, other than
  tab, line feed, carriage return and form feed for TXT and CSV.
- The type a browser states is a claim. Where it states none (empty, or `application/octet-stream`), or states a
  spreadsheet program's type for a `.csv`, the type is read from the filename and then proven the same way. A stated,
  allowed type must still agree with the filename. An extension stands for a type only if it is one Vantage names: the
  lookup is a map, so a file named `a.constructor` finds no type there. The allowed-types check that follows refused
  such a file before this too; the map only keeps a type from ever being anything but text.
- A filename is kept as it reads: its last path segment, without control characters, lone surrogates, zero-width or
  direction-override characters; path punctuation becomes a hyphen; a long name is shortened in its stem and keeps its
  extension.
- The same file twice on one record is refused (unique on the hash among live files).
- Every upload is scanned when a scanner is configured; a rejected file is never stored (unchanged).

A download is always a download: `Content-Disposition: attachment` with the cleaned name, `X-Content-Type-Options:
nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, the checked type (text says `charset=utf-8`), and the
API's `Cache-Control: no-store`.

### 5. Audit

| Action | Detail | Subject |
|---|---|---|
| `upload_attachment` | `attachment <id>; <size> bytes; <mime>[; <kind>]` | the Marine, when someone else adds it |
| `download_attachment` | `attachment <id>` (logged when the reader is not the record's owner) | the Marine |
| `update_attachment` (new) | `attachment <id>; changed kind, description[; <from> to <to>]` | the Marine, when someone else corrects it |
| `delete_attachment` | `attachment <id>` | the Marine, when someone else removes it |
| `upload_rejected` | `rejected by the malware scanner: <what it found>` | the Marine, when someone else tried |

An attachment's entries never hold a filename or a description: both can name a person, and the trail is append-only.
That covers the rejected upload too. Whoever sent the file is told which file in the response; the trail records what
the scanner found (`MalwareRejected.finding`).

`upload_rejected` is written the same way wherever a scanned file is refused outright:

| Where | Detail | Entity |
|---|---|---|
| A record's file | `rejected by the malware scanner: <finding>` | the record |
| An import's file (ADR-0019) | `import file rejected by the malware scanner: <finding>` | `record_imports`, no id (nothing was staged) |
| A file inside an import's archive | `attached file <n> of <m> in an import rejected by the malware scanner: <finding>` | `record_imports`, the import's id |
| A saved message | `saved message rejected by the malware scanner: <finding>` (new: it was not recorded before) | `thread_messages`, no id |

Only `upload_rejected` leaves names out. An import's other entries (`record_import_staged`, `record_import_committed`
and the rest) still name the archive, as ADR-0019 has them, and a rejected workbook in work intake is still kept as a
refused entry under its name (`upload_source`, `server/services/intake.ts`); neither is changed here.

### 6. Exports, imports, moves, retention

- **Personal export and `attachments.csv`:** each file carries `kind`, `description` and, for a file someone else
  added, `uploader_label` (a name, never this instance's id). A file the person added to somebody else's record
  carries `kind` and `description` only while they can still open that record (section 3).
- **Single-record export:** each file carries `kind`, `description` and `uploader_label`. A record in the recycle bin
  shows no files (they are not listed or opened there), so its own export neither describes nor carries them;
  restoring it brings them back. The personal export still holds everything of its owner's, the bin included.
- **Import:** a known evidence type is kept only where the target record type takes one; a description is kept only if
  `cleanDescription` accepts it; anything else comes in empty and the file still comes in. The importer is the uploader
  and the date is the import's, as before; the export keeps who first added it. A file's scan verdict is looked up
  only under the paths the upload scanned, so a file said to be kept at `__proto__` or `constructor` is one that was
  never scanned, and is left out with the reason every unscanned file gets.
- **Moves:** a file keeps its type and description when its entry moves and when the move is undone.
- **Instance archive:** row-generic, so the two columns travel with no change.
- **Retention:** an anonymized record holds no files. A certificate names its Marine in its name and on its face, so
  leaving it would undo the anonymizing. An anonymize run deletes the files of the records it anonymizes and of records
  already anonymized, whatever their clock says now: every run before this decision left their files, a file can be added
  to an anonymized record afterwards, and anonymizing a task or a project restarts its clock (`updated_at`). The files
  are chosen before the records are rewritten, and the preview counts the same files (`files` on its line). The run's
  history line and its `disposition_run` audit entry state the count, and the console's Disposition history shows it
  under the record type. Run disposition is offered on a fresh preview when files are the only work left, and not
  again on the result of a run; a second press on its confirmation sends nothing.
- **What counts as already anonymized:** a record whose every identifying field holds the retention marker, the same
  test a run already used to skip it. Someone who may edit a record could type the marker into each of those fields,
  and the next run would then remove that record's files. Whoever may edit a record may remove its files anyway, so
  this gives nobody anything they did not have; it is recorded here so the inference is not taken for more than it is.
- **Retention holds:** holds win as they do for records. A held Marine's records and their files, a held record type's
  and everything under an instance-wide hold are untouched. Two more kinds of file are kept, as the recycle-bin purge
  and `destroyLineage` already keep them: a file a held person added to anyone's record, and the files of an entry
  whose history a hold keeps (an entry that has been of a held record type, `lineageHeld`). They go at the first run
  after the hold is released.

### 7. Where it shows

- **Training dialog** (Training & Development → Training): the panel is titled Evidence. Add evidence asks what the
  file is (required), the file, and an optional description, and says which types and what size are accepted. Each
  file shows its type, name, description, format, size, who added it and when. Edit details corrects type and
  description in place. Remove asks first, with focus on Keep.
- **Training list:** an Evidence column with the count of files on each training.
- **A Marine's page** (Personnel → the Marine → Career): a shared training opens in a dialog with its details and the
  same panel. The count shows only on trainings the reader could open.
- **Other record types** keep the Files panel and the one-press Add. They gain who added each file and when, a
  description that can be added afterwards, and the confirmation before removing.
- A file list is read even when attachments are turned off, so what is already attached stays visible.

## Decided, and defaults that can be changed

Each of these is the narrowest reading of the requirement and is listed so it can be changed.

- Whoever can open a training can open its evidence. A separate "view evidence" permission would let a unit share a
  training and withhold its certificate; the requirement does not ask for it.
- Whoever may edit the training adds, corrects and removes its evidence, including a leader who may correct shared
  records.
- Allowed file types stay PDF, JPEG, PNG, TXT and CSV. Office formats (DOCX, XLSX) are not accepted: proving their
  content means opening a ZIP container, and they can carry macros.
- Evidence types apply to training only. Awards and duty keep untyped files.
- On import the importer becomes the uploader.
- Anonymizing a record removes its files, including files still on records anonymized before this decision, at the next
  anonymize run a Unit Manager applies. The preview shows the count first. Files a hold keeps stay until it is
  released.
- A rejected upload's audit entry says what the scanner found and not the file's name, on a record, in an import and
  for a saved message.
- A file whose sender's session ended while it was being scanned is not kept (401), whoever they were.

## Alternatives considered

- **A separate `training_evidence` table.** Rejected: files already follow moved entries, exports, imports, unit
  isolation and retention through one table; a second would need each of those built again.
- **Type and description in a multipart body.** Rejected: the route takes the raw file, and adding a multipart parser is
  a new dependency for two short values.
- **Guessing the type from the filename on upgrade.** Rejected: "certificate.pdf" is often a roster.
- **Structural checks of PDF and image internals.** Rejected for now: the existing signature checks are what current
  files and tests rely on, and deeper parsing is a larger attack surface than it removes without a sandbox.
- **Letting the description hold several lines.** Rejected: it is a caption; notes belong on the training.

## Not done here

- Office formats, and stripping active content from PDFs.
- A separate permission for viewing evidence.
- The activity page's own inline Attachments panel (`src/pages/RecordDetail.tsx`) is unchanged; it reads the same
  routes and does not yet show descriptions.
- Training requirements, expiry and compliance reporting on whether evidence is present.
- Restoring a removed file from the page (it is kept 30 days before it is purged, as before).
- The destroy disposition (`destroyRecords`) is unchanged: it removes a record with every file on it, including a file a
  held person added to somebody else's record. Only the anonymize path gained that exception here.
- Correcting or removing a file is not stopped by withholding attachments from a Unit Instance (section 3), and a
  request with an undecodable `Content-Encoding`, a JSON charset the parser does not know, or a malformed percent-escape
  in its path is answered 500 by the application-wide error handler, as on main. The handler should answer each with the
  4xx the framework gave it; that is a change to every route, so it is left for its own change.
- An import file edited by hand can be answered 500, as on main. Three shapes do it: a JSON object that names its own
  `toString` in an attachment entry or a record field, `career.steps` that is a number or an object, and a value nested
  thousands deep. The upload is answered 500 and the import is left staged; its review and any change to its plan
  answer 500 until it is cancelled or expires. For the first two shapes, and for nesting in a value the import reads
  as text (a title as nested lists, a file's name), a commit answers 500 too. Nesting in a field that is only carried
  into the review (`notes`, or a title as nested objects) fails only where the review is saved, so a commit sent
  straight to the API is answered 200 and brings in the file's other records and files, with that row left out as a
  problem; that import can be undone. Other wrong types (a number, a list or a plain object as a title) are not a 500:
  the row is shown as a problem. Only the person importing is affected. Reading one such value as blank was tried here
  and taken out again: the file then reached code that met the same value elsewhere (`attachmentPath`, the duplicate
  screen, the fix form). The fix belongs where the import reads the file (ADR-0019), as its own change, and with it a
  commit should be refused where no review was ever saved.

## Consequences

- Migration 033 adds two nullable columns. No row is reshaped; every existing file keeps its content, hash, uploader,
  unit and date, and has no type or description until someone sets one.
- A direct upload to a training without `x-vantage-evidence-kind` is now refused (400). The only client is Vantage's
  own page, which sends it.
- Files that were refused are now accepted: PDF 2.0, a CSV sent as a spreadsheet type, and a file whose type the
  browser could not state but whose name and content agree. Files that were accepted are now refused: text holding
  control characters.
- One new audit action, `update_attachment`; existing attachment actions gain a detail. `upload_rejected` no longer
  holds the rejected file's name, on a record or in an import, and is now also written for a rejected saved message.
- Two changes reach beyond attachments, both in the saved-message import (`POST /api/correspondence/messages/import`):
  it needs a session that still stands after its scan, and it is placed by the sender's memberships as they are then.
- The first anonymize run applied after this change also deletes the files left on records that earlier runs
  anonymized. Nothing runs by itself: disposition runs only when a Unit Manager applies it, and the preview states the
  number of files first. A disposition line gains an optional `files` count; `disposition_run` is now also written for
  a run that removed only files.
- Rollback: revert the commit. The two columns can stay in the database unread. To remove them: `ALTER TABLE attachments
  DROP COLUMN description`, then `DROP COLUMN kind`; set the stored `schema_version` back to 32 if 033 should run again
  on a later upgrade. Files deleted by an anonymizing retention run after this change are not brought back by a
  rollback.
