# Domain model

The concepts, where each lives, and the rules that bind them. Table names are given for engineers.
The product never shows them to users.

## Organization and people

- **Unit Instance** (`organizations`, `units.org_id`): a command's own tree of units, members, roles,
  roster feed, retention, holds and audit trail, kept apart from every other. The code and the API call
  it an organization (ADR-0006); the product calls it a Unit Instance (ADR-0007). Vantage
  Administrators (`platform_roles` owner and admin) provision it, and Unit Managers (`org_roles` owner,
  shown as Lead Unit Manager, and admin) run it while they belong to it (ADR-0010).
- **Unit** (`units`): a node in a flexible tree (`parent_id`). Any depth, any echelon name.
- **Account** (`users`): the person, for a whole career (ADR-0009). Its id, sign-in methods, EDIPI
  (`edipi`, proven when `edipi_verified_at` is set), profile and records stay the same through every
  transfer. Unit Instances hold memberships to it, never copies of it.
- **Membership** (`unit_members`): a person in a unit now, with billet (a title, linked to the billet list by
  `billet_id` when it fills one), primary flag, join date, and when the assignment began and is due to end
  (`assignment_start`, `assignment_end`). The primary unit's Unit Instance keeps the person's profile. A team or
  fire team is a unit of that echelon; their own team is the deepest unit they belong to.
- **Personnel record** (ADR-0017): who the Marine is, where they serve, in what billet, under whom, since when and
  until when. Built from the account (rank, grade, MOS, EAS, account status), the memberships, and a record per
  Unit Instance (`personnel_records`: supervisor and check-in date). The leadership chain is derived: the
  supervisors upward, then the seated leaders of their primary unit and above. None of it grants anything; what a
  person may do is decided by roles alone.
  - **Functional responsibility** (`personnel_responsibilities`): a duty carried beside the billet (Safety NCO),
    in one Unit Instance; ended, never deleted. At most 20 at once.
  - **Personnel event** (`personnel_events`): one change to rank, MOS, EAS, account status, supervisor, check-in
    or assignment dates, written by database triggers whoever makes it, then named by the service with the actor,
    how (`source`: self, leader, feed, support, departure), why, and the bulk change it belongs to. With the
    membership periods it is the Marine's personnel history.
  - Changed by Manage members in the Marine's unit, above the Marine there; never one's own (`self_membership_change`).
    A bulk change is all or nothing, previewed first. Leaving a Unit Instance ends the record there.
- **Membership period** (`unit_membership_periods`): one stretch of a membership: unit, billet, primary
  flag, start and end, why each happened and who did it. Database triggers write one on every change;
  nothing is deleted. A person reads all of theirs; a Unit Instance reads the part in its own units.
- **Role** (`roles`, `member_roles`): a named bitmask of permissions, defined per unit. Nothing
  inherits down the tree. Rank never grants authority.
- **Scope** (`server/authz/scope.ts`): the caller's units, per-unit permissions and positions, resolved
  from the session on every request. It is never taken from the client.

- **Unit configuration** (ADR-0012): what a Unit Instance's Unit Managers keep for it, within limits
  Vantage sets for every instance. Rows are retired, never deleted, and name only the instance's own units.
  - **Billet** (`unit_billets`): a position the instance staffs, in one unit or instance-wide. A membership
    fills one by `unit_members.billet_id` (ADR-0017); one without a link is matched by title, as before 024.
  - **Duty type** (`duty_types`): a kind of duty the instance stands, with a code.
  - **Training requirement** (`training_requirements`): training the instance requires, how often it
    recurs, and where it applies.
  - **Unit settings** (`organizations.settings`): how long a claim on its work holds, the period its
    reports open on, its brand: the palette, density and text size its people follow (ADR-0078), and the modules it
    offers them, each on, off or following the service (ADR-0079), and the layout of Today they see where they have not
    arranged their own (ADR-0080).
  - **Setting draft** (`setting_drafts`): a change to one of its settings, or to one of the service's, saved
    as a draft and not in force, with what the setting held when it was drafted (ADR-0075). One per setting;
    published with the others at once, or discarded.
