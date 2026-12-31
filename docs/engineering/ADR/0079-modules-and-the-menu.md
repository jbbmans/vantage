# ADR-0079 · Modules and the menu

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0014](0014-mcen-operations.md) (features withheld from
one Unit Instance), [ADR-0016](0016-information-architecture.md) (the menu),
[ADR-0074](0074-settings-registry-and-put-back.md) and [ADR-0075](0075-setting-drafts-preview-publish.md) (history, Put
back and drafts), [ADR-0078](0078-bounded-branding.md) (the nearest choice wins)

## Context

The redesign specification asks for the Vantage Administrator console to enable features and modules and to set the
navigation, and for Unit Managers to choose the modules available to their people. A Vantage Administrator can already
withhold two server features from one Unit Instance (ADR-0014: attachments and spreadsheet intake), each refused by the
server, and turn service-wide features on or off (Feature flags). Neither lets a Unit Instance with no use for part of
Vantage (an FMRA desk reference, a correspondence log) take it out of its people's way, and the menu's order was fixed in
the code.

## Decision

**Modules.** Eleven parts of Vantage are modules (`shared/modules.ts`): Correspondence, Projects, Error reports,
Reference, Awards, Counseling, Duty, Training, Career plan, Goals and Readiness. Today, the queue and tasks, the record,
Reports, Settings and Help are not: everyone needs them.

- The service chooses for every Unit Instance that follows it (runtime setting `modulesOff`, changed by holders of
  `platform.settings` on the Vantage Administrator console's Modules page). Every module is on until it is turned off.
- A Unit Instance chooses for its own people (`modules` in `organizations.settings`, changed by holders of
  `org.settings` on the Unit Manager console's Modules page): each module on, off, or left to follow the service. A Unit
  Instance may offer a module the service leaves out, and leave out one the service offers.
- A person's modules are their own Unit Instance's (the one holding their primary unit), or the service's where it has
  not chosen (`modulesOffFor`). A person in no Unit Instance follows the service.

A module that is off is left out of the menu, the command palette, the G shortcuts, Help's map and the tutorials (one
rule, `useNav`'s `allowed`, through a `module` on each page's requirement), and Today reminds nobody of it (career
steps, returned duty, goals closing, readiness fields, drafts not finished; the Drafts page still lists and counts
them). Its pages, opened by address, say it is not offered and that nothing in it was deleted (`ModuleGate`), and load
none of its code. The one exception is an address that names a record, as search, a notice, the Drafts page or a shared
link gives it: that record, thread or saved form opens over the same card, and only its code is loaded.
(Amended 2026-12-31: the weekly digest, the one reminder made on the server, leaves out goals closing soon and
counseling follow-ups in the same way.)

**What a switch is not.** It is not access control, and it deletes nothing. The server answers a module's reads and
writes as before, for whoever its permissions allow: a Marine's awards and counselings stay on the record, in the
timeline, in reports and in exports, and a module turned on again shows everything as it was. To refuse a feature on the
server for one Unit Instance, a Vantage Administrator withholds it (ADR-0014).

**The menu's order.** The service sets the order of the menu's six groups (Work, Records, Personnel, Training &
Development, Reports & Analytics, Administration) for everyone (runtime setting `menuOrder`); Help and Settings stay at
the foot. Vantage's own order is kept as none, so putting the groups back by hand and choosing Vantage's order are the
same change. A page keeps its group, its address and its G key wherever its group stands. A Unit Instance does not
reorder the menu: one order for everyone keeps Help, the tutorials and every sentence that names where a page is true
for all.

All three are settings like any other: in the registry under Modules, kept in the setting history, drafted, published
and put back, through the same checks however they arrive. A Unit Instance's change is in its trail as
`unit_modules_updated`, naming each module before and after; the service's are recorded as any runtime setting is.

## Consequences

- A new module is a change to the code: an entry in `shared/modules.ts`, a `module` on its pages' requirement in the
  menu and on every tutorial or step that leads there, and its routes behind `ModuleGate`. Tests check that they agree.
- Because a switch decides only what is offered, a link into a module's records from elsewhere (a timeline entry, a
  notification) still opens the record; the module's own pages say it is not offered.
- The default layout of Today, which the specification also asks for, is a change of its own.
