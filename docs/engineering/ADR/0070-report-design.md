# ADR-0070 · One design for every report PDF, and figures that say what they show

**Status:** accepted · **Date:** 2026-12-12 · **Builds on:** [ADR-0020](0020-reports-printable-output.md) (reports and
printable output), ADR-0028 (a chart and its table), ADR-0051 (the Privacy Act statement)

## Context

Three PDFs report on a Marine or a unit: the performance analysis (`server/services/analyticsPdf.ts`), the report
center's reports (`server/lib/pdfReport.ts`) and the JEPES or FITREP input (`server/services/pdf.ts`). Each drew its own
tables, charts, headings and page furniture, in a dark red accent that predates the app's Paper design. The analysis
opened on a title line and a paragraph of dense bullets, set its key figures in a table, and used terms nobody had
defined ("concentration index", a "Headline" column of "yes" and "separate"). A chart's heading could be left at the
foot of a page with the chart on the next, because the heading reserved a fixed 90 points. "Sep 26" in a sentence read
as a day.

The owner asked to "redo the report analysis PDF system… Make it way better, less confusing, etc. make it actually
look investment banking worthy".

## Decision

### 1. One design, three modules

- **`server/lib/pdfDesign.ts`**: the palette, the type scale, the margins, the page frame and the parts a report is
  built from. **`server/lib/pdfTable.ts`**: the table. **`server/lib/pdfCharts.ts`**: the charts. The three report
  builders use them and draw nothing of their own. The counseling worksheet is a form and keeps its own look
  (`server/lib/pdfCounseling.ts`); its three digests did not change.
- **Palette** from the app's own: warm ink `#37352F` for text, figures and rules, `#55534E` and `#5C5B56` (6.8 to 1) for
  what is quieter, and the brand blue `#1F6FC5` as the one accent. A chart's parts take four steps of the blue and then a
  hatch (§8). No red, no gold, no gradients, and no fill behind text.
- **Type**: the standard Helvetica, whose figures are all one width, so a column of numbers lines up. No font is
  embedded: the standard fonts keep files small, the WinAnsi handling of names (ADR-0020) stays as it is, and the tests
  read what a page prints through the standard fonts' encoding (`pdfLayout`). Sizes are fixed (`TYPE`): 30 for a cover's
  title, 15.5 for a section's headline, 9 for the body, 7.6 for notes.

### 2. The page frame

On every page: the handling line, centred, at the top and the foot (ADR-0020 §6); under the top one the Vantage lockup,
drawn from the outlines in `shared/brand.ts` so no font is needed, the report's name and whom and when it is about, over
a hairline; above the foot a hairline, a line saying when it was prepared and that every figure is drawn from the
records it names, and "Page n of m". A cover has no running header. All of it is furniture a screen reader passes over.
The handling lines sit 26 points from the top and 36 from the foot, so nothing is printed within a third of an inch of
the edge (§8).

### 3. The parts

- **Cover** (the analysis): the lockup, what the report is, whom it is about as the document's first heading, the facts
  that frame it (period, the period it is compared with, when prepared, how many entries), the **contents** with the
  page each section starts on, and a statement at its foot. The contents are drawn last, once the pages are known
  (`laterPart`), and still take their place in the reading order on the cover: a `TOC` of `TOCI` entries. Every section
  is also a bookmark.
