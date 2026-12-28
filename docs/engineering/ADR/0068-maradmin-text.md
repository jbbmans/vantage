# ADR-0068 · MARADMINs kept with their text, and read for whom they name

**Status:** accepted · **Date:** 2026-12-11

## Context

The MARADMIN page kept a message's number, title and link, and said what the message was in a sentence chosen from
its title by keyword ("Publishes promotion information, projected selections, or effective dates."). It could not say
whether a message was about the reader, when anything in it was due, or that it had been cancelled.

It also kept cancellation notices as messages. A notice is numbered in a series of its own (notice 026/26 cancels
MARADMIN 431/25), so a notice took the number, and with it the title and link, of the MARADMIN that already had it.

## Decision

1. **The text is kept.** `maradmins.body` holds the message text, from the feed's description when it carries the
   message, otherwise from the message's own page. Reading pages is a second kind of outbound request and is off unless
   a deployment sets `VANTAGE_MARADMIN_FETCH_PAGES`; it asks only the feed's host, over HTTPS, follows no redirect,
   reads a few pages a sync, and does not ask again for a week about a page that held no message. A page that could
   not be read (an outage, a timeout, a refusal) says nothing about what it holds, so it is asked for again in about an
   hour, after the messages not yet looked at. Text once held is kept when a later feed carries only the title.
2. **A message is read, by rule.** `shared/maradminText.ts` reads naval message text: the subject, the references and
   what each is, the point of contact, the numbered paragraphs, the days it sets (a deadline, an effective date, an
   end, each with the sentence that sets it), the pay grades, MOSs and components it names, and what it cancels or
   changes. No model is involved. What a message is for is said in its own first paragraph; only a message whose text
   Vantage does not hold still gets the line chosen from its title, and the page says that only the title is held.
3. **For you.** A message that names the reader's pay grade or MOS is marked, and the list can be narrowed to those.
   It is a reading of the words, so the mark says which of the two it found, and a message addressed to every Marine is
   not marked for anyone in particular.
4. **Cancelled.** A message is marked cancelled, with what cancelled it, when a cancellation notice names it or a later
   message plainly says so ("cancels MARADMIN 128/25", "MARADMIN 128/25 is hereby cancelled", "supersedes reference
   (a)" where that reference is one MARADMIN). A MARADMIN merely mentioned beside one is not marked: a wrong mark would
   have a reader set a standing message aside. Whoever saved a message is told when it is cancelled. A notice is no
   longer kept as a message; migration 050 removes the ones that were.
5. **The message on marines.mil is the one that counts.** Every view says so and links to it.
6. **The weekly digest reads them the same way.** It sets the week's messages that name the reader apart from the rest,
   leaves out one that has been cancelled, and lists the dates within two weeks in the messages the reader saved
   (`maradminDigest`). It was the newest six titles, the same for everyone.

## Consequences

- With the feed on and page reading off, a message has its text only if the feed's description carries it; the page
  shows which messages are held by title alone.
- On MCEN both requests wait on infrastructure question I-19 (whether marines.mil, or an approved mirror, is reachable).
- The AI summary, where a deployment has AI on, is given the message text and not only its title.
- A cancellation whose target is older than the cache marks nothing.
