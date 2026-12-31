# The narrative writer

Vantage writes a Marine's evaluation input from what they logged: JEPES billet accomplishments for Privates through
Corporals, and a FITREP Section C draft for Sergeants and above. The writer is deterministic code in `shared/writer/`.
It runs on the server for the report and the PDF, and in the browser for the narrative studio on Analysis. It sends
nothing anywhere, and the same entries and choices always give the same text.

It writes the Marine's **input**. It never writes the reporting chain's judgments: marks, the Section I word picture,
rankings, or promotion and assignment recommendations.

## What the orders say, and what the writer does with it

Each rule below is labelled by what it rests on. The reviewer shows the same label beside every finding, so a
preference is never presented as a rule.

| Rule | Basis | What the writer does |
|---|---|---|
| JEPES command input is marked on three lines: Individual Character; Military Occupational Specialty (MOS) and/or Mission Accomplishment; Leadership. | **Order**: MCO 1616.1 | Bullets are grouped under those three headings, in that order. |
| The Marine "is encouraged, but is not required to, submit accomplishments". They should be "specific, quantifiable, and directly related to the three areas of command input". | **Order**: MCO 1616.1, Appendix E | Entries with numbers and outcomes weigh more. An empty line, or a sentence with no number, is a finding. |
| Not billet accomplishments: required annual training, awards for a previous period, personal hobbies. | **Order**: MCO 1616.1, Appendix E | Required annual training (Cyber Awareness, SAPR and the like) is held back when the entry is the Marine completing it, with the rule shown; the Marine can keep it anyway. The reserve's Annual Training (the two weeks a unit trains together, written as a name or an AT period), and training delivered, run or tracked for others or a duty held for it (a victim advocate, an antiterrorism officer), are billet work and stay in the input (`requiredAnnualTraining`). |
| The order's examples: a dash, a past-tense verb, the number and context, then the result ("-Performed corrective maintenance on 75 aircraft resulting in 100% mission readiness."), with acronyms spelled out on first use ("Position Safety Officer (PSO)"). | **Order**: MCO 1616.1, Appendix E examples | Bullet form is the default. A measured outcome reads "…, resulting in …". Standard acronyms are spelled out once (`GLOSSARY`). |
| FITREP attributes: D Mission Accomplishment (Performance, Proficiency); E Individual Character (Courage, Effectiveness Under Stress, Initiative); F Leadership (Leading Subordinates, Developing Subordinates, Setting the Example, Ensuring Well-Being of Subordinates, Communication Skills); G Intellect and Wisdom (PME, Decision Making Ability, Judgment); H Fulfillment of Evaluation Responsibilities. | **Form**: NAVMC 10835 | Each entry is read for the attributes it gives evidence for (`attributes.ts`: its verb, then words that name an attribute, such as JEPES command input for Evaluations or a course for PME). An untagged FITREP entry sits in its attribute's section. The studio shows the attribute; Readiness counts coverage from the same reading. |
| The MRO routes accomplishments to the reporting senior on the MRO worksheet (MROW, in A-PES). Its blocks: billet description, "Major Accomplishments During This Period", "PME/Self Education", and "Other (i.e. Awards, Commendatory Correspondence, Community Involvement)". | **Order/form**: MCO 1610.7B; the A-PES MROW as reproduced in the NPS thesis (2024) | FITREP input is the Section C draft for the accomplishments block, and the PME and Other blocks beside it (`worksheet.ts`). On FITREP, an entry whose attribute is PME, or a Volunteer Service entry, is routed to its block rather than spent from Section C; it can be kept in Section C, and its block then leaves it out. A block lists an entry logged twice once, and every entry about one course. |
| Section C is written as dash bullets. | **Guidance**: NPS FITREP bulletin, Aug 2025 | One list with no headings (`headings: false`), ordered by section D to H so every section has evidence. The studio shows the section beside each group; Copy and the PDF leave it out. |
| Section H, Evaluations: "the extent to which this officer serving as a reporting official conducted, or required others to conduct, accurate, uninflated, and timely evaluations." | **Form**: NAVMC 10835 | Evaluation duties (FITREPs written as RS or RO, JEPES command input) are read as Section H. Readiness asks about H only as applying when the Marine served as a reporting official. |
| PME attribute baseline: "completed or is enrolled in appropriate level of PME for grade"; the attribute also counts nonresident courses, civilian coursework and reading. Sergeants complete the distance program and either Sergeants School or its seminar. | **Form**: NAVMC 10835; **Order**: MARADMIN 630/24 | Readiness no longer tells anyone to go resident; it asks for PME status, and tells a Sgt with distance PME that the distance program is part of it. |
| Section C lists results only: "objective rather than qualitative", no personal qualities or potential impact; "void of superlatives". | **Form/order**: NAVMC 10835; MCO P1610.7F 4005 (reported unchanged in 1610.7B) | Praise adverbs are removed like filler; superlatives and predicted impact are findings ("may save hours" is one; "cleared by 31 May" is a date). |
| Section C is 1,232 characters. | **Guidance**: NPS FITREP bulletin, Aug 2025 | The FITREP default length. |
| Board readers discount clichés ("valued asset", "team player"). | **Guidance**: Marine Corps Gazette, 2019 and 2020 | A finding, never a rewrite. |
| "Helped", "assisted" and the passive voice weaken a bullet. | **Style**: no order forbids them | A finding marked as a preference. "Helped" is never rewritten into a stronger verb, because that would change the claim. |

