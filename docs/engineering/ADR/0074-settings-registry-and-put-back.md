# ADR-0074 · A registry of what each setting is, and putting an earlier value back from its history

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0053](0053-console-settings-limits-announcements.md)
(settings with history), [ADR-0013](0013-security-audit-least-privilege.md) (two people for a security control),
[ADR-0012](0012-unit-manager-console.md) (the Unit Manager console)

## Context

The redesign specification's part 1 asks for administrative consoles in the manner of a hosting control panel: one
registry that gives every setting its purpose, who may change it and its validation; draft, preview and publish;
restore from history; bounded branding; modules per Unit Instance; a sign-in and welcome message; and categories in
place of eighteen and twenty-six flat sections. The plan (`docs/product/REDESIGN_PLAN.md`) lands the registry first,
with tests, before any page is redrawn.

ADR-0053 keeps every change whole: the value before and after, who and when (`setting_changes`). The history was there,
but putting an earlier value back meant reading it off the history and typing it in again. Nothing in one place said
what a setting was for or who could change it: each console page knew for itself, and the server's rules were spread
over the routes (`org.settings` for the name, `org.owners` for Vantage access, `org.config` for work and reports,
`platform.settings` for the service's settings, and a second Vantage Administrator for a security control).

## Decision

### 1. The registry (`shared/settingsRegistry.ts`)

One entry for every setting the history keeps: its scope (the service, or a Unit Instance), its key as the history
keeps it, its label, a category (identity, access, features, AI, work, limits, messages), a sentence saying what it is
for, the permission that changes it, and how an earlier value comes back:

- **direct**: the person who may change the setting puts it back, as a change of its own;
- **approval**: a security control (ADR-0053's two-person limits) is asked for on the Limits page with a reason and
  approved by a second Vantage Administrator, never put back alone;
- **item**: an announcement or a scheduled window has a life of its own (posted, edited, withdrawn) and is never put
  back from a history.

The limits come from `shared/limits.ts`, so a new limit is in the registry the day it is added, and a security control
can only be `approval`. A test fails if the history can keep a setting the registry does not name. It is a list of
constants, loaded by both consoles and the server, with no schema library.

### 2. Putting a value back (`server/services/settingRestore.ts`)

`POST /api/orgs/:orgId/settings/restore` and `POST /api/platform/settings/restore` take a change's id and put the
setting back to the value it held **before** that change. On a history row that reads "before, after", Put back undoes
that change.

- **Through the same path as a typed value.** The value goes through `updateOrganization`, `updateUnitSettings`,
  `setLimit` or `updateRuntime` (moved out of `PUT /api/platform/runtime` for this, unchanged), so it is checked
  against today's rules, not those of the day it was set: a model no longer offered, a limit above today's deployment
  value or below its floor, a name too long, are refused as they would be typed. Whatever follows a typed change
  follows this one: the top unit is renamed with the Unit Instance, open sessions are shortened when a session limit is
  lowered.
- **Kept like any change.** The history gets the new change, with the person who put it back as its author, and the
  trail gets the change's own entry plus one that names what was put back: `instance_setting_restored` (unit) or
  `setting_restored` (enterprise), "Name: put back the value it held before the change of 2026-12-12 (change 123)".
  All of it commits in one transaction; if anything fails, the service's settings in memory are put back as they were.
- **Who may.** The setting's own permission, from the registry, decided on the server: a Unit Manager puts back the
  name, a Lead Unit Manager Vantage access, those who configure work its settings, a holder of `platform.settings` the
  service's. A security control answers `approval_required`, an announcement or window `not_restorable`, and a value
  already in force `already_current`.
- **Inside one history.** A change is looked up in the history it belongs to: another Unit Instance's, the service's
  seen from a Unit Instance, or a Unit Instance's seen from the service, is not found (404), and a Unit Instance the
  caller holds no role in is not found either, as every console route answers. Both routes need a recent password
  confirmation, as the consoles do.

### 3. In the consoles

Each history table (`src/components/SettingHistory.tsx`) offers **Put back** on a row where the registry lets that
setting come back and the reader holds its permission there: the Unit Manager console's Settings and Work and reports,
and the Vantage Administrator console's Settings, Metrics, AI, Feature flags and Limits. The button is named by its own
words with what it puts back for a screen reader ("Put back name to G-8"). A confirmation says what the setting goes
back to and that it is a new change by the reader. After it, every reading of the value on the page is read again; the
Metrics and AI pages, which keep their own copy while it is edited, take it again from what is saved.

## Consequences

- One place answers "what is this setting, and who may change it" for the server and both consoles. The pages are
  still written by hand; drawing them from the registry, with categories, is the next step of part 1.
- Draft, preview and publish are not here. They keep pending values apart from those in force, which needs a table of
  its own and so a migration; that lands after the diagnosis feedback's migration 051 (ADR-0073), to keep the schema
  ledger in one order.
- A change put back is recorded as "put back" in the trail, not in the history row: `setting_changes` has no column for
  it, and adding one waits for the same migration.

## Verification

- `tests/server/settingRestore.test.ts`: the registry names every setting the history keeps and what may come back; a
  Unit Manager puts the name back, with the history, the trail and the renamed top unit; putting back what is in force
  changes nothing; who may is each setting's own rule; another Unit Instance's change, the service's, and an
  announcement are refused; a Vantage Administrator puts a service setting and a limit back, and a security control is
  sent to its approval.
- `tests/browser/68-console-settings.spec.ts`: Put back in both consoles, the confirmation's accessibility, and the
  value and history after it.
