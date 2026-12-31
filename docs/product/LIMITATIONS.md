# Remaining limitations

_The list part 7 of the redesign specification asks for: what the redesign did not build, what it built narrower than
the specification describes, and what waits on someone outside the code. Each says which of three it is: **by design**
(decided, with the reason), **owner's decision** (open until the owner answers), or **next work** (planned, not built).
Written on 2026-12-15 against the redesign at the head of the close-out._

## The two consoles (part 1)

- **The pages are written by hand.** The settings registry (`shared/settingsRegistry.ts`) gives every setting its
  category, purpose, permission and whether an earlier value may come back, and the server checks every change through
  it. The console pages themselves are not drawn from the registry, so a new setting still needs a page. _Next work._
- **Save as draft is offered where a value is typed:** the names, the report handling line, the sign-in and welcome
  messages, and work and reports. Branding, Modules, Dashboard layout, feature flags, metrics, AI models, limits and
  Vantage access save at once. The server already drafts any of these whose earlier value may come back, so offering
  it is a change to the pages. _Next work._
- **Typography is a text size and a density, not a choice of fonts,** and colour is a palette from the twelve, not a
  colour of one's own. The fonts are served from the site itself, and every palette is checked for contrast before it
  ships. _By design (ADR-0078)._
- **The manual is not edited in a console.** It is written in the code (`shared/manual/`) and changes with each
  release, so it always describes the build it ships with; its tests fail when a menu path or a Settings section it
  names changes. What the consoles manage as documentation is guidance on file: the command's approved SOPs and
  validated workflows (Unit Manager console, Case guidance) and official policy and system guidance (Vantage
  Administrator console). _By design (ADR-0082)._
- **A layout arranges Today only:** eight of its panels, hidden or moved within their part of the page. The unit
  dashboard's layout is fixed. _By design (ADR-0080)._
- **A module is defined in the code.** The consoles switch the eleven modules on and off; adding a module is a change
  to the code, with tests that check the menu, the routes and Help agree. _By design (ADR-0079)._
- **A module switch is not access control.** It decides what is offered; who may read records is decided by roles. See
  the [security assessment](../security/REDESIGN_ASSESSMENT.md), RA-4. _By design._

## The demonstration environment (part 2)

- **The Vantage Administrator side of the demonstration is not built.** A person added to a demonstration instance
  sees the Unit Manager console and the unit as its leader does, but holds no platform role. Showing the Vantage
  Administrator console's pages over invented data is a later step. _Next work (ADR-0076)._
- **A demonstration instance lives in the service's database,** kept apart by the wall between Unit Instances rather
  than by a database of its own, so people outside the organization are offered the separate synthetic demonstration
  site (`VANTAGE_ACCESS_MODE=demo`), which has its own database and no accounts. _By design (ADR-0076, decided
  2026-12-15); see RA-2._
- **"Restore default data" is a fresh copy:** a new instance from the invented data, with the same people and dates,
  and the old one archived whole. Nothing is deleted, because the trail is append-only. _By design._

## JEPES and FITREP writing (part 3)

- **No offer to group the entries filed under one project.** It needs the report to read an entry's project, and a rule
  for a project the reader may not see. Work in one system or one period is not offered either: most of an analyst's
  entries share a system, so the offer would be nearly the whole record. _Next work for projects; by design for the
  rest._
- **A statement is not written again in new words.** Its versions reorder what the entries say, full or compact,
  action first or outcome first, with the same figures. New words would add what no entry says, so they wait on the
  decision about AI. _Owner's decision._
- **AI drafting of alternatives is not offered.** Where a deployment turns AI on, whether it may draft evaluation text
  is still open; with AI off, the writer is whole. _Owner's decision (the plan's open question 2)._
- **What the ledger does not check:** that the thing counted is the same thing (a typed "5 Marines" passes on an entry's
  "5 courses", which is why the list shows the entry), numbers written in words from one hundred up, a count that
  could be a year, typed without a comma and with no plural noun straight after it ("reduced by 2000"), a range of
  hours whose two ends both read as times of day ("from 1200 to 1000 hours"), a total typed by hand that joins an entry
  left out to one the text uses, and a total of part of a group typed by hand, which is named so the author can confirm
  it. _By design._
- **JEPES sets no length,** so the writer keeps the input to 1,000 characters. The order's per-attribute descriptors
  were not available as text, so the writer neither quotes nor paraphrases them. _By design._

## Transaction diagnosis (part 4)

- **Guidance on file cannot yet address Supporting documents or Downstream effects,** the two sections the redesign
  added. The guidance table's check lists the ten older sections, and widening it means rebuilding the table in a
  migration of its own. _Next work (ADR-0073)._
- **The documents section says what a correction needs; it does not check what is attached to the case.** _Next work._
- **Feedback is kept for cases shared with a unit.** A private case cannot give it. _By design._
- **A recommendation whose wording changes starts again,** so feedback given on the old wording stops reaching cases.
  _By design._
- **Feedback counts are not weighed by who gave them.** A Unit Manager's decision to put a correction on file is the
  only weight one person's word carries. _By design._

## Features and words (part 5)

- **Whether the career plan should become a private goal** is read from its own usage figures once they have counted
  for 30 days. _Next work (ADR-0081)._
- **Microsoft 365 mailbox connections stay off** (they are built, and a deployment turns them on with its own
  registration) until the owner answers whether they are wanted on MCEN.
  _Owner's decision (I-22)._

## The manual (part 6)

- **Its pictures are of a desktop screen,** 1280 by 800 in the light theme. The pages work on a phone, but the manual
  shows no phone screens. _By design._
- **A changed screen is not caught by the tests.** A menu label or Settings section the manual names fails the tests
  until the manual follows; a picture is only refreshed by running `npm run manual:screens` again. _By design._
- **It is a page under Help and a PDF.** Whether it is also wanted as a Word file is open. _Owner's decision (the plan's
  open question 4)._

## The service as a whole

- **The dynamic scan attacks no field inside a request body.** OWASP ZAP scans every API route of the demo build
  twice a month, signed in, and attacks paths, query strings and bodies; the route list does not describe the bodies, so ZAP
  sends each one empty. Every write checks its body against a schema on the server. See the
  [dynamic scan record](../security/DYNAMIC_SCAN.md). _Next work: describe the bodies in the route list._
- **No static analysis while the repository is private.** CodeQL is free only for public repositories, so once the
  repository is private its workflow skips the analysis unless GitHub Code Security is enabled. Every result at
  `dedf44b` is recorded with its reason in the [static analysis register](../security/STATIC_ANALYSIS.md).
  _Owner's decision._
- **An overview's minimum of three contributors holds for one range of dates at a time.** A member without View shared
  records is shown a team's totals only where three people shared something in the range asked for. Two ranges are not
  compared, and the usual one, the last 90 days, moves on each day, so totals read over several ranges can say more than
  one alone. Names, titles and private entries are in none of them. Holding those readers to set periods would narrow
  this, not end it. _Owner's decision._
- **SQLite only.** PostgreSQL is at stage 0: what stands in the way is counted (445 SQLite-only constructs) and held by
  lint, so the count only falls. _Next work (ADR-0069)._
- **The old samples remain in the history and the frozen fixtures.** The owner decided on 2026-12-15 to make the
  repository private, which takes them out of public view; the visibility change is the owner's to make. See RA-1.
  _Owner's decision._
- **Operational release** waits on the items only owners outside the code can close, listed in the
  [readiness gate](../engineering/READINESS_GATE.md): among them the decision to operate on MCEN, evidence from the
  intended host, and the sign-in policy. _Owner's decision._
