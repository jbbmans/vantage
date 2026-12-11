# ADR-0067 · Fewer places in the menu: tabs, and a profile

**Status:** accepted · **Date:** 2026-12-11 · **Builds on:** [ADR-0016](0016-information-architecture.md) (the menu's
groups) · [ADR-0066](0066-reading-size-and-quieter-pages.md) (quieter pages)

## Context

The menu offered about 25 places, and Records alone listed eight: Overview, Timeline, Activities, Awards, Counseling,
Duty, Drafts and Contributions. Three of them are ways of looking at your record as a whole rather than a kind of
record: the timeline of everything, what you started and have not finished, and what you did on each case you worked.
Listed beside the kinds of record, they made the group read as a list to search rather than a shape to learn.

Nobody had a page of their own either. Rank, billet and unit sat in Settings as a form; readiness in the career plan;
the EAS nowhere but the form. A leader's page for a Marine (`/team/:id`) showed all of it, for someone else.

## Decision

1. **A tab is a page the menu does not list.** A menu page may name another as the page it is a tab of
   (`NavPage.tab`). It keeps its address, its title, its place in ⌘K and every link to it; the menu leaves it out, and
   marks the page it belongs to while it is open. That page shows its tabs under its title.
2. **Your record's tabs.** Timeline, Drafts and Contributions are tabs of Records → Overview. Records lists Overview,
   Activities, Awards, Counseling and Duty. Drafts keeps its count, on its tab. A tab opened from the overview carries
   the reporting window ([ADR-0039](0039-window-ranges-and-export-dates.md)).
3. **A profile.** `/profile`, from the account menu and ⌘K: your name and rank, billet, unit and MOS; your EAS and the
   months to it; what your readiness stands on (PME for your rank, rifle, MCMAP, education, PFT, CFT, training); your
   open career steps; and the last entries on your record. Each fact links to the page that keeps it, and a missing one
   says where to add it. It reads only what the person's own pages already read, and logs nothing.

## Consequences

- The menu's Records group is five lines, not eight. The phone's section strip shows the same five.
- Links written to `/record/timeline`, `/record/drafts` and `/record/contributions`, and Help's "Records → Timeline",
  still open those pages.
- A leader's view of a Marine stays that Marine's page under Personnel; the profile is the person's own.
