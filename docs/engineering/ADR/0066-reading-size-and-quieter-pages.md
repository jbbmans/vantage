# ADR-0066 · A reading size of 14px, and quieter pages

**Status:** accepted · **Date:** 2026-12-11 · **Builds on:** [ADR-0064](0064-app-paper.md) (the application in Paper)

## Context

ADR-0064 put the application in Paper and kept its sizes: body text at 13px, the text of a row at 12px, captions at
11px and the smallest tags at 10px. Most of what a person reads in Vantage is a row, a caption or a form, so most of it
sat at 11 and 12px: small at arm's length on a desk monitor, and smaller still on a phone held at the waist.

A review of the signed-in pages found that the pages also said more than they needed to:

- Every page named its section twice: the top bar ("Records / Duty") and an eyebrow over the title ("Records").
- A page with nothing on it led with a row of zero figures (Duty had four), and figures in a row sat at different
  heights, since a card with a hint pushed its figure up and one without left it at the foot.
- Intros ran to two and three sentences of how a page works, and some pages carried notes about the system rather than
  the work ("The queue refreshes every 30 seconds…", "the control for doing it from the workbench is not built yet").
- The Activities table had a column of "4/5" with no heading, and every untagged entry said "Untagged" in amber.
- Help was one page about 11,800px tall: every answer, every film twice, the keys and the sources.

## Decision

1. **14px body text.** Each step of the type scale rises one pixel (`tailwind.config.ts`): `text-base` 14px, `text-sm`
   13px, `text-xs` 12px, `text-2xs` 11px; a panel's title is 16px. The public page sets its own sizes and is unchanged.
2. **One name for where you are.** A page's eyebrow that says the group the top bar already shows beside the title is
   shown only on a phone, where the bar has room for the title alone (`TopBarGroup`, from the shell to `PageHeader`).
3. **Figures when there is something to count.** Duty's figures, and the training, awards and counseling figures, wait
   until there is an entry; until then the page's empty state leads. A figure sits a set distance under its label, so a
   row of figures lines up whatever their hints. Training, Awards and Counseling each show their own figures, set on
   the page with no box each (`Figures`), where each had led with three cards, two of them about the other pages and
   read by two more requests; the three bordered cards inside the record overview's panel are figures on the panel.
4. **One sentence of intro.** A page's intro says what the page is for in one sentence; how it works is in Help. Notes
   about the system, not the work, are gone.
5. **Every column named.** Activities' strength has a heading. An untagged entry offers the area its words read like
   (the rules Quick Log already uses), taken with one press, and is otherwise untagged in quiet grey, not a warning.
6. **Help a topic at a time.** The field guide keeps its search, the way to each page and the tutorials, then lists the
   topics, one line each. A topic (`/help?topic=records`) opens with its answers and its films, and links written to
   the old page's sections and answers (`/help#records`, `/help#q-who-can-see`) open the topic that holds them.

7. **First loads carry less** (ADR-0057's rule, that a first load holds only what it draws). The public pages carried
   the whole list of changes, 15 KB gzipped and growing with each release, though only What's new shows it: now that
   page alone loads the list, before React adopts its markup, and stays as the server sent it if the list cannot be
   fetched. The registry of record kinds, prose a timeline reads ten labels from, moves out of the module Log activity
   loads (`shared/recordKindTable.ts`). The public page's first load falls from 118.3 KB to 103.4 KB and the app's from
   253.0 KB to 250.5 KB, and both budgets fall with them (`scripts/perf-budget.json`).

## Consequences

- Rows and tables wrap a little sooner; the widths at which a table scrolls are unchanged.
- The tutorial step that points at Duty's figures finds them only once there is duty (it already says so when a
  control is not on the page), and the tutorial test counts it among the steps that need records.
- The sentence at the foot of every page, that a Unit Instance's records are kept apart from every other's, is said
  where governance is explained: the first of the controls on the demo's Unit Manager console page ("Kept apart"), as
  the Unit Manager console already says it. The trailer's closing scene films it there.
- The walkthrough films were recorded before Paper and showed the old look; all fourteen are recorded again from these
  pages, in Paper (ADR-0060, amended).
