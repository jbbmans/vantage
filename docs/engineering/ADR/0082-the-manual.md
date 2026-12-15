# ADR-0082 · One manual, written as data, shown under Help and printed by the server

**Status:** accepted · **Date:** 2026-12-15 · **Builds on:** [ADR-0016](0016-information-architecture.md) (the menu),
[ADR-0020](0020-reports-printable-output.md) (the handling line every printed document carries),
[ADR-0070](0070-report-design.md) (the design every Vantage PDF shares)

## Context

The redesign specification asks for a complete operating manual: eighteen chapters, from signing in to security and
data handling, for every reader from a junior 3451 Marine to a Vantage Administrator. Every workflow in it must give its
purpose, when to use it, the information it needs, the steps, what the reader should see, the common mistakes, what to
do when it does not work, and who may do it. It must show the application as it is, in pictures of the real screens,
read like an official enterprise manual, and leave no acronym unexplained.

The Field guide already answers questions a topic at a time and teaches tasks with tutorials. Neither is a manual: a
topic does not walk a task through, and a tutorial is one task, done on screen. A manual written in a word processor
would drift from the application the day after it was written, and a page and a printed copy written separately would
drift from each other.

## Decision

1. **The manual is data in the repository**, under `shared/manual/`: chapters of sections, and sections of paragraphs,
   points, tables, pictures and workflows. A workflow's type has the eight parts as fields, and they are named once
   (`WORKFLOW_PARTS`): Purpose, When to use it, Required information, Step-by-step instructions, Expected results,
   Common mistakes, Troubleshooting and Permissions. Names on the screen are written in bold and values as typed are
   written as code, so both the page and the book set them apart.
2. **It is shown under Help → Manual**, a chapter a page (`/help/manual/:chapter`), with its contents and a glossary.
3. **The server prints it** (`GET /api/manual.pdf`) from the same data, in the design every Vantage PDF shares, under
   the deployment's handling line, with the pictures beside the steps that call for them and the glossary at the end.
   It is the same for everyone and holds no one's records, so it is drawn once per handling line and version, and it
   neither waits in the export line nor leaves an audit entry.
4. **The pictures are taken by a script** (`npm run manual:screens`) from the built application: a server of its own in
   memory, with the DoD notice and consent banner on, and a demonstration instance, so every person, unit and figure in
   them is invented. They are JPEG files of the 1280 by 800 screen under `public/manual/`, committed with the change
   that alters a screen they show.
5. **Tests hold the manual to what it promises** (`tests/server/manual.test.ts`): every workflow has all eight parts,
   each written out; every acronym is in the glossary and spelled out in the first sentence of its chapter that uses
   it, a heading being free to use it before; every menu path
   it names in bold leads to a page, and its table of the menu lists every page the menu has; every picture exists, is
   shown, and is numbered in order; and the printed book holds every chapter, every workflow and the handling line on
   every page. A page added to the menu fails the tests until the manual lists it.
6. **It is written a few chapters at a time.** The first three chapters come with this change; the others follow,
   each written from the code it describes.

## Consequences

- A change to a screen the manual pictures means running the script again; a change to a menu label or a Settings
  section the manual names fails the tests until the manual follows it.
- The manual adds about a megabyte of pictures to the build, and a chunk of text that loads only on its own page.
- The Field guide stays as it is, for questions; the manual is for learning a task from beginning to end, or for
  training someone with a printed copy.
- Settings' sections moved to `src/config/settingsSections.ts`, so the tests can read them.
