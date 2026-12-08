# ADR-0061 · The films as step-by-step tutorials, recorded again on today's screens

**Status:** accepted · **Date:** 2026-12-05 · **Builds on:** [ADR-0060](0060-film-kit.md) (one kit for every film),
[ADR-0036](0036-trailer-ten-outcomes.md) (the trailer), [ADR-0034](0034-task-based-tutorials.md) (the Field guide's
films) · **Amends:** ADR-0060 sections 1 and 2

## Context

Read on `60bd4d8`. ADR-0060 gave every film one look, edit, loudness and caption track, and recorded the trailer again
on it. The thirteen Field guide chapters kept their files from 2026-09-28, and two things were wrong with them:

- **They showed screens that are gone.** Setting up Vantage created an "owner account", opened the "Owner console",
  switched self-registration and made invitation links; Retention and privacy worked in `/operator`; Your first week
  opened "Team". Since the Unit Instance rework, first launch creates the first Lead Vantage Administrator and the first
  Unit Instance, and a Unit Manager runs people, units, retention and privacy in the Unit Manager console. Smaller
  wording had drifted too: the visibility choice reads "Share with unit", not "My unit"; the import shows what will happen
  to every row rather than a list of rows; the profile says rank "sets JEPES or FITREP".
- **They did not read as tutorials.** The application sat in a still plate under a masthead, the camera moved only inside
  that plate, and a viewer was never told what the chapter would cover or which step they were on.

The project owner asked for the films to be made again in a new style, chapters and trailer alike: a more professional
look, a new style of editing, and a tutorial format.

## Decision

### 1. A stage instead of a plate (amends ADR-0060 §1)

The application's window, with no browser chrome, floats on the dress-blues ground (`film/src/kit/look.tsx` `Window`,
1520×855 at 200,92 of the 1920×1080 frame). The camera moves the whole window rather than the picture inside it
(`film/src/lib/take.ts`): it pushes in on what each step is about, up to 1.8×, holds the point of interest at a fixed
height so it never sits behind the words, and settles at each event as a camera operator would. While the camera is on
something that covers no more than 30% of the screen, that area stays lit and the rest dims behind a feathered edge;
on a cut the light fades with the dissolve until the camera finds something new. Clicks draw a ring in the accent
colour; a key press shows its keycap.

### 2. Chapters as step-by-step tutorials (amends ADR-0060 §2)

- Every chapter scene names the step it teaches (`step` in `film/src/script.ts`).
- A chapter opens on its title and the steps it covers ("In this guide"). The opening card is timed by the reading rule
  like any other card; with it and the reworded cards the chapters run 2 to 7 seconds longer. The trailer's title card
  stays 3.6 s.
- The words sit in a panel at the foot of the picture headed "Step n of m" and the step's name, written word by word.
- A tracker across the top names the guide and the chapter, marks one pill a step, and says "Demo data". The window
  and the tracker share one entrance and one exit, so "Demo data" is up from the first frame of the application to
  the last.

### 3. The trailer cut in the same style

The trailer uses the same stage, tracker and spotlight. Each outcome's take swings in from the side with a slight turn,
under a headline and its numbered outcome. Its words, outcomes, order and length (102.5 s) do not change.

### 4. Words that match today's screens

Setting up Vantage, Retention and privacy and Your first week are shot again on a fresh accounts-mode instance through
the Unit Manager console (`/console/:orgId`), with the roster and sign-in emails sent off camera through the same
console API (`/api/orgs/:orgId/accounts/import`, `/accounts/sign-in-details`). Eighteen cards were reworded to what the
screens now say. A take never films a page still drawing its loading placeholders (`film/tools/capture.mjs` `settle`).

### 5. One look, two kept for comparison

Dress blues is the look every published film uses, the project owner's choice on 2026-12-06 after seeing the same
frames in all three. `paper` (light) and `night` (dark) are defined beside it
(`film/src/theme.ts` `LOOKS`) and render with `npm run film -- <ids> --look=paper` as drafts that are never published.

### 6. What stays

Everything else in ADR-0060: the reading rule, loudness, encode, captions from the timeline, the end card (the mark, the
wordmark and the film's name), the score and the pinned toolchain.

## Consequences

- All fourteen films are published again on 2026-12-06, so none is marked as recorded before the current look.
- Each film's transcript and caption track begin with its opening card ("In this guide: ...").
- A change to a chapter's steps changes its opening card, its tracker and its caption panel together; the test below
  holds them to the script.

## Verification

- `tests/server/filmKit.test.ts`: every chapter opens on its steps in order and names a short, distinct step per scene,
  as well as every ADR-0060 check.
- `tests/server/trailer.test.ts`: "Demo data" sits in the tracker, and in every film the tracker takes the window's
  entrance and exit.
- `npm --prefix film run check`: every published film against the kit.
- Every chapter's captured frames were reviewed against its words, and every published film frame by frame.
