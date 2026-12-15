# Platform redesign: audit and plan

_Written 2026-12-11 against the owner's specification "Major Platform Redesign, Administration & Intelligence
Enhancement". It is the review the specification asks for before any change: what Vantage already has for each part,
what is missing, and the order the work lands in. Nothing in it is built yet._

## Decisions already taken

| Question | Decision |
|---|---|
| The walkthrough videos | Kept, recorded again in the current look, and called videos wherever a person reads the word. |
| The role the specification calls "Unit Owner" | Stays **Unit Manager**, the name on every screen, test and document. |
| What is built first | JEPES and FITREP writing. |

## The application today

- **Shape.** One Node 22 process: an Express 5 API over SQLite (100 tables, 50 migrations, a ledger test that fails on
  an unrecorded schema change), and a React 19 client built by Vite. PostgreSQL is at stage 0: what stands in the way is
  counted and held by lint (ADR-0069).
- **Tenancy.** A command is a **Unit Instance** (`organizations`), with its units, teams, billets and roles. Vantage
  staff hold platform roles and read no operational records except through an approved, read-only, audited access.
  Isolation between Unit Instances is tested by id manipulation in path, query and body (`unitIsolation.test.ts`).
- **Two consoles.** The Unit Manager console has 18 sections (people, units and teams, billets, unit roles, duty,
  training, error reports, case guidance, announcements, work and reports, imports and exports, personnel feed,
  retention, Vantage access, privacy, audit trail, operations, settings). The Vantage Administrator console has 26
  (overview, operations, jobs, database, instance operations, Unit Instances, accounts, Vantage access, staff, sign-in
  health, feature flags, settings, announcements, limits, metrics, official guidance, course sources, AI, email, usage,
  privacy, audit trail, separation of duties, legal holds, maintenance, backup and restore).
- **Configuration.** Platform and Unit Instance settings are kept in the database with every change recorded whole:
  before, after, who and when (`setting_changes`, ADR-0053). Feature flags are switched in the console. A Unit
  Instance's configuration exports to a file and imports through a plan that shows what would change first.
- **Demo.** A deployment mode (`VANTAGE_ACCESS_MODE=demo`) on its own database. Each visitor gets a workspace of
  invented data that expires, as a Marine or as the section lead. It refuses to start on a database that holds real
  accounts. It shows the Unit Manager console as a summary, with only the privacy inventory live, and no Vantage
  Administrator console at all.
- **Writing.** `shared/writer/` (about 3,300 lines, deterministic, no AI) reads each entry into facts, holds back
  duplicates and required annual training with the reason, compiles the same work into one total, ranks by measured
  outcome, and writes JEPES input, a FITREP Section C draft (1,232 characters) and a résumé form. The studio lets a
  person pin or leave out an entry, ask for another wording of the whole text, edit it, and draw the PDF
  (`docs/product/NARRATIVE_WRITER.md`).
- **Diagnosis.** `shared/caseDiagnosis.ts` (ADR-0022, deterministic, no AI) reads a case as a whole and answers in ten
  fixed sections, from issue type to resolution criteria. Every statement carries one of five labels (known fact,
  derived value, recommendation, unknown, human decision required) and every recommendation names its source and that
  source's rank: official policy, official system guidance, approved local SOP, validated workflow, historical case,
  and inference last. Both consoles manage the guidance on file.
- **AI.** Optional, through the GenAI.mil gateway, off by default, with budgets and models set in the console.
- **Help.** Topics with search, task-based tutorials that follow the build, and fourteen videos.
- **Checks.** 1,954 server tests, 355 browser tests, first-load and query budgets, a wording check, a readiness gate
  last run on 2026-11-19.

## Part by part

### 1. The two administrative consoles

**Have:** users, units, roles, feature flags, announcements at both levels, health, jobs, audit trails, guidance and
SOP management, settings with a full change history, configuration export and import with a plan.

**Missing:**
- A registry that gives every setting its purpose, description, who may change it and its validation, and draws its
  page from that. Today each section is written by hand.
- Draft, preview and publish. A change takes effect as it is saved.
- Restore from history. The history is kept, but putting an earlier value back is manual.
- Branding and theme at the platform and Unit Instance level (a person can choose a palette for themselves today).
- Modules switched on and off for one Unit Instance; the order and visibility of the menu; a default dashboard layout.
- A sign-in and welcome message.
- Categories. Eighteen and twenty-six flat sections are hard to scan.

