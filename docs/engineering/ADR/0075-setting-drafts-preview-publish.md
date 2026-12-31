# ADR-0075 · Draft, preview and publish for the consoles' settings

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0074](0074-settings-registry-and-put-back.md) (the
registry and putting a value back), [ADR-0053](0053-console-settings-limits-announcements.md) (settings with history),
[ADR-0012](0012-unit-manager-console.md) (the Unit Manager console)

## Context

The redesign specification's part 1 asks for draft, preview and publish: a bar that holds the changes not yet
published, with Preview, Publish and Discard, in the manner of a hosting control panel. Until now a change took effect
as it was saved. A manager who wanted several settings to change together (the Unit Instance's name and its short name,
or how long a claim holds with who resolves a verified case) changed them one at a time, and the Unit Instance ran for a
while with half of the change.

ADR-0074 gave every setting a registry entry (its scope, label, purpose, the permission that changes it, and whether an
earlier value may come back), and a single path that puts a value in force the way a typed one is (the checks, the
history, the trail). Drafts reuse both.

## Decision

### 1. A draft is kept apart, and nothing in it is in force

`setting_drafts` (migration 052) holds one draft per setting for each Unit Instance and one per setting for the service:
the value, what the setting held when the draft was made (`base_value`), who drafted it and when. Drafting a setting
again replaces its draft and its base. Discarding removes it. Nothing reads a draft as a setting: the service runs on
what is in force.

- **Checked when it is made.** A draft goes through the checks a typed value does, without writing:
  `checkRuntimePatch` (the service's settings), `checkUnitSettingsPatch` (work and reports), the limit check (a ceiling
  and a floor), and the name's length. These are the functions the typed path now calls first, so the two cannot drift.
  A value the setting already holds is nothing to draft (`already_current`).
- **What is drafted.** Every setting the registry marks `direct`. A security control (`approval`) is asked for on the
  Limits page with a second Vantage Administrator's approval and never drafted (`approval_required`); an announcement or
  a scheduled window (`item`) is posted where it is kept (`not_draftable`).
- **Who.** Each setting keeps its registry permission to draft, publish or discard it: a Unit Manager the name, a Lead
  Unit Manager Vantage access, those who configure work its settings, a holder of `platform.settings` the service's.
  Every member of a console reads its drafts, with whether they may change each one.

### 2. Publishing is all or nothing

`POST …/settings/drafts/publish` puts every draft of the Unit Instance, or of the service, in force together, oldest
first, each through `applyOrgSetting` or `applyPlatformSetting` (the path Put back takes, ADR-0074), so each writes its
history and its own audit entry, and one more entry names what was published (`instance_settings_published`, or
`settings_published` in the enterprise trail). Then the drafts are removed. It is refused whole when:

- the caller's role does not cover one of the drafts (403, naming it): someone whose role covers them all publishes;
- a draft's setting changed since it was drafted (`draft_stale`, 409): nobody publishes over a change they never saw.
  The bar says which one; drafting it again, over what it holds now, or discarding it clears the way;
- one is refused by its checks at publish (a deployment that now allows less, say): the transaction rolls back, and the
  service's settings in memory are put back as they were.
- the drafts are not the ones the caller read (`drafts_changed`, 409): nobody publishes a draft they never saw either.
  The list of drafts carries a mark of itself (`seen`) and each draft one of its own (`version`). Both consoles send
  back the mark of the list as it stood when Publish was pressed, so a draft someone made, changed or discarded since is
  shown before anything goes in force. Discard sends it too: the list's mark for every draft, the draft's own for one.
  A caller that sends no mark is not checked, so a script that publishes everything still can.

### 3. In the consoles

Both consoles show a bar under the header while they hold drafts ("2 changes not yet published") with Preview, Discard
and Publish. Preview lists each draft beside what its setting holds now, who drafted it and when, and says when one
changed since. The settings that are typed on a page offer **Save as draft** beside Save: the Unit Instance's name and
short name, how long a claim holds, who resolves a verified case and the report default, and the service's display
name, organization name and report handling line. A drafted value is shown under its setting until it is published.
The bar's code loads only when there is a draft.

## Consequences

- A Unit Instance can change several settings at once, after a look at what changes. Save keeps working as before, so
  nothing a manager does today takes an extra step.
- Switches and the pages with their own editors (Vantage access, feature flags, metrics, AI models, limits) do not offer
  Save as draft yet. The server drafts any `direct` setting, so offering it there is a page change, which belongs with
  drawing the pages from the registry, the next step of part 1.
- Drafts move with an exported service and are classified in the privacy inventory. They hold settings, never anyone's
  records.