- **Demonstration instance** (`demo_instances`): a Unit Instance of invented people, work and records, made by a
  Vantage Administrator to show Vantage (ADR-0076). A fresh copy takes its place and archives it (`replaced_by`).
  - **Demonstration person** (`demo_people`): one of its invented people, who never sign in, or an ordinary account
    added to see it, with the access given and until when.
- **Welcome message** (`welcome_messages`): what a Unit Instance says to its members at the top of Today, in plain
  text, until a Unit Manager changes it (ADR-0077). One per Unit Instance, or none; its changes are in the setting
  history as `welcomeMessage`.
- **Mark** (`brand_marks`): the image the service, or one Unit Instance, shows beside its name: a PNG, checked and
  scanned when it was uploaded (ADR-0078). One for the service and one per Unit Instance, or none; each change is in
  the setting history as `mark`, by its version.
- **Duty scoring version** (`duty_scoring_policies`): the points each duty type earns from a day on, with
  multipliers and a reason. Published once and never changed (database triggers); a duty is scored under
  the version in force on its day (`shared/dutyScoring.ts`), so a later version never rescores earlier
  duty. Only a version not yet in force can be withdrawn.

## Work

- **Tasker**: presented as a project (`projects`) that holds work items (`work_items.project_id`). The
  UI says "Taskers and projects".
- **Work item** (`work_items`): one unit of work. Carries document number (`reference`), natural key,
  title, due date, amount from the source, the source row, the holder (`claimed_by`), **stage**, waiting
  category and start, blocked reason, and the pinned procedure and version. The coarse `state` column
  is kept in step with the stage.
- **Source file** (`source_files`) and **import job** (`import_jobs`): the original bytes (never
  rewritten), their SHA-256 hash, the scan verdict, the mapping, and per-row lineage.
- **Case event** (`work_events`): append-only. Kinds:
  - *ownership*: created, claimed, released, assigned, handed_off, claim_expired
  - *stage*: stage_changed, waiting_started, waiting_ended, resolved, reopened
  - *research*: question, observation, finding, decision, note, calculation, action_recorded
  - *execution*: action_prepared, action_submitted, external_event (approved, effective, posted,
    rejected, returned), funds_check
  - *control*: verification
  - *procedure*: procedure_applied

  Each event carries its actor (null only for the system), a subject where relevant, a typed body
  validated per kind (`shared/caseModel.ts`), an optional step, and an optional `supersedes_id`.
- **Work action** (`work_actions`): the original "what did you do" record with quantity, value and an
  optional drafted activity. Each one also writes an `action_recorded` event.

## Money

Case money is integer cents with an explicit currency (`shared/money.ts`). It is parsed from text and
never passes through a float. Older tables (`activities.dollar_amount`, `work_items.amount`) still hold
REAL dollars. They are read into cents through the same parser, and are not rewritten.

## Where a value came from

Every recorded value is labelled with its source (`VALUE_SOURCES`):
- the imported source file;
- a manual observation of an authoritative system (read from DAI and typed in);
- an approved authoritative import (none exists yet);
- a person's entry;
- a Vantage calculation;
- a forecast;
- an AI draft.

A manual observation is never presented as an integration.

## Procedures

See `PROCEDURE_MODEL.md`. A procedure is versioned code (`shared/procedures.ts`). A work item pins
the key and version it was started under. Progress is derived from the item's events. It is never
stored, and it never infers a decision.

## Case diagnosis

See [ADR-0022](../engineering/ADR/0022-case-diagnoser.md) and [ADR-0073](../engineering/ADR/0073-diagnosis-confidence-actions-and-feedback.md).
A case's **diagnosis** is worked out by rules on every read (`shared/caseDiagnosis.ts`, versioned) and never stored:
twelve sections of statements, each labelled Known fact, Derived value, Recommendation, Unknown or Human decision
required, every recommendation with its source and rank (`PROVENANCE` in `shared/procedureTypes.ts`) and, where it is a
corrective action, its kind from a fixed set (`shared/caseActions.ts`). It states its confidence with reasons, and the
kind of action the evidence supports next.

