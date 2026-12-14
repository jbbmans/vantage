# ADR-0078 · Branding, bounded: a palette, a density, a text size and a mark

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0074](0074-settings-registry-and-put-back.md)
(the registry and Put back), [ADR-0075](0075-setting-drafts-preview-publish.md) (drafts),
[ADR-0077](0077-sign-in-and-welcome-messages.md) (the sign-in page's own words)

## Context

The redesign specification asks for the Vantage Administrator console to set the service's branding, theme, colours and
typography, and for Unit Managers to set their own Unit Instance's branding and themes. Each person can already choose a
palette and a density for themselves, and the twelve palettes are each checked for contrast in light and dark
(`tests/server/colorTokens.test.ts`). A free hand (any colour, any font, uploaded CSS or markup) would let one choice
make Vantage hard to read for everyone who did not make it, and would put an upload's code on every page.

## Decision

Four choices, each bounded:

- **Palette:** one of the twelve.
- **Density:** comfortable or compact.
- **Text size:** standard or large (112.5% of the page's root size, so everything sized from it grows together).
- **Mark:** an uploaded PNG that stands beside the name.

Three levels choose the first three: the service (runtime settings `accent`, `density` and `textSize`, changed by holders
of `platform.settings`), a Unit Instance (`brand` in `organizations.settings`, changed by holders of `org.settings`), and
the person (their preferences). The nearest choice wins: the person's own, then their home Unit Instance's, then the
service's, then Vantage's (`effectiveBrand`, `shared/branding.ts`). Each choice on a person's Appearance page has a
Follow option that says whose choice it follows.

The palette, density and text size are settings like any other: in the registry under Appearance, kept in the setting
history, drafted, published and put back. A Unit Instance's change is in the trail as `unit_brand_updated`, naming each
choice before and after; the service's is recorded as any runtime setting is.

A mark is a PNG of at most 256 KB, 32 to 1,024 pixels a side, and no more than four times as wide as it is tall. The
server judges the file by its own structure (the PNG signature, its header, its end), never by its name or stated type;
scans it as it scans any upload; checks the uploader's authority again after the scan; and keeps it in `brand_marks`
(migration 055), one for the service and one for each Unit Instance. It is served only as `image/png`, with `nosniff`,
a sandboxing content security policy and a private cache, at an address that names its version (the first 16 hex
digits of its SHA-256), so a new mark shows at once. The service's mark is on the sign-in page, so anyone may read it.
A Unit Instance's is read by its members, the holders of a role in it, and Vantage staff, who see its name. A mark is
changed where it is uploaded, never drafted (an item, ADR-0075); the setting history records each version, and the
trail records `service_mark_changed` or `unit_mark_changed` with its size, never the image.

Where they show: the palette, density and text size across the app and both consoles; the service's palette on the
sign-in page of a device that has not chosen one; the service's mark above the sign-in form, beside the service's
name; and a person's home Unit Instance's mark on the view switcher's badge while they view one of its units.

## Consequences

- No CSS, font, markup, script or colour of one's own, ever. A new palette is a change to the code, checked for contrast
  before it ships.
- A person's own choice always comes first: someone who needs large text or a calmer palette keeps it, whatever their
  Unit Instance or the service chooses.
- A mark is an image with empty alternative text beside the name it stands for, so it never replaces the words.
- Vantage's own mark (`shared/brand.ts`) stays where Vantage itself is described: the sign-in page's side panel and
  printed reports.
