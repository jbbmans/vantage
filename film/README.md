# Vantage films

The trailer (about 100 seconds: the ten outcomes, ADR-0036) and thirteen Field guide chapters. There is no narration:
each film says what it has to say in plain text on screen, over its own score. They are made in code, from the real
application, on one kit (ADR-0060), and published with one command:

```sh
npm run film                       # from the repository root: every film, end to end
npm run film -- trailer quick-log  # just these
npm run film -- --draft            # render to film/out only; publish nothing
npm run film -- --reuse-shots      # keep the captured footage; skip the browser
npm run film -- --capture-only     # capture footage, then stop
npm --prefix film run doctor       # is the pinned toolchain installed?
npm --prefix film run check        # does every published film still meet the kit?
npm --prefix film run studio       # Remotion Studio, to look at a composition
```

A full run takes about forty minutes on four cores.

## The kit

Every film is made to the same rules, kept in `src/kit/` and read by the tools and the tests alike.

| Rule | Where | What it says |
| --- | --- | --- |
| Look | `src/kit/look.tsx`, `src/theme.ts` `LOOKS` | A stage, not a frame: the application's window, with no browser chrome, floats on the application's own Paper ground, and the camera moves the whole window, pushing in on what each step is about and keeping it clear of the caption panel. Whatever the camera is on stays lit and the rest of the screen dims. A tracker across the top names the film, marks one pill a step and says "Demo data" while the application is on screen. A chapter opens on its title and the steps it covers ("In this guide"); each card is written word by word in a panel at the foot of the picture that names the step ("Step 2 of 5"). The trailer's takes swing in from the side under a headline and its outcome number. The end card is the mark, the wordmark and the film's name, and nothing else; it fades to black. Paper is the look, as it is the application's (ADR-0064): warm white, warm grey ink, cobalt, and the sans for titles. `blues` (the look before it) and `night` render with `npm run film -- <ids> --look=blues` for comparison, as drafts that are never published. |
| Edit | `src/kit/standard.ts` `EDIT` | A card stays up 1.1 s plus 0.3 s a word, never under 2.4 s, rounded up to the next half bar of the film's tempo so every change of card lands on the beat. The trailer's title card 3.6 s; a chapter's opening card (its title and steps) is timed like any other card. End card 4.6 s. Takes dissolve over 10 frames; the end fades over 15. |
| Loudness | `src/kit/standard.ts` `LOUDNESS` | -16 LUFS integrated, within 1 LU, with a true peak no higher than -1 dBTP, both measured (EBU R 128) on the published file after the AAC encoder. The mix is brought to -2 dBTP so the encoder has room. -16 LUFS is AES TD1008's figure for music on streaming and on-demand services. |
| Encode | `src/kit/standard.ts` `ENCODE` | H.264 1920×1080 at 30 fps, CRF 20 capped at 5 Mb/s, AAC 192 kb/s at 48 kHz stereo, fast-start. |
| Captions | `src/kit/captions.ts` | A WebVTT track for every film, written from its timeline: each card while it is on screen, in lines of at most 42 characters, two lines to a cue, and the sound in brackets where nothing is written (`[Music]`, and `[Music ends]` under the end card). |

Publishing measures the rendered file and refuses one outside the kit before anything is copied. `check` measures every
published film again and compares its caption track and transcript with its timeline. What it measured is kept in
`measured.json`, with the address of the file it was taken on; `check -- --write` writes the caption track and records
the measurement for a film published before the kit, without changing the film.

## What happens

| Step | Tool | What it does |
| --- | --- | --- |
| 1. Script | `src/script.ts` | Every film's on-screen text, one card at a time, and its music: key, mode, tempo, chords, texture and lead. The one place to change the words. |
| 2. Timeline | `tools/timeline.mjs` | Times every card by the edit rules and writes `src/generated/timelines.json`, which the capture, the score, the picture and the captions all read. |
| 3. Capture | `tools/shots.mjs`, `tools/capture.mjs` | The real application in the synthetic demo, driven by Playwright at 2× (2880×1620 frames). Not a screen recording: the recorder acts, lets the page settle, and stamps each frame with the second it belongs to, so the action plays at exactly the written pace. The pointer, the camera and the dissolves are drawn from the event log. |
| 4. Picture | `src/` (Remotion) | The kit's look. Chapters (`src/chapters/`): the title and the steps the chapter covers, then one take a step with the camera on what each card is about. The trailer (`src/trailer/`): a cold open in the serif, the mark, one take per outcome, a close on who governs a Unit Instance. The camera reads each take's event log (`src/lib/take.ts`). |
| 5. Score | `tools/orchestra.mjs`, `tools/midi.mjs`, `tools/score.mjs` | An original score per film, played on recorded orchestral instruments, mixed with the interface's own clicks and keystrokes and brought to the loudness standard. See `MUSIC.md`. |
| 6. Render and publish | `tools/render.mjs`, `tools/publish.mjs` | Renders to the encode, checks the file against the kit, and publishes it with its poster and caption track to `public/videos/films/`, each addressed by its content. `src/config/films.generated.json` lists them, with each film's `transcript` (every card it writes, in order, shown under the player as "What the film says"); `measured.json`, its loudness. |

