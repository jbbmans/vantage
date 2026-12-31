# Security assessment: the platform redesign

_Assessed on 2026-12-15, as part 7 of the redesign specification asks, against the redesign as it stands at the head of
the close-out: pull requests #158 to #197 and the close-out's own. It covers what the redesign added or changed. The
security model as a whole is [docs/security.md](../security.md), every permission and privileged route is in
[PERMISSIONS.md](PERMISSIONS.md), and the checks run on the candidate are in the
[readiness gate](../engineering/READINESS_GATE.md)._

## Verdict

- **No critical or high finding is open.** One medium finding was fixed in the close-out: a real person and a real
  command used as sample data in the public repository (RA-1). What remains of it, in the history and in the frozen
  database fixtures, leaves public view once the repository is private, as the owner decided on 2026-12-15.
- **Every control the redesign added is enforced on the server** and held by named tests, listed below. No page
  hides a button as its only control.
- **What the owner accepts or decides:** demonstration instances share the service's database, so people outside the
  organization are offered the separate synthetic site (RA-2); a module switch is not access control (RA-4). The
  [limitations](../product/LIMITATIONS.md) list what the redesign did not build.
- **A dynamic scan now runs:** OWASP ZAP scans the API twice a month, and its first complete run found no high-risk or
  medium-risk alert (RA-5).

## Scope and method

The redesign's changes, by part of the specification:

| Part | Pull requests | Decision records |
|---|---|---|
| 1. The two consoles | #173, #178, #180 to #185 | ADR-0074, 0075, 0077, 0078, 0079, 0080 |
| 2. The demonstration environment | #179 | ADR-0076 |
| 3. JEPES and FITREP writing | #158, #159, #162, #164, #167 | `docs/product/NARRATIVE_WRITER.md` |
| 4. Transaction diagnosis | #172 | ADR-0073 |
| 5. Features and words | #174, #186 to #191 | ADR-0081 |
| 6. The manual | #192 to #197 | ADR-0082 |

For each change, the server code and its decision record were read for four questions: who may do it, what is
checked before it is kept, what is written to the trail, and whether anything crosses from one Unit Instance to
another. Each answer was checked against the tests that hold it. The repository was searched for personal data. The
checks recorded in the readiness gate were run on the candidate: the server suite, the browser suite, the type check,
lint, the build and the dependency audit. CodeQL runs on every pull request on GitHub. Its extended queries found 202
results on the main branch at `c315f2e`: 7 were fixed, and each of the others is recorded with its reason in
[STATIC_ANALYSIS.md](STATIC_ANALYSIS.md).

A dynamic scan with OWASP ZAP ran on 2026-12-15 and runs twice a month; its results are in
[DYNAMIC_SCAN.md](DYNAMIC_SCAN.md) (RA-5).

Not done: a test by a third party, and a review on the intended Marine Corps Enterprise Network (MCEN) host.

## The implementation requirements

Part 7 of the specification lists what the work must hold to while it is built.

| Requirement | How the redesign holds it | Evidence |
|---|---|---|
| Preserve existing operational data | Five migrations (051 to 055) add tables and triggers and nothing else; none reads, moves or reshapes a row. Every start that migrates keeps a checked, owner-only copy first. | `tests/server/databaseFixtures.test.ts`: a fixture frozen just before each of the five (schemas 50 to 54) upgrades with every row and its trail. |
| Keep backward compatibility | No address changed meaning: `/reports/statistics` opens Analysis's By month view. Stored role keys, permission keys and setting keys are unchanged. Save works as before beside Save as draft. | `tests/server/navigation.test.ts`: "every old address still lands on a page in the menu, with its query kept". |
| Authorize on the server | Every new route is in the privileged route inventory with its permission. The settings registry names the permission each setting takes, and the server refuses anything else whatever a page sends. | `tests/server/privilegedRoutes.test.ts`; `settingRestore.test.ts`: "who may put a setting back is the setting’s own rule"; `settingDrafts.test.ts`: "each setting keeps its own permission: who reads, drafts, publishes and discards". |
| Validate every configuration change | A draft is checked as a typed value is. Palettes, densities and text sizes come from fixed lists. A mark is judged as a PNG by its own structure, scanned and limited in size. Messages are plain text, at most 500 characters on the sign-in page and 800 for a welcome, in 12 lines. Module and layout lists are kept tidy and complete. | `settingDrafts.test.ts`, `branding.test.ts`, `modules.test.ts`, `todayLayout.test.ts`, `messages.test.ts` (below). |
| Prevent cross-unit exposure | Drafts, histories, marks, welcome messages and diagnosis feedback each belong to one Unit Instance; diagnosis feedback is held there by the database's boundary triggers as well. | `settingDrafts.test.ts`: "drafts stay in their Unit Instance"; `settingRestore.test.ts`: "a history holds only its own changes, and an announcement is never put back"; `branding.test.ts`: "a Unit Instance’s mark: uploaded by its Unit Managers, seen by its own people and Vantage staff only". |
| No unnecessary dependencies | The redesign added none. Of its pull requests, only #192 touches `package.json`, to add the script that takes the manual's pictures with Playwright, already a development dependency. The PDF is drawn with PDFKit, already in use. | `package.json` |
| Keep the deployment architecture | One Node process over SQLite, as before. The server reads no new environment variable. A demonstration instance needs no deployment of its own. | [HANDOFF.md](../engineering/HANDOFF.md) |

