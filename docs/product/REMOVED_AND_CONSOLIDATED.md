# Removed and consolidated features

_The list part 7 of the redesign specification asks for. Part 5 asked that nothing be removed until what depends on it
is understood, and that no useful data, history or function be lost because it looks redundant. The audit in
[FEATURE_AUDIT.md](FEATURE_AUDIT.md) set out each candidate with who reaches it, what it overlaps and what depends on
it; the owner decided on 2026-12-14 ([ADR-0081](../engineering/ADR/0081-feature-audit-outcome.md))._

## Removed

**Nothing.** No table is retired, no export loses a lane, no retention rule changes, and no address stops working.

## Consolidated

| What | Before | Now | Pull request |
|---|---|---|---|
| Statistics | A page of its own in Reports & Analytics | The **By month** view of Analysis, with the same figures and Export statistics beside them. `/reports/statistics` and `/reports?tab=statistics` open it with their period kept. The Statistics report in the Report library stays, and a Marine's statistics stay on the Statistics tab of their page, where a leader reads them. | #187 |
| Unit roles | Drawn separately on a unit's Roles page and in the console's Unit roles | One component in both places: each role's position, what it allows (marking the permissions that read records), who holds it, and one editor with one set of rules. The unit's page now shows who holds each role, and offers New role only to someone who may define roles there. | #188 |
| Units and teams | Drawn separately on a unit's Units page and in the console's Units and teams | One component in both places: the same tree with each unit's leader, the same filter, editor and archiving. Each place keeps its own way to change a leader, because the authority differs: **Set leader** in the console, **Transfer** on the unit's page. | #189 |
| Invitations and join codes | On a unit's Invitations page only | The same component also in the console, as a new Invitations section, for a Unit Manager who manages members. Nothing changes on the unit's page. | #190 |
| A unit's access log | A page with its own list | The console's audit trail component narrowed to the unit: its search and filters, and Load older. Unit readers see no address, and no file to download. | #191 |

## Kept, with a reason

| What | Why it stays | What changed |
|---|---|---|
| Goals and the career plan | They differ: a goal is measured and may be assigned by a leader or shared with a unit; a career plan step is done or not, and only its owner sees it. | Each page says in a sentence how it differs from the other and links to it, unless the Unit Instance turned the other off. Usage of the career plan is counted on its own and read after 30 days. |
| Correspondence | Units use it, and nothing kept in it may be lost. | A Unit Instance that does not use it turns it off as a module, and nothing in it is deleted. Whether Microsoft 365 mailbox connections are wanted on MCEN stays open (I-22). |
| The résumé form | It is the writer's third output, beside JEPES input and the FITREP draft. | Nothing. |
| The walkthrough videos | They teach the main tasks. | Recorded again in the current look. |

## Words

| Before | Now | Pull request |
|---|---|---|
| Packages, in the menu and at the top of the writing page | **Write a JEPES or FITREP report**, the description the page already had; what it holds is a report throughout. Search still finds it by "packages". | #186 |
| Films, for the walkthrough recordings | **Videos**, wherever a person reads the word. The specification asked for "films" to go where it named a feature chosen for removal; none was chosen. | #156 |
| Today's layout, in the consoles | **Dashboard layout**, the console section that arranges Today for a Unit Instance or the service | #185 |

Two other names the audit noted stay as they are: Personnel and the Unit dashboard keep their addresses under `/team`,
which links and bookmarks already use, and the Analysis page's names in the code are never shown to anyone.