JEPES sets no length. The writer uses 1,000 characters to keep the input readable. The order's per-attribute
descriptors (its Figure 1-2) were not available as text, so the writer does not quote or paraphrase them.

## How it writes

1. **Read** (`facts.ts`). Each entry becomes a fact:
   - The title is cleaned: past tense ("Reconciling" becomes "Reconciled"), word order ("14 ULOs reconciled" becomes "Reconciled 14 ULOs"), no first person ("I MEF", "Phase I" and "mine detection" are not one), no filler or praise adverbs.
   - The opening verb is found in a lexicon of about 170 verbs, each with a kind and a strength.
   - Numbers are sorted into work items, people, time, or measures such as kilometres.
   - Anything a reviewer would ask about is noted.
   - An untagged entry is placed in the area its words point to, and says so. A verb that leads, trains, cares for or addresses people points to Leadership. Any other verb of the lexicon that the Marine wrote places the work under the billet's work: Marines paid, issued gear or helped with a claim were not led, so "Processed travel claims for 40 Marines" is the billet's work and is not counted as evidence of leading subordinates. Where no verb is read, where the lexicon does not list the verb ("Tutored 6 Marines") or where the writer supplied it for a title that opens with a noun ("Brief to 14 Marines"), a count of people points to Leadership.
   - Only the written text changes; the entry itself is untouched.
2. **Hold** (`repeats.ts`, `facts.ts`). The same work logged twice (the same verb, figures, system and organization, a day apart at most, the same words) is held once, the fuller copy leading; keeping the held copy says it was separate work. Required annual training, a prior period's award, work still in progress and rankings are held with their rule ([ADR-0044](../engineering/ADR/0044-ranking-and-one-generator.md)).
3. **Weigh** (`score.ts`). Each fact gets a tier and a score, with every point carrying its reason:
   - the outcome decides first: measured (a number, a zero, every one, a deadline met; never a date, a fiscal year, a quarter, "S-4" or the number in a name such as "the 1stSgt", "3rd MAW", "MOS 3451 Marines" or "NAVMC 10835 packages"; after an everyday word such as "order" or "form" a number still measures where it counts something, "the order 12 days early"), stated, or none, each a band of its own, so a measured outcome outranks any dollar figure;
   - then the largest figure, read on a log scale, with the people led or trained and the Marine's largest count of a unit. People count as led or trained only where the entry's verb leads, develops or cares for them (`LEADS_PEOPLE` in `lexicon.ts`: led, supervised, trained, taught, mentored, counseled and the like); people the work was done for ("Processed travel claims for 40 Marines") are a count like any other, and the reason shown says "40 people";
   - a weak opening, a billet named instead of the work ("Served as the S-4 chief"), a superlative or a cliché counts against it.
