# ADR-0060 · One kit for every film: look, edit, loudness, captions, music and toolchain

**Status:** accepted · **Date:** 2026-12-05 · **Builds on:** [ADR-0036](0036-trailer-ten-outcomes.md) (the trailer, its
text alternative), [ADR-0034](0034-task-based-tutorials.md) (the films stay, each marked when it was recorded before the
current look), `docs/design/DESIGN_SYSTEM.md` (dress blues) · **Amends:** ADR-0036 sections 3 and 4

## Context

Read on `0bd848d`. The trailer and the thirteen Field guide chapters were made by the same pipeline (`film/`) but to
different rules:

- **Two looks.** The trailer had dress blues of its own (`film/src/trailer/Trailer.tsx`); the chapters kept the look
  from before it, with their own backdrop, kicker and palette (`Backdrop.tsx`, `Caption.tsx`, `theme.ts`).
- **Two loudness targets.** The trailer was normalised to -14 LUFS and the chapters to -16, both limited at -1.5 dBTP
  before the encoder. Measured on the published files: the trailer at -14.07 LUFS with a true peak of -1.31 dBTP, the
  chapters at -16.01 to -16.04 LUFS with peaks from -1.75 to -4.55 dBTP. Moving from the trailer to a chapter dropped
  the level by 2 LU.
- **Two encodes.** CRF 20 capped at 5 Mb/s for the trailer, CRF 21 at 3.5 Mb/s for the chapters.
- **End cards with more than the film's name.** The trailer's said "Synthetic demo data."; each chapter's carried the
  old public address.
- **No captions.** No film had a caption track. The Field guide's player was built to show one (`<track>` in
  `VideoSlot.tsx` and the public page), and the Accessibility page listed it as a known limitation.
- **A synthesised score.** Each film's music was made from oscillators and noise in `film/tools/score.mjs`.
- **An unpinned toolchain.** React and React DOM were `^19.3.0`; Remotion's browser was a fixed path to a headless
  shell build (`chromium_headless_shell-1194`) that a newer Playwright no longer installs; the serif of the titles was
  whatever the rendering machine had. A stills step measured screenshots that no composition read any more.

## Decision

### 1. One look

(Amended 2026-12-05 by [ADR-0061](0061-films-as-tutorials.md): the plate and masthead gave way to a stage the camera
moves, a tracker and a caption panel; the chapters open on the steps they cover.)

(Amended 2026-12-11: the look is Paper, as the application's has been since 2026-12-10
([ADR-0064](0064-app-paper.md)): a warm white ground, warm grey ink, cobalt for the marker and the rule, and the sans
for titles, from the application's own light tokens (`film/src/theme.ts` `PAPER`). Dress blues stays as `blues`, for a
draft to compare against. All fourteen films were recorded again in it, from the application as it is after
[ADR-0066](0066-reading-size-and-quieter-pages.md) and [ADR-0067](0067-tabs-and-a-profile.md). The capture also turns
off the browser's own spelling marks, which are not the application's.)

`film/src/kit/look.tsx` holds the look every film uses: the navy ground, the gold piping, the application in one plate
with a gold hairline and no browser chrome, the masthead (the scene's eyebrow, one mark per step, the count, and
"Demo data" while the application is on screen), the card's words above the plate, the title card and the end card.
`Trailer.tsx` and `Chapter.tsx` compose from it and draw nothing of their own but the trailer's cold open. The
chapters' backdrop, kicker, demo tag and palette are removed. Titles are set in Charis SIL 6.200 (SIL Open Font License
1.1, unmodified), which ships in `film/fonts/` so every machine renders the same serif.

### 2. One edit

(Amended 2026-12-05 by [ADR-0061](0061-films-as-tutorials.md): a chapter's opening card lists its steps and is timed
like any other card.)

`film/src/kit/standard.ts` `EDIT`: a card stays up 1.1 s plus 0.3 s a word, never under 2.4 s, rounded up to the next
half bar of the film's tempo. Title card 3.6 s, end card 4.6 s, takes dissolving over 10 frames and the end fading over
15. The chapters already read at that rate, so their timelines do not change; the trailer's grows from 101.25 s to
102.5 s.

### 3. Clean end cards