## What the redesign added, control by control

### Settings: the registry, Put back, drafts and publish (ADR-0074, ADR-0075)

- **Who may.** Each setting names the permission that changes it, and the same permission puts an earlier value back,
  drafts it, publishes it and discards it. Vantage Support reads the service's drafts and changes none.
- **What is checked.** A value put back or drafted passes the same checks as a typed one. A draft its setting has moved
  past is refused at publish, and a publish refused part way puts nothing in force, the settings held in memory
  included.
- **Security controls.** A limit that is a security control changes only once a second Vantage Administrator approves
  it. It is never drafted and never put back alone.
- **The trail.** Every change keeps its value before and after, who made it and when, and putting a value back is
  recorded as a change of its own.
- **Tests.** `tests/server/settingRestore.test.ts` (5 tests), `tests/server/settingDrafts.test.ts` (7), and
  `tests/browser/68-console-settings.spec.ts`.

### The sign-in and welcome messages (ADR-0077)

- Plain text with its line breaks, never markup, styling or a clickable link: a message cannot carry a script, and a
  web address in one is only text. A message that needs more is a page in Help that the message names.
- Only a Vantage Administrator writes the sign-in message, and only a Unit Manager of the Unit Instance writes its
  welcome message. Both are settings with a history.
- The welcome message is kept apart from the Unit Instance's settings (`welcome_messages`), so Vantage staff are not
  shown it, and only the Unit Instance's members read it.
- **Tests.** `tests/server/messages.test.ts`: "a welcome message: set by a Unit Manager, read by the Unit Instance’s
  members on Today, and by no one outside it"; `tests/browser/75-messages.spec.ts`.

### Branding (ADR-0078)

- Bounded: a palette from the twelve already checked for contrast, a density and a text size. No colour, font, style
  sheet, markup or script of an administrator's own, ever.
- A mark is a PNG judged by its own structure (a whole image, of a sensible size and shape), scanned for malware
  before it is kept, and served as an image and nothing else: its own type, `nosniff`, and a content security policy
  that runs nothing.
- The service's mark is public because the sign-in page shows it. A Unit Instance's mark is read only by its own
  people and by Vantage staff.
- A person's own appearance choices always come first.
- **Tests.** `tests/server/branding.test.ts` (7), including "a mark is a whole PNG of a sensible size and shape,
  checked before it is kept" and "an upload’s bytes are read only from a raw body, by its type, and copied";
  `tests/browser/76-branding.spec.ts`.

### Modules, the menu and Today's layout (ADR-0079, ADR-0080)

- Only Unit Managers change a Unit Instance's modules and layout, and only Vantage Administrators the service's. Each
  is a setting with a history, checked and in the trail.
- A module switch decides what is **offered**, not who may read: a module that is off leaves the menu, search, Help,
  the tutorials and Today, but its records are not deleted and the server still answers for them. The manual names
  this as a common mistake ("Turning a module off to hide records"). See RA-4.
- A layout hides a panel; it never removes what the panel shows.
- **Tests.** `tests/server/modules.test.ts` (5), `tests/server/todayLayout.test.ts` (4),
  `tests/browser/77-modules.spec.ts`, `tests/browser/78-today-layout.spec.ts`.