4. **Compile** (`compose.ts`). The same work (verb and unit) is one total, said once, whether or not its entries would fit one by one: "Cleared 100 OCMTs totaling $111,250 in DAI." The words every entry shares stay; an outcome every entry states is said once, otherwise the strongest with the entries it is true of ("Reconciled 45 ULOs totaling $90,750, including 14 in DAI: all cleared on the next report"). A total only repeats an outcome that one of its entries actually stated, and its entries are never offered on their own.
5. **Plan** (`compose.ts`). Each area with entries gets its best sentence first, by tier and then score. The rest of the limit then goes to the plan that says the most:
   - It tries by value per character and by value outright, outcomes first in both, and keeps the best.
   - It penalises three sentences opening with the same verb.
   - A sentence switches to its compact form (shorter money, no system) when that is what makes it fit.
   - A summary accounts for counted work and dollars that did not get a sentence, once two or more entries are left: "Reconciled 14 ULOs totaling $48,250 and corrected 6 rejects totaling $4,120." It opens with a verb, says "more" when a sentence already counts the same work, counts only work whose own bullet makes the count the verb's object ("Checked on every section Marine" is not "Checked 6 Marines"), and repeats no figure a sentence gives ([ADR-0043](../engineering/ADR/0043-bullet-writer-rules.md)).
   - Two sentences in nearly the same words are written once, unless each gives a figure, a quarter or a percentage the other does not ("Q1" and "Q2", "98%" and "99%"): those are two pieces of work. Two counts of the same work stay the summary's to add up.
   - Pinned sentences always stay, however like another they read; left-out ones never return unasked.
   - Credit from the case histories (documents researched, outcomes verified, cases resolved) is a sentence of its own.