**Plan:** keep every section's function and rebuild the frame around it, in the manner of a hosting control panel:
categories on the left, one settings page each, a switch for each module, and a bar that holds unpublished changes
with Preview, Publish and Discard. One typed registry of settings feeds both consoles and the server's validation.
Restore is a new change that records what it restored. Branding is bounded: name, short name, an uploaded mark checked
for type and size, and a palette from the twelve already checked for contrast. No free HTML, CSS or script, ever.
Typography is a choice of text size and density, not of fonts, because the fonts are served from the site itself.

**Landed first** (ADR-0074): the registry (`shared/settingsRegistry.ts`), naming every setting the history keeps with
its category, purpose, the permission that changes it and whether an earlier value may come back; and **Put back** on
every history row the reader may undo, in both consoles, as a new change through the same checks as a typed value and
kept in the history and the trail. A security control is asked for with a second approval, never put back alone. Next:
draft, preview and publish (a table of their own, after migration 051), then the pages drawn from the registry.

**Landed second** (ADR-0075): **draft, preview and publish**. Save as draft, beside Save, keeps a change out of force
in `setting_drafts` (migration 052), checked as a typed value is. Both consoles show a bar while drafts wait, with
Preview (each beside what its setting holds now), Publish (every draft in force together, through the same path as a
typed value, or none) and Discard. A draft its setting moved past is refused until drafted again; each setting keeps
its registry permission; a security control is never drafted. Offered so far where a value is typed: the names, the
report handling line, and work and reports. Next: the pages drawn from the registry, with categories, which brings
Save as draft to the switches and the pages with editors of their own.

**Landed third: categories.** Both consoles list their pages under named categories in the rail (`group` on each
section, `inCategory` in `ConsoleFrame`), the overview above them. The Vantage Administrator console: Unit Instances,
People and sign-in, Configuration, Guidance, Running the service, Oversight. The Unit Manager console: People and
units, Work, Configuration, Data, Oversight. On a narrower screen a strip of the categories sits above the pages of the
one you are in. No page moved address, and none was added or removed. Next: the sign-in and welcome messages, then
branding, then modules.

**Landed fourth** (ADR-0077): **the sign-in message and the welcome message**. A Vantage Administrator writes the
sign-in message (Settings, Sign-in page): above the sign-in form, for everyone, before they sign in. A Unit Manager
writes the Unit Instance's welcome message (Settings, Welcome message): at the top of its members' Today, each of whom
may hide it until it changes. Plain text with its line breaks, never markup; both are settings with a history, drafts
and Put back. The welcome message is kept apart from the Unit Instance's settings (`welcome_messages`, migration 054),
so Vantage staff are not shown it. Next: branding, then modules.

**Landed fifth** (ADR-0078): **branding**. A Branding page in each console's Configuration: a palette from the twelve,
a density and a text size, each with Follow, and an uploaded mark. The service's choices are for everyone and a Unit
Instance's for its own people; a person's own, on their Appearance page, still come first, and Follow takes the nearest
choice above them. The text size is new: standard or large. A mark is a PNG judged by its own structure, scanned, and
kept in `brand_marks` (migration 055); the service's shows above the sign-in form, a Unit Instance's on the view
switcher. The palette, density and text size are settings with a history, drafts and Put back; a mark is changed where
it is uploaded. Next: modules.

**Landed sixth** (ADR-0079): **modules and the menu's order**. Eleven parts of Vantage are modules, from Correspondence
to Readiness. A Modules page in each console's Configuration: the service turns each on or off for every Unit Instance
that follows it, and a Unit Instance turns each on, off, or back to following the service for its own people. A module
that is off leaves the menu, search, the shortcuts, Help, the tutorials and Today, and its pages say it is not offered;
nothing in it is deleted, and the server answers as before, since a switch is not access control. The service also sets
the order of the menu's groups for everyone. Each is a setting with a history, drafts and Put back. Next: Today's
default layout.

