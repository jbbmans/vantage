# ADR-0081 · What the feature audit keeps, merges and renames

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0016](0016-information-architecture.md) (the menu's
groups), [ADR-0079](0079-modules-and-the-menu.md) (modules a Unit Instance turns off)

## Context

The redesign specification asks for the features that add little to be found and removed, and for the words that name
one thing twice to be settled, with nothing removed until its list is approved. The feature audit
(`docs/product/FEATURE_AUDIT.md`) set out six candidates, each with who reaches it, what it overlaps, everything that
depends on it and a proposal. This record is the decision on each.

## Decision

1. **The unit administration pages keep what they do and become one component each.** Invitations and join codes,
   Roles, Units and the Access log are each drawn by one component, shown in the Unit Manager console for the Unit
   Instance and on the unit's own pages for one unit. Nothing they do is lost. Each place keeps its own authority:
   a Unit Manager names any member to lead a unit, where a leader hands the unit to one of its members; and the Access
   log is the console's audit trail narrowed to the unit, read through the same filters by those who hold View access
   log there, never with an address or an EDIPI (`docs/security.md`).
2. **Statistics folds into Analysis** as a By month view. `/reports/statistics` keeps working and opens that view, and
   the menu loses its entry. The Statistics report in the Report library and the Marine's Statistics tab stay.
3. **Goals and the career plan both stay.** Each page says in a sentence how it differs from the other and links to it,
   unless the Unit Instance turned the other off (ADR-0079). A goal is measured, and may be assigned by a leader or
   shared with a unit; a career plan step is done or not, and only its owner sees it. The `career_plan` usage surface is
   read once it has counted for 30 days. If few people open it, a later change may make a step a private goal without a
   figure.
4. **Correspondence stays.** A Unit Instance that does not use it can turn it off (ADR-0079), and nothing kept in it is
   lost when it does. Whether Microsoft 365 mailbox connections are wanted on MCEN remains open question I-22
   (`docs/engineering/INFRASTRUCTURE_QUESTIONS.md`); until it is answered they stay unwired, as `docs/security.md` says.
5. **The résumé form stays.** If it is to be weighed later, the bullet style chosen is counted first.
6. **The writing page has one name.** Packages becomes "Write a JEPES or FITREP report", the description it already
   had, in the menu and at the top of the page. What it holds is a report throughout: the page's own explanation, its
   tutorial and the Training page say so. Search still finds the page by "packages". The other two names the audit
   noted stay as they are: Personnel and the Unit dashboard keep their addresses under `/team`, which links and
   bookmarks already use, and the Analysis page's names in the code are never shown to anyone.

**Films.** The specification asks for the term "films" to be removed where it names a feature category chosen for
removal. None was chosen, and the application shows the word nowhere: it appears only in the engineering record, for
the recorded tutorial videos (ADR-0034) and the trailer (ADR-0036), which stay.

## Consequences

- Three changes carry it out: the words and the two sentences, with this record; Statistics into Analysis; and the
  merged administration components.
- Nothing is removed, so no table is retired, no export loses a lane and no retention rule changes.
- Once Statistics folds in, Reports & Analytics lists Write a JEPES or FITREP report, Analysis, Report library and,
  for leaders, the Unit dashboard.
- A Unit Instance that turns Goals or the career plan off sees no link to it from the other.