6. **Write** (`realize.ts`, [ADR-0043](../engineering/ADR/0043-bullet-writer-rules.md)).
   - The count goes in front of its noun when the title names the unit ("Processed 22 MIPRs for the G-8"), as the verb's object when the title goes straight to a preposition ("Trained 3 Marines on DAI", "Volunteered 6 hours at the base food pantry"), and otherwise in parentheses. A vague count the Marine typed ("a few vehicles", "hundreds of claims", "20+ Marines") gives way to the number. The "4" of "Q4" is not a count.
   - Money sits next to the count it belongs to, in one word per kind of dollars ("totaling", "obligating", ", saving", "covering", "valued at"; a command's own value types by whether they sum), never the opening verb again ("Obligated 12 MIPRs totaling"), and is never repeated if the title or the outcome already states it. "Funds" or "money" after a money verb becomes the amount ("Obligated $45,000 for the range upgrade").
   - An outcome joins by what it is: a grade "with a 3.8 GPA", something the Marine did as a participle (", cutting the weekly review to 1 hour", ", identifying 4 errors and replacing the pages"), a measure ", resulting in 100% mission readiness", anything else after a semicolon, in lower case.
   - FITREP Section C writes its shorthand: short dollars of $10K or more, typed ones included ("$48.3K", "$1M" for $999,960), a measure after a semicolon, "supporting" for "in support of".
   - Text is plain ASCII, so it pastes into any form. A sign takes the plain form the other PDFs print (`shared/plainForms.ts`: "22→3" is "22->3", a non-breaking hyphen is a hyphen, and a letter that joins two, as words copied out of a PDF hold "fi", is read as both from the start, so the opening verb keeps it), a euro, pound or plus-minus sign before a figure is typed out ("€1,200" is "EUR 1,200", "±5%" is "+/-5%"), a tab is a space, and any other character that goes leaves a space between the letters or digits it stood between, so two figures are never read as one. Figures raised after a figure are marked ("10⁴" is "10^4", and "10⁻⁴" is "10^-4", its raised minus kept as the sign), and so is one below the line ("1010₂" is "1010_2"). A sign struck through says the opposite of the sign, so it is never read as the sign: "≠" is "!=", and one with no plain form goes like any other symbol.
   - A seed picks one of two whole sets of wording, so "Another wording" never changes a fact and never mixes words within a text.
7. **Review** (`review.ts`, on the one scale in `grade.ts`, [ADR-0045](../engineering/ADR/0045-one-grade-for-written-input.md)). A 100-point grade:
   - areas covered: 25;
   - outcomes stated: 25;
   - numbers: 20;
   - strong openings: 15;
   - length: 15 (full from 60% of the limit, 10 from 35%, 5 for any text that fits, none over it).

   Strong from 85, Solid from 70, Needs work from 50, Thin below; Empty with no sentences. Each sentence is read as
   the strength badge reads its entry: opens with what was done, has a number, states an outcome. Each part names the
   field it read ("Result", "Each entry's JEPES area") and what would bring it to full, with the points. Each finding
   names the entries that would fix it.

   Text edited by hand is graded on the same scale (`reviewEdit`): a sentence left as written keeps its entries'
   reading, so pressing Edit text changes nothing; a sentence typed or changed is read from its words by the same
   reader (`readTyped`, `edited.ts`), and the part says how many came from each. Every sentence counts for the area
   of the heading or label it sits under, as the text puts it. List markers, a heading named another way ("MOS",
   "Mission Accomplishments"), a label at the end of a line, a title or a record line ("JEPES input", "Period: ...")
   and a sentence wrapped onto two lines anywhere change nothing. An area named inside a sentence is not a label, and
   every other line is read as a sentence, end mark or not. Density, Format, Length and Spell out acronyms wait while
   an edit stands, since they rewrite the text it is read against.

## Groups

The writer compiles only the same work (the same verb on the same unit). Different work that served one result stays
apart until the Marine says otherwise. `shared/writer/themes.ts` writes such work as one statement, a theme; the
studio calls it a group.

- **What the record offers** (`proposeThemes`). Two or more statements of one area that are different work: work on the
  same kind of thing ("Different work on ULOs": researched, corrected, reconciled), or statements that give the same
  outcome. A statement is a compiled total or an entry that opens with what was done. The same work is one total
  already and is never an offer, and hours and measures name no thing.
- **Nothing is grouped unasked.** An offer shows what it would read, the statements it would stand in place of and the
  outcomes it would leave out. The Marine takes it, takes a statement out of a group, adds any statement of the same
  area to one (from another group, which it then leaves), groups two statements from a sentence's card, or puts a
  group back apart.
- **The statement** (`sentenceForTheme`). Each part keeps its own clause, with its count, dollars and system, in the
  order the work began (a total by its first entry). A unit the part before it counted in the same words is said once
  and carried: "Researched 12 ULOs in DAI, corrected 9 in SABRS and reconciled 30 totaling $41,806 in SABRS, clearing
  the aged backlog." Parts are set off with commas, or with semicolons once a part carries a comma or a break of its
  own.
- **The outcome.** The statement closes on the outcome of the last part that states one, and that outcome stays with
  its part, so it is never said of work that began after it: "Reconciled 30 ULOs totaling $41,806 in SABRS, clearing the
  aged backlog, and briefed the comptroller on the reconciliation." A total says its outcome as it does on its own: of
  the whole total only when every entry states it, otherwise with the entries it is true of ("Researched 12 ULOs in
  DAI; corrected 9 in SABRS; and reconciled 50 totaling $48,250 in SABRS, including 30: cleared the aged backlog.").
  An earlier outcome is left out and named as left out, unless it carries a figure, in digits or in words ("saved two
  hundred hours"); then it stays with its part, as a participle or in parentheses ("validated 12 (zero returned for
  correction)"). An outcome two parts give is said once, with the last of them. No figure a statement gives is lost,
  and the ledger traces every figure in a group that it reads.
- **How it is kept.** The choices hold each group as the entries that name its statements, one apiece, joined with
  "~" (`themes`). One entry of a total brings the total whole. The writer reads a group against the record each time:
  an entry no longer there is passed over, a statement is in the first group that names it, and fewer than two
  statements is no group. Its sentence's key is named for the first entry put in it (`theme:<entry>`), so Always keep
  holds when a statement is added. Leaving a group out leaves its work out, as with a total.
- **Weight and grade.** A group is weighed as a total is: its best entry and a little for each more, never above that
  entry's band. The reviewer reads it as one sentence that states work.
- **What it does not do yet:** offer a group for entries filed under one project, which the plan names next
  (`docs/product/REDESIGN_PLAN.md`, part 3). Work in one system or one week is too loose a tie to offer, since most
  of an analyst's work shares a system; a group by hand covers it.
- **Tests:** `tests/server/themes.test.ts`, with seeded records in both formats in which every offer is taken, and in
  which each area's statements are grouped by hand in threes: no entry is said twice and no figure is one the ledger
  cannot trace. `tests/browser/31-narrative.spec.ts` groups, adds, takes out, exports and ungroups in the studio.

## Versions

One statement can be written more than one way without saying anything else. `shared/writer/versions.ts` lists a
statement's versions, and the studio shows them side by side on the statement's card.

- **What differs.** How much of the setting the statement carries, full or compact (the two the writer already
  chooses between to fit the length), and which comes first: what was done ("Reconciled 30 ULOs totaling $41,806 in
  SABRS, clearing the aged backlog.") or what came of it ("Cleared the aged backlog by reconciling 30 ULOs totaling
  $41,806 in SABRS."). That is up to four versions. The word that joins a figure ("totaling", "worth") is not a
  version: one set of those serves the whole text, and Another wording changes it everywhere.
- **When the outcome can lead** (`outcomeFirst` in `realize.ts`). Only where the usual form joins the outcome as the
  one thing the Marine did, and the work is how it came about. Not for a measure or a grade ("100% paid within 5
  days", "a 92 average"), an outcome with a subject of its own, two things done ("identified 4 errors and replaced
  the pages"), an outcome or work that says "by" already, an outcome with a break in it or a word that points back at
  the work ("cleared all of them"), work with two verbs ("Led and trained"), or work that ends on an "-ing" phrase of
  its own (", saving $18,250"), which after "by" would read as the outcome's. Such a statement keeps its usual form.
  A compiled total leads with an outcome only when every entry gives it. A group is written full or compact and no
  other way: its outcome stays with the part that gives it.
- **Every version says the same figures.** The outcome first moves words; it adds none and drops none. Compact
  writes money short and leaves out the setting. It ends an outcome of more than 70 characters at its first break
  only where what goes holds no figure: "..., returning $48,250 to the G-8" stays, so compact says the figures full
  says, rounding aside.
- **Choosing one.** The card lists the versions under "Writer's choice", which is where every statement starts. Each
  is shown as it would read in that place (an acronym spelled out where the text first uses it), with its length. A
  version chosen is written word for word, and the statement stays in the text as one the Marine keeps does: short of
  room, the writer shortens or leaves out the rest first. The text-wide density does not change it. "Writer's choice"
  gives the statement back. A statement with one version says so.
- **How it is kept.** The choices hold `<statement key>~<version>` (`wording`), one for a statement, and the report
  and both PDFs take the same list. The writer reads a choice against the record each time: a version the statement
  no longer has (its outcome was removed, it has one version now, or the statement is gone) is passed over, and the
  statement is written as the writer would write it.
- **The review.** A statement led by its outcome opens with the outcome's verb, which is what the review of repeated
  openings and the order of sentences read. Three statements that open with the same verb are a finding; leading one
  with its outcome answers it.
- **What it does not do:** write a statement again in new words. The writer is bound by rules and adds nothing an
  entry does not say, so a statement's versions are the ones above and no more. A draft from a language model, held
  to the ledger, is a later step of the plan and still to be decided (`docs/product/REDESIGN_PLAN.md`, part 3).
- **Tests:** `tests/server/versions.test.ts`: each rule above; seeded records in both formats in which every version
  is chosen, is written word for word, says the figures its usual form says and states none the ledger cannot trace;
  the report and both PDFs. `tests/browser/31-narrative.spec.ts` chooses a version, exports, reloads and gives the
  statement back in the studio, with the list side by side on a wide screen and one under another on a phone.

## Sources

The studio lists every entry of the period and where it went, so nothing is decided out of sight. `writeNarrative`
returns the list as `entries` (`entriesOf` in `shared/writer/compose.ts`), in the order the entries were given.

- **One answer for each entry.** In a sentence: on its own, in a compiled total, or in a group, with the sentence and
  how many entries it speaks for. Counted in its area's summary. Left: for want of room, because it says too little
  to stand as a sentence (the writer never uses such a line as filler), or because it reads like a sentence already in
  the text. Left out by the Marine: on its own, or with a total or a group that was left out. Held by a rule, with the rule in its own words and its source: required annual
  training, an award for an earlier period, the same work logged twice, or a block of its own on the MRO worksheet.
- **What can be done from the list.** Leave an entry out; put one back (the list names the key that does it, so an
  entry that went with its total comes back with it); keep one the writer left or a rule holds, which is the Marine's
  word that it belongs. An entry in the text opens its sentence, as a sentence's card lists its entries: the sentence
  is selected and takes the focus, which brings it into view from the end of a long list.
- **Leaving out one entry of a total inside a group** hands the statement's name in the group to another entry of the
  same total (`leaveOut` in `src/lib/groupings.ts`), so the rest of the total stays where the Marine put it.
- **Shown** by area in the order of the text, newest first, twelve at a time, with a filter for what is in the text and
  what is not. It takes the place of the list of the first eight sentences that did not fit.
- **Tests:** `tests/server/sources.test.ts`: each answer above; seeded records in both formats at three lengths in
  which every entry is listed exactly once and its answer agrees with the text. `tests/browser/31-narrative.spec.ts`
  leaves an entry out, puts it back, keeps one a rule holds and one that says too little, and opens a sentence from
  its entry.

## The ledger of figures

`shared/writer/ledger.ts` reads a text, the writer's own or one edited by hand, and lists every figure it states with
the entries the figure comes from (`ledgerOf`). The studio shows the list beside the text.

- **A figure** is a dollar amount, a percentage or a count, in digits or in words up to ninety-nine. Dates, years,
  times of day, codes ("MOS 3451", "FY26", "S-4", a document number) and references are not figures, and neither is
  the number of a list item at the start of a line ("1.", "2)", "(3)"). A number that could be a year or a time of day
  is a figure where it counts something: a plural noun follows it ("2000 rounds", "by 1200 documents"), or it is one
  end of a range of counts ("from 1200 to 300", "from 1200 to 1000 documents", "between 1200 and 300"). The hour of a
  time of day is not hours counted ("at 1600 hours", "0800 to 1600 hours"); "by 1200 hours" may be either, and is read
  as a figure. A number names a thing only on the line of the word before it, with no sentence ending between them:
  after "Closed the lot." the "3" of "3 audits passed" is a figure, and "Bldg. 601" and "Dec. 11" are names. Both ends
  of "22->3" are figures.
- **It is supported** when an entry states it (its quantity, its dollars, its people, or a figure in its own words);
  when the writer wrote it in a sentence of its own, which names the entries it added up; when entries of one kind add
  up to it (the same unit, or the same kind of dollars: all of them, one area's, or one verb's); or when it is one of
  the case-history counts.
- **An entry not in the text.** The ledger reads every entry the writer read, those the Marine left out of the text
  and those a rule holds among them (`setAside`). A figure typed back in that only such an entry states is in the
  record: the list names the entry and says it was left out or is held, and the PDF does not ask about it. So is a
  total the Marine left out: the entries left out are added up among themselves, by the same rule as the text's own,
  and the list says "Adds up cards across 2 entries left out by you". An entry left out is never added to one the text
  uses, and an entry a rule holds is added to nothing. Entries outside the period, or another Marine's, are not read.
- **Whose figure it is.** A figure inside a sentence that stands in the text as the writer wrote it is credited to
  that sentence's entries and no others, whatever else in the record holds the same number: the entry of the sentence
  that states it, or, when none does and its entries add up to it, a total that names them. Only words typed by hand
  are looked up over the whole record.
- **Rounding.** A figure is held to its own rounding and no looser: $41,806.12 may be written "$41,806" or "$41.8K",
  and "$41.9K" is another figure. A figure the writer rounded may not be written out as if it were exact.
- **The PDF.** A hand edit that states a figure nothing supports is refused by both PDFs (409, `unsupported_figures`,
  with each figure named) until the request carries the author's word that the figures are theirs (`own_figures=1`).
  The studio asks, naming them. The writer's own text is never refused: every figure in it is traced.
- **What it does not check:** that the thing counted is the same thing (a typed "5 Marines" passes on an entry's
  "5 courses", which is why the list shows the entry), numbers in words from one hundred up ("two hundred", "two
  hundred and five" are left alone, whole), a count that could be a year, typed without a comma and with no plural noun
  straight after it ("reduced by 2000"), a range of hours whose two ends both read as times of day ("from 1200 to 1000
  hours"), a total typed by hand that joins an entry left out to one the text uses, and a total of part of a group
  typed by hand, which is named so the author can confirm it.
- **Tests:** `tests/server/ledger.test.ts`, with 240 texts from seeded records in both formats and densities in which
  the writer states no figure the ledger cannot trace, and over 99 in 100 trace to the entries without the writer's
  own word for what it added up.

## Where it is used

- `shared/narrative.ts` (`composeNarrative`) is the entry point for every caller.
- The package (`shared/writer/package.ts`, `writePackage`, through `buildPackage`) is the same reading: compiled, ranked by tier, capped per area, with what the cap leaves out said once after the bullets and held entries listed with their reason.
- The record's bullet, Quick Log's preview and the coach use `bulletFor` and `coachEntry` (`coach.ts`); the résumé (`resumeFor`) is the JEPES sentence spelled out. The strength badge (`strength.ts`) counts five points from the same reading: opens with what you did, a number, an outcome, a measured outcome, an area.
- `server/services/reports.ts` writes the report and adds case-work credit (`caseworkFor` in `server/services/record.ts`).
- The PDFs (`/api/reports/pdf`, `/api/reports/analysis.pdf`) take the studio's choices (`seed`, `density`, `format`, `spell`, `chars`, `exclude`, `pin`, `themes`, `wording`), or the text as edited (`narrative`).
- `src/components/NarrativeStudio.tsx` is the studio. Choices are kept per person, track, period and unit in the tab's session storage until it closes or the Marine signs out; a rolling period by its name. A hand edit keeps the hashes of the entries it was written from (`basis.ts`), and the studio says when the record changed under it, or that it cannot tell for an edit kept from before; the other report views say so too, since the PDFs use the edit.
- The optional AI draft (`report_narrative` in `server/services/ai.ts`) is instructed to follow the same rules.

## Extending it

- **A verb:** add it to `VERBS` in `lexicon.ts`, with its kind and strength. Regular forms are generated; give the past tense when it is irregular.
- **An acronym:** add it to `GLOSSARY` only with a standard expansion.
- **A FITREP attribute cue:** add the words to the cue for that attribute in `attributes.ts`. Keep a cue narrow: it has to name the thing ("JEPES command input", "welfare"), not hint at it. A word with a second meaning in the billet's work ("credits", "certification", "correspondence") is a PME cue only beside a verb that gains one ("completed", "received", "earned") or on a Training & PME entry. A cue from a plain verb's entry takes the sentence; one from a specific verb (trained, led) is a second attribute.
- **A rule:** add its pattern to `lexicon.ts`, the issue to `readEntry`, and the check to `checksFor` in `review.ts` with its basis and citation; the written review and an edit's review both run it. Mark it `style` unless an order or form says it.
- **Tests:** `tests/server/bulletRanking.test.ts` with its fixed examples (`rankingExamples.ts`): ranking pairs, what is measured, billets, the same work logged twice, compiled totals, the four outputs agreeing on all 81 examples, held entries, the badge, the glossary and the banner's basis; `tests/server/writer.test.ts`, including a fuzz test that any input gives well-formed text inside its limit; `tests/server/bulletExamples.test.ts`, with 60 fixed examples and 21 edge cases (`bulletExamples.ts`) and the bullet checks (`bulletChecks.ts`), each with a case it must catch, run over every example, the corpora in `writerCorpus.ts` and random entries; `tests/server/grade.test.ts` with its fixed examples (`gradeExamples.ts`): the one grade worked out by hand, written and edited, the edit reader on lists, headings, labels, titles and lines wrapped at any column, and the words reader against the entry reading on all 146 fixed bullets and each "-ing" Result; `tests/server/narrativeReport.test.ts`; and `tests/browser/31-narrative.spec.ts`. A change to a rule moves the examples it touches: read each moved line before updating it.

## Sources

**Official text:**
- MCO 1616.1 (JEPES), including Appendix E: https://www.marines.mil/News/Publications/MCPEL/Electronic-Library-Display/Article/2431802/mco-16161/
- MCO 1610.7B (PES): https://www.marines.mil/News/Publications/MCPEL/Electronic-Library-Display/Article/1513503/mco-16107b/
- NAVMC 10835 attribute names and the Section C anchor are as reproduced in the Naval Postgraduate School thesis "FITREP Content Reliability" (2024): https://calhoun.nps.edu/entities/publication/2909b7d5-306b-4dd9-a8d5-42f095beeee2

**Guidance:**
- NPS FITREP bulletin (1 Aug 2025), for the Section C length and the MRO worksheet: https://nps.edu/documents/156841831/156919127/2025+FITREP+Guidance+for+NPS+Marines.pdf
- Marine Corps Gazette, "Words Have Meaning" (Jun 2019): https://www.mca-marines.org/wp-content/uploads/Words-Have-Meaning.pdf
- Marine Corps Gazette, "The Marine Corps Promotion Board Process" (Dec 2020): https://www.mca-marines.org/wp-content/uploads/49-The-Marine-Corps-Promotion-Board-Process.pdf

**Researched 2026-10-05.** MARADMINs 308/23, 634/23, 575/24, 595/24, 630/24, 066/26 and 209/26 were read on a verbatim mirror (maradmins.com), since marines.mil refused the connection. Annual end dates are suggested only where a MARADMIN confirms them (Capt, Maj, LtCol, E-9, active component); MCO 1610.7B Appendix A was not read directly.

**Not confirmed, so not used:**
- an official Section I character limit;
- the full 2023 "Unacceptable Comments" list;
- the text of the JEPES descriptor grid.
- the annual end dates for Sgt, SSgt, GySgt, MSgt and 1stSgt (Appendix A, seen only in a search excerpt);
- that an MRO with no evaluation duties is marked not observed in Section H (the form has the column; the paragraph was not found).