### Demonstration instances (ADR-0076)

- **Isolation.** A demonstration instance is a Unit Instance, so the same wall that keeps real Unit Instances apart
  keeps it apart: scope checks on every route and the database's boundary triggers. Its data is invented.
- **Who may.** Only someone who holds Unit Instances (`platform.orgs`) makes one or adds people, and adding is refused
  for any Unit Instance that is not a live demonstration.
- **Accounts.** Its invented people never sign in: their password is one nobody can type. A person added gets an
  ordinary account with a temporary passphrase, shown once and changed at first sign-in, or keeps the account they
  already have and is told. Up to 25 people at once, and nothing is written unless the whole form is accepted.
- **Ending.** Access ends when ended or on its date, and the account stays the person's. A fresh copy archives the old
  instance whole and deletes nothing, since the trail is append-only.
- **Watching it.** The page shows counts of actions and sign-ins for 14 days, never what anyone wrote. Every step is in
  the enterprise trail, and a temporary password is in no entry.
- **One exception, and only here.** The rule that keeps a role that reads records from an account its granter made,
  until that account has signed in as its own person (ADR-0013), is not applied, because every record such a role
  reads is invented. See RA-3.
- **Tests.** `tests/server/demoInstances.test.ts` (7), including "adding a person makes an ordinary account with a
  temporary password, and they see the demonstration and nothing else"; `tests/browser/73-demonstration.spec.ts`. The
  separate public demonstration (`VANTAGE_ACCESS_MODE=demo`) keeps its own tests in `tests/server/demo.test.ts`.

### Transaction diagnosis feedback (ADR-0073)

- Only those who work a case accept, reject or correct its recommendations. Anyone who may not see the case is told it
  does not exist.
- Feedback is kept as given: append-only, held in its Unit Instance by the boundary triggers, and written to the trail
  without its words.
- Feedback can never become policy by repetition. A correction reaches the next case as a lead just above inference,
  and becomes the command's guidance only when a Unit Manager puts it on file. A wrong correction, given once or many
  times, cannot rank as guidance.
- **Tests.** `tests/server/caseDiagnosis.test.ts`: "feedback on a recommendation is given by those who work the case,
  reaches the next case of its kind as a lead, and a Unit Manager puts it on file";
  `tests/server/caseDiagnosisEngine.test.ts`: "feedback from earlier cases sits beside the same recommendation, a
  correction ranks just above inference, and repetition never raises it".

### JEPES and FITREP writing (part 3)

- The writer is deterministic and sends nothing anywhere. AI is off unless a deployment turns it on, and whether it may
  draft evaluation text is still the owner's decision.
- Every figure in a text is traced to the entries it comes from. A hand edit that states a figure nothing supports is
  refused by both PDFs until the author confirms the figures are theirs, so an evaluation cannot quietly carry an
  unsupported number.
- **Tests.** `tests/server/ledger.test.ts`: "across 240 texts from seeded records, in both formats and densities, the
  writer states no figure the ledger cannot trace".

### The manual (ADR-0082)

- The manual and its PDF hold no one's records. Anyone signed in may download it, and nobody signed out.
- Its pictures are taken by `scripts/manual-screens.ts` from a server of its own in memory, over a demonstration
  instance of invented people. Nothing leaves the machine that takes them.
- **Tests.** `tests/server/manual.test.ts`: "anyone signed in downloads the manual, and nobody signed out does".

### The unit administration components (ADR-0081)

- Roles, units, invitations and the access log are each one component, shown in the console and on the unit's own
  pages. Each place keeps its own authority: what the console allows rests on Unit Instance permissions, and what a
  unit's page allows rests on the chain of command.
- A unit's access log is the console's audit trail narrowed to the unit, read only by those who hold View access log
  there, and never with an address or an EDIPI (the Department of Defense identification number).
- **Tests.** `tests/server/auditPerson.test.ts`: "a unit’s access log carries no address and finds none, and is
  searched and filtered as the trails are (ADR-0081)"; `tests/browser/80-unit-admin.spec.ts`.

## Findings