The end card is the mark, the wordmark and the film's name ("The trailer", "Field guide 02 · Working a case"), and
nothing else. "Demo data" stays in the masthead the whole time the application is on screen, so the end card does not
repeat it. This replaces ADR-0036's end card ("Synthetic demo data.").

### 4. Captions from the timeline

`film/src/kit/captions.ts` writes a WebVTT track for each film from its timeline: every card while it is on screen,
lines of at most 42 characters balanced across at most two lines a cue, and the sound in brackets where nothing is
written (`[Music]` under the title card, `[Music ends]` under the end card). Publishing writes it beside the film as
`public/videos/films/<slot>.vtt`, addressed by its content, and records it in `src/config/films.generated.json`; the
Field guide and the public page already offer it as an English caption track. The films have no speech and their words
are on screen, so the track is off until the viewer turns it on. All fourteen films have one, the thirteen chapters'
written from timelines that match their published files.

### 5. One loudness and one encode

`LOUDNESS`: -16 LUFS integrated, within 1 LU, with a true peak no higher than -1 dBTP, measured by EBU R 128 on the
published file's decoded audio, so the AAC encoder's overshoot is counted. The mix is brought to -2 dBTP to leave the
encoder that room. -16 LUFS is AES TD1008's distribution figure for music on streaming and on-demand services.
`ENCODE`: H.264 1920×1080 at 30 fps, CRF 20 capped at 5 Mb/s, AAC 192 kb/s at 48 kHz.

`film/tools/publish.mjs` measures the rendered file and refuses one outside the standard before anything is copied,
and records the measurement, with the address of the file it was taken on, in `film/measured.json` (beside the films,
not in the index the browser loads). `npm --prefix film run check` measures every published film again.

### 6. An original score on recorded instruments

Each film's notes are composed in code from its timeline (`film/tools/orchestra.mjs`), written as MIDI and played by
FluidSynth on the MuseScore General soundfont, then mixed with the interface's own sounds (`film/tools/score.mjs`). The
soundfont is MIT, its ensemble strings, drumline and cymbals CC0 and its piano public domain; neither it nor FluidSynth
is distributed with Vantage. `film/MUSIC.md` records every instrument's source, licence and credit, and `NOTICE` points
to it.

### 7. A pinned toolchain

`film/toolchain.json` pins Node 22.18 or later, Remotion 4.0.543, React 19.3.0 (exact in `film/package.json` and the
lockfile), Remotion's FFmpeg n7.1, FluidSynth 2.3 and the soundfont by package, version and SHA-256.
`npm --prefix film run doctor` checks each one and the two browsers, which are found where Playwright or the system
installed them rather than at one fixed path. The unused stills step is removed.

### 8. The trailer recorded again

The trailer is captured again on the current build and published on the kit: 102.5 s, -15.97 LUFS, -1.96 dBTP. One
shot changed: Today's "Needs you" list now heads its first group "Overdue" as well as marking the item, so the take
points at the item's own chip.

## Consequences

- Every film plays at one level and carries a caption track. The Accessibility page says so, and keeps the films' lack
  of audio description as a known limitation.
- The thirteen chapters keep their published files, look and score until they are recorded again on this kit; they
  are still marked as recorded before the current look, and their end cards still show the old address.
- Making a film needs FluidSynth and the soundfont as well as the browsers (`film/README.md`). The doctor names what is
  missing.
- A change to `film/src/kit/` changes every film; the films published before it are recorded again.
- The public page's first load carries each film's caption address and the release note: 107,618 bytes of gzipped
  script against a budget of 107,520. Its budget moves to 108,544, the next kilobyte, as ADR-0056 sets bundle budgets.
  The loudness measurements stay out of the browser's index for the same reason.

## Verification

- `tests/server/filmKit.test.ts`: the standard's numbers; every card up long enough to read; the timelines on disk
  equal to the script's; every caption cue in order, inside its film, within the line limits and carrying every word;
  every published film's caption track equal to its timeline's and named by its content; every film's loudness
  measured on the file it serves and within the standard; the end card's words; exact pins in the package and the
  lockfile.
- `tests/server/trailer.test.ts` holds the trailer to the ten outcomes, its end card's name and "Demo data" in the
  shared masthead. The browser specs load every caption track the Field guide and the public page offer.
- `npm --prefix film run check`: 14 films, 56 checks, all pass. The trailer's frames were reviewed scene by scene
  against the current build.
