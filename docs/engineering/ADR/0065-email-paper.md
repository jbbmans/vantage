# ADR-0065 · Email in the Paper look

**Status:** accepted · **Date:** 2026-12-11 · **Builds on:** [ADR-0064](0064-app-paper.md) (the application in Paper) ·
**Amends:** [ADR-0048](0048-email-look-and-allowed-domains.md) §1, the look only

## Context

ADR-0064 put the application, both consoles and sign-in in Paper and left email in dress blues: a navy masthead, gold
and scarlet piping, a serif title, square-cut corners. A message that opens from a password reset, an invitation or the
weekly digest should look like the place its button leads to.

## Decision

The seven messages keep their words, their structure and every rule of ADR-0048 (tables and inline styles, nothing
fetched, dark mode by class, the handling marking, the plain-text part, the accessibility). Only the look changes, in
`server/services/mailLayout.ts`:

1. **Paper's colours** (`MAIL_PALETTE`): a white card edged by a hairline on the app's quiet grey (`#F7F7F5`), warm grey
   ink (`#37352F`), one blue (`#1F6FC5`) for the button and links, and the app's tones for figures. Dark is the app's
   dark theme: `#191919`, a `#202020` card, ink `#E6E6E3`, the button in the dark theme's blue with dark ink.
2. **No masthead.** The wordmark, **Vantage** as text, bold and set a little tight as the logo sets it, stands on the
   grey above the card. The card opens with the eyebrow, quiet and in sentence case, and the title in the sans at its
   boldest. There is no navy, gold or scarlet, and no serif. The frame colours that kept the masthead the same in both
   schemes are gone, so every coloured element, the wordmark and title included, names its colour by a class.
3. **The parts in Paper's shapes.** Figures share one panel with a hairline between them, so they are always the same
   height, each label above its figure; details are the panel's grey with hairline rows; section headings are sentence
   case; the note has a blue rule down its left; the button and panels have soft corners (8px), the card 12px.
4. **The reader's own sans.** Figtree would have to be fetched, and nothing is; the system sans stands in.

## Consequences

- `tests/server/mailLook.test.ts` checks the new pairs at 4.5:1 in both schemes, that every coloured element maps for
  dark mode, and that no dress-blues colour or serif is left; `tests/browser/61-email-look.spec.ts` checks the title
  takes each scheme's ink.
- Mail already sent keeps the look it was sent in.
- The published films (ADR-0061) are now the only part of Vantage still in dress blues, until they are recorded again.