- **Diagnosis feedback** (`diagnosis_feedback`): one person's word on one recommendation of one case: accepted,
  rejected (with any reason) or corrected (with what it should have said). Append-only; giving it again replaces it in
  every count. The next case of the same issue type in the Unit Instance shows the counts and, to a reader who may open
  the earlier case, a correction as a lead at rank 8. It never becomes guidance by repetition: a Unit Manager puts a
  correction on file as an approved command SOP, and the feedback is linked to that guidance once.

- **Case guidance** (`case_guidance`): a cited entry for one issue type (or any) and one section, of one kind: official
  policy or official system guidance (no Unit Instance; every instance), an approved command SOP or validated SME
  workflow (one Unit Instance, naming who approved it), or a **validated example** (a resolved, verified case of one
  unit, with the cause decided on it). Never edited or deleted: a new wording retires the old, and every retirement
  carries who, when and why.
- **An import's pick**: the `procedure_applied` entry an import writes carries `picked` (`plan`, `figures` or `words`).
  A pick from the words alone is a lead until a person confirms it (a later `procedure_applied` entry with
  `confirms: true`) or applies another procedure.

## The Record

- **Assigned work**: items where `claimed_by` is the person and the stage is not closed.
- **Contribution history**: events the person authored, grouped by work item.
- **Contribution counts**: documents researched, research entries, submitted actions, verified
  outcomes and resolved work. Each has a definition in `shared/record.ts`, over a stated window.
- **Personal documentation**: activities, training, awards, counseling (the existing record tables),
  and **drafts** (`record_drafts`): facts cited to events, plus wording. Owner-only.
- **Saved form** (`form_drafts`, ADR-0030): a goal, award, training entry, task or personnel change saved to finish
  later. It is not a record: nothing counts or lists it, and only its author reaches it. A recommendation or personnel
  change names its Marine and unit, and its author must still act for them there to save or send it. Sent through its
  kind's own route, it becomes the record or change in the same transaction that removes it. Kept 90 days after it was
  last saved, unless a legal hold keeps it. The Drafts page reads it beside the drafts each kind keeps itself
  (counselings not final, report packages, unsent correspondence, entries from work), and stores nothing.
- **Timeline**: the person's own activities, training, awards, counselings and goals reached, newest
  first, each opening its own record. It is read from each table when asked for and never stored.

## Record kinds and their sources of truth

`shared/recordKinds.ts` (`RECORD_KINDS`) names, for every concept above and the rest of the
domain model, its store, who writes it, who may correct it and which system outside
Vantage holds the official copy (ADR-0015). Vantage's copy is the person's working record.

- **Activity** (`activities`): work the person did. It is one kind among the others, and never stands
  in for an award, a course or a counseling. An activity drawn from a financial case (a
  fingerprint starting `work:`, `case:` or `draft:`, or one a work action or draft points at) stays tied
  to that case.
- **Training** (`trainings`, by `type`): training, courses and skills; PME; education; certifications;
  qualifications. The official copies are in MCTIMS and MarineNet, a school's transcript or the certifying
  body.
- **Award and recognition** (`awards`, by `type`). `recorded_by` names who entered it: the person, or the
  leader who recommended them. A recommendation is its recorder's and the chain's to change, never its
  subject's. The official copy of an award is in iAPS and MOL.
- **Counseling** (`counselings`, ADR-0027): one a counselor writes is a draft only they see, may be
  shared with its Marine for review, and is finalized with the particulars its worksheet prints. Once
  final it changes only by amendment (its counselor, or a records manager of its unit), which keeps the
  text it replaced in `counseling_revisions` and asks the Marine to acknowledge the new text. Never its
  subject's to change. The person's own notes are theirs and always final. It prints, and downloads as a
  PDF, as the COUNSELING WORKSHEET (sections A to G, ADR-0033), drawn from the record and never stored. Its EDIPI
  boxes print each person's EDIPI from their own profile (the account's, else `users.form_edipi`, which only they set),
  only on the copy for the Marine and the counselor.
