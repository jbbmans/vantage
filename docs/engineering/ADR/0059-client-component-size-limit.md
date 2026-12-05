# ADR-0059 · A size limit for client components, and the large ones split into parts

**Status:** accepted · **Date:** 2026-12-05 · **Builds on:** [ADR-0058](0058-typed-api-split-modules-paged-lists.md)
(the server modules split by concern, the typed API the parts read through)

## Context

Read on `16332cf`. The client (`src/`) held 594 top-level components. Some had grown with every feature that touched
them: the shell's `Shell` ran to 419 lines, the work queue's `Workbench` to 440 and the sign-in screen's `Login` to 376,
and `WorkItemPage.tsx` held 1,106 lines in one file. A change to one part of such a component meant reading all of it,
and nothing stopped one from growing further.

Counted as ESLint counts code lines (blank lines and comments left out), 30 functions were over 150 lines and 16
component files over 400:

- **Shell:** `Shell` (and `AppShell.tsx`), `TutorialPanel`, `QuickLog`, `PersonPicker`.
- **Record pages:** `Duty`, `Readiness`, `Goals`, `Records`, `MemberDetail`, `Career`, `Work`.
- **Record dialogs and panels:** `ImportWizard`, `AttachmentsPanel`, `RecordDialog`, `RecordImportDialog`,
  `NarrativeStudio`, `Help`, and two functions of `PersonnelRecord.tsx`.
- **Console sections:** `console/configuration.tsx`, `People` in `console/sections.tsx`, `admin/operations.tsx`,
  `Accounts` in `admin/people.tsx`, `RetentionConsole`.
- **Work:** `WorkItemPage.tsx` (with `StepPanel`), `Workbench.tsx`, `Correspondence.tsx`, `Comments.tsx`.
- **Reports:** `ReportStudio.tsx` (`Editor`), `ErrorReports.tsx` (`FileDialog`), `ReportLibrary`, `Reports`.
- **Other pages:** `Login.tsx`, `Team.tsx`, `Reference.tsx`, `Dashboard.tsx`, `Settings.tsx`.

## Decision

### 1. The limit

No function in `src/` over **150 code lines**, and no `.tsx` file in `src/` over **400**. Both are ESLint's own rules
(`max-lines-per-function`, `max-lines`, with `skipBlankLines` and `skipComments`) in `eslint.config.js`, with no
exceptions, so `npm run lint` fails on a component that grows back. Every function counts, so a hook or a helper is held
to the same limit as a component. The two `.ts` files over 400 lines (`config/help.ts`, `config/changes.ts`) hold help
text and release notes, not components, and the file limit applies to `.tsx` only.

### 2. How a component was split

Nothing a person sees or does changes.

- **The entry file stays.** Each file keeps its path and exports the same names with the same types (compared with the
  compiler before and after), so no import changed and each lazy route loads the same module. Its parts sit in a folder
  beside it named for it (`src/pages/workItem/` for `WorkItemPage.tsx`, `src/components/shell/` for `AppShell.tsx`) and
  are imported only through it, so they build into the same chunk.
- **Whole subcomponents and helpers moved verbatim** to their own files. That alone brought most files under 400.
- **A function over 150 lines was cut along what it computes and what it renders.** Its state, queries, mutations,
  effects and handlers moved into a custom hook called from the same component, in their original order, so every
  effect keeps its component and its place. Sections of markup became child components that take what they read as
  props and hold no state or effect of their own, mounted where the markup was and under the same conditions.
- **Where a child component would change React's tree,** the part is a plain function the parent calls instead. The
  work item's step forms are the one case: each step kind's form is called, not rendered, so a step that changes kind
  under the same key reconciles exactly as it did when the forms were inline.

## Consequences

- No client function is over 150 code lines and no component file over 400; the largest function is now 150
  (`DutyScoring`, moved unchanged). The work queue's logic is two hooks, the shell's four, the sign-in screen's two.
- The app's first load grows by about 1 KB gzipped (251.6 KB against a 253.0 KB budget): a minifier shortens local
  names but not the names of props and of the values a hook returns. Chunks are otherwise as they were; no new shared
  chunk.
- A part imports its entry only for types, so no new import cycle runs at load time.
- The work item's step forms are written as functions and called from the step panel; a new step form follows them.

## Verification

- `npm run lint` with the two rules: no finding. Run over `16332cf`'s `src/`, the same rules report 46 (the 30
  functions and 16 files above).
- The exports of all 36 entry files, with their types, compared with the compiler: the same, but for `Career.tsx`'s
  draft types, now declared in `career/drafts.ts` and named by that path.
- **Page by page against `main`.** One seeded database copied for each side, the same server code, and a browser with
  its clock fixed: 298 pages and opened dialogs (the demo Marine and leader, the operator in the app, the Unit Manager
  console and the Vantage Administrator console, the sign-in pages and the public pages, with Log activity, the command
  palette, the notification bell, the account menu, the view switcher, the shortcuts, a new record, the import wizard,
  the record import and a tutorial opened) render the same HTML with `main`'s build and with this one.
- A review of every split for behaviour over time (effect order, state lifetimes, handler identity, closures, keys,
  conditions, import cycles) found no difference; the one edge case it raised is the step forms in section 2.
- The browser suite passes unchanged.
