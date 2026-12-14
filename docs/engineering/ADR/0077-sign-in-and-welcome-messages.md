# ADR-0077 · The sign-in message and each Unit Instance's welcome message

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0053](0053-console-settings-limits-announcements.md)
(settings history and timed messages), [ADR-0074](0074-settings-registry-and-put-back.md) (the registry and Put back),
[ADR-0075](0075-setting-drafts-preview-publish.md) (drafts)

## Context

The redesign specification asks for the sign-in and welcome screens to be customizable: by Vantage Administrators for the
service, and by Unit Managers for their own Unit Instance. Announcements (ADR-0053) already reach the sign-in page and
Today, but each has a start and an end: they say what is happening, not who the service is for or where a new member
should start.

## Decision

Two standing messages, each a setting like any other: in the registry, kept in the setting history, drafted and
published, and put back from the history.

- **The sign-in message** (`signInMessage`, a service setting): shown above the sign-in form to everyone, before they sign
  in, in the app and both consoles. Set by a holder of `platform.settings` on the Vantage Administrator console's Settings
  page. Up to 500 characters.
- **The welcome message** (`welcomeMessage`, a Unit Instance setting): shown to the Unit Instance's members at the top of
  Today, until a Unit Manager changes it. Set by a holder of `org.settings` on the Unit Manager console's Settings page.
  Up to 800 characters. Each person may hide it; it shows again once it changes (the person's `welcomeHidden` names the
  Unit Instance and when the message was last changed).

Both are plain text: shown as text, never as markup, with their line breaks kept, at most 12 lines, and no control
characters. The server tidies each as the consoles do (`shared/messages.ts`): line endings, trailing spaces, at most one
blank line in a row. A blank message shows none.

The welcome message is the Unit Instance's own words to its own people, so it is kept in a table of its own
(`welcome_messages`, migration 054), not in the Unit Instance's settings, which Vantage staff are shown as part of the
Unit Instance (ADR-0006). It is read by the Unit Instance's members (`GET /api/me/welcome`) and in its console (the
overview). The trail records that it changed and its length, never its words; its history keeps it whole for the
people who may read that history.

## Consequences

- No markup, styling or link in either message, ever: a message that needs formatting is a page in Help, which the
  message can name.
- A welcome message is not an announcement: it has no start, no end and no audience narrower than the Unit Instance.
  A message for a week goes on the Announcements page.
