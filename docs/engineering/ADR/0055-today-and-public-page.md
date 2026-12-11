# ADR-0055 · Today as one ordered list, and the public page as an information page

**Status:** accepted · **Date:** 2026-11-30 · **Builds on:** [ADR-0016](0016-information-architecture.md) (Today, the
action vocabulary), [ADR-0030](0030-drafts-in-context.md) (drafts waiting on their author),
[ADR-0034](0034-task-based-tutorials.md) (tutorial anchors) · **Amends:** ADR-0016 §4, for where Log activity appears
· **Amended by:** [ADR-0063](0063-public-page-paper.md) (§4's look: the public page in Paper, not dress blues)

## Context

Read on `b463cda`:

- Today had a "Your work" panel (questions asked of you, work in hand, the first four tasks), a separate "Your drafts"
  panel, reminders and the next career step inside "Your record and development", and "Waiting on someone else". Each
  was in its own order, so the page had no single answer to "what do I do first". Overdue tasks were mixed in with the
  rest; duty returned for correction was not on Today at all.
- Log activity appeared up to six times on one screen: the header pill (or the tab bar), the masthead button below
  xl, a Quick capture panel, the first-week list, and the empty outcomes state.
- The signed-out `/` on the commercial profile was a product page in the old brand palette: animated product mocks, a
  live parser demo and marketing headlines. It did not say how a person gets access.
- The Accessibility page said the films have captions. They have no caption track.

## Decision

### 1. One list on Today

`shared/today.ts` builds Today's list from what Today already reads (its own requests, the work it holds, its tasks,
career steps, drafts, its duty summary and the reminders `todayActions` gives for its own goals and readiness). It
reads nothing new and lists nothing another page would not show the same person. The order:

1. **Overdue:** work in hand, the person's own tasks and their career steps past due, earliest due first.
2. **Questions and reviews:** requests asked of them that they can answer (oldest first), duty returned to them for a
   correction (one line with the count, to the Duty page filtered to Returned), and requests they asked that nobody can
   answer any more, which only they can withdraw.
3. **Due soon:** the same kinds due within 14 days, soonest first, then goals closing and the FITREP period ending.
4. **In your hands:** the rest of the work held (a step that needs attention first, then by due date), then tasks
   (high and critical first).
5. **Started, not finished:** drafts waiting on their author, newest first, then readiness fields left empty.

A career step with no date or one more than 14 days off is a plan, not something due, and stays in "Your record and
development", unless that same step is in the list. What waits on someone else (a request they asked that can still be
answered, work waiting or blocked, work at verification with a review they asked for, and their own tasks marked
waiting) stays in "Waiting on someone else" and is counted there, not in the list.

The list shows its first 8 rows with Show all. Each stretch has a small heading. The masthead says how many things
need the person and how many are overdue, and how many wait on others.

### 2. Leaders see their figures first

A leader's Today opens on their section's figures (unassigned, overdue, blocked, waiting; open work by procedure;
teams), then their own list. "Needs a decision" and "Who holds what" follow the list, from the same workload read.

### 3. Log activity once

Today's content does not repeat Log activity. It is in the header from the large breakpoint (labelled from xl) and in
the tab bar below it, and N opens it anywhere. The first-week step says where it is. Quick capture is gone.

### 4. The public page

Signed-out `/` on the commercial profile is an official information page in dress blues: what Vantage is, who uses it,
how to get access through one's command (with Ask for help, which needs no account), the films with their words
written out, the trust pages, and questions. It follows the device's light or dark setting. It carries no sign-up,
pricing, trial or approval wording. An official statement and a contact are shown only once their words are supplied
(`OFFICIAL` in `src/config/site.ts`); until then the page shows nothing in their place, not a placeholder. MCEN keeps
signed-out `/` as sign-in, unchanged.

### 5. Captions

The Accessibility page says the films have no caption track yet, and that their words are on screen and listed beside
each player, until captions are added.

## Consequences

- The tutorial step "See what needs you" points at `today-needs-you`, named Needs you.
- Counts that would need a new read are not on Today yet: duty waiting for the reader's review (the review queue lists
  and audits rows), counselings to acknowledge, correspondence follow-ups and support tickets. Each needs a count-only
  read first.
- `tests/server/today.test.ts` pins the order; `tests/server/landingPage.test.ts` reads the prerendered page for its
  sections and its wording; `tests/browser/70-home-pages.spec.ts` checks both pages with axe at 320, 390, 768 and
  1280 px, light and dark.
