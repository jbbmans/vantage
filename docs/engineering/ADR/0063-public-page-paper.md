# ADR-0063 · The public page in the Paper look

**Status:** accepted · **Date:** 2026-12-10 · **Builds on:** [ADR-0055](0055-today-and-public-page.md) §4 (the public
page as an information page), [ADR-0056](0056-performance-budgets.md) (first-load budgets) · **Amends:** ADR-0055 §4,
for the public page's look

## Context

ADR-0055 set the signed-out page in dress blues: a navy band with the gold-over-scarlet piping, a serif title, and ink
on a warm paper canvas. The owner asked for a public page without Marine Corps styling and chose a plain,
document-like look (white paper, warm grey ink, one blue), to go with the new mark in `shared/brand.ts`. The page also
said little about the work Vantage is built around: the financial management analyst's cases, procedures and record.

## Decision

1. **The look.** The public page and the plain-language pages beside it are white paper with warm grey ink (`#37352F`),
   one blue (`#1F6FC5`) for actions and the mark's sight, soft tags in seven tones, ruled paper behind the hero and the
   access band, and two dark bands (`#191919`): the tour of the screens, and security. The face is Figtree, the
   wordmark's face, served from `public/fonts` under the OFL; code is set in JetBrains Mono. The page follows the
   device's light or dark setting, as before; in the dark theme the paper is `#191919` and the tags take their dark
   tones. Tag text clears 4.5:1 on its own ground in both themes (the red tag's text is `#B23A35`, not the brighter
   `#C4413C`).
2. **What it says.** The hero names the people it is built for (Financial Management Resource Analysts, MOS 3451),
   says what the work looks like in one line, and keeps the page's one `h1`, "Vantage". Each section is headed by its
   name as the `h2` (the names ADR-0055 lists and the tests read), with a statement under it. The sections: who uses it,
   the screens, what Vantage is (eight features, then the rest a line each), how it works, compared with a spreadsheet,
   the films, security, privacy and accessibility, integrations and API, questions, and how to get access. Everything
   ADR-0055 §4 requires stays: no sign-up, pricing, trial or approval wording; access through one's command, with Ask
   for help; the films with their words written out; the trust pages; and the official statement and contact only once
   they are supplied. Every figure on the page describes what the application does or sets today.
3. **Sample screens.** The hero carries a picture of Today on sample data that plays a case on a twelve-second loop, and
   a dark band carries a tour of six screens a visitor can use (the tabs, the work queue's rows, the procedure's steps).
   Every name, number and reference in them is made up and labelled as sample data. They are markup and CSS, not
   images, so they follow the theme and add no image weight.
4. **Motion.** What moves is decoration: the hero's screen, the feature cards' small pictures, the dots on the ruled
   paper and the dashed line under How it works. None of it holds a heading or a paragraph, so the page is whole at
   rest (ADR-0055, `20-public-site.spec.ts`). The parts that change state are inert and hidden from assistive
   technology, with words beside them saying what they show, and all of it stops when the device asks for reduced
   motion.
5. **No demo button.** The design's "Open the demo" became "How to get access": the demo is a separate deployment, and
   the public page sends people to their command, never to a sign-up.

## Consequences

- The public page's first load rises to 117.6 KB of script and 10.8 KB of styles, gzipped (from 106.7 KB and 5.3 KB).
  Its budgets in `scripts/perf-budget.json` are today's sizes rounded up to the kilobyte, as ADR-0056 sets them. The
  application's own documents load nothing new.
- The landing and trust pages pass axe at WCAG 2.2 AA from 320 to 1280 px in both themes (`70-home-pages.spec.ts`,
  `55-a11y-widths.spec.ts`), with no sideways scroll; on a narrow screen the comparison table scrolls inside its own
  focusable box.
- The Accessibility page's known limitations no longer say PDFs are untagged (they have been tagged since 2026-12-09),
  and they name the comparison table among the tables that scroll sideways.
- The films still show the application's earlier look until they are recorded again.
- `docs/design/DESIGN_SYSTEM.md` and `docs/brand-2026.md` describe the public page as it now is.