**Landed seventh** (ADR-0080): **Today's layout**. Eight of Today's panels may be hidden or moved within their part of
the page: by the person (Arrange, on Today), by a Unit Instance for its people (the Unit Manager console's Dashboard layout
page) and by the service for everyone else (the Vantage Administrator console's); the nearest whole layout wins. What
needs you always leads. The Unit Instance's and the service's are settings with a history, drafts and Put back. With
this, every item part 1 listed as missing has landed. Next: the manual (part 6).

### 2. The demonstration environment

**Have:** an isolated demo on its own database, with invented data and expiry.

**Missing:** accounts an administrator creates, expires, disables and resets; temporary credentials; working consoles
inside the demo; a view of demo activity.

**Decided** (product owner, 2026-12-14): a demonstration is a copy of what a normal Unit Instance is, related to no
other, and the people who see it keep ordinary accounts that a Vantage Administrator adds under it, in one step.

**Landed** (ADR-0076): **demonstration instances**. The Vantage Administrator console's Demonstration page makes a Unit
Instance of the public demo's invented people, work, records and duty (`demo_instances`, migration 053), walled off as
every Unit Instance is; its invented people never sign in. **Add people** takes a name and an email each, the access
(Lead Unit Manager and unit leader by default) and how many days: an account made with a temporary password shown
once, or the account the email already has, in the same step. **End access** and the expiry sweep end it; **Fresh copy**
starts again from the invented data with the same people and archives the old instance, deleting nothing; activity is
counts. The public synthetic demo stays for anyone who only looks around. Next: the Vantage Administrator console's
pages over invented data, for the specification's administrator demonstration.

### 3. JEPES and FITREP writing (first)

**Have:** the reading of entries into facts, the holds, compiled totals for the same work, ranking, sourced limits,
pin and leave out, another wording, editing, PDFs, and fixed examples under test. It writes the Marine's input only,
never the reporting chain's marks or Section I, and that stays.

**Missing, against the specification:**
- Consolidation across different kinds of work that served one result. Today only the same verb on the same unit is
  compiled: thirty reconciliations become one total, but the research, corrections and reconciliations behind one
  cleared backlog stay three sentences.
- Groupings a person approves, splits or merges.
- Another version of one statement, and versions side by side. Today the whole text changes together.
- A ledger a person can read: each figure in a statement with the entries it came from, and a block on export when an
  edited figure no longer matches.
- JEPES and FITREP as two structures. Today the form changes the wording only.
- Leadership scope taken from the billet and the record, never assumed.

**Plan:**
1. Two format models as data, each with its structure, limits and source: JEPES billet accomplishments, and the FITREP
   Section C draft.
2. Themes: a second pass that proposes groups by shared result, case, project, system and period, each shown with its
   member entries and the reason. Nothing is merged until the person accepts it. **Landed** (`shared/writer/themes.ts`,
   "Groups" in `docs/product/NARRATIVE_WRITER.md`): the record offers different work on the same kind of thing and
   different work with the same outcome; the Marine takes an offer, takes a statement out, adds one, groups any two
   statements of an area by hand, and puts a group back apart. **Left:** an offer for entries filed under one project,
   which needs the report to read an entry's project and a rule for a project the reader may not see. Work in one
   system or one period was weighed and is not offered: most of an analyst's entries share a system, so the offer
   would be nearly the whole record. Cases are credited from the case histories, which are not entries.
3. Statements written from a theme's facts with action, scope and measured effect, with opening verbs varied across
   the text and adjectives kept to what an entry supports. **Landed with step 2** for a group: each part keeps its own
   clause and figures, and the statement closes on the outcome of the last work that states one. **Versions landed**
   (`shared/writer/versions.ts`, "Versions" in `docs/product/NARRATIVE_WRITER.md`): a statement's card lists its
   versions side by side, full or compact, with what was done first or what came of it first, each saying the same
   figures. The one the Marine chooses is written word for word and stays in the text until they give the statement
   back to the writer. Leading a statement with its outcome is also how a run of the same opening verb is answered;
   the writer never changes the verb an entry was logged with. **Left:** writing a statement again in new words. The
   writer adds nothing an entry does not say, so that is a draft, and it waits on step 6 and its decision.
4. The ledger and its check, run on every edit and before every export. **Landed first** (`shared/writer/ledger.ts`,
   `docs/product/NARRATIVE_WRITER.md`): every later step, and any draft from AI, is held to it.
5. The review screen: sources, proposed groups, statements with alternatives, the ledger, and export. **Sources
   landed** ("Sources" in `docs/product/NARRATIVE_WRITER.md`): the studio lists every entry of the period with where it
   went and lets the Marine leave one out, put one back or keep one. With groups, versions and the ledger already
   there, the studio now holds each part of this screen. **Left:** nothing is planned as a separate screen unless use
   shows the one page is too long; that is a question for the people who use it.
6. Where a deployment has AI on, the gateway may draft alternatives from the facts alone. The same ledger check runs
   on what it returns, and a draft with an unsupported figure or claim is not offered. With AI off the writer is whole.
7. Tests with fixed records for both formats, covering consolidation, limits, repeated verbs, unsupported claims and
   figures.

### 4. Transaction diagnosis

**Have:** most of the specification's shape already: issue identification from the import and the record, probable
cause, missing information, research, calculations, corrective action, approvals, verification, and a source
hierarchy that never lets inference pass as policy.

**Missing:** a stated confidence for each finding; the supporting documents a correction needs; downstream financial
effects; the action named as one of a fixed set (research, reconciliation, requisition amendment, award modification,
document correction, more documentation, coordination, escalation); and whether the recommendation was accepted,
rejected or corrected.

**Plan:** extend the diagnoser, not replace it. Confidence comes from the rank of the source and how complete the
evidence is, and is shown with its reasons. Feedback is recorded per recommendation and counts as a historical case,
the lowest rank above inference, until a Unit Manager validates it. It never becomes policy by repetition. Any AI
reading is labelled a hypothesis and ranks with inference.

**Landed** (ADR-0073, `case_diagnosis 1.1.0`). Every diagnosis states its confidence, high, moderate or low, with its
reasons, and the kind of action the evidence supports now, from the fixed set (`shared/caseActions.ts`); every
corrective recommendation names its kind. Two sections were added: the supporting documents the correction needs, and
its downstream effects on the ULO and commitment balances. A person who works the case accepts, rejects or corrects each
recommendation. The next case of the same issue type shows the counts and, to a reader who may open the earlier case,
the correction itself as a lead at rank 8, between the SME walkthrough and inference. Repetition never raises it: a Unit
Manager puts a correction on file from the console as the command's SOP, and the SOP then speaks instead. Not yet:
guidance written for the two new sections, and a check of the documents a case actually holds.

### 5. Features and words to remove

Candidates to examine, with usage counts from the console's own usage figures and a list of what depends on each:
the pages under Administration that repeat console sections (roles, units, invitations, access log); Analysis,
Statistics and the unit dashboard, which overlap; Goals beside the career plan's steps; Correspondence; the résumé
form. Nothing is removed until its list is approved. User-facing words are reviewed in the same pass.

**Audited** (`docs/product/FEATURE_AUDIT.md`): each candidate with who reaches it, what it overlaps, everything that
depends on it and a proposal. The usage figures could not tell several candidates apart from the pages beside them;
each now has a surface of its own (`shared/usageSurfaces.ts`), to be read after 30 days.

**Decided** (ADR-0081): nothing is removed. The unit administration pages become one component each, shown in the
console and on the unit's pages; Statistics folds into Analysis as "By month"; Goals and the career plan stay, each
pointing to the other; Correspondence and the résumé form stay; the writing page is "Write a JEPES or FITREP report".
**Done:** the words and the two sentences; Statistics as Analysis's By month view; one roles component, one units
component, one for invitations and join codes, and the console's audit trail drawing a unit's access log too, each
shared by a unit's page and the console. Part 5 is complete.

### 6. The manual

**Plan:** one manual, written in the repository, shown in the application under Help and drawn as a PDF by the
server. Its screenshots are taken from the demo by a script, so they follow the build. Eighteen chapters as the
specification lists them; each workflow with purpose, when to use it, what is needed, steps, expected result, common
mistakes, troubleshooting and permissions. It is written last for each part, from what was built.

**Done so far:** the foundation (ADR-0082): the manual as typed data, whose workflows cannot leave out one of the eight
parts; Help → Manual, a chapter a page, with a glossary; the PDF the server draws from the same words; the pictures,
taken by `npm run manual:screens` from a demonstration instance, so everyone in them is invented; and tests that every
acronym is spelled out, every menu path is real and every page in the menu is listed. All eighteen chapters are
written, in the order the part asks for: accessing Vantage, the interface, navigating the workspace, roles and
permissions, the financial management modules, creating and managing records, working with transactions, identifying
and resolving transaction issues, the reporting tools, JEPES and FITREP assistance, documentation and supporting
records, the administrative dashboards, configuring unit settings, managing users, the demonstration environment,
notifications and announcements, troubleshooting, and security and data handling. A test holds the eighteen in that
order. Part 6 is done.

### 7. Quality

Each part lands as its own pull requests, each with server tests for permissions and isolation, browser tests for the
flow, and the full suites run before it is offered. The close-out adds the security assessment, the permissions
document, the list of what was removed, the limitations, the deployment notes, and a new readiness gate.

**Landed first: the permissions document** (`docs/security/PERMISSIONS.md`). Drawn from the three catalogues and the
privileged route inventory by `scripts/permissions-doc.ts`: every permission with what each starting role, Unit Instance
role and platform role holds, the rules that hold whatever the role, Vantage access, and all 152 privileged routes with
who may call each, whether it asks the person to confirm it is them, and what it writes to the trail. A test fails while
the document differs from what the code draws.

**Landed second: the close-out documents.** The security assessment
([REDESIGN_ASSESSMENT.md](../security/REDESIGN_ASSESSMENT.md)): each control the redesign added, how the
implementation requirements are held, with the tests that hold them, and five findings, none critical or high. The one
medium, a real person and command used as sample data in the public repository, was fixed before it (#198); the
history and the frozen fixtures that still hold them are the owner's decision. What was removed and consolidated
([REMOVED_AND_CONSOLIDATED.md](REMOVED_AND_CONSOLIDATED.md)): nothing removed, five functions consolidated, three
names settled. What remains ([LIMITATIONS.md](LIMITATIONS.md)), each marked by design, owner's decision or next work.
The deployment and handoff notes ([HANDOFF.md](../engineering/HANDOFF.md)): the merge order, the five migrations,
what to do after an upgrade, and how to keep the documents true. Next: the readiness gate.

**Landed third: the readiness gate** ([READINESS_GATE.md](../engineering/READINESS_GATE.md)), run on the head of the
close-out. Twelve items join the gate of 2026-11-19, one for each testing requirement of part 7, each with the tests
that show it: administrator and Unit Manager permissions, isolation between Unit Instances and of the demonstration,
configuration persistence, rollback and validation, JEPES and FITREP output, diagnosis, the manual and the data an
upgrade keeps. On the candidate, 2,073 of 2,073 server tests and 379 of 379 browser tests passed, with lint, the type
check, the build and the dependency audit. The engineering gate passes; operational release waits, as before, on owners
outside the code. Part 7 is complete, and with it every part of the redesign.

## Order

1. JEPES and FITREP writing.
2. Transaction diagnosis.
3. The settings registry, publish and restore, then the consoles' new frame, branding, modules and messages.
4. The demonstration environment.
5. The feature audit and removals.
6. The manual.
7. Close-out.

This is several weeks of work, not one sitting. Each step is usable when it merges.

## Risks

- **Scope.** The consoles hold 44 working sections. The new frame moves them without rewriting what they do.
- **Publish and restore** touch every setting. The registry lands first, with tests, before any page is redrawn.
- **AI on MCEN.** Whether the gateway may be used for evaluation text is a policy answer this plan does not assume.
- **Demo isolation** rested on a separate database. The owner decided otherwise (ADR-0076): a demonstration instance
  is a Unit Instance on the service, kept apart by the wall between Unit Instances, and the separate public
  demonstration stays for people outside the organization (security assessment, RA-2).
- **Branding** is bounded so that no administrator can break contrast or inject markup.

## Still to decide

1. ~~Where the demonstration database runs (part 2).~~ Decided: a demonstration instance on the service (ADR-0076).
2. Whether AI may draft evaluation text where a deployment has it on (part 3).
3. ~~The list of features to remove, once the audit is done (part 5).~~ Decided: none; three merge or are renamed
   (ADR-0081).
4. Whether the manual is also wanted as a Word file.