- **Timeframe** (ADR-0018): when a record happened. Activities and training have a start (`date`), an end
  (`end_date`, none for a single day), optional times (`start_time`, `end_time`, wall-clock HH:MM) and
  `ongoing` (begun, no end yet). An award has its date (the day it was given, and the end of the period it
  recognizes) and an optional `period_start`. Goals, projects, assignments and responsibilities have the two
  days they already had. Counselings and tasks have one date. `TIMEFRAMES` in `shared/timeframe.ts` describes
  each; no record ends before it starts, refused by the forms, the server and database triggers alike. A
  record is in a period when any day of it is (an award by its date), counted once per report.
- **Import and export** (ADR-0019): every category of a person's record goes out and comes back as what it
  is (`TRANSFER_CATEGORIES` and `RECORD_COLUMNS` in `shared/recordTransfer.ts`). An **import**
  (`record_imports`) is staged, reviewed by a rolled-back run of the same writes a form makes, then written
  once; each record it wrote is listed in `record_import_origins` (created, updated with what it said before,
  a file attached, a profile field set), which is what a record's page shows and what the one undo reads. A
  file's ids never name a record here, and a duty row comes in as duty, its type found by code in the importer's own
  Unit Instance, and is never made an Activity.
- **Report** (ADR-0020): one document (`vantage-report/1` in `shared/reportCatalog.ts`) about the reader, a Marine
  they lead, or a unit and the units beneath it: title, whom it is about, unit, period, generated on and by, the
  filters in force, the handling line, figures, sections of charts and tables, and notes. It is built when asked
  for and never stored; the screen, the print page and every file are drawn from it. A **saved report**
  (`report_definitions`) keeps a report's type and filters under a name, private or shared with one unit, never its
  figures, and a shared one names no Marine. **Training standing** is worked out on request: each training
  requirement a Marine falls under (by unit) is met, due again within 60 days, past due, or has no record shared.
- **Financial error snapshot** (ADR-0021): one filed error report of one kind (`error_report_types`, the Unit
  Instance's own, the standard five given), for one unit, standing on one day (`error_snapshots`), with a row per
  identifier (`error_snapshot_rows`): the fields its columns were given roles for, every column it kept, and the Marine
  its owner names when it names exactly one. A unit and a kind make a **series**; any two of its reports compare (new,
  still open, reopened, resolved; amount, owner and status changed), worked out on request and never stored. A filed
  report and its rows never change and are never deleted; one filed in error is **withdrawn** with a reason, kept, and
  in no comparison. Filing never creates or changes a case in the queue.
- **Duty** (`duties`, ADR-0023): a duty a Marine stood, for one unit (always shared with it, never private), of one
  of its Unit Instance's duty types, with its start and end day and time. Its hours, duty days, overnight and
  multi-day are worked out by the server (`shared/duty.ts`), as are its conditions (weekend and overnight from its
  times; holiday, short notice, extended and consecutive claimed). It is scored once, under the version in force on
  its first day, and keeps that version's id and number, its calculated points and how they were worked out; it is
  scored again only when its days, times, type, conditions or unit change. It is submitted for review (`pending`),
  and an approved or rejected duty is never changed, deleted or moved. A leader who counsels a Marine may record it
  for them (`recorded_by`); the Marine is told and cannot change it. A duty, its type and its scoring version stay in
  one Unit Instance (triggers).
- **Training evidence** (ADR-0025): a training holds its evidence as files. Each file says what it is
  (**certificate**, **transcript**, **completion document**, **qualification document**, **roster** or other) and, in
  one line, what it shows, beside its name, format, size, who added it and when. Whoever may read the training opens its
  evidence; whoever may edit it adds a file, corrects what a file is or its description, and removes one. The file
  itself never changes. Files on the other record types have a description and no evidence type. A file keeps both
  through an export, an import, a move to another record type and its undo.
- **Duty review** (ADR-0024): a reviewer in the duty's unit (Review duty with View shared records, held through the
  chain of command) **approves** it, **returns** it for correction with a reason, or **rejects** it with a reason; a
  correction sends a returned duty back, and a decision is **reopened** with a reason. A duty counts only once
  approved, at its **approved points**, which are apart from its **calculated points**: approval copies the calculated
  ones, and any other figure is an **override** (Override duty points, with a reason, at approval or afterwards). No
  review scores a duty again. Nobody decides their own duty; approving one's own, at its calculated points, takes a
  role that names **Approve own duty**, which no standard role and no full unit authority holds and nobody grants
  themselves: a role names it when the role is made, and it counts only for a Marine someone else granted that role.
  Every decision, change of points and resubmission is a row of `duty_reviews`, never rewritten, in its
  duty's Unit Instance, and gone only with its duty.
