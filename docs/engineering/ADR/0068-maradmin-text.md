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

## Reading rules, second edition

The first edition gave every day of a sentence the sentence's one kind, ended a sentence at any full stop, and read a
span of grades as its two ends. Read against messages written the usual ways, it missed a deadline whose two-digit year
ended its sentence ("NLT 15 Feb 27. Late requests ..."), called the day a board convenes a deadline because the same
sentence set one, and marked "E-1 through E-5" for an E-1 and an E-5 only. The second edition:

- **Days.** A day is read as "15 Feb 27", "15 February 2027", "6 Jun. 2027", "Dec. 1, 2026", "15FEB27", within a
  date-time group ("152359Z FEB 27") and as eight digits ("20270215"). A full stop inside a day, after a shortened
  month or after letters written with stops ("p.m.", "U.S.") ends no sentence; a number after a day and month is that
  day's year unless it is the next paragraph's own number. The decimals of a number are no day ("MCO 1610.7 May 2020"),
  and "may" in lower case is the verb.
- **What a day is.** Each day takes its kind from the words that govern it: those that name it directly after it
  ("15 November is the deadline"); failing those, the words between the day before it and itself, the nearest of them
  deciding (an end outranks an effective date: "is cancelled effective 1 October"); failing those, the day it is
  joined to by a comma, "and", "or" or "through" (which after an effective date closes the span as its end); failing
  that, the first such word after it in its clause that the next day does not take. A day no such word governs sets
  nothing: the day a board convenes, or the dates that say who is eligible. "By", "COB", "not later than" and "on or
  before" set a deadline as "NLT" does. A window ("submitted between 1 and 15 November") closes on its last day.
- **Whom it names.** A span names every grade in it ("E-1 through E-5", "Corporals through Staff Sergeants",
  "Sergeants and below", "E6 and above"), and a grade is read with or without its hyphen. The officer who releases the
  message, a point of contact and a wage statement (Form W-2) are not whom it names. A four-digit number that begins
  with 20 after a list of MOSs is a year.
- **What it cancels.** Every message of a list is cancelled ("MARADMINs 128/25, 129/25, and 130/25", "references (a)
  and (b)"). A message a sentence only cites is still not: not the one a new clause begins with ("... and MARADMIN
  200/26 remains in effect"), nor the one cited before the cancelled one is named ("Per MARADMIN 200/26, MARADMIN
  128/25 is hereby cancelled").
- **The whole message.** The line that releases a message is read to its end mark, so an initial ("Jordan Q.") no
  longer ends the message there. The two slashes of a web address end no reference. A message longer than 60,000
  characters is kept to the last whole word before that and marked "…"; its page says that the text stops before the
  message's end and that nothing further on was read, since a name in a long list may lie past that point.
- **Kept readings.** What the list and the digest show is read when a message is kept. `READING_EDITION` in
  `server/services/maradmins.ts` names the rules it was read with; when it changes, every kept message is read again
  from the text held, once, in one transaction (when and what is said of it: the third edition, below). A mark a
  cancellation notice made is no reading of a kept message, and stays. Text kept by the first edition stays as it was
  cut: a release line cut at an initial is completed only when the feed carries the message's text again, since a
  page is asked only for a message held without text.

Limits that remain: a sentence the rules cannot place sets no day, where the first edition guessed; a release line
that ends in a single capital letter is read on to the next full stop; "W-2" beside neither "form" nor words of pay
is read as a grade; a range of MOSs ("0311 through 0372") names its two ends only; a cancellation whose sentence takes
another form than those above marks nothing.

## Reading rules, third edition

The second edition was read against further sentences before it reached a deployment. It marked a message as cancelled
that a sentence only named beside the cancelled one, gave a word between two days to the later day alone, and joined a
sentence that ended in a time of day to the next. A message marked cancelled may be set aside by its reader, so where
the text does not show which message is meant, the third edition marks none of those in doubt:

- **What it cancels.** "Is cancelled" has one subject: the last message written with its own word and the numbers
  listed after it ("... amplifies MARADMIN 200/26, and MARADMIN 128/25 is hereby cancelled" cancels 128/25 alone).
  Before "are cancelled", a list has "and" before its last member only, so an earlier "and" is where the subject
  begins. After "cancels", a last message written with its own word begins what follows ("cancels MARADMIN 128/25 and
  MARADMIN 200/26 still applies") unless the list is seen to end there: at a stop, a comma, or a word such as
  "effective" or "in its entirety".
- **What a day is.** A word between two days is the earlier day's as well as the later one's, unless it stands with
  the later day or a new part of the sentence begins before it. Both days are then read, the sooner first ("received
  after 15 January 2027 will not meet the deadline for the board convening 1 February 2027"), as the first edition
  read them.
- **Days.** A time of day written with stops ends its sentence ("... at 8 a.m. Submit packages by close of
  business.") unless its zone, its day or a word in capitals that ties one on ("ON", "UNTIL") follows.
- **Kept readings.** Kept messages are read again when the list is asked for or the feed's job runs, with the feed
  on, off or failing: the list and the digest are served from what is kept either way. A cancelled mark that the
  message named for it no longer supports passes to another kept message or notice that cancels the same message,
  and nobody is told, since the message is as cancelled as it was. Where there is none the mark is withdrawn, and
  whoever saved the message is told that Vantage no longer reads it as cancelled, which is all Vantage knows of it.
  The notice of a cancellation is kept once for a message in an edition, so a cancellation that follows a withdrawn
  mark is told. A cancellation notice whose title names several messages ("CANCELLATION OF MARADMINS ...") is a
  notice and no message.

Limits that remain beside those above: "cancels MARADMIN 128/25, and MARADMIN 200/26, which amplified it, remains in
effect" still reads both as cancelled; "MARADMIN 128/25, MARADMIN 129/25 and MARADMIN 130/25 is cancelled" reads the
last alone.

## Consequences

- With the feed on and page reading off, a message has its text only if the feed's description carries it; the page
  shows which messages are held by title alone.
- On MCEN both requests wait on infrastructure question I-19 (whether marines.mil, or an approved mirror, is reachable).
- The AI summary, where a deployment has AI on, is given the message text and not only its title.
- A cancellation whose target is older than the cache marks nothing.