- **Title block** (the report center's reports and the input): what it is as the first heading, whom it is about, the
  unit, the period, who prepared it and when, and what the report answers.
- **Chapter** (the analysis): its number and name in small capitals as its heading, then the sentence that says what
  its figures show, in large type. **Section** (the others): its name as its heading and the line that explains it.
- **Key figures**: a row of figures, each under a rule: what it counts, the figure (set smaller rather than cut when it
  is long), and how it moved against the prior period, with a small triangle pointing the way it went. Neither colour
  nor triangle says whether the move is good. Each is one paragraph to a screen reader.
- **Takeaways**: numbered, each a short statement in bold that runs on into the sentence that supports it; one list.
- **Facts**: labels and values in rows, each value wrapping in its own column (the scope, pace and cadence, the career
  record); as terms in bold with their meaning (the analysis's "How to read this report").
- **Notes**, numbered, and **points**, with a dot.

### 4. Tables

Set as a printed financial table: a heavy rule over the header, a light one under it, hairlines between rows, a total in
bold under a light rule, a heavy rule to close it, and no fills. Figures right-aligned. Headers in the label's own case.
Every rule ADR-0020 set stays: cells wrap and are never cut, no column is narrower than what must stay whole in it, the
header is drawn again on each page with "(continued)", a cell over 600 characters or taller than half a page is
shortened and the report says so, a table of more than 500 rows is read a line a row. New: **a table's title, header
and first three rows (or all of a shorter table) are kept together**, so a table never starts at a page's foot with a
row under it.

### 5. Charts

Columns for a figure over time, bars across for a figure by name, one bar split into shares, and meters for how full
something is. Bars in the blue, the figure on each bar instead of gridlines, a baseline and nothing else. The bar of
shares names at most five parts and sums the rest as "Other", prints each part's share above it, and is outlined, as is
each swatch of its key and each meter's track. Each chart is
one `Figure` to a screen reader, read by alternative text that names every figure (up to thirty); the line under it names
the table and column it draws (ADR-0028). **A heading is kept with its whole chart, measured** (`chartHeight`), or as
much as a page holds; the fixed reserve it replaced stranded a heading at a page's foot for some lengths of what came
before (`tests/server/reportCenter.test.ts` holds forty of them).

### 6. Figures that speak in sentences

`shared/analysisStory.ts` writes what an analysis says in words: its **takeaways** and the **headline over each
section** of the PDF. What the work produced leads, since a count of entries measures typing (the product's own rule,
held by `tests/server/invariants.test.ts`): the headline value, the actions counted, how many entries state an outcome,
where the entries fall; then how many entries there were and the pace or the longest gap; then training, awards and
goals. The executive summary's headline is the value and the actions with how each moved, and names the count of
entries only when the entries carry neither. Each takeaway is said only when its figures are there. Every word comes
from a figure the analysis holds and the page shows; nothing judges the work. The Report analysis page shows the same
takeaways, and the analysis's `summary` is each read as one line. A month in a sentence is written in full ("September
2026"); on a chart's axis, "Sep ’26".

### 7. The analysis, section by section

Cover; 01 Executive summary (key figures, value and actions first, takeaways, entries by area as shares); 02 Activity (entries and value per
month, month by month with totals, pace and cadence); 03 Composition (by area, by category, by value type, with whether
each type counts toward the headline in words, and systems, organizations and units of work); 04 Largest entries;
05 Record completeness (a meter for each detail an entry can carry); 06 Goals; 07 Career record; 08 the narrative and
bullet package when asked for; A Entry ledger; B How to read this report, where the terms the analysis uses are defined
once, the concentration index among them, in plain words. Nothing the analysis showed was taken out.

### 8. Printed in black and white

Most units print on a black-and-white laser, so a report has to read there as it does on screen. A first design, tried
through a printer driver's grey conversion and a cheap laser's dithering, failed in three places: the brand hairline, a
light grey, printed as a row of dots; the light track behind a meter disappeared; and of the seven parts a chart could
take, several printed as the same grey. So:

- **Rules are the ink, a quarter of a point wide** (`HAIR`): on screen a thin line reads light, and in print it stays a
  line.
- **Text is no lighter than `#5C5B56`**, so seven-point notes print solid rather than as dots.
- **A chart's parts are four blues chosen to print as four greys** (about 100, 141, 190 and 227 of 255, each at least 30
  from the next) **and a fifth hatched in the ink** (`hatch`), told apart by texture; the bar of shares sums any more into
  "Other". Its outline, and the outline of each swatch and meter track, give the lightest part an edge, and each part's
  share is printed above it, so no figure rests on telling shades apart.
- **Nothing is printed within a third of an inch (24 points) of the edge**, where many office printers stop. The margins
  at the foot (72 points, 68 landscape) leave the frame room inside that.

`tests/server/pdfPrint.test.ts` holds the palette to these greys and contrasts, and checks every word and box of the
analysis, a portrait and a landscape report and the input against the edge.

## Consequences

- The digests of the nine report cases in `tests/fixtures/pdf/digests.json` changed; the counseling worksheet's three
  did not. Two drawings of one input still differ only in the creation date and the file ID.
- The layout tests read the new geometry and keep each defect they register (filters overflow as the scope, broken
  tokens in wide tables, cut cells, names outside WinAnsi, the input's handling line, tagging). New tests: no page of
  any report ends on a heading; every entry of the contents names the page its section's heading is on; the analysis's
  key figures, takeaways, contents and charts are each read as what they are; the takeaways and headlines word for word
  (`tests/server/analysisStory.test.ts`); the black-and-white checks of §8 (`tests/server/pdfPrint.test.ts`).
- The analysis fixture prints on eight pages where it took four, and its file is 83 KB where it was 60.
- The report library's sections and the browser's print page followed (§9).

### 9. The report library, and the browser's print

_Added 2026-12-14._

- **A section is headed by what its chart shows** (`chartHeadline`, `shared/reportCatalog.ts`), set once on the
  document (`buildReportDocument`) so the screen, the print page and the PDF say the same: counts that add up name what
  leads and its share of the whole ("Reconciliation leads, with 9 of 19 (47%)."); a series over time its busiest point
  and how many of its periods had any; a level, a share, an average or a figure that can go below zero is never summed,
  and says where it stands against where it started, or which stands highest. A chart marks itself a level (`level`):
  open on each report, Marines who met each requirement, the Statistics tab's days. Where its figures settle nothing
  (one bar with anything in it, two leading together) the section keeps its name alone. The name stands over the
  sentence in small capitals, in the PDF (`section`) and on the page.
- **The print page draws the PDF's design** (`/reports/print`, ADR-0020 §7, `src/styles/index.css`): the handling line
  over "Vantage · report" and whom and when it is about, with a rule; at the foot where its figures come from and the
  handling line; the scope as ruled rows, key figures under an ink rule, each part named in small capitals, bars without
  a track, and tables ruled as §4 rules them, with no grey band. On paper it takes the PDF's Helvetica, ink, blue and
  quarter-point hairlines (§8) whatever accent the reader chose on screen, and a browser that prints page margin boxes
  numbers its pages "Page n of m". The library shows the same document on screen, in the reader's theme.
- Tests: `tests/server/chartHeadline.test.ts` (every form of the sentence, the cases that say nothing, and the PDF's
  heading over its headline) and `reportCenter.test.ts` (every charted section of every report carries its chart's
  sentence).