- **A move** between activities, awards and training, or from an activity to duty, is its owner's alone. One transaction gives the
  entry a new id in its new table, carries its files and comments, removes it from the old one and
  writes **record lineage** (`record_lineage`): from, to, the whole row as it stood, who, when and why.
  An undo puts the entry back under its original id. Readers of an entry see that it moved; what it said
  before is its owner's only. Nothing moves on its own: migration 023 moved nothing, and each Marine
  moves the entries they choose ("Marine confirms", decided 2026-10-17).

## Discussion and notices

See [ADR-0031](../engineering/ADR/0031-workflow-messages-and-notices.md). Nothing here is a chat: what is said hangs on
the record or work case it is about, and is read by exactly those who read it.

- **Discussion entry** (`comments`): one thing said on a record (activity, project, task, goal, training, award,
  counseling, duty) or a work case, by its author, in the record's unit. Its `kind` is one of:
  - **comment**: a remark, with the people it names (`mentions`). Its author edits it, and its author or a records
    manager of its unit removes it; removed comments go with the recycle bin after 30 days. A work case takes none.
  - **clarification request** ("Ask a question") and **review request** ("Ask for review"): asked of one named person
    (`addressee_id`). Its `state` is `open` until it is `answered` (a question), `looks_right` or `needs_changes` (a
    review), `withdrawn` by its author, or `closed` by its workflow (a review request on a duty once the duty is
    decided, any request on a case once it is closed, or on a record deleted or anonymized); `closed_by` and
    `closed_at` say who and when. One is open at a time per author, addressee, kind and record. A duty is asked for
    review only of someone who may decide it; a counseling takes no review request.
  - **answer**: the answer to a request (`reply_to`), on the same record.
  - **assignment note**: what a task or goal assignment to someone else says to its assignee (`addressee_id`), written
    with the assignment.

  Requests, answers and assignment notes are kept as said. An entry said on a counseling while it is a draft or in
  review is `private`: only its counselor and its Marine read it, after it is final too. A Marine's own entries move
  with their record; what others said keeps a record in the Unit Instance where it was said.
- **Notice** (`notifications`): telling one person about one event. Its `kind` is named in `shared/notifications.ts`,
  which puts it in a group (Asked of you, Decisions on your records, Mentions, Discussion, Work updates, Your unit,
  Announcements, Security, Operations); a person may turn off Discussion, Work updates and Announcements. It names its
  Unit Instance (`org_id`), the record or work case it is about (`entity`, `entity_id`), who acted (`actor_id`), and,
  for a kind that coalesces, how many events one unread notice stands for (`count`). A notice about a record holds the
  event and who, never anybody's words, and the record's name is read when the notice is. It is shown only while its
  person may still open that record, follows the record when it moves, goes when it is destroyed or anonymized, and is
  kept 180 days unless a legal hold keeps it.

## Career

`career_steps` (owner-only next steps, each with its source and the date it was last checked) and
`career_profiles` (military goal, civilian interests). Readiness, training, awards and counseling are
the existing tables, each its kind's own store.

## Demo

`demo_workspaces` plus `users.demo_workspace_id`. Only a database flagged `meta.demo_database = '1'`
holds them. See `docs/security/SECURITY_MODEL.md`.