## Toolchain

`toolchain.json` pins what a film is made with, and `doctor` checks each against it:

- **Node.js** 22.18 or later, and the film's packages at exact versions: Remotion 4.0.543 and React 19.3.0
  (`npm --prefix film ci`). Remotion brings its own FFmpeg (n7.1), which renders and measures.
- **ws**, which Remotion's renderer speaks to the browser over, is held at 8.23.0 (`overrides` in `package.json`).
  Remotion 4.0.543 asks for 8.21.0, which GHSA-37g9-w4hg-h9qr covers (8.0.0 to 8.22.2), and CI refuses a high finding
  in these packages. Holding `ws` leaves Remotion where the published films were made. Drop the override when
  Remotion next moves; 4.0.549 and later ask for a fixed `ws` themselves.
- **FluidSynth 2.3** and the **MuseScore General soundfont** 0.2.1, checked by its SHA-256:
  `apt-get install fluidsynth musescore-general-soundfont`. Set `FILM_SOUNDFONT` to use a copy elsewhere.
- **Chromium** for the capture and **Chromium's headless shell** for Remotion. They are found in `/opt/pw-browsers/`
  or where Playwright installed them (`npx playwright install chromium chromium-headless-shell`);
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE` and `REMOTION_BROWSER` point at others.
- **Charis SIL** (`fonts/`), the serif of titles, ships with the films, so a render never falls back to whatever serif
  the machine has. The sans and mono come from the application's own `public/fonts/`.

The capture also needs:

- **The synthetic demo** on `VANTAGE_DEMO_URL` (default `http://localhost:8798`). `render.mjs` starts it, and builds
  the application first if `dist/` is missing.
- **A fresh accounts-mode instance** on `VANTAGE_FILM_INSTANCE_URL` (default `http://localhost:8799`), for the films the
  demo cannot show: first launch, the sign-in email, and administration (`setup`, `governance`, `first-week`).
  `render.mjs` starts `tools/instance.ts` with an empty database and captures `setup` first; nothing else may be
  listening on that port.

`npm run typecheck:film` checks the compositions. The generated JSON they import is declared in `src/assets.d.ts`.

## Changing a film

- **Words:** edit `src/script.ts`. Each chapter scene has a `step`, the name the tracker, the opening list and the caption panel show. The next run re-times every scene, re-captures the footage to that timing, re-scores
  and writes the captions again.
- **What happens on screen:** `tools/shots.mjs`. `c.card(i)` is when card `i` of a scene appears, and `c.dur` is how
  long the scene lasts.
- **Music:** the `music` entry of each film in `src/script.ts`; the arrangement is `tools/orchestra.mjs`.
- **Look or rules:** `src/kit/`. A change there is a change to every film, and the films published before it are
  recorded again.

## Honesty rules

Every claim on screen is true of the product as it ships, and every figure on screen is invented: the synthetic demo,
or names and units marked synthetic on the fresh instance. Each film says so on screen. Nothing is edited into the
footage that the application did not do.

The trailer takes every outcome from one synthetic workspace. What the demo does not seed, two duties to review and two
weekly ULO reports, the capture makes first through the product's own API, as the Marine and the section lead would.
It never shows an address, a price or a sign-up: Vantage is an application a command runs on MCEN, not a public site
(ADR-0007). `tests/server/trailer.test.ts` holds it to the ten outcomes, in order, and to that wording;
`tests/server/filmKit.test.ts` holds every film to the kit.

## Licences

- **Remotion** is free for individuals and companies of up to three people; larger organisations need a company
  licence (remotion.dev/license).
- **Fonts:** Geist, Inter and JetBrains Mono (`public/fonts/`) and Charis SIL (`fonts/OFL-CharisSIL.txt`), all under
  the SIL Open Font License 1.1.
- **Music:** the scores are Vantage's own, played on the MuseScore General soundfont (MIT, with CC0 and public domain
  instruments). Every licence and credit is in `MUSIC.md`.
