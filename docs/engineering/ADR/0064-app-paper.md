# ADR-0064 · The application and both consoles in the Paper look

**Status:** accepted · **Date:** 2026-12-10 · **Builds on:** [ADR-0063](0063-public-page-paper.md) (the Paper look),
[ADR-0056](0056-performance-budgets.md) (first-load budgets), [ADR-0032](0032-performance-accessibility-responsive.md)
(focus and widths) · **Replaces:** the dress blues look described in `docs/design/DESIGN_SYSTEM.md` since 2026-11-17

## Context

ADR-0063 put the public page in Paper: white paper, warm grey ink, one blue, Figtree. The signed-in application, the
Unit Manager console, the Vantage Administrator console and the sign-in page kept dress blues: a navy rail, top bar and
masthead, gold markers, a scarlet signal colour, serif page titles and square-cut corners. The owner asked for the rest
of the website in the same look as the public page, so a person moves from the public page to sign-in to their work
without a change of style.

## Decision

1. **Tokens.** `src/styles/index.css` sets Paper's values: the page and cards are white (`#FFFFFF`), quiet fills
   `#F7F7F5` and `#EFEFED`, hairlines `#E9E9E7`, ink `#37352F` (12.3:1 on white), secondary ink `#4A4945` and muted ink
   `#6B6A66` (5.4:1 on white). The dark theme is `#191919` with cards at `#202020` and ink `#E6E6E3`. Cobalt, the
   default palette, is the public page's blue (`#1F6FC5`); its soft fill is `#EEF4FC`, so blue text on it clears 4.5:1.
   The other eleven palettes keep their hues and are generated from these neutrals by `scripts/palettes.mjs`, which now
   refuses any palette whose accent text on its soft fill is under 4.5:1.
2. **The frame.** The sidebar (`--rail`) is the quiet grey beside a white page, edged by a hairline, and the page you
   are on is a soft grey pill with its label set heavier. The top bar and the phone's tab bar stand on the page's own
   ground (`--frame` is `--canvas`), edged by a hairline. A page's header has no ground of its own: a quiet eyebrow, the
   title in the sans at its boldest, the lede and the page's actions. There is no piping, no gold and no scarlet;
   `--marker` and `--signal` are the palette's accent. `.on-navy`, the rule that gave what stood on the navy the dark
   tokens, is gone.
3. **Type and shape.** Figtree, the public page's face, is the application's face too (`public/fonts`, OFL), with
   Inter behind it for letters outside its Latin subset; page titles are the sans, not a serif. Labels are in sentence
   case, not tracked capitals. Corners are soft: a control 6px, a card 10px, a tag 4px; tags are flat, with no outline.
4. **Consoles, sign-in and the rest.** Both consoles share the application's sidebar, header and page header
   (`ConsoleFrame.tsx`). The sign-in page sets its panel in the sidebar's grey with warm ink, its card white with a
   hairline, and its buttons and fields at the controls' radius. The server's own "Page not found" page
   (`server/app.ts`) takes the same colours and face.

## Consequences

- The first load of the application and of each console has 2 KB less style sheet (23.0 KB, gzipped, from 24.9 KB);
  the script is unchanged. The budgets in `scripts/perf-budget.json` stay as they are.
- Every palette passes `scripts/palettes.mjs` and `tests/server/colorTokens.test.ts` in light and dark. The browser's
  `theme-color` and the install manifest are white (`#191919` in the dark theme), and the documents preload Figtree in
  place of Geist. Geist stays only in `scripts/icons.mjs`, which draws the icons and the link-preview card.
- Printed reports and the counseling worksheet are unchanged: they keep paper's own colours (ADR-0033).
- Email (ADR-0048) took the same look the next day ([ADR-0065](0065-email-paper.md)). The published films (ADR-0061)
  still show the application's earlier look until they are recorded again.
- `docs/design/DESIGN_SYSTEM.md` and `docs/brand-2026.md` describe the look as it now is.