| ID | Finding | Severity | Status |
|---|---|---|---|
| RA-1 | Personal data as sample data in a public repository | Medium | Fixed in the code; the repository is to be made private (owner, 2026-12-15) |
| RA-2 | Demonstration instances share the service's database | Low | Accepted (ADR-0076); people outside the organization get the synthetic site (owner, 2026-12-15) |
| RA-3 | The "until proven" rule is waived in demonstration instances | Low | Accepted, by design |
| RA-4 | A module switch is not access control | Informational | Documented |
| RA-5 | No dynamic scan of the candidate | Informational | Fixed: OWASP ZAP scans the API twice a month; no high or medium alert (2026-12-15) |

**RA-1. Personal data as sample data.** The repository is public. Its test operator and setup helper named a real
person, with an email address and, beside them, a real rank, occupational specialty and staff section; the console's
personnel feed placeholder named the same person; another placeholder, the second Unit Instance the isolation tests
use, a code comment and the deployment examples named a real command. Every text file now names invented people and an
invented command, and `tests/server/samplePeople.test.ts` fails if any text file other than the authorship lines names
the author again (it reads the name from `package.json`, so the test names no one). Three things still hold the old
samples:

- the git history, which only a rewrite of every commit and a force-push to the main branch would change, and which
  clones and forks keep regardless;
- the fifteen frozen database fixtures (`tests/fixtures/databases`), written by earlier builds and checked against their
  recorded hashes, which the upgrade tests rest on (ADR-0041); and
- the vision document's statement of where the pilot is likely to run, which is the owner's statement rather than a
  sample.

On 2026-12-15 the owner decided to make the repository private, which takes all three out of public view; clones made
before then keep them. Changing the repository's visibility is a settings change only the owner makes. The authorship
lines (`NOTICE`, `PROVENANCE.json` and the package's author) name the author on purpose and stay. While the repository
is private, the CodeQL workflow skips its analysis unless GitHub Code Security is enabled for it, since CodeQL is free
only for public repositories.

**RA-2. Demonstration instances share the service's database.** The plan first required a separate database for any
demonstration. The owner decided instead that a demonstration is a Unit Instance on the service, with people added to
it under their own accounts. Its isolation is therefore the wall between Unit Instances, which the isolation tests
probe by id in path, query and body. A defect in that wall would reach real data from a demonstration account, as it
would from any other Unit Instance. So, as the owner decided on 2026-12-15, people outside the organization are offered
the separate synthetic demonstration site (`VANTAGE_ACCESS_MODE=demo`) instead: its own database, no accounts, and a
server that refuses to start on a database that holds real accounts. The Demonstration page and the manual say so.

**RA-3. The "until proven" waiver.** In a demonstration instance, a role that reads records may be given to an account
its granter just made. The records are invented, so this exposes nothing, unless someone types real work into a
demonstration. A demonstration instance is for demonstrating, and should not be used for real work.

**RA-4. A module switch is not access control.** By design (ADR-0079), turning a module off hides it from the menu and
its pages, and the server keeps answering for its records, so a link from a notification still opens one. Who may read
records is decided by roles. The manual's chapter on unit settings says so.

**RA-5. No dynamic scan.** HawkScan is configured (`stackhawk.yml`), but StackHawk refuses it (402 Payment Required:
the plan has expired), so the scan never started. Fixed on 2026-12-15 without a paid plan: OWASP ZAP scans every API
route of the demo build, signed in, twice a month and on demand (`.github/workflows/zap.yml`), and HawkScan runs only where the
repository variable `VANTAGE_HAWKSCAN` is true. The first complete run sent 344,101 requests from 21 active rules; none
raised an alert, the server logged no unhandled error, and the four passive alerts (one low, three informational) are
explained in [DYNAMIC_SCAN.md](DYNAMIC_SCAN.md). The scan sends empty request bodies, so it attacks no field inside a
body; the limitations say so.

## Decisions for the owner

Decided on 2026-12-15:

1. The repository is made private, which also covers the frozen fixtures and the vision document's line (RA-1).
2. People outside the organization are offered the synthetic demonstration site (RA-2, ADR-0076).
3. A counseling's review stays the Marine's, with no senior reviewer step (ADR-0027).
4. Who approves a support reset of an account that holds authority is left to MCEN's answer to I-31; until then a second
   staff member approves (ADR-0013).

Still open:

1. Whether AI may draft evaluation text where a deployment has it on (the plan's open question 2).
2. Whether Microsoft 365 mailbox connections are wanted on MCEN (I-22).
