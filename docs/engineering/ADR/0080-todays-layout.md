# ADR-0080 · Today's layout

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0055](0055-today-and-public-page.md) (Today),
[ADR-0052](0052-console-homes.md) (which kept `dashboardLayout` for Today), [ADR-0074](0074-settings-registry-and-put-back.md)
and [ADR-0075](0075-setting-drafts-preview-publish.md) (history, Put back and drafts), [ADR-0078](0078-bounded-branding.md)
(the nearest choice wins), [ADR-0079](0079-modules-and-the-menu.md) (modules)

## Context

The redesign specification asks for the Vantage Administrator console to set the dashboard layout, and for Unit Managers
to set dashboard layouts for their people. Today (ADR-0055) is the app's dashboard: one list of what needs the person,
then panels beside and below it, in a fixed order. ADR-0052 let each person arrange the console homes and kept the
preference `dashboardLayout` for Today, unused until now.

## Decision

**Panels.** Eight of Today's panels may be shown or hidden and moved within their part of the page
(`shared/todayLayout.ts`): Section figures (at the top, for leaders); Waiting on someone else and Open to claim (the main
column, after What needs you); Since you last looked, Your record and development, and Pick up where you left off (the
side column); The unit in view and Outcomes you logged (below). What needs you always leads the page and is never
hidden: it is why Today exists. The welcome message and Getting started keep their own ways to be put away.

**A layout** is the panels hidden and the order of every panel; a panel moves only among those of its own part of the
page. A layout that names fewer panels than there are puts the rest after them, in Vantage's order, so a panel added
later takes a place of its own.

**Three levels; the nearest whole layout wins:**

- the person (`dashboardLayout`, their preference, from Arrange on Today), kept with their account on every device;
- their own Unit Instance, the one holding their primary unit (`todayLayout` in `organizations.settings`, changed by
  holders of `org.settings` on the Unit Manager console's Dashboard layout page);
- the service (runtime setting `todayLayout`, changed by holders of `platform.settings` on the Vantage Administrator
  console's Dashboard layout page);
- otherwise Vantage's.

A person's arrangement replaces their Unit Instance's whole rather than mixing with it, so what they arranged is what
they see; Arrange offers the way back to their Unit Instance's layout (or the service's, or Vantage's) at any time.

The Unit Instance's and the service's layouts are settings like any other: in the registry, kept in the setting history,
drafted, published and put back, through the same checks however they arrive. A Unit Instance's change is in its trail
as `unit_today_layout_updated`, naming the panels it hides; the service's is recorded as any runtime setting is. A
person's layout is a preference: only they change it.

## Consequences

- A layout hides; it never removes. What a hidden panel shows is a click away on its own page, and a module that is off
  (ADR-0079) leaves Today's reminders whatever the layout.
- Today's first load carries the layout's rules but not its editor, which loads when Arrange is opened.
- A new panel is a change to the code: an entry in `shared/todayLayout.ts` and its place in Today, where a type checks
  that every panel has one.
